"""
engine/accel.py -- `python tabula.py accel`: find the fastest way to run the
network on THIS machine without changing what the engine plays.

Candidates (whatever is available):
  * ONNX Runtime on the CPU with 4 / 8 / half / almost all threads
  * Intel OpenVINO on the CPU, and on the integrated GPU in fp16
    (OpenVINO is installed into the project's environment if missing)
  * PyTorch on an Intel Arc (xpu) / NVIDIA (cuda) GPU in fp16

Every GPU / reduced-precision candidate must first agree with the plain CPU
network (same best move in >= 98.5% of positions, value within 0.02). Each
candidate then runs real searches and its nodes/second is measured.

Big batches look fast but make Monte Carlo tree search less selective (many
positions are sent to the network before any result comes back), and a
rated run showed batch 96 losing strength despite 3x the speed. So only
batches up to 32 are eligible, and larger batches pay a small penalty:
    effective = nodes/s x {<=16: 1.00, 24: 0.95, 32: 0.90}
The winner is saved to models/inference.json and used automatically by the
web app, the UCI engine, rating matches and gating. `--off` removes it.
"""
import json
import os
import subprocess
import sys
import time

PENALTY = {8: 1.0, 12: 1.0, 16: 1.0, 24: 0.95, 32: 0.90}


def _ensure_openvino(install: bool) -> bool:
    from engine.inference import openvino_available
    if openvino_available():
        return True
    if not install:
        return False
    print("[accel] installing Intel OpenVINO into this environment (about 90 MB)...", flush=True)
    r = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "-q", "openvino"])
    if r.returncode != 0:
        print("[accel] could not install OpenVINO; skipping it")
        return False
    import importlib
    importlib.invalidate_caches()
    return openvino_available()


def run(model_path=None, seconds=2.5, off=False, install=True):
    from engine.gpu_check import _agreement, _positions, _search_nps
    from engine.inference import (GPU_CONFIG, GpuEvaluator, OnnxEvaluator, OpenVinoEvaluator, _ensure_onnx,
                                  gpu_device)
    from engine import model as M
    from engine.uci import default_model_path

    if off:
        if os.path.exists(GPU_CONFIG):
            os.remove(GPU_CONFIG)
        print("[accel] removed models/inference.json: back to the default (ONNX Runtime on the CPU)")
        return None
    model_path = model_path or default_model_path()
    if not model_path:
        raise SystemExit("no trained model found")
    onnx = _ensure_onnx(model_path)
    cores = os.cpu_count() or 4
    print(f"[accel] model {model_path} · {cores} logical CPU cores")
    ref = OnnxEvaluator(onnx, threads=4)
    check_boards = _positions(384)
    test = _positions(3, seed=7)
    results = []

    def measure(label, factory, batch, cfg, check):
        try:
            ev = factory()
        except Exception as e:
            print(f"[accel] {label}: unavailable ({str(e).splitlines()[0][:90]})")
            return
        if check:
            agree, vmae = _agreement(ref, ev, check_boards)
            if agree < 0.985 or vmae > 0.02:
                print(f"[accel] {label}: rejected, results differ (same best move {agree:.1%}, value diff {vmae:.3f})")
                return
        nps = _search_nps(ev, batch, test, seconds)
        eff = nps * PENALTY.get(batch, 0.5)
        print(f"[accel] {label:<44} {nps:7,.0f} nodes/s" + (f"   (counts as {eff:,.0f})" if eff != nps else ""), flush=True)
        results.append((eff, nps, label, cfg))

    for t in sorted({4, 8, max(4, cores // 2), max(4, cores - 2)}):
        measure(f"CPU · ONNX Runtime · {t} threads", lambda t=t: OnnxEvaluator(onnx, threads=t), 16,
                {"backend": "onnx", "threads": t, "batch": 16}, False)

    if _ensure_openvino(install):
        import openvino as ov
        devices = ov.Core().available_devices
        t = max(4, cores - 2)
        measure(f"CPU · OpenVINO · {t} threads", lambda: OpenVinoEvaluator(onnx, "CPU", 16, threads=t), 16,
                {"backend": "openvino", "device": "CPU", "batch": 16, "threads": t}, True)
        gpus = [d for d in devices if d.startswith("GPU")]
        for d in gpus[:1]:
            try:
                name = ov.Core().get_property(d, "FULL_DEVICE_NAME")
            except Exception:
                name = d
            for b in (8, 16, 24, 32):
                measure(f"GPU · OpenVINO fp16 · batch {b}", lambda b=b: OpenVinoEvaluator(onnx, d, b, half=True), b,
                        {"backend": "openvino", "device": d, "device_name": name, "batch": b, "half": True}, True)

    dev = gpu_device()
    if dev:
        import torch
        name = torch.xpu.get_device_name(0) if dev == "xpu" else torch.cuda.get_device_name(0)
        for b in (16, 32):
            measure(f"GPU · PyTorch {dev} fp16 · batch {b}",
                    lambda b=b: GpuEvaluator(M.load_network(model_path, "cpu"), device=dev, half=True, preferred_batch=b), b,
                    {"backend": "gpu", "device": dev, "device_name": name, "batch": b, "half": True}, True)

    if not results:
        print("[accel] nothing could be measured")
        return None
    results.sort(key=lambda r: -r[0])
    eff, nps, label, cfg = results[0]
    base = next((r for r in results if r[3].get("backend") == "onnx" and r[3].get("threads") == 4), None)
    cfg.update({"nps": round(nps), "label": label, "measured": time.strftime("%Y-%m-%d %H:%M"),
                "model": os.path.basename(model_path)})
    os.makedirs(os.path.dirname(GPU_CONFIG), exist_ok=True)
    with open(GPU_CONFIG, "w") as f:
        json.dump(cfg, f, indent=2)
    gain = f" ({nps / base[1]:.1f}x the old default)" if base else ""
    print(f"\n[accel] FASTEST: {label} at {nps:,.0f} nodes/s{gain}. Saved {GPU_CONFIG}.")
    print("        The web app, tabula_uci.bat, rating matches and gating now use it automatically.")
    print("        Rating matches play one game at a time with this setting, so nothing competes for it.")
    return cfg

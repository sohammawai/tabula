"""
engine/gpu_check.py -- `python tabula.py gpu`: can the graphics chip run the
search faster than the CPU, without changing the engine's decisions?

1. checks the GPU network (fp16, else fp32) against the CPU network on a few
   hundred positions: same best move >= 98.5% and value within 0.02;
2. measures real search speed (nodes/s) on the CPU and on the GPU at several
   batch sizes;
3. if the GPU is clearly faster, saves models/inference.json so that the web
   app, the UCI engine, rating matches and gating use it automatically.
   `python tabula.py gpu --off` switches back to the CPU.
"""
import json
import os
import time

import chess
import numpy as np


def _positions(n, seed=0):
    rng = np.random.default_rng(seed)
    out = []
    while len(out) < n:
        b = chess.Board()
        for _ in range(int(rng.integers(0, 70))):
            moves = list(b.legal_moves)
            if not moves:
                break
            b.push(moves[int(rng.integers(len(moves)))])
        if not b.is_game_over():
            out.append(b)
    return out


def _agreement(ev_a, ev_b, boards):
    from engine import fastboard as fb
    x = np.stack([fb.board_planes(b) for b in boards]).astype(np.float32)
    agree, vdiff = 0, []
    for i in range(0, len(boards), 64):
        la, va, _ = ev_a(x[i:i + 64])
        lb, vb, _ = ev_b(x[i:i + 64])
        for k, b in enumerate(boards[i:i + 64]):
            _, idx = fb.legal_moves_with_indices(b)
            agree += int(np.argmax(la[k][idx]) == np.argmax(lb[k][idx]))
        vdiff.extend(np.abs(np.asarray(va) - np.asarray(vb)).tolist())
    return agree / len(boards), float(np.mean(vdiff))


def _search_nps(ev, batch, boards, seconds):
    from engine.search import Search
    s = Search(ev, batch_size=batch)
    s.search(boards[0], movetime=0.5)          # warm-up (kernel compilation, caches)
    nodes = secs = 0.0
    for b in boards:
        s.clear()
        r = s.search(b, movetime=seconds)
        nodes += r.nodes
        secs += r.time_sec
    return nodes / max(secs, 1e-9)


def run(model_path=None, seconds=3.0, off=False):
    from engine.inference import GPU_CONFIG, GpuEvaluator, OnnxEvaluator, gpu_device, make_evaluator
    from engine import model as M
    from engine.uci import default_model_path

    if off:
        if os.path.exists(GPU_CONFIG):
            os.remove(GPU_CONFIG)
        print("[gpu] switched off: Tabula searches on the CPU again")
        return
    model_path = model_path or default_model_path()
    if not model_path:
        raise SystemExit("no trained model found")
    dev = gpu_device()
    if dev is None:
        print("[gpu] PyTorch sees no Intel Arc (xpu) or NVIDIA (cuda) device; nothing to do.")
        print("      `python tabula.py setup` installs the GPU build of PyTorch when the GPU passes its test.")
        return
    import torch
    name = torch.xpu.get_device_name(0) if dev == "xpu" else torch.cuda.get_device_name(0)
    print(f"[gpu] model {model_path}\n[gpu] device {dev}: {name}")

    threads = max(1, min(4, (os.cpu_count() or 2) // 2))
    cpu = make_evaluator(model_path, backend="onnx", threads=threads)
    boards = _positions(384)

    chosen_half = None
    for half in (True, False):
        gpu = GpuEvaluator(M.load_network(model_path, "cpu"), device=dev, half=half)
        agree, vmae = _agreement(cpu, gpu, boards)
        ok = agree >= 0.985 and vmae <= 0.02
        print(f"[gpu] {'fp16' if half else 'fp32'}: same best move {agree:.1%}, value difference {vmae:.4f}"
              f" -> {'OK' if ok else 'not accurate enough'}")
        if ok:
            chosen_half = half
            break
    if chosen_half is None:
        print("[gpu] the GPU results do not match the CPU closely enough; staying on the CPU")
        return

    test = _positions(3, seed=7)
    cpu_nps = _search_nps(cpu, 16, test, seconds)
    print(f"[gpu] CPU ({threads} threads, ONNX Runtime), batch 16: {cpu_nps:8,.0f} nodes/s")
    gpu = GpuEvaluator(M.load_network(model_path, "cpu"), device=dev, half=chosen_half)
    results = {}
    for batch in (16, 32, 48, 64, 96):
        results[batch] = _search_nps(gpu, batch, test, seconds)
        print(f"[gpu] GPU ({'fp16' if chosen_half else 'fp32'}), batch {batch:3d}:        {results[batch]:8,.0f} nodes/s")
    best = max(results.values())
    # smallest batch within 90% of the best: big batches make each node a bit less informed
    batch = min(b for b, v in results.items() if v >= 0.9 * best)
    gain = results[batch] / max(cpu_nps, 1e-9)
    if gain >= 1.3:
        cfg = {"backend": "gpu", "device": dev, "device_name": name, "half": chosen_half, "batch": batch,
               "cpu_nps": round(cpu_nps), "gpu_nps": round(results[batch]), "model": os.path.basename(model_path),
               "measured": time.strftime("%Y-%m-%d %H:%M")}
        os.makedirs(os.path.dirname(GPU_CONFIG), exist_ok=True)
        with open(GPU_CONFIG, "w") as f:
            json.dump(cfg, f, indent=2)
        print(f"\n[gpu] GPU ON: {gain:.1f}x the CPU's search speed (batch {batch}). Saved {GPU_CONFIG}.")
        print("      serve.bat, tabula_uci.bat and rating matches now search on the GPU automatically.")
        print("      `python tabula.py gpu --off` switches back.")
    else:
        print(f"\n[gpu] the GPU is only {gain:.1f}x the CPU here; staying on the CPU.")

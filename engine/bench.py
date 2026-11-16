"""
engine/bench.py -- `python tabula.py bench`: how fast is THIS machine?

Measures network inference (ONNX Runtime and PyTorch), full search speed,
training throughput for each warm-start preset on every available device,
and Stockfish's speed. The pipeline uses measure_train_throughput() to pick
the largest network that can be trained properly in the time available.
"""
import json
import os
import re
import subprocess
import tempfile
import time

import numpy as np
import torch

import config
from engine import model as M


def measure_train_throughput(preset: str, device, batch_size: int = 256, seconds: float = 20.0) -> float:
    """Positions per second for real training steps (forward+backward+AdamW)."""
    import torch.nn.functional as F
    net = M.build_network(preset).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=1e-4)
    x = torch.randn(batch_size, config.NUM_INPUT_PLANES, 8, 8, device=device)
    pidx = torch.randint(0, config.ACTION_SPACE_SIZE, (batch_size, 8), device=device)
    pp = torch.full((batch_size, 8), 1 / 8, device=device)
    wt = torch.softmax(torch.randn(batch_size, 3, device=device), 1)

    def step():
        logits, wl = net.forward_full(x)
        lp = F.log_softmax(logits, 1)
        loss = -(torch.gather(lp, 1, pidx) * pp).sum(1).mean() - (wt * F.log_softmax(wl, 1)).sum(1).mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
        return loss

    for _ in range(2):
        step()
    _sync(device)
    n, t0 = 0, time.perf_counter()
    while time.perf_counter() - t0 < seconds and n < 400:
        step()
        n += 1
    _sync(device)
    return n * batch_size / (time.perf_counter() - t0)


def _sync(device):
    d = torch.device(device)
    if d.type == "cuda":
        torch.cuda.synchronize()
    elif d.type == "xpu":
        torch.xpu.synchronize()


def stockfish_nps() -> float:
    from engine.teacher import find_stockfish
    sf = find_stockfish()
    p = subprocess.run([sf, "bench", "16", "1", "12"], capture_output=True, text=True, timeout=300)
    m = re.search(r"Nodes/second\s*:\s*(\d+)", p.stdout + p.stderr)
    return float(m.group(1)) if m else 0.0


def run_bench(model_path=None, quick=False):
    import chess
    from engine.export import export_onnx
    from engine.inference import OnnxEvaluator, TorchEvaluator, onnx_available
    from engine.search import Search

    report = {"cpu_count": os.cpu_count(), "torch": torch.__version__, "time": time.time()}
    print(f"CPU cores: {os.cpu_count()}   torch {torch.__version__}")
    net = M.load_network(model_path, "cpu") if model_path else M.build_network(config.WARMSTART_PRESET)
    net.eval()
    report["model"] = model_path or f"(untrained {config.WARMSTART_PRESET})"

    evs = [("torch", TorchEvaluator(net, threads=min(8, os.cpu_count() or 2)))]
    if onnx_available():
        d = tempfile.mkdtemp()
        evs.append(("onnx", OnnxEvaluator(export_onnx(net, os.path.join(d, "b.onnx")))))
    report["inference"] = {}
    for name, ev in evs:
        row = {}
        for b in (1, 8, 16, 32, 64):
            x = np.random.rand(b, 18, 8, 8).astype(np.float32)
            ev(x)
            n, t0 = 0, time.perf_counter()
            while time.perf_counter() - t0 < (0.5 if quick else 1.5):
                ev(x)
                n += 1
            row[b] = n * b / (time.perf_counter() - t0)
        report["inference"][name] = row
        print(f"inference {name:6s}: " + "  ".join(f"b{b}={v:,.0f}/s" for b, v in row.items()))

    best_ev = evs[-1][1]
    report["search"] = {}
    for bsz in (8, 16, 32):
        s = Search(best_ev, batch_size=bsz)
        b = chess.Board("r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8")
        t0 = time.perf_counter()
        r = s.search(b, nodes=800 if quick else 3000, reuse_tree=False)
        nps = r.nodes / (time.perf_counter() - t0)
        report["search"][bsz] = nps
        print(f"search batch {bsz:>2}: {nps:,.0f} nodes/s")

    devices = ["cpu"]
    if torch.cuda.is_available():
        devices.append("cuda")
    if M.xpu_available():
        devices.append("xpu")
    report["train"] = {}
    for dev in devices:
        for preset in ("se6x64", "se8x96", "se10x128"):
            try:
                pps = measure_train_throughput(preset, dev, seconds=5 if quick else 15)
            except Exception as e:
                print(f"train {preset} on {dev}: failed ({e})")
                continue
            report["train"][f"{preset}@{dev}"] = pps
            print(f"train {preset:9s} on {dev:4s}: {pps:,.0f} positions/s")
    try:
        report["stockfish_nps"] = stockfish_nps()
        print(f"Stockfish (1 thread): {report['stockfish_nps']:,.0f} nodes/s")
    except Exception as e:
        print(f"Stockfish bench failed: {e}")
    os.makedirs(config.RESULTS_DIR, exist_ok=True)
    with open(os.path.join(config.RESULTS_DIR, "bench.json"), "w") as f:
        json.dump(report, f, indent=2)
    return report

"""
engine/pipeline.py -- `python tabula.py all`: the whole warm-start pipeline
in one resumable command.

    1. measure the machine (training speed per network size, CPU count)
    2. DATAGEN  ~40% of the budget: Stockfish labels positions (all cores)
    3. TRAIN    ~35%: the largest network that still gets >= 2.5 passes
                over the data in the time available
    4. RATE     the rest: adaptive rated matches vs Stockfish

Stopping is always safe. Running the same command again continues where it
stopped: existing data counts towards the target, training resumes from its
last checkpoint (same schedule), and rating starts fresh with the newest net.
State lives in data/pipeline_state.json.
"""
import json
import os
import time

import config
from engine.metrics_logger import MetricsLogger

STATE = os.path.join(config.DATA_DIR, "pipeline_state.json")


def _load():
    try:
        return json.load(open(STATE))
    except Exception:
        return {}


def _save(s):
    os.makedirs(config.DATA_DIR, exist_ok=True)
    tmp = STATE + ".tmp"
    json.dump(s, open(tmp, "w"), indent=2)
    os.replace(tmp, STATE)


def best_cpu_threads(device) -> int:
    """On hybrid CPUs (performance + efficiency cores) PyTorch is often FASTER
    with fewer threads than logical cores, because each parallel step waits
    for the slowest core. Measure a few counts and keep the fastest."""
    import torch
    from engine.bench import measure_train_throughput
    if str(device) != "cpu":
        return 0
    cores = os.cpu_count() or 2
    cands = sorted({c for c in (cores, cores // 2 + cores // 4, 8, 6, 4) if 1 <= c <= cores}, reverse=True)
    best, best_pps = cands[0], -1.0
    for c in cands:
        torch.set_num_threads(c)
        pps = measure_train_throughput("se6x64", "cpu", seconds=6)
        print(f"[pipeline] {c:>2} CPU threads: {pps:,.0f} positions/s")
        if pps > best_pps * 1.03:
            best, best_pps = c, pps
    torch.set_num_threads(best)
    print(f"[pipeline] training will use {best} CPU threads")
    return best


def choose_preset(train_seconds: float, positions: int, device) -> tuple:
    """Largest preset that can do >= 2.5 epochs over `positions` in the time
    available; se6x64 is always the fallback."""
    from engine.bench import measure_train_throughput
    chosen = None
    for preset in ("se6x64", "se8x96", "se10x128"):
        try:
            pps = measure_train_throughput(preset, device, seconds=12)
        except Exception as e:
            print(f"[pipeline] {preset} on {device}: {e}")
            break
        epochs = pps * train_seconds / max(positions, 1)
        print(f"[pipeline] {preset:9s} trains at {pps:,.0f} pos/s -> {epochs:.1f} epochs in the budget")
        if chosen is None or epochs >= 2.5:
            chosen = (preset, pps)
        if epochs < 2.5:
            break
    return chosen or ("se6x64", None)


def run_pipeline(hours: float = 12.0, target_positions: int = None, do_rate: bool = True):
    from engine import model as M
    from engine.datagen import DatagenConfig, run_datagen
    from engine.distill import DistillConfig, train
    from engine.shards import count_positions
    from engine.teacher import find_stockfish

    log = MetricsLogger()
    t_start = time.time()
    deadline = t_start + hours * 3600
    st = _load()
    cores = os.cpu_count() or 2
    print(f"[pipeline] budget {hours:.1f} h on {cores} cores; Stockfish: {find_stockfish()}")

    # ---------------- 1. DATAGEN ----------------
    have = count_positions(config.SL_DATA_DIR)
    datagen_hours = hours * 0.40
    if target_positions is None:
        # ~25 positions/s per worker is typical at 25k nodes on a laptop core
        target_positions = st.get("target_positions") or int(25 * max(1, cores - 2) * datagen_hours * 3600)
    st["target_positions"] = target_positions
    _save(st)
    if have < target_positions and time.time() < deadline:
        left = min(datagen_hours, (deadline - time.time()) / 3600 * 0.45)
        print(f"[pipeline] DATAGEN: {have:,} positions on disk, target {target_positions:,} "
              f"(up to {left:.1f} h)")
        run_datagen(DatagenConfig(), workers=max(1, cores - 2), hours=left,
                    max_positions=target_positions - have, metrics_log=log)
    have = count_positions(config.SL_DATA_DIR)
    print(f"[pipeline] data ready: {have:,} positions")

    # ---------------- 2. TRAIN ----------------
    run_dir = os.path.join(config.MODELS_DIR, "warmstart")
    state_file = os.path.join(run_dir, "train_state.pt")
    remaining = deadline - time.time()
    train_seconds = remaining * (0.55 if do_rate else 0.95)
    device = M.resolve_train_device("auto")
    if os.path.exists(state_file) and st.get("preset"):
        preset, steps = st["preset"], st.get("train_steps")
        print(f"[pipeline] TRAIN: resuming {preset}")
    else:
        st["threads"] = best_cpu_threads(device)
        preset, pps = choose_preset(train_seconds, have, device)
        pps = pps or 200.0
        steps = int(min(4.0 * have, pps * train_seconds * 0.92) / config.DISTILL_BATCH_SIZE)
        # never plan more steps than the time budget allows: the cosine
        # learning-rate schedule must actually reach its end
        steps = max(steps, 50)
        st.update({"preset": preset, "train_steps": steps, "train_device": str(device)})
        _save(st)
        print(f"[pipeline] TRAIN: {preset} on {device}, {steps:,} steps "
              f"(~{steps * config.DISTILL_BATCH_SIZE / max(have, 1):.1f} epochs)")
    cfg = DistillConfig(run_dir=run_dir, preset=preset, steps=steps, threads=int(st.get("threads") or 0),
                        hours=max(0.1, (deadline - time.time()) / 3600 * (0.6 if do_rate else 0.98)),
                        resume=True)
    model_path = train(cfg, metrics_log=log)
    from engine.export import publish_model
    publish_model(model_path)
    st["trained"] = True
    _save(st)

    # ---------------- 3. RATE ----------------
    if do_rate and time.time() < deadline - 600:
        from engine.match import rate_adaptive
        rate_adaptive(os.path.join(config.MODELS_DIR, "tabula.pt"),
                      hours=(deadline - time.time()) / 3600, metrics_log=log)
    print(f"[pipeline] finished in {(time.time() - t_start)/3600:.1f} h")

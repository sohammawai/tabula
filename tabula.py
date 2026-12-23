#!/usr/bin/env python3
"""
tabula.py -- one entry point for the whole project.

    python tabula.py setup          install dependencies + download Stockfish
    python tabula.py all            the full pipeline (datagen -> train -> rate), resumable
    python tabula.py datagen        Stockfish labels positions (warm-start data)
    python tabula.py train          distil the labels into the network
    python tabula.py rate           rated matches vs Stockfish's Elo-limited mode
    python tabula.py refine         Tabula plays, Stockfish labels its positions, fine-tune (gated)
    python tabula.py rl             AlphaZero self-play fine-tuning (gated)
    python tabula.py play           play against the engine in the terminal
    python tabula.py uci            UCI engine for chess GUIs (Arena, CuteChess, ...)
    python tabula.py serve          web app: play, watch, training charts
    python tabula.py share          the whole web app on a link, behind a password (--open: for everybody)
    python tabula.py export         ONNX export (fast CPU inference / browser)
    python tabula.py bench          speed benchmark on this machine
    python tabula.py status         what has been generated / trained / rated so far
    python tabula.py test           run every test suite

Run `python tabula.py <command> --help` for options.
"""
import argparse
import os
import sys

# Torch/OpenMP worker threads should SLEEP when idle rather than spin: this
# project often runs Stockfish workers next to a torch process, and spinning
# OpenMP threads competing for the same cores can slow both down ~10x.
os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
os.environ.setdefault("KMP_BLOCKTIME", "0")

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)


def _keep_awake(on: bool = True):
    """Stop Windows from sleeping while a long job runs (no-op elsewhere).
    The lid-close action is a separate Windows setting this cannot override."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(
            ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0))
    except Exception:
        pass


def _cpu_count():
    return os.cpu_count() or 2


def _latest_model():
    from engine.uci import default_model_path
    return default_model_path()


# ---------------------------------------------------------------------------
def cmd_setup(argv):
    from engine.setup_env import run_setup
    p = argparse.ArgumentParser(prog="tabula.py setup", description="Install dependencies and Stockfish.")
    p.add_argument("--no-gpu", action="store_true", help="skip trying the Intel/NVIDIA GPU build of PyTorch")
    p.add_argument("--skip-pip", action="store_true")
    a = p.parse_args(argv)
    run_setup(try_gpu=not a.no_gpu, skip_pip=a.skip_pip)


def cmd_datagen(argv):
    import config
    from engine.datagen import DatagenConfig, run_datagen
    from engine.metrics_logger import MetricsLogger
    p = argparse.ArgumentParser(prog="tabula.py datagen",
                                description="Generate Stockfish-labelled training positions.")
    p.add_argument("--workers", type=int, default=max(1, _cpu_count() - 2),
                   help="parallel Stockfish processes (default: CPU count - 2)")
    p.add_argument("--hours", type=float, default=None, help="stop after this many hours")
    p.add_argument("--positions", type=int, default=None, help="stop after this many new positions")
    p.add_argument("--nodes", type=int, default=config.DATAGEN_NODES)
    p.add_argument("--multipv", type=int, default=config.DATAGEN_MULTIPV)
    p.add_argument("--out", type=str, default=config.SL_DATA_DIR)
    p.add_argument("--stockfish", type=str, default=None)
    p.add_argument("--seed", type=int, default=None)
    p.add_argument("--driver", choices=["stockfish", "engine"], default="stockfish",
                   help="who picks the moves: Stockfish (warm-start data) or Tabula (refine data)")
    p.add_argument("--model", type=str, default=None, help="Tabula network for --driver engine")
    p.add_argument("--engine-nodes", type=int, default=160)
    p.add_argument("--record-prob", type=float, default=None)
    a = p.parse_args(argv)
    cfg = DatagenConfig(out_dir=a.out, nodes=a.nodes, multipv=a.multipv, stockfish_path=a.stockfish)
    if a.driver == "engine":
        cfg.driver, cfg.engine_model, cfg.engine_nodes = "engine", a.model or _latest_model(), a.engine_nodes
        cfg.record_prob = 0.6
    if a.record_prob is not None:
        cfg.record_prob = a.record_prob
    _keep_awake(True)
    try:
        run_datagen(cfg, workers=a.workers, hours=a.hours, max_positions=a.positions, seed=a.seed,
                    metrics_log=MetricsLogger())
    finally:
        _keep_awake(False)


def cmd_train(argv):
    import config
    from engine.distill import DistillConfig, train
    from engine.metrics_logger import MetricsLogger
    p = argparse.ArgumentParser(prog="tabula.py train", description="Train the network on shard data.")
    p.add_argument("--data", nargs="+", default=[config.SL_DATA_DIR])
    p.add_argument("--run", type=str, default=os.path.join(config.MODELS_DIR, "warmstart"),
                   help="output folder (checkpoints, best.pt, latest.pt)")
    p.add_argument("--preset", type=str, default=config.WARMSTART_PRESET,
                   choices=[k for k, v in config.NETWORK_PRESETS.items() if v.get("value_head") == "wdl"])
    p.add_argument("--init", type=str, default=None, help="start from these weights")
    p.add_argument("--epochs", type=float, default=3.0)
    p.add_argument("--steps", type=int, default=None)
    p.add_argument("--batch-size", type=int, default=config.DISTILL_BATCH_SIZE)
    p.add_argument("--lr", type=float, default=config.DISTILL_LR)
    p.add_argument("--device", type=str, default="auto", help="auto | cpu | xpu | cuda")
    p.add_argument("--amp", type=str, default="off", choices=["off", "bf16", "fp16"])
    p.add_argument("--threads", type=int, default=0)
    p.add_argument("--hours", type=float, default=None)
    p.add_argument("--watch-data", type=int, default=0, help="rescan data every N steps")
    p.add_argument("--max-positions", type=int, default=None)
    p.add_argument("--no-resume", action="store_true")
    a = p.parse_args(argv)
    cfg = DistillConfig(data_dirs=a.data, run_dir=a.run, preset=a.preset, init_from=a.init,
                        epochs=a.epochs, steps=a.steps, batch_size=a.batch_size, lr=a.lr,
                        device=a.device, amp=a.amp, threads=a.threads, hours=a.hours,
                        watch_data_interval=a.watch_data, max_positions=a.max_positions,
                        resume=not a.no_resume)
    _keep_awake(True)
    try:
        path = train(cfg, metrics_log=MetricsLogger())
    finally:
        _keep_awake(False)
    _publish_model(path)


def _publish_model(path):
    from engine.export import publish_model
    return publish_model(path)


def cmd_rate(argv):
    import config
    from engine.match import rate
    from engine.metrics_logger import MetricsLogger
    p = argparse.ArgumentParser(prog="tabula.py rate",
                                description="Rated matches against Stockfish's Elo-limited mode.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--levels", type=int, nargs="+", default=config.RATE_LEVELS)
    p.add_argument("--games", type=int, default=config.RATE_GAMES_PER_LEVEL, help="games per level (even)")
    p.add_argument("--tc", type=str, default=config.RATE_TIME_CONTROL, help="base+increment seconds")
    p.add_argument("--concurrency", type=int, default=max(1, min(4, _cpu_count() // 4)))
    p.add_argument("--threads", type=int, default=0, help="inference threads per Tabula instance")
    p.add_argument("--batch-size", type=int, default=None)
    p.add_argument("--label", type=str, default=None)
    p.add_argument("--adaptive", action="store_true",
                   help="blocks of games placed at the running estimate (fewer games for the same precision)")
    p.add_argument("--hours", type=float, default=2.0, help="time budget for --adaptive")
    p.add_argument("--start", type=int, default=1800, help="first level for --adaptive")
    p.add_argument("--block", type=int, default=16, help="games per block for --adaptive")
    p.add_argument("--resume", type=str, default=None, help="--adaptive: continue from this rating PGN")
    a = p.parse_args(argv)
    model = a.model or _latest_model()
    if not model:
        raise SystemExit("no trained model found -- run `python tabula.py train` first")
    threads = a.threads or max(1, (_cpu_count() - a.concurrency) // a.concurrency)
    _keep_awake(True)
    try:
        if a.adaptive:
            from engine.match import rate_adaptive
            s = rate_adaptive(model, hours=a.hours, start_elo=a.start, games_per_step=a.block, tc=a.tc,
                              concurrency=a.concurrency, threads=threads, metrics_log=MetricsLogger(),
                              label=a.label, resume_pgn=a.resume)
        else:
            s = rate(model, a.levels, a.games, a.tc, a.concurrency, threads, metrics_log=MetricsLogger(),
                     batch_size=a.batch_size, label=a.label)
    finally:
        _keep_awake(False)
    est = s["estimate"]
    print(f"\nESTIMATED RATING: {est['elo']}  (95% interval {est['low']} .. {est['high']}) "
          f"on Stockfish's UCI_Elo scale at {a.tc}" + (f"  [{est['note']}]" if est.get("note") else ""))


def cmd_uci(argv):
    p = argparse.ArgumentParser(prog="tabula.py uci", description="Run as a UCI engine (stdin/stdout).")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--backend", type=str, default="auto", choices=["auto", "onnx", "onnx-int8", "torch"])
    p.add_argument("--threads", type=int, default=0)
    a = p.parse_args(argv)
    from engine.uci import UciEngine
    UciEngine(model_path=a.model, backend=a.backend, threads=a.threads).run()


def cmd_play(argv):
    import chess
    from engine.inference import make_evaluator
    from engine.search import Search
    p = argparse.ArgumentParser(prog="tabula.py play", description="Play against the engine in the terminal.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--color", type=str, default="white", choices=["white", "black"])
    p.add_argument("--seconds", type=float, default=3.0, help="engine thinking time per move")
    a = p.parse_args(argv)
    model = a.model or _latest_model()
    if not model:
        raise SystemExit("no trained model found -- run `python tabula.py train` first")
    s = Search(make_evaluator(model))
    board = chess.Board()
    human = chess.WHITE if a.color == "white" else chess.BLACK
    while not board.is_game_over(claim_draw=True):
        print("\n" + board.unicode(invert_color=True, borders=True, orientation=human))
        if board.turn == human:
            mv = input("your move (e.g. e4, Nf3, e2e4; 'quit'): ").strip()
            if mv in ("quit", "exit"):
                return
            try:
                move = board.parse_san(mv)
            except ValueError:
                try:
                    move = chess.Move.from_uci(mv)
                    if move not in board.legal_moves:
                        raise ValueError
                except ValueError:
                    print("illegal / unreadable move")
                    continue
            board.push(move)
        else:
            r = s.search(board, movetime=a.seconds)
            print(f"Tabula plays {board.san(r.best_move)}   (eval {r.cp/100:+.2f}, {r.nodes} nodes, "
                  f"pv {' '.join(m.uci() for m in r.pv[:6])})")
            board.push(r.best_move)
    print(board.unicode(invert_color=True, borders=True, orientation=human))
    print("game over:", board.outcome(claim_draw=True).result())


def cmd_serve(argv):
    p = argparse.ArgumentParser(prog="tabula.py serve", description="Start the web app.")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--host", type=str, default="127.0.0.1")
    p.add_argument("--app", action="store_true", help="started by the desktop app (tabula_app.pyw)")
    a = p.parse_args(argv)
    if a.app:
        from desktop.server import serve
        serve(a.host, a.port)
        return
    import uvicorn
    print(f"open http://{a.host}:{a.port} in your browser")
    uvicorn.run("server:app", host=a.host, port=a.port, log_level="warning")


def cmd_share(argv):
    p = argparse.ArgumentParser(prog="tabula.py share", description="Put the whole of Tabula on a link, behind a password or for everybody (engine/share.py).")
    p.add_argument("--port", type=int, default=8780)
    p.add_argument("--open", action="store_true", help="for everybody: visitors need no password, and your own data stays yours")
    p.add_argument("--no-link", action="store_true", help="only the locked door on this computer, to try it out")
    p.add_argument("--server", action="store_true", help="on a server of its own (hosting/setup.sh)")
    a = p.parse_args(argv)
    from engine.share import main as share
    share(a.port, link=not a.no_link, open_=a.open, server=a.server)


def cmd_export(argv):
    from engine import model as M
    from engine.export import export_onnx
    p = argparse.ArgumentParser(prog="tabula.py export", description="Export a model to ONNX.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--out", type=str, default=None)
    p.add_argument("--int8", action="store_true", help="also make a verified 8-bit copy (faster on VNNI CPUs)")
    a = p.parse_args(argv)
    model = a.model or _latest_model()
    out = a.out or os.path.splitext(model)[0] + ".onnx"
    print(export_onnx(M.load_network(model, "cpu"), out))
    if a.int8:
        from engine.export import quantize_int8
        quantize_int8(model)


def cmd_bench(argv):
    from engine.bench import run_bench
    p = argparse.ArgumentParser(prog="tabula.py bench", description="Measure speed on this machine.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--quick", action="store_true")
    a = p.parse_args(argv)
    run_bench(a.model or _latest_model(), quick=a.quick)


def cmd_status(argv):
    import json
    import config
    from engine.shards import count_positions, list_shards
    sl = count_positions(config.SL_DATA_DIR)
    rl = count_positions(config.RL_DATA_DIR)
    print(f"Stockfish-labelled positions : {sl:,} in {len(list_shards(config.SL_DATA_DIR))} shards")
    print(f"self-play positions          : {rl:,}")
    m = _latest_model()
    print(f"current model                : {m or '(none yet)'}")
    rl_path = os.path.join(config.RESULTS_DIR, "rating_latest.json")
    if os.path.exists(rl_path):
        s = json.load(open(rl_path))
        e = s.get("estimate", {})
        print(f"latest rating                : {e.get('elo')} [{e.get('low')}, {e.get('high')}] "
              f"at {s.get('time_control')}")


def cmd_test(argv):
    import subprocess
    tests = sorted(f for f in os.listdir(os.path.join(ROOT, "tests")) if f.startswith("test_") and f.endswith(".py"))
    if argv:
        tests = [t for t in tests if any(a in t for a in argv)]
    failed = []
    for t in tests:
        print(f"\n######## {t} ########", flush=True)
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tests", t)], cwd=ROOT)
        if r.returncode != 0:
            failed.append(t)
    print("\n" + ("ALL TEST SUITES PASSED" if not failed else f"FAILED: {failed}"))
    sys.exit(1 if failed else 0)


class _Tee:
    """Mirrors console output into a log file (logs/run_all.log), so a long
    run can be checked later -- or from another window -- without scrolling."""

    def __init__(self, stream, path):
        self.stream = stream
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.f = open(path, "a", encoding="utf-8", errors="replace", buffering=1)

    def write(self, s):
        try:
            self.stream.write(s)
        except Exception:
            pass
        self.f.write(s)

    def flush(self):
        try:
            self.stream.flush()
        except Exception:
            pass
        self.f.flush()

    def reconfigure(self, **kw):
        pass


def cmd_all(argv):
    from engine.pipeline import run_pipeline
    log_path = os.path.join(ROOT, "logs", "run_all.log")
    sys.stdout = _Tee(sys.stdout, log_path)
    sys.stderr = _Tee(sys.stderr, log_path)
    p = argparse.ArgumentParser(prog="tabula.py all", description="Full pipeline, resumable.")
    p.add_argument("--hours", type=float, default=12.0, help="total wall-clock budget")
    p.add_argument("--positions", type=int, default=None, help="target Stockfish positions")
    p.add_argument("--skip-rate", action="store_true")
    a = p.parse_args(argv)
    _keep_awake(True)
    try:
        run_pipeline(hours=a.hours, target_positions=a.positions, do_rate=not a.skip_rate)
    finally:
        _keep_awake(False)


def cmd_refine(argv):
    """DAgger-style refinement: Tabula plays, Stockfish labels the positions
    Tabula actually reaches, the network fine-tunes on old + new data, and a
    gating match decides whether the result replaces the current network."""
    import json
    import shutil
    import time
    import config
    from engine.datagen import DatagenConfig, run_datagen
    from engine.distill import DistillConfig, train
    from engine.export import publish_model
    from engine.inference import make_evaluator
    from engine.metrics_logger import MetricsLogger
    from engine.rl_fast import gate_match
    p = argparse.ArgumentParser(prog="tabula.py refine", description=cmd_refine.__doc__)
    p.add_argument("--hours", type=float, default=3.0)
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--workers", type=int, default=max(1, _cpu_count() - 2))
    p.add_argument("--engine-nodes", type=int, default=160, help="Tabula's search per move while playing")
    p.add_argument("--gate-games", type=int, default=40)
    p.add_argument("--gate-sims", type=int, default=400)
    a = p.parse_args(argv)
    model = a.model or _latest_model()
    if not model:
        raise SystemExit("no trained model found -- run `python tabula.py all` first")
    t0 = time.time()
    log = MetricsLogger()
    _keep_awake(True)
    try:
        print(f"[refine] 1/3 Tabula plays, Stockfish labels ({a.hours*0.5:.1f} h)")
        run_datagen(DatagenConfig(out_dir=config.REFINE_DATA_DIR, driver="engine", engine_model=model,
                                  engine_nodes=a.engine_nodes, record_prob=0.6),
                    workers=a.workers, hours=a.hours * 0.5, metrics_log=log)
        left = a.hours * 3600 - (time.time() - t0)
        print(f"[refine] 2/3 fine-tuning on Stockfish data + Tabula's own positions")
        run_dir = os.path.join(config.MODELS_DIR, "refine")
        if os.path.isdir(run_dir):
            shutil.rmtree(run_dir)
        from engine.bench import measure_train_throughput
        from engine import model as M
        net_cfg = M.load_network(model, "cpu").config
        preset = next((k for k, v in config.NETWORK_PRESETS.items()
                       if v.get("filters") == net_cfg["filters"] and v.get("blocks") == net_cfg["num_blocks"]
                       and v.get("value_head") == "wdl"), "se6x64")
        pps = measure_train_throughput(preset, M.resolve_train_device("auto"), seconds=8)
        steps = max(200, int(pps * left * 0.6 / config.DISTILL_BATCH_SIZE))
        cand = train(DistillConfig(data_dirs=[config.SL_DATA_DIR, config.REFINE_DATA_DIR],
                                   data_weights=[0.5, 0.5], run_dir=run_dir, init_from=model, steps=steps,
                                   lr=3e-4, min_lr=1e-5, warmup_steps=200, resume=False,
                                   hours=left * 0.65 / 3600), metrics_log=log)
        print(f"[refine] 3/3 gate: candidate vs current network ({a.gate_games} games)")
        g = gate_match(make_evaluator(cand), make_evaluator(model), a.gate_games, a.gate_sims)
        promoted = g["score"] >= 0.55
        print(f"[refine] candidate scored {g['points']}/{g['games']} -> "
              f"{'PROMOTED' if promoted else 'kept the current network'}")
        log.log_event({"type": "refine", "gate": g, "promoted": promoted})
        if promoted:
            publish_model(cand)
    finally:
        _keep_awake(False)


def cmd_improve(argv):
    """Repeated refinement cycles until the time budget runs out. Each cycle:
    Tabula plays, Stockfish labels the positions it reaches, fine-tune, and a
    gating match; a winning candidate becomes models/tabula.pt and the next
    cycle starts from it. Labelled positions accumulate across cycles."""
    import time
    p = argparse.ArgumentParser(prog="tabula.py improve", description=cmd_improve.__doc__)
    p.add_argument("--hours", type=float, default=10.0, help="total time budget")
    p.add_argument("--cycle", type=float, default=3.0, help="hours per cycle")
    p.add_argument("--workers", type=int, default=max(1, _cpu_count() - 2))
    a = p.parse_args(argv)
    t0 = time.time(); n = 0
    while True:
        left = a.hours - (time.time() - t0) / 3600
        if left < 1.0:
            break
        n += 1
        h = min(a.cycle, left)
        print(f"\n======== improve: cycle {n}, {h:.1f} h (about {left:.1f} h left in total) ========", flush=True)
        cmd_refine(["--hours", f"{h:.2f}", "--workers", str(a.workers)])
    print(f"[improve] done: {n} cycles in {(time.time() - t0) / 3600:.1f} h. "
          "Rate the result with `python tabula.py rate --adaptive --start 2500`.")


def cmd_overnight(argv):
    """Uses the whole machine at once: the GPU fine-tunes the current network
    while ~80% of the CPU keeps producing new data for it (half Tabula-played
    positions labelled by Stockfish, half Stockfish games). Training picks the
    new data up as it arrives. At the end a gating match decides whether the
    result replaces models/tabula.pt."""
    import subprocess
    import time
    import config
    from engine.distill import DistillConfig, train
    from engine.export import publish_model
    from engine.inference import make_evaluator
    from engine.metrics_logger import MetricsLogger
    from engine.rl_fast import gate_match
    p = argparse.ArgumentParser(prog="tabula.py overnight", description=cmd_overnight.__doc__)
    p.add_argument("--hours", type=float, default=9.0)
    p.add_argument("--cpu", type=float, default=0.8, help="share of CPU threads for data generation")
    p.add_argument("--gate-games", type=int, default=40)
    p.add_argument("--gate-sims", type=int, default=800)
    a = p.parse_args(argv)
    model = _latest_model()
    if not model:
        raise SystemExit("no trained model found")
    t0 = time.time()
    deadline = t0 + a.hours * 3600
    total = max(2, int(round(_cpu_count() * a.cpu)) - 1)     # one thread stays with the trainer
    eng_w = max(1, total // 2)
    sf_w = max(1, total - eng_w)
    gen_hours = max(0.2, a.hours - 1.25)
    base = [sys.executable, os.path.abspath(__file__), "datagen", "--hours", f"{gen_hours:.2f}"]
    os.makedirs("logs", exist_ok=True)
    print(f"[overnight] {a.hours:.1f} h. CPU: {eng_w} Tabula-played + {sf_w} Stockfish data workers; GPU: training")
    print(f"[overnight] starting from {model}")
    procs = [
        subprocess.Popen(base + ["--driver", "engine", "--model", model, "--workers", str(eng_w),
                                 "--out", config.REFINE_DATA_DIR], stdout=open("logs/overnight_refine_data.log", "a"),
                         stderr=subprocess.STDOUT),
        subprocess.Popen(base + ["--workers", str(sf_w), "--out", config.SL_DATA_DIR],
                         stdout=open("logs/overnight_sf_data.log", "a"), stderr=subprocess.STDOUT),
    ]
    _keep_awake(True)
    try:
        os.makedirs(config.REFINE_DATA_DIR, exist_ok=True)
        train_hours = max(0.2, (deadline - time.time()) / 3600 - 0.75)
        steps = max(500, int(1000 * train_hours * 3600 / config.DISTILL_BATCH_SIZE))
        run_dir = os.path.join(config.MODELS_DIR, "overnight")
        cand = train(DistillConfig(data_dirs=[config.SL_DATA_DIR, config.REFINE_DATA_DIR], run_dir=run_dir,
                                   init_from=model, steps=steps, lr=3e-4, min_lr=1e-5, warmup_steps=300,
                                   resume=False, hours=train_hours, watch_data_interval=2000),
                     metrics_log=MetricsLogger())
        for pr in procs:
            try:
                pr.wait(timeout=max(1, deadline - time.time() - 1800))
            except subprocess.TimeoutExpired:
                pr.terminate()
        print(f"[overnight] gate: new network vs current ({a.gate_games} games, {a.gate_sims} nodes per move)")
        g = gate_match(make_evaluator(cand), make_evaluator(model), a.gate_games, a.gate_sims)
        promoted = g["score"] >= 0.55
        print(f"[overnight] new network scored {g['points']}/{g['games']} -> "
              f"{'PROMOTED to models/tabula.pt' if promoted else 'kept the current network'}")
        if promoted:
            publish_model(cand)
    finally:
        for pr in procs:
            if pr.poll() is None:
                pr.terminate()
        _keep_awake(False)
    print(f"[overnight] finished in {(time.time() - t0) / 3600:.1f} h")


def cmd_gpu(argv):
    p = argparse.ArgumentParser(prog="tabula.py gpu",
                                description="Test the graphics chip for searching; use it automatically if faster.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--seconds", type=float, default=3.0, help="search time per test position")
    p.add_argument("--off", action="store_true", help="go back to searching on the CPU")
    a = p.parse_args(argv)
    from engine.gpu_check import run
    run(a.model, a.seconds, a.off)


def cmd_accel(argv):
    p = argparse.ArgumentParser(prog="tabula.py accel",
                                description="Benchmark CPU / Intel GPU / NVIDIA backends and use the fastest.")
    p.add_argument("--model", type=str, default=None)
    p.add_argument("--seconds", type=float, default=2.5, help="search time per test position")
    p.add_argument("--off", action="store_true", help="forget the saved choice (plain CPU)")
    p.add_argument("--no-install", action="store_true", help="do not pip-install OpenVINO")
    a = p.parse_args(argv)
    from engine.accel import run
    run(a.model, a.seconds, a.off, install=not a.no_install)


def cmd_lichess(argv):
    p = argparse.ArgumentParser(prog="tabula.py lichess",
                                description="Stream Stockfish-evaluated positions from the Lichess evaluation database (CC0).")
    p.add_argument("--positions", type=int, default=25_000_000, help="how many positions to have on disk")
    p.add_argument("--src", type=str, default=None, help="URL or local .jsonl.zst file (default: database.lichess.org)")
    p.add_argument("--workers", type=int, default=None)
    p.add_argument("--hours", type=float, default=None, help="stop after this long")
    p.add_argument("--min-depth", type=int, default=20)
    a = p.parse_args(argv)
    from engine.lichess import URL, run_import
    _keep_awake(True)
    try:
        run_import(a.positions, src=a.src or URL, workers=a.workers, min_depth=a.min_depth, hours=a.hours)
    finally:
        _keep_awake(False)


def cmd_boost(argv):
    """The overnight push for strength, all in one:
      1. pick the fastest way to run the network on this machine (accel)
      2. import Stockfish-evaluated positions from the Lichess database
      3. fine-tune the current network on Lichess + our own data (GPU)
      4. gating match: the new network replaces the current one only if it wins
      5. rated games against Stockfish with whatever time is left"""
    import time
    import config
    from engine.distill import DistillConfig, train
    from engine.export import publish_model
    from engine.inference import make_evaluator
    from engine.lichess import URL, run_import
    from engine.match import rate_adaptive
    from engine.metrics_logger import MetricsLogger
    from engine.rl_fast import gate_match
    p = argparse.ArgumentParser(prog="tabula.py boost", description=cmd_boost.__doc__)
    p.add_argument("--hours", type=float, default=12.0, help="total time budget")
    p.add_argument("--positions", type=int, default=25_000_000, help="Lichess positions to import")
    p.add_argument("--import-hours", type=float, default=2.0, help="time limit for the import")
    p.add_argument("--rate-hours", type=float, default=0.0, help="rated games at the end (0 = rate separately later)")
    p.add_argument("--gate-games", type=int, default=40)
    p.add_argument("--gate-nodes", type=int, default=800)
    p.add_argument("--skip-accel", action="store_true")
    p.add_argument("--src", type=str, default=None, help=argparse.SUPPRESS)
    a = p.parse_args(argv)
    t0 = time.time()
    deadline = t0 + a.hours * 3600
    left = lambda: (deadline - time.time()) / 3600
    log_path = os.path.join(ROOT, "logs", "boost.log")
    sys.stdout = _Tee(sys.stdout, log_path)
    sys.stderr = _Tee(sys.stderr, log_path)
    print(f"\n[boost] started {time.strftime('%Y-%m-%d %H:%M')}, budget {a.hours:.1f} h, log: {log_path}", flush=True)
    model = _latest_model()
    if not model:
        raise SystemExit("no trained model found")
    log = MetricsLogger()
    _keep_awake(True)
    try:
        if not a.skip_accel:
            print("\n======== boost 1/5: fastest inference on this machine ========", flush=True)
            from engine.accel import run as accel_run
            try:
                accel_run(model, seconds=2.0)
            except Exception as e:
                print(f"[boost] accel skipped: {e}")
        print("\n======== boost 2/5: Lichess positions ========", flush=True)
        lichess_dir = os.path.join(config.DATA_DIR, "lichess")
        try:
            run_import(a.positions, src=a.src or URL, hours=min(a.import_hours, max(0.1, left() - a.rate_hours - 2)))
        except Exception as e:
            print(f"[boost] Lichess import failed ({e}); training on our own data only")
        print("\n======== boost 3/5: fine-tuning on the GPU ========", flush=True)
        train_hours = max(0.3, left() - a.rate_hours - 0.6)
        steps = max(1000, int(1150 * train_hours * 3600 / config.DISTILL_BATCH_SIZE))
        from engine.shards import count_positions
        played_dir = os.path.join(config.DATA_DIR, "played")
        dirs = [d for d in (config.SL_DATA_DIR, lichess_dir, config.REFINE_DATA_DIR, played_dir)
                if os.path.isdir(d) and count_positions(d) > 0]
        counts = [count_positions(d) for d in dirs]
        total = sum(counts) or 1
        # positions from your own games are few but exactly what Tabula meets: 5% of every batch
        weights = [max(c, 0.05 * total) if d == played_dir else c for d, c in zip(dirs, counts)]
        print("[boost] data: " + ", ".join(f"{os.path.basename(d)} {c:,}" for d, c in zip(dirs, counts)), flush=True)
        cand = train(DistillConfig(data_dirs=dirs, data_weights=weights, run_dir=os.path.join(config.MODELS_DIR, "boost"),
                                   init_from=model, steps=steps, lr=4e-4, min_lr=1e-5, warmup_steps=500, resume=False,
                                   hours=train_hours), metrics_log=log)
        print(f"\n======== boost 4/5: gate, new vs current ({a.gate_games} games) ========", flush=True)
        g = gate_match(make_evaluator(cand), make_evaluator(model), a.gate_games, a.gate_nodes)
        promoted = g["score"] >= 0.55
        print(f"[boost] new network scored {g['points']}/{g['games']} -> "
              f"{'PROMOTED to models/tabula.pt' if promoted else 'kept the current network'}", flush=True)
        log.log_event({"type": "boost_gate", "gate": g, "promoted": promoted})
        if promoted:
            publish_model(cand)
        if a.rate_hours > 0 and left() > 0.5:
            print("\n======== boost 5/5: rated games vs Stockfish (60+0.6) ========", flush=True)
            rate_adaptive(os.path.join(config.MODELS_DIR, "tabula.pt"), hours=left() - 0.1, start_elo=2600,
                          metrics_log=log, label="boost")
    finally:
        _keep_awake(False)
    print(f"[boost] finished in {(time.time() - t0) / 3600:.1f} h")


def cmd_lc0(argv):
    """Tabula's network inside Leela Chess Zero's C++ search (folder lc0/)."""
    import json
    import subprocess
    import time
    import config
    from engine.match import LC0_DIR, lc0_spec, tabula_spec, run_match, score_for, rate_adaptive
    p = argparse.ArgumentParser(prog="tabula.py lc0", description=cmd_lc0.__doc__)
    p.add_argument("action", choices=["bench", "match", "rate", "export"])
    p.add_argument("--weights", default=None, help="default lc0/tabula_lc0_fp16.pb.gz")
    p.add_argument("--backend", default="onnx-dml", help="onnx-dml (GPU) or onnx-cpu")
    p.add_argument("--threads", type=int, default=2, help="lc0 search threads")
    p.add_argument("--temp", type=float, default=None, help="lc0 PolicyTemperature (lc0 default 1.36)")
    p.add_argument("--games", type=int, default=20)
    p.add_argument("--tc", default=None, help="time control, default the rating one (60+0.6)")
    p.add_argument("--hours", type=float, default=4.0)
    p.add_argument("--start", type=int, default=2700, help="first Stockfish level for rate")
    p.add_argument("--brilliant", action="store_true",
                   help="Mr. Brilliant (lc0 + sacrifice hunt): rate him, or match him against plain lc0")
    a = p.parse_args(argv)
    exe = os.path.join(LC0_DIR, "lc0.exe" if os.name == "nt" else "lc0")
    weights = a.weights or os.path.join(LC0_DIR, "tabula_lc0_fp16.pb.gz")
    extra = {"policy-softmax-temp": a.temp} if a.temp else None
    tc = a.tc or config.RATE_TIME_CONTROL
    os.makedirs("logs", exist_ok=True)

    if a.action == "export":
        from engine.lc0_export import export_lc0
        src = os.path.join(config.MODELS_DIR, "tabula.pt")
        print(export_lc0(src, os.path.join(LC0_DIR, "tabula_lc0.pb.gz")))
        try:
            print(export_lc0(src, os.path.join(LC0_DIR, "tabula_lc0_fp16.pb.gz"), fp16=True))
        except ImportError:
            print("[lc0] fp16 export needs: pip install onnxconverter-common  (fp32 file written)")
        return

    if a.action == "bench":
        log = open(os.path.join("logs", "lc0_bench.txt"), "a", encoding="utf-8")

        def run(cmd):
            print("\n$ " + " ".join(cmd), flush=True)
            log.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M')}  {' '.join(cmd)}\n")
            out = subprocess.run(cmd, capture_output=True, text=True, cwd=LC0_DIR).stdout
            keep = [l for l in out.splitlines() if "nps" in l.lower() or "Benchmark" in l or "error" in l.lower()]
            for l in keep[-40:]:
                print(l)
            log.write(out)
            log.flush()

        for w in ("tabula_lc0_fp16.pb.gz", "tabula_lc0.pb.gz"):
            run([exe, "backendbench", f"--weights={os.path.join(LC0_DIR, w)}", f"--backend={a.backend}",
                 "--batches=40", "--start-batch-size=8", "--max-batch-size=256", "--batch-step=8"])
        run([exe, "benchmark", f"--weights={weights}", f"--backend={a.backend}", f"--threads={a.threads}",
             "--movetime=5000", "--num-positions=8"])
        print("\n[lc0] full output in logs\\lc0_bench.txt. Tabula's own search on this machine: "
              "see models/inference.json (nodes/s).")
        return

    ours = lc0_spec(weights, a.backend, a.threads, extra=extra)
    blog = None
    if a.brilliant:
        from engine.match import EngineSpec
        stamp = time.strftime("%Y%m%d_%H%M%S")
        os.makedirs(config.RESULTS_DIR, exist_ok=True)
        blog = os.path.join(config.RESULTS_DIR, f"brilliant_{stamp}.jsonl")
        plain = ours
        ours = EngineSpec(name="Mr-Brilliant", command=[
            sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine", "brilliant_uci.py"),
            "--weights", weights, "--backend", a.backend, "--threads", str(a.threads), "--log", blog])

    def brilliancies(games):
        if not blog:
            return
        rows = [json.loads(l) for l in open(blog, encoding="utf-8")] if os.path.exists(blog) else []
        found = [r for r in rows if r.get("kind") != "creative"]
        creative = len(rows) - len(found)
        print(f"[brilliant] {creative} creative choices (a sharper move within {1.0}% of the best)")
        print(f"\n[brilliant] {len(found)} brilliant moves in {games} games "
              f"({len(found) / max(1, games):.2f} per game). Log: {blog}")
        for b in found[:12]:
            print(f"    {b['san']:8s} gives up {b['sacrifice']}, win {b['before']}% -> {b['after']}% ({b['source']})")

    if a.action == "match" and a.brilliant:
        stamp = time.strftime("%Y%m%d_%H%M%S")
        pgn = os.path.join(config.RESULTS_DIR, f"brilliant_match_{stamp}.pgn")
        print(f"[lc0] {a.games} games at {tc}: Mr. Brilliant vs plain lc0, same network. PGN: {pgn}")
        recs = run_match(ours, plain, a.games, tc, concurrency=1, pgn_path=pgn)
        pts, n = sum(score_for(r, ours.name) for r in recs), len(recs)
        import math
        s_ = min(max(pts / n, 0.01), 0.99)
        print(f"\n[lc0] Mr. Brilliant scored {pts}/{n} ({100 * pts / n:.0f}%)  ->  about "
              f"{-400 * math.log10(1 / s_ - 1):+.0f} Elo vs plain lc0 (rough with few games)")
        brilliancies(n)
        return
    if a.action == "match":
        cores = os.cpu_count() or 2
        own = tabula_spec(os.path.join(config.MODELS_DIR, "tabula.pt"), threads=max(1, cores - 1),
                          name="Tabula-own")
        stamp = time.strftime("%Y%m%d_%H%M%S")
        os.makedirs(config.RESULTS_DIR, exist_ok=True)
        pgn = os.path.join(config.RESULTS_DIR, f"lc0_match_{stamp}.pgn")
        print(f"[lc0] {a.games} games at {tc}: lc0 search vs Tabula's own search, same network. PGN: {pgn}")
        recs = run_match(ours, own, a.games, tc, concurrency=1, pgn_path=pgn)
        pts, n = sum(score_for(r, ours.name) for r in recs), len(recs)
        s = min(max(pts / n, 0.01), 0.99)
        import math
        print(f"\n[lc0] lc0 search scored {pts}/{n} ({100 * pts / n:.0f}%)  ->  about "
              f"{-400 * math.log10(1 / s - 1):+.0f} Elo vs Tabula's own search (rough with few games)")
        return

    if a.action == "rate":
        summary = rate_adaptive(weights, hours=a.hours, start_elo=a.start, tc=tc, concurrency=1, ours=ours,
                                write_latest=False,
                                label="Mr. Brilliant (lc0 + sacrifice hunt)" if a.brilliant else "lc0 search + Tabula network")
        if a.brilliant:
            brilliancies(sum(l["games"] for l in (summary or {}).get("levels", [])))


def cmd_rl(argv):
    from engine.rl_fast import main as rl_main
    rl_main(argv)


COMMANDS = {
    "setup": cmd_setup, "datagen": cmd_datagen, "train": cmd_train, "rate": cmd_rate,
    "uci": cmd_uci, "play": cmd_play, "serve": cmd_serve, "share": cmd_share, "export": cmd_export, "bench": cmd_bench,
    "status": cmd_status, "test": cmd_test, "all": cmd_all, "rl": cmd_rl, "refine": cmd_refine,
    "improve": cmd_improve, "gpu": cmd_gpu, "overnight": cmd_overnight, "accel": cmd_accel,
    "lichess": cmd_lichess, "boost": cmd_boost, "lc0": cmd_lc0,
}


def main():
    # Windows consoles / redirected output may not be UTF-8: never crash on a
    # chess glyph or a dash in a log line.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except Exception:
            pass
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help") or sys.argv[1] not in COMMANDS:
        print(__doc__)
        if len(sys.argv) >= 2 and sys.argv[1] not in ("-h", "--help"):
            print(f"unknown command: {sys.argv[1]}")
            sys.exit(2)
        return
    COMMANDS[sys.argv[1]](sys.argv[2:])


if __name__ == "__main__":
    main()

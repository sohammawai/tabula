"""
engine/distill.py -- supervised training on the compact shard datasets.

Used for BOTH
  * the warm start: learn Stockfish's soft policy + WDL value (data/sl), and
  * the fast RL stage: learn MCTS visit distributions + game outcomes from
    our own self-play (data/rl) -- same format, same trainer.

Loss per position
    policy: cross-entropy between the sparse target distribution and the
            network's softmax over all 4672 actions
    value : cross-entropy between the target win/draw/loss distribution and
            the WDL head's softmax
    total = policy + value_weight * value

Optimizer: AdamW (weight decay only on conv/linear weights, never on
BatchNorm or biases), linear warm-up then cosine decay to a floor.

Robustness: checkpoints are written atomically every few thousand steps and
the run resumes from the last one (`resume=True`), so stopping and
restarting -- or a laptop going to sleep -- loses at most a few minutes.
The best network by validation loss is kept separately from the latest.
Validation uses whole shards held out by file-name hash, so positions from
the same game never sit on both sides of the split.
"""
import math
import os
import queue
import threading
import time
import zlib
from dataclasses import asdict, dataclass, field
from typing import List, Optional

import numpy as np
import torch
import torch.nn.functional as F

import config
from engine import model as M
from engine.shards import ShardDataset, list_shards


@dataclass
class DistillConfig:
    data_dirs: List[str] = field(default_factory=lambda: [config.SL_DATA_DIR])
    data_weights: Optional[List[float]] = None   # share of each batch drawn from each data dir
    run_dir: str = os.path.join(config.MODELS_DIR, "warmstart")
    preset: str = config.WARMSTART_PRESET
    init_from: Optional[str] = None          # start from these weights (fine-tuning)
    steps: Optional[int] = None              # total optimizer steps (None -> from epochs)
    epochs: float = 3.0
    batch_size: int = config.DISTILL_BATCH_SIZE
    lr: float = config.DISTILL_LR
    min_lr: float = config.DISTILL_MIN_LR
    warmup_steps: int = config.DISTILL_WARMUP_STEPS
    weight_decay: float = config.DISTILL_WEIGHT_DECAY
    value_weight: float = config.DISTILL_VALUE_WEIGHT
    slots: int = config.POLICY_SLOTS
    max_positions: Optional[int] = None
    val_fraction: float = config.DISTILL_VAL_FRACTION
    val_max_positions: int = 20000
    eval_interval: int = config.DISTILL_EVAL_INTERVAL
    checkpoint_interval: int = config.DISTILL_CHECKPOINT_INTERVAL
    watch_data_interval: int = 0             # >0: rescan data dirs every N steps (datagen still running)
    device: str = "auto"
    amp: str = "off"                         # off | bf16 | fp16 (accelerators only)
    threads: int = 0                         # CPU threads for torch, 0 = all cores
    seed: int = 0
    hours: Optional[float] = None            # wall-clock budget
    resume: bool = True
    augment: bool = True                     # random a<->h mirroring of castling-free positions


def _is_val_shard(path: str, fraction: float) -> bool:
    h = zlib.crc32(os.path.basename(path).encode()) % 10000
    return h < fraction * 10000


def lr_at(step: int, total: int, cfg: DistillConfig) -> float:
    if step < cfg.warmup_steps:
        return cfg.lr * (step + 1) / cfg.warmup_steps
    t = min(1.0, (step - cfg.warmup_steps) / max(1, total - cfg.warmup_steps))
    return cfg.min_lr + 0.5 * (cfg.lr - cfg.min_lr) * (1 + math.cos(math.pi * t))


def make_optimizer(net, lr, weight_decay):
    decay, no_decay = [], []
    for name, p in net.named_parameters():
        if not p.requires_grad:
            continue
        (decay if p.dim() > 1 else no_decay).append(p)
    return torch.optim.AdamW([{"params": decay, "weight_decay": weight_decay},
                              {"params": no_decay, "weight_decay": 0.0}], lr=lr)


def losses(net, x, pidx, pprob, wdl):
    policy_logits, wdl_logits = net.forward_full(x)
    logp = F.log_softmax(policy_logits.float(), dim=1)
    policy_loss = -(torch.gather(logp, 1, pidx) * pprob).sum(dim=1).mean()
    value_loss = -(wdl * F.log_softmax(wdl_logits.float(), dim=1)).sum(dim=1).mean()
    return policy_loss, value_loss, policy_logits, wdl_logits


class _Prefetcher:
    """Decodes random batches on a background thread so the accelerator (or
    the CPU's math threads) never waits on numpy unpacking."""

    def __init__(self, ds: ShardDataset, train_idx_fn, batch_size: int, seed: int, depth: int = 6,
                 augment: bool = True):
        self.ds, self.idx_fn, self.bs = ds, train_idx_fn, batch_size
        self.augment = augment
        self.rng = np.random.default_rng(seed)
        self.q: "queue.Queue" = queue.Queue(maxsize=depth)
        self.stop = False
        self.lock = threading.Lock()
        self.t = threading.Thread(target=self._run, daemon=True)
        self.t.start()

    def _run(self):
        while not self.stop:
            with self.lock:
                cur = self.idx_fn()
                pools = [p for p in cur["pools"]]
                w = cur.get("weights")
                live = [i for i, p in enumerate(pools) if len(p)]
                if w is None:
                    allp = np.concatenate([pools[i] for i in live])
                    idx = allp[self.rng.integers(0, len(allp), size=self.bs)]
                else:
                    ww = np.array([w[i] for i in live], dtype=np.float64)
                    counts = self.rng.multinomial(self.bs, ww / ww.sum())
                    idx = np.concatenate([pools[i][self.rng.integers(0, len(pools[i]), size=c)]
                                          for i, c in zip(live, counts) if c])
                item = self.ds.batch(idx, augment_rng=self.rng if self.augment else None)
            self.q.put(item)

    def get(self):
        return self.q.get()

    def close(self):
        self.stop = True
        try:
            while True:
                self.q.get_nowait()
        except queue.Empty:
            pass


def _atomic_save(obj, path):
    tmp = path + ".tmp"
    torch.save(obj, tmp)
    os.replace(tmp, path)


def evaluate(net, ds: ShardDataset, val_idx: np.ndarray, device, batch_size=1024, amp_ctx=None):
    net.eval()
    tot = {"policy_loss": 0.0, "value_loss": 0.0, "policy_top1": 0.0, "value_mse": 0.0}
    n = 0
    with torch.inference_mode():
        for s in range(0, len(val_idx), batch_size):
            idx = val_idx[s:s + batch_size]
            planes, pidx, pprob, wdl = ds.batch(idx)
            x = torch.from_numpy(planes).to(device)
            pi = torch.from_numpy(pidx).to(device)
            pp = torch.from_numpy(pprob).to(device)
            wt = torch.from_numpy(wdl).to(device)
            with (amp_ctx() if amp_ctx else _null()):
                pl, vl, logits, wl = losses(net, x, pi, pp, wt)
            b = len(idx)
            tot["policy_loss"] += pl.item() * b
            tot["value_loss"] += vl.item() * b
            tot["policy_top1"] += (logits.argmax(1) == pi[:, 0]).float().sum().item()
            probs = torch.softmax(wl.float(), 1)
            v_pred = probs[:, 0] - probs[:, 2]
            v_true = wt[:, 0] - wt[:, 2]
            tot["value_mse"] += ((v_pred - v_true) ** 2).sum().item()
            n += b
    net.train()
    return {k: v / max(n, 1) for k, v in tot.items()}


class _null:
    def __enter__(self):
        return None

    def __exit__(self, *a):
        return False


def train(cfg: DistillConfig, metrics_log=None, verbose=True) -> str:
    """Runs (or resumes) a training run. Returns the path of the final model."""
    os.makedirs(cfg.run_dir, exist_ok=True)
    torch.manual_seed(cfg.seed)
    if cfg.threads:
        torch.set_num_threads(cfg.threads)
    device = M.resolve_train_device(cfg.device)

    # ---------------- data ----------------
    ds = ShardDataset(slots=cfg.slots)
    known_val = set()

    def scan():
        paths = []
        for si, d in enumerate(cfg.data_dirs):
            for p in list_shards(d):
                source_of.setdefault(p, si)
                paths.append(p)
        new = [p for p in paths if p not in ds.paths]
        if not new:
            return 0
        before = ds.size
        starts = {}
        added = 0
        for p in new:
            start = ds.size
            got = ds.add_shards([p], max_positions=cfg.max_positions)
            if got:
                starts[p] = (start, start + got)
                if _is_val_shard(p, cfg.val_fraction):
                    known_val.add(p)
                added += got
            if cfg.max_positions and ds.size >= cfg.max_positions:
                break
        ranges["all"].update(starts)
        return ds.size - before

    ranges = {"all": {}}
    source_of = {}
    scan()
    if ds.size == 0:
        raise SystemExit(f"No training shards found in {cfg.data_dirs}. Run `python tabula.py datagen` first.")
    if not known_val:   # guarantee a validation set even with very few shards
        first = sorted(ranges["all"])[0]
        known_val.add(first)

    n_sources = len(cfg.data_dirs)

    def split():
        tr = [[] for _ in range(n_sources)]
        va = []
        for p, (a, b) in ranges["all"].items():
            if p in known_val:
                va.append(np.arange(a, b))
            else:
                tr[source_of.get(p, 0)].append(np.arange(a, b))
        pools = [np.concatenate(t) if t else np.arange(0) for t in tr]
        va = np.concatenate(va) if va else np.arange(0)
        return pools, va

    pools, val_idx = split()
    if sum(len(p) for p in pools) == 0:   # tiny datasets: share the single shard
        pools = [val_idx]
    train_idx = np.concatenate([p for p in pools if len(p)])
    vrng = np.random.default_rng(12345)
    val_eval_idx = val_idx if len(val_idx) <= cfg.val_max_positions else \
        np.sort(vrng.choice(val_idx, cfg.val_max_positions, replace=False))

    total_steps = cfg.steps or max(1, int(cfg.epochs * len(train_idx) / cfg.batch_size))

    # ---------------- model / optimizer ----------------
    ckpt_path = os.path.join(cfg.run_dir, "train_state.pt")
    start_step = 0
    if cfg.resume and os.path.exists(ckpt_path):
        state = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        net = M.ChessNet.from_config(state["network_config"])
        net.load_state_dict(state["model_state_dict"])
        net.to(device)
        opt = make_optimizer(net, cfg.lr, cfg.weight_decay)
        opt.load_state_dict(state["optimizer_state_dict"])
        start_step = int(state["step"])
        total_steps = int(state.get("total_steps", total_steps))
        best_val = float(state.get("best_val", float("inf")))
        if verbose:
            print(f"[train] resumed {ckpt_path} at step {start_step}/{total_steps}")
    else:
        if cfg.init_from:
            net = M.load_network(cfg.init_from, "cpu")
            net.train()
        else:
            net = M.build_network(cfg.preset)
        if not net.has_wdl:
            raise SystemExit("distillation needs a WDL-head preset (se6x64 / se8x96 / se10x128)")
        net.to(device)
        opt = make_optimizer(net, cfg.lr, cfg.weight_decay)
        best_val = float("inf")
    net.train()

    amp_ctx = None
    scaler = None
    if cfg.amp != "off" and device.type in ("cuda", "xpu"):
        dtype = torch.bfloat16 if cfg.amp == "bf16" else torch.float16
        amp_ctx = lambda: torch.autocast(device_type=device.type, dtype=dtype)
        if dtype == torch.float16:
            scaler = torch.amp.GradScaler(device.type)

    if verbose:
        print(f"[train] device={device} preset={net.config} params={M.count_parameters(net):,}")
        print(f"[train] data: {ds.size:,} positions ({len(train_idx):,} train / {len(val_idx):,} val) "
              f"from {len(ds.paths)} shards; {total_steps:,} steps of batch {cfg.batch_size} "
              f"(~{total_steps * cfg.batch_size / max(1, len(train_idx)):.2f} epochs)")

    state_lock = threading.Lock()
    weights = cfg.data_weights if cfg.data_weights and len(cfg.data_weights) == len(pools) else None
    current = {"pools": pools, "weights": weights}
    pref = _Prefetcher(ds, lambda: current, cfg.batch_size, cfg.seed + start_step, augment=cfg.augment)
    pref.lock = state_lock

    t0 = time.time()
    last_log = t0
    window = {"p": 0.0, "v": 0.0, "n": 0}
    step = start_step
    deadline = t0 + cfg.hours * 3600 if cfg.hours else None

    def save_state(tag="train_state.pt"):
        _atomic_save({
            "model_state_dict": net.state_dict(), "network_config": net.config,
            "optimizer_state_dict": opt.state_dict(), "step": step, "total_steps": total_steps,
            "best_val": best_val, "config": asdict(cfg), "data_positions": ds.size,
        }, os.path.join(cfg.run_dir, tag))

    def export(name, extra=None):
        payload = {"model_state_dict": {k: v.detach().cpu() for k, v in net.state_dict().items()},
                   "network_config": net.config, "step": step, "data_positions": ds.size,
                   "trained_on": cfg.data_dirs, "kind": "tabula-net"}
        if extra:
            payload.update(extra)
        _atomic_save(payload, os.path.join(cfg.run_dir, name))

    last_eval = [None]

    def run_eval():
        nonlocal best_val
        with state_lock:
            m = evaluate(net, ds, val_eval_idx, device, amp_ctx=amp_ctx)
        last_eval[0] = step
        val_loss = m["policy_loss"] + cfg.value_weight * m["value_loss"]
        improved = val_loss < best_val
        if improved:
            best_val = val_loss
            export("best.pt", {"val": m})
        if verbose:
            print(f"[val]   step {step:>7,}  policy {m['policy_loss']:.4f}  value {m['value_loss']:.4f}  "
                  f"top1 {m['policy_top1']*100:.1f}%  v_mse {m['value_mse']:.4f}"
                  + ("  * best" if improved else ""), flush=True)
        if metrics_log is not None:
            metrics_log.log_event({"type": "distill_val", "step": step, **m,
                                   "run": os.path.basename(cfg.run_dir)})

    try:
        while step < total_steps:
            if deadline and time.time() > deadline:
                if verbose:
                    print("[train] time budget reached")
                break
            lr = lr_at(step, total_steps, cfg)
            for g in opt.param_groups:
                g["lr"] = lr
            planes, pidx, pprob, wdl = pref.get()
            x = torch.from_numpy(planes).to(device, non_blocking=True)
            pi = torch.from_numpy(pidx).to(device, non_blocking=True)
            pp = torch.from_numpy(pprob).to(device, non_blocking=True)
            wt = torch.from_numpy(wdl).to(device, non_blocking=True)
            with (amp_ctx() if amp_ctx else _null()):
                pl, vl, _logits, _wl = losses(net, x, pi, pp, wt)
                loss = pl + cfg.value_weight * vl
            opt.zero_grad(set_to_none=True)
            if scaler is not None:
                scaler.scale(loss).backward()
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0)
                scaler.step(opt)
                scaler.update()
            else:
                loss.backward()
                torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0)
                opt.step()
            if not torch.isfinite(loss):
                raise RuntimeError(f"non-finite loss at step {step}")
            step += 1
            window["p"] += pl.item()
            window["v"] += vl.item()
            window["n"] += 1

            now = time.time()
            if now - last_log >= 30 or step == total_steps:
                n = max(window["n"], 1)
                sps = n * cfg.batch_size / (now - last_log)
                eta = (total_steps - step) * cfg.batch_size / max(sps, 1e-9)
                if verbose:
                    print(f"[train] step {step:>7,}/{total_steps:,}  lr {lr:.2e}  "
                          f"policy {window['p']/n:.4f}  value {window['v']/n:.4f}  "
                          f"{sps:,.0f} pos/s  eta {eta/3600:.1f}h", flush=True)
                if metrics_log is not None:
                    metrics_log.log_event({"type": "distill_step", "step": step, "lr": lr,
                                           "policy_loss": window["p"] / n, "value_loss": window["v"] / n,
                                           "positions_per_sec": sps, "run": os.path.basename(cfg.run_dir)})
                window = {"p": 0.0, "v": 0.0, "n": 0}
                last_log = now

            if cfg.watch_data_interval and step % cfg.watch_data_interval == 0:
                with state_lock:
                    added = scan()
                    if added:
                        new_pools, _va = split()
                        if sum(len(p) for p in new_pools):
                            current["pools"] = new_pools
                if added and verbose:
                    print(f"[train] picked up {added:,} new positions (now {ds.size:,})")

            if step % cfg.eval_interval == 0 or step == total_steps:
                run_eval()
            if step % cfg.checkpoint_interval == 0:
                save_state()
                export("latest.pt")
        # stopped by the time budget (or finished): make sure the final
        # weights were validated, so best.pt really is the best seen
        if last_eval[0] != step and step > start_step:
            run_eval()
    except KeyboardInterrupt:
        if verbose:
            print("\n[train] interrupted -- saving")
    finally:
        pref.close()
        save_state()
        export("latest.pt")
    final = os.path.join(cfg.run_dir, "best.pt")
    if not os.path.exists(final):
        final = os.path.join(cfg.run_dir, "latest.pt")
    if verbose:
        print(f"[train] done at step {step:,}; best val loss {best_val:.4f}; model: {final}")
    return final

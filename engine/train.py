"""
engine/train.py — the training half of the pipeline: combined policy+value
loss, a single gradient step, a minimal configurable training loop, and
full (model + optimizer + step + config) checkpointing.

==============================================================================
LOSS FORMULATION
==============================================================================
policy_loss = -mean_over_batch( sum_a  pi(a) * log_softmax(policy_logits)(a) )

This is cross-entropy against the full MCTS visit-count DISTRIBUTION pi
(not against a single "correct" move) — softmax is applied via
F.log_softmax (numerically stable, avoids computing softmax then log
separately, which is the "inappropriate formulation" the Phase 4 spec
warns against: naive log(softmax(x)) can lose precision or blow up for
extreme logits, whereas log_softmax computes it directly and stably).

value_loss = mean_over_batch( (value_pred - z)^2 )     [standard MSE]

total_loss = POLICY_LOSS_WEIGHT * policy_loss + VALUE_LOSS_WEIGHT * value_loss
(both default to 1.0 — see config.py for the reasoning)

==============================================================================
TARGET VALIDATION -- NOT SILENT RENORMALIZATION
==============================================================================
Before computing the loss, `compute_loss` validates that every policy row
sums to ~1 and has no negative entries, and that every value target is
finite and within [-1, 1]. If any of this fails, it raises ValueError with
the specific row(s)/values at fault. It does NOT renormalize a bad target
and proceed — a corrupted policy target is a bug upstream (self-play or the
replay buffer), and training through it silently would hide that bug
instead of surfacing it.

==============================================================================
DEVICE HANDLING
==============================================================================
`train_step` takes NumPy arrays (as the replay buffer returns) and moves
them to `device` exactly once per call. It assumes the caller has already
moved `net` to `device` once (outside the training loop, not per step) --
this module never calls `.to(device)` on the network itself, only on the
per-step data tensors, to avoid the "moving tensors between CPU and GPU
unnecessarily" the spec warns against.
"""
import os
import time
from typing import Dict, List, Optional

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

import config
from engine.replay_buffer import ReplayBuffer


def _validate_policy_batch(policies: torch.Tensor) -> None:
    if policies.dim() != 2 or policies.shape[1] != config.ACTION_SPACE_SIZE:
        raise ValueError(f"policies must have shape (batch, {config.ACTION_SPACE_SIZE}), got {tuple(policies.shape)}")
    if torch.any(policies < -1e-6):
        bad_rows = torch.where((policies < -1e-6).any(dim=1))[0].tolist()
        raise ValueError(f"policy batch contains negative values in rows {bad_rows}")
    sums = policies.sum(dim=1)
    bad = torch.where((sums - 1.0).abs() > 1e-3)[0]
    if bad.numel() > 0:
        raise ValueError(
            f"policy batch rows {bad.tolist()} do not sum to 1.0 "
            f"(sums={sums[bad].tolist()}). Not renormalizing -- this indicates a bug upstream."
        )


def _validate_value_batch(values: torch.Tensor) -> None:
    if not torch.isfinite(values).all():
        raise ValueError("value batch contains NaN or Inf")
    if torch.any(values < -1.0 - 1e-6) or torch.any(values > 1.0 + 1e-6):
        raise ValueError(f"value batch contains entries outside [-1, 1]: "
                          f"min={values.min().item()}, max={values.max().item()}")


def compute_loss(
    net: nn.Module,
    states: torch.Tensor,
    policies: torch.Tensor,
    values: torch.Tensor,
    policy_loss_weight: Optional[float] = None,
    value_loss_weight: Optional[float] = None,
):
    """states/policies/values are already torch tensors on the correct
    device. Returns (total_loss, policy_loss, value_loss) as torch scalar
    tensors WITH gradients attached (not detached) -- callers that only
    want float values should call .item() themselves; this function
    deliberately doesn't, so gradient-flow tests can call .backward()
    directly on what this returns."""
    _validate_policy_batch(policies)
    _validate_value_batch(values)

    policy_loss_weight = policy_loss_weight if policy_loss_weight is not None else config.POLICY_LOSS_WEIGHT
    value_loss_weight = value_loss_weight if value_loss_weight is not None else config.VALUE_LOSS_WEIGHT

    if getattr(net, "has_wdl", False):
        # WDL value head: cross-entropy against the outcome written as a
        # win/draw/loss distribution. z=+1 -> (1,0,0), z=0 -> (0,1,0),
        # z=-1 -> (0,0,1); a fractional z in between maps linearly.
        policy_logits, wdl_logits = net.forward_full(states)
        target = torch.stack([values.clamp(min=0.0), 1.0 - values.abs(), (-values).clamp(min=0.0)], dim=1)
        value_loss = -(target * F.log_softmax(wdl_logits, dim=1)).sum(dim=1).mean()
    else:
        policy_logits, value_pred = net(states)
        value_loss = F.mse_loss(value_pred, values)
    log_probs = F.log_softmax(policy_logits, dim=1)
    policy_loss = -(policies * log_probs).sum(dim=1).mean()
    total_loss = policy_loss_weight * policy_loss + value_loss_weight * value_loss
    return total_loss, policy_loss, value_loss


def create_optimizer(net: nn.Module, learning_rate: Optional[float] = None,
                      weight_decay: Optional[float] = None,
                      optimizer_name: Optional[str] = None) -> torch.optim.Optimizer:
    learning_rate = learning_rate if learning_rate is not None else config.TRAIN_LEARNING_RATE
    weight_decay = weight_decay if weight_decay is not None else config.TRAIN_WEIGHT_DECAY
    optimizer_name = (optimizer_name or config.TRAIN_OPTIMIZER).lower()
    if optimizer_name == "adamw":
        return torch.optim.AdamW(net.parameters(), lr=learning_rate, weight_decay=weight_decay)
    if optimizer_name == "adam":
        return torch.optim.Adam(net.parameters(), lr=learning_rate, weight_decay=weight_decay)
    raise ValueError(f"Unknown optimizer '{optimizer_name}' (expected 'adamw' or 'adam')")


def train_step(
    net: nn.Module,
    optimizer: torch.optim.Optimizer,
    states_np: np.ndarray,
    policies_np: np.ndarray,
    values_np: np.ndarray,
    device: torch.device,
    grad_clip_norm: Optional[float] = None,
    policy_loss_weight: Optional[float] = None,
    value_loss_weight: Optional[float] = None,
) -> Dict[str, float]:
    """One full gradient step: zero_grad -> forward -> loss -> backward ->
    [clip] -> step. Raises RuntimeError (does not silently proceed) if the
    loss or any gradient is non-finite -- see module docstring on numerical
    stability. Returns a stats dict of plain floats (all values already
    .item()'d, safe to log/store without holding onto graph memory)."""
    grad_clip_norm = grad_clip_norm if grad_clip_norm is not None else config.TRAIN_GRAD_CLIP_NORM

    net.train()
    states = torch.from_numpy(states_np).to(device)
    policies = torch.from_numpy(policies_np).to(device)
    values = torch.from_numpy(values_np).to(device)

    optimizer.zero_grad()
    total_loss, policy_loss, value_loss = compute_loss(
        net, states, policies, values, policy_loss_weight, value_loss_weight
    )

    if not torch.isfinite(total_loss):
        raise RuntimeError(f"Non-finite total_loss={total_loss.item()} -- stopping rather than "
                            f"stepping the optimizer into a corrupted state.")

    total_loss.backward()

    for name, p in net.named_parameters():
        if p.grad is not None and not torch.isfinite(p.grad).all():
            raise RuntimeError(f"Non-finite gradient in parameter '{name}' -- stopping rather than "
                                f"stepping the optimizer into a corrupted state.")

    grad_norm = torch.nn.utils.clip_grad_norm_(net.parameters(), max_norm=grad_clip_norm)

    optimizer.step()

    return {
        "total_loss": total_loss.item(),
        "policy_loss": policy_loss.item(),
        "value_loss": value_loss.item(),
        "grad_norm": float(grad_norm),
    }


def run_training(
    net: nn.Module,
    optimizer: torch.optim.Optimizer,
    replay_buffer: ReplayBuffer,
    num_steps: int,
    device: torch.device,
    rng: np.random.Generator,
    batch_size: Optional[int] = None,
    grad_clip_norm: Optional[float] = None,
    checkpoint_interval: Optional[int] = None,
    checkpoint_dir: Optional[str] = None,
    start_step: int = 0,
) -> List[Dict[str, float]]:
    """Minimal training loop: sample a batch, train_step, repeat. Optionally
    checkpoints every `checkpoint_interval` steps if `checkpoint_dir` is
    given. Returns the list of per-step stats dicts (for inspection --
    e.g. plotting the loss curve, or the tiny-overfit test checking it
    actually went down)."""
    batch_size = batch_size if batch_size is not None else config.TRAIN_BATCH_SIZE
    history = []
    for i in range(num_steps):
        step = start_step + i
        states, policies, values = replay_buffer.sample(batch_size, rng)
        stats = train_step(net, optimizer, states, policies, values, device, grad_clip_norm=grad_clip_norm)
        stats["step"] = step
        history.append(stats)
        if checkpoint_interval and checkpoint_dir and (step + 1) % checkpoint_interval == 0:
            path = os.path.join(checkpoint_dir, f"checkpoint_step{step + 1}.pt")
            save_training_checkpoint(path, net, optimizer, step + 1, {})
    return history


# ---------------------------------------------------------------------------
# Full checkpointing (model + optimizer + step + config + best-effort RNG
# state) -- NOT just model weights, per Phase 4 requirement #7.
# ---------------------------------------------------------------------------


def save_training_checkpoint(
    path: str,
    net: nn.Module,
    optimizer: torch.optim.Optimizer,
    step: int,
    config_snapshot: dict,
    numpy_rng: Optional[np.random.Generator] = None,
) -> None:
    payload = {
        "model_state_dict": net.state_dict(),
        "network_config": net.config,
        "optimizer_state_dict": optimizer.state_dict(),
        "step": step,
        "config_snapshot": config_snapshot,
        "torch_rng_state": torch.get_rng_state(),
    }
    # CUDA RNG state, saved only when CUDA is actually available so CPU-only
    # runs are entirely unaffected (no extra keys, no import-time CUDA
    # initialization). get_rng_state_all() covers every visible device.
    if torch.cuda.is_available():
        payload["cuda_rng_state_all"] = torch.cuda.get_rng_state_all()
    if numpy_rng is not None:
        # np.random.Generator's bit_generator state is a plain (picklable)
        # dict -- captured "if practical" per the requirement; best-effort,
        # since not every caller will have a single canonical rng to save.
        payload["numpy_rng_state"] = numpy_rng.bit_generator.state
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    torch.save(payload, path)


def load_training_checkpoint(
    path: str,
    net: nn.Module,
    optimizer: torch.optim.Optimizer,
    device: str = "cpu",
    numpy_rng: Optional[np.random.Generator] = None,
) -> dict:
    """Loads model + optimizer state in place. Raises if the checkpoint's
    architecture doesn't match `net`'s (same reasoning as Phase 1's
    load_checkpoint: fail loudly rather than load mismatched weights
    silently). Restores torch's global RNG state, and `numpy_rng`'s state
    if both the checkpoint has one saved and a generator was passed in to
    restore it into. Returns the full payload dict so callers can read
    `step`/`config_snapshot` directly."""
    payload = torch.load(path, map_location=device, weights_only=False)
    if payload.get("network_config") != net.config:
        raise ValueError(
            f"Checkpoint architecture {payload.get('network_config')} does not match "
            f"network architecture {net.config}"
        )
    net.load_state_dict(payload["model_state_dict"])
    optimizer.load_state_dict(payload["optimizer_state_dict"])
    if "torch_rng_state" in payload:
        torch.set_rng_state(payload["torch_rng_state"])
    # Restore CUDA RNG only if the checkpoint has it AND this machine has
    # CUDA. A CUDA checkpoint loaded on a CPU-only box simply skips this
    # (rather than raising); a CPU checkpoint on a CUDA box leaves CUDA RNG
    # untouched. Note: restoring RNG state does NOT by itself guarantee
    # bitwise-identical CUDA results -- cuDNN autotuning and various
    # non-deterministic CUDA kernels remain sources of nondeterminism unless
    # separately constrained (torch.use_deterministic_algorithms etc.).
    if "cuda_rng_state_all" in payload and torch.cuda.is_available():
        saved = payload["cuda_rng_state_all"]
        if len(saved) == torch.cuda.device_count():
            torch.cuda.set_rng_state_all(saved)
        else:
            raise ValueError(
                f"Checkpoint has CUDA RNG state for {len(saved)} device(s) but this machine "
                f"has {torch.cuda.device_count()}. Refusing to restore a partial/mismatched "
                "CUDA RNG state rather than silently continuing with inconsistent randomness."
            )
    if numpy_rng is not None and "numpy_rng_state" in payload:
        numpy_rng.bit_generator.state = payload["numpy_rng_state"]
    return payload

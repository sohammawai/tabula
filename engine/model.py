"""
engine/model.py -- the AlphaZero-style network: a residual tower with two
heads, policy (logits over the 4672-action space from board_encoding.py) and
value (how good the position is for the side to move on the canonical board).

Two families share this one class:

  LEGACY presets "small" (64x4) / "medium" (128x6): plain residual blocks,
      1x1 policy head, a single tanh value in [-1, 1]. These are exactly the
      Phase 1-7 networks and are pinned by the original test suites.

  WARM-START presets "se6x64" / "se8x96" / "se10x128" (config.py):
      * squeeze-excitation in every residual block -- each block can rescale
        its channels from a global summary of the whole board, which is how
        Leela Chess Zero gets far more strength per FLOP out of small nets;
      * a 3x3 conv in the policy head (moves are spatial: a 1x1 head can only
        look at the from-square's own features);
      * a WIN/DRAW/LOSS value head: three logits instead of one tanh number.
        A position that is "+0.0" because it is dead drawn and one that is
        "+0.0" because it is a coin flip between mate for either side look
        identical to a scalar head; WDL tells them apart, and it is trained
        directly against Stockfish's own WDL estimates.

Interface (identical for both families, so MCTS, self-play, evaluation and
the legacy training loop work unchanged with either):
    net(x)              -> (policy_logits (B, 4672), value (B,) in [-1, 1])
                           for WDL nets value = P(win) - P(loss)
    net.forward_full(x) -> (policy_logits, raw value output): (B, 3) WDL
                           logits for WDL nets, the (B,) tanh value otherwise
    net.has_wdl         -> which family this is

The policy head never masks illegal moves -- that is the caller's job.
"""
import os
from typing import Optional

import torch
import torch.nn as nn
import torch.nn.functional as F

import config


class SqueezeExcite(nn.Module):
    """Leela-style SE: global average -> FC -> FC -> per-channel scale AND bias."""

    def __init__(self, channels: int, ratio: int = 4):
        super().__init__()
        self.fc1 = nn.Linear(channels, channels // ratio)
        self.fc2 = nn.Linear(channels // ratio, 2 * channels)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        s = x.mean(dim=(2, 3))
        s = self.fc2(F.relu(self.fc1(s)))
        w, b = s.chunk(2, dim=1)
        return x * torch.sigmoid(w)[:, :, None, None] + b[:, :, None, None]


class ResidualBlock(nn.Module):
    def __init__(self, channels: int, se: bool = False):
        super().__init__()
        self.conv1 = nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(channels)
        self.conv2 = nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(channels)
        self.se = SqueezeExcite(channels) if se else None

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        residual = x
        out = F.relu(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        if self.se is not None:
            out = self.se(out)
        return F.relu(out + residual)


class ChessNet(nn.Module):
    def __init__(self, in_planes: int, filters: int, num_blocks: int, action_space: int,
                 se: bool = False, value_head: str = "tanh", policy_head: str = "1x1"):
        super().__init__()
        if value_head not in ("tanh", "wdl"):
            raise ValueError(f"value_head must be 'tanh' or 'wdl', got {value_head!r}")
        if policy_head not in ("1x1", "conv3"):
            raise ValueError(f"policy_head must be '1x1' or 'conv3', got {policy_head!r}")
        # Self-describing checkpoints: the config records the exact
        # architecture. The three newer keys are only present when they
        # differ from the legacy defaults, so legacy configs (and therefore
        # legacy checkpoints) are unchanged.
        self.config = {
            "in_planes": in_planes,
            "filters": filters,
            "num_blocks": num_blocks,
            "action_space": action_space,
        }
        if se:
            self.config["se"] = True
        if value_head != "tanh":
            self.config["value_head"] = value_head
        if policy_head != "1x1":
            self.config["policy_head"] = policy_head
        self.has_wdl = value_head == "wdl"

        self.input_conv = nn.Conv2d(in_planes, filters, kernel_size=3, padding=1, bias=False)
        self.input_bn = nn.BatchNorm2d(filters)
        self.res_blocks = nn.ModuleList([ResidualBlock(filters, se=se) for _ in range(num_blocks)])

        # Policy head: fully convolutional -> 73 move-type planes per
        # from-square, matching the 8x8x73 action layout exactly (asserted by
        # tests/test_phase1.py). No dense layer: an earlier Linear(2048, 4672)
        # head was 96% of the small network's parameters.
        assert action_space == 8 * 8 * 73, "policy head assumes the 8x8x73 action layout"
        if policy_head == "conv3":
            self.policy_hidden_conv = nn.Conv2d(filters, filters, kernel_size=3, padding=1, bias=False)
            self.policy_hidden_bn = nn.BatchNorm2d(filters)
            self.policy_out_conv = nn.Conv2d(filters, 73, kernel_size=1, bias=True)
        else:
            self.policy_hidden_conv = nn.Conv2d(filters, 32, kernel_size=1, bias=False)
            self.policy_hidden_bn = nn.BatchNorm2d(32)
            self.policy_out_conv = nn.Conv2d(32, 73, kernel_size=1, bias=True)

        if self.has_wdl:
            self.value_conv = nn.Conv2d(filters, 32, kernel_size=1, bias=False)
            self.value_bn = nn.BatchNorm2d(32)
            self.value_fc1 = nn.Linear(32 * 8 * 8, 128)
            self.value_fc2 = nn.Linear(128, 3)
        else:
            self.value_conv = nn.Conv2d(filters, 8, kernel_size=1, bias=False)
            self.value_bn = nn.BatchNorm2d(8)
            self.value_fc1 = nn.Linear(8 * 8 * 8, 64)
            self.value_fc2 = nn.Linear(64, 1)

    @classmethod
    def from_config(cls, cfg: dict) -> "ChessNet":
        return cls(in_planes=cfg["in_planes"], filters=cfg["filters"], num_blocks=cfg["num_blocks"],
                   action_space=cfg["action_space"], se=cfg.get("se", False),
                   value_head=cfg.get("value_head", "tanh"), policy_head=cfg.get("policy_head", "1x1"))

    def _trunk(self, x):
        x = F.relu(self.input_bn(self.input_conv(x)))
        for block in self.res_blocks:
            x = block(x)
        return x

    def _policy(self, x):
        p = F.relu(self.policy_hidden_bn(self.policy_hidden_conv(x)))
        p = self.policy_out_conv(p)  # (B, 73, 8, 8) = (batch, plane, rank, file)
        # (B, rank, file, plane) -> flat index (rank*8+file)*73+plane, the
        # board_encoding convention.
        return p.permute(0, 2, 3, 1).reshape(p.shape[0], -1)

    def _value_raw(self, x):
        v = F.relu(self.value_bn(self.value_conv(x))).flatten(1)
        v = self.value_fc2(F.relu(self.value_fc1(v)))
        if self.has_wdl:
            return v                                 # (B, 3) logits
        return torch.tanh(v).squeeze(-1)             # (B,)

    def forward_full(self, x: torch.Tensor):
        t = self._trunk(x)
        return self._policy(t), self._value_raw(t)

    def forward(self, x: torch.Tensor):
        policy_logits, raw = self.forward_full(x)
        if self.has_wdl:
            probs = torch.softmax(raw, dim=1)
            return policy_logits, probs[:, 0] - probs[:, 2]
        return policy_logits, raw


def build_network(preset: Optional[str] = None) -> ChessNet:
    preset = preset or config.NETWORK_PRESET
    if preset not in config.NETWORK_PRESETS:
        raise ValueError(f"Unknown network preset '{preset}'. Options: {list(config.NETWORK_PRESETS)}")
    p = config.NETWORK_PRESETS[preset]
    return ChessNet(
        in_planes=config.NUM_INPUT_PLANES,
        filters=p["filters"],
        num_blocks=p["blocks"],
        action_space=config.ACTION_SPACE_SIZE,
        se=p.get("se", False),
        value_head=p.get("value_head", "tanh"),
        policy_head=p.get("policy_head", "1x1"),
    )


def count_parameters(net: nn.Module) -> int:
    return sum(p.numel() for p in net.parameters() if p.requires_grad)


def resolve_device(preference: Optional[str] = None) -> torch.device:
    """Device for the legacy pipeline (MCTS / self-play / evaluation):
    'cpu', 'cuda', or 'auto' (CUDA if available, else CPU). Unchanged from
    Phase 1. Training-time accelerator selection, which also knows about
    Intel GPUs, is resolve_train_device()."""
    preference = preference or config.DEVICE_PREFERENCE
    if preference == "cpu":
        return torch.device("cpu")
    if preference == "cuda":
        return torch.device("cuda")
    if preference == "xpu":
        return torch.device("xpu")
    if preference == "auto":
        return torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
    raise ValueError(f"Unknown device preference '{preference}'")


def xpu_available() -> bool:
    try:
        return hasattr(torch, "xpu") and torch.xpu.is_available()
    except Exception:
        return False


def resolve_train_device(preference: Optional[str] = None) -> torch.device:
    """'auto' -> CUDA, else Intel GPU (XPU, e.g. Arc / Core Ultra graphics),
    else CPU. Any accelerator is smoke-tested with a tiny forward/backward
    pass first and skipped if that fails, so a half-working driver falls
    back to the CPU instead of crashing hours into a run."""
    preference = (preference or "auto").lower()
    if preference in ("cpu", "cuda", "xpu"):
        return torch.device(preference)
    for kind, ok in (("cuda", torch.cuda.is_available()), ("xpu", xpu_available())):
        if ok and _smoke_test(torch.device(kind)):
            return torch.device(kind)
    return torch.device("cpu")


def _smoke_test(device: torch.device) -> bool:
    try:
        net = ChessNet(config.NUM_INPUT_PLANES, 16, 1, config.ACTION_SPACE_SIZE, se=True,
                       value_head="wdl", policy_head="conv3").to(device)
        x = torch.randn(4, config.NUM_INPUT_PLANES, 8, 8, device=device)
        p, v = net.forward_full(x)
        (p.mean() + v.mean()).backward()
        return bool(torch.isfinite(p).all().item())
    except Exception as e:
        print(f"[device] {device} failed a smoke test ({e}); falling back")
        return False


def save_checkpoint(net: nn.Module, path: str, extra: Optional[dict] = None) -> None:
    """Weights + architecture config (no optimizer state; the training-time
    checkpoint with optimizer state lives in engine/train.py)."""
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    payload = {"model_state_dict": net.state_dict(), "network_config": net.config}
    if extra:
        payload.update(extra)
    tmp = path + ".tmp"
    torch.save(payload, tmp)
    os.replace(tmp, path)


def load_checkpoint(net: nn.Module, path: str, device: str = "cpu") -> dict:
    """Loads weights into `net` in place; raises on an architecture mismatch."""
    payload = torch.load(path, map_location=device, weights_only=False)
    if payload.get("network_config") != net.config:
        raise ValueError(
            f"Checkpoint architecture {payload.get('network_config')} does not match "
            f"network architecture {net.config}"
        )
    net.load_state_dict(payload["model_state_dict"])
    return payload


def load_network(path: str, device="cpu") -> ChessNet:
    """Builds the right architecture from a checkpoint's own config and loads
    it (eval mode). Works for every checkpoint type in this project."""
    payload = torch.load(path, map_location=str(device), weights_only=False)
    net = ChessNet.from_config(payload["network_config"])
    net.load_state_dict(payload["model_state_dict"])
    net.to(device)
    net.eval()
    net.checkpoint_meta = {k: v for k, v in payload.items()
                           if k not in ("model_state_dict", "optimizer_state_dict", "network_config")
                           and not k.endswith("rng_state") and not k.endswith("rng_state_all")}
    return net

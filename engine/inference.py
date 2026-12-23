"""
engine/inference.py -- network evaluation backends for the play-strength
search. All of them take a float32 batch (B, 18, 8, 8) and return
    policy_logits  (B, 4672) float32
    value          (B,)      float32 in [-1, 1], side-to-move perspective
    wdl            (B, 3)    float32 probabilities, or None for tanh nets

  TorchEvaluator  -- PyTorch, any device. Always available.
  OnnxEvaluator   -- ONNX Runtime on CPU. Typically 1.5-3x faster than eager
                     PyTorch for these small convolutions at small batch
                     sizes, which is exactly the regime MCTS runs in.

make_evaluator() picks ONNX Runtime when it is installed and the model's
.onnx export exists (or can be created), otherwise PyTorch.
"""
import functools
import os
from typing import Optional

import numpy as np
import torch

from engine import model as M


def default_threads() -> int:
    n = os.cpu_count() or 2
    return max(1, min(8, n))


class TorchEvaluator:
    def __init__(self, net: torch.nn.Module, device="cpu", threads: Optional[int] = None):
        self.net = net.eval()
        self.device = torch.device(device)
        self.net.to(self.device)
        if threads:
            torch.set_num_threads(threads)
        self.has_wdl = getattr(net, "has_wdl", False)
        self.name = "torch"

    def __call__(self, x: np.ndarray):
        with torch.inference_mode():
            t = torch.from_numpy(x).to(self.device)
            logits, raw = self.net.forward_full(t)
            logits = logits.float().cpu().numpy()
            if self.has_wdl:
                wdl = torch.softmax(raw.float(), dim=1).cpu().numpy()
                return logits, wdl[:, 0] - wdl[:, 2], wdl
            return logits, raw.float().cpu().numpy(), None


class OnnxEvaluator:
    def __init__(self, onnx_path: str, threads: Optional[int] = None):
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads or default_threads()
        so.inter_op_num_threads = 1
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        # load from bytes: no file handle stays open, so the model file can be
        # replaced on Windows while an engine is running
        with open(onnx_path, "rb") as f:
            model_bytes = f.read()
        self.sess = ort.InferenceSession(model_bytes, so, providers=["CPUExecutionProvider"])
        outs = [o.name for o in self.sess.get_outputs()]
        self.has_wdl = "wdl" in outs
        self.name = "onnxruntime"

    def __call__(self, x: np.ndarray):
        if self.has_wdl:
            logits, value, wdl = self.sess.run(["policy", "value", "wdl"], {"input": x})
            return logits, value, wdl
        logits, value = self.sess.run(["policy", "value"], {"input": x})
        return logits, value, None


class GpuEvaluator(TorchEvaluator):
    """PyTorch on an Intel Arc (xpu) or NVIDIA (cuda) GPU, optionally fp16.
    GPUs need bigger batches to pay off, so it advertises a preferred MCTS
    batch size that Search picks up when the caller does not set one."""
    def __init__(self, net, device="xpu", half=True, preferred_batch=48):
        super().__init__(net, device=device)
        self.half = half
        if half:
            self.net.half()
        self.preferred_batch = preferred_batch
        self.name = f"torch-{device}{'-fp16' if half else ''}"

    def __call__(self, x: np.ndarray):
        with torch.inference_mode():
            t = torch.from_numpy(x).to(self.device, non_blocking=True)
            if self.half:
                t = t.half()
            logits, raw = self.net.forward_full(t)
            logits = logits.float().cpu().numpy()
            if self.has_wdl:
                wdl = torch.softmax(raw.float(), dim=1).cpu().numpy()
                return logits, wdl[:, 0] - wdl[:, 2], wdl
            return logits, raw.float().cpu().numpy(), None


class OpenVinoEvaluator:
    """Intel OpenVINO on the integrated GPU ("GPU") or the CPU ("CPU").
    The network is compiled for one fixed batch size (padded when a search
    sends fewer positions), which is what Intel GPUs run fastest; compiled
    kernels are cached on disk so later engine starts take a second."""
    def __init__(self, onnx_path: str, device: str = "GPU", batch: int = 16, half: bool = True,
                 threads: Optional[int] = None):
        import openvino as ov
        core = ov.Core()
        cache = os.path.join(os.path.dirname(os.path.abspath(onnx_path)), "ov_cache")
        try:
            os.makedirs(cache, exist_ok=True)
            core.set_property({"CACHE_DIR": cache})
        except Exception:
            pass
        model = core.read_model(onnx_path)
        model.reshape({model.inputs[0].get_any_name(): [batch, 18, 8, 8]})
        cfg = {"PERFORMANCE_HINT": "LATENCY"}
        if device.upper().startswith("GPU"):
            cfg["INFERENCE_PRECISION_HINT"] = "f16" if half else "f32"
        else:
            cfg["INFERENCE_PRECISION_HINT"] = "f32"   # CPUs with bf16 would otherwise change the engine's choices
            if threads:
                cfg["INFERENCE_NUM_THREADS"] = int(threads)
        self.compiled = core.compile_model(model, device, cfg)
        self.req = self.compiled.create_infer_request()
        names = [o.get_any_name() for o in self.compiled.outputs]
        self.out = {n: self.compiled.outputs[i] for i, n in enumerate(names)}
        self.has_wdl = "wdl" in self.out
        self.batch = batch
        self.preferred_batch = batch
        self.x = np.zeros((batch, 18, 8, 8), dtype=np.float32)
        self.name = f"openvino-{device.lower()}{'-f16' if half and device.upper().startswith('GPU') else ''}"

    def _run(self, x):
        n = len(x)
        self.x[:n] = x
        if n < self.batch:
            self.x[n:] = 0.0
        r = self.req.infer({0: self.x})
        logits = np.array(r[self.out["policy"]][:n], dtype=np.float32)
        value = np.array(r[self.out["value"]][:n], dtype=np.float32).reshape(-1)
        wdl = np.array(r[self.out["wdl"]][:n], dtype=np.float32) if self.has_wdl else None
        return logits, value, wdl

    def __call__(self, x: np.ndarray):
        if len(x) <= self.batch:
            return self._run(x)
        parts = [self._run(x[i:i + self.batch]) for i in range(0, len(x), self.batch)]
        return (np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]),
                np.concatenate([p[2] for p in parts]) if self.has_wdl else None)


def openvino_available() -> bool:
    try:
        import openvino  # noqa: F401
        return True
    except Exception:
        return False


def inference_preference() -> Optional[dict]:
    """What `tabula.py accel` measured and saved in models/inference.json:
    {"backend": "openvino"|"gpu"|"onnx", "device": ..., "batch": ..., "threads": ...}."""
    try:
        import json
        with open(GPU_CONFIG) as f:
            cfg = json.load(f)
        return cfg if cfg.get("backend") in ("openvino", "gpu", "onnx") else None
    except Exception:
        return None


def gpu_device() -> Optional[str]:
    try:
        if hasattr(torch, "xpu") and torch.xpu.is_available():
            return "xpu"
    except Exception:
        pass
    if torch.cuda.is_available():
        return "cuda"
    return None


GPU_CONFIG = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models", "inference.json")


def gpu_preference() -> Optional[dict]:
    """The saved choice when it runs on a graphics chip (PyTorch or OpenVINO) that this computer has, else None."""
    cfg = inference_preference()
    if cfg and (cfg["backend"] == "gpu" or str(cfg.get("device", "")).upper().startswith("GPU")):
        return cfg if _chip_here(cfg["backend"]) else None
    return None


@functools.lru_cache(maxsize=None)
def _chip_here(backend: str) -> bool:
    """Whether this computer has a graphics chip for that choice. models/inference.json travels with the project, so on
    another computer or a server it can speak of a chip that is not there."""
    if backend == "gpu":
        return gpu_device() is not None
    try:
        import openvino
        return any(d.startswith("GPU") for d in openvino.Core().available_devices)
    except Exception:
        return False


def onnx_available() -> bool:
    try:
        import onnxruntime  # noqa: F401
        return True
    except Exception:
        return False


def _ensure_onnx(model_path: str) -> str:
    onnx_path = os.path.splitext(model_path)[0] + ".onnx"
    if not os.path.exists(onnx_path) or os.path.getmtime(onnx_path) < os.path.getmtime(model_path):
        from engine.export import export_onnx
        export_onnx(M.load_network(model_path, "cpu"), onnx_path)
    return onnx_path


def make_evaluator(model_path: str, backend: str = "auto", threads: Optional[int] = None, device="cpu"):
    """backend: auto | gpu | onnx | onnx-int8 | torch. auto = the GPU when `tabula.py gpu`
    measured it faster and saved models/inference.json, otherwise ONNX Runtime on the CPU. onnx-int8 uses the verified
    8-bit copy made by `tabula.py export --int8` (falls back to float)."""
    threads = threads or default_threads()
    pref = inference_preference() if backend == "auto" and str(device) == "cpu" else None
    if pref is not None:
        if pref["backend"] == "openvino" and openvino_available():
            onnx_path = _ensure_onnx(model_path)
            try:
                return OpenVinoEvaluator(onnx_path, device=pref.get("device", "GPU"), batch=int(pref.get("batch", 16)),
                                         half=pref.get("half", True), threads=pref.get("threads"))
            except Exception as e:
                print(f"[inference] OpenVINO failed ({e}); falling back")
        elif pref["backend"] == "gpu" and gpu_device():
            backend = "gpu"
        elif pref["backend"] == "onnx":
            backend = "onnx"
            threads = int(pref.get("threads") or threads)
    if backend == "openvino":
        return OpenVinoEvaluator(_ensure_onnx(model_path), device="GPU")
    if backend == "gpu":
        pref = gpu_preference() or {}
        dev = gpu_device()
        if dev is None:
            print("[inference] no usable GPU; falling back to the CPU")
            backend = "auto"
        else:
            net = M.load_network(model_path, "cpu")
            return GpuEvaluator(net, device=dev, half=pref.get("half", True),
                                preferred_batch=int(pref.get("batch", 48)))
    if backend == "onnx-int8" and onnx_available():
        q = os.path.splitext(model_path)[0] + ".int8.onnx"
        if os.path.exists(q) and os.path.getmtime(q) >= os.path.getmtime(model_path):
            return OnnxEvaluator(q, threads=threads)
        backend = "onnx"
    if backend in ("auto", "onnx") and onnx_available() and str(device) == "cpu":
        onnx_path = os.path.splitext(model_path)[0] + ".onnx"
        try:
            if (not os.path.exists(onnx_path)
                    or os.path.getmtime(onnx_path) < os.path.getmtime(model_path)):
                from engine.export import export_onnx
                export_onnx(M.load_network(model_path, "cpu"), onnx_path)
            return OnnxEvaluator(onnx_path, threads=threads)
        except Exception as e:
            if backend == "onnx":
                raise
            print(f"[inference] ONNX Runtime unavailable for this model ({e}); using PyTorch")
    net = M.load_network(model_path, device)
    return TorchEvaluator(net, device=device, threads=threads)

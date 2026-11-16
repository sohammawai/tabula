"""
engine/export.py -- ONNX export of a trained network.

The exported graph takes  input  (B, 18, 8, 8) float32  and returns
    policy (B, 4672) logits
    value  (B,)      side-to-move value in [-1, 1]
    wdl    (B, 3)    win/draw/loss probabilities (WDL networks only)
The same file runs in ONNX Runtime on any desktop CPU and in the browser via
onnxruntime-web, which is how the play-in-your-browser page uses the net.
"""
import os

import torch
import torch.nn as nn


class _ExportWrapper(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, x):
        logits, raw = self.net.forward_full(x)
        if getattr(self.net, "has_wdl", False):
            wdl = torch.softmax(raw, dim=1)
            return logits, wdl[:, 0] - wdl[:, 2], wdl
        return logits, raw


def export_onnx(net, path: str, opset: int = 17) -> str:
    net = net.eval().cpu()
    wrapper = _ExportWrapper(net).eval()
    x = torch.zeros(1, net.config["in_planes"], 8, 8)
    outputs = ["policy", "value", "wdl"] if getattr(net, "has_wdl", False) else ["policy", "value"]
    dyn = {"input": {0: "batch"}, **{o: {0: "batch"} for o in outputs}}
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    kwargs = dict(input_names=["input"], output_names=outputs, dynamic_axes=dyn, opset_version=opset)
    try:
        torch.onnx.export(wrapper, x, tmp, dynamo=False, **kwargs)
    except TypeError:           # older torch without the dynamo argument
        torch.onnx.export(wrapper, x, tmp, **kwargs)
    os.replace(tmp, path)
    return path


def publish_model(path: str) -> str:
    """Copies a trained network to models/tabula.pt (+ tabula.onnx): the file
    the UCI engine, the web app and the rating matches use by default."""
    import shutil
    import config
    from engine import model as M
    if not path or not os.path.exists(path):
        return None
    dst = os.path.join(config.MODELS_DIR, "tabula.pt")
    os.makedirs(config.MODELS_DIR, exist_ok=True)
    if os.path.abspath(path) != os.path.abspath(dst):
        shutil.copyfile(path, dst + ".tmp")
        for attempt in range(10):          # Windows: the file may be open in the web app for a moment
            try:
                os.replace(dst + ".tmp", dst)
                break
            except PermissionError:
                import time
                time.sleep(1.0)
    try:
        export_onnx(M.load_network(dst, "cpu"), os.path.splitext(dst)[0] + ".onnx")
    except Exception as e:
        print(f"[export] ONNX export skipped ({e}); the engine will use PyTorch")
    print(f"[model] published {dst}")
    return dst


def quantize_int8(model_path: str, out_path: str = None, data_dirs=None, n_calib: int = 2048,
                  n_check: int = 4096, verbose: bool = True) -> dict:
    """Static int8 quantization (ONNX Runtime, QDQ, per-channel weights) of a
    trained network, calibrated on real training positions, then CHECKED
    against the float network on held-out positions. Returns agreement stats;
    the int8 file is only kept when top-1 policy agreement >= 97% and the
    value error stays small, otherwise it is deleted and the float model
    stays in use."""
    import numpy as np
    import config
    from engine import model as M
    from engine.distill import _is_val_shard
    from engine.shards import ShardDataset, list_shards
    from onnxruntime.quantization import (CalibrationDataReader, QuantFormat, QuantType,
                                          quantize_static)
    import onnxruntime as ort

    data_dirs = data_dirs or [config.SL_DATA_DIR]
    fp32 = os.path.splitext(model_path)[0] + ".onnx"
    if not os.path.exists(fp32) or os.path.getmtime(fp32) < os.path.getmtime(model_path):
        export_onnx(M.load_network(model_path, "cpu"), fp32)
    out_path = out_path or os.path.splitext(model_path)[0] + ".int8.onnx"

    paths = [p for d in data_dirs for p in list_shards(d)]
    train_p = [p for p in paths if not _is_val_shard(p, config.DISTILL_VAL_FRACTION)][:8]
    val_p = [p for p in paths if _is_val_shard(p, config.DISTILL_VAL_FRACTION)][:4] or paths[-2:]
    rng = np.random.default_rng(0)

    def sample(ps, n):
        ds = ShardDataset(slots=config.POLICY_SLOTS)
        ds.add_shards(ps)
        idx = rng.choice(ds.size, size=min(n, ds.size), replace=False)
        return ds.batch(np.sort(idx))[0]

    calib = sample(train_p, n_calib)

    class Reader(CalibrationDataReader):
        def __init__(self, x, bs=64):
            self.b = [x[i:i + bs] for i in range(0, len(x), bs)]
            self.i = 0

        def get_next(self):
            if self.i >= len(self.b):
                return None
            self.i += 1
            return {"input": self.b[self.i - 1]}

    tmp = out_path + ".tmp"
    quantize_static(fp32, tmp, Reader(calib), quant_format=QuantFormat.QDQ, per_channel=True,
                    activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8)
    check = sample(val_p, n_check)
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    s32 = ort.InferenceSession(fp32, so, providers=["CPUExecutionProvider"])
    s8 = ort.InferenceSession(tmp, so, providers=["CPUExecutionProvider"])
    agree, vdiff, n = 0, 0.0, 0
    for i in range(0, len(check), 256):
        x = check[i:i + 256]
        p32, v32 = s32.run(["policy", "value"], {"input": x})
        p8, v8 = s8.run(["policy", "value"], {"input": x})
        agree += int((p32.argmax(1) == p8.argmax(1)).sum())
        vdiff += float(np.abs(v32 - v8).sum())
        n += len(x)
    stats = {"top1_agreement": agree / n, "value_mae": vdiff / n, "positions": n}
    ok = stats["top1_agreement"] >= 0.97 and stats["value_mae"] <= 0.03
    stats["accepted"] = ok
    if ok:
        os.replace(tmp, out_path)
    else:
        os.remove(tmp)
    if verbose:
        print(f"[int8] top-1 agreement {stats['top1_agreement']*100:.2f}%, value MAE {stats['value_mae']:.4f} "
              f"-> {'kept ' + out_path if ok else 'rejected (float model stays in use)'}")
    return stats

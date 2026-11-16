"""
scripts/package.py -- build the distributable zip.

    python scripts/package.py                  -> dist/tabula.zip (code + current model)
    python scripts/package.py --with-data      -> also dist/tabula_data_partN.zip (training shards)

Excludes everything machine-specific or regenerable: Stockfish binaries
(setup downloads the right build for the OS), caches, logs, checkpoints,
temporary files.
"""
import argparse
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXCLUDE_DIRS = {"data", "logs", "checkpoints", "tools", "dist", "__pycache__", ".git", ".venv",
                "eval_results", ".pytest_cache"}
KEEP_MODELS = {"tabula.pt", "tabula.onnx", "tabula.int8.onnx"}


def build(with_data=False, part_mb=28):
    os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
    out = os.path.join(ROOT, "dist", "tabula.zip")
    n = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for base, dirs, files in os.walk(ROOT):
            rel = os.path.relpath(base, ROOT)
            parts = [] if rel == "." else rel.split(os.sep)
            if parts and parts[0] in EXCLUDE_DIRS:
                dirs[:] = []
                continue
            dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
            for f in files:
                if f.endswith((".tmp", ".pyc", ".log")):
                    continue
                if parts and parts[0] == "models":
                    if len(parts) > 1 or f not in KEEP_MODELS:
                        continue
                if parts and parts[0] == "results" and f.endswith(".pgn") and os.path.getsize(os.path.join(base, f)) > 20e6:
                    continue
                z.write(os.path.join(base, f), os.path.join("tabula", rel, f) if rel != "." else os.path.join("tabula", f))
                n += 1
    print(f"{out}: {n} files, {os.path.getsize(out)/1e6:.1f} MB")
    outs = [out]
    if with_data:
        sl = os.path.join(ROOT, "data", "sl")
        shards = sorted(f for f in os.listdir(sl) if f.endswith(".npz"))
        part, size, k = None, 0, 0
        for f in shards:
            p = os.path.join(sl, f)
            if part is None or size > part_mb * 1e6:
                if part:
                    part.close()
                k += 1
                path = os.path.join(ROOT, "dist", f"tabula_data_part{k}.zip")
                part = zipfile.ZipFile(path, "w", zipfile.ZIP_STORED)
                outs.append(path)
                size = 0
            part.write(p, os.path.join("tabula", "data", "sl", f))
            size += os.path.getsize(p)
        if part:
            part.close()
        print(f"data: {len(shards)} shards in {k} part(s)")
    return outs


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--with-data", action="store_true")
    a = ap.parse_args()
    build(a.with_data)

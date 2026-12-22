"""
engine/setup_env.py -- `python tabula.py setup`

1. checks the Python version;
2. pip-installs the dependencies (numpy, python-chess, onnxruntime, fastapi,
   uvicorn) and PyTorch -- the Intel-GPU (XPU) or CUDA build when such a
   GPU is detected AND it passes a smoke test, otherwise the CPU build;
3. downloads Stockfish 17.1 for this OS into tools/stockfish and verifies it
   answers the UCI handshake;
4. prints what it found (cores, RAM, accelerator, Stockfish build).

Safe to re-run: every step is skipped when already satisfied.
"""
import io
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

import config

SF_VERSION = "sf_17.1"
SF_BASE = f"https://github.com/official-stockfish/Stockfish/releases/download/{SF_VERSION}/"


def _pip(args):
    cmd = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check"] + args
    print("  $ " + " ".join(cmd))
    return subprocess.call(cmd)


def _has(module):
    try:
        __import__(module)
        return True
    except Exception:
        return False


def detect_gpu() -> str:
    """'nvidia' | 'intel' | 'none' (best effort, no extra dependencies)."""
    if shutil.which("nvidia-smi"):
        try:
            if subprocess.call(["nvidia-smi", "-L"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) == 0:
                return "nvidia"
        except Exception:
            pass
    names = ""
    try:
        if sys.platform == "win32":
            names = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command",
                 "(Get-CimInstance Win32_VideoController).Name"], text=True, timeout=20)
        elif sys.platform.startswith("linux") and shutil.which("lspci"):
            names = subprocess.check_output(["lspci"], text=True, timeout=20)
    except Exception:
        pass
    low = names.lower()
    if "intel" in low and ("arc" in low or "iris xe" in low):
        return "intel"
    return "none"


def torch_ok_on(device: str) -> bool:
    code = ("import torch,sys;"
            f"d=torch.device('{device}');"
            "x=torch.randn(8,18,8,8,device=d);"
            "c=torch.nn.Conv2d(18,16,3,padding=1).to(d);"
            "y=c(x).sum();y.backward();"
            "print('ok' if torch.isfinite(y).item() else 'bad')")
    try:
        out = subprocess.check_output([sys.executable, "-c", code], text=True, timeout=600,
                                      stderr=subprocess.STDOUT)
        return "ok" in out
    except Exception:
        return False


def install_torch(try_gpu: bool):
    have = _has("torch")
    gpu = detect_gpu() if try_gpu else "none"
    print(f"[setup] graphics: {gpu}")
    if gpu == "nvidia":
        if not (have and torch_ok_on("cuda")):
            _pip(["torch", "--index-url", "https://download.pytorch.org/whl/cu126"])
        if torch_ok_on("cuda"):
            print("[setup] PyTorch with CUDA works -- training will use the NVIDIA GPU")
            return "cuda"
    if gpu == "intel":
        if not (have and torch_ok_on("xpu")):
            print("[setup] trying PyTorch for Intel GPUs (large download, one time)...")
            _pip(["torch", "--index-url", "https://download.pytorch.org/whl/xpu"])
        if torch_ok_on("xpu"):
            print("[setup] PyTorch XPU works -- training will use the Intel Arc GPU")
            return "xpu"
        print("[setup] Intel GPU build did not pass the smoke test -- using the CPU build instead")
        _pip(["--force-reinstall", "torch", "--index-url", "https://download.pytorch.org/whl/cpu"])
        return "cpu"
    if not have:
        _pip(["torch", "--index-url", "https://download.pytorch.org/whl/cpu"])
    return "cpu"


def stockfish_asset() -> str:
    sysname = platform.system()
    machine = platform.machine().lower()
    if sysname == "Windows":
        return "stockfish-windows-x86-64-bmi2.zip"
    if sysname == "Darwin":
        return "stockfish-macos-m1-apple-silicon.tar" if machine in ("arm64", "aarch64") \
            else "stockfish-macos-x86-64-avx2.tar"
    return "stockfish-ubuntu-x86-64-avx2.tar"


def _verify_stockfish(path: str) -> bool:
    try:
        p = subprocess.run([path], input="uci\nquit\n", capture_output=True, text=True, timeout=30)
        return "uciok" in p.stdout
    except Exception:
        return False


def install_stockfish() -> str:
    from engine.teacher import find_stockfish
    try:
        existing = find_stockfish()
        if _verify_stockfish(existing):
            print(f"[setup] Stockfish found: {existing}")
            return existing
    except FileNotFoundError:
        pass
    dest = os.path.join(config.TOOLS_DIR, "stockfish")
    os.makedirs(dest, exist_ok=True)
    candidates = [stockfish_asset()]
    if platform.system() == "Windows":
        candidates += ["stockfish-windows-x86-64-avx2.zip", "stockfish-windows-x86-64.zip"]
    elif platform.system() == "Linux":
        candidates += ["stockfish-ubuntu-x86-64.tar"]
    for asset in candidates:
        url = SF_BASE + asset
        print(f"[setup] downloading {url}")
        try:
            data = urllib.request.urlopen(url, timeout=300).read()
        except Exception as e:
            print(f"[setup]   failed: {e}")
            continue
        if asset.endswith(".zip"):
            zipfile.ZipFile(io.BytesIO(data)).extractall(dest)
        else:
            tarfile.open(fileobj=io.BytesIO(data)).extractall(dest)
        for root, _d, files in os.walk(dest):
            for f in files:
                low = f.lower()
                is_win = platform.system() == "Windows"
                if low.startswith("stockfish") and ((is_win and low.endswith(".exe")) or (not is_win and "." not in low)):
                    path = os.path.join(root, f)
                    if platform.system() != "Windows":
                        os.chmod(path, 0o755)
                    if _verify_stockfish(path):
                        print(f"[setup] Stockfish ready: {path}")
                        return path
        print("[setup]   that build does not run on this CPU, trying the next one")
    raise SystemExit("[setup] could not install Stockfish automatically. Download it from "
                     "https://stockfishchess.org/download/ and set TABULA_STOCKFISH to the binary.")


def machine_summary():
    cores = os.cpu_count()
    ram = None
    try:
        if sys.platform == "win32":
            import ctypes

            class MEM(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = MEM()
            m.dwLength = ctypes.sizeof(MEM)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            ram = m.ullTotalPhys / 2 ** 30
        else:
            ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    except Exception:
        pass
    return cores, ram


def run_setup(try_gpu: bool = True, skip_pip: bool = False):
    print(f"[setup] Python {platform.python_version()} on {platform.system()} {platform.machine()}")
    if sys.version_info < (3, 9):
        raise SystemExit("Python 3.9 or newer is required (3.11 / 3.12 recommended).")
    accel = "cpu"
    if not skip_pip:
        _pip(["numpy", "python-chess>=1.10,<2.0", "onnxruntime", "onnx", "fastapi", "uvicorn", "websockets", "edge-tts>=7,<8"])
        accel = install_torch(try_gpu)
    sf = install_stockfish()
    cores, ram = machine_summary()
    print("\n[setup] ready.")
    print(f"  CPU cores : {cores}")
    if ram:
        print(f"  RAM       : {ram:.1f} GB")
    print(f"  training  : {accel}")
    print(f"  Stockfish : {sf}")
    print("\nNext:  python tabula.py all --hours 12      (or see README.md)")

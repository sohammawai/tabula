"""
engine/power.py -- how much of the computer Tabula may use. One level, 0 to 100, always in force.

Settings > Performance (or the chip in the top bar) sets it, with three presets on the same scale:
    Eco 20       for working on something else at the same time
    Balanced 55
    Full 100     everything Tabula can use (how it always behaved before)
and a slider for any level in between.

What a level decides (plan()):
    cpus        how many of the computer's logical processors Tabula may run on, IN TOTAL: the server
                and every engine it starts (Stockfish, lc0, Fairy-Stockfish, the network) are held to
                that many by processor affinity, so three engines at once still share the same few.
                On chips with efficiency cores (Core Ultra and other hybrid designs) the efficiency
                cores are given first, which leaves the performance cores to your other programs.
    threads     what each engine is told to use (never more than cpus: more would only queue)
    hash_mb     Stockfish's memory for its search
    priority    below normal under 70 (your programs get the processor first), else normal
    efficient   Windows' efficiency mode ("EcoQoS") under 40: lower clocks, longer battery
    background  Nemesis's study, the Novelty hunt and three-check position sets: paused under 30,
                slow (a quarter of the threads) under 70, otherwise half of them
    graphics    the 3D look: at most 30 frames a second and medium quality under 40, 60 under 70

ONE CORE STAYS TABULA'S OWN. The engines are never given the computer's fastest logical processor: it is
kept for the web server itself and the Maia helper (engine/human.py), so the page, the purple arrow and
Move for a rating answer at once even while every engine works flat out. The server and that helper are
not limited by the level at all (they need little); only the engines are.

FAST CORES FOR THE PAGE (`page`, on unless switched off). One logical processor is not a whole core: on
chips that run two threads on each fast core its twin was still an engine's, so the browser never had a
fast core to itself and the board stuttered while the engines worked. With `page` on, whole fast cores (up
to a quarter of the processors) are left to the browser at every level. Deep analysis still gets them all.

The keeper (a thread started with the server) applies the affinity, priority and efficiency mode to
the engines (every process the server has started, but the helpers it was told to spare), every two seconds and at once when the level changes,
and measures how much of the processor Tabula and the whole computer are using.
Windows does this through the kernel's own calls (no extra packages); Linux through sched_setaffinity
and nice; elsewhere only the thread counts and the background gate apply.
"""
import json
import os
import sys
import threading
import time
from typing import Dict, List, Optional

import config

PRESETS = {"eco": 20, "balanced": 55, "full": 100}
PATH = os.path.join(config.DATA_DIR, "power.json")
WINDOWS = sys.platform == "win32"


def logical_cpus() -> int:
    return os.cpu_count() or 2


def total_ram_mb() -> int:
    """The computer's memory in MB (0 if it cannot be told)."""
    try:
        if os.name == "nt":
            import ctypes

            class _MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = _MS()
            m.dwLength = ctypes.sizeof(_MS)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
                return int(m.ullTotalPhys // (1024 * 1024))
            return 0
        return int(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") // (1024 * 1024))
    except Exception:
        return 0


def preset_of(level: int) -> str:
    for k, v in PRESETS.items():
        if v == level:
            return k
    return "custom"


def plan(level: int) -> Dict:
    """What a level allows on this computer."""
    level = max(0, min(100, int(level)))
    n = logical_cpus()
    t = level / 100
    cpus = n if level >= 100 else max(1, min(n - 1, round(1 + (n - 2) * t)))
    threads = max(1, min(cpus, n - 1)) if n > 1 else 1
    background = "pause" if level < 30 else "slow" if level < 70 else "run"
    bg = 0 if background == "pause" else max(1, threads // 4) if background == "slow" else max(1, threads // 2)
    return {
        "level": level, "preset": preset_of(level), "logical": n,
        "cpus": cpus, "threads": threads,
        "hash_mb": int(64 * 16 ** t) // 16 * 16,
        "priority": "low" if level < 70 else "normal",
        "efficient": level < 40,
        "background": background, "bg_threads": bg,
        "fps": 30 if level < 40 else 60 if level < 70 else 0,           # 0 = your own setting
        "quality": "medium" if level < 40 else "",                     # "" = your own setting
    }


# ---------------------------------------------------------------------------------------------------
# Windows: processes, affinity, priority, efficiency mode, processor time (all through ctypes)
# ---------------------------------------------------------------------------------------------------

if WINDOWS:
    import ctypes
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class _PE32(ctypes.Structure):
        _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.c_void_p), ("th32ModuleID", wintypes.DWORD),
                    ("cntThreads", wintypes.DWORD), ("th32ParentProcessID", wintypes.DWORD),
                    ("pcPriClassBase", ctypes.c_long), ("dwFlags", wintypes.DWORD), ("szExeFile", ctypes.c_wchar * 260)]

    class _Throttle(ctypes.Structure):
        _fields_ = [("Version", wintypes.ULONG), ("ControlMask", wintypes.ULONG), ("StateMask", wintypes.ULONG)]

    _k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    _k32.OpenProcess.restype = wintypes.HANDLE
    _k32.SetProcessAffinityMask.argtypes = [wintypes.HANDLE, ctypes.c_size_t]
    _k32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    _k32.GetSystemTimes.argtypes = [ctypes.POINTER(wintypes.FILETIME)] * 3

    def _ft(f) -> int:
        return (f.dwHighDateTime << 32) | f.dwLowDateTime

    def _children_map() -> Dict[int, List[int]]:
        snap = _k32.CreateToolhelp32Snapshot(0x2, 0)
        kids: Dict[int, List[int]] = {}
        if not snap or snap == wintypes.HANDLE(-1).value:
            return kids
        try:
            e = _PE32()
            e.dwSize = ctypes.sizeof(_PE32)
            ok = _k32.Process32FirstW(snap, ctypes.byref(e))
            while ok:
                kids.setdefault(e.th32ParentProcessID, []).append(e.th32ProcessID)
                ok = _k32.Process32NextW(snap, ctypes.byref(e))
        finally:
            _k32.CloseHandle(snap)
        return kids

    def _apply_one(pid: int, mask: int, priority: Optional[str], efficient: bool) -> bool:
        h = _k32.OpenProcess(0x0200 | 0x1000, False, pid)       # SET_INFORMATION | QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            if mask:
                _k32.SetProcessAffinityMask(h, mask)
            if priority:
                _k32.SetPriorityClass(h, {"low": 0x00004000, "normal": 0x00000020}[priority])
            st = _Throttle(1, 1, 1 if efficient else 0)        # execution-speed throttling on = efficiency mode
            _k32.SetProcessInformation(h, 4, ctypes.byref(st), ctypes.sizeof(st))
            return True
        finally:
            _k32.CloseHandle(h)

    def _cpu_time(pid: int) -> int:
        h = _k32.OpenProcess(0x1000, False, pid)
        if not h:
            return 0
        try:
            c, e, k, u = (wintypes.FILETIME() for _ in range(4))
            if _k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
                return _ft(k) + _ft(u)
            return 0
        finally:
            _k32.CloseHandle(h)

    def _system_times():
        i, k, u = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
        if not _k32.GetSystemTimes(ctypes.byref(i), ctypes.byref(k), ctypes.byref(u)):
            return None
        idle, kern, user = _ft(i), _ft(k), _ft(u)
        return kern + user - idle, kern + user          # busy, total (kernel time includes idle)

    _TWINS: Dict[int, int] = {}             # logical processor -> its physical core (filled by _cpu_order)

    def _cpu_order() -> List[int]:
        """Logical processors, the most efficient first (from Windows' CPU sets), else in order."""
        n = logical_cpus()
        try:
            need = wintypes.ULONG(0)
            _k32.GetSystemCpuSetInformation(None, 0, ctypes.byref(need), None, 0)
            buf = ctypes.create_string_buffer(need.value)
            if not _k32.GetSystemCpuSetInformation(buf, need, ctypes.byref(need), None, 0):
                raise OSError
            raw, off, cpus = buf.raw, 0, []
            while off + 20 <= need.value:
                size = int.from_bytes(raw[off:off + 4], "little")
                if size <= 0:
                    break
                group, lpi, eff = int.from_bytes(raw[off + 12:off + 14], "little"), raw[off + 14], raw[off + 18]
                if group == 0 and lpi < 64:
                    cpus.append((eff, lpi))
                    _TWINS[lpi] = raw[off + 15]
                off += size
            if len(cpus) >= 2:
                return [lpi for _, lpi in sorted(cpus)]
        except Exception:
            pass
        return list(range(min(n, 64)))


# ---------------------------------------------------------------------------------------------------
# Linux (and the test machine): affinity and nice
# ---------------------------------------------------------------------------------------------------

def _whole_cores(order: List[int], twins: Dict[int, int]) -> List[int]:
    """The fast cores left to the page: whole ones, the most capable first, up to a quarter of the processors.
    `order`: logical processors, the most efficient first. `twins`: logical processor -> its physical core."""
    room, out = len(order) // 4, []
    for c in reversed(order):
        if c in out:
            continue
        core = [x for x in order if twins.get(x, x) == twins.get(c, c)]
        if len(out) + len(core) > room:
            break
        out += core
    return sorted(out)


def _linux_children() -> Dict[int, List[int]]:
    kids: Dict[int, List[int]] = {}
    for d in os.listdir("/proc"):
        if d.isdigit():
            try:
                with open(f"/proc/{d}/stat") as f:
                    parent = int(f.read().rsplit(")", 1)[1].split()[1])
                kids.setdefault(parent, []).append(int(d))
            except Exception:
                pass
    return kids


def _descendants(kids: Dict[int, List[int]], root: int) -> List[int]:
    out, todo = [], [root]
    while todo:
        p = todo.pop()
        for c in kids.get(p, []):
            if c not in out and c != root:
                out.append(c)
                todo.append(c)
    return out


# ---------------------------------------------------------------------------------------------------
# The governor
# ---------------------------------------------------------------------------------------------------

class Governor:
    def __init__(self):
        self.level = PRESETS["full"]
        self.page = True              # whole fast cores are left to the browser (see the top of the file)
        self.changed = threading.Event()
        self._lock = threading.Lock()
        self.usage = {"tabula": None, "system": None, "processes": 0}
        self._last = None
        self._prev_cpu: Dict[int, int] = {}
        try:
            with open(PATH, encoding="utf-8") as f:
                saved = json.load(f)
            self.level = max(0, min(100, int(saved.get("level", 100))))
            self.page = bool(saved.get("page", True))
        except Exception:
            pass
        self._order = _cpu_order() if WINDOWS else list(range(logical_cpus()))
        # the most capable logical processor is kept for Tabula itself (server + Maia helper), never for an engine
        self.reserved = self._order[-1] if len(self._order) >= 3 else None
        self.kept = _whole_cores(self._order, _TWINS if WINDOWS else {})
        self.halt = False             # the page's "Engines off": background work waits too
        self.deep_until = 0.0         # Deep analysis (the page): background work waits, the engines get every core
        self._exempt = set()
        self._started = False

    # --- the level -------------------------------------------------------------------------------
    def plan(self) -> Dict:
        return plan(self.level)

    def set_halt(self, on: bool) -> Dict:
        self.halt = bool(on)
        self.changed.set()
        return self.status()

    # --- Deep analysis: the analysis board's Stockfish gets the whole computer -----------------------
    @property
    def deep(self) -> bool:
        return time.monotonic() < self.deep_until

    def set_deep(self, on: bool, ttl: float = 45.0):
        """On for `ttl` seconds (the page renews it while Deep analysis stays on), so a closed page can never leave
        the background work waiting for ever."""
        was = self.deep
        self.deep_until = time.monotonic() + ttl if on else 0.0
        if was != self.deep:
            self.changed.set()
            self.apply()

    def set(self, level) -> Dict:
        if isinstance(level, str):
            level = PRESETS.get(level, 100)
        with self._lock:
            self.level = max(0, min(100, int(level)))
            self._save()
        self.changed.set()
        self.apply()
        return self.status()

    def set_page(self, on: bool) -> Dict:
        """Leave whole fast cores to the browser, or give them to the engines."""
        with self._lock:
            self.page = bool(on)
            self._save()
        self.apply()
        return self.status()

    def _save(self):
        try:
            os.makedirs(os.path.dirname(PATH), exist_ok=True)
            with open(PATH, "w", encoding="utf-8") as f:
                json.dump({"level": self.level, "page": self.page}, f)
        except Exception:
            pass

    def status(self) -> Dict:
        p = self.plan()
        p["usage"] = dict(self.usage)
        p["halt"] = self.halt
        p["presets"] = PRESETS
        p["controls_processes"] = WINDOWS or hasattr(os, "sched_setaffinity")
        p["cores_order"] = "efficiency cores first" if WINDOWS and self._order != sorted(self._order) else "in order"
        p["engine_cpus"] = len(self.engine_cpus(p))
        p["reserved"] = self.reserved is not None
        p["deep"] = self.deep
        p["page"] = self.page
        p["page_cores"] = len(self.kept)
        return p

    # --- what the code asks ----------------------------------------------------------------------
    def threads(self, want: int) -> int:
        """Threads for an engine that would like `want`."""
        p = self.plan()
        # (never more than the processors the engines are held to: more would only queue)
        return max(1, min(int(want), p["threads"], len(self.engine_cpus(p))))

    def hash_mb(self, want: int) -> int:
        return max(16, min(int(want), self.plan()["hash_mb"]))

    def low_priority(self) -> bool:
        return self.plan()["priority"] == "low"

    def efficient(self) -> bool:
        return self.plan()["efficient"]

    def bg_threads(self, want: int = 64) -> int:
        """Threads for a background job's engine (0 while background work is paused). Only inside the
        web app: the command-line scripts and nightly.bat are not held back."""
        if not self._started:
            return int(want)
        return min(int(want), self.plan()["bg_threads"])

    def gate(self, stop: Optional[threading.Event] = None, on_wait=None) -> bool:
        """Background jobs call this between items: it returns at once unless background work is paused,
        in which case it waits until the level allows it again. False if `stop` was set while waiting."""
        told = False
        while self._started and (self.plan()["background"] == "pause" or self.halt or self.deep):
            if stop is not None and stop.is_set():
                return False
            if on_wait and not told:
                on_wait(True)
                told = True
            self.changed.wait(1.0)
            self.changed.clear()
        if told and on_wait:
            on_wait(False)
        return not (stop is not None and stop.is_set())

    def fit(self, eng, want: int = 64):
        """Re-tell a background job's engine its thread count (between items, as the level may change)."""
        try:
            if not self._started:
                return
            n = max(1, self.bg_threads(want))
            if "Threads" in eng.options and getattr(eng, "_tabula_threads", None) != n:
                eng.configure({"Threads": n})
                eng._tabula_threads = n
        except Exception:
            pass

    # --- the keeper ------------------------------------------------------------------------------
    def exempt(self, pid: int):
        """A helper process of Tabula's own (the Maia helper): kept off the engines' limits, on every core
        including the reserved one, at normal priority and full speed."""
        self._exempt.add(int(pid))

    def engine_cpus(self, p) -> List[int]:
        """The logical processors the engines may use: the level's share, never the reserved one, nor the page's fast cores."""
        # (Deep analysis at full power: the reserved one too, since Maia and the other engines are paused)
        keep = {self.reserved, *(self.kept if self.page and not self.deep else ())}
        pool = list(self._order) if self.deep and p["level"] >= 100 else [c for c in self._order if c not in keep]
        return pool[:max(1, min(p["cpus"], len(pool)))]

    def _mask(self, cpus: List[int]) -> int:
        m = 0
        for c in cpus:
            m |= 1 << c
        return m

    def apply(self):
        """Affinity, priority and efficiency mode for the server and everything it started."""
        p = self.plan()
        me = os.getpid()
        try:
            if WINDOWS:
                kids = _children_map()
                pids = [me] + _descendants(kids, me)
                every = (1 << min(p["logical"], 64)) - 1
                engines = self._mask(self.engine_cpus(p)) or every
                for pid in pids:
                    if pid == me or pid in self._exempt:
                        # Tabula itself: every core, normal priority, full speed (it needs little, and at once)
                        _apply_one(pid, every, "normal", False)
                    else:
                        # an engine: the level's share of the cores, never the reserved one; below 70 it yields
                        _apply_one(pid, engines, "low" if p["priority"] == "low" else None, p["efficient"])
                self._measure(pids)
            elif hasattr(os, "sched_setaffinity"):
                kids = _linux_children()
                pids = [me] + _descendants(kids, me)
                allowed = set(self.engine_cpus(p))
                every = set(range(p["logical"]))
                for pid in pids:
                    try:
                        os.sched_setaffinity(pid, every if (pid == me or pid in self._exempt) else allowed)
                    except Exception:
                        pass
                self._measure_linux(pids)
        except Exception as e:
            if not getattr(self, "_warned", False):          # once, not every two seconds
                self._warned = True
                print(f"[power] could not apply the level to the processes: {e}")

    def _measure(self, pids):
        now = time.time()
        sys_t = _system_times()
        cpu = {pid: _cpu_time(pid) for pid in pids}
        if self._last is not None and sys_t is not None:
            t0, s0 = self._last
            dt = now - t0
            used = sum(max(0, cpu[p] - self._prev_cpu.get(p, cpu[p])) for p in pids) / 1e7   # 100-ns units -> s
            if dt > 0:
                self.usage["tabula"] = round(100 * used / (dt * logical_cpus()), 1)
            busy, total = sys_t[0] - s0[0], sys_t[1] - s0[1]
            if total > 0:
                self.usage["system"] = round(100 * busy / total, 1)
        self.usage["processes"] = len(pids)
        self._prev_cpu = cpu
        self._last = (now, sys_t) if sys_t is not None else None

    def _measure_linux(self, pids):
        tick = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100

        def proc(pid):
            try:
                with open(f"/proc/{pid}/stat") as f:
                    v = f.read().rsplit(")", 1)[1].split()
                return int(v[11]) + int(v[12])
            except Exception:
                return 0
        try:
            with open("/proc/stat") as f:
                v = [int(x) for x in f.readline().split()[1:]]
            sys_t = (sum(v) - v[3] - (v[4] if len(v) > 4 else 0), sum(v))
        except Exception:
            sys_t = None
        now = time.time()
        cpu = {pid: proc(pid) for pid in pids}
        if self._last is not None and sys_t is not None:
            t0, s0 = self._last
            dt = now - t0
            used = sum(max(0, cpu[p] - self._prev_cpu.get(p, cpu[p])) for p in pids) / tick
            if dt > 0:
                self.usage["tabula"] = round(100 * used / (dt * logical_cpus()), 1)
            busy, total = sys_t[0] - s0[0], sys_t[1] - s0[1]
            if total > 0:
                self.usage["system"] = round(100 * busy / total, 1)
        self.usage["processes"] = len(pids)
        self._prev_cpu = cpu
        self._last = (now, sys_t) if sys_t is not None else None

    def start(self):
        if self._started:
            return
        self._started = True

        def loop():
            while True:
                self.apply()
                time.sleep(2.0)
        threading.Thread(target=loop, daemon=True, name="power-keeper").start()


_gov: Optional[Governor] = None


def gov() -> Governor:
    global _gov
    if _gov is None:
        _gov = Governor()
    return _gov

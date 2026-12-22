"""The few Windows calls the desktop app needs, through ctypes, so nothing has to be installed.

Shortcuts and the window carry the same app id. That is what makes Windows treat the browser's window as Tabula: its own
place in the taskbar, and "Pin to taskbar" pins Tabula, engines included, and not the browser."""
import ctypes
import os
import sys
import uuid

HERE = os.name == "nt"
APP_ID = "SohamMawai.Tabula"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON = os.path.join(ROOT, "desktop", "tabula.ico")
SCRIPT = os.path.join(ROOT, "tabula_app.pyw")
DESKTOP, PROGRAMS = "{B4BFCC3A-DB2C-424C-B029-7FE99A87C641}", "{A77F5D77-2E2B-44C3-A6A2-ABA601054A51}"


def pythonw() -> str:
    """The Python without a console window, from Tabula's own environment when there is one."""
    for d in (os.path.join(ROOT, ".venv", "Scripts"), os.path.dirname(sys.executable)):
        p = os.path.join(d, "pythonw.exe")
        if os.path.exists(p):
            return p
    return sys.executable


def console_python() -> str:
    p = os.path.join(os.path.dirname(pythonw()), "python.exe")
    return p if os.path.exists(p) else sys.executable


if HERE:
    from ctypes import wintypes as W
    P, HR = ctypes.c_void_p, ctypes.HRESULT
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    shell32, ole32 = ctypes.WinDLL("shell32"), ctypes.WinDLL("ole32")

    class GUID(ctypes.Structure):
        _fields_ = [("raw", ctypes.c_ubyte * 16)]

        def __init__(self, text):
            super().__init__((ctypes.c_ubyte * 16)(*uuid.UUID(text).bytes_le))

    class PropertyKey(ctypes.Structure):
        _fields_ = [("fmtid", GUID), ("pid", W.DWORD)]

    class PropVariant(ctypes.Structure):
        _fields_ = [("vt", ctypes.c_ushort), ("r", ctypes.c_ushort * 3), ("text", ctypes.c_wchar_p), ("pad", P)]

    ENUM = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)

    def _sig(dll, name, res, *args):
        f = getattr(dll, name)
        f.restype, f.argtypes = res, args
        return f

    _sig(user32, "EnumWindows", W.BOOL, ENUM, W.LPARAM)
    _sig(user32, "IsWindow", W.BOOL, W.HWND)
    _sig(user32, "IsWindowVisible", W.BOOL, W.HWND)
    _sig(user32, "IsIconic", W.BOOL, W.HWND)
    _sig(user32, "GetClassNameW", ctypes.c_int, W.HWND, W.LPWSTR, ctypes.c_int)
    _sig(user32, "GetWindowTextW", ctypes.c_int, W.HWND, W.LPWSTR, ctypes.c_int)
    _sig(user32, "ShowWindow", W.BOOL, W.HWND, ctypes.c_int)
    _sig(user32, "SetForegroundWindow", W.BOOL, W.HWND)
    _sig(user32, "AllowSetForegroundWindow", W.BOOL, W.DWORD)
    _sig(user32, "MessageBoxW", ctypes.c_int, W.HWND, W.LPCWSTR, W.LPCWSTR, W.UINT)
    _sig(kernel32, "CreateMutexW", W.HANDLE, P, W.BOOL, W.LPCWSTR)
    _sig(kernel32, "CloseHandle", W.BOOL, W.HANDLE)
    _sig(kernel32, "CreateJobObjectW", W.HANDLE, P, W.LPCWSTR)
    _sig(kernel32, "SetInformationJobObject", W.BOOL, W.HANDLE, ctypes.c_int, P, W.DWORD)
    _sig(kernel32, "AssignProcessToJobObject", W.BOOL, W.HANDLE, W.HANDLE)
    _sig(ole32, "CoInitializeEx", ctypes.c_long, P, W.DWORD)
    _sig(ole32, "CoCreateInstance", HR, P, P, W.DWORD, P, P)
    _sig(ole32, "CoTaskMemFree", None, P)
    _sig(shell32, "SHGetKnownFolderPath", HR, P, W.DWORD, W.HANDLE, P)
    _sig(shell32, "SHGetPropertyStoreForWindow", HR, W.HWND, P, P)

    def _call(obj, index, *args):
        """Method number `index` of a COM object. args: (type, value) pairs."""
        table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(P))).contents
        return ctypes.WINFUNCTYPE(HR, P, *[t for t, _ in args])(table[index])(obj, *[v for _, v in args])

    def _release(obj):
        if obj:
            table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(P))).contents
            ctypes.WINFUNCTYPE(W.ULONG, P)(table[2])(obj)

    def _ask(obj, iid):
        out = P()
        _call(obj, 0, (P, ctypes.byref(GUID(iid))), (P, ctypes.byref(out)))
        return out

    IID_STORE = "{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}"
    APPMODEL = "{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"      # System.AppUserModel.*: 2 command, 3 icon, 4 name, 5 id

    def _put(store, pid, text):
        key, var = PropertyKey(GUID(APPMODEL), pid), PropVariant(vt=31, text=text)
        _call(store, 6, (P, ctypes.byref(key)), (P, ctypes.byref(var)))

    def folder(which) -> str:
        out = P()
        shell32.SHGetKnownFolderPath(ctypes.byref(GUID(which)), 0, None, ctypes.byref(out))
        try:
            return ctypes.wstring_at(out)
        finally:
            ole32.CoTaskMemFree(out)

    def make_link(path):
        ole32.CoInitializeEx(None, 2)
        link, store, file = P(), None, None
        ole32.CoCreateInstance(ctypes.byref(GUID("{00021401-0000-0000-C000-000000000046}")), None, 1,
                               ctypes.byref(GUID("{000214F9-0000-0000-C000-000000000046}")), ctypes.byref(link))
        try:
            S = W.LPCWSTR
            _call(link, 20, (S, pythonw()))
            _call(link, 11, (S, f'"{SCRIPT}"'))
            _call(link, 9, (S, ROOT))
            _call(link, 7, (S, "Play chess, analyse and train"))
            _call(link, 17, (S, ICON), (ctypes.c_int, 0))
            store = _ask(link, IID_STORE)
            _put(store, 5, APP_ID)
            _call(store, 7)
            file = _ask(link, "{0000010B-0000-0000-C000-000000000046}")
            _call(file, 6, (S, path), (W.BOOL, True))
        finally:
            for o in (file, store, link):
                _release(o)

    def _places():
        return [("desktop", os.path.join(folder(DESKTOP), "Tabula.lnk")), ("start", os.path.join(folder(PROGRAMS), "Tabula.lnk"))]

    def shortcuts() -> list:
        try:
            return [name for name, p in _places() if os.path.exists(p)]
        except OSError:
            return []

    def add_shortcuts():
        for _, p in _places():
            os.makedirs(os.path.dirname(p), exist_ok=True)
            make_link(p)

    def remove_shortcuts():
        for _, p in _places():
            if os.path.exists(p):
                os.remove(p)

    # ---------------------------------------------------------------- windows
    def _text(fn, h):
        buf = ctypes.create_unicode_buffer(400)
        fn(h, buf, 400)
        return buf.value

    def browser_windows() -> dict:
        """The browser windows on screen: handle -> title."""
        out = {}

        @ENUM
        def each(h, _):
            if user32.IsWindowVisible(h) and _text(user32.GetClassNameW, h).startswith("Chrome_WidgetWin"):
                out[h] = _text(user32.GetWindowTextW, h)
            return True
        user32.EnumWindows(each, 0)
        return out

    def is_window(h) -> bool:
        return bool(h and user32.IsWindow(h))

    def focus(h):
        if user32.IsIconic(h):
            user32.ShowWindow(h, 9)
        user32.SetForegroundWindow(h)

    def maximise(h):
        user32.ShowWindow(h, 3)

    def let_others_focus():
        user32.AllowSetForegroundWindow(0xFFFFFFFF)

    def brand(h):
        """Give the browser's window Tabula's place in the taskbar."""
        ole32.CoInitializeEx(None, 2)
        store = P()
        shell32.SHGetPropertyStoreForWindow(h, ctypes.byref(GUID(IID_STORE)), ctypes.byref(store))
        try:
            _put(store, 2, f'"{pythonw()}" "{SCRIPT}"')
            _put(store, 4, "Tabula")
            _put(store, 3, f"{ICON},0")
            _put(store, 5, APP_ID)
            _call(store, 7)
        finally:
            _release(store)

    def message(text, buttons=0, icon=0x10) -> int:
        return user32.MessageBoxW(None, text, "Tabula", buttons | icon | 0x10000 | 0x40000)

    # ---------------------------------------------------------------- one Tabula at a time; nothing left behind
    def lock():
        """A handle when no other launcher runs, else None."""
        h = kernel32.CreateMutexW(None, False, "Local\\Tabula.DesktopApp")
        if ctypes.get_last_error() == 183:
            kernel32.CloseHandle(h)
            return None
        return h

    class _Basic(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("flags", W.DWORD), ("c", ctypes.c_size_t), ("d", ctypes.c_size_t),
                    ("e", W.DWORD), ("f", ctypes.c_size_t), ("g", W.DWORD), ("h", W.DWORD)]

    class _Extended(ctypes.Structure):
        _fields_ = [("basic", _Basic), ("io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    def job():
        """A group of processes that Windows ends together when this handle closes, however the launcher ends."""
        j = kernel32.CreateJobObjectW(None, None)
        info = _Extended()
        info.basic.flags = 0x2000                      # KILL_ON_JOB_CLOSE
        kernel32.SetInformationJobObject(j, 9, ctypes.byref(info), ctypes.sizeof(info))
        return j

    def start_in(j, args, **kw):
        """Start a program inside the group. It is held still until it is in, so no engine it starts can slip out."""
        import subprocess
        p = subprocess.Popen(args, creationflags=0x08000000 | 0x4, **kw)      # no console window, suspended
        kernel32.AssignProcessToJobObject(j, int(p._handle))
        nt = ctypes.WinDLL("ntdll")
        nt.NtResumeProcess.argtypes = [W.HANDLE]
        nt.NtResumeProcess(int(p._handle))
        return p

    def close(h):
        if h:
            kernel32.CloseHandle(h)

    # ---------------------------------------------------------------- which browser
    # name on screen, program, where it is installed when Windows does not say. The first ones are tried first.
    KNOWN = {
        "helium": ("Helium", "", r"imput\Helium\Application\chrome.exe"),
        "chrome": ("Chrome", "chrome.exe", r"Google\Chrome\Application\chrome.exe"),
        "brave": ("Brave", "brave.exe", r"BraveSoftware\Brave-Browser\Application\brave.exe"),
        "vivaldi": ("Vivaldi", "vivaldi.exe", r"Vivaldi\Application\vivaldi.exe"),
        "edge": ("Edge", "msedge.exe", r"Microsoft\Edge\Application\msedge.exe"),
    }
    CHROMIUM = {"chrome.exe", "msedge.exe", "brave.exe", "vivaldi.exe", "chromium.exe", "helium.exe"}

    def _reg(root, key, name=None):
        import winreg
        try:
            with winreg.OpenKey(root, key) as k:
                return str(winreg.QueryValueEx(k, name)[0])
        except OSError:
            return ""

    def browsers() -> dict:
        """The browsers here that can give Tabula a window of its own: key -> (name, program)."""
        import winreg
        out = {}
        for key, (name, exe, tail) in KNOWN.items():
            spots = [os.path.join(os.environ.get(v, ""), tail) for v in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)") if os.environ.get(v)]
            if exe:
                spots += [_reg(r, rf"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe}").strip('"') for r in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE)]
            for p in spots:
                if p and os.path.isfile(p) and not (key != "helium" and "helium" in p.lower()):      # (Helium's program is called chrome.exe too)
                    out[key] = (name, p)
                    break
        return out

    def default_browser() -> str:
        """The program Windows opens a link with. Asked from Windows itself: the registry key everybody reads (UserChoice)
        can be out of date on Windows 11, which keeps the real answer elsewhere."""
        import winreg
        found = []
        try:
            fn = _sig(ctypes.WinDLL("shlwapi"), "AssocQueryStringW", ctypes.c_long, W.DWORD, ctypes.c_int, W.LPCWSTR, W.LPCWSTR, W.LPWSTR, P)
            buf, n = ctypes.create_unicode_buffer(1024), W.DWORD(1024)
            if fn(0, 2, "http", "open", buf, ctypes.byref(n)) == 0:
                found.append(buf.value)
        except (OSError, AttributeError):
            pass
        base = r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http"
        for sub in (r"\UserChoiceLatest\ProgId", r"\UserChoice"):
            prog = _reg(winreg.HKEY_CURRENT_USER, base + sub, "ProgId")
            cmd = _reg(winreg.HKEY_CLASSES_ROOT, prog + r"\shell\open\command") if prog else ""
            if ".exe" in cmd:
                found.append(os.path.expandvars(cmd[1:].split('"')[0] if cmd.startswith('"') else cmd.split(".exe")[0] + ".exe"))
        for exe in found:
            if os.path.basename(exe).lower() in CHROMIUM and os.path.isfile(exe):
                return exe
        return ""

    def browser(want="auto") -> tuple:
        """(program, name, is it the one asked for)."""
        have = browsers()
        if want in have:
            return have[want][1], have[want][0], True
        exe = default_browser()
        if exe:
            same = [n for n, p in have.values() if os.path.normcase(p) == os.path.normcase(exe)]
            return exe, same[0] if same else os.path.basename(exe), want == "auto"
        for name, p in have.values():
            return p, name, False
        return "", "", False

"""Tabula as a desktop app.

    pythonw tabula_app.pyw               start it (what the shortcut does)
    python  tabula_app.pyw --install     make the desktop and Start menu shortcuts, then start it
    python  tabula_app.pyw --uninstall   remove the shortcuts

It starts the server without a console window, opens Tabula in a window of its own (the usual browser's app window, so
games and settings are the ones you already have), and stops every engine when that window is closed. The address stays
http://127.0.0.1:8000, the one serve.bat uses, because the browser keeps your games under that address."""
import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

from . import options, win

PORT = int(os.environ.get("TABULA_PORT", "8000"))
URL = f"http://127.0.0.1:{PORT}"
SHOW = os.path.join(options.HOME, "show")                  # a second start asks the first one for its window with this file
LOG = os.path.join(options.HOME, "server.log")
_direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))      # (never through a proxy: it is this computer)


def ask(path="/api/app", post=False, timeout=2.0):
    """Tabula's answer, "other" when some other program answers, or None when nobody does."""
    req = urllib.request.Request(URL + path, data=b"{}" if post else None, headers={"X-Tabula": "1", "Content-Type": "application/json"})
    try:
        with _direct.open(req, timeout=timeout) as r:
            d = json.loads(r.read())
        return d if isinstance(d, dict) and (post or d.get("name") == "Tabula") else "other"
    except (urllib.error.HTTPError, ValueError):
        return "other"
    except OSError:
        return None


def note(text):
    try:
        with open(os.path.join(options.HOME, "app.log"), "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')}  {text}\n")
    except OSError:
        pass


def tail(n=6) -> str:
    try:
        with open(LOG, encoding="utf-8", errors="replace") as f:
            return "\n".join(x.rstrip()[:160] for x in f.readlines()[-n:] if x.strip())
    except OSError:
        return ""


class Stop(Exception):
    """Ends the app, with something to tell or not."""


class App:
    def __init__(self, splash=None):
        self.splash, self.server, self.job, self.window = splash, None, None, None
        self.opened = 0.0
        self.seen = False                # a page has been here since the window was opened
        self.away = 0.0                  # since when nothing is open

    def say(self, text):
        if self.splash:
            self.splash.say(text)

    # ------------------------------------------------------------ the server
    def start(self):
        got = ask()
        if isinstance(got, dict):
            note("Tabula is already running (serve.bat): opening its window only")
            return
        if got == "other":
            raise Stop(f"Something else is using the address Tabula needs ({URL}).\n\nIf an older Tabula is open in a serve.bat window, close it. Then start Tabula again.")
        try:
            os.replace(LOG, LOG.replace(".log", ".old.log"))
        except OSError:
            pass
        env = dict(os.environ, TABULA_APP="1", PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
        self.job = win.job()
        with open(LOG, "w", encoding="utf-8") as log:
            self.server = win.start_in(self.job, [win.console_python(), os.path.join(options.ROOT, "tabula.py"), "serve", "--app", "--port", str(PORT)],
                                       cwd=options.ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        t0 = time.time()
        while not isinstance(ask(timeout=1.0), dict):
            if self.server.poll() is not None:
                raise Stop(f"Tabula could not start.\n\n{tail()}\n\nThe whole message is in data\\app\\server.log.")
            dt = time.time() - t0
            if dt > 180:
                raise Stop("Tabula did not answer for three minutes. Try again, and if it happens again look in data\\app\\server.log.")
            self.say("Starting the engines" if dt < 12 else "Almost there. The first start of the day takes longer")
            time.sleep(0.2)
        note(f"server ready in {time.time() - t0:.1f} s")

    def stop(self):
        if self.server and self.server.poll() is None:
            ask("/api/app/quit", post=True)
            try:
                self.server.wait(6)
            except subprocess.TimeoutExpired:
                note("the server did not stop by itself")
        win.close(self.job)              # ends whatever is left: the engines, Maia, the friend link
        self.job = self.server = None

    # ------------------------------------------------------------ the window
    def open(self):
        self.say("Opening the board")
        before = win.browser_windows()
        want = options.load()["browser"]
        exe, name, right = win.browser(want)
        self.opened, self.away, self.seen, self.window = time.time(), 0.0, False, None
        if not exe:
            import webbrowser
            webbrowser.open(URL)
            note("no Chrome, Edge or Brave found: opened a normal tab")
            return
        note(f"window: {name} ({'as asked: ' + want if right else 'instead of: ' + want}) {exe}")
        subprocess.Popen([exe, f"--app={URL}/"], close_fds=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while time.time() - self.opened < 25:
            new = [h for h, title in win.browser_windows().items() if h not in before and ("Tabula" in title or f"127.0.0.1:{PORT}" in title)]
            if new:
                self.window = new[0]
                if options.load()["full"]:
                    win.maximise(self.window)
                self.dress()
                return
            time.sleep(0.1)
        note("the window was not recognised: counting open pages instead")

    def dress(self):
        try:
            win.brand(self.window)
        except OSError as e:
            note(f"taskbar name not set: {e}")

    def show(self):
        if win.is_window(self.window):
            win.focus(self.window)
        else:
            self.open()

    def watch(self):
        """Until the last window is closed."""
        dressed = False
        while True:
            time.sleep(0.4)
            if os.path.exists(SHOW):
                _drop(SHOW)
                self.show()
                dressed = False
            if self.server and self.server.poll() is not None:
                if self.server.returncode == 0:
                    return               # Stop Tabula, in Settings
                note(f"server ended with {self.server.returncode}")
                if win.message(f"Tabula's engine room stopped.\n\n{tail(4)}\n\nStart it again? Your game is still in its window.", 4) != 6:
                    return
                win.close(self.job)
                self.start()
                continue
            if not dressed and win.is_window(self.window) and time.time() - self.opened > 4:
                self.dress()             # (the browser sets its own name once the page has its icon)
                dressed = True
            got = ask()
            pages = got["pages"] if isinstance(got, dict) else 0
            self.seen = self.seen or pages > 0
            if win.is_window(self.window) or pages:
                self.away = 0.0
                continue
            if isinstance(got, dict) and got["options"]["keep"] and self.server:
                self.away = 0.0
                continue
            self.away = self.away or time.time()
            wait = 3 if self.window else 15 if self.seen else 90      # (a page that reloads is gone for a moment)
            if not self.server and got is None:
                return                   # serve.bat was closed
            if time.time() - self.away > wait:
                note("last window closed")
                return


def _drop(path):
    try:
        os.remove(path)
    except OSError:
        pass


def _run(splash, out):
    a = App(splash)
    try:
        a.start()
        a.open()
        if splash:
            splash.close()
        a.watch()
    except Stop as e:
        out["error"] = str(e)
    except Exception as e:      # noqa: BLE001   (an app without a console has to say it somewhere)
        import traceback
        note(traceback.format_exc())
        out["error"] = f"Tabula had to stop: {e}\n\nThe details are in data\\app\\app.log."
    finally:
        if splash:
            splash.close()
        a.stop()


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if not win.HERE:
        print("The desktop app is for Windows. Here, use: python tabula.py serve")
        return 1
    os.makedirs(options.HOME, exist_ok=True)
    if "--uninstall" in argv:
        win.remove_shortcuts()
        win.message("The Tabula shortcuts are gone. Your games and settings are still here.", icon=0x40)
        return 0
    if "--install" in argv:
        try:
            win.add_shortcuts()
        except OSError as e:
            win.message(f"Windows did not let me make the shortcuts: {e}\n\nTabula still starts now.", icon=0x30)
    # one Tabula at a time: a second start brings the first one's window to the front
    mine = win.lock()
    if not mine:
        win.let_others_focus()
        open(SHOW, "w").close()
        for _ in range(900):
            time.sleep(0.2)
            mine = win.lock()
            if mine or not os.path.exists(SHOW):
                break
        if not mine:
            return 0
    _drop(SHOW)
    out = {}
    splash = None
    if options.load()["splash"]:
        try:
            from .splash import Splash
            splash = Splash()
        except Exception as e:      # noqa: BLE001   (Python without Tk: no picture, same app)
            note(f"no splash: {e}")
    t = threading.Thread(target=_run, args=(splash, out), daemon=False)
    t.start()
    if splash:
        splash.loop()
    t.join()
    win.close(mine)
    if out.get("error"):
        win.message(out["error"])
        return 1
    return 0

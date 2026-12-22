"""What the desktop app remembers, in data/app/options.json. Read by the launcher and by the server."""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.join(ROOT, "data", "app")
FILE = os.path.join(HOME, "options.json")
DEFAULTS = {
    "keep": False,      # keep the engines ready after the window is closed
    "full": True,       # open the window at full size
    "splash": True,     # the small window while the engines start
    "browser": "auto",  # which browser draws the window: auto (Windows' default) or a name from win.browsers()
}


def _clean(d: dict) -> dict:
    """Only the options there are, each of its own kind."""
    return {k: v for k, v in d.items() if k in DEFAULTS and type(v) is type(DEFAULTS[k]) and (k != "browser" or (v.isalpha() and len(v) < 20))}


def load() -> dict:
    out = dict(DEFAULTS)
    try:
        with open(FILE, encoding="utf-8") as f:
            got = json.load(f)
        out.update(_clean(got))
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    return out


def save(change: dict) -> dict:
    out = load()
    out.update(_clean(change))
    os.makedirs(HOME, exist_ok=True)
    tmp = FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f)
    os.replace(tmp, FILE)
    return out

"""engine/usage.py -- what the online services were asked for today, and how much of their free allowance is left.

Every call to an online model (the AI commentator) or an online voice is counted here, per service, key and model:
calls, answers, failures, characters spoken, tokens, the last error, and, where the service says so in its reply
headers (Groq, Cerebras, GitHub, Mistral, OpenRouter...), the real limit and what remains of it. The page's usage
chip (static/features/usage.js) shows it. Counts are kept in data/usage.json, by day (local time), for 14 days.
Keys are only ever kept masked here.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from typing import Dict, Optional

FILE = os.path.join("data", "usage.json")
_lock = threading.Lock()
_data: Dict = {}
_dirty = 0.0

# what the free tiers allow in a day, roughly, for when the service does not say (shown as "about")
KNOWN_DAILY = {("ai", "groq"): 1000, ("ai", "github"): 50, ("ai", "openrouter"): 50, ("ai", "gemini"): 250,
               ("ai", "cerebras"): 14400, ("ai", "mistral"): None, ("ai", "sambanova"): None, ("ai", "nvidia"): None,
               ("voice", "groq"): 100, ("voice", "gemini"): 10, ("voice", "edge"): None}


def _today() -> str:
    return time.strftime("%Y-%m-%d")


def _load():
    global _data
    if _data:
        return
    try:
        with open(FILE, "r", encoding="utf-8") as f:
            _data = json.load(f)
    except (OSError, ValueError):
        _data = {}
    _data.setdefault("days", {})


def _save(force: bool = False):
    global _dirty
    if not force and time.time() - _dirty < 5:
        return
    _dirty = time.time()
    try:
        os.makedirs(os.path.dirname(FILE), exist_ok=True)
        days = _data.get("days", {})
        for d in sorted(days)[:-14]:
            days.pop(d, None)
        with open(FILE + ".part", "w", encoding="utf-8") as f:
            json.dump(_data, f)
        os.replace(FILE + ".part", FILE)
    except OSError:
        pass


def _limits(headers) -> dict:
    """The request limit the service reports, preferring a daily one: {limit, remaining, reset, per}."""
    if not headers:
        return {}
    h = {str(k).lower(): str(v) for k, v in headers.items()}
    out = {}
    for per, pat in (("day", r"x-ratelimit-(limit|remaining|reset)-requests-day$"), ("", r"x-ratelimit-(limit|remaining|reset)-requests$"),
                     ("", r"x-ratelimit-(limit|remaining|reset)$")):
        got = {m.group(1): v for k, v in h.items() for m in [re.search(pat, k)] if m}
        if "limit" in got or "remaining" in got:
            for k in ("limit", "remaining"):
                try:
                    out[k] = int(float(got[k])) if k in got else None
                except ValueError:
                    out[k] = None
            out["reset"] = got.get("reset")
            out["per"] = per or "window"
            break
    return out


def record(kind: str, service: str, key_mask: str, model: str, ok: bool, chars: int = 0, tokens: int = 0,
           headers=None, error: str = "", secs: float = 0.0):
    """One call: kind "ai" (a commentator remark) or "voice" (a spoken line)."""
    with _lock:
        _load()
        day = _data["days"].setdefault(_today(), {})
        row = day.setdefault(f"{kind}|{service}|{key_mask}|{model}", {"calls": 0, "ok": 0, "fail": 0, "chars": 0, "tokens": 0, "secs": 0.0})
        row["calls"] += 1
        row["ok" if ok else "fail"] += 1
        row["chars"] += int(chars or 0)
        row["tokens"] += int(tokens or 0)
        row["secs"] = round(row["secs"] + float(secs or 0), 1)
        row["last"] = time.time()
        if error:
            row["error"] = str(error)[:200]
            row["errorAt"] = time.time()
        lim = _limits(headers)
        if lim:
            row["limits"] = {**lim, "at": time.time()}
        _save()


def snapshot() -> dict:
    """Today's rows, grouped, with the free allowance and what is left of it; and the totals of the last 14 days."""
    with _lock:
        _load()
        days = _data.get("days", {})
        today = days.get(_today(), {})
        rows = []
        for k, r in today.items():
            kind, service, key, model = (k.split("|", 3) + ["", "", "", ""])[:4]
            known = KNOWN_DAILY.get((kind, service))
            lim = dict(r.get("limits") or {})
            if service == "groq" and lim.get("per") == "window":
                lim["per"] = "day"                     # (Groq's request limit is per day)
            rows.append({"kind": kind, "service": service, "key": key, "model": model, **{x: r.get(x) for x in ("calls", "ok", "fail", "chars", "tokens", "secs", "last", "error", "errorAt")},
                         "limit": lim.get("limit"), "remaining": lim.get("remaining"), "per": lim.get("per"), "reset": lim.get("reset"),
                         "known": known})
        history = []
        for d in sorted(days)[-14:]:
            tot = {"day": d, "ai": 0, "voice": 0, "chars": 0, "fail": 0}
            for k, r in days[d].items():
                kind = k.split("|", 1)[0]
                tot[kind if kind in ("ai", "voice") else "ai"] += r.get("ok", 0)
                tot["chars"] += r.get("chars", 0)
                tot["fail"] += r.get("fail", 0)
            history.append(tot)
        return {"day": _today(), "rows": rows, "history": history}


def flush():
    with _lock:
        _save(force=True)

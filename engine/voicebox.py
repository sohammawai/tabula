"""engine/voicebox.py -- Tabula's voices through Voicebox (https://voicebox.sh), the local voice studio.

Voicebox runs on the same computer (by default at http://127.0.0.1:17493) and speaks through an
OpenAI-compatible endpoint, POST /v1/audio/speech {model, voice, input, speed, instructions, response_format}.
`voice` is one of your Voicebox profiles (by name or id) or a built-in preset such as "kokoro:bm_george";
GET /v1/audio/voices lists them all.

The page never calls Voicebox itself: Voicebox turns away requests from other web pages (its guard against DNS
rebinding), and requests from this server carry no Origin, so they are welcome. Every line spoken is kept in
data/voicecache (newest 300 MB), so the same line in the same voice is instant the second time.

Only Voicebox's HTTP API is used: nothing of Voicebox's code is copied or linked.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Dict, Optional, Tuple

DEFAULT_URL = "http://127.0.0.1:17493"
CACHE = os.path.join("data", "voicecache")
CACHE_MB = 300
_status: Dict[str, Tuple[float, dict]] = {}       # url -> (when, answer): asked at most every 20 s unless forced


def clean_url(url: Optional[str]) -> str:
    """http(s) only, no paths or credentials; anything else falls back to the default address."""
    url = (url or "").strip().rstrip("/") or DEFAULT_URL
    try:
        p = urllib.parse.urlsplit(url)
    except ValueError:
        return DEFAULT_URL
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password:
        return DEFAULT_URL
    port = f":{p.port}" if p.port else ""
    return f"{p.scheme}://{p.hostname}{port}"


def _req(url: str, path: str, body: Optional[dict] = None, timeout: float = 4.0):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url + path, data=data, method="POST" if body is not None else "GET",
                               headers={"Content-Type": "application/json", "X-Voicebox-Client-Id": "tabula"})
    return urllib.request.urlopen(r, timeout=timeout)


def _err(e: Exception) -> str:
    if isinstance(e, urllib.error.HTTPError):
        try:
            j = json.loads(e.read().decode("utf-8", "replace"))
            msg = (j.get("error") or {}).get("message") or j.get("detail") or ""
        except Exception:
            msg = ""
        return f"Voicebox answered {e.code}" + (f": {msg}" if msg else "")
    if isinstance(e, urllib.error.URLError):
        return "Voicebox is not running at this address"
    if isinstance(e, TimeoutError) or "timed out" in str(e):
        return "Voicebox took too long to answer"
    return str(e) or e.__class__.__name__


_E22 = re.compile(r"Errno 22\] Invalid argument: '([^']+)'")


def _repair_link(msg: str) -> bool:
    """Windows can create the shortcut ("symlink") that Hugging Face's model cache uses for each voice file but then
    refuse to open it: Voicebox answers 500 [Errno 22] Invalid argument: '...\\hub\\models--...\\voices\\x.pt'. The cure is
    to put a real copy of the file where the shortcut is. Only a shortcut inside a Hugging Face cache folder is touched."""
    m = _E22.search(msg or "")
    if not m:
        return False
    path = m.group(1).replace("\\\\", "\\")
    low = path.replace("\\", "/").lower()
    if "/huggingface/" not in low or "/snapshots/" not in low:
        return False
    try:
        if not os.path.islink(path):
            return False
        target = os.path.normpath(os.path.join(os.path.dirname(path), os.readlink(path)))
        if not os.path.isfile(target):
            return False
        tmp = path + ".tabula"
        shutil.copyfile(target, tmp)
        os.remove(path)
        os.replace(tmp, path)
        return True
    except OSError:
        return False


def status(url: Optional[str] = None, force: bool = False) -> dict:
    """Is Voicebox there, and which voices does it offer (profiles first, then the presets of every engine)."""
    url = clean_url(url)
    hit = _status.get(url)
    if hit and not force and time.time() - hit[0] < 20:
        return hit[1]
    try:
        with _req(url, "/v1/audio/voices", timeout=3) as r:
            j = json.loads(r.read().decode("utf-8"))
        voices = []
        for v in j.get("data") or []:
            if not isinstance(v, dict) or not v.get("id"):
                continue
            voices.append({"id": str(v["id"]), "name": str(v.get("name") or v["id"]), "engine": v.get("engine"),
                           "kind": v.get("kind"), "gender": v.get("gender"), "language": v.get("language"),
                           "source": v.get("source")})
        out = {"ok": True, "url": url, "voices": voices, "error": None}
    except Exception as e:      # not running, an old version without /v1, a firewall...
        out = {"ok": False, "url": url, "voices": [], "error": _err(e)}
    _status[url] = (time.time(), out)
    return out


def _key(**kw) -> str:
    return hashlib.sha1(json.dumps(kw, sort_keys=True).encode("utf-8")).hexdigest()


def prune():
    try:
        files = [os.path.join(CACHE, f) for f in os.listdir(CACHE) if f.endswith((".wav", ".mp3"))]
        files = [(os.path.getmtime(f), os.path.getsize(f), f) for f in files]
        total = sum(s for _, s, _ in files)
        for _, s, f in sorted(files):
            if total <= CACHE_MB * 1024 * 1024:
                break
            try:
                os.remove(f)
                total -= s
            except OSError:
                pass
    except OSError:
        pass


def speak(text: str, voice: str, url: Optional[str] = None, speed: float = 1.0,
          instructions: Optional[str] = None, model: str = "tts-1") -> Tuple[bytes, bool]:
    """The line as WAV audio: (bytes, came from the cache). Raises RuntimeError with a readable reason."""
    url = clean_url(url)
    text = " ".join((text or "").split())[:600]
    if not text:
        raise RuntimeError("nothing to say")
    if not voice:
        raise RuntimeError("no voice chosen")
    speed = max(0.5, min(2.0, float(speed or 1.0)))
    speed = round(speed * 20) / 20            # (steps of 0.05, so the cache finds repeats)
    instructions = (instructions or "").strip()[:200] or None
    key = _key(url=url, text=text, voice=voice, speed=speed, instructions=instructions, model=model)
    path = os.path.join(CACHE, key + ".wav")
    if os.path.exists(path):
        try:
            os.utime(path, None)
            with open(path, "rb") as f:
                return f.read(), True
        except OSError:
            pass
    body = {"model": model or "tts-1", "voice": voice, "input": text, "response_format": "wav", "speed": speed}
    if instructions:
        body["instructions"] = instructions
    audio = b""
    for attempt in range(8):      # (each new voice file may need its Windows shortcut replaced once: see _repair_link)
        try:
            # the first line after Voicebox starts also loads the model: give it time
            with _req(url, "/v1/audio/speech", body, timeout=90) as r:
                audio = r.read()
            break
        except Exception as e:
            text = ""
            if isinstance(e, urllib.error.HTTPError):
                try:
                    raw = e.read().decode("utf-8", "replace")
                    try:
                        j = json.loads(raw)
                        text = str((j.get("error") or {}).get("message") or j.get("detail") or raw) if isinstance(j, dict) else raw
                    except ValueError:
                        text = raw
                except Exception:
                    text = ""
            if attempt < 7 and isinstance(e, urllib.error.HTTPError) and _repair_link(text):
                continue
            _status.pop(url, None)
            raise RuntimeError(_err(e)) from None
    if len(audio) < 64:
        raise RuntimeError("Voicebox sent back no audio")
    try:
        os.makedirs(CACHE, exist_ok=True)
        with open(path + ".part", "wb") as f:
            f.write(audio)
        os.replace(path + ".part", path)
        prune()
    except OSError:
        pass
    return audio, False

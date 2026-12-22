"""engine/cloudvoice.py -- natural voices from the internet, for when Voicebox is not running (or instead of it).

Three kinds, each a voice id with its own prefix, so the page can name a list of them and the first that works speaks:

  edge:<name>     Microsoft's neural voices, the ones Edge reads pages aloud with (en-GB-RyanNeural...), through the
                  edge-tts package. Free, no key, no daily limit; MP3. Unofficial: Microsoft may change it one day,
                  and then the next voice in the list speaks.
  groq:<voice>    Canopy Labs' Orpheus on Groq (autumn, diana, hannah, austin, daniel, troy): expressive, takes a
                  direction such as [excited]. Uses the Groq keys of the AI commentator (data/champion_keys.json).
                  Free tier about 100 lines a day, 200 characters a request (longer lines are made in pieces and
                  joined); WAV.
  gemini:<voice>  Google's Gemini speech (Charon, Kore, Puck, Fenrir...): the most natural, follows a spoken
                  direction ("Say excitedly: ..."). Uses the Gemini keys; the free tier is only a few lines a day,
                  so the page keeps it for the big moments; WAV.

A key that hits its free limit rests (an hour, or until tomorrow for a daily limit) and the next voice speaks. Every
line made is kept in data/voicecache, like Voicebox's, so a line said before comes back at once.

Only the providers' public HTTP APIs are used (and the edge-tts package, LGPL, as an installed dependency).
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import wave
from typing import Dict, List, Optional, Tuple

from engine import llmpool, usage

CACHE = os.path.join("data", "voicecache")

# the English voices offered in Settings (Edge has hundreds; these are the clearest)
EDGE_VOICES = [
    ("en-GB-RyanNeural", "Ryan", "male", "British"), ("en-GB-SoniaNeural", "Sonia", "female", "British"),
    ("en-GB-ThomasNeural", "Thomas", "male", "British"), ("en-GB-LibbyNeural", "Libby", "female", "British"),
    ("en-US-AndrewMultilingualNeural", "Andrew", "male", "American"), ("en-US-AvaMultilingualNeural", "Ava", "female", "American"),
    ("en-US-BrianMultilingualNeural", "Brian", "male", "American"), ("en-US-EmmaMultilingualNeural", "Emma", "female", "American"),
    ("en-US-ChristopherNeural", "Christopher", "male", "American"), ("en-US-AriaNeural", "Aria", "female", "American"),
    ("en-US-GuyNeural", "Guy", "male", "American"), ("en-US-JennyNeural", "Jenny", "female", "American"),
    ("en-US-EricNeural", "Eric", "male", "American"), ("en-US-MichelleNeural", "Michelle", "female", "American"),
    ("en-US-RogerNeural", "Roger", "male", "American"), ("en-US-SteffanNeural", "Steffan", "male", "American"),
    ("en-AU-WilliamNeural", "William", "male", "Australian"), ("en-AU-NatashaNeural", "Natasha", "female", "Australian"),
    ("en-IE-ConnorNeural", "Connor", "male", "Irish"), ("en-IE-EmilyNeural", "Emily", "female", "Irish"),
    ("en-CA-LiamNeural", "Liam", "male", "Canadian"), ("en-CA-ClaraNeural", "Clara", "female", "Canadian"),
    ("en-IN-PrabhatNeural", "Prabhat", "male", "Indian"), ("en-IN-NeerjaNeural", "Neerja", "female", "Indian"),
    ("en-NZ-MitchellNeural", "Mitchell", "male", "New Zealand"), ("en-NZ-MollyNeural", "Molly", "female", "New Zealand"),
    ("en-ZA-LukeNeural", "Luke", "male", "South African"), ("en-ZA-LeahNeural", "Leah", "female", "South African"),
]
GROQ_VOICES = [("troy", "Troy", "male"), ("austin", "Austin", "male"), ("daniel", "Daniel", "male"),
               ("hannah", "Hannah", "female"), ("diana", "Diana", "female"), ("autumn", "Autumn", "female")]
GEMINI_VOICES = [("Charon", "Charon", "male", "informative"), ("Orus", "Orus", "male", "firm"), ("Fenrir", "Fenrir", "male", "excitable"),
                 ("Puck", "Puck", "male", "upbeat"), ("Iapetus", "Iapetus", "male", "clear"), ("Algenib", "Algenib", "male", "gravelly"),
                 ("Kore", "Kore", "female", "firm"), ("Aoede", "Aoede", "female", "breezy"), ("Leda", "Leda", "female", "youthful"),
                 ("Sulafat", "Sulafat", "female", "warm"), ("Despina", "Despina", "female", "smooth"), ("Zephyr", "Zephyr", "female", "bright")]
GROQ_MODEL = "canopylabs/orpheus-v1-english"
GEMINI_MODELS = ["gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"]

# a mood, as each engine can be told it
GROQ_DIRECTION = {"excited": "[excited]", "shocked": "[dramatic]", "happy": "[cheerful]", "proud": "[confidently]",
                  "worried": "[building suspense]", "bored": "[deadpan]", "scared": "[dramatic]", "sad": "[warm]", "calm": ""}
GEMINI_DIRECTION = {"excited": "Say this with excitement, like a sports commentator at a big moment", "shocked": "Say this in astonishment",
                    "happy": "Say this warmly and pleased", "proud": "Say this confidently", "worried": "Say this with a little tension",
                    "bored": "Say this dryly", "scared": "Say this nervously", "sad": "Say this quietly and sadly", "calm": "Say this like a calm, thoughtful chess commentator"}


# ---------------------------------------------------------------- edge-tts, installed on request
_install = {"running": False, "done": False, "error": "", "log": ""}


def edge_ready() -> bool:
    try:
        import importlib
        importlib.invalidate_caches()
        import edge_tts  # noqa: F401
        return True
    except Exception:
        return False


def install_edge() -> dict:
    """pip-installs edge-tts into the Python that runs Tabula, in the background (Settings, Voices, Install)."""
    if edge_ready():
        return {"ok": True, "installed": True}
    if _install["running"]:
        return {"ok": True, "running": True}

    def run():
        _install.update(running=True, done=False, error="", log="")
        try:
            p = subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "edge-tts>=7,<8"],
                               capture_output=True, text=True, timeout=600)
            _install["log"] = (p.stdout + p.stderr)[-1500:]
            if p.returncode != 0:
                _install["error"] = "pip could not install edge-tts: " + (p.stderr.strip().splitlines() or ["no reason given"])[-1][:200]
        except Exception as e:     # no pip, no internet...
            _install["error"] = f"could not run pip: {e}"
        _install.update(running=False, done=True)
    threading.Thread(target=run, daemon=True).start()
    return {"ok": True, "running": True}


# ---------------------------------------------------------------- resting keys
_rest: Dict[tuple, Tuple[float, str]] = {}          # (kind, key) -> (until, why)


def _resting(k: tuple) -> bool:
    c = _rest.get(k)
    if c and c[0] > time.time():
        return True
    _rest.pop(k, None)
    return False


def _keys(kind: str) -> List[str]:
    return llmpool.keys().get(kind, [])


def status() -> dict:
    now = time.time()
    rest = lambda kind: [{"key": llmpool.mask(k), "for": round(_rest[(kind, k)][0] - now), "why": _rest[(kind, k)][1]}
                         for k in _keys(kind) if _resting((kind, k))]
    return {"edge": edge_ready(), "installing": _install["running"], "installError": _install["error"],
            "groq": len(_keys("groq")), "gemini": len(_keys("gemini")), "resting": {"groq": rest("groq"), "gemini": rest("gemini")},
            "voices": {"edge": [{"id": "edge:" + v[0], "name": v[1], "gender": v[2], "accent": v[3]} for v in EDGE_VOICES],
                       "groq": [{"id": "groq:" + v[0], "name": v[1], "gender": v[2]} for v in GROQ_VOICES],
                       "gemini": [{"id": "gemini:" + v[0], "name": v[1], "gender": v[2], "style": v[3]} for v in GEMINI_VOICES]}}


# ---------------------------------------------------------------- audio helpers
def _wav(pcm: bytes, rate: int = 24000) -> bytes:
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return b.getvalue()


def _join_wavs(parts: List[bytes]) -> bytes:
    """Several WAV files of the same kind, one after the other, with a short breath between them."""
    if len(parts) == 1:
        return parts[0]
    frames, params = [], None
    for p in parts:
        with wave.open(io.BytesIO(p), "rb") as w:
            params = params or (w.getnchannels(), w.getsampwidth(), w.getframerate())
            frames.append(w.readframes(w.getnframes()))
    ch, sw, rate = params
    gap = b"\x00" * int(rate * 0.12) * sw * ch
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(sw)
        w.setframerate(rate)
        w.writeframes(gap.join(frames))
    return b.getvalue()


def _pieces(text: str, most: int) -> List[str]:
    """The text cut at sentence (then comma, then word) ends into pieces of at most `most` characters."""
    out, cur = [], ""
    for s in re.split(r"(?<=[.!?;])\s+", text):
        while len(s) > most:
            cut = max(s.rfind(", ", 0, most), s.rfind(" ", 0, most))
            cut = cut if cut > most // 3 else most
            if cur:
                out.append(cur)
                cur = ""
            out.append(s[:cut].strip(" ,"))
            s = s[cut:].strip(" ,")
        if len(cur) + len(s) + 1 <= most:
            cur = (cur + " " + s).strip()
        else:
            if cur:
                out.append(cur)
            cur = s
    if cur:
        out.append(cur)
    return [p for p in out if p]


class VoiceError(RuntimeError):
    pass


def _http2(url: str, body: dict, headers: dict, timeout: float = 30.0):
    r = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), method="POST",
                               headers={"Content-Type": "application/json", "User-Agent": "Tabula-chess/1.0", **headers})
    with urllib.request.urlopen(r, timeout=timeout) as resp:
        return resp.read(), resp.headers


def _http(url: str, body: dict, headers: dict, timeout: float = 30.0) -> bytes:
    return _http2(url, body, headers, timeout)[0]


def _why(e: Exception, name: str) -> Tuple[str, bool, float]:
    """(a readable reason, whether the key should rest, for how long)."""
    if isinstance(e, urllib.error.HTTPError):
        msg = ""
        try:
            raw = e.read().decode("utf-8", "replace")
            j = json.loads(raw)
            j = j[0] if isinstance(j, list) and j else j
            er = j.get("error") if isinstance(j, dict) else None
            msg = str((er.get("message") if isinstance(er, dict) else er) or "")[:160]
        except Exception:
            pass
        low = msg.lower()
        if e.code == 429 or re.search(r"quota|rate.?limit|exhausted", low):
            daily = bool(re.search(r"per.?day|daily|rpd|tokens per day", low))
            return f"{name}: free limit reached" + (" for today" if daily else ""), True, (6 * 3600 if daily else 120)
        if "terms" in low and "accept" in low:
            return f"{name}: accept the model's terms once at console.groq.com/playground?model={GROQ_MODEL}", True, 3600
        if e.code in (401, 403):
            return f"{name} refused the key" + (f": {msg}" if msg else ""), True, 24 * 3600
        return f"{name} answered {e.code}" + (f": {msg}" if msg else ""), False, 0
    if isinstance(e, urllib.error.URLError):
        return f"{name} could not be reached", False, 0
    return f"{name}: {e}", False, 0


# ---------------------------------------------------------------- the three engines
def _edge(text: str, voice: str, speed: float) -> bytes:
    if not edge_ready():
        raise VoiceError("Edge voices are not installed yet (Settings, Voices, Install)")
    import edge_tts
    rate = f"{round((speed - 1) * 100):+d}%"

    async def go() -> bytes:
        out = bytearray()
        com = edge_tts.Communicate(text, voice, rate=rate)
        async for chunk in com.stream():
            if chunk.get("type") == "audio":
                out += chunk["data"]
        return bytes(out)
    try:
        audio = asyncio.run(asyncio.wait_for(go(), 25))
    except Exception as e:
        msg = str(e) or e.__class__.__name__
        if re.search(r"cannot connect|name or service|getaddrinfo|timed? ?out|TimeoutError", msg + e.__class__.__name__, re.I):
            msg = "could not be reached (no internet?)"
        raise VoiceError(f"Edge voices: {msg[:160]}") from None
    if len(audio) < 200:
        raise VoiceError("Edge voices sent back no audio")
    return audio


def _groq(text: str, voice: str, mood: str) -> bytes:
    ks = [k for k in _keys("groq") if not _resting(("groq", k))]
    if not ks:
        raise VoiceError("Groq voices: no Groq key, or every key is resting after its free limit")
    direction = GROQ_DIRECTION.get(mood or "", "")
    last = "Groq voices failed"
    for key in ks:
        try:
            parts, t0, hdr = [], time.time(), {}
            for i, piece in enumerate(_pieces(text, 200 - len(direction) - 1)):
                inp = f"{direction} {piece}".strip() if direction and i == 0 else piece
                audio, hdr = _http2("https://api.groq.com/openai/v1/audio/speech",
                                    {"model": GROQ_MODEL, "voice": voice, "input": inp, "response_format": "wav"},
                                    {"Authorization": "Bearer " + key})
                parts.append(audio)
            usage.record("voice", "groq", llmpool.mask(key), voice, True, chars=len(text), headers=hdr, secs=time.time() - t0)
            return _join_wavs(parts)
        except Exception as e:
            last, rest, secs = _why(e, "Groq voices")
            usage.record("voice", "groq", llmpool.mask(key), voice, False, chars=0, error=last, headers=getattr(e, "headers", None))
            if rest:
                _rest[("groq", key)] = (time.time() + secs, last)
                continue
            raise VoiceError(last) from None
    raise VoiceError(last)


def _gemini(text: str, voice: str, mood: str) -> bytes:
    ks = [k for k in _keys("gemini") if not _resting(("gemini", k))]
    if not ks:
        raise VoiceError("Gemini voices: no Gemini key, or every key is resting after its free limit")
    say = f"{GEMINI_DIRECTION.get(mood or '', GEMINI_DIRECTION['calm'])}: {text}"
    body = {"contents": [{"parts": [{"text": say}]}],
            "generationConfig": {"responseModalities": ["AUDIO"],
                                 "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}}
    last = "Gemini voices failed"
    for key in ks:
        for model in GEMINI_MODELS:
            try:
                raw = _http(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent", body,
                            {"x-goog-api-key": key}, timeout=40)
                j = json.loads(raw)
                part = (((j.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0]
                data = (part.get("inlineData") or part.get("inline_data") or {}).get("data")
                if not data:
                    raise VoiceError("Gemini voices sent back no audio")
                mime = (part.get("inlineData") or part.get("inline_data") or {}).get("mimeType", "")
                m = re.search(r"rate=(\d+)", mime)
                usage.record("voice", "gemini", llmpool.mask(key), voice, True, chars=len(text))
                return _wav(base64.b64decode(data), int(m.group(1)) if m else 24000)
            except VoiceError as e:
                last = str(e)
                continue
            except Exception as e:
                last, rest, secs = _why(e, "Gemini voices")
                if rest or not (isinstance(e, urllib.error.HTTPError) and e.code in (400, 404)):
                    usage.record("voice", "gemini", llmpool.mask(key), voice, False, error=last)
                if isinstance(e, urllib.error.HTTPError) and e.code in (400, 404) and not rest:
                    continue                       # this model is not offered (any more): try the next one
                if rest:
                    _rest[("gemini", key)] = (time.time() + secs, last)
                    break
                raise VoiceError(last) from None
    raise VoiceError(last)


# ---------------------------------------------------------------- one line, from the first voice that works
def kind_of(voice: str) -> str:
    v = voice or ""
    return v.split(":", 1)[0] if v.split(":", 1)[0] in ("edge", "groq", "gemini") else "voicebox"


def speak_cloud(text: str, voice: str, speed: float = 1.0, mood: str = "") -> Tuple[bytes, str, bool]:
    """One line in one online voice: (audio, mime type, came from the cache). Raises VoiceError."""
    kind, name = voice.split(":", 1)
    text = " ".join((text or "").split())[:600]
    if not text:
        raise VoiceError("nothing to say")
    speed = round(max(0.5, min(2.0, float(speed or 1.0))) * 20) / 20
    mood = mood if kind != "edge" else ""
    ext, mime = ("mp3", "audio/mpeg") if kind == "edge" else ("wav", "audio/wav")
    key = hashlib.sha1(json.dumps([voice, text, speed, mood], sort_keys=True).encode("utf-8")).hexdigest()
    path = os.path.join(CACHE, f"{key}.{ext}")
    if os.path.exists(path):
        try:
            os.utime(path, None)
            with open(path, "rb") as f:
                return f.read(), mime, True
        except OSError:
            pass
    if kind == "edge":
        t0 = time.time()
        try:
            audio = _edge(text, name, speed)
        except VoiceError as e:
            usage.record("voice", "edge", "", name, False, error=str(e))
            raise
        usage.record("voice", "edge", "", name, True, chars=len(text), secs=time.time() - t0)
    elif kind == "groq":
        audio = _groq(text, name, mood)
    else:
        audio = _gemini(text, name, mood)
    try:
        os.makedirs(CACHE, exist_ok=True)
        with open(path + ".part", "wb") as f:
            f.write(audio)
        os.replace(path + ".part", path)
    except OSError:
        pass
    return audio, mime, False

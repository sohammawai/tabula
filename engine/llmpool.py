"""A pool of free online language models for the commentator (engine/champion.py).

You paste free API keys for as many providers as you like (several keys per provider too). Every remark goes to the
best model that is free to answer right now: the pool ranks every model each provider offers by how good it is for
this job, and when one runs into its free limit (or a key is refused, or a provider is slow) it is rested for a while
and the next best one answers, without you switching anything.

The keys are kept on this computer (data/champion_keys.json), never sent back to the page, and only ever sent to the
provider they belong to.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request

from engine import usage
from typing import Dict, List, Optional, Tuple

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEYS_FILE = os.path.join(ROOT, "data", "champion_keys.json")

# Every provider here has a free tier without a card. "models" is where its model list is (a path under base, or a URL).
PROVIDERS: Dict[str, dict] = {
    "github": {"label": "GitHub Models", "base": "https://models.github.ai/inference", "models": "https://models.github.ai/catalog/models",
               "get": "github.com/settings/tokens (a fine-grained token with the Models permission)",
               "note": "GPT-4.1 and GPT-4o, free with any GitHub account; a daily limit per model",
               # when GitHub's catalogue doesn't answer with a list, these are tried (a refused key still shows up on its first call)
               "fallback": ["openai/gpt-4.1", "openai/gpt-4o", "openai/gpt-4.1-mini", "openai/gpt-4o-mini"]},
    "gemini": {"label": "Google Gemini", "base": "https://generativelanguage.googleapis.com/v1beta/openai", "models": "/models",
               "get": "aistudio.google.com/apikey", "note": "Gemini Flash: quick and strong"},
    "cerebras": {"label": "Cerebras", "base": "https://api.cerebras.ai/v1", "models": "/models",
                 "get": "cloud.cerebras.ai", "note": "big open models, very fast"},
    "groq": {"label": "Groq", "base": "https://api.groq.com/openai/v1", "models": "/models",
             "get": "console.groq.com/keys", "note": "open models, very fast"},
    "sambanova": {"label": "SambaNova", "base": "https://api.sambanova.ai/v1", "models": "/models",
                  "get": "cloud.sambanova.ai/apis", "note": "DeepSeek and other large open models"},
    "mistral": {"label": "Mistral", "base": "https://api.mistral.ai/v1", "models": "/models",
                "get": "console.mistral.ai/api-keys", "note": "Mistral Large and Medium (free plan; asks for a phone number)"},
    "nvidia": {"label": "NVIDIA", "base": "https://integrate.api.nvidia.com/v1", "models": "/models",
               "get": "build.nvidia.com/settings/api-keys", "note": "a large catalogue of open models (free credits)"},
    "openrouter": {"label": "OpenRouter", "base": "https://openrouter.ai/api/v1", "models": "/models", "only": r":free$",
                   "get": "openrouter.ai/keys", "note": "the free models of many labs"},
}

# How good a model is for live chess commentary (judgement, fluency, following the facts), by its name. Thinking
# models are marked down: their long silent thinking makes a remark arrive too late to be worth saying.
_RANK = [
    (r"gpt-5(?!.*(mini|nano))", 98), (r"gpt-4\.1(?!.*(mini|nano))", 95), (r"gpt-4o(?!.*mini)", 92), (r"claude", 94),
    (r"gemini-[3-9][\w.]*-pro", 95), (r"gemini-[3-9][\w.]*-flash(?!.*lite)", 93), (r"gemini-2\.5-pro", 90),
    (r"gemini-2\.5-flash(?!.*lite)", 89), (r"gemini-[\w.]*flash-lite", 80), (r"gemini-2\.0-flash", 82), (r"gemini-(flash|pro)-latest", 88),
    (r"deepseek[-_.]?(v[3-9]|chat)", 91), (r"kimi-k2", 90), (r"glm-?[4-9]\.?[5-9]?", 88), (r"qwen-?3[\w.-]*235b|qwen3\.5|qwen-?3[\w.-]*480b", 88),
    (r"mistral-large|magistral-medium", 87), (r"gpt-oss-120b", 86), (r"llama-4-maverick", 84), (r"mistral-medium", 85),
    (r"nemotron[\w.-]*(ultra|253b)", 85), (r"minimax", 85), (r"llama-?3\.[13]-?70b|llama3\.3-70b", 80), (r"nemotron[\w.-]*super", 80),
    (r"gpt-4\.1-mini|gpt-4o-mini|gpt-5-mini", 82), (r"qwen[\w.-]*(72b|32b)", 78), (r"llama-4-scout", 76), (r"gemma-?3[\w-]*27b", 72),
    (r"mistral-small", 74), (r"gpt-oss-20b", 72), (r"phi-4(?!.*mini)", 70), (r"llama-?3\.1-?8b|gemma[\w-]*(9b|4b)|nano|-mini", 50),
]
_SKIP = r"embed|whisper|tts|guard|rerank|moderation|ocr|image|vision|audio|speech|transcrib|-base\b|instruct-base|coder|codestral|devstral|" \
        r"prompt-guard|playai|compound|realtime|search|safety|reward|retriever|parse|translate|clip|sdxl|flux|veo|imagen|aqa|learnlm|live"
_SLOW = r"(^|[-/_])r1\b|qwq|thinking|reason|o[134]-|/o[134]\b|deep-?research"


def rank(model: str) -> Optional[int]:
    m = model.lower()
    if re.search(_SKIP, m):
        return None
    score = next((s for pat, s in _RANK if re.search(pat, m)), 60)
    if re.search(_SLOW, m):
        score -= 18
    return score


# ---------------------------------------------------------------- keys
_lock = threading.Lock()


def keys() -> Dict[str, List[str]]:
    try:
        with open(KEYS_FILE, "r", encoding="utf-8") as f:
            j = json.load(f)
    except (OSError, ValueError):
        return {}
    out = {}
    for p, v in (j.items() if isinstance(j, dict) else []):
        ks = [v] if isinstance(v, str) else list(v or [])
        ks = [k.strip() for k in ks if isinstance(k, str) and k.strip()]
        if p in PROVIDERS and ks:
            out[p] = ks
    return out


def _save(k: Dict[str, List[str]]):
    os.makedirs(os.path.dirname(KEYS_FILE), exist_ok=True)
    with open(KEYS_FILE + ".part", "w", encoding="utf-8") as f:
        json.dump(k, f)
    os.replace(KEYS_FILE + ".part", KEYS_FILE)


def add_keys(provider: str, text: str) -> dict:
    """Add one or more keys (one per line, or separated by commas or spaces). Each is checked with the provider first."""
    if provider not in PROVIDERS:
        raise RuntimeError("unknown provider")
    new = [t for t in re.split(r"[\s,;]+", text or "") if len(t) >= 12]
    if not new:
        raise RuntimeError("that does not look like an API key")
    with _lock:
        k = keys()
        have = k.get(provider, [])
    added, errors = [], []
    for key in new:
        if key in have or key in added:
            continue
        try:
            ids = list_models(provider, key, force=True)
            if not ids:
                raise RuntimeError("the key works, but no suitable model is offered")
            added.append(key)
        except RuntimeError as e:
            errors.append(str(e))
    if added:
        with _lock:
            k = keys()
            k[provider] = k.get(provider, []) + added
            _save(k)
        for key in added:
            _cool.pop((provider, key), None)
    if not added and errors:
        raise RuntimeError(errors[0])
    return {"ok": True, "added": len(added), "errors": errors}


def remove_key(provider: str, index: Optional[int] = None) -> dict:
    with _lock:
        k = keys()
        ks = k.get(provider, [])
        if index is None:
            k.pop(provider, None)
        elif 0 <= index < len(ks):
            ks.pop(index)
            if ks:
                k[provider] = ks
            else:
                k.pop(provider, None)
        _save(k)
    return {"ok": True}


def mask(key: str) -> str:
    return key[:4] + "…" + key[-4:] if len(key) > 10 else "…"


# ---------------------------------------------------------------- talking to a provider
def _url(provider: str, path: str) -> str:
    P = PROVIDERS[provider]
    base = os.environ.get(f"TABULA_{provider.upper()}_BASE") or P["base"]            # (for tests)
    if path.startswith("http"):
        return os.environ.get(f"TABULA_{provider.upper()}_MODELS") or path
    return base + path


def _req(provider: str, key: str, path: str, body: Optional[dict] = None, timeout: float = 20.0):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    h = {"Authorization": "Bearer " + key, "User-Agent": "Tabula-chess/1.0", "Accept": "application/json"}
    if data:
        h["Content-Type"] = "application/json"
    if provider == "openrouter":
        h["HTTP-Referer"], h["X-Title"] = "http://127.0.0.1:8000", "Tabula"
    if provider == "github":
        h["X-GitHub-Api-Version"] = "2022-11-28"
    r = urllib.request.Request(_url(provider, path), data=data, headers=h, method="POST" if data is not None else "GET")
    return urllib.request.urlopen(r, timeout=timeout)


class CallError(RuntimeError):
    def __init__(self, msg: str, kind: str, wait: float = 0.0):
        super().__init__(msg)
        self.kind, self.wait = kind, wait


def _error(provider: str, e: Exception) -> CallError:
    name = PROVIDERS[provider]["label"]
    if isinstance(e, urllib.error.HTTPError):
        raw, msg = "", ""
        try:
            raw = e.read().decode("utf-8", "replace")
            j = json.loads(raw)
            j = j[0] if isinstance(j, list) and j else j
            er = j.get("error") if isinstance(j, dict) else None
            msg = str((er.get("message") if isinstance(er, dict) else er) or j.get("message") or j.get("detail") or "")[:180]
        except Exception:
            msg = raw[:180]
        low = msg.lower()
        if e.code in (401, 403) and not re.search(r"rate|quota|limit", low):
            return CallError(f"{name} refused the key" + (f": {msg}" if msg else ""), "auth")
        if e.code == 429 or re.search(r"rate.?limit|quota|too many", low):
            try:
                wait = float(e.headers.get("retry-after") or 0)
            except (TypeError, ValueError):
                wait = 0.0
            daily = bool(re.search(r"per.?day|daily|day\b|rpd|quota exceeded|exhausted|credits", low))
            return CallError(f"{name}: free limit reached" + (" for today" if daily else " for a minute"), "daily" if daily else "rate",
                             wait or (3 * 3600 if daily else 45))
        if e.code in (400, 404, 422) and re.search(r"model|not found|does not exist|unsupported|not available|decommission", low):
            return CallError(f"{name}: {msg or 'that model is not available'}", "model")
        if e.code == 400:
            return CallError(f"{name}: {msg or 'bad request'}", "bad")
        return CallError(f"{name} answered {e.code}" + (f": {msg}" if msg else ""), "server", 30)
    if isinstance(e, urllib.error.URLError):
        return CallError(f"{name} could not be reached (no internet?)", "net", 20)
    if isinstance(e, TimeoutError) or "timed out" in str(e):
        return CallError(f"{name} took too long", "slow", 40)
    return CallError(str(e) or e.__class__.__name__, "server", 30)


_models: Dict[Tuple[str, str], Tuple[float, List[str]]] = {}


def list_models(provider: str, key: str, force: bool = False) -> List[str]:
    hit = _models.get((provider, key))
    if hit and not force and time.time() - hit[0] < 3600:
        return hit[1]
    P = PROVIDERS[provider]
    try:
        with _req(provider, key, P["models"], timeout=10) as r:
            raw = r.read().decode("utf-8", "replace")
        try:
            j = json.loads(raw)
        except ValueError:
            # not a list of models (GitHub's catalogue sometimes answers a bare "OK"): use the known ones
            if P.get("fallback"):
                j = [{"id": m} for m in P["fallback"]]
            else:
                raise CallError(f"{P['label']} sent back something that isn't a list of models", "server", 30) from None
    except CallError:
        raise
    except Exception as e:
        err = _error(provider, e)
        if hit and err.kind != "auth":
            return hit[1]
        raise err from None
    rows = j if isinstance(j, list) else (j.get("data") or j.get("models") or [])
    ids = []
    for m in rows:
        i = str((m.get("id") or m.get("name") or "") if isinstance(m, dict) else m)
        i = i[7:] if i.startswith("models/") else i
        if isinstance(m, dict):
            mods = m.get("supported_output_modalities") or m.get("output_modalities")
            if mods and "text" not in mods:
                continue
        if not i or ("only" in P and not re.search(P["only"], i)) or rank(i) is None:
            continue
        ids.append(i)
    ids.sort(key=lambda i: -(rank(i) or 0))
    _models[(provider, key)] = (time.time(), ids)
    return ids


def _models_bg(provider: str, key: str):
    """The model list, refreshed in the background once it is an hour old (a remark never waits for it)."""
    hit = _models.get((provider, key))
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    if not hit:
        try:
            return list_models(provider, key)
        except CallError:
            return []
    threading.Thread(target=lambda: _safe(list_models, provider, key, True), daemon=True).start()
    return hit[1]


def _safe(f, *a):
    try:
        return f(*a)
    except Exception:
        return None


# ---------------------------------------------------------------- the pool
_cool: Dict[tuple, Tuple[float, str]] = {}           # (provider, key[, model]) -> (until, why)
_lat: Dict[tuple, float] = {}                          # (provider, model) -> average seconds
LAST: dict = {}


def _cooling(k: tuple) -> Optional[Tuple[float, str]]:
    c = _cool.get(k)
    if c and c[0] > time.time():
        return c
    _cool.pop(k, None)
    return None


FAST_HOSTS = ("groq", "cerebras", "sambanova")


def chain(prefer: Optional[str] = None, fast: bool = False) -> List[Tuple[float, str, str, str]]:
    """Every (score, provider, key, model) that could answer now, best first: each key's three best models.
    fast: a remark that has to keep up with the game, so quick answers count for more than the very best model."""
    out = []
    for p, ks in keys().items():
        for key in ks:
            if _cooling((p, key)):
                continue
            for m in _models_bg(p, key)[:3]:
                if _cooling((p, key, m)):
                    continue
                s = float(rank(m) or 0)
                lat = _lat.get((p, m))
                if fast:
                    if re.search(_THINKS, m.lower()) and not re.search(r"flash", m.lower()):
                        s -= 12                                # thinks before it talks: seconds the game does not have
                    if p in FAST_HOSTS:
                        s += 5
                    if lat and lat > 2.5:
                        s -= min(30, (lat - 2.5) * 5)
                elif lat and lat > 6:
                    s -= min(12, (lat - 6) * 2)                # a model that keeps us waiting drops down the list
                if prefer and (prefer == m or prefer == p):
                    s += 50
                out.append((s, p, key, m))
    out.sort(key=lambda t: -t[0])
    return out


_THINKS = r"gpt-oss|qwen-?3|deepseek[-_.]?r|gemini-[\w.]*pro|gemini-2\.5|kimi[\w.-]*thinking|magistral|glm-?4\.[5-9]|nemotron"


def _call(provider: str, key: str, model: str, messages: List[dict], max_tokens: int, timeout: float, temperature: float = 0.8) -> str:
    ml = model.lower()
    # a model that thinks before it writes spends its output allowance on the thinking: give it room, and ask it to think briefly
    thinks = bool(re.search(_THINKS, ml))
    body = {"model": model, "messages": messages, "temperature": temperature, "top_p": 0.95, "max_tokens": max_tokens + (900 if thinks else 0)}
    if "gpt-oss" in ml:
        body["reasoning_effort"] = "low"
    if provider == "gemini" and re.search(r"gemini-[\w.]*pro", ml):
        body["reasoning_effort"] = "low"
    if re.search(r"gpt-5|(^|/)o[134]", ml):                    # these take max_completion_tokens and no temperature
        body.pop("temperature"); body.pop("top_p"); body.pop("max_tokens")
        body["max_completion_tokens"] = max_tokens + 600
        if "gpt-5" in ml:
            body["reasoning_effort"] = "minimal"
    if provider == "gemini" and re.search(r"2\.5-flash|[3-9][\w.]*-flash", ml):
        body["reasoning_effort"] = "none"
    if re.search(r"qwen-?3", ml) and provider in ("groq", "cerebras", "sambanova", "nvidia"):
        messages[0] = {**messages[0], "content": messages[0]["content"] + " /no_think"}
    t0, hdr = time.time(), None
    for attempt in range(3):
        try:
            with _req(provider, key, "/chat/completions", body, timeout=timeout) as r:
                hdr = r.headers
                j = json.loads(r.read().decode("utf-8"))
            break
        except Exception as e:
            err = _error(provider, e)
            if err.kind == "bad" and attempt < 2:              # an option this model does not take: leave it out and ask again
                if "reasoning_effort" in body:
                    body.pop("reasoning_effort"); continue
                if "temperature" in body:
                    body.pop("temperature", None); body.pop("top_p", None); continue
            usage.record("ai", provider, mask(key), model, False, error=str(err), headers=getattr(e, "headers", None), secs=time.time() - t0)
            raise err from None
    usage.record("ai", provider, mask(key), model, True, tokens=int(((j.get("usage") or {}).get("total_tokens")) or 0) if isinstance(j, dict) else 0,
                 headers=hdr, secs=time.time() - t0)
    ch = (j.get("choices") or [{}])[0]
    text = ((ch.get("message") or {}).get("content") or "")
    cut = ch.get("finish_reason") == "length"
    if isinstance(text, list):
        text = " ".join(str(x.get("text") or "") for x in text if isinstance(x, dict))
    text = re.sub(r"<think>.*?</think>", " ", str(text), flags=re.S).strip()
    if not text:
        raise CallError(f"{PROVIDERS[provider]['label']} sent back nothing" + (" (it ran out of room while thinking)" if cut else ""), "server", 20)
    return Answer(text, cut)


class Answer(str):
    """The text of an answer, and whether the model was cut off before it finished (finish_reason "length")."""
    def __new__(cls, text: str, cut: bool = False):
        o = super().__new__(cls, text)
        o.cut = cut
        return o


def complete(messages: List[dict], max_tokens: int = 200, budget: float = 14.0, prefer: Optional[str] = None, temperature: float = 0.8,
             fast: bool = False) -> dict:
    """The best answer available within `budget` seconds: {text, provider, label, model, secs, tried}."""
    t0 = time.time()
    tried, last = [], None
    for score, p, key, m in chain(prefer, fast)[:6]:
        left = budget - (time.time() - t0)
        if left < 2.5:
            break
        t1 = time.time()
        try:
            text = _call(p, key, m, [dict(x) for x in messages], max_tokens, min(left, 16.0), temperature)
        except CallError as e:
            last = e
            tried.append(f"{PROVIDERS[p]['label']} {m}: {e}")
            if e.kind == "auth":
                _cool[(p, key)] = (time.time() + 24 * 3600, str(e))
            elif e.kind == "model":
                _cool[(p, key, m)] = (time.time() + 24 * 3600, str(e))
            elif e.kind == "daily":
                _cool[(p, key, m)] = (time.time() + e.wait, str(e))
            else:
                _cool[(p, key, m)] = (time.time() + max(e.wait, 20), str(e))
            continue
        dt = time.time() - t1
        _lat[(p, m)] = dt if (p, m) not in _lat else 0.7 * _lat[(p, m)] + 0.3 * dt
        LAST.update({"provider": p, "label": PROVIDERS[p]["label"], "model": m, "secs": round(dt, 1), "at": time.time()})
        return {"text": str(text), "cut": getattr(text, "cut", False), "provider": p, "label": PROVIDERS[p]["label"], "model": m, "secs": round(time.time() - t0, 1), "tried": tried}
    if last:
        raise RuntimeError(str(last))
    raise RuntimeError("no online commentator is free right now" if keys() else "no online commentator key yet")


def available() -> bool:
    return bool(chain())


def status() -> dict:
    ks = keys()
    rows = {}
    now = time.time()
    for p, P in PROVIDERS.items():
        lst = []
        for i, key in enumerate(ks.get(p, [])):
            c = _cooling((p, key))
            hit = _models.get((p, key))
            ms = hit[1] if hit else []
            busy = [m for m in ms[:3] if _cooling((p, key, m))]
            lst.append({"i": i, "key": mask(key), "best": ms[0] if ms else None, "models": ms[:3],
                        "state": "refused" if c else ("resting" if ms and len(busy) >= min(3, len(ms)) else "ready"),
                        "why": (c[1] if c else (_cool.get((p, key, busy[0]), (0, ""))[1] if busy else "")),
                        "until": round(max([(_cool.get((p, key, m)) or (0,))[0] for m in busy] + [c[0] if c else 0]) - now) if (c or busy) else 0})
        rows[p] = {"label": P["label"], "get": P["get"], "note": P["note"], "keys": lst}
    order = [(PROVIDERS[p]["label"], m) for _, p, _, m in chain()[:4]]
    return {"providers": rows, "order": order, "last": dict(LAST)}

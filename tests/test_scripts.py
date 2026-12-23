"""The page's scripts and styles have no build step that looks them over. These tests find slips a browser accepts without a word."""
import glob
import os
import re

import pytest

STATIC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")


def _files(kind):
    out = glob.glob(os.path.join(STATIC, "**", "*." + kind), recursive=True)
    return sorted(os.path.relpath(f, STATIC).replace("\\", "/") for f in out if "lib" not in f.replace("\\", "/").split("/") and ".min." not in f)


def _read(name):
    with open(os.path.join(STATIC, name), encoding="utf-8") as f:
        return f.read()


@pytest.mark.parametrize("name", _files("js"))
def test_no_function_is_declared_twice(name):
    """Every file is one big function: of two functions with the same name inside it, the later one silently replaces the first."""
    seen, twice = {}, []
    for n, line in enumerate(_read(name).splitlines(), 1):
        m = re.match(r"^(?:  )?(?:async )?function\*? (\w+)\(", line)
        if m and seen.setdefault(m[1], n) != n:
            twice.append(f"{m[1]}, lines {seen[m[1]]} and {n}")
    assert not twice


def test_an_animation_keeps_what_the_style_moves():
    """Frames that set `transform` replace the element's own: one that is centred with translateX(-50%) would start beside its place."""
    css = {f: _read(f) for f in _files("css")}
    frames, bad = {}, []
    whole = r"@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}"
    for text in css.values():
        for m in re.finditer(whole, text):
            frames[m[1]] = m[2]
    for name, text in css.items():
        for m in re.finditer(r"([^{}]+)\{([^{}]*)\}", re.sub(whole, "", text)):
            rest = re.search(r"(?<![\w-])transform\s*:[^;]*translateX\(-50%\)", m[2])
            used = re.search(r"animation(?:-name)?\s*:\s*([^;]+)", m[2])
            for word in re.findall(r"[\w-]+", used[1]) if rest and used else []:
                if any("-50%" not in t for t in re.findall(r"(?<![\w-])transform\s*:\s*([^;}]+)", frames.get(word, ""))):
                    bad.append(f"{name}: {m[1].strip()[-60:]} with {word}")
    assert not bad

"""
scripts/make_sounds.py -- render Tabula's sounds (static/sounds/*.ogg). Nothing is recorded or copied: every sound
is synthesised here from a physical model, so it can be rebuilt and changed.

  python scripts/make_sounds.py            (needs numpy and ffmpeg with libvorbis)

1. THE BOARD. A move is a weighted wooden piece set down on a wooden board. The board rings in a dozen
   inharmonic modes (bending modes of a thick hardwood plate, 140 Hz to 4.5 kHz), each dying away at the speed
   wood damps it (a loss factor of 1 to 2 %), the lowest ones faster, as they leak into the table. How the piece meets the board
   decides which modes it wakes: the felt base makes a soft, slightly long contact (about half a millisecond),
   which filters out the top; wood on wood (a capture's clack) is a sharp contact that rings the piece's own
   high modes. A little contact noise, sometimes a tiny second knock as the piece settles, and a small room.
   Every sound has several takes (other spots on the board, other pieces, another touch), so moves don't
   repeat exactly; the app also varies pitch and level slightly.

2. THE PIANO. A concert grand (a felt piano is one switch away: piano_note(..., grand=False)). Each note is built from the string's partials, slightly stretched (string stiffness: the
   inharmonicity rises up the keyboard), two or three strings per note a cent or so apart (the slow beating
   that makes a piano sound alive), the two-stage decay of a real piano (a fast first drop, then a long
   aftersound), the hammer shaping the spectrum (harder = brighter), the hammer's striking point
   (about an eighth of the string) thinning some partials, and the soft knock of the action and felt.
   Notes every three semitones from A1 to C7 in three loudness layers (soft, middle, loud); the app fills the gaps by
   repitching (at most a semitone and a half).

3. THE HALL. A stereo impulse response for the music's reverb: early reflections, then a diffuse tail whose
   highs die faster than its lows (about 2 seconds in the bass, under 1 in the treble).
"""
from __future__ import annotations

import os
import subprocess
import sys
import wave

import numpy as np

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "static", "sounds")


def save(name: str, x: np.ndarray, quality: int = 5) -> str:
    """Write ogg (Vorbis) via ffmpeg; x is mono (n,) or stereo (n, 2), float in -1..1."""
    os.makedirs(OUT, exist_ok=True)
    x = np.clip(x, -1, 1)
    tmp = os.path.join(OUT, name + ".tmp.wav")
    ch = 1 if x.ndim == 1 else x.shape[1]
    with wave.open(tmp, "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32767).astype("<i2").tobytes())
    path = os.path.join(OUT, name + ".ogg")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-c:a", "libvorbis", "-q:a", str(quality), path], check=True)
    os.remove(tmp)
    return path


def fade_out(x, secs):
    n = min(len(x), int(secs * SR))
    if n > 0:
        w = np.cos(np.linspace(0, np.pi / 2, n)) ** 2
        x[-n:] *= w if x.ndim == 1 else w[:, None]
    return x


def fft_filter(x, gain_of_f):
    """Zero-phase filter by a gain curve over frequency."""
    n = len(x)
    N = 1 << int(np.ceil(np.log2(n * 2)))
    X = np.fft.rfft(x, N)
    f = np.fft.rfftfreq(N, 1 / SR)
    y = np.fft.irfft(X * gain_of_f(f), N)[:n]
    return y


def convolve(x, h):
    n = len(x) + len(h) - 1
    N = 1 << int(np.ceil(np.log2(n)))
    return np.fft.irfft(np.fft.rfft(x, N) * np.fft.rfft(h, N), N)[:n]


# ================================================================================================ rooms
def room_ir(rng, secs=0.32, t60=0.28, stereo=False):
    """A small room: a few early reflections and a short diffuse tail (for the board sounds)."""
    n = int(secs * SR)
    t = np.arange(n) / SR
    chans = []
    for c in range(2 if stereo else 1):
        h = np.zeros(n)
        for _ in range(7):
            d = rng.uniform(0.003, 0.028)
            h[int(d * SR)] += rng.uniform(0.15, 0.4) * rng.choice([-1, 1])
        tail = rng.standard_normal(n) * np.exp(-6.91 * t / t60) * 0.09
        tail[: int(0.004 * SR)] = 0
        h += fft_filter(tail, lambda f: 1 / np.sqrt(1 + (f / 5000) ** 2))
        chans.append(h)
    return np.stack(chans, 1) if stereo else chans[0]


def hall_ir(rng, secs=3.2, size=1.0, pre_s=0.022):
    """The music's hall: pre-delay, early reflections, then a tail whose highs die faster than its lows.
    size scales every decay (0.35: a room; 1: a concert hall; 2.6: a cathedral)."""
    n = int(secs * SR)
    t = np.arange(n) / SR
    bands = [(0, 250, 2.3 * size), (250, 1000, 2.0 * size), (1000, 3000, 1.5 * size), (3000, 7000, 0.95 * size), (7000, 22050, 0.5 * size)]
    out = np.zeros((n, 2))
    pre = int(pre_s * SR)
    for c in range(2):
        tail = np.zeros(n)
        noise = rng.standard_normal(n)
        N = 1 << int(np.ceil(np.log2(n)))
        X = np.fft.rfft(noise, N)
        f = np.fft.rfftfreq(N, 1 / SR)
        for lo, hi, t60 in bands:
            m = ((f >= lo) & (f < hi)).astype(float)
            band = np.fft.irfft(X * m, N)[:n]
            tail += band * np.exp(-6.91 * t / t60)
        env_in = np.clip(t / 0.08, 0, 1) ** 1.5           # diffusion builds up
        tail = tail * env_in
        tail = np.concatenate([np.zeros(pre), tail[:-pre]])
        er = np.zeros(n)
        for _ in range(14):
            d = rng.uniform(0.008, 0.075)
            er[int(d * SR)] += rng.uniform(0.2, 0.6) * (0.92 ** (d * 1000 / 5)) * rng.choice([-1, 1])
        er = fft_filter(er, lambda f: 1 / np.sqrt(1 + (f / 6000) ** 2))
        out[:, c] = tail / np.max(np.abs(tail)) * 0.5 + er * 0.35
    out /= np.max(np.abs(out))
    out = fade_out(out, 0.4)
    return out * 0.9


# ================================================================================================ the board
BOARD = [140, 228, 330, 468, 650, 880, 1180, 1550, 2050, 2700, 3500, 4500]
PIECE = [2350, 3420, 4700, 6150, 7800]
# the sets: (board modes, board loss factor, how fast the table drinks the lows, piece modes, piece loss factor,
# contact (x the felt's), table thump, file prefix)
MATERIALS = {
    # weighted wooden pieces on a wooden board (the default)
    "wood": dict(board=BOARD, eta=(0.012, 0.02), low_damp=420, piece=PIECE, peta=(0.006, 0.011), contact=1.0, thump=1.0, prefix=""),
    # weighted plastic pieces on a roll-up vinyl mat on a table: the club and tournament set, a soft dull thup
    "tourn": dict(board=[105, 170, 250, 360, 500, 690, 930, 1250], eta=(0.05, 0.09), low_damp=150,
                  piece=[1750, 2550, 3450, 4500], peta=(0.02, 0.035), contact=1.7, thump=1.6, prefix="t_"),
    # stone pieces on a marble board: a hard, ringing click
    "marble": dict(board=[420, 690, 980, 1350, 1800, 2400, 3150, 4100, 5300, 6800], eta=(0.0025, 0.005), low_damp=100,
                   piece=[3100, 4600, 6300, 8200], peta=(0.002, 0.004), contact=0.75, thump=0.4, prefix="s_"),
}
MAT = MATERIALS["wood"]


def modes(rng, base, jitter, eta, amp_sigma, shift=1.0, low_damp=0.0):
    fs = np.array(base) * shift * np.exp(rng.normal(0, jitter, len(base)))
    # low_damp: a board lying on a table loses its low modes into the table much faster
    taus = 1 / (np.pi * fs * rng.uniform(*eta, len(base)) * (1 + low_damp / fs))
    amps = np.exp(rng.normal(0, amp_sigma, len(base)))
    return fs, taus, amps


def knock(rng, secs=0.38, contact=0.5e-3, level=1.0, board_shift=1.0, piece=0.25, noise=0.04, low=0.35):
    """One piece meeting the board. contact: seconds of contact (felt is long and soft, wood on wood short)."""
    n = int(secs * SR)
    t = np.arange(n) / SR
    y = np.zeros(n)
    # the excitation: a raised-cosine pulse of the contact's length is a lowpass with corner ~ 1/(1.6 contact)
    contact = contact * MAT["contact"]
    exc = lambda f: 1 / np.sqrt(1 + (f * contact * 1.6) ** 4)
    fs, taus, amps = modes(rng, MAT["board"], 0.05, MAT["eta"], 0.45, board_shift, low_damp=MAT["low_damp"])
    amps = amps * (1 / (1 + (fs / 1800) ** 0.5))                     # a thick board: the lows carry
    for f, tau, a in zip(fs, taus, amps):
        y += a * exc(f) * np.sin(2 * np.pi * f * t + rng.uniform(0, 2 * np.pi)) * np.exp(-t / tau)
    pf, ptau, pa = modes(rng, MAT["piece"], 0.06, MAT["peta"], 0.35)
    for f, tau, a in zip(pf, ptau, pa):
        y += piece * a * exc(f) * np.sin(2 * np.pi * f * t + rng.uniform(0, 2 * np.pi)) * np.exp(-t / tau)
    # the table under the board: a soft low thump
    f_t = rng.uniform(70, 105)
    y += low * MAT["thump"] * np.sin(2 * np.pi * f_t * t) * np.exp(-t / rng.uniform(0.018, 0.03))
    # contact noise: a couple of milliseconds of hiss, filtered by the contact too
    m = int(0.004 * SR)
    nz = rng.standard_normal(m) * np.exp(-np.arange(m) / (0.0009 * SR))
    nz = fft_filter(nz, lambda f: exc(f) * (f > 600))
    y[:m] += noise * nz / (np.max(np.abs(nz)) + 1e-9) * 6
    # a soft attack (no digital click): the contact itself takes time
    a = max(4, int(contact * SR))
    y[:a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    y = fade_out(y, 0.05)
    return y / (np.max(np.abs(y)) + 1e-9) * level


def place(rng, firm=1.0):
    """A piece set down on its felt base, sometimes with a tiny second knock as it settles."""
    secs = 0.42
    y = knock(rng, secs, contact=rng.uniform(0.38e-3, 0.62e-3) / firm, level=firm, board_shift=rng.uniform(0.93, 1.07),
              piece=rng.uniform(0.12, 0.3), noise=rng.uniform(0.02, 0.05))
    if rng.random() < 0.45:
        d = int(rng.uniform(0.012, 0.03) * SR)
        y2 = knock(rng, secs, contact=rng.uniform(0.5e-3, 0.8e-3), level=rng.uniform(0.12, 0.28) * firm, board_shift=rng.uniform(0.95, 1.05), piece=0.1, noise=0.01, low=0.1)
        y[d:] += y2[: len(y) - d]
    return y


def mix_at(parts, secs):
    n = int(secs * SR)
    y = np.zeros(n)
    for start, x in parts:
        i = int(start * SR)
        m = min(len(x), n - i)
        if m > 0:
            y[i:i + m] += x[:m]
    return y


def finish(rng, y, peak_db, wet=0.12):
    h = room_ir(rng)
    y = y + wet * convolve(y, h)[: len(y)]
    y = fade_out(y, 0.04)
    return y / (np.max(np.abs(y)) + 1e-9) * 10 ** (peak_db / 20)


def board_sounds(rng, material="wood"):
    global MAT
    MAT = MATERIALS[material]
    made = {}
    S = lambda name, y, db: made.setdefault(name, save(MAT["prefix"] + name, finish(rng, y, db), 6))
    for i in range(8):                           # a plain move
        S(f"move{i}", mix_at([(0.0, place(rng))], 0.5), -4.5)
    for i in range(6):                           # a capture: wood clacks on wood, then the piece is set down firmly
        clack = knock(rng, 0.3, contact=rng.uniform(0.08e-3, 0.14e-3), level=rng.uniform(0.55, 0.75), board_shift=rng.uniform(0.95, 1.05),
                      piece=rng.uniform(0.9, 1.3), noise=0.08, low=0.15)
        gap = rng.uniform(0.055, 0.09)
        parts = [(0.0, clack), (gap, place(rng, firm=1.25))]
        if rng.random() < 0.5:                   # the taken piece set aside, softly
            parts.append((gap + rng.uniform(0.09, 0.16), knock(rng, 0.3, contact=0.7e-3, level=0.16, board_shift=1.12, piece=0.2, low=0.1)))
        S(f"capture{i}", mix_at(parts, 0.6), -2.5)
    for i in range(4):                           # castling: king, then rook
        gap = rng.uniform(0.11, 0.16)
        S(f"castle{i}", mix_at([(0.0, place(rng)), (gap, place(rng, firm=0.9))], 0.6), -4.5)
    for i in range(4):                           # check: a firm, bright setting down, and a small wooden tok
        n = int(0.4 * SR)
        t = np.arange(n) / SR
        f1 = rng.uniform(820, 900)
        tok = (np.sin(2 * np.pi * f1 * t) * np.exp(-t / 0.05) + 0.5 * np.sin(2 * np.pi * f1 * 2.76 * t) * np.exp(-t / 0.025))
        tok[:40] *= np.linspace(0, 1, 40)
        y = mix_at([(0.0, place(rng, firm=1.35)), (rng.uniform(0.06, 0.08), 0.22 * tok)], 0.55)
        S(f"check{i}", y, -3.5)
    for i in range(3):                           # a premove: a light touch
        S(f"premove{i}", mix_at([(0.0, knock(rng, 0.25, contact=0.3e-3, level=1, piece=0.5, low=0.05, noise=0.06))], 0.3), -15)
    for i in range(2):                           # illegal: a dull, muffled thud
        S(f"illegal{i}", mix_at([(0.0, knock(rng, 0.3, contact=1.8e-3, level=1, piece=0.0, low=0.9, noise=0.0))], 0.35), -9)
    for i in range(2):                           # low time: two small clock ticks
        tick = lambda: knock(rng, 0.12, contact=0.06e-3, level=1, board_shift=2.2, piece=1.2, low=0.0, noise=0.1)
        S(f"tick{i}", mix_at([(0.0, tick()), (0.17, 0.9 * tick())], 0.35), -12)
    return made


# ================================================================================================ the piano
def piano_note(midi: int, vel: float, rng, grand: bool = True) -> np.ndarray:
    f0 = 440 * 2 ** ((midi - 69) / 12)
    secs = float(np.clip(10 - (midi - 33) * 0.1, 3.5, 9.5))
    n = int(secs * SR)
    t = np.arange(n, dtype=np.float64) / SR
    B = 0.00006 * 2 ** ((midi - 33) / 13.5)              # string stiffness: partials stretch more up the keyboard
    strings = 1 if midi < 36 else 2 if midi < 50 else 3
    # unisons a fraction of a cent apart, struck together (in phase), not quite equally loud: a slow beating
    # that never cancels out
    detune = [0.0] if strings == 1 else [-0.3, 0.32] if strings == 2 else [-0.4, 0.05, 0.42]
    detune = [d * rng.uniform(0.7, 1.3) for d in detune]
    weight = [1.0] if strings == 1 else [0.58, 0.42] if strings == 2 else [0.45, 0.33, 0.22]
    # the hammer: softer playing is a longer, softer contact (a darker spectrum); the felt strip darkens more
    if grand:   # a concert grand: harder hammers (brighter the harder it is played), no felt strip
        contact = (0.35 + 1.0 * (1 - vel) ** 1.5) * 1e-3 * (1 + 0.8 * np.clip((60 - midi) / 30, 0, 1))
        felt_fc = 5000 + 9000 * vel ** 2
    else:       # the felt piano
        contact = (0.9 + 1.5 * (1 - vel)) * 1e-3 * (1 + 0.8 * np.clip((60 - midi) / 30, 0, 1))
        felt_fc = 1500 + 2600 * vel + 12 * max(0, midi - 60)
    x0 = 1 / rng.uniform(7.6, 8.8)                        # where the hammer strikes the string
    T1 = (44 if grand else 34) * 2 ** (-(midi - 33) / 20)  # the fundamental's aftersound (T60, seconds)
    y = np.zeros(n)
    fmax = min(12000 if grand else 9500, SR * 0.45)
    k = 1
    while True:
        fk = k * f0 * np.sqrt(1 + B * k * k)
        if fk > fmax or k > 48:
            break
        a = (k ** -0.55) * abs(np.sin(np.pi * k * x0)) * (1 / np.sqrt(1 + (fk * contact * 1.3) ** 4)) / np.sqrt(1 + (fk / felt_fc) ** 4)
        if a < 1e-4:
            k += 1
            continue
        t60 = max(0.12, T1 * (f0 / fk) ** 0.7)
        slow = t60 / 6.91
        fast = slow / rng.uniform(2.8, 4.0)
        env = 0.5 * np.exp(-t / fast) + 0.5 * np.exp(-t / slow)        # a piano's two-stage decay
        part = np.zeros(n)
        ph = rng.uniform(0, 2 * np.pi)
        for d, wgt in zip(detune, weight):
            f = fk * 2 ** (d / 1200)
            part += wgt * np.sin(2 * np.pi * f * t + ph)
        y += a * env * part
        k += 1
    # the attack: the hammer's contact, a couple of milliseconds
    att = int((0.0018 + 0.002 * (1 - vel)) * SR)
    y[:att] *= np.sin(np.linspace(0, np.pi / 2, att)) ** 2
    # the action and the felt: a soft knock under the note
    m = int(0.09 * SR)
    tt = np.arange(m) / SR
    thock = (np.sin(2 * np.pi * rng.uniform(95, 130) * tt) * np.exp(-tt / 0.03) * 0.6
             + np.sin(2 * np.pi * rng.uniform(210, 260) * tt) * np.exp(-tt / 0.018) * 0.4)
    nz = fft_filter(rng.standard_normal(m) * np.exp(-tt / 0.008), lambda f: 1 / np.sqrt(1 + (f / 1400) ** 2))
    thock = thock + nz * 0.35
    thock[:30] *= np.linspace(0, 1, 30)
    peak = np.max(np.abs(y[: int(0.3 * SR)])) + 1e-9
    y[:m] += thock * peak * ((0.025 + 0.035 * vel) if grand else (0.05 + 0.06 * vel))
    # the soundboard: a little warmth low, a little less honk
    y = fft_filter(y, lambda f: (1 + 0.35 * np.exp(-((np.log2((f + 1) / 220)) ** 2) / 0.5)) * (1 - 0.15 * np.exp(-((np.log2((f + 1) / 1100)) ** 2) / 0.6)))
    y = fade_out(y, 0.6)
    # level: softer layer quieter; a gentle loudness balance across the keyboard
    rms = np.sqrt(np.mean(y[: int(0.4 * SR)] ** 2)) + 1e-9
    target = (0.05 if vel < 0.4 else 0.1 if vel < 0.7 else 0.2) * (1 + 0.25 * np.clip((60 - midi) / 30, -1, 1))
    return (y / rms * target).astype(np.float64)


PIANO_NOTES = list(range(33, 97, 3))          # A1, C2, E♭2 ... C7


# ================================================================================================ other instruments
def env_t(midi, secs_lo, secs_hi):
    n = int(float(np.clip(secs_lo - (midi - 33) * (secs_lo - secs_hi) / 63, secs_hi, secs_lo)) * SR)
    return n, np.arange(n) / SR


def level(y, target):
    rms = np.sqrt(np.mean(y[: int(0.4 * SR)] ** 2)) + 1e-9
    return y / rms * target


def ep_note(midi, vel, rng):
    """An electric piano (a tine struck by a hammer, under a pickup): frequency modulation whose brightness
    dies away fast, a bell-like tine transient, a soft bark when played hard."""
    f0 = 440 * 2 ** ((midi - 69) / 12)
    n, t = env_t(midi, 7.0, 2.5)
    T60 = float(np.clip(7.5 * 2 ** (-(midi - 45) / 24), 1.5, 9))
    amp = np.exp(-6.91 * t / T60) * (0.65 + 0.35 * np.exp(-t / 0.4))
    index = (0.6 + 2.6 * vel ** 1.6) * np.exp(-t / 0.35) + 0.12
    y = np.sin(2 * np.pi * f0 * t + index * np.sin(2 * np.pi * f0 * t)) * amp
    y += 0.12 * vel * np.sin(2 * np.pi * f0 * 7.1 * t) * np.exp(-t / 0.03)            # the tine's ping
    y += 0.25 * vel ** 2 * np.sin(2 * np.pi * 2 * f0 * t) * np.exp(-t / 0.6)            # the bark
    a = int(0.002 * SR); y[:a] *= np.linspace(0, 1, a)
    y = fade_out(y, 0.5)
    return level(y, 0.06 if vel < 0.5 else 0.12)


def box_note(midi, rng):
    """A music box: a steel comb's tooth, plucked by a pin: the tooth's bending modes (about 1 : 5.9 : 16.5), the
    higher ones gone in a moment, and the little click of the pin."""
    f0 = 440 * 2 ** ((midi - 69) / 12)
    n, t = env_t(midi, 4.0, 1.6)
    T60 = float(np.clip(3.2 * 2 ** (-(midi - 72) / 30), 1.0, 5))
    y = np.zeros(n)
    for ratio, a, t60 in ((1.0, 1.0, T60), (5.93, 0.35, 0.45), (16.5, 0.12, 0.12)):
        if f0 * ratio < 15000:
            y += a * np.sin(2 * np.pi * f0 * ratio * t + rng.uniform(0, 6.28)) * np.exp(-6.91 * t / t60)
    m = int(0.003 * SR)
    y[:m] += fft_filter(rng.standard_normal(m) * np.exp(-np.arange(m) / (0.0006 * SR)), lambda f: (f > 2500) * 1.0) * 0.25
    a = int(0.0008 * SR); y[:a] *= np.linspace(0, 1, a)
    y = fade_out(y, 0.4)
    return level(y, 0.09)


def harp_note(midi, rng):
    """A concert harp: a gut string plucked near its end (all the partials, the higher ones dying sooner), the
    soundboard's warmth and a breath of the finger."""
    f0 = 440 * 2 ** ((midi - 69) / 12)
    n, t = env_t(midi, 8.0, 2.0)
    T1 = float(np.clip(8 * 2 ** (-(midi - 40) / 20), 1.2, 9))
    p = rng.uniform(0.15, 0.22)
    y = np.zeros(n)
    k = 1
    while k * f0 < 9000 and k <= 30:
        a = abs(np.sin(k * np.pi * p)) / k ** 1.25
        y += a * np.sin(2 * np.pi * k * f0 * t + rng.uniform(0, 6.28)) * np.exp(-6.91 * t / (T1 / (1 + 0.45 * (k - 1))))
        k += 1
    m = int(0.01 * SR)
    y[:m] += fft_filter(rng.standard_normal(m) * np.exp(-np.arange(m) / (0.002 * SR)), lambda f: 1 / np.sqrt(1 + (f / 2500) ** 2)) * 0.06
    y = fft_filter(y, lambda f: 1 + 0.3 * np.exp(-((np.log2((f + 1) / 300)) ** 2) / 0.6))
    a = int(0.0015 * SR); y[:a] *= np.linspace(0, 1, a)
    y = fade_out(y, 0.5)
    return level(y, 0.1)


def instruments(rng):
    """The other instruments for the Mood music, every three semitones like the piano."""
    for m in PIANO_NOTES:
        for lay, v in (("p", 0.3), ("f", 0.8)):
            save(f"felt_{m}_{lay}", np.clip(piano_note(m, v, rng, grand=False) * 1.5, -0.95, 0.95), 4)
            save(f"ep_{m}_{lay}", np.clip(ep_note(m, v, rng) * 2.5, -0.95, 0.95), 4)
        save(f"box_{m}_m", np.clip(box_note(m, rng) * 2.5, -0.95, 0.95), 4)
        save(f"harp_{m}_m", np.clip(harp_note(m, rng) * 2.5, -0.95, 0.95), 4)
        print(f"  instruments {m}", flush=True)
LAYERS = {"p": 0.3, "m": 0.58, "f": 0.9}       # a concert grand, soft, middle and loud


def piano(rng):
    peak = 0
    notes = {}
    for m in PIANO_NOTES:
        for lay, v in LAYERS.items():
            notes[(m, lay)] = piano_note(m, v, rng)
            peak = max(peak, np.max(np.abs(notes[(m, lay)])))
    scale = 0.89 / peak                      # one scale for all, so the layers keep their balance
    for (m, lay), y in notes.items():
        save(f"piano_{m}_{lay}", y * scale, 4)
        print(f"  piano {m} {lay}", flush=True)


def main():
    rng = np.random.default_rng(20261212)
    what = set(sys.argv[1:]) or {"board", "piano", "hall", "sets", "rooms", "instruments"}
    if "board" in what:
        board_sounds(rng)
        print("board sounds done", flush=True)
    if "sets" in what:
        for mat in ("tourn", "marble"):
            board_sounds(np.random.default_rng({"tourn": 21, "marble": 22}[mat]), mat)
        print("tournament and marble sets done", flush=True)
    if "hall" in what:
        save("hall", hall_ir(rng), 4)
        print("hall done", flush=True)
    if "rooms" in what:
        save("room", hall_ir(np.random.default_rng(11), secs=1.4, size=0.32, pre_s=0.006), 4)
        save("cathedral", hall_ir(np.random.default_rng(12), secs=8.0, size=2.7, pre_s=0.05), 4)
        print("rooms done", flush=True)
    if "instruments" in what:
        instruments(np.random.default_rng(13))
        print("instruments done", flush=True)
    if "piano" in what:
        piano(rng)
        print("piano done", flush=True)


if __name__ == "__main__":
    main()

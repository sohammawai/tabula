"""
scripts/chopin_pieces.py -- turn MIDI files of Chopin's pieces into the note files the Mood music plays
(static/music/<id>.json), and write the list of pieces (static/music/pieces.json).

  python scripts/chopin_pieces.py <folder with the .mid files>

The MIDI files are only read as data (notes, the sustain pedal, tempo and time signature); nothing in them is run.
Which file is which piece, and the mood each piece is played in, is the table PIECES below: a file is matched by
the start of its name (e.g. "chopin_nocturne_op9_n2.mid" or "nocturne_9_2.mid" both match "nocturne_9_2" through
its aliases). Pieces whose file isn't in the folder are skipped.

Each note file: {"id", "len" (seconds), "bars" (bar-line times), "notes": [[start, length, midi, velocity], ...],
"vmed", "vspread" (the score's typical velocity and its spread), "pedal" (whether the score marks the pedal)},
times in seconds at the score's tempo, with the sustain pedal already applied (a note held by the pedal lasts
until the pedal comes up; a score without pedal marks is pedalled with the bass, as a pianist would), velocities
1-127.
"""
from __future__ import annotations

import json
import os
import sys

import mido

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "static", "music")

# id, title, mood (calm / tense / danger), aliases (file name starts), source and licence
PIECES = [
    ("nocturne_9_2", "Nocturne in E♭ major, Op. 9 No. 2", "calm", ["chopin_nocturne_op9_n2"], "Mutopia Project", "CC BY-SA 4.0"),
    ("raindrop", "Prelude in D♭ major, Op. 28 No. 15 (Raindrop)", "calm", ["chopin_prelude_op28_no15", "chop-28-15"], "Mutopia Project", "CC0"),
    ("prelude_7", "Prelude in A major, Op. 28 No. 7", "calm", ["chopin_prelude_op28_no7", "chop-28-7"], "Mutopia Project", "CC0"),
    ("nocturne_27_2", "Nocturne in D♭ major, Op. 27 No. 2", "calm", ["chopin-nocturne-8"], "Mutopia Project", "CC BY-SA 4.0"),
    ("aeolian_harp", "Étude in A♭ major, Op. 25 No. 1 (Aeolian Harp)", "calm", ["chopin-op-25-01"], "Mutopia Project", "CC0"),
    ("waltz_69_2", "Waltz in B minor, Op. 69 No. 2", "calm", ["w10-h-moll-cfi"], "Mutopia Project", "CC0"),
    ("prelude_4", "Prelude in E minor, Op. 28 No. 4", "tense", ["chop-28-4"], "Mutopia Project", "CC0"),
    ("prelude_20", "Prelude in C minor, Op. 28 No. 20", "tense", ["chop-28-20"], "Mutopia Project", "Public domain"),
    ("prelude_6", "Prelude in B minor, Op. 28 No. 6", "tense", ["chopin_prelude_op28_no6", "chop-28-6"], "Mutopia Project", "CC0"),
    ("nocturne_72_1", "Nocturne in E minor, Op. 72 No. 1", "tense", ["nocturne_in_e_minor"], "Mutopia Project", "CC BY-SA 4.0"),
    ("nocturne_9_1", "Nocturne in B♭ minor, Op. 9 No. 1", "tense", ["nocturne_in_b-flat_minor"], "Mutopia Project", "CC BY-SA 2.5"),
    ("revolutionary", "Étude in C minor, Op. 10 No. 12 (Revolutionary)", "danger", ["op-10-12-wfi"], "Mutopia Project", "CC0"),
    ("prelude_24", "Prelude in D minor, Op. 28 No. 24", "danger", ["chop-28-24"], "Mutopia Project", "CC BY-SA 4.0"),
    ("fantaisie_impromptu", "Fantaisie-Impromptu in C♯ minor, Op. 66", "danger", ["chopin_fantaisie-impromptu"], "Mutopia Project", "CC0"),
    ("prelude_16", "Prelude in B♭ minor, Op. 28 No. 16", "danger", ["chop-28-16"], "Mutopia Project", "CC BY-SA 4.0"),
    ("prelude_22", "Prelude in G minor, Op. 28 No. 22", "danger", ["chop-28-22"], "Mutopia Project", "CC BY-SA 4.0"),
]

# who typeset each Mutopia edition, its source and Mutopia number (credited in the panel and static/music/CREDITS.md)
TYPESET = {
    "nocturne_9_2": ("Renato Biolcati Rinaldi", "G. Schirmer, New York, 1881", 1590),
    "raindrop": ("Magnus Lewis-Smith", "Edition Peters", 471),
    "prelude_7": ("Magnus Lewis-Smith", "Edition Peters", 470),
    "nocturne_27_2": ("Keith OHara", "Debussy, 1915", 486),
    "aeolian_harp": ("Roland Goretzki", "Peters, Herrmann Scholtz, 1900", 489),
    "waltz_69_2": ("Roland Goretzki", "Peters, Herrmann Scholtz, 1900", 511),
    "prelude_4": ("Magnus Lewis-Smith", "Peters, 1879", 468),
    "prelude_20": ("Magnus Lewis-Smith", "Edition Peters", 472),
    "prelude_6": ("Magnus Lewis-Smith", "Edition Peters", 469),
    "nocturne_72_1": ("Benjamin D. Esham", "Schirmer, 1915", 509),
    "nocturne_9_1": ("Benjamin D. Esham", "Schirmer, 1915", 582),
    "revolutionary": ("Roland Goretzki", "Peters, Herrmann Scholtz, 1900", 743),
    "prelude_24": ("Knute Snortum", "Chopin's First Editions Online", 2221),
    "fantaisie_impromptu": ("Guy D. Lederfein", "Herrmann Scholtz", 1693),
    "prelude_16": ("Knute Snortum", "Chopin's First Editions Online", 2176),
    "prelude_22": ("Knute Snortum", "Chopin's First Editions Online", 2214),
}


def read(path: str):
    """Notes (with the pedal applied), bar lines and length of a MIDI file, in seconds."""
    mid = mido.MidiFile(path)
    tpb = mid.ticks_per_beat
    # one timeline of every event, in ticks
    events = []
    for tr in mid.tracks:
        t = 0
        for msg in tr:
            t += msg.time
            events.append((t, msg))
    events.sort(key=lambda e: e[0])
    tempo, last_tick, secs = 500000, 0, 0.0
    num, den, bar_tick, bars = 4, 4, 0, []
    tick_secs = []
    on = {}                      # (channel, note) -> (start, velocity)
    raw = []                     # [start, end, midi, vel]
    pedal_down = {}              # channel -> time
    pedals = []                  # [down, up]
    for tick, msg in events:
        secs += (tick - last_tick) * tempo / 1e6 / tpb
        last_tick = tick
        if msg.type == "set_tempo":
            tempo = msg.tempo
        elif msg.type == "time_signature":
            num, den = msg.numerator, msg.denominator
        elif msg.type == "note_on" and msg.velocity > 0:
            on[(msg.channel, msg.note)] = (secs, msg.velocity)
        elif msg.type in ("note_off", "note_on"):
            k = (msg.channel, msg.note)
            if k in on:
                s0, v = on.pop(k)
                raw.append([s0, secs, msg.note, v])
        elif msg.type == "control_change" and msg.control == 64:
            if msg.value >= 64 and msg.channel not in pedal_down:
                pedal_down[msg.channel] = secs
            elif msg.value < 64 and msg.channel in pedal_down:
                pedals.append([pedal_down.pop(msg.channel), secs])
        tick_secs.append((tick, secs, tempo, num, den))
    end = secs
    for ch, d in pedal_down.items():
        pedals.append([d, end])
    # bar lines: walk the ticks bar by bar with the time signature in force
    if tick_secs:
        ticks_per_bar = lambda n, d: tpb * 4 * n / d
        i, t_bar, n_, d_, tempo_ = 0, 0, 4, 4, 500000
        sec_at = {}
        # a sorted list of (tick, secs, tempo, num, den) to interpolate seconds at any tick
        last_tick_total = events[-1][0]
        k = 0
        cur_tick, cur_sec, cur_tempo = 0, 0.0, 500000
        while t_bar <= last_tick_total:
            while k < len(tick_secs) and tick_secs[k][0] <= t_bar:
                cur_tick, cur_sec, cur_tempo, n_, d_ = tick_secs[k]
                k += 1
            bars.append(round(cur_sec + (t_bar - cur_tick) * cur_tempo / 1e6 / tpb, 3))
            t_bar += ticks_per_bar(n_, d_)
    # the pedal: a note whose key is let go while the pedal is down sounds until the pedal comes up
    pedals.sort()
    notes = []
    raw.sort()
    # a score without pedal marks (pianists pedal anyway): change the pedal with the bass, so a note rings on until
    # the next bass note, as long as that is soon
    bass_on = sorted({round(s0, 3) for s0, s1, m, v in raw if m < 52})
    import bisect
    for s0, s1, m, v in raw:
        e = s1
        if pedals:
            for d, u in pedals:
                if d <= s1 < u:
                    e = max(e, u)
                    break
        elif bass_on:
            i = bisect.bisect_right(bass_on, s0 + 0.05)
            if i < len(bass_on):
                e = max(e, min(bass_on[i], s0 + 3.0))
        notes.append([round(s0, 3), round(max(0.04, e - s0), 3), m, v])
    notes.sort()
    vs = sorted(n[3] for n in notes)
    vmed = vs[len(vs) // 2] if vs else 64
    vspread = max(6, (vs[int(len(vs) * 0.85)] - vs[int(len(vs) * 0.15)]) / 2) if vs else 12
    return {"len": round(end, 2), "bars": bars, "notes": notes, "vmed": vmed, "vspread": vspread, "pedal": bool(pedals)}


def main(folder: str):
    os.makedirs(OUT, exist_ok=True)
    files = [f for f in os.listdir(folder) if f.lower().endswith((".mid", ".midi"))]
    listing = []
    for pid, title, mood, aliases, src, lic in PIECES:
        names = [pid] + aliases
        hit = next((f for f in sorted(files) if any(f.lower().startswith(a.lower()) for a in names)), None)
        if not hit:
            print(f"  (no file for {pid})")
            continue
        data = read(os.path.join(folder, hit))
        if not data["notes"]:
            print(f"  (no notes in {hit})")
            continue
        data["id"] = pid
        with open(os.path.join(OUT, pid + ".json"), "w", encoding="utf-8") as fh:
            json.dump(data, fh, separators=(",", ":"))
        who, ed, num = TYPESET.get(pid, ("", "", 0))
        listing.append({"id": pid, "title": title, "mood": mood, "len": data["len"], "notes": len(data["notes"]),
                        "source": f"{src}, typeset by {who}" if who else src, "edition": ed, "mutopia": num, "licence": lic})
        print(f"  {pid}: {len(data['notes'])} notes, {data['len']:.0f} s, {len(data['bars'])} bars")
    with open(os.path.join(OUT, "CREDITS.md"), "w", encoding="utf-8") as fh:
        fh.write("# Chopin's pieces in the Mood music\n\nMusic by Frédéric Chopin (1810-1849), in the public domain. The note files here were\n"
                 "made (scripts/chopin_pieces.py) from MIDI files compiled with LilyPond from these Mutopia Project editions\n"
                 "(https://www.mutopiaproject.org). pieces.json and the table below give each piece's licence; the CC BY-SA ones are\n"
                 "shared under the same licence.\n\n| Piece | Edition | Typeset by | Mutopia no. | Licence |\n|---|---|---|---|---|\n")
        for x in listing:
            who = TYPESET.get(x["id"], ("", "", 0))[0]
            fh.write(f"| {x['title']} | {x['edition']} | {who} | {x['mutopia']} | {x['licence']} |\n")
    with open(os.path.join(OUT, "pieces.json"), "w", encoding="utf-8") as fh:
        json.dump({"composer": "Frédéric Chopin (1810-1849)", "pieces": listing}, fh, ensure_ascii=False, indent=1)
    print(f"{len(listing)} pieces")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")

# Tabula: an AlphaZero-style chess engine

Tabula is a neural network plus Monte-Carlo tree search that plays chess. It is the
seven `chess_rl` phases merged into one project, and taken from "correct pipeline"
to "plays real chess":

```
 Stockfish labels positions ──► network learns them ──► search plays with the network
        (warm start)               (distillation)             (MCTS, UCI engine)
                                         │
                                         ▼
                  AlphaZero self-play RL, gated: a new network only replaces
                  the old one if it beats it
                                         │
                                         ▼
                  rated games vs Stockfish's Elo-limited mode ──► an honest rating
```

<!-- RESULTS -->
## Results

**Stage 1: overnight cloud run (2 CPU cores)**

| | |
|---|---|
| Training data | 528,881 Stockfish-labelled positions (≈4,800 games) |
| Network | SE-ResNet 6×64, 780k parameters, 1.8 h of training |
| Held-out policy | picks Stockfish's exact top move 30.7% of the time (soft targets, often several near-equal moves) |
| **Rating** | **1884** (95% interval 1782–1988) on Stockfish's UCI_Elo scale, 60+0.6 |
| Games | 45 vs Stockfish 1700 / 1850 / 1900: +23 =3 −19, no time losses or illegal moves |
| Search during the games | 1 CPU thread, ≈600 positions/s |

Every game is in `results/` (PGN with evals and move times).

**Stage 2 (target 2200+)**: `run_all.bat` on a 14-core laptop. That means about ten times more
data, a network size chosen automatically from measured training speed, and several times
more search per move.
<!-- /RESULTS -->

## Quick start (Windows)

1. Install **Python 3.11 or 3.12** from python.org. Tick "Add python.exe to PATH".
2. Double-click **`setup.bat`**. It creates `.venv`, installs PyTorch, ONNX Runtime and
   python-chess, and downloads Stockfish. If your Intel Arc / NVIDIA graphics pass a
   quick test, the GPU build of PyTorch is used for training.
3. Double-click **`run_all.bat`**, or run `python tabula.py all --hours 12`.
   Leave the laptop plugged in. The script keeps Windows awake while it runs, but closing
   the lid can still put it to sleep. Stopping and re-running is always safe, because
   every stage resumes.
4. Play:
   * **`serve.bat`** opens the web app (play against it, watch it play itself, charts).
   * **`tabula_uci.bat`** is a normal UCI engine for Arena, CuteChess, BanksiaGUI, Nibbler
     or a Lichess bot.
   * Or play in the terminal: `python tabula.py play --color white`.

Linux and macOS work the same way: `python3 -m venv .venv && . .venv/bin/activate && python tabula.py setup`.

## The web app

`serve.bat` opens the app. Besides playing, analysing and reviewing games, the **Menu** (M) has:

| | |
|---|---|
| Brilliant moves | Every brilliant move played in the app is collected and becomes a puzzle: find the sacrifice. Solved ones can be saved as a picture. Starts with 17 moves found in test games and re-checked by Stockfish. |
| Tournament | A round-robin between the bots you pick, live on the board, with standings, a crosstable and an arena leaderboard. |
| Bot ladder | Beat each bot to open the next. Estimates your rating from results against the Elo-limited Stockfish bots. |
| Progress | Accuracy over time, results by opponent, colour and opening, and the phase of the game where you lose most. |
| Opening trainer | 53 main lines. The trainer plays one side, you find the other; missed moves come back until you know them. |
| Board editor | Set up any legal position to analyse or play, or start an odds game with a piece removed. |

**Settings** (the gear, or `,`) has every option in one place, with search, a live preview board,
a Reset button per section, presets (built-in and your own) and an export / import file:

| Section | What you can change |
|---|---|
| Board | 28 boards, plain and textured (wood, marble, stone, linen, metal, glass, neon, 8-bit) or your own two colours; coordinates inside, outside, on every square or off; corners; frame |
| Pieces | 15 sets drawn for Tabula (Classic, Wood, Maple, Marble, Royal, Sculpted, Glass, Neon, Flat, Pixel, Letters, …) or your own uploaded pictures; size, shadow, animation speed, effects, blindfold |
| Highlights & arrows | every highlight colour, legal-move markers, each arrow colour and thickness, how many engine arrows |
| Page | theme, accent colour, background (or your own picture), font, text size, compact mode |
| Sound | volume, four sound packs, each sound on or off, low-time warning |
| Moving pieces | drag, click or both; promotion; premove limit; threat mode; confirmations |
| Games | increment or delay clocks; take-backs and hints allowed, limited or off; random book openings; what happens after a game |
| Analysis & review | eval as pawns or win %, engine lines, review depth, the thresholds for every move class and the Brilliant rule |
| Layout | panel width and side, toolbar, which panels show, the order of the Game tab |
| Shortcuts | remap every key |

**Your bots** (Menu) makes opponents: Stockfish at any Elo or Tabula's network, a sacrificial or defensive
style, thinking time, an opening book, a personality, chattiness and a draw policy. **Watch** has time
odds: give either bot ¼× to 8× its thinking time.

### Signature bots and the Novelty hunter

**Tabby, the cat** (`engine/cat.py`) wears a club player's disguise. Her moves come from Maia's network for
the rating you set (1500 by default), and full-strength Stockfish checks every one. When the game is level she
plays the most human of the moves as good as the best. Once she is clearly ahead (72% winning chances by default)
she plays with you: human moves that each cost at most a few points, never below the margin and never far below
the best lead she has had in the game. If the lead slips, she plays Stockfish's moves until it is back. She takes
forced mates at once. Her sheet (Menu → Tabby, or **Customise** in the bot picker) sets her name, her disguise,
the margin, the risk per move, trading down and her voice, which is sweet, then sinister. In 32-game matches
at 0.1 s a move (`scripts/cat_match.py`), she scored 47% against plain Stockfish (plain Stockfish in her seat:
48%) with 24% of her moves her own. Against a human-like 1500 (Maia, sampled) she won 16 out of 16.

**Nemesis** (`engine/nemesis.py`) is built from your games. Stockfish studies each of your moves in the games
you finish against the bots: what it cost and what kind of position it was played in. **Menu → Nemesis** shows
the file it keeps on you:
- your accuracy;
- where you lose points, compared with what you lose in positions just as good or bad for you (only moves
  while the game was still open count);
- your openings, your kinds of mistakes and your costliest positions.

Nemesis plays at full strength, steering only between moves Stockfish rates equal and checking each with a
search of its own. Or it plays like a human of a rating (a step above you by default), and then it only
re-weighs moves that are about equally good, so it keeps a real player's mistakes. Either way it steers every
game toward your weak spots: back into positions you once got wrong, into your worst opening, and toward the
kinds of positions where you lose points. Strength, ruthlessness, targets and its remarks are all in its plan.
It was tested on a simulated player with a planted weakness: a human-like 1500 that plays like an 1100 once
the queens are off. After studying 64 of its games, the file put "queens off the board" at the top (×1.93), with
endgames next. Nemesis then played at the player's own strength over 80 games. It steered 33% of the player's
moves into queenless positions (25% without targeting), at a cost of 0.1 points per steered move, and scored
70%, against 64.5% over 100 games for the same bot without targeting. That difference is within the noise at
this sample size.

**Novelty hunter** (Menu, `engine/novelty.py`) looks through every position of the 53 opening lines for sound
moves almost nobody plays. A move counts when it:
- is within 2 points of the best move by Stockfish, confirmed by a longer search;
- is played by at most 3% of players at any rating, according to Maia;
- doesn't just transpose back into theory;
- scores better than the book move against real players.

"Scores better" means what you can expect to score with it against a player of the rating you set, from Maia's
odds for every reply and Stockfish's verdict on each. Each find also names their likeliest slip. You can
practise a find in the opening trainer, open it on the board, or star it. A quick hunt over everything takes a
few minutes; `nightly.bat` runs a deep one overnight, together with a deeper Nemesis study.

**Why this move?** (Y) explains the move on the board in a sentence: what it wins, stops or sets up,
read from Stockfish's lines (`engine/explain.py`), next to what Tabula's network preferred before any
search. After a game review, **the coach** writes a note for each key moment the same way.

The features live in `static/features/*.js`, on a small API that `static/app.js` exports as `window.Tabula`.

## Commands

| command | what it does |
|---|---|
| `python tabula.py setup` | dependencies + Stockfish download, GPU detection |
| `python tabula.py all --hours H` | datagen → train → rate, sized to the time budget and this machine |
| `python tabula.py datagen --hours H` | Stockfish labels positions into `data/sl/` (all cores) |
| `python tabula.py train` | trains the network on the data; resumable; writes `models/warmstart/` |
| `python tabula.py rate` | rated matches vs Stockfish UCI_Elo levels, then the maximum-likelihood rating |
| `python tabula.py refine --hours H` | Tabula plays, Stockfish labels the positions it reaches, fine-tune, gate (DAgger-style) |
| `python tabula.py rl --hours H` | AlphaZero self-play fine-tuning with gating (`--from-scratch` = tabula rasa) |
| `python tabula.py uci` / `play` / `serve` | engine for GUIs / terminal game / web app |
| `python tabula.py bench` | speed of this machine (inference, search, training per network size, Stockfish) |
| `python tabula.py status` | how much data, which model, latest rating |
| `python tabula.py test` | every test suite (the original phase 1–7 suites plus the new ones) |
| `python scripts/nemesis.py study [--deep]` | Nemesis studies the games it hasn't seen (`--deep`: all of them again, 4× deeper) |
| `python scripts/nemesis.py profile` | print Nemesis's file on you |
| `python scripts/novelty.py --depth night` | the Novelty hunter, unattended (`--families`, `--side`, `--sound`, `--rare`, `--gain`) |
| `python scripts/cat_match.py --opp sf` | Tabby's strength and behaviour matches (`--opp maia1500`, `--plain` for the control) |
| `nightly.bat` | a deep Nemesis study, then a deep novelty hunt; leave it running overnight |

## How it works

**Network** (`engine/model.py`). The input is 18 planes (pieces, castling, en passant, the
50-move counter), always from the side to move's point of view. The output is a policy over
4672 moves (8×8×73) and a value. The warm-start presets (`se6x64`, `se8x96`, `se10x128`) use
squeeze-excitation residual blocks, a 3×3 policy head, and a **win/draw/loss** value head.
The original `small`/`medium` networks are kept unchanged for the pure-RL tests.

**Warm start** (`engine/datagen.py`, `engine/distill.py`). Stockfish plays varied games:
book openings, sampled moves, occasional deliberate blunders so the network learns to punish
mistakes, and some games played out to mate. It scores every position with MultiPV.
* The **policy target** is Stockfish's top moves, softened by how much worse each one is.
* The **value target** is Stockfish's own win/draw/loss estimate.

Only a random half of each game's positions get the full labelling search; the other moves
come from a cheap single-line search. For the same compute that roughly doubles the number of
distinct games, which is what the value head needs to generalise. That is far richer than "the move that was played" and "who won". The data format packs a
position into about 140 bytes, so millions of positions fit in RAM. During training, positions
where neither side can castle are mirrored a↔h at random, with their move targets mirrored to
match. Chess is left-right symmetric once castling is gone, so this is free extra data. It is
verified move-for-move against python-chess's own board flip.

**Search** (`engine/search.py`). PUCT MCTS with:
* batched leaf evaluation with virtual loss
* first-play-urgency reduction and Leela's cpuct schedule
* repetition, 50-move and insufficient-material rules inside the tree
* a mate solver (proven wins are always played, proven losses avoided)
* tree reuse between moves
* clock-based time management with early stopping
* a tactical safety net: before playing a move, it checks whether the opponent can then force
  mate within 3 moves through a sequence of checks. If so, it plays the best-visited move that
  can't. This was added after a rated game where Tabula, +3 against Stockfish-1700, played
  Nc4?? and was mated three moves later by ...Qg6+. That position is now a regression test.

The network runs through ONNX Runtime, which is several times faster than eager PyTorch at
MCTS batch sizes. `engine/mcts.py` remains the small, exhaustively tested reference search
from the phases.

**Refinement** (`tabula.py refine`). After the warm start, Tabula's own search plays the
games and Stockfish only labels the positions. The network then learns from the positions *it*
walks into, including its own mistakes, which a teacher-driven dataset never contains. A
gating match decides whether the fine-tuned network replaces the current one.

**Reinforcement learning** (`engine/rl_fast.py`). Batched self-play with Dirichlet noise
and visit-count policy targets. Truncated games are discarded, never scored as draws, and
resignation includes a no-resign control group. A candidate network is trained on a sliding
window of generations, and replaces the current best only if it scores ≥55% against it. Pass
`--from-scratch` for pure tabula-rasa RL. The original Phase 5 loop (`engine/rl_loop.py`) is
still here and still tested.

**Stockfish's role is fenced off.** Stockfish is only used to create the warm-start data and
to measure strength. The self-play and search modules never import it, and the tests check
this by reading the source.

## What "rating" means here

Ratings come from games against **Stockfish with `UCI_LimitStrength`**. Its `UCI_Elo` is
calibrated by the Stockfish team at **60s+0.6s** against the **CCRL 40/4** list, so ratings
are measured at that time control, unless a result says otherwise.
* Every opening is played twice with colours reversed.
* Clocks are measured by the match runner, so process latency counts against the engine.
* The rating is a maximum-likelihood fit over all games, with a 95% likelihood-ratio interval.

This is a computer-chess rating scale. It is not a FIDE or Lichess rating.

## Project layout

```
tabula.py              single entry point (all commands)
config.py              every setting, with the reasoning next to it
engine/
  board_encoding.py    reference encoder + 4672-move action space   (phase 1)
  fastboard.py         fast encoder / move indices / packed format (tested identical)
  model.py             network (legacy + SE/WDL presets)
  mcts.py              reference PUCT search                        (phases 2, 7)
  search.py            play-strength search
  inference.py         ONNX Runtime / PyTorch evaluators;  export.py: ONNX export
  self_play.py, batched_selfplay.py, replay_buffer.py, train.py, rl_loop.py, evaluate.py
                       the original pure-RL pipeline                (phases 3-7)
  teacher.py           the only module that talks to Stockfish for data
  datagen.py, shards.py, distill.py      warm start
  rl_fast.py           production self-play RL with gating
  uci.py, match.py     UCI engine; rated matches + Elo estimation
  pipeline.py, bench.py, setup_env.py, openings.py, metrics_logger.py
  maia.py              Maia's human-move networks (models/maia/), read and run in numpy
  styles.py, cat.py, nemesis.py, novelty.py
                       the personalities, Tabby, Nemesis and the Novelty hunter
server.py, static/     web app (features in static/features/, the signature ones styled in signature.css)
tests/                 test_phase1..7 (original) + test_fast_paths + test_search + test_signature
```

## Changes from the phase 7 code

* The web app called functions that no longer existed, and `static/app.js` was missing.
  Both have been rewritten against the current engine.
* `rl_loop.generate_selfplay_games` read `use_batched` before resolving its default, so the
  phase 7 batched self-play speed-up was never used, although the report said it was on.
  The flag now works. Its default is `False`, which is what every phase 5–7 test actually ran
  against. The production RL stage batches regardless.
* `run_bootstrap.py` / `run_selfplay_training.py` (phases 1–4) referenced modules that were
  never built. They are replaced by `tabula.py`.
* Phase 7's no-repetition-plane decision stands. Repetitions are now handled inside the
  search tree, which keeps the real game history, instead.

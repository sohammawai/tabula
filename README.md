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

**Tabula is rated 2886** (95% interval 2826–2948) on Stockfish's UCI_Elo scale, at 60+0.6. This is a computer-chess
scale, not a FIDE or Lichess rating ([what it means](#what-rating-means-here)).

| | |
|---|---|
| Rated games | 128 vs Stockfish 2700 / 2800 / 2850 / 2900 on 10 November 2026: +46 =51 −31 |
| Network | SE-ResNet 10×128, 3.5M parameters, win/draw/loss value head |
| Training data | 30.7M positions scored by Stockfish: 25.1M from the [Lichess evaluation database](https://database.lichess.org/#evals), 5.6M from Tabula's own data generator and 52,000 from its refinement games |
| Held-out policy | picks Stockfish's exact top move 47.4% of the time |
| Gate | scored 29/40 against the network it replaced |
| Search speed | about 1,660 positions/s on a laptop's built-in Intel Arc graphics |

**How it got here**

| Date | Network | Training positions | Rating (95% interval) | Games |
|---|---|---|---|---|
| 23 Oct 2026 | 6×64, 780k parameters | 0.5M | 1884 (1782–1988) | 45 |
| 24 Oct 2026 | 10×128, 3.5M parameters | 3.6M | 2588 (2518–2660) | 128 |
| 10 Nov 2026 | 10×128, 3.5M parameters | 30.7M | **2886** (2826–2948) | 128 |

A second match on 24 October gave 2550 (2482–2618). `results/` also has a 3092 from 10 November: that is Tabula's network
running inside Lc0's search, so it is not Tabula's own rating.

The games are in `results/` (PGN with evals and move times).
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

**As a desktop app (Windows).** Double-click `Install Tabula app.bat` once. It puts a Tabula icon on the desktop and in the Start menu. The icon starts the engines without a console window and opens Tabula in a window of its own, in your usual browser (Helium, Chrome, Brave, Vivaldi or Edge; Settings, Desktop app has the choice), so your games and settings are the ones you already have. Closing the last Tabula window stops every engine. Settings, Desktop app has the options: stay ready in the background, open at full size, the small window while starting, and the icons themselves. If something goes wrong, `data/app/server.log` has the server's messages.

**In the browser.** `serve.bat` opens the app.

**Finding your way.** The menu is on the left: Home, Play, Analyse, Train, Modes, Watch and Games. Point at one (or click it) and
its list opens beside it. Below them are Engines (how much of the computer Tabula may use, and the switch that stops it all), Sound,
Search (Ctrl+K: type to go to any page, play any bot or change any setting) and Settings. Everything is also on one page: press M.

**The table.** The board is as large as the window allows. Beside it is one panel: your opponent and their clock at the top, you
and yours at the bottom, and between them four tabs.

| Tab | |
|---|---|
| Moves | the game so far; while you analyse, the engine's lines (or Maia's move for a rating) above it |
| Insight | everything that explains the position: threats, pressure, trails, Why this move, Future sight, the search tree |
| Review | the whole game judged: accuracy, the graph, the moments that mattered |
| Engine | who analyses and how hard |

The buttons under the moves are yours to choose, and what is not there is one click away under **More**. Names and clocks can go
beside or above the board, the buttons under it, the panel to the left (Settings, Layout). On a phone the menu is a bar along the
bottom, and a phone on its side gets the same table as a computer.

**Rooms.** Nine looks, each with its own colours, board and pieces. The standard one is Aurora: forest green flows into midnight
blue across the whole page, and the dark squares of its board do the same. The others are Midnight study, Billiard room, Fireside,
Amethyst, Harbour, Graphite, Crystal (ray-traced glass) and Daylight. Choose one in Settings, Room and theme, or in **Customise** (the Menu, Sound and
look), which stays open beside the board while you change the pieces, the board, the frame or the layout. The Play page follows.

**Your games** (Games) lists every finished game with its last position, opening, result and accuracy: filter them, find one by
opponent or opening, open it, or go straight to its review.

Besides playing, analysing and reviewing games there is:

| | |
|---|---|
| Puzzles | Every brilliant move played in the app is collected and becomes a puzzle: find the sacrifice. Solved ones can be saved as a picture. Starts with 17 moves found in test games and re-checked by Stockfish. |
| Bot tournament | A round-robin between the bots you pick, live on the board, with standings, a crosstable and an arena leaderboard. It can run on a real clock (1+0 to 5+3): both bots play it as they would against you, and a bot that runs out of time loses. |
| Bot ladder | Beat each bot to open the next. Estimates your rating from results against the Elo-limited Stockfish bots. |
| Progress | Accuracy over time, results by opponent, colour and opening, and the phase of the game where you lose most. |
| Opening trainer | 53 main lines. The trainer plays one side, you find the other; missed moves come back until you know them. |
| Board editor | Set up any legal position to analyse or play, or start an odds game with a piece removed. |

**Settings** (or `,`) has every option in one place: one page at a time, with search, a live preview board, a reset for a page or
for one setting, **What I changed** (only the settings that differ from the standard ones), presets and an export / import file:

| Section | What you can change |
|---|---|
| Board | 28 boards, plain and textured (wood, marble, stone, linen, metal, glass, neon, 8-bit) or your own two colours; coordinates inside, outside, on every square or off; corners; frame |
| Pieces | 18 sets drawn for Tabula (Glass, the standard, Birch, Championship, Classic, Wood, Maple, Marble, Royal, Sculpted, Neon, Flat, Pixel, Letters, …) or your own uploaded pictures; size, shadow, animation speed, effects, blindfold |
| Edit the pieces | How each set is drawn, separately for every set (one button puts a look on all of them): outline (thickness, strength, colour, corners, a second edge), sharpness, definition, texture (wood, marble, stone, brushed metal, engraved), exposure, contrast, highlights, shadows, roundness, shine, colours, warmth, shape and shadow. 15 ready-made looks, hold a button to compare with the original, one switch turns it all off. Also in Customise and on the Play page. Tests: `node tests/piecelook.test.js` |
| Highlights | every highlight colour, legal-move markers |
| Arrows | six ready-made styles (Energy, Plasma, Laser, Comets, Guide, Quiet) with a live picture, or plain arrows; what runs inside the beam, the tip, thickness, glow, strength, speed, the pulse, how squares are marked, straight or bent knight arrows; seven colour sets, a colour for each kind of arrow and for the light, the tip and the marked squares; how many engine arrows. The Play page has the same choices in its own settings |
| Room and theme | the room, accent colour, background (or your own picture), font, text size, compact mode |
| Sound | volume, sound packs (Wooden board by default, Tournament, Marble), each sound on or off, low-time warning |
| Moving pieces | drag, click or both; promotion; premoves (numbered arrows, Backspace takes the last back); threat mode; confirmations |
| Games | increment or delay clocks; take-backs and hints allowed, limited or off; random book openings; what happens after a game |
| Analysis & review | the evaluation bar (and the E key, or More, Evaluation bar, to turn it on or off mid-game), eval as pawns or win %, engine lines, review depth, the thresholds for every move class and the Brilliant rule |
| Layout | where the names, clocks and buttons go, which buttons, panel width and side, what shows on the Moves tab and in which order, the menu |
| Shortcuts | remap every key |

**Your bots** (Play) makes opponents: Stockfish at any Elo or Tabula's network, a sacrificial or defensive
style, thinking time, an opening book, a personality, chattiness and a draw policy. **Watch** has time
odds: give either bot ¼× to 8× its thinking time. **Watch** can also run a timed match: pick a clock (1+0 to 15+10, or your own minutes and increment) on the Watch
sheet and both bots play on it as they would against you, losing on time if the flag falls. With a clock, time odds change each
bot's starting time instead (Settings, Games: *Watch: clock*, *Watch: a bot that runs out of time loses*).

### Signature bots and the Novelty hunter

**Tabby, the cat** (`engine/cat.py`) wears a club player's disguise. Her moves come from Maia's network for
the rating you set (1500 by default), and full-strength Stockfish checks every one. When the game is level she
plays the most human of the moves as good as the best. Once she is clearly ahead (72% winning chances by default)
she plays with you: human moves that each cost at most a few points, never below the margin and never far below
the best lead she has had in the game. If the lead slips, she plays Stockfish's moves until it is back. She takes
forced mates at once. Her page (Play, Tabby, or **Customise** in the bot picker) sets her name, her disguise,
the margin, the risk per move, trading down and her voice, which is sweet, then sinister. In 32-game matches
at 0.1 s a move (`scripts/cat_match.py`), she scored 47% against plain Stockfish (plain Stockfish in her seat:
48%) with 24% of her moves her own. Against a human-like 1500 (Maia, sampled) she won 16 out of 16.

**Nemesis** (`engine/nemesis.py`) is built from your games. Stockfish studies each of your moves in the games
you finish against the bots: what it cost and what kind of position it was played in. **Play, Nemesis** shows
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

**Novelty hunter** (Train, `engine/novelty.py`) looks through every position of the 53 opening lines for sound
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
search. After a game review, **the coach** writes a note for each key moment the same way. It keeps to the label and the
percentages the board already shows for the move, and follows them when a deeper look changes the label.

The features live in `static/features/*.js`, on a small API that `static/app.js` exports as `window.Tabula`.

### Move for a rating, and obvious moves

The **Maia** chip on the analysis board has three settings; click it to go round them (or choose in Settings → Analysis & review → Maia):

- **Maia only** (the default): the engines are off there. No Stockfish, Mr. Brilliant, Boa or evaluation bar; just Maia's move for a rating with its purple arrow, and the obvious-move labels. (Deep analysis shows Stockfish's lines and evaluation even so, while it is on.)
- **Maia + engines**: both.
- **Maia off**: just the engines. There is no Move for a rating, pressure gauge or Future sight, and nothing is asked of Maia. The human-like bots still play with Maia.

On the analysis board, **Move for a rating** is always on: drag the rating (500 to 3000) and see the move a
player of that rating would most likely play, its purple arrow on the board (drawn on top, thinner, when it is
the engine's move too), the other moves they consider with their odds, and Stockfish's verdict on each. It is
quick: the move appears from Maia's networks in a few hundredths of a second, Stockfish's verdicts follow from
an engine of its own (so it never waits behind the analysis), and when you step back through a game the next
position is ready before you press the arrow. The arrow in the card's corner folds it to just the move.

How it stays fast (`engine/human.py`): Maia runs in a helper process of its own (`engine/maia_worker.py`),
started with the server, and one logical processor is kept free of chess engines for it and the server
(`engine/power.py`), so the arrow answers at once even while Stockfish works at full power. The position on the
screen goes first; the positions after the moves you are likely to play are asked for together, in one batch,
and kept in the page, so the arrow is already there when you play one. Questions about positions you have
left are cancelled. Answers with Stockfish's verdicts are kept in `data/human_cache.sqlite`, and the Novelty
hunter prepares every position of every opening line it knows (Train, Novelty hunter, **Prepare openings**;
and by `nightly.bat`), so the opening is
instant. With the engines off (Engines, in the menu) nothing is worked out, and the server's background work waits too.

**Obvious moves** get a quiet grey label, in the card and in the move list (`engine/obvious.py`):
**Recapture** (taking back on the square of the last capture, when the exchange does not lose),
**Mate** (mate in one), **Free piece** (an undefended piece), **Escape check** (the only reply to check that does
not lose material), **Only move** (the only legal move, or every other move loses 25 points of expected score),
and **Every rating plays it** (Maia's networks from 1100 to 1900 all pick it with 80% or more).

### Performance: how much of the computer Tabula may use

**Engines** in the menu (also **Settings, Performance**) sets one level that is
always in force, whatever you are doing: **Eco**, **Balanced**, **Full**, or **Custom**, a slider for any
level in between. The panel says what the level means on your computer and shows how much of the processor
Tabula and the whole computer are using.

| | Eco (20) | Balanced (55) | Full (100) |
|---|---|---|---|
| Processor threads for the engines | 4 of 18 | 10 of 18 | 14 of 18 |
| Priority | below your programs, Windows efficiency mode | below your programs | normal |
| Stockfish memory | 96 MB | 288 MB | 1 GB |
| Nemesis study, Novelty hunt, three-check sets | paused | slow | normal |
| 3D look | 30 fps, medium quality | 60 fps | your own settings |

(Thread counts for an 18-thread laptop.) "In total" is enforced, not just suggested: the server and every
engine it starts are held to that many logical processors by processor affinity, efficiency cores first on
hybrid chips, so three engines running at once still share the same few (`engine/power.py`). Analysis still
reaches the same depth at lower levels, only more slowly. The command-line scripts and `nightly.bat` are not
held back.

**Keep the board smooth** (a switch on the same page, on from the start) leaves whole fast cores, up to a quarter of
the threads, to the page at every level. Before, an engine always shared each fast core with the browser, and at Full
the board stuttered while several engines searched. Switched off, the engines get those cores too and search a little
faster. Deep analysis gets them either way.

### The board in 3D
Tabula has a real 3D board with its own carved pieces. Switch it on with the **3D** button under the board, the D key or
**Settings, Board, Board in 3D**; the same button leads back to the flat board, which is what you start with. Drag an
empty square to turn the board, scroll to zoom, and press C for the next view (your seat, low, from above). The pieces
come in wood, ivory and ebony, marble or glass, or follow the room you are in. **3D picture** chooses between the best
look and a lighter one for slower graphics chips. The Play page has the same board, for every variant.

Every piece is a formula in `carving/carve.py`, which writes `static/men3d.bin`. `static/board3d.js` draws the board and
is only fetched once somebody switches it on.

### Graphics: smooth from the start, and as rich as you like

**Settings, Graphics, How much graphics** is one choice for every effect in Tabula:

| | What you get |
|---|---|
| **Smooth** (from the start) | The board, the labels and the sounds, without the heavy effects |
| **Balanced** | Labels with rings and glow, pieces that lift and land, medium 3D scenes |
| **High** | Particles, blurred glass, 3D scenes, light in the air |
| **Ultra** | Everything at its finest, up to 120 frames a second, and a lamp that follows the pointer |

Every effect keeps its own switch. Change one by hand and your mix appears as **My own**, which stays there while you
try a level. The first time you open this version Tabula goes to Smooth once; what you had before is High or **My own**.
Your board, pieces and room stay as they are. The 3D board has its own switch (Settings, Board). The Play page has the
same choice under Settings, Look: Lightest, Smooth, 3D, and 3D at its finest.

### Deep analysis: Stockfish gets the whole computer

One switch (`static/features/deep.js`, `deep_plan` in `server.py`; Settings → Analysis & review, the button in the comparison panel on the analysis board, or `Ctrl+K`
→ "Deep analysis") for when you want Stockfish's full speed on a position. While it is on, on the analysis board:

- Stockfish gets **every core the power level allows** (with *Full* that includes the one normally kept for Tabula
  itself, as Maia is paused too) and a **bigger hash table**: an eighth of the computer's memory, between 1 and 4 GB
  (or 1, 2 or 4 GB by choice, never more than a third of the memory). It runs at normal priority, not below your
  programs as everyday analysis does. *Threads: All but one* leaves a core for the browser.
- Every search on the board asks for the same threads and hash, so Stockfish never resizes its hash table (which
  would empty it) between the analysis, the threat check and a hint.
- What it pauses, each with its own switch: the **comparison engines** (Stockfish, Mr. Brilliant and Boa side by
  side), **Maia** (Move for a rating, Pressure, Future sight, Trails), the **look back** at skipped moves, and the
  **decorative effects** (particles, shimmer, 3D bursts, the thinking decorations; the labels still appear). Background
  work on the server (Nemesis study, the Novelty hunt, the three-check position sets) waits as well.
- A **speed meter** (its own switch) takes the comparison panel's place: positions a second now, on average and at
  best, depth and selective depth, positions searched, how full the hash table is, the threads, and a graph of the
  last half minute with the average as a dashed line.

It applies only on the analysis board: leave it and everything comes back by itself, and it starts again when you
return. The page tells the server every 15 seconds that it is still on, and the server forgets it after 45, so a
closed tab never leaves the background work waiting. It and *Mr. Brilliant only, full power* exclude each other.
On the 2-core test machine, 3 seconds from the start position: about 1.08 million positions a second with Deep
analysis (2 threads, 1 GB) against 0.53 million for everyday smooth analysis (1 thread, below normal priority). On an
18-thread laptop everyday analysis uses half the threads, so expect close to twice the speed there too.

### Modes, undo and moving your settings

Settings → Presets & backup.

- **Modes** set the effect and feature switches in one click and leave the rest (board, pieces, bots) alone:
  **Showcase** (every effect on: every part of the animated labels, the thinking decorations, every animation, 3D,
  bots that chat often), **Focus** (calm and quiet: labels without the fireworks, sounds only for big moments, no
  bot chat or commentary, no 3D, soft sounds, a plain background, fewer panels), **Low power** (the heavy effects
  off, no 3D, 30 frames a second, rest while the tab is hidden) and **Defaults** (every switch the modes touch, back
  to how Tabula comes). Each card says how many settings it would change now. Also in the command bar.
- **Undo** puts back every setting as it was just before the last mode, preset, imported file or *Reset
  everything*; it can be redone the same way.
- **Export settings file** now saves every setting (not only those on the Settings pages), your presets, your bots
  and your background picture, but never what is happening now (Engines off, Deep analysis, full power).
  **Import a file** first shows what is in it (how many settings, how many differ from yours, bots, presets, a
  picture, when it was saved) and waits for *Apply*. Only settings this version of Tabula knows, each of the right
  kind, are taken; anything else is left out and counted.

### Truce: the bot that only wants a draw

**Truce** (picker → Signature bots, the "½") plays for a draw from any position, ahead or behind
(`engine/drawbot.py`). It takes a stalemate, a third repetition, a bare-kings ending or the fifty-move rule the
moment one is on the board, even when winning; otherwise it plays the move with the best drawing chances by
Stockfish's win/draw/loss model, preferring repetitions, trades and perpetual checks. Ahead, it steers back to
equality; behind, it heads for fortresses and perpetuals. It never plays a move that raises its losing chances
more than 3 points above Stockfish's own move, and it never mates while any other move is legal.
`python scripts/truce_match.py --opp sf` (or `--opp maia1500`, `--start winning`) measures it.

### Seeing the game differently: pressure, future sight, trails, voices, music, landscape

These work on top of Move for a rating, so they speak about humans at the slider's rating, not engines.

- **Pressure** (a card under Move for a rating): how hard the position is for a human, not how good it is.
  It is the chance that a player of your rating goes wrong here, meaning plays a move that gives away 8 or more
  points of expected score. It is shown for the side to move, and for the other side after the likeliest reply.
  With "Maia only" there are no engine verdicts, so it shows how split the players are and says so.
  Steering into positions that are hard for your opponent and easy for you is the point (`engine/pressure.py`).
- **Future sight** (hold **V**, or press and hold the chip): the board fades a few moves forward into the
  likeliest human continuation at your rating. These are the moves people like you actually play, not the
  engine's line. Ghost pieces slide through it one move at a time with each landing square numbered; let go
  and the board comes back.
- **Thought trails** (the Trails chip, on by default): while it is your move, Tabula notes which squares your
  pointer rests on, which pieces you pick up and put back, and which moves you hover with a piece in hand.
  After you move, it lays that over the position. Heat marks where you looked, dashed lines the moves you
  weighed, and a green square what mattered. A line under it says, for example, "You took 40 s, mostly on the
  kingside. What mattered was c5, around c5, where you never looked." Trails stay in your browser only.
- **Piece voices** (the Voices chip, then click any piece): the piece says how it is doing. A knight on the rim
  complains, a bad bishop sulks, a passed pawn gets more excited the further it goes, a forking knight
  gloats. It names its dream square (a ring on the board) and what Maia's players and Stockfish want from it.
  It reads itself aloud (on by default; the speaker button in the bubble turns it off) in a voice that suits
  the piece, using the voices built into your computer, and the music steps back while it talks. What it says comes from the board
  (`engine/voices.py`), not from a script.
- **Mood music** (Sound, in the menu): Chopin's **Nocturne in E-flat, Op. 9 No. 2**, played from the
  score on a concert grand with the pedal and a little rubato, and again from the start when it ends. It follows
  the game: as written while the position is calm, turned to the **minor** when it gets tense, and **dark** when it
  is really dangerous (harmonic minor, faster, the bass an octave lower and accented). The change comes at a bar
  line and the piece carries on from the same place; the harmony turns at once, any note still ringing that the
  new mode would change is let go, and the speed and loudness ease into the new variant over two bars, so there
  is no break. Played lower by default (5 semitones down) with a deeper bass, doubled an octave below. The note
  file is made from a MIDI file of the Mutopia Project's Creative Commons edition by `scripts/chopin_pieces.py`
  (credited in the panel and in `static/music/CREDITS.md`).
- **Music studio** (Sound, Music studio):
  - **Presets**: Concert, Late night, Haunted, Dream, Lullaby and Old tuning, and your own (name the current
    settings and save them; up to eight).
  - **Instrument**: concert grand, felt piano, electric piano, harp or music box.
  - **With the game**: whether it changes at all; follow the game or keep it calm, tense or dangerous; which
    version plays when it gets tense and when it is dangerous (as written, minor or dark) and how fast each is;
    how quickly it reacts (after 4, 10 or 25 seconds); and whether the change comes at once or eases in over
    1, 2 or 4 bars.
  - **How it's played**: tempo, rubato, pedal, how much the melody sings out, dynamics, the balance between
    the hands, the human touch (looseness of timing and touch), and the bass doubled an octave down.
  - **Sound**: volume, pitch, bass, brightness, stereo width, tuning (A = 440, 432 or the Baroque 415), and
    the room (dry, room, hall or cathedral) with how much echo.
  - **Playing it**: start from the beginning, where it stopped last time, or anywhere; at the end play it
    again, pause first, or stop; a fade-in; a sleep timer; cues for mistakes, brilliant moves and the end of
    the game (off by default); and a button to play it again from the start.
- **Game landscape** (Games, Game landscape): your games as terrain you can fly over. Each game is a ridge,
  one step per move. Its height is how it was going for you, with the water line at even, and its colour is
  the pressure, from calm blue to trap red. Pins mark moves that threw away 20 points: red for yours, amber
  for theirs. Choose this game, the last 12 or this month. Drag to turn, scroll to zoom, right-drag to slide,
  and click a spot to open that game at that move. It is worked out a few seconds at a time, so the range
  grows while you watch, and positions already judged are instant.

### Tournaments: rated events against human-like players

**Modes, Tournaments.** The first time, you join a circuit of 180 players with names, titles and ratings,
and you give your own rating (from Lichess, Chess.com, FIDE, or a fair guess). After that you enter events
against them.

- **Formats.** There are four.
  - **Swiss**: players on the same score meet, the top half of a score group plays the bottom half, there are
    no rematches, colours are balanced, and the odd player gets a bye. You can ask for a half-point bye.
  - **Round robin**: Berger tables, single or double.
  - **Knockout**: a seeded bracket, with one- or two-game matches. A tied match goes to an Armageddon game:
    White has 5 minutes, Black 4, and a draw goes to Black.
  - **Arena**: play as many games as you can in the time. A win scores 2 and a draw 1. After two wins in a row,
    every result counts double until you fail to win. Berserk halves your clock for an extra point on a win.
- **Ready-made events.** The lobby offers the Tabula Open, Friday Night Blitz, a rapid Swiss under your
  rating band, a Club Championship, the Knockout Cup, a Blitz Arena, and a Masters Invitational that is
  only open from 2100. You can also make your own event: choose the format, clock, size, rounds and field.
- **Your games** are played on the board, on the event's clock with increment. They are played as in a real
  event: no take-backs, no hints, no evaluation and no live verdicts. Opponents up to 2000 play like people
  of their rating: their moves come from Maia, mistakes included, and they spend their clock like humans
  (`engine/humanbot.py`). Stronger players are Stockfish held to their rating. A game you leave unfinished can
  be started again.
- **The other boards** are decided by the players' ratings, with White's edge and more draws among stronger
  players, and they finish over the next minutes. Pairings show their move counts live. "Finish the other
  boards now" skips ahead.
- **Tiebreaks.** Swiss uses Buchholz cut 1, Buchholz, Sonneborn-Berger, then wins. Round robin uses
  Sonneborn-Berger, direct encounter, then wins. Each event has pairings for every round, standings with
  tiebreaks, performance ratings and rating changes, and a crosstable (a bracket for a knockout, a leaderboard
  for an arena).
- **Ratings** use Elo, worked out from the ratings at the start of the event, as FIDE does. K is 40 for your
  first 30 games, then 20, then 10 from 2400. Your rating, your record against each player, your past events
  and every circuit player's rating carry over from event to event.
- **Big screen** (`/tv`, or the button in the event): open it on a TV, a second monitor, or a phone on the same
  Wi-Fi (`http://<laptop-ip>:8000/tv`). It shows your game live with clocks. Pairings, standings and the
  crosstable turn every 12 seconds; use the arrow keys to move between them and F for full screen. Events are
  kept by the server in `data/tournaments/`.

### Brilliant moves (!!): chess.com's rules, tunable

By default a move is **Brilliant** under chess.com's published rules. It must be a good piece sacrifice, and:

- It is the best move, or very near it.
- You are not in a bad position after it.
- You would not have been completely winning anyway with another move.
- In an endgame, it is the only good move.

These rules are more generous for newer players. A sacrifice is measured by static exchange: what the
opponent can win at once, less what the move took. Leaving an attacked piece to play something stronger
counts if the piece could have been saved.

Chess.com does not publish its exact numbers, so the Chess.com preset is fitted to chess.com's own labels:
Chessigma's Brilliant benchmark, 100 real chess.com games each with the move chess.com's Game Review called
Brilliant. Stockfish analysed every position (300,000 nodes, two lines; `scripts/brilliant_bench.py`), then
`scripts/brilliant_bench.js --fit --cv 5` searched the rules' numbers. The fitted preset finds 83 of the 100
Brilliant moves and calls 55 other moves Brilliant over the 7,552 moves of those games (the earlier defaults also
found 83, with 179 others). Fitted on four fifths of the games and tested on the rest, it finds 68 of 100 with
41 others, so expect roughly that on games it has never seen. The benchmark marks one Brilliant per game, so
some of the "others" may be moves chess.com also called Brilliant; it cannot say which.

**Settings → Analysis & review → Brilliant moves** has three presets: **Chess.com**, **Strict** (classic !!:
the best move, a whole piece, no help for lower ratings) and **Generous**. Every rule can also be tuned on
its own:

- how close to the best move it must be;
- what it must give up (any material, a piece or the exchange, a whole piece, a rook or more);
- how bad the position may be after it;
- when "already winning" rules it out;
- the endgame only-move rule and its margin;
- whether leaving an attacked piece counts;
- whether lower ratings get more slack.

Your moves are judged at your rating (your tournament rating, else the Move for a rating slider). A bot's
moves are judged at its own rating.

Changes re-judge your current game at once, without a new search. **Check a move** shows, for the move on the
board, each rule passed or failed ("It gives up a bishop: 2 points net (needs 3+)"), and lists the game's
brilliant moves under the current rules. The Brilliant spotter only announces moves that pass your rules.

### Three-check

**Train, Three-check** is the variant where giving check three times wins (checkmate still wins, and
stalemate, repetition and the 50-move rule still draw). The check count sits beside each side's name and
lights up as checks land. The screen has three modes:

- **Play** the engine, as White, Black or a random side, at strength 1–20 with a set time per move.
- **Analyse** any position: the engine's best lines deepen while you look, with an evaluation bar,
  arrows for the top moves and the verdict in words ("White wins in 3"). Moves can be played on the
  board or clicked in a line. Paste a FEN, or set each side's checks with the + and − buttons.
  Every move gets its label (Brilliant, Best, Mistake…) as soon as the engine has had a first look, and
  the label keeps being re-judged for as long as the engine thinks. The analysis search never stops on its own,
  so neither does the judging: the badge shows in full colour at once and wears a spinning ring while the engine
  is still searching; when the label changes the badge flips and briefly shows what it was. Only the Brilliant
  banner, the Great sound and the "Thinking longer: Mistake → Brilliant" note wait until the label has settled
  (the search deep enough on both sides of the move, or the label holding still for a while), so they come once.
  Settings, Analysis: *Sounds wait until the label is sure* (briefly, normal, until very sure).
- **Animated move feedback** (`static/features/feedback.js`; Settings, Analysis: *Move feedback*, Animated or
  Classic). Each label arrives its own way: Brilliant drops in spinning and glowing, Great pulses, Best and
  Excellent tick into place, an Inaccuracy tilts, a Mistake tilts and drops, a Blunder shakes, a Miss fades in like a
  ghost. The ring around a badge fills as the search grows sure, pulses once when the label settles, then turns
  slowly while the engine keeps thinking. A change of mind flips the badge up (lifting, glowing) or down (dipping)
  and shows the way it came, such as ? → ✓ → !!. Once a label settles: a trail of crystal light along a Brilliant
  move, a ring for a Great one, a red flash on a Blunder's square, a ghost arrow for the move a Miss passed over, a
  red arrow for the reply that punishes a bad move (not during your own game) and a green one for the better move;
  the evaluation bar bumps and shows what the move gave away or is worth; and each label has a short sound, a
  rising one when the engine came round to a move (*Label sounds*: every label, big moments only, off). Three or
  more strong moves in a row glow in the move list, and a Brilliant after such a run gets a bigger banner. Click a
  label in the move list to play its moment again. On top of that: the label's word rises from the square
  ("Brilliant !!", "Blunder ??"), the piece that moved reacts (a glow and a hop, a lift, a bounce, a wobble, a
  shudder), a Brilliant throws crystal shards and a bloom of light across the board, Best gets a sweep of light, a
  Blunder cracks the square and reddens the board's edges, a streak shows "3 in a row", and phones vibrate on the
  big moments. Every effect has its own switch (*Effects*), with *Effects at once* presets: Subtle, Normal, Epic
  (the board itself pulses for a Brilliant and jolts for a Blunder) and All off. Light, shards and the board moving
  also stay off when Graphics is set to fewer effects or the system asks for reduced motion. More, each with its own
  switch too: the move's square glows softly in its label's colour while you look at it (breathing for Brilliant and
  Great); a Brilliant or Great move plays again in slow motion as fading copies of the piece along its path;
  particles (sparkles rising for Great, stars for Best and Excellent, embers falling for a Blunder, dust for a Miss);
  a spotlight that dims the rest of the board around a Brilliant; in Epic, the board leans in toward a Brilliant's
  square; the move flashes in the move list and the verdict card slides in; Brilliant and Great badges shimmer; and
  during a streak each strong move's sound rings a little higher.
- **Analyse live while bots play**: in Watch, the **Analyse live** button (beside Watch) analyses each
  position with its own engine while the game carries on, with the same evaluation, lines, search tree and
  refining move labels as the analysis board.
- **Position set**: paste or load a list of positions (one per line, with an optional name after ` ; `),
  set the time per position, and the engine works through them in the background. Each result shows the
  verdict, the best move and the top lines; click one to open it in Analyse, or export them all as CSV.
  Results are kept until you clear them.

Positions can be written with the checks still needed (`... w KQkq - 3+3 0 1`), lichess's style with
the checks given at the end (`... w KQkq - 0 1 +1+0`), as a plain FEN (no checks yet), or as
`startpos moves e2e4 e7e5 ...`.

The engine (`engine/threecheck.py`) is Tabula's own: an alpha-beta search that scores a third check like
mate, tests every node for "two checks given and a check available", searches checks first and extends
them, plays checks in its quiescence search, and judges positions above all by how exposed each king is
(how many checks the other side has available, weighed by how few it still needs). It runs in Python, so
it sees a few moves deep in a couple of seconds, which is where three-check games are decided. If
**Fairy-Stockfish** is installed (put the binary in `tools/fairy-stockfish/`), the analysis and the
full-strength level use it instead, which is far stronger; the screen says which engine is in use.


### How the bots use the clock

Every bot that plays a timed game now spends its time by one shared plan (`engine/clockman.py`), instead of
a flat fraction of the clock or none at all:

- **A budget per move** from the time left, the increment, how many moves of the game are probably still to
  come, and the phase: quick in the opening, more in the middlegame where games turn.
- **Quick when it is obvious** (a single legal move, a recapture, a simple ending), **slower when the position
  is tense and open.** The human-like bots also take longer when the likely moves are split.
- **It watches your clock too.** With far more time than you it plays a little faster; when it is well ahead on
  the clock it can give a hard move more.
- **It never flags.** A reserve is never planned, and when the clock runs low it plays calmly on the
  increment instead of freezing or throwing moves out.
- **Stockfish and the network stop early** once the best move has settled and keep thinking (up to a cap)
  while the move is still changing or the score is falling.
- **Pip to Echo**, which do not search to a clock, now take a human-looking time over each move (the weaker
  the bot, the less it deliberates) instead of replying instantly. Elo-limited Stockfish bots think less the
  weaker they are. Mr. Brilliant thinks a little longer than the rest.

**Why a bot could still lose on time, and what stops it now.** Each of these used to eat clock the bot did not plan for:

- *The whole move now fits the budget.* Hawk, Glacier, Fox, Corsair, Bastion, Tabby, Nemesis, Truce and Mr. Brilliant
  check their move after the main search. That check used to come on top of the plan, so a move could take two or three
  times what was meant. Now the main search takes a little over half of the move's budget and the check gets what is left.
- *Bots that play from a node count* (Pip to Echo, and the human-like bots in a timed game) now also send the clock, so a
  big count on a slow computer cannot outlast it.
- *The page's own delay is planned around.* The page measures how long it takes around every move (the connection to the
  engine there and back, drawing the board) and sends it with each search; the bot keeps that much in hand every move.
  Settings, Bots: *Bots plan around slow moves*.
- *Show delays are not thinking.* The pause between watched moves and the pause before a book move used to come off the
  bot's clock. The clock now waits through them (*The clock waits through a bot's show delays*).
- *Nearly out of time: play at once.* With about a second left (more on a slow connection) a bot stops thinking and plays
  the best move it has so far (*Bots play at once when nearly out of time*).
- *Natural variation.* Like a person, a bot does not spend the same time twice: a little more or less each move, and now
  and then an easy move played quickly (*Bots vary their thinking time*).

### The finish: portraits, pictures and one menu

- **Portraits.** Each of Tabula's players has a drawn face, and each step of the Stockfish line its own fish
  (`static/portraits.js`; Settings > Bots > Portraits of the opponents). Off: a letter and a plain fish.
- **Home.** Every tile shows a small lit scene made of your own piece set, so it changes with your pieces and room.
- **One menu.** On wide screens the Play page has the same menu at the side as the board page, wherever that page can
  be reached (Play page: Settings > Look > Menu at the side). `/?open=train` opens a list of that menu directly.
- **From page to page.** One page fades into the other while the menu stands still (Settings > Animation, and
  Settings > Look on the Play page: Soft change between pages; Chrome, Edge and Safari). While the board page loads
  you see a quiet screen in the colour of your room.

The styles are in `static/finish.css`, loaded last.

### Animation

Settings, Animation (`static/features/motion.js` and `app.js`), each with its own switch: knights hop in an arc
with a small landing; a long move takes a little longer than a short one; when castling, the rook sets off a beat
after the king; the board turns round when flipped (a quarter turn out, the sides swap, a quarter turn back); a king
in check throbs; last-move squares fade in; legal-move dots pop in; a piece you can move lifts a little under the
pointer; a piece you have clicked floats until you put it down; and the newest move slides into the move list.

### The bot's thinking

Settings, Thinking (`static/features/thinking.js`): while a bot searches, its avatar wears a ring (*Orbit*: two
arcs turning opposite ways and a glow that breathes; *Classic*: one spinning arc; or none), a thought bubble with
bouncing dots, and ponders with a slow tilt now and then. A line under the player fills over the time the bot means
to take when that is known (a set time per move) and sweeps when it is not; the bot's edge of the board glows softly;
the avatar flashes when it has found its move; and the count of positions climbs smoothly. Each has its own switch.

### Smoothness

A game never stands still (*Keep the game moving*): a bot that sends nothing for much longer than it meant to think is asked again,
and if that brings nothing either, a simple move is played for it. The server does the same when an engine fails on a position.
Several tabs can be open at once: an analysis board left running in one makes way when a game in another needs the engine.

Settings, Smoothness: things that make Tabula feel better to use. Each one has its own switch.

- **Move labels in analysis** have their own switch (Settings, Analysis), apart from *Move quality while playing*.
- **Look back at the position before a move.** A label needs the position before the move searched as well as the
  one after. If you moved quickly, or came to a position by jumping, loading a game or stepping back, the engine first
  looks at the position before for 0.7 seconds, then carries on. Moves played quickly one after another are filled in
  too: after a couple of seconds on the position you are at, it visits the skipped positions one at
  a time, each once: the whole game with Stockfish on the side, the last eight moves with another engine. (Tested on a deliberately slow engine with four moves played a quarter of a second apart: none
  of the four got a label before, all four do now.) With Stockfish as the analysis engine, these looks are taken by a
  second Stockfish on the side (`/api/lookback`: one thread, a small hash, 0.7 seconds), so the main search is never
  stopped or restarted and its speed and node count keep climbing; with another engine the scores would not match, so
  it looks briefly itself.
- **A badge on every move, everywhere.** The move that ends a game gets its label too, and so do the moves of two bots with the analysis on, games
  loaded or jumped into, and every move on the variants board. While you play, a weak or human-like bot can't judge your moves, and no bot can
  judge the first one or the one after a card. There Stockfish looks at both positions on the side (*Move quality against every bot*, on). The bot's own
  moves can be judged as well (*Judge the bot's moves too*, off). Both are in Settings with the move quality switches.
- **A card game in parts.** On the PC a card can change the board in the middle of a game, and no engine can follow a game across that. After the game
  the move list shows its parts: click any move, or use the arrows above the list, and that part opens on the analysis board with
  a badge on every move and a review of its own. Saved games keep their parts.
- **Light on the processor while the engine searches.** The decorations that used to redraw the page for ever (the
  Brilliant shimmer, the glow of a streak, the breathing square under a Brilliant) run a few times and stop; the bot's
  thinking glow is steady; and *Effects adjust to this computer* listens for the browser's own reports of stalls
  instead of doing work on every frame.
- **Grade moves in Maia-only analysis** (Settings, Analysis & review). The analysis board opens showing Maia only;
  the engine still searches there, quietly, so your moves get their labels and animations, while its lines, arrows
  and evaluation stay hidden. Off: no engine at all, and no labels.
- **Never lose a game.** The game against a bot (or the analysis board) is kept after every move, clocks included.
  After a refresh, a restart of `serve.bat` or a crash, Tabula offers to continue it.
- **Effects adjust to this computer** (`static/features/smooth.js`). The browser's reports of stalls are watched
  (long tasks); two seconds in a row with more than half a second of stalls step the costly effects down a level (light, shards, particles, the spotlight,
  the board moving, the glows that keep running), and half a minute of smooth running brings them back.
- **Rest while the tab is hidden.** The analysis board, the comparison engines and Live analysis stop searching
  while you are in another tab, and carry on when you return. A game against a bot keeps going. *Pause Watch games
  too* makes a bot-against-bot game wait as well.
- **Command bar** (`Ctrl+K`, `static/features/palette.js`). Type a few letters to go anywhere: everyday actions,
  everything in the Menu, a game against any bot, switches (sound, theme, move feedback, commentary) and every setting
  by name, which opens Settings at that setting.
- **Pieces feel physical.** A dragged piece follows with a little give and leans into the direction you carry it;
  captured pieces fly to the row of captured pieces; pieces settle with a small give as they land.
- **Notices take turns** instead of covering each other, and never cover the Brilliant banner.
- **Keep the screen awake during a game** (where the browser allows it), **hover a move to see its position** in
  the move list, and optionally **ask before leaving in the middle of a game**.

### Bots without a clock

Settings, Bots decides how long a bot takes over a move when the game has no clock:

- *Each bot's own* (the default): Pip answers at once, Maestro takes 2 s, Stockfish and the other full-strength
  bots use your time setting. The table under it gives any bot its own time per move instead.
- *Like a person*: quick in the opening and on recaptures, longer when there are many moves to weigh, varying
  around the bot's average.
- *The same for all*: every bot takes the seconds you set.

A bot that searches by time (Stockfish, the full-strength bots, Maestro, the Elo-limited fish) searches for that
long; one that plays from a fixed number of positions (Pip to Echo) plays its move and waits out the rest, so its
strength does not change. *Shortest pause before a bot moves* stops even an instant bot answering the moment you let
go of your piece. *Watch: pause between moves* slows a bot-against-bot game down enough to follow. Timed games use
the clock instead, and tournament games keep their own pace (or the event's clock, if you picked one).

The same section has *Bots resign lost games* (never, when completely lost, when clearly lost: after three moves in
a row that the bot's own search calls lost, in games of at least 12 moves; Truce, Fox and Tabby never resign) and
*How often bots talk*. Elsewhere: *Read moves aloud* (Sound) says "Knight takes f3, check" for the bot's moves or
every move, and *Your move in the tab title* (Page) marks the tab when the bot has moved while you were in another one.


### Commentary booth

Two commentators call the bot games and tournament rounds: **Sam** explains the plans, **Riley** reacts. Riley
gets the blunders, the brilliant and great moves, checks, queen captures, promotions, mate and the clock; Sam gets
the opening, the plan each side should be following (an isolated pawn to attack, an outpost, a passed pawn, an
open file, opposite-side castling, the bishop pair, the endgame), and why a blunder was one (a hanging piece, a mate
that was allowed). They talk from what is on the board (`engine/booth.py`) and from how the page labelled the move,
never from a script, so the same position always gets the same words.

- On the board page a small strip shows the lines; drag it by its heading, hide it with the cross.
- Settings, Commentary: *Commentary booth* (Watch and tournaments, every game, off), *Read the commentary aloud*,
  *How much they talk* (key moments only, normal, chatty), *Keep up with the game*, *Speaking speed*, *Commentary
  volume* and *Lines in the strip*. The big screen uses the same settings.
- On the big screen (`/tv`) the lines sit under the panels, and the stage follows the game on the board page even
  when no tournament is running. Tap *Commentary voices* once there to switch the voices on (a browser only
  speaks after a click).
- Natural voices through **Voicebox** (see *Voices* below) when it is running; otherwise two different voices of
  the computer's own where it has them (Sam lower and steadier, Riley quicker and higher).
- They stay with the game when the computer is busy. Every line carries the move it is about and how much it
  matters (small talk, an event, a big moment). Moves reach the booth strictly in order: the bot's reply waits for
  your move's label, and the server will not take the board back for a move that arrives late. A line about a move
  the game has already left behind is dropped instead of read out: small talk after one move, an event after two, a
  big moment after four (*Keep up with the game* tightens or relaxes this), and lines also go stale with age. The
  most important waiting line is read first, a backlog is read a little faster, small talk is cut short when a big
  moment arrives, and a voice that never finishes is given up on, so one stuck line can not hold up the rest.

### Variant lab

Modes, *Variant lab*: chess with other boards, pieces and ways to win, designed and balanced by Tabula.

- **Rules engine** (`engine/fairy.py`): any board up to 10 x 10, blocked squares, nineteen piece types (the six
  from chess plus the Archbishop, Chancellor, Amazon, Nightrider, Camel, Zebra, Ferz, Wazir, Guard, Alfil, Dabbaba,
  Dragon horse and Dragon king), and these ways to win: checkmate, king of the hill, a race to the far rank, three
  checks, capturing the king, losing your best piece, giving everything away. Optional rules: compulsory capture,
  stalemate as a draw, a win or a loss, pawns with or without the double step. There is no castling and no en
  passant. The move generator matches python-chess on thousands of positions and counts the same positions as chess
  at every depth checked.
- **The designer** (`engine/variantlab.py`): builds a random candidate (a board, an army with fairy pieces swapped
  in for ordinary ones of about the same worth, a way to win), plays it against itself, and measures how much of the
  score White takes, how many games are drawn, how long they last and how they end. If one side is winning too
  much it changes the army (a piece swapped for a stronger or weaker one, a pawn removed) and plays again, keeping
  whichever version is closer to even. A last test has a deeper search play a shallow one: a variant where the deeper
  search does not win clearly is a coin flip and is dropped. Only variants that pass are kept.
- **In the app**: each variant is a card with its balance numbers. *Play* opens the board against a bot (Easy,
  Medium, Strong, Maximum) with a guide to every piece and a diagram of how it moves; *Watch it play itself* replays
  a self-play game. *Design new variants* runs the designer here, in the background, and adds the keepers to your
  list (you can remove your own). The built-in ones are in `variants/`; yours are saved in `data/variants/`.
- To run the designer yourself: `python -m engine.variantlab design --count 6 --games 60 --rounds 3`.

#### The variant board

The game screen (`static/features/variantboard.js`) is the main board's own look on any board size: your board
colours, texture, frame and coordinates (inside, on every square, outside), your piece set (the new pieces keep their
colour glow and a small tag), pieces that slide, the knight-like ones hopping, captured pieces fading, drag and drop
or clicking (Settings, Moving pieces), dots, rings or tinted squares for the legal moves, the last move and a king in
check marked, the hill squares ringed, a promotion picker, the move and capture and check and end sounds, and the
players' cards with captured pieces, material and optional clocks.

- **Analysis**: `POST /api/variants/analyse` (`Searcher.rank` in `engine/fairy.py`) gives a position's score (White's
  point of view, mate as +-100), the mate distance, the depth and the best three moves. The board uses it for the
  evaluation bar, the list of best moves, the Hint (button or H; green arrow) and a label on every move (Best, Great,
  Excellent, Good, Inaccuracy, Mistake, Blunder, Miss, Obvious) judged by how much the move gave away against the
  engine's best. It analyses the newest position first, never while the bot is thinking, and answers are kept, so
  stepping through a game costs nothing.
- **Move list**: click any move, or use the arrow keys, Home and End, to look at an earlier position (the pieces slide
  back); *Play from here* carries on from it. F flips the board, Backspace takes back.
- **Switches** (Settings, Variant board): pieces slide, knight-like pieces hop, pieces lift, captured pieces fade, drag
  and drop, legal-move markers, last move, check glow, hill squares, coordinates, fairy badges, sounds, evaluation bar
  and its number, best moves, move labels (and whether the bot's moves get one), an always-on arrow, the engine's time
  per position, move list, captured pieces, piece guide, keyboard keys, clock and increment, and the least time the
  bot takes to move. Low power and Focus switch the heavy ones off.

### Spell Chess: chess with a hand of cards

Modes, *Spell Chess*: a game against any bot where both sides also hold spell cards. One card a turn, played before
your move and paid for with **Tempo** (2 to start, 1 more at the start of each of your turns, up to 6). You start
with three cards and draw one every third turn, up to five. The bot plays cards too.

| Card | Tempo | What it does |
| --- | --- | --- |
| Frost lock | 2 | An enemy piece can't move on their next turn |
| Aegis | 2 | One of your pieces can't be captured on their next turn (the shield follows it if it moves), and no mine can hurt it |
| Foresight | 1 | A gold arrow on your best move, and the line after it |
| Spyglass | 1 | A red arrow on what they would play if it were their move, and what it would cost you |
| Hourglass | 1 | +30 seconds on your clock (only with a clock) |
| Swap | 2 | Two of your pieces trade places (not the king or the queen) |
| Haste | 3 | After your move, move again (not if the first move gives check) |
| Ceasefire | 3 | They can't capture on their next turn |
| Blink | 3 | A knight, bishop or rook teleports to an empty square in your half |
| Time warp | 3 | Your last move and their reply are taken back |
| Reinforcements | 3 | A pawn you lost comes back on your second rank |
| Knighting | 4 | A pawn on the far half of the board becomes a knight |
| Sabotage | 5 | One enemy pawn is removed |
| Counterspell | 2 | Set face down: the next card your opponent plays fizzles (its Tempo is spent) |
| Mine | 2 | Hidden on an empty square: the first enemy piece to land on it, by a move or a card, is destroyed (a king or a shielded piece survives it) |
| Mirror | 3 | Cast a copy of the last card your opponent played |

- **Draft**: before a game you pick each card of your hand from three (or deal the rest at random).
- **Surge**: a capture or a check gives the side that made it a point of Tempo, so bold play pays for spells.
- **Traps**: Counterspell and Mine are played face down. The bot hides its mines where your best move would land, and sets
  its Counterspell when you have Tempo to spare.
- **Face down**: you are told that the bot played a card, but not which one, nor how many traps it has set or how much Tempo it holds. You see what
  changes on the board. After the game every card is turned up. Switch in Settings: *The bot's cards stay face down*.
- **Arrows and mines**: Spyglass and Foresight count the mines you know of, your own and those Scry shows you. A move that would only
  blow up is no threat.

- **Rules**: every board card is checked by python-chess on the server (`engine/cards.py`, `POST /api/cards/targets`
  and `/api/cards/apply`): no pawn on the first or last rank, no check given by a card, your own king never left in
  check. Rule cards (Frost lock, Aegis, Ceasefire) are kept by the app, and the bot is held to them through the
  engine itself (`only` in a `go` message: Stockfish, Lc0 and Tabula's own search then choose among the allowed
  moves). A rule never leaves a side without a legal move: if it would, it is lifted for that turn.
- **The board after a card**: the game goes on from the new position. The move list keeps everything before it,
  dimmed, with a note of what the card did. A card duel left before its end is offered back when you open Tabula
  again, cards, Tempo and rules included.
- **The bot's cards** (`POST /api/cards/bot`): it tries each card it can afford with a quick Stockfish search and
  plays the one that gains it the most for its cost, if it gains enough. With Haste it looks for the best pair of moves and then plays exactly
  those two. Stronger bots see more and waste less. Tests: `tests/test_card_bots.py`.
- **Switches** (Settings, Spell Chess): the game in the menu, the draft, Surge, traps and Mirror in the deck, the
  bot playing cards, legendary cards in the deck,
  the starting hand (3 to 5) and Tempo (0 to 4), card animations, card sounds, and the card log in the Game panel.

### Conquest: the war table

Modes, *Conquest*: a campaign on an island of about twenty lands, split between you and four bot houses.

- **The houses**: *The Tides* (the fish bots, Minnow to Marlin), *Skyborne* (the attackers), *Frost March* (the
  defenders and grinders) and *Shade Court* (Tabby, Echo, Tabula, Nemesis). Each holds a capital, guarded by its
  strongest bot, and its lands get stronger guardians the nearer they are to the capital. *The Wilds*, near your
  home, are guarded by the beginner bots.
- **A turn**: choose a land on your border (it has a glowing edge) and march on it. You play the guardian, as White,
  in a card duel (or plain chess, if *Battles are card duels* is off). Win and the land is yours; lose and you lose a
  point of **Resolve**; a draw changes nothing. Take a house's capital and all its lands swear fealty to you, and you
  get a point of Resolve back. Take all four capitals to win; run out of Resolve and the campaign is lost.
- **Raids**: from the third turn, some turns a house on your border marches on one of your lands (never your home).
  Defend it in a game (you play Black, with an extra minute) or give it up.
- **Perks** of the lands you hold, in every battle: *Forge* +1 Tempo (up to +2), *Library* a Foresight card,
  *Watchtower* a Spyglass card, *Shrine* a Time warp card, *Market* one more card in your hand, *Fortress* +1 minute on
  your clock (up to +2), *Harbor* march on any coastal land, *Capital* a legendary card.
- **The map** is made from a seed: every campaign has its own island, lands, names and perks. A battle left before its
  end can be played again from the war table; the campaign is kept in your browser.
- **Difficulty** (Settings, Conquest): *Squire* (weaker guardians, 7 Resolve, fewer raids), *Knight* (5 Resolve) or
  *Warlord* (stronger guardians, 3 Resolve, more raids). Also there: the clock in battles (3+2, 5+3, 10+5 or none),
  battles as card duels, raids, map animations and the names on the map.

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
| `python scripts/threecheck.py analyse positions.txt --csv out.csv` | analyse a set of three-check positions (`fen "..."` for one; `--seconds`, `--multipv`) |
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

**Stockfish's role is fenced off.** Stockfish is only used to score training positions and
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

### Shadow: the bot that plays like you

**Shadow** (picker → Signature bots, or **Play, Shadow**) learns from your own games: the ones you finished in
Tabula and your public chess.com and Lichess games brought in with **Games, Get your online games** (see *Your online
games* below), read from each site's open API (`engine/shadow.py`). It copies you three ways:

- **Your openings.** In any position you have been in during your first 15 moves, it plays what you played, as
  often as you played it.
- **Your level.** Maia gives the odds that players of each rating make each move; the rating whose odds best
  explain your moves after move 5 is the level Shadow plays at, mistakes included.
- **Your habits.** On top of Maia's odds at that rating, it leans towards the kinds of move you choose more often
  than other players of your rating (captures, trades, recaptures, checks, castling, pawn and wing-pawn moves,
  queen, king, minor-piece and rook moves, going forward or back), one weight per kind fitted to your moves by
  maximum likelihood with shrinkage. Play, Shadow shows only the habits your games really show (two standard
  deviations from a typical player of your rating).

It uses the clock like a person (as the tournament players do). To show how alike it is, Shadow is first built
from four fifths of your games and asked to guess your moves in the rest: in one player's 87 games (361 test
moves) it picked the exact move played 53% of the time, against 49% for plain Maia at the same rating. It relearns after each game you finish;
Maia's work on old positions is cached in `data/shadow`, so that takes seconds.

**Shadow's strength** (Play, Shadow, or Settings, Bots): from 400 weaker to 400 stronger than you, in steps of 100
(50 in Settings). Shadow keeps your openings and your habits, but Maia's odds come from your rating plus the offset,
and the choice among them is sharpened for a stronger Shadow (the odds raised to the power 1 + offset/800, so +400
makes it 1.5) or loosened for a weaker one, so it finds the good moves more or less often. On made-up odds the
expected quality of its move rose steadily from 0.32 at -400 to 0.83 at +400 (0.58 at your own level).

### Your online games: chess.com and Lichess

**Games, Get your online games** (`static/features/importer.js`, `engine/importer.py`). Give your chess.com username, your
Lichess username or both, choose how many of the newest games to take from each (100, 300, 1,000 or 2,000) and which
speeds (bullet, blitz, rapid, classical, daily), and press *Import games*. Both sites' public APIs are read in the
background; one site failing does not stop the other, and importing a site again replaces its games. Each site gets
a card (games, dates, your score, your rating there lately, the speeds) with *Remove*.

*Use them in*, each with its own switch:

- **Shadow**: your openings and habits from all your games, with *Rebuild Shadow* to take them in now.
- **Nemesis**: it studies them for the mistakes you keep making, with *Study them*.
- **Progress**: a source switch (*Tabula*, *chess.com*, *Lichess*, *All*), results by colour, by speed and by
  opening, and your rating on that site.

The games stay on your computer in `data/imported` and `data/shadow`. (The mistake puzzles do not exist yet; when
they do, they will use these games too.)

### The Play page as a site, with Google sign-in

`play_site.py` is Tabula's web site, for a free host: the board (next section) and, at `/play`, the Play page. `PUT_ONLINE.md` has the steps. On the Play page players may sign in with Google
(`engine/accounts.py`, `static/online/account.js`) to find their finished games, results and settings on every device. Guests
play and join by a link as before. In the page's Settings, Account: *Save my finished games*, *Same settings on every device*,
*Show my picture to the other player*, *Account button at the top*, and deleting the account. The Play page inside
Tabula has the same button, and there a name is enough: no password, no setup, everything kept on this computer. Google can be
connected too, with a client of your own (kept in `data/play/signin.json`); friends who come through your link play as guests. Tests: `tests/test_accounts.py`.

**Elo rating.** Everybody who is signed in has one rating for the whole Play page. Every finished game counts, against bots, friends and people from the lobby, in every
variant; games that were saved before there were ratings have been counted too, the oldest first. The number stands on the account button, beside the names at the
board and in the lobby; the account window shows its line, the best so far, and what each game did.

- You start at 1200. A game moves the rating by up to 40 points, and by up to 20 after your first 20 games. A "?" means it stands on fewer than ten.
- Each bot level has a fixed rating: 800, 1300, 1550, 1800, 1900, 2050, 2200 and 2400 where the browser's own engine plays (always on the site), and 1100, 1200, 1350,
  1600, 2500, 2800, 3050 and 3300 where an installed Stockfish plays. It stands beside the bot's level during a game.
- A guest counts as 1200, and the game for half. Two players on one screen don't count.
- Against a bot, a game with a hint, a move back or the easier drawback can't add points; a loss still counts.
- Removing a game from your list doesn't change the rating. A result that is taken back does.

One switch, in Settings, Account: *Elo rating*. Off: no ratings are shown and games you begin don't count. The arithmetic is in `engine/ratings.py`; the bots' ratings
were measured in standard chess with `tests/botelo.js` against Stockfish at known strengths, to about 100 points either way; levels 6 to 8 of the installed Stockfish
are estimates, and in the other variants a level can be stronger or weaker. Tests: `tests/test_ratings.py`.

### The board as a site: Stockfish in the visitor's browser

The web site shows the same board page as Tabula on your PC, `static/index.html`, with `static/site/` added. Stockfish runs there in
each visitor's own browser, so the server only hands out files. The smallest free one is enough, and nobody waits for somebody else's analysis.

- **On the site:** the bots from Pip to Echo, the Stockfish line from Minnow to full strength, Mr. Brilliant, your own bots and the
  ladder; analysis, hints, game review and the Spotter; puzzles, the trainer and the coach; Watch; the position editor and
  positions from a picture; every set, board and room, sounds and music. *Play a friend*, *Public lobby*, the games with cards and *Chess variants* lead to the Play page.
- **Only on the PC:** Tabula's own network and lc0 with the bots Tabula and Maestro, the personalities (Boa, Hawk, Tabby and the others), Shadow, Nemesis and the
  Novelty hunter, *Move for a rating*, *Why this move*, pressure and future sight, tournaments, the Three-check trainer, the card duel with heroes and quests, Conquest, the Variant
  lab, commentary and voices, and importing your online games.
- **Strength:** the browser's Stockfish has one core and a smaller network, so it sees less than the PC's in the same time. It is still far
  stronger than any human player. The bots held to a rating were set by matches against the PC's Stockfish at the same rating
  (`scripts/site_bots.js`). Pip to Echo are Tabula's network on the PC and Stockfish, held back, on the site: they keep their names and their places
  on the ladder, but they don't play the same moves.
- **Nothing is sent away.** Games, settings and progress stay in the visitor's browser. The one exception: positions with 7 pieces or fewer on the
  analysis board are looked up in Lichess's endgame tables. Switch in Settings, Analysis and review: *Endgame tables*.
- **Without a connection** a game against a bot goes on once the page has loaded.
- **Stockfish itself** is Stockfish.js 19, a separate program under the GPL and not in this repository. `python -m engine.site` fetches it when the site
  is built and checks it. The site hands it out unchanged at `/stockfish/`, with its licence and the way to its source code.

Try it here: `python play_site.py`, then http://127.0.0.1:8080. A new script in `static/index.html` has to be put on one of the lists in
`engine/site.py` (kept, fetched later, or only on the PC). Tests: `tests/test_site.py` and `node tests/site_engine.test.js`.

### The public lobby, and who is online

`engine/hall.py` and `static/online/hall.js`. On the Play page players post requests and accept them; the two then sit in an
ordinary room. The owner of the page (the Google account in `OWNER_EMAIL` on the site, the person at the computer inside Tabula)
sees who is online, invites anyone to a game, watches or ends games, removes people for a while or for good, and opens or closes
the lobby. Switches for players in Settings, Play: *Public lobby* and *Invitations from the owner*. `PUT_ONLINE.md` has the setup.
Tests: `tests/test_hall.py`.

**The host takes moves back.** In a game with a friend or from the lobby the owner has a *Take back* button that works at once: the game goes back to
their own last move, in every variant. In the games with cards the hands, Tempo, traps and rituals go back too, and the same cards are drawn
again. The other player sees the tag *Host* beside the name from the start, and a message each time. They can ask the host for a take-back of
their own, in card games as well. After a checkmate the host can still go back, but not after a resignation, or when the end has shown hidden
cards. Time that was used is gone. Switch in Settings, Play: *Take moves back as the host*. Code: `Room.host_back` in `engine/online.py`,
`_is_host` in `engine/play_server.py`. Tests: `tests/test_host.py`.

### Spellbook: six cards of your own choice

On the Play page, inside Tabula and on the site: against a bot, with a friend by a link, or through the public lobby. Before the game
each player chooses six different cards out of all 26, and neither sees the other's. The game and the clocks begin when both have
chosen. All six cards are in the hand from the first move, so nothing is drawn and nothing is left to luck.

- **Tempo** comes with the moves: 2 for every move, 1 more for a capture or a check, 1 more for a card on three turns in a row. White
  starts with 2, Black with 3, and nobody can hold more than 10.
- **One card a turn**, before the move. A card that was played rests for five of your own turns; a number on it counts them down.
- **What a card costs** depends on what it is worth:

| Tempo | Cards |
| --- | --- |
| 0 | Channel, Recall, Phalanx |
| 1 | Silence, Hourglass, Spyglass, Scry |
| 2 | Foresight |
| 3 | Ascend |
| 4 | Aegis, Frost lock, Siphon, Knighting |
| 5 | Ceasefire, Counterspell, Sabotage, Blizzard |
| 6 | Reinforcements, Rally |
| 7 | Banish |
| 8 | Swap, Mine |
| 9 | Blink, Time warp |
| 10 | Haste |
| as much as the card it copies | Mirror |

- **Some cards do a little more here** than in Spell Chess: Channel gives 3 Tempo and Siphon takes up to 3. Recall makes your last card ready
  again at once and gives 1 Tempo. Silence lasts two turns. Knighting works from your 4th rank, and Ascend turns a pawn on your 6th or 7th rank
  into a queen where it stands. Scry shows their deck, their Tempo and their traps until your next turn.
- **Against a bot** both sides have the same six cards: the ones you chose. The bot still doesn't know that you have them, and it can't use
  Foresight, Spyglass, Scry and Hourglass. *The bot brings your cards* in Settings, Cards, turns this off: then it chooses its own six.
- **The builder** (`static/online/decks.js`) shows every card with its cost, the average cost of the deck and what the deck lacks. *Auto deck* puts together
  another complete deck with every press: one of twelve plans, one or two big cards, something cheap, something to attack and something
  to defend with. There are six ready decks, and you can save your own.

**How the costs were found** (`tests/duel.js`): bots played thousands of games with random decks, and for each card the program worked out how often a
deck with it wins. A card that won too often got dearer, one that won too seldom got cheaper. In the last round, 717 games at the costs above, 20 of
the 22 cards bots can use lay between 45 and 55%, and Blizzard (44.6%) and Counterspell (43.2%) just below, with about 3 points of chance either way. The
five turns of rest were measured too, 1,500 games each: with a rest of only one turn 12 of the 22 stayed in that range and Silence won 79%.
Decks from the *Auto deck* button won 59% of 863 games against random decks. Bots don't
play Foresight, Spyglass, Scry and Hourglass, so those four are priced by reasoning. The referee and the page have the same table
(`DECK_COST` in `engine/spells.py`, `DECK` in `static/cardset.js`), and a test compares them.

Switch in Settings, Cards: *Spellbook*. Tests: `tests/test_decks.py`, `node tests/decks.test.js`.

### Five more games with cards

All of them against a bot, with a friend by a link, through the public lobby and on the analysis board, each with its own switch in Settings,
Cards. The numbers are in `GAMES` in `static/cardset.js` and in `engine/spells.py`.

**Draft Chess.** Sixteen open cards lie between you, cheap ones and dear ones. You take turns: one, two, two, and so on, until each has six. A card
that one takes is gone for the other, and both see every pick. There are 30 seconds for a pick. After that the rules of Spellbook apply.
Picking well matters: the bot's picks won 66% of 700 games against random ones.

**Hidden Hand.** Spellbook with a seventh card for both: the Bluff. It costs nothing and does nothing, but the other side is told that you played a
card. After a card that leaves no trace on the board they may call it, if they have 3 Tempo. Was it a Bluff, 3 Tempo go from you to them. Was
it real, they pay you 3, and still don't learn which card it was. A Bluff that nobody calls brings 2 Tempo.

**Sacrifice Chess.** Once a game, from your sixth turn on, you may give up a piece of your own before your move, and one of your cards comes back
stronger, even one that rests:

| You give | The card |
| --- | --- |
| a pawn | costs 6 Tempo less |
| a knight or a bishop | is free, and works twice if it costs 6 or less |
| a rook | is free and works three times, a dearer one twice |
| the queen | is free and works four times, a dearer one three times |

Haste works twice at most, Counterspell once. In the turn of the offering your moves can't capture. While you are in check the altar waits.
Three points behind or more, the card works once more.

**Ritual Chess.** Six rituals of your own choice out of 14, and no Tempo. Before your move you tie a ritual to one of your pieces on your third rank or
further. It charges for two to six of your turns, on a pawn one more, and only while the piece stays there. You release it at the start of any
later turn. The other side sees that the piece glows and for how long, not which ritual it is. If they take the piece, the ritual is broken. Two
can charge at a time, and what was released or broken rests for five turns.

| Turns | Rituals |
| --- | --- |
| 2 | Aegis, Frost lock, Ceasefire, Ascend, Blizzard |
| 3 | Sabotage, Knighting, Reinforcements, Rally, Time warp |
| 4 | Swap |
| 5 | Banish, Blink |
| 6 | Haste |

**Curse Chess.** You both have the same five curses and hide them on empty squares of the ranks 3 to 6: one before the game, more of them before your
moves, two at a time. The first enemy piece that lands there is struck. The other side only knows on which file a curse lies. Every curse has a
way out, a king breaks any of them, and a piece carries only one:

| Curse | What it does | What breaks it |
| --- | --- | --- |
| Stone | can't move for 3 turns | another own piece steps next to it |
| Doom | crumbles after 3 turns | it captures or gives check |
| Toad | is a pawn for 6 turns | it captures |
| Shame | can't capture for 6 turns | it goes back to its own first two ranks |
| Rage | must capture whenever it can, for 5 turns | its first capture |

**How they were balanced:** the same way as Spellbook, with `node tests/duel.js --kind ritual` (or `curse`, `hidden`, `altar`, `draft`): the turns of
the rituals and the length of the curses were changed until each lay close to 50%. In the last round of Ritual Chess (700 games) all 14 lay between 42 and 55%; the five curses
lay between 44 and 56% (134 games). Tests: `tests/test_more_games.py`.

### What the other side sees of your cards

The same in every game with cards: the other player is told that you played a card, but not which one. Your Tempo, your traps and
how many there are, and a shield they have not run into yet, are never sent to them. They see what changes on the board and have to
work out the rest. When the game is over, every card is turned face up.

### Spell Chess on the Play page

Choose *Spell Chess*, then a bot, *With a friend* for a link, or *Public lobby*. The server is the referee (`engine/spells.py`,
`static/online/spells.js`). It differs from the card duel in Modes: no heroes, decks or draft, and no Time warp card. Moves can be taken
back against a bot, and between two people only when the host of the page is one of them, because it can show what was hidden. Switches in Settings, Cards: *Spell Chess*, and how
each card is shown. Tests: `tests/test_spells.py`.

### Bots and analysis for the games with cards

The rules of all these games exist a second time in the browser (`static/online/cardplay.js`, `static/online/cardgame.js`), for the bots and the
analysis. A bot thinks about a card and the move after it together, and with Haste about both moves; it knows only what a player in its
place would know. `tests/test_decks.py` and `tests/test_more_games.py` play random games in both and compare every position. Change both.

Every finished game on the Play page can be reviewed, in every variant: each move gets its label and a badge on the board, with the best
move, the accuracy of both sides and a graph. In the games with cards every card is judged too, and what the best card would have been
(`static/online/review.js`, `static/online/cardreview.js`). *Analysis* opens a free board for any variant; for the games with cards you
also choose the hands. Games with cards are saved to an account like all the others.

### Double Agent: one of their pieces works for you

On the Play page, inside Tabula and on the site: against a bot, with a friend by a link, through the public lobby, or two players on one screen. Chess, with one
secret on each side.

- **Recruit.** Before the first move both players secretly choose one enemy knight or bishop. It plays for the other side until you turn it. In a game with a
  friend you have 60 seconds, then the choice is random.
- **Turn it**, once in a game, instead of a move: your spy changes to your colour where it stands. It must stand on your half of the board. Once one spy has
  turned, the other one may turn anywhere. Turning can't give check, and your king must be safe afterwards; it may get you out of a check.
- **Accuse**, once in a game: on your turn, and not in check, name one of your own knights or bishops on their half as the traitor. Right: it stays yours and
  you still move. Wrong: you lose the turn.
- There is no checkmate or stalemate while your spy can still turn. If you capture your own spy, it is lost.
- **Beside the board** you see your spy and whether it can turn, and your own four suspects with their squares. A small mask on the board, which only you see, marks
  your spy.
- **At the end** both spies are shown. The review knows them and judges turning like any other move. On the analysis board you choose both spies yourself.
- **Bots** don't know your spy. From level 3 on they suspect their own pieces by how you have played, like a person would, and may accuse one.

Switches in Settings, Play: *Double Agent*, *Your suspects*, *How suspicious each one is*, *Mark your spy on the board*, *Ask before your spy turns*, *Show turns and
accusations over the board*. The rules are in `engine/agents.py` (referee) and `static/online/vengine.js` (browser); `tests/agent.js` lets bots play each other.

### Drawback Chess: a secret rule for each side

On the Play page, inside Tabula and on the site: against a bot, with a friend by a link, through the public lobby, or two players on one screen. Each side has a
drawback, a rule that binds only that side, and the other side doesn't know it until the game is over.

- **To win, take the king.** There is no check and no mate. You lose when you have no legal move, and some drawbacks add another way to lose. A
  king that has just castled can still be taken on the square it left or passed, in the very next move. Three times the same position, fifty moves
  without a capture or a pawn move, or only the two kings left: a draw.
- **You choose one of three** before the game. The three have the same weight, so they are of similar difficulty. Squares that your own drawback forbids get a small cross
  while you hold a piece.
- **Handicap.** Each side takes *None*, *Light*, *Medium* or *Heavy*, in the lobby and again before a rematch. The stronger player takes the heavier one. Both
  players see the weights, never the drawback. At least one side must have one.
- **Detective.** A tab beside the board lists what the other side could still have. A move that a drawback would have forbidden crosses it out, and tells you which move it was.
- **At the end** both drawbacks are turned face up. The review judges every move by the rules both sides really had, with a badge on every move, and says when a
  piece was only safe because of the other side's drawback. On the analysis board you choose both drawbacks yourself.
- **Bots** don't know your drawback. From level 5 on they keep the same detective's list as you, and count on a drawback only when it is the last one left.
- The host can take moves back during the game, as in every other game, but not once the drawbacks have been shown.

Switches in Settings, Play: *Drawback Chess*, *Detective*, *Show what your drawback forbids*.

| Weight | Drawback | What it says |
| --- | --- | --- |
| Light | Gentle Knights | Your knights can't capture. |
| Light | Humble Pawns | Your pawns may only become knights. |
| Light | Last Tower | You lose when both your rooks are gone. |
| Light | Late Riser | Your queen can't move in your first ten moves. |
| Light | Love Story | You lose when your queen is taken and you have no other. |
| Light | Night Queen | Your queen may only move to dark squares. |
| Light | Patient Pawns | You can't move a pawn in two of your moves in a row. |
| Light | Small Steps | Your pawns can't move two squares at once. |
| Light | Stiff Queen | Your queen can't move diagonally. |
| Light | Strength in Numbers | You lose as soon as they have two men more than you. Every pawn and every piece counts as one. |
| Light | Tired Bishops | Your bishops move two squares at most. |
| Medium | Blunt Towers | Your rooks can't capture. |
| Medium | Clean Hands | Your queen can't capture. |
| Medium | Cursed File | You can't move to the d-file. |
| Medium | Ever Onward | Your pieces can't move backwards. |
| Medium | Harmless Pawns | Your pawns can't capture. |
| Medium | Haunted Centre | You can't move to d4, e4, d5 or e5. |
| Medium | Home Guard | You may only capture in your own half of the board. The king may be taken anywhere. |
| Medium | Knights First | As long as you have a knight, only your knights may capture. |
| Medium | No Sidestep | Your rooks and your queen can't move sideways. Castling is allowed. |
| Medium | One Bite at a Time | You can't capture in two of your moves in a row. |
| Medium | Panic | When your king is attacked and can move, it must move. |
| Medium | Peaceful Bishops | Your bishops can't capture. |
| Medium | Respect | You can't capture a piece that is worth more than the one that takes it. Only the king may always be taken. |
| Medium | Short Sight | You can't capture anything that is more than two squares away. |
| Medium | Tired Rooks | Your rooks move two squares at most. |
| Medium | Too Proud | Only your pawns may capture pawns. |
| Heavy | Contrary | You can't move the kind of piece that they have just moved. |
| Heavy | Every Other Move | You may only capture in every second move of yours: your 2nd, 4th, 6th and so on. |
| Heavy | Fear of the Edge | You can't capture on the edge of the board. |
| Heavy | Homebody | Your king can't move, and you can't castle. |
| Heavy | Horse Lover | You can't capture knights. |
| Heavy | No Revenge | When they capture one of your pieces, you can't take back on that square in your next move. |
| Heavy | Paper King | You lose as soon as an enemy piece stands next to your king. |
| Heavy | Restless | You can't move the same piece twice in a row. |
| Heavy | Royal Walk | In every fourth move of yours the king must move, if it can. |

**How the weights were found** (`tests/bent.js`): bots played about 5,600 games, first each of 41 drawbacks against a side with none, then each against those
near it in strength, and the finished groups against each other. Five drawbacks were left out, because a side that had one hardly ever won. In 160 games
each, a light drawback scored 35% against none, a medium one 22% against a light one, and a heavy one 20% against a medium one, all with about 4 points of doubt.
So one step of handicap is a lot. Two sides of the same weight came out between 44 and 53%. Inside a group the drawbacks are not exactly equal: among the light ones
the hardest and the easiest are about 130 rating points apart, in the other two groups about 250. When the search of the bots was improved, 700 new games gave the same order.
These are bots, who play a drawback without forgetting it; between people the differences may be smaller or larger.

The rules exist twice, in `engine/drawbacks.py` (the referee) and `static/online/vengine.js` (class `Bent`, for the bots and the analysis); names and texts are in
`static/online/drawbacks.js`. `tests/test_drawbacks.py` plays random games through both and compares every position. Change both.

### Minefield: a new mine every two moves

Another variant with spell cards on the Play page: against a bot, with a friend or through the public lobby. Both players start with a Mine and get
another every two moves for the whole game. There is no Tempo: every card is free, one a turn, and there is no limit to the
mines on the board. A spell card is drawn every third turn as well, up to four besides the mines. It is `MineGame` in
`engine/spells.py`; everything else is as in Spell Chess. Switch in Settings, Cards: *Minefield*.

A mine goes off under any enemy piece that lands on it, also one that Blink, Reinforcements, Rally or Ascend puts there, and under the
rook in castling. A king kicks it away, a shielded piece survives it, and it doesn't go off under a piece that covers a king. The
browser's engine knows these rules too (`Mined` in `static/online/vengine.js`), so the arrows of Spyglass and Foresight count the
mines you know of. Change both and compare them: `tests/test_mines.py`.

### The whole of Tabula on a link

`Share Tabula.bat` puts what `serve.bat` runs on a link that anybody can open: the board, the engines and bots, analysis, puzzles,
voices, the modes and the Play page. It starts Tabula if it isn't running, and works for as long as its window is open and the
computer is on.

- **Visitors** need no password. Their games and settings stay in their own browser, and each has tournaments and commentary of their own.
  They use this computer's engines, so there is a limit to how much one visitor, and all of them together, can have running: a search
  ends after a minute and an endless analysis after three.
- **What stays yours:** imported games, Shadow and Nemesis (both made from your games), your tournaments, the usage meter, your API keys
  with the AI commentator and the voices that need them, the power level, designing variants, hunting novelties, and everything about
  the desktop app. Finished games of visitors are not used for training.
- **You**, away from home: open the link with `/share/owner` at the end and type the password from `data/share/password.txt`. Then the link gives you nearly everything
  you have at the computer. After five wrong passwords one waits 15 minutes. Change the password in that file and start again: every sign-in ends.
- **Only at the computer itself:** adding or removing API keys, installing voices or models, the desktop app's options, and quitting.
- **The Play page** of the link has a lobby and rooms of its own. A friend who comes by the link meets you there, not on the Play page
  inside Tabula or on the hosted site.
- **Only for people with the password:** `python tabula.py share` without `--open`.
- **The link** comes from [Tailscale](https://tailscale.com) Funnel when it is installed and signed in: free, and the address stays the same. Without it
  Tabula tries Cloudflare's free quick tunnels, which give a new address each time and are sometimes out of order.
- Settings and games are kept in each browser for each address, so the link begins with the defaults. *Settings, Presets and backup*
  has *Export settings file* and *Import a file* to carry your setup over.

It is `engine/share.py` (the door) and `engine/visitors.py` (what a visitor may do: whatever isn't named there is refused). Tests:
`tests/test_share.py`, `tests/test_visitors.py`.

**Always on, without your computer:** `hosting/setup.sh` puts all of it on an Ubuntu server with one command, such as Oracle Cloud's
free one. The steps are in `PUT_ONLINE.md`, section 3. Several people share one Stockfish, there and here: moves are served in the order they were
asked for, and an endless analysis gives way to somebody waiting for a move (`tests/test_many_players.py`).

### Odds games and boards set up by hand

Positions set up by hand can have more material than a normal game allows (twelve pawns, five queens, more than 32
pieces). The official Stockfish refuses them, so Tabula keeps a rebuilt Stockfish 19 for them in
tools/stockfish19big (the same engine and network with those limits lifted; tools/stockfish19big/README.txt and the
patch next to it say exactly what changed). Every normal position still goes to the official build; on normal
positions the two search identically. Without the rebuilt one, such boards go to Leela or the neural engine.
Crazyhouse and Bughouse games (dropped pieces) are still refused at import.

### The AI commentator (Ollama)

Settings → Commentary → *Who commentates*: **The AI champion** (the default) or **Sam and Riley**. The champion is one
voice at the microphone, a former world champion talking the game through, and nothing it says is a stored
sentence: every remark is written on the spot by a language model running on your own computer
([Ollama](https://ollama.com), free, offline). It is told only the facts of this game: who is playing (each bot's
style and arena record, or you), the event and the tournament standings, the moves so far, the opening, how the move
was judged, Stockfish's evaluation and main line after it, loose pieces, each side's plans, the clock, and what it
has already said. A remark that names a move that is not in those facts is thrown away, so it cannot talk about
moves that never happened. The booth still decides *when* there is something to say; the champion decides *what*.

**Ask the commentator**: the *Ask* button under the moves (or the C key) makes the commentator talk about the
position on the board at that moment, in any game or on the analysis board, and says it aloud (switches for the
button, the voice and the key in Settings, Commentary). With Sam and Riley, Sam answers.

**Online commentators, free, with no switching** (Settings, Commentary, *The AI commentator*): paste free API keys for
any of GitHub Models (GPT-4.1 and GPT-4o with any GitHub account), Google Gemini, Cerebras, Groq, SambaNova, Mistral,
NVIDIA and OpenRouter, several keys per provider if you like (engine/llmpool.py). Tabula checks each key with its
provider, reads which models it offers and ranks them by how good they are at this job; every remark then goes to
the best model that is free at that moment. When one reaches its free limit (per minute or per day) it rests for
as long as the provider says and the next best answers, so the more keys you add, the less it ever runs out. Keys
stay on this computer (data/champion_keys.json), never go back to the page, and only ever go to their own provider.
Ollama on this computer is the last resort (a switch), then Sam and Riley.

*Grey arrows* (a switch): while a remark is shown or said, the moves it names are drawn on the board in grey, in
the order they are said, matched against the engine's lines, the threat and the move just played, so only real moves
get an arrow.

What the champion is told, for each remark: the players (styles, records), the event and standings, the moves so
far, the opening, how the move was judged and how the winning chances moved, Stockfish's three best moves with their
lines, the threat (what the side that moved would play next if it could), what the move does on the board (captures,
checks, forks, pins, loose pieces, sacrifices, passed pawns), king safety, material, each side's plans, the clock,
and what it already said. Its brief asks for what a world-class commentator gives: the idea behind the move, one
concrete line said in words, why one side is better in human terms, the threat, the people and the clock. *How long
the champion talks*: Short, Normal or In depth.

Setup: install Ollama and open it; then in Settings → Commentary press *Download* for **Qwen 2.5 7B** (4.7 GB, the
best lines; wants about 8 GB of free memory) or **Llama 3.2 3B** (2.0 GB, quicker on a modest laptop). Any other model
you have in Ollama works too. *Ask about the position on the board* tries it at once. You can give the champion a
name, choose how long it talks, and whether it may speak to you directly when you are the one playing. Its voice is
*The AI champion* in Settings → Voices. A remark takes a few seconds to write, so in a fast game it comments on the
moments that matter and lets the small ones go. Without Ollama, Sam and Riley fill in and a notice says why.

### The usage meter

Under Engines in the menu a chip shows how much of the online services' free allowance is used today: a small
bar for the fullest one (green, amber past 60%, red past 85%) and the number of answers. Click it for everything
(`static/features/usage.js`, `GET /api/usage`, counted by `engine/usage.py` in `data/usage.json`): totals for the
day; every AI commentator service, key (masked) and model with answers, failures, tokens, time per answer, the last
error, and what is left of its limit (the service's own figure from its reply headers where it sends one, such as
Groq and Cerebras, otherwise "about" what its free tier allows); which keys are resting and when they are back; the
voices (Microsoft's lines and characters, Orpheus and Gemini against their small limits); and the last 14 days.
Settings → Commentary: *Usage meter under Engines* and *Warn when a free limit is nearly used*.

### Voices: online, when Voicebox is not running

Settings → Voices → *Voices from*: **Best available** (the default) uses Voicebox when its app is running and
online voices when it is not; **Online voices** always uses them; **Voicebox only** and **This computer** as before.
The server tries a list of voices for every line and the first that works speaks (`engine/cloudvoice.py`):

- **Microsoft's voices** (the ones Edge reads pages aloud with, through the `edge-tts` package): free, no key, no
  daily limit, 28 English voices in Settings. *Online voices → Install* adds the package with one click (or
  `pip install edge-tts`). Each part starts with the voice nearest to its Voicebox one (Sam: Ryan, Riley: Ava, the
  move reader: Andrew) and can be changed. It is unofficial: if Microsoft changes it, the computer's voice speaks.
- **Orpheus on Groq** and **Gemini**: more human still, with the keys added for the AI commentator. Their free
  tiers are small (Orpheus about 100 lines a day, 200 characters a request; Gemini about 10 lines a day), so they
  speak only for the AI champion: *The AI champion's voice* → **Best free** (Orpheus, which answers in about a second),
  **Gemini first**, **Orpheus**, or **Like the others**. A key that reaches its limit rests and Microsoft's voices
  take over. The champion's mood goes with the line ("[excited]" for Orpheus, "Say this with excitement" for
  Gemini).
- Every line is kept in `data/voicecache` like Voicebox's, so a line said before plays at once.

### Voices: Voicebox

Everything Tabula says out loud (Sam and Riley, *Read moves aloud*, the piece voices, on the board page and on the
big screen) can speak in natural voices made on your own computer by [Voicebox](https://voicebox.sh), a free,
open-source voice studio. Install it, start it, and download the Kokoro model in Voicebox → Models (82 MB, quick on
any computer); Qwen sounds richer but wants a strong computer or a graphics card.

Settings → Voices (`static/voicebox.js`, `engine/voicebox.py`):

- *Voices from*: **Best available** (the default: Voicebox, then online voices), **Voicebox only**, **Online
  voices** or **This computer**. The section says whether Voicebox was found
  (and how many voices it offers) or why not; *Check again* after starting it. Its address can be changed if it
  listens somewhere else than `http://127.0.0.1:17493`.
- *Who speaks in which voice*: Sam (George, a British man, by default), Riley (Heart, an American woman), the move
  reader (Michael) and the piece voices (a different voice for each kind of piece, or one for all). Every English
  preset of every engine you have is listed, and your own Voicebox voices first: a voice you cloned of yourself or
  a friend, or one you designed from a description. *Try* says a sample line.
- *A different voice for each bot* (Settings, Voices; off by default): when *Read moves aloud* is on, each bot reads its own move in a
  voice and pace of its own, so you can tell who is playing by ear. The cast is hand-picked (Pip bright and quick,
  Atlas slow and low, Shadow in your own move-reader voice), none of them Sam's or Riley's voice; bots you made
  yourself and the named players get a steady voice of their own from their names. *Each bot's voice* lets you hear
  any bot, pick another voice for it, *Shuffle the voices* or go back to the cast. Without Voicebox each bot keeps
  its own pitch and speed in the computer's voices. Off: every move is read by the one move reader.
- *Say it with feeling*: Riley speeds up when excited, Sam slows down when bored, and engines that take a direction
  (Qwen) are told the mood ("excited and energetic, like a sports commentator at a big moment").
- *Make lines ahead*: a commentator's line is made the moment it is written, so it is usually ready when its turn
  comes.

The page asks Tabula's server, which asks Voicebox's OpenAI-compatible endpoint (`POST /v1/audio/speech`; Voicebox
turns away requests that come straight from web pages). Every line made is kept in `data/voicecache` (the newest
300 MB), so a line said before plays at once. If Voicebox is not running, a line is not ready within eight seconds,
or a voice fails, that line is read by the computer's own voice instead; a line that has gone stale meanwhile is
dropped, as before. Only Voicebox's HTTP API is used, none of its code.


On Windows, Voicebox can fail with `[Errno 22] Invalid argument` on a file inside `~/.cache/huggingface/hub`: Windows
makes the shortcut the model cache keeps for each file but then refuses to open it. Tabula fixes this on its own: when
a line comes back with that error and the path is a shortcut inside a Hugging Face cache, it puts a real copy of the
file there and asks again. (Voicebox's own model download can hit the same error; replacing the shortcut with a copy of
the file in `blobs/` and pressing Retry gets past it.)

If the voices sound scratchy or distorted: the audio Voicebox sends is clean (24 kHz, 16 bit, nothing clipped), but its
S and SH sounds can come out several times louder and harsher than the words around them, which sounds like distortion
on small speakers. Settings, Voices has *Smooth harsh S sounds* (Off, Gentle, Strong: a de-esser that squeezes the band
above about 5 kHz only when it jumps out, and Strong also softens the very top) and *Keep every word at an even level*
(a limiter). They work on each line as it plays, on the board page and on the big screen, so nothing has to be made
again. The page needs one click before a browser lets it process sound; until then a line plays as it is.

The default is **Auto**: each line is measured as it arrives (how loud its hissing sounds are against its spoken sounds;
clean lines come out around 0.4 to 0.8, the ones that crackle at 1.1 or more) and only the harsh ones are cleaned, Gentle
from 0.8 and Strong from 1.1. *Auto: how early it steps in* moves those two points. **Settings, Voices, Check the sound**
says a line full of S sounds in Sam's, Riley's, the move reader's and a piece's voice, shows how harsh each came out and
lets you hear it; *Sounds harsh* and *Sounds dull* nudge the cleaning one step and say the line again, *Reset* goes back to Auto.

### Sound

The **Wooden board** pack (the default) is weighted wooden pieces on a wooden board: several takes of every
sound (a move, a capture's clack then the piece set down, castling's two pieces, check, a premove's light
touch, an illegal move's dull thud, the low-time clock ticks), each played a touch higher or lower and louder or
softer, so no two moves sound the same. **Tournament** is plastic pieces on a roll-up vinyl board (duller and
shorter), and **Marble** is stone pieces on a stone board (brighter, with a short ring); Settings → Sound
switches between them. Promotion, great and brilliant moves, and the start and end of a game use the piano.
All of it is synthesised from physical models by `scripts/make_sounds.py` (wood, plastic and stone modes and
damping, felt and contact, a small room; a concert grand in three loudness layers: strings with stretched
partials, unisons a fraction of a cent apart, a two-stage decay, harder hammers for louder notes, the action's
knock; a felt piano; an FM electric piano; a plucked harp; a music box's steel comb; and the room, hall and
cathedral echoes), rendered to `static/sounds`;
`static/features/audiokit.js` plays them.

The **Sound studio** (Settings → Sound → Open the Sound studio, or Sound in the menu) shapes every board
sound:

- **Presets**: Club, Tournament hall, Blitz, Quiet night, Marble palace and Heavy pieces, and your own.
- **The board**: sounds on or off, the volume, the set (wood, tournament plastic, marble, or the synthesised
  Classic, Soft and Arcade), and "Hear a few moves" to hear yours and your opponent's across the board.
- **Every sound**: each of the 13 sounds on or off, its own volume (0 to 200%), and a button to play it.
- **Character**: pitch; tone (darker or brighter); variety (how different each take is, down to the same take
  every time); piece weight (a queen lands low and heavy, a pawn light and higher); and stereo (a move on the
  a-file comes from the left, the h-file from the right, as you sit).
- **Your opponent's moves**: their own volume and pitch, and their own board set, so you can tell their moves
  from yours without looking.
- **Room**: dry, a room, a hall or a cathedral, and how much of it.
- **Check, clock and flourishes**: a small bell on check, the low-time warning, a tick every second of your
  low time, and the flourishes for brilliant moves, promotion, the start and the end (piano, chimes or none).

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
  human.py             Move for a rating, fast: the Maia helper, the queue, answers on disk, openings prepared
  maia_worker.py       the helper process that runs Maia for the server
  obvious.py           obvious moves: recaptures, mate, free pieces, the only move, what every rating plays
  styles.py, cat.py, nemesis.py, novelty.py, drawbot.py
                       the personalities, Tabby, Nemesis and the Novelty hunter
  power.py             Settings > Performance: how much of the computer Tabula may use
  threecheck.py        the three-check variant: rules, Tabula's own engine, Fairy-Stockfish, position sets
  pressure.py          pressure (the chance a human goes wrong), future sight's likely line, the game landscape
  voices.py            piece voices: what each piece says about its life
  humanbot.py          tournament opponents up to 2000: Maia at their rating, with a human's use of the clock
  shadow.py            Shadow: your openings, your level and your habits, learned from your games
  usage.py             the usage meter's counts: calls, failures and limits of every online service, by day
  cloudvoice.py        online voices: Microsoft's (edge-tts), Orpheus on Groq, Gemini; the first that works speaks
  cards.py             Spell cards: the card rules (python-chess), Foresight/Spyglass and the bot's choice of card
  share.py             the whole of Tabula on a link: the door, passing everything on, Tailscale or Cloudflare
  visitors.py          what somebody without the password may do on that link
  spells.py            the games with cards on the Play page (Spell Chess, Minefield, Spellbook, Draft, Hidden Hand, Sacrifice, Ritual, Curse): hands, Tempo and traps, kept by the server
  drawbacks.py         Drawback Chess: the drawbacks, their weights, and the referee
  agents.py            Double Agent: the spies, and the referee
  ratings.py           the Elo rating of signed-in players
  site.py              the board as a web site: its page, its files, and Stockfish for browsers
server.py, static/     web app (features in static/features/; the interface itself: features/shell.js, shell.css and finish.css)
play_site.py           the web site: the board with static/site/ (Stockfish in the visitor's browser) and the Play page
tests/                 test_phase1..7 (original) + test_fast_paths + test_search + test_signature + test_threecheck + test_pressure + test_tournaments + test_shadow (+ tourcore.test.js, node)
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

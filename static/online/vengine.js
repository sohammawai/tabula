/* The variants engine: the rules of all nineteen variants, and a search that plays and analyses them.
   Runs anywhere JavaScript does: in the page (instant moves, premoves), in a Web Worker (analysis, hints, bots) and in Node
   (the tests, which play thousands of positions against the server's own rules in engine/variants_rt.py).

     VEngine.start("atomic", fen?)      a position
     pos.legal()                        the moves, as the server writes them: "e2e4", "e7e8q", "N@f3", "e2e4,d5" (Duck Chess)
     pos.play("e2e4")                   makes a move (throws on an illegal one)
     pos.san("g1f3")                    how the move is written
     pos.over()                         null, or { winner: "w" | "b" | null, why }
     new VEngine.Search(pos).run({ ms, depth, multipv, onInfo })      the lines, best first, from the mover's side
     VEngine.start("standard", fen, { w: ["e4"], b: [] })             chess with mines on the board (Spell Chess, Minefield)
     VEngine.start("standard", fen, { curses, hexes, hints })         chess with curses: Cursed below (Curse Chess)
     VEngine.start("drawback", fen + " gentle:-")                     Drawback Chess, White with a drawback: Bent below
     VEngine.start("agent", fen + " g8:-")                            Double Agent, White's spy is the knight on g8: Agent below
     VEngine.start("standard", fen, { rites })                        chess with pieces that carry a ritual: Bound below (Ritual Chess)
     run({ twice: true })                                             two moves in a row (Haste): the lines begin with the best pair
     run({ twice: 3 })                                                three more after the first one (Sacrifice Chess)
     run({ bind: { frozen: ["d8"], shield: ["e5"], calm: true } })    what a card forbids in the move after this one

   Squares are 0..63 (a1 = 0, h8 = 63). A piece is its type (1..8) plus 16 for Black; 9 is the duck. */
(function (root, make) {
  const E = make();
  if (typeof module !== "undefined" && module.exports) module.exports = E;
  else root.VEngine = E;
  // as a worker: one job at a time (the page ends the worker to stop a job)
  if (typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope) root.onmessage = e => E.serve(e.data, m => root.postMessage(m));
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, F = 7, A = 8, DUCK = 9, BL = 16;
  const LETTER = " PNBRQKFA";
  const MATE = 30000, INF = 32000, MAXPLY = 100, WIN = MATE - 400;
  const FILES = "abcdefgh";
  const name = s => FILES[s & 7] + ((s >> 3) + 1);
  const square = t => FILES.indexOf(t[0]) + (t.charCodeAt(1) - 49) * 8;

  // ---------------------------------------------------------------- the variants, as switches
  const VARS = {
    standard: {}, blindfold: {}, nocastle: { fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1" }, chess960: { c960: 1 },
    crazyhouse: { drops: 1 }, "3check": { checks: 1 }, koth: { hill: 1 }, duck: { duck: 1, free: 1 }, fog: { free: 1 }, drawback: { free: 1, secret: 1 }, agent: { agent: 1 },
    atomic: { atomic: 1 }, racing: { racing: 1, fen: "8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1" },
    horde: { horde: 1, fen: "rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1" },
    giveaway: { anti: 1, fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1" },
    torpedo: { torpedo: 1 }, sideways: { side: 1 }, captureany: { own: 1 }, chaturanga: { chat: 1, fen: "rnakfanr/pppppppp/8/8/8/8/PPPPPPPP/RNAKFANR w - - 0 1" },
  };
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  // ---------------------------------------------------------------- tables
  const steps = list => Array.from({ length: 64 }, (_, s) => Uint8Array.from(list.map(([x, y]) => [(s & 7) + x, (s >> 3) + y]).filter(([x, y]) => x >= 0 && x < 8 && y >= 0 && y < 8).map(([x, y]) => y * 8 + x)));
  const LINES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];            // 0..3 straight, 4..7 diagonal
  const KNIGHT = steps([[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]), KING = steps(LINES);
  const FERZ = steps(LINES.slice(4)), ALFIL = steps([[2, 2], [2, -2], [-2, 2], [-2, -2]]);
  const RAY = Array.from({ length: 64 }, (_, s) => LINES.map(([dx, dy]) => { const r = []; let x = (s & 7) + dx, y = (s >> 3) + dy; while (x >= 0 && x < 8 && y >= 0 && y < 8) { r.push(y * 8 + x); x += dx; y += dy; } return Uint8Array.from(r); }));
  const PAWNHIT = [steps([[-1, 1], [1, 1]]), steps([[-1, -1], [1, -1]])];                          // what a pawn on s attacks, by colour
  const between = (a, b) => { for (const r of RAY[a]) { const k = r.indexOf(b); if (k >= 0) return r.subarray(0, k); } return new Uint8Array(0); };
  const near = (a, b) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3))) <= 1;

  // random numbers for the position's fingerprint (the same in every run)
  let seed = 0x2F6E2B1;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
  const Z = n => { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = rnd(); return a; };
  const Z1 = Z(32 * 64), Z2 = Z(32 * 64), ZT1 = rnd(), ZT2 = rnd(), ZE1 = Z(64), ZE2 = Z(64), ZC1 = Z(64), ZC2 = Z(64), ZP1 = Z(2 * 6 * 20), ZP2 = Z(2 * 6 * 20), ZK1 = Z(8), ZK2 = Z(8), ZM1 = Z(128), ZM2 = Z(128);
  const ZH1 = Z(1024 * 64), ZH2 = Z(1024 * 64), ZL1 = Z(20 * 64), ZL2 = Z(20 * 64), ZR1 = Z(4 * 64), ZR2 = Z(4 * 64);

  // ---------------------------------------------------------------- piece values and squares (middlegame, endgame)
  const VALUES = {
    std: { mg: [0, 88, 330, 345, 490, 970, 0, 170, 120], eg: [0, 112, 305, 325, 540, 960, 0, 190, 110] },
    crazyhouse: { mg: [0, 100, 250, 245, 320, 560, 0, 0, 0], eg: [0, 110, 250, 245, 330, 580, 0, 0, 0] },
    atomic: { mg: [0, 100, 190, 210, 330, 700, 0, 0, 0], eg: [0, 190, 190, 210, 420, 800, 0, 0, 0] },
    giveaway: { mg: [0, -40, -60, -95, -130, -160, 25, 0, 0], eg: [0, -70, 10, -30, -40, -130, 60, 0, 0] },
    racing: { mg: [0, 0, 330, 340, 480, 900, 0, 0, 0], eg: [0, 0, 330, 340, 480, 900, 0, 0, 0] },
    horde: { mg: [0, 95, 250, 250, 380, 780, 0, 0, 0], eg: [0, 105, 260, 260, 420, 850, 0, 0, 0] },
    chaturanga: { mg: [0, 90, 340, 0, 560, 0, 0, 165, 110], eg: [0, 105, 330, 0, 600, 0, 0, 185, 95] },
  };
  const PHASE = [0, 0, 1, 1, 2, 4, 0, 1, 1];
  // how good a square is for a piece, seen from White's side
  function place(t, s, v) {
    const f = s & 7, r = s >> 3, cf = Math.min(f, 7 - f), cr = Math.min(r, 7 - r), c = cf + cr;        // cf, cr: 0 at the edge, 3 in the middle
    if (v === "giveaway") return t === P ? [r * 3, r * 9] : [c * 3, c * 4];
    if (v === "racing") return t === K ? [r * 95 + (r >= 5 ? 60 : 0), r * 95 + (r >= 5 ? 60 : 0)] : [c * 4 + r * 3, c * 4 + r * 3];
    switch (t) {
      case P: {
        const adv = [0, 0, 2, 8, 20, 42, 80, 0][r], end = [0, 0, 6, 18, 42, 82, 140, 0][r];
        const centre = cf === 3 ? (r === 1 ? -14 : r === 2 ? 4 : r === 3 ? 18 : 10) : cf === 2 ? (r === 3 ? 6 : 0) : cf === 0 ? -6 : 0;
        const k = v === "torpedo" ? 1.35 : 1;
        return [adv * k + centre, end * k + (cf === 0 ? -4 : 0)];
      }
      case N: return [c * 11 - 34 + (r >= 3 && r <= 5 ? 9 : 0) - (r === 0 ? 10 : 0), c * 9 - 28];
      case B: return [c * 6 - 14 + (f === r || f === 7 - r ? 8 : 0) - (r === 0 ? 12 : 0), c * 4 - 12];
      case R: return [cf * 4 - 5 + (r === 6 ? 20 : 0), (r === 6 ? 16 : 0) + (r > 3 ? 4 : 0)];
      case Q: return [c * 2 - 4 - (r === 0 ? 4 : 0), c * 7 - 18];
      case K: return [(r === 0 ? (f <= 2 || f === 6 ? 32 : f === 7 ? 22 : f === 3 || f === 5 ? -10 : 0) : -22 * r - cf * 8), c * 11 - 34 + (r > 2 ? 8 : 0)];
      case F: return [c * 5 - 8, c * 6 - 12];
      case A: return [c * 3 - 4, c * 2 - 4];
    }
    return [0, 0];
  }
  const TABLES = {};
  function tables(v) {
    if (TABLES[v]) return TABLES[v];
    const val = VALUES[v] || VALUES.std, mg = new Int32Array(32 * 64), eg = new Int32Array(32 * 64);
    for (let t = 1; t <= 8; t++) for (let s = 0; s < 64; s++) {
      const [a, b] = place(t, s, v), m = Math.round(val.mg[t] + a), e = Math.round(val.eg[t] + b);
      const o = v === "racing" ? s : s ^ 56;               // (in Racing Kings both sides run up the board)
      mg[t * 64 + s] = m; eg[t * 64 + s] = e; mg[(t + BL) * 64 + o] = -m; eg[(t + BL) * 64 + o] = -e;
    }
    return (TABLES[v] = { mg, eg, val: Int32Array.from(val.mg.map((x, i) => (i === K ? (v === "giveaway" ? 25 : 10000) : x))) });
  }

  // ---------------------------------------------------------------- a move is a number: from, to, piece (promotion or drop), kind, duck
  const DOUBLE = 1, PASSANT = 2, CASTLE = 3, DROP = 4, TURN = 5, BLAME = 6;
  const mv = (from, to, piece, kind) => from | to << 6 | piece << 12 | kind << 16;
  const FROM = m => m & 63, TO = m => m >> 6 & 63, PIECE = m => m >> 12 & 15, KIND = m => m >> 16 & 7, DUCKTO = m => (m >> 20 & 127) - 1;

  // ================================================================ a position
  class Pos {
    constructor(vid) {
      const v = VARS[vid]; if (!v) throw new Error("unknown variant: " + vid);
      this.vid = vid; this.v = v; this.t = tables(vid);
      this.b = new Uint8Array(64); this.prom = new Uint8Array(64);
      this.turn = 0; this.ep = -1; this.half = 0; this.full = 1; this.duck = -1;
      this.cr = new Int8Array(4).fill(-1);                 // the rooks that may still castle: White king side, queen side, Black's
      this.kings = new Int8Array(2).fill(-1); this.count = new Int16Array(2);
      this.hand = new Uint8Array(12); this.gave = new Uint8Array(2);      // Crazyhouse: colour * 6 + type; Three-check: checks given
      this.h1 = 0; this.h2 = 0; this.mg = 0; this.eg = 0; this.phase = 0;
      this.log = new Int32Array(4096); this.lp = 0; this.st = new Int32Array(1024 * 20); this.sp = 0;
      this.keys = [];                                      // fingerprints since the start (for repetition), one per position
      this.played = [];
    }

    // ------------------------------------------------ putting pieces on squares
    put(s, c, prom = 0) {
      const o = this.b[s], t = this.t;
      this.log[this.lp++] = s | o << 6 | this.prom[s] << 12;
      if (o) {
        const i = o * 64 + s; this.h1 ^= Z1[i]; this.h2 ^= Z2[i];
        if (o !== DUCK) { this.mg -= t.mg[i]; this.eg -= t.eg[i]; this.phase -= PHASE[o & 15]; this.count[o >> 4]--; if ((o & 15) === K && this.kings[o >> 4] === s) this.kings[o >> 4] = -1; }
        if (this.prom[s]) { this.h1 ^= Z2[i]; this.h2 ^= Z1[i]; }
      }
      this.b[s] = c; this.prom[s] = prom;
      if (c) {
        const i = c * 64 + s; this.h1 ^= Z1[i]; this.h2 ^= Z2[i];
        if (c !== DUCK) { this.mg += t.mg[i]; this.eg += t.eg[i]; this.phase += PHASE[c & 15]; this.count[c >> 4]++; if ((c & 15) === K) this.kings[c >> 4] = s; }
        if (prom) { this.h1 ^= Z2[i]; this.h2 ^= Z1[i]; }
      }
    }
    right(i, s) { const o = this.cr[i]; if (o === s) return; if (o >= 0) { this.h1 ^= ZC1[o]; this.h2 ^= ZC2[o]; } if (s >= 0) { this.h1 ^= ZC1[s]; this.h2 ^= ZC2[s]; } this.cr[i] = s; }
    pocket(c, t, d) { const i = c * 6 + t, k = i * 20; let n = this.hand[i]; this.h1 ^= ZP1[k + n]; this.h2 ^= ZP2[k + n]; n = this.hand[i] = n + d; this.h1 ^= ZP1[k + n]; this.h2 ^= ZP2[k + n]; }
    passant(s) { if (this.ep >= 0) { this.h1 ^= ZE1[this.ep]; this.h2 ^= ZE2[this.ep]; } this.ep = s; if (s >= 0) { this.h1 ^= ZE1[s]; this.h2 ^= ZE2[s]; } }

    load(fen) {
      const [rows, turn = "w", rights = "-", ep = "-", half = "0", full = "1"] = fen.trim().split(/\s+/);
      const m = rows.match(/^([^[]+)(?:\[(.*)\])?$/);
      m[1].split("/").slice(0, 8).forEach((row, y) => { let x = 0; for (let k = 0; k < row.length; k++) { const ch = row[k]; if (ch >= "1" && ch <= "8") { x += +ch; continue; }
        const t = LETTER.indexOf(ch.toUpperCase()), s = (7 - y) * 8 + x; if (t < 1) throw new Error("piece " + ch); let pr = 0; if (row[k + 1] === "~") { pr = 1; k++; }
        this.put(s, t | (ch === ch.toLowerCase() ? BL : 0), pr); x++; } });
      if (m[2]) for (const ch of m[2]) { const t = LETTER.indexOf(ch.toUpperCase()); if (t > 0) this.pocket(ch === ch.toLowerCase() ? 1 : 0, t, 1); }
      if (turn === "b") { this.turn = 1; this.h1 ^= ZT1; this.h2 ^= ZT2; }
      for (const ch of rights === "-" ? "" : rights) {
        const c = ch === ch.toLowerCase() ? 1 : 0, k = this.kings[c], home = c * 56, u = ch.toUpperCase(); if (k < 0 || k >> 3 !== c * 7) continue;
        let s = -1;
        if (u === "K") { for (let f = 7; f > (k & 7); f--) if (this.b[home + f] === (R | c * BL)) { s = home + f; break; } }
        else if (u === "Q") { for (let f = 0; f < (k & 7); f++) if (this.b[home + f] === (R | c * BL)) { s = home + f; break; } }
        else s = home + "ABCDEFGH".indexOf(u);
        if (s >= 0 && this.b[s] === (R | c * BL)) this.right(c * 2 + (s > k ? 0 : 1), s);
      }
      if (ep !== "-" && /^[a-h][1-8]$/.test(ep)) this.passant(square(ep));
      this.half = +half || 0; this.full = +full || 1;
      this.lp = 0; this.sp = 0; this.keys = [this.h1, this.h2];
      return this;
    }
    copy() {
      const p = new this.constructor(this.vid);
      p.b.set(this.b); p.prom.set(this.prom); p.cr.set(this.cr); p.kings.set(this.kings); p.count.set(this.count); p.hand.set(this.hand); p.gave.set(this.gave);
      for (const k of ["turn", "ep", "half", "full", "duck", "h1", "h2", "mg", "eg", "phase"]) p[k] = this[k];
      p.keys = this.keys.slice(); p.played = this.played.slice();
      return p;
    }

    // ------------------------------------------------ attacks
    attacked(s, by) {
      const b = this.b, x = by * BL;
      for (const f of PAWNHIT[by ^ 1][s]) if (b[f] === (P | x)) return true;
      for (const f of KNIGHT[s]) if (b[f] === (N | x)) return true;
      for (const f of KING[s]) if (b[f] === (K | x)) return true;
      if (this.v.chat) { for (const f of FERZ[s]) if (b[f] === (F | x)) return true; for (const f of ALFIL[s]) if (b[f] === (A | x)) return true; }
      const rays = RAY[s];
      for (let d = 0; d < 8; d++) {
        const r = rays[d];
        for (let i = 0; i < r.length; i++) {
          const c = b[r[i]]; if (!c) continue;
          if (c === (Q | x) || c === ((d < 4 ? R : B) | x)) return true;
          break;
        }
      }
      return false;
    }
    /** Is this side's king attacked, in the way the variant means it? */
    check(c) {
      const k = this.kings[c]; if (k < 0 || this.v.anti || this.v.free) return false;
      if (this.v.atomic) { const o = this.kings[c ^ 1]; if (o < 0 || near(k, o)) return false; }
      return this.attacked(k, c ^ 1);
    }
    /** After `us` has moved: was it illegal (its own king left to be taken, and what the variant adds)? */
    illegal(us) {
      const v = this.v; if (v.free || v.anti) return false;
      const k = this.kings[us], o = this.kings[us ^ 1];
      if (v.atomic) return k < 0 || (o >= 0 && !near(k, o) && this.attacked(k, us ^ 1));
      if (v.racing) return this.attacked(k, us ^ 1) || this.attacked(o, us);
      return k >= 0 && this.attacked(k, us ^ 1);
    }

    // ------------------------------------------------ the moves by the piece rules (legality is checked once they are made)
    gen(out, n, caps) {
      const b = this.b, us = this.turn, x = us * BL, v = this.v, own = !!v.own, n0 = n;
      const up = us ? -8 : 8, home = us ? 6 : 1, last = us ? 0 : 7;
      const promo = v.chat ? [F] : v.anti ? [Q, R, B, N, K] : [Q, R, B, N];
      const pawnTo = (from, to, kind) => { if (to >> 3 === last) { for (const t of promo) out[n++] = mv(from, to, t, 0); } else out[n++] = mv(from, to, 0, kind); };
      // capturing: 1 an enemy piece, 2 one's own (Capture anything), 0 not allowed
      const take = c => (c === DUCK ? 0 : c >> 4 !== us ? 1 : own && (c & 15) !== K ? 2 : 0);
      for (let s = 0; s < 64; s++) {
        const c = b[s]; if (!c || c === DUCK || c >> 4 !== us) continue;
        const t = c & 15;
        if (t === P) {
          const rk = s >> 3, one = s + up;
          for (const to of PAWNHIT[us][s]) { const o = b[to]; if (o) { const k = take(o); if (k === 1 || (k === 2 && !caps)) pawnTo(s, to, 0); } else if (to === this.ep) out[n++] = mv(s, to, 0, PASSANT); }
          if (one >= 0 && one < 64 && !b[one]) {
            if (!caps || one >> 3 === last) pawnTo(s, one, 0);
            const two = one + up;
            if (two >= 0 && two < 64 && !b[two] && (!caps || two >> 3 === last) && !v.chat && (rk === home || v.torpedo || (v.horde && !us && rk === 0))) pawnTo(s, two, DOUBLE);
          }
          if (v.side && !caps) { if ((s & 7) > 0 && !b[s - 1]) out[n++] = mv(s, s - 1, 0, 0); if ((s & 7) < 7 && !b[s + 1]) out[n++] = mv(s, s + 1, 0, 0); }
          continue;
        }
        if (t === N || t === K || t === F || t === A) {
          const list = t === N ? KNIGHT[s] : t === K ? KING[s] : t === F ? FERZ[s] : ALFIL[s];
          for (let i = 0; i < list.length; i++) { const to = list[i], o = b[to]; if (!o) { if (!caps) out[n++] = mv(s, to, 0, 0); } else { if (t === K && v.atomic) continue; const k = take(o); if (k === 1 || (k === 2 && !caps)) out[n++] = mv(s, to, 0, 0); } }
          if (t === K && !caps) n = this.castles(out, n, s, us);
          continue;
        }
        const rays = RAY[s], d1 = t === B ? 4 : 0, d2 = t === R ? 4 : 8;
        for (let d = d1; d < d2; d++) {
          const r = rays[d];
          for (let i = 0; i < r.length; i++) { const to = r[i], o = b[to]; if (!o) { if (!caps) out[n++] = mv(s, to, 0, 0); continue; } const k = take(o); if (k === 1 || (k === 2 && !caps)) out[n++] = mv(s, to, 0, 0); break; }
        }
      }
      if (v.drops && !caps) for (let t = P; t <= Q; t++) if (this.hand[us * 6 + t]) for (let s = t === P ? 8 : 0; s < (t === P ? 56 : 64); s++) if (!b[s]) out[n++] = mv(s, s, t, DROP);
      if (v.anti && !caps) {                               // a capture must be made when there is one
        let k = n0; for (let i = n0; i < n; i++) { const m = out[i]; if (b[TO(m)] || KIND(m) === PASSANT) out[k++] = m; }
        if (k > n0) return k;
      }
      return n;
    }
    castles(out, n, k, us) {
      const b = this.b, v = this.v, base = us * 56;
      for (let i = 0; i < 2; i++) {
        const r = this.cr[us * 2 + i]; if (r < 0 || k >> 3 !== us * 7) continue;
        const kt = base + (i ? 2 : 6), rt = base + (i ? 3 : 5);
        let ok = true;
        const lo = Math.min(k, kt, r, rt), hi = Math.max(k, kt, r, rt);
        for (let s = lo; s <= hi && ok; s++) { const inK = s >= Math.min(k, kt) && s <= Math.max(k, kt), inR = s >= Math.min(r, rt) && s <= Math.max(r, rt); if ((inK || inR) && s !== k && s !== r && b[s]) ok = false; }
        if (!ok) continue;
        if (!v.free) {                                     // not out of, through or into check
          const o = this.kings[us ^ 1];
          for (let s = Math.min(k, kt); s <= Math.max(k, kt) && ok; s++) { if (v.atomic && o >= 0 && near(s, o)) continue; const rk = b[r], kk = b[k]; b[k] = 0; if (s === kt) b[r] = 0; if (this.attacked(s, us ^ 1)) ok = false; b[k] = kk; b[r] = rk; }
          // (the rook is only lifted for the king's last square; when it already stands on its own, it still shields the king)
          if (ok && !(v.atomic && o >= 0 && near(kt, o))) { const rk = b[r], kk = b[k]; b[k] = 0; b[r] = 0; b[rt] = rk; b[kt] = kk; if (this.attacked(kt, us ^ 1)) ok = false; b[kt] = 0; b[rt] = 0; b[k] = kk; b[r] = rk; }
        }
        if (ok) out[n++] = mv(k, r, 0, CASTLE);
      }
      return n;
    }

    // ------------------------------------------------ making and taking back
    /** Put the state aside, as make() does for a move and a card does before it changes the board: undo() brings it back (and gives the
        turn to the other side, so after a card it has to be given back). */
    save() {
      const st = this.st, q = this.sp;
      st[q] = this.ep; st[q + 1] = this.half; st[q + 2] = this.lp; st[q + 3] = this.h1; st[q + 4] = this.h2; st[q + 5] = this.mg; st[q + 6] = this.eg; st[q + 7] = this.phase;
      st[q + 8] = (this.cr[0] + 1) | (this.cr[1] + 1) << 7 | (this.cr[2] + 1) << 14 | (this.cr[3] + 1) << 21; st[q + 9] = this.duck; st[q + 10] = this.gave[0] | this.gave[1] << 8;
      st[q + 11] = -1; st[q + 12] = this.kings[0] + 1 | this.kings[1] + 1 << 8; st[q + 13] = this.full; this.sp = q + 14;
    }
    make(m) {
      const st = this.st, q = this.sp, b = this.b, v = this.v, us = this.turn, x = us * BL; this.save();
      const from = FROM(m), to = TO(m), kind = KIND(m), piece = PIECE(m);
      this.passant(-1); this.half++;
      let eps = -1;
      if (kind === DROP) { this.pocket(us, piece, -1); st[q + 11] = us * 6 + piece | 256; this.put(to, piece | x); }
      else if (kind === CASTLE) {
        const side = to > from ? 0 : 1, rk = b[to]; this.put(from, 0); this.put(to, 0);
        this.put(us * 56 + (side ? 2 : 6), K | x); this.put(us * 56 + (side ? 3 : 5), rk);
        this.right(us * 2, -1); this.right(us * 2 + 1, -1);
      } else {
        const c = b[from], t = c & 15, was = this.prom[from]; let o = b[to], os = to;
        if (kind === PASSANT) { os = to + (us ? 8 : -8); o = b[os]; }
        if (o || t === P) this.half = 0;
        this.put(from, 0);
        if (o && v.drops) { const kt = this.prom[os] ? P : o & 15; this.pocket(us, kt, 1); st[q + 11] = us * 6 + kt; }
        if (o && os !== to) this.put(os, 0);
        if (o && v.atomic) {                               // the capture explodes: both pieces, and every piece beside the square but the pawns
          if (b[to]) this.put(to, 0);
          for (const s of KING[to]) { const e = b[s]; if (e && (e & 15) !== P) this.put(s, 0); }
        } else this.put(to, piece ? piece | x : c, piece || was ? (v.drops ? 1 : 0) : 0);
        if (t === K) { this.right(us * 2, -1); this.right(us * 2 + 1, -1); }
        for (let i = 0; i < 4; i++) { const r = this.cr[i]; if (r >= 0 && (r === from || r === to || (v.atomic && o && b[r] !== (R | (i >> 1) * BL)) || (v.atomic && this.kings[i >> 1] < 0))) this.right(i, -1); }
        if (kind === DOUBLE && !(v.horde && !us && from < 8)) eps = from + to >> 1;
      }
      this.turn = us ^ 1; this.h1 ^= ZT1; this.h2 ^= ZT2; if (us) this.full++;
      if (eps >= 0) { for (const s of PAWNHIT[us][eps]) if (b[s] === (P | (us ^ 1) * BL)) { this.passant(eps); break; } }     // (only when a pawn could take it)
      if (v.checks && this.kings[us ^ 1] >= 0 && this.attacked(this.kings[us ^ 1], us)) { this.h1 ^= ZK1[us * 4 + this.gave[us]]; this.h2 ^= ZK2[us * 4 + this.gave[us]]; this.gave[us]++; this.h1 ^= ZK1[us * 4 + this.gave[us]]; this.h2 ^= ZK2[us * 4 + this.gave[us]]; }
    }
    setDuck(s) { if (this.duck >= 0 && this.b[this.duck] === DUCK) this.put(this.duck, 0); this.duck = s; if (s >= 0) this.put(s, DUCK); }
    undo() {
      const st = this.st, q = this.sp -= 14, b = this.b;
      const lp = st[q + 2];
      while (this.lp > lp) { const e = this.log[--this.lp], s = e & 63, o = e >> 6 & 63, now = b[s]; if (now && now !== DUCK) this.count[now >> 4]--; if (o && o !== DUCK) this.count[o >> 4]++; b[s] = o; this.prom[s] = e >> 12 & 1; }
      this.ep = st[q]; this.half = st[q + 1]; this.h1 = st[q + 3]; this.h2 = st[q + 4]; this.mg = st[q + 5]; this.eg = st[q + 6]; this.phase = st[q + 7];
      const r = st[q + 8]; this.cr[0] = (r & 127) - 1; this.cr[1] = (r >> 7 & 127) - 1; this.cr[2] = (r >> 14 & 127) - 1; this.cr[3] = (r >> 21 & 127) - 1;
      this.duck = st[q + 9]; this.gave[0] = st[q + 10] & 255; this.gave[1] = st[q + 10] >> 8;
      const h = st[q + 11]; if (h >= 0) this.hand[h & 255] += h & 256 ? 1 : -1;
      this.kings[0] = (st[q + 12] & 255) - 1; this.kings[1] = (st[q + 12] >> 8 & 255) - 1; this.full = st[q + 13];
      this.turn ^= 1;
    }
    pass() {                                               // (a null move, for the search)
      const st = this.st, q = this.sp; st[q] = this.ep; st[q + 1] = this.half; st[q + 2] = this.h1; st[q + 3] = this.h2; this.sp = q + 14;
      this.passant(-1); this.turn ^= 1; this.h1 ^= ZT1; this.h2 ^= ZT2; this.half++;
    }
    unpass() { const st = this.st, q = this.sp -= 14; this.ep = st[q]; this.half = st[q + 1]; this.h1 = st[q + 2]; this.h2 = st[q + 3]; this.turn ^= 1; }

    // ------------------------------------------------ the end by the variant's own rules: 0 going on, 1 the side to move has won, -1 lost, 2 drawn
    ended() {
      const v = this.v, us = this.turn, them = us ^ 1;
      if (v.hill) { const k = this.kings[them]; if (k === 27 || k === 28 || k === 35 || k === 36) return -1; }
      if (v.checks) { if (this.gave[them] >= 3) return -1; }
      if (v.atomic || v.free) { if (this.kings[us] < 0) return -1; }
      if (v.horde) { if (!this.count[us]) return -1; }
      if (v.anti) { if (!this.count[us]) return 1; }
      if (v.racing) {
        const w = this.kings[0] >> 3 === 7, l = this.kings[1] >> 3 === 7;
        if (w && l) return 2;
        if (l) return us ? 1 : -1;                         // Black is home and White was not: White had moved first
        if (w) {
          if (us === 0) return 1;                          // White got there and Black did not follow
          for (const s of KING[this.kings[1]]) if (s >> 3 === 7 && !(this.b[s] && this.b[s] >> 4 === 1) && !this.attacked(s, 0)) return 0;       // Black may still draw
          return -1;
        }
      }
      return 0;
    }
    moves() {
      const out = new Int32Array(1024), n = this.gen(out, 0, false), us = this.turn, r = [];
      for (let i = 0; i < n; i++) { this.make(out[i]); const bad = this.illegal(us); this.undo(); if (!bad) r.push(out[i]); }
      return r;
    }
    /** Is there a legal move at all? */
    any() { const out = ANY, n = this.gen(out, 0, false), us = this.turn; for (let i = 0; i < n; i++) { this.make(out[i]); const bad = this.illegal(us); this.undo(); if (!bad) return true; } return false; }
    /** Every move the rules of chess allow (a curse may leave fewer: moves()). */
    every() { return this.moves(); }
    uci(m) {
      const k = KIND(m), to = TO(m);
      if (k === DROP) return LETTER[PIECE(m)] + "@" + name(to);
      const target = k === CASTLE && !this.v.c960 ? (this.turn * 56) + (to > FROM(m) ? 6 : 2) : to;
      const d = DUCKTO(m);
      return name(FROM(m)) + name(target) + (PIECE(m) ? LETTER[PIECE(m)].toLowerCase() : "") + (d >= 0 ? "," + name(d) : "");
    }
    /** Every legal move as text. In Duck Chess the moves come without the duck's square: duckSquares() has those. */
    legal() { return this.ended() ? [] : this.moves().map(m => this.uci(m)); }
    duckSquares(u) {
      const m = this.find(u.split(",")[0]); if (!m && m !== 0) return [];
      this.make(m); const r = []; for (let s = 0; s < 64; s++) if (!this.b[s]) r.push(name(s)); this.undo(); return r;
    }
    find(u) { for (const m of this.moves()) if (this.uci(m) === u) return m; return null; }
    /** The number of a move written as text (with the duck's square where there is one), or null when it isn't legal. */
    read(u) {
      const [a, d] = u.split(","); let m = this.find(a);
      if (m === null && a.length === 4 && a[1] !== "@") m = this.find(a + "q");
      if (m === null) return null;
      if (!this.v.duck) return m;
      if (!d) return null;
      const s = square(d); this.make(m); const free = !this.b[s]; this.undo();
      return free ? m | s + 1 << 20 : null;
    }
    /** Make a move for good. */
    go(m) {
      this.played.push(this.uci(m));
      this.make(m & 0xFFFFF); if (this.v.duck) this.setDuck(DUCKTO(m));
      this.lp = 0; this.sp = 0; this.keys.push(this.h1, this.h2);
      return this;
    }
    play(u) { const m = this.read(u); if (m === null) throw new Error("illegal move: " + u); return this.go(m); }

    times() { let n = 0; const k = this.keys; for (let i = k.length - 2; i >= 0; i -= 2) if (k[i] === this.h1 && k[i + 1] === this.h2) n++; return n; }
    bare() {                                               // not enough material left to win, in the variants where a king is mated
      const v = this.v, w = this.count[0], l = this.count[1]; if (v.drops || v.hill || v.anti || v.racing || v.horde || v.free) return false;
      if (v.checks) return w === 1 && l === 1;
      let minor = 0, light = 0, dark = 0, rooks = 0;
      for (let s = 0; s < 64; s++) { const t = this.b[s] & 15; if (!this.b[s] || t === K) continue; if (t === N) minor++; else if (t === B) { ((s & 7) + (s >> 3)) & 1 ? light++ : dark++; } else if (t === R && v.atomic) rooks++; else return false; }
      if (v.atomic) return Math.min(w, l) === 1 && (minor + light + dark + rooks <= 1 || (minor === 2 && !light && !dark && !rooks));       // (nothing left beside the lone king to blow up)
      if (v.chat) return !minor && !light && !dark;
      return minor + light + dark <= 1 || (!minor && (!light || !dark));
    }
    over() {
      const c = s => (s ? "b" : "w"), us = this.turn, v = this.v, e = this.ended();
      if (e) {
        const why = v.hill ? "king on the hill" : v.checks ? "third check" : v.atomic ? "the king exploded" : v.free ? "took the king" : v.horde ? "the horde is gone" : v.anti ? "gave everything away" : e === 2 ? "both kings reached the 8th rank" : "reached the 8th rank";
        return { winner: e === 2 ? null : c(e === 1 ? us : us ^ 1), why };
      }
      if (!this.moves().length) {
        if (v.anti || v.duck) return { winner: c(us), why: v.duck ? "stalemated (wins)" : "no moves left" };
        return this.check(us) ? { winner: c(us ^ 1), why: "checkmate" } : { winner: null, why: "stalemate" };
      }
      if (this.bare()) return { winner: null, why: "not enough material" };
      if (this.times() >= 3) return { winner: null, why: "threefold repetition" };
      if (this.half >= 100) return { winner: null, why: "fifty moves" };
      return null;
    }
    san(u) {
      const m = typeof u === "number" ? u : this.read(u); if (m === null) return u;
      const k = KIND(m), us = this.turn, from = FROM(m), to = TO(m), d = DUCKTO(m); let s;
      if (k === CASTLE) s = to > from ? "O-O" : "O-O-O";
      else if (k === DROP) s = (PIECE(m) === P ? "" : LETTER[PIECE(m)]) + "@" + name(to);
      else {
        const t = this.b[from] & 15, cap = !!this.b[to] || k === PASSANT;
        if (t === P) s = (cap ? FILES[from & 7] + "x" : this.v.side && to >> 3 === from >> 3 ? FILES[from & 7] : "") + name(to) + (PIECE(m) ? "=" + LETTER[PIECE(m)] : "");
        else {
          const twins = this.every().filter(o => TO(o) === to && FROM(o) !== from && KIND(o) !== DROP && KIND(o) !== CASTLE && this.b[FROM(o)] === this.b[from]).map(FROM);
          const mark = !twins.length ? "" : !twins.some(q => (q & 7) === (from & 7)) ? FILES[from & 7] : !twins.some(q => q >> 3 === from >> 3) ? String((from >> 3) + 1) : name(from);
          s = LETTER[t] + mark + (cap ? "x" : "") + name(to);
        }
      }
      if (this.v.free) return s + (d >= 0 ? "@" + name(d) : "");
      this.make(m & 0xFFFFF);
      const o = this.ended();
      if (o === -1 || (!o && this.check(us ^ 1) && !this.moves().length)) s += "#"; else if (this.check(us ^ 1)) s += "+";
      this.undo();
      return s;
    }
    /** The position as text (FEN; Crazyhouse with the hands in brackets). */
    fen() {
      const g = this.rows().map((r, y) => { let o = "", e = 0; r.forEach((c, x) => { if (!c) { e++; return; } if (e) { o += e; e = 0; } o += (c[0] === "w" ? c[1] : c[1].toLowerCase()) + (this.v.drops && this.prom[(7 - y) * 8 + x] ? "~" : ""); }); return o + (e || ""); }).join("/");
      const hand = this.v.drops ? "[" + [0, 1].map(c => [Q, R, B, N, P].map(t => (c ? LETTER[t].toLowerCase() : LETTER[t]).repeat(this.hand[c * 6 + t])).join("")).join("") + "]" : "";
      const cr = [0, 1].map(c => [0, 1].map(i => { const r = this.cr[c * 2 + i]; if (r < 0) return ""; const l = this.v.c960 ? "ABCDEFGH"[r & 7] : i ? "Q" : "K"; return c ? l.toLowerCase() : l; }).join("")).join("") || "-";
      return `${g}${hand} ${this.turn ? "b" : "w"} ${cr} ${this.ep >= 0 ? name(this.ep) : "-"} ${this.half} ${this.full}`;
    }
    rows() { return Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => { const c = this.b[(7 - y) * 8 + x]; return !c || c === DUCK ? "" : (c >> 4 ? "b" : "w") + LETTER[c & 15]; })); }
    /** Fog of war: the squares this side sees (its pieces and where they can go), as a Set of names. */
    visible(c) {
      const p = this.copy(), seen = new Set(), out = new Int32Array(1024); if (p.turn !== c) { p.turn = c; p.ep = -1; }
      for (let s = 0; s < 64; s++) if (p.b[s] && p.b[s] !== DUCK && p.b[s] >> 4 === c) seen.add(name(s));
      const n = p.gen(out, 0, false);
      for (let i = 0; i < n; i++) { const m = out[i], to = TO(m); if (KIND(m) === CASTLE) { seen.add(name(c * 56 + (to > FROM(m) ? 6 : 2))); continue; } seen.add(name(to)); if (KIND(m) === PASSANT) seen.add(name(to + (c ? 8 : -8))); }
      return seen;
    }
    pockets() { if (!this.v.drops) return null; const r = {}; for (const c of [0, 1]) { r[c ? "b" : "w"] = {}; for (let t = P; t <= Q; t++) r[c ? "b" : "w"][LETTER[t]] = this.hand[c * 6 + t]; } return r; }
    /** The same shape as the server's view of a position, for drawing it. */
    view() {
      const u = this.played[this.played.length - 1], a = u && u.split(",")[0];
      return { rows: this.rows(), turn: this.turn ? "b" : "w", check: this.check(this.turn), pockets: this.pockets(), checks: this.v.checks ? { w: this.gave[0], b: this.gave[1] } : null,
        duck: this.duck >= 0 ? name(this.duck) : null, last: a ? (a[1] === "@" ? [a.slice(2, 4), a.slice(2, 4)] : [a.slice(0, 2), a.slice(2, 4)]) : null };
    }

    // ------------------------------------------------ how good the position is, for the side to move (centipawns)
    evaluate() {
      const v = this.v, b = this.b; let mg = this.mg, eg = this.eg;
      if (v.anti) return this.evalAnti();
      if (v.racing) return this.evalRacing();
      const wf = WF.fill(0), bf = BF.fill(0), wr = WR.fill(9), br = BR.fill(-1);      // pawns on each file, and the rearmost one (from its own side)
      let n = 0, wb = 0, bb = 0;
      for (let s = 0; s < 64; s++) {
        const c = b[s]; if (!c || c === DUCK) continue;
        const t = c & 15, f = (s & 7) + 1, r = s >> 3;
        if (t === P) { if (c & BL) { bf[f]++; if (r > br[f]) br[f] = r; } else { wf[f]++; if (r < wr[f]) wr[f] = r; } PL[n++] = s; continue; }
        if (t === B) { if (c & BL) bb++; else wb++; }
        PL[n++] = s;
      }
      if (wb > 1) { mg += 28; eg += 46; } if (bb > 1) { mg -= 28; eg -= 46; }
      const wk = this.kings[0], bk = this.kings[1]; let wHit = 0, wHits = 0, bHit = 0, bHits = 0;       // weight and number of pieces bearing on the king's squares
      const horde = v.horde;
      for (let i = 0; i < n; i++) {
        const s = PL[i], c = b[s], t = c & 15, black = c >> 4, sg = black ? -1 : 1, f = (s & 7) + 1, r = s >> 3;
        if (t === P) {
          if (horde && !black) {                           // the horde: pawns that stand side by side hold; far-advanced ones promote
            if (((s & 7) < 7 && b[s + 1] === P) || ((s & 7) > 0 && b[s - 1] === P)) mg += 5;
            continue;
          }
          const mine = black ? bf : wf;
          if (mine[f] > 1) { mg -= sg * 7; eg -= sg * 14; }
          if (!mine[f - 1] && !mine[f + 1]) { mg -= sg * 11; eg -= sg * 13; }
          // passed: no enemy pawn ahead on its file or beside it
          const free = black ? wr[f] > r && wr[f - 1] >= r && wr[f + 1] >= r : br[f] < r && br[f - 1] <= r && br[f + 1] <= r;
          if (free) {
            const a = black ? 7 - r : r, bonus = PASSED[a]; const ahead = s + (black ? -8 : 8);
            mg += sg * (bonus >> 1); eg += sg * (b[ahead] ? bonus >> 1 : bonus);
            if (!horde && wk >= 0 && bk >= 0) { const ok = black ? bk : wk, ek = black ? wk : bk, d = q => Math.max(Math.abs((q & 7) - (ahead & 7)), Math.abs((q >> 3) - (ahead >> 3))); eg += sg * a * (d(ek) - d(ok)) * 2; }
            if (v.torpedo) { mg += sg * bonus; eg += sg * bonus; }
          }
          continue;
        }
        if (t === K || t === F || t === A) continue;
        // activity: squares the piece reaches, and those beside the enemy king
        const ek = black ? wk : bk; let m = 0, hit = 0;
        if (t === N) { const L = KNIGHT[s]; for (let j = 0; j < L.length; j++) { const o = b[L[j]]; if (!o || (o !== DUCK && o >> 4 !== black)) m++; if (ek >= 0 && near(L[j], ek)) hit++; } mg += sg * (m - 4) * 4; eg += sg * (m - 4) * 4; }
        else {
          const rays = RAY[s], d1 = t === B ? 4 : 0, d2 = t === R ? 4 : 8;
          for (let d = d1; d < d2; d++) { const L = rays[d]; for (let j = 0; j < L.length; j++) { const q = L[j], o = b[q]; if (ek >= 0 && near(q, ek)) hit++; if (o) { if (o !== DUCK && o >> 4 !== black) m++; break; } m++; } }
          if (t === B) { mg += sg * (m - 6) * 5; eg += sg * (m - 6) * 5; }
          else if (t === R) { mg += sg * (m - 7) * 2; eg += sg * (m - 7) * 4; const mine = black ? bf : wf, their = black ? wf : bf; if (!mine[f]) mg += sg * (their[f] ? 13 : 26); }
          else { mg += sg * (m - 13); eg += sg * (m - 13) * 3; }
        }
        if (hit) { const w = (t === N ? 22 : t === B ? 20 : t === R ? 34 : 58) + hit * 6; if (black) { wHit += w; wHits++; } else { bHit += w; bHits++; } }
      }
      // the king's cover, and the pressure on it
      const danger = v.checks ? 1.7 : v.drops ? 1.5 : v.duck ? 1.3 : v.atomic ? 1.2 : 1;
      if (wk >= 0 && !horde) mg += this.cover(wk, 0) * (v.hill ? 0.6 : 1);
      if (bk >= 0) mg -= this.cover(bk, 1) * (v.hill ? 0.6 : 1);
      if (wHits > 1 || (wHits && v.drops)) mg -= wHit * wHits * 0.42 * danger;
      if (bHits > 1 || (bHits && v.drops)) mg += bHit * bHits * 0.42 * danger;
      if (v.drops) {                                       // pieces in hand are worth a little more than on the board, and most of all against an open king
        const val = HANDS; let w = 0, l = 0;
        for (let t = P; t <= Q; t++) { w += val[t] * this.hand[t]; l += val[t] * this.hand[6 + t]; }
        mg += w - l; eg += w - l;
        const open = k => { let e = 0; for (const s of KING[k]) if (!b[s]) e++; return e; };
        if (wk >= 0) mg -= open(wk) * Math.min(6, l / 110) * 7; if (bk >= 0) mg += open(bk) * Math.min(6, w / 110) * 7;
      }
      if (v.checks) { const g = n => [0, 90, 330, 900][n]; mg += g(this.gave[0]) - g(this.gave[1]); eg += g(this.gave[0]) - g(this.gave[1]); }
      if (v.hill) {
        const d = k => Math.max(Math.abs((k & 7) - 3.5), Math.abs((k >> 3) - 3.5)) - 0.5, clear = (k, c) => { let e = 0; for (const s of [27, 28, 35, 36]) if (!this.attacked(s, c ^ 1)) e++; return e; };
        const w = (3 - d(wk)) * (10 + 9 * clear(wk, 0)), l = (3 - d(bk)) * (10 + 9 * clear(bk, 1)); mg += w - l; eg += (w - l) * 1.6;
      }
      if (v.atomic && wk >= 0 && bk >= 0) {                // pieces beside a king are what blows it up
        const mark = (k, c) => { let e = 0; for (const s of KING[k]) if (b[s] && b[s] >> 4 === c && this.attacked(s, c ^ 1)) e++; return e; };
        const w = mark(wk, 0), l = mark(bk, 1); mg += (l - w) * 100; eg += (l - w) * 100;
      }
      const full = v.chat ? 16 : 24, ph = Math.min(full, Math.max(0, this.phase));
      const s = (mg * ph + eg * (full - ph)) / full | 0;
      return (this.turn ? -s : s) + (v.duck ? 14 : 10);
    }
    cover(k, c) {                                          // pawns in front of a king that stands at home
      const b = this.b, f = k & 7, r = k >> 3, home = c ? 7 - r : r; if (home > 1) return -12 * Math.min(3, home - 1);
      const up = c ? -8 : 8, pw = P | c * BL; let s = 0;
      for (let x = Math.max(0, f - 1); x <= Math.min(7, f + 1); x++) { const a = r * 8 + x + up; if (b[a] === pw) s += 13; else if (a + up >= 0 && a + up < 64 && b[a + up] === pw) s += 7; else s -= 13; }
      return f === 3 || f === 4 ? s - 8 : s;
    }
    evalAnti() {                                           // Giveaway: fewer pieces, freer ones, and moves that force the other side to take
      const b = this.b, us = this.turn; const w = this.count[0], l = this.count[1];
      const few = n => (n <= 4 ? (5 - n) * 55 : 0);
      let s = (this.mg * Math.min(24, this.phase) + this.eg * (24 - Math.min(24, this.phase))) / 24 + few(w) - few(l);
      let mob = 0;
      for (let q = 0; q < 64; q++) { const c = b[q]; if (!c) continue; const t = c & 15, sg = c >> 4 ? -1 : 1; if (t === N || t === K) { const L = t === N ? KNIGHT[q] : KING[q]; for (let j = 0; j < L.length; j++) if (!b[L[j]]) mob += sg; } else if (t !== P) { for (let d = t === B ? 4 : 0; d < (t === R ? 4 : 8); d++) if (RAY[q][d].length && !b[RAY[q][d][0]]) mob += sg * 2; } else { const a = q + (c >> 4 ? -8 : 8); if (a >= 0 && a < 64 && !b[a]) mob += sg * 2; } }
      s += mob * 4;
      return (us ? -s : s) | 0;
    }
    evalRacing() {
      let s = (this.mg | 0);
      // the squares ahead of each king that it can still use
      for (const c of [0, 1]) { const k = this.kings[c], sg = c ? -1 : 1; let a = 0; for (const q of KING[k]) if (q >> 3 > k >> 3 && !(this.b[q] && this.b[q] >> 4 === c) && !this.attacked(q, c ^ 1)) a++; s += sg * (a ? 40 + a * 14 : -70); }
      // material counts for less than the race
      let m = 0; const val = this.t.val; for (let q = 0; q < 64; q++) { const c = this.b[q]; if (c && (c & 15) !== K) m += (c >> 4 ? -1 : 1) * val[c & 15]; }
      s -= m * 0.45;
      return ((this.turn ? -s : s) | 0) + 30;
    }
  }
  const ANY = new Int32Array(1024), WF = new Int8Array(10), BF = new Int8Array(10), WR = new Int8Array(10), BR = new Int8Array(10), PL = new Uint8Array(64);
  const PASSED = [0, 4, 9, 20, 44, 88, 150, 0], HANDS = [0, 118, 265, 255, 335, 600];

  const WAIT = 0.55;                                       // how much less likely a piece is the spy after a turn in which it could have turned (people also wait for a better moment)
  /** A Chess960 start: bishops on opposite colours, the king between the rooks, the same for both sides. */
  function start960() {
    const r = Array(8).fill(""), any = l => l[Math.random() * l.length | 0], free = () => r.map((c, i) => (c ? -1 : i)).filter(i => i >= 0);
    r[any([1, 3, 5, 7])] = "B"; r[any([0, 2, 4, 6])] = "B"; r[any(free())] = "Q"; r[any(free())] = "N"; r[any(free())] = "N"; const [a, b, c] = free(); r[a] = "R"; r[b] = "K"; r[c] = "R"; const w = r.join("");
    return new Pos("chess960").load(`${w.toLowerCase()}/pppppppp/8/8/8/8/PPPPPPPP/${w} w KQkq - 0 1`);
  }
  function start(vid, fen, mines) {
    const v = VARS[vid]; if (!v) throw new Error("unknown variant: " + vid); if (v.secret) return new Bent(vid).load(fen || START); if (v.agent) return new Agent(vid).load(fen || START);
    if (mines && (mines.curses || mines.hexes)) return new Cursed(vid).load(fen || v.fen || START).lay(mines);
    if (mines && mines.rites) return new Bound(vid).load(fen || v.fen || START).tie(mines.rites);
    return mines && ((mines.w || []).length || (mines.b || []).length) ? new Mined(vid).load(fen || v.fen || START).lay(mines) : new Pos(vid).load(fen || v.fen || START);
  }

  /* Chess with mines, as far as one player knows of them (Spell Chess and Minefield): a piece that lands on the other side's mine is
     gone, and the mine with it. A king kicks it away, and it doesn't go off under a piece that covers its king. The referee is
     engine/spells.py; tests/test_mines.py compares the two. */
  class Mined extends Pos {
    constructor(vid) { super(vid); this.mine = new Uint8Array(64); this.ml = new Int32Array(2048); this.mp = 0; this.mf = new Int32Array(1100); }       // mine: 1 White's, 2 Black's, 3 both
    lay(mines) { for (const c of [0, 1]) for (const s of mines[c ? "b" : "w"] || []) if (!(this.mine[square(s)] & 1 << c)) this.flip(square(s), 1 << c); this.mp = 0; this.keys = [this.h1, this.h2]; return this; }
    flip(s, bit) { const i = s + (bit === 2 ? 64 : 0); this.mine[s] ^= bit; this.h1 ^= ZM1[i]; this.h2 ^= ZM2[i]; this.ml[this.mp++] = s | bit << 6; }
    copy() { const p = super.copy(); p.mine.set(this.mine); return p; }
    save() { this.mf[this.sp / 14] = this.mp; super.save(); }
    make(m) {
      const us = this.turn, to = TO(m), right = to > FROM(m); super.make(m);
      if (KIND(m) === CASTLE) { this.tread(us * 56 + (right ? 6 : 2), us); this.tread(us * 56 + (right ? 5 : 3), us); } else this.tread(to, us);
    }
    tread(s, us) {                                         // a piece of this side has just come to stand here
      const bit = us ? 1 : 2; if (!(this.mine[s] & bit)) return; this.flip(s, bit);
      const c = this.b[s], prom = this.prom[s]; if ((c & 15) === K) return;
      this.put(s, 0); if (this.attacked(this.kings[us], us ^ 1)) this.put(s, c, prom); else this.passant(-1);
    }
    undo() { const back = this.mf[this.sp / 14 - 1]; while (this.mp > back) { const e = this.ml[--this.mp]; this.mine[e & 63] ^= e >> 6; } super.undo(); }
    go(m) { super.go(m); this.mp = 0; return this; }
  }

  // ---------------------------------------------------------------- Curse Chess
  const STONE = 1, DOOM = 2, TOAD = 3, SHAME = 4, RAGE = 5, CURSES = ["", "stone", "doom", "toad", "shame", "rage"], LASTS = [0, 3, 3, 6, 6, 5];
  // what a curse is likely to cost each kind of piece, in centipawns: for a square that only may be cursed
  const HARM = [[], [0, 12, 65, 65, 85, 185, 0], [0, 45, 130, 130, 190, 230, 0], [0, 0, 110, 115, 200, 380, 0], [0, 12, 38, 38, 42, 80, 0], [0, 8, 40, 40, 55, 110, 0]];
  /* Chess with curses (CurseGame in engine/spells.py; tests/test_more_games.py compares the two). The first piece of the other side that
     lands on a cursed square is struck: STONE can't move for three of its side's turns (until another own piece steps next to it), DOOM
     crumbles after three (unless it captures or gives check first), TOAD is a pawn for six turns or until it captures, SHAME can't capture for six
     (until it is back on its own first two ranks), RAGE must capture whenever it can (for five turns, or until it has).
       curses [{ sq, kind, owner }]            the ones that are known; owner: 0 White, 1 Black
       hexes  [{ sq, kind, side, left, was }]  the pieces that are struck
       hints  { side, squares: [[...], ...], kinds }   for the side that doesn't know: every list holds the squares one curse may lie on */
  class Cursed extends Pos {
    // x: 0..63 the struck piece on a square (kind | turns left, or what a toad was, << 3 | its side << 6 | a toad's turns << 7), then White's curses, Black's, and the hints (bits)
    constructor(vid) { super(vid); this.x = new Uint16Array(256); this.xl = new Int32Array(4096); this.xp = 0; this.xf = new Int32Array(1100); this.hn = new Int8Array(2); this.risk = null; this.fate = null; this.tmp = new Int32Array(1024); this.open = false; }
    lay({ curses = [], hexes = [], hints = null }) {
      const at = q => (typeof q === "number" ? q : square(q)), side = c => (typeof c === "number" ? c : c === "b" ? 1 : 0);
      for (const c of curses) this.set(64 + side(c.owner) * 64 + at(c.sq), CURSES.indexOf(c.kind));
      for (const h of hexes) { const k = CURSES.indexOf(h.kind); this.set(at(h.sq), k | (k === TOAD ? LETTER.indexOf(h.was) | h.left << 4 : h.left) << 3 | side(h.side) << 6); }
      if (hints && hints.squares.length) {
        const kinds = (hints.kinds && hints.kinds.length ? hints.kinds : CURSES.slice(1)).map(k => CURSES.indexOf(k)), mean = HARM[1].map((_, t) => kinds.reduce((a, k) => a + HARM[k][t], 0) / kinds.length);
        this.risk = { side: side(hints.side), cost: hints.squares.slice(0, 2).map(l => mean.map(v => Math.round(v / Math.max(1, l.length)))) }; hints.squares.slice(0, 2).forEach((l, i) => { for (const q of l) this.set(192 + at(q), this.x[192 + at(q)] | 1 << i); });
      }
      this.xp = 0; this.keys = [this.h1, this.h2]; return this;
    }
    set(i, v) {
      const o = this.x[i], s = i & 63, k = i >> 6; if (o === v) return; this.xl[this.xp++] = i | o << 8;
      if (k) { const z = k === 3 ? 16 : (k - 1) * 8; if (o) { this.h1 ^= ZL1[(z + o) * 64 + s]; this.h2 ^= ZL2[(z + o) * 64 + s]; } if (v) { this.h1 ^= ZL1[(z + v) * 64 + s]; this.h2 ^= ZL2[(z + v) * 64 + s]; } }
      else { if (o) { this.h1 ^= ZH1[o * 64 + s]; this.h2 ^= ZH2[o * 64 + s]; this.hn[o >> 6 & 1]--; } if (v) { this.h1 ^= ZH1[v * 64 + s]; this.h2 ^= ZH2[v * 64 + s]; this.hn[v >> 6 & 1]++; } }
      this.x[i] = v;
    }
    copy() { const p = super.copy(); p.x.set(this.x); p.hn.set(this.hn); p.risk = this.risk; return p; }
    save() { this.xf[this.sp / 14] = this.xp; super.save(); }
    undo() { super.undo(); const to = this.xf[this.sp / 14]; while (this.xp > to) { const e = this.xl[--this.xp], i = e & 255, o = e >> 8, now = this.x[i]; if (i < 64) { if (now) this.hn[now >> 6 & 1]--; if (o) this.hn[o >> 6 & 1]++; } this.x[i] = o; } }
    go(m) { super.go(m); this.xp = 0; return this; }
    make(m) {
      const us = this.turn, to = TO(m), k = KIND(m), at = k === PASSANT ? to + (us ? 8 : -8) : to, took = k !== CASTLE && !!this.b[at] && at !== FROM(m); super.make(m);
      if (this.hn[0] | this.hn[1]) this.carry(us, m, took ? at : -1); if (k !== CASTLE) this.strike(us, to);
    }
    tell(kind, s, what) { if (this.fate) this.fate.push([CURSES[kind], name(s), what]); }
    /** A piece of this side has moved: its curse goes with it or is broken, and the others of its side have one turn less. */
    carry(us, m, at) {
      const x = this.x, from = FROM(m), to = TO(m), side = us * BL; if (at >= 0) this.set(at, 0); const h = KIND(m) === CASTLE ? 0 : x[from];
      if (h) {
        const k = h & 7, took = at >= 0, free = k === DOOM ? took || this.check(us ^ 1) : k === RAGE ? took : k === TOAD ? took || !!PIECE(m) : k === SHAME && (us ? 7 - (to >> 3) : to >> 3) < 2; this.set(from, 0);
        if (free) { if (k === TOAD && !PIECE(m)) { this.put(to, h >> 3 & 7 | side); this.passant(-1); } this.tell(k, to, "broken"); } else this.set(to, h);
      }
      if (!this.hn[us]) return;
      if (KIND(m) !== CASTLE) for (const s of KING[to]) if ((x[s] & 7) === STONE && (x[s] >> 6 & 1) === us) { this.set(s, 0); this.tell(STONE, s, "broken"); }
      for (let s = 0; s < 64; s++) {
        const o = x[s], k = o & 7; if (!o || (o >> 6 & 1) !== us) continue;
        if (k === TOAD) { if (o >> 7 > 1) this.set(s, o - 128); else { this.set(s, 0); this.put(s, o >> 3 & 7 | side); this.passant(-1); this.tell(k, s, "over"); } continue; } const left = Math.max(0, (o >> 3 & 7) - 1); if (left) { this.set(s, k | left << 3 | us << 6); continue; }
        if (k !== DOOM) { this.set(s, 0); this.tell(k, s, "over"); continue; }
        const c = this.b[s], prom = this.prom[s]; this.put(s, 0); if (this.attacked(this.kings[us], us ^ 1)) { this.put(s, c, prom); this.set(s, DOOM | us << 6); } else { this.set(s, 0); this.passant(-1); this.tell(DOOM, s, "dust"); }        // (it waits while the piece covers its king)
      }
    }
    /** What lies on the square a piece of this side has gone to? A piece that is struck already doesn't wake it. */
    strike(us, s) {
      const x = this.x, c = this.b[s], t = c & 15; if (!c || c >> 4 !== us || x[s]) return; const i = 128 - us * 64 + s, k = x[i];
      if (this.risk && x[192 + s] && us === this.risk.side) { for (let j = 0; j < 2; j++) if (x[192 + s] & 1 << j) { const v = this.risk.cost[j][t] * (us ? -1 : 1); this.mg -= v; this.eg -= v; } this.set(192 + s, 0); }
      if (!k) return; this.set(i, 0); if (t === K || (k === TOAD && t === P)) { this.tell(k, s, "wasted"); return; }
      if (k === TOAD) { this.put(s, P | us * BL); this.passant(-1); this.set(s, TOAD | t << 3 | us << 6 | LASTS[TOAD] << 7); } else this.set(s, k | LASTS[k] << 3 | us << 6); this.tell(k, s, "struck");
    }
    fine(m, us) { Pos.prototype.make.call(this, m); const bad = this.illegal(us); Pos.prototype.undo.call(this); return !bad; }
    /** The piece moves, less what the curses forbid: all in their place, but a curse never leaves a side without a move. */
    gen(out, n, caps) {
      const end = super.gen(out, n, caps), us = this.turn, x = this.x, b = this.b; if (!this.hn[us] || this.open) return end;
      const takes = m => KIND(m) === PASSANT || (KIND(m) !== CASTLE && !!b[TO(m)]), tmp = this.tmp; let k = n; for (let i = n; i < end; i++) tmp[i - n] = out[i];
      for (let i = 0; i < end - n; i++) { const m = tmp[i]; if ((x[FROM(m)] & 7) === RAGE && takes(m) && this.fine(m, us)) out[k++] = m; } if (k > n) return k;
      for (let i = 0; i < end - n; i++) { const m = tmp[i], h = x[FROM(m)] & 7; if (h !== STONE && !(h === SHAME && takes(m))) out[k++] = m; } if (caps || k === end) return k;
      for (let i = n; i < k; i++) if (this.fine(out[i], us)) return k;
      for (let i = n; i < end; i++) out[i] = tmp[i - n]; return end;
    }
    every() { this.open = true; const r = this.moves(); this.open = false; return r; }
    /** Is there a capture that a raging piece has to make? */
    must() { const x = this.x, us = this.turn; let any = false; for (let s = 0; s < 64 && !any; s++) any = (x[s] & 7) === RAGE && (x[s] >> 6 & 1) === us; if (!any) return false; const out = CAPS, n = this.gen(out, 0, true); return n > 0 && (x[FROM(out[0])] & 7) === RAGE; }
    evaluate() {
      const s = super.evaluate(), x = this.x, val = this.t.val; if (!(this.hn[0] | this.hn[1])) return s; let w = 0;
      for (let q = 0; q < 64; q++) {
        const h = x[q]; if (!h) continue; const k = h & 7, n = h >> 3 & 7, v = val[this.b[q] & 15];
        w += (h >> 6 & 1 ? 1 : -1) * (k === STONE ? (12 + v * 0.05) * n : k === DOOM ? v * DUST[n] : k === TOAD ? (val[P] - val[n]) * BACK[h >> 7] : k === SHAME ? (6 + v * 0.02) * n : (5 + v * 0.015) * n);
      }
      return s + ((this.turn ? -w : w) | 0);
    }
    /** What is laid and who is struck, as text. */
    marks() { const curses = [], hexes = []; for (let s = 0; s < 64; s++) { const h = this.x[s]; if (h) hexes.push({ sq: name(s), kind: CURSES[h & 7], side: h >> 6 & 1, left: (h & 7) === TOAD ? h >> 7 : h >> 3 & 7, ...((h & 7) === TOAD ? { was: LETTER[h >> 3 & 7] } : {}) }); for (const c of [0, 1]) if (this.x[64 + c * 64 + s]) curses.push({ sq: name(s), kind: CURSES[this.x[64 + c * 64 + s]], owner: c }); } return { curses, hexes }; }
  }
  const CAPS = new Int32Array(1024), DUST = [0.92, 0.7, 0.5, 0.36];                                // (how likely a doomed piece is lost, by the turns it has left)
  const BACK = [0, 0.85, 0.76, 0.67, 0.58, 0.5, 0.42, 0.35];          // (how much of what a toad was still counts, by the turns until it is that again)

  /* Chess in which some pieces carry a ritual (RitualGame in engine/spells.py): it goes where the piece goes and is broken when the piece is
     taken. rites: [{ sq, side, value, slow }], the value in centipawns for the side it belongs to; slow: it is still being charged, and doesn't
     get on while its bearer stands on its side's first two ranks. At most four. */
  class Bound extends Pos {
    constructor(vid) { super(vid); this.rs = new Int8Array(4).fill(-1); this.rv = new Int16Array(4); this.rh = new Int16Array(4); this.ro = new Int8Array(4); this.rl = new Int32Array(4096); this.rp = 0; this.rf = new Int32Array(1100); }
    tie(rites) { rites.slice(0, 4).forEach((r, i) => this.carry(i, r.side, r.value, typeof r.sq === "number" ? r.sq : square(r.sq), r.slow)); this.rp = 0; this.keys = [this.h1, this.h2]; return this; }
    carry(i, side, value, s, slow) { const v = (side ? -1 : 1) * Math.round(value); this.ro[i] = side; this.rv[i] = v; this.rh[i] = slow ? Math.round(v * 0.35) : 0; this.mg += v; this.eg += v; this.shift(i, s); }
    shift(i, s) { const o = this.rs[i], home = q => q >= 0 && (this.ro[i] ? q > 47 : q < 16); if (home(s) !== home(o)) { const v = home(s) ? -this.rh[i] : this.rh[i]; this.mg += v; this.eg += v; } this.rl[this.rp++] = i | o + 1 << 3; if (o >= 0) { this.h1 ^= ZR1[i * 64 + o]; this.h2 ^= ZR2[i * 64 + o]; } if (s >= 0) { this.h1 ^= ZR1[i * 64 + s]; this.h2 ^= ZR2[i * 64 + s]; } else if (o >= 0) { this.mg -= this.rv[i]; this.eg -= this.rv[i]; } this.rs[i] = s; }
    copy() { const p = super.copy(); p.rs.set(this.rs); p.rv.set(this.rv); p.rh.set(this.rh); p.ro.set(this.ro); return p; }
    save() { this.rf[this.sp / 14] = this.rp; super.save(); }
    undo() { super.undo(); const to = this.rf[this.sp / 14]; while (this.rp > to) { const e = this.rl[--this.rp]; this.rs[e & 7] = (e >> 3) - 1; } }
    go(m) { super.go(m); this.rp = 0; return this; }
    make(m) { const us = this.turn, from = FROM(m), to = TO(m), k = KIND(m), at = k === PASSANT ? to + (us ? 8 : -8) : k === CASTLE ? -1 : to; super.make(m); for (let i = 0; i < 4; i++) { const s = this.rs[i]; if (s < 0) continue; if (s === from) this.shift(i, to); else if (s === at) this.shift(i, -1); } }
    /** A card has moved pieces (from: to), or taken them away (from: -1). */
    follow(go) { for (let i = 0; i < 4; i++) { const s = this.rs[i]; if (s >= 0 && go[s] !== undefined) this.shift(i, go[s]); } }
  }

  // ---------------------------------------------------------------- Drawback Chess
  const HEFT = [0, 1, 3, 3, 5, 9, 10], isDark = s => ((s & 7) + (s >> 3) & 1) === 0, far = (a, b) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
  const men = (p, t, c) => { const x = t | c * BL; for (let s = 0; s < 64; s++) if (p.b[s] === x) return true; return false; };
  /* The drawbacks (RULES in engine/drawbacks.py). ok(x, st): may this move be made? first(x, st): when a move like this can be made, only such moves
     may be. step(st, x, own): what it remembers after a move of either side. state(p, c): what it goes by when that is seen on the board.
     lost(p, c): has this side lost by it? x: the move: t the piece, f, to, got what it takes, promo, c the side. The place in this list is its number. */
  const BENTS = [null,
    { id: "gentle", ok: x => !(x.got && x.t === N) }, { id: "clergy", ok: x => !(x.got && x.t === B) }, { id: "regal", ok: x => !(x.got && x.t === Q) }, { id: "unarmed", ok: x => !(x.got && x.t === R) },
    { id: "harmless", ok: x => !(x.got && x.t === P) }, { id: "horses", ok: x => x.got !== N }, { id: "proud", ok: x => x.got !== P || x.t === P }, { id: "respect", ok: x => x.got === K || HEFT[x.got] <= HEFT[x.t] },
    { id: "edge", ok: x => !x.got || ((x.to & 7) > 0 && (x.to & 7) < 7 && x.to > 7 && x.to < 56) },
    { id: "onebite", ok: (x, st) => !(x.got && st), step: (st, x, own) => (own ? (x.got ? 1 : 0) : st) },
    { id: "norevenge", ok: (x, st) => !(x.got && st === x.to + 1), step: (st, x, own) => (own || !x.got ? 0 : x.to + 1) },
    { id: "evens", ok: (x, st) => !x.got || st === 1, step: (st, x, own) => (own ? st ^ 1 : st) },
    { id: "shortsight", ok: x => !x.got || far(x.f, x.to) <= 2 },
    { id: "knightsfirst", ok: (x, st) => !x.got || x.t === N || !st, state: (p, c) => (men(p, N, c) ? 1 : 0) },
    { id: "homeguard", ok: x => !x.got || x.got === K || (x.to < 32) === (x.c === 0) },
    { id: "restless", ok: (x, st) => st !== x.f + 1, step: (st, x, own) => (own ? x.to + 1 : st) },
    { id: "contrary", ok: (x, st) => st !== x.t, step: (st, x, own) => (own ? st : x.t) },
    { id: "homebody", ok: x => x.t !== K }, { id: "nightqueen", ok: x => x.t !== Q || isDark(x.to) },
    { id: "tiredrooks", ok: x => x.t !== R || far(x.f, x.to) <= 2 }, { id: "tiredbishops", ok: x => x.t !== B || far(x.f, x.to) <= 2 },
    { id: "onward", ok: x => (x.c ? x.to >> 3 <= x.f >> 3 : x.to >> 3 >= x.f >> 3) },
    { id: "singlesteps", ok: x => x.t !== P || Math.abs(x.to - x.f) !== 16 }, { id: "humble", ok: x => !x.promo || x.promo === N },
    { id: "stiffqueen", ok: x => x.t !== Q || (x.f & 7) === (x.to & 7) || x.f >> 3 === x.to >> 3 },
    { id: "haunted", ok: x => x.to !== 27 && x.to !== 28 && x.to !== 35 && x.to !== 36 }, { id: "dfile", ok: x => (x.to & 7) !== 3 },
    { id: "laterise", ok: (x, st) => x.t !== Q || st >= 10, step: (st, x, own) => (own ? Math.min(10, st + 1) : st) },
    { id: "nosidestep", ok: x => (x.t !== R && x.t !== Q) || x.f >> 3 !== x.to >> 3 },
    { id: "patient", ok: (x, st) => !(st && x.t === P), step: (st, x, own) => (own ? (x.t === P ? 1 : 0) : st) },
    { id: "panic", first: (x, st) => x.t === K && st === 1, state: (p, c) => (p.kings[c] >= 0 && p.attacked(p.kings[c], c ^ 1) ? 1 : 0) },
    { id: "royalwalk", first: (x, st) => x.t === K && st === 3, step: (st, x, own) => (own ? st + 1 & 3 : st) },
    { id: "lovestory", lost: (p, c) => !men(p, Q, c) }, { id: "paperking", lost: (p, c) => { const k = p.kings[c]; if (k < 0) return false; for (const s of KING[k]) if (p.b[s] && p.b[s] >> 4 !== c) return true; return false; } },
    { id: "numbers", lost: (p, c) => p.count[c] <= p.count[c ^ 1] - 2 }, { id: "lasttower", lost: (p, c) => !men(p, R, c) },
  ];
  const bentOf = id => { const i = BENTS.findIndex(d => d && d.id === id); return i < 0 ? 0 : i; }, READ = { t: 0, f: 0, to: 0, got: 0, promo: 0, c: 0 };
  /* Chess in which each side may have a drawback, a rule for that side alone (DrawbackGame in engine/drawbacks.py; tests/test_drawbacks.py compares the
     two). There is no check: take the king. A king that has just castled can still be taken on the squares it left and passed (gone).
     The start has a word more than a FEN: "gentle:-" is White's drawback and Black's; "restless.13:-" also says what it remembers, and a third
     part names the squares of a king that has just castled. "-" is no drawback, or one that this page doesn't know. */
  class Bent extends Pos {
    constructor(vid) { super(vid); this.has = new Uint8Array(2); this.mem = new Uint8Array(2); this.gone = 0; this.s1 = 0; this.s2 = 0; this.bk = new Int32Array(1100 * 3); this.open = false; this.tmp = new Int32Array(1024); this.look = new Int32Array(1024); }
    load(fen) {
      super.load(fen); const w = (fen.trim().split(/\s+/)[6] || "-:-").split(":");
      for (const c of [0, 1]) { const [id, st] = (w[c] || "-").split("."); this.has[c] = bentOf(id); this.mem[c] = +st || 0; } if (/^([a-h][1-8]){2}$/.test(w[2] || "")) this.gone = square(w[2].slice(0, 2)) + 1 | square(w[2].slice(2)) + 1 << 7; return this.hash();
    }
    /** What the drawbacks remember is no part of the position (three times the same counts for both players), but the search must tell it apart. */
    hash() { const a = this.mem[0] | this.mem[1] << 8 | (this.gone & 0x3FFF) << 16; this.s1 = a ? Math.imul(a ^ a >>> 15, 0x2C1B3C6D) ^ a : 0; this.s2 = a ? Math.imul(a ^ a >>> 13, 0x297A2D39) ^ a >>> 7 : 0; return this; }
    copy() { const p = super.copy(); p.has.set(this.has); p.mem.set(this.mem); p.gone = this.gone; p.s1 = this.s1; p.s2 = this.s2; return p; }
    save() { const k = this.sp / 14 * 3; this.bk[k] = this.mem[0] | this.mem[1] << 8 | this.gone << 16; this.bk[k + 1] = this.s1; this.bk[k + 2] = this.s2; super.save(); }
    undo() { super.undo(); const k = this.sp / 14 * 3, v = this.bk[k]; this.mem[0] = v & 255; this.mem[1] = v >> 8 & 255; this.gone = v >>> 16; this.s1 = this.bk[k + 1]; this.s2 = this.bk[k + 2]; }
    /** Does this move take a king that has just castled? (A pawn must hit the square, not walk onto it.) */
    caught(m) { const g = this.gone & 0x3FFF, to = TO(m); return g !== 0 && KIND(m) !== CASTLE && (to === (g & 127) - 1 || to === (g >> 7) - 1) && to >> 3 === (this.turn ? 0 : 7) && ((this.b[FROM(m)] & 15) !== P || (FROM(m) & 7) !== (to & 7)); }
    see(m, x) {
      const us = this.turn, k = KIND(m); x.f = FROM(m); x.t = this.b[x.f] & 15; x.c = us; x.promo = PIECE(m); x.to = k === CASTLE ? us * 56 + (TO(m) > x.f ? 6 : 2) : TO(m);
      x.got = k === CASTLE ? 0 : k === PASSANT ? P : this.gone && this.caught(m) ? K : this.b[x.to] & 15; return x;
    }
    state(c) { const D = BENTS[this.has[c]]; return D && D.state ? D.state(this, c) : this.mem[c]; }
    make(m) {
      const us = this.turn, them = us ^ 1, x = this.see(m, MOVED), caught = this.gone !== 0 && this.caught(m), mine = BENTS[this.has[us]], their = BENTS[this.has[them]]; super.make(m);
      if (caught && this.kings[them] >= 0) this.put(this.kings[them], 0);
      if (mine && mine.step) this.mem[us] = mine.step(this.mem[us], x, true); if (their && their.step) this.mem[them] = their.step(this.mem[them], x, false);
      this.gone = caught ? 1 << 14 : KIND(m) === CASTLE ? x.f + 1 | (x.f + x.to >> 1) + 1 << 7 : 0; if (this.mem[0] | this.mem[1] | this.gone | this.s1) this.hash();
    }
    gen(out, n, caps) {
      const us = this.turn, D = this.open ? null : BENTS[this.has[us]], g = this.gone & 0x3FFF, all = caps && (g || (D && D.first)); let end = super.gen(out, n, caps && !all);
      if (g) for (const s of [(g & 127) - 1, (g >> 7) - 1]) if (s >> 3 === (us ? 0 : 7) && !this.b[s]) for (const f of PAWNHIT[us ^ 1][s]) if (this.b[f] === (P | us * BL)) for (const t of [Q, R, B, N]) out[end++] = mv(f, s, t, 0);
      if (D) {
        const st = this.state(us); if (D.ok) { let k = n; for (let i = n; i < end; i++) if (D.ok(this.see(out[i], READ), st)) out[k++] = out[i]; end = k; }
        if (D.first) { const tmp = this.tmp; let k = 0; for (let i = n; i < end; i++) if (D.first(this.see(out[i], READ), st)) tmp[k++] = out[i]; if (k) { for (let i = 0; i < k; i++) out[n + i] = tmp[i]; end = n + k; } }
      }
      if (all) { let k = n; for (let i = n; i < end; i++) { const x = this.see(out[i], READ); if (x.got || x.promo) out[k++] = out[i]; } end = k; }
      return end;
    }
    every() { this.open = true; const r = this.moves(); this.open = false; return r; }
    /** Could the king really be taken, if this side did nothing about it? (For the search: a check by a piece that its drawback holds back is none, and
        following such checks would never end.) */
    peril() {
      const us = this.turn, k = this.kings[us]; if (k < 0 || !this.attacked(k, us ^ 1)) return false; if (!this.has[us ^ 1]) return true;
      this.pass(); const out = this.look, n = this.gen(out, 0, true); let r = false; for (let i = 0; i < n && !r; i++) r = TO(out[i]) === k; this.unpass(); return r;
    }
    forced(c) { return this.has[c] > 0 && !!BENTS[this.has[c]].first; }
    ended() {
      const us = this.turn, them = us ^ 1; if (this.kings[us] < 0) return -1; const a = BENTS[this.has[us]], b = BENTS[this.has[them]]; if (a && a.lost && a.lost(this, us)) return -1; if (b && b.lost && b.lost(this, them)) return 1;
      return this.count[0] === 1 && this.count[1] === 1 ? 2 : 0;
    }
    over() {
      const c = s => (s ? "b" : "w"), us = this.turn, e = this.ended(); if (e === 2) return { winner: null, why: "only the kings are left" };
      if (e) return { winner: c(e === 1 ? us : us ^ 1), why: this.kings[us] < 0 ? (this.gone >> 14 ? "took the castling king" : "took the king") : "broke the drawback" };
      if (!this.moves().length) return { winner: c(us ^ 1), why: "no legal move" }; if (this.times() >= 3) return { winner: null, why: "threefold repetition" }; return this.half >= 100 ? { winner: null, why: "fifty moves" } : null;
    }
    san(u) { const m = typeof u === "number" ? u : this.read(u); if (m === null) return u; const s = super.san(m), to = name(TO(m)); return this.caught(m) && !s.includes("x") ? ((this.b[FROM(m)] & 15) === P ? FILES[FROM(m) & 7] : "") + s.replace(to, "x" + to) : s; }
    fen() {
      const w = [0, 1].map(c => { const D = BENTS[this.has[c]]; return D ? D.id + (this.mem[c] ? "." + this.mem[c] : "") : "-"; }), g = this.gone & 0x3FFF; return `${super.fen()} ${w.join(":")}${g ? ":" + name((g & 127) - 1) + name((g >> 7) - 1) : ""}`;
    }
    view() { const v = super.view(), k = this.kings[this.turn]; v.check = k >= 0 && this.attacked(k, this.turn ^ 1); return v; }
    /** The moves that only this side's own drawback forbids now, as text. */
    barred() { const can = new Set(this.legal()); return this.ended() ? [] : this.every().map(m => this.uci(m)).filter(u => !can.has(u)); }
  }
  const MOVED = { t: 0, f: 0, to: 0, got: 0, promo: 0, c: 0 };
  /* Which of these drawbacks can this side still have, after these moves? Each is tried on all moves of the game: a move that it forbids rules it out, and
     so does a position in which it would have lost. Everything here is seen by both players. on(u) takes the next move; list(): [{ id, out }], out: the
     move (its place in the game, from 1) that ruled it out, or 0. */
  class Suspects {
    constructor(side, ids, fen) { this.side = side; this.n = 0; const at = (fen || START).trim().split(/\s+/).slice(0, 6).join(" "); this.all = ids.map(id => ({ id, out: 0, p: start("drawback", `${at} ${side ? "-:" + id : id + ":-"}`) })); }
    on(u) { this.n++; for (const a of this.all) { if (a.out) continue; const m = a.p.read(u); if (m === null) { a.out = this.n; continue; } a.p.go(m); const o = a.p.over(); if (o && (o.why === "broke the drawback" || o.why === "no legal move") && o.winner !== (this.side ? "b" : "w")) a.out = this.n; } return this; }
    left() { return this.all.filter(a => !a.out).map(a => a.id); }
    list() { return this.all.map(({ id, out }) => ({ id, out })); }
  }

  // ---------------------------------------------------------------- Double Agent
  const byHalf = (s, c) => (s < 32) === (c === 0);
  /* Chess in which each side has recruited one enemy knight or bishop (AgentGame in engine/agents.py; tests/test_agents.py compares the two).
     "T@c3": the spy on c3 turns. "A@f6": the side to move accuses its own piece on f6, wrongly. "e2e4,f6": a move after a right accusation.
     The start has a word more than a FEN: where White's spy stands and Black's, "g8:-". "-" is one that this page doesn't know (or that is no more),
     "+" one that has turned, and "!" behind it says that this side has accused already.
     at: where the knights and bishops of the start stand (0..3 White's, 4..7 Black's), -1 once taken. spy[c]: which of them side c has recruited. */
  class Agent extends Pos {
    constructor(vid) { super(vid); this.at = new Int8Array(8).fill(-1); this.spy = new Int8Array(2).fill(-1); this.fl = 0; this.s1 = 0; this.s2 = 0; this.ak = new Int32Array(1100 * 6); this.found = -1; this.wary = new Int16Array(8); }
    load(fen) {
      super.load(fen); const w = (fen.trim().split(/\s+/)[6] || "-:-").split(":");
      for (const c of [0, 1]) { let i = c * 4; for (const t of [N, B]) { let k = 0; for (let s = 0; s < 64 && k < 2; s++) if (this.b[s] === (t | c * BL)) { this.at[i + k] = s; k++; } i += 2; } }
      for (const c of [0, 1]) {
        const x = w[c] || "-", s = /^[a-h][1-8]/.test(x) ? square(x) : -1; if (x[0] === "+") this.flag(1 << c); if (x.endsWith("!")) this.flag(4 << c);
        if (s >= 0 && this.b[s] >> 4 === (c ^ 1) && [N, B].includes(this.b[s] & 15)) { let i = this.at.indexOf(s); if (i < 0) { i = (c ^ 1) * 4; this.at[i] = s; } this.spy[c] = i; }
      }
      this.keys = [this.h1, this.h2]; return this.hash();
    }
    /** Turned (1, 2), accused (4, 8), found out (16, 32), known not to be a spy (256 and up). The first two are a part of the position. */
    flag(bits) { for (let i = 0; i < 4; i++) if (bits >> i & 1 && !(this.fl >> i & 1)) { this.h1 ^= ZM1[100 + i]; this.h2 ^= ZM2[100 + i]; } this.fl |= bits; }
    hidden(c) { return this.spy[c] >= 0 && this.at[this.spy[c]] >= 0 && !(this.fl >> c & 17); }
    /** Where the spies stand: for the search, two positions that differ only in this are not the same. */
    hash() { this.s1 = 0; this.s2 = 0; for (const c of [0, 1]) if (this.hidden(c)) { const i = c * 64 + this.at[this.spy[c]]; this.s1 ^= ZR1[i]; this.s2 ^= ZR2[i]; } return this; }
    copy() { const p = super.copy(); p.at.set(this.at); p.spy.set(this.spy); p.wary.set(this.wary); p.fl = this.fl; p.s1 = this.s1; p.s2 = this.s2; p.found = this.found; return p; }
    save() {
      const k = this.sp / 14 * 6, a = this.at, o = this.ak; o[k] = a[0] + 1 | a[1] + 1 << 8 | a[2] + 1 << 16 | a[3] + 1 << 24; o[k + 1] = a[4] + 1 | a[5] + 1 << 8 | a[6] + 1 << 16 | a[7] + 1 << 24;
      o[k + 2] = this.fl; o[k + 3] = this.spy[0] + 1 | this.spy[1] + 1 << 8; o[k + 4] = this.s1; o[k + 5] = this.s2; super.save();
    }
    undo() {
      super.undo(); const k = this.sp / 14 * 6, a = this.at, o = this.ak; for (let i = 0; i < 4; i++) { a[i] = (o[k] >>> i * 8 & 255) - 1; a[i + 4] = (o[k + 1] >>> i * 8 & 255) - 1; }
      this.fl = o[k + 2]; this.spy[0] = (o[k + 3] & 255) - 1; this.spy[1] = (o[k + 3] >> 8) - 1; this.s1 = o[k + 4]; this.s2 = o[k + 5];
    }
    /** May side c turn a spy that stands here? (Whether its own king is safe afterwards is seen once it is done, as with any move.) */
    can(c, s) {
      if (this.fl >> c & 17 || !(byHalf(s, c) || this.fl >> (c ^ 1) & 1)) return false;
      const b = this.b, o = b[s], k = this.kings[c ^ 1]; b[s] = o & 15 | c * BL; const hit = k >= 0 && this.attacked(k, c); b[s] = o; return !hit;
    }
    gen(out, n, caps) { n = super.gen(out, n, caps); const us = this.turn, s = this.spy[us] >= 0 ? this.at[this.spy[us]] : -1; if (s >= 0 && this.can(us, s)) out[n++] = mv(s, s, 0, TURN); return n; }
    make(m) {
      const k = KIND(m), us = this.turn, from = FROM(m), to = TO(m), a = this.at;
      if (k === TURN || k === BLAME) {
        this.save(); this.passant(-1);
        if (k === TURN) { this.half = 0; this.put(to, this.b[to] & 15 | us * BL); this.spy[us] = a.indexOf(to); this.flag(1 << us); } else { this.half++; this.flag(4 << us | 256 << a.indexOf(to)); }
        this.turn = us ^ 1; this.h1 ^= ZT1; this.h2 ^= ZT2; if (us) this.full++;
      } else { super.make(m); if (k !== CASTLE) for (let i = 0; i < 8; i++) if (a[i] === to) a[i] = -1; else if (a[i] === from) a[i] = to; }
      this.hash();
    }
    uci(m) { const k = KIND(m); return k === TURN || k === BLAME ? (k === TURN ? "T@" : "A@") + name(TO(m)) : super.uci(m); }
    /** The squares of the pieces that the side to move can accuse. */
    accusable() { const us = this.turn; if (this.fl >> us & 4 || this.fl >> (us ^ 1) & 1 || this.check(us)) return []; return Array.from(this.at.subarray(us * 4, us * 4 + 4)).filter(s => s >= 0 && !byHalf(s, us)).map(name); }
    /** A right accusation: the piece stays, and this side still moves. */
    blame(sq) { const us = this.turn, s = square(sq); if (!this.accusable().includes(sq)) throw new Error("illegal accusation: " + sq); this.found = s; this.spy[us ^ 1] = this.at.indexOf(s); this.flag((4 << us) | 16 << (us ^ 1)); return this.hash(); }
    read(u) {
      u = u.split(",")[0]; if (u[1] !== "@") return super.read(u);
      const us = this.turn, s = square(u.slice(2)), i = this.at.indexOf(s); if (i < 0) return null;
      if (u[0] === "A") return this.found < 0 && this.accusable().includes(name(s)) && this.spy[us ^ 1] !== i ? mv(s, s, 0, BLAME) : null;
      if (u[0] !== "T" || i >> 2 === us || this.fl >> 8 + i & 1 || (this.spy[us] >= 0 && this.spy[us] !== i) || !this.can(us, s)) return null;
      const m = mv(s, s, 0, TURN); this.make(m); const bad = this.illegal(us); this.undo(); return bad ? null : m;
    }
    play(u) { const q = u.split(",")[1]; if (q && this.found < 0) this.blame(q); super.play(u); if (this.found >= 0) { this.played[this.played.length - 1] += "," + name(this.found); this.found = -1; } return this; }
    san(u) {
      const q = typeof u === "string" && u.split(",")[1]; if (q && this.found < 0) return this.copy().blame(q).san(u);
      const m = typeof u === "number" ? u : this.read(u), man = s => LETTER[this.b[s] & 15] + name(s); if (m === null) return u;
      const k = KIND(m); return (this.found >= 0 ? `caught ${man(this.found)}, ` : "") + (k === TURN ? "turn " + man(TO(m)) : k === BLAME ? "accuse " + man(TO(m)) : super.san(m));
    }
    fen() { return `${super.fen()} ${[0, 1].map(c => (this.hidden(c) ? name(this.at[this.spy[c]]) : this.fl >> c & 1 ? "+" : "-") + (this.fl >> c & 4 ? "!" : "")).join(":")}`; }
    /** A spy that can still turn is worth something, more once it stands where it can. `wary`: what a bot fears of its own pieces that may be the other side's. */
    evaluate() {
      let e = 0; for (const c of [0, 1]) if (this.hidden(c)) e += (c ? -1 : 1) * (this.fl >> (c ^ 1) & 1 || byHalf(this.at[this.spy[c]], c) ? 190 : 70);
      const w = this.wary; for (let i = 0; i < 8; i++) if (w[i] && this.at[i] >= 0 && !(this.fl >> (i >> 2 ^ 1) & 17)) e -= (i > 3 ? -1 : 1) * (byHalf(this.at[i], i >> 2) ? w[i] >> 2 : w[i]);
      return super.evaluate() + (this.turn ? -e : e);
    }
  }
  /* What a side can tell from the game about which of its own pieces is the other side's spy: how likely each of the four is (0 to 1), in the order of `at`.
     A piece that could have turned with profit and didn't is less likely, and so is one that the other side has taken itself. */
  function suspicion(fen, moves, me, wait = WAIT) {
    const p = start("agent", fen), them = me ^ 1, w = new Float64Array(8); for (let i = 0; i < 4; i++) w[me * 4 + i] = i < 2 ? 0.23 : 0.27;
    for (const u of moves) {
      const turn = p.turn, was = p.at.slice();
      if (turn === them && !(p.fl >> them & 17)) for (let i = me * 4; i < me * 4 + 4; i++) {
        const s = p.at[i]; if (s < 0 || !w[i] || u === "T@" + name(s) || !p.can(them, s)) continue;
        const m = mv(s, s, 0, TURN), old = p.spy[them]; p.make(m); const bad = p.illegal(them), lost = p.attacked(s, me) && !p.attacked(s, them); p.undo(); p.spy[them] = old; if (!bad) w[i] *= lost ? 0.85 : wait;
      }
      p.play(u); if (turn === them) for (let i = me * 4; i < me * 4 + 4; i++) if (was[i] >= 0 && p.at[i] < 0) w[i] *= 0.12;
      for (let i = me * 4; i < me * 4 + 4; i++) if (p.fl >> 8 + i & 1) w[i] = 0;
    }
    if (p.fl >> them & 17) w.fill(0); const all = w.reduce((a, b) => a + b, 0); return { p, w: all ? w.map(x => x / all) : w };
  }
  /** A bot in Double Agent: it knows its own spy, and suspects its own pieces as a person would (from level 3). { accuse } or { move }. */
  const DARE = 0.3, FEAR = 520;                            // (measured with tests/agent.js)
  function agentMove(view, moves, level, most) {
    const me = moves.length & 1, { p, w } = suspicion(view.start, moves, me);
    if (level > 2 && !view.found && (view.accuse || []).length) { let best = null, top = level > 4 ? DARE : DARE + 0.1; for (const q of view.accuse) { const i = p.at.indexOf(square(q)); if (i >= 0 && w[i] >= top) { top = w[i]; best = q; } } if (best) return { accuse: best }; }
    if (view.found) p.blame(view.found); else if (level > 2) for (let i = 0; i < 8; i++) p.wary[i] = Math.round(w[i] * FEAR);
    return { move: botMove(p, level, most) };
  }

  // ================================================================ the search
  const TTBITS = 19, TTN = 1 << TTBITS, TTM = TTN - 1;
  class Search {
    constructor(pos) {
      this.p = pos; this.v = pos.v; this.sly = pos.s1 !== undefined; this.nodes = 0; this.end = Infinity; this.cap = Infinity;
      this.tk = new Int32Array(TTN); this.tm = new Int32Array(TTN); this.ts = new Int16Array(TTN); this.td = new Int8Array(TTN); this.tf = new Uint8Array(TTN); this.tl = new Int32Array(TTN);
      this.buf = new Int32Array(MAXPLY * 600); this.sc = new Int32Array(MAXPLY * 600);
      this.kill = new Int32Array(MAXPLY * 2); this.hist = new Int32Array(32 * 64); this.answer = new Int32Array(32 * 64);
      this.pv = new Int32Array(MAXPLY * MAXPLY); this.pl = new Int32Array(MAXPLY + 1);
      this.k1 = new Int32Array(2048); this.k2 = new Int32Array(2048);
      this.nulls = new Set(); this.skip = []; this.dh = new Int32Array(2 * 64); this.last = new Int32Array(MAXPLY + 2);
      this.lmr = Array.from({ length: 32 }, (_, d) => Int8Array.from({ length: 64 }, (_, i) => (d && i ? Math.floor(0.6 + Math.log(d) * Math.log(i) / 2.1) : 0)));
    }
    stop() { if (this.first) { if (this.nodes < 60000) return; } if (this.nodes >= this.cap || (this.nodes & 511) === 0 && Date.now() >= this.end) throw STOP; }
    /** Deepen until the time, the depth or the number of nodes runs out. Calls onInfo({ depth, lines, nodes, ms }) after each depth.
        `only`: the first moves to choose from, as text (a card may have frozen a piece or shielded what could be taken).
        `twice`: the side to move has two moves (or a number: that many after the first one), until one gives check. `bind`: what the move after the first one may not
        do, as squares: a `frozen` piece can't move, a `shield`ed one can't be taken, and with `calm` nothing can be. */
    run({ ms = 1000, depth = 60, nodes = Infinity, multipv = 1, onInfo = null, only = null, twice = false, bind = null } = {}) {
      const p = this.p, t0 = Date.now(); this.end = t0 + ms; this.cap = nodes; this.nodes = 0;
      const marks = l => { const a = new Uint8Array(64); for (const q of l || []) a[typeof q === "number" ? q : square(q)] = 1; return a; };
      this.more = twice === true ? 1 : +twice || 0; this.twice = this.more > 0; this.two = new Map(); this.root = 0; this.rootBest = 0; this.bind = bind ? { from: marks(bind.frozen), at: marks(bind.shield), calm: !!bind.calm } : null;
      const e = p.ended(), every = e ? [] : p.moves(), barred = only ? every.filter(m => !only.includes(p.uci(m))) : [], first = every.filter(m => !barred.includes(m)); let res = { depth: 0, lines: [], nodes: 0, ms: 0 };
      if (!first.length) return res;
      // Horde: counting wood flatters the wall of pawns (engine against itself, the full army does better). The search is best left
      // alone with that, so only the number shown is put right.
      this.bias = p.v.horde ? Math.round(700 * Math.min(1, p.count[0] / 30) * Math.min(1, p.phase / 20)) * (p.turn ? 1 : -1) : 0;
      this.base = p.keys.length / 2 - 1; for (let i = 0; i <= this.base; i++) { this.k1[i] = p.keys[i * 2]; this.k2[i] = p.keys[i * 2 + 1]; }
      const want = Math.min(multipv, p.v.duck ? multipv : first.length), keepSp = p.sp, keepLp = p.lp;
      for (let i = 0; i < this.hist.length; i++) this.hist[i] >>= 3;
      let lines = [];
      for (let d = 1; d <= Math.min(depth, 60); d++) {
        const now = []; this.first = d === 1;
        try {
          this.skip = barred.slice();
          for (let k = 0; k < want; k++) {
            const guess = lines[k] ? lines[k].score : 0; let w = d >= 5 && Math.abs(guess) < WIN ? 28 : INF, a = Math.max(-INF, guess - w), z = Math.min(INF, guess + w), s;
            for (;;) {
              s = p.v.duck ? this.duckRoot(a, z, d) : this.node(a, z, d, 0, true);
              if (s <= a && a > -INF) { a = Math.max(-INF, a - w * 3); w *= 3; } else if (s >= z && z < INF) { z = Math.min(INF, z + w * 3); w *= 3; } else break;
              if (w > 900) { a = -INF; z = INF; w = INF; }
            }
            if (!this.pl[0]) break;
            const pv = Array.from(this.pv.subarray(0, this.pl[0])); now.push({ score: s, pv }); this.skip.push(pv[0]);
          }
        } catch (x) {
          if (x !== STOP) throw x;
          while (p.sp > keepSp) { if (this.nulls.has(p.sp - 14)) { this.nulls.delete(p.sp - 14); p.unpass(); } else p.undo(); }
          p.lp = keepLp;
          // a finished first line of the deeper look still counts
          if (now.length && now.length >= Math.min(1, want)) { const seen = new Set(now.map(l => l.pv[0])); lines = [...now, ...lines.filter(l => !seen.has(l.pv[0]))].slice(0, want); res = this.info(d, lines, t0); }
          break;
        }
        if (!now.length) break;
        lines = now.sort((x, y) => y.score - x.score); res = this.info(d, lines, t0);
        if (onInfo) onInfo(res);
        if (Math.abs(lines[0].score) > WIN && MATE - Math.abs(lines[0].score) <= d - 2 && want === 1) break;
        if (Date.now() - t0 > ms * 0.55 && ms < 1e8 && d > 3) break;           // (no time to finish another depth)
      }
      if (!res.lines.length) { const us = p.turn; let b = null, w = -INF; for (const m of first) { p.make(m); const s = -p.evaluate(); p.undo(); if (s > w) { w = s; b = m; } } p.turn = us; res = this.info(1, [{ score: w, pv: [b] }], t0); }
      return res;
    }
    info(depth, lines, t0) {
      return { depth, nodes: this.nodes, ms: Date.now() - t0, lines: lines.map(l => ({ score: l.score + (Math.abs(l.score) > WIN ? 0 : this.bias), mate: Math.abs(l.score) > WIN ? Math.sign(l.score) * Math.ceil((MATE - Math.abs(l.score)) / 2) : null, ...this.told(l.pv) })) };
    }
    told(pv) { const moves = this.longer(pv, 10); return { moves, ...(moves.own ? { two: true, own: moves.own } : {}) }; }
    /** A line as long as the search remembers it (a cut in the search shortens it; the table still knows how it goes on). */
    longer(pv, most) {
      const p = this.p.copy(), out = []; out.own = 0;       // (own: how many of the first moves are followed by another one of the same side)
      for (let k = 0; k < Math.max(pv.length, most); k++) {
        let m = pv[k]; const known = () => { const a = p.s1 !== undefined ? p.h1 ^ p.s1 : p.h1, b = p.s1 !== undefined ? p.h2 ^ p.s2 : p.h2, i = a & TTM; return this.tk[i] === b && this.tl[i] === a ? this.tm[i] : 0; };
        if (m === undefined) m = known();
        if (!m || p.ended()) break;
        const u = p.moves().find(x => x === (m & 0xFFFFF)); if (u === undefined) break;
        if (p.v.duck) {                                    // the duck's square: the one searched, or any when the king has just been taken
          const king = p.b[TO(u)] && (p.b[TO(u)] & 15) === K; let d = DUCKTO(m);
          if (d < 0) { const q = known(); if ((q & 0xFFFFF) === u) d = DUCKTO(q); }
          p.make(u); const old = p.duck; if (d < 0 || p.b[d]) { d = -1; if (king || !k) for (let q = 63; q >= 0 && d < 0; q--) if (!p.b[q] && q !== old) d = q; } p.undo(); if (d < 0) break; m = u | d + 1 << 20;
        }
        const lost = p.mine && KIND(m) !== CASTLE; out.push(m); p.go(m); if (k === out.own && k < this.more && !(lost && !p.b[TO(m)]) && !p.check(p.turn) && p.any()) { p.pass(); if (p.any()) out.own++; else p.pass(); } if (p.times() > 2) break;
      }
      return out;
    }
    repeated(ply) {                                        // this position has stood before (once is enough inside the search)
      const p = this.p, i = this.base + ply; this.k1[i] = p.h1; this.k2[i] = p.h2;
      for (let j = i - 2, k = Math.max(0, i - p.half); j >= k; j -= 2) if (this.k1[j] === p.h1 && this.k2[j] === p.h2) return true;
      return false;
    }
    score(m, ply, tt, i) {
      const p = this.p, b = p.b, val = p.t.val, k = KIND(m); let s;
      if (m === tt) s = 1 << 29;
      else if (k === DROP) s = this.hist[(PIECE(m) | p.turn * BL) * 64 + TO(m)] - 200;
      else {
        const o = b[TO(m)], c = b[FROM(m)];
        if (k === CASTLE) s = 3000;
        else if ((o && o >> 4 !== p.turn) || k === PASSANT) {
          if (p.v.atomic) s = (1 << 24) + this.blast(m) * 64;
          else s = (1 << 24) + (o ? val[o & 15] : val[P]) * 64 - val[c & 15] + (PIECE(m) ? 5000 : 0);
          if (p.v.anti) s = (1 << 24) + this.hist[c * 64 + TO(m)] - val[o & 15];
        } else if (o) s = -200000;                         // taking one's own piece: rarely right
        else if (PIECE(m)) s = PIECE(m) === Q || PIECE(m) === F ? 1 << 23 : -5000;
        else if (m === this.kill[ply * 2]) s = 1 << 22; else if (m === this.kill[ply * 2 + 1]) s = (1 << 22) - 1;
        else s = this.hist[c * 64 + TO(m)] + (ply && this.answer[this.last[ply - 1] & 2047] === m ? 40000 : 0);
      }
      this.sc[i] = s;
    }
    blast(m) {                                             // Atomic: what an explosion wins (the enemy king is everything)
      const p = this.p, us = p.turn, val = p.t.val, to = TO(m); let s = -val[p.b[FROM(m)] & 15] + (KIND(m) === PASSANT ? val[P] : val[p.b[to] & 15]);
      for (const q of KING[to]) { const c = p.b[q]; if (!c || (c & 15) === P || q === FROM(m)) continue; s += c >> 4 === us ? -val[c & 15] : val[c & 15]; }
      return s;
    }
    pick(from, i, n) { const sc = this.sc, mb = this.buf; let k = i; for (let j = i + 1; j < n; j++) if (sc[j] > sc[k]) k = j; if (k !== i) { const a = mb[i], s = sc[i]; mb[i] = mb[k]; sc[i] = sc[k]; mb[k] = a; sc[k] = s; } return mb[i]; }
    line(ply, m) { const w = ply * MAXPLY, r = w + MAXPLY, n = this.pl[ply + 1]; this.pv[w] = m; for (let i = 0; i < n && i < MAXPLY - ply - 2; i++) this.pv[w + 1 + i] = this.pv[r + i]; this.pl[ply] = n + 1; }

    node(a, z, d, ply, cut) {
      const p = this.p, v = this.v; this.nodes++; this.stop(); this.pl[ply] = 0;
      if (ply) {
        const e = p.ended(); if (e) return e === 2 ? 0 : e > 0 ? MATE - ply : -MATE + ply;
        if (p.half >= 100 || this.repeated(ply)) return 0;
        if (ply >= MAXPLY - 4) return p.evaluate();
        if (a < -MATE + ply) a = -MATE + ply; if (z > MATE - ply - 1) z = MATE - ply - 1; if (a >= z) return a;
      } else this.repeated(0);
      const us = p.turn, danger = v.secret ? p.peril() : v.free ? p.kings[us] >= 0 && p.attacked(p.kings[us], us ^ 1) : p.check(us);
      if (danger) d++;
      const struck = p.hn ? p.hn[us] > 0 : !!v.secret && p.forced(us); if (d <= 0 && struck && p.hn && p.must()) d = 1;
      if (d <= 0) return this.quiet(a, z, ply, 0);
      const extra = this.more - ply, held = ply && ply <= Math.max(1, this.more) ? this.bind : null, odd = held || (!ply && (this.twice || this.bind));      // (a card decides here: nothing the table knows holds)
      const more = ply && extra > 0 ? extra : 0, h1 = more ? p.h1 ^ ZM1[more] : this.sly ? p.h1 ^ p.s1 : p.h1, h2 = more ? p.h2 ^ ZM2[more] : this.sly ? p.h2 ^ p.s2 : p.h2;      // (with moves still to come in the same turn, a position is another one)
      const pvn = z - a > 1, i = h1 & TTM; let tm = odd && !ply ? this.rootBest : 0, hit = !odd && this.tk[i] === h2 && this.tl[i] === h1;
      if (hit) {
        tm = this.tm[i]; let s = this.ts[i]; if (s > WIN) s -= ply; else if (s < -WIN) s += ply;
        if (ply && !pvn && this.td[i] >= d && p.half < 90) { const f = this.tf[i]; if (f === 0 || (f === 1 && s >= z) || (f === 2 && s <= a)) return s; }
      }
      let ev = -INF; const quietNode = !danger && !v.anti && !held && !struck && !more;                      // (with a piece frozen, how the board looks says little: no shortcuts)
      if (quietNode && !pvn && ply) {
        ev = p.evaluate();
        if (d <= 6 && ev - 85 * d >= z && Math.abs(z) < WIN) return ev;                  // so far ahead that a shallow look won't change it
        if (d >= 3 && ev >= z && !v.racing && !v.horde && this.pieces(us) && cut) {      // let the other side move twice: still ahead?
          const r = 2 + (d >> 2) + Math.min(2, (ev - z) / 200 | 0); this.nulls.add(p.sp); p.pass(); this.last[ply] = 0;
          const s = -this.node(-z, -z + 1, d - 1 - r, ply + 1, false); this.nulls.delete(p.sp - 14); p.unpass();
          if (s >= z) return s > WIN ? z : s;
        }
      }
      if (!hit && !odd && d >= 5) d--;                      // nothing known here yet: a little shallower
      const base = ply * 600, n = p.gen(this.buf, base, false), mb = this.buf; let best = -INF, bm = 0, seen = 0, a0 = a, kept = 0;
      for (let j = base; j < n; j++) this.score(mb[j], ply, tm, j);
      for (let j = base; j < n; j++) {
        const m = this.pick(base, j, n), k = KIND(m), to = TO(m), o = p.b[to], c = p.b[FROM(m)];
        if (!ply && this.skip.includes(m)) continue;
        if (held && this.barred(m, held)) { kept++; continue; }
        const cap = (o && o !== DUCK) || k === PASSANT;
        if (v.free && o && (o & 15) === K) { this.pv[ply * MAXPLY] = m; this.pl[ply] = 1; return MATE - ply - 1; }       // the king can be taken
        const slot = (k === DROP ? PIECE(m) | us * BL : c) * 64 + to;
        // late quiet moves far below what is needed
        if (quietNode && !pvn && ply && seen > 3 && !cap && !PIECE(m) && best > -WIN) { if (d <= 5 && seen > 4 + d * d * (v.drops ? 2.4 : 1.4)) continue; if (d <= 4 && ev + 110 + 95 * d <= a) continue; }
        p.make(m); if (p.illegal(us)) { p.undo(); continue; }
        seen++; this.last[ply] = slot;
        const chk = !v.free && !v.anti && p.check(us ^ 1);
        let s; if (!ply) this.root = m;
        if (extra > 0 && !chk && this.again(m, ply)) s = this.second(a, z, d - 1, seen === 1, ply);
        else if (seen === 1) s = -this.node(-z, -a, d - 1, ply + 1, false);
        else {
          let r = 0;
          if (d >= 3 && seen > 3 && !cap && (!PIECE(m) || k === DROP) && !danger) { r = this.lmr[Math.min(31, d)][Math.min(63, seen)]; if (chk) r--; if (pvn) r--; if (this.hist[slot] > 3000) r--; r = Math.max(0, Math.min(d - 2, r)); }
          s = -this.node(-a - 1, -a, d - 1 - r, ply + 1, true);
          if (s > a && r) s = -this.node(-a - 1, -a, d - 1, ply + 1, true);
          if (s > a && s < z) s = -this.node(-z, -a, d - 1, ply + 1, false);
        }
        p.undo();
        if (s > best) { best = s; if (s > a) { a = s; bm = m; this.line(ply, m); if (!ply) this.rootBest = m; } }
        if (a >= z) {
          if (!cap) {
            if (this.kill[ply * 2] !== m) { this.kill[ply * 2 + 1] = this.kill[ply * 2]; this.kill[ply * 2] = m; }
            this.hist[slot] += d * d * 8; if (this.hist[slot] > 1 << 20) for (let q = 0; q < this.hist.length; q++) this.hist[q] >>= 1;
            if (ply) this.answer[this.last[ply - 1] & 2047] = m;
          }
          break;
        }
      }
      if (!seen) {
        if (kept) { this.bind = null; try { return this.node(a0, z, d, ply, cut); } finally { this.bind = held; } }      // (a card never leaves a side without a move)
        if (!ply && this.skip.length) return -INF;
        if (best > -INF) return best;
        if (v.anti || v.duck) return MATE - ply;             // no moves left wins
        if (v.secret) return -MATE + ply;                    // (and in Drawback Chess it loses)
        return p.check(us) ? -MATE + ply : 0;
      }
      if (odd || (!ply && this.skip.length)) return best;
      let s = best; if (s > WIN) s += ply; else if (s < -WIN) s -= ply;
      this.tk[i] = h2; this.tl[i] = h1; this.tm[i] = bm || tm; this.ts[i] = s; this.td[i] = Math.min(100, d); this.tf[i] = best >= z ? 1 : best > a0 ? 0 : 2;
      return best;
    }
    /** A first look at the position as it stands: only the captures, for the side to move. */
    glance() { this.end = this.cap = Infinity; this.nodes = 0; this.first = this.twice = false; this.more = 0; this.bind = null; return this.quiet(-INF, INF, 0, 0); }
    /** Does a card forbid this move, the one after the first? A shield goes where its piece goes. */
    barred(m, x) {
      const p = this.p, k = KIND(m), to = TO(m); if (x.from[FROM(m)]) return true;
      if (k === CASTLE || (k !== PASSANT && !p.b[to])) return false; if (x.calm) return true;
      const at = k === PASSANT ? to + (p.turn ? 8 : -8) : to, r = this.root; if (this.twice) return !!x.at[at];
      if (KIND(r) === CASTLE) { const us = p.turn ^ 1; if (at === us * 56 + (TO(r) > FROM(r) ? 5 : 3)) return !!x.at[TO(r)]; }
      return !!x.at[at === TO(r) ? FROM(r) : at];
    }
    /** After one of several moves in a row: is the other side still able to move (or the game is over), and is there a next one? */
    again(m, ply) {
      let ok = ply ? undefined : this.two.get(m); if (ok === undefined) { const p = this.p; ok = !(p.mine && KIND(m) !== CASTLE && !p.b[TO(m)]) && p.any(); if (ok) { p.pass(); ok = p.any(); p.unpass(); } if (!ply) this.two.set(m, ok); }
      return ok;
    }
    second(a, z, d, first, ply) {
      const p = this.p; this.nulls.add(p.sp); p.pass(); let s = first ? this.node(a, z, d, ply + 1, false) : this.node(a, a + 1, d, ply + 1, true);
      if (!first && s > a && s < z) s = this.node(a, z, d, ply + 1, false); this.nulls.delete(p.sp - 14); p.unpass(); return s;
    }
    pieces(c) { const b = this.p.b; let k = 0; for (let s = 0; s < 64; s++) { const o = b[s]; if (o && o !== DUCK && o >> 4 === c && (o & 15) !== P && (o & 15) !== K && ++k > 1) return true; } return this.v.drops && k > 0; }

    // captures until the position is calm
    quiet(a, z, ply, q) {
      const p = this.p, v = this.v; if (q) { this.nodes++; this.stop(); } this.pl[ply] = 0;
      if (q) { const e = p.ended(); if (e) return e === 2 ? 0 : e > 0 ? MATE - ply : -MATE + ply; }
      if (ply >= MAXPLY - 4 || q > 24) return p.evaluate();
      const us = p.turn, base = ply * 600, val = p.t.val, mb = this.buf, held = ply && ply <= Math.max(1, this.more) ? this.bind : null; let best, n;
      if (v.anti) {                                         // a forced capture is no choice: follow it to the end
        n = p.gen(mb, base, false); if (n === base) return MATE - ply;
        const m0 = mb[base]; if (!(p.b[TO(m0)] || KIND(m0) === PASSANT) || q > 10) return p.evaluate();
        best = -INF;
      } else {
        best = p.evaluate(); if (best >= z) return best; if (best > a) a = best;
        n = p.gen(mb, base, true);
      }
      for (let j = base; j < n; j++) this.score(mb[j], ply, 0, j);
      const still = best;
      for (let j = base; j < n; j++) {
        if (v.anti ? j - base >= (q < 3 ? 6 : 3) : q > 4 && j - base >= (q > 8 ? 1 : 3)) break;            // (long chains: only the best of them)
        const m = this.pick(base, j, n), o = p.b[TO(m)]; if (held && this.barred(m, held)) continue;
        if (v.free && o && (o & 15) === K) return MATE - ply - 1;
        if (!v.anti) {
          if (v.atomic) { const g = this.blast(m); if (g <= 0 || still + g + 120 <= a) continue; }
          else {
            const gain = (o ? val[o & 15] : KIND(m) === PASSANT ? val[P] : 0) + (PIECE(m) ? val[PIECE(m)] : 0);
            if (still + gain + 150 <= a) continue;
            if (q > 0 && o && val[p.b[FROM(m)] & 15] > val[o & 15] + 60 && this.guarded(TO(m), us ^ 1)) continue;        // a bad trade
          }
        }
        p.make(m); if (p.illegal(us)) { p.undo(); continue; }
        const s = -this.quiet(-z, -a, ply + 1, q + 1); p.undo();
        if (s > best) { best = s; if (s > a) { a = s; this.line(ply, m); } }
        if (a >= z) break;
      }
      return best;
    }
    guarded(s, by) { return this.p.attacked(s, by); }

    // ================================================================ Duck Chess: a move, then the duck
    // The duck has some forty squares after every move. Trying them all is hopeless, and pointless: a square matters only
    // when it gets in the way of the other side's best answer. So: place it, see the answer, place it in the way of that
    // answer, and so on, until the answer can no longer be stopped.
    threat() {                                             // where the duck stops the worst capture the other side has now (they are to move)
      const p = this.p, b = p.b, them = p.turn, us = them ^ 1, val = p.t.val, base = (MAXPLY - 2) * 600, n = p.gen(this.buf, base, true); let top = 0, sq = -1;
      for (let j = base; j < n; j++) {
        const m = this.buf[j], from = FROM(m), to = TO(m), o = b[to]; if (!o || o === DUCK || o >> 4 !== us) continue;
        const king = (o & 15) === K; let g = king ? 1e6 : val[o & 15]; if (!king && p.attacked(to, us)) g -= val[b[from] & 15] > 9000 ? 2000 : val[b[from] & 15];
        if (g <= top) continue;
        const t = b[from] & 15; if (t === N || t === P || t === K) { if (king) return -1; continue; }
        const w = between(from, to); if (!w.length) { if (king) return -1; continue; }
        top = g; sq = w[w.length - 1];
      }
      return sq;
    }
    /** After our piece has moved (they are to move, the duck still where it was): place the duck and search. Returns the value for us; this.dsq is the square. */
    placed(a, z, d, ply, oldDuck, hint) {
      const p = this.p, us = p.turn ^ 1, tried = new Uint8Array(64), sp = p.sp; let best = -INF, bsq = -1, sq = -1;
      const lift = p.lp, h1 = p.h1, h2 = p.h2, dk = p.duck;
      const back = () => { while (p.lp > lift) { const e = p.log[--p.lp], s = e & 63; p.b[s] = e >> 6 & 63; } p.h1 = h1; p.h2 = h2; p.duck = dk; };
      // the first square: the one remembered, the one that stops their worst capture, or one that has served well
      p.setDuck(-1);
      const free = s => s >= 0 && s !== oldDuck && !p.b[s] && !tried[s];
      const none = p.lp, n1 = p.h1, n2 = p.h2;
      const t = d > 0 || hint < 0 ? this.threat() : -1;
      if (free(hint)) sq = hint; else if (free(t)) sq = t; else sq = this.usual(us, tried, oldDuck);
      let rounds = d <= 0 ? 1 : d === 1 ? 3 : ply === 0 ? 14 : ply === 1 ? 6 : 4, second = free(t) && t !== sq ? t : -1;
      while (sq >= 0 && rounds-- > 0) {
        tried[sq] = 1; p.put(sq, DUCK); p.duck = sq;
        const lo = Math.max(a, best);
        let s;
        if (d <= 0) s = -this.duckQuiet(-z, -lo, ply + 1, 1 - d); else s = -this.duckNode(-z, -lo, d - 1, ply + 1);
        const reply = d <= 0 ? 0 : this.reply;
        while (p.lp > none) { const e = p.log[--p.lp], q = e & 63; p.b[q] = e >> 6 & 63; } p.h1 = n1; p.h2 = n2; p.duck = -1;
        if (s > best) { best = s; bsq = sq; if (s > a) this.keep = Array.from(this.pv.subarray((ply + 1) * MAXPLY, (ply + 1) * MAXPLY + this.pl[ply + 1])); }
        if (best >= z || best > WIN) break;
        // next: in the way of their answer
        sq = -1;
        if (second >= 0) { if (free(second)) sq = second; second = -1; }
        if (sq < 0 && reply) {
          const f = FROM(reply), to = TO(reply), way = KIND(reply) === CASTLE ? between(f, to) : between(f, to);
          for (let i = way.length - 1; i >= 0 && sq < 0; i--) if (free(way[i])) sq = way[i];
          if (sq < 0 && free(to)) sq = to;
        }
      }
      back();
      this.dsq = bsq; if (best >= z && bsq >= 0) this.dh[us * 64 + bsq] += d > 0 ? d * d : 1;
      if (p.sp !== sp) throw new Error("stack");
      return best;
    }
    usual(us, tried, oldDuck) {                            // no threat to stop: a square that has often been best, near their king otherwise
      const p = this.p, ek = p.kings[us ^ 1]; let k = -1, w = -1;
      for (let s = 0; s < 64; s++) { if (p.b[s] || tried[s] || s === oldDuck) continue; const g = this.dh[us * 64 + s] * 4 + (ek >= 0 && near(s, ek) ? 3 : 0) + (s >> 3 >= 2 && s >> 3 <= 5 ? 1 : 0); if (g > w) { w = g; k = s; } }
      return k;
    }
    duckNode(a, z, d, ply) {
      const p = this.p; this.nodes++; this.stop(); this.pl[ply] = 0; this.reply = 0;
      const us = p.turn; if (p.kings[us] < 0) return -MATE + ply;
      if (ply && (p.half >= 100 || this.repeated(ply))) return 0; if (!ply) this.repeated(0);
      if (ply >= MAXPLY - 6) return p.evaluate();
      const danger = p.attacked(p.kings[us], us ^ 1); if (danger && d < 6 && ply < 40) d++;
      if (d <= 0) return this.duckQuiet(a, z, ply, 0);
      const i = p.h1 & TTM, hit = this.tk[i] === p.h2 && this.tl[i] === p.h1, pvn = z - a > 1; let tm = 0;
      if (hit) { tm = this.tm[i]; let s = this.ts[i]; if (s > WIN) s -= ply; else if (s < -WIN) s += ply; if (ply && this.td[i] >= d) { const f = this.tf[i]; if ((f === 0 && !pvn) || (f === 1 && s >= z) || (f === 2 && s <= a)) { this.reply = tm; return s; } } }
      const base = ply * 600, n = p.gen(this.buf, base, false), mb = this.buf, tb = tm & 0xFFFFF;
      if (n === base) return MATE - ply;                     // stalemated: that wins
      for (let j = base; j < n; j++) { const o = p.b[TO(mb[j])]; if (o && o !== DUCK && (o & 15) === K && o >> 4 !== us && KIND(mb[j]) !== CASTLE) { this.pv[ply * MAXPLY] = mb[j]; this.pl[ply] = 1; this.reply = mb[j]; return MATE - ply - 1; } }
      let ev = 0; if (!pvn && !danger && ply) { ev = p.evaluate(); if (d <= 3 && ev - 140 * d >= z && Math.abs(z) < WIN) return ev; }
      for (let j = base; j < n; j++) this.score(mb[j], ply, tb, j);
      let best = -INF, bm = 0, seen = 0; const a0 = a, old = p.duck;
      for (let j = base; j < n; j++) {
        const m = this.pick(base, j, n), o = p.b[TO(m)], cap = !!o || KIND(m) === PASSANT, slot = p.b[FROM(m)] * 64 + TO(m);
        if (!ply && this.skip.some(x => (x & 0xFFFFF) === m)) continue;      // (another line is another move, not the same with the duck elsewhere)
        if (!cap && !PIECE(m) && ply && best > -WIN && !danger) { if (d <= 3 && seen > 6 + d * 7) continue; if (d <= 2 && !pvn && ev + 160 + 130 * d <= a) continue; }
        p.make(m); seen++;
        const hint = m === tb ? DUCKTO(tm) : -1; let r = 0;
        if (d >= 2 && seen > 4 && !cap && !danger) r = Math.min(d - 1, 1 + (seen > 14 ? 1 : 0));
        let s = this.placed(seen > 1 ? a : a, seen > 1 ? a + 1 : z, d - 1 - r + 1 - 1, ply, old, hint);
        if (seen > 1 && s > a && (r || s < z)) s = this.placed(a, z, d - 1, ply, old, this.dsq);
        p.undo();
        if (s > best) { best = s; const mm = m | this.dsq + 1 << 20; if (s > a) { a = s; bm = mm; const w = ply * MAXPLY, kp = this.keep || []; this.pv[w] = mm; for (let q = 0; q < kp.length && q < MAXPLY - ply - 2; q++) this.pv[w + 1 + q] = kp[q]; this.pl[ply] = Math.min(kp.length, MAXPLY - ply - 2) + 1; } else if (!bm) bm = mm; }
        if (a >= z) { if (!cap) { if (this.kill[ply * 2] !== m) { this.kill[ply * 2 + 1] = this.kill[ply * 2]; this.kill[ply * 2] = m; } this.hist[slot] += d * d * 8; } break; }
      }
      this.reply = bm;
      if (!ply && this.skip.length) return best;
      let s = best; if (s > WIN) s += ply; else if (s < -WIN) s -= ply;
      this.tk[i] = p.h2; this.tl[i] = p.h1; this.tm[i] = bm; this.ts[i] = s; this.td[i] = d; this.tf[i] = best >= z ? 1 : best > a0 ? 0 : 2;
      return best;
    }
    duckRoot(a, z, d) { this.keep = []; return this.duckNode(a, z, d, 0); }
    duckQuiet(a, z, ply, q) {
      const p = this.p; if (q) { this.nodes++; this.stop(); } this.pl[ply] = 0; this.reply = 0;
      const us = p.turn, val = p.t.val; if (p.kings[us] < 0) return -MATE + ply; if (ply >= MAXPLY - 6 || q > 8) return p.evaluate();
      let best = p.evaluate(); const base = ply * 600, mb = this.buf, n = p.gen(mb, base, true);
      for (let j = base; j < n; j++) { const o = p.b[TO(mb[j])]; if (o && (o & 15) === K) { this.reply = mb[j]; return MATE - ply - 1; } this.score(mb[j], ply, 0, j); }
      if (best >= z) return best; if (best > a) a = best;
      const still = best, old = p.duck;
      for (let j = base; j < n; j++) {
        const m = this.pick(base, j, n), o = p.b[TO(m)], gain = (o ? val[o & 15] : KIND(m) === PASSANT ? val[P] : 0) + (PIECE(m) ? val[PIECE(m)] : 0);
        if (still + gain + 150 <= a) continue;
        p.make(m); const s = this.placed(a, z, -q - 1 + 1, ply, old, -1); p.undo();
        if (s > best) { best = s; if (s > a) { a = s; this.reply = m; } }
        if (a >= z) break;
      }
      return best;
    }
  }
  const STOP = { stop: true };

  // ================================================================ playing as a bot
  // strength 1 to 8: time (ms), depth, how loosely it chooses (centipawns), how many moves it weighs
  const LEVELS = [null, { ms: 150, depth: 1, noise: 230, lines: 14 }, { ms: 200, depth: 2, noise: 140, lines: 10 }, { ms: 300, depth: 3, noise: 85, lines: 8 }, { ms: 400, depth: 4, noise: 50, lines: 6 },
    { ms: 700, depth: 6, noise: 28, lines: 4 }, { ms: 1000, depth: 9, noise: 14, lines: 3 }, { ms: 1700, depth: 16, noise: 5, lines: 2 }, { ms: 3000, depth: 60, noise: 0, lines: 1 }];
  function botMove(pos, level, most) {
    const L = LEVELS[level] || LEVELS[3], r = new Search(pos).run({ ms: Math.max(40, Math.min(L.ms, most || L.ms)), depth: L.depth, multipv: L.lines });
    if (!r.lines.length) { const m = pos.moves(); if (!m.length) return null; const k = m[Math.random() * m.length | 0]; return pos.v.duck ? pos.uci(k | square(pos.duckSquares(pos.uci(k))[0]) + 1 << 20) : pos.uci(k); }
    const top = r.lines[0].score, pool = r.lines.filter(l => l.score >= top - L.noise * 1.8 && l.score > -WIN || l === r.lines[0]);
    let best = r.lines[0]; if (L.noise && Math.abs(top) < WIN) { let w = -INF; for (const l of pool) { const s = l.score + (Math.random() - 0.5) * 2 * L.noise; if (s > w) { w = s; best = l; } } }
    return pos.uci(best.moves[0]);
  }

  // ---------------------------------------------------------------- Fog of war, played fairly: the bot is given only what it can see
  // It keeps a picture of where the hidden pieces may stand, tries several such boards, and plays the move that does best on all of them.
  class FogMind {
    constructor() { this.known = new Map(); this.ply = -1; }                    // square -> { c, seen: how many turns ago }
    /** rows: the board as this side sees it ("?" for fog). */
    look(rows, me, ply) {
      const now = new Map(), vis = new Set();
      rows.forEach((row, y) => row.forEach((c, x) => { const s = (7 - y) * 8 + x; if (c === "?") return; vis.add(s); if (c && (c[0] === "b" ? 1 : 0) !== me) now.set(s, { c, age: 0 }); }));
      const full = { P: 8, N: 2, B: 2, R: 2, Q: 1, K: 1 }, left = { ...full };
      for (const k of now.values()) left[k.c[1]]--;
      // pieces seen before and hidden now, newest first; then the ones never seen, where they started
      const old = [...this.known].filter(([s]) => !vis.has(s)).sort((a, b) => a[1].age - b[1].age);
      for (const [s, k] of old) if (left[k.c[1]] > 0 && !now.has(s)) { left[k.c[1]]--; now.set(s, { c: k.c, age: k.age + 1 }); }
      this.known = now; this.left = left; this.vis = vis; this.ply = ply;
      return this;
    }
    /** One board it might be: what is known, and the rest placed where they could be. */
    guess(rows, me, taken) {
      const them = me ^ 1, col = them ? "b" : "w", g = rows.map(r => r.map(c => (c === "?" ? "" : c))), at = s => g[7 - (s >> 3)][s & 7], set = (s, c) => { g[7 - (s >> 3)][s & 7] = c; };
      const hidden = []; for (let s = 0; s < 64; s++) if (!this.vis.has(s)) hidden.push(s);
      const homes = { R: [0, 7], N: [1, 6], B: [2, 5], Q: [3], K: [4], P: [8, 9, 10, 11, 12, 13, 14, 15] }, flip = s => (them ? s ^ 56 : s);
      for (const [s, k] of this.known) if (!at(s) && !this.vis.has(s)) { if (k.c[1] !== "K" && k.age > 1 && Math.random() < 0.12 * k.age) continue; set(s, k.c); }
      const need = { ...this.left }; const lost = { ...taken };
      for (const t of ["K", "Q", "R", "B", "N", "P"]) {
        let n = need[t] - (t === "K" ? 0 : lost[t] || 0);
        for (const h of homes[t].map(flip)) if (n > 0 && !this.vis.has(h) && !at(h) && (t === "K" || t === "P" || Math.random() < 0.75)) { set(h, col + t); n--; }
        for (let k = 0; k < 40 && n > 0; k++) { const s = hidden[Math.random() * hidden.length | 0]; if (s === undefined) break; const r = s >> 3; if (at(s) || (t === "P" && (r === 0 || r === 7))) continue; set(s, col + t); n--; }
        if (t === "K" && n > 0) return null;
      }
      return g;
    }
  }
  function fogMove(mind, view, level) {
    // view: { rows, turn, legal, taken: { P, N, ... } what it has captured, castling, ep }
    const me = view.turn === "b" ? 1 : 0, L = LEVELS[level] || LEVELS[3], legal = view.legal; if (!legal.length) return null;
    mind.look(view.rows, me, view.ply);
    // the king in plain sight: take it
    for (const u of legal) { const c = view.rows[8 - +u[3]][FILES.indexOf(u[2])]; if (c && c !== "?" && c[1] === "K" && c[0] !== view.turn) return u; }
    const sum = new Map(legal.map(u => [u, 0])), boards = [1, 2, 3, 4, 5, 6, 8, 10, 12][level] || 4; let done = 0;
    for (let k = 0; k < boards * 3 && done < boards; k++) {
      const g = mind.guess(view.rows, me, view.taken || {}); if (!g) continue;
      const fen = g.map(r => { let o = "", e = 0; for (const c of r) { if (!c) { e++; continue; } if (e) { o += e; e = 0; } o += c[0] === "w" ? c[1] : c[1].toLowerCase(); } return o + (e || ""); }).join("/") + ` ${view.turn} ${view.castling || "-"} ${view.ep || "-"} 0 1`;
      let p; try { p = new Pos("fog").load(fen); } catch (e) { continue; }
      const r = new Search(p).run({ ms: L.ms / boards + 30, depth: Math.min(6, L.depth), multipv: Math.min(10, legal.length) }); if (!r.lines.length) continue;
      const got = new Map(r.lines.map(l => [p.uci(l.moves[0]), Math.max(-1500, Math.min(1500, l.score))])), low = Math.min(...got.values()) - 40;
      for (const u of legal) sum.set(u, sum.get(u) + (got.has(u) ? got.get(u) : low)); done++;
    }
    let best = null, w = -Infinity;
    for (const [u, s] of sum) { const v = s / Math.max(1, done) + (Math.random() - 0.5) * 2 * (L.noise + 4); if (v > w) { w = v; best = u; } }
    return best;
  }

  // ================================================================ the worker: one job per message
  const minds = {};
  function serve(job, post) {
    try {
      if (job.do === "analyse") {
        const p = start(job.v, job.fen, job.mines); for (const u of job.moves || []) p.play(u);
        const show = r => ({ id: job.id, depth: r.depth, nodes: r.nodes, nps: r.ms ? Math.round(r.nodes / r.ms * 1000) : 0, ms: r.ms, lines: r.lines.map(l => { const t = lineText(p, l, job.long || 14); return { score: t.score, mate: t.mate, moves: t.moves }; }) });
        const o = p.over(); if (o) { post({ id: job.id, over: o, lines: [], done: true, depth: 0, nodes: 0, ms: 0 }); return; }
        const r = new Search(p).run({ ms: job.ms || 1000, depth: job.depth || 60, multipv: job.lines || 1, only: job.only, onInfo: x => post(show(x)) });
        post({ ...show(r), done: true });
      } else if (job.do === "bot") {
        const t0 = Date.now(); let u;
        if (VARS[job.v].agent) { post({ id: job.id, ...agentMove(job.secret, job.moves, job.level, job.most), done: true }); return; }
        if (job.view) { const k = job.room || "x"; if (!minds[k] || job.view.ply <= 1) minds[k] = new FogMind(); u = fogMove(minds[k], job.view, job.level); }
        else {
          // Drawback Chess: the bot knows its own drawback. The good ones also work out what the other side can still have, as a person would, and count on it when one is left
          let fen = job.fen; const k = job.secret; if (k) { fen = k.start; const me = job.moves.length & 1; if (job.level >= 5 && k.pool.length) { const s = new Suspects(me ^ 1, k.pool, fen); for (const m of job.moves) s.on(m); const l = s.left(); if (l.length === 1) { const w = fen.split(" "), d = w[6].split(":"); d[me ^ 1] = l[0]; w[6] = d.join(":"); fen = w.join(" "); } } }
          const p = start(job.v, fen); for (const m of job.moves || []) p.play(m); u = botMove(p, job.level, job.most);
        }
        post({ id: job.id, move: u, ms: Date.now() - t0, done: true });
      }
    } catch (e) { post({ id: job.id, error: String(e && e.message || e), done: true }); }
  }
  /** A line as text: moves, how they are written, and the score for the side to move. */
  function lineText(p, l, most) {
    const q = p.copy(), moves = [], sans = [];
    for (const m of l.moves.slice(0, most)) {
      const u = q.uci(m); let ok = q.read(q.v.duck && DUCKTO(m) < 0 ? u + "," + (q.duckSquares(u)[0] || "") : u); if (ok === null) break;
      sans.push(q.san(ok)); moves.push(q.uci(ok)); q.go(ok); if (moves.length <= (l.own || 0)) q.pass(); if (q.ended()) break;
    }
    return { score: l.score, mate: l.mate, moves, sans, ...(l.two ? { two: true, own: l.own } : {}) };
  }

  return { start, start960, between, Pos, Mined, Cursed, Bound, Bent, Agent, suspicion, agentMove, DARE, FEAR, BENTS: BENTS.slice(1).map(d => d.id), Suspects, CURSES, HARM, Search, VARS, botMove, FogMind, fogMove, serve, lineText, LEVELS, MATE, WIN, name, square };
});

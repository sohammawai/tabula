/* Tabula piece sets: original SVG artwork (45x45 viewBox), drawn for this app.
   window.TabulaPieces.symbols(set) -> SVG <symbol> markup, ids "<set>-<w|b><K|Q|R|B|N|P>" (and A, F: Chaturanga's
   elephant and counsellor, for the Play page).
   window.TabulaPieces.names -> { id: display name }, in menu order.
   window.TabulaPieces.setLook(set => values) -> the owner's own outline, texture, light and colours (piecelook.js) for each set.

   Seven drawings ("geometries") and a set of finishes:
     modern  - rounded, simple silhouettes (Tabula, Ivory, Ink, Midnight, Glass, Neon)
     classic - Staunton-style silhouettes (Classic, Wood, Marble, Royal, Sculpted)
     turned  - broad pieces off a lathe, with a bold outline (Birch)
     match   - tall Staunton pieces as at a title match: ringed stems, a carved knight (Championship)
     flat    - geometric shapes, no outlines (Flat)
     pixel   - 8-bit, drawn on a 15 x 15 grid (Pixel)
     letters - lettered tokens, for notation practice (Letters) */
(function () {
  "use strict";
  const MODERN = {
    P: { body: ['<circle cx="22.5" cy="13.2" r="5.6"/>',
                '<path d="M17.2 22.4c0-1.6 2.3-3 5.3-3s5.3 1.4 5.3 3c0 .9-.6 1.6-1.6 2.1 1.5 3.3 4 6.2 4.6 10.5H14.2c.6-4.3 3.1-7.2 4.6-10.5-1-.5-1.6-1.2-1.6-2.1z"/>',
                '<rect x="11.5" y="35" width="22" height="4.6" rx="2.3"/>'], detail: [] },
    R: { body: ['<path d="M11.5 9.5h4.2v3.2h3.9V9.5h5.8v3.2h3.9V9.5h4.2v7.3c0 .8-.7 1.5-1.5 1.5h-19c-.8 0-1.5-.7-1.5-1.5z"/>',
                '<path d="M14.6 18.3h15.8l1.4 16.7H13.2z"/>', '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M14.6 18.3h15.8', 'M13.6 31.2h17.8'] },
    N: { body: ['<path d="M14.2 35c-.2-5.2 1.7-8.6 4.6-11.4-2.3.6-4.5.6-6.1-.5-1.9-1.3-2.2-3.6-.8-5.6 1.9-2.7 4.3-4.6 5.9-7.8l1.3-2.9 1.7 2.4 1.5-2.6c6.6.9 12.1 6.3 12.1 15.6 0 5.6-2.2 9.4-2.5 12.8z"/>',
                '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M23.2 12.6c3.4 1.6 5.6 5 5.9 9.4', 'M18.3 23.6c1.2-1.1 2-2.6 2.2-4.1'], eye: [16.9, 15.2] },
    B: { body: ['<circle cx="22.5" cy="6.6" r="2.4"/>',
                '<path d="M22.5 9c-4.8 3.7-7.6 8.1-7.6 11.7 0 2.9 3.4 4.4 7.6 4.4s7.6-1.5 7.6-4.4C30.1 17.1 27.3 12.7 22.5 9z"/>',
                '<path d="M16.4 35c.3-4.6 2.3-7.5 4-9.3h4.2c1.7 1.8 3.7 4.7 4 9.3z"/>', '<rect x="11" y="35" width="23" height="4.6" rx="2.3"/>'],
         detail: ['M25.4 13.2l-4.3 5.4', 'M17.3 25.4h10.4'] },
    Q: { body: ['<path d="M13.4 35l-2.7-18.3 6.4 7.7.6-11.5 4.8 10.2 4.8-10.2.6 11.5 6.4-7.7L31.6 35z"/>',
                '<circle cx="10.4" cy="15.2" r="2.3"/><circle cx="17.6" cy="11.4" r="2.3"/><circle cx="22.5" cy="9.6" r="2.4"/>',
                '<circle cx="27.4" cy="11.4" r="2.3"/><circle cx="34.6" cy="15.2" r="2.3"/>', '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M13.1 30.8c6.3-1.4 12.5-1.4 18.8 0'] },
    K: { body: ['<rect x="21.3" y="4.2" width="2.4" height="13" rx="1"/><rect x="18.4" y="7" width="8.2" height="2.4" rx="1"/><circle cx="22.5" cy="20.2" r="2.9"/>',
                '<path d="M13.4 35c-.9-4.4-3.5-8.3-2.4-12.3 1.4-4.9 7.3-5.5 11.5.4 4.2-5.9 10.1-5.3 11.5-.4 1.1 4-1.5 7.9-2.4 12.3z"/>',
                '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M22.5 23.1v6.9', 'M13.4 30.8c6.1-1.5 12.1-1.5 18.2 0'] },
    // Chaturanga's two: A the elephant, F the counsellor in his turban
    A: { body: ['<path d="M17 35c.1-3.6.5-6 .1-8.5-1.7.6-2.7 2-3.1 4.1-.4 2-3.4 2.4-4.4.4-.8-1.6.4-2.4.8-4 .6-2.6.4-6 1.6-9.4C13.6 12.4 18 8.6 23.6 8.6c7 0 11.4 4.8 11.4 10.8 0 5.6-2.8 9.2-3.6 15.6z"/>',
                '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M23.8 14.2c5-1.3 8.6 1.6 8.4 6-.2 4-2.9 7.3-6.4 7.8-2-2.5-3.3-6.2-3.1-9.9', 'M17.1 26.5c-1.3.6-2.6.7-3.9.4'], eye: [18.2, 17.4] },
    F: { body: ['<path d="M14.2 35c.5-5.4 2.7-9 4.7-11.4h7.2c2 2.4 4.2 6 4.7 11.4z"/>', '<ellipse cx="22.5" cy="23" rx="6.4" ry="1.9"/>', '<circle cx="22.5" cy="16.6" r="5"/>',
                '<path d="M15.2 14.6c-.2-5 3.2-8 7.3-8.8 4.1.8 7.5 3.8 7.3 8.8-4.6 1.9-10 1.9-14.6 0z"/>', '<circle cx="22.5" cy="5" r="1.9"/>', '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>'],
         detail: ['M16.6 11.8c3.2-.2 8.2-2 10-4.6', 'M15.4 14.6c3.6-.4 10-2.4 13-5.4', 'M22.5 26.6v5.6'] },
  };

  // Staunton-style: a turned base with a collar, the classic heads.
  const BASE = '<path d="M10.5 40.2c0-2 .9-3.1 2.3-3.6h19.4c1.4.5 2.3 1.6 2.3 3.6z"/><path d="M13 36.6c.2-1.5 1-2.4 2.2-2.8h14.6c1.2.4 2 1.3 2.2 2.8z"/>';
  const CLASSIC = {
    P: { body: [BASE, '<path d="M16.6 33.8c.4-4.6 2.6-7.6 4.2-9.8h3.4c1.6 2.2 3.8 5.2 4.2 9.8z"/>',
                '<ellipse cx="22.5" cy="23.2" rx="5.4" ry="1.7"/>', '<circle cx="22.5" cy="15.8" r="5.4"/>'],
         detail: ['M15.4 36.6h14.2'] },
    R: { body: [BASE, '<path d="M15.6 33.8l1.3-13.4h11.2l1.3 13.4z"/>',
                '<path d="M13.8 20.4c0-1.5.6-2.4 1.6-2.9h14.2c1 .5 1.6 1.4 1.6 2.9z"/>',
                '<path d="M14.8 17.5V9.6h3.5v2.8h2.4V9.6h3.6v2.8h2.4V9.6h3.5v7.9z"/>'],
         detail: ['M15.6 30.6h13.8', 'M15.4 36.6h14.2'] },
    N: { body: [BASE, '<path d="M15.2 33.8c-.2-4.6 1.4-7.4 4.1-10.1-1.9.9-3.8 1.3-5.5.6-1.7-.7-2.4-2.3-1.6-4.2l2.4-4.3c.9-1.7 2-3 3.6-4.2l.4-2.8 2.4 2c.6-.8 1.2-1.5 2-2.1l.8 2.6c6 1.6 9.6 6.8 9.6 14.1 0 3.6-1.1 6.4-1.3 8.4z"/>'],
         detail: ['M23.5 12.2c3.8 1.5 6.4 5.3 6.7 10.3', 'M14.2 22.6c.9.3 1.8.2 2.6-.2', 'M15.4 36.6h14.2'], eye: [18.6, 15.2] },
    B: { body: [BASE, '<path d="M17.2 33.8c.6-3.8 2.2-6.2 3.6-7.8h3.4c1.4 1.6 3 4 3.6 7.8z"/>',
                '<ellipse cx="22.5" cy="25.6" rx="5.6" ry="1.6"/>',
                '<path d="M22.5 9.2c-4 3-6.4 6.8-6.4 10.2 0 3.2 2.8 4.8 6.4 4.8s6.4-1.6 6.4-4.8c0-3.4-2.4-7.2-6.4-10.2z"/>',
                '<circle cx="22.5" cy="7.1" r="2.1"/>'],
         detail: ['M25.3 13.1l-3.6 4.6', 'M15.4 36.6h14.2'] },
    Q: { body: [BASE, '<path d="M16.4 33.8c.5-4 1.8-6.6 3-8.2h6.2c1.2 1.6 2.5 4.2 3 8.2z"/>',
                '<path d="M14.6 25.8l-2.2-12 4.9 6.6.6-8.6 4.6 7.8 4.6-7.8.6 8.6 4.9-6.6-2.2 12z"/>',
                '<circle cx="12.3" cy="12.6" r="1.9"/><circle cx="17.9" cy="10.2" r="1.9"/><circle cx="22.5" cy="9.4" r="2"/><circle cx="27.1" cy="10.2" r="1.9"/><circle cx="32.7" cy="12.6" r="1.9"/>',
                '<ellipse cx="22.5" cy="26.2" rx="8.4" ry="1.7"/>'],
         detail: ['M15.4 36.6h14.2', 'M15.6 22.6c4.6-1 9.2-1 13.8 0'] },
    K: { body: [BASE, '<path d="M16.2 33.8c.5-4 1.9-6.6 3.1-8.2h6.4c1.2 1.6 2.6 4.2 3.1 8.2z"/>',
                '<ellipse cx="22.5" cy="26" rx="8.2" ry="1.7"/>',
                '<path d="M14.6 24.6c-1.6-3.6-.8-7.7 2.9-8.6 2.2-.5 4.1.6 5 2.4.9-1.8 2.8-2.9 5-2.4 3.7.9 4.5 5 2.9 8.6z"/>',
                '<path d="M21.3 15.8v-3.3h-2.9v-2.3h2.9V7.3h2.4v2.9h2.9v2.3h-2.9v3.3z"/>'],
         detail: ['M22.5 18.6v5.6', 'M15.4 36.6h14.2'] },
    A: { body: [BASE, '<path d="M17.6 33.8c.2-2.8.5-4.8.1-7-1.6.5-2.5 1.8-2.9 3.7-.4 1.8-3.1 2.2-4 .4-.7-1.5.4-2.2.7-3.6.6-2.4.4-5.4 1.5-8.6 1.5-4.5 5.3-7.9 10.3-7.9 6.3 0 10.3 4.3 10.3 9.7 0 5-2.5 7.8-3.2 13.3z"/>'],
         detail: ['M24 15.8c4.5-1.2 7.7 1.4 7.5 5.4-.2 3.6-2.6 6.5-5.7 7-1.8-2.2-3-5.6-2.8-8.9', 'M17.7 26.8c-1.2.5-2.3.6-3.5.4', 'M15.4 36.6h14.2'], eye: [18.9, 18.7] },
    F: { body: [BASE, '<path d="M16.3 33.8c.5-4 2-6.8 3.6-8.8h5.2c1.6 2 3.1 4.8 3.6 8.8z"/>', '<ellipse cx="22.5" cy="24.6" rx="6" ry="1.7"/>', '<circle cx="22.5" cy="18.8" r="4.5"/>',
                '<path d="M15.9 17c-.2-4.5 2.9-7.2 6.6-7.9 3.7.7 6.8 3.4 6.6 7.9-4.1 1.7-9.1 1.7-13.2 0z"/>', '<circle cx="22.5" cy="8.3" r="1.7"/>'],
         detail: ['M17.2 14.4c2.9-.2 7.4-1.8 9-4.1', 'M16.1 17c3.2-.4 9-2.2 11.7-4.9', 'M15.4 36.6h14.2'] },
  };

  // Flat: plain geometric shapes, a darker band for depth, no outlines.
  const FLAT = {
    P: { main: ['<circle cx="22.5" cy="15" r="6"/>', '<path d="M17 37l3-12.5h5L28 37z"/>'], band: ['<rect x="12" y="35" width="21" height="5" rx="1.5"/>'] },
    R: { main: ['<path d="M13 9h4.5v4h2.7V9h4.6v4h2.7V9H32v8H13z"/>', '<path d="M15.5 17h14l1.5 18H14z"/>'], band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<rect x="13" y="16" width="19" height="3"/>'] },
    N: { main: ['<path d="M15 35c0-6 2.5-9.5 5.5-12.5L13 24.5l-1.5-5 9-10.5h3c6 0 10 5 10 13V35z"/>'], band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<circle cx="18.5" cy="15.5" r="1.4"/>'] },
    B: { main: ['<path d="M22.5 7.5c5 3.8 7.5 8 7.5 11.5a7.5 5.5 0 0 1-15 0c0-3.5 2.5-7.7 7.5-11.5z"/>', '<path d="M18 35l2.5-10h4L27 35z"/>', '<circle cx="22.5" cy="6" r="2.2"/>'],
         band: ['<rect x="12" y="35" width="21" height="5" rx="1.5"/>', '<path d="M24.8 12.4l1.6 1.2-4.4 5.6-1.6-1.2z"/>'] },
    Q: { main: ['<path d="M13 32l-3-17 7 6 5.5-12 5.5 12 7-6-3 17z"/>'], band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<rect x="13" y="30.5" width="19" height="4.5"/>', '<circle cx="10" cy="14" r="2.4"/><circle cx="22.5" cy="8" r="2.4"/><circle cx="35" cy="14" r="2.4"/>'] },
    K: { main: ['<path d="M14 32c-2-5-3-9-1-12 2-3 6-3 9.5 1 3.5-4 7.5-4 9.5-1 2 3 1 7-1 12z"/>', '<path d="M20.8 4.5h3.4v4h4v3.4h-4V18h-3.4v-6.1h-4V8.5h4z"/>'],
         band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<rect x="13" y="30.5" width="19" height="4.5"/>'] },
    A: { main: ['<path d="M17 35c0-3.6.4-6 0-8.4-2 .8-2.6 2.2-3 4.4-.4 1.8-3.6 1.8-4.2 0-.4-1.4.6-2.2 1-4 .6-2.8.2-6 1.2-9.2C13.6 12.4 18 9 23.6 9c7 0 11.4 4.6 11.4 10.4 0 5.6-2.8 9.2-3.6 15.6z"/>'],
         band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<path d="M24 14.6c5-1 8 1.8 7.8 6-.2 3.8-2.8 6.8-6 7.4-2-2.6-3-6-2.8-9.6z"/>', '<circle cx="18.4" cy="17.4" r="1.4"/>'] },
    F: { main: ['<path d="M14.6 35l4.2-12h7.4l4.2 12z"/>', '<path d="M15 16c0-5.4 3.4-9 7.5-10.4C26.6 7 30 10.6 30 16z"/>', '<circle cx="22.5" cy="5" r="2.2"/>'],
         band: ['<rect x="11.5" y="35" width="22" height="5" rx="1.5"/>', '<rect x="14" y="15" width="17" height="3.4" rx="1.7"/>', '<path d="M18 18.4h9a4.5 4.5 0 0 1-9 0z"/>'] },
  };

  // Pixel: '#' body, '*' detail (eye, slit); the outline is worked out from the body.
  const PIXEL = {
    P: ["...............", "...............", "...............", "......###......", ".....#####.....", ".....#####.....", "......###......",
        ".....#####.....", "......###......", "......###......", ".....#####.....", "....#######....", "...#########...", "...#########...", "..............."],
    R: ["...............", "...............", "...#.##.##.#...", "...#########...", "....#######....", ".....#####.....", ".....#####.....",
        ".....#####.....", ".....#####.....", ".....#####.....", "....#######....", "....#######....", "...#########...", "...#########...", "..............."],
    N: ["...............", "......#.#......", ".....######....", "....###*####...", "...#########...", "..####..#####..", "...##...#####..",
        "........#####..", ".......#####...", "......######...", ".....#######...", "....#########..", "...##########..", "...##########..", "..............."],
    B: ["...............", ".......#.......", "......###......", ".....##*##.....", "....##*####....", "....#*#####....", ".....#####.....",
        "......###......", ".....#####.....", "......###......", "......###......", ".....#####.....", "...#########...", "...#########...", "..............."],
    Q: ["...............", "..#...#.#...#..", "..#..##.##..#..", "..##.#####.##..", "..###########..", "...#########...", "....#######....",
        ".....#####.....", "......###......", ".....#####.....", "......###......", ".....#####.....", "...#########...", "...#########...", "..............."],
    K: [".......#.......", "......###......", ".......#.......", ".....#####.....", "....#######....", "....#######....", ".....#####.....",
        "......###......", ".....#####.....", "......###......", "......###......", ".....#####.....", "...#########...", "...#########...", "..............."],
    A: ["...............", "...............", ".....######....", "....#######*#..", "...##*####*##*.", "...######*####*", "..#######*####*", "..#####.##*###.",
        "..##.##..##*#..", "..##.######....", ".##..######....", ".....#######...", "...#########...", "...#########...", "..............."],
    F: [".......#.......", "......###......", ".....##*##.....", "....##*##*#....", "....#*##*##....", "...#########...", ".....#*#*#.....", ".....#####.....",
        "......###......", ".....#####.....", ".....#####.....", "....#######....", "...#########...", "...#########...", "..............."],
  };

  // Turned on a lathe: one broad foot, a round collar, heavy heads.
  const FOOT = '<path d="M9.3 41c0-3.5 2-5.7 5-6.2h16.4c3 .5 5 2.7 5 6.2z"/>', RIM = 'M12.6 37.9h19.8';
  const TURNED = {
    P: { body: [FOOT, '<path d="M18.5 23.4h8c.6 4.6 2.5 8.2 4.9 11.4H13.6c2.4-3.2 4.3-6.8 4.9-11.4z"/>', '<circle cx="22.5" cy="14.4" r="6.3"/>', '<rect x="15.2" y="20.4" width="14.6" height="3.7" rx="1.85"/>'], detail: [RIM] },
    R: { body: [FOOT, '<path d="M16 18h13l2 16.8H14z"/>', '<path d="M11.4 7.6h5.8v3.3h2.7V7.6h5.2v3.3h2.7V7.6h5.8V15c0 1.8-1.3 3-3 3H14.4c-1.7 0-3-1.2-3-3z"/>'], detail: [RIM, 'M12.6 14.2h19.8', 'M15.6 30.6h13.8'] },
    N: { body: [FOOT, '<path d="M14 34.8c.1-4.6 2.5-7.9 5.8-10.6-2.5.3-4.3 1.2-6 2.5-1.7 1.2-3.7.8-4.5-.9-.7-1.5-.3-2.9.7-4.3l4.1-5.9c.8-2.7 2.3-4.9 4.6-6.5l.4-4.9 4.2 3.5c7.4 1.2 11.8 6.9 11.8 14.7 0 5-1.6 8.6-1.8 12.4z"/>'],
         detail: [RIM, 'M23.4 11.2c1.5 1.4 2.1 2.9 2 4.7M27.4 13.8c1.2 1.7 1.6 3.4 1.2 5.3M30 18.4c.7 1.9.8 3.7.1 5.5', 'M11.7 23.6c.8.1 1.5-.1 2.1-.6'], eye: [17.7, 15.3] },
    B: { body: [FOOT, '<path d="M18 25.6h9c.6 3.6 2.3 6.6 4.5 9.2h-18c2.2-2.6 3.9-5.6 4.5-9.2z"/>', '<path d="M22.5 7.4c5.3 3.7 8 7.5 8 11 0 1.8-.7 3.3-1.9 4.4H16.4c-1.2-1.1-1.9-2.6-1.9-4.4 0-3.5 2.7-7.3 8-11z"/>', '<circle cx="22.5" cy="5.8" r="2.4"/>', '<rect x="14.2" y="22.4" width="16.6" height="3.7" rx="1.85"/>'],
         detail: [RIM, 'M27 12.4l-4.7 5.4'] },
    Q: { body: [FOOT, '<path d="M16.6 26h11.8c.5 3.3 2 6.3 4 8.8H12.6c2-2.5 3.5-5.5 4-8.8z"/>', '<path d="M14.3 23.4L8.8 12.4l5.4 4.8 1.2-8.8 4 7.8 3.1-9.4 3.1 9.4 4-7.8 1.2 8.8 5.4-4.8-5.5 11z"/>',
                '<circle cx="8.4" cy="11.4" r="2"/><circle cx="15.2" cy="7.2" r="2"/><circle cx="22.5" cy="5.5" r="2.3"/><circle cx="29.8" cy="7.2" r="2"/><circle cx="36.6" cy="11.4" r="2"/>', '<rect x="12.7" y="22.9" width="19.6" height="3.7" rx="1.85"/>'],
         detail: [RIM, 'M15 20.2c4.8-1.1 10.2-1.1 15 0'] },
    K: { body: [FOOT, '<path d="M16.6 28h11.8c.5 2.7 2 4.9 4 6.8H12.6c2-1.9 3.5-4.1 4-6.8z"/>', '<path d="M20.5 14.6l.8-5-4.7.9V4.5l4.7.9-.8-4.3h4l-.8 4.3 4.7-.9v6l-4.7-.9.8 5z"/>', '<path d="M14.6 25.4l-3-9c3.4-1.7 7-2.5 10.9-2.5s7.5.8 10.9 2.5l-3 9z"/>', '<rect x="12.7" y="24.9" width="19.6" height="3.7" rx="1.85"/>'],
         detail: [RIM, 'M13 19.8c6-1.9 13-1.9 19 0'] },
  };
  TURNED.A = { body: [FOOT, MODERN.A.body[0]], detail: [RIM, ...MODERN.A.detail], eye: MODERN.A.eye };
  TURNED.F = { body: [FOOT, ...MODERN.F.body.slice(0, 5)], detail: [RIM, ...MODERN.F.detail] };

  // Tall and slender, after the classic Staunton pattern (1849): a stepped base, ringed stems, a carved knight.
  const STEP = '<path d="M10 41.2c0-1.7.6-2.7 1.8-3.2.3-2 1.7-3.1 3.6-3.5h14.2c1.9.4 3.3 1.5 3.6 3.5 1.2.5 1.8 1.5 1.8 3.2z"/>', STEPS = 'M12.2 38h20.6';
  const ring = (y, rx, ry = 1.2) => `<ellipse cx="22.5" cy="${y}" rx="${rx}" ry="${ry}"/>`;
  const MATCH = {
    P: { body: [STEP, '<path d="M20 23.4h5c.3 5 1.9 8.6 4.9 11.1H15.1c3-2.5 4.6-6.1 4.9-11.1z"/>', '<circle cx="22.5" cy="16.2" r="5"/>', ring(21.8, 5.2), ring(23.7, 3.9, 1)], detail: [STEPS] },
    R: { body: [STEP, '<path d="M17.2 18.4h10.6c.2 6.6 1.3 12 3.1 16.1H14.1c1.8-4.1 2.9-9.5 3.1-16.1z"/>', '<path d="M14.2 9.6h4.1V12h2.5V9.6h3.4V12h2.5V9.6h4.1v5.2c0 1.5-1.2 2.5-2.8 2.5H17c-1.6 0-2.8-1-2.8-2.5z"/>', ring(18.3, 7)], detail: [STEPS, 'M15.2 14h14.6', 'M15.6 31.8h13.8'] },
    N: { body: [STEP, '<path d="M15 34.5c-.4-3.9 1.3-6.3 3.5-8.6 1.3-1.4 2-2.7 1.9-4.1-1.7 1.4-3.5 1.9-5.3 2.2-1 1-2.3 1.2-3.3.3-1-.8-1.1-2-.3-3.1 1.7-2.3 2.9-4.4 3.7-7.1.7-2.4 2-4.1 4.1-5.3l.6-4 2.7 2.7c6.8.9 10.3 6.7 9.9 13.7-.3 4.6-2.2 8.3-2.1 13.3z"/>'],
         detail: [STEPS, 'M23.6 9.6c1.2 1 1.7 2.3 1.5 3.9M26.6 11.3c1.2 1.4 1.6 3 1.2 4.8M28.9 14.2c1 1.7 1.2 3.5.5 5.4M30 18.2c.6 1.9.5 3.7-.4 5.4', 'M12.8 22.2c1.2.2 2.2-.1 3-.9', 'M20.4 21.8c1.7-1.1 2.7-2.7 2.9-4.7'], eye: [18.9, 13.7] },
    B: { body: [STEP, '<path d="M19.7 24h5.6c.4 4.5 2 8 5 10.5H14.7c3-2.5 4.6-6 5-10.5z"/>', '<path d="M22.5 7.5c3.7 3 5.5 6 5.5 8.7 0 2-1 3.5-2.5 4.4h-6c-1.5-.9-2.5-2.4-2.5-4.4 0-2.7 1.8-5.7 5.5-8.7z"/>', '<circle cx="22.5" cy="6.2" r="1.7"/>', ring(21.4, 5.6), ring(23.5, 4.3, 1.1)], detail: [STEPS, 'M25.5 11.7l-3 4.3'] },
    Q: { body: [STEP, '<path d="M19.3 22h6.4c.5 5.2 2.2 9.4 5.5 12.5H13.8c3.3-3.1 5-7.3 5.5-12.5z"/>', '<circle cx="22.5" cy="4.7" r="1.6"/><path d="M18 10.2c.8-2.6 2.3-3.9 4.5-3.9s3.7 1.3 4.5 3.9z"/>', '<path d="M18.3 18.2l-3.7-9.4c1 1.5 2.6 1.6 3.7.2 1 1.5 3 1.5 4.2 0 1.2 1.5 3.2 1.5 4.2 0 1.1 1.4 2.7 1.3 3.7-.2l-3.7 9.4z"/>', ring(19.1, 6.2), ring(21.3, 4.9, 1.1)], detail: [STEPS, 'M17.7 15.6c3-.8 6.6-.8 9.6 0'] },
    K: { body: [STEP, '<path d="M19.3 22.3h6.4c.5 5.1 2.2 9.2 5.5 12.2H13.8c3.3-3 5-7.1 5.5-12.2z"/>', '<path d="M21.2 9.4l.5-2.9-2.7.4V3.5l2.7.4-.4-2.8h2.4l-.4 2.8 2.7-.4v3.4l-2.7-.4.5 2.9z"/>', '<path d="M18.2 18.5l-2.3-7.8c2-1.3 4.2-1.9 6.6-1.9s4.6.6 6.6 1.9l-2.3 7.8z"/>', ring(19.4, 6.3), ring(21.6, 4.9, 1.1)], detail: [STEPS, 'M16.9 13.2c3.5-1.2 7.7-1.2 11.2 0'] },
  };
  MATCH.A = { body: [STEP, CLASSIC.A.body[1]], detail: [STEPS, ...CLASSIC.A.detail.slice(0, 2)], eye: CLASSIC.A.eye };
  MATCH.F = { body: [STEP, ...CLASSIC.F.body.slice(1)], detail: [STEPS, ...CLASSIC.F.detail.filter(d => d !== 'M15.4 36.6h14.2')] };

  // Finishes. fill/stroke/detail per colour; defs for gradients and filters (ids prefixed by set).
  const lg = (id, stops, x2 = 1, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`;
  const rg = (id, stops) => `<radialGradient id="${id}" cx="0.35" cy="0.3" r="0.85">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</radialGradient>`;
  const SETS = {
    atelier: { name: "Atelier", geo: "classic", sw: 1, relief: true,
      w: { fill: "url(#atelier-ivory)", stroke: "#746046", detail: "#816D50" },
      b: { fill: "url(#atelier-ebony)", stroke: "#14181B", detail: "#A38A66" },
      defs: lg("atelier-ivory", [[0,"#AE9370"],[.26,"#FFF2D7"],[.48,"#F5DBAF"],[.82,"#C09C72"],[1,"#8B7155"]]) +
            lg("atelier-ebony", [[0,"#25282A"],[.28,"#77777A"],[.45,"#47494C"],[.78,"#202329"],[1,"#343233"]]) },
    tabula:   { name: "Tabula", geo: "modern", w: { fill: "#FBFBFD", stroke: "#1D1D1F", detail: "#1D1D1F" }, b: { fill: "#2C2C2E", stroke: "#0B0B0C", detail: "#E5E5EA" } },
    classic:  { name: "Classic", geo: "classic", w: { fill: "#F7F2E6", stroke: "#1E1E1E", detail: "#2A2A2A" }, b: { fill: "#2B2725", stroke: "#0D0B0A", detail: "#D6CDBA" } },
    wood:     { name: "Wood", geo: "classic", sw: 1.3,
                w: { fill: "url(#wood-gw)", stroke: "#5A3818", detail: "#8A5A2B" }, b: { fill: "url(#wood-gb)", stroke: "#1C0D05", detail: "#D7A878" },
                defs: lg("wood-gw", [[0, "#FBE7C0"], [0.55, "#E2B878"], [1, "#B9874A"]]) + lg("wood-gb", [[0, "#8A4B27"], [0.5, "#5A2C14"], [1, "#2A1208"]]) },
    marble:   { name: "Marble", geo: "classic", sw: 1.3,
                w: { fill: "url(#marble-gw)", stroke: "#474C55", detail: "#8C929C" }, b: { fill: "url(#marble-gb)", stroke: "#07110F", detail: "#A8CBC0" },
                defs: lg("marble-gw", [[0, "#FFFFFF"], [0.45, "#EEF0F2"], [0.62, "#D3D7DC"], [0.7, "#F4F5F6"], [1, "#C9CED4"]]) +
                      lg("marble-gb", [[0, "#3E6158"], [0.4, "#1D332E"], [0.55, "#2E4D45"], [1, "#0B1614"]]) },
    maple:    { name: "Maple", geo: "modern", sw: 1.7, polish: true,
                w: { fill: "url(#maple-gw)", stroke: "#3E2A14", detail: "#6B4A24", grain: "#B98B52" }, b: { fill: "url(#maple-gb)", stroke: "#140A04", detail: "#C79C6E", grain: "#1E0F06" },
                defs: lg("maple-gw", [[0, "#FFF1D6"], [0.3, "#F2D3A2"], [0.34, "#E9C48C"], [0.62, "#E2B77A"], [0.66, "#D9A96A"], [1, "#C4904F"]], 0.25, 1) +
                      lg("maple-sheen", [[0, "rgba(255,255,255,0)"], [0.5, "rgba(255,255,255,.9)"], [1, "rgba(255,255,255,0)"]], 1, 0) + lg("maple-gb", [[0, "#8A5A36"], [0.3, "#6A3F22"], [0.34, "#5C351C"], [0.62, "#4A2914"], [0.66, "#3E220F"], [1, "#2A1508"]], 0.25, 1) },
    birch:    { name: "Birch", geo: "turned",
                w: { fill: "#F0D9B8", stroke: "#23180F", detail: "#7A5735", grain: "#C39A6B", side: "url(#birch-side-w)" }, b: { fill: "#4B4541", stroke: "#0E0B0A", detail: "#B5A595", grain: "#26211E", side: "url(#birch-side-b)" },
                defs: lg("birch-side-w", [[0, "rgba(120,74,32,.30)"], [0.2, "rgba(255,248,232,.55)"], [0.42, "rgba(255,248,232,.12)"], [1, "rgba(110,64,26,.46)"]], 1, 0) +
                      lg("birch-side-b", [[0, "rgba(0,0,0,.34)"], [0.2, "rgba(255,240,224,.26)"], [0.42, "rgba(255,240,224,.04)"], [1, "rgba(0,0,0,.52)"]], 1, 0) },
    championship: { name: "Championship", geo: "match", sw: 1.05, faint: true,
                w: { fill: "#E8C58C", stroke: "#4A2F16", detail: "#8A5F30", grain: "#C2935A", side: "url(#championship-side-w)" }, b: { fill: "#2B211D", stroke: "#0B0706", detail: "#A98B74", rim: "rgba(240,222,198,.5)", grain: "#15100D", side: "url(#championship-side-b)" },
                defs: lg("championship-side-w", [[0, "rgba(104,60,20,.42)"], [0.24, "rgba(255,246,222,.72)"], [0.38, "rgba(255,246,222,.18)"], [0.62, "rgba(150,92,38,.10)"], [1, "rgba(92,50,16,.62)"]], 1, 0) +
                      lg("championship-side-b", [[0, "rgba(0,0,0,.44)"], [0.24, "rgba(255,226,200,.42)"], [0.36, "rgba(255,226,200,.06)"], [1, "rgba(0,0,0,.6)"]], 1, 0) },
    royal:    { name: "Royal", geo: "classic", sw: 1.2,
                w: { fill: "url(#royal-gw)", stroke: "#5A3C00", detail: "#7A5200" }, b: { fill: "url(#royal-gb)", stroke: "#0F1217", detail: "#D8DEE6" },
                defs: lg("royal-gw", [[0, "#FFF4B8"], [0.45, "#F2C94C"], [0.75, "#C8961C"], [1, "#9C6F08"]]) + lg("royal-gb", [[0, "#8E98A6"], [0.45, "#4B5361"], [1, "#1B2027"]]) },
    sculpted: { name: "Sculpted", geo: "classic", sw: 1.1, shadow: true,
                w: { fill: "url(#sculpted-gw)", stroke: "#5E5546", detail: "#7D735F" }, b: { fill: "url(#sculpted-gb)", stroke: "#060607", detail: "#9A9AA2" },
                defs: rg("sculpted-gw", [[0, "#FFFFFF"], [0.55, "#ECE6D8"], [1, "#B9B09D"]]) + rg("sculpted-gb", [[0, "#7A7A82"], [0.45, "#38383E"], [1, "#0E0E10"]]) },
    ivory:    { name: "Ivory", geo: "modern",
                w: { fill: "url(#ivory-gw)", stroke: "#3B3326", detail: "#5A4E3A" }, b: { fill: "url(#ivory-gb)", stroke: "#0A0A0B", detail: "#CFC6B4" },
                defs: lg("ivory-gw", [[0, "#FFFDF6"], [1, "#E4DAC4"]]) + lg("ivory-gb", [[0, "#5B5B60"], [0.55, "#26262A"], [1, "#121214"]]) },
    ink:      { name: "Ink", geo: "modern", sw: 1.2, w: { fill: "#FFFFFF", stroke: "#3A3A3C", detail: "#8E8E93" }, b: { fill: "#1C1C1E", stroke: "#1C1C1E", detail: "#636366" } },
    midnight: { name: "Midnight", geo: "modern", w: { fill: "#EEF3FF", stroke: "#0A1A44", detail: "#2F6BE8" }, b: { fill: "#172457", stroke: "#050B20", detail: "#86B8FF" } },
    glass:    { name: "Glass", geo: "modern", sw: 1.3,
                w: { fill: "url(#glass-gw)", stroke: "#4F6B8A", detail: "#FFFFFF" }, b: { fill: "url(#glass-gb)", stroke: "#060A14", detail: "#9FC4FF" },
                defs: lg("glass-gw", [[0, "#FFFFFF"], [0.35, "#E4F1FF"], [0.36, "#C9E0F7"], [1, "#9EC0E6"]], 0.6, 1) +
                      lg("glass-gb", [[0, "#5A6B8C"], [0.35, "#2A3550"], [0.36, "#1A2238"], [1, "#0A0F1E"]], 0.6, 1) },
    neon:     { name: "Neon", geo: "modern", sw: 1.6, glow: true,
                w: { fill: "#0B1030", stroke: "#46D6FF", detail: "#46D6FF" }, b: { fill: "#160A2A", stroke: "#FF4FD8", detail: "#FF4FD8" },
                defs: '<filter id="neon-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="0.9" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' },
    flat:     { name: "Flat", geo: "flat", w: { fill: "#F6F5F0", band: "#CFCCC0", edge: "rgba(0,0,0,.28)" }, b: { fill: "#3A3A40", band: "#1E1E22", edge: "rgba(0,0,0,.5)" } },
    pixel:    { name: "Pixel", geo: "pixel", w: { fill: "#F4F4F4", stroke: "#1A1A1A", detail: "#1A1A1A", shade: "#C8C8C8" }, b: { fill: "#3B3B46", stroke: "#0A0A0E", detail: "#E8E8F0", shade: "#26262E" } },
    letters:  { name: "Letters", geo: "letters", w: { fill: "#FBFBF7", stroke: "#2A2A2A", detail: "#1D1D1F" }, b: { fill: "#26262A", stroke: "#0A0A0B", detail: "#F2F2F2" } },
  };

  function drawn(geo, set, p, k) {
    const s = geo[k], sw = set.sw || 1.5;
    let g = "";
    if (set.relief) g += `<ellipse cx="24" cy="40" rx="13" ry="2.4" fill="#19150F" opacity=".24"/><g transform="translate(1.35 1.65)" fill="${p.stroke}" stroke="${p.stroke}" stroke-width="1.6" stroke-linejoin="round">${s.body.join("")}</g>`;
    if (set.shadow) g += '<ellipse cx="22.5" cy="40.6" rx="12.5" ry="1.8" fill="rgba(0,0,0,.28)"/>';
    g += `<g fill="${p.fill}" stroke="${p.stroke}" stroke-width="${sw}" stroke-linejoin="round"${set.glow ? ' filter="url(#neon-glow)"' : ""}>${s.body.join("")}</g>`;
    if (s.detail.length) g += `<g fill="none" stroke="${p.detail}" stroke-width="1.3" stroke-linecap="round"${set.glow ? ' filter="url(#neon-glow)"' : ""}>${s.detail.map(d => `<path d="${d}"/>`).join("")}</g>`;
    if (s.eye) g += `<circle cx="${s.eye[0]}" cy="${s.eye[1]}" r="1.25" fill="${p.detail}"/>`;
    if (set.shadow) g += '<path d="M17.5 12.5c1.2-1.6 2.6-2.4 4-2.6" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.4" stroke-linecap="round"/>';
    if (set.polish) {
      const id = `${set.name.toLowerCase()}-${p === set.w ? "w" : "b"}${k}-clip`;
      g = `<defs><clipPath id="${id}">${s.body.join("")}</clipPath></defs>` + g +
        `<g clip-path="url(#${id})" fill="none" stroke="${p.grain}" stroke-width=".55" stroke-linecap="round" opacity=".55">` +
        '<path d="M8 13c6 1.6 12-1.6 29 1.2M8 19.5c7 1.8 14-1.4 29 .6M8 26c6 1.2 13-1.8 29 .8M8 32.5c7 1.4 13-1.2 29 .4M8 38c6 .8 13-1 29 .2"/></g>' +
        `<g clip-path="url(#${id})"><rect x="9" y="2" width="9" height="40" fill="url(#maple-sheen)" opacity="${p === set.w ? 0.55 : 0.3}" transform="rotate(10 13 22)"/></g>`;
    }
    return g;
  }
  const GRAIN = "M10 42c1.6-9-1.2-17 1-25s.4-10 .8-15M13.6 42c1.8-8-.6-16 1-24s.2-10 .6-16M17 42c1.2-8 .2-15 1-22s-.6-12 0-18M20.2 42c.8-6-.4-9 .2-13M24.6 42c-.8-9 1-17-.2-25s.6-10 .2-15M28 42c-1-8 .8-16-.4-24s.8-10 .4-16M31.4 42c-1.4-9 1-17-.4-25s.6-10 .4-15M34.6 42c-1.2-8 .6-16-.6-25",
    KNOT = "M21.2 28.6c-.9-2.2-.9-5 .3-7 1.3 2 1.3 4.8.4 7z";
  /** Turned wood: the grain runs up the piece, light falls from the left, and the outline goes on last. */
  function turned(set, id, c, p, k) {
    const s = (set.geo === "match" ? MATCH : TURNED)[k], body = s.body.join(""), clip = `${id}-${c}${k}-clip`;
    return `<defs><clipPath id="${clip}">${body}</clipPath></defs>${p.rim ? `<g fill="none" stroke="${p.rim}" stroke-width="${(set.sw || 1.7) + 1}" stroke-linejoin="round">${body}</g>` : ""}<g fill="${p.fill}">${body}</g><g clip-path="url(#${clip})">` +
      `<path d="${GRAIN}" fill="none" stroke="${p.grain}" stroke-width=".6" stroke-linecap="round" opacity="${set.faint ? 0.3 : 0.6}"/>` +
      (set.faint ? "" : `<path d="${KNOT}" fill="none" stroke="${p.grain}" stroke-width=".5" opacity=".55"/>`) + `<rect x="8" y="0" width="29" height="45" fill="${p.side}"/></g>` +
      `<g fill="none" stroke="${p.detail}" stroke-width="${set.faint ? 0.9 : 1.25}" stroke-linecap="round">${s.detail.map(d => `<path d="${d}"/>`).join("")}</g>` +
      (s.eye ? `<circle cx="${s.eye[0]}" cy="${s.eye[1]}" r="${set.faint ? 1.05 : 1.45}" fill="${c === "w" ? p.stroke : p.detail}"/>` : "") +
      `<g fill="none" stroke="${p.stroke}" stroke-width="${set.sw || 1.7}" stroke-linejoin="round">${body}</g>`;
  }
  function flat(set, p, k) {
    const s = FLAT[k];
    return `<g stroke="${p.edge}" stroke-width=".8" stroke-linejoin="round"><g fill="${p.fill}">${s.main.join("")}</g><g fill="${p.band}">${s.band.join("")}</g></g>`;
  }
  function pixelPaths(k) {
    const m = PIXEL[k], u = 3, body = (r, c) => r >= 0 && r < 15 && c >= 0 && c < 15 && m[r][c] !== ".";
    let fill = "", det = "", edge = "", shade = "";
    for (let r = -1; r <= 15; r++) for (let c = -1; c <= 15; c++) {
      const x = c * u, y = r * u;
      if (body(r, c)) {
        if (m[r][c] === "*") det += `M${x} ${y}h${u}v${u}h-${u}z`;
        else if (!body(r, c + 1) || !body(r + 1, c)) shade += `M${x} ${y}h${u}v${u}h-${u}z`;     // lower-right edge: shaded
        else fill += `M${x} ${y}h${u}v${u}h-${u}z`;
      } else if (body(r - 1, c) || body(r + 1, c) || body(r, c - 1) || body(r, c + 1)) {
        if (r >= 0 && r < 15 && c >= 0 && c < 15) edge += `M${x} ${y}h${u}v${u}h-${u}z`;
      }
    }
    return { fill, det, edge, shade };
  }
  function pixel(set, p, k) {
    const { fill, det, edge, shade } = pixelPaths(k), out = [];
    out.push(`<path d="${edge}" fill="${p.stroke}"/>`, `<path d="${fill}" fill="${p.fill}"/>`, `<path d="${shade}" fill="${p.shade}"/>`, `<path d="${det}" fill="${p.detail}"/>`);
    return `<g shape-rendering="crispEdges">${out.join("")}</g>`;
  }
  function letters(set, p, k) {
    return `<circle cx="22.5" cy="22.5" r="17.2" fill="${p.fill}" stroke="${p.stroke}" stroke-width="1.6"/>` +
      `<circle cx="22.5" cy="22.5" r="14.2" fill="none" stroke="${p.detail}" stroke-width=".7" opacity=".45"/>` +
      `<text x="22.5" y="23.4" text-anchor="middle" dominant-baseline="central" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="21" fill="${p.detail}">${k}</text>`;
  }

  // "Your own set": 12 pictures you uploaded in Settings (kept in this browser), shown as they are.
  const CKEY = "tabula.pieces.custom";
  let custom = null;
  try { custom = JSON.parse(localStorage.getItem(CKEY) || "null"); } catch (e) { custom = null; }
  function customSymbols(L, only) {
    if (L) return customStyled(L, only);
    let out = "";
    for (const c of ["w", "b"]) for (const k of ["K", "Q", "R", "B", "N", "P"]) {
      if (only && !only.includes(c + k)) continue;
      const src = custom && custom[c + k];
      const inner = src ? `<image href="${src}" x="0" y="0" width="45" height="45" preserveAspectRatio="xMidYMid meet"/>`
        : `<use href="#tabula-${c}${k}" opacity=".35"/>`;          // a piece you have not uploaded yet: Tabula's, faded
      out += `<symbol id="custom-${c}${k}" viewBox="0 0 45 45">${inner}</symbol>`;
    }
    return out;
  }
  function setCustom(map) {
    custom = map && Object.keys(map).length ? map : null;
    try { if (custom) localStorage.setItem(CKEY, JSON.stringify(custom)); else localStorage.removeItem(CKEY); } catch (e) { return false; }
    if (custom) names.custom = "Your own set"; else delete names.custom;
    return true;
  }

  // "Prism": crystal pieces ray-traced in the browser (features/crystal.js renders them and hands the pictures over);
  // until they arrive, Tabula's own pieces stand in
  let prism = null;
  function prismSymbols() {
    let out = "";
    for (const c of ["w", "b"]) for (const k of ["K", "Q", "R", "B", "N", "P"]) {
      const src = prism && prism[c + k];
      out += `<symbol id="prism-${c}${k}" viewBox="0 0 45 45">${src ? `<image href="${src}" x="0" y="0" width="45" height="45"/>` : `<use href="#tabula-${c}${k}"/>`}</symbol>`;
    }
    return out;
  }
  function setPrism(map) { prism = map; }

  // ---------------------------------------------------------------- the owner's own look on top of a set (piecelook.js works out E)
  const KINDS = ["K", "Q", "R", "B", "N", "P", "A", "F"], r2 = v => +v.toFixed(2);
  /** One part of a piece: its body, what lies on it (texture, light), and its outline. */
  const part = (E, X, e, fill, stroke, sw, line = E.inner * sw) => `<g fill="${fill}"${E.seal(fill)}>${e}</g>${X.over.map(u => `<g fill="${u}"${E.seal(u)}>${e}</g>`).join("")}` + (line ? `<g fill="none" stroke="${stroke}" stroke-width="${r2(line)}" stroke-opacity="${E.lineA}" ${E.join}>${e}</g>` : "");
  /** Behind everything: the second edge, and the part of a thick outline that grows outward (inside, it would fill up small parts). */
  const edge = (E, X, body, sw, stroke = X.p.stroke) => rim(E, X, body, sw) + (E.line > 1 ? `<g fill="none" stroke="${stroke}" stroke-width="${r2(sw * E.line)}" stroke-opacity="${E.lineA}" ${E.join}>${body}</g>` : "");
  const rim = (E, X, body, sw) => (E.rim ? `<g fill="${X.rim}" stroke="${X.rim}" stroke-width="${r2(sw * E.line + 2 * E.rim)}" stroke-linejoin="round">${body}</g>` : "");
  function lines(E, X, s, w, c, eyeR, eyeC) {
    let g = "";
    if (s.detail.length && E.detA) {
      const d = s.detail.map(x => `<path d="${x}"/>`).join("");
      if (E.carve) g += `<g fill="none" stroke="#FFFFFF" stroke-opacity="${r2((c === "w" ? 0.6 : 0.2) * E.carve)}" stroke-width="${r2(w * 0.8)}" stroke-linecap="${E.cap}" transform="translate(.35 .7)">${d}</g>`;       // a lit lower lip, as on a real cut
      g += `<g fill="none" stroke="${X.p.detail}" stroke-width="${r2(w * E.detW)}" stroke-opacity="${E.detA}" stroke-linecap="${E.cap}">${d}</g>`;
    }
    if (s.eye) g += `<circle cx="${s.eye[0]}" cy="${s.eye[1]}" r="${r2(eyeR * (E.carve ? 1 + E.carve * 0.12 : 1))}" fill="${eyeC}" fill-opacity="${Math.max(0.35, E.detA)}"/>`;
    return g;
  }
  function drawnStyled(geo, set, E, c, k, id) {
    const s = geo[k], X = E[c], p = X.p, sw = set.sw || 1.5, glow = set.glow ? ' filter="url(#neon-glow)"' : "", body = s.body.join("");
    let g = "";
    if (set.relief) g += `<ellipse cx="24" cy="40" rx="13" ry="2.4" fill="#19150F" opacity=".24"/>` + (E.line ? `<g transform="translate(1.35 1.65)" fill="${p.stroke}" stroke="${p.stroke}" stroke-width="${r2(1.6 * E.line)}" stroke-opacity="${E.lineA}" fill-opacity="${E.lineA}" stroke-linejoin="round">${body}</g>` : "");
    if (set.shadow) g += '<ellipse cx="22.5" cy="40.6" rx="12.5" ry="1.8" fill="rgba(0,0,0,.28)"/>';
    g += edge(E, X, body, sw);
    g += `<g${glow}>${s.body.map(e => part(E, X, e, p.fill, p.stroke, sw)).join("")}</g>`;
    if (set.polish) {
      const clip = `${id}-${c}${k}-clip`;
      g += `<defs><clipPath id="${clip}">${body}</clipPath></defs>` + (E.grain ? `<g clip-path="url(#${clip})" fill="none" stroke="${p.grain}" stroke-width="${r2(0.55 * (0.7 + 0.3 * E.grain))}" stroke-linecap="round" opacity="${r2(Math.min(1, 0.55 * E.grain))}">` +
        '<path d="M8 13c6 1.6 12-1.6 29 1.2M8 19.5c7 1.8 14-1.4 29 .6M8 26c6 1.2 13-1.8 29 .8M8 32.5c7 1.4 13-1.2 29 .4M8 38c6 .8 13-1 29 .2"/></g>' : "") +
        `<g clip-path="url(#${clip})"><rect x="9" y="2" width="9" height="40" fill="url(#maple-sheen)" opacity="${c === "w" ? 0.55 : 0.3}" transform="${E.L.from === "right" ? "translate(45) scale(-1 1) " : ""}rotate(10 13 22)"/></g>`;
    }
    g += `<g${glow}>${lines(E, X, s, 1.3, c, 1.25, p.detail)}</g>`;
    if (set.shadow) g += '<path d="M17.5 12.5c1.2-1.6 2.6-2.4 4-2.6" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="1.4" stroke-linecap="round"/>';
    return g;
  }
  function turnedStyled(set, E, c, k, id) {
    const s = (set.geo === "match" ? MATCH : TURNED)[k], X = E[c], p = X.p, body = s.body.join(""), clip = `${id}-${c}${k}-clip`, sw = set.sw || 1.7;
    return edge(E, X, body, sw) + `<defs><clipPath id="${clip}">${body}</clipPath></defs>${p.rim && !E.rim && E.line ? `<g fill="none" stroke="${p.rim}" stroke-width="${r2(sw * E.line + 1)}" stroke-linejoin="round">${body}</g>` : ""}<g fill="${p.fill}"${E.seal(p.fill)}>${body}</g><g clip-path="url(#${clip})">` +
      (E.grain ? `<path d="${GRAIN}" fill="none" stroke="${p.grain}" stroke-width="${r2(0.6 * (0.7 + 0.3 * E.grain))}" stroke-linecap="round" opacity="${r2(Math.min(1, (set.faint ? 0.3 : 0.6) * E.grain))}"/>` : "") +
      (set.faint || !E.grain ? "" : `<path d="${KNOT}" fill="none" stroke="${p.grain}" stroke-width=".5" opacity="${r2(Math.min(1, 0.55 * E.grain))}"/>`) + `<rect x="8" y="0" width="29" height="45" fill="${p.side}"/></g>` +
      X.over.map(u => s.body.map(e => `<g fill="${u}"${E.seal(u)}>${e}</g>`).join("")).join("") + lines(E, X, s, set.faint ? 0.9 : 1.25, c, set.faint ? 1.05 : 1.45, c === "w" ? p.stroke : p.detail) +
      (E.line ? `<g fill="none" stroke="${p.stroke}" stroke-width="${r2(sw * E.inner)}" stroke-opacity="${E.lineA}" ${E.join}>${body}</g>` : "");
  }
  function flatStyled(set, E, c, k) {
    const s = FLAT[k], X = E[c], p = X.p, all = s.main.join("") + s.band.join("");
    return edge(E, X, all, 0.8, p.edge) + s.main.map(e => part(E, X, e, p.fill, p.edge, 0.8)).join("") + s.band.map(e => part(E, X, e, blend(p.fill, p.band, E.def), p.edge, 0.8)).join("");
  }
  /** From one colour to another; more than 1 goes further the same way. */
  function blend(a, b, t) {
    const v = [a, b].map(h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; });
    return "#" + v[0].map((x, i) => Math.round(Math.min(255, Math.max(0, x + (v[1][i] - x) * t))).toString(16).padStart(2, "0")).join("");
  }
  function pixelStyled(set, E, c, k) {
    const X = E[c], p = X.p, d = pixelPaths(k), all = d.fill + d.shade + d.det, more = Math.max(0, E.line - 1) * 1.2;
    return '<g shape-rendering="crispEdges">' + (E.rim ? `<path d="${d.edge + all}" fill="${X.rim}" stroke="${X.rim}" stroke-width="${r2(2 * E.rim + more)}"/>` : "") +
      (E.line ? `<path d="${d.edge}" fill="${p.stroke}"${more ? ` stroke="${p.stroke}" stroke-width="${r2(more)}"` : ""} opacity="${r2(E.lineA * Math.min(1, E.line))}"/>` : "") +
      `<path d="${d.fill}" fill="${p.fill}"/><path d="${d.shade}" fill="${blend(p.fill, p.shade, E.def)}"/>${X.over.map(u => `<path d="${d.fill + d.shade + d.det}" fill="${u}"/>`).join("")}<path d="${d.det}" fill="${blend(p.fill, p.detail, Math.min(1, 0.4 + 0.6 * E.def))}"/></g>`;
  }
  function lettersStyled(set, E, c, k) {
    const X = E[c], p = X.p, disc = '<circle cx="22.5" cy="22.5" r="17.2"/>';
    return edge(E, X, disc, 1.6) + part(E, X, disc, p.fill, p.stroke, 1.6) + (E.def ? `<circle cx="22.5" cy="22.5" r="14.2" fill="none" stroke="${p.detail}" stroke-width="${r2(0.7 * E.detW)}" opacity="${r2(Math.min(1, 0.45 * E.def))}"/>` : "") +
      `<text x="22.5" y="23.4" text-anchor="middle" dominant-baseline="central" font-family="Georgia,'Times New Roman',serif" font-weight="700" font-size="21" fill="${p.detail}">${k}</text>`;
  }
  // wide outlines need room: the piece gets smaller by as much, so nothing is cut off at the edge of its square
  function fitted(E, inner, sw, scale = 1) {
    const L = E.L, x = Math.max(0, sw * (E.line - 1) / 2) + E.rim, s = Math.min(41.2 / (41.2 + x), 44.4 / (41.2 + 2 * x));
    return `<g transform="translate(22.5 ${r2(Math.min(41, 44.4 - x * s))}) scale(${+(s * scale * L.wide / 100).toFixed(4)} ${+(s * scale * L.tall / 100).toFixed(4)}) translate(-22.5 -41)">${inner}</g>`;
  }
  function styled(id, set, L, only) {
    const E = window.PieceLook.engine(L, id, set); let out = E.defs;
    for (const c of ["w", "b"]) for (const k of KINDS) {
      if (only && !only.includes(c + k)) continue;
      const g = set.geo === "turned" || set.geo === "match" ? turnedStyled(set, E, c, k, id) : set.geo === "flat" ? flatStyled(set, E, c, k) : set.geo === "pixel" ? pixelStyled(set, E, c, k)
        : set.geo === "letters" ? lettersStyled(set, E, c, k) : drawnStyled(set.geo === "classic" ? CLASSIC : MODERN, set, E, c, k, id);
      const at = set.geo === "pixel" ? `<g transform="translate(22.5 24) scale(.86) translate(-22.5 -24)">${fitted(E, g, 1.2)}</g>` : fitted(E, g, set.geo === "flat" ? 0.8 : set.sw || 1.6, set.geo === "classic" ? 1.1 : 1);
      out += `<symbol id="${id}-${c}${k}" viewBox="0 0 45 45">${E.filter ? `<g filter="${E.filter}">${at}</g>` : at}</symbol>`;
    }
    return out;
  }
  function customStyled(L, only) {
    const E = window.PieceLook.pictures(L); let out = E.defs;
    for (const c of ["w", "b"]) for (const k of ["K", "Q", "R", "B", "N", "P"]) {
      if (only && !only.includes(c + k)) continue;
      const src = custom && custom[c + k], X = E[c]; let inner = `<use href="#tabula-${c}${k}" opacity=".35"/>`;
      if (src) {
        const pic = `<image href="${src}" x="0" y="0" width="45" height="45" preserveAspectRatio="xMidYMid meet"/>`;
        inner = pic + (X.over.length ? `<mask id="custom-${c}${k}-mask" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="45" height="45">${pic}</mask><g mask="url(#custom-${c}${k}-mask)">${X.over.map(u => `<rect x="7" y="0" width="31" height="45" fill="${u}"/>`).join("")}</g>` : "");
        inner = fitted({ ...E, line: Math.max(1, E.line) }, X.filter ? `<g filter="${X.filter}">${inner}</g>` : inner, 1.9);
      }
      out += `<symbol id="custom-${c}${k}" viewBox="0 0 45 45">${inner}</symbol>`;
    }
    return out;
  }
  let looks = null;                                    // set -> its look (values of piecelook.js); null: every set as it was drawn
  function setLook(fn) { looks = typeof fn === "function" ? fn : null; }
  const lookOf = raw => { const L = window.PieceLook && raw ? window.PieceLook.norm(raw) : null; return L && !L.plain ? L : null; };
  /** Changes when a set has to be drawn again. */
  const lookKey = id => { const L = looks && lookOf(looks(id)); return L ? L.key : ""; };

  function symbols(id, own, only) {
    const L = own !== undefined ? lookOf(own) : looks ? lookOf(looks(id)) : null;
    if (id === "custom") return customSymbols(L, only);
    if (id === "prism") return prismSymbols();
    const set = SETS[id] || SETS.tabula;
    if (L) return styled(id, set, L, only);
    let out = set.defs || "";
    for (const c of ["w", "b"]) {
      const p = set[c];
      for (const k of KINDS) {
        if (only && !only.includes(c + k)) continue;
        const g = set.geo === "turned" || set.geo === "match" ? turned(set, id, c, p, k) : set.geo === "classic" ? drawn(CLASSIC, set, p, k) : set.geo === "flat" ? flat(set, p, k)
          : set.geo === "pixel" ? pixel(set, p, k) : set.geo === "letters" ? letters(set, p, k) : drawn(MODERN, set, p, k);
        // the Staunton drawing is slimmer than the others: scale it up from its base; pixel art scales down
        const fit = set.geo === "classic" ? '<g transform="translate(22.5 41) scale(1.1) translate(-22.5 -41)">'
          : set.geo === "pixel" ? '<g transform="translate(22.5 24) scale(.86) translate(-22.5 -24)">' : "<g>";
        out += `<symbol id="${id}-${c}${k}" viewBox="0 0 45 45">${fit}${g}</g></symbol>`;
      }
    }
    return out;
  }
  const names = { prism: "Prism crystal" };
  Object.entries(SETS).forEach(([k, v]) => (names[k] = v.name));
  if (custom) names.custom = "Your own set";
  window.TabulaPieces = { symbols, sets: ["prism", ...Object.keys(SETS)], names, setCustom, custom: () => custom, setPrism, setLook, lookKey };
})();

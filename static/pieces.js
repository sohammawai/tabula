/* Tabula piece sets: original SVG artwork (45x45 viewBox), drawn for this app.
   window.TabulaPieces.symbols(set) -> SVG <symbol> markup, ids "<set>-<w|b><K|Q|R|B|N|P>". */
(function () {
  "use strict";
  const SHAPES = {
    // each piece: body paths (filled with the piece colour) and detail strokes
    P: {
      body: [
        '<circle cx="22.5" cy="13.2" r="5.6"/>',
        '<path d="M17.2 22.4c0-1.6 2.3-3 5.3-3s5.3 1.4 5.3 3c0 .9-.6 1.6-1.6 2.1 1.5 3.3 4 6.2 4.6 10.5H14.2c.6-4.3 3.1-7.2 4.6-10.5-1-.5-1.6-1.2-1.6-2.1z"/>',
        '<rect x="11.5" y="35" width="22" height="4.6" rx="2.3"/>',
      ],
      detail: [],
    },
    R: {
      body: [
        '<path d="M11.5 9.5h4.2v3.2h3.9V9.5h5.8v3.2h3.9V9.5h4.2v7.3c0 .8-.7 1.5-1.5 1.5h-19c-.8 0-1.5-.7-1.5-1.5z"/>',
        '<path d="M14.6 18.3h15.8l1.4 16.7H13.2z"/>',
        '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>',
      ],
      detail: ['M14.6 18.3h15.8', 'M13.6 31.2h17.8'],
    },
    N: {
      body: [
        '<path d="M14.2 35c-.2-5.2 1.7-8.6 4.6-11.4-2.3.6-4.5.6-6.1-.5-1.9-1.3-2.2-3.6-.8-5.6 1.9-2.7 4.3-4.6 5.9-7.8l1.3-2.9 1.7 2.4 1.5-2.6c6.6.9 12.1 6.3 12.1 15.6 0 5.6-2.2 9.4-2.5 12.8z"/>',
        '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>',
      ],
      detail: ['M23.2 12.6c3.4 1.6 5.6 5 5.9 9.4', 'M18.3 23.6c1.2-1.1 2-2.6 2.2-4.1'],
      eye: [16.9, 15.2],
    },
    B: {
      body: [
        '<circle cx="22.5" cy="6.6" r="2.4"/>',
        '<path d="M22.5 9c-4.8 3.7-7.6 8.1-7.6 11.7 0 2.9 3.4 4.4 7.6 4.4s7.6-1.5 7.6-4.4C30.1 17.1 27.3 12.7 22.5 9z"/>',
        '<path d="M16.4 35c.3-4.6 2.3-7.5 4-9.3h4.2c1.7 1.8 3.7 4.7 4 9.3z"/>',
        '<rect x="11" y="35" width="23" height="4.6" rx="2.3"/>',
      ],
      detail: ['M25.4 13.2l-4.3 5.4', 'M17.3 25.4h10.4'],
    },
    Q: {
      body: [
        '<path d="M13.4 35l-2.7-18.3 6.4 7.7.6-11.5 4.8 10.2 4.8-10.2.6 11.5 6.4-7.7L31.6 35z"/>',
        '<circle cx="10.4" cy="15.2" r="2.3"/><circle cx="17.6" cy="11.4" r="2.3"/><circle cx="22.5" cy="9.6" r="2.4"/>',
        '<circle cx="27.4" cy="11.4" r="2.3"/><circle cx="34.6" cy="15.2" r="2.3"/>',
        '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>',
      ],
      detail: ['M13.1 30.8c6.3-1.4 12.5-1.4 18.8 0'],
    },
    K: {
      body: [
        '<rect x="21.3" y="4.2" width="2.4" height="13" rx="1"/><rect x="18.4" y="7" width="8.2" height="2.4" rx="1"/><circle cx="22.5" cy="20.2" r="2.9"/>',
        '<path d="M13.4 35c-.9-4.4-3.5-8.3-2.4-12.3 1.4-4.9 7.3-5.5 11.5.4 4.2-5.9 10.1-5.3 11.5-.4 1.1 4-1.5 7.9-2.4 12.3z"/>',
        '<rect x="10.5" y="35" width="24" height="4.6" rx="2.3"/>',
      ],
      detail: ['M22.5 23.1v6.9', 'M13.4 30.8c6.1-1.5 12.1-1.5 18.2 0'],
    },
  };

  const PALETTES = {
    tabula: { w: { fill: "#FBFBFD", stroke: "#1D1D1F", detail: "#1D1D1F" },
              b: { fill: "#2C2C2E", stroke: "#0B0B0C", detail: "#E5E5EA" } },
    ivory:  { w: { fill: "url(#ivory-gw)", stroke: "#3B3326", detail: "#5A4E3A" },
              b: { fill: "url(#ivory-gb)", stroke: "#0A0A0B", detail: "#CFC6B4" },
              defs: '<linearGradient id="ivory-gw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFDF6"/><stop offset="1" stop-color="#E4DAC4"/></linearGradient>' +
                    '<linearGradient id="ivory-gb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5B5B60"/><stop offset=".55" stop-color="#26262A"/><stop offset="1" stop-color="#121214"/></linearGradient>' },
    ink:    { w: { fill: "#FFFFFF", stroke: "#3A3A3C", detail: "#8E8E93" },
              b: { fill: "#1C1C1E", stroke: "#1C1C1E", detail: "#636366" } },
  };

  function symbols(set) {
    const pal = PALETTES[set] || PALETTES.tabula;
    let out = pal.defs || "";
    for (const c of ["w", "b"]) {
      const p = pal[c];
      for (const [k, s] of Object.entries(SHAPES)) {
        const sw = set === "ink" ? 1.2 : 1.5;
        let g = `<g fill="${p.fill}" stroke="${p.stroke}" stroke-width="${sw}" stroke-linejoin="round">${s.body.join("")}</g>`;
        if (s.detail.length) g += `<g fill="none" stroke="${p.detail}" stroke-width="1.3" stroke-linecap="round">${s.detail.map(d => `<path d="${d}"/>`).join("")}</g>`;
        if (s.eye) g += `<circle cx="${s.eye[0]}" cy="${s.eye[1]}" r="1.25" fill="${p.detail}"/>`;
        out += `<symbol id="${set}-${c}${k}" viewBox="0 0 45 45">${g}</symbol>`;
      }
    }
    return out;
  }
  window.TabulaPieces = { symbols, sets: Object.keys(PALETTES) };
})();

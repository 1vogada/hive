// Hive QR codes: a small QR encoder (ISO/IEC 18004), byte mode only, written for this app.
// It lives here rather than on a CDN because an invite link is the key to a server: the link is
// turned into a picture inside the page and never sent anywhere. app.js uses window.HiveQR.
//   HiveQR.matrix(text)          -> rows of booleans (true = dark), no quiet zone; .version .ecl .mask
//   HiveQR.toSvg(m, {border})    -> an <svg> element, dark modules on white, sized by CSS
//   HiveQR.toCanvas(m, {scale, border}) -> a <canvas> with whole pixels per module (for PNGs)
(() => {
"use strict";

// --- the tables: per version (index 1..40), error correction codewords per block and the number of blocks
const ECC_PER_BLOCK = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
};
const BLOCKS = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
};
const ECL_BITS = { L: 1, M: 0 }; // the two bits the format info carries for each level

// modules left for data and error correction once the fixed patterns are placed
function rawModules(ver) {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const a = Math.floor(ver / 7) + 2; n -= (25 * a - 10) * a - 55; if (ver >= 7) n -= 36; }
  return n;
}
const dataCodewords = (ver, ecl) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * BLOCKS[ecl][ver];

// centres of the alignment patterns along one axis
function alignPositions(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2, size = ver * 4 + 17;
  const step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const out = [6];
  for (let p = size - 7; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}

// --- Reed-Solomon over GF(256), the QR polynomial x^8 + x^4 + x^3 + x^2 + 1
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
// generator (x - a^0)(x - a^1)...(x - a^(n-1)), highest coefficient (always 1) left out
function rsGenerator(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); }
    g = next;
  }
  return g.slice(1);
}
function rsRemainder(data, gen) {
  const r = new Array(gen.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift(); r.push(0);
    for (let i = 0; i < gen.length; i++) r[i] ^= mul(gen[i], f);
  }
  return r;
}

// --- the bit stream: byte mode, count, data, terminator, padding, then blocks with their ECC interleaved
function codewords(bytes, ver, ecl) {
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = dataCodewords(ver, ecl) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  const nb = BLOCKS[ecl][ver], ecLen = ECC_PER_BLOCK[ecl][ver], raw = Math.floor(rawModules(ver) / 8);
  const short = nb - raw % nb, shortLen = Math.floor(raw / nb) - ecLen; // the later blocks carry one data byte more
  const gen = rsGenerator(ecLen), blocks = [], eccs = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const len = shortLen + (i < short ? 0 : 1);
    const blk = data.slice(k, k + len); k += len;
    blocks.push(blk); eccs.push(rsRemainder(blk, gen));
  }
  const out = [];
  for (let i = 0; i <= shortLen; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of eccs) out.push(e[i]);
  return out;
}

// --- the symbol
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];
// remainder of v * 2^shift divided by poly (a BCH code), for the format and version info
function bch(v, poly, shift) {
  let r = v << shift;
  const top = 31 - Math.clz32(poly);
  while (31 - Math.clz32(r) >= top) r ^= poly << (31 - Math.clz32(r) - top);
  return (v << shift) | r;
}

function build(cw, ver, ecl, mask) {
  const size = ver * 4 + 17;
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, v) => { dark[y][x] = v; fixed[y][x] = true; };

  // timing lines, then finders (with their light separators), alignment patterns
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && y >= 0 && x < size && y < size) set(x, y, d !== 2 && d !== 4);
    }
  }
  const al = alignPositions(ver);
  for (const ay of al) for (const ax of al) {
    if ((ax === 6 && ay === 6) || (ax === 6 && ay === al[al.length - 1]) || (ay === 6 && ax === al[al.length - 1])) continue; // under a finder
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // format info (reserved now, written per mask below) and version info
  placeFormat(set, size, ecl, 0);
  if (ver >= 7) {
    const v = bch(ver, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const b = ((v >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3);
      set(a, c, b); set(c, a, b);
    }
  }
  // data: two-module columns, right to left, snaking up and down, skipping the vertical timing line
  let i = 0;
  const nbits = cw.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (fixed[y][x]) continue;
        if (i < nbits) dark[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
  // the standard mask choice: try all eight, keep the lowest penalty
  const tryMask = (m) => {
    const f = MASKS[m], g = dark.map((row) => row.slice());
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && f(x, y)) g[y][x] = !g[y][x];
    placeFormat((x, y, v) => { g[y][x] = v; }, size, ecl, m);
    return g;
  };
  if (mask == null) {
    let best = Infinity;
    for (let m = 0; m < 8; m++) { const p = penalty(tryMask(m)); if (p < best) { best = p; mask = m; } }
  }
  const out = tryMask(mask);
  out.version = ver; out.ecl = ecl; out.mask = mask;
  return out;
}

function placeFormat(set, size, ecl, mask) {
  const v = bch((ECL_BITS[ecl] << 3) | mask, 0x537, 10) ^ 0x5412;
  const bit = (i) => ((v >>> i) & 1) === 1;
  // around the top-left finder
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  // the copy split between the other two finders, and the one module that is always dark
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

// the four penalty rules of the standard (runs, 2x2 blocks, finder look-alikes, dark balance)
function penalty(g) {
  const size = g.length;
  let p = 0, darkCount = 0;
  const line = (get) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) { run++; continue; }
      if (run >= 5) p += 3 + run - 5;
      run = 1;
    }
    // 1:1:3:1:1 dark-light pattern with four light modules on one side (11 bits in a sliding window)
    for (let i = 0, w = 0; i < size; i++) {
      w = ((w << 1) | (get(i) ? 1 : 0)) & 0x7ff;
      if (i >= 10 && (w === 0b10111010000 || w === 0b00001011101)) p += 40;
    }
  };
  for (let y = 0; y < size; y++) line((x) => g[y][x]);
  for (let x = 0; x < size; x++) line((y) => g[y][x]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (g[y][x]) darkCount++;
    if (x + 1 < size && y + 1 < size) {
      const c = g[y][x];
      if (g[y][x + 1] === c && g[y + 1][x] === c && g[y + 1][x + 1] === c) p += 3;
    }
  }
  p += Math.floor(Math.abs(darkCount * 100 / (size * size) - 50) / 5) * 10;
  return p;
}

// how many bytes fit in a version at a level (byte mode)
const capacity = (ver, ecl) => Math.min(Math.floor((dataCodewords(ver, ecl) * 8 - 4 - (ver < 10 ? 8 : 16)) / 8), ver < 10 ? 255 : 65535);

// smallest version that holds the text at level M; L only when M can't hold it at all
function matrix(text, opts = {}) {
  const bytes = new TextEncoder().encode(String(text));
  for (const ecl of opts.ecl ? [opts.ecl] : ["M", "L"]) {
    for (let ver = opts.minVersion || 1; ver <= 40; ver++) {
      if (bytes.length <= capacity(ver, ecl)) return build(codewords(bytes, ver, ecl), ver, ecl, opts.mask);
    }
  }
  throw new Error("Too long for a QR code");
}

// an <svg> drawn in module units (one path), so it stays sharp at any size; white is part of the picture
function toSvg(m, opts = {}) {
  const border = opts.border ?? 4, n = m.length + border * 2, NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  if (opts.label) svg.setAttribute("aria-label", opts.label);
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", n); bg.setAttribute("height", n); bg.setAttribute("fill", "#ffffff");
  let d = "";
  for (let y = 0; y < m.length; y++) {
    for (let x = 0; x < m.length; x++) {
      if (!m[y][x]) continue;
      let w = 1; // a run of dark modules is one rectangle
      while (x + w < m.length && m[y][x + w]) w++;
      d += `M${x + border} ${y + border}h${w}v1h-${w}z`;
      x += w - 1;
    }
  }
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d); path.setAttribute("fill", "#000000");
  svg.append(bg, path);
  return svg;
}

// whole pixels per module, so a PNG of it has no blurry edges
function toCanvas(m, opts = {}) {
  const border = opts.border ?? 4, scale = Math.max(1, Math.floor(opts.scale || 8)), n = m.length + border * 2;
  const c = document.createElement("canvas");
  c.width = c.height = n * scale;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000000";
  for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) if (m[y][x]) g.fillRect((x + border) * scale, (y + border) * scale, scale, scale);
  return c;
}

window.HiveQR = { matrix, toSvg, toCanvas, capacity };
})();

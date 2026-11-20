// Tests for theme.js: share codes ("hive-theme:…"), effects (fx) and how custom themes are stored.
// Run: node tools/theme-codes.test.mjs   (no dependencies; reads theme.js, and the 17 Nov theme.js
// from git (commit e27e864) for the compatibility checks; those are skipped when git can't give it).
// It checks:
//  - every built-in effect theme and thousands of random effects survive encode → decode, and normFx is idempotent
//  - random strings and corrupted codes never throw and never decode to something invalid
//  - against the 17 Nov version: themes it could show get byte-identical codes, its codes import the same,
//    its pages look the same (same classes and custom properties), it refuses the newer codes, and its
//    synced prefs don't wipe this version's extra stops, patterns or kept values
//  - values kept while a switch is off survive storing
//  - message style (bubbles, message text, flag 128): presets and random styles round-trip, flag 128 only when it
//    shows, bubble text is readable, your own override; against b903013 (fxmore): codes without it are byte-identical,
//    codes with it are refused there, and a theme synced back from there gets this device's ms back unchanged
//  - drawing hints (FX_HINTS: one backdrop layer, glass only over detail, pattern steps) are left out of the
//    "look the same" checks and checked on their own: the one-layer backdrop has the same colours as gradient + veil
//  - the channel list's options (cards, see-through, glass card; fx3, three bits in the v2 layout): round trip, stored
//    apart from fx / fx2, readable channel names; against 78c5cb7: codes without them byte-identical, codes with them
//    refused there, its prefs read the same, a theme saved back there gets this device's fx3 back
//  - the channel list's fine-tuning (fx.cl: tilt, glass, slide, knock, chips, cards, see-through amount; fx4, bit 128 of the
//    v2 layout's third byte): only non-defaults, kept while a switch is off, only what shows goes in a code, round trip,
//    the longest code fits, readable channel names, Glasswing uses every effect and passes every check; against 9d9bc8a:
//    codes without it byte-identical, codes with it refused there, its prefs read the same, a theme saved back there
//    (also with its effects turned off there) gets this device's fx4 back
//  - the member list (fx.memCards / memClear / memCard and fx.ml; fx5, bit 23 of the fine-tuning's flags): only there when
//    on, the channel list's look untouched by it, round trip, the longest code fits 522, readable muted text, Glasswing's
//    member glass doesn't lean; against d130d8f: codes without it byte-identical, codes with it refused there, its prefs
//    read the same, a theme saved back there gets this device's fx5 back
//  - the card themes (litecards): solid colours with the two lists as calm cards on solid floating panels that lean (no
//    blur, see-through, backdrop, glow or other animation, no knock or chips), every readability check passes (also muted
//    text on a hovered or open card), cards and panels stay without motion (Calm / reduced motion), "cards" badge only for them
//  - message cards (ms.card, stored as mc, bit 4 of the message style's parts byte): defaults are nothing, round trip, stored
//    apart and joined again, the longest code fits 535, readable text / muted text / links on every card colour, the fill
//    floor keeps the text colour, how cards and bubbles and your own choices combine, no built-in theme has cards; against
//    149f9fb: codes without cards byte-identical, codes with cards refused there, its prefs read the same, a theme saved
//    back there gets this device's mc back, and the page without cards looks the same
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OLD_REF = "e27e864";

// a page just big enough for theme.js
function load(src) {
  const el = () => {
    const cls = new Set(), props = new Map(), attrs = new Map();
    return {
      classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); } },
      style: { setProperty: (k, v) => props.set(k, String(v)), removeProperty: (k) => props.delete(k), getPropertyValue: (k) => props.get(k) || "" },
      setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k), getAttribute: (k) => attrs.get(k),
      _cls: cls, _props: props,
    };
  };
  const store = new Map();
  const ctx = {
    console, URLSearchParams, TextEncoder, TextDecoder, btoa, atob, Uint8Array, Math, JSON, Promise, setTimeout, clearTimeout, WeakMap, Map, Set,
    location: { search: "?demo=test" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    document: { documentElement: el(), hidden: false, addEventListener() {}, querySelector: () => null },
  };
  ctx.window = ctx;
  ctx.el = el;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "theme.js" });
  return { T: ctx.HiveTheme, el, ctx };
}
const NEW = load(readFileSync(path.join(root, "theme.js"), "utf8"));
let OLD = null;
try { OLD = load(execFileSync("git", ["show", OLD_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the compatibility checks: git can't show ${OLD_REF}:theme.js)`); }
// the version before message style (fxmore merged, 17 Nov)
const OLD2_REF = "b903013";
let OLD2 = null;
try { OLD2 = load(execFileSync("git", ["show", OLD2_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the message style compatibility checks: git can't show ${OLD2_REF}:theme.js)`); }

let fails = 0, checks = 0;
const ok = (cond, msg, extra) => { checks++; if (!cond) { fails++; if (fails <= 25) console.log("FAIL:", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// seeded random, so a failure can be reproduced
let seed = 12345;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (l) => l[ri(0, l.length - 1)];
const hex = () => "#" + [0, 0, 0].map(() => ri(0, 255).toString(16).padStart(2, "0")).join("");
const bool = (p = 0.5) => rnd() < p;
const T = NEW.T;
const SKIES_OLD = ["none", "stars", "comb", "pollen"];

function randGrad(max, withPos) {
  const n = ri(2, max), stops = Array.from({ length: n }, hex);
  const g = { stops, deg: ri(0, 179) * 2, type: pick(T.GRAD_TYPES), anim: pick(T.GRAD_ANIMS), speed: ri(1, 10), vis: ri(5, 100) };
  if (withPos && bool(0.6)) { let p = 0; g.pos = stops.map((_, i) => (i === 0 ? (p = ri(0, 30)) : (p = Math.min(100, p + ri(0, 40))))); }
  return g;
}
function randFx(full) {
  const fx = {
    glow: { c: bool() ? hex() : "", s: ri(0, 100), names: bool(), text: bool(), chans: bool(), heads: bool() },
    bg: bool(0.7) ? randGrad(full ? 10 : 5, full) : null, ac: bool(0.7) ? randGrad(full ? 10 : 5, full) : null,
    use: { app: bool(), panels: bool(), rail: bool(), accent: bool(), text: bool(), box: bool() },
    glass: ri(0, 24), sky: pick(full ? T.SKIES : SKIES_OLD), shimmer: bool(), pulse: bool(), hover: bool(), speed: ri(1, 10),
  };
  if (full) {
    if (bool(0.6)) fx.pat = { c: bool() ? hex() : "", size: ri(50, 200), dens: ri(50, 200), op: ri(10, 200), mot: pick(["", "still", "move"]) };
    if (bool(0.4)) fx.mt = randGrad(10, true);
    fx.ta = pick(T.TEXT_ANIMS); fx.tai = ri(4, 20); fx.pop = bool(0.3); fx.popMsg = bool(0.3);
  }
  return fx;
}
const randColors = () => ({ bg: hex(), panel: hex(), text: hex(), accent: hex(), on: bool() ? hex() : "", box: bool() ? hex() : "", boxLine: bool() ? hex() : "", sb: bool() ? hex() : "" });
const randScroll = () => ({ size: pick(["thin", "normal"]), shape: pick(["round", "square"]), show: pick(["always", "scrolling"]) });
const names = ["My theme", "Neon ✨", "Ünïcödé Hive", "a", "🐝🐝🐝 bees", "x".repeat(30)];
// what a share code carries of fx: the pattern's options only with a pattern, the text animation's interval only with one
const shown = (fx) => fx && { ...fx, pat: fx.sky === "none" ? { ...T.PAT_DEFAULT } : fx.pat, tai: fx.ta === "none" ? 8 : fx.tai };
// the classes and custom properties setFx puts on an element (without the drawing hints, which only say how
// style.css draws the same picture: an older Hive draws it without them)
const HINTS = NEW.T.FX_HINTS;
function look(H, fx, t, move = true) {
  const e = H.el(); H.T.setFx(e, fx, t, move);
  return { cls: [...e._cls].filter((c) => !HINTS.cls.includes(c)).sort(), v: Object.fromEntries([...e._props].filter(([k]) => !HINTS.props.includes(k)).sort()) };
}

// 1. built-in effect themes
for (const k of T.PRESET_ORDER) {
  if (k === "system") continue;
  const fx = T.presetFx(k), t = T.presetTokens(k);
  const code = T.encode({ name: T.PRESETS[k].name, c: { bg: t.bg, panel: t.panel, text: t.text, accent: t.accent }, fx });
  const d = T.decode(code);
  ok(d && same(d.fx, fx), "preset round trip " + k, code);
  ok(code.length <= 11 + 324, "code length " + k);
  if (fx) { const e = NEW.el(); T.setFx(e, fx, t, true); ok(e._cls.has("fx"), "preset applies " + k); }
}

// 2. random effects round-trip; normFx idempotent; stored themes give the same effects back
for (let i = 0; i < 5000; i++) {
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: randFx(true) };
  const want = T.normFx(th.fx);
  ok(same(T.normFx(want), want), "normFx idempotent", th.fx);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.fx, shown(want)), "random round trip", { fx: th.fx, code });
  ok(code.length <= 11 + 324, "code too long", code.length);
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical", code);
  // stored as a custom theme (fx + fx2) and read back
  const st = T.normThemes([{ id: "abcd" + i, name: "x", c: th.c, scroll: th.scroll, fx: th.fx }])[0];
  ok(same(T.themeFx(st), want), "stored theme keeps its effects", { fx: th.fx, st });
  ok(same(T.normThemes([st])[0], st), "normThemes idempotent", st);
  ok(same(JSON.parse(JSON.stringify(T.normThemes(JSON.parse(JSON.stringify([st]))))), [st]), "survives JSON");
}

// 3. values kept while a switch is off
for (let i = 0; i < 1000; i++) {
  const full = T.normFx(randFx(true)) || T.normFx({ hover: true });
  const off = bool(0.3);
  const fx = off ? null : { ...full, bg: bool() ? null : full.bg, ac: bool() ? null : full.ac, mt: bool() ? null : full.mt, sky: bool() ? "none" : full.sky, glow: { ...full.glow, c: bool() ? "" : full.glow.c } };
  const keep = { fx: full, bg: randGrad(10, true), ac: randGrad(10, true), mt: randGrad(10, true), glowC: hex(), patC: hex(), sky: pick(T.SKIES.slice(1)) };
  const nfx = T.normFx(fx), want = T.normKeep(keep, nfx);
  const st = T.normThemes([{ id: "keep" + i, name: "k", c: randColors(), fx, keep }])[0];
  ok(same(T.themeKeep(st), want), "kept values stored", { want, st });
  ok(same(T.themeFx(st), nfx), "kept values don't change the effects");
  if (!nfx) ok(want && same(want.fx, full), "effects off keep everything");
  // the share code carries what shows, never the kept values
  const code = T.encode({ name: "k", c: st.c, fx: nfx });
  ok(same((T.decode(code) || {}).fx ?? null, shown(nfx)), "code of a theme with kept values");
}

// 4. junk never throws, never decodes to effects normFx would change
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
for (let i = 0; i < 20000; i++) {
  let s;
  if (i % 2) { const good = T.encode({ name: "j", c: randColors(), fx: randFx(true) }).slice(11).split(""); for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split("")); s = "hive-theme:" + good.join(""); }
  else s = "hive-theme:" + Array.from({ length: ri(10, 330) }, () => pick(B64.split(""))).join("");
  let d;
  try { d = T.decode(s); } catch (e) { ok(false, "decode threw", s); continue; }
  if (d && d.fx) ok(same(T.normFx(d.fx), d.fx), "decoded fx is normalized", s);
}

// 5. against the 17 Nov version
if (OLD) {
  const O = OLD.T;
  for (let i = 0; i < 4000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.85) ? randFx(false) : null };
    // the same code, byte for byte
    const oc = O.encode(th), nc = T.encode(th);
    ok(oc === nc, "old-format code identical", { th, oc, nc });
    // its codes import the same, and look the same
    const od = O.decode(oc), nd = T.decode(oc);
    const oldOf = (fx) => fx && { glow: fx.glow, bg: fx.bg && { stops: fx.bg.stops, deg: fx.bg.deg, type: fx.bg.type, anim: fx.bg.anim, speed: fx.bg.speed, vis: fx.bg.vis },
      ac: fx.ac && { stops: fx.ac.stops, deg: fx.ac.deg, type: fx.ac.type, anim: fx.ac.anim, speed: fx.ac.speed, vis: fx.ac.vis }, use: fx.use, glass: fx.glass, sky: fx.sky, shimmer: fx.shimmer, pulse: fx.pulse, hover: fx.hover, speed: fx.speed };
    ok(od && nd && same(oldOf(nd.fx), od.fx) && same(nd.c, od.c) && nd.name === od.name && same(nd.scroll, od.scroll), "old code imports the same", oc);
    if (od && od.fx) {
      const t = T.derive(od.c, null, od.scroll);
      ok(same(look(NEW, nd.fx, t), look(OLD, od.fx, t)), "old effects look the same", od.fx);
      ok(same(look(NEW, nd.fx, t, false), look(OLD, od.fx, t, false)), "old effects look the same (still)", od.fx);
      ok(same(T.checks(t, nd.fx), O.checks(t, od.fx)), "old effects: same contrast list", od.fx);
    }
    // prefs saved there read the same here
    const oldStored = O.normThemes([{ id: "old" + i, name: th.name, c: th.c, scroll: th.scroll, fx: th.fx }])[0];
    const here = T.normThemes(JSON.parse(JSON.stringify([oldStored])))[0];
    ok(same(oldOf(T.themeFx(here)), oldStored.fx), "old prefs read the same", oldStored);
    ok(same(here.fx, oldStored.fx), "stored fx stays in the old format", { here, oldStored });
  }
  // newer codes: refused there (never half-imported); stored newer themes: an older Hive keeps fx, and
  // this device's fx2 is put back (app.js applySynced) without losing anything
  let refused = 0, newer = 0;
  for (let i = 0; i < 3000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: randFx(true) };
    const fx = T.normFx(th.fx);
    if (!fx || T.isV1(fx)) continue;
    newer++;
    const code = T.encode(th);
    if (O.decode(code) === null) refused++;
    const mine = T.normThemes([{ id: "new" + i, name: "n", c: th.c, scroll: th.scroll, fx: th.fx }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0]; // what the old Hive saves back
    ok(same(theirs.fx, mine.fx), "older Hive keeps fx as it is", { mine, theirs });
    ok(!("fx2" in theirs), "older Hive drops fx2");
    // applySynced: a synced theme without fx2 gets this device's
    const merged = T.normThemes([{ ...theirs, fx2: mine.fx2 }])[0];
    ok(same(T.themeFx(merged), fx), "older Hive's sync keeps the extras", { fx, merged });
    // the older Hive changed the colours of the backdrop: its colours win, nothing breaks
    if (theirs.fx && theirs.fx.bg) {
      const ch = JSON.parse(JSON.stringify(theirs)); ch.fx.bg.stops[0] = ch.fx.bg.stops[0] === "#123456" ? "#654321" : "#123456";
      const m2 = T.normThemes([{ ...ch, fx2: mine.fx2 }])[0], f2 = T.themeFx(m2);
      ok(f2 && same(f2.bg.stops, ch.fx.bg.stops) && !f2.bg.pos, "older Hive's colour change wins", { ch, f2 });
    }
    // turned effects off there: off here too
    const offd = T.normThemes([{ ...theirs, fx: null, fx2: mine.fx2 }])[0];
    ok(T.themeFx(offd) === null || !mine.fx, "older Hive turned effects off", offd);
  }
  ok(newer > 1000 && refused === newer, `older Hive refuses newer codes (${refused} of ${newer})`);
}

// 6. message style (ms: bubbles and message text, share code flag 128)
function randMs() {
  const fill = () => { const k = pick(["theme", "solid", "grad"]); return { k, c: bool() ? hex() : "", g: bool(0.6) ? randGrad(10, true) : null }; };
  const bub = { on: bool(0.7), mineR: bool(0.7), mine: fill(), other: fill(), op: ri(10, 110), blur: ri(0, 24), rad: ri(0, 30), tail: bool(), line: bool(), lineC: bool() ? hex() : "",
    pad: ri(2, 20), maxW: ri(30, 110), group: bool(0.7), meta: pick(["in", "out", "x"]), time: pick(["top", "end"]), myName: bool(0.3) };
  const txt = bool(0.3) ? {} : { font: pick([...T.MS_FONT_KEYS, "comic"]), size: pick([100, ri(70, 150)]), wt: pick([0, 0, ri(0, 900)]), lh: pick([0, 0, ri(0, 230)]), ls: pick([0, ri(-5, 15)]),
    shadow: pick(T.MS_SHADOWS), it: bool(0.2), up: bool(0.2), mineC: bool(0.3) ? hex() : "", otherC: bool(0.3) ? hex() : "", link: bool(0.3) ? hex() : "" };
  return { bub, txt, keep: bool(0.3) ? { mineC: hex(), otherC: hex(), link: hex(), lineC: hex() } : undefined };
}
// every built-in theme with a message style round-trips through its code
for (const k of T.PRESET_ORDER) {
  if (k === "system") continue;
  const ms = T.presetMs(k), fx = T.presetFx(k), t = T.presetTokens(k);
  const code = T.encode({ name: T.PRESETS[k].name, c: { bg: t.bg, panel: t.panel, text: t.text, accent: t.accent }, fx, ms });
  const d = T.decode(code);
  ok(d && same(d.ms, T.msShown(ms)) && same(d.fx, fx), "preset ms round trip " + k, code);
  if (ms) ok(T.msOn(ms), "preset ms shows " + k);
}
ok(T.presetMs("fxpastel") && T.presetMs("fxdrive"), "Clover Haze and Night Drive have bubbles");
for (let i = 0; i < 5000; i++) {
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.5) ? randFx(true) : null, ms: randMs() };
  const want = T.normMs(th.ms);
  ok(same(T.normMs(want), want), "normMs idempotent", th.ms);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.ms, T.msShown(want)), "ms round trip", { ms: th.ms, code });
  ok(d && same(d.fx, shown(T.normFx(th.fx))), "fx still round-trips next to ms", code);
  ok(code.length <= 11 + 470, "code with ms too long", code.length);
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical (ms)", code);
  // the flag only when the style shows
  const b = Uint8Array.from(atob(code.slice(11).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length - 11 + 3) % 4)), (c) => c.charCodeAt(0));
  ok(!!(b[1] & 128) === T.msOn(want), "flag 128 only when the message style shows", { want, code });
  // stored: kept as it is (with its kept values), survives JSON and normThemes again
  const st = T.normThemes([{ id: "msone" + i, name: "m", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
  ok(same(st.ms, want), "stored theme keeps its ms", { want, st: st.ms });
  ok(same(T.normThemes(JSON.parse(JSON.stringify([st])))[0], st), "normThemes idempotent with ms");
  ok("ms" in st, "ms always written");
  // the page: readable text on every bubble (4.5:1, or the best black or white can do on a very busy bubble)
  if (want && want.bub.on) {
    const t = T.derive(th.c, null, th.scroll), fx = T.normFx(th.fx);
    const s = T.msStyle(want, t, null, null, null);
    const grounds = [t.bg], op = want.bub.op / 100;
    for (const [side, f] of [["m", want.bub.mine], ["o", want.bub.other]]) {
      if (f.k === "theme") continue;
      const s2 = f.k === "solid" ? [f.c] : f.g.stops, cols = [...s2, ...s2.slice(1).map((x, j) => T.mix(s2[j], x, 0.5))]; // the stops and halfway between them, as msStyle checks
      const eff = grounds.flatMap((g) => cols.map((c) => T.mix(g, c, op)));
      const best = Math.max(Math.min(...eff.map((e) => T.contrast("#ffffff", e))), Math.min(...eff.map((e) => T.contrast("#111111", e))));
      const tx = s.v["--ms-tx-" + side], low = Math.min(...eff.map((e) => T.contrast(tx, e)));
      ok(low >= Math.min(4.5, best) - 0.01, "bubble text readable", { side, tx, low, best, f, op });
    }
  }
}
// your own override: Never drops the bubbles, Always adds them to a theme without, "ignore" drops the text style
{
  const t = T.presetTokens("dark"), ms = T.normMs({ bub: { on: true }, txt: { font: "serif", size: 120 } });
  const cls = (m, p) => T.msStyle(m, t, null, p, null).cls;
  ok(cls(ms, { bub: "off" }).every((c) => !c.startsWith("mb")) && cls(ms, { bub: "off" }).includes("ms-ff"), "Never: no bubbles, text style stays");
  ok(cls(null, { bub: "on" }).includes("mb") && cls(null, { bub: "on" }).includes("mb-r"), "Always: bubbles on a theme without");
  ok(!cls(ms, { txt: "off" }).includes("ms-ff") && cls(ms, { txt: "off" }).includes("mb"), "Ignore the theme's text");
  ok(!cls(ms, { bubR: "off" }).includes("mb-r"), "mine on the left");
  ok(cls(null, {}).length === 0 && Object.keys(T.msStyle(null, t, null, {}, null).v).length === 0, "no style, nothing on the page");
}
// junk and corrupted codes with a message style never throw
for (let i = 0; i < 10000; i++) {
  const good = T.encode({ name: "j", c: randColors(), fx: bool() ? randFx(true) : null, ms: { ...randMs(), bub: { ...randMs().bub, on: true } } }).slice(11).split("");
  for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split(""));
  let d;
  try { d = T.decode("hive-theme:" + good.join("")); } catch (e) { ok(false, "decode threw (ms)", good.join("")); continue; }
  if (d && d.ms) ok(same(T.normMs(d.ms), d.ms), "decoded ms is normalized");
}
// against the version before message style (fxmore, 17 Nov: main b903013)
if (OLD2) {
  const O = OLD2.T;
  for (let i = 0; i < 3000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.8) ? randFx(true) : null };
    // codes without a message style: byte for byte what that version gives (also with a style that doesn't show)
    const oc = O.encode(th);
    ok(oc === T.encode(th), "code without ms identical to fxmore's", { th, oc });
    const off = randMs(); off.bub.on = false; off.txt = {};
    ok(oc === T.encode({ ...th, ms: off }), "kept bubble options don't change the code", off);
    // its codes import the same here
    const od = O.decode(oc), nd = T.decode(oc);
    ok(od && nd && same(nd.fx, od.fx) && nd.ms === null && same(nd.c, od.c), "fxmore code imports the same", oc);
    // a code with a message style: refused there, never half-imported
    const ms = randMs(); ms.bub.on = true;
    const nc = T.encode({ ...th, ms });
    ok(O.decode(nc) === null, "fxmore refuses codes with ms", nc);
    // stored: fxmore's normThemes drops ms; app.js applySynced puts this device's back, nothing lost
    const mine = T.normThemes([{ id: "mstwo" + i, name: "n", c: th.c, scroll: th.scroll, fx: th.fx, ms }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0];
    ok(!("ms" in theirs), "fxmore drops ms");
    ok(same(T.normThemes([{ ...theirs, ms: mine.ms }])[0], mine), "fxmore's sync + this device's ms = the same theme", { mine, theirs });
    // and fxmore's stored prefs read the same here (ms null)
    const here = T.normThemes(JSON.parse(JSON.stringify([theirs])))[0];
    ok(here.ms === null && same(T.themeFx(here), T.themeFx(mine)), "fxmore prefs read the same", here);
    // the page looks the same as there for a theme without ms (fx classes and properties)
    if (od && od.fx) { const t = T.derive(od.c, null, od.scroll); ok(same(look(NEW, nd.fx, t), look(OLD2, od.fx, t)), "fxmore effects look the same", od.fx); }
  }
}

// drawing hints: fx-bg1 (gradient already mixed with a plain veil), fx-detail (something sharp behind glass), --fx-sky-n
for (let i = 0; i < 3000; i++) {
  const fx = T.normFx(randFx(true)), t = T.derive(randColors(), null, randScroll());
  const e = NEW.el(); T.setFx(e, fx, t, true);
  const c = e._cls, v = (k) => e._props.get(k);
  const grad = !!(fx.bg && fx.use.app), back = grad || fx.sky !== "none";
  ok(c.has("fx-bgl") === back, "backdrop as before", fx);
  if (c.has("fx-bg1")) {
    const m = /^linear-gradient\((rgba\([\d,.]+\)), \1\)$/.exec(v("--fx-veil") || "");
    ok(grad && c.has("fx-bgg") && !!m, "one layer only with a gradient and a plain veil", { fx, veil: v("--fx-veil") });
    if (m) {
      const a = +m[1].split(",")[3].slice(0, -1);
      ok(v("--fx-bgv") === T.fxGradCss(fx.bg, fx.bg.stops.map((x) => T.mix(x, t.bg, a))), "one layer: the gradient mixed with the veil", fx);
    }
  } else ok(!v("--fx-bgv") && !(grad && /^linear-gradient\((rgba\([\d,.]+\)), \1\)$/.test(v("--fx-veil") || "")), "two layers only with more than a plain veil", fx);
  const sharp = fx.sky !== "none" || !!(grad && fx.bg.pos && fx.bg.pos.some((x, j) => j > 0 && x - fx.bg.pos[j - 1] < 2));
  ok(c.has("fx-detail") === (back && sharp), "fx-detail: a pattern or a sharp edge behind", fx);
  if (c.has("fx-sky-dr")) ok(/^[1-9]\d*$/.test(v("--fx-sky-n") || ""), "pattern steps: a whole number", fx);
  else ok(!v("--fx-sky-n"), "no pattern steps without a moving pattern", fx);
  // and setFx takes them off again
  T.setFx(e, null, t, true);
  ok(!HINTS.cls.some((x) => c.has(x)) && !HINTS.props.some((x) => e._props.has(x)), "hints removed with the effects");
}

// 7. the channel list's options (18 Nov, cardfx): fx.cards, sideClear, sideCard, cardsL (the cards slide left; only
// with cards, kept in keep.cardsL while they are off); stored as fx3, share code v2 bits 8 / 16 / 32 / 64 of the third byte. Against main 78c5cb7 (the theme.js before them): codes without them byte-identical,
// codes with them refused there, its stored prefs read the same, and a theme saved back there gets this device's fx3.
const OLD3_REF = "78c5cb7";
let OLD3 = null;
try { OLD3 = load(execFileSync("git", ["show", OLD3_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the channel list compatibility checks: git can't show ${OLD3_REF}:theme.js)`); }
const SIDE = T.FX_SIDE;
ok(same(SIDE, ["cards", "sideClear", "sideCard", "cardsL"]), "the channel list's options");
ok(T.normFx({ cardsL: true }) === null && !("cardsL" in T.normFx({ hover: true, cardsL: true })) && T.normFx({ cards: true, cardsL: true }).cardsL === true, "the cards' direction only with the cards");
{
  // the direction while the cards are off: kept, and back with them
  const st = T.normThemes([{ id: "cardsdir", name: "d", c: randColors(), fx: { hover: true, cardsL: true }, keep: { cardsL: true } }])[0];
  ok(T.themeKeep(st) && T.themeKeep(st).cardsL === true && !("cardsL" in T.themeFx(st)), "direction kept while the cards are off", st);
  const on = T.normThemes([{ id: "cardsdir", name: "d", c: st.c, fx: { hover: true, cards: true, cardsL: true }, keep: { cardsL: true } }])[0];
  ok(T.themeFx(on).cardsL === true && !(T.themeKeep(on) || {}).cardsL && same(on.fx3, { cards: true, cardsL: true }), "direction with the cards on: in fx3, not kept", on);
  const e = NEW.el(); T.setFx(e, T.themeFx(on), T.derive(st.c, null, null), true);
  ok(e._cls.has("fx-cards") && e._cls.has("fx-cards-l"), "fx-cards-l on the page", [...e._cls]);
}
const withSide = (fx, p = 0.4) => { const o = { ...fx }; for (const k of SIDE) if (bool(p)) o[k] = true; return o; };
const sideOnly = (fx) => { const o = {}; if (fx) for (const k of SIDE) if (fx[k]) o[k] = true; return Object.keys(o).length ? o : null; };
const dropSide = (fx) => { if (!fx) return null; const o = { ...fx }; for (const k of SIDE) delete o[k]; return T.normFx(o); };
const bytesOf = (code) => Uint8Array.from(atob(code.slice(11).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length - 11 + 3) % 4)), (c) => c.charCodeAt(0));
// only there when on: a theme without them is exactly what it was
ok(!("cards" in T.normFx({ hover: true, cards: false, sideClear: 0, sideCard: "yes" })), "off options are left out");
ok(same(T.normFx({ cards: true }), { ...T.normFx({ hover: true }), hover: false, cards: true }), "an option alone is an effect");
for (let i = 0; i < 5000; i++) {
  const base = bool(0.15) ? {} : randFx(true);
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: withSide(base) };
  const want = T.normFx(th.fx);
  if (!want) continue;
  ok(same(T.normFx(want), want), "normFx idempotent (side)", th.fx);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.fx, shown(want)), "round trip (side)", { fx: th.fx, code });
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical (side)", code);
  ok(code.length <= 11 + 324, "code too long (side)", code.length);
  const b = bytesOf(code), on = sideOnly(want);
  if (on) ok((b[1] & 96) === 96 && !T.isV1(want), "an option needs the longer layout (flag 64)", { want, code });
  // the code without them: what it would be without them, but for the three bits
  const plain = dropSide(want);
  if (plain && !T.isV1(plain)) {
    const pb = bytesOf(T.encode({ ...th, fx: plain }));
    const sideBits = SIDE.reduce((f, k, j) => (want[k] ? f | (8 << j) : f), 0);
    ok(pb.length === b.length && pb.every((x, j) => (j === 2 + (4 + [1, 2, 4, 8].filter((bit) => b[1] & bit).length) * 3 + (b[1] & 16 ? 1 : 0) + 2 ? (x | sideBits) === x + sideBits && (x | sideBits) === b[j] : x === b[j])),
      "the options are three bits, nothing else changes", { want, code });
  }
  // stored: fx and fx2 exactly as without them, fx3 the options; back to the same effects; idempotent; JSON
  const st = T.normThemes([{ id: "side" + i, name: "s", c: th.c, scroll: th.scroll, fx: th.fx }])[0];
  const st0 = T.normThemes([{ id: "side" + i, name: "s", c: th.c, scroll: th.scroll, fx: plain }])[0];
  ok(same(st.fx, st0.fx) && same(st.fx2, st0.fx2), "fx and fx2 as without the options", { st, st0 });
  ok(same(st.fx3, on), "fx3 is the options", st);
  ok("fx3" in st && "fx3" in st0, "fx3 always written");
  ok(same(T.themeFx(st), want), "stored theme keeps its options", { want, st });
  ok(same(T.normThemes(JSON.parse(JSON.stringify([st])))[0], st), "normThemes idempotent (side)", st);
  // the page: classes only for what is on; channel names 4.5:1 (or the text colour itself when nothing reaches it)
  const t = T.derive(th.c, null, th.scroll), e = NEW.el(); T.setFx(e, want, t, true);
  ok(e._cls.has("fx-cards") === !!want.cards && e._cls.has("fx-cards-l") === !!want.cardsL && e._cls.has("fx-clear") === !!want.sideClear && e._cls.has("fx-scard") === !!want.sideCard, "classes for the options", want);
  ok(!want.cardsL || want.cards, "a direction only with the cards", want);
  const muted = e._props.get("--fx-side-muted");
  ok(!!muted === !!on, "pushed channel names only with an option", want);
  if (on) {
    const row = T.checks(t, want).find(([l]) => l === "Channel names in the channel list");
    ok(row && (row[1] >= 4.5 || muted === t.text), "channel names readable", { want, row, muted, text: t.text });
  }
  T.setFx(e, null, t, true);
  ok(![...e._cls].some((c) => c.startsWith("fx")) && e._props.size === 0, "options removed with the effects");
}
// a theme with only the options, and kept values next to them
{
  const st = T.normThemes([{ id: "sideonly", name: "s", c: randColors(), fx: { cards: true, sideCard: true }, keep: { bg: randGrad(5, false) } }])[0];
  ok(st.fx === null && same(st.fx3, { cards: true, sideCard: true }) && same(T.themeFx(st), T.normFx({ cards: true, sideCard: true })), "options alone stored", st);
  ok(T.themeKeep(st) && T.themeKeep(st).bg, "kept values next to options alone", st);
  // effects turned off (everything kept): no fx3, the options come back with the rest
  const off = T.normThemes([{ id: "sideoff", name: "s", c: randColors(), fx: null, keep: { fx: { hover: true, cards: true } } }])[0];
  ok(off.fx3 === null && T.themeFx(off) === null && T.themeKeep(off).fx.cards === true, "effects off keep the options", off);
}
// junk with the new bits never throws, never decodes to something normFx would change
for (let i = 0; i < 10000; i++) {
  const good = T.encode({ name: "j", c: randColors(), fx: withSide(randFx(true), 0.6) }).slice(11).split("");
  for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split(""));
  let d;
  try { d = T.decode("hive-theme:" + good.join("")); } catch (e) { ok(false, "decode threw (side)", good.join("")); continue; }
  if (d && d.fx) ok(same(T.normFx(d.fx), d.fx), "decoded fx is normalized (side)");
}
if (OLD3) {
  const O = OLD3.T;
  let refused = 0, sided = 0;
  for (let i = 0; i < 4000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.85) ? randFx(true) : null, ms: bool(0.3) ? randMs() : null };
    // without the options: the same code byte for byte, and its codes import the same and look the same
    const oc = O.encode(th);
    ok(oc === T.encode(th), "code without the options identical to 78c5cb7's", { th, oc });
    const od = O.decode(oc), nd = T.decode(oc);
    ok(nd && (od === null ? oc.length > 11 + 324 : same(nd.fx, od.fx) && same(nd.ms, od.ms)), "78c5cb7 code imports the same (and the longest, which it refused, here)", oc);
    ok(oc.length <= 11 + 470, "code within the limit", oc.length);
    if (od && od.fx) {
      const t = T.derive(od.c, null, od.scroll);
      ok(same(look(NEW, nd.fx, t), look(OLD3, od.fx, t)) && same(T.checks(t, nd.fx, nd.ms), O.checks(t, od.fx, od.ms)), "78c5cb7 effects look the same", od.fx);
    }
    // its stored prefs read the same here, with no options
    const theirs0 = O.normThemes([{ id: "oldt" + i, name: "o", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
    const here0 = T.normThemes(JSON.parse(JSON.stringify([theirs0])))[0];
    ok(same(T.themeFx(here0), O.themeFx(theirs0)) && here0.fx3 === null && same(here0.fx, theirs0.fx) && same(here0.fx2, theirs0.fx2), "78c5cb7 prefs read the same", theirs0);
    // with the options: refused there, and a theme saved back there keeps them through this device's fx3
    const fx = T.normFx(withSide(th.fx || {}, 0.5));
    if (!sideOnly(fx)) continue;
    sided++;
    const code = T.encode({ ...th, fx });
    if (O.decode(code) === null) refused++;
    const mine = T.normThemes([{ id: "nside" + i, name: "n", c: th.c, scroll: th.scroll, fx, ms: th.ms }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0];
    ok(!("fx3" in theirs) && same(theirs.fx, mine.fx) && same(theirs.fx2, mine.fx2), "78c5cb7 keeps fx and fx2, drops fx3", { mine, theirs });
    ok(same(T.themeFx(theirs), dropSide(fx)), "78c5cb7's copy here: everything but the options", theirs);
    // app.js applySynced: a synced theme without fx3 gets this device's
    ok(same(T.themeFx({ ...theirs, fx3: mine.fx3 }), fx), "older Hive's sync keeps the options", { fx, theirs });
    ok(same(T.normThemes([{ ...theirs, fx3: mine.fx3 }])[0], mine), "older Hive's sync + this device's fx3 = the same theme", { mine, theirs });
    // effects turned off there (where it saw some): off here too
    const seen = O.themeFx(theirs);
    if (seen) {
      const offd = O.normThemes([{ id: theirs.id, name: theirs.name, c: theirs.c, scroll: theirs.scroll, fx: null, keep: { fx: seen }, ms: theirs.ms }])[0]; // (as its editor saves)
      ok(T.themeFx({ ...offd, fx3: mine.fx3 }) === null, "older Hive turned effects off: off here too", offd);
    }
  }
  ok(sided > 1000 && refused === sided, `78c5cb7 refuses codes with the options (${refused} of ${sided})`);
}

// 8. the channel list's fine-tuning (18 Nov, cardplus): fx.cl (theme.js CL: tilt, glass blur / opacity / tint / corners /
// margin / rim, slide distance / speed, knock, chips, card corners / room / spacing / tint, see-through amount).
// Only values that aren't the default; kept while their switch is off; stored as fx4; share code bit 128 of the v2
// layout's third byte with only the values that show. Against main 9d9bc8a (the theme.js before it): codes without it
// byte-identical, codes with it refused there, its prefs read the same, a theme saved back there gets this device's fx4.
const OLD4_REF = "9d9bc8a";
let OLD4 = null;
try { OLD4 = load(execFileSync("git", ["show", OLD4_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the fine-tuning compatibility checks: git can't show ${OLD4_REF}:theme.js)`); }
const CL = T.CL;
ok(CL.length === 18 && CL.every(([k, lo, hi, d]) => typeof k === "string" && lo >= 0 && hi <= 255 && (d === null || (d >= lo && d <= hi))), "the fine-tuning table fits a byte per value");
ok(T.normCl({ tilt: 100, slide: 8, clear: 100, noChip: 0 }) === null, "defaults are left out");
ok(same(T.normCl({ tilt: 250, slide: -3, gBlur: 0, cTint: "x", junk: 4 }), { tilt: 200, gBlur: 0, slide: 0 }), "values clamped, junk dropped");
ok(T.normFx({ cl: { tilt: 50 } }) === null, "fine-tuning alone is no effect");
ok(same(T.normFx({ hover: true, cl: { tilt: 50, slide: 8 } }).cl, { tilt: 50 }), "kept while its switch is off (only non-defaults)");
ok(!("cl" in T.normFx({ hover: true, cl: { tilt: 100 } })), "no cl when everything is the default");
ok(same(T.clShown(T.normFx({ sideCard: true, sideClear: true, cl: { gFill: 30, clear: 40 } })), { clear: 40 }), "glass opacity hidden while see-through decides it");
ok(same(T.clShown(T.normFx({ cards: true, cl: { noChip: 1, chipN: 200, chipS: 60, knock: 0 } })), { knock: 0, noChip: 1 }), "chip number and size hidden without chips");
ok(T.clShown(T.normFx({ hover: true, cl: { tilt: 50 } })) === null, "nothing shows without its switch");
function randCl() {
  const o = {};
  for (const [k, lo, hi, d] of CL) if (bool(0.35)) o[k] = k === "noChip" ? ri(0, 1) : bool(0.15) ? d : ri(lo, hi);
  return o;
}
const clOnly = (fx) => (fx && fx.cl ? fx.cl : null);
// what a share code carries: shown(), and only the fine-tuning that shows
const shownCl = (fx) => { if (!fx) return fx; const o = { ...shown(fx) }; const c = T.clShown(fx); if (c) o.cl = c; else delete o.cl; return o; };
const noCl = (fx) => { if (!fx) return fx; const o = { ...fx }; delete o.cl; return T.normFx(o); };
// a page with no fine-tuning, or only defaults, is exactly what it was
for (const k of ["cards", "sideClear", "sideCard"]) {
  const t = T.presetTokens("dark"), a = NEW.el(), b = NEW.el();
  T.setFx(a, T.normFx({ [k]: true, cards: true }), t, true);
  T.setFx(b, T.normFx({ [k]: true, cards: true, cl: Object.fromEntries(CL.map(([n, , , d]) => [n, d])) }), t, true);
  ok(same([...a._cls].sort(), [...b._cls].sort()) && same([...a._props].sort(), [...b._props].sort()), "defaults change nothing on the page " + k);
}
let withCl = 0;
for (let i = 0; i < 5000; i++) {
  const base = bool(0.15) ? {} : randFx(true);
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: { ...withSide(base, 0.55), cl: randCl() }, ms: bool(0.3) ? randMs() : null };
  const want = T.normFx(th.fx);
  if (!want) continue;
  ok(same(T.normFx(want), want), "normFx idempotent (cl)", th.fx);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.fx, shownCl(want)), "round trip (cl)", { fx: th.fx, code });
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical (cl)", code);
  ok(code.length <= 11 + 495, "code too long (cl)", code.length);
  const b = bytesOf(code), sc = T.clShown(want);
  if (sc) withCl++;
  // bit 128 of the third effects byte only with fine-tuning that shows; without it the code is the one without cl
  const third = 2 + (4 + [1, 2, 4, 8].filter((bit) => b[1] & bit).length) * 3 + (b[1] & 16 ? 1 : 0) + 2;
  if (b[1] & 32 && b[1] & 64) ok(!!(b[third] & 128) === !!sc, "bit 128 only when fine-tuning shows", { want, code });
  else ok(!sc, "fine-tuning needs the longer layout", { want, code });
  const plainCode = T.encode({ ...th, fx: noCl(want) });
  if (!sc) ok(plainCode === code, "fine-tuning that doesn't show leaves the code as it was", { want, code });
  else ok(code.length > plainCode.length && code.length - plainCode.length <= 26, "the fine-tuning only adds a few bytes", { code, plainCode });
  // stored: fx, fx2, fx3 exactly as without it; fx4 all of it (also what doesn't show); back to the same; idempotent; JSON
  const st = T.normThemes([{ id: "clth" + i, name: "c", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
  const st0 = T.normThemes([{ id: "clth" + i, name: "c", c: th.c, scroll: th.scroll, fx: noCl(want), ms: th.ms }])[0];
  ok(same(st.fx, st0.fx) && same(st.fx2, st0.fx2) && same(st.fx3, st0.fx3), "fx, fx2, fx3 as without the fine-tuning", { st, st0 });
  ok("fx4" in st && same(st.fx4, clOnly(want)), "fx4 is the fine-tuning", st);
  ok(same(T.themeFx(st), want), "stored theme keeps its fine-tuning", { want, st });
  ok(same(T.normThemes(JSON.parse(JSON.stringify([st])))[0], st), "normThemes idempotent (cl)", st);
  // the page: properties only for what isn't the default; channel names 4.5:1 (or the text colour itself)
  const t = T.derive(th.c, null, th.scroll), e = NEW.el(); T.setFx(e, want, t, true);
  const e0 = NEW.el(); T.setFx(e0, noCl(want), t, true);
  if (!sc) ok(same([...e._cls].sort(), [...e0._cls].sort()) && same([...e._props].sort(), [...e0._props].sort()), "fine-tuning that doesn't show changes nothing on the page", want);
  const all = { ...T.CL_DEF, ...want.cl };
  if (want.sideCard) ok(e._cls.has("fx-scard-nb") === ((all.gBlur == null ? want.glass || 12 : all.gBlur) === 0), "no blur class only with blur 0", want);
  if (want.cards && all.slide !== 8) ok(e._props.get("--fx-slide") === all.slide + "px" && parseInt(e._props.get("--fx-card-m")) >= all.slide - 2, "room for a longer slide", want);
  if (want.sideCard && all.tilt !== 100) ok(e._props.get("--fx-tilt-k") === String(all.tilt / 100), "tilt intensity on the page", want);
  if (sideOnly(want)) {
    const muted = e._props.get("--fx-side-muted"), row = T.checks(t, want).find(([l]) => l === "Channel names in the channel list");
    ok(row && (row[1] >= 4.5 || muted === t.text), "channel names readable (cl)", { want, row, muted });
    if (want.cards) {
      // the cards' wash keeps text 4.5:1 on the open channel's card too, whatever the tint strength
      const a = +/,\s*([\d.]+)\)$/.exec(e._props.get("--fx-card-a"))[1];
      ok(a <= 0.2 * 2.2 + 1e-9, "the wash stays a wash", a);
    }
  }
  T.setFx(e, null, t, true);
  ok(![...e._cls].some((c) => c.startsWith("fx")) && e._props.size === 0, "fine-tuning removed with the effects");
}
ok(withCl > 1500, `enough themes with fine-tuning that shows (${withCl})`);
// effects turned off: the fine-tuning is kept in fx4 (not in fx2), and comes back with them
{
  const kept = { hover: true, cards: true, sideCard: true, cl: { tilt: 40, slide: 14 } };
  const off = T.normThemes([{ id: "cloff", name: "o", c: randColors(), fx: null, keep: { fx: kept } }])[0];
  ok(off.fx === null && off.fx3 === null && same(off.fx4, { tilt: 40, slide: 14 }) && !JSON.stringify(off.fx2).includes("tilt"), "effects off: fine-tuning in fx4, not in fx2", off);
  ok(same(T.themeKeep(off).fx, T.normFx(kept)), "and back with the kept effects", T.themeKeep(off));
  ok(same(T.normThemes(JSON.parse(JSON.stringify([off])))[0], off), "idempotent with effects off");
}
// the longest code: three 10-colour gradients with positions, own glow and pattern colours, a full message style, all the
// fine-tuning that can show at once, a 60-byte name: within the limit, and it decodes
{
  const g10 = () => ({ stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90, type: "linear", anim: "drift", speed: 4, vis: 40 });
  const clMax = Object.fromEntries(CL.filter(([k]) => k !== "noChip" && k !== "gFill").map(([k, lo, hi, d]) => [k, d === hi ? lo : hi]));
  const fx = { glow: { c: hex(), s: 50, names: true }, bg: g10(), ac: g10(), mt: g10(), use: { app: true }, sky: "bees", pat: { c: hex(), size: 150 }, ta: "shine", tai: 5,
    cards: true, sideClear: true, sideCard: true, cardsL: true, cl: clMax };
  const fill = () => ({ k: "grad", g: { stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90 } });
  const ms = { bub: { on: true, mine: fill(), other: fill(), line: true, lineC: hex() }, txt: { font: "serif", size: 120, mineC: hex(), otherC: hex(), link: hex() } };
  const code = T.encode({ name: "🐝".repeat(15), c: { ...randColors(), on: hex(), box: hex(), boxLine: hex(), sb: hex() }, scroll: { size: "normal" }, fx, ms });
  ok(code.length <= 11 + 495 && T.decode(code) && same(T.decode(code).fx.cl, T.clShown(T.normFx(fx))), "the longest code fits and decodes", code.length);
}
// junk with the fine-tuning never throws, never decodes to something normFx would change
for (let i = 0; i < 10000; i++) {
  const good = T.encode({ name: "j", c: randColors(), fx: { ...withSide(randFx(true), 0.7), cl: randCl() } }).slice(11).split("");
  for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split(""));
  let d;
  try { d = T.decode("hive-theme:" + good.join("")); } catch (e) { ok(false, "decode threw (cl)", good.join("")); continue; }
  if (d && d.fx) ok(same(T.normFx(d.fx), d.fx) && same(T.clShown(d.fx), d.fx.cl || null), "decoded fx is normalized (cl)");
}
// Glasswing: every effect at once
{
  const fx = T.presetFx("fxwing"), ms = T.presetMs("fxwing"), t = T.presetTokens("fxwing");
  ok(T.PRESET_ORDER.includes("fxwing") && fx && ms && T.msOn(ms), "Glasswing is a built-in effect theme with bubbles");
  ok(fx.bg && fx.ac && fx.mt && fx.glow.s > 0 && fx.sky !== "none" && fx.ta !== "none" && fx.cards && fx.sideClear && fx.sideCard && fx.cl && fx.pop && fx.popMsg,
    "Glasswing uses every effect", fx);
  ok(!fx.use.panels && !fx.use.rail && !ms.bub.blur, "glass only on the channel list (not on panels, rail or bubbles)", fx);
  const bad = T.checks(t, fx, ms).filter(([, r, min]) => r < min);
  ok(bad.length === 0, "Glasswing passes every readability check", bad);
  const e = NEW.el(); T.setFx(e, fx, t, true);
  ok(e._cls.has("fx-scard") && e._cls.has("fx-cards") && e._cls.has("fx-clear") && e._cls.has("fx-detail"), "Glasswing's glass card blurs (something sharp behind it)", [...e._cls]);
}
if (OLD4) {
  const O = OLD4.T;
  let refused = 0, tuned = 0;
  for (let i = 0; i < 4000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.85) ? withSide(randFx(true), 0.4) : null, ms: bool(0.3) ? randMs() : null };
    // without the fine-tuning: the same code byte for byte, its codes import the same and look the same
    const oc = O.encode(th);
    ok(oc === T.encode(th), "code without fine-tuning identical to 9d9bc8a's", { th, oc });
    const od = O.decode(oc), nd = T.decode(oc);
    ok(nd && (od === null ? oc.length > 11 + 470 : same(nd.fx, od.fx) && same(nd.ms, od.ms)), "9d9bc8a code imports the same", oc);
    if (od && od.fx) {
      const t = T.derive(od.c, null, od.scroll);
      ok(same(look(NEW, nd.fx, t), look(OLD4, od.fx, t)) && same(T.checks(t, nd.fx, nd.ms), O.checks(t, od.fx, od.ms)), "9d9bc8a effects look the same", od.fx);
    }
    // its stored prefs read the same here, with no fine-tuning
    const theirs0 = O.normThemes([{ id: "old4t" + i, name: "o", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
    const here0 = T.normThemes(JSON.parse(JSON.stringify([theirs0])))[0];
    ok(same(T.themeFx(here0), O.themeFx(theirs0)) && here0.fx4 === null && same(here0.fx, theirs0.fx) && same(here0.fx2, theirs0.fx2) && same(here0.fx3, theirs0.fx3), "9d9bc8a prefs read the same", theirs0);
    // with fine-tuning: refused there when it shows; a theme saved back there keeps it through this device's fx4
    const fx = T.normFx({ ...withSide(th.fx || {}, 0.6), cl: randCl() });
    if (!fx || !fx.cl) continue;
    const code = T.encode({ ...th, fx });
    if (T.clShown(fx)) { tuned++; if (O.decode(code) === null) refused++; }
    else ok(O.decode(code) !== null || code.length > 11 + 470, "fine-tuning that doesn't show: 9d9bc8a still imports the code", code);
    const mine = T.normThemes([{ id: "ncl" + i, name: "n", c: th.c, scroll: th.scroll, fx, ms: th.ms }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0];
    ok(!("fx4" in theirs) && same(theirs.fx, mine.fx) && same(theirs.fx2, mine.fx2) && same(theirs.fx3, mine.fx3), "9d9bc8a keeps fx, fx2 and fx3, drops fx4", { mine, theirs });
    ok(same(T.themeFx(theirs), noCl(fx)), "9d9bc8a's copy here: everything but the fine-tuning", theirs);
    // app.js applySynced: a synced theme without fx4 gets this device's
    ok(same(T.normThemes([{ ...theirs, fx4: mine.fx4 }])[0], mine), "older Hive's sync + this device's fx4 = the same theme", { mine, theirs });
    // effects turned off there: off here too, and the fine-tuning still comes back with them
    const seen = O.themeFx(theirs);
    if (seen) {
      const offd = O.normThemes([{ id: theirs.id, name: theirs.name, c: theirs.c, scroll: theirs.scroll, fx: null, keep: { fx: seen }, ms: theirs.ms }])[0];
      const back = T.normThemes([{ ...offd, fx4: mine.fx4 }])[0];
      ok(T.themeFx(back) === null && same(back.fx4, mine.fx4) && same((T.themeKeep(back).fx || {}).cl, mine.fx4), "older Hive turned effects off: off here, fine-tuning kept", { offd, back });
    }
  }
  ok(tuned > 1000 && refused === tuned, `9d9bc8a refuses codes with fine-tuning that shows (${refused} of ${tuned})`);
}

// 9. the member list (18 Nov, memberfx): fx.memCards, memClear, memCard (only there when on) and their fine-tuning fx.ml
// (theme.js ML: CL's values plus right, the cards slide right; by default left). Stored as fx5 (also while the effects
// are off); share code: bit 23 of the fine-tuning's flags, then the switches and the member list's fine-tuning. Against
// main d130d8f (the theme.js with the channel list's fine-tuning, before this): codes without it byte-identical, codes
// with it refused there, its prefs read the same, a theme saved back there gets this device's fx5.
const OLD5_REF = "d130d8f";
let OLD5 = null;
try { OLD5 = load(execFileSync("git", ["show", OLD5_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the member list compatibility checks: git can't show ${OLD5_REF}:theme.js)`); }
const ML = T.ML, MEM = T.FX_MEM;
ok(ML.length === 19 && ML[18][0] === "right" && ML.every(([, lo, hi, d, sw]) => hi <= 255 && MEM.includes(sw) && (d === null || (d >= lo && d <= hi))), "the member table");
ok(same(MEM, ["memCards", "memClear", "memCard"]), "the member list's switches");
ok(same(T.normFx({ memCards: true }), { ...T.normFx({ hover: true }), hover: false, memCards: true }), "a member switch alone is an effect");
ok(T.normFx({ ml: { tilt: 0 } }) === null && !("memCards" in T.normFx({ hover: true, memCards: false, memClear: 1 })), "off switches and fine-tuning alone are no effect");
ok(same(T.clShown(T.normFx({ memCards: true, ml: { right: 1, tilt: 40 } }), ML, "ml"), { right: 1 }), "only what shows (member list)");
function randMl() {
  const o = {};
  for (const [k, lo, hi, d] of ML) if (bool(0.35)) o[k] = hi === 1 ? ri(0, 1) : bool(0.15) ? d : ri(lo, hi);
  return o;
}
const withMem = (fx, p = 0.45) => { const o = { ...fx }; for (const k of MEM) if (bool(p)) o[k] = true; o.ml = randMl(); return o; };
const memOnly = (fx) => { if (!fx) return null; const o = {}; for (const k of MEM) if (fx[k]) o[k] = true; if (fx.ml) o.ml = fx.ml; return Object.keys(o).length ? o : null; };
const noMem = (fx) => { if (!fx) return fx; const o = { ...fx }; for (const k of MEM) delete o[k]; delete o.ml; return T.normFx(o); };
const mlS = (fx) => T.clShown(fx, ML, "ml");
const shownAll = (fx) => { if (!fx) return fx; const o = shownCl(fx); const m = mlS(fx); if (m) o.ml = m; else delete o.ml; return o; };
{
  // a page with the member list's defaults is the page without them; the classes and the direction
  const t = T.presetTokens("dark"), a = NEW.el(), b = NEW.el();
  T.setFx(a, T.normFx({ memCards: true, memClear: true, memCard: true }), t, true);
  T.setFx(b, T.normFx({ memCards: true, memClear: true, memCard: true, ml: Object.fromEntries(ML.map(([n, , , d]) => [n, d])) }), t, true);
  ok(same([...a._cls].sort(), [...b._cls].sort()) && same([...a._props].sort(), [...b._props].sort()), "member defaults change nothing on the page");
  ok(a._cls.has("fxm-cards") && a._cls.has("fxm-clear") && a._cls.has("fxm-scard") && !a._cls.has("fxm-cards-r") && !a._cls.has("fx-cards"), "member classes, apart from the channel list's", [...a._cls]);
  const r = NEW.el(); T.setFx(r, T.normFx({ memCards: true, ml: { right: 1 } }), t, true);
  ok(r._cls.has("fxm-cards-r"), "member cards slide right when asked");
  // the channel list's look is untouched by the member list's
  const c0 = NEW.el(), c1 = NEW.el(), f0 = T.normFx({ cards: true, sideCard: true, cl: { tilt: 40 } });
  T.setFx(c0, f0, t, true); T.setFx(c1, T.normFx({ ...f0, memCards: true, memCard: true, ml: { tilt: 0, slide: 20 } }), t, true);
  ok([...c0._props].every(([k, v]) => c1._props.get(k) === v) && [...c0._cls].every((k) => c1._cls.has(k)), "the channel list's properties stay as they were");
}
let withM = 0;
for (let i = 0; i < 5000; i++) {
  const base = bool(0.15) ? {} : randFx(true);
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: withMem({ ...withSide(base, 0.4), cl: randCl() }), ms: bool(0.3) ? randMs() : null };
  const want = T.normFx(th.fx);
  if (!want) continue;
  const mem = MEM.some((k) => want[k]);
  if (mem) withM++;
  ok(same(T.normFx(want), want), "normFx idempotent (mem)", th.fx);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.fx, shownAll(want)), "round trip (mem)", { fx: th.fx, code });
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical (mem)", code);
  ok(code.length <= 11 + 522, "code too long (mem)", code.length);
  const plainCode = T.encode({ ...th, fx: noMem(want) });
  if (!mem) ok(plainCode === code, "member fine-tuning without a member switch leaves the code as it was", { want, code });
  else ok(code.length > plainCode.length && code.length - plainCode.length <= 30, "the member list only adds a few bytes", { code, plainCode });
  // stored: fx, fx2, fx3, fx4 as without it; fx5 its switches and all its fine-tuning; back to the same; idempotent; JSON
  const st = T.normThemes([{ id: "memt" + i, name: "m", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
  const st0 = T.normThemes([{ id: "memt" + i, name: "m", c: th.c, scroll: th.scroll, fx: noMem(want), ms: th.ms }])[0];
  // (only when something else is left: a theme whose only effects are the member list stores no fx … fx4 at all)
  if (noMem(want)) ok(same(st.fx, st0.fx) && same(st.fx2, st0.fx2) && same(st.fx3, st0.fx3) && same(st.fx4, st0.fx4), "fx … fx4 as without the member list", { st, st0 });
  ok("fx5" in st && same(st.fx5, memOnly(want)), "fx5 is the member list's", st);
  ok(same(T.themeFx(st), want), "stored theme keeps the member list's", { want, st });
  ok(same(T.normThemes(JSON.parse(JSON.stringify([st])))[0], st), "normThemes idempotent (mem)", st);
  // the page: member classes only for what is on; muted text 4.5:1 (or the text colour itself); removed with the effects
  const t = T.derive(th.c, null, th.scroll), e = NEW.el(); T.setFx(e, want, t, true);
  const all = { ...T.ML_DEF, ...want.ml };
  ok(e._cls.has("fxm-cards") === !!want.memCards && e._cls.has("fxm-clear") === !!want.memClear && e._cls.has("fxm-scard") === !!want.memCard &&
    e._cls.has("fxm-cards-r") === !!(want.memCards && all.right), "member classes", want);
  const muted = e._props.get("--fxm-side-muted");
  ok(!!muted === mem, "member muted text only with a member switch", want);
  if (mem) {
    const row = T.checks(t, want).find(([l]) => l === "Muted text in the member list");
    ok(row && (row[1] >= 4.5 || muted === t.text), "member list muted text readable", { want, row, muted });
  }
  if (!mem) { const e0 = NEW.el(); T.setFx(e0, noMem(want), t, true); ok(same([...e._cls].sort(), [...e0._cls].sort()) && same([...e._props].sort(), [...e0._props].sort()), "member fine-tuning alone changes nothing on the page", want); }
  T.setFx(e, null, t, true);
  ok(![...e._cls].some((c) => c.startsWith("fx")) && e._props.size === 0, "member list removed with the effects");
}
ok(withM > 2000, `enough themes with a member switch (${withM})`);
// effects turned off: the member list's in fx5 (not in fx2), back with the kept effects
{
  const kept = { hover: true, memCards: true, memCard: true, ml: { tilt: 0, right: 1 } };
  const off = T.normThemes([{ id: "memoff", name: "o", c: randColors(), fx: null, keep: { fx: kept } }])[0];
  ok(off.fx === null && same(off.fx5, { memCards: true, memCard: true, ml: { tilt: 0, right: 1 } }) && !JSON.stringify(off.fx2).includes("mem"), "effects off: the member list's in fx5, not fx2", off);
  ok(same(T.themeKeep(off).fx, T.normFx(kept)), "and back with the kept effects", T.themeKeep(off));
  ok(same(T.normThemes(JSON.parse(JSON.stringify([off])))[0], off), "idempotent with effects off (mem)");
}
// the longest code: everything from section 8's longest, plus every member value that can show: within 522, and it decodes
{
  const g10 = () => ({ stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90, type: "linear", anim: "drift", speed: 4, vis: 40 });
  const mx = (T0) => Object.fromEntries(T0.filter(([k, , hi]) => hi !== 1 && k !== "gFill").map(([k, lo, hi, d]) => [k, d === hi ? lo : hi]));
  const fx = { glow: { c: hex(), s: 50, names: true }, bg: g10(), ac: g10(), mt: g10(), use: { app: true }, sky: "bees", pat: { c: hex(), size: 150 }, ta: "shine", tai: 5,
    cards: true, sideClear: true, sideCard: true, cardsL: true, cl: mx(CL), memCards: true, memClear: true, memCard: true, ml: { ...mx(ML), right: 1 } };
  const fill = () => ({ k: "grad", g: { stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90 } });
  const ms = { bub: { on: true, mine: fill(), other: fill(), line: true, lineC: hex() }, txt: { font: "serif", size: 120, mineC: hex(), otherC: hex(), link: hex() } };
  const code = T.encode({ name: "🐝".repeat(15), c: { ...randColors(), on: hex(), box: hex(), boxLine: hex(), sb: hex() }, scroll: { size: "normal" }, fx, ms });
  const d = T.decode(code);
  ok(code.length <= 11 + 522 && d && same(d.fx.ml, mlS(T.normFx(fx))) && Object.keys(d.fx.ml).length === 17, "the longest code with the member list fits and decodes", code.length);
}
// junk with the member list never throws, never decodes to something normFx would change
for (let i = 0; i < 10000; i++) {
  const good = T.encode({ name: "j", c: randColors(), fx: withMem({ ...withSide(randFx(true), 0.5), cl: randCl() }, 0.7) }).slice(11).split("");
  for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split(""));
  let d;
  try { d = T.decode("hive-theme:" + good.join("")); } catch (e) { ok(false, "decode threw (mem)", good.join("")); continue; }
  if (d && d.fx) ok(same(T.normFx(d.fx), d.fx) && same(mlS(d.fx), d.fx.ml || null), "decoded fx is normalized (mem)");
}
// Glasswing: both side panels, only the channel list leans
{
  const fx = T.presetFx("fxwing"), t = T.presetTokens("fxwing");
  ok(fx.memCards && fx.memClear && fx.memCard && fx.ml.tilt === 0, "Glasswing: member list on, still (tilt 0)", fx);
  const e = NEW.el(); T.setFx(e, fx, t, true);
  ok(e._props.get("--fxm-tilt-k") === "0" && e._cls.has("fxm-scard") && e._props.get("--fx-tilt-k") === "0.6", "Glasswing's member glass doesn't lean, its channel glass does", [...e._props]);
  ok(T.checks(t, fx, T.presetMs("fxwing")).filter(([, r, min]) => r < min).length === 0, "Glasswing still passes every check");
}
if (OLD5) {
  const O = OLD5.T;
  let refused = 0, memd = 0;
  for (let i = 0; i < 4000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.85) ? { ...withSide(randFx(true), 0.4), cl: randCl() } : null, ms: bool(0.3) ? randMs() : null };
    // without the member list: the same code byte for byte, its codes import the same and look the same
    const oc = O.encode(th);
    ok(oc === T.encode(th), "code without the member list identical to d130d8f's", { th, oc });
    const od = O.decode(oc), nd = T.decode(oc);
    ok(od && nd && same(nd.fx, od.fx) && same(nd.ms, od.ms), "d130d8f code imports the same", oc);
    if (od && od.fx) {
      const t = T.derive(od.c, null, od.scroll);
      ok(same(look(NEW, nd.fx, t), look(OLD5, od.fx, t)) && same(T.checks(t, nd.fx, nd.ms), O.checks(t, od.fx, od.ms)), "d130d8f effects look the same", od.fx);
    }
    const theirs0 = O.normThemes([{ id: "old5t" + i, name: "o", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
    const here0 = T.normThemes(JSON.parse(JSON.stringify([theirs0])))[0];
    ok(same(T.themeFx(here0), O.themeFx(theirs0)) && here0.fx5 === null && ["fx", "fx2", "fx3", "fx4"].every((k) => same(here0[k], theirs0[k])), "d130d8f prefs read the same", theirs0);
    // with the member list: refused there; a theme saved back there keeps it through this device's fx5
    const fx = T.normFx(withMem(th.fx || {}, 0.6));
    if (!fx || !MEM.some((k) => fx[k])) continue;
    memd++;
    const code = T.encode({ ...th, fx });
    if (O.decode(code) === null) refused++;
    const mine = T.normThemes([{ id: "nmem" + i, name: "n", c: th.c, scroll: th.scroll, fx, ms: th.ms }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0];
    ok(!("fx5" in theirs) && ["fx", "fx2", "fx3", "fx4"].every((k) => same(theirs[k], mine[k])), "d130d8f keeps fx … fx4, drops fx5", { mine, theirs });
    ok(same(T.themeFx(theirs), noMem(fx)), "d130d8f's copy here: everything but the member list", theirs);
    ok(same(T.normThemes([{ ...theirs, fx5: mine.fx5 }])[0], mine), "older Hive's sync + this device's fx5 = the same theme", { mine, theirs });
    const seen = O.themeFx(theirs);
    if (seen) {
      const offd = O.normThemes([{ id: theirs.id, name: theirs.name, c: theirs.c, scroll: theirs.scroll, fx: null, keep: { fx: seen }, ms: theirs.ms }])[0];
      const back = T.normThemes([{ ...offd, fx4: mine.fx4, fx5: mine.fx5 }])[0];
      ok(T.themeFx(back) === null && same(back.fx5, mine.fx5), "older Hive turned effects off: off here, member list kept", { offd, back });
    }
  }
  ok(memd > 1000 && refused === memd, `d130d8f refuses codes with the member list (${refused} of ${memd})`);
}

// the card themes (litecards)
{
  const CARD = T.PRESET_ORDER.filter((k) => k.startsWith("card"));
  ok(CARD.length >= 4 && CARD.filter((k) => !T.presetTokens(k).dark).length >= 2, "at least four card themes, two of them light", CARD);
  const names = new Set(T.PRESET_ORDER.filter((k) => k !== "system").map((k) => T.PRESETS[k].name));
  ok(names.size === T.PRESET_ORDER.length - 1, "every built-in theme has its own name");
  const cssBits = ["fx-bgl", "fx-see", "fx-glass", "fx-rail", "fx-ac", "fx-txt", "fx-box", "fx-shimmer", "fx-pulse", "fx-hover", "fx-mt", "fx-pop", "fx-popmsg", "fx-clear", "fxm-clear", "fx-detail"];
  for (const k of CARD) {
    const t = T.presetTokens(k), fx = T.presetFx(k), ms = T.presetMs(k);
    ok(fx && fx.cards && fx.memCards && fx.sideCard && fx.memCard && T.fxCardsOnly(fx), "card theme: the two lists as cards on floating panels " + k, fx);
    const bad = T.checks(t, fx, ms).filter(([, r, min]) => r < min);
    ok(bad.length === 0, "card theme passes every readability check " + k, bad);
    for (const move of [true, false]) {
      const e = NEW.el(); T.setFx(e, fx, t, move);
      ok(e._cls.has("fx-cards") && e._cls.has("fxm-cards") && e._cls.has("fx-move") === move, "card theme: cards with and without motion " + k, [...e._cls]);
      // the floating panels: solid (the sidebar's own colour, opaque), no blur at all, and they lean (the member list less)
      const side = `rgba(${[1, 3, 5].map((i) => parseInt(t.side.slice(i, i + 2), 16)).join(",")},1)`;
      for (const p of ["fx", "fxm"]) ok(e._cls.has(p + "-scard") && e._cls.has(p + "-scard-nb") && e._props.get(`--${p}-scard-bg`) === side && e._props.get(`--${p}-scard-blur`) === "0px",
        "card theme: a solid floating panel without blur " + k + " " + p, [...e._props]);
      ok(+e._props.get("--fx-tilt-k") > 0 && +e._props.get("--fxm-tilt-k") > 0 && +e._props.get("--fxm-tilt-k") <= +e._props.get("--fx-tilt-k"), "card theme: both panels lean, the member list no more " + k);
      ok(!cssBits.some((c) => e._cls.has(c)) && ![...e._cls].some((c) => c.startsWith("fx-glow") || c.startsWith("fx-sky") || c.startsWith("fx-bg") || c.startsWith("fx-ta")), "card theme: no other effect " + k, [...e._cls]);
      for (const p of ["--fx-", "--fxm-"]) ok(e._props.get(p + "knock") === "0" && e._props.get(p + "chip-n") === "0" && parseFloat(e._props.get(p + "slide")) <= 4, "card theme: no knock, no chips, a small slide " + k + p, [...e._props]);
      // muted text (offline members, channel names) also on a hovered or open card
      for (const p of ["fx", "fxm"]) for (const w of ["card", "card-h", "card-a"]) {
        const a = +/,\s*([\d.]+)\)$/.exec(e._props.get(`--${p}-${w}`))[1];
        ok(T.contrast(e._props.get(`--${p}-side-muted`), T.mix(t.side, t.accent, a)) >= 4.5 && T.contrast(t.text, T.mix(t.side, t.accent, a)) >= 4.5, `card theme: text on the ${w} ${k} ${p}`);
      }
    }
  }
  for (const k of T.PRESET_ORDER) if (k !== "system" && !CARD.includes(k)) ok(!T.fxCardsOnly(T.presetFx(k)), "no cards badge on " + k);
}

// 11. message cards (20 Nov, msgcards): ms.card, stored as the theme's mc (apart from ms), share code bit 4 of the message
// style's parts byte. Against main 149f9fb (the version before them): codes without cards byte-identical (also with card
// options kept while off), codes with cards refused there, its stored prefs read the same, a theme saved back there gets
// this device's mc back, and its message style looks the same here when there are no cards.
const OLD6_REF = "149f9fb";
let OLD6 = null;
try { OLD6 = load(execFileSync("git", ["show", OLD6_REF + ":theme.js"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
catch { console.log(`(skipping the message card compatibility checks: git can't show ${OLD6_REF}:theme.js)`); }
const randCard = () => ({ on: bool(0.7), run: bool(0.7), c: bool(0.3) ? hex() : "", op: ri(20, 110), mineT: ri(-5, 50), blur: ri(0, 30), rad: ri(0, 30), pad: ri(2, 24),
  gap: ri(0, 20), rim: bool(0.7), shade: bool(0.3), lift: bool(0.3) });
const randMsC = () => { const m = randMs(); m.card = randCard(); if (bool(0.3)) m.keep = { ...(m.keep || {}), cardC: hex() }; return m; };
const noCard = (m) => { if (!m) return m; const { card, ...rest } = m; return T.normMs(rest); };
const look6 = (H, ms, t, fx, pers) => { const s = H.msStyle(ms, t, fx, pers, null); return { cls: s.cls, v: s.v }; };
{
  ok(T.normMsCard({}) === null && T.normMsCard({ on: false }) === null && T.normMs({ card: { on: false } }) === null, "default cards are nothing");
  ok(same(T.normMs({ card: { on: true } }).card, { ...T.MS_CARD, on: true }), "cards on with the defaults");
  ok(same(T.normMs({ card: { blur: 4 } }).card, { ...T.MS_CARD, blur: 4 }), "card options kept while off");
  const c = T.normMsCard({ on: true, op: 5, mineT: 99, blur: 99, rad: -3, pad: 1, gap: 99, c: "red", run: 0, rim: 0, shade: 1, lift: "yes" });
  ok(c.op === 30 && c.mineT === 40 && c.blur === 24 && c.rad === 0 && c.pad === 4 && c.gap === 16 && c.c === "" && c.run === true && c.rim === true && !c.shade && !c.lift, "card values clamped", c);
  for (const k of T.PRESET_ORDER) if (k !== "system") { const m = T.presetMs(k); ok(!(m && m.card && m.card.on), "no built-in theme has message cards (Ivo decides) " + k); }
}
let cardsOn = 0;
for (let i = 0; i < 5000; i++) {
  const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.5) ? randFx(true) : null, ms: randMsC() };
  const want = T.normMs(th.ms);
  ok(same(T.normMs(want), want), "normMs idempotent (cards)", th.ms);
  const code = T.encode(th), d = T.decode(code);
  ok(d && same(d.ms, T.msShown(want)), "ms round trip (cards)", { ms: th.ms, code });
  ok(code.length <= 11 + 535, "code with cards too long", code.length);
  if (d) ok(T.encode({ ...d }) === code, "re-encode identical (cards)", code);
  const on = !!(want && want.card && want.card.on);
  if (on) cardsOn++;
  ok(!!(d && d.ms && d.ms.card) === on, "cards in the code only while on", { want, code });
  // stored: ms without the cards (what an older Hive keeps), the cards apart in mc; the whole style comes back
  const st = T.normThemes([{ id: "mcone" + i, name: "m", c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }])[0];
  ok("mc" in st && "ms" in st && same(st.mc, (want && want.card) || null) && same(st.ms, noCard(want)) && !(st.ms && st.ms.card), "stored apart as mc", { want, st });
  ok(same(T.normMs(T.themeMs(st)), want), "stored theme gives its whole style back", { want, st });
  ok(same(T.normThemes(JSON.parse(JSON.stringify([st])))[0], st), "normThemes idempotent with mc");
  ok(same(T.resolve("c:" + st.id, [st]).ms, want), "resolve joins mc", st);
  ok(T.encode(st) === T.encode({ ...th, name: "m", ms: want }), "a stored theme encodes with its cards");
  // the page: readable text and muted text on every card colour (4.5:1, or the best black or white can do)
  if (on) {
    const t = T.derive(th.c, null, th.scroll), fx = T.normFx(th.fx);
    const s = T.msStyle(want, t, fx, null, null);
    ok(s.cls.includes("mc") && !s.cls.includes("mb"), "cards replace bubbles", s.cls);
    ok(s.cls.includes("mc-lift") === (want.card.lift && !want.card.run), "lift only with one card per message", s.cls);
    for (const side of ["m", "o"]) {
      const eff = s.effs[side];
      const best = Math.max(Math.min(...eff.map((e) => T.contrast("#ffffff", e))), Math.min(...eff.map((e) => T.contrast("#111111", e))));
      for (const p of ["--ms-tx-", "--ms-mu-", "--ms-ln-"]) {
        const low = Math.min(...eff.map((e) => T.contrast(s.v[p + side], e)));
        ok(low >= Math.min(4.5, best) - 0.01, "card text readable " + p, { side, low, best, card: want.card });
      }
      // the fill floor: a text colour that reads on the card's own colour keeps its colour over everything behind it
      const own = side === "m" ? want.txt.mineC : want.txt.otherC, wantTx = own || t.text, solid = s.v["--mc-solid-" + side];
      if (T.contrast(wantTx, solid) >= 4.5) ok(s.v["--ms-tx-" + side] === wantTx, "fill floor keeps the text colour", { side, wantTx, tx: s.v["--ms-tx-" + side] });
    }
    const chk = T.checks(t, fx, want).filter(([l]) => /message cards/.test(l));
    ok(chk.length === 3 && !T.checks(t, fx, want).some(([l]) => /bubbles/.test(l)), "the readability list has the card rows (and no bubble rows)", chk);
  }
}
ok(cardsOn > 2000, `enough random themes with cards (${cardsOn})`);
// your own override: Never, Always, and how cards and bubbles combine
{
  const t = T.presetTokens("dark");
  const both = T.normMs({ bub: { on: true }, card: { on: true } }), bub = T.normMs({ bub: { on: true } }), card = T.normMs({ card: { on: true } });
  const cls = (m, p) => T.msStyle(m, t, null, p, null).cls;
  ok(cls(both, {}).includes("mc") && !cls(both, {}).includes("mb"), "the theme's cards win over its bubbles");
  ok(!cls(card, { card: "off" }).includes("mc") && cls(both, { card: "off" }).includes("mb"), "cards Never: none (the theme's bubbles come back)");
  ok(cls(null, { card: "on" }).includes("mc") && cls(bub, { card: "on" }).includes("mc") && !cls(bub, { card: "on" }).includes("mb"), "cards Always: cards on every theme");
  ok(cls(card, { bub: "on" }).includes("mb") && !cls(card, { bub: "on" }).includes("mc"), "bubbles Always beats the theme's cards");
  ok(cls(card, { bub: "on", card: "on" }).includes("mc"), "cards Always beats bubbles Always");
  ok(cls(card, { txt: "off" }).includes("mc"), "ignoring the theme's text keeps the cards");
  // the blur: only with a blur and a see-through fill; a plain dark theme's fill is see-through at 72 %
  ok(cls(card, {}).includes("mc-blur") && !cls(T.normMs({ card: { on: true, blur: 0 } }), {}).includes("mc-blur") && !cls(T.normMs({ card: { on: true, op: 100 } }), {}).includes("mc-blur"), "mc-blur only when it can show");
  ok(cls(card, {}).includes("mc-run") && cls(card, {}).includes("mc-rim") && !cls(card, {}).includes("mc-shade"), "default cards: one per group, with a rim");
}
// junk and corrupted codes with cards never throw
for (let i = 0; i < 10000; i++) {
  const m = randMsC(); m.card.on = true;
  const good = T.encode({ name: "j", c: randColors(), fx: bool() ? randFx(true) : null, ms: m }).slice(11).split("");
  for (let j = 0; j < ri(1, 4); j++) good[ri(0, good.length - 1)] = pick(B64.split(""));
  let d;
  try { d = T.decode("hive-theme:" + good.join("")); } catch (e) { ok(false, "decode threw (cards)", good.join("")); continue; }
  if (d && d.ms) ok(same(T.normMs(d.ms), d.ms), "decoded ms is normalized (cards)");
}
// the longest code: section 9's longest plus cards with their own colour: within 535, and it decodes
{
  const g10 = () => ({ stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90, type: "linear", anim: "drift", speed: 4, vis: 40 });
  const mx = (T0) => Object.fromEntries(T0.filter(([k, , hi]) => hi !== 1 && k !== "gFill").map(([k, lo, hi, d]) => [k, d === hi ? lo : hi]));
  const fx = { glow: { c: hex(), s: 50, names: true }, bg: g10(), ac: g10(), mt: g10(), use: { app: true }, sky: "bees", pat: { c: hex(), size: 150 }, ta: "shine", tai: 5,
    cards: true, sideClear: true, sideCard: true, cardsL: true, cl: mx(CL), memCards: true, memClear: true, memCard: true, ml: { ...mx(ML), right: 1 } };
  const fill = () => ({ k: "grad", g: { stops: Array.from({ length: 10 }, hex), pos: [0, 5, 10, 20, 30, 45, 60, 75, 90, 100], deg: 90 } });
  const ms = { bub: { on: true, mine: fill(), other: fill(), line: true, lineC: hex() }, txt: { font: "serif", size: 120, mineC: hex(), otherC: hex(), link: hex() },
    card: { on: true, run: false, c: hex(), op: 50, mineT: 30, blur: 20, rad: 20, pad: 16, gap: 12, rim: true, shade: true, lift: true } };
  const code = T.encode({ name: "🐝".repeat(15), c: { ...randColors(), on: hex(), box: hex(), boxLine: hex(), sb: hex() }, scroll: { size: "normal" }, fx, ms });
  const d = T.decode(code);
  ok(code.length <= 11 + 535 && d && same(d.ms.card, T.normMs(ms).card), "the longest code with cards fits and decodes", code.length);
  ok(code.length > 11 + 522, "the longest code needs the new limit (the test is the longest)", code.length);
}
// against main 149f9fb (before the message cards)
if (OLD6) {
  const O = OLD6.T;
  let refused = 0, withCards = 0;
  for (let i = 0; i < 3000; i++) {
    const th = { name: pick(names), c: randColors(), scroll: randScroll(), fx: bool(0.6) ? randFx(true) : null, ms: bool(0.7) ? randMs() : null };
    // codes without cards: byte for byte what 149f9fb gives, also with card options kept while off
    const oc = O.encode(th);
    ok(oc === T.encode(th), "code without cards identical to 149f9fb's", { th, oc });
    const off = randCard(); off.on = false;
    ok(oc === T.encode({ ...th, ms: { ...(th.ms || {}), card: off } }), "kept card options don't change the code", off);
    // its codes import the same here
    const od = O.decode(oc), nd = T.decode(oc);
    ok(od && nd && same(nd.ms, od.ms) && same(nd.fx, od.fx), "149f9fb code imports the same", oc);
    // the page without cards looks the same as there (classes and properties), with any personal choice
    const t = T.derive(th.c, null, th.scroll), fx = T.normFx(th.fx), ms = T.normMs(th.ms);
    const pers = { bub: pick(T.MS_PERS), bubR: pick(T.MS_PERS), txt: pick(["theme", "off"]) };
    ok(same(look6(NEW.T, ms, t, fx, { ...pers, card: "theme" }), look6(OLD6.T, ms, t, fx, pers)), "message style without cards looks the same", { ms, pers });
    ok(same(look6(NEW.T, ms, t, fx, { ...pers, card: "off" }), look6(OLD6.T, ms, t, fx, pers)), "cards Never: looks as before", { ms, pers });
    // a code with cards: refused there, never half-imported
    const m = randMsC(); m.card.on = true;
    const nc = T.encode({ ...th, ms: m });
    withCards++;
    if (O.decode(nc) === null) refused++;
    // stored: 149f9fb's normThemes keeps ms as it is and drops mc; app.js applySynced puts this device's mc back
    const mine = T.normThemes([{ id: "mcold" + i, name: "n", c: th.c, scroll: th.scroll, fx: th.fx, ms: m }])[0];
    const theirs = O.normThemes(JSON.parse(JSON.stringify([mine])))[0];
    ok(!("mc" in theirs) && same(theirs.ms, O.normMs(mine.ms)), "149f9fb drops mc and keeps ms", { mine, theirs });
    ok(same(T.normThemes([{ ...theirs, mc: mine.mc }])[0], { ...mine, ms: T.normThemes([{ ...theirs }])[0].ms }), "149f9fb's sync + this device's mc = the same theme", { mine, theirs });
    ok(same(T.normThemes([{ ...theirs, mc: mine.mc }])[0].mc, mine.mc), "the cards come back");
    // 149f9fb's stored prefs read the same here (mc null)
    const here = T.normThemes(JSON.parse(JSON.stringify([theirs])))[0];
    ok(here.mc === null && same(T.normMs(T.themeMs(here)), O.normMs(theirs.ms)), "149f9fb prefs read the same", here);
  }
  ok(refused === withCards, `149f9fb refuses codes with cards (${refused} of ${withCards})`);
}

console.log(`${checks - fails} / ${checks} checks passed`);
process.exit(fails ? 1 : 0);

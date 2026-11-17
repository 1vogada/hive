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

console.log(`${checks - fails} / ${checks} checks passed`);
process.exit(fails ? 1 : 0);

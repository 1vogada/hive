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
// the classes and custom properties setFx puts on an element
function look(H, fx, t, move = true) { const e = H.el(); H.T.setFx(e, fx, t, move); return { cls: [...e._cls].sort(), v: Object.fromEntries([...e._props].sort()) }; }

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

console.log(`${checks - fails} / ${checks} checks passed`);
process.exit(fails ? 1 : 0);

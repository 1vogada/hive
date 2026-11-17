// Hive themes: colour presets, custom themes and backgrounds ("walls").
// Loaded in <head> without defer (the CSP allows no inline script), so the chosen theme is on the
// page before its first paint. app.js uses the same functions (window.HiveTheme) for Appearance.
// A theme only ever sets style.css's colour tokens; every value it writes is a colour this file
// built itself from #rrggbb input, never a string that came from storage, sync or a share code.
// Effect themes ("effects" below) add glow, gradients and slow animations the same way: classes
// from a fixed list and custom properties built here from validated colours and numbers.
(() => {
"use strict";
const cfg = window.CHAT_CONFIG || {};
const qs = new URLSearchParams(location.search);
// the same per-tab keys as app.js (DEMO_USER / userKey), so ?demo=alice reads alice's theme
const DEMO = !cfg.supabaseUrl || !cfg.supabaseAnonKey || qs.has("demo");
const DEMO_USER = DEMO ? (qs.get("demo") || "").toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 20) : "";
const userKey = (k) => (DEMO_USER ? "hive-as-" + DEMO_USER + ":" + k : k);
// and a guest tab's keys are in sessionStorage (app.js GUEST_PRE / GUEST)
const GUEST_PRE = "hive-guest" + (DEMO_USER ? "-as-" + DEMO_USER : "") + ":";
const GUEST = (() => { try { return sessionStorage.getItem(GUEST_PRE + "on") === "1"; } catch { return false; } })();
const readKey = (k) => { try { return GUEST ? sessionStorage.getItem(GUEST_PRE + k) : localStorage.getItem(userKey(k)); } catch { return null; } };
const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);

// ---------- colour maths (sRGB, WCAG 2 contrast) ----------
const isHex = (s) => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); }; // t: share of b
const rgba = (h, a) => `rgba(${rgb(h).join(",")},${a})`;
function lum(h) {
  const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
// c, moved toward `to` just far enough to reach `min` against every colour in `on`
function ensure(c, on, min, to) {
  for (let t = 0; t <= 1.001; t += 0.05) { const m = mix(c, to, t); if (on.every((o) => contrast(m, o) >= min)) return m; }
  return to;
}
const ink = (bg) => (contrast("#ffffff", bg) >= contrast("#111111", bg) ? "#ffffff" : "#111111");

// ---------- tokens ----------
// key in a token set → the custom property in style.css
const VARS = {
  bg: "--bg", rail: "--rail", side: "--side", panel: "--panel", hover: "--hover", active: "--active",
  text: "--text", muted: "--muted", line: "--line", accent: "--accent", onAccent: "--on-accent",
  accentSoft: "--accent-soft", link: "--link", ok: "--ok", onOk: "--on-ok", warn: "--warn", bad: "--bad",
  onBad: "--on-bad", badge: "--badge", code: "--code", shadow: "--menu-shadow",
  // the message box (composer): its own background, border (idle / while typing) and text
  box: "--box", boxLine: "--box-line", boxFocus: "--box-focus", boxText: "--box-text", boxMuted: "--box-muted",
  greentext: "--greentext", // 4chan-style ">" lines (chat box settings in app.js)
  // scrollbars (style.css "scrollbars"): thumb, thumb while hovered / dragged, track, thickness, corner
  // radius, and Firefox's scrollbar-width keyword ("thin" | "auto")
  scrollThumb: "--scroll-thumb", scrollHover: "--scroll-thumb-hover", scrollTrack: "--scroll-track",
  scrollSize: "--scroll-size", scrollRadius: "--scroll-radius", scrollFx: "--scroll-fx",
};
// A theme's scrollbar options (its thumb colour is c.sb, with the other colours): size "thin" |
// "normal", shape "round" | "square", show "always" | "scrolling" (the thumb shows only while that
// area scrolls, is hovered or has the focus)
const SCROLL_DEFAULT = { size: "thin", shape: "round", show: "always" };
function normScroll(o) {
  o = o && typeof o === "object" ? o : {};
  return { size: o.size === "normal" ? "normal" : "thin", shape: o.shape === "square" ? "square" : "round", show: o.show === "scrolling" ? "scrolling" : "always" };
}
// A full token set from a few base colours: bg, panel, text, accent and (optional) on = text on
// the accent. Everything else is worked out so text stays readable: muted text, links and the
// good/bad colours are pushed toward the text colour until they reach 4.5:1.
function derive(b, over, scroll) {
  const dark = lum(b.bg) < lum(b.text);
  const t = { dark, bg: b.bg, panel: b.panel, text: b.text, accent: b.accent };
  t.rail = dark ? mix(b.bg, "#000000", 0.35) : mix(b.bg, b.text, 0.065);
  t.side = dark ? mix(b.bg, b.panel, 0.4) : mix(b.bg, b.text, 0.03);
  const grounds = [b.bg, b.panel, t.side];
  t.muted = ensure(mix(b.text, b.bg, 0.42), grounds, 4.5, b.text);
  t.line = mix(b.bg, b.text, dark ? 0.1 : 0.13);
  t.hover = rgba(b.text, dark ? 0.045 : 0.05);
  t.active = rgba(b.text, 0.09);
  t.onAccent = isHex(b.on) ? b.on : ink(b.accent);
  t.accentSoft = rgba(b.accent, dark ? 0.16 : 0.14);
  t.link = ensure(b.accent, [b.bg, b.panel], 4.5, b.text);
  t.ok = ensure(dark ? "#3fb871" : "#2f9e5b", [b.bg], 4.5, b.text);
  t.warn = ensure(dark ? "#e3a92b" : "#a8701c", [b.bg], 4.5, b.text);
  t.bad = ensure(dark ? "#e5605e" : "#d14b4b", [b.bg], 4.5, b.text);
  t.greentext = ensure(dark ? "#789922" : "#577510", [b.bg, b.panel], 4.5, b.text); // 4chan's green, darker on light grounds
  t.onOk = ink(t.ok);
  t.onBad = contrast("#ffffff", t.bad) >= 3 ? "#ffffff" : "#111111"; // badges stay white on red where they can
  t.badge = t.bad;
  t.code = rgba(b.text, dark ? 0.08 : 0.06);
  t.shadow = dark ? "0 8px 24px rgba(0,0,0,.5)" : "0 8px 24px rgba(0,0,0,.18)";
  Object.assign(t, over || {});
  // The message box: b.box / b.boxLine are optional ("" = like the panels / the accent). Its text
  // and placeholder are pushed toward black or white until they stay readable on the box colour.
  t.box = isHex(b.box) ? b.box : t.panel;
  t.boxFocus = isHex(b.boxLine) ? b.boxLine : t.accent;
  t.boxLine = isHex(b.boxLine) ? mix(b.boxLine, t.box, 0.45) : t.line;
  t.boxText = isHex(b.box) ? ensure(t.text, [t.box], 4.5, ink(t.box)) : t.text;
  t.boxMuted = isHex(b.box) ? ensure(t.muted, [t.box], 4.5, ink(t.box)) : t.muted;
  // Scrollbars: b.sb is optional ("" = worked out). The worked-out thumb sits between the background
  // and the text, at least 2:1 against the background; hovered or dragged it moves further toward the
  // text (3:1). A preset's `over` may set its own (style.css's light and dark, high contrast).
  if (isHex(b.sb)) { t.scrollThumb = b.sb; t.scrollHover = mix(b.sb, t.text, 0.35); }
  else {
    if (!t.scrollThumb) t.scrollThumb = ensure(mix(t.bg, t.text, 0.3), [t.bg], 2, t.text);
    if (!t.scrollHover) t.scrollHover = ensure(mix(t.bg, t.text, 0.5), [t.bg], 3, t.text);
  }
  if (!t.scrollTrack) t.scrollTrack = "transparent";
  const s = normScroll(scroll);
  t.scroll = s;
  t.scrollSize = s.size === "normal" ? "14px" : "10px";
  t.scrollFx = s.size === "normal" ? "auto" : "thin";
  t.scrollRadius = s.shape === "square" ? "2px" : "99px";
  return t;
}

// css: true for the ones style.css itself defines (system, light, dark); their token sets here
// are copies of style.css, for the contrast checks and previews
const PRESETS = {
  light: { name: "Light", css: true, b: { bg: "#f6f4ef", panel: "#ffffff", text: "#1c1a16", accent: "#b7791f", on: "#ffffff" },
    over: { rail: "#e9e5db", side: "#efece5", muted: "#6f6a60", line: "#ddd8cc", hover: "rgba(0,0,0,.05)", active: "rgba(0,0,0,.09)",
      accentSoft: "rgba(183,121,31,.14)", link: "#b7791f", ok: "#2f9e5b", warn: "#b7791f", bad: "#d14b4b", badge: "#d14b4b", onBad: "#ffffff", onOk: "#ffffff", code: "rgba(0,0,0,.06)" } },
  dark: { name: "Dark", css: true, b: { bg: "#17150f", panel: "#24221b", text: "#ece8de", accent: "#e3a92b", on: "#1a1408" },
    over: { rail: "#0f0e0a", side: "#1d1b15", muted: "#9d968a", line: "#2f2c24", hover: "rgba(255,255,255,.04)", active: "rgba(255,255,255,.09)",
      accentSoft: "rgba(227,169,43,.14)", link: "#e3a92b", ok: "#2f9e5b", warn: "#e3a92b", bad: "#d14b4b", badge: "#d14b4b", onBad: "#ffffff", onOk: "#ffffff", code: "rgba(255,255,255,.07)" } },
  midnight: { name: "Midnight", desc: "True black for OLED screens", b: { bg: "#000000", panel: "#121316", text: "#e6e7ea", accent: "#8ab4ff" },
    over: { rail: "#000000", side: "#08090b", line: "#202227" } },
  paper: { name: "Paper", desc: "Warm sepia, easy on the eyes", b: { bg: "#f3ead7", panel: "#fbf6ea", text: "#3a2e20", accent: "#9a5b1e", on: "#fffaf0" },
    over: { rail: "#e6d9bd", side: "#ede3cc", line: "#dccdab" } },
  contrast: { name: "High contrast", desc: "Pure white on black, strong lines", b: { bg: "#000000", panel: "#0a0a0a", text: "#ffffff", accent: "#ffd60a", on: "#000000" },
    over: { rail: "#000000", side: "#000000", muted: "#d4d4d4", line: "#8f8f8f", hover: "rgba(255,255,255,.12)", active: "rgba(255,255,255,.2)",
      accentSoft: "rgba(255,214,10,.22)", link: "#ffd60a", ok: "#4ade80", onOk: "#000000", warn: "#ffd60a", bad: "#ff6b6b", badge: "#ff6b6b", onBad: "#000000", code: "rgba(255,255,255,.14)",
      // scrollbars that stay clearly visible: a light grey thumb (11:1), white while held, a visible track
      scrollThumb: "#bdbdbd", scrollHover: "#ffffff", scrollTrack: "rgba(255,255,255,.14)" },
    scroll: { size: "normal" } },
  ocean: { name: "Deep sea", desc: "Navy with a bright blue", b: { bg: "#0d1b2a", panel: "#15273b", text: "#e2ecf6", accent: "#4cb1ff" },
    over: { rail: "#08121d" } },
  forest: { name: "Forest", desc: "Dark pine and moss green", b: { bg: "#111a14", panel: "#1a271e", text: "#e1eadc", accent: "#7cc47f" },
    over: { rail: "#0a110c" } },
  grape: { name: "Grape", desc: "Deep purple and lilac", b: { bg: "#1a1324", panel: "#251b34", text: "#ece3f7", accent: "#b58cff" },
    over: { rail: "#110c18" } },
  blossom: { name: "Blossom", desc: "Light, with a rose accent", b: { bg: "#fbf0f2", panel: "#ffffff", text: "#2b1a20", accent: "#c23d6a", on: "#ffffff" },
    over: { rail: "#f1dfe3", side: "#f6e8eb", line: "#ecd3d9" } },
  // effect themes (fx: see "effects" below). Hive's own designs.
  fxneon: { name: "Neon Hive", desc: "Magenta and cyan glow on deep indigo, flowing gradients", b: { bg: "#100a22", panel: "#1b1335", text: "#f4ecff", accent: "#ff4fd8", on: "#1a0620" },
    over: { rail: "#0a0617" },
    fx: { glow: { c: "#ff4fd8", s: 55, names: true, chans: true, heads: true },
      bg: { stops: ["#ff2fb4", "#6a2cff", "#00d9ff"], deg: 160, type: "linear", anim: "drift", speed: 4, vis: 34 },
      ac: { stops: ["#ff4fd8", "#a66bff", "#2fe6ff"], deg: 90, type: "linear", anim: "drift", speed: 5 },
      use: { app: true, panels: true, rail: true, accent: true, text: true, box: true }, glass: 10, sky: "stars", shimmer: true, hover: true, speed: 5 } },
  fxspace: { name: "Star Apiary", desc: "Deep space, a slow aurora and a field of stars", b: { bg: "#04060d", panel: "#0c1220", text: "#e2ebff", accent: "#5ef0c4", on: "#03140f" },
    over: { rail: "#020308" },
    fx: { glow: { c: "#7cf5d2", s: 30, heads: true, chans: true },
      bg: { stops: ["#0fd8a6", "#2a4cff", "#8a3cff", "#0fd8a6"], deg: 200, type: "conic", anim: "rotate", speed: 2, vis: 30 },
      ac: { stops: ["#5ef0c4", "#7aa8ff", "#c38bff"], deg: 90, type: "linear", anim: "drift", speed: 3 },
      use: { app: true, panels: true, accent: true, text: true }, glass: 14, sky: "stars", pulse: true, shimmer: true, speed: 3 } },
  fxhoney: { name: "Honey Glow", desc: "Warm amber glow over a honeycomb", b: { bg: "#1a1106", panel: "#271a09", text: "#fdf1d8", accent: "#f7b500", on: "#231500" },
    over: { rail: "#120b03" },
    fx: { glow: { c: "#ffb625", s: 45, names: true, chans: true, heads: true },
      bg: { stops: ["#ffb300", "#d9480f", "#ffd54a"], deg: 135, type: "radial", anim: "drift", speed: 3, vis: 26 },
      ac: { stops: ["#ffd54a", "#ff9f1c", "#ffcb3d"], deg: 90, type: "linear", anim: "drift", speed: 4 },
      use: { app: true, rail: true, accent: true, text: true, box: true }, sky: "comb", pulse: true, hover: true, speed: 4 } },
  fxpastel: { name: "Clover Haze", desc: "Light, with soft pink, lilac and mint", b: { bg: "#fdf6fb", panel: "#ffffff", text: "#2a2035", accent: "#a5408f", on: "#ffffff" },
    over: { rail: "#f3e6f1", side: "#f8eef6", line: "#ecdcea" },
    fx: { glow: { c: "#ff9ad5", s: 25, heads: true },
      bg: { stops: ["#ffc4e6", "#d6c8ff", "#bff3df", "#ffe7b8"], deg: 120, type: "conic", anim: "rotate", speed: 2, vis: 55 },
      ac: { stops: ["#c2409b", "#7d5bd6", "#2a8f74"], deg: 90, type: "linear", anim: "drift", speed: 3 },
      use: { app: true, panels: true, accent: true, text: true, box: true }, glass: 12, shimmer: true, hover: true, speed: 3 } },
  fxvolt: { name: "Electric Drone", desc: "High contrast: white on black, electric cyan and yellow", b: { bg: "#000000", panel: "#0b0b0d", text: "#ffffff", accent: "#00e5ff", on: "#000000" },
    over: { rail: "#000000", side: "#050506", muted: "#cfcfcf", line: "#5a5a5a" },
    fx: { glow: { c: "#00e5ff", s: 65, names: true, chans: true, heads: true },
      ac: { stops: ["#00e5ff", "#fff200", "#00e5ff"], deg: 90, type: "linear", anim: "drift", speed: 6 },
      use: { accent: true, text: true, box: true }, pulse: true, shimmer: true, hover: true, speed: 6 } },
};
const PRESET_ORDER = ["system", "light", "dark", "midnight", "paper", "contrast", "ocean", "forest", "grape", "blossom",
  "fxneon", "fxspace", "fxhoney", "fxpastel", "fxvolt"];
const presetTokens = (k) => { const p = PRESETS[k]; return p.t || (p.t = derive(p.b, p.over, p.scroll)); };

// ---------- custom themes ----------
// prefs.themes: [{id, name, c: {bg, panel, text, accent, on, box, boxLine, sb}, scroll, fx}]; the optional
// colours are "" = picked automatically; scroll: normScroll's options; fx: normFx's effects or null
// (always written, so a theme without the key was saved by an older Hive). An older Hive keeps only the
// colours it knows and drops scroll and fx (app.js applySynced puts this device's back).
// Theme ids in hive-theme: a preset key, "system", or "c:" + a custom theme's id.
const MAX_THEMES = 20;
// 30 characters (whole ones: an emoji isn't cut in half), trimmed again after the cut so that
// cleanName(cleanName(x)) === cleanName(x), which decode relies on
function cleanName(s) { return Array.from(String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/\s+/g, " ").trim()).slice(0, 30).join("").trim(); }
function normColors(c) {
  if (!c || typeof c !== "object") return null;
  const out = {};
  for (const k of ["bg", "panel", "text", "accent"]) { if (!isHex(c[k])) return null; out[k] = c[k].toLowerCase(); }
  for (const k of ["on", "box", "boxLine", "sb"]) out[k] = isHex(c[k]) ? c[k].toLowerCase() : ""; // optional
  return out;
}
function normThemes(l) {
  if (!Array.isArray(l)) return [];
  const seen = new Set(), out = [];
  for (const x of l) {
    if (!x || typeof x !== "object" || typeof x.id !== "string" || !/^[a-z0-9]{4,16}$/.test(x.id) || seen.has(x.id)) continue;
    const c = normColors(x.c);
    if (!c) continue;
    seen.add(x.id);
    out.push({ id: x.id, name: cleanName(x.name) || "My theme", c, scroll: normScroll(x.scroll), fx: normFx(x.fx) });
    if (out.length >= MAX_THEMES) break;
  }
  return out;
}
const customOf = (id, themes) => (typeof id === "string" && id.startsWith("c:") && Array.isArray(themes) ? themes.find((x) => x.id === id.slice(2)) : null) || null;
const known = (id, themes) => id === "system" || (own(PRESETS, id)) || !!customOf(id, themes);
const sysDark = () => { try { return matchMedia("(prefers-color-scheme: dark)").matches; } catch { return false; } };
// → {id, name, css, t (tokens), fx (effects or null)}; anything unknown is "system"
function resolve(id, themes) {
  const c = customOf(id, themes);
  if (c) return { id, name: c.name, css: false, t: derive(c.c, null, c.scroll), fx: normFx(c.fx) };
  if (id !== "system" && own(PRESETS, id)) return { id, name: PRESETS[id].name, css: !!PRESETS[id].css, t: presetTokens(id), fx: presetFx(id) };
  return { id: "system", name: "Match my system", css: true, t: presetTokens(sysDark() ? "dark" : "light"), fx: null };
}
const presetFx = (k) => { const p = PRESETS[k]; if (!("nfx" in p)) p.nfx = normFx(p.fx); return p.nfx; };
// a theme's effects (a copy), to start a custom one from it
const fxOf = (id, themes) => { const f = resolve(id, themes).fx; return f ? JSON.parse(JSON.stringify(f)) : null; };
// the base colours of any theme, to start a custom one from it
function baseOf(id, themes) {
  const c = customOf(id, themes);
  if (c) return { ...c.c };
  const r = resolve(id, themes);
  return { bg: r.t.bg, panel: r.t.panel, text: r.t.text, accent: r.t.accent, on: "", box: "", boxLine: "", sb: "" };
}
// and its scrollbar options
const scrollOf = (id, themes) => ({ ...resolve(id, themes).t.scroll });

// ---------- effects (fx) ----------
// A theme's optional effects: fx = {
//   glow: {c: "#rrggbb" | "" (= the accent), s: strength 0-100, names, text, chans, heads: which text glows},
//   bg: a gradient for the backdrop (or null), ac: a gradient for accents, gradient text and the message
//     box border (or null). A gradient: {stops: 2-5 colours, deg: 0-358 (even), type: linear | radial |
//     conic, anim: none | drift | rotate, speed: 1-10, vis: 5-100 (how much of a backdrop shows through)},
//   use: {app: bg behind the app, panels: see-through panels, rail: bg on the server rail, accent: ac on
//     buttons and highlights, text: ac as gradient text on names and headings, box: ac on the message box border},
//   glass: 0-24 px blur behind see-through panels, sky: none | stars | comb | pollen (a pattern over the
//     backdrop), shimmer (open channel), pulse (online dots), hover (glow on hover / focus), speed: 1-10 }.
// Readability: the backdrop gets a layer of the theme's background over it, at least as much as
// dimFloor needs for 4.5:1 text; gradient text stops are pushed toward the text colour until they are
// 4.5:1 on every ground; accent gradient stops until the text on the accent is 4.5:1. Glow is only ever
// added on top of text that is readable without it.
// Motion (html.fx-move) only with Effects "full", motion allowed (Appearance → Animations, or the system
// setting) and only transform / opacity / background-position animations on a few elements; never per
// message. Every period is 1.5 s or longer and nothing flashes.
const GRAD_TYPES = ["linear", "radial", "conic"], GRAD_ANIMS = ["none", "drift", "rotate"], SKIES = ["none", "stars", "comb", "pollen"];
const FX_PARTS = ["names", "text", "chans", "heads"], FX_USES = ["app", "panels", "rail", "accent", "text", "box"];
const FX_MODES = ["full", "calm", "off"];
const fxInt = (v, lo, hi, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
function normGrad(g) {
  if (!g || typeof g !== "object" || !Array.isArray(g.stops)) return null;
  const stops = g.stops.filter(isHex).slice(0, 5).map((s) => s.toLowerCase());
  if (stops.length < 2) return null;
  return {
    stops, deg: (Math.round(fxInt(g.deg, 0, 359, 135) / 2) * 2) % 360,
    type: GRAD_TYPES.includes(g.type) ? g.type : "linear", anim: GRAD_ANIMS.includes(g.anim) ? g.anim : "none",
    speed: fxInt(g.speed, 1, 10, 4), vis: fxInt(g.vis, 5, 100, 40),
  };
}
function normFx(o) {
  if (!o || typeof o !== "object") return null;
  const gl = o.glow && typeof o.glow === "object" ? o.glow : {}, u = o.use && typeof o.use === "object" ? o.use : {};
  const glow = { c: isHex(gl.c) ? gl.c.toLowerCase() : "", s: fxInt(gl.s, 0, 100, 0) };
  for (const p of FX_PARTS) glow[p] = gl[p] === true;
  const use = {};
  for (const k of FX_USES) use[k] = u[k] === true;
  const fx = { glow, bg: normGrad(o.bg), ac: normGrad(o.ac), use, glass: fxInt(o.glass, 0, 24, 0), sky: SKIES.includes(o.sky) ? o.sky : "none",
    shimmer: o.shimmer === true, pulse: o.pulse === true, hover: o.hover === true, speed: fxInt(o.speed, 1, 10, 5) };
  const glowOn = glow.s > 0 && FX_PARTS.some((p) => glow[p]);
  return glowOn || fx.bg || fx.ac || fx.sky !== "none" || fx.shimmer || fx.pulse || fx.hover ? fx : null;
}
// a gradient as CSS (the stops are #rrggbb from normGrad)
function fxGradCss(g, stops) {
  const s = (stops || g.stops).join(", ");
  if (g.type === "radial") return `radial-gradient(circle at 50% 50%, ${s})`;
  if (g.type === "conic") return `conic-gradient(from ${g.deg}deg at 50% 50%, ${s}, ${(stops || g.stops)[0]})`;
  return `linear-gradient(${g.deg}deg, ${s})`;
}
// the stops twice over, for a background twice as wide that flows by one width and loops without a seam
const fxFlow = (deg, s) => `linear-gradient(${deg}deg, ${[...s, ...s, s[0]].join(", ")})`;
// a speed (1-10) as a factor for the durations: 5 = 1, 1 = 2.5x slower, 10 = about 3x faster
const fxK = (speed) => 2 ** ((5 - speed) / 3);
// small seeded random numbers, so a sky is the same on every load
function fxRand(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }
function fxStars(n, seed, col, alpha, big = 1) {
  const r = fxRand(seed), out = [];
  for (let i = 0; i < n; i++) {
    const x = (r() * 100).toFixed(1), y = (r() * 100).toFixed(1), rad = ((0.6 + r() * 1.1) * big).toFixed(1), a = (alpha * (0.45 + r() * 0.55)).toFixed(2);
    out.push(`radial-gradient(circle at ${x}% ${y}%, ${rgba(col, a)} 0, ${rgba(col, a)} ${rad}px, transparent ${(+rad + 0.9).toFixed(1)}px)`);
  }
  return out.join(", ");
}
// a honeycomb of thin lines (pointy-top hexagons, side 20 px), drawn here as an SVG data: URL
function fxComb(col, a) {
  const w = 34.64, h = 60, s = 20, m = w / 2;
  const d = `M${m} 0V${s / 2}L${w} ${s}V${2 * s}L${m} ${2.5 * s}V${h}M${m} ${2.5 * s}L0 ${2 * s}V${s}L${m} ${s / 2}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}" fill="none" stroke="${col}" stroke-opacity="${a}" stroke-width="1.2"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 0 0 / ${w}px ${h}px`;
}
// the classes and custom properties of effects fx in tokens t. back: false leaves out the backdrop
// (a background picture of your own is showing instead)
const FX_CLASSES = ["fx", "fx-move", "fx-glow-names", "fx-glow-text", "fx-glow-chans", "fx-glow-heads", "fx-hover", "fx-bgl", "fx-bgg",
  "fx-bg-drift", "fx-bg-rotate", "fx-sky-stars", "fx-sky-comb", "fx-sky-pollen", "fx-see", "fx-glass", "fx-rail", "fx-rail-move",
  "fx-ac", "fx-txt", "fx-box", "fx-ac-move", "fx-shimmer", "fx-pulse"];
const FX_PROPS = ["--fx-k", "--fx-glow", "--fx-glow-r", "--fx-glow-t", "--fx-glow-rt", "--fx-halo", "--fx-bg", "--fx-bg-dur", "--fx-veil",
  "--fx-sky2", "--fx-see-rail", "--fx-see-side", "--fx-see-bg", "--fx-glass", "--fx-rail", "--fx-rail-dur", "--fx-ac", "--fx-txt",
  "--fx-boxg", "--fx-ac-dur", "--fx-shine"];
function fxStyle(fx, t, back = true) {
  const cls = ["fx"], v = {}, k = fxK(fx.speed);
  v["--fx-k"] = k.toFixed(3);
  const g = fx.glow, gc = isHex(g.c) ? g.c : t.accent;
  if (g.s > 0) {
    const r = 2 + g.s * 0.12, a = 0.3 + g.s * 0.006;
    v["--fx-glow"] = rgba(gc, a.toFixed(2)); v["--fx-glow-r"] = r.toFixed(1) + "px";
    // message text glows half as much: a soft halo, never a blur over the letters
    v["--fx-glow-t"] = rgba(gc, (a * 0.45).toFixed(2)); v["--fx-glow-rt"] = (r * 0.45).toFixed(1) + "px";
    for (const p of FX_PARTS) if (g[p]) cls.push("fx-glow-" + p);
  }
  if (fx.hover) { cls.push("fx-hover"); v["--fx-halo"] = rgba(gc, 0.5); }
  if (fx.shimmer) { cls.push("fx-shimmer"); v["--fx-shine"] = rgba(mix(gc, t.text, 0.3), t.dark ? 0.2 : 0.3); }
  if (fx.pulse) cls.push("fx-pulse");
  let samples = [t.bg];
  const grad = back && fx.bg && fx.use.app;
  if (back && (grad || fx.sky !== "none")) {
    cls.push("fx-bgl");
    let shade = 1;
    if (grad) {
      cls.push("fx-bgg");
      const s = fx.bg.stops, smp = [...s, ...s.slice(1).map((x, i) => mix(s[i], x, 0.5))];
      shade = Math.max(1 - fx.bg.vis / 100, dimFloor(smp, t) / 100);
      samples = smp.map((x) => mix(x, t.bg, shade));
      v["--fx-bg"] = fxGradCss(fx.bg);
      v["--fx-bg-dur"] = (fx.bg.anim === "rotate" ? 90 : 40) * fxK(fx.bg.speed) + "s";
      if (fx.bg.anim !== "none") cls.push("fx-bg-" + fx.bg.anim);
    }
    const veil = `linear-gradient(${rgba(t.bg, shade.toFixed(2))}, ${rgba(t.bg, shade.toFixed(2))})`;
    const ink2 = t.dark ? t.text : mix(t.text, t.accent, 0.4);
    if (fx.sky === "stars") {
      v["--fx-veil"] = `${fxStars(16, 7, ink2, t.dark ? 0.75 : 0.35)} 0 0 / 420px 420px, ${veil}`;
      v["--fx-sky2"] = `${fxStars(10, 31, ink2, t.dark ? 0.9 : 0.45)} 0 0 / 530px 530px`;
    } else if (fx.sky === "comb") v["--fx-veil"] = `${fxComb(t.accent, t.dark ? 0.16 : 0.22)}, ${veil}`;
    else if (fx.sky === "pollen") {
      v["--fx-veil"] = veil;
      v["--fx-sky2"] = `${fxStars(9, 53, mix(t.accent, "#ffffff", 0.25), t.dark ? 0.55 : 0.5, 1.7)} 0 0 / 260px 260px`;
    } else v["--fx-veil"] = veil;
    if (fx.sky !== "none") cls.push("fx-sky-" + fx.sky);
    if (fx.use.panels) {
      cls.push("fx-see");
      v["--fx-see-rail"] = rgba(t.rail, 0.66); v["--fx-see-side"] = rgba(t.side, 0.72); v["--fx-see-bg"] = rgba(t.bg, 0.82);
      if (fx.glass) { cls.push("fx-glass"); v["--fx-glass"] = fx.glass + "px"; }
    }
  }
  if (fx.bg && fx.use.rail) {
    cls.push("fx-rail");
    const rt = { bg: t.rail, text: t.text, muted: t.muted }, s = fx.bg.stops;
    const a = Math.max(1 - fx.bg.vis / 100, dimFloor([...s], rt) / 100, 0.35).toFixed(2);
    v["--fx-rail"] = `linear-gradient(${rgba(t.rail, a)}, ${rgba(t.rail, a)}), ${fxFlow(180, s)}`;
    v["--fx-rail-dur"] = 30 * fxK(fx.bg.speed) + "s";
    if (fx.bg.anim !== "none") cls.push("fx-rail-move");
  }
  if (fx.ac) {
    const ac = fx.ac;
    if (fx.use.accent) {
      const away = lum(t.onAccent) > 0.4 ? "#000000" : "#ffffff";
      cls.push("fx-ac");
      v["--fx-ac"] = fxGradCss(ac, ac.stops.map((s) => ensure(s, [t.onAccent], 4.5, away)));
    }
    if (fx.use.text) {
      cls.push("fx-txt");
      v["--fx-txt"] = fxFlow(90, ac.stops.map((s) => ensure(s, [t.bg, t.panel, t.side, ...samples], 4.5, t.text)));
    }
    if (fx.use.box) { cls.push("fx-box"); v["--fx-boxg"] = fxFlow(90, ac.stops); }
    v["--fx-ac-dur"] = 10 * fxK(ac.speed) + "s";
    if (ac.anim !== "none" && (fx.use.text || fx.use.box)) cls.push("fx-ac-move");
  }
  return { cls, v, samples };
}
// puts effects fx (or none) on element el: the page (document.documentElement) or a preview
function setFx(el, fx, t, move, back = true) {
  el.classList.remove(...FX_CLASSES);
  for (const p of FX_PROPS) el.style.removeProperty(p);
  if (!fx) return;
  const s = fxStyle(fx, t, back);
  el.classList.add(...s.cls);
  if (move) el.classList.add("fx-move");
  for (const [k, v] of Object.entries(s.v)) el.style.setProperty(k, v);
}
// what the contrast list adds for effects: the gradient text's weakest stop, text over the backdrop
function fxChecks(fx, t) {
  if (!fx) return [];
  const s = fxStyle(fx, t), out = [];
  if (s.cls.includes("fx-bgg")) out.push(["Text over the background gradient", Math.min(...s.samples.map((x) => contrast(t.text, x))), 4.5]);
  if (s.cls.includes("fx-txt")) {
    const stops = (s.v["--fx-txt"].match(/#[0-9a-f]{6}/g) || []);
    out.push(["Gradient text (weakest colour)", Math.min(...stops.flatMap((x) => [t.bg, t.panel, ...s.samples].map((y) => contrast(x, y)))), 4.5]);
  }
  if (s.cls.includes("fx-ac")) {
    const stops = (s.v["--fx-ac"].match(/#[0-9a-f]{6}/g) || []);
    out.push(["Text on the accent gradient", Math.min(...stops.map((x) => contrast(t.onAccent, x))), 4.5]);
  }
  return out;
}

// share codes: "hive-theme:" + base64url of [version 1, flags (1: text-on-accent, 2: message box,
// 4: message box border, 8: scrollbar thumb, 16: scrollbar options), bg, panel, text, accent, then
// the flagged colours in that order, 3 bytes each, then (16) one byte of scrollbar options (1: normal
// width, 2: square, 4: only while scrolling), then the name in UTF-8]. Only colours, those three
// choices and a name can come out of one, whatever is pasted.
// Codes without the box colours are the same as before, so older codes still import. A theme with
// the default scrollbars gets the same code as before (so Hive from before scrollbars imports it);
// flags 8 / 16 are refused there.
// Flag 32: effects, after the scrollbar byte and before the name (fxBytes below). A theme without
// effects gets the same code as before; a Hive from before effects refuses flag 32.
const CODE_RE = /^hive-theme:([A-Za-z0-9_-]{16,180})$/; // up to 2 + 8*3 + 1 + 48 + 60 bytes = 180 characters
const OPT = [["on", 1], ["box", 2], ["boxLine", 4], ["sb", 8]];
const SCROLL_BITS = [["size", "normal", 1], ["shape", "square", 2], ["show", "scrolling", 4]];
function b64u(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
// effects as bytes: [parts (1 glow, 2 bg, 4 ac), switches (1 shimmer, 2 pulse, 4 hover, then the six
// uses from 8 up to 256: the last, box, is bit 1 of the next byte), (box | sky index << 1), glass, speed],
// then glow [strength, which (1 names, 2 text, 4 chans, 8 heads, 16 own colour), (colour)], then each
// gradient [stops - 2 | type << 2 | anim << 4, deg / 2, speed, vis, stops].
function fxBytes(fx) {
  const g = fx.glow, glowOn = g.s > 0 || g.c || FX_PARTS.some((p) => g[p]);
  const out = [(glowOn ? 1 : 0) | (fx.bg ? 2 : 0) | (fx.ac ? 4 : 0)];
  let sw = (fx.shimmer ? 1 : 0) | (fx.pulse ? 2 : 0) | (fx.hover ? 4 : 0);
  FX_USES.slice(0, 5).forEach((k, i) => { if (fx.use[k]) sw |= 8 << i; });
  out.push(sw, (fx.use.box ? 1 : 0) | (SKIES.indexOf(fx.sky) << 1), fx.glass, fx.speed);
  if (glowOn) {
    out.push(g.s, FX_PARTS.reduce((f, p, i) => (g[p] ? f | (1 << i) : f), 0) | (g.c ? 16 : 0));
    if (g.c) out.push(...rgb(g.c));
  }
  for (const gr of [fx.bg, fx.ac]) {
    if (!gr) continue;
    out.push((gr.stops.length - 2) | (GRAD_TYPES.indexOf(gr.type) << 2) | (GRAD_ANIMS.indexOf(gr.anim) << 4), gr.deg / 2, gr.speed, gr.vis);
    for (const s of gr.stops) out.push(...rgb(s));
  }
  return out;
}
// → {fx, end} from b at i, or null for anything fxBytes wouldn't have written
function fxRead(b, i) {
  const at = (n) => { if (i + n > b.length) throw 0; const r = b.slice(i, i + n); i += n; return r; };
  try {
    const [parts, sw, m2, glass, speed] = at(5);
    if ((parts & ~7) || (m2 & ~7) || glass > 24 || speed < 1 || speed > 10) return null;
    const use = {};
    FX_USES.slice(0, 5).forEach((k, n) => { use[k] = !!(sw & (8 << n)); });
    use.box = !!(m2 & 1);
    const fx = { glow: { c: "", s: 0 }, bg: null, ac: null, use, glass, sky: SKIES[m2 >> 1], shimmer: !!(sw & 1), pulse: !!(sw & 2), hover: !!(sw & 4), speed };
    for (const p of FX_PARTS) fx.glow[p] = false;
    if (parts & 1) {
      const [s, which] = at(2);
      if (s > 100 || (which & ~31)) return null;
      fx.glow.s = s;
      FX_PARTS.forEach((p, n) => { fx.glow[p] = !!(which & (1 << n)); });
      if (which & 16) fx.glow.c = toHex([...at(3)]);
    }
    for (const [k, bit] of [["bg", 2], ["ac", 4]]) {
      if (!(parts & bit)) continue;
      const [h, deg, sp, vis] = at(4);
      const n = (h & 3) + 2, type = GRAD_TYPES[(h >> 2) & 3], anim = GRAD_ANIMS[(h >> 4) & 3];
      if ((h & ~63) || !type || !anim || deg > 179 || sp < 1 || sp > 10 || vis < 5 || vis > 100) return null;
      const stops = [];
      for (let j = 0; j < n; j++) stops.push(toHex([...at(3)]));
      fx[k] = { stops, deg: deg * 2, type, anim, speed: sp, vis };
    }
    const norm = normFx(fx);
    // only what normFx keeps the same way: a code we made never has anything else
    if (!norm || JSON.stringify(norm) !== JSON.stringify(fx)) return null;
    return { fx: norm, end: i };
  } catch { return null; }
}
function encode(th) {
  const c = normColors(th && th.c);
  if (!c) return "";
  // the name, whole characters only, at most 60 bytes of UTF-8 (a cut mid-character wouldn't decode)
  const te = new TextEncoder();
  let nm = "", len = 0;
  for (const ch of cleanName(th.name)) { const l = te.encode(ch).length; if (len + l > 60) break; nm += ch; len += l; }
  const name = te.encode(cleanName(nm));
  const sc = normScroll(th.scroll), sbits = SCROLL_BITS.reduce((f, [k, v, bit]) => (sc[k] === v ? f | bit : f), 0);
  const fx = normFx(th.fx);
  const bytes = [1, OPT.reduce((f, [k, bit]) => (c[k] ? f | bit : f), 0) | (sbits ? 16 : 0) | (fx ? 32 : 0)];
  for (const k of ["bg", "panel", "text", "accent"]) bytes.push(...rgb(c[k]));
  for (const [k] of OPT) if (c[k]) bytes.push(...rgb(c[k]));
  if (sbits) bytes.push(sbits);
  if (fx) bytes.push(...fxBytes(fx));
  return "hive-theme:" + b64u([...bytes, ...name]);
}
function decode(code) {
  const m = CODE_RE.exec(String(code ?? "").trim());
  if (!m) return null;
  let b;
  try { const s = atob(m[1].replace(/-/g, "+").replace(/_/g, "/") + "===".slice((m[1].length + 3) % 4)); b = Uint8Array.from(s, (ch) => ch.charCodeAt(0)); } catch { return null; }
  if (b[0] !== 1 || b.length < 2 || (b[1] & ~63)) return null;
  const has = OPT.filter(([, bit]) => b[1] & bit), sbAt = 2 + (4 + has.length) * 3;
  let end = sbAt + (b[1] & 16 ? 1 : 0), fx = null;
  if (b.length < end) return null;
  if (b[1] & 32) { const r = fxRead(b, end); if (!r) return null; fx = r.fx; end = r.end; }
  if (b.length > end + 60) return null;
  const col = (i) => toHex([b[2 + i * 3], b[3 + i * 3], b[4 + i * 3]]);
  let name;
  try { name = new TextDecoder("utf-8", { fatal: true }).decode(b.slice(end)); } catch { return null; }
  if (name !== cleanName(name)) return null; // control characters or padding: not one we made
  const c = { bg: col(0), panel: col(1), text: col(2), accent: col(3), on: "", box: "", boxLine: "", sb: "" };
  has.forEach(([k], i) => { c[k] = col(4 + i); });
  const scroll = { ...SCROLL_DEFAULT };
  if (b[1] & 16) {
    const v = b[sbAt];
    if (!v || (v & ~7)) return null; // flag 16 is only set for options that aren't all the default
    for (const [k, val, bit] of SCROLL_BITS) if (v & bit) scroll[k] = val;
  }
  return { name: name || "Shared theme", c, scroll, fx };
}
// what the contrast warning lists: [label, ratio, minimum]
function checks(t, fx) {
  return [
    ["Text on the background", contrast(t.text, t.bg), 4.5],
    ["Text on panels", contrast(t.text, t.panel), 4.5],
    ["Text on the sidebar", contrast(t.text, t.side), 4.5],
    ["Text on the accent", contrast(t.onAccent, t.accent), 4.5],
    ["Accent against the background", contrast(t.accent, t.bg), 3],
    ...(t.box !== t.panel ? [["Text in the message box", contrast(t.boxText, t.box), 4.5]] : []),
    ["Scrollbar against the background", contrast(t.scrollThumb, t.bg), 2],
    ...fxChecks(fx, t),
  ];
}

// ---------- backgrounds ----------
// prefs.bg: {k: "none" | "solid" | "grad" | "img", c: solid colour, g: gradient key, img: id of an
// image in this browser's IndexedDB, dim: % of the theme background laid over it, blur: px,
// op: % opacity of the panels (whole app only), all: behind the whole app instead of the chat}
const GRADS = {
  honey: { name: "Honey", stops: ["#f6d365", "#fda085"], deg: 135 },
  dusk: { name: "Dusk", stops: ["#2b1055", "#7597de"], deg: 160 },
  sea: { name: "Sea", stops: ["#0f2027", "#203a43", "#2c5364"], deg: 135 },
  meadow: { name: "Meadow", stops: ["#d4fc79", "#96e6a1"], deg: 135 },
  aurora: { name: "Aurora", stops: ["#00c9a7", "#845ec2"], deg: 135 },
  ember: { name: "Ember", stops: ["#3a1c71", "#d76d77", "#ffaf7b"], deg: 135 },
  mist: { name: "Mist", stops: ["#e0eafc", "#cfdef3"], deg: 180 },
  night: { name: "Night", stops: ["#141e30", "#243b55"], deg: 180 },
};
const gradCss = (k) => { const g = GRADS[k]; return `linear-gradient(${g.deg}deg, ${g.stops.join(", ")})`; };
const clampInt = (v, lo, hi, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const WALL_DEFAULT = { k: "none", c: "#2f4f3a", g: "honey", img: "", dim: 55, blur: 0, op: 88, all: false };
function normWall(o) {
  o = o && typeof o === "object" ? o : {};
  return {
    k: ["none", "solid", "grad", "img"].includes(o.k) ? o.k : "none",
    c: isHex(o.c) ? o.c.toLowerCase() : WALL_DEFAULT.c,
    g: own(GRADS, o.g) ? o.g : WALL_DEFAULT.g,
    img: typeof o.img === "string" && /^[a-z0-9]{6,24}$/.test(o.img) ? o.img : "",
    dim: clampInt(o.dim, 0, 95, WALL_DEFAULT.dim), blur: clampInt(o.blur, 0, 24, 0), op: clampInt(o.op, 60, 100, WALL_DEFAULT.op),
    all: o.all === true,
  };
}
// the least dim (in steps of 5 %) that keeps text 4.5:1 and muted text 3:1 over every sample
// colour of the background (gradient stops, an image's darkest / lightest / average colour)
function dimFloor(samples, t) {
  for (let d = 0; d <= 95; d += 5) {
    if (samples.every((s) => { const e = mix(s, t.bg, d / 100); return contrast(t.text, e) >= 4.5 && contrast(t.muted, e) >= 3; })) return d;
  }
  return 95;
}
function wallSamples(w) {
  if (w.k === "solid") return [w.c];
  if (w.k === "grad") { const s = GRADS[w.g].stops; return [...s, ...s.slice(1).map((x, i) => mix(s[i], x, 0.5))]; }
  if (w.k === "img") { const e = imgs.get(w.img); return e && e.s ? e.s : []; }
  return [];
}

// images: IndexedDB "hive-walls" (per demo user, like localStorage), store "img":
// {id, blob, w, h, s: [sample colours], at}. They never leave this browser.
const DB_NAME = userKey("hive-walls");
const MAX_IMGS = 8, MAX_BYTES = 1.5e6, MAX_SIDE = 1920;
let dbP = null;
function db() {
  if (!dbP) dbP = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("img", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  dbP.catch(() => { dbP = null; });
  return dbP;
}
// a guest's images stay in memory (gone with the tab, like the rest of a guest), never on disk
const guestImgs = new Map();
function idb(mode, fn) {
  if (GUEST) {
    const st = { get: (id) => ({ result: guestImgs.get(id) }), getAll: () => ({ result: [...guestImgs.values()] }), count: () => ({ result: guestImgs.size }),
      put: (r) => { guestImgs.set(r.id, r); return {}; }, delete: (id) => { guestImgs.delete(id); return {}; } };
    return Promise.resolve().then(() => { const r = fn(st); return r ? r.result : undefined; });
  }
  return db().then((d) => new Promise((res, rej) => {
    const tx = d.transaction("img", mode), req = fn(tx.objectStore("img"));
    tx.oncomplete = () => res(req ? req.result : undefined);
    tx.onerror = tx.onabort = () => rej(tx.error || new Error("IndexedDB"));
  }));
}
// id → {url, s} once read (url: an object URL of the blob), or null when it isn't in this browser
const imgs = new Map();
function loadImg(id) {
  if (imgs.has(id)) return Promise.resolve(imgs.get(id));
  return idb("readonly", (st) => st.get(id)).then((rec) => {
    const e = rec && rec.blob instanceof Blob ? { url: URL.createObjectURL(rec.blob), s: Array.isArray(rec.s) ? rec.s.filter(isHex) : [], w: rec.w, h: rec.h, at: rec.at } : null;
    imgs.set(id, e);
    return e;
  }).catch(() => { imgs.set(id, null); return null; });
}
async function listImgs() {
  let recs = [];
  try { recs = (await idb("readonly", (st) => st.getAll())) || []; } catch { return []; }
  recs.sort((a, b) => (a.at || 0) - (b.at || 0));
  return Promise.all(recs.map((r) => loadImg(r.id).then((e) => e && { id: r.id, ...e }))).then((l) => l.filter(Boolean));
}
async function delImg(id) {
  await idb("readwrite", (st) => st.delete(id));
  const e = imgs.get(id);
  if (e) URL.revokeObjectURL(e.url);
  imgs.delete(id);
}
function dropAllImgs() { // "Clear local data"
  for (const e of imgs.values()) if (e) URL.revokeObjectURL(e.url);
  imgs.clear(); guestImgs.clear();
  if (GUEST) return Promise.resolve();
  return new Promise((res) => {
    const go = () => { try { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch { res(); } };
    if (dbP) dbP.then((d) => { d.close(); dbP = null; go(); }, go); else go();
  });
}
// a picked or pasted file → downscaled JPEG (≤ 1920 px, ≤ 1.5 MB) in IndexedDB; returns its id.
// Throws Error("type" | "read" | "full" | "big" | "store").
const IMG_TYPES = /^image\/(png|jpeg|webp|gif|avif|bmp)$/;
async function addImg(file) {
  if (!file || !IMG_TYPES.test(file.type)) throw new Error("type");
  if (file.size > 40e6) throw new Error("big");
  let n = 0;
  try { n = await idb("readonly", (st) => st.count()); } catch { throw new Error("store"); }
  if (n >= MAX_IMGS) throw new Error("full");
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error("read"); }
  const toBlob = (cv, q) => new Promise((res) => cv.toBlob(res, "image/jpeg", q));
  let side = MAX_SIDE, blob = null, cv = null;
  for (const [s, q] of [[MAX_SIDE, 0.82], [MAX_SIDE, 0.7], [1440, 0.7], [1080, 0.65]]) {
    side = s;
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
    const g = cv.getContext("2d");
    g.fillStyle = "#808080"; g.fillRect(0, 0, cv.width, cv.height); // transparent PNGs: grey, not black
    g.drawImage(bmp, 0, 0, cv.width, cv.height);
    blob = await toBlob(cv, q);
    if (blob && blob.size <= MAX_BYTES) break;
  }
  if (!blob || blob.size > MAX_BYTES) throw new Error("big");
  // sample colours for the readability floor: dark, light (8th / 92nd percentile: a few specks may
  // be brighter, the area behind most text is not) and average
  const sm = document.createElement("canvas"); sm.width = sm.height = 24;
  const sg = sm.getContext("2d");
  sg.drawImage(cv, 0, 0, 24, 24);
  const px = sg.getImageData(0, 0, 24, 24).data, list = [];
  let ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < px.length; i += 4) { const h = toHex([px[i], px[i + 1], px[i + 2]]); list.push([lum(h), h]); ar += px[i]; ag += px[i + 1]; ab += px[i + 2]; }
  list.sort((a, b) => a[0] - b[0]);
  const cnt = list.length;
  const s = [list[Math.floor(cnt * 0.08)][1], list[Math.floor(cnt * 0.92)][1], toHex([ar / cnt, ag / cnt, ab / cnt])];
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try { await idb("readwrite", (st) => st.put({ id, blob, w: cv.width, h: cv.height, s, at: Date.now() })); } catch { throw new Error("store"); }
  if (bmp.close) bmp.close();
  return id;
}

// ---------- applying ----------
let cur = { theme: "system", themes: [], wall: normWall(null) };
let shown = null; // what is on the page: {r (resolved theme), floor, dim}
function setVars(el, t) {
  for (const [k, v] of Object.entries(VARS)) el.style.setProperty(v, t[k]);
  el.style.setProperty("color-scheme", t.dark ? "dark" : "light");
}
function clearVars(el) {
  for (const v of Object.values(VARS)) el.style.removeProperty(v);
  el.style.removeProperty("color-scheme");
}
// Effects on the page: fxMode "full" | "calm" (no motion) | "off" (Settings → Appearance → Effects, for
// every theme), motion: prefs.look.motion ("system" follows prefers-reduced-motion, "reduce", "full")
let fxMode = "full", fxMotion = "system";
const reducedMq = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)"); } catch { return null; } })();
// may effects move right now?
const fxMoves = () => fxMode === "full" && (fxMotion === "full" || (fxMotion === "system" && !(reducedMq && reducedMq.matches)));
function applyFx() {
  const root = document.documentElement;
  setFx(root, fxMode === "off" || !shown ? null : shown.r.fx, shown ? shown.r.t : null, fxMoves());
}
function setFxMode(mode, motion) {
  fxMode = FX_MODES.includes(mode) ? mode : "full";
  if (motion !== undefined) fxMotion = ["system", "reduce", "full"].includes(motion) ? motion : "system";
  applyFx();
}
if (reducedMq) { try { reducedMq.addEventListener("change", applyFx); } catch {} }
// a hidden tab pauses the effects (style.css: animation-play-state var(--fx-play))
const fxPlay = () => document.documentElement.style.setProperty("--fx-play", document.hidden ? "paused" : "running");
document.addEventListener("visibilitychange", fxPlay);
fxPlay();
function apply(theme, themes, wall) {
  cur = { theme: theme || "system", themes: normThemes(themes), wall: normWall(wall) };
  const root = document.documentElement, r = resolve(cur.theme, cur.themes);
  clearVars(root);
  if (r.css) { if (r.id === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", r.id); }
  else { root.setAttribute("data-theme", r.t.dark ? "dark" : "light"); setVars(root, r.t); }
  root.setAttribute("data-theme-id", r.id);
  root.classList.toggle("sb-auto", r.t.scroll.show === "scrolling");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = r.t.bg;
  shown = { r, floor: 0, dim: 0 };
  applyFx();
  applyWall();
}
// the CSS background of a wall; "" for none, or an image that isn't (yet) read from this browser
function wallCss(w) {
  if (w.k === "solid") return w.c;
  if (w.k === "grad") return gradCss(w.g);
  const e = w.k === "img" && w.img ? imgs.get(w.img) : null;
  return e ? `url("${e.url}") center / cover no-repeat` : ""; // an object URL made here
}
const WALL_PROPS = ["--wall", "--wall-shade", "--wall-blur", "--wall-rail", "--wall-side", "--wall-bg"];
function applyWall() {
  const root = document.documentElement, w = cur.wall, t = shown.r.t;
  const off = () => { root.classList.remove("wall", "wall-app", "wall-blur", "wall-glass"); for (const p of WALL_PROPS) root.style.removeProperty(p); };
  if (w.k === "img" && w.img && !imgs.has(w.img)) { off(); loadImg(w.img).then(() => { if (cur.wall === w) applyWall(); }); return; }
  const bg = wallCss(w);
  if (!bg) { off(); shown.floor = shown.dim = 0; return; } // none, or an image this browser doesn't have
  const floor = dimFloor(wallSamples(w), t), dim = Math.max(w.dim, floor);
  shown.floor = floor; shown.dim = dim;
  root.classList.add("wall");
  root.classList.toggle("wall-app", w.all);
  root.classList.toggle("wall-blur", w.blur > 0);
  root.classList.toggle("wall-glass", w.all && w.op < 100);
  root.style.setProperty("--wall", bg);
  root.style.setProperty("--wall-shade", rgba(t.bg, dim / 100));
  root.style.setProperty("--wall-blur", w.blur + "px");
  const op = w.all ? w.op / 100 : 1;
  root.style.setProperty("--wall-rail", rgba(t.rail, op));
  root.style.setProperty("--wall-side", rgba(t.side, op));
  root.style.setProperty("--wall-bg", rgba(t.bg, op));
}

// Scrollbars shown "only while scrolling" (html.sb-auto): an area that scrolls gets the class sb-on
// for a second (style.css shows its thumb then, and while it is hovered or holds the focus). The class
// is only added and removed, never on every scroll event, so it costs nothing worth measuring.
const sbTimers = new WeakMap();
document.addEventListener("scroll", (e) => {
  const root = document.documentElement;
  if (!root.classList.contains("sb-auto")) return;
  const el = e.target === document ? document.scrollingElement : e.target;
  if (!el || !el.classList) return;
  if (!el.classList.contains("sb-on")) el.classList.add("sb-on");
  clearTimeout(sbTimers.get(el));
  sbTimers.set(el, setTimeout(() => el.classList.remove("sb-on"), 1000));
}, { capture: true, passive: true });

// boot: straight from storage, before app.js has run
try {
  let p = null;
  try { p = JSON.parse(readKey("hive-prefs")); } catch {}
  p = p && typeof p === "object" ? p : {};
  setFxMode(p.fx, p.look && typeof p.look === "object" ? p.look.motion : undefined);
  apply(readKey("hive-theme") || "system", p.themes, p.bg);
} catch (e) { console.error(e); }

window.HiveTheme = {
  guest: GUEST, PRESETS, PRESET_ORDER, GRADS, VARS, MAX_THEMES, MAX_IMGS, WALL_DEFAULT, SCROLL_DEFAULT,
  isHex, mix, contrast, derive, resolve, known, baseOf, scrollOf, normScroll, customOf, presetTokens, normThemes, normColors, normWall, cleanName,
  encode, decode, checks, gradCss, wallCss, dimFloor, wallSamples, setVars,
  // effects
  normFx, normGrad, fxOf, presetFx, setFx, fxGradCss, setFxMode, fxMoves, fxMode: () => fxMode, GRAD_TYPES, GRAD_ANIMS, SKIES, FX_MODES,
  apply, current: () => ({ ...cur, shown }), loadImg, listImgs, addImg, delImg, dropAllImgs,
};
})();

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

// The card themes' effects (20 Nov, litecards): the two lists as cards, and (round 2) both side panels as solid floating
// cards that lean toward the mouse, nothing else. All of it is cheap: no blur (gBlur 0: fx-scard-nb, and with no backdrop
// there is no fx-detail either, so no backdrop filter at all), no see-through (gFill 100: the panel's own colour, opaque),
// nothing drawn per frame at rest. The cards and the floating panels stay with Calm, Lighter effects and reduced motion
// (static then); only Theme effects Off takes them away, like every effect. Motion, with Full only: a 3 px slide on hover
// (no knock and no chips, so app.js adds no transitionend listener: cardFxSync) and the lean (app.js tiltEnter: only while
// the mouse moves over a panel; not with Lighter effects). The channel list leans like Glasswing's (60 %), the member list
// more gently (35 %). A soft accent wash on the cards (60 % / 50 % of the default), 8 px corners, 3 px between cards; the
// member list a little tighter; the panels keep the default 14 px corners and 10 px from the window's edges.
const CARD_FX = { cards: true, memCards: true, sideCard: true, memCard: true,
  cl: { tilt: 60, gBlur: 0, gFill: 100, slide: 3, knock: 0, noChip: 1, cRad: 8, cGap: 3, cTint: 60 },
  ml: { tilt: 35, gBlur: 0, gFill: 100, slide: 3, knock: 0, noChip: 1, cRad: 8, cPad: 5, cGap: 3, cTint: 50 } };
// css: true for the ones style.css itself defines (system, light, dark); their token sets here
// are copies of style.css, for the contrast checks and previews
const PRESETS = {
  light: { name: "Light", css: true, b: { bg: "#f6f4ef", panel: "#ffffff", text: "#1c1a16", accent: "#966216", on: "#ffffff" },
    over: { rail: "#e9e5db", side: "#efece5", muted: "#6f6a60", line: "#ddd8cc", hover: "rgba(0,0,0,.05)", active: "rgba(0,0,0,.09)",
      accentSoft: "rgba(150,98,22,.14)", link: "#966216", ok: "#1f7a45", warn: "#966216", bad: "#c03c3c", badge: "#c03c3c", onBad: "#ffffff", onOk: "#ffffff", code: "rgba(0,0,0,.06)" } },
  dark: { name: "Dark", css: true, b: { bg: "#17150f", panel: "#24221b", text: "#ece8de", accent: "#e3a92b", on: "#1a1408" },
    over: { rail: "#0f0e0a", side: "#1d1b15", muted: "#9d968a", line: "#2f2c24", hover: "rgba(255,255,255,.04)", active: "rgba(255,255,255,.09)",
      accentSoft: "rgba(227,169,43,.14)", link: "#e3a92b", ok: "#2f9e5b", warn: "#e3a92b", bad: "#ea6a6a", badge: "#ea6a6a", onBad: "#1c0b0b", onOk: "#ffffff", code: "rgba(255,255,255,.07)" } },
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
  // card themes (20 Nov, litecards): solid colours like the themes above, with the channel list and the member list as
  // calm cards on solid floating panels (CARD_FX, above). No glass, backdrop, pattern, glow or animation. On the light
  // ones the panels are lighter than the background, so they read as cards lifted off it.
  cardday: { name: "Daylight", desc: "Light grey and blue, lists as cards", b: { bg: "#f2f2f7", panel: "#ffffff", text: "#1c1c1e", accent: "#0a60c2", on: "#ffffff" },
    over: { rail: "#e3e3e9", side: "#fbfbfd", line: "#d6d6dd", muted: "#5c5c61" }, fx: CARD_FX },
  cardlinen: { name: "Linen", desc: "Warm light with honey, lists as cards", b: { bg: "#f7f3ea", panel: "#fffdf8", text: "#2a241a", accent: "#8a5a12", on: "#ffffff" },
    over: { rail: "#ebe4d4", side: "#fdfaf3", line: "#e0d7c3", muted: "#615a4e" }, fx: CARD_FX },
  cardgraph: { name: "Graphite", desc: "Neutral dark grey with honey, lists as cards", b: { bg: "#1b1c1f", panel: "#26282c", text: "#ececee", accent: "#e3a92b", on: "#1a1408" },
    over: { rail: "#121315", side: "#202125", line: "#303237", muted: "#9d9ea2" }, fx: CARD_FX },
  cardonyx: { name: "Onyx", desc: "True black and soft blue, lists as cards", b: { bg: "#000000", panel: "#111214", text: "#e8e9ec", accent: "#9ab8ff" },
    over: { rail: "#000000", side: "#0e0f11", line: "#1f2125", muted: "#909296" }, fx: CARD_FX },
  cardharbor: { name: "Harbor", desc: "Navy and sky blue, lists as cards", b: { bg: "#0f1c2b", panel: "#172a3e", text: "#e3edf7", accent: "#5fb6ff" },
    over: { rail: "#0a1420", muted: "#95a2af" }, fx: CARD_FX },
  cardmoss: { name: "Moss", desc: "Dark green and sage, lists as cards", b: { bg: "#131b15", panel: "#1c2920", text: "#e2ebdd", accent: "#8acb8a" },
    over: { rail: "#0b120d", muted: "#96a093" }, fx: CARD_FX },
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
      use: { app: true, panels: true, accent: true, text: true, box: true }, glass: 12, shimmer: true, hover: true, speed: 3 },
    // soft pastel bubbles, mine on the right, rounded letters (message style)
    ms: { bub: { on: true, mine: { k: "grad", g: { stops: ["#f7c6e6", "#dccfff"], deg: 135 } }, other: { k: "solid", c: "#ffffff" }, op: 86, rad: 18, tail: true, pad: 11, maxW: 72, time: "end" },
      txt: { font: "rounded" } } },
  fxvolt: { name: "Electric Drone", desc: "High contrast: white on black, electric cyan and yellow", b: { bg: "#000000", panel: "#0b0b0d", text: "#ffffff", accent: "#00e5ff", on: "#000000" },
    over: { rail: "#000000", side: "#050506", muted: "#cfcfcf", line: "#5a5a5a" },
    fx: { glow: { c: "#00e5ff", s: 65, names: true, chans: true, heads: true },
      ac: { stops: ["#00e5ff", "#fff200", "#00e5ff"], deg: 90, type: "linear", anim: "drift", speed: 6 },
      use: { accent: true, text: true, box: true }, pulse: true, shimmer: true, hover: true, speed: 6 } },
  // with the newer patterns, positioned stops and text animations
  fxdrive: { name: "Night Drive", desc: "A synthwave sunset over a glowing grid floor", b: { bg: "#0d0721", panel: "#1a0f38", text: "#fbeaff", accent: "#ff5fa2", on: "#1c0612" },
    over: { rail: "#080414" },
    fx: { glow: { c: "#ff5fa2", s: 50, names: true, chans: true, heads: true },
      bg: { stops: ["#1a0b4a", "#5b1a8f", "#c2187a", "#ff5e62", "#ff9966", "#ffd36e", "#5b1a8f", "#1a0b4a"], pos: [0, 18, 36, 48, 56, 62, 82, 100], deg: 180, type: "linear", anim: "drift", speed: 3, vis: 38 },
      ac: { stops: ["#ff5fa2", "#ff9966", "#ffd36e", "#4de2ff"], deg: 90, type: "linear", anim: "drift", speed: 4 },
      use: { app: true, panels: true, rail: true, accent: true, text: true, box: true }, glass: 8, sky: "horizon", pat: { c: "#ff4fd8" },
      shimmer: true, hover: true, speed: 4, ta: "shine", tai: 9 },
    // sunset bubbles for mine, dark glass for the others (message style)
    ms: { bub: { on: true, mine: { k: "grad", g: { stops: ["#c2187a", "#6a1fa0"], deg: 135 } }, other: { k: "solid", c: "#241450" }, op: 84, rad: 14, tail: true, maxW: 70 },
      txt: { shadow: "soft" } } },
  fxmeadow: { name: "Bee Meadow", desc: "Light: a sunny meadow with bees flying by", b: { bg: "#fbfaef", panel: "#ffffff", text: "#24301b", accent: "#7a5200", on: "#ffffff" },
    over: { rail: "#efeedd", side: "#f5f4e6", line: "#e3e1c9" },
    fx: { glow: { c: "#ffc93c", s: 20, heads: true },
      bg: { stops: ["#fff3b0", "#e4f9a8", "#c3f5cf", "#fde68a", "#fecdd3", "#fff3b0"], deg: 150, type: "linear", anim: "drift", speed: 2, vis: 60 },
      ac: { stops: ["#a16207", "#4d7c0f", "#b45309", "#a16207"], pos: [0, 40, 75, 100], deg: 90, type: "linear", anim: "drift", speed: 3 },
      use: { app: true, panels: true, accent: true, text: true, box: true }, glass: 10, sky: "bees", hover: true, speed: 3, ta: "glint", tai: 10 } },
  // every effect at once (18 Nov, cardplus), after the layered-glass guidance of the Apple design skill: the colour
  // lives in the content layer (a slow aurora with rising bubbles behind the app), glass only on the one floating,
  // functional surface (the channel list: a regular, fairly opaque glass card, 24 px blur, a brighter rim, a faint
  // accent tint, leaning gently), the chat and the server rail stay solid. Colour budget: labels stay near-monochrome
  // (a cool white message text gradient, a narrow blue accent gradient on names and headings, a soft glow on headings
  // only); the accent is kept for what is chosen or acted on: the open channel's card, buttons, my own bubbles.
  // The member list (memberfx) is the second glass panel, framing the chat from the other side; it doesn't lean.
  // Motion is short and small (6 px slide, a soft knock, few small chips, a glint every 12 s) and stops with Calm,
  // Off and reduced motion like every effect.
  fxwing: { name: "Glasswing", desc: "Every effect: a floating glass channel list over a slow aurora", b: { bg: "#0a0f1e", panel: "#121a2e", text: "#eef3ff", accent: "#6cb6ff", on: "#04121f" },
    over: { rail: "#070b16", side: "#10172a" },
    fx: { glow: { s: 22, heads: true },
      bg: { stops: ["#1d3b8f", "#5b2a9a", "#0f7a8a", "#2a5bd7", "#7a2f86"], deg: 135, type: "linear", anim: "drift", speed: 2, vis: 46 },
      ac: { stops: ["#6cb6ff", "#9aa6ff", "#5fd4e6"], deg: 90, type: "linear", anim: "drift", speed: 3 },
      mt: { stops: ["#f4f7ff", "#dce8ff"], deg: 90, type: "linear", anim: "none" },
      use: { app: true, accent: true, text: true, box: true }, glass: 16, sky: "bubbles", pat: { size: 120, dens: 70, op: 70 },
      shimmer: true, pulse: true, hover: true, speed: 3, ta: "glint", tai: 12, pop: true, popMsg: true,
      cards: true, sideClear: true, sideCard: true,
      cl: { tilt: 60, gBlur: 24, gTint: 6, gRad: 18, gGap: 12, gRim: 140, slide: 6, slideS: 5, knock: 60, chipN: 60, chipS: 80, cRad: 10, cPad: 7, cGap: 3, cTint: 45, clear: 32 },
      // the member list (memberfx): glass too, so the chat sits between two panels of the same material, but it stays
      // still (tilt 0: only the channel list, the navigation, leans) and is a little more opaque (24 % clear: it is
      // all names); its cards slide left, quieter (less tint, fewer chips)
      memCards: true, memClear: true, memCard: true,
      ml: { tilt: 0, gBlur: 24, gTint: 6, gRad: 18, gGap: 12, gRim: 140, slide: 6, slideS: 5, knock: 50, chipN: 50, chipS: 80, cRad: 10, cPad: 6, cGap: 3, cTint: 35, clear: 24 } },
    // content layer: solid bubbles (no glass on messages), mine in a deep blue, others in the panel's tone
    ms: { bub: { on: true, mineR: true, group: true, mine: { k: "grad", g: { stops: ["#2559b8", "#30449e"], deg: 135 } }, other: { k: "solid", c: "#18223a" }, op: 96, rad: 18, tail: true, pad: 10, maxW: 70, time: "end" } } },
};
const PRESET_ORDER = ["system", "light", "dark", "midnight", "paper", "contrast", "ocean", "forest", "grape", "blossom",
  "cardday", "cardlinen", "cardgraph", "cardonyx", "cardharbor", "cardmoss",
  "fxneon", "fxspace", "fxhoney", "fxpastel", "fxvolt", "fxdrive", "fxmeadow", "fxwing"];
const presetTokens = (k) => { const p = PRESETS[k]; return p.t || (p.t = derive(p.b, p.over, p.scroll)); };

// ---------- custom themes ----------
// prefs.themes: [{id, name, c: {bg, panel, text, accent, on, box, boxLine, sb}, scroll, fx, fx2, ms}]; ms: the
// message style (bubbles and message text, "message style" below) or null, always written; the optional
// colours are "" = picked automatically; scroll: normScroll's options; fx: the effects as a Hive from 17 Nov
// knows them (fxOld) or null; fx2: the rest of them and the values kept while a switch is off (fxExt) or
// null (both always written, so a theme without the key was saved by an older Hive). An older Hive keeps
// only the colours it knows and drops scroll, fx and fx2 (app.js applySynced puts this device's back).
// themeFx(theme) gives the whole effects.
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
    // fx: what a Hive from 17 Nov keeps (fxOld), fx2: the rest and the kept values (fxExt). x.keep: kept
    // values handed in by the editor (app.js saveCustomTheme)
    // fx3: the channel list's options (sideOf), apart from the rest (noSide), so an older Hive's fx and fx2 stay as they were
    const all = joinFx(x.fx, x.fx2, x.fx3, x.fx4, x.fx5), fx = noSide(all);
    let keep = "keep" in x ? x.keep : x.fx2 && typeof x.fx2 === "object" ? x.fx2.keep : null;
    // fx4: the channel list's fine-tuning; while the effects are off, that of the kept ones (keep.fx, fx2 has it without)
    if (!all && keep && typeof keep === "object" && keep.fx && typeof keep.fx === "object" && !keep.fx.cl && normCl(x.fx4)) keep = { ...keep, fx: { ...keep.fx, cl: x.fx4 } };
    // fx5: the member list's, the same way
    if (!all && keep && typeof keep === "object" && keep.fx && typeof keep.fx === "object" && !hasMem(keep.fx) && x.fx5 && typeof x.fx5 === "object") {
      const m5 = {}; for (const k of FX_MEM) if (x.fx5[k] === true) m5[k] = true; if (normCl(x.fx5.ml, ML)) m5.ml = x.fx5.ml;
      keep = { ...keep, fx: { ...keep.fx, ...m5 } };
    }
    const kfx = all ? null : normKeep(keep, null);
    // ms: the message style (bubbles, message text), or null; always written, like fx2. mc: its message cards (msgcards),
    // or null, apart from ms so an older Hive keeps ms as it is; always written. The editor hands in ms with its cards.
    const msAll = normMs(themeMs(x));
    out.push({ id: x.id, name: cleanName(x.name) || "My theme", c, scroll: normScroll(x.scroll), fx: fxOld(fx), fx2: fxExt(fx, keep, all), fx3: sideOf(all),
      fx4: all ? clOf(all) : clOf(kfx && kfx.fx), fx5: all ? memOf(all) : memOf(kfx && kfx.fx), ms: msBase(msAll), mc: (msAll && msAll.card) || null });
    if (out.length >= MAX_THEMES) break;
  }
  return out;
}
const customOf = (id, themes) => (typeof id === "string" && id.startsWith("c:") && Array.isArray(themes) ? themes.find((x) => x.id === id.slice(2)) : null) || null;
const known = (id, themes) => id === "system" || (own(PRESETS, id)) || !!customOf(id, themes);
const sysDark = () => { try { return matchMedia("(prefers-color-scheme: dark)").matches; } catch { return false; } };
// → {id, name, css, t (tokens), fx (effects or null), ms (message style or null)}; anything unknown is "system"
function resolve(id, themes) {
  const c = customOf(id, themes);
  if (c) return { id, name: c.name, css: false, t: derive(c.c, null, c.scroll), fx: themeFx(c), ms: normMs(themeMs(c)) };
  if (id !== "system" && own(PRESETS, id)) return { id, name: PRESETS[id].name, css: !!PRESETS[id].css, t: presetTokens(id), fx: presetFx(id), ms: presetMs(id) };
  return { id: "system", name: "Match my system", css: true, t: presetTokens(sysDark() ? "dark" : "light"), fx: null, ms: null };
}
// a theme's message style (a copy), to start a custom one from it
const msOf = (id, themes) => { const m = resolve(id, themes).ms; return m ? clone(m) : null; };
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
//     box border (or null). A gradient: {stops: 2-10 colours, deg: 0-358 (even), type: linear | radial |
//     conic, anim: none | drift | rotate, speed: 1-10, vis: 5-100 (how much of a backdrop shows through),
//     pos: null (evenly spaced) or a position 0-100 per stop, never decreasing},
//   use: {app: bg behind the app, panels: see-through panels, rail: bg on the server rail, accent: ac on
//     buttons and highlights, text: ac as gradient text on names and headings, box: ac on the message box border},
//   glass: 0-24 px blur behind see-through panels, sky: a backdrop pattern (SKIES), shimmer (open channel),
//   pulse (online dots), hover (glow on hover / focus), speed: 1-10,
//   pat: the pattern's options {c: "" (from the theme) | "#rrggbb", size, dens: 50-200 %, op: 10-200 % of
//     its own opacity, mot: "" (the pattern's own: SKY[sky].move) | "still" | "move"},
//   mt: a gradient for the message text itself (or null; glow.text is its glow),
//   ta: a text animation on gradient text (TEXT_ANIMS), tai: its interval 4-20 s,
//   pop: the last typed letters light up in the message box, popMsg: a new message glows once,
//   the channel list (18 Nov, only there when on): cards: every channel row is a small card that slides a
//     little sideways on hover (right, or left with cardsL) and, at the end, gives a small knock with a few chips
//     in the theme's colour (app.js cardEnd); sideClear: the channel list's own background goes, the backdrop shows behind it; sideCard:
//     the channel list floats as a rounded glass card that leans toward the mouse (app.js tilt) }.
// Hive from 17 Nov knows only the first part (up to 5 stops, no pos, the first four skies, nothing from
// pat on): fxOld is what it keeps, and the rest travels next to it (fxExt / joinFx, share code v2).
// Readability: the backdrop gets a layer of the theme's background over it, at least as much as
// dimFloor needs for 4.5:1 text; a pattern's colours are made more transparent until text and muted
// text keep 4.5:1 / 3:1 over them; gradient text stops are pushed toward the text colour until they are
// 4.5:1 on every ground; accent gradient stops until the text on the accent is 4.5:1. Glow is only ever
// added on top of text that is readable without it.
// Motion (html.fx-move) only with Effects "full", motion allowed (Appearance → Animations, or the system
// setting) and only transform / opacity / background-position animations on a few elements; never on every
// message of a long log. Every period is 1.5 s or longer and nothing flashes.
const GRAD_TYPES = ["linear", "radial", "conic"], GRAD_ANIMS = ["none", "drift", "rotate"];
// backdrop patterns: the first four are the 17 Nov ones (share code v1)
const SKIES = ["none", "stars", "comb", "pollen", "grid", "horizon", "dots", "stripes", "waves", "bubbles", "fireflies", "rain", "snow",
  "circuit", "topo", "confetti", "petals", "bees"];
const SKIES1 = SKIES.slice(0, 4);
// name, moves by default, has a density, what an older Hive shows instead (old), speed in px/s when moving
const SKY = {
  stars: { name: "Stars", move: true, dens: true }, comb: { name: "Honeycomb", move: false }, pollen: { name: "Pollen", move: true, dens: true },
  grid: { name: "Grid", move: false, old: "comb", v: 8 }, horizon: { name: "Synthwave horizon", move: true, old: "comb", v: 22 },
  dots: { name: "Dots", move: false, old: "stars", v: 8 }, stripes: { name: "Diagonal stripes", move: false, old: "comb", v: 8 },
  waves: { name: "Waves", move: true, old: "comb", v: 12 }, bubbles: { name: "Bubbles", move: true, dens: true, old: "pollen", v: 14 },
  fireflies: { name: "Fireflies", move: true, dens: true, old: "pollen", v: 7 }, rain: { name: "Rain", move: true, dens: true, old: "pollen", v: 45 },
  snow: { name: "Snow", move: true, dens: true, old: "pollen", v: 16 }, circuit: { name: "Circuit", move: false, dens: true, old: "comb", v: 8 },
  topo: { name: "Contour lines", move: false, old: "comb", v: 6 }, confetti: { name: "Confetti", move: true, dens: true, old: "pollen", v: 18 },
  petals: { name: "Petals", move: true, dens: true, old: "pollen", v: 12 }, bees: { name: "Bees", move: true, dens: true, old: "pollen", v: 16 },
};
const TEXT_ANIMS = ["none", "shine", "spot", "glint"];
const FX_PARTS = ["names", "text", "chans", "heads"], FX_USES = ["app", "panels", "rail", "accent", "text", "box"];
const FX_MODES = ["full", "calm", "off"];
const MAX_STOPS = 10;
const fxInt = (v, lo, hi, d) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const evenPos = (n) => Array.from({ length: n }, (_, i) => Math.round((i * 100) / (n - 1)));
// positions: one per stop, 0-100, never decreasing (a lower one is raised to the one before, as CSS does);
// null when they are the even spacing anyway
function normPos(p, n) {
  if (!Array.isArray(p) || p.length !== n) return null;
  const out = [];
  let last = 0;
  for (const v of p) { const x = fxInt(v, 0, 100, NaN); if (Number.isNaN(x)) return null; last = Math.max(last, x); out.push(last); }
  const ev = evenPos(n);
  return out.every((x, i) => x === ev[i]) ? null : out;
}
function normGrad(g) {
  if (!g || typeof g !== "object" || !Array.isArray(g.stops)) return null;
  const stops = g.stops.filter(isHex).slice(0, MAX_STOPS).map((s) => s.toLowerCase());
  if (stops.length < 2) return null;
  return {
    stops, deg: (Math.round(fxInt(g.deg, 0, 359, 135) / 2) * 2) % 360,
    type: GRAD_TYPES.includes(g.type) ? g.type : "linear", anim: GRAD_ANIMS.includes(g.anim) ? g.anim : "none",
    speed: fxInt(g.speed, 1, 10, 4), vis: fxInt(g.vis, 5, 100, 40), pos: normPos(g.pos, stops.length),
  };
}
const PAT_DEFAULT = { c: "", size: 100, dens: 100, op: 100, mot: "" };
function normPat(p, sky) {
  p = p && typeof p === "object" ? p : {};
  let mot = p.mot === "still" || p.mot === "move" ? p.mot : "";
  if (own(SKY, sky) && mot === (SKY[sky].move ? "move" : "still")) mot = ""; // the pattern's own anyway
  return { c: isHex(p.c) ? p.c.toLowerCase() : "", size: fxInt(p.size, 50, 200, 100), dens: fxInt(p.dens, 50, 200, 100), op: fxInt(p.op, 10, 200, 100), mot };
}
const patDefault = (p) => !p.c && p.size === 100 && p.dens === 100 && p.op === 100 && !p.mot;
const fxOn = (f) => (f.glow.s > 0 && FX_PARTS.some((p) => f.glow[p])) || f.bg || f.ac || f.sky !== "none" || f.shimmer || f.pulse || f.hover ||
  f.mt || (f.ta && f.ta !== "none") || f.pop || f.popMsg || FX_SIDE.some((k) => f[k]) || FX_MEM.some((k) => f[k]);
// the channel list's options (18 Nov): in fx only while on (so effects without them are exactly what they were),
// stored as fx3 on custom themes, share code v2 bits 8 / 16 / 32 / 64 of the third byte. cardsL: the cards slide
// to the left (only with cards; kept in keep.cardsL while the cards are off)
const FX_SIDE = ["cards", "sideClear", "sideCard", "cardsL"];
// their fine-tuning (18 Nov, cardplus): fx.cl = {key: value}, only the values that differ from the default, kept
// while their switch is off (so turning it on again brings them back). [key, min, max, default (null: automatic),
// the switch it belongs to, (only while this other switch is off)]. Stored as fx4 on custom themes; share code:
// bit 128 of the v2 layout's third byte, then the values of the switches that are on (clBytes).
//   glass card: tilt (% of the lean: 100 = at most 2.5° up/down and 5° sideways, 0 = none), gBlur (px; automatic:
//     the theme's glass blur, or 12), gFill (% of the sidebar's colour in the glass; with see-through on, "clear"
//     decides it), gTint (% of the accent in the glass), gRad (corners, px), gGap (margin from the window's edges,
//     px), gRim (% of the rim highlight);
//   cards: slide (px), slideS (slide speed 1-10: 600 ms … 90 ms, 6 = 0.2 s), knock (% of the squash, 0 = none),
//     noChip (1: no chips), chipN / chipS (% of the chips' number / size), cRad (corners, px), cPad (room above and
//     below the name, px), cGap (space between cards, px), cTint (% of the accent wash; never past 4.5:1 text);
//   see-through: clear (% that goes: 100 = fully clear, 0 = solid).
const CL = [
  ["tilt", 0, 200, 100, "sideCard"], ["gBlur", 0, 40, null, "sideCard"], ["gFill", 0, 100, 60, "sideCard", "sideClear"], ["gTint", 0, 50, 0, "sideCard"],
  ["gRad", 0, 28, 14, "sideCard"], ["gGap", 0, 24, 10, "sideCard"], ["gRim", 0, 200, 100, "sideCard"],
  ["slide", 0, 24, 8, "cards"], ["slideS", 1, 10, 6, "cards"], ["knock", 0, 200, 100, "cards"], ["noChip", 0, 1, 0, "cards"],
  ["chipN", 25, 250, 100, "cards", "noChip"], ["chipS", 50, 250, 100, "cards", "noChip"],
  ["cRad", 0, 20, 9, "cards"], ["cPad", 2, 14, 6, "cards"], ["cGap", 0, 16, 4, "cards"], ["cTint", 0, 200, 100, "cards"],
  ["clear", 0, 100, 100, "sideClear"],
];
const CL_DEF = Object.fromEntries(CL.map(([k, , , d]) => [k, d]));
// The member list (18 Nov, memberfx) gets the same three effects with switches of its own (fx.memCards, memClear,
// memCard: only there when on) and fine-tuning of its own (fx.ml): CL's values for those switches, plus right (1: the
// cards slide to the right; by default they slide left, away from the window's edge, since the panel is on the right).
// Stored as fx5 on custom themes (switches and fine-tuning, also while the effects are off); share code: bit 23 of the
// fine-tuning's flags (bit 128 of the v2 third byte is set for it), then [switches (1 cards, 2 see-through, 4 glass
// card)], then the member list's fine-tuning as clBytes does it. Only while a member switch is on.
const FX_MEM = ["memCards", "memClear", "memCard"];
const MEM_SW = { cards: "memCards", sideClear: "memClear", sideCard: "memCard" };
const ML = [...CL.map(([k, lo, hi, d, sw, not]) => [k, lo, hi, d, MEM_SW[sw], not && (MEM_SW[not] || not)]), ["right", 0, 1, 0, "memCards"]];
const ML_DEF = Object.fromEntries(ML.map(([k, , , d]) => [k, d]));
const SLIDE_MS = [600, 450, 350, 290, 240, 200, 165, 135, 110, 90];
// → only the valid values that aren't the default, or null (T: CL, or ML for the member list)
function normCl(c, T = CL) {
  if (!c || typeof c !== "object") return null;
  const o = {};
  for (const [k, lo, hi, d] of T) { const v = fxInt(c[k], lo, hi, NaN); if (!Number.isNaN(v) && v !== d) o[k] = v; }
  return Object.keys(o).length ? o : null;
}
// the values that show (their switch on, and the one that hides them off): what a share code carries
function clShown(fx, T = CL, key = "cl") {
  if (!fx || !fx[key]) return null;
  const c = fx[key], o = {};
  for (const [k, , , , sw, not] of T) if (k in c && fx[sw] && !(not && (not === "noChip" ? c.noChip : fx[not]))) o[k] = c[k];
  return Object.keys(o).length ? o : null;
}
// every value, defaults filled in (the stylesheet and the editor)
const clAll = (fx) => ({ ...CL_DEF, ...(fx && fx.cl) });
const mlAll = (fx) => ({ ...ML_DEF, ...(fx && fx.ml) });
const mlShown = (fx) => clShown(fx, ML, "ml");
function normFx(o) {
  if (!o || typeof o !== "object") return null;
  const gl = o.glow && typeof o.glow === "object" ? o.glow : {}, u = o.use && typeof o.use === "object" ? o.use : {};
  const glow = { c: isHex(gl.c) ? gl.c.toLowerCase() : "", s: fxInt(gl.s, 0, 100, 0) };
  for (const p of FX_PARTS) glow[p] = gl[p] === true;
  const use = {};
  for (const k of FX_USES) use[k] = u[k] === true;
  const sky = SKIES.includes(o.sky) ? o.sky : "none";
  const fx = { glow, bg: normGrad(o.bg), ac: normGrad(o.ac), use, glass: fxInt(o.glass, 0, 24, 0), sky,
    shimmer: o.shimmer === true, pulse: o.pulse === true, hover: o.hover === true, speed: fxInt(o.speed, 1, 10, 5),
    pat: normPat(o.pat, sky), mt: normGrad(o.mt), ta: TEXT_ANIMS.includes(o.ta) ? o.ta : "none", tai: fxInt(o.tai, 4, 20, 8),
    pop: o.pop === true, popMsg: o.popMsg === true };
  for (const k of FX_SIDE) if (o[k] === true && (k !== "cardsL" || o.cards === true)) fx[k] = true;
  const cl = normCl(o.cl);
  if (cl) fx.cl = cl; // (their fine-tuning: never an effect on its own)
  for (const k of FX_MEM) if (o[k] === true) fx[k] = true; // the member list's (memberfx)
  const ml = normCl(o.ml, ML);
  if (ml) fx.ml = ml;
  return fxOn(fx) ? fx : null;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
// what a Hive from 17 Nov keeps of fx (its normFx gives exactly this back): up to 5 stops (picked
// evenly from more), no positions, the nearest of its patterns
const down5 = (s) => (s.length <= 5 ? s.slice() : [0, 1, 2, 3, 4].map((i) => s[Math.round((i * (s.length - 1)) / 4)]));
const oldGrad = (g) => g && { stops: down5(g.stops), deg: g.deg, type: g.type, anim: g.anim, speed: g.speed, vis: g.vis };
const oldSky = (s) => (SKIES1.includes(s) ? s : SKY[s].old);
function fxOld(fx) {
  if (!fx) return null;
  const o = { glow: { ...fx.glow }, bg: oldGrad(fx.bg), ac: oldGrad(fx.ac), use: { ...fx.use }, glass: fx.glass, sky: oldSky(fx.sky),
    shimmer: fx.shimmer, pulse: fx.pulse, hover: fx.hover, speed: fx.speed };
  return fxOn(o) ? o : null;
}
// can a Hive from 17 Nov show all of it (share code v1)?
const isV1 = (fx) => [fx.bg, fx.ac].every((g) => !g || (g.stops.length <= 5 && !g.pos)) && SKIES1.includes(fx.sky) &&
  (fx.sky === "none" || patDefault(fx.pat)) && !fx.mt && fx.ta === "none" && !fx.pop && !fx.popMsg && !FX_SIDE.some((k) => fx[k]) && !FX_MEM.some((k) => fx[k]);
// Values kept while a switch is off, so turning it on again brings them back: keep = {fx (everything,
// while effects are off), bg, ac, mt (a gradient that is off), glowC (the glow colour while "same as the
// accent"), patC (the pattern colour while "from the theme"), sky (the pattern while None)}. Only what is
// off right now is kept.
function normKeep(k, fx) {
  if (!k || typeof k !== "object") return null;
  const o = {};
  if (!fx) { fx = normFx(k.fx); if (!fx) return null; o.fx = fx; }
  for (const g of ["bg", "ac", "mt"]) if (!fx[g]) { const n = normGrad(k[g]); if (n) o[g] = n; }
  if (!fx.glow.c && isHex(k.glowC)) o.glowC = k.glowC.toLowerCase();
  if (!(fx.pat && fx.pat.c) && isHex(k.patC)) o.patC = k.patC.toLowerCase();
  if (fx.sky === "none" && own(SKY, k.sky)) o.sky = k.sky;
  if (!fx.cards && k.cardsL === true) o.cardsL = true; // (the cards' direction while they are off)
  return Object.keys(o).length ? o : null;
}
// prefs.themes[i].fx2: what fxOld leaves out (more stops, positions, newer patterns and their options,
// message text, text animation, pop) and the kept values; null when there's none of it. Always written,
// so a theme without the key was saved by an older Hive (app.js applySynced keeps this device's).
// (kfx: the effects the kept values belong to, when the channel list's options are all there is: fx is null then)
function fxExt(fx, keep, kfx = fx) {
  const o = {};
  if (fx) {
    for (const k of ["bg", "ac"]) if (fx[k] && (fx[k].stops.length > 5 || fx[k].pos)) o[k] = { stops: fx[k].stops.slice(), pos: fx[k].pos && fx[k].pos.slice() };
    if (!SKIES1.includes(fx.sky)) o.sky = fx.sky;
    if (!patDefault(fx.pat)) o.pat = { ...fx.pat };
    if (fx.mt) o.mt = clone(fx.mt);
    if (fx.ta !== "none") o.ta = fx.ta;
    if (fx.tai !== 8) o.tai = fx.tai;
    if (fx.pop) o.pop = true;
    if (fx.popMsg) o.popMsg = true;
    if (!fxOld(fx)) o.solo = clone(fx); // only newer effects: fx itself is null for older Hives
  }
  const k = normKeep(keep, kfx);
  if (k && k.fx && k.fx.cl) { k.fx = { ...k.fx }; delete k.fx.cl; } // (kept in fx4: an older Hive would drop it from here)
  if (k && k.fx && hasMem(k.fx)) { k.fx = { ...k.fx }; for (const m of [...FX_MEM, "ml"]) delete k.fx[m]; } // (and in fx5)
  if (k) o.keep = k;
  return Object.keys(o).length ? o : null;
}
// prefs.themes[i].fx3: the channel list's options {cards, sideClear, sideCard: true} (only those on), or null.
// Always written, like fx2: a Hive from before 18 Nov saves a theme without it, and app.js applySynced puts
// this device's back. Kept apart from fx2 because that Hive rewrites fx2 (and its solo) from what it knows.
const sideOf = (fx) => { const o = {}; if (fx) for (const k of FX_SIDE) if (fx[k]) o[k] = true; return Object.keys(o).length ? o : null; };
const noSide = (fx) => { if (!fx) return null; const o = { ...fx }; for (const k of [...FX_SIDE, ...FX_MEM]) delete o[k]; delete o.cl; delete o.ml; return normFx(o); };
// prefs.themes[i].fx4: the channel list's fine-tuning (fx.cl), or null; while the effects are off, that of the kept
// effects (keep.fx: an older Hive rewrites fx2 and drops it there, so it lives here). Always written, like fx3: a
// Hive from before it saves a theme without it, and app.js applySynced puts this device's back.
const clOf = (fx) => (fx && fx.cl ? { ...fx.cl } : null);
// prefs.themes[i].fx5: the member list's switches and fine-tuning {memCards?, memClear?, memCard?: true, ml?}, or null;
// while the effects are off, those of the kept effects. Always written, like fx3 and fx4 (an older Hive drops it;
// app.js applySynced puts this device's back).
const memOf = (fx) => { if (!fx) return null; const o = {}; for (const k of FX_MEM) if (fx[k]) o[k] = true; if (fx.ml) o.ml = { ...fx.ml }; return Object.keys(o).length ? o : null; };
// effects that are only the lists as cards, on side panels that are at most solid floating cards (the card themes: no
// glass blur, see-through, glow, backdrop or animation beyond the slide and the lean); Settings shows them as "cards"
// instead of "✨ effects"
const solidCard = (o) => o.gBlur === 0 && o.gFill === 100;
const fxCardsOnly = (fx) => !!fx && !noSide(fx) && !fx.sideClear && !fx.memClear &&
  (!fx.sideCard || solidCard(clAll(fx))) && (!fx.memCard || solidCard(mlAll(fx)));
const hasMem = (f) => !!f && typeof f === "object" && (FX_MEM.some((k) => k in f) || "ml" in f);
// fx (17 Nov format, or the whole thing), fx2 and fx3 → the effects. When an older Hive changed something
// fx2 extends (other colours, another pattern), its change wins and that part of fx2 is dropped. fx3 adds the
// channel list's options; with no other effects it is the effects alone, unless the theme's effects were
// turned off (fx2 then keeps them: keep.fx)
function joinFx(f, x, y, z, w) {
  const fx = joinFx1(f, x, y, w), cl = normCl(z);
  // fx4: the fine-tuning, unless the effects handed in have their own
  return fx && cl && !(f && typeof f === "object" && "cl" in f) ? normFx({ ...fx, cl }) : fx;
}
function joinFx1(f, x, y, w) {
  const fx = joinFx0(f, x);
  const f2 = f && typeof f === "object" ? f : {};
  const add = {};
  if (y && typeof y === "object") for (const k of FX_SIDE) if (!(k in f2) && y[k] === true) add[k] = true;
  // fx5: the member list's switches and fine-tuning, unless the effects handed in have their own
  if (w && typeof w === "object" && !hasMem(f2)) { for (const k of FX_MEM) if (w[k] === true) add[k] = true; const ml = normCl(w.ml, ML); if (ml) add.ml = ml; }
  if (!Object.keys(add).length) return fx;
  if (fx) return normFx({ ...fx, ...add });
  const off = x && typeof x === "object" && (x.solo || (x.keep && typeof x.keep === "object" && x.keep.fx));
  return f == null && !off ? normFx(add) : null;
}
function joinFx0(f, x) {
  const fx = normFx(f);
  if (!x || typeof x !== "object") return fx;
  if (!fx) return f == null && x.solo ? normFx(x.solo) : null;
  for (const k of ["bg", "ac"]) {
    const g = fx[k], e = x[k];
    if (g && !g.pos && g.stops.length <= 5 && e && typeof e === "object") {
      const full = normGrad({ ...g, stops: e.stops, pos: e.pos });
      if (full && JSON.stringify(down5(full.stops)) === JSON.stringify(g.stops)) fx[k] = full;
    }
  }
  if (own(SKY, x.sky) && SKY[x.sky].old && SKY[x.sky].old === fx.sky) fx.sky = x.sky;
  const f2 = f && typeof f === "object" ? f : {};
  for (const k of ["pat", "mt", "ta", "tai", "pop", "popMsg"]) if (!(k in f2) && k in x) fx[k] = x[k];
  return normFx(fx);
}
// a custom theme's effects and kept values
const themeFx = (th) => (th ? joinFx(th.fx, th.fx2, th.fx3, th.fx4, th.fx5) : null);
const themeKeep = (th) => {
  const k = th && th.fx2 && th.fx2.keep ? clone(th.fx2.keep) : null;
  if (k && k.fx && typeof k.fx === "object" && !k.fx.cl && normCl(th.fx4)) k.fx.cl = normCl(th.fx4); // (effects off: their fine-tuning is in fx4)
  if (k && k.fx && typeof k.fx === "object" && !hasMem(k.fx) && memOf(normFx({ hover: true, ...th.fx5 }))) k.fx = normFx({ ...k.fx, ...memOf(normFx({ hover: true, ...th.fx5 })) }) || k.fx; // (and the member list's in fx5)
  return k;
};

// a gradient as CSS (the stops are #rrggbb from normGrad)
function fxGradCss(g, stops) {
  const c = stops || g.stops, p = g.pos;
  if (!p) {
    const s = c.join(", ");
    if (g.type === "radial") return `radial-gradient(circle at 50% 50%, ${s})`;
    if (g.type === "conic") return `conic-gradient(from ${g.deg}deg at 50% 50%, ${s}, ${c[0]})`;
    return `linear-gradient(${g.deg}deg, ${s})`;
  }
  const s = c.map((x, i) => `${x} ${p[i]}%`).join(", ");
  if (g.type === "radial") return `radial-gradient(circle at 50% 50%, ${s})`;
  // around a circle: the positions fill n-1 of n parts, the last part blends back to the first colour
  if (g.type === "conic") { const n = c.length; return `conic-gradient(from ${g.deg}deg at 50% 50%, ${c.map((x, i) => `${x} ${+(p[i] * (n - 1) / n).toFixed(2)}%`).join(", ")}, ${c[0]} 100%)`; }
  return `linear-gradient(${g.deg}deg, ${s})`;
}
// the stops twice over, for a background twice as wide that flows by one width and loops without a seam.
// With positions: they fill n-1 of n parts of each half, the rest blends back to the first colour.
function fxFlow(deg, s, pos) {
  if (!pos) return `linear-gradient(${deg}deg, ${[...s, ...s, s[0]].join(", ")})`;
  const n = s.length, q = pos.map((p) => (p / 100) * (n - 1) / n), last = q[n - 1];
  const c0 = mix(s[n - 1], s[0], (1 - last) / (q[0] + 1 - last)); // the colour where one half meets the next
  const at = (x) => +(x * 50).toFixed(2) + "%";
  return `linear-gradient(${deg}deg, ${c0} 0%, ${s.map((x, i) => `${x} ${at(q[i])}`).join(", ")}, ${s.map((x, i) => `${x} ${at(1 + q[i])}`).join(", ")}, ${c0} 100%)`;
}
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

// ---- the newer patterns, and the old ones with options of their own ----
// Every one is a tile (w × h px) of CSS gradients or an SVG built here from numbers and #rrggbb colours.
const f1 = (n) => +n.toFixed(1);
const svgTile = (w, h, body) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}") 0 0 / ${w}px ${h}px`;
// dots as radial gradients at % of a tile of side T, every layer tiled
function fxSpecks(n, seed, col, alpha, big, T, soft) {
  const r = fxRand(seed), out = [];
  for (let i = 0; i < n; i++) {
    const x = (4 + r() * 92).toFixed(1), y = (4 + r() * 92).toFixed(1), rad = f1((0.6 + r() * 1.1) * big), a = (alpha * (0.45 + r() * 0.55)).toFixed(2);
    out.push(soft ? `radial-gradient(circle at ${x}% ${y}%, ${rgba(col, a)} 0, ${rgba(col, (a * 0.5).toFixed(2))} ${f1(rad * 1.3)}px, transparent ${f1(rad * 4.5)}px) 0 0 / ${T}px ${T}px`
      : `radial-gradient(circle at ${x}% ${y}%, ${rgba(col, a)} 0, ${rgba(col, a)} ${rad}px, transparent ${f1(rad + 0.9)}px) 0 0 / ${T}px ${T}px`);
  }
  return out.join(", ");
}
// a closed wobbly ring around (cx, cy), smoothed through the midpoints
function fxRing(cx, cy, R, ph) {
  const N = 24, pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * 2 * Math.PI, rr = R * (1 + 0.09 * Math.sin(3 * t + ph[0]) + 0.05 * Math.sin(5 * t + ph[1]));
    pts.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]);
  }
  const mid = (a, b) => `${f1((a[0] + b[0]) / 2)} ${f1((a[1] + b[1]) / 2)}`;
  let d = "M" + mid(pts[N - 1], pts[0]);
  for (let i = 0; i < N; i++) d += `Q${f1(pts[i][0])} ${f1(pts[i][1])} ${mid(pts[i], pts[(i + 1) % N])}`;
  return d + "Z";
}
// the flat picture of the synthwave floor, for previews (the page tilts a grid in 3D instead)
function fxHorizonFlat(col, a) {
  let d = "";
  for (let i = -14; i <= 14; i++) d += `M200 52L${200 + i * 34} 200`;
  for (let j = 1; j <= 9; j++) { const y = f1(52 + 148 * (j / 9) ** 2); d += `M0 ${y}H400`; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200" preserveAspectRatio="none"><path d="${d}M0 52H400" fill="none" stroke="${col}" stroke-opacity="${a}" stroke-width="1.4"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 50% 100% / 100% 100% no-repeat`;
}
// the largest opacity (up to a) of colours cols at which text keeps 4.5:1 over every ground (the backdrop as the
// veil leaves it) and muted text 3:1 over the theme's background. (The veil already took the muted text's
// margin over the brightest part of a gradient; thin lines and specks over it would otherwise vanish.)
function patAlpha(cols, a, grounds, t) {
  const ok = (x) => cols.every((c) => grounds.every((g) => contrast(t.text, mix(g, c, x)) >= 4.5) && contrast(t.muted, mix(t.bg, c, x)) >= 3);
  if (ok(Math.min(1, a))) return Math.min(1, a);
  let lo = 0, hi = Math.min(1, a);
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return Math.max(0.02, Math.floor(lo * 100) / 100);
}
// pattern sky with options p in tokens t over grounds → {img, w, h, dir: [dx, dy], tw (twinkles), hz, pv, cols, a}
function fxPattern(sky, p, t, grounds) {
  const k = p.size / 100, d = p.dens / 100, dk = t.dark;
  const ink2 = dk ? t.text : mix(t.text, t.accent, 0.4);
  const DEF = {
    stars: [ink2, 0.75, 0.35], comb: [t.accent, 0.16, 0.22], pollen: [mix(t.accent, "#ffffff", 0.25), 0.55, 0.5], grid: [t.accent, 0.13, 0.16],
    horizon: [t.accent, 0.45, 0.4], dots: [mix(t.accent, t.text, 0.35), 0.2, 0.2], stripes: [t.accent, 0.07, 0.08], waves: [mix(t.accent, t.text, 0.35), 0.18, 0.2],
    bubbles: [ink2, 0.32, 0.35], fireflies: [mix(t.accent, "#fff2a8", 0.55), 0.85, 0.7], rain: [ink2, 0.3, 0.3], snow: [ink2, 0.7, 0.45],
    circuit: [t.accent, 0.24, 0.26], topo: [mix(t.accent, t.text, 0.35), 0.16, 0.2], confetti: [t.accent, 0.6, 0.7],
    petals: [mix(t.accent, "#ff8fc8", 0.55), 0.5, 0.55], bees: [mix(t.accent, "#f5b800", 0.65), 0.75, 0.8],
  }[sky];
  const col = p.c || DEF[0];
  let cols = [col];
  if (sky === "confetti") cols = p.c ? [col, mix(col, "#ffffff", 0.35), mix(col, "#000000", 0.3)] : [col, mix(col, "#ff4fa3", 0.6), mix(col, "#3ec8ff", 0.6), mix(col, "#ffd23f", 0.6), mix(col, "#5be37d", 0.6)];
  if (sky === "petals") cols = [col, mix(col, "#ffd23f", 0.6)];
  if (sky === "bees") cols = [col, mix(col, "#000000", 0.72), mix(col, "#ffffff", 0.65)];
  const a = patAlpha(cols, (dk ? DEF[1] : DEF[2]) * (p.op / 100), grounds, t), A = a.toFixed(2);
  const c = rgba(col, A), r = fxRand(7 + SKIES.indexOf(sky) * 13), R = (lo, hi) => lo + r() * (hi - lo);
  const out = { w: 0, h: 0, dir: [0, 0], tw: false, hz: false, pv: "", cols, a };
  const tile = (w, h) => { out.w = w; out.h = h; };
  const lines = (w, px) => `linear-gradient(${c} ${px}px, transparent ${px}px) 0 0 / ${w}px ${w}px, linear-gradient(90deg, ${c} ${px}px, transparent ${px}px) 0 0 / ${w}px ${w}px`;
  let T, body = "";
  switch (sky) {
    case "stars": T = Math.round(420 * k); tile(T, T); out.tw = true;
      out.img = fxSpecks(Math.max(4, Math.round(16 * d)), 7, col, a, k, T) + ", " + fxSpecks(Math.max(3, Math.round(10 * d)), 31, col, Math.min(1, a * 1.2), k, Math.round(530 * k)); break;
    case "pollen": T = Math.round(260 * k); tile(T, T); out.dir = [0, -1];
      out.img = fxSpecks(Math.max(3, Math.round(9 * d)), 53, col, a, 1.7 * k, T); break;
    case "comb": { const w = f1(34.64 * k), h = f1(60 * k), s = 20 * k, m = f1(w / 2);
      tile(w, h); out.dir = [1, 1];
      out.img = svgTile(w, h, `<path d="M${m} 0V${f1(s / 2)}L${w} ${f1(s)}V${f1(2 * s)}L${m} ${f1(2.5 * s)}V${h}M${m} ${f1(2.5 * s)}L0 ${f1(2 * s)}V${f1(s)}L${m} ${f1(s / 2)}" fill="none" stroke="${col}" stroke-opacity="${A}" stroke-width="1.2"/>`); break; }
    case "grid": T = Math.round(40 * k); tile(T, T); out.dir = [1, 1]; out.img = lines(T, 1); break;
    case "horizon": T = Math.round(80 * k); tile(T, T); out.dir = [0, 1]; out.hz = true; out.pv = fxHorizonFlat(col, A);
      // the floor is tilted: lines across get thicker, or they would thin away to nothing
      out.img = `linear-gradient(${c} 5px, transparent 5px) 0 0 / ${T}px ${T}px, linear-gradient(90deg, ${c} 2px, transparent 2px) 0 0 / ${T}px ${T}px`; break;
    case "dots": { T = Math.round(24 * k); tile(T, T); out.dir = [1, 1]; const rd = f1(1.7 * k);
      const dot = `radial-gradient(circle, ${c} 0 ${rd}px, transparent ${f1(rd + 0.8)}px)`;
      out.img = `${dot} 0 0 / ${T}px ${T}px, ${dot} ${T / 2}px ${T / 2}px / ${T}px ${T}px`; break; }
    case "stripes": T = Math.round(30 * k); tile(T, T); out.dir = [1, 0];
      out.img = `linear-gradient(45deg, ${c} 0 6%, transparent 6% 50%, ${c} 50% 56%, transparent 56%) 0 0 / ${T}px ${T}px`; break;
    case "waves": { const w = Math.round(90 * k), h = Math.round(28 * k), am = f1(h * 0.32); tile(w, h); out.dir = [1, 0];
      out.img = svgTile(w, h, `<path d="M0 ${h / 2}Q${f1(w / 4)} ${f1(h / 2 - am)} ${w / 2} ${h / 2}T${w} ${h / 2}" fill="none" stroke="${col}" stroke-opacity="${A}" stroke-width="1.3"/>`); break; }
    case "bubbles": T = Math.round(200 * k); tile(T, T); out.dir = [0, -1];
      for (let i = 0, n = Math.max(2, Math.round(7 * d)); i < n; i++) {
        const rad = R(4, 15) * k, x = f1(R(rad + 1, T - rad - 1)), y = f1(R(rad + 1, T - rad - 1)), q = f1(rad);
        body += `<circle cx="${x}" cy="${y}" r="${q}"/><path d="M${f1(x - rad * 0.55)} ${f1(y - rad * 0.2)}A${f1(rad * 0.6)} ${f1(rad * 0.6)} 0 0 1 ${f1(x - rad * 0.15)} ${f1(y - rad * 0.6)}"/>`;
      }
      out.img = svgTile(T, T, `<g fill="none" stroke="${col}" stroke-opacity="${A}" stroke-width="1.2">${body}</g>`); break;
    case "fireflies": T = Math.round(280 * k); tile(T, T); out.dir = [1, -1]; out.tw = true;
      out.img = fxSpecks(Math.max(2, Math.round(9 * d)), 71, col, a, 1.6 * k, T, true); break;
    case "rain": T = Math.round(150 * k); tile(T, T); out.dir = [0, 1];
      for (let i = 0, n = Math.max(3, Math.round(16 * d)); i < n; i++) { const L = R(10, 18) * k; body += `M${f1(R(3, T - 1))} ${f1(R(0, T - L))}l${f1(-2.5 * k)} ${f1(L)}`; }
      out.img = svgTile(T, T, `<path d="${body}" stroke="${col}" stroke-opacity="${A}" stroke-width="1.1" stroke-linecap="round"/>`); break;
    case "snow": T = Math.round(220 * k); tile(T, T); out.dir = [0, 1];
      for (let i = 0, n = Math.max(3, Math.round(16 * d)); i < n; i++) { const q = R(0.9, 2.7) * k; body += `<circle cx="${f1(R(q, T - q))}" cy="${f1(R(q, T - q))}" r="${f1(q)}" fill-opacity="${(a * R(0.5, 1)).toFixed(2)}"/>`; }
      out.img = svgTile(T, T, `<g fill="${col}">${body}</g>`); break;
    case "circuit": { T = Math.round(160 * k); tile(T, T); out.dir = [1, 1]; const g = 10 * k, cl = (v) => f1(Math.min(T - g / 2, Math.max(g / 2, v)));
      let dots = "";
      for (let i = 0, n = Math.max(2, Math.round(6 * d)); i < n; i++) {
        let x = g * (1 + Math.floor(R(0, T / g - 2))), y = g * (1 + Math.floor(R(0, T / g - 2)));
        const sx = r() < 0.5 ? -1 : 1, sy = r() < 0.5 ? -1 : 1;
        dots += `<circle cx="${cl(x)}" cy="${cl(y)}" r="${f1(2 * k)}" fill="${col}"/>`;
        let p = `M${cl(x)} ${cl(y)}`;
        x += sx * g * (1 + Math.floor(R(0, 4))); p += `L${cl(x)} ${cl(y)}`;
        const dd = g * (1 + Math.floor(R(0, 2))); x += sx * dd; y += sy * dd; p += `L${cl(x)} ${cl(y)}`;
        x += sx * g * (1 + Math.floor(R(0, 3))); p += `L${cl(x)} ${cl(y)}`;
        body += p;
        dots += `<circle cx="${cl(x)}" cy="${cl(y)}" r="${f1(2.2 * k)}" fill="none"/>`;
      }
      out.img = svgTile(T, T, `<g stroke="${col}" stroke-opacity="${A}" fill-opacity="${A}" stroke-width="1.2"><path d="${body}" fill="none"/>${dots}</g>`); break; }
    case "topo": { T = Math.round(240 * k); tile(T, T); out.dir = [1, 1]; const st = 13 * k;
      for (let R0 = 10 * k; R0 < T * 0.42; R0 += st) body += fxRing(T / 2, T / 2, R0, [R(0, 6), R(0, 6)]);
      const rings = [];
      for (let R0 = 8 * k; R0 < T * 0.22; R0 += st) rings.push([R0, R(0, 6), R(0, 6)]);
      for (const [cx, cy] of [[0, 0], [T, 0], [0, T], [T, T]]) for (const [R0, p1, p2] of rings) body += fxRing(cx, cy, R0, [p1, p2]);
      out.img = svgTile(T, T, `<path d="${body}" fill="none" stroke="${col}" stroke-opacity="${A}" stroke-width="1"/>`); break; }
    case "confetti": T = Math.round(220 * k); tile(T, T); out.dir = [0, 1];
      for (let i = 0, n = Math.max(3, Math.round(16 * d)); i < n; i++) {
        body += `<rect x="${f1(-1.5 * k)}" y="${f1(-3.5 * k)}" width="${f1(3 * k)}" height="${f1(7 * k)}" rx="0.6" fill="${cols[i % cols.length]}" transform="translate(${f1(R(6, T - 6))} ${f1(R(6, T - 6))}) rotate(${Math.round(R(0, 180))})"/>`;
      }
      out.img = svgTile(T, T, `<g fill-opacity="${A}">${body}</g>`); break;
    case "petals": { T = Math.round(240 * k); tile(T, T); out.dir = [1, 1]; const pe = (rot) => `<ellipse cx="0" cy="${f1(-4 * k)}" rx="${f1(2.6 * k)}" ry="${f1(4.2 * k)}" transform="rotate(${rot})"/>`;
      for (let i = 0, n = Math.max(2, Math.round(5 * d)); i < n; i++) {
        const x = f1(R(12 * k, T - 12 * k)), y = f1(R(12 * k, T - 12 * k)), ph = Math.round(R(0, 72));
        body += `<g transform="translate(${x} ${y})">${[0, 1, 2, 3, 4].map((j) => pe(ph + j * 72)).join("")}<circle r="${f1(1.8 * k)}" fill="${cols[1]}"/></g>`;
        body += `<g transform="translate(${f1(R(8, T - 8))} ${f1(R(8, T - 8))})">${pe(Math.round(R(0, 360)))}</g>`;
      }
      out.img = svgTile(T, T, `<g fill="${col}" fill-opacity="${A}">${body}</g>`); break; }
    case "bees": { T = Math.round(300 * k); tile(T, T); out.dir = [1, 0]; const [, dark, wing] = cols;
      for (let i = 0, n = Math.max(1, Math.round(4 * d)); i < n; i++) {
        const x = f1(R(64 * k, T - 22 * k)), y = f1(R(22 * k, T - 22 * k)), tilt = Math.round(R(-12, 12));
        body += `<g transform="translate(${x} ${y}) rotate(${tilt}) scale(${f1(1.7 * k)})">` +
          `<path d="M-9 1q-7-6-14 0t-14 0" fill="none" stroke="${col}" stroke-opacity="${(a * 0.5).toFixed(2)}" stroke-dasharray="2 3"/>` +
          `<ellipse cx="-1" cy="-5" rx="3.2" ry="4.6" fill="${wing}" fill-opacity="${(a * 0.7).toFixed(2)}" transform="rotate(-20 -1 -5)"/>` +
          `<ellipse cx="2.5" cy="-4.5" rx="2.6" ry="4" fill="${wing}" fill-opacity="${(a * 0.7).toFixed(2)}" transform="rotate(15 2.5 -4.5)"/>` +
          `<ellipse rx="6.5" ry="4.2" fill="${col}" fill-opacity="${A}"/>` +
          `<path d="M-2.2-3.9v7.8M1.6-3.9v7.8" stroke="${dark}" stroke-opacity="${A}" stroke-width="1.5"/>` +
          `<circle cx="7" cy="-.5" r="2.3" fill="${dark}" fill-opacity="${A}"/></g>`;
      }
      out.img = svgTile(T, T, body); break; }
  }
  return out;
}
// the classes and custom properties of effects fx in tokens t. back: false leaves out the backdrop
// (a background picture of your own is showing instead)
const FX_CLASSES = ["fx", "fx-move", "fx-glow-names", "fx-glow-text", "fx-glow-chans", "fx-glow-heads", "fx-hover", "fx-bgl", "fx-bgg",
  "fx-bg-drift", "fx-bg-rotate", "fx-sky-stars", "fx-sky-comb", "fx-sky-pollen", "fx-see", "fx-glass", "fx-rail", "fx-rail-move",
  "fx-ac", "fx-txt", "fx-box", "fx-ac-move", "fx-shimmer", "fx-pulse",
  "fx-sky-x", "fx-sky-dr", "fx-sky-tw", "fx-sky-hz", "fx-mt", "fx-mt-move", "fx-ta-shine", "fx-ta-spot", "fx-ta-glint", "fx-pop", "fx-popmsg",
  "fx-bg1", "fx-detail", "fx-cards", "fx-cards-l", "fx-clear", "fx-scard", "fx-scard-nb",
  "fxm-cards", "fxm-cards-r", "fxm-clear", "fxm-scard", "fxm-scard-nb"];
const FX_PROPS = ["--fx-k", "--fx-glow", "--fx-glow-r", "--fx-glow-t", "--fx-glow-rt", "--fx-halo", "--fx-bg", "--fx-bg-dur", "--fx-veil",
  "--fx-sky2", "--fx-see-rail", "--fx-see-side", "--fx-see-bg", "--fx-glass", "--fx-rail", "--fx-rail-dur", "--fx-ac", "--fx-txt",
  "--fx-boxg", "--fx-ac-dur", "--fx-shine",
  "--fx-sky-w", "--fx-sky-h", "--fx-sky-tx", "--fx-sky-ty", "--fx-sky-dur", "--fx-sky-pv", "--fx-mt", "--fx-mt-dur", "--fx-tai", "--fx-sheen", "--fx-spark", "--fx-pop",
  "--fx-bgv", "--fx-sky-n",
  "--fx-card", "--fx-card-h", "--fx-card-a", "--fx-card-line", "--fx-card-line-a", "--fx-chunk", "--fx-side-muted", "--fx-scard-bg", "--fx-scard-line", "--fx-scard-blur",
  "--fx-card-r", "--fx-card-py", "--fx-card-gap", "--fx-slide", "--fx-card-m", "--fx-slide-t", "--fx-knock", "--fx-chip-n", "--fx-chip-s", "--fx-clear-bg",
  "--fx-scard-r", "--fx-scard-m", "--fx-scard-rim", "--fx-scard-rim2", "--fx-tilt-k",
  "--fxm-card", "--fxm-card-h", "--fxm-card-a", "--fxm-card-line", "--fxm-card-line-a", "--fxm-chunk", "--fxm-side-muted", "--fxm-scard-bg", "--fxm-scard-line", "--fxm-scard-blur", "--fxm-card-r", "--fxm-card-py", "--fxm-card-gap", "--fxm-slide", "--fxm-card-m", "--fxm-slide-t", "--fxm-knock", "--fxm-chip-n", "--fxm-chip-s", "--fxm-clear-bg", "--fxm-scard-r", "--fxm-scard-m", "--fxm-scard-rim", "--fxm-scard-rim2", "--fxm-tilt-k"];
// drawing hints among those: how style.css draws the same picture more cheaply (one backdrop layer instead of
// two, glass only where it shows, the pattern's steps). Nothing a theme stores; derived from the rest, so an
// older Hive without them shows the same page (tools/theme-codes.test.mjs leaves them out of that check).
const FX_HINTS = { cls: ["fx-bg1", "fx-detail"], props: ["--fx-bgv", "--fx-sky-n"] };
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
    const sh = shade.toFixed(2), veil = `linear-gradient(${rgba(t.bg, sh)}, ${rgba(t.bg, sh)})`;
    const ink2 = t.dark ? t.text : mix(t.text, t.accent, 0.4);
    if (fx.sky !== "none" && !(SKIES1.includes(fx.sky) && patDefault(fx.pat))) {
      // a newer pattern, or an old one with options: one layer over the veil (html::after), moving by transform
      const P = fxPattern(fx.sky, fx.pat, t, samples);
      v["--fx-veil"] = veil;
      v["--fx-sky2"] = P.img;
      v["--fx-sky-w"] = P.w + "px"; v["--fx-sky-h"] = P.h + "px";
      if (P.pv) v["--fx-sky-pv"] = P.pv;
      cls.push("fx-sky-x");
      if (P.hz) cls.push("fx-sky-hz");
      if (fx.pat.mot ? fx.pat.mot === "move" : SKY[fx.sky].move) {
        if (P.dir[0] || P.dir[1]) {
          cls.push("fx-sky-dr");
          v["--fx-sky-tx"] = P.dir[0] * P.w + "px"; v["--fx-sky-ty"] = P.dir[1] * P.h + "px";
          v["--fx-sky-dur"] = Math.max(1.5, (Math.max(P.w, P.h) / (SKY[fx.sky].v || 8)) * k).toFixed(2) + "s";
          // it slides in steps of one pixel (style.css steps()): between steps there is nothing to redraw
          v["--fx-sky-n"] = String(Math.max(1, Math.round(Math.max(Math.abs(P.dir[0]) * P.w, Math.abs(P.dir[1]) * P.h))));
        }
        if (P.tw) cls.push("fx-sky-tw");
      }
      samples = [...samples, ...samples.flatMap((x) => P.cols.map((c) => mix(x, c, P.a)))];
    } else if (fx.sky === "stars") {
      v["--fx-veil"] = `${fxStars(16, 7, ink2, t.dark ? 0.75 : 0.35)} 0 0 / 420px 420px, ${veil}`;
      v["--fx-sky2"] = `${fxStars(10, 31, ink2, t.dark ? 0.9 : 0.45)} 0 0 / 530px 530px`;
    } else if (fx.sky === "comb") v["--fx-veil"] = `${fxComb(t.accent, t.dark ? 0.16 : 0.22)}, ${veil}`;
    else if (fx.sky === "pollen") {
      v["--fx-veil"] = veil;
      v["--fx-sky2"] = `${fxStars(9, 53, mix(t.accent, "#ffffff", 0.25), t.dark ? 0.55 : 0.5, 1.7)} 0 0 / 260px 260px`;
    } else v["--fx-veil"] = veil;
    if (SKIES1.includes(fx.sky) && fx.sky !== "none" && patDefault(fx.pat)) cls.push("fx-sky-" + fx.sky);
    // drawing hints (FX_HINTS). fx-bg1: the veil is plain, so the moving layer gets the gradient already mixed
    // with it (the colours of samples, which the contrast checks use, to the rounding of the veil) and the veil
    // layer is not drawn.
    // fx-detail: something behind the panels and bubbles is sharp enough for a blur to show (a pattern, or two
    // stops of the gradient at almost the same place); without it a blur of the smooth gradient looks the same
    // as none, and style.css leaves glass and bubble blur out
    if (grad && v["--fx-veil"] === veil) { cls.push("fx-bg1"); v["--fx-bgv"] = fxGradCss(fx.bg, fx.bg.stops.map((x) => mix(x, t.bg, +sh))); }
    const bp = grad && fx.bg.pos;
    if (fx.sky !== "none" || (bp && bp.some((x, i) => i > 0 && x - bp[i - 1] < 2))) cls.push("fx-detail");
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
    v["--fx-rail"] = `linear-gradient(${rgba(t.rail, a)}, ${rgba(t.rail, a)}), ${fxFlow(180, s, fx.bg.pos)}`;
    v["--fx-rail-dur"] = 30 * fxK(fx.bg.speed) + "s";
    if (fx.bg.anim !== "none") cls.push("fx-rail-move");
  }
  const readable = (stops) => stops.map((s) => ensure(s, [t.bg, t.panel, t.side, ...samples], 4.5, t.text));
  if (fx.ac) {
    const ac = fx.ac;
    if (fx.use.accent) {
      const away = lum(t.onAccent) > 0.4 ? "#000000" : "#ffffff";
      cls.push("fx-ac");
      v["--fx-ac"] = fxGradCss(ac, ac.stops.map((s) => ensure(s, [t.onAccent], 4.5, away)));
    }
    if (fx.use.text) {
      cls.push("fx-txt");
      v["--fx-txt"] = fxFlow(90, readable(ac.stops), ac.pos);
    }
    if (fx.use.box) { cls.push("fx-box"); v["--fx-boxg"] = fxFlow(90, ac.stops, ac.pos); }
    v["--fx-ac-dur"] = 10 * fxK(ac.speed) + "s";
    if (ac.anim !== "none" && (fx.use.text || fx.use.box)) cls.push("fx-ac-move");
  }
  // the message text in its own gradient (every colour 4.5:1 on every ground, like gradient text)
  if (fx.mt) {
    cls.push("fx-mt");
    v["--fx-mt"] = fxFlow(90, readable(fx.mt.stops), fx.mt.pos);
    v["--fx-mt-dur"] = 12 * fxK(fx.mt.speed) + "s";
    if (fx.mt.anim !== "none") cls.push("fx-mt-move");
  }
  // text animations: a light that sweeps over the text (on dark themes white; on light ones it stays 4.5:1)
  if (fx.ta !== "none") {
    cls.push("fx-ta-" + fx.ta);
    v["--fx-tai"] = fx.tai + "s";
    const sheen = ensure(t.dark ? mix(t.text, "#ffffff", 0.85) : mix(gc, t.text, 0.5), [t.bg, t.panel, t.side, ...samples], 4.5, t.text);
    v["--fx-sheen"] = sheen;
    v["--fx-spark"] = t.dark ? mix(gc, "#ffffff", 0.6) : mix(gc, t.text, 0.25);
  }
  if (fx.pop || fx.popMsg) v["--fx-pop"] = rgba(mix(gc, t.dark ? "#ffffff" : t.text, 0.25), 0.9);
  if (fx.pop) cls.push("fx-pop");
  if (fx.popMsg) cls.push("fx-popmsg");
  if (fx.cards || fx.sideClear || fx.sideCard) Object.assign(v, sideStyle(fx, t, samples, cls));
  if (FX_MEM.some((k) => fx[k])) Object.assign(v, sideStyle(fx, t, samples, cls, LISTS.mem)); // (the member list, memberfx)
  return { cls, v, samples };
}
// The channel list's options (fx.cards, sideClear, sideCard; style.css "the channel list as cards / see-through /
// a glass card"). What is behind the channel names: the sidebar's colour; see-through, the page's background or
// the backdrop (samples); as a glass card, those under 60 % of the sidebar's colour. The cards are a soft wash of
// the accent, as strong as text on them allows (4.5:1, also on the open channel's stronger wash), and the muted
// channel names are pushed toward the text colour until they are 4.5:1 on all of it (--fx-side-muted).
const SCARD_A = 0.6;
// the two lists (memberfx): the channel list (fx.cards, sideClear, sideCard, cardsL; fine-tuning fx.cl; classes fx-…,
// properties --fx-…) and the member list (fx.memCards, memClear, memCard; fine-tuning fx.ml with its direction;
// classes fxm-…, properties --fxm-…). dir: the cards slide the other way (channel list: left; member list: right).
const LISTS = {
  chan: { p: "fx", dirCls: "fx-cards-l", o: clAll, sw: (fx) => ({ cards: !!fx.cards, clear: !!fx.sideClear, card: !!fx.sideCard, dir: !!fx.cardsL }) },
  mem: { p: "fxm", dirCls: "fxm-cards-r", o: mlAll, sw: (fx) => ({ cards: !!fx.memCards, clear: !!fx.memClear, card: !!fx.memCard, dir: !!(fx.memCards && mlAll(fx).right) }) },
};
// the glass card's fill: its colour (the sidebar's, with gTint of the accent) and how much of it (with see-through
// on, what "clear" leaves; else gFill, 60 %)
function scardFill(fx, t, L = LISTS.chan) {
  const o = L.o(fx);
  return { c: o.gTint ? mix(t.side, t.accent, o.gTint / 100) : t.side, a: L.sw(fx).clear ? 1 - o.clear / 100 : o.gFill / 100 };
}
function sideGrounds(fx, t, samples, see, L = LISTS.chan) {
  const behind = [t.bg, ...samples], o = L.o(fx), w = L.sw(fx);
  if (w.card) {
    const f = scardFill(fx, t, L);
    if (w.clear && f.a === 0) return behind;
    return [t.side, ...behind.map((x) => mix(x, f.c, f.a))];
  }
  if (w.clear) return o.clear < 100 ? behind.map((x) => mix(x, t.side, 1 - o.clear / 100)) : behind;
  return see ? [t.side, ...behind.map((x) => mix(x, t.side, 0.72))] : [t.side];
}
// what the names sit on (for the contrast list): the grounds, under the cards' wash
function sideNameGrounds(fx, t, s, L = LISTS.chan) {
  const g = sideGrounds(fx, t, s.samples, s.cls.includes("fx-see"), L), card = s.v[`--${L.p}-card`];
  const m = card && /,\s*([\d.]+)\)$/.exec(card);
  return m ? g.map((x) => mix(x, t.accent, +m[1])) : g;
}
// The fine-tuning (fx.cl / fx.ml) only adds custom properties for values that aren't the default (style.css falls
// back to the default), so a theme without it gets exactly the properties it got before.
function sideStyle(fx, t, samples, cls, L = LISTS.chan) {
  const v = {}, o = L.o(fx), w = L.sw(fx), P = (n) => `--${L.p}-${n}`, C = (n) => `${L.p}-${n}`;
  const set = (k, d, val) => { if (o[k] !== d) for (const [n, x] of Object.entries(val)) v[P(n)] = x; };
  let grounds = sideGrounds(fx, t, samples, cls.includes("fx-see"), L);
  if (w.cards) {
    cls.push(C("cards"));
    if (w.dir) cls.push(L.dirCls);
    const tint = t.accent, ok = (a) => grounds.every((g) => contrast(t.text, mix(g, tint, a)) >= 4.5), k = o.cTint / 100;
    // the wash: the strongest of these (times cTint) that keeps text 4.5:1, also on the open channel's (2.2 times)
    const a = [0.1, 0.08, 0.06, 0.04, 0.02].map((x) => x * k).find((x) => ok(x * 2.2)) || 0;
    v[P("card")] = rgba(tint, a.toFixed(3)); v[P("card-h")] = rgba(tint, (a * 1.6).toFixed(3)); v[P("card-a")] = rgba(tint, (a * 2.2).toFixed(3));
    v[P("card-line")] = rgba(tint, t.dark ? 0.22 : 0.3); v[P("card-line-a")] = rgba(tint, t.dark ? 0.5 : 0.6);
    v[P("chunk")] = mix(tint, t.dark ? "#ffffff" : t.text, 0.15);
    grounds = grounds.map((g) => mix(g, tint, a));
    set("cRad", 9, { "card-r": o.cRad + "px" });
    set("cPad", 6, { "card-py": o.cPad + "px" });
    set("cGap", 4, { "card-gap": o.cGap + "px" });
    // a longer slide gets more room on that side, so the card still stops 6 px short of the edge (no sideways scroll)
    set("slide", 8, { slide: o.slide + "px", "card-m": Math.max(6, o.slide - 2) + "px" });
    set("slideS", 6, { "slide-t": SLIDE_MS[o.slideS - 1] + "ms" });
    // the knock and the chips (app.js cardEnd reads these: 0 = none)
    set("knock", 100, { knock: String(o.knock / 100) });
    if (o.noChip) v[P("chip-n")] = "0";
    else set("chipN", 100, { "chip-n": String(o.chipN / 100) });
    if (!o.noChip) set("chipS", 100, { "chip-s": String(o.chipS / 100) });
  }
  if (w.clear) {
    cls.push(C("clear"));
    if (!w.card && o.clear < 100) v[P("clear-bg")] = rgba(t.side, (1 - o.clear / 100).toFixed(2));
  }
  if (w.card) {
    cls.push(C("scard"));
    const f = scardFill(fx, t, L);
    // (with see-through on, style.css takes the fill from --fx-clear-bg, there only when not fully clear)
    v[P("scard-bg")] = w.clear ? rgba(t.side, SCARD_A) : rgba(f.c, +f.a.toFixed(2)); v[P("scard-line")] = rgba(t.text, t.dark ? 0.12 : 0.14);
    if (w.clear && f.a > 0) v[P("clear-bg")] = rgba(f.c, +f.a.toFixed(2));
    const blur = o.gBlur == null ? fx.glass || 12 : o.gBlur;
    v[P("scard-blur")] = blur + "px";
    if (!blur) cls.push(C("scard-nb")); // (no blur at all: no backdrop filter to pay for)
    set("gRad", 14, { "scard-r": o.gRad + "px" });
    set("gGap", 10, { "scard-m": o.gGap + "px" });
    set("gRim", 100, { "scard-rim": rgba("#ffffff", (0.14 * o.gRim / 100).toFixed(3)), "scard-rim2": rgba("#ffffff", (0.04 * o.gRim / 100).toFixed(3)) });
    set("tilt", 100, { "tilt-k": String(o.tilt / 100) }); // (app.js tiltEnter: 0 = no lean)
  }
  v[P("side-muted")] = ensure(t.muted, grounds, 4.5, t.text);
  return v;
}
// puts effects fx (or none) on element el: the page (document.documentElement) or a preview
function setFx(el, fx, t, move, back = true) {
  el.classList.remove(...FX_CLASSES);
  for (const p of FX_PROPS) el.style.removeProperty(p);
  if (!fx) return;
  const s = fxStyle(fx, t, back);
  el.classList.add(...s.cls);
  if (move) { el.classList.add("fx-move"); fxWatch(); } // (pauses while nobody is looking: fxWatch, below)
  for (const [k, v] of Object.entries(s.v)) el.style.setProperty(k, v);
}
// what the contrast list adds for effects: the gradient text's weakest stop, text over the backdrop
function fxChecks(fx, t) {
  if (!fx) return [];
  const s = fxStyle(fx, t), out = [];
  if (s.cls.includes("fx-bgg") || s.cls.includes("fx-sky-x")) out.push([s.cls.includes("fx-sky-x") ? "Text over the backdrop and pattern" : "Text over the background gradient", Math.min(...s.samples.map((x) => contrast(t.text, x))), 4.5]);
  const weakest = (prop) => Math.min(...(s.v[prop].match(/#[0-9a-f]{6}/g) || []).flatMap((x) => [t.bg, t.panel, ...s.samples].map((y) => contrast(x, y))));
  if (s.cls.includes("fx-txt")) out.push(["Gradient text (weakest colour)", weakest("--fx-txt"), 4.5]);
  if (s.cls.includes("fx-mt")) out.push(["Message text gradient (weakest colour)", weakest("--fx-mt"), 4.5]);
  if (s.cls.includes("fx-ac")) {
    const stops = (s.v["--fx-ac"].match(/#[0-9a-f]{6}/g) || []);
    out.push(["Text on the accent gradient", Math.min(...stops.map((x) => contrast(t.onAccent, x))), 4.5]);
  }
  if (s.v["--fx-side-muted"]) out.push(["Channel names in the channel list", Math.min(...sideNameGrounds(fx, t, s).map((g) => contrast(s.v["--fx-side-muted"], g))), 4.5]);
  // with the fill tuned (see-through amount, glass opacity or tint): the channel list's own text, too
  const o = clAll(fx);
  if (s.v["--fx-side-muted"] && ((fx.sideClear && o.clear < 100) || (fx.sideCard && (o.gTint || (!fx.sideClear && o.gFill !== 60)))))
    out.push(["Text in the channel list", Math.min(...sideNameGrounds(fx, t, s).map((g) => contrast(t.text, g))), 4.5]);
  // the member list's, the same way (memberfx)
  const M = LISTS.mem, om = mlAll(fx);
  if (s.v["--fxm-side-muted"]) out.push(["Muted text in the member list", Math.min(...sideNameGrounds(fx, t, s, M).map((g) => contrast(s.v["--fxm-side-muted"], g))), 4.5]);
  if (s.v["--fxm-side-muted"] && ((fx.memClear && om.clear < 100) || (fx.memCard && (om.gTint || (!fx.memClear && om.gFill !== 60)))))
    out.push(["Text in the member list", Math.min(...sideNameGrounds(fx, t, s, M).map((g) => contrast(t.text, g))), 4.5]);
  return out;
}
// gradients to start from (the gradient editor's presets)
const FX_GRADS = {
  sunset: { name: "Sunset", stops: ["#2d1b69", "#8e2de2", "#ff4e8a", "#ff8a4c", "#ffd56b"] },
  aurora: { name: "Aurora", stops: ["#00f5a0", "#00d9f5", "#5b6cff", "#b14bff"] },
  ocean: { name: "Ocean", stops: ["#03256c", "#0f62fe", "#26c6da", "#a8edea"] },
  honey: { name: "Honey", stops: ["#7a4100", "#d98e04", "#ffc93c", "#ffe8a3"] },
  rainbow: { name: "Rainbow", stops: ["#ff3b3b", "#ff9f1c", "#ffe53b", "#3bd16f", "#2fa8ff", "#5b4bff", "#c03bff"] },
  candy: { name: "Candy", stops: ["#ff7eb3", "#ffb3d9", "#c9a7ff", "#8fd3ff"] },
  toxic: { name: "Toxic", stops: ["#0b3d00", "#39ff14", "#d4ff00", "#00ff9c"] },
  ice: { name: "Ice", stops: ["#e0f7ff", "#9be7ff", "#4fb3ff", "#d8e9ff"] },
  ember: { name: "Ember", stops: ["#2b0000", "#9b111e", "#ff4500", "#ffae00"], pos: [0, 30, 70, 100] },
  dusk: { name: "Dusk", stops: ["#0f0c29", "#302b63", "#6d5bd0", "#ff7aa2", "#ffc2a1", "#302b63", "#0f0c29"], pos: [0, 20, 40, 55, 65, 85, 100] },
};

// ---------- message style (ms): bubbles and message text ----------
// A theme's optional message style: ms = {
//   bub: {on: messages in bubbles, mineR: mine on the right, mine / other: a fill {k: "theme" | "solid" |
//     "grad", c: "#rrggbb" | "", g: a still gradient (normGrad with anim "none") | null}, op: 20-100 %
//     opacity, blur: 0-20 px glass blur, rad: 0-24 px corners, tail: a small tail on the first bubble of a
//     run, line: a thin border, lineC: its colour ("" = the theme's line colour), pad: 4-16 px, maxW: 40-100 %
//     of the chat's width, group: a run of messages from one person stacks with tighter corners, meta: "in"
//     (name and time inside the bubble) | "out" (above it), time: "top" (next to the name) | "end" (small,
//     at the end of every bubble), myName: my own name on my bubbles while they are on the right},
//   txt: {font: a key of MS_FONTS ("" = the app's), size: 80-140 % of the chat font size, wt: 0 (normal) |
//     300-800, lh: 0 (normal) | 100-220 % line height, ls: -3..12 hundredths of an em of letter spacing,
//     shadow: "none" | "soft" | "outline", it: italic, up: uppercase, mineC / otherC: text colours ("" =
//     the theme's), link: link colour ("" = the theme's)},
//   card: message cards (20 Nov, msgcards; left out while it is MS_CARD): {on, run: one card per run of messages
//     from one person (avatar, name, replies, attachments and the delivery line inside) | false: one per message,
//     c: the fill ("" = the theme's panels), op: 30-100 % fill, mineT: 0-40 % of the accent mixed into mine, blur:
//     0-24 px frosted blur, rad: 0-24 px corners, pad: 4-20 px, gap: 0-16 px between cards, rim: a thin edge with
//     a light top, shade: a soft shadow under each card, lift: a 1 px lift on hover (one card per message only)},
//   keep: {mineC, otherC, link, lineC, cardC}: colours kept while their "from the theme" box is ticked }.
// Cards replace bubbles while they are on (see msStyle for your own override). Stored apart as the theme's mc (like
// fx5), so a Hive from before them (main 149f9fb) drops only mc and app.js applySynced puts this device's back;
// share code: bit 4 of the message style's parts byte, refused whole there.
// The bubble options are kept while bubbles are off (a share code only carries what shows). Every colour
// is fixed up here: text, muted text, links, greentext and gradient text are pushed to 4.5:1 against every
// colour the bubble can be over (its colours at its opacity over the theme's background, the effects'
// backdrop and a background picture's dimmed samples). Without bubbles, against the background.
// A Hive from 17 Nov (fxmore) drops ms (normThemes; app.js applySynced puts this device's back) and refuses
// share code flag 128. Your own override (prefs.chat in app.js: bub, bubR, msTxt) comes in through setMsPers.
const MS_FONTS = {
  "": ["Theme default", ""],
  sans: ["System sans", 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", "Liberation Sans", Arial, sans-serif'],
  serif: ["Serif", '"Iowan Old Style", "Palatino Linotype", Palatino, "URW Palladio L", P052, Georgia, Cambria, "Times New Roman", serif'],
  mono: ["Monospace", 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace'],
  rounded: ["Rounded", 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, Manjari, "Arial Rounded MT", "Arial Rounded MT Bold", Calibri, source-sans-pro, sans-serif'],
  humanist: ["Humanist", 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif'],
  slab: ["Slab serif", 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif'],
  didone: ["Classic (Didone)", 'Didot, "Bodoni MT", "Noto Serif Display", "URW Palladio L", P052, Sylfaen, serif'],
  casual: ["Casual", '"Segoe Print", "Bradley Hand", Chilanka, "Comic Sans MS", "Comic Neue", casual, cursive'],
};
const MS_FONT_KEYS = Object.keys(MS_FONTS);
const MS_SHADOWS = ["none", "soft", "outline"], FILL_KINDS = ["theme", "solid", "grad"];
const MS_PERS = ["theme", "on", "off"];
const MS_FILL = () => ({ k: "theme", c: "", g: null });
const MS_BUB = { on: false, mineR: true, mine: MS_FILL(), other: MS_FILL(), op: 100, blur: 0, rad: 16, tail: false, line: false, lineC: "", pad: 10, maxW: 75,
  group: true, meta: "in", time: "top", myName: false };
const MS_TXT = { font: "", size: 100, wt: 0, lh: 0, ls: 0, shadow: "none", it: false, up: false, mineC: "", otherC: "", link: "" };
const MS_EMPTY = JSON.stringify({ bub: MS_BUB, txt: MS_TXT });
const MS_CARD = { on: false, run: true, c: "", op: 72, mineT: 12, blur: 12, rad: 12, pad: 10, gap: 6, rim: true, shade: false, lift: false };
const MS_CARD_S = JSON.stringify(MS_CARD);
const hexOr = (c) => (isHex(c) ? c.toLowerCase() : "");
// bubble gradients stand still (one moving per message would cost too much): anim, speed and vis fixed
function bubGrad(g) { const n = normGrad(g); return n && { ...n, anim: "none", speed: 4, vis: 40 }; }
function normFill(f) {
  f = f && typeof f === "object" ? f : {};
  const o = { k: FILL_KINDS.includes(f.k) ? f.k : "theme", c: hexOr(f.c), g: bubGrad(f.g) };
  if ((o.k === "solid" && !o.c) || (o.k === "grad" && !o.g)) o.k = "theme";
  return o;
}
function normMsTxt(x) {
  x = x && typeof x === "object" ? x : {};
  const wt = fxInt(x.wt, 0, 900, 0), lh = fxInt(x.lh, 0, 220, 0);
  return { font: MS_FONT_KEYS.includes(x.font) ? x.font : "", size: fxInt(x.size, 80, 140, 100), wt: wt < 300 ? 0 : Math.min(800, Math.round(wt / 100) * 100),
    lh: lh < 100 ? 0 : lh, ls: fxInt(x.ls, -3, 12, 0), shadow: MS_SHADOWS.includes(x.shadow) ? x.shadow : "none", it: x.it === true, up: x.up === true,
    mineC: hexOr(x.mineC), otherC: hexOr(x.otherC), link: hexOr(x.link) };
}
// message cards (msgcards): null while every value is the default
function normMsCard(o) {
  if (!o || typeof o !== "object") return null;
  const c = { on: o.on === true, run: o.run !== false, c: hexOr(o.c), op: fxInt(o.op, 30, 100, 72), mineT: fxInt(o.mineT, 0, 40, 12), blur: fxInt(o.blur, 0, 24, 12),
    rad: fxInt(o.rad, 0, 24, 12), pad: fxInt(o.pad, 4, 20, 10), gap: fxInt(o.gap, 0, 16, 6), rim: o.rim !== false, shade: o.shade === true, lift: o.lift === true };
  return JSON.stringify(c) === MS_CARD_S ? null : c;
}
// a stored theme's whole message style: ms with its cards (mc) put back in; mc wins when the theme has the key
const joinMs = (ms, mc) => (mc && typeof mc === "object" ? { ...(ms && typeof ms === "object" ? ms : {}), card: mc } : ms);
const themeMs = (th) => (th ? ("mc" in th ? joinMs(th.ms, th.mc) : th.ms) : null);
// the part an older Hive keeps (ms without the cards)
const msBase = (m) => { if (!m || !m.card) return m; const { card, ...rest } = m; return normMs(rest); };
function normMs(o) {
  if (!o || typeof o !== "object") return null;
  const b = o.bub && typeof o.bub === "object" ? o.bub : {};
  const bub = { on: b.on === true, mineR: b.mineR !== false, mine: normFill(b.mine), other: normFill(b.other), op: fxInt(b.op, 20, 100, 100), blur: fxInt(b.blur, 0, 20, 0),
    rad: fxInt(b.rad, 0, 24, 16), tail: b.tail === true, line: b.line === true, lineC: hexOr(b.lineC), pad: fxInt(b.pad, 4, 16, 10), maxW: fxInt(b.maxW, 40, 100, 75),
    group: b.group !== false, meta: b.meta === "out" ? "out" : "in", time: b.time === "end" ? "end" : "top", myName: b.myName === true };
  const txt = normMsTxt(o.txt), card = normMsCard(o.card);
  const ms = { bub, txt };
  if (card) ms.card = card;
  // colours kept while "from the theme" is ticked: only for what is "" right now
  const k = o.keep && typeof o.keep === "object" ? o.keep : {}, keep = {};
  for (const [kk, now] of [["mineC", txt.mineC], ["otherC", txt.otherC], ["link", txt.link], ["lineC", bub.lineC], ["cardC", (card || MS_CARD).c]]) if (!now && isHex(k[kk])) keep[kk] = k[kk].toLowerCase();
  if (Object.keys(keep).length) ms.keep = keep;
  return JSON.stringify(ms) === MS_EMPTY ? null : ms;
}
const txtOn = (x) => JSON.stringify(x) !== JSON.stringify(MS_TXT);
// does it change how messages look (and so go into a share code)?
const msOn = (ms) => !!ms && (ms.bub.on || txtOn(ms.txt) || !!(ms.card && ms.card.on));
// what a share code carries: bubble options only while bubbles are on, a fill's colour or its gradient, no kept values
function msShown(ms) {
  if (!msOn(ms)) return null;
  const fill = (f) => ({ k: f.k, c: f.k === "solid" ? f.c : "", g: f.k === "grad" ? f.g : null });
  const bub = ms.bub.on ? { ...ms.bub, mine: fill(ms.bub.mine), other: fill(ms.bub.other), lineC: ms.bub.line ? ms.bub.lineC : "" } : clone(MS_BUB);
  const out = { bub, txt: { ...ms.txt } };
  if (ms.card && ms.card.on) out.card = { ...ms.card }; // (message cards: only while on)
  return out;
}
const presetMs = (k) => { const p = PRESETS[k]; if (!("nms" in p)) p.nms = normMs(p.ms); return p.nms; };

// the colour at the top corner of a still gradient (x: -1 left, 1 right), for the bubble's tail
function gradAt(g, x) {
  const s = g.stops, p = g.pos || evenPos(s.length);
  let f = 0;
  if (g.type === "radial") f = 1;
  else if (g.type === "linear") { const a = (g.deg * Math.PI) / 180, sn = Math.sin(a), cs = Math.cos(a); f = 0.5 + (0.5 * (x * sn + cs)) / (Math.abs(sn) + Math.abs(cs)); }
  const at = f * 100;
  if (at <= p[0]) return s[0];
  for (let i = 1; i < s.length; i++) if (at <= p[i]) return mix(s[i - 1], s[i], p[i] === p[i - 1] ? 1 : (at - p[i - 1]) / (p[i] - p[i - 1]));
  return s[s.length - 1];
}
// whichever of black or white reads better on all of `on`
const bestInk = (on) => (Math.min(...on.map((o) => contrast("#ffffff", o))) >= Math.min(...on.map((o) => contrast("#111111", o))) ? "#ffffff" : "#111111");
const MS_CLASSES = ["ms", "mb", "mb-r", "mb-grp", "mb-tail", "mb-line", "mb-blur", "mb-mout", "mb-tend", "mb-myname", "mb-mt", "mb-txt",
  "ms-ff", "ms-fs", "ms-wt", "ms-lh", "ms-ls", "ms-it", "ms-up", "ms-ts", "ms-cm", "ms-co", "ms-ln",
  "mc", "mc-run", "mc-rim", "mc-shade", "mc-lift", "mc-blur"]; // (message cards)
const MS_SIDE = ["--ms-tx", "--ms-mu", "--ms-ln", "--ms-gt", "--ms-code", "--ms-ts", "--ms-ds", "--mb-bg", "--mb-tl", "--mb-mt", "--mb-txt", "--mc-solid"];
const MS_PROPS = [...MS_SIDE.flatMap((p) => [p + "-m", p + "-o"]), "--mb-r", "--mb-rs", "--mb-px", "--mb-py", "--mb-maxw", "--mb-blur", "--mb-lc",
  "--ms-ff", "--ms-k", "--ms-wt", "--ms-lh", "--ms-ls", "--mc-r", "--mc-px", "--mc-py", "--mc-gap", "--mc-blur", "--mc-line", "--mc-hi", "--mc-shc"];
// the theme's own panel-ish colour for a bubble or card "from the theme": its panels, or a step off the background
const panelish = (t) => (contrast(t.panel, t.bg) >= 1.08 ? t.panel : mix(t.bg, t.text, t.dark ? 0.1 : 0.07));
const msRight = (bub, P) => P.bubR === "on" || (P.bubR !== "off" && bub.mineR);
// the classes and custom properties of message style ms in tokens t, with effects fx (or null) on screen,
// your own override pers ({bub, bubR, card: MS_PERS, txt: "theme" | "off"}) and extra grounds (a background
// picture's dimmed samples). back: false when the effects' backdrop isn't drawn.
// Message cards and bubbles are alternatives: cards replace bubbles while they are on, except that your own
// bubbles "Always" beats cards that only come from the theme (and your own cards "Always" beats everything).
function msStyle(ms, t, fx, pers, extra, back = true) {
  const P = pers || {};
  const bub = ms ? ms.bub : MS_BUB, card = (ms && ms.card) || MS_CARD;
  const cards = (P.card === "on" || (P.card !== "off" && card.on)) && !(P.bub === "on" && P.card !== "on");
  const on = !cards && (P.bub === "on" || (P.bub !== "off" && bub.on));
  const txt = P.txt === "off" || !ms ? MS_TXT : ms.txt;
  const cls = [], v = {}, effs = {}, ops = {};
  if (!on && !cards && !txtOn(txt)) return { cls, v, effs };
  let grounds = fx ? fxStyle(fx, t, back).samples : [t.bg];
  if (extra && extra.length) grounds = [...grounds, ...extra];
  const op = bub.op / 100, right = msRight(bub, P);
  const opp = (c) => (lum(c) > 0.35 ? "#000000" : "#ffffff");
  for (const [side, fill, base] of [["m", bub.mine, txt.mineC], ["o", bub.other, txt.otherC]]) {
    let eff = grounds;
    if (cards) {
      // a card: the theme's panels (or its own colour), mine with some of the accent, at its fill over what is behind it.
      // Fill floor: when the text colour can be read on the card's colour, the fill gets as opaque as it takes to be
      // 4.5:1 over every colour behind it (the effects' backdrop, a moving aurora, your own picture), so the text keeps
      // its colour; the solid colour itself is in the list too (reduced transparency, more contrast)
      const o = card.c || panelish(t), col = side === "o" ? o : mix(o, t.accent, card.mineT / 100), want = base || t.text;
      const mixes = (a) => [...grounds.map((g) => mix(g, col, a / 100)), col];
      let op = card.op;
      if (contrast(want, col) >= 4.5) while (op < 100 && Math.min(...mixes(op).map((e) => contrast(want, e))) < 4.5) op = Math.min(100, op + 4);
      eff = mixes(op); ops[side] = op;
      v["--mb-bg-" + side] = rgba(col, op / 100);
      v["--mc-solid-" + side] = col;
    } else if (on) {
      let cols;
      if (fill.k === "solid") cols = [fill.c];
      else if (fill.k === "grad") { const s = fill.g.stops; cols = [...s, ...s.slice(1).map((x, i) => mix(s[i], x, 0.5))]; }
      else { // from the theme: the panels for the others (or a step off the background), mine tinted with the accent
        const o = contrast(t.panel, t.bg) >= 1.08 ? t.panel : mix(t.bg, t.text, t.dark ? 0.1 : 0.07);
        cols = [side === "o" ? o : mix(o, t.accent, t.dark ? 0.3 : 0.2)];
      }
      eff = grounds.flatMap((g) => cols.map((c) => mix(g, c, op)));
      v["--mb-bg-" + side] = fill.k === "grad" ? fxGradCss(fill.g, fill.g.stops.map((s) => rgba(s, op))) : rgba(cols[0], op);
      v["--mb-tl-" + side] = rgba(fill.k === "grad" ? gradAt(fill.g, side === "m" && right ? 1 : -1) : cols[0], op);
    } else if (!(side === "m" ? txt.mineC : txt.otherC) && !txt.link && txt.shadow === "none") continue;
    effs[side] = eff;
    const tx = ensure(base || t.text, eff, 4.5, bestInk(eff));
    v["--ms-tx-" + side] = tx;
    v["--ms-mu-" + side] = ensure(mix(tx, eff[0], 0.42), eff, 4.5, tx);
    v["--ms-ln-" + side] = ensure(txt.link || t.link, eff, 4.5, tx);
    v["--ms-gt-" + side] = ensure(t.greentext, eff, 4.5, tx);
    v["--ms-code-" + side] = rgba(tx, lum(tx) > 0.35 ? 0.14 : 0.08);
    const sh = opp(tx);
    if (txt.shadow === "soft") { v["--ms-ts-" + side] = `0 1px 2px ${rgba(sh, 0.45)}`; v["--ms-ds-" + side] = `drop-shadow(0 1px 1.5px ${rgba(sh, 0.45)})`; }
    else if (txt.shadow === "outline") {
      const c = rgba(sh, 0.8);
      v["--ms-ts-" + side] = `-1px 0 0 ${c}, 1px 0 0 ${c}, 0 -1px 0 ${c}, 0 1px 0 ${c}`;
      v["--ms-ds-" + side] = `drop-shadow(0 0 .6px ${c}) drop-shadow(0 0 .6px ${c})`;
    }
    // gradient message text and gradient names (effects), moved until they are 4.5:1 on this bubble too
    if ((on || cards) && fx && fx.mt) v["--mb-mt-" + side] = fxFlow(90, fx.mt.stops.map((s) => ensure(s, eff, 4.5, tx)), fx.mt.pos);
    if ((on || cards) && fx && fx.ac && fx.use.text) v["--mb-txt-" + side] = fxFlow(90, fx.ac.stops.map((s) => ensure(s, eff, 4.5, tx)), fx.ac.pos);
  }
  if (cards) {
    // (style.css "message cards": the frosted blur only over something sharp, not with Lighter effects, the newest rows
    // only; the lift only with motion, applyMs takes it away otherwise)
    cls.push("mc");
    if (card.run) cls.push("mc-run");
    if (card.rim) cls.push("mc-rim");
    if (card.shade) cls.push("mc-shade");
    if (card.lift && !card.run) cls.push("mc-lift");
    if (card.blur && (ops.m < 100 || ops.o < 100)) { cls.push("mc-blur"); v["--mc-blur"] = card.blur + "px"; }
    if (fx && fx.mt) cls.push("mb-mt");
    if (fx && fx.ac && fx.use.text) cls.push("mb-txt");
    v["--mc-r"] = card.rad + "px"; v["--mc-px"] = card.pad + "px"; v["--mc-py"] = Math.round(card.pad * 0.7) + "px"; v["--mc-gap"] = card.gap + "px";
    v["--mc-line"] = rgba(t.text, t.dark ? 0.13 : 0.11);
    v["--mc-hi"] = t.dark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.7)";
    v["--mc-shc"] = t.dark ? "rgba(0,0,0,0.55)" : "rgba(0,0,0,0.22)";
  }
  if (on) {
    cls.push("mb");
    if (right) cls.push("mb-r");
    if (bub.group) cls.push("mb-grp");
    if (bub.tail) cls.push("mb-tail");
    if (bub.line) { cls.push("mb-line"); v["--mb-lc"] = bub.lineC || t.line; }
    // glass blur only shows through a bubble that is see-through (and it costs on slow devices, so not otherwise);
    // style.css also needs something sharp behind it (a pattern of the backdrop: fx-detail, or your own background),
    // not on a weak device (fx-lite), and keeps it to the newest rows
    if (bub.blur && bub.op < 100) { cls.push("mb-blur"); v["--mb-blur"] = bub.blur + "px"; }
    if (bub.meta === "out") cls.push("mb-mout");
    if (bub.time === "end") cls.push("mb-tend");
    if (bub.myName) cls.push("mb-myname");
    if (fx && fx.mt) cls.push("mb-mt");
    if (fx && fx.ac && fx.use.text) cls.push("mb-txt");
    v["--mb-r"] = bub.rad + "px"; v["--mb-rs"] = Math.max(2, Math.round(bub.rad / 4)) + "px";
    v["--mb-px"] = bub.pad + "px"; v["--mb-py"] = Math.round(bub.pad * 0.55) + "px"; v["--mb-maxw"] = bub.maxW + "%";
  }
  if (txt.font) { cls.push("ms-ff"); v["--ms-ff"] = MS_FONTS[txt.font][1]; }
  if (txt.size !== 100) { cls.push("ms-fs"); v["--ms-k"] = (txt.size / 100).toFixed(2); }
  if (txt.wt) { cls.push("ms-wt"); v["--ms-wt"] = String(txt.wt); }
  if (txt.lh) { cls.push("ms-lh"); v["--ms-lh"] = (txt.lh / 100).toFixed(2); }
  if (txt.ls) { cls.push("ms-ls"); v["--ms-ls"] = (txt.ls / 100).toFixed(2) + "em"; }
  if (txt.it) cls.push("ms-it");
  if (txt.up) cls.push("ms-up");
  if (txt.shadow !== "none") cls.push("ms-ts");
  if (!on && !cards) { if (txt.mineC) cls.push("ms-cm"); if (txt.otherC) cls.push("ms-co"); if (txt.link) cls.push("ms-ln"); }
  // "ms": the rows pick up their side's colours (style.css .log > .msg); without it no row carries them
  if (Object.keys(v).some((k) => k.endsWith("-m") || k.endsWith("-o"))) cls.unshift("ms");
  return { cls, v, effs }; // (effs: what each side's text was checked against, for msChecks)
}
// puts message style ms (or none) on element el: the page or a preview
function setMs(el, ms, t, fx, pers, extra, back = true) {
  el.classList.remove(...MS_CLASSES);
  for (const p of MS_PROPS) el.style.removeProperty(p);
  const s = msStyle(ms, t, fx, pers, extra, back);
  if (s.cls.length) el.classList.add(...s.cls);
  for (const [k, x] of Object.entries(s.v)) el.style.setProperty(k, x);
}
// what the contrast list adds: text against its bubbles (after Hive fixed it up)
function msChecks(ms, t, fx) {
  if (ms && ms.card && ms.card.on) { // message cards (they replace the bubbles): text and muted text on every card colour
    const s = msStyle(ms, t, fx, null, null), low = (c, side) => Math.min(...s.effs[side].map((x) => contrast(c, x)));
    return [["Text on my message cards", low(s.v["--ms-tx-m"], "m"), 4.5], ["Text on others' message cards", low(s.v["--ms-tx-o"], "o"), 4.5],
      ["Times and muted text on message cards", Math.min(low(s.v["--ms-mu-m"], "m"), low(s.v["--ms-mu-o"], "o")), 4.5]];
  }
  if (!ms || !ms.bub.on) return [];
  const s = msStyle(ms, t, fx, null, null), out = [];
  const grounds = fx ? fxStyle(fx, t).samples : [t.bg], op = ms.bub.op / 100;
  for (const [side, label, fill] of [["m", "Text in my bubbles", ms.bub.mine], ["o", "Text in others' bubbles", ms.bub.other]]) {
    const cols = fill.k === "solid" ? [fill.c] : fill.k === "grad" ? fill.g.stops : null;
    if (!cols) continue;
    const eff = grounds.flatMap((g) => cols.map((c) => mix(g, c, op)));
    out.push([label, Math.min(...eff.map((x) => contrast(s.v["--ms-tx-" + side], x))), 4.5]);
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
// Flag 64 (with 32): the effects in the longer layout (fxBytes2: up to 10 stops, positions, every pattern
// and its options, message text, text animation, pop). Only effects that need it get it, so everything
// a Hive from 17 Nov could show gives exactly the code it gave there; that Hive refuses flag 64 (and
// codes over 180 characters) as "not a Hive theme code" instead of importing half of it.
// up to 2 + 8*3 + 1 + 155 (effects) + 19 (the channel list's fine-tuning: 3 + at most 16 values) + 20 (the member
// list: 1 + 3 + at most 16 values) + 120 (message style with its cards) + 60 (name) bytes = 535 characters (522 before the
// message cards, 495 before the member list, 470 before the fine-tuning, 324 before the message style). The import field
// takes 560. A Hive from
// before the fine-tuning refuses bit 128 of the third effects byte; one from before the member list refuses bit 23
// of the fine-tuning's flags.
const CODE_RE = /^hive-theme:([A-Za-z0-9_-]{16,535})$/;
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
// the longer layout (flag 64): [parts (1 glow, 2 bg, 4 ac, 8 message text), switches (as above), (box |
// pop << 1 | popMsg << 2 | channel cards << 3 | see-through channel list << 4 | glass card << 5 | cards slide left << 6), sky index, glass, speed, text animation, its interval], glow as above, then
// with a pattern [options (1 own colour | motion << 1), size, density, opacity, (colour)], then each
// gradient (bg, ac, mt) [stops - 2 | positions << 4 | type << 5, anim, deg / 2, speed, vis, stops, (positions)].
const PAT_MOTS = ["", "still", "move"];
function fxBytes2(fx) {
  const g = fx.glow, glowOn = g.s > 0 || g.c || FX_PARTS.some((p) => g[p]);
  const out = [(glowOn ? 1 : 0) | (fx.bg ? 2 : 0) | (fx.ac ? 4 : 0) | (fx.mt ? 8 : 0)];
  let sw = (fx.shimmer ? 1 : 0) | (fx.pulse ? 2 : 0) | (fx.hover ? 4 : 0);
  FX_USES.slice(0, 5).forEach((k, i) => { if (fx.use[k]) sw |= 8 << i; });
  const cl = clShown(fx), mem = FX_MEM.some((k) => fx[k]);
  out.push(sw, (fx.use.box ? 1 : 0) | (fx.pop ? 2 : 0) | (fx.popMsg ? 4 : 0) | FX_SIDE.reduce((f, k, i) => (fx[k] ? f | (8 << i) : f), 0) | (cl || mem ? 128 : 0), SKIES.indexOf(fx.sky), fx.glass, fx.speed, TEXT_ANIMS.indexOf(fx.ta), fx.ta === "none" ? 8 : fx.tai);
  if (glowOn) {
    out.push(g.s, FX_PARTS.reduce((f, p, i) => (g[p] ? f | (1 << i) : f), 0) | (g.c ? 16 : 0));
    if (g.c) out.push(...rgb(g.c));
  }
  if (fx.sky !== "none") {
    const p = fx.pat;
    out.push((p.c ? 1 : 0) | (PAT_MOTS.indexOf(p.mot) << 1), p.size, p.dens, p.op);
    if (p.c) out.push(...rgb(p.c));
  }
  for (const gr of [fx.bg, fx.ac, fx.mt]) {
    if (!gr) continue;
    out.push((gr.stops.length - 2) | (gr.pos ? 16 : 0) | (GRAD_TYPES.indexOf(gr.type) << 5), GRAD_ANIMS.indexOf(gr.anim), gr.deg / 2, gr.speed, gr.vis);
    for (const s of gr.stops) out.push(...rgb(s));
    if (gr.pos) out.push(...gr.pos);
  }
  if (cl || mem) out.push(...clBytes(cl || {}, CL, mem));
  if (mem) out.push(FX_MEM.reduce((f, k, i) => (fx[k] ? f | (1 << i) : f), 0), ...clBytes(mlShown(fx) || {}, ML));
  return out;
}
// the channel list's fine-tuning (bit 128 of the third byte, only the values that show: clShown): three bytes saying
// which of CL are there (bit n of byte n >> 3 for CL[n]), then a byte for each value in CL's order (noChip has none)
// (T: CL or ML; values whose maximum is 1 are only their bit. mem: bit 23, the member list's block follows the values)
function clBytes(cl, T = CL, mem = false) {
  const mask = [0, 0, mem ? 128 : 0], vals = [];
  T.forEach(([k, , hi], n) => { if (k in cl) { mask[n >> 3] |= 1 << (n & 7); if (hi !== 1) vals.push(cl[k]); } });
  return [...mask, ...vals];
}
// → {fx, end} from b at i (v2: the longer layout), or null for anything fxBytes / fxBytes2 wouldn't have written
function fxRead(b, i, v2) {
  const at = (n) => { if (i + n > b.length) throw 0; const r = b.slice(i, i + n); i += n; return r; };
  try {
    let parts, sw, m2, sky, glass, speed, ta = 0, tai = 8;
    if (v2) {
      [parts, sw, m2, sky, glass, speed, ta, tai] = at(8);
      if ((parts & ~15) || ((m2 & 64) && !(m2 & 8)) || sky >= SKIES.length || ta >= TEXT_ANIMS.length || tai < 4 || tai > 20) return null;
    } else {
      [parts, sw, m2, glass, speed] = at(5);
      if ((parts & ~7) || (m2 & ~7)) return null;
      sky = m2 >> 1;
    }
    if (glass > 24 || speed < 1 || speed > 10) return null;
    const use = {};
    FX_USES.slice(0, 5).forEach((k, n) => { use[k] = !!(sw & (8 << n)); });
    use.box = !!(m2 & 1);
    const fx = { glow: { c: "", s: 0 }, bg: null, ac: null, use, glass, sky: SKIES[sky], shimmer: !!(sw & 1), pulse: !!(sw & 2), hover: !!(sw & 4), speed,
      pat: { ...PAT_DEFAULT }, mt: null, ta: TEXT_ANIMS[ta], tai, pop: v2 && !!(m2 & 2), popMsg: v2 && !!(m2 & 4) };
    if (v2) FX_SIDE.forEach((k, n) => { if (m2 & (8 << n)) fx[k] = true; });
    for (const p of FX_PARTS) fx.glow[p] = false;
    if (parts & 1) {
      const [s, which] = at(2);
      if (s > 100 || (which & ~31)) return null;
      fx.glow.s = s;
      FX_PARTS.forEach((p, n) => { fx.glow[p] = !!(which & (1 << n)); });
      if (which & 16) fx.glow.c = toHex([...at(3)]);
    }
    if (v2 && fx.sky !== "none") {
      const [o, size, dens, op] = at(4);
      if ((o & ~7) || (o >> 1) > 2) return null;
      fx.pat = { c: o & 1 ? toHex([...at(3)]) : "", size, dens, op, mot: PAT_MOTS[o >> 1] };
    }
    for (const [k, bit] of [["bg", 2], ["ac", 4], ["mt", 8]]) {
      if (!(parts & bit)) continue;
      let n, type, anim, deg, sp, vis, hasPos = false;
      if (v2) {
        const [h, an, dg, s2, vi] = at(5);
        n = (h & 15) + 2; hasPos = !!(h & 16); type = GRAD_TYPES[h >> 5]; anim = GRAD_ANIMS[an]; deg = dg; sp = s2; vis = vi;
        if ((h & 15) > MAX_STOPS - 2 || !type || !anim) return null;
      } else {
        const [h, dg, s2, vi] = at(4);
        n = (h & 3) + 2; type = GRAD_TYPES[(h >> 2) & 3]; anim = GRAD_ANIMS[(h >> 4) & 3]; deg = dg; sp = s2; vis = vi;
        if ((h & ~63) || !type || !anim) return null;
      }
      if (deg > 179 || sp < 1 || sp > 10 || vis < 5 || vis > 100) return null;
      const stops = [];
      for (let j = 0; j < n; j++) stops.push(toHex([...at(3)]));
      fx[k] = { stops, deg: deg * 2, type, anim, speed: sp, vis, pos: hasPos ? [...at(n)] : null };
    }
    if (v2 && (m2 & 128)) {
      const mask = at(3), cl = {}, mem = !!(mask[2] & 128);
      if ((mask[2] & 127) >> (CL.length - 16)) return null;
      CL.forEach(([k, , hi], n) => { if (mask[n >> 3] & (1 << (n & 7))) cl[k] = hi === 1 ? 1 : at(1)[0]; });
      if (Object.keys(cl).length || !mem) {
        fx.cl = cl;
        if (JSON.stringify(clShown(fx)) !== JSON.stringify(cl)) return null; // (only values that show)
      }
      if (mem) { // the member list (memberfx)
        const [ms] = at(1), mm = at(3), ml = {};
        if (!ms || (ms & ~7) || (mm[2] >> (ML.length - 16))) return null;
        FX_MEM.forEach((k, n) => { if (ms & (1 << n)) fx[k] = true; });
        ML.forEach(([k, , hi], n) => { if (mm[n >> 3] & (1 << (n & 7))) ml[k] = hi === 1 ? 1 : at(1)[0]; });
        if (Object.keys(ml).length) { fx.ml = ml; if (JSON.stringify(mlShown(fx)) !== JSON.stringify(ml)) return null; }
      }
    }
    const norm = normFx(fx);
    // only what normFx keeps the same way: a code we made never has anything else
    if (!norm || JSON.stringify(norm) !== JSON.stringify(fx)) return null;
    return { fx: norm, end: i };
  } catch { return null; }
}
// message style as bytes (flag 128): [parts (1 bubbles, 2 text)], then with bubbles [switches (1 mine right,
// 2 group, 4 tail, 8 border, 16 own border colour, 32 name above, 64 time at the end, 128 my name), opacity,
// blur, corners, padding, max width, fills (mine | others << 2: 0 theme, 1 colour, 2 gradient), (border
// colour), mine's fill, others' fill], a colour as 3 bytes, a gradient as [stops - 2 | positions << 4 |
// type << 5, deg / 2, colours, (positions)]; then with text [font, size, weight / 100, line height, letter
// spacing + 3, (shadow | italic << 2 | uppercase << 3 | own colours: 16 mine, 32 others, 64 link), (colours)];
// then with message cards (parts bit 4, msgcards; a Hive from before them refuses it) [switches (1 one card per run,
// 2 rim, 4 shadow, 8 lift, 16 own colour), fill, mine's accent, blur, corners, padding, gap, (colour)].
function msBytes(ms) {
  const b = ms.bub, x = ms.txt, on = b.on, tx = txtOn(x), cd = ms.card && ms.card.on ? ms.card : null;
  const out = [(on ? 1 : 0) | (tx ? 2 : 0) | (cd ? 4 : 0)];
  if (on) {
    out.push((b.mineR ? 1 : 0) | (b.group ? 2 : 0) | (b.tail ? 4 : 0) | (b.line ? 8 : 0) | (b.line && b.lineC ? 16 : 0) | (b.meta === "out" ? 32 : 0) | (b.time === "end" ? 64 : 0) | (b.myName ? 128 : 0),
      b.op, b.blur, b.rad, b.pad, b.maxW, FILL_KINDS.indexOf(b.mine.k) | (FILL_KINDS.indexOf(b.other.k) << 2));
    if (b.line && b.lineC) out.push(...rgb(b.lineC));
    for (const f of [b.mine, b.other]) {
      if (f.k === "solid") out.push(...rgb(f.c));
      else if (f.k === "grad") {
        const g = f.g;
        out.push((g.stops.length - 2) | (g.pos ? 16 : 0) | (GRAD_TYPES.indexOf(g.type) << 5), g.deg / 2);
        for (const s of g.stops) out.push(...rgb(s));
        if (g.pos) out.push(...g.pos);
      }
    }
  }
  if (tx) {
    out.push(MS_FONT_KEYS.indexOf(x.font), x.size, x.wt / 100, x.lh, x.ls + 3,
      MS_SHADOWS.indexOf(x.shadow) | (x.it ? 4 : 0) | (x.up ? 8 : 0) | (x.mineC ? 16 : 0) | (x.otherC ? 32 : 0) | (x.link ? 64 : 0));
    for (const k of ["mineC", "otherC", "link"]) if (x[k]) out.push(...rgb(x[k]));
  }
  if (cd) {
    out.push((cd.run ? 1 : 0) | (cd.rim ? 2 : 0) | (cd.shade ? 4 : 0) | (cd.lift ? 8 : 0) | (cd.c ? 16 : 0), cd.op, cd.mineT, cd.blur, cd.rad, cd.pad, cd.gap);
    if (cd.c) out.push(...rgb(cd.c));
  }
  return out;
}
// → {ms, end} from b at i, or null for anything msBytes wouldn't have written
function msRead(b, i) {
  const at = (n) => { if (i + n > b.length) throw 0; const r = b.slice(i, i + n); i += n; return [...r]; };
  try {
    const [parts] = at(1);
    if (!parts || (parts & ~7)) return null;
    const ms = { bub: clone(MS_BUB), txt: { ...MS_TXT } };
    if (parts & 1) {
      const [sw, op, blur, rad, pad, maxW, kinds] = at(7);
      if ((kinds & ~15) || (kinds & 3) > 2 || kinds >> 2 > 2 || ((sw & 16) && !(sw & 8))) return null;
      const bub = ms.bub;
      Object.assign(bub, { on: true, mineR: !!(sw & 1), group: !!(sw & 2), tail: !!(sw & 4), line: !!(sw & 8), meta: sw & 32 ? "out" : "in", time: sw & 64 ? "end" : "top",
        myName: !!(sw & 128), op, blur, rad, pad, maxW });
      if (sw & 16) bub.lineC = toHex(at(3));
      for (const [k, kind] of [["mine", kinds & 3], ["other", kinds >> 2]]) {
        const f = { k: FILL_KINDS[kind], c: "", g: null };
        if (f.k === "solid") f.c = toHex(at(3));
        else if (f.k === "grad") {
          const [h, dg] = at(2), n = (h & 15) + 2, type = GRAD_TYPES[h >> 5];
          if ((h & 15) > MAX_STOPS - 2 || !type || dg > 179) return null;
          const stops = [];
          for (let j = 0; j < n; j++) stops.push(toHex(at(3)));
          f.g = { stops, deg: dg * 2, type, anim: "none", speed: 4, vis: 40, pos: h & 16 ? at(n) : null };
        }
        bub[k] = f;
      }
    }
    if (parts & 2) {
      const [font, size, wt, lh, ls, o] = at(6);
      if (font >= MS_FONT_KEYS.length || (o & ~127) || (o & 3) > 2) return null;
      const x = ms.txt;
      Object.assign(x, { font: MS_FONT_KEYS[font], size, wt: wt * 100, lh, ls: ls - 3, shadow: MS_SHADOWS[o & 3], it: !!(o & 4), up: !!(o & 8) });
      for (const [k, bit] of [["mineC", 16], ["otherC", 32], ["link", 64]]) if (o & bit) x[k] = toHex(at(3));
      if (!txtOn(x)) return null;
    }
    if (parts & 4) {
      const [sw, op, mineT, blur, rad, pad, gap] = at(7);
      if (sw & ~31) return null;
      ms.card = { on: true, run: !!(sw & 1), c: sw & 16 ? toHex(at(3)) : "", op, mineT, blur, rad, pad, gap, rim: !!(sw & 2), shade: !!(sw & 4), lift: !!(sw & 8) };
    }
    const norm = normMs(ms);
    if (!norm || JSON.stringify(norm) !== JSON.stringify(ms)) return null;
    return { ms: norm, end: i };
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
  const fx0 = joinFx(th.fx, th.fx2, th.fx3, th.fx4, th.fx5), v2 = fx0 && !isV1(fx0);
  // a code shares the look: only the channel and member lists' fine-tuning that shows (clShown)
  const fx = fx0 && (fx0.cl || fx0.ml) ? { ...fx0, cl: clShown(fx0), ml: mlShown(fx0) } : fx0;
  if (fx && !fx.cl) delete fx.cl;
  if (fx && !fx.ml) delete fx.ml;
  const ms = normMs(themeMs(th)), mso = msOn(ms); // (a stored theme: with its cards, mc)
  const bytes = [1, OPT.reduce((f, [k, bit]) => (c[k] ? f | bit : f), 0) | (sbits ? 16 : 0) | (fx ? 32 : 0) | (v2 ? 64 : 0) | (mso ? 128 : 0)];
  for (const k of ["bg", "panel", "text", "accent"]) bytes.push(...rgb(c[k]));
  for (const [k] of OPT) if (c[k]) bytes.push(...rgb(c[k]));
  if (sbits) bytes.push(sbits);
  if (fx) bytes.push(...(v2 ? fxBytes2(fx) : fxBytes(fx)));
  if (mso) bytes.push(...msBytes(ms));
  return "hive-theme:" + b64u([...bytes, ...name]);
}
function decode(code) {
  const m = CODE_RE.exec(String(code ?? "").trim());
  if (!m) return null;
  let b;
  try { const s = atob(m[1].replace(/-/g, "+").replace(/_/g, "/") + "===".slice((m[1].length + 3) % 4)); b = Uint8Array.from(s, (ch) => ch.charCodeAt(0)); } catch { return null; }
  if (b[0] !== 1 || b.length < 2 || ((b[1] & 64) && !(b[1] & 32))) return null;
  const has = OPT.filter(([, bit]) => b[1] & bit), sbAt = 2 + (4 + has.length) * 3;
  let end = sbAt + (b[1] & 16 ? 1 : 0), fx = null, ms = null;
  if (b.length < end) return null;
  if (b[1] & 32) { const r = fxRead(b, end, !!(b[1] & 64)); if (!r) return null; fx = r.fx; end = r.end; }
  if (b[1] & 128) { const r = msRead(b, end); if (!r) return null; ms = r.ms; end = r.end; }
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
  return { name: name || "Shared theme", c, scroll, fx, ms };
}
// what the contrast warning lists: [label, ratio, minimum]
function checks(t, fx, ms) {
  return [
    ["Text on the background", contrast(t.text, t.bg), 4.5],
    ["Text on panels", contrast(t.text, t.panel), 4.5],
    ["Text on the sidebar", contrast(t.text, t.side), 4.5],
    ["Text on the accent", contrast(t.onAccent, t.accent), 4.5],
    ["Accent against the background", contrast(t.accent, t.bg), 3],
    ...(t.box !== t.panel ? [["Text in the message box", contrast(t.boxText, t.box), 4.5]] : []),
    ["Scrollbar against the background", contrast(t.scrollThumb, t.bg), 2],
    ...fxChecks(fx, t),
    ...msChecks(normMs(ms), t, fx),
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
  applyMs();
  // app.js listens (the typing "pop" only listens to keys while the theme has it)
  try { document.dispatchEvent(new Event("hive-fx")); } catch {}
}
// Message style on the page: the theme's ms with your own override (setMsPers: prefs.chat bub, bubR, msTxt in
// app.js), its colours fixed up against what is behind the messages: the effects' backdrop, or your own
// background (its sample colours as dimmed on screen) when that is showing instead
let msPers = { bub: "theme", bubR: "theme", txt: "theme", card: "theme" };
function applyMs() {
  if (!shown) return;
  const fx = fxMode === "off" ? null : shown.r.fx, root = document.documentElement;
  const pic = shown.dim ? wallSamples(cur.wall).map((s) => mix(s, shown.r.t.bg, shown.dim / 100)) : null;
  setMs(root, shown.r.ms, shown.r.t, fx, msPers, pic, !shown.dim);
  // message cards: the hover lift only while things may move (Theme effects Full, motion allowed, no reduced motion)
  if (!fxMoves()) root.classList.remove("mc-lift");
}
function setMsPers(p) {
  p = p && typeof p === "object" ? p : {};
  msPers = { bub: MS_PERS.includes(p.bub) ? p.bub : "theme", bubR: MS_PERS.includes(p.bubR) ? p.bubR : "theme", txt: p.txt === "off" ? "off" : "theme",
    card: MS_PERS.includes(p.card) ? p.card : "theme" }; // (message cards: prefs.chat.mcard)
  applyMs();
}
function setFxMode(mode, motion) {
  fxMode = FX_MODES.includes(mode) ? mode : "full";
  if (motion !== undefined) fxMotion = ["system", "reduce", "full"].includes(motion) ? motion : "system";
  applyFx();
}
if (reducedMq) { try { reducedMq.addEventListener("change", applyFx); } catch {} }
// Effects only move while someone is looking (style.css: animation-play-state var(--fx-play)). They pause
// while the tab is hidden, after 15 s with the window in the background and no mouse over it, and after
// 2 minutes without a mouse move, key, touch or scroll wheel; any of those starts them again. All of this
// only while something can move (the page's effects, or a preview in Settings with them): with a plain
// theme, or effects Calm / Off, there are no listeners, no timer and nothing is written.
const FX_IDLE = 120000, FX_AWAY = 15000, FX_ACTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"];
let fxPlayV = "running", fxIdle = false, fxLast = 0, fxTimer = 0, fxWatching = false;
function fxPlay() {
  const v = fxWatching && (document.hidden || fxIdle) ? "paused" : "running";
  if (v === fxPlayV) return; // the property is inherited by the whole page: only write a real change
  fxPlayV = v;
  if (v === "running") document.documentElement.style.removeProperty("--fx-play");
  else document.documentElement.style.setProperty("--fx-play", v);
}
const fxAnyMove = () => !!document.querySelector(".fx-move"); // (the page itself is <html class="fx-move">)
function fxTick() {
  fxTimer = 0;
  if (!fxAnyMove()) return fxUnwatch();
  let focused = true;
  try { focused = document.hasFocus(); } catch {}
  const left = (focused ? FX_IDLE : FX_AWAY) - (Date.now() - fxLast);
  if (left > 0) { fxTimer = setTimeout(fxTick, left + 50); return; }
  fxIdle = true; // no timer while paused: the next mouse move or key starts it again
  fxPlay();
}
function fxAct() {
  fxLast = Date.now();
  if (fxIdle) { fxIdle = false; fxPlay(); }
  if (!fxTimer) fxTimer = setTimeout(fxTick, FX_AWAY);
}
// the window going to the background: pause 15 s from now unless the mouse comes back
function fxBlur() { fxLast = Date.now(); clearTimeout(fxTimer); fxTimer = setTimeout(fxTick, FX_AWAY + 50); }
function fxWatch() {
  if (fxWatching || typeof addEventListener !== "function") return;
  fxWatching = true;
  for (const k of FX_ACTS) addEventListener(k, fxAct, { capture: true, passive: true });
  addEventListener("focus", fxAct);
  addEventListener("blur", fxBlur);
  fxAct();
}
function fxUnwatch() {
  if (!fxWatching) return;
  fxWatching = false;
  for (const k of FX_ACTS) removeEventListener(k, fxAct, { capture: true });
  removeEventListener("focus", fxAct);
  removeEventListener("blur", fxBlur);
  clearTimeout(fxTimer); fxTimer = 0;
  fxIdle = false;
  fxPlay();
}
document.addEventListener("visibilitychange", () => { if (fxWatching && !document.hidden) fxAct(); fxPlay(); });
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
// the background, then the message style (its colours depend on what is behind the messages)
function applyWall() { applyWall0(); applyMs(); }
function applyWall0() {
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

// "Lighter effects" (your choice, never guessed from the device): html.fx-lite. style.css then draws glass panels
// over a pattern as a thicker tint instead of a live blur, bubbles over the effects' backdrop and message cards
// without the blur (and without their hover lift), and app.js stops the cards' chips and the floating panels' lean; nothing else changes. Kept per device (localStorage "hive-fx-lite" = "1"), since one computer can be slow
// and another fast; off unless you turn it on (first-time setup, or Settings → Accessibility).
const FX_LITE_KEY = "hive-fx-lite";
function fxLite() { try { return localStorage.getItem(FX_LITE_KEY) === "1"; } catch { return false; } }
function setFxLite(on) {
  try { if (on) localStorage.setItem(FX_LITE_KEY, "1"); else localStorage.removeItem(FX_LITE_KEY); } catch {}
  document.documentElement.classList.toggle("fx-lite", !!on);
  try { document.dispatchEvent(new Event("hive-fx")); } catch {} // (app.js: the channel cards' chips stop with it)
}
document.documentElement.classList.toggle("fx-lite", fxLite());
// boot: straight from storage, before app.js has run
try {
  let p = null;
  try { p = JSON.parse(readKey("hive-prefs")); } catch {}
  p = p && typeof p === "object" ? p : {};
  setFxMode(p.fx, p.look && typeof p.look === "object" ? p.look.motion : undefined);
  const ch = p.chat && typeof p.chat === "object" ? p.chat : {};
  setMsPers({ bub: ch.bub, bubR: ch.bubR, txt: ch.msTxt, card: ch.mcard });
  apply(readKey("hive-theme") || "system", p.themes, p.bg);
} catch (e) { console.error(e); }

window.HiveTheme = {
  guest: GUEST, PRESETS, PRESET_ORDER, GRADS, VARS, MAX_THEMES, MAX_IMGS, WALL_DEFAULT, SCROLL_DEFAULT,
  isHex, mix, contrast, derive, resolve, known, baseOf, scrollOf, normScroll, customOf, presetTokens, normThemes, normColors, normWall, cleanName,
  encode, decode, checks, gradCss, wallCss, dimFloor, wallSamples, setVars,
  // effects
  normFx, normGrad, normKeep, themeFx, themeKeep, fxCardsOnly, FX_SIDE, CL, CL_DEF, SLIDE_MS, normCl, clShown, ML, ML_DEF, FX_MEM, fxOf, presetFx, setFx, FX_HINTS, fxGradCss, setFxMode, fxMoves, fxMode: () => fxMode, fxLite, setFxLite, GRAD_TYPES, GRAD_ANIMS, SKIES, SKY, FX_MODES,
  TEXT_ANIMS, FX_GRADS, MAX_STOPS, PAT_DEFAULT, evenPos, isV1,
  // message style (bubbles, message text)
  normMs, msOn, msShown, msOf, presetMs, setMs, msStyle, setMsPers, msPers: () => ({ ...msPers }), MS_FONTS, MS_FONT_KEYS, MS_SHADOWS, MS_PERS, MS_BUB, MS_TXT,
  MS_CARD, normMsCard, themeMs, // (message cards)
  apply, current: () => ({ ...cur, shown }), loadImg, listImgs, addImg, delImg, dropAllImgs,
};
})();

// The loading screen's watchdog (index.html #boot; app.js loadingDone removes the screen). This is the one script
// that runs before the page is parsed, so it lives here: when a script Hive starts with can't be loaded (network,
// a failed integrity check) or app.js throws before its start has begun, the screen says "Hive couldn't start"
// with Reload at once, instead of only "taking longer than usual" after 12 s. Errors once app.js has started
// (#boot has data-run) are app.js's own business, and lazy parts (parts/*.js) report their own.
if (typeof addEventListener === "function") addEventListener("error", (e) => {
  const t = e.target, script = !!t && t.tagName === "SCRIPT";
  const src = script ? t.src || "" : e.filename || "";
  if (!/\/(config|qr|app)\.js(\?|$)|supabase/.test(src)) return;
  const b = document.getElementById("boot");
  if (!b || b.dataset.done || (!script && b.dataset.run)) return;
  b.classList.add("boot-failed");
}, true);

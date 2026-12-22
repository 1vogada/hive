import { store } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { prefs } from "./prefs.js";
import { usBtn, usId } from "./page.js";
import {
  tedColor, tedGroup, tedHead, tedNote, tedOff, tedRange, tedRow, tedSelect, tedSwitch,
} from "./editor-parts.js";

// --- effect themes: the Effects part of the custom theme editor (theme.js "effects" for the format)
// why nothing moves although Effects is "full" ("" when things do move)
export function usFxStill() {
  if (prefs.fx !== "full") return "";
  if (prefs.look.motion === "reduce") return " Nothing moves right now: Animations (above) is set to Reduce motion.";
  if (prefs.look.motion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches) return " Nothing moves right now: your device asks for reduced motion (Animations, above, can allow it).";
  return "";
}
// effects to start from, in a theme's own colours
function usFxStarter(c) {
  const a = c.accent, stops = [a, HiveTheme.mix(a, "#ff3ea5", 0.55), HiveTheme.mix(a, "#3ec8ff", 0.55)];
  return { glow: { c: "", s: 35, names: true, text: false, chans: true, heads: true },
    bg: { stops: stops.slice(), deg: 135, type: "linear", anim: "drift", speed: 4, vis: 35 },
    ac: { stops: stops.slice(), deg: 90, type: "linear", anim: "drift", speed: 5 },
    use: { app: true, panels: false, rail: false, accent: true, text: true, box: true }, glass: 0, sky: "none", shimmer: true, pulse: false, hover: true, speed: 5,
    ta: "none", tai: 8 }; // (normFx's own defaults: the Text animation section showed an empty choice and "undefined s" before)
}
// a gradient for message text to start from: the text colour toward the accent and back
const usMtStarter = (c) => ({ stops: [c.text, HiveTheme.mix(c.text, c.accent, 0.7), c.text], deg: 90, type: "linear", anim: "drift", speed: 3, vis: 40 });

// The theme editor's layout on this device (not synced: a big screen and a laptop want different ones):
// split = the settings column's share of the width, h = the preview's height, float = the preview as a
// window over the editor at x, y with width w, open = which Effects sections are open.
const TED_LAY = "hive-ted-layout";
export function tedLay() {
  const o = store.json(TED_LAY, {}) || {}, num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, +v)) : d);
  // (redesign) split 0.55: the settings get a little more room than the preview at first
  return { split: num(o.split, 0.25, 0.75, 0.55), h: Math.round(num(o.h, 160, 640, 210)), float: o.float === true,
    x: Math.round(num(o.x, -1, 4000, -1)), y: Math.round(num(o.y, -1, 4000, -1)), w: Math.round(num(o.w, 280, 1400, 460)), // x, y -1: not placed yet
    open: o.open && typeof o.open === "object" ? Object.fromEntries(Object.entries(o.open).filter(([k, v]) => /^[a-z]{1,12}$/.test(k) && typeof v === "boolean")) : {} };
}
export const tedLaySave = (patch) => store.set(TED_LAY, JSON.stringify({ ...tedLay(), ...patch }));
// a part of the theme editor you can fold away; remembers whether it was open. (redesign) Folded unless you opened
// it (layout.md progressive disclosure: the editor opens as a short list you can scan), and its title row says what
// is set in it right now (tedSums fills the .us-fx-sum after every change), so a folded section still tells you.
export function usFxSec(key, title, ...kids) {
  const open = tedLay().open[key] === true;
  const d = mkEl("details", { class: "us-fx-sec", open },
    mkEl("summary", { class: "us-fx-h" }, mkEl("span", { class: "us-fx-t", text: title }), mkEl("span", { class: "us-fx-sum", "data-sum": key })), ...kids);
  d.dataset.k = "sec-" + key;
  d.ontoggle = () => { if ((tedLay().open[key] === true) !== d.open) tedLaySave({ open: { ...tedLay().open, [key]: d.open } }); };
  return d;
}
// what each folded section of the theme editor holds, in a few words (st: the editor's state, theme.js formats)
function tedSum(key, st) {
  const fx = st.fx, ms = st.ms, on = (n, all) => (n ? `${n} of ${all} on` : "Off");
  const grad = (g) => !g ? "Off" : `${{ linear: "Linear", radial: "Radial", conic: "Conic" }[g.type] || "Linear"}, ${g.stops.length} colours` + (g.anim && g.anim !== "none" ? `, ${g.anim === "rotate" ? "rotating" : "drifting"}` : "");
  switch (key) {
    case "sb": { const s = st.scroll; return [s.size === "normal" ? "Normal" : "Thin", s.shape === "square" ? "square" : "rounded", s.show === "scrolling" ? "while scrolling" : "always shown"].join(", "); }
    case "bub": return !ms || !ms.bub.on ? "Off" : ms.card && ms.card.on ? "On, but cards replace them" : ms.bub.mineR ? "On, mine on the right" : "On";
    case "mcard": { const c = ms && ms.card; return !c || !c.on ? "Off" : (c.run ? "One per group" : "One per message") + (c.blur && c.op < 100 ? ", frosted" : ""); }
    case "mtx": {
      if (!ms) return "Hive's usual text";
      const x = ms.txt, d = HiveTheme.MS_TXT;
      const n = ["font", "size", "wt", "lh", "ls", "shadow", "it", "up", "mineC", "otherC", "link"].filter((k) => x[k] !== d[k]).length;
      return n ? (x.font && HiveTheme.MS_FONTS[x.font] ? HiveTheme.MS_FONTS[x.font][0] + (n > 1 ? `, ${n - 1} more` : "") : `${n} changed`) : "Hive's usual text";
    }
  }
  if (!fx) return "";
  switch (key) {
    case "glow": { const g = fx.glow, parts = ["names", "text", "chans", "heads"].filter((k) => g[k]).length; return !g.s || !parts ? "Off" : `Strength ${g.s}, on ${parts} of 4`; }
    case "bg": return grad(fx.bg);
    case "sky": return fx.sky === "none" || !HiveTheme.SKY[fx.sky] ? "None" : HiveTheme.SKY[fx.sky].name;
    case "ac": return grad(fx.ac);
    case "mt": return fx.mt ? "Gradient" + (fx.glow.text ? " and glow" : "") : fx.glow.text ? "Glow" : "Off";
    case "ta": return !fx.ta || fx.ta === "none" ? "None" : `${{ shine: "Shine", spot: "Spotlight", glint: "Glint" }[fx.ta] || fx.ta}, every ${fx.tai} s`;
    case "motion": return on(["shimmer", "pulse", "hover", "pop", "popMsg"].filter((k) => fx[k]).length, 5);
    case "side": { const l = [fx.cards && "Cards", fx.sideClear && "see-through", fx.sideCard && "glass card"].filter(Boolean); return l.length ? l.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Off"; }
    case "mem": { const l = [fx.memCards && "Cards", fx.memClear && "see-through", fx.memCard && "glass card"].filter(Boolean); return l.length ? l.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Off"; }
  }
  return "";
}
export function tedSums(root, st) {
  for (const el of root.querySelectorAll(".us-fx-sum[data-sum]")) { const t = tedSum(el.dataset.sum, st); if (el.textContent !== t) el.textContent = t; }
}

// A gradient (theme.js normGrad): 2-10 colours, each at a position on the bar (drag its handle, arrow keys,
// or the % field); reorder by dragging the swatches (or the grip and arrow keys); add a colour between
// two; reverse; even spacing; presets; type, angle, animation, speed (and how much shows through, for a
// backdrop). g is edited in place; change() after every change. still: a gradient that never moves (message
// bubbles): no animation and speed.
export function usGradEd(g, label, change, withVis, still = false) {
  const MAX = HiveTheme.MAX_STOPS;
  const box = mkEl("div", { class: "us-grad", role: "group", "aria-label": label });
  const posOf = () => (Array.isArray(g.pos) && g.pos.length === g.stops.length ? g.pos.slice() : HiveTheme.evenPos(g.stops.length));
  let sel = -1; // the colour picked last: a new one goes after it
  const strip = mkEl("div", { class: "us-grad-pv", "aria-hidden": "true" });
  const handles = mkEl("div", { class: "us-grad-hs" });
  const bar = mkEl("div", { class: "us-grad-bar" }, strip, handles);
  const stopsEl = mkEl("div", { class: "us-grad-stops" });
  const tools = mkEl("div", { class: "us-btns us-grad-tools" });
  const paint = () => {
    const p = posOf();
    strip.style.background = `linear-gradient(90deg, ${g.stops.map((s, i) => `${s} ${p[i]}%`).join(", ")})`;
    handles.querySelectorAll(".us-grad-h").forEach((h, i) => {
      h.style.left = p[i] + "%"; h.style.setProperty("--c", g.stops[i]);
      h.setAttribute("aria-valuenow", p[i]); h.setAttribute("aria-valuetext", p[i] + "%");
    });
    stopsEl.querySelectorAll(".us-grad-pos").forEach((f, i) => { if (document.activeElement !== f) f.value = p[i]; });
    const even = tools.querySelector(".us-grad-even");
    if (even) even.disabled = !g.pos;
  };
  const changed = () => { paint(); change(); };
  // a colour's position, kept between its neighbours (colours never pass each other on the bar)
  const setPos = (i, v) => {
    const p = posOf();
    p[i] = Math.round(Math.max(i ? p[i - 1] : 0, Math.min(i < p.length - 1 ? p[i + 1] : 100, v)));
    g.pos = p;
    changed();
  };
  // colour a goes to place b; the positions stay where they are
  const move = (a, b) => {
    if (b < 0 || b >= g.stops.length || a === b) return false;
    const [c] = g.stops.splice(a, 1);
    g.stops.splice(b, 0, c);
    sel = b; draw(); change();
    return true;
  };
  const add = () => {
    const n = g.stops.length, p = posOf();
    let i = sel >= 0 && sel < n - 1 ? sel : sel === n - 1 ? n - 2 : -1;
    if (i < 0) { i = 0; for (let j = 1; j < n - 1; j++) if (p[j + 1] - p[j] > p[i + 1] - p[i]) i = j; } // the widest gap
    g.stops.splice(i + 1, 0, HiveTheme.mix(g.stops[i], g.stops[i + 1], 0.5));
    if (g.pos) { p.splice(i + 1, 0, Math.round((p[i] + p[i + 1]) / 2)); g.pos = p; }
    sel = i + 1; draw(); change();
    const f = stopsEl.querySelectorAll("input[type=color]")[sel];
    if (f) f.focus();
  };
  let dragFrom = -1;
  const draw = () => {
    handles.textContent = ""; stopsEl.textContent = ""; tools.textContent = "";
    const p = posOf(), n = g.stops.length;
    g.stops.forEach((s, i) => {
      const h = mkEl("button", { type: "button", class: "us-grad-h", role: "slider", "aria-label": `${label}: position of colour ${i + 1}`, "aria-valuemin": "0", "aria-valuemax": "100" });
      h.onpointerdown = (e) => {
        if (e.button) return;
        e.preventDefault(); h.focus(); sel = i;
        try { h.setPointerCapture(e.pointerId); } catch {}
        const r = bar.getBoundingClientRect();
        h.onpointermove = (ev) => setPos(i, ((ev.clientX - r.left) / r.width) * 100);
        h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
      };
      h.onkeydown = (e) => {
        const step = e.shiftKey ? 10 : 1, at = posOf()[i];
        const to = { ArrowLeft: at - step, ArrowDown: at - step, ArrowRight: at + step, ArrowUp: at + step, Home: 0, End: 100, PageDown: at - 10, PageUp: at + 10 }[e.key];
        if (to === undefined) return;
        e.preventDefault(); setPos(i, to);
      };
      h.onfocus = () => { sel = i; };
      handles.append(h);
      const pick = mkEl("input", { type: "color", class: "us-color", value: s, "aria-label": `${label}: colour ${i + 1} of ${n}` });
      pick.oninput = () => { g.stops[i] = pick.value; changed(); };
      pick.onfocus = () => { sel = i; };
      const pos = mkEl("input", { type: "number", class: "us-grad-pos", min: "0", max: "100", step: "1", value: String(p[i]), "aria-label": `${label}: position of colour ${i + 1}, in %` });
      pos.onchange = () => { if (pos.value !== "" && Number.isFinite(+pos.value)) setPos(i, +pos.value); pos.value = posOf()[i]; };
      pos.onfocus = () => { sel = i; };
      const grip = mkEl("button", { type: "button", class: "icon-btn us-grad-grip", text: "⠿", draggable: "true", title: "Drag to move this colour (or use the arrow keys)", "aria-label": `Move colour ${i + 1} (left and right arrow keys)` });
      grip.onkeydown = (e) => {
        const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
        if (!d) return;
        e.preventDefault();
        if (move(i, i + d)) stopsEl.querySelectorAll(".us-grad-grip")[i + d].focus();
      };
      grip.ondragstart = (e) => { dragFrom = i; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch {} };
      grip.ondragend = () => { dragFrom = -1; stopsEl.querySelectorAll(".us-grad-stop").forEach((x) => x.classList.remove("drop")); };
      const kids = [grip, pick, mkEl("span", { class: "us-grad-at" }, pos, mkEl("span", { class: "us-grad-pct", text: "%", "aria-hidden": "true" }))];
      if (n > 2) kids.push(mkEl("button", { type: "button", class: "icon-btn us-grad-del", title: "Remove this colour", "aria-label": `Remove colour ${i + 1}`, ico: "x",
        onclick: () => { const q = posOf(); g.stops.splice(i, 1); q.splice(i, 1); g.pos = g.pos ? q : null; sel = -1; draw(); change(); } }));
      const sw = mkEl("span", { class: "us-grad-stop" + (i === sel ? " sel" : "") }, ...kids);
      sw.ondragover = (e) => { if (dragFrom < 0) return; e.preventDefault(); sw.classList.add("drop"); };
      sw.ondragleave = () => sw.classList.remove("drop");
      sw.ondrop = (e) => { e.preventDefault(); const from = dragFrom; dragFrom = -1; move(from, i); };
      stopsEl.append(sw);
    });
    if (n < MAX) tools.append(mkEl("button", { type: "button", class: "us-grad-btn", text: "Add colour", title: `Add a colour after the one picked last (up to ${MAX})`, onclick: add }));
    tools.append(
      mkEl("button", { type: "button", class: "us-grad-btn", text: "Reverse", title: "Reverse the order of the colours", onclick: () => {
        const q = posOf(); g.stops.reverse(); if (g.pos) g.pos = q.map((x) => 100 - x).reverse(); sel = -1; draw(); change();
      } }),
      mkEl("button", { type: "button", class: "us-grad-btn us-grad-even", text: "Even spacing", title: "Space the colours evenly", disabled: !g.pos, onclick: () => { g.pos = null; changed(); } }));
    paint();
  };
  // presets fill the colours (and positions)
  const presets = mkEl("div", { class: "us-grad-presets", role: "group", "aria-label": label + ": start from a preset" });
  for (const [k, pr] of Object.entries(HiveTheme.FX_GRADS)) {
    const b = mkEl("button", { type: "button", class: "us-grad-chip", title: pr.name, "aria-label": "Preset: " + pr.name });
    b.dataset.k = k;
    b.style.background = `linear-gradient(90deg, ${pr.stops.map((s, i) => (pr.pos ? `${s} ${pr.pos[i]}%` : s)).join(", ")})`;
    b.onclick = () => { g.stops = pr.stops.slice(); g.pos = pr.pos ? pr.pos.slice() : null; sel = -1; draw(); change(); };
    presets.append(b);
  }
  draw();
  // a radial gradient has no angle: the row stays where it is, dimmed with the reason, instead of vanishing
  const dirRow = tedRange("Angle", 0, 358, g.deg, "°", (v) => { g.deg = v; change(); });
  const setDir = () => { dirRow.querySelector(".us-row-title").textContent = g.type === "conic" ? "Start angle" : "Angle"; tedOff(dirRow, g.type === "radial" && "A radial gradient spreads from the middle."); };
  setDir();
  box.append(mkEl("div", { class: "us-grad-main" }, bar, stopsEl, tools), tedRow("Presets", presets, { cls: "us-grad-pre" }),
    tedSelect("Type", [["linear", "Linear"], ["radial", "Radial"], ["conic", "Conic"]], g.type, (v) => { g.type = v; setDir(); change(); }),
    dirRow,
    ...(still ? [] : [tedSelect("Animation", [["none", "None"], ["drift", "Drift"], ["rotate", "Rotate"]], g.anim, (v) => { g.anim = v; change(); }),
      tedRange("Speed", 1, 10, g.speed, "", (v) => { g.speed = v; change(); })]));
  if (withVis) box.append(tedRange("Strength", 5, 100, g.vis, "%", (v) => { g.vis = v; change(); }, { desc: "Shows less than this where text would be hard to read." }));
  return box;
}

// The Effects block: st.fx is edited in place (null = no effects); st.keep holds what a switch turned off
// (theme.js normKeep), so turning it on again brings back exactly what was there. draw() redraws the preview.
export function usFxBlock(st, draw) {
  const wrap = mkEl("div", { class: "us-fx us-ted-part" });
  const keep = () => st.keep || (st.keep = {});
  const clone = (x) => JSON.parse(JSON.stringify(x));
  let tiles = []; // the pattern tiles' redraws (the theme's colours or the pattern's options changed) and the automatic colours'
  const paintTiles = () => tiles.forEach((f) => f());
  st.onDraw = paintTiles;
  const render = () => {
    // a switch that redraws the block keeps the focus (found again by its data-k)
    const keepK = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.k || "" : "";
    const refocus = () => { const k = keepK && wrap.querySelector(`[data-k="${keepK}"]`); if (k) k.focus(); };
    wrap.textContent = "";
    tiles = [];
    wrap.append(tedHead("Effects", "Glow, gradients, a backdrop and motion. Themes with them carry the ✨ mark."),
      tedSwitch("Glow, gradients and motion", !!st.fx, (on) => {
        if (on) { st.fx = keep().fx ? clone(keep().fx) : usFxStarter(st.c); delete keep().fx; }
        else { keep().fx = st.fx; st.fx = null; }
        render(); draw();
      }, { key: "on", cls: "us-ted-master" }));
    if (prefs.fx !== "full") wrap.append(tedNote(prefs.fx === "off" ? "Theme effects are Off (Appearance, above): this theme shows its plain colours until you turn them on. The preview shows them anyway." : "Theme effects are Calm (Appearance, above): colours and glow, but nothing moves."));
    else if (usFxStill()) wrap.append(tedNote(usFxStill().trim()));
    const fx = st.fx;
    if (!fx) {
      if (keep().fx) wrap.append(tedNote("Your effects are kept: turn this on again to get them back."));
      return refocus();
    }
    if (!fx.pat) fx.pat = { ...HiveTheme.PAT_DEFAULT };
    const flag = (o, k, title, more = {}, after = null) => tedSwitch(title, o[k], (on) => { o[k] = on; if (after) after(on); draw(); }, more);
    const range = (title, o, k, min, max, unit, more = {}) => tedRange(title, min, max, o[k], unit, (v) => { o[k] = v; draw(); }, more);
    const color = (title, auto, o, k, shown) => {
      const row = tedColor(title, o[k], (v) => { o[k] = v; draw(); paintTiles(); }, { auto, shown });
      tiles.push(row.sync);
      return row;
    };
    // a gradient that can be switched off (bg, ac, mt): off keeps it in keep[k], on brings it back
    const gradSwitch = (k, title, starter, onFresh) => tedSwitch(title, !!fx[k], (on) => {
      if (on) { if (keep()[k]) { fx[k] = clone(keep()[k]); delete keep()[k]; } else { fx[k] = starter(); onFresh(); } }
      else { keep()[k] = fx[k]; fx[k] = null; }
      render(); draw();
    }, { key: k, cls: "us-ted-master" });
    // glow
    wrap.append(usFxSec("glow", "Glow",
      color("Colour", "Same as the accent", fx.glow, "c", () => st.c.accent),
      range("Strength", fx.glow, "s", 0, 100, ""),
      tedGroup("Glow on", flag(fx.glow, "names", "Names"), flag(fx.glow, "text", "Message text", { key: "gtext" }, () => render()),
        flag(fx.glow, "chans", "Channel names"), flag(fx.glow, "heads", "Headings"))));
    // the backdrop gradient
    const bgKids = [gradSwitch("bg", "Use a background gradient", () => ({ ...usFxStarter(st.c).bg }), () => { fx.use.app = true; })];
    if (fx.bg) {
      bgKids.push(usGradEd(fx.bg, "Background gradient", draw, true),
        tedGroup("Show it", flag(fx.use, "app", "Behind the app"), flag(fx.use, "panels", "See-through panels"), flag(fx.use, "rail", "On the server rail")),
        range("Glass blur", fx, "glass", 0, 24, "px", { desc: "Behind see-through panels." }));
    }
    wrap.append(usFxSec("bg", "Background gradient", ...bgKids));
    // the backdrop pattern: small tiles to pick from, then its options
    const grid = mkEl("div", { class: "us-sky-grid", role: "radiogroup", "aria-label": "Backdrop pattern" });
    const gname = usId();
    for (const k of HiveTheme.SKIES) {
      const id = usId(), info = HiveTheme.SKY[k];
      const r = mkEl("input", { type: "radio", name: gname, id, value: k, class: "us-tcard-in" });
      r.checked = fx.sky === k;
      r.dataset.k = "sky-" + k;
      r.onchange = () => { if (!r.checked) return; fx.sky = k; render(); draw(); };
      const tile = mkEl("span", { class: "us-sky-tile", "aria-hidden": "true" });
      const paint = () => {
        const tt = HiveTheme.derive(st.c, null, st.scroll);
        HiveTheme.setVars(tile, tt);
        // smaller and stronger than on the page, so a 54 px tile shows what the pattern is (in its colour)
        HiveTheme.setFx(tile, k === "none" ? null : HiveTheme.normFx({ sky: k, pat: { ...fx.pat, size: Math.min(fx.pat.size, 45), dens: 200, op: 200 } }), tt, false);
      };
      paint(); tiles.push(paint);
      grid.append(mkEl("div", { class: "us-sky-card" + (fx.sky === k ? " on" : "") }, r,
        mkEl("label", { for: id, title: info ? info.name : "None" }, tile, mkEl("span", { class: "us-sky-name", text: info ? info.name : "None" }))));
    }
    const skyKids = [grid];
    if (fx.sky !== "none") {
      const p = fx.pat, info = HiveTheme.SKY[fx.sky], done = () => paintTiles();
      const moving = p.mot ? p.mot === "move" : info.move;
      skyKids.push(color("Pattern colour", "From the theme", p, "c", () => HiveTheme.derive(st.c, null, st.scroll).accent),
        range("Size", p, "size", 50, 200, "%", { done }),
        tedOff(range("Density", p, "dens", 50, 200, "%", { done }), !info.dens && `${info.name} has a fixed density.`),
        range("Strength", p, "op", 10, 200, "%", { done, desc: "Shows less than this where text would be hard to read." }),
        tedSelect("Motion", [["still", "Still"], ["move", fx.sky === "stars" ? "Twinkling" : "Slow drift"]], moving ? "move" : "still", (v) => { p.mot = v; draw(); }));
    }
    wrap.append(usFxSec("sky", "Backdrop pattern", ...skyKids));
    // the accent gradient
    const acKids = [gradSwitch("ac", "Use an accent gradient", () => ({ ...usFxStarter(st.c).ac }), () => { fx.use.accent = fx.use.text = true; })];
    if (fx.ac) {
      acKids.push(usGradEd(fx.ac, "Accent gradient", draw, false),
        tedGroup("Use it for", flag(fx.use, "accent", "Buttons and highlights"), flag(fx.use, "text", "Names and headings"), flag(fx.use, "box", "Message box border")),
        tedNote("Colours that would be hard to read are moved toward the text colour."));
    }
    wrap.append(usFxSec("ac", "Accent gradient", ...acKids));
    // the message text itself
    const mtKids = [gradSwitch("mt", "Message text in its own gradient", () => usMtStarter(st.c), () => {})];
    if (fx.mt) mtKids.push(usGradEd(fx.mt, "Message text gradient", draw, false));
    mtKids.push(flag(fx.glow, "text", "Glow on message text", { key: "mtglow" }, (on) => { if (on && !fx.glow.s) fx.glow.s = 35; render(); }),
      tedNote("Colours stay readable. Code, spoilers, links, mentions and emoji keep their own look, and in long chats only the newest messages move."));
    wrap.append(usFxSec("mt", "Message text", ...mtKids));
    // text animation
    wrap.append(usFxSec("ta", "Text animation",
      tedSelect("Animation", [["none", "None"], ["shine", "Shine and sparkle"], ["spot", "Spotlight"], ["glint", "Sparkle"]], fx.ta, (v) => { fx.ta = v; render(); draw(); },
        { key: "ta", desc: "On names, headings, channel names and gradient message text." }),
      tedOff(range("Every", fx, "tai", 4, 20, "s"), fx.ta === "none" && "Pick an animation first."),
      tedNote("Nothing moves with Theme effects on Calm or Off, or with reduced motion.")));
    // motion and pop
    wrap.append(usFxSec("motion", "Motion and pop",
      flag(fx, "shimmer", "Shimmer on the open channel"), flag(fx, "pulse", "Pulsing online dots"), flag(fx, "hover", "Glow on hover and focus"),
      flag(fx, "pop", "Pop", { desc: "The letters you type light up." }), flag(fx, "popMsg", "New messages glow once"),
      range("Animation speed", fx, "speed", 1, 10, "")));
    // the channel list (fx.cards, sideClear, sideCard; theme.js sideStyle, app.js cardEnd / tilt) and the member list
    // (fx.memCards, memClear, memCard; memberfx), one builder for both. Search: US_FIND "Channel cards…", "Member cards…"
    // the channel cards' direction (fx.cardsL): kept in keep.cardsL while the cards are off, so it comes back with them;
    // the member cards' is in their fine-tuning (fx.ml.right: they slide left unless it is set)
    // their fine-tuning (fx.cl / fx.ml, theme.js CL / ML): each switch's options show only while it is on, in a part of
    // their own you can fold; values are kept while a switch is off (theme.js normFx keeps them; only those that show go
    // in a code)
    const listSec = (L) => {
      const o = fx[L.o] && typeof fx[L.o] === "object" ? fx[L.o] : (fx[L.o] = {});
      const ov = (k) => (k in o && o[k] != null ? o[k] : L.def[k]);
      const dirOpts = [["left", "Left"], ["right", "Right"]], dirRow = (value, set) => tedSelect("Cards slide to the", dirOpts, value, (v) => { set(v); draw(); }, { key: L.pre + "dir" });
      const dir = () => {
        if (L.mem) return dirRow(o.right ? "right" : "left", (v) => { if (v === "right") o.right = 1; else delete o.right; });
        return dirRow((fx.cards ? fx.cardsL : fx.cardsL || keep().cardsL) ? "left" : "right", (v) => {
          if (v === "left") { fx.cardsL = true; if (!fx.cards) keep().cardsL = true; } else { delete fx.cardsL; delete keep().cardsL; }
        });
      };
      const oRange = (title, k, min, max, unit, more = {}, shown = ov(k)) => tedRange(title, min, max, shown, unit, (v) => { o[k] = v; draw(); }, { key: L.pre + k, ...more });
      const kids = [flag(fx, L.cards, L.cardsLabel, { key: L.cards, desc: L.cardsDesc, cls: "us-ted-master" }, (on) => {
        if (!L.mem) { if (on) { if (keep().cardsL) fx.cardsL = true; delete keep().cardsL; } else if (fx.cardsL) keep().cardsL = true; }
        render();
      })];
      if (fx[L.cards]) {
        const chips = tedSwitch("Chips fly off at the knock", !o.noChip, (on) => { if (on) delete o.noChip; else o.noChip = 1; render(); draw(); }, { key: L.pre + "chips" });
        kids.push(usFxSec(L.subs[0], "Card options",
          dir(),
          oRange("Slide distance", "slide", 0, 24, "px", { desc: "0: the cards don't move." }),
          oRange("Slide speed", "slideS", 1, 10, ""),
          oRange("Knock strength", "knock", 0, 200, "%"),
          chips,
          ...(o.noChip ? [] : [oRange("Number of chips", "chipN", 25, 250, "%"), oRange("Chip size", "chipS", 50, 250, "%")]),
          oRange("Corners", "cRad", 0, 20, "px"),
          oRange("Room inside", "cPad", 2, 14, "px"),
          oRange(L.mem ? "Space between people" : "Space between cards", "cGap", 0, 16, "px"),
          oRange("Accent tint", "cTint", 0, 200, "%", { desc: `Never so strong that ${L.names} get hard to read.` })));
      }
      kids.push(flag(fx, L.clear, L.clearLabel, { key: L.clear, desc: L.clearDesc, cls: "us-ted-master" }, () => render()));
      if (fx[L.clear]) kids.push(usFxSec(L.subs[1], "See-through options",
        oRange("Amount", "clear", 0, 100, "%", { desc: fx[L.card] ? "100%: fully clear. Also sets the glass card." : "100%: fully clear." })));
      kids.push(flag(fx, L.card, "Floating glass card", { key: L.card, desc: "Rounded corners, and it leans a little toward the mouse.", cls: "us-ted-master" }, () => render()));
      if (fx[L.card]) kids.push(usFxSec(L.subs[2], "Glass card options",
        oRange("Tilt", "tilt", 0, 200, "%", { desc: "0: it doesn't lean." }),
        oRange("Glass blur", "gBlur", 0, 40, "px", { desc: "Shows over a pattern or a sharp gradient edge." }, ov("gBlur") == null ? fx.glass || 12 : ov("gBlur")),
        ...(fx[L.clear] ? [] : [oRange("Glass opacity", "gFill", 0, 100, "%")]),
        oRange("Accent tint", "gTint", 0, 50, "%"),
        oRange("Corners", "gRad", 0, 28, "px"),
        oRange("Margin around it", "gGap", 0, 24, "px"),
        oRange("Rim highlight", "gRim", 0, 200, "%")));
      if (fx[L.cards] || fx[L.clear] || fx[L.card]) kids.push(tedRow(`Reset the ${L.noun}`, usBtn("Reset", () => { fx[L.o] = {}; render(); draw(); }), { desc: "Every option above back to how it started." }));
      kids.push(tedNote(L.help));
      wrap.append(usFxSec(L.sec, L.title, ...kids));
    };
    listSec({ sec: "side", title: "Channel list", noun: "channel list", names: "channel names", cards: "cards", clear: "sideClear", card: "sideCard", o: "cl", def: HiveTheme.CL_DEF,
      subs: ["sidecards", "sideclear", "sideglass"], pre: "cl-", cardsLabel: "Channel cards", cardsDesc: "Each channel is a small card that slides, knocks and sheds chips when you point at it.",
      clearLabel: "See-through channel list", clearDesc: "The backdrop shows behind it.",
      help: "Nothing moves with Theme effects on Calm or Off, with reduced motion or on touch screens. Lighter effects drops the chips and the blur. Narrow windows keep the plain list." });
    listSec({ mem: true, sec: "mem", title: "Member list", noun: "member list", names: "names", cards: "memCards", clear: "memClear", card: "memCard", o: "ml", def: HiveTheme.ML_DEF,
      subs: ["memcards", "memclear", "memglass"], pre: "ml-", cardsLabel: "Member cards", cardsDesc: "Each person is a small card that slides, knocks and sheds chips when you point at it.",
      clearLabel: "See-through member list", clearDesc: "The backdrop shows behind it. Wide windows only.",
      help: "Nothing moves with Theme effects on Calm or Off, with reduced motion or on touch screens. Lighter effects drops the chips and the blur." });
    refocus();
  };
  render();
  return wrap;
}

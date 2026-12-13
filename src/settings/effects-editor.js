import { store } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { prefs } from "./prefs.js";
import { usBtn, usId, usP, usRange, usSelect, usSwitch } from "./page.js";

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

// (redesign) a theme editor row whose setting depends on another: dimmed and its controls disabled, with the reason
// under its label (why = "" or false: usable again). Nothing is hidden, so the row doesn't jump in or out of the list.
export function usTedOff(row, why) {
  row.classList.toggle("off", !!why);
  for (const c of row.querySelectorAll("input, select, button")) if (!c.closest(".us-ted-why")) c.disabled = !!why;
  let w = row.querySelector(":scope > .us-ted-why");
  if (why && !w) row.append(w = mkEl("span", { class: "us-ted-why" }));
  if (w) { w.textContent = why || ""; w.hidden = !why; }
  return row;
}

// (redesign) the heading of one part of the theme editor (Colours, Effects, Messages): a title and one line about it
export const usTedHead = (title, desc) => mkEl("div", { class: "us-ted-head" }, mkEl("h4", { class: "us-ted-sub", text: title }), desc && mkEl("p", { class: "us-desc us-ted-lead", text: desc }));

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
  const tools = mkEl("div", { class: "us-grad-tools" });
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
      if (n > 2) kids.push(mkEl("button", { type: "button", class: "icon-btn us-grad-del", title: "Remove this colour", "aria-label": `Remove colour ${i + 1}`, text: "✕",
        onclick: () => { const q = posOf(); g.stops.splice(i, 1); q.splice(i, 1); g.pos = g.pos ? q : null; sel = -1; draw(); change(); } }));
      const sw = mkEl("span", { class: "us-grad-stop" + (i === sel ? " sel" : "") }, ...kids);
      sw.ondragover = (e) => { if (dragFrom < 0) return; e.preventDefault(); sw.classList.add("drop"); };
      sw.ondragleave = () => sw.classList.remove("drop");
      sw.ondrop = (e) => { e.preventDefault(); const from = dragFrom; dragFrom = -1; move(from, i); };
      stopsEl.append(sw);
    });
    if (n < MAX) tools.append(mkEl("button", { type: "button", class: "us-grad-add", text: "+ Colour", title: `Add a colour after the one picked last (up to ${MAX})`, onclick: add }));
    tools.append(
      mkEl("button", { type: "button", class: "us-grad-btn", text: "⇄ Reverse", title: "Reverse the order of the colours", onclick: () => {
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
  const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
  const tid = usId(), aid = usId(), did = usId(), sid = usId(), vid = usId();
  const dirRow = row(g.type === "conic" ? "Start angle" : "Angle", usRange(did, 0, 358, g.deg, "°", (v) => { g.deg = v; change(); }), did);
  // (redesign) a radial gradient has no angle: the row stays where it is, dimmed with the reason, instead of vanishing
  const setDir = () => { dirRow.querySelector(".us-row-title").textContent = g.type === "conic" ? "Start angle" : "Angle"; usTedOff(dirRow, g.type === "radial" && "A radial gradient spreads from the middle, so it has no angle."); };
  setDir();
  box.append(bar, stopsEl, tools, mkEl("div", { class: "us-grad-pre" }, mkEl("span", { class: "us-grad-pre-l", text: "Presets" }), presets),
    row("Type", usSelect(tid, [["linear", "Linear"], ["radial", "Radial"], ["conic", "Conic (around a point)"]], g.type, (v) => { g.type = v; setDir(); change(); }), tid),
    dirRow,
    ...(still ? [] : [row("Animation", usSelect(aid, [["none", "None"], ["drift", "Drift"], ["rotate", "Rotate"]], g.anim, (v) => { g.anim = v; change(); }), aid),
      row("Speed", usRange(sid, 1, 10, g.speed, "", (v) => { g.speed = v; change(); }), sid)]));
  if (withVis) box.append(row("Shows through", usRange(vid, 5, 100, g.vis, "%", (v) => { g.vis = v; change(); }), vid),
    usP("Hive lays the theme's background over it as much as the text needs, so a strong gradient may show less than this.", "us-desc us-fx-note"));
  return box;
}

// The Effects block: st.fx is edited in place (null = no effects); st.keep holds what a switch turned off
// (theme.js normKeep), so turning it on again brings back exactly what was there. draw() redraws the preview.
export function usFxBlock(st, draw) {
  const wrap = mkEl("div", { class: "us-fx us-ted-part" });
  const keep = () => st.keep || (st.keep = {});
  const clone = (x) => JSON.parse(JSON.stringify(x));
  let tiles = []; // the pattern tiles' redraws (the theme's colours or the pattern's options changed)
  const paintTiles = () => tiles.forEach((f) => f());
  st.onDraw = paintTiles;
  const render = () => {
    // a switch that redraws the block keeps the focus (found again by its data-k)
    const keepK = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.k || "" : "";
    const refocus = () => { const k = keepK && wrap.querySelector(`[data-k="${keepK}"]`); if (k) k.focus(); };
    wrap.textContent = "";
    tiles = [];
    const sw = (el, k) => { el.dataset.k = k; return el; };
    const sid = usId();
    wrap.append(usTedHead("Effects ✨", "Glow, gradients, a backdrop and motion. Themes with them carry the ✨ mark."),
      mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: sid, text: "Glow, gradients and motion" }),
        sw(usSwitch(sid, !!st.fx, (on) => {
          if (on) { st.fx = keep().fx ? clone(keep().fx) : usFxStarter(st.c); delete keep().fx; }
          else { keep().fx = st.fx; st.fx = null; }
          render(); draw();
        }), "on")));
    if (prefs.fx !== "full") wrap.append(usP(prefs.fx === "off" ? "Theme effects are Off (Appearance, above): this theme shows its plain colours until you turn them on. The preview shows them anyway." : "Theme effects are Calm (Appearance, above): colours and glow, but nothing moves.", "us-desc us-fx-note"));
    else if (usFxStill()) wrap.append(usP(usFxStill().trim(), "us-desc us-fx-note"));
    const fx = st.fx;
    if (!fx) {
      if (keep().fx) wrap.append(usP("Your effects are kept: turn this on again to get them back.", "us-desc us-fx-note"));
      return refocus();
    }
    if (!fx.pat) fx.pat = { ...HiveTheme.PAT_DEFAULT };
    const check = (label, on, set, k) => { const id = usId(), c = mkEl("input", { type: "checkbox", id }); c.checked = !!on; if (k) c.dataset.k = k; c.onchange = () => { set(c.checked); draw(); }; return mkEl("label", { class: "check us-fx-check", for: id }, c, mkEl("span", { text: label })); };
    const checks = (...kids) => mkEl("div", { class: "us-fx-checks" }, ...kids);
    // (redesign) a group of tick boxes with a label that says what they are for (toggles.md: introduce a group of checkboxes)
    const checksL = (label, ...kids) => { const c = checks(...kids); c.setAttribute("role", "group"); c.setAttribute("aria-label", label); c.prepend(mkEl("span", { class: "us-fx-checks-l", "aria-hidden": "true", text: label })); return c; };
    const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
    // a colour with "automatic": the picker keeps its own colour while automatic is ticked (kept in keep[kk])
    const autoColor = (label, autoLabel, value, fallback, set, kk) => {
      const id = usId(), aid = usId();
      const pick = mkEl("input", { type: "color", id, class: "us-color", value: value || keep()[kk] || fallback });
      pick.disabled = !value;
      pick.oninput = () => { set(pick.value); draw(); paintTiles(); };
      const auto = mkEl("input", { type: "checkbox", id: aid }); auto.checked = !value;
      auto.onchange = () => {
        if (auto.checked) { keep()[kk] = pick.value; set(""); } else { set(keep()[kk] || pick.value); delete keep()[kk]; }
        pick.disabled = auto.checked; draw(); paintTiles();
      };
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }), pick,
        mkEl("label", { class: "check us-ted-auto", for: aid }, auto, mkEl("span", { text: autoLabel })));
    };
    // a gradient that can be switched off (bg, ac, mt): off keeps it in keep[k], on brings it back
    const gradSwitch = (k, title, starter, onFresh) => {
      const id = usId();
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }),
        sw(usSwitch(id, !!fx[k], (on) => {
          if (on) { if (keep()[k]) { fx[k] = clone(keep()[k]); delete keep()[k]; } else { fx[k] = starter(); onFresh(); } }
          else { keep()[k] = fx[k]; fx[k] = null; }
          render(); draw();
        }), k));
    };
    // glow
    const gsid = usId();
    wrap.append(usFxSec("glow", "Glow",
      autoColor("Colour", "Same as the accent", fx.glow.c, st.c.accent, (v) => { fx.glow.c = v; }, "glowC"),
      row("Strength", usRange(gsid, 0, 100, fx.glow.s, "", (v) => { fx.glow.s = v; draw(); }), gsid),
      checksL("Glow on", check("Names", fx.glow.names, (on) => { fx.glow.names = on; }), check("Message text", fx.glow.text, (on) => { fx.glow.text = on; render(); }, "gtext"),
        check("Channel names", fx.glow.chans, (on) => { fx.glow.chans = on; }), check("Headings", fx.glow.heads, (on) => { fx.glow.heads = on; }))));
    // the backdrop gradient
    const bgKids = [gradSwitch("bg", "Use a background gradient", () => ({ ...usFxStarter(st.c).bg }), () => { fx.use.app = true; })];
    if (fx.bg) {
      const glid = usId();
      bgKids.push(usGradEd(fx.bg, "Background gradient", draw, true),
        checksL("Show it", check("Behind the app", fx.use.app, (on) => { fx.use.app = on; }), check("See-through panels", fx.use.panels, (on) => { fx.use.panels = on; }),
          check("Server rail", fx.use.rail, (on) => { fx.use.rail = on; })),
        row("Glass blur behind see-through panels", usRange(glid, 0, 24, fx.glass, "px", (v) => { fx.glass = v; draw(); }), glid));
    }
    wrap.append(usFxSec("bg", "Background gradient", ...bgKids));
    // the backdrop pattern: small tiles to pick from, then its options
    const t = HiveTheme.derive(st.c, null, st.scroll);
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
      const p = fx.pat, info = HiveTheme.SKY[fx.sky], szid = usId(), dnid = usId(), opid = usId(), mvid = usId();
      const moving = p.mot ? p.mot === "move" : info.move;
      skyKids.push(autoColor("Pattern colour", "From the theme", p.c, t.accent, (v) => { p.c = v; }, "patC"),
        row("Size", usRange(szid, 50, 200, p.size, "%", (v) => { p.size = v; draw(); }, () => paintTiles()), szid));
      skyKids.push(usTedOff(row("Density", usRange(dnid, 50, 200, p.dens, "%", (v) => { p.dens = v; draw(); }, () => paintTiles()), dnid), !info.dens && `${info.name} has a fixed density.`)); // (redesign) dimmed, not gone
      skyKids.push(row("Strength", usRange(opid, 10, 200, p.op, "%", (v) => { p.op = v; draw(); }, () => paintTiles()), opid),
        row("Motion", usSelect(mvid, [["still", "Still"], ["move", fx.sky === "stars" ? "Twinkling" : "Slow drift"]], moving ? "move" : "still", (v) => { p.mot = v; draw(); }), mvid),
        usP("Patterns are made more see-through where they would make text hard to read (4.5:1 stays). They move only with Theme effects Full and motion allowed.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("sky", "Backdrop pattern", ...skyKids));
    // the accent gradient
    const acKids = [gradSwitch("ac", "Use an accent gradient", () => ({ ...usFxStarter(st.c).ac }), () => { fx.use.accent = fx.use.text = true; })];
    if (fx.ac) {
      acKids.push(usGradEd(fx.ac, "Accent gradient", draw, false),
        checksL("Use it for", check("Buttons and highlights", fx.use.accent, (on) => { fx.use.accent = on; }), check("Gradient text (names, headings)", fx.use.text, (on) => { fx.use.text = on; }),
          check("Message box border", fx.use.box, (on) => { fx.use.box = on; })),
        usP("Gradient text and buttons keep 4.5:1: Hive moves colours that would be hard to read toward the text colour. Gradient text moves with the gradient's animation.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("ac", "Accent gradient", ...acKids));
    // the message text itself
    const mtKids = [gradSwitch("mt", "Message text in its own gradient", () => usMtStarter(st.c), () => {})];
    if (fx.mt) mtKids.push(usGradEd(fx.mt, "Message text gradient", draw, false));
    mtKids.push(checks(check("Glow on message text", fx.glow.text, (on) => { fx.glow.text = on; if (on && !fx.glow.s) fx.glow.s = 35; render(); }, "mtglow")),
      usP("Every colour is moved toward the text colour until it is 4.5:1. Code, spoilers, links, mentions and emoji keep their own look. In long chats only the newest messages move.", "us-desc us-fx-note"));
    wrap.append(usFxSec("mt", "Message text", ...mtKids));
    // text animation
    const taid = usId(), tiid = usId();
    const taKids = [row("Text animation", usSelect(taid, [["none", "None"], ["shine", "Shine sweep, with a sparkle"], ["spot", "Spotlight (a soft light glides over)"], ["glint", "Glint (a sparkle now and then)"]], fx.ta,
      (v) => { fx.ta = v; render(); draw(); }), taid)];
    taKids.push(usTedOff(row(fx.ta === "spot" ? "One glide every" : "Every", usRange(tiid, 4, 20, fx.tai, " s", (v) => { fx.tai = v; draw(); }), tiid), fx.ta === "none" && "Pick a text animation first.")); // (redesign) dimmed, not gone
    taKids.push(usP("On names, headings, channel names, and message text in its own gradient. Names in a long chat: only the newest. Nothing moves with Calm, Off or reduced motion.", "us-desc us-fx-note"));
    wrap.append(usFxSec("ta", "Text animation", ...taKids));
    // motion and pop
    const spid = usId();
    wrap.append(usFxSec("motion", "Motion and pop",
      checksL("Turn on", check("Shimmer on the open channel", fx.shimmer, (on) => { fx.shimmer = on; }), check("Pulsing online dots", fx.pulse, (on) => { fx.pulse = on; }),
        check("Glow on hover and focus", fx.hover, (on) => { fx.hover = on; }),
        check("Pop: the letters you type light up", fx.pop, (on) => { fx.pop = on; }), check("New messages glow once", fx.popMsg, (on) => { fx.popMsg = on; })),
      row("Animation speed", usRange(spid, 1, 10, fx.speed, "", (v) => { fx.speed = v; draw(); }), spid)));
    // the channel list (fx.cards, sideClear, sideCard; theme.js sideStyle, app.js cardEnd / tilt) and the member list
    // (fx.memCards, memClear, memCard; memberfx), one builder for both. Search: US_FIND "Channel cards…", "Member cards…"
    // the channel cards' direction (fx.cardsL): kept in keep.cardsL while the cards are off, so it comes back with them;
    // the member cards' is in their fine-tuning (fx.ml.right: they slide left unless it is set)
    // their fine-tuning (fx.cl / fx.ml, theme.js CL / ML): each switch's options show only while it is on, in a part of
    // their own you can fold; values are kept while a switch is off (theme.js normFx keeps them; only those that show go
    // in a code)
    const listSec = (L) => {
      const cdid = usId();
      const o = fx[L.o] && typeof fx[L.o] === "object" ? fx[L.o] : (fx[L.o] = {});
      const ov = (k) => (k in o && o[k] != null ? o[k] : L.def[k]);
      let dirSel;
      if (L.mem) {
        dirSel = usSelect(cdid, [["left", "Left"], ["right", "Right"]], o.right ? "right" : "left", (v) => { if (v === "right") o.right = 1; else delete o.right; draw(); });
      } else {
        const cardsLeft = () => !!(fx.cards ? fx.cardsL : fx.cardsL || keep().cardsL);
        dirSel = usSelect(cdid, [["right", "Right"], ["left", "Left"]], cardsLeft() ? "left" : "right", (v) => {
          if (v === "left") { fx.cardsL = true; if (!fx.cards) keep().cardsL = true; } else { delete fx.cardsL; delete keep().cardsL; }
          draw();
        });
      }
      dirSel.dataset.k = L.pre + "dir";
      const oRange = (title, k, min, max, unit, shown) => {
        const id = usId(), el = usRange(id, min, max, shown ? shown() : ov(k), unit, (v) => { o[k] = v; draw(); });
        el.querySelector("input").dataset.k = L.pre + k;
        return row(title, el, id);
      };
      const kids = [checks(check(L.cardsLabel, fx[L.cards], (on) => {
        fx[L.cards] = on;
        if (!L.mem) { if (on) { if (keep().cardsL) fx.cardsL = true; delete keep().cardsL; } else if (fx.cardsL) keep().cardsL = true; }
        render();
      }, L.cards))];
      if (fx[L.cards]) {
        const chipKids = [checks(check("Chips fly off at the knock", !o.noChip, (on) => { if (on) delete o.noChip; else o.noChip = 1; render(); }, L.pre + "chips"))];
        if (!o.noChip) chipKids.push(oRange("Number of chips", "chipN", 25, 250, "%"), oRange("Chip size", "chipS", 50, 250, "%"));
        kids.push(usFxSec(L.subs[0], "Card options",
          row("Cards slide to the", dirSel, cdid),
          oRange("Slide distance", "slide", 0, 24, " px"),
          oRange("Slide speed", "slideS", 1, 10, ""),
          oRange("Knock strength", "knock", 0, 200, "%"),
          ...chipKids,
          oRange("Corners", "cRad", 0, 20, " px"),
          oRange("Room inside", "cPad", 2, 14, " px"),
          oRange(L.mem ? "Space between people" : "Space between cards", "cGap", 0, 16, " px"),
          oRange("Accent tint", "cTint", 0, 200, "%"),
          usP(`Slide distance 0: the cards don't move (no knock, no chips). Knock 0: no squash. The tint never goes past what keeps the ${L.names} 4.5:1.`, "us-desc us-fx-note")));
      }
      kids.push(checks(check(L.clearLabel, fx[L.clear], (on) => { fx[L.clear] = on; render(); }, L.clear)));
      if (fx[L.clear]) kids.push(usFxSec(L.subs[1], "See-through options",
        oRange(fx[L.card] ? "See-through amount (also the glass)" : "See-through amount", "clear", 0, 100, "%"),
        usP(`100 %: fully clear, the backdrop shows. 0 %: the ${L.noun}'s own colour.`, "us-desc us-fx-note")));
      kids.push(checks(check("Floating glass card that leans toward the mouse", fx[L.card], (on) => { fx[L.card] = on; render(); }, L.card)));
      if (fx[L.card]) {
        const glassKids = [oRange("Tilt intensity", "tilt", 0, 200, "%"),
          oRange("Glass blur", "gBlur", 0, 40, " px", () => ov("gBlur") == null ? fx.glass || 12 : ov("gBlur"))];
        if (!fx[L.clear]) glassKids.push(oRange("Glass opacity", "gFill", 0, 100, "%"));
        glassKids.push(oRange("Accent tint in the glass", "gTint", 0, 50, "%"),
          oRange("Corners", "gRad", 0, 28, " px"),
          oRange("Margin from the window's edges", "gGap", 0, 24, " px"),
          oRange("Rim highlight", "gRim", 0, 200, "%"),
          usP("Tilt 100 %: at most 5° sideways and 2.5° up and down; 0 %: no lean. " + (fx[L.clear] ? "With see-through on, its amount sets how clear the glass is. " : "") +
            "The blur shows only over a pattern or a sharp gradient edge, like the other glass.", "us-desc us-fx-note"));
        kids.push(usFxSec(L.subs[2], "Glass card options", ...glassKids));
      }
      if (fx[L.cards] || fx[L.clear] || fx[L.card]) kids.push(mkEl("div", { class: "us-btns" }, usBtn(`Reset the ${L.noun} options`, () => { fx[L.o] = {}; render(); draw(); })));
      kids.push(usP(L.help, "us-desc us-fx-note"));
      wrap.append(usFxSec(L.sec, L.title, ...kids));
    };
    listSec({ sec: "side", title: "Channel list", noun: "channel list", names: "channel names", cards: "cards", clear: "sideClear", card: "sideCard", o: "cl", def: HiveTheme.CL_DEF,
      subs: ["sidecards", "sideclear", "sideglass"], pre: "cl-", cardsLabel: "Channel cards that knock and shed chips on hover", clearLabel: "See-through channel list",
      help: "Cards: each channel becomes a small card in the accent colour; with a mouse it slides a little to the right or left when you point at it, stops just short of the edge with a small knock and drops a few chips. " +
        "See-through: the channel list loses its own background, so the backdrop shows behind it. Glass card: the channel list floats with rounded corners and leans a little toward the mouse. " +
        "Channel names stay 4.5:1. Nothing moves with Calm, Off, reduced motion or on touch screens; Lighter effects drops the chips and the blur. Narrow windows keep the plain channel drawer." });
    listSec({ mem: true, sec: "mem", title: "Member list", noun: "member list", names: "names", cards: "memCards", clear: "memClear", card: "memCard", o: "ml", def: HiveTheme.ML_DEF,
      subs: ["memcards", "memclear", "memglass"], pre: "ml-", cardsLabel: "Member cards that knock and shed chips on hover", clearLabel: "See-through member list",
      help: "The same three effects for the member list on the right. Cards: each person becomes a small card that slides a little to the left (or right) when you point at it, with a knock and a few chips. " +
        "See-through and the glass card: only on wide windows (the member list is a drawer below 1001 px, and it makes room for a thread). " +
        "Muted text stays 4.5:1. Nothing moves with Calm, Off, reduced motion or on touch screens; Lighter effects drops the chips and the blur." });
    refocus();
  };
  render();
  return wrap;
}

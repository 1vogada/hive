import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns, fmField, fmGroup, fmLive, fmNote, fmPick, fmRow } from "../kit/form.js";
import { lsSlots } from "../kit/list.js";
import { prefs } from "./prefs.js";
import { tedColor, tedNote, tedRange, tedSeg, tedSelect, tedSwitch, tedTicks } from "./editor-parts.js";

// ---------- the theme editor's Effects: glow, gradients, a backdrop, motion, lists as cards (theme.js "effects" for the format) ----------
// why nothing moves although Theme effects is on Full ("" when things do move)
export function usFxStill() {
  if (prefs.fx !== "full") return "";
  if (prefs.look.motion === "reduce") return "Nothing moves right now: Animations is on Reduce motion.";
  if (prefs.look.motion === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches) return "Nothing moves right now: your device asks for reduced motion. Animations can allow it here.";
  return "";
}
// effects to start from, in a theme's own colours
function usFxStarter(c) {
  const a = c.accent, stops = [a, HiveTheme.mix(a, "#ff3ea5", 0.55), HiveTheme.mix(a, "#3ec8ff", 0.55)];
  return { glow: { c: "", s: 35, names: true, text: false, chans: true, heads: true },
    bg: { stops: stops.slice(), deg: 135, type: "linear", anim: "drift", speed: 4, vis: 35 },
    ac: { stops: stops.slice(), deg: 90, type: "linear", anim: "drift", speed: 5 },
    use: { app: true, panels: false, rail: false, accent: true, text: true, box: true }, glass: 0, sky: "none", shimmer: true, pulse: false, hover: true, speed: 5,
    ta: "none", tai: 8 }; // (normFx's own defaults: the Text animation part showed an empty choice and "undefined s" before)
}
// a gradient for message text to start from: the text colour toward the accent and back
const usMtStarter = (c) => ({ stops: [c.text, HiveTheme.mix(c.text, c.accent, 0.7), c.text], deg: 90, type: "linear", anim: "drift", speed: 3, vis: 40 });

// what a folded part holds, in a few words (st: the editor's draft)
const LOOKS = { linear: "Linear", radial: "Radial", conic: "Conic" };
const gradSum = (g) => (!g ? "Off" : `${LOOKS[g.type] || "Linear"}, ${g.stops.length} colours` + (g.anim && g.anim !== "none" ? `, ${g.anim === "rotate" ? "rotating" : "drifting"}` : ""));
const listSum = (...l) => l.filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()) || "Off";
export const FX_SUMS = {
  glow: (fx) => { const g = fx.glow, on = ["names", "text", "chans", "heads"].filter((k) => g[k]).length; return !g.s || !on ? "Off" : `Strength ${g.s}, on ${on} of 4`; },
  bg: (fx) => gradSum(fx.bg), ac: (fx) => gradSum(fx.ac),
  sky: (fx) => (fx.sky === "none" || !HiveTheme.SKY[fx.sky] ? "None" : HiveTheme.SKY[fx.sky].name),
  mt: (fx) => listSum(fx.mt && "gradient", fx.glow.text && "glow"),
  ta: (fx) => (!fx.ta || fx.ta === "none" ? "None" : `${{ shine: "Shine", spot: "Spotlight", glint: "Sparkle" }[fx.ta] || fx.ta}, every ${fx.tai} s`),
  motion: (fx) => { const n = ["shimmer", "pulse", "hover", "pop", "popMsg"].filter((k) => fx[k]).length; return n ? `${n} of 5 on` : "Off"; },
  side: (fx) => listSum(fx.cards && "cards", fx.sideClear && "see-through", fx.sideCard && "glass card"),
  mem: (fx) => listSum(fx.memCards && "cards", fx.memClear && "see-through", fx.memCard && "glass card"),
};

// A gradient (theme.js normGrad), as rows: 2 to 10 colours, each at a place on the bar (drag its handle, the arrow keys, or
// type the %); another order by dragging the colours; a new colour between two; reverse; even spacing; presets; type,
// angle, animation, speed and, for a backdrop (vis), how much of it shows. g is edited in place, change() after every
// change. still: it never moves (message bubbles), so no animation and speed.
export function tedGrad(g, label, change, { vis = false, still = false } = {}) {
  const MAX = HiveTheme.MAX_STOPS, posOf = () => (Array.isArray(g.pos) && g.pos.length === g.stops.length ? g.pos.slice() : HiveTheme.evenPos(g.stops.length));
  const line = (stops, pos) => `linear-gradient(90deg, ${stops.map((s, i) => (pos ? `${s} ${pos[i]}%` : s)).join(", ")})`;
  let sel = -1; // the colour picked last: a new one goes after it
  const strip = mkEl("div", { class: "tg-strip", "aria-hidden": "true" }), handles = mkEl("div", { class: "tg-handles" });
  const stops = mkEl("div", { class: "tg-stops", role: "group", "aria-label": `${label}: colours` });
  const add = fmBtn({ label: "Add colour", icon: "plus", small: true, tip: `A colour after the one picked last (up to ${MAX})`, run: () => {
    const n = g.stops.length, p = posOf();
    let i = sel >= 0 && sel < n - 1 ? sel : sel === n - 1 ? n - 2 : -1;
    if (i < 0) { i = 0; for (let j = 1; j < n - 1; j++) if (p[j + 1] - p[j] > p[i + 1] - p[i]) i = j; } // the widest gap
    g.stops.splice(i + 1, 0, HiveTheme.mix(g.stops[i], g.stops[i + 1], 0.5));
    if (g.pos) { p.splice(i + 1, 0, Math.round((p[i] + p[i + 1]) / 2)); g.pos = p; }
    sel = i + 1; redraw();
    stops.querySelectorAll(".fm-well")[sel].focus();
  } });
  const turn = fmBtn({ label: "Reverse", icon: "swap", small: true, run: () => { const q = posOf(); g.stops.reverse(); if (g.pos) g.pos = q.map((x) => 100 - x).reverse(); sel = -1; redraw(); } });
  const even = fmBtn({ label: "Even spacing", icon: "ruler", small: true, run: () => { g.pos = null; paint(); change(); } });
  const paint = () => { // (of handles in one place the one that can still move is on top)
    const p = posOf();
    strip.style.background = line(g.stops, p);
    [...handles.children].forEach((h, i) => { h.style.setProperty("--at", p[i]); h.style.zIndex = String(p[i] > 50 ? p.length - i : i + 1); h.style.setProperty("--c", g.stops[i]); h.setAttribute("aria-valuenow", p[i]); h.setAttribute("aria-valuetext", p[i] + "%"); });
    stops.querySelectorAll(".tg-at").forEach((f, i) => { if (document.activeElement !== f.input) f.value = String(p[i]); });
    even.disabled = !g.pos;
  };
  // a colour's place, kept between its neighbours' (colours never pass each other on the bar)
  const setPos = (i, v) => {
    const p = posOf();
    p[i] = Math.round(Math.max(i ? p[i - 1] : 0, Math.min(i < p.length - 1 ? p[i + 1] : 100, v)));
    g.pos = p; paint(); change();
  };
  const handle = (s, i) => {
    const h = mkEl("button", { type: "button", class: "tg-h", role: "slider", "aria-label": `${label}: place of colour ${i + 1}`, "aria-valuemin": "0", "aria-valuemax": "100", onfocus: () => { sel = i; } });
    h.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault(); h.focus();
      try { h.setPointerCapture(e.pointerId); } catch {}
      const r = strip.getBoundingClientRect();
      h.onpointermove = (ev) => setPos(i, ((ev.clientX - r.left) / r.width) * 100);
      h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
    };
    h.onkeydown = (e) => {
      const step = e.shiftKey ? 10 : 1, at = posOf()[i];
      const to = { ArrowLeft: at - step, ArrowDown: at - step, ArrowRight: at + step, ArrowUp: at + step, Home: 0, End: 100, PageDown: at - 10, PageUp: at + 10 }[e.key];
      if (to === undefined || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); setPos(i, to);
    };
    return h;
  };
  const stop = (s, i, all) => {
    const well = mkEl("input", { type: "color", class: "fm-well", value: s, "aria-label": `${label}: colour ${i + 1} of ${all.length}`, title: "Change this colour", onfocus: () => { sel = i; } });
    well.oninput = () => { g.stops[i] = well.value; paint(); change(); };
    const at = fmField({ type: "number", plain: true, after: "%", min: 0, max: 100, value: posOf()[i], aria: `${label}: place of colour ${i + 1}, in %`, cls: "tg-at", set: (v) => { if (v !== "" && Number.isFinite(+v)) setPos(i, +v); at.value = String(posOf()[i]); } });
    at.input.onfocus = () => { sel = i; };
    return mkEl("span", { class: "tg-stop" },
      mkEl("button", { type: "button", class: "icon-btn tg-grip", title: "Drag to move this colour (or use the arrow keys)", "aria-label": `Move colour ${i + 1} (arrow keys)` }, icon("grip")), well, at,
      all.length > 2 && mkEl("button", { type: "button", class: "icon-btn tg-x", ico: "x", title: "Take this colour out", "aria-label": `Take colour ${i + 1} out`, onclick: () => { const q = posOf(); g.stops.splice(i, 1); q.splice(i, 1); g.pos = g.pos ? q : null; sel = -1; redraw(); const w = stops.querySelectorAll(".fm-well"); w[Math.min(i, w.length - 1)].focus({ preventScroll: true }); } }));
  };
  const draw = () => { handles.replaceChildren(...g.stops.map(handle)); stops.replaceChildren(...g.stops.map(stop)); add.hidden = g.stops.length >= MAX; paint(); };
  const redraw = () => { draw(); change(); };
  // colour a goes to place b, the places on the bar stay where they are
  lsSlots(stops, { grip: ".tg-grip", done: (a, b) => { const [c] = g.stops.splice(a, 1); g.stops.splice(b, 0, c); sel = b; redraw(); } });
  draw();
  const presets = mkEl("div", { class: "tg-presets", role: "group", "aria-label": `${label}: ready-made colours` }, Object.entries(HiveTheme.FX_GRADS).map(([k, x]) => {
    const b = mkEl("button", { type: "button", class: "tg-preset", title: x.name, "aria-label": "Colours: " + x.name, "data-k": k, onclick: () => { g.stops = x.stops.slice(); g.pos = x.pos ? x.pos.slice() : null; sel = -1; redraw(); } });
    b.style.background = line(x.stops, x.pos);
    return b;
  }));
  let turned = null; // draws the angle's row again: a radial gradient has none, so it says why
  const angle = fmLive((again) => { turned = again; return tedRange(g.type === "conic" ? "Start angle" : "Angle", 0, 358, g.deg, "°", (v) => { g.deg = v; change(); }, { off: g.type === "radial" && "A radial gradient spreads from the middle." }); });
  return [mkEl("div", { class: "tg", role: "group", "aria-label": label }, mkEl("div", { class: "tg-bar" }, strip, handles), stops, fmBtns(add, turn, even)),
    fmRow({ title: "Start from", cls: "wide", ctl: presets }),
    tedSeg("Type", [["linear", "Linear"], ["radial", "Radial"], ["conic", "Conic"]], g.type, (v) => { g.type = v; turned(); change(); }), angle,
    ...(still ? [] : [tedSeg("Movement", [["none", "None"], ["drift", "Drift"], ["rotate", "Rotate"]], g.anim, (v) => { g.anim = v; change(); }),
      tedRange("Speed", 1, 10, g.speed, "", (v) => { g.speed = v; change(); })]),
    vis && tedRange("Strength", 5, 100, g.vis, "%", (v) => { g.vis = v; change(); }, { desc: "Less where text would be hard to read." })].filter(Boolean);
}

// The Effects tab. ed.st.fx is edited in place (null: no effects); ed.st.keep holds what a switch turned off (theme.js
// normKeep), so turning it on again brings back exactly what was there. ed: see theme-editor.js
export function tedEffects(ed) {
  const { st } = ed, keep = () => st.keep || (st.keep = {}), clone = (x) => JSON.parse(JSON.stringify(x));
  const master = fmGroup({}, tedSwitch("Glow, gradients and motion", !!st.fx, (on) => {
    if (on) { st.fx = keep().fx ? clone(keep().fx) : usFxStarter(st.c); delete keep().fx; } else { keep().fx = st.fx; st.fx = null; }
    ed.again(); ed.changed();
  }, { desc: st.fx ? "Turned off, everything below is kept for when you turn it on again." : keep().fx ? "Your effects are kept: turn this on to get them back." : "A backdrop, glowing names, moving colours, lists as cards." }));
  const still = prefs.fx === "off" ? "Theme effects are off for you (Accessibility), so this theme shows its plain colours. The preview shows them anyway." : prefs.fx === "calm" ? "Theme effects are on Calm for you (Accessibility): colours and glow, but nothing moves." : usFxStill();
  const fx = st.fx;
  if (!fx) return [master];
  if (!fx.pat) fx.pat = { ...HiveTheme.PAT_DEFAULT };
  const flag = (o, k, title, more = {}, after = null) => tedSwitch(title, o[k], (on) => { o[k] = on; if (after) after(on); ed.changed(); }, more);
  const range = (title, o, k, min, max, unit, more = {}, after = null) => tedRange(title, min, max, o[k], unit, (v) => { o[k] = v; if (after) after(); ed.changed(); }, more);
  const ticks = (title, o, list, after = null) => tedTicks(title, list, (k) => o[k], (k, on) => { o[k] = on; if (after) after(k); ed.changed(); });
  const color = (title, auto, o, k, shown, after = null) => ed.follow(tedColor(title, o[k], (v) => { o[k] = v; if (after) after(); ed.changed(); }, { auto, shown }));
  // a gradient that can be switched off (bg, ac, mt): off keeps it in keep[k], on brings it back
  const gradSwitch = (k, title, starter, fresh = null) => tedSwitch(title, !!fx[k], (on) => {
    if (on) { if (keep()[k]) { fx[k] = clone(keep()[k]); delete keep()[k]; } else { fx[k] = starter(); if (fresh) fresh(); } } else { keep()[k] = fx[k]; fx[k] = null; }
    ed.redo(k); ed.changed();
  });

  const glow = () => [color("Colour", "Same as the accent", fx.glow, "c", () => st.c.accent), range("Strength", fx.glow, "s", 0, 100, ""),
    ticks("Glow on", fx.glow, [["names", "Names"], ["text", "Message text"], ["chans", "Channel names"], ["heads", "Headings"]], (k) => { if (k === "text") ed.redo("mt"); })];
  const bg = () => [gradSwitch("bg", "Use a background gradient", () => ({ ...usFxStarter(st.c).bg }), () => { fx.use.app = true; }),
    ...(fx.bg ? [...tedGrad(fx.bg, "Background gradient", ed.changed, { vis: true }),
      ticks("Show it", fx.use, [["app", "Behind the app"], ["panels", "See-through panels"], ["rail", "On the server rail"]]),
      range("Glass blur", fx, "glass", 0, 24, "px", { desc: "Behind see-through panels." })] : [])];
  // the backdrop pattern: small tiles in the theme's own colours to pick from, then its options
  const sky = () => {
    const p = fx.pat, info = HiveTheme.SKY[fx.sky], tiles = HiveTheme.SKIES.map((k) => {
      const pic = mkEl("span", { class: "tg-sky" });
      const paint = () => {
        const t = HiveTheme.derive(st.c, null, st.scroll);
        HiveTheme.setVars(pic, t);
        // smaller and stronger than on the page, so a small tile shows what the pattern is (in its colour)
        HiveTheme.setFx(pic, k === "none" ? null : HiveTheme.normFx({ sky: k, pat: { ...fx.pat, size: Math.min(fx.pat.size, 45), dens: 200, op: 200 } }), t, false);
      };
      paint();
      return { value: k, label: k === "none" ? "None" : HiveTheme.SKY[k].name, pic, paint };
    });
    const paint = () => tiles.forEach((x) => x.paint());
    const pick = ed.follow(mkEl("div", {}, fmPick({ look: "pics", size: [92, 56], label: "Backdrop pattern", options: tiles, value: fx.sky, set: (k) => { fx.sky = k; ed.redo("sky"); ed.changed(); } })), paint);
    if (!info) return [pick];
    return [pick, color("Pattern colour", "From the theme", p, "c", () => HiveTheme.derive(st.c, null, st.scroll).accent, paint),
      range("Size", p, "size", 50, 200, "%", { def: 100 }, paint),
      range("Density", p, "dens", 50, 200, "%", { def: 100, off: !info.dens && `${info.name} has a fixed density.` }, paint),
      range("Strength", p, "op", 10, 200, "%", { def: 100, desc: "Less where text would be hard to read." }, paint),
      tedSeg("Movement", [["still", "Still"], ["move", fx.sky === "stars" ? "Twinkling" : "Slow drift"]], (p.mot ? p.mot === "move" : info.move) ? "move" : "still", (v) => { p.mot = v; ed.changed(); })];
  };
  const ac = () => [gradSwitch("ac", "Use an accent gradient", () => ({ ...usFxStarter(st.c).ac }), () => { fx.use.accent = fx.use.text = true; }),
    ...(fx.ac ? [...tedGrad(fx.ac, "Accent gradient", ed.changed), ticks("Use it for", fx.use, [["accent", "Buttons and highlights"], ["text", "Names and headings"], ["box", "Message box border"]]),
      tedNote("Colours that would be hard to read are moved toward the text colour.")] : [])];
  const mt = () => [gradSwitch("mt", "A gradient of its own", () => usMtStarter(st.c)), ...(fx.mt ? tedGrad(fx.mt, "Message text gradient", ed.changed) : []),
    flag(fx.glow, "text", "Glow", {}, (on) => { if (on && !fx.glow.s) fx.glow.s = 35; ed.redo("glow"); }),
    tedNote("It stays readable. Code, spoilers, links, mentions and emoji keep their own look, and in a long chat only the newest messages move.")];
  const ta = () => [tedSelect("Animation", [["none", "None"], ["shine", "Shine and sparkle"], ["spot", "Spotlight"], ["glint", "Sparkle"]], fx.ta, (v) => { fx.ta = v; ed.redo("ta"); ed.changed(); }, { desc: "On names, headings, channel names and gradient message text." }),
    range("Every", fx, "tai", 4, 20, "s", { off: fx.ta === "none" && "Pick an animation first." })];
  const motion = () => [flag(fx, "shimmer", "Shimmer on the open channel"), flag(fx, "pulse", "Pulsing online dots"), flag(fx, "hover", "Glow on hover and focus"),
    flag(fx, "pop", "Pop", { desc: "The letters you type light up." }), flag(fx, "popMsg", "New messages glow once"), range("Animation speed", fx, "speed", 1, 10, "")];
  // the channel list (fx.cards, sideClear, sideCard) and the member list (fx.memCards, memClear, memCard): the same three
  // switches, each with fine-tuning of its own (fx.cl / fx.ml, theme.js CL / ML) that shows while it is on. Its values are kept
  // while a switch is off (theme.js normFx keeps them; only those that show go in a code). The channel cards' direction is
  // fx.cardsL, kept in keep.cardsL while the cards are off; the member cards' is fx.ml.right (they slide left unless it is set)
  const list = (L) => {
    const o = fx[L.o] && typeof fx[L.o] === "object" ? fx[L.o] : (fx[L.o] = {}), again = () => ed.redo(L.sec);
    const ov = (k) => (k in o && o[k] != null ? o[k] : L.def[k]);
    const r = (title, k, min, max, unit, more = {}, shown = ov(k)) => tedRange(title, min, max, shown, unit, (v) => { o[k] = v; ed.changed(); }, { def: L.def[k] == null ? undefined : L.def[k], ...more });
    const toLeft = L.mem ? !o.right : !!(fx.cards ? fx.cardsL : fx.cardsL || keep().cardsL);
    const dir = tedSeg("Cards slide to the", [["left", "Left"], ["right", "Right"]], toLeft ? "left" : "right", (v) => {
      if (L.mem) { if (v === "right") o.right = 1; else delete o.right; } else if (v === "left") { fx.cardsL = true; if (!fx.cards) keep().cardsL = true; } else { delete fx.cardsL; delete keep().cardsL; }
      ed.changed();
    });
    const cards = () => [dir, r("Slide distance", "slide", 0, 24, "px", { desc: "0: the cards don't move." }), r("Slide speed", "slideS", 1, 10, ""), r("Knock strength", "knock", 0, 200, "%"),
      tedSwitch("Chips fly off at the knock", !o.noChip, (on) => { if (on) delete o.noChip; else o.noChip = 1; ed.redo(L.sec + "cards"); ed.changed(); }, { sub: o.noChip ? [] : [r("Number of chips", "chipN", 25, 250, "%"), r("Chip size", "chipS", 50, 250, "%")] }),
      r("Corners", "cRad", 0, 20, "px"), r("Room inside", "cPad", 2, 14, "px"), r(L.mem ? "Space between people" : "Space between cards", "cGap", 0, 16, "px"),
      r("Accent tint", "cTint", 0, 200, "%", { desc: `Never so strong that ${L.names} get hard to read.` })];
    const asIs = () => !Object.keys(HiveTheme.normCl(o, L.mem ? HiveTheme.ML : HiveTheme.CL) || {}).length, reset = fmBtn({ label: "Reset", small: true, off: asIs(), run: () => { fx[L.o] = {}; again(); ed.changed(); } });
    const glass = () => [r("Tilt", "tilt", 0, 200, "%", { desc: "0: it doesn't lean." }), r("Glass blur", "gBlur", 0, 40, "px", { desc: "Shows over a pattern or a sharp gradient edge." }, ov("gBlur") == null ? fx.glass || 12 : ov("gBlur")),
      !fx[L.clear] && r("Glass opacity", "gFill", 0, 100, "%"), r("Accent tint", "gTint", 0, 50, "%"), r("Corners", "gRad", 0, 28, "px"), r("Margin around it", "gGap", 0, 24, "px"), r("Rim highlight", "gRim", 0, 200, "%")];
    return [
      flag(fx, L.cards, L.mem ? "Member cards" : "Channel cards", { desc: `Each ${L.mem ? "person" : "channel"} is a small card that slides, knocks and sheds chips when you point at it.`, sub: fx[L.cards] ? [ed.sec(L.sec + "cards", "Card options", cards)] : [] }, (on) => {
        if (!L.mem) { if (on) { if (keep().cardsL) fx.cardsL = true; delete keep().cardsL; } else if (fx.cardsL) keep().cardsL = true; }
        again();
      }),
      flag(fx, L.clear, `See-through ${L.noun}`, { desc: "The backdrop shows behind it." + (L.mem ? " Wide windows only." : ""), sub: fx[L.clear] ? [r("Amount", "clear", 0, 100, "%", { desc: fx[L.card] ? "100%: fully clear. Also sets the glass card." : "100%: fully clear." })] : [] }, again),
      flag(fx, L.card, "Floating glass card", { desc: "Rounded corners, and it leans a little toward the mouse.", sub: fx[L.card] ? [ed.sec(L.sec + "glass", "Glass card options", glass)] : [] }, again),
      (fx[L.cards] || fx[L.clear] || fx[L.card]) && ed.follow(fmRow({ title: `Reset the ${L.noun}`, desc: "Every option above back to how it started.", ctl: reset }), () => { reset.disabled = asIs(); }),
      tedNote(`Nothing moves with Theme effects on Calm or Off, with reduced motion or on a touch screen. Lighter effects leaves out the chips and the blur.${L.mem ? "" : " A narrow window keeps the plain list."}`)];
  };
  const L1 = { sec: "side", noun: "channel list", names: "channel names", cards: "cards", clear: "sideClear", card: "sideCard", o: "cl", def: HiveTheme.CL_DEF };
  const L2 = { mem: true, sec: "mem", noun: "member list", names: "names", cards: "memCards", clear: "memClear", card: "memCard", o: "ml", def: HiveTheme.ML_DEF };
  return [master, still && fmNote({ text: still }),
    fmGroup({ title: "Colours in motion" }, ed.sec("glow", "Glow", glow), ed.sec("bg", "Background gradient", bg), ed.sec("sky", "Backdrop pattern", sky), ed.sec("ac", "Accent gradient", ac), ed.sec("mt", "Message text", mt), ed.sec("ta", "Text animation", ta), ed.sec("motion", "Motion and pop", motion)),
    fmGroup({ title: "Lists" }, ed.sec("side", "Channel list", () => list(L1)), ed.sec("mem", "Member list", () => list(L2)))];
}

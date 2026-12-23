import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmGroup, fmNote, fmSelect, fmSwitch } from "../kit/form.js";
import { applyTheme } from "./sound-theme.js";
import { prefs, savePrefs } from "./prefs.js";
import { tedColor, tedNote, tedRange, tedSeg, tedSelect, tedSwitch, tedTicks } from "./editor-parts.js";
import { tedGrad } from "./effects-editor.js";

// --- message style, for me: bubbles whatever the theme says (or never), mine on the right or not, cards, and the theme's
// message font, size and colours used or not (prefs.chat.bub / bubR / mcard / msTxt, synced). Rows for Settings → Messages
// and Accessibility. redraw: the preview at the top of the page.
function setMsPref(key, v) {
  prefs.chat[key] = v;
  savePrefs();
  applyTheme(); // CSS only: no redraw of the chat needed
}
export function msMineRows(redraw) {
  const ms = HiveTheme.resolve(S.theme, prefs.themes).ms, bub = ms ? ms.bub : { on: false, mineR: true };
  const shown = prefs.chat.bub === "on" || (prefs.chat.bub === "theme" && bub.on);
  const row = (key, title, on, o) => fmSelect({ ...o, title, value: prefs.chat[key], options: [["theme", `Theme default (${on ? "on" : "off"})`], ["on", "Always"], ["off", "Never"]], set: (v) => { setMsPref(key, v); redraw(); } });
  return [
    row("bub", "Message bubbles", bub.on, { desc: "Each message in a bubble, in channels, threads and direct messages.", more: "Always gives a theme without bubbles some in its own colours. With Compact mode they get small." }),
    row("bubR", "My messages on the right", bub.mineR, { off: !shown && "Only while messages are in bubbles." }),
    row("mcard", "Message cards", !!(ms && ms.card && ms.card.on), { desc: "Each group of messages from one person on a card of its own.", more: "Cards are frosted in themes with a pattern or your own background behind the chat (not with Lighter effects). They replace bubbles, unless Message bubbles is Always and this is the theme default." }),
  ];
}
// Settings → Accessibility → Text size: the theme's own message font, size, weight, line height, shadow and colours, or
// Hive's usual text
export const msTextRow = (redraw) => fmSwitch({ title: "The theme's message font and colours", desc: "Off: always Hive's usual text, at the size above.", more: "Some themes give message text a font, size, weight, line height, shadow or colours of its own. They are always kept readable (4.5:1).",
  on: prefs.chat.msTxt !== "off", set: (on) => { setMsPref("msTxt", on ? "theme" : "off"); redraw(); } });

// --- message style: the theme editor's Messages tab (bubbles, cards, message text; theme.js "message style" for the format).
// ed.st.ms is edited in place and is always whole there (normMs makes it null again when nothing differs from Hive's usual
// look). Switches keep their values while off: turning bubbles off keeps every bubble option, a fill keeps its colour and its
// gradient while another kind is picked, and a colour set back to "from the theme" is kept in ms.keep. ed: theme-editor.js
export function tedMessages(ed) {
  const { st } = ed, ms = st.ms, b = ms.bub, x = ms.txt, cd = ms.card, now = () => HiveTheme.derive(st.c, null, st.scroll);
  const put = (o, k, again) => (v) => { o[k] = v; if (again) again(); ed.changed(); };
  const range = (title, o, k, min, max, unit, def, more = {}) => tedRange(title, min, max, o[k], unit, put(o, k), { def: def[k], ...more });
  const flag = (title, o, k, more = {}, again = null) => tedSwitch(title, o[k], put(o, k, again), more);
  // a colour that can follow the theme ("" in o[k])
  const color = (title, auto, o, k, shown) => ed.follow(tedColor(title, o[k], put(o, k), { auto, shown: () => shown(now()) }));
  const kept = (o, def) => JSON.stringify({ ...o, on: false }) !== JSON.stringify({ ...def, on: false }); // (something in it was changed)
  const t = now(), panelish = HiveTheme.contrast(t.panel, t.bg) >= 1.08 ? t.panel : HiveTheme.mix(t.bg, t.text, 0.08);
  // a bubble's fill: from the theme, a colour or a gradient (both kept while the other kind is picked)
  const fill = (f, title, start, again) => [tedSeg(title, [["theme", "Theme"], ["solid", "Colour"], ["grad", "Gradient"]], f.k, (v) => {
    f.k = v;
    if (v === "solid" && !f.c) f.c = start;
    if (v === "grad" && !f.g) f.g = { stops: [start, HiveTheme.mix(start, st.c.accent, 0.45)], deg: 136, type: "linear", anim: "none", speed: 4, vis: 40, pos: null };
    again(); ed.changed();
  }), f.k === "solid" && tedColor("Colour of " + title.toLowerCase(), f.c, put(f, "c")), ...(f.k === "grad" ? tedGrad(f.g, title, ed.changed, { still: true }) : [])];

  const bubbles = fmGroup({ title: "Bubbles", more: "How this theme shows messages to whoever uses it. Each person can still choose bubbles, cards or neither for themselves in Settings, Messages." },
    flag("Show messages in bubbles", b, "on", { desc: !b.on && kept(b, HiveTheme.MS_BUB) ? "Your bubble settings are kept for when you turn this on again." : "Each message in a bubble, like in most chat apps." }, ed.again),
    b.on && [cd.on && fmNote({ text: "Message cards are on (below), and they replace the bubbles. Someone who picks bubbles Always for themselves gets these instead." }),
      flag("My messages on the right", b, "mineR", {}, ed.again),
      flag("My name on my bubbles", b, "myName", { off: !b.mineR && "Only with my messages on the right." }),
      tedSeg("Name", [["in", "In the bubble"], ["out", "Above it"]], b.meta, put(b, "meta")),
      tedSeg("Time", [["top", "By the name"], ["end", "At the end, small"]], b.time, put(b, "time")),
      ed.sec("bubcol", "Colours", () => [...fill(b.mine, "My bubbles", HiveTheme.mix(panelish, st.c.accent, 0.3), () => ed.redo("bubcol")), ...fill(b.other, "Others' bubbles", panelish, () => ed.redo("bubcol")),
        range("Opacity", b, "op", 20, 100, "%", HiveTheme.MS_BUB), range("Glass blur", b, "blur", 0, 20, "px", HiveTheme.MS_BUB, { desc: "Costs more on a slow device." }),
        flag("Thin border", b, "line", { sub: b.line ? [color("Border colour", "The theme's line colour", b, "lineC", (c) => c.line)] : [] }, () => ed.redo("bubcol")),
        tedNote("Text in a bubble is kept readable, and a gradient in one stands still.")]),
      ed.sec("bubshape", "Shape", () => [flag("Stack a run of messages", b, "group", { desc: "Tighter corners between them." }), flag("Small tail on the first bubble", b, "tail"),
        range("Corners", b, "rad", 0, 24, "px", HiveTheme.MS_BUB), range("Room inside", b, "pad", 4, 16, "px", HiveTheme.MS_BUB), range("Widest bubble", b, "maxW", 40, 100, "%", HiveTheme.MS_BUB),
        tedNote("Compact mode makes bubbles small.")])]);

  // each group of messages (or each message) on a rounded card, frosted where it shows
  const cards = fmGroup({ title: "Message cards" },
    flag("Show messages as cards", cd, "on", { desc: !cd.on && kept(cd, HiveTheme.MS_CARD) ? "Your card settings are kept for when you turn this on again." : "Each group of messages on a card of its own. Cards replace bubbles." }, ed.again),
    cd.on && [tedSeg("One card", [["run", "Per group"], ["one", "Per message"]], cd.run ? "run" : "one", (v) => { cd.run = v === "run"; ed.redo("cardlook"); ed.changed(); }),
      color("Card colour", "The theme's panels", cd, "c", (c) => (HiveTheme.contrast(c.panel, c.bg) >= 1.08 ? c.panel : HiveTheme.mix(c.bg, c.text, c.dark ? 0.1 : 0.07))),
      range("Accent on my cards", cd, "mineT", 0, 40, "%", HiveTheme.MS_CARD),
      ed.sec("cardlook", "Glass and shape", () => [range("Fill", cd, "op", 30, 100, "%", HiveTheme.MS_CARD, { desc: "Thicker by itself where text would be hard to read." }), range("Frosted blur", cd, "blur", 0, 24, "px", HiveTheme.MS_CARD, { desc: "Shows over a pattern or your own background." }),
        range("Corners", cd, "rad", 0, 24, "px", HiveTheme.MS_CARD), range("Room inside", cd, "pad", 4, 20, "px", HiveTheme.MS_CARD), range("Gap between cards", cd, "gap", 0, 16, "px", HiveTheme.MS_CARD),
        flag("Rim", cd, "rim", { desc: "A thin edge, lighter on top." }), flag("Soft shadow", cd, "shade"), flag("Lift a little on hover", cd, "lift", { off: cd.run && "Only with one card per message." }),
        tedNote("With Lighter effects, reduced transparency or more contrast, cards have no blur.")])]);

  // the text itself
  const some = (list, v, name) => (list.some(([k]) => k === v) ? list : [...list, [v, name]]);
  const lines = some([["0", "Normal"], ["120", "1.2"], ["135", "1.35"], ["150", "1.5"], ["165", "1.65"], ["180", "1.8"], ["200", "2"]], String(x.lh), (x.lh / 100).toFixed(2));
  const weights = some([["0", "Normal"], ["300", "Light"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"], ["800", "Extra bold"]], String(x.wt), x.wt === 400 ? "Regular (400)" : String(x.wt));
  const text = fmGroup({ title: "Message text", more: "Fonts are the ones already on each device, so they can look a little different elsewhere. Colours are kept readable. A gradient and a glow for message text are under Effects." },
    tedSelect("Font", HiveTheme.MS_FONT_KEYS.map((f) => [f, HiveTheme.MS_FONTS[f][0]]), x.font, put(x, "font")),
    range("Size", x, "size", 80, 140, "%", HiveTheme.MS_TXT, { desc: "Of each person's own text size." }),
    tedSelect("Weight", weights, String(x.wt), (v) => { x.wt = +v; ed.changed(); }), tedSelect("Line height", lines, String(x.lh), (v) => { x.lh = +v; ed.changed(); }),
    range("Letter spacing", x, "ls", -3, 12, "", HiveTheme.MS_TXT),
    tedSeg("Shadow", [["none", "None"], ["soft", "Soft"], ["outline", "Outline"]], x.shadow, put(x, "shadow")),
    tedTicks("Letters", [["it", "Italic"], ["up", "Uppercase"]], (k) => x[k], (k, on) => { x[k] = on; ed.changed(); }),
    color("My message text", "The theme's text colour", x, "mineC", (c) => c.text), color("Others' message text", "The theme's text colour", x, "otherC", (c) => c.text), color("Links", "The theme's link colour", x, "link", (c) => c.link));
  return [bubbles, cards, text];
}

// "Pop" (effect themes, fx.pop): the last few letters typed in a message box light up and fade, drawn in
// a copy of the text laid over the box (aria-hidden, no pointer events). The text, the caret, IME input
// and screen readers are untouched; nothing while composing (IME), only with motion allowed.
const POP_N = 3;
const popSeg = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter() : null;
const POP_PROPS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight", "textTransform", "textIndent", "tabSize",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "boxSizing", "direction"];
function popInput(e) {
  const ta = e.target;
  if (!(ta instanceof HTMLTextAreaElement) || e.isComposing || e.inputType !== "insertText" || !ta.closest(".input-box")) return;
  setTimeout(() => popTyped(ta), 0); // after the message box's own input handler has grown it to fit
}
// the key listener is there only while the theme has pop and may move (theme.js tells us with "hive-fx"):
// without it, typing costs nothing extra
let popOn = false;
function popSync() {
  const root = document.documentElement, on = root.classList.contains("fx-pop") && root.classList.contains("fx-move");
  if (on === popOn) return;
  popOn = on;
  if (on) document.addEventListener("input", popInput, true);
  else { document.removeEventListener("input", popInput, true); for (const m of document.querySelectorAll(".fx-popm")) m.remove(); }
}
document.addEventListener("hive-fx", popSync);
popSync();
function popTyped(ta) {
  if (!popOn) return;
  let m = ta._pop;
  if (!m || !m.isConnected) { m = mkEl("div", { class: "fx-popm", "aria-hidden": "true" }); ta.after(m); ta._pop = m; m._k = ""; }
  // the copy takes the box's font and padding: copied again only when they or its place and size changed
  const cs = getComputedStyle(ta), vals = POP_PROPS.map((p) => cs[p]);
  const k = vals.join("|") + "|" + ta.offsetLeft + "," + ta.offsetTop + "," + ta.offsetWidth + "," + ta.offsetHeight;
  if (m._k !== k) {
    m._k = k;
    POP_PROPS.forEach((p, i) => { m.style[p] = vals[i]; });
    m.style.left = ta.offsetLeft + "px"; m.style.top = ta.offsetTop + "px"; m.style.width = ta.offsetWidth + "px"; m.style.height = ta.offsetHeight + "px";
  }
  const v = ta.value, end = ta.selectionEnd, before = v.slice(0, end);
  const tail = popSeg ? [...popSeg.segment(before.slice(-32))].map((x) => x.segment) : Array.from(before.slice(-8));
  const pop = tail.slice(-POP_N).join("");
  m.textContent = "";
  m.append(mkEl("span", { text: before.slice(0, before.length - pop.length) }), mkEl("span", { class: "fx-popc", text: pop }), mkEl("span", { text: v.slice(end) }));
  m.scrollTop = ta.scrollTop;
}

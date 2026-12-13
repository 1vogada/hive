import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../server/settings-dialog.js";
import { prefs } from "../settings/prefs.js";
import { usBtn, usH, usId, usP, usRange, usRow, usSwitch } from "../settings/page.js";
import { setWall, usAddWall, usPasteWall } from "../settings/tab-appearance.js";
import { nowSrv } from "../features/disappearing.js";

// ---- the channel list as cards that knock and shed chips (fx.cards), and as a glass card that leans toward the mouse
// (fx.sideCard); style.css "the channel list". The member list the same (fx.memCards, memCard; memberfx; style.css "the
// member list", properties --fxm-…). The listeners are there only while the theme has the option, effects
// may move (html.fx-move: Theme effects Full, animations on, no reduced motion) and there is a mouse that hovers
// (no touch), not in Windows high contrast; the chips and the lean also not with Lighter effects. theme.js says when any of that
// may have changed ("hive-fx"). Plain themes: none of this runs.
const cardMq = { hover: matchMedia("(hover: hover) and (pointer: fine)"), forced: matchMedia("(forced-colors: active)"), wide: matchMedia("(min-width: 681px)"),
  wideM: matchMedia("(min-width: 1001px)") }; // (the member list is a drawer below 1001 px)
const cardFx = { chips: false, chipsM: false, tilt: false, tiltM: false, last: 0, raf: 0, x: 0, y: 0, b: 0, r: null, k: 1, el: null };
// the theme's fine-tuning (theme.js sideStyle, only set when not the default): the knock's strength, the chips' number
// and size, the lean's (0 = none). Read from <html>'s own style when needed, never per frame. (p: "--fx-" for the
// channel list, "--fxm-" for the member list)
const cardK = (p) => { const v = parseFloat(document.documentElement.style.getPropertyValue(p)); return Number.isFinite(v) ? v : 1; };
const CARD_LISTS = [["chips", "channelList", "fx-cards", "--fx-"], ["chipsM", "memberList", "fxm-cards", "--fxm-"]];
const TILT_PANELS = [["tilt", "side", "fx-scard", "--fx-"], ["tiltM", "members", "fxm-scard", "--fxm-"]];
function cardFxSync() {
  const h = document.documentElement.classList, can = h.contains("fx-move") && cardMq.hover.matches && !cardMq.forced.matches;
  for (const [key, id, c, p] of CARD_LISTS) {
    const on = can && h.contains(c) && !h.contains("fx-lite") && (cardK(p + "knock") > 0 || cardK(p + "chip-n") > 0), el = $(id);
    if (!el || on === cardFx[key]) continue;
    cardFx[key] = on;
    if (on) el.addEventListener("transitionend", cardEnd); else el.removeEventListener("transitionend", cardEnd);
  }
  // (the lean also not with Lighter effects: a slower computer gets still panels, litecards round 2)
  for (const [key, id, c, p] of TILT_PANELS) {
    const on = can && h.contains(c) && !h.contains("fx-lite") && cardK(p + "tilt-k") > 0, el = $(id);
    if (!el || on === cardFx[key]) continue;
    cardFx[key] = on;
    if (on) el.addEventListener("pointerenter", tiltEnter); else { el.removeEventListener("pointerenter", tiltEnter); if (cardFx.el === el) tiltLeave(); }
  }
}
document.addEventListener("hive-fx", cardFxSync);
cardFxSync();
const fxPaused = () => document.documentElement.style.getPropertyValue("--fx-play") === "paused"; // (theme.js fxWatch: nobody looking)
// a card's slide on hover ended (not the slide back): a knock and 4-8 chips off the edge it slid toward, at most one burst
// every 0.45 s over both lists, so running the mouse down a list doesn't spray
function cardEnd(e) {
  const li = e.target;
  if (e.propertyName !== "translate" || !li.matches || fxPaused()) return;
  const mem = li.matches("li[data-member]:hover");
  if (!mem && (!li.matches("li[data-channel]:hover") || li.parentNode.classList.contains("drag-on"))) return;
  const now = performance.now();
  if (now - cardFx.last < 450) return;
  cardFx.last = now;
  const p = mem ? "--fxm-" : "--fx-";
  if (cardK(p + "knock") > 0) {
    li.classList.add("fx-smash");
    const done = (ev) => { if (ev && ev.target !== li) return; li.classList.remove("fx-smash"); li.removeEventListener("animationend", done); };
    li.addEventListener("animationend", done);
    setTimeout(done, 400);
  }
  if (cardK(p + "chip-n") > 0) cardChips(li, mem);
}
// the chips: fixed, from just outside the edge the card slid toward (channel list: right, or left with fx-cards-l;
// member list: left, or right with fxm-cards-r; never over its text), a short way out past the invisible stop, gone
// after 0.6 s (the theme's chip amount and size scale the 4-8 chips of 2-4.5 px; at most 24)
function cardChips(li, mem = false) {
  const p = mem ? "--fxm-" : "--fx-", cn = cardK(p + "chip-n"), cs = cardK(p + "chip-s"), h = document.documentElement.classList;
  const r = li.getBoundingClientRect(), n = Math.min(24, Math.max(1, Math.round((4 + Math.floor(Math.random() * 5)) * cn))), frag = document.createDocumentFragment();
  const left = mem ? !h.contains("fxm-cards-r") : h.contains("fx-cards-l");
  for (let i = 0; i < n; i++) {
    const s = (2 + Math.random() * 2.5) * cs, y = r.top + r.height * (0.15 + Math.random() * 0.7) - s / 2, x = left ? r.left - 1 - s : r.right + 1;
    const a = (left ? Math.PI : 0) + (Math.random() - 0.5) * 1.7, d = (5 + Math.random() * 8) * Math.max(1, Math.sqrt(cs));
    const c = mkEl("i", { class: mem ? "fx-chunk fxm" : "fx-chunk", "aria-hidden": "true" });
    c.style.cssText = `--s:${s.toFixed(1)}px;--x0:${x.toFixed(1)}px;--y0:${y.toFixed(1)}px;--x1:${(x + Math.cos(a) * d).toFixed(1)}px;--y1:${(y + Math.sin(a) * d + 3).toFixed(1)}px;--r:${Math.round((Math.random() - 0.5) * 260)}deg`;
    c.addEventListener("animationend", () => c.remove(), { once: true });
    setTimeout(() => c.remove(), 900);
    frag.append(c);
  }
  document.body.append(frag);
}
// the glass card leans toward the pointer: at most 2.5° up/down and 5° sideways (times the theme's tilt intensity,
// --fx-tilt-k / --fxm-tilt-k: 0 to 2), once a frame while the mouse is over it; flat while a button is held (dragging a
// channel, resizing) and again when it leaves (eased by style.css). One panel at a time (cardFx.el): the channel list
// (#side) or the member list (#members).
function tiltEnter(e) {
  const el = e.currentTarget, mem = el.id === "members";
  if (e.pointerType !== "mouse" || !(mem ? cardMq.wideM : cardMq.wide).matches) return;
  if (cardFx.el && cardFx.el !== el) tiltLeave();
  cardFx.el = el;
  cardFx.k = Math.min(2, Math.max(0, cardK(mem ? "--fxm-tilt-k" : "--fx-tilt-k")));
  if (!cardFx.r) cardFx.r = el.getBoundingClientRect(); // (flat or nearly: the middle it leans around)
  el.addEventListener("pointermove", tiltMove, { passive: true });
  el.addEventListener("pointerleave", tiltLeave);
  tiltMove(e);
}
function tiltMove(e) {
  if (e.pointerType !== "mouse") return;
  cardFx.x = e.clientX; cardFx.y = e.clientY; cardFx.b = e.buttons;
  if (!cardFx.raf) cardFx.raf = requestAnimationFrame(tiltFrame);
}
function tiltFrame() {
  cardFx.raf = 0;
  const el = cardFx.el, r = cardFx.r;
  if (!el) return;
  if (!r || cardFx.b || document.body.classList.contains("resizing") || fxPaused()) { el.style.removeProperty("--fx-tilt"); return; }
  const cl = (v) => Math.max(-1, Math.min(1, v));
  const nx = cl((cardFx.x - (r.left + r.width / 2)) / (r.width / 2)), ny = cl((cardFx.y - (r.top + r.height / 2)) / (r.height / 2));
  const k = cardFx.k;
  el.style.setProperty("--fx-tilt", `perspective(1200px) rotateX(${(-ny * 2.5 * k).toFixed(2)}deg) rotateY(${(nx * 5 * k).toFixed(2)}deg)`); // (style.css: wide windows only)
}
function tiltLeave() {
  const el = cardFx.el || $("side");
  if (!el) return;
  el.removeEventListener("pointermove", tiltMove);
  el.removeEventListener("pointerleave", tiltLeave);
  if (cardFx.raf) { cancelAnimationFrame(cardFx.raf); cardFx.raf = 0; }
  cardFx.r = null;
  cardFx.el = null;
  el.style.removeProperty("--fx-tilt");
}
// "New messages glow once" (fx.popMsg): a message newer than the newest one this channel showed before
// (and from the last 15 s) gets fx-new, once; the first drawing of a channel never glows
// (renderLog sets fxNewBase to what the channel showed before this drawing; a single message added by
// renderMessage is compared with what was there just before it)
export const fxNewSeen = new Map();
let fxNewBase, fxNewDrawing = false;
export function fxNewStart(base) { fxNewBase = base; fxNewDrawing = true; queueMicrotask(() => { fxNewDrawing = false; }); } // (renderLog; an imported variable can't be assigned to)
// Rows are drawn again on every change (and a sent message comes back from the server), so a glow that has
// started is kept by sender + time and continues where it was (a negative animation delay) instead of restarting.
const fxNewGlow = new Map();
export function fxPopNew(s, m, row) {
  const key = s.id + ":" + s.current, last = fxNewSeen.get(key), at = +new Date(m.at) || 0;
  if (last === undefined || at > last) fxNewSeen.set(key, at);
  const base = fxNewDrawing ? fxNewBase : last;
  const root = document.documentElement;
  if (!root.classList.contains("fx-popmsg") || !root.classList.contains("fx-move")) return;
  const id = m.s + "|" + at, now = Date.now();
  let t0 = fxNewGlow.get(id);
  if (t0 === undefined) {
    if (base === undefined || at <= base || nowSrv() - at > 15000) return;
    for (const [k, v] of fxNewGlow) if (now - v > 3000) fxNewGlow.delete(k);
    fxNewGlow.set(id, (t0 = now));
  }
  if (now - t0 > 1800) return;
  row.classList.add("fx-new");
  row.style.setProperty("--fx-new-d", t0 - now + "ms");
}

// Background: none, a colour, a gradient or one of your pictures (this device only), with dim,
// blur and (whole app) panel opacity. redraw: the preview at the top of Appearance.
export function usWallBlock(box, redraw) {
  box.textContent = "";
  const w = prefs.bg, t = HiveTheme.resolve(S.theme, prefs.themes).t;
  const again = () => { redraw(); usWallBlock(box, redraw); };
  // redraws the block, keeping the focus on the same control (values are fixed keys or [a-z0-9] ids)
  const change = (patch) => {
    const a = document.activeElement;
    const sel = a && box.contains(a) ? (a.type === "radio" ? `input[type=radio][value="${a.value}"]` : a.classList.contains("us-switch") ? "input.us-switch" : a.type === "color" ? "input[type=color]" : "") : "";
    setWall(patch); again();
    const f = sel && box.querySelector(sel);
    if (f) f.focus({ preventScroll: true });
  };
  box.append(usH("Background"), usP("Behind your messages. A layer of the theme's background colour goes over it, so text stays readable."));
  const kind = mkEl("div", { class: "us-seg", role: "radiogroup", "aria-label": "Background" });
  const gname = usId();
  for (const [k, label] of [["none", "None"], ["solid", "Colour"], ["grad", "Gradient"], ["img", "Picture"]]) {
    const id = usId();
    const r = mkEl("input", { type: "radio", name: gname, id, value: k });
    r.checked = w.k === k;
    r.onchange = () => {
      if (!r.checked) return;
      if (k !== "img" || prefs.bg.img) return change({ k });
      HiveTheme.listImgs().then((l) => change({ k, img: l.length ? l[l.length - 1].id : "" })); // the newest picture
    };
    kind.append(r, mkEl("label", { for: id, text: label }));
  }
  box.append(kind);
  if (w.k === "solid") {
    const id = usId();
    const c = mkEl("input", { type: "color", id, class: "us-color", value: w.c });
    c.oninput = () => { setWall({ c: c.value }, false); redraw(); };
    c.onchange = () => change({ c: c.value });
    box.append(usRow({ title: "Colour", id, ctl: c }));
  }
  if (w.k === "grad") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Gradient" });
    const gn = usId();
    for (const [k, v] of Object.entries(HiveTheme.GRADS)) {
      const id = usId();
      const r = mkEl("input", { type: "radio", name: gn, id, value: k, class: "us-tcard-in" });
      r.checked = w.g === k;
      r.onchange = () => { if (r.checked) change({ g: k }); };
      const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
      sw.style.background = HiveTheme.gradCss(k);
      g.append(mkEl("div", { class: "us-wcard" + (w.g === k ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: v.name }))));
    }
    box.append(g);
  }
  if (w.k === "img") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Your pictures" });
    const file = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif", hidden: true,
      onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usAddWall(f); } });
    box.append(g, mkEl("div", { class: "us-btns" }, usBtn("Add a picture…", () => file.click()), usBtn("Paste", usPasteWall), file),
      usP(HiveTheme.guest ? "Pictures stay in this tab only: they're gone when you close or reload it." : `Pictures stay on this device: never uploaded, never synced. Your other devices show no background for them. Up to ${HiveTheme.MAX_IMGS}; you can also paste one with Ctrl+V.`));
    HiveTheme.listImgs().then((list) => {
      if (!g.isConnected) return;
      if (!list.length) { g.append(usP("No pictures yet.", "us-desc us-empty")); return; }
      const gn = usId();
      for (const im of list) {
        const id = usId();
        const r = mkEl("input", { type: "radio", name: gn, id, value: im.id, class: "us-tcard-in" });
        r.checked = w.img === im.id;
        r.onchange = () => { if (r.checked) change({ img: im.id }); };
        const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
        sw.style.background = `url("${im.url}") center / cover`; // an object URL from theme.js
        const del = mkEl("button", { type: "button", class: "us-wdel", title: "Remove this picture", "aria-label": "Remove this picture", ico: "x", onclick: async () => {
          await HiveTheme.delImg(im.id).catch(() => {});
          if (prefs.bg.img === im.id) setWall({ img: "" });
          again();
        } });
        g.append(mkEl("div", { class: "us-wcard" + (w.img === im.id ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: im.w && im.h ? `${im.w}×${im.h}` : "Picture" })), del));
      }
    });
  }
  if (w.k === "none") return;
  const floor = HiveTheme.dimFloor(HiveTheme.wallSamples(w), t);
  const aid = usId(), did = usId(), bid = usId(), oid = usId();
  box.append(
    usRow({ title: "Behind the whole app", id: aid, desc: "Off: only behind the chat. On: the channel list and member list let it show through too.",
      ctl: usSwitch(aid, w.all, (on) => change({ all: on })) }),
    usRow({ title: "Dim", id: did, desc: floor ? `At least ${floor}% with this theme and background, so text stays readable.` : "How much of the theme's background colour goes over it.",
      ctl: usRange(did, floor, 95, Math.max(w.dim, floor), "%", (v) => { setWall({ dim: v }, false); redraw(); }, (v) => setWall({ dim: v })) }),
    usRow({ title: "Blur", id: bid, desc: "Softens a busy picture behind the text.",
      ctl: usRange(bid, 0, 24, w.blur, "px", (v) => { setWall({ blur: v }, false); redraw(); }, (v) => setWall({ blur: v })) }));
  if (w.all) box.append(usRow({ title: "Panel opacity", id: oid, desc: "100%: the channel and member lists stay solid.",
    ctl: usRange(oid, 60, 100, w.op, "%", (v) => { setWall({ op: v }, false); redraw(); }, (v) => setWall({ op: v })) }));
}

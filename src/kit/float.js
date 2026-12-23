import { isTouch } from "../core/helpers.js";

// ---------- things that float ----------
// placeFloat(el, at, o): puts el (position: fixed, already in the page) next to at, all of it on screen.
//   at    {x, y} (a click), an element, or its box (getBoundingClientRect)
//   side  "bottom" | "top" | "right" | "left": where it goes; the other side when there is no room and more over there
//   align "start" | "end" | "center": along that side
//   gap   px between the two; pad: px kept free along the window's edges
//   min   px of height it needs to be of use (160)
// It doesn't cover the button it belongs to: a long menu gets the height that is left, and scrolls. Only in a window so low
// that neither side has min it does. At a click it opens towards the side with room, like the system's own menus. Returns
// the side it ended up on.
const FLOAT_PAD = 8;
const boxOf = (at) => {
  if (at && at.getBoundingClientRect) return at.getBoundingClientRect();
  if (at && at.width !== undefined) return at;
  const x = (at && at.x) || 0, y = (at && at.y) || 0;
  return { left: x, right: x, top: y, bottom: y, width: 0, height: 0, point: true };
};
export function placeFloat(el, at, { side = "bottom", align = "start", gap = null, pad = FLOAT_PAD, min = 160 } = {}) {
  const r = boxOf(at), W = innerWidth, H = innerHeight, g = gap === null ? (r.point ? 0 : 6) : gap;
  el.style.maxHeight = "";
  const w = el.offsetWidth, h = el.offsetHeight;
  const into = (v, size, max) => Math.max(pad, Math.min(v, max - pad - size));
  let left, top;
  if (side === "right" || side === "left") {
    const right = W - pad - r.right - g, lft = r.left - g - pad;
    if (side === "right" ? w > right && lft > right : w > lft && right > lft) side = side === "right" ? "left" : "right";
    left = side === "right" ? r.right + g : r.left - g - w;
    top = into(align === "end" ? r.bottom - h : align === "center" ? r.top + r.height / 2 - h / 2 : r.top, h, H);
    left = into(left, w, W);
  } else {
    const below = H - pad - r.bottom - g, above = r.top - g - pad;
    if (side === "bottom" ? h > below && above > below : h > above && below > above) side = side === "bottom" ? "top" : "bottom";
    const room = side === "bottom" ? below : above;
    if (r.point) {
      // a click: over it when neither side has the room
      top = h <= room ? (side === "bottom" ? r.bottom : r.top - h) : into(r.top, h, H);
      left = r.left + w > W - pad && r.left - w >= pad ? r.left - w : into(r.left, w, W);
    } else {
      const fit = Math.min(h, Math.max(Math.min(min, H - pad * 2), room));
      if (fit < h) el.style.maxHeight = fit + "px";
      top = into(side === "bottom" ? r.bottom + g : r.top - g - fit, fit, H);
      left = into(align === "end" ? r.right - w : align === "center" ? r.left + r.width / 2 - w / 2 : r.left, w, W);
    }
  }
  el.style.left = Math.round(left) + "px";
  el.style.top = Math.round(top) + "px";
  return side;
}
// what stands on the screen for a button: itself, or the ⋯ of its bar while there is no room for it there (el._at: ui/top-bar.js), or
// the row that took its place when its list was drawn again (kit/list.js lsRows)
export const spotOf = (el) => (el && el._at && el._at()) || el;
// where something new has to go to be seen and used: inside the open dialog on top (what is behind it takes no input), else the page
export const floatHost = () => topDialog() || document.body;
// the open windows in the order they were opened (settings/shortcuts.js keeps it), whatever their place in the page
export const DLG_STACK = [];
export function topDialog() {
  for (let i = DLG_STACK.length - 1; i >= 0; i--) {
    const d = DLG_STACK[i];
    let modal = false;
    try { modal = d.open && d.isConnected && d.matches(":modal"); } catch { modal = d.open && d.isConnected; }
    if (modal && !d.hasAttribute("data-m-ghost")) return d;
    DLG_STACK.splice(i, 1);
  }
  const a = document.activeElement;
  return (a && a.closest && a.closest("dialog[open]:not([data-m-ghost])")) || null;
}
// said by a screen reader, seen by nobody ("Moved to 2 of 5", "Nothing found"): in the window on top, what is behind it isn't heard
let heardT = 0;
export function heard(text, after = 60) {
  const host = floatHost();
  let el = host.querySelector(":scope > .fm-heard.all");
  if (!el) { el = document.createElement("span"); el.className = "fm-heard all"; el.setAttribute("role", "status"); host.append(el); }
  clearTimeout(heardT); el.textContent = ""; // (the same words twice are said twice)
  heardT = setTimeout(() => { el.textContent = text; }, after);
}
// is a mouse on its way from a to box r? (p inside the triangle from a to r's near side: a submenu stays open meanwhile)
export function headingTo(p, a, r) {
  const x = r.left >= a.x ? r.left : r.right <= a.x ? r.right : null;
  if (x === null) return false;
  const side = (ax, ay, bx, by) => (bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax);
  const d1 = side(a.x, a.y, x, r.top - 10), d2 = side(x, r.top - 10, x, r.bottom + 10), d3 = side(x, r.bottom + 10, a.x, a.y);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
// what the person used last: "keys" or "pointer" (a menu opened with the keyboard starts on its first entry; opened with
// a click nothing is marked yet)
let lastInput = "pointer";
export const byKeys = () => lastInput === "keys";
// is the focus where it is because the keys went there (Tab, the arrows, F6), with nothing clicked since? Then ↑ ↓ and letters may
// mean something to what has it. After a click they don't: they still scroll the chat or go into its message box, although any key
// makes the browser draw its ring there (:focus-visible). A window or a menu that closes changes nothing about it
const WALK = /^(Tab|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|F6)$/;
let walk = true, lastKey = "";
export const walked = () => walk;
export const walkTo = (el) => { walk = true; el.focus({ preventScroll: true }); };
// what closes gives the focus back to where it was before, always inside goBack(run); a <dialog> does that by itself, so its close()
// is wrapped (settings/shortcuts.js). goingBack: is that what puts the focus there right now? A message box may not want it any more
// (chat/type-on.js)
let going = 0;
export const goingBack = () => going > 0;
export function goBack(run) { going++; try { return run(); } finally { going--; } }
// something new came up where the pointer may be (a window, a sheet, another list in it): cameUp(). The second half of a
// double click or tap is on the same spot a moment later: it was not meant for what is there now
let cameAt = 0, down0 = null, down1 = null;
export const cameUp = () => { cameAt = performance.now(); };
// (a click without a size is a screen reader's)
addEventListener("pointerdown", (e) => { lastInput = "pointer"; if (e.width || e.height) walk = false; down0 = down1; down1 = { t: performance.now(), x: e.clientX, y: e.clientY }; }, true);
addEventListener("click", (e) => {
  if (!e.detail || !down0 || down0.t > cameAt || down1.t < cameAt || down1.t - down0.t > 400 || Math.hypot(down1.x - down0.x, down1.y - down0.y) > 30) return;
  e.preventDefault(); e.stopPropagation();
}, true);
addEventListener("keydown", (e) => { if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) { lastInput = "keys"; lastKey = e.key; } }, true);
addEventListener("focusin", () => { if (lastInput === "keys" && WALK.test(lastKey)) walk = true; }, true);
// a bottom sheet goes away when it is dragged down: by its top anywhere, by a list in it when that is at the top
export function dragDown(box, close) {
  let x0 = 0, y0 = 0, t0 = 0, dy = 0, may = false, on = false;
  box.addEventListener("touchstart", (e) => {
    if (on) return; // (a second finger: the first one still drags it)
    const t = e.touches[0];
    may = e.touches.length === 1 && !(e.target.closest && e.target.closest("input, textarea, select, .ls-grip"));
    for (let n = e.target; may && n; n = n === box ? null : n.parentElement) if (n.scrollTop > 0) may = false;
    x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); on = false; dy = 0;
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (!may) return;
    const t = e.touches[0];
    if (!on) {
      const down = t.clientY - y0, over = Math.abs(t.clientX - x0);
      if (down < -4 || over > 12) may = false;
      if (down < 8 || over > down) return;
      on = true; y0 = t.clientY; box.style.transition = "none";
    }
    dy = Math.max(0, t.clientY - y0);
    if (e.cancelable) e.preventDefault();
    box.style.translate = `0 ${dy}px`;
  }, { passive: false });
  const end = () => {
    if (!on) return;
    on = false;
    const gone = dy > Math.min(150, box.offsetHeight * 0.35) || (dy > 24 && dy / Math.max(1, Date.now() - t0) > 0.5);
    box.style.transition = "translate var(--m-in, 180ms) var(--m-ease, ease-out)";
    box.style.translate = gone ? "0 100%" : "";
    // (closed first: what fades out after it is where it was dragged to; a dialog that is used again starts at its place)
    if (gone) setTimeout(() => { close(); box.style.transition = box.style.translate = ""; }, 170); else setTimeout(() => { box.style.transition = ""; }, 200);
  };
  box.addEventListener("touchend", end);
  box.addEventListener("touchcancel", end);
}
// the back button or gesture of a phone: what covers the chat there and is no <dialog> asks for it here, and close() is called before
// back goes to the place before. Returns what to call when it closed some other way. all: it covers everything on a computer too
// Android asks what is open first (a CloseWatcher; a <dialog> has it by itself). An iPhone's swipe and a mouse's side button only go to
// the place before: ui/navigation.js calls closeTop() then, and comes back when there was something to close
const covers = [];
export function backCloses(close, all = false) {
  if (!isTouch && !all) return () => {};
  if (isTouch && window.CloseWatcher) { const w = new CloseWatcher(); w.onclose = close; return () => w.destroy(); }
  const c = { close }; covers.push(c);
  return () => { const i = covers.indexOf(c); if (i >= 0) covers.splice(i, 1); };
}
// the window on top is asked to close, as Escape asks it (it may say no: something typed, a page that goes back to the list)
export function askClose(d) {
  const ev = new Event("cancel", { cancelable: true });
  d.dispatchEvent(ev);
  if (!ev.defaultPrevented && d.open) d.close();
}
export function closeTop() { // → was there anything?
  const d = topDialog(), c = !d && covers.pop();
  if (d) askClose(d); else if (c) c.close();
  return !!(d || c);
}
// a list or a window's middle that scrolls: .up and .down say whether there is more above and below (a fade, a line)
export function moreMarks(el) {
  el.classList.toggle("up", el.scrollTop > 2);
  el.classList.toggle("down", el.scrollTop + el.clientHeight < el.scrollHeight - 2);
}
// a sheet along the bottom of a phone sits above the on-screen keyboard while that is open: --kb is what the keyboard
// covers and --vh the height that is left. Returns what ends it.
export function aboveKeys(el) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const fit = () => {
    el.style.setProperty("--kb", Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) + "px");
    el.style.setProperty("--vh", Math.round(vv.height) + "px");
  };
  fit(); requestAnimationFrame(fit); // (what was on the page for a moment only can have made it higher: nothing tells when that is over)
  vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit);
  return () => { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); };
}

import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { prefs } from "../settings/prefs.js";

// ---------- message box height ----------
// (resizable message box, 4 Dec 2026) the box grows with its text up to prefs.chat.maxH; dragging its top edge
// (.box-grip) sets a height of its own, kept per device (hive-box-h-<textarea id>; 0 or none: grow as before). The box
// never drops below that height, and still grows past it up to the larger of the two.
const BOX_MIN = 42, LOG_MIN = 56, SLIM = 380; // px: the box at least; what stays of the messages above it; a form narrower than that is "slim"
const boxMax = () => Math.max(BOX_MIN + 20, Math.min(600, Math.round((window.visualViewport ? visualViewport.height : innerHeight) * 0.6)));
const boxH = (ta) => { const h = Number(store.get("hive-box-h-" + ta.id)) || 0; return h > BOX_MIN ? Math.min(h, boxMax()) : 0; };
// how high it can get where it is: in a low window (a phone on its side) the messages above it have little to spare, and Send stays in sight
function boxRoom(ta) {
  const pane = ta.closest(".main, .split-pane, .thread-pane"), log = pane && pane.querySelector(".log:not([hidden])");
  if (!log || !ta.offsetHeight) return Infinity;
  const over = Math.max(0, ta.form.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom); // (it is out of the window already)
  return Math.max(BOX_MIN, ta.offsetHeight + log.clientHeight - over - LOG_MIN);
}
export function growTa(ta) {
  const fix = boxH(ta), room = boxRoom(ta), cap = Math.min(room, Math.max(prefs.chat.maxH, fix));
  ta.style.maxHeight = fix ? cap + "px" : "";
  ta.style.height = "auto";
  ta.style.height = Math.min(room, Math.max(fix, Math.min(ta.scrollHeight, cap))) + "px";
  const g = ta.closest(".composer") && ta.closest(".composer").querySelector(".box-grip");
  if (g) g.setAttribute("aria-valuenow", String(Math.round(ta.getBoundingClientRect().height)));
}
function setBoxH(ta, h) {
  const pane = ta.closest(".thread-pane, main"), log = pane && pane.querySelector(".log");
  const atBottom = log && log.scrollHeight - log.scrollTop - log.clientHeight < 30;
  h = Math.round(h);
  if (h <= BOX_MIN + 4) store.del("hive-box-h-" + ta.id); // dragged back down: auto again
  else store.set("hive-box-h-" + ta.id, String(Math.min(h, boxMax())));
  growTa(ta);
  if (atBottom) log.scrollTop = log.scrollHeight;
}
export function wireBoxGrips() {
  for (const grip of document.querySelectorAll(".box-grip")) {
    const ta = $(grip.dataset.for);
    if (!ta) continue;
    grip.setAttribute("aria-valuemin", String(BOX_MIN));
    grip.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      try { grip.setPointerCapture(e.pointerId); } catch {}
      const y0 = e.clientY, h0 = ta.getBoundingClientRect().height;
      grip.classList.add("active");
      document.body.classList.add("resizing-v");
      const move = (ev) => setBoxH(ta, h0 + (y0 - ev.clientY));
      const up = () => {
        grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
        grip.classList.remove("active");
        document.body.classList.remove("resizing-v");
      };
      grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
    });
    grip.addEventListener("dblclick", () => setBoxH(ta, 0));
    grip.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowUp" ? 20 : e.key === "ArrowDown" ? -20 : 0;
      if (step) { e.preventDefault(); setBoxH(ta, ta.getBoundingClientRect().height + step); }
      else if (e.key === "Enter" || e.key === "Home") { e.preventDefault(); setBoxH(ta, 0); }
    });
    growTa(ta);
  }
  // when the message list gets shorter (the box grows, the "Editing message" bar or the file tray opens) keep its bottom
  // where it was, so the last messages slide up instead of hiding behind the box (4 Dec 2026)
  if (window.ResizeObserver) for (const id of ["log", "threadLog", "splitLog"]) {
    const log = $(id);
    if (!log) continue;
    let h = log.clientHeight;
    new ResizeObserver(() => {
      const nh = log.clientHeight;
      if (nh && h && nh < h) log.scrollTop += h - nh;
      h = nh;
    }).observe(log);
  }
  const all = ["text", "tText", "splitText"].map($), regrow = () => all.forEach(growTa);
  addEventListener("resize", regrow);
  if (window.visualViewport) visualViewport.addEventListener("resize", regrow);
  // one that got wider or narrower breaks its lines elsewhere. A narrow one needs its width for the words: Send is an icon there (css/messages.css)
  if (window.ResizeObserver) for (const ta of all) {
    const { form } = ta;
    let w = 0;
    new ResizeObserver(() => { if (form.clientWidth === w) return; w = form.clientWidth; form.classList.toggle("slim", w > 0 && w < SLIM); growTa(ta); }).observe(form);
  }
}

import { $ } from "../core/constants.js";
import { icon } from "../ui/icons.js";
import { boxFor } from "./incoming.js";
import { cur } from "../render/render.js";
import { startReply } from "./actions.js";
import { threadMsg } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";

// ---------- swipe to reply ----------
// On a touch screen: drag a message to the left and let go once the arrow lights up, like ↩ Reply. Only sideways moves
// count (the log keeps scrolling: touch-action pan-y, comfort of message-tools.css), never one that starts on something
// that scrolls or slides sideways itself (code, tables, a voice message). Settings → Messages → Swipe to reply.
const SWIPE_GO = 56, SWIPE_MAX = 84;
const SWIPE_NOT = "input, textarea, video, audio, .voice-wave, .actions, .pl-ov-hit, .msg.pending, .msg.failed, .blocked-msg";
// the message a row in a log is about
function msgOfRow(row) {
  if (row.closest("#threadLog")) return threadMsg(row.dataset.id) || null;
  const s = cur();
  return row.closest("#log") && s && s.current ? boxFor(s, s.current).byId.get(row.dataset.id) || null : null;
}
function slidesItself(el, row) {
  for (; el && el !== row; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  return false;
}
export function wireSwipeReply() {
  const app = $("app");
  let sw = null;
  const end = (go) => {
    const w = sw;
    sw = null;
    if (!w || !w.on) return;
    w.row.classList.remove("swiping");
    w.row.style.removeProperty("--swipe");
    setTimeout(() => w.ico.remove(), 180);
    if (!go || !w.hit) return;
    const m = msgOfRow(w.row);
    if (m) startReply(m);
  };
  app.addEventListener("touchstart", (e) => {
    end(false);
    if (!prefs.chat.swipe || e.touches.length !== 1 || !e.target.closest) return;
    const row = e.target.closest(".log .msg[data-id]");
    if (!row || e.target.closest(SWIPE_NOT) || slidesItself(e.target, row)) return;
    const form = $(row.closest("#threadLog") ? "tComposer" : "composer");
    if (form.hidden || form.querySelector("textarea").disabled) return; // nowhere to write the reply
    sw = { row, x: e.touches[0].clientX, y: e.touches[0].clientY, on: false, hit: false, ico: null };
  }, { passive: true });
  app.addEventListener("touchmove", (e) => {
    if (!sw) return;
    const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
    if (!sw.on) {
      if (Math.abs(dy) > 10 || dx > 10) { sw = null; return; } // scrolling, or the other way
      if (dx > -12) return;
      if (!sw.row.isConnected || sw.row.classList.contains("menu-open")) { sw = null; return; }
      sw.on = true;
      sw.ico = icon("reply", { cls: "swipe-ico" });
      sw.row.append(sw.ico);
      sw.row.classList.add("swiping");
    }
    const d = Math.min(SWIPE_MAX, Math.max(0, -dx - 12)), hit = d >= SWIPE_GO;
    if (hit && !sw.hit && navigator.vibrate) navigator.vibrate(8);
    sw.hit = hit;
    sw.ico.classList.toggle("go", hit);
    sw.row.style.setProperty("--swipe", -d + "px");
  }, { passive: true });
  app.addEventListener("touchend", () => end(true));
  app.addEventListener("touchcancel", () => end(false));
}

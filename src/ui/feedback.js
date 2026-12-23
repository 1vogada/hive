import { toast } from "../core/helpers.js";
import { fbText } from "./save-bar.js";
import { floatHost } from "../kit/float.js";
import { motion } from "./motion.js";

// ---------- feedback: busy → done / error on the button that started it ----------
// withFeedback(btn, fn, {busy, done, fail}) runs fn with the button disabled and saying `busy`. Then:
//   ok:     "✓ " + done on the button for a moment (fn may return a string to say instead; false: nothing was
//           done, the button just comes back)
//   failed: the button comes back and fail + ": " + why (fbText) shows in red next to it (under the words of the line it
//           is in); the inputs stay as they are. Returns true when it worked.
//   quiet:  true: nobody gave the button words for this (kit/form.js fmBtn): it keeps its own while it works and says nothing
//           when it worked, only what fn gives back as a text. had: true: it had the focus when it was pressed (what it did may
//           have opened a window since)
// btn null, or a button that is gone or in a closed dialog by the end (a menu, a dialog that closed): a toast.
// The state is kept by the button's data-fb key, so a dialog that redraws meanwhile shows it on the new
// button with the same key (the observer below). Give buttons of dialogs that redraw a stable data-fb.
const FB = new Map(); // key -> {st: "busy"|"done"|"error", busy, done, msg, at}
const FB_LABEL = new WeakMap(); // button -> its own label (nodes: emojify may have put images in it)
const FB_DONE_MS = 1500, FB_ERR_MS = 30000;
let fbSeq = 0;
const nextFbSeq = () => ++fbSeq; // (dialogs: a key of their own; an imported variable can't be assigned to)
const fbVisible = (el) => !!el && el.isConnected && (!el.closest("dialog") || el.closest("dialog").open);
const fbFind = (key, btn) => (btn && btn.isConnected && btn.dataset.fb === key ? btn : document.querySelector(`[data-fb="${CSS.escape(key)}"]`));
// where the red reason stands: at the end of a line (kit/form.js, kit/list.js) or in a note under its words, which would
// have no room left beside it; above the buttons of a window; else behind the button
function fbStatus(btn, make) {
  const line = btn.closest(".fm-ctl, .ls-acts, .fm-note"), words = line && (line.matches(".fm-note") ? line : line.parentNode).querySelector(":scope > :is(.fm-text, .ls-text)");
  const host = words || btn.parentNode, key = btn.dataset.fb;
  if (!host) return null;
  let el = [...host.children].find((n) => n.classList.contains("fb-status") && n.dataset.fbFor === key);
  if (!el && make) {
    el = document.createElement("span");
    el.className = "fb-status"; el.dataset.fbFor = key; el.setAttribute("role", "alert");
    if (words) host.append(el); else if (host.classList.contains("row")) host.prepend(el); else btn.after(el);
  }
  return el;
}
function fbPaint(btn, key) {
  if (btn.dataset.fb !== key) return;
  let st = FB.get(key);
  if (st && st.st === "error" && Date.now() - st.at > FB_ERR_MS) { FB.delete(key); st = null; }
  if (btn.dataset.fbFor !== key) { btn.dataset.fbFor = key; FB_LABEL.set(btn, [...btn.childNodes].map((n) => n.cloneNode(true))); btn.dataset.fbDis = btn.disabled ? "1" : ""; }
  const busy = !!st && st.st === "busy", done = !!st && st.st === "done", words = busy ? st.busy : done ? "✓ " + st.done : "";
  if (words && !btn.style.minWidth) btn.style.minWidth = btn.offsetWidth + "px"; // no jump when the label changes
  if (!words) btn.style.minWidth = "";
  btn.classList.toggle("fb-busy", busy);
  btn.classList.toggle("fb-done", done);
  if (busy) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
  btn.disabled = (busy && !!words) || btn.dataset.fbDis === "1"; // (a quiet one keeps the focus: a second press does nothing anyway)
  if (words) { btn.textContent = words; btn.dataset.fbShown = "1"; }
  else if (btn.dataset.fbShown) { btn.replaceChildren(...(FB_LABEL.get(btn) || []).map((n) => n.cloneNode(true))); delete btn.dataset.fbShown; }
  const msg = st && st.st === "error" ? st.msg : "";
  const el = fbStatus(btn, !!msg);
  if (el && el.textContent !== msg) {
    el.textContent = msg; el.hidden = !msg; el.classList.toggle("err", !!msg);
    if (msg && typeof motion !== "undefined") motion.in(el, "fade");
  }
}
// a redrawn dialog: its buttons pick up the state of their key. And a toast that was showing inside a
// dialog that redrew (textContent = "") comes back, so "Saved" doesn't vanish with the old content.
new MutationObserver((recs) => {
  const t = toast.el;
  if (t && !t.isConnected && t.classList.contains("show")) floatHost().append(t);
  if (!FB.size) return;
  for (const r of recs) for (const n of r.addedNodes) {
    if (n.nodeType !== 1) continue;
    for (const b of n.matches("[data-fb]") ? [n] : n.querySelectorAll("[data-fb]")) if (FB.has(b.dataset.fb)) fbPaint(b, b.dataset.fb);
  }
}).observe(document.body, { childList: true, subtree: true });
export async function withFeedback(btn, fn, o = {}) {
  const key = btn ? btn.dataset.fb || (btn.dataset.fb = "fb" + ++fbSeq) : null;
  if (key && FB.has(key) && FB.get(key).st === "busy") return false;
  const set = (st) => { if (!key) return; if (st) FB.set(key, st); else FB.delete(key); const b = fbFind(key, btn); if (b) fbPaint(b, key); };
  const had = !!btn && (o.had || btn === document.activeElement); // (a button that can't be pressed loses the focus)
  const back = () => { const b = had && fbFind(key, btn), a = document.activeElement; if (b && !b.disabled && (!a || a === document.body)) b.focus({ preventScroll: true }); };
  set({ st: "busy", busy: o.busy || (o.quiet ? "" : "Saving…") });
  try {
    const r = await fn();
    if (r === false) { set(null); return false; }
    const done = typeof r === "string" ? r : o.done || "Saved";
    const sb = btn && btn.isConnected && btn.closest(".save-bar"); // (save bar) what's in the fields now is saved
    if (sb && sb.saveClean) sb.saveClean();
    if (o.quiet && typeof r !== "string") { set(null); return true; }
    if (key && fbVisible(fbFind(key, btn))) {
      set({ st: "done", done });
      const end = () => { const st = FB.get(key), b = fbFind(key, btn); if (!st || st.st !== "done") return; if (b && b.matches(":active")) setTimeout(end, 150); else set(null); }; // (not under a finger: new words in a pressed button swallow the click)
      setTimeout(end, FB_DONE_MS);
    } else { set(null); toast(o.doneToast || done); }
    return true;
  } catch (e) {
    if (!e || !e.quiet) console.error(e);
    const msg = fbText(e, o.fail);
    if (key && fbVisible(fbFind(key, btn))) set({ st: "error", msg, at: Date.now() }); else { set(null); toast(msg); }
    return false;
  } finally { back(); }
}
// clear a key's done / error (a form that starts over)
export function fbReset(key) { FB.delete(key); const b = fbFind(key, null); if (b) fbPaint(b, key); }

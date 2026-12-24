import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { keyHint } from "../settings/shortcuts.js";
import { wireBoxGrips } from "../composer/box.js";

// ---------- channel sidebar: collapse and resize ----------
const PANES = {
  side: { min: 180, max: 420, def: 240, key: "hive-side-w", css: "--side-w", el: "side", grip: "sideGrip", sign: 1 },
  mem: { min: 180, max: 420, def: 220, key: "hive-mem-w", css: "--mem-w", el: "members", grip: "memGrip", sign: -1 },
};
const MIN_MAIN = 360;
export const phoneLayout = () => matchMedia("(max-width: 680px)").matches;
const sideShown = () => !phoneLayout() && !$("app").classList.contains("side-collapsed");
const membersShown = () => memberColumn() && !$("app").classList.contains("no-members");
function setPaneWidth(kind, w, save) {
  const p = PANES[kind];
  const other = kind === "side" ? (membersShown() ? $("members").getBoundingClientRect().width : 0) : (sideShown() ? $("side").getBoundingClientRect().width : 0);
  // keep the chat at least MIN_MAIN wide; the min width wins on small windows
  w = Math.round(Math.max(p.min, Math.min(p.max, innerWidth - 72 - other - MIN_MAIN, w)));
  $("app").style.setProperty(p.css, w + "px");
  $(p.grip).setAttribute("aria-valuenow", String(w));
  if (save) store.set(p.key, String(w));
  return w;
}
export function applyPaneWidths() {
  for (const k of ["side", "mem"]) setPaneWidth(k, Number(store.get(PANES[k].key)) || PANES[k].def, false);
}
export function updateSideBtn() {
  const b = $("openSide");
  const phone = phoneLayout(), hidden = $("app").classList.contains("side-collapsed");
  b.title = phone ? "Show channels" : (hidden ? "Show channels" : "Hide channels") + keyHint("side");
  b.setAttribute("aria-label", phone || hidden ? "Show channels" : "Hide channels");
  b.setAttribute("aria-expanded", String(phone ? $("app").classList.contains("show-side") : !hidden));
}
export function toggleSide() {
  const app = $("app");
  if (phoneLayout()) app.classList.toggle("show-side");
  else {
    const now = app.classList.toggle("side-collapsed");
    if (now) store.set("hive-side-collapsed", "1"); else store.del("hive-side-collapsed");
    applyPaneWidths();
  }
  updateSideBtn();
}
// the member list: a column beside the chat, in a narrower window a drawer over it
export const memberColumn = () => !matchMedia("(max-width: 1000px)").matches;
export function toggleMemberList() {
  const app = $("app");
  if (!memberColumn()) { app.classList.toggle("show-members"); return; }
  store.set("hive-members", app.classList.toggle("no-members") ? "0" : "1");
  applyPaneWidths();
}
// is el (a message box, the log of a chat) in front of me? In a narrow window a thread, the list of channels, the one of members or a side panel lies over
// the chat. (A window or a menu doesn't count: from that one comes back to where one was)
export function inSight(el) {
  if (!el || !el.offsetParent) return false;
  const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
  return ![...document.querySelectorAll("#rail, #side, #members, #threadPane, #mfPanel, .scrim")].some((o) => {
    if (o.contains(el)) return false;
    const r = o.getBoundingClientRect();
    return r.width > 0 && r.left < x && r.right > x && r.top < y && r.bottom > y && getComputedStyle(o).visibility !== "hidden";
  });
}
// what lies over the chat goes away: the list of channels on a phone, the member list
export function shutDrawers() { $("app").classList.remove("show-side", "show-members"); updateSideBtn(); }
function wireGrip(kind) {
  const p = PANES[kind], grip = $(p.grip), pane = $(p.el);
  grip.setAttribute("aria-valuemin", String(p.min));
  grip.setAttribute("aria-valuemax", String(p.max));
  grip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
    grip.classList.add("active");
    document.body.classList.add("resizing");
    const move = (ev) => setPaneWidth(kind, w0 + p.sign * (ev.clientX - x0), false);
    const up = () => {
      grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
      grip.classList.remove("active");
      document.body.classList.remove("resizing");
      setPaneWidth(kind, pane.getBoundingClientRect().width, true);
    };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", () => { store.del(p.key); setPaneWidth(kind, p.def, false); });
  grip.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
    if (step) { e.preventDefault(); setPaneWidth(kind, pane.getBoundingClientRect().width + p.sign * step, true); }
    else if (e.key === "Enter" || e.key === "Home") { e.preventDefault(); store.del(p.key); setPaneWidth(kind, p.def, false); }
  });
}
export function wireSideLayout() {
  const app = $("app");
  if (store.get("hive-side-collapsed") === "1") app.classList.add("side-collapsed");
  wireGrip("side"); wireGrip("mem");
  wireBoxGrips(); // (resizable message box)
  applyPaneWidths();
  updateSideBtn();
  addEventListener("resize", () => { applyPaneWidths(); updateSideBtn(); });
  // (the shortcut, Ctrl+\: settings/shortcuts.js)
}

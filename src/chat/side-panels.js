import { $ } from "../core/constants.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon, iconText } from "../ui/icons.js";
import { fmtTime } from "../render/message.js";
import { mfEl } from "./extras.js";
import { motion } from "../ui/motion.js";

// ---- side panels (saved, inbox, search) over the top right of the chat
export function closePanel() { const p = $("mfPanel"); if (p) motion.out(p); }
export function openPanel(kind, title, btn) {
  const old = $("mfPanel");
  if (old && old.dataset.kind === kind) { closePanel(); return null; }
  closePanel();
  const x = mfEl("button", { type: "button", className: "icon-btn", title: "Close" }, icon("x"));
  x.setAttribute("aria-label", "Close");
  x.onclick = closePanel;
  const head = mfEl("div", { className: "mf-head" }, mfEl("b", { textContent: title }), mfEl("span", { className: "spacer" }));
  const body = mfEl("div", { className: "mf-body" });
  const p = mfEl("div", { className: "mf-panel", id: "mfPanel" }, head, body);
  p.dataset.kind = kind;
  p._btn = btn;
  p._head = head; p._body = body;
  $("log").parentElement.append(p);
  head.append(x);
  return p;
}
export function fmtWhen(at) { const d = new Date(at); return isNaN(d) ? "" : d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString() + " " + fmtTime(d); }
// one row in a panel: where · who · when, the snippet; click → jump
export function panelItem({ where = "", who, when, text, tag, unread, onJump, onRemove, xTitle = "Remove" }) {
  const it = mfEl("div", { className: "mf-item" + (unread ? " unread" : "") });
  const top = mfEl("div", { className: "mf-where" }, mfEl("span", { textContent: where }), tag ? mfEl("span", { className: "mf-tag" }, ...iconText(tag)) : null, mfEl("span", { className: "spacer" }), mfEl("span", { className: "mf-when", textContent: when }));
  const txt = mfEl("div", { className: "mf-text" }, who ? mfEl("b", { textContent: who + " " }) : null, text);
  it.append(top, txt);
  if (onJump) { it.classList.add("link"); it.tabIndex = 0; it.onclick = onJump; it.onkeydown = (e) => { if (e.key === "Enter") onJump(); }; }
  if (onRemove) {
    const x = mfEl("button", { type: "button", className: "icon-btn mf-x", title: xTitle, ariaLabel: xTitle }, icon("x"));
    x.onclick = (e) => { e.stopPropagation(); onRemove(); };
    it.append(x);
  }
  emojify(it);
  return it;
}
// a panel with nothing in it: what belongs here, and how it gets here
export const panelEmpty = (ico, title, text) => mfEl("div", { className: "mf-none" }, icon(ico), mfEl("b", { textContent: title }), mfEl("p", { textContent: text }));

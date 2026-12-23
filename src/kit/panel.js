import { $ } from "../core/constants.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "./el.js";
import { spotOf } from "./float.js";
import { openMenu } from "./menu.js";
import { fmBtn, fmPill, focusBack, focusSpot } from "./form.js";
import { lsEmpty } from "./list.js";
import { motion } from "../ui/motion.js";

// ---------- side panels ----------
// A list over the top right of the chat, which stays in view: pinned and saved messages, the inbox, search, tasks, the
// calendar, channel info... One at a time. Its button closes it again, and so do ✕ and Esc. On a phone it covers the chat.
//   sidePanel(kind, o)   opens it and gives it back; null when it was open: then it is closed now
//     title, sub, icon, btn (the button it belongs to), tools: [{icon, label, run, id}] beside ✕
//     top    what stays put over the list: a search box, tabs (kit/list.js)
//     draw(p)   → what is in it: elements, or lsEmpty's words when there is nothing. Called now and on every p.draw()
//   p.draw()   draws it again: the scroll place and the focus stay      p.set({title, sub, tools, top})   its header again
//   panelOf(kind)   the open panel if it is that one, else null: a feature draws it again when something changed
//   pnItem({...})   a message, a person, a task in it: {pic | icon, who, where, when, late, text, note, badges, unread, off,
//                   run, acts: [{icon | words, label, run, danger}], menu, tick, set(on), fixed, body}. run: a click on all of
//                   it. words: a button with its label. fixed: why the tick can't be changed. late: the time in red
//   pnHead(text, note)   a heading between items (a day, a server)
const kidsOf = (...x) => x.flat(3).filter((n) => n != null && n !== false && n !== "");
export function closePanel() {
  const p = $("mfPanel");
  if (!p) return;
  const had = p.contains(document.activeElement);
  motion.out(p);
  if (had && p._btn && p._btn.isConnected) spotOf(p._btn).focus({ preventScroll: true });
}
export const panelOf = (kind) => { const p = $("mfPanel"); return p && p.isConnected && p.dataset.kind === kind ? p : null; };
export function sidePanel(kind, o) {
  const was = panelOf(kind);
  closePanel();
  if (was) return null;
  const head = mkEl("header", { class: "pn-head" }), top = mkEl("div", { class: "pn-top" }), body = mkEl("div", { class: "pn-body" });
  const p = mkEl("section", { class: "mf-panel", id: "mfPanel", "data-kind": kind, "aria-label": o.title }, head, top, body);
  p._btn = o.btn; p.body = body;
  p.set = (x) => {
    Object.assign(o, x);
    if (x.title) p.setAttribute("aria-label", x.title);
    if (["title", "sub", "icon", "tools"].some((k) => k in x)) {
      const tools = kidsOf(o.tools).map((t) => (t.nodeType ? t : mkEl("button", { type: "button", class: "icon-btn pn-tool", ico: t.icon, id: t.id, title: t.label, "aria-label": t.label, disabled: !!t.off, onclick: (e) => t.run(e, p) })));
      const spot = focusSpot(head);
      head.replaceChildren(...kidsOf(o.icon && mkEl("span", { class: "dlg-ico pn-ico" }, icon(o.icon)),
        mkEl("div", { class: "pn-t" }, mkEl("h3", {}, o.title), o.sub && mkEl("p", {}, o.sub)), tools,
        mkEl("button", { type: "button", class: "icon-btn pn-tool", ico: "x", title: "Close (Esc)", "aria-label": "Close", onclick: closePanel })));
      emojify(head);
      if (spot) focusBack(head, spot);
    }
    if ("top" in x) { const spot = focusSpot(top); top.replaceChildren(...kidsOf(o.top)); top.hidden = !top.childNodes.length; emojify(top); if (spot) focusBack(top, spot); }
    return p;
  };
  p.draw = () => {
    const spot = focusSpot(body), at = body.scrollTop, x = o.draw(p);
    const list = kidsOf(x && !x.nodeType && !Array.isArray(x) && x.title ? lsEmpty(x) : x);
    body.replaceChildren(...list);
    emojify(body);
    body.scrollTop = at;
    if (spot) focusBack(body, spot);
    return p;
  };
  p.set({ title: o.title, top: o.top });
  $("log").parentElement.append(p);
  if (o.draw) p.draw();
  return p;
}
export const pnHead = (text, note) => mkEl("div", { class: "pn-h" }, mkEl("span", {}, text), note && mkEl("span", { class: "pn-note" }, note));
export function pnItem(o) {
  const acts = kidsOf(o.acts).map((a) => a.words ? fmBtn({ small: true, ...a }) : mkEl("button", { type: "button", class: "icon-btn pn-act" + (a.danger ? " danger" : ""), ico: a.icon, title: a.label, "aria-label": a.label, onclick: (e) => { e.stopPropagation(); a.run(e); } }));
  if (o.menu) acts.push(mkEl("button", { type: "button", class: "icon-btn pn-act", ico: "more", title: "More", "aria-label": "More", "aria-haspopup": "menu", onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, o.menu, { owner: it, align: "end" }); } }));
  const tick = o.tick !== undefined && mkEl("input", { type: "checkbox", class: "ls-tick", "aria-label": o.text || o.who });
  if (tick) { tick.checked = !!o.tick; tick.disabled = !!o.fixed; tick.title = o.fixed || (o.tick ? "Not done after all" : "Done"); tick.onchange = () => o.set(tick.checked, tick); }
  const said = o.text !== undefined && o.text !== "" && mkEl(o.run ? "button" : "div", { type: o.run ? "button" : null, class: "pn-text" + (o.run ? " pn-go" : ""), onclick: o.run }, o.text);
  const it = mkEl("div", { class: ["pn-item", o.run && "can", o.unread && "unread", o.off && "off", o.cls].filter(Boolean).join(" "), "data-id": o.id },
    tick, (o.pic || o.icon) && mkEl("span", { class: "pn-pic" + (o.pic ? "" : " sym") }, o.pic || icon(o.icon)),
    mkEl("div", { class: "pn-main" },
      (o.who || o.where || o.when) && mkEl("div", { class: "pn-line" }, o.who && mkEl("b", {}, o.who), o.where && mkEl("span", { class: "pn-where" }, o.where), o.when && mkEl("span", { class: "pn-when" + (o.late ? " late" : "") }, o.when)),
      said, o.note && mkEl("div", { class: "pn-sub" }, o.note), kidsOf(o.badges).length > 0 && mkEl("div", { class: "pn-badges" }, kidsOf(o.badges).map((b) => (b.nodeType ? b : typeof b === "string" ? fmPill(b) : fmPill(b.text, b.tone)))), o.body),
    acts.length > 0 && mkEl("span", { class: "pn-acts" + (kidsOf(o.acts).some((a) => a.words) ? " words" : "") }, acts));
  if (o.menu) it.oncontextmenu = (e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, o.menu, { owner: it }); };
  return it;
}

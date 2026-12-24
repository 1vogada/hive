import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "./el.js";
import { backCloses, byKeys, goBack, spotOf } from "./float.js";
import { openMenu } from "./menu.js";
import { fmBtn, fmPill, focusBack, focusSpot } from "./form.js";
import { lsEmpty } from "./list.js";
import { motion } from "../ui/motion.js";

// ---------- side panels ----------
// A list over the top right of the chat, which stays in view: pinned and saved messages, the inbox, search, tasks, the
// calendar, channel info... One at a time. Its button closes it again, and so do ✕ and Esc. On a phone it covers the chat, so
// it goes when a message in it is opened (chat/message-links.js).
// It is the same on Home, in Notes to self and without any server. Opened with a key, the focus goes to its first item.
//   sidePanel(kind, o)   opens it and gives it back; null when it was open: then it is closed now
//     title, sub, icon, btn (the button it belongs to: that says it is open), tools: [{icon, label, run, id}] beside ✕
//     top    what stays put over the list: a search box, tabs (kit/list.js)
//     draw(p)   → what is in it: elements, or lsEmpty's words when there is nothing. Called now and on every p.draw()
//   p.draw()   draws it again: the scroll place and the focus stay      p.set({title, sub, tools, top})   its header again
//   panelOf(kind)   the open panel if it is that one, else null: a feature draws it again when something changed
//   pnItem({...})   a message, a person, a task in it: {pic | icon, who, where, when, late, text, note, badges, unread, off,
//                   run, acts: [{icon | words, label, run, danger}], menu, tick, set(on), fixed, body}. run: a click on all of
//                   it. words: a button with its label. fixed: why the tick can't be changed. late: the time in red
//                   (a small button's name is its label and the item: "Remove: Alice: see you at eight")
//   pnHead(text, note)   a heading between items (a day, a server)
const kidsOf = (...x) => x.flat(3).filter((n) => n != null && n !== false && n !== "");
const saidIn = (x) => (x == null || x === false ? "" : Array.isArray(x) ? x.map(saidIn).join("") : x.nodeType ? x.textContent : String(x));
const PANEL_PHONE = matchMedia("(max-width: 680px)");
const visible = (x) => !!x && x.isConnected && x.offsetParent !== null;
export function closePanel() {
  const p = $("mfPanel");
  if (!p) return;
  // back to its button, or when that is in a menu or gone, to what had the focus before (not into a text box on a touch screen: the keyboard would jump up)
  const had = p.contains(document.activeElement), to = [spotOf(p._btn), p._from].find((x) => visible(x) && !x.disabled && !(isTouch && x.matches("textarea, input")));
  p._off();
  if (p._btn) p._btn.setAttribute("aria-expanded", "false");
  motion.out(p);
  if (had && to) goBack(() => to.focus({ preventScroll: true }));
}
// where it hangs: over the messages, or over what is there instead of them (Home, the welcome page, Notes to self). When that is
// low (a call over it, a low window) over all that is under the channel's name. A phone: all of the chat
function placePanel(p) {
  const main = $("main"), area = [...main.children].find((x) => x.matches(".log-wrap, .home-page") && visible(x));
  if (PANEL_PHONE.matches || !area) { p.style.top = p.style.maxHeight = ""; return; }
  const m = main.getBoundingClientRect(), a = area.getBoundingClientRect(), low = a.height < 380, head = low && main.querySelector(":scope > .chan-head");
  const top = head ? head.getBoundingClientRect().bottom : a.top, end = low ? m.bottom : a.bottom;
  p.style.top = Math.round(top - m.top + 8) + "px"; p.style.maxHeight = Math.max(120, Math.round(end - top - 16)) + "px";
}
export const panelOf = (kind) => { const p = $("mfPanel"); return p && p.isConnected && p.dataset.kind === kind ? p : null; };
export function sidePanel(kind, o) {
  const was = panelOf(kind);
  closePanel();
  if (was) return null;
  const head = mkEl("header", { class: "pn-head" }), top = mkEl("div", { class: "pn-top" }), body = mkEl("div", { class: "pn-body" });
  const p = mkEl("section", { class: "mf-panel", id: "mfPanel", "data-kind": kind, "aria-label": o.title, tabindex: "-1" }, head, top, body), from = document.activeElement;
  p._btn = o.btn; p._from = from && from !== document.body ? from : null; p.body = body;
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
    const spot = focusSpot(body), at = body.scrollTop, all = p.scrollTop, x = o.draw(p); // (in a low window the whole panel scrolls)
    const list = kidsOf(x && !x.nodeType && !Array.isArray(x) && x.title ? lsEmpty(x) : x);
    body.replaceChildren(...list);
    emojify(body);
    body.scrollTop = at; p.scrollTop = all;
    if (spot) focusBack(body, spot); else land();
    return p;
  };
  // opened with a key: on to its first item, as soon as there is one (some have to be loaded first)
  let landing = byKeys();
  function land() {
    if (!landing || !p.isConnected) return;
    if (![p, p._from, document.body].includes(document.activeElement)) { landing = false; return; } // (its search box, or they went on by themselves)
    const first = [...top.querySelectorAll("input"), ...body.querySelectorAll("button, a[href], input, [tabindex='0']")].find((x) => visible(x) && !x.disabled);
    if (first) landing = false;
    (first || p).focus({ preventScroll: true });
  }
  p.set({ title: o.title, top: o.top });
  $("main").append(p);
  if (p._btn) p._btn.setAttribute("aria-expanded", "true");
  const place = () => placePanel(p), see = window.ResizeObserver && new ResizeObserver(place);
  if (see) for (const x of [$("main"), ...$("main").querySelectorAll(":scope > .log-wrap, :scope > .home-page")]) see.observe(x);
  const back = backCloses(closePanel);
  p._off = () => { if (see) see.disconnect(); back(); };
  place();
  if (o.draw) p.draw();
  return p;
}
export const pnHead = (text, note) => mkEl("div", { class: "pn-h" }, mkEl("span", {}, text), note && mkEl("span", { class: "pn-note" }, note));
export function pnItem(o) {
  const what = [saidIn(o.who), saidIn(o.text)].filter(Boolean).join(": "), named = (label) => (what ? `${label}: ${what.length > 80 ? what.slice(0, 79) + "…" : what}` : label);
  // (the second click of a double click would be on the item that moved up into its place)
  const acts = kidsOf(o.acts).map((a) => a.words ? fmBtn({ small: true, aria: named(a.label), ...a }) : mkEl("button", { type: "button", class: "icon-btn pn-act" + (a.danger ? " danger" : ""), ico: a.icon, title: a.label, "aria-label": named(a.label), onclick: (e) => { e.stopPropagation(); if (e.detail < 2) a.run(e); } }));
  if (o.menu) acts.push(mkEl("button", { type: "button", class: "icon-btn pn-act", ico: "more", title: "More", "aria-label": named("More"), "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, o.menu, { owner: it, align: "end" }); } }));
  const tick = o.tick !== undefined && mkEl("input", { type: "checkbox", class: "ls-tick", "aria-label": saidIn(o.text) || saidIn(o.who) });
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

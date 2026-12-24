import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { saveHolds, unsaved } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { apart, mkEl } from "../kit/el.js";
import { goBack } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { fmBtns, fmLive, focusBack, focusSpot } from "../kit/form.js";
import { phoneLayout } from "../render/panes.js";
import { setSearchBox } from "./search.js";
import { motion } from "../ui/motion.js";

// ---------- the settings frame ----------
// The one full-screen frame of User, Server and Channel settings: a nav with a search box and grouped pages on the left,
// the open page on the right, Esc or ✕ closes. On a phone (≤ 680 px) the nav is the first screen and a page opens over
// it with a back button; the phone's own back does the same.
//
// drawFrame(dlg, o) draws both. The nav is only built again when what it shows changed (its tabs, badges, title), so a
// redraw of the page keeps the nav's scroll place, the search text and the keyboard focus. The page is always drawn new;
// when it is the same page again (keepScroll) it stays scrolled where it was and the focus goes back to the same control.
//   key:      whose settings these are (a server's id...): another one's nav is never kept
//   title:    the nav's title; label: what the nav is called for a screen reader
//   card:     {key, pic: () => element, title, sub, run, tip}: who or what they are about, on top (key: drawn again when it changes)
//   tabs:     [{id, label, icon, grp, lead, badge, tools, sub}] in order; a new grp starts a group; badge: a count next to
//             the label; lead: the line under the page's title; tools: () => buttons beside it (kit/form.js fmBtn). While the
//             page's list is empty they stand in the middle of it, if its words say tools: true (kit/list.js lsEmpty)
//             sub(id) → {label, lead, icon, pic, tools, wide} for a page inside the page (one menu, one role...): it gets a way
//             back, to where you were (the focus goes to the element with data-sub="id"). pic: () => an element in place of the
//             icon (a person, a role's colour); wide: it may use more of a big screen (an editor with its preview beside it)
//   sub, up():  which of those is open ("": none), and out of it again
//   on:       the open tab's id; inSection: phones: the page is open (else the nav)
//   render:   (content) => draws the page
//   go(id), back(), close(): a tab picked, the back button, ✕ (each asks once more while the page has unsaved changes)
//   search:   {q, entries, onQuery}: see setSearchBox
//   foot:     {key, make: () => [elements]} under the tabs, rebuilt when key changes
//   nav:      true: build the nav again whatever it showed
//   emoji:    draw emoji in the page and the nav in my emoji style (names people typed)
//
// settingsDialog(id, label, onNew) gives the window itself, made once: call it right before showModal(). When it closes, the
// focus goes back to what opened it, also when the list that stands in was drawn again meanwhile.
export function settingsDialog(id, label, onNew) {
  let dlg = $(id);
  if (!dlg) {
    dlg = mkEl("dialog", { id, class: "srv-dlg us-dlg", "aria-label": label });
    if (onNew) onNew(dlg);
    dlg.addEventListener("cancel", (e) => { // Esc, and a phone's back button or gesture: that goes a page back, as the ← on the page does
      const page = e.target === dlg && isTouch && phoneLayout() && dlg.querySelector(".us-wrap.in-section .us-back");
      if (page && e.cancelable) { e.preventDefault(); page.click(); } else if (e.target === dlg && saveHolds(dlg)) e.preventDefault();
    });
    const late = () => setTimeout(() => { if (dlg._news) frameNews(dlg, dlg._news, true); }, 0);
    dlg.addEventListener("focusout", late); dlg.addEventListener("saveclean", late);
    dlg.addEventListener("close", () => { if (dlg._spot && !dlg.open && document.activeElement === document.body) goBack(() => focusBack(document.body, dlg._spot)); });
    document.body.append(dlg);
  }
  if (!dlg.open) dlg._spot = focusSpot(document.body);
  return dlg;
}
const FRAMES = new WeakMap(); // dialog -> {sig, wrap, body, on, key} as drawn
function frameClose(close) {
  return mkEl("button", { type: "button", class: "icon-btn us-close", title: "Close (Esc)", "aria-label": "Close settings", onclick: close },
    mkEl("span", { class: "us-x", ico: "x" }), mkEl("span", { class: "us-esc", text: "ESC" }));
}
const frameCard = (c) => mkEl(c.run ? "button" : "div", { type: c.run ? "button" : null, class: "us-who", title: c.tip, onclick: c.run },
  mkEl("span", { class: "us-who-pic" }, c.pic()), mkEl("span", { class: "us-who-t" }, mkEl("b", {}, c.title), c.sub && mkEl("span", {}, c.sub)), c.run && mkEl("span", { class: "fm-go", "aria-hidden": "true" }));
function frameNav(o) {
  const tabsBox = mkEl("div", { class: "us-tabs" });
  // while the search box has text, its matches replace the tabs
  const search = setSearchBox({ ...o.search, onQuery: (q) => { o.search.onQuery(q); tabsBox.hidden = !!q.trim(); } });
  let grp = null, box = null;
  for (const t of o.tabs) {
    if (!box || (t.grp || "") !== grp) { grp = t.grp || ""; box = mkEl("div", { class: "us-grp", role: "group", "aria-label": grp || null }); tabsBox.append(...(grp ? [mkEl("div", { class: "us-nav-title", text: grp })] : []), box); }
    box.append(mkEl("button", { type: "button", class: "us-tab", "data-tab": t.id, onclick: () => o.go(t.id) }, t.icon && icon(t.icon), mkEl("span", { class: "us-tab-l", text: t.label }),
      t.badge > 0 && mkEl("span", { class: "ba-badge", text: t.badge > 9 ? "9+" : String(t.badge), title: t.badge + " waiting for you" })));
  }
  if (o.foot) tabsBox.append(mkEl("div", { class: "us-nav-sep", role: "separator" }), ...o.foot.make());
  search.draw();
  const nav = mkEl("nav", { class: "us-nav", "aria-label": o.label },
    mkEl("div", { class: "us-nav-in" }, mkEl("div", { class: "us-nav-head" }, mkEl("h2", { text: o.title }), frameClose(o.close)), o.card && frameCard(o.card), search.el, tabsBox));
  // the list is one stop of Tab; ↑ ↓ Home End move between the entries (not inside the search box, which has its own)
  nav.addEventListener("focusin", (e) => { if (e.target.matches(".us-tab")) navStop(nav, e.target); });
  nav.onkeydown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest(".set-search")) return;
    const list = [...nav.querySelectorAll(".us-tab")], i = list.indexOf(document.activeElement);
    if (i < 0 && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const j = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
    list[j].focus();
  };
  return nav;
}
const navStop = (nav, b) => { for (const x of nav.querySelectorAll(".us-tab")) x.tabIndex = x === b ? 0 : -1; };
export function drawFrame(dlg, o) {
  dlg._news = null; // (what is drawn now is as new as it gets)
  const tab = o.tabs.find((t) => t.id === o.on);
  const sig = JSON.stringify([o.key, o.title, o.foot && o.foot.key, o.card && o.card.key, o.tabs.map((t) => [t.id, t.label, t.grp, t.badge])]);
  let f = FRAMES.get(dlg);
  const same = !!f && f.wrap.isConnected && f.key === o.key;
  if (!same || f.sig !== sig || o.nav) {
    const nav = frameNav(o), body = same ? f.body : mkEl("section", { class: "us-body", "aria-labelledby": dlg.id + "Title" });
    nav.addEventListener("click", (e) => { if (e.target.closest("button") && !e.target.closest(".ls-find") && saveHolds(dlg)) { e.preventDefault(); e.stopPropagation(); } }, true);
    if (o.emoji) emojify(nav);
    if (same) { // the page stays, and so do the nav's scroll place and focus
      const spot = focusSpot(f.nav), y = f.nav.scrollTop;
      f.nav.replaceWith(nav); nav.scrollTop = y;
      if (spot) focusBack(nav, spot);
      Object.assign(f, { sig, nav });
    } else {
      f = { sig, wrap: mkEl("div", { class: "us-wrap" }, nav, body), nav, body, on: "", key: f && f.key };
      FRAMES.set(dlg, f);
      dlg.replaceChildren(f.wrap);
    }
  }
  for (const b of f.nav.querySelectorAll(".us-tab[data-tab]")) {
    const on = b.dataset.tab === tab.id;
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    if (on && !f.nav.querySelector(".us-tab:focus")) navStop(f.nav, b);
  }
  f.wrap.classList.toggle("in-section", o.inSection);
  // the page, or one inside it
  const inner = (o.sub && tab.sub && tab.sub(o.sub)) || null, show = { ...tab, tools: null, ...(inner || { tools: tab.tools }) }, face = show.pic ? show.pic() : show.icon && icon(show.icon), at = tab.id + (inner ? "/" + o.sub : "");
  const old = f.body.querySelector(".us-scroll"), again = !!old && o.keepScroll && f.on === at && f.key === o.key;
  const from = f.on, out = !inner && !!from && from.startsWith(tab.id + "/"), led = !!old && old.contains(document.activeElement); // (led: a button on the page opened this one)
  if (inner && old && from === tab.id) f.outTop = old.scrollTop; // (back out of the page inside it: where you were)
  const top = again ? old.scrollTop : out ? f.outTop || 0 : 0, spot = again ? focusSpot(old) : null;
  f.on = at; f.key = o.key;
  const back = mkEl("button", { type: "button", class: "icon-btn us-back" + (inner ? " on" : ""), title: "Back", "aria-label": inner ? "Back to " + tab.label : "Back to all settings", ico: "back", onclick: () => {
    if (saveHolds(dlg)) return null;
    if (inner) return o.up();
    o.back();
    const b = f.nav.querySelector(f.nav.querySelector(".us-tabs").hidden ? ".set-q" : ".us-tab.on"); if (b) b.focus();
    return null;
  } });
  const content = mkEl("div", { class: "us-content" + (o.cls ? " " + o.cls : "") });
  o.render(content);
  // the page's buttons: beside its title, or in the middle of its list while that is empty (kit/list.js lsEmpty)
  const none = show.tools && content.querySelector(".ls-empty[data-tools]"), tools = show.tools ? [show.tools()].flat(3).filter(Boolean) : [];
  if (none && tools.length) none.append(fmBtns(...tools));
  const scroller = mkEl("div", { class: "us-scroll" },
    mkEl("div", { class: "us-col" + (show.wide ? " wide" : "") }, mkEl("header", { class: "us-head" }, back, face && mkEl("span", { class: show.pic ? "us-head-i us-head-p" : "dlg-ico us-head-i" }, face),
      mkEl("div", { class: "us-head-t" }, mkEl("h2", { id: dlg.id + "Title", tabindex: "-1", text: show.label }), show.lead && mkEl("p", { class: "us-lead" }, apart(show.lead))), !none && tools.length > 0 && mkEl("div", { class: "us-head-b" }, tools)),
      show.lead && mkEl("p", { class: "us-lead us-lead-in" }, apart(show.lead)), content), // (a phone's bar has room for the name alone: the line comes under it, in the page)
    mkEl("div", { class: "us-tools" }, frameClose(() => { if (!saveHolds(dlg)) o.close(); })));
  if (o.emoji) emojify(content);
  f.body.replaceChildren(scroller);
  if (top) scroller.scrollTop = top; // (even writing 0 makes the browser lay the page out right here)
  if (spot) focusBack(scroller, spot);
  // into a page inside the page or out of it: it comes from that side, and the focus goes along
  else if (!again && from && from !== at && from.split("/")[0] === tab.id) {
    motion.in(content, inner ? "from-right" : "from-left");
    const b = inner ? back : scroller.querySelector(`[data-sub="${CSS.escape(from.slice(tab.id.length + 1))}"]`) || scroller.querySelector(".us-head-b button, .us-content button"); // (in the page or among the buttons beside its title; gone: the first button there is)
    if (b) b.focus({ preventScroll: true });
  } else if (led && !again) scroller.querySelector(".us-head h2").focus({ preventScroll: true }); // (that button is gone: the focus goes to what this page is called)
  if (same && from.split("/")[0] !== tab.id) requestAnimationFrame(() => navSight(f.nav));
}
// the open page's name in the list, with room around it, so it shows that more goes on over and under it. (Not when it was just
// clicked: the list doesn't move away under the pointer)
function navSight(nav) {
  const b = nav.querySelector(".us-tab.on"), n = nav.getBoundingClientRect(), r = b && !b.matches(":hover") && b.getBoundingClientRect();
  if (!r || !r.height) return;
  const up = r.top - n.top - 56, down = r.bottom - n.bottom + 56;
  if (down > 0) nav.scrollTop += down; else if (up < 0) nav.scrollTop += up;
}
// where the focus goes when the frame opens: a phone's back button, the search box while it has text, else the open tab
export function frameFocus(dlg) {
  const f = FRAMES.get(dlg);
  if (!f) return;
  const el = phoneLayout() && f.wrap.classList.contains("in-section") ? f.body.querySelector(".us-back") : f.nav.querySelector(f.nav.querySelector(".us-tabs").hidden ? ".set-q" : ".us-tab.on");
  if (el) el.focus();
  navSight(f.nav);
}
// phones: into the page or back to the nav, nothing drawn again
export function frameSection(dlg, inSection) { const f = FRAMES.get(dlg); if (f) f.wrap.classList.toggle("in-section", inSection); }
// something changed elsewhere: draw() draws the page again. Not under someone's fingers (a text box with the focus, a list to
// pick from that is open, something being pressed: a button that is gone when the mouse lets go was never clicked) and not over
// what they haven't saved: then it waits until they are done, and only the parts that frameLive made are drawn again (late:
// the same news, asked again)
export function frameNews(dlg, draw, late = false) {
  if (!dlg || !dlg.open) return;
  const press = dlg.matches(":active"), busy = menuEl || press;
  if (!busy && !typingIn(dlg) && !unsaved(dlg)) { draw(); return; }
  dlg._news = draw;
  if (!late && !press) for (const el of dlg.querySelectorAll("[data-live]")) el.dispatchEvent(new Event("news"));
  clearTimeout(dlg._newsT);
  if (busy) dlg._newsT = setTimeout(() => { if (dlg._news) frameNews(dlg, dlg._news, late || !press); }, 300); // (a menu that closes tells nobody)
}
// a part of a page for what works at once (a switch that is on or off for everyone): it always shows how that is by now, also
// while something else on the page isn't saved. Like fmLive; nothing that is saved with the page goes in it
export const frameLive = (make) => fmLive((again) => { const el = make(again); el.dataset.live = ""; el.addEventListener("news", again); return el; });
function typingIn(dlg) {
  const a = document.activeElement;
  return !!a && dlg.contains(a) && !a.closest(".us-nav") && a.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, select");
}

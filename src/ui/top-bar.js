import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "./emoji-packs.js";
import { iconMode } from "./icons.js";
import { mkEl } from "../kit/el.js";
import { closeMenu, menuEl, openMenu, redrawMenu } from "../kit/menu.js";
import { menuAdd, menuHidden, menuHide, menuKind, menuQuick, menuSections, menuSetQuick } from "../kit/menu-parts.js";
import { lsKeys } from "../kit/list.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { boxFor } from "../chat/incoming.js";
import { pinsMenu, searchFlow } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { memberColumn, phoneLayout, toggleMemberList } from "../render/panes.js";
import { inviteWays } from "../menus/server.js";
import { dmMenu } from "../menus/dm.js";
import { threadUnreadIn } from "../threads/rules.js";
import { threadsMenu } from "../threads/panel.js";
import { openUserSettings } from "../settings/page.js";
import { openSaved } from "../chat/saved.js";
import { openInbox } from "../chat/inbox.js";
import { callHere, callOffered } from "../calls/view.js";
import { plHasPlace, plToolbarMenu } from "../plugins/surfaces.js";
import { openTasks } from "../features/tasks.js";
import { openCalendar } from "../features/events.js";
import { splitMenu } from "../features/split.js";


// ---------- the top of a channel ----------
// The row of buttons beside a channel's name. One list says what can stand there; a feature can add its own from its own
// module, the way it adds an entry to a menu (kit/menu-parts.js):
//
//   menuAdd("top", "main", { id: "notes", btn: "notesBtn", name: "Notes", icon: "file-text", at: 75, when: ({ c }) => !!c, run: () => openNotes() });
//
//   id, name, icon, at   as in a menu      btn   the id of its button in the page. That is always there: code may click it any time
//   when(x)   does it belong there now? x: {s: the server or conversation that is open, c: its channel, one: it is between two
//             people, phone: the phone's layout, pic: this is only a picture of it, in the settings}
//   run(b)    a click                      pop   "menu" | "dialog": what the click opens (for a screen reader)
//   label(x)  its name there, when that says more           about   what else its tooltip says      word   words beside its icon
//   count(x)  its number, or topBarNum(id, n) from the feature that counts it; says(n): that in words. mark: how it shows on
//             the button: "count" (a red number), "dot", "num" (beside the icon); without one only in its tooltip and the ⋯ menu
//   on(x)     what it opens is there now: its icon is in the accent colour      press(x)   {pressed} | {expanded}: it switches something
//   row(x)    what is different about it as an entry of the ⋯ menu              ways(x)    quicker ways to it: its right-click menu
//   same(x)   the entry of a conversation's own menu that does the same: it isn't in there twice
//
// What there is no room for goes into the ⋯ menu at the end, one button after the other, until the name has the room it
// needs (barFit). The order, what is only in that menu and what stays the longest are up to the person: Settings → Menus →
// Top of a channel, or a right-click on the bar. In a conversation the ⋯ is the conversation's own menu too (menus/dm.js).
// The light that shows a plugin using something of yours (plugins/permissions.js) stands in front of the buttons, always.
const TOP_TUNE = { label: "Customise these buttons", icon: "sliders", run: () => openUserSettings("menus", "", "top") };
menuKind("top", { at: 95, name: "Top of a channel", title: "Top of a channel", icon: "sliders", where: "The buttons beside its name. What has no room is in the ⋯ menu",
  quick: ["search", "members", "call", "inbox", "threads"], titles: { main: "From left to right" }, changed: () => topBarDraw(),
  edit: {
    last: true, look: () => topBarLooks(), reset: "Reset", words: "top bar header toolbar icons row overflow more dots buttons",
    main: "Drag them into your order. The eye takes one off the bar: it is only in the ⋯ menu then.",
    quick: { title: "Stay the longest", desc: "When there is little room, the buttons go into the ⋯ menu one by one, from the right. These go last, the top one last of all.",
      name: "Stays the longest", put: "Let it stay the longest", out: "Treat it like the others", drop: "Treat it like the others", full: "5 of them is the most", add: "Let one more stay the longest", find: "", none: { title: "No button stays longer", text: "They go one by one, from the right." } },
    hide: { name: "Only in the ⋯ menu", put: "Put it back on the bar", out: "Only in the ⋯ menu", mark: "In the ⋯ menu" },
    foot: "A button is only there where it can do something: Call in a conversation, Threads in a channel. The light that shows a plugin using something of yours always stays.",
  } });
menuAdd("top", "main", [
  { id: "threads", btn: "threadsBtn", name: "Threads", icon: "thread", at: 10, pop: "menu", label: ({ s }) => `Threads in this ${s.dm ? "group" : "channel"}`, when: ({ c, one }) => !!c && !one,
    mark: "dot", count: ({ s, c }) => threadUnreadIn(s, c.id), says: () => "new messages", run: () => threadsMenu() },
  { id: "call", btn: "callBtn", name: "Call", icon: "phone", at: 20, when: ({ s, c, pic }) => (pic ? !!s.dm : callOffered(s, c)), run: () => callHere(), same: () => "call" },
  { id: "video", btn: "videoBtn", name: "Video call", icon: "camera", at: 21, when: ({ s, c, pic }) => (pic ? !!s.dm : callOffered(s, c)), run: () => callHere({ cam: true }), same: () => "video" },
  { id: "search", btn: "searchBtn", name: "Search", icon: "search", at: 30, label: ({ s }) => `Search this ${s.dm ? "conversation" : "server"}`, when: ({ c }) => !!c, run: () => searchFlow(), same: () => "search" },
  { id: "pins", btn: "pinsBtn", name: "Pinned messages", icon: "pin", at: 40, when: ({ c }) => !!c, count: ({ s, c }) => boxFor(s, c.id).pins.size, says: (n) => String(n), run: () => pinsMenu(), same: () => "pins" },
  { id: "saved", btn: "savedBtn", name: "Saved messages", icon: "bookmark", at: 50, when: () => true, run: () => openSaved() },
  { id: "tasks", btn: "tasksBtn", name: "My tasks", icon: "checklist", at: 60, when: () => true, mark: "count", num: "tasksBadge", says: (n) => `${n} due today or late`, run: () => openTasks() },
  { id: "calendar", btn: "calBtn", name: "Calendar", icon: "calendar", at: 70, about: "events, your tasks, birthdays", when: () => true, run: () => openCalendar() },
  { id: "inbox", btn: "inboxBtn", name: "Inbox", icon: "inbox", at: 80, about: "mentions and replies", when: () => true, mark: "count", num: "inboxBadge", says: (n) => `${n} new mention${n > 1 ? "s" : ""} or repl${n > 1 ? "ies" : "y"}`, run: () => openInbox() },
  { id: "invite", btn: "invite", name: "Invite people", icon: "link", at: 90, pop: "dialog", word: "Invite", about: "right-click for a link or a QR code", when: ({ s }) => !!s && !s.dm, run: () => { const s = cur(); if (s) openInviteDialog(s); }, ways: ({ s }) => inviteWays(s) },
  { id: "split", btn: "splitBtn", name: "Two chats side by side", icon: "split", at: 100, pop: "menu", when: ({ phone }) => !phone, on: () => $("app").classList.contains("split-open"), run: () => splitMenu() },
  { id: "members", btn: "toggleMembers", name: "Members", icon: "users", at: 110, when: ({ s, one }) => !!s && !one, mark: "num", num: "onlineCount", says: (n) => `${n} online`, run: () => toggleMemberList(),
    press: () => { const on = $("app").classList.contains(memberColumn() ? "no-members" : "show-members"); return memberColumn() ? { pressed: !on } : { expanded: on }; },
    row: () => (memberColumn() ? { label: "Member list", check: !$("app").classList.contains("no-members") } : {}), same: () => (memberColumn() ? "" : "people") },
  { id: "plugins", btn: "plToolbarBtn", name: "Plugins", icon: "puzzle", at: 120, pop: "menu", when: () => plHasPlace(), run: (b) => plToolbarMenu(b) },
]);

// ---- a bar: its buttons, and what they show
let topBar = null, topOn = false; // the one over the chat (the settings page has pictures of it), and whether a first chat was opened
const topNums = {}; // id → the number its feature gave it last
const barOf = new WeakMap(); // an element of a bar → that bar
const isBig = matchMedia("(max-width: 680px), (hover: none)"); // buttons for a finger
const attr = (el, k, v) => { if (v == null) el.removeAttribute(k); else if (el.getAttribute(k) !== String(v)) el.setAttribute(k, v); };
const here = () => { const s = cur(), c = curChannel(); return { s, c, one: !!(s && s.dm && s.dm.kind === "dm"), phone: phoneLayout() }; };

function topBtn(p, bar) {
  const b = mkEl("button", { type: "button", class: "icon-btn tb-b", id: bar.pic ? null : p.btn, "data-id": p.id, ico: p.icon, hidden: true, "aria-haspopup": p.pop, "aria-expanded": p.pop === "menu" ? "false" : null, onclick: bar.pic ? null : () => p.run(b) },
    p.word && mkEl("span", { class: "tb-w", text: p.word }));
  if (p.mark === "num" || p.mark === "count") b.append(mkEl("span", { class: p.mark === "num" ? "tb-n" : "mf-badge", id: bar.pic ? null : p.num, hidden: true }));
  b._at = () => (b.classList.contains("tb-in") ? bar.more : null); // (what opens from it opens at the ⋯: kit/float.js spotOf)
  return b;
}
// head: an element with .tb-title and .tb-acts in it (index.html). pic: {s, c, one} for a picture of one
function barMake(head, { pic = null, phone = false } = {}) {
  const name = head.querySelector(".tb-name"), acts = head.querySelector(".tb-acts");
  const bar = { head, acts, title: head.querySelector(".tb-title"), name, h1: name.querySelector("h1, .tb-h1"), topic: head.querySelector(".topic"), pic, phone, all: [], ids: "", out: [], sizes: new Map(), names: new Map(), key: "", w: 0, raf: 0, was: null, odd: "" };
  bar.more = mkEl("button", { type: "button", class: "icon-btn tb-b tb-more", id: pic ? null : "dmMenuBtn", ico: "more", hidden: true, "aria-haspopup": "menu", "aria-expanded": "false", onclick: pic ? null : topMore }, mkEl("span", { class: "mf-badge", hidden: true }));
  acts.append(bar.more);
  for (const el of [head, acts, bar.h1]) { barOf.set(el, bar); barSizes.observe(el); }
  return bar;
}
function barDraw(bar) {
  const list = menuSections("top").flatMap((g) => g.parts), ids = list.map((p) => p.id).join(), x = bar.pic ? { ...bar.pic, phone: bar.phone, pic: true } : here();
  if (ids !== bar.ids) { // another order (or the first time)
    const a = document.activeElement;
    bar.ids = ids;
    bar.all = list.map((p) => bar.all.find((e) => e.p === p) || { p, b: topBtn(p, bar), n: 0 });
    bar.more.before(...bar.all.map((e) => e.b));
    emojify(bar.acts);
    if (bar.acts.contains(a)) a.focus({ preventScroll: true });
  }
  bar.phone = x.phone; bar.big = x.phone || (!bar.pic && isBig.matches); bar.own = !!(x.s && x.s.dm);
  bar.head.classList.toggle("tb-phone", bar.phone); bar.head.classList.toggle("tb-big", bar.big);
  for (const e of bar.all) {
    const { p, b } = e;
    let there = false;
    try { there = !!p.when(x); e.n = (there && (bar.pic ? p.id === "members" && 5 : p.count ? p.count(x) : topNums[p.id])) || 0; } catch (err) { there = false; console.error(`top bar ${p.id}:`, err); }
    if (b.hidden === there) b.hidden = !there;
    if (!there) continue;
    const label = p.label ? p.label(x) : p.name, says = e.n && p.says ? p.says(e.n) : "";
    attr(b, "aria-label", says ? `${label}: ${says}` : label);
    attr(b, "title", says || p.about ? `${label}: ${says || p.about}` : label);
    if (p.mark === "num" || p.mark === "count") barNum(b.lastChild, e.n, p.mark === "num");
    b.classList.toggle("has-new", p.mark === "dot" && e.n > 0);
    b.classList.toggle("on", !bar.pic && !!p.on && !!p.on(x));
    const st = !bar.pic && p.press ? p.press(x) : null;
    if (st) { attr(b, "aria-pressed", st.pressed); attr(b, "aria-expanded", st.expanded); }
  }
  barMore(bar);
}
function barNum(el, n, always) {
  const t = n > 99 && !always ? "99+" : String(n);
  if (el.textContent !== t) el.textContent = t;
  if (el.hidden !== (!n && !always)) el.hidden = !n && !always;
}
// the ⋯ shows what the buttons in it would show
function barMore(bar) {
  const n = bar.out.reduce((k, e) => k + (e.p.mark === "count" && !e.b.hidden ? e.n : 0), 0), dot = !n && bar.out.some((e) => e.p.mark === "dot" && e.n && !e.b.hidden), name = bar.own ? "Conversation options" : "More";
  barNum(bar.more.lastChild, n);
  bar.more.classList.toggle("has-new", dot);
  attr(bar.more, "aria-label", n ? `${name}: ${n} new` : dot ? `${name}: something new` : name);
  attr(bar.more, "title", name);
}

// ---- what fits. The name comes first: it gets the room it needs, up to about a third of the bar. On a computer the plugins'
// light first gives up its name (it comes and goes: the buttons should stay as they are), then the buttons lose their words,
// then all of it gets narrower; after that they go into the ⋯ one by one. A size is only measured when something in the bar
// or its width is different from the last time: a new message costs nothing here
const NAME_MIN = 110, NAME_MAX = 260, TOPIC_MIN = 84; // px
function barFit(bar) {
  if (!bar.w || !bar.head.isConnected) return;
  const { head, acts, more, h1 } = bar, off = new Set(menuHidden("top")), quick = menuQuick("top");
  const seen = bar.all.filter((e) => !e.b.hidden), light = [...acts.children].find((n) => n.matches(".pl-privacy") && !n.hidden);
  const marks = [...bar.name.children].filter((n) => n !== h1 && !n.hidden), topic = bar.phone && bar.topic ? bar.topic.textContent : "";
  const split = !bar.pic && $("app").classList.contains("split-open");
  const set = [bar.phone, bar.big, iconMode, split && bar.w <= 480, seen.map((e) => e.p.id + (e.p.mark === "num" ? e.n : "")), light && light.textContent, marks.map((n) => n.id)].join("|");
  const said = h1.textContent + "|" + h1.childElementCount; // (an emoji in it may be a picture)
  const key = [set, bar.w, said, topic, bar.own, [...off], quick, split].join("|");
  if (key === bar.key) return;
  bar.key = key;
  // how wide the name is, and on a phone the topic under it: measured once for each
  const known = (k, el, as) => {
    if (!bar.names.has(k)) { if (bar.names.size > 120) bar.names.clear(); el.style[as[0]] = as[1]; bar.names.set(k, el.getBoundingClientRect().width); el.style[as[0]] = ""; }
    return bar.names.get(k);
  };
  const natural = known(said, h1, ["flexShrink", 0]), under = topic ? known("\n" + topic, bar.topic, ["width", "max-content"]) : 0;
  // the sizes it can have, from wide to narrow: [data-fit, the light is only its dot]. A phone's buttons never have words, one
  // for a finger never gets narrower
  const steps = bar.phone ? [[1, true]] : bar.big ? [[0, true], [1, true]] : [...(light ? [[0, false]] : []), [0, true], [1, true], [2, true]];
  const as = ([fit, dot]) => { attr(head, "data-fit", fit); head.classList.toggle("tb-dot", dot); };
  // at each of them: how wide each button is, and what stands before the name. And the marks beside the name, as short as they
  // get and with their words
  let sizes = bar.sizes.get(set);
  if (!sizes) {
    const els = [...(light ? [light] : []), ...seen.map((e) => e.b), more], cs = getComputedStyle(head), short = bar.name.classList;
    const beside = () => marks.reduce((n, el) => n + el.offsetWidth + 6, 0);
    head.classList.add("tb-all"); more.hidden = false;
    sizes = steps.map((st) => { as(st); return { of: new Map(els.map((el) => [el, el.getBoundingClientRect().width])), rest: bar.name.getBoundingClientRect().left - head.getBoundingClientRect().left - head.clientLeft - parseFloat(cs.paddingLeft) }; });
    sizes.gap = parseFloat(getComputedStyle(acts).columnGap) || 0;
    short.remove("tb-short"); sizes.whole = beside(); short.add("tb-short"); sizes.short = beside();
    head.classList.remove("tb-all");
    if (bar.sizes.size > 60) bar.sizes.clear();
    bar.sizes.set(set, sizes);
  }
  const need = Math.max(Math.min(natural, Math.max(NAME_MIN, Math.min(NAME_MAX, bar.w * 0.3))) + sizes.short, Math.min(under, TOPIC_MIN));
  const inBar = seen.filter((e) => !off.has(e.p.id)), out = new Set(seen.filter((e) => off.has(e.p.id)));
  const rank = (e) => { const i = quick.indexOf(e.p.id); return i < 0 ? quick.length + bar.all.indexOf(e) : i; }, going = [...inBar].sort((a, b) => rank(a) - rank(b));
  let lv = 0;
  const wide = () => [...(light ? [light] : []), ...inBar.filter((e) => !out.has(e)).map((e) => e.b), ...(bar.own || out.size ? [more] : [])].reduce((n, el) => n + sizes[lv].of.get(el) + sizes.gap, 0); // (with the gap to the name)
  const room = () => bar.w - sizes[lv].rest - wide();
  while (room() < need && lv < steps.length - 1) lv++;
  while (room() < need && going.length) out.add(going.pop());
  // so it is
  const a = document.activeElement, was = bar.out.map((e) => e.p.id).join();
  as(steps[lv]);
  bar.name.classList.toggle("tb-short", bar.phone || natural + sizes.whole > room()); // (the words of a mark: whole or not at all)
  for (const e of seen) e.b.classList.toggle("tb-in", out.has(e));
  bar.out = bar.all.filter((e) => out.has(e));
  if (more.hidden !== !(bar.own || out.size)) more.hidden = !more.hidden;
  bar.was = { wide: wide() - sizes.gap, natural };
  barMore(bar);
  if (bar.keys) bar.keys();
  if (bar.pic) return;
  // the focus stays on the bar: on what the button is in now, or on the last one when the ⋯ is gone
  if (acts.contains(a) && a.classList.contains("tb-in")) more.focus({ preventScroll: true });
  else if (a === more && more.hidden) { const last = inBar.findLast((e) => !out.has(e)); if (last) last.b.focus({ preventScroll: true }); }
  if (was !== bar.out.map((e) => e.p.id).join() && menuEl && more.getAttribute("aria-expanded") === "true") { if (more.hidden) closeMenu(); else redrawMenu(); }
}
function barFitSoon(bar) { if (!bar.raf) bar.raf = requestAnimationFrame(() => { bar.raf = 0; barFit(bar); }); }
const barAnew = (bar) => { bar.sizes.clear(); bar.names.clear(); bar.key = ""; barFitSoon(bar); }; // (nothing is as wide as it was)
// the bar got another width (the window, a panel beside it): it fits before that is painted. Its name or its buttons are
// another size than they were measured (a font came in): measured again at the next frame, once for each size
const barSizes = new ResizeObserver((list) => {
  for (const { target, contentRect } of list) {
    const bar = barOf.get(target);
    if (target === bar.head && contentRect.width !== bar.w) { bar.w = contentRect.width; if (bar.pic || topOn) { barDraw(bar); barFit(bar); } continue; }
    if (bar.raf) { cancelAnimationFrame(bar.raf); bar.raf = 0; barFit(bar); } // (drawn within this frame: not painted before it fits)
    if (target === bar.head || !bar.was) continue;
    const wide = bar.acts.offsetWidth, name = bar.h1.offsetWidth, cut = bar.h1.scrollWidth > bar.h1.clientWidth + 1; // (a name that is cut says nothing)
    const odd = Math.abs(wide - bar.was.wide) > 2 || (name - bar.was.natural > 1.5 || (!cut && bar.was.natural - name > 1.5)) ? `${wide} ${name}` : "";
    if (odd && odd !== bar.odd) barAnew(bar);
    bar.odd = odd;
  }
});

// ---- for everyone else
// (boot) the bar over the chat, from what index.html has of it. Its buttons come with the first chat
export function wireTopBar() {
  topBar = barMake($("topBar"));
  topBar.keys = lsKeys(topBar.acts, "button:not(.tb-in)"); // one stop of Tab, the arrows move
  topBar.name.addEventListener("keydown", (e) => { if (e.key === " " && e.target.matches("[role=button]")) { e.preventDefault(); e.target.click(); } }); // (a mark beside the name: it does Enter itself)
  // whatever changes in it (a name, a mark beside it, the plugins' light), and a panel that opened or closed
  new MutationObserver(() => barFitSoon(topBar)).observe(topBar.head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => topBarDraw()).observe($("app"), { attributes: true, attributeFilter: ["class"] });
}
// what stands there now, and what it shows: called when a chat was opened, and by whoever changed something. While the page
// starts there are no buttons, so they come in one go with the first chat (on: the page has started, whatever is open)
export function topBarDraw(on = false) {
  topOn = topOn || on || S.home || !!cur();
  if (topBar && topOn) { barDraw(topBar); barFitSoon(topBar); }
}
export function topBarLook() { if (topBar) { barAnew(topBar); topBarDraw(); } } // the theme, a font or the icons are different
export function topBarNum(id, n) { if (topNums[id] !== n) { topNums[id] = n; topBarDraw(); } }

// ---- the ⋯
const topRow = (e, x) => ({ id: "top-" + e.p.id, label: e.p.name, icon: e.p.icon, ...(e.p.mark === "count" || e.p.mark === "dot" ? { badge: e.n } : { value: e.n && e.p.says ? e.p.says(e.n) : "" }), ...(e.p.row ? e.p.row(x) : {}), run: () => e.b.click() });
function topMore() {
  const x = here(), rows = (has = () => false) => topBar.out.filter((e) => !e.b.hidden && !(e.p.same && has(e.p.same(x)))).map((e) => topRow(e, x));
  if (x.s && x.s.dm) return dmMenu(x.s, topBar.more, { first: rows, last: topBarTune, align: "end" });
  return openMenu(topBar.more, () => [...rows(), "-", TOP_TUNE], { kind: "top", label: "More", align: "end" });
}
// a right-click (or a long press) on the buttons: quicker ways to what one does, and where it is. null: that wasn't on them
export function topBarMenu(target, at) {
  if (!topBar.acts.contains(target)) return null;
  const e = topBar.all.find((x) => x.b.contains(target)), p = e && e.p;
  if (!p) return openMenu(at, [TOP_TUNE], { kind: "top", label: "The buttons up here" });
  const quick = menuQuick("top");
  return openMenu(at, [...(p.ways ? p.ways(here()) : []), "-",
    { label: "Only in the ⋯ menu", icon: "eye-off", run: () => { menuHide("top", p.id, true); toast(`${p.name} is in the ⋯ menu now`, { action: "Undo", undo: true, run: () => { menuHide("top", p.id, false); menuSetQuick("top", quick); } }); } },
    TOP_TUNE], { kind: "top", label: p.name, align: "end", head: { title: p.name, icon: p.icon } });
}
// the way to the settings, for the menu of the name beside them
export const topBarTune = () => ["-", { ...TOP_TUNE, hint: "The ones up here, beside the name" }];

// ---- in the settings: what it looks like with room, and on a phone
function topBarLooks() {
  const pic = (label, name, topic, ico, x, phone) => {
    const head = mkEl("div", { class: "chan-head top-bar tb-pic" }, phone && mkEl("span", { class: "icon-btn side-toggle", ico: "menu" }), mkEl("span", { class: "hash", ico }),
      mkEl("div", { class: "tb-title" }, mkEl("div", { class: "tb-name" }, mkEl("span", { class: "tb-h1", text: name })), mkEl("span", { class: "topic", text: topic })), mkEl("div", { class: "tb-acts" }));
    barDraw(barMake(head, { pic: x, phone }));
    return mkEl("figure", { class: "tb-fig" + (phone ? " phone" : "") }, mkEl("figcaption", { text: label }), head);
  };
  return mkEl("div", { class: "tb-figs", inert: true, "aria-hidden": "true" },
    pic("A channel", "general", "Everything about our weekend", "hash", { s: {}, c: {}, one: false }, false),
    pic("On a phone", "general", "Everything about our weekend", "hash", { s: {}, c: {}, one: false }, true),
    pic("A conversation on a phone", "Alice", "Online", "at", { s: { dm: { kind: "dm" } }, c: {}, one: true }, true));
}

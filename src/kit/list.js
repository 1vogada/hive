import { isTouch } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { apart, mkEl } from "./el.js";
import { heard } from "./float.js";
import { menuEl, menuJustOpened, openMenu } from "./menu.js";
import { fmBtn, fmPill, kitId } from "./form.js";

// ---------- lists ----------
// Rows of people, servers, messages, rules...: in a window, a side panel or a settings page. (The search box, the tabs, the
// words for an empty list and fmBtn look the same in a pop-up, .mn-pop.)
//   lsList({label, rows, empty, plain, sort, few})   rows in a card (plain: without one). empty: lsEmpty's words for no rows
//                                               few: 6: only the first six, and a button for the rest (rows as objects: made then)
//   lsRow(row)                                  one of them
//   lsEmpty({icon, title, text, act, tools})    nothing here yet: what belongs here in one line, and how it gets here. act: the
//                                               button that makes the first one (primary). tools: true on a settings page: the
//                                               page's own buttons (settings/frame.js) stand here, and not beside its title
//   lsFind({label, value, input(q)})            a search box      lsBar(...)  a line of them and buttons above a list
//   lsTabs({tabs: [{id, label, icon, n, hot}], on, set(id), look})   "line" (default) or "seg". hot: the number waits for them
//   lsLong({items, row(item), empty, group})    rows made while scrolling, for hundreds of them (members, a log)
//   lsStats([{value, label, icon, tone, run}])  a few numbers as tiles
//   lsWait(n)                                   rows on their way
//   lsPick({items, pick, ...})                  a list to pick from: a search box, arrow keys, one or several
//   lsSort(box, {done(ids)})                    rows that can be dragged into another order (a row with id and grip: true)
//   lsSlots(box, {done(from, to)})              small tiles in a line, or several lines, in an order of your own
//   lsLines({label, values, min, max, ...})     a list of short texts someone types: poll answers, things to tick off
//   lsKeys(el)                                  buttons in a row or in rows are one stop of Tab, the arrows move (a toolbar)
//   fuzzy(q, text), nameOrder(a, b)             how well a text fits what was typed; names in order, with their numbers
//   hitText(text, q)                            text with what was typed marked in it (what goes into an element)
// A row: {title (words, or an element with them), pic | icon, sub, badges, value, when, run, acts, menu, on, tone, off, id, grip}
//   run    a click on it (all of it, but a link in it, a tooltip and the grip still work)
//   acts   [{icon, label, run, danger, off}] small buttons at its right end (one that is
//                                                   on or off: on: true | false, and name: what stays the same about it)
//   menu   () => items: a ⋯ button and a right-click with those (kit/menu-rows.js)
//   menuAt (at, row) => ...: the same, for a menu of its own kind that it opens itself (a person's: kit/menu-parts.js openKind)
//   on     it is the chosen one              tick  true | false: a tick box in front, set(on) when it changes
//   page   run opens that page inside a settings page (its sub): the way back puts the focus on this row again
export const clsOf = (...a) => a.filter(Boolean).join(" ");
const some = (...x) => x.flat(3).filter((n) => n != null && n !== false && n !== "");
export function lsRow(o) {
  const name = typeof o.title === "string" ? o.title : (o.title && o.title.textContent) || "";
  const acts = some(o.acts || []).map((a) => (a.nodeType ? a : a.words ? fmBtn({ small: true, ...a }) : mkEl("button", { type: "button", class: clsOf("icon-btn ls-act", a.danger && "danger"), ico: a.icon, title: (typeof a.off === "string" && a.off) || a.label, "aria-label": `${a.name || a.label}${name && ": " + name}`, "aria-pressed": a.on === undefined ? null : String(!!a.on), disabled: !!a.off, onclick: (e) => { e.stopPropagation(); a.run(e); } })));
  const row = mkEl("div", { class: clsOf("ls-row", o.run && "can", o.on && "on", o.tone, o.off && "off", o.cls), "data-id": o.id, title: typeof o.off === "string" ? o.off : o.tip });
  if (o.menu || o.menuAt) {
    const at = (p) => (o.menuAt ? o.menuAt(p, row) : openMenu(p, o.menu, { owner: row, label: name || "Menu", align: "end" }));
    acts.push(mkEl("button", { type: "button", class: "icon-btn ls-act more", ico: "more", title: "More", "aria-label": `More: ${name}`, "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => { e.stopPropagation(); at(e.currentTarget); } }));
    row.oncontextmenu = (e) => { e.preventDefault(); if (!(menuEl && menuJustOpened())) at({ x: e.clientX, y: e.clientY }); };
  }
  const tick = o.tick !== undefined && mkEl("input", { type: "checkbox", class: "ls-tick", "aria-label": name || null, disabled: !!o.off });
  if (tick) { tick.checked = !!o.tick; tick.onchange = () => o.set(tick.checked, tick); }
  // (the title is the button and covers the whole row, so the row can hold more buttons and still be one for a screen reader)
  const title = o.run && !tick ? mkEl("button", { type: "button", class: "ls-t ls-main", disabled: !!o.off, "aria-current": o.on ? "true" : null, "data-sub": o.page, onclick: (e) => o.run(e) }, o.title) : mkEl("span", { class: "ls-t" }, o.title);
  row.append(...some(
    o.grip && mkEl("button", { type: "button", class: "icon-btn ls-grip", ico: "grip", title: "Drag to move (or focus it and use ↑ ↓)", "aria-label": `Move ${name || "this"}` }),
    tick, (o.pic || o.icon) && mkEl("span", { class: clsOf("ls-pic", !o.pic && "sym") }, o.pic || icon(o.icon)),
    mkEl("div", { class: "ls-text" }, mkEl("div", { class: "ls-th" }, title, some(o.badges || []).map((b) => (b.nodeType ? b : typeof b === "string" ? fmPill(b) : fmPill(b.text, b.tone)))), o.sub && mkEl("div", { class: "ls-s" }, apart(o.sub)), some(o.body)),
    (o.value !== undefined && o.value !== "" || o.when) && mkEl("span", { class: "ls-v" }, o.when || String(o.value)),
    acts.length > 0 && mkEl("span", { class: "ls-acts" }, acts),
    o.run && o.go && mkEl("span", { class: "fm-go", "aria-hidden": "true" })));
  if (tick) row.onclick = (e) => { if (!e.target.closest("button, a, input")) tick.click(); };
  else if (o.run) row.onclick = (e) => { if (!e.target.closest("button, a, input, select, .ls-acts")) { title.focus({ preventScroll: true }); title.click(); } }; // (something in it with a tooltip of its own lies above the title's button)
  emojify(row);
  return row;
}
export function lsList(o) {
  if (Array.isArray(o)) o = { rows: o };
  const all = some(o.rows), make = (r) => (r.nodeType ? r : lsRow(r)), few = o.few && all.length > o.few + 1 ? o.few : all.length;
  if (!all.length && o.empty) return lsEmpty(o.empty);
  const el = mkEl("div", { class: clsOf("ls", o.plain ? "plain" : "fm-card", o.cls), role: "group", "aria-label": o.label, id: o.id }, all.slice(0, few).map(make));
  if (few < all.length) el.append(mkEl("button", { type: "button", class: "ls-rest", onclick: (e) => {
    const rest = all.slice(few).map(make);
    e.currentTarget.replaceWith(...rest);
    const first = rest[0].querySelector("button, input"); if (first) first.focus({ preventScroll: true });
  } }, icon("chevdown"), `Show ${all.length - few} more`));
  if (o.sort) lsSort(el, { done: o.sort });
  return el;
}
export function lsEmpty(o) {
  const acts = some(o.act || []).map((a) => (a.nodeType ? a : fmBtn(a)));
  return mkEl("div", { class: clsOf("ls-empty", o.small && "small", o.cls), "data-tools": o.tools ? "" : null }, o.icon && mkEl("span", { class: "ls-empty-i" }, icon(o.icon)), o.title && mkEl("b", {}, o.title), o.text && mkEl("p", {}, o.text), acts.length > 0 && mkEl("div", { class: "fm-btns" }, acts));
}
export function lsFind({ label = "Search", value = "", input, cls, id, keys }) {
  const i = mkEl("input", { type: "search", id: id || kitId(), class: "fm-in", placeholder: label, "aria-label": label, autocomplete: "off", spellcheck: "false", enterkeyhint: "search" });
  i.value = value;
  const x = mkEl("button", { type: "button", class: "icon-btn fm-in-b", ico: "x", title: "Clear", "aria-label": "Clear the search", hidden: !value });
  const go = () => { x.hidden = !i.value; if (input) input(i.value); };
  i.oninput = go;
  x.onclick = () => { i.value = ""; go(); i.focus(); };
  i.addEventListener("keydown", (e) => { if (e.isComposing) return; if (e.key === "Escape" && i.value) { e.preventDefault(); e.stopPropagation(); i.value = ""; go(); } else if (keys) keys(e); });
  const el = mkEl("div", { class: clsOf("fm-box ls-find", cls), role: "search" }, mkEl("span", { class: "fm-in-i" }, icon("search")), i, x);
  el.input = i;
  return el;
}
// a list that may be very long: its rows are made while it is scrolled. row(item) → lsRow's words or an element;
// .items(list): others in it now (a search, a filter). group(item) → words: a heading wherever they change (the day in a log)
// seen: an object the page keeps ({}): drawn again, the list has as many rows as it had, so the page stays scrolled where it was
export function lsLong({ items = [], row, step = 60, empty, label, group, cls, seen = {} }) {
  const box = mkEl("div", { class: clsOf("ls fm-card", cls), role: "group", "aria-label": label }), end = mkEl("div", { class: "ls-end" });
  const el = mkEl("div", { class: "ls-long" });
  let list = items, n = 0, last = null;
  const made = (x) => { const r = row(x), g = r && group ? group(x) : last, head = g !== last && mkEl("div", { class: "ls-gh", role: "heading", "aria-level": "3" }, g); if (r) last = g; return r ? [head, r.nodeType ? r : lsRow(r)] : []; };
  const more = () => { if (n >= list.length) return; const part = some(list.slice(n, n + step).map(made)); n += step; seen.n = n; end.before(...part); };
  const see = window.IntersectionObserver && new IntersectionObserver((x) => { if (x.some((y) => y.isIntersecting)) { more(); if (n < list.length) { see.unobserve(end); see.observe(end); } } }, { rootMargin: "600px" });
  el.items = (x) => { list = x; n = 0; last = null; box.replaceChildren(end); if (!list.length && empty) { el.replaceChildren(lsEmpty(typeof empty === "function" ? empty() : empty)); return; } el.replaceChildren(box); more(); if (!see) while (n < list.length) more(); };
  const had = seen.n || 0;
  el.items(list);
  while (n < had && n < list.length) more();
  if (see) see.observe(end);
  return el;
}
// ↑ ↓ from one row to the next in a list whose rows open something, and in a side panel (kit/panel.js). In the search box over
// them ↓ goes to the first one, and ↑ on that one goes back into the box
const ROW_IN = ".ls-main, .ls-acts button, .pn-go, .pn-acts button, .pn-item > .ls-tick", ROW_GO = ".ls-main:not(:disabled), .pn-go, .pn-item > .ls-tick:not(:disabled), .pn-acts button:not(:disabled)";
document.addEventListener("keydown", (e) => {
  const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, on = e.target;
  if (!d || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !on.closest) return;
  const find = d > 0 && on.matches(".ls-find input"), row = !find && on.matches(ROW_IN) && on.closest(".ls-row, .pn-item");
  if (!find && !row) return;
  const place = on.closest(".mf-panel, .us-body, dialog") || document.body;
  let to = row, b = null;
  if (row) do { to = d > 0 ? to.nextElementSibling : to.previousElementSibling; b = to && to.matches(".ls-row, .pn-item") && to.querySelector(ROW_GO); } while (to && !b);
  else for (to of place.querySelectorAll(".ls-row, .pn-item")) if (on.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING && to.getClientRects().length && (b = to.querySelector(ROW_GO))) break;
  if (!b && row && d < 0) b = to = [...place.querySelectorAll(".ls-find input")].findLast((x) => x.getClientRects().length && x.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (b) { e.preventDefault(); b.focus({ preventScroll: true }); to.scrollIntoView({ block: "nearest" }); }
});
export const lsBar = (...x) => mkEl("div", { class: "ls-bar" }, some(x));
export function lsTabs({ tabs, on, set, look = "line", label = "Show", cls }) {
  const el = mkEl("div", { class: clsOf("ls-tabs", look, cls), role: "tablist", "aria-label": label });
  const sight = (b) => { if (el.scrollWidth > el.clientWidth) el.scrollLeft += b.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - b.offsetWidth) / 2; }; // (more tabs than fit: the open one is in sight)
  const paint = (id) => { for (const b of el.children) { const yes = b.dataset.id === id; b.classList.toggle("on", yes); b.setAttribute("aria-selected", String(yes)); b.tabIndex = yes ? 0 : -1; if (yes) requestAnimationFrame(() => sight(b)); } };
  for (const t of tabs) el.append(mkEl("button", { type: "button", role: "tab", class: "ls-tab", "data-id": t.id, onclick: () => { paint(t.id); set(t.id); } }, t.icon && icon(t.icon), mkEl("span", {}, t.label), t.n > 0 && mkEl("span", { class: clsOf("ls-n", t.hot && "hot"), text: t.n > 99 ? "99+" : String(t.n) })));
  el.onkeydown = (e) => {
    const all = [...el.children], i = all.indexOf(document.activeElement), d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d || i < 0) return;
    e.preventDefault();
    const b = all[(i + d + all.length) % all.length];
    b.focus(); b.click();
  };
  paint(on);
  el.pick = paint;
  return el;
}
export const lsStats = (list) => mkEl("div", { class: "ls-stats" }, some(list).map((s) => mkEl(s.run ? "button" : "div", { type: s.run ? "button" : null, class: clsOf("ls-stat", s.tone), onclick: s.run, title: s.tip }, s.icon && icon(s.icon), mkEl("b", {}, String(s.value)), mkEl("span", {}, s.label))));
export const lsWait = (n = 3) => mkEl("div", { class: "ls-wait", role: "status", "aria-label": "Loading" }, Array.from({ length: n }, (_, i) => mkEl("div", {}, mkEl("i", { class: "p" }), mkEl("i", { style: `width:${[62, 48, 70, 55][i % 4]}%` }))));

// how well text matches what was typed (q in lower case): higher is better, -1 not at all. A piece of it first (at the
// start of a word best), else its letters in order
export function fuzzy(q, text) {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 1000 - i * 5 - (t.length - q.length) + (i === 0 || /[\s\-_.]/.test(t[i - 1]) ? 300 : 0);
  let score = 0, from = 0, prev = -2;
  for (const ch of q) {
    const j = t.indexOf(ch, from);
    if (j < 0) return -1;
    score += j === prev + 1 ? 15 : 1;
    if (j === 0 || /[\s\-_.]/.test(t[j - 1])) score += 10;
    prev = j; from = j + 1;
  }
  return score - t.length * 0.5;
}
// names in the order people expect: "Room 2" before "Room 10"
export const nameOrder = new Intl.Collator(undefined, { numeric: true }).compare;
// text with what was typed (q in lower case) marked in it: a piece of it, else (whole: not) its letters in order, the way
// fuzzy finds it
export function hitText(text, q, whole = false) {
  const t = text.toLowerCase(), i = t.length === text.length ? t.indexOf(q) : -1, m = (x) => mkEl("mark", { class: "ls-hit", text: x });
  if (i >= 0) return [text.slice(0, i), m(text.slice(i, i + q.length)), text.slice(i + q.length)].filter((x) => x !== "");
  if (whole || t.length !== text.length || fuzzy(q, text) < 0) return [text];
  const out = [];
  let from = 0;
  for (const ch of q) { const j = t.indexOf(ch, from); if (j > from) out.push(text.slice(from, j)); out.push(m(text.slice(j, j + ch.length))); from = j + ch.length; }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
// ---- a list to pick from. The search box keeps the focus; ↑ ↓ move, Enter picks. Without a box, letters go to what starts
// with them, as in any drop-down
//   items    [{value, label, sub, words, pic: () => element | color | icon, group, note, badge, off}] or (q) => those (whole: true:
//            this one wasn't found by single letters, so none are marked in it)
//   pick(item, e)   one was picked         on: a Set of values: several can be ticked (pick again takes it back; Space does too,
//            while the search box is empty). What was typed is selected then: the next name goes over it
//   search   the box's words (false: no box)   empty: lsEmpty's words when nothing matches   max  rows drawn at once
//   grouped  the groups' names stay while something is typed (items is a function that gives a group's together)
//   word(q)  what of the typed text is looked for, and marked in the rows (a sign in front of it taken off)
//   tab      Tab and Shift+Tab move too (a window that is nothing but this list)
//   on the element: .input, .draw() after items changed, .focus()
export function lsPick({ items, pick, on = null, search = "Search", empty = null, max = 150, label = "Pick one", cls, rank = null, grouped = false, word = null, tab = false }) {
  const lid = kitId(), list = mkEl("div", { class: "ls-opts", id: lid, role: "listbox", "aria-label": label, "aria-multiselectable": on ? "true" : null, tabindex: search === false ? "0" : "-1" }); // (with a search box Tab goes on from that: the arrows move in the list)
  let shown = [], at = -1, q = "";
  const mark = (i, scroll = true) => {
    const all = list.querySelectorAll(".ls-o");
    if (at >= 0 && all[at]) all[at].classList.remove("at");
    at = i;
    const b = all[i], box = find ? find.input : list;
    if (!b) { box.removeAttribute("aria-activedescendant"); return; }
    b.classList.add("at");
    box.setAttribute("aria-activedescendant", b.id);
    if (scroll) b.scrollIntoView({ block: "nearest" });
  };
  const choose = (it, e) => {
    if (!it || it.off) return;
    const had = on && on.has(it.value);
    pick(it, e);
    if (!on) return;
    draw(true);
    if (on.has(it.value) !== had) heard(`${typeof it.label === "string" ? it.label + ": " : ""}${had ? "not picked any more" : "picked"}`);
  };
  const keys = (e) => {
    const n = shown.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || (tab && n && e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey)) { e.preventDefault(); if (n) mark((at + (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey) ? 1 : -1) + n) % n); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); if (n) mark(Math.max(0, Math.min(n - 1, at + (e.key === "PageDown" ? 8 : -8)))); }
    else if ((e.key === "Enter" || (e.key === " " && (find ? on && !find.input.value.trim() : Date.now() - typedAt > 800))) && !e.ctrlKey && !e.metaKey && !e.isComposing) { e.preventDefault(); choose(shown[at], e); if (on && find) find.input.select(); }
    else if (!find && (e.key === "Home" || e.key === "End")) { e.preventDefault(); if (n) mark(e.key === "Home" ? 0 : n - 1); }
    else if (!find && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); jump(e.key.toLowerCase()); }
  };
  let typed = "", typedAt = 0;
  const jump = (c) => {
    typed = Date.now() - typedAt > 800 ? c : typed + c; typedAt = Date.now();
    const again = [...typed].every((x) => x === c), w = again ? c : typed, from = again ? at + 1 : Math.max(0, at); // (the same letter again: the next one)
    for (let i = 0; i < shown.length; i++) { const j = (from + i) % shown.length; if (shown[j].label.toLowerCase().startsWith(w)) return mark(j); }
  };
  const find = search === false ? null : lsFind({ label: search, keys, input: (v) => { q = v; draw(); if (q.trim()) heard(shown.length ? `${shown.length} found` : "Nothing found", 600); } });
  if (find) for (const [k, v] of [["role", "combobox"], ["aria-expanded", "true"], ["aria-controls", lid], ["aria-autocomplete", "list"]]) find.input.setAttribute(k, v);
  else list.onkeydown = keys;
  function draw(stay = false) {
    const was = stay ? at : -1, top = list.scrollTop, w = q.trim().toLowerCase().replace(/^[#@](?=.)/, ""), hit = word ? word(q).trim().toLowerCase() : w; // ("#gen": as it is written elsewhere)
    let all = (typeof items === "function" ? items(q) : items).filter(Boolean);
    if (w && typeof items !== "function") all = all.map((it) => [it, Math.max(fuzzy(w, it.label), it.words ? fuzzy(w, it.words) - 200 : -1, it.sub && typeof it.sub === "string" ? fuzzy(w, it.sub) - 400 : -1)]).filter((x) => x[1] >= 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    else if (rank && !w) all = rank(all);
    shown = all.slice(0, max);
    const out = [];
    let grp = null, into = out; // into: the group whose options are being made (a box of its own only for a screen reader)
    shown.forEach((it, i) => {
      if ((!w || grouped) && (it.group || null) !== grp) {
        grp = it.group || null; into = out;
        if (grp) { into = []; out.push([grp, into]); }
      }
      const yes = on ? on.has(it.value) : it.on;
      into.push(mkEl("div", { class: clsOf("ls-o", yes && "on", it.off && "off"), id: `${lid}-${i}`, role: "option", "aria-selected": String(!!yes), "aria-disabled": it.off ? "true" : null, title: typeof it.off === "string" ? it.off : null, onclick: (e) => choose(it, e), onpointermove: (e) => { if ((e.movementX || e.movementY) && at !== i) mark(i, false); } },
        on && mkEl("span", { class: "ls-box" }, yes && icon("check")), it.pic ? mkEl("span", { class: "ls-pic" }, it.pic()) : it.color ? mkEl("span", { class: "ls-pic" }, mkEl("i", { class: "fm-ch-dot", style: `background:${it.color}` })) : it.icon && mkEl("span", { class: "ls-pic sym" }, icon(it.icon)),
        mkEl("span", { class: "ls-text" }, mkEl("span", { class: "ls-t" }, hit && typeof it.label === "string" ? hitText(it.label, hit, it.whole) : it.label), (it.sub || (w && !grouped && it.group)) && mkEl("span", { class: "ls-s" }, hit && typeof it.sub === "string" && fuzzy(hit, typeof it.label === "string" ? it.label : "") < 0 ? hitText(it.sub, hit, true) : apart(it.sub || it.group))), it.note && mkEl("span", { class: "ls-v" }, it.note), it.badge > 0 && mkEl("span", { class: "ls-n hot", text: it.badge > 99 ? "99+" : String(it.badge) }), !on && yes && icon("check")));
    });
    if (all.length > max) out.push(mkEl("p", { class: "ls-more", text: `${all.length - max} more. Type to find them.` }));
    list.replaceChildren(...(out.length ? out.map((x) => (Array.isArray(x) ? mkEl("div", { class: "ls-ob", role: "group", "aria-label": x[0] }, mkEl("div", { class: "ls-og", "aria-hidden": "true", text: x[0] }), x[1]) : x)) : [lsEmpty({ small: true, ...(w || !empty ? { icon: "search", title: "Nothing found", text: "Try another word." } : empty) })]));
    emojify(list);
    if (stay) list.scrollTop = top;
    mark(stay ? Math.min(was, shown.length - 1) : (find && (!isTouch || w)) || !find ? 0 : -1, false);
  }
  const el = mkEl("div", { class: clsOf("ls-pick", cls) }, find, list);
  el.input = find ? find.input : list;
  el.draw = () => draw(true);
  el.items = (x) => { items = x; draw(true); };
  draw();
  return el;
}

// ---- rows in an order of your own: drag one by its grip, or focus the grip and press ↑ ↓. done(ids) after each move
export function lsSort(box, { done, row = ":scope > .ls-row", grip = ".ls-grip" }) {
  let d = null;
  const rows = () => [...box.querySelectorAll(row)];
  const place = (el, all, to) => { const rest = all.filter((x) => x !== el); if (rest[to]) rest[to].before(el); else rest[rest.length - 1].after(el); };
  const tell = () => done(rows().map((r) => r.dataset.id));
  const lay = () => { for (const [i, r] of d.all.entries()) { if (r === d.el) continue; const by = i > d.from && i <= d.to ? -d.h : i < d.from && i >= d.to ? d.h : 0; r.style.translate = by ? `0 ${by}px` : ""; } };
  const move = (y) => {
    const dy = y - d.y + (d.sc ? d.sc.scrollTop - d.st : 0), mid = d.box[d.from].top + d.h / 2 + dy;
    d.el.style.translate = `0 ${dy}px`;
    let to = d.box.findIndex((r) => mid < r.top + r.height / 2);
    if (to < 0) to = d.all.length - 1; else if (to > d.from) to -= 1;
    d.box.forEach((r, i) => { if (i > d.from && mid > r.top + r.height / 2) to = Math.max(to, i); });
    if (to !== d.to) { d.to = to; lay(); }
  };
  // held near the edge of what scrolls it goes on by itself, faster closer to it
  const roll = () => {
    if (!d) return;
    const r = d.sc.getBoundingClientRect(), up = Math.max(0, r.top) + 44 - d.at, down = d.at - Math.min(innerHeight, r.bottom) + 44, by = up > 0 ? -Math.min(14, Math.ceil(up / 4)) : down > 0 ? Math.min(14, Math.ceil(down / 4)) : 0;
    if (by && d.moved) { const was = d.sc.scrollTop; d.sc.scrollTop += by; if (d.sc.scrollTop !== was) move(d.at); }
    d.roll = requestAnimationFrame(roll);
  };
  const end = (keep) => {
    if (!d) return;
    const { el, all, from, to } = d;
    cancelAnimationFrame(d.roll);
    for (const r of all) { r.style.translate = ""; }
    el.classList.remove("lift"); box.classList.remove("sorting");
    d = null;
    if (keep && to !== from) { place(el, all, to); tell(); }
  };
  box.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(grip), all = rows(), el = g && all.find((r) => r.contains(g)), from = all.indexOf(el);
    if (!g || e.button || from < 0 || all.length < 2) return;
    e.preventDefault(); g.focus({ preventScroll: true });
    let sc = box; while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    d = { el, all, from, to: from, y: e.clientY, at: e.clientY, moved: false, h: el.offsetHeight, box: all.map((r) => r.getBoundingClientRect()), sc, st: sc ? sc.scrollTop : 0 };
    g.setPointerCapture(e.pointerId);
    el.classList.add("lift"); box.classList.add("sorting");
    if (sc) roll();
  });
  box.addEventListener("pointermove", (e) => { if (!d) return; d.at = e.clientY; if (Math.abs(d.at - d.y) > 4) d.moved = true; move(d.at); });
  box.addEventListener("pointerup", () => end(true));
  box.addEventListener("pointercancel", () => end(false));
  box.addEventListener("keydown", (e) => {
    const g = e.target.closest(grip), by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (e.key === "Escape" && d) { e.preventDefault(); e.stopPropagation(); end(false); return; }
    if (!g || !by || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    const all = rows(), el = all.find((r) => r.contains(g)), i = all.indexOf(el);
    if (!all[i + by]) return;
    place(el, all, i + by); g.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); heard(`Moved to ${i + by + 1} of ${all.length}`); tell();
  });
}

// ---- tiles in a line, or in several, in an order of your own (six emoji, the colours of a gradient): drag one onto the place
// it should have (a finger too), or press Alt and an arrow key on it; the arrow keys alone go from one to the next.
// done(from, to) moves it and draws them again. item: what a tile is; grip: only that part of it takes hold, and the arrow
// keys on it move it without Alt
export function lsSlots(box, { done, item = ":scope > *", grip = "" }) {
  let d = null, ended = 0;
  const all = () => [...box.querySelectorAll(item)], at = (el) => all().findIndex((x) => x.contains(el)), hold = (x) => (grip ? x.querySelector(grip) : x);
  const move = (from, to) => { done(from, to); const l = all(), x = l[to]; if (x) hold(x).focus({ preventScroll: true }); heard(`Moved to ${to + 1} of ${l.length}`); };
  const stop = () => { if (!d) return; d.el.classList.remove("lift"); box.classList.remove("sorting"); for (const x of all()) x.classList.remove("drop"); d = null; };
  box.classList.add("ls-slots");
  box.addEventListener("pointerdown", (e) => {
    const i = e.button || (grip && !e.target.closest(grip)) ? -1 : at(e.target);
    if (i >= 0) d = { i, el: all()[i], x: e.clientX, y: e.clientY, id: e.pointerId, to: -1, on: false };
  });
  box.addEventListener("pointermove", (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!e.buttons) return stop(); // (let go outside the window: nobody told us)
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.on = true; try { box.setPointerCapture(e.pointerId); } catch {}
      d.el.classList.add("lift"); box.classList.add("sorting");
    }
    const under = document.elementFromPoint(e.clientX, e.clientY), to = under ? at(under) : -1;
    d.to = to === d.i ? -1 : to;
    all().forEach((x, i) => x.classList.toggle("drop", i === d.to));
  });
  box.addEventListener("pointerup", (e) => { if (!d || e.pointerId !== d.id) return; const { i, to, on } = d; stop(); if (on) { ended = Date.now(); if (to >= 0) move(i, to); } });
  box.addEventListener("pointercancel", stop);
  box.addEventListener("click", (e) => { if (Date.now() - ended < 400) { e.preventDefault(); e.stopPropagation(); } }, true); // (the click at the end of a drag isn't one)
  box.addEventListener("dragstart", (e) => e.preventDefault()); // (a picture in a tile: not the browser's own drag)
  box.addEventListener("keydown", (e) => {
    const t = grip ? e.target.closest(grip) : e.target, i = t ? at(t) : -1, n = all().length;
    const to = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: n - 1 }[e.key];
    if (i < 0 || to === undefined || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    if (to < 0 || to >= n) return;
    if (!grip && !e.altKey) hold(all()[to]).focus(); else if (to !== i) move(i, to);
  });
}

// ---- buttons in a row or in rows as one stop of Tab (a toolbar, symbols to pick): the arrows go to the next one that way,
// Home and End to the first and the last. → again(): call it after what is in it changed, so that one of them can be reached
export function lsKeys(el, sel = "button") {
  const all = () => [...el.querySelectorAll(sel)], stop = (b) => { for (const x of all()) if (x.tabIndex !== (x === b ? 0 : -1)) x.tabIndex = x === b ? 0 : -1; };
  const again = () => { const l = all().filter((x) => !x.disabled && !x.closest("[hidden]")); stop(l.find((x) => x.tabIndex === 0) || l[0]); };
  el.addEventListener("focusin", (e) => { const b = e.target.closest(sel); if (b && el.contains(b)) stop(b); });
  el.addEventListener("keydown", (e) => {
    const l = all().filter((x) => !x.disabled && x.offsetParent), i = l.indexOf(document.activeElement), dy = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    let to = { ArrowRight: l[i + 1], ArrowLeft: l[i - 1], Home: l[0], End: l[l.length - 1] }[e.key];
    if (dy) { // the nearest one in the row under or over it
      const a = l[i].getBoundingClientRect(), far = (b) => { const r = b.getBoundingClientRect(), y = dy > 0 ? r.top - a.bottom : a.top - r.bottom; return y < -2 ? Infinity : y * 100 + Math.abs(r.left + r.width / 2 - a.left - a.width / 2); };
      to = l.map((b) => [far(b), b]).filter((x) => x[0] < Infinity).sort((x, y) => x[0] - y[0]).map((x) => x[1])[0];
    }
    if (to) { e.preventDefault(); to.focus(); }
  });
  again();
  return again;
}
// ---- the lists beside the chat (channels, conversations, members) with the keyboard; their rows are no buttons. Tab goes to the
// row that is open and to its own small buttons, ↑ ↓ Home End from row to row, Enter opens it, Shift+F10 its menu. sel: which li are
// rows, key(li): what stays the same when they are drawn again. Called before that; what it gives back is called after it: the
// row that had the focus has it again, or the one that stands there now (a mouse leaves no focus to keep)
export function lsRows(ul, sel, key) {
  const a = document.activeElement, all = () => [...ul.querySelectorAll(ul._rows)], had = ul._rows && ul.contains(a) && a.matches(ul._rows) && a.matches(":focus-visible") ? a : null, at = had ? all().indexOf(had) : -1, was = had && key(had);
  const stop = (li, on) => { for (const x of [li, ...li.querySelectorAll("button")]) x.tabIndex = on ? 0 : -1; };
  if (!ul._rows) {
    ul.addEventListener("focusin", (e) => { if (e.target.matches(ul._rows)) for (const li of all()) if ((li.tabIndex === 0) !== (li === e.target)) stop(li, li === e.target); });
    ul.addEventListener("keydown", (e) => {
      const l = all(), i = l.indexOf(e.target), to = l[{ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: l.length - 1 }[e.key]]; // (i < 0: a button in a row)
      if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "Enter" || e.key === " ") e.target.click(); else if (to) to.focus(); else return;
      e.preventDefault();
    });
  }
  ul._rows = sel;
  return () => {
    const l = all(), open = l.find((li) => li.classList.contains("active")), back = had && (l.find((li) => key(li) === was) || l[Math.min(at, l.length - 1)]), first = back || open || l[0];
    for (const li of l) {
      li.setAttribute("role", "button"); stop(li, li === first);
      if (li === open) li.setAttribute("aria-current", "page");
      li._at = () => (li.isConnected ? null : all().find((x) => key(x) === key(li))); // (kit/float.js spotOf: its window or menu closes, and the list was drawn again meanwhile)
    }
    if (back) back.focus({ preventScroll: true });
  };
}
// ---- short texts in a list, a box each: Enter goes to the next one (or adds it), ⌫ in an empty one takes it away, and
// several lines pasted into one become several. {label, values, min, max, letters, placeholder, add: the button's words,
// each(i): something in front of a box (a colour, a number), fix(line): what a pasted line becomes (its bullet taken off),
// hint: a line under them, or (n) => one for n filled in, from: the text box over them (a title, a question): Enter in it goes
// on to the first empty line}
// → .values() (the ones with something in them), .focus(), .err(text): what is wrong, in place of the hint until it changes
export function lsLines({ label, values = [], min = 1, max = 20, letters = 100, placeholder = "", add = "Add another", hint, each, fix = (x) => x.trim(), input, from }) {
  const box = mkEl("div", { class: "ls-lines", role: "group", "aria-label": label }), rows = () => [...box.children], inOf = (r) => r.querySelector("input"), under = mkEl("span", { class: "fm-hint" }), one = placeholder || label;
  const plus = fmBtn({ label: add, icon: "plus", ghost: true, small: true, run: () => { line("").focus(); tidy(); } });
  const say = (why) => { under.classList.toggle("bad", !!why); under.setAttribute("role", why ? "alert" : "none"); under.replaceChildren(...(why ? [icon("alert"), " ", why] : [(typeof hint === "function" ? hint(el.values().length) : hint) || ""])); };
  const changed = () => { say(""); if (input) input(el.values()); };
  const tidy = () => {
    const all = rows();
    all.forEach((r, i) => { inOf(r).setAttribute("aria-label", `${one} ${i + 1}`); r.querySelector(".ls-grip").setAttribute("aria-label", `Move ${one} ${i + 1}`); const x = r.querySelector(".ls-line-x"); x.disabled = all.length <= min; x.setAttribute("aria-label", `Take out ${one} ${i + 1}`); if (each) r.querySelector(".ls-line-n").replaceChildren(each(i)); });
    plus.hidden = all.length >= max;
    changed();
  };
  const drop = (r) => { const all = rows(), i = all.indexOf(r); if (all.length <= min) return; r.remove(); tidy(); inOf(rows()[Math.max(0, i - 1)]).focus(); };
  const line = (v, after = null) => {
    const i = mkEl("input", { type: "text", class: "fm-in", maxlength: String(letters), placeholder, autocomplete: "off", enterkeyhint: "next" });
    i.value = v;
    const r = mkEl("div", { class: "ls-line" }, each && mkEl("span", { class: "ls-line-n" }), mkEl("div", { class: "fm-box" }, i,
      mkEl("button", { type: "button", class: "icon-btn fm-in-b ls-line-x", ico: "x", tabindex: "-1", title: "Take it out", onclick: () => drop(r) })),
      mkEl("button", { type: "button", class: "icon-btn ls-grip", ico: "grip", title: "Drag to move (or focus it and use ↑ ↓)", "aria-label": "Move it" }));
    i.oninput = changed;
    i.onkeydown = (e) => {
      const all = rows(), at = all.indexOf(r);
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.isComposing) {
        if (all[at + 1]) { e.preventDefault(); inOf(all[at + 1]).focus(); } else if (i.value.trim() && all.length < max) { e.preventDefault(); line("").focus(); tidy(); }
      } else if (e.key === "Backspace" && !i.value && all.length > min) { e.preventDefault(); drop(r); }
    };
    i.onpaste = (e) => {
      const l = (e.clipboardData ? e.clipboardData.getData("text/plain") : "").split(/\r?\n/).map(fix).filter(Boolean);
      if (l.length < 2) return;
      e.preventDefault();
      let at = r, left = 0; // (the empty boxes under it are filled first; what finds no room is said)
      i.value = (i.value + l[0]).slice(0, letters);
      for (const x of l.slice(1)) {
        const v = x.slice(0, letters), next = at.nextElementSibling;
        if (next && !inOf(next).value) { inOf(next).value = v; at = next; } else if (rows().length < max) at = line(v, at).closest(".ls-line"); else left++;
      }
      tidy(); inOf(at).focus();
      if (left) say(`${left} more didn't fit`);
    };
    if (after) after.after(r); else box.append(r);
    return i;
  };
  const el = mkEl("div", { class: "fm-field" }, mkEl("span", { class: "fm-lab" }, label), box, mkEl("div", { class: "ls-lines-b" }, plus, under));
  el.values = () => rows().map((r) => inOf(r).value.trim()).filter(Boolean);
  el.err = (text) => { say(text || ""); return !text; };
  el.focus = () => { const l = rows().map(inOf); (l.find((x) => !x.value) || l[0]).focus(); };
  for (const v of values.length ? values : [""]) line(v);
  while (rows().length < min) line("");
  tidy();
  lsSort(box, { done: tidy, row: ":scope > .ls-line" });
  if (from) {
    from.setAttribute("enterkeyhint", "next");
    from.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.isComposing && (from.matches("textarea") || rows().some((r) => !inOf(r).value))) { e.preventDefault(); el.focus(); } });
  }
  return el;
}

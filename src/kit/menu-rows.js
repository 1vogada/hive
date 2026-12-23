import { isTouch, rangeFill, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { apart, mkEl } from "./el.js";
import { byKeys } from "./float.js";

// ---------- what a menu can hold ----------
// A menu's list (menu.js) is made of these; lv is the open menu (level) it is in.
//   "-"                               a line: a new part begins
//   {title, right}                    a small heading; right: a few words on its other side
//   {note, icon, tone}                a sentence, not an entry (tone "warn" | "bad")
//   {label, run}                      an entry. More about it:
//       icon    a UI icon (ui/icons.js); pic: () => an element instead (someone's picture); dot: a colour instead
//       hint    a second, quieter line     value  what it is set to now, on the right
//       by      who added it, when that isn't Hive ("Plugin: Dice"): its second line, in the quick switcher too
//       kbd     its shortcut               badge  a count
//       danger  red                        tip    a tooltip
//       off     why it can't be used now: greyed, the reason is its tooltip and shows on a click
//       busy    something is on its way    keep   the menu stays open and is drawn again
//       act     {label, icon, run, keep}: one more, small button at its right end (clear it, remove it...)
//       sub     () => items (or a promise of them), subHead, search: opens beside it (on a phone: over it)
//       id      its name: what prefs.menus hides or moves (menu-parts.js), and how the tests find it
//   {label, on, set(on)}              a switch: stays open
//   {label, check, run}               a tick box (with keep: several can be ticked)
//   {label, picked, run}              one choice of a few: a tick after the one that is on (near: true on another one: a long
//                                     list opens there when none is picked)
//   {label, range: {min, max, step, value, unit | fmt(v), def, input(v), change(v)}}   a slider (def: double-click)
//   {label, seg: [[value, label, icon]], value, pick(v)}       a few choices next to each other
//   {label, swatches: [[value, colour, name]], value, pick(v)} colours
//   {tiles: [entries]}                entries as tiles in one row, the icon over the name (the quick row)
//   {emojis: [...], pick(e), label, grid}                      emoji; pick returning true keeps the menu open
//   {fold: {title, open, set(open)}, items, danger}            a part with a header that opens and closes it
//   {el: () => element}               anything else
// run, set and pick may return a promise: the entry shows that it is busy, then the menu is drawn again.
const cls = (...a) => a.filter(Boolean).join(" ");
const spin = () => mkEl("span", { class: "mn-spin", "aria-hidden": "true" });
function face(it) {
  if (it.pic) return mkEl("span", { class: "mn-ico pic" }, it.pic());
  if (it.dot) return mkEl("span", { class: "mn-ico" }, mkEl("i", { class: "mn-dot", style: `background:${it.dot}` }));
  return it.icon ? mkEl("span", { class: "mn-ico" }, icon(it.icon)) : mkEl("span", { class: "mn-ico none" });
}
// what a click on an entry does, the same for a row and a tile
function act(b, it, lv, e) {
  if (it.off) return toast(it.off);
  if (it.busy || b.getAttribute("aria-busy") === "true") return null;
  if (it.sub) return lv.sub(b, it, byKeys()); // (opened by a key: on its first entry)
  const flips = it.on !== undefined, stays = flips || it.keep;
  if (!stays) { lv.close(!!(e && e.shiftKey)); return it.run(e); }
  const was = { on: it.on, check: it.check };
  const res = flips ? it.set(!it.on) : it.run(e);
  // (a menu given as a fixed list: the entry itself says what it is now; one given as a function asks again)
  if (flips) it.on = !it.on; else if (it.check !== undefined) it.check = !it.check;
  if (res && typeof res.then === "function") {
    b.setAttribute("aria-busy", "true"); b.classList.add("busy");
    return res.then((ok) => { if (ok === false) Object.assign(it, was); }, (e) => { console.error(e); Object.assign(it, was); toast(fbText(e)); }).finally(() => lv.redraw());
  }
  return lv.redraw();
}
const roleOf = (it) => (it.on !== undefined || it.check !== undefined ? "menuitemcheckbox" : it.picked !== undefined ? "menuitemradio" : "menuitem");
function wireItem(b, it, lv) {
  if (it.id) b.dataset.id = it.id;
  if (it.off) { b.setAttribute("aria-disabled", "true"); b.title = it.off; } else if (it.tip) b.title = it.tip;
  if (it.busy) b.setAttribute("aria-busy", "true");
  const st = it.on !== undefined ? it.on : it.check !== undefined ? it.check : it.picked;
  if (st !== undefined) b.setAttribute("aria-checked", String(!!st));
  if (it.sub) { b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false"); b._sub = it; }
  b.onclick = (e) => act(b, it, lv, e);
  return b;
}
function itemRow(it, lv) {
  const more = (it.by || it.hint) && mkEl("span", { class: "mn-h", text: it.by || it.hint });
  const b = mkEl("button", { type: "button", tabindex: "-1", role: roleOf(it), class: cls("mn-i", it.danger && "danger", it.off && "off", it.busy && "busy", it.picked && "on", it.near && "near", it.cls) },
    face(it), mkEl("span", { class: "mn-l" }, mkEl("span", { class: "mn-t", text: it.label }), more),
    it.value && mkEl("span", { class: "mn-v", text: it.value }),
    it.badge > 0 && mkEl("span", { class: "mn-badge", text: it.badge > 99 ? "99+" : String(it.badge) }),
    it.kbd && !isTouch && mkEl("kbd", { class: "mn-kbd", text: it.kbd }),
    it.busy ? spin() : it.on !== undefined ? mkEl("span", { class: "mn-sw" + (it.on ? " on" : "") })
      : it.check !== undefined ? mkEl("span", { class: "mn-box" + (it.check ? " on" : "") }, it.check && icon("check"))
        : it.picked ? mkEl("span", { class: "mn-tick" }, icon("check")) : it.sub ? mkEl("span", { class: "mn-go" }) : null);
  wireItem(b, it, lv);
  if (!it.act) return b;
  return mkEl("div", { class: "mn-two" }, b, wireItem(mkEl("button", { type: "button", tabindex: "-1", role: "menuitem", class: cls("icon-btn mn-x", it.act.danger && "danger"), ico: it.act.icon, "aria-label": it.act.label }), { ...it.act, tip: it.act.label }, lv));
}
function tileRow(it, lv) {
  const list = it.tiles.filter(Boolean);
  if (!list.length) return null;
  return mkEl("div", { class: "mn-tiles", role: "group", "aria-label": it.label || "Quick actions", style: `--n:${Math.min(5, list.length)}` },
    ...list.map((x) => wireItem(mkEl("button", { type: "button", tabindex: "-1", role: roleOf(x), title: [x.short && x.short !== x.label && x.label, x.hint].filter(Boolean).join(" · ") || null, "aria-label": [x.label, x.hint].filter(Boolean).join(", "),
      class: cls("mn-tile", x.danger && "danger", x.off && "off", x.on && "on") },
    face(x), mkEl("span", { class: "mn-tt", text: x.short || x.label }), x.badge > 0 && mkEl("span", { class: "mn-badge", text: x.badge > 99 ? "99+" : String(x.badge) })), x, lv)));
}
function rangeRow(it) {
  const o = it.range, say = o.fmt || ((v) => v + (o.unit || ""));
  const out = mkEl("output", { class: "mn-v" });
  const r = mkEl("input", { type: "range", class: "mn-slide", tabindex: "-1", min: String(o.min), max: String(o.max), step: String(o.step || 1), "aria-label": it.label });
  const show = () => { out.textContent = say(+r.value); r.setAttribute("aria-valuetext", out.textContent); rangeFill(r); };
  r.value = o.value;
  r.oninput = () => { show(); if (o.input) o.input(+r.value); };
  r.onchange = () => { if (o.change) o.change(+r.value); };
  if (o.def !== undefined) r.ondblclick = () => { r.value = o.def; r.oninput(); r.onchange(); };
  show();
  return mkEl("div", { class: "mn-range" }, mkEl("div", { class: "mn-rh" }, face(it), mkEl("span", { class: "mn-t", text: it.label }), out), r);
}
// the choices of a segmented row or a line of colours: picking one marks it here and leaves the menu open
function choices(it, lv, list, box) {
  const btns = list.map(([v, make]) => {
    const b = make(v === it.value);
    b.type = "button"; b.tabIndex = -1; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(v === it.value));
    b.onclick = () => {
      if (v === it.value) return;
      const was = it.value, res = it.pick(v);
      if (res === false) return;
      it.value = v;
      if (res && typeof res.then === "function") res.then((ok) => { if (ok === false) it.value = was; }, (e) => { console.error(e); it.value = was; toast(fbText(e)); }).finally(() => lv.redraw()); else lv.redraw();
    };
    return b;
  });
  box.append(...btns);
  return box;
}
const labelled = (it, box) => (it.label ? mkEl("div", { class: "mn-choice" }, mkEl("div", { class: "mn-rh" }, face(it), mkEl("span", { class: "mn-t", text: it.label }), it.right && mkEl("span", { class: "mn-v", text: it.right })), box) : mkEl("div", { class: "mn-choice" }, box));
function segRow(it, lv) {
  return labelled(it, choices(it, lv, it.seg.filter(Boolean).map(([v, label, ico, tip]) => [v, (on) => mkEl("button", { class: "mn-segb" + (on ? " on" : ""), title: tip || (label ? null : ""), "aria-label": tip || label },
    ico && icon(ico), label && mkEl("span", { text: label }))]), mkEl("div", { class: "mn-seg", role: "group", "aria-label": it.label || it.name || "" })));
}
function swatchRow(it, lv) {
  return labelled(it, choices(it, lv, it.swatches.map(([v, color, name]) => [v, (on) => mkEl("button", { class: "mn-sws" + (on ? " on" : ""), title: name, "aria-label": name, style: `--c:${color}` })]),
    mkEl("div", { class: "mn-swatches", role: "group", "aria-label": it.label || "Colour" })));
}
// how an emoji is drawn is not the kit's business (a server's own ones are pictures): ui/emoji-picker.js says it, setEmojiDraw
let emojiDraw = (b, e) => { b.textContent = e; };
export function setEmojiDraw(fn) { emojiDraw = fn; }
export const drawEmoji = (b, e) => emojiDraw(b, e);
function emojiRow(it, lv) {
  return mkEl("div", { class: "emojis" + (it.grid ? " grid" : ""), role: "group", "aria-label": it.label || "Emoji" }, ...it.emojis.map((e) => {
    const b = mkEl("button", { type: "button", tabindex: "-1", role: "menuitem", class: "mn-e" });
    if (e === "…") { b.append(icon("more")); b.title = "More emoji"; b.setAttribute("aria-label", b.title); b.classList.add("more"); } else emojiDraw(b, e);
    if (it.mine && e !== "…") { const on = it.mine.has(e); b.classList.toggle("on", on); b.setAttribute("role", "menuitemcheckbox"); b.setAttribute("aria-checked", String(on)); }
    b.onclick = () => { if (!it.pick(e)) lv.close(); };
    return b;
  }));
}
let foldSeq = 0;
function foldRow(it, lv) {
  const f = it.fold, id = "mnf" + ++foldSeq, list = it.items.filter(Boolean), n = list.filter((x) => x !== "-" && !x.title && !x.note).length;
  const box = mkEl("div", { class: "mn-fold-in", role: "group", id, "aria-labelledby": id + "h", hidden: !f.open }, ...drawRows(list, lv));
  const h = mkEl("button", { type: "button", tabindex: "-1", role: "menuitem", class: cls("mn-fold", it.danger && "danger"), id: id + "h", "aria-controls": id, "aria-expanded": String(!!f.open), "aria-label": `${f.title}, ${n} item${n === 1 ? "" : "s"}` },
    mkEl("span", { class: "mn-ico" }, mkEl("span", { class: "mn-chev" })), mkEl("span", { class: "mn-t", text: f.title }), mkEl("span", { class: "mn-v", text: String(n) }));
  // (save: false opens it without remembering that: a menu opened on one entry that is in here)
  h._fold = (open, save = true) => { h.setAttribute("aria-expanded", String(open)); box.hidden = !open; if (save && f.set) f.set(open); lv.grown(h, box); };
  h.onclick = () => h._fold(box.hidden);
  return mkEl("div", { class: "mn-part" }, h, box);
}
function noteRow(it) { return mkEl("div", { class: cls("mn-note", it.tone) }, it.icon && icon(it.icon), mkEl("span", { text: it.note })); }
function titleRow(it) { return mkEl("div", { class: "mn-title" }, mkEl("span", { text: it.title }), it.right && mkEl("span", { class: "mn-v", text: it.right })); }

function menuRow(it, lv) {
  if (it.el) return it.el(lv);
  if (it.fold) return foldRow(it, lv);
  if (it.tiles) return tileRow(it, lv);
  if (it.emojis) return emojiRow(it, lv);
  if (it.range) return rangeRow(it);
  if (it.seg) return segRow(it, lv);
  if (it.swatches) return swatchRow(it, lv);
  if (it.note) return noteRow(it);
  return itemRow(it, lv);
}
// a whole list, in groups: a "-" starts one with a line above it, a title one with a heading. What isn't there is left out,
// and so is a line with nothing on one side of it
export function drawRows(items, lv) {
  const out = [];
  let g = null, line = false;
  const group = (title) => { g = { line: line && out.length > 0, title, rows: [] }; line = false; out.push(g); };
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { line = true; g = null; continue; }
    if (it.title && !it.label) { group(it); continue; }
    const el = menuRow(it, lv);
    if (!el) continue;
    if (!g) group(null);
    // tiles and emoji stand on their own
    const bare = !!(it.tiles || it.emojis);
    if (g.rows.length && g.bare !== bare) group(null);
    g.bare = bare;
    g.rows.push(el);
  }
  return out.filter((x) => x.rows.length || (x.title && x.title.alone)).map((x) => mkEl("div", { class: cls("mn-g", x.line && "line", x.bare && "bare"), role: "group", "aria-label": x.title ? x.title.title : null },
    x.title && titleRow(x.title), mkEl("div", { class: "mn-gb" }, ...x.rows)));
}
// the top of a menu, what it is about: {title, sub, pic | icon, color, run, tip, side: [entries as small buttons]}
export function menuHead(h, lv) {
  const go = h.run && ((e) => { lv.close(); h.run(e); });
  const main = mkEl(go ? "button" : "div", { class: "mn-hd-main", ...(go ? { type: "button", tabindex: "-1", role: "menuitem", title: h.tip || null, onclick: go } : {}) },
    h.pic ? mkEl("span", { class: "mn-hd-pic" }, h.pic()) : h.icon && mkEl("span", { class: "mn-hd-pic sym", style: h.color ? `--c:${h.color}` : null }, icon(h.icon)),
    mkEl("span", { class: "mn-hd-text" }, mkEl("span", { class: "mn-hd-t", text: h.title }), h.sub && mkEl("span", { class: "mn-hd-s" }, apart(h.sub))));
  return mkEl("div", { class: "mn-head" }, main,
    ...(h.side || []).filter(Boolean).map((x) => wireItem(mkEl("button", { type: "button", tabindex: "-1", role: "menuitem", class: cls("icon-btn mn-hd-b", x.cls), ico: x.icon, "aria-label": x.label, title: x.label }), { ...x, tip: x.label }, lv)));
}

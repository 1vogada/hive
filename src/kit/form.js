import { copy, rangeFill, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon, iconText } from "../ui/icons.js";
import { mkEl } from "./el.js";
import { menuEl, menuJustOpened, openMenu } from "./menu.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";

// ---------- forms ----------
// What settings pages and windows are made of. Every builder gives back one element.
//   fmGroup({title, desc, icon, act, foot, id}, ...rows)   a titled card of rows. act: a button beside the title
//   fmRow(row)         one line: what it is on the left, its control on the right
//   fmSwitch({...row, on, set(on)})                        on or off; the whole row can be clicked
//   fmFlip({label, on, set(on)})                           the switch alone, for the end of a list's row (kit/list.js acts)
//   fmSelect({...row, options, value, set(v)})             a drop-down: [[value, label]] or {group, options}
//   fmSlider({...row, min, max, step, value, unit | show(v), live(v), set(v), def})   def: a small ↺ puts it back
//                                                          stops: [[value, "5 minutes"], ...] in place of min, max, step
//                                                          rest: 500: set only once it has been still for so many ms (what is
//                                                          sent to others: the arrow keys pass every step on the way)
//   fmPick({title, desc, options, value, set(v), look})    one of a few: "rows" (default), "cards", "seg", "chips", or "pics":
//                                                          cards with a picture (pic) across the top; size: [narrowest, height,
//                                                          how many stay side by side where it is narrow: 2]
//   fmTicks({title, desc, options, on, set(v, on), look})  any of a few: "rows" or "chips"
//   fmField({label, value, ...})                           text, a number, a date, a password, several lines
//   fmColor({...row, value, palette, set(v), live(v), def})   a colour: a few to click, and your own. hex: its #code beside it.
//                                                          auto: "Same as the accent", shown: () => "#hex": without a colour of
//                                                          its own it follows another one, ↺ goes back to that; .sync() after it changed
//   fmPicture({label, hint, src, shape, pick, clear, bare})   a picture with its preview; bare: only the picture, to click
//   fmFiles({label, hint, accept, many, big, add(files)})   a place to drop files on, or to click and choose them
//   fmNote({text, title, icon, tone, act})                 a sentence that stands out: tone "warn" | "bad" | "ok"
//   fmFacts([{label, value, copy, mono}])                  things to read, not to change (a long value stands under its name)
//   fmPoints([{icon, title, text, tone, ctl}])             what something does, point by point (instead of a paragraph)
//   fmQuote({pic | icon, who, when, text})                 what a window is about: a message, a task, as it was written
//   fmProgress({label})                                    how far it is: .set(part, text, tone)
//   fmCopy({value, label, say, mono})                      something to copy
//   fmBtn({label, icon, run, primary, danger, ghost, fb})  a button that shows how its work goes; fmBtns(...) a line of them.
//                                                          fb: its words for it ({busy: "Sending…", done: "Sent", fail: "Not sent"}).
//                                                          Without them it says nothing when run gives back a promise and that
//                                                          went well (a window that was closed, a page that opened), only what
//                                                          went wrong. An icon alone: aria is its name, tip its tooltip
//   fmKeys(["Ctrl", "K"])                                  keys to press, as key caps
//   fmMore({label, desc, value}, ...rows)                  what few people need: folded away. .say(text): what is set in it now
//   fmLive((again) => element)                             a part that draws itself again: call again() after a change
//   kit/choose.js: fmChoose (people, roles, channels...), fmEmoji, fmTri (allow or deny), fmWords    kit/when.js: fmWhen, fmDate, fmTime, fmAmount
// A row: {title, desc, icon | pic | color, badge, more, id, off, tone, cls, ...}   (color: a dot, for a role)
//   title  words, or an element with them. A glyph in front of words becomes one of Hive's icons ("🔒 Locked"), so what people
//          wrote themselves (a name, a role, a channel) comes as an element: mkEl("span", {text: name}). The same goes for a
//          pill's words (fmPill, badge) and for the label of a choice (fmPick, fmTicks)
//   desc   one line under the title. more: a longer explanation behind a small "?" (never a wall of text on the page)
//   ctl    its control, or several     value  what it is set to now     go  () => ...: the whole row opens something
//   sub    rows that belong to it (what only matters while it is on), one step in
//   off    why it can't be changed now: greyed, with the reason in place of desc
// set may give back a promise: the control waits for it, and goes back to what it was when it fails (or says false).
let kitN = 0;
export const kitId = () => "k" + ++kitN;
export const named = (...a) => a.filter(Boolean).join(" ");
const nodes = (...x) => x.flat(3).filter((n) => n != null && n !== false && n !== "");
const wordsOf = (x) => (typeof x === "string" ? x : (x && x.textContent) || ""); // (a title may be an element)
// the text fields, ticks and choices in root as one string: has anything been changed? (windows, the save bar)
export const fieldState = (root, not = null) => [...root.querySelectorAll("input, select, textarea")]
  .filter((f) => !(not && not.contains(f)) && f.type !== "file" && f.type !== "search").map((f) => (f.type === "checkbox" || f.type === "radio" ? (f.checked ? "1" : "0") : f.value)).join("\u0001");

export function fmPill(text, tone = "") { return mkEl("span", { class: named("fm-pill", tone), itext: typeof text === "string" ? text : null }, text && text.nodeType ? text : null); }
const pillOf = (b) => (!b ? null : b.nodeType ? b : typeof b === "string" ? fmPill(b) : fmPill(b.text, b.tone));
// a small "?" that shows and hides a longer explanation (more), and the paragraph itself; about: the title it stands beside
function helpOf(text, about) {
  const p = mkEl("p", { class: "fm-help", id: kitId(), hidden: true }, text);
  const b = mkEl("button", { type: "button", class: "fm-q", title: "More about this", "aria-label": `More about: ${wordsOf(about) || "this"}`, "aria-expanded": "false", "aria-controls": p.id, text: "?" });
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); p.hidden = !p.hidden; b.setAttribute("aria-expanded", String(!p.hidden)); };
  p.onclick = (e) => e.preventDefault(); // (it is inside the switch's label)
  return [b, p];
}
const faceOf = (o) => (o.pic ? mkEl("span", { class: "fm-ico pic" }, o.pic) : o.color ? mkEl("span", { class: "fm-ico dot" }, mkEl("i", { class: "fm-ch-dot", style: `background:${o.color}` })) : o.icon ? mkEl("span", { class: "fm-ico" }, icon(o.icon)) : null);

// ---- a line
export function fmRow(o) {
  const tid = o.tid || kitId(), did = kitId(), why = typeof o.off === "string" ? o.off : "", desc = why || o.desc, [q, help] = o.more ? helpOf(o.more, o.title) : [];
  const ctl = nodes(o.ctl), label = o.id && !o.sw, about = desc && mkEl("p", { class: "fm-d", id: did }, desc);
  const text = mkEl("div", { class: "fm-text" },
    mkEl("div", { class: "fm-th" }, mkEl(label ? "label" : "span", { class: "fm-t", id: tid, for: label ? o.id : null }, typeof o.title === "string" ? iconText(o.title) : o.title), pillOf(o.badge), q),
    about, help);
  const right = nodes(o.value !== undefined && o.value !== "" && mkEl("span", { class: "fm-v" }, String(o.value)), ctl, o.go && mkEl("span", { class: "fm-go", "aria-hidden": "true" }));
  const row = mkEl(o.go ? "button" : o.sw ? "label" : "div", { class: named("fm-row", ctl.some((x) => x.matches && x.matches(".fm-choose")) && "wide", about && about.textContent.length > 110 && "long", o.go && "go", o.sw && "sw", o.off && "off", o.tone, o.stack && "stack", o.cls), type: o.go ? "button" : null, for: o.sw || null, disabled: !!(o.go && o.off), onclick: o.go ? (e) => o.go(e) : null },
    faceOf(o), text, right.length > 0 && mkEl("div", { class: "fm-ctl" }, right));
  // the control says what it is and what it does (the row's own words; of several choices the group says it, not the first of them)
  const c = row.querySelector(".fm-ctl :is(fieldset, input, select, textarea)");
  if (c && c.type !== "hidden") { if (!label && !c.getAttribute("aria-label")) c.setAttribute("aria-labelledby", tid); if (desc) c.setAttribute("aria-describedby", did); }
  for (const x of ctl) if (x.named) x.named(wordsOf(o.title));
  if (o.sub === undefined) return row;
  return mkEl("div", { class: "fm-item" }, row, nodes(o.sub).length ? mkEl("div", { class: "fm-sub" }, nodes(o.sub)) : null);
}
// a control whose set (run) gives back a promise: it waits, and goes back when that failed. Nobody can use it meanwhile, so it
// loses the focus: it gets it back, or when the page was drawn again in between, the same control on the new one does.
// (whose focus it was is asked first: a set that opens a question has already taken it away)
function waits(c, box, run, back) {
  const had = c === document.activeElement, page = had && c.closest(".us-content, .dlg-body"), spot = page && focusSpot(page), dlg = page && page.closest("dialog"), r = run();
  if (!r || typeof r.then !== "function") { if (r === false) back(); return; }
  c.disabled = true; box.classList.add("busy");
  r.then((v) => { if (v === false) back(); }, (e) => { console.error(e); back(); toast(fbText(e)); }).finally(() => {
    c.disabled = false; box.classList.remove("busy");
    const a = document.activeElement, now = page && (page.isConnected ? page : dlg.querySelector(".us-content"));
    if (!had || (a && a !== document.body && a !== dlg)) return;
    if (c.isConnected) c.focus({ preventScroll: true }); else if (now) focusBack(now, spot);
  });
}
export function fmSwitch(o) {
  const c = mkEl("input", { type: "checkbox", role: "switch", class: "us-switch", id: o.id || kitId(), disabled: !!o.off });
  c.checked = !!o.on;
  const row = fmRow({ ...o, ctl: [o.ctl, c], sw: c.id }); // (a click anywhere on the row is one on the switch, not on the "?")
  c.onchange = () => { const on = c.checked; waits(c, row, () => o.set(on, c), () => { c.checked = !on; }); };
  return row;
}
export function fmFlip({ label, on, set, off, id }) {
  const c = mkEl("input", { type: "checkbox", role: "switch", class: "us-switch", id: id || kitId(), disabled: !!off, "aria-label": label }), l = mkEl("label", { class: "fm-flip", title: typeof off === "string" ? off : null }, c);
  c.checked = !!on;
  c.onchange = () => { const v = c.checked; waits(c, l, () => set(v, c), () => { c.checked = !v; }); };
  l.input = c;
  return l;
}
const optionsInto = (s, list) => { for (const x of list) { if (x.group) { const g = mkEl("optgroup", { label: x.group }); optionsInto(g, x.options); s.append(g); } else s.append(mkEl("option", { value: String(x[0]), text: x[1], disabled: !!x[2] })); } };
// the drop-down alone (in a field, a toolbar)
export function fmDrop({ options, value, set, id, label, off, cls }) {
  const s = mkEl("select", { id: id || kitId(), class: named("fm-select", cls), "aria-label": label, disabled: !!off });
  optionsInto(s, options);
  s.value = String(value);
  let was = s.value;
  s.onchange = () => { const v = s.value, from = was; was = v; waits(s, s, () => set && set(v, s), () => { s.value = was = from; }); };
  return s;
}
export function fmSelect(o) {
  const s = fmDrop({ ...o, label: null });
  return fmRow({ ...o, id: s.id, value: undefined, ctl: [s, o.ctl], cls: named("wide", o.cls) });
}
export function fmSlider(o) {
  if (o.stops) return stopSlider(o);
  const say = o.show || ((v) => v + (o.unit || "")), id = o.id || kitId();
  const r = mkEl("input", { type: "range", id, min: String(o.min), max: String(o.max), step: String(o.step || 1), class: "fm-range", disabled: !!o.off });
  const out = mkEl("output", { class: "fm-out", for: id, style: o.room ? `min-width:${o.room + 2}ch` : null }); // (room: letters. So the slider keeps its length while it moves)
  const back = o.def !== undefined && mkEl("button", { type: "button", class: "icon-btn fm-undo", ico: "undo", title: `Back to ${say(o.def)}`, "aria-label": `Back to ${say(o.def)}` });
  const paint = () => { const v = +r.value; out.textContent = say(v); r.setAttribute("aria-valuetext", say(v)); rangeFill(r); if (back) back.style.visibility = v === o.def || o.off ? "hidden" : ""; };
  r.value = String(o.value);
  let was = r.value, still = 0;
  const tell = () => { clearTimeout(still); still = 0; if (!o.set || r.value === was) return; const from = was; was = r.value; waits(r, row, () => o.set(+r.value), () => { r.value = was = from; r.oninput(); }); };
  r.oninput = () => { paint(); if (o.live) o.live(+r.value); };
  r.onchange = () => { if (!o.rest) return tell(); clearTimeout(still); still = setTimeout(tell, o.rest); };
  r.onblur = () => { if (still) tell(); };
  if (back) back.onclick = () => { r.value = String(o.def); r.oninput(); r.onchange(); r.focus(); };
  paint();
  const row = fmRow({ ...o, value: undefined, id, ctl: mkEl("div", { class: "fm-slide" }, back, r, out), cls: named("wide", o.cls) });
  return row;
}

// stops: [[value, "10 seconds"], ...]: a slider that jumps from one to the next, for amounts that don't grow evenly (a slow
// mode, how long until it is gone). A value that isn't one of them gets its place in between: value, set and live speak in values
function stopSlider(o) {
  const st = o.stops.some(([v]) => v === o.value) || o.value === undefined || o.value === null ? o.stops : [...o.stops, [o.value, o.show ? o.show(o.value) : String(o.value) + (o.unit || "")]].sort((a, b) => a[0] - b[0]);
  const at = (v) => Math.max(0, st.findIndex(([x]) => x === v)), of = (i) => st[i][0];
  return fmSlider({ ...o, stops: null, min: 0, max: st.length - 1, step: 1, value: at(o.value), def: o.def === undefined ? undefined : at(o.def), show: (i) => st[i][1],
    room: Math.max(...st.map((x) => x[1].length)), live: o.live && ((i) => o.live(of(i))), set: o.set && ((i) => o.set(of(i))), cls: named("stops", o.cls) });
}

// ---- a card of lines
export function fmGroup(o, ...rows) {
  if (typeof o === "string") o = { title: o };
  const act = o.act && (o.act.nodeType ? o.act : fmBtn({ small: true, ...o.act })), kids = nodes(rows), lvl = "h" + (o.level || 3);
  const [q, help] = o.more ? helpOf(o.more, o.title) : [];
  return mkEl("section", { class: named("fm-group", !o.title && !act && "untitled", o.cls), id: o.id },
    (o.title || act) && mkEl("div", { class: "fm-gh" }, o.title && mkEl(lvl, { class: "fm-h" }, o.icon && icon(o.icon), typeof o.title === "string" ? iconText(o.title) : o.title, pillOf(o.badge)), q, act),
    o.desc && mkEl("p", { class: "fm-gd" }, o.desc), help,
    kids.length > 0 && mkEl("div", { class: named("fm-card", o.bare && "bare") }, kids),
    o.foot && mkEl("p", { class: "fm-foot" }, o.foot));
}
export function fmMore(o, ...rows) {
  const now = mkEl("span", { class: "fm-v" }, o.value === undefined ? "" : String(o.value));
  const d = mkEl("details", { class: "fm-fold", open: !!o.open, id: o.id }, mkEl("summary", {}, faceOf(o), mkEl("span", { class: "fm-text" }, mkEl("span", { class: "fm-t" }, o.label), o.desc && mkEl("span", { class: "fm-d" }, o.desc)), pillOf(o.badge), now), mkEl("div", { class: "fm-fold-in" }, nodes(rows)));
  if (o.toggle) d.ontoggle = () => o.toggle(d.open);
  d.say = (text, tone = "") => { if (now.textContent !== text) now.textContent = text; now.className = named("fm-v", tone); };
  return d;
}

// ---- one of a few, any of a few. options: [[value, label, desc, icon]] or [{value, label, desc, icon, pic, color, badge, extra, off, tip, menu}]
//   menu   () => items: a ⋯ in its corner and a right-click with those (kit/menu-rows.js), as a list's rows have
const optOf = (x) => (Array.isArray(x) ? { value: x[0], label: x[1], desc: x[2], icon: x[3] } : x);
function dotsOf(l, x) {
  const at = (p) => openMenu(p, x.menu, { owner: l, label: wordsOf(x.label), align: "end" });
  l.oncontextmenu = (e) => { e.preventDefault(); if (!(menuEl && menuJustOpened())) at({ x: e.clientX, y: e.clientY }); };
  return mkEl("button", { type: "button", class: "icon-btn fm-dots", ico: "more", title: "More", "aria-label": `More: ${wordsOf(x.label)}`, "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => { e.preventDefault(); e.stopPropagation(); at(e.currentTarget); } });
}
const optName = (x) => (x.badge ? [mkEl("span", {}, x.label), pillOf(x.badge)] : x.label);   // (the room between the two belongs to the words: a mark on the next line starts where they do)
export function fmPick({ title, desc, more, options, value, set, look = "rows", size, cls, id, label, off }) {
  const name = kitId(), did = desc && kitId(), [q, help] = more ? helpOf(more, title) : [];
  const fs = mkEl("fieldset", { class: named("fm-pick", look, cls), id, "aria-describedby": did, "aria-label": title ? null : label, disabled: !!off },
    title && mkEl("legend", { class: "fm-h" }, title, q), desc && mkEl("p", { class: "fm-gd", id: did }, desc), help);
  const box = mkEl("div", { class: look === "rows" ? "fm-card fm-opts" : "fm-opts", style: size ? `--pic-w:${size[0]}px;--pic-h:${size[1]}px${size[2] ? `;--pic-n:${size[2]}` : ""}` : null });
  // kept: the choice that counts, the one to go back to. While one is on its way (busy) the next one waits (next, only the
  // last that was picked), so what shows in the end is what was saved
  let kept = null, busy = false, next = null;
  const paint = () => { for (const l of box.children) l.classList.toggle("on", l.querySelector("input").checked); };
  const back = (r) => { if (next) return; if (kept) kept.checked = true; else r.checked = false; paint(); };
  const tell = (x, r) => {
    const v = set && set(x.value, r);
    if (!v || typeof v.then !== "function") { if (v === false) back(r); else kept = r; return; }
    busy = true; box.classList.add("busy");
    v.then((yes) => { if (yes === false) back(r); else kept = r; }, (e) => { console.error(e); back(r); toast(fbText(e)); }).finally(() => { const n = next; busy = false; next = null; box.classList.remove("busy"); if (n && n[1] !== kept) tell(...n); });
  };
  for (const x of options.map(optOf)) {
    const r = mkEl("input", { type: "radio", name, value: String(x.value), disabled: !!x.off, "aria-label": x.menu || x.extra ? wordsOf(x.label) : null });
    r.checked = x.value === value;
    if (r.checked) kept = r;
    r.onchange = () => { if (!r.checked) return; paint(); if (busy) next = [x, r]; else tell(x, r); };
    const words = mkEl("span", { class: "fm-text" }, mkEl("span", { class: "fm-t" }, look === "seg" && x.icon ? [icon(x.icon), " "] : null, optName(x)), (x.off || x.desc) && mkEl("span", { class: "fm-d" }, x.off || x.desc));
    const l = mkEl("label", { class: named("fm-opt", x.off && "off", x.cls), title: x.tip }, r, look === "seg" ? null : look === "pics" ? mkEl("span", { class: "fm-top", "aria-hidden": "true" }, x.pic, mkEl("span", { class: "fm-yes" }, icon("check"))) : faceOf(x), words, x.extra);
    if (x.menu) l.append(dotsOf(l, x));
    box.append(l);
  }
  paint();
  fs.append(box);
  return fs;
}
export function fmTicks({ title, desc, options, on, set, look = "rows", cls, id, label, off }) {
  const has = (v) => (on instanceof Set ? on.has(v) : [].concat(on || []).includes(v)), did = desc && kitId();
  const fs = mkEl("fieldset", { class: named("fm-pick ticks", look, cls), id, "aria-describedby": did, "aria-label": title ? null : label, disabled: !!off }, title && mkEl("legend", { class: "fm-h" }, title), desc && mkEl("p", { class: "fm-gd", id: did }, desc));
  const box = mkEl("div", { class: look === "rows" ? "fm-card fm-opts" : "fm-opts" });
  for (const x of options.map(optOf)) {
    const c = mkEl("input", { type: "checkbox", value: String(x.value), disabled: !!x.off });
    c.checked = has(x.value);
    const l = mkEl("label", { class: named("fm-opt", x.off && "off", c.checked && "on", x.cls), title: x.tip }, c, faceOf(x), mkEl("span", { class: "fm-text" }, mkEl("span", { class: "fm-t" }, optName(x)), (x.off || x.desc) && mkEl("span", { class: "fm-d" }, x.off || x.desc)), x.extra);
    c.onchange = () => { const v = c.checked; l.classList.toggle("on", v); waits(c, l, () => set && set(x.value, v, c), () => { c.checked = !v; l.classList.toggle("on", !v); }); };
    box.append(l);
  }
  fs.append(box);
  return fs;
}
// one tick box with its words (in a window: "Also delete their messages")
export function fmTick(o) {
  const c = mkEl("input", { type: "checkbox", id: o.id || kitId(), disabled: !!o.off });
  c.checked = !!o.on;
  c.onchange = () => { if (o.set) o.set(c.checked, c); };
  const l = mkEl("label", { class: named("fm-tick", o.off && "off", o.cls) }, c, mkEl("span", { class: "fm-text" }, mkEl("span", { class: "fm-t", id: o.tid }, o.title), ((typeof o.off === "string" && o.off) || o.desc) && mkEl("span", { class: "fm-d" }, (typeof o.off === "string" && o.off) || o.desc)));
  l.input = c;
  return l;
}

// ---- text. fmField({label, value, type, ...}) → an element with .input, .value and .err(text)
//   type    "text" | "password" (with an eye; it says when Caps Lock is on) | "search" | "number" (min, max, step) | "date" | "time" | "datetime-local" | "url"
//   rows    several lines (it grows with what is in it, up to max rows)
//   over    more than max can be typed or pasted: nothing is cut off, .ok() says by how much it is too long
//   hint    a line under it     optional  says so beside the label     placeholder, max (letters: a counter near the end)
//   icon, before, after   an icon or a few letters inside the box ("#", "@", "px"); emoji: a button that adds one (true, or the
//           server whose own emoji are in it: without one it is the open server's)
//   tool    {icon, label, run(button, el)}: another small button in the box
//   ready   ["Spam", "Insults"]: ready answers as small buttons under the box: a click adds one to what is there, one more
//           click takes it out again
//   front   something in front of the box (an emoji to pick, a picture, a grip); back: a small button after it (take this line away)
//   input(v), set(v)   while typing; when done     check(v)  → why it isn't right ("" when it is), shown under it
//   live(v) → words about what is in it now, in place of the hint ("It will be #big-plans"); "" for the hint. .again() after something else changed them
//   label: null and aria: the box alone, for a window that asks one thing
export function fmField(o) {
  const id = o.id || kitId(), hid = kitId(), rows = o.rows || 0, pw = o.type === "password", num = o.type === "number";
  const i = rows ? mkEl("textarea", { rows: String(rows), class: "fm-in" }) : mkEl("input", { type: o.type || "text", class: "fm-in" });
  for (const [k, v] of Object.entries({ id, placeholder: o.placeholder, "aria-label": o.label ? null : o.aria, name: o.name, autocomplete: o.autocomplete || "off", inputmode: o.inputmode || (num ? "numeric" : null), enterkeyhint: o.enter, min: o.min, max: num || /date|time/.test(o.type || "") ? o.max : null, step: o.step, spellcheck: o.spellcheck === false ? "false" : null, list: o.list }))
    if (v != null) i.setAttribute(k, String(v));
  const limit = num || /date|time/.test(o.type || "") ? 0 : o.max || 0;
  if (limit && !o.over) i.maxLength = limit;
  if (o.off) i.disabled = true;
  if (o.readonly) i.readOnly = true;
  i.value = o.value === undefined || o.value === null ? "" : String(o.value);
  const hint = mkEl("span", { class: "fm-hint", id: hid }, o.hint || ""), count = mkEl("span", { class: "fm-count", "aria-hidden": "true" });
  const under = mkEl("div", { class: "fm-under" }, hint, count), tail = [], whose = wordsOf(o.label) || o.aria || "", about = (words) => (whose ? `${words}: ${whose}` : words); // (several boxes in one window: whose button is it)
  const eye = pw && mkEl("button", { type: "button", class: "icon-btn fm-in-b", ico: "eye", title: "Show", "aria-label": about("Show what is typed"), "aria-pressed": "false" });
  if (eye) { eye.onclick = () => { const on = i.type === "password"; i.type = on ? "text" : "password"; eye.replaceChildren(icon(on ? "eye-off" : "eye")); eye.title = on ? "Hide" : "Show"; eye.setAttribute("aria-pressed", String(on)); i.focus(); }; tail.push(eye); }
  if (num && !o.plain) {
    const step = (d) => { const s = +(o.step || 1); i.value = String(Math.max(o.min === undefined ? -Infinity : +o.min, Math.min(o.max === undefined ? Infinity : +o.max, (+i.value || 0) + d * s))); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); };
    tail.push(mkEl("button", { type: "button", class: "icon-btn fm-in-b", tabindex: "-1", ico: "minus", "aria-label": "Less", disabled: !!o.off, onclick: () => step(-1) }), mkEl("button", { type: "button", class: "icon-btn fm-in-b", tabindex: "-1", ico: "plus", "aria-label": "More", disabled: !!o.off, onclick: () => step(1) }));
  }
  if (o.emoji) {
    const b = mkEl("button", { type: "button", class: "icon-btn fm-in-b", ico: "smile", title: "Emoji", "aria-label": about("Add an emoji"), "aria-haspopup": "dialog", disabled: !!o.off });
    b.onclick = () => openEmojiPicker(b, { more: true, ta: i, s: o.emoji === true ? undefined : o.emoji, pick: (e) => { const a = i.selectionStart === null ? i.value.length : i.selectionStart, z = i.selectionEnd === null ? a : i.selectionEnd; if (limit && !o.over && i.value.length - (z - a) + e.length > limit) return; i.setRangeText(e, a, z, "end"); i.dispatchEvent(new Event("input", { bubbles: true })); } }); // (one that would be too long stays out, like letters do)
    tail.push(b);
  }
  if (o.tool) tail.push(mkEl("button", { type: "button", class: "icon-btn fm-in-b", ico: o.tool.icon, title: o.tool.label, "aria-label": o.tool.label, "aria-haspopup": "dialog", disabled: !!o.off, onclick: (e) => o.tool.run(e.currentTarget, el) }));
  const box = mkEl("div", { class: named("fm-box", rows && "tall", o.mono && "mono") }, o.icon && mkEl("span", { class: "fm-in-i" }, icon(o.icon)), o.before && mkEl("span", { class: "fm-in-t" }, o.before), i, o.after && mkEl("span", { class: "fm-in-t" }, o.after), tail);
  box.onpointerdown = (e) => { if (e.target === box || e.target.closest(".fm-in-i, .fm-in-t")) { e.preventDefault(); i.focus(); } };
  const said = () => i.value.split(/\s*,\s*/).filter(Boolean), is = (x) => (y) => x.toLowerCase() === y.toLowerCase();
  const ready = o.ready && !o.off && mkEl("div", { class: "fm-ready", role: "group", "aria-label": "Ready answers" }, o.ready.map((x) => mkEl("button", { type: "button", onclick: () => { const l = said(), to = (l.some(is(x)) ? l.filter((y) => !is(x)(y)) : [...l, x]).join(", "); if (!limit || to.length <= limit) el.put(to); } }, x)));
  const line = o.front || o.back ? mkEl("div", { class: "fm-line" }, o.front, box, o.back) : box;
  const el = mkEl("div", { class: named("fm-field", o.cls) }, o.label && mkEl("label", { class: "fm-lab", for: id }, o.label, o.optional && [" ", mkEl("span", { class: "fm-opt-l", text: "optional" })]), line, ready, under);
  let bad = "", caps = false;
  const tell = () => hint.replaceChildren(...(bad ? [icon("alert"), " ", bad] : caps ? [icon("up"), " Caps Lock is on"] : nodes((o.live && o.live(i.value)) || o.hint)));
  const paint = () => {
    if (ready) { const l = said(); for (const b of ready.children) b.setAttribute("aria-pressed", String(l.some(is(b.textContent)))); }
    const left = limit - i.value.length;
    count.textContent = limit && (o.count || left <= Math.max(10, limit * 0.2)) ? `${i.value.length}/${limit}` : "";
    count.classList.toggle("near", !!limit && left <= 0);
    under.hidden = !hint.textContent && !count.textContent;
  };
  el.input = i;
  el.again = () => { tell(); paint(); };
  Object.defineProperty(el, "value", { get: () => i.value, set: (v) => { i.value = v; el.again(); } });
  el.put = (v) => { i.value = v; for (const t of ["input", "change"]) i.dispatchEvent(new Event(t, { bubbles: true })); }; // (as if it was typed)
  // why it isn't right, in place of the hint, until it is typed in again; "" takes it away. Gives back whether it is fine
  el.err = (text) => {
    bad = text || "";
    tell();
    el.classList.toggle("bad", !!bad);
    if (bad) i.setAttribute("aria-invalid", "true"); else i.removeAttribute("aria-invalid");
    hint.setAttribute("role", bad ? "alert" : "none");
    paint();
    return !bad;
  };
  const tooLong = () => { const n = o.over ? i.value.length - limit : 0; return n > 0 ? (n === 1 ? "One letter too many" : `${n.toLocaleString("en")} letters too many`) : ""; };
  el.ok = () => { const ok = el.err((o.check && o.check(i.value)) || tooLong()); if (!ok) i.focus(); return ok; };
  i.setAttribute("aria-describedby", hid);
  i.addEventListener("input", () => { if (bad) el.err(""); else el.again(); if (o.input) o.input(i.value, el); });
  if (o.set) i.addEventListener("change", () => o.set(i.value, el));
  if (pw) {
    const lock = (on) => { if (on !== caps) { caps = on; tell(); paint(); } };
    for (const t of ["keydown", "keyup"]) i.addEventListener(t, (e) => { if (e.getModifierState) lock(e.getModifierState("CapsLock")); });
    i.addEventListener("blur", () => lock(false));
  }
  el.again();
  return el;
}
// a control with its name above it, for what fmField doesn't make (a drop-down in a form, a list of chips)
export function fmLabel(o, ...ctl) {
  const c = nodes(ctl), id = kitId(), one = c.length === 1 && c[0].matches && c[0].matches("select, input, textarea") ? c[0] : null;
  if (one && !one.id) one.id = kitId();
  for (const x of c) if (x.named) x.named(wordsOf(o.label));
  return mkEl("div", { class: named("fm-field", o.cls), role: one ? null : "group", "aria-labelledby": one ? null : id }, mkEl(one ? "label" : "span", { class: "fm-lab", id, for: one ? one.id : null }, o.label, o.optional && [" ", mkEl("span", { class: "fm-opt-l", text: "optional" })]), c, o.hint && mkEl("div", { class: "fm-under" }, mkEl("span", { class: "fm-hint" }, o.hint)));
}
export const fmCols = (...f) => mkEl("div", { class: "fm-cols" }, nodes(f)); // fields side by side while there is room

// ---- a colour. palette: ["#hex", ...] or [["#hex", "Blue"], ...] (its name, for the tooltip and a screen reader); value
// null: none (def says what that means: "Same as the theme")
export function fmColor(o) {
  const id = o.id || kitId(), pal = (o.palette || []).map((c) => (Array.isArray(c) ? c : [c, c]));
  let v = o.value || "";
  const well = mkEl("input", { type: "color", id, class: named("fm-well", pal.length > 0 && "fm-any"), disabled: !!o.off, title: "Your own colour", "aria-label": `${o.title}: your own colour` });
  const hex = o.hex && mkEl("input", { type: "text", class: "fm-hex", maxlength: "7", autocomplete: "off", spellcheck: "false", disabled: !!o.off, "aria-label": `${o.title} as a #code` });
  const back = o.auto && mkEl("button", { type: "button", class: "icon-btn fm-undo", ico: "undo", title: "Back to: " + o.auto, "aria-label": `${o.title}, back to: ${o.auto}`, disabled: !!o.off });
  const box = mkEl("div", { class: "fm-colors", role: "group", "aria-label": o.title }, back);
  const paint = () => {
    const now = v || (o.shown && o.shown()) || "";
    let own = !!v && pal.length > 0;
    for (const b of box.querySelectorAll(".fm-sw")) { const on = (b.dataset.v || "").toLowerCase() === v.toLowerCase(); if (on) own = false; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }
    well.classList.toggle("on", own); // (one that isn't in the palette)
    if (now) well.value = now;
    well.classList.toggle("none", !v);
    if (hex && document.activeElement !== hex) { hex.value = now; hex.classList.toggle("none", !v); hex.removeAttribute("aria-invalid"); }
    if (back) { back.hidden = !v || !!o.off; if (!o.off) row.querySelector(".fm-d").textContent = v ? "Your own colour" : o.auto; }
  };
  const pick = (c) => { v = c; paint(); if (o.live) o.live(c || null); if (o.set) o.set(c || null); };
  if (o.def) box.append(mkEl("button", { type: "button", class: "fm-sw none", "data-v": "", title: o.def, "aria-label": o.def, disabled: !!o.off, onclick: () => pick("") }));
  for (const [c, name] of pal) box.append(mkEl("button", { type: "button", class: "fm-sw", "data-v": c, style: `--c:${c}`, title: name, "aria-label": name, disabled: !!o.off, onclick: () => pick(c) }));
  well.oninput = () => { v = well.value; paint(); if (o.live) o.live(v); };
  well.onchange = () => { v = well.value; if (o.set) o.set(v); };
  if (back) back.onclick = () => { pick(""); well.focus({ preventScroll: true }); };
  if (hex) {
    const code = () => { const m = /^#?([0-9a-f]{6})$/i.exec(hex.value.trim()); return m && "#" + m[1].toLowerCase(); };
    hex.oninput = () => { const c = code(); if (c) { hex.removeAttribute("aria-invalid"); v = c; paint(); if (o.live) o.live(c); } else hex.setAttribute("aria-invalid", "true"); };
    hex.onchange = () => { const c = code(); if (c && o.set) o.set(c); };
    hex.onblur = paint;
  }
  box.append(...nodes(well, hex));
  const row = fmRow({ ...o, desc: o.auto || o.desc, value: undefined, ctl: box, cls: named(pal.length > 0 && "wide", "colors", o.cls) }); // (without a palette it fits beside its name, on a phone too)
  row.sync = paint;
  paint();
  return row;
}
// ---- a picture and its preview. shape "round" | "square" | "wide"; src: what shows now ("" for none; make: () => an
// element instead: initials, or a picture that has to be decrypted first, with on: true while there is one); pick(): choose
// another; clear(): take it away
// bare: the picture alone, as one button, where it stands in a card of its own (a banner, an icon): a click picks one, or
// asks "Change" or "Remove" in a small menu when there is one
export function fmPicture({ label, hint, src, make, on = !!src, shape = "round", pick, clear, bare, off, cls }) {
  const now = src ? mkEl("img", { src, alt: "" }) : make ? make() : mkEl("span", { class: "fm-pic-none" }, icon("image")), asks = bare && on && clear;
  const ask = (b) => openMenu(b, [{ label: "Change picture…", icon: "upload", run: () => { pick(b); } }, { label: "Remove it", icon: "trash", danger: true, run: () => { clear(); } }], { label });
  const b = mkEl("button", { type: "button", class: named("fm-pic", shape, bare && "bare", bare && cls), disabled: !!off, title: on ? "Change picture" : "Choose a picture", "aria-label": `${label}: ${on ? "change" : "choose"} picture`, "aria-haspopup": asks ? "menu" : null, onclick: (e) => { if (asks) ask(e.currentTarget); else pick(e.currentTarget); } }, now, mkEl("span", { class: "fm-pic-o" }, icon("edit")));
  if (bare) return b;
  return mkEl("div", { class: named("fm-picture", shape, cls) }, b, mkEl("div", { class: "fm-text" }, mkEl("span", { class: "fm-t" }, label), hint && mkEl("span", { class: "fm-d" }, hint),
    mkEl("div", { class: "fm-btns" }, fmBtn({ label: on ? "Change…" : "Upload…", aria: `${on ? "Change" : "Upload"}: ${label}`, icon: "upload", small: true, off, run: () => { pick(b); } }), on && clear && fmBtn({ label: "Remove", aria: `Remove: ${label}`, ghost: true, small: true, off, run: () => { clear(); } }))));
}

// ---- files: a place to drop them on, or to click and choose them. add(list) gets them, one unless many.
//   accept  "image/*,video/*"     big  tall, while the files are what a window is about and there are none yet (toggle its class)
//   .from(root)   files dropped or pasted anywhere in root (a whole window) come here too
export function fmFiles({ label, hint, icon: ic = "upload", accept, many, big, add, id, cls }) {
  const pick = mkEl("input", { type: "file", accept, multiple: !!many });
  const el = mkEl("button", { type: "button", id, class: named("fm-files", big && "big", cls), onclick: () => pick.click() }, icon(ic), mkEl("span", { class: "fm-text" }, mkEl("span", { class: "fm-t" }, label), hint && mkEl("span", { class: "fm-d" }, hint)));
  const take = (list) => { const l = [...(list || [])].slice(0, many ? undefined : 1); if (l.length) add(l); return l.length > 0; }, has = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  pick.onchange = () => { take(pick.files); pick.value = ""; };
  el.from = (root) => {
    let deep = 0;
    const over = (on) => { if (!on) deep = 0; el.classList.toggle("over", on); };
    root.addEventListener("dragenter", (e) => { if (has(e)) { e.preventDefault(); deep++; over(true); } });
    root.addEventListener("dragover", (e) => { if (has(e)) e.preventDefault(); });
    root.addEventListener("dragleave", (e) => { if (has(e) && --deep <= 0) over(false); });
    root.addEventListener("drop", (e) => { if (has(e)) { e.preventDefault(); over(false); take(e.dataTransfer.files); } });
    root.addEventListener("paste", (e) => { if (e.clipboardData && take(e.clipboardData.files)) e.preventDefault(); });
    return el;
  };
  return el;
}

// ---- words and buttons
export const fmText = (text, cls = "") => mkEl("p", { class: named("fm-p", cls) }, text);
// what something does, point by point, each with its icon: instead of a paragraph. [{icon, title, text, tone}]
export const fmPoints = (list) => mkEl("ul", { class: "fm-points" }, list.filter(Boolean).map((x) => mkEl("li", {}, mkEl("span", { class: named("fm-point-i", x.tone) }, icon(x.icon)), mkEl("div", { class: "fm-text" }, x.title && mkEl("b", {}, x.title), x.text && mkEl("span", {}, x.text)), x.ctl)));
// keys to press together, as key caps
export const fmKeys = (keys) => mkEl("span", { class: "fm-keys" }, keys.map((k) => mkEl("kbd", {}, k)));
// how far something is: .set(part, text, tone), part 0 to 1, or null while nobody knows how much there is; tone "bad" |
// "warn" | "ok": the bar's colour (how full, how strong)
export function fmProgress({ label, text = "" } = {}) {
  const fill = mkEl("i", {}), bar = mkEl("div", { class: "fm-bar", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100" }, fill), out = mkEl("span", { class: "fm-hint", role: "status" }, text);
  const el = mkEl("div", { class: "fm-progress" }, bar, out);
  el.set = (part, say, tone = "") => {
    bar.className = named("fm-bar", tone, part === null && "wait");
    if (part === null) { bar.removeAttribute("aria-valuenow"); fill.style.width = ""; } else { const n = Math.round(Math.max(0, Math.min(1, part)) * 100); bar.setAttribute("aria-valuenow", String(n)); fill.style.width = n + "%"; }
    if (say !== undefined) out.textContent = say;
  };
  el.set(null);
  return el;
}
// a message, a task...: what the window it is in is about. A long text is cut after a few lines
export const fmQuote = (o) => mkEl("blockquote", { class: named("fm-quote", o.cls) }, o.pic ? mkEl("span", { class: "fm-quote-i pic" }, o.pic) : o.icon && mkEl("span", { class: "fm-quote-i" }, icon(o.icon)),
  mkEl("div", { class: "fm-text" }, (o.who || o.when) && mkEl("div", { class: "fm-quote-h" }, o.who && mkEl("b", {}, o.who), o.when && mkEl("span", {}, o.when)), mkEl("p", {}, o.text)));
const NOTE_ICON = { warn: "warn", bad: "alert", ok: "check", "": "info" };
export function fmNote(o) {
  if (typeof o === "string") o = { text: o };
  return mkEl("div", { class: named("fm-note", o.tone, o.cls), role: o.tone === "bad" ? "alert" : "note", id: o.id }, icon(o.icon || NOTE_ICON[o.tone || ""]), mkEl("div", { class: "fm-text" }, o.title && mkEl("b", {}, o.title), o.text && mkEl("span", {}, o.text), nodes(o.body)), o.act && (o.act.nodeType ? o.act : fmBtn({ small: true, ...o.act })));
}
export function fmBtn(o) {
  const b = mkEl("button", { type: "button", id: o.id, class: named(o.primary && "primary", o.danger && (o.primary ? "danger-fill" : "us-danger"), o.ghost && "ghost", o.small && "small-btn", !o.label && "ico-only", "fm-btn", o.cls), title: (typeof o.off === "string" && o.off) || o.tip, disabled: !!o.off, "aria-label": o.aria, "data-fb": o.fbKey });
  if (o.icon) b.append(icon(o.icon), o.label ? " " : "");
  if (o.label) b.append(o.label);
  b.onclick = (e) => {
    if (b.getAttribute("aria-busy") === "true") return;
    const had = b === document.activeElement, r = o.run(e, b);
    if (r && typeof r.then === "function" && o.fb !== false) withFeedback(b, () => r, { ...(o.fb || { quiet: true }), had });
  };
  return b;
}
export const fmBtns = (...b) => mkEl("div", { class: "fm-btns" }, nodes(b));
// copies value; the button says so. say: a toast as well ("Invite link copied"); about: what it copies, for a screen reader
export function fmCopyBtn({ value, label = "Copy", say, small, primary, icon: ic = "copy", about = "" }) {
  let t = 0;
  const b = mkEl("button", { type: "button", class: named("fm-btn", small && "small-btn", primary && "primary") });
  const paint = (done) => { const w = done ? "Copied" : label || "Copy"; b.replaceChildren(icon(done ? "check" : ic), ...(label ? [" " + w] : [])); if (!label || about) b.setAttribute("aria-label", about ? `${w}: ${about}` : w); };
  b.onclick = async () => { if (!(await copy(typeof value === "function" ? value() : value, say || "Copied"))) return; paint(true); clearTimeout(t); t = setTimeout(() => paint(false), 1600); };
  b.named = (words) => { if (!about) { about = words; paint(false); } }; // (its row says what it copies)
  paint(false);
  return b;
}
export function fmCopy(o) {
  const code = mkEl("code", { class: named("fm-code", o.cls), tabindex: "0", text: o.value || "…" });
  const b = fmCopyBtn({ value: o.value, say: o.say, label: o.btn === undefined ? "Copy" : o.btn, about: wordsOf(o.label) }), line = mkEl("div", { class: "fm-copy" }, code, b);
  line.named = b.named;
  return o.label ? mkEl("div", { class: "fm-field" }, mkEl("span", { class: "fm-lab" }, o.label), line, o.hint && mkEl("div", { class: "fm-under" }, mkEl("span", { class: "fm-hint" }, o.hint))) : line;
}
export const fmFacts = (list) => mkEl("dl", { class: "fm-facts" }, list.filter(Boolean).map((f) => mkEl("div", {}, mkEl("dt", {}, f.icon && icon(f.icon), f.label), mkEl("dd", { class: f.mono ? "mono" : "" }, f.value, f.copy && fmCopyBtn({ value: f.copy === true ? f.value : f.copy, label: "", small: true, about: wordsOf(f.label) })))));
// a sample of what a setting does, in a frame of its own
export const fmPreview = (...kids) => { const p = mkEl("div", { class: "fm-preview", inert: true }, nodes(kids)); emojify(p); return p; };

// ---- drawn again: the control that has the focus in what is about to be replaced, and the same one afterwards (the nth of
// its kind, if it still says the same: ids are new on every draw). What the settings search just pointed at (.set-flash)
// stays marked too
const CTL_SEL = "button, input, select, textarea, summary, a[href], [role=button], [role=link]";
// a button that takes something away, closes or saves: the focus never lands on one by itself, Enter may still be held
const takesAway = (b) => b.matches(".danger, .us-danger, .danger-fill, .fm-chip-x, .us-close, .dlg-x, .save-bar *") || /^(delete|remove|clear|take|leave|revoke|reset|block|ban|kick|unpin|discard|empty|log out|sign out|turn (off|down)|close|transfer|back to)\b/i.test((b.getAttribute("aria-label") || b.textContent).trim());
const ctlSays = (el) => { // (its name alone: what stands under it may say "on" now)
  const l = el.labels && el.labels[0];
  return el.tagName + "|" + (el.type || "") + "|" + (el.getAttribute("aria-label") || (l && (l.querySelector(".fm-t") || l).textContent) || el.textContent);
};
export function focusSpot(content) {
  if (!content) return null;
  const a = document.activeElement, lit = content.querySelector(".set-flash"), on = !!a && content.contains(a) && a.matches(CTL_SEL);
  if (!on && !lit) return null;
  return { i: on ? [...content.querySelectorAll(CTL_SEL)].indexOf(a) : -1, says: on ? ctlSays(a) : null, lit: lit && { tag: lit.tagName, i: [...content.querySelectorAll(lit.tagName)].indexOf(lit), on: lit === a } };
}
export function focusBack(content, spot) {
  const l = spot.lit, x = l && content.querySelectorAll(l.tag)[l.i];
  if (x) { x.classList.add("set-flash"); setTimeout(() => x.classList.remove("set-flash"), 1500); if (l.on) { x.tabIndex = -1; x.focus({ preventScroll: true }); } }
  if (spot.says === null) return;
  const list = [...content.querySelectorAll(CTL_SEL)], at = list[spot.i], far = (x) => Math.abs(list.indexOf(x) - spot.i);
  const near = (fits) => list.filter((x) => !x.disabled && fits(x)).sort((a, b) => far(a) - far(b)).find((x) => x.getClientRects().length > 0 && getComputedStyle(x).visibility === "visible");
  // (gone, with its row: the nearest button there is now that takes nothing away, else the nearest thing to set)
  const el = at && ctlSays(at) === spot.says ? at : near((x) => ctlSays(x) === spot.says) || near((x) => x.tagName === "BUTTON" && !takesAway(x)) || near((x) => x.matches("select, [type=checkbox], [type=radio], [type=range]"));
  // (none at all: what the page is called, or the box it is in, so that the keys still go there)
  const to = el && !el.disabled ? el : content.querySelector("h2[tabindex]") || content.closest("[tabindex='-1']");
  if (to) to.focus({ preventScroll: true });
}
// the same in the chat: who ticks a box or votes with the keys, or stands on a message, goes on from there when it is drawn
// again, and from the one after it when it is gone. const back = msgSpot(log); … drawn again …; back(). Not after a click: a
// space typed next would press it once more. (log._keys: what a chat with the keyboard is made of, chat/row-keys.js wireChat)
export function msgSpot(log) {
  const a = document.activeElement, k = log._keys, row = k && a && log.contains(a) && a.matches(":focus-visible") ? k.rowOf(a) : null, spot = row && row !== a && focusSpot(row);
  if (!row) return () => {};
  const all = k.rows(), i = all.indexOf(row), near = [...all.slice(i, i + 5), ...all.slice(Math.max(0, i - 4), i).reverse()].map(k.id);
  return () => {
    if (a.isConnected) return;
    const l = k.rows(), now = near.reduce((had, id) => had || l.find((x) => k.id(x) === id), null);
    if (now && spot && k.id(now) === near[0]) focusBack(now, spot);
    if (now && !now.contains(document.activeElement)) k.go(now);
  };
}
// a part of a page that draws itself again after a change: fmLive((again) => element). The focus stays where it was
export function fmLive(make) {
  let el = null;
  const again = () => {
    const old = el, spot = old && focusSpot(old);
    el = make(again);
    if (old) { old.replaceWith(el); if (spot) focusBack(el, spot); }
    return el;
  };
  return again();
}

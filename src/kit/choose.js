import { isTouch, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "./el.js";
import { drawEmoji } from "./menu-rows.js";
import { openPop } from "./menu.js";
import { fmRow, kitId, named } from "./form.js";
import { lsPick } from "./list.js";
import { dialogBox } from "./dialog.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";

// ---------- choosing ----------
//   fmChoose({items, value, set(v), none, many})   people, roles, channels, places: looks like a drop-down, opens a list
//                       with a search box and pictures (ui/choosers.js makes the items)
//   pickBox({title, sub, icon, items, many, ok})    the same list in a window of its own → what was picked
//   fmEmoji({label, value, set(e), none})          one emoji, as a button
//   fmTri({...row, value, set(v), base})           allow (1), deny (-1), or neither (0): a permission in one place
//   fmWords({label, values, set(list), max})       short words someone types, each as a chip (alert words, tags)
// Like every control: in a row (fmRow({title, ctl: fmChoose(...)})) or under its name (fmLabel({label}, fmChoose(...))).
// Each has .value, and .put(v) to change it without calling set. A set that fails or says false puts it back.
// a hidden field with what is chosen: so a window or the save bar sees that something changed (kit/form.js fieldState)
const memo = (v) => mkEl("input", { type: "hidden", value: String(v) });
// (told after set: a page that keeps what was changed in a draft of its own looks there)
const changed = (m, v) => { m.value = String(v); m.dispatchEvent(new Event("change", { bubbles: true })); };
// r: what set gave back for the change from was to now; put(v) shows another value again. One that fails goes back to the last
// value that was saved, also when the next change was already on its way
function tries(el, r, was, now, put) {
  if (r === false) return put(was);
  if (!r || typeof r.then !== "function") return null;
  const q = el._tries || (el._tries = { n: 0, saved: was }), mine = (q.last = {});
  q.n++; el.classList.add("busy");
  return r.then((v) => v !== false, (e) => { console.error(e); toast(fbText(e)); return false; }).then((ok) => {
    if (ok) q.saved = now; else if (q.last === mine) put(q.saved);
    if (!--q.n) { el._tries = null; el.classList.remove("busy"); }
  });
}

// ---- one, or several, of a longer list
//   items   lsPick's [{value, label, sub, pic, icon, color, group, words, off}], or () => those: asked each time it opens.
//           tag: what tells two with the same name apart (a person's #id): it shows beside the name when there are two
//   none    the words for "nothing" ("Nobody", "No role"): value ""       empty   lsEmpty's words when there is nothing to pick
//   hold    what it says while nothing is chosen yet ("Pick a channel")   label   its name for a screen reader (a row gives its own)
//   many    several: value is a list; each shows as a chip with a ✕ (of very many the first ones, and a button for the rest).
//           max: at most that many; add: the words of the button
const CHIPS = 20;
const plainName = (t) => String(t).normalize("NFKC").replace(/[\p{C}\p{Z}]/gu, "").toLowerCase(); // (letters nobody sees don't make another name of it)
export function fmChoose(o) {
  const list = () => (typeof o.items === "function" ? o.items() : o.items).filter(Boolean);
  const many = !!o.many, m = memo("");
  let whole = false, shows = null; // (every chip shows, however many; the open list, while there is one)
  let v = many ? [...(o.value || [])] : o.value === undefined || o.value === null ? "" : o.value, name = o.label || "";
  const find = (x, all = list()) => all.find((it) => it.value === x);
  const words = (it, all) => [mkEl("span", { class: "fm-ch-t" }, it.label), it.tag && all.some((x) => x.value !== it.value && plainName(x.label) === plainName(it.label)) && mkEl("span", { class: "fm-ch-s" }, it.tag)];
  const face = (it) => (it.pic ? mkEl("span", { class: "fm-ch-pic" }, it.pic()) : it.color ? mkEl("i", { class: "fm-ch-dot", style: `background:${it.color}` }) : it.icon ? icon(it.icon) : null);
  const el = mkEl(many ? "div" : "button", { class: named("fm-choose", many && "many", o.cls), id: o.id || kitId(), ...(many ? { role: "group" } : { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", disabled: !!o.off }), title: typeof o.off === "string" ? o.off : null });
  // (one button for as long as this lives: the list it opened gives it the focus back)
  const plus = many && !o.off && mkEl("button", { type: "button", class: "fm-chip fm-chip-add", ico: "plus", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => open(plus) }, o.add || "Add");
  const paint = () => {
    const all = list();
    m.value = many ? v.join("\u0002") : v;
    if (!many) {
      const it = v === "" ? null : find(v, all);
      el.replaceChildren(...[it && face(it), ...(it ? words(it, all) : [mkEl("span", { class: "fm-ch-t" + (v === "" && o.none ? "" : " none") }, v === "" ? o.none || o.hold || "Pick one" : o.gone || "Not there any more")]), m].filter(Boolean));
      if (!o.off) el.title = (it && typeof it.sub === "string" && it.tag && it.sub) || "";
      el.setAttribute("aria-label", named(name && name + ":", it ? it.label : o.none || o.hold || "nothing chosen"));
    } else {
      el.setAttribute("aria-label", name || "Chosen");
      const few = whole || v.length <= CHIPS + 4 ? v.length : CHIPS;
      el.replaceChildren(...v.slice(0, few).map((x) => { const it = find(x, all) || { label: o.gone || "Not there any more", icon: "x" }; return mkEl("span", { class: "fm-chip", title: (it.tag && it.sub) || null }, face(it), words(it, all), !o.off && mkEl("button", { type: "button", class: "icon-btn fm-chip-x", ico: "x", title: "Take out", "aria-label": `Take out ${it.label}`, onclick: (e) => { const i = v.indexOf(x); e.stopPropagation(); change(v.filter((y) => y !== x)); const l = el.querySelectorAll(".fm-chip-x"), next = l[i] || l[i - 1] || plus; if (next) next.focus(); } })); }),
        ...(few === v.length ? [] : [mkEl("button", { type: "button", class: "fm-chip fm-chip-rest", ico: "chevdown", onclick: () => { whole = true; paint(); const b = el.querySelectorAll(".fm-chip-x")[few]; if (b) b.focus({ preventScroll: true }); } }, `Show ${v.length - few} more`)]),
        ...(!plus || (o.max && v.length >= o.max) ? [] : [plus]), m);
    }
    emojify(el);
  };
  const change = (to) => {
    const was = v;
    if (many && to.length > v.length) whole = true; // (who was just added is the last one)
    v = to; paint();
    if (o.set) tries(el, o.set(many ? [...v] : v), was, to, (x) => {
      v = x; paint(); changed(m, m.value);
      if (shows) { shows.on.clear(); for (const y of v) shows.on.add(y); shows.list.draw(); } // (what was ticked in the open list and didn't work)
    });
    changed(m, m.value);
  };
  const open = (b) => {
    const all = list(), on = many ? new Set(v) : null;
    openPop(many ? el : b, (lv) => {
      const p = lsPick({ on, search: o.search === undefined ? (all.length > 7 ? "Search" : false) : o.search, label: name || "Pick one", empty: o.empty, items: [!many && o.none && { value: "", label: o.none, icon: "minus", on: v === "" }, ...all.map((it) => ({ ...it, on: !many && it.value === v }))].filter(Boolean),
        pick: (it) => {
          if (!many) { lv.close(); if (it.value !== v) change(it.value); return; }
          if (on.has(it.value)) on.delete(it.value); else if (o.max && on.size >= o.max) { toast(`At most ${o.max}`); return; } else on.add(it.value);
          change([...v.filter((x) => on.has(x)), ...[...on].filter((x) => !v.includes(x))]);
        } });
      p.style.setProperty("--w", el.offsetWidth + "px");
      if (many) shows = { on, list: p };
      return p;
    }, { label: name || "Pick one", cls: "mn-pick", btn: b, focus: (lv) => { const p = lv.el.querySelector(".ls-pick"); return p && (!isTouch || !p.querySelector("input")) ? p.input : null; },
      // (as many as it takes were picked: its button is gone, the last chip is what is left)
      onclose: () => { shows = null; const a = document.activeElement, l = el.querySelectorAll(".fm-chip-x"); if (many && el.isConnected && !plus.isConnected && l.length && (!a || a === document.body || a.tagName === "DIALOG")) l[l.length - 1].focus({ preventScroll: true }); } });
  };
  if (!many) {
    el.onclick = () => open(el);
    el.onkeydown = (e) => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); open(el); } }; // (it looks like a drop-down, so the arrow keys open it too)
  } else el.addEventListener("click", (e) => { if (e.target === el && plus && plus.isConnected) plus.click(); });
  el.named = (x) => { if (!o.label) { name = x; paint(); } }; // (its row or its label says what it is called)
  Object.defineProperty(el, "value", { get: () => (many ? [...v] : v) });
  el.put = (x) => { v = many ? [...x] : x; paint(); };
  paint();
  return el;
}

// a window to pick from a list. One: gives its value the moment it is clicked; many: a list, with a button (ok). null on Cancel
//   items, empty, max as above     on   what is ticked to begin with     search  the words in the search box
//   run(value)   work while the window stays open (as in ui/dialogs.js ask)     extra   something under the list
export function pickBox({ id, title, sub, icon: ic = "list", pic, items, many = false, on = [], max = 0, ok = "Done", search = "Search", empty, run = null, fb, extra, size = "sm", need = true }) {
  const set = new Set(on), words = () => (max ? `${set.size} of ${max} chosen` : set.size ? `${set.size} chosen` : "");
  const count = mkEl("span", { class: "fm-say dlg-l", role: "status" }, many ? words() : ""), list = (typeof items === "function" ? items() : items).filter(Boolean);
  const p = lsPick({ on: many ? set : null, search: list.length > 7 || !many ? search : false, label: title, empty, items: list, pick: (it) => {
    if (!many) { if (run) { const r = run(it.value); if (r && r.then) { p.classList.add("busy"); r.then((x) => { if (x !== false) w.close(it.value); }, (e) => { console.error(e); w.say(fbText(e, "")); }).finally(() => p.classList.remove("busy")); return; } if (r === false) return; } w.close(it.value); return; }
    if (set.has(it.value)) set.delete(it.value); else if (max && set.size >= max) { toast(`At most ${max}`); return; } else set.add(it.value);
    count.textContent = words(); w.ready(!need || set.size > 0, "Pick at least one");
  } });
  const w = dialogBox({ id, title, sub, icon: ic, pic, size, cls: "dlg-pick", body: [p, extra], focus: isTouch ? "none" : p.input,
    acts: many ? [count, { label: "Cancel", close: true }, { label: ok, primary: true, fb, off: need && !set.size ? "Pick at least one" : "", run: () => (run ? run([...set]) : true) }] : [] });
  return w.done.then((v) => (v === null || v === false ? null : many ? [...set] : v));
}

// ---- one emoji. none: the words for taking it away (in its picker, and as a small ✕ beside it when it isn't in a line with
// a text box); hold: the icon while there is none; size "lg" in a window's head
// A standard one: a server's own emoji would be a word everywhere else (own: true offers those too)
export function fmEmoji({ label = "Emoji", value = "", set, none, hold = "smile", off, title, cls, own = false }) {
  const m = memo(value), b = mkEl("button", { type: "button", class: "fm-emoji-b", "aria-haspopup": "dialog", "aria-expanded": "false", disabled: !!off });
  const x = none && mkEl("button", { type: "button", class: "icon-btn fm-emoji-x", ico: "x", title: none, "aria-label": none, onclick: () => { to(""); b.focus(); } });
  const el = mkEl("span", { class: named("fm-emoji", cls) }, b, x, m);
  let v = value || "";
  const paint = () => { b.replaceChildren(); if (v) drawEmoji(b, v); else b.append(icon(hold)); b.classList.toggle("none", !v); b.title = v ? "Change" : "Pick an emoji"; b.setAttribute("aria-label", `${label}: ${v || "none"}`); if (x) x.hidden = !v || !!off; m.value = v; emojify(b); };
  const to = (e) => { const was = v; v = e; paint(); if (set) tries(el, set(v), was, e, (x) => { v = x; paint(); changed(m, v); }); changed(m, v); };
  b.onclick = () => openEmojiPicker(b, { title: title || label, pick: to, own, none: none && v ? { label: none, run: () => to("") } : null });
  Object.defineProperty(el, "value", { get: () => v });
  el.put = (e) => { v = e || ""; paint(); };
  paint();
  return el;
}

// ---- allow, deny or neither: a line with three small buttons. base: what "neither" comes to here (true, false, or words);
// it stands beside the buttons as long as neither is chosen
const TRI = [[-1, "x", "Deny"], [0, "minus", "Not set here"], [1, "check", "Allow"]];
export function fmTri(o) {
  const n = kitId(), box = mkEl("span", { class: "fm-tri", role: "radiogroup", "aria-label": o.title });
  const say = o.base === undefined ? "" : typeof o.base === "string" ? o.base : o.base ? "allowed" : "not allowed";
  const base = mkEl("span", { class: "fm-v", "aria-hidden": "true" });
  let v = o.value || 0;
  const paint = () => { for (const l of box.children) l.classList.toggle("on", +l.dataset.v === v); base.textContent = v || !say ? "" : say[0].toUpperCase() + say.slice(1); };
  for (const [x, ic, tip] of TRI) {
    const words = x ? tip : tip + (say ? `: ${say}` : ""), r = mkEl("input", { type: "radio", name: n, value: String(x), "aria-label": words, disabled: !!o.off });
    r.checked = x === v;
    r.onchange = () => { const was = v; v = x; paint(); if (o.set) tries(box, o.set(v), was, x, (y) => { v = y; for (const q of box.querySelectorAll("input")) q.checked = +q.value === v; paint(); }); };
    box.append(mkEl("label", { class: ["", "no", "", "yes"][x + 2] || null, "data-v": String(x), title: words }, r, icon(ic)));
  }
  paint();
  const row = fmRow({ ...o, value: undefined, ctl: [o.ctl, base, box], cls: named("tri", o.cls) });
  row.tri = box;
  return row;
}

// ---- short words, each as a chip: typed and Enter (or a comma, the + in the box, or several lines pasted); ⌫ in the empty box
// takes the last one out. fix(word) → the word as it is kept, "" when it can't be one
// A word that is still in the box counts too once something else on the same page or in the same window is used (its main
// button...), not when that is left: Esc, ✕, Cancel, another page, another window
export function fmWords({ label, hint, values = [], max = 50, letters = 60, hold = "Type a word", set, fix = (w) => w.trim(), off }) {
  const id = kitId(), hid = kitId(), m = memo(""), i = mkEl("input", { type: "text", id, class: "fm-in", maxLength: letters, placeholder: hold, autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "enter", disabled: !!off, "aria-describedby": hid });
  const box = mkEl("div", { class: "fm-box fm-words" }), note = mkEl("span", { class: "fm-hint", id: hid });
  const plus = mkEl("button", { type: "button", class: "icon-btn fm-in-b", ico: "plus", title: "Add it (Enter)", "aria-label": "Add this word", hidden: true, onclick: () => { add(i.value); i.focus(); } });
  let v = [...values];
  const paint = () => {
    m.value = v.join("\u0002");
    for (const c of [...box.querySelectorAll(".fm-chip")]) c.remove();
    i.before(...v.map((w) => mkEl("span", { class: "fm-chip" }, mkEl("span", { class: "fm-ch-t" }, w), !off && mkEl("button", { type: "button", class: "icon-btn fm-chip-x", ico: "x", title: "Take out", "aria-label": `Take out ${w}`, onclick: () => { to(v.filter((x) => x !== w)); i.focus(); } }))));
    note.textContent = v.length >= max ? `That's all ${max}. Take one out first` : typeof hint === "string" ? hint : "";
    i.hidden = v.length >= max; if (i.hidden) i.value = "";
    typed(); emojify(box);
  };
  const typed = () => { plus.hidden = !i.value.trim(); };
  const to = (list) => { const was = v; v = list; paint(); if (set) tries(box, set([...v]), was, list, (x) => { v = x; paint(); changed(m, m.value); }); changed(m, m.value); };
  const add = (text) => { const got = text.split(/[\n,;]+/).map(fix).filter(Boolean), next = [...v]; for (const w of got) if (next.length < max && !next.some((x) => x.toLowerCase() === w.toLowerCase())) next.push(w); i.value = ""; typed(); if (next.length !== v.length) to(next); };
  i.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) add(i.value); // (and on to the window's main button)
    else if ((e.key === "Enter" || e.key === ",") && (i.value.trim() || e.key === ",")) { e.preventDefault(); e.stopPropagation(); add(i.value); }
    else if (e.key === "Backspace" && !i.value && v.length) { e.preventDefault(); to(v.slice(0, -1)); }
  };
  i.onpaste = (e) => { const t = (e.clipboardData && e.clipboardData.getData("text")) || ""; if (!/[\n,;]/.test(t)) return; e.preventDefault(); add(i.value + t); };
  i.addEventListener("input", (e) => { if (!e.isComposing && /[,;]/.test(i.value)) add(i.value); else typed(); }); // (a phone's keyboard doesn't say which key it was)
  // (what is used next: where the focus goes, or what is being pressed: not everything takes the focus)
  i.onblur = (e) => {
    const home = i.value.trim() && el.closest(".us-content, .dlg-form, .mf-panel"), next = home && (e.relatedTarget || [...home.querySelectorAll(":active")].pop());
    if (!next || !home.contains(next) || next.closest(".dlg-head")) return;
    const b = next.closest("button"); if (!(b && b._act && b._act.close)) add(i.value);
  };
  box.onpointerdown = (e) => { if (e.target === box) { e.preventDefault(); i.focus(); } };
  box.append(i, plus, m); paint();
  const el = mkEl("div", { class: "fm-field" }, label && mkEl("label", { class: "fm-lab", for: id }, label), box, mkEl("div", { class: "fm-under" }, note));
  el.input = i;
  Object.defineProperty(el, "value", { get: () => [...v] });
  el.put = (list) => { v = [...list]; paint(); };
  return el;
}

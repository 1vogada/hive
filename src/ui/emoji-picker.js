import { P } from "../shared/governance.js";
import { FALLBACK_EMOJI } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify, emojiGlyph, lastSign } from "./emoji-packs.js";
import { icon } from "./icons.js";
import { mkEl } from "../kit/el.js";
import { menuAsSheet, openPop } from "../kit/menu.js";
import { fmKeys, fmNote } from "../kit/form.js";
import { lsEmpty, lsFind } from "../kit/list.js";
import { iCan } from "../server/governance.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { cur, serverPic } from "../render/render.js";
import {
  EMOJI_GROUPS, emojiGroups, emojiNames, loadEmojiData, recentEmoji, rememberEmoji, setSkinTone, SKIN_NAMES, skinTone,
  withTone,
} from "./emoji-data.js";
import { quickRow } from "./quick-reactions.js";
import { loadShortcodes, shortcodesWanted } from "./shortcodes.js";
import { emojiCodeOf } from "./emoji-hover.js";
import { putText } from "../composer/suggest.js";
import { CEMO_ONE, cemoFill, cemoGlyph, cemoPickItems, cemoPlain, cemoTok } from "../server/emoji.js";

// ---------- the emoji picker ----------
// openEmojiPicker(at, o): every emoji, in a pop-up by what was clicked, a sheet on a phone (kit/menu.js openPop).
//   at   {x, y}, the button it belongs to, or null (a phone)
//   o    title    what it is for: "React", "Channel icon"
//        pick(e)  takes it: an emoji, or the token of one of the server's own
//        keep     several can be taken: a click leaves it open, Enter takes one and closes it, Shift+Enter leaves it open
//        more     a click or Enter takes one and closes it, with Shift it stays open (reactions)
//        ta       the text box it writes to: it has the focus afterwards. On a phone the sheet covers it, so with keep its
//                 text stands at the bottom, with a button that takes the last thing back
//        s        whose own emoji are in it (the open server's). own: false leaves them out (where only a standard one can
//                 be kept: a channel's icon, a tag)
//        none     {label, run}: a line under the search box that takes away the one there is now
//        side, align   where it goes (kit/float.js placeFloat)
// Keys: letters search, wherever the focus is. ↓ goes from the search box into the emoji; the arrows, Home, End and the page
// keys walk through all of them, ↑ on the first line goes back. One is always marked: the one Enter takes, big at the bottom
// with its name.
// Nearly two thousand buttons are a lot of work. Every line has the same height, so the place of each emoji is known
// beforehand, and a few lines at a time are made when they come near. Opening asks the page for no measure: that would lay
// all of it out once more.
const PK_LINES = 3, PK_HEAD = 30, PK_WIDE = 392; // lines made together; px of a heading (.pk-h); px of the pop-up

export function openEmojiPicker(at, { title = "Emoji", pick, keep = false, more = keep, ta = null, s = cur(), own = true, none = null, side = "bottom", align = "start" }) {
  const phone = menuAsSheet(), cell = phone ? 44 : 36;
  const glyph = (u) => cemoGlyph(u, s) || emojiGlyph(u, S.emoji, true); // (never a box: see canDraw)
  const fits = () => Math.max(5, Math.floor((phone ? innerWidth - 20 : Math.min(PK_WIDE, innerWidth - 16) - 30) / cell)); // (without its edges and the scroll bar)
  let lv = null, cols = fits(), secs = [], blocks = [], words = [], failed = false, tone = skinTone();
  let here = { x: 0, i: 0 }, wish = 0, marked = null; // the marked one: which part, which in it; the column ↑ and ↓ keep to; its button
  let top = 0, high = phone ? 360 : 310; // px: where it is scrolled to and what is in view (about, until it is on the page)

  // ---- its parts, top to bottom
  const find = lsFind({ label: title === "React" ? "Search emoji to react with" : "Search emoji", input: () => { draw(); tell(); } });
  const skin = mkEl("button", { type: "button", class: "icon-btn pk-skin", "aria-haspopup": "true", "aria-expanded": "false" });
  const bar = mkEl("div", { class: "pk-tabs", role: "toolbar", "aria-label": "Groups" }), note = mkEl("div", { class: "pk-note" }), body = mkEl("div", { class: "pk-body" });
  const big = mkEl("span", { class: "pk-big" }), nameEl = mkEl("b", {}), codeEl = mkEl("span", {}), said = mkEl("span", { class: "pk-said" });
  const foot = !phone ? mkEl("div", { class: "pk-foot", "aria-hidden": "true" }, big, mkEl("span", { class: "pk-name" }, nameEl, codeEl), more && mkEl("span", { class: "pk-hint" }, fmKeys(keep ? ["Shift", "Enter"] : ["Shift"]), "keeps it open"))
    : ta && keep && mkEl("div", { class: "pk-foot" }, said, mkEl("button", { type: "button", class: "icon-btn", ico: "backspace", title: "Take the last one back", "aria-label": "Take the last one back", onclick: () => { eraseLast(ta); written(); } }));
  const live = mkEl("span", { class: "fm-heard", role: "status" });
  const el = mkEl("div", { class: "pk", tabindex: "-1", style: `--cell:${cell}px`, "data-es": S.emoji }, mkEl("div", { class: "pk-top" }, find, skin),
    none && mkEl("button", { type: "button", class: "pk-none", onclick: () => { lv.close(); none.run(); } }, icon("x"), none.label), bar, note, body, foot, live);

  // ---- what is in it: [{key, label, pic, items}]
  const parts = () => {
    const mine = own ? cemoPickItems(s) : [], hits = words.length ? emojiFound(words, mine) : [], rec = recentEmoji();
    if (words.length) return hits.length ? [{ key: "hits", label: `${hits.length} emoji`, items: hits }] : [];
    const groups = emojiGroups || (failed ? [{ label: "Emoji", icon: "smile", items: FALLBACK_EMOJI.map((u) => ({ u })) }] : EMOJI_GROUPS.map(([, label, ic]) => ({ label, icon: ic, items: [] })));
    return [mine.length > 0 && { key: "own", label: s.name || "This server", pic: () => serverPic(s), items: mine },
      { key: "recent", label: rec.length ? "Recently used" : "Frequently used", pic: () => icon("history"), items: (rec.length ? rec : quickRow(s).filter((u) => !cemoTok(u))).map((u) => ({ u })) },
      ...groups.map((g, i) => ({ key: (failed ? "few" : "g") + i, label: g.label, pic: () => icon(g.icon), items: g.items }))].filter(Boolean);
  };
  // again: the same ones once more (another skin tone, their names have come): nothing moves
  function draw(again = false) {
    look();
    const had = body.contains(document.activeElement), wait = !emojiGroups && !failed, step = PK_LINES * cols;
    words = find.input.value.trim().toLowerCase().replace(/:/g, " ").split(/\s+/).filter(Boolean); // (":sob:" works too)
    const all = parts();
    secs = all.filter((x) => x.items.length); blocks = [];
    let y = 0;
    secs.forEach((x, n) => {
      x.top = y; y += PK_HEAD;
      for (let i = 0; i < x.items.length; i += step) { const items = x.items.slice(i, i + step), h = Math.ceil(items.length / cols) * cell; blocks.push({ x: n, from: i, items, top: y, h, el: null }); y += h; }
      x.el = mkEl("div", { class: "pk-sec", role: "group", "aria-label": x.label, style: `height:${y - x.top}px` });
    });
    el.style.setProperty("--cols", String(cols));
    body.replaceChildren(...secs.map((x) => x.el), ...(wait ? [pkWait(cols * 4)] : secs.length ? [] : [nothing()]));
    note.replaceChildren(...(failed && !words.length ? [fmNote({ tone: "warn", text: "The full list didn't load. These are some to go on with.", act: { label: "Try again", run: load } })] : []));
    if (!words.length) drawBar(all);
    bar.hidden = words.length > 0;
    if (!again && top) body.scrollTop = top = 0;
    const same = again && secs[here.x] && secs[here.x].items[here.i];
    if (!same) wish = 0;
    near();
    mark(same ? here.x : 0, same ? here.i : 0, had);
    ahead(); spy();
  }
  const nothing = () => {
    const typed = find.input.value.trim().slice(0, 40), may = own && !!s && !s.dm && !!s.g && !s.g.deleted && iCan(s, P.MANAGE_EMOJI);
    if (failed) return lsEmpty({ small: true, icon: "alert", title: "The full list didn't load", text: "Without it there is nothing to search in.", act: { label: "Try again", small: true, run: load } });
    return lsEmpty({ small: true, icon: "search", title: `No emoji for “${typed}”`, text: "Try another word: cat, sad, food, flag.",
      act: [{ label: "Clear the search", small: true, run: () => { find.input.value = ""; find.input.oninput(); if (!phone) find.input.focus(); } }, may && { label: "Add your own", small: true, run: () => { lv.close(); openServerSettings(s, "emoji"); } }] });
  };

  // ---- making the lines: what is in view at once, then a screen and a half either way, bit by bit
  const fill = (b) => {
    const x = secs[b.x], next = blocks.slice(blocks.indexOf(b) + 1).find((y) => y.el && y.x === b.x);
    if (!x.el.firstChild) { x.el.append(mkEl("div", { class: "pk-h", "aria-hidden": "true" }, x.label)); if (x.key === "own") emojify(x.el); }
    b.el = mkEl("div", { class: "pk-grid", style: `top:${b.top - x.top}px` }, b.items.map((it) => pkCell(withTone(it, tone), it, glyph)));
    x.el.insertBefore(b.el, next ? next.el : null);
  };
  const look = () => { if (el.isConnected) { top = body.scrollTop; high = body.clientHeight; } };
  const missing = (room) => (b) => !b.el && b.top - PK_HEAD < top + high + room && b.top + b.h > top - room;
  const near = () => { for (const b of blocks.filter(missing(0))) fill(b); };
  let aheadT = 0, tellT = 0;
  const ahead = () => { clearTimeout(aheadT); aheadT = setTimeout(() => { look(); const b = el.isConnected && blocks.find(missing(high * 1.5)); if (b) { fill(b); ahead(); } }, 20); };

  // ---- the marked one
  function mark(x, i, focus = false) {
    if (marked) { marked.classList.remove("at"); marked.tabIndex = -1; }
    const b = blocks.find((y) => y.x === x && i >= y.from && i < y.from + y.items.length);
    if (b && !b.el) fill(b);
    here = { x, i }; marked = b ? b.el.children[i - b.from] : null;
    show(marked ? marked.dataset.e : "");
    if (!marked) return;
    marked.classList.add("at"); marked.tabIndex = 0;
    if (!focus) return;
    // into view, the first line together with its heading (by hand: scrollIntoView would put it under the heading)
    const line = Math.floor(i / cols), y = secs[x].top + PK_HEAD + line * cell;
    if (y - PK_HEAD < body.scrollTop) body.scrollTop = y - PK_HEAD; else if (y + cell > body.scrollTop + body.clientHeight) body.scrollTop = y + cell + 4 - body.clientHeight;
    marked.focus({ preventScroll: true });
  }
  // one line up or down from here, over the headings; false: there is none
  const stepLine = (d) => {
    const n = secs[here.x].items.length, line = Math.floor(here.i / cols), last = Math.floor((n - 1) / cols);
    if (d > 0 ? line < last : line > 0) { here = { x: here.x, i: Math.min(n - 1, (line + d) * cols + wish) }; return true; }
    const to = secs[here.x + d], m = to && to.items.length;
    if (!to) return false;
    here = { x: here.x + d, i: Math.min(m - 1, (d > 0 ? 0 : Math.floor((m - 1) / cols)) * cols + wish) };
    return true;
  };
  const walk = (k) => {
    if (!secs.length) return;
    let { x, i } = here;
    if (/^(ArrowUp|ArrowDown|PageUp|PageDown)$/.test(k)) {
      const d = k.endsWith("Down") ? 1 : -1, n = k.startsWith("Page") ? Math.max(1, Math.floor(body.clientHeight / cell) - 1) : 1;
      let went = 0;
      while (went < n && stepLine(d)) went++;
      if (!went && k === "ArrowUp") return toFind();
      return mark(here.x, here.i, true);
    }
    if (k === "ArrowRight") { if (i + 1 < secs[x].items.length) i++; else if (secs[x + 1]) { x++; i = 0; } }
    else if (k === "ArrowLeft") { if (i > 0) i--; else if (secs[x - 1]) { x--; i = secs[x].items.length - 1; } }
    else if (k === "Home") { x = 0; i = 0; }
    else if (k === "End") { x = secs.length - 1; i = secs[x].items.length - 1; }
    wish = i % cols;
    mark(x, i, true);
  };
  const toFind = () => { const i = find.input; i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); };
  const take = (u, stay) => {
    rememberEmoji(u);
    if (!stay) lv.close();
    pick(u);
    if (!stay) return;
    live.textContent = `${pkName(u) || u} added`; written();
    if (marked) { marked.classList.remove("took"); void marked.offsetWidth; marked.classList.add("took"); }
  };

  // ---- the groups: which one is on top, and the way to each
  const drawBar = (all) => {
    const is = all.map((x) => x.key).join();
    if (bar.dataset.is !== is) { bar.dataset.is = is; bar.replaceChildren(...all.map((x) => mkEl("button", { type: "button", class: "pk-tab", "data-key": x.key, title: x.label, "aria-label": x.label, tabindex: "-1", onclick: () => go(x.key) }, x.pic()))); }
    all.forEach((x, i) => { bar.children[i].disabled = !x.items.length; });
  };
  const go = (key) => { const n = secs.findIndex((y) => y.key === key); if (n < 0) return; body.scrollTop = secs[n].top; look(); wish = 0; near(); mark(n, 0); spy(); };
  const spy = () => {
    const x = secs.findLast((y) => y.top <= top + 8);
    if (bar.hidden || !x) return;
    for (const b of bar.children) {
      const on = b.dataset.key === x.key;
      if (on === b.hasAttribute("aria-current")) continue;
      b.tabIndex = on ? 0 : -1;
      if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      if (on && phone && el.isConnected && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2;
    }
  };

  // ---- the skin tone: a small pop-up of its own under the hand
  let tones = null; // (while it is open)
  const paintSkin = () => { skin.replaceChildren(glyph(pkHand(tone))); skin.title = "Skin tone: " + SKIN_NAMES[tone]; skin.setAttribute("aria-label", skin.title); };
  const shutTones = (back) => { if (!tones) return; const had = tones.contains(document.activeElement); tones.remove(); tones = null; skin.setAttribute("aria-expanded", "false"); if (back && had) skin.focus({ preventScroll: true }); };
  skin.onclick = () => {
    if (tones) return shutTones(true);
    tones = mkEl("div", { class: "pk-tones", role: "radiogroup", "aria-label": "Skin tone" }, SKIN_NAMES.map((name, i) => mkEl("button", { type: "button", role: "radio", "aria-checked": String(i === tone), tabindex: i === tone ? "0" : "-1", title: name, "aria-label": name, onclick: () => { tone = i; setSkinTone(i); paintSkin(); shutTones(true); draw(true); } }, glyph(pkHand(i)))));
    skin.after(tones); skin.setAttribute("aria-expanded", "true");
    return tones.children[tone].focus({ preventScroll: true });
  };

  // ---- the bottom: the marked one or the one under the mouse, with its name. On a phone what is in the text box
  function show(u) {
    if (phone || big.dataset.e === u) return;
    big.dataset.e = u;
    const name = u ? pkName(u) : "";
    big.replaceChildren(u ? glyph(u) : "");
    nameEl.textContent = name && name[0].toUpperCase() + name.slice(1);
    codeEl.textContent = !u ? "" : cemoTok(u) ? cemoPlain(u) : emojiCodeOf(u) || "";
  }
  function written() {
    if (!phone || !ta) return;
    said.textContent = ta.value.replace(/\s+/g, " ") || ta.placeholder;
    said.classList.toggle("none", !ta.value);
    cemoFill(s, said); emojify(said);
    said.scrollLeft = said.scrollWidth;
  }
  function tell() { // (how many were found, after a pause in typing)
    clearTimeout(tellT);
    tellT = setTimeout(() => { const n = secs.length && words.length ? secs[0].items.length : 0, u = n && secs[0].items[0].u; live.textContent = !words.length ? "" : !n ? "No emoji found" : `${n} emoji${phone ? "" : `. Enter takes ${pkName(u) || u}`}`; }, 600);
  }

  // ---- the mouse, a finger, the keys
  body.onclick = (e) => {
    const c = e.target.closest(".pk-e"), b = c && blocks.find((y) => y.el === c.parentElement);
    if (!b) return;
    const i = b.from + [...b.el.children].indexOf(c);
    wish = i % cols; mark(b.x, i);
    take(c.dataset.e, keep || (more && e.shiftKey));
  };
  body.onpointerover = (e) => { const c = e.pointerType === "mouse" && e.target.closest(".pk-e"); if (c) show(c.dataset.e); };
  body.onpointerleave = () => { if (marked) show(marked.dataset.e); };
  body.addEventListener("scroll", () => { look(); near(); ahead(); spy(); }, { passive: true });
  el.addEventListener("pointerdown", (e) => { if (tones && !tones.contains(e.target) && !skin.contains(e.target)) shutTones(false); });
  el.addEventListener("keydown", (e) => {
    const a = document.activeElement, k = e.key, mine = () => { e.preventDefault(); e.stopPropagation(); };
    const round = (all, by) => { const i = all.indexOf(a), n = all.length, to = by[k] === "next" ? i + 1 : by[k] === "prev" ? i - 1 + n : k === "Home" ? 0 : k === "End" ? n - 1 : -1; return to < 0 ? null : all[to % n]; };
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return; // (what is being composed in the search box has its own keys)
    if (tones && tones.contains(a)) {
      const to = round([...tones.children], { ArrowRight: "next", ArrowDown: "next", ArrowLeft: "prev", ArrowUp: "prev" });
      if (to) { mine(); to.focus(); } else if (k === "Escape" || k === "Tab") { mine(); shutTones(true); }
      return;
    }
    if (k === "Escape" && tones) { mine(); return shutTones(true); }
    if (k === "Tab") { // (it goes round in here)
      const all = [...el.querySelectorAll("button, input")].filter((b) => !b.disabled && b.tabIndex >= 0 && b.offsetParent !== null), to = e.shiftKey ? (a === all[0] || a === el) && all[all.length - 1] : a === all[all.length - 1] && all[0];
      if (to) { mine(); to.focus({ preventScroll: true }); }
      return;
    }
    if (a === find.input) {
      if (k === "Enter") { mine(); if (e.repeat) return; if (phone) a.blur(); else if (marked) take(marked.dataset.e, more && e.shiftKey); } // (a phone's keyboard makes room for what was found)
      else if ((k === "ArrowDown" || k === "PageDown") && marked) { mine(); mark(here.x, here.i, true); if (k === "PageDown") walk(k); }
      return;
    }
    if (a === skin && (k === "ArrowDown" || k === "ArrowUp")) { mine(); return skin.onclick(); }
    if (bar.contains(a)) {
      const to = round([...bar.children].filter((b) => !b.disabled), { ArrowRight: "next", ArrowLeft: "prev" });
      if (to) { mine(); go(to.dataset.key); return to.focus({ preventScroll: true }); }
      if (k === "ArrowDown" || k === "ArrowUp") { mine(); return k === "ArrowUp" ? toFind() : mark(here.x, here.i, true); }
    }
    if (a === marked && marked) {
      if (/^(Arrow|Page|Home|End)/.test(k)) { mine(); return walk(k); }
      if (k === "Enter" || k === " ") { mine(); if (!e.repeat) take(marked.dataset.e, more && e.shiftKey); return; }
    }
    if (k === "Backspace" || (k.length === 1 && k !== " ")) toFind(); // (the letter lands in it)
  });

  // ---- open
  const load = () => loadEmojiData().then(() => { failed = false; if (el.isConnected) draw(true); }, (err) => { const was = failed; failed = true; if (el.isConnected && !was) draw(true); throw err; });
  const fit = () => { const n = fits(); if (n !== cols) { cols = n; draw(); } else { look(); near(); ahead(); } };
  paintSkin(); draw();
  lv = openPop(at, () => el, { cls: "picker", kind: "emoji", label: title, head: phone && title !== "Emoji" ? { title } : null, side, align, stay: true, back: ta, focus: () => (isTouch ? el : find.input),
    onclose: () => { clearTimeout(aheadT); clearTimeout(tellT); removeEventListener("resize", fit); } });
  addEventListener("resize", fit);
  written();
  if (!emojiGroups) load().catch((err) => { console.error(err); });
  // ":names:" to search by, and under the big one
  if (shortcodesWanted()) loadShortcodes().then(() => { if (!el.isConnected) return; if (words.length) draw(true); big.dataset.e = ""; show(marked ? marked.dataset.e : ""); }).catch(() => {});
}
// the emoji that have every word that is typed, best first: called so, starting so, a word about them that starts so, somewhere
// in their name. Letters in the middle of a word about them ("cat" in "communication") only count when nothing else fits.
// own: the server's
function emojiFound(words, own) {
  const q = words.join(" "), hits = [];
  const starts = (it, w) => (" " + it.find).includes(" " + w), named = (it, w) => it.name.toLowerCase().includes(w) || it.codes.some((c) => c.includes(w));
  const look = (it) => {
    if (!words.every((w) => it.find.includes(w))) return;
    const n = it.name.toLowerCase();
    hits.push([n === q || it.codes.includes(q) ? 0 : n.startsWith(q) ? 1 : words.every((w) => starts(it, w)) ? 2 : words.every((w) => starts(it, w) || named(it, w)) ? 3 : 4, it]);
  };
  own.forEach(look);
  for (const g of emojiGroups || []) g.items.forEach(look);
  hits.sort((a, b) => a[0] - b[0]);
  return (hits.length && hits[0][0] < 4 ? hits.filter((x) => x[0] < 4) : hits).map((x) => x[1]);
}
const pkName = (u) => (cemoTok(u) ? CEMO_ONE.exec(u)[1].replace(/_/g, " ") : emojiNames.get(u) || "");
const pkHand = (i) => "✋" + (i ? String.fromCodePoint(0x1F3FA + i) : "");
// one emoji (copies of one button: there are many of them)
let pkBtn = null;
function pkCell(u, it, glyph) {
  if (!pkBtn) pkBtn = mkEl("button", { type: "button", class: "pk-e", tabindex: "-1" });
  const b = pkBtn.cloneNode();
  b.setAttribute("data-e", u); b.setAttribute("aria-label", pkName(u) || it.name || u);
  b.append(glyph(u));
  return b;
}
const pkWait = (n) => mkEl("div", { class: "pk-sec pk-wait", role: "status", "aria-label": "Loading emoji" }, mkEl("div", { class: "pk-h" }), mkEl("div", { class: "pk-grid" }, Array.from({ length: n }, () => mkEl("i", {}))));
// the last thing before the caret goes: an emoji as a whole, a server's own too
function eraseLast(ta) {
  const end = ta.selectionEnd ?? ta.value.length, before = ta.value.slice(0, end), own = /<:[a-z0-9_]{2,32}:[A-Za-z0-9_-]{8,24}>$/.exec(before);
  if (before) putText(ta, "", end - (own ? own[0].length : lastSign(before).length), end);
}

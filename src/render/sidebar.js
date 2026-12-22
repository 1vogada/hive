import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { closeMenu, menuEl, menuOwner } from "../kit/menu.js";
import { catOf, sideGroups, sortCats, sortChannels } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { cur, renderSide } from "./render.js";

// ---------- channel sidebar: order, categories, drag and drop ----------
export const closedKey = (s) => "hive-cats-closed-" + s.id;
export const closedCats = (s) => new Set(store.json(closedKey(s), []));
export function toggleCat(s, catId) {
  const set = closedCats(s);
  if (set.has(catId)) set.delete(catId); else set.add(catId);
  if (set.size) store.set(closedKey(s), JSON.stringify([...set])); else store.del(closedKey(s));
  renderSide();
}
// all of them at once
export function closeCats(s, shut) {
  if (shut) store.set(closedKey(s), JSON.stringify(s.catOrder)); else store.del(closedKey(s));
  renderSide();
}

// Move a channel to a spot: t = {cat, before: id} | {cat, after: id} | {cat, start: true} | {cat, end: true}
// (cat null = no category). Sends a "channel-category" event when the category changes and an
// "order" event with the full new order when the order changes. Shown right away, undone if sending fails.
export async function placeChannel(s, chId, t) {
  if (!s.channels.has(chId)) return;
  const groups = sideGroups(s, true);
  const before = groups.flatMap((g) => g.chs).join();
  const from = catOf(s, chId);
  for (const g of groups) g.chs = g.chs.filter((x) => x !== chId);
  const g = groups.find((x) => x.cat === (t.cat || null)) || groups[0];
  let i = t.start ? 0 : t.end ? -1 : g.chs.indexOf(t.before || t.after);
  if (i < 0) i = g.chs.length; else if (t.after) i++;
  g.chs.splice(i, 0, chId);
  const ids = groups.flatMap((x) => x.chs);
  const to = g.cat;
  const orderChanged = from !== to ? ids.join() !== s.chOrder.join() : ids.join() !== before;
  if (from === to && !orderChanged) return;
  const prev = { pref: s.orderPref, cat: s.chCat.get(chId) };
  if (from !== to) { if (to) s.chCat.set(chId, to); else s.chCat.delete(chId); }
  if (orderChanged) { s.orderPref = ids; sortChannels(s); }
  renderSide();
  try {
    if (from !== to) await sendGov(s, { k: "channel-category", id: chId, cat: to });
    if (orderChanged) await sendGov(s, { k: "order", ids });
  } catch (e) {
    if (!e.quiet) console.error(e);
    toast(fbText(e, "Not moved"));
    s.orderPref = prev.pref; sortChannels(s);
    if (prev.cat) s.chCat.set(chId, prev.cat); else s.chCat.delete(chId);
    if (S.current === s.id) renderSide();
  }
}
// one step up or down in the sidebar; at the edge of a category it hops into the next one
export function channelSteps(s, chId) {
  const groups = sideGroups(s);
  const gi = groups.findIndex((g) => g.chs.includes(chId));
  if (gi < 0) return {};
  const g = groups[gi], i = g.chs.indexOf(chId);
  return {
    up: i > 0 ? { cat: g.cat, before: g.chs[i - 1] } : gi > 0 ? { cat: groups[gi - 1].cat, end: true } : null,
    down: i < g.chs.length - 1 ? { cat: g.cat, after: g.chs[i + 1] } : gi < groups.length - 1 ? { cat: groups[gi + 1].cat, start: true } : null,
  };
}

async function placeCategory(s, catId, beforeId) {
  const ids = s.catOrder.filter((x) => x !== catId);
  let i = beforeId ? ids.indexOf(beforeId) : -1;
  if (i < 0) i = ids.length;
  ids.splice(i, 0, catId);
  if (ids.join() === s.catOrder.join()) return;
  const prev = s.catPref;
  s.catPref = ids; sortCats(s); renderSide();
  try { await sendGov(s, { k: "category-order", ids }); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not moved")); s.catPref = prev; sortCats(s); if (S.current === s.id) renderSide(); }
}
export function moveCategory(s, catId, dir) {
  const i = s.catOrder.indexOf(catId);
  if (i < 0) return;
  placeCategory(s, catId, dir < 0 ? s.catOrder[i - 1] : s.catOrder[i + 2] || null);
}

// Drag and drop in the channel list. Mouse/pen: press and move. Touch: long-press (opens the menu
// as before), then move the finger without lifting it. A line shows where the item will land.
export let sideDrag = null, dragEndedAt = 0;
function dragStart(li, s) {
  const ul = $("channelList");
  const kind = li.dataset.channel ? "ch" : "cat";
  const line = document.createElement("li");
  line.className = "drop-line"; line.setAttribute("aria-hidden", "true"); line.hidden = true;
  ul.append(line);
  li.classList.add("dragging");
  ul.classList.add("drag-on");
  sideDrag = { s, kind, id: kind === "ch" ? li.dataset.channel : li.dataset.cat, li, line, target: null, dirty: false };
}
function dragMove(x, y) {
  const d = sideDrag, ul = $("channelList"), s = d.s;
  const box = ul.getBoundingClientRect();
  if (y < box.top + 28) ul.scrollTop -= 10; else if (y > box.bottom - 28) ul.scrollTop += 10;
  const rows = [...ul.querySelectorAll("li[data-channel], li[data-cat]")];
  if (!rows.length) return;
  let lineAt = null; // element and edge the line sits on
  if (d.kind === "cat") {
    const heads = rows.filter((el) => el.dataset.cat);
    const h = heads.find((el) => { const b = el.getBoundingClientRect(); return y < b.top + b.height / 2; });
    d.target = { before: h ? h.dataset.cat : null };
    lineAt = h ? [h, "top"] : [rows[rows.length - 1], "bottom"];
  } else {
    let row = rows.find((el) => y < el.getBoundingClientRect().bottom) || rows[rows.length - 1];
    const b = row.getBoundingClientRect();
    const upper = y < b.top + b.height / 2;
    if (row.dataset.channel) {
      const cat = catOf(s, row.dataset.channel);
      d.target = upper ? { cat, before: row.dataset.channel } : { cat, after: row.dataset.channel };
      lineAt = [row, upper ? "top" : "bottom"];
    } else if (upper) { // top half of a category header: end of the group above it
      const groups = sideGroups(s);
      const gi = groups.findIndex((g) => g.cat === row.dataset.cat);
      d.target = { cat: groups[Math.max(0, gi - 1)].cat, end: true };
      lineAt = [row, "top"];
    } else { // bottom half of a header (or below the last one): start of that category
      d.target = { cat: row.dataset.cat, start: true };
      lineAt = [row, "bottom"];
    }
  }
  const [el, edge] = lineAt;
  d.line.hidden = false;
  d.line.style.top = (el.offsetTop + (edge === "bottom" ? el.offsetHeight : 0)) + "px";
}
function dragEnd(commit) {
  const d = sideDrag;
  if (!d) return;
  sideDrag = null;
  dragEndedAt = Date.now();
  d.line.remove();
  d.li.classList.remove("dragging");
  $("channelList").classList.remove("drag-on");
  if (commit && d.target && S.servers.get(d.s.id) === d.s) {
    if (d.kind === "ch") placeChannel(d.s, d.id, d.target); else placeCategory(d.s, d.id, d.target.before);
  }
  if (d.dirty || !commit) renderSide();
}
export function wireSideDrag() {
  const ul = $("channelList");
  let pend = null;
  ul.addEventListener("pointerdown", (e) => {
    pend = null;
    if (e.pointerType === "touch" || e.button !== 0 || sideDrag) return;
    const li = e.target.closest("li[data-channel], li[data-cat]");
    if (!li || e.target.closest("button") || !cur() || !iCan(cur(), P.MANAGE_CHANNELS)) return;
    pend = { id: e.pointerId, x: e.clientX, y: e.clientY, li };
  });
  ul.addEventListener("pointermove", (e) => {
    if (sideDrag && sideDrag.pointer === e.pointerId) { dragMove(e.clientX, e.clientY); return; }
    if (!pend || pend.id !== e.pointerId || Math.hypot(e.clientX - pend.x, e.clientY - pend.y) < 5) return;
    closeMenu();
    dragStart(pend.li, cur());
    sideDrag.pointer = e.pointerId;
    pend = null;
    try { ul.setPointerCapture(e.pointerId); } catch {}
    dragMove(e.clientX, e.clientY);
  });
  const up = (commit) => (e) => {
    if (pend && pend.id === e.pointerId) pend = null;
    if (sideDrag && sideDrag.pointer === e.pointerId) dragEnd(commit);
  };
  ul.addEventListener("pointerup", up(true));
  ul.addEventListener("pointercancel", up(false));
  ul.addEventListener("lostpointercapture", up(true));
  // touch: only after the long-press menu opened for this row
  let touch = null;
  ul.addEventListener("touchstart", (e) => {
    const li = e.touches.length === 1 && e.target.closest("li[data-channel], li[data-cat]");
    touch = li && !e.target.closest("button") && cur() && iCan(cur(), P.MANAGE_CHANNELS) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, li } : null;
  }, { passive: true });
  ul.addEventListener("touchmove", (e) => {
    if (!touch) return;
    const t = e.touches[0];
    if (sideDrag) { if (e.cancelable) e.preventDefault(); dragMove(t.clientX, t.clientY); return; }
    if (!menuEl || menuOwner !== touch.li || Math.hypot(t.clientX - touch.x, t.clientY - touch.y) < 10) return;
    if (!e.cancelable) return; // the page is already scrolling
    e.preventDefault();
    closeMenu();
    dragStart(touch.li, cur());
    sideDrag.touch = true;
    if (navigator.vibrate) navigator.vibrate(10);
    dragMove(t.clientX, t.clientY);
  }, { passive: false });
  const tend = (commit) => () => { touch = null; if (sideDrag && sideDrag.touch) dragEnd(commit); };
  ul.addEventListener("touchend", tend(true));
  ul.addEventListener("touchcancel", tend(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sideDrag) { e.preventDefault(); dragEnd(false); } });
}

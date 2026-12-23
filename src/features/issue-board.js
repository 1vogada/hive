import { ISS_ORDER } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { colorFor, initials, isTouch, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { emojify, msgPack } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { dispName, youOr } from "../people/profiles.js";
import { boxFor, loadOlder } from "../chat/incoming.js";
import { snippet } from "../chat/files.js";
import { jumpState } from "../chat/read-markers.js";
import { renderLog, scheduleRender } from "../render/log.js";
import { fillText } from "../render/highlight.js";
import { fmtWhen } from "../render/message.js";
import { sendEvent } from "../chat/actions.js";
import { loadThread, threadCount, threadOf } from "../threads/rules.js";
import { openThread } from "../threads/panel.js";
import { msgFmt } from "../settings/chatbox.js";
import { nowSrv } from "./disappearing.js";
import { isBlocked } from "../dm/friends.js";
import { cemoMsg } from "../server/emoji.js";
import {
  ISS, ISS_ST, issFilter, issueArchiveOne, issueGive, issueHead, issueJump, issueMay, issueMayArchive, issueMayGive,
  issueMode, issueOf, issueSet,
} from "./issues.js";
import { taskChip, taskDialog } from "./tasks.js";
import { diceOf } from "./dice.js";

// ---------- issue board ----------
// A Kanban view of a channel in issue mode: "List | Board" at the start of the issue bar, per channel and per device
// (localStorage "hive-board-<server id>" = [the channel ids shown as a board], in RESET_WIPE). Columns Open · In
// progress · Done · Won't fix hold the loaded, unarchived issues, newest first; the issue filter shows one column (on a
// phone the chips are the column picker, else the columns swipe sideways). Archived ones stay under View archived.
// Moving a card sends the same signed {k:"issue", ref, st} as the pill's menu: issueMay first (a refused drop snaps
// back and says why), the card moves at once (BOARD.pend) and goes back if the send fails (withFeedback says why).
// Mouse / pen: drag. Touch: long-press, then drag; a long-press let go without moving opens the status menu.
// Keyboard: ← / → move the focused card a column, ↑ / ↓ / Home / End move focus, Enter, Space or the menu key open the
// status menu. It is drawn by renderLog, so others' changes, new issues and reactions move cards live; a redraw while
// a card is dragged waits for the drop. No event or setting format of issue mode changed.
const BOARD = { views: new Map(), pend: new Map(), arm: null, drag: null, dirty: false, focus: null, left: new Map(), dropAt: 0 };
const BOARD_HOLD_MS = 450; // touch: how long a press waits before it picks the card up
const boardKey = (s) => "hive-board-" + s.id;
function boardViews(s) {
  let v = BOARD.views.get(s.id);
  if (!v) {
    const l = store.json(boardKey(s), []);
    v = new Set(Array.isArray(l) ? l.filter((x) => typeof x === "string").slice(-200) : []);
    BOARD.views.set(s.id, v);
  }
  return v;
}
export const issueBoardOn = (s, chId) => !!s && issueMode(s, chId) && boardViews(s).has(chId);
function issueSetView(s, chId, board) {
  const v = boardViews(s);
  if (board === v.has(chId)) return;
  if (board) v.add(chId); else v.delete(chId);
  if (v.size) store.set(boardKey(s), JSON.stringify([...v].slice(-200))); else store.del(boardKey(s));
  if (S.current === s.id && s.current === chId) renderLog(); // (→ issueHead: the toggle)
}
// the issue bar's List | Board switch (its own element, first in the bar)
export function issueViewToggle(s, c) {
  const on = issueBoardOn(s, c.id);
  const b = (board, ico, label, title) => mkEl("button", { type: "button", class: "iss-view-btn" + (on === board ? " on" : ""), "aria-pressed": String(on === board), title,
    onclick: () => issueSetView(s, c.id, board) }, icon(ico), mkEl("span", { class: "iss-view-l", text: label }));
  return mkEl("div", { class: "iss-view", role: "group", "aria-label": "Show issues as" },
    b(false, "list", "List", "Show the issues as messages"), b(true, "board", "Board", "Show the issues as a board, a column per status"));
}
// a card's issue: the real one, or where I just moved it while the event is on its way
function boardIssue(s, box, m) {
  const i = issueOf(s, box, m), p = BOARD.pend.get(s.id + "|" + m.id);
  return i && p ? { st: p, arch: i.arch, task: i.task, pend: true } : i;
}
// why I may not move it there ("" when I may)
function boardWhyNot(s, m, st) {
  if (issueMay(s, m, st)) return "";
  if (!!m.v && m.s === s.me) return `Only people with Manage messages can move an issue to ${ISS_ST[st].label}`;
  return "Only the person who posted it, or someone with Manage messages, can move this issue";
}
// renderLog's part for a board channel
export function renderIssueBoard(s, c, log, box, top) {
  const f = issFilter(s, c.id), now = nowSrv(), cols = new Map(ISS_ORDER.map((k) => [k, []])), replies = new Map();
  let loaded = 0;
  for (const m of box.rows) {
    if (m.deleted || m.th || m.local) continue;
    loaded++;
    if (m.re) replies.set(m.re, (replies.get(m.re) || 0) + 1);
    if (m.exp && m.exp <= now) continue;
    const i = boardIssue(s, box, m);
    if (i && !i.arch) cols.get(i.st).push([m, i]);
  }
  const board = mkEl("div", { class: "iss-board" + (f !== "all" ? " one" : ""), role: "region", "aria-label": `Issues of #${c.name} by status` });
  for (const k of ISS_ORDER) {
    if (f !== "all" && f !== k) continue;
    const l = cols.get(k).reverse(); // newest first
    const list = mkEl("div", { class: "iss-col-list", role: "list", "aria-label": ISS_ST[k].label });
    for (const [m, i] of l) list.append(boardCard(s, c, box, m, i, replies.get(m.id) || 0));
    if (!l.length) list.append(mkEl("p", { class: "iss-col-empty", text: box.loaded ? "No issues" : "Loading…" }));
    board.append(mkEl("section", { class: "iss-col iss-" + k, "data-st": k, "aria-label": `${ISS_ST[k].label}: ${l.length}` },
      mkEl("h3", { class: "iss-col-head" }, mkEl("i", { class: "iss-dot", "aria-hidden": "true" }), mkEl("span", { text: ISS_ST[k].label }), mkEl("span", { class: "n", text: String(l.length) })),
      list));
  }
  const foot = mkEl("div", { class: "iss-board-foot" },
    mkEl("p", { text: box.more ? `The columns cover the ${loaded} messages loaded so far.` : `The columns cover every message of #${c.name} (${loaded}).` }),
    mkEl("p", { id: "issBoardHint", class: "iss-board-hint", text: isTouch ? "Hold a card, then drag it to another column. Hold and let go for its menu." : "Drag a card to another column, or focus it and use ← →. Enter opens its menu." }));
  if (box.more) foot.append(mkEl("button", { type: "button", class: "older", text: "Load older messages", onclick: (e) => { const b = e.currentTarget; b.disabled = true; b.textContent = "Loading…"; loadOlder(s, c.id); } }));
  log.append(mkEl("div", { class: "iss-board-wrap" }, board), foot); // (the wrapper: a container query, narrow → swipe)
  const key = s.id + "|" + c.id;
  board.scrollLeft = BOARD.left.get(key) || 0;
  board.addEventListener("scroll", () => BOARD.left.set(key, board.scrollLeft), { passive: true });
  board.addEventListener("focusin", (e) => { const el = e.target.closest(".iss-card"); BOARD.focus = el ? el.dataset.id : null; });
  board.addEventListener("focusout", () => setTimeout(() => { if (board.isConnected && !board.contains(document.activeElement)) BOARD.focus = null; })); // gone elsewhere (not a redraw)
  log.scrollTop = top || 0;
  const a = document.activeElement, el = BOARD.focus && board.querySelector(`.iss-card[data-id="${CSS.escape(BOARD.focus)}"]`);
  if (el && (!a || a === document.body || !a.isConnected || a.closest(".ctx"))) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest", inline: "nearest" }); }
  issueHead(s, c); // the counts, the toggle (issue mode)
  jumpState(); // no "Jump to present" on a board
}
// the first lines of a message's text (the card shows about three)
function boardText(t) {
  const all = String(t).replace(/```[a-z0-9+-]*/gi, "").split("\n").filter((l) => l.trim());
  let out = all.slice(0, 3).join("\n");
  const cut = all.length > 3 || out.length > 300;
  if (out.length > 300) out = out.slice(0, 300);
  return cut ? out.replace(/\s+$/, "") + "…" : out;
}
function boardCard(s, c, box, m, i, nRe) {
  const signed = m.v || m.local, name = signed ? dispName(s, m.s, m.n) : m.n, when = new Date(m.at);
  const blk = m.v && m.s !== s.me && isBlocked(m.s);
  const av = signed ? memberAvatar(name, m.s, "avatar xs", s) : mkEl("div", { class: "avatar xs", text: initials(m.n) });
  if (!signed) av.style.background = colorFor(m.s);
  // the text like in the List (the same safe formatter), no previews, embeds, files or invite cards
  const text = mkEl("div", { class: "text iss-card-text" });
  if (blk) text.append(mkEl("span", { class: "muted", text: "Message from someone you blocked" }));
  else if (m.t && !diceOf(m)) {
    fillText(text, boardText(m.t), msgFmt(s, box, m));
    for (const x of text.querySelectorAll(".invite-card")) x.replaceWith(mkEl("span", { class: "at", text: "invite link" }));
    for (const x of text.querySelectorAll("a")) x.draggable = false;
    text.dataset.es = msgPack(m);
    emojify(text, text.dataset.es, true);
  } else text.textContent = snippet(m, 200) || "(no text)";
  const foot = mkEl("div", { class: "iss-card-foot" });
  if (nRe) foot.append(mkEl("span", { class: "iss-card-n", title: `${nRe} repl${nRe === 1 ? "y" : "ies"}` }, icon("reply"), String(nRe)));
  const t = threadOf(s, m.id);
  if (t) {
    if (!t.box.loaded) loadThread(s, t);
    const n = t.box.loaded ? threadCount(t) : null;
    foot.append(mkEl("button", { type: "button", class: "iss-card-n iss-card-btn", title: "Open thread: " + t.name, onclick: () => openThread(s, t.id) }, icon("thread"), n == null ? "" : String(n)));
  }
  const rx = m.reacts ? [...m.reacts].filter(([, w]) => w.size).sort((a, b) => b[1].size - a[1].size) : [];
  if (rx.length) {
    const el = mkEl("span", { class: "reacts iss-card-rx" });
    for (const [e, who] of rx.slice(0, 3)) el.append(mkEl("span", { class: "react" + (who.has(s.me) ? " on" : ""), "data-e": e, title: [...who].map(([uid, n]) => youOr(s, uid, n)).join(", ") }, mkEl("span", { text: e }), mkEl("span", { class: "n", text: String(who.size) })));
    if (rx.length > 3) el.append(mkEl("span", { class: "iss-card-more", text: "+" + (rx.length - 3) }));
    foot.append(el);
  }
  if (i.task) foot.append(taskChip(s, i.task, i.st === "done" || i.st === "wontfix", issueMayGive(s, m) ? () => taskDialog(s, { m, key: null, text: snippet(m, 100), task: i.task }) : null));
  foot.append(mkEl("span", { class: "spacer" }), mkEl("button", { type: "button", class: "iss-card-btn iss-card-jump", title: "Show this message in the List", onclick: () => boardJump(s, c.id, m.id) }, icon("external"), mkEl("span", { text: "Jump" })));
  const menu = mkEl("button", { type: "button", class: "iss-card-btn iss-card-menu", title: "Issue status", "aria-label": "Issue status", "aria-haspopup": "menu", onclick: (e) => boardMenu(s, m, e.currentTarget, card) }, icon("more"));
  const card = mkEl("div", { class: "iss-card iss-" + i.st + (i.pend ? " pending" : ""), role: "listitem", tabindex: "0", "data-id": m.id, "aria-describedby": "issBoardHint",
    "aria-label": `${ISS_ST[i.st].label}: ${name}, ${fmtWhen(m.at)}: ${blk ? "message from someone you blocked" : snippet(m, 140)}` },
    mkEl("div", { class: "iss-card-head" }, av, mkEl("b", { class: "iss-card-who", text: name }), mkEl("span", { class: "iss-card-time", title: when.toLocaleString(), text: fmtWhen(m.at) }), menu),
    text, foot);
  emojify(card); // names, reactions: my style (the text has its own)
  cemoMsg(s, card, m); // custom server emoji in the text and the reactions
  card.addEventListener("keydown", (e) => boardKeys(e, s, m, card));
  boardPointer(s, card, m);
  return card;
}
function boardKeys(e, s, m, card) {
  if (e.target !== card || e.altKey || e.ctrlKey || e.metaKey) return;
  const cards = [...card.parentElement.querySelectorAll(":scope > .iss-card")], at = cards.indexOf(card);
  const go = (el) => { e.preventDefault(); if (el) el.focus(); };
  const k = ISS_ORDER.indexOf(card.closest(".iss-col").dataset.st);
  if (e.key === "ArrowUp") go(cards[at - 1]);
  else if (e.key === "ArrowDown") go(cards[at + 1]);
  else if (e.key === "Home") go(cards[0]);
  else if (e.key === "End") go(cards[cards.length - 1]);
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const to = ISS_ORDER[k + (e.key === "ArrowLeft" ? -1 : 1)];
    if (to) { BOARD.focus = m.id; boardMove(s, m, to); }
  } else if (e.key === "Enter" || e.key === " " || e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { e.preventDefault(); boardMenu(s, m, card); }
}
// a card's menu: the other columns (ones I may not pick are greyed and say why), Not an issue, Archive, thread, jump
function boardMenu(s, m, at, owner = at) {
  const i = boardIssue(s, boxFor(s, m.vch), m);
  if (!i) return;
  ISS.last = { sv: s.id, ch: m.vch, id: m.id, at: Date.now() }; // /done right after picks this one (issue mode)
  const t = threadOf(s, m.id);
  openMenu(at, [
    { title: "Column" },
    ...ISS_ORDER.map((k) => ({ label: ISS_ST[k].label, icon: ISS_ST[k].icon, cls: "iss-" + k, picked: k === i.st, off: k === i.st ? "" : boardWhyNot(s, m, k), run: () => { if (k === i.st) return; BOARD.focus = m.id; boardMove(s, m, k); } })),
    issueMay(s, m, null) && { label: "Not an issue", icon: "x", run: () => issueSet(s, m, null) },
    "-",
    issueMayGive(s, m) && issueGive(s, m, i),
    t && { label: "Open thread", icon: "thread", run: () => openThread(s, t.id) },
    { label: "Jump to message", icon: "external", run: () => boardJump(s, m.vch, m.id) },
    issueMayArchive(s, m) && { label: "Archive", icon: "archive", hint: "Out of the board, under View archived", run: () => issueArchiveOne(s, m, false) },
  ], { kind: "issue", label: "Issue", owner, head: { title: m.v && m.s !== s.me && isBlocked(m.s) ? "Message from someone you blocked" : snippet(m, 60) || "Issue", sub: m.v ? dispName(s, m.s, m.n) : m.n, icon: "issue" } });
}
// move a card: refused with the reason, else shown at once and sent; back where it was if the send fails
async function boardMove(s, m, st) {
  const i = boardIssue(s, boxFor(s, m.vch), m);
  if (!i || i.st === st) return false;
  const why = boardWhyNot(s, m, st);
  if (why) { toast(why); return false; }
  const k = s.id + "|" + m.id;
  BOARD.pend.set(k, st);
  if (S.current === s.id && s.current === m.vch) renderLog({ keep: true });
  const ok = await withFeedback(null, () => sendEvent(s, m.vch, { k: "issue", ref: m.id, st }), { done: `Moved to ${ISS_ST[st].label}`, fail: "Not moved" });
  if (BOARD.pend.get(k) === st) BOARD.pend.delete(k);
  scheduleRender(); // the real state now: moved, or back
  return ok;
}
// Jump: the List, scrolled to the message (issueJump: shown even when the filter or an archive would hide it)
function boardJump(s, chId, id) {
  issueSetView(s, chId, false);
  issueJump(s, chId, id);
}
// jumpToMessage in a board channel: flash the message's card; a message without one (a reply, archived): the List
export function boardJumpTo(s, chId, id) {
  if (!$("log").querySelector(`.iss-card[data-id="${CSS.escape(id)}"]`)) { issueSetView(s, chId, false); return false; }
  setTimeout(() => {
    const el = $("log").querySelector(`.iss-card[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", inline: "nearest" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    el.focus({ preventScroll: true });
  }, 60);
  return true;
}
// renderLog's first check: hold redraws while a card is in the air (drawn on the drop)
export function boardHold() {
  if (!BOARD.drag || !BOARD.drag.card.isConnected) return false;
  BOARD.dirty = true;
  return true;
}
// dragging (pointer events, so mouse, pen and touch share it)
function boardPointer(s, card, m) {
  card.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || BOARD.drag || e.target.closest("button, a, input, textarea, .spoiler")) return;
    boardDisarm();
    if (e.pointerType !== "touch") { e.preventDefault(); card.focus({ preventScroll: true }); } // no text selection or native drag; still focused
    const d = { s, m, card, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch", on: false, timer: 0, tick: 0 };
    BOARD.arm = d;
    if (d.touch) d.timer = setTimeout(() => { if (BOARD.arm === d) boardDragStart(d); }, BOARD_HOLD_MS);
    // the page's moves from now on (the pointer may leave the card before the drag starts)
    d.mv = (e) => {
      if (e.pointerId !== d.id) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.on) {
        const far = Math.hypot(d.x - d.x0, d.y - d.y0);
        if (d.touch) { if (far > 10) boardDisarm(); return; } // a swipe or a scroll, not a hold
        if (far < 6) return;
        boardDragStart(d);
      }
      boardDragMove(d);
    };
    d.up = (e) => { if (e.pointerId !== d.id) return; d.x = e.clientX; d.y = e.clientY; if (d.on) boardDragMove(d); boardDragEnd(d, e.type === "pointerup"); };
    addEventListener("pointermove", d.mv);
    addEventListener("pointerup", d.up);
    addEventListener("pointercancel", d.up);
  });
  card.addEventListener("touchmove", (e) => { if (BOARD.drag && BOARD.drag.card === card) e.preventDefault(); }, { passive: false }); // picked up: the finger moves the card, not the page
  card.addEventListener("contextmenu", (e) => {
    if (e.target.closest("a")) return;
    e.preventDefault();
    if (BOARD.arm && BOARD.arm.touch) return; // a long-press picks the card up (let go without moving: the menu)
    boardMenu(s, m, { x: e.clientX, y: e.clientY }, card);
  });
  card.addEventListener("click", (e) => { if (Date.now() - BOARD.dropAt < 400) { e.preventDefault(); e.stopPropagation(); } }, true); // not the click that ends a drag
}
function boardDisarm() { const d = BOARD.arm; if (d) { clearTimeout(d.timer); boardUnlisten(d); BOARD.arm = null; } }
function boardUnlisten(d) { removeEventListener("pointermove", d.mv); removeEventListener("pointerup", d.up); removeEventListener("pointercancel", d.up); }
function boardDragStart(d) {
  clearTimeout(d.timer);
  const col = d.card.isConnected && d.card.closest(".iss-col");
  if (!col) return boardDisarm();
  d.on = true; BOARD.drag = d;
  try { d.card.setPointerCapture(d.id); } catch {}
  const r = d.card.getBoundingClientRect();
  d.dx = d.x0 - r.left; d.dy = d.y0 - r.top; d.from = col.dataset.st; d.col = null;
  const g = d.card.cloneNode(true);
  g.classList.add("iss-ghost"); g.removeAttribute("tabindex"); g.removeAttribute("aria-describedby"); g.setAttribute("aria-hidden", "true"); g.style.width = r.width + "px";
  document.body.append(g);
  d.ghost = g;
  d.card.classList.add("dragging");
  d.card.closest(".iss-board").classList.add("dragging");
  d.tick = setInterval(() => boardAutoScroll(d), 30);
  d.esc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); boardDragEnd(d, false); } };
  document.addEventListener("keydown", d.esc, true);
  boardDragMove(d);
}
const boardColAt = (x, y) => { const el = document.elementFromPoint(x, y); return el ? el.closest(".iss-board .iss-col") : null; };
function boardDragMove(d) {
  d.ghost.style.transform = `translate(${Math.round(d.x - d.dx)}px, ${Math.round(d.y - d.dy)}px)`;
  const col = boardColAt(d.x, d.y);
  if (col === d.col) return;
  if (d.col) d.col.classList.remove("drop-ok", "drop-no");
  d.col = col;
  const why = col && col.dataset.st !== d.from ? boardWhyNot(d.s, d.m, col.dataset.st) : "";
  if (col && col.dataset.st !== d.from) col.classList.add(why ? "drop-no" : "drop-ok");
  d.ghost.classList.toggle("no", !!why);
  if (why) d.ghost.dataset.why = why; else delete d.ghost.dataset.why;
}
// near an edge of the log (or of a board that scrolls sideways): scroll it
function boardAutoScroll(d) {
  const log = $("log"), r = log.getBoundingClientRect(), E = 48, v = 14;
  if (d.y < r.top + E) log.scrollTop -= v; else if (d.y > r.bottom - E) log.scrollTop += v;
  const b = d.card.closest(".iss-board");
  if (b && b.scrollWidth > b.clientWidth + 1) {
    const q = b.getBoundingClientRect();
    if (d.x < q.left + E) b.scrollLeft -= v; else if (d.x > q.right - E) b.scrollLeft += v;
  }
  boardDragMove(d);
}
function boardDragEnd(d, drop) {
  clearTimeout(d.timer); clearInterval(d.tick);
  boardUnlisten(d);
  if (BOARD.arm === d) BOARD.arm = null;
  if (!d.on) return;
  d.on = false; BOARD.drag = null; BOARD.dropAt = Date.now();
  document.removeEventListener("keydown", d.esc, true);
  try { d.card.releasePointerCapture(d.id); } catch {}
  d.ghost.remove();
  if (d.col) d.col.classList.remove("drop-ok", "drop-no");
  d.card.classList.remove("dragging");
  const b = d.card.closest(".iss-board");
  if (b) b.classList.remove("dragging");
  const to = drop && d.col ? d.col.dataset.st : null;
  if (to && to !== d.from) boardMove(d.s, d.m, to); // refused: it says why, and the card stays (snaps back)
  else if (drop && d.touch && Math.hypot(d.x - d.x0, d.y - d.y0) < 10) boardMenu(d.s, d.m, d.card); // held and let go: the menu
  if (BOARD.dirty) { BOARD.dirty = false; scheduleRender(); }
}
if (DEMO) window.hiveBoard = { BOARD, issueBoardOn, issueSetView, boardMove, boardWhyNot, boardMenu }; // test handle

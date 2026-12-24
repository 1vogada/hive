import { clean, PLAIN_IV } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import {
  editText, expField, govFx, oneEmoji, rowPlain, textLimit, THREAD_NAME_MAX, threadStart, waitIn,
} from "../shared/messages.js";
import { $, HISTORY } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { plainUnzip } from "../core/crypto.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { enqueue } from "../server/lifecycle.js";
import { asNow, can, handleRow, securedAt } from "../server/governance.js";
import { gateEvent, govMsg } from "../server/row-gate.js";
import { openRow, rowAllowed } from "../protected/keys.js";
import { canSee } from "../channels/private.js";
import { slowDrop } from "../channels/slowmode.js";
import { ckHold } from "../channels/keys.js";
import { postTags } from "../channels/forums.js";
import { threadArchived } from "../channels/options.js";
import { panicDrop } from "../server/panic.js";
import { botMsgMark } from "../bots/settings.js";
import {
  applyFx, boxFor, fxCame, fxWait, insertSorted, mentionsMe, pastSilent, readForward,
} from "../chat/incoming.js";
import { loadNo, loadOnce } from "../chat/loading.js";
import { alertFor, away } from "../chat/notifications.js";
import { cleanFiles } from "../chat/files.js";
import { renderSide } from "../render/render.js";
import { refDrawn } from "../render/message.js";
import { rowLost } from "../chat/actions.js";
import { shouldNotify } from "../channels/notify-types.js";
import {
  refreshThreadBar, renderThread, renderThreadHead, renderThreadMessage, renderThreadsBtn, scheduleThreadRender,
} from "./panel.js";
import { adoptLocal, refuseLocal } from "../chat/delivery.js";
import { ackLoaded, fxNote, queueAck } from "../chat/acks.js";
import { expGoneOnArrival, expTrack, rowExp } from "../features/disappearing.js";
import { laterHold } from "../features/send-later.js";
import { voArrived, voAt, voSeenRow } from "../features/view-once.js";
import { vofMsg } from "../features/view-once-files.js";
import { onVote } from "../features/polls.js";
import { onCheck } from "../features/checklists.js";
import { msgExtras } from "../chat/extras-wiring.js";
import { blockedMsg } from "../dm/friends.js";
import { clearedId, threadCleared } from "../channels/clear.js";
import { encHold } from "../channels/encrypt.js";
import { cemoTok } from "../server/emoji.js";
import { onGame } from "../plugins/games.js";
import { taskRow } from "../features/tasks.js";
import { heardMsg } from "../chat/row-says.js";

// ---------- threads ----------
// A thread hangs off one message. Its lifecycle events go in the parent channel's room:
//   {k:"thread", id, ref: parent message id, name}   start; one thread per message (the earliest wins)
//   {k:"thread-name", id, name}                       rename (latest wins)
//   {k:"thread-state", id, closed: true|false}        close / reopen (latest wins)
// Its messages (msg/edit/del/react, same payloads as in a channel) live in a room of their own, derived
// from the secret like a channel's: roomFor("thread/" + id), sealed with the server key. Threads of a
// not-encrypted channel are not encrypted either. Their rows come in over the server's one realtime
// subscription; handleRow hands them to threadRow by room.
export const T = { s: null, id: null, aside: null }; // the thread open in the side panel (aside: see closeThread)
const THREAD_ID = /^[A-Za-z0-9_-]{8,40}$/;
const threadRoom = (s, id) => s.roomFor("thread/" + id);
export const rememberKey = (s) => "hive-threads-" + s.id;

// ---- who may do what with a thread: one function per action. Starting one and posting needs Send
// messages. Renaming, closing and reopening: the person who started it (sender id `s` of the signed
// {k:"thread"} event), or, once the server has an owner, anyone with Manage threads, who may also post
// in closed threads. While a row is being handled, can() answers as of that row.
// THREADS_OPEN_TO_ALL = true lets anyone rename/close instead.
const THREADS_OPEN_TO_ALL = false;
export function canStartThread(s, chId, senderId) { return can(s, senderId, P.SEND, chId); }
export function canRenameThread(s, t, senderId) { return THREADS_OPEN_TO_ALL || (!!t && !!senderId && (t.starter === senderId || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS)))); }
export function canCloseThread(s, t, senderId) { return canRenameThread(s, t, senderId); }
export const mayEditThread = (s, t) => asNow(s, () => canRenameThread(s, t, s.me)); // me, now: rename, close, reopen it, set its tags
// closed threads: only for Manage threads (blocked in the UI; not enforced on receive, a later close
// would hide messages written while it was open)
export function canPostInThread(s, t, senderId) { return !!t && ((!t.closed && !threadArchived(s, t)) || (securedAt(s) && can(s, senderId, P.MANAGE_THREADS))) && can(s, senderId, P.SEND, t.chId); } // (archived: closed too, channel features)

export function thr(s) {
  if (!s.thr) s.thr = { byId: new Map(), byRef: new Map(), rooms: new Map(), early: new Map(), init: null, catching: false };
  return s.thr;
}
function makeThread(s, id, room, chId) {
  const t = {
    id, room, chId, ref: null, name: "thread", nameAt: "", closed: false, stateAt: "", starter: null, starterN: "", at: "", tags: [], tagsAt: "",
    stub: true,   // only known from this browser's memory (a thread I'm in), its start event not seen yet
    lost: false,  // another thread was started on the same message first
    mine: false,  // I started it or posted in it: its messages notify me
    unread: 0,
    box: { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, first: null, loaded: false, more: false, batch: false },
  };
  thr(s).byId.set(id, t);
  thr(s).rooms.set(room, id);
  return t;
}
export const threadOf = (s, msgId) => { const t = s.thr && s.thr.byRef.get(msgId); return t && !t.lost && !t.stub && !t.gone ? t : null; };
export const curThread = () => (T.s && T.id && T.s.thr ? T.s.thr.byId.get(T.id) || null : null);
export const threadMsg = (id) => { const t = curThread(); return t ? t.box.byId.get(id) : null; };
export function threadsIn(s, chId) { return s.thr ? [...s.thr.byId.values()].filter((t) => !t.stub && !t.lost && !t.gone && t.chId === chId) : []; }
export function threadUnreadIn(s, chId) { let n = 0; if (s.thr) for (const t of s.thr.byId.values()) if (t.unread && !t.lost && !t.gone && t.chId === chId) n += t.unread; return n; }
export function threadCount(t) { let n = 0; for (const m of t.box.rows) if (!m.deleted) n++; return n; }
export function threadLastAt(t) { const r = t.box.rows; for (let i = r.length - 1; i >= 0; i--) if (!r[i].deleted) return r[i].at; return t.at; }
export function fmtAgo(at) {
  if (!at) return "";
  const d = Date.now() - new Date(at).getTime();
  if (d < 60e3) return "just now";
  if (d < 3600e3) return Math.floor(d / 60e3) + "m ago";
  if (d < 86400e3) return Math.floor(d / 3600e3) + "h ago";
  if (d < 7 * 86400e3) return Math.floor(d / 86400e3) + "d ago";
  return new Date(at).toLocaleDateString();
}

// Threads I'm in are remembered per server, so their messages can notify me before their channel
// has been opened in this session (we only learn about threads from the parent channel's history).
function rememberThread(s, t) {
  let all = store.json(rememberKey(s), {});
  if (!all || typeof all !== "object" || Array.isArray(all)) all = {};
  delete all[t.id];
  all[t.id] = { c: t.chId, n: t.name };
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - 300))) delete all[id];
  store.set(rememberKey(s), JSON.stringify(all));
}
function joinThread(s, t) { if (!t.mine) { t.mine = true; rememberThread(s, t); } }
// a thread that is known by its id alone (a stub) until its start event comes by: one of those, or one that a message of mine waits in (outbox.js)
export async function threadStub(s, id, chId, name = "") {
  const room = await threadRoom(s, id), t = thr(s).byId.get(id) || makeThread(s, id, room, chId); // (it can have come by meanwhile)
  if (t.stub) t.name = clean(name, THREAD_NAME_MAX) || t.name;
  return t;
}
export function initThreads(s) {
  const st = thr(s);
  if (!st.init) st.init = (async () => {
    const all = store.json(rememberKey(s), {});
    for (const [id, v] of Object.entries(all && typeof all === "object" ? all : {})) {
      if (!THREAD_ID.test(id) || !v || typeof v.c !== "string" || st.byId.has(id)) continue;
      (await threadStub(s, id, v.c, v.n)).mine = true;
    }
  })().catch((e) => console.error(e));
  return st.init;
}

// handleRow's hook: true when the row belongs to a thread's room (and was handled)
export async function threadRow(s, row, live) {
  await initThreads(s);
  const id = s.thr.rooms.get(row.room);
  if (!id) return false;
  await handleThreadRow(s, s.thr.byId.get(id), row, live);
  return true;
}

async function handleThreadRow(s, t, row, live) {
  const c = s.channels.get(t.chId);
  if (!c) return; // its channel isn't known (yet): not marked seen, so a later load still picks it up
  const box = t.box, id = String(row.id);
  if (box.seen.has(id)) return;
  box.seen.add(id);
  if (clearedId(s, t.chId, id) || threadCleared(s, t)) return; // cleared with its channel
  if (!box.last || row.created_at > box.last) box.last = row.created_at;
  if (!box.first || row.created_at < box.first) box.first = row.created_at;
  // same rule as channels: a plain channel's threads take plain rows only, an encrypted one's sealed ones only
  // (an open channel that was encrypted: by row id, rowPlain)
  let p, L = "plain", cv = 0;
  const pt = rowPlain(c, row.id);
  if (pt) {
    if (row.iv !== PLAIN_IV) { encHold(s, c, row, box); return; }
    try { p = await plainUnzip(JSON.parse(row.ct)); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    const o = await openRow(s, row.room, row, t.chId);
    if (!o) return;
    if (o.locked != null) { ckHold(s, row, t.chId, box); return; }
    p = o.p; L = o.L; cv = o.cv;
  }
  if (!p || typeof p !== "object") return;
  if (!rowAllowed(s, row, L, t.chId, cv)) return;
  const gate = await gateEvent(s, row, p, t.chId);
  if (!gate) return rowLost(s, id);
  const kind = p.k || "msg";
  const open = curThread() === t;
  const draw = open && !box.batch;
  const exp = rowExp(s, row, p, t.chId, t);
  if (expGoneOnArrival(s, id, kind, p, exp)) return;

  if (kind === "msg") {
    const files = cleanFiles(p.f, pt, s.id), vf = cleanFiles(p.vf, pt, s.id); // vf: view-once attachments
    const text = typeof p.t === "string" ? p.t.slice(0, textLimit(gate)) : "";
    if (!text.trim() && !files.length && !vf.length) return;
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t: text, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, sl: p.sl === true, im: p.im === true && p.sl !== true && (!!gate.ev || !!s.dm), gt: p.gt === true,
      th: t.id, // a thread message: reacting/editing/deleting it goes to the thread's room
      exp, rex: expField(p.rex),
      exp0: exp, vo: voAt(s, Number(row.id)), vch: t.chId, // view-once (see the channel's handleRowInner)
      pt, // plain text (see the channel's)
    };
    vofMsg(s, msg, vf); // (view-once attachments)
    expTrack(msg.exp); expTrack(msg.rex);
    govMsg(s, msg, gate);
    botMsgMark(s, box, row, msg, gate); // (bot settings)
    if (gate.ok && gate.sec && (slowDrop(s, box, row, msg.s, t.chId, true) || panicDrop(s, row, msg.s, t.chId, p))) return refuseLocal(s, box, msg, p, t.chId); // too soon for the thread slowmode
    msgExtras(s, msg, p, live); // poll, forwarded-from
    if (laterHold(s, box, t.chId, t, msg, row, p)) return; // send later (see the channel's)
    if (msg.s === s.me) joinThread(s, t); // posting makes me a participant
    // my own optimistic copy gets swapped in place; the bar under the parent still needs the new count
    if (adoptLocal(s, box, msg, p.cn)) { voArrived(s, box, id, t, draw); if (!box.batch) refreshThreadBar(s, t); return; }
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    fxCame(box, msg);
    voArrived(s, box, id, t, false);
    const mine = msg.s === s.me;
    if (mine) joinThread(s, t);
    if (draw) renderThreadMessage(s, t, msg);
    if (live && !mine) queueAck(s, msg.id, "delivered");
    if (live && !mine && (!open || away()) && canSee(s, t.chId) && !msg.botOff) {
      t.unread++; // on the thread bar; the channel's own badge doesn't count it (only a dot in the sidebar)
      if (shouldNotify(s, t.chId, msg, { participant: t.mine || mentionsMe(msg.t, msg.ev, s) })) alertFor(s, t.chId, msg, t);
      if (S.current === s.id) { renderSide(); renderThreadsBtn(s); }
    } else if (live && !mine && draw && !msg.botOff && !blockedMsg(s, msg)) heardMsg(s, msg);
    if (!box.batch) refreshThreadBar(s, t);
    return;
  }

  if (kind === "vote") { if (gate.ok && !gate.anon) fxNote(box, p.s, id, p.n); if (onVote(box, row, p, gate) && draw) scheduleThreadRender(); return; } // poll votes
  if (kind === "check") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onCheck(box, row, p, gate)) { if (draw) scheduleThreadRender(); taskRow(s, t.chId, t, box, row, p, live); } return; } // checklist ticks and items
  if (kind === "game") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onGame(s, t.chId, t, box, row, p, gate, live) && draw) scheduleThreadRender(); return; } // moves in a plugin's game
  if (kind === "seen") { if (gate.ok) voSeenRow(s, box, row, p, t); return; } // view-once: signed only

  if (kind === "edit" && gate.ok && panicDrop(s, row, String(p.s || ""), t.chId, p)) return; // (the panic button: no link edited in)
  if (kind === "edit" || kind === "del" || kind === "react") {
    const f = {
      k: kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: row.created_at, rid: id,
      t: editText(p, textLimit(gate)), gt: p.gt === true, // an edit: the editor's limit at its row
      e: oneEmoji(p.e) || cemoTok(p.e), on: p.on !== false, // (custom server emoji: a <:name:id> token)
    };
    govFx(f, gate, p);
    if (f.v) fxNote(box, f.s, id, f.n); // receipts: their app had this channel/thread up to this row
    const ref = String(p.ref || "");
    const target = box.byId.get(ref);
    if (target) {
      applyFx(target, f);
      if (draw) scheduleThreadRender();
      if (!box.batch && kind === "del") refreshThreadBar(s, t);
    } else fxWait(box, ref, f);
  }
}

// thread / thread-name / thread-state events from a channel's room
export async function threadEvent(s, chId, p, row, draw) {
  await initThreads(s);
  const st = thr(s);
  const id = typeof p.id === "string" && THREAD_ID.test(p.id) ? p.id : null;
  if (!id) return;
  const sender = String(p.s || "");
  if (p.k === "thread") {
    const start = threadStart(p), ref = start && start.ref;
    if (!start || !canStartThread(s, chId, sender)) return;
    let t = st.byId.get(id);
    if (t && !t.stub) return; // seen it already
    if (!t) t = makeThread(s, id, await threadRoom(s, id), chId);
    // a thread on a disappearing message disappears with it (exp: the start event's, or the parent's)
    const parent = boxFor(s, chId).byId.get(ref);
    const exp = Math.min(...[expField(p.exp), parent && parent.exp].filter((x) => x > 0), Infinity);
    Object.assign(t, {
      chId, ref, starter: sender, starterN: start.n, at: row.created_at, stub: false,
      name: start.name, nameAt: row.created_at, exp: exp < Infinity ? exp : 0, tags: postTags(p.tags), tagsAt: row.created_at,
      startRow: String(row.id), // view-once: its start row's expiry goes forward with the parent (voAsk)
    });
    expTrack(t.exp);
    // one thread per message: the earliest start wins (then the smaller id), in whatever order they arrive
    const other = st.byRef.get(ref);
    if (other && other !== t && (other.at < t.at || (other.at === t.at && other.id < t.id))) t.lost = true;
    else { if (other && other !== t) other.lost = true; st.byRef.set(ref, t); t.lost = false; }
    if (sender === s.me) joinThread(s, t); else if (t.mine) rememberThread(s, t);
    const early = st.early.get(id); // renames / closes that came before the start
    if (early) { st.early.delete(id); for (const f of early) applyThreadFx(s, t, f); }
    const waiting = s.pending.get(t.room); // its messages that came before we knew the thread
    if (waiting) { s.pending.delete(t.room); for (const r of waiting) await handleRow(s, r, true); }
    if (draw) refDrawn(s, chId, boxFor(s, chId), ref, "thread"); // the parent's row: its thread bar
    if (curThread() === t) renderThread({ keep: true });
    return;
  }
  const f = { k: p.k, s: sender, at: row.created_at, rid: row.id, chId, name: clean(p.name, THREAD_NAME_MAX), closed: p.closed === true, tags: postTags(p.tags) };
  const t = st.byId.get(id);
  if (!t || t.stub) {
    const list = st.early.get(id) || [];
    waitIn(list, f, 50);
    st.early.set(id, list);
    return;
  }
  applyThreadFx(s, t, f);
  if (draw) refreshThreadBar(s, t);
  if (curThread() === t) renderThreadHead();
}
function applyThreadFx(s, t, f) {
  if (f.chId !== t.chId) return;
  if (f.k === "thread-name") {
    if (!f.name || f.at < t.nameAt || !canRenameThread(s, t, f.s)) return;
    t.name = f.name; t.nameAt = f.at;
    if (t.mine) rememberThread(s, t);
  } else if (f.k === "thread-state") {
    if (f.at < t.stateAt || !canCloseThread(s, t, f.s)) return;
    t.closed = f.closed; t.stateAt = f.at;
    if (!f.closed) t.reopenAt = f.at; // reopening un-archives (channel features)
  } else if (f.k === "thread-tags") { // a forum post's tags (channel features): like a rename
    if (f.at < t.tagsAt || !canRenameThread(s, t, f.s)) return;
    t.tags = f.tags; t.tagsAt = f.at;
  }
}

// History of a thread, loaded once: when its panel opens, or when its bar is on screen (countThread). quiet: as in loadChannel
export function loadThread(s, t, quiet = false) {
  const box = t.box;
  return loadOnce(s, box, async () => {
    const rows = await s.conn.history(t.room, {});
    box.more = rows.length >= HISTORY;
    trackThreadIds(box, rows);
    await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
    ackLoaded(s, box, t.chId); // receipts, like loadChannel
    await pastSilent(s, t.chId, box, () => loadOlderThread(s, t));
  }, (was) => {
    if (!box.failed) refreshThreadBar(s, t);
    if (curThread() !== t) return;
    if (box.failed && !quiet) loadNo(true, was, "Couldn't load the thread");
    renderThread();
  });
}
// it is drawn somewhere with its number of messages: they are read for that, once (loading.js)
export function countThread(s, t) { if (!t.box.loaded && !t.box.failed) loadThread(s, t, true); }
export async function loadOlderThread(s, t) {
  const box = t.box;
  if (box.tFirstId == null) return;
  const log = $("threadLog"), fromBottom = log.scrollHeight - log.scrollTop;
  try {
    const rows = await s.conn.history(t.room, { beforeId: box.tFirstId });
    box.more = rows.length >= HISTORY;
    trackThreadIds(box, rows);
    await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
  } catch (e) { console.error(e); toast("Couldn't load older messages"); return; }
  refreshThreadBar(s, t);
  if (curThread() === t) { renderThread({ keep: true }); log.scrollTop = log.scrollHeight - fromBottom; }
}
// Thread history paging by row id, like channels (catch-up after, "load older" before).
export function trackThreadIds(box, rows) {
  for (const r of rows) {
    const id = Number(r.id);
    if (box.tFirstId == null || id < box.tFirstId) box.tFirstId = id;
    if (box.tLastId == null || id > box.tLastId) box.tLastId = id;
  }
  if (box.tLastId == null) box.tLastId = 0; // loaded but empty: catch up from the start
}
// Like catchUp, for threads whose history is loaded.
export async function catchUpThreads(s) {
  if (!s.ready || !s.thr || s.thr.catching) return;
  s.thr.catching = true;
  s.thrCaughtAt = Date.now(); // (catchUpDue)
  try {
    for (const t of [...s.thr.byId.values()]) {
      if (!t.box.loaded || t.box.tLastId == null) continue;
      t.box.tLastId = (await readForward(s, t.room, t.box.tLastId, true)).last;
    }
  } catch (e) { console.error(e); }
  finally { s.thr.catching = false; }
}

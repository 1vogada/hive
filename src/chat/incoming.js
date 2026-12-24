import { clean, PLAIN_IV } from "../shared/basics.js";
import {
  cleanPin, editFits, editText, expField, govFx, mayDelete, mayEdit, oneEmoji, rowPlain, textLimit, waitIn,
} from "../shared/messages.js";
import { mediaNo } from "../shared/rows.js";
import { $, HISTORY, MAX_PAGES, PAGE } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { plainUnzip } from "../core/crypto.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { enqueue, sentHere } from "../server/lifecycle.js";
import { authAt, handleRow, metaArrived } from "../server/governance.js";
import { govChanged } from "../server/rekey.js";
import { gateEvent, govMsg, mentionsMyRole } from "../server/row-gate.js";
import { locked, openRow, rowAllowed } from "../protected/keys.js";
import { holdRow, unlockRows } from "../protected/wraps.js";
import { lobbyRow } from "../protected/invite-dialog.js";
import { canSee } from "../channels/private.js";
import { slowDrop } from "../channels/slowmode.js";
import { absorbChanKeys, ckHold, ckMissing, walkChanPrev } from "../channels/keys.js";
import { chanInView } from "../channels/age-warning.js";
import { panicDrop } from "../server/panic.js";
import { botMsgMark } from "../bots/settings.js";
import { nickOf } from "../people/nicknames.js";
import { loadNo, loadOnce } from "./loading.js";
import { alertFor, away, updateTitle } from "./notifications.js";
import { cleanFiles } from "./files.js";
import { bumpJump, markSeen, readSeen } from "./read-markers.js";
import { renderRail, renderSide, unreadDrawn } from "../render/render.js";
import { renderHead, renderLog, scheduleRender } from "../render/log.js";
import { dropMessage, patchMessage, refDrawn, renderMessage } from "../render/message.js";
import { renderTyping } from "../render/members.js";
import { channelGone, openChannel, pickChannel } from "../ui/navigation.js";
import { rowLost } from "./actions.js";
import { shouldNotify } from "../channels/notify-types.js";
import { threadEvent, threadRow } from "../threads/rules.js";
import { adoptLocal, refuseLocal } from "./delivery.js";
import { obFlush } from "./outbox.js";
import { ackLoaded, fxNote, queueAck } from "./acks.js";
import { countMention, keywordHit } from "../settings/notify-levels.js";
import { expGoneOnArrival, expTrack, rowExp } from "../features/disappearing.js";
import { laterHold } from "../features/send-later.js";
import { voArrived, voAt, voSeenRow } from "../features/view-once.js";
import { ehKeep } from "../features/edit-history.js";
import { vofMsg } from "../features/view-once-files.js";
import { writtenIn } from "../composer/boxes.js";
import { composeDeleted } from "../composer/drafts.js";
import { onVote } from "../features/polls.js";
import { onCheck } from "../features/checklists.js";
import { msgExtras } from "./extras-wiring.js";
import { blockedMsg } from "../dm/friends.js";
import { dmGateRow, dmRowOk } from "../dm/direct.js";
import { clearedId } from "../channels/clear.js";
import { encHold } from "../channels/encrypt.js";
import { cemoTok } from "../server/emoji.js";
import { pluginMsgLive } from "../plugins/rpc.js";
import { onGame } from "../plugins/games.js";
import { issueChanged, issueModeAt, issueRow } from "../features/issues.js";
import { taskRow } from "../features/tasks.js";
import { heardMsg, unheard } from "./row-says.js";
import { splitCame, splitSees } from "../features/split.js";

// ---------- incoming rows ----------
export function boxFor(s, chId) {
  let b = s.msgs.get(chId);
  if (!b) {
    b = { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, firstId: null, lastId: null, loaded: false, more: false, batch: false };
    s.msgs.set(chId, b);
  }
  return b;
}
export function insertSorted(arr, msg) {
  let i = arr.length;
  while (i > 0 && arr[i - 1].at > msg.at) i--;
  arr.splice(i, 0, msg);
  return i;
}
export const hasFiles = (m) => m.files.length > 0 || !!(m.vf && m.vf.length); // (vf: view-once attachments)
export function applyFx(msg, f) {
  if (f.rid && (msg.fxRows ||= []).length < 400) msg.fxRows.push(f.rid); // its edit, reaction and pin rows: a real delete takes them too
  if (f.k === "edit") {
    if (!editFits(f.t, hasFiles(msg)) || !mayEdit(msg, f)) return;
    ehKeep(msg, f); // (edit history)
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.gt = f.gt === true; msg.edited = true; msg.editAt = f.at; } // an edit brings its own greentext flag
  } else if (f.k === "del") {
    if (mayDelete(msg, f)) { composeDeleted(msg); msg.deleted = true; msg.eds = null; unheard(msg.id); } // (edit history: none for deleted messages)
  } else if (f.k === "react") {
    if (!f.e) return;
    // a signed reaction: they've seen this message (kept after they take it back; receipts and seen heads)
    if (f.v && f.on && f.s) { const at = Date.parse(f.at) || 0, o = (msg.rxBy ||= new Map()).get(f.s); if (!o || o.at < at) msg.rxBy.set(f.s, { at, n: f.n }); }
    const rx = f.e + "|" + f.s, last = (msg.rxLast ||= new Map()); // (one taken back stays so when the page with "on" comes later)
    if (Number(f.rid) < (last.get(rx) || 0)) return;
    if (Number(f.rid)) last.set(rx, Number(f.rid));
    if (!msg.reacts) msg.reacts = new Map();
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else { who.delete(f.s); if (f.lme && !f.sec) who.delete(f.lme); }
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}

export function fxWait(box, ref, f) {
  const list = box.pendingFx.get(ref) || [];
  waitIn(list, f, 100);
  box.pendingFx.set(ref, list);
}
// the message is here now: what waited for it counts. true when there was something
export function fxCame(box, msg) {
  const fx = box.pendingFx.get(msg.id);
  if (!fx) return false;
  box.pendingFx.delete(msg.id);
  for (const f of fx) applyFx(msg, f);
  if (msg.deleted) box.pins.delete(msg.id); // (nor among the pins)
  return true;
}

export async function handleRowInner(s, row, live) {
  if (s.dm && !dmGateRow(s, row)) return; // a gated DM: rows that didn't come through hive_post (blocking in the database)
  if (row.room === s.metaRoom) {
    const id = String(row.id);
    if (s.metaSeen.has(id)) return;
    if (live && !s.ready) { s.metaHeld.push(row); return; } // live rows wait until the whole log is in
    s.metaSeen.add(id);
    const o = await openRow(s, s.metaRoom, row); // the layer from the iv: kx, or a server key version
    if (!o) return;
    if (o.locked != null) { if (o.locked !== "c") holdRow(s, row); return; } // a key I don't have (yet); channel keys never seal settings
    const m = o.p;
    // a key event may bring me a key (absorbKeys, once applyEntry has authorized it): rows that were
    // waiting for it go after this one
    s.keyGot = false;
    const ck = !!m && m.k === "chan-keys" && o.L !== "x"; // a private channel's key (channel features)
    const open = s.ready && S.current === s.id && s.channels.get(s.current), words = open && writtenIn(s, open.id); // (this may delete it)
    let got = ck && await absorbChanKeys(s, m);
    await metaArrived(s, row, m, o.L);
    if (s.keyGot) { got = true; s.keyGot = false; }
    if (ck && await walkChanPrev(s)) got = true;
    if (got) await unlockRows(s);
    if (got && ck) { obFlush(s); scheduleRender(); } // what I wrote before this channel's key was here, and "you don't have it yet" goes
    if (s.ready) {
      renderRail();
      if (S.current === s.id) {
        const before = s.current; // (null: the one that was open is deleted)
        pickChannel(s);
        renderSide(); renderHead();
        const lost = open && s.current !== open.id && (!before || before === open.id);
        if (lost && !sentHere(m)) channelGone(s, open.name, s.channels.has(open.id), words);
        else if (lost || s.current !== before) { if (s.current) openChannel(s, s.current, "here"); else renderLog(); }
      }
      govChanged(s);
    }
    return;
  }

  // protected servers: the knock room and the invites' lobbies
  if (row.room === s.knockRoom || s.lobbyRooms.has(row.room)) return lobbyRow(s, row);

  if (await threadRow(s, row, live)) return; // a thread's own room

  const chId = s.rooms.get(row.room);
  if (!chId) { // channel (or thread) not known yet, keep it for when it shows up
    const list = s.pending.get(row.room) || [];
    if (list.length < 300) list.push(row);
    s.pending.set(row.room, list);
    return;
  }
  const c = s.channels.get(chId);
  const box = boxFor(s, chId);
  const id = String(row.id);
  if (box.seen.has(id)) return;
  box.seen.add(id);
  if (!box.last || row.created_at > box.last) box.last = row.created_at; // for the "read up to" marker
  if (box.firstId == null || Number(row.id) < box.firstId) box.firstId = Number(row.id); // "load older" goes below this id
  if (clearedId(s, chId, id)) { box.more = false; return; } // the channel was cleared after this row: nothing older to load either

  // plain channels only accept plain rows and encrypted channels only encrypted ones,
  // so nobody can slip readable junk into an encrypted channel with just the public key.
  // An open channel that was encrypted: plain rows before the switch, encrypted ones after it (rowPlain)
  let p, L = "plain", cv = 0;
  const pt = rowPlain(c, row.id);
  if (pt) {
    if (row.iv !== PLAIN_IV) { encHold(s, c, row, box); return; }
    try { p = await plainUnzip(JSON.parse(row.ct)); } catch { return; }
  } else {
    if (row.iv === PLAIN_IV) return;
    const o = await openRow(s, row.room, row, chId);
    if (!o) return;
    if (o.locked != null) { ckHold(s, row, chId, box); return; } // sealed with a key I don't have (yet)
    p = o.p; L = o.L; cv = o.cv;
  }
  if (!p || typeof p !== "object") return;
  if (!rowAllowed(s, row, L, chId, cv)) return; // protected: not through the gate, or sealed with an old key
  const gate = await gateEvent(s, row, p, chId); // signature + permission as of this row; null: ignore it
  if (!gate) return rowLost(s, id);
  const kind = p.k || "msg";
  if (s.dm && !dmRowOk(s, p, live, kind)) return; // DMs: blocked people, only the two of us
  const viewing = chanInView(s, chId);
  // disappearing: gone already (or about a message that is) → as if it never came
  const exp = rowExp(s, row, p, chId, null);
  if (expGoneOnArrival(s, id, kind, p, exp)) return;
  if (kind !== "msg" && clearedId(s, chId, p.ref)) return; // a pin, reaction, edit or thread of a cleared message

  if (kind === "msg") {
    const files = cleanFiles(p.f, pt, s.id), vf = cleanFiles(p.vf, pt, s.id); // vf: view-once attachments
    const t = typeof p.t === "string" ? p.t.slice(0, textLimit(gate)) : "";
    if (!t.trim() && !files.length && !vf.length) return;
    if (mediaNo(authAt(s, Number(row.id)), chId, [...files, ...vf])) return; // media channel: a picture or video, or nothing
    const msg = {
      id, at: row.created_at, s: String(p.s || ""), n: clean(p.n, 30) || "someone",
      t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, reacts: null,
      es: PACK_KEYS.has(p.es) ? p.es : null, // sender's emoji style; edits keep it
      sl: p.sl === true, // sent with /silent: no notification or sound for anyone
      im: p.im === true && p.sl !== true && (!!gate.ev || !!s.dm), // sent with /important: the only thing that gets through mute (owned servers: only from someone who may ping @everyone)
      gt: p.gt === true, // the sender has greentext on: their ">" lines are greentext (chat box settings)
      exp, rex: expField(p.rex), // when it disappears (0: never); when the message it replies to does
      exp0: exp, vo: voAt(s, Number(row.id)), vch: chId, // view-once mode as of its row (exp0: before "seen" shortened it)
      iss0: !p.re && issueModeAt(s, chId, Number(row.id)), // issue mode as of its row: a new top-level message is an open issue (issue mode)
      pt, // stored as plain text (an open channel's, or one from before the channel was encrypted)
    };
    vofMsg(s, msg, vf); // view-once attachments: m.vf and their rules (m.vo)
    expTrack(msg.exp); expTrack(msg.rex);
    govMsg(s, msg, gate);
    botMsgMark(s, box, row, msg, gate); // a bot's message its settings don't allow: folded (bot settings)
    if (gate.ok && gate.sec && (slowDrop(s, box, row, msg.s, chId, false) || panicDrop(s, row, msg.s, chId, p))) return refuseLocal(s, box, msg, p, chId); // too soon for the slowmode
    msgExtras(s, msg, p, live); // poll, forwarded-from
    if (laterHold(s, box, chId, null, msg, row, p)) return; // send later: not due yet, hidden until its time (or placed at it)
    if (live) pluginMsgLive(s, chId, msg); // (plugins)
    if (adoptLocal(s, box, msg, p.cn)) { voArrived(s, box, id, null, viewing && !box.batch); return; } // my own message that was already showing as "sending"
    insertSorted(box.rows, msg);
    box.byId.set(id, msg);
    fxCame(box, msg);
    voArrived(s, box, id, null, false); // view-once: seen rows that came first (an older page loaded later)

    const mine = msg.s === s.me;
    if (viewing && !box.batch) renderMessage(s, chId, msg);
    if (live && !mine && canSee(s, chId) && !msg.botOff) { // a channel I can't see: no unread, mention or notification (nor a folded bot message)
      queueAck(s, msg.id, "delivered");
      s.typing.delete(msg.s);
      renderTyping();
      if (!viewing && readSeen(chId, msg.at)) { /* read on another device already (read markers on the account) */ }
      else if (!(viewing || splitSees(s, chId)) || away()) {
        s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
        unreadDrawn(s, chId); // the server's button and the channel's row, not the whole rail and list
        updateTitle();
        if (!blockedMsg(s, msg) && (mentionsMe(msg.t, msg.ev, s) || keywordHit(msg.t))) countMention(s, chId); // for the quick switcher's @ marker
        // /silent or a silent channel: never; /important or an important channel: always; else unless muted
        if (shouldNotify(s, chId, msg)) alertFor(s, chId, msg);
      } else { markSeen(s, chId); if (!box.batch && !blockedMsg(s, msg)) heardMsg(s, msg); }
      if (viewing && !box.batch) bumpJump();
    }
    return;
  }

  if (kind === "thread" || kind === "thread-name" || kind === "thread-state" || kind === "thread-tags") {
    await threadEvent(s, chId, p, row, viewing && !box.batch);
    return;
  }

  // poll votes, checklist ticks and items: the poll's / checklist's row is drawn again (only it, when that is enough;
  // nothing when that message isn't loaded here)
  if (kind === "vote") { if (gate.ok && !gate.anon) fxNote(box, p.s, id, p.n); if (onVote(box, row, p, gate) && viewing && !box.batch) refDrawn(s, chId, box, p.ref, kind); return; }
  if (kind === "check") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onCheck(box, row, p, gate)) { if (viewing && !box.batch) refDrawn(s, chId, box, p.ref, kind); taskRow(s, chId, null, box, row, p, live); } return; }

  if (kind === "game") { if (gate.ok) fxNote(box, p.s, id, p.n); if (onGame(s, chId, null, box, row, p, gate, live) && viewing && !box.batch) refDrawn(s, chId, box, p.ref, kind); return; } // moves in a plugin's game

  if (kind === "seen") { if (gate.ok) voSeenRow(s, box, row, p, null); return; } // view-once: signed only

  if (kind === "issue" || kind === "issue-archive") { if (issueRow(s, box, chId, row, p, gate)) { if (!box.batch) issueChanged(s, chId, viewing); taskRow(s, chId, null, box, row, p, live); } return; } // (issue mode)

  if (kind === "pin") {
    const ref = String(p.ref || ""), m = box.byId.get(ref), last = (box.pinLast ||= new Map()), f = { k: "pin", s: String(p.s || ""), rid: id };
    if (!ref) return;
    if (m) applyFx(m, f); else fxWait(box, ref, f); // (its row has a copy of the words: a real delete takes it too)
    if (Number(id) < (last.get(ref) || 0)) return; // (an older page: it was unpinned, or pinned again, since)
    last.set(ref, Number(id));
    if (p.on === false || (m && m.deleted)) box.pins.delete(ref);
    else { box.pins.set(ref, { id: ref, ...cleanPin(p, row.created_at), s: f.s, exp, rid: id }); expTrack(exp); }
    if (viewing && !box.batch) { refDrawn(s, chId, box, ref, kind); renderHead(); }
    return;
  }

  if (kind === "edit" && gate.ok && panicDrop(s, row, String(p.s || ""), chId, p)) return; // (the panic button: no link edited in)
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
      if (target.deleted && box.pins.delete(ref) && viewing && !box.batch) renderHead(); // (its words were still to be read among the pins)
      if (viewing && !box.batch && !(kind === "del" ? target.deleted && dropMessage(s, chId, target.id) : patchMessage(s, chId, target, kind))) scheduleRender(); // (only its row, when that is enough)
    } else fxWait(box, ref, f);
  }
}

// @everyone and @here ping everybody; @Name pings that name only as a whole word,
// so "@v" doesn't ping someone because another person is called "vasko"
export const EVERYONE_RE = /(^|[^\w@])@(everyone|here)(?![\w])/i;
// ev: the sender may ping everyone (false for unsigned messages and people without Mention @everyone)
export function mentionsMe(text, ev = true, s = null) {
  const t = String(text || "");
  if (ev !== false && EVERYONE_RE.test(t)) return true;
  if (mentionsMyRole(s, t, ev !== false)) return true;
  const nick = nickOf(s, s && s.me);
  return [S.name, nick].some((n) => n && new RegExp("(^|[^\\w@])@" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "iu").test(t));
}
// "/silent hi" or "@silent hi" sends "hi" without notifying anyone
export const SILENT_RE = /^\s*[\/@]silent(\s+|$)/i;
// "/important hi" or "@important hi" notifies even people who muted the server or channel
export const IMPORTANT_RE = /^\s*[\/@]important(\s+|$)/i;

// The newest page of a channel (loading.js). quiet: nobody asked for it just now, so nobody is told when it doesn't work
export function loadChannel(s, chId, quiet = false) {
  const box = boxFor(s, chId);
  return loadOnce(s, box, async () => {
    const rows = await s.conn.history(s.channels.get(chId).room, {});
    box.more = rows.length >= HISTORY;
    box.lastId = rows.reduce((m, r) => Math.max(m, Number(r.id)), box.lastId || 0); // catchUp goes on from here
    await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
    ackLoaded(s, box, chId); // receipts: live rows are acked as they come, these came from the history
  }, (was) => {
    const here = S.current === s.id && s.current === chId;
    if (box.failed) return quiet || loadNo(here || splitSees(s, chId), was, "Couldn't load messages");
    if (!was) return; // (who opened it draws it)
    if (here) openChannel(s, chId, "here");
    splitCame(s, chId);
  });
}

// A whole page of rows that show nothing by themselves (votes, reactions to something older) isn't an empty channel or thread:
// on to the messages before them, a few pages at most. older: loads one more page (false: nobody is looking any more)
export async function pastSilent(s, chId, box, older) {
  for (let i = 0, n = 0; i < 5 && box.more && !box.rows.length && box.seen.size > n && !ckMissing(s, chId) && !locked(s); i++) { n = box.seen.size; if (await older() === false) return; } // (nothing new came: no connection)
}
export async function loadOlder(s, chId) {
  const box = boxFor(s, chId);
  const c = s.channels.get(chId);
  if (!c || box.firstId == null) return;
  const log = $("log");
  const fromBottom = log.scrollHeight - log.scrollTop;
  try {
    const rows = await s.conn.history(c.room, { beforeId: box.firstId });
    box.more = rows.length >= HISTORY;
    await enqueue(s, async () => { box.batch = true; for (const r of rows) await handleRow(s, r, false); box.batch = false; });
  } catch (e) { console.error(e); box.batch = false; toast("Couldn't load older messages"); return; }
  if (S.current === s.id && s.current === chId) {
    renderLog({ keep: false });
    log.scrollTop = log.scrollHeight - fromBottom;
  }
}

// Everything from row fromId up to what is loaded, and a page before it, in one go (jump to a date). False: that is over
// BACK_PAGES pages, nothing was loaded (a part of it would leave a hole in the log).
const BACK_PAGES = 10;
export async function loadBackTo(s, chId, fromId) {
  const box = boxFor(s, chId), room = s.channels.get(chId).room, got = [];
  let after = fromId - 1;
  for (let i = 0; ; i++) {
    if (i >= BACK_PAGES) return false;
    const rows = await s.conn.history(room, { afterId: after });
    for (const r of rows) { after = Math.max(after, Number(r.id)); if (Number(r.id) < box.firstId) got.push(r); }
    if (rows.length < PAGE || after >= box.firstId) break;
  }
  const before = await s.conn.history(room, { beforeId: fromId });
  const more = before.length >= HISTORY;
  await enqueue(s, async () => {
    box.more = more; // (before the rows: one from before a clear says there is nothing older)
    box.batch = true;
    try { for (const r of before.concat(got)) await handleRow(s, r, false); } finally { box.batch = false; }
  });
  if (S.current === s.id && s.current === chId) renderLog({ keep: false });
  return true;
}

// Every row of a room with an id above afterId, oldest id first, a page at a time, through handleRow.
// Returns the highest id read. Stops after MAX_PAGES pages (capped: true); the next call goes on from there.
export async function readForward(s, room, afterId, live) {
  let last = afterId || 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await s.conn.history(room, { afterId: last });
    for (const r of rows) last = Math.max(last, Number(r.id));
    await enqueue(s, async () => {
      for (const r of rows) { try { await handleRow(s, r, live); } catch (e) { console.error(e); } }
    });
    if (rows.length < PAGE) return { last, capped: false };
  }
  return { last, capped: true };
}

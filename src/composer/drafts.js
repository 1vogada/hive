import { clean, LONG_MAX } from "../shared/basics.js";
import { store, toast, userKey } from "../core/helpers.js";
import { S } from "../core/state.js";
import { boxFor } from "../chat/incoming.js";
import { giveFiles, takeFiles } from "./attachments.js";
import { textNow } from "../chat/sending.js";
import { prefs } from "../settings/prefs.js";
import { expTrack, replyExp, replyGone } from "../features/disappearing.js";
import { LATER_MAX, laterBase } from "../features/send-later.js";
import { BOX, boxPut, draftDraw, goneToast, inBox } from "./boxes.js";
import { cleanMfx } from "../features/message-effects.js";
import { voiceDrop } from "../features/voice.js";

// ---------- drafts: the message that is being written in a chat ----------
// Each chat (a channel, a DM, a thread) has one: its words, the reply or the edit that is on, its files, and what was picked for it (when
// it goes out, an effect, a timer). It belongs to the chat, not to the message box it is written in (boxes.js): when that box goes to
// another chat it waits here, and all of it is there again when one comes back. So nothing meant for one chat goes along in another.
// Until it is sent, all but its files and an edit is kept in localStorage too, for after a reload and for the other tabs
// ("hive-draft-<server>-<channel>", "hive-draft-t-<server>-<thread>": {t, re, later, ef, ttl, at}). "Keep drafts" off (chat box
// settings): a draft is empty once its box moves on.
//   key              the one in localStorage; "" for a box without a chat      s, chId, th   its chat (th: the thread, or null)
//   t                the words of the next message. While they are in a box, that box has them: ask draftWords
//   re               what it answers: {id, n: who wrote that, x: when that disappears}, or null
//   edit             the edit that is on: {id, t: its words while they are in no box}, or null. What was written before it waits in t
//   files, vo1       what is attached (attachments.js); to be seen once?
//   later, ef, ttl   when it goes out (0: at once), its effect, after how many seconds it disappears
//   voice            a voice message that is being recorded for it, or waits to be sent (features/voice.js)
//   go               what is on its way out of the box right now, or null (submit.js)      hist   what Ctrl+Z goes back to (undo.js)
//   was, at, soon    what localStorage has of it, since when, and the timer until it is written there again
// A chat keeps the same one as long as Hive knows the chat: a window that was opened for it can hold on to it
const DRAFTS = new Map(); // key → its draft
export function blank() {
  const d = { key: "", s: null, chId: null, th: null, t: "", re: null, edit: null, files: [], vo1: false, later: 0, ef: "", ttl: 0, voice: null, go: null, hist: null, was: "", at: 0, soon: 0 };
  d.was = draftNow(d, "");
  return d;
}
export const draftKey = ({ s, chId, th }) => (th ? "hive-draft-t-" + s.id + "-" + th.id : "hive-draft-" + s.id + "-" + chId);
// the draft of a chat: {s, chId, th}, or a draft itself. Without a chat: an empty one that nothing is kept of
export function draftFor(at) {
  if (!at || !at.s) return blank();
  const key = draftKey(at), d = DRAFTS.get(key) || Object.assign(blank(), { key });
  DRAFTS.set(key, d);
  d.s = at.s; d.chId = at.chId; d.th = at.th || null; // (a server that one joined again is another object)
  if (!inBox(d)) draftLoad(d);
  return d;
}
export const draftIf = (at) => DRAFTS.get(draftKey(at)) || null; // (only when something was written there)
export const rowsOf = (d) => (d.th ? d.th.box : boxFor(d.s, d.chId)); // the messages of its chat
// the words of the next message, wherever they are
export const draftWords = (d) => { const k = !d.edit && inBox(d); return k ? BOX[k].ta.value : d.t; };
// other ones, not typed
export function draftPut(d, t) {
  const k = !d.edit && inBox(d);
  d.t = t;
  if (k) boxPut(k, t);
  draftKeep(d);
}

// ---- in localStorage
const keptAt = (key) => { const o = store.json(key, null); return o ? Number(o.at) || 1 : 0; };
function draftNow(d, t = draftWords(d)) { return JSON.stringify([t, d.re && [d.re.id, d.re.n, d.re.x], d.later, d.ef, d.ttl]); }
// what is there counts when it is newer than what this tab knows: another one may have written in this chat meanwhile, or sent it
function draftLoad(d) {
  if (prefs.chat.drafts && keptAt(d.key) !== d.at) {
    const o = store.json(d.key, null) || {}, r = o.re, num = (x, max) => (Number.isInteger(x) && x > 0 && x <= max ? x : 0);
    d.at = keptAt(d.key);
    d.t = typeof o.t === "string" ? o.t.slice(0, LONG_MAX) : "";
    d.re = r && typeof r.id === "string" && /^\d{1,18}$/.test(r.id) ? { id: r.id, n: clean(r.n, 30) || "someone", x: Number(r.x) || 0 } : null;
    d.later = num(o.later, Date.now() + 2 * LATER_MAX); d.ttl = num(o.ttl, LATER_MAX / 1000); d.ef = cleanMfx(o.ef) || ""; // (a time that has passed stays: sending says so)
    d.was = draftNow(d, d.t);
  }
  reStill(d);
}
// it was put away for a while: is what it answers still there?
function reStill(d) {
  const m = d.re && rowsOf(d).byId.get(d.re.id);
  if (d.re && (replyGone(d.s, d.re) || (m && m.deleted))) d.re = null;
  if (d.re && d.re.x) expTrack(d.re.x);
}
// written there, when it changed
export function draftKeep(d) {
  clearTimeout(d.soon);
  if (!d.key || !prefs.chat.drafts || S.servers.get(d.s.id) !== d.s) return; // (nor of a server I have left)
  const now = draftNow(d), t = draftWords(d), { re, later, ef, ttl } = d;
  if (now === d.was) return;
  const o = { t: t.slice(0, LONG_MAX), re: re && { id: re.id, n: re.n, ...(re.x ? { x: re.x } : {}) }, ...(later ? { later } : {}), ...(ef ? { ef } : {}), ...(ttl ? { ttl } : {}), at: Date.now() };
  if (t.trim() || re) store.set(d.key, JSON.stringify(o)); else store.del(d.key); // (what was picked for nothing yet isn't worth keeping)
  d.was = now; d.at = keptAt(d.key); // (asked: there may be no room for it)
}
export function draftsKeep() { for (const { d } of Object.values(BOX)) draftKeep(d); }
// another tab wrote in the same chat, or sent what stood there: it is the same draft, so it shows here too, and nothing goes out twice.
// Not over what was typed here just now, which is about to be kept
function draftHeard(e) {
  const pre = userKey(""), d = e.storageArea === localStorage && e.key && e.key.startsWith(pre) && prefs.chat.drafts && DRAFTS.get(e.key.slice(pre.length));
  if (!d || d.go || draftNow(d) !== d.was) return;
  const k = !d.edit && inBox(d);
  draftLoad(d);
  if (k && BOX[k].ta.value !== d.t) { d.hist = null; boxPut(k, d.t); }
  d.was = draftNow(d);
  draftDraw(d);
}
export function wireDrafts() { addEventListener("storage", draftHeard); }
// "Keep drafts" was switched, here or on another device: off, nothing stays there, and on, what stands in the boxes is kept from now on
let keeping = true;
export function draftsSwitched() {
  if (keeping === prefs.chat.drafts) return;
  keeping = prefs.chat.drafts;
  if (!keeping) for (const key of store.keys("hive-draft-")) store.del(key);
  for (const d of DRAFTS.values()) { d.was = ""; d.at = 0; }
  if (keeping) draftsKeep(); else draftsLeft();
}

// ---- the ones that no box shows any more
// a moment later: two chats side by side may be changing places
let leftT = 0;
export function draftsLeft() { clearTimeout(leftT); leftT = setTimeout(draftsSweep); }
// a chat that is gone needs none, and with "Keep drafts" off the others are empty
function draftsSweep() {
  for (const [key, d] of DRAFTS) {
    if (inBox(d) || d.go) continue;
    const s = S.servers.get(d.s.id);
    if (s && !s.ready) continue; // (it isn't known yet what is in it)
    const gone = s && (!s.channels.has(d.chId) || (d.th && d.th.gone));
    if (gone) store.del(key);
    if (!s || gone || (d.th && !(s.thr && s.thr.byId.has(d.th.id)))) DRAFTS.delete(key); else if (prefs.chat.drafts) continue;
    takeFiles(d);
    if (voiceDrop(d)) toast("Voice message discarded");
    Object.assign(d, { t: "", re: null, edit: null, later: 0, ef: "", ttl: 0, hist: null });
  }
}
// I'm not in server s any more: what I was writing there doesn't stay on this device
export function draftsForget(s) { for (const key of [...store.keys(`hive-draft-${s.id}-`), ...store.keys(`hive-draft-t-${s.id}-`)]) store.del(key); draftsLeft(); }

// ---- it goes out
// what is in v besides raw, that went out: typed since then, before it or after it. null: that can't be told
const typedSince = (v, raw) => (v.startsWith(raw) ? v.slice(raw.length) : v.endsWith(raw) ? v.slice(0, v.length - raw.length) : null);
// what goes along with the words is what was there when Enter was pressed (had), and that can be a while ago: a picture was made ready first.
// What was taken off since is off, and what was picked, attached or answered since is for the next message, like what was typed since
export const draftHad = ({ re, later, ef, ttl, vo1, files }) => ({ re, later, ef, ttl, vo1, files: [...files] });
export const draftOut = (d, had) => ({ re: d.re && had.re, later: d.later && had.later, ef: d.ef && had.ef, ttl: d.ttl && had.ttl, vo1: d.vo1 && had.vo1, files: had.files.filter((a) => d.files.includes(a)) });
// something else goes out there: a GIF, a voice message, a poll. What was picked for the next message is for that (d: its draft, or the picks alone, as they
// were when a window for it was opened: it says what they are). live: it isn't sent later
export const picksOf = ({ later, ef, ttl }) => ({ later, ef, ttl });
export function picksInto(d, payload, live = false) {
  if (d.later && !live) payload.at ??= d.later;
  if (d.ef) payload.ef ??= d.ef;
  if (d.ttl) payload.exp ??= laterBase(payload) + d.ttl * 1000;
  return payload;
}
// had: what went along. What was picked since is for the next one
export function picksOff(d, live, had) {
  const off = Object.entries({ ef: "", ttl: 0, ...(live ? {} : { later: 0 }) }).filter(([x]) => d[x] && d[x] === had[x]);
  if (!off.length) return;
  Object.assign(d, Object.fromEntries(off));
  draftDraw(d); draftKeep(d);
}
// raw goes out, with out (or is thrown away). What this gives back is for draftGive
export function draftTake(d, raw, out) {
  const more = typedSince(draftWords(d), raw);
  for (const [what, none] of Object.entries({ re: null, later: 0, ef: "", ttl: 0 })) if (d[what] === out[what]) d[what] = none;
  d.vo1 = false; // (view-once attachments)
  d.hist = null; // (undo: what went out doesn't come back)
  takeFiles(d, out.files);
  if (more !== null) draftPut(d, more.trimStart()); // (else all of it stays)
  draftDraw(d); draftKeep(d);
  return { ...out, raw };
}
// it couldn't go, or was called off: all of it is in its message box again. false when something else is in there by now
export function draftGive(at, { raw, files, ...rest }) {
  if (S.servers.get(at.s.id) !== at.s) return false;
  const d = draftFor(at);
  if (draftWords(d).trim() || d.re || d.edit || d.voice || d.files.length || d.later || d.ef || d.ttl) return false;
  Object.assign(d, rest);
  reStill(d);
  giveFiles(d, files);
  draftPut(d, raw); draftDraw(d);
  d.hist = null; // (undo begins here)
  return true;
}

// ---- its reply
export function replyOff(d) { d.re = null; draftDraw(d); draftKeep(d); }
// what it answers is gone. why: "was deleted", said where one is about to answer it ("": I know)
function replyLost(d, why) {
  if (why && inBox(d)) toast(`The message you were answering ${why}`);
  replyOff(d);
}
// something else goes out as the answer: a GIF, a voice message. What this gives back is for when it is out. (An edit is on: that has the
// box, and the reply waits for the next message)
export function replyInto(d, payload) {
  const { re } = d;
  if (!re || d.edit || replyGone(d.s, re)) return () => {};
  payload.re = re.id; replyExp(rowsOf(d), payload);
  return () => { if (d.re === re) replyOff(d); };
}
// what they answer has disappeared → when the next one does
export function repliesGone() {
  let next = Infinity;
  for (const d of DRAFTS.values()) { if (!d.re) continue; if (replyGone(d.s, d.re)) replyLost(d, "disappeared"); else if (d.re.x) next = Math.min(next, d.re.x); }
  return next;
}

// ---- its edit
export const editWords = (d) => { const k = inBox(d); return k ? BOX[k].ta.value : d.edit.t; };
// it is over: what was written before it is in the box again
export function editOff(d, t = d.t) { d.edit = null; draftPut(d, t); draftDraw(d); }
// raw goes out. What was typed since comes behind what was written before it
export function editTake(d, raw) {
  const v = editWords(d), more = typedSince(v, raw) ?? v;
  editOff(d, d.t ? d.t + (more && !/\s$/.test(d.t) ? " " : "") + more : more.trimStart());
}
// it couldn't be saved: it is on again. false when something else is being written there by now
export function editGive(at, id, raw) {
  if (S.servers.get(at.s.id) !== at.s) return false;
  const d = draftFor(at), k = inBox(d);
  if (d.edit || draftWords(d).trim()) return false;
  d.t = ""; d.edit = { id, t: raw };
  if (k) { boxPut(k, raw); d.edit.hist = null; }
  draftDraw(d);
  return true;
}
// it ends, but not by Esc or because it was saved. why: says so, and has its words, when there were new ones
export function editLost(d, why) {
  const m = rowsOf(d).byId.get(d.edit.id), v = editWords(d);
  editOff(d);
  if (why && v.trim() && (!m || textNow(m) !== v)) goneToast(why, v.trim());
}
// messages are gone: nothing answers or edits them any more. test(d, id): is it one of them? why: "was deleted" ("": I did that, so I know)
function composeLost(test, why) {
  for (const d of DRAFTS.values()) {
    if (d.re && test(d, d.re.id)) replyLost(d, why);
    if (d.edit && test(d, d.edit.id)) editLost(d, why && `The message you were editing ${why}`);
  }
}
export const composeDeleted = (m) => composeLost((d, id) => id === m.id && rowsOf(d).byId.get(id) === m, m.going ? "" : "was deleted"); // (m.going: by me, right here)
export const composeGone = (s, test, why = "") => composeLost((d, id) => d.s === s && test(id), why);

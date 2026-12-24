import { clean, LONG_MAX } from "../shared/basics.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { boxFor } from "../chat/incoming.js";
import { clearFiles, giveFiles, takeFiles } from "./attachments.js";
import { prefs } from "../settings/prefs.js";
import { expTrack, replyExp, replyGone } from "../features/disappearing.js";
import { BOX, boxPut, draftDraw, goneToast, inBox } from "./boxes.js";

// ---------- drafts: the message that is being written in a chat ----------
// Each chat (a channel, a DM, a thread) has one: its words, the reply or the edit that is on, its files, and what was picked for it (when
// it goes out, an effect, a timer). It belongs to the chat, not to the message box it is written in (boxes.js): when that box goes to
// another chat it waits here, and all of it is there again when one comes back. So nothing meant for one chat goes along in another.
// The words and the reply are kept in localStorage too ("hive-draft-<server>-<channel>", "hive-draft-t-<server>-<thread>": {t, re, at})
// until they are sent; the rest only here, until a reload. "Keep drafts" off (chat box settings): a draft ends when its box moves on.
//   key              the one in localStorage; "" for a box without a chat      s, chId, th   its chat (th: the thread, or null)
//   t                the words of the next message. While they are in a box, that box has them: ask draftWords
//   re               what it answers: {id, n: who wrote that, x: when that disappears}, or null
//   edit             the edit that is on: {id, t: its words while they are in no box}, or null. What was written before it waits in t
//   files, vo1       what is attached; to be seen once?                        ready, n      (attachments.js)
//   later, ef, ttl   when it goes out (0: at once), its effect, after how many seconds it disappears
//   go               what is on its way out of the box right now, or null (submit.js)
//   was, at, soon    what localStorage has of it, since when, and the timer until it is written there again
const DRAFTS = new Map(); // key → its draft
export function blank() {
  return { key: "", s: null, chId: null, th: null, t: "", re: null, edit: null, files: [], vo1: false, ready: null, n: 0, later: 0, ef: "", ttl: 0, go: null, was: "", at: 0, soon: 0 };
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
const draftNow = (d) => JSON.stringify([draftWords(d), d.re && { id: d.re.id, n: d.re.n, ...(d.re.x ? { x: d.re.x } : {}) }]);
// what is there counts when it is newer than what this tab knows: another one may have written in this chat meanwhile, or sent it
function draftLoad(d) {
  if (prefs.chat.drafts && keptAt(d.key) !== d.at) {
    const o = store.json(d.key, null) || {}, r = o.re;
    d.at = keptAt(d.key);
    d.t = typeof o.t === "string" ? o.t.slice(0, LONG_MAX) : "";
    d.re = r && typeof r.id === "string" && /^\d{1,18}$/.test(r.id) ? { id: r.id, n: clean(r.n, 30) || "someone", x: Number(r.x) || 0 } : null;
  }
  const m = d.re && rowsOf(d).byId.get(d.re.id);
  if (d.re && (replyGone(d.s, d.re) || (m && m.deleted))) d.re = null;
  if (d.re && d.re.x) expTrack(d.re.x);
  d.was = draftNow(d);
}
// written there, when it changed: a box that nobody wrote in has nothing to say about what another tab kept or sent
export function draftKeep(d) {
  clearTimeout(d.soon);
  if (!d.key) return;
  const now = prefs.chat.drafts ? draftNow(d) : "";
  if (now && now === d.was) return;
  const [t, re] = now ? JSON.parse(now) : ["", null];
  if (t.trim() || re) store.set(d.key, JSON.stringify({ t: t.slice(0, LONG_MAX), re, at: Date.now() })); else store.del(d.key);
  d.was = now; d.at = keptAt(d.key); // (asked: there may be no room for it)
}
export function draftsKeep() { for (const { d } of Object.values(BOX)) draftKeep(d); }

// ---- the ones that no box shows any more
// a moment later: two chats side by side may be changing places
let leftT = 0;
export function draftsLeft() { clearTimeout(leftT); leftT = setTimeout(draftsSweep); }
// a chat that is gone needs none, and with "Keep drafts" off no other one either
function draftsSweep() {
  for (const [key, d] of DRAFTS) {
    if (inBox(d) || d.go) continue;
    const s = S.servers.get(d.s.id);
    if (s && !s.ready) continue; // (it isn't known yet what is in it)
    const gone = !s || !s.channels.has(d.chId) || (d.th && (d.th.gone || !(s.thr && s.thr.byId.has(d.th.id))));
    if (gone || !prefs.chat.drafts) clearFiles(d);
    else if (d.t.trim() || d.re || draftHas(d)) continue;
    DRAFTS.delete(key);
  }
}
const draftHas = (d) => !!(d.edit || d.files.length || d.ready || d.later || d.ef || d.ttl); // what localStorage doesn't keep

// ---- it goes out
// what is in v besides raw, that went out: typed since then, before it or after it. null: that can't be told
const typedSince = (v, raw) => (v.startsWith(raw) ? v.slice(raw.length) : v.endsWith(raw) ? v.slice(0, v.length - raw.length) : null);
// what goes along with the words is what was there when Enter was pressed (had), and that can be a while ago: a picture was made ready first.
// What was taken off since is off, and what was picked, attached or answered since is for the next message, like what was typed since
export const draftHad = ({ re, later, ef, ttl, files }) => ({ re, later, ef, ttl, files: [...files] });
export const draftOut = (d, had) => ({ re: d.re && had.re, later: d.later && had.later, ef: d.ef && had.ef, ttl: d.ttl && had.ttl, files: had.files.filter((a) => d.files.includes(a)) });
// raw goes out, with out. What this gives back is for draftGive
export function draftTake(d, raw, out) {
  const more = typedSince(draftWords(d), raw);
  for (const [what, none] of Object.entries({ re: null, later: 0, ef: "", ttl: 0 })) if (d[what] === out[what]) d[what] = none;
  takeFiles(d, out.files);
  if (more !== null) draftPut(d, more.trimStart()); // (else all of it stays)
  draftDraw(d); draftKeep(d);
  return { ...out, raw };
}
// it couldn't go: all of it is in its chat again. false when something else is being written there by now
export function draftGive(at, { raw, files, ...rest }) {
  const d = draftFor(at);
  if (draftWords(d).trim() || d.re || d.files.length || d.ready || d.later || d.ef || d.ttl) return false;
  Object.assign(d, rest);
  giveFiles(d, files);
  draftPut(d, raw); draftDraw(d);
  return true;
}
// all of it away
export function draftEmpty(d) {
  clearFiles(d);
  Object.assign(d, { re: null, later: 0, ef: "", ttl: 0 });
  draftPut(d, ""); draftDraw(d);
}

// ---- its reply
export function replyOff(d) { d.re = null; draftDraw(d); draftKeep(d); }
// what it answers is gone. That isn't me who changed something, so what another tab wrote here meanwhile stays
function replyLost(d) {
  if (!d.was || keptAt(d.key) === d.at) return replyOff(d);
  d.re = null; draftDraw(d);
  d.was = JSON.stringify([JSON.parse(d.was)[0], null]);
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
  for (const d of DRAFTS.values()) { if (!d.re) continue; if (replyGone(d.s, d.re)) replyLost(d); else if (d.re.x) next = Math.min(next, d.re.x); }
  return next;
}

// ---- its edit
export const editWords = (d) => { const k = inBox(d); return k ? BOX[k].ta.value : d.edit.t; };
// it is over: what was written before it is in the box again
export function editOff(d, t = d.t) { d.edit = null; draftPut(d, t); draftDraw(d); }
// raw was saved. What was typed since comes behind what was written before it
export function editSaved(d, raw) {
  const v = editWords(d), more = typedSince(v, raw) ?? v;
  editOff(d, d.t ? d.t + (more && !/\s$/.test(d.t) ? " " : "") + more : more.trimStart());
}
// it ends, but not by Esc or because it was saved. why: says so, and has its words, when there were new ones
export function editLost(d, why) {
  const m = rowsOf(d).byId.get(d.edit.id), v = editWords(d);
  editOff(d);
  if (why && v.trim() && (!m || m.t !== v)) goneToast(why, v.trim());
}
// message m was deleted: nothing answers or edits it any more. (m.going: by me, right here, so I know)
export function composeDeleted(m) {
  const is = (d, x) => !!x && x.id === m.id && rowsOf(d).byId.get(m.id) === m;
  for (const d of DRAFTS.values()) {
    if (is(d, d.re)) replyLost(d);
    if (is(d, d.edit)) editLost(d, m.going ? "" : "The message you were editing was deleted");
  }
}
// messages of server s are gone (test(id)): the same
export function composeGone(s, test, why = "") {
  for (const d of DRAFTS.values()) {
    if (d.s !== s) continue;
    if (d.re && test(d.re.id)) replyLost(d);
    if (d.edit && test(d.edit.id)) editLost(d, why);
  }
}

import { LONG_MAX, MAX_LEN } from "../core/constants.js";
import { clean } from "../core/helpers.js";
import { UID_RE, verifyRow } from "../core/identity.js";
import { authAt, iCan, P, permsIn, rolesOf } from "./governance.js";
import { botWhy } from "../bots/settings.js";
import { rosterOf, srvName } from "../people/profiles.js";
import { nickOf } from "../people/nicknames.js";
import { anyFiles } from "../features/view-once-files.js";

// --- channel and thread rows: one gate before anything is applied.
// null: drop it. Else {ok: signed and valid, sec: the server had an owner at that row, ev: may ping
// everyone, mm: may manage messages, lm: may send long messages (textLimit)}. Unsigned messages after an
// owner exists still show (marked).
export async function gateEvent(s, row, p, chId = null) {
  const ver = await verifyRow(s, row, p);
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const a = authAt(s, Number(row.id)), kind = p.k || "msg";
  // a vote in an anonymous poll (an: 1) is signed by a one-off key that is nobody's identity (anonVoteKey): there
  // is no one to check roles, bans, timeouts or bot settings against, so it only has to be signed (polls)
  if (kind === "vote" && p.an === 1) return ver.ok ? { ok: true, sec: !!a.secured, anon: true, ev: false, mm: false, lm: false } : null;
  const dmLong = !!s.dm && ver.ok; // DMs and group DMs: long messages for everyone in them (signed)
  if (s.dm && !ver.ok) return null; // DMs and groups: an unsigned row never counts (it could claim to be anyone)
  if (!a.secured) return { ok: ver.ok, sec: false, ev: true, mm: false, lm: dmLong };
  // the server has an owner: an unsigned row can't be checked against bans, roles, timeouts or slowmode
  // and could claim any member's id and name, so it doesn't count (shown as "unverified" until 8 Nov 2026)
  if (!ver.ok) return null;
  if (a.bans && a.bans.has(ver.uid)) return null; // banned: nothing they send after the ban counts
  { // kicked and not back (no new roster entry since): nothing they send after the kick counts, even when the key
    // change that should have locked them out didn't happen (it failed, or nobody online could make it)
    const r = s.g && s.g.roster.get(ver.uid);
    if (r && r.left && r.kicked && Number(row.id) > Number(r.kicked.id)) return null;
  }
  const perms = permsIn(a, ver.uid, chId, Date.parse(row.created_at) || Date.now());
  if (chId && !(perms & P.VIEW_CHANNEL)) return null; // can't see the channel: nothing they send there counts
  const need = kind === "msg" ? P.SEND | (anyFiles(p) ? P.ATTACH : 0) // (view-once attachments: vf counts too)
    : kind === "react" || kind === "vote" ? P.REACT : kind === "pin" ? P.MANAGE_MESSAGES : kind === "thread" || kind === "check" ? P.SEND : 0; // check: checklists
  if ((perms & need) !== need) return null;
  // a bot's settings (bot settings): what they don't allow is ignored; a message is kept but folded (gate.bot = why)
  const bot = botWhy(a, ver.uid, kind, chId, { thread: !!chId && s.rooms.get(row.room) !== chId, files: kind === "msg" && anyFiles(p) });
  if (bot && kind !== "msg") return null;
  return { ok: true, sec: true, ev: !!(perms & P.MENTION_EVERYONE) && !botWhy(a, ver.uid, "everyone"), mm: !!(perms & P.MANAGE_MESSAGES), lm: dmLong || !!(perms & P.LONG_MESSAGES), bot };
}
// how much text a message (or edit) may carry: LONG_MAX when its signed sender had Send long messages at
// that row (owned servers), or in a DM; else MAX_LEN. Longer text is cut, not dropped.
export const textLimit = (gate) => (gate && gate.lm ? LONG_MAX : MAX_LEN);
// the same limit for me, now, in a channel (the composers, see lenCount)
export const myMaxLen = (s, chId) => (s && s.dm ? LONG_MAX : s && s.g && s.g.secured && iCan(s, P.LONG_MESSAGES, chId) ? LONG_MAX : MAX_LEN);
export const tooLongText = (s, limit) => limit > MAX_LEN ? `Messages can be ${LONG_MAX.toLocaleString("en")} characters`
  : `Messages can be ${MAX_LEN.toLocaleString("en")} characters` + (s && s.g && s.g.secured ? "; you can ask an admin for Send long messages" : "");
export function govMsg(s, msg, gate) {
  msg.v = gate.ok; msg.ev = gate.ev; msg.sec = gate.sec;
  // an open (plain) channel of an owned server: anyone with the public key can post a signed row there under a new
  // key and any name. Someone who was never in the roster gets "not a member" next to the name.
  msg.out = !!(msg.pt && gate.ok && gate.sec && !rosterOf(s, msg.s));
  // a signed sender's name is the one the server knows (nickname, roster), never the one the row claims: notifications,
  // reply bars, the inbox, search, pins, saved messages and exports all read msg.n ("Alice (owner)" stays Mallory).
  // srvName, not dispName: msg.n can leave this device (forwards, plugins), and my private nicknames never do
  if (gate.ok && UID_RE.test(msg.s) && (rosterOf(s, msg.s) || nickOf(s, msg.s))) msg.n = clean(srvName(s, msg.s, msg.n), 40) || msg.n;
  if (!gate.ok) { msg.ls = msg.s; if (msg.s === s.lme && !gate.sec) msg.s = s.me; } // my own pre-signing messages
}
export function govFx(f, gate, p) {
  f.v = gate.ok; f.sec = gate.sec; f.mm = gate.mm;
  f.lme = gate.ok && typeof p.lme === "string" ? p.lme : null;
}
// edit (and delete) of msg by f's sender: a signed message only by its signer; an unsigned one by the
// same sender id while nobody owns the server, never after (moderators can still delete it)
export function mayEdit(msg, f) {
  if (msg.v) return !!f.v && f.s === msg.s;
  if (f.sec) return false;
  // msg.ls = the message's original sender id: govMsg swaps my own old messages over to my new uid,
  // so edits/deletes I made before signing (f.s = that old id) must still match it
  return f.s === msg.s || (!!msg.ls && f.s === msg.ls) || (!!f.lme && f.lme === (msg.ls || msg.s));
}
export const mayDelete = (msg, f) => mayEdit(msg, f) || (!!f.sec && !!f.v && !!f.mm);
// role mentions: "@Role" pings its members when the role is mentionable or the sender may ping everyone
export function mentionsMyRole(s, t, ev) {
  if (!s || !s.g || !s.g.secured) return false;
  for (const rid of rolesOf(s.g, s.me)) {
    const r = s.g.roles.get(rid);
    if (!r || !(r.mentionable || ev)) continue;
    if (new RegExp("(^|[^\\w@])@" + r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", "iu").test(t)) return true;
  }
  return false;
}

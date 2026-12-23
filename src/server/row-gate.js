import { clean, LONG_MAX, MAX_LEN, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { rowGate } from "../shared/rows.js";
import { verifyRow } from "../core/identity.js";
import { authAt, iCan, rolesOf } from "./governance.js";
import { rosterOf, srvName } from "../people/profiles.js";
import { nickOf } from "../people/nicknames.js";

// --- channel and thread rows: one gate before anything is applied (rowGate, src/shared/rows.js: what it checks and answers).
// Unsigned messages after an owner exists don't count
export async function gateEvent(s, row, p, chId = null) {
  const id = Number(row.id), at = Date.parse(row.created_at) || Date.now();
  return rowGate(await verifyRow(s, row, p), authAt(s, id, at), s.g, p, chId, id, at, { dm: !!s.dm, thread: !!chId && s.rooms.get(row.room) !== chId });
}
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

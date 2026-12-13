import { clean } from "../core/helpers.js";
import { ID, noteClock, UID_RE, verifyRow } from "../core/identity.js";
import { applyMeta, enqueue } from "./lifecycle.js";
import { applyGov, checkChan, checkNick, checkRoles, rpSafe, rpWhy, rsWhy } from "./gov-apply.js";
import {
  describeMeta, joiningNow, rekeySync, rekeyTarget, rekeyWhy, rosterSync, selfRemoved, serverGone,
} from "./rekey.js";
import { KEY_KINDS, PROT_KINDS, protLayerWhy, protWhy } from "../protected/keys.js";
import { absorbKeys } from "../protected/wraps.js";
import { protAfterLoad } from "../protected/invite-dialog.js";
import { chanKeyWhy, chanSeeChanged } from "../channels/keys.js";
import { warnWhy } from "./warnings.js";
import { aiShut, botMarkWhy, helperOnly, isBotIn } from "./ai-modes.js";
import { BOT_MGMT, botCfgWhy, botGovWhy, propDoneWhy, propWhy } from "../bots/settings.js";
import { handleRowInner } from "../chat/incoming.js";
import { ttlOk, ttlOnly } from "../features/disappearing.js";
import { dmChannel } from "../dm/direct.js";
import { clearWhy } from "../channels/clear.js";
import { encWhy } from "../channels/encrypt.js";
import { cemoWhy } from "./emoji.js";
import { splWhy } from "../plugins/server-plugins.js";

// ---------- server governance: owner, roles, permissions, audit log ----------
// The server's state is a deterministic replay of its WHOLE settings log in row-id order. Each event
// is checked against the state just before it (never re-checked later); events that fail are counted
// and skipped. A row that arrives with a lower id than the last applied one rebuilds from scratch.
//
// Ownership:
//   v2 server: {k:"genesis", name} signed, the very first row. Its signer owns it, and unsigned
//     settings events are ignored from the start.
//   legacy server (no genesis): old rules (anyone can change anything) until a signed {k:"claim"}
//     (the earliest one wins). After that, unsigned events are ignored.
//   {k:"owner", uid}        transfer, signed by the owner
//   {k:"delete-server"}     signed by the owner: honest clients drop the server
// Roles ("everyone" is the implicit @everyone role, position 0):
//   {k:"role", rid, name, color:"#rrggbb"|null, perms, hoist, mentionable}  create or update
//   {k:"role-delete", rid}   {k:"role-order", ids:[rid, top first]}
//   {k:"member-roles", uid, roles:[rid]}  the member's full role list
// Roster, self-signed: {k:"member", name} (join), {k:"profile", name}, {k:"leave"} (+ profile fields, see profiles)
// Moderation (honest clients; the invite link still works): {k:"kick", uid, reason}, {k:"ban", uid, reason},
//   {k:"unban", uid}, {k:"timeout", uid, until: ms (in the past = lifted), reason}. Need KICK / BAN / TIMEOUT
//   and the target below the actor's top role (never the owner). Banned: everything they send after the
//   ban row is dropped and their joins are refused. Timed out (until > the row's time): no permissions.
//   Warnings (see "warnings"): {k:"warn", uid, wid, reason}, {k:"unwarn", uid, wid ("*": all of them)}. Need any
//   of KICK / BAN / TIMEOUT (a moderator) and the same target rules; kept in g.warns (uid -> [{wid, by, at, id, reason}]).
// Nicknames: {k:"nick", uid, nick} (nick empty or null: reset). Rules in checkNick / nickWhy: your own with Change
//   nickname; someone else's with Manage nicknames when they're below you, at your top role only with a role's
//   nickSame, above you only with nickHigher; the owner's only by the owner. Roles carry nickSame / nickHigher
//   ({k:"role", ..., pn: 1, nickSame, nickHigher}; see normRole).
// Welcome screen (Manage server): {k:"welcome", on, rules (2000 chars), roles: [self-assignable rid]}; a role
//   only qualifies when it's below the actor and carries nothing beyond Send/React/Attach/Create invite.
//   {k:"self-roles", roles} (signed by the member): their self-assignable roles become exactly these.
//   Members who joined after it was turned on must accept the rules before their composer unlocks
//   (honest clients, accepted per browser).
// Channels (Manage channels): {k:"channel-settings", id, slow: seconds (SLOW_STEPS), ann: bool} (fields left out
//   stay), and {k:"channel", ..., ann: true} at creation. Kept in g.chans (id -> {slow, ann, ow}), so the
//   permission history (authAt) has them too.
// Channel permission overrides (Manage channels): {k:"channel-perms", id, t: "r" (role, "everyone" too) | "m"
//   (member), tid, a: allowed bits, d: denied bits} (both 0 removes it). Only OW_BITS; nobody but the owner
//   sets bits they don't have themselves, or touches roles/members at or above their own top role.
//   Applied in permsIn (chanPerms) in Discord's order: @everyone's override, then all of the member's
//   role overrides together (deny, then allow), then the member's own override.
// New key for the same person (signed in to their Hive account on a device that had its own key):
//   {k:"rekey", newPk, nsig}  signed by the OLD key; nsig = the NEW key's ECDSA signature over
//   "hive-rekey|" + server id + "|" + old uid + "|" + newPk (the new key agrees). Moves the old uid's
//   roster entry, roles, ownership and ban to the new uid and retires the old uid (no permissions
//   from then on, no second rekey). Ignored when the new uid already exists in the server (roster,
//   roles, owner, ban, or any earlier rekey), so nobody can push roles onto someone else or merge
//   two identities' roles.
// Server profile: {k:"server-profile", desc, icon, banner} (Manage server; fields left out stay as they were,
//   older clients only send desc). icon/banner: image refs encrypted with the server key, see profiles.
// Messages in channels and threads are checked against the state as of their row id (authAt).
export const P = {
  ADMIN: 1 << 0, MANAGE_SERVER: 1 << 1, MANAGE_ROLES: 1 << 2, MANAGE_CHANNELS: 1 << 3, KICK: 1 << 4, BAN: 1 << 5,
  MANAGE_MESSAGES: 1 << 6, MENTION_EVERYONE: 1 << 7, CREATE_INVITE: 1 << 8, VIEW_AUDIT_LOG: 1 << 9,
  MANAGE_NICKNAMES: 1 << 10, MANAGE_THREADS: 1 << 11, SEND: 1 << 12, REACT: 1 << 13, ATTACH: 1 << 14, TIMEOUT: 1 << 15,
  VIEW_CHANNEL: 1 << 16, // see channels (private channels: see "channel features"); on for @everyone by default
  LONG_MESSAGES: 1 << 17, // messages up to LONG_MAX instead of MAX_LEN (see long messages)
  MANAGE_EMOJI: 1 << 18, // the server's custom emoji (see custom server emoji)
  MANAGE_PLUGINS: 1 << 19, // turn the server's plugins on and off, and what they may do (see plugins, "server plugins")
  CHANGE_NICKNAME: 1 << 20, // set and reset your own nickname; on for @everyone by default (see nicknames, checkNick)
};
export const P_ALL = (1 << 21) - 1;
export const P_DEFAULT = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME;
export const PERM_INFO = [ // [bit, name, what it allows]; the settings dialog lists them in this order
  ["ADMIN", "Administrator", "Every permission below. Only the owner can transfer or delete the server."],
  ["MANAGE_SERVER", "Manage server", "Rename the server, change its description and settings."],
  ["MANAGE_ROLES", "Manage roles", "Create, edit, order and hand out roles below their own top role."],
  ["MANAGE_CHANNELS", "Manage channels", "Create, rename, move and delete channels and categories."],
  ["MANAGE_EMOJI", "Manage emoji", "Upload, rename and delete the server's custom emoji."],
  ["MANAGE_PLUGINS", "Manage plugins", "Turn plugins on and off for everyone in the server, and choose what they may do. Each member can still turn one off for themselves."],
  ["MANAGE_MESSAGES", "Manage messages", "Delete other people's messages, pin messages."],
  ["MANAGE_THREADS", "Manage threads", "Rename, close and reopen anyone's threads, post in closed ones."],
  ["MENTION_EVERYONE", "Mention @everyone", "@everyone, @here and every role actually ping people."],
  ["VIEW_AUDIT_LOG", "View audit log", "See who changed what."],
  ["CREATE_INVITE", "Create invite", "Copy the invite link."],
  ["VIEW_CHANNEL", "View channels", "See channels and read them, unless a channel's own permissions say otherwise. Off for @everyone: every channel is opt-in."],
  ["SEND", "Send messages", "Post in channels and start threads."],
  ["REACT", "Add reactions", "React to messages."],
  ["ATTACH", "Attach files", "Send images and files."],
  ["LONG_MESSAGES", "Send long messages", "Messages up to 10,000 characters instead of 2,000. Older versions of Hive can't read the longest ones."],
  ["KICK", "Kick members", "Remove members below their own top role (they can come back with the invite link)."],
  ["BAN", "Ban members", "Ban and unban members below their own top role: what they send afterwards is hidden, and they can't rejoin."],
  ["TIMEOUT", "Timeout members", "Stop members below their own top role from chatting, reacting and starting threads for a while."],
  ["CHANGE_NICKNAME", "Change nickname", "Set and reset their own nickname in this server. On for @everyone unless you turn it off."],
  ["MANAGE_NICKNAMES", "Manage nicknames", "Change and reset other members' nicknames below their own top role (the two options below can widen that). Only the owner changes the owner's nickname."],
];
// which permission each settings event needs (unknown kinds: MANAGE_SERVER)
const META_NEED = {
  server: P.MANAGE_SERVER, "rename-server": P.MANAGE_SERVER, "server-profile": P.MANAGE_SERVER, "server-setting": P.MANAGE_SERVER,
  channel: P.MANAGE_CHANNELS, "rename-channel": P.MANAGE_CHANNELS, topic: P.MANAGE_CHANNELS, "delete-channel": P.MANAGE_CHANNELS,
  order: P.MANAGE_CHANNELS, category: P.MANAGE_CHANNELS, "rename-category": P.MANAGE_CHANNELS, "delete-category": P.MANAGE_CHANNELS,
  "category-order": P.MANAGE_CHANNELS, "channel-category": P.MANAGE_CHANNELS, "channel-mode": P.MANAGE_CHANNELS,
};
const SELF_KINDS = new Set(["member", "profile", "leave"]);
const MOD_KINDS = new Set(["kick", "ban", "unban", "timeout", "warn", "unwarn", "welcome", "self-roles"]); // (warn, unwarn: warnings)
const CHAN_KINDS = new Set(["channel-settings", "channel-perms"]);
const LOCKED_KINDS = new Set(["owner", "delete-server", "role", "role-delete", "role-order", "member-roles", ...MOD_KINDS, ...CHAN_KINDS,
  "protect", "keys", "invite", "invite-revoke", "join-deny", "chan-keys", "bot-mark", "channel-encrypt", "bot-config", "role-pick", "role-self", "bot-proposal", "bot-proposal-done"]); // need an owner first (bot approvals: bot-proposal(-done); role picker: role-pick, role-self; (protected servers: PROT_KINDS, chan-keys; AI modes: bot-mark; encrypting an open channel: channel-encrypt; bot settings: bot-config)
const GOV_KINDS = new Set(["genesis", "claim", "server-profile", "nick", "rekey", "channel-clear", "emoji", "emoji-delete", "server-plugin", ...SELF_KINDS, ...LOCKED_KINDS]); // applyGov; the rest applyMeta
const AUTH_KINDS = new Set(["genesis", "claim", "owner", "role", "role-delete", "role-order", "member-roles", "rekey", "ban", "unban", "timeout", "self-roles", "role-self", "channel", ...CHAN_KINDS, "protect", "bot-mark", "channel-encrypt", "bot-config"]); // change who may do what (role-self: role picker; protect, bot-mark: AI modes; channel-encrypt: a channel's mode; bot-config: what a bot may do)
const CLAIM_CHECKED = Date.parse("2026-12-14T00:00:00Z"); // claims from then on must respect CLAIM_WAIT (authorize); set just after this rule went live, so no claim every app accepted before goes back
export const CLAIM_WAIT = 14 * 86400e3; // others than the creator may claim a legacy server after this long
export const RID_RE = /^[A-Za-z0-9_-]{6,24}$/;
const LEGACY_AUTH = { secured: false };

function govDefaults() {
  return {
    seen: 0, v2: false, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { id: "everyone", name: "@everyone", color: null, perms: P_DEFAULT, hoist: false, mentionable: false }]]),
    roleOrder: [], memberRoles: new Map(), bans: new Map(), roster: new Map(), profile: { desc: "" }, welcome: { on: false, rules: "", roles: [], since: 0 }, pick: [], pickSince: 0, nicks: new Map(), timeouts: new Map(), warns: new Map(), chans: new Map(),
    audit: [], ignored: 0, ignoredList: [], creatorBy: null, createdAt: null,
    moved: new Map(), // old uid -> new uid, from rekeys
    // protected servers: prot {pid, at: row id of the protect event}, the key version in force and
    // since which row (epochs), the highest version wrapped to each uid (access) and with the manage
    // token (maccess), invites, who each invite let in (admits), answered join requests (reqDone)
    // oFrom: uid -> who last wrapped the owner token to them
    prot: null, epoch: 0, dbE: null, epochs: [], access: new Map(), maccess: new Map(), oFrom: new Map(), invites: new Map(), admits: new Map(), reqDone: new Set(), approval: "auto",
    ckeys: new Map(), // private channels' own keys (protected servers): channel id -> {vers: [{v, at, kid, prev}], access: uid -> v}
    ttlLog: [], // disappearing-messages timer changes {ch, id, at, by, n, ttl, was}: the lines in the channel's log
    clears: new Map(), clearLog: [], // cleared channels: channel id -> cut (a row id); their lines {ch, id, at, by, n, clr} (clearing a channel)
    encLog: [], // open channels that were encrypted: their lines {ch, id, at, by, n, enc: the AI mode} (encrypting an open channel)
    botSelf: new Set(), botMark: new Map(), // AI members: uids whose roster entry ever said bot: true; uid -> who marked them (AI modes)
    plugins: new Map(), // server plugins: id -> {id, on, perms, by, at, since} (plugins, "server plugins")
    botCfg: new Map(), // bot settings: bot uid -> {on, abl, cmd, ch, rate, word, direct, by, at, id} (bot settings)
    props: new Map(), // bots' proposals: row id -> {id, by, at, acts, why, done} (bot approvals)
  };
}
// addServer's hook, right after the server object exists
export function govInit(s) {
  if (!ID.uid) throw new Error("identity not loaded");
  s.lme = s.me;  // the old random per-server sender id: meta "by", legacy messages, the claim banner
  s.me = ID.uid; // what I sign as, and what my messages, presence and typing carry
  s.g = govDefaults();
  s.metaLog = []; s.metaApplied = 0; s.metaHeld = []; s.authHist = [];
  s.verCache = new Map(); s.nonces = new Map();
  s.joining = joiningNow.has(s.secret); // came in through an invite link just now
  const rf = s.roomFor, rooms = new Map(); // rebuilds re-derive every channel's room: remember them
  s.roomFor = (id) => { if (!rooms.has(id)) rooms.set(id, rf(id)); return rooms.get(id); };
}
// addServer's hook, once the whole settings log is in
export async function govAfterLoad(s) {
  const send = s.conn.send.bind(s.conn);
  s.conn.send = async (...a) => { const t0 = Date.now(); const row = await send(...a); noteClock(row, t0); return row; };
  for (const r of s.metaHeld.splice(0)) await enqueue(s, () => handleRow(s, r, true));
  if (s.g.deleted) return serverGone(s);
  if (selfRemoved(s)) return;
  rekeySync(s).finally(() => rosterSync(s)); // my old key's rekey first: a roster entry for my new uid would block it
  protAfterLoad(s); // protected servers: deleted in the database? lobbies, knocks, keys for others
  chanSeeChanged(s); // private channels: what I can see, their keys (channel features)
}
// every row goes through here: s.evalAt is the row being handled, so permission checks made while
// handling it (threads, messages) use the server's state as of that row
export async function handleRow(s, row, live) {
  const prev = s.evalAt, prevTs = s.evalTs;
  s.evalAt = Number(row.id); s.evalTs = Date.parse(row.created_at) || Date.now();
  try { return await handleRowInner(s, row, live); } finally { s.evalAt = prev; s.evalTs = prevTs; }
}

// --- permissions
// ch: a channel id (its overrides apply), at: the time to judge timeouts by (ms; default: the
// settings event being applied, else now)
export function permsIn(a, uid, ch = null, at = a.now ?? Date.now()) {
  if (!a.secured) return P_ALL; // legacy server nobody owns: old rules
  if (!uid) return 0;
  if (a.moved && a.moved.has(uid)) return 0; // a key replaced by a rekey
  if (ch && aiShut(a, uid, ch)) return 0; // an AI member in a user-only channel: nothing there, owner and Administrators included (AI modes)
  if (uid === a.owner) return P_ALL;
  if (a.bans && a.bans.has(uid)) return 0;
  let p = a.roles.get("everyone").perms;
  for (const rid of a.memberRoles.get(uid) || []) { const r = a.roles.get(rid); if (r) p |= r.perms; }
  if (p & P.ADMIN) return P_ALL;
  if (ch) p = chanPerms(a, uid, ch, p);
  const to = a.timeouts && a.timeouts.get(uid);
  if (to && at < to.until) return p & P.VIEW_CHANNEL; // timed out: read only
  return p;
}
// a channel's type and overrides on top of the server-wide permissions (see channel-perms)
function chanPerms(a, uid, ch, p) {
  const c = a.chans && a.chans.get(ch);
  if (!c) return p;
  if (c.ann && !(p & (P.MANAGE_SERVER | P.MANAGE_CHANNELS))) p &= ~P.SEND; // announcement: only managers post (unless an override allows)
  const ev = c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  let A = 0, D = 0;
  for (const rid of a.memberRoles.get(uid) || []) { const o = c.ow.r.get(rid); if (o) { A |= o[0]; D |= o[1]; } }
  p = (p & ~D) | A;
  const mo = c.ow.m.get(uid);
  if (mo) p = (p & ~mo[1]) | mo[0];
  if (c.minRole && topPos(a, uid) < (a.roles.has(c.minRole) ? rolePos(a, c.minRole) : Infinity)) p &= ~P.VIEW_CHANNEL; // minimum role (deleted role: nobody)
  return p & P.VIEW_CHANNEL ? p : 0; // can't see it: nothing else in it either
}
export function authAt(s, rowId) {
  const h = s.authHist;
  if (!s.g) return LEGACY_AUTH;
  if (rowId == null || !h.length || rowId > h[h.length - 1].id) return s.g;
  let lo = 0, hi = h.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid].id < rowId) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best < 0 ? LEGACY_AUTH : h[best];
}
// may uid do perm? While a row is being handled: as of that row; otherwise now
export function can(s, uid, perm, ch = null) { return !s || !s.g ? true : (permsIn(authAt(s, s.evalAt), uid, ch, s.evalTs ?? Date.now()) & perm) === perm; }
export const iCan = (s, perm, ch = null) => !!s && !!s.g && (permsIn(s.g, s.me, ch, Date.now()) & perm) === perm; // me, now (for the UI)
export const securedAt = (s) => !!s.g && authAt(s, s.evalAt).secured;
export const isOwner = (s, uid = s.me) => !!s.g && s.g.secured && s.g.owner === uid;
export function rolePos(a, rid) {
  if (rid === "everyone") return 0;
  const i = a.roleOrder.indexOf(rid);
  return i < 0 ? -1 : a.roleOrder.length - i;
}
export function topPos(a, uid) {
  if (uid === a.owner) return Infinity;
  let best = 0;
  for (const rid of a.memberRoles.get(uid) || []) best = Math.max(best, rolePos(a, rid));
  return best;
}
export const rolesOf = (a, uid) => { const mine = new Set(a.memberRoles.get(uid) || []); return a.roleOrder.filter((rid) => mine.has(rid)); }; // top first
export function roleColor(a, uid) {
  if (!a.secured) return null;
  for (const rid of rolesOf(a, uid)) { const r = a.roles.get(rid); if (r && r.color) return r.color; }
  return null;
}
export function hoistOf(a, uid) { for (const rid of rolesOf(a, uid)) { const r = a.roles.get(rid); if (r && r.hoist) return rid; } return null; }

// (the "who may" stubs of other features call can(): canManageChannel, canManageServer, canStartThread,
// canRenameThread, canCloseThread, canPostInThread)

// --- the settings log
// ep: the layer it was sealed in ("x", or a key version), srv: the row's server column
export async function metaArrived(s, row, m, ep = 0) {
  if (!m || typeof m !== "object" || typeof m.k !== "string") return;
  const e = { id: Number(row.id), at: row.created_at, m, ver: await verifyRow(s, row, m), ep, srv: row.server || null };
  if (m.k === "rekey") e.rk = await rekeyTarget(s, m, e.ver); // async check once, the replay stays sync
  if (e.id > s.metaApplied && !s.metaDefer) { // (a bad event is skipped here too, like in rebuildMeta)
    s.metaLog.push(e);
    try { await applyEntry(s, e); } catch (err) { delete s.g.now; console.warn("Hive: settings event", e.id, "skipped:", err && err.message); }
    return;
  }
  let i = s.metaLog.length;
  while (i > 0 && s.metaLog[i - 1].id > e.id) i--;
  s.metaLog.splice(i, 0, e);
  if (s.metaDefer) { s.metaDirty = true; return; } // unlockRows rebuilds once at the end
  await rebuildMeta(s);
}
export async function rebuildMeta(s) {
  Object.assign(s, { channels: new Map(), chOrder: [], created: [], orderPref: null, rooms: new Map(), cats: new Map(), catOrder: [], catCreated: [], catPref: null, chCat: new Map() });
  delete s.receipts;
  s.vo = null; s.voLog = []; // view-once mode, replayed with the rest
  s.eh = false; s.ehLog = []; // edit history, too
  s.g = govDefaults(); s.authHist = []; s.metaApplied = 0;
  if (s.dm) s.g.dm = true; // AI modes: not in DMs and groups
  if (s.dm) await dmChannel(s);
  // one bad event must never stop the replay: everything after it (bans, role changes, keys) would be lost here
  for (const e of s.metaLog) {
    try { await applyEntry(s, e); }
    catch (err) { delete s.g.now; console.warn("Hive: settings event", e.id, "skipped:", err && err.message); }
  }
}
async function applyEntry(s, e) {
  const g = s.g, m = e.m;
  s.metaApplied = e.id;
  g.seen++;
  if (g.createdAt == null) g.createdAt = e.at;
  if (m.k === "server" && g.creatorBy == null) g.creatorBy = typeof m.by === "string" ? m.by : "";
  const actor = e.ver.ok ? e.ver.uid : null;
  g.now = Date.parse(e.at) || 0; // timeouts are judged by the row's time, so a replay gives the same state
  const why = authorize(s, e, actor);
  if (why) {
    g.ignored++;
    g.ignoredList.push({ id: e.id, at: e.at, k: clean(m.k, 30), actor, n: clean(m.n, 30) || "someone", why });
    if (g.ignoredList.length > 200) g.ignoredList.shift();
    delete g.now;
    return;
  }
  let desc0 = "";
  try { desc0 = describeMeta(s, m); } catch { desc0 = clean(m.k, 30); } // the audit log's line: never a reason to drop the event
  const desc = desc0 + (g.secured && actor && BOT_MGMT[m.k] && isBotIn(g, actor) ? " · applied directly by the bot (Apply without approval)" : ""), bots0 = g.botSelf.size; // (bot approvals)
  if (GOV_KINDS.has(m.k)) applyGov(s, e, actor); else await applyMeta(s, m);
  if (KEY_KINDS.has(m.k)) await absorbKeys(s, m, { actor, g, id: e.id }); // the keys it wraps to me count now that it's authorized
  delete g.now;
  g.audit.push({ id: e.id, at: e.at, actor, n: clean(m.n, 30) || "someone", k: m.k, desc, target: typeof m.uid === "string" ? m.uid : null });
  if (AUTH_KINDS.has(m.k) || g.botSelf.size !== bots0) s.authHist.push(authSnap(g, e.id)); // a new AI member changes who may see user-only channels (AI modes)
}
function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved),
    prot: !!g.prot, dm: !!g.dm, botSelf: new Set(g.botSelf), botMark: new Map(g.botMark), botCfg: new Map(g.botCfg) }; // (AI modes; bot settings)
}
// null when the event may happen, else why not
export function authorize(s, e, actor) {
  const g = s.g, m = e.m, k = m.k;
  if (g.deleted) return "server deleted";
  if (e.ver.why && e.ver.why !== "unsigned") return "signature " + e.ver.why; // forged, replayed or stale: never
  const lw = protLayerWhy(g, e); // protected servers: the right key layer, through the gate, no old keys
  if (lw) return lw;
  // a 1-on-1 DM has no owner, ever: otherwise the other person could claim it (or open it with a genesis) and then
  // delete my messages, ban me or delete the conversation on my screen
  const dm1 = !!(s.dm && s.dm.kind === "dm");
  if (dm1 && (k === "genesis" || k === "claim")) return "nobody owns a direct message";
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (actor && g.moved.has(actor)) return "this key was replaced by a newer one";
  const bw = botGovWhy(g, actor, m); // a bot: management only through a person, or with "Apply without approval" (bot approvals)
  if (bw) return bw;
  if (k === "rekey") return rekeyWhy(g, e, actor);
  if (k === "nick") return checkNick(g, actor, m);
  if (k === "channel-clear") return clearWhy(s, g, m, actor); // also in a server nobody owns (clearing a channel)
  if (k === "emoji" || k === "emoji-delete") return cemoWhy(s, g, m, actor); // also in a server nobody owns (custom server emoji)
  if (k === "server-plugin") return splWhy(s, g, m, actor); // owned servers only (plugins, "server plugins")
  if (!g.secured) {
    // claiming: the creator at once, anyone else only CLAIM_WAIT after the server's first event (the same rule as
    // the Claim button, but checked by every app, so a modified one can't take a legacy server from its creator)
    // (only for claims from CLAIM_CHECKED on: older ones stay as every app accepted them, so no owned server goes back
    // to having no owner)
    if (k === "claim") return !actor ? "unsigned" : g.creatorBy && m.by === g.creatorBy ? null
      : (Date.parse(e.at) || 0) < CLAIM_CHECKED ? null
      : (Date.parse(e.at) || 0) >= (g.createdAt ? Date.parse(g.createdAt) + CLAIM_WAIT : Infinity) ? null : "too early to claim";
    if (SELF_KINDS.has(k)) return actor ? null : "unsigned";
    // the disappearing-messages timer alone: anyone (signed), like the other channel settings of a server nobody owns
    if (k === "channel-settings" && ttlOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !s.channels.has(m.id) ? "no such channel" : ttlOk(m.ttl) ? null : "bad disappearing-messages timer";
    if (k === "channel-settings" && helperOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !s.channels.has(m.id) ? "no such channel" : typeof m.aiHelper === "boolean" ? null : "bad AI helper setting"; // (AI modes: like the timer)
    if (LOCKED_KINDS.has(k)) return "nobody owns the server yet";
    return null; // old rules: anyone may change anything
  }
  if (!actor) return "unsigned";
  if (g.bans.has(actor)) return "banned";
  if (k === "claim") return "the server already has an owner";
  if ((k === "member" || k === "profile") && g.prot) { // protected: someone kicked comes back (a join, or a profile row that would put them back in the roster) only after being let in again
    const r = g.roster.get(actor);
    if (r && r.left && r.kicked && (g.access.get(actor) ?? -1) <= (r.kicked.e ?? -1)) return "kicked, not let in again";
  }
  if (SELF_KINDS.has(k)) return null;
  if (k === "owner") return actor !== g.owner ? "only the owner can transfer" : typeof m.uid === "string" && UID_RE.test(m.uid) && m.uid !== g.owner ? null : "bad user id";
  if (k === "delete-server") return actor === g.owner ? null : "only the owner can delete the server";
  if (k === "welcome") return checkWelcome(g, actor, m);
  if (k === "self-roles") return Array.isArray(m.roles) && g.welcome.on && g.roster.has(actor) && !g.roster.get(actor).left ? null : "no self-assignable roles here";
  if (k === "role-pick") return s.dm ? "not in direct messages" : rpWhy(g, actor, m); // (role picker)
  if (k === "role-self") return s.dm ? "not in direct messages" : rsWhy(g, actor, m, Date.parse(e.at) || 0);
  if (PROT_KINDS.has(k)) return protWhy(s, g, e, actor);
  if (k === "chan-keys") return chanKeyWhy(s, g, e, actor); // private channels' keys (channel features)
  if (k === "bot-mark") return botMarkWhy(g, actor, m); // (AI modes)
  if (k === "bot-config") return s.dm ? "not in direct messages" : botCfgWhy(g, actor, m); // (bot settings)
  if (k === "bot-proposal") return s.dm ? "not in direct messages" : propWhy(g, actor, m, Date.parse(e.at) || 0); // (bot approvals)
  if (k === "bot-proposal-done") return s.dm ? "not in direct messages" : propDoneWhy(g, actor, m, Date.parse(e.at) || 0);
  if (k === "channel-encrypt") return encWhy(s, g, m, actor); // (encrypting an open channel)
  if ((k === "warn" || k === "unwarn") && s.dm) return "not in direct messages"; // (warnings)
  if (MOD_KINDS.has(k)) return checkMod(g, actor, m, Date.parse(e.at) || 0);
  if (CHAN_KINDS.has(k)) return checkChan(s, g, actor, m);
  if (LOCKED_KINDS.has(k)) return checkRoles(g, actor, m);
  return (permsIn(g, actor) & (META_NEED[k] ?? P.MANAGE_SERVER)) ? null : "missing permission";
}
// kick / ban / unban / timeout / warn / unwarn: the permission (warnings: any one of the three), and (but unban) a
// target below the actor
export const WARN_PERMS = P.KICK | P.BAN | P.TIMEOUT;
export const MOD_NEED = { kick: P.KICK, ban: P.BAN, unban: P.BAN, timeout: P.TIMEOUT, warn: WARN_PERMS, unwarn: WARN_PERMS };
export const TIMEOUT_MAX = 8 * 86400e3;
function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  if (m.k === "warn" || m.k === "unwarn") return warnWhy(g, m); // (warnings)
  return null;
}
export const modReason = (m) => clean(m.reason, 200);
export const SELF_SAFE = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME; // what a self-assignable role may carry
export const selfable = (g, rid) => g.welcome.roles.includes(rid) && rpSafe(g, rid); // (role picker: rpSafe also looks at channel overrides)
function checkWelcome(g, actor, m) {
  if (!(permsIn(g, actor) & P.MANAGE_SERVER)) return "missing Manage server";
  if (typeof m.on !== "boolean" || (m.rules != null && typeof m.rules !== "string") || !Array.isArray(m.roles) || m.roles.length > 25) return "bad welcome screen";
  for (const rid of m.roles) {
    const r = g.roles.get(rid);
    if (!r || rid === "everyone" || !rpSafe(g, rid)) return "a role can't be self-assignable";
    if (actor !== g.owner && rolePos(g, rid) >= topPos(g, actor)) return "role isn't below theirs";
  }
  return null;
}

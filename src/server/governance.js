import { clean, cleanAny, UID_RE } from "../shared/basics.js";
import {
  AUTH_KINDS, authPick, botMarkWhy, CHAN_KINDS, CLAIM_CHECKED, CLAIM_WAIT, endExpired, GOV_KINDS, helperOnly, isBotIn,
  LEGACY_AUTH, LOCKED_KINDS, META_NEED, MOD_KINDS, MOD_NEED, nextEnd, P, P_DEFAULT, permsIn, SELF_KINDS, TIMEOUT_MAX,
  topPos,
} from "../shared/governance.js";
import { checkNick, checkWelcome, panicApply, panicJoinNo, rpWhy, rsWhy } from "../shared/gov-rules.js";
import { KEY_KINDS, PROT_KINDS, protLayerWhy } from "../shared/keys.js";
import { ttlOnly } from "../shared/messages.js";
import { BOT_MGMT, botCfgWhy, botGovWhy, propDoneWhy, propWhy } from "../shared/bots.js";
import { ID, noteClock, verifyRow } from "../core/identity.js";
import { S } from "../core/state.js";
import { applyMeta, enqueue } from "./lifecycle.js";
import { applyGov, checkChan, checkRoles } from "./gov-apply.js";
import {
  describeMeta, govChanged, joiningNow, rekeySync, rekeyTarget, rekeyWhy, rosterSync, selfRemoved, serverGone,
} from "./rekey.js";
import { protWhy } from "../protected/keys.js";
import { absorbKeys } from "../protected/wraps.js";
import { protAfterLoad } from "../protected/invite-dialog.js";
import { chanKeyWhy, chanSeeChanged } from "../channels/keys.js";
import { warnWhy } from "./warnings.js";
import { handleRowInner } from "../chat/incoming.js";
import { nowSrv, ttlOk } from "../features/disappearing.js";
import { dmChannel } from "../dm/direct.js";
import { dmKeyApply, dmKeyWhy } from "../dm/turns.js";
import { clearWhy } from "../channels/clear.js";
import { encWhy } from "../channels/encrypt.js";
import { cemoWhy } from "./emoji.js";
import { sndWhy } from "./sounds.js";
import { splWhy } from "../plugins/server-plugins.js";
import { splitRow } from "../features/split.js";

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
export const PERM_INFO = [ // [bit, name, what it allows, more about it]; Server settings → Roles puts them in cards (role-page.js PERM_CARDS)
  ["ADMIN", "Administrator", "Can do everything here, in every channel.", "Every permission there is, whatever a channel says. Only the owner can hand the server over or delete it."],
  ["MANAGE_SERVER", "Manage server", "Its name, pictures, welcome screen, badges and other settings."],
  ["MANAGE_ROLES", "Manage roles", "Make, change and hand out roles below their own top role."],
  ["MANAGE_CHANNELS", "Manage channels", "Make, rename, move and delete channels and categories."],
  ["MANAGE_EMOJI", "Manage emoji and sounds", "Add, rename and delete the server's emoji and its soundboard sounds."],
  ["MANAGE_PLUGINS", "Manage plugins", "Turn plugins on and off for everyone, and choose what they may do.", "Everyone can still turn a plugin off for themselves."],
  ["MANAGE_MESSAGES", "Manage messages", "Delete other people's messages, and pin messages."],
  ["MANAGE_THREADS", "Manage threads", "Rename, close and reopen anyone's threads, and write in closed ones."],
  ["MENTION_EVERYONE", "Mention @everyone", "@everyone, @here and every role really ping people."],
  ["VIEW_AUDIT_LOG", "View audit log", "See who changed what in this server."],
  ["CREATE_INVITE", "Create invite", "Let new people in with a link."],
  ["VIEW_CHANNEL", "View channels", "See channels and read what is in them.", "A channel's own permissions can say otherwise. With this off for everyone, people see no channel until a role or the channel itself lets them in."],
  ["SEND", "Send messages", "Write in channels and start threads."],
  ["REACT", "Add reactions", "React to messages with an emoji."],
  ["ATTACH", "Attach files", "Send pictures and files."],
  ["LONG_MESSAGES", "Send long messages", "Up to 10,000 letters instead of 2,000.", "Older versions of Hive can't read the longest ones."],
  ["KICK", "Kick members", "Take people below their own top role out of the server.", "They can come back with an invite link."],
  ["BAN", "Ban members", "Keep people below their own top role out, for a while or for good.", "Who is banned can't join again, and what they send afterwards is hidden. This also allows lifting a ban."],
  ["TIMEOUT", "Timeout members", "Stop people below their own top role from writing for a while.", "They can still read, but not write, react or start threads until it runs out."],
  ["CHANGE_NICKNAME", "Change nickname", "Set and reset their own nickname here.", "Everyone may do this unless you turn it off for them."],
  ["MANAGE_NICKNAMES", "Manage nicknames", "Change and reset the nicknames of people below their own top role.", "Only the owner can change the owner's nickname."],
];

function govDefaults() {
  return {
    seen: 0, v2: false, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { id: "everyone", name: "@everyone", color: null, perms: P_DEFAULT, hoist: false, mentionable: false }]]),
    roleOrder: [], memberRoles: new Map(), roleEnds: new Map(), bans: new Map(), roster: new Map(), profile: { desc: "" }, welcome: { on: false, rules: "", roles: [], since: 0 }, pick: [], pickSince: 0, nicks: new Map(), timeouts: new Map(), warns: new Map(), chans: new Map(),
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
    panic: null, // the panic button: {id, at, by} while it's on (server/panic.js)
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
  endNow(s); endSoon(s);
  if (selfRemoved(s)) return;
  rekeySync(s).finally(() => rosterSync(s)); // my old key's rekey first: a roster entry for my new uid would block it
  protAfterLoad(s); // protected servers: deleted in the database? lobbies, knocks, keys for others
  chanSeeChanged(s); // private channels: what I can see, their keys (channel features)
}
// every row goes through here: s.evalAt is the row being handled, so permission checks made while
// handling it (threads, messages) use the server's state as of that row. A row that breaks on the way (a changed app can put
// anything in one) is left out by itself: what reads a channel, a thread or held rows goes on with the ones after it
export async function handleRow(s, row, live) {
  const prev = s.evalAt, prevTs = s.evalTs;
  s.evalAt = Number(row.id); s.evalTs = Date.parse(row.created_at) || Date.now();
  try { return await handleRowInner(s, row, live); } catch (e) { console.error(e); } finally { s.evalAt = prev; s.evalTs = prevTs; splitRow(s, row); } // (two chats side by side)
}

// --- permissions
// the state a row is judged by; at: its time (ms), for bans and roles that end
export const authAt = (s, rowId, at = null) => (s.g ? authPick(s.g, s.authHist, rowId, at) : LEGACY_AUTH);
// may uid do perm? While a row is being handled: as of that row; otherwise now. Now is always the database's time (nowSrv): the rules
// go by it, and a computer whose clock is an hour off would end timeouts and roles an hour too soon or too late
export function can(s, uid, perm, ch = null) { return !s || !s.g ? true : (permsIn(authAt(s, s.evalAt, s.evalTs), uid, ch, s.evalTs ?? nowSrv()) & perm) === perm; }
export const iCan = (s, perm, ch = null) => !!s && !!s.g && (permsIn(s.g, s.me, ch, nowSrv()) & perm) === perm; // me, now (for the UI)
// a rule that goes by can(), asked for the screen: as things are now, also when a row is being handled just then
export function asNow(s, fn) { const at = s.evalAt, ts = s.evalTs; s.evalAt = s.evalTs = undefined; try { return fn(); } finally { s.evalAt = at; s.evalTs = ts; } }
export const securedAt = (s) => !!s.g && authAt(s, s.evalAt).secured;
export const isOwner = (s, uid = s.me) => !!s.g && s.g.secured && s.g.owner === uid;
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
  if (e.id > s.metaApplied && !s.metaDefer && !(s.g.endedNow > Date.parse(e.at))) { // (else it is from before something endNow took away: replay) // (a bad event is skipped here too, like in rebuildMeta)
    s.metaLog.push(e);
    try { await applyEntry(s, e); } catch (err) { delete s.g.now; console.warn("Hive: settings event", e.id, "skipped:", err && err.message); }
    return;
  }
  let i = s.metaLog.length;
  while (i > 0 && s.metaLog[i - 1].id > e.id) i--;
  s.metaLog.splice(i, 0, e);
  if (s.metaDefer) { s.metaDirty = true; return; } // unlockRows rebuilds once at the end
  await rebuildMeta(s);
  endNow(s);
}
// bans and roles that end by themselves: taken out of the state when their time comes, not only at the next settings
// event (endSoon: the timer; the replay gives the same result later). A little late on purpose: clocks differ
const END_LATE = 2000;
function endNow(s) {
  const t = nowSrv() - END_LATE;
  if (!s.g || !endExpired(s.g, t)) return false;
  s.g.endedNow = t;
  return true;
}
export function endSoon(s) {
  clearTimeout(s.endTimer);
  const t = s.g ? nextEnd(s.g) : Infinity;
  if (t === Infinity || s.gone) return;
  s.endTimer = setTimeout(() => enqueue(s, async () => {
    if (s.gone || !S.servers.has(s.id)) return;
    if (endNow(s)) govChanged(s); else endSoon(s);
  }), Math.min(Math.max(t - nowSrv() + END_LATE + 100, 1000), 864e5));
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
// the name in an event, for its line. Whatever stands there, the event counts, with its line and its snapshot
export const metaName = (m) => cleanAny(m.n, 30) || "someone";
async function applyEntry(s, e) {
  const g = s.g, m = e.m;
  s.metaApplied = e.id;
  g.seen++;
  if (g.createdAt == null) g.createdAt = e.at;
  if (m.k === "server" && g.creatorBy == null) g.creatorBy = typeof m.by === "string" ? m.by : "";
  const actor = e.ver.ok ? e.ver.uid : null;
  g.now = Date.parse(e.at) || 0; // timeouts are judged by the row's time, so a replay gives the same state
  endExpired(g, g.now); // bans and roles that ran out before this event
  const why = authorize(s, e, actor);
  if (why) {
    g.ignored++;
    g.ignoredList.push({ id: e.id, at: e.at, k: clean(m.k, 30), actor, n: metaName(m), why });
    if (g.ignoredList.length > 200) g.ignoredList.shift();
    delete g.now;
    return;
  }
  let desc0 = "";
  try { desc0 = describeMeta(s, m); } catch { desc0 = clean(m.k, 30); } // the audit log's line: never a reason to drop the event
  const desc = desc0 + (g.secured && actor && BOT_MGMT[m.k] && isBotIn(g, actor) ? " · applied directly by the bot (Apply without approval)" : ""), bots0 = g.botSelf.size; // (bot approvals)
  let panic = false;
  try {
    if (m.k === "dm-key") await dmKeyApply(s, e, actor);
    else if (GOV_KINDS.has(m.k)) applyGov(s, e, actor); else await applyMeta(s, m);
    panic = panicApply(g, e, actor, !!s.dm); // (the panic button)
    if (KEY_KINDS.has(m.k)) await absorbKeys(s, m, { actor, g, id: e.id }); // the keys it wraps to me count now that it's authorized
  } catch (err) {
    // what a changed app sent can't be read. A handler reads all it needs before it changes anything, so the event didn't happen. But a key
    // event does its wraps one by one: what it did up to the broken one stays (in every Hive), so it gets its line and its snapshot
    if (!KEY_KINDS.has(m.k)) throw err;
    console.warn("Hive: key event", e.id, "read in part:", err && err.message);
  }
  delete g.now;
  g.audit.push({ id: e.id, at: e.at, actor, n: metaName(m), k: m.k, desc, target: typeof m.uid === "string" ? m.uid : null });
  if (AUTH_KINDS.has(m.k) || g.botSelf.size !== bots0 || g.gave === e.id || panic) s.authHist.push(authSnap(g, e.id)); // a new AI member changes who may see user-only channels (AI modes)
}
function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), roleEnds: new Map(g.roleEnds), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved),
    prot: !!g.prot, dm: !!g.dm, panic: g.panic, botSelf: new Set(g.botSelf), botMark: new Map(g.botMark), botCfg: new Map(g.botCfg) }; // (AI modes; bot settings)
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
  if (k === "dm-key") return dmKeyWhy(s, m, actor); // (a DM's changing keys)
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (actor && g.moved.has(actor)) return "this key was replaced by a newer one";
  const bw = botGovWhy(g, actor, m); // a bot: management only through a person, or with "Apply without approval" (bot approvals)
  if (bw) return bw;
  if (k === "rekey") return rekeyWhy(g, e, actor);
  if (k === "nick") return checkNick(g, actor, m);
  if (k === "channel-clear") return clearWhy(s, g, m, actor); // also in a server nobody owns (clearing a channel)
  if (k === "emoji" || k === "emoji-delete") return cemoWhy(s, g, m, actor); // also in a server nobody owns (custom server emoji)
  if (k === "sound" || k === "sound-delete") return sndWhy(s, g, m, actor); // the same (the soundboard)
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
  if (panicJoinNo(g, k, actor)) return "the panic button is on"; // (nobody new meanwhile)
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
function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "ban" && "until" in m && !(Number.isFinite(m.until) && m.until > at)) return "bad ban end";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  if (m.k === "warn" || m.k === "unwarn") return warnWhy(g, m); // (warnings)
  return null;
}
export const modReason = (m) => clean(m.reason, 200);

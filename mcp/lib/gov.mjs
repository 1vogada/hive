import { clean, fail } from "./core.mjs";
import { nowSrv, TTL_STEPS, UID_RE } from "./identity.mjs";

// ---------- governance: a port of app.js's replay ("server governance", "protected servers",
// "channel features: private channels and their keys"), minus what only draws the app ----------
// The server's state is a replay of its WHOLE settings log in row-id order. Each event is checked
// against the state just before it (authorize) and skipped when it fails. Channel rows are judged by the
// state as of their row id (authAt). Not ported (no effect on what this server reads or may do):
// the audit log, nicknames, server profile, custom emoji, invites' bookkeeping beyond revokes, and the
// detailed checks of forum/media channel fields (tags, sort order, icon, ...).
export const P = {
  ADMIN: 1 << 0, MANAGE_SERVER: 1 << 1, MANAGE_ROLES: 1 << 2, MANAGE_CHANNELS: 1 << 3, KICK: 1 << 4, BAN: 1 << 5,
  MANAGE_MESSAGES: 1 << 6, MENTION_EVERYONE: 1 << 7, CREATE_INVITE: 1 << 8, VIEW_AUDIT_LOG: 1 << 9,
  MANAGE_NICKNAMES: 1 << 10, MANAGE_THREADS: 1 << 11, SEND: 1 << 12, REACT: 1 << 13, ATTACH: 1 << 14, TIMEOUT: 1 << 15,
  VIEW_CHANNEL: 1 << 16, LONG_MESSAGES: 1 << 17, MANAGE_EMOJI: 1 << 18, MANAGE_PLUGINS: 1 << 19,
  CHANGE_NICKNAME: 1 << 20, // own nickname (app.js "nicknames"); on for @everyone by default
};
const P_ALL = (1 << 21) - 1;
const P_DEFAULT = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME;
export const META_NEED = {
  server: P.MANAGE_SERVER, "rename-server": P.MANAGE_SERVER, "server-profile": P.MANAGE_SERVER, "server-setting": P.MANAGE_SERVER,
  channel: P.MANAGE_CHANNELS, "rename-channel": P.MANAGE_CHANNELS, topic: P.MANAGE_CHANNELS, "delete-channel": P.MANAGE_CHANNELS,
  order: P.MANAGE_CHANNELS, category: P.MANAGE_CHANNELS, "rename-category": P.MANAGE_CHANNELS, "delete-category": P.MANAGE_CHANNELS,
  "category-order": P.MANAGE_CHANNELS, "channel-category": P.MANAGE_CHANNELS, "channel-mode": P.MANAGE_CHANNELS,
};
export const SELF_KINDS = new Set(["member", "profile", "leave"]);
export const MOD_KINDS = new Set(["kick", "ban", "unban", "timeout", "welcome", "self-roles"]);
export const CHAN_KINDS = new Set(["channel-settings", "channel-perms"]);
export const KEY_KINDS = new Set(["protect", "keys"]);
export const PROT_KINDS = new Set(["protect", "keys", "invite", "invite-revoke", "join-deny"]);
export const LOCKED_KINDS = new Set(["owner", "delete-server", "role", "role-delete", "role-order", "member-roles", ...MOD_KINDS, ...CHAN_KINDS,
  "protect", "keys", "invite", "invite-revoke", "join-deny", "chan-keys", "bot-mark", "channel-encrypt", "bot-config", "role-pick", "role-self", "bot-proposal", "bot-proposal-done"]); // bot-proposal(-done): bot approvals; role-pick, role-self: role picker; channel-encrypt: an open channel encrypted; bot-config: bot settings
export const GOV_KINDS = new Set(["genesis", "claim", "server-profile", "nick", "rekey", "channel-clear", "emoji", "emoji-delete", "server-plugin", ...SELF_KINDS, ...LOCKED_KINDS]);
export const AUTH_KINDS = new Set(["genesis", "claim", "owner", "role", "role-delete", "role-order", "member-roles", "rekey", "ban", "unban", "timeout", "self-roles", "role-self", "channel", ...CHAN_KINDS, "protect", "bot-mark", "channel-encrypt", "bot-config"]); // role-self: role picker; protect, bot-mark: AI modes; channel-encrypt: a channel's mode; bot-config: bot settings
export const MOD_PERMS = P.KICK | P.BAN | P.MANAGE_SERVER;  // may change the server key
const MSG_MOD = MOD_PERMS | P.MANAGE_MESSAGES;
export const EK_RE = /^[A-Za-z0-9_-]{87}$/;   // a raw P-256 public key (65 bytes)
export const HEX64 = /^[0-9a-f]{64}$/;
export const B64K = /^[A-Za-z0-9_-]{43}$/;    // 32 bytes
export const KID_RE = /^[0-9a-f]{16}$/;
export const RID_RE = /^[A-Za-z0-9_-]{6,24}$/;
export const SLOW_STEPS = [0, 5, 10, 30, 60, 300, 900, 3600];
export const OW_BITS = P.VIEW_CHANNEL | P.SEND | P.REACT | P.ATTACH | P.MANAGE_MESSAGES | P.MANAGE_THREADS;
const SELF_SAFE = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME;
export const TIMEOUT_MAX = 8 * 86400e3;
const LEGACY_AUTH = { secured: false };
const CH_TYPES = new Set(["text", "forum", "media"]);
export const ttlOk = (v) => TTL_STEPS.includes(v);
export const ttlOnly = (m) => "ttl" in m && !("slow" in m) && !("ann" in m);

export function govDefaults() {
  return {
    seen: 0, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { perms: P_DEFAULT }]]), roleOrder: [], memberRoles: new Map(), bans: new Map(), roster: new Map(),
    welcome: { on: false, roles: [] }, pick: [], pickSince: 0, timeouts: new Map(), chans: new Map(), moved: new Map(),
    prot: null, epoch: 0, epochs: [], access: new Map(), maccess: new Map(), invites: new Map(), ckeys: new Map(), clears: new Map(), ignored: 0,
    botSelf: new Set(), botMark: new Map(), // AI members (AI modes)
    plugins: new Map(), // server plugins (app.js "server plugins"): id -> {on, perms, req}; listed, never run here
    botCfg: new Map(), // bot settings (app.js "bot settings"): bot uid -> {on, abl, cmd, ch, rate, word, direct, by, at, id}
    props: new Map(), // bots' proposals (app.js "bot approvals"): row id -> {id, by, at, acts, why, done}
  };
}
// --- permissions (permsIn / chanPerms in app.js)
export function permsIn(a, uid, ch = null, at = a.now ?? Date.now()) {
  if (!a.secured) return P_ALL;
  if (!uid) return 0;
  if (a.moved && a.moved.has(uid)) return 0;
  if (ch && aiShut(a, uid, ch)) return 0; // an AI member in a user-only channel: nothing there (AI modes)
  if (uid === a.owner) return P_ALL;
  if (a.bans && a.bans.has(uid)) return 0;
  let p = a.roles.get("everyone").perms;
  for (const rid of a.memberRoles.get(uid) || []) { const r = a.roles.get(rid); if (r) p |= r.perms; }
  if (p & P.ADMIN) return P_ALL;
  if (ch) p = chanPerms(a, uid, ch, p);
  const to = a.timeouts && a.timeouts.get(uid);
  if (to && at < to.until) return p & P.VIEW_CHANNEL;
  return p;
}
function chanPerms(a, uid, ch, p) {
  const c = a.chans && a.chans.get(ch);
  if (!c) return p;
  if (c.ann && !(p & (P.MANAGE_SERVER | P.MANAGE_CHANNELS))) p &= ~P.SEND;
  const ev = c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  let A = 0, D = 0;
  for (const rid of a.memberRoles.get(uid) || []) { const o = c.ow.r.get(rid); if (o) { A |= o[0]; D |= o[1]; } }
  p = (p & ~D) | A;
  const mo = c.ow.m.get(uid);
  if (mo) p = (p & ~mo[1]) | mo[0];
  if (c.minRole && topPos(a, uid) < (a.roles.has(c.minRole) ? rolePos(a, c.minRole) : Infinity)) p &= ~P.VIEW_CHANNEL;
  return p & P.VIEW_CHANNEL ? p : 0;
}
// the state as of a row id: the latest permission snapshot before it (srv.g after the last one)
export function authAt(srv, rowId) {
  const h = srv.authHist;
  if (rowId == null || !h.length || rowId > h[h.length - 1].id) return srv.g;
  let lo = 0, hi = h.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid].id < rowId) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best < 0 ? LEGACY_AUTH : h[best];
}
export function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved),
    prot: !!g.prot, botSelf: new Set(g.botSelf), botMark: new Map(g.botMark), botCfg: new Map(g.botCfg) }; // (AI modes; bot settings)
}
// ---------- AI modes (app.js "AI modes": the same rules) ----------
// A channel's mode: "none" (user only: no AI member may read it; a protected server's encrypted channel without
// {k:"channel-settings", ai: "members"}), "members" (AI + users), "open" (plain), "legacy" (an unprotected
// server's encrypted channel: anyone with the link reads it, AI included). AI members: roster entries that ever
// said bot: true, and members marked with {k:"bot-mark", uid, on}. This MCP server is an AI member itself: it never
// reads or posts in a "none" channel, even with a key (aiRefuse).
export function isBotIn(a, uid) { return !!a && !!uid && !!((a.botSelf && a.botSelf.has(uid)) || (a.botMark && a.botMark.has(uid))); }
export function aiModeOf(a, ch) {
  const c = a && a.chans ? a.chans.get(ch) : null;
  if (c && c.plain) return "open";
  if (!a || !a.prot) return "legacy";
  return c && c.ai === "members" ? "members" : "none";
}
function aiShut(a, uid, ch) { return !!ch && isBotIn(a, uid) && aiModeOf(a, ch) === "none"; }
function aiNewVer(g, ch, cur) { return !!cur && cur.ai === "none" && aiModeOf(g, ch) !== "none"; }
export const helperOnly = (m) => "aiHelper" in m && !("ttl" in m) && !("slow" in m) && !("ann" in m) && !("ai" in m);
function aiSettingWhy(srv, g, m) {
  if ("ai" in m) {
    if (m.ai !== "none" && m.ai !== "members") return "bad AI mode";
    const c = srv.channels.get(m.id);
    if (!c || c.plain) return "a channel that isn't encrypted is open to everyone";
    if (m.ai === "none" && !g.prot) return "user-only channels need a protected server";
  }
  if ("aiHelper" in m && typeof m.aiHelper !== "boolean") return "bad AI helper setting";
  return null;
}
// ---------- an open channel encrypted (app.js "encrypting an open channel": the same rules) ----------
// {k:"channel-encrypt", id, ai: "members" | "none"}: Manage channels, protected servers, a channel that is still open.
// From the event's row id (ch.encAt) on the channel is encrypted with that AI mode: its rows must be sealed, plain rows
// after it are dropped (an older app's, or the plain "encrypted now" notice the converting app posts for older apps).
// Plain rows before it are the channel's history from while it was open (unless it was cleared): read as before,
// marked before_encryption in hive_read.
export const rowPlain = (c, id) => !!c && (c.plain || (c.encAt > 0 && Number(id) < c.encAt));
export function encWhy(srv, g, m, actor) {
  if (!g.prot) return "only in a protected server";
  const c = typeof m.id === "string" ? srv.channels.get(m.id) : null;
  if (!c) return "no such channel";
  if (!c.plain) return "the channel is encrypted already";
  if (m.ai !== "members" && m.ai !== "none") return "bad AI mode";
  return permsIn(g, actor, m.id) & P.MANAGE_CHANNELS ? null : "missing Manage channels";
}
export function botMarkWhy(g, actor, m) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || typeof m.on !== "boolean") return "bad member";
  if (m.on && m.uid === actor) return null;
  const mine = permsIn(g, actor);
  if (m.on ? !(mine & (P.ADMIN | P.MANAGE_SERVER | P.KICK)) : !(mine & P.ADMIN)) return m.on ? "missing Kick members, Manage server or Administrator" : "only the owner or an Administrator can take an AI mark away";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  return null;
}
// what hive_list_channels shows (and other code that answers in channels, e.g. a chat bot bridge): "none" | "members" | "open"
// (an unprotected server's encrypted channel counts as "members": anyone with its link reads it)
export function channelAi(srv, ch) { const m = aiModeOf(srv.g, typeof ch === "string" ? ch : ch.id); return m === "legacy" ? "members" : m; }
// for mcp/test.mjs: the same rules as app.js, cross-checked there
export const aiRules = { aiModeOf, aiShut, aiNewVer, isBotIn, botMarkWhy, chanMgrPerms: (...a) => chanMgrPerms(...a), permsIn: (...a) => permsIn(...a), ckDue: (...a) => ckDue(...a), ckAllowed: (...a) => ckAllowed(...a) };
// every tool that reads or writes a channel: never in a user-only one
export function aiRefuse(srv, ch) {
  if (channelAi(srv, ch) === "none") fail(`#${ch.name} in "${srv.name || "this server"}" is a user-only channel: end-to-end encrypted for people only, no AI may read or post there. This MCP server doesn't touch it (someone with Manage channels can make it "AI + users" in Channel settings → AI).`);
}

// may I (this MCP server) do perm in channel ch, now?
export const iCan = (srv, perm, ch = null) => (permsIn(srv.g, srv.me, ch, nowSrv()) & perm) === perm;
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
export function setChan(g, id, patch) { g.chans.set(id, { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() }, ...g.chans.get(id), ...patch }); }
export const chanOf = (a, id) => (a && a.chans && a.chans.get(id)) || null;
export const catName = (n) => clean(n, 40) || "category";
export const inRoster = (srv, uid = srv.me) => { const r = srv.g.roster.get(uid); return !!r && !r.left; };

// --- checks (authorize and its helpers in app.js)
export const MOD_NEED = { kick: P.KICK, ban: P.BAN, unban: P.BAN, timeout: P.TIMEOUT };
export function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  return null;
}
export const selfable = (g, rid) => g.welcome.roles.includes(rid) && rpSafe(g, rid); // (role picker: rpSafe also looks at channel overrides)
export function checkWelcome(g, actor, m) {
  if (!(permsIn(g, actor) & P.MANAGE_SERVER)) return "missing Manage server";
  if (typeof m.on !== "boolean" || (m.rules != null && typeof m.rules !== "string") || !Array.isArray(m.roles) || m.roles.length > 25) return "bad welcome screen";
  for (const rid of m.roles) {
    const r = g.roles.get(rid);
    if (!r || rid === "everyone" || !rpSafe(g, rid)) return "a role can't be self-assignable";
    if (actor !== g.owner && rolePos(g, rid) >= topPos(g, actor)) return "role isn't below theirs";
  }
  return null;
}
// ---------- role picker: self-assignable roles (app.js "role picker: self-assignable roles (rules)", the same rules) ----------
// {k:"role-pick", groups:[{id, name, one, roles:[rid]}]} (Manage roles), {k:"role-self", add:[rid], rm:[rid]} (the member)
export const RP_GROUPS = 10, RP_ROLES = 25, RP_GID = /^[A-Za-z0-9_-]{4,24}$/;
export function rpSafe(g, rid) {
  const r = g.roles.get(rid);
  if (!r || rid === "everyone" || (r.perms & ~SELF_SAFE)) return false;
  for (const c of g.chans.values()) { const o = c.ow && c.ow.r.get(rid); if (o && (o[0] & ~SELF_SAFE)) return false; }
  return true;
}
// the groups members pick from now: the role-pick list (deleted roles left out) + the welcome screen's older roles
export function rpGroups(g) {
  const out = (g.pick || []).map((x) => ({ ...x, roles: x.roles.filter((rid) => g.roles.has(rid)) }));
  if (g.welcome && g.welcome.on) {
    const inGroup = new Set(out.flatMap((x) => x.roles)), old = g.welcome.roles.filter((rid) => g.roles.has(rid) && !inGroup.has(rid));
    if (old.length) out.push({ id: "welcome", name: "Roles", one: false, roles: old });
  }
  return out.filter((x) => x.roles.length);
}
const rpGroupOf = (g, rid) => rpGroups(g).find((x) => x.roles.includes(rid)) || null;
const rpPickable = (g, rid) => !!rpGroupOf(g, rid) && rpSafe(g, rid);
export function rpWhy(g, actor, m) {
  if (!(permsIn(g, actor) & P.MANAGE_ROLES)) return "missing Manage roles";
  if (!Array.isArray(m.groups) || m.groups.length > RP_GROUPS) return "bad role picker";
  const ids = new Set(), seen = new Set(), owner = actor === g.owner, top = topPos(g, actor);
  for (const x of m.groups) {
    if (!x || typeof x !== "object" || typeof x.id !== "string" || !RP_GID.test(x.id) || x.id === "welcome" || ids.has(x.id)) return "bad role picker";
    if ((x.name != null && typeof x.name !== "string") || ("one" in x && typeof x.one !== "boolean") || !Array.isArray(x.roles) || x.roles.length > RP_ROLES) return "bad role picker";
    ids.add(x.id);
    for (const rid of x.roles) {
      if (typeof rid !== "string" || seen.has(rid) || !g.roles.has(rid) || rid === "everyone") return "bad role picker";
      seen.add(rid);
      if (!rpSafe(g, rid)) return "a role with strong permissions can't be self-assignable";
    }
  }
  if (!owner) {
    const before = new Set((g.pick || []).flatMap((x) => x.roles));
    for (const rid of new Set([...before, ...seen])) if (before.has(rid) !== seen.has(rid) && g.roles.has(rid) && rolePos(g, rid) >= top) return "role isn't below theirs";
  }
  return null;
}
export const rpNorm = (m) => m.groups.map((x) => ({ id: x.id, name: clean(x.name, 40) || "Roles", one: x.one === true, roles: [...x.roles] }));
export function rsWhy(g, actor, m, at) {
  const r = g.roster.get(actor);
  if (!r || r.left) return "not a member";
  const to = g.timeouts.get(actor);
  if (to && at < to.until) return "timed out";
  const add = m.add ?? [], rm = m.rm ?? [];
  if (!Array.isArray(add) || !Array.isArray(rm) || add.length > RP_ROLES || rm.length > RP_ROLES || !(add.length + rm.length)) return "bad role pick";
  const once = new Set();
  for (const rid of [...add, ...rm]) {
    if (typeof rid !== "string" || once.has(rid)) return "bad role pick";
    once.add(rid);
    if (!rpPickable(g, rid)) return "role isn't self-assignable";
  }
  const ones = new Set();
  for (const rid of add) { const x = rpGroupOf(g, rid); if (x.one) { if (ones.has(x.id)) return "pick one role in " + x.name; ones.add(x.id); } }
  return null;
}
export function rsApply(g, actor, m) {
  const add = m.add ?? [], rm = new Set(m.rm ?? []);
  let mine = (g.memberRoles.get(actor) || []).filter((rid) => !rm.has(rid));
  for (const rid of add) {
    const x = rpGroupOf(g, rid);
    if (x && x.one) mine = mine.filter((o) => o === rid || !x.roles.includes(o) || !rpSafe(g, o)); // pick one: the group's other pickable roles go
    if (!mine.includes(rid)) mine.push(rid);
  }
  g.memberRoles.set(actor, normRoleList(g, mine));
}
// Manage channels for a channel's settings and overrides (checkChan). An AI member has no permissions inside a user-only
// channel (aiShut), but it may still say who sees the channel and set its slowmode, timer and modes, judged by its server-wide
// Manage channels and the channel's overrides as if the channel weren't user only: none of that hands it the channel's key
// or a message. What decides whether AI may read it (ai, aiHelper) is judged as before, so it stays with people.
function chanMgrPerms(g, actor, m) {
  if (!aiShut(g, actor, m.id) || "ai" in m || "aiHelper" in m) return permsIn(g, actor, m.id);
  return permsIn({ ...g, botSelf: new Set(), botMark: new Map() }, actor, m.id);
}
export function checkChan(srv, g, actor, m) {
  if (typeof m.id !== "string" || !srv.channels.has(m.id)) return "no such channel";
  if (!(chanMgrPerms(g, actor, m) & P.MANAGE_CHANNELS)) return "missing Manage channels";
  if (m.k === "channel-settings") {
    if ("slow" in m && !SLOW_STEPS.includes(m.slow)) return "bad slowmode";
    if ("ann" in m && typeof m.ann !== "boolean") return "bad channel type";
    if ("ttl" in m && !ttlOk(m.ttl)) return "bad disappearing-messages timer";
    if ("minRole" in m) {
      if (m.minRole !== null && (typeof m.minRole !== "string" || m.minRole === "everyone" || !g.roles.has(m.minRole))) return "bad minimum role";
      if (m.minRole && actor !== g.owner && rolePos(g, m.minRole) > topPos(g, actor)) return "minimum role is above theirs";
    }
    if ("tslow" in m && !SLOW_STEPS.includes(m.tslow)) return "bad thread slowmode";
    if ("sx" in m && (!Array.isArray(m.sx) || m.sx.length > 25 || m.sx.some((r) => typeof r !== "string" || r === "everyone" || !g.roles.has(r)))) return "bad exempt roles";
    if ("type" in m && !CH_TYPES.has(m.type)) return "bad channel type";
    if ("issues" in m && typeof m.issues !== "boolean") return "bad issue mode"; // (issue mode)
    if ("issueTriage" in m && m.issueTriage !== null && m.issueTriage !== "everyone") return "bad issue triage";
    return aiSettingWhy(srv, g, m); // (AI modes)
  }
  return checkOverride(g, actor, m);
}
function checkOverride(g, actor, m) {
  if (m.t !== "r" && m.t !== "m") return "bad target";
  if (m.t === "r" ? m.tid !== "everyone" && !g.roles.has(m.tid) : typeof m.tid !== "string" || !UID_RE.test(m.tid)) return "bad target";
  if (!Number.isInteger(m.a) || !Number.isInteger(m.d) || ((m.a | m.d) & ~OW_BITS) || (m.a & m.d)) return "bad permissions";
  if (actor === g.owner) return null;
  if ((m.a | m.d) & ~permsIn(g, actor)) return "can't set permissions they don't have";
  const top = topPos(g, actor);
  if (m.t === "r" && m.tid !== "everyone" && rolePos(g, m.tid) >= top) return "role isn't below theirs";
  if (m.t === "m" && m.tid !== actor && (m.tid === g.owner || topPos(g, m.tid) >= top)) return "member isn't below them";
  return null;
}
// {k:"nick", uid, nick}: app.js checkNick / nickWhy / nickScope, the same rules (compared in mcp/test.mjs 1f)
export function checkNick(g, actor, m) {
  if (!actor) return "unsigned";
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || (m.nick != null && typeof m.nick !== "string")) return "bad nickname";
  return nickWhy(g, actor, m.uid);
}
export function nickWhy(g, actor, uid, at) {
  if (!g.secured) return uid === actor ? null : "nobody owns the server yet";
  if (uid === actor) return permsIn(g, actor, null, at) & P.CHANGE_NICKNAME ? null : "missing Change nickname";
  if (actor === g.owner) return null;
  if (uid === g.owner) return "only the owner changes the owner's nickname";
  if (!(permsIn(g, actor, null, at) & P.MANAGE_NICKNAMES)) return "missing Manage nicknames";
  const t = topPos(g, uid), me = topPos(g, actor);
  if (t < me) return null;
  const sc = nickScope(g, actor);
  if (t === me) return sc.same ? null : "member has the same top role";
  return sc.higher ? null : "member is above them";
}
function nickScope(g, actor) {
  if (actor === g.owner) return { same: true, higher: true };
  let same = false, higher = false;
  for (const rid of ["everyone", ...(g.memberRoles.get(actor) || [])]) {
    const r = g.roles.get(rid);
    if (r && (r.perms & (P.MANAGE_NICKNAMES | P.ADMIN))) { same = same || r.nickSame === true; higher = higher || r.nickHigher === true; }
  }
  return { same, higher };
}
const nickScopeWhy = (g, actor, r, old) => { const sc = nickScope(g, actor); return (r.nickSame && !(old && old.nickSame) && !sc.same) || (r.nickHigher && !(old && old.nickHigher) && !sc.higher) ? "can't grant nickname scopes they don't have" : null; };
export function normRole(rid, m, old) {
  const base = old ? old.perms : rid === "everyone" ? P_DEFAULT : 0;
  const keepView = base & P.VIEW_CHANNEL;
  const viewed = m.pv === 1 && Number.isInteger(m.perms);
  const named = m.pn === 1 && Number.isInteger(m.perms); // Change nickname and the nickname scopes: without pn: 1 kept from before (app.js normRole)
  const perms = ((Number.isInteger(m.perms) ? m.perms : old ? old.perms : 0) & P_ALL & ~(viewed ? 0 : P.VIEW_CHANNEL) & ~(named ? 0 : P.CHANGE_NICKNAME))
    | (viewed ? 0 : keepView) | (named ? 0 : base & P.CHANGE_NICKNAME);
  const nm = !!(perms & (P.MANAGE_NICKNAMES | P.ADMIN));
  return { perms, nickSame: nm && (named ? m.nickSame === true : !!(old && old.nickSame)), nickHigher: nm && (named ? m.nickHigher === true : !!(old && old.nickHigher)),
    name: rid === "everyone" ? "@everyone" : clean(m.name, 40).replace(/^@+/, "") || "new role", // name: the role picker's text
    ...(rid === "everyone" ? {} : { color: typeof m.color === "string" && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color.toLowerCase() : null, hoist: m.hoist === true, mentionable: m.mentionable === true }) }; // (bot approvals: hive_manage_info)
}
export function normOrder(g, ids) {
  const want = new Set(g.roleOrder), seen = new Set(), out = [];
  for (const id of [...(Array.isArray(ids) ? ids : []), ...g.roleOrder]) if (want.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}
export const normRoleList = (g, list) => [...new Set((Array.isArray(list) ? list : []).filter((r) => typeof r === "string" && r !== "everyone" && g.roles.has(r)))].slice(0, 50);
export function checkRoles(g, actor, m) {
  const owner = actor === g.owner, mine = permsIn(g, actor), top = topPos(g, actor);
  if (!(mine & P.MANAGE_ROLES)) return "missing Manage roles";
  const below = (rid) => owner || rolePos(g, rid) < top;
  if (m.k === "role") {
    if (typeof m.rid !== "string" || (m.rid !== "everyone" && !RID_RE.test(m.rid))) return "bad role id";
    const old = g.roles.get(m.rid);
    if (old && !below(m.rid)) return "role isn't below theirs";
    if (!old && !owner && top < 1) return "needs a role to make roles";
    if (!old && g.roleOrder.length >= 250) return "too many roles";
    const nr = normRole(m.rid, m, old), add = nr.perms & ~(old ? old.perms : 0);
    if (owner) return null;
    return add & ~mine ? "can't grant permissions they don't have" : nickScopeWhy(g, actor, nr, old);
  }
  if (m.k === "role-delete") return g.roles.has(m.rid) && m.rid !== "everyone" && below(m.rid) ? null : "can't delete that role";
  if (m.k === "role-order") {
    if (!Array.isArray(m.ids)) return "bad order";
    if (owner) return null;
    const fixed = g.roleOrder.length - top + 1, next = normOrder(g, m.ids);
    for (let i = 0; i < fixed && i < g.roleOrder.length; i++) if (next[i] !== g.roleOrder[i]) return "can't move roles at or above their own";
    return null;
  }
  if (m.k === "member-roles") {
    if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || !Array.isArray(m.roles)) return "bad member";
    if (owner) return null;
    if (m.uid === g.owner) return "can't change the owner's roles";
    if (m.uid !== actor && topPos(g, m.uid) >= top) return "member isn't below them";
    const before = new Set(g.memberRoles.get(m.uid) || []), after = new Set(normRoleList(g, m.roles));
    for (const rid of new Set([...before, ...after])) {
      if (before.has(rid) === after.has(rid)) continue;
      if (!below(rid)) return "role isn't below theirs";
      if (after.has(rid) && (g.roles.get(rid).perms & ~mine)) return "can't grant permissions they don't have";
      if (after.has(rid) && nickScopeWhy(g, actor, g.roles.get(rid), null)) return "can't grant nickname scopes they don't have";
    }
    return null;
  }
  return "unknown";
}
export function clearWhy(srv, g, m, actor) {
  if (!actor) return "unsigned";
  if (typeof m.id !== "string" || !srv.channels.has(m.id)) return "no such channel";
  if (!Number.isSafeInteger(m.upto) || m.upto < 1) return "bad clear";
  if (!g.secured) return null;
  if (g.bans.has(actor)) return "banned";
  return permsIn(g, actor, m.id) & P.MANAGE_MESSAGES ? null : "missing Manage messages";
}
// --- private channels' keys
export const ckOf = (g, ch) => (g && g.ckeys && g.ckeys.get(ch)) || null;
export const ckCur = (g, ch) => { const c = ckOf(g, ch); return c && c.vers.length ? c.vers[c.vers.length - 1] : null; };
export function ckAt(g, ch, id) { const c = ckOf(g, ch); let v = 0; if (c) for (const x of c.vers) { if (x.at < id) v = x.v; else break; } return v; }
function ckAllowed(g, uid, ch) {
  if (!uid || g.bans.has(uid) || g.moved.has(uid)) return false;
  if (aiShut(g, uid, ch)) return false; // (AI modes)
  if (uid === g.owner) return true;
  const r = g.roster.get(uid);
  return !!r && !r.left && !!(permsIn(g, uid, ch) & P.VIEW_CHANNEL);
}
const ckMembers = (g) => [...g.roster.values()].filter((r) => !r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid));
function ckDue(g, ch) {
  const cur = ckCur(g, ch);
  if (!cur) return aiModeOf(g, ch) === "none" || ckMembers(g).some((r) => !ckAllowed(g, r.uid, ch)); // (AI modes)
  if (aiNewVer(g, ch, cur)) return true;
  for (const [u, v] of ckOf(g, ch).access) if (v >= cur.v && !ckAllowed(g, u, ch)) return true;
  return false;
}
export function chanKeyWhy(srv, g, e, actor) {
  const m = e.m;
  if (!g.prot) return "the server isn't protected";
  const c = srv.channels.get(m.id);
  if (typeof m.id !== "string" || !c || c.plain) return "no such channel";
  if (!Number.isInteger(m.cv) || m.cv < 1 || !Array.isArray(m.w) || typeof m.epk !== "string" || !KID_RE.test(m.kid || "")) return "bad channel key event";
  if (!ckAllowed(g, actor, m.id)) return "can't see the channel";
  if (m.w.slice(0, 5000).some((w) => w && aiShut(g, w.u, m.id))) return "wraps the key to an AI member of a user-only channel"; // (AI modes)
  const cur = ckCur(g, m.id), v0 = cur ? cur.v : 0;
  if (m.rot) {
    if (m.cv !== v0 + 1) return "not the next channel key version";
    return (permsIn(g, actor, m.id) & P.MANAGE_CHANNELS) || ckDue(g, m.id) ? null : "no reason to change the channel key";
  }
  if (!cur || m.cv !== v0 || m.kid !== cur.kid) return "not the current channel key";
  return actor === g.owner || (ckOf(g, m.id).access.get(actor) ?? -1) >= v0 ? null : "doesn't have the channel key";
}
export function applyChanKeys(g, e) {
  const m = e.m, old = ckOf(g, m.id) || { vers: [], access: new Map() };
  const prev = m.prev && typeof m.prev.iv === "string" && typeof m.prev.ct === "string" ? { iv: m.prev.iv, ct: m.prev.ct } : null;
  const ck = { vers: m.rot ? [...old.vers, { v: m.cv, at: e.id, kid: m.kid, prev, ai: aiModeOf(g, m.id) }] : old.vers, access: new Map(old.access) }; // ai: (AI modes)
  for (const w of m.w.slice(0, 5000)) if (w && UID_RE.test(w.u)) ck.access.set(w.u, Math.max(ck.access.get(w.u) ?? -1, m.cv));
  g.ckeys.set(m.id, ck);
}

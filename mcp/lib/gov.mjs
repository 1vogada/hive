import { clean, UID_RE } from "../../src/shared/basics.js";
import {
  chanMgrPerms, checkOverride, nickScopeWhy, normOrder, normRole, normRoleList, SLOW_STEPS,
} from "../../src/shared/gov-rules.js";
import {
  aiModeOf, aiNewVer, aiShut, authPick, botMarkWhy, isBotIn, MOD_NEED, P, P_DEFAULT, permsIn, RID_RE, roleEndsWhy,
  rolePos, TIMEOUT_MAX, topPos,
} from "../../src/shared/governance.js";
import { ckAllowed, ckCur, ckDue, ckOf, KID_RE } from "../../src/shared/keys.js";
import { TTL_STEPS } from "../../src/shared/messages.js";
import { fail } from "./core.mjs";
import { nowSrv } from "./identity.mjs";

// ---------- governance: a port of app.js's replay ("server governance", "protected servers",
// "channel features: private channels and their keys"), minus what only draws the app ----------
// The server's state is a replay of its WHOLE settings log in row-id order. Each event is checked
// against the state just before it (authorize) and skipped when it fails. Channel rows are judged by the
// state as of their row id (authAt). Not ported (no effect on what this server reads or may do):
// the audit log, nicknames, server profile, custom emoji, invites' bookkeeping beyond revokes, and the
// detailed checks of forum/media channel fields (tags, sort order, icon, ...).
// The rules themselves (permissions, event kinds, what each event may do) are the app's own code, in src/shared/: this
// is the replay around them.
const CH_TYPES = new Set(["text", "forum", "media", "voice", "stage"]);
export const ttlOk = (v) => TTL_STEPS.includes(v);

export function govDefaults() {
  return {
    seen: 0, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { perms: P_DEFAULT }]]), roleOrder: [], memberRoles: new Map(), roleEnds: new Map(), bans: new Map(), admits: new Map(), roster: new Map(),
    welcome: { on: false, roles: [] }, pick: [], pickSince: 0, timeouts: new Map(), chans: new Map(), moved: new Map(),
    prot: null, epoch: 0, epochs: [], access: new Map(), maccess: new Map(), invites: new Map(), ckeys: new Map(), clears: new Map(), ignored: 0,
    botSelf: new Set(), botMark: new Map(), // AI members (AI modes)
    plugins: new Map(), // server plugins (app.js "server plugins"): id -> {on, perms, req}; listed, never run here
    botCfg: new Map(), // bot settings (app.js "bot settings"): bot uid -> {on, abl, cmd, ch, rate, word, direct, by, at, id}
    panic: null, // the panic button (src/server/panic.js)
    props: new Map(), // bots' proposals (app.js "bot approvals"): row id -> {id, by, at, acts, why, done}
  };
}
// --- permissions (permsIn, chanPerms: src/shared/governance.js)
// the state as of a row id: the latest permission snapshot before it (srv.g after the last one)
// at: the row's time (ms), for bans and roles that end; rowId null: now
export const authAt = (srv, rowId, at = rowId == null ? nowSrv() : null) => authPick(srv.g, srv.authHist, rowId, at);
export function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), roleEnds: new Map(g.roleEnds), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved),
    prot: !!g.prot, panic: g.panic, botSelf: new Set(g.botSelf), botMark: new Map(g.botMark), botCfg: new Map(g.botCfg) }; // (AI modes; bot settings)
}
// ---------- AI modes (the rules: src/shared/governance.js) ----------
// A channel's mode: "none" (user only: no AI member may read it; a protected server's encrypted channel without
// {k:"channel-settings", ai: "members"}), "members" (AI + users), "open" (plain), "legacy" (an unprotected
// server's encrypted channel: anyone with the link reads it, AI included). AI members: roster entries that ever
// said bot: true, and members marked with {k:"bot-mark", uid, on}. This MCP server is an AI member itself: it never
// reads or posts in a "none" channel, even with a key (aiRefuse).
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
// marked before_encryption in hive_read (rowPlain: src/shared/messages.js).
export function encWhy(srv, g, m, actor) {
  if (!g.prot) return "only in a protected server";
  const c = typeof m.id === "string" ? srv.channels.get(m.id) : null;
  if (!c) return "no such channel";
  if (!c.plain) return "the channel is encrypted already";
  if (m.ai !== "members" && m.ai !== "none") return "bad AI mode";
  return permsIn(g, actor, m.id) & P.MANAGE_CHANNELS ? null : "missing Manage channels";
}
// what hive_list_channels shows (and other code that answers in channels, e.g. a chat bot bridge): "none" | "members" | "open"
// (an unprotected server's encrypted channel counts as "members": anyone with its link reads it)
export function channelAi(srv, ch) { const m = aiModeOf(srv.g, typeof ch === "string" ? ch : ch.id); return m === "legacy" ? "members" : m; }
// the AI-mode rules in one object, for tools/demo-users.mjs and mcp/test.mjs (src/shared/'s: the code the app runs)
export const aiRules = { aiModeOf, aiShut, aiNewVer, isBotIn, botMarkWhy, chanMgrPerms, permsIn, ckDue, ckAllowed };
// every tool that reads or writes a channel: never in a user-only one
export function aiRefuse(srv, ch) {
  if (channelAi(srv, ch) === "none") fail(`#${ch.name} in "${srv.name || "this server"}" is a user-only channel: end-to-end encrypted for people only, no AI may read or post there. This MCP server doesn't touch it (someone with Manage channels can make it "AI + users" in Channel settings → AI).`);
}

// may I (this MCP server) do perm in channel ch, now?
export const iCan = (srv, perm, ch = null) => (permsIn(authAt(srv, null), srv.me, ch, nowSrv()) & perm) === perm;
export const catName = (n) => clean(n, 40) || "category";
export const inRoster = (srv, uid = srv.me) => { const r = srv.g.roster.get(uid); return !!r && !r.left; };

// --- checks (authorize and its helpers in app.js; the shared ones are in src/shared/gov-rules.js)
export function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "ban" && "until" in m && !(Number.isFinite(m.until) && m.until > at)) return "bad ban end";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  return null;
}
// channel settings and overrides (app.js checkChan; this server checks forum/media fields less closely, see above)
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
    const ew = roleEndsWhy(m, g.now ?? Date.now()); // roles that end
    if (ew) return ew;
    if (owner) return null;
    if (m.uid === g.owner) return "can't change the owner's roles";
    if (m.uid !== actor && topPos(g, m.uid) >= top) return "member isn't below them";
    const before = new Set(g.memberRoles.get(m.uid) || []), after = new Set(normRoleList(g, m.roles));
    for (const rid of new Set([...before, ...after])) {
      if (before.has(rid) === after.has(rid) && !(m.ends && rid in m.ends)) continue; // (a new end counts like giving it)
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

import { clean } from "../core/helpers.js";
import { UID_RE } from "../core/identity.js";
import { saveServers } from "../features/gifs.js";
import { modReason, P, P_ALL, P_DEFAULT, permsIn, RID_RE, rolePos, SELF_SAFE, selfable, topPos } from "./governance.js";
import { nameOf, rekeyState } from "./rekey.js";
import { applyProt } from "../protected/keys.js";
import { chanExtraPatch, chanExtraWhy } from "../channels/private.js";
import { applyChanKeys } from "../channels/keys.js";
import { warnApply } from "./warnings.js";
import { aiModeOf, aiShut } from "./ai-modes.js";
import { botCfgNorm, propApply } from "../bots/settings.js";
import { normImg, normProf } from "../people/profiles.js";
import { NICK_MAX } from "../people/nicknames.js";
import { ttlOk } from "../features/disappearing.js";
import { clearApply } from "../channels/clear.js";
import { encApply } from "../channels/encrypt.js";
import { cemoApply } from "./emoji.js";
import { splApply } from "../plugins/server-plugins.js";

// ---------- role picker: self-assignable roles (rules) ----------
// Admins (Manage roles) say which roles members may pick themselves, in groups:
//   {k:"role-pick", groups:[{id, name, one, roles:[rid]}]}   the whole list (it replaces the last one), ≤ RP_GROUPS
//   groups of ≤ RP_ROLES roles; one: true = "pick one" (picking a role drops the group's others). A role is in one
//   group at most. Every role must be pick-safe (rpSafe) and, unless the owner sends it, a role that joins or leaves
//   the list must be below the sender's top role.
// A member picks for themselves (no Manage roles needed): {k:"role-self", add:[rid], rm:[rid]}, signed by them.
// Accepted only while every role in it is pickable at that row (in a group, and pick-safe right then), the sender is
// in the roster (not left, kicked or banned) and not timed out, and add has at most one role of each pick-one group.
// Roles carrying anything beyond SELF_SAFE, or with a channel override that allows more than SELF_SAFE (Manage
// messages / threads somewhere), are never pickable: refused in role-pick, and a role that gets such a permission
// later stops being pickable (role-self refused) though the group still lists it.
// The welcome screen's older list (welcome.roles, {k:"self-roles"}) still works; while the welcome screen is on its
// roles that aren't in a group count as one more "pick any" group, id "welcome" (rpGroups).
// The rules here are pure (g, actor, m) functions; the MCP server has the same ones (mcp/lib/gov.mjs), and mcp/test.mjs runs both.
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
const rpNorm = (m) => m.groups.map((x) => ({ id: x.id, name: clean(x.name, 40) || "Roles", one: x.one === true, roles: [...x.roles] }));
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
function rsApply(g, actor, m) {
  const add = m.add ?? [], rm = new Set(m.rm ?? []);
  let mine = (g.memberRoles.get(actor) || []).filter((rid) => !rm.has(rid));
  for (const rid of add) {
    const x = rpGroupOf(g, rid);
    if (x && x.one) mine = mine.filter((o) => o === rid || !x.roles.includes(o) || !rpSafe(g, o)); // pick one: the group's other pickable roles go
    if (!mine.includes(rid)) mine.push(rid);
  }
  g.memberRoles.set(actor, normRoleList(g, mine));
}
// ---------- role picker rules end ----------
export const SLOW_STEPS = [0, 5, 10, 30, 60, 300, 900, 3600];
// Manage channels for a channel's settings and overrides (checkChan). An AI member has no permissions inside a user-only
// channel (aiShut), but it may still say who sees the channel and set its slowmode, timer and modes, judged by its server-wide
// Manage channels and the channel's overrides as if the channel weren't user only: none of that hands it the channel's key
// or a message. What decides whether AI may read it (ai, aiHelper) is judged as before, so it stays with people.
function chanMgrPerms(g, actor, m) {
  if (!aiShut(g, actor, m.id) || "ai" in m || "aiHelper" in m) return permsIn(g, actor, m.id);
  return permsIn({ ...g, botSelf: new Set(), botMark: new Map() }, actor, m.id);
}
export function checkChan(s, g, actor, m) {
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!(chanMgrPerms(g, actor, m) & P.MANAGE_CHANNELS)) return "missing Manage channels"; // (and View channel there)
  if (m.k === "channel-settings") {
    if ("slow" in m && !SLOW_STEPS.includes(m.slow)) return "bad slowmode";
    if ("ann" in m && typeof m.ann !== "boolean") return "bad channel type";
    if ("ttl" in m && !ttlOk(m.ttl)) return "bad disappearing-messages timer";
    return chanExtraWhy(s, g, actor, m); // private channels, forum/media, options (channel features)
  }
  return checkOverride(g, actor, m);
}
const OW_BITS = P.VIEW_CHANNEL | P.SEND | P.REACT | P.ATTACH | P.MANAGE_MESSAGES | P.MANAGE_THREADS;
export const OW_INFO = [[P.VIEW_CHANNEL, "View channel", "See the channel and its threads. Deny it for @everyone to make the channel private."], [P.SEND, "Send messages", "Post in the channel and start threads."], [P.REACT, "Add reactions", ""], [P.ATTACH, "Attach files", ""],
  [P.MANAGE_MESSAGES, "Manage messages", "Delete others' messages, pin."], [P.MANAGE_THREADS, "Manage threads", "Rename, close and reopen threads."]];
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
// g.chans entries are replaced, never changed in place (snapshots in authHist share them)
export function setChan(g, id, patch) { g.chans.set(id, { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() }, ...g.chans.get(id), ...patch }); }
export const chanOf = (a, id) => (a && a.chans && a.chans.get(id)) || null;
// {k:"nick", uid, nick}: who may change (or reset) whose nickname, judged at the event's row (nickWhy)
export function checkNick(g, actor, m) {
  if (!actor) return "unsigned";
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || (m.nick != null && typeof m.nick !== "string")) return "bad nickname";
  return nickWhy(g, actor, m.uid);
}
// null when actor may change uid's nickname, else why not. The same rule for the replay and the UI (mayNick,
// at = now). In a server nobody owns: your own only (old rules). Your own: Change nickname (owner and
// Administrators have it; a timeout or ban takes it away). Someone else's: never the owner's (unless you're the
// owner); Manage nicknames, and the member below your top role, or at it with nickSame, or above it with
// nickHigher on one of your roles that has Manage nicknames or Administrator. Administrator alone doesn't widen it.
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
// what actor's roles add to Manage nicknames: {same, higher} (the owner: both)
export function nickScope(g, actor) {
  if (actor === g.owner) return { same: true, higher: true };
  let same = false, higher = false;
  for (const rid of ["everyone", ...(g.memberRoles.get(actor) || [])]) {
    const r = g.roles.get(rid);
    if (r && (r.perms & (P.MANAGE_NICKNAMES | P.ADMIN))) { same = same || r.nickSame === true; higher = higher || r.nickHigher === true; }
  }
  return { same, higher };
}
// a role (or giving it) that widens nicknames beyond what actor has: refused (checkRoles)
const nickScopeWhy = (g, actor, r, old) => { const sc = nickScope(g, actor); return (r.nickSame && !(old && old.nickSame) && !sc.same) || (r.nickHigher && !(old && old.nickHigher) && !sc.higher) ? "can't grant nickname scopes they don't have" : null; };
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
    const fixed = g.roleOrder.length - top + 1; // their top role and everything above it stay put
    const next = normOrder(g, m.ids);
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
export function normRole(rid, m, old) {
  // View channels (bit 16) is newer than roles: an event without pv: 1 (older apps) keeps what the role had
  // (@everyone: on), so an older app saving a role can neither hide nor show channels
  const base = old ? old.perms : rid === "everyone" ? P_DEFAULT : 0;
  const keepView = base & P.VIEW_CHANNEL;
  const viewed = m.pv === 1 && Number.isInteger(m.perms);
  // Change nickname (bit 20) and the nickname scopes are newer still: likewise, without pn: 1 the role keeps its
  // bit 20 (@everyone: on) and its nickSame / nickHigher, so older apps saving a role change neither
  const named = m.pn === 1 && Number.isInteger(m.perms);
  const perms = ((Number.isInteger(m.perms) ? m.perms : old ? old.perms : 0) & P_ALL & ~(viewed ? 0 : P.VIEW_CHANNEL) & ~(named ? 0 : P.CHANGE_NICKNAME))
    | (viewed ? 0 : keepView) | (named ? 0 : base & P.CHANGE_NICKNAME);
  // the scopes only mean something on a role with Manage nicknames or Administrator: without either they're off
  const nm = !!(perms & (P.MANAGE_NICKNAMES | P.ADMIN));
  const nickSame = nm && (named ? m.nickSame === true : !!(old && old.nickSame)), nickHigher = nm && (named ? m.nickHigher === true : !!(old && old.nickHigher));
  if (rid === "everyone") return { id: "everyone", name: "@everyone", color: null, perms, hoist: false, mentionable: false, nickSame, nickHigher };
  return {
    id: rid, name: clean(m.name, 40).replace(/^@+/, "") || "new role",
    color: typeof m.color === "string" && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color.toLowerCase() : null,
    perms, hoist: m.hoist === true, mentionable: m.mentionable === true, nickSame, nickHigher,
  };
}
export function normOrder(g, ids) {
  const want = new Set(g.roleOrder), seen = new Set(), out = [];
  for (const id of [...(Array.isArray(ids) ? ids : []), ...g.roleOrder]) if (want.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}
export const normRoleList = (g, list) => [...new Set((Array.isArray(list) ? list : []).filter((r) => typeof r === "string" && r !== "everyone" && g.roles.has(r)))].slice(0, 50);
export function applyGov(s, e, actor) {
  const g = s.g, m = e.m;
  switch (m.k) {
    case "genesis":
      g.v2 = g.secured = true; g.owner = actor; g.securedAt = e.id;
      if (clean(m.name, 60)) { s.name = clean(m.name, 60); saveServers(); }
      break;
    case "claim": g.secured = true; g.owner = actor; g.securedAt = e.id; break;
    // exOwner (ownerTakeover): the old owner, when they made the new owner's token (protTransfer). Not
    // after a handover to my account's identity: same person, its token wrap comes after (ownerKeyToMe)
    case "owner": g.exOwner = g.oFrom.get(m.uid) === g.owner ? g.owner : null; g.owner = m.uid; break;
    case "delete-server": g.deleted = true; break;
    case "server-profile": {
      const old = g.profile, has = (k) => Object.prototype.hasOwnProperty.call(m, k);
      g.profile = { desc: has("desc") ? String(m.desc ?? "").slice(0, 1000) : old.desc || "", icon: has("icon") ? normImg(m.icon) : old.icon || null, banner: has("banner") ? normImg(m.banner) : old.banner || null };
      break;
    }
    case "nick": { const n = clean(m.nick, NICK_MAX); if (n) g.nicks.set(m.uid, n); else g.nicks.delete(m.uid); break; }
    case "kick": case "ban": {
      const old = g.roster.get(m.uid) || { uid: m.uid, name: nameOf(s, m.uid), joined: null };
      const why = { id: e.id, at: e.at, by: actor, reason: modReason(m), e: g.epoch }; // e: the key version they had
      g.roster.set(m.uid, { ...old, left: true, kicked: m.k === "kick" ? why : old.kicked || null });
      if (m.k === "ban") g.bans.set(m.uid, { ...why, name: old.name });
      break;
    }
    case "unban": g.bans.delete(m.uid); break;
    case "welcome":
      g.welcome = { on: m.on, rules: String(m.rules ?? "").replace(/\r/g, "").trim().slice(0, 2000), roles: [...new Set(m.roles)], since: m.on ? (g.welcome.on ? g.welcome.since : e.id) : 0 };
      break;
    case "self-roles": {
      const want = new Set(m.roles.filter((rid) => typeof rid === "string" && selfable(g, rid)));
      const keep = (g.memberRoles.get(actor) || []).filter((rid) => !g.welcome.roles.includes(rid));
      g.memberRoles.set(actor, normRoleList(g, [...keep, ...want]));
      break;
    }
    case "role-pick": g.pick = rpNorm(m); if (!g.pickSince && g.pick.length) g.pickSince = e.id; break; // (role picker)
    case "role-self": rsApply(g, actor, m); break;
    case "channel-perms": {
      const old = chanOf(g, m.id), ow = { r: new Map(old ? old.ow.r : []), m: new Map(old ? old.ow.m : []) }, map = m.t === "r" ? ow.r : ow.m;
      if (m.a || m.d) map.set(m.tid, [m.a, m.d]); else map.delete(m.tid);
      setChan(g, m.id, { ow });
      break;
    }
    case "channel-settings": {
      const patch = {}, ai0 = aiModeOf(g, m.id);
      if ("slow" in m) patch.slow = m.slow;
      if ("ann" in m) patch.ann = m.ann;
      chanExtraPatch(m, patch); // channel features
      if ("ttl" in m) {
        patch.ttl = m.ttl;
        const was = (chanOf(g, m.id) || {}).ttl || 0;
        if (was !== m.ttl) g.ttlLog.push({ ch: m.id, id: e.id, at: e.at, by: actor, n: clean(m.n, 30) || "someone", ttl: m.ttl, was });
      }
      setChan(g, m.id, patch);
      if (aiModeOf(g, m.id) !== ai0) setChan(g, m.id, { aiAt: e.id, aiBy: actor }); // the mode changed here: everyone sees the AI notice again (AI modes)
      break;
    }
    case "timeout":
      if (m.until > Date.parse(e.at)) g.timeouts.set(m.uid, { until: m.until, by: actor, reason: modReason(m), at: e.at });
      else g.timeouts.delete(m.uid);
      break;
    case "warn": case "unwarn": warnApply(s, e, actor); break; // (warnings)
    case "role": {
      const old = g.roles.get(m.rid);
      g.roles.set(m.rid, normRole(m.rid, m, old));
      if (!old) g.roleOrder.push(m.rid); // new roles start at the bottom, just above @everyone
      break;
    }
    case "role-delete":
      g.roles.delete(m.rid);
      g.roleOrder = g.roleOrder.filter((x) => x !== m.rid);
      for (const [u, l] of g.memberRoles) if (l.includes(m.rid)) g.memberRoles.set(u, l.filter((x) => x !== m.rid));
      break;
    case "role-order": g.roleOrder = normOrder(g, m.ids); break;
    case "member-roles": g.memberRoles.set(m.uid, normRoleList(g, m.roles)); break;
    case "member": case "profile": {
      // (a rejoin after a kick clears the kick: kicked isn't carried over)
      // profile fields (av, bn, ac, about, pr, sav) a row leaves out stay as they were: older clients
      // only send the name. joinedId: the row of the latest (re)join (welcome screen, kicks)
      const old = g.roster.get(actor), back = !old || old.left;
      g.roster.set(actor, { uid: actor, name: clean(m.name, 30) || clean(m.n, 30) || "someone", joined: old && old.joined ? old.joined : e.at,
        joinedId: back ? e.id : old.joinedId, left: false, kicked: null, ...normProf(m, old || {}) });
      if (m.bot === true) g.botSelf.add(actor); // once an AI member, always one here: a later profile without bot doesn't undo it (AI modes)
      break;
    }
    case "bot-mark": if (m.on) g.botMark.set(m.uid, actor); else g.botMark.delete(m.uid); break; // (AI modes)
    case "bot-config": g.botCfg.set(m.uid, { ...botCfgNorm(m), by: actor, at: e.at, id: e.id }); break; // (bot settings)
    case "bot-proposal": case "bot-proposal-done": propApply(g, e, actor); break; // (bot approvals)
    case "leave": { const old = g.roster.get(actor); if (old) g.roster.set(actor, { ...old, left: true }); break; }
    case "rekey": rekeyState(g, actor, e.rk); break;
    case "protect": case "keys": case "invite": case "invite-revoke": case "join-deny": applyProt(g, e, actor); break;
    case "chan-keys": applyChanKeys(g, e, actor); break;
    case "channel-clear": clearApply(g, e, actor); break; // (clearing a channel)
    case "channel-encrypt": encApply(s, g, e, actor); break; // (encrypting an open channel)
    case "emoji": case "emoji-delete": cemoApply(g, e, actor); break; // (custom server emoji)
    case "server-plugin": splApply(s, g, e, actor); break; // (plugins)
  }
}

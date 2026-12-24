import { clean, UID_RE } from "./basics.js";
import { aiShut, P, P_ALL, P_DEFAULT, permsIn, rolePos, topPos } from "./governance.js";

// ---------- shared rules: settings events ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// The rules govWhy (gov-check.js) checks settings events against, pure (g, actor, m) functions, and how roles are
// normalized when applyGov (src/server/gov-apply.js) applies them.

// --- role picker: self-assignable roles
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
export const rpGroupOf = (g, rid) => rpGroups(g).find((x) => x.roles.includes(rid)) || null;
export const rpPickable = (g, rid) => !!rpGroupOf(g, rid) && rpSafe(g, rid);
// --- invites that give a role (docs/invites.md)
// {k:"invite", …, role?: rid, label?: text}: whoever is let in with it for the first time (or again, after leaving) gets
// the role with the "keys" event that lets them in. Every member can read the open invites in the settings log and any
// member's app lets people in, so only roles that are safe for anyone to have (rpSafe, like self-assignable ones), and
// only from someone who may give that role.
export const INV_LABEL = 40;
export const invRoleable = (g, actor, rid) => g.roles.has(rid) && rid !== "everyone" && rpSafe(g, rid) && !!(permsIn(g, actor) & P.MANAGE_ROLES)
  && (actor === g.owner || (rolePos(g, rid) < topPos(g, actor) && !(g.roles.get(rid).perms & ~permsIn(g, actor))));
export function invExtraWhy(g, actor, m) {
  if (m.label != null && typeof m.label !== "string") return "bad invite label";
  return m.role == null || (typeof m.role === "string" && invRoleable(g, actor, m.role)) ? null : "can't give that role with an invite";
}
export const invExtra = (m) => ({ role: m.role || null, label: clean(m.label, INV_LABEL) });
// a "keys" event's admit {u, inv} (at: its time): true when u got a role from the invite. used: how many it let in before
export function invRoleGive(g, a, used, at) {
  const inv = g.invites.get(a.inv), r = g.roster.get(a.u), had = g.memberRoles.get(a.u) || [];
  if (!inv || !inv.role || inv.revoked || (inv.exp && at > inv.exp + INV_GRACE) || (inv.max && used >= inv.max)) return false;
  if ((r && !r.left) || a.u === g.owner || g.bans.has(a.u) || !g.roles.has(inv.role) || !rpSafe(g, inv.role) || had.includes(inv.role)) return false;
  g.memberRoles.set(a.u, normRoleList(g, [...had, inv.role]));
  return true;
}
export const INV_GRACE = 7 * 864e5; // a request made in time may be answered later, when someone is online
// why an invite lets nobody new in any more, "" while it still does. (It stays in the settings log for good: there can be many
// that ended.) used: how often it was opened, as far as the database said
export const invEnded = (g, inv, now, used = 0) => (inv.revoked ? "Revoked" : inv.exp && inv.exp <= now ? "Expired" : inv.max && Math.max(used, (g.admits.get(inv.id) || new Set()).size) >= inv.max ? "Used up" : "");
// a ban in a protected server ends every invite there is: its own event says so ({k:"ban", …, inv: true}), so for every Hive they are over
// the moment it counts, whoever did it and whatever became of the rest. (Every member can read the links in the settings log: whoever is
// banned could come straight back with one, as someone new.) cut: that event; the database hears of them next (shutOut)
export function invitesEnd(g, m, id) {
  if (m.inv === true && g.prot) for (const [k, inv] of g.invites) if (!inv.revoked) g.invites.set(k, { ...inv, revoked: true, cut: id });
}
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
// a received rp field: {g: group id | "*"}, else null
export const cleanRp = (x) => (x && typeof x === "object" && typeof x.g === "string" && (x.g === "*" || x.g === "welcome" || RP_GID.test(x.g)) ? { g: x.g } : null);
// the welcome screen's self-assignable roles ({k:"welcome"}, {k:"self-roles"})
export const SELF_SAFE = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME; // what a self-assignable role may carry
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

// --- channels: settings and overrides
export const SLOW_STEPS = [0, 5, 10, 30, 60, 300, 900, 3600];
// Manage channels for a channel's settings and overrides (checkChan). An AI member has no permissions inside a user-only
// channel (aiShut), but it may still say who sees the channel and set its slowmode, timer and modes, judged by its server-wide
// Manage channels and the channel's overrides as if the channel weren't user only: none of that hands it the channel's key
// or a message. What decides whether AI may read it (ai, aiHelper) is judged as before, so it stays with people.
export function chanMgrPerms(g, actor, m) {
  if (!aiShut(g, actor, m.id) || "ai" in m || "aiHelper" in m) return permsIn(g, actor, m.id);
  return permsIn({ ...g, botSelf: new Set(), botMark: new Map() }, actor, m.id);
}
export const OW_BITS = P.VIEW_CHANNEL | P.SEND | P.REACT | P.ATTACH | P.MANAGE_MESSAGES | P.MANAGE_THREADS;
export function checkOverride(g, actor, m) {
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
// the order of channels and categories: the preferred one first (existing ids only, no doubles), then everything else in creation order
export function orderIds(pref, created, exists) {
  const seen = new Set(), out = [];
  for (const id of [...(pref || []), ...created]) if (exists(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

// --- nicknames
export const NICK_MAX = 32;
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
export const nickScopeWhy = (g, actor, r, old) => { const sc = nickScope(g, actor); return (r.nickSame && !(old && old.nickSame) && !sc.same) || (r.nickHigher && !(old && old.nickHigher) && !sc.higher) ? "can't grant nickname scopes they don't have" : null; };

// --- roles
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

// --- the panic button (src/server/panic.js): {k:"server-setting", key:"panic", value:"on"|"off"}, Manage server, owned
// servers. While it's on (g.panic): nobody new gets in, one message per PANIC_SLOW seconds in every channel and thread,
// and no links, except from the people who sort it out (panicFree).
export const PANIC_SLOW = 30;
// an authorized settings event: the button's new state, true when it changed something
export function panicApply(g, e, actor, dm) {
  const m = e.m;
  if (m.k !== "server-setting" || m.key !== "panic" || !g.secured || dm || (m.value !== "on" && m.value !== "off")) return false;
  if (!g.panic === (m.value === "off")) return false;
  g.panic = m.value === "on" ? { id: e.id, at: e.at, by: actor } : null;
  return true;
}
export const panicFree = (a, uid, ch) => uid === a.owner || !!(permsIn(a, uid, ch) & (P.MANAGE_MESSAGES | P.MANAGE_CHANNELS | P.MANAGE_SERVER | P.KICK | P.BAN | P.TIMEOUT));
// a join while it's on: someone who isn't in the roster (or left) doesn't get in it
export const panicJoinNo = (g, k, uid) => k === "member" && !!g.panic && (!g.roster.has(uid) || g.roster.get(uid).left);
// a link anywhere in what an event says (its text, a poll, a forwarded message; a file's name doesn't count)
export const hasLink = (p) => /https?:\/\/|\bwww\.[a-z0-9-]/i.test(JSON.stringify({ ...p, f: undefined, sig: undefined, pk: undefined }));
// may uid not say p in this channel, as of state a? (its link)
export const panicLinkNo = (a, uid, ch, p) => !!a.panic && a.secured && !panicFree(a, uid, ch) && hasLink(p);

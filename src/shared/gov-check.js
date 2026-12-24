import { clean, fitsRe, UID_RE } from "./basics.js";
import {
  botMarkWhy, CHAN_KINDS, CLAIM_CHECKED, CLAIM_WAIT, helperOnly, LOCKED_KINDS, META_NEED, MOD_KINDS, MOD_NEED, P,
  permsIn, RID_RE, roleEndsWhy, rolePos, SELF_KINDS, TIMEOUT_MAX, topPos,
} from "./governance.js";
import {
  chanMgrPerms, chanOf, checkNick, checkOverride, checkWelcome, nickScopeWhy, normOrder, normRole, normRoleList,
  panicJoinNo, rpWhy, rsWhy, setChan, SLOW_STEPS,
} from "./gov-rules.js";
import { chanKeyWhy, PROT_KINDS, protLayerWhy, protWhy } from "./keys.js";
import { oneEmoji, TTL_STEPS, ttlOnly } from "./messages.js";
import { botCfgWhy, botGovWhy, propDoneWhy, propWhy } from "./bots.js";

// ---------- shared rules: which settings events count ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// A server is what its settings log makes of it: every Hive goes through the log in row order and leaves out what may not happen. If one
// takes an event that another refuses, they have different members, channels and keys from there on. So an event is judged here as a
// whole, for the app (authorize, src/server/governance.js) and the MCP server (mcp/lib/replay.mjs), also the fields that only one of them
// reads. What the events are: src/server/governance.js.

// can v be made into text? A changed app can send something that can't ({toString: null}): a Hive that reads it breaks off there, and the
// event is left out. So it is here, for whoever doesn't read it
export const textOk = (v) => { try { clean(v, 1); return true; } catch { return false; } };
// null when the event may happen, else why not. s: {g, channels, pid, dm}; own: what the app says about the kinds only it knows (a DM's
// keys, the server's emoji and sounds: kind → (s, g, m, actor) => why); ttlOk: is it a channel's timer (the demo has one more)
export function govWhy(s, e, actor, own = {}, ttlOk = (v) => TTL_STEPS.includes(v)) {
  const g = s.g, m = e.m, k = m.k;
  if (g.deleted) return "server deleted";
  if (e.ver.why && e.ver.why !== "unsigned") return "signature " + e.ver.why; // forged, replayed or stale: never
  const lw = protLayerWhy(g, e); // protected servers: the right key layer, through the gate, no old keys
  if (lw) return lw;
  // a 1-on-1 DM has no owner, ever: otherwise the other person could claim it (or open it with a genesis) and then
  // delete my messages, ban me or delete the conversation on my screen
  const dm1 = !!(s.dm && s.dm.kind === "dm");
  if (dm1 && (k === "genesis" || k === "claim")) return "nobody owns a direct message";
  if (k === "dm-key") return own[k] ? own[k](s, g, m, actor) : "only in a direct message"; // (a DM's changing keys)
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (actor && g.moved.has(actor)) return "this key was replaced by a newer one";
  const bw = botGovWhy(g, actor, m); // a bot: management only through a person, or with "Apply without approval" (bot approvals)
  if (bw) return bw;
  if (k === "rekey") return rekeyWhy(g, e, actor);
  if (k === "nick") return checkNick(g, actor, m);
  if (k === "channel-clear") return clearWhy(s, g, m, actor); // also in a server nobody owns (clearing a channel)
  if (k === "emoji" || k === "emoji-delete" || k === "sound" || k === "sound-delete") // also in a server nobody owns (custom server emoji, the soundboard)
    return own[k] ? own[k](s, g, m, actor) : !actor ? "unsigned" : permsIn(g, actor) & P.MANAGE_EMOJI ? null : "missing Manage emoji and sounds";
  if (k === "server-plugin") return splWhy(s, g, m, actor); // owned servers only (plugins, "server plugins")
  if ((k === "member" || k === "profile") && !(textOk(m.name) && (clean(m.name, 30) || textOk(m.n)) && textOk(m.pr))) return "bad profile";
  if (k === "server-profile" && !textOk(m.desc)) return "bad description";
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
    if (k === "channel-settings" && ttlOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !s.channels.has(m.id) ? "no such channel" : ttlWhy(g, m, ttlOk);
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
  if (CHAN_KINDS.has(k)) return checkChan(s, g, actor, m, ttlOk);
  if (LOCKED_KINDS.has(k)) return checkRoles(g, actor, m);
  return (permsIn(g, actor) & (META_NEED[k] ?? P.MANAGE_SERVER)) ? null : "missing permission";
}

// --- moderation
// kick / ban / unban / timeout / warn / unwarn: the permission (warnings: any one of the three), and (but unban) a
// target below the actor
export function checkMod(g, actor, m, at) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (!(permsIn(g, actor) & MOD_NEED[m.k])) return "missing permission";
  if (m.k === "unban") return g.bans.has(m.uid) ? null : "not banned";
  if (m.uid === actor) return "can't do that to themselves";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (m.k === "ban" && "until" in m && !(Number.isFinite(m.until) && m.until > at)) return "bad ban end";
  if (m.k === "timeout" && (typeof m.until !== "number" || !(m.until <= at + TIMEOUT_MAX))) return "bad timeout";
  if (m.k === "warn" || m.k === "unwarn") return warnWhy(g, m); // (warnings)
  return (m.k === "timeout" && !(m.until > at)) || textOk(m.reason) ? null : "bad reason"; // (a timeout taken away has none to read)
}
export const modReason = (m) => clean(m.reason, 200);
// warnings (src/server/warnings.js)
export const WARN_REASON = 300, WARN_KEEP = 100; // per member: the newest WARN_KEEP stay
export const warnFind = (g, uid, wid) => ((g && g.warns.get(uid)) || []).find((w) => w.wid === wid) || null;
export function warnWhy(g, m) {
  if (m.reason != null && typeof m.reason !== "string") return "bad reason";
  if (m.k === "warn") return typeof m.wid === "string" && RID_RE.test(m.wid) && !warnFind(g, m.uid, m.wid) ? null : "bad warning id";
  const l = g.warns.get(m.uid) || [];
  if (m.wid === "*") return l.length ? null : "no warnings to remove";
  return warnFind(g, m.uid, m.wid) ? null : "no such warning";
}
// applyGov's part: the member's list after it
export function warnSet(g, e, actor) {
  const m = e.m, l = (g.warns.get(m.uid) || []).slice();
  if (m.k === "warn") {
    l.push({ wid: m.wid, by: actor, at: e.at, id: e.id, reason: clean(m.reason, WARN_REASON) });
    if (l.length > WARN_KEEP) l.splice(0, l.length - WARN_KEEP);
  } else if (m.wid === "*") l.length = 0;
  else l.splice(l.findIndex((w) => w.wid === m.wid), 1);
  if (l.length) g.warns.set(m.uid, l); else g.warns.delete(m.uid);
}

// --- roles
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

// --- channels
export function checkChan(s, g, actor, m, ttlOk) {
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!(chanMgrPerms(g, actor, m) & P.MANAGE_CHANNELS)) return "missing Manage channels"; // (and View channel there)
  if (m.k === "channel-settings") {
    if ("slow" in m && !SLOW_STEPS.includes(m.slow)) return "bad slowmode";
    if ("ann" in m && typeof m.ann !== "boolean") return "bad channel type";
    return ("ttl" in m && ttlWhy(g, m, ttlOk)) || chanExtraWhy(s, g, actor, m); // private channels, forum/media, options (channel features)
  }
  return checkOverride(g, actor, m);
}
// who set a timer is kept with the change, so its name has to be text
export const ttlWhy = (g, m, ttlOk) => (!ttlOk(m.ttl) ? "bad disappearing-messages timer" : m.ttl === ((chanOf(g, m.id) || {}).ttl || 0) || textOk(m.n) ? null : "bad name");
export const CH_KINDS = ["text", "forum", "media", "voice", "stage"]; // (src/channels/forums.js CH_TYPES)
export const ARCH_STEPS = [0, 3600, 86400, 259200, 604800]; // threads close after that long without a message (src/channels/options.js)
export const SPK_MAX = 25; // a stage's speakers (src/calls/stage.js)
export const TAG_ID = /^[A-Za-z0-9_-]{1,16}$/;
// a channel's tags, or null when they're bad
export function normTags(list) {
  if (!Array.isArray(list) || list.length > 20) return null;
  const out = [], ids = new Set();
  for (const x of list) {
    if (!x || typeof x !== "object" || !TAG_ID.test(x.id || "") || ids.has(x.id)) return null;
    const n = clean(x.n, 24);
    if (!n) return null;
    ids.add(x.id);
    out.push({ id: x.id, n, e: x.e ? oneEmoji(x.e) : null });
  }
  return out;
}
// channel-settings fields of the channel features: what's wrong with them (null: fine)
//   minRole: rid | null     private channels (src/channels/private.js)
//   tslow: seconds          slowmode of the channel's threads (SLOW_STEPS)
//   sx: [rid]               roles exempt from the channel's slowmodes (besides Manage messages / channels)
export function chanExtraWhy(s, g, actor, m) {
  if ("minRole" in m) {
    if (m.minRole !== null && (typeof m.minRole !== "string" || m.minRole === "everyone" || !g.roles.has(m.minRole))) return "bad minimum role";
    if (m.minRole && actor !== g.owner && rolePos(g, m.minRole) > topPos(g, actor)) return "minimum role is above theirs";
  }
  if ("tslow" in m && !SLOW_STEPS.includes(m.tslow)) return "bad thread slowmode";
  if ("sx" in m && (!Array.isArray(m.sx) || m.sx.length > 25 || m.sx.some((r) => typeof r !== "string" || r === "everyone" || !g.roles.has(r)))) return "bad exempt roles";
  if ("type" in m && !CH_KINDS.includes(String(m.type))) return "bad channel type";
  if ("tags" in m && !normTags(m.tags)) return "bad tags";
  if ("fsort" in m && m.fsort !== "latest" && m.fsort !== "created") return "bad sort order";
  if ("nsfw" in m && typeof m.nsfw !== "boolean") return "bad age restriction";
  if ("icon" in m && m.icon !== null && (typeof m.icon !== "string" || oneEmoji(m.icon) !== m.icon)) return "bad icon";
  if ("arch" in m && !ARCH_STEPS.includes(m.arch)) return "bad auto-archive";
  if ("notif" in m && m.notif !== null && !["all", "mentions", "none"].includes(m.notif)) return "bad notification level";
  if ("desc" in m && (typeof m.desc !== "string" || m.desc.length > 1000)) return "bad description";
  if ("guide" in m && (typeof m.guide !== "string" || m.guide.length > 2000)) return "bad guidelines";
  if ("issues" in m && typeof m.issues !== "boolean") return "bad issue mode"; // (issue mode)
  if ("issueTriage" in m && m.issueTriage !== null && m.issueTriage !== "everyone") return "bad issue triage";
  if ("spk" in m && (!m.spk || typeof m.spk !== "object" || !fitsRe(UID_RE, m.spk.uid) || typeof m.spk.on !== "boolean" || (m.spk.on && ((chanOf(g, m.id) || {}).spk || []).length >= SPK_MAX))) return "bad speaker"; // (a stage's speakers: calls/stage.js)
  const aw = aiSettingWhy(s, g, m); // (AI modes)
  if (aw) return aw;
  return null;
}
// ...and how they change the channel (g.chans entry)
export function chanExtraPatch(m, patch, old) {
  if ("minRole" in m) patch.minRole = m.minRole || null;
  if ("tslow" in m) patch.tslow = m.tslow;
  if ("sx" in m) patch.sx = [...new Set(m.sx)];
  if ("type" in m) patch.type = m.type;
  if ("tags" in m) patch.tags = normTags(m.tags);
  if ("fsort" in m) patch.fsort = m.fsort;
  if ("nsfw" in m) patch.nsfw = m.nsfw;
  if ("icon" in m) patch.icon = m.icon || null;
  if ("arch" in m) patch.arch = m.arch;
  if ("notif" in m) patch.notif = m.notif || null;
  if ("desc" in m) patch.desc = m.desc.replace(/\r/g, "").trim();
  if ("guide" in m) patch.guide = m.guide.replace(/\r/g, "").trim();
  if ("issues" in m) patch.issues = m.issues; // (issue mode)
  if ("issueTriage" in m) patch.issueTriage = m.issueTriage || null;
  if ("spk" in m) patch.spk = [...(old.spk || []).filter((u) => u !== m.spk.uid), ...(m.spk.on ? [m.spk.uid] : [])];
  if ("ai" in m) patch.ai = m.ai; // (AI modes)
  if ("aiHelper" in m) patch.aiHelper = m.aiHelper;
}
// chanExtraWhy's part
export function aiSettingWhy(s, g, m) {
  if ("ai" in m) {
    if (m.ai !== "none" && m.ai !== "members") return "bad AI mode";
    const c = s.channels.get(m.id);
    if (!c || c.plain) return "a channel that isn't encrypted is open to everyone";
    if (g.dm) return "no AI modes in direct messages";
    if (m.ai === "none" && !g.prot) return "user-only channels need a protected server";
  }
  if ("aiHelper" in m && typeof m.aiHelper !== "boolean") return "bad AI helper setting";
  return null;
}
// {k:"channel-clear"} (src/channels/clear.js)
export function clearWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!Number.isSafeInteger(m.upto) || m.upto < 1) return "bad clear";
  if (!g.secured) return null; // nobody owns the server: anyone (signed), like the other channel settings there
  if (g.bans.has(actor)) return "banned";
  return permsIn(g, actor, m.id) & P.MANAGE_MESSAGES ? null : "missing Manage messages";
}
// {k:"channel-encrypt"} (src/channels/encrypt.js)
export function encWhy(s, g, m, actor) {
  if (s.dm) return "not in direct messages";
  if (!g.prot) return "only in a protected server";
  const c = typeof m.id === "string" ? s.channels.get(m.id) : null;
  if (!c) return "no such channel";
  if (!c.plain) return "the channel is encrypted already";
  if (m.ai !== "members" && m.ai !== "none") return "bad AI mode";
  return permsIn(g, actor, m.id) & P.MANAGE_CHANNELS ? null : "missing Manage channels";
}

// --- rekeys: the same person under a new key
// is uid already somebody in this server? (then a rekey may not take it over)
export function uidKnown(g, uid) {
  if (g.roster.has(uid) || g.memberRoles.has(uid) || g.owner === uid || g.moved.has(uid) || (g.bans && g.bans.has(uid)) || g.nicks.has(uid) || g.timeouts.has(uid) || g.warns.has(uid)) return true;
  for (const to of g.moved.values()) if (to === uid) return true;
  return false;
}
export function rekeyWhy(g, e, actor) {
  if (!actor) return "unsigned";
  const rk = e.rk;
  if (!rk || !rk.ok) return "the new key didn't sign it";
  if (rk.uid === actor) return "same key";
  if (uidKnown(g, rk.uid)) return "the new key is already in this server";
  return null;
}
// moves everything the server knows per uid; per-uid state added later (timeouts, member
// overrides, ...) belongs here too
export function rekeyState(g, from, rk) {
  const to = rk.uid;
  g.moved.set(from, to);
  const r = g.roster.get(from);
  // not the old ECDH key: keys wrapped to it would only open on the device that moved, not on the new
  // identity's others. No key until the new identity's profile event brings its own (rosterSync).
  // nameId, profId 0: what the old key said is no news about the new one (rosterLearn)
  if (r) { g.roster.delete(from); g.roster.set(to, { ...r, uid: to, ek: null, nameId: 0, profId: 0 }); }
  const roles = g.memberRoles.get(from);
  if (roles) { g.memberRoles.delete(from); g.memberRoles.set(to, roles); }
  if (g.roleEnds.has(from)) { g.roleEnds.set(to, g.roleEnds.get(from)); g.roleEnds.delete(from); }
  if (g.owner === from) g.owner = to;
  if (g.bans && g.bans.has(from)) g.bans.set(to, g.bans.get(from)); // the old uid stays banned too
  // profile fields ride on the roster entry (moved above); nickname, timeout, member overrides:
  if (g.nicks.has(from)) { g.nicks.set(to, g.nicks.get(from)); g.nicks.delete(from); }
  if (g.timeouts.has(from)) g.timeouts.set(to, g.timeouts.get(from)); // the old uid has no permissions anyway
  if (g.warns.has(from)) { g.warns.set(to, g.warns.get(from)); g.warns.delete(from); } // (warnings)
  for (const [id, c] of g.chans) if (c.ow.m.has(from)) {
    const m = new Map(c.ow.m);
    m.set(to, m.get(from)); m.delete(from);
    setChan(g, id, { ow: { r: c.ow.r, m } });
  }
  for (const ck of g.ckeys.values()) if (ck.access.has(from)) { ck.access.set(to, Math.max(ck.access.get(to) ?? -1, ck.access.get(from))); ck.access.delete(from); } // private channels' keys
  if (g.botSelf.has(from)) g.botSelf.add(to); // an AI member stays one under its new key (AI modes)
  if (g.botCfg.has(from)) { g.botCfg.set(to, g.botCfg.get(from)); g.botCfg.delete(from); } // and keeps its bot settings (bot settings)
  if (g.botMark.has(from)) g.botMark.set(to, g.botMark.get(from));
  if (g.badgeOf && g.badgeOf.has(from)) { g.badgeOf.set(to, [...new Set([...(g.badgeOf.get(to) || []), ...g.badgeOf.get(from)])]); g.badgeOf.delete(from); } // (badges)
}

// --- server plugins (src/plugins/server-plugins.js)
export const SPL_PERM = /^[a-z]+(:[a-z]+){0,3}$/;
export function splWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (!g.secured) return "nobody owns the server yet";
  if (!(permsIn(g, actor) & P.MANAGE_PLUGINS)) return "missing Manage plugins";
  if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(m.id)) return "bad plugin id";
  if (typeof m.on !== "boolean") return "bad on/off";
  if (!Array.isArray(m.perms) || m.perms.length > 30 || !m.perms.every((p) => typeof p === "string" && p.length <= 40 && SPL_PERM.test(p))) return "bad permission list";
  if ("code" in m) return "plugins with their own code aren't supported yet (only plugins that come with Hive)";
  return null;
}

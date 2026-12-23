import { clean, cleanAny, UID_RE } from "../shared/basics.js";
import { aiModeOf, P, permsIn, RID_RE, roleEndsSet, roleEndsWhy, rolePos, topPos } from "../shared/governance.js";
import {
  chanMgrPerms, chanOf, checkOverride, nickScopeWhy, normOrder, normRole, normRoleList, rpNorm, rsApply, selfable,
  setChan, SLOW_STEPS,
} from "../shared/gov-rules.js";
import { botCfgNorm, propApply } from "../shared/bots.js";
import { saveServers } from "../features/gifs.js";
import { modReason } from "./governance.js";
import { nameOf, rekeyState } from "./rekey.js";
import { applyProt } from "../protected/keys.js";
import { chanExtraPatch, chanExtraWhy } from "../channels/private.js";
import { applyChanKeys } from "../channels/keys.js";
import { warnApply } from "./warnings.js";
import { baKeep } from "../bots/approvals.js";
import { normImg, normProf, sameProf } from "../people/profiles.js";
import { NICK_MAX } from "../people/nicknames.js";
import { ttlOk } from "../features/disappearing.js";
import { clearApply } from "../channels/clear.js";
import { encApply } from "../channels/encrypt.js";
import { cemoApply } from "./emoji.js";
import { sndApply } from "./sounds.js";
import { splApply } from "../plugins/server-plugins.js";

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
export const OW_INFO = [[P.VIEW_CHANNEL, "View channel", "See the channel and its threads. Deny it for @everyone to make the channel private."], [P.SEND, "Send messages", "Post in the channel and start threads."], [P.REACT, "Add reactions", ""], [P.ATTACH, "Attach files", ""],
  [P.MANAGE_MESSAGES, "Manage messages", "Delete others' messages, pin."], [P.MANAGE_THREADS, "Manage threads", "Rename, close and reopen threads."]];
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
export function applyGov(s, e, actor) {
  const g = s.g, m = e.m;
  switch (m.k) {
    case "genesis": {
      g.v2 = g.secured = true; g.owner = actor; g.securedAt = e.id;
      const n = cleanAny(m.name, 60);
      if (n) { s.name = n; saveServers(); }
      break;
    }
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
      if (m.k === "ban") g.bans.set(m.uid, { ...why, name: old.name, ...(m.until ? { until: m.until } : {}) });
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
      roleEndsSet(g, actor);
      break;
    }
    case "role-pick": g.pick = rpNorm(m); if (!g.pickSince && g.pick.length) g.pickSince = e.id; break; // (role picker)
    case "role-self": rsApply(g, actor, m); roleEndsSet(g, actor); break;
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
      chanExtraPatch(m, patch, chanOf(g, m.id) || {}); // channel features
      if ("ttl" in m) {
        patch.ttl = m.ttl;
        const was = (chanOf(g, m.id) || {}).ttl || 0; // (clean, not metaName: with a name that isn't text no Hive ever applied a new timer, so none does)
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
      for (const [u, l] of g.memberRoles) if (l.includes(m.rid)) { g.memberRoles.set(u, l.filter((x) => x !== m.rid)); roleEndsSet(g, u); }
      break;
    case "role-order": g.roleOrder = normOrder(g, m.ids); break;
    case "member-roles": g.memberRoles.set(m.uid, normRoleList(g, m.roles)); roleEndsSet(g, m.uid, m.ends); break;
    case "member": case "profile": {
      // (a rejoin after a kick clears the kick: kicked isn't carried over)
      // profile fields (av, bn, ac, about, pr, sav) a row leaves out stay as they were: older clients
      // only send the name. joinedId: the row of the latest (re)join (welcome screen, kicks)
      const old = g.roster.get(actor), back = !old || old.left;
      const r = { uid: actor, name: clean(m.name, 30) || clean(m.n, 30) || "someone", joined: old && old.joined ? old.joined : e.at,
        joinedId: back ? e.id : old.joinedId, left: false, kicked: null, ...normProf(m, old || {}) };
      // the rows that last changed the name and the profile: my own devices follow the newest (rosterLearn)
      r.nameId = old && old.nameId != null && old.name === r.name ? old.nameId : e.id;
      r.profId = old && old.profId != null && sameProf(old, r) ? old.profId : e.id;
      g.roster.set(actor, r);
      if (m.bot === true) g.botSelf.add(actor); // once an AI member, always one here: a later profile without bot doesn't undo it (AI modes)
      break;
    }
    case "bot-mark": if (m.on) g.botMark.set(m.uid, actor); else g.botMark.delete(m.uid); break; // (AI modes)
    case "bot-config": g.botCfg.set(m.uid, { ...botCfgNorm(m), by: actor, at: e.at, id: e.id }); break; // (bot settings)
    case "bot-proposal": propApply(g, e, actor); baKeep(s, e.id); break; // (bot approvals)
    case "bot-proposal-done": propApply(g, e, actor); break;
    case "leave": { const old = g.roster.get(actor); if (old) g.roster.set(actor, { ...old, left: true, leftAt: e.at }); break; } // (leftAt: on their own)
    case "rekey": rekeyState(g, actor, e.rk); break;
    case "protect": case "keys": case "invite": case "invite-revoke": case "join-deny": applyProt(g, e, actor); break;
    case "chan-keys": applyChanKeys(g, e, actor); break;
    case "channel-clear": clearApply(g, e, actor); break; // (clearing a channel)
    case "channel-encrypt": encApply(s, g, e, actor); break; // (encrypting an open channel)
    case "emoji": case "emoji-delete": cemoApply(g, e, actor); break; // (custom server emoji)
    case "sound": case "sound-delete": sndApply(g, e, actor); break; // (the soundboard)
    case "server-plugin": splApply(s, g, e, actor); break; // (plugins)
  }
}

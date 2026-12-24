import { clean, cleanAny } from "../shared/basics.js";
import { aiModeOf, P, roleEndsSet } from "../shared/governance.js";
import {
  chanOf, invitesEnd, NICK_MAX, normOrder, normRole, normRoleList, rpNorm, rsApply, selfable, setChan,
} from "../shared/gov-rules.js";
import { applyChanKeys, applyProt } from "../shared/keys.js";
import { botCfgNorm, propApply } from "../shared/bots.js";
import { chanExtraPatch, modReason, rekeyState } from "../shared/gov-check.js";
import { saveServers } from "../features/gifs.js";
import { nameOf } from "./rekey.js";
import { warnApply } from "./warnings.js";
import { baKeep } from "../bots/approvals.js";
import { normImg, normProf, sameProf } from "../people/profiles.js";
import { clearApply } from "../channels/clear.js";
import { encApply } from "../channels/encrypt.js";
import { cemoApply } from "./emoji.js";
import { sndApply } from "./sounds.js";
import { splApply } from "../plugins/server-plugins.js";

export const OW_INFO = [[P.VIEW_CHANNEL, "View channel", "See the channel and its threads. Deny it for @everyone to make the channel private."], [P.SEND, "Send messages", "Post in the channel and start threads."], [P.REACT, "Add reactions", ""], [P.ATTACH, "Attach files", ""],
  [P.MANAGE_MESSAGES, "Manage messages", "Delete others' messages, pin."], [P.MANAGE_THREADS, "Manage threads", "Rename, close and reopen threads."]];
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
      if (m.k === "ban") { g.bans.set(m.uid, { ...why, name: old.name, ...(m.until ? { until: m.until } : {}) }); invitesEnd(g, m, e.id); }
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

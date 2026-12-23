import { channelSlug, clean, enc, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { INV_LABEL, normOrder, normRole, normRoleList, panicJoinNo, selfable, setChan } from "../shared/gov-rules.js";
import { b64u, store, toast, unb64u } from "../core/helpers.js";
import { canon, ECDSA_SIG, ID, importPk } from "../core/identity.js";
import { S } from "../core/state.js";
import { redrawMenu } from "../kit/menu.js";
import { account } from "../account/accounts.js";
import { prevIdentities } from "../account/vault.js";
import { catName, enqueue, leaveServer, sendMeta } from "./lifecycle.js";
import { endSoon, modReason, PERM_INFO } from "./governance.js";
import { OW_INFO } from "./gov-apply.js";
import { fmtSlow, renderGovHead } from "./legacy-claim.js";
import { locked } from "../protected/keys.js";
import { protChanged } from "../protected/invite-dialog.js";
import { ownerKeyToMe } from "../protected/deletes.js";
import { closeServerSettings, refreshServerSettings, SD } from "./settings-dialog.js";
import { CS, refreshChannelSettings } from "../channels/settings.js";
import { chanExtraDesc } from "../channels/private.js";
import { chanSeeChanged } from "../channels/keys.js";
import { fmtEnd } from "./ends.js";
import { scmdText } from "./commands.js";
import { badgeText } from "./badges.js";
import { warnFind } from "./warnings.js";
import { botCfgDesc } from "../bots/settings.js";
import { baBadge, baDesc } from "../bots/approvals.js";
import {
  myCopy, myCopySave, myProfile, NO_PROF, normImg, normProf, profileKeep, profileLocal, saidBefore, sameProf,
  signInName,
} from "../people/profiles.js";
import { NICK_MAX } from "../people/nicknames.js";
import { curChannel } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { renderMe, renderMembers } from "../render/members.js";
import { nameIs } from "../chat/flows.js";
import { MODE_INFO } from "../channels/notify-types.js";
import { fmtTtl } from "../features/disappearing.js";
import { voNorm, voRecheck } from "../features/view-once.js";
import { DM } from "../dm/friends.js";
import { dmGovChanged } from "../dm/groups.js";
import { clearPurge } from "../channels/clear.js";
import { encPurge } from "../channels/encrypt.js";
import { cemoDesc } from "./emoji.js";
import { sndDesc } from "./sounds.js";
import { splDesc } from "../plugins/server-plugins.js";

// --- rekey: the same person under a new key (see the comment at the top of this section)
// {uid, ok}: the new key's uid, and whether its signature (nsig) agrees to this move; null when bad
export async function rekeyTarget(s, m, ver) {
  if (!ver.ok || typeof m.newPk !== "string" || typeof m.nsig !== "string") return null;
  const k = await importPk(m.newPk);
  if (!k) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(m.nsig), enc.encode(rekeyText(s, ver.uid, m.newPk))); } catch {}
  return { uid: k.uid, ok };
}
const rekeyText = (s, oldUid, newPk) => "hive-rekey|" + s.id + "|" + oldUid + "|" + newPk;
// is uid already somebody in this server? (then a rekey may not take it over)
function uidKnown(g, uid) {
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
// boot hook (govAfterLoad): keys this device used before it took over my account's identity
// (hive-identity-prev) post a rekey to my current key in every server where they are somebody.
export async function rekeySync(s) {
  const prev = await prevIdentities();
  if (!prev.length || !s.ready || s.gone || !S.servers.has(s.id) || !s.g.seen || s.g.deleted || s.rekeyBusy) return;
  s.rekeyBusy = true;
  let moved = false;
  try {
    for (const p of prev) {
      const g = s.g;
      if (p.uid === ID.uid || g.moved.has(p.uid)) continue;
      const there = g.roster.has(p.uid) || g.memberRoles.has(p.uid) || g.owner === p.uid;
      if (!there) continue; // nothing to move
      if (uidKnown(g, ID.uid)) {
        // my current key is already somebody here, so the old key's place can't move over with a rekey.
        // If the old key owns the server, it hands ownership to my current key instead (signed by the
        // old key, like any transfer), as long as my current key is a member in good standing.
        const me = g.roster.get(ID.uid);
        if (g.secured && g.owner === p.uid && me && !me.left && !(g.bans && (g.bans.has(ID.uid) || g.bans.has(p.uid))) && !g.moved.has(ID.uid)) {
          await sendMeta(s, { k: "owner", uid: ID.uid }, p);
          await ownerKeyToMe(s);
          break;
        }
        continue;
      }
      const nsig = b64u(new Uint8Array(await crypto.subtle.sign(ECDSA_SIG, ID.priv, enc.encode(rekeyText(s, p.uid, ID.pk)))));
      await sendMeta(s, { k: "rekey", newPk: ID.pk, nsig }, p);
      await ownerKeyToMe(s);
      moved = true;
      break; // one old key per server: after that my new uid exists here
    }
  } catch (e) { console.error(e); } finally { s.rekeyBusy = false; }
  if (moved) rosterSync(s); // my ECDH key in my moved roster entry right away (skipped while rekeyBusy)
}
export function nameOf(s, uid) {
  if (!uid) return "someone";
  const r = s.g && s.g.roster.get(uid);
  if (r) return r.name;
  const p = s.members.find((x) => x.s === uid);
  return p ? p.n : "#" + uid.slice(0, 6);
}
// what a role's change did, in words: who gave whom which right is what people come to the audit log for. old: the role before (none: a new one)
function roleWords(m, old) {
  const nr = normRole(m.rid, m, old), names = (bits) => PERM_INFO.filter(([k]) => bits & P[k]).map(([, n]) => n).join(", "), did = [];
  if (!old) return `created the role ${nr.name}` + (nr.perms ? ` with ${names(nr.perms)}` : "");
  const add = names(nr.perms & ~old.perms), del = names(old.perms & ~nr.perms), renamed = nr.name !== old.name;
  if (add) did.push("added " + add);
  if (del) did.push("removed " + del);
  for (const [k, who] of [["nickSame", "with the same top role"], ["nickHigher", "with a higher role"]]) if (!!nr[k] !== !!old[k]) did.push(`${nr[k] ? "may also" : "may no longer"} rename people ${who}`);
  if (nr.color !== old.color) did.push(nr.color ? "a new colour" : "no colour any more");
  if (nr.hoist !== !!old.hoist) did.push(nr.hoist ? "shown separately in the member list" : "no longer shown separately in the member list");
  if (nr.mentionable !== !!old.mentionable) did.push(nr.mentionable ? "anyone can mention it" : "not everyone can mention it any more");
  if (renamed && !did.length) return `renamed the role ${old.name} to ${nr.name}`;
  if (renamed) did.unshift(`renamed to ${nr.name}`);
  return (m.rid === "everyone" ? "changed what everyone may do" : `updated the role ${old.name}`) + (did.length ? ": " + did.join("; ") : "");
}
// the audit log's line, made before the event is applied (so it can name what was there before)
export function describeMeta(s, m) {
  const g = s.g;
  const ch = (id) => (s.channels.get(id) ? "#" + s.channels.get(id).name : "a channel");
  const cat = (id) => (s.cats.get(id) ? s.cats.get(id).name : "a category");
  const role = (rid) => (g.roles.get(rid) ? g.roles.get(rid).name : "a role");
  if (m.k === "emoji" || m.k === "emoji-delete") return cemoDesc(s, m); // (custom server emoji)
  if (m.k === "sound" || m.k === "sound-delete") return sndDesc(s, m); // (the soundboard)
  if (m.k === "server-plugin") return splDesc(s, m); // (plugins)
  if (m.k === "bot-config") return botCfgDesc(s, m); // (bot settings)
  if (m.k === "bot-proposal" || m.k === "bot-proposal-done") return baDesc(s, m); // (bot approvals)
  switch (m.k) {
    case "dm-key": return "changed the conversation's key";
    case "genesis": return `created the server "${clean(m.name, 60)}"`;
    case "server": return `named the server "${clean(m.name, 60)}"`;
    case "rename-server": return `renamed the server from "${s.name}" to "${clean(m.name, 60)}"`;
    case "server-profile": {
      const what = ["desc", "icon", "banner"].filter((k) => Object.prototype.hasOwnProperty.call(m, k)).map((k) => ({ desc: "description", icon: "icon", banner: "banner" })[k]);
      return `changed the server ${what.join(", ") || "profile"}`;
    }
    case "server-setting":
      if (m.key === "cmd") return scmdText(s, m.value);
      if (m.key === "badge" || m.key === "badge-give") return badgeText(s, m.key, m.value);
      if (m.key === "viewonce" && (m.value === "on" || m.value === "off")) { const v = voNorm(m); return m.value === "on" ? `turned on view-once mode (gone ${fmtTtl(v.grace)} after everyone saw it, at the latest after ${fmtTtl(v.max)})` : "turned off view-once mode"; }
      if (m.key === "edithist" && (m.value === "on" || m.value === "off")) return m.value === "on" ? "turned on edit history (members can see earlier versions of messages edited from now on)" : "turned off edit history (earlier versions are hidden again)";
      if (m.key === "panic" && (m.value === "on" || m.value === "off")) return m.value === "on" ? "pressed the panic button" : "lifted the panic button";
      if (m.key === "receipts") return m.value === "read" ? "turned on read receipts (who sent a message sees who read it)" : "turned off read receipts (who sent a message only sees that it arrived)";
      if (m.key === "approval") return m.value === "manual" ? "made people with an invite wait until a moderator lets them in" : "let people with an invite in at once";
      return `set ${clean(m.key, 30)} to ${clean(String(m.value), 30)}`;
    case "channel": return `created ${m.plain ? "the not-encrypted channel" : "channel"} #${channelSlug(m.name)}`;
    case "rename-channel": return `renamed ${ch(m.id)} to #${channelSlug(m.name)}`;
    case "topic": return `changed the topic of ${ch(m.id)}`;
    case "delete-channel": return `deleted ${ch(m.id)}`;
    case "channel-clear": return `cleared ${ch(m.id)} (every message before this)`;
    case "channel-encrypt": return `encrypted ${ch(m.id)} (${m.ai === "none" ? "user only" : "AI + users"}; it was open)`;
    case "order": return "reordered the channels";
    case "category": return `created the category ${catName(m.name)}`;
    case "rename-category": return `renamed the category ${cat(m.id)} to ${catName(m.name)}`;
    case "delete-category": return `deleted the category ${cat(m.id)}`;
    case "category-order": return "reordered the categories";
    case "channel-category": return `moved ${ch(m.id)} ${typeof m.cat === "string" ? "to " + cat(m.cat) : "out of its category"}`;
    case "channel-mode": return `made ${ch(m.id)} ${(MODE_INFO[m.mode] || MODE_INFO.normal).label.toLowerCase()}`;
    case "bot-mark": return m.on ? (m.uid === m.s ? "said they're an AI member" : `marked ${nameOf(s, m.uid)} as an AI member`) : `took the AI mark away from ${nameOf(s, m.uid)}`; // (AI modes)
    case "claim": return "claimed ownership of the server";
    case "channel-perms": {
      const who = m.t === "r" ? (m.tid === "everyone" ? "@everyone" : role(m.tid)) : nameOf(s, m.tid);
      const bits = (x) => OW_INFO.filter(([b]) => x & b).map(([, l]) => l.toLowerCase()).join(", ");
      return `changed ${who}'s permissions in ${ch(m.id)}` + (m.a ? `: allowed ${bits(m.a)}` : "") + (m.d ? `${m.a ? "," : ":"} denied ${bits(m.d)}` : "") + (!m.a && !m.d ? " back to the default" : "");
    }
    case "channel-settings": {
      const parts = [];
      if ("slow" in m) parts.push(m.slow ? `slowmode ${fmtSlow(m.slow)}` : "slowmode off");
      if ("ann" in m) parts.push(m.ann ? "an announcement channel" : "a normal text channel");
      parts.push(...chanExtraDesc(s, m)); // channel features
      if ("ttl" in m) parts.push(m.ttl ? `disappearing messages ${fmtTtl(m.ttl)}` : "disappearing messages off");
      return `set ${ch(m.id)}: ${parts.join(", ") || "no change"}`;
    }
    case "welcome": return m.on ? "updated the welcome screen and rules" : "turned the welcome screen off";
    case "role-pick": return Array.isArray(m.groups) && m.groups.length ? "set the role picker: " + m.groups.map((x) => clean(x.name, 40) + (x.one ? " (pick one)" : "") + ": " + (Array.isArray(x.roles) ? x.roles : []).map(role).join(", ")).join("; ") : "turned the role picker off"; // (role picker)
    case "role-self": { const a = (Array.isArray(m.add) ? m.add : []).map(role), r = (Array.isArray(m.rm) ? m.rm : []).map(role); return [a.length && "picked " + a.join(", "), r.length && "dropped " + r.join(", ")].filter(Boolean).join(" and ") || "picked no roles"; }
    case "self-roles": { const l = (Array.isArray(m.roles) ? m.roles : []).filter((rid) => selfable(g, rid)).map(role); return l.length ? `picked their roles: ${l.join(", ")}` : "cleared their self-assigned roles"; }
    case "kick": return `kicked ${nameOf(s, m.uid)}` + (modReason(m) ? `: ${modReason(m)}` : "");
    case "ban": return `banned ${nameOf(s, m.uid)}` + (m.until ? ` until ${fmtEnd(m.until)}` : "") + (modReason(m) ? `: ${modReason(m)}` : "");
    case "unban": return `unbanned ${nameOf(s, m.uid)}`;
    case "warn": return `warned ${nameOf(s, m.uid)}` + (modReason(m) ? `: ${modReason(m)}` : ""); // (warnings)
    case "unwarn": return m.wid === "*" ? `cleared ${nameOf(s, m.uid)}'s warnings` : `removed a warning from ${nameOf(s, m.uid)}` + (warnFind(g, m.uid, m.wid) ? `: ${warnFind(g, m.uid, m.wid).reason || "no reason"}` : "");
    case "timeout": return typeof m.until === "number" && m.until > (m.ts || 0)
      ? `timed out ${nameOf(s, m.uid)} until ${fmtEnd(m.until)}` + (modReason(m) ? `: ${modReason(m)}` : "")
      : `removed ${nameOf(s, m.uid)}'s timeout`;
    case "nick": { const n = clean(m.nick, NICK_MAX), self = m.uid === m.s; return n ? (self ? `set their nickname to ${n}` : `set ${nameOf(s, m.uid)}'s nickname to ${n}`) : self ? "reset their nickname" : `reset ${nameOf(s, m.uid)}'s nickname`; }
    case "owner": return `transferred ownership to ${nameOf(s, m.uid)}`;
    case "delete-server": return "deleted the server";
    case "role": return roleWords(m, g.roles.get(m.rid));
    case "role-delete": return `deleted the role ${role(m.rid)}`;
    case "role-order": { // one role moved: say which and where to (a higher role outranks a lower one)
      const was = g.roleOrder, now = normOrder(g, m.ids), without = (l, r) => l.filter((x) => x !== r).join();
      const i = now.findIndex((r, at) => at !== was.indexOf(r) && without(was, r) === without(now, r));
      return i < 0 ? "reordered the roles" : `moved the role ${role(now[i])} ${i ? "below " + role(now[i - 1]) : "to the top"}`;
    }
    case "member-roles": {
      const before = new Set(g.memberRoles.get(m.uid) || []), after = normRoleList(g, m.roles), ends = new Map(m.ends && typeof m.ends === "object" ? Object.entries(m.ends) : []);
      const add = after.filter((r) => !before.has(r)), del = [...before].filter((r) => !after.includes(r)).map(role);
      const did = [add.length && "added " + add.map((r) => role(r) + (ends.get(r) ? ` (until ${fmtEnd(ends.get(r))})` : "")).join(", "), del.length && "removed " + del.join(", "),
        ...[...ends].filter(([r]) => !add.includes(r)).map(([r, v]) => (v ? `${role(r)} until ${fmtEnd(v)}` : `${role(r)} has no end any more`))].filter(Boolean);
      return `changed ${m.uid === m.s ? "their own" : nameOf(s, m.uid) + "'s"} roles` + (did.length ? ": " + did.join("; ") : "");
    }
    case "member": return "joined the server";
    case "profile": { const r = g.roster.get(m.s); return r && r.name === clean(m.name, 30) ? "updated their profile" : `changed their name to ${clean(m.name, 30)}`; }
    case "leave": return "left the server";
    case "rekey": return "moved to a new key (signed in to their Hive account)";
    case "protect": return "protected the server: real kicks and bans, invites that expire";
    case "keys": {
      const n = Array.isArray(m.w) ? m.w.length : 0;
      if (m.rot) return `changed the server key (version ${m.e})`;
      if (m.admit && UID_RE.test(m.admit.u || "")) return `let ${nameOf(s, m.admit.u)} in with an invite` + (g.invites.get(m.admit.inv) && g.invites.get(m.admit.inv).label ? ` (${g.invites.get(m.admit.inv).label})` : "");
      return `shared the server key with ${n === 1 && Array.isArray(m.w) ? nameOf(s, m.w[0].u) : n + " members"}`;
    }
    case "invite": return "created an invite" + (m.exp ? ` (expires ${fmtEnd(m.exp)})` : "") + (m.max ? `, ${m.max} use${m.max === 1 ? "" : "s"}` : "") + (typeof m.role === "string" ? `, gives ${role(m.role)}` : "") + (clean(m.label, INV_LABEL) ? `: ${clean(m.label, INV_LABEL)}` : "");
    case "invite-revoke": return "revoked an invite";
    case "join-deny": return `turned down ${UID_RE.test(m.u || "") ? nameOf(s, m.u) + "'s" : "a"} join request`;
    case "chan-keys": return m.rot ? `changed the key of ${ch(m.id)} (version ${m.cv})` : `shared the key of ${ch(m.id)} with ${Array.isArray(m.w) && m.w.length === 1 ? nameOf(s, m.w[0].u) : (Array.isArray(m.w) ? m.w.length : 0) + " members"}`;
    default: return `${clean(m.k, 30)}`;
  }
}
// after a settings event while the server is up: redraw what depends on it
export function govChanged(s) {
  if (s.g.deleted) return serverGone(s);
  endSoon(s); // the next ban or role that ends by itself
  if (selfRemoved(s)) return;
  if (S.current === s.id) { renderMembers(); renderGovHead(s, curChannel()); scheduleRender(); renderMe(); baBadge(s); }
  if (SD.s === s) refreshServerSettings();
  if (CS.s === s) refreshChannelSettings();
  rosterSync(s); // e.g. a server that got an owner before I had a roster entry
  protChanged(s); // protected: join requests, knocks, keys for members who miss them
  chanSeeChanged(s); // private channels: shown / hidden, their keys (channel features)
  voRecheck(s); // view-once: who still has to see a message may have changed (left, kicked, access)
  clearPurge(s); // cleared channels: what was loaded before the clear was known goes
  encPurge(s); // encrypted open channels: plaintext rows after the switch go, encrypted ones held back come in
  if (s.dm) dmGovChanged(s); // DMs and groups: names in the list, a new key after someone left a group
  redrawMenu(); // an open menu follows (Roles ▸, who may do what)
}
export function serverGone(s) {
  if (s.gone || !S.servers.has(s.id)) return;
  s.gone = true;
  if (SD.s === s) closeServerSettings();
  leaveServer(s);
  toast(`"${s.name}" was deleted by its owner`);
}
// ---- my own entry in a server's roster: what everyone there sees of me
// My name and profile are the same everywhere (but for a nickname and one picture per server), yet every server has a copy of
// its own, in the entry that my signed member and profile events make, and so has each of my devices (myCopy in profiles.js):
// - what I change on a device goes to every server, and what couldn't be posted goes out later (catchUp);
// - what another device of mine changed comes in from the servers: the newest row that changed it counts. Row ids are one
//   count for all servers, so no clock is needed, and only rows signed by me make an entry;
// - a device that changed nothing posts nothing but its ECDH key, whatever its own copy says. So signing in on a new device
//   changes nothing for anybody, and two devices never answer each other.
let rosterHeard = false; // this start: every server that my account knows had its chance to say who I am (rosterStart)
export function rosterStart() { rosterHeard = true; rosterToAll(); }
export function rosterToAll() { for (const s of S.servers.values()) { s.rosterTry = null; rosterSync(s); } }
// What signing in on a new device said in every server until 23 December 2026, and what a device that still runs a Hive from then
// says in a server it is new to: the account's username, with nothing beside it. (Its rows have every field, also sav)
function signInSays(m) {
  const name = signInName();
  return m.k === "profile" && "about" in m && "sav" in m && !!name && clean(m.name, 30) === name && sameProf(normProf(m, {}), NO_PROF);
}
const signInRow = (s, id) => !!id && signInSays((s.metaLog.find((e) => e.id === id) || {}).m || {});
// how new a row is. A join isn't a change: it says what the device had just then, maybe a new one that knew only the account's
// username. So any change counts before it, and of two joins the first. A signInRow is no change either
const rowNews = (s, r, id) => (!id ? 0 : id === r.joinedId || signInRow(s, id) ? 0.5 / id : id);
// my entry against this device's copy
function rosterLearn(s, r) {
  const m = myCopy(), was = canon(m), mine = profileLocal();
  const look = (x, same, id, take) => {
    const news = rowNews(s, r, id);
    if (same) {
      const there = x.own === 2 && (rosterHeard || id > x.at); // what I changed here is in a server now. (Not while others still load: one of them may say the same from long ago)
      if (there) x.own = 1;
      x.at = Math.max(x.at, there ? id || 0 : news);
    } else if (x.own < 2 && news > x.at) { x.at = news; x.own = 0; take(); }
  };
  look(m.n, r.name === clean(S.name, 30), r.nameId, () => nameIs(r.name));
  look(m.p, sameProf(r, mine), r.profId, () => { profileKeep(r); renderMe(); });
  const key = "hive-sav-" + s.id, there = r.sav || null; // the picture for this server only
  if (canon(normImg(store.json(key, null))) === canon(there)) delete m.sav[s.id];
  else if (!m.sav[s.id]) { if (there) store.set(key, JSON.stringify(there)); else if (signInRow(s, r.nameId) || signInRow(s, r.profId)) m.sav[s.id] = 1; else store.del(key); }
  if (canon(m) !== was) myCopySave();
}
// I left with another device of mine (or this page was reloaded in the middle of leaving), and didn't come back since. This page
// saw me in it before (s.wasIn), or it goes by the time I joined; for a group, the time I was added (friends.js)
function rosterLeft(s, r) {
  if (!r || !r.left || !r.leftAt || s.joining || (s.dm && s.dm.kind === "dm")) return false;
  return s.wasIn || Date.parse(r.leftAt) > (s.dm ? DM.social?.g[s.id]?.at || 0 : s.joinedAt);
}
// what to post about me in s now; null: nothing. Runs between two rows (enqueue), so it never sees half of a change
function rosterNext(s) {
  const g = s.g, me = myCopy();
  if (!s.ready || !s.metaRead || s.catching || s.gone || s.leaving || !S.servers.has(s.id) || !g.seen || g.deleted || s.rekeyBusy) return null; // (s.metaRead: the log couldn't be read yet)
  if (selfRemoved(s) || g.moved.has(s.me)) return null; // kicked or banned: leaves instead; an old key of mine: it counts for nothing any more
  const r = g.roster.get(s.me);
  if (r) rosterLearn(s, r);
  if (r && !r.left) s.wasIn = true;
  if (rosterLeft(s, r)) { // off the member list, so off this device too: it would only join me again
    s.gone = true;
    if (SD.s === s) closeServerSettings();
    leaveServer(s, Date.parse(r.leftAt)); // (then, not now: I may have come back since, or been added to the group again, without having said so there yet)
    toast(`You left "${s.name}"`);
    return null;
  }
  if (locked(s)) return null; // protected, and I don't have its key (yet): nothing I post would count. (After rosterLeft: a key from after I left is one that nobody gave me)
  const name = clean(S.name, 30), mine = myProfile(s), heard = (x) => x.at || x.own;
  if (!name) return null;
  if (!r || r.left) {
    if (panicJoinNo(g, "member", s.me)) return null; // nobody can join just now
    if (account.token && !rosterHeard && !(heard(me.n) && heard(me.p))) return null; // (a new device: not with an empty profile when another server may know mine)
    return { k: "member", name, ...mine };
  }
  // said on this device, or still what an old key of mine said here (rekeyState). And once every server was heard: what a signInRow
  // took away comes back, and what this device didn't get in here before the update (saidBefore) follows
  const was = saidBefore(s.id), due = (x, id, old) => x.own || (x.at && (id === 0 || (rosterHeard && ((old && id < x.at) || signInRow(s, id)))));
  const n = r.name !== name && due(me.n, r.nameId, was && was.name === r.name), p = !sameProf(r, mine) && due(me.p, r.profId, was && sameProf(was, r)), sav = !!me.sav[s.id];
  if (!n && !p && !sav && (!ID.ek || r.ek === ID.ek)) return null; // (my ECDH key isn't a per-device choice: it must be the one there)
  // only what is due: a field that is left out stays as it is there (the name is always in it)
  const { sav: pic, ...all } = mine, ev = { k: "profile", name: n ? name : r.name, ...(p ? all : { ek: mine.ek }), ...(sav ? { sav: pic } : {}) };
  if (signInSays(ev)) delete ev.sav; // all of it cleared on purpose: the picture for this server goes in a row of its own (rosterPost looks again)
  return ev;
}
// Posts it, and looks again after every post: what I changed meanwhile goes out too. The same content isn't sent again within a
// minute (one that is refused would otherwise go out on every settings event)
export function rosterSync(s) {
  s.rosterMore = true;
  return s.rosterRun || (s.rosterRun = rosterPost(s));
}
async function rosterPost(s) {
  try {
    while (s.rosterMore) {
      s.rosterMore = false;
      const ev = await enqueue(s, () => rosterNext(s)), sig = ev && canon(ev);
      if (!ev) s.rosterTry = null;
      else if (!s.rosterTry || s.rosterTry.sig !== sig || Date.now() - s.rosterTry.at >= 60000) {
        s.rosterTry = { sig, at: Date.now() };
        await sendMeta(s, ev);
        s.rosterMore = true;
      }
    }
  } catch (e) { console.error(e); } finally { s.rosterRun = null; }
}
// Off the member list, for good: nothing of mine puts me back while I'm on my way out (s.leaving), and what is just being posted
// about me has to be in first
export async function sendLeave(s) {
  s.leaving = true;
  try { await s.rosterRun; await sendMeta(s, { k: "leave" }); } catch (e) { s.leaving = false; throw e; }
}
// kicked or banned: an honest client leaves the server here (a kick only counts if it came after my
// latest join: joining again with the invite link is allowed after a kick, not after a ban)
export const joiningNow = new Set(); // secrets being joined right now from an invite link
export function selfRemoved(s) {
  const g = s.g;
  if (!g || !g.secured || s.gone || !s.ready) return false;
  const ban = g.bans.get(s.me), r = g.roster.get(s.me);
  if (r && !r.left) s.joining = false;
  const kick = r && r.left && r.kicked;
  if (!ban && (!kick || s.joining)) return false;
  const why = (ban || kick).reason;
  s.gone = true;
  if (SD.s === s) closeServerSettings();
  leaveServer(s);
  toast(`You were ${ban ? "banned" : "kicked"} from "${s.name}"` + (ban && ban.until ? ` until ${fmtEnd(ban.until)}` : "") + (why ? `: ${why}` : ""));
  return true;
}

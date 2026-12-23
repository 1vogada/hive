import { colorFor, initials } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { threadName } from "../channels/age-warning.js";
import { avatarRef, saidBy } from "../people/profiles.js";
import { myNick } from "../people/nicknames.js";
import { boxFor } from "../chat/incoming.js";
import { DM, dmOpen, groupOn, peerOf } from "./friends.js";
import { dmChan, dmServerOf } from "./direct.js";

// --- names, pictures, status
export function peerName(uid, raw = false) {
  if (!raw && myNick(uid)) return myNick(uid); // my private nickname for them (raw: their own name, for what others see)
  const s = dmServerOf(uid), r = s && s.g && s.g.roster.get(uid);
  if (r && r.name) return r.name;
  const p = DM.social && DM.social.p[uid];
  if (p && p.n) return p.n;
  for (const sv of S.servers.values()) { const x = sv.g && sv.g.roster.get(uid); if (x && x.name) return x.name; }
  return "#" + String(uid || "").slice(0, 6);
}
// a server where uid has a picture (their DM first)
export function serverWith(uid) {
  const s = dmServerOf(uid);
  if (s && avatarRef(s, uid)) return s;
  for (const sv of S.servers.values()) if (avatarRef(sv, uid)) return sv;
  return s;
}
export function peerStatus(uid) {
  const s = dmServerOf(uid), m = s && s.members.find((x) => x.s === uid);
  if (!m || m.st === "invisible") return "offline";
  return m.st === "dnd" ? "dnd" : m.idle || m.st === "idle" ? "idle" : "online";
}
export const ST_LABEL = { online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline" };
export function peerAvatarEl(uid, cls = "avatar sm") {
  const st = peerStatus(uid);
  return mkEl("span", { class: "av-wrap" }, memberAvatar(peerName(uid), uid, cls, serverWith(uid)), mkEl("span", { class: "st-dot " + st, title: ST_LABEL[st] }));
}
export function groupAvatarEl(s, cls = "avatar sm") {
  const av = mkEl("div", { class: cls, text: initials(s.name) });
  av.style.background = colorFor(s.id);
  return mkEl("span", { class: "av-wrap" }, av);
}
export const groupMembers = (s) => (s.g ? [...s.g.roster.values()].filter((r) => !r.left && !s.g.bans.has(r.uid)) : []);
export const groupSize = (s) => { const n = groupMembers(s).length; return n > 1 ? `${n} members` : "Only you so far"; };
export function dmTitle(s, raw = false) { return s.dm.kind === "dm" ? peerName(s.dm.uid, raw) : s.name; } // (raw: without my nickname, for a file or a plugin)
export function dmIntro(s, h, p) {
  if (s.dm.kind === "dm") {
    h.textContent = "@" + peerName(s.dm.uid);
    p.textContent = `This is the beginning of your direct messages with ${peerName(s.dm.uid)}. Only the two of you have the key` + (s.dm.gate ? ", and the database takes posts here from nobody else." : ".");
  } else {
    h.textContent = s.name;
    p.textContent = `This is the beginning of the group ${s.name}. Only its members have the key.` + (s.g && s.g.prot ? " When someone is removed or leaves, the key changes." : "");
  }
}
export const dmNotifyTitle = (s, msg, t) => (s.dm.kind === "dm" ? saidBy(s, msg) : `${saidBy(s, msg)} · ${s.name}`) + (t ? ` · 🧵 ${threadName(s, t)}` : "");
export function dmLast(s) {
  const ch = dmChan(s), rows = ch ? boxFor(s, ch).rows : [];
  for (let i = rows.length - 1; i >= 0; i--) if (!rows[i].deleted) return rows[i];
  return null;
}
function dmActivity(s) {
  const m = dmLast(s), r = s.dm.uid && peerOf(s.dm.uid), g = DM.social && DM.social.g[s.id];
  return Math.max(m ? Date.parse(m.at) || 0 : 0, r ? r.dmo : 0, g ? g.at : 0);
}
// the DM list: open 1-on-1 DMs (not blocked) and my groups, newest activity first
// a DM or group that shows in the DM list (not a blocked person, a closed DM or a left group)
export function dmShown(s) {
  if (!s || !s.dm) return false;
  if (s.dm.kind === "dm") { const r = peerOf(s.dm.uid); return !!r && !r.blk && dmOpen(r); }
  return groupOn(DM.social && DM.social.g[s.id]);
}
export function dmList() {
  const out = [];
  for (const s of S.servers.values()) if (dmShown(s)) out.push(s);
  return out.sort((a, b) => dmActivity(b) - dmActivity(a));
}

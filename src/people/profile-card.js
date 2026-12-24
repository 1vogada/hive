import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { saveHolds } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { fmBtn, fmLive, fmMore, fmNote, fmText } from "../kit/form.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { iCan, rolesOf } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { closeServerSettings, fmtDate, safetyNumber } from "../server/settings-dialog.js";
import { memberRoleWhy, rolesMenu } from "../server/members.js";
import { mayMod, modFlow, timedOut, unbanFlow } from "../server/moderation.js";
import { badgesOf } from "../server/badges.js";
import { openWarnings, warnCount } from "../server/warnings.js";
import { aiBotTip, isBotUid } from "../server/ai-modes.js";
import { atWho, avatarRef, rosterOf } from "./profiles.js";
import { tzText } from "./local-time.js";
import { pnoteBox } from "./private-notes.js";
import { myNick, nickOf } from "./nicknames.js";
import { cardMore, cardTop } from "./pictures.js";
import { editProfileDialog } from "./edit-profile.js";
import { cur, serverPic } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { memberMenu } from "../menus/member.js";
import { prefs } from "../settings/prefs.js";
import { customStatusDialog } from "../settings/status.js";
import { peerOf } from "../dm/friends.js";
import { dmChan, dmOpenFrom, dmServerOf } from "../dm/direct.js";
import { friendAccept, friendAdd, friendSt, friendUnblock, socialDo } from "../dm/friend-actions.js";
import { callsUrl } from "../calls/core.js";
import { canCall, joinCall } from "../calls/room.js";
import { rowMsg } from "../features/split.js";

// ---------- the profile card ----------
// A click on a name or a picture, anywhere. It opens beside what was clicked, on a phone as a sheet: who it is (pictures.js
// cardTop, also the live card in Settings → Profile), the few things people come for as big buttons, then what there is to
// know. Everything else about a person is behind ⋯, the menu they have everywhere (menus/member.js). While it is open it
// follows what changes: their status, names and roles, a friend request that was accepted, a timeout that ran out.
const FRIEND_IS = { friend: "Friend", out: "Request sent", in: "Wants to be friends", blocked: "Blocked" };
const cardFriend = (s, uid) => friendSt({ signed: true, me: uid === s.me, uid });
// the servers we are both in, as far as this device knows
const serversWith = (uid) => [...S.servers.values()].filter((x) => { const r = !x.dm && !x.gone && x.g && x.g.roster.get(uid); return !!r && !r.left; });
function cardInfo(s, uid, name) {
  const g = s.g, r = g.roster.get(uid) || {}, n = r.name || name || nameOf(s, uid), me = uid === s.me, on = s.members.find((x) => x.s === uid);
  const mine = myNick(uid), theirs = nickOf(s, uid), nick = mine || theirs; // (my private nickname first)
  return {
    uid, name: n, nick: nick && nick !== n ? nick : "", here: mine && theirs && theirs !== mine && theirs !== n ? theirs : "", pr: r.pr || "", about: r.about || "", av: avatarRef(s, uid), bn: r.bn, ac: r.ac, tz: r.tz, bd: r.bd, ns: r.ns, badges: badgesOf(s, uid),
    cs: on ? on.cs : me ? prefs.custom : null, st: on ? on.st || (on.idle ? "idle" : "online") : "offline", // (the picture's dot)
    roles: g.secured ? rolesOf(g, uid).map((rid) => g.roles.get(rid)) : [], ends: g.roleEnds.get(uid), joined: r.left ? null : r.joined, owner: g.secured && uid === g.owner, you: me, friend: FRIEND_IS[cardFriend(s, uid)] || "",
    bot: isBotUid(s, uid) ? aiBotTip(s, uid) : null, // (AI modes)
  };
}
// closes an open card: something else about that person comes up in its place
export function closeProfile() { const d = $("dlgProfile"); if (d && d.open) d.close(); }
// into: which message box ⋯ → Mention writes to (true: the thread's, "split": the chat beside)
export function openProfile(s, uid, name, anchor, into) {
  if (!s || !s.g || !UID_RE.test(uid || "")) return;
  closeMenu();
  closeProfile();
  if (into === undefined) into = anchor && anchor.closest ? (anchor.closest("#splitPane") ? "split" : !!anchor.closest("#threadPane")) : false;
  const g = () => s.g, me = uid === s.me, under = [...document.querySelectorAll("dialog[open]")]; // (a settings page it was opened from)
  const shown = () => { const i = cardInfo(s, uid, name); return i.nick || i.name; };
  // something in the chat comes next: what the card lies over goes too, unless something there waits to be saved
  const go = (run) => { closeProfile(); if (under.some(saveHolds)) return; for (const d of under) { if (d.id === "dlgServer") closeServerSettings(); else if (d.open) d.close(); } run(); };

  // ---- the big buttons
  const status = () => { closeProfile(); customStatusDialog(); };
  const call = async () => { await dmOpenFrom(s, uid); const d = dmServerOf(uid); if (d && d === cur()) joinCall(d, dmChan(d)); };
  const friendBtn = (label, icon, fn, fb, primary = false) => fmBtn({ label, icon, primary, fbKey: "card-friend:" + uid, run: (e, b) => { socialDo(b, async () => { await fn(); return { friend: "Friends", out: "Request sent" }[cardFriend(s, uid)]; }, fb); } }); // (short: the button is small)
  const acts = () => {
    if (me) return [fmBtn({ label: "Edit profile", icon: "edit", primary: true, run: () => { closeProfile(); editProfileDialog(); } }), fmBtn({ label: "Set status", icon: "smile", run: status })];
    const st = cardFriend(s, uid), ro = rosterOf(s, uid);
    if (st === "blocked") return [friendBtn("Unblock", "undo", () => friendUnblock(uid), { busy: "Unblocking…", done: "Unblocked" }, true)];
    return [fmBtn({ label: "Message", icon: "chat", primary: true, run: () => go(() => dmOpenFrom(s, uid)) }), !!callsUrl() && canCall() && fmBtn({ label: "Call", icon: "phone", run: () => go(call) }),
      st === "none" && friendBtn("Add friend", "user-plus", () => friendAdd(uid, ro && ro.ek, (ro && ro.name) || nameOf(s, uid), "server"), { fail: "Not sent" }),
      st === "in" && friendBtn("Accept", "check", () => friendAccept(uid), { busy: "Accepting…", fail: "Not accepted" })];
  };

  // ---- what there is to know, under what they say themselves
  const facts = () => {
    const r = !me && cardFriend(s, uid) === "friend" && peerOf(uid), both = me ? [] : serversWith(uid), n = warnCount(s, uid);
    const pics = both.slice(0, 5).map((x) => mkEl("button", { type: "button", class: "pc-srv", title: x.name, "aria-label": "Open " + x.name, onclick: () => go(() => openServer(x.id)) }, serverPic(x)));
    return [r && r.at > 0 && { icon: "users", label: "Friends since", value: fmtDate(r.at) },
      both.some((x) => x !== s) && { icon: "home", label: "Servers in common", value: mkEl("span", { class: "pc-srvs" }, pics, both.length > 5 && mkEl("span", { title: both.slice(5).map((x) => x.name).join(", "), text: "+" + (both.length - 5) })) },
      n > 0 && { icon: "warn", label: me ? "Your warnings" : "Warnings", value: mkEl("button", { type: "button", class: "link-btn", text: n === 1 ? "1, see it" : `${n}, see them`, onclick: () => go(() => openWarnings(s, uid)) }) }];
  };
  // what stands against them here, for who may do something about it (a timeout also for whom it's about)
  const notes = () => {
    const ban = g().secured && iCan(s, P.BAN) && g().bans.get(uid), until = timedOut(s, uid), r = g().roster.get(uid), who = shown();
    return [ban && fmNote({ tone: "bad", icon: "hammer", title: ban.until ? `Banned until ${whenText(ban.until)}` : "Banned for good", text: ban.reason, act: { label: "Lift the ban", run: () => { unbanFlow(s, uid, who); } } }),
      !ban && r && r.left && fmNote({ icon: "logout", text: s.dm ? "Not in this conversation any more." : "Not in this server any more." }),
      until > 0 && fmNote({ tone: "warn", icon: "timer", title: `Timed out until ${whenText(until)}`, text: g().timeouts.get(uid).reason, act: mayMod(s, uid, P.TIMEOUT) ? { label: "Remove", run: () => { modFlow(s, uid, who, "untimeout"); } } : null }),
      isBotUid(s, uid) && fmNote({ icon: "bot", text: aiBotTip(s, uid) + "." })].filter(Boolean);
  };
  const role = !s.dm && g().secured && g().roleOrder.some((rid) => !memberRoleWhy(s, uid, rid)) && mkEl("button", { type: "button", class: "pc-add", ico: "plus", title: me ? "Change your roles" : "Give or take roles", "aria-label": me ? "Change your roles" : "Give or take roles", "aria-haspopup": "menu", "aria-expanded": "false", onclick: (e) => rolesMenu(s, uid, e.currentTarget) }, mkEl("span", { text: "Add a role" })); // (the words only where nobody gave them one yet)

  // ---- drawn, and again when something on it changed (the + after the roles stays the same button: its menu may be open)
  const live = new Set(), part = (cls, kids) => fmLive((again) => { live.add(again); const x = mkEl("div", { class: cls }, kids().filter(Boolean)); emojify(x); x.hidden = !x.childNodes.length; return x; });
  const top = part("pc-top", () => cardTop(s, cardInfo(s, uid, name), { say: me ? status : null })), big = part("pc-acts row", acts);
  const more = part("pc-more", () => [...notes(), cardMore(s, cardInfo(s, uid, name), { facts: facts(), role })]);
  const sees = () => { const i = cardInfo(s, uid, name), to = g().timeouts.get(uid), b = g().bans.get(uid); return JSON.stringify([i, [...(i.ends || [])], i.tz && tzText(i.tz), timedOut(s, uid) && to, b, iCan(s, P.BAN), warnCount(s, uid), serversWith(uid).map((x) => x.id + x.name), (g().roster.get(uid) || {}).left]); };
  let was = sees();
  const tick = setInterval(() => {
    const now = sees();
    if (now === was || w.el.querySelector(".pc-acts :is(.fb-busy, .fb-done)")) return; // (a button that says how it went keeps saying it)
    was = now;
    for (const again of live) again();
  }, 1000);
  const w = dialogBox({
    id: "dlgProfile", cls: "pcard-dlg", title: "Profile: " + shown(), at: anchor && anchor.isConnected ? anchor : null, head: [top, big],
    tools: [{ icon: "more", label: "More", run: (_, b) => memberMenu(s, { s: uid, n: cardInfo(s, uid, name).name }, b, { skip: ["profile", "message", "profile-edit", under.length && "mention"], into, align: "end" }) }],
    body: [more, !me && pnoteBox(uid), fmMore({ label: "Safety number", desc: me ? "So others can be sure it's you" : "To be sure it's really them", icon: "shield" },
      mkEl("div", { class: "pc-safe" }, mkEl("div", { class: "safety", text: safetyNumber(uid) }), fmText(me ? "Others see this number for you. If it matches on their screen, they're talking to this browser." : `Compare this with what ${shown()} sees on their own profile (in person or on a call). If it matches, their messages really come from them.`, "muted")))],
    focus: "none", onclose: () => clearInterval(tick), // (it is there to be read: Tab goes to the first button)
  });
}
export function wireProfiles() {
  for (const id of ["log", "threadLog", "splitLog"]) $(id).addEventListener("click", (e) => {
    const at = e.target.closest && e.target.closest(":is(.text, .poll, .checklist, .evt) .at:not(button *)"); // (a click on a poll's answer votes)
    if (!at) return;
    const s = rowMsg(at.closest(".msg") || at).s, who = atWho(s, at);
    if (who) { e.stopPropagation(); openProfile(s, who.s, who.n, at); }
  });
}

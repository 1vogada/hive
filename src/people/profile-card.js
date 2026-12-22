import { clean, UID_RE } from "../shared/basics.js";
import { P, topPos } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { iCan, isOwner, rolesOf } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { rotateKey } from "../protected/wraps.js";
import { banInvNote, banRevokeInvites } from "../protected/invites.js";
import { mkEl, renderServerSettings, safetyNumber, SD } from "../server/settings-dialog.js";
import { memberRoleItems } from "../server/members.js";
import { endPick } from "../server/ends.js";
import { badgeItems, badgesOf } from "../server/badges.js";
import { warnItems } from "../server/warnings.js";
import { aiBotTip, aiMemberItems, isBotUid } from "../server/ai-modes.js";
import { avatarRef, memberByName, srvName } from "./profiles.js";
import { pnoteBox } from "./private-notes.js";
import { myNick, myNickItems, nickItems, nickOf } from "./nicknames.js";
import { profileCardEl } from "./pictures.js";
import { editProfileDialog } from "./edit-profile.js";
import { cur } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { chanAccItems } from "../render/members.js";
import { ask } from "../ui/dialogs.js";
import { closeMenu, openMenu } from "../ui/menus.js";
import { insertMention } from "../chat/actions.js";
import { T } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";
import { dmOpenFrom } from "../dm/direct.js";
import { friendCardBtn } from "../dm/friend-actions.js";

// --- the profile card: click a name or picture anywhere. A <dialog> (Esc and a click outside close
// it), next to what was clicked on wide screens, a bottom sheet on phones.
export function openProfile(s, uid, name, anchor) {
  if (!s || !s.g || !UID_RE.test(uid || "")) return;
  closeMenu();
  let dlg = $("dlgProfile");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgProfile", class: "pcard-dlg", "aria-label": "Profile" });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
  }
  const g = s.g, r = g.roster.get(uid) || null, n = (r && r.name) || name || nameOf(s, uid);
  const nick = myNick(uid) || nickOf(s, uid), shown = nick || n, said = nickOf(s, uid) || n; // (my private nickname first; said: what others see)
  const pres = s.members.find((x) => x.s === uid);
  const mod = profileModItems(s, uid, shown);
  const info = {
    uid, name: n, nick: nick && nick !== n ? nick : "", pr: r ? r.pr : "", about: r ? r.about : "", av: avatarRef(s, uid), bn: r ? r.bn : null, ac: r ? r.ac : null, tz: r ? r.tz : null, bd: r ? r.bd : null, ns: r ? r.ns : null, badges: badgesOf(s, uid),
    cs: pres ? pres.cs : uid === s.me ? prefs.custom : null, st: pres ? pres.st : "offline",
    roles: g.secured ? rolesOf(g, uid).map((rid) => g.roles.get(rid)) : [], ends: g.roleEnds.get(uid), joined: r && r.joined, owner: g.secured && uid === g.owner, you: uid === s.me,
    bot: isBotUid(s, uid) ? aiBotTip(s, uid) : null, // the BOT tag next to the name (AI modes)
  };
  const card = profileCardEl(s, info);
  const body = card.querySelector(".pc-body");
  if (uid !== s.me) body.append(pnoteBox(uid)); // (private notes)
  body.append(
    mkEl("details", { class: "pc-sec pc-safety" }, mkEl("summary", { text: "Safety number" }),
      mkEl("div", { class: "safety", text: safetyNumber(uid) }),
      mkEl("p", { class: "muted small", text: uid === s.me ? "Others see this number for you. If it matches on their screen, they're talking to this browser." : `Compare this with what ${shown} sees on their own profile (in person or on a call). If it matches, their messages really come from them.` })),
    mkEl("div", { class: "row pc-actions" },
      uid === s.me ? mkEl("button", { type: "button", class: "primary", text: "Edit profile", onclick: () => { dlg.close(); editProfileDialog(); } })
        : mkEl("button", { type: "button", class: "primary", text: "Mention", onclick: () => { dlg.close(); insertMention(said, !!(anchor && anchor.closest && anchor.closest("#threadPane"))); } }),
      uid !== s.me && mkEl("button", { type: "button", text: "Message", onclick: () => { dlg.close(); dmOpenFrom(s, uid); } }),
      uid !== s.me && friendCardBtn(s, uid, () => dlg.close()),
      mod.length && mkEl("button", { type: "button", class: "icon-btn", ico: "more", title: "More", "aria-label": "More options", onclick: (e) => { const b = e.currentTarget.getBoundingClientRect(); openMenu(b.left, b.bottom + 4, [{ title: shown }, ...mod], null, "member"); } })));
  card.querySelector(".pc-banner").append(mkEl("button", { type: "button", class: "pc-x", ico: "x", title: "Close (Esc)", "aria-label": "Close", onclick: () => dlg.close() }));
  dlg.textContent = "";
  dlg.append(card);
  dlg.style.left = dlg.style.top = "";
  dlg.classList.remove("anchored");
  if (!dlg.open) dlg.showModal();
  if (anchor && anchor.getBoundingClientRect && !phoneLayout()) {
    const a = anchor.getBoundingClientRect(), w = dlg.offsetWidth, h = dlg.offsetHeight;
    let x = a.right + 10;
    if (x + w > innerWidth - 8) x = a.left - w - 10;
    if (x < 8) x = Math.max(8, Math.min(innerWidth - w - 8, a.left));
    dlg.classList.add("anchored");
    dlg.style.left = x + "px";
    dlg.style.top = Math.max(8, Math.min(innerHeight - h - 8, a.top - 20)) + "px";
  }
  const first = dlg.querySelector(".pc-actions button:not([disabled])");
  if (first) first.focus({ preventScroll: true });
}
export function wireProfiles() {
  for (const id of ["log", "threadLog"]) $(id).addEventListener("click", (e) => {
    const at = e.target.closest && e.target.closest(".text .at");
    if (!at) return;
    const s = id === "threadLog" ? T.s : cur(), uid = memberByName(s, at.textContent.slice(1));
    if (uid) { e.stopPropagation(); openProfile(s, uid, at.textContent.slice(1), at); }
  });
}
// the card's ⋯ menu: what I may do to this member (moderation slots in here)
function profileModItems(s, uid, shown) {
  return [
    ...nickItems(s, uid), // Change nickname… / Reset nickname
    ...myNickItems(uid, srvName(s, uid)), // a private nickname (only I see it)
    ...memberRoleItems(s, uid), // Roles ▸ and Edit roles…
    ...badgeItems(s, uid), // Badges…
    { label: "Copy user id", icon: "⧉", run: () => copy(uid, "User id copied") },
    ...aiMemberItems(s, uid), // Mark as bot / Remove bot tag (AI modes)
    ...chanAccItems(s, uid), // Add to / Remove from #channel
    ...modItems(s, uid, shown),
  ].filter(Boolean);
}
// timeout / kick / ban for a member, when I may (the same rules as checkMod)
function mayMod(s, uid, perm) {
  const g = s.g;
  return !!g && g.secured && uid !== s.me && uid !== g.owner && iCan(s, perm) && (isOwner(s) || topPos(g, uid) < topPos(g, s.me));
}
export function modItems(s, uid, name) {
  const to = s.g && s.g.timeouts.get(uid), timedOut = to && to.until > Date.now();
  const items = [
    mayMod(s, uid, P.TIMEOUT) && (timedOut ? { label: "Remove timeout", icon: "⏱", run: () => modFlow(s, uid, name, "untimeout") } : { label: `Timeout ${name}…`, icon: "⏱", danger: true, run: () => modFlow(s, uid, name, "timeout") }),
    mayMod(s, uid, P.KICK) && { label: `Kick ${name}…`, icon: "👢", danger: true, run: () => modFlow(s, uid, name, "kick") },
    mayMod(s, uid, P.BAN) && { label: `Ban ${name}…`, icon: "🔨", danger: true, run: () => modFlow(s, uid, name, "ban") },
    ...warnItems(s, uid, name), // Warn… / Warnings (warnings)
  ].filter(Boolean);
  return items.length ? ["-", ...items] : [];
}
const TIMEOUTS = [["60s", "60 seconds", 6e4], ["5m", "5 minutes", 3e5], ["10m", "10 minutes", 6e5], ["1h", "1 hour", 36e5], ["1d", "1 day", 864e5], ["1w", "1 week", 6048e5]];
async function modFlow(s, uid, name, kind) {
  const pc = $("dlgProfile");
  if (pc && pc.open) pc.close();
  const did = kind === "untimeout" ? `${name}'s timeout is lifted` : kind === "timeout" ? `${name} is timed out` : kind === "kick" ? `${name} was kicked` : `${name} was banned`;
  if (kind === "untimeout") await withFeedback(null, () => sendGov(s, { k: "timeout", uid, until: 0 }), { done: did, fail: "Timeout not lifted" });
  else {
    const end = kind === "ban" ? endPick("Forever") : null;
    const res = await ask({
      title: kind === "timeout" ? `Timeout ${name}` : kind === "kick" ? `Kick ${name}` : `Ban ${name}`,
      hint: kind === "timeout" ? "They can still read, but can't send, react or start threads until it runs out."
        : kind === "kick" ? "They leave the server. They can come back with the invite link."
        : "They leave the server, can't come back while the ban lasts, and whatever they send is hidden. Their earlier messages stay. After a ban with an end they need an invite to come back."
          + (s.g.prot && [...s.g.invites.values()].some((i) => i && !i.revoked) ? " Open invites are revoked too: they could read the links, so they could come back as someone new." : ""),
      placeholder: "Reason (optional, shows in the audit log)", ok: kind === "timeout" ? "Timeout" : kind === "kick" ? "Kick" : "Ban", max: 200,
      select: kind === "timeout" ? { label: "Duration", value: "10m", options: TIMEOUTS.map(([v, l]) => [v, l]) } : null,
      extra: end && end.el,
      run: (res) => {
        const reason = clean(typeof res === "string" ? res : res.value, 200);
        const ev = { k: kind, uid };
        if (reason) ev.reason = reason;
        if (end) { const t = end.get(); if (t) ev.until = t; }
        if (kind === "timeout") ev.until = Date.now() + (TIMEOUTS.find((t) => t[0] === res.choice) || TIMEOUTS[2])[2];
        return sendGov(s, ev);
      },
      fb: kind === "timeout" ? { busy: "Timing out…", done: "Timed out", fail: "Not timed out" } : kind === "kick" ? { busy: "Kicking…", done: "Kicked", fail: "Not kicked" } : { busy: "Banning…", done: "Banned", fail: "Not banned" },
    });
    if (res === null) return;
    toast(did);
    // protected: a new server key for everyone else, and the database stops taking their posts
    if (s.g.prot && (kind === "kick" || kind === "ban")) {
      const inv = kind === "ban" ? banInvNote(await banRevokeInvites(s)) : "";
      try { await rotateKey(s); toast(`${name} was ${kind === "kick" ? "kicked" : "banned"}. The server key changed: they can't read or post anything new.` + inv); }
      catch (e) { console.error(e); toast(`${name} is out, but the server key didn't change: ${e.message} (Server settings → Overview → Reset server key).` + inv); }
    }
  }
  if (SD.s === s) renderServerSettings();
}

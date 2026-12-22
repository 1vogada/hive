import { UID_RE } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { rolesOf } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { safetyNumber } from "../server/settings-dialog.js";
import { badgesOf } from "../server/badges.js";
import { aiBotTip, isBotUid } from "../server/ai-modes.js";
import { avatarRef, memberByName } from "./profiles.js";
import { pnoteBox } from "./private-notes.js";
import { myNick, nickOf } from "./nicknames.js";
import { profileCardEl } from "./pictures.js";
import { editProfileDialog } from "./edit-profile.js";
import { phoneLayout } from "../render/panes.js";
import { memberMenu } from "../menus/member.js";
import { insertMention } from "../chat/actions.js";
import { prefs } from "../settings/prefs.js";
import { dmOpenFrom } from "../dm/direct.js";
import { friendCardBtn } from "../dm/friend-actions.js";
import { rowMsg } from "../features/split.js";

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
      mkEl("button", { type: "button", class: "icon-btn", ico: "more", title: "More", "aria-label": "More options", onclick: (e) => memberMenu(s, { s: uid, n }, e.currentTarget, { skip: ["profile", "message", "mention", "profile-edit"] }) })));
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
  for (const id of ["log", "threadLog", "splitLog"]) $(id).addEventListener("click", (e) => {
    const at = e.target.closest && e.target.closest(".text .at");
    if (!at) return;
    const s = rowMsg(at).s, uid = memberByName(s, at.textContent.slice(1));
    if (uid) { e.stopPropagation(); openProfile(s, uid, at.textContent.slice(1), at); }
  });
}

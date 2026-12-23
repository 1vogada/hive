import { UID_RE } from "../shared/basics.js";
import { copy, isTouch } from "../core/helpers.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { isOwner, rolesOf } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { closeServerSettings, memberAvatar, uidTag } from "../server/settings-dialog.js";
import { transferTo } from "../server/members.js";
import { closeProfile, openProfile } from "../people/profile-card.js";
import { dispName, rosterOf, srvName } from "../people/profiles.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { insertMention } from "../chat/actions.js";
import { STATUSES } from "../settings/prefs.js";
import { DM, peerOf } from "../dm/friends.js";
import { dmOpenFrom } from "../dm/direct.js";

// ---------- a person's menu ----------
// Right-click a name or a picture (member list, a message, an @mention), the ⋯ on the profile card and in Server settings →
// Members. c: {s, uid, name: what they call themselves, shown: what I see, said: what others here see, me, signed (a real
// account: older apps' people have no key), ek, into: which message box a mention goes to, caller: as they are in a call
// (calls/view.js)}. A friend in Home and a direct
// message are about a person too: kinds "friend" and "dm" (dm/home.js), with the same c. Their entries come from
// dm/friend-actions.js, people/nicknames.js, server/members.js, server/badges.js, server/warnings.js...
export function personCtx(s, uid, name, into = false) {
  const signed = UID_RE.test(uid || ""), r = signed && peerOf(uid), ro = signed && rosterOf(s, uid);
  return { s, uid, name: (ro && ro.name) || name || (signed ? nameOf(s, uid) : ""), shown: signed ? dispName(s, uid, name) : name, said: signed ? srvName(s, uid, name) : name, me: uid === s.me, signed, ek: (ro && ro.ek) || (r && r.ek) || null, into };
}
export function personHead(c) {
  const on = c.s.members.find((x) => x.s === c.uid), st = on ? STATUSES[on.st] || "Online" : "Offline", cs = on && on.cs;
  const roles = c.s.g && c.s.g.secured && c.signed ? rolesOf(c.s.g, c.uid).map((id) => c.s.g.roles.get(id).name) : [];
  return {
    title: c.shown, sub: (cs && [cs.e, cs.t].filter(Boolean).join(" ")) || [st, c.s.g && c.s.g.secured && c.uid === c.s.g.owner ? "Owner" : roles[0]].filter(Boolean).join(" · "),
    pic: () => memberAvatar(c.name, c.uid, "avatar", c.s), tip: "View profile", run: c.signed ? () => openProfile(c.s, c.uid, c.name) : null,
  };
}
// table: the list in Server settings → Members, which goes by the names everyone sees
export function memberMenu(s, who, at, o = {}) {
  const c = personCtx(s, who.s, who.n, o.into);
  return openKind("member", at, { ...c, shown: o.table ? c.name : c.shown, table: o.table, caller: o.caller }, o);
}

menuKind("member", { at: 20, name: "Person", icon: "user", where: `${isTouch ? "Hold" : "Right-click"} a name or a picture`, quick: ["profile", "message", "mention"], open: ["main"], head: personHead });
menuAdd("member", "main", [
  { id: "profile", name: "View profile", short: "Profile", icon: "user", at: 10, make: (c) => c.signed && { run: () => openProfile(c.s, c.uid, c.name, null, c.into) } },
  { id: "message", name: "Message", icon: "chat", at: 20, make: (c) => c.signed && !c.me && DM.social && { run: () => { if (c.table) closeServerSettings(); dmOpenFrom(c.s, c.uid); } } },
  { id: "mention", name: "Mention", icon: "at", at: 30, make: (c) => !c.me && !c.table && { run: () => { closeProfile(); insertMention(c.said, c.into); } } }, // (the name others see; from the ⋯ of the card, which is in the way)
  { id: "profile-edit", name: "Edit profile", short: "Edit", icon: "edit", at: 40, make: (c) => c.me && { run: () => editProfileDialog() } },
]);
menuAdd("member", "share", [
  { id: "copy-name", name: "Copy name", icon: "copy", at: 10, make: (c) => ({ run: () => copy(c.shown, "Copied") }) },
  { id: "copy-id", name: "Copy user id", short: "Copy id", icon: "key", at: 20, make: (c) => c.signed && { value: uidTag(c.uid), run: () => copy(c.uid, "User id copied") } },
]);
menuAdd("member", "danger", { id: "owner", name: "Make them the owner", short: "Owner", icon: "crown", at: 95, make: (c) => c.table && isOwner(c.s) && !c.me && { label: "Transfer ownership", danger: true, run: () => transferTo(c.s, c.uid) } });

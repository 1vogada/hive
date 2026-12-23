import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { copy } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { iCan } from "../server/governance.js";
import { claimFlow, mayClaim } from "../server/legacy-claim.js";
import { gated, locked } from "../protected/keys.js";
import { copyInvite, showInviteQr } from "../protected/invites.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { needsWelcome, openWelcome } from "../server/welcome.js";
import { openRolePicker, rpOffered } from "../server/role-picker.js";
import { openServerSettings, rosterAll, SRV_TABS } from "../server/settings-dialog.js";
import { addCategoryFlow } from "../channels/new-channel.js";
import { createFlow, joinFlow } from "../server/new-server.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { cur, serverPic, unreadOf } from "../render/render.js";
import { markRead, openServer } from "../ui/navigation.js";
import { newKinds } from "./channel.js";
import { leaveFlow, renameServer } from "../chat/flows.js";

// ---------- a server's menu ----------
// Right-click a server in the rail, or its name over the channel list. c: {s}. Other entries: settings/notify-levels.js,
// ui/server-folders.js, settings/chatbox.js, chat/delivery.js (receipts), features/edit-history.js, server/panic.js, plugins...
const serverHead = (s) => {
  const n = s.g ? rosterAll(s).length : s.members.length, on = s.members.filter((m) => m.st !== "invisible").length;
  return { title: s.name, sub: [n > 1 && `${n} members`, on > 0 && `${on} online`].filter(Boolean).join(" · ") || "Only you so far", pic: () => serverPic(s) };
};
export const serverMenuAt = (s, at) => openKind("server", at, { s });
const invites = (s) => iCan(s, P.CREATE_INVITE) && !locked(s);
const there = (s) => { if (S.current !== s.id) openServer(s.id); };
menuKind("server", { at: 60, name: "Server", icon: "home", where: "Right-click a server, or click its name over the channels", quick: ["read", "invite", "mute", "settings"], open: ["notify", "edit"],
  head: ({ s }) => serverHead(s), owner: ({ s }) => (S.current === s.id ? null : $("serverList").querySelector(`.rail-btn[data-server="${CSS.escape(s.id)}"]`)) });
menuAdd("server", "main", [
  { id: "claim", name: "Claim ownership", short: "Claim", icon: "crown", at: 5, make: ({ s }) => mayClaim(s) && { run: () => claimFlow(s) } },
  { id: "rules", name: "Read the rules", short: "Rules", icon: "rules", at: 10, make: ({ s }) => s.g && s.g.secured && needsWelcome(s) && { run: () => openWelcome(s) } },
  { id: "invite", name: "Invite people", short: "Invite", icon: "user-plus", at: 20, make: ({ s }) => invites(s) && { run: () => openInviteDialog(s) } },
  { id: "me", name: "Your nickname and picture here", short: "Nickname", icon: "user", at: 40, make: ({ s }) => s.g && { run: () => editProfileDialog(s) } },
  { id: "roles", name: "Pick your roles", short: "Roles", icon: "tag", at: 50, make: ({ s }) => !needsWelcome(s) && rpOffered(s) && { run: () => openRolePicker(s) } }, // (role picker)
]);
menuAdd("server", "notify", { id: "read", name: "Mark all as read", short: "Read", icon: "check", at: 10, make: ({ s }) => unreadOf(s) > 0 && { value: `${unreadOf(s)} new`, run: () => markRead(s) } });
menuAdd("server", "org", [
  { id: "new", name: "New channel", short: "New", icon: "plus", at: 10, make: ({ s }) => iCan(s, P.MANAGE_CHANNELS) && { sub: () => [...newKinds(s), "-", { label: "Category", icon: "folder", hint: "Groups channels in the list", run: () => { there(s); addCategoryFlow(s); } }] } },
]);
menuAdd("server", "edit", [
  { id: "settings", name: "Server settings", short: "Settings", icon: "gear", at: 10, make: ({ s }) => s.g && { run: () => openServerSettings(s) } },
  { id: "pages", name: "Go to a settings page", short: "Pages", icon: "list", at: 11, make: ({ s }) => s.g && { label: "Settings pages", search: "Search the pages", sub: () => settingsPages(s) } },
  { id: "rename", name: "Rename server", short: "Rename", icon: "edit", at: 20, make: ({ s }) => iCan(s, P.MANAGE_SERVER) && { run: () => renameServer(s) } },
]);
menuAdd("server", "share", [
  { id: "invite-link", name: "Quick invite link", short: "Link", icon: "link", at: 10, make: ({ s }) => invites(s) && { value: gated(s) ? "7 days" : "", sub: () => [
    { label: "Copy the link", icon: "copy", run: () => copyInvite(s) }, { label: "Show it as a QR code", icon: "qr", run: () => showInviteQr(s) },
    "-", { label: "More ways to invite", icon: "user-plus", run: () => openInviteDialog(s) }] } },
  { id: "copy-name", name: "Copy name", icon: "copy", at: 30, make: ({ s }) => ({ run: () => copy(s.name, "Copied") }) },
  { id: "like", name: "New server like this one", short: "Copy", icon: "copy", at: 40, make: ({ s }) => s.g && s.g.secured && { hint: "Its channels and roles, no messages", run: () => createFlow(s) } }, // (copy a server's layout)
]);
menuAdd("server", "danger", { id: "leave", name: "Leave server", short: "Leave", icon: "logout", at: 90, make: ({ s }) => ({ danger: true, run: () => leaveFlow(s) }) });
// every page of its settings, as the settings' own list shows them
function settingsPages(s) {
  let grp = "";
  return SRV_TABS.filter((t) => !t.show || t.show(s)).flatMap((t) => {
    const head = t.grp && t.grp !== grp ? [{ title: t.grp }] : [];
    grp = t.grp || grp;
    return [...head, { label: t.label, icon: t.icon, run: () => openServerSettings(s, t.id) }];
  });
}
// ---- the + at the bottom of the rail
export function addMenu(at) {
  return openMenu(at, [
    { label: "Create a server", icon: "plus", hint: "Yours, with its own channels and roles", run: () => createFlow() },
    { label: "Join with an invite", icon: "link", hint: "Paste a link someone sent you", run: () => joinFlow() },
  ], { kind: "add", label: "Add a server", side: "right", head: { title: "Add a server", icon: "plus" } });
}
// ---- the invite button in the channel header: right-click for the quick ways
export function inviteMenu(at) {
  const s = cur();
  return s && openMenu(at, [
    { label: "Invite people", icon: "user-plus", run: () => openInviteDialog(s) },
    invites(s) && { label: gated(s) ? "Copy a 7-day link" : "Copy invite link", icon: "link", run: () => copyInvite(s) },
    invites(s) && { label: "Show QR code", icon: "qr", run: () => showInviteQr(s) },
  ], { kind: "invite", label: "Invite people", align: "end" });
}
const folderPic = (color) => mkEl("span", { class: "mn-folder", style: `--fc:${color}`, ico: "folder" });

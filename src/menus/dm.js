import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { iCan, isOwner } from "../server/governance.js";
import { fmtDate, memberAvatar, uidTag } from "../server/settings-dialog.js";
import { openProfile } from "../people/profile-card.js";
import { boxFor } from "../chat/incoming.js";
import { pinsMenu } from "../chat/read-markers.js";
import { cur, unreadOf } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { exportChannelFlow } from "../chat/export.js";
import { personCtx } from "./member.js";
import { canManageServer } from "../chat/delivery.js";
import { openUserSettings } from "../settings/page.js";
import { VO_DEF } from "../features/view-once.js";
import { openSearchPanel } from "../chat/search.js";
import { peerOf } from "../dm/friends.js";
import { dmChan, dmClose, dmOpenWith, dmServerOf } from "../dm/direct.js";
import { dmkState } from "../dm/turns.js";
import {
  dmShown, dmTitle, groupAvatarEl, groupMembers, groupSize, peerAvatarEl, peerName, peerStatus, serverWith, ST_LABEL,
} from "../dm/names.js";
import { groupAddFlow, groupCreateFlow, groupLeave, groupRemove, groupRename } from "../dm/groups.js";
import { dmMarkRead, openFriends } from "../dm/home.js";
import { CALL, callAllowed, callsUrl } from "../calls/core.js";
import { canCall, joinCall } from "../calls/room.js";
import { canJumpDate, jumpDateDialog } from "../chat/jump-date.js";

// ---------- the menus of a direct message, a group and a friend ----------
// Right-click a conversation in Home (or its bubble in the rail), its name on top, its ⋯; a friend in the friends list. c:
// {s, ch: its one channel, one: between two people}, and who the other one is (menus/member.js personCtx), so that what
// other features add for a person fits here too. A friend's c has no ch, and s is any server we share (or null).
const dmCtx = (s) => ({ ...(s.dm.kind === "dm" ? { ...personCtx(s, s.dm.uid, peerName(s.dm.uid, true)), shown: peerName(s.dm.uid), said: peerName(s.dm.uid, true) } : {}), s, ch: dmChan(s), one: s.dm.kind === "dm" });
export const dmMenu = (s, at, o) => openKind("dm", at, dmCtx(s), o); // (o: more entries, from whoever opens it)
export function friendMenu(uid, at) {
  const r = peerOf(uid);
  return openKind("friend", at, { s: dmServerOf(uid) || serverWith(uid) || null, uid, name: peerName(uid, true), shown: peerName(uid), said: peerName(uid, true), me: uid === ID.uid, signed: true, ek: (r && r.ek) || null });
}
const mayRun = ({ s, ch, one }) => !!ch && (one || iCan(s, P.MANAGE_CHANNELS, ch)); // (between two people either may, in a group its owner)
const inCall = (s, ch) => !!CALL.me && CALL.me.s === s && CALL.me.ch === ch;
export const mayRing = (s, ch) => !!s && !!s.dm && !!ch && !!callsUrl() && canCall() && callAllowed(s, s.me, ch) && dmShown(s) && !inCall(s, ch);
const inThatChat = async ({ s, ch }, run) => { if (cur() !== s || s.current !== ch) await openServer(s.id, ch); if (cur() === s) run(); };

menuKind("dm", { at: 70, name: "Direct message", icon: "send", where: `${isTouch ? "Hold" : "Right-click"} a conversation, or its ⋯`, quick: ["read", "call", "mute", "profile"], open: ["main"],
  head: ({ s, one, uid }) => ({ title: dmTitle(s), sub: one ? ST_LABEL[peerStatus(uid)] : groupSize(s), pic: () => (one ? peerAvatarEl(uid, "avatar") : groupAvatarEl(s, "avatar")) }),
  owner: ({ s }) => document.querySelector(`#channelList [data-dm="${CSS.escape(s.id)}"]`) });
menuKind("friend", { at: 80, name: "Friend", icon: "users", where: `${isTouch ? "Hold" : "Right-click"} someone in your friends list, or their ⋯`, quick: ["message", "call", "profile"], open: ["main"],
  head: ({ uid, shown }) => ({ title: shown, sub: [ST_LABEL[peerStatus(uid)], uidTag(uid)].join(" · "), pic: () => peerAvatarEl(uid, "avatar") }),
  owner: ({ uid }) => document.querySelector(`#homePage .ls-row[data-id="${CSS.escape(uid)}"]`) });

menuAdd("dm", "main", [
  { id: "profile", name: "View profile", short: "Profile", icon: "user", at: 10, make: ({ s, one, uid, shown }) => one && { run: () => openProfile(s, uid, shown) } },
  { id: "call", name: "Call", icon: "phone", at: 20, make: ({ s, ch }) => mayRing(s, ch) && { run: () => joinCall(s, ch) } },
  { id: "video", name: "Video call", short: "Video", icon: "camera", at: 21, make: ({ s, ch }) => mayRing(s, ch) && { run: () => joinCall(s, ch, { cam: true }) } },
  { id: "people", name: "Members", icon: "users", at: 25, make: ({ s, one }) => !one && { value: String(groupMembers(s).length), search: groupMembers(s).length > 9 && "Search members",
    sub: () => groupMembers(s).map((r) => ({ label: r.uid === s.me ? r.name + " (you)" : peerName(r.uid), pic: () => memberAvatar(r.name, r.uid, "avatar", s), value: r.uid === s.g.owner ? "Owner" : "", run: () => openProfile(s, r.uid, r.name) })) } },
  { id: "add", name: "Add people", short: "Add", icon: "user-plus", at: 26, make: ({ s, one }) => !one && isOwner(s) && { run: () => groupAddFlow(s) } },
  { id: "search", name: "Search in here", short: "Search", icon: "search", at: 30, make: (c) => c.ch && { run: () => inThatChat(c, () => openSearchPanel("")) } },
  { id: "pins", name: "Pinned messages", short: "Pins", icon: "pin", at: 40, make: (c) => { const n = c.ch ? boxFor(c.s, c.ch).pins.size : 0; return n > 0 && { value: String(n), run: () => inThatChat(c, pinsMenu) }; } },
  { id: "date", name: "Jump to a date", short: "Date", icon: "calendar", at: 50, make: (c) => c.ch && canJumpDate(c.s, c.ch) && { run: () => inThatChat(c, () => jumpDateDialog()) } },
]);
menuAdd("friend", "main", [
  { id: "profile", name: "View profile", short: "Profile", icon: "user", at: 10, make: ({ s, uid, shown }) => s && { run: () => openProfile(s, uid, shown) } },
  { id: "message", name: "Message", icon: "chat", at: 20, make: ({ uid }) => { const r = peerOf(uid); return r && !r.blk && r.st === "friend" && { run: () => dmOpenWith(uid) }; } },
  { id: "call", name: "Call", icon: "phone", at: 30, make: ({ uid }) => { const r = peerOf(uid), s = dmServerOf(uid), ch = dmChan(s); return r && !r.blk && r.st === "friend" && mayRing(s, ch) && { run: () => joinCall(s, ch) }; } },
]);
menuAdd("dm", "notify", { id: "read", name: "Mark as read", short: "Read", icon: "check", at: 10, make: ({ s }) => unreadOf(s) > 0 && { value: `${unreadOf(s)} new`, run: () => dmMarkRead(s) } });
menuAdd("dm", "org", { id: "close", name: "Close conversation", short: "Close", icon: "x", at: 90, make: ({ s, one }) => one && { hint: "Until there is a new message", run: () => dmClose(s) } });
menuAdd("dm", "edit", [
  { id: "rename", name: "Rename group", short: "Rename", icon: "edit", at: 10, make: ({ s, one }) => !one && isOwner(s) && { run: () => groupRename(s) } },
  // the AI helper here (AI modes)
  { id: "ai", name: "AI helper", icon: "sparkle", at: 70, make: (c) => mayRun(c) && { hint: "Drafts with your own AI key, recent messages can go along", on: (chanOf(c.s.g, c.ch) || {}).aiHelper === true,
    set: (on) => withFeedback(null, () => sendGov(c.s, { k: "channel-settings", id: c.ch, aiHelper: on }), { done: on ? "AI helper allowed here" : "AI helper off here", fail: "Not changed" }) } },
  { id: "viewonce", name: "View-once mode", short: "View once", icon: "eye", at: 80, make: ({ s }) => canManageServer(s, s.me) && { hint: "Messages disappear once they're seen", on: !!s.vo, set: (on) => dmViewOnce(s, on) } },
  // the key between two people changes by itself (dm/turns.js): when it last did, or what it is waiting for
  { id: "keys", name: "Message keys", short: "Keys", icon: "key", at: 90, make: ({ s, one }) => {
    if (!one) return null;
    const k = dmkState(s);
    return { value: k.on ? "Changed " + fmtDate(k.at) : "First key", run: () => toast(k.on ? "This conversation gets a new key every day you both use it. A stolen key can't open what was sent under the others." : "Both of you need to open the newest Hive once. Until then this conversation keeps its first key.", { ms: 9000 }) };
  } },
]);
menuAdd("dm", "share", { id: "export", name: "Export messages…", short: "Export", icon: "download", at: 30, make: ({ s, ch }) => ch && { run: () => exportChannelFlow(s, ch) } });
menuAdd(["dm", "friend"], "share", { id: "copy-id", name: "Copy user id", short: "Copy id", icon: "key", at: 20, make: ({ uid }) => uid && { value: uidTag(uid), run: () => copy(uid, "User id copied") } });
menuAdd("dm", "danger", [
  { id: "remove", name: "Remove someone", short: "Remove", icon: "user-x", at: 80, make: ({ s, one }) => {
    const others = one || !isOwner(s) ? [] : groupMembers(s).filter((r) => r.uid !== s.me);
    return others.length > 0 && { danger: true, sub: () => others.map((r) => ({ label: peerName(r.uid), hint: uidTag(r.uid), value: r.name === peerName(r.uid) ? "" : r.name, pic: () => memberAvatar(r.name, r.uid, "avatar", s), run: () => groupRemove(s, r.uid) })) };
  } },
  { id: "leave", name: "Leave group", short: "Leave", icon: "logout", at: 90, make: ({ s, one }) => !one && { danger: true, run: () => groupLeave(s) } },
]);
export function dmViewOnce(s, on) {
  return withFeedback(null, () => sendGov(s, on ? { k: "server-setting", key: "viewonce", value: "on", grace: VO_DEF.grace, max: VO_DEF.max } : { k: "server-setting", key: "viewonce", value: "off" }),
    { done: on ? "View-once mode is on: messages disappear once they're seen" : "View-once mode is off for new messages", fail: "Not changed" });
}
// ---- Home itself: its name on top, or the empty part of the list
export function homeMenu(at) {
  return openMenu(at, [
    { label: "Add a friend", icon: "user-plus", hint: "By their Hive username", run: () => openFriends("add") },
    { label: "New group", icon: "users", hint: "A conversation with several people", run: () => groupCreateFlow() },
    "-",
    { label: "Who can message you", icon: "lock", run: () => openUserSettings("privacy", "Who can send you direct messages") },
  ], { kind: "home", label: "Direct messages", head: { title: "Direct messages", icon: "chat" } });
}

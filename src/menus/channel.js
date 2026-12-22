import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { catOf, sideGroups } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { locked } from "../protected/keys.js";
import { chanIcon, openChannelSettings } from "../channels/settings.js";
import { CH_TYPES, isPostChan, isVoiceChan } from "../channels/forums.js";
import { channelInvite, cloneChannelFlow, openChanInfo } from "../channels/options.js";
import { boxFor } from "../chat/incoming.js";
import { pinsMenu } from "../chat/read-markers.js";
import { curChannel } from "../render/render.js";
import { channelSteps, closeCats, closedCats, moveCategory, placeChannel, toggleCat } from "../render/sidebar.js";
import { markRead, openServer } from "../ui/navigation.js";
import { exportChannelFlow } from "../chat/export.js";
import { dmMenu } from "./dm.js";
import {
  addCategoryFlow, addChannelFlow, deleteCategory, deleteChannel, renameCategory, renameChannel, setTopic,
} from "../chat/flows.js";
import { openSearchPanel } from "../chat/search.js";
import { callPeople, callsUrl } from "../calls/core.js";
import { canCall, joinCall } from "../calls/room.js";
import { allowPlain } from "../channels/encrypt.js";
import { canJumpDate, jumpDateDialog } from "../chat/jump-date.js";

// ---------- a channel's and a category's menu, and "new channel" ----------
// c: {s, chId, c: the channel, x: its settings (chanOf), mc: may I manage channels}. Other entries: settings/notify-levels.js,
// channels/notify-types.js, channels/slowmode.js, features/disappearing.js, features/split.js, channels/encrypt.js, channels/clear.js, plugins...
const chanRow = (id, k = "channel") => $("channelList").querySelector(`li[data-${k}="${CSS.escape(id)}"]`);
// what kind of channel it is, in words
function chanWords(s, c) {
  const x = chanOf(s.g, c.id) || {}, t = CH_TYPES[x.type] ? x.type : "text";
  return (c.plain ? "Not encrypted" : x.ann ? "Announcements" : CH_TYPES[t].label) + (c.plain ? "" : " channel");
}
const chanHead = (s, c) => ({ title: c.name, sub: c.topic || chanWords(s, c), icon: chanIcon(s, c) });
// opens the channel first when it isn't the one on screen, then does it there
async function inChannel({ s, chId }, run) {
  if (S.current !== s.id || s.current !== chId) await openServer(s.id, chId);
  const c = curChannel();
  if (S.current === s.id && c && c.id === chId) run();
}
export const channelCtx = (s, chId) => { const c = s.channels.get(chId); return c && { s, chId, c, x: chanOf(s.g, chId) || {}, mc: iCan(s, P.MANAGE_CHANNELS) }; };
export function channelMenu(s, chId, at) {
  if (s.dm) return dmMenu(s, at); // (a conversation's one channel is nobody's to rename or delete)
  const x = channelCtx(s, chId);
  return x && openKind("channel", at, x);
}
menuKind("channel", { at: 30, name: "Channel", icon: "hash", where: "Right-click a channel, or its ⚙", quick: ["read", "mute", "copy", "settings"], open: ["notify"], head: (c) => chanHead(c.s, c.c), owner: (c) => chanRow(c.chId) });
menuAdd("channel", "main", [
  { id: "join", name: "Join voice", short: "Join", icon: "phone", at: 10, make: ({ s, chId }) => callsUrl() && canCall() && isVoiceChan(s, chId) && { badge: callPeople(s, chId).length, run: () => joinCall(s, chId) } },
  { id: "search", name: "Search in here", short: "Search", icon: "search", at: 30, make: (x) => !isPostChan(x.s, x.chId) && { run: () => inChannel(x, () => openSearchPanel(`in:#${x.c.name} `)) } },
  { id: "pins", name: "Pinned messages", short: "Pins", icon: "pin", at: 40, make: (x) => { const n = boxFor(x.s, x.chId).pins.size; return n > 0 && { value: String(n), run: () => inChannel(x, pinsMenu) }; } },
  { id: "date", name: "Jump to a date", short: "Date", icon: "calendar", at: 50, make: (x) => canJumpDate(x.s, x.chId) && { run: () => inChannel(x, () => jumpDateDialog()) } },
  { id: "info", name: "Channel info", short: "Info", icon: "info", at: 60, make: (x) => ({ run: () => inChannel(x, () => openChanInfo()) }) },
  { id: "claude", name: "How Claude reads this", short: "Claude", icon: "bot", at: 70, make: ({ c }) => c.plain && { run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") } },
]);
menuAdd("channel", "notify", { id: "read", name: "Mark as read", short: "Read", icon: "check", at: 10, make: ({ s, chId }) => s.unread.get(chId) && { value: `${s.unread.get(chId)} new`, run: () => markRead(s, chId) } });
menuAdd("channel", "org", [
  { id: "move", name: "Move", icon: "swap", at: 10, make: ({ s, chId, mc }) => mc && { sub: () => moveList(s, chId) } },
  { id: "clone", name: "Make a copy of it", short: "Clone", icon: "copy", at: 20, make: ({ s, chId, mc }) => mc && { label: "Clone channel", run: () => cloneChannelFlow(s, chId) } },
]);
menuAdd("channel", "edit", [
  { id: "settings", name: "Channel settings", short: "Settings", icon: "gear", at: 10, make: ({ s, chId }) => ({ run: () => openChannelSettings(s, chId) }) },
  { id: "rename", name: "Rename channel", short: "Rename", icon: "edit", at: 20, make: ({ s, chId, mc }) => mc && { run: () => renameChannel(s, chId) } },
  { id: "topic", name: "Change topic", short: "Topic", icon: "text", at: 30, make: ({ s, chId, c, mc }) => mc && { label: c.topic ? "Change topic" : "Set a topic", run: () => setTopic(s, chId) } },
]);
menuAdd("channel", "share", [
  { id: "copy", name: "Copy name", short: "Copy", icon: "copy", at: 10, make: ({ c }) => ({ run: () => copy("#" + c.name, "Copied") }) },
  { id: "invite", name: "Invite to this channel", short: "Invite", icon: "user-plus", at: 20, make: ({ s, chId }) => s.g && s.g.prot && !locked(s) && (!s.g.secured || iCan(s, P.CREATE_INVITE)) && { run: () => channelInvite(s, chId) } },
  { id: "export", name: "Export messages", short: "Export", icon: "download", at: 30, make: ({ s, chId }) => !isPostChan(s, chId) && { run: () => exportChannelFlow(s, chId) } },
]);
menuAdd("channel", "danger", { id: "delete", name: "Delete channel", short: "Delete", icon: "trash", at: 90, make: ({ s, chId, mc }) => mc && { danger: true, run: () => deleteChannel(s, chId) } });
// Move ▸: a step up or down, or into a category
function moveList(s, chId) {
  const steps = channelSteps(s, chId), now = catOf(s, chId), into = (id) => () => placeChannel(s, chId, { cat: id, end: true });
  return [
    steps.up && { label: "Up", icon: "up", keep: true, run: () => placeChannel(s, chId, steps.up) },
    steps.down && { label: "Down", icon: "down", keep: true, run: () => placeChannel(s, chId, steps.down) },
    { title: "Into a category" },
    { label: "No category", picked: now === null, run: into(null) },
    ...s.catOrder.map((id) => ({ label: s.cats.get(id).name, picked: now === id, run: into(id) })),
    { label: "New category", icon: "plus", run: () => addCategoryFlow(s, chId) },
  ];
}

// ---- a category's: right-click its name
export function categoryMenu(s, catId, at) {
  const c = s.cats.get(catId), g = sideGroups(s, true).find((x) => x.cat === catId);
  return c && openKind("category", at, { s, catId, c, chs: g ? g.chs : [], mc: iCan(s, P.MANAGE_CHANNELS) });
}
menuKind("category", { at: 40, name: "Category", icon: "folder", where: "Right-click a category in the channel list", open: ["org"], owner: (x) => chanRow(x.catId, "cat"),
  head: ({ c, chs }) => ({ title: c.name, sub: `${chs.length} channel${chs.length === 1 ? "" : "s"}`, icon: "folder" }) });
menuAdd("category", "main", [
  { id: "fold", name: "Collapse category", short: "Collapse", icon: "chevup", at: 10, make: ({ s, catId }) => { const shut = closedCats(s).has(catId); return { label: shut ? "Expand category" : "Collapse category", icon: shut ? "chevdown" : "chevup", run: () => toggleCat(s, catId) }; } },
  { id: "fold-all", name: "Collapse all categories", short: "All", icon: "list", at: 20, make: ({ s }) => { const all = s.catOrder.every((id) => closedCats(s).has(id)); return s.catOrder.length > 1 && { label: all ? "Expand all categories" : "Collapse all categories", run: () => closeCats(s, !all) }; } },
]);
menuAdd("category", "notify", { id: "read", name: "Mark as read", short: "Read", icon: "check", at: 10, make: ({ s, chs }) => { const l = chs.filter((id) => s.unread.get(id)); return l.length > 0 && { value: `${l.length} channel${l.length === 1 ? "" : "s"}`, run: () => l.forEach((id) => markRead(s, id)) }; } });
menuAdd("category", "org", [
  { id: "new", name: "New channel here", short: "New", icon: "plus", at: 10, make: ({ s, catId, mc }) => mc && { sub: () => newKinds(s, catId) } },
  { id: "up", name: "Move up", icon: "up", at: 20, make: ({ s, catId, mc }) => mc && s.catOrder.indexOf(catId) > 0 && { run: () => moveCategory(s, catId, -1) } },
  { id: "down", name: "Move down", icon: "down", at: 21, make: ({ s, catId, mc }) => mc && s.catOrder.indexOf(catId) < s.catOrder.length - 1 && { run: () => moveCategory(s, catId, 1) } },
]);
menuAdd("category", "edit", { id: "rename", name: "Rename category", short: "Rename", icon: "edit", at: 10, make: ({ s, catId, mc }) => mc && { run: () => renameCategory(s, catId) } });
menuAdd("category", "danger", { id: "delete", name: "Delete category", short: "Delete", icon: "trash", at: 90, make: ({ s, catId, mc }) => mc && { danger: true, hint: "Its channels stay", run: () => deleteCategory(s, catId) } });

// ---- a new channel: the + in the channel list, a right-click on its empty part, New channel ▸
const VOICE_HINT = { voice: "Talk, with camera and screen sharing", stage: "A few speak, the rest listen" };
export function newKinds(s, catId = null) {
  const own = !!(s.g && s.g.secured), add = (...a) => () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s, ...a); };
  return [
    { label: "Text", icon: "hash", hint: "Messages, files and threads", run: add(false, catId) },
    own && { label: "Announcements", icon: "megaphone", hint: "Only moderators post, everyone reads", run: add(false, catId, true) },
    own && { label: "Forum", icon: "chat", hint: "Every post is a thread with a title", run: add(false, catId, false, "forum") },
    own && { label: "Media", icon: "image", hint: "A gallery of pictures and videos", run: add(false, catId, false, "media") },
    ...["voice", "stage"].map((t) => own && callsUrl() && { label: CH_TYPES[t].label, icon: CH_TYPES[t].icon, hint: VOICE_HINT[t], run: add(false, catId, false, t) }),
    allowPlain() && { label: "Open to Claude", icon: "unlock", hint: "Not encrypted", run: add(true, catId) }, // hidden: localStorage["hive-allow-plain"] = "1" (encrypting an open channel)
  ];
}
export function newChannelMenu(s, at, catId = null) {
  if (!iCan(s, P.MANAGE_CHANNELS)) return null;
  const cat = catId && s.cats.get(catId);
  return openMenu(at, [...newKinds(s, catId), !catId && "-", !catId && { label: "Category", icon: "folder", hint: "Groups channels in the list", run: () => addCategoryFlow(s) }],
    { kind: "newchannel", label: "New channel", head: { title: cat ? `New channel in ${cat.name}` : "New channel", sub: s.name, icon: "plus" } });
}
// a dot of a channel's emoji or icon, for lists of channels (quick switcher, pickers)
const chanPic = (s, c) => mkEl("span", { class: "mn-emo", ico: chanIcon(s, c) });

import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { catOf } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { claimFlow, mayClaim } from "../server/legacy-claim.js";
import { gated, locked } from "../protected/keys.js";
import { showInviteQr } from "../protected/invites.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { needsWelcome, openWelcome } from "../server/welcome.js";
import { openRolePicker, rpOffered } from "../server/role-picker.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { chanIcon, openChannelSettings } from "../channels/settings.js";
import { isPostChan } from "../channels/forums.js";
import { channelInvite, cloneChannelFlow, openChanInfo } from "../channels/options.js";
import { memberRoleItems } from "../server/members.js";
import { badgeItems } from "../server/badges.js";
import { modItems, openProfile } from "../people/profile-card.js";
import { panicMenuItem } from "../server/panic.js";
import { aiMemberItems } from "../server/ai-modes.js";
import { baCount } from "../bots/approvals.js";
import { dispName, memberByName, srvName } from "../people/profiles.js";
import { myNickItems, nickItems } from "../people/nicknames.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { boxFor } from "../chat/incoming.js";
import { cur, curChannel, unreadOf } from "../render/render.js";
import { channelSteps, closedCats, moveCategory, placeChannel, toggleCat } from "../render/sidebar.js";
import { chanAccItems } from "../render/members.js";
import { markRead, openServer } from "./navigation.js";
import {
  clickBtn, closeMenu, menuEl, menuOpenedAt, menuOpener, menuShutBy, menuSub, openMenu, setClickBtn, setMenuShutBy,
} from "./menus.js";
import { messageMenu } from "./grouped-menus.js";
import { exportChannelFlow } from "../chat/export.js";
import { insertMention } from "../chat/actions.js";
import {
  addCategoryFlow, addChannelFlow, createFlow, deleteCategory, deleteChannel, joinFlow, leaveFlow, renameCategory,
  renameChannel, renameServer, setTopic,
} from "../chat/flows.js";
import { canManageChannel, channelMode, channelModeMenu, MODE_INFO } from "../channels/notify-types.js";
import { T, threadMsg } from "../threads/rules.js";
import { canManageServer, RECEIPTS, receiptsMenu, receiptsMode } from "../chat/delivery.js";
import { levelMenuItem } from "../settings/notify-levels.js";
import { folderMenu, folderMenuItem } from "./server-folders.js";
import { pvMenuItem } from "../settings/chatbox.js";
import { ehMenuItem } from "../features/edit-history.js";
import { socialMemberItems } from "../dm/friend-actions.js";
import { homeContextAt } from "../dm/home.js";
import { callsUrl } from "../calls/core.js";
import { clearChannelFlow, mayClear } from "../channels/clear.js";
import { allowPlain, encryptChannelFlow, mayEncrypt } from "../channels/encrypt.js";
import { pluginChanItems } from "../plugins/surfaces.js";
import { splDialog, splList } from "../plugins/server-plugins.js";
import { canJumpDate, jumpDateDialog } from "../chat/jump-date.js";

// a channel's menu: right-click in the channel list, or its row's ⚙ (Channel options)
export function channelMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  if (!c) return;
  const steps = channelSteps(s, chId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: chanIcon(s, c) + (chanIcon(s, c) === "#" ? "" : " ") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    ...pluginChanItems(s, chId), // (plugins: ui:banner's channel menu entries, the AI helper's "Catch up…")
    levelMenuItem("c", s, chId, x, y),
    canManageChannel(s, s.me) && { label: `Notification type: ${MODE_INFO[channelMode(s, chId)].label}…`, icon: MODE_INFO[channelMode(s, chId)].icon || "🔔", run: () => channelModeMenu(s, chId, x, y) },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    canJumpDate(s, chId) && { label: "Jump to a date…", icon: "calendar", run: async () => { if (S.current !== s.id || s.current !== chId) await openServer(s.id, chId); if (S.current === s.id && s.current === chId) jumpDateDialog(); } },
    !isPostChan(s, chId) && { label: "Export messages…", icon: "⬇", run: () => exportChannelFlow(s, chId) },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    mayEncrypt(s, chId) && { label: "Encrypt channel…", icon: "lock", run: () => encryptChannelFlow(s, chId) }, // (encrypting an open channel)
    mc && "-",
    mc && steps.up && { label: "Move up", icon: "↑", run: () => placeChannel(s, chId, steps.up) },
    mc && steps.down && { label: "Move down", icon: "↓", run: () => placeChannel(s, chId, steps.down) },
    mc && s.cats.size && { label: "Move to category…", icon: "▤", run: () => moveToCategoryMenu(s, chId, x, y) },
    { label: "Channel settings", icon: "⚙", run: () => openChannelSettings(s, chId) },
    { label: "Channel info", icon: "ℹ️", run: async () => { if (S.current !== s.id || s.current !== chId) await openServer(s.id, chId); if (curChannel() && curChannel().id === chId) openChanInfo(); } }, // (channel features)
    mc && { label: "Clone channel", icon: "⧉", run: () => cloneChannelFlow(s, chId) },
    s.g && s.g.prot && !locked(s) && (!s.g.secured || iCan(s, P.CREATE_INVITE)) && { label: "Invite to this channel…", icon: "🔗", run: () => channelInvite(s, chId) },
    mc && { label: c.topic ? "Change topic" : "Set topic", icon: "💬", run: () => setTopic(s, chId) },
    mc && { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    mayClear(s, chId) && { label: "Clear channel…", icon: "🧹", danger: true, run: () => clearChannelFlow(s, chId) }, // (clearing a channel)
    mc && { label: "Delete channel", icon: "🗑", danger: true, run: () => deleteChannel(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`), "channel");
}

function moveToCategoryMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  const now = catOf(s, chId);
  if (!c) return;
  openMenu(x, y, [
    { title: `Move #${c.name} to` },
    { label: "No category", icon: now === null ? "✓" : "", run: () => placeChannel(s, chId, { cat: null, end: true }) },
    ...s.catOrder.map((id) => ({ label: s.cats.get(id).name, icon: now === id ? "✓" : "", run: () => placeChannel(s, chId, { cat: id, end: true }) })),
    "-",
    { label: "New category…", icon: "+", run: () => addCategoryFlow(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`));
}

export function categoryMenu(s, catId, x, y) {
  const c = s.cats.get(catId);
  if (!c) return;
  const isClosed = closedCats(s).has(catId);
  const i = s.catOrder.indexOf(catId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: c.name },
    { label: isClosed ? "Expand category" : "Collapse category", icon: isClosed ? "▸" : "▾", run: () => toggleCat(s, catId) },
    mc && { label: "New channel here", icon: "+", run: () => addChannelFlow(s, false, catId) },
    mc && allowPlain() && { label: "New Claude channel here", icon: "🔓", run: () => addChannelFlow(s, true, catId) }, // hidden (encrypting an open channel)
    mc && s.g.secured && { label: "New announcement channel here", icon: "📢", run: () => addChannelFlow(s, false, catId, true) },
    mc && s.g.secured && { label: "New forum channel here", icon: "💬", run: () => addChannelFlow(s, false, catId, false, "forum") },
    mc && s.g.secured && { label: "New media channel here", icon: "🖼", run: () => addChannelFlow(s, false, catId, false, "media") },
    mc && callsUrl() && s.g && s.g.secured && { label: "New voice channel", icon: "🔊", run: () => addChannelFlow(s, false, catId, false, "voice") }, // (calls)
    mc && callsUrl() && s.g && s.g.secured && { label: "New stage channel", icon: "🎤", run: () => addChannelFlow(s, false, catId, false, "stage") }, // (calls)
    mc && "-",
    mc && i > 0 && { label: "Move category up", icon: "↑", run: () => moveCategory(s, catId, -1) },
    mc && i < s.catOrder.length - 1 && { label: "Move category down", icon: "↓", run: () => moveCategory(s, catId, 1) },
    mc && { label: "Rename category", icon: "✎", run: () => renameCategory(s, catId) },
    mc && { label: "Delete category", icon: "🗑", danger: true, run: () => deleteCategory(s, catId) },
  ], $("channelList").querySelector(`li[data-cat="${CSS.escape(catId)}"]`), "category");
}

export function newChannelMenu(s, x, y, catId = null) {
  if (!iCan(s, P.MANAGE_CHANNELS)) return;
  openMenu(x, y, [
    { label: "New channel", icon: "+", run: () => addChannelFlow(s, false, catId) },
    allowPlain() && { label: "New Claude channel (not encrypted)", icon: "🔓", run: () => addChannelFlow(s, true, catId) }, // hidden: localStorage["hive-allow-plain"] = "1" (encrypting an open channel)
    s.g && s.g.secured && { label: "New announcement channel", icon: "📢", run: () => addChannelFlow(s, false, catId, true) },
    s.g && s.g.secured && { label: "New forum channel", icon: "💬", run: () => addChannelFlow(s, false, catId, false, "forum") },
    s.g && s.g.secured && { label: "New media channel", icon: "🖼", run: () => addChannelFlow(s, false, catId, false, "media") },
    callsUrl() && s.g && s.g.secured && { label: "New voice channel", icon: "🔊", run: () => addChannelFlow(s, false, catId, false, "voice") }, // (calls)
    callsUrl() && s.g && s.g.secured && { label: "New stage channel", icon: "🎤", run: () => addChannelFlow(s, false, catId, false, "stage") }, // (calls)
    !catId && { label: "New category", icon: "▤", run: () => addCategoryFlow(s) },
  ]);
}

export function serverMenuAt(s, x, y) {
  openMenu(x, y, [
    { title: s.name },
    unreadOf(s) && { label: "Mark all as read", icon: "✓", run: () => markRead(s) },
    { label: "Server settings", icon: "⚙", run: () => openServerSettings(s) },
    baCount(s) > 0 && { label: `Bot approvals (${baCount(s)} waiting)`, icon: "bot", run: () => openServerSettings(s, "approvals") }, // (bot approvals)
    splList(s).length > 0 && { label: "Plugins in this server…", icon: "puzzle", run: () => splDialog(s) }, // (plugins)
    mayClaim(s) && { label: "Claim ownership…", icon: "👑", run: () => claimFlow(s) },
    iCan(s, P.CREATE_INVITE) && !locked(s) && { label: "Invite people…", icon: "🔗", run: () => openInviteDialog(s) },
    iCan(s, P.CREATE_INVITE) && !locked(s) && { label: gated(s) ? "Show invite QR code (7-day link)" : "Show invite QR code", icon: "▦", run: () => showInviteQr(s) },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New channel", icon: "+", run: () => { if (S.current !== s.id) openServer(s.id); addChannelFlow(s); } },
    iCan(s, P.MANAGE_CHANNELS) && { label: "New category", icon: "▤", run: () => { if (S.current !== s.id) openServer(s.id); addCategoryFlow(s); } },
    levelMenuItem("s", s, s.id, x, y),
    pvMenuItem(s), // preview before sending (chat box settings)
    folderMenuItem(s, x, y),
    s.g && { label: "Your nickname and picture here…", icon: "👤", run: () => editProfileDialog(s) },
    s.g && s.g.secured && needsWelcome(s) && { label: "Read the rules…", icon: "📜", run: () => openWelcome(s) },
    !needsWelcome(s) && rpOffered(s) && { label: "Pick your roles…", icon: "tag", run: () => openRolePicker(s) }, // (role picker)
    canManageServer(s, s.me) && { label: `Message receipts: ${RECEIPTS[receiptsMode(s)]}${s.vo ? " (view-once)" : ""}…`, icon: "✓", run: () => receiptsMenu(s, x, y) },
    s.vo && { label: "View-once mode is on", icon: "👁", run: () => openServerSettings(s, "viewonce") },
    ehMenuItem(s), // (edit history)
    panicMenuItem(s), // (the panic button)
    iCan(s, P.MANAGE_SERVER) && { label: "Rename server", icon: "✎", run: () => renameServer(s) },
    s.g && s.g.secured && { label: "New server like this one…", icon: "⧉", run: () => createFlow(s) }, // (copy a server's layout)
    "-",
    { label: "Leave server", icon: "⎋", danger: true, run: () => leaveFlow(s) },
  ], null, "server");
}

export function memberMenu(s, member, x, y) {
  openMenu(x, y, [
    { title: member.n },
    UID_RE.test(member.s) && { label: "View profile", icon: "👤", run: () => openProfile(s, member.s, member.n) },
    member.s !== s.me && { label: `Mention ${member.n}`, icon: "@", run: () => insertMention(UID_RE.test(member.s) ? srvName(s, member.s, member.n) : member.n) }, // (the name others see)
    { label: "Copy name", icon: "⧉", run: () => copy(member.n, "Copied") },
    ...nickItems(s, member.s), // Change nickname… / Reset nickname
    ...myNickItems(member.s, UID_RE.test(member.s) ? srvName(s, member.s, member.n) : member.n), // a private nickname (only I see it)
    member.s === s.me && { label: "Edit profile…", icon: "👤", run: editProfileDialog },
    ...socialMemberItems(s, member.s, member.n), // Message, Add friend, Block (friends and direct messages)
    ...memberRoleItems(s, member.s), // Roles ▸ and Edit roles…
    ...badgeItems(s, member.s), // Badges…
    ...aiMemberItems(s, member.s), // Mark as AI member (AI modes)
    ...chanAccItems(s, member.s), // Add to / Remove from #channel
    ...(UID_RE.test(member.s) ? modItems(s, member.s, member.n) : []),
  ], null, "member");
}

export function addMenu(x, y) {
  openMenu(x, y, [
    { label: "Create a server", icon: "+", run: createFlow },
    { label: "Join with an invite link", icon: "🔗", run: joinFlow },
  ]);
}

// one place that decides what a right-click (or long-press) means
let menuLink = null, menuGif = null;
// what was right-clicked, for messageMenu (grouped menus): read once, then forgotten
export function takeMenuTarget() { const t = { link: menuLink, gif: menuGif }; menuLink = null; menuGif = null; return t; }
function contextAt(target, x, y) {
  const s = cur();
  const msgEl = target.closest(".msg");
  // a name or picture in a message, or an @mention: that member's menu (a signed message only)
  const pm = msgEl && s && personAt(s, target, msgEl);
  if (pm) { memberMenu(msgEl.closest("#threadLog") ? T.s || s : s, pm, x, y); return true; }
  if (msgEl && s && s.current) {
    const m = msgEl.closest("#threadLog") ? threadMsg(msgEl.dataset.id) : boxFor(s, s.current).byId.get(msgEl.dataset.id);
    if (m) { const a = target.closest("a"); menuLink = a ? a.href : null; menuGif = target.closest(".files .gif img"); messageMenu(s, m, x, y); return true; }
  }
  if (homeContextAt(target, x, y)) return true; // Home: the DM list (friends and direct messages)
  const li = target.closest(".channel-list li");
  if (li && s && li.dataset.channel) { channelMenu(s, li.dataset.channel, x, y); return true; }
  if (li && s && li.dataset.cat) { categoryMenu(s, li.dataset.cat, x, y); return true; }
  if (target.closest(".channel-list") && s) { newChannelMenu(s, x, y); return true; }
  const fb = target.closest(".folder-btn");
  if (fb) { folderMenu(fb.dataset.folder, x, y); return true; }
  const rb = target.closest(".rail-btn");
  if (rb && rb.dataset.server) { serverMenuAt(S.servers.get(rb.dataset.server), x, y); return true; }
  if (rb && rb.id === "addServer") { addMenu(x, y); return true; }
  const mem = target.closest(".member-list li[data-member]"); // (not a heading like "Online — 3", or the empty list's note)
  if (mem && s) { memberMenu(s, { s: mem.dataset.member, n: mem.dataset.name }, x, y); return true; }
  if (target.closest(".server-title") && s) { serverMenuAt(s, x, y); return true; }
  return false;
}

// the member a right-click in a message is about: its author's name or picture, or an @mention
function personAt(s, target, msgEl) {
  const sv = msgEl.closest("#threadLog") ? T.s || s : s;
  const at = target.closest(".text .at");
  if (at) {
    // "@Carol," — the mention token can carry the punctuation after the name
    const raw = at.textContent.slice(1), bare = raw.replace(/[.,!?;:)\]}'"]+$/, "");
    const uid = memberByName(sv, raw) || memberByName(sv, bare);
    return uid ? { s: uid, n: memberByName(sv, raw) ? raw : bare } : null;
  }
  if (!target.closest(".meta .who, .gutter .avatar")) return null;
  const m = msgEl.closest("#threadLog") ? threadMsg(msgEl.dataset.id) : s.current ? boxFor(s, s.current).byId.get(msgEl.dataset.id) : null;
  return m && m.v && UID_RE.test(m.s || "") ? { s: m.s, n: dispName(sv, m.s, m.n) } : null;
}
export function wireMenus() {
  const app = $("app");
  app.addEventListener("contextmenu", (e) => {
    if (e.shiftKey) return; // shift + right-click keeps the browser's own menu
    if (e.target.closest("textarea, input")) return;
    if (Date.now() - menuOpenedAt < 600 && menuEl) { e.preventDefault(); return; } // long-press already opened one
    if (contextAt(e.target, e.clientX, e.clientY)) e.preventDefault();
  });
  // long-press for phones (iOS never fires contextmenu)
  let pressTimer = 0, pressStart = null;
  app.addEventListener("touchstart", (e) => {
    suppressClick = false; // a long-press that turned into a drag never gets its click; don't eat this tap's
    if (e.touches.length !== 1 || e.target.closest("textarea, input, .actions, .ctx")) return;
    const t = e.touches[0];
    pressStart = { x: t.clientX, y: t.clientY, target: e.target };
    pressTimer = setTimeout(() => {
      if (pressStart && contextAt(pressStart.target, pressStart.x, pressStart.y)) {
        if (navigator.vibrate) navigator.vibrate(10);
        suppressClick = true;
      }
      pressStart = null;
    }, 480);
  }, { passive: true });
  const cancelPress = (e) => {
    if (!pressStart) return;
    if (e.type === "touchmove") {
      const t = e.touches[0];
      if (Math.abs(t.clientX - pressStart.x) < 10 && Math.abs(t.clientY - pressStart.y) < 10) return;
    }
    clearTimeout(pressTimer); pressStart = null;
  };
  app.addEventListener("touchmove", cancelPress, { passive: true });
  app.addEventListener("touchend", cancelPress);
  app.addEventListener("touchcancel", cancelPress);
  let suppressClick = false;
  app.addEventListener("click", (e) => { if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); } }, true);

  document.addEventListener("pointerdown", (e) => {
    setMenuShutBy(null);
    if (!menuEl || menuEl.contains(e.target) || (menuSub && menuSub.contains(e.target))) return;
    if (menuOpener && menuOpener.contains(e.target)) setMenuShutBy(menuOpener);
    closeMenu();
  }, true);
  // before any button's own onclick: a click (mouse, touch, Enter, Space) on the button that opened the menu
  // closes it and goes no further; any other button is noted so the menu it opens knows its opener
  document.addEventListener("click", (e) => {
    const b = e.target.closest ? e.target.closest("button, [role=button]") : null;
    const shut = b && (b === menuShutBy || (menuEl && b === menuOpener));
    setMenuShutBy(null);
    if (shut) { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
    setClickBtn(b);
    setTimeout(() => { if (clickBtn === b) setClickBtn(null); }); // only menus opened by this click itself
  }, true);
  document.addEventListener("keydown", (e) => { setMenuShutBy(null); if (e.key === "Escape" && menuEl) { e.preventDefault(); closeMenu(); } });
  addEventListener("resize", () => { if (menuEl && menuEl._place) menuEl._place(); else closeMenu(); }); // the picker survives the phone keyboard
  addEventListener("blur", closeMenu);
  document.addEventListener("scroll", (e) => { if (menuEl && !menuEl.contains(e.target) && !(menuSub && menuSub.contains(e.target))) closeMenu(); }, true);
}

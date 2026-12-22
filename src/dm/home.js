import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $, DEMO } from "../core/constants.js";
import { clearHash, colorFor, initials, isTouch, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { setIcon, setIconText } from "../ui/icons.js";
import { account } from "../account/accounts.js";
import { accountDialog } from "../account/server-list.js";
import { muted } from "../features/gifs.js";
import { createServer, sendMeta } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { rotateKey } from "../protected/wraps.js";
import { fmtDate, memberAvatar, mkEl, renderServerBanner, uidTag } from "../server/settings-dialog.js";
import { openProfile } from "../people/profile-card.js";
import { avatarRef, dispName, rosterOf } from "../people/profiles.js";
import { myNick, myNickItems, myNickSet, myNickSync } from "../people/nicknames.js";
import { paintImg } from "../people/pictures.js";
import { boxFor } from "../chat/incoming.js";
import { snippet } from "../chat/files.js";
import { markSeen, READ_FIRST_MS, readSync } from "../chat/read-markers.js";
import { cur, renderAll, renderSide, unreadOf } from "../render/render.js";
import { sideDrag } from "../render/sidebar.js";
import { applyPaneWidths } from "../render/panes.js";
import { markRead, navNote, openServer } from "../ui/navigation.js";
import { openMenu } from "../ui/menus.js";
import { setCompose } from "../chat/actions.js";
import { submitComposer } from "../chat/sending.js";
import { curThread } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";
import { canManageServer, RECEIPTS, receiptsMenu, receiptsMode } from "../chat/delivery.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { customLine } from "../settings/status.js";
import { levelMenuItem, mentionsOf, setLevel } from "../settings/notify-levels.js";
import { quickResults } from "../ui/quick-switcher.js";
import { closeUserSettings, openUserSettings, usBtn, usH, usHr, usP, usRadios, usRow } from "../settings/page.js";
import { pvMenuItem } from "../settings/chatbox.js";
import { chanTtl, fmtTtl, ttlMenuSteps } from "../features/disappearing.js";
import { VO_DEF } from "../features/view-once.js";
import { stashDraft } from "../composer/drafts.js";
import {
  DM, DM_FROM, FR_FROM, friendsList, normSocial, peerOf, pendingIn, SOCIAL_KEY, socialApply, socialSync,
} from "./friends.js";
import {
  blockedBy, dmBlockNote, dmChan, dmClose, dmDbBlock, dmOpenFrom, dmOpenWith, dmServerOf, dmTokens,
} from "./direct.js";
import { dmkState, dmkSync, dmkTest } from "./turns.js";
import {
  dmLast, dmList, dmShown, dmTitle, groupAvatarEl, groupMembers, peerAvatarEl, peerName, peerStatus, serverWith,
  ST_LABEL,
} from "./names.js";
import { inboxSend, inboxStart } from "./inbox.js";
import {
  dirPublish, friendAccept, friendAdd, friendBlock, friendByName, friendDrop, friendItems, friendUnblock, socialDo,
} from "./friend-actions.js";
import {
  groupAddFlow, groupCreate, groupCreateFlow, groupInvite, groupLeave, groupRemove, groupRename,
} from "./groups.js";
import { notesDraw, notesLeave, openNotes } from "../notes/view.js";
import { splitItem } from "../features/split.js";

// --- Home: the button on the rail, the DM list, the friends page, the DM header
export function openHome() {
  stashDraft("main");
  setCompose(null);
  if (curThread()) closeThread();
  S.home = true; S.current = null;
  store.set("hive-last", "home");
  clearHash();
  navNote();
  renderAll();
}
export function homeSoon() {
  clearTimeout(DM.timer);
  DM.timer = setTimeout(() => {
    homeRailBtn();
    if (!S.home) return;
    renderSide();
    const s = cur();
    if (!s) homeDraw(); else if (s.dm) dmHeadText(s);
  }, 60);
}
const dmUnreadTotal = () => { let n = 0; for (const s of S.servers.values()) if (dmShown(s)) n += unreadOf(s); return n; };
// renderRail's hook
export function homeRailBtn() {
  const b = $("homeBtn");
  if (!b) return;
  b.classList.toggle("active", !!S.home);
  for (const x of b.querySelectorAll(".pip, .badge")) x.remove();
  const n = dmUnreadTotal() + pendingIn().length;
  if (S.home || n) b.prepend(mkEl("span", { class: "pip" }));
  if (n) b.append(mkEl("span", { class: "badge", text: n > 99 ? "99+" : String(n) }));
  b.title = "Direct messages and friends" + (n ? ` (${n} new)` : "");
  dmBubbles();
}
// --- unread DMs as bubbles under the Home button (like Discord): one click opens the conversation.
// Only DMs in the DM list (so never a blocked person or a closed DM) with unread messages, newest first.
// Muted ones only with an @mention. At most DMB_MAX, then a "+N" bubble that opens Home.
const DMB_MAX = 5;
function dmBubbleList() {
  return dmList().filter((s) => {
    if (!unreadOf(s)) return false;
    const ch = dmChan(s);
    const quiet = muted.server(s.id) || (ch && muted.channel(ch));
    return !quiet || (ch && mentionsOf(s, ch) > 0);
  });
}
const groupIcon = (s) => (s.g && s.g.profile && s.g.profile.icon) || null;
function dmBubbleAvatar(s) {
  if (s.dm.kind === "dm") return memberAvatar(peerName(s.dm.uid), s.dm.uid, "avatar dmb-av", serverWith(s.dm.uid));
  const av = mkEl("div", { class: "avatar dmb-av", text: initials(s.name) });
  av.style.background = colorFor(s.id);
  if (groupIcon(s)) paintImg(av, s, groupIcon(s));
  return av;
}
// what the bubble's picture is drawn from: a new one when the name or picture changes
function dmBubbleKey(s) {
  if (s.dm.kind !== "dm") return s.name + "|" + JSON.stringify(groupIcon(s) || "");
  const sv = serverWith(s.dm.uid);
  return peerName(s.dm.uid) + "|" + JSON.stringify((sv && avatarRef(sv, s.dm.uid)) || "");
}
// renderRail's hook (through homeRailBtn): redraws the bubbles in place. Bubbles that stay keep their
// element (no flicker, no picture reload); gone ones shrink away (dmBubbleOut).
function dmBubbles() {
  const home = $("homeBtn");
  if (!home) return;
  let box = $("dmBubbles");
  if (!box) { box = mkEl("div", { id: "dmBubbles", class: "dm-bubbles", role: "group", "aria-label": "Unread direct messages" }); home.after(box); }
  const all = dmBubbleList(), show = all.slice(0, DMB_MAX), more = all.length - show.length;
  const old = new Map([...box.children].filter((el) => !el.classList.contains("dmb-out")).map((el) => [el.dataset.dm || "+", el]));
  const want = [];
  for (const s of show) {
    const n = unreadOf(s), name = dmTitle(s), key = dmBubbleKey(s);
    let b = old.get(s.id);
    old.delete(s.id);
    if (!b) {
      b = mkEl("button", { type: "button", class: "rail-btn dm-bubble dmb-in", "data-dm": s.id });
      b.onclick = () => { openServer(s.id, dmChan(s)); $("app").classList.remove("show-side"); };
      b.addEventListener("animationend", () => b.classList.remove("dmb-in"), { once: true });
    }
    if (b.dataset.k !== key) {
      b.dataset.k = key;
      for (const x of b.querySelectorAll(".dmb-av")) x.remove();
      b.prepend(dmBubbleAvatar(s));
    }
    b.title = name;
    b.setAttribute("aria-label", `${name}, ${n} unread message${n === 1 ? "" : "s"}`);
    let bd = b.querySelector(".badge");
    if (!bd) { bd = mkEl("span", { class: "badge" }); b.append(bd); }
    bd.textContent = n > 99 ? "99+" : String(n);
    want.push(b);
  }
  if (more > 0) {
    let b = old.get("+");
    old.delete("+");
    if (!b) {
      b = mkEl("button", { type: "button", class: "rail-btn dm-bubble dmb-more dmb-in", onclick: () => { openHome(); $("app").classList.remove("show-side"); } });
      b.addEventListener("animationend", () => b.classList.remove("dmb-in"), { once: true });
    }
    b.textContent = "+" + more;
    b.title = `${more} more conversation${more === 1 ? "" : "s"} with new messages`;
    b.setAttribute("aria-label", b.title);
    want.push(b);
  }
  for (const b of old.values()) dmBubbleOut(b);
  // in order; bubbles on their way out stay where they were until they're gone
  let at = box.firstElementChild;
  for (const b of want) {
    while (at && at !== b && at.classList.contains("dmb-out")) at = at.nextElementSibling;
    if (at === b) at = at.nextElementSibling; else box.insertBefore(b, at);
  }
  box.hidden = !box.children.length;
}
function dmBubbleOut(b) {
  b.classList.remove("dmb-in");
  b.classList.add("dmb-out");
  b.disabled = true; b.removeAttribute("data-dm"); b.tabIndex = -1;
  let done = false;
  const gone = () => { if (done) return; done = true; b.remove(); const box = $("dmBubbles"); if (box) box.hidden = !box.children.length; };
  b.addEventListener("animationend", (e) => { if (e.target === b) gone(); });
  setTimeout(gone, 600); // no animation ran (hidden tab, animations off)
}
function dmMarkRead(s) {
  const ch = dmChan(s);
  if (ch) markSeen(s, ch); // the read marker: a reload doesn't count them again (dmLoad)
  markRead(s);
  homeSoon();
}
// right-click / long-press on a bubble (homeContextAt)
function dmBubbleMenu(s, x, y) {
  const one = s.dm.kind === "dm", quiet = muted.server(s.id);
  openMenu(x, y, [
    { title: dmTitle(s) },
    { label: "Mark as read", icon: "✓", run: () => dmMarkRead(s) },
    { label: quiet ? "Unmute" : "Mute", icon: quiet ? "🔔" : "🔕", run: () => { setLevel("s", s.id, quiet ? "all" : "none"); toast(`${dmTitle(s)}: ${quiet ? "unmuted" : "muted"}`); } },
    "-",
    one ? { label: "Close conversation", icon: "✕", run: () => dmClose(s) } : { label: "Leave group", icon: "⎋", danger: true, run: () => groupLeave(s) },
    { label: "More…", icon: "⋯", run: () => dmMenu(s, x, y) },
  ], null, "dm");
}
// renderSide's hook: the DM list instead of channels while Home is open
export function homeSide() {
  const lbl = $("sideLabel");
  if (!S.home) {
    if (lbl && lbl.textContent !== "Channels") { lbl.textContent = "Channels"; $("addChannel").title = "New channel"; $("addChannel").setAttribute("aria-label", "New channel"); }
    return false;
  }
  $("serverName").textContent = "Direct messages";
  $("serverMenu").disabled = false;
  renderServerBanner(null);
  if (lbl) lbl.textContent = "Direct messages";
  const add = $("addChannel");
  add.hidden = false; add.title = "New group DM"; add.setAttribute("aria-label", "New group DM");
  const ul = $("channelList");
  if (sideDrag) return true;
  ul.textContent = "";
  const inN = pendingIn().length;
  ul.append(mkEl("li", { class: "home-fr" + (!S.current && DM.view !== "notes" ? " active" : ""), "data-home": "friends", onclick: () => { DM.view = "friends"; openHome(); $("app").classList.remove("show-side"); } },
    mkEl("span", { class: "hash", ico: "users" }), mkEl("span", { class: "name", text: "Friends" }), inN ? mkEl("span", { class: "badge", text: String(inN), title: `${inN} friend request${inN === 1 ? "" : "s"}` }) : null));
  ul.append(mkEl("li", { class: "home-fr home-notes" + (!S.current && DM.view === "notes" ? " active" : ""), "data-home": "notes", title: "Notes only you can read", onclick: openNotes },
    mkEl("span", { class: "hash", ico: "file-text" }), mkEl("span", { class: "name", text: "Notes to self" })));
  const list = dmList();
  for (const s of list) ul.append(dmRow(s));
  if (!list.length) ul.append(mkEl("li", { class: "dm-empty", text: "No conversations yet. Message a friend, or anyone in your servers: click their name." }));
  emojify(ul);
  return true;
}
function dmRow(s) {
  const unread = unreadOf(s), last = dmLast(s);
  const li = mkEl("li", { class: ["dm-row", S.current === s.id ? "active" : "", unread ? "unread" : "", muted.server(s.id) ? "muted-ch" : ""].join(" ").trim(), "data-dm": s.id });
  const prev = last ? (last.s === s.me ? "You: " : s.dm.kind === "group" ? dispName(s, last.s, last.n) + ": " : "") + snippet(last, 60) : s.dm.kind === "group" ? `${groupMembers(s).length} members` : "";
  li.append(s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s),
    mkEl("div", { class: "dm-text" }, mkEl("div", { class: "dm-name", text: dmTitle(s) }), prev ? mkEl("div", { class: "dm-prev", text: prev }) : null));
  if (unread) li.append(mkEl("span", { class: "badge", text: unread > 99 ? "99+" : String(unread) }));
  if (s.dm.kind === "dm") li.append(mkEl("button", { type: "button", class: "icon-btn dm-x", ico: "x", title: "Close this conversation", "aria-label": "Close conversation", onclick: (e) => { e.stopPropagation(); dmClose(s); } }));
  li.onclick = () => { openServer(s.id); $("app").classList.remove("show-side"); };
  return li;
}
// contextAt's hook (right-click on the DM list, the side head while Home is open)
export function homeContextAt(target, x, y) {
  const bub = target.closest(".dm-bubble[data-dm]"); // an unread-DM bubble on the rail
  if (bub) { const s = S.servers.get(bub.dataset.dm); if (s && s.dm) dmBubbleMenu(s, x, y); return true; }
  if (!S.home) return false;
  const li = target.closest(".channel-list li");
  if (li && li.dataset.dm) { const s = S.servers.get(li.dataset.dm); if (s) dmMenu(s, x, y); return true; }
  if (target.closest(".channel-list") || target.closest(".server-title")) { homeMenu(x, y); return true; }
  return false;
}
export function homeMenu(x, y) {
  openMenu(x, y, [
    { title: "Direct messages" },
    { label: "Add friend", icon: "➕", run: () => { openHome(); DM.tab = "add"; homeDraw(); } },
    { label: "New group DM…", icon: "👥", run: groupCreateFlow },
    { label: "Privacy: who can message you…", icon: "🔒", run: () => openUserSettings("privacy", "Who can send you direct messages") },
  ]);
}
export function dmMenu(s, x, y) {
  const ch = dmChan(s), one = s.dm.kind === "dm", ttl = ch ? chanTtl(s, ch) : 0;
  const items = [{ title: dmTitle(s) }];
  if (one) {
    const r = peerOf(s.dm.uid), ro = rosterOf(s, s.dm.uid);
    items.push({ label: "View profile", icon: "👤", run: () => openProfile(s, s.dm.uid, peerName(s.dm.uid)) });
    items.push(...friendItems(s.dm.uid, peerName(s.dm.uid), (ro && ro.ek) || (r && r.ek)));
    items.push(...myNickItems(s.dm.uid, peerName(s.dm.uid, true))); // a private nickname (only I see it)
  } else {
    if (isOwner(s)) items.push({ label: "Rename group…", icon: "✎", run: () => groupRename(s) }, { label: "Add people…", icon: "➕", run: () => groupAddFlow(s) });
    const others = groupMembers(s).filter((r) => r.uid !== s.me);
    if (isOwner(s) && others.length) items.push({ label: "Remove someone…", icon: "👢", run: () => openMenu(x, y, [{ title: "Remove from " + s.name }, ...others.map((r) => ({ label: r.name, icon: "👢", danger: true, run: () => groupRemove(s, r.uid) }))]) });
  }
  items.push("-", splitItem(s, ch), levelMenuItem("s", s, s.id, x, y), pvMenuItem(s)); // (chat box settings)
  if (ch && (one || iCan(s, P.MANAGE_CHANNELS, ch))) items.push({ label: `Disappearing messages: ${ttl ? fmtTtl(ttl) : "off"}…`, icon: "⏱", run: () => dmTtlMenu(s, x, y) });
  if (ch && (one || iCan(s, P.MANAGE_CHANNELS, ch))) { // the AI helper here (AI modes)
    const on = (chanOf(s.g, ch) || {}).aiHelper === true;
    items.push({ label: on ? "AI helper: allowed (turn off)" : "AI helper: off (allow it)", icon: "sparkle", run: () => withFeedback(null, () => sendGov(s, { k: "channel-settings", id: ch, aiHelper: !on }),
      { done: on ? "AI helper off here" : "AI helper allowed here: drafts with your own AI key, recent messages can go along as context", fail: "Not changed" }) });
  }
  if (canManageServer(s, s.me)) {
    items.push({ label: `Message receipts: ${RECEIPTS[receiptsMode(s)]}${s.vo ? " (view-once)" : ""}…`, icon: "✓", run: () => receiptsMenu(s, x, y) });
    items.push({ label: s.vo ? "Turn off view-once mode" : "Turn on view-once mode", icon: "👁", run: () => dmViewOnce(s, !s.vo) });
  }
  if (one) { const k = dmkState(s); items.push({ label: k.on ? "Message keys: changing, last on " + fmtDate(k.at) : "Message keys: change once you both use the newest Hive", icon: "🔑", run: () => toast(k.on ? "This conversation gets a new key every day you both use it. A stolen key can't open what was sent under the others." : "Both of you need to open the newest Hive once. Until then this conversation keeps its first key.", { ms: 9000 }) }); }
  items.push("-", one ? { label: "Close conversation", icon: "✕", run: () => dmClose(s) } : { label: "Leave group", icon: "⎋", danger: true, run: () => groupLeave(s) });
  openMenu(x, y, items.filter(Boolean), null, "dm");
}
function dmTtlMenu(s, x, y) {
  const ch = dmChan(s), now = chanTtl(s, ch);
  openMenu(x, y, [{ title: "Disappearing messages" }, ...ttlMenuSteps(now).map((v) => ({ label: (v === now ? "✓ " : "   ") + (v ? fmtTtl(v) : "Off"), icon: "⏱", run: () => {
    if (v === now) return;
    withFeedback(null, () => sendGov(s, { k: "channel-settings", id: ch, ttl: v }), { done: v ? `New messages disappear after ${fmtTtl(v)}` : "Disappearing messages are off", fail: "Not changed" });
  } }))]);
}
function dmViewOnce(s, on) {
  return withFeedback(null, () => sendGov(s, on ? { k: "server-setting", key: "viewonce", value: "on", grace: VO_DEF.grace, max: VO_DEF.max } : { k: "server-setting", key: "viewonce", value: "off" }),
    { done: on ? "View-once mode is on: messages disappear once they're seen" : "View-once mode is off for new messages", fail: "Not changed" });
}
// renderHead's hook: Home's header, the friends page or a DM's name; restores the server look outside Home
export function homeHead(s, c) {
  const page = $("homePage"), app = $("app"), btn = $("dmMenuBtn");
  if ($("dmBlockBanner") && !(s && s.dm)) $("dmBlockBanner").hidden = true;
  const friends = !!S.home && !s;
  if (page) page.hidden = !friends;
  if (!(friends && DM.view === "notes")) notesLeave(); // (hidden notes lock)
  const one = !!(s && s.dm && s.dm.kind === "dm"); // a 1-on-1 DM: no member list (the ⋯ menu has the profile)
  const noMem = friends || one || store.get("hive-members") === "0";
  if (app.classList.contains("no-members") !== noMem) { app.classList.toggle("no-members", noMem); applyPaneWidths(); }
  if (btn) btn.hidden = !(s && s.dm);
  if (!S.home) return;
  $("invite").hidden = true;
  if (friends) {
    setIcon($("chanIcon"), "users"); $("chanName").textContent = "Friends";
    $("chanTopic").textContent = ""; $("chanTopic").title = "";
    for (const id of ["welcome", "log", "composer", "toggleMembers", "threadsBtn", "searchBtn", "pinsBtn", "plainBanner", "aiBanner", "claimBanner", "jump"]) { const el = $(id); if (el) el.hidden = true; }
    if (DM.view === "notes") notesDraw(); else homeDraw();
    return;
  }
  if (!s.dm) return;
  dmHeadText(s);
  const note = dmBlockNote(s); // blocking in the database
  let nb = $("dmBlockBanner");
  if (!nb) { nb = mkEl("div", { id: "dmBlockBanner", class: "banner prot", hidden: true, role: "status" }); $("claimBanner").after(nb); }
  nb.hidden = !note; setIconText(nb, note ? "⛔ " + note : "");
  $("toggleMembers").hidden = one;
  if (one) $("threadsBtn").hidden = true; // room for the name on phones (threads still open from a message)
  const ta = $("text");
  if (c && !ta.disabled) ta.placeholder = s.dm.kind === "dm" ? `Message @${dmTitle(s)}` : `Message ${s.name}`;
}
function dmHeadText(s) {
  setIcon($("chanIcon"), s.dm.kind === "dm" ? "at" : "users");
  $("chanName").textContent = dmTitle(s);
  const st = s.dm.kind === "dm" ? peerStatus(s.dm.uid) : null;
  $("chanTopic").textContent = st ? ST_LABEL[st] : `${groupMembers(s).length} members`;
  $("chanTopic").title = "";
}
// the friends page: Online / All / Pending / Blocked / Add friend
export function homeDraw() {
  const page = $("homePage");
  if (DM.view === "notes" || !page || page.hidden || !DM.social) return; // (Notes to self draws itself: notesDraw)
  const a = document.activeElement, typing = a && page.contains(a) && a.tagName === "INPUT";
  if (typing && DM.tab === "add") return; // not under someone's fingers
  page.textContent = "";
  const all = Object.values(DM.social.p);
  const friends = all.filter((r) => r.st === "friend" && !r.blk).sort((x, y) => peerName(x.uid).localeCompare(peerName(y.uid)));
  const online = friends.filter((r) => peerStatus(r.uid) !== "offline");
  const pend = all.filter((r) => (r.st === "in" || r.st === "out") && !r.blk).sort((x, y) => y.at - x.at);
  const blocked = all.filter((r) => r.blk).sort((x, y) => y.bat - x.bat);
  const inN = pend.filter((r) => r.st === "in").length;
  const tab = (id, label, extra = null, cls = "") => mkEl("button", { type: "button", class: "home-tab" + (DM.tab === id ? " on" : "") + (cls ? " " + cls : ""), role: "tab", "aria-selected": String(DM.tab === id), onclick: () => { DM.tab = id; DM.addMsg = null; homeDraw(); } }, label, extra);
  page.append(mkEl("div", { class: "home-tabs", role: "tablist", "aria-label": "Friends" },
    tab("online", "Online"), tab("all", "All"), tab("pending", "Pending", inN ? mkEl("span", { class: "badge", text: String(inN) }) : null), tab("blocked", "Blocked"),
    tab("add", "Add friend", null, "add"), mkEl("span", { class: "spacer" }),
    mkEl("button", { type: "button", class: "icon-btn", ico: "user-plus", title: "New group DM", "aria-label": "New group DM", onclick: groupCreateFlow })));
  const body = mkEl("div", { class: "home-body" });
  page.append(body);
  if (DM.tab === "add") { homeAdd(body); emojify(page); return; }
  const sets = { online: [online, "Online"], all: [friends, "All friends"], pending: [pend, "Pending"], blocked: [blocked, "Blocked"] };
  const [list, title] = sets[DM.tab] || sets.online;
  if (!list.length) {
    body.append(mkEl("p", { class: "fr-empty", text: DM.tab === "online" ? (friends.length ? "No friends are online right now." : "No friends yet. Add someone by their username, or click a name in a server → Add friend.")
      : DM.tab === "pending" ? "No pending friend requests." : DM.tab === "blocked" ? "You haven't blocked anyone." : "No friends yet." }));
    if (!friends.length && DM.tab !== "blocked" && DM.tab !== "pending") body.append(mkEl("div", { class: "fr-empty" }, mkEl("button", { type: "button", class: "primary", text: "Add friend", onclick: () => { DM.tab = "add"; homeDraw(); } })));
  } else {
    body.append(mkEl("div", { class: "fr-title", text: `${title} — ${list.length}` }));
    const ul = mkEl("ul", { class: "fr-list" });
    for (const r of list) ul.append(friendRow(r));
    body.append(ul);
  }
  emojify(page);
}
function friendRow(r) {
  const uid = r.uid, name = peerName(uid);
  const st = r.blk ? (r.bt ? "Blocked" : "Blocked (only hidden: this Hive's database can't lock your DM)") : blockedBy(r) ? "Blocked you" : r.st === "in" ? "Incoming friend request" + (r.note ? `: ${r.note}` : "") : r.st === "out" ? "Outgoing friend request" : ST_LABEL[peerStatus(uid)];
  const s = dmServerOf(uid), pres = s && s.members.find((x) => x.s === uid);
  const act = (icon, title, fn, cls = "") => mkEl("button", { type: "button", class: "fr-act" + (cls ? " " + cls : ""), ico: icon, title, "aria-label": title, onclick: (e) => { e.stopPropagation(); fn(e); } });
  const acts = mkEl("div", { class: "fr-acts" });
  if (r.blk) acts.append(act("↺", "Unblock", () => socialDo(null, () => friendUnblock(uid))));
  else if (r.st === "in") acts.append(act("✓", "Accept", () => socialDo(null, () => friendAccept(uid), { fail: "Not accepted" }), "ok"), act("✕", "Ignore", () => socialDo(null, () => friendDrop(uid, "decline")), "no"));
  else if (r.st === "out") acts.append(act("✕", "Cancel request", () => socialDo(null, () => friendDrop(uid, "cancel"), { fail: "Not cancelled" }), "no"));
  else acts.append(act("💬", "Message", () => dmOpenWith(uid)), act("⋯", "More", (e) => { const b = e.currentTarget.getBoundingClientRect(); openMenu(b.left, b.bottom + 4, [{ title: name }, ...friendItems(uid, name, r.ek)], null, "friend"); }));
  const text = mkEl("div", { class: "fr-text" }, mkEl("div", { class: "fr-name" }, name, mkEl("span", { class: "fr-tag", text: uidTag(uid) })), mkEl("div", { class: "fr-sub", text: st }));
  if (pres && pres.cs && !r.blk && r.st === "friend") text.append(customLine(pres.cs));
  const li = mkEl("li", { class: "fr-row", "data-uid": uid }, peerAvatarEl(uid, "avatar"), text, acts);
  if (r.st === "friend" && !r.blk) { li.onclick = () => dmOpenWith(uid); li.tabIndex = 0; li.onkeydown = (e) => { if (e.key === "Enter") dmOpenWith(uid); }; }
  li.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [{ title: name }, r.st === "friend" && !r.blk && { label: "Message", icon: "💬", run: () => dmOpenWith(uid) }, ...friendItems(uid, name, r.ek)].filter(Boolean), null, "friend"); };
  return li;
}
function homeAdd(body) {
  const input = mkEl("input", { class: "fr-input", placeholder: "Their Hive username", autocomplete: "off", spellcheck: "false", maxlength: "25", "aria-label": "Username" });
  const go = mkEl("button", { type: "submit", class: "primary", text: "Send friend request", disabled: true });
  const msg = mkEl("p", { class: "fr-msg" + (DM.addMsg ? " " + DM.addMsg.cls : ""), text: DM.addMsg ? DM.addMsg.text : "", role: "status" });
  input.oninput = () => { go.disabled = !input.value.trim(); };
  const form = mkEl("form", { class: "fr-form" }, input, go);
  form.onsubmit = async (e) => {
    e.preventDefault();
    DM.addMsg = null; msg.textContent = ""; msg.className = "fr-msg";
    const name = input.value.trim().replace(/^@/, "");
    await withFeedback(go, async () => {
      let r;
      try { r = await friendByName(name); } catch (err) { if (err.code === "signin") setTimeout(() => accountDialog("signin"), 400); throw err; }
      DM.addMsg = { cls: "ok", text: r && r.st === "friend" ? `You and ${peerName(r.uid)} are friends now.` : `Friend request sent to ${name}. They see it under Pending.` };
      msg.className = "fr-msg ok"; msg.textContent = DM.addMsg.text;
      input.value = "";
      return "Sent";
    }, { busy: "Sending…", fail: "Not sent" });
    go.disabled = !input.value.trim();
  };
  body.append(mkEl("div", { class: "fr-add" },
    mkEl("h2", { text: "Add friend" }),
    mkEl("p", { class: "muted", text: "Add someone by their Hive account username (not their display name). You need a Hive account for this, and so do they." }),
    form, msg,
    mkEl("p", { class: "muted small", text: "Or add anyone you share a server with: click their name → Add friend. That works without an account." }),
    mkEl("p", { class: "muted small", text: `Who can add you: ${FR_FROM[prefs.frFrom]}. Who can message you: ${DM_FROM[prefs.dmFrom]}. ` }, mkEl("button", { type: "button", class: "link-btn", text: "Change", onclick: () => openUserSettings("privacy") }))));
  setTimeout(() => { if (DM.tab === "add" && !isTouch) input.focus(); }, 0);
}
// the quick switcher's DMs (and Friends)
export function dmQuickItems() {
  if (!DM.social) return [];
  const out = [{ kind: "dm", key: "home", name: "Friends", sub: "Home", icon: "👥", unread: pendingIn().length, ment: 0, here: S.home && !S.current, go: openHome }];
  const seen = new Set();
  for (const s of dmList()) {
    if (s.dm.uid) seen.add(s.dm.uid);
    out.push({ kind: "dm", key: "d:" + s.id, name: dmTitle(s), sub: s.dm.kind === "dm" ? "Direct message" : "Group DM", icon: s.dm.kind === "dm" ? "@" : "👥", unread: unreadOf(s), ment: 0, here: S.current === s.id, at: { s, ch: dmChan(s) }, go: () => openServer(s.id) });
  }
  for (const r of friendsList()) if (!seen.has(r.uid)) out.push({ kind: "dm", key: "f:" + r.uid, name: peerName(r.uid), sub: "Friend", icon: "@", unread: 0, ment: 0, go: () => dmOpenWith(r.uid) });
  return out;
}

// --- User settings → Privacy & Safety: who can message me, who can add me
export function usSocialPrivacy(el) {
  const blocked = DM.social ? Object.values(DM.social.p).filter((r) => r.blk).length : 0;
  el.append(usH("Direct messages and friends"),
    usRadios("Who can send you direct messages", [
      ["servers", DM_FROM.servers, "Anyone you share a server or group with, and your friends."],
      ["friends", DM_FROM.friends, "Conversations you already have stay open."],
      ["none", DM_FROM.none, "New conversations from anyone but your friends are ignored. Friends can still message you."],
    ], prefs.dmFrom, (v) => { prefs.dmFrom = v; savePrefs(); toast("Saved: " + DM_FROM[v]); }),
    usRadios("Who can send you friend requests", [
      ["everyone", FR_FROM.everyone, "Also anyone who knows your Hive username (it's findable in the friend directory)."],
      ["fof", FR_FROM.fof, "Only people who are friends with one of your friends. Your username stays findable."],
      ["servers", FR_FROM.servers, "Only people you share a server with. Your username isn't findable."],
      ["none", FR_FROM.none, "Your username isn't findable, and requests are ignored."],
    ], prefs.frFrom, (v) => { prefs.frFrom = v; savePrefs(); withFeedback(null, async () => { await dirPublish(); return "Saved: " + FR_FROM[v]; }, { fail: "Saved on this device, but the friend directory wasn't updated" }); }),
    usP("Your own Hive checks these: what's refused is ignored without telling the sender. The friend directory (with a Hive account) only gives out your public keys, never your name or servers, and only while your username is findable."),
    usRow({ title: "Blocked people", desc: blocked ? `${blocked} blocked. Their messages, direct messages and friend requests are hidden.` : "Nobody. Block someone from their profile, a message or Home → Friends.",
      ctl: usBtn("Show", () => { closeUserSettings(); openHome(); DM.tab = "blocked"; homeDraw(); }) }),
    usHr());
}

// --- boot: after the saved servers. My DM list as this device has it, and the account's read markers (readFirst: main
// pulls them right after the sign-in check, so they mostly come in while the servers load). True: socialLoad next
export async function socialBoot(readFirst) {
  if (!ID.ek) return false;
  DM.social = normSocial(store.json(SOCIAL_KEY, {}));
  DM.ready = true;
  const home = $("homeBtn");
  if (home) home.onclick = () => openHome();
  // the account's read markers before anything counts unread: the DMs, the channel that opens (its "new" line). At most
  // READ_FIRST_MS of waiting
  await Promise.race([readFirst, new Promise((r) => setTimeout(r, READ_FIRST_MS))]);
  setInterval(() => { if (!document.hidden) readSync.sync(); }, 5 * 60000);
  return true;
}
// then the DMs and groups, my inbox, the account's copy, the directory. A saved server that boot opens doesn't wait for
// them (main); a DM or Home does
export async function socialLoad() {
  await socialApply();
  inboxStart().catch((e) => console.error(e));
  setTimeout(() => { socialSync.sync(); dmkSync(); dirPublish().catch((e) => console.error(e)); }, 3000);
  setInterval(() => { if (!document.hidden) { socialSync.sync(); dmkSync(); } }, 5 * 60000);
}
if (DEMO) window.hiveDm = { DM, S, ID, account, readSync, myNickSync, myNickSet, myNick, blockedBy, dmDbBlock, dmTokens, dmBlockNote, socialApply, friendAdd, friendAccept, friendDrop, friendBlock, friendUnblock, friendByName, dmOpenWith, dmOpenFrom, dmClose, dmList, friendsList,
  peerStatus, peerName, dmServerOf, dmChan, groupCreate, groupInvite, groupRemove, groupLeave, groupRename, inboxSend, dirPublish, socialSync, peerOf, openHome, homeDraw, dmkTest, dmkState, quickResults: (q) => quickResults(q),
  createServer: (...a) => createServer(...a), openServer: (...a) => openServer(...a), submitComposer: (...a) => submitComposer(...a), boxFor, cur: () => cur(), rotateKey, dmViewOnce, sendMeta };

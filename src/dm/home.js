import { $, DEMO } from "../core/constants.js";
import { clearHash, colorFor, initials, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { setIcon, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { account } from "../account/accounts.js";
import { muted } from "../features/gifs.js";
import { createServer, sendMeta } from "../server/lifecycle.js";
import { rotateKey } from "../protected/wraps.js";
import { memberAvatar, renderServerBanner } from "../server/settings-dialog.js";
import { avatarRef, dispName } from "../people/profiles.js";
import { myNick, myNickSet, myNickSync } from "../people/nicknames.js";
import { paintImg } from "../people/pictures.js";
import { boxFor } from "../chat/incoming.js";
import { snippet } from "../chat/files.js";
import { markSeen, READ_FIRST_MS, readSync } from "../chat/read-markers.js";
import { cur, renderAll, renderSide, unreadOf } from "../render/render.js";
import { sideDrag } from "../render/sidebar.js";
import { applyPaneWidths } from "../render/panes.js";
import { markRead, navNote, openServer } from "../ui/navigation.js";
import { dmMenu, dmViewOnce, homeMenu } from "../menus/dm.js";
import { setCompose } from "../chat/actions.js";
import { submitComposer } from "../chat/sending.js";
import { curThread } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { mentionsOf } from "../settings/notify-levels.js";
import { quickResults } from "../ui/quick-switcher.js";
import { closeUserSettings, usBtn, usH, usHr, usP, usRadios, usRow } from "../settings/page.js";
import { stashDraft } from "../composer/drafts.js";
import {
  DM, DM_FROM, FR_FROM, friendsList, normSocial, peerOf, pendingIn, SOCIAL_KEY, socialApply, socialSync,
} from "./friends.js";
import {
  blockedBy, dmBlockNote, dmChan, dmClose, dmDbBlock, dmOpenFrom, dmOpenWith, dmServerOf, dmTokens,
} from "./direct.js";
import { dmkState, dmkSync, dmkTest } from "./turns.js";
import {
  dmLast, dmList, dmShown, dmTitle, groupAvatarEl, groupSize, peerAvatarEl, peerName, peerStatus, serverWith, ST_LABEL,
} from "./names.js";
import { inboxSend, inboxStart } from "./inbox.js";
import {
  dirPublish, friendAccept, friendAdd, friendBlock, friendByName, friendDrop, friendUnblock,
} from "./friend-actions.js";
import { groupCreate, groupInvite, groupLeave, groupRemove, groupRename } from "./groups.js";
import { notesDraw, notesLeave, openNotes } from "../notes/view.js";
import { homeDraw, homeFresh } from "./friends-page.js";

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
// the friends page, whatever Home showed last (it may have been Notes to self). tab: the part of it that shows ("online", "all",
// "pending", "blocked", "add"), else the one from before. On a phone the list beside it gives way
export function openFriends(tab = DM.tab) {
  DM.view = "friends"; DM.tab = tab;
  openHome();
  $("app").classList.remove("show-side");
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
export function dmMarkRead(s) {
  const ch = dmChan(s);
  if (ch) markSeen(s, ch); // the read marker: a reload doesn't count them again (dmLoad)
  markRead(s);
  homeSoon();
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
  add.hidden = false; add.title = "New group"; add.setAttribute("aria-label", "New group");
  const ul = $("channelList");
  if (sideDrag) return true;
  const a = document.activeElement, was = a && a !== ul && ul.contains(a) && a.closest("li"), key = (li) => li.dataset.home || li.dataset.dm;
  ul.textContent = "";
  const inN = pendingIn().length;
  ul.append(mkEl("li", { class: "home-fr" + (!S.current && DM.view !== "notes" ? " active" : ""), "data-home": "friends", onclick: () => openFriends() },
    mkEl("span", { class: "hash", ico: "users" }), mkEl("span", { class: "name", text: "Friends" }), inN ? mkEl("span", { class: "badge", text: String(inN), title: `${inN} friend request${inN === 1 ? "" : "s"}` }) : null));
  ul.append(mkEl("li", { class: "home-fr home-notes" + (!S.current && DM.view === "notes" ? " active" : ""), "data-home": "notes", title: "Notes only you can read", onclick: openNotes },
    mkEl("span", { class: "hash", ico: "file-text" }), mkEl("span", { class: "name", text: "Notes to self" })));
  const list = dmList();
  for (const s of list) ul.append(dmRow(s));
  if (!list.length) ul.append(mkEl("li", { class: "dm-empty", text: "No conversations yet. Message a friend, or anyone in your servers: click their name." }));
  emojify(ul);
  homeKeys([...ul.querySelectorAll("li[data-home], li[data-dm]")], was ? key(was) : "", key);
  return true;
}
// the list with the keyboard: Tab goes to the open one, ↑ ↓ from there, Enter opens. was: the row that had the focus before
// the list was drawn again
function homeKeys(rows, was, key) {
  const open = rows.find((li) => li.classList.contains("active")) || rows[0], back = was && rows.find((li) => key(li) === was);
  for (const li of rows) {
    li.tabIndex = li === (back || open) ? 0 : -1;
    li.setAttribute("role", "button");
    if (li === open && li.classList.contains("active")) li.setAttribute("aria-current", "page");
    li.onkeydown = (e) => {
      if (e.target !== li || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); li.click(); return; }
      const i = rows.indexOf(li), to = rows[{ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key]];
      if (to) { e.preventDefault(); li.tabIndex = -1; to.tabIndex = 0; to.focus(); }
    };
  }
  if (back) back.focus({ preventScroll: true });
}
function dmRow(s) {
  const unread = unreadOf(s), last = dmLast(s);
  const li = mkEl("li", { class: ["dm-row", S.current === s.id ? "active" : "", unread ? "unread" : "", muted.server(s.id) ? "muted-ch" : ""].join(" ").trim(), "data-dm": s.id });
  const prev = last ? (last.s === s.me ? "You: " : s.dm.kind === "group" ? dispName(s, last.s, last.n) + ": " : "") + snippet(last, 60) : s.dm.kind === "group" ? groupSize(s) : "";
  li.append(s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s),
    mkEl("div", { class: "dm-text" }, mkEl("div", { class: "dm-name", text: dmTitle(s) }), prev ? mkEl("div", { class: "dm-prev", text: prev }) : null));
  if (unread) li.append(mkEl("span", { class: "badge", text: unread > 99 ? "99+" : String(unread) }));
  if (s.dm.kind === "dm") li.append(mkEl("button", { type: "button", class: "icon-btn dm-x", ico: "x", title: "Close this conversation", "aria-label": "Close conversation", onclick: (e) => { e.stopPropagation(); dmClose(s); } }));
  li.onclick = () => { openServer(s.id); $("app").classList.remove("show-side"); };
  return li;
}
// contextAt's hook (right-click on the DM list, the side head while Home is open): the menu it opened, or null
export function homeContextAt(target, at) {
  const bub = target.closest(".dm-bubble[data-dm]"); // an unread-DM bubble on the rail
  const li = bub || (S.home && target.closest(".channel-list li[data-dm]")), s = li && S.servers.get(li.dataset.dm);
  if (li) return s && s.dm ? dmMenu(s, at) : null;
  return S.home && (target.closest(".channel-list") || target.closest(".server-title")) ? homeMenu(at) : null;
}
// renderHead's hook: Home's header, the friends page or a DM's name; restores the server look outside Home
export function homeHead(s, c) {
  const page = $("homePage"), app = $("app"), btn = $("dmMenuBtn");
  if ($("dmBlockBanner") && !(s && s.dm)) $("dmBlockBanner").hidden = true;
  const friends = !!S.home && !s;
  if (page && page.hidden && friends) homeFresh();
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
    for (const id of ["welcome", "log", "composer", "toggleMembers", "threadsBtn", "searchBtn", "pinsBtn", "plainBanner", "aiBanner", "claimBanner", "jump", "laterChip"]) { const el = $(id); if (el) el.hidden = true; }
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
  $("chanTopic").textContent = st ? ST_LABEL[st] : groupSize(s);
  $("chanTopic").title = "";
}
// the quick switcher's Friends, conversations, and friends without one yet
export function dmQuickItems() {
  if (!DM.social) return [];
  const out = [{ kind: "dm", key: "home", name: "Friends", sub: "Your friends and their requests", icon: "users", unread: pendingIn().length, ment: 0, here: S.home && !S.current && DM.view !== "notes", go: () => openFriends() }];
  const seen = new Set();
  for (const s of dmList()) {
    const one = s.dm.kind === "dm";
    if (one) seen.add(s.dm.uid);
    out.push({ kind: "dm", key: "d:" + s.id, uid: one ? s.dm.uid : "", name: dmTitle(s), sub: one ? "Direct message" : "Group", pic: () => (one ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s)), unread: unreadOf(s), ment: 0, here: S.current === s.id, at: { s, ch: dmChan(s) }, go: () => openServer(s.id) });
  }
  for (const r of friendsList()) if (!seen.has(r.uid)) out.push({ kind: "dm", key: "f:" + r.uid, uid: r.uid, name: peerName(r.uid), sub: "Friend", pic: () => peerAvatarEl(r.uid), unread: 0, ment: 0, go: () => dmOpenWith(r.uid) });
  return out;
}

// --- User settings → Privacy & Safety: who can message me, who can add me
function usSocialPrivacy(el) {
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

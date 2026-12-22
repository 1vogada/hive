import { P } from "./shared/governance.js";
import { $ } from "./core/constants.js";
import { clearHash, GUEST, store, toast } from "./core/helpers.js";
import { loadIdentity } from "./core/identity.js";
import { S } from "./core/state.js";
import { iconsRefresh } from "./ui/icons.js";
import { account } from "./account/accounts.js";
import { accountAfterServers, accountBoot, accountDialog } from "./account/server-list.js";
import { closeGifs, openGifs, saveServers } from "./features/gifs.js";
import { addServer } from "./server/lifecycle.js";
import { iCan } from "./server/governance.js";
import { myMaxLen, tooLongText } from "./server/row-gate.js";
import { claimFlow } from "./server/legacy-claim.js";
import { gated, locked } from "./protected/keys.js";
import { copyInvite, showInviteQr } from "./protected/invites.js";
import { openInviteDialog } from "./protected/invite-dialog.js";
import { inviteAsk, inviteHold, inviteNorm, inviteTake, pendingJoins, startJoin } from "./protected/joins.js";
import { wireProfiles } from "./people/profile-card.js";
import { pnoteSync } from "./people/private-notes.js";
import { myNickSync } from "./people/nicknames.js";
import { boxFor, IMPORTANT_RE, SILENT_RE } from "./chat/incoming.js";
import { catchUp } from "./server/settings-logs.js";
import { BACK, catchUpDue, sendTyping, setLastTyping, trackMe } from "./chat/live.js";
import { askNotify, away, updateTitle } from "./chat/notifications.js";
import { pushStart } from "./chat/push.js";
import { closeViewer } from "./chat/files.js";
import { addFiles, clearAttach } from "./composer/attachments.js";
import { jumpState, markSeen, pinsMenu, readSync, searchFlow } from "./chat/read-markers.js";
import { applyTheme, settingsMenu, unlockAudio } from "./settings/sound-theme.js";
import { acceptMention, insertAtCaret, mention, updateMention } from "./composer/mentions.js";
import { cur, curChannel, renderAll, unreadDrawn } from "./render/render.js";
import { wireSideDrag } from "./render/sidebar.js";
import { applyPaneWidths, toggleSide, updateSideBtn, wireSideLayout } from "./render/panes.js";
import { renderHead } from "./render/log.js";
import { renderMe } from "./render/members.js";
import { navBootPlace, navStart, openServer, wireNav } from "./ui/navigation.js";
import { openMenu } from "./ui/menus.js";
import { openEmojiPicker } from "./ui/emoji-picker.js";
import {
  acceptEmojiSug, closeEmojiSug, emojiSug, loadShortcodes, shortcodes, shortcodesWanted, shortcodeTyped, updateEmojiSug,
} from "./ui/shortcodes.js";
import { addMenu, newChannelMenu, serverMenuAt, wireMenus } from "./ui/context-menus.js";
import { cancelCompose, deleteMessage, startEdit } from "./chat/actions.js";
import { createFlow, ensureName, joinFlow } from "./chat/flows.js";
import { submitComposer } from "./chat/sending.js";
import { curThread } from "./threads/rules.js";
import { openThreadIn } from "./threads/panel.js";
import { wireThreads } from "./threads/composer.js";
import { wireReceipts } from "./chat/acks.js";
import { newsBoot } from "./features/whats-new.js";
import { prefs } from "./settings/prefs.js";
import { wireComfort } from "./settings/sync.js";
import { openUserSettings } from "./settings/page.js";
import { cbOut, sendKey, wireChatbox } from "./settings/chatbox.js";
import { cbAnchor } from "./composer/drawer.js";
import { growTa } from "./composer/box.js";
import { jumpToLink, msgLinkFromHash } from "./chat/message-links.js";
import { wireMsgExtras } from "./chat/extras-wiring.js";
import { DM, friendsList } from "./dm/friends.js";
import { dmList } from "./dm/names.js";
import { groupCreateFlow } from "./dm/groups.js";
import { dmMenu, homeMenu, openHome, socialBoot, socialLoad } from "./dm/home.js";
import { wireCalls } from "./calls/view.js";
import {
  bootDone, firstVisit, renderGuestBar, SETUP, SETUP_DONE, SETUP_STEP, setupInvite, setupOpen, setupWizard, THEN_KEY,
} from "./account/setup.js";
import { plActDraft, plActErr, plActSent } from "./plugins/activity.js";
import { pluginsInit } from "./plugins/gallery.js";
import { resetBoot, resetRecheck } from "./account/resets.js";
import { devicesStart } from "./account/devices.js";
import { exportsStart } from "./account/backup.js";
import { splitBoot, splitSeen, wireSplit } from "./features/split.js";
import { wireInstall } from "./ui/install-app.js";

// ---------- boot ----------
export async function main() {
  iconsRefresh(); // the icons in index.html (UI icons)
  renderMe();
  if (!window.crypto || !crypto.subtle) {
    $("welcome").hidden = false;
    $("welcome").querySelector("p").textContent = "This browser can't do the encryption. Open the page over https in a recent browser.";
    $("welcome").querySelector(".row").hidden = true;
    return;
  }
  // was this Hive reset since the last visit? wipes the old account and servers here, tells the person
  // and says how to go on: before anything below reads the saved servers or decides on a first visit
  // an invite link in the address bar: out of it before anything else (it never joins on its own: inviteAsk)
  const bootHash = location.hash, bootLink = inviteTake();
  if (bootLink) SETUP.invite = bootLink; // on a first visit the setup wizard asks at its end
  const resetThen = await resetBoot();
  renderGuestBar();
  // a true first visit (or a setup that a reload interrupted, like entering guest mode): the setup
  // wizard, and its step 1 before the identity exists (picking Guest must leave nothing behind here)
  // what the last reload was for: a guest moved in ("kept"), or left guest mode to sign in ("signin")
  let then = "";
  try { then = sessionStorage.getItem(THEN_KEY) || ""; sessionStorage.removeItem(THEN_KEY); } catch {}
  const setupAt = store.get(SETUP_STEP), brandNew = firstVisit() || !!setupAt;
  // after a reset notice: "Create a new account" opens it at once, "Continue without" starts at the name
  if (resetThen || firstVisit() || (setupAt && !store.get(SETUP_DONE))) {
    applyTheme();
    const wiz = setupWizard({ step: setupAt || (resetThen === "device" ? "name" : "how"), signin: then === "signin", signup: resetThen === "signup" });
    if (then === "signin") then = "";
    await wiz.chosen;
  }
  await loadIdentity(); // my signing key: servers need it

  if ("serviceWorker" in navigator && isSecureContext) {
    navigator.serviceWorker.register("sw.js").then((r) => { S.swReg = r; }).catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => {
      const d = e.data || {};
      if (d.open && d.open.server) openServer(d.open.server, d.open.channel).then(() => { if (d.open.thread) openThreadIn(d.open.server, d.open.thread); });
    });
  }
  wireInstall(); // the install button at the bottom of the server rail
  wireNav(); // back / forward

  // wire up UI
  wireMenus();
  wireComfort();
  $("addServer").onclick = () => { const r = $("addServer").getBoundingClientRect(); addMenu(r.right + 8, r.top); };
  $("welcomeCreate").onclick = createFlow;
  $("welcomeJoin").onclick = joinFlow;
  $("serverMenu").onclick = () => { const s = cur(), r = $("serverMenu").getBoundingClientRect(); if (S.home) return homeMenu(r.left + 8, r.bottom); if (!s) return; serverMenuAt(s, r.left + 8, r.bottom); };
  $("addChannel").onclick = () => { if (S.home) return groupCreateFlow(); const s = cur(); if (!s) return; const r = $("addChannel").getBoundingClientRect(); newChannelMenu(s, r.left, r.bottom + 4); };
  $("dmMenuBtn").onclick = () => { const s = cur(); if (!s || !s.dm) return; const r = $("dmMenuBtn").getBoundingClientRect(); dmMenu(s, r.left, r.bottom + 4); };
  wireSideDrag();
  $("invite").onclick = () => { const s = cur(); if (s) openInviteDialog(s); }; // the invite dialog
  // right-click (a long press on phones): the dialog, or the quick ways (a 7-day link copied, or as a QR code)
  $("invite").oncontextmenu = (e) => {
    e.preventDefault();
    const s = cur(); if (!s) return;
    const r = $("invite").getBoundingClientRect(), may = iCan(s, P.CREATE_INVITE) && !locked(s);
    openMenu(r.left, r.bottom + 4, [{ label: "Invite people…", icon: "🔗", run: () => openInviteDialog(s) },
      may && { label: gated(s) ? "Copy a 7-day link" : "Copy invite link", icon: "⧉", run: () => copyInvite(s) },
      may && { label: "Show QR code", icon: "▦", run: () => showInviteQr(s) }]);
  };
  $("bell").onclick = askNotify;
  // ⚙ and your name open Settings; right-click ⚙ for the quick menu (the avatar keeps the status menu)
  $("editMe").onclick = () => openUserSettings();
  $("editMe").oncontextmenu = (e) => { e.preventDefault(); const r = $("editMe").getBoundingClientRect(); settingsMenu(r.left, r.top - 8); };
  $("meText").onclick = () => openUserSettings();
  $("meText").tabIndex = 0;
  $("meText").setAttribute("role", "button");
  $("meText").setAttribute("aria-label", "User settings");
  $("meText").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openUserSettings(); } };
  $("composeBarCancel").onclick = () => { cancelCompose(); $("text").focus(); };
  $("searchBtn").onclick = searchFlow;
  $("pinsBtn").onclick = pinsMenu;
  $("claimBtn").onclick = () => { const s = cur(); if (s) claimFlow(s); };
  $("claimLater").onclick = () => { const s = cur(); if (s) { store.set("hive-claim-later-" + s.id, "1"); renderHead(); toast("You can still claim it in Server settings"); } };
  $("jump").onclick = () => { const log = $("log"); log.scrollTop = log.scrollHeight; S.jumpNew = 0; jumpState(); };
  $("log").addEventListener("scroll", () => jumpState(), { passive: true });
  $("attachBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = () => { addFiles([...$("fileInput").files]); $("fileInput").value = ""; };
  $("gifBtn").onclick = () => { S.gifThread = false; openGifs(); };
  // clicks outside close the GIF panel, but not clicks in a dialog it opened (sign in)
  document.addEventListener("pointerdown", (e) => { const p = $("gifPanel"); if (p && !p.contains(e.target) && e.target !== $("gifBtn") && e.target !== $("tGifBtn") && !(e.target.closest && e.target.closest("dialog"))) closeGifs(); }, true);
  $("emojiBtn").onclick = () => {
    const r = cbAnchor($("emojiBtn")).getBoundingClientRect(); // (composer drawer)
    openEmojiPicker(r.left, r.top - 8, { title: "Emoji", keep: true, pick: (e) => insertAtCaret(e) });
  };
  applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  document.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });
  document.addEventListener("keydown", unlockAudio, { once: true, capture: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("viewer")) { e.preventDefault(); closeViewer(); } });

  // paste screenshots / files, anywhere except other text boxes
  window.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (!files.length || !curChannel() || $("composer").hidden) return;
    const t = e.target;
    if (t && t.closest && t.closest("#threadPane")) { if (curThread() && !$("tComposer").hidden) { e.preventDefault(); addFiles(files, true); } return; }
    if (t && t.closest && t.closest("#splitPane")) { e.preventDefault(); addFiles(files, "split"); return; }
    if (t && t.closest && t.closest("input, dialog")) return;
    e.preventDefault();
    addFiles(files);
  });
  // drag and drop
  const main = $("main");
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  main.addEventListener("dragenter", (e) => { if (!hasFiles(e) || !curChannel()) return; e.preventDefault(); dragDepth++; $("drop").hidden = false; });
  main.addEventListener("dragover", (e) => { if (hasFiles(e) && curChannel()) e.preventDefault(); });
  main.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("drop").hidden = true; } });
  main.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; $("drop").hidden = true;
    addFiles([...e.dataTransfer.files]);
  });
  const app = $("app");
  if (store.get("hive-members") === "0") app.classList.add("no-members");
  wireSideLayout();
  wireThreads();
  wireSplit();
  wireReceipts();
  wireCalls();
  wireProfiles();
  $("toggleMembers").onclick = () => {
    if (matchMedia("(max-width: 1000px)").matches) app.classList.toggle("show-members");
    else { app.classList.toggle("no-members"); store.set("hive-members", app.classList.contains("no-members") ? "0" : "1"); applyPaneWidths(); }
  };
  $("openSide").onclick = toggleSide; // desktop: collapse/expand the channel list; phone: the drawer
  $("scrim").onclick = () => { app.classList.remove("show-side", "show-members"); updateSideBtn(); };

  const ta = $("text");
  const grow = () => growTa(ta);
  ta.addEventListener("input", (ev) => { shortcodeTyped(ev); grow(); updateMention(); updateEmojiSug(); ta.closest(".input-box").classList.toggle("silent", SILENT_RE.test(ta.value)); ta.closest(".input-box").classList.toggle("important", IMPORTANT_RE.test(ta.value)); if (ta.value.trim() && !(S.compose && S.compose.mode === "edit")) sendTyping(); plActDraft(ta.value); /* (plugins) */ });
  ta.addEventListener("click", () => { updateMention(); updateEmojiSug(); });
  ta.addEventListener("blur", () => setTimeout(() => { $("mentionPop").hidden = true; $("emojiPop").hidden = true; }, 150));
  ta.addEventListener("keydown", (e) => {
    const pop = !$("mentionPop").hidden && mention.list.length;
    const epop = !pop && !$("emojiPop").hidden && emojiSug.list.length;
    if (pop && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      mention.sel = (mention.sel + (e.key === "ArrowDown" ? 1 : -1) + mention.list.length) % mention.list.length;
      updateMention();
    }
    else if (pop && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); acceptMention(); }
    else if (pop && e.key === "Escape") { e.preventDefault(); $("mentionPop").hidden = true; mention.list = []; }
    else if (epop && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      emojiSug.sel = (emojiSug.sel + (e.key === "ArrowDown" ? 1 : -1) + emojiSug.list.length) % emojiSug.list.length;
      updateEmojiSug();
    }
    else if (epop && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) { e.preventDefault(); acceptEmojiSug(); }
    else if (epop && e.key === "Escape") { e.preventDefault(); closeEmojiSug(); }
    else if (e.key === "Enter" && !e.isComposing && sendKey(e)) { e.preventDefault(); $("composer").requestSubmit(); }
    else if (e.key === "Escape") { if (cancelCompose()) e.preventDefault(); else if (S.attach.length) { e.preventDefault(); clearAttach(); } }
    else if (e.key === "ArrowUp" && !ta.value) {
      const s = cur();
      if (!s || !s.current) return;
      const rows = boxFor(s, s.current).rows;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s === s.me && !rows[i].deleted && !rows[i].local && !rows[i].dice && !rows[i].game && !rows[i].wb) { e.preventDefault(); startEdit(rows[i]); break; }
    }
  });
  let sending = false;
  $("composer").onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    // :codes: still in the text (typed before the names had loaded, or pasted) become emoji too
    if (prefs.chat.emojiType && !shortcodes && /:[a-z0-9_+-]+:/i.test(ta.value) && shortcodesWanted()) { sending = true; await loadShortcodes().catch(() => {}); sending = false; }
    const text = cbOut(ta.value).trim(); // :codes: and :) → emoji (chat box settings)
    const editing = S.compose && S.compose.mode === "edit";
    if (!sending && !text && editing) { // an edit saved empty: delete the message instead (asks first)
      const s = cur(), prev = S.compose.prev, m = s && s.current && boxFor(s, s.current).byId.get(S.compose.id);
      if (!m) return;
      sending = true;
      try { if (await deleteMessage(s, m)) { ta.value = prev || ""; ta.dispatchEvent(new Event("input")); } }
      finally { sending = false; ta.focus(); }
      return;
    }
    if (sending || (!text && (editing || !S.attach.length))) return;
    const lim = myMaxLen(cur(), (cur() || {}).current);
    if (text.length > lim) return toast(tooLongText(cur(), lim));
    if (!(await ensureName())) return;
    sending = true;
    const btn = $("composer").querySelector(".send");
    btn.disabled = true;
    if (S.attach.length && !editing) btn.classList.add("busy");
    try { await submitComposer(text); ta.value = ""; grow(); setLastTyping(0); ta.closest(".input-box").classList.remove("silent", "important"); if (!editing) plActSent(text); /* (plugins) */ }
    catch (err) { if (err.keep) return; plActErr(); /* (plugins) */ if (!err.quiet) console.error(err); toast(err.quiet || /upload|set up|too many messages|slowmode|permission|disappear|too long|send later/i.test(err.message || "") ? err.message : "Couldn't send, check your connection"); }
    finally { sending = false; btn.disabled = false; btn.classList.remove("busy"); ta.focus(); }
  };
  wireMsgExtras(); // after both composers: slash commands, preview, drafts, saved, inbox, message links
  wireChatbox(); // the "Preview on" chips, the chat box settings applied (chat box settings)
  pluginsInit(); // built-in and installed plugins, in their sandboxes (plugins)

  const back = (ev) => {
    if (document.hidden) return;
    const s = cur();
    if (!away() && s && s.current) {
      if (s.unread.has(s.current)) { s.unread.delete(s.current); unreadDrawn(s, s.current); }
      markSeen(s, s.current);
    }
    splitSeen(); // (two chats side by side)
    updateTitle();
    for (const sv of S.servers.values()) if (catchUpDue(sv, ev)) catchUp(sv);
    resetRecheck(5 * 60000); // a Hive reset while this tab was away
  };
  setInterval(() => { if (!document.hidden) resetRecheck(5 * 60000); }, 15 * 60000);
  // presence again when the tab comes back after a while (a phone's socket may have dropped it); not on every
  // hide / show, which sent a presence update to every member of every server each time
  document.addEventListener("visibilitychange", () => { if (!document.hidden && BACK.away >= 20000) for (const sv of S.servers.values()) trackMe(sv); });
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  window.addEventListener("hashchange", () => {
    const ml = msgLinkFromHash();
    if (ml) { clearHash(); jumpToLink(ml); return; }
    // an invite (#i.… or #<secret>): out of the address bar now, then "Join a server?" (or just open it)
    const t = inviteNorm(location.hash);
    if (!t) return;
    clearHash();
    inviteHold(t);
    if (setupOpen()) setupInvite(t); // the wizard asks at its end
    else inviteAsk(t).catch((e) => console.error(e));
  });

  account.booted = accountBoot(); // checks the saved sign-in and loads GIF favorites, in the background
  account.booted.then(() => { myNickSync.sync(); pnoteSync.sync(); }); // private nicknames and notes from my other devices
  // the account's read markers right after that, while the servers load (socialBoot waits for them, and reports a failure)
  const readFirst = account.booted.then(() => readSync.pull());
  readFirst.catch(() => {});
  setInterval(() => { if (!document.hidden) { myNickSync.sync(); pnoteSync.sync(); } }, 5 * 60000);
  if (GUEST) account.booted.then(renderGuestBar); // "saved to your account" needs the vault key, restored just now

  // load saved servers
  const saved = store.json("hive-servers", []);
  renderAll();
  await Promise.all(saved.map((x) => addServer(x.secret, x.name, x.at || 1).catch((e) => console.error(e))));
  const want = saved.map((x) => x.secret);
  S.order.sort((a, b) => want.indexOf(S.servers.get(a).secret) - want.indexOf(S.servers.get(b).secret));
  saveServers();
  const social = await socialBoot(readFirst).catch((e) => console.error(e)); // my DM list, the account's read markers
  // the DMs and groups, my inbox: a saved server to open (where this tab was, else the last one) doesn't wait for them, it
  // opens while they load. A DM or Home does (navBootPlace only gives a place that is loaded)
  const was = history.state && history.state.hiveNav, lastSrv = store.get("hive-last");
  const early = was ? was.srv !== "home" && S.servers.has(was.srv) : !!lastSrv && S.servers.has(lastSrv);
  const dms = social ? socialLoad().catch((e) => console.error(e)) : null;
  if (!early) await dms;

  const hashMsg = msgLinkFromHash(); // a message link (#msg=…), not an invite
  if (bootHash.length > 1 && !bootLink && !hashMsg) toast("That invite link is incomplete");
  for (const j of pendingJoins()) startJoin(j).catch((e) => console.error(e)); // still waiting to be let in
  // an invite link (taken out of the address bar at the start) asks "Join a server?" once the usual server
  // is open. The setup wizard asks at its end instead (it has the link in SETUP.invite, or took it already).
  const askBoot = !!bootLink && !setupOpen() && SETUP.invite === bootLink;
  if (askBoot) SETUP.invite = "";
  const last = store.get("hive-last"), navAt = navBootPlace();
  if (navAt && navAt.srv !== "home") await openServer(navAt.srv, navAt.ch);
  else if (navAt) openHome();
  else if (last && S.servers.has(last)) await openServer(last);
  else if (last === "home" || (!S.order.length && DM.social && (dmList().length || friendsList().length))) openHome();
  else if (S.order.length) await openServer(S.order[0]);
  else renderAll();
  if (dms) dms.then(splitBoot); else splitBoot(); // the chat beside, as it was
  await dms; // (the server opened early) before a message link, an invite or the account's servers come in
  if (askBoot) inviteAsk(bootLink).catch((e) => console.error(e));
  navStart(); // back/forward from here on (this first place fixes up the current history entry)
  if (hashMsg) { clearHash(); jumpToLink(hashMsg); }
  accountAfterServers().then(() => { devicesStart(); exportsStart(); pushStart(); }); // identity and server list from my account (may switch identity and reload)
  bootDone();
  newsBoot(brandNew); // (what's new)
  if (then === "kept") toast(account.user ? "This browser now uses your account " + account.user : "Your guest is now this browser's own");
  else if (then === "signin" && !setupOpen() && !account.token) accountDialog("signin");
}

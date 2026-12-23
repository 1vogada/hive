import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { openGifs } from "../features/gif-picker.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { openWelcome } from "../server/welcome.js";
import { saidBy } from "../people/profiles.js";
import { IMPORTANT_RE, SILENT_RE } from "../chat/incoming.js";
import { catchUpDue } from "../chat/live.js";
import { away } from "../chat/notifications.js";
import { addFiles, renderTray } from "../composer/attachments.js";
import { insertAtCaret } from "../composer/mentions.js";
import { cur, renderSide } from "../render/render.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "../ui/shortcodes.js";
import { threadMenu } from "../menus/thread.js";
import { deleteMessage, insertMention } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { catchUpThreads, curThread, T, threadMsg } from "./rules.js";
import { setThreadClosed, submitThread } from "./sending.js";
import { closeThread, refreshThreadBar, renderThreadsBtn, threadBar } from "./panel.js";
import { prefs } from "../settings/prefs.js";
import { cbOut, sendKey } from "../settings/chatbox.js";
import { cbAnchor } from "../composer/drawer.js";
import { laterDraw } from "../features/send-later.js";
import { EH_EDIT_NOTE } from "../features/edit-history.js";
import { growTa } from "../composer/box.js";
import { sgWire } from "../composer/suggest.js";
import { draftCtx } from "../composer/drafts.js";
import { boxAgain } from "../chat/type-on.js";

// ---- the panel's composer
export function setThreadCompose(state) {
  T.compose = state;
  laterDraw("thread");
  const bar = $("tComposeBar"), txt = $("tComposeBarText");
  if (!state) { bar.hidden = true; return; }
  bar.hidden = false;
  txt.textContent = "";
  const b = document.createElement("b");
  if (state.mode === "reply") { txt.append("Replying to "); b.textContent = state.n; txt.append(b); }
  else { b.textContent = "Editing message"; txt.append(b, T.s && T.s.eh ? " · " + EH_EDIT_NOTE : "", " · Esc to cancel"); } // (edit history)
}
export function threadStartReply(m) {
  if ($("tComposer").hidden) return;
  setThreadCompose({ mode: "reply", id: m.id, n: saidBy(T.s, m), x: m.exp || 0 });
  $("tText").focus();
}
export function threadStartEdit(m) {
  if ($("tComposer").hidden) return;
  const ta = $("tText");
  setThreadCompose({ mode: "edit", id: m.id, n: m.n, prev: ta.value });
  ta.value = m.t;
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
export function cancelThreadCompose() {
  if (!T.compose) return false;
  const ta = $("tText");
  if (T.compose.mode === "edit") { ta.value = T.compose.prev || ""; ta.dispatchEvent(new Event("input")); }
  setThreadCompose(null);
  return true;
}
export function clearThreadAttach() {
  for (const a of T.attach) if (a.url) URL.revokeObjectURL(a.url);
  T.attach = [];
  renderTray($("tTray"), T.attach);
}

export function wireThreads() {
  $("threadX").onclick = closeThread;
  $("threadBack").onclick = closeThread;
  $("threadMore").onclick = () => threadMenu(T.s, curThread(), $("threadMore"), { align: "end", skip: ["open"] }); // (✕ beside it closes the panel)
  $("tReopen").onclick = () => { const t = curThread(); if (t) setThreadClosed(T.s, t, false); };
  $("tRules").onclick = () => { if (T.s) openWelcome(T.s); };
  $("tComposeBarCancel").onclick = () => { cancelThreadCompose(); $("tText").focus(); };
  $("tAttachBtn").onclick = () => $("tFileInput").click();
  $("tFileInput").onchange = () => { addFiles([...$("tFileInput").files], true); $("tFileInput").value = ""; };
  $("tGifBtn").onclick = () => openGifs({ thread: true });
  $("tEmojiBtn").onclick = () => openEmojiPicker(cbAnchor($("tEmojiBtn")), { keep: true, ta: $("tText"), s: T.s || cur(), side: "top", align: "end", pick: (e) => insertAtCaret(e, $("tText")) }); // (cbAnchor: composer drawer)
  // a name clicked in the thread gets mentioned in the thread's composer, not the channel's
  $("threadLog").addEventListener("click", (e) => {
    const w = e.target.closest(".who");
    const m = w && threadMsg(w.closest(".msg").dataset.id);
    if (!m) return;
    e.stopPropagation();
    insertMention(m.n, true);
  }, true);

  const ta = $("tText");
  const grow = () => growTa(ta);
  sgWire("thread", { ta, form: $("tComposer"), edit: () => !!T.compose && T.compose.mode === "edit", at: () => { const t = curThread(); return { s: T.s, chId: t && t.chId, rows: t ? t.box.rows : [] }; } });
  ta.addEventListener("input", () => {
    grow();
    const box = ta.closest(".input-box");
    box.classList.toggle("silent", SILENT_RE.test(ta.value));
    box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && sendKey(e)) { e.preventDefault(); $("tComposer").requestSubmit(); }
    else if (e.key === "Escape") {
      e.preventDefault();
      if (cancelThreadCompose()) return;
      if (T.attach.length) clearThreadAttach(); else { closeThread(); $("text").focus(); }
    } else if (e.key === "ArrowUp" && !ta.value) {
      const t = curThread();
      if (!t) return;
      const rows = t.box.rows;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].s === T.s.me && !rows[i].deleted && !rows[i].local && rows[i].t && !rows[i].dice && !rows[i].game && !rows[i].wb) { e.preventDefault(); threadStartEdit(rows[i]); break; }
    }
  });
  let sending = false;
  $("tComposer").onsubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    if (prefs.chat.emojiType && !shortcodes && /:[a-z0-9_+-]+:/i.test(ta.value) && shortcodesWanted()) { sending = true; await loadShortcodes().catch(() => {}); sending = false; }
    const text = cbOut(ta.value, T.s).trim(); // :codes: and :) → emoji (chat box settings)
    const editing = T.compose && T.compose.mode === "edit";
    if (!text && editing) { // an edit saved empty: delete the message instead (asks first)
      const t = curThread(), prev = T.compose.prev, m = t && t.box.byId.get(T.compose.id);
      if (!m) return;
      sending = true;
      try { if (await deleteMessage(T.s, m)) { ta.value = prev || ""; ta.dispatchEvent(new Event("input")); } }
      finally { sending = false; boxAgain(ta); }
      return;
    }
    if (!text && (editing || !T.attach.length)) return;
    const lim = myMaxLen(T.s, (curThread() || {}).chId);
    if (text.length > lim) return toast(tooLongText(T.s, lim));
    if (!(await ensureName())) return;
    sending = true;
    const btn = $("tComposer").querySelector(".send"), here = draftCtx.thread;
    btn.disabled = true;
    if (T.attach.length && !editing) btn.classList.add("busy");
    try { await submitThread(text); if (draftCtx.thread !== here) return; /* (another thread by now) */ ta.value = ""; grow(); ta.closest(".input-box").classList.remove("silent", "important"); }
    catch (err) {
      if (err.keep) return; // not sent after the preview (chat box settings)
      if (!err.quiet) console.error(err);
      toast(err.quiet || /upload|set up|disappear|too long/i.test(err.message || "") ? err.message : "Couldn't send, check your connection");
    }
    finally { sending = false; btn.disabled = false; btn.classList.remove("busy"); boxAgain(ta); }
  };

  // files dropped on the panel go into the thread's composer
  const pane = $("threadPane");
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  pane.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  pane.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (curThread() && !$("tComposer").hidden) addFiles([...e.dataTransfer.files], true);
  });

  const back = (ev) => {
    if (document.hidden) return;
    const t = curThread();
    if (t && !away() && t.unread) { t.unread = 0; refreshThreadBar(T.s, t); renderSide(); renderThreadsBtn(T.s); }
    for (const sv of S.servers.values()) if (catchUpDue(sv, ev, "thrCaughtAt")) catchUpThreads(sv);
  };
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", back);
  // "5m ago" on the bars goes stale: redraw them now and then
  setInterval(() => {
    const s = cur();
    if (!s || !s.thr || document.hidden) return;
    for (const el of $("log").querySelectorAll(".thread-bar")) { const t = s.thr.byId.get(el.dataset.thread); if (t) el.replaceWith(threadBar(s, t)); }
  }, 60000);
}

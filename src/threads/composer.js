import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { openGifs } from "../features/gif-picker.js";
import { openWelcome } from "../server/welcome.js";
import { saidBy } from "../people/profiles.js";
import { IMPORTANT_RE, SILENT_RE } from "../chat/incoming.js";
import { catchUpDue } from "../chat/live.js";
import { away } from "../chat/notifications.js";
import { addFiles, filesPicked, renderTray } from "../composer/attachments.js";
import { insertAtCaret } from "../composer/mentions.js";
import { cur, renderSide } from "../render/render.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { threadMenu } from "../menus/thread.js";
import { insertMention } from "../chat/actions.js";
import { catchUpThreads, curThread, T, threadMsg } from "./rules.js";
import { setThreadClosed, submitThread } from "./sending.js";
import { leaveThread, refreshThreadBar, renderThreadsBtn, threadBar } from "./panel.js";
import { cbAnchor } from "../composer/drawer.js";
import { laterDraw } from "../features/send-later.js";
import { EH_EDIT_NOTE } from "../features/edit-history.js";
import { growTa } from "../composer/box.js";
import { wireSubmit } from "../composer/submit.js";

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
  $("threadX").onclick = $("threadBack").onclick = () => leaveThread();
  $("threadMore").onclick = () => threadMenu(T.s, curThread(), $("threadMore"), { align: "end", skip: ["open"] }); // (✕ beside it closes the panel)
  $("tReopen").onclick = () => { const t = curThread(); if (t) setThreadClosed(T.s, t, false); };
  $("tRules").onclick = () => { if (T.s) openWelcome(T.s); };
  $("tComposeBarCancel").onclick = () => { cancelThreadCompose(); $("tText").focus(); };
  $("tAttachBtn").onclick = () => $("tFileInput").click();
  $("tFileInput").onchange = () => { filesPicked($("tFileInput"), $("tText")); };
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
  wireSubmit({
    k: "thread", form: $("tComposer"), ta, at: () => { const t = curThread(); return t ? { s: T.s, chId: t.chId, th: t.id, box: t.box } : null; },
    st: () => T.compose, cancel: cancelThreadCompose, edit: threadStartEdit, saved: () => setThreadCompose(null), files: () => T.attach, clear: clearThreadAttach, send: submitThread,
    esc: () => leaveThread(true),
  });
  ta.addEventListener("input", () => {
    growTa(ta);
    const box = ta.closest(".input-box");
    box.classList.toggle("silent", SILENT_RE.test(ta.value));
    box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  });

  // files dropped on the panel go into the thread's composer
  const pane = $("threadPane");
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  pane.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  pane.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (curThread() && !$("tComposer").hidden) addFiles([...e.dataTransfer.files], $("tText"));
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

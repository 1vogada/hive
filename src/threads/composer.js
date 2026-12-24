import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { openWelcome } from "../server/welcome.js";
import { catchUpDue } from "../chat/live.js";
import { away } from "../chat/notifications.js";
import { cur, renderSide } from "../render/render.js";
import { threadMenu } from "../menus/thread.js";
import { insertMention } from "../chat/actions.js";
import { catchUpThreads, curThread, T, threadMsg } from "./rules.js";
import { setThreadClosed } from "./sending.js";
import { leaveThread, refreshThreadBar, renderThreadsBtn, threadBar } from "./panel.js";
import { wireBox } from "../composer/submit.js";

// ---- the panel, wired once at boot
export function wireThreads() {
  $("threadX").onclick = $("threadBack").onclick = () => leaveThread();
  $("threadMore").onclick = () => threadMenu(T.s, curThread(), $("threadMore"), { align: "end", skip: ["open"] }); // (✕ beside it closes the panel)
  $("tReopen").onclick = () => { const t = curThread(); if (t) setThreadClosed(T.s, t, false); };
  $("tRules").onclick = () => { if (T.s) openWelcome(T.s); };
  wireBox("thread");
  // a name clicked in the thread gets mentioned in the thread's composer, not the channel's
  $("threadLog").addEventListener("click", (e) => {
    const w = e.target.closest(".who");
    const m = w && threadMsg(w.closest(".msg").dataset.id);
    if (!m) return;
    e.stopPropagation();
    insertMention(m.n, true);
  }, true);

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

import { chanOf } from "../shared/gov-rules.js";
import { slowExemptAt } from "../shared/rows.js";
import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify, msgPack } from "../ui/emoji-packs.js";
import { icon, iconGlyph } from "../ui/icons.js";
import { actsAs, mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { msgSpot } from "../kit/form.js";
import { closeGifs } from "../features/gif-picker.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { chanIcon } from "../channels/settings.js";
import { isPostChan, postTagChips, postThreadHead } from "../channels/forums.js";
import { threadArchived } from "../channels/options.js";
import { nsfwBlocked, warnFirst } from "../channels/age-warning.js";
import { aiThreadHead } from "../server/ai-modes.js";
import { saidBy } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { snippet } from "../chat/files.js";
import { cur, curChannel, renderSide } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { scheduleRender } from "../render/log.js";
import { appendMessage, jumpTo, logPlace } from "../render/message.js";
import { goToChannel } from "../ui/navigation.js";
import { threadIcon, threadSub } from "../menus/thread.js";
import {
  curThread, fmtAgo, loadOlderThread, loadThread, mayEditThread, T, threadCount, threadLastAt, threadsIn,
} from "./rules.js";
import { setThreadCompose } from "./composer.js";
import { readSoon } from "../chat/acks.js";
import { seenDraw, seenSoon } from "../chat/seen-heads.js";
import { lenCount, postNo } from "../chat/extras.js";
import { boxMoved, goneToast, writtenIn } from "../composer/submit.js";
import { draftCtx, draftKey, restoreDraft, stashDraft } from "../composer/drafts.js";
import { voiceSync } from "../features/voice.js";
import { boxLeft, useBox } from "../chat/type-on.js";
import { topBarDraw } from "../ui/top-bar.js";

// ---- panel
export async function openThread(s, id, to = "box") { // (to: see openChannel)
  const t = s.thr && s.thr.byId.get(id);
  if (!t || t.stub || t.lost || !s.channels.has(t.chId)) return toast("That thread isn't loaded");
  if (t.gone) return toast("That thread disappeared");
  // (its channel opens behind it. The thread doesn't wait for that to load: what is typed right away is meant for it)
  const opens = goToChannel(s, t.chId, to), there = S.current === s.id && s.current === t.chId;
  if (!there || nsfwBlocked(s, s.channels.get(t.chId))) { // (a channel I can't see: it said so)
    await opens;
    if (there) warnFirst(() => openThread(s, id, to));
    return;
  }
  if (curThread() !== t && draftCtx.thread !== s.id + "-" + id) { closeThread(); $("tText").value = ""; } // (its box is still as it was: closeThread)
  T.s = s; T.id = id;
  restoreDraft("thread");
  t.unread = 0;
  $("app").classList.add("thread-open");
  $("app").classList.remove("show-members");
  $("threadPane").hidden = false;
  renderThread();
  renderSide(); renderThreadsBtn(s); refreshThreadBar(s, t);
  const again = useBox($("tText"), to === "box");
  await Promise.all([loadThread(s, t), opens]);
  if (curThread() !== t) return;
  if (opens) renderThread({ keep: true }); // (the message it is about is there now)
  again();
}
export async function openThreadIn(serverId, id) { const s = S.servers.get(serverId); if (s) await openThread(s, id); }
// (aside: until the warning in front of its channel is clicked away. What was being written stays in its box, whatever is kept else)
export function closeThread(aside = false) {
  stashDraft("thread");
  if (!aside) { draftCtx.thread = null; setThreadCompose(null); }
  boxMoved("thread", draftCtx.thread && draftKey("thread", draftCtx.thread));
  closeGifs(true);
  T.s = null; T.id = null;
  $("threadPane").hidden = true;
  $("app").classList.remove("thread-open");
}

// by hand: its ✕, Esc in its empty box
export function leaveThread(back = false) { closeThread(); boxLeft($("tText"), back); }
// by itself: its messages were cleared, or it disappeared
export function threadGone(why) { const words = writtenIn(T.s, curThread().chId, T.id); closeThread(); goneToast(why, words); }

// the "🧵 name · N messages · last activity" bar under a message that has a thread
export function threadBar(s, t) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "thread-bar" + (t.closed ? " closed" : "") + (t.unread ? " unread" : "");
  b.dataset.thread = t.id;
  const ico = document.createElement("span"); ico.className = "tb-ico"; ico.append(icon(t.closed ? "lock" : "thread"));
  const nm = document.createElement("b"); nm.textContent = t.name;
  const info = document.createElement("span"); info.className = "tb-info";
  const n = threadCount(t), parts = [];
  if (t.box.loaded) parts.push(`${n}${t.box.more ? "+" : ""} message${n === 1 && !t.box.more ? "" : "s"}`);
  parts.push(fmtAgo(threadLastAt(t)));
  if (t.closed) parts.push("closed");
  info.textContent = parts.filter(Boolean).join(" · ");
  b.append(ico, nm, info);
  if (t.unread) { const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = t.unread > 99 ? "99+" : t.unread; b.append(bd); }
  b.title = "Open thread: " + t.name;
  b.onclick = (e) => { e.stopPropagation(); openThread(s, t.id); };
  emojify(b);
  if (!t.box.loaded) loadThread(s, t); // for the count; only threads under messages on screen
  return b;
}
export function refreshThreadBar(s, t) {
  if (S.current !== s.id || s.current !== t.chId) return;
  if (isPostChan(s, t.chId)) return scheduleRender(); // a forum / media channel's post list (channel features)
  const old = $("log").querySelector(`.thread-bar[data-thread="${CSS.escape(t.id)}"]`);
  if (old) old.replaceWith(threadBar(s, t));
}
export function renderThreadsBtn(s) { if (cur() === s) topBarDraw(); } // (its dot)
// the 🧵 button on top of the channel: the channel's threads, open ones first, then closed
export function threadsMenu() {
  const s = cur(), c = curChannel();
  if (!s || !c) return null;
  if (nsfwBlocked(s, c)) { warnFirst(threadsMenu, "its threads"); return null; }
  const recent = (a, b) => (threadLastAt(a) < threadLastAt(b) ? 1 : -1);
  const shut = (t) => t.closed || threadArchived(s, t); // archived ones go with the closed ones (channel features)
  const item = (t) => ({ id: t.id, label: t.name, hint: threadSub(s, t), icon: threadIcon(s, t), badge: t.unread, run: () => openThread(s, t.id) });
  const list = () => threadsIn(s, c.id), empty = [{ note: "No threads yet. Point at a message (or hold it on a phone) and pick Start a thread.", icon: "thread" }];
  const items = () => {
    const open = list().filter((t) => !shut(t)).sort(recent), closed = list().filter(shut).sort(recent);
    return [...open.map(item), closed.length > 0 && { title: "Closed and archived" }, ...closed.map(item)];
  };
  const n = list().length;
  const menu = openMenu($("threadsBtn"), n ? items : empty, { kind: "threads", label: "Threads", align: "end", wide: true, search: n > 8 && "Search threads", head: { title: "Threads", sub: chanIcon(s, c) + c.name, icon: "thread" } });
  // (how many messages each one has: known once it's loaded)
  if (n) Promise.allSettled(list().filter((t) => !t.box.loaded).map((t) => loadThread(s, t))).then((r) => { if (r.length) menu.redraw(); });
  return menu;
}

let threadRenderTimer = 0, threadShut = ""; // threadShut: why nothing could be written in the open thread when its head was drawn
export function scheduleThreadRender() {
  clearTimeout(threadRenderTimer);
  threadRenderTimer = setTimeout(() => renderThread({ keep: true }), 16);
}
export function renderThreadHead() {
  const t = curThread();
  if (!t) return;
  const s = T.s, c = s.channels.get(t.chId);
  const nm = $("threadName");
  nm.textContent = t.name; nm.title = t.name;
  emojify(nm);
  $("threadChan").replaceChildren(...(c ? [icon(c.plain ? "unlock" : "hash"), c.name] : []));
  $("threadClosedTag").hidden = !t.closed;
  const canPost = !(threadShut = postNo(s, t, t.chId));
  if (!canPost) setThreadCompose(null);
  $("tComposer").hidden = !canPost;
  voiceSync("thread"); // the 🎤 button (voice messages)
  $("tTray").hidden = !canPost || !T.attach.length;
  $("tClosed").hidden = canPost;
  $("tReopen").hidden = !(t.closed && mayEditThread(s, t));
  postThreadHead(s, t, threadShut); // archived threads (channel features), what the strip under the messages says
  $("threadPlain").hidden = !(c && c.plain);
  const ts = c && s.g && s.g.secured ? (chanOf(s.g, c.id) || {}).tslow : 0; // the channel's thread slowmode
  $("tText").placeholder = ts ? `Message this thread · ${iconGlyph("slow")}slowmode ${fmtSlow(ts)}${slowExemptAt(s.g, s.me, c.id) ? " (you're exempt)" : ""}` : "Message this thread";
  aiThreadHead(s, c); // threads follow their channel's AI mode and AI helper (AI modes)
  lenCount("thread");
}
// renderHead's hook: the thread's box locks and unlocks with the chat's (a timeout begins or runs out, a block, the rules accepted)
export function threadLock() { const t = curThread(); if (t && postNo(T.s, t, t.chId) !== threadShut) renderThreadHead(); }
export function renderThread({ keep = false } = {}) {
  const t = curThread();
  if (!t) return;
  const s = T.s, c = s.channels.get(t.chId);
  if (!c) return closeThread();
  renderThreadHead();
  const log = $("threadLog");
  const put = keep && logPlace(log), back = msgSpot(log); // (as renderLog)
  log.textContent = "";
  log._last = null;
  log._markerDone = true;
  if (t.box.more) {
    const b = document.createElement("button");
    b.className = "older"; b.textContent = "Load older messages";
    b.onclick = () => { b.disabled = true; b.textContent = "Loading…"; loadOlderThread(s, t); };
    log.append(b);
  } else log.append(threadIntro(s, t, c));
  for (const m of t.box.rows) appendMessage(s, t.box, m, log);
  seenDraw(s, t.box, log, false);
  readSoon();
  back();
  if (put) put(); else log.scrollTop = log.scrollHeight;
}
function threadIntro(s, t, c) {
  const intro = document.createElement("div"); intro.className = "intro thread-intro";
  const h = document.createElement("h2"); h.append(icon("thread"), " " + t.name);
  const p = document.createElement("p");
  p.textContent = `${t.starterN} started this thread in ${c.plain ? "🔓" : "#"}${c.name}.` + (t.box.loaded ? "" : " Loading…");
  intro.append(h, p);
  const parent = boxFor(s, t.chId).byId.get(t.ref);
  if (parent && !parent.deleted && isPostChan(s, t.chId)) { // a forum / media post: the whole first message (channel features)
    const op = mkEl("div", { class: "forum-op" });
    op._last = null; op._markerDone = true;
    appendMessage(s, boxFor(s, t.chId), parent, op);
    for (const x of op.querySelectorAll(".thread-bar, .day")) x.remove();
    intro.append(postTagChips(s, t), op);
  } else if (parent && !parent.deleted) {
    const rl = actsAs("link", document.createElement("div")); rl.className = "reply-line thread-parent";
    const b = document.createElement("b"); b.textContent = saidBy(s, parent);
    const sp = document.createElement("span"); sp.textContent = snippet(parent, 200);
    sp.dataset.es = msgPack(parent); emojify(sp, sp.dataset.es);
    rl.append(b, sp);
    rl.title = "Show it in the channel";
    rl.onclick = () => { if (phoneLayout()) closeThread(); jumpTo(parent.id); };
    intro.append(rl);
  }
  emojify(intro);
  return intro;
}
export function renderThreadMessage(s, t, m) {
  const log = $("threadLog");
  if (t.box.rows[t.box.rows.length - 1] !== m || m.re) return scheduleThreadRender();
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, t.box, m, log);
  if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
  seenSoon();
}

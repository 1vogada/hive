import { UID_RE } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { menuJustOpened, openMenu } from "../kit/menu.js";
import { memberByName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { messageMenu } from "./message.js";
import { memberMenu } from "./member.js";
import { categoryMenu, channelMenu, newChannelMenu } from "./channel.js";
import { addMenu, serverMenuAt } from "./server.js";
import { threadMenu } from "./thread.js";
import { curThread, T } from "../threads/rules.js";
import { folderMenu } from "../ui/server-folders.js";
import { homeContextAt } from "../dm/home.js";
import { rowMsg, splitView } from "../features/split.js";
import { topBarMenu, topBarTune } from "../ui/top-bar.js";

// ---------- what a right-click means ----------
// One place decides which menu a right-click (or a long press on a phone) opens: the first of these that says yes. at:
// {x, y}. The menus themselves are next to this file; the browser's own menu stays for text boxes and with Shift held.
function contextAt(target, at) {
  const s = cur(), near = (q) => target.closest(q);
  const msgEl = near(".msg"), bar = near(".thread-bar");
  if (bar && msgEl) { const { s: ms } = rowMsg(msgEl), open = ms && threadMenu(ms, ms.thr && ms.thr.byId.get(bar.dataset.thread), at); if (open) return open; } // (one that is gone: the message's menu)
  // a name or picture in a message, or an @mention: that member's menu (a signed message only)
  const pm = msgEl && personAt(target, msgEl);
  if (pm) return memberMenu(rowMsg(msgEl).s, pm, at, { into: msgEl.closest("#threadLog") ? true : msgEl.closest("#splitLog") ? "split" : false });
  if (msgEl) { const { s: ms, m } = rowMsg(msgEl); if (m) return messageMenu(ms, m, at, target); } // (the chat beside may be another server's)
  if (homeContextAt(target, at)) return true; // Home: the DM list (friends and direct messages)
  const li = near(".channel-list li"), rb = near(".rail-btn"), mem = near(".member-list li[data-member]");
  if (li && s && li.dataset.channel) return channelMenu(s, li.dataset.channel, at);
  if (li && s && li.dataset.cat) return categoryMenu(s, li.dataset.cat, at);
  if (near(".channel-list") && s) return newChannelMenu(s, at);
  if (near(".folder-btn")) return folderMenu(near(".folder-btn").dataset.folder, at);
  if (rb && rb.dataset.server) return serverMenuAt(S.servers.get(rb.dataset.server), at);
  if (rb && rb.id === "addServer") return addMenu(at);
  if (mem && s) return memberMenu(s, { s: mem.dataset.member, n: mem.dataset.name }, at); // (not a heading like "Online — 3", or the empty list's note)
  if (near(".server-title") && s) return serverMenuAt(s, at);
  if (near("#topBtns")) return topBarMenu(target, at); // (the buttons beside the channel's name)
  if (near(".thread-head") && T.s) return threadMenu(T.s, curThread(), at);
  if (near(".split-head") && !near("button")) { const v = splitView(); return v && channelMenu(v.s, v.chId, at); }
  if (near("#topBar") && (!near("button") || near("#chanName"))) return s && s.current ? channelMenu(s, s.current, at, { last: topBarTune }) : openMenu(at, topBarTune(), { kind: "top", label: "The buttons up here" });
  return null;
}

// the member a right-click in a message is about: its author's name or picture, or an @mention
function personAt(target, msgEl) {
  const { s: sv, m } = rowMsg(msgEl);
  if (!sv) return null;
  const at = target.closest(".text .at");
  if (at) {
    // "@Carol," — the mention token can carry the punctuation after the name
    const raw = at.textContent.slice(1), bare = raw.replace(/[.,!?;:)\]}'"]+$/, "");
    const uid = memberByName(sv, raw) || memberByName(sv, bare);
    return uid ? { s: uid, n: memberByName(sv, raw) ? raw : bare } : null;
  }
  if (!target.closest(".meta .who, .gutter .avatar")) return null;
  return m && m.v && UID_RE.test(m.s || "") ? { s: m.s, n: m.n } : null;
}
export function wireContext() {
  const app = $("app");
  app.addEventListener("contextmenu", (e) => {
    if (e.shiftKey || e.defaultPrevented) return; // shift + right-click keeps the browser's own menu
    if (e.target.closest("textarea, input")) return;
    if (menuJustOpened()) { e.preventDefault(); return; } // a long press already opened one
    if (contextAt(e.target, { x: e.clientX, y: e.clientY })) e.preventDefault();
  });
  // long-press for phones (iOS never fires contextmenu)
  let pressTimer = 0, pressStart = null, suppressClick = false;
  app.addEventListener("touchstart", (e) => {
    suppressClick = false; // a long-press that turned into a drag never gets its click; don't eat this tap's
    if (e.touches.length !== 1 || e.target.closest("textarea, input, .actions, .ctx")) return;
    const t = e.touches[0];
    pressStart = { x: t.clientX, y: t.clientY, target: e.target };
    pressTimer = setTimeout(() => {
      if (pressStart && contextAt(pressStart.target, { x: pressStart.x, y: pressStart.y })) {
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
  app.addEventListener("click", (e) => { if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
}

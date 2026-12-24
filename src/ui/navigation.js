import { $ } from "../core/constants.js";
import { clearHash, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { backCloses, closeTop } from "../kit/float.js";
import { closePanel } from "../kit/panel.js";
import { sideGroups } from "../server/lifecycle.js";
import { canSee } from "../channels/private.js";
import { afterWarning, gateFocus, nsfwBlocked } from "../channels/age-warning.js";
import { boxFor, loadChannel, loadOlder, pastSilent } from "../chat/incoming.js";
import { away, updateTitle } from "../chat/notifications.js";
import { jumpState, markSeen, readAt } from "../chat/read-markers.js";
import { cur, renderAll, renderRail, renderSide } from "../render/render.js";
import { phoneLayout, shutDrawers } from "../render/panes.js";
import { renderHead, renderLog } from "../render/log.js";
import { renderMembers, renderTyping } from "../render/members.js";
import { setCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";
import { goneToast } from "../composer/submit.js";
import { restoreDraft, stashDraft } from "../composer/drafts.js";
import { openHome } from "../dm/home.js";
import { boxLost, boxNone, useBox } from "../chat/type-on.js";
import { splitMain } from "../features/split.js";

// ---------- navigation ----------
export function pickChannel(s) {
  if (s.current && s.channels.has(s.current) && canSee(s, s.current)) return;
  s.current = sideGroups(s).flatMap((g) => g.chs)[0] || null; // the top one in the sidebar
}

// on a phone, what lies over the chat goes (the lists of channels and of members, a side panel): what was opened is in front
export function chatInFront() { shutDrawers(); if (phoneLayout()) closePanel(); }
export async function openServer(id, chId, to) { // (to: openChannel's)
  const s = S.servers.get(id);
  if (!s) return;
  if (chId || s.dm) shutDrawers(); else $("app").classList.remove("show-members"); // (a server alone: its channels stay in front, to pick one)
  if (!to && $("app").classList.contains("show-side")) to = "here"; // (so its message box is under them)
  stashDraft("main");
  if (S.current !== id) setCompose(null);
  S.current = id;
  S.home = !!s.dm; // a DM: Home (friends and direct messages)
  store.set("hive-last", id); // reload reopens it from here, not from the address bar
  clearHash();
  if (chId && s.channels.has(chId)) { if (canSee(s, chId)) s.current = chId; else toast("You don't have access to that channel"); }
  pickChannel(s);
  navNote();
  // the channel opens right below and draws the log itself, before anything else can change it: renderAll's own
  // log drawing would be thrown away at once (a server switch built every row of the log two times more)
  const opens = !!s.current && canSee(s, s.current);
  renderAll({ log: !opens });
  if (s.current) await openChannel(s, s.current, to);
}

// to: where the keys go (chat/type-on.js). "box": into its message box. "here": what has the focus keeps it (a jump puts it on its message).
// "nowhere": the channel that was open is gone, nobody asked for this one, so what is typed now was meant for that one. "wait": something
// in it was asked for that takes a moment longer (a thread), and what is typed is meant for that
export async function openChannel(s, chId, to = "box") {
  if (!canSee(s, chId)) return toast("You don't have access to that channel");
  afterWarning(); // (what was asked for behind another one's)
  stashDraft("main");
  const t = curThread();
  if (t && (T.s !== s || t.chId !== chId)) closeThread(); // the thread panel belongs to its channel
  if (s.current !== chId) setCompose(null);
  s.current = chId;
  const shut = nsfwBlocked(s, s.channels.get(chId)); // (age-restricted: its warning first. Continue there opens it again)
  navNote(); // (before the first await: a click during loading is its own step)
  splitMain(s, chId); // (two chats side by side)
  restoreDraft("main"); // this channel's unsent text and reply
  store.set("hive-chan-" + s.id, chId);
  if (!shut) s.unread.delete(chId); else if (to !== "here") closePanel(); // (it would lie over the warning)
  S.marker = { chId, at: readAt(chId) };
  S.jumpNew = 0;
  renderRail(); renderSide(); renderHead(); renderTyping(); renderMembers(); // (member list tabs follow the channel)
  const again = ["nowhere", "wait"].includes(to) ? null : useBox($("text"), to === "box");
  if (to === "nowhere") boxLost($("text")); else if (to === "wait") boxNone();
  // already loaded, or still loading from an earlier call: the renderLog right here draws all there is, so the log
  // isn't drawn a second time below (that came a moment later, before any rows still loading were in). A channel
  // switch used to build every row twice
  const had = boxFor(s, chId).loaded;
  renderLog();
  if (shut && to === "box") gateFocus();
  if (!shut) await loadChannel(s, chId);
  const here = () => S.current === s.id && s.current === chId;
  if (!had) await pastSilent(s, chId, boxFor(s, chId), () => here() && loadOlder(s, chId));
  if (here()) {
    if (!had) renderLog();
    renderHead();
    const line = $("log").querySelector(".new-line");
    if (line) line.scrollIntoView({ block: "center" });
    if (!shut && !away()) markSeen(s, chId);
    if (again) again();
  }
  jumpState();
  updateTitle();
}

// the same from anywhere: null when it is the open one already
export const goToChannel = (s, chId, to) => (S.current !== s.id ? openServer(s.id, chId, to) : s.current !== chId ? openChannel(s, chId, to) : null);

// the channel I was in was deleted, or is hidden from me now, and s.current is another one: that opens. words: what I was writing in it (writtenIn)
export const goneWhy = (name, hidden) => (hidden ? `You can't see #${name} any more` : `#${name} was deleted`);
export function channelGone(s, name, hidden = false, words = "") {
  if (name) goneToast(goneWhy(name, hidden), words);
  if (s.current) openChannel(s, s.current, "nowhere"); else { renderHead(); renderLog(); }
}

export function markRead(s, chId) {
  for (const c of chId ? [chId] : [...s.unread.keys()]) if (s.msgs.has(c)) markSeen(s, c); // the read marker too (synced to the account)
  if (chId) s.unread.delete(chId); else s.unread.clear();
  renderRail(); if (S.current === s.id) renderSide(); updateTitle();
}

// ---------- back / forward ----------
// Each server, channel, DM and Home that gets opened is a browser history entry. The address stays the
// same: the place lives in history.state ({hiveNav: {srv: server id | "home", ch}, hiveIdx}), so the
// browser's back/forward, Alt+←/→, a mouse's side buttons, a phone's back gesture and the ← → buttons in
// the channel header (an installed app's window has none of its own) walk back through what was opened.
// A reload stays where this tab was (navBootPlace), not where another tab last was (hive-last).
const NAV = { ready: false, busy: false, own: false, idx: 0, max: 0 };
const NAV_MAX_KEY = "hive-nav-max"; // sessionStorage: per tab, like the history itself
const BEEN = []; // the places opened in this tab, the newest first (only here in memory)
export const recentPlaces = () => BEEN; // the quick switcher's "Recent": [{srv, ch}]
function navHere() {
  if (!S.current) return S.home ? { srv: "home", ch: null } : null;
  const s = cur();
  return s ? { srv: s.id, ch: s.current || null } : null;
}
export function navNote() {
  if (!NAV.ready) return;
  const here = navHere();
  if (!here) return;
  const was = BEEN.findIndex((x) => x.srv === here.srv && x.ch === here.ch);
  if (was) { if (was > 0) BEEN.splice(was, 1); BEEN.unshift(here); BEEN.length = Math.min(BEEN.length, 30); }
  const st = history.state && history.state.hiveNav;
  if (st && st.srv === here.srv && st.ch === here.ch) return;
  // first note on this entry, or a back/forward that landed somewhere else (the channel is gone):
  // fix up this entry instead of adding one (that would throw away the forward ones)
  if (!st || NAV.busy) history.replaceState({ ...(history.state || {}), hiveNav: here, hiveIdx: NAV.idx }, "");
  else {
    NAV.idx++; NAV.max = NAV.idx;
    history.pushState({ hiveNav: here, hiveIdx: NAV.idx }, "");
  }
  navSave(); navButtons();
}
function navSave() { try { sessionStorage.setItem(NAV_MAX_KEY, String(NAV.max)); } catch {} }
function navButtons() {
  const b = $("navBack"), f = $("navFwd");
  if (b) b.disabled = NAV.idx <= 0;
  if (f) f.disabled = NAV.idx >= NAV.max;
}
// the place this tab was at before a reload, if it's still here
export function navBootPlace() {
  const st = history.state && history.state.hiveNav;
  if (!st) return null;
  NAV.idx = Math.max(0, +history.state.hiveIdx || 0);
  let max = 0;
  try { max = +sessionStorage.getItem(NAV_MAX_KEY) || 0; } catch {}
  NAV.max = Math.max(NAV.idx, max);
  if (st.srv === "home" || S.servers.has(st.srv)) return st;
  return null;
}
export function navStart() { NAV.ready = true; navNote(); navButtons(); }
async function navGo(st) {
  chatInFront(); // (a phone's back: what it leads to is seen)
  NAV.busy = true; // navNote only fixes up this entry: the open*() calls note synchronously, before their first await
  let p = null;
  try {
    if (st.srv === "home") openHome();
    else {
      const s = S.servers.get(st.srv);
      if (!s) toast("That server isn't here anymore");
      else if (S.current === s.id && st.ch && s.channels.has(st.ch)) p = openChannel(s, st.ch);
      else p = openServer(s.id, st.ch);
    }
  } finally { NAV.busy = false; }
  if (p) await p;
}
export function wireNav() {
  window.addEventListener("popstate", (e) => {
    const st = e.state && e.state.hiveNav, own = NAV.own;
    NAV.own = false;
    if (!st) return;
    const idx = Math.max(0, +e.state.hiveIdx || 0);
    // back closes what is open first, and the chat stays where it is (a phone like Android's sees to that by itself: kit/float.js backCloses)
    if (idx < NAV.idx && !own && closeTop()) return history.go(NAV.idx - idx);
    NAV.idx = idx;
    if (NAV.idx > NAV.max) { NAV.max = NAV.idx; navSave(); }
    navButtons();
    const here = navHere();
    if (here && here.srv === st.srv && here.ch === st.ch) return;
    navGo(st).catch((err) => console.error(err));
  });
  $("navBack").onclick = () => { if (NAV.idx > 0) { NAV.own = true; history.back(); } }; // (own: this one means the place before)
  $("navFwd").onclick = () => { if (NAV.idx < NAV.max) history.forward(); };
  // on a phone, back first closes what covers the chat: a drawer, a thread (side panels and pictures see to it themselves)
  const app = $("app"), open = { "show-side": shutDrawers, "show-members": shutDrawers, "thread-open": closeThread }, off = {};
  new MutationObserver(() => {
    for (const k in open) {
      const on = app.classList.contains(k) && (k !== "thread-open" || phoneLayout());
      if (on && !off[k]) off[k] = backCloses(open[k]); else if (!on && off[k]) { off[k](); off[k] = null; }
    }
  }).observe(app, { attributes: true, attributeFilter: ["class"] });
  navButtons();
}

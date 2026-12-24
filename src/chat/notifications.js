import { $ } from "../core/constants.js";
import { GUEST, isTouch, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { setIcon } from "../ui/icons.js";
import { threadName, wordsFrom } from "../channels/age-warning.js";
import { saidBy } from "../people/profiles.js";
import { snippet } from "./files.js";
import { ding } from "../settings/sound-theme.js";
import { cur } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { openThread } from "../threads/panel.js";
import { prefs } from "../settings/prefs.js";
import { mentionsOf, notifLevel } from "../settings/notify-levels.js";
import { dmNotifyTitle, dmShown, dmTitle } from "../dm/names.js";

// ---------- notifications ----------
export function away() { return document.hidden || !document.hasFocus(); }
function totalUnread() {
  let n = 0;
  for (const s of S.servers.values()) { if (s.dm && !dmShown(s)) continue; for (const v of s.unread.values()) n += v; }
  return n;
}
export function updateTitle() {
  const n = totalUnread();
  const s = cur();
  const base = s && s.dm ? (s.dm.kind === "dm" ? "@" : "") + dmTitle(s) : s && s.current && s.channels.get(s.current) ? `#${s.channels.get(s.current).name} · ${s.name}` : S.home ? "Friends" : "Hive";
  document.title = (n ? `(${n}) ` : "") + base;
  appBadge();
}
// the number on the installed app's icon (prefs.badge): @mentions and keyword alerts, and unread direct messages that
// aren't muted. Where the browser and system can show one (Chrome and Edge on a computer, iPhones); nothing elsewhere.
let badgeShown = -1;
function badgeCount() {
  let n = 0;
  for (const s of S.servers.values()) {
    if (s.dm && !dmShown(s)) continue;
    for (const [ch, v] of s.unread) n += s.dm && notifLevel(s, ch) === "all" ? v : mentionsOf(s, ch);
  }
  return n;
}
function appBadge() {
  if (!navigator.setAppBadge || GUEST) return;
  const n = prefs.badge ? badgeCount() : 0;
  if (n === badgeShown) return;
  badgeShown = n;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}
// t: the thread the message is in (null for a channel message)
// One alert (popup + sound) per channel/thread per 15 s: a burst of messages from someone typing
// in pieces gives one ding, not five. Later messages in the burst still update the popup quietly.
export const ALERT_COOLDOWN = 15000;
const lastAlert = new Map(); // tag -> time of the last loud alert
export const alertTag = (chId, t) => (t ? "hive-t-" + t.id : "hive-" + chId);
function alertDue(tag) {
  const now = Date.now();
  if (now - (lastAlert.get(tag) || 0) < ALERT_COOLDOWN) return false;
  lastAlert.set(tag, now);
  return true;
}
// shouldNotify said yes: show the popup and play our own sound (never the system one)
export function alertFor(s, chId, msg, t = null) {
  const loud = alertDue(alertTag(chId, t));
  notify(s, chId, msg, t, loud);
  if (loud) ding();
}
async function notify(s, chId, msg, t = null, loud = true) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const c = s.channels.get(chId);
  const title = s.dm ? dmNotifyTitle(s, msg, t) : t ? `${saidBy(s, msg)} · 🧵 ${threadName(s, t)} in #${c ? c.name : "?"} (${s.name})` : `${saidBy(s, msg)} · #${c ? c.name : "?"} (${s.name})`;
  const opts = {
    // a view-once or disappearing message's text never goes to the OS (notification centres keep it after it's gone)
    body: msg.vo || (msg.vf && msg.vf.length) || msg.exp ? (msg.vo || (msg.vf && msg.vf.length) ? "👁 View-once message" : "⏱ Disappearing message") : wordsFrom(s, chId, snippet(msg, 180)),
    // silent: Windows/macOS don't play their own sound; Hive plays its chosen one (ding)
    tag: alertTag(chId, t), renotify: loud, silent: true, icon: "icon-192.png",
    data: t ? { server: s.id, channel: chId, thread: t.id } : { server: s.id, channel: chId },
  };
  try { if (S.swReg) { await S.swReg.showNotification(title, opts); return; } } catch {}
  try {
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); openServer(s.id, chId).then(() => { if (t) openThread(s, t.id); }); n.close(); };
  } catch {}
}
export function renderBell() {
  const b = $("bell");
  if (!("Notification" in window)) { b.hidden = true; return; }
  const p = Notification.permission;
  setIcon(b, p === "granted" ? "bell" : "bell-off");
  b.title = p === "granted" ? "Notifications on" : p === "denied" ? "Notifications blocked in your browser's site settings" : "Turn on notifications";
}
export async function askNotify() {
  if (!("Notification" in window)) return toast("This browser can't show notifications");
  if (Notification.permission === "granted") return toast(`Notifications are on. ${isTouch ? "Hold" : "Right-click"} a server or a channel to mute it`);
  if (Notification.permission === "denied") return toast("Blocked: allow notifications in this site's settings");
  await Notification.requestPermission();
  renderBell();
  if (Notification.permission === "granted") toast("You'll get a notification for new messages while you're away");
}

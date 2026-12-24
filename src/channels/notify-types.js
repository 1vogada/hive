import { P } from "../shared/governance.js";
import { CH_MODES } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { icon, setIcon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { can } from "../server/governance.js";
import { isPostChan } from "./forums.js";
import { chanHeadExtras } from "./options.js";
import { afterWarning, gateLifted, nsfwBlocked } from "./age-warning.js";
import { mentionsMe } from "../chat/incoming.js";
import { curThread, T, threadUnreadIn } from "../threads/rules.js";
import { closeThread, openThread, renderThreadHead } from "../threads/panel.js";
import { prefs } from "../settings/prefs.js";
import { inDnd } from "../settings/status.js";
import { keywordHit, notifLevel } from "../settings/notify-levels.js";
import { chanTtl, fmtTtl, renderTtlHead } from "../features/disappearing.js";
import { ehHead } from "../features/edit-history.js";
import { blockedMsg } from "../dm/friends.js";
import { issueHead } from "../features/issues.js";
import { calHead } from "../features/events.js";

// ---------- channel notification types ----------
// Meta event {k:"channel-mode", id: channel id, mode: "normal"|"silent"|"important"} (the latest one
// wins); the {k:"channel"} create event may carry `mode` too.
//   silent:    nothing in the channel notifies or plays a sound (as if every message were /silent);
//              unread counts still show
//   important: every message notifies, even when the server or channel is muted (as if every message
//              were /important); a /silent message in it still stays silent
export const MODE_INFO = {
  normal: { icon: "", label: "Normal", choice: "Normal (mute works as usual)", hint: "", line: "Everyone's own settings count." },
  silent: { icon: "bell-off", label: "Silent", choice: "Silent: never notifies", hint: "Silent channel: messages never notify or play a sound", line: "Nothing here notifies anyone or makes a sound. Unread counts still show." },
  important: { icon: "alert", label: "Important", choice: "Important: always notifies, even if muted", hint: "Important channel: every message notifies, even if muted", line: "Every message notifies everyone, also people who muted it. Do not disturb still holds it back." },
};
Object.setPrototypeOf(MODE_INFO, null); // lookups with names from rows ("constructor", "__proto__") find nothing
// Who may change a channel's notification type: Manage channels.
export function canManageChannel(s, senderId) { return can(s, senderId, P.MANAGE_CHANNELS); }
export function setChannelMode(c, mode) { if (c) c.mode = CH_MODES.includes(mode) ? mode : "normal"; }
export function channelMode(s, chId) { const c = s.channels.get(chId); return c && CH_MODES.includes(c.mode) ? c.mode : "normal"; }
// Does an incoming message from someone else notify me (notification + sound)? The one place for it:
//   /silent, a silent channel or someone I blocked → never;
//   do not disturb → never, except /important or an important channel when "let /important
//     through DND" is on (off by default, like Discord's DND);
//   /important or an important channel → always, even when muted / level Nothing;
//   a thread message needs me in the thread (participant: started it, posted in it, @mentioned)
//     or a keyword alert;
//   else the notification level (channel override, else the server's; a mute flag = Nothing):
//     All → yes, Only @mentions → when it @mentions me or has one of my keywords, Nothing → no.
export function shouldNotify(s, chId, msg, { participant = true } = {}) {
  const mode = channelMode(s, chId);
  if (msg.sl || mode === "silent" || blockedMsg(s, msg)) return false;
  const loud = msg.im || mode === "important";
  if (inDnd() && !(loud && prefs.dndImportant)) return false;
  if (loud) return true;
  const ping = mentionsMe(msg.t, msg.ev, s) || keywordHit(msg.t);
  if (!participant && !ping) return false;
  const level = notifLevel(s, chId);
  return level === "all" || (level === "mentions" && ping);
}
menuAdd("channel", "edit", { id: "type", name: "Notification type", short: "Type", icon: "megaphone", at: 50, make: ({ s, chId }) => canManageChannel(s, s.me) && { hint: "For everyone in it", value: MODE_INFO[channelMode(s, chId)].label,
  sub: () => CH_MODES.map((k) => ({ label: MODE_INFO[k].label, hint: MODE_INFO[k].choice.replace(/^\w+:? ?/, "").replace(/^\((.*)\)$/, "$1").replace(/^./, (x) => x.toUpperCase()), icon: MODE_INFO[k].icon || "bell", picked: channelMode(s, chId) === k, run: () => setChannelModeFlow(s, chId, k) })) } });
function setChannelModeFlow(s, chId, mode) {
  const c = s.channels.get(chId);
  if (!c || channelMode(s, chId) === mode || !canManageChannel(s, s.me)) return;
  withFeedback(null, () => sendGov(s, { k: "channel-mode", id: chId, mode }), { done: `#${c.name}: ${MODE_INFO[mode].choice}`, fail: "Notification type not changed" });
}
// bits of a sidebar channel row: the notification type icon, and a dot for new messages in its threads
export function channelRowExtras(s, chId, li, unread) {
  const mode = channelMode(s, chId);
  if (mode !== "normal") {
    const i = document.createElement("span"); i.className = "chan-mode"; i.append(icon(MODE_INFO[mode].icon)); i.title = MODE_INFO[mode].hint;
    li.append(i);
  }
  const ttl = chanTtl(s, chId);
  if (ttl) li.append(mkEl("span", { class: "chan-mode chan-ttl", ico: "timer", title: `Disappearing messages: ${fmtTtl(ttl)}` }));
  if (!unread && threadUnreadIn(s, chId)) {
    const d = document.createElement("span"); d.className = "thread-dot"; d.title = "New messages in a thread";
    li.append(d);
  }
}
export function renderHeadExtras(s, c) {
  gateLifted(s, c); // (age gate: the restriction was taken off while its warning is up)
  if (c && (isPostChan(s, c.id) || nsfwBlocked(s, c))) $("composer").hidden = true; // forum / media: "New post" instead; age gate (channel features)
  chanHeadExtras(s, c); // guidelines, the ℹ button (channel features)
  issueHead(s, c); // the issue filter bar (issue mode)
  calHead(); // an open calendar: what its + does (events)
  const mode = c ? channelMode(s, c.id) : "normal";
  const el = $("chanMode");
  el.hidden = mode === "normal";
  setIcon(el, MODE_INFO[mode].icon);
  el.title = MODE_INFO[mode].hint;
  renderTtlHead(s, c); // ⏱ while the channel has disappearing messages
  ehHead(s, c); // "Edit history visible" while it's on
  const t = curThread();
  if (t && (T.s !== s || !c || t.chId !== c.id || !s.channels.has(t.chId))) closeThread();
  else if (t && nsfwBlocked(s, c)) { closeThread(true); afterWarning(() => openThread(s, t.id)); } // (the channel became age-restricted just now)
  else if (t) renderThreadHead();
}

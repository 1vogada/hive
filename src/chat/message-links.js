import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { byKeys } from "../kit/float.js";
import { menuAdd } from "../kit/menu-parts.js";
import { canSee } from "../channels/private.js";
import { nsfwBlocked, threadName, warnFirst } from "../channels/age-warning.js";
import { boxFor, loadChannel, loadOlder } from "./incoming.js";
import { jumpState } from "./read-markers.js";
import { cur } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { jumpTo, pinDrop } from "../render/message.js";
import { chatInFront, goToChannel } from "../ui/navigation.js";
import { curThread, initThreads, loadOlderThread } from "../threads/rules.js";
import { closeThread, openThread } from "../threads/panel.js";
import { goneSet, nowSrv, replyGone } from "../features/disappearing.js";
import { clearedId } from "../channels/clear.js";
import { boardJumpTo, issueBoardOn } from "../features/issue-board.js";
import { rowLand } from "./row-keys.js";
import { useBox } from "./type-on.js";
import { splitJump } from "../features/split.js";

// ---- 3. message links: <page>#msg=<first 16 hex of the server id>.<channel id>.<message id>[.<thread id>]
// The server id is the public hash the database already sees; never the secret, so a link only works
// for people who are already in that server. "msg=" can't be read as an invite (those are 43 base64 chars).
export const MSG_HASH = /^#msg=([0-9a-f]{16})\.([A-Za-z0-9_-]{8,40})\.(\d{1,18})(?:\.([A-Za-z0-9_-]{8,40}))?$/;
export const pageBase = () => location.origin + location.pathname;
export function msgLinkUrl(svId, ch, id, th) { return pageBase() + "#msg=" + svId.slice(0, 16) + "." + ch + "." + id + (th ? "." + th : ""); }
export function parseMsgLink(href) {
  let u;
  try { u = new URL(href, location.href); } catch { return null; }
  if (u.origin + u.pathname !== pageBase()) return null;
  const m = u.hash.match(MSG_HASH);
  return m ? { sv: m[1], ch: m[2], id: m[3], th: m[4] || null } : null;
}
const serverByPrefix = (p) => [...S.servers.values()].find((s) => s.id.startsWith(p)) || null;
// where message m (from the channel on screen or the open thread) lives
export function whereOf(s, m) {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return { ch: t ? t.chId : m.vch || s.current, th: m.th, tn: t ? t.name : "" }; }
  return { ch: m.vch || s.current, th: null, tn: "" };
}
// why nothing can be done with message m any more, "" while it's there: a window or a menu about it may have been open for a
// while, and its words would go somewhere after it was taken back
export function msgGone(s, m) {
  const { ch, th } = whereOf(s, m), t = th && s.thr ? s.thr.byId.get(th) : null, box = t ? t.box : s.msgs.get(ch), now = (box && box.byId.get(m.id)) || m;
  if (!s.channels.has(ch)) return "That message's channel is gone";
  if (now.deleted || clearedId(s, ch, m.id)) return "That message was deleted";
  return goneSet(s).has(m.id) || (t && t.gone) || (now.exp && now.exp <= nowSrv()) ? "That message has disappeared" : "";
}
// fillInline's hook: a message link becomes a "jump to message" chip (clicks: see wireMsgExtras)
export function msgChip(href) {
  const l = parseMsgLink(href);
  if (!l) return null;
  const s = serverByPrefix(l.sv), c = s && s.channels.get(l.ch);
  const a = mkEl("a", { class: "msg-chip", href });
  let label;
  if (!s) label = "Message in a server you're not in";
  else {
    const t = l.th && s.thr && s.thr.byId.get(l.th);
    label = c && !canSee(s, c.id) ? "🔒 A channel you don't have access to"
      : (s !== cur() ? s.name + " › " : "") + (c ? (c.plain ? "🔓" : "#") + c.name : "#unknown") + (l.th ? " › 🧵 " + (t && !t.stub ? threadName(s, t) : "a thread") : "") + " › message";
  }
  a.title = s ? "Jump to this message" : "You can only open links to servers you're in";
  a.append(mkEl("span", { class: "msg-chip-ico" }, icon("chat")), mkEl("span", { text: label }));
  return a;
}
// Older pages of box until message id is there, 25 at most (first: the field with the lowest row id it has). false: it can't go
// on, there is no connection (load said so) or nobody is looking any more
export async function olderTo(box, first, id, load, here) {
  for (let i = 0; i < 25 && !box.byId.has(id) && box.more && box[first] != null && Number(id) < box[first]; i++) {
    const was = box[first];
    await load();
    if (!here() || (box.more && box[first] === was)) return false;
  }
  return true;
}
// Opens the channel (or thread), loads older history until the message is there, then flashes it.
export async function jumpToMessage(svId, ch, id, th) {
  const s = S.servers.get(svId) || serverByPrefix(svId);
  if (!s) return toast("You're not in that server");
  if (!s.channels.has(ch)) return toast("That channel doesn't exist anymore");
  if (!canSee(s, ch)) return toast("You don't have access to that channel");
  const to = byKeys() ? "here" : "box"; // (with the keys: they go to the message, rowLand)
  await (goToChannel(s, ch, th ? "wait" : to) || loadChannel(s, ch));
  if (S.current !== s.id || s.current !== ch) return;
  if (nsfwBlocked(s, s.channels.get(ch))) return warnFirst(() => jumpToMessage(svId, ch, id, th));
  const box = boxFor(s, ch);
  if (th) {
    await initThreads(s);
    const known = () => { const t = s.thr && s.thr.byId.get(th); return t && !t.stub && !t.lost ? t : null; };
    for (let i = 0; i < 10 && !known() && box.more; i++) { const was = box.firstId; await loadOlder(s, ch); if (box.more && box.firstId === was) return; } // its start event is further back
    const t = known();
    if (!t) { useBox($("text"), to === "box"); return toast("Couldn't find that thread"); }
    await openThread(s, th, to);
    if (!(await olderTo(t.box, "tFirstId", id, () => loadOlderThread(s, t), () => curThread() === t))) return;
    const m = t.box.byId.get(id);
    if (!m) return toast("Couldn't find that message");
    if (m.deleted) return toast("That message was deleted");
    chatInFront(); setTimeout(() => flashTo(id, $("threadLog")), 60);
    return;
  }
  if (!(await olderTo(box, "firstId", id, () => loadOlder(s, ch), () => S.current === s.id && s.current === ch))) return;
  const m = box.byId.get(id);
  if (!m) return toast("Couldn't find that message");
  if (m.deleted) return toast("That message was deleted");
  if (phoneLayout() && curThread()) closeThread();
  chatInFront(); // (the panel it was tapped in, once it is found)
  if (issueBoardOn(s, ch) && boardJumpTo(s, ch, id)) return; // its card on the board, else back to the List (issue board)
  setTimeout(() => flashTo(id, $("log")), 60);
}
// like jumpTo, but scrolls at once: a link can point thousands of messages up
export function flashTo(id, log, block = "center") {
  const el = log.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (!el) return toast("That message isn't loaded");
  pinDrop(log); // (as jumpTo)
  el.scrollIntoView({ block });
  if (block === "start") log.scrollTop -= 60; // (jump to a date) its day line and a bit of what came before
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  rowLand(log, el);
  jumpState();
}
// the message that m answers: in the same log, or loaded first when it is further back
export function jumpToAnswered(s, m, log) {
  if (log.querySelector(`.msg[data-id="${CSS.escape(m.re)}"]`)) return jumpTo(m.re, log);
  const { ch, th } = whereOf(s, m);
  if (replyGone(s, { id: m.re, x: m.rex })) return toast("That message has disappeared");
  if (clearedId(s, ch, m.re)) return toast("That message was deleted");
  return log.id === "splitLog" ? splitJump(m.re) : jumpToMessage(s.id, ch, m.re, th);
}
export function jumpToLink(l) { return jumpToMessage(l.sv, l.ch, l.id, l.th); }
// boot / hashchange: a message link opened in the address bar
export function msgLinkFromHash() {
  const m = location.hash.match(MSG_HASH);
  return m ? { sv: m[1], ch: m[2], id: m[3], th: m[4] || null } : null;
}
menuAdd("message", "share", { id: "msg-link", name: "Copy message link", short: "Link", icon: "link", at: 20, make: ({ s, m }) => ({ run: () => { const w = whereOf(s, m); copy(msgLinkUrl(s.id, w.ch, m.id, w.th), "Message link copied. It only works for people in this server"); } }) });

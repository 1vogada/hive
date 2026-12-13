import { clean, MAX_FILES } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { cleanRp } from "../shared/gov-rules.js";
import { cleanChecklist, cleanPoll } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { channelSlug, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { can } from "../server/governance.js";
import { canSee } from "../channels/private.js";
import { boxFor, loadChannel, loadOlder } from "./incoming.js";
import { jumpState } from "./read-markers.js";
import { cur } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { pinDrop } from "../render/message.js";
import { openChannel, openServer } from "../ui/navigation.js";
import { curThread, initThreads, loadOlderThread } from "../threads/rules.js";
import { closeThread, openThread } from "../threads/panel.js";
import { prefs } from "../settings/prefs.js";
import { mfEl } from "./extras.js";
import { renderFwHead } from "./forwarding.js";
import { renderPoll } from "../features/polls.js";
import { renderChecklist } from "../features/checklists.js";
import { renderEmbeds } from "../features/embeds.js";
import { inboxSoon } from "./inbox.js";
import { boardJumpTo, issueBoardOn } from "../features/issue-board.js";
import { cleanDice, diceArrived } from "../features/dice.js";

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
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return { ch: t ? t.chId : s.current, th: m.th, tn: t ? t.name : "" }; }
  return { ch: s.current, th: null, tn: "" };
}
// fillInline's hook: a message link becomes a "jump to message" chip (clicks: see wireMsgExtras)
export function msgChip(href) {
  const l = parseMsgLink(href);
  if (!l) return null;
  const s = serverByPrefix(l.sv), c = s && s.channels.get(l.ch);
  const a = mfEl("a", { className: "msg-chip", href });
  let label;
  if (!s) label = "Message in a server you're not in";
  else {
    const t = l.th && s.thr && s.thr.byId.get(l.th);
    label = c && !canSee(s, c.id) ? "🔒 A channel you don't have access to"
      : (s !== cur() ? s.name + " › " : "") + (c ? (c.plain ? "🔓" : "#") + c.name : "#unknown") + (l.th ? " › 🧵 " + (t && !t.stub ? t.name : "thread") : "") + " › message";
  }
  a.title = s ? "Jump to this message" : "You can only open links to servers you're in";
  a.append(mfEl("span", { className: "msg-chip-ico" }, icon("chat")), mfEl("span", { textContent: label }));
  return a;
}
// Opens the channel (or thread), loads older history until the message is there, then flashes it.
export async function jumpToMessage(svId, ch, id, th) {
  const s = S.servers.get(svId) || serverByPrefix(svId);
  if (!s) return toast("You're not in that server");
  if (!s.channels.has(ch)) return toast("That channel doesn't exist anymore");
  if (!canSee(s, ch)) return toast("You don't have access to that channel");
  if (S.current !== s.id) await openServer(s.id, ch);
  else if (s.current !== ch) await openChannel(s, ch);
  else await loadChannel(s, ch);
  if (S.current !== s.id || s.current !== ch) return;
  const box = boxFor(s, ch);
  if (th) {
    await initThreads(s);
    const known = () => { const t = s.thr && s.thr.byId.get(th); return t && !t.stub && !t.lost ? t : null; };
    for (let i = 0; i < 10 && !known() && box.more; i++) await loadOlder(s, ch); // its start event is further back
    const t = known();
    if (!t) return toast("Couldn't find that thread");
    await openThread(s, th);
    for (let i = 0; i < 25 && !t.box.byId.has(id) && t.box.more && t.box.tFirstId != null && Number(id) < t.box.tFirstId; i++) await loadOlderThread(s, t);
    const m = t.box.byId.get(id);
    if (!m) return toast("Couldn't find that message");
    if (m.deleted) return toast("That message was deleted");
    setTimeout(() => flashTo(id, $("threadLog")), 60);
    return;
  }
  for (let i = 0; i < 25 && !box.byId.has(id) && box.more && box.firstId != null && Number(id) < box.firstId; i++) {
    await loadOlder(s, ch);
    if (S.current !== s.id || s.current !== ch) return;
  }
  const m = box.byId.get(id);
  if (!m) return toast("Couldn't find that message");
  if (m.deleted) return toast("That message was deleted");
  if (phoneLayout() && curThread()) closeThread();
  if (issueBoardOn(s, ch) && boardJumpTo(s, ch, id)) return; // its card on the board, else back to the List (issue board)
  setTimeout(() => flashTo(id, $("log")), 60);
}
// like jumpTo, but scrolls at once: a link can point thousands of messages up
function flashTo(id, log) {
  const el = log.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (!el) return toast("That message isn't loaded");
  pinDrop(log); // (as jumpTo)
  el.scrollIntoView({ block: "center" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  jumpState();
}
export function jumpToLink(l) { return jumpToMessage(l.sv, l.ch, l.id, l.th); }
// boot / hashchange: a message link opened in the address bar
export function msgLinkFromHash() {
  const m = location.hash.match(MSG_HASH);
  return m ? { sv: m[1], ch: m[2], id: m[3], th: m[4] || null } : null;
}

// ---- handleRow / handleThreadRow hook: extra fields of a msg (poll, forwarded-from)
export function msgExtras(s, msg, p, live) {
  const poll = cleanPoll(p.poll);
  if (poll) msg.poll = poll;
  const cl = cleanChecklist(p.cl); // a checklist (checklists)
  if (cl) msg.cl = cl;
  const fw = cleanFw(p.fw);
  if (fw) msg.fw = fw;
  const dice = cleanDice(p.dice); // a /roll result (dice)
  const rp = cleanRp(p.rp); // a role picker message: only from someone with Manage roles at that row (role picker)
  if (rp && msg.v && msg.sec && can(s, msg.s, P.MANAGE_ROLES)) msg.rp = rp;
  if (dice) { msg.dice = dice; diceArrived(msg, live); }
  inboxSoon(); // debounced badge recount (history loads count too: older than "read" just isn't new)
}
export const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
function cleanFw(f) {
  if (!f || typeof f !== "object") return null;
  return {
    ch: channelSlug(f.ch), n: clean(f.n, 30) || "someone", at: typeof f.at === "string" ? f.at.slice(0, 40) : "",
    tn: clean(f.tn, 100), cid: typeof f.cid === "string" && ID_RE.test(f.cid) ? f.cid : null,
    id: typeof f.id === "string" && /^\d{1,18}$/.test(f.id) ? f.id : null,
    tid: typeof f.tid === "string" && ID_RE.test(f.tid) ? f.tid : null,
    lost: Number.isInteger(f.lost) && f.lost > 0 ? Math.min(f.lost, MAX_FILES) : 0,
    dm: f.dm === 1 ? 1 : 0, // from a DM or group DM (no channel name worth showing)
  };
}

// ---- appendMessage hook: forwarded header, poll card, video embeds
export function renderMsgExtras(s, box, m, body, text, log) {
  if (m.fw) renderFwHead(s, m, body, text);
  const poll = m.poll || (m.local && m.send && cleanPoll(m.send.payload.poll));
  if (poll) renderPoll(s, box, m, poll, body, text, log);
  const cl = !poll && (m.cl || (m.local && m.send && cleanChecklist(m.send.payload.cl)));
  if (cl) renderChecklist(s, box, m, cl, body, text);
  if (m.t && prefs.chat.embeds) { try { renderEmbeds(m, body); } catch (e) { console.warn("embeds:", e); } } // one odd link must never blank the channel
}

import { P } from "../shared/governance.js";
import { cleanRp } from "../shared/gov-rules.js";
import { cleanChecklist, cleanEvent, cleanGame, cleanPoll, clEvent, clState, clText } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { copy } from "../core/helpers.js";
import { S } from "../core/state.js";
import { account } from "../account/accounts.js";
import { can } from "../server/governance.js";
import { boxFor } from "./incoming.js";
import { menuEl } from "../ui/menus.js";
import { sendEvent } from "./actions.js";
import { wireOutbox } from "./outbox.js";
import { prefs } from "../settings/prefs.js";
import { wireDisappear } from "../features/disappearing.js";
import { wireLater } from "../features/send-later.js";
import { updatePreview } from "./extras.js";
import { mfxArrived, mfxDraw, wireMfx } from "../features/message-effects.js";
import { slashCommand } from "../composer/slash.js";
import { stashDraft, wrapComposer } from "../composer/drafts.js";
import { jumpToLink, jumpToMessage, msgLinkUrl, parseMsgLink, whereOf } from "./message-links.js";
import { cleanFw, forwardFlow, renderFwHead } from "./forwarding.js";
import { pollTally, renderPoll } from "../features/polls.js";
import { renderChecklist } from "../features/checklists.js";
import { renderEmbeds } from "../features/embeds.js";
import { closePanel } from "./side-panels.js";
import { openSaved, remindDialog, remOf, savedMsgs, toggleSaved } from "./saved.js";
import { inboxItems, inboxSoon, openInbox, renderInboxBadge } from "./inbox.js";
import { parseSearch } from "./search.js";
import { cleanCr } from "../calls/record.js";
import { renderGame } from "../plugins/games.js";
import { openTasks } from "../features/tasks.js";
import { evtArrived, openCalendar, renderEvent } from "../features/events.js";
import { cleanDice, diceArrived } from "../features/dice.js";
import { wireTableMaths } from "../features/table-maths.js";
import { wireTimes } from "../features/times.js";
import { wireJumpDate } from "./jump-date.js";
import { wireSwipeReply } from "./swipe-reply.js";
import { cleanWb, renderWb, wireWhiteboard } from "../features/whiteboard.js";

// ---- handleRow / handleThreadRow hook: extra fields of a msg (poll, checklist, forwarded-from, dice, role picker)
export function msgExtras(s, msg, p, live) {
  const poll = cleanPoll(p.poll);
  if (poll) msg.poll = poll;
  const evt = poll && cleanEvent(p.evt); // something planned: its poll asks who comes (events)
  if (evt) { msg.evt = evt; evtArrived(s, msg); }
  const cl = cleanChecklist(p.cl); // a checklist (checklists)
  if (cl) msg.cl = cl;
  const game = cleanGame(p.game); // a plugin's game (games)
  if (game) msg.game = game;
  const fw = cleanFw(p.fw);
  if (fw) msg.fw = fw;
  const dice = cleanDice(p.dice); // a /roll result (dice)
  const rp = cleanRp(p.rp); // a role picker message: only from someone with Manage roles at that row (role picker)
  if (rp && msg.v && msg.sec && can(s, msg.s, P.MANAGE_ROLES)) msg.rp = rp;
  if (dice) { msg.dice = dice; diceArrived(msg, live); }
  const cr = s.dm && cleanCr(p.cr); // a call that was, or was missed (calls)
  if (cr) msg.cr = cr;
  const wb = cleanWb(p.wb); // a whiteboard
  if (wb) msg.wb = wb;
  mfxArrived(msg, p, live); // (message effects)
  inboxSoon(); // debounced badge recount (history loads count too: older than "read" just isn't new)
}
// ---- appendMessage hook: forwarded header, poll or checklist card, video embeds
export function renderMsgExtras(s, box, m, body, text, log) {
  if (m.fw) renderFwHead(s, m, body, text);
  const poll = m.poll || (m.local && m.send && cleanPoll(m.send.payload.poll));
  const evt = poll && (m.evt || (m.local && m.send && cleanEvent(m.send.payload.evt)));
  if (evt) renderEvent(s, box, m, evt, body, text);
  else if (poll) renderPoll(s, box, m, poll, body, text, log);
  const cl = !poll && (m.cl || (m.local && m.send && cleanChecklist(m.send.payload.cl)));
  if (cl) renderChecklist(s, box, m, cl, body, text);
  const game = !poll && !cl && (m.game || (m.local && m.send && cleanGame(m.send.payload.game)));
  if (game) renderGame(s, box, m, game, body, text); // (games)
  const wb = !poll && !cl && !game && (m.wb || (m.local && m.send && cleanWb(m.send.payload.wb)));
  if (wb) renderWb(s, m, wb, body, text); // (whiteboard)
  mfxDraw(m, body); // (message effects)
  if (m.t && prefs.chat.embeds) { try { renderEmbeds(m, body); } catch (e) { console.warn("embeds:", e); } } // one odd link must never blank the channel
}
// ---- messageMenu hook: copy message link, forward, save, remind me
export function msgMenuExtras(s, m) {
  if (m.local || /^local:/.test(m.id)) return [];
  const w = whereOf(s, m);
  const isSaved = savedMsgs.has(s.id, m.id);
  return [
    { label: "Copy message link", icon: "🔗", run: () => copy(msgLinkUrl(s.id, w.ch, m.id, w.th), "Message link copied. It only works for people in this server") },
    // view-once messages: no forwarding, no saving (a copy elsewhere would outlive it); removing still works
    !m.vo && { label: "Forward", icon: "↪", run: () => forwardFlow(s, m) },
    (!m.vo || isSaved) && { label: isSaved ? "Remove from saved" : "Save message", icon: "🔖", run: () => toggleSaved(s, m) },
    !m.vo && { label: remOf(s.id, m.id) ? "Change reminder…" : "Remind me…", icon: "⏰", run: () => remindDialog(s, m) },
  ];
}
// ---- wiring (called from main once both composers are set up)
export function wireMsgExtras() {
  wrapComposer("main");
  wrapComposer("thread");
  wireDisappear(); // ⏱ in both composers
  wireLater(); // ⏰ Send later in both composers (send later)
  wireOutbox();
  wireTableMaths(); wireWhiteboard(); wireTimes(); wireMfx(); wireJumpDate(); wireSwipeReply(); // 🕒 and 🎉 in both composers, the day lines, touch
  $("savedBtn").onclick = openSaved;
  $("inboxBtn").onclick = openInbox;
  $("tasksBtn").onclick = openTasks;
  $("calBtn").onclick = openCalendar;
  // message links: jump inside the app instead of navigating
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    const l = a && parseMsgLink(a.href);
    if (!l) return;
    e.preventDefault();
    jumpToLink(l);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !$("mfPanel") || menuEl || document.querySelector("dialog[open]")) return;
    if (e.target.closest && e.target.closest("textarea") && !e.target.closest("#mfPanel")) return;
    e.preventDefault(); closePanel();
  });
  document.addEventListener("pointerdown", (e) => {
    const p = $("mfPanel");
    if (!p || p.contains(e.target) || (p._btn && p._btn.contains(e.target)) || (e.target.closest && e.target.closest(".ctx, dialog"))) return;
    closePanel();
  }, true);
  // a search panel belongs to its server
  setInterval(() => { const p = $("mfPanel"); if (p && p.dataset.kind === "search" && p._server !== S.current) closePanel(); }, 1000);
  // sign in / out: the saved list follows the account
  const aSet = account.set, aClear = account.clear;
  account.set = function (...a) { aSet.apply(this, a); savedMsgs.reload(); };
  account.clear = function (...a) { aClear.apply(this, a); savedMsgs.reload(); };
  savedMsgs.load();
  const keep = () => { stashDraft("main"); stashDraft("thread"); };
  addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => { if (document.hidden) keep(); });
  updatePreview("main"); updatePreview("thread");
  renderInboxBadge();
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { parseMsgLink, msgLinkUrl, jumpToMessage, savedMsgs, inboxItems, parseSearch, slashCommand, cleanPoll, pollTally, sendEvent, boxFor, cleanChecklist, clEvent, clState, clText });
}
// ---------- end of messaging extras ----------

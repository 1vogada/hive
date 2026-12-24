import { UID_RE } from "../shared/basics.js";
import { isBotIn } from "../shared/governance.js";
import { EMOJI_TEST } from "../shared/messages.js";
import { $, GROUP_MS } from "../core/constants.js";
import { colorFor, initials, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify, msgPack, ONLY_EMOJI } from "../ui/emoji-packs.js";
import { icon, setIconText } from "../ui/icons.js";
import { actsAs, mkEl } from "../kit/el.js";
import { menuOwner } from "../kit/menu.js";
import { msgSpot } from "../kit/form.js";
import { renderGifs } from "../features/gifs.js";
import { rpCard, rpOf } from "../server/role-picker.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/age-warning.js";
import { badgeMarks } from "../server/badges.js";
import { openProfile } from "../people/profile-card.js";
import { botFold, botOffText } from "../bots/settings.js";
import { dispName, saidBy, srvName, youOr } from "../people/profiles.js";
import { paintName } from "../people/name-style.js";
import { myNick } from "../people/nicknames.js";
import { boxFor, mentionsMe } from "../chat/incoming.js";
import { renderFiles, snippet } from "../chat/files.js";
import { curChannel } from "./render.js";
import { renderTimer, scheduleRender } from "./log.js";
import { fillText } from "./highlight.js";
import { emojiMenu, messageMenu } from "../menus/message.js";
import { canEdit, insertMention, react, startEdit, startReply } from "../chat/actions.js";
import { isSaving, textNow } from "../chat/sending.js";
import { canStartThread, threadOf } from "../threads/rules.js";
import { startThreadFlow } from "../threads/sending.js";
import { threadBar } from "../threads/panel.js";
import { localDecorate, markDelivery } from "../chat/delivery.js";
import { readSoon } from "../chat/acks.js";
import { seenDraw, seenSoon } from "../chat/seen-heads.js";
import { prefs } from "../settings/prefs.js";
import { highlightKeywords } from "../settings/notify-levels.js";
import { fxPopNew } from "../ui/channel-cards.js";
import { msgFmt } from "../settings/chatbox.js";
import { expTag, nowSrv, replyGone } from "../features/disappearing.js";
import { voLine } from "../features/view-once.js";
import { ehTag } from "../features/edit-history.js";
import { vofCard } from "../features/view-once-files.js";
import { jumpToAnswered } from "../chat/message-links.js";
import { renderMsgExtras } from "../chat/extras-wiring.js";
import { blockedMsg } from "../dm/friends.js";
import { crCard, crOf } from "../calls/record.js";
import { clearedId } from "../channels/clear.js";
import { encAtOf } from "../channels/encrypt.js";
import { cemoMsg } from "../server/emoji.js";
import { PL } from "../plugins/plugins.js";
import { pluginsView } from "../plugins/rpc.js";
import { plNotesEl } from "../plugins/notes.js";
import {
  issueHead, issueHides, issueMayAny, issueMayGive, issueMenu, issueMode, issueOf, issuePill,
} from "../features/issues.js";
import { boardHold, issueBoardOn } from "../features/issue-board.js";
import { taskChip, taskDialog } from "../features/tasks.js";
import { diceCard, diceOf } from "../features/dice.js";
import { rowLand } from "../chat/row-keys.js";
import { inSplit } from "../features/split.js";

// prefs.clock: "auto" (the browser's own format), "24" or "12". The same as d.toLocaleTimeString([], options), but
// with one formatter per format, made once: making one is slow and a chat draws a few times per row, by the hundred
const TIME_OPTS = { t12: { hour: "numeric", minute: "2-digit", hour12: true }, t24: { hour: "2-digit", minute: "2-digit", hour12: false }, t: { hour: "2-digit", minute: "2-digit" } };
const timeFmts = new Map();
function fmtWith(k, d) {
  if (isNaN(d)) return ""; // (no time: format() would throw, toLocaleTimeString says "Invalid Date")
  let f = timeFmts.get(k);
  if (!f) timeFmts.set(k, (f = new Intl.DateTimeFormat([], TIME_OPTS[k])));
  return f.format(d);
}
export const fmtTime = (d) => fmtWith(prefs.clock === "12" ? "t12" : prefs.clock === "24" ? "t24" : "t", d);
export function fmtWhen(at) { const d = new Date(at); return isNaN(d) ? "" : d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString() + " " + fmtTime(d); } // (with the day, unless it is today)
// the narrow one next to grouped messages: no AM/PM (the group's first message has it)
export const fmtShort = (d) => (prefs.clock === "12" ? fmtWith("t12", d).replace(/\s*[ap]\.?\s?m\.?$/i, "") : fmtWith("t24", d));
export function fmtDay(d) {
  const t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}

// the author's name (appendMessage): role color, and the "unverified" mark once the server has an owner
function decorateAuthor(s, m, who, meta) {
  if (!s.g || m.local) return;
  if (m.v) {
    paintName(who, s, m.s); // role color or their own name style
    const b = badgeMarks(s, m.s); if (b) meta.append(b); // (badges)
    return;
  }
  if (m.v === false && s.g.secured) meta.append(mkEl("span", { class: "tag unverified", text: "unverified", title: "Sent before this server had an owner, without a signature. It can't be checked who sent it." }));
}
// BOT tag: only in plaintext Claude channels, for the ids the CLI ("claude") and the MCP server
// ("claude-<hash>") post as. It's only a label: in a plaintext channel anyone can post as anyone.
// Encrypted channels show no BOT tag until bots can prove who they are (signatures).
function isBot(s, m) {
  // signed sender whose roster entry says bot:true (the MCP server and claude-channel post that), or marked
  // as an AI member (AI modes): tagged in any channel; the signature proves it's the same identity
  const r = m.v && s.g && s.g.roster ? s.g.roster.get(m.s) : null;
  if ((r && r.bot) || (m.v && isBotIn(s.g, m.s))) return true;
  // old unsigned bot posts in plaintext Claude channels
  const c = s.channels.get(m.vch || s.current);
  return !!(c && c.plain) && !m.v && (m.s === "claude" || m.s.startsWith("claude-"));
}

// logEl: the thread panel's log for thread messages (m.th set), else the channel log
export function appendMessage(s, box, m, logEl) {
  if (m.deleted) return;
  if (issueHides(s, box, m)) return; // archived, or not what the issue filter shows (issue mode)
  if (m.exp && m.exp <= nowSrv() && !m.local) return; // disappeared a moment ago (expPurge takes it out right after)
  const log = logEl || $("log");
  // someone I blocked (not in a 1-on-1 DM: that one is hidden as a whole): folded, like Discord,
  // one line per run of their messages, "Show" opens that run
  if (!m.blkShow && blockedMsg(s, m)) {
    const k = log._blk;
    if (k && k.uid === m.s && log.lastElementChild === k.el) { k.list.push(m); k.txt.textContent = `${k.list.length} blocked messages`; return; }
    const txt = mkEl("span", { text: "1 blocked message" });
    const el = mkEl("div", { class: "msg blocked-msg", "data-fold": m.id }, mkEl("span", { class: "blk-ico", ico: "block" }), txt,
      mkEl("button", { type: "button", class: "linkish", text: "Show", onclick: () => { for (const x of log._blkRuns.get(el) || []) x.blkShow = true; scheduleRender(); } }));
    log.append(el);
    log._blk = { uid: m.s, el, txt, list: [m] };
    (log._blkRuns || (log._blkRuns = new Map())).set(el, log._blk.list);
    log._last = null;
    return;
  }
  if (m.botOff && !m.botShow && botFold(s, m, log)) return; // a bot's message its settings don't allow (bot settings)
  const when = new Date(m.at);
  const prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) {
    const d = document.createElement("div"); d.className = "day"; d.textContent = fmtDay(when);
    log.append(d);
    log._last = null;
  }
  const mine = m.s === s.me;
  let newLine = false;
  if (!m.th && !log._markerDone && S.marker && S.marker.chId === s.current && S.marker.at && m.at > S.marker.at && !mine) {
    const nl = document.createElement("div"); nl.className = "new-line"; nl.innerHTML = "<span>new</span>";
    log.append(nl);
    log._markerDone = true;
    newLine = true;
  }
  const iss = !m.th && !m.local && m.vch && issueMode(s, m.vch) ? issueOf(s, box, m) : null; // (issue mode)
  const cont = !newLine && !m.re && !iss && log._last && log._last.s === m.s && log._last.n === m.n && when - new Date(log._last.at) < GROUP_MS;
  const row = document.createElement("div");
  row.className = "msg" + (cont ? " cont" : " first") + (mine ? " mine" : "") + (!mine && mentionsMe(m.t, m.ev, s) ? " mention" : "") + (isSaving(m) ? " pending" : "");
  row.dataset.id = m.id;
  if (cont && log._lastRow && log._lastRow.isConnected) log._lastRow.classList.add("mb-nx"); // (message style: the bubble before this one in a run)

  const gutter = document.createElement("div"); gutter.className = "gutter";
  const body = document.createElement("div"); body.className = "body";
  if (cont) {
    const st = document.createElement("span"); st.className = "side-time"; st.textContent = fmtShort(when); st.title = when.toLocaleString();
    gutter.append(st);
  } else {
    // signed: the sender's picture and nickname/name in this server; unsigned: only what the row says
    const signed = m.v || m.local;
    const av = signed ? memberAvatar(dispName(s, m.s, m.n), m.s, "avatar", s) : mkEl("div", { class: "avatar", text: initials(m.n) });
    if (!signed) av.style.background = colorFor(m.s);
    if (m.v) avatarOpens(s, m, av);
    gutter.append(av);
  }
  if (m.re) {
    const orig = box.byId.get(m.re);
    const rl = actsAs("link", document.createElement("div")); rl.className = "reply-line";
    const b = document.createElement("b"); b.textContent = orig && !orig.deleted ? saidBy(s, orig) : "";
    const sp = document.createElement("span");
    sp.textContent = !orig ? (replyGone(s, { id: m.re, x: m.rex }) ? "⏱ message disappeared" : clearedId(s, m.vch, m.re) ? "cleared message" : "an older message") : orig.deleted ? "deleted message" : snippet(orig, 120);
    if (orig && !orig.deleted) { sp.dataset.es = msgPack(orig); emojify(sp, sp.dataset.es); }
    rl.append(b, sp);
    rl.onclick = () => jumpToAnswered(s, m, log.isConnected ? log : rl.closest(".log") || log); // (drawn aside, then moved into the log: patchMessage)
    body.append(rl);
  }
  if (!cont) {
    const meta = document.createElement("div"); meta.className = "meta";
    const who = document.createElement("span"); who.className = "who"; who.textContent = saidBy(s, m);
    if ((m.v || m.local) && myNick(m.s)) who.title = srvName(s, m.s, m.n) + " (your nickname for them: only you see it)";
    who.onclick = (e) => { if (m.v && UID_RE.test(m.s)) openProfile(s, m.s, m.n, who); else insertMention(m.n, inSplit(s, m) ? "split" : !!m.th); e.stopPropagation(); };
    meta.append(who);
    decorateAuthor(s, m, who, meta);
    if (isBot(s, m)) { const tg = document.createElement("span"); tg.className = "tag"; tg.textContent = "BOT"; meta.append(tg); }
    if (m.out) meta.append(mkEl("span", { class: "tag unverified", text: "not a member", title: "This open channel can be written by anyone with Hive's public key. This sender isn't in the server's member list, whatever name they use." }));
    if (m.botOff) meta.append(mkEl("span", { class: "tag bot-off-tag", text: "not allowed", title: botOffText(m.botOff) })); // shown after a click on a folded one (bot settings)
    const t = document.createElement("span"); t.className = "time"; t.textContent = fmtTime(when); t.title = when.toLocaleString();
    meta.append(t);
    if (iss) meta.append(issuePill(s, m, iss)); // (issue mode)
    if (iss && iss.task) meta.append(taskChip(s, iss.task, iss.st === "done" || iss.st === "wontfix", issueMayGive(s, m) ? () => taskDialog(s, { m, key: null, text: snippet(m, 100), task: iss.task }) : null)); // (tasks)
    body.append(meta);
  }
  const pinned = box.pins.has(m.id);
  const dice = diceOf(m); // a /roll result: the card instead of its text (dice)
  const crec = !dice && crOf(m); // what a DM keeps of a call (calls)
  const rpk = !dice && !crec && rpOf(m); // a role picker message: its card (role picker)
  const words = textNow(m); // (an edit of mine that is being saved)
  let text = null;
  if (words || m.edited || pinned) {
    text = document.createElement("div"); text.className = "text";
    if (dice) text.append(diceCard(m, dice)); else if (crec) text.append(crCard(s, m, crec)); else if (rpk) text.append(rpCard(s, m, rpk)); else
    fillText(text, words, msgFmt(s, box, m)); // greentext, markdown on/off (chat box settings)
    if (!mine && highlightKeywords(text)) row.classList.add("keyword");
    text.dataset.es = msgPack(m);   // the message itself: sender's emoji style
    emojify(text, text.dataset.es, true);
    if (prefs.chat.jumbo && words && words.length <= 60 && ONLY_EMOJI.test(words) && EMOJI_TEST.test(words)) text.classList.add("jumbo");
    if (m.edited) text.append(ehTag(s, box, m)); // a button while edit history is on and there's something to show
    if (m.pt && encAtOf(s, m)) text.append(mkEl("span", { class: "edited pre-enc", ico: "unlock", title: "Sent before this channel was encrypted: stored as plain text, which anyone with the app's public key can read" })); // (encrypting an open channel)
    if (pinned) { const e = document.createElement("span"); e.className = "edited"; e.append(icon("pin")); e.title = "Pinned"; text.append(e); }
    if (m.sl) { const e = document.createElement("span"); e.className = "edited silent-tag"; setIconText(e, "🔕 silent"); e.title = "Sent silently: nobody got a notification"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    if (m.im) { const e = document.createElement("span"); e.className = "edited important-tag"; setIconText(e, "❗ important"); e.title = "Important: notifies everyone, even if they muted this"; e.dataset.es = S.emoji; emojify(e); text.append(e); }
    body.append(text);
  }
  const long = !!(text && words && (words.length > 1500 || words.split("\n").length > 25)); // long messages: folded
  if (m.exp) (text && !long ? text : body).append(expTag(m.exp)); // ⏱ and how long it has left (under a folded text, not inside it)
  if (long) collapseLong(m, text);
  if (m.t) renderGifs(m, body, text);
  if (m.files && m.files.length) renderFiles(s, m, body);
  if (m.vf && m.vf.length) vofCard(s, box, m, body); // a placeholder until it's opened (view-once attachments)
  renderMsgExtras(s, box, m, body, text, log); // forwarded header, poll, video embeds
  if (PL.notes.size) { const pn = plNotesEl(s, m); if (pn) body.append(pn); } // a plugin's note under it, only here (ui:note)

  if (m.reacts && m.reacts.size) {
    const rx = document.createElement("div"); rx.className = "reacts";
    for (const [e, who] of m.reacts) {
      const b = document.createElement("button");
      b.className = "react" + (who.has(s.me) ? " on" : "");
      b.title = [...who].map(([uid, n]) => youOr(s, uid, n)).join(", ");
      b.dataset.e = e; b.dataset.who = b.title; // the hover adds :name: (emojiHover)
      const em = document.createElement("span"); em.textContent = e;
      const n = document.createElement("span"); n.className = "n"; n.textContent = who.size;
      b.append(em, n);
      b.onclick = () => react(s, m, e);
      rx.append(b);
    }
    body.append(rx);
  }
  if (m.vo && !m.local && m.vch) body.append(voLine(s, box, m)); // view-once: who has seen it, when it goes
  if (!m.th) { const t = threadOf(s, m.id); if (t) body.append(threadBar(s, t)); }

  const acts = document.createElement("div"); acts.className = "actions";
  // which buttons is decided now; the buttons themselves are made the first time the bar can show (actsFill:
  // hover, focus, a menu on the row). A redraw of a long log no longer builds ~6 buttons and icons per row
  const want = [];
  const mk = (label, title, fn) => want.push([label, title, fn]);
  acts._fill = () => {
    acts._fill = null;
    for (const [label, title, fn] of want) { const b = document.createElement("button"); b.append(icon(label)); b.title = title; b.setAttribute("aria-label", title); b.onclick = (e) => { e.stopPropagation(); fn(b); }; acts.append(b); }
  };
  mk("😀", "React", (b) => emojiMenu(s, m, b));
  mk("↩", "Reply", () => startReply(m));
  if (canEdit(s, m)) mk("✎", "Edit", () => startEdit(m));
  if (!m.th && !threadOf(s, m.id) && canStartThread(s, m.vch || s.current, s.me)) mk("🧵", "Start thread", () => startThreadFlow(s, m));
  if (!m.th && !m.local && m.vch && issueMode(s, m.vch) && issueMayAny(s, m)) mk("issue", "Issue status", (b) => issueMenu(s, m, b)); // (issue mode)
  mk("⋯", "More", (b) => messageMenu(s, m, b));

  if (m.local) localDecorate(s, m, row, body, acts);
  // (message style) the time at the end of the bubble: shown only by style.css while a theme puts it there
  body.append(mkEl("span", { class: "mb-time", "aria-hidden": "true", text: fmtShort(when) }));
  row.append(gutter, body, acts);
  emojify(body); // names, reactions etc.: my style (parts with data-es are already done)
  cemoMsg(s, body, m); // <:name:id> tokens in the text and reactions → the server's pictures (custom server emoji)
  log.append(row);
  log._last = m;
  log._lastRow = row;
  if (!logEl) fxPopNew(s, m, row); // (effect themes: new messages glow once)
  if (mine && !m.local) markDelivery(s, box, log, m);
}

// a signed message's picture opens the sender's profile (adoptLocal: my own message, once the database took it)
export function avatarOpens(s, m, av) { av.classList.add("clickable"); av.onclick = (e) => { e.stopPropagation(); openProfile(s, m.s, m.n, av); }; }

// a message's action bar gets its buttons the first time it can show: the pointer over the row, focus in it, or a
// menu opened on it (openMenu). Same buttons and order as before; only made later (see appendMessage). Until then
// the bar is empty, and style.css keeps an empty one hidden (a row drawn under a resting pointer gets its mouseover
// a frame later)
export function actsFill(row) { const a = row && row.querySelector && row.querySelector(":scope > .actions"); if (a && a._fill) a._fill(); }
for (const ev of ["mouseover", "focusin"]) document.addEventListener(ev, (e) => { const r = e.target && e.target.closest ? e.target.closest(".msg") : null; if (r) actsFill(r); }, { capture: true, passive: true });

// long messages: a text body over about 25 lines is cut off with a fade and "Show more"; which ones are
// open is kept while the page is (redraws keep them open)
const expandedMsgs = new Set();
function collapseLong(m, text) {
  const open = expandedMsgs.has(m.id);
  const btn = mkEl("button", { type: "button", class: "link-btn show-more", "aria-expanded": String(open), text: open ? "Show less" : "Show more", onclick: (e) => {
    e.stopPropagation();
    const now = !expandedMsgs.has(m.id);
    if (now) expandedMsgs.add(m.id); else expandedMsgs.delete(m.id);
    text.classList.toggle("collapsed", !now);
    btn.textContent = now ? "Show less" : "Show more";
    btn.setAttribute("aria-expanded", String(now));
    if (!now && text.getBoundingClientRect().top < 0) text.scrollIntoView({ block: "start" });
  } });
  text.classList.toggle("collapsed", !open);
  text.after(btn);
  // it may fit after all (a wide window): then no button
  requestAnimationFrame(() => { if (!open && text.isConnected && text.scrollHeight <= text.clientHeight + 2) { text.classList.remove("collapsed"); btn.remove(); } });
}
export function renderMessage(s, chId, m) {
  pluginsView(); // (plugins)
  const log = $("log");
  if (isPostChan(s, chId)) { scheduleRender(); return; } // forum / media: the post list (channel features)
  if (issueBoardOn(s, chId)) { scheduleRender(); return; } // the board: a new card (issue board)
  const rows = boxFor(s, chId).rows;
  // a reply at the end is appended too (its quote comes from box.byId either way), my own reply's "sending" copy as
  // well (adoptLocal then turns it into the real row). It got a full redraw before, and still does when that would
  // change more than its row (logStale)
  if (rows[rows.length - 1] !== m || (m.re && logStale(log))) { scheduleRender(); return; }
  // a scroll to the newest row already waiting for this frame (pinLog): the log counts as at the bottom without
  // asking the browser, which would lay out the whole log again for every row of a burst (a catch-up after sleep)
  const waits = pinWaits(log), end = waits ? 0 : log.scrollHeight;
  const near = waits || end - log.scrollTop - log.clientHeight < 150;
  appendMessage(s, boxFor(s, chId), m);
  const mine = m.s === s.me && !m.re; // (my own reply, from another device: only when near, as before)
  if (near || mine) pinLog(log, end, mine);
  seenSoon();
  if (issueMode(s, chId)) issueHead(s, curChannel()); // the counts (issue mode)
}
// what a full redraw would change besides one row, since the log was last drawn whole: the "new" line (it goes once I
// send: S.marker), "Today" / "Yesterday" (past midnight), a message menu's highlight on its row (a redraw drops it)
function logStale(log) { return log._marker !== S.marker || log._day !== new Date().toDateString() || !!(menuOwner && log.contains(menuOwner)); }
// Scroll the log to its newest row before the next frame is drawn, once however many rows came in until then. Was
// scrollTop = scrollHeight right away for every row: two layouts of the whole log per row. Whatever asks "is the log at
// the bottom?" in between takes a waiting pin as yes (bumpJump, renderLog, patchMessage, the motion slide-in).
// At the frame the rule is the one each row had: my own message goes to the bottom (force); else the log has to be
// within 150 px of where its rows ended before the first of these came (end: scrollHeight then), so scrolling away
// in the meantime keeps the pin from pulling the log back, as the next row's own check would have. (Not "scrollTop
// unchanged": the browser moves scrollTop itself to keep the rows in view when one above changes height, e.g. the
// delivery line moving from my last message to the new one.) renderLog, jumpTo and flashTo place the log themselves
// and drop the pin (pinDrop).
function pinLog(log, end, force = false) {
  if (force) log._pinForce = true;
  if (log._pinT) return;
  log._pinEnd = end;
  log._pinT = requestAnimationFrame(() => {
    const go = log._pinForce || log.scrollTop + log.clientHeight > log._pinEnd - 150;
    log._pinT = 0; log._pinForce = false;
    if (go) log.scrollTop = log.scrollHeight;
  });
}
export function pinWaits(log) { return !!(log && log._pinT); }
export function pinDrop(log) { if (log._pinT) { cancelAnimationFrame(log._pinT); log._pinT = 0; } log._pinForce = false; }
// Where somebody reads in a chat (this one, a thread, the one beside) while it is drawn again: const put = logPlace(log); … put().
// At its end it stays at its end. Else the first message whose words begin on the screen stays where it is, whatever became of
// the ones above it (a reaction, an edit, gone), or the one after it when it went itself. (scrollTop alone doesn't do that, and
// setting it keeps the browser from doing it)
const wordsAt = (row) => (row.querySelector(":scope > .body > .text") || row).getBoundingClientRect().top;
export function logPlace(log) {
  const top = log.scrollTop, view = log.getBoundingClientRect(), rows = log.querySelectorAll(":scope > .msg[data-id]");
  if (log.scrollHeight - top - log.clientHeight < 150) return () => { log.scrollTop = log.scrollHeight; };
  let i = 0, end = rows.length;
  while (i < end) { const mid = (i + end) >> 1; if (wordsAt(rows[mid]) < view.top) i = mid + 1; else end = mid; }
  if (i && (i === rows.length || wordsAt(rows[i]) > view.bottom)) i--; // (one that is taller than the chat)
  const near = [...rows].slice(i, i + 5).map((x) => [x.dataset.id, wordsAt(x)]);
  return () => {
    log.scrollTop = top;
    for (const [id, at] of near) { const x = log.querySelector(`:scope > .msg[data-id="${CSS.escape(id)}"]`); if (x) { log.scrollTop += wordsAt(x) - at; return; } }
  };
}

// A change to one message in the open channel: only its row is drawn again, as renderLog would draw it there (same
// grouping and classes; the next full redraw gives the same DOM). The kinds: a reaction, an edit, a poll vote (or the
// poll ended), a checklist tick or item, a pin, a thread started on it, a view-once message seen (its "seen" line, its
// time left), my own message the database took (adopt: its row still has the sending copy's id, oldId). False when
// that isn't enough or isn't safe, and the caller redraws the whole log as before (scheduleRender): a full redraw
// already waiting, posts, the issue board or issue mode, an age gate, a folded row (blocked, bot), a row that isn't
// drawn or is gone, an edit (or adopt) that replies quote, or a log a full redraw would change elsewhere too
// (logStale: the "new" line, the day, a menu).
const PATCH_KINDS = new Set(["react", "edit", "vote", "check", "game", "pin", "thread", "vo", "adopt"]);
export function patchMessage(s, chId, m, kind, oldId = m.id) {
  if (!PATCH_KINDS.has(kind)) return false;
  if (S.current !== s.id || s.current !== chId || renderTimer || boardHold()) return false;
  const c = s.channels.get(chId), box = boxFor(s, chId);
  if (!c || box.batch || isPostChan(s, chId) || issueBoardOn(s, chId) || issueMode(s, chId) || nsfwBlocked(s, c)) return false;
  if (m.deleted || m.local || m.th || m.botOff || (m.exp && m.exp <= nowSrv())) return false;
  if (blockedMsg(s, m)) return false;
  if ((kind === "edit" || kind === "adopt") && box.rows.some((x) => x.re === m.id)) return false; // their reply lines show its text
  const log = $("log");
  if (logStale(log)) return false;
  const el = log.querySelector(`:scope > .msg[data-id="${CSS.escape(oldId)}"]`);
  if (!el) return false;
  const cont = el.classList.contains("cont");
  let prev = null; // a continued row: the message above it (renderLog's log._last there)
  if (cont) {
    let p = el.previousElementSibling;
    while (p && !p.classList.contains("msg")) p = p.previousElementSibling;
    prev = p && p.dataset.id ? box.byId.get(p.dataset.id) : null;
    if (!prev) return false;
  }
  const tmp = document.createElement("div");
  tmp._last = prev; tmp._markerDone = true;
  appendMessage(s, box, m, tmp);
  const row = tmp.querySelector(":scope > .msg");
  if (!row || row.dataset.id !== m.id || row.classList.contains("cont") !== cont) return false;
  fxPopNew(s, m, row); // (effect themes) as appendMessage does in #log, before the next row's mb-nx
  if (el.classList.contains("mb-nx")) row.classList.add("mb-nx"); // (message style) the row under it continues it
  const put = !pinWaits(log) && logPlace(log); // (a pin waiting for this frame, pinLog, scrolls it there instead)
  const back = msgSpot(log);
  el.replaceWith(row);
  if (log._lastRow === el) log._lastRow = row;
  markDelivery(s, box, log);
  seenDraw(s, box, log, false); // a signed reaction can move a seen head
  back();
  if (put) put();
  pluginsView(); // (plugins: "messages") and readSoon, as renderLog does
  readSoon();
  return true;
}

// a vote, a tick, a pin or a new thread on message ref (kind as patchMessage): its row drawn again. A message that
// isn't loaded here (an older page) has no row: nothing in the log shows it
export function refDrawn(s, chId, box, ref, kind) {
  const m = box.byId.get(String(ref || ""));
  if (m && !patchMessage(s, chId, m, kind)) scheduleRender();
}

// A message in the open channel is gone (deleted, or it disappeared): its row goes, with the day line or "new" line
// drawn for it, and the message after it is drawn again as renderLog would draw it now that it follows the one before
// (grouping, its own day line, mb-nx on the row above). False when that isn't enough or isn't safe, and the caller
// redraws the whole log (scheduleRender): the cases patchMessage refuses, a message replies quote ("deleted message"),
// the "new" line drawn before it, or anything around it but rows (a timer note, a folded run, a row being sent).
const isLeadLine = (el) => !!el && (el.classList.contains("day") || el.classList.contains("new-line"));
const dropRowOk = (el, box) => !!el && el.classList.contains("msg") && !!el.dataset.id && !el.classList.contains("pending") && !el.classList.contains("failed") && box.byId.has(el.dataset.id);
export function dropMessage(s, chId, id) {
  if (S.current !== s.id || s.current !== chId || renderTimer || boardHold()) return false;
  const c = s.channels.get(chId), box = boxFor(s, chId);
  if (!c || box.batch || isPostChan(s, chId) || issueBoardOn(s, chId) || issueMode(s, chId) || nsfwBlocked(s, c)) return false;
  if (box.rows.some((x) => x.re === id && !x.deleted)) return false; // their reply lines show it
  const log = $("log");
  if (logStale(log)) return false;
  const el = log.querySelector(`:scope > .msg[data-id="${CSS.escape(id)}"]`);
  if (!el || el.classList.contains("pending") || el.classList.contains("failed")) return false;
  const lead = []; // what appendMessage drew for it before its row: a day line, the "new" line
  for (let p = el.previousElementSibling; isLeadLine(p); p = p.previousElementSibling) lead.unshift(p);
  if (lead.some((x) => x.classList.contains("new-line"))) return false;
  // the row above (renderLog's log._last when this message was drawn), or the top of the log
  const above = (lead[0] || el).previousElementSibling;
  let prevRow = null, prev = null;
  if (dropRowOk(above, box)) { prevRow = above; prev = box.byId.get(above.dataset.id); }
  else if (!above || !(above.classList.contains("intro") || above.classList.contains("older"))) return false;
  // the message after it: its day line / "new" line, then its row; or nothing (it was the last)
  const nextLead = [];
  let next = el.nextElementSibling;
  for (; isLeadLine(next); next = next.nextElementSibling) nextLead.push(next);
  if (next ? !dropRowOk(next, box) : nextLead.length) return false;
  let row = null, drawn = null;
  if (next) {
    const nl = log.querySelector(":scope > .new-line");
    const tmp = document.createElement("div");
    tmp._last = prev; tmp._markerDone = !!nl && !!(nl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const m = box.byId.get(next.dataset.id);
    appendMessage(s, box, m, tmp);
    drawn = [...tmp.children];
    row = drawn[drawn.length - 1];
    if (!row || row.dataset.id !== m.id || !drawn.slice(0, -1).every(isLeadLine)) return false;
    fxPopNew(s, m, row); // (effect themes) as in patchMessage
    if (next.classList.contains("mb-nx")) row.classList.add("mb-nx"); // (message style) the row under it continues it
  }
  const put = !pinWaits(log) && logPlace(log);
  const back = msgSpot(log);
  for (const x of [...lead, el, ...nextLead]) x.remove();
  if (prevRow) prevRow.classList.toggle("mb-nx", !!row && row.classList.contains("cont")); // (message style) the row under it continues it
  if (next) { next.replaceWith(...drawn); if (log._lastRow === next) log._lastRow = row; }
  else { log._last = prev; log._lastRow = prevRow; } // it was the last: the next message appended follows the one above
  markDelivery(s, box, log);
  seenDraw(s, box, log, false);
  back();
  if (put) put();
  pluginsView();
  readSoon();
  return true;
}

export function jumpTo(id, log = $("log")) {
  const el = log.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (!el) return toast("That message isn't loaded");
  pinDrop(log); // (a pin would end the smooth scroll before it starts)
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  rowLand(log, el);
}

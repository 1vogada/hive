import { clean, LONG_MAX } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { msgSpot } from "../kit/form.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { composerBlock, lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { chanIcon, chanIconEl } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/options.js";
import { chanAi } from "../server/ai-modes.js";
import { saidBy } from "../people/profiles.js";
import { boxFor, IMPORTANT_RE, loadChannel, loadOlder, SILENT_RE } from "../chat/incoming.js";
import { sendTyping, setLastTyping } from "../chat/live.js";
import { away, updateTitle } from "../chat/notifications.js";
import { addFiles, renderTray } from "../composer/attachments.js";
import { markSeen } from "../chat/read-markers.js";
import { insertAtCaret } from "../composer/mentions.js";
import { cur, unreadDrawn } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { appendMessage, logPlace } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { channelMenu } from "../menus/channel.js";
import { sendEvent } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { T, threadMsg } from "../threads/rules.js";
import { sendOptimistic } from "../chat/delivery.js";
import { readSoon } from "../chat/acks.js";
import { seenDraw, seenSoon } from "../chat/seen-heads.js";
import { quickSwitcher } from "../ui/quick-switcher.js";
import { cbOut, gtMark, sendCheck, sendKey } from "../settings/chatbox.js";
import { appendTtlNote, replyExp, replyGone, ttlNotes } from "./disappearing.js";
import { vofOut } from "./view-once-files.js";
import { growTa } from "../composer/box.js";
import { attachNo, boxOff } from "../chat/extras.js";
import { SLASH } from "../composer/slash.js";
import { sgClose, sgWire } from "../composer/suggest.js";
import { draftIn, draftKeep } from "../composer/drafts.js";
import { flashTo, olderTo } from "../chat/message-links.js";
import { dmTitle } from "../dm/names.js";
import { boxAgain } from "../chat/type-on.js";

// ---------- two chats side by side ----------
// A second pane next to the chat (#splitPane): one channel, DM or group that stays open while the main chat goes
// elsewhere. Its own log, reply / edit bar, files and message box; commands, polls, GIFs and the rest need the main chat
// ("Swap" puts it there). Opened from the button on top of the channel, or a right-click on a channel or DM. Its head has
// what is about this chat (the ⋯: its menu); Search, Pins and the others on top of the main chat are about that one.
// - Both can show the same chat for a moment (keep this one beside, then go somewhere else): the pane says so and has no
//   message box then, and replies go to the main one.
// - Opening the pane's chat in the main chat swaps the two (splitMain, called by openChannel).
// - What is on screen here counts as read, like the main chat (splitSees; the read acks: chat/acks.js).
// - Its log is drawn whole after a change, except for a new last message (appended) and my own message the server took
//   (adoptLocal). Hooks: splitRow (every row handled), splitDirty (whatever redraws the main log).
// Kept in this browser: "hive-split" {sv, ch}, "hive-split-w" (width in px). Needs SPLIT_ROOM px, so not on a phone.
export const SP = { sid: "", chId: "", main: null, compose: null, attach: [], n: 0, full: false, timer: 0, adopted: "", draftT: 0, draftWas: "" };
const SPLIT_ROOM = 600, SPLIT_MIN = 280;

const splitS = () => (SP.sid && S.servers.get(SP.sid)) || null;
const splitIs = (s, chId) => !!s && !!SP.sid && SP.sid === s.id && SP.chId === chId;
// the main chat shows the same one
const splitSame = () => { const s = cur(); return !!s && splitIs(s, s.current); };
const splitShown = () => !!SP.sid && !$("splitPane").hidden;
// is a new message in this chat on screen here?
export const splitSees = (s, chId) => splitIs(s, chId) && splitShown() && !nsfwBlocked(s, s.channels.get(chId));
// what the pane shows right now, for the read acks and the lines under messages: {s, chId, box, log} or null
export function splitView() { const s = splitS(); return s && splitShown() ? { s, chId: SP.chId, box: boxFor(s, SP.chId), log: $("splitLog") } : null; }
// message m belongs to the pane (its reply, edit and mention go to the pane's box)
export const inSplit = (s, m) => !!m && !m.th && !!m.vch && splitIs(s, m.vch) && splitShown() && !splitSame();
export const logFor = (s, m) => $(m.th ? "threadLog" : inSplit(s, m) ? "splitLog" : "log");
// a row in one of the three logs: {s, m} (m null: not a message that is loaded)
export function rowMsg(row) {
  if (row.closest("#threadLog")) return { s: T.s || cur(), m: threadMsg(row.dataset.id) || null };
  const sp = row.closest("#splitLog"), s = sp ? splitS() : cur(), chId = sp ? SP.chId : s && s.current;
  return { s, m: s && chId ? boxFor(s, chId).byId.get(row.dataset.id) || null : null };
}

// ---- open, close, swap
export function openSplit(s, chId) {
  if (!canSee(s, chId)) return toast("You don't have access to that channel");
  if (isPostChan(s, chId)) return toast("Post channels only open in the main chat");
  if (!splitRoom()) return toast(phoneLayout() ? "This needs a wider screen" : "Not enough room beside this chat. Make the window wider, or hide the member list or the channels");
  splitStash();
  splitSet(s.id, chId);
  splitLoad();
}
function splitSet(sid, chId) {
  SP.sid = sid; SP.chId = chId; SP.n = -1;
  clearSplitAttach();
  store.set("hive-split", JSON.stringify({ sv: sid, ch: chId }));
  splitDraft();
}
async function splitLoad() {
  const s = splitS(), chId = SP.chId;
  splitFit();
  if (!s || $("splitPane").hidden) return;
  renderSplit();
  splitSeen();
  if (nsfwBlocked(s, s.channels.get(chId)) || boxFor(s, chId).loaded) return;
  await loadChannel(s, chId);
  if (splitIs(s, chId)) { renderSplit(); splitSeen(); }
}
function closeSplit(keep = false) {
  if (!SP.sid) return;
  splitStash();
  SP.sid = ""; SP.chId = "";
  splitCompose(null); clearSplitAttach();
  $("splitText").value = "";
  if (!keep) store.del("hive-split");
  splitFit();
}
export function splitSwap() {
  const s = splitS();
  if (s) openServer(s.id, SP.chId); // → openChannel → splitMain
}
// openChannel's hook, before the main box gets its draft back: the main chat is now chId of s
export function splitMain(s, chId) {
  const was = SP.main;
  SP.main = { sid: s.id, chId };
  if (!splitIs(s, chId) || !was || (was.sid === s.id && was.chId === chId)) return;
  const ws = S.servers.get(was.sid);
  if (!ws || !ws.channels.has(was.chId) || !canSee(ws, was.chId) || isPostChan(ws, was.chId)) return; // nothing to put here: both show it
  splitStash();
  splitSet(was.sid, was.chId);
  setTimeout(splitLoad, 0);
}
// boot, once the servers and DMs are there
export function splitBoot() {
  const o = store.json("hive-split", null), s = o && S.servers.get(o.sv);
  if (!s || !s.channels.has(o.ch) || !canSee(s, o.ch) || isPostChan(s, o.ch)) return;
  splitSet(s.id, o.ch);
  splitLoad();
}
// is there room for two? The width of the main chat's place in the page, whatever is in it now
function splitWidth() { return $("main").getBoundingClientRect().width + ($("splitPane").hidden ? 0 : $("splitPane").getBoundingClientRect().width); }
const splitRoom = () => !phoneLayout() && splitWidth() >= SPLIT_ROOM;
// shows or hides the pane (a window that got too narrow hides it, wide enough again brings it back)
function splitFit() {
  const on = !!splitS() && splitRoom(), was = !$("splitPane").hidden;
  if (on === was) return;
  $("splitPane").hidden = !on;
  $("app").classList.toggle("split-open", on);
  if (on && SP.sid) { SP.n = -1; renderSplit(); }
}
function splitGrip(px, save) {
  const w = splitWidth();
  px = Math.round(Math.max(SPLIT_MIN, Math.min(w - 320, px)));
  $("app").style.setProperty("--split-w", px + "px");
  if (save) store.set("hive-split-w", String(px));
}

// ---- the button on top of the channel, and the menu entry of a channel or DM
export function splitMenu() {
  const s = cur(), here = s && s.current && !isPostChan(s, s.current), nm = here ? splitName(s, s.current) : "", open = !!SP.sid, other = splitS();
  openMenu($("splitBtn"), [
    here && !splitSame() && { label: `Keep ${nm} open beside`, icon: "pin", hint: "Then open another chat, this one stays", run: () => { openSplit(s, s.current); if (splitShown()) toast("Now open another chat, this one stays beside it"); } },
    { label: "Open another chat beside", icon: "split", hint: "Pick any channel or conversation", run: splitPick },
    open && "-",
    other && !splitSame() && { label: "Swap the two", icon: "swap", run: splitSwap },
    open && { label: "Close the chat beside", icon: "x", run: () => closeSplit() },
  ], { kind: "split", label: "Two chats side by side", align: "end", head: { title: "Two chats side by side", sub: other ? "Beside: " + splitName(other, SP.chId) : "Read and write in both", icon: "split" } });
}
function splitPick() {
  quickSwitcher({ title: "Open a chat beside this one", only: (it) => (it.kind === "channel" || it.kind === "dm") && !!it.at, go: (it) => openSplit(it.at.s, it.at.ch) });
}
menuAdd(["channel", "dm"], "main", { id: "split", name: "Open beside this chat", short: "Beside", icon: "split", at: 22, make: ({ s, chId, ch }) => { const id = chId || ch; return !phoneLayout() && !!id && !isPostChan(s, id) && !splitIs(s, id) && { run: () => openSplit(s, id) }; } });
const splitName = (s, chId) => { const c = s.channels.get(chId); return s.dm ? dmTitle(s) : chanIcon(s, c) + (c ? c.name : ""); };

// ---- drawing
// renderHead's hook too: the pane's title, banners and whether I can write there
export function splitHead() {
  if (!SP.sid) return;
  const s = splitS(), c = s && s.channels.get(SP.chId);
  if (!s || !c || !canSee(s, SP.chId)) return closeSplit(); // left, deleted, or no access any more
  const was = $("splitForm").hidden, same = splitSame(), block = composerBlock(s, c), gate = nsfwBlocked(s, c), ta = $("splitText");
  $("splitIcon").replaceChildren(s.dm ? icon(s.dm.kind === "dm" ? "user" : "users") : chanIconEl(s, c));
  $("splitName").textContent = s.dm ? dmTitle(s) : c.name;
  $("splitSrv").textContent = s.dm ? "Direct message" : s.name;
  emojify($("splitName"));
  $("splitPlain").hidden = !c.plain;
  $("splitAi").hidden = !(!s.dm && chanAi(s, c.id) === "members");
  $("splitMore").title = s.dm ? "Conversation options" : "Channel options";
  $("splitMore").setAttribute("aria-label", $("splitMore").title);
  $("splitSame").hidden = !same;
  $("splitForm").hidden = same || gate;
  $("splitSwap").hidden = same;
  if (was && !same && !gate) splitDraft(); // the main box had this chat until now: its unsent text
  if (same || gate) { splitCompose(null); $("splitTray").hidden = true; } else $("splitTray").hidden = !SP.attach.length;
  if (ta.disabled !== !!block) ta.disabled = !!block;
  ta.placeholder = block || `Message ${splitName(s, SP.chId)}${c.plain ? " (not encrypted)" : ""}`;
  splitTyping();
}
export function splitTyping() {
  const v = splitView();
  if (!v) return;
  const n = [...v.s.typing.values()].filter((t) => t.c === v.chId).map((t) => t.n);
  $("splitTyping").textContent = !n.length ? "" : n.length === 1 ? `${n[0]} is typing…` : n.length === 2 ? `${n[0]} and ${n[1]} are typing…` : "Several people are typing…";
}
function renderSplit(keep = false) {
  splitHead();
  const v = splitView();
  if (!v) return;
  const { s, chId, box, log } = v, c = s.channels.get(chId), rows = box.rows;
  SP.full = false;
  const put = keep && logPlace(log), back = msgSpot(log); // (as renderLog)
  log.textContent = "";
  log._last = null; log._markerDone = true;
  SP.n = rows.length;
  if (nsfwBlocked(s, c)) {
    log.append(mkEl("div", { class: "intro" }, mkEl("p", { text: "This channel is age-restricted. Open it in the main chat first." }), mkEl("button", { type: "button", text: "Open it there", onclick: splitSwap })));
    return;
  }
  if (box.more) {
    const b = mkEl("button", { type: "button", class: "older", text: "Load older messages" });
    b.onclick = async () => {
      b.disabled = true; b.textContent = "Loading…";
      await loadOlder(s, chId);
      if (!splitIs(s, chId)) return;
      const below = log.scrollHeight - log.scrollTop;
      renderSplit(true);
      log.scrollTop = log.scrollHeight - below;
    };
    log.append(b);
  } else log.append(mkEl("div", { class: "intro" }, mkEl("h2", { text: splitName(s, chId) }), mkEl("p", { text: box.loaded ? "This is the start." : "Loading…" })));
  const notes = ttlNotes(s, chId, box);
  let ni = 0;
  for (const m of rows) {
    while (ni < notes.length && Date.parse(notes[ni].at) <= Date.parse(m.at)) appendTtlNote(s, log, notes[ni++]);
    appendMessage(s, box, m, log);
  }
  while (ni < notes.length) appendTtlNote(s, log, notes[ni++]);
  seenDraw(s, box, log, false);
  readSoon();
  back();
  if (put) put(); else log.scrollTop = log.scrollHeight;
}
// the message that a reply here answers, when it is further back: it is loaded here, the main chat stays where it is
export async function splitJump(id) {
  const s = splitS(), chId = SP.chId, box = boxFor(s, chId);
  if (!(await olderTo(box, "firstId", id, () => loadOlder(s, chId), () => splitIs(s, chId) && splitShown()))) return;
  const m = box.byId.get(id);
  if (!m || m.deleted) return toast(m ? "That message was deleted" : "Couldn't find that message");
  renderSplit(true);
  flashTo(id, $("splitLog"));
}
// draws what changed on the next frame: only the new last message when that is all, else the log
function splitSoon(full = false) {
  if (full) SP.full = true;
  if (SP.timer || !splitShown()) return;
  SP.timer = setTimeout(() => {
    SP.timer = 0;
    const v = splitView();
    if (!v || v.box.batch) return;
    const { s, box, log } = v, rows = box.rows, m = rows[rows.length - 1];
    if (SP.full || rows.length !== SP.n + 1 || !m || !splitSees(s, v.chId) || log.querySelector(`:scope > .msg[data-id="${CSS.escape(m.id)}"]`)) return renderSplit(true);
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 150;
    SP.n = rows.length;
    appendMessage(s, box, m, log);
    if (near || m.s === s.me) log.scrollTop = log.scrollHeight;
    seenSoon();
    readSoon();
  }, 16);
}
// handleRow's hook: a row of server s was handled
export function splitRow(s, row) {
  if (!SP.sid || SP.sid !== s.id || s.rooms.get(row.room) !== SP.chId || boxFor(s, SP.chId).batch) return;
  if (SP.adopted === String(row.id)) { SP.adopted = ""; return; } // my own message: its element is already right
  splitSoon(boxFor(s, SP.chId).rows.length !== SP.n + 1);
}
// adoptLocal's hook: true when the pane's row of my message became the real one in place
export function splitAdopted(m, redraw) { if (redraw) return splitSoon(true); SP.adopted = m.id; }
// a "sending" copy came, changed or went (drawLocal), a scheduled message landed, messages disappeared
export function splitChat(s, chId, fresh = false) { if (splitIs(s, chId)) splitSoon(!fresh); }
// something that shows in any chat changed (names, pictures, settings): not while something plays in here
export function splitDirty() {
  if (splitShown() && ![...$("splitLog").querySelectorAll("video, audio")].some((x) => !x.paused)) splitSoon(true);
}
// what's in the pane is read now (it opened, or I came back to the window)
export function splitSeen() {
  const v = splitView();
  if (!v || away() || !splitSees(v.s, v.chId)) return;
  if (v.s.unread.has(v.chId)) { v.s.unread.delete(v.chId); unreadDrawn(v.s, v.chId); updateTitle(); }
  markSeen(v.s, v.chId);
}

// ---- its message box
export function splitCompose(state) {
  SP.compose = state;
  $("splitBar").hidden = !state;
  if (!state) return;
  $("splitBarText").replaceChildren(...(state.mode === "reply" ? ["Replying to ", mkEl("b", { text: state.n })] : [mkEl("b", { text: "Editing message" }), " · Esc to cancel"]));
}
export function splitReply(m) { splitCompose({ mode: "reply", id: m.id, n: saidBy(splitS(), m), x: m.exp || 0 }); $("splitText").focus(); }
export function splitEdit(m) {
  const ta = $("splitText");
  splitCompose({ mode: "edit", id: m.id, n: m.n, prev: ta.value });
  ta.value = m.t; growTa(ta); ta.focus();
}
export function cancelSplitCompose() {
  if (!SP.compose) return false;
  const ta = $("splitText");
  if (SP.compose.mode === "edit") { ta.value = SP.compose.prev || ""; growTa(ta); }
  splitCompose(null);
  return true;
}
export function clearSplitAttach() {
  for (const a of SP.attach) if (a.url) URL.revokeObjectURL(a.url);
  SP.attach = [];
  renderTray($("splitTray"), SP.attach);
}
// the unsent text and reply, under the same key as the main box has for that chat (composer/drafts.js)
const splitDraftKey = () => "hive-draft-" + SP.sid + "-" + SP.chId;
function splitStash() {
  clearTimeout(SP.draftT);
  if (!SP.sid || splitSame() && $("splitForm").hidden) return; // the main box has it
  SP.draftWas = draftKeep(splitDraftKey(), { st: SP.compose, ta: $("splitText") }, SP.draftWas);
}
function splitDraft() {
  const d = store.json(splitDraftKey(), null), ta = $("splitText");
  ta.value = d && typeof d.t === "string" ? d.t.slice(0, LONG_MAX) : "";
  const re = d && d.re && typeof d.re.id === "string" && /^\d{1,18}$/.test(d.re.id) ? { mode: "reply", id: d.re.id, n: clean(d.re.n, 30) || "someone", x: Number(d.re.x) || 0 } : null;
  splitCompose(re && !replyGone(splitS(), re) ? re : null);
  SP.draftWas = draftIn({ st: SP.compose, ta });
  sgClose("split");
  growTa(ta);
}
async function submitSplit(text) {
  const s = splitS(), chId = SP.chId, c = SP.compose, box = boxFor(s, chId);
  const why = composerBlock(s, s.channels.get(chId));
  if (why) throw quietError(why);
  if (c && c.mode === "edit") {
    const m = box.byId.get(c.id);
    if (m && m.deleted) throw quietError("That message was deleted"); // (what was written stays in the box)
    if (m && text !== m.t) {
      const ev = gtMark({ k: "edit", ref: c.id, t: text });
      await sendCheck(s, "split", { payload: ev, box, chId, edit: m });
      await sendEvent(s, chId, ev);
    }
    if (SP.compose === c) splitCompose(null);
    return;
  }
  const payload = { k: "msg", t: text };
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !SP.attach.length) return;
  const noFiles = SP.attach.length && attachNo(s, chId), wait = slowLeft(s, chId);
  if (noFiles) throw quietError(noFiles);
  if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  if (c && c.mode === "reply") { payload.re = c.id; replyExp(box, payload); }
  gtMark(payload);
  vofOut(s, chId, SP.attach, payload);
  await sendCheck(s, "split", { payload, files: SP.attach, box, chId });
  lastSent.set(chId, Date.now());
  const files = SP.attach.splice(0);
  for (const a of files) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  renderTray($("splitTray"), SP.attach);
  splitCompose(null);
  sendOptimistic(s, { chId, split: true }, payload, files);
  markSeen(s, chId);
}
export function wireSplit() {
  const pane = $("splitPane"), ta = $("splitText"), form = $("splitForm"), grip = $("splitGrip");
  $("splitX").onclick = () => closeSplit();
  $("splitSwap").onclick = splitSwap;
  $("splitMore").onclick = () => { const v = splitView(); if (v) channelMenu(v.s, v.chId, $("splitMore"), { align: "end" }); };
  $("splitBarCancel").onclick = () => { cancelSplitCompose(); ta.focus(); };
  $("splitAttach").onclick = () => boxOff(ta) || $("splitFile").click();
  $("splitFile").onchange = () => { addFiles([...$("splitFile").files], "split"); $("splitFile").value = ""; };
  $("splitEmoji").onclick = () => boxOff(ta) || openEmojiPicker($("splitEmoji"), { keep: true, ta, s: splitS(), side: "top", align: "end", pick: (e) => insertAtCaret(e, ta) });
  sgWire("split", { ta, form, edit: () => !!SP.compose && SP.compose.mode === "edit", at: () => { const s = splitS(); return { s, chId: SP.chId, rows: s && SP.chId ? boxFor(s, SP.chId).rows : [] }; } });
  ta.addEventListener("input", () => {
    growTa(ta);
    if (ta.value.trim() && !/^\//.test(ta.value)) { const v = splitView(); if (v) sendTyping(v.s, v.chId); }
    clearTimeout(SP.draftT); SP.draftT = setTimeout(splitStash, 300);
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && sendKey(e)) { e.preventDefault(); form.requestSubmit(); }
    else if (e.key === "Escape") { if (cancelSplitCompose()) e.preventDefault(); else if (SP.attach.length) { e.preventDefault(); clearSplitAttach(); } }
    else if (e.key === "ArrowUp" && !ta.value) {
      const v = splitView(), m = v && v.box.rows.findLast((r) => r.s === v.s.me && !r.deleted && !r.local && !r.dice && !r.wb && r.t);
      if (m) { e.preventDefault(); splitEdit(m); }
    }
  });
  let sending = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const s = splitS();
    if (sending || !s) return;
    const text = cbOut(ta.value, s).trim(), editing = SP.compose && SP.compose.mode === "edit";
    if (!text && (editing || !SP.attach.length)) return;
    const word = !editing && /^\/([a-z]+)(\s|$)/i.exec(text);
    if (word && !/^(silent|important)$/i.test(word[1]) && SLASH.some((x) => x.c === word[1].toLowerCase())) return toast("Commands work in the main chat", { action: "Swap", run: splitSwap, ms: 7000 });
    const lim = myMaxLen(s, SP.chId);
    if (text.length > lim) return toast(tooLongText(s, lim));
    if (!(await ensureName())) return;
    sending = true;
    const chId = SP.chId;
    try { await submitSplit(text); if (splitS() !== s || SP.chId !== chId) return; /* (another chat by now) */ if (!editing) ta.value = ""; else if (!SP.compose) ta.value = ""; growTa(ta); setLastTyping(0); splitStash(); }
    catch (err) { if (err.keep) return; if (!err.quiet) console.error(err); toast(err.quiet || /upload|set up|slowmode|permission|disappear|too long/i.test(err.message || "") ? err.message : "Couldn't send, check your connection"); }
    finally { sending = false; boxAgain(ta); }
  };
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  pane.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  pane.addEventListener("drop", (e) => { if (!hasFiles(e)) return; e.preventDefault(); if (!form.hidden && !ta.disabled) addFiles([...e.dataTransfer.files], "split"); });
  $("splitLog").addEventListener("scroll", () => readSoon(), { passive: true });
  // width: drag, arrow keys, double-click for half and half
  const w = Number(store.get("hive-split-w"));
  if (w > 0) $("app").style.setProperty("--split-w", Math.round(w) + "px");
  const half = () => { store.del("hive-split-w"); $("app").style.removeProperty("--split-w"); };
  grip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
    grip.classList.add("active"); document.body.classList.add("resizing");
    const move = (ev) => splitGrip(w0 + x0 - ev.clientX, false);
    const up = () => {
      for (const n of ["pointerup", "pointercancel"]) grip.removeEventListener(n, up);
      grip.removeEventListener("pointermove", move);
      grip.classList.remove("active"); document.body.classList.remove("resizing");
      splitGrip(pane.getBoundingClientRect().width, true);
    };
    grip.addEventListener("pointermove", move);
    for (const n of ["pointerup", "pointercancel"]) grip.addEventListener(n, up);
  });
  grip.addEventListener("dblclick", half);
  grip.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0;
    if (step) { e.preventDefault(); splitGrip(pane.getBoundingClientRect().width + step, true); }
    else if (e.key === "Enter" || e.key === "Home") { e.preventDefault(); half(); }
  });
  if (window.ResizeObserver) new ResizeObserver(() => { if (SP.sid) splitFit(); }).observe($("main"));
  addEventListener("resize", () => { if (SP.sid) splitFit(); });
}

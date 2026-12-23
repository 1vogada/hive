import { $, DEMO } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmPoints, fmTick } from "../kit/form.js";
import { fmtIn } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { chanIconEl } from "../channels/settings.js";
import { panicCheck } from "../server/panic.js";
import { fmtSize } from "../chat/files.js";
import { clearAttach } from "../composer/attachments.js";
import { insertAtCaret } from "../composer/mentions.js";
import { cur } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { appendMessage, jumpTo } from "../render/message.js";
import { renderMembers } from "../render/members.js";
import { inCode, replaceShortcodes } from "../ui/shortcodes.js";
import { cancelCompose, setCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { renderThread } from "../threads/panel.js";
import { cancelThreadCompose, clearThreadAttach, setThreadCompose } from "../threads/composer.js";
import { cbLayNorm, normChat, normPrefs, prefs, savePrefs } from "./prefs.js";
import { applySynced } from "./sync.js";
import { openUserSettings, usRefresh } from "./page.js";
import {
  CB_FIT, CB_LAY_DEF, CB_SLOTS, cbDrawerShow, cbFit, cbFitSoon, cbLay, cbLayMove, wireComposerDrawer,
} from "../composer/drawer.js";
import { CB_ED } from "./chatbox-layout.js";
import { DIS, outExp } from "../features/disappearing.js";
import { laterBase, laterNote } from "../features/send-later.js";
import { growTa } from "../composer/box.js";
import { CMP, refreshComposer, updatePreview } from "../chat/extras.js";
import { sgClose } from "../composer/suggest.js";
import { stashDraft } from "../composer/drafts.js";
import { isFar } from "../chat/forwarding.js";
import { dmTitle } from "../dm/names.js";
import { cemoOut } from "../server/emoji.js";
import { cancelSplitCompose, clearSplitAttach, inSplit, SP, splitCompose } from "../features/split.js";

// ---------- chat box settings ----------
// Settings → Chat box (usChatbox): how the message box behaves and how messages look for me, all in
// prefs.chat (synced with the account, see CHAT_DEF / normChat). Hooks elsewhere, marked "(chat box settings)":
//   fillText / fillLines   o.gt (greentext), o.md (markdown off), from msgFmt in appendMessage
//   submitComposer / submitThread / sendGif / sendThreadGif   gtMark + sendCheck before anything goes out
//   the composers' keydown (sendKey), submit (cbOut), grow (prefs.chat.maxH), updatePreview, mentionView,
//   emojiView, shortcodeTyped, slashView, stashDraft, sendTyping, renderMsgExtras (embeds), jumbo emoji
//   serverMenuAt / dmMenu (pvMenuItem), messageMenu (Quote as >>id), applySynced (applyChat), resetWipe (pv)
//
// Greentext: the SENDER's choice travels with the message. With prefs.chat.gt on, a message (or an edit) whose
// text has a line starting with ">" goes out with gt: true. A viewer then sees it as greentext (4chan style: any
// line starting with ">", the ">" stays, ">>12345" links to message 12345) unless their gtView says "quote" or
// "green" for everything. Old apps don't know gt and show quotes, as before.
//
// Preview before sending: per server (and per DM / group: they're servers too), prefs.chat.pv[serverId]. Every
// message from the composers (also edits, GIFs, slash commands that post text) opens sendCheck's dialog first:
// Send (Enter) / Edit (Esc: back to the box, text kept) / Discard (empties the box). prefs.chat.long asks the
// same for long messages in every server. Polls have their own dialog already and reactions never ask.

const cbErr = () => Object.assign(new Error("not sent"), { quiet: true, keep: true }); // the composers keep the text
export const gtOf = (m) => prefs.chat.gtView === "green" || (prefs.chat.gtView === "sender" && !!m.gt);
// fillText's options for message m (box: for ">>id" links and "(You)"). The #names in a text from another server aren't this one's channels
export function msgFmt(s, box, m) { return { gt: gtOf(m), md: prefs.chat.md, box, me: s.me, s: isFar(m) ? null : s }; }
// payload / edit event: gt when I write greentext and it has a ">" line
export function gtMark(p) { if (prefs.chat.gt && /^>/m.test(p.t || "")) p.gt = true; return p; }
export const GT_LINK = /^>>(\d{1,18})(?!\d)/;
export function gtLink(id, o) {
  const r = o.box && o.box.byId.get(id);
  const a = mkEl("a", { class: "gt-link", href: "#", text: ">>" + id + (r && o.me && r.s === o.me ? " (You)" : ""),
    title: r ? `Jump to ${r.n}'s message` : "A message that isn't loaded here" });
  a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); jumpTo(id, a.closest(".log") || $("log")); };
  return a;
}
// message menu: ">>id" into the right composer, like clicking a post number on 4chan
export function gtQuote(m) {
  const ta = $(m.th ? "tText" : inSplit(S.servers.get(SP.sid), m) ? "splitText" : "text");
  if (!ta || ta.disabled || ta.closest("form").hidden) return;
  const pre = ta.value && !ta.value.endsWith("\n") ? "\n" : "";
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  insertAtCaret(pre + ">>" + m.id + "\n", ta);
}
// Enter (or Ctrl/Cmd+Enter) sends; Shift+Enter is always a new line
export const sendKey = (e) => (prefs.chat.enter === "ctrl" ? (e.ctrlKey || e.metaKey) && !e.shiftKey : !e.shiftKey);

// what the composer's text turns into on send: :codes: and text emoticons
const EMOTICONS = {
  ":)": "🙂", ":-)": "🙂", ":(": "🙁", ":-(": "🙁", ":D": "😄", ":-D": "😄", ";)": "😉", ";-)": "😉", ":P": "😛", ":p": "😛", ":-P": "😛",
  ":O": "😮", ":o": "😮", ":'(": "😢", "<3": "❤️", "</3": "💔", ":|": "😐", "XD": "😆", ":*": "😘",
};
// only as a word of its own (so "1:30", "http://" and ">:(" at the start of a greentext line stay), never in code
const EMOTICON_RE = new RegExp("(^|\\s)(" + Object.keys(EMOTICONS).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?=$|\\s|[.,!?])", "g");
function emoticonize(text) { return text.replace(EMOTICON_RE, (all, pre, e, off) => (inCode(text, off + pre.length) ? all : pre + EMOTICONS[e])); }
// (s: the server it goes to, else the open one)
export function cbOut(v, s) {
  if (prefs.chat.emojiType) v = cemoOut(v, s); // :name: of the server's own emoji → <:name:id> (custom server emoji)
  let t = prefs.chat.emojiType ? replaceShortcodes(v) : v;
  if (prefs.chat.emoticons) t = emoticonize(t);
  return t;
}

// ---- preview before sending, per server
export const pvOn = (s) => !!(s && prefs.chat.pv[s.id]);
// (page: from its own switch in Settings, which shows it already)
export function setPv(s, on, page = false) {
  if (!s) return;
  if (on) prefs.chat.pv[s.id] = 1; else delete prefs.chat.pv[s.id];
  savePrefs();
  cbChips();
  if (page) return;
  usRefresh();
  toast(`${s.dm ? dmTitle(s) : s.name}: ${on ? "you'll see each message and confirm it before it's sent" : "messages are sent right away"}`);
}
// in the menu of a server and a direct message, and a click on the "Preview on" chip
menuAdd(["server", "dm"], "edit", { id: "preview", name: "Preview before sending", short: "Preview", icon: "eye", at: 50, make: ({ s }) => ({ hint: "You see each message before it goes out", on: pvOn(s), set: (on) => setPv(s, on) }) });
function pvMenu(s, at) {
  openMenu(at, () => [
    { label: "Preview before sending", icon: "eye", on: pvOn(s), set: (on) => setPv(s, on) },
    "-", { label: "Chat box settings", icon: "gear", run: () => openUserSettings("chatbox", "Preview before sending") },
  ], { kind: "preview", side: "top", head: { title: s.dm ? dmTitle(s) : s.name, sub: "You see each message and confirm it", icon: "eye" } });
}
// the "Preview on" chips in both composers
export function cbChips() {
  for (const [k, id] of [["main", "pvChip"], ["thread", "tPvChip"]]) {
    const chip = $(id);
    if (!chip) continue;
    const s = k === "thread" ? T.s : cur();
    const on = pvOn(s);
    chip.hidden = !on;
    if (on) chip.title = `Preview before sending is on in ${s.dm ? dmTitle(s) : s.name}: you see each message and confirm it. Click to change.`;
  }
}

// Asks first when the server has preview on, or the message is longer than prefs.chat.long. Resolves to go on;
// throws cbErr() when it isn't sent (Edit: the text stays; Discard: the box was emptied).
// o: {payload, files: composer attachments, box, chId, t: thread, edit: the message being edited, gif}
export async function sendCheck(s, k, o) {
  panicCheck(s, o.chId, o.payload);
  const len = (o.payload.t || "").length;
  const long = !o.gif && prefs.chat.long > 0 && len > prefs.chat.long;
  if (!pvOn(s) && !long) return;
  const at = { ch: s.current, th: T.id, sp: SP.chId };
  const r = await sendCheckDialog(s, k, o, long);
  const moved = k === "thread" ? T.id !== at.th : k === "split" ? SP.chId !== at.sp : cur() !== s || s.current !== at.ch; // somewhere else meanwhile: don't send there
  if (r === "send" && !moved) return;
  if (r === "discard" && !moved) cbDiscard(k, !!o.edit, !!o.gif);
  throw cbErr();
}
// Discard: the box, its attachments, the reply and the draft; an edit goes back to the message as it was;
// a GIF only isn't sent (the box keeps what's in it)
function cbDiscard(k, editing, gif) {
  if (gif) return toast("GIF not sent");
  if (k === "split") { // the chat beside
    if (editing) { cancelSplitCompose(); return toast("Edit cancelled. The message stays as it was."); }
    $("splitText").value = ""; clearSplitAttach(); splitCompose(null);
    return toast("Not sent. The message box is empty again.");
  }
  if (editing) { if (k === "thread") cancelThreadCompose(); else cancelCompose(); refreshComposer(k); return toast("Edit cancelled. The message stays as it was."); }
  const ta = $(CMP[k].ta);
  ta.value = "";
  if (k === "thread") { clearThreadAttach(); setThreadCompose(null); }
  else { clearAttach(); setCompose(null); }
  DIS.next[k] = 0;
  refreshComposer(k);
  stashDraft(k);
  toast("Not sent. The message box is empty again.");
}
// the message as it will look for the others (their default view: markdown on, greentext as sent)
function sendCheckView(s, k, o) {
  const p = o.payload, e = o.edit, t = o.t || null;
  let exp = e ? e.exp || 0 : 0;
  if (!e) {
    const pp = { ...p };
    if (pp.exp == null && DIS.next[k]) pp.exp = laterBase(pp) + DIS.next[k] * 1000;
    try { outExp(s, o.chId, t, pp); exp = pp.exp || 0; } catch { exp = 0; }
  }
  const m = {
    id: "pv-" + rand(6), at: new Date(p.at && !e ? p.at - CLOCK.off : Date.now()).toISOString(), s: s.me, n: S.name || "someone", v: true, t: p.t || "", files: [],
    re: e ? e.re : p.re || null, rex: 0, edited: !!e, deleted: false, reacts: e ? e.reacts : null, es: PACK_KEYS.has(S.emoji) ? S.emoji : "native",
    sl: e ? e.sl : p.sl === true, im: e ? e.im : p.im === true, gt: p.gt === true, exp, th: t ? t.id : undefined, fw: e ? e.fw : null,
  };
  const log = mkEl("div", { class: "log pv-log", role: "group", tabindex: "0", "aria-label": "Your message, as everyone will see it", "data-exp": exp || null });
  const md = prefs.chat.md, gv = prefs.chat.gtView;
  prefs.chat.md = true; prefs.chat.gtView = "sender"; // how the others see it by default, not my own view
  try { appendMessage(s, o.box, m, log); } finally { prefs.chat.md = md; prefs.chat.gtView = gv; }
  for (const x of log.querySelectorAll(".day, .actions, .new-line")) x.remove();
  const files = e ? e.files || [] : o.files || [];
  if (files.length) {
    const body = log.querySelector(".msg > .body") || log;
    const box = mkEl("div", { class: "pv-files" });
    for (const f of files) box.append(mkEl("div", { class: "pv-file", title: `${f.name} · ${fmtSize(f.size || 0)}` },
      f.url ? mkEl("img", { src: f.url, alt: "" }) : mkEl("span", { class: "pv-file-ico", ico: "file" }),
      mkEl("span", { class: "pv-file-name", text: f.name }), mkEl("span", { class: "pv-file-size", text: fmtSize(f.size || 0) })));
    body.append(box);
  }
  return log;
}
// → "send" | "edit" (Esc) | "discard"
async function sendCheckDialog(s, k, o, long) {
  const p = o.payload, e = o.edit, t = o.t || null, c = s.channels.get(o.chId), files = (!e && o.files) || [], name = s.dm ? dmTitle(s) : s.name;
  const where = mkEl("span", {}, e ? "In " : "To ", t && `${t.name} in `, ...(s.dm ? [name] : [...(c ? [chanIconEl(s, c), c.name] : ["this channel"]), " · " + name]));
  const view = sendCheckView(s, k, o), exp = e ? 0 : Number(view.dataset.exp) || 0;
  const notes = [
    e && (s.eh ? { icon: "history", text: "Edit history is on here: everyone can still see what it said before." } : { icon: "edit", text: "Everyone sees it marked (edited)." }),
    p.at && !e && { icon: "alarm", text: laterNote(p.at) }, // (send later)
    p.sl && { icon: "bell-off", text: "Silent: nobody gets a notification." },
    p.im && { icon: "alert", tone: "warn", text: "Important: notifies everyone, even people who muted this." },
    s.vo && !e ? { icon: "eye", text: "View-once mode: it disappears once everyone has seen it." } : exp && { icon: "timer", text: `Disappears for everyone ${fmtIn(exp - laterBase(p))} after it's sent.` },
    p.gt && { icon: "quote", text: "Your > lines show as greentext, as set in Settings → Messages." },
    files.length > 0 && { icon: "attach", text: `${files.length} ${files.length > 1 ? "attachments" : "attachment"}, ${fmtSize(files.reduce((n, f) => n + (f.size || 0), 0))}.` },
    long && { icon: "text", text: `A long message: ${(p.t || "").length.toLocaleString()} characters.` },
  ].filter(Boolean);
  const r = await dialogBox({
    id: "dlgSendCheck", size: "md", cls: "pv-dlg", icon: e ? "edit" : p.at ? "alarm" : "send", title: e ? "Save this edit?" : p.at ? "Schedule this message?" : "Send this message?", sub: where, focus: "ok",
    body: [view, notes.length > 0 && fmPoints(notes),
      pvOn(s) && fmTick({ title: `Stop asking in ${name}`, desc: "Your messages go out right away. To switch it on again: Settings → Chat box.", set: (on) => setPv(s, !on, true) })],
    acts: [
      { label: e ? "Cancel edit" : "Discard", tip: e ? "The message stays as it was" : "Don't send it, and empty the message box", left: true, danger: !e, cls: "ghost", run: () => "discard" },
      { label: "Edit", tip: "Back to the message box, with your text (Esc)", id: "dlgSendCheckCancel", run: () => "edit" },
      { label: e ? "Save edit" : p.at ? "Schedule" : "Send", tip: "Enter", primary: true, run: () => "send" }],
  }).done;
  return r || "edit";
}

// ---- applying: every change takes effect at once (no reload)
export function setChat(key, v, redraw = false) {
  prefs.chat[key] = v;
  savePrefs();
  applyChat(redraw);
}
export function applyChat(redraw = true) {
  const c = prefs.chat, app = $("app");
  if (!app) return;
  for (const [key, cls] of [["bAttach", "attach"], ["bGif", "gif"], ["bEmoji", "emoji"], ["bPoll", "poll"], ["bCheck", "check"], ["bFmt", "fmt"], ["bSend", "send"]]) app.classList.toggle("cb-no-" + cls, !c[key]);
  app.style.setProperty("--cb-maxh", c.maxH + "px");
  if (c.font) app.style.setProperty("--cb-font", c.font + "px"); else app.style.removeProperty("--cb-font");
  for (const id of ["text", "tText"]) { const ta = $(id); if (ta) { ta.spellcheck = c.spell; growTa(ta); } }
  sgClose(); // (one of its lists may be off now)
  cbChips();
  updatePreview("main"); updatePreview("thread");
  cbFitSoon("main"); cbFitSoon("thread"); // the buttons that show or their layout changed: bar, drawer, what fits (composer drawer)
  if (CB_ED.wrap && CB_ED.wrap.isConnected) CB_ED.draw(); // Settings → Chat box's bar / drawer tiles
  if (redraw) { if (cur()) { renderLog({ keep: true }); renderMembers(); } if (curThread()) renderThread({ keep: true }); }
}
export function wireChatbox() {
  for (const [k, id] of [["main", "pvChip"], ["thread", "tPvChip"]]) {
    const ta = $(CMP[k].ta);
    const chip = mkEl("button", { type: "button", id, class: "icon-btn pv-chip", hidden: true, "aria-label": "Preview before sending is on" },
      mkEl("span", { class: "pv-chip-ico", ico: "search" }), mkEl("span", { class: "pv-chip-txt", text: "Preview on" }));
    chip.onclick = () => pvMenu(k === "thread" ? T.s : cur(), chip);
    ta.after(chip);
  }
  wireComposerDrawer(); // the ^ drawer: the buttons not in the bar, and what doesn't fit (composer drawer)
  applyChat(false);
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { applyChat, setChat, setPv, pvOn, emoticonize, gtOf, cbOut, sendKey, applySynced, normPrefs, normChat,
    cbFit, cbLay, cbLayNorm, cbLayMove, cbDrawerShow, CB_SLOTS, CB_LAY_DEF, CB_FIT });
}

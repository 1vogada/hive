import { $, DEMO } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify, PACK_KEYS } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { chanIcon } from "../channels/settings.js";
import { panicCheck } from "../server/panic.js";
import { fmtSize } from "../chat/files.js";
import { clearAttach } from "../composer/attachments.js";
import { insertAtCaret, mention } from "../composer/mentions.js";
import { cur } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { appendMessage, jumpTo } from "../render/message.js";
import { renderMembers } from "../render/members.js";
import { emojiSug, inCode, replaceShortcodes } from "../ui/shortcodes.js";
import { cancelCompose, setCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { renderThread } from "../threads/panel.js";
import { cancelThreadCompose, clearThreadAttach, setThreadCompose } from "../threads/composer.js";
import { cbLayNorm, cfDialog, normChat, normPrefs, prefs, savePrefs } from "./prefs.js";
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
import { hideSlash } from "../composer/slash.js";
import { stashDraft } from "../composer/drafts.js";
import { dmTitle } from "../dm/names.js";
import { cemoOut } from "../server/emoji.js";
import { cancelSplitCompose, clearSplitAttach, inSplit, SP, splitCompose } from "../features/split.js";

// ---------- chat box settings ----------
// Settings → Chat box (usChatbox): how the message box behaves and how messages look for me, all in
// prefs.chat (synced with the account, see CHAT_DEF / normChat). Hooks elsewhere, marked "(chat box settings)":
//   fillText / fillLines   o.gt (greentext), o.md (markdown off), from msgFmt in appendMessage
//   submitComposer / submitThread / sendGif / sendThreadGif   gtMark + sendCheck before anything goes out
//   the composers' keydown (sendKey), submit (cbOut), grow (prefs.chat.maxH), updatePreview, updateMention,
//   updateEmojiSug, shortcodeTyped, updateSlash, stashDraft, sendTyping, renderMsgExtras (embeds), jumbo emoji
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
// fillText's options for message m (box: for ">>id" links and "(You)")
export function msgFmt(s, box, m) { return { gt: gtOf(m), md: prefs.chat.md, box, me: s.me }; }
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
export function cbOut(v) {
  if (prefs.chat.emojiType) v = cemoOut(v); // :name: of the open server's own emoji → <:name:id> (custom server emoji)
  let t = prefs.chat.emojiType ? replaceShortcodes(v) : v;
  if (prefs.chat.emoticons) t = emoticonize(t);
  return t;
}

// ---- preview before sending, per server
export const pvOn = (s) => !!(s && prefs.chat.pv[s.id]);
export function setPv(s, on) {
  if (!s) return;
  if (on) prefs.chat.pv[s.id] = 1; else delete prefs.chat.pv[s.id];
  savePrefs();
  cbChips();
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
  const log = mkEl("div", { class: "log pv-log", "aria-label": "Your message" });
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
function sendCheckDialog(s, k, o, long) {
  return new Promise((resolve) => {
    const dlg = cfDialog("dlgSendCheck");
    dlg.classList.add("pv-dlg");
    const p = o.payload, e = o.edit, t = o.t || null;
    const c = s.channels.get(o.chId);
    const where = s.dm ? dmTitle(s) : (t ? "🧵 " + t.name + " in " : "") + (c ? chanIcon(s, c) + c.name : "this channel") + " · " + s.name;
    let done = false;
    const close = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    const notes = mkEl("ul", { class: "pv-notes" });
    const note = (ico, text) => notes.append(mkEl("li", {}, mkEl("span", { class: "pv-ico", ico }), mkEl("span", { text })));
    if (e) note("✎", s.eh ? "This changes your message. Edit history is on in this server: everyone can still see what it said before." : "This changes your message. Everyone sees it marked (edited).");
    if (p.at && !e) note("⏰", laterNote(p.at)); // (send later)
    if (p.sl) note("🔕", "Silent: nobody gets a notification.");
    if (p.im) note("❗", "Important: notifies everyone, even people who muted this.");
    if (s.vo && !e) note("👁", "View-once mode: it disappears once everyone has seen it.");
    if (p.gt) note("🟩", "Your > lines show as greentext (your setting in Settings → Messages → Greentext).");
    if (!e && o.files && o.files.length) note("📎", `${o.files.length} attachment${o.files.length > 1 ? "s" : ""}: ${o.files.map((f) => f.name).join(", ")}`);
    if (long) note("📏", `A long message: ${(p.t || "").length.toLocaleString()} characters.`);
    const send = mkEl("button", { type: "submit", class: "primary", text: e ? "Save edit" : p.at ? "Schedule" : "Send" });
    const edit = mkEl("button", { type: "button", class: "ghost", text: "Edit", title: "Back to the message box, the text stays (Esc)", onclick: () => close("edit") });
    const discard = mkEl("button", { type: "button", class: "ghost pv-discard", text: e ? "Cancel edit" : "Discard", title: e ? "Keep the message as it was" : "Don't send, and empty the message box", onclick: () => close("discard") });
    const off = pvOn(s) ? mkEl("button", { type: "button", class: "link-btn pv-off", text: `Send, and stop asking in ${s.dm ? dmTitle(s) : s.name}`, onclick: () => { setPv(s, false); close("send"); } }) : null;
    const form = mkEl("form", { noValidate: true, onsubmit: (ev) => { ev.preventDefault(); close("send"); } },
      mkEl("h3", { text: e ? "Save this edit?" : p.at ? "Schedule this message?" : "Send this message?" }),
      mkEl("p", { class: "muted pv-where", text: (e ? "In " : "To ") + where }),
      sendCheckView(s, k, o),
      notes.childElementCount ? notes : null,
      mkEl("p", { class: "muted pv-keys", text: "Enter sends · Esc goes back to edit it" }),
      mkEl("div", { class: "row end pv-btns" }, off, discard, edit, send));
    dlg.oncancel = (ev) => { ev.preventDefault(); close("edit"); };
    dlg.onclose = () => close("edit");
    dlg.append(form);
    emojify(dlg);
    dlg.showModal();
    send.focus();
  });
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
  if (!c.mention) { mention.list = []; $("mentionPop").hidden = true; }
  if (!c.emojiSug) { emojiSug.list = []; $("emojiPop").hidden = true; }
  if (!c.slash) { hideSlash("main"); hideSlash("thread"); }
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

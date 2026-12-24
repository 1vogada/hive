import { $ } from "../core/constants.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { closeGifs } from "../features/gif-picker.js";
import { saidBy } from "../people/profiles.js";
import { trayDraw } from "./attachments.js";
import { insertAtCaret } from "./mentions.js";
import { cur } from "../render/render.js";
import { inSight } from "../render/panes.js";
import { textNow } from "../chat/sending.js";
import { curThread, T } from "../threads/rules.js";
import { unsentIn } from "../chat/outbox.js";
import { fmtTtl } from "../features/disappearing.js";
import { laterChips, laterFmt } from "../features/send-later.js";
import { EH_EDIT_NOTE } from "../features/edit-history.js";
import { refreshComposer } from "../chat/extras.js";
import { mfxName } from "../features/message-effects.js";
import { toChat } from "./submit.js";
import { undoStart } from "./undo.js";
import {
  blank, draftFor, draftKeep, draftKey, draftPut, draftsLeft, editLost, editOff, editWords, replyOff, rowsOf,
} from "./drafts.js";
import { voiceDraw } from "../features/voice.js";
import { inSplit, SP, splitAt } from "../features/split.js";

// ---------- the three message boxes ----------
// The channel's, the thread's, the one of the chat beside: BOX[k], k: "main" | "thread" | "split". Each one shows the draft of the chat that is
// in it, d (drafts.js), and its at() says which chat that is: {s, chId, th}, or null. Whoever changes that calls boxesFollow. For the rest
// they are the same: their keys, buttons and Enter are submit.js, their files attachments.js, what goes out sending.js.
// The elements: ta (its text), form, send, the bar on top that says what is answered or edited (bar, barText, cancel), tray (files), attach, file,
// emoji. The chat beside has no more than that; the other two also gif, poll, evt, cl, and btn that shows a preview in prev
function boxMake(k, at, ids) {
  const b = { k, at, d: blank(), get send() { return this.form.querySelector(".send"); } };
  for (const name in ids) Object.defineProperty(b, name, { get: () => $(ids[name]) });
  return b;
}
export const BOX = {
  main: boxMake("main", () => { const s = cur(); return s && s.current ? { s, chId: s.current, th: null } : null; },
    { ta: "text", form: "composer", bar: "composeBar", barText: "composeBarText", cancel: "composeBarCancel", tray: "tray", attach: "attachBtn", file: "fileInput", emoji: "emojiBtn",
      gif: "gifBtn", poll: "pollBtn", evt: "eventBtn", cl: "checklistBtn", btn: "previewBtn", prev: "mdPreview" }),
  thread: boxMake("thread", () => { const t = curThread(), a = T.aside; return t ? { s: T.s, chId: t.chId, th: t } : a && cur() === a.s && a.s.current === a.chId && !a.th.gone ? a : null; },
    { ta: "tText", form: "tComposer", bar: "tComposeBar", barText: "tComposeBarText", cancel: "tComposeBarCancel", tray: "tTray", attach: "tAttachBtn", file: "tFileInput", emoji: "tEmojiBtn",
      gif: "tGifBtn", poll: "tPollBtn", evt: "tEventBtn", cl: "tChecklistBtn", btn: "tPreviewBtn", prev: "tMdPreview" }),
  split: boxMake("split", () => splitAt(),
    { ta: "splitText", form: "splitForm", bar: "splitBar", barText: "splitBarText", cancel: "splitBarCancel", tray: "splitTray", attach: "splitAttach", file: "splitFile", emoji: "splitEmoji" }),
};
// the box that has draft d, "" when none has it
export const inBox = (d) => (d.key && Object.keys(BOX).find((k) => BOX[k].d === d)) || "";
export const boxWith = (ta) => Object.values(BOX).find((b) => b.ta === ta) || null; // (my notes have a text box of their own)
// the one that message m is answered in
export const answersIn = (m) => (m.th ? "thread" : inSplit(S.servers.get(SP.sid), m) ? "split" : "main");

// Another chat may be in a box now: the draft that was in it waits, the other chat's comes in. First all of them leave and then all come,
// so two chats that change places have each other's box right away. Nothing happens while every box has the right one: it can be asked any time
export function boxesFollow() {
  const go = Object.values(BOX).map((b) => [b, b.at()]).filter(([{ d }, at]) => (at ? d.key !== draftKey(at) || d.s !== at.s || d.th !== at.th : d.key));
  if (!go.length) return;
  for (const [b] of go) {
    const { d } = b;
    if (!d.key) continue;
    if (d.edit) d.edit.t = b.ta.value; else d.t = b.ta.value;
    b.d = blank(); draftKeep(d);
  }
  for (const [b, at] of go) { const d = b.d = draftFor(at); b.ta.value = d.edit ? d.edit.t : d.t; undoStart(b); }
  for (const [b] of go) { boxDraw(b.k); closeGifs(b.k); } // (a GIF that is picked goes out at once: not in another chat)
  laterChips();
  draftsLeft();
}
// other words in box k, not typed ones. Everything that listens to it hears of them (nobody is told that I'm typing: submit.js)
export function boxPut(k, t) { const { ta } = BOX[k]; ta.value = t; ta.dispatchEvent(new CustomEvent("input", { detail: "put" })); }
// does somebody see draft d right now, in a box that they can write in?
export const boxShows = (d) => { const k = inBox(d); return !!k && !BOX[k].ta.disabled && inSight(BOX[k].form); };
// a window that makes words for the message in box k (a table, a formula, a time) is opening. → (text, {block: on lines of its own, old: {from, to}, the
// piece that it replaces}) puts them in, at the caret. By then another chat can be in that box (its channel was deleted, a notification was
// clicked): they go to where they were made for all the same
export function intoBox(k) {
  const { d, ta } = BOX[k], { edit } = d, was = ta.value, at = { s: d.s, chId: d.chId, th: d.th };
  const gap = (before, block) => (!before || (block ? /\n$/ : /\s$/).test(before) ? "" : block ? "\n" : " ");
  return (text, { block = false, old = null } = {}) => {
    const now = inBox(d), same = (v) => old && v.slice(old.from, old.to) === was.slice(old.from, old.to);
    if (now && d.edit === edit) {
      const { ta } = BOX[now];
      if (same(ta.value)) ta.setSelectionRange(old.from, old.to); else text = gap(ta.value.slice(0, ta.selectionStart), block) + text;
      insertAtCaret(text, ta);
      if (!isTouch) ta.focus();
      return;
    }
    const v = edit ? edit.t : d.t, t = same(v) ? v.slice(0, old.from) + text + v.slice(old.to) : v + gap(v, block) + text;
    if (d.edit !== edit) return toChat(at, "The message you made that for isn't being edited any more", text, false);
    if (edit) edit.t = t; else draftPut(d, t);
    toChat(at, "It was added to the message you were writing", text);
  };
}

// ---- what a box shows of its draft
export function boxDraw(k) { composeDraw(k); trayDraw(k); busyDraw(k); voiceDraw(k); refreshComposer(k); lockDraw(k); }
export function draftDraw(d) { const k = inBox(d); if (k) boxDraw(k); }
function composeDraw(k) {
  const { bar, barText, d, ta } = BOX[k], on = !!(d.edit || d.re);
  bar.hidden = !on;
  if (on) ta.setAttribute("aria-describedby", barText.id); else ta.removeAttribute("aria-describedby"); // (a screen reader says it with the box)
  if (d.edit) barText.replaceChildren(mkEl("b", { text: "Editing message" }), ...(d.s.eh ? [" · " + EH_EDIT_NOTE] : []), " · Esc to cancel"); // (edit history)
  else if (d.re) barText.replaceChildren("Replying to ", mkEl("b", { text: d.re.n }));
}
// what was picked for the next message is said in words above the box, when no button on it shows that: it is behind the ^, or this box has none
const PICKS = {
  later: { none: 0, say: (v) => "goes out " + laterFmt(v), main: "laterBtn", thread: "tLaterBtn" },
  ef: { none: "", say: (v) => "comes with " + mfxName(v), main: "effectBtn", thread: "tEffectBtn" },
  ttl: { none: 0, say: (v) => "disappears after " + fmtTtl(v), main: "disappearBtn", thread: "tDisappearBtn" },
};
function picksSay(d, what) {
  const words = what.map((x) => PICKS[x].say(d[x]));
  return (words.length > 1 ? words.slice(0, -1).join(", ") + " and " : "") + words.slice(-1);
}
// the same in a window that posts a message there (a poll, a checklist): a line for it, or null
export function picksNote(d) { const what = Object.keys(PICKS).filter((x) => d[x]); return what.length ? mkEl("p", { class: "fm-hint picks-note" }, `It ${picksSay(d, what)}.`) : null; }
const btnShows = (id) => { const b = id && $(id); return !!b && !b.closest(".cb-drawer") && b.offsetParent !== null; };
export function picksDraw(k) {
  const { d, bar } = BOX[k], id = { main: "picks", thread: "tPicks", split: "splitPicks" }[k], what = d.edit ? [] : Object.keys(PICKS).filter((x) => d[x] && !btnShows(PICKS[x][k]));
  let line = $(id);
  if (!line && !what.length) return;
  if (!line) bar.before(line = mkEl("div", { id, class: "later-bar picks" }, mkEl("span", {}), "\u00a0· ", mkEl("button", { type: "button", class: "link-btn", text: "Take that off" })));
  line.hidden = !what.length;
  line.firstChild.textContent = "Your next message " + picksSay(d, what);
  line.lastChild.onclick = () => draftPick(d, Object.fromEntries(what.map((x) => [x, PICKS[x].none])));
}
// I may not write in box k right now (a timeout, an announcement channel, a block): why. "": I may. It says so where the words would stand. While there are
// some, a line above it does: they stay, and can be copied
export function boxLock(k, why) {
  const { ta, send } = BOX[k];
  if (ta.disabled !== !!why) { ta.disabled = !!why; send.setAttribute("aria-disabled", String(!!why)); }
  if (why) ta.placeholder = why;
  lockDraw(k);
}
function lockDraw(k) {
  const { ta, bar } = BOX[k], id = { main: "boxShut", split: "splitShut" }[k], on = ta.disabled && !!ta.value.trim();
  let line = $(id);
  if (!line && !on) return; // (nor in a thread: its box goes away then, and what stands there instead says why)
  if (!line) bar.before(line = mkEl("div", { id, class: "later-bar shut" }, mkEl("span", {}), "\u00a0· ", mkEl("button", { type: "button", class: "link-btn", text: "Copy what you wrote", onclick: () => copy(ta.value, "Copied") })));
  line.hidden = !on;
  if (on) setIconText(line.firstChild, ta.placeholder);
}
// something was picked for the next message of draft d, in a menu that was opened for it: when it goes out, an effect, a timer
export function draftPick(d, what) { Object.assign(d, what); draftDraw(d); draftKeep(d); const k = inBox(d); if (k) BOX[k].ta.focus(); }
// something is on its way out of it: nothing else goes until then. When that takes a moment the button says so
export function busyDraw(k) { const { send, d: { go } } = BOX[k]; send.disabled = !!go; send.classList.toggle("busy", !!go && go.slow); }

// ---- answering and editing
export function composeReply(k, m) {
  const { d, ta } = BOX[k];
  if (!d.key) return;
  if (d.edit) editLost(d, "The edit was cancelled");
  d.re = { id: m.id, n: saidBy(d.s, m), x: m.exp || 0 };
  draftDraw(d); draftKeep(d);
  ta.focus();
}
export function composeEdit(k, m) {
  const { d, ta } = BOX[k];
  if (!d.key) return;
  if (d.edit && d.edit.id !== m.id) editLost(d, "The edit was cancelled");
  if (!d.edit) {
    const t = textNow(m); // (it may still be being saved, from the last time)
    d.t = ta.value; d.edit = { id: m.id, t };
    boxPut(k, t); boxDraw(k);
    ta.setSelectionRange(t.length, t.length);
  }
  ta.focus();
}
// ends what is on: true when there was something
export function composeCancel(k) {
  const { d } = BOX[k];
  if (d.edit) editOff(d); else if (d.re) replyOff(d); else return false;
  return true;
}

// ---- a chat that goes away by itself: a channel is deleted, a role is taken away, somebody is kicked
const copyBack = (text) => ({ action: "Copy what you wrote", run: () => copy(text, "Copied"), ms: 10000 });
// what I wrote there and nobody has: in server s, in its channel chId, in the thread th (its id). Asked while it is still there. For goneToast: {list:
// the words, rows: my messages that aren't out yet}
export function writtenIn(s, chId, th) {
  const rows = unsentIn(s, chId, th), out = new Set(rows.map((m) => m.t.trim()));
  for (const { d, ta } of Object.values(BOX)) {
    if (!d.key || d.s !== s || (chId && d.chId !== chId) || (th && (!d.th || d.th.id !== th))) continue;
    const m = d.edit && rowsOf(d).byId.get(d.edit.id);
    out.add((d.edit ? d.t : ta.value).trim());
    if (d.edit && (!m || textNow(m) !== editWords(d))) out.add(ta.value.trim());
  }
  out.delete("");
  return { list: [...out], rows };
}
// it is gone: nobody is left wondering where what they were writing went. One thing can take several chats away, one after the other (a ban:
// the channel, then its server; a role: a channel and the one beside it), so the line that stands there in the end has the words of all
// words: a text, or writtenIn's
const goneSaid = { words: [], at: 0 };
export function goneToast(title, words) {
  const g = goneSaid, { list, rows } = words && words.list ? words : { list: words ? [words] : [], rows: [] };
  if (Date.now() - g.at > 10000) g.words = [];
  for (const w of list) if (!g.words.includes(w)) g.words.push(w);
  for (const m of rows) m.told = true; // (each of them would say it for itself: lostSay)
  g.at = Date.now();
  if (!g.words.length) return toast(title, { ms: 5000 });
  const back = copyBack(g.words.join("\n\n"));
  toast(title, { ...back, run: () => { g.words = []; back.run(); } });
}

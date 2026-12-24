import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { saidBy } from "../people/profiles.js";
import { trayDraw } from "./attachments.js";
import { cur } from "../render/render.js";
import { curThread, T } from "../threads/rules.js";
import { laterChips } from "../features/send-later.js";
import { EH_EDIT_NOTE } from "../features/edit-history.js";
import { refreshComposer } from "../chat/extras.js";
import {
  blank, draftFor, draftKeep, draftKey, draftsLeft, editLost, editOff, editWords, replyOff, rowsOf,
} from "./drafts.js";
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
  for (const [b, at] of go) { const d = b.d = draftFor(at); b.ta.value = d.edit ? d.edit.t : d.t; }
  for (const [b] of go) boxDraw(b.k);
  laterChips();
  draftsLeft();
}
// other words in box k, not typed ones. Everything that listens to it hears of them (nobody is told that I'm typing: submit.js)
export function boxPut(k, t) { const { ta } = BOX[k]; ta.value = t; ta.dispatchEvent(new CustomEvent("input", { detail: "put" })); }

// ---- what a box shows of its draft
export function boxDraw(k) { composeDraw(k); trayDraw(k); busyDraw(k); refreshComposer(k); }
export function draftDraw(d) { const k = inBox(d); if (k) boxDraw(k); }
function composeDraw(k) {
  const { bar, barText, d } = BOX[k];
  bar.hidden = !d.edit && !d.re;
  if (d.edit) barText.replaceChildren(mkEl("b", { text: "Editing message" }), ...(d.s.eh ? [" · " + EH_EDIT_NOTE] : []), " · Esc to cancel"); // (edit history)
  else if (d.re) barText.replaceChildren("Replying to ", mkEl("b", { text: d.re.n }));
}
// something was picked for the next message of draft d, in a menu that was opened for it: when it goes out, an effect, a timer
export function draftPick(d, what) { Object.assign(d, what); draftDraw(d); const k = inBox(d); if (k) BOX[k].ta.focus(); }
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
    d.t = ta.value; d.edit = { id: m.id, t: m.t };
    boxPut(k, m.t); boxDraw(k);
    ta.setSelectionRange(m.t.length, m.t.length);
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
export const copyBack = (text) => ({ action: "Copy what you wrote", run: () => copy(text, "Copied"), ms: 10000 });
// what is being written there: in server s, in its channel chId, in the thread th (its id). Asked while it is still there
export function writtenIn(s, chId, th) {
  const out = new Set();
  for (const { d, ta } of Object.values(BOX)) {
    if (!d.key || d.s !== s || (chId && d.chId !== chId) || (th && (!d.th || d.th.id !== th))) continue;
    const m = d.edit && rowsOf(d).byId.get(d.edit.id);
    out.add((d.edit ? d.t : ta.value).trim());
    if (d.edit && (!m || m.t !== editWords(d))) out.add(ta.value.trim());
  }
  out.delete("");
  return [...out].join("\n\n");
}
// it is gone: nobody is left wondering where what they were writing went. One thing can take several chats away, one after the other (a ban:
// the channel, then its server; a role: a channel and the one beside it), so the line that stands there in the end has the words of all
const goneSaid = { words: [], at: 0 };
export function goneToast(title, words) {
  const g = goneSaid;
  if (Date.now() - g.at > 10000) g.words = [];
  if (words && !g.words.includes(words)) g.words.push(words);
  g.at = Date.now();
  if (!g.words.length) return toast(title, { ms: 5000 });
  const back = copyBack(g.words.join("\n\n"));
  toast(title, { ...back, run: () => { g.words = []; back.run(); } });
}

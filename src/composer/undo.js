import { keyCombo } from "../settings/keys.js";
import { boxPut } from "./boxes.js";
import { putTo } from "./suggest.js";

// ---------- undo in a message box ----------
// A browser has one history for a text box, whatever was in it: in another chat Ctrl+Z brought back the words of the one before. So the message that is
// being written in each chat has its own, d.hist (drafts.js; an edit: d.edit.hist): what stood in the box after each step, and where the caret was.
//   {list: [{t, a, z}], i: the one that stands there now, kind, at: what the last step was and when, so that typing goes on in it}
// A word is a step, and so is all that comes in at once: an emoji, what is pasted, what a menu puts in. What was sent isn't in it any more.
// b.now: what stands in box b, and where the caret is before the next change
const STEPS = 200, CHARS = 400000, PAUSE = 3000;
const WAY = { historyUndo: -1, historyRedo: 1 }, KEYS = { "Mod+Z": -1, "Mod+Shift+Z": 1, "Mod+Y": 1 };
const writing = (d) => d.edit || d;
const stands = ({ ta }) => ({ t: ta.value, a: ta.selectionStart, z: ta.selectionEnd });

// another draft is in box b
export function undoStart(b) {
  const w = writing(b.d), h = w.hist;
  b.now = stands(b);
  if (h && h.list[h.i].t !== b.now.t) w.hist = null; // (another tab wrote in it)
}
// what is in box b has changed (e: its input event)
function undoNote(b, e) {
  if (e.isComposing) return; // (Japanese, or a phone's keyboard: once the word is done)
  if (WAY[e.inputType]) { b.ta.value = b.now.t; return step(b, WAY[e.inputType]); } // (a browser that didn't ask first)
  const put = putTo(), w = writing(b.d), was = put < 0 ? b.now : { t: b.now.t, a: put, z: put }, now = b.now = stands(b), h = w.hist ||= { list: [e.detail === "put" ? now : was], i: 0, kind: "", at: 0 }, here = h.list[h.i];
  if (now.t === here.t) return;
  const kind = put >= 0 ? "" : e.inputType === "insertText" && e.data && [...e.data].length === 1 ? "type" : /^deleteContent/.test(e.inputType || "") && was.a === was.z ? "del" : "";
  const word = kind === "type" && /\s/.test(was.t.charAt(was.a - 1)) && /\S/.test(e.data); // (a new one begins)
  const same = kind && kind === h.kind && h.i > 0 && h.i === h.list.length - 1 && was.a === here.z && was.a === was.z && Date.now() - h.at < PAUSE && !word;
  if (same) h.list[h.i] = now;
  else {
    Object.assign(here, { a: was.a, z: was.z });
    h.list.splice(++h.i, Infinity, now);
    while (h.list.length > STEPS || (h.list.length > 2 && h.list.length * now.t.length > CHARS)) { h.list.shift(); h.i--; }
  }
  h.kind = kind; h.at = Date.now();
}
function step(b, by) {
  const h = writing(b.d).hist, to = h && h.list[h.i + by];
  if (!to) return;
  h.i += by; h.kind = "";
  boxPut(b.k, to.t);
  b.ta.setSelectionRange(to.a, to.z);
  b.now = stands(b);
}
// (wired first of all that listens to the box: a typed :fire: is noted before it becomes 🔥, so that is a step of its own)
export function wireUndo(b) {
  const { ta } = b;
  b.now = stands(b);
  ta.addEventListener("input", (e) => undoNote(b, e));
  ta.addEventListener("keydown", (e) => { const c = keyCombo(e), by = KEYS[c]; if (by && !e.isComposing && !(c === "Mod+Y" && e.metaKey)) { e.preventDefault(); step(b, by); } }); // (⌘Y opens the history on a Mac)
  ta.addEventListener("beforeinput", (e) => { // (from the browser's own menu, or by shaking a phone)
    if (WAY[e.inputType]) { e.preventDefault(); step(b, WAY[e.inputType]); }
    else if (!e.isComposing) { b.now.a = ta.selectionStart; b.now.z = ta.selectionEnd; }
  });
  ta.addEventListener("compositionend", () => undoNote(b, {}));
}

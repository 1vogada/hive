import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { openGifs } from "../features/gif-picker.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { quietError } from "../server/role-picker.js";
import { canSee } from "../channels/private.js";
import { warnBang } from "../server/warnings.js";
import { hasFiles } from "../chat/incoming.js";
import { sendTyping } from "../chat/live.js";
import { filesPicked, pickFiles, takeFiles, wireDrop } from "./attachments.js";
import { insertAtCaret } from "./mentions.js";
import { cur } from "../render/render.js";
import { inSight } from "../render/panes.js";
import { chatInFront, openServer } from "../ui/navigation.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "../ui/shortcodes.js";
import { canEdit, deleteMessage } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { sendWords } from "../chat/sending.js";
import { curThread, threadsIn } from "../threads/rules.js";
import { closeThread, leaveThread, openThread } from "../threads/panel.js";
import { keyCombo } from "../settings/keys.js";
import { prefs } from "../settings/prefs.js";
import { cbOut, sendKey } from "../settings/chatbox.js";
import { cbAnchor } from "./drawer.js";
import { disDraw } from "../features/disappearing.js";
import { laterDraw } from "../features/send-later.js";
import { BOX, boxDraw, boxShows, busyDraw, composeCancel, composeEdit, goneToast, inBox } from "./boxes.js";
import { boxLook, boxOff, postNo, togglePreview, updatePreview } from "../chat/extras.js";
import { slashCommand, slashElse } from "./slash.js";
import { sgAgain, sgWire } from "./suggest.js";
import { undoNote, wireUndo } from "./undo.js";
import {
  draftHad, draftIf, draftKeep, draftOut, draftPut, draftsLeft, draftTake, draftWords, editGive, editOff, rowsOf,
} from "./drafts.js";
import { openPollDialog } from "../features/polls.js";
import { openChecklistDialog } from "../features/checklists.js";
import { plActDraft, plActErr } from "../plugins/activity.js";
import { openEventDialog } from "../features/events.js";
import { boxAgain } from "../chat/type-on.js";
import { splitSwap } from "../features/split.js";

// ---------- a message box: its keys, its buttons, and Enter ----------
// The same for all three (boxes.js). What is sent, and where, goes by the draft that was in the box when Enter was pressed (drafts.js), so it
// doesn't matter what the box shows a moment later. Mostly there is no such moment: a message leaves the box right away, with files that are
// still being made ready, and an edit does before it is saved. But a name may be asked for, there may be a preview to say yes to, or the names
// of the emoji load. What is typed meanwhile stays, and another chat doesn't wait for this one.
const WHY = /upload|set up|too many messages|slowmode|permission|disappear|too long|send later/i; // an error that says itself what is wrong
// a message, or an edit, is on its way out of draft d until it lets go of it: it is out, it couldn't be, or it was called off
const goDraw = (d) => { const k = inBox(d); if (k) busyDraw(k); };
function goHold(d) {
  const go = d.go = { slow: false };
  goDraw(d);
  setTimeout(() => { if (d.go === go) { go.slow = true; goDraw(d); } }, 300);
  return go;
}
function goLet(d, go = d.go) {
  if (d.go !== go) return false;
  d.go = null; goDraw(d);
  return true;
}
// something about what was written in chat {s, chId, th}: it didn't go out, for one. kept: all of it is still there, in its message box (true) or among its
// messages ("row"). While one sees it there, saying so is enough. Else there is the way back to it, or, when it couldn't be seen there either, its words to
// copy (with those of a line like that a moment ago)
export function toChat(at, line, words, kept = true) {
  const { s, chId, th } = at, d = draftIf(at), opens = S.servers.get(s.id) === s && s.channels.has(chId) && canSee(s, chId) && (!th || threadsIn(s, chId).includes(th));
  if (kept === true && d && boxShows(d)) toast(line);
  else if (opens && (kept === "row" || (kept && prefs.chat.drafts && !postNo(s, th, chId)))) toast(line, { action: "Go there", run: () => goThere(at), ms: 10000 });
  else goneToast(line, words.trim());
}
function goThere({ s, chId, th }) {
  chatInFront();
  if (th) return openThread(s, th.id);
  const opens = openServer(s.id, chId);
  if (curThread() && !inSight(BOX.main.form)) closeThread(); // (one of the same channel, over it in a narrow window)
  return opens;
}
// an edit couldn't be saved, or a message didn't go. what: "" while it is seen there
const sayWhy = (d, what, err) => { const why = err.quiet || WHY.test(err.message || "") ? err.message : ""; return !boxShows(d) ? `Your ${what === "edit" ? "edit wasn't saved" : "message wasn't sent"}. ${why || "Check your connection"}` : why || `Couldn't ${what === "edit" ? "save the edit" : "send"}, check your connection`; };
// an edit that is on its way couldn't be saved: it is on again, or can be copied
export function editFailed(d, id, raw, err) {
  if (!err.quiet) console.error(err);
  const kept = editGive(d, id, raw);
  toChat(d, sayWhy(d, "edit", err), raw, kept);
}

async function submit(k) {
  const { d, ta } = BOX[k], { s, edit } = d, raw = ta.value, had = draftHad(d);
  if (!d.key || d.go) return;
  let words = raw;
  if (!edit) {
    const text = warnBang(raw), r = slashCommand(text, k); // ("!warn @x spam" works like "/warn @x spam": warnings)
    if (slashElse(text, k)) return toast("Commands work in the main chat", { action: "Swap", run: splitSwap, ms: 7000 });
    if (r && r.err) { // a wrong or missing argument, or a plugin's command without the plugin here: the text stays (slash commands)
      const a = r.miss && r.miss.acts[0];
      toast(r.err, a ? { action: a.label, run: () => Promise.resolve(a.run()).catch(() => {}), ms: 7000 } : r.miss ? { ms: 6000 } : undefined);
      return sgAgain(k);
    }
    if (r && r.run) { // (false: it couldn't be done, so what was typed is there again)
      draftPut(d, ""); boxDraw(k);
      if (await r.run(k) === false && !draftWords(d).trim()) draftPut(d, raw);
      return;
    }
    if (r && !r.text.trim()) return toast(r.usage);
    if (r) words = r.text;
  }
  const go = goHold(d), off = () => d.go !== go || (!!edit && d.edit !== edit); // called off with Esc
  let idle = false; // (Enter with nothing to send: on a phone the keyboard stays down)
  try {
    // :codes: still in the text (typed before the names had loaded, or pasted) become emoji too
    if (prefs.chat.emojiType && !shortcodes && /:[a-z0-9_+-]+:/i.test(raw) && shortcodesWanted()) await loadShortcodes().catch(() => {});
    if (off()) return;
    const text = cbOut(words, s).trim(), max = myMaxLen(s, d.chId); // (:) too: chat box settings)
    if (!text && edit) { // an edit saved empty: delete the message instead (asks first). A picture stays, without words
      const m = rowsOf(d).byId.get(edit.id);
      if (!m) throw quietError("That message isn't here any more");
      if (!hasFiles(m)) return void await deleteMessage(s, m);
    }
    if (!text && !edit && !had.files.length) { idle = true; return; }
    if (text.length > max) throw quietError(tooLongText(s, max));
    if (!(await ensureName()) || off()) return;
    await sendWords(d, text, { edit, raw, had });
  } catch (err) {
    if (err.discard) { // (the preview: chat box settings)
      if (edit) { if (d.edit === edit) editOff(d); } else draftTake(d, raw, draftOut(d, had));
      return toast(edit ? "Edit cancelled. The message stays as it was." : "Not sent. It is out of the message box.");
    }
    if (err.keep) { if (!boxShows(d)) toChat(d, "Not sent", raw); return; }
    if (BOX.main.d === d) plActErr(); // (plugins)
    if (!err.quiet) console.error(err);
    toChat(d, sayWhy(d, edit ? "edit" : "", err), raw);
  } finally {
    if (goLet(d, go) && BOX[k].d === d) {
      if (!d.edit && /^\/\w/.test(ta.value) && document.activeElement === ta) sgAgain(k); // (/later with a time that isn't one stays: so does what is wrong with it)
      if (!idle) boxAgain(ta);
    }
    draftsLeft();
  }
}

export function wireBox(k) {
  const b = BOX[k], { ta, form } = b, write = (run) => () => boxOff(ta) || run();
  wireDrop(form.parentElement, k);
  sgWire(k, { ta, form, edit: () => !!b.d.edit, at: () => ({ s: b.d.s, chId: b.d.chId, rows: b.d.key ? rowsOf(b.d).rows : [] }) });
  ta.addEventListener("keydown", (e) => { // (what the open list takes never gets here)
    if (e.isComposing || e.keyCode === 229) return;
    const { d } = b;
    if (e.key === "Enter") { if (sendKey(e)) { e.preventDefault(); form.requestSubmit(); } }
    else if (e.key === "Escape") {
      if (d.go && !d.edit) { e.preventDefault(); goLet(d); } // (it was about to go: now it doesn't, and all of it stays)
      else if (composeCancel(k)) e.preventDefault();
      else if (d.files.length) { e.preventDefault(); takeFiles(d); }
      else if (k === "thread" && !$("mfPanel")) { e.preventDefault(); leaveThread(true); } // (a side panel closes first)
    } else if (keyCombo(e) === "ArrowUp" && !ta.value && d.key) { // my last message. When that one can't be edited (a poll, or it isn't out yet) it isn't the one before (Alt+↑ is the channel above)
      const m = rowsOf(d).rows.findLast((x) => x.s === d.s.me && !x.deleted);
      if (m && canEdit(d.s, m)) { e.preventDefault(); composeEdit(k, m); }
    }
  });
  wireUndo(b);
  let frame = 0;
  ta.addEventListener("input", (e) => {
    const { d } = b, v = ta.value;
    undoNote(b, e);
    boxLook(k); disDraw(k); laterDraw(k);
    cancelAnimationFrame(frame); frame = requestAnimationFrame(() => updatePreview(k));
    clearTimeout(d.soon); d.soon = setTimeout(() => draftKeep(d), 300);
    if (k !== "thread" && e.detail !== "put" && v.trim() && !d.edit && !v.startsWith("/")) sendTyping(d.s, d.chId); // (put: not typed, boxes.js)
    if (k === "main") plActDraft(v); // (plugins)
  });
  form.onsubmit = (e) => { e.preventDefault(); submit(k); };
  b.cancel.onclick = () => { composeCancel(k); ta.focus(); };
  b.attach.onclick = write(() => pickFiles(b.file, ta));
  b.file.onchange = () => { filesPicked(b.file, ta); };
  b.emoji.onclick = write(() => openEmojiPicker(cbAnchor(b.emoji), { keep: true, ta, s: b.d.s || cur(), side: "top", align: "end", pick: (e) => insertAtCaret(e, ta) })); // (cbAnchor: composer drawer)
  if (!b.btn) return;
  b.gif.onclick = write(() => openGifs({ k }));
  b.btn.onclick = togglePreview;
  b.poll.onclick = () => openPollDialog(k, "");
  b.evt.onclick = () => openEventDialog(k, "");
  b.cl.onclick = () => openChecklistDialog(k, "");
}

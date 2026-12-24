import { $ } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { canSee } from "../channels/private.js";
import { clearFiles, filesFor } from "./attachments.js";
import { openServer } from "../ui/navigation.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "../ui/shortcodes.js";
import { canEdit, deleteMessage } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { threadsIn } from "../threads/rules.js";
import { openThread } from "../threads/panel.js";
import { keyCombo } from "../settings/keys.js";
import { prefs } from "../settings/prefs.js";
import { cbOut, sendKey } from "../settings/chatbox.js";
import { growTa } from "./box.js";
import { sgWire } from "./suggest.js";
import { boxAgain } from "../chat/type-on.js";

// ---------- a message box: its keys, and sending what is in it ----------
// The three message boxes (the channel's, a thread's, the one of the chat beside) work the same way. wireSubmit(o) gives one its keys,
// its list while you type (suggest.js) and its Enter. What differs is in o:
//   k            "main" | "thread" | "split"
//   form, ta     its form and its text box
//   at()         the chat it is in: {s, chId, th: the thread's id, box: the messages}, null when there is none
//   st()         the reply or the edit that is on: {mode: "reply" | "edit", id, prev: what was in the box before the edit}
//   cancel()     ends that, true when there was one        edit(m)    starts to edit m        saved()    the edit is through: ends it
//   files()      what is attached
//   esc()        Esc when there is nothing to cancel       no(text)   says why this can't be sent from here, true when it did
//   send(text)   sends it. It throws .keep: called off, .quiet: its words say why
//   sent(text, edit), failed()    afterwards
// Something can take a moment: an edit is saved, a picture is made ready, the names of the emoji load, a name is asked for. What is typed
// meanwhile stays in the box, and so does the draft from before an edit. By then another chat may have its own words and files in the box
// (boxMoved), or another message is being edited: they aren't touched, and that chat doesn't wait for this one.
const MB = new Map(); // k → {o, turn: counts the chats whose words were in it, busy, btn, late}
const isEdit = (st) => !!st && st.mode === "edit";
const WHY = /upload|set up|too many messages|slowmode|permission|disappear|too long|send later/i; // an error that says itself what is wrong
function hold(b, on) {
  b.busy = b.btn.disabled = on;
  clearTimeout(b.late); b.btn.classList.remove("busy");
  if (on) b.late = setTimeout(() => b.btn.classList.add("busy"), 300);
}
// another chat is in box k now, with its own words and files (drafts.js, the thread's panel, features/split.js). key: its draft's, none: no chat
export function boxMoved(k, key) { filesFor(k, key); const b = MB.get(k); if (b) { b.turn++; hold(b, false); } }

// ---- a chat that goes away by itself: a channel is deleted, a role is taken away, somebody is kicked
const copyBack = (text) => ({ action: "Copy what you wrote", run: () => copy(text, "Copied"), ms: 10000 });
// what is being written there: in server s, in its channel chId, in the thread th. Asked while it is still there
export function writtenIn(s, chId, th) {
  const out = new Set();
  for (const { o } of MB.values()) {
    const at = o.at(), st = o.st(), v = o.ta.value;
    if (!at || at.s !== s || (chId && at.chId !== chId) || (th && at.th !== th)) continue;
    if (!isEdit(st)) out.add(v.trim());
    else { const m = at.box.byId.get(st.id); out.add((st.prev || "").trim()); if (!m || m.t !== v) out.add(v.trim()); } // (what was in the box before the edit too)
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

export function wireSubmit(o) {
  const { k, form, ta } = o, b = { o, turn: 0, busy: false, btn: form.querySelector(".send"), late: 0 };
  MB.set(k, b);
  sgWire(k, { ta, form, edit: () => isEdit(o.st()), at: () => { const at = o.at(); return { s: at && at.s, chId: at && at.chId, rows: at ? at.box.rows : [] }; } });
  ta.addEventListener("keydown", (e) => { // (what the open list takes never gets here)
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { if (sendKey(e)) { e.preventDefault(); form.requestSubmit(); } }
    else if (e.key === "Escape") {
      const files = o.files().length > 0;
      if (o.cancel()) e.preventDefault(); else if (files) { e.preventDefault(); clearFiles(o.files()); } else if (o.esc && !$("mfPanel")) { e.preventDefault(); o.esc(); } // (a side panel closes first)
    } else if (keyCombo(e) === "ArrowUp" && !ta.value) { // my last message. When that one can't be edited (a poll, or it isn't out yet) it isn't the one before (Alt+↑ is the channel above)
      const at = o.at(), m = at && at.box.rows.findLast((x) => x.s === at.s.me && !x.deleted);
      if (m && canEdit(at.s, m)) { e.preventDefault(); o.edit(m); }
    }
  });
  const put = (v) => { ta.value = v; if (v) ta.dispatchEvent(new Event("input")); else growTa(ta); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const at = o.at();
    if (!at || b.busy) return;
    const turn = b.turn, was = ta.value, st = o.st(), edit = isEdit(st);
    const here = () => b.turn === turn;
    const files = o.files(), emptied = files.n, some = was.trim() || files.length || files.ready;
    const kept = was.trim() ? copyBack(was) : undefined;
    const open = () => S.servers.get(at.s.id) === at.s && at.s.channels.has(at.chId) && canSee(at.s, at.chId) && (!at.th || threadsIn(at.s, at.chId).some((t) => t.id === at.th));
    // another chat is there by now: it isn't sent, and says so. It waits where it was meant for (the draft there, and its files)
    const left = () => {
      if (!here() && some) toast(edit ? "Your edit wasn't saved" : "Your message wasn't sent", edit || !prefs.chat.drafts || !open() ? kept
        : { action: "Go there", run: () => (at.th ? openThread(at.s, at.th) : openServer(at.s.id, at.chId)), ms: 10000 });
      return !here();
    };
    let idle = false; // (Enter with nothing to send: on a phone the keyboard stays down)
    hold(b, true);
    try {
      await files.ready; // (Enter while a picture is still being made ready: it goes along)
      // :codes: still in the text (typed before the names had loaded, or pasted) become emoji too
      if (prefs.chat.emojiType && !shortcodes && /:[a-z0-9_+-]+:/i.test(was) && shortcodesWanted()) await loadShortcodes().catch(() => {});
      if (left() || files.n !== emptied) return; // (or its files were taken off with Esc: called off)
      const text = cbOut(was, at.s).trim(); // (:) too: chat box settings)
      if (!text && edit) { // an edit saved empty: delete the message instead (asks first)
        const m = at.box.byId.get(st.id);
        if (m && !m.t) { if (o.st() === st) o.cancel(); return; } // (a picture that had no words has none now)
        if (m && (await deleteMessage(at.s, m)) && here()) put(st.prev || "");
        return;
      }
      if (!text && !files.length) { idle = true; return; }
      if (!edit && o.no && o.no(text)) return;
      const lim = myMaxLen(at.s, at.chId);
      if (text.length > lim) return toast(tooLongText(at.s, lim));
      if (!(await ensureName())) return;
      if (left()) return;
      if ((edit || isEdit(o.st())) && o.st() !== st) return; // (called off with Esc meanwhile, or an edit has begun: this comes back after it)
      await o.send(text);
      if (!here() || (edit && o.st() !== st)) return; // (called off while it was saved: what is in the box is something else)
      if (edit) o.saved();
      // what was typed since, before or after it. When it can't be told apart, all of it stays rather than the draft from before the edit is lost
      const v = ta.value, before = edit ? st.prev || "" : "";
      const more = v.startsWith(was) ? v.slice(was.length) : v.endsWith(was) ? v.slice(0, v.length - was.length) : before ? v : null;
      if (more !== null) put(before + (more && before && !/\s$/.test(before) ? " " : "") + (before ? more : more.trimStart()));
      if (o.sent) o.sent(text, edit);
    } catch (err) {
      if (err.keep) return; // not sent after the preview (chat box settings)
      if (o.failed) o.failed();
      if (!err.quiet) console.error(err);
      const why = err.quiet || WHY.test(err.message || "") ? err.message : `Couldn't ${edit ? "save the edit" : "send"}, check your connection`;
      toast(why, here() ? undefined : kept);
    } finally { if (here()) { hold(b, false); if (!idle) boxAgain(ta); } }
  };
}

import { S } from "../core/state.js";
import { composerExtras } from "../server/legacy-claim.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { slowLeft } from "../channels/slowmode.js";
import { panicCheck } from "../server/panic.js";
import { IMPORTANT_RE, SILENT_RE } from "./incoming.js";
import { setLastTyping } from "./live.js";
import { markSeen } from "./read-markers.js";
import { curChannel } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { patchMessage } from "../render/message.js";
import { sendEvent } from "./actions.js";
import { curThread } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { sendOptimistic } from "./delivery.js";
import { gtMark, sendCheck } from "../settings/chatbox.js";
import { disappearCmd, outExp, replyExp, replyGone } from "../features/disappearing.js";
import { laterBase, laterCheck, laterCmd } from "../features/send-later.js";
import { vofOut } from "../features/view-once-files.js";
import { inBox } from "../composer/boxes.js";
import { attachNo, postNo } from "./extras.js";
import { mfxCmd } from "../features/message-effects.js";
import { editFailed } from "../composer/submit.js";
import { draftGive, draftHad, draftOut, draftTake, editOff, editTake, rowsOf } from "../composer/drafts.js";
import { plActSent } from "../plugins/activity.js";
import { splitChat } from "../features/split.js";

// ---------- sending ----------
// The words of draft d go out in its chat, as text (the :codes: in them are emoji already), whatever is open by then. edit: they are that edit's (d.edit).
// raw: how they stand in the box, where they are taken out. had: what goes along with them (draftHad). It throws why it can't be: .quiet (the
// message says it), .keep (called off in the preview), .discard (to be thrown away). Nothing is lost then, all of it is still in the draft.
// Once it is done the box is free for the next message, and this one goes on by itself: it stands in the log, grey until it is there
export async function sendWords(d, text, { edit = null, raw = text, had = draftHad(d) } = {}) {
  const { s, chId, th: t } = d, box = rowsOf(d);
  const may = () => { const no = postNo(s, t, chId); if (no) throw quietError(no); }; // (a draft, or the right to write went away while it was written)
  may();
  if (edit) {
    const m = box.byId.get(edit.id);
    if (!m || m.deleted) throw quietError(m ? "That message was deleted" : "That message isn't here any more");
    if (text === textNow(m)) return editOff(d);
    const ev = gtMark({ k: "edit", ref: edit.id, t: text });
    await sendCheck(s, { payload: ev, box, chId, t, edit: m }); // preview before sending (chat box settings)
    may();
    if (d.edit !== edit) return; // (called off, or the message is gone)
    editTake(d, raw);
    saveEdit(s, t, chId, m, ev).catch((err) => editFailed(d, m.id, raw, err));
    return;
  }
  // "/later 1h hi": posted now, shown at that time. "/disappear 1h hi": gone after an hour. "/effect confetti hi". Or what was picked for it with ⏰ ⏱ ✨
  const out = draftOut(d, had), { re, files } = out;
  const lat = laterCmd(text), dis = disappearCmd(lat.text), mfx = mfxCmd(dis.text), at = lat.at || out.later, sec = dis.sec || out.ttl, ef = mfx.ef || out.ef;
  const payload = { k: "msg", t: mfx.text };
  if (ef) payload.ef = ef;
  if (at) payload.at = at;
  if (SILENT_RE.test(payload.t)) { payload.t = payload.t.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(payload.t)) { payload.t = payload.t.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !files.length) throw quietError("Write your message after " + text); // (a command alone)
  if (re && !replyGone(s, re)) { payload.re = re.id; replyExp(box, payload); }
  gtMark(payload); // greentext (chat box settings)
  vofOut(s, chId, out, payload); // the tray's "view once" (view-once attachments)
  // (asked again after the preview, which may have been open for a while)
  const check = () => {
    may();
    const noFiles = files.length && attachNo(s, chId), wait = slowLeft(s, chId, t);
    if (noFiles) throw quietError(noFiles);
    if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}`);
    panicCheck(s, chId, payload);
    if (sec) payload.exp = laterBase(payload) + sec * 1000;
    if (at) laterCheck(s, chId, t, payload); // (send later)
    outExp(s, chId, t, { ...payload }); // (what it is about may have disappeared)
  };
  check();
  await sendCheck(s, { payload, files, box, chId, t }); // preview before sending
  check();
  const bad = files.find((a) => a.why); // (it said there that this one can't be sent, so it isn't among them any more)
  if (bad) { out.files = files.filter((a) => !a.why); if (!payload.t && !out.files.length) throw quietError(bad.why); }
  const here = inBox(d);
  if (here === "main") plActSent(payload.t); // (plugins)
  const taken = draftTake(d, raw, out);
  if (!t) setLastTyping(0);
  if (here === "main") S.marker = null;
  // shows right away as "sending"; uploads and the insert carry on in the background (see sendOptimistic)
  sendOptimistic(s, t ? { t } : { chId }, payload, taken.files, { picks: false, back: () => draftGive(d, taken) });
  if (here && !t) markSeen(s, chId);
  if (here === "main") composerExtras(s, curChannel());
}
// ---- an edit that is being saved. The message shows its new words at once, grey until they are saved
const SAVING = new Map(); // message → {t: its new words, done: a promise}
export const editsGoing = () => SAVING.size > 0; // (leaving the page now would lose one: outbox.js)
export const isSaving = (m) => SAVING.has(m);
export const textNow = (m) => { const e = SAVING.get(m); return e ? e.t : m.t; };
async function saveEdit(s, t, chId, m, ev) {
  const before = SAVING.get(m), e = { t: ev.t, done: null };
  const draw = () => { if (t) { if (curThread() === t) scheduleThreadRender(); return; } if (S.current === s.id && s.current === chId && !patchMessage(s, chId, m, "edit")) scheduleRender(); splitChat(s, chId); };
  SAVING.set(m, e); draw();
  e.done = (async () => {
    if (before) await before.done.catch(() => {}); // (one after the other, so the last one stays)
    const was = m.t;
    if (ev.t === was) return;
    if (t) await sendThreadEvent(s, t, ev); else await sendEvent(s, chId, ev);
    // my own app left it out (what I may do here changed while it was on its way), so every app does
    if (m.t === was && !m.deleted) throw quietError("Something changed here while it was on its way");
  })();
  try { await e.done; }
  catch (err) { if (SAVING.get(m) === e) throw err; } // (a newer one is on its way, which has these words or better ones: that says how it went)
  finally { if (SAVING.get(m) === e) { SAVING.delete(m); draw(); } }
}

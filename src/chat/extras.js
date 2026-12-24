import { P } from "../shared/governance.js";
import { anyFiles } from "../shared/messages.js";
import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { asNow, iCan } from "../server/governance.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { composerBlock, composerExtras, fmtUntilShort, myTimeout } from "../server/legacy-claim.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { slowLeft } from "../channels/slowmode.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/age-warning.js";
import { panicNo } from "../server/panic.js";
import { IMPORTANT_RE, SILENT_RE } from "./incoming.js";
import { cur, curChannel } from "../render/render.js";
import { fillText } from "../render/highlight.js";
import { canPostInThread } from "../threads/rules.js";
import { sendOptimistic } from "./delivery.js";
import { prefs } from "../settings/prefs.js";
import { cbChips, cbOut } from "../settings/chatbox.js";
import { DISAPPEAR_RE, disDraw } from "../features/disappearing.js";
import { laterDraw } from "../features/send-later.js";
import { growTa } from "../composer/box.js";
import { BOX, picksDraw, picksNote } from "../composer/boxes.js";
import { EFFECT_RE, mfxShow } from "../features/message-effects.js";
import { slashCommand, slashStarts } from "../composer/slash.js";
import { sgClose } from "../composer/suggest.js";
import { picksOf } from "../composer/drafts.js";

// ---------- messaging extras ----------
// Composer extras (formatting preview, slash commands, drafts), message links, forwarding, polls,
// video embeds, saved messages, the inbox and server-wide search. Hooks into the rest of the app:
//   handleRow / handleThreadRow  msgExtras(...) on every msg, onVote(...) for {k:"vote"}
//   appendMessage                renderMsgExtras(...)
//   messageMenu                  msgMenuExtras(...)
//   fillInline                   msgChip(...) for message links
//   main                         wireMsgExtras() after the message boxes are wired, msgLinkFromHash() at boot
// I can't write in it: it is locked, or not there at all. boxOff says so too, for what would put something in it
const POSTS_ONLY = "Only posts show in this channel"; // (a forum: it has no message box)
export const boxShut = (ta) => ta.disabled || ta.closest("form").hidden;
export const boxOff = (ta) => { const off = boxShut(ta), c = curChannel(); if (off) toast(ta === BOX.main.ta && c && isPostChan(cur(), c.id) ? POSTS_ONLY : "You can't write here"); return off; };

// ---- what else is posted from a message box: a poll, a checklist, an event
// why nothing of mine (a tick in a checklist, a move in a game) would arrive in channel chId, or in its thread t, right now; ""
// when it would. Every app drops what comes in past a lock, so it would stay "sending" for good
export function lockNo(s, t, chId) {
  if (S.servers.get(s.id) !== s) return s.dm ? "That conversation isn't open any more" : "You aren't in that server any more";
  const c = s.channels.get(chId), lock = c ? composerBlock(s, c) : "That channel is gone";
  if (lock) return lock.replace(/^[^\p{L}]+/u, ""); // (without its icon)
  return !t ? "" : t.gone || !(s.thr && s.thr.byId.get(t.id) === t) ? "That thread is gone" : asNow(s, () => canPostInThread(s, t, s.me)) ? "" : "This thread is closed";
}
// the same for a message, also when it would be seen nowhere (in a forum only posts show)
export const postNo = (s, t, chId) => lockNo(s, t, chId) || (t ? "" : isPostChan(s, chId) ? POSTS_ONLY : nsfwBlocked(s, s.channels.get(chId)) ? "This channel is age-restricted: open it first" : "");
// why I can't attach files there, or ""
export const attachNo = (s, chId) => (s.g && s.g.secured && !iCan(s, P.ATTACH, chId) ? "You don't have permission to attach files in this channel" : "");
// the same for a whole message with its files and links, right before it goes to where ({chId} or {t: thread}): it may have waited
// (outbox.js), have failed and be tried again, or been written in a window that was open for a while
export function sendNo(s, { t = null, chId }, payload, attach = []) {
  const ch = t ? t.chId : chId;
  const max = myMaxLen(s, ch);
  return postNo(s, t, ch) || (attach.length || anyFiles(payload) ? attachNo(s, ch) : "") || ((payload.t || "").length > max ? tooLongText(s, max) : "") || panicNo(s, ch, payload);
}
// why I can't react to message m, or vote in it, or ""
export function reactNo(s, m, what = "add reactions") {
  const to = myTimeout(s), chId = m.th ? ((s.thr && s.thr.byId.get(m.th)) || {}).chId : m.vch || s.current;
  return to ? `You're timed out until ${fmtUntilShort(to.until)}` : s.g && s.g.secured && !iCan(s, P.REACT, chId) ? `You can't ${what} in this channel` : "";
}
// the chat of box k as it is now, for a window that posts into it: {s, d: its draft, had: what was picked for the next message there, which counts for what the
// window posts, post(payload), note: a line that says so, word: Post or Schedule}, or null (why not is said then).
// post asks all of it again, for the window may have been open for a while, and throws what is wrong
export function postTarget(k) {
  const { d } = BOX[k], { s, chId, th: t } = d, had = picksOf(d);
  if (!d.key) return null;
  const no = postNo(s, t, chId);
  if (no) { toast(no); return null; }
  return { s, d, had, note: picksNote(had), word: had.later ? "Schedule" : "Post", post: (payload) => {
    const away = BOX[k].d !== d && (t ? (BOX[k].d.key ? "another thread is open now" : "the thread isn't open any more") : "another channel is open now");
    const why = away || postNo(s, t, chId), wait = why ? 0 : slowLeft(s, chId, t);
    if (why || wait) throw Object.assign(quietError(why || `you can post again in ${fmtLeft(wait)} (slowmode)`), { plain: true }); // (plain: "you're timed out" is about me, not about the network)
    sendOptimistic(s, t ? { t } : { chId }, payload, [], { picks: had });
    if (!t) composerExtras(s, curChannel());
  } };
}
// box k says by its look what its words will do: its height, /silent and /important
export function boxLook(k) {
  const { ta } = BOX[k], box = ta.closest(".input-box");
  growTa(ta);
  box.classList.toggle("silent", SILENT_RE.test(ta.value));
  box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  lenCount(k);
}
// another draft is in it, or something of it changed: that, what was picked for the message (⏱ ⏰ ✨), the preview, no open list
export function refreshComposer(k) {
  boxLook(k);
  disDraw(k); laterDraw(k); mfxShow(k);
  picksDraw(k);
  updatePreview(k);
  sgClose(k);
}
// the length counter (long messages): from 90% of my limit "1,834 / 2,000", red when over. The textarea
// takes 2,000 more than the limit, so a paste that's too long shows up as too long instead of being cut.
export function lenCount(k) {
  const { ta, d: { s, chId } } = BOX[k], box = ta.closest(".input-box"), limit = myMaxLen(s, chId);
  if (ta.maxLength !== limit + 2000) ta.maxLength = limit + 2000;
  let el = box.querySelector(".len-count");
  if (!el) { el = mkEl("span", { class: "len-count", "aria-live": "polite" }); ta.after(el); }
  const n = ta.value.length, over = n > limit;
  el.hidden = n < limit * 0.9;
  el.textContent = el.hidden ? "" : `${n.toLocaleString("en")} / ${limit.toLocaleString("en")}`;
  el.title = over ? tooLongText(s, limit) : "";
  el.classList.toggle("over", over);
  box.classList.toggle("too-long", over);
}

// ---- 2. formatting preview: the same renderer as messages, under the typing line. Off by default.
export const mdPreview = { on: store.get("hive-md-preview") === "1" };
export function updatePreview(k) {
  const { ta, form, d, prev: box, btn } = BOX[k];
  if (!box) return; // (the chat beside has none)
  btn.classList.toggle("on", mdPreview.on);
  btn.setAttribute("aria-pressed", String(mdPreview.on));
  btn.title = mdPreview.on ? "Hide the formatting preview" : "Show a formatting preview";
  let text = ta.value.trim();
  if (!d.edit) {
    const r = slashCommand(text, k);
    if (r && r.text != null) text = r.text;
    else if (r) text = ""; // a command (also a wrong one, or a plugin's that isn't on here): nothing to preview
    else if (/^\/[a-z0-9]{0,16}$/i.test(text) && slashStarts(text.slice(1).toLowerCase(), k)) text = ""; // "/ro": a command being typed
  }
  const dm = DISAPPEAR_RE.exec(text);
  if (dm) text = (dm[2] || "").trim();
  const em = EFFECT_RE.exec(text); // (message effects)
  if (em) text = (em[2] || "").trim();
  text = text.replace(SILENT_RE, "").replace(IMPORTANT_RE, "");
  const gt = prefs.chat.gt && /^>/m.test(text); // greentext: always a live preview, so you see how it goes out (chat box settings)
  cbChips();
  if (!(mdPreview.on || gt) || !text || form.hidden) { box.hidden = true; box.textContent = ""; return; }
  const t = mkEl("div", { class: "text" });
  fillText(t, cbOut(text, d.s), { gt: prefs.chat.gt, md: prefs.chat.md, s: d.s });
  t.dataset.es = S.emoji;
  emojify(t);
  box.textContent = "";
  box.append(mkEl("div", { class: "md-preview-label", text: mdPreview.on ? "Preview" : "Greentext preview" }), t);
  box.hidden = false;
}
export function togglePreview() {
  mdPreview.on = !mdPreview.on;
  store.set("hive-md-preview", mdPreview.on ? "1" : "0");
  updatePreview("main"); updatePreview("thread");
}

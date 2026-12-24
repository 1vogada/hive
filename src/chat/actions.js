import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { CLOCK_WRONG, clockMissed, clockWrong, signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { realDelete } from "../protected/deletes.js";
import { quietError } from "../server/role-picker.js";
import { ckBeforeSend } from "../channels/keys.js";
import { saidBy } from "../people/profiles.js";
import { boxFor } from "./incoming.js";
import { updateTitle } from "./notifications.js";
import { snippet } from "./files.js";
import { cur, renderRail, renderSide } from "../render/render.js";
import { chatInFront } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { qrCount } from "../ui/quick-reactions.js";
import { T } from "../threads/rules.js";
import { sendFor } from "../threads/sending.js";
import { setThreadCompose, threadStartEdit, threadStartReply } from "../threads/composer.js";
import { outExp } from "../features/disappearing.js";
import { laterDraw } from "../features/send-later.js";
import { EH_EDIT_NOTE } from "../features/edit-history.js";
import { answerBox, boxOff, lockNo, reactNo } from "./extras.js";
import { inSplit, SP, splitCompose, splitEdit, splitReply } from "../features/split.js";

// ---------- message actions ----------
export async function sendEvent(s, chId, payload) {
  const c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  await ckBeforeSend(s, chId); // private channel: a new key first when one is due
  const body = { ...payload, n: S.name, s: s.me };
  // others draw this message's emoji in my style (unless they chose "always use my emoji style")
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  // ch so tools can find the channel by name; never the server's name (srv), that one is secret
  if (c.plain && (body.k || "msg") === "msg") body.ch = c.name;
  outExp(s, chId, null, body); // disappearing: exp (the channel's timer, a per-message one, or the message it is about)
  // plain JSON, or sealed with the current server key (again with a newer one if the key changes right now),
  // or a private channel's own key
  const signed = await signEvent(s, c.room, body), row = await sendSealed(s, c.room, signed, c.plain ? "plain" : { c: chId });
  await enqueue(s, () => handleRow(s, row, false));
  if (clockMissed(signed, row)) return sendEvent(s, chId, payload);
  rowTaken(s, null, chId, row, signed);
  return row; // (a forum post's thread points at it)
}
// A row that doesn't pass the gate (row-gate.js) counts in nobody's app, in mine neither. Whoever sent one of mine hears that
// instead of "done": a window or a menu can have been open since before I was timed out
export function rowLost(s, id) { const l = (s.lost ||= new Set()); if (l.size > 500) l.clear(); l.add(id); }
export function rowTaken(s, t, chId, row, signed) { if (s.lost && s.lost.has(String(row.id))) throw quietError(lockNo(s, t, chId) || (clockWrong(signed, row) ? CLOCK_WRONG : "you may not do that here")); }

export async function react(s, m, e) {
  const no = reactNo(s, m);
  if (no) return toast(no);
  const who = m.reacts && m.reacts.get(e);
  const on = !(who && (who.has(s.me) || who.has(s.lme)));
  try { await sendFor(s, m, { k: "react", ref: m.id, e, on }); if (on) qrCount(e); } // (quick reactions: My most used)
  catch (err) { if (!err.quiet) console.error(err); toast(fbText(err, "Couldn't react")); }
}

// now: Shift+click in the menu, deleted straight away with no "are you sure?". Resolves true once it's deleted.
export async function deleteMessage(s, m, now = false) {
  const run = () => sendFor(s, m, { k: "del", ref: m.id });
  if (now) {
    try { await run(); }
    catch (err) { if (!err.quiet) console.error(err); toast(fbText(err, "Not deleted")); return false; }
  } else if (!(await confirmBox({ title: "Delete message?", text: snippet(m, 140), ok: "Delete",
    run, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return false;
  // protected server, moderator: gone from the database too (the message, its edits, reactions and pins)
  if (s.g.prot) realDelete(s, m).then((n) => { if (n) toast("Deleted for good: removed from the database"); }).catch((e) => { console.error(e); toast("Hidden, but not removed from the database: " + e.message); });
  if (S.compose && S.compose.id === m.id) setCompose(null);
  if (T.compose && T.compose.id === m.id) setThreadCompose(null);
  if (SP.compose && SP.compose.id === m.id) splitCompose(null);
  return true;
}

export function markUnreadFrom(s, m) {
  const chId = m.vch || s.current, box = boxFor(s, chId);
  const n = box.rows.filter((r) => !r.deleted && r.at >= m.at && r.s !== s.me).length;
  if (!n) return toast("Nothing from others after this");
  s.unread.set(chId, n);
  renderRail(); renderSide(); updateTitle();
  toast(`Marked ${n} as unread`);
}

export function insertMention(name, intoThread = false) {
  const ta = $(intoThread === "split" ? "splitText" : intoThread ? "tText" : "text"); // ("split": the chat beside)
  if (boxOff(ta)) return;
  chatInFront(); // (from the list of members)
  const add = "@" + name + " ";
  const at = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, at);
  ta.value = before + (before && !/\s$/.test(before) ? " " : "") + add + ta.value.slice(ta.selectionEnd ?? at);
  ta.focus();
  ta.dispatchEvent(new Event("input"));
}

export function setCompose(state) {
  S.compose = state;
  laterDraw("main"); // (an edit goes out at once, also with a time set for the next message)
  const bar = $("composeBar"), txt = $("composeBarText");
  if (!state) { bar.hidden = true; return; }
  bar.hidden = false;
  txt.textContent = "";
  const b = document.createElement("b");
  if (state.mode === "reply") { txt.append("Replying to "); b.textContent = state.n; txt.append(b); }
  else { b.textContent = "Editing message"; txt.append(b, cur() && cur().eh ? " · " + EH_EDIT_NOTE : "", " · Esc to cancel"); } // (edit history)
}
export function startReply(m) {
  if (m.local || boxOff(answerBox(m))) return;
  if (m.th) return threadStartReply(m);
  if (inSplit(S.servers.get(SP.sid), m)) return splitReply(m);
  setCompose({ mode: "reply", id: m.id, n: saidBy(cur(), m), x: m.exp || 0 });
  $("text").focus();
}
// can I edit m? It has words of its own, or a picture that can get some: those of a poll, a list or a game are only there for apps that
// don't know it
export const canEdit = (s, m) => m.s === s.me && !m.deleted && !m.local && (!!m.t || m.files.length > 0) && !(m.poll || m.cl || m.game || m.wb || m.dice || m.cr || m.rp);
export function startEdit(m) {
  if (m.local || boxOff(answerBox(m))) return;
  if (m.th) return threadStartEdit(m);
  if (inSplit(S.servers.get(SP.sid), m)) return splitEdit(m);
  setCompose({ mode: "edit", id: m.id, n: m.n, prev: $("text").value });
  const ta = $("text");
  ta.value = m.t;
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
export function cancelCompose() {
  if (!S.compose) return false;
  const ta = $("text");
  if (S.compose.mode === "edit") { ta.value = S.compose.prev || ""; ta.dispatchEvent(new Event("input")); }
  setCompose(null);
  return true;
}

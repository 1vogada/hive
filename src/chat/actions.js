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
import { boxFor } from "./incoming.js";
import { updateTitle } from "./notifications.js";
import { snippet } from "./files.js";
import { renderRail, renderSide } from "../render/render.js";
import { chatInFront } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { qrCount } from "../ui/quick-reactions.js";
import { sendFor } from "../threads/sending.js";
import { outExp } from "../features/disappearing.js";
import { answersIn, BOX, composeEdit, composeReply } from "../composer/boxes.js";
import { boxOff, lockNo, reactNo } from "./extras.js";
import { composeGone } from "../composer/drafts.js";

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
// (why: when it isn't what I may do there now)
export function rowLost(s, id, why = "") { const l = (s.lost ||= new Map()); if (l.size > 500) l.clear(); l.set(id, why); }
export function rowTaken(s, t, chId, row, signed) { const id = String(row.id); if (s.lost && s.lost.has(id)) throw quietError(s.lost.get(id) || lockNo(s, t, chId) || (clockWrong(signed, row) ? CLOCK_WRONG : "you may not do that here")); }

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
  const run = async () => { m.going = true; try { await sendFor(s, m, { k: "del", ref: m.id }); } finally { m.going = false; } };
  if (now) {
    try { await run(); }
    catch (err) { if (!err.quiet) console.error(err); toast(fbText(err, "Not deleted")); return false; }
  } else if (!(await confirmBox({ title: "Delete message?", text: snippet(m, 140), ok: "Delete",
    run, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } }))) return false;
  // protected server, moderator: gone from the database too (the message, its edits, reactions and pins)
  if (s.g.prot) realDelete(s, m).then((n) => { if (n) toast("Deleted for good: removed from the database"); }).catch((e) => { console.error(e); toast("Hidden, but not removed from the database: " + e.message); });
  composeGone(s, (id) => id === m.id);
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

export function startReply(m) { const k = answersIn(m); if (!m.local && !boxOff(BOX[k].ta)) composeReply(k, m); }
// can I edit m? It has words of its own, or a picture that can get some: those of a poll, a list or a game are only there for apps that
// don't know it
export const canEdit = (s, m) => m.s === s.me && !m.deleted && !m.local && (!!m.t || m.files.length > 0) && !(m.poll || m.cl || m.game || m.wb || m.dice || m.cr || m.rp || m.fw); // (forwarded: they are somebody else's words)
export function startEdit(m) { const k = answersIn(m); if (!m.local && !boxOff(BOX[k].ta)) composeEdit(k, m); }

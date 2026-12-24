import { clean } from "../shared/basics.js";
import { THREAD_NAME_MAX } from "../shared/messages.js";
import { rand } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { clockMissed, signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { PACK_KEYS } from "../ui/emoji-packs.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { quietError } from "../server/role-picker.js";
import { ckBeforeSend } from "../channels/keys.js";
import { threadArchived } from "../channels/options.js";
import { saidBy } from "../people/profiles.js";
import { snippet } from "../chat/files.js";
import { ask } from "../ui/dialogs.js";
import { rowTaken, sendEvent } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { canStartThread, mayEditThread, threadOf } from "./rules.js";
import { openThread } from "./panel.js";
import { outExp } from "../features/disappearing.js";
import { msgGone } from "../chat/message-links.js";

// ---- sending
export async function sendThreadEvent(s, t, payload) {
  const c = s.channels.get(t.chId);
  if (!c) throw new Error("no channel");
  await ckBeforeSend(s, t.chId);
  const body = { ...payload, n: S.name, s: s.me };
  if ((body.k || "msg") === "msg") body.es = PACK_KEYS.has(S.emoji) ? S.emoji : "native";
  outExp(s, t.chId, t, body);
  const signed = await signEvent(s, t.room, body);
  const row = await sendSealed(s, t.room, signed, c.plain ? "plain" : { c: t.chId });
  await enqueue(s, () => handleRow(s, row, false));
  if (clockMissed(signed, row)) return sendThreadEvent(s, t, payload);
  rowTaken(s, t, t.chId, row, signed);
  return row;
}
// an event about message m goes where m lives: its thread's room, or the open channel's
export function sendFor(s, m, payload) {
  if (!m.th) return sendEvent(s, m.vch || s.current, payload);
  const t = s.thr && s.thr.byId.get(m.th);
  return t ? sendThreadEvent(s, t, payload) : Promise.reject(new Error("no thread"));
}

// ---- flows
function defaultThreadName(m) {
  let out = "";
  for (const w of (m.t || "").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim().split(" ")) {
    if (!w || (out + " " + w).trim().length > 40) break;
    out = (out + " " + w).trim();
  }
  return out || clean(snippet(m, 40), THREAD_NAME_MAX) || "Thread";
}
export async function startThreadFlow(s, m) {
  if (threadOf(s, m.id)) return openThread(s, threadOf(s, m.id).id);
  const chId = m.vch || s.current;
  if (!chId || !canStartThread(s, chId, s.me)) return;
  if (!(await ensureName())) return;
  const def = defaultThreadName(m);
  const name = await ask({ title: "Start a thread", hint: `On ${saidBy(s, m)}'s message. Its replies go in a side panel.`, value: def, placeholder: "Thread name", ok: "Start thread", max: THREAD_NAME_MAX,
    run: async (n) => {
      if (threadOf(s, m.id)) return; // someone was quicker: open theirs
      const gone = msgGone(s, m);
      if (gone) throw quietError(gone);
      await sendEvent(s, chId, { k: "thread", id: rand(12), ref: m.id, name: clean(n, THREAD_NAME_MAX) || def });
      if (!threadOf(s, m.id)) throw quietError("you can't start threads here");
    }, fb: { busy: "Starting…", done: "Started", fail: "Thread not started" } });
  if (name === null) return;
  const t = threadOf(s, m.id);
  if (t) await openThread(s, t.id);
}
export async function renameThreadFlow(s, t) {
  if (!t || !mayEditThread(s, t)) return;
  await ask({ title: "Rename thread", value: t.name, ok: "Save", max: THREAD_NAME_MAX, run: async (n) => {
    const name = clean(n, THREAD_NAME_MAX);
    if (!name || name === t.name) return;
    await sendEvent(s, t.chId, { k: "thread-name", id: t.id, name });
    if (t.name !== name) throw quietError("you can't rename this thread");
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
export function setThreadClosed(s, t, closed) {
  if (!t || !mayEditThread(s, t) || (t.closed === closed && (closed || !threadArchived(s, t)))) return; // (reopen an archived one: channel features)
  withFeedback(null, async () => {
    await sendEvent(s, t.chId, { k: "thread-state", id: t.id, closed });
    if (t.closed !== closed) throw quietError("you can't " + (closed ? "close" : "reopen") + " this thread");
  }, { done: closed ? "Thread closed. People can still read it" : "Thread reopened", fail: closed ? "Not closed" : "Not reopened" });
}

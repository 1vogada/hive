import { channelSlug, clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { $, DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { dbRpc, demoRows } from "../core/transport.js";
import { S } from "../core/state.js";
import { closeMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmPoints } from "../kit/form.js";
import { createServer } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { boxFor, loadChannel, loadOlder } from "../chat/incoming.js";
import { updateTitle } from "../chat/notifications.js";
import { renderRail, renderSide } from "../render/render.js";
import { renderHead, scheduleRender } from "../render/log.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { cancelCompose } from "../chat/actions.js";
import { joinSecret } from "../chat/flows.js";
import { curThread, T, threadsIn } from "../threads/rules.js";
import { closeThread, renderThreadsBtn, scheduleThreadRender } from "../threads/panel.js";
import { cancelThreadCompose } from "../threads/composer.js";
import { savedChanged, savedMsgs } from "../chat/saved.js";
import { renderInboxBadge } from "../chat/inbox.js";

// ---------- clearing a channel ----------
// A moderator removes every message of a channel at once: Channel settings / the channel's right-click
// menu → "Clear channel…", or /clear in the message box. Both ask first (naming the channel; a big
// channel wants its name typed).
//   {k:"channel-clear", id: channel id, upto: row id}   in the settings log, signed. Allowed for the owner and
//                       anyone with Manage messages in that channel (permsIn with the channel: overrides,
//                       View channel, timeouts count); in a server nobody owns anyone may (signed), like the
//                       disappearing-messages timer there. Never in DMs. Checked in authorize at its row, so a
//                       forged or unauthorized one is ignored by every app, and a reload or a late joiner
//                       replays the same result.
// The cut is min(upto, the event's own row id): upto is the newest row the moderator's Hive had seen, so
// a message that came in meanwhile isn't taken along, and nobody can clear what comes after the event.
// Every row of the channel's room and of its threads' rooms with an id up to the cut is dropped on arrival
// (messages, edits, reactions, pins, votes, thread starts), so are later events about a cleared message
// (p.ref up to the cut), and a thread whose start (or parent message) was cleared goes as a whole, with
// whatever was posted in it later. What was already loaded goes when the event arrives (clearPurge): pins,
// search, the inbox, saved messages, replies ("cleared message"), unread counts. The channel shows
// "#name was cleared by Alice" where the messages were. Messages after the cut show as usual.
// The settings log is sealed with the server key (like every other channel setting), also for a private
// channel: it carries only the channel id and a row id, which every member can see anyway.
// The database: in a protected server the moderator's Hive then deletes the rows for real with its manage
// token (hive_channel_clear, setup-clear.sql; it first pages through the channel's history to learn every
// thread room). Without that SQL, without the manage token on this device, or in a server that isn't
// protected the rows stay as ciphertext and are only hidden; the dialog / a toast says so. Files stay in
// the bucket either way.
export const clearCut = (s, chId) => (s && s.g && s.g.clears && s.g.clears.get(chId)) || 0;
export const clearedId = (s, chId, id) => /^\d{1,18}$/.test(String(id ?? "")) && Number(id) <= clearCut(s, chId);
export const threadCleared = (s, t) => clearedId(s, t.chId, t.startRow) || clearedId(s, t.chId, t.ref);
export const CLR = { sql: null }; // setup-clear.sql: null not known yet, true there, false missing (this session)
const CLEAR_TYPE_AT = 50;  // messages: from here on the dialog wants the channel's name typed
// authorize's part
export function clearWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (typeof m.id !== "string" || !s.channels.has(m.id)) return "no such channel";
  if (!Number.isSafeInteger(m.upto) || m.upto < 1) return "bad clear";
  if (!g.secured) return null; // nobody owns the server: anyone (signed), like the other channel settings there
  if (g.bans.has(actor)) return "banned";
  return permsIn(g, actor, m.id) & P.MANAGE_MESSAGES ? null : "missing Manage messages";
}
// applyGov's part: the cut only ever moves forward
export function clearApply(g, e, actor) {
  const m = e.m, cut = Math.min(m.upto, e.id);
  if (cut > (g.clears.get(m.id) || 0)) g.clears.set(m.id, cut);
  g.clearLog.push({ ch: m.id, id: e.id, at: e.at, by: actor, n: clean(m.n, 30) || "someone", clr: true });
}
// may I clear this channel (the UI)? Same rule as clearWhy, as of now
export const mayClear = (s, chId) => !!s && !!s.g && !s.dm && !s.g.deleted && s.channels.has(chId) && (!s.g.secured || iCan(s, P.MANAGE_MESSAGES, chId));
// what loaded rows the clear takes (after it arrived, or when it was replayed while rows were already in)
export function clearPurge(s) {
  const g = s.g;
  if (!g || !g.clears || !g.clears.size) return;
  const ids = new Set(), boxes = [], threads = [];
  const sweep = (box, chId) => {
    const cut = clearCut(s, chId);
    if (!cut) return false;
    let hit = false;
    for (let i = box.rows.length - 1; i >= 0; i--) {
      const m = box.rows[i];
      if (m.local || !(Number(m.id) <= cut)) continue;
      box.rows.splice(i, 1);
      box.byId.delete(m.id); box.pendingFx.delete(m.id);
      ids.add(m.id); hit = true;
    }
    for (const ref of [...box.pins.keys()]) if (clearedId(s, chId, ref)) { box.pins.delete(ref); hit = true; }
    const lo = box.tFirstId ?? box.firstId;
    if (lo != null && lo <= cut) box.more = false;
    return hit;
  };
  for (const [chId, box] of s.msgs) if (sweep(box, chId)) boxes.push([chId, box]);
  if (s.thr) for (const t of s.thr.byId.values()) {
    if (!clearCut(s, t.chId)) continue;
    if (!t.gone && !t.stub && threadCleared(s, t)) { t.gone = true; t.unread = 0; threads.push(t); }
    if (sweep(t.box, t.chId) || threads.includes(t)) boxes.push([t.chId, t.box]);
  }
  if (!boxes.length) return;
  // unread: never more than what is left
  for (const [chId, box] of boxes) {
    if (!s.msgs.has(chId) || s.msgs.get(chId) !== box) continue;
    const left = box.rows.filter((m) => !m.local && m.s !== s.me).length;
    if ((s.unread.get(chId) || 0) > left) { if (left) s.unread.set(chId, left); else s.unread.delete(chId); }
  }
  // saved messages of this server that were cleared
  const before = savedMsgs.items.length;
  savedMsgs.items = savedMsgs.items.filter((x) => !(x.sv === s.id && clearedId(s, x.ch, x.id)));
  if (savedMsgs.items.length !== before) { savedMsgs.save(); savedChanged(); }
  // what showed or pointed to them
  if (S.compose && ids.has(S.compose.id)) cancelCompose();
  if (T.compose && ids.has(T.compose.id)) cancelThreadCompose();
  const t = curThread();
  if (t && threads.includes(t)) { closeThread(); toast("That thread was cleared"); }
  else if (t && boxes.some(([, b]) => b === t.box)) scheduleThreadRender();
  if (S.current === s.id) {
    if (s.current && boxes.some(([chId]) => chId === s.current)) { scheduleRender(); renderHead(); }
    renderSide(); renderRail(); renderThreadsBtn(s);
  }
  updateTitle();
  renderInboxBadge(); // also redraws an open inbox
  const p = $("mfPanel");
  if (p && p.dataset.kind === "search" && p._run) p._run();
}
// the newest row id I know of in the channel and its threads (the cut I ask for)
function clearUpto(s, chId) {
  let top = 0;
  const box = boxFor(s, chId);
  for (const id of box.seen) top = Math.max(top, Number(id) || 0);
  top = Math.max(top, box.lastId || 0);
  if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === chId) for (const id of t.box.seen) top = Math.max(top, Number(id) || 0);
  return top;
}
// right-click / settings / "/clear": the confirm dialog, then clearChannel
menuAdd("channel", "danger", { id: "clear", name: "Clear channel", short: "Clear", icon: "broom", at: 80, make: ({ s, chId }) => mayClear(s, chId) && { danger: true, hint: "Deletes its messages for everyone", run: () => clearChannelFlow(s, chId) } });
export async function clearChannelFlow(s, chId) {
  closeMenu();
  const c = s && s.channels.get(chId);
  if (!c) return;
  if (s.dm) return toast("Direct messages can't be cleared.");
  if (!mayClear(s, chId)) return toast("Only people with Manage messages in #" + c.name + " can clear it.");
  const box = boxFor(s, chId);
  if (!box.loaded) await loadChannel(s, chId);
  const n = box.rows.filter((m) => !m.local).length, nt = threadsIn(s, chId).length;
  if (!n && !nt && !box.more) return toast(`#${c.name} has no messages to clear.`);
  const where = s.name, auth = s.g.prot && (s.ks.m[s.g.epoch] || s.ks.o);
  const stay = `They stay there, ${c.plain ? "readable with the app's public key" : "encrypted"}`;
  const db = !s.g.prot ? stay + ": this server isn't protected. Every Hive hides them."
    : !auth ? stay + ": this device doesn't have the moderator key. Every Hive hides them."
    : CLR.sql === false ? stay + ", until setup-clear.sql is run. Every Hive hides them."
    : "They are deleted there too.";
  const files = c.plain ? "They weren't encrypted: they stay in the file storage, for whoever has their address." : "Nothing leads to them any more. What stays of them in the file storage is encrypted."; // (the app may only add to it)
  const many = [box.more ? "All of its messages" : n && (n === 1 ? "1 message" : n + " messages"), nt && (nt === 1 ? "1 thread" : nt + " threads")].filter(Boolean).join(" and ");
  const text = `Everything in it goes, for everyone in ${where}. This can't be undone.`, points = () => fmPoints([
    { icon: "trash", tone: "bad", title: "What goes", text: many + ", with pins, reactions and files." }, { icon: "database", title: "In the database", text: db }, { icon: "file", title: "Files", text: files }]);
  const fb = { busy: "Clearing…", done: "Cleared", fail: "Not cleared" };
  const run = () => clearChannel(s, chId);
  if (box.more || n >= CLEAR_TYPE_AT) {
    await ask({ title: `Clear #${c.name}?`, hint: text, label: `Type ${c.name} to confirm`, extra: points(), placeholder: c.name, ok: "Clear channel", max: 40, danger: true, fb,
      run: async (v) => { if (channelSlug(String(v || "").replace(/^#/, ""), "") !== c.name) throw quietError(`type ${c.name} to confirm`); return run(); } });
  } else await confirmBox({ title: `Clear #${c.name}?`, text, extra: points, ok: "Clear channel", run, fb });
}
// the event, then the real delete where the database can do it
// upto: the cut to ask for (encrypting an open channel: the switch's row id); else the newest row I know of
export async function clearChannel(s, chId, { upto: cutAt = 0 } = {}) {
  const c = s.channels.get(chId);
  if (!c) throw quietError("the channel is gone");
  if (!mayClear(s, chId)) throw quietError("you need Manage messages in this channel");
  const auth = s.g.prot ? s.ks.m[s.g.epoch] || s.ks.o : null;
  const tryDb = !!auth && CLR.sql !== false;
  // to delete every thread's rows too, learn every thread of the channel first (the start events are in its history)
  for (let i = 0, box = boxFor(s, chId); tryDb && box.more && i < 30; i++) {
    const was = box.firstId;
    await loadOlder(s, chId);
    if (box.firstId === was) break; // couldn't load (it said so): the threads it knows are all it can delete
  }
  const upto = cutAt || clearUpto(s, chId);
  if (!(upto > clearCut(s, chId))) throw quietError("there's nothing new to clear");
  const row = await sendGov(s, { k: "channel-clear", id: chId, upto });
  const cut = Math.min(upto, Number(row.id));
  if (!s.g.prot) return "Cleared";
  if (!auth) { toast(`#${c.name} is cleared for everyone. This device doesn't have the moderator key, so the rows stay in the database.`); return "Cleared"; }
  if (CLR.sql === false) { clearNoSql(c); return "Cleared"; }
  try {
    const rooms = [c.room, ...(s.thr ? [...s.thr.byId.values()].filter((t) => t.chId === chId).map((t) => t.room) : [])];
    let total = 0;
    for (let i = 0; i < rooms.length; i += 200) {
      for (let k = 0; k < 40; k++) { // 5000 rows per call
        const r = await dbRpc("hive_channel_clear", { p_server: s.pid, p_auth: auth, p_rooms: rooms.slice(i, i + 200), p_upto: cut });
        CLR.sql = true;
        total += (r && r.deleted) || 0;
        if (!r || !r.more) break;
      }
    }
    console.info(`clear #${c.name}: ${total} rows deleted from the database`);
  } catch (e) {
    if (["PGRST202", "42883"].includes(e.code) || /could not find the function/i.test(e.message || "")) { CLR.sql = false; clearNoSql(c); }
    else { console.error(e); toast(`#${c.name} is cleared for everyone, but deleting it from the database failed: ${fbText(e, "")}`); }
  }
  return "Cleared";
}
function clearNoSql(c) {
  toast(`#${c.name} is cleared for everyone, but only hidden: run setup-clear.sql so cleared messages are deleted from the database too.`);
}
// demo stand-in for setup-clear.sql (demoServerRpc's case); localStorage "hive-demo-noclear" = "1" acts as if it wasn't run
export async function demoChannelClear(db, a, srv, mayManage) {
  if (store.get("hive-demo-noclear")) throw Object.assign(new Error("Could not find the function public.hive_channel_clear in the schema cache"), { code: "PGRST202" });
  const v = srv(a.p_server);
  if (!(await mayManage(v, a.p_auth))) { const e = new Error("You don't have the moderator key of this server."); e.code = "P0001"; throw e; }
  const rooms = new Set(a.p_rooms || []), upto = Number(a.p_upto);
  if (!rooms.size || rooms.size > 200 || !(upto >= 1)) { const e = new Error("Bad call."); e.code = "P0001"; throw e; }
  const all = demoRows(a.p_server), keep = all.filter((r) => !(rooms.has(r.room) && Number(r.id) <= upto));
  store.set("hive-demo-rows-" + a.p_server, JSON.stringify(keep));
  return { deleted: all.length - keep.length, more: false };
}

if (DEMO) window.hiveClear = { CLR, clearCut, clearedId, clearPurge, clearChannelFlow, clearChannel, mayClear, createServer, joinSecret }; // test handle

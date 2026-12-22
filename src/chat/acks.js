import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { S } from "../core/state.js";
import { sealLive, unsealLive } from "../protected/keys.js";
import { canSee } from "../channels/private.js";
import { boxFor } from "./incoming.js";
import { catchUp } from "../server/settings-logs.js";
import { cur } from "../render/render.js";
import { phoneLayout } from "../render/panes.js";
import { renderStatus } from "../render/members.js";
import { catchUpThreads, curThread, T } from "../threads/rules.js";
import { ackQ, deliveryOf, lastMine, readSent, receipts, receiptsMode, refreshDelivery } from "./delivery.js";
import { obFlush } from "./outbox.js";
import { seenAck, seenCovers, seenNote, seenReack, seenTime } from "./seen-heads.js";
import { voEver, voSeenBy, voSeenQueue } from "../features/view-once.js";
import { splitView } from "../features/split.js";

// ---- acks
// Debug log for receipts and seen heads, on a real device: localStorage["hive-debug-receipts"] = "1" in the console
// (no reload needed; "0" or removing it turns it off). Logs what was read and why (focused or on screen long
// enough), what went out (or was dropped while the socket was down), what came in, and the socket's state.
function rxDebug() { try { return localStorage.getItem("hive-debug-receipts") === "1"; } catch { return false; } }
function rxLog(s, ...a) {
  if (!rxDebug()) return;
  const show = (x) => (Array.isArray(x) ? "[" + x.slice(0, 20).join(", ") + (x.length > 20 ? ", … " + x.length : "") + "]" : x);
  console.log("[receipts]", new Date().toISOString().slice(11, 23), s ? (s.name || s.id.slice(0, 8)) : "", ...a.map(show));
}
// the realtime channel's state. Back (SUBSCRIBED): rows I missed (catchUp), acks others sent while I was away
// (askAcks), and my own receipts once more (seenReack): acks sent while the channel wasn't joined, or into a
// half-dead socket before its heartbeat noticed, went nowhere, and readSent keeps a read message from being
// acked a second time on its own, so without this the other side's head stayed where it was
export function connStatus(s, st) {
  s.status = st;
  rxLog(s, "socket", st);
  if (st === "SUBSCRIBED") { s.subAt = Date.now(); obFlush(s); catchUp(s); catchUpThreads(s); if (s.ready) { askAcks(s); seenReack(s, 1000, 300); } }
  renderStatus();
}
// at: when I read it (a read ack carries the times in `ts`, next to `ids`; seen heads show them).
// Read acks go out after ACK_READ_MS (heads should move within about 2 s of the message showing), delivered ones
// are batched for ACK_DLV_MS; one broadcast per kind per batch, never more than a few a second.
const ACK_READ_MS = 500, ACK_DLV_MS = 1500;
export function queueAck(s, id, kind, at = Date.now()) {
  if (!s.conn || !s.conn.ack) return;
  if (kind === "read" && receiptsMode(s) !== "read") return; // privacy: no read acks unless the server is set to it
  let q = ackQ.get(s.id);
  if (!q) { q = { delivered: new Set(), read: new Set(), at: new Map(), timer: 0, due: 0 }; ackQ.set(s.id, q); }
  q[kind].add(String(id));
  if (kind === "read") q.at.set(String(id), at);
  const due = Date.now() + (kind === "read" ? ACK_READ_MS : ACK_DLV_MS);
  if (!q.timer || q.due > due) { clearTimeout(q.timer); q.due = due; q.timer = setTimeout(() => flushAcks(s), due - Date.now()); }
}
async function flushAcks(s) {
  const q = ackQ.get(s.id);
  ackQ.delete(s.id);
  if (!q || S.servers.get(s.id) !== s) return;
  for (const k of ["delivered", "read"]) {
    if (!q[k].size || (k === "read" && receiptsMode(s) !== "read")) continue;
    const all = [...q[k]].slice(-1000); // 200 per broadcast (what an app takes from one), the newest last
    for (let i = 0; i < all.length; i += 200) try {
      const ids = all.slice(i, i + 200);
      const sl = await sealLive(s, "ack:" + s.id, { k, s: s.me, n: S.name || "someone", ids, ...(k === "read" ? { ts: ids.map((id) => q.at.get(id) || 0) } : {}) });
      if (!sl) { rxLog(s, "ack not sent: no current key", k, ids); continue; }
      const out = s.conn.ack(sl.iv, sl.ct) !== false;
      rxLog(s, out ? "ack sent" : "ack DROPPED (socket not joined; sent again when it's back)", k, ids);
    } catch (e) { console.error(e); }
  }
}
// a signed edit/delete/reaction/vote row by uid (row id rid) in this channel or thread: their app had it up to
// there, so my messages before it reached them (deliveryOf)
export function fxNote(box, uid, rid, n) {
  const id = Number(rid);
  if (typeof uid !== "string" || !uid || !(id > 0)) return;
  const o = (box.fxBy ||= new Map()).get(uid);
  if (!o || o.id < id) box.fxBy.set(uid, { id, n: clean(n, 30) });
}
// the newest message of each other person in a box: a delivered ack for these tells every sender's app that
// it reached me (also older apps, which only look for an ack of their own last message's id)
function dlvLatest(s, box) {
  const out = [], who = new Set();
  for (let i = box.rows.length - 1; i >= 0 && out.length < 100; i--) {
    const r = box.rows[i];
    if (r.local || r.deleted || r.s === s.me || who.has(r.s) || !/^\d{1,18}$/.test(r.id)) continue;
    who.add(r.s); out.push(r.id);
  }
  return out;
}
// delivered acks for what a box holds: after its history loaded (live rows are acked as they arrive), and
// again when someone comes online or asks (seenReack)
export function ackLoaded(s, box, chId) {
  if (!chId || !canSee(s, chId)) return;
  for (const id of dlvLatest(s, box)) queueAck(s, id, "delivered");
}
// My app may have missed acks: the socket was down (a phone asleep, a network switch) while others' apps sent
// them, and a reconnect doesn't change presence, so nobody re-sends on their own. Ask: {k:"want", s} on the ack
// channel; newer apps answer with seenReack, older ones ignore it (no ids). At most every 15 s per server.
const ACKASK = new Map();
export async function askAcks(s) {
  if (!s.conn || !s.conn.ack || Date.now() - (ACKASK.get(s.id) || 0) < 15000) return;
  try {
    const sl = await sealLive(s, "ack:" + s.id, { k: "want", s: s.me });
    if (sl) { ACKASK.set(s.id, Date.now()); s.conn.ack(sl.iv, sl.ct); }
  } catch (e) { console.error(e); }
}
// back to the tab (phones): ask again when my last message in what's on screen still waits for its receipt
function askAcksIfWaiting() {
  const s = cur();
  if (!s || !s.ready || document.hidden) return;
  const waiting = (box) => { const m = box && lastMine(s, box); return !!m && !m.vo && !seenCovers(s, box, m) && (receiptsMode(s) === "read" || deliveryOf(s, box, m).kind === "sent"); };
  const t = curThread();
  if ((s.current && waiting(boxFor(s, s.current))) || (t && T.s === s && waiting(t.box))) askAcks(s);
}
export async function onAck(s, p) {
  let a;
  try { a = await unsealLive(s, "ack:" + s.id, p.iv, p.ct); } catch (e) { rxLog(s, "ack ignored:", e && e.message); return; }
  if (!a || typeof a.s !== "string" || a.s === s.me) return;
  rxLog(s, "ack in", a.k, "from", clean(a.n, 30), a.ids || "");
  if (a.k === "want") { seenReack(s, 3000); return; } // someone missed acks: how far I've got, again
  if (!Array.isArray(a.ids)) return;
  const read = a.k === "read";
  a.ids.slice(0, 200).forEach((raw, i) => {
    if (typeof raw !== "string" && typeof raw !== "number") return;
    const id = String(raw);
    let got = receipts.get(id);
    if (!got) { got = new Map(); receipts.set(id, got); }
    const prev = got.get(a.s);
    got.set(a.s, { n: clean(a.n, 30) || "someone", read: read || !!(prev && prev.read) });
    if (read) seenAck(s, a.s, id, seenTime(a.ts, i), clean(a.n, 30)); // seen heads (kept even while the server's settings are still loading; drawn only in "read" servers)
  });
  while (receipts.size > 5000) receipts.delete(receipts.keys().next().value);
  refreshDelivery();
}
// Read acks ("read" servers only): messages from others that are on screen in a visible tab. Focused: at once.
// Visible but not focused (another window has the keyboard, a second monitor; a minimised or fully covered
// window is "hidden" and never counts): once the message has been on screen READ_DWELL ms without a break, the
// way Messenger and Instagram count what's on screen. A message below the fold or scrolled past never counts.
// The same scan marks view-once messages as seen (voSeenQueue: a durable, signed "seen" row per batch), and that
// keeps the stricter rule: only in a focused window (the seen row starts the message's countdown and can't be
// taken back); a view-once message gets no read ack before that either, so its head and its "seen by" line agree.
const READ_DWELL = 2000;
export const RX = { dwell: new Map(), dwellT: 0, soonT: 0, told: 0 }; // dwell: message id -> since when it's on screen, unfocused
export function scanReads() {
  if (document.hidden) { RX.dwell.clear(); return; }
  const focused = document.hasFocus(), now = Date.now();
  const s = cur(), sv = splitView(); // sv: the chat beside
  if (!s && !sv) return;
  const still = new Map(), got = [];
  let wait = Infinity;
  const scan = (s, log, box, chId, t) => {
    const rm = receiptsMode(s) === "read", vo = focused && voEver(s); // vo: messages sent while the mode was on may be here
    if (!rm && !vo) return;
    const r = log.getBoundingClientRect();
    if (log.hidden || !r.height) return;
    for (const el of log.querySelectorAll(".msg")) {
      const e = el.getBoundingClientRect();
      if (e.bottom < r.top || e.top > r.bottom) continue;
      const m = box.byId.get(el.dataset.id);
      if (!m || m.local || m.s === s.me) continue;
      if (vo && m.vo && !m.vf && !voSeenBy(box, m.id, s.me)) voSeenQueue(s, box, m, chId, t); // (view-once attachments: opened, not seen)
      if (!rm || readSent.has(m.id) || (m.vo && !focused)) continue;
      if (!focused) {
        const since = RX.dwell.get(m.id) || now;
        still.set(m.id, since);
        if (now - since < READ_DWELL) { wait = Math.min(wait, since + READ_DWELL - now); continue; }
      }
      readSent.add(m.id);
      queueAck(s, m.id, "read");
      seenNote(s, t ? "t:" + t.id : chId, s.me, m.id, Date.now(), ""); // how far I've read: sent again when someone comes online
      got.push(m.id);
    }
  };
  const t = curThread();
  const paneOpen = s && t && T.s === s && !$("threadPane").hidden;
  if (s && s.current && !(paneOpen && phoneLayout())) scan(s, $("log"), boxFor(s, s.current), s.current, null); // on a phone the panel covers the chat
  if (sv) scan(sv.s, sv.log, sv.box, sv.chId, null);
  if (paneOpen) scan(s, $("threadLog"), t.box, t.chId, t);
  RX.dwell = still; // only what stayed on screen keeps its time
  if (wait < Infinity) { clearTimeout(RX.dwellT); RX.dwellT = setTimeout(scanReads, wait + 30); }
  if (got.length) rxLog(s || sv.s, "read", got, focused ? "(focused)" : "(visible, not focused, on screen " + READ_DWELL / 1000 + " s)");
  else if (still.size && !RX.told) rxLog(s || sv.s, "on screen, not focused: counts as read after", READ_DWELL, "ms", [...still.keys()]);
  RX.told = still.size;
  if (readSent.size > 10000) readSent.clear();
}
// a message was just drawn: look for what's on screen now, not at the next 2 s tick
export function readSoon() { clearTimeout(RX.soonT); RX.soonT = setTimeout(scanReads, 150); }
export function wireReceipts() {
  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = setTimeout(scanReads, 400); };
  window.addEventListener("blur", soon); // focused → not focused: what's on screen starts its dwell
  $("log").addEventListener("scroll", soon, { passive: true });
  $("threadLog").addEventListener("scroll", soon, { passive: true });
  window.addEventListener("focus", soon);
  document.addEventListener("visibilitychange", soon);
  document.addEventListener("visibilitychange", () => setTimeout(askAcksIfWaiting, 1000)); // after a phone's socket is back
  setInterval(scanReads, 2000); // picks up new messages and channel switches
}

import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { store } from "../core/helpers.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { enqueue } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { slowExemptAt } from "../channels/slowmode.js";
import { boxFor, loadChannel, readForward } from "./incoming.js";
import { loadThread } from "../threads/rules.js";
import { deliverLocal, drawLocal, dropLocal, localMsg } from "./delivery.js";
import { expTrack, nowSrv } from "../features/disappearing.js";

// ---------- send when back online ----------
// A message that can't reach the server stays in the log as "waiting" (m.state "queued") and goes out by itself once
// the internet is back, in the order it was written; what I write after it in the same place waits behind it.
// - Kept in localStorage (OUTBOX_KEY, cleartext like drafts), so it survives closing Hive. Files are too big for that:
//   a message whose files aren't uploaded yet waits only while this tab is open (obUnsaved asks before leaving).
// - Before each try the rows I missed are read first (obSync). A try whose answer got lost may have arrived after all:
//   its row carries the same nonce `cn` and turns the waiting copy into the real message (adoptLocal), so nothing is
//   sent twice. Two tabs never send the same one at once (a Web Lock per message).
// - It is signed and sealed when it goes out, so with the key of that moment. A disappearing message's time starts then.
// - Too many at once for the database (obBrake): the rest keeps waiting and goes on by itself.
// - A channel whose key nobody has handed me yet (I just joined) is waited for the same way (m.obKey). handleRowInner
//   tries again as soon as it is here.
// - Anything else than no connection (no permission, too long, ...) is "Couldn't send" with Retry, as always.
// Slowmode is kept: the next one waits for it. Scheduled messages (/later) don't wait here, they say that they failed.
const OUTBOX_KEY = "hive-outbox"; // [{sv, me, ch, th, at, left, p}] (in the wipe lists of account/resets.js)
const OUTBOX_MAX = 200, OUTBOX_DAYS = 30, OB_TRIES = [4000, 8000, 15000, 30000, 60000];
const obList = () => { const l = store.json(OUTBOX_KEY, []); return Array.isArray(l) ? l.filter((e) => e && e.p && typeof e.p.cn === "string") : []; };
const obSave = (l) => { try { if (l.length) store.set(OUTBOX_KEY, JSON.stringify(l)); else store.del(OUTBOX_KEY); return true; } catch { return false; } };
// the network, not a refusal
export function obNetErr(e) {
  const m = String((e && (e.message || e.error)) || e || "");
  return /failed to fetch|fetch failed|networkerror|network ?error|network request|network connection|load failed|reach the server|timed? ?out|offline|err_internet|HTTP 5\d\d/i.test(m);
}
// the database's brake (setup-hardening-2.sql: 15 messages in 10 seconds, 60 a minute from one network): a pile of waiting
// ones goes on after a break
export const obBrake = (e) => !!e && (e.hint === "hive-rate" || /too many messages/i.test(String(e.message || "")));
const obBox = (s, m) => (m.send.where.t ? m.send.where.t.box : boxFor(s, m.send.where.chId));
const obChan = (m) => (m.send.where.t ? m.send.where.t.chId : m.send.where.chId);
const obWaiting = (box) => (box.local ? [...box.local.values()].filter((m) => m.state === "queued") : []);
// what I wrote before it and is still waiting in the same place
export const obBehind = (s, m) => (m.obGo ? null : obWaiting(obBox(s, m)).find((x) => x !== m));

// it waits: kept, drawn, tried again later. key: for the channel's key, not for the internet
export function obPark(s, m, key = false) {
  const { where, payload, attach } = m.send;
  m.state = "queued"; m.error = ""; m.obKey = key;
  if (m.obLeft === undefined) m.obLeft = payload.exp > 0 ? Math.max(60000, payload.exp - nowSrv()) : 0;
  if (m.obLeft) m.exp = 0; // it doesn't disappear while it waits
  m.obFiles = !!attach.length && !payload.f && !payload.vf;
  if (!m.obFiles) {
    const l = obList();
    if (!l.some((e) => e.p.cn === m.cn)) l.push({ sv: s.id, me: s.me, ch: obChan(m), th: where.t ? where.t.id : null, at: m.at, left: m.obLeft, p: payload });
    m.obKept = l.length <= OUTBOX_MAX && obSave(l);
  }
  drawLocal(s, m, false);
  obRetry(s, obBox(s, m));
}
export function obDone(cn) {
  if (!store.get(OUTBOX_KEY)) return;
  const l = obList(), left = l.filter((e) => e.p.cn !== cn);
  if (left.length !== l.length) obSave(left);
}
function obRetry(s, box, ms = 0) {
  clearTimeout(box.obTimer);
  if (!ms) { ms = OB_TRIES[Math.min(box.obTries || 0, OB_TRIES.length - 1)]; box.obTries = (box.obTries || 0) + 1; }
  box.obTimer = setTimeout(() => obRun(s, box), ms);
}
// what I missed in that place, so a message that did get through is recognised; throws without a connection
async function obSync(s, box, m) {
  const t = m.send.where.t, chId = obChan(m);
  if (!box.loaded) { if (navigator.onLine === false) throw new Error("offline"); await (t ? loadThread(s, t) : loadChannel(s, chId)); }
  await enqueue(s, () => {});
  const last = t ? box.tLastId : box.lastId;
  if (last == null) { if (t && box.loaded) return; throw new Error("offline"); } // (a thread nobody has written in yet has no last row)
  await readForward(s, t ? t.room : s.channels.get(chId).room, last, true);
}
function obSlowLeft(s, box, chId) {
  const c = chanOf(s.g, chId);
  if (!c || !c.slow || slowExemptAt(s.g, s.me, chId)) return 0;
  for (let i = box.rows.length - 1; i >= 0; i--) { const r = box.rows[i]; if (r.s === s.me && !r.local) return Math.max(0, Date.parse(r.at) - CLOCK.off + c.slow * 1000 + 500 - Date.now()); }
  return 0;
}
const obLocked = (cn, fn) => (navigator.locks ? navigator.locks.request("hive-outbox-" + cn, fn) : fn());
async function obRun(s, box) {
  clearTimeout(box.obTimer);
  if (box.obBusy) return;
  box.obBusy = true;
  try {
    for (let m; (m = obWaiting(box)[0]);) {
      if (S.servers.get(s.id) !== s || !s.ready) return;
      await obLocked(m.cn, async () => {
        await obSync(s, box, m);
        if (!m.local || m.state !== "queued") return; // it was there already, or I deleted it
        if (m.obKept && !obList().some((e) => e.p.cn === m.cn)) return dropLocal(s, m); // deleted in another tab
        if (!iCan(s, P.SEND, obChan(m))) { obDone(m.cn); m.state = "failed"; m.error = "You can't write here any more"; return drawLocal(s, m, false); }
        const wait = obSlowLeft(s, box, obChan(m));
        if (wait) { m.obSlow = wait; return; }
        if (m.obLeft) { m.send.payload.exp = m.exp = nowSrv() + m.obLeft; expTrack(m.exp); }
        m.state = "sending"; m.obGo = true;
        drawLocal(s, m, false);
        try { await deliverLocal(s, m); } finally { m.obGo = false; }
        if (m.state === "failed") obDone(m.cn);
      });
      if (m.obSlow) { obRetry(s, box, m.obSlow); m.obSlow = 0; return; }
      if (m.local && m.state === "queued") return; // still no connection (obPark set the next try)
      box.obTries = 0;
    }
  } catch (e) {
    if (!obNetErr(e)) console.error(e);
    obRetry(s, box);
  } finally { box.obBusy = false; }
}
// messages from an earlier visit, or another tab: back into their logs
function obRestore(s) {
  const l = obList(), old = Date.now() - OUTBOX_DAYS * 86400e3, keep = l.filter((e) => Date.parse(e.at) > old);
  if (keep.length !== l.length) obSave(keep);
  for (const e of keep) {
    if (e.sv !== s.id || e.me !== s.me || !s.channels.has(e.ch)) continue;
    const t = e.th ? s.thr && s.thr.byId.get(e.th) : null;
    if (e.th && !t) continue; // the thread isn't known (yet)
    const box = t ? t.box : boxFor(s, e.ch);
    if (box.local && box.local.has(e.p.cn)) continue;
    if (box.cns && box.cns.has(e.p.cn)) { obDone(e.p.cn); continue; } // it got through
    const m = localMsg(s, t ? { t } : { chId: e.ch }, e.p, []);
    Object.assign(m, { state: "queued", at: e.at, obLeft: e.left || 0, obKept: true, exp: e.left ? 0 : m.exp });
    drawLocal(s, m, false);
  }
}
export function obFlush(s, soon = true) {
  if (!s.ready) return;
  obRestore(s);
  const boxes = [...s.msgs.values(), ...(s.thr ? [...s.thr.byId.values()].map((t) => t.box) : [])];
  for (const box of boxes) if (obWaiting(box).length && (soon || !box.obTimer)) { box.obTries = 0; obRun(s, box); }
}
export const obNow = (s, m) => obRun(s, obBox(s, m));
// a row of mine came in: its nonce, so a kept copy isn't restored next to it
export function obSeen(box, cn) {
  if (typeof cn !== "string") return;
  (box.cns ||= new Set()).add(cn);
  if (box.cns.size > 1000) box.cns.delete(box.cns.values().next().value);
}
const obUnsaved = () => [...S.servers.values()].some((s) => [...s.msgs.values(), ...(s.thr ? [...s.thr.byId.values()].map((t) => t.box) : [])].some((b) => obWaiting(b).some((m) => m.obFiles)));
export function wireOutbox() {
  window.addEventListener("online", () => setTimeout(() => { for (const s of S.servers.values()) obFlush(s); }, 300 + Math.random() * 500));
  window.addEventListener("beforeunload", (e) => { if (obUnsaved()) e.preventDefault(); }); // files wait only as long as this tab
  setInterval(() => { if (store.get(OUTBOX_KEY)) for (const s of S.servers.values()) obFlush(s, false); }, 30000);
}

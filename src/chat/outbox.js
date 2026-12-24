import { rowPlain } from "../shared/messages.js";
import { slowFor } from "../shared/rows.js";
import { store, userKey } from "../core/helpers.js";
import { plainUnzip } from "../core/crypto.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { enqueue } from "../server/lifecycle.js";
import { openRow } from "../protected/keys.js";
import { boxFor, loadChannel, readForward } from "./incoming.js";
import { readMeta } from "../server/settings-logs.js";
import { editsGoing } from "./sending.js";
import { loadThread } from "../threads/rules.js";
import { chatGone, deliverLocal, drawLocal, dropLocal, filesHere, localMsg, loseLocal } from "./delivery.js";
import { nowSrv } from "../features/disappearing.js";
import { goneToast } from "../composer/boxes.js";
import { sendNo } from "./extras.js";

// ---------- what hasn't gone out yet ----------
// A message that can't reach the server stays in the log as "waiting" (m.state "queued") and goes out by itself once
// the internet is back, in the order it was written; what I write after it in the same place waits behind it. Also a
// scheduled one (/later).
// - Kept in localStorage (OUTBOX_KEY, cleartext like drafts), so it survives closing Hive. So does one that is red ("failed", bad:
//   why), and one that was on its way when the page was left (obLeaving). Files are too big for that: a message whose files aren't
//   uploaded yet is only here as long as this tab is (obUnsaved asks before leaving), and then its words are kept, in red.
// - Before each try the rows I missed are read first (obSync). A try whose answer got lost may have arrived after all:
//   its row carries the same nonce `cn` and turns the waiting copy into the real message (adoptLocal), so nothing is
//   sent twice. Two tabs never send the same one at once (a Web Lock per message), and what is deleted in one goes from
//   the others too (OUTBOX_GONE).
// - It is signed and sealed when it goes out, so with the key of that moment. A disappearing message's time starts then.
// - Too many at once for the database (obBrake): the rest keeps waiting and goes on by itself.
// - A channel whose key nobody has handed me yet (I just joined) is waited for the same way (m.obFor "key"). handleRowInner
//   tries again as soon as it is here.
// - Slowmode is kept, also a thread's and the panic button's: the next one waits for it (m.obFor "slow").
// - Anything else than that (no permission, too long, a thread closed meanwhile, ...) is "Couldn't send" with Retry, as always.
const OUTBOX_KEY = "hive-outbox"; // [{sv, me, ch, th, at, left, p, tr: tried last at, fly: it was on its way, bad: {t, own, less}}] (in the wipe lists of account/resets.js)
const OUTBOX_GONE = "hive-outbox-gone"; // [cn]: the last ones that were deleted by hand
const OUTBOX_MAX = 200, OUTBOX_DAYS = 30, OB_TRIES = [4000, 8000, 15000, 30000, 60000];
const obList = () => { const l = store.json(OUTBOX_KEY, []); return Array.isArray(l) ? l.filter((e) => e && e.p && typeof e.p.cn === "string") : []; };
const obSave = (l) => { try { if (l.length) store.set(OUTBOX_KEY, JSON.stringify(l)); else store.del(OUTBOX_KEY); return true; } catch { return false; } };
const obTrashed = () => { const l = store.json(OUTBOX_GONE, []); return Array.isArray(l) ? l : []; };
export function obTrash(cn) { store.set(OUTBOX_GONE, JSON.stringify([...obTrashed().slice(-49), cn])); }
// the network, not a refusal (those say it themselves: "You're timed out until 9:41" is none of the network's)
export function obNetErr(e) {
  if (e && (e.quiet || e.plain)) return false;
  if (e && Number(e.status || e.statusCode) >= 500) return true;
  const m = String((e && (e.message || e.error)) || e || "");
  return /failed to fetch|fetch failed|networkerror|network ?error|network request|network connection|\bload failed|reach the server|timed? ?out|offline|err_internet|HTTP 5\d\d/i.test(m); // (not "Upload failed")
}
// the database's brake (setup-hardening-2.sql: 15 messages in 10 seconds, 60 a minute from one network): a pile of waiting
// ones goes on after a break
export const obBrake = (e) => !!e && (e.hint === "hive-rate" || /too many messages/i.test(String(e.message || "")));
const obBox = (s, m) => (m.send.where.t ? m.send.where.t.box : boxFor(s, m.send.where.chId));
const obChan = (m) => (m.send.where.t ? m.send.where.t.chId : m.send.where.chId);
const obWaiting = (box) => (box.local ? [...box.local.values()].filter((m) => m.state === "queued") : []);
// what I wrote before it and is still waiting in the same place
export const obBehind = (s, m) => (m.obGo ? null : obWaiting(obBox(s, m)).find((x) => x !== m));
// my messages in server s that aren't out, whatever they wait for: all, or those in channel chId (with its threads), or in thread th (its id)
export const unsentIn = (s, chId = null, th = null) => [...(th ? [] : s.msgs), ...(s.thr ? [...s.thr.byId.values()].filter((t) => !th || t.id === th).map((t) => [t.chId, t.box]) : [])]
  .filter(([id]) => !chId || id === chId).flatMap(([, { local }]) => (local ? [...local.values()] : []));

// it waits: kept, drawn, tried again later. what: for the channel's key ("key") or its turn ("slow"), not for the internet
export function obPark(s, m, what = "") {
  Object.assign(m, { state: "queued", error: "", obFor: what, exp: 0, run: null });
  obKeep(s, m);
  drawLocal(s, m);
  obRetry(s, obBox(s, m));
}
// it is still there after a reload, when that is possible: it waits then, or is red. left: its files stay behind, so what is left of it is
export function obKeep(s, m, left = null) {
  const { where: { t = null }, payload, left: ms } = m.send, bad = left || (m.state === "failed" ? { t: m.error, own: m.own, less: m.less } : undefined);
  if ((filesHere(m) && !left) || S.servers.get(s.id) !== s) { obDone(m.cn); m.obKept = false; return; } // (nor of a server I have left)
  const l = obList(), e = { sv: s.id, me: s.me, ch: obChan(m), th: t ? t.id : null, at: m.at, left: ms, p: left ? { ...payload, vo1: undefined } : payload, tr: m.tried, fly: m.state === "sending", bad }, i = l.findIndex((x) => x.p.cn === m.cn);
  if (i < 0) l.push(e); else l[i] = e;
  m.obKept = l.length <= OUTBOX_MAX && obSave(l);
}
// what all that wait in that place wait for now
function obSay(s, box, what) { for (const m of obWaiting(box)) if (m.obFor !== what) { m.obFor = what; drawLocal(s, m); } }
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
  const room = t ? t.room : s.channels.get(chId).room, first = box.rows.find((r) => !r.local);
  await readForward(s, room, last, true);
  if (m.local && m.tried && box.more && (!first || Date.parse(first.at) > m.tried) && await obThere(s, m, room, chId)) { obSeen(box, m.cn); dropLocal(s, m); }
}
// it was tried in an earlier visit, and what came since then isn't all loaded: did it get there? (Up to a page of rows from that moment on)
async function obThere(s, m, room, chId) {
  const from = await s.conn.idAt(room, new Date(m.tried - 30e3).toISOString()), c = s.channels.get(chId);
  for (const r of from ? await s.conn.history(room, { afterId: from - 1 }) : []) {
    const o = rowPlain(c, r.id) ? { p: await plainUnzip(JSON.parse(r.ct)).catch(() => null) } : await openRow(s, room, r, chId);
    if (o && o.p && o.p.cn === m.cn && o.p.s === s.me) return true;
  }
  return false;
}
// how long slowmode still holds it back: sooner, every app would leave it out (slowDrop)
export function obSlowLeft(s, m) {
  const box = obBox(s, m), sl = slowFor(s.g, s.me, obChan(m), !!m.send.where.t);
  for (let i = box.rows.length - 1; sl && i >= 0; i--) { const r = box.rows[i]; if (r.s === s.me && !r.local) return Math.max(0, Date.parse(r.at) - CLOCK.off + sl * 1000 + 500 - Date.now()); }
  return 0;
}
// govChanged's hook: a channel or a thread may be gone, with messages of mine in it that aren't out yet
export function obGone(s) { for (const m of unsentIn(s)) if (m.state !== "sending" && chatGone(s, m)) loseLocal(s, m, m.th ? "That thread is gone" : "That channel is gone", true); }
export const obLocked = (cn, fn) => (navigator.locks ? navigator.locks.request("hive-outbox-" + cn, fn) : fn());
async function obRun(s, box) {
  clearTimeout(box.obTimer);
  if (box.obBusy) return;
  box.obBusy = true;
  try {
    if (obWaiting(box).length) await readMeta(s, true); // (what I may do here can have changed while I was away)
    for (let m; (m = obWaiting(box)[0]);) {
      if (S.servers.get(s.id) !== s || !s.ready) return;
      let wait = m.fly ? m.tried + 5000 - nowSrv() : 0;
      if (wait > 0) return obRetry(s, box, wait); // (the page was left while it was on its way, a moment ago: it may still get there)
      await obLocked(m.cn, async () => {
        if (m.local && s.channels.has(obChan(m))) await obSync(s, box, m);
        if (!m.local || m.state !== "queued") return; // it was there already (another tab sent it), or I deleted it
        if (obTrashed().includes(m.cn)) return dropLocal(s, m); // deleted in another tab
        const { where, payload, attach } = m.send, no = sendNo(s, where, payload, attach); // (allowed when I wrote it, maybe not any more)
        if (no) return loseLocal(s, m, no, true); // (it waited, and can't go any more)
        if ((wait = obSlowLeft(s, m))) return;
        m.state = "sending"; m.obGo = true;
        drawLocal(s, m);
        try { await deliverLocal(s, m); } finally { m.obGo = false; }
      });
      if (wait) { obSay(s, box, "slow"); return obRetry(s, box, Math.min(wait, 60000)); } // (looked at every minute: it may be lifted)
      if (m.local && m.state === "queued") return obSay(s, box, m.obFor); // still no connection, or no key (obPark set the next try)
      box.obTries = 0;
    }
  } catch (e) {
    if (obNetErr(e)) obSay(s, box, ""); else console.error(e);
    obRetry(s, box);
  } finally { box.obBusy = false; }
}
// messages from an earlier visit, or another tab: back into their logs
function obRestore(s) {
  const l = obList(), old = Date.now() - OUTBOX_DAYS * 86400e3, keep = l.filter((e) => Date.parse(e.at) > old);
  if (keep.length !== l.length) obSave(keep);
  const trashed = obTrashed();
  for (const e of keep) {
    if (e.sv !== s.id || e.me !== s.me) continue;
    if (trashed.includes(e.p.cn) || (e.fly && e.tr && !e.p.at && e.p.exp <= nowSrv())) { obDone(e.p.cn); continue; } // (deleted in another tab. Or it most likely got there, and would have disappeared by now)
    if (!s.channels.has(e.ch)) { if (s.metaRead) { obDone(e.p.cn); goneToast("Your message wasn't sent. That channel is gone", e.p.t || ""); } continue; }
    const t = e.th ? s.thr && s.thr.byId.get(e.th) : null;
    if (e.th && !t) continue; // the thread isn't known (yet)
    const box = t ? t.box : boxFor(s, e.ch);
    if (box.local && box.local.has(e.p.cn)) continue;
    if (box.cns && box.cns.has(e.p.cn)) { obDone(e.p.cn); continue; } // it got through
    const m = localMsg(s, t ? { t } : { chId: e.ch }, e.p, [], e.left || 0), { bad } = e;
    Object.assign(m, { at: e.at, obKept: true, tried: e.tr, fly: e.fly }, bad ? { state: "failed", error: String(bad.t || ""), own: !!bad.own, less: bad.less } : { state: "queued", obFor: "" });
    drawLocal(s, m);
  }
}
// I'm not in that server any more (left, kicked, banned): what waited there doesn't go out when I come back one day
export function obLeft(s) { const l = obList(), left = l.filter((e) => e.sv !== s.id); if (left.length !== l.length) obSave(left); }
export function obFlush(s, soon = true) {
  if (!s.ready) return;
  obRestore(s);
  obGone(s);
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
// ---- the page is left
const everyUnsent = () => [...S.servers.values()].flatMap((s) => unsentIn(s).map((m) => [s, m]));
// something of mine would be lost: files, an edit that is being saved, more than there is room for
const obUnsaved = () => editsGoing() || everyUnsent().some(([, m]) => filesHere(m) || (m.state !== "sending" && !m.obKept));
// what is on its way waits, for the next visit to see whether it got there. Of what goes with files that aren't up the words stay
const FILES_LEFT = "Its files weren't up yet when Hive was closed, so they are gone";
function obLeaving() {
  for (const [s, m] of everyUnsent()) {
    if (!filesHere(m)) { if (m.state === "sending") obKeep(s, m); } else if (m.t.trim()) obKeep(s, m, { t: FILES_LEFT, own: true, less: m.send.attach.length });
  }
}
// another tab deleted some
function obHeard(e) {
  if (e.storageArea !== localStorage || e.key !== userKey(OUTBOX_GONE)) return;
  const gone = new Set(obTrashed());
  for (const [s, m] of everyUnsent()) if (gone.has(m.cn) && m.state !== "sending") dropLocal(s, m);
}
export function wireOutbox() {
  window.addEventListener("online", () => setTimeout(() => { for (const s of S.servers.values()) obFlush(s); }, 300 + Math.random() * 500));
  window.addEventListener("beforeunload", (e) => { if (obUnsaved()) e.preventDefault(); });
  window.addEventListener("pagehide", obLeaving);
  window.addEventListener("storage", obHeard);
  setInterval(() => { if (store.get(OUTBOX_KEY)) for (const s of S.servers.values()) obFlush(s, false); }, 30000);
}

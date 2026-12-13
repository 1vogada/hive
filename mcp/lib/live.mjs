import { sharedSocket } from "../realtime.mjs";
import { HEX64 } from "../../src/shared/keys.js";
import { fail, log, UserError } from "./core.mjs";
import { brake, rest, ROW, ts } from "./db.mjs";
import { nowSrv } from "./identity.mjs";
import { metaReplaySoon } from "./meta.mjs";
import { label, resetAsked, shortId } from "./servers.mjs";

// ---------- live rows (Supabase Realtime) ----------
// Instead of asking the database "anything new?" every few seconds, a process subscribes per server to Realtime's
// postgres_changes INSERTs on public.messages with the filter server=eq.<id> (and server=eq.<pid> for a protected
// server's rows), like app.js supabaseConn does, on the process's one socket (./realtime.mjs) under its own topic
// "hive-rows:<server id>" (the app's "hive:" topic carries presence and typing, which this doesn't need). The anon
// role may select every row (setup.sql "read messages"), so each event carries the whole row: it is used as it is,
// with no request. The rows land in a per-server buffer (feed.rows), the settings log rows also in srv.metaRows.
//
// Completeness: rows from the buffer are complete from feed.cover on, for as long as the subscription stays up
// (feed.period counts its live periods). A wait whose cursor is older than that (its first wait in this process, or
// after a reconnect, or after an event that came without its row) reads once from the database since its cursor,
// AFTER the subscription went live: every row is then either in that answer or in a later event.
//
// Waiting is promises, not a loop of requests: a wait parks a resolver in feed.waiters; the Realtime INSERT handler
// (feedRow -> feedAdd -> feedWake) resolves it, so does the subscription going live / down, its timeout, the due time
// of a send-later message it knows (one setTimeout for that time), or its AbortSignal.
const FEED_ROWS = 1000;            // rows kept per server
const CATCH_LIMIT = 500;           // rows per catch-up read
const FEED_IDLE_MS = 30 * 60e3;    // a subscription no wait used for this long is closed (unless kept: bots, presence)
// a created_at as PostgREST or Realtime write it -> "YYYY-MM-DDTHH:MM:SS.ffffffZ" (UTC, microseconds), comparable as text
export function tsNorm(t) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(String(t ?? "").trim());
  if (!m) { const x = Date.parse(t); return Number.isFinite(x) ? new Date(x).toISOString().replace(/Z$/, "000Z") : null; }
  let off = (m[4] || "Z").toUpperCase();
  if (/^[+-]\d{2}$/.test(off)) off += ":00"; else if (/^[+-]\d{4}$/.test(off)) off = off.slice(0, 3) + ":" + off.slice(3);
  const base = Date.parse(m[1] + "T" + m[2] + off);
  if (!Number.isFinite(base)) return null;
  return new Date(base).toISOString().slice(0, 19) + "." + (m[3] || "").padEnd(6, "0").slice(0, 6) + "Z";
}
// a key back in PostgREST's form ("…+00:00"), so it compares with created_at values the way they come from reads
export const tsOut = (k) => (k ? k.replace(/Z$/, "+00:00") : k);
export const realtimeSocket = (ctx) => sharedSocket({ url: ctx.sb.url, apikey: ctx.sb.key, log, holdUntil: () => (brake ? brake.until : 0) });
// the server's subscription (made on first use). keep: never closed for being idle (a bot's servers)
export function feedOf(ctx, srv, { keep = false } = {}) {
  let f = srv.feed;
  if (f && !f.closed) { f.usedAt = Date.now(); if (keep && !f.keep) { f.keep = true; feedIdle(srv, f); } return f; }
  let sock;
  try { sock = realtimeSocket(ctx); } catch (e) { fail("Live updates need Node 22 or newer (its built-in WebSocket): " + e.message); }
  f = srv.feed = { ctx, sock, ch: null, live: false, period: 0, everLive: false, rows: new Map(), cover: null, coverPeriod: -1, trimmed: "",
    holes: 0, waiters: new Set(), usedAt: Date.now(), waiting: 0, keep, closed: false, idleTimer: null };
  f.ch = sock.channel("hive-rows:" + srv.id, { pg: [...new Set([srv.id, srv.pid])].map((x) => "server=eq." + x), label: "rows " + shortId(srv) });
  f.ch.onState((st) => {
    if (st === "live") {
      f.live = true; f.period++;
      if (f.everLive) resetAsked.delete(ctx.path); // reconnected: the Hive reset count is asked once more, on the next tool call
      f.everLive = true;
    } else if (st === "down") f.live = false;
    feedWake(f);
  });
  f.ch.onRow((rec, errs) => feedRow(srv, f, rec, errs));
  feedIdle(srv, f);
  return f;
}
function feedIdle(srv, f) {
  clearTimeout(f.idleTimer);
  if (f.keep || f.closed) return;
  f.idleTimer = setTimeout(() => {
    if (f.closed || f.keep) return;
    if (f.waiting || Date.now() - f.usedAt < FEED_IDLE_MS - 1000) return feedIdle(srv, f);
    f.closed = true; f.live = false; f.ch.leave(); feedWake(f);
    if (srv.feed === f) srv.feed = null;
    log(`live updates for ${label(srv)} closed (no wait for ${Math.round(FEED_IDLE_MS / 60e3)} min)`);
  }, FEED_IDLE_MS);
  if (f.idleTimer.unref) f.idleTimer.unref();
}
// an event's record -> the row as PostgREST gives it, or null when it isn't complete (then the waits read it)
function rowOf(rec, srv) {
  if (!rec || typeof rec !== "object") return null;
  const id = rec.id;
  if (!(typeof id === "number" ? Number.isSafeInteger(id) && id > 0 : /^\d{1,18}$/.test(String(id ?? "")))) return null;
  if ((rec.server !== srv.id && rec.server !== srv.pid) || !HEX64.test(rec.room || "")) return null;
  if (typeof rec.iv !== "string" || !rec.iv || typeof rec.ct !== "string" || !rec.ct || !tsNorm(rec.created_at)) return null;
  // created_at as PostgREST writes it (UTC "+00:00", 6 digits), so rows from events and from reads sort alike as text
  return { id: Number(id), server: rec.server, room: rec.room, iv: rec.iv, ct: rec.ct, created_at: tsOut(tsNorm(rec.created_at)) };
}
function feedRow(srv, f, rec, errs) {
  const row = errs ? null : rowOf(rec, srv);
  if (!row) { f.holes++; feedWake(f); return; } // without its row (too big for Realtime, or an error): the waits read once
  feedAdd(srv, f, [row], f.live && srv.metaPeriod === f.period);
}
// rows from events or a catch-up read; metaLive: the settings log is complete up to here, so its last id may move on
function feedAdd(srv, f, rows, metaLive = false) {
  let meta = false;
  for (const r of rows) {
    const id = String(r.id);
    if (r.room === srv.metaRoom && !srv.metaRows.has(id)) {
      srv.metaRows.set(id, r); srv.metaDirty = srv.metaSave = meta = true;
      if (metaLive && Number(r.id) > srv.metaLastId) srv.metaLastId = Number(r.id);
    }
    if (!f.rows.has(id)) f.rows.set(id, { row: r, key: tsNorm(r.created_at) || "" });
  }
  if (f.rows.size > FEED_ROWS) {
    const all = [...f.rows].sort((a, b) => (a[1].key < b[1].key ? -1 : a[1].key > b[1].key ? 1 : Number(a[0]) - Number(b[0])));
    for (const [id, x] of all.slice(0, f.rows.size - FEED_ROWS)) { f.rows.delete(id); if (x.key > f.trimmed) f.trimmed = x.key; }
  }
  if (meta) metaReplaySoon(f.ctx, srv); // wakes the waits when done
  feedWake(f);
}
// seq counts wakes, so a wait that was busy (decoding, a read) when one came doesn't sleep through it
export function feedWake(f) { f.seq = (f.seq || 0) + 1; const w = [...f.waiters]; f.waiters.clear(); for (const ok of w) ok(); }
// a promise the next event (a row, the subscription going live or down) resolves, or ms, or the signal
export function feedNext(f, ms, signal) {
  return new Promise((ok, no) => {
    if (signal?.aborted) { no(new Error("cancelled")); return; }
    let t = null;
    const done = (fn, x) => { clearTimeout(t); f.waiters.delete(wake); signal?.removeEventListener("abort", onAbort); fn(x); };
    const wake = () => done(ok, "event"), onAbort = () => done(no, new Error("cancelled"));
    f.waiters.add(wake);
    if (Number.isFinite(ms)) t = setTimeout(() => done(ok, "timer"), Math.max(0, ms));
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
// after the first row of a burst: wait until no row came for ms (at most 4 × ms), then hand them out together
export const SETTLE_MS = 250;
export async function feedSettle(f, ms, signal) {
  const end = Date.now() + ms * 4;
  for (;;) {
    const n = f.rows.size, left = Math.min(ms, end - Date.now());
    if (left <= 0) return;
    await feedNext(f, left, signal);
    if (f.rows.size === n) return;
  }
}
// are the buffer's rows newer than k (a tsNorm key) complete?
export const feedCovers = (f, k) => f.live && f.coverPeriod === f.period && f.cover != null && k >= f.cover && k >= f.trimmed;
// one read since the cursor (the whole server: the settings log's rows come with it); made while live, it makes the
// buffer complete from there on
export async function feedCatchUp(ctx, srv, f, k, signal) {
  const period = f.period, live = f.live;
  const rows = await rest(ctx, `server=in.(${srv.id},${srv.pid})&${ROW}&created_at=gt.${ts(k)}&order=created_at.asc,id.asc&limit=${CATCH_LIMIT}`, { signal });
  feedAdd(srv, f, rows, false);
  if (live && f.live && f.period === period && rows.length < CATCH_LIMIT) {
    if (f.coverPeriod !== period || f.cover == null || k < f.cover) { f.cover = k; f.coverPeriod = period; }
  }
  return rows.length;
}
// the buffer's rows in scope (room, or the whole server) newer than k, oldest first
export function feedAfter(f, k, room = null) {
  const out = [];
  for (const x of f.rows.values()) if (x.key > k && (!room || x.row.room === room)) out.push(x);
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : Number(a.row.id) - Number(b.row.id)));
}
// the newest key in scope the buffer knows, when it is complete (else null): "newer than now" without a request
export function feedNewest(f, room = null) {
  if (!(f.live && f.coverPeriod === f.period && f.cover != null)) return null;
  let k = f.cover > f.trimmed ? f.cover : f.trimmed;
  for (const x of f.rows.values()) if (x.key > k && (!room || x.row.room === room)) k = x.key;
  return k;
}
// the error a wait gives when the subscription can't come up: no polling instead; the bots wait until retryAt
export function feedDownError(f) {
  const e = f.sock.lastError, at = f.sock.nextTryAt > Date.now() ? f.sock.nextTryAt : Date.now() + 30e3;
  const err = new UserError(`No live connection to the Hive database (Realtime: ${e ? e.why : "not connected yet"}${e && e.limited ? "; the project is over a limit" : ""}).`
    + (brake && Date.now() < brake.until ? " " + brake.text : "")
    + ` Waiting doesn't ask the database every few seconds instead. The connection is tried again at ${new Date(at).toISOString().slice(11, 19)} UTC; call again after that.`);
  err.retryAt = at; err.realtime = true;
  return err;
}
// send later: ms until the next held message in scope is due (Infinity: none)
export function laterNext(srv, ch) {
  let t = Infinity;
  for (const x of (srv.later || new Map()).values()) if (!ch || x.room === ch.room) t = Math.min(t, x.at);
  return t === Infinity ? Infinity : Math.max(0, t - nowSrv()) + 20; // (+20 ms: timers may fire a little early)
}

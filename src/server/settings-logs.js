import { cfg, DEMO, MAX_PAGES, PAGE } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { enqueue } from "./lifecycle.js";
import { handleRow } from "./governance.js";
import { rosterSync } from "./rekey.js";
import { keyPrepass } from "../protected/wraps.js";
import { lobbyCatchUp, protSoon } from "../protected/invite-dialog.js";
import { readForward } from "../chat/incoming.js";
import { loadAgain } from "../chat/loading.js";
import { readSync } from "../chat/read-markers.js";
import { resetSeen } from "../account/resets.js";

// ---------- the settings logs, kept in this browser ----------
// Every load read every server's (and DM's) whole settings log again, though it only grows. Its rows are kept in
// IndexedDB "hive-meta" (one record per settings room: the database's rows as they are, sealed, no keys), and the
// first read of a load asks only for rows above the highest kept id. Tied to the Hive reset count (resetSeen) and
// the database URL; a reset deletes it (resetWipe). Not in the demo. Any trouble with it: the log is read whole.
const MCACHE = { db: null };
function mcacheDb() {
  if (DEMO || !window.indexedDB) return Promise.resolve(null);
  if (!MCACHE.db) MCACHE.db = new Promise((ok) => {
    try {
      const rq = indexedDB.open("hive-meta", 1);
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore("logs", { keyPath: "room" }); } catch {} };
      rq.onsuccess = () => ok(rq.result);
      rq.onerror = rq.onblocked = () => ok(null);
    } catch { ok(null); }
  });
  return MCACHE.db;
}
async function mcacheGet(room) {
  const db = await mcacheDb();
  if (!db) return null;
  return new Promise((ok) => {
    try {
      const rq = db.transaction("logs").objectStore("logs").get(room);
      rq.onsuccess = () => { const v = rq.result; ok(v && v.epoch === resetSeen() && v.url === cfg.supabaseUrl && Array.isArray(v.rows) ? v.rows : null); };
      rq.onerror = () => ok(null);
    } catch { ok(null); }
  });
}
async function mcachePut(room, rows) {
  const db = await mcacheDb();
  if (!db) return;
  const keep = rows.filter((r) => r && r.room === room).map((r) => ({ id: r.id, server: r.server, room: r.room, iv: r.iv, ct: r.ct, created_at: r.created_at }));
  try { db.transaction("logs", "readwrite").objectStore("logs").put({ room, epoch: resetSeen(), url: cfg.supabaseUrl, rows: keep }); } catch {}
}

// The server's settings log (name, channels, categories). Rows that don't decrypt are junk and get skipped.
// The first read (addServer) takes every row first and finds my keys in them (protected servers), so
// the replay doesn't have to wait for a key that sits in a later row.
export async function readMeta(s, live) {
  let last = s.metaLastId || 0, capped = false;
  if (!live && !s.ready) {
    const all = [];
    capped = true;
    // kept from an earlier load (mcacheGet): only the rows above them come from the database
    const kept = last ? null : await mcacheGet(s.metaRoom).catch(() => null);
    if (kept) for (const r of kept) { if (r && /^\d+$/.test(String(r.id))) { last = Math.max(last, Number(r.id)); all.push(r); } }
    const had = all.length;
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await s.conn.history(s.metaRoom, { afterId: last });
      for (const r of rows) { last = Math.max(last, Number(r.id)); all.push(r); }
      if (rows.length < PAGE) { capped = false; break; }
    }
    if (!capped && (all.length > had || !kept)) mcachePut(s.metaRoom, all).catch(() => {});
    await keyPrepass(s, all);
    await enqueue(s, async () => { for (const r of all) { try { await handleRow(s, r, false); } catch (e) { console.error(e); } } });
  } else ({ last, capped } = await readForward(s, s.metaRoom, s.metaLastId, live));
  s.metaLastId = last;
  if (!capped) s.metaRead = true; // (rosterNext: not before the whole log was read)
  if (capped && !s.metaCapped) {
    s.metaCapped = true;
    console.warn("settings log of", s.id, "has more than", MAX_PAGES * PAGE, "rows, reading the rest later");
    toast(`"${s.name}" has a flooded settings log. Stopped after ${MAX_PAGES * PAGE} rows, the rest loads later`);
  }
}

// Picks up anything missed while the socket was down (phones sleep a lot).
// Goes by row id, not created_at: a row may carry a created_at up to a minute ahead.
// The cursors only move here and in the history loads, never on live rows, so a live row
// that arrives right after a reconnect can't make catch-up skip the rows before it.
export async function catchUp(s) {
  if (!s.ready || s.catching) return;
  s.catching = true;
  s.caughtAt = Date.now(); // (catchUpDue)
  try {
    // read on another device while this one slept: no unread, no notification. (While Hive starts no chat is loaded yet, and the start
    // asks for that itself: twice would hold it up, one waits for the other)
    if ([...s.msgs.values()].some((box) => box.lastId != null)) await readSync.fresh();
    await readMeta(s, true);
    for (const [chId, box] of s.msgs) {
      if (box.lastId == null || !s.channels.has(chId)) continue; // not loaded (yet)
      box.lastId = (await readForward(s, s.channels.get(chId).room, box.lastId, true)).last;
    }
    loadAgain(s);
  } catch (e) { console.error(e); }
  finally { s.catching = false; }
  if (s.rosterTry) s.rosterTry.at = 0; // my name or profile that couldn't be posted meanwhile: now
  rosterSync(s);
  if (s.g.prot) lobbyCatchUp(s).then(() => protSoon(s)); // join requests and knocks from while I was away
}

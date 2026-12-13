import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readJsonFile } from "./config.mjs";
import { log, META_FRESH_MS } from "./core.mjs";
import { rest, ROW } from "./db.mjs";
import { replayMeta } from "./keys.mjs";
import { feedWake } from "./live.mjs";

// ---------- the settings log on disk ----------
// Every new MCP process (each Claude Code session starts one, bots start their own) read every configured
// server's whole settings log before its first answer. Its rows are kept in a file instead, next to the config
// (".hive-mcp-cache", one file per database and settings room), and only rows above the highest cached id are
// asked for. The rows are the database's rows as they are (sealed: anyone with the public key can download them),
// no keys; it is tied to the Hive reset count (metaEpoch).
// HIVE_MCP_META_CACHE=0 turns it off.
const META_CACHE = process.env.HIVE_MCP_META_CACHE !== "0";
function metaCachePath(ctx, srv) {
  const h = createHash("sha256").update(ctx.sb.url + "|" + srv.metaRoom).digest("hex").slice(0, 32);
  return join(dirname(ctx.path), ".hive-mcp-cache", h + ".json");
}
// the Hive reset count the config has dealt with: a cache from before a reset is never used (a link used again
// after a reset would otherwise bring the deleted server's settings back)
const metaEpoch = (ctx) => (ctx.conf && Number.isInteger(ctx.conf.resetEpoch) ? ctx.conf.resetEpoch : 0);
function metaCacheLoad(ctx, srv) {
  if (!META_CACHE || !ctx.path) return;
  let c = null;
  try { c = readJsonFile(metaCachePath(ctx, srv)); } catch { return; } // a broken file: read the log from the database
  if (!c || c.v !== 1 || c.url !== ctx.sb.url || c.room !== srv.metaRoom || c.epoch !== metaEpoch(ctx) || !Array.isArray(c.rows)) return;
  for (const r of c.rows) {
    if (!r || r.room !== srv.metaRoom || !/^\d+$/.test(String(r.id)) || typeof r.iv !== "string" || typeof r.ct !== "string") continue;
    if (Number(r.id) > srv.metaLastId) srv.metaLastId = Number(r.id);
    srv.metaRows.set(String(r.id), r);
  }
}
function metaCacheSave(ctx, srv) {
  if (!META_CACHE || !ctx.path) return;
  try {
    const path = metaCachePath(ctx, srv);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = path + ".tmp-" + process.pid;
    const rows = [...srv.metaRows.values()].sort((a, b) => Number(a.id) - Number(b.id));
    writeFileSync(tmp, JSON.stringify({ v: 1, url: ctx.sb.url, room: srv.metaRoom, epoch: metaEpoch(ctx), rows }), { mode: 0o600 });
    renameSync(tmp, path);
  } catch (e) { log("couldn't save the settings log cache:", e.message); }
}

// meta log (server name, channels, governance), loaded incrementally by row id (like app.js): the whole
// log, oldest id first, so junk rows can't push the real events out of a window, and a forward-dated
// created_at can't hide the rows after it. At most 50 pages per call.
// While the server's Realtime subscription is live and the log was read once since it (re)connected (metaCovered),
// every new settings row arrives as an event (feedAdd) and is replayed from there: no request at all, however often
// tools ask. force: read the database anyway (after this process's own writes, a stale key).
const metaCovered = (srv) => !!srv.feed && srv.feed.live && srv.metaPeriod === srv.feed.period;
export async function refreshMeta(ctx, srv, { force = false, signal } = {}) {
  const f = srv.feed;
  if (!force && srv.metaAt && metaCovered(srv)) { f.usedAt = Date.now(); await metaReplaySoon(ctx, srv); return srv; }
  if (!force && srv.metaAt && Date.now() - srv.metaAt < META_FRESH_MS) return srv;
  if (!force && srv.metaAt && f && !f.closed && !f.live) return srv; // subscribed but the socket is down: no polling; read again once it is back
  const livePeriod = f && f.live ? f.period : -1; // live before the read: whatever comes after it arrives as an event
  if (!srv.metaAt && !srv.metaLastId) metaCacheLoad(ctx, srv); // first read in this process: from the file, then what's newer
  for (let page = 0; page < 50; page++) {
    const q = `room=eq.${srv.metaRoom}&${ROW}&id=gt.${srv.metaLastId}&order=id.asc&limit=1000`;
    const rows = await rest(ctx, q, { signal });
    for (const r of rows) {
      if (Number(r.id) > srv.metaLastId) srv.metaLastId = Number(r.id);
      if (!srv.metaRows.has(String(r.id))) { srv.metaRows.set(String(r.id), r); srv.metaDirty = srv.metaSave = true; }
    }
    if (rows.length < 1000) break;
  }
  if (!srv.metaAt) srv.metaDirty = true;
  await metaReplaySoon(ctx, srv);
  srv.metaAt = Date.now();
  if (livePeriod >= 0 && f.live && f.period === livePeriod) srv.metaPeriod = livePeriod;
  return srv;
}
// replays the settings log when rows were added (by a read or by Realtime events), one replay at a time per server
export function metaReplaySoon(ctx, srv) {
  srv.metaQ = (srv.metaQ || Promise.resolve()).then(async () => {
    if (!srv.metaDirty) return;
    srv.metaDirty = false;
    await replayMeta(srv);
    if (srv.metaSave) { srv.metaSave = false; metaCacheSave(ctx, srv); }
    if (srv.feed) feedWake(srv.feed); // waits look again: a decision on a proposal, a clear, bot settings
  }).catch((e) => log("couldn't replay the settings log:", (e && e.message) || e));
  return srv.metaQ;
}

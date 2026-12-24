import { BUCKET } from "../shared/basics.js";
import { cfg, DEMO, HISTORY, PAGE } from "./constants.js";
import { b64u, store, toast, unb64u } from "./helpers.js";
import { presencePace } from "./pace.js";
import { BIG_BUCKET } from "../account/trusted.js";
import { demoDb, demoServerRpc } from "../protected/deletes.js";
import { renderStatus } from "../render/members.js";
import { demoDisMissing, EXP_MAX, withExpiry } from "../features/disappearing.js";

// ---------- transport ----------
// One connection per server. Handlers: row(row), presence([{key,iv,ct}]), typing({iv,ct}), ack({iv,ct}), call({iv,ct}), status(s)
// history(room, {afterId}) returns up to PAGE rows with a higher id, oldest id first;
// history(room, {beforeId}) / history(room) the newest HISTORY rows (below beforeId), oldest id first.
let sbClient = null;
// one Supabase client for everything (chat and accounts), made on first use. Its requests go through netFetch (the
// brake below); its realtime socket reconnects less often the longer it keeps failing (netReconnectMs).
export function getSb() {
  if (!sbClient) {
    sbClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: netFetch },
      realtime: { reconnectAfterMs: netReconnectMs },
    });
  }
  return sbClient;
}
// the database functions of the other setup files (setup-disappearing.sql, setup-viewonce.sql, setup-clear.sql,
// setup-block.sql; demo: demoServerRpc), their errors as they come. Not serverRpc: it takes a missing function for a
// missing setup-servers.sql
export async function dbRpc(fn, args) {
  if (DEMO) return demoServerRpc(fn, args);
  let data, error, status;
  try { ({ data, error, status } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String((e && e.message) || e) }; }
  if (error) { const { message, code, hint } = dbErr(error, status); throw Object.assign(new Error(message || "Something went wrong."), { code, hint: hint || "", status }); }
  return data;
}
// what went wrong with a request, with the status of the answer. Of a server that is down that says it all: its words are a web page then
export function dbErr(error, status) {
  if (status >= 500 && !error.code) error.message = `The server isn't answering right now (HTTP ${status}). Try again in a moment`;
  return Object.assign(error, { status });
}
const dbRows = ({ data, error, status }) => { if (error) throw dbErr(error, status); return data; };

// ---------- the database's brake ----------
// Some answers are about the whole Supabase project, not one request: 402 (restricted, e.g. over its egress quota),
// 429 (too many requests), 503 (paused or overloaded) and a refused API key (401/403 that says so). Asking again
// right away only adds to what the project counts, so every request of this tab then stops for a while (NET_BRAKE_MS,
// or a 429's Retry-After) and fails at once without going out; the status line says so, and a toast tells it once.
const NET_BRAKE_MS = { 402: 15 * 60e3, 429: 60e3, 503: 30e3, key: 15 * 60e3 };
const NET = { until: 0, status: 0, text: "", told: 0 };
export const netBraked = () => Date.now() < NET.until;
export function netBrakeText() {
  return NET.text + " Hive stops asking it until " + new Date(NET.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ".";
}
export async function netFetch(input, init) {
  const url = typeof input === "string" ? input : (input && input.url) || "";
  const ours = !!cfg.supabaseUrl && url.startsWith(cfg.supabaseUrl);
  if (ours && netBraked()) return netPause();
  const r = await fetch(input, init);
  return ours && await netBrakeNote(r) ? netPause() : r;
}
// the answer to every request while it lasts, also to the one it began with: the same status, a clear message
const netPause = () => new Response(JSON.stringify({ message: netBrakeText(), code: "hive-brake", hint: "hive-brake" }), { status: NET.status, headers: { "Content-Type": "application/json" } });
// is r one of those answers? Then the pause begins
async function netBrakeNote(r) {
  const st = r.status;
  if (st !== 401 && st !== 402 && st !== 403 && st !== 429 && st !== 503) return false;
  let body = "";
  try { body = await r.clone().text(); } catch {}
  // a refused row (row-level security) or an expired session token (the client refreshes it): that request only.
  // Only a refused API key pauses everything.
  if ((st === 401 || st === 403) && !/api.?key/i.test(body)) return false;
  let ms = st === 402 ? NET_BRAKE_MS[402] : st === 429 ? NET_BRAKE_MS[429] : st === 503 ? NET_BRAKE_MS[503] : NET_BRAKE_MS.key;
  const ra = Number(r.headers.get("retry-after"));
  if (st === 429 && ra > 0) ms = Math.min(15 * 60e3, ra * 1000);
  const was = netBraked();
  NET.until = Date.now() + ms; NET.status = st;
  clearTimeout(NET.timer);
  NET.timer = setTimeout(() => { try { renderStatus(); } catch {} }, ms + 500); // the status line once it's over
  NET.text = st === 402 ? "The Hive database is over its plan's limits" + (/egress/i.test(body) ? " (egress quota)" : "") + "."
    : st === 429 ? "The Hive database says too many requests."
    : st === 503 ? "The Hive database is unavailable right now."
    : "The Hive database refused the app's key.";
  console.warn("[hive] database brake:", st, body.slice(0, 200));
  if (!was) {
    try { renderStatus(); } catch {}
    if (Date.now() - NET.told > 10 * 60e3) { NET.told = Date.now(); try { toast(netBrakeText(), { ms: 9000 }); } catch {} }
  }
  return true;
}
// realtime reconnects: quick at first (a phone waking up), then further apart while it keeps failing, and not before a
// brake ends
function netReconnectMs(tries) {
  const base = [1000, 2000, 5000, 10000, 30000][tries - 1] || 60000;
  return netBraked() ? Math.max(base, NET.until - Date.now()) : base;
}
// pid: the server's id as a protected server (its rows there arrive too, see "protected servers").
// Rows carry their server column, so a protected server can tell its gated rows from anything
// added directly under another id into the same rooms.
const ROW_COLS = "id,server,room,iv,ct,created_at";
export function supabaseConn(serverId, me, h, pid = null) {
  const sb = getSb();
  let tracked = null, live = false;
  const pace = presencePace((st) => { if (live) (st ? ch.track(st) : ch.untrack()).catch(() => {}); }); // (too many at once and the channel is closed)
  const ch = sb.channel("hive:" + serverId.slice(0, 24), { config: { presence: { key: me }, broadcast: { self: false } } });
  ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "server=eq." + serverId },
      (p) => h.row(p.new));
  if (pid && pid !== serverId) ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "server=eq." + pid }, (p) => h.row(p.new));
  ch.on("presence", { event: "sync" }, () => {
      const list = [];
      for (const [key, metas] of Object.entries(ch.presenceState())) {
        // one entry per tab: they share the key, and only one of them is in a call. The newest first (its status counts)
        for (const m of [...metas].reverse()) if (m && m.iv && m.ct) list.push({ key, iv: m.iv, ct: m.ct });
      }
      h.presence(list);
    })
    .on("broadcast", { event: "typing" }, ({ payload }) => h.typing(payload))
    .on("broadcast", { event: "ack" }, ({ payload }) => h.ack && h.ack(payload))
    .on("broadcast", { event: "call" }, ({ payload }) => h.call && h.call(payload))
    .subscribe((status) => {
      live = status === "SUBSCRIBED";
      h.status(status);
      if (live) { pace.fresh(); if (tracked) pace.set(tracked); }
    });

  return {
    // Paging goes by row id (bigint, given out by the database in insert order), never by
    // created_at: a row can carry a created_at up to a minute ahead, which would hide rows after it.
    async history(room, { afterId = null, beforeId = null } = {}) {
      // only this server's rows (and its protected id's), like the live feed above: room ids are public, so junk added
      // under random server ids into my rooms would fill the pages and push real rows out (they'd be dropped anyway)
      let q = sb.from("messages").select(ROW_COLS).eq("room", room).in("server", pid && pid !== serverId ? [serverId, pid] : [serverId]);
      if (afterId != null) return dbRows(await q.gt("id", afterId).order("id", { ascending: true }).limit(PAGE));
      if (beforeId != null) q = q.lt("id", beforeId);
      return dbRows(await q.order("id", { ascending: false }).limit(HISTORY)).reverse();
    },
    // the first row of a room at or after a moment (ISO), or null (jump to a date)
    async idAt(room, iso) {
      const rows = dbRows(await sb.from("messages").select("id").eq("room", room).in("server", pid && pid !== serverId ? [serverId, pid] : [serverId])
        .gte("created_at", iso).order("id", { ascending: true }).limit(1));
      return rows.length ? Number(rows[0].id) : null;
    },
    // exp: a disappearing row's expiry (epoch ms) for expires_at (setup-disappearing.sql), see withExpiry
    async send(room, iv, ct, exp = null) {
      return withExpiry(exp, async (x) => {
        const row = { server: serverId, room, iv, ct };
        if (x != null) row.expires_at = new Date(x).toISOString();
        return dbRows(await sb.from("messages").insert(row).select(ROW_COLS).single());
      });
    },
    // now: joining or leaving a call, ahead of the pace
    track(iv, ct, now = false) { tracked = { iv, ct }; if (live) pace.set(tracked, now); },
    untrack(now = false) { const was = tracked; tracked = null; if (was && live) pace.set(null, now); },
    typing(iv, ct) { if (live) ch.send({ type: "broadcast", event: "typing", payload: { iv, ct } }).catch(() => {}); },
    // false: the channel isn't joined (the socket is down or rejoining), nothing went out; acks lost like this are
    // sent again when it's back (connStatus → seenReack)
    ack(iv, ct) { if (!live) return false; ch.send({ type: "broadcast", event: "ack", payload: { iv, ct } }).catch(() => {}); return true; },
    // a call's keys, sealed for the people in it (src/calls/core.js); false like ack
    call(iv, ct) { if (!live) return false; ch.send({ type: "broadcast", event: "call", payload: { iv, ct } }).catch(() => {}); return true; },
    // a whiteboard's own channel (features/whiteboard.js), only for the people who have it open: send → false when it isn't joined
    board(topic, onMsg, onLive) {
      let up = false;
      const c = sb.channel("hive-wb:" + topic, { config: { broadcast: { self: false } } });
      c.on("broadcast", { event: "wb" }, ({ payload }) => onMsg(payload)).subscribe((st) => { up = st === "SUBSCRIBED"; onLive(up); });
      return { send(iv, ct) { if (!up) return false; c.send({ type: "broadcast", event: "wb", payload: { iv, ct } }).catch(() => {}); return true; }, close() { up = false; sb.removeChannel(c); } };
    },
    // big: the "hive-big" bucket (trusted accounts, setup-trusted.sql), the path from bigPath.
    // Always stored as application/octet-stream, whatever the file is (the type argument is ignored): the buckets
    // are public, and a stored text/html or image/svg+xml would be a page anyone could open on the project's address.
    // Hive never uses the stored type (fileUrl/download read the bytes and make their own blob); the real type is in
    // the message. setup-hardening-2.sql makes the buckets refuse such types too.
    async upload(path, bytes, _type, big = false) {
      const type = "application/octet-stream";
      const { error } = await sb.storage.from(big ? BIG_BUCKET : BUCKET).upload(path, new Blob([bytes], { type }), { contentType: type, upsert: false });
      if (error) throw error;
    },
    fileUrl(path, big = false) { return sb.storage.from(big ? BIG_BUCKET : BUCKET).getPublicUrl(path).data.publicUrl; },
    async download(path, big = false) {
      const r = await netFetch(this.fileUrl(path, big));
      if (!r.ok) throw new Error("HTTP " + r.status);
      return new Uint8Array(await r.arrayBuffer());
    },
    close() { pace.stop(); sb.removeChannel(ch); },
  };
}

// Demo: same interface, but over BroadcastChannel + localStorage (tabs of one browser only).
// The demo "table": rows per server id ("hive-demo-rows-<id>"), ids from one counter for all servers
// (like the database's identity column), so rows under a server's two ids sort into one log.
// localStorage "hive-offline-demo" = "1": this person has no internet (outbox.js)
export function demoNet() { if (store.get("hive-offline-demo")) throw new TypeError("Failed to fetch"); }
export function demoRows(serverId) {
  const rowsKey = "hive-demo-rows-" + serverId, seqKey = "hive-demo-seq-" + serverId;
  const all = store.json(rowsKey, []);
  if (all.some((r) => typeof r.id !== "number")) { // rows saved before demo ids were numbers
    all.forEach((r, i) => { r.id = i + 1; });
    store.set(rowsKey, JSON.stringify(all));
    store.set(seqKey, String(Math.max(Number(store.get(seqKey)) || 0, all.length)));
  }
  return all;
}
function demoNextId(serverId, all) {
  let top = Number(store.get("hive-demo-seq-all")) || 0;
  if (!top) { // first time: above every per-server counter from before
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-seq-")) top = Math.max(top, Number(localStorage.getItem(k)) || 0); } } catch {}
  }
  const id = Math.max(top, Number(store.get("hive-demo-seq-" + serverId)) || 0, ...all.map((r) => r.id)) + 1;
  store.set("hive-demo-seq-all", String(id));
  store.set("hive-demo-seq-" + serverId, String(id));
  return id;
}
// one insert into the demo table, by the public key (direct: the insert policy applies) or by
// demoServerRpc's hive_post (as the table owner). Tells every tab's connection to that server id.
// exp: expires_at (epoch ms), like setup-disappearing.sql: refused when that file "isn't run" (demo flag
// hive-demo-nodis, see demoDisMissing) or when it isn't in the future / more than 30 days ahead
export function demoInsert(serverId, room, iv, ct, direct = true, exp = null) {
  if (direct && demoDb().servers[serverId]) {
    const e = new Error("new row violates row-level security policy for table \"messages\"");
    e.code = "42501";
    throw e;
  }
  if (!/^[0-9a-f]{64}$/.test(room) || typeof iv !== "string" || iv.length < 8 || iv.length > 32 || typeof ct !== "string" || !ct.length || ct.length > 12000) {
    const e = new Error("new row for relation \"messages\" violates check constraint"); e.code = "23514"; throw e;
  }
  if (exp != null) {
    if (demoDisMissing()) { const e = new Error("Could not find the 'expires_at' column of 'messages' in the schema cache"); e.code = "PGRST204"; throw e; }
    if (!(exp > Date.now() && exp <= Date.now() + EXP_MAX)) { const e = new Error("A disappearing message must expire in the future and at most 30 days from now."); e.code = "P0001"; e.hint = "hive-expiry"; throw e; }
  }
  const all = demoRows(serverId);
  const row = { id: demoNextId(serverId, all), server: serverId, room, iv, ct, created_at: new Date().toISOString() };
  if (exp != null) row.expires_at = new Date(exp).toISOString();
  all.push(row);
  store.set("hive-demo-rows-" + serverId, JSON.stringify(all.slice(-3000)));
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  bc.postMessage({ type: "row", row });
  bc.close();
  return row;
}
export function demoConn(serverId, me, h, pid = null) {
  const bc = new BroadcastChannel("hive-demo-" + serverId);
  const bcP = pid && pid !== serverId ? new BroadcastChannel("hive-demo-" + pid) : null;
  const peers = new Map();
  let tracked = null;
  const load = () => {
    const all = demoRows(serverId).map((r) => (r.server ? r : { ...r, server: serverId }));
    return bcP ? all.concat(demoRows(pid).map((r) => (r.server ? r : { ...r, server: pid }))) : all;
  };
  const byId = (a, b) => a.id - b.id;
  if (bcP) bcP.onmessage = (e) => { const m = e.data || {}; if (m.type === "row") h.row(m.row); };
  const emitPresence = () => {
    const now = Date.now();
    for (const [k, p] of peers) if (now - p.at > 20000) peers.delete(k);
    const list = [...peers].map(([key, p]) => ({ key, iv: p.iv, ct: p.ct }));
    if (tracked) list.push({ key: me, ...tracked });
    h.presence(list);
  };
  const announce = () => { if (tracked) bc.postMessage({ type: "here", key: me, ...tracked }); };
  const files = new Map(); // demo files only live in the open tabs' memory
  bc.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === "file") files.set(m.path, m.bytes);
    else if (m.type === "row") h.row(m.row);
    else if (m.type === "typing") h.typing(m.payload);
    else if (m.type === "ack") { if (h.ack) h.ack(m.payload); }
    else if (m.type === "call") { if (h.call) h.call(m.payload); }
    else if (m.type === "here") { const fresh = !peers.has(m.key); peers.set(m.key, { iv: m.iv, ct: m.ct, at: Date.now() }); emitPresence(); if (fresh) announce(); }
    else if (m.type === "bye") { peers.delete(m.key); emitPresence(); }
  };
  const timer = setInterval(() => { announce(); emitPresence(); }, 8000);
  addEventListener("pagehide", () => bc.postMessage({ type: "bye", key: me }));
  setTimeout(() => h.status("SUBSCRIBED"), 30);
  return {
    async history(room, { afterId = null, beforeId = null } = {}) {
      // (benches) "hive-demo-lag": ms each read waits first, like a round trip to the database (tools/bench/boot.mjs LAG)
      demoNet();
      const lag = Math.min(5000, Number(store.get("hive-demo-lag")) || 0);
      if (lag > 0) await new Promise((r) => setTimeout(r, lag));
      const mine = load().filter((r) => r.room === room).sort(byId);
      if (afterId != null) return mine.filter((r) => r.id > afterId).slice(0, PAGE);
      return mine.filter((r) => beforeId == null || r.id < beforeId).slice(-HISTORY);
    },
    async idAt(room, iso) { const r = load().filter((x) => x.room === room && Date.parse(x.created_at) >= Date.parse(iso)).sort(byId)[0]; return r ? r.id : null; },
    async send(room, iv, ct, exp = null) { demoNet(); return withExpiry(exp, async (x) => demoInsert(serverId, room, iv, ct, true, x)); },
    track(iv, ct) { tracked = { iv, ct }; announce(); emitPresence(); },
    untrack() { if (!tracked) return; tracked = null; bc.postMessage({ type: "bye", key: me }); emitPresence(); },
    typing(iv, ct) { bc.postMessage({ type: "typing", payload: { iv, ct } }); },
    ack(iv, ct) { try { bc.postMessage({ type: "ack", payload: { iv, ct } }); return true; } catch { return false; } }, // (closed meanwhile: not sent, like the live one)
    call(iv, ct) { bc.postMessage({ type: "call", payload: { iv, ct } }); return true; },
    board(topic, onMsg, onLive) {
      const c = new BroadcastChannel("hive-demo-wb-" + topic);
      c.onmessage = (e) => onMsg(e.data);
      setTimeout(() => onLive(true), 30);
      return { send(iv, ct) { c.postMessage({ iv, ct }); return true; }, close() { c.close(); } };
    },
    // small files (profile pictures, server icons) also go to localStorage, so every demo tab and
    // server finds them after a reload; bigger ones only live in the open tabs
    async upload(path, bytes) {
      demoNet();
      files.set(path, bytes); bc.postMessage({ type: "file", path, bytes });
      if (bytes.length < 200000) try { store.set("hive-demo-file-" + path, b64u(bytes)); } catch {}
    },
    fileUrl() { return null; },
    async download(path) {
      if (files.has(path)) return files.get(path);
      const kept = store.get("hive-demo-file-" + path);
      if (kept) return unb64u(kept);
      throw new Error("not in this tab");
    },
    close() { clearInterval(timer); bc.postMessage({ type: "bye", key: me }); bc.close(); if (bcP) bcP.close(); },
  };
}

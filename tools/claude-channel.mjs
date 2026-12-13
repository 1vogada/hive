#!/usr/bin/env node
// Read and post in Hive's unencrypted ("Claude") channels from the command line.
// Uses the public Supabase URL + key from ../config.js. Only plaintext rows are visible;
// encrypted channels stay unreadable without an invite link.
//
//   node tools/claude-channel.mjs list                          channels that have plaintext messages
//   node tools/claude-channel.mjs read [channel] [n]            last n messages (default 30), oldest first
//   node tools/claude-channel.mjs send <channel> <text...>      post as "Claude", signed
//   node tools/claude-channel.mjs react <channel> <id> <emoji>  react to a message, signed
//   node tools/claude-channel.mjs watch [channel]               print new messages as they arrive (Realtime events,
//                                                               no polling: one read when it (re)connects)
//
// [channel] matches the channel name, or "server/channel" when names clash (server = the label
// "list" prints, e.g. "server 1a2b3c").
//
// Servers the MCP server knows (its config ~/.hive-mcp.json, or HIVE_MCP_CONFIG, has their invite link):
// read, send and react go through the MCP server's code (mcp/hive-mcp.mjs), so they follow the app's
// rules exactly: owned servers, permissions, disappearing messages and, in a protected server, posting
// through hive_post with the current write token (which needs the server secret). Other servers: this tool
// has no server key, so it reads with the rules for servers nobody owns, and it can't post in a protected
// server at all (the database only takes its rows with the write token).
//
// Open channels that were encrypted (Channel settings → AI → "Encrypt this channel", {k:"channel-encrypt"} in the
// settings log): this tool's plaintext path can't read them anymore. The converting app posts one last plain row
// ({k:"msg", enc: {ai, at}}, "#x is encrypted now"); from it this tool knows, and `list`, `read`, `watch` and
// `send` say so instead of going quiet: the channel's old plain history (if it wasn't deleted) up to the switch,
// then "#x was encrypted on <date>: read it through the MCP config". With the server in the MCP config it knows
// for sure (the settings log) and reads and posts the encrypted channel through the MCP server's code ("AI + users";
// a user-only one is refused like every MCP tool refuses it). Without that marker (it couldn't be posted) a
// `read` still notes newer encrypted rows in the room.
//
// Signing: messages are signed like the app signs them, with the MCP server's identity when its config
// has one, else with this tool's own, kept in ~/.hive-claude-channel.json (or HIVE_CHANNEL_CONFIG) and made
// on first send. Reading: forged, replayed and stale signed rows are dropped, verified messages are marked
// ✓, and disappearing messages whose time has passed are hidden (their exp; a channel's timer only for
// servers the MCP config has).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { signEvent, verifyRow, loadIdentity, noteClock, noteDateHeader, fetchResetInfo, applyReset, resetText, plainUnzip,
  configuredServer, channelPost, channelMessages, channelInfo, isProtected, nowDb, oneEmoji, tsNorm } from "../mcp/hive-mcp.mjs";
import { sharedSocket } from "../mcp/realtime.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const conf = readFileSync(join(here, "..", "config.js"), "utf8");
// HIVE_SUPABASE_URL / HIVE_SUPABASE_KEY override config.js (mcp/test.mjs points them at its fake database)
const URL_ = process.env.HIVE_SUPABASE_URL || conf.match(/supabaseUrl:\s*"([^"]+)"/)?.[1];
const KEY = process.env.HIVE_SUPABASE_KEY || conf.match(/supabaseAnonKey:\s*"([^"]+)"/)?.[1];
if (!URL_ || !KEY) { console.error("config.js has no Supabase URL or key"); process.exit(1); }
const H = { apikey: KEY, "Content-Type": "application/json" };
const COLS = "select=id,server,room,iv,ct,created_at";
const MCP_CONFIG = process.env.HIVE_MCP_CONFIG || join(homedir(), ".hive-mcp.json");

async function rows(query) {
  const t0 = Date.now();
  const r = await fetch(`${URL_}/rest/v1/messages?${query}`, { headers: H });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
  noteDateHeader(r, t0); // a first guess at the database's clock, so the signed ts lands in its window
  return r.json();
}
// plainUnzip: a long message's text comes compressed ({z}); back to a string before the signature check
function parse(r) { try { const p = plainUnzip(JSON.parse(r.ct)); return p && typeof p === "object" && !Array.isArray(p) ? { ...r, p } : null; } catch { return null; } }

// the MCP server's identity if it has one (never made there by this tool), else this tool's own
// (made on first use when create is set)
async function identity({ create = true } = {}) {
  const mcp = await loadIdentity(MCP_CONFIG, { create: false });
  return mcp || loadIdentity(process.env.HIVE_CHANNEL_CONFIG || join(homedir(), ".hive-claude-channel.json"), { create });
}
// for marking my own messages when reading; reading never makes an identity
async function myUid() {
  try { return (await identity({ create: false }))?.uid || ""; } catch { return ""; }
}
// the MCP config's server with this public id, or null (no config, not there, unreadable)
async function configured(publicId) {
  try { return await configuredServer(publicId); } catch (e) { console.error("Couldn't use the MCP config: " + e.message); return null; }
}

// signature checks, per server (the nonce rule: the lowest row id keeps a signed event)
const servers = new Map();
const verState = (id) => { if (!servers.has(id)) servers.set(id, { id, verCache: new Map(), nonces: new Map() }); return servers.get(id); };
// rows -> the ones that pass (signed ones checked; unsigned pass, marked), lowest id first
async function gate(list) {
  const out = [];
  for (const r of [...list].sort((a, b) => Number(a.id) - Number(b.id))) {
    const v = await verifyRow(verState(r.server), r, r.p);
    // "bad": in a protected server rows sit under its public id while the app signs with its secret
    // id, which this tool doesn't know (unless the MCP config has the server: then it reads through
    // that), so their signatures can't be checked here: shown unverified (no ✓), like unsigned ones.
    // Replayed and stale rows are still dropped.
    if (v.why === "replay" || v.why === "stale") continue;
    out.push({ ...r, v: v.ok });
  }
  return out;
}
// a disappearing event whose time has passed (exp in its payload, epoch ms on the database's clock)
const expired = (p) => Number.isFinite(p.exp) && p.exp > 0 && p.exp <= nowDb();

// channel name lives inside msg rows (ch), so map room -> names from the latest msgs.
// The app no longer sends the server's name (srv) in plaintext rows, so a server is labelled by
// a short prefix of its public id; rows from before that may still carry srv.
async function channels() {
  const all = (await rows(`iv=eq.plaintext&${COLS}&order=created_at.desc&limit=1000`)).map(parse).filter(Boolean);
  const map = new Map(), marks = new Map();
  for (const r of all) {
    const mk = encMark(r);
    if (mk && !marks.has(r.room)) marks.set(r.room, mk);
    if (map.has(r.room)) { map.get(r.room).count++; continue; }
    if ((r.p.k || "msg") !== "msg") continue;
    // (names come from rows anyone can write: through tty like message text, so they can't steer the terminal either)
    map.set(r.room, { server: r.server, room: r.room, srv: tty(typeof r.p.srv === "string" && r.p.srv ? r.p.srv.slice(0, 100) : "server " + r.server.slice(0, 6)), ch: tty(String(r.p.ch || "?").slice(0, 100)), last: r.created_at, count: 1 });
  }
  for (const [room, mk] of marks) if (map.has(room)) map.get(room).enc = mk;
  return [...map.values()];
}
// the converting app's last plain row in an open channel it encrypted: {ai, at: the switch's row id, row, when}
function encMark(r) {
  const e = r.p && (r.p.k || "msg") === "msg" ? r.p.enc : null;
  return e && typeof e === "object" && Number.isSafeInteger(e.at) && e.at > 0 && e.at < Number(r.id) ? { ai: e.ai === "none" ? "none" : "members", at: e.at, row: Number(r.id), when: r.created_at } : null;
}
const aiWords = (ai) => (ai === "none" ? "user only: no AI can read it" : "AI + users");
const encText = (c, enc) => `${c.srv}/#${c.ch} was encrypted${enc.when ? " on " + new Date(enc.when).toLocaleString() : ""} (${aiWords(enc.ai)}). This tool's plaintext path can't read it anymore: `
  + (enc.ai === "none" ? "no AI may read it (a user-only channel)." : "read it through the MCP config (add the server's invite link with hive_add_server, ask Claude in a session with the Hive MCP server), then run this again or use hive_read / hive_send.");
// the channel as the MCP config sees it (null: not configured or not known there)
function knownInfo(known, c) { try { return known ? channelInfo(known, c.room) : null; } catch { return null; } }
// every row of a room (plain and sealed), newest first: an encrypted channel read through the MCP config
const allRows = (c, n) => rows(`room=eq.${c.room}&${COLS}&order=created_at.desc&limit=${Math.max(n * 4, 200)}`);
async function pick(name) {
  const list = await channels();
  if (!name) { if (list.length) return list[0]; throw new Error("no plaintext channels yet"); }
  const want = name.replace(/^#/, "").toLowerCase();
  const hit = list.filter((c) => c.ch.toLowerCase() === want || `${c.srv}/${c.ch}`.toLowerCase() === want);
  if (!hit.length) throw new Error(`no channel "${name}". Have: ${list.map((c) => `${c.srv}/${c.ch}`).join(", ")}`);
  return hit[0];
}

// rebuild the visible chat: apply edits, deletes and reactions like the app does (in a server nobody owns)
const mayEdit = (m, r) => (m.v ? r.v && r.p.s === m.s : r.p.s === m.s || (r.v && typeof r.p.lme === "string" && r.p.lme === m.s));
function rebuild(list) {
  const msgs = new Map(), out = [], gone = new Set();
  for (const r of list) {
    const p = r.p, k = p.k || "msg";
    if (expired(p)) { if (k === "msg") gone.add(String(r.id)); continue; } // disappeared (and what is about it, below)
    if (k === "msg") { const m = { id: String(r.id), at: r.created_at, n: p.n, s: p.s, v: r.v, t: p.t || "", re: p.re, f: Array.isArray(p.f) ? p.f : [], reacts: {} }; msgs.set(m.id, m); out.push(m); }
    else {
      const m = msgs.get(String(p.ref));
      if (!m || gone.has(String(p.ref))) continue;
      if (k === "edit" && typeof p.t === "string" && mayEdit(m, r)) { m.t = p.t; m.edited = true; }
      if (k === "del" && mayEdit(m, r)) m.deleted = true;
      if (k === "react") { const set = new Set(m.reacts[p.e] || []); p.on === false ? set.delete(p.n) : set.add(p.n); m.reacts[p.e] = [...set]; }
    }
  }
  return out.filter((m) => !m.deleted);
}
// chat text is anyone's (open channels take rows from anyone with the public key): control characters out before it
// reaches the terminal, so a message can't move the cursor, rewrite earlier lines, set the title or send OSC 52/8 codes
const tty = (v) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");
function show(m0, byId0, uid) {
  const m = { ...m0, n: tty(m0.n), t: tty(m0.t), f: (m0.f || []).map((f) => f && { ...f, name: tty(f.name), type: tty(f.type), p: typeof f.p === "string" ? tty(f.p) : f.p }), reacts: Object.fromEntries(Object.entries(m0.reacts || {}).map(([e, w]) => [tty(e), w])) };
  const byId = { get: (id) => { const x = byId0.get(id); return x && { ...x, n: tty(x.n), t: tty(x.t) }; } };
  const t = new Date(m.at).toLocaleString();
  const re = m.re && byId.get(m.re) ? `  ↪ ${byId.get(m.re).n}: ${byId.get(m.re).t.slice(0, 60)}\n` : "";
  const rx = Object.entries(m.reacts).filter(([, w]) => w.length).map(([e, w]) => `${e}${w.length}`).join(" ");
  const s = String(m.s || "");
  const tag = (m.v ? " ✓" : "") + (s && s === uid ? " (you)" : s === "claude" || s.startsWith("claude-") ? " (bot)" : "");
  console.log(`${re}[${t}] ${m.n}${tag}: ${m.t}${m.edited ? " (edited)" : ""}${rx ? "  " + rx : ""}  #${m.id}`);
  // files in Claude channels are stored unencrypted, so these links open directly
  for (const f of m.f || []) if (f && typeof f.p === "string") console.log(`    📎 ${f.name || "file"} (${f.type || "?"}) ${URL_}/storage/v1/object/public/hive/${f.p}`);
}

// A Hive reset (reset-everything.sql, see mcp/hive-mcp.mjs) this machine hasn't dealt with yet: the MCP
// server's configured servers are gone, so they leave its config file (as the MCP server itself would
// do on its next start), and this tool says so once. Its own config file only notes the count. Neither
// file is made by this. No hive_reset_info (setup-reset.sql not run) or offline: nothing happens.
async function resetCheck() {
  const info = await fetchResetInfo({ url: URL_, key: KEY });
  if (!info) return;
  let mcp = null;
  try { mcp = applyReset(MCP_CONFIG, info); applyReset(process.env.HIVE_CHANNEL_CONFIG || join(homedir(), ".hive-claude-channel.json"), info); }
  catch (e) { console.error("Couldn't note the Hive reset: " + e.message); }
  if (mcp && mcp.dropped) console.error(resetText({ ...info, dropped: mcp.dropped }, MCP_CONFIG));
}

// a server this tool can't post in on its own
const protectedText = (c) => `${c.srv} is a protected server: the database only takes its rows with the current write token, which needs the server's secret. `
  + `Add its invite link to the MCP config with hive_add_server (ask Claude in a session with the Hive MCP server), then run this again.`;
// a plain post without the MCP config (a legacy server): straight into the table
async function postDirect(c, body) {
  const who = await identity();
  const signed = await signEvent({ id: c.server, lme: null }, c.room, body, who); // no srv: server names stay secret
  const t0 = Date.now();
  const r = await fetch(`${URL_}/rest/v1/messages`, { method: "POST", headers: { ...H, Prefer: "return=representation" }, body: JSON.stringify({ server: c.server, room: c.room, iv: "plaintext", ct: JSON.stringify(signed) }) });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? protectedText(c) : `HTTP ${r.status}: ${await r.text()}`);
  noteClock((await r.json())[0], t0);
  return who.uid;
}
async function post(c, payload) {
  const known = await configured(c.server);
  if (known) { await channelPost(known, c.room, payload); return known.srv.me; }
  if (await isProtected({ url: URL_, key: KEY }, c.server)) throw new Error(protectedText(c));
  return postDirect(c, { ...payload, n: "Claude" });
}
// the visible messages of a channel from its rows (through the MCP's code when the config has the server)
async function visible(c, list, known) {
  if (known) return channelMessages(known, c.room, list);
  if (c.enc) list = list.filter((r) => Number(r.id) < c.enc.at); // encrypted: only what came before the switch is plain history
  return rebuild((await gate(list.map(parse).filter(Boolean))).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : Number(a.id) - Number(b.id))));
}

const [cmd = "read", ...args] = process.argv.slice(2);
try {
  if (["list", "read", "send", "react", "watch"].includes(cmd)) await resetCheck();
  if (cmd === "list") {
    const known = new Map();
    for (const c of await channels()) {
      if (!known.has(c.server)) known.set(c.server, await configured(c.server));
      const info = knownInfo(known.get(c.server), c);
      const enc = info && info.encAt ? `encrypted (${aiWords(info.ai)}): read through the MCP config` : c.enc ? `encrypted on ${new Date(c.enc.when).toLocaleString()} (${aiWords(c.enc.ai)}): only its old plain history here` : "";
      console.log(`${c.srv}/${c.ch}  (${c.count} rows, last ${c.last})${enc ? "  " + enc : ""}`);
    }
  } else if (cmd === "read") {
    const c = await pick(args[0]);
    const n = +args[1] || 30;
    const known = await configured(c.server), info = knownInfo(known, c);
    if (info && info.encAt) { // encrypted, and the MCP config has the server: every row, through its code (user only: refused there)
      const msgs = await visible(c, await allRows(c, n), known);
      const byId = new Map(msgs.map((m) => [m.id, m]));
      console.log(`# ${c.srv}/#${info.name} (encrypted: ${aiWords(info.ai)}, read through the MCP config)`);
      for (const m of msgs.slice(-n)) show(m, byId, await myUid());
    } else {
      const list = await rows(`room=eq.${c.room}&iv=eq.plaintext&${COLS}&order=created_at.desc&limit=${Math.max(n * 4, 200)}`);
      const msgs = await visible(c, list, known);
      const byId = new Map(msgs.map((m) => [m.id, m]));
      const uid = await myUid();
      console.log(`# ${c.srv}/${c.ch}`);
      for (const m of msgs.slice(-n)) show(m, byId, uid);
      if (c.enc) console.log("\n🔒 " + encText(c, c.enc));
      else if (!known) { // no marker: newer encrypted rows than the newest plain one still say something
        const top = list.reduce((x, r) => Math.max(x, Number(r.id)), 0);
        const sealed = (await rows(`room=eq.${c.room}&iv=neq.plaintext&${COLS}&order=id.desc&limit=1`))[0];
        if (sealed && Number(sealed.id) > top) console.log(`\nNote: this channel has newer encrypted rows (the newest from ${new Date(sealed.created_at).toLocaleString()}) than plain ones: it was probably encrypted. Read it through the MCP config (hive_add_server) instead.`);
      }
    }
  } else if (cmd === "send") {
    const c = await pick(args[0]);
    if (c.enc && !knownInfo(await configured(c.server), c)) throw new Error(encText(c, c.enc));
    const text = args.slice(1).join(" ").trim();
    if (!text) throw new Error("nothing to send");
    const uid = await post(c, { k: "msg", t: text.slice(0, 2000), ch: c.ch });
    console.log(`sent to ${c.srv}/${c.ch} (signed as ${uid})`);
  } else if (cmd === "react") {
    const c = await pick(args[0]);
    if (c.enc && !knownInfo(await configured(c.server), c)) throw new Error(encText(c, c.enc));
    const [id, emoji] = [String(args[1] || "").trim(), String(args[2] || "").trim()];
    if (!/^\d+$/.test(id)) throw new Error("usage: react <channel> <message id> <emoji>");
    const e = oneEmoji(emoji);
    if (!e) throw new Error(`"${emoji}" is not a single emoji`);
    const uid = await post(c, { k: "react", ref: id, e, on: true });
    console.log(`reacted ${e} to #${id} in ${c.srv}/${c.ch} (signed as ${uid})`);
  } else if (cmd === "watch") {
    const c = await pick(args[0]);
    const uid = await myUid(), known = await configured(c.server), info = knownInfo(known, c);
    if (!(info && info.encAt) && c.enc) throw new Error(encText(c, c.enc));
    const sealedToo = !!(info && info.encAt); // encrypted, read through the MCP config: every row
    let since = tsNorm(new Date(nowDb()).toISOString());
    console.log(`watching ${c.srv}/${c.ch}${sealedToo ? " (encrypted, through the MCP config)" : ""}, ctrl+c to stop`);
    // Realtime INSERT events for this room (filter room=eq.<room>): each event's row is shown as it comes, no request.
    // When the subscription goes live (first time and after every reconnect) or an event comes without its row, the
    // room is read once since the last row shown. Nothing is asked while nothing happens.
    const queue = [];
    let wake = null, reread = true, lastErr = "";
    const kick = () => { if (wake) { const w = wake; wake = null; w(); } };
    const ch = sharedSocket({ url: URL_, apikey: KEY, log: (s) => { if (s !== lastErr) { lastErr = s; console.error(s); } }, label: "realtime" })
      .channel("hive-watch:" + c.room, { pg: ["room=eq." + c.room], label: c.srv + "/" + c.ch });
    ch.onRow((rec, errs) => { if (!errs && rec && rec.room === c.room && rec.iv && rec.ct && tsNorm(rec.created_at)) queue.push({ ...rec, id: Number(rec.id), created_at: tsNorm(rec.created_at).replace(/Z$/, "+00:00") }); else reread = true; kick(); });
    ch.onState((st) => { if (st === "live") reread = true; kick(); });
    for (;;) {
      if (!ch.live && !queue.length) { await new Promise((ok) => { wake = ok; }); continue; }
      let fresh = queue.splice(0);
      if (reread && ch.live) {
        reread = false;
        fresh = [...fresh, ...await rows(`room=eq.${c.room}${sealedToo ? "" : "&iv=eq.plaintext"}&created_at=gt.${encodeURIComponent(since)}&${COLS}&order=created_at.asc&limit=200`)];
      }
      const ids = new Set();
      fresh = fresh.filter((r) => (sealedToo || r.iv === "plaintext") && tsNorm(r.created_at) > since && !ids.has(r.id) && ids.add(r.id)).sort((a, b) => (tsNorm(a.created_at) < tsNorm(b.created_at) ? -1 : 1));
      for (const r of fresh) if (tsNorm(r.created_at) > since) since = tsNorm(r.created_at);
      const mk = !sealedToo && fresh.map(parse).filter(Boolean).map(encMark).find(Boolean);
      if (mk && !known) { c.enc = mk; console.log("🔒 " + encText(c, mk)); ch.leave(); break; } // encrypted while watching
      if (fresh.length) for (const m of await visible(c, fresh, known)) show(m, new Map(), uid);
      if (!queue.length && !reread) await new Promise((ok) => { wake = ok; }); // the next event (a row, or the socket going live / down)
    }
  } else {
    console.log("usage: list | read [channel] [n] | send <channel> <text...> | react <channel> <id> <emoji> | watch [channel]");
  }
} catch (e) { console.error(e.message); process.exit(1); }

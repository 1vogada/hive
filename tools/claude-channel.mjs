#!/usr/bin/env node
// Read and post in Hive's unencrypted ("Claude") channels from the command line.
// Uses the public Supabase URL + key from ../config.js. Only plaintext rows are visible;
// encrypted channels stay unreadable without an invite link.
//
//   node tools/claude-channel.mjs list                      channels that have plaintext messages
//   node tools/claude-channel.mjs read [channel] [n]        last n messages (default 30), oldest first
//   node tools/claude-channel.mjs send <channel> <text...>  post as "Claude", signed
//   node tools/claude-channel.mjs watch [channel]           print new messages as they arrive (polls)
//
// [channel] matches the channel name, or "server/channel" when names clash (server = the label
// "list" prints, e.g. "server 1a2b3c").
//
// Signing: messages are signed like the app signs them (see mcp/hive-mcp.mjs), with the MCP server's
// identity when ~/.hive-mcp.json (or HIVE_MCP_CONFIG) has one, else with this tool's own, kept in
// ~/.hive-claude-channel.json (or HIVE_CHANNEL_CONFIG) and made on first send.
// Reading: forged, replayed and stale signed rows are dropped, and verified messages are marked ✓. This
// tool has no server key, so it can't read the settings log and doesn't know whether a server is owned:
// edits and deletes follow the app's rules for servers nobody owns (a signed message only by its signer,
// an unsigned one by the same sender id), and unsigned reactions still count.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { signEvent, verifyRow, loadIdentity, noteClock, noteDateHeader, fetchResetInfo, applyReset, resetText, plainUnzip } from "../mcp/hive-mcp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const conf = readFileSync(join(here, "..", "config.js"), "utf8");
// HIVE_SUPABASE_URL / HIVE_SUPABASE_KEY override config.js (mcp/test.mjs points them at its fake database)
const URL_ = process.env.HIVE_SUPABASE_URL || conf.match(/supabaseUrl:\s*"([^"]+)"/)?.[1];
const KEY = process.env.HIVE_SUPABASE_KEY || conf.match(/supabaseAnonKey:\s*"([^"]+)"/)?.[1];
if (!URL_ || !KEY) { console.error("config.js has no Supabase URL or key"); process.exit(1); }
const H = { apikey: KEY, "Content-Type": "application/json" };
const COLS = "select=id,server,room,ct,created_at";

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
  const mcp = await loadIdentity(process.env.HIVE_MCP_CONFIG || join(homedir(), ".hive-mcp.json"), { create: false });
  return mcp || loadIdentity(process.env.HIVE_CHANNEL_CONFIG || join(homedir(), ".hive-claude-channel.json"), { create });
}
// for marking my own messages when reading; reading never makes an identity
async function myUid() {
  try { return (await identity({ create: false }))?.uid || ""; } catch { return ""; }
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
    // id, which this tool doesn't know, so their signatures can't be checked here: shown unverified
    // (no ✓), like unsigned ones. Replayed and stale rows are still dropped.
    if (v.why === "replay" || v.why === "stale") continue;
    out.push({ ...r, v: v.ok });
  }
  return out;
}

// channel name lives inside msg rows (ch), so map room -> names from the latest msgs.
// The app no longer sends the server's name (srv) in plaintext rows, so a server is labelled by
// a short prefix of its public id; rows from before that may still carry srv.
async function channels() {
  const all = (await rows(`iv=eq.plaintext&${COLS}&order=created_at.desc&limit=1000`)).map(parse).filter(Boolean);
  const map = new Map();
  for (const r of all) {
    if (map.has(r.room)) { map.get(r.room).count++; continue; }
    if ((r.p.k || "msg") !== "msg") continue;
    map.set(r.room, { server: r.server, room: r.room, srv: typeof r.p.srv === "string" && r.p.srv ? r.p.srv : "server " + r.server.slice(0, 6), ch: r.p.ch || "?", last: r.created_at, count: 1 });
  }
  return [...map.values()];
}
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
  const msgs = new Map(), out = [];
  for (const r of list) {
    const p = r.p, k = p.k || "msg";
    if (k === "msg") { const m = { id: String(r.id), at: r.created_at, n: p.n, s: p.s, v: r.v, t: p.t || "", re: p.re, f: Array.isArray(p.f) ? p.f : [], reacts: {} }; msgs.set(m.id, m); out.push(m); }
    else {
      const m = msgs.get(String(p.ref));
      if (!m) continue;
      if (k === "edit" && typeof p.t === "string" && mayEdit(m, r)) { m.t = p.t; m.edited = true; }
      if (k === "del" && mayEdit(m, r)) m.deleted = true;
      if (k === "react") { const set = new Set(m.reacts[p.e] || []); p.on === false ? set.delete(p.n) : set.add(p.n); m.reacts[p.e] = [...set]; }
    }
  }
  return out.filter((m) => !m.deleted);
}
function show(m, byId, uid) {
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
  const mcpPath = process.env.HIVE_MCP_CONFIG || join(homedir(), ".hive-mcp.json");
  let mcp = null;
  try { mcp = applyReset(mcpPath, info); applyReset(process.env.HIVE_CHANNEL_CONFIG || join(homedir(), ".hive-claude-channel.json"), info); }
  catch (e) { console.error("Couldn't note the Hive reset: " + e.message); }
  if (mcp && mcp.dropped) console.error(resetText({ ...info, dropped: mcp.dropped }, mcpPath));
}

const [cmd = "read", ...args] = process.argv.slice(2);
try {
  if (["list", "read", "send", "watch"].includes(cmd)) await resetCheck();
  if (cmd === "list") {
    for (const c of await channels()) console.log(`${c.srv}/${c.ch}  (${c.count} rows, last ${c.last})`);
  } else if (cmd === "read") {
    const c = await pick(args[0]);
    const n = +args[1] || 30;
    const all = (await rows(`room=eq.${c.room}&iv=eq.plaintext&${COLS}&order=created_at.desc&limit=${Math.max(n * 4, 200)}`)).map(parse).filter(Boolean);
    const ok = (await gate(all)).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : Number(a.id) - Number(b.id)));
    const msgs = rebuild(ok);
    const byId = new Map(msgs.map((m) => [m.id, m]));
    const uid = await myUid();
    console.log(`# ${c.srv}/${c.ch}`);
    for (const m of msgs.slice(-n)) show(m, byId, uid);
  } else if (cmd === "send") {
    const c = await pick(args[0]);
    const text = args.slice(1).join(" ").trim();
    if (!text) throw new Error("nothing to send");
    const who = await identity();
    const body = await signEvent({ id: c.server, lme: null }, c.room, { k: "msg", n: "Claude", t: text.slice(0, 2000), ch: c.ch }, who); // no srv: server names stay secret
    const t0 = Date.now();
    const r = await fetch(`${URL_}/rest/v1/messages`, { method: "POST", headers: { ...H, Prefer: "return=representation" }, body: JSON.stringify({ server: c.server, room: c.room, iv: "plaintext", ct: JSON.stringify(body) }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
    noteClock((await r.json())[0], t0);
    console.log(`sent to ${c.srv}/${c.ch} (signed as ${who.uid})`);
  } else if (cmd === "watch") {
    const c = await pick(args[0]);
    const uid = await myUid();
    let since = new Date().toISOString();
    console.log(`watching ${c.srv}/${c.ch}, ctrl+c to stop`);
    for (;;) {
      const fresh = (await rows(`room=eq.${c.room}&iv=eq.plaintext&created_at=gt.${since}&${COLS}&order=created_at.asc`)).map(parse).filter(Boolean);
      for (const r of fresh) if (r.created_at > since) since = r.created_at;
      for (const r of await gate(fresh)) if ((r.p.k || "msg") === "msg") show({ id: String(r.id), at: r.created_at, n: r.p.n, s: r.p.s, v: r.v, t: r.p.t || "", f: r.p.f, reacts: {} }, new Map(), uid);
      await new Promise((ok) => setTimeout(ok, 3000));
    }
  } else {
    console.log("usage: list | read [channel] [n] | send <channel> <text...> | watch [channel]");
  }
} catch (e) { console.error(e.message); process.exit(1); }

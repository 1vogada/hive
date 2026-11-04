#!/usr/bin/env node
// Read and post in Hive's unencrypted ("Claude") channels from the command line.
// Uses the public Supabase URL + key from ../config.js. Only plaintext rows are visible;
// encrypted channels stay unreadable without an invite link.
//
//   node tools/claude-channel.mjs list                      channels that have plaintext messages
//   node tools/claude-channel.mjs read [channel] [n]        last n messages (default 30), oldest first
//   node tools/claude-channel.mjs send <channel> <text...>  post as "Claude" (shows a BOT tag)
//   node tools/claude-channel.mjs watch [channel]           print new messages as they arrive (polls)
//
// [channel] matches the channel name, or "server/channel" when names clash (server = the label
// "list" prints, e.g. "server 1a2b3c").

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const conf = readFileSync(join(here, "..", "config.js"), "utf8");
const URL_ = conf.match(/supabaseUrl:\s*"([^"]+)"/)?.[1];
const KEY = conf.match(/supabaseAnonKey:\s*"([^"]+)"/)?.[1];
if (!URL_ || !KEY) { console.error("config.js has no Supabase URL or key"); process.exit(1); }
const H = { apikey: KEY, "Content-Type": "application/json" };

async function rows(query) {
  const r = await fetch(`${URL_}/rest/v1/messages?${query}`, { headers: H });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}
function parse(r) { try { return { ...r, p: JSON.parse(r.ct) }; } catch { return null; } }

// channel name lives inside msg rows (ch), so map room -> names from the latest msgs.
// The app no longer sends the server's name (srv) in plaintext rows, so a server is labelled by
// a short prefix of its public id; rows from before that may still carry srv.
async function channels() {
  const all = (await rows("iv=eq.plaintext&select=id,server,room,ct,created_at&order=created_at.desc&limit=1000")).map(parse).filter(Boolean);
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

// rebuild the visible chat: apply edits, deletes and reactions like the app does
function rebuild(list) {
  const msgs = new Map(), out = [];
  for (const r of list) {
    const p = r.p, k = p.k || "msg";
    if (k === "msg") { const m = { id: String(r.id), at: r.created_at, n: p.n, s: p.s, t: p.t || "", re: p.re, f: Array.isArray(p.f) ? p.f : [], reacts: {} }; msgs.set(m.id, m); out.push(m); }
    else {
      const m = msgs.get(String(p.ref));
      if (!m) continue;
      if (k === "edit" && p.s === m.s) { m.t = p.t; m.edited = true; }
      if (k === "del" && p.s === m.s) m.deleted = true;
      if (k === "react") { const set = new Set(m.reacts[p.e] || []); p.on === false ? set.delete(p.n) : set.add(p.n); m.reacts[p.e] = [...set]; }
    }
  }
  return out.filter((m) => !m.deleted);
}
function show(m, byId) {
  const t = new Date(m.at).toLocaleString();
  const re = m.re && byId.get(m.re) ? `  ↪ ${byId.get(m.re).n}: ${byId.get(m.re).t.slice(0, 60)}\n` : "";
  const rx = Object.entries(m.reacts).filter(([, w]) => w.length).map(([e, w]) => `${e}${w.length}`).join(" ");
  console.log(`${re}[${t}] ${m.n}${m.s === "claude" || String(m.s || "").startsWith("claude-") ? " (bot)" : ""}: ${m.t}${m.edited ? " (edited)" : ""}${rx ? "  " + rx : ""}  #${m.id}`);
  // files in Claude channels are stored unencrypted, so these links open directly
  for (const f of m.f || []) if (f && typeof f.p === "string") console.log(`    📎 ${f.name || "file"} (${f.type || "?"}) ${URL_}/storage/v1/object/public/hive/${f.p}`);
}

const [cmd = "read", ...args] = process.argv.slice(2);
try {
  if (cmd === "list") {
    for (const c of await channels()) console.log(`${c.srv}/${c.ch}  (${c.count} rows, last ${c.last})`);
  } else if (cmd === "read") {
    const c = await pick(args[0]);
    const n = +args[1] || 30;
    const all = (await rows(`room=eq.${c.room}&iv=eq.plaintext&select=id,ct,created_at&order=created_at.desc&limit=${Math.max(n * 4, 200)}`)).reverse().map(parse).filter(Boolean);
    const msgs = rebuild(all);
    const byId = new Map(msgs.map((m) => [m.id, m]));
    console.log(`# ${c.srv}/${c.ch}`);
    for (const m of msgs.slice(-n)) show(m, byId);
  } else if (cmd === "send") {
    const c = await pick(args[0]);
    const text = args.slice(1).join(" ").trim();
    if (!text) throw new Error("nothing to send");
    const body = { k: "msg", n: "Claude", s: "claude", t: text.slice(0, 2000), ch: c.ch }; // no srv: server names stay secret
    const r = await fetch(`${URL_}/rest/v1/messages`, { method: "POST", headers: { ...H, Prefer: "return=representation" }, body: JSON.stringify({ server: c.server, room: c.room, iv: "plaintext", ct: JSON.stringify(body) }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text()}`);
    console.log(`sent to ${c.srv}/${c.ch}`);
  } else if (cmd === "watch") {
    const c = await pick(args[0]);
    let since = new Date().toISOString();
    console.log(`watching ${c.srv}/${c.ch}, ctrl+c to stop`);
    for (;;) {
      const fresh = (await rows(`room=eq.${c.room}&iv=eq.plaintext&created_at=gt.${since}&select=id,ct,created_at&order=created_at.asc`)).map(parse).filter(Boolean);
      for (const r of fresh) { since = r.created_at; if ((r.p.k || "msg") === "msg") show({ id: String(r.id), at: r.created_at, n: r.p.n, s: r.p.s, t: r.p.t || "", f: r.p.f, reacts: {} }, new Map()); }
      await new Promise((ok) => setTimeout(ok, 3000));
    }
  } else {
    console.log("usage: list | read [channel] [n] | send <channel> <text> | watch [channel]");
  }
} catch (e) { console.error(e.message); process.exit(1); }

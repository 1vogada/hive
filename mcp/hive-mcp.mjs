#!/usr/bin/env node
// Hive MCP server: lets Claude (Claude Code / Claude Desktop) read and post in Hive chat servers.
//
// Speaks MCP over stdio (newline-delimited JSON-RPC 2.0) with no dependencies; needs Node 20+ (WebCrypto + fetch).
// stdout carries only the protocol; diagnostics go to stderr. Server secrets never leave this machine:
// they are used here to derive keys and room ids, exactly like the browser app (app.js) does.
//
// Config: ~/.hive-mcp.json (or env HIVE_MCP_CONFIG)
//   { "name": "Claude", "servers": ["https://…/hive/#<secret>", "<bare secret>"], "identity": {priv, pub} }
// Supabase URL + publishable key: env HIVE_SUPABASE_URL / HIVE_SUPABASE_KEY, else "supabaseUrl" /
// "supabaseKey" in the config file, else ../config.js next to this script.
// "identity" is this machine's ECDSA P-256 signing key (JWK), made on first use and written back to the
// config file; every event it posts is signed with it exactly like app.js signs (see signEvent).

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, realpathSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const VERSION = "1.0.0";
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const here = dirname(fileURLToPath(import.meta.url));
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto.subtle;

// same limits and constants as app.js
const PLAIN_IV = "plaintext";
const MAX_LEN = 2000;
// Send long messages: up to LONG_MAX. This module has no role model, so it reads up to LONG_MAX and leaves
// the per-sender limit to the app (which cuts a long message from someone without the permission to MAX_LEN).
const LONG_MAX = 10000;
const CT_MAX = 12000;          // the database's limit on a row's ct; longer messages are compressed first
const ZIP_OUT_MAX = 256 * 1024; // a compressed row never inflates past this (no zip bombs)
const MAX_FILES = 10;
const MAX_FILE = 10 * 1024 * 1024;
const BUCKET = "hive";
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_TEXT = 256 * 1024;
const POLL_MS = Math.max(200, Number(process.env.HIVE_MCP_POLL_MS) || 3000);
const FETCH_TIMEOUT = 20000;

const log = (...a) => console.error("[hive-mcp]", ...a);
class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };

// ---------- helpers (same behaviour as app.js) ----------
export const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
export function unb64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("bad base64url");
  return new Uint8Array(Buffer.from(str.replace(/=+$/, ""), "base64url"));
}
const hex = (buf) => Buffer.from(buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf).toString("hex");
const clean = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const channelSlug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9\-_ ]/g, "").replace(/ /g, "-") || "channel";

// "https://…/#secret" or a bare secret -> canonical base64url secret, or null
export function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = (s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s).replace(/=+$/, "");
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}

// ---------- crypto (mirrors deriveServer / seal / unseal in app.js) ----------
export async function deriveServer(secret) {
  const raw = unb64u(secret);
  if (raw.length !== 32) throw new Error("bad secret");
  const ikm = await subtle.importKey("raw", raw, "HKDF", false, ["deriveKey", "deriveBits"]);
  const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const bits = async (info) => hex(await subtle.deriveBits(hk(info), ikm, 256));
  return {
    key: await subtle.deriveKey(hk("hive/aes-gcm/v1"), ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    id: await bits("hive/server/v1"),
    metaRoom: await bits("hive/meta/v1"),
    roomFor: (channelId) => bits("hive/channel/v1/" + channelId),
  };
}
// zip: [0x00] + deflate-raw(JSON) instead of the JSON (long messages; 0x00 never starts JSON)
export async function seal(key, aad, obj, zip = false) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  let pt = enc.encode(JSON.stringify(obj));
  if (zip) { const z = deflateRawSync(pt); pt = new Uint8Array(z.length + 1); pt.set(z, 1); }
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, pt);
  return { iv: b64u(iv), ct: b64u(new Uint8Array(ct)) };
}
export async function unseal(key, aad, iv, ct) {
  const pt = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode(aad) }, key, unb64u(ct)));
  return JSON.parse(dec.decode(pt[0] === 0 ? inflateRawSync(pt.subarray(1), { maxOutputLength: ZIP_OUT_MAX }) : pt));
}
// a plain row's compressed text ({t: {z}}) back to a string, before its signature is checked
export function plainUnzip(p) {
  if (p && p.t && typeof p.t === "object" && typeof p.t.z === "string") {
    try { p.t = dec.decode(inflateRawSync(unb64u(p.t.z), { maxOutputLength: LONG_MAX * 4 })); } catch { p.t = ""; }
  }
  return p;
}
export async function decryptFile(key, path, iv, bytes) {
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode("file:" + path) }, key, bytes));
}
// the sender id this MCP server used before it signed (stable per server): still sent as "lme" with
// edits/deletes/reactions, so messages from before signing can be edited where the app allows it
export async function senderId(secret) {
  return "claude-" + hex(await subtle.digest("SHA-256", enc.encode(secret + "mcp"))).slice(0, 12);
}

// ---------- identity and signatures (mirrors the same section of app.js) ----------
// Signed event: {k, ...fields, n, s: uid, v: 2, nc: 12-byte nonce, ts: ms, pk: raw public key, sig}
//   sig = ECDSA-SHA256 over canon(event without sig) + "|" + server id + "|" + room
//   uid = b64u(sha256(raw public key)).slice(0, 22)
// It counts when the signature checks out, uid == hash(pk), no earlier row used the same nonce, and
// ts is within 10 minutes of the row's created_at.
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_SIG = { name: "ECDSA", hash: "SHA-256" };
const TS_SKEW = 10 * 60 * 1000;
const UID_RE = /^[A-Za-z0-9_-]{22}$/;
const FX_KINDS = new Set(["edit", "del", "react"]);
// the database's clock minus ours. from: "insert" once measured from the created_at of one of our own
// inserts (like app.js), "date" while only an HTTP Date header has been seen (before the first insert)
export const CLOCK = { off: 0, from: null };
// disappearing messages (see app.js): exp (epoch ms, the database's clock) in the signed payload; a
// channel's timer from {k:"channel-settings", id, ttl: seconds}; expires_at on the row for hive_sweep()
const TTL_STEPS = [0, 300, 3600, 28800, 86400, 604800];
const PER_MSG_MIN = 60, PER_MSG_MAX = 7 * 86400;
const nowSrv = () => Date.now() + CLOCK.off;
const expField = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
let expiresColumn = null; // does the database have setup-disappearing.sql's expires_at? (null: not known yet)
// view-once mode (see app.js, "view-once mode"): {k:"server-setting", key:"viewonce", value:"on"|"off", grace,
// max} in the settings log (srv.voLog, by row id; any signed one counts here, there is no role replay). A
// message is view-once when the mode was on as of its row: exp also created_at + max (sent with that too). Seen
// rows {k:"seen", ids, exp} (signed) say who saw what when. A view-once message is gone `grace` after everyone
// in the roster (not left, joined before it, other than the sender) saw it, and for this MCP server `grace`
// after it saw someone else's message itself. Reading one with hive_read / hive_wait_for_messages counts as
// seeing it: a seen row goes out (the app's rule: what was on screen). Bans, kicks and channel access aren't
// tracked here, so "everyone" may wait for more people than the app does: never earlier than the app.
const VO_GRACE = [10, 30, 60, 300], VO_MAX = [86400, 604800];
const voNorm = (m) => ({ grace: VO_GRACE.includes(m.grace) ? m.grace : 30, max: VO_MAX.includes(m.max) ? m.max : 86400 });
const voAt = (srv, rowId) => { let c = null; for (const e of srv.voLog || []) { if (e.id < rowId) c = e.cfg; else break; } return c; };
const voNow = (srv) => (srv.voLog && srv.voLog.length ? srv.voLog[srv.voLog.length - 1].cfg : null);
export const rand = (n) => b64u(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export async function uidOf(raw) { return b64u(new Uint8Array(await subtle.digest("SHA-256", raw))).slice(0, 22); }
// canonical JSON: keys sorted at every level, undefined left out (what JSON.parse gives back)
export function canon(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => canon(x === undefined ? null : x)).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
// s: {id: server id, lme: old sender id or null}; who: {uid, pk, priv}
export async function signEvent(s, room, body, who) {
  const o = JSON.parse(JSON.stringify({ ...body, s: who.uid, v: 2, nc: rand(12), ts: Math.round(Date.now() + CLOCK.off), pk: who.pk }));
  delete o.sig;
  if (FX_KINDS.has(o.k) && s.lme && s.lme !== who.uid) o.lme = s.lme;
  const sig = await subtle.sign(ECDSA_SIG, who.priv, enc.encode(canon(o) + "|" + s.id + "|" + room));
  o.sig = b64u(new Uint8Array(sig));
  return o;
}
const clampOff = (off) => (Math.abs(off) < 2000 || Math.abs(off) > 7 * 86400e3 ? 0 : off);
// t0: Date.now() just before the insert request
export function noteClock(row, t0) {
  const at = row && Date.parse(row.created_at);
  if (!at) return;
  CLOCK.off = clampOff(at - (t0 + Date.now()) / 2);
  CLOCK.from = "insert";
}
// a first guess before our first insert: the response's Date header (whole seconds, so +500 ms)
export function noteDateHeader(res, t0) {
  if (CLOCK.from === "insert") return;
  const at = Date.parse(res.headers.get("date") || "");
  if (!at) return;
  CLOCK.off = clampOff(at + 500 - (t0 + Date.now()) / 2);
  CLOCK.from = "date";
}
const pkCache = new Map(); // pk -> Promise<{key, uid} | null>
function importPk(pk) {
  let p = pkCache.get(pk);
  if (!p) {
    p = (async () => {
      try {
        const raw = unb64u(pk);
        if (raw.length !== 65) return null;
        return { key: await subtle.importKey("raw", raw, ECDSA, false, ["verify"]), uid: await uidOf(raw) };
      } catch { return null; }
    })();
    if (pkCache.size > 5000) pkCache.clear();
    pkCache.set(pk, p);
  }
  return p;
}
// s: {id, verCache: Map, nonces: Map}. {ok: true, uid} or {ok: false, why: "unsigned" | "bad" | "stale" | "replay"}
export async function verifyRow(s, row, p) {
  const key = String(row.id);
  const hit = s.verCache.get(key);
  if (hit) return hit;
  const r = await verifyEvent(s, row, p);
  if (!s.verCache.has(key)) s.verCache.set(key, r);
  return s.verCache.get(key);
}
export async function verifyEvent(s, row, p) {
  if (!p || typeof p !== "object" || p.v !== 2 || typeof p.sig !== "string") return { ok: false, why: "unsigned" };
  if (typeof p.pk !== "string" || typeof p.s !== "string" || !UID_RE.test(p.s) || typeof p.nc !== "string" || p.nc.length < 8 || p.nc.length > 40 || typeof p.ts !== "number") return { ok: false, why: "bad" };
  if (!(Math.abs(p.ts - Date.parse(row.created_at)) <= TS_SKEW)) return { ok: false, why: "stale" };
  const k = await importPk(p.pk);
  if (!k || k.uid !== p.s) return { ok: false, why: "bad" };
  const { sig, ...rest } = p;
  let good = false;
  try { good = await subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + s.id + "|" + row.room)); } catch {}
  if (!good) return { ok: false, why: "bad" };
  // the same signed event copied into another row is a replay; the lowest row id keeps it
  const id = Number(row.id), prev = s.nonces.get(p.nc);
  if (prev != null && prev !== id) {
    if (prev < id) return { ok: false, why: "replay" };
    s.verCache.set(String(prev), { ok: false, why: "replay" });
  }
  s.nonces.set(p.nc, id);
  return { ok: true, uid: p.s };
}

// The signing identity lives in a JSON config file as identity: {v, at, priv: JWK, pub: JWK}.
// create: make one (and write it to the file) when the file has none. Never logged.
function readJsonFile(path) {
  if (!existsSync(path)) return null;
  let conf;
  // no e.message: newer Node quotes part of the file in it, and the file holds the private key
  try { conf = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")); }
  catch { fail(`The config file ${path} is not valid JSON. Fix it or delete it.`); }
  if (!conf || typeof conf !== "object" || Array.isArray(conf)) fail(`The config file ${path} must hold a JSON object.`);
  return conf;
}
async function importIdentity(path, saved) {
  try {
    const priv = await subtle.importKey("jwk", saved.priv, ECDSA, true, ["sign"]);
    const pub = await subtle.importKey("jwk", saved.pub, ECDSA, true, ["verify"]);
    const probe = enc.encode("hive-identity-check");
    if (!(await subtle.verify(ECDSA_SIG, pub, await subtle.sign(ECDSA_SIG, priv, probe), probe))) throw new Error("pair");
    const raw = new Uint8Array(await subtle.exportKey("raw", pub));
    return { uid: await uidOf(raw), pk: b64u(raw), priv };
  } catch {
    fail(`The signing identity in ${path} is unreadable. Remove its "identity" entry to make a new one (that is a new person to Hive: roles given to the old one don't carry over).`);
  }
}
export async function loadIdentity(path, { create = true } = {}) {
  const conf = readJsonFile(path);
  if (conf && conf.identity) return importIdentity(path, conf.identity);
  if (!create) return null;
  const kp = await subtle.generateKey(ECDSA, true, ["sign", "verify"]);
  const identity = { v: 1, at: Date.now(), priv: await subtle.exportKey("jwk", kp.privateKey), pub: await subtle.exportKey("jwk", kp.publicKey) };
  // read again right before writing: another process may have made one meanwhile (then that one wins)
  const now = readJsonFile(path) || {};
  if (now.identity) return importIdentity(path, now.identity);
  writeConfig(path, { ...now, identity });
  return importIdentity(path, identity);
}
const identities = new Map(); // config path -> Promise<identity>
function myIdentity() {
  const path = configPath();
  if (!identities.has(path)) {
    const p = loadIdentity(path);
    p.catch(() => identities.delete(path));
    identities.set(path, p);
  }
  return identities.get(path);
}

// ---------- emoji (same checks as oneEmoji in app.js) ----------
const EMOJI_TEST = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
const ONE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function normEmoji(e) {
  const cps = [...e];
  return cps.length === 2 && cps[1] === "️" && /\p{Emoji_Presentation}/u.test(cps[0]) ? cps[0] : e;
}
export function oneEmoji(e) {
  if (typeof e !== "string" || !e || e.length > 32 || !ONE_EMOJI.test(e) || !EMOJI_TEST.test(e)) return null;
  let n = 0;
  for (const _ of graphemes.segment(e)) if (++n > 1) return null;
  return normEmoji(e);
}

// ---------- files ----------
export function cleanFiles(list, plain, serverId) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, MAX_FILES)) {
    if (!f || typeof f.p !== "string" || !f.p.startsWith(serverId + "/") || !/^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/.test(f.p)) continue;
    if (!plain && (typeof f.iv !== "string" || f.iv.length > 32)) continue;
    out.push({
      p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
      type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
      size: Number.isFinite(f.size) ? f.size : 0,
      w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
    });
  }
  return out;
}
// what the bytes really are (the type in a message is whatever the sender claimed)
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 6 && dec.decode(b.subarray(0, 4)) === "GIF8") return "image/gif";
  if (b.length > 12 && dec.decode(b.subarray(0, 4)) === "RIFF" && dec.decode(b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rb|php|java|kt|c|h|cpp|hpp|cs|go|rs|sh|ps1|bat|sql|ya?ml|toml|ini|cfg|conf|log|env|svg)$/i;
function looksText(f, bytes) {
  const typed = /^text\//.test(f.type) || /(json|xml|javascript|csv|yaml|sql|x-sh)/.test(f.type) || TEXT_EXT.test(f.name);
  if (!typed && f.type && f.type !== "application/octet-stream") return false;
  const head = bytes.subarray(0, 4096);
  if (head.includes(0)) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, MAX_TEXT))); } catch (e) {
    // a multi-byte character cut at the boundary is fine
    if (bytes.length <= MAX_TEXT) return false;
  }
  return true;
}

// ---------- config ----------
const configPath = () => process.env.HIVE_MCP_CONFIG || join(homedir(), ".hive-mcp.json");
function readConfig() {
  const path = configPath();
  const conf = readJsonFile(path);
  return conf ? { path, conf } : { path, conf: {}, missing: true };
}
// owner-only (0600) on Unix; on Windows Node can only set the read-only bit, so the file is as private
// as the folder it is in (the user profile, which only the user and administrators can read)
function writeConfig(path, conf) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(conf, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
  try { chmodSync(path, 0o600); } catch {}
}
function supabaseSettings(conf) {
  let url = process.env.HIVE_SUPABASE_URL || conf.supabaseUrl;
  let key = process.env.HIVE_SUPABASE_KEY || conf.supabaseKey || conf.supabaseAnonKey;
  if (!url || !key) {
    try {
      const js = readFileSync(join(here, "..", "config.js"), "utf8");
      url ||= js.match(/supabaseUrl:\s*["']([^"']+)["']/)?.[1];
      key ||= js.match(/supabaseAnonKey:\s*["']([^"']+)["']/)?.[1];
    } catch {}
  }
  if (!url || !key) fail("No Supabase URL/key found. Set HIVE_SUPABASE_URL and HIVE_SUPABASE_KEY, or put supabaseUrl/supabaseKey in " + configPath() + ".");
  return { url: String(url).replace(/\/+$/, ""), key: String(key) };
}
function serverEntries(conf) {
  const list = Array.isArray(conf.servers) ? conf.servers : [];
  const out = [], bad = [];
  list.forEach((e, i) => {
    const text = typeof e === "string" ? e : e && (e.invite || e.secret || e.link);
    const secret = secretFrom(text);
    if (secret) { if (!out.includes(secret)) out.push(secret); } else bad.push(i + 1);
  });
  return { secrets: out, bad };
}
function context() {
  const { path, conf } = readConfig();
  const notice = conf.resetNotice && typeof conf.resetNotice === "object" && Number.isInteger(conf.resetNotice.epoch) ? conf.resetNotice : null;
  return { path, conf, sb: supabaseSettings(conf), name: clean(conf.name, 30) || "Claude", ...serverEntries(conf), resetNotice: notice };
}

// ---------- Supabase REST ----------
function withTimeout(signal) {
  const t = AbortSignal.timeout(FETCH_TIMEOUT);
  return signal ? AbortSignal.any([signal, t]) : t;
}
async function rest(ctx, query, { body, signal } = {}) {
  const headers = { apikey: ctx.sb.key, "Content-Type": "application/json" };
  if (body) headers.Prefer = "return=representation";
  let r;
  const t0 = Date.now();
  try {
    r = await fetch(`${ctx.sb.url}/rest/v1/messages${body ? "" : "?" + query}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: withTimeout(signal) });
  } catch (e) {
    if (signal?.aborted) throw e;
    fail(`Couldn't reach the Hive database (${e.name === "TimeoutError" ? "timeout" : e.cause?.code || e.message}).`);
  }
  if (!r.ok) fail(`The Hive database said HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 300)}`);
  noteDateHeader(r, t0);
  const data = await r.json();
  if (body) noteClock(Array.isArray(data) ? data[0] : data, t0);
  return data;
}
const ROW = "select=id,room,iv,ct,created_at";
const ts = (t) => encodeURIComponent(t);

// ---------- Hive resets ----------
// reset-everything.sql deletes every account, server and message of the Hive and adds 1 to its reset
// count; hive_reset_info() (setup-reset.sql) says so: {epoch, at, note, scope}. A config file remembers
// the last count it dealt with in "resetEpoch" (none: 0). When the database's is higher, the servers in
// the config no longer exist (their rows are gone): they are dropped, the count is noted, and
// "resetNotice" stays in the file until hive_list_servers has shown it once. The identity stays: it is
// this machine's own signing key, not an account, and nothing in the database held it (a new server
// sees the same "Claude" again). Only the scope "all" exists so far; a partial reset that keeps servers
// (say "accounts") would return before dropping them in applyReset.
// No hive_reset_info (not set up: HTTP 404), offline or slow: nothing happens.
export async function fetchResetInfo(sb, signal) {
  try {
    const r = await fetch(`${sb.url}/rest/v1/rpc/hive_reset_info`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: "{}", signal: withTimeout(signal) });
    if (!r.ok) return null;
    const d = await r.json();
    const epoch = Number(d && d.epoch);
    if (!Number.isInteger(epoch) || epoch < 0) return null;
    const at = d.at && Number.isFinite(Date.parse(d.at)) ? new Date(Date.parse(d.at)).toISOString() : null;
    return { epoch, at, note: clean(d.note, 500) || null, scope: typeof d.scope === "string" ? d.scope : "all" };
  } catch { return null; }
}
// a reset the config file at path hasn't dealt with yet: drop its servers, note the count.
// Returns null when there was nothing to do (or no file), else {epoch, dropped: number of servers}.
export function applyReset(path, info) {
  if (!info) return null;
  const conf = readJsonFile(path);
  if (!conf) return null; // never makes a config file
  const seen = Number.isInteger(conf.resetEpoch) ? conf.resetEpoch : 0;
  if (info.epoch <= seen) return null;
  const list = Array.isArray(conf.servers) ? conf.servers : [];
  const next = { ...conf, resetEpoch: info.epoch };
  if (list.length) {
    next.servers = [];
    next.resetNotice = { epoch: info.epoch, at: info.at, note: info.note, dropped: list.length };
  }
  writeConfig(path, next);
  return { epoch: info.epoch, dropped: list.length };
}
// what to tell about a reset notice ({epoch, at, note, dropped})
export function resetText(n, path) {
  const when = n.at ? ` on ${n.at.slice(0, 16).replace("T", " ")} UTC` : "";
  return `Hive was reset${when} (reset #${n.epoch})${n.note ? `: "${n.note}"` : ""}. Every server, message and account in it was deleted, `
    + `so the ${n.dropped === 1 ? "server" : n.dropped + " servers"} configured here ${n.dropped === 1 ? "was" : "were"} removed from ${path}. `
    + "Add new ones with hive_add_server (an invite link from the new servers).";
}
// once per process start, and again after RESET_EVERY: before any tool reads the config's servers
const RESET_EVERY = 5 * 60e3;
let resetAsked = 0;
async function resetCheck(ctx, signal) {
  if (Date.now() - resetAsked < RESET_EVERY) return ctx;
  resetAsked = Date.now();
  const r = applyReset(ctx.path, await fetchResetInfo(ctx.sb, signal));
  if (!r) return ctx;
  if (r.dropped) {
    servers.clear(); // the states of the dropped servers
    log(`Hive was reset (#${r.epoch}): removed ${r.dropped} server(s) from ${ctx.path}`);
  }
  return context();
}
// hive_list_servers showed it: out of the config file
function resetShown(path) {
  const conf = readJsonFile(path);
  if (conf && conf.resetNotice) { const { resetNotice, ...rest } = conf; writeConfig(path, rest); }
}

// ---------- server state ----------
const servers = new Map(); // url|secret -> Promise<state>
function serverState(ctx, secret) {
  const k = ctx.sb.url + "|" + secret;
  if (!servers.has(k)) {
    const p = (async () => {
      const d = await deriveServer(secret);
      const who = await myIdentity();
      return {
        secret, ...d, who, me: who.uid, lme: await senderId(secret), name: null,
        channels: new Map(), chOrder: [], rooms: new Map(),
        metaSeen: new Set(), metaLastId: 0, metaAt: 0, cursors: new Map(), cursorAll: null,
        // governance, a light version of app.js's: who owns the server since which meta row, the
        // self-signed roster, and the signature checks (cache by row id, nonces seen)
        metaCount: 0, securedAt: 0, owner: null, deleted: false, roster: new Map(), rosterTry: null, voLog: [],
        roles: new Map(), memberRoles: new Map(), // the light role replay (who may clear a channel)
        verCache: new Map(), nonces: new Map(),
      };
    })();
    p.catch(() => servers.delete(k));
    servers.set(k, p);
  }
  return servers.get(k);
}

async function applyMeta(srv, m) {
  if (!m || typeof m !== "object") return;
  if (m.k === "server" || m.k === "rename-server") {
    const n = clean(m.name, 60);
    if (n) srv.name = n;
  } else if (m.k === "channel") {
    if (typeof m.id !== "string" || srv.channels.has(m.id)) return;
    const room = await srv.roomFor(m.id);
    srv.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room, plain: m.plain === true, topic: "", ttl: 0, ttlLog: [] });
    srv.chOrder.push(m.id);
    srv.rooms.set(room, m.id);
  } else if (m.k === "rename-channel") {
    const c = srv.channels.get(m.id);
    if (c) c.name = channelSlug(m.name);
  } else if (m.k === "topic") {
    const c = srv.channels.get(m.id);
    if (c) c.topic = clean(m.topic, 200);
  } else if (m.k === "delete-channel") {
    const c = srv.channels.get(m.id);
    if (!c) return;
    srv.channels.delete(m.id);
    srv.chOrder = srv.chOrder.filter((x) => x !== m.id);
    srv.rooms.delete(c.room);
  } else if (m.k === "order" && Array.isArray(m.ids)) {
    const want = m.ids.filter((id) => srv.chOrder.includes(id));
    srv.chOrder = [...new Set([...want, ...srv.chOrder])];
  } // unknown kinds: ignore
}

// One settings-log row, in id order. Like authorize/applyGov in app.js, minus roles and permissions:
// - forged, replayed or stale signatures never count;
// - "genesis" (signed, the very first event) or "claim" (signed, while nobody owns it) make the server
//   owned from that row on; "owner" (signed by the owner) transfers it; "delete-server" ends it;
// - roster events (member/profile/leave) count only when signed, by their signer;
// - once owned, unsigned events are ignored. Signed channel/server changes are applied WITHOUT checking
//   the signer's permissions (no role replay here), and kicks, bans, timeouts and rekeys are not tracked.
const SELF_KINDS = new Set(["member", "profile", "leave"]);
// A light role replay, only for who may clear a channel (Manage messages; app.js: "clearing a channel"):
// roles and who has them, from "role" / "role-delete" / "member-roles" events signed by the owner, or by
// someone with Manage roles who doesn't hand out a permission they don't have. app.js also checks the role
// order, channel overrides, timeouts and bans; this doesn't, so it can only let through a clear by someone
// who was given Manage messages somewhere (or Administrator), never one by a plain member.
const PB = { ADMIN: 1, MANAGE_ROLES: 4, MANAGE_CHANNELS: 8, MANAGE_MESSAGES: 64 };
function permsOf(srv, uid) { // -1: everything (nobody owns the server, the owner, Administrator)
  if (!srv.securedAt || uid === srv.owner) return -1;
  let p = srv.roles.get("everyone") ?? 0;
  for (const rid of srv.memberRoles.get(uid) || []) p |= srv.roles.get(rid) ?? 0;
  return p & PB.ADMIN ? -1 : p;
}
function roleRow(srv, actor, m) {
  const mine = permsOf(srv, actor), owner = mine === -1;
  if (!owner && !(mine & PB.MANAGE_ROLES)) return;
  if (m.k === "role") {
    if (typeof m.rid !== "string") return;
    const old = srv.roles.get(m.rid) ?? 0, perms = Number.isInteger(m.perms) ? m.perms : old;
    if (!owner && (perms & ~old & ~mine)) return;
    srv.roles.set(m.rid, perms);
  } else if (m.k === "role-delete") {
    if (typeof m.rid === "string" && m.rid !== "everyone") srv.roles.delete(m.rid);
  } else if (typeof m.uid === "string" && Array.isArray(m.roles)) {
    const had = srv.memberRoles.get(m.uid) || [];
    const roles = [...new Set(m.roles.filter((r) => typeof r === "string" && r !== "everyone" && srv.roles.has(r)))].slice(0, 50);
    if (!owner && roles.some((r) => !had.includes(r) && (srv.roles.get(r) & ~mine))) return;
    srv.memberRoles.set(m.uid, roles);
  }
}
async function metaRow(srv, row, m) {
  if (!m || typeof m !== "object" || typeof m.k !== "string") return;
  srv.metaCount++;
  const ver = await verifyRow(srv, row, m);
  if (srv.deleted || (ver.why && ver.why !== "unsigned")) return;
  const actor = ver.ok ? ver.uid : null, k = m.k, id = Number(row.id);
  if (k === "genesis") {
    if (actor && srv.metaCount === 1) { srv.securedAt = id; srv.owner = actor; const n = clean(m.name, 60); if (n) srv.name = n; }
    return;
  }
  if (k === "claim") { if (actor && !srv.securedAt) { srv.securedAt = id; srv.owner = actor; } return; }
  if (SELF_KINDS.has(k)) {
    if (!actor) return;
    const old = srv.roster.get(actor);
    if (k === "leave") { if (old) srv.roster.set(actor, { ...old, left: true }); return; }
    const has = (x) => Object.prototype.hasOwnProperty.call(m, x);
    srv.roster.set(actor, { name: clean(m.name, 30) || clean(m.n, 30) || "someone", left: false, bot: has("bot") ? m.bot === true : !!(old && old.bot),
      joinedId: !old || old.left ? id : old.joinedId }); // the row of the latest (re)join (view-once: who has to see what)
    return;
  }
  // view-once mode: signed, any member (see VO_GRACE above)
  if (k === "server-setting" && m.key === "viewonce") {
    if (actor && (m.value === "on" || m.value === "off")) srv.voLog.push({ id, cfg: m.value === "on" ? voNorm(m) : null });
    return;
  }
  // the disappearing-messages timer (the only channel setting this server uses): signed, a known step;
  // in a server nobody owns only an event that carries nothing but ttl (as app.js). Like the other
  // channel changes here, Manage channels isn't checked in owned servers.
  // issue mode (app.js "issue mode"): {issues, issueTriage} in channel-settings, signed, Manage channels (the light
  // role replay), only once the server is owned (app.js refuses channel settings in a server nobody owns). Kept per
  // channel as a log by row id: whether a message was an issue by itself depends on the mode as of its row.
  if (k === "channel-settings" && ("issues" in m || "issueTriage" in m)) {
    const c = srv.channels.get(m.id);
    const ok = actor && srv.securedAt && permsOf(srv, actor) & PB.MANAGE_CHANNELS && (!("issues" in m) || typeof m.issues === "boolean")
      && (!("issueTriage" in m) || m.issueTriage === null || m.issueTriage === "everyone");
    if (c && ok) {
      const was = issueAt(c, Infinity);
      (c.issLog ||= []).push({ id, on: "issues" in m ? m.issues : was.on, tri: "issueTriage" in m ? m.issueTriage === "everyone" : was.tri });
    }
  }
  if (k === "channel-settings") {
    if (!actor || !("ttl" in m) || !TTL_STEPS.includes(m.ttl) || (!srv.securedAt && ("slow" in m || "ann" in m))) return;
    const c = srv.channels.get(m.id);
    if (c) { c.ttl = m.ttl; c.ttlLog.push({ id, ttl: m.ttl }); }
    return;
  }
  // a cleared channel (app.js, "clearing a channel"): signed; Manage messages (the light role replay above)
  // once owned. Rows of the channel up to min(upto, this row) aren't returned anymore (buildChannel)
  if (k === "channel-clear") {
    const c = srv.channels.get(m.id);
    if (actor && c && Number.isSafeInteger(m.upto) && m.upto >= 1 && permsOf(srv, actor) & PB.MANAGE_MESSAGES) c.clearTo = Math.max(c.clearTo || 0, Math.min(m.upto, id));
    return;
  }
  if (!srv.securedAt) return applyMeta(srv, m); // nobody owns it: old rules, anyone may change anything
  if (!actor) return;
  if (k === "role" || k === "role-delete" || k === "member-roles") return roleRow(srv, actor, m);
  if (k === "owner") { if (actor === srv.owner && typeof m.uid === "string" && UID_RE.test(m.uid)) srv.owner = m.uid; return; }
  if (k === "delete-server") { if (actor === srv.owner) srv.deleted = true; return; }
  return applyMeta(srv, m);
}

// meta log (server name + channel list), loaded incrementally by row id (like app.js):
// the whole log, oldest id first, so junk rows can't push the real events out of a window,
// and a forward-dated created_at can't hide the rows after it. At most 50 pages per call.
async function refreshMeta(ctx, srv, { force = false, signal } = {}) {
  if (!force && Date.now() - srv.metaAt < 2000) return srv;
  for (let page = 0; page < 50; page++) {
    const q = `room=eq.${srv.metaRoom}&${ROW}&id=gt.${srv.metaLastId}&order=id.asc&limit=1000`;
    const rows = await rest(ctx, q, { signal });
    for (const r of rows) {
      const id = String(r.id);
      if (Number(r.id) > srv.metaLastId) srv.metaLastId = Number(r.id);
      if (srv.metaSeen.has(id)) continue;
      srv.metaSeen.add(id);
      let m;
      try { m = await unseal(srv.key, srv.metaRoom, r.iv, r.ct); } catch { continue; }
      await metaRow(srv, r, m);
    }
    if (rows.length < 1000) break;
  }
  srv.metaAt = Date.now();
  return srv;
}

async function allServers(ctx, signal) {
  const list = await Promise.all(ctx.secrets.map((s) => serverState(ctx, s)));
  await Promise.all(list.map((srv) => refreshMeta(ctx, srv, { signal })));
  return list;
}
const shortId = (srv) => srv.id.slice(0, 12);
const label = (srv) => srv.name || "(unnamed server " + shortId(srv) + ")";

async function findServer(ctx, spec, signal) {
  if (!ctx.secrets.length) fail((ctx.resetNotice ? resetText(ctx.resetNotice, ctx.path) + " " : "") + `No Hive servers are configured. Add one with hive_add_server (an invite link like https://…/hive/#<secret>), or list invite links under "servers" in ${ctx.path}.`);
  const list = await allServers(ctx, signal);
  const names = () => list.map((s) => `"${label(s)}" (id ${shortId(s)})`).join(", ");
  if (spec == null || String(spec).trim() === "") {
    if (list.length === 1) return list[0];
    fail("Say which server. Configured: " + names());
  }
  const want = String(spec).trim().toLowerCase();
  let hits = list.filter((s) => (s.name || "").toLowerCase() === want);
  if (!hits.length && /^[0-9a-f]{6,64}$/.test(want)) hits = list.filter((s) => s.id.startsWith(want));
  if (!hits.length) hits = list.filter((s) => (s.name || "").toLowerCase().startsWith(want));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) fail(`"${spec}" matches more than one server: ${hits.map((s) => `"${label(s)}" (id ${shortId(s)})`).join(", ")}. Use the id.`);
  fail(`No server "${spec}". Configured: ${names()}`);
}

function findChannel(srv, spec) {
  const chans = srv.chOrder.map((id) => srv.channels.get(id));
  if (!chans.length) fail(`Server "${label(srv)}" has no channels (yet).`);
  if (spec == null || String(spec).trim() === "") fail(`Say which channel. "${label(srv)}" has: ${chans.map((c) => "#" + c.name).join(", ")}`);
  const raw = String(spec).trim().replace(/^#/, "");
  const want = raw.toLowerCase();
  let hits = chans.filter((c) => c.id === raw);
  if (!hits.length) hits = chans.filter((c) => c.name === want || c.id.toLowerCase() === want);
  if (!hits.length && /^[0-9a-f]{8,64}$/.test(want)) hits = chans.filter((c) => c.room.startsWith(want));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) fail(`More than one channel is called #${want} in "${label(srv)}": ids ${hits.map((c) => c.id).join(", ")}. Use the id.`);
  fail(`No channel "${spec}" in "${label(srv)}". It has: ${chans.map((c) => "#" + c.name).join(", ")}`);
}

async function resolve(ctx, args, signal, { channel = true } = {}) {
  const srv = await findServer(ctx, args.server, signal);
  const ch = channel ? findChannel(srv, args.channel) : null;
  return { srv, ch };
}

// ---------- channel events ----------
async function decodeRow(srv, ch, row) {
  let p;
  if (ch.plain) {
    if (row.iv !== PLAIN_IV) return null;
    try { p = plainUnzip(JSON.parse(row.ct)); } catch { return null; }
  } else {
    if (row.iv === PLAIN_IV) return null;
    try { p = await unseal(srv.key, row.room, row.iv, row.ct); } catch { return null; }
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  return { id: String(row.id), at: row.created_at, row, p, kind: p.k || "msg" };
}

// The gate every channel row passes (gateEvent in app.js, without the permission part).
// null: drop it. Else {ok: signed and valid, sec: the server was owned at that row, mm: may delete others'
// messages}. Not checked here: SEND/REACT/ATTACH/MANAGE_MESSAGES of non-owners, channel overrides, bans
// and timeouts. mm is only true for the owner.
async function gateRow(srv, row, p) {
  const ver = await verifyRow(srv, row, p);
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const sec = !!srv.securedAt && Number(row.id) > srv.securedAt;
  if (!sec) return { ok: ver.ok, sec: false, mm: false };
  if (!ver.ok) return (p.k || "msg") === "msg" ? { ok: false, sec: true, mm: false } : null; // shown, marked unverified
  return { ok: true, sec: true, mm: ver.uid === srv.owner };
}
// gate a batch, lowest row id first (the lowest id keeps a nonce); drops what fails
async function gateEvents(srv, events) {
  for (const ev of [...events].sort((a, b) => Number(a.id) - Number(b.id))) ev.gate = await gateRow(srv, ev.row, ev.p);
  return events.filter((ev) => ev.gate);
}
const LEGACY_GATE = { ok: false, sec: false, mm: false };
function toMsg(srv, ch, ev) {
  const p = ev.p;
  const files = cleanFiles(p.f, ch.plain, srv.id);
  const t = typeof p.t === "string" ? p.t.slice(0, LONG_MAX) : "";
  if (!t.trim() && !files.length) return null;
  const vo = voAt(srv, Number(ev.id));
  const m = { id: ev.id, at: ev.at, s: String(p.s || ""), n: clean(p.n, 30) || "someone", t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, editAt: null, reacts: new Map(),
    exp: msgExp(ch, ev, vo), rex: expField(p.rex), vo, gt: p.gt === true,
    iss0: !p.re && issueAt(ch, Number(ev.id)).on }; // issue mode as of its row: a new top-level message is an open issue
  m.exp0 = m.exp; // before "seen" shortened it
  govMsg(srv, m, ev.gate || LEGACY_GATE);
  return m;
}
// when a message disappears (0: never): its own exp, or its channel's timer as of its row (created_at + ttl),
// or view-once mode's fallback as of its row (created_at + max)
function msgExp(ch, ev, vo = null) {
  let x = expField(ev.p.exp);
  let ttl = 0;
  for (const e of ch.ttlLog || []) if (e.id < Number(ev.id)) ttl = e.ttl;
  const at = Date.parse(ev.at);
  if (ttl && at && (!x || at + ttl * 1000 < x)) x = at + ttl * 1000;
  if (vo && at && (!x || at + vo.max * 1000 < x)) x = at + vo.max * 1000;
  return x;
}
// view-once: when m goes (0: not decided yet), from who saw it when (by: uid -> ms)
function voDue(srv, m, by) {
  const gr = m.vo.grace * 1000, need = [];
  for (const [u, r] of srv.roster) if (!r.left && u !== m.s && !(r.joinedId > Number(m.id))) need.push(u);
  let all = need.length ? 0 : null;
  for (const u of need) { const at = by.get(u); if (!at) { all = null; break; } if (at > all) all = at; }
  let due = all ? all + gr : 0;
  const mine = m.s !== srv.me ? by.get(srv.me) : 0;
  if (mine && (!due || mine + gr < due)) due = mine + gr;
  return due;
}
// hive_read / hive_wait_for_messages: what was returned counts as seen (one signed seen row per channel).
// Returns nothing; the messages' exp (disappears_at) is updated to this server's own "gone for me" time.
async function markSeen(ctx, srv, ch, list, signal) {
  const ms = list.filter((m) => m.vo && m.s !== srv.me && !(m.seenBy && m.seenBy.has(srv.me))).slice(-200);
  const exp = Math.max(0, ...ms.map((m) => m.exp0 || 0));
  if (!ms.length || !(exp > nowSrv() + 5000)) return;
  try {
    const row = await insert(ctx, srv, ch, { k: "seen", ids: ms.map((m) => Number(m.id)), exp }, signal);
    const at = Date.parse(row.created_at) || nowSrv();
    for (const m of ms) { (m.seenBy ||= new Map()).set(srv.me, at); const d = at + m.vo.grace * 1000; if (!m.exp || d < m.exp) m.exp = d; }
  } catch (e) {
    if (signal?.aborted) throw e;
    log("couldn't send the seen row:", (e && e.message) || e);
  }
}
const expired = (x) => x > 0 && x <= nowSrv();
// govMsg / govFx / mayEdit / mayDelete / applyFx: as in app.js (srv.me = my uid, srv.lme = my old sender id)
function govMsg(srv, msg, gate) {
  msg.v = gate.ok; msg.sec = gate.sec;
  if (!gate.ok) { msg.ls = msg.s; if (msg.s === srv.lme && !gate.sec) msg.s = srv.me; } // my own pre-signing messages
}
function govFx(f, gate, p) {
  f.v = gate.ok; f.sec = gate.sec; f.mm = gate.mm;
  f.lme = gate.ok && typeof p.lme === "string" ? p.lme : null;
}
// a signed message only by its signer; an unsigned one by the same sender id while nobody owns the server
function mayEdit(msg, f) {
  if (msg.v) return !!f.v && f.s === msg.s;
  if (f.sec) return false;
  return f.s === msg.s || (!!msg.ls && f.s === msg.ls) || (!!f.lme && f.lme === (msg.ls || msg.s));
}
const mayDelete = (msg, f) => mayEdit(msg, f) || (!!f.sec && !!f.v && !!f.mm);
function applyFx(msg, f) {
  if (f.k === "edit") {
    if (f.t == null || !mayEdit(msg, f)) return;
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.gt = f.gt === true; msg.edited = true; msg.editAt = f.at; }
  } else if (f.k === "del") {
    if (mayDelete(msg, f)) msg.deleted = true;
  } else if (f.k === "react") {
    if (!f.e) return;
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else { who.delete(f.s); if (f.lme && !f.sec) who.delete(f.lme); }
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}
// may this MCP server edit / delete m? (what the app will accept from its next, signed, edit)
function ownMsg(srv, m) {
  if (m.v) return m.s === srv.me;
  if (srv.securedAt) return false; // owned server: unsigned messages can't be edited by anyone anymore
  return m.s === srv.me || m.s === srv.lme || m.ls === srv.lme;
}
// Issue mode (app.js "issue mode"): {k:"issue", ref, st: "open"|"doing"|"done"|"wontfix"|null} and
// {k:"issue-archive", ids: [row ids ≤ 200], un?: true}, signed, in the channel's room; the latest valid one per ref
// (row-id order) wins. Valid: Manage messages (the light role replay: roles as they are now, no channel overrides),
// everyone while issueTriage was "everyone" (as of the event's row), or the message's signed author (open / done /
// wontfix; archive their own). A top-level message posted while the channel was in issue mode is "open" by itself.
const ISS_ST = new Set(["open", "doing", "done", "wontfix"]), ISS_SELF = new Set(["open", "done", "wontfix"]);
function issueAt(ch, rowId) { let x = null; for (const e of ch.issLog || []) if (e.id < rowId) x = e; return x || { on: false, tri: false }; }
const issueOn = (ch) => issueAt(ch, Infinity).on;
function issueEvent(srv, ch, ev, iss) {
  const p = ev.p, rid = Number(ev.id);
  if (!ev.gate || !ev.gate.ok || !p.s) return; // signed only
  const e = { rid, s: String(p.s), mm: !!(permsOf(srv, String(p.s)) & PB.MANAGE_MESSAGES), tri: issueAt(ch, rid).tri };
  const add = (map, ref, x) => {
    if (!/^\d{1,18}$/.test(ref) || Number(ref) >= rid) return;
    const l = map.get(ref) || [];
    if (l.length < 200) { l.push(x); map.set(ref, l); }
  };
  if (ev.kind === "issue") { if (p.st === null || ISS_ST.has(p.st)) add(iss.st, String(p.ref ?? ""), { ...e, st: p.st }); }
  else if (Array.isArray(p.ids)) for (const x of p.ids.slice(0, 200)) add(iss.arch, String(x), { ...e, un: p.un === true });
}
function issueState(m, iss) {
  const own = (e) => !!m.v && e.s === m.s, byRow = (a, b) => a.rid - b.rid;
  let st = m.iss0 ? "open" : null, arch = false;
  for (const e of (iss.st.get(m.id) || []).sort(byRow)) if (e.mm || e.tri || (own(e) && ISS_SELF.has(e.st))) st = e.st;
  for (const e of (iss.arch.get(m.id) || []).sort(byRow)) if (e.mm || own(e)) arch = !e.un;
  return { status: st, archived: !!st && arch };
}

// events (oldest first, gated by gateEvents) -> visible chat, the way handleRow in app.js builds it
export function buildChannel(srv, ch, events) {
  const msgs = [], byId = new Map(), pendingFx = new Map(), pins = new Map(), gone = new Set(), seenBy = new Map(), iss = { st: new Map(), arch: new Map() };
  const cut = ch.clearTo || 0, cleared = (x) => /^\d{1,18}$/.test(String(x ?? "")) && Number(x) <= cut;
  for (const ev of events) {
    const p = ev.p;
    if (cut && (cleared(ev.id) || (ev.kind !== "msg" && cleared(p.ref)))) continue; // the channel was cleared after it
    if (ev.kind === "seen") { // view-once: signed only, only for earlier rows; the first time counts
      if (!ev.gate || !ev.gate.ok || !Array.isArray(p.ids)) continue;
      const at = Date.parse(ev.at), uid = String(p.s || "");
      for (const x of p.ids.slice(0, 200)) {
        const id = String(x);
        if (!/^\d{1,18}$/.test(id) || Number(id) >= Number(ev.id)) continue;
        let by = seenBy.get(id);
        if (!by) seenBy.set(id, (by = new Map()));
        if (!(by.get(uid) <= at)) by.set(uid, at);
      }
      continue;
    }
    // disappeared: the message (remembered, so what refers to it goes too), and events whose own exp passed
    if (ev.kind !== "msg" && (expired(expField(p.exp)) || gone.has(String(p.ref ?? "")))) continue;
    if (ev.kind === "msg") {
      const m = toMsg(srv, ch, ev);
      if (!m) continue;
      if (expired(m.exp)) { gone.add(m.id); continue; }
      let i = msgs.length;
      while (i > 0 && msgs[i - 1].at > m.at) i--;
      msgs.splice(i, 0, m);
      byId.set(m.id, m);
      const fx = pendingFx.get(m.id);
      if (fx) { pendingFx.delete(m.id); for (const f of fx) applyFx(m, f); }
    } else if (ev.kind === "issue" || ev.kind === "issue-archive") {
      issueEvent(srv, ch, ev, iss); // issue mode: kept, judged against its message below
    } else if (ev.kind === "pin") {
      const ref = String(p.ref || "");
      if (!ref) continue;
      if (p.on === false) pins.delete(ref); else pins.set(ref, true);
    } else if (ev.kind === "edit" || ev.kind === "del" || ev.kind === "react") {
      const f = {
        k: ev.kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: ev.at,
        t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, LONG_MAX) : null, gt: p.gt === true,
        e: oneEmoji(p.e), on: p.on !== false,
      };
      govFx(f, ev.gate || LEGACY_GATE, p);
      const ref = String(p.ref || "");
      const target = byId.get(ref);
      if (target) applyFx(target, f);
      else { const list = pendingFx.get(ref) || []; if (list.length < 100) list.push(f); pendingFx.set(ref, list); }
    }
  }
  // view-once messages: gone once seen (see voDue), else their "seen by" and how long they have left
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m.vo) continue;
    m.seenBy = seenBy.get(m.id) || new Map();
    const due = voDue(srv, m, m.seenBy);
    if (due && (!m.exp || due < m.exp)) m.exp = due;
    if (expired(m.exp)) { msgs.splice(i, 1); byId.delete(m.id); }
  }
  if (issueOn(ch)) for (const m of msgs) m.issue = issueState(m, iss); // issue mode: {status, archived} on every message
  return { msgs, byId, pins };
}

function snippet(m, max) {
  let t = (m.t || "").replace(/\s+/g, " ").trim();
  if (!t && m.files.length) t = m.files.length === 1 ? "[attachment: " + m.files[0].name + "]" : `[${m.files.length} attachments]`;
  return t.length > max ? t.slice(0, max) + "…" : t;
}
function fmtMsg(srv, m, { byId, pins, channel } = {}) {
  const o = { id: m.id, time: m.at };
  if (channel) o.channel = "#" + channel.name;
  o.author = m.n;
  o.author_id = m.s;
  if (m.s === srv.me) o.mine = true;
  o.verified = !!m.v; // signed, and the signature checks out: author_id is really who sent it
  if (!m.v && m.sec) o.unverified = "unsigned (old app): in this owned server it can't be proven who sent it";
  o.text = m.t;
  if (m.re) {
    const r = byId && byId.get(m.re);
    o.reply_to = r && !r.deleted ? { id: m.re, author: r.n, text: snippet(r, 120) } : { id: m.re, text: expired(m.rex) ? "(message disappeared)" : "(original not loaded or deleted)" };
  }
  if (m.exp) o.disappears_at = new Date(m.exp).toISOString(); // a disappearing message: gone for everyone then
  if (m.vo) { // view-once mode: gone once seen; who has seen it (besides the sender)
    o.view_once = true;
    o.seen_by = [...(m.seenBy || new Map()).keys()].filter((u) => u !== m.s).map((u) => (u === srv.me ? "you" : (srv.roster.get(u) || {}).name || "#" + u.slice(0, 6)));
  }
  if (m.edited) o.edited = true;
  if (m.gt) o.greentext = true; // the sender has greentext on: their lines starting with ">" are 4chan-style greentext, not quotes
  if (m.reacts.size) o.reactions = [...m.reacts].map(([e, who]) => ({ emoji: e, count: who.size, by: [...who.values()], ...(who.has(srv.me) ? { mine: true } : {}) }));
  if (m.files.length) o.attachments = m.files.map((f, i) => ({ index: i, name: f.name, type: f.type, size: f.size, ...(f.w ? { width: f.w, height: f.h } : {}) }));
  if (pins && pins.has(m.id)) o.pinned = true;
  if (m.issue) o.issue = m.issue; // issue mode: {status: "open"|"doing"|"done"|"wontfix"|null (not an issue), archived}
  return o;
}

// newest rows backwards until enough messages (older than `before`) are in, or maxRows
async function loadHistory(ctx, srv, ch, { before = null, need = 30, maxRows = 3000, signal } = {}) {
  const rows = new Map(), events = new Map();
  let oldest = null, more = false, latest = null, pageSize = Math.min(1000, Math.max(200, need * 4)), counted = 0;
  while (rows.size < maxRows) {
    let q = `room=eq.${ch.room}&${ROW}&order=created_at.desc,id.desc&limit=${pageSize}`;
    if (oldest) q += `&created_at=lte.${ts(oldest)}`;
    const page = await rest(ctx, q, { signal });
    let fresh = 0;
    for (const r of page) {
      const id = String(r.id);
      if (rows.has(id)) continue;
      rows.set(id, r); fresh++;
      if (!oldest || r.created_at < oldest) oldest = r.created_at;
      if (!latest || r.created_at > latest) latest = r.created_at;
      const ev = await decodeRow(srv, ch, r);
      if (!ev) continue;
      events.set(id, ev);
      if (ev.kind === "msg" && (!before || ev.at < before)) counted++;
    }
    more = page.length >= pageSize;
    if (!more || !fresh || counted >= need) break;
    pageSize = 1000;
  }
  const list = (await gateEvents(srv, [...events.values()])).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : Number(a.id) - Number(b.id)));
  return { events: list, more, latest };
}

async function fetchMessage(ctx, srv, ch, id, signal) {
  if (!/^\d+$/.test(String(id ?? "").trim())) fail(`"${id}" is not a message id. Ids are numbers, as returned by hive_read.`);
  const rows = await rest(ctx, `id=eq.${String(id).trim()}&room=eq.${ch.room}&${ROW}`, { signal });
  const ev = rows[0] && (await decodeRow(srv, ch, rows[0]));
  if (!ev || ev.kind !== "msg" || !(ev.gate = await gateRow(srv, ev.row, ev.p))) fail(`No message ${id} in #${ch.name}.`);
  const m = toMsg(srv, ch, ev);
  if (!m) fail(`Message ${id} in #${ch.name} is empty.`);
  if (expired(m.exp)) fail(`Message ${id} in #${ch.name} has disappeared (it was a disappearing message).`);
  if (Number(m.id) <= (ch.clearTo || 0)) fail(`Message ${id} in #${ch.name} is gone: a moderator cleared the channel.`);
  return m;
}
function checkOwn(srv, m, what) {
  if (ownMsg(srv, m)) return;
  if (!m.v && srv.securedAt && (m.s === srv.lme || m.ls === srv.lme || m.s === srv.me))
    fail(`Message ${m.id} was sent before this MCP server signed its messages. The server has an owner now, so unsigned messages can't be ${what} anymore.`);
  fail(`Message ${m.id} was sent by ${m.n}, not by you; only your own messages can be ${what}.`);
}

// a signed, sealed settings event (sendMeta in app.js)
async function insertMeta(ctx, srv, obj, signal) {
  const payload = await signEvent(srv, srv.metaRoom, { ...obj, by: srv.lme, n: ctx.name }, srv.who);
  const { iv, ct } = await seal(srv.key, srv.metaRoom, payload);
  const rows = await rest(ctx, null, { body: { server: srv.id, room: srv.metaRoom, iv, ct }, signal });
  return Array.isArray(rows) ? rows[0] : rows;
}
// Before speaking in a server: join its roster as a bot (signed {k:"member", name, bot: true}), or update
// the entry when the name changed. At most one try a minute per change, like rosterSync in app.js.
async function ensureMember(ctx, srv, signal) {
  const r = srv.roster.get(srv.me);
  const k = !r || r.left ? "member" : r.name !== ctx.name || !r.bot ? "profile" : null;
  if (!k) return;
  const key = k + "|" + ctx.name;
  if (srv.rosterTry && srv.rosterTry.key === key && Date.now() - srv.rosterTry.at < 60000) return;
  srv.rosterTry = { key, at: Date.now() };
  try {
    await insertMeta(ctx, srv, { k, name: ctx.name, bot: true }, signal);
    await refreshMeta(ctx, srv, { force: true, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    log("couldn't post the roster entry:", e && e.message || e); // the message itself still goes out
  }
}

async function insert(ctx, srv, ch, payload, signal) {
  if (srv.deleted) fail(`The owner deleted "${label(srv)}".`);
  await ensureMember(ctx, srv, signal);
  const body = { ...payload, n: ctx.name };
  if ((body.k || "msg") === "msg") body.es = "native";
  // ch only: the server's name must not appear in public plaintext
  if (ch.plain && (body.k || "msg") === "msg") body.ch = ch.name;
  const signed = await signEvent(srv, ch.room, body, srv.who);
  // too long for one row (long messages): compressed like app.js's rowFor; plain: only the text, after signing
  const make = async (zip) => {
    if (!ch.plain) return seal(srv.key, ch.room, signed, zip);
    const t = zip && typeof signed.t === "string" ? { z: b64u(deflateRawSync(enc.encode(signed.t))) } : signed.t;
    return { iv: PLAIN_IV, ct: JSON.stringify({ ...signed, t }) };
  };
  let { iv, ct } = await make(false);
  if (ct.length > CT_MAX && ["msg", "edit"].includes(body.k || "msg")) ({ iv, ct } = await make(true));
  if (ct.length > CT_MAX) fail("That is too long to store in one Hive row, even compressed. Send a shorter text.");
  const row = { server: srv.id, room: ch.room, iv, ct };
  // a disappearing event: expires_at too, so hive_sweep() deletes the row (setup-disappearing.sql). Without
  // that SQL (or when the database refuses the time) it goes without: apps still hide it on time.
  let dbExpiry = false;
  if (signed.exp && expiresColumn !== false) {
    try {
      const rows = await rest(ctx, null, { body: { ...row, expires_at: new Date(signed.exp).toISOString() }, signal });
      expiresColumn = true;
      return { ...(Array.isArray(rows) ? rows[0] : rows), dbExpiry: true };
    } catch (e) {
      if (signal?.aborted || !(e instanceof UserError) || !/expires_at|permission denied|PGRST204|42703|hive-expiry/i.test(e.message)) throw e;
      if (!/hive-expiry/i.test(e.message)) { expiresColumn = false; log("the database has no expires_at (setup-disappearing.sql not run): disappearing messages are only hidden, not deleted"); }
    }
  }
  const rows = await rest(ctx, null, { body: row, signal });
  return { ...(Array.isArray(rows) ? rows[0] : rows), dbExpiry };
}
// exp for an event about message m (react/edit/delete): the same as m's, never later
const sameExp = (m) => (m.exp ? { exp: m.exp } : {});

function checkText(text) {
  if (typeof text !== "string" || !text.trim()) fail("text is empty.");
  if (text.length > LONG_MAX) fail(`text is ${text.length} characters; Hive allows ${LONG_MAX} per message (over ${MAX_LEN} only with Send long messages). Split it into several messages.`);
  return text;
}
const intArg = (v, def, min, max) => { const n = v == null || v === "" ? def : Math.floor(Number(v)); if (!Number.isFinite(n)) return def; return Math.min(max, Math.max(min, n)); };

// message id or ISO time -> created_at to compare against
async function timeArg(ctx, srv, ch, v, what, signal) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) {
    const q = ch ? `id=eq.${s}&room=eq.${ch.room}&select=created_at` : `id=eq.${s}&server=eq.${srv.id}&select=created_at`;
    const rows = await rest(ctx, q, { signal });
    if (!rows.length) fail(`${what}: no message ${s}${ch ? " in #" + ch.name : ""}.`);
    return rows[0].created_at;
  }
  const d = new Date(s);
  if (isNaN(d)) fail(`${what} must be a message id or an ISO time like 2026-11-04T10:00:00Z.`);
  return d.toISOString();
}
const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("cancelled")); }, { once: true });
});

// ---------- tools ----------
const SERVER = { type: "string", description: "Server name (case-insensitive) or id from hive_list_servers. May be omitted when only one server is configured." };
const CHANNEL = { type: "string", description: "Channel name with or without '#', e.g. \"general\" or \"#general\" (case-insensitive), or its id from hive_list_channels." };
const MSG_ID = { type: "string", description: "Message id (a number, as returned by hive_read / hive_wait_for_messages)." };
const RO = { readOnlyHint: true, openWorldHint: true };

const TOOLS = [
  {
    name: "hive_list_servers", title: "List Hive servers",
    description: "List the Hive chat servers this MCP server can access (from its config file), with their channels. Start here to learn the server and channel names to use in the other hive_* tools.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO,
    async run(ctx, a, { signal }) {
      const list = ctx.secrets.length ? await allServers(ctx, signal) : [];
      const out = {
        ...(ctx.resetNotice ? { reset: resetText(ctx.resetNotice, ctx.path) } : {}),
        posting_as: ctx.name,
        ...(list.length ? { my_id: list[0].me } : {}),
        servers: list.map((s) => ({ name: label(s), id: shortId(s), owned: !!s.securedAt, ...(s.deleted ? { deleted: true } : {}), channels: s.chOrder.map((id) => "#" + s.channels.get(id).name) })),
      };
      if (!list.length) out.note = `No servers configured. Use hive_add_server with an invite link, or edit ${ctx.path}.`;
      if (ctx.bad.length) out.warning = `Config entries ${ctx.bad.join(", ")} under "servers" are not valid invite links and were skipped.`;
      for (const s of out.servers) if (!s.channels.length) s.note = "No channels found. A brand-new or wrong invite link looks like this.";
      if (ctx.resetNotice) resetShown(ctx.path); // told once
      return out;
    },
  },
  {
    name: "hive_list_channels", title: "List channels",
    description: "List the channels of one Hive server: name, id, topic, and whether it is end-to-end encrypted (normal channels) or a plaintext \"Claude channel\".",
    inputSchema: { type: "object", properties: { server: SERVER }, additionalProperties: false }, annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      return {
        server: label(srv),
        channels: srv.chOrder.map((id) => { const c = srv.channels.get(id); return { name: "#" + c.name, id: c.id, encrypted: !c.plain, ...(c.topic ? { topic: c.topic } : {}) }; }),
      };
    },
  },
  {
    name: "hive_read", title: "Read channel",
    description: "Read recent messages of a Hive channel, oldest first, as they currently look in the app (edits, deletes and reactions applied). Each message has id, time, author, text, and when present reply_to (with a snippet of the original), reactions, edited, pinned, attachments (index/name/type/size; fetch one with hive_get_attachment), disappears_at (a disappearing message; once that time has passed it is gone and not returned). In a server with view-once mode on, messages have view_once: true and seen_by, and reading them here counts as seeing them (a small signed \"seen\" row is posted): they disappear for you shortly after, and for everyone once everyone has seen them. Messages you sent through this tool have mine: true. greentext: true means the sender writes 4chan-style: lines starting with \">\" are greentext (the \">\" is part of the text, not a quote) and \">>12345\" points to message 12345. In a channel with issue mode on, every message has issue: {status: open, doing (in progress), done, wontfix, or null (not an issue); archived: true|false} (archived issues are hidden in the app's main view). verified: true means the message is signed and author_id is provably its sender; in an owned server (owned: true) unsigned messages from old app versions show with verified: false, and unsigned or forged edits, deletes and reactions are ignored. To page back, pass the id of the oldest message you have as `before`.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL,
        limit: { type: "integer", minimum: 1, maximum: 200, default: 30, description: "How many messages to return (the most recent ones before `before`)." },
        before: { type: "string", description: "Only messages older than this: a message id or an ISO time. Omit for the latest messages." },
      },
      required: ["channel"], additionalProperties: false,
    },
    annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const limit = intArg(a.limit, 30, 1, 200);
      const before = await timeArg(ctx, srv, ch, a.before, "before", signal);
      const h = await loadHistory(ctx, srv, ch, { before, need: limit + 1, signal });
      const b = buildChannel(srv, ch, h.events);
      const visible = b.msgs.filter((m) => !m.deleted && (!before || m.at < before));
      const shown = visible.slice(-limit);
      if (!before && h.latest) srv.cursors.set(ch.room, h.latest);
      await markSeen(ctx, srv, ch, shown, signal); // view-once: reading it is seeing it
      return {
        server: label(srv), channel: "#" + ch.name, encrypted: !ch.plain, owned: !!srv.securedAt, ...(ch.topic ? { topic: ch.topic } : {}),
        messages: shown.map((m) => fmtMsg(srv, m, b)),
        has_older: visible.length > limit || (h.more && !(ch.clearTo && h.events.some((e) => Number(e.id) <= ch.clearTo))), // a cleared channel: nothing before the cut
        ...(shown.length ? { oldest_id: shown[0].id } : {}),
      };
    },
  },
  {
    name: "hive_send", title: "Send message",
    description: "Post a message in a Hive channel, as the name from the config (default \"Claude\"). Text up to 2000 characters, or up to 10000 if this identity has a role with Send long messages in that server (otherwise Hive cuts it to 2000); Hive renders **bold**, *italic*, `code`, ```code blocks```, > quotes, ||spoilers|| and @name mentions. Optionally reply to a message by id. Optionally make it a disappearing message (disappear_after_seconds); in a channel with a disappearing-messages timer every message disappears after that timer anyway (the shorter of the two wins).",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL, text: { type: "string", minLength: 1, maxLength: LONG_MAX, description: "The message text." }, reply_to: { ...MSG_ID, description: "Optional: id of the message this replies to." },
        disappear_after_seconds: { type: "integer", minimum: PER_MSG_MIN, maximum: PER_MSG_MAX, description: "Optional: the message disappears for everyone after this many seconds (60 to 604800 = 7 days), and is deleted from the database." },
      },
      required: ["channel", "text"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const text = checkText(a.text);
      let after = null;
      if (a.disappear_after_seconds != null && a.disappear_after_seconds !== "") {
        after = Math.floor(Number(a.disappear_after_seconds));
        if (!Number.isFinite(after) || after < PER_MSG_MIN || after > PER_MSG_MAX) fail(`disappear_after_seconds must be ${PER_MSG_MIN} to ${PER_MSG_MAX} (7 days).`);
      }
      const payload = { k: "msg", t: text };
      if (a.reply_to != null && a.reply_to !== "") {
        const orig = await fetchMessage(ctx, srv, ch, a.reply_to, signal);
        payload.re = orig.id;
        if (orig.exp) payload.rex = orig.exp; // the app's "replying to" line can say it disappeared
      }
      const vo = voNow(srv); // view-once mode: gone once seen, at the latest after its fallback time
      const exps = [after && nowSrv() + after * 1000, ch.ttl && nowSrv() + ch.ttl * 1000, vo && nowSrv() + vo.max * 1000].filter(Boolean);
      if (exps.length) payload.exp = Math.round(Math.min(...exps));
      const row = await insert(ctx, srv, ch, payload, signal);
      const out = { sent: true, id: String(row.id), time: row.created_at, server: label(srv), channel: "#" + ch.name, as: ctx.name };
      if (vo) out.view_once = `View-once mode is on: it disappears ${vo.grace} s after everyone has seen it (at the latest at disappears_at).`;
      if (payload.exp) {
        out.disappears_at = new Date(payload.exp).toISOString();
        if (!row.dbExpiry) out.note = "Hidden for everyone at that time, but the database doesn't delete it: setup-disappearing.sql isn't run.";
      }
      return out;
    },
  },
  {
    name: "hive_react", title: "React to message",
    description: "Add (on=true, default) or remove (on=false) an emoji reaction on a message.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID, emoji: { type: "string", description: "Exactly one Unicode emoji, e.g. \"👍\" or \"🎉\" (not a :shortcode:)." }, on: { type: "boolean", default: true, description: "true adds the reaction, false removes yours." } },
      required: ["channel", "message_id", "emoji"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const e = oneEmoji(typeof a.emoji === "string" ? a.emoji.trim() : a.emoji);
      if (!e) fail(`"${a.emoji}" is not a single emoji. Pass one Unicode emoji such as 👍.`);
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      const on = a.on !== false;
      await insert(ctx, srv, ch, { k: "react", ref: m.id, e, on, ...sameExp(m) }, signal);
      return { ok: true, message_id: m.id, emoji: e, on };
    },
  },
  {
    name: "hive_edit", title: "Edit own message",
    description: "Change the text of a message you (this MCP server) sent earlier. Others' messages can't be edited.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID, text: { type: "string", minLength: 1, maxLength: LONG_MAX, description: "The new full text." } },
      required: ["channel", "message_id", "text"], additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const text = checkText(a.text);
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      checkOwn(srv, m, "edited");
      await insert(ctx, srv, ch, { k: "edit", ref: m.id, t: text, ...sameExp(m) }, signal); // an edit keeps the expiry
      return { ok: true, edited: m.id };
    },
  },
  {
    name: "hive_delete", title: "Delete own message",
    description: "Delete a message you (this MCP server) sent earlier. Others' messages can't be deleted.",
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, message_id: MSG_ID }, required: ["channel", "message_id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      checkOwn(srv, m, "deleted");
      await insert(ctx, srv, ch, { k: "del", ref: m.id, ...sameExp(m) }, signal);
      return { ok: true, deleted: m.id };
    },
  },
  {
    name: "hive_search", title: "Search channel",
    description: "Search the latest few hundred messages of a channel (messages are encrypted, so this searches locally) for a word or phrase in the text, author name or attachment names. Case-insensitive. Returns matches newest first.",
    inputSchema: {
      type: "object",
      properties: { server: SERVER, channel: CHANNEL, query: { type: "string", minLength: 1, description: "Text to look for." }, limit: { type: "integer", minimum: 1, maximum: 100, default: 20, description: "Max matches to return." } },
      required: ["channel", "query"], additionalProperties: false,
    },
    annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const needle = String(a.query || "").trim().toLowerCase();
      if (!needle) fail("query is empty.");
      const limit = intArg(a.limit, 20, 1, 100);
      const h = await loadHistory(ctx, srv, ch, { need: 500, maxRows: 2000, signal });
      const b = buildChannel(srv, ch, h.events);
      const live = b.msgs.filter((m) => !m.deleted);
      const hits = live.filter((m) => m.t.toLowerCase().includes(needle) || m.n.toLowerCase().includes(needle) || m.files.some((f) => f.name.toLowerCase().includes(needle)));
      const shown = hits.slice(-limit);
      await markSeen(ctx, srv, ch, shown, signal); // view-once: what it returns counts as seen
      return { server: label(srv), channel: "#" + ch.name, searched_messages: live.length, total_matches: hits.length, matches: shown.reverse().map((m) => fmtMsg(srv, m, b)) };
    },
  },
  {
    name: "hive_wait_for_messages", title: "Wait for new messages",
    description: "Wait (long-poll) until someone else posts a new message in a channel, or anywhere in the server when channel is omitted, then return the new messages (oldest first). Returns an empty list with timed_out: true after timeout_seconds. By default it waits for messages newer than what you last saw with hive_read / this tool in that channel (or newer than now); pass `since` to choose. Use the returned `cursor` as `since` next time to never miss anything.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: { ...CHANNEL, description: CHANNEL.description + " Omit to watch every channel of the server." },
        timeout_seconds: { type: "integer", minimum: 1, maximum: 120, default: 60, description: "Give up after this many seconds (max 120)." },
        since: { type: "string", description: "Return messages newer than this: a message id, an ISO time, or a cursor returned earlier." },
      },
      additionalProperties: false,
    },
    annotations: RO,
    async run(ctx, a, { signal, progress }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      const ch = a.channel != null && a.channel !== "" ? findChannel(srv, a.channel) : null;
      const timeout = intArg(a.timeout_seconds, 60, 1, 120);
      const scope = ch ? `room=eq.${ch.room}` : `server=eq.${srv.id}`;
      let since = await timeArg(ctx, srv, ch, a.since, "since", signal) || (ch ? srv.cursors.get(ch.room) : srv.cursorAll);
      if (!since) {
        const last = await rest(ctx, `${scope}&select=created_at&order=created_at.desc&limit=1`, { signal });
        since = last[0]?.created_at || new Date(Date.now() - 5000).toISOString();
      }
      const deadline = Date.now() + timeout * 1000;
      const seen = new Set();
      for (let n = 0; ; n++) {
        const rows = await rest(ctx, `${scope}&${ROW}&created_at=gt.${ts(since)}&order=created_at.asc,id.asc&limit=500`, { signal });
        const found = [];
        let metaChanged = false;
        for (const r of rows) {
          const id = String(r.id);
          if (seen.has(id)) continue;
          seen.add(id);
          if (r.created_at > since) since = r.created_at;
          if (r.room === srv.metaRoom) { metaChanged = true; continue; }
          found.push(r);
        }
        // new rows: the settings log too (a channel watch doesn't see it), so a clear that came with them counts
        if (metaChanged || found.length) await refreshMeta(ctx, srv, { force: true, signal });
        const got = [];
        for (const r of found) {
          const c = srv.channels.get(srv.rooms.get(r.room));
          if (!c) continue;
          const ev = await decodeRow(srv, c, r);
          if (!ev || ev.kind !== "msg" || !(ev.gate = await gateRow(srv, ev.row, ev.p))) continue;
          const m = toMsg(srv, c, ev);
          if (!m || m.s === srv.me || expired(m.exp) || Number(m.id) <= (c.clearTo || 0)) continue; // (cleared channel)
          if (issueOn(c)) m.issue = { status: m.iss0 ? "open" : null, archived: false }; // issue mode: just posted, nothing changed it yet
          let byId = null;
          if (m.re) { try { const orig = await fetchMessage(ctx, srv, c, m.re, signal); byId = new Map([[orig.id, orig]]); } catch {} }
          got.push({ m, c, byId });
        }
        // view-once: what it returns counts as seen (a seen row per channel)
        for (const c of new Set(got.map((x) => x.c))) await markSeen(ctx, srv, c, got.filter((x) => x.c === c).map((x) => x.m), signal);
        const out = got.map(({ m, c, byId }) => fmtMsg(srv, m, { byId, channel: c }));
        if (ch) srv.cursors.set(ch.room, since); else { srv.cursorAll = since; }
        if (out.length) return { server: label(srv), messages: out, cursor: since };
        if (Date.now() + POLL_MS > deadline) return { server: label(srv), messages: [], timed_out: true, cursor: since };
        progress?.(n + 1, `waiting for messages (${Math.round((deadline - Date.now()) / 1000)} s left)`);
        await sleep(POLL_MS, signal);
      }
    },
  },
  {
    name: "hive_get_attachment", title: "Get attachment",
    description: "Download and decrypt one attachment of a message. Images (PNG/JPEG/GIF/WebP up to 5 MB) come back as an image you can look at; text files (code, logs, CSV, JSON…) as text. Other files can be written to disk with save_to.",
    inputSchema: {
      type: "object",
      properties: {
        server: SERVER, channel: CHANNEL, message_id: MSG_ID,
        index: { type: "integer", minimum: 0, maximum: MAX_FILES - 1, default: 0, description: "Which attachment of the message (the `index` from hive_read)." },
        save_to: { type: "string", description: "Optional absolute file path to also save the decrypted file to." },
      },
      required: ["channel", "message_id"], additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv, ch } = await resolve(ctx, a, signal);
      const m = await fetchMessage(ctx, srv, ch, a.message_id, signal);
      if (!m.files.length) fail(`Message ${m.id} has no attachments.`);
      const i = intArg(a.index, 0, 0, MAX_FILES - 1);
      const f = m.files[i];
      if (!f) fail(`Message ${m.id} has ${m.files.length} attachment(s); index ${i} doesn't exist.`);
      let r;
      try { r = await fetch(`${ctx.sb.url}/storage/v1/object/public/${BUCKET}/${f.p}`, { signal: withTimeout(signal) }); }
      catch (e) { if (signal?.aborted) throw e; fail("Couldn't download the file: " + e.message); }
      if (!r.ok) fail(`Couldn't download the file (HTTP ${r.status}).`);
      if (Number(r.headers.get("content-length")) > MAX_FILE + 64) fail("The file is larger than Hive's 10 MB limit; not downloading it.");
      let bytes = new Uint8Array(await r.arrayBuffer());
      if (f.iv) {
        try { bytes = await decryptFile(srv.key, f.p, f.iv, bytes); } catch { fail("The file couldn't be decrypted (damaged or not from this server)."); }
      }
      const about = `${f.name} (${f.type || "unknown type"}, ${bytes.length} bytes) from ${m.n}, message ${m.id}`;
      let saved = "";
      if (a.save_to) {
        if (!isAbsolute(a.save_to)) fail("save_to must be an absolute path.");
        mkdirSync(dirname(a.save_to), { recursive: true });
        writeFileSync(a.save_to, bytes);
        saved = `\nSaved to ${a.save_to}`;
      }
      const img = sniffImage(bytes);
      if (img && bytes.length <= MAX_IMAGE) return [{ type: "text", text: about + saved }, { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: img }];
      if (img) return [{ type: "text", text: `${about}: image too large to show (over 5 MB).${saved || " Use save_to to write it to disk."}` }];
      if (looksText(f, bytes)) {
        const cut = bytes.length > MAX_TEXT;
        const text = dec.decode(cut ? bytes.subarray(0, MAX_TEXT) : bytes);
        return [{ type: "text", text: `${about}${saved}${cut ? " (first 256 KB shown)" : ""}:\n\n${text}` }];
      }
      return [{ type: "text", text: `${about}: binary file, not shown.${saved || " Use save_to to write it to disk."}` }];
    },
  },
  {
    name: "hive_add_server", title: "Add server",
    description: "Join a Hive server from its invite link (https://…/hive/#<secret>) and save it to this MCP server's config file, so the other hive_* tools can use it. The secret stays on this machine.",
    inputSchema: { type: "object", properties: { invite_link: { type: "string", description: "The invite link, or just the part after '#'." } }, required: ["invite_link"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(ctx, a, { signal }) {
      const secret = secretFrom(a.invite_link);
      if (!secret) fail("That is not a Hive invite link. It should end in # followed by 43 characters.");
      const srv = await refreshMeta(ctx, await serverState(ctx, secret), { force: true, signal });
      const { path, conf } = readConfig();
      const list = Array.isArray(conf.servers) ? conf.servers : [];
      const already = serverEntries(conf).secrets.includes(secret);
      if (!already) {
        writeConfig(path, { ...(conf.name ? {} : { name: ctx.name }), ...conf, servers: [...list, a.invite_link.trim()] });
        log("added a server to", path);
      }
      const out = { added: !already, already_configured: already, server: label(srv), id: shortId(srv), channels: srv.chOrder.map((id) => "#" + srv.channels.get(id).name), config: path };
      if (!srv.chOrder.length) out.warning = "No channels found for this link. If the server is new that's expected; otherwise check the link.";
      return out;
    },
  },
];
const byName = new Map(TOOLS.map((t) => [t.name, t]));

async function callTool(name, args, extra) {
  const tool = byName.get(name);
  try {
    const ctx = await resetCheck(context(), extra.signal);
    const res = await tool.run(ctx, args && typeof args === "object" ? args : {}, extra);
    return { content: Array.isArray(res) ? res : [{ type: "text", text: JSON.stringify(res, null, 2) }] };
  } catch (e) {
    if (extra.signal?.aborted) throw e;
    if (!(e instanceof UserError)) log(`${name} failed:`, e && e.stack || e);
    return { content: [{ type: "text", text: e instanceof UserError ? e.message : "Hive error: " + (e && e.message || e) }], isError: true };
  }
}

// ---------- MCP over stdio ----------
const INSTRUCTIONS = "Hive is a Discord-like chat. Use hive_list_servers first to see servers and channels, hive_read to catch up on a channel, hive_send to post (as the configured name), hive_wait_for_messages to wait for replies. Message ids are numbers; server/channel can be names.";
const inflight = new Map();
let out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

async function handle(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid Request" } };
  const { id, method, params = {} } = msg;
  const isReq = id !== undefined && id !== null;
  if (!method) return null; // a response from the client (we never ask for anything)
  const reply = (result) => (isReq ? { jsonrpc: "2.0", id, result } : null);
  const error = (code, message) => (isReq ? { jsonrpc: "2.0", id, error: { code, message } } : null);
  switch (method) {
    case "initialize": {
      const want = params.protocolVersion;
      return reply({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "hive", title: "Hive chat", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "notifications/initialized": return null;
    case "notifications/cancelled": { inflight.get(params.requestId)?.abort(); return null; }
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call": {
      if (!byName.has(params.name)) return error(-32602, `Unknown tool: ${params.name}`);
      const ac = new AbortController();
      if (isReq) inflight.set(id, ac);
      const token = params._meta?.progressToken;
      const progress = token != null ? (n, message) => out({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: n, message } }) : null;
      try { return reply(await callTool(params.name, params.arguments, { signal: ac.signal, progress })); }
      catch (e) { if (ac.signal.aborted) return null; throw e; }
      finally { inflight.delete(id); }
    }
    case "resources/list": return reply({ resources: [] });
    case "prompts/list": return reply({ prompts: [] });
    default: return method.startsWith("notifications/") ? null : error(-32601, `Method not found: ${method}`);
  }
}
async function dispatch(msg) {
  try { return await handle(msg); }
  catch (e) { log("internal error:", e && e.stack || e); return msg && msg.id != null ? { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "Internal error: " + (e && e.message) } } : null; }
}
async function onLine(line) {
  line = line.trim();
  if (!line) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  if (Array.isArray(msg)) {
    const res = (await Promise.all(msg.map(dispatch))).filter(Boolean);
    if (res.length) out(res);
  } else {
    const res = await dispatch(msg);
    if (res) out(res);
  }
}

export function startStdio() {
  process.on("uncaughtException", (e) => log("uncaught:", e && e.stack || e));
  process.on("unhandledRejection", (e) => log("unhandled rejection:", e && e.stack || e));
  process.stdout.on("error", () => process.exit(0)); // client went away
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); onLine(line); }
  });
  process.stdin.on("end", () => { if (buf.trim()) onLine(buf); setTimeout(() => process.exit(0), 50); });
  log(`v${VERSION} ready; config ${configPath()}`);
}

const isMain = (() => {
  try { return realpathSync(process.argv[1] || "").toLowerCase() === realpathSync(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; }
})();
if (isMain) startStdio();

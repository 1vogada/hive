#!/usr/bin/env node
// Tests for hive-mcp.mjs. No dependencies, writes nothing to the real database.
//
//   node mcp/test.mjs            all tests (the last part does read-only GETs against the real Supabase)
//   node mcp/test.mjs --offline  skip the real-database part
//
// 1. Crypto: the browser app's own functions (sliced out of ../app.js, not re-implemented) against this module's.
// 1b. Signatures: app.js's canon / signEvent / verifyRow, sliced out the same way, against this module's
//    identity file, signing and verification (both directions, plus tampered / stale / replayed events).
// 2. Protocol + tools: spawns hive-mcp.mjs and drives it over stdio against an in-process fake Supabase
//    (REST + storage, its clock 25 minutes ahead) that records every insert, then decrypts those inserts
//    with app.js's unseal and checks their signatures with app.js's verifyRow. Includes an owned server
//    (signed genesis by the app's identity) with forged, replayed, stale and unsigned events, and
//    tools/claude-channel.mjs pointed at the same fake.
// 2b. Hive reset: hive_reset_info on the fake (missing, epoch 0, then resets 1 and 2) -> the MCP server drops
//    its configured servers once, keeps its identity, says so once in hive_list_servers; claude-channel too.
// 3. Real endpoint, read-only: a freshly generated secret (a server nobody has used) -> no rows, no writes.

import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import * as mine from "./hive-mcp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "hive-mcp.mjs");
const OFFLINE = process.argv.includes("--offline");
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400) : "")); }
}
const section = (t) => console.log("\n" + t);
const newSecret = () => randomBytes(32).toString("base64url");
const tmp = mkdtempSync(join(tmpdir(), "hive-mcp-test-"));

// ---------- the app's own code, sliced out of app.js ----------
function loadAppFunctions() {
  const src = readFileSync(join(here, "..", "app.js"), "utf8");
  const between = (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a + 1);
    if (a < 0 || b < 0) throw new Error("app.js changed: can't find " + from);
    return src.slice(a, b);
  };
  const body = [
    "const enc = new TextEncoder(); const dec = new TextDecoder(); const MAX_FILES = 10; const LONG_MAX = 10000;",
    // the app keeps its identity in localStorage; here it lives in memory only
    "const store = { json: (k, d = null) => d, get: () => null, set() {}, del() {} };",
    // encryptFile / decryptFile know protected servers' key versions and private channels' keys; the test servers are legacy ones (version 0)
    "const gated = () => false, curEpoch = () => 0, epochKey = async (s) => s.key, layerOf = (iv) => ({ L: 0, iv: String(iv || '') }), chanLayer = () => null, ckKey = async () => null, ckVerKey = async () => null;",
    between("function b64u(bytes)", "const rand ="),
    between("const rand =", "// ?demo="),
    between("function clean(s, max)", "function channelSlug"),
    between("function secretFrom(text)", "async function copy("),
    between("async function deriveServer(secret)", "// ---------- identity and signatures"),
    // identity and signatures: canon, signEvent, verifyRow / verifyEvent, uidOf, CLOCK, loadIdentity
    between("// ---------- identity and signatures", "// ---------- transport"),
    between("function cleanFiles(list, plain, serverId)", "const fileCache"),
    between("const VOICE_MAX = 300", "function voiceFile(s, f)"), // voice messages: cleanVoice / voiceKeep (cleanFiles' hook)
    "return { b64u, unb64u, hex, secretFrom, deriveServer, seal, unseal, plainUnzip, deflateRaw, cleanFiles, encryptFile, canon, signEvent, verifyRow, verifyEvent, uidOf, CLOCK, ID, loadIdentity, ECDSA };",
  ].join("\n");
  return new Function(body)();
}
const app = loadAppFunctions();

// ---------- 1. crypto ----------
section("1. crypto vs app.js");
{
  const secret = newSecret();
  const a = await app.deriveServer(secret), m = await mine.deriveServer(secret);
  check("server id matches app", a.id === m.id && /^[0-9a-f]{64}$/.test(m.id));
  check("meta room matches app", a.metaRoom === m.metaRoom);
  check("channel room matches app", (await a.roomFor("abcDEF123_-x")) === (await m.roomFor("abcDEF123_-x")));
  const obj = { k: "msg", t: "héllo 🐝 <b>", n: "Ivo", s: "x1" };
  const s1 = await mine.seal(m.key, a.metaRoom, obj);
  check("module seal -> app unseal", JSON.stringify(await app.unseal(a.key, a.metaRoom, s1.iv, s1.ct)) === JSON.stringify(obj));
  const s2 = await app.seal(a.key, "room-x", obj);
  check("app seal -> module unseal", JSON.stringify(await mine.unseal(m.key, "room-x", s2.iv, s2.ct)) === JSON.stringify(obj));
  let wrongAad = false;
  try { await mine.unseal(m.key, "other-room", s2.iv, s2.ct); } catch { wrongAad = true; }
  check("wrong room (AAD) is rejected", wrongAad);
  // long messages: rows over the ct limit are sealed as [0x00] + deflate-raw(JSON), both ways
  const long = { k: "msg", t: "long message ".repeat(800), n: "x" };
  const z1 = await mine.seal(m.key, "room-z", long, true);
  check("module seal(zip) -> app unseal", JSON.stringify(await app.unseal(a.key, "room-z", z1.iv, z1.ct)) === JSON.stringify(long) && z1.ct.length < 2000, z1.ct.length);
  const z2 = await app.seal(a.key, "room-z", long, true);
  check("app seal(zip) -> module unseal", JSON.stringify(await mine.unseal(m.key, "room-z", z2.iv, z2.ct)) === JSON.stringify(long));
  // a zip bomb (a small row that inflates past the cap) is refused by both, not inflated
  const bomb = { k: "msg", t: " ".repeat(3_000_000) };
  const zb = await app.seal(a.key, "room-z", bomb, true);
  let appRefused = false, modRefused = false;
  try { await app.unseal(a.key, "room-z", zb.iv, zb.ct); } catch { appRefused = true; }
  try { await mine.unseal(m.key, "room-z", zb.iv, zb.ct); } catch { modRefused = true; }
  check("zip bomb refused by app and module", appRefused && modRefused && zb.ct.length < 12000, zb.ct.length);
  // plain channels: the text as {z} (after signing); both turn it back into the string
  const pz = { k: "msg", t: { z: app.b64u(await app.deflateRaw(new TextEncoder().encode("plain ✓ ".repeat(500)))) } };
  check("plain {z} text: app and module inflate the same", (await app.plainUnzip({ ...pz })).t === "plain ✓ ".repeat(500) && mine.plainUnzip({ ...pz }).t === "plain ✓ ".repeat(500));
  const path = a.id + "/" + app.b64u(crypto.getRandomValues(new Uint8Array(18)));
  const data = new TextEncoder().encode("file body");
  const ef = await app.encryptFile({ key: a.key }, path, data);
  check("app encryptFile -> module decryptFile", new TextDecoder().decode(await mine.decryptFile(m.key, path, ef.iv, ef.data)) === "file body");
  const files = [{ p: path, iv: ef.iv, name: "  a  b.txt ", type: "Text/Plain", size: 9 }, { p: "bad/path", iv: "x" }, { p: path, name: "noiv" }];
  check("cleanFiles same as app", JSON.stringify(mine.cleanFiles(files, false, a.id)) === JSON.stringify(app.cleanFiles(files, false, a.id)));
  // voice messages: a valid voice {d, w} on an audio file stays (d to 0.1 s); anything off is dropped and it is a plain audio file
  const vw = Array.from({ length: 64 }, (_, i) => i * 4), vf = (voice, type = "audio/webm") => ({ p: path, iv: ef.iv, name: "voice-message.webm", type, size: 9, voice });
  const vOut = app.cleanFiles([vf({ d: 12.34, w: vw, x: 1 }), vf({ d: 3, w: vw }, "image/png"), vf({ d: 400, w: vw }), vf({ d: 3, w: [1, 256] }), vf({ d: 3, w: [1.5] }), vf({ d: "3", w: vw }), vf({ d: 3, w: [] }), vf([3, vw])], false, a.id);
  check("cleanFiles keeps a valid voice field, drops bad ones", JSON.stringify(vOut[0].voice) === JSON.stringify({ d: 12.3, w: vw }) && vOut.slice(1).every((f) => !("voice" in f)) && vOut.length === 8, vOut.map((f) => f.voice));
  const link = "https://1vogada.github.io/hive/#" + secret;
  check("secretFrom(link) same as app", mine.secretFrom(link) === app.secretFrom(link) && mine.secretFrom(link) === secret);
  check("secretFrom rejects junk", mine.secretFrom("https://x/#nope") === null && mine.secretFrom("") === null && mine.secretFrom("!".repeat(43)) === null);
  const want = "claude-" + createHash("sha256").update(secret + "mcp").digest("hex").slice(0, 12);
  check("sender id = claude- + sha256(secret+mcp)[:12]", (await mine.senderId(secret)) === want, await mine.senderId(secret));
  check("oneEmoji", mine.oneEmoji("👍") === "👍" && mine.oneEmoji("👍🏽") === "👍🏽" && mine.oneEmoji("👍👍") === null && mine.oneEmoji("ok") === null);
}

// ---------- 1b. signatures: this module's signing against app.js's verification (and back) ----------
section("1b. signatures vs app.js");
// what the app's verifyRow needs to know about a server
const verState = (id) => ({ id, verCache: new Map(), nonces: new Map() });
// the uid the app computes for a JWK public key
async function uidOfJwk(jwk) {
  const k = await crypto.subtle.importKey("jwk", jwk, app.ECDSA, true, ["verify"]);
  return app.uidOf(new Uint8Array(await crypto.subtle.exportKey("raw", k)));
}
// a second person for the tests (the app's own identity is "Ivo")
async function newPerson() {
  const kp = await crypto.subtle.generateKey(app.ECDSA, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return { uid: await app.uidOf(raw), pk: app.b64u(raw), priv: kp.privateKey };
}
const isoAt = (ms) => new Date(ms).toISOString().replace("Z", "123+00:00"); // Supabase-style created_at
{
  const tricky = { z: 1, a: [3, { y: undefined, b: "é🐝\"\\", a: null }, undefined], m: { k: { c: true, b: -0.5 } }, u: undefined, s: "</script>" };
  check("canon same as app (nested, undefined, unicode)", mine.canon(tricky) === app.canon(tricky), mine.canon(tricky));
  const raw = crypto.getRandomValues(new Uint8Array(65));
  check("uidOf same as app", (await mine.uidOf(raw)) === (await app.uidOf(raw)));

  const idPath = join(tmp, "identity-test.json");
  writeFileSync(idPath, JSON.stringify({ name: "Claude", servers: [] }));
  check("loadIdentity(create: false) on a file without one -> null", (await mine.loadIdentity(idPath, { create: false })) === null);
  const who = await mine.loadIdentity(idPath);
  const saved = JSON.parse(readFileSync(idPath, "utf8"));
  check("identity is written to the config file as JWK, other keys kept", saved.name === "Claude" && Array.isArray(saved.servers) && saved.identity?.priv?.d && saved.identity.pub?.x && !saved.identity.pub.d);
  check("uid = app's hash of the public key", who.uid === (await uidOfJwk(saved.identity.pub)) && /^[A-Za-z0-9_-]{22}$/.test(who.uid));
  check("loading again gives the same identity", (await mine.loadIdentity(idPath)).uid === who.uid);
  if (process.platform !== "win32") check("config file is owner-only (0600)", (statSync(idPath).mode & 0o777) === 0o600);
  writeFileSync(idPath, JSON.stringify({ identity: { priv: { kty: "EC" }, pub: {} } }));
  let broken = "";
  try { await mine.loadIdentity(idPath); } catch (e) { broken = e.message; }
  check("a broken identity is an error, not silently replaced", /unreadable/.test(broken) && JSON.parse(readFileSync(idPath, "utf8")).identity.priv.kty === "EC", broken);

  const sid = "ab".repeat(32), room = "cd".repeat(32), now = Date.now();
  const row = (id, p, at = now) => ({ id, room, created_at: isoAt(at), p });
  const ev = await mine.signEvent({ id: sid, lme: "claude-0123456789ab" }, room, { k: "msg", t: "héllo 🐝", n: "Claude", f: [{ p: "x", w: 1 }], u: undefined }, who);
  check("signed event shape {s: uid, v: 2, nc, ts, pk, sig}", ev.s === who.uid && ev.v === 2 && ev.nc.length === 16 && Math.abs(ev.ts - now) < 5000 && ev.pk && ev.sig && !("u" in ev) && !("lme" in ev), ev);
  let v = await app.verifyEvent(verState(sid), row(1, ev), ev);
  check("module-signed msg verifies with app.js", v.ok === true && v.uid === who.uid, v);
  const fx = await mine.signEvent({ id: sid, lme: "claude-0123456789ab" }, room, { k: "edit", ref: "1", t: "x", n: "Claude" }, who);
  v = await app.verifyEvent(verState(sid), row(2, fx), fx);
  check("module-signed edit carries lme and verifies with app.js", fx.lme === "claude-0123456789ab" && v.ok === true, v);
  const tampered = { ...ev, t: "changed" };
  check("tampered text -> app says bad", (await app.verifyEvent(verState(sid), row(3, tampered), tampered)).why === "bad");
  check("other room -> app says bad", (await app.verifyEvent(verState(sid), { ...row(3, ev), room: "ef".repeat(32) }, ev)).why === "bad");
  check("other server -> app says bad", (await app.verifyEvent(verState("12".repeat(32)), row(3, ev), ev)).why === "bad");
  check("created_at 11 min away -> app says stale", (await app.verifyEvent(verState(sid), row(3, ev, now + 11 * 60e3), ev)).why === "stale");
  const st = verState(sid);
  await app.verifyRow(st, row(10, ev), ev);
  check("same event in a later row -> app says replay", (await app.verifyRow(st, row(11, ev), ev)).why === "replay");
  const forgedPk = { ...ev, s: (await newPerson()).uid };
  check("uid that isn't hash(pk) -> app says bad", (await app.verifyEvent(verState(sid), row(3, forgedPk), forgedPk)).why === "bad");

  await app.loadIdentity();
  const theirs = await app.signEvent({ id: sid, lme: null }, room, { k: "msg", t: "from the app", n: "Ivo" });
  const st2 = verState(sid);
  v = await mine.verifyRow(st2, row(20, theirs), theirs);
  check("app-signed msg verifies with this module", v.ok === true && v.uid === app.ID.uid, v);
  check("module: replay / stale / unsigned like the app", (await mine.verifyRow(st2, row(21, theirs), theirs)).why === "replay"
    && (await mine.verifyEvent(verState(sid), row(22, theirs, now - 11 * 60e3), theirs)).why === "stale"
    && (await mine.verifyEvent(verState(sid), row(23, { k: "msg" }), { k: "msg" })).why === "unsigned");
}

// ---------- fake Supabase ----------
const KEY = "test-publishable-key";
// skew: the fake database's clock runs 25 minutes ahead of this machine (in created_at and the Date
// header), so signed events only land inside the app's 10-minute window when the clock correction works
const SKEW = 25 * 60e3;
const db = { reset: null, rows: [], files: new Map(), inserts: [], insertRows: [], gets: 0, nextId: 1000, lastMs: 0, skew: SKEW, expiresCol: true };
function stamp() {
  db.lastMs = Math.max(Date.now() + db.skew, db.lastMs + 1);
  return isoAt(db.lastMs);
}
function addRow({ server, room, iv, ct }) {
  const row = { id: db.nextId++, server, room, iv, ct, created_at: stamp() };
  db.rows.push(row);
  return row;
}
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
const mock = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, Date: new Date(Date.now() + db.skew).toUTCString() }); res.end(typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body)); };
  if (u.pathname.startsWith("/storage/v1/object/public/hive/")) {
    const f = db.files.get(u.pathname.slice("/storage/v1/object/public/hive/".length));
    return f ? send(200, f, "application/octet-stream") : send(404, { error: "not found" });
  }
  // setup-reset.sql's function; db.reset = null plays a database without it (PostgREST's 404)
  if (u.pathname === "/rest/v1/rpc/hive_reset_info" && req.method === "POST" && req.headers.apikey === KEY)
    return db.reset ? send(200, db.reset) : send(404, { code: "PGRST202", message: "Could not find the function public.hive_reset_info without parameters in the schema cache" });
  if (u.pathname !== "/rest/v1/messages") return send(404, { message: "no route" });
  if (req.headers.apikey !== KEY) return send(401, { message: "bad key" });
  if (req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    // expires_at: setup-disappearing.sql (db.expiresCol false: not run, like PostgREST without the column)
    if ("expires_at" in b) {
      if (!db.expiresCol) return send(400, { code: "PGRST204", message: "Could not find the 'expires_at' column of 'messages' in the schema cache" });
      const x = Date.parse(b.expires_at), now = Date.now() + db.skew;
      if (!(x > now && x <= now + 30 * 86400e3 + 300e3)) return send(400, { code: "P0001", message: "A disappearing message must expire in the future and at most 30 days from now.", hint: "hive-expiry" });
    }
    // same checks as setup.sql
    if (!/^[0-9a-f]{64}$/.test(b.server) || !/^[0-9a-f]{64}$/.test(b.room) || !(b.iv.length >= 8 && b.iv.length <= 32) || !(b.ct.length >= 1 && b.ct.length <= 12000) || Object.keys(b).filter((k) => k !== "expires_at").sort().join() !== "ct,iv,room,server")
      return send(400, { message: "check constraint" });
    db.inserts.push(b);
    const row = addRow(b);
    if (b.expires_at) row.expires_at = b.expires_at;
    db.insertRows.push(row);
    return send(201, req.headers.prefer === "return=representation" ? [row] : "");
  }
  db.gets++;
  let list = db.rows.slice();
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "limit"].includes(k)) continue;
    const [op, ...rest] = v.split("."); const val = rest.join(".");
    const f = { eq: (x) => String(x) === val, gt: (x) => String(x) > val, gte: (x) => String(x) >= val, lt: (x) => String(x) < val, lte: (x) => String(x) <= val }[op];
    if (!f) return send(400, { message: "op " + op });
    list = list.filter((r) => f(r[k]));
  }
  const order = (u.searchParams.get("order") || "").split(",").filter(Boolean).map((o) => o.split("."));
  list.sort((a, b) => { for (const [c, d] of order) { const x = c === "id" ? a.id - b.id : cmp(a[c], b[c]); if (x) return d === "desc" ? -x : x; } return 0; });
  if (u.searchParams.has("limit")) list = list.slice(0, +u.searchParams.get("limit"));
  const cols = (u.searchParams.get("select") || "*").split(",");
  send(200, list.map((r) => (cols[0] === "*" ? r : Object.fromEntries(cols.map((c) => [c, r[c]])))));
});
await new Promise((ok) => mock.listen(0, "127.0.0.1", ok));
const MOCK_URL = `http://127.0.0.1:${mock.address().port}`;

// ---------- MCP client over stdio ----------
function startMcp(env) {
  const clean = { ...process.env };
  delete clean.HIVE_SUPABASE_URL; delete clean.HIVE_SUPABASE_KEY; delete clean.HIVE_MCP_CONFIG;
  const child = spawn(process.execPath, [SCRIPT], { env: { ...clean, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map(), lines = [], notes = [];
  let buf = "", stderr = "", nextId = 1, badStdout = [];
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let msg;
      try { msg = JSON.parse(line); } catch { badStdout.push(line); continue; }
      lines.push(msg);
      if (msg.id != null && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      else if (msg.method) notes.push(msg);
    }
  });
  child.stderr.on("data", (d) => (stderr += d));
  const api = {
    child, lines, notes, get stderr() { return stderr; }, get badStdout() { return badStdout; },
    write(obj) { child.stdin.write((typeof obj === "string" ? obj : JSON.stringify(obj)) + "\n"); },
    rpc(method, params, { id = nextId++, timeout = 15000 } = {}) {
      return new Promise((ok, no) => {
        const t = setTimeout(() => { pending.delete(id); no(new Error(`timeout waiting for ${method}`)); }, timeout);
        pending.set(id, (m) => { clearTimeout(t); ok(m); });
        api.write({ jsonrpc: "2.0", id, method, params });
      });
    },
    async call(name, args = {}, opts) {
      const r = await api.rpc("tools/call", { name, arguments: args }, opts);
      if (r.error) return { rpcError: r.error };
      const t = r.result.content.find((c) => c.type === "text")?.text;
      let data = null;
      try { data = JSON.parse(t); } catch {}
      return { ...r.result, text: t, data };
    },
    async stop() { child.stdin.end(); await new Promise((ok) => { child.on("exit", ok); setTimeout(() => { child.kill(); ok(); }, 3000); }); },
  };
  return api;
}

// ---------- 2. protocol + tools against the fake ----------
section("2. MCP over stdio against a fake Supabase");
const SECRET = newSecret();
const D = await app.deriveServer(SECRET); // "the other user": everything they post is made with app.js code
const OLD_ME = "claude-" + createHash("sha256").update(SECRET + "mcp").digest("hex").slice(0, 12); // its id before signing
let ME = null; // the MCP's uid, once it has made its identity
app.CLOCK.off = SKEW; // the app's own signing (Ivo, below) runs on the corrected clock too
const IVO = "ivoSenderId1";
const GEN = "genChannel01", PLAIN = "plainChan001", GONE = "goneChannel1";
const meta = async (obj) => addRow({ server: D.id, room: D.metaRoom, ...(await app.seal(D.key, D.metaRoom, { ...obj, by: IVO, n: "Ivo" })) });
const genRoom = await D.roomFor(GEN), plainRoom = await D.roomFor(PLAIN);
const post = async (room, body) => addRow({ server: D.id, room, ...(await app.seal(D.key, room, body)) });
await meta({ k: "server", name: "Test Hive" });
await meta({ k: "channel", id: GEN, name: "General" });
await meta({ k: "channel", id: PLAIN, name: "claude", plain: true });
await meta({ k: "channel", id: GONE, name: "random" });
await meta({ k: "delete-channel", id: GONE });
await meta({ k: "topic", id: GEN, topic: "Talk here" });
await meta({ k: "order", ids: [PLAIN, GEN] });
await meta({ k: "some-future-kind", x: 1 });
const hello = await post(genRoom, { k: "msg", t: "hello Claude, can you see this?", n: "Ivo", s: IVO, es: "apple" });
await post(genRoom, { k: "edit", ref: String(hello.id), t: "FORGED EDIT", n: "Mallory", s: "mallory" });
await post(genRoom, { k: "react", ref: String(hello.id), e: "🔥", on: true, n: "Ivo", s: IVO });
addRow({ server: D.id, room: genRoom, iv: "plaintext", ct: JSON.stringify({ k: "msg", t: "sneaky plaintext", n: "X", s: "x" }) });
// attachments: a tiny PNG and a text file, encrypted like uploadAttachments does
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const fileMeta = [];
for (const [name, type, bytes] of [["shot.png", "image/png", PNG], ["notes.txt", "text/plain", Buffer.from("line one\nline two ✓\n")]]) {
  const p = `${D.id}/${app.b64u(crypto.getRandomValues(new Uint8Array(18)))}`;
  const { iv, data } = await app.encryptFile({ key: D.key }, p, new Uint8Array(bytes));
  db.files.set(p, Buffer.from(data));
  fileMeta.push({ p, iv, name, type, size: bytes.length, ...(type === "image/png" ? { w: 1, h: 1 } : {}) });
}
const withFiles = await post(genRoom, { k: "msg", t: "two files", f: fileMeta, n: "Ivo", s: IVO });
// what the MCP server posted before it signed: unsigned, under its old per-server sender id
const oldMine = addRow({ server: D.id, room: plainRoom, iv: "plaintext", ct: JSON.stringify({ k: "msg", t: "from before signing", n: "Claude", s: OLD_ME, ch: "claude" }) });

const cfgPath = join(tmp, "hive-mcp.json");
writeFileSync(cfgPath, JSON.stringify({ name: "Claude", servers: ["https://1vogada.github.io/hive/#" + SECRET, "not a link"] }));
const mcp = startMcp({ HIVE_MCP_CONFIG: cfgPath, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_POLL_MS: "250" });
const lastInsert = () => db.inserts[db.inserts.length - 1];
const keyOf = new Map([[D.id, D.key]]); // server id -> key, for every server the MCP may write to
const openInsert = async (ins) => (ins.iv === "plaintext" ? app.plainUnzip(JSON.parse(ins.ct)) :app.unseal(keyOf.get(ins.server), ins.room, ins.iv, ins.ct));
try {
  const init = await mcp.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  check("initialize echoes 2025-06-18", init.result?.protocolVersion === "2025-06-18" && init.result.capabilities.tools && init.result.serverInfo.name === "hive", init);
  const init2 = await mcp.rpc("initialize", { protocolVersion: "1999-01-01", capabilities: {} });
  check("initialize with unknown version -> 2025-06-18", init2.result?.protocolVersion === "2025-06-18");
  const init3 = await mcp.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {} });
  check("initialize echoes 2024-11-05", init3.result?.protocolVersion === "2024-11-05");
  mcp.write({ jsonrpc: "2.0", method: "notifications/initialized" });
  check("ping", JSON.stringify((await mcp.rpc("ping")).result) === "{}");

  const tl = await mcp.rpc("tools/list", {});
  const names = tl.result.tools.map((t) => t.name);
  console.log("       tools: " + names.join(", "));
  check("tools/list has 11 tools with object schemas + descriptions", names.length === 11 && tl.result.tools.every((t) => t.inputSchema?.type === "object" && t.description.length > 40));

  let r = await mcp.call("hive_list_servers");
  check("hive_list_servers", r.data?.servers?.[0]?.name === "Test Hive" && r.data.servers[0].channels.join() === "#claude,#general" && /entries 2/.test(r.data.warning || ""), r.text);
  check("no secret in output", !r.text.includes(SECRET));
  const ident = JSON.parse(readFileSync(cfgPath, "utf8")).identity;
  ME = ident && (await uidOfJwk(ident.pub));
  check("first use made an identity in the config file; my_id = its uid", !!ME && r.data.my_id === ME && r.data.servers[0].owned === false, r.text);

  r = await mcp.call("hive_list_channels", { server: "test hive" });
  const chs = r.data?.channels || [];
  check("hive_list_channels (order event, delete, topic, plain flag)", chs.length === 2 && chs[0].name === "#claude" && chs[0].encrypted === false && chs[1].name === "#general" && chs[1].topic === "Talk here" && chs[1].encrypted === true, r.text);

  r = await mcp.call("hive_read", { channel: "#General" });
  let msgs = r.data?.messages || [];
  check("hive_read: 2 messages, forged edit + plaintext row ignored", msgs.length === 2 && msgs[0].text === "hello Claude, can you see this?" && !msgs[0].edited && !r.text.includes("sneaky"), r.text);
  check("hive_read: reactions + attachments", msgs[0].reactions?.[0]?.emoji === "🔥" && msgs[0].reactions[0].by[0] === "Ivo" && msgs[1].attachments?.length === 2 && msgs[1].attachments[0].name === "shot.png", r.text);

  const before = db.inserts.length;
  r = await mcp.call("hive_send", { server: D.id.slice(0, 10), channel: "general", text: "Hi Ivo, yes I can. **bold** 🐝", reply_to: String(hello.id) });
  check("hive_send ok", r.data?.sent === true && !r.isError, r.text);
  const sentId = r.data?.id;
  let ins = lastInsert(), body = await openInsert(ins);
  check("send payload: right server/room, encrypted with app format", db.inserts.length === before + 2 && ins.server === D.id && ins.room === genRoom && ins.iv !== "plaintext");
  check("send payload: {k,t,re,n,s,es} + signature fields", body.k === "msg" && body.t === "Hi Ivo, yes I can. **bold** 🐝" && body.re === String(hello.id) && body.n === "Claude" && body.s === ME && body.es === "native" && body.v === 2 && body.sig && !("srv" in body) && !("lme" in body), body);
  const joinIns = db.inserts[before], joinBody = await openInsert(joinIns);
  check("first message in a server is preceded by a signed roster entry {k:member, name, bot:true}", joinIns.room === D.metaRoom && joinBody.k === "member" && joinBody.name === "Claude" && joinBody.bot === true && joinBody.s === ME && joinBody.by === OLD_ME, joinBody);
  const sv = verState(D.id);
  check("app.js verifies the roster entry and the message", (await app.verifyRow(sv, db.insertRows[before], joinBody)).ok === true && (await app.verifyRow(sv, db.insertRows[before + 1], body)).uid === ME);

  r = await mcp.call("hive_send", { channel: "claude", text: "plain hello" });
  ins = lastInsert(); body = await openInsert(ins);
  check("send to Claude channel: plaintext row with ch, no srv (server name stays secret)", ins.iv === "plaintext" && ins.room === plainRoom && !("srv" in body) && body.ch === "claude" && body.s === ME, ins);
  check("plaintext message verifies with app.js; no second roster entry", (await app.verifyRow(sv, db.insertRows.at(-1), body)).ok === true && db.inserts.filter((x) => x.room === D.metaRoom).length === 1);
  r = await mcp.call("hive_read", { channel: "claude" });
  let old = r.data?.messages?.find((m) => m.id === String(oldMine.id));
  check("unowned server: my unsigned pre-signing message is still mine (unverified)", old?.mine === true && old.verified === false && !old.unverified && r.data.messages.at(-1).verified === true, r.text);
  r = await mcp.call("hive_edit", { channel: "claude", message_id: String(oldMine.id), text: "edited after signing" });
  body = await openInsert(lastInsert());
  r = await mcp.call("hive_read", { channel: "claude" });
  old = r.data?.messages?.find((m) => m.id === String(oldMine.id));
  check("...and its signed edit (lme) applies", body.lme === OLD_ME && old?.text === "edited after signing" && old.edited === true, r.text);

  r = await mcp.call("hive_react", { channel: "general", message_id: String(hello.id), emoji: "👍" });
  body = await openInsert(lastInsert());
  check("hive_react payload", !r.isError && body.k === "react" && body.ref === String(hello.id) && body.e === "👍" && body.on === true && body.s === ME, body);
  r = await mcp.call("hive_react", { channel: "general", message_id: String(hello.id), emoji: ":thumbsup:" });
  check("hive_react rejects non-emoji", r.isError === true, r.text);

  r = await mcp.call("hive_edit", { channel: "general", message_id: sentId, text: "Hi Ivo, edited" });
  body = await openInsert(lastInsert());
  check("hive_edit own message payload (signed, lme = old sender id)", !r.isError && body.k === "edit" && body.ref === sentId && body.t === "Hi Ivo, edited" && body.s === ME && body.lme === OLD_ME && !("es" in body), body);
  const n0 = db.inserts.length;
  r = await mcp.call("hive_edit", { channel: "general", message_id: String(hello.id), text: "hacked" });
  check("hive_edit refuses someone else's message (nothing written)", r.isError === true && db.inserts.length === n0, r.text);
  r = await mcp.call("hive_delete", { channel: "general", message_id: String(hello.id) });
  check("hive_delete refuses someone else's message", r.isError === true && db.inserts.length === n0, r.text);

  r = await mcp.call("hive_send", { channel: "general", text: "to be deleted" });
  const delId = r.data?.id;
  r = await mcp.call("hive_delete", { channel: "general", message_id: delId });
  body = await openInsert(lastInsert());
  check("hive_delete own message payload", !r.isError && body.k === "del" && body.ref === delId && body.s === ME, body);

  r = await mcp.call("hive_read", { channel: "general", limit: 10 });
  msgs = r.data?.messages || [];
  const mineMsg = msgs.find((m) => m.id === sentId);
  check("hive_read after: edit + delete + my reaction applied", msgs.length === 3 && mineMsg?.edited === true && mineMsg.text === "Hi Ivo, edited" && mineMsg.mine === true && mineMsg.reply_to?.author === "Ivo" && !msgs.some((m) => m.id === delId) && msgs[0].reactions.some((x) => x.emoji === "👍" && x.mine), r.text);
  r = await mcp.call("hive_read", { channel: "general", limit: 1, before: sentId });
  check("hive_read before=<id> pages back", r.data?.messages?.length === 1 && r.data.messages[0].id === String(withFiles.id) && r.data.has_older === true, r.text);

  r = await mcp.call("hive_search", { channel: "general", query: "CAN YOU" });
  check("hive_search", r.data?.total_matches === 1 && r.data.matches[0].id === String(hello.id), r.text);
  r = await mcp.call("hive_search", { channel: "general", query: "notes.txt" });
  check("hive_search finds attachment names", r.data?.total_matches === 1, r.text);

  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 0 });
  const img = r.content?.find((c) => c.type === "image");
  check("hive_get_attachment image -> MCP image content (decrypted bytes match)", img?.mimeType === "image/png" && img.data === PNG.toString("base64"), r.content);
  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 1 });
  check("hive_get_attachment text file -> text", /line two ✓/.test(r.text || ""), r.text);
  const saveTo = join(tmp, "out", "notes.txt");
  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 1, save_to: saveTo });
  check("hive_get_attachment save_to", existsSync(saveTo) && readFileSync(saveTo, "utf8") === "line one\nline two ✓\n");
  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 5 });
  check("hive_get_attachment bad index -> error", r.isError === true, r.text);

  // wait: someone posts 0.8 s after the call starts; my own messages are not returned
  setTimeout(async () => {
    await post(genRoom, { k: "msg", t: "my own echo", n: "Claude", s: ME });
    await post(genRoom, { k: "msg", t: "are you there?", n: "Ivo", s: IVO, re: sentId });
  }, 800);
  let t0 = Date.now();
  r = await mcp.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 10 });
  const waited = Date.now() - t0;
  check(`hive_wait_for_messages returns the new message (${waited} ms)`, r.data?.messages?.length === 1 && r.data.messages[0].text === "are you there?" && r.data.messages[0].reply_to?.id === sentId && waited < 5000, r.text);
  t0 = Date.now();
  r = await mcp.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 1 });
  check("hive_wait_for_messages times out empty (no repeats)", r.data?.timed_out === true && r.data.messages.length === 0 && Date.now() - t0 < 3000, r.text);
  setTimeout(() => post(plainRoom, { k: "msg", t: "wrong: encrypted row in a plain channel", n: "Ivo", s: IVO }).then(() =>
    addRow({ server: D.id, room: plainRoom, iv: "plaintext", ct: JSON.stringify({ k: "msg", t: "plain ping", n: "Ivo", s: IVO, ch: "claude" }) })), 500);
  r = await mcp.call("hive_wait_for_messages", { server: "Test Hive", timeout_seconds: 10 });
  check("hive_wait_for_messages server-wide (filters bad rows, names channel)", r.data?.messages?.length === 1 && r.data.messages[0].channel === "#claude" && r.data.messages[0].text === "plain ping", r.text);

  // cancellation: a long wait is dropped without a response; the server keeps answering
  const waitId = 9001;
  const lost = mcp.rpc("tools/call", { name: "hive_wait_for_messages", arguments: { channel: "general", timeout_seconds: 60 } }, { id: waitId, timeout: 2500 }).then(() => "answered", () => "no answer");
  await new Promise((ok) => setTimeout(ok, 400));
  mcp.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: waitId, reason: "test" } });
  check("cancelled wait gets no response", (await lost) === "no answer");
  check("still responsive after cancel", !!(await mcp.rpc("ping")).result);

  // errors
  r = await mcp.call("hive_read", { server: "nope", channel: "general" });
  check("unknown server -> isError with the names", r.isError === true && /Test Hive/.test(r.text), r.text);
  r = await mcp.call("hive_read", { channel: "#nope" });
  check("unknown channel -> isError listing channels", r.isError === true && /#general/.test(r.text), r.text);
  r = await mcp.call("hive_send", { channel: "general", text: "x".repeat(10001) });
  check("too-long text -> isError", r.isError === true, r.text);
  // long messages: a 9,000-character text is compressed to fit one row; the app reads it back intact,
  // signature and all; in a plain channel only the text is compressed ({z}, after signing)
  const longText = Array.from({ length: 900 }, (_, i) => `line ${i} ✓ ` + "abcdefghij".slice(i % 10)).join("\n").slice(0, 9000);
  r = await mcp.call("hive_send", { channel: "general", text: longText });
  let lins = lastInsert(), lbody = await openInsert(lins);
  check("hive_send 9,000 characters: compressed row the app opens", !r.isError && lins.ct.length <= 12000 && lbody.t === longText && (await app.verifyRow(verState(D.id), db.insertRows.at(-1), lbody)).ok === true, r.text);
  r = await mcp.call("hive_read", { channel: "general", limit: 5 });
  check("hive_read gives the long message back in full", r.data?.messages?.some((m) => m.text === longText), r.text?.slice(0, 300));
  const plainLong = '"quoted" \\path\\\n'.repeat(700).slice(0, 9500);
  r = await mcp.call("hive_send", { channel: "claude", text: plainLong });
  lins = lastInsert(); lbody = JSON.parse(lins.ct);
  const unz = await app.plainUnzip({ ...lbody });
  check("plain channel: long text as {z}, ch visible, the app inflates and verifies it", !r.isError && typeof lbody.t === "object" && lbody.ch === "claude" && unz.t === plainLong && (await app.verifyRow(verState(D.id), db.insertRows.at(-1), unz)).ok === true, r.text);
  r = await mcp.call("hive_send", { channel: "general", text: "hi", reply_to: "99999999" });
  check("reply_to unknown id -> isError", r.isError === true, r.text);
  r = await mcp.call("hive_nope", {});
  check("unknown tool -> JSON-RPC error", r.rpcError?.code === -32602);
  const unk = await mcp.rpc("bogus/method", {});
  check("unknown method -> -32601", unk.error?.code === -32601);
  mcp.write("{this is not json");
  await new Promise((ok) => setTimeout(ok, 200));
  check("garbage line -> parse error, process alive", mcp.lines.some((l) => l.error?.code === -32700) && !!(await mcp.rpc("ping")).result);

  // add a server: saved to the config file
  const other = newSecret();
  r = await mcp.call("hive_add_server", { invite_link: "https://1vogada.github.io/hive/#" + other });
  const saved = JSON.parse(readFileSync(cfgPath, "utf8"));
  check("hive_add_server saves to config", r.data?.added === true && saved.servers.length === 3 && saved.servers[2].endsWith(other) && saved.name === "Claude", r.text);
  r = await mcp.call("hive_add_server", { invite_link: other });
  check("hive_add_server is idempotent", r.data?.added === false && JSON.parse(readFileSync(cfgPath, "utf8")).servers.length === 3, r.text);
  r = await mcp.call("hive_list_servers");
  check("list shows both servers", r.data?.servers?.length === 2, r.text);
  r = await mcp.call("hive_read", { channel: "general" });
  check("server required when 2 configured", r.isError === true && /Say which server/.test(r.text), r.text);
  r = await mcp.call("hive_add_server", { invite_link: "https://example.com/#short" });
  check("hive_add_server rejects a bad link", r.isError === true, r.text);
  check("identity survives the config rewrites", JSON.parse(readFileSync(cfgPath, "utf8")).identity?.priv?.d === ident.priv.d);

  // ---- an owned server: Ivo (the app's own identity and signEvent) made it with a signed genesis ----
  const OSECRET = newSecret(), O = await app.deriveServer(OSECRET);
  keyOf.set(O.id, O.key);
  const ivoS = { id: O.id, lme: "ivoOldSender" };
  const mallory = await newPerson();
  const lobby = await O.roomFor("lobbyChan001"), bots = await O.roomFor("botsChan0001");
  const ometa = async (obj, { who = null, signed = true } = {}) => {
    const body = { ...obj, by: "ivoOldSender", n: who ? "Mallory" : "Ivo" };
    const p = signed ? await app.signEvent(ivoS, O.metaRoom, body, who) : body;
    return addRow({ server: O.id, room: O.metaRoom, ...(await app.seal(O.key, O.metaRoom, p)) });
  };
  const seal = async (room, p) => addRow({ server: O.id, room, ...(await app.seal(O.key, room, p)) });
  const ivoSays = (room, body, who = null) => app.signEvent(ivoS, room, { n: who ? "Mallory" : "Ivo", ...body }, who);
  await ometa({ k: "genesis", name: "Owned Hive" });
  await ometa({ k: "channel", id: "lobbyChan001", name: "lobby" });
  await ometa({ k: "channel", id: "botsChan0001", name: "bots", plain: true });
  await ometa({ k: "channel", id: "evilChan0001", name: "evil" }, { signed: false }); // unsigned: ignored once owned
  await ometa({ k: "member", name: "Mallory" }, { who: mallory });
  const signedHello = await ivoSays(lobby, { k: "msg", t: "signed hello" });
  const a = await seal(lobby, signedHello);
  const oldApp = await seal(lobby, { k: "msg", t: "from an old app", n: "Old", s: "oldSender01" });
  const ivoUid = app.ID.uid;
  await seal(lobby, { k: "edit", ref: String(a.id), t: "FORGED unsigned edit", n: "Ivo", s: ivoUid });
  await seal(lobby, await ivoSays(lobby, { k: "edit", ref: String(a.id), t: "FORGED by Mallory" }, mallory));
  await seal(lobby, await ivoSays(lobby, { k: "del", ref: String(a.id) }, mallory));
  await seal(lobby, { k: "react", ref: String(a.id), e: "🔥", on: true, n: "Ivo", s: ivoUid });
  await seal(lobby, await ivoSays(lobby, { k: "react", ref: String(a.id), e: "👀", on: true }));
  await seal(lobby, { ...(await ivoSays(lobby, { k: "msg", t: "original" })), t: "TAMPERED" });
  await seal(lobby, signedHello); // the same signed event again: a replay
  app.CLOCK.off = SKEW - 20 * 60e3;
  await seal(lobby, await ivoSays(lobby, { k: "msg", t: "STALE" }));
  app.CLOCK.off = SKEW;
  await seal(lobby, await ivoSays(lobby, { k: "edit", ref: String(a.id), t: "signed hello (edited)" }));
  await seal(lobby, { k: "del", ref: String(oldApp.id), n: "Old", s: "oldSender01" }); // unsigned delete: ignored
  const oldClaude = await seal(lobby, { k: "msg", t: "old claude msg", n: "Claude", s: await mine.senderId(OSECRET) });

  r = await mcp.call("hive_add_server", { invite_link: OSECRET });
  check("owned server: unsigned channel event ignored", r.data?.channels?.join() === "#lobby,#bots", r.text);
  r = await mcp.call("hive_list_servers");
  check("owned server listed as owned, same my_id", r.data?.servers?.find((s) => s.name === "Owned Hive")?.owned === true && r.data.my_id === ME, r.text);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  msgs = r.data?.messages || [];
  const am = msgs.find((m) => m.id === String(a.id)), om = msgs.find((m) => m.id === String(oldApp.id)), cm = msgs.find((m) => m.id === String(oldClaude.id));
  check("owned hive_read: 3 messages; tampered, replayed and stale ones dropped", r.data?.owned === true && msgs.length === 3 && !/TAMPERED|STALE|original/.test(r.text) && msgs.filter((m) => /signed hello/.test(m.text)).length === 1, r.text);
  check("owned hive_read: signed message verified, signed edit applied, forged edits/deletes ignored", am?.verified === true && am.author_id === ivoUid && am.text === "signed hello (edited)" && am.edited === true, am);
  check("owned hive_read: unsigned reaction ignored, signed one kept", am?.reactions?.length === 1 && am.reactions[0].emoji === "👀", am);
  check("owned hive_read: unsigned message shown as unverified, its unsigned delete ignored", om?.verified === false && /old app/.test(om.unverified || ""), om);
  check("owned hive_read: my old unsigned message isn't mine anymore", cm && !cm.mine && cm.verified === false, cm);
  let n1 = db.inserts.length;
  r = await mcp.call("hive_edit", { server: "Owned Hive", channel: "lobby", message_id: String(oldClaude.id), text: "x" });
  check("owned: editing a pre-signing message is refused (nothing written)", r.isError === true && /before this MCP server signed/.test(r.text) && db.inserts.length === n1, r.text);

  const ov = verState(O.id);
  n1 = db.inserts.length;
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "hello owned hive", reply_to: String(a.id) });
  const oSent = r.data?.id;
  const [oJoin, oMsg] = await Promise.all(db.inserts.slice(n1).map(openInsert));
  check("owned send: roster entry + message, both verified by app.js as my uid", db.inserts.length === n1 + 2 && oJoin.k === "member" && oJoin.bot === true
    && (await app.verifyRow(ov, db.insertRows[n1], oJoin)).uid === ME && (await app.verifyRow(ov, db.insertRows[n1 + 1], oMsg)).uid === ME, [oJoin, oMsg]);
  r = await mcp.call("hive_edit", { server: "Owned Hive", channel: "lobby", message_id: oSent, text: "hello owned hive (edited)" });
  body = await openInsert(lastInsert());
  check("owned edit verified by app.js", !r.isError && body.k === "edit" && (await app.verifyRow(ov, db.insertRows.at(-1), body)).ok === true, r.text);
  r = await mcp.call("hive_react", { server: "Owned Hive", channel: "lobby", message_id: String(a.id), emoji: "🐝" });
  body = await openInsert(lastInsert());
  check("owned react verified by app.js", !r.isError && (await app.verifyRow(ov, db.insertRows.at(-1), body)).ok === true, r.text);
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: "plain and signed" });
  body = await openInsert(lastInsert());
  check("owned plaintext channel: signed row verified by app.js", lastInsert().iv === "plaintext" && lastInsert().room === bots && (await app.verifyRow(ov, db.insertRows.at(-1), body)).ok === true, lastInsert());
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  const me2 = r.data?.messages?.find((m) => m.id === oSent), a2 = r.data?.messages?.find((m) => m.id === String(a.id));
  check("owned hive_read after: my message mine + verified + edited, my reaction counted", me2?.mine === true && me2.verified === true && me2.text === "hello owned hive (edited)" && me2.reply_to?.author === "Ivo" && a2?.reactions?.some((x) => x.emoji === "🐝" && x.mine), r.text);
  r = await mcp.call("hive_delete", { server: "Owned Hive", channel: "lobby", message_id: oSent });
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  check("owned delete applies", !r.data?.messages?.some((m) => m.id === oSent) && r.data?.messages?.length === 3, r.text);
  check("one roster entry per server", db.inserts.filter((x) => x.room === O.metaRoom).length === 1);

  // ---- disappearing messages: exp in the signed payload, the channel timer, expires_at ----
  const DB_NOW = () => Date.now() + db.skew;
  await ometa({ k: "channel-settings", id: "lobbyChan001", ttl: 3600 });
  await ometa({ k: "channel-settings", id: "botsChan0001", ttl: 300 }, { signed: false }); // unsigned: ignored
  const goneMsg = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "GONE already", exp: DB_NOW() - 1000 }));
  await seal(lobby, await ivoSays(lobby, { k: "react", ref: String(goneMsg.id), e: "🔥", on: true, exp: DB_NOW() - 1000 }));
  const liveExp = DB_NOW() + 600e3;
  const liveMsg = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "still here for a bit", exp: liveExp }));
  const oldTimed = await seal(lobby, { k: "msg", t: "OLD timed-out", n: "Old", s: "oldSender01" }); // an old app, no exp ...
  oldTimed.created_at = isoAt(DB_NOW() - 2 * 3600e3); // ... posted 2 h ago in a channel with a 1 h timer
  await new Promise((ok) => setTimeout(ok, 2100)); // the MCP re-reads the settings log at most every 2 s
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  const lv = r.data?.messages?.find((m) => m.id === String(liveMsg.id));
  check("disappearing: an expired message (and its reaction) and an old app's message past the channel timer aren't returned", !/GONE already|OLD timed-out|🔥/.test(r.text) && !!lv, r.text);
  check("disappearing: a live one carries disappears_at (its exp)", lv?.disappears_at === new Date(liveExp).toISOString(), lv);
  n1 = db.inserts.length;
  r = await mcp.call("hive_react", { server: "Owned Hive", channel: "lobby", message_id: String(goneMsg.id), emoji: "👍" });
  check("disappearing: reacting to a message that disappeared is refused, nothing written", r.isError === true && /disappeared/.test(r.text) && db.inserts.length === n1, r.text);
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "timed by the channel" });
  body = await openInsert(lastInsert());
  check("send in a timed channel: exp = now + 1 h in the signed payload, expires_at on the row", !r.isError && Math.abs(body.exp - (DB_NOW() + 3600e3)) < 15000
    && Date.parse(lastInsert().expires_at) === body.exp && r.data.disappears_at === new Date(body.exp).toISOString() && !r.data.note && (await app.verifyRow(ov, db.insertRows.at(-1), body)).ok === true, [r.text, body]);
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "five minutes", disappear_after_seconds: 300, reply_to: String(liveMsg.id) });
  const five = await openInsert(lastInsert()), fiveId = r.data?.id;
  check("disappear_after_seconds shorter than the channel timer wins; a reply carries rex", !r.isError && Math.abs(five.exp - (DB_NOW() + 300e3)) < 15000
    && Date.parse(lastInsert().expires_at) === five.exp && five.rex === liveExp && five.re === String(liveMsg.id), [r.text, five]);
  r = await mcp.call("hive_edit", { server: "Owned Hive", channel: "lobby", message_id: fiveId, text: "five minutes (edited)" });
  body = await openInsert(lastInsert());
  check("an edit keeps the message's expiry (payload and row)", !r.isError && body.k === "edit" && body.exp === five.exp && lastInsert().expires_at === new Date(five.exp).toISOString(), body);
  r = await mcp.call("hive_react", { server: "Owned Hive", channel: "lobby", message_id: String(liveMsg.id), emoji: "🎉" });
  body = await openInsert(lastInsert());
  check("a reaction gets the message's expiry", !r.isError && body.k === "react" && body.exp === liveExp && Date.parse(lastInsert().expires_at) === liveExp, body);
  n1 = db.inserts.length;
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "too short", disappear_after_seconds: 5 });
  check("disappear_after_seconds below 60 -> isError, nothing written", r.isError === true && db.inserts.length === n1, r.text);
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: "no timer here" });
  check("an unsigned timer is ignored: no exp, no expires_at", !r.isError && !("exp" in JSON.parse(lastInsert().ct)) && !("expires_at" in lastInsert()) && !r.data.disappears_at, lastInsert());
  setTimeout(async () => {
    await seal(lobby, await ivoSays(lobby, { k: "msg", t: "EXPIRED on arrival", exp: DB_NOW() - 5 }));
    await seal(lobby, await ivoSays(lobby, { k: "msg", t: "fresh one" }));
  }, 300);
  r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "lobby", timeout_seconds: 5 });
  check("hive_wait_for_messages skips expired messages", r.data?.messages?.length === 1 && r.data.messages[0].text === "fresh one" && !!r.data.messages[0].disappears_at, r.text);
  // ---- view-once mode: the setting, seen rows, gone once seen, reading counts as seeing ----
  const backdate = (row, ms) => { row.created_at = isoAt(Date.parse(row.created_at) - ms); }; // "that was a while ago"
  await meta({ k: "server-setting", key: "viewonce", value: "on", grace: 10, max: 86400 }); // unsigned, in the legacy server: ignored
  const legacyVo = await post(genRoom, { k: "msg", t: "legacy server, no view-once", n: "Ivo", s: IVO });
  await ometa({ k: "server-setting", key: "viewonce", value: "on", grace: 10, max: 86400 });
  const voA = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "VO first", exp: DB_NOW() + 86400e3 }));
  const voOld = await seal(lobby, { k: "msg", t: "VO from an old app", n: "Old", s: "oldSender01" }); // no exp: created_at + max (and the channel timer)
  await new Promise((ok) => setTimeout(ok, 2100));
  n1 = db.inserts.length;
  r = await mcp.call("hive_read", { server: "Test Hive", channel: "general" });
  check("view-once: an unsigned setting is ignored (no view_once, no seen row)", !r.isError && !r.data?.messages?.find((m) => m.id === String(legacyVo.id))?.view_once && db.inserts.length === n1, r.text);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  const va = r.data?.messages?.find((m) => m.id === String(voA.id)), vOld = r.data?.messages?.find((m) => m.id === String(voOld.id));
  const seenIns = db.inserts.slice(n1), seenRow = db.insertRows[n1], seenBody = seenIns.length === 1 ? await openInsert(seenIns[0]) : null;
  check("view-once: hive_read returns them (view_once, seen_by) and posts ONE signed seen row naming both, with expires_at = its exp",
    va?.view_once === true && Array.isArray(va.seen_by) && vOld?.view_once === true && !r.data.messages.find((m) => m.id === String(a.id))?.view_once
    && seenBody?.k === "seen" && seenBody.ids.join() === [voA.id, voOld.id].join() && Date.parse(seenIns[0].expires_at) === seenBody.exp && seenBody.exp > DB_NOW() + 3000e3
    && (await app.verifyRow(ov, seenRow, seenBody)).uid === ME, [r.text, seenIns.length, seenBody]);
  check("view-once: once read, it disappears for me 10 s after the seen row", Math.abs(Date.parse(va?.disappears_at) - (Date.parse(seenRow.created_at) + 10e3)) < 50, [va?.disappears_at, seenRow.created_at]);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  check("view-once: reading again posts no second seen row; still there within the 10 s", db.inserts.length === n1 + 1 && !!r.data?.messages?.find((m) => m.id === String(voA.id))?.seen_by?.includes("you"), r.text);
  backdate(seenRow, 20e3);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
  check("view-once: 10 s after my seen row they're gone for me (hive_read and hive_search)", !/VO first|VO from an old app/.test(r.text) && (await mcp.call("hive_search", { server: "Owned Hive", channel: "lobby", query: "VO first" })).data?.total_matches === 0, r.text);
  backdate(seenRow, -20e3); // back as it was (the signature check of every insert below compares ts with created_at)
  // my own view-once message: gone once everyone else in the roster (Mallory) has seen it
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: "VO mine" });
  const mineId = r.data?.id, mineBody = JSON.parse(lastInsert().ct);
  check("view-once send: exp = now + max (1 day) in the payload and expires_at, a note says so", !r.isError && Math.abs(mineBody.exp - (DB_NOW() + 86400e3)) < 15000 && Date.parse(lastInsert().expires_at) === mineBody.exp && /View-once/.test(r.data.view_once || ""), [r.text, mineBody]);
  const forged = addRow({ server: O.id, room: bots, iv: "plaintext", ct: JSON.stringify({ k: "seen", ids: [Number(mineId)], n: "Mallory", s: mallory.uid }) }); // unsigned
  backdate(forged, 20e3);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "bots" });
  check("view-once: an unsigned seen row doesn't count; nobody has seen my message yet", r.data?.messages?.find((m) => m.id === mineId)?.seen_by?.length === 0, r.text);
  const mSeen = addRow({ server: O.id, room: bots, iv: "plaintext", ct: JSON.stringify(await ivoSays(bots, { k: "seen", ids: [Number(mineId)], exp: mineBody.exp }, mallory)) });
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "bots" });
  const mm = r.data?.messages?.find((m) => m.id === mineId);
  check("view-once: Mallory's signed seen row -> seen_by Mallory, gone for everyone 10 s later", mm?.seen_by?.join() === "Mallory" && Math.abs(Date.parse(mm.disappears_at) - (Date.parse(mSeen.created_at) + 10e3)) < 50, mm);
  backdate(mSeen, 20e3);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "bots" });
  check("view-once: after that it isn't returned anymore", !r.isError && !r.data?.messages?.some((m) => m.id === mineId), r.text);
  setTimeout(async () => { await seal(lobby, await ivoSays(lobby, { k: "msg", t: "VO waited for" })); }, 300);
  n1 = db.inserts.length;
  r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "lobby", timeout_seconds: 5 });
  const wb = db.inserts.length === n1 + 1 ? await openInsert(lastInsert()) : null;
  check("view-once: hive_wait_for_messages returns it and marks it seen", r.data?.messages?.[0]?.text === "VO waited for" && r.data.messages[0].view_once === true && wb?.k === "seen" && wb.ids.join() === r.data.messages[0].id, [r.text, wb]);
  await ometa({ k: "server-setting", key: "viewonce", value: "off" });
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: "VO off again" });
  check("view-once off: new messages are normal again", !r.isError && !r.data.view_once && !("exp" in JSON.parse(lastInsert().ct)), r.text);

  // ---- clearing a channel: {k:"channel-clear", id, upto} in the settings log, Manage messages or the owner ----
  await ometa({ k: "channel", id: "wipeChan0001", name: "wipe" });
  const wipe = await O.roomFor("wipeChan0001");
  const w1 = await seal(wipe, await ivoSays(wipe, { k: "msg", t: "WIPE one" }));
  const w2 = await seal(wipe, await ivoSays(wipe, { k: "msg", t: "WIPE two" }));
  await seal(wipe, await ivoSays(wipe, { k: "pin", ref: String(w1.id), on: true }));
  await ometa({ k: "channel-clear", id: "wipeChan0001", upto: w2.id + 100 }, { who: mallory }); // a plain member: ignored
  await ometa({ k: "channel-clear", id: "wipeChan0001", upto: w2.id + 100 }, { signed: false }); // unsigned: ignored
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "wipe" });
  check("clear: a plain member's or an unsigned clear is ignored", r.data?.messages?.length === 2 && r.data.messages[0].pinned === true, r.text);
  await ometa({ k: "channel-clear", id: "wipeChan0001", upto: w2.id });
  await seal(wipe, await ivoSays(wipe, { k: "react", ref: String(w1.id), e: "🔥", on: true })); // about a cleared message, after the clear
  const w3 = await seal(wipe, await ivoSays(wipe, { k: "msg", t: "after the clear", re: String(w1.id) }));
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "wipe" });
  msgs = r.data?.messages || [];
  check("clear by the owner: hive_read returns only what came after, no older page, no reply snippet", msgs.length === 1 && msgs[0].id === String(w3.id) && !/WIPE/.test(r.text) && r.data.has_older === false && !msgs[0].reply_to?.author, r.text);
  r = await mcp.call("hive_search", { server: "Owned Hive", channel: "wipe", query: "WIPE" });
  check("clear: hive_search doesn't find cleared messages", r.data?.total_matches === 0, r.text);
  n1 = db.inserts.length;
  r = await mcp.call("hive_react", { server: "Owned Hive", channel: "wipe", message_id: String(w1.id), emoji: "👍" });
  check("clear: reacting to a cleared message is refused, nothing written", r.isError === true && /cleared/.test(r.text) && db.inserts.length === n1, r.text);
  // Manage messages through a role the owner made and gave: then a member's clear counts
  await ometa({ k: "role", rid: "modsRole01", name: "mods", perms: 64 });
  await ometa({ k: "role", rid: "modsRole01", name: "mods", perms: 64 | 1 }, { who: mallory }); // can't give herself Administrator
  await ometa({ k: "member-roles", uid: mallory.uid, roles: ["modsRole01"] });
  const w4 = await seal(wipe, await ivoSays(wipe, { k: "msg", t: "WIPE four" }));
  await ometa({ k: "channel-clear", id: "wipeChan0001", upto: w4.id }, { who: mallory });
  await seal(wipe, await ivoSays(wipe, { k: "msg", t: "five survives" }));
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "wipe" });
  check("clear by a member with Manage messages (a role from the owner) counts", r.data?.messages?.map((m) => m.text).join() === "five survives", r.text);
  const since5 = db.rows.at(-1).created_at;
  setTimeout(async () => {
    const w6 = await seal(wipe, await ivoSays(wipe, { k: "msg", t: "WIPE six" }));
    await ometa({ k: "channel-clear", id: "wipeChan0001", upto: w6.id });
    await seal(wipe, await ivoSays(wipe, { k: "msg", t: "seven after" }));
  }, 300);
  r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "wipe", timeout_seconds: 5, since: since5 });
  check("clear: hive_wait_for_messages skips what a clear in the same batch took", r.data?.messages?.map((m) => m.text).join() === "seven after", r.text);

  // ---- issue mode: channel-settings {issues, issueTriage}; {k:"issue"} / {k:"issue-archive"} in the channel's room ----
  {
    const trent = await newPerson(); // a plain member (Mallory has Manage messages by now)
    const trentSays = (room, body) => app.signEvent(ivoS, room, { n: "Trent", ...body }, trent);
    await ometa({ k: "channel", id: "issuesChan01", name: "improvements" });
    const imp = await O.roomFor("issuesChan01");
    const pre = await seal(imp, await ivoSays(imp, { k: "msg", t: "ISS before the mode" }));
    await ometa({ k: "channel-settings", id: "issuesChan01", issues: true }, { signed: false }); // unsigned: ignored
    await ometa({ k: "channel-settings", id: "issuesChan01", issues: true }, { who: trent }); // no Manage channels: ignored
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "improvements" });
    check("issue mode: an unsigned or plain member's switch is ignored (no issue field)", !r.isError && r.data?.messages?.length === 1 && !("issue" in r.data.messages[0]), r.text);
    await ometa({ k: "channel-settings", id: "issuesChan01", issues: true });
    const a1 = await seal(imp, await trentSays(imp, { k: "msg", t: "ISS bug: trent's" }));
    const a2 = await seal(imp, await ivoSays(imp, { k: "msg", t: "ISS idea: ivo's" }));
    const a3 = await seal(imp, await trentSays(imp, { k: "msg", t: "ISS a reply", re: String(a1.id) }));
    const a4 = await seal(imp, await trentSays(imp, { k: "msg", t: "ISS trent's second" }));
    await seal(imp, await trentSays(imp, { k: "issue", ref: String(a2.id), st: "done" })); // not his, no triage: ignored
    await seal(imp, await trentSays(imp, { k: "issue", ref: String(a1.id), st: "doing" })); // the author may not set "doing": ignored
    await seal(imp, await trentSays(imp, { k: "issue", ref: String(a4.id), st: "wontfix" })); // the author: counts
    await seal(imp, { k: "issue", ref: String(a1.id), st: "done", n: "Trent", s: trent.uid }); // unsigned: ignored
    await seal(imp, await ivoSays(imp, { k: "issue", ref: String(pre.id), st: "open" })); // the owner marks an old message
    await seal(imp, await ivoSays(imp, { k: "issue", ref: String(a2.id), st: "doing" }));
    await seal(imp, await trentSays(imp, { k: "issue-archive", ids: [String(a2.id)] })); // not his: ignored
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "improvements" });
    const iss = (row) => r.data?.messages?.find((m) => m.id === String(row.id))?.issue;
    check("issue mode: new top-level messages open, a reply isn't an issue, an old message marked by the owner", iss(a1)?.status === "open" && iss(a3)?.status === null && iss(pre)?.status === "open" && iss(a1)?.archived === false, r.text);
    check("issue mode: forged / unauthorized statuses ignored, the author's wontfix and the owner's doing count", iss(a2)?.status === "doing" && iss(a2)?.archived === false && iss(a4)?.status === "wontfix", r.text);
    await seal(imp, await ivoSays(imp, { k: "issue", ref: String(a2.id), st: "done" }));
    await seal(imp, await ivoSays(imp, { k: "issue-archive", ids: [String(a2.id), String(a4.id)] }));
    await seal(imp, await trentSays(imp, { k: "issue-archive", ids: [String(a4.id)], un: true })); // the author unarchives his own
    await ometa({ k: "channel-settings", id: "issuesChan01", issueTriage: "everyone" });
    await seal(imp, await trentSays(imp, { k: "issue", ref: String(pre.id), st: "doing" })); // triage open to everyone: counts
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "improvements" });
    check("issue mode: archive by the owner, unarchive by the author, triage for everyone", iss(a2)?.status === "done" && iss(a2)?.archived === true && iss(a4)?.archived === false && iss(pre)?.status === "doing", r.text);
    r = await mcp.call("hive_search", { server: "Owned Hive", channel: "improvements", query: "ISS idea" });
    check("issue mode: hive_search carries issue too", r.data?.matches?.[0]?.issue?.status === "done" && r.data.matches[0].issue.archived === true, r.text);
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby" });
    check("issue mode: other channels have no issue field", !r.isError && !r.data?.messages?.some((m) => "issue" in m), r.text);
    setTimeout(async () => { await seal(imp, await trentSays(imp, { k: "msg", t: "ISS waited for" })); }, 300);
    r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "improvements", timeout_seconds: 5 });
    check("issue mode: hive_wait_for_messages returns a new one as open", r.data?.messages?.[0]?.text === "ISS waited for" && r.data.messages[0].issue?.status === "open" && r.data.messages[0].issue.archived === false, r.text);
    await ometa({ k: "channel-settings", id: "issuesChan01", issues: false });
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "improvements" });
    check("issue mode off: no issue field anymore", !r.isError && !r.data?.messages?.some((m) => "issue" in m), r.text);
  }

  db.expiresCol = false; // setup-disappearing.sql not run
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: "no sql yet", disappear_after_seconds: 120 });
  const nb = JSON.parse(lastInsert().ct);
  check("without setup-disappearing.sql: sent without expires_at, exp still in the signed payload, a note says so", !r.isError && !("expires_at" in lastInsert())
    && Math.abs(nb.exp - (DB_NOW() + 120e3)) < 15000 && /setup-disappearing/.test(r.data?.note || "") && (await app.verifyRow(ov, db.insertRows.at(-1), nb)).ok === true, r.text);
  db.expiresCol = true;

  check("stdout carried only JSON-RPC", mcp.badStdout.length === 0, mcp.badStdout);
  check("secrets and the private key never logged to stderr", !mcp.stderr.includes(SECRET) && !mcp.stderr.includes(other) && !mcp.stderr.includes(OSECRET) && !mcp.stderr.includes(ident.priv.d), mcp.stderr);
  check("every insert passes the table's checks and decrypts", (await Promise.all(db.inserts.map(openInsert))).every((b) => b && b.s === ME));
  // every insert, run through app.js's verifyRow (per server), lands inside the 10-minute window
  const states = new Map(), skews = [];
  let allOk = true;
  for (let i = 0; i < db.inserts.length; i++) {
    const ins = db.inserts[i], row = db.insertRows[i];
    const p = await openInsert(ins);
    if (!states.has(ins.server)) states.set(ins.server, verState(ins.server));
    const v = await app.verifyRow(states.get(ins.server), row, p);
    if (!v.ok || v.uid !== ME) allOk = false;
    skews.push(Math.abs(p.ts - Date.parse(row.created_at)));
  }
  check(`every insert verifies with app.js (db clock +25 min; worst |ts - created_at| ${Math.max(...skews)} ms)`, allOk && Math.max(...skews) < 5000, skews);
  console.log(`       fake db: ${db.inserts.length} inserts recorded, ${db.gets} GETs`);

  // ---- tools/claude-channel.mjs against the same fake: signs with the MCP's identity, else its own ----
  const cli = (args, env) => new Promise((ok) => execFile(process.execPath, [join(here, "..", "tools", "claude-channel.mjs"), ...args],
    { env: { ...process.env, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, ...env }, timeout: 20000 }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));
  const chanCfg = join(tmp, "channel-id.json"), noMcp = join(tmp, "no-mcp.json");
  let c = await cli(["send", "claude", "hello from the cli"], { HIVE_MCP_CONFIG: cfgPath, HIVE_CHANNEL_CONFIG: chanCfg });
  let cp = JSON.parse(lastInsert().ct), cv = await app.verifyRow(verState(D.id), db.insertRows.at(-1), cp);
  check("claude-channel send: signed with the MCP's identity, verified by app.js", c.code === 0 && lastInsert().room === plainRoom && cp.t === "hello from the cli" && cp.ch === "claude" && cv.ok && cv.uid === ME && Math.abs(cp.ts - Date.parse(db.insertRows.at(-1).created_at)) < 5000 && !existsSync(chanCfg), [c.out, cv]);
  c = await cli(["read", "claude", "50"], { HIVE_MCP_CONFIG: cfgPath, HIVE_CHANNEL_CONFIG: chanCfg });
  check("claude-channel read: marks verified (✓) and own messages", c.code === 0 && /Claude ✓ \(you\): hello from the cli/.test(c.out) && /plain hello/.test(c.out) && !existsSync(chanCfg), c.out);
  c = await cli(["send", "claude", "own identity"], { HIVE_MCP_CONFIG: noMcp, HIVE_CHANNEL_CONFIG: chanCfg });
  cp = JSON.parse(lastInsert().ct); cv = await app.verifyRow(verState(D.id), db.insertRows.at(-1), cp);
  const chanId = existsSync(chanCfg) && JSON.parse(readFileSync(chanCfg, "utf8")).identity;
  check("claude-channel without an MCP identity: makes its own file, signs with it", c.code === 0 && cv.ok && chanId && cv.uid === (await uidOfJwk(chanId.pub)) && cv.uid !== ME && !existsSync(noMcp), [c.out, cv]);
  // ---- 2b. a Hive reset: the configured servers go (once), the identity stays, hive_list_servers says so once ----
  section("2b. Hive reset");
  const rCfg = join(tmp, "reset.json"), link = "https://1vogada.github.io/hive/#" + SECRET;
  const readCfg = () => JSON.parse(readFileSync(rCfg, "utf8"));
  writeFileSync(rCfg, JSON.stringify({ name: "Claude", servers: [link], identity: ident }));
  const fresh = async (fn) => {
    const p = startMcp({ HIVE_MCP_CONFIG: rCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY });
    try { await p.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} }); p.write({ jsonrpc: "2.0", method: "notifications/initialized" }); return await fn(p); }
    finally { await p.stop(); }
  };
  let rr = await fresh((p) => p.call("hive_list_servers"));
  check("no hive_reset_info (setup-reset.sql not run): servers kept, nothing written", rr.data?.servers?.length === 1 && !rr.data.reset && !("resetEpoch" in readCfg()), rr.text);
  db.reset = { epoch: 0, at: null, note: null, scope: "all" };
  rr = await fresh((p) => p.call("hive_list_servers"));
  check("epoch 0 (never reset): servers kept, nothing written", rr.data?.servers?.length === 1 && !rr.data.reset && !("resetEpoch" in readCfg()), rr.text);
  db.reset = { epoch: 1, at: "2026-11-06T09:30:00.123+00:00", note: "Fresh start.", scope: "all" };
  let rr2;
  rr = await fresh(async (p) => { const a = await p.call("hive_list_servers"); rr2 = await p.call("hive_list_servers"); return a; });
  let rc = readCfg();
  check("reset #1: hive_list_servers says so (date, note, how many, where), no servers left", /Hive was reset on 2026-11-06 09:30 UTC \(reset #1\): "Fresh start\."/.test(rr.data?.reset || "") && /the server configured here was removed/.test(rr.data.reset) && rr.data.reset.includes(rCfg) && rr.data.servers.length === 0 && !rr.text.includes(SECRET), rr.text);
  check("reset #1: config has no servers, resetEpoch 1, the same identity, the notice shown once", Array.isArray(rc.servers) && rc.servers.length === 0 && rc.resetEpoch === 1 && rc.identity?.pub?.x === ident.pub.x && rc.identity.priv.d === ident.priv.d && !rc.resetNotice && !rr2.data?.reset && rr2.data?.my_id === undefined, [rc.resetEpoch, rc.servers, rr2.text]);
  rr = await fresh(async (p) => [await p.call("hive_list_servers"), await p.call("hive_read", { channel: "general" }), await p.call("hive_add_server", { invite_link: link }), await p.call("hive_list_servers")]);
  rc = readCfg();
  check("after the reset: no notice again, hive_add_server works, list shows it, same my_id", !rr[0].data?.reset && rr[1].isError === true && /No Hive servers/.test(rr[1].text) && !/was reset/.test(rr[1].text) && rr[2].data?.added === true && rr[3].data?.servers?.length === 1 && rr[3].data.my_id === ME && rc.resetEpoch === 1 && rc.servers.length === 1, rr.map((x) => x.text));
  // a tool call before hive_list_servers: its "no servers" error tells about the reset too
  db.reset = { epoch: 2, at: "2026-11-07T08:00:00Z", note: null, scope: "all" };
  rr = await fresh(async (p) => [await p.call("hive_read", { channel: "general" }), await p.call("hive_list_servers"), await p.call("hive_list_servers")]);
  check("reset #2: a tool call before hive_list_servers names the reset; list says it once (no note)", rr[0].isError === true && /reset #2\)\. Every server/.test(rr[0].text) && /No Hive servers/.test(rr[0].text) && /reset #2/.test(rr[1].data?.reset || "") && !rr[2].data?.reset && readCfg().resetEpoch === 2, rr.map((x) => x.text));
  // claude-channel: drops the MCP config's servers, says so once on stderr, notes the count in its own file (if there is one)
  writeFileSync(rCfg, JSON.stringify({ ...readCfg(), servers: [link, link.replace("#", "#x")] }));
  db.reset = { epoch: 3, at: "2026-11-08T08:00:00Z", note: "Third.", scope: "all" };
  c = await cli(["list"], { HIVE_MCP_CONFIG: rCfg, HIVE_CHANNEL_CONFIG: chanCfg });
  const c2 = await cli(["list"], { HIVE_MCP_CONFIG: rCfg, HIVE_CHANNEL_CONFIG: chanCfg });
  rc = readCfg();
  check("claude-channel: reset #3 noticed once, the MCP config's 2 servers dropped, its own file noted, nothing made", c.code === 0 && /Hive was reset on 2026-11-08 08:00 UTC \(reset #3\): "Third\."/.test(c.out) && /the 2 servers configured here were removed/.test(c.out) && c2.code === 0 && !/was reset/.test(c2.out) && rc.servers.length === 0 && rc.resetEpoch === 3 && rc.resetNotice?.dropped === 2 && JSON.parse(readFileSync(chanCfg, "utf8")).resetEpoch === 3 && !existsSync(noMcp), [c.out, c2.out]);
  rr = await fresh((p) => p.call("hive_list_servers"));
  check("the MCP server then shows claude-channel's reset notice once", /reset #3/.test(rr.data?.reset || "") && /2 servers/.test(rr.data.reset) && !readCfg().resetNotice, rr.text);
  db.reset = null;
} catch (e) {
  check("protocol test crashed", false, e.stack);
} finally {
  await mcp.stop();
  mock.close();
}

// ---------- 3. real endpoint, read-only ----------
section("3. real Supabase, read-only, brand-new random server");
if (OFFLINE) console.log("  skip (--offline)");
else {
  const cfg2 = join(tmp, "real.json");
  writeFileSync(cfg2, JSON.stringify({ servers: [newSecret()] }));
  const real = startMcp({ HIVE_MCP_CONFIG: cfg2 }); // URL + key come from ../config.js
  try {
    await real.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    real.write({ jsonrpc: "2.0", method: "notifications/initialized" });
    const r = await real.call("hive_list_servers", {}, { timeout: 30000 });
    if (/Couldn't reach/.test(r.text || "")) console.log("  skip (no network): " + r.text);
    else {
      check("real hive_list_servers: new server, no channels", r.data?.servers?.length === 1 && r.data.servers[0].channels.length === 0 && !r.isError, r.text);
      console.log("       " + JSON.stringify(r.data));
      const r2 = await real.call("hive_list_channels", {}, { timeout: 30000 });
      check("real hive_list_channels: empty", r2.data?.channels?.length === 0, r2.text);
      const r3 = await real.call("hive_read", { channel: "general" }, { timeout: 30000 });
      check("real hive_read: friendly 'no channels' error", r3.isError === true && /no channels/.test(r3.text), r3.text);
    }
  } catch (e) { check("real endpoint test crashed", false, e.stack); }
  finally { await real.stop(); }
}

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

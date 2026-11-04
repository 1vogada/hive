#!/usr/bin/env node
// Tests for hive-mcp.mjs. No dependencies, writes nothing to the real database.
//
//   node mcp/test.mjs            all tests (the last part does read-only GETs against the real Supabase)
//   node mcp/test.mjs --offline  skip the real-database part
//
// 1. Crypto: the browser app's own functions (sliced out of ../app.js, not re-implemented) against this module's.
// 2. Protocol + tools: spawns hive-mcp.mjs and drives it over stdio against an in-process fake Supabase
//    (REST + storage) that records every insert, then decrypts those inserts with app.js's unseal.
// 3. Real endpoint, read-only: a freshly generated secret (a server nobody has used) -> no rows, no writes.

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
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
    "const enc = new TextEncoder(); const dec = new TextDecoder(); const MAX_FILES = 10;",
    between("function b64u(bytes)", "const rand ="),
    between("function clean(s, max)", "function channelSlug"),
    between("function secretFrom(text)", "async function copy("),
    between("async function deriveServer(secret)", "// ---------- transport"),
    between("function cleanFiles(list, plain, serverId)", "const fileCache"),
    "return { b64u, unb64u, hex, secretFrom, deriveServer, seal, unseal, cleanFiles, encryptFile };",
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
  const path = a.id + "/" + app.b64u(crypto.getRandomValues(new Uint8Array(18)));
  const data = new TextEncoder().encode("file body");
  const ef = await app.encryptFile({ key: a.key }, path, data);
  check("app encryptFile -> module decryptFile", new TextDecoder().decode(await mine.decryptFile(m.key, path, ef.iv, ef.data)) === "file body");
  const files = [{ p: path, iv: ef.iv, name: "  a  b.txt ", type: "Text/Plain", size: 9 }, { p: "bad/path", iv: "x" }, { p: path, name: "noiv" }];
  check("cleanFiles same as app", JSON.stringify(mine.cleanFiles(files, false, a.id)) === JSON.stringify(app.cleanFiles(files, false, a.id)));
  const link = "https://1vogada.github.io/hive/#" + secret;
  check("secretFrom(link) same as app", mine.secretFrom(link) === app.secretFrom(link) && mine.secretFrom(link) === secret);
  check("secretFrom rejects junk", mine.secretFrom("https://x/#nope") === null && mine.secretFrom("") === null && mine.secretFrom("!".repeat(43)) === null);
  const want = "claude-" + createHash("sha256").update(secret + "mcp").digest("hex").slice(0, 12);
  check("sender id = claude- + sha256(secret+mcp)[:12]", (await mine.senderId(secret)) === want, await mine.senderId(secret));
  check("oneEmoji", mine.oneEmoji("👍") === "👍" && mine.oneEmoji("👍🏽") === "👍🏽" && mine.oneEmoji("👍👍") === null && mine.oneEmoji("ok") === null);
}

// ---------- fake Supabase ----------
const KEY = "test-publishable-key";
const db = { rows: [], files: new Map(), inserts: [], gets: 0, nextId: 1000, lastMs: 0 };
function stamp() {
  db.lastMs = Math.max(Date.now(), db.lastMs + 1);
  return new Date(db.lastMs).toISOString().replace("Z", "123+00:00");
}
function addRow({ server, room, iv, ct }) {
  const row = { id: db.nextId++, server, room, iv, ct, created_at: stamp() };
  db.rows.push(row);
  return row;
}
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
const mock = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type }); res.end(typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body)); };
  if (u.pathname.startsWith("/storage/v1/object/public/hive/")) {
    const f = db.files.get(u.pathname.slice("/storage/v1/object/public/hive/".length));
    return f ? send(200, f, "application/octet-stream") : send(404, { error: "not found" });
  }
  if (u.pathname !== "/rest/v1/messages") return send(404, { message: "no route" });
  if (req.headers.apikey !== KEY) return send(401, { message: "bad key" });
  if (req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    // same checks as setup.sql
    if (!/^[0-9a-f]{64}$/.test(b.server) || !/^[0-9a-f]{64}$/.test(b.room) || !(b.iv.length >= 8 && b.iv.length <= 32) || !(b.ct.length >= 1 && b.ct.length <= 12000) || Object.keys(b).sort().join() !== "ct,iv,room,server")
      return send(400, { message: "check constraint" });
    db.inserts.push(b);
    const row = addRow(b);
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
const ME = "claude-" + createHash("sha256").update(SECRET + "mcp").digest("hex").slice(0, 12);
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

const cfgPath = join(tmp, "hive-mcp.json");
writeFileSync(cfgPath, JSON.stringify({ name: "Claude", servers: ["https://1vogada.github.io/hive/#" + SECRET, "not a link"] }));
const mcp = startMcp({ HIVE_MCP_CONFIG: cfgPath, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_POLL_MS: "250" });
const lastInsert = () => db.inserts[db.inserts.length - 1];
const openInsert = async (ins) => (ins.iv === "plaintext" ? JSON.parse(ins.ct) : app.unseal(D.key, ins.room, ins.iv, ins.ct));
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
  check("send payload: right server/room, encrypted with app format", db.inserts.length === before + 1 && ins.server === D.id && ins.room === genRoom && ins.iv !== "plaintext");
  check("send payload: {k,t,re,n,s,es}", body.k === "msg" && body.t === "Hi Ivo, yes I can. **bold** 🐝" && body.re === String(hello.id) && body.n === "Claude" && body.s === ME && body.es === "native" && !("srv" in body), body);

  r = await mcp.call("hive_send", { channel: "claude", text: "plain hello" });
  ins = lastInsert(); body = await openInsert(ins);
  check("send to Claude channel: plaintext row with ch, no srv (server name stays secret)", ins.iv === "plaintext" && ins.room === plainRoom && !("srv" in body) && body.ch === "claude" && body.s === ME, ins);

  r = await mcp.call("hive_react", { channel: "general", message_id: String(hello.id), emoji: "👍" });
  body = await openInsert(lastInsert());
  check("hive_react payload", !r.isError && body.k === "react" && body.ref === String(hello.id) && body.e === "👍" && body.on === true && body.s === ME, body);
  r = await mcp.call("hive_react", { channel: "general", message_id: String(hello.id), emoji: ":thumbsup:" });
  check("hive_react rejects non-emoji", r.isError === true, r.text);

  r = await mcp.call("hive_edit", { channel: "general", message_id: sentId, text: "Hi Ivo, edited" });
  body = await openInsert(lastInsert());
  check("hive_edit own message payload", !r.isError && body.k === "edit" && body.ref === sentId && body.t === "Hi Ivo, edited" && body.s === ME && !("es" in body), body);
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
    addRow({ server: D.id, room: plainRoom, iv: "plaintext", ct: JSON.stringify({ k: "msg", t: "plain ping", n: "Ivo", s: IVO }) })), 500);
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
  r = await mcp.call("hive_send", { channel: "general", text: "x".repeat(2001) });
  check("too-long text -> isError", r.isError === true, r.text);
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

  check("stdout carried only JSON-RPC", mcp.badStdout.length === 0, mcp.badStdout);
  check("secrets never logged to stderr", !mcp.stderr.includes(SECRET) && !mcp.stderr.includes(other), mcp.stderr);
  check("every insert passes the table's checks and decrypts", (await Promise.all(db.inserts.map(openInsert))).every((b) => b && b.s === ME));
  console.log(`       fake db: ${db.inserts.length} inserts recorded, ${db.gets} GETs`);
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

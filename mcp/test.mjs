#!/usr/bin/env node
// Tests for hive-mcp.mjs. No dependencies, writes nothing to the real database.
//
//   node mcp/test.mjs            all tests (the last part does read-only GETs against the real Supabase)
//   node mcp/test.mjs --offline  skip the real-database part
//
// 1. Crypto: the browser app's own functions (sliced out of ../app.js, not re-implemented) against this module's.
//    The rules both run are one copy in src/shared/ (the server imports them, app.js gets them like any module): the
//    slices of app.js below take only the app's own code and get the shared names from there (appFn).
// 1b. Signatures: app.js's canon / signEvent / verifyRow, sliced out the same way, against this module's
//    identity file, signing and verification (both directions, plus tampered / stale / replayed events).
// 1f. Nicknames: Change nickname, Manage nicknames below / same / higher, the owner exempt, granting; the module's
//    replay against the app's checkNick / normRole / checkRoles (src/shared/).
// 2. Protocol + tools: spawns hive-mcp.mjs and drives it over stdio against an in-process fake Supabase
//    (REST + storage, its clock 25 minutes ahead) that records every insert, then decrypts those inserts
//    with app.js's unseal and checks their signatures with app.js's verifyRow. Includes an owned server
//    (signed genesis by the app's identity) with forged, replayed, stale and unsigned events, and
//    tools/claude-channel.mjs pointed at the same fake.
// 2b. Hive reset: hive_reset_info on the fake (missing, epoch 0, then resets 1 and 2) -> the MCP server drops
//    its configured servers once, keeps its identity, says so once in hive_list_servers; claude-channel too.
//    View-once attachments (vf): never downloaded, refused by hive_get_attachment, not searchable by file name, no
//    seen row from reading them; opened rows (o: 1) of members count, bots don't have to open them; vf needs Attach files.
// 2c. Protected servers: made by app.js code against a fake setup-servers.sql; the MCP joins with an invite
//    (lobby, grant), reads every key version, posts through hive_post, survives forged key events, is kicked,
//    let in again, knocks after a missed key change; private channels, issue tools, claude-channel.
// 1h. Bot approvals: proposals, decisions, the bypass row by row; the app's rules (src/shared/bots.js and gov-check.js)
//    against the module's replay.
//    Management tools (2c): each tool's proposal, approve / reject / withdraw by the app's events, the bypass on and off.
// 1j. Settings events with something odd in them: the app's own replay (sliced out of app.js) and the module's, side by side.
// 2e. Reading by the app's rules: rows that every Hive leaves out, cuts short or draws as something else, through hive_read,
//    hive_issues and hive_wait_for_messages; sending where every app would leave it out; which channel a call means.
// 3. Real endpoint, read-only: a freshly generated secret (a server nobody has used) -> no rows, no writes.

import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import * as mine from "./hive-mcp.mjs";
import { buildApp } from "../tools/build.mjs"; // app.js as the browser gets it, built from src/
import { checkMcp, mcpFiles, sharedFiles } from "../tools/check-mcp.mjs";
import { SHARED, appFn, appSlicer, loadAppFunctions } from "../tools/lib/app-code.mjs"; // src/shared/, and app.js's own code with it
import { attachRealtime, realtimeTime } from "./fake-realtime.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "hive-mcp.mjs");
// the MCP server's code as one text without `export ` (as app.js has none): mcp/hive-mcp.mjs, then mcp/lib/. The one
// block it has the same as app.js but can't share (anonymous poll keys: each side's own crypto) is compared with app.js's.
const mcpText = () => mcpFiles().map((f) => readFileSync(join(here, "..", f), "utf8")).join("\n").replace(/\r\n/g, "\n")
  .replace(/^export (?=(?:async\s+function|function|const|let|var|class)\b)/gm, "");
const OFFLINE = process.argv.includes("--offline");
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400) : "")); }
}
const section = (t) => console.log("\n" + t);
const newSecret = () => randomBytes(32).toString("base64url");
const tmp = mkdtempSync(join(tmpdir(), "hive-mcp-test-"));

// ---------- the app's own code, sliced out of app.js (tools/lib/app-code.mjs) ----------
const app = loadAppFunctions();

// ---------- 0. one copy of the rules ----------
section("0. the rules the app and the module both run: one copy (src/shared/)");
{
  const r = checkMcp();
  check("tools/check-mcp.mjs: mcp/ declares none of src/shared/'s names again, it imports them", !r.problems.length && r.shared === sharedFiles().length, r.problems.slice(0, 5));
  const names = ["P", "layerOf", "rpWhy", "rsWhy", "rsApply", "rpSafe", "rpGroups", "nickWhy", "cleanPoll", "EH_WARN"];
  check("what the module exports of them is src/shared/'s own (the same objects, not copies)", names.every((n) => n in SHARED && mine[n] === SHARED[n]), names.filter((n) => mine[n] !== SHARED[n]));
}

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
  // sizes hidden: short and longer messages come out equally long, padded rows open on both sides, and by an app
  // that knows nothing of padding (JSON.parse skips spaces, inflate reads the stored block in front)
  const same = [];
  for (const t of ["yes", "a paragraph ".repeat(30)]) for (const [x, y, k1, k2] of [[mine, app, m.key, a.key], [app, mine, a.key, m.key]]) {
    const o = { k: "msg", t, n: "x" }, r = await x.seal(k1, "room-p", o, false, true);
    same.push(r.ct.length);
    if (JSON.stringify(await y.unseal(k2, "room-p", r.iv, r.ct)) !== JSON.stringify(o)) same.push("unreadable");
  }
  check("padded: 3 and 360 characters are the same size, read by both", new Set(same).size === 1 && same[0] === 1387, same.join());
  const noise = { k: "msg", t: Array.from({ length: 9000 }, (_, i) => String.fromCharCode(33 + (i * i * 7 + i * 13) % 90)).join("") };
  for (const [what, x, y, k1, k2] of [["module", mine, app, m.key, a.key], ["app", app, mine, a.key, m.key]]) for (const [n, o] of [["long", long], ["noisy", noise]]) {
    const r = await x.seal(k1, "room-p", o, true, true);
    check(`padded and compressed (${n}, ${what}): one of the sizes, read by the other`, [1387, 2752, 5483, 12000].includes(r.ct.length) && JSON.stringify(await y.unseal(k2, "room-p", r.iv, r.ct)) === JSON.stringify(o), r.ct.length);
  }
  const edge = { t: "x".repeat(8984 - 8) }, er = await app.seal(a.key, "room-p", edge, false, true), over = await app.seal(a.key, "room-p", { t: edge.t + "x" }, false, true);
  check("padded: the largest step is exactly the row limit", er.ct.length === 12000 && over.ct.length > 12000, er.ct.length + " " + over.ct.length);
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
  // video messages: a valid vmsg {d, th} on a film stays; a bad length or type drops it, a bad picture only the picture
  const vm = (vmsg, type = "video/mp4") => ({ p: path, iv: ef.iv, name: "video-message.mp4", type, size: 9, vmsg });
  const mOut = app.cleanFiles([vm({ d: 4.56, th: "/9j/AAAA", x: 1 }), vm({ d: 4, th: "<svg>" }), vm({ d: 400 }), vm({ d: 4 }, "image/png"), vm("4")], false, a.id).map((f) => f.vmsg);
  check("cleanFiles keeps a valid vmsg field, drops bad ones", JSON.stringify(mOut) === JSON.stringify([{ d: 4.6, th: "/9j/AAAA" }, { d: 4 }, null, null, null]), mOut);
  // voice messages: a valid voice {d, w} on an audio file stays (d to 0.1 s); anything off is dropped and it is a plain audio file
  const vw = Array.from({ length: 64 }, (_, i) => i * 4), vf = (voice, type = "audio/webm") => ({ p: path, iv: ef.iv, name: "voice-message.webm", type, size: 9, voice });
  const vOut = app.cleanFiles([vf({ d: 12.34, w: vw, x: 1 }), vf({ d: 3, w: vw }, "image/png"), vf({ d: 400, w: vw }), vf({ d: 3, w: [1, 256] }), vf({ d: 3, w: [1.5] }), vf({ d: "3", w: vw }), vf({ d: 3, w: [] }), vf([3, vw])], false, a.id);
  // voice transcripts (16 Nov 2026): tx is clean text of at most 4,000 characters, or it goes
  const tOut = app.cleanFiles([vf({ d: 3, w: vw, tx: " hi‮ there " }), vf({ d: 3, w: vw, tx: 5 }), vf({ d: 3, w: vw, tx: "y".repeat(5000) })], false, a.id);
  check("cleanFiles keeps a voice transcript (tx) as clean text, cut at 4,000 characters; drops one that isn't text", tOut[0].voice.tx === "hi there" && !("tx" in tOut[1].voice) && tOut[2].voice.tx.length === 4000, tOut.map((f) => f.voice && f.voice.tx && f.voice.tx.length));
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
const db = { reqs: 0, reqLog: [], reset: null, rows: [], files: new Map(), fileGets: 0, inserts: [], insertRows: [], gets: 0, nextId: 1000, lastMs: 0, skew: SKEW, expiresCol: true, servers: {}, invites: {}, rpcs: [], noPost2: false };
function stamp() {
  db.lastMs = Math.max(Date.now() + db.skew, db.lastMs + 1);
  return isoAt(db.lastMs);
}
let RT = null; // the fake Realtime (fake-realtime.mjs): every added row goes out as an INSERT event
function addRow({ server, room, iv, ct }) {
  const row = { id: db.nextId++, server, room, iv, ct, created_at: stamp() };
  db.rows.push(row);
  if (RT) RT.insert(row);
  return row;
}
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
// setup-servers.sql (+ setup-disappearing.sql's hive_post2), the same checks and messages as demoServerRpc in app.js
const sha = (t) => createHash("sha256").update(String(t ?? "")).digest("hex");
class DbError extends Error { constructor(msg, hint, code = "P0001") { super(msg); this.hint = hint; this.code = code; } }
function fakeRpc(fn, a) {
  const raise = (msg, hint) => { throw new DbError(msg, hint); };
  const srv = (id) => { const v = db.servers[id]; if (!v) raise("This server isn't protected (or doesn't exist)."); if (v.deleted) raise("This server was deleted by its owner."); return v; };
  const now = Date.now() + db.skew;
  switch (fn) {
    case "hive_server_info": { const v = db.servers[a.p_server]; return v ? { registered: true, epoch: v.epoch, deleted: !!v.deleted } : { registered: false }; }
    case "hive_server_register": {
      const id = sha(a.p_proof);
      if (db.servers[id]) raise("This server is already protected.");
      db.servers[id] = { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, owner_hash: a.p_owner_hash, knock_room: a.p_knock_room, knock_hash: a.p_knock_hash };
      return { id, epoch: a.p_epoch };
    }
    case "hive_post2":
      if (db.noPost2) throw new DbError("Could not find the function public.hive_post2", "", "PGRST202");
      if (!(Date.parse(a.p_expires_at) > now && Date.parse(a.p_expires_at) <= now + 30 * 86400e3 + 300e3)) raise("A disappearing message must expire in the future and at most 30 days from now.", "hive-expiry");
      // falls through
    case "hive_post": {
      const v = srv(a.p_server), h = sha(a.p_token);
      const ok = h === v.write_hash || (a.p_room === v.knock_room && h === v.knock_hash)
        || Object.values(db.invites).some((i) => i.server === a.p_server && i.lobby_room === a.p_room && i.lobby_hash === h && !i.revoked);
      if (!ok) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      if (!(a.p_iv.length >= 8 && a.p_iv.length <= 32) || !(a.p_ct.length >= 1 && a.p_ct.length <= 12000)) raise("check constraint");
      const row = addRow({ server: a.p_server, room: a.p_room, iv: a.p_iv, ct: a.p_ct });
      if (fn === "hive_post2") row.expires_at = a.p_expires_at;
      return row;
    }
    case "hive_server_rotate": {
      const v = srv(a.p_server);
      if (![v.manage_hash, v.owner_hash].includes(sha(a.p_auth))) raise("You don't have the moderator key of this server.");
      if (a.p_epoch !== v.epoch + 1) raise("Someone else changed the server key just now. Please try again.", "hive-epoch");
      Object.assign(v, { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash });
      return { epoch: a.p_epoch };
    }
    case "hive_invite_create": {
      const v = srv(a.p_server);
      if (sha(a.p_token) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      db.invites[a.p_id] = { server: a.p_server, blob_iv: a.p_iv, blob_ct: a.p_ct, lobby_room: a.p_lobby_room, lobby_hash: a.p_lobby_hash, revoked: false, uses: 0 };
      return { id: a.p_id };
    }
    case "hive_invite_open": {
      const i = db.invites[sha(a.p_token)];
      if (!i) raise("This invite link doesn't work. It may be mistyped, or it was deleted with its server.");
      if (i.revoked) raise("This invite was revoked.");
      i.uses++;
      return { server: i.server, iv: i.blob_iv, ct: i.blob_ct };
    }
  }
  throw new DbError("Could not find the function public." + fn, "", "PGRST202");
}
const mock = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/rest/")) { db.reqs++; db.reqLog.push(req.method + " " + u.pathname + u.search); } // (2d: no polling)
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, Date: new Date(Date.now() + db.skew).toUTCString() }); res.end(typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body)); };
  if (u.pathname.startsWith("/storage/v1/object/public/hive/")) {
    db.fileGets++; // (view-once attachments: never downloaded)
    const f = db.files.get(u.pathname.slice("/storage/v1/object/public/hive/".length));
    return f ? send(200, f, "application/octet-stream") : send(404, { error: "not found" });
  }
  // setup-reset.sql's function; db.reset = null plays a database without it (PostgREST's 404)
  if (u.pathname === "/rest/v1/rpc/hive_reset_info" && req.method === "POST" && req.headers.apikey === KEY)
    return db.reset ? send(200, db.reset) : send(404, { code: "PGRST202", message: "Could not find the function public.hive_reset_info without parameters in the schema cache" });
  if (u.pathname.startsWith("/rest/v1/rpc/") && req.method === "POST" && req.headers.apikey === KEY) {
    let raw = "";
    for await (const c of req) raw += c;
    const fn = u.pathname.slice("/rest/v1/rpc/".length), args = JSON.parse(raw || "{}");
    try {
      const out = fakeRpc(fn, args);
      db.rpcs.push({ fn, args });
      if (fn === "hive_post" || fn === "hive_post2") { // the MCP's posts through the gate, kept like its direct inserts
        const ins = { server: out.server, room: out.room, iv: out.iv, ct: out.ct, ...(out.expires_at ? { expires_at: out.expires_at } : {}), via: fn };
        db.inserts.push(ins); db.insertRows.push(out);
        return send(200, { id: out.id, created_at: out.created_at });
      }
      return send(200, out);
    } catch (e) { return send(e.code === "PGRST202" ? 404 : 400, { code: e.code, message: e.message, hint: e.hint || null }); }
  }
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
    // setup-servers.sql's insert policy: a protected server's rows only through hive_post
    if (db.servers[b.server]) return send(401, { code: "42501", message: "new row violates row-level security policy for table \"messages\"" });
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
    const f = { eq: (x) => String(x) === val, neq: (x) => String(x) !== val, gt: (x) => String(x) > val, gte: (x) => String(x) >= val, lt: (x) => String(x) < val, lte: (x) => String(x) <= val, in: (x) => val.replace(/^\(|\)$/g, "").split(",").includes(String(x)) }[op];
    if (!f) return send(400, { message: "op " + op });
    const T = k === "created_at" ? (x) => mine.tsNorm(x) : (x) => x; // timestamps compare as times (PostgREST does), not as text
    const tf = k === "created_at" && op !== "in" ? { eq: (x) => T(x) === T(val), neq: (x) => T(x) !== T(val), gt: (x) => T(x) > T(val), gte: (x) => T(x) >= T(val), lt: (x) => T(x) < T(val), lte: (x) => T(x) <= T(val) }[op] : f;
    list = list.filter((r) => tf(r[k]));
  }
  const order = (u.searchParams.get("order") || "").split(",").filter(Boolean).map((o) => o.split("."));
  list.sort((a, b) => { for (const [c, d] of order) { const x = c === "id" ? a.id - b.id : cmp(a[c], b[c]); if (x) return d === "desc" ? -x : x; } return 0; });
  if (u.searchParams.has("limit")) list = list.slice(0, +u.searchParams.get("limit"));
  const cols = (u.searchParams.get("select") || "*").split(",");
  send(200, list.map((r) => (cols[0] === "*" ? r : Object.fromEntries(cols.map((c) => [c, r[c]])))));
});
RT = attachRealtime(mock, { key: KEY });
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

// ---------- 1e. bot presence: the module's sealed, signed presence against app.js's presenceSigOk ----------
section("1e. bot presence vs app.js");
{
  const idPath = join(tmp, "identity-presence.json");
  writeFileSync(idPath, JSON.stringify({ name: "Claude", servers: [] }));
  const who = await mine.loadIdentity(idPath);
  const secret = newSecret(), d = await mine.deriveServer(secret), a = await app.deriveServer(secret);
  const now = Date.now();
  const sp = await mine.sealPresence({ serverId: d.id, key: d.key, who, name: "Claude", st: "dnd", cs: { t: "Backend unavailable", e: "🤖", until: 5 } });
  const m = await app.unseal(a.key, "presence:" + a.id, sp.iv, sp.ct);
  check("presence: app.js opens the module's payload (AAD presence:<server id>) with the person fields only",
    m.n === "Claude" && m.s === who.uid && m.st === "dnd" && m.idle === false && m.cs.t === "Backend unavailable" && m.cs.e === "" && m.cs.until === 0
      && Object.keys(m).sort().join() === "cs,idle,n,nc,pk,s,sig,st,ts,v", m);
  let v = await app.presenceSigOk(a.id, m, now);
  check("presence: app.js presenceSigOk accepts it as the bot's own (uid = hash of its key)", v.ok === true && v.uid === who.uid, v);
  const cache = new Map();
  v = await app.presenceSigOk(a.id, m, now, cache); const v2 = await app.presenceSigOk(a.id, m, now, cache);
  check("presence: cached check gives the same answer (one ECDSA check per payload)", v.ok && v2.ok && cache.size === 1);
  check("presence: a changed status is refused", (await app.presenceSigOk(a.id, { ...m, st: "online" }, now)).why === "bad");
  check("presence: another server's id is refused (signature bound to the server)", (await app.presenceSigOk("ab".repeat(32), m, now)).why === "bad");
  check("presence: too old / too far ahead is stale (40 min)", (await app.presenceSigOk(a.id, m, now + 41 * 60e3)).why === "stale" && (await app.presenceSigOk(a.id, m, now - 41 * 60e3)).why === "stale"
    && (await app.presenceSigOk(a.id, m, now + 30 * 60e3)).ok);
  check("presence: unsigned (an older app) is 'unsigned', not 'bad'", (await app.presenceSigOk(a.id, { n: "Claude", s: who.uid, st: "online", idle: false }, now)).why === "unsigned");
  // someone else claiming the bot's uid: their own key, the bot's uid
  const kp = await crypto.subtle.generateKey(app.ECDSA, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const mallory = { uid: await app.uidOf(raw), pk: app.b64u(raw), priv: kp.privateKey };
  const forged = await mine.signEvent({ id: d.id, lme: null }, "presence", { n: "Claude", idle: false, st: "online" }, mallory);
  check("presence: signed by another key is refused for the bot's uid, counts only as that key's own", (await app.presenceSigOk(a.id, { ...forged, s: who.uid }, now)).why === "bad"
    && (await app.presenceSigOk(a.id, forged, now)).uid === mallory.uid);
  check("presence: an event signature (a row) doesn't pass as presence", (await app.presenceSigOk(a.id, await mine.signEvent({ id: d.id, lme: null }, "cd".repeat(32), { n: "Claude", idle: false, st: "online" }, who), now)).why === "bad");
  const ep = await mine.sealPresence({ serverId: d.id, key: d.key, epoch: 3, who, name: "x".repeat(50), st: "weird" });
  const lp = app.layerOf(ep.iv);
  const m3 = await app.unseal(a.key, "presence:" + a.id, lp.iv, ep.ct);
  check("presence: a protected server's key version goes before the iv (e3:), unknown states become online, the name is cut to 30, no cs without text",
    lp.L === 3 && m3.st === "online" && m3.n.length === 30 && !("cs" in m3) && (await app.presenceSigOk(a.id, m3, now)).ok, [lp, m3]);
}

// ---------- 1c. dice (/roll) ----------
section("1c. dice messages vs app.js");
{
  const r = app.diceRoll(app.diceParse("2d6+3"));
  check("app roll is accepted by the module (hive_read dice)", JSON.stringify(mine.cleanDice(r)) === JSON.stringify(r) && r.rolls.length === 2 && r.total === r.rolls[0] + r.rolls[1] + 3, JSON.stringify(r));
  check("a forged total is refused by app and module", !app.cleanDice({ ...r, total: r.total + 1 }) && !mine.cleanDice({ ...r, total: r.total + 1 }));
  check("a roll that doesn't fit its dice is refused by both", !app.cleanDice({ spec: "d6", sides: 6, rolls: [7], mod: 0, total: 7 }) && !mine.cleanDice({ spec: "d6", sides: 6, rolls: [7], mod: 0, total: 7 }));
  check("the plain-text fallback", app.diceText({ spec: "2d6+3", sides: 6, rolls: [4, 6], mod: 3, total: 13 }) === "🎲 2d6+3 → 4 + 6 + 3 = 13" && app.diceText({ spec: "d20", sides: 20, rolls: [17], mod: 0, total: 17 }) === "🎲 d20 → 17");
}

// ---------- 1d. role picker (self-assignable roles): the replay rules ----------
// The module's settings replay (govReplay: authorize + applyGov, its port of the app's) runs a scripted log; at every
// role-pick / role-self entry the app's own rules (src/shared/gov-rules.js) judge the same state and must agree, and
// rsApply must give the same roles: the replay calls the rules where and as the app does.
section("1d. role picker: replay rules, module vs app.js");
{
  const rpApp = SHARED; // P, SELF_SAFE, rpSafe, rpGroups, rpWhy, rsWhy, rsApply
  const { P } = rpApp, T0 = Date.parse("2026-11-09T10:00:00Z");
  const O = "ownerUid0000000000000A", A = "adminUid0000000000000A", M = "memberUid000000000000M", N = "memberUid000000000000N", W = "memberUid000000000000W", X = "outsiderUid0000000000X";
  const log = [];
  const ev = (who, m, signed = true) => log.push({ id: 100 + log.length, at: new Date(T0 + log.length * 1000).toISOString(), m, ver: signed ? { ok: true, uid: who } : { ok: false, why: "unsigned" } });
  const role = (rid, name, perms = 0) => ev(O, { k: "role", rid, name, perms, pv: 1 });
  ev(O, { k: "genesis", name: "Pick test" });
  role("hiSafe01", "Veteran"); role("modRole1", "Mods", P.MANAGE_ROLES); role("gamesA01", "Minecraft"); role("gamesB01", "Valorant");
  role("pronHe01", "he/him"); role("pronShe1", "she/her"); role("admin001", "Admins", P.ADMIN); role("muted001", "Muted"); role("ovrRole1", "Helpers");
  role("viewRol1", "Insiders", P.VIEW_CHANNEL);
  ev(O, { k: "channel-perms", id: "chan0001", t: "r", tid: "ovrRole1", a: P.MANAGE_MESSAGES, d: 0 });
  ev(O, { k: "channel-perms", id: "chan0002", t: "r", tid: "viewRol1", a: P.VIEW_CHANNEL, d: 0 }); // a private channel's way in: still pickable
  for (const [u, n] of [[M, "Mia"], [N, "Ned"], [A, "Ada"], [W, "Wes"]]) ev(u, { k: "member", name: n });
  ev(O, { k: "member-roles", uid: A, roles: ["modRole1"] });
  const at = {};
  const mark = (name) => { at[name] = log.length - 1; };
  const games = { id: "grpGames", name: "Games", roles: ["gamesA01", "gamesB01", "viewRol1"] }, prons = { id: "grpPrns", name: "Pronouns", one: true, roles: ["pronHe01", "pronShe1"] };
  ev(O, { k: "role-pick", groups: [games, { id: "grpBad1", name: "Bad", roles: ["admin001"] }] }); mark("pickAdmin");
  ev(O, { k: "role-pick", groups: [{ id: "grpBad2", name: "Bad", roles: ["modRole1"] }] }); mark("pickManage");
  ev(O, { k: "role-pick", groups: [{ id: "grpBad3", name: "Bad", roles: ["ovrRole1"] }] }); mark("pickOverride");
  ev(M, { k: "role-pick", groups: [games] }); mark("pickNoPerm");
  ev(A, { k: "role-pick", groups: [games, { id: "grpHigh", name: "High", roles: ["hiSafe01"] }] }); mark("pickAbove");
  ev(A, { k: "role-pick", groups: [games, prons] }); mark("pickOk");
  ev(M, { k: "role-self", add: ["admin001"] }); mark("forgeAdmin");
  ev(M, { k: "role-self", add: ["modRole1"] }); mark("forgeMods");
  ev(M, { k: "role-self", add: ["hiSafe01"] }); mark("forgeSafeNotListed");
  ev(M, { k: "role-self", add: ["gamesA01", "gamesB01", "pronHe01", "viewRol1"] }); mark("pick3");
  ev(M, { k: "role-self", add: ["pronShe1"] }); mark("swap");
  ev(M, { k: "role-self", add: ["pronHe01", "pronShe1"] }); mark("twoOfOne");
  ev(M, { k: "role-self", rm: ["gamesB01"] }); mark("drop");
  ev(O, { k: "member-roles", uid: M, roles: ["gamesA01", "pronShe1", "viewRol1", "muted001"] });
  ev(M, { k: "role-self", rm: ["muted001"] }); mark("dropMuted");
  ev(M, { k: "role-self", add: ["gamesB01"] }, false); mark("unsigned");
  ev(X, { k: "role-self", add: ["gamesB01"] }); mark("outsider");
  ev(N, { k: "role-self", add: [] }); mark("empty");
  ev(N, { k: "role-self", add: ["gamesA01"], rm: ["gamesA01"] }); mark("both");
  ev(O, { k: "role", rid: "gamesB01", name: "Valorant", perms: P.KICK, pv: 1 }); // made dangerous after it was listed
  ev(N, { k: "role-self", add: ["gamesB01"] }); mark("nowDangerous");
  ev(O, { k: "timeout", uid: N, until: T0 + 3600e3, reason: "" });
  ev(N, { k: "role-self", add: ["gamesA01"] }); mark("timedOut");
  ev(A, { k: "role-pick", groups: [{ ...games, roles: ["gamesA01", "viewRol1"] }] }); mark("unlistPronouns"); // (Valorant has Kick now: it must leave the list too)
  ev(M, { k: "role-self", rm: ["pronShe1"] }); mark("dropUnlisted");
  ev(O, { k: "welcome", on: true, rules: "", roles: ["hiSafe01"] });
  ev(W, { k: "role-self", add: ["hiSafe01", "gamesA01"] }); mark("legacyWelcome");
  ev(O, { k: "ban", uid: M, reason: "" });
  ev(M, { k: "role-self", add: ["gamesA01"] }); mark("banned");

  const full = mine.govReplay(log, { channels: ["chan0001", "chan0002"] });
  const v = (name) => full.verdicts[at[name]];
  const roles = (u) => [...(full.g.memberRoles.get(u) || [])].sort().join();
  check("role-pick: Administrator, Manage roles and a channel override with Manage messages are never pickable", /strong permissions/.test(v("pickAdmin")) && /strong permissions/.test(v("pickManage")) && /strong permissions/.test(v("pickOverride")), [v("pickAdmin"), v("pickManage"), v("pickOverride")]);
  check("role-pick: needs Manage roles, and only roles below the sender's top role", /Manage roles/.test(v("pickNoPerm")) && /isn't below/.test(v("pickAbove")) && v("pickOk") === null, [v("pickNoPerm"), v("pickAbove"), v("pickOk")]);
  check("forged role-self of a non-pickable role ignored (Admins, Mods, a safe role not in a group)", [v("forgeAdmin"), v("forgeMods"), v("forgeSafeNotListed")].every((x) => /isn't self-assignable/.test(x || "")), [v("forgeAdmin"), v("forgeMods"), v("forgeSafeNotListed")]);
  check("role-self: picks, pick-one group swaps, two of a pick-one group refused, drop works", v("pick3") === null && v("swap") === null && /pick one/.test(v("twoOfOne")) && v("drop") === null, [v("pick3"), v("swap"), v("twoOfOne"), v("drop")]);
  check("role-self: can't drop a role nobody may pick (Muted), unsigned / outsider / empty / add+rm refused", /isn't self-assignable/.test(v("dropMuted")) && v("unsigned") === "unsigned" && /not a member/.test(v("outsider")) && /bad/.test(v("empty")) && /bad/.test(v("both")), [v("dropMuted"), v("unsigned"), v("outsider"), v("empty"), v("both")]);
  check("a listed role that gets a dangerous permission stops being pickable; timed out and banned members can't pick", /isn't self-assignable/.test(v("nowDangerous")) && v("timedOut") === "timed out" && v("banned") === "banned", [v("nowDangerous"), v("timedOut"), v("banned")]);
  check("a role taken out of the picker can't be dropped (or picked) by role-self any more", v("unlistPronouns") === null && /isn't self-assignable/.test(v("dropUnlisted")), [v("unlistPronouns"), v("dropUnlisted")]);
  check("the welcome screen's older list counts as one more group", v("legacyWelcome") === null && roles(W) === "gamesA01,hiSafe01", [v("legacyWelcome"), roles(W)]);
  check("the roles in the end: Mia kept she/her and Muted (set by the owner), Ned nothing", roles(M) === ["gamesA01", "muted001", "pronShe1", "viewRol1"].sort().join() && roles(N) === "", [roles(M), roles(N)]);
  // the app's rules on the same states, step by step
  let agree = 0, differ = [];
  for (let i = 0; i < log.length; i++) {
    const k = log[i].m.k;
    if (k !== "role-pick" && k !== "role-self") continue;
    const before = mine.govReplay(log.slice(0, i), { channels: ["chan0001", "chan0002"] }).g, e = log[i], actor = e.ver.ok ? e.ver.uid : null;
    if (!actor || before.bans.has(actor)) { agree++; continue; } // authorize's own checks, before these rules
    const appWhy = k === "role-pick" ? rpApp.rpWhy(before, actor, e.m) : rpApp.rsWhy(before, actor, e.m, Date.parse(e.at));
    if (appWhy !== full.verdicts[i]) { differ.push([i, k, appWhy, full.verdicts[i]]); continue; }
    if (k === "role-self" && !appWhy) {
      const after = mine.govReplay(log.slice(0, i + 1), { channels: ["chan0001", "chan0002"] }).g;
      rpApp.rsApply(before, actor, e.m);
      if ([...before.memberRoles.get(actor)].sort().join() !== [...after.memberRoles.get(actor)].sort().join()) { differ.push([i, "apply"]); continue; }
    }
    agree++;
  }
  check(`app.js agrees with the module on every role-pick / role-self (${agree})`, !differ.length && agree >= 20, differ);
  const g0 = mine.govReplay(log.slice(0, at.pickOk), { channels: ["chan0001", "chan0002"] }).g;
  const bad = Object.values(P).filter((bit) => bit & ~rpApp.SELF_SAFE);
  check("every permission beyond Send / React / Attach / Create invite / View channels / Change nickname makes a role unpickable (app and module)",
    bad.length === 15 && bad.every((bit) => { g0.roles.set("probe001", { perms: bit }); return !rpApp.rpSafe(g0, "probe001") && !mine.rpSafe(g0, "probe001"); })
    && (g0.roles.set("probe001", { perms: rpApp.SELF_SAFE }), rpApp.rpSafe(g0, "probe001") && mine.rpSafe(g0, "probe001")));
}

// ---------- 1e2. the panic button (src/shared/gov-rules.js, src/server/panic.js) ----------
section("1e2. panic button");
{
  const { P, panicLinkNo, hasLink } = SHARED, T0 = Date.parse("2026-12-22T10:00:00Z");
  const O = "ownerUid0000000000000A", K = "kickrUid0000000000000A", M = "memberUid000000000000M", N = "memberUid000000000000N";
  const log = [], ev = (who, m) => log.push({ id: 100 + log.length, at: new Date(T0 + log.length * 1000).toISOString(), m, ver: { ok: true, uid: who } });
  const press = (who, value) => ev(who, { k: "server-setting", key: "panic", value });
  const run = () => { const r = mine.govReplay(log, { channels: ["chan0001"] }); return { g: r.g, last: r.verdicts.at(-1) }; };
  ev(O, { k: "genesis", name: "Raid" }); ev(O, { k: "role", rid: "kickers1", name: "Kickers", perms: P.KICK, pv: 1 });
  ev(M, { k: "member", name: "Mia" }); ev(K, { k: "member", name: "Kim" }); ev(O, { k: "member-roles", uid: K, roles: ["kickers1"] });
  press(M, "on"); let r = run();
  check("panic: a member can't press it", !!r.last && !r.g.panic, r.last);
  press(O, "on"); r = run();
  check("panic: the owner can, and it says since when and by whom", !r.last && r.g.panic && r.g.panic.by === O && r.g.panic.id === log.at(-1).id, r.g.panic);
  const link = { k: "msg", t: "look https://evil.example" };
  check("panic: no links from a member, but from the owner and a moderator", panicLinkNo(r.g, M, "chan0001", link) && !panicLinkNo(r.g, O, "chan0001", link) && !panicLinkNo(r.g, K, "chan0001", link));
  check("panic: plain words pass, links in polls count, file names don't", !panicLinkNo(r.g, M, "chan0001", { k: "msg", t: "www is slow, e.g. at 3.14" }) && hasLink({ t: "x", poll: { o: ["www.evil.example"] } }) && !hasLink({ t: "x", f: [{ name: "www.a.txt" }] }));
  ev(M, { k: "member", name: "Mia" }); check("panic: who is in may say so again", !run().last);
  ev(N, { k: "member", name: "Ned" }); r = run(); check("panic: nobody new", !!r.last && !r.g.roster.has(N), r.last);
  press(O, "off"); r = run(); check("panic: lifted", !r.last && !r.g.panic && !panicLinkNo(r.g, M, "chan0001", link));
  ev(N, { k: "member", name: "Ned" }); r = run(); check("panic: and new people get in again", !r.last && r.g.roster.has(N));
}

// ---------- 1f. nicknames: who may change or reset whose nickname ----------
// A scripted settings log through the module's replay (govReplay); at every nick / role / member-roles entry the
// app's own rules (checkNick, normRole: src/shared/gov-rules.js; checkRoles: src/shared/gov-check.js) judge the same state
// and must give the same verdict, and normRole the same role.
section("1f. nicknames: Change nickname, Manage nicknames' reach, module vs app.js");
{
  const nk = SHARED; // P, P_ALL, P_DEFAULT, checkRoles, checkNick, nickWhy, nickScope, normRole
  const { P } = nk, T0 = Date.parse("2026-11-16T10:00:00Z");
  check("the module's permission bits are the app's (src/shared/governance.js): Change nickname = 1 << 20, everything = 2^21 - 1",
    mine.P === P && P.CHANGE_NICKNAME === 1 << 20 && nk.P_ALL === (1 << 21) - 1 && (nk.P_DEFAULT & P.CHANGE_NICKNAME) !== 0, [Object.keys(P).length, Object.keys(mine.P).length]);
  const u = (c) => (c + "Uid").padEnd(21, "0") + c; // 22-character ids
  const O = u("O"), H = u("H"), A = u("A"), B = u("B"), L = u("L"), E = u("E"), D = u("D"), F = u("F"), MAL = u("M");
  const log = [], at = {};
  const ev = (who, m, ver) => log.push({ id: 100 + log.length, at: new Date(T0 + log.length * 1000).toISOString(), m, ver: ver || (who ? { ok: true, uid: who } : { ok: false, why: "unsigned" }) });
  const mark = (name) => { at[name] = log.length - 1; };
  const nick = (who, uid, n, name) => { ev(who, { k: "nick", uid, nick: n }); mark(name); };
  const roleEv = (m, name, who = O) => { ev(who, { k: "role", pv: 1, ...m }); if (name) mark(name); };
  const EV_OFF = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL; // @everyone without Change nickname
  ev(O, { k: "genesis", name: "Nick test" });
  // created top to bottom: Seniors > Admins > Mods > Juniors > Scoped (a role's position = how early it was made)
  roleEv({ rid: "senior01", name: "Seniors", perms: 0, pn: 1 });
  roleEv({ rid: "admin001", name: "Admins", perms: P.ADMIN, pn: 1 });
  roleEv({ rid: "mods0001", name: "Mods", perms: P.MANAGE_NICKNAMES | P.MANAGE_ROLES, pn: 1 });
  roleEv({ rid: "junior01", name: "Juniors", perms: 0, pn: 1 });
  roleEv({ rid: "scoped01", name: "Scoped", perms: P.MANAGE_NICKNAMES, pn: 1, nickSame: true }); mark("ownerMakesScoped");
  for (const [x, n] of [[H, "Hal"], [A, "Ada"], [B, "Bea"], [L, "Lou"], [E, "Eve"], [D, "Dee"], [F, "Fay"]]) ev(x, { k: "member", name: n });
  for (const [x, r] of [[H, "senior01"], [A, "mods0001"], [B, "mods0001"], [L, "junior01"], [D, "admin001"], [F, "admin001"]]) ev(O, { k: "member-roles", uid: x, roles: [r] });
  // own nickname: on by default, an older app's role save keeps it, pn: 1 turns it off
  nick(E, E, "Evie", "ownDefault");
  roleEv({ rid: "everyone", perms: EV_OFF }, "oldAppSave"); // no pn: an app from before Change nickname
  nick(E, E, "Evie2", "ownAfterOldSave");
  roleEv({ rid: "everyone", perms: EV_OFF, pn: 1 }, "everyoneOff");
  nick(E, E, "Evie3", "ownOff"); nick(E, E, null, "ownResetOff");
  nick(O, O, "Boss", "ownerOwn"); nick(D, D, "Dee!", "adminOwn"); // owner and Administrators have every permission
  roleEv({ rid: "junior01", name: "Juniors", perms: P.CHANGE_NICKNAME, pn: 1 }, "juniorsMayNick");
  nick(L, L, "Lulu", "ownViaRole"); nick(L, L, null, "ownReset");
  nick(A, A, "Ada!", "modOwnWithout"); // Manage nicknames alone isn't Change nickname
  // someone else's: below / same / higher / the owner
  nick(A, L, "Junior", "modLower"); nick(A, L, null, "modResetLower"); nick(A, E, "Newbie", "modNoRoles");
  nick(A, B, "Peer", "modSameNo"); nick(A, H, "Boss2", "modHigherNo"); nick(A, O, "x", "modOwnerNo");
  nick(L, E, "x", "noManage"); nick(E, L, "x", "noManage2");
  nick(D, A, "Moddy", "adminLower"); nick(D, F, "x", "adminSameNo"); nick(D, H, "x", "adminHigherNo"); // Administrator alone doesn't widen it
  ev(MAL, { k: "nick", uid: L, nick: "pwned" }, { ok: false, why: "bad" }); mark("forged");
  ev(null, { k: "nick", uid: L, nick: "pwned" }); mark("unsignedNick");
  ev(A, { k: "nick", uid: L, nick: "x" }, { ok: false, why: "stale" }); mark("staleNick");
  ev(MAL, { k: "nick", uid: L, nick: "outsider" }); mark("outsider"); // signed, but no roles at all
  // granting the scopes: only what you have, only roles below you
  roleEv({ rid: "junior01", name: "Juniors", perms: P.CHANGE_NICKNAME | P.MANAGE_NICKNAMES, pn: 1, nickSame: true }, "grantSameNo", A);
  roleEv({ rid: "junior01", name: "Juniors", perms: P.CHANGE_NICKNAME | P.MANAGE_NICKNAMES, pn: 1 }, "grantManageOk", A);
  ev(A, { k: "member-roles", uid: L, roles: ["junior01", "scoped01"] }); mark("giveScopedNo");
  roleEv({ rid: "mods0001", name: "Mods", perms: P.MANAGE_NICKNAMES | P.MANAGE_ROLES, pn: 1, nickSame: true }, "modsSameBySelf", A); // their own top role: not below them
  roleEv({ rid: "mods0001", name: "Mods", perms: P.MANAGE_NICKNAMES | P.MANAGE_ROLES, pn: 1, nickSame: true }, "ownerGivesSame");
  nick(A, B, "Peer", "modSameYes"); nick(A, H, "Boss2", "modHigherStillNo");
  ev(A, { k: "member-roles", uid: L, roles: ["junior01", "scoped01"] }); mark("giveScopedYes");
  roleEv({ rid: "junior01", name: "Juniors", perms: P.CHANGE_NICKNAME | P.MANAGE_NICKNAMES, pn: 1, nickSame: true, nickHigher: true }, "grantHigherNo", A);
  roleEv({ rid: "mods0001", name: "Mods", perms: P.MANAGE_NICKNAMES | P.MANAGE_ROLES, pn: 1, nickSame: true, nickHigher: true }, "ownerGivesHigher");
  nick(A, H, "Boss2", "modHigherYes"); nick(A, O, "x", "modOwnerStillNo"); nick(A, D, "x", "modAboveAdminYes");
  roleEv({ rid: "mods0001", name: "Mods renamed", perms: P.MANAGE_NICKNAMES | P.MANAGE_ROLES }, "oldAppSavesMods"); // no pn: scopes kept
  nick(A, H, "Boss3", "modHigherAfterOldSave");
  roleEv({ rid: "mods0001", name: "Mods", perms: P.MANAGE_ROLES, pn: 1, nickSame: true, nickHigher: true }, "modsLoseManage"); // the scopes need Manage nicknames
  nick(A, L, "x", "modNoManageNow");
  roleEv({ rid: "admin001", name: "Admins", perms: P.ADMIN, pn: 1, nickSame: true }, "adminsSame");
  nick(D, F, "Fifi", "adminSameYes");
  // a timeout or a ban takes your own nickname away too
  roleEv({ rid: "everyone", perms: EV_OFF | P.CHANGE_NICKNAME, pn: 1 }, "everyoneOn");
  nick(E, E, "Eve again", "ownOnAgain");
  ev(O, { k: "timeout", uid: E, until: T0 + 3600e3 * 5, reason: "" });
  nick(E, E, "x", "ownTimedOut");
  ev(O, { k: "ban", uid: B, reason: "" });
  nick(B, B, "x", "ownBanned");

  const full = mine.govReplay(log), v = (n) => full.verdicts[at[n]];
  const all = (...ns) => ns.every((n) => v(n) === null);
  check("own nickname: on for @everyone by default; owner and Administrators always", all("ownDefault", "ownerOwn", "adminOwn"), [v("ownDefault"), v("ownerOwn"), v("adminOwn")]);
  check("own nickname: an older app saving @everyone (no pn) keeps Change nickname on", v("oldAppSave") === null && v("ownAfterOldSave") === null, [v("oldAppSave"), v("ownAfterOldSave")]);
  check("own nickname: Change nickname off for @everyone -> setting and resetting your own is ignored", v("everyoneOff") === null && v("ownOff") === "missing Change nickname" && v("ownResetOff") === "missing Change nickname", [v("ownOff"), v("ownResetOff")]);
  check("own nickname: a role with Change nickname brings it back (set and reset); Manage nicknames alone doesn't", all("juniorsMayNick", "ownViaRole", "ownReset") && v("modOwnWithout") === "missing Change nickname", [v("ownViaRole"), v("ownReset"), v("modOwnWithout")]);
  check("Manage nicknames: members below (a lower role, no roles) can be changed and reset", all("modLower", "modResetLower", "modNoRoles", "adminLower"), [v("modLower"), v("modResetLower"), v("modNoRoles"), v("adminLower")]);
  check("Manage nicknames: same top role and higher roles refused without the scopes", v("modSameNo") === "member has the same top role" && v("modHigherNo") === "member is above them", [v("modSameNo"), v("modHigherNo")]);
  check("Administrator alone doesn't widen it (same / higher refused)", v("adminSameNo") === "member has the same top role" && v("adminHigherNo") === "member is above them", [v("adminSameNo"), v("adminHigherNo")]);
  check("nobody but the owner changes the owner's nickname, not even with 'higher'", v("modOwnerNo") === "only the owner changes the owner's nickname" && v("modOwnerStillNo") === "only the owner changes the owner's nickname", [v("modOwnerNo"), v("modOwnerStillNo")]);
  check("without Manage nicknames: someone else's nickname refused", v("noManage") === "missing Manage nicknames" && v("noManage2") === "missing Manage nicknames" && v("outsider") === "missing Manage nicknames", [v("noManage"), v("noManage2"), v("outsider")]);
  check("forged, unsigned and stale nickname events ignored", v("forged") === "signature bad" && v("unsignedNick") === "unsigned" && v("staleNick") === "signature stale", [v("forged"), v("unsignedNick"), v("staleNick")]);
  check("granting: a scope you don't have can't be put on a role, or given with a role; Manage nicknames itself can", v("grantSameNo") === "can't grant nickname scopes they don't have" && v("grantManageOk") === null && v("giveScopedNo") === "can't grant nickname scopes they don't have", [v("grantSameNo"), v("grantManageOk"), v("giveScopedNo")]);
  check("granting: your own top role isn't below you (can't give yourself the scope)", v("modsSameBySelf") === "role isn't below theirs", v("modsSameBySelf"));
  check("'Members with the same top role: Can change' (from the owner): same allowed, higher still not", all("ownerGivesSame", "modSameYes") && v("modHigherStillNo") === "member is above them", [v("modSameYes"), v("modHigherStillNo")]);
  check("with the same-role scope, it can be passed on (a role that has it, to someone below); 'higher' can't", v("giveScopedYes") === null && v("grantHigherNo") === "can't grant nickname scopes they don't have", [v("giveScopedYes"), v("grantHigherNo")]);
  check("'Members with a higher role: Can change': higher roles allowed (also Administrators above)", all("ownerGivesHigher", "modHigherYes", "modAboveAdminYes"), [v("modHigherYes"), v("modAboveAdminYes")]);
  check("an older app saving the role (no pn) keeps the scopes", v("oldAppSavesMods") === null && v("modHigherAfterOldSave") === null, [v("oldAppSavesMods"), v("modHigherAfterOldSave")]);
  check("taking Manage nicknames away: no nicknames, and the scopes are dropped", v("modsLoseManage") === null && v("modNoManageNow") === "missing Manage nicknames"
    && full.g.roles.get("mods0001").nickSame === false && full.g.roles.get("mods0001").nickHigher === false, [v("modNoManageNow"), full.g.roles.get("mods0001")]);
  check("an Administrator role with the same-role scope may change another Administrator", v("adminsSame") === null && v("adminSameYes") === null, [v("adminsSame"), v("adminSameYes")]);
  check("a timeout or a ban takes away your own nickname too", v("ownOnAgain") === null && v("ownTimedOut") === "missing Change nickname" && v("ownBanned") === "missing Change nickname", [v("ownOnAgain"), v("ownTimedOut"), v("ownBanned")]);
  check("old events stay as judged at their row (Eve's first nickname counted, @everyone lost the bit later)", v("ownDefault") === null && v("ownOff") !== null);
  check("roles from before Change nickname: @everyone has it, other roles don't", (mine.govReplay(log.slice(0, at.ownerMakesScoped + 1)).g.roles.get("everyone").perms & P.CHANGE_NICKNAME) !== 0
    && (mine.govReplay([log[0], { ...log[0], id: 999, m: { k: "role", rid: "legacy01", name: "Old", perms: P.SEND | P.CHANGE_NICKNAME, pv: 1 } }]).g.roles.get("legacy01").perms & P.CHANGE_NICKNAME) === 0);
  // a server nobody owns: your own only (old rules)
  const lg = [{ id: 1, at: new Date(T0).toISOString(), m: { k: "member", name: "Eve" }, ver: { ok: true, uid: E } }, { id: 2, at: new Date(T0 + 1e3).toISOString(), m: { k: "nick", uid: E, nick: "Evie" }, ver: { ok: true, uid: E } },
    { id: 3, at: new Date(T0 + 2e3).toISOString(), m: { k: "nick", uid: L, nick: "x" }, ver: { ok: true, uid: E } }];
  const lr = mine.govReplay(lg);
  check("a server nobody owns: your own nickname yes, someone else's no", lr.verdicts[1] === null && lr.verdicts[2] === "nobody owns the server yet", lr.verdicts);
  // the app's rules on every step's state
  let agree = 0; const differ = [];
  for (let i = 0; i < log.length; i++) {
    const e = log[i], k = e.m.k;
    if (k !== "nick" && k !== "role" && k !== "member-roles") continue;
    const before = mine.govReplay(log.slice(0, i)).g, actor = e.ver.ok ? e.ver.uid : null;
    if (!actor || before.bans.has(actor)) { agree++; continue; } // authorize's own checks, before these rules
    before.now = Date.parse(e.at);
    const appWhy = k === "nick" ? nk.checkNick(before, actor, e.m) : nk.checkRoles(before, actor, e.m);
    if (appWhy !== full.verdicts[i]) { differ.push([i, k, appWhy, full.verdicts[i]]); continue; }
    if (k === "role" && !appWhy) {
      const a = nk.normRole(e.m.rid, e.m, before.roles.get(e.m.rid)), b = mine.govReplay(log.slice(0, i + 1)).g.roles.get(e.m.rid);
      if (a.perms !== b.perms || a.nickSame !== b.nickSame || a.nickHigher !== b.nickHigher) { differ.push([i, "normRole", a, b]); continue; }
    }
    agree++;
  }
  check(`app.js agrees with the module on every nick / role / member-roles entry (${agree})`, !differ.length && agree >= 50, differ);
  // the UI's check (mayNick = nickWhy with now) is the replay's rule
  const g1 = full.g, now = T0 + 3600e3 * 6;
  check("app.js nickWhy (the menus) = the module's nickWhy on the final state, for every pair of members",
    [O, H, A, B, L, E, D, F].every((x) => [O, H, A, B, L, E, D, F].every((y) => nk.nickWhy(g1, x, y, now) === mine.nickWhy(g1, x, y, now))));
}

// ---------- 1g. checklists: the rules (src/shared/messages.js: the app's, and the module runs the same ones) ----------
section("1g. checklists: rules (one copy for app.js and the module)");
const appCl = SHARED; // cleanChecklist, clText, clNowText, clEvent, clState, CL_MAX
{
  const AU = "author000000000000000a", B = "bobbob00000000000000bb", C = "carol0000000000000000c", MOD = "moder000000000000000mm";
  const msg = { id: "10", v: true, s: AU }; // a signed checklist by AU
  const signed = (s, mm = false) => ({ v: true, sec: true, mm, lme: null, s });
  const raw = [ // [payload, row id, gate fields]
    [{ ref: "10", s: B, n: "Bob", i: "1", on: true }, 11, signed(B)],
    [{ ref: "10", s: B, n: "Bob", add: ["by bob"] }, 12, signed(B)], // not the author, list not open: ignored (unless open)
    [{ ref: "10", s: AU, n: "Au", add: ["d", "  e  ", ""] }, 13, signed(AU)], // keys 13.0, 13.1 ("" dropped)
    [{ ref: "10", s: B, n: "Bob", i: "13.1", on: true }, 14, signed(B)],
    [{ ref: "10", s: B, n: "Bob", rm: ["0"] }, 15, signed(B)], // not allowed to remove
    [{ ref: "10", s: MOD, n: "Mod", rm: ["2", "2", "nope"] }, 16, signed(MOD, true)], // Manage messages: removed
    [{ ref: "10", s: B, n: "Bob", i: "2", on: true }, 17, signed(B)], // a removed item: ignored
    [{ ref: "10", s: C, n: "Carol", i: "1", on: false }, 18, signed(C)], // anyone may untick
    [{ ref: "10", s: AU, n: "Au", add: ["forged"] }, 19, { v: false, sec: true, mm: false, lme: null, s: AU }], // unsigned, claims the author
    [{ ref: "10", s: B, n: "Bob", i: "13.0", on: true }, 20, signed(B)],
    [{ ref: "21", s: B, n: "Bob", i: "0", on: true }, 21, signed(B)], // about a later row: null
    [{ ref: "10", s: B, n: "Bob", i: "x", on: true }, 22, signed(B)], // bad key: null
    [{ ref: "10", s: B, n: "Bob", i: "0" }, 23, signed(B)], // no on: null
    [{ ref: "10", s: B, n: "Bob", add: [" ", 5] }, 24, signed(B)], // nothing to add: null
    [{ ref: "10", n: "Nobody", i: "0", on: true }, 25, signed("")], // no sender: null
  ];
  const evs = (X) => raw.map(([p, rid, f]) => X.clEvent(p, rid, "2026-11-16T10:00:" + String(rid).padStart(2, "0") + "Z", f)).filter(Boolean);
  const run = (X, cl) => X.clState(msg, X.cleanChecklist(cl), evs(X).reverse()); // order doesn't matter
  const closed = { t: "Trip", i: ["a", "b", "c"] }, open = { ...closed, open: true };
  const big = { t: "Big", i: Array.from({ length: 25 }, (_, i) => "i" + i), open: true };
  const bigEvs = (X) => [0, 1, 2].map((k) => X.clEvent({ ref: "10", s: B, n: "Bob", add: Array.from({ length: 10 }, (_, j) => `n${k}.${j}`) }, 30 + k, "", signed(B))).concat(
    [X.clEvent({ ref: "10", s: AU, n: "Au", rm: ["0"] }, 40, "", signed(AU)), X.clEvent({ ref: "10", s: B, n: "Bob", add: ["after rm"] }, 41, "", signed(B))]);
  check("checklists: the module runs the app's rules (cleanChecklist, clText, clNowText, clEvent, clState: src/shared/messages.js)",
    ["cleanChecklist", "clText", "clNowText", "clEvent", "clState"].every((n) => typeof SHARED[n] === "function" && mine[n] === SHARED[n]));
  const st = run(appCl, closed), keys = st.map((x) => x.key);
  check("checklists (app.js rules): the author adds, others don't on a closed list; Manage messages removes, others don't; ticks by anyone, latest wins, with who",
    keys.join() === "0,1,13.0,13.1" && st.every((x) => x.t !== "by bob" && x.t !== "forged") && st[1].done === false && st[1].by === null
      && st[3].done === true && st[3].by.n === "Bob" && st[3].add.n === "Au" && st[3].t === "e" && st[2].done && !st[0].done, st);
  const so = run(appCl, open);
  check("checklists (app.js rules): an open list takes anyone's items (also an unsigned one: only a server nobody owns lets those through the gate)",
    so.map((x) => x.t).join() === "a,b,by bob,d,e,forged" && so[2].key === "12.0" && so[2].add.n === "Bob" && so[5].key === "19.0", so);
  const sb = appCl.clState(msg, appCl.cleanChecklist(big), bigEvs(appCl));
  check(`checklists (app.js rules): at most ${appCl.CL_MAX} items; adds past that are dropped, room made by a removal is used by later adds`,
    sb.length === 30 && sb.at(-2).t === "n0.4" && sb.at(-1).t === "after rm" && !sb.some((x) => x.t === "i0"), sb.map((x) => x.t));
  { // a removal that is taken back (Undo)
    const e = (rid, s, p, mm = false) => appCl.clEvent({ ref: "10", s, n: s.slice(0, 3), ...p }, rid, "", signed(s, mm)), say = (cl, ...l) => appCl.clState(msg, appCl.cleanChecklist(cl), l.reverse()).map((x) => x.t + (x.done ? "+" : "")).join();
    const tick = e(11, B, { i: "1", on: true }), rm = e(12, AU, { rm: ["1"] }), back = (rid, who, mm) => e(rid, who, { rm: ["1"], un: true }, mm);
    check("checklists (app.js rules): a removed item comes back where it was, with its tick; only who may remove can do that, and not past the most a list holds",
      say(closed, tick, rm) === "a,c" && say(closed, tick, rm, back(13, AU)) === "a,b+,c" && say(closed, tick, rm, back(13, MOD, true)) === "a,b+,c" && say(closed, tick, rm, back(13, B)) === "a,c" && say(open, tick, rm, back(13, B)) === "a,c"
        && say(closed, back(11, AU), rm) === "a,c" && say(closed, rm, back(13, AU), e(14, AU, { rm: ["1"] })) === "a,c"
        && say({ ...big, i: Array.from({ length: 30 }, (_, i) => "i" + i) }, rm, e(13, B, { add: ["new"] }), back(14, AU)).split(",").length === 30);
    const by = (rid, who, mm) => e(rid, who, { rm: ["1"] }, mm);
    check("checklists (app.js rules): what someone with Manage messages took off, its author can't bring back; others with Manage messages can, and what the author took off themselves too",
      say(closed, tick, by(12, MOD, true), back(13, AU)) === "a,c" && say(closed, tick, by(12, MOD, true), back(13, MOD, true)) === "a,b+,c" && say(closed, tick, by(12, MOD, true), back(13, C, true)) === "a,b+,c"
        && say(closed, tick, by(12, MOD, true), back(13, MOD)) === "a,c" && say(closed, tick, by(12, AU), by(13, MOD, true), back(14, AU)) === "a,b+,c" && say(closed, tick, by(12, AU), back(13, AU), by(14, MOD, true), back(15, AU)) === "a,c");
  }
  { // which events count when there are very many
    let x = 7;
    const rnd = (n) => (x = (x * 48271) % 2147483647) % n, mix = (l) => l.map((e) => [rnd(1e9), e]).sort((a, b) => a[0] - b[0]).map((y) => y[1]);
    const kept = (l) => { const out = []; for (const e of l) appCl.clKeep(out, e); return out; }, ids = (l) => l.map((e) => e.rid).sort((a, b) => a - b).join();
    const say = (l) => JSON.stringify(appCl.clState(msg, appCl.cleanChecklist(open), l)), ev = (rid, s, p) => appCl.clEvent({ ref: "10", s, n: s.slice(0, 3), ...p }, rid, "", signed(s, s === MOD));
    const flood = (p) => Array.from({ length: 3100 }, (_, i) => ev(11 + i, B, p(i))), after = [ev(4000, C, { i: "1", on: true }), ev(4001, AU, { rm: ["2"] })];
    check("checklists (app.js rules): someone's thousands of ticks, items and removals never keep out what the others do, in whatever order they come in",
      [(i) => ({ i: "0", on: i % 2 === 0 }), (i) => ({ i: "0", as: { u: B, d: null } }), (i) => ({ i: `${i + 1}.0`, on: true }), (i) => ({ rm: [`${i + 1}.0`] }), (i) => (i % 2 ? { rm: ["0"] } : { add: ["x"] })].every((p) => {
        const l = [...flood(p), ...after], got = [kept(l), kept([...l].reverse()), kept(mix(l))], st = JSON.parse(say(got[0]));
        return new Set(got.map(ids)).size === 1 && got[0].length <= 3002 && st[1].done && st[1].by.s === C && !st.some((y) => y.key === "2") && got.every((k) => say(k) === JSON.stringify(st));
      }));
    const some = () => Array.from({ length: 60 }, (_, i) => {
      const key = [String(rnd(3)), `${11 + rnd(40)}.${rnd(2)}`][rnd(2)], as = { u: [AU, null][rnd(2)], d: null };
      return ev(11 + i, [AU, B, C, MOD][rnd(4)], [{ i: key, on: rnd(2) > 0 }, { i: key, as }, { add: ["x" + i, "y"] }, { rm: [key] }, { rm: [key], un: true }][rnd(5)]);
    });
    const off = Array.from({ length: 300 }, some).filter((l) => say(kept(mix(l))) !== say(l) || ids(kept(mix(l))) !== ids(kept(l)));
    check("checklists (app.js rules): what doesn't count any more never made a difference (300 lists of 60 changes)", !off.length, off.length);
    const row = (e, i) => ({ id: String(i ? e.rid : 10), kind: i ? "check" : "msg", at: new Date(1764547200000 + i).toISOString(), p: i ? { s: e.s, n: "x", ref: "10", ...(e.key ? { i: e.key, on: e.on } : { rm: e.rm }) } : { s: AU, n: "Au", t: "Trip", cl: closed }, gate: { ok: true, sec: true, mm: false } });
    const g = { secured: true, owner: AU, roster: new Map(), channels: new Map(), roles: new Map(), members: new Map(), bans: new Map(), moved: new Map(), timeouts: new Map(), bots: new Map() };
    const built = mine.buildChannel({ id: "x", me: AU, authHist: [], g }, { id: "c", name: "c" }, [{ s: AU }, ...flood((i) => ({ i: "0", on: i % 2 === 0 })), ...after].map(row));
    check("checklists: and the module reads such a list the same way", built.msgs[0].clItems.map((y) => y.t + (y.done ? "+" : "")).join() === "a,b+", built.msgs[0].clItems);
  }
  { // tasks: an item given to someone, with a day
    const U = "u".repeat(22), as = (x, rid, f = signed(B)) => appCl.clEvent({ ref: "10", s: B, n: "Bob", i: "1", as: x }, rid, "", f);
    const task = (...e) => { const x = appCl.clState(msg, appCl.cleanChecklist(closed), e.filter(Boolean).reverse())[1].task; return x && [x.u, x.d, x.rid].join(); };
    check("tasks (app.js rules): the latest signed one wins, both null clears it, a removed item has none; bad people, days and unsigned rows never count",
      task(as({ u: U, d: "2026-12-24" }, 11), as({ u: null, d: "2026-12-25" }, 12)) === ",2026-12-25,12" && task(as({ u: U, d: null }, 11), as({ u: null, d: null }, 12)) === null
        && [{ u: "x", d: null }, { u: U, d: "2026-13-40" }, { u: U, d: "24-12-2026" }, { u: 5 }, [], "x"].every((x) => as(x, 11) === null) && as({ u: U, d: null }, 11, { v: false, sec: false }) === null);
  }
  check("checklists: the plain-text fallback (older apps), cut to 2,000 characters; the as-it-is-now text",
    appCl.clText({ t: "Trip", i: ["a", "b"] }) === "☑️ Trip\n☐ a\n☐ b" && appCl.clText({ t: "T", i: Array.from({ length: 30 }, () => "y".repeat(100)) }).length === 2000
      && appCl.clNowText(appCl.cleanChecklist(closed), st) === "☑️ Trip\n☐ a\n☐ b\n✅ d\n✅ e");
}

// ---------- 1g0. events (the rules: src/shared/messages.js) ----------
section("1g0. events: what counts as one");
{
  const { cleanEvent, evtOver } = SHARED, at = Date.now() + 864e5;
  const e = cleanEvent({ t: " Game  night ", at, end: at + 36e5, w: "here", d: "a\r\nb", x: 1 });
  check("an event keeps its title, times, place and description, and nothing else", JSON.stringify(e) === JSON.stringify({ t: "Game night", at, end: at + 36e5, w: "here", d: "a\nb" }) && evtOver(e) === at + 36e5);
  check("no title, a bad or far-off time: not an event; a bad end is left out, and it's over after an hour",
    [{ t: "", at }, { t: "x", at: "5" }, { t: "x", at: 9e15 }, { t: "x", at: 5 }, null, "x"].every((x) => cleanEvent(x) === null)
    && [at, at - 1, at + 1e11, "x"].every((end) => cleanEvent({ t: "x", at, end }).end === null) && evtOver(cleanEvent({ t: "x", at })) === at + 36e5);
  // a time that no date can show is none, everywhere: toISOString would throw on it, a screen would say "Invalid Date"
  const { cleanPoll, cleanTask, expField } = SHARED, odd = [1e300, 864e13 + 1, Infinity, NaN, -1, 0, "5", null, { toString: null }];
  check("a poll's end, a message's end: a time that no date can show is none", odd.every((v) => expField(v) === 0 && cleanPoll({ q: "?", a: ["a", "b"], end: v }).end === null) && expField(at + 0.4) === at && cleanPoll({ q: "?", a: ["a", "b"], end: at }).end === at);
  check("a task's day is a real one", ["2026-02-31", "2026-13-01", "2026-00-10", "2027-02-29", "26-01-01", 5].every((d) => cleanTask({ d }) === null) && ["2026-02-28", "2028-02-29", "2026-12-31"].every((d) => cleanTask({ d }).d === d));
}

// ---------- 1g1. bans and roles with an end (module replay; the rules: src/shared/governance.js) ----------
section("1g1. bans and roles with an end (module replay)");
{
  const u = (c) => (c + "End").padEnd(21, "0") + c, O = u("O"), M = u("M"), B = u("B"), T = Date.parse("2026-12-22T00:00:00Z"), H = 36e5;
  const ev = (id, h, m, uid) => ({ id, at: new Date(T + h * H).toISOString(), m, ver: { ok: true, uid } });
  const { P, permsIn, authPick } = SHARED, RM = "roleMod0000000", RL = "roleLow0000000";
  const base = [ev(1, 0, { k: "genesis", name: "x" }, O), ev(2, 0, { k: "member", name: "M" }, M), ev(3, 0, { k: "member", name: "B" }, B),
    ev(4, 0, { k: "role", rid: RM, name: "Mod", perms: P.MANAGE_ROLES | P.BAN | P.SEND }, O), ev(5, 0, { k: "role", rid: RL, name: "Low", perms: P.SEND }, O)];
  const run = (...l) => mine.govReplay([...base, ...l]);
  let r = run(ev(6, 1, { k: "ban", uid: B, until: T + 3 * H }, O), ev(7, 2, { k: "member", name: "B" }, B), ev(8, 4, { k: "member", name: "B" }, B));
  check("a ban with an end: refused before it, back in after it", r.verdicts[6] === "banned" && r.verdicts[7] === null && !r.srv.g.bans.size && !r.srv.g.roster.get(B).left, r.verdicts);
  check("a ban's end must be a time after the ban", [T, "soon", null, NaN].every((until) => run(ev(6, 1, { k: "ban", uid: B, until }, O)).verdicts[5] === "bad ban end"));
  r = run(ev(6, 1, { k: "member-roles", uid: M, roles: [RM], ends: { [RM]: T + 3 * H } }, O), ev(7, 2, { k: "member-roles", uid: B, roles: [RL] }, M), ev(8, 3, { k: "member-roles", uid: B, roles: [] }, M));
  check("a role with an end: its rights count until then, not from then on", r.verdicts[6] === null && r.verdicts[7] === "missing Manage roles" && !(r.srv.g.memberRoles.get(M) || []).length && !r.srv.g.roleEnds.size, r.verdicts);
  r = run(ev(6, 1, { k: "member-roles", uid: M, roles: [RM], ends: { [RM]: T + 9 * H } }, O), ev(7, 2, { k: "member-roles", uid: M, roles: [RM], ends: { [RM]: 0 } }, M));
  check("nobody extends their own top role", r.verdicts[6] === "role isn't below theirs", r.verdicts);
  r = run(ev(6, 1, { k: "member-roles", uid: M, roles: [RL], ends: { [RL]: T + 9 * H } }, O), ev(7, 2, { k: "member-roles", uid: M, roles: [RL, RM] }, O));
  const kept = r.srv.g.roleEnds.get(M)?.get(RL) === T + 9 * H;
  r = run(ev(6, 1, { k: "member-roles", uid: M, roles: [RL], ends: { [RL]: T + 9 * H } }, O), ev(7, 2, { k: "member-roles", uid: M, roles: [] }, O), ev(8, 3, { k: "member-roles", uid: M, roles: [RL] }, O));
  check("an end stays when another role changes (an older app sends none), and goes with its role", kept && !r.srv.g.roleEnds.size);
  check("bad ends are refused, the owner's too", [{ [RL]: T }, { [RM]: T + 9 * H }, [], "x", { [RL]: "x" }].every((ends) => run(ev(6, 1, { k: "member-roles", uid: M, roles: [RL], ends }, O)).verdicts[5] === "bad role end"));
  // a name that isn't text: the event counts like in the app, only a new disappearing-messages timer doesn't (no app ever applied one)
  const odd = (m) => { try { return mine.govReplay([...base, ev(6, 1, { ...m, n: { toString: null } }, O)], { channels: ["chan0001"] }).g; } catch { return null; } };
  check("an event with a name that isn't text", odd({ k: "ban", uid: B })?.bans.has(B) && odd({ k: "channel-settings", id: "chan0001", slow: 5, ttl: 0 })?.chans.get("chan0001").slow === 5 && !odd({ k: "channel-settings", id: "chan0001", slow: 5, ttl: 300 })?.chans.get("chan0001")?.slow);
  // messages: judged by their own time, also when the state has already let the end go
  const g = { secured: true, owner: O, roles: new Map([["everyone", { perms: P.SEND }]]), roleOrder: [], memberRoles: new Map(), roleEnds: new Map(), bans: new Map([[B, { until: 100 }]]), moved: new Map(), timeouts: new Map() };
  const h = [{ ...g, id: 5 }], may = (rid, at) => !!permsIn(authPick(g, h, rid, at), B, null, at);
  const before = [may(6, 50), may(6, 99), may(6, 100), may(6, 200), may(6, 60)].join();
  SHARED.endExpired(g, 150);
  check("rows: banned until the end and not after, the same before and after the state dropped the ban", before === "false,false,true,true,false" && [may(6, 50), may(6, 99), may(6, 100), may(6, 200), may(6, 60)].join() === before, before);
}

// ---------- 1g1b. invites that give a role (module replay; the rules: src/shared/gov-rules.js) ----------
section("1g1b. invites that give a role (module replay)");
{
  const u = (c) => (c + "Inv").padEnd(21, "0") + c, O = u("O"), M = u("M"), B = u("B"), C = u("C"), T = Date.parse("2026-12-22T00:00:00Z"), H = 36e5;
  const { P } = SHARED, RM = "roleMod0000000", RL = "roleLow0000000", RH = "roleHigh000000", I = "a".repeat(64), K = "A".repeat(43);
  const ev = (id, h, m, uid) => ({ id, at: new Date(T + h * H).toISOString(), m, srv: "pidInv", ep: ["protect", "keys"].includes(m.k) ? "x" : 1, ver: { ok: true, uid } });
  const base = [ev(1, 0, { k: "genesis", name: "x" }, O), ev(2, 0, { k: "member", name: "M" }, M),
    ev(3, 0, { k: "role", rid: RH, name: "High", perms: P.SEND }, O), ev(4, 0, { k: "role", rid: RM, name: "Mod", perms: P.MANAGE_ROLES | P.CREATE_INVITE | P.SEND }, O), ev(5, 0, { k: "role", rid: RL, name: "Low", perms: P.SEND }, O),
    ev(6, 0, { k: "roles-order", order: [RL, RM, RH] }, O), ev(7, 0, { k: "member-roles", uid: M, roles: [RM] }, O)];
  const prot = ev(8, 0, { k: "protect", pid: "pidInv", e: 1, w: [{ u: O }, { u: M }], epk: "x" }, O);
  const run = (...l) => mine.govReplay([...base, prot, ...l], { pid: "pidInv" });
  const inv = (id, h, by, x = {}) => ev(id, h, { k: "invite", id: I, i: K, g: K, exp: null, max: null, ...x }, by);
  const admit = (id, h, who, by = O, x = {}) => ev(id, h, { k: "keys", e: 1, epk: "x", w: [{ u: who }], admit: { u: who, inv: I }, ...x }, by);
  const has = (r, who) => (r.srv.g.memberRoles.get(who) || []).join();
  let r = run(inv(9, 1, M, { role: RL, label: "  School " }), admit(10, 2, B));
  check("an invite with a role: whoever is let in with it gets the role; the label is kept", r.verdicts.every((x) => x === null) && has(r, B) === RL && r.srv.g.invites.get(I).label === "School", r.verdicts);
  check("not a moderator role, everyone, an unknown one or one that isn't below theirs", [[O, RM], [O, "everyone"], [O, "nope"], [M, RH], [O, 5]].every(([by, role]) => run(inv(9, 1, by, { role })).verdicts[8] === "can't give that role with an invite"));
  check("a bad label is refused, an invite without a role gives none", run(inv(9, 1, O, { label: 5 })).verdicts[8] === "bad invite label" && has(run(inv(9, 1, O), admit(10, 2, B)), B) === "");
  check("someone already in the server gets nothing, nor does anyone past the use limit", has(run(inv(9, 1, O, { role: RL }), admit(10, 2, M)), M) === RM
    && (r = run(inv(9, 1, O, { role: RL, max: 1 }), admit(10, 2, B), admit(11, 3, C)), has(r, B) === RL && has(r, C) === ""));
  check("a revoked or long expired invite, or a role that got moderator rights since, gives nothing",
    has(run(inv(9, 1, O, { role: RL }), ev(10, 1, { k: "invite-revoke", id: I }, O), admit(11, 2, B)), B) === ""
    && has(run(inv(9, 1, O, { role: RL, exp: T + 2 * H }), admit(10, 24 * 10, B)), B) === ""
    && has(run(inv(9, 1, O, { role: RL, exp: T + 2 * H }), admit(10, 24, B)), B) === RL
    && has(run(inv(9, 1, O, { role: RL }), ev(10, 1, { k: "role", rid: RL, name: "Low", perms: P.SEND | P.BAN }, O), admit(11, 2, B)), B) === "");
  // a ban in a protected server ends every invite there is, when its event says so (an older Hive ends them one by one)
  const out = (m, by = O) => run(inv(9, 1, O, { role: RL }), ev(10, 1, { k: "member", name: "C" }, C), ev(11, 2, { k: "ban", uid: C, ...m }, by), admit(12, 3, B)), cut = (x) => { const i = x.srv.g.invites.get(I); return [i.revoked, i.cut ?? null].join(); };
  r = out({ inv: true });
  check("a ban with inv: every invite is over from that event on, and gives nothing", r.verdicts[10] === null && cut(r) === "true,11" && has(r, B) === "", [r.verdicts, cut(r)]);
  check("a ban without it, or with something else there, leaves them alone; so does one that doesn't count", [{}, { inv: "true" }, { inv: 1 }, { inv: [true] }].every((m) => cut(out(m)) === "false," && has(out(m), B) === RL) && cut(out({ inv: true }, M)) === "false,", [out({ inv: true }, M).verdicts, cut(out({ inv: true }, M))]);
  // a list with the right text in it passes a regular expression as well, and breaks whoever uses it next
  check("an invite or a key with a list where text belongs doesn't count", [{ i: [K] }, { g: [K] }, { id: [I] }].every((x) => run(inv(9, 1, O, x)).verdicts[8] !== null)
    && [{ kid: ["b".repeat(64)] }, { kid: "b".repeat(64) }].map((x) => run(ev(9, 1, { k: "keys", rot: true, e: 2, epk: "x", w: [{ u: O }, { u: M }], ...x }, O)).verdicts[8] === null).join() === "false,true", [{ i: [K] }, { g: [K] }, { id: [I] }].map((x) => run(inv(9, 1, O, x)).verdicts[8]));
}

// ---------- 1g1c. who did something: somebody who calls themselves "You" ----------
section("1g1c. who did something: somebody who calls themselves \"You\"");
{
  const { propOut } = await import("./lib/manage.mjs"), { botConfigOut } = await import("./lib/bots.mjs");
  const u = (c) => (c + "You").padEnd(21, "0") + c, O = u("O"), C = u("C"), T = Date.now() - 36e5, ev = (id, m, uid) => ({ id, at: new Date(T + id * 1000).toISOString(), m, ver: { ok: true, uid } });
  const { srv, verdicts } = mine.govReplay([ev(1, { k: "genesis", name: "x" }, O), ev(2, { k: "member", name: "you" }, O), ev(3, { k: "member", name: "Claude", bot: true }, C),
    ev(4, { k: "bot-config", uid: C, on: true, abilities: { channels: true, roles: true, moderate: true, invites: false }, commands: {}, channels: null, rate: 6 }, O), ev(5, { k: "bot-proposal", acts: [{ k: "nick", uid: O, nick: "Boss" }] }, C), ev(6, { k: "bot-proposal-done", ref: 5, ok: false }, O)]);
  srv.me = C;
  const p = srv.g.props.get(5) || [...srv.g.props.values()][0], out = p && propOut({ cfg: {} }, srv, p), tag = "you #" + O.slice(0, 6);
  check("who decided a proposal, whom it is about and who set the bot up: with the id after the name, never just \"you\"", verdicts.every((x) => x === null) && out?.decided_by === tag && out.proposed_by === "Claude" && out.mine === true && out.steps.join().includes(tag) && botConfigOut(srv).set_by === tag, [verdicts, out, botConfigOut(srv).set_by]);
}

// ---------- 1g2. claiming a legacy server: the creator at once, anyone else after the 14-day wait (module replay) ----------
section("1g2. claim wait: the creator at once, others after 14 days, older claims kept (module replay)");
{
  const u = (c) => (c + "Uid").padEnd(21, "0") + c, C = u("C"), M = u("M"), D = 86400e3, T = Date.parse("2026-12-20T00:00:00Z");
  const ev = (id, at, m, uid) => ({ id, at, m, ver: uid ? { ok: true, uid } : { ok: false } });
  const claim = (start, at, by) => mine.govReplay([ev(1, start, { k: "server", name: "x", by: C }, C), ev(2, at, { k: "claim", by }, by)]).verdicts[1];
  const iso = (ms) => new Date(ms).toISOString();
  check("a member's claim a day after the server was made is refused", claim(iso(T), iso(T + D), M) === "too early to claim");
  check("a member's claim after 14 days counts", claim(iso(T), iso(T + 15 * D), M) === null);
  check("the creator claims at once", claim(iso(T), iso(T + 60e3), C) === null);
  check("an early claim from before the rule went live (CLAIM_CHECKED) still counts", claim("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", M) === null);
}

// ---------- 1h. bot approvals: proposals, decisions, the bypass, module vs app.js ----------
// A scripted settings log through the module's replay (govReplay) gets the verdicts the plan says, and at every bot /
// proposal entry the app's own rules (src/shared/bots.js and gov-check.js, which the module runs too) judge the same state
// the same way.
section("1h. bot approvals: proposals, approve / reject / expire / withdraw, bypass at the right rows, module vs app.js");
{
  const ap = SHARED; // P, META_NEED, permsIn, checkMod, checkRoles, botGovWhy, botDirectNo, propWhy, propDoneWhy, propActWhy, propNeed, propState, PROP_TTL, PROP_MAX
  const { P } = ap, T0 = Date.parse("2026-11-16T10:00:00Z"), DAY = 86400e3;
  const u = (c) => (c + "Uid").padEnd(21, "0") + c;
  const O = u("O"), H = u("H"), B = u("B"), L = u("L"), M = u("M"), C = u("C");
  const log = [], at = {};
  let t = T0;
  const ev = (who, m, o = {}) => { t = o.at ?? t + 1000; log.push({ id: 100 + log.length, at: new Date(t).toISOString(), m, ver: who ? { ok: true, uid: who } : { ok: false, why: "unsigned" } }); if (o.name) at[o.name] = log.length - 1; return 100 + log.length - 1; };
  const BCF = (o = {}, abl = {}) => ({ k: "bot-config", uid: B, on: true, abilities: { channels: false, roles: false, moderate: false, invites: false, ...abl }, commands: {}, channels: null, rate: 6, ...o });
  const chA = (id, name = "jira-updates") => ({ k: "channel", id, name });
  ev(O, { k: "genesis", name: "Approvals" });
  ev(O, { k: "role", rid: "mods00001", name: "Mods", perms: P.MANAGE_CHANNELS | P.KICK | P.TIMEOUT | P.VIEW_AUDIT_LOG, pv: 1, pn: 1 });
  ev(O, { k: "role", rid: "botmgr001", name: "Bot managers", perms: P.MANAGE_CHANNELS | P.TIMEOUT, pv: 1, pn: 1 });
  ev(O, { k: "role", rid: "low000001", name: "Low", perms: 0, pv: 1, pn: 1 });
  for (const [x, n, bot] of [[H, "Hal"], [B, "Claude", true], [L, "Lou"], [M, "Mia"], [C, "Cleo", true]]) ev(x, { k: "member", name: n, ...(bot ? { bot: true } : {}) });
  ev(O, { k: "member-roles", uid: H, roles: ["mods00001"] }); ev(O, { k: "member-roles", uid: L, roles: ["low000001"] });
  ev(B, chA("direct0001"), { name: "directNotSetUp" });
  ev(B, { k: "bot-proposal", acts: [chA("prop000001")] }, { name: "propNotSetUp" });
  ev(O, BCF({}, { channels: true, moderate: true }), { name: "cfgOn" });
  const P1 = ev(B, { k: "bot-proposal", acts: [chA("prop000001"), { k: "topic", id: "prop000001", topic: "news" }], why: "for the Jira bot" }, { name: "p1" });
  ev(B, { k: "bot-proposal", acts: [{ k: "role", rid: "newrole01", name: "X", perms: 0 }] }, { name: "propRolesOff" });
  ev(B, { k: "bot-proposal", acts: [{ ...chA("prop000002"), plain: true }] }, { name: "propPlain" });
  ev(B, { k: "bot-proposal", acts: [{ k: "invite", exp: 3600, max: 0, i: "x" }] }, { name: "propInvSecret" });
  ev(B, { k: "bot-proposal", acts: [] }, { name: "propEmpty" });
  ev(H, { k: "bot-proposal", acts: [chA("prop000003")] }, { name: "propHuman" });
  ev(M, { k: "bot-proposal-done", ref: P1, ok: true }, { name: "doneNoPerm" });
  ev(C, { k: "bot-proposal-done", ref: P1, ok: true }, { name: "doneOtherBot" });
  ev(B, { k: "bot-proposal-done", ref: P1, ok: true }, { name: "doneBotOk" });
  ev(B, { k: "bot-proposal-done", ref: P1, ok: false }, { name: "doneBotRejectOwn" }); // a bot can't reject, only withdraw
  ev(L, { k: "bot-proposal-done", ref: P1, ok: false, w: 1 }, { name: "withdrawNotMine" });
  const r1 = ev(H, chA("prop000001"), { name: "approverPosts" });
  ev(H, { k: "topic", id: "prop000001", topic: "news" });
  ev(H, { k: "bot-proposal-done", ref: P1, ok: true, rows: [r1, r1 + 1] }, { name: "approved" });
  ev(O, { k: "bot-proposal-done", ref: P1, ok: false }, { name: "twice" });
  ev(H, { k: "bot-proposal-done", ref: 99999, ok: true }, { name: "noSuch" });
  ev(H, { k: "bot-proposal-done", ref: P1 + 0.5, ok: true }, { name: "badRef" });
  const P2 = ev(B, { k: "bot-proposal", acts: [{ k: "kick", uid: L, reason: "spam" }] }, { name: "p2" });
  ev(B, { k: "bot-proposal-done", ref: P2, ok: false, w: 1 }, { name: "withdrawn" });
  ev(H, { k: "bot-proposal-done", ref: P2, ok: true }, { name: "afterWithdraw" });
  const P3 = ev(B, { k: "bot-proposal", acts: [{ k: "timeout", uid: L, dur: 600000 }] }, { name: "p3" });
  const P4 = ev(B, { k: "bot-proposal", acts: [{ k: "kick", uid: L }] }, { name: "p4" });
  ev(M, { k: "bot-proposal-done", ref: P4, ok: false, note: "no" }, { name: "rejectNoPerm" });
  ev(H, { k: "bot-proposal-done", ref: P4, ok: false, note: "not now" }, { name: "rejected" });
  ev(H, { k: "bot-proposal-done", ref: P3, ok: true }, { name: "expired", at: t + 7 * DAY + 1000 });
  // the bypass: off -> ignored; on, without the role -> missing permission; with the role -> counts; off again -> ignored
  ev(B, chA("direct0002"), { name: "directOff" });
  ev(O, BCF({ direct: true }, { channels: true, moderate: true }), { name: "bypassOn" });
  ev(B, chA("direct0003"), { name: "directNoRole" });
  ev(O, { k: "member-roles", uid: B, roles: ["botmgr001"] });
  ev(B, chA("direct0004"), { name: "directOk" });
  ev(B, { k: "rename-channel", id: "direct0004", name: "renamed" }, { name: "directRename" });
  ev(B, { k: "timeout", uid: L, until: t + 60e3 }, { name: "directTimeout" });
  ev(B, { k: "kick", uid: L }, { name: "directKickNoPerm" }); // the role has no Kick
  ev(B, { k: "role", rid: "newrole02", name: "Y", perms: 0, pv: 1, pn: 1 }, { name: "directRoleOff" });
  ev(B, { k: "channel-settings", id: "direct0004", ai: "members" }, { name: "directAi" });
  ev(B, { k: "channel-perms", id: "direct0004", t: "m", tid: B, a: P.SEND, d: 0 }, { name: "directSelfPerms" });
  ev(B, { k: "emoji", id: "x", name: "x" }, { name: "directEmoji" });
  ev(B, { k: "nick", uid: B, nick: "Clawd" }, { name: "ownNick" });
  ev(B, { k: "profile", name: "Claude", bot: true }, { name: "ownProfile" });
  ev(O, BCF({ direct: true, on: false }, { channels: true }), { name: "paused" });
  ev(B, chA("direct0005"), { name: "directPaused" });
  ev(B, { k: "bot-proposal", acts: [chA("prop000004")] }, { name: "propPaused" });
  ev(O, BCF({}, { channels: true }), { name: "bypassOff" });
  ev(B, chA("direct0006"), { name: "directOffAgain" });
  for (let i = 0; i < 26; i++) ev(B, { k: "bot-proposal", acts: [chA("many" + String(i).padStart(6, "0"))] }, { name: "many" + i });

  const full = mine.govReplay(log, { channels: ["direct0004", "prop000001"] }), v = (n) => full.verdicts[at[n]], st = (id) => SHARED.propState(full.g.props.get(id), t);
  const want = {
    directNotSetUp: /needs a person's approval \(its bot settings aren't saved/, propNotSetUp: /settings aren't saved/, cfgOn: null, p1: null, propRolesOff: /may not manage roles/,
    propPlain: /unexpected field in channel/, propInvSecret: /unexpected field in invite/, propEmpty: /bad proposal/, propHuman: /only bots make proposals/,
    doneNoPerm: /missing the permission/, doneOtherBot: /bots can't approve/, doneBotOk: /bots can't approve/, doneBotRejectOwn: /bots can't approve/, withdrawNotMine: /only the bot that proposed it/,
    approverPosts: null, approved: null, twice: /already decided/, noSuch: /no such proposal/, badRef: /bad decision/,
    p2: null, withdrawn: null, afterWithdraw: /already decided/, p3: null, p4: null, rejectNoPerm: /missing the permission/, rejected: null, expired: /^expired$/,
    directOff: /Apply without approval is off/, bypassOn: null, directNoRole: /^missing permission$/, directOk: null, directRename: null, directTimeout: null, directKickNoPerm: /^missing permission$/,
    directRoleOff: /may not manage roles/, directAi: /AI mode/, directSelfPerms: /its own roles or permissions/, directEmoji: /bots can't change that/, ownNick: null, ownProfile: null,
    paused: null, directPaused: /paused/, propPaused: /paused/, bypassOff: null, directOffAgain: /Apply without approval is off/,
  };
  const bad = Object.entries(want).filter(([n, re]) => (re === null ? v(n) !== null : !re.test(v(n) || ""))).map(([n]) => [n, v(n)]);
  check("replay: every proposal, decision and bot event gets the verdict it should (" + Object.keys(want).length + " cases)", !bad.length, bad);
  check("states: approved (by Hal, with its rows), withdrawn, rejected (with the note), expired after 7 days; nothing a bot did without approval counted",
    st(P1) === "approved" && full.g.props.get(P1).done.by === H && full.g.props.get(P1).done.rows.join() === [r1, r1 + 1].join() && st(P2) === "withdrawn" && st(P4) === "rejected"
      && full.g.props.get(P4).done.note === "not now" && st(P3) === "expired" && SHARED.propState(full.g.props.get(P3), Date.parse(log[at.p3].at) + 1000) === "pending", [st(P1), st(P2), st(P3), st(P4)]);
  check("bypass judged at each row: Lou's timeout from the bot counted (bypass on, its role has Timeout); its later off doesn't undo it",
    full.g.timeouts.has(L) && v("directTimeout") === null && v("directOffAgain") !== null);
  check("a bot has at most 25 open proposals (the 26th is refused)", v("many24") === null && /too many open proposals/.test(v("many25") || ""), [v("many24"), v("many25")]);
  check("botDirectNo: kicks and bans in a protected server always wait for a person; not in an unprotected one",
    /protected server/.test(ap.botDirectNo({ prot: { pid: "x" } }, B, { k: "kick", uid: L })) && /protected server/.test(ap.botDirectNo({ prot: { pid: "x" } }, B, { k: "ban", uid: L })) && ap.botDirectNo({ prot: null }, B, { k: "kick", uid: L }) === null
      && ap.botDirectNo({ prot: { pid: "x" } }, B, { k: "timeout", uid: L, until: 1 }) === null && /own roles/.test(ap.botDirectNo({}, B, { k: "member-roles", uid: B, roles: [] })));
  check("propNeed: the approver needs every step's permission", ap.propNeed([{ k: "channel" }, { k: "kick" }]) === (P.MANAGE_CHANNELS | P.KICK) && ap.propNeed([{ k: "invite" }]) === P.CREATE_INVITE
    && ap.propNeed([{ k: "ban" }, { k: "unban" }, { k: "timeout" }, { k: "member-roles" }]) === (P.BAN | P.TIMEOUT | P.MANAGE_ROLES));
  check("propActWhy: invites carry no secret, timeouts a duration (not a time), only the known fields",
    ap.propActWhy({ k: "invite", exp: 0, max: 0 }) === null && ap.propActWhy({ k: "invite", exp: 30, max: 0 }) === "bad invite" && ap.propActWhy({ k: "timeout", uid: L, until: 5 }) === "unexpected field in timeout"
      && ap.propActWhy({ k: "timeout", uid: L, dur: 9 * DAY }) === "bad timeout" && ap.propActWhy({ k: "owner", uid: L }) === "not a management action" && ap.propActWhy({ k: "channel", id: "bad id!", name: "x" }) === "bad channel");
  // app.js's rules on each state, for every entry by a bot or about a proposal
  let agree = 0; const differ = [];
  for (let i = 0; i < log.length; i++) {
    const e = log[i], k = e.m.k, actor = e.ver.ok ? e.ver.uid : null;
    if (!actor || !(k.startsWith("bot-proposal") || [B, C].includes(actor))) continue;
    const pre = mine.govReplay(log.slice(0, i), { channels: ["direct0004", "prop000001"] }), g = pre.g, atMs = Date.parse(e.at);
    g.now = atMs;
    let appWhy = ap.botGovWhy(g, actor, e.m);
    if (!appWhy) {
      if (k === "bot-proposal") appWhy = ap.propWhy(g, actor, e.m, atMs);
      else if (k === "bot-proposal-done") appWhy = ap.propDoneWhy(g, actor, e.m, atMs);
      else if (["kick", "ban", "unban", "timeout"].includes(k)) appWhy = ap.checkMod(g, actor, e.m, atMs);
      else if (["role", "role-delete", "role-order", "member-roles"].includes(k)) appWhy = ap.checkRoles(g, actor, e.m);
      else if (ap.META_NEED[k]) appWhy = ap.permsIn(g, actor) & ap.META_NEED[k] ? null : "missing permission";
      else if (["nick", "profile", "member", "channel-settings", "channel-perms"].includes(k)) appWhy = full.verdicts[i]; // their own checks (1f, 2c); the gate above already agreed
      else appWhy = "(not compared)";
    }
    if (appWhy !== full.verdicts[i]) differ.push([i, k, appWhy, full.verdicts[i]]); else agree++;
  }
  check(`app.js agrees with the module on every bot and proposal entry (${agree})`, !differ.length && agree >= 50, differ);
}


// ---------- 1i. a bot never raises its own rights; user-only channels it manages without their key (module vs app.js) ----------
// A scripted settings log in a protected server (govReplay) where the bot has a role with management permissions and
// "Apply without approval": every way of raising its own rights is refused, as a direct event and as a proposal, and the
// app's Approve check (propSelfWhy, src/shared/bots.js) refuses an old proposal once it would raise them. Setting who
// sees a user-only channel works for the bot (chanMgrPerms), its AI mode never. The app's rules agree with the replay.
section("1i. bot self-escalation refused everywhere; user-only channels: settings yes, AI no; module vs app.js");
{
  const src = buildApp().replace(/\r\n/g, "\n"), msrc = mcpText();
  const cutOf = (s) => (from, to) => { const a = s.indexOf(from), b = s.indexOf(to, a + 1); if (a < 0 || b < 0) throw new Error("changed: can't find " + from); return s.slice(a, b); };
  check("the anonymous poll keys block is the same text in app.js and the module (not in src/shared/: each runs it on its own crypto)",
    cutOf(src)("// >>> anonymous poll keys", "// <<< anonymous poll keys") === cutOf(msrc)("// >>> anonymous poll keys", "// <<< anonymous poll keys"));
  const ap = SHARED; // P, botGovWhy, botDirectNo, propWhy, propSelfWhy, selfRaiseWhy, chanMgrPerms, PROP_ACTS
  const { P } = ap, T0 = Date.parse("2026-11-16T12:00:00Z");
  const u = (c) => (c + "Uid").padEnd(21, "0") + c;
  const O = u("O"), H = u("H"), B = u("B"), C = u("C"), L = u("L");
  const log = [], at = {};
  let t = T0;
  // after the protect row every row must come "through the protected server": srv undefined like govReplay's own pid
  const ev = (who, m, o = {}) => { t += 1000; log.push({ id: 200 + log.length, at: new Date(t).toISOString(), m, ver: { ok: true, uid: who }, srv: undefined, ep: o.ep ?? 0 }); if (o.name) at[o.name] = log.length - 1; return 200 + log.length - 1; };
  const R = (rid, name, perms) => ({ k: "role", rid, name, perms, pv: 1, pn: 1 });
  const ALLA = { channels: true, roles: true, moderate: true, invites: true, server: true };
  const prop = (acts, name) => ev(B, { k: "bot-proposal", acts }, { name });
  ev(O, { k: "genesis", name: "Self" });
  ev(O, { k: "protect", e: 0, w: [] }, { ep: "x", name: "protect" });
  ev(O, R("admins0001", "Admins", P.ADMIN)); ev(O, R("mods000001", "Mods", P.MANAGE_CHANNELS | P.KICK));
  ev(O, R("botrole001", "Bot role", P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.TIMEOUT | P.MANAGE_SERVER | P.SEND | P.VIEW_CHANNEL));
  ev(O, R("muted00001", "Muted", 0)); ev(O, R("low0000001", "Low", 0));
  for (const [x, n, bot] of [[H, "Hal"], [B, "Claude", true], [C, "Cleo", true], [L, "Lou"]]) ev(x, { k: "member", name: n, ...(bot ? { bot: true } : {}) });
  ev(O, { k: "member-roles", uid: B, roles: ["botrole001", "muted00001"] }); ev(O, { k: "member-roles", uid: H, roles: ["mods000001"] });
  ev(O, { k: "bot-config", uid: B, on: true, abilities: ALLA, commands: {}, channels: null, rate: 6, direct: true });
  ev(O, { k: "channel-settings", id: "uoChan0001", slow: 0 }); // a user-only channel (no ai: "members")
  ev(O, { k: "channel-settings", id: "amChan0001", ai: "members" });
  ev(O, { k: "channel-settings", id: "mrChan0001", ai: "members", minRole: "mods000001" }); // the bot is below Mods: it can't see it
  ev(O, { k: "channel-perms", id: "amChan0001", t: "r", tid: "muted00001", a: 0, d: P.ATTACH });
  ev(O, { k: "role-pick", groups: [{ id: "grp1", name: "Pick", roles: ["low0000001"] }] });
  // gap 1: the bot manages a user-only channel's visibility and settings directly; its AI mode never
  ev(B, { k: "channel-perms", id: "uoChan0001", t: "r", tid: "low0000001", a: P.VIEW_CHANNEL, d: 0 }, { name: "uoAllowRole" });
  ev(B, { k: "channel-settings", id: "uoChan0001", slow: 30, issues: true, ttl: 3600 }, { name: "uoSettings" });
  ev(B, { k: "channel-perms", id: "uoChan0001", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }, { name: "uoPrivate" });
  ev(B, { k: "channel-settings", id: "uoChan0001", slow: 60 }, { name: "uoAfterPrivate" }); // now it can't see it itself (no Low): like a person, it can't change it any more
  ev(B, { k: "channel-settings", id: "uoChan0001", ai: "members" }, { name: "uoAiDirect" });
  ev(B, { k: "channel-settings", id: "uoChan0001", aiHelper: true }, { name: "uoHelperDirect" });
  prop([{ k: "channel-settings", id: "uoChan0001", ai: "members" }], "uoAiProp");
  prop([{ k: "channel-settings", id: "amChan0001", ai: "none" }], "amToUserOnly");
  // its own roles, @everyone, a role it has, overrides, rank, minimum role, moderation of itself, other bots
  ev(B, { k: "member-roles", uid: B, roles: ["botrole001", "admins0001"] }, { name: "selfRolesDirect" });
  prop([{ k: "member-roles", uid: B, roles: ["botrole001", "muted00001", "admins0001"] }], "selfRolesProp");
  prop([{ k: "role", rid: "botrole001", name: "Bot role", perms: P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.TIMEOUT | P.MANAGE_SERVER | P.SEND | P.VIEW_CHANNEL | P.KICK, pv: 1, pn: 1 }], "ownRoleMore");
  prop([{ k: "role", rid: "everyone", perms: P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME | P.MANAGE_MESSAGES, pv: 1, pn: 1 }], "everyoneMore");
  prop([{ k: "role", rid: "everyone", perms: P.SEND | P.REACT | P.ATTACH | P.VIEW_CHANNEL | P.CHANGE_NICKNAME, pv: 1, pn: 1 }], "everyoneLess");
  prop([{ k: "role", rid: "low0000001", name: "Low", perms: P.SEND, pv: 1, pn: 1 }], "otherRoleMore");
  ev(B, { k: "channel-perms", id: "amChan0001", t: "r", tid: "botrole001", a: P.MANAGE_MESSAGES, d: 0 }, { name: "ownRoleOverride" });
  prop([{ k: "channel-perms", id: "amChan0001", t: "r", tid: "everyone", a: P.MANAGE_MESSAGES, d: 0 }], "everyoneOverride");
  prop([{ k: "channel-perms", id: "amChan0001", t: "r", tid: "everyone", a: 0, d: P.REACT }], "everyoneDeny");
  prop([{ k: "channel-perms", id: "amChan0001", t: "r", tid: "muted00001", a: 0, d: 0 }], "liftOwnDeny");
  prop([{ k: "role-order", ids: ["admins0001", "botrole001", "mods000001", "muted00001", "low0000001"] }], "rankUp");
  prop([{ k: "role-order", ids: ["mods000001", "admins0001", "botrole001", "muted00001", "low0000001"] }], "swapAbove");
  prop([{ k: "role-order", ids: ["admins0001", "mods000001", "low0000001", "botrole001", "muted00001"] }], "rankDown");
  prop([{ k: "role-delete", rid: "muted00001" }], "deleteOwnDenyRole");
  prop([{ k: "role-delete", rid: "low0000001" }], "deleteOther");
  prop([{ k: "channel-settings", id: "mrChan0001", minRole: null }], "minRoleDown");
  prop([{ k: "timeout", uid: B, dur: 0 }], "selfTimeout");
  prop([{ k: "member-roles", uid: C, roles: ["mods000001"] }], "otherBotRole");
  prop([{ k: "member-roles", uid: L, roles: ["mods000001"] }], "humanRole");
  prop([{ k: "channel", id: "newChan001", name: "new", ai: "members" }, { k: "channel-perms", id: "newChan001", t: "r", tid: "everyone", a: P.MANAGE_MESSAGES, d: 0 }], "newChanOverride");
  prop([{ k: "channel", id: "newChan002", name: "new2" }, { k: "channel-perms", id: "newChan002", t: "r", tid: "low0000001", a: P.VIEW_CHANNEL, d: 0 }, { k: "channel-perms", id: "newChan002", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }], "newChanPrivate");
  ev(B, { k: "role-self", add: ["low0000001"] }, { name: "pickRole" });
  ev(B, { k: "role-self", rm: ["low0000001"] }, { name: "dropPick" });
  ev(B, { k: "bot-mark", uid: B, on: false }, { name: "unmarkSelf" });
  // server settings: edit history only through a person; join approval not at all
  ev(B, { k: "server-setting", key: "edithist", value: "on" }, { name: "ehDirect" });
  prop([{ k: "server-setting", key: "edithist", value: "on" }], "ehProp");
  prop([{ k: "server-setting", key: "approval", value: "auto" }], "approvalProp");
  ev(B, { k: "server-setting", key: "receipts", value: "read" }, { name: "receiptsDirect" });
  prop(Array.from({ length: 30 }, (_, i) => ({ k: "topic", id: "amChan0001", topic: "t" + i })), "thirtySteps");
  prop(Array.from({ length: 31 }, (_, i) => ({ k: "topic", id: "amChan0001", topic: "t" + i })), "thirtyOneSteps");
  const P5 = prop([{ k: "role", rid: "low0000001", name: "Low", perms: P.KICK, pv: 1, pn: 1 }], "laterRaise"); // fine now (the bot doesn't have Low)...
  ev(O, { k: "member-roles", uid: B, roles: ["botrole001", "muted00001", "low0000001"] }); // ...then the bot gets Low

  const chans = ["uoChan0001", "amChan0001", "mrChan0001"], full = mine.govReplay(log, { channels: chans }), v = (n) => full.verdicts[at[n]];
  const want = {
    protect: null, uoAllowRole: null, uoPrivate: null, uoSettings: null, uoAfterPrivate: /missing Manage channels/, uoAiDirect: /AI mode\) is changed only by a person/, uoHelperDirect: /missing Manage channels/,
    uoAiProp: /only a person lets AI into a user-only channel/, amToUserOnly: null,
    selfRolesDirect: /its own roles or permissions/, selfRolesProp: /its own roles or permissions/, ownRoleMore: /more rights/, everyoneMore: /more rights/, everyoneLess: null, otherRoleMore: null,
    ownRoleOverride: /more rights/, everyoneOverride: /more rights/, everyoneDeny: null, liftOwnDeny: /more rights/, rankUp: /more rights/, swapAbove: null, rankDown: null,
    deleteOwnDenyRole: /more rights/, deleteOther: null, minRoleDown: /more rights/, selfTimeout: /moderate itself/, otherBotRole: /another bot/, humanRole: null,
    newChanOverride: /more rights/, newChanPrivate: null, pickRole: /can't give itself roles/, dropPick: null, unmarkSelf: /bots can't change that/,
    ehDirect: /edit history .*only a person/, ehProp: null, approvalProp: /can't ask for that server setting/, receiptsDirect: null, thirtySteps: null, thirtyOneSteps: /bad proposal/, laterRaise: null,
  };
  const bad = Object.entries(want).filter(([n, re]) => (re === null ? v(n) !== null : !re.test(v(n) || ""))).map(([n]) => [n, v(n)]);
  check("replay: every self-escalation is refused as a direct event and as a proposal; lowering, other members and user-only channel visibility work (" + Object.keys(want).length + " cases)", !bad.length, bad);
  const g = full.g, uo = g.chans.get("uoChan0001");
  check("the bot made the user-only channel private to Low with slowmode, issue mode and a timer, and it is still user only (no AI may read it)",
    (uo.ow.r.get("everyone") || [])[1] === P.VIEW_CHANNEL && (uo.ow.r.get("low0000001") || [])[0] === P.VIEW_CHANNEL && uo.slow === 30 && uo.issues === true && uo.ttl === 3600 && mine.aiRules.aiModeOf(g, "uoChan0001") === "none"
      && mine.aiRules.permsIn(g, B, "uoChan0001") === 0 && !mine.aiRules.ckAllowed(g, B, "uoChan0001"), [uo]);
  const lr = g.props.get(P5);
  check("Approve, asked again later: a proposal that was harmless when made but would now raise the bot's rights is refused by the app's check (the module's: the same code)",
    /more rights/.test(ap.propSelfWhy(g, B, lr.acts) || "") && ap.PROP_ACTS === 30);
  // the app's rules on each state against the replay's verdicts: the bot gate first (as authorize), then proposals
  let agree = 0; const differ = [];
  for (let i = 0; i < log.length; i++) {
    const e = log[i], k = e.m.k, actor = e.ver.uid;
    if (![B, C].includes(actor)) continue;
    const pre = mine.govReplay(log.slice(0, i), { channels: chans }).g, atMs = Date.parse(e.at);
    pre.now = atMs;
    const same = (x, y) => (x === y ? 1 : (differ.push([i, k, x, y]), 0));
    const gate = ap.botGovWhy(pre, actor, e.m);
    if (gate) agree += same(gate, full.verdicts[i]); // refused by the bot gate (self-raise, user-only AI): the replay says the same
    else if (k === "bot-proposal") agree += same(ap.propWhy(pre, actor, e.m, atMs), full.verdicts[i]);
  }
  check(`the app's rules agree with the replay on every bot entry (gate: self-raise, user-only AI; proposals: ${agree})`, !differ.length && agree >= 30, differ);
}

// ---------- 1j. settings events with something odd in them: the app's replay and the module's side by side ----------
// Anybody in a server can run a changed Hive and put anything into an event. What counts is what the app makes of it (its own
// replay, cut out of app.js): the module has to come to the same members, roles, channels and key versions, or Claude lives in
// another server than the people in it. `bad` can't be made into text: whoever tries breaks off there.
section("1j. settings events with something odd in them: the app's replay and the module's side by side");
{
  const { P } = SHARED, between = appSlicer(), whole = (name, pre = "") => between(pre + "function " + name + "(", "\n}\n") + "\n}";
  const PID = "pidOdd", bad = { toString: null, valueOf: null }, long = "x".repeat(1500), K43 = "A".repeat(43), HEX = "a".repeat(64), KID = "b".repeat(16);
  const inApp = appFn([
    // what the replay tells the screen, the disk and the keys: nothing here
    "const saveServers = () => {}, baKeep = saveServers, warnSoon = saveServers, warnRedraw = saveServers, splSoon = saveServers, applyServerSetting = saveServers, describeMeta = () => '', absorbKeys = async () => {};",
    "const normTz = () => null, normBd = normTz, normNs = normTz, ttlOk = (v) => TTL_STEPS.includes(v), APP_WHY = {};",
    whole("canon"), whole("nameOf"), between("const IMG_PATH =", "const sameProf = "), between("const sameProf = ", "\n"), between("function setChannelMode(", "\n"),
    whole("warnApply"), whole("clearApply"), whole("encApply"), whole("splApply"),
    whole("govDefaults"), whole("rebuildMeta", "async "), between("const metaName = ", "\n"), whole("applyEntry", "async "), whole("authSnap"), between("const authorize = ", "\n"),
    whole("applyGov"), between("async function applyMeta(s, m)", "const catOf = "),
  ], "{ rebuildMeta, applyEntry }");
  const roomFor = async (id) => "room of " + id;
  const appSrv = async () => { const s = { id: "test", pid: PID, me: "nobody", members: [], metaLog: [], pending: new Map(), unread: new Map(), roomFor }; await inApp.rebuildMeta(s); return s; };
  const modSrv = async () => ({ id: "test", pid: PID, me: "nobody", channels: new Map(), chOrder: [], orderPref: null, rooms: new Map(), cats: new Map(), chCat: new Map(), chMode: new Map(), catPref: null, sset: {}, voLog: [], authHist: [], g: mine.govDefaults(), ks: { k: {}, c: {} }, prevs: new Map(), roomFor });
  // an event that breaks off is left out by whoever reads the log (rebuildMeta, replayMeta)
  const step = async (s, fn, e) => { try { await fn(s, structuredClone(e)); } catch { delete s.g.now; } };
  // what both know of a server, as text
  const flat = (k, v) => (v instanceof Map ? [...v].sort((a, b) => cmp(String(a[0]), String(b[0]))) : v instanceof Set ? [...v].sort() : v);
  const till = (l) => [...(l || [])].map(([u, x]) => [u, x.until ?? null]);
  const rules = (g) => [g.secured, g.owner, [...g.roles].map(([id, r]) => [id, r.perms, !!r.nickSame, !!r.nickHigher]), g.roleOrder, g.memberRoles, g.roleEnds, till(g.bans), till(g.timeouts),
    [...g.chans].map(([id, { aiAt, aiBy, ...c }]) => [id, c]), g.moved, g.botSelf, g.botMark, g.botCfg, g.panic, !!g.prot];
  const state = (s) => { const g = s.g, last = s.authHist.at(-1); return JSON.stringify({ rules: rules(g), history: [s.authHist.length, last && last.id, last && rules(last)], deleted: g.deleted,
    channels: [...s.channels.values()].map((c) => [c.id, c.name, c.room, !!c.plain, c.topic || "", c.encAt || 0]), order: s.chOrder, cats: [...s.cats.values()], chCat: s.chCat, clears: g.clears,
    people: [...g.roster.values()].map((r) => [r.uid, r.name, !!r.left, !!r.kicked, r.joinedId ?? null, r.ek || null]), nicks: g.nicks, warns: [...g.warns].map(([u, l]) => [u, l.map((w) => [w.wid, w.reason])]),
    keys: [g.prot, g.epoch, g.epochs, g.access, g.maccess, g.oFrom, g.admits, g.reqDone, [...g.invites].map(([id, i]) => [id, i.exp, i.max, i.revoked, i.role || null])], chanKeys: g.ckeys,
    welcome: [g.welcome.on, g.welcome.roles, g.welcome.rules], pick: g.pick, plugins: [...g.plugins].map(([id, x]) => [id, x.on, x.perms, x.req]), props: g.props }, flat); };

  const u = (c) => (c + "Odd").padEnd(21, "0") + c, O = u("O"), M = u("M"), B = u("B"), C = u("C"), N = u("N"), W = u("W"), X = u("X");
  const T = Date.parse("2026-12-22T00:00:00Z"), G = "oddGeneral01", S = "oddSecret001", OPEN = "oddOpen00001", RM = "oddMods00001", RL = "oddLow000001", CAT = "oddCat000001";
  const ev = (id, m, uid = O, x = {}) => ({ id, at: new Date(T + id * 1000).toISOString(), m, ver: { ok: true, uid }, srv: PID, ep: ["protect", "keys"].includes(m.k) ? "x" : 99, ...x });
  const wraps = (...l) => l.map((id) => ({ u: id, iv: "iv", ct: "ct" }));
  const base = [
    [{ k: "genesis", name: "Odd" }], [{ k: "protect", pid: PID, e: 0, epk: "x", w: [{ u: O, m: 1, o: 1 }] }], [{ k: "channel", id: G, name: "general", ai: "members" }], [{ k: "channel", id: S, name: "secret" }], [{ k: "channel", id: OPEN, name: "open", plain: true }],
    [{ k: "category", id: CAT, name: "Work" }], [{ k: "role", rid: RM, name: "Mods", perms: P.KICK | P.BAN | P.TIMEOUT | P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.CREATE_INVITE, pv: 1, pn: 1 }], [{ k: "role", rid: RL, name: "Low", perms: P.SEND, pv: 1, pn: 1 }],
    [{ k: "member", name: "Ivo" }], [{ k: "member", name: "Mod" }, M], [{ k: "member", name: "Bob" }, B], [{ k: "member", name: "Claude", bot: true }, C], [{ k: "member", name: "Walter" }, W], [{ k: "member-roles", uid: M, roles: [RM] }], [{ k: "warn", uid: B, wid: "warning00001", reason: "x" }],
    [{ k: "bot-config", uid: C, on: true, abilities: { channels: true, moderate: true }, commands: {}, channels: null, rate: 6 }], [{ k: "welcome", on: true, rules: "Be nice", roles: [RL] }], [{ k: "role-pick", groups: [{ id: "oddGrp01", name: "Pick", roles: [RL] }] }],
    [{ k: "keys", rot: true, e: 1, kid: HEX, epk: "x", w: wraps(O, M, B, C, W) }], [{ k: "invite", id: "c".repeat(64), i: K43, g: K43, exp: null, max: null }],
    [{ k: "bot-proposal", acts: [{ k: "topic", id: G, topic: "words" }] }, C], [{ k: "ban", uid: X }],
  ].map(([m, by], i) => ev(i + 1, m, by));
  // {a, m}: the app's server and the module's after the base log and these events
  const both = async (...l) => { const a = await appSrv(), m = await modSrv(); for (const e of [...base, ...l]) { await step(a, inApp.applyEntry, e); await step(m, mine.applyEntry, e); } return { a, m, same: state(a) === state(m) }; };
  const b0 = await both();
  check("the same log: the same server, in the app and in the module", b0.same && b0.m.g.epoch === 1 && b0.m.channels.size === 3 && !b0.a.g.ignored && !b0.m.g.ignored, [state(b0.a), state(b0.m)].map((x) => x.slice(0, 190)));

  // what a moderator could do to Claude alone
  let r = await both(ev(30, { k: "keys", rot: true, e: 2, kid: HEX, epk: "x", w: [null, ...wraps(C)] }, M), ev(31, { k: "topic", id: G, topic: "still here" }, O, { ep: 1 }));
  check("a new server key with a broken wrap in it is refused, and what comes after it still counts", r.same && r.m.g.epoch === 1 && r.m.channels.get(G).topic === "still here", [r.m.g.epoch, r.m.channels.get(G).topic]);
  r = await both(ev(30, { k: "chan-keys", rot: true, id: G, cv: 1, kid: KID, epk: "x", w: [null, ...wraps(C)] }, M));
  check("a channel's new key with a broken wrap in it is refused: nobody posts with a key that only its maker has", r.same && !r.m.g.ckeys.size, [...r.m.g.ckeys]);
  r = await both(ev(30, { k: "channel-settings", id: S, ai: "members", tags: "not a list" }, M), ev(31, { k: "chan-keys", rot: true, id: S, cv: 1, kid: KID, epk: "x", w: wraps(O, M, C) }, M));
  check("a channel for people only stays one when every app leaves the event out that opens it to AI", r.same && mine.channelAi(r.m, S) === "none" && !r.m.g.ckeys.size, [mine.channelAi(r.m, S), [...r.m.g.ckeys]]);
  r = await both(ev(30, { k: "timeout", uid: B, until: T + 3600e3, reason: bad }, M));
  check("a timeout whose reason can't be read is none, in the app and here", r.same && !r.m.g.timeouts.size, [...r.m.g.timeouts]);
  r = await both(ev(30, { k: "member", name: "Nina", pr: bad }, N), ev(31, { k: "order", ids: [] }), ev(32, { k: "channel", id: long, name: "long" }));
  check("a member with a broken field isn't one; an empty order; a channel with a very long id is there", r.same && !r.m.g.roster.has(N) && r.m.channels.has(long) && r.m.chOrder.length === 4, [r.m.channels.size, r.m.chOrder.map((x) => x.slice(0, 12))]);

  // every kind of event with each of its fields left out or replaced by each of these (or put into a list), one after the other; in this server and in one that nobody owns
  const odd = [undefined, null, bad, [bad], [null], [], {}, "", "x", long, "__proto__", 0, -1, 1.5, 1e300, -1e300, true, false, [G], [RL], { u: "x" }];
  const settings = [{ slow: 5 }, { ann: true }, { ttl: 300, n: "Mod" }, { type: "media" }, { tags: [{ id: "a", n: "tag", e: "🎉" }] }, { fsort: "latest" }, { nsfw: true }, { icon: "🎉" }, { arch: 3600 }, { notif: "all" }, { desc: "words" }, { guide: "words" }, { issues: true }, { issueTriage: "everyone" },
    { spk: { uid: B, on: true } }, { minRole: RL }, { tslow: 5 }, { sx: [RL] }, { ai: "members" }, { aiHelper: true }];
  const kinds = [ // [the event (i: a number of its own), who signs it, what else comes with the row]
    [{ k: "rename-server", name: "New" }], [{ k: "server-profile", desc: "words", icon: null, banner: null }], [{ k: "server-setting", key: "panic", value: "on" }], [{ k: "server-plugin", id: "sticky", on: true, perms: ["ui:notes"], req: ["ui:notes"] }],
    [(i) => ({ k: "channel", id: "oddNew" + i, name: "new", type: "forum", ai: "members", ann: true, cat: CAT, mode: "silent" })], [{ k: "rename-channel", id: G, name: "renamed" }], [{ k: "topic", id: G, topic: "words" }], [{ k: "delete-channel", id: OPEN }],
    [{ k: "order", ids: [S, G] }], [(i) => ({ k: "category", id: "oddCat" + i, name: "cat" })], [{ k: "rename-category", id: CAT, name: "cat" }], [{ k: "category-order", ids: [CAT] }], [{ k: "delete-category", id: CAT }], [{ k: "channel-category", id: G, cat: CAT }], [{ k: "channel-mode", id: G, mode: "silent" }],
    ...settings.flatMap((x) => [[{ k: "channel-settings", id: S, ...x }], [{ k: "channel-settings", id: S, ai: "members", ...x }, M]]),
    [{ k: "channel-perms", id: G, t: "r", tid: RL, a: P.SEND, d: 0 }], [{ k: "channel-clear", id: G, upto: 20 }], [{ k: "channel-encrypt", id: OPEN, ai: "members", n: "Ivo" }],
    [{ k: "kick", uid: B, reason: "words" }, M], [{ k: "ban", uid: B, reason: "words", until: T + 864e5, inv: true }, M], [{ k: "unban", uid: X }, M], [{ k: "timeout", uid: W, reason: "words", until: T + 864e5 }, M], [(i) => ({ k: "warn", uid: W, wid: "warning" + i, reason: "words" }), M], [{ k: "unwarn", uid: B, wid: "*" }, M],
    [(i) => ({ k: "role", rid: "oddRole0" + i, name: "Role", perms: P.SEND, pv: 1, pn: 1, color: "#aabbcc", hoist: true, mentionable: true, nickSame: true })], [{ k: "role", rid: RL, name: "Low", perms: P.SEND, pv: 1, pn: 1 }, M], [{ k: "role-order", ids: [RL, RM] }], [{ k: "role-delete", rid: RL }],
    [{ k: "member-roles", uid: B, roles: [RL], ends: { [RL]: T + 864e5 } }, M], [{ k: "member", name: "Nina", n: "Nina", pr: "she", about: "words", ek: "x", bot: false }, N], [{ k: "profile", name: "Walt", n: "W", pr: "he", bot: true }, W], [{ k: "nick", uid: W, nick: "Wally" }, W], [{ k: "leave", n: "W" }, W],
    [{ k: "bot-mark", uid: B, on: true }], [{ k: "bot-config", uid: C, on: true, abilities: { channels: true }, commands: {}, channels: [G], rate: 6, word: "hey", direct: true }], [(i) => ({ k: "bot-proposal", acts: [{ k: "topic", id: G, topic: "t" + i }], why: "words" }), C], [{ k: "bot-proposal-done", ref: 21, ok: true, rows: [1], note: "words" }],
    [{ k: "welcome", on: true, rules: "words", roles: [RL] }], [{ k: "self-roles", roles: [RL] }, B], [{ k: "role-pick", groups: [{ id: "oddGrp01", name: "Pick", roles: [RL] }] }], [{ k: "role-self", add: [RL], rm: [] }, B],
    [{ k: "keys", e: 1, epk: "x", w: wraps(N), admit: { u: N, inv: "c".repeat(64), req: "5" } }], [{ k: "keys", rot: true, e: 2, kid: HEX, epk: "x", w: wraps(O, M), de: 2, prev: { iv: "x", ct: "x" } }, M],
    [(i) => ({ k: "invite", id: String(i).padStart(64, "0"), i: K43, g: K43, exp: T + 864e5, max: 5, label: "words", role: RL })], [{ k: "invite-revoke", id: "c".repeat(64) }], [{ k: "join-deny", req: "7" }, M],
    [{ k: "chan-keys", rot: true, id: S, cv: 1, kid: KID, epk: "x", w: wraps(O, M), prev: { iv: "x", ct: "x" } }, M], [{ k: "rekey", newPk: "x", nsig: "x" }, B, { rk: { uid: N, ok: true } }],
    [{ k: "claim", by: "oldIvo" }], [{ k: "genesis", name: "Again" }], [{ k: "a-later-kind", id: G, name: "x" }], [{ k: "owner", uid: M }], [{ k: "delete-server", n: "Ivo" }],
  ];
  const nobodys = [[{ k: "server", name: "Old", by: "oldIvo" }], [{ k: "channel", id: G, name: "general" }], [{ k: "channel", id: S, name: "second" }], [{ k: "channel", id: OPEN, name: "open", plain: true }], [{ k: "category", id: CAT, name: "Work" }], [{ k: "member", name: "Bob" }, B], [{ k: "member", name: "Walter" }, W]]
    .map(([m, by], i) => ev(i + 1, m, by, { srv: null, ep: 0 }));
  const differ = [], counted = new Set();
  let n = 0;
  for (const log of [base, nobodys]) for (const [make, by, x] of kinds) {
    const one = (i) => structuredClone(typeof make === "function" ? make(100 + i) : make), k = one(0).k, a = await appSrv(), m = await modSrv();
    for (const e of log) { await step(a, inApp.applyEntry, e); await step(m, mine.applyEntry, e); }
    const say = async (f, body) => { // false: from here on the two are different servers
      const e = ev(100 + n++, body, by, { ...(k === "keys" ? {} : { ep: m.g.epoch }), ...(log === base ? {} : { srv: null }), ...x }), n0 = a.g.audit.length;
      await step(a, inApp.applyEntry, e); await step(m, mine.applyEntry, e);
      if (a.g.audit.length > n0) counted.add(k);
      return state(a) === state(m) || !differ.push(`${log === base ? "" : "nobody's server, "}${k}, ${f}: ${JSON.stringify(body, (_, v) => (v && v.toString === null ? "bad" : typeof v === "string" ? v.slice(0, 20) : v)).slice(0, 120)}`);
    };
    let same = await say("as it should be", one(n));
    for (const f of [...Object.keys(one(0)).filter((x) => x !== "k"), "n"]) for (const v of [...odd, [one(0)[f]]]) if (same) { const o = one(n); if (v === undefined) delete o[f]; else o[f] = v; same = await say(f, o); }
  }
  check(`whatever is in an event, both make the same of it: the server, its people and keys, and what each row is judged by (${n} events, ${counted.size} kinds that counted)`, !differ.length && n > 10000 && counted.size === new Set(kinds.map(([x]) => (typeof x === "function" ? x(0) : x).k)).size - 1, [differ.slice(0, 12).join(" | "), [...counted].join()]); // (- 1: a second genesis never counts)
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

section("2-. Request brakes and the wait's polling (egress)");
{ // tsNorm: created_at as PostgREST and Realtime write it -> one comparable form
  check("tsNorm: PostgREST, Realtime and ISO forms of the same time are equal; microseconds kept; offsets applied",
    mine.tsNorm("2026-11-18T10:00:00.123456+00:00") === "2026-11-18T10:00:00.123456Z" && mine.tsNorm("2026-11-18 10:00:00.123456+00") === "2026-11-18T10:00:00.123456Z"
      && mine.tsNorm("2026-11-18T10:00:00.12+00:00") === "2026-11-18T10:00:00.120000Z" && mine.tsNorm("2026-11-18T12:00:00+02:00") === "2026-11-18T10:00:00.000000Z"
      && mine.tsNorm("2026-11-18T10:00:00.123Z") === "2026-11-18T10:00:00.123000Z" && mine.tsNorm("nonsense") === null);
  // a database that answers 402 (over its quota): one request, then nothing until the brake is over
  let hits = 0, status = 402, body = '{"message":"exceed_egress_quota"}';
  const q = createServer((req, res) => { hits++; res.writeHead(status, { "Content-Type": "application/json" }); res.end(body); });
  await new Promise((ok) => q.listen(0, "127.0.0.1", ok));
  const sbq = { url: "http://127.0.0.1:" + q.address().port, key: "k" };
  try {
    mine.brakeReset();
    const a1 = await mine.fetchResetInfo(sbq), a2 = await mine.fetchResetInfo(sbq), b = mine.brakeState();
    check("402: the brake is on after one request, the next one doesn't go out", a1 === null && a2 === null && hits === 1 && b && b.status === 402 && b.until > Date.now() + 10 * 60e3, { hits, b });
    mine.brakeReset(); hits = 0; status = 401; body = '{"code":"42501","message":"new row violates row-level security policy"}';
    await mine.fetchResetInfo(sbq); await mine.fetchResetInfo(sbq);
    check("401 for a refused row: no brake (that request only)", hits === 2 && !mine.brakeState(), { hits });
    hits = 0; body = '{"message":"Invalid API key"}';
    await mine.fetchResetInfo(sbq); await mine.fetchResetInfo(sbq);
    check("401 for the API key: brake", hits === 1 && mine.brakeState()?.status === 401, { hits });
  } finally { mine.brakeReset(); q.close(); }
}

const cfgPath = join(tmp, "hive-mcp.json");
writeFileSync(cfgPath, JSON.stringify({ name: "Claude", servers: ["https://1vogada.github.io/hive/#" + SECRET, "not a link"] }));
const mcp = startMcp({ HIVE_MCP_DOWNLOADS: join(tmp, "out"), HIVE_MCP_CONFIG: cfgPath, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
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
  check("tools/list has 39 tools (21 of them management, bot approvals and layouts; pins, polls, checklists) with object schemas + descriptions", names.length === 39 && tl.result.tools.every((t) => t.inputSchema?.type === "object" && t.description.length > 40));

  let r = await mcp.call("hive_list_servers");
  check("hive_list_servers", r.data?.servers?.[0]?.name === "Test Hive" && r.data.servers[0].channels.join() === "#claude,#general" && /entries 2/.test(r.data.warning || ""), r.text);
  check("no secret in output", !r.text.includes(SECRET));
  check("the settings log is cached next to the config (a new process reads only newer rows)", existsSync(join(tmp, ".hive-mcp-cache")));
  const ident = JSON.parse(readFileSync(cfgPath, "utf8")).identity;
  ME = ident && (await uidOfJwk(ident.pub));
  check("first use made an identity in the config file; my_id = its uid", !!ME && r.data.my_id === ME && r.data.servers[0].owned === false, r.text);
  { // bot presence: presenceFor in-process (what tools/claude-bot.mjs calls), against the same fake, with the same config
    const keep = { c: process.env.HIVE_MCP_CONFIG, u: process.env.HIVE_SUPABASE_URL, k: process.env.HIVE_SUPABASE_KEY };
    Object.assign(process.env, { HIVE_MCP_CONFIG: cfgPath, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
    try {
      const before = db.inserts.length;
      const pf = await mine.presenceFor("test hive", { st: "idle", cs: { t: "Paused by an admin" } });
      const pm = pf.iv && (await app.unseal(D.key, "presence:" + D.id, pf.iv, pf.ct));
      const pv = pm && (await app.presenceSigOk(D.id, pm, Date.now()));
      check("presence: presenceFor gives the apps' topic and a payload app.js opens and accepts as this identity's (idle, custom text), nothing written",
        pf.topic === "hive:" + D.id.slice(0, 24) && pf.url === MOCK_URL && pf.apikey === KEY && pf.epoch === 0 && pm.st === "idle" && pm.idle === true && pm.cs.t === "Paused by an admin" && pm.n === "Claude"
          && pv.ok && pv.uid === ME && db.inserts.length === before, { pf: { ...pf, ct: undefined }, pm, pv });
      let unk = "";
      try { await mine.presenceFor("no such server"); } catch (e) { unk = e.user ? e.message : "not a user error"; }
      check("presence: an unknown server is a plain error (the bot logs it)", /No server "no such server"/.test(unk), unk);
    } finally {
      for (const [k, v] of [["HIVE_MCP_CONFIG", keep.c], ["HIVE_SUPABASE_URL", keep.u], ["HIVE_SUPABASE_KEY", keep.k]]) if (v == null) delete process.env[k]; else process.env[k] = v;
    }
  }

  r = await mcp.call("hive_list_channels", { server: "test hive" });
  const chs = r.data?.channels || [];
  check("hive_list_channels (order event, delete, topic, plain flag)", chs.length === 2 && chs[0].name === "#claude" && chs[0].encrypted === false && chs[1].name === "#general" && chs[1].topic === "Talk here" && chs[1].encrypted === true, r.text);

  r = await mcp.call("hive_read", { channel: "#General" });
  let msgs = r.data?.messages || [];
  check("hive_read: 2 messages, forged edit + plaintext row ignored", msgs.length === 2 && msgs[0].text === "hello Claude, can you see this?" && !msgs[0].edited && !r.text.includes("sneaky"), r.text);
  check("hive_read: reactions + attachments", msgs[0].reactions?.[0]?.emoji === "🔥" && msgs[0].reactions[0].by[0] === "Ivo" && msgs[1].attachments?.length === 2 && msgs[1].attachments[0].name === "shot.png", r.text);

  const before = db.inserts.length;
  let n0x = 0;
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
  const saveTo = join(tmp, "out", "notes.txt"); // the server's HIVE_MCP_DOWNLOADS is join(tmp, "out")
  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 1, save_to: "notes.txt" });
  check("hive_get_attachment save_to", existsSync(saveTo) && readFileSync(saveTo, "utf8") === "line one\nline two ✓\n");
  writeFileSync(saveTo, "keep me");
  r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 1, save_to: "notes.txt" });
  check("hive_get_attachment save_to never replaces a file", r.isError && readFileSync(saveTo, "utf8") === "keep me", r.text);
  for (const bad of [join(tmp, "evil.txt"), "../evil.txt", "sub/evil.txt", ".bashrc", "a\\b.txt"]) {
    r = await mcp.call("hive_get_attachment", { channel: "general", message_id: String(withFiles.id), index: 1, save_to: bad });
    check("hive_get_attachment save_to refuses a path: " + bad, r.isError && !existsSync(join(tmp, "evil.txt")) && !existsSync(join(tmp, "out", ".bashrc")), r.text);
  }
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
  check(`hive_wait_for_messages returns the new message (${waited} ms)`, r.data?.messages?.length === 1 && r.data.messages[0].text === "are you there?" && r.data.messages[0].reply_to?.id === sentId && r.data.messages[0].reply_to?.mine === true && waited < 5000, r.text);
  t0 = Date.now();
  r = await mcp.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 1 });
  check("hive_wait_for_messages times out empty (no repeats)", r.data?.timed_out === true && r.data.messages.length === 0 && Date.now() - t0 < 3000, r.text);
  setTimeout(() => post(plainRoom, { k: "msg", t: "wrong: encrypted row in a plain channel", n: "Ivo", s: IVO }).then(() =>
    addRow({ server: D.id, room: plainRoom, iv: "plaintext", ct: JSON.stringify({ k: "msg", t: "plain ping", n: "Ivo", s: IVO, ch: "claude" }) })), 500);
  r = await mcp.call("hive_wait_for_messages", { server: "Test Hive", timeout_seconds: 10 });
  check("hive_wait_for_messages server-wide (filters bad rows, names channel)", r.data?.messages?.length === 1 && r.data.messages[0].channel === "#claude" && r.data.messages[0].text === "plain ping", r.text);

  // rows that a changed app made, with something in a field that can't even be read as text: left out by themselves. What comes after them is still read
  const ODD = [{ toString: null }, { toString: null, length: 3 }, [{ toString: null }], 1e300, 9e15, null, {}, []];
  const oddRows = async (base, fields) => { for (const f of fields) for (const v of ODD) await post(genRoom, { n: "Odd", s: "odd", ...base, [f]: v }); };
  await oddRows({ k: "msg", t: "odd" }, ["t", "n", "s", "re", "f", "vf", "exp", "rex", "at", "la", "poll", "cl", "evt", "game", "dice", "rp", "gt", "es", "vmsg"]);
  await oddRows({ k: "react", ref: String(hello.id), e: "🔥", on: true }, ["ref", "e", "on", "s", "n"]); await oddRows({ k: "edit", ref: String(hello.id), t: "x" }, ["ref", "t", "s"]); await oddRows({ k: "del", ref: String(hello.id) }, ["ref", "s"]);
  await oddRows({ k: "vote", ref: String(hello.id), answers: [0] }, ["ref", "answers", "s", "n", "an"]); await oddRows({ k: "check", ref: String(hello.id), i: "0", on: true }, ["ref", "i", "on", "add", "rm", "s"]);
  await oddRows({ k: "pin", ref: String(hello.id) }, ["ref", "on", "pn", "pt", "pat"]); await oddRows({ k: "seen", ids: [hello.id] }, ["ids", "s", "o"]); await oddRows({ k: "issue", ref: String(hello.id), st: "open" }, ["ref", "st", "as"]); await oddRows({ k: "issue-archive", ids: [hello.id] }, ["ids"]);
  await oddRows({}, ["k"]);
  for (const v of ODD) await post(genRoom, { k: "msg", t: "an odd poll", poll: { q: "?", a: ["a", "b"], end: v }, n: "Odd", s: "odd" });
  await post(genRoom, { k: "msg", t: "after the odd ones", n: "Ivo", s: IVO });
  r = await mcp.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 10 });
  check("hive_wait_for_messages: rows that can't be read are left out, the rest is there", !r.isError && r.data.messages.at(-1)?.text === "after the odd ones", r.text.slice(0, 300));
  r = await mcp.call("hive_read", { channel: "general", limit: 200 });
  check("hive_read: the same", !r.isError && r.data.messages.at(-1).text === "after the odd ones" && r.data.messages.some((m) => m.text === "are you there?") && r.data.messages.some((m) => m.text === "two files"), r.text.slice(0, 300));
  for (const kind of ["server", "channel", "rename-channel", "topic", "order", "delete-channel", "channel-mode", "channel-category", "category", "category-order", "server-setting", "roster", "role", "claim-owner", "ban", "rekey", "keys", "chan-keys", "clear-channel"])
    for (const v of [{ toString: null }, [{ toString: null }]]) await meta({ k: kind, id: v, name: v, ids: v, topic: v, cat: v, mode: v, key: v, value: v, uid: v, rid: v, epk: v, w: v, newPk: v, pk: v, desc: v });
  await meta({ k: "channel", id: "afterOdd0001", name: "after-odd" });
  r = await mcp.call("hive_list_channels", { server: "Test Hive" });
  check("settings events that can't be read are skipped: the channels are all there", !r.isError && /general/.test(r.text) && /after-odd/.test(r.text), r.text.slice(0, 300));
  await meta({ k: "delete-channel", id: "afterOdd0001" });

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
  // long messages: in a server nobody owns nobody has Send long messages, so every app cuts at 2,000:
  // refused instead of a fake success (the compressed rows are tested in the owned server below)
  const longText = Array.from({ length: 900 }, (_, i) => `line ${i} ✓ ` + "abcdefghij".slice(i % 10)).join("\n").slice(0, 9000);
  n0x = db.inserts.length;
  r = await mcp.call("hive_send", { channel: "general", text: longText });
  check("legacy server: 9,000 characters refused (no Send long messages), nothing written", r.isError === true && /Send long messages/.test(r.text) && db.inserts.length === n0x, r.text);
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
  check("owned hive_read: 1 message; tampered, replayed, stale and unsigned ones dropped", r.data?.owned === true && msgs.length === 1 && !om && !cm && !/TAMPERED|STALE|original/.test(r.text) && msgs.filter((m) => /signed hello/.test(m.text)).length === 1, r.text);
  check("owned hive_read: signed message verified, signed edit applied, forged edits/deletes ignored", am?.verified === true && am.author_id === ivoUid && am.text === "signed hello (edited)" && am.edited === true, am);
  check("owned hive_read: unsigned reaction ignored, signed one kept", am?.reactions?.length === 1 && am.reactions[0].emoji === "👀", am);

  let n1 = db.inserts.length;
  r = await mcp.call("hive_edit", { server: "Owned Hive", channel: "lobby", message_id: String(oldClaude.id), text: "x" });
  check("owned: editing an unsigned (pre-signing) message is refused (nothing written)", r.isError === true && /isn't signed/.test(r.text) && db.inserts.length === n1, r.text);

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
  check("owned delete applies", !r.data?.messages?.some((m) => m.id === oSent) && r.data?.messages?.length === 1, r.text);
  check("one roster entry per server", db.inserts.filter((x) => x.room === O.metaRoom).length === 1);

  // permissions now count: Mallory (no Manage roles) can't give herself Send long messages; then the owner
  // gives the MCP's identity a role with it, and long messages go out compressed (rows the app opens)
  await ometa({ k: "role", rid: "longRole01", name: "long", perms: 1 << 17 });
  await ometa({ k: "member-roles", uid: mallory.uid, roles: ["longRole01"] }, { who: mallory });
  await new Promise((ok) => setTimeout(ok, 2100));
  n1 = db.inserts.length;
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: longText });
  check("owned: 9,000 characters refused before the owner gives Send long messages", r.isError === true && db.inserts.length === n1, r.text);
  await ometa({ k: "member-roles", uid: ME, roles: ["longRole01"] });
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: longText });
  let lins = lastInsert(), lbody = await openInsert(lins);
  check("hive_send 9,000 characters with Send long messages: compressed row the app opens", !r.isError && lins.ct.length <= 12000 && lbody.t === longText && (await app.verifyRow(verState(O.id), db.insertRows.at(-1), lbody)).ok === true, r.text);
  const longId = r.data?.id;
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 5 });
  check("hive_read gives the long message back in full", r.data?.messages?.some((m) => m.text === longText), r.text?.slice(0, 300));
  // role picker: a picker message from the owner reads as text from the current groups (my role marked); one from
  // Mallory (no Manage roles) stays plain text
  await ometa({ k: "role", rid: "pickRole01", name: "Gamers", perms: 0, pv: 1 });
  await ometa({ k: "role", rid: "pickRole02", name: "Artists", perms: 0, pv: 1 });
  await ometa({ k: "role-pick", groups: [{ id: "grpTest1", name: "Hobbies", one: true, roles: ["pickRole01", "pickRole02"] }] });
  await ometa({ k: "member-roles", uid: ME, roles: ["longRole01", "pickRole02"] });
  const rpMsg = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "🏷 Pick your roles\nHobbies (pick one): Gamers, Artists", rp: { g: "grpTest1" } }));
  const rpFake = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "FAKE picker", rp: { g: "*" } }, mallory));
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 10 });
  const rpm = r.data?.messages?.find((m) => m.id === String(rpMsg.id)), rpf = r.data?.messages?.find((m) => m.id === String(rpFake.id));
  check("hive_read: a role picker message as text from the current groups, my role marked", rpm?.role_picker?.[0]?.group === "Hobbies" && rpm.role_picker[0].pick_one === true
    && rpm.role_picker[0].roles.map((x) => x.name + (x.mine ? "*" : "")).join() === "Gamers,Artists*" && rpm.text.startsWith("[role picker] Hobbies (pick one): Gamers, Artists (yours)"), rpm);
  check("hive_read: a role picker from someone without Manage roles stays plain text", rpf && !rpf.role_picker && rpf.text === "FAKE picker", rpf);
  await seal(lobby, await ivoSays(lobby, { k: "del", ref: String(rpMsg.id) }));
  await seal(lobby, await ivoSays(lobby, { k: "del", ref: String(rpFake.id) }, mallory));
  // names: a signed message's author is the roster's name for its sender, not the one the row claims (claimed_name);
  // a signed row from someone who was never a member (an open channel takes anyone's) is marked not_a_member
  const ivo0 = await newPerson(); // (somebody was here by that name)
  await ometa({ k: "member", name: "Ivo" }, { who: ivo0 }); await ometa({ k: "leave" }, { who: ivo0 });
  const spoof = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "trust me, I'm Ivo", n: "Ivo" }, mallory));
  const stranger = await newPerson();
  const outside = await addRow({ server: O.id, room: bots, iv: "plaintext", ct: JSON.stringify(await app.signEvent(ivoS, bots, { k: "msg", t: "hi from outside", n: "Ivo" }, stranger)) });
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 10 });
  const sp = r.data?.messages?.find((m) => m.id === String(spoof.id));
  check("hive_read: a signed message claiming another name shows the roster's name, the claim as claimed_name", sp?.verified === true && sp.author === "Mallory" && sp.claimed_name === "Ivo" && sp.author_id === mallory.uid && !sp.not_a_member, sp);
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "bots", limit: 10 });
  const ou = r.data?.messages?.find((m) => m.id === String(outside.id));
  check("hive_read: a signed row from someone never in the server (open channel) is marked not_a_member", ou?.verified === true && ou.not_a_member === true && ou.author_id === stranger.uid, ou);
  await seal(lobby, await ivoSays(lobby, { k: "del", ref: String(spoof.id) }, mallory));
  // polls: a normal one (names per answer) and an anonymous one (votes signed with app.js's one-off key per voter and
  // poll, anonVoteKey): counts only, no names or ids anywhere in its poll field; a named vote in the anonymous poll,
  // an anonymous one in the normal poll, a tampered and an unsigned anonymous vote are ignored; a changed vote counts once
  const pollN = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "📊 Lunch?", poll: { q: "Lunch?", a: ["Pizza", "Soup"], multi: false, end: null } }));
  const pollA = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "📊 Secret?", poll: { q: "Secret?", a: ["Yes", "No"], multi: false, end: null, anon: true } }));
  const ivoId = { uid: app.ID.uid, priv: app.ID.priv };
  const kIvo = await app.anonVoteKey(O.id, String(pollA.id), ivoId), kMal = await app.anonVoteKey(O.id, String(pollA.id), mallory);
  const kIvo2 = await app.anonVoteKey(O.id, String(pollN.id), ivoId);
  check("anonVoteKey: one key per person and poll, not the identity, unlinkable across polls", kIvo.uid !== app.ID.uid && kIvo.uid !== kMal.uid && kIvo2.uid !== kIvo.uid
    && (await app.anonVoteKey(O.id, String(pollA.id), { uid: "other cache key", priv: app.ID.priv })).uid === kIvo.uid);
  const anonSays = (k, body) => app.signEvent(ivoS, lobby, body, k);
  const av = (ref, answers) => ({ k: "vote", ref: String(ref), answers, an: 1 });
  const ivoAnon = await anonSays(kIvo, av(pollA.id, [0]));
  check("an anonymous vote checks out with app.js's verifyEvent and carries no name", (await app.verifyEvent(verState(O.id), { id: 1, room: lobby, created_at: new Date(Date.now() + app.CLOCK.off).toISOString() }, ivoAnon)).ok === true
    && !("n" in ivoAnon) && !("lme" in ivoAnon) && ivoAnon.s === kIvo.uid && !JSON.stringify(ivoAnon).includes(app.ID.uid));
  await seal(lobby, await ivoSays(lobby, { k: "vote", ref: String(pollN.id), answers: [0] }));
  await seal(lobby, await ivoSays(lobby, { k: "vote", ref: String(pollN.id), answers: [1], n: "Ivo" }, mallory)); // (her app says that she is Ivo)
  await seal(lobby, await anonSays(kMal, av(pollN.id, [0]))); // anonymous vote in a normal poll: ignored
  await seal(lobby, ivoAnon);
  await seal(lobby, await anonSays(kMal, av(pollA.id, [1])));
  await seal(lobby, await anonSays(kMal, av(pollA.id, [0]))); // Mallory changes her vote
  await seal(lobby, await ivoSays(lobby, { k: "vote", ref: String(pollA.id), answers: [1] })); // named vote (an old app): not counted here
  await seal(lobby, { ...(await anonSays(kIvo, av(pollA.id, [0]))), answers: [1] }); // tampered
  await seal(lobby, { k: "vote", ref: String(pollA.id), answers: [1], an: 1, s: "unsignedVoter01xxxxxxx" }); // unsigned
  await new Promise((ok) => setTimeout(ok, 2100));
  r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 10 });
  const pn = r.data?.messages?.find((m) => m.id === String(pollN.id))?.poll, pa = r.data?.messages?.find((m) => m.id === String(pollA.id))?.poll;
  check("hive_read: a normal poll with counts and voters' names (those the server knows)", pn && !pn.anonymous && pn.total_votes === 2 && pn.answers.map((x) => `${x.text}:${x.votes}:${x.percent}:${x.by.join("+")}`).join() === "Pizza:1:50:Ivo,Soup:1:50:Mallory", pn);
  check("hive_read: an anonymous poll counts only valid anonymous votes, latest per key", pa?.anonymous === true && pa.total_votes === 2 && pa.answers.map((x) => x.votes).join() === "2,0" && pa.answers[0].percent === 100, pa);
  const paJson = JSON.stringify(pa || {});
  check("hive_read: no names or ids in an anonymous poll", pa && pa.answers.every((x) => !("by" in x) && !("mine" in x)) && !/Ivo|Mallory/.test(paJson)
    && ![app.ID.uid, mallory.uid, kIvo.uid, kMal.uid].some((u) => paJson.includes(u)), paJson);
  await mcp.call("hive_delete", { server: "Owned Hive", channel: "lobby", message_id: longId });
  const plainLong = '"quoted" \\path\\\n'.repeat(700).slice(0, 9500);
  r = await mcp.call("hive_send", { server: "Owned Hive", channel: "bots", text: plainLong });
  lins = lastInsert(); lbody = JSON.parse(lins.ct);
  const unz = await app.plainUnzip({ ...lbody });
  check("plain channel: long text as {z}, ch visible, the app inflates and verifies it", !r.isError && typeof lbody.t === "object" && lbody.ch === "bots" && unz.t === plainLong && (await app.verifyRow(verState(O.id), db.insertRows.at(-1), unz)).ok === true, r.text);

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
  // ---- send later: at (deliver-at, signed) on a message row; hidden from others until then, placed at it ----
  {
    const back = (row, ms) => { row.created_at = isoAt(Date.parse(row.created_at) - ms); };
    const laterIvo = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "LATER from Ivo", at: DB_NOW() + 120e3 }));
    const dueAt = DB_NOW() - 30e3, dueIvo = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "DUE scheduled", at: dueAt }));
    back(dueIvo, 90e3); // posted 90 s ago for 30 s ago: due, placed at its time
    const after = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "posted after it" }));
    back(after, 60e3); // posted before the scheduled one's time
    const silly = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "AT far too late", at: DB_NOW() + 40 * 86400e3 })); // over 30 days: the field is ignored
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    const ms = r.data?.messages || [], due = ms.find((m) => m.id === String(dueIvo.id));
    check("send later: someone else's not-due message isn't returned", !r.text.includes("LATER from Ivo"), r.text.slice(0, 300));
    check("send later: a due one shows at its time (after a message posted later), its timer counts from then",
      !!due && ms.indexOf(due) > ms.findIndex((m) => m.id === String(after.id)) && Date.parse(due.time) === dueAt && Math.abs(Date.parse(due.disappears_at) - (Date.parse(due.time) + 3600e3)) < 5 && !due.scheduled_for, [due, dueAt]);
    check("send later: an at more than 30 days after the row is ignored (shown now)", ms.some((m) => m.id === String(silly.id) && !m.scheduled_for), r.text.slice(-300));
    let n2 = db.inserts.length;
    r = await mcp.call("hive_react", { server: "Owned Hive", channel: "lobby", message_id: String(laterIvo.id), emoji: "👍" });
    check("send later: reacting to someone's not-due message is refused (no such message yet), nothing written", r.isError === true && /No message/.test(r.text) && db.inserts.length === n2, r.text);
    r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "too soon", send_at: new Date(DB_NOW() + 20e3).toISOString() });
    const r2 = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "too far", send_at: new Date(DB_NOW() + 31 * 86400e3).toISOString() });
    const r3 = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "timer too far", send_at: new Date(DB_NOW() + 30 * 86400e3 - 600e3).toISOString() });
    const r4 = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "bad", send_at: "next tuesday-ish" });
    check("hive_send send_at: under a minute, over 30 days, timer past 30 days, not a time -> isError, nothing written",
      r.isError && r2.isError && r3.isError && /30 days/.test(r3.text) && r4.isError && db.inserts.length === n2, [r.text, r2.text, r3.text, r4.text]);
    const sendAt = DB_NOW() + 5 * 60e3;
    r = await mcp.call("hive_send", { server: "Owned Hive", channel: "lobby", text: "scheduled by Claude", send_at: new Date(sendAt).toISOString() });
    body = await openInsert(lastInsert());
    const schedId = r.data?.id;
    check("hive_send send_at: at in the signed payload, ts = posting time (verifies), exp and expires_at from at, scheduled_for",
      !r.isError && body.at === sendAt && Math.abs(body.ts - Date.parse(db.insertRows.at(-1).created_at)) < 5000 && body.exp === sendAt + 3600e3
      && Date.parse(lastInsert().expires_at) === body.exp && r.data.scheduled_for === new Date(sendAt).toISOString() && (await app.verifyRow(ov, db.insertRows.at(-1), body)).ok === true, [r.text, body]);
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    const mineS = r.data?.messages?.find((m) => m.id === schedId);
    check("hive_read: my own scheduled message shows, mine, with scheduled_for (and time = that)", mineS?.mine === true && mineS.scheduled_for === new Date(sendAt).toISOString() && mineS.time === mineS.scheduled_for, mineS);
    r = await mcp.call("hive_delete", { server: "Owned Hive", channel: "lobby", message_id: schedId });
    const r5 = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    check("hive_delete cancels my scheduled message", !r.isError && !r5.data?.messages?.some((m) => m.id === schedId), r5.text.slice(-300));
    // hive_wait_for_messages: a scheduled message comes when it's due, not when it's posted
    const t0 = Date.now();
    setTimeout(async () => { await seal(lobby, await ivoSays(lobby, { k: "msg", t: "wait for me", at: DB_NOW() + 2500 })); }, 300);
    r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "lobby", timeout_seconds: 10 });
    const w = r.data?.messages?.[0];
    check("hive_wait_for_messages: a scheduled message comes once it's due, with its time", r.data?.messages?.length === 1 && w.text === "wait for me" && Date.now() - t0 >= 2500 && !!w.disappears_at, [r.text, Date.now() - t0]);
    const cancelled = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "CANCELLED later", at: DB_NOW() + 2000 }));
    await seal(lobby, await ivoSays(lobby, { k: "del", ref: String(cancelled.id) }));
    r = await mcp.call("hive_wait_for_messages", { server: "Owned Hive", channel: "lobby", timeout_seconds: 4 });
    check("hive_wait_for_messages: a scheduled message deleted before its time never comes", !r.text.includes("CANCELLED"), r.text);
  }
  // ---- view-once mode: the setting, seen rows, gone once seen, reading counts as seeing ----
  const backdate = (row, ms) => { row.created_at = isoAt(Date.parse(row.created_at) - ms); }; // "that was a while ago"
  await ometa({ k: "server-setting", key: "viewonce", value: "on", grace: 10, max: 86400 });
  await ometa({ k: "server-setting", key: "viewonce", value: "off" }, { who: mallory }); // no Manage server: ignored
  const voA = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "VO first", exp: DB_NOW() + 86400e3 }));
  const voOld = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "VO from an old app" })); // no exp: created_at + max (and the channel timer)
  await new Promise((ok) => setTimeout(ok, 2100));
  n1 = db.inserts.length;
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

  // ---- view-once attachments: {k:"msg", vf:[file]}; opened rows {k:"seen", ids, o: 1} ----
  {
    const vfMeta = async (name, type, bytes) => {
      const p = `${O.id}/${app.b64u(crypto.getRandomValues(new Uint8Array(18)))}`;
      const { iv, data } = await app.encryptFile({ key: O.key }, p, new Uint8Array(bytes));
      db.files.set(p, Buffer.from(data));
      return { p, iv, name, type, size: bytes.length, w: 1, h: 1 };
    };
    const vexp = DB_NOW() + 7 * 86400e3;
    const vPhoto = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "", vf: [await vfMeta("secret-beach.png", "image/png", PNG)], exp: vexp }));
    const vCap = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "caption stays", vf: [await vfMeta("a.png", "image/png", PNG), await vfMeta("b.png", "image/png", PNG)], exp: vexp }));
    const g0 = db.fileGets;
    n1 = db.inserts.length;
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    const vp = r.data?.messages?.find((m) => m.id === String(vPhoto.id)), vc = r.data?.messages?.find((m) => m.id === String(vCap.id));
    check("view-once attachment: hive_read says what it is (view_once_attachment, \"[view-once photo: …]\"), no attachments, no file name; the channel's 1-hour timer beats the 7 days",
      vp?.view_once_attachment?.what === "view-once photo" && vp.view_once_attachment.count === 1 && vp.view_once_attachment.opened_by.length === 0 && /^\[view-once photo: /.test(vp.text)
      && !vp.attachments && !r.text.includes("secret-beach") && Math.abs(Date.parse(vp.disappears_at) - (Date.parse(vPhoto.created_at) + 3600e3)) < 5000, vp);
    check("view-once attachment: a caption is kept, two photos say so", vc?.text?.startsWith("caption stays\n[view-once 2 photos") && vc.view_once_attachment.count === 2, vc);
    check("view-once attachment: reading it downloads nothing and posts nothing", db.fileGets === g0 && db.inserts.length === n1, [db.fileGets - g0, db.inserts.length - n1]);
    r = await mcp.call("hive_get_attachment", { server: "Owned Hive", channel: "lobby", message_id: String(vPhoto.id) });
    check("view-once attachment: hive_get_attachment refuses it, downloads nothing", r.isError === true && /view-once photo/.test(r.text) && /only be opened once/.test(r.text) && db.fileGets === g0, r.text);
    r = await mcp.call("hive_search", { server: "Owned Hive", channel: "lobby", query: "secret-beach" });
    check("view-once attachment: its file name isn't searchable", r.data?.total_matches === 0, r.text);
    // who opened it: only signed opened rows count; a plain seen row isn't an opening; the MCP (a bot) doesn't have to
    const forgedO = addRow({ server: O.id, room: lobby, ...(await app.seal(O.key, lobby, { k: "seen", ids: [Number(vPhoto.id)], o: 1, n: "Mallory", s: mallory.uid })) });
    await seal(lobby, await ivoSays(lobby, { k: "seen", ids: [Number(vPhoto.id)], exp: vexp }, mallory));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    check("view-once attachment: an unsigned opened row and a plain seen row don't count as opened", r.data?.messages?.find((m) => m.id === String(vPhoto.id))?.view_once_attachment?.opened_by?.length === 0, r.text.slice(-400));
    const opened = await seal(lobby, await ivoSays(lobby, { k: "seen", ids: [Number(vPhoto.id)], exp: vexp, o: 1 }, mallory));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    const vo2 = r.data?.messages?.find((m) => m.id === String(vPhoto.id));
    check("view-once attachment: Mallory's signed opened row -> opened_by Mallory; everyone (bots aside) opened it -> gone 30 s later",
      vo2?.view_once_attachment?.opened_by?.join() === "Mallory" && Math.abs(Date.parse(vo2.disappears_at) - (Date.parse(opened.created_at) + 30e3)) < 50, vo2);
    backdate(opened, 40e3);
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    check("view-once attachment: 30 s after the last opening it isn't returned anymore", !r.isError && !r.data?.messages?.some((m) => m.id === String(vPhoto.id)) && r.data.messages.some((m) => m.id === String(vCap.id)), r.text.slice(-400));
    backdate(opened, -40e3);
    void forgedO;
    // in a server with view-once mode on, reading a view-once attachment still posts no seen row
    await ometa({ k: "server-setting", key: "viewonce", value: "on", grace: 10, max: 86400 });
    await new Promise((ok) => setTimeout(ok, 2100));
    const vBots = addRow({ server: O.id, room: bots, iv: "plaintext", ct: JSON.stringify(await ivoSays(bots, { k: "msg", t: "", vf: [{ p: `${O.id}/plainVofFile01`, name: "p.png", type: "image/png", size: 10 }], exp: DB_NOW() + 86400e3 })) });
    n1 = db.inserts.length;
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "bots" });
    const vb = r.data?.messages?.find((m) => m.id === String(vBots.id));
    check("view-once attachment in a view-once-mode server: no seen row for it, fallback = the mode's 1 day", vb?.view_once_attachment?.what === "view-once photo" && !vb.view_once && db.inserts.length === n1
      && Math.abs(Date.parse(vb.disappears_at) - (Date.parse(vBots.created_at) + 86400e3)) < 5000, [vb, db.inserts.length - n1]);
    await ometa({ k: "server-setting", key: "viewonce", value: "off" });
    // vf needs Attach files, like f
    await ometa({ k: "role", rid: "everyone", perms: mine.P.SEND | mine.P.REACT | mine.P.CREATE_INVITE | mine.P.VIEW_CHANNEL | mine.P.CHANGE_NICKNAME, pv: 1, pn: 1 });
    const noAtt = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "VF without attach", vf: [await vfMeta("x.png", "image/png", PNG)] }, mallory));
    const noAttTxt = await seal(lobby, await ivoSays(lobby, { k: "msg", t: "text is fine" }, mallory));
    await ometa({ k: "role", rid: "everyone", perms: mine.P.SEND | mine.P.REACT | mine.P.ATTACH | mine.P.CREATE_INVITE | mine.P.VIEW_CHANNEL | mine.P.CHANGE_NICKNAME, pv: 1, pn: 1 });
    await new Promise((ok) => setTimeout(ok, 2100));
    r = await mcp.call("hive_read", { server: "Owned Hive", channel: "lobby", limit: 50 });
    check("view-once attachment: needs Attach files (a message with vf from someone without it is ignored)", !r.data?.messages?.some((m) => m.id === String(noAtt.id)) && r.data.messages.some((m) => m.id === String(noAttTxt.id)), r.text.slice(-400));
    check("view-once attachment: vofKinds / vofText", mine.vofText(mine.vofKinds([{ type: "video/mp4", name: "a" }])) === "view-once video" && mine.vofText(mine.vofKinds([{ type: "image/png", name: "a" }, { type: "text/plain", name: "b.txt" }])) === "view-once 2 files");
  }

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

  // checklists in hive_read (a channel of their own, so the counts above stay as they are): Ivo's checklist (made with
  // app.js's clText), his tick and his added item count; Bob's add on the closed list doesn't, his tick on Ivo's item does
  {
    const LISTS = "listsChan001", listsRoom = await D.roomFor(LISTS);
    await meta({ k: "channel", id: LISTS, name: "lists" });
    const cl = { t: "Groceries", i: ["Bread", "Eggs", "Tea"], open: false };
    const clMsg = await post(listsRoom, { k: "msg", t: appCl.clText(cl), cl, n: "Ivo", s: IVO });
    const ref = String(clMsg.id);
    await post(listsRoom, { k: "check", ref, i: "0", on: true, n: "Ivo", s: IVO });
    await post(listsRoom, { k: "check", ref, add: ["Bob's beer"], n: "Bob", s: "bobSender01" });
    const added = await post(listsRoom, { k: "check", ref, add: ["Milk"], n: "Ivo", s: IVO });
    await post(listsRoom, { k: "check", ref, i: added.id + ".0", on: true, n: "Bob", s: "bobSender01" });
    await post(listsRoom, { k: "check", ref, i: "2", on: true, n: "Bob", s: "bobSender01" });
    await post(listsRoom, { k: "check", ref, i: "2", on: false, n: "Ivo", s: IVO });
    await new Promise((ok) => setTimeout(ok, 2100)); // the MCP re-reads the settings log at most every 2 s
    const lr = await mcp.call("hive_read", { server: "Test Hive", channel: "lists" });
    const lm = lr.data?.messages?.find((m) => m.id === ref), c = lm?.checklist;
    check("hive_read: a checklist comes with its items as they are now (ticks, who, added items), the text says the same",
      !lr.isError && c?.title === "Groceries" && c.others_can_add === false && c.total === 4 && c.done === 2
        && c.items.map((x) => x.text).join() === "Bread,Eggs,Tea,Milk" && c.items[0].by === "Ivo" && c.items[3].by === "Bob" && c.items[3].added_by === "Ivo" && c.items[3].key === added.id + ".0"
        && !c.items[2].done && !("by" in c.items[2]) && lm.text === "☑️ Groceries\n✅ Bread\n☐ Eggs\n☐ Tea\n✅ Milk" && lr.data.messages.length === 1, lr.text);
  }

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
    const p = startMcp({ HIVE_MCP_CONFIG: rCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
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
}

// ---------- 2c. protected servers ----------
// The app's side is made with app.js's own functions (deriveServer, signEvent, seal, makeWraps, writeToken,
// skidOf, kidOf, inviteKeys, lobbyKeys, layerOf), following createServer / rotateKey / createInvite /
// grantJoin / ckRotate step by step; the fake database plays setup-servers.sql (hive_post's write gate).
section("2c. protected servers: invite join, keys, rotation, kick, knock, private channels, issues, claude-channel");
{
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const META_WAIT = 2100; // the MCP re-reads the settings log at most every 2 s
  const DB_NOW = () => Date.now() + db.skew;
  const person = async (name) => { const A = loadAppFunctions(); await A.loadIdentity(); A.CLOCK.off = SKEW; return { A, name, uid: A.ID.uid, ek: A.ID.ek, lme: ("lme" + name + "xxxxxxxx").slice(0, 12) }; };
  const ivo = await person("Ivo"), bob = await person("Bob"), carol = await person("Carol");
  const A = ivo.A, rb = (n = 32) => A.b64u(crypto.getRandomValues(new Uint8Array(n)));
  // createServer(name, true): registered at version 0, genesis + protect (the owner's manage/owner tokens)
  let sim = { secret: rb(), K: {}, M: {}, O: rb(), epoch: 0, CK: new Map() }; // let: the layout test switches to a second server for a while
  Object.assign(sim, await A.deriveServer(sim.secret));
  sim.M[0] = rb();
  sim.keyOf = async (e) => (e === 0 ? sim.key : A.aesKey(A.unb64u(sim.K[e])));
  sim.wt = (e) => A.writeToken({ wt0: sim.wt0, wtc: new Map(), ks: { k: sim.K } }, e);
  fakeRpc("hive_server_register", { p_proof: sim.proof, p_epoch: 0, p_write_hash: sha(sim.wt0), p_manage_hash: sha(sim.M[0]), p_owner_hash: sha(sim.O), p_knock_room: sim.knockRoom, p_knock_hash: sha(sim.knockToken) });
  const ckByRoom = new Map(); // room -> channel id (private channels)
  const sealFor = async (room, obj, layer = null) => { // sealRow
    if (layer === "plain") return { iv: "plaintext", ct: JSON.stringify(obj) };
    if (layer === "x") { const r = await A.seal(sim.kx, room, obj); return { iv: "x:" + r.iv, ct: r.ct }; }
    if (layer && layer.c) { const ck = sim.CK.get(layer.c).at(-1), r = await A.seal(await A.aesKey(A.unb64u(ck.k)), room, obj); return { iv: "c" + ck.v + ":" + r.iv, ct: r.ct }; }
    if (layer && layer.key) { const r = await A.seal(layer.key, room, obj); return { iv: "e" + layer.e + ":" + r.iv, ct: r.ct }; }
    const e = layer && Number.isInteger(layer.e) ? layer.e : sim.epoch, r = await A.seal(await sim.keyOf(e), room, obj);
    return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
  };
  const gatePost = async (room, sealed, token = null) => fakeRpc("hive_post", { p_server: sim.pid, p_room: room, p_iv: sealed.iv, p_ct: sealed.ct, p_token: token || await sim.wt(sim.epoch) });
  const say = async (who, room, body, layer = null, opts = {}) => {
    const signed = opts.unsigned ? { ...body, n: who.name, s: who.uid } : await who.A.signEvent({ id: sim.id, lme: who.lme }, room, { ...body, n: who.name });
    const sealed = await sealFor(room, signed, layer);
    return opts.direct ? addRow({ server: opts.direct, room, ...sealed }) : gatePost(room, sealed, opts.token);
  };
  const gov = (who, obj, layer = null, opts = {}) => say(who, sim.metaRoom, { ...obj, by: who.lme }, layer ?? (obj.k === "keys" || obj.k === "protect" ? "x" : null), opts);
  const keyEv = async (who, first, e, list, opts = {}) => { const { epk, w } = await who.A.makeWraps(sim.pid, list); return gov(who, { ...first, e, epk, w }, "x", opts); };
  const rotate = async (who, members) => { // rotateKey: the database first, then a wrap for everyone who stays
    const cur = sim.epoch, e = cur + 1, K = rb(), M = rb(), kid = await A.skidOf(K);
    sim.K[e] = K; sim.M[e] = M;
    fakeRpc("hive_server_rotate", { p_server: sim.pid, p_auth: sim.M[cur], p_epoch: e, p_write_hash: sha(await sim.wt(e)), p_manage_hash: sha(M) });
    sim.epoch = e;
    const prev = e >= 2 ? await A.seal(await sim.keyOf(e), "hive/prev|" + sim.id + "|" + e, { k: sim.K[cur] }) : null;
    await keyEv(who, { k: "keys", rot: true, kid, ...(prev ? { prev } : {}) }, e, members.map((m) => ({ u: m.uid, ek: m.ek, x: { e, k: K } })));
  };
  const chanKey = async (chId, members) => { // ckRotate: a private channel's own key, version v
    const k = rb(), list = sim.CK.get(chId) || [], v = list.length + 1, kid = await A.kidOf(k);
    list.push({ v, kid, k }); sim.CK.set(chId, list);
    const { epk, w } = await ivo.A.makeWraps(sim.pid + "|ch|" + chId, members.map((m) => ({ u: m.uid, ek: m.ek, x: { v, k } })));
    await gov(ivo, { k: "chan-keys", id: chId, cv: v, kid, epk, w, rot: true });
  };
  const invite = async (who) => { // createInvite
    const I = crypto.getRandomValues(new Uint8Array(32)), G = crypto.getRandomValues(new Uint8Array(32));
    const ik = await A.inviteKeys(I), lob = await A.lobbyKeys(G);
    const blob = await A.seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: sim.pid, g: A.b64u(G), n: "Prot Hive", o: ivo.uid });
    fakeRpc("hive_invite_create", { p_server: sim.pid, p_token: await sim.wt(sim.epoch), p_id: ik.id, p_iv: blob.iv, p_ct: blob.ct, p_lobby_room: lob.room, p_lobby_hash: sha(lob.token), p_revoke_hash: sha(ik.revoke), p_expires_in: null, p_max_uses: null });
    await gov(who, { k: "invite", id: ik.id, i: A.b64u(I), g: A.b64u(G), exp: null, max: null });
    return { link: "https://1vogada.github.io/hive/#i." + A.b64u(I), id: ik.id, lob };
  };
  const answered = new Set();
  const letIn = async (who, inv, ms = 10000) => { // a member's app answers the join request (lobbyRow + grantJoin)
    const end = Date.now() + ms;
    while (Date.now() < end) {
      for (const row of db.rows.filter((x) => x.room === inv.lob.room && x.server === sim.pid && !answered.has(x.id))) {
        let p;
        try { p = await who.A.unseal(inv.lob.key, row.room, row.iv, row.ct); } catch { continue; }
        if (!p || p.k !== "join" || p.inv !== inv.id || !/^[A-Za-z0-9_-]{87}$/.test(p.ek || "")) continue;
        const v = await who.A.verifyEvent({ id: sim.pid, verCache: new Map(), nonces: new Map() }, row, p);
        if (!v.ok) continue;
        answered.add(row.id);
        const e = sim.epoch;
        await keyEv(who, { k: "keys", admit: { u: v.uid, inv: inv.id, req: String(row.id) } }, e, [{ u: v.uid, ek: p.ek, x: { e, ...(e ? { k: sim.K[e] } : {}) } }]);
        const gw = await who.A.makeWraps(sim.pid, [{ u: v.uid, ek: p.ek, x: { s: sim.secret } }]);
        const body = await who.A.signEvent({ id: sim.pid, lme: null }, inv.lob.room, { k: "grant", req: String(row.id), u: v.uid, epk: gw.epk, w: gw.w, n: who.name });
        await gatePost(inv.lob.room, await who.A.seal(inv.lob.key, inv.lob.room, body));
        return { uid: v.uid, ek: p.ek, name: p.name };
      }
      await sleep(100);
    }
    return null;
  };
  const vs = () => ({ id: sim.id, verCache: new Map(), nonces: new Map() });
  const openP = async (ins) => { // an insert of the MCP, opened the app's way
    if (ins.iv === "plaintext") return A.plainUnzip(JSON.parse(ins.ct));
    const l = A.layerOf(ins.iv);
    const key = l.L === "x" ? sim.kx : l.L === "c" ? await A.aesKey(A.unb64u(sim.CK.get(ckByRoom.get(ins.room)).find((x) => x.v === l.cv).k)) : await sim.keyOf(l.L);
    return A.unseal(key, ins.room, l.iv, ins.ct);
  };
  const lastRow = () => db.insertRows.at(-1);

  await gov(ivo, { k: "genesis", name: "Prot Hive" });
  await keyEv(ivo, { k: "protect", pid: sim.pid }, 0, [{ u: ivo.uid, ek: ivo.ek, x: { e: 0, m: sim.M[0], o: sim.O } }]);
  await gov(ivo, { k: "server", name: "Prot Hive" });
  const GENP = "protGeneral1", PLAINP = "protClaude01", NEWS = "protNews0001", IMPR = "protImprove1", PRIV = "protSecret01", HID = "protHidden01";
  // ai: "members": AI + users, so the MCP (an AI member) may read and post there; without it a protected server's
  // channel is user only (AI modes, tested below with #people)
  for (const [id, name, extra] of [[GENP, "general"], [PLAINP, "claude", { plain: true }], [NEWS, "news", { ann: true }], [IMPR, "improvements"]]) await gov(ivo, { k: "channel", id, name, ...(extra || {}), ...(extra && extra.plain ? {} : { ai: "members" }) });
  await gov(ivo, { k: "channel-settings", id: IMPR, issues: true });
  for (const p of [ivo, bob, carol]) await gov(p, { k: "member", name: p.name, ek: p.ek });
  const room = {};
  for (const id of [GENP, PLAINP, NEWS, IMPR, PRIV, HID]) room[id] = await sim.roomFor(id);
  ckByRoom.set(room[PRIV], PRIV); ckByRoom.set(room[HID], HID);
  await say(ivo, room[GENP], { k: "msg", t: "from version 0" });
  await rotate(ivo, [ivo, bob, carol]); // "Reset server key": version 1
  const e1 = await say(ivo, room[GENP], { k: "msg", t: "from version 1" });

  const pCfg = join(tmp, "prot.json");
  writeFileSync(pCfg, JSON.stringify({ name: "Claude", servers: [] }));
  const pm = startMcp({ HIVE_MCP_CONFIG: pCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
  const cli = (args, env) => new Promise((ok) => execFile(process.execPath, [join(here, "..", "tools", "claude-channel.mjs"), ...args],
    { env: { ...process.env, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, ...env }, timeout: 30000 }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));
  try {
    await pm.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    pm.write({ jsonrpc: "2.0", method: "notifications/initialized" });

    // ---- an old secret link doesn't let a newcomer in once the key changed
    let r = await pm.call("hive_add_server", { invite_link: "https://1vogada.github.io/hive/#" + sim.secret });
    check("secret link of a protected server whose key changed: refused for a newcomer, nothing saved", r.isError === true && /invite link/.test(r.text) && !JSON.parse(readFileSync(pCfg, "utf8")).servers.length, r.text);

    // ---- join with an invite: request in the lobby, a member's app lets it in
    let inv = await invite(ivo);
    const n0 = db.inserts.length;
    const joining = letIn(ivo, inv);
    r = await pm.call("hive_add_server", { invite_link: inv.link, wait_seconds: 15 }, { timeout: 40000 });
    const asked = await joining;
    let cfg = JSON.parse(readFileSync(pCfg, "utf8"));
    const PME = await uidOfJwk(cfg.identity.pub);
    const PEK = cfg.identity.epub && A.b64u(new Uint8Array(await crypto.subtle.exportKey("raw", await crypto.subtle.importKey("jwk", cfg.identity.epub, { name: "ECDH", namedCurve: "P-256" }, true, []))));
    const mcpP = { uid: PME, ek: PEK };
    check("config: an ECDH key pair (epriv/epub JWK) next to the signing key", !!PEK && !!cfg.identity.epriv?.d && !cfg.identity.epub.d && !!cfg.identity.priv?.d);
    check("join request: signed by the MCP with its ECDH key, in the invite's lobby, through hive_post with the lobby token", asked?.uid === PME && asked.ek === PEK && asked.name === "Claude"
      && db.rpcs.some((x) => x.fn === "hive_post" && x.args.p_room === inv.lob.room && x.args.p_token !== undefined && sha(x.args.p_token) === db.invites[inv.id].lobby_hash), asked);
    check("hive_add_server(#i. invite): let in, the secret saved (not the invite), protected at version 1, no pending join left", r.data?.added === true && r.data.server === "Prot Hive" && r.data.protected === true && r.data.key_version === 1
      && cfg.servers.length === 1 && A.secretFrom(cfg.servers[0]) === sim.secret && !(cfg.pendingJoins || []).length && r.data.channels.join() === "#general,#claude,#news,#improvements" && !r.data.cannot_post, r.text);
    check("no secret, invite or key in the tool output", !r.text.includes(sim.secret) && !r.text.includes(inv.link.split("#i.")[1]));
    const memIns = db.inserts.slice(n0).find((x) => x.room === sim.metaRoom), memBody = memIns && await openP(memIns);
    check("right after joining: signed roster entry {k:member, bot, ek} through hive_post, sealed with version 1, valid for app.js", memIns?.server === sim.pid && memIns.via === "hive_post" && memIns.iv.startsWith("e1:")
      && memBody?.k === "member" && memBody.ek === PEK && memBody.bot === true && (await A.verifyRow(vs(), db.insertRows[db.inserts.indexOf(memIns)], memBody)).uid === PME, memBody);

    // ---- reading: both key versions; junk under the old id, unsigned rows: dropped
    await say(bob, room[GENP], { k: "msg", t: "SNEAKY under the old id" }, null, { direct: sim.id });
    await say(carol, room[GENP], { k: "msg", t: "UNSIGNED in an owned server" }, null, { unsigned: true });
    r = await pm.call("hive_read", { channel: "general" });
    check("hive_read: messages of version 0 (the secret's key) and 1 (from the grant); old-id and unsigned rows dropped", r.data?.messages?.map((m) => m.text).join() === "from version 0,from version 1" && r.data.owned === true && !r.data.unreadable_rows, r.text);

    // ---- posting through the gate
    r = await pm.call("hive_send", { channel: "general", text: "hello protected 🐝", reply_to: String(e1.id) });
    let ins = db.inserts.at(-1), body = await openP(ins);
    check("hive_send: through hive_post under the pid (not a direct insert), sealed with version 1, signed, valid for app.js", !r.isError && r.data.sent === true && ins.via === "hive_post" && ins.server === sim.pid && ins.iv.startsWith("e1:")
      && body.t === "hello protected 🐝" && body.re === String(e1.id) && (await A.verifyRow(vs(), lastRow(), body)).uid === PME, [r.text, ins.iv]);
    const sentP = r.data?.id;
    r = await pm.call("hive_react", { channel: "general", message_id: String(e1.id), emoji: "✅" });
    body = await openP(db.inserts.at(-1));
    check("hive_react ✅ through hive_post", !r.isError && db.inserts.at(-1).via === "hive_post" && body.k === "react" && body.e === "✅" && body.ref === String(e1.id) && body.s === PME, r.text);
    r = await pm.call("hive_edit", { channel: "general", message_id: sentP, text: "hello protected (edited)" });
    check("hive_edit through hive_post", !r.isError && db.inserts.at(-1).via === "hive_post" && (await openP(db.inserts.at(-1))).k === "edit", r.text);
    r = await pm.call("hive_send", { channel: "claude", text: "plain in a protected server" });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("Claude channel of a protected server: plaintext row through hive_post, signed (server id) for app.js", !r.isError && ins.iv === "plaintext" && ins.server === sim.pid && ins.via === "hive_post" && body.ch === "claude" && (await A.verifyRow(vs(), lastRow(), body)).ok, r.text);
    r = await pm.call("hive_send", { channel: "general", text: "short-lived", disappear_after_seconds: 300 });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("disappearing message: through hive_post2 with expires_at = its exp", !r.isError && ins.via === "hive_post2" && Date.parse(ins.expires_at) === body.exp && !r.data.note, r.text);
    db.noPost2 = true;
    r = await pm.call("hive_send", { channel: "general", text: "short-lived, no SQL", disappear_after_seconds: 300 });
    check("without hive_post2 (setup-disappearing.sql): hive_post, exp still signed, a note says so", !r.isError && db.inserts.at(-1).via === "hive_post" && !!(await openP(db.inserts.at(-1))).exp && /setup-disappearing/.test(r.data.note || ""), r.text);
    db.noPost2 = false;
    let nB = db.inserts.length;
    r = await pm.call("hive_send", { channel: "news", text: "may I?" });
    check("announcement channel: no Send there -> 'lacks permission', nothing written (no fake success)", r.isError === true && /lacks permission/.test(r.text) && /announcement/.test(r.text) && db.inserts.length === nB, r.text);
    setTimeout(() => say(ivo, room[GENP], { k: "msg", t: "waited for in a protected server" }), 400);
    r = await pm.call("hive_wait_for_messages", { timeout_seconds: 8 });
    check("hive_wait_for_messages server-wide sees rows under the pid", r.data?.messages?.some((m) => m.text === "waited for in a protected server"), r.text);

    // ---- a kick: version 2 for everyone else (the MCP included); the kicked member is out
    await gov(ivo, { k: "kick", uid: bob.uid });
    await rotate(ivo, [ivo, carol, mcpP]);
    await say(ivo, room[GENP], { k: "msg", t: "from version 2" });
    let refused = "";
    try { await say(bob, room[GENP], { k: "msg", t: "bob after the kick" }, { e: 1 }, { token: await sim.wt(1) }); } catch (e) { refused = e.hint; }
    check("the database refuses the kicked member's old write token", refused === "hive-stale");
    await say(bob, room[GENP], { k: "msg", t: "BOB with the old key under the old id" }, { e: 1 }, { direct: sim.id });
    // forged key events (8 Nov audit): none of them may give the MCP a key
    const Kf = rb();
    await keyEv(carol, { k: "keys", rot: true, kid: await A.skidOf(Kf) }, 3, [{ u: PME, ek: PEK, x: { e: 3, k: Kf } }]); // no Kick/Ban/Manage server
    await keyEv(carol, { k: "keys" }, 2, [{ u: PME, ek: PEK, x: { e: 2, k: rb() } }]); // a grant of version 2 with another key: kid mismatch
    await keyEv(carol, { k: "keys" }, 2, [{ u: PME, ek: PEK, x: { e: 2, k: [sim.K[2]] } }]); // the right key in a list: it would take the place of the one that works
    await keyEv(ivo, { k: "keys", rot: true, kid: await A.skidOf(Kf) }, 3, [{ u: PME, ek: PEK, x: { e: 3, k: Kf } }], { direct: sim.id }); // not through the gate
    await say(carol, room[GENP], { k: "msg", t: "FORGED version 3" }, { e: 3, key: await A.aesKey(A.unb64u(Kf)) });
    await sleep(META_WAIT);
    r = await pm.call("hive_read", { channel: "general", limit: 50 });
    const texts = (r.data?.messages || []).map((m) => m.text);
    check("after the kick: version 2 read; the kicked member's old-key row and the forged-key row aren't shown", texts.includes("from version 2") && !texts.some((t) => /BOB|FORGED/.test(t)) && /1 row/.test(r.data.unreadable_rows || ""), r.text);
    r = await pm.call("hive_send", { channel: "general", text: "still here at version 2" });
    // bot presence: presenceFor in-process with this MCP's config (what tools/claude-bot.mjs does)
    const presIn = async () => {
      const keep = { c: process.env.HIVE_MCP_CONFIG, u: process.env.HIVE_SUPABASE_URL, k: process.env.HIVE_SUPABASE_KEY };
      Object.assign(process.env, { HIVE_MCP_CONFIG: pCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
      try { return await mine.presenceFor(null, { st: "online", cs: { t: "Answering @mentions" } }); }
      finally { for (const [k, v] of [["HIVE_MCP_CONFIG", keep.c], ["HIVE_SUPABASE_URL", keep.u], ["HIVE_SUPABASE_KEY", keep.k]]) if (v == null) delete process.env[k]; else process.env[k] = v; }
    };
    {
      const pf = await presIn(), l = pf.iv ? A.layerOf(pf.iv) : {};
      const pm2 = pf.iv && (await A.unseal(await sim.keyOf(2), "presence:" + sim.id, l.iv, pf.ct));
      check("presence in a protected server: sealed with the current key version (e2:), topic of the public id, signed by the MCP's identity",
        l.L === 2 && pf.topic === "hive:" + sim.id.slice(0, 24) && pm2 && pm2.s === PME && (await A.presenceSigOk(sim.id, pm2, Date.now())).ok, { ...pf, ct: undefined });
    }
    ins = db.inserts.at(-1);
    check("forged key events ignored: the MCP posts with the real version 2 (the database takes its token)", !r.isError && ins.iv.startsWith("e2:") && (await openP(ins)).t === "still here at version 2", r.text);
    r = await pm.call("hive_list_servers");
    check("hive_list_servers: protected, key version 2, may post", r.data?.servers?.[0]?.protected === true && r.data.servers[0].key_version === 2 && !r.data.servers[0].cannot_post && r.data.my_id === PME, r.text);

    // ---- private channels: their own keys
    await gov(ivo, { k: "channel", id: PRIV, name: "secret", ai: "members" });
    await gov(ivo, { k: "channel", id: HID, name: "hidden", ai: "members" });
    await gov(ivo, { k: "channel-perms", id: HID, t: "m", tid: PME, a: 0, d: 1 << 16 }); // the MCP may not see #hidden
    await chanKey(PRIV, [ivo, carol, mcpP]);
    await chanKey(HID, [ivo, carol]);
    await say(ivo, room[PRIV], { k: "msg", t: "private hello" }, { c: PRIV });
    await say(ivo, room[HID], { k: "msg", t: "HIDDEN hello" }, { c: HID });
    await say(carol, room[PRIV], { k: "msg", t: "SERVER KEY in a private channel" }); // after its first key: must use it
    const LOCK = "protLocked01"; // it may see this one, but nobody gave it the key
    room[LOCK] = await sim.roomFor(LOCK); ckByRoom.set(room[LOCK], LOCK);
    await gov(ivo, { k: "channel", id: LOCK, name: "locked", ai: "members" });
    await chanKey(LOCK, [ivo, carol]);
    await say(ivo, room[LOCK], { k: "msg", t: "LOCKED hello" }, { c: LOCK });
    await sleep(META_WAIT);
    r = await pm.call("hive_read", { channel: "secret" });
    check("private channel: read with its own key (c1:); a row sealed with the server key there is dropped", r.data?.messages?.map((m) => m.text).join() === "private hello", r.text);
    r = await pm.call("hive_send", { channel: "secret", text: "private reply" });
    ins = db.inserts.at(-1);
    check("private channel: hive_send seals with the channel's key (c1:), valid for app.js", !r.isError && ins.iv.startsWith("c1:") && (await A.verifyRow(vs(), lastRow(), await openP(ins))).uid === PME, r.text);
    r = await pm.call("hive_read", { channel: "locked" });
    check("a channel whose key it wasn't given: nothing readable, the rows counted as unreadable", r.data?.messages?.length === 0 && /1 row/.test(r.data.unreadable_rows || "") && !/LOCKED/.test(r.text), r.text);
    await gov(ivo, { k: "delete-channel", id: LOCK });
    r = await pm.call("hive_read", { channel: "hidden" });
    check("a channel it may not see: hive_read says so and gives nothing of it", r.isError === true && /can't see #hidden/.test(r.text) && !/HIDDEN/.test(r.text), r.text);
    nB = db.inserts.length;
    r = await pm.call("hive_send", { channel: "hidden", text: "hi?" });
    check("a channel it may not see: hive_send says so, nothing written", r.isError === true && /can't see #hidden/.test(r.text) && db.inserts.length === nB, r.text);
    r = await pm.call("hive_list_channels");
    const chs = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    check("hive_list_channels: issue mode, private channels and their key state", chs["#improvements"]?.issues === true && chs["#secret"]?.private === true && !chs["#secret"].no_key && !!chs["#hidden"]?.no_key && !!chs["#hidden"].hidden && !chs["#general"].issues, r.text);

    // ---- AI modes: a user-only channel (no ai setting: the default in a protected server). The app's ckRotate
    // wraps its key only to people who aren't AI members; the MCP posted bot: true in its roster entry.
    const PPL = "protPeople01";
    room[PPL] = await sim.roomFor(PPL); ckByRoom.set(room[PPL], PPL);
    await gov(ivo, { k: "channel", id: PPL, name: "people" });
    await chanKey(PPL, [ivo, carol]); // version 1, before the first message (ckDue: due at once for a user-only channel)
    await say(ivo, room[PPL], { k: "msg", t: "PEOPLE ONLY v1" }, { c: PPL });
    await say(carol, room[PPL], { k: "msg", t: "PEOPLE ONLY server key" }); // sealed with the server key after its first own key: dropped by every app
    await sleep(META_WAIT);
    r = await pm.call("hive_list_channels");
    const chs2 = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    check("AI modes: hive_list_channels says ai none / members / open", chs2["#people"]?.ai === "none" && chs2["#general"]?.ai === "members" && chs2["#claude"]?.ai === "open" && chs2["#secret"]?.ai === "members" && /User only/.test(chs2["#people"].ai_note || ""), r.text);
    nB = db.inserts.length;
    const refusedAll = [];
    for (const [tool, args] of [["hive_read", { channel: "people" }], ["hive_send", { channel: "people", text: "may I?" }], ["hive_search", { channel: "people", query: "PEOPLE" }],
      ["hive_react", { channel: "people", message_id: "1", emoji: "✅" }], ["hive_wait_for_messages", { channel: "people", timeout_seconds: 1 }], ["hive_issues", { channel: "people" }]]) {
      const x = await pm.call(tool, args);
      refusedAll.push(x.isError === true && /user-only channel/.test(x.text) && !x.text.includes("PEOPLE ONLY") ? "ok" : tool + ": " + x.text);
    }
    check("AI modes: every channel tool refuses a user-only channel with the reason, nothing written, nothing shown", refusedAll.every((x) => x === "ok") && db.inserts.length === nB, refusedAll);
    await pm.call("hive_wait_for_messages", { timeout_seconds: 1 }); // catch up first
    const posting = sleep(300).then(async () => { await say(ivo, room[PPL], { k: "msg", t: "PEOPLE ONLY while waiting" }, { c: PPL }); await say(ivo, room[GENP], { k: "msg", t: "general while waiting" }); });
    r = await pm.call("hive_wait_for_messages", { timeout_seconds: 8 });
    await posting;
    if (!r.data?.messages?.some((m) => m.text === "general while waiting")) { const r4 = await pm.call("hive_wait_for_messages", { timeout_seconds: 4 }); r = { ...r4, data: { messages: [...(r.data?.messages || []), ...(r4.data?.messages || [])] }, text: r.text + r4.text }; }
    check("AI modes: hive_wait_for_messages server-wide skips the user-only channel", r.data?.messages?.some((m) => m.text === "general while waiting") && !r.text.includes("PEOPLE ONLY"), r.text);
    // cryptographically: with everything the MCP has (its ECDH key, every server key version), nothing of #people opens
    {
      const me = await mine.loadIdentity(pCfg, { create: false, ecdh: true });
      const ctxP = sim.pid + "|ch|" + PPL, opened = [];
      for (const x of db.rows.filter((y) => y.room === sim.metaRoom && y.server === sim.pid)) {
        let p; try { const l = A.layerOf(x.iv); if (l.L === "x") continue; p = await A.unseal(await sim.keyOf(l.L), sim.metaRoom, l.iv, x.ct); } catch { continue; }
        if (p.k !== "chan-keys" || p.id !== PPL) continue;
        for (const w of p.w) { const got = await mine.unwrapFrom(me, ctxP, p.epk, w) || await mine.unwrapFrom(me, ctxP, p.epk, { ...w, u: PME }); if (got) opened.push(got); }
      }
      let readable = 0, rows = 0;
      for (const x of db.rows.filter((y) => y.room === room[PPL])) {
        const l = A.layerOf(x.iv);
        if (l.L !== "c") continue;
        rows++;
        for (let e = 0; e <= sim.epoch; e++) { try { await A.unseal(await sim.keyOf(e), x.room, l.iv, x.ct); readable++; } catch {} }
      }
      check("AI modes: the MCP's own ECDH key opens no wrap of #people's key, and no server key opens its rows", opened.length === 0 && rows === 2 && readable === 0, { opened: opened.length, rows, readable });
    }
    // an older app (no AI modes) grants the key to the MCP: every app of this version and the MCP refuse that event,
    // and the MCP still doesn't read the channel (even if it had absorbed the key, it drops it)
    {
      const ck = sim.CK.get(PPL).at(-1);
      const { epk, w } = await carol.A.makeWraps(sim.pid + "|ch|" + PPL, [{ u: PME, ek: PEK, x: { v: ck.v, k: ck.k } }]);
      await gov(carol, { k: "chan-keys", id: PPL, cv: ck.v, kid: ck.kid, epk, w });
      await sleep(META_WAIT);
      nB = db.inserts.length;
      r = await pm.call("hive_read", { channel: "people" });
      const r3 = await pm.call("hive_list_channels");
      const pc = (r3.data?.channels || []).find((c) => c.name === "#people");
      check("AI modes: an older app's grant to the AI member is refused, the MCP still refuses to read, nothing written", r.isError === true && /user-only/.test(r.text) && !r.text.includes("PEOPLE ONLY") && pc?.ai === "none" && db.inserts.length === nB, [r.text, pc]);
    }
    // the AI-mode rules (aiModeOf, aiShut, permsIn, ckAllowed, ckDue, botMarkWhy): the app's own, src/shared/, which the MCP runs too
    {
      check("AI modes: the MCP's rules (aiRules) are the app's (src/shared/governance.js, gov-rules.js, keys.js), not copies",
        Object.keys(mine.aiRules).length === 9 && Object.entries(mine.aiRules).every(([n, f]) => typeof f === "function" && f === SHARED[n]), Object.keys(mine.aiRules));
      const appAi = SHARED;
      const U = (c) => c.repeat(22), O = U("o"), H = U("h"), B = U("b"), M = U("m"), ADM = U("a");
      const mk = (o = {}) => ({ secured: true, prot: { pid: "x", at: 1 }, owner: O, roles: new Map([["everyone", { perms: (1 << 12) | (1 << 13) | (1 << 14) | (1 << 8) | (1 << 16) }], ["adminRole1", { perms: 1 }], ["kickRole01", { perms: 1 << 4 }]]),
        roleOrder: ["adminRole1", "kickRole01"], memberRoles: new Map([[ADM, ["adminRole1"]], [M, ["kickRole01"]]]), bans: new Map(), timeouts: new Map(), moved: new Map(),
        chans: new Map([["cPpl", { ow: { r: new Map(), m: new Map() } }], ["cAi", { ai: "members", ow: { r: new Map(), m: new Map() } }], ["cOpen", { plain: true, ow: { r: new Map(), m: new Map() } }]]),
        roster: new Map([O, H, B, M, ADM].map((u) => [u, { uid: u, left: false }])), botSelf: new Set([B]), botMark: new Map(), ckeys: new Map(), ...o });
      const cases = [
        ["user only, no key yet", mk()], ["legacy server", mk({ prot: null })], ["owner marked as AI", mk({ botMark: new Map([[O, ADM]]) })],
        ["admin bot", mk({ botSelf: new Set([ADM]) })], ["key v1 held by people only", mk({ ckeys: new Map([["cPpl", { vers: [{ v: 1, ai: "none" }], access: new Map([[O, 1], [H, 1]]) }]]) })],
        ["key v1 held by someone marked later", mk({ botMark: new Map([[H, O]]), ckeys: new Map([["cPpl", { vers: [{ v: 1, ai: "none" }], access: new Map([[O, 1], [H, 1]]) }]]) })],
        ["switched to AI + users after a user-only key", mk({ chans: new Map([["cPpl", { ai: "members", ow: { r: new Map(), m: new Map() } }]]), ckeys: new Map([["cPpl", { vers: [{ v: 1, ai: "none" }], access: new Map([[O, 1]]) }]]) })],
      ];
      const g0 = cases[0][1], g4 = cases[4][1], g5 = cases[5][1], g6 = cases[6][1], g2 = cases[2][1], gl = cases[1][1];
      check("AI modes (app.js rules): user only: a bot gets no key and no View channel, a person does; AI + users and open: the bot may",
        appAi.aiModeOf(g0, "cPpl") === "none" && !appAi.ckAllowed(g0, B, "cPpl") && appAi.ckAllowed(g0, H, "cPpl") && !(appAi.permsIn(g0, B, "cPpl") & (1 << 16)) && !!(appAi.permsIn(g0, B, "cAi") & (1 << 16)) && appAi.aiModeOf(g0, "cOpen") === "open" && appAi.ckAllowed(g0, B, "cAi"));
      check("AI modes (app.js rules): a user-only channel's key is due at once; not again while people hold it; again once a holder is marked AI or the channel became AI + users",
        appAi.ckDue(g0, "cPpl") === true && appAi.ckDue(g4, "cPpl") === false && appAi.ckDue(g5, "cPpl") === true && appAi.ckDue(g6, "cPpl") === true && appAi.aiNewVer(g6, "cPpl", g6.ckeys.get("cPpl").vers[0]) === true && appAi.ckDue(g0, "cAi") === false);
      check("AI modes (app.js rules): even the owner, once marked AI, and a bot with Administrator get nothing in a user-only channel; an unprotected server can't enforce it",
        !appAi.ckAllowed(g2, O, "cPpl") && appAi.permsIn(g2, O, "cPpl") === 0 && appAi.permsIn(cases[3][1], ADM, "cPpl") === 0 && appAi.aiModeOf(gl, "cPpl") === "legacy" && appAi.ckAllowed(gl, B, "cPpl"));
      check("AI modes (app.js rules): bot marks: Kick members may mark, only Administrators unmark, anyone marks themselves, never the owner",
        appAi.botMarkWhy(g0, M, { uid: H, on: true }) === null && !!appAi.botMarkWhy(g0, M, { uid: H, on: false }) && appAi.botMarkWhy(g0, ADM, { uid: H, on: false }) === null && appAi.botMarkWhy(g0, H, { uid: H, on: true }) === null && !!appAi.botMarkWhy(g0, H, { uid: M, on: true }) && !!appAi.botMarkWhy(g0, ADM, { uid: O, on: true }));
    }
    // switched to AI + users: a new key version WITHOUT prev (aiNewVer), wrapped to the MCP too: it reads from the switch on, never the user-only history
    await gov(ivo, { k: "channel-settings", id: PPL, ai: "members" });
    await chanKey(PPL, [ivo, carol, mcpP]); // version 2 (the test's chanKey sends no prev, like ckRotate1 after a user-only version)
    await say(ivo, room[PPL], { k: "msg", t: "AI may read v2" }, { c: PPL });
    await sleep(META_WAIT);
    r = await pm.call("hive_read", { channel: "people", limit: 50 });
    const pt = (r.data?.messages || []).map((m) => m.text);
    check("AI modes: switched to AI + users: the MCP reads what came after the switch, not the user-only history", !r.isError && pt.join() === "AI may read v2" && /row/.test(r.data.unreadable_rows || ""), r.text);
    r = await pm.call("hive_send", { channel: "people", text: "hello after the switch" });
    ins = db.inserts.at(-1);
    check("AI modes: ...and posts there with the new channel key (c2:)", !r.isError && ins.iv.startsWith("c2:") && (await openP(ins)).t === "hello after the switch", r.text);
    // and back to user only: refused again at once (the app makes a new version without the MCP)
    await gov(ivo, { k: "channel-settings", id: PPL, ai: "none" });
    await sleep(META_WAIT);
    nB = db.inserts.length;
    r = await pm.call("hive_send", { channel: "people", text: "still?" });
    check("AI modes: back to user only: refused again, nothing written", r.isError === true && /user-only/.test(r.text) && db.inserts.length === nB, r.text);
    await gov(carol, { k: "channel-settings", id: GENP, ai: "none" }); // no Manage channels: ignored
    await gov(ivo, { k: "channel-settings", id: PLAINP, ai: "none" }); // a plain channel stays open
    await sleep(META_WAIT);
    r = await pm.call("hive_list_channels");
    const chs3 = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    check("AI modes: a member without Manage channels can't change the mode; a plain channel stays open", chs3["#general"]?.ai === "members" && chs3["#claude"]?.ai === "open", r.text);

    // ---- issue mode: the app's rules (author: open/done/wontfix on their own; Manage messages: anything; triage "everyone")
    const i1 = await say(ivo, room[IMPR], { k: "msg", t: "Dark mode toggle" });
    const i2 = await say(carol, room[IMPR], { k: "msg", t: "Bigger emoji" });
    const i3 = await say(ivo, room[IMPR], { k: "msg", t: "Export as PDF" });
    const i4 = await say(ivo, room[IMPR], { k: "msg", t: "a reply, not an issue", re: String(i1.id) });
    await say(carol, room[IMPR], { k: "issue", ref: String(i3.id), st: "wontfix" }, null, { unsigned: true }); // unsigned: never counts
    await say(carol, room[IMPR], { k: "issue", ref: String(i3.id), st: "done" }); // signed, but not hers and no Manage messages
    await say(carol, room[IMPR], { k: "issue", ref: String(i2.id), st: "wontfix" }); // her own: counts
    r = await pm.call("hive_send", { channel: "improvements", text: "Claude's own idea" });
    const i5 = { id: Number(r.data?.id) };
    nB = db.inserts.length;
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i1.id), status: "done" });
    check("hive_issue_set on someone else's issue without Manage messages: refused with the reason, nothing written", r.isError === true && /Manage messages/.test(r.text) && db.inserts.length === nB, r.text);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i5.id), status: "doing" });
    check("...'doing' on its own issue: refused (needs Manage messages)", r.isError === true && /In progress/.test(r.text) && db.inserts.length === nB, r.text);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i5.id), status: "none" });
    check("...clearing its own: refused", r.isError === true && db.inserts.length === nB, r.text);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i4.id), status: "open" });
    check("...someone else's reply (not an issue by itself): refused the same way", r.isError === true && /Manage messages/.test(r.text) && db.inserts.length === nB, r.text);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i5.id), status: "done" });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("hive_issue_set 'done' on its own issue: signed {k:issue, ref, st} in the channel's room through hive_post", !r.isError && !r.data.note && ins.room === room[IMPR] && ins.via === "hive_post" && body.k === "issue" && body.ref === String(i5.id) && body.st === "done" && (await A.verifyRow(vs(), lastRow(), body)).uid === PME, [r.text, body]);
    r = await pm.call("hive_issues", { channel: "improvements" });
    check("hive_issues: top-level messages open by themselves, own statuses count, others' and unsigned ones don't, replies aren't issues",
      r.data?.issue_mode === true && r.data.issues.map((x) => x.id + ":" + x.status).join() === `${i5.id}:done,${i3.id}:open,${i2.id}:wontfix,${i1.id}:open` && r.data.counts.open === 2 && r.data.counts.done === 1 && r.data.counts.wontfix === 1, r.text);
    r = await pm.call("hive_issues", { channel: "improvements", status: "none" });
    check("hive_issues status none: the reply", r.data?.issues?.map((x) => x.id).join() === String(i4.id), r.text);
    r = await pm.call("hive_react", { channel: "improvements", message_id: String(i1.id), emoji: "✅" });
    check("react ✅ to a built #improvements message", !r.isError && (await openP(db.inserts.at(-1))).e === "✅", r.text);
    r = await pm.call("hive_issue_archive", { channel: "improvements", message_ids: [String(i2.id)] });
    check("hive_issue_archive of someone else's issue without Manage messages: refused", r.isError === true && /archive/.test(r.text), r.text);
    // the owner gives Claude's identity Manage messages
    await gov(ivo, { k: "role", rid: "triageRole1", name: "triage", perms: 1 << 6 });
    await gov(ivo, { k: "member-roles", uid: PME, roles: ["triageRole1"] });
    await sleep(META_WAIT);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i1.id), status: "doing" });
    check("with Manage messages: 'doing' on someone else's issue", !r.isError && (await openP(db.inserts.at(-1))).st === "doing", r.text);
    r = await pm.call("hive_issue_archive", { channel: "improvements", message_ids: "done" });
    body = await openP(db.inserts.at(-1));
    check("hive_issue_archive \"done\": signed {k:issue-archive, ids (strings, like the app)}", !r.isError && r.data.archived.join() === String(i5.id) && body.k === "issue-archive" && body.ids.join() === String(i5.id) && typeof body.ids[0] === "string" && !("un" in body), [r.text, body]);
    r = await pm.call("hive_issues", { channel: "improvements" });
    const r2 = await pm.call("hive_issues", { channel: "improvements", include_archived: true });
    check("archived issues leave the list (include_archived shows them)", !r.data?.issues?.some((x) => x.id === String(i5.id)) && r2.data?.issues?.find((x) => x.id === String(i5.id))?.archived === true, [r.text, r2.text]);
    r = await pm.call("hive_issue_archive", { channel: "improvements", message_ids: [String(i5.id)], unarchive: true });
    check("unarchive: {un: true}, back in the list", !r.isError && (await openP(db.inserts.at(-1))).un === true && (await pm.call("hive_issues", { channel: "improvements" })).data?.issues?.some((x) => x.id === String(i5.id)), r.text);
    r = await pm.call("hive_issue_archive", { channel: "improvements", message_ids: ["999999"] });
    check("hive_issue_archive: unknown ids refused", r.isError === true, r.text);
    // tasks: an issue given to Carol: her status counts from then on, whatever it is; giving takes Manage messages or the author
    await say(carol, room[IMPR], { k: "issue", ref: String(i5.id), st: "doing" }); // not hers yet: ignored
    await say(carol, room[IMPR], { k: "issue", ref: String(i5.id), as: { u: carol.uid, d: null } }); // she can't give herself one: ignored
    await say(carol, room[IMPR], { k: "issue", ref: String(i5.id), st: "doing" });
    r = await pm.call("hive_issues", { channel: "improvements" });
    const i5was = r.data?.issues?.find((x) => x.id === String(i5.id));
    await say(ivo, room[IMPR], { k: "issue", ref: String(i5.id), as: { u: carol.uid, d: "2026-12-24" } });
    await say(carol, room[IMPR], { k: "issue", ref: String(i5.id), st: "doing" });
    r = await pm.call("hive_issues", { channel: "improvements" });
    const i5now = r.data?.issues?.find((x) => x.id === String(i5.id));
    check("tasks: who an issue is given to may set its status, from then on; hive_issues says who and when", i5was?.status === "done" && !i5was.due && i5now?.status === "doing" && i5now.assigned_to_id === carol.uid && i5now.due === "2026-12-24", [i5was, i5now]);
    await say(ivo, room[IMPR], { k: "issue", ref: String(i5.id), as: { u: null, d: null } });
    await say(carol, room[IMPR], { k: "issue", ref: String(i5.id), st: "wontfix" }); // not hers any more: ignored
    await say(ivo, room[IMPR], { k: "issue", ref: String(i5.id), st: "done" });
    // triage "everyone": every member may set any status (as of the event's row)
    await gov(ivo, { k: "channel-settings", id: IMPR, issueTriage: "everyone" });
    await say(carol, room[IMPR], { k: "issue", ref: String(i3.id), st: "wontfix" });
    await gov(carol, { k: "channel-settings", id: IMPR, issues: false }); // no Manage channels: ignored
    await sleep(META_WAIT);
    r = await pm.call("hive_issue_set", { channel: "improvements", message_id: String(i1.id), status: "none" });
    check("with Manage messages: clearing a status (st: null)", !r.isError && (await openP(db.inserts.at(-1))).st === null, r.text);
    r = await pm.call("hive_read", { channel: "improvements", limit: 50 });
    const iss = Object.fromEntries((r.data?.messages || []).map((m) => [m.id, m.issue && m.issue.status + (m.issue.archived ? "+arch" : "")]));
    check("hive_read issue fields: triage lets Carol set wontfix, i1 cleared, the reply not an issue, a member can't turn issue mode off",
      iss[i1.id] === "null" && iss[i2.id] === "wontfix" && iss[i3.id] === "wontfix" && iss[i4.id] === "null" && iss[i5.id] === "done", iss);
    // the same rows through app.js's own issueRow / issueOf (gates from who had what at each row)
    {
      const cut = appSlicer();
      const appIss = appFn(["const make = (authAt) => {", cut("const ISS_ST = {", "// filter: "), cut("function issueRow(s, box", "// what I may do now"), "return { issueRow, issueOf };", "};"], "make");
      const metaRows = db.rows.filter((x) => x.room === sim.metaRoom && x.server === sim.pid).sort((a, b) => a.id - b.id);
      const opened = [];
      for (const x of metaRows) { try { const l = A.layerOf(x.iv); if (l.L === "x") continue; opened.push({ id: x.id, m: await A.unseal(await sim.keyOf(l.L), sim.metaRoom, l.iv, x.ct) }); } catch {} }
      const at = (rid, pred) => opened.some((o) => o.id < rid && pred(o.m)); // the settings as of a row (only Ivo's events count: Carol's issues:false is refused)
      const tri = (rid) => at(rid, (m) => m.k === "channel-settings" && m.id === IMPR && m.issueTriage === "everyone" && m.s === ivo.uid);
      const mcpMM = (rid) => at(rid, (m) => m.k === "member-roles" && m.uid === PME && m.s === ivo.uid);
      const { issueRow, issueOf } = appIss((s, rid) => ({ chans: new Map([[IMPR, { issues: true, issueTriage: tri(rid) ? "everyone" : null }]]) }));
      const box = {}, msgs = [];
      for (const x of db.rows.filter((y) => y.room === room[IMPR] && y.server === sim.pid).sort((a, b) => a.id - b.id)) {
        let p; try { p = await A.unseal(await sim.keyOf(A.layerOf(x.iv).L), x.room, A.layerOf(x.iv).iv, x.ct); } catch { continue; }
        const v = await A.verifyEvent(vs(), x, p);
        if (!v.ok) continue; // owned server: unsigned rows never count
        if ((p.k || "msg") === "msg") msgs.push({ id: String(x.id), s: v.uid, v: true, iss0: !p.re });
        else if (p.k === "issue" || p.k === "issue-archive") issueRow({}, box, IMPR, x, p, { ok: true, sec: true, mm: v.uid === ivo.uid || (v.uid === PME && mcpMM(x.id)) });
      }
      const appView = Object.fromEntries(msgs.map((m) => { const i = issueOf({}, box, m); return [m.id, i ? i.st + (i.arch ? "+arch" : "") : "null"]; }));
      check("issue statuses: the MCP's hive_read matches app.js's issueRow / issueOf on the same rows", msgs.length === 5 && msgs.every((m) => appView[m.id] === iss[m.id]), [appView, iss]);
    }
    r = await pm.call("hive_issue_set", { channel: "general", message_id: sentP, status: "open" });
    check("hive_issue_set where issue mode is off: posted, with a note", !r.isError && /Issue mode is off/.test(r.data?.note || ""), r.text);

    // ---- the MCP is kicked: version 3 without it
    await pm.call("hive_read", { channel: "general" });
    await gov(ivo, { k: "kick", uid: PME });
    await rotate(ivo, [ivo, carol]);
    await say(ivo, room[GENP], { k: "msg", t: "from version 3" });
    nB = db.inserts.length;
    r = await pm.call("hive_send", { channel: "general", text: "am I still in?" });
    check("kicked: hive_send says so (no fake success), nothing written, no knock", r.isError === true && /kicked/.test(r.text) && db.inserts.length === nB && !db.rows.some((x) => x.room === sim.knockRoom), r.text);
    r = await pm.call("hive_read", { channel: "general" });
    check("kicked: version 3 isn't readable", !r.text.includes("from version 3") && /row/.test(r.data?.unreadable_rows || ""), r.text);
    r = await pm.call("hive_list_servers");
    { const pf = await presIn(); check("presence: kicked from the protected server -> not shown (skip), no socket", !!pf.skip && !pf.iv, pf); }
    check("hive_list_servers says it can't post (kicked)", /kicked/.test(r.data?.servers?.[0]?.cannot_post || ""), r.text);
    // let in again with a new invite
    inv = await invite(ivo);
    const joining2 = letIn(ivo, inv);
    r = await pm.call("hive_add_server", { invite_link: inv.link, wait_seconds: 15 }, { timeout: 40000 });
    await joining2;
    cfg = JSON.parse(readFileSync(pCfg, "utf8"));
    check("re-invited: let in again, still one server in the config, may post", r.data?.added === true && !r.data.cannot_post && cfg.servers.length === 1, r.text);
    r = await pm.call("hive_send", { channel: "general", text: "back at version 3" });
    check("after the re-grant: posts with version 3", !r.isError && db.inserts.at(-1).iv.startsWith("e3:"), r.text);
    r = await pm.call("hive_read", { channel: "general", limit: 50 });
    check("after the re-grant: version 3 readable", r.data?.messages?.some((m) => m.text === "from version 3"), r.text);

    // ---- a key change that missed the MCP (an app that didn't know its key): it knocks, a member grants
    await rotate(ivo, [ivo, carol]);
    await sleep(META_WAIT);
    nB = db.inserts.length;
    r = await pm.call("hive_send", { channel: "general", text: "version 4?" });
    const knockIns = db.inserts.slice(nB).find((x) => x.room === sim.knockRoom), knockRow = knockIns && db.insertRows[db.inserts.indexOf(knockIns)];
    const kb = knockIns && await A.unseal(sim.kx, sim.knockRoom, knockIns.iv.slice(2), knockIns.ct);
    check("missed a key change: hive_send says it asked, and a knock went out (kx, knock token, signed for the pid)", r.isError === true && /asked/.test(r.text) && knockIns?.iv.startsWith("x:") && kb?.k === "knock" && kb.ek === PEK
      && (await A.verifyEvent({ id: sim.pid, verCache: new Map(), nonces: new Map() }, knockRow, kb)).uid === PME && db.rpcs.some((x) => x.args.p_room === sim.knockRoom && x.args.p_token === sim.knockToken), r.text);
    await keyEv(ivo, { k: "keys" }, 4, [{ u: PME, ek: PEK, x: { e: 4, k: sim.K[4] } }]); // a member's app answers the knock
    await sleep(META_WAIT);
    r = await pm.call("hive_send", { channel: "general", text: "version 4!" });
    check("after the knock was answered: posts with version 4", !r.isError && db.inserts.at(-1).iv.startsWith("e4:"), r.text);

    // ---- a newcomer let in at version 4 reads back to version 0 through the prev chain
    const qCfg = join(tmp, "prot2.json");
    writeFileSync(qCfg, JSON.stringify({ name: "Claude 2", servers: [] }));
    const qm = startMcp({ HIVE_MCP_CONFIG: qCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
    try {
      await qm.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
      inv = await invite(carol);
      const joining3 = letIn(carol, inv);
      const add = await qm.call("hive_add_server", { invite_link: inv.link, wait_seconds: 15 }, { timeout: 40000 });
      await joining3;
      r = await qm.call("hive_read", { channel: "general", limit: 100 });
      const t = (r.data?.messages || []).map((m) => m.text);
      check("a newcomer at version 4 reads versions 0 to 4 (prev chain), not the forged one", add.data?.added === true && ["from version 0", "from version 1", "from version 2", "from version 3", "version 4!"].every((x) => t.includes(x)) && !t.some((x) => /FORGED|BOB/.test(x)), [add.text, t]);
      r = await qm.call("hive_read", { channel: "secret" });
      check("...but not the private channel it got no key for", r.data?.messages?.length === 0 && /row/.test(r.data.unreadable_rows || ""), r.text);
    } finally { await qm.stop(); }

    // ---- tools/claude-channel.mjs: a protected server's Claude channel through the MCP config
    const plabel = "server " + sim.pid.slice(0, 6) + "/claude", chanCfg2 = join(tmp, "channel-id-2.json"), noCfg = join(tmp, "no-servers.json");
    writeFileSync(noCfg, JSON.stringify({ name: "Claude", servers: [] }));
    let c = await cli(["send", plabel, "cli in a protected server"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg2 });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("claude-channel send (server in the MCP config): through hive_post under the pid, signed with the MCP's identity", c.code === 0 && ins.via === "hive_post" && ins.server === sim.pid && body.t === "cli in a protected server" && (await A.verifyRow(vs(), lastRow(), body)).uid === PME, c.out);
    const cliMsg = lastRow().id;
    c = await cli(["react", plabel, String(cliMsg), "✅"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg2 });
    body = await openP(db.inserts.at(-1));
    check("claude-channel react ✅ through hive_post", c.code === 0 && body.k === "react" && body.e === "✅" && body.ref === String(cliMsg), c.out);
    nB = db.inserts.length;
    c = await cli(["send", plabel, "not configured"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg2 });
    check("claude-channel send, server not in the MCP config: a clear 'protected, add its invite link with hive_add_server', nothing written", c.code !== 0 && /protected/.test(c.out) && /hive_add_server/.test(c.out) && db.inserts.length === nB, c.out);
    // disappearing: an expired exp in the payload, and the channel's timer (known through the MCP config)
    await say(ivo, room[PLAINP], { k: "msg", t: "GONE plain", ch: "claude", exp: DB_NOW() - 1000 }, "plain");
    await gov(ivo, { k: "channel-settings", id: PLAINP, ttl: 300 });
    ivo.A.CLOCK.off = SKEW - 6 * 60e3;
    const old = await say(ivo, room[PLAINP], { k: "msg", t: "TIMED OUT plain", ch: "claude" }, "plain");
    ivo.A.CLOCK.off = SKEW;
    old.created_at = isoAt(Date.parse(old.created_at) - 6 * 60e3);
    await say(ivo, room[PLAINP], { k: "msg", t: "fresh plain", ch: "claude" }, "plain");
    c = await cli(["read", plabel, "50"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg2 });
    check("claude-channel read: verified ✓ in a protected server, expired and timed-out messages hidden", c.code === 0 && /Claude ✓ \(you\): cli in a protected server/.test(c.out) && /fresh plain/.test(c.out) && !/GONE plain|TIMED OUT plain/.test(c.out), c.out);
    c = await cli(["read", plabel, "50"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg2 });
    check("claude-channel read without the MCP config: the expired exp still hidden", c.code === 0 && /fresh plain/.test(c.out) && !/GONE plain/.test(c.out), c.out);

    // ---- encrypting an open channel (app.js "encrypting an open channel"): #ideas was open (plain), with history,
    // reactions and issue statuses; {k:"channel-encrypt", ai: "members"} makes it AI + users from that row on. The MCP
    // reads the old plain history (marked before_encryption) and what is encrypted after the switch, never a plain row
    // after it (the converting app's notice for older apps, a stale app's post); posts and reacts encrypted; the bot
    // answers there; claude-channel says why its plaintext path stopped. Then the old history is cleared (the delete
    // option), and a second open channel becomes user only.
    const IDEAS = "protIdeas001", NOTES = "protNotes001";
    for (const id of [IDEAS, NOTES]) room[id] = await sim.roomFor(id);
    await gov(ivo, { k: "channel", id: IDEAS, name: "ideas", plain: true });
    await gov(ivo, { k: "channel", id: NOTES, name: "notes", plain: true });
    await gov(ivo, { k: "channel-settings", id: IDEAS, issues: true });
    const o1 = await say(ivo, room[IDEAS], { k: "msg", t: "OLD plain idea", ch: "ideas" }, "plain");
    await say(carol, room[IDEAS], { k: "react", ref: String(o1.id), e: "👍" }, "plain");
    await say(ivo, room[IDEAS], { k: "issue", ref: String(o1.id), st: "doing" }, "plain");
    await say(ivo, room[NOTES], { k: "msg", t: "OLD plain note", ch: "notes" }, "plain");
    await sleep(META_WAIT);
    r = await pm.call("hive_list_channels");
    let chE = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    check("encrypt: before the switch #ideas is open (plain)", chE["#ideas"]?.ai === "open" && chE["#ideas"].encrypted === false && !chE["#ideas"].was_open, r.text);
    await gov(carol, { k: "channel-encrypt", id: IDEAS, ai: "none" }); // no Manage channels: ignored
    await gov(ivo, { k: "channel-encrypt", id: GENP, ai: "none" }); // not an open channel: ignored
    const sw = await gov(ivo, { k: "channel-encrypt", id: IDEAS, ai: "members" });
    await gov(ivo, { k: "channel-encrypt", id: IDEAS, ai: "none" }); // encrypted already: ignored (the mode is changed with channel-settings)
    // after the switch: the app's plain notice for older apps, a stale (older) app's plain post, then encrypted rows
    await say(ivo, room[IDEAS], { k: "msg", t: "NOTICE #ideas is encrypted now", ch: "ideas", enc: { ai: "members", at: Number(sw.id) } }, "plain");
    await say(carol, room[IDEAS], { k: "msg", t: "STALE plain after the switch", ch: "ideas" }, "plain");
    await say(carol, room[IDEAS], { k: "react", ref: String(o1.id), e: "🙈" }, "plain"); // a stale plain reaction: dropped too
    const n1 = await say(ivo, room[IDEAS], { k: "msg", t: "NEW encrypted idea" });
    await say(ivo, room[IDEAS], { k: "issue", ref: String(o1.id), st: "done" }); // an old message's status, changed after the switch (encrypted)
    await sleep(META_WAIT);
    r = await pm.call("hive_list_channels");
    chE = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    check("encrypt: hive_list_channels: #ideas is AI + users, encrypted, was_open, encrypted_since = the switch's row; forged / repeated switches ignored",
      chE["#ideas"]?.ai === "members" && chE["#ideas"].encrypted === true && chE["#ideas"].was_open === true && chE["#ideas"].encrypted_since === String(sw.id) && chE["#general"]?.ai === "members" && chE["#notes"]?.ai === "open", r.text);
    r = await pm.call("hive_read", { channel: "ideas", limit: 50 });
    let im = r.data?.messages || [];
    const old1 = im.find((m) => m.text === "OLD plain idea"), new1 = im.find((m) => m.text === "NEW encrypted idea");
    check("encrypt: hive_read: the old plain history (before_encryption, its reaction, its issue status changed after the switch) and the encrypted message; no plain row after the switch",
      !r.isError && im.map((m) => m.text).join("|") === "OLD plain idea|NEW encrypted idea" && old1.before_encryption === true && !new1.before_encryption
      && old1.reactions?.length === 1 && old1.reactions[0].emoji === "👍" && old1.issue?.status === "done" && new1.issue?.status === "open" && !/NOTICE|STALE/.test(r.text), r.text);
    let nE = db.inserts.length;
    r = await pm.call("hive_send", { channel: "ideas", text: "hello encrypted ideas", reply_to: String(n1.id) });
    ins = db.inserts.at(-1); body = ins && await openP(ins);
    check("encrypt: hive_send in the converted channel: sealed (not plaintext), no channel name inside, through hive_post, valid for app.js",
      !r.isError && db.inserts.length === nE + 1 && ins.iv !== "plaintext" && ins.via === "hive_post" && ins.room === room[IDEAS] && body.t === "hello encrypted ideas" && !("ch" in body) && (await A.verifyRow(vs(), lastRow(), body)).uid === PME, r.text);
    r = await pm.call("hive_react", { channel: "ideas", message_id: String(o1.id), emoji: "✅" });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("encrypt: hive_react on an old (plain) message: an encrypted reaction", !r.isError && ins.iv !== "plaintext" && body.k === "react" && body.ref === String(o1.id), r.text);
    // hive_wait_for_messages: a new encrypted message comes, a stale plain one doesn't
    let since = (await pm.call("hive_wait_for_messages", { channel: "ideas", timeout_seconds: 1 })).data?.cursor;
    setTimeout(() => say(carol, room[IDEAS], { k: "msg", t: "STALE again", ch: "ideas" }, "plain").then(() => say(carol, room[IDEAS], { k: "msg", t: "carol encrypted" })), 300);
    r = await pm.call("hive_wait_for_messages", { channel: "ideas", timeout_seconds: 10, ...(since ? { since } : {}) }, { timeout: 30000 });
    check("encrypt: hive_wait_for_messages: the encrypted message, not the stale plain one", r.data?.messages?.length === 1 && r.data.messages[0].text === "carol encrypted", r.text);
    // the Claude bot (tools/claude-bot.mjs on these same MCP tools): answers there; everyMessage carries over (was_open)
    {
      const Bot = await import("../tools/claude-bot.mjs");
      const callTool = async (name, args) => { const x = await pm.call(name, args, { timeout: 30000 }); if (x.isError) { const e = new Error(x.text); e.user = true; throw e; } return x.data; };
      const { cfg: bcfg } = Bot.normalizeConfig({ servers: { "Prot Hive": { channels: { ideas: { everyMessage: true } } } }, contextMessages: 5 });
      const asked = [];
      const bot = Bot.createBot({ hive: Bot.hiveLayer(callTool), ask: async ({ user }) => { asked.push(user); return { text: "bot answer in ideas" }; }, cfg: bcfg });
      await bot.start();
      const pl = bot.plan("Prot Hive", await bot.channels("Prot Hive", { force: true })).find((x) => x.ch.name === "#ideas");
      const trig = await say(carol, room[IDEAS], { k: "msg", t: "an idea without a mention" });
      const tm = ((await pm.call("hive_read", { channel: "ideas", limit: 5 })).data?.messages || []).find((m) => m.id === String(trig.id));
      await bot.onMessages("Prot Hive", tm ? [{ ...tm, channel: "#ideas" }] : []);
      const kind = bot.queue[0]?.kind;
      nE = db.inserts.length;
      await bot.step();
      ins = db.inserts.at(-1); body = db.inserts.length > nE ? await openP(ins) : null;
      check("encrypt: claude-bot answers in the converted channel (mode members, everyMessage kept), encrypted, as a reply",
        pl?.allowed && pl.mode === "members" && pl.everyMessage === true && kind === "every" && body?.t === "bot answer in ideas" && body.re === String(trig.id) && ins.iv !== "plaintext" && /an idea without a mention/.test(asked[0] || ""), { pl, kind, body, asked: asked.length });
    }
    // claude-channel: without the MCP config it reads only the plain history and says why it stopped; with it, the encrypted channel
    const ilabel = "server " + sim.pid.slice(0, 6) + "/ideas", chanCfg3 = join(tmp, "channel-id-3.json");
    let cE = await cli(["read", ilabel, "50"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt: claude-channel read without the MCP config: the old plain history, then 'was encrypted … read it through the MCP config (hive_add_server)'; no stale or notice rows",
      cE.code === 0 && /OLD plain idea/.test(cE.out) && /ideas was encrypted on .*AI \+ users/.test(cE.out) && /hive_add_server/.test(cE.out) && !/STALE|NOTICE|NEW encrypted/.test(cE.out), cE.out);
    cE = await cli(["list"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt: claude-channel list says it was encrypted", cE.code === 0 && /ideas .*encrypted on/.test(cE.out) && !/notes .*encrypted/.test(cE.out), cE.out);
    nE = db.inserts.length;
    cE = await cli(["send", ilabel, "plain from the cli?"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt: claude-channel send without the MCP config: refused with the reason, nothing written", cE.code !== 0 && /was encrypted/.test(cE.out) && db.inserts.length === nE, cE.out);
    cE = await cli(["read", ilabel, "50"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt: claude-channel read with the MCP config: the encrypted channel through the MCP's code (old history + new messages, no stale rows)",
      cE.code === 0 && /read through the MCP config/.test(cE.out) && /OLD plain idea/.test(cE.out) && /NEW encrypted idea/.test(cE.out) && /hello encrypted ideas/.test(cE.out) && !/STALE|NOTICE/.test(cE.out), cE.out);
    cE = await cli(["send", ilabel, "cli into encrypted ideas"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    ins = db.inserts.at(-1); body = await openP(ins);
    check("encrypt: claude-channel send with the MCP config: sealed, through hive_post", cE.code === 0 && ins.iv !== "plaintext" && ins.via === "hive_post" && body.t === "cli into encrypted ideas" && !("ch" in body), cE.out);
    // the delete option: the app's {k:"channel-clear", upto: the switch} + hive_channel_clear (rows up to the switch go)
    await gov(ivo, { k: "channel-clear", id: IDEAS, upto: Number(sw.id) });
    db.rows = db.rows.filter((x) => !(x.room === room[IDEAS] && x.id <= Number(sw.id))); // what setup-clear.sql deletes
    await sleep(META_WAIT);
    r = await pm.call("hive_read", { channel: "ideas", limit: 50 });
    im = r.data?.messages || [];
    check("encrypt + delete the old history: only what came after the switch, no old message, no before_encryption", !r.isError && !im.some((m) => /OLD/.test(m.text) || m.before_encryption) && im.some((m) => m.text === "NEW encrypted idea") && !/STALE|NOTICE/.test(r.text), r.text);
    cE = await cli(["read", ilabel, "50"], { HIVE_MCP_CONFIG: noCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt + delete: claude-channel without the MCP config still finds the channel (the notice row) and says it was encrypted", cE.code === 0 && !/OLD plain idea/.test(cE.out) && /ideas was encrypted on/.test(cE.out), cE.out);
    // a user-only switch: refused everywhere for the MCP; plain history included
    await gov(ivo, { k: "channel-encrypt", id: NOTES, ai: "none" });
    await say(ivo, room[NOTES], { k: "msg", t: "NOTICE notes encrypted", ch: "notes", enc: { ai: "none", at: 1 } }, "plain");
    await sleep(META_WAIT);
    nE = db.inserts.length;
    r = await pm.call("hive_list_channels");
    chE = Object.fromEntries((r.data?.channels || []).map((c) => [c.name, c]));
    const rr = await pm.call("hive_read", { channel: "notes" }), rs = await pm.call("hive_send", { channel: "notes", text: "may I?" });
    cE = await cli(["read", "server " + sim.pid.slice(0, 6) + "/notes"], { HIVE_MCP_CONFIG: pCfg, HIVE_CHANNEL_CONFIG: chanCfg3 });
    check("encrypt as user only: ai none; hive_read / hive_send / claude-channel (MCP config) refuse it, the old plain history isn't shown, nothing written",
      chE["#notes"]?.ai === "none" && chE["#notes"].was_open === true && rr.isError === true && /user-only/.test(rr.text) && !rr.text.includes("OLD plain note") && rs.isError === true && cE.code !== 0 && /user-only/.test(cE.out) && !/OLD plain note/.test(cE.out) && db.inserts.length === nE, [r.text, rr.text, cE.out]);

    // ---- bot settings (Server settings → Bots): {k:"bot-config", uid, on, abilities, commands, channels, rate, word} in the
    // settings log, replayed like the app (Manage server, above the bot, never a bot); the MCP (a bot itself) refuses what
    // its settings don't allow with the reason and writes nothing, leaves out other bots' rows the apps fold or ignore;
    // tools/claude-bot.mjs follows them (channels, commands, the word, pause) and --check prints the decision
    {
      const R = SHARED; // the bot settings rules (src/shared/bots.js)
      const BC = (o = {}) => ({ k: "bot-config", uid: PME, on: true, abilities: { ...R.BOT_ABL }, commands: Object.fromEntries(Object.keys(R.BOT_CMD).map((k) => [k, { on: true, channels: null }])), channels: null, rate: 6, ...o });
      const lsCh = async () => { const x = await pm.call("hive_list_channels"); return { bc: x.data?.bot_config, ch: Object.fromEntries((x.data?.channels || []).map((c) => [c.name, c])), text: x.text }; };
      let L = await lsCh();
      check("bot settings: not set up yet: bot_config configured false, everything allowed, rate null, word from its name", L.bc?.configured === false && L.bc.word === "claude" && L.bc.abilities.issues === true && L.bc.rate === null && !L.ch["#news"]?.bot_off, L.text);
      await gov(carol, BC({ on: false })); // no Manage server: ignored
      await gov(ivo, BC({ rate: 0 })); // a bad rate: ignored
      await gov(ivo, BC({ abilities: { read: "yes" } })); // a bad ability: ignored
      await sleep(META_WAIT);
      L = await lsCh();
      check("bot settings: from a member without Manage server, or malformed: ignored (still not set up)", L.bc?.configured === false, L.text);
      // another bot (carol says she is one), paused by the owner: what she posts while paused is left out, her reaction ignored
      await gov(carol, { k: "bot-mark", uid: carol.uid, on: true });
      await sleep(300);
      const cOk = await say(carol, room[GENP], { k: "msg", t: "CAROLBOT before the pause" });
      await gov(ivo, { ...BC({ on: false }), uid: carol.uid });
      await say(carol, room[GENP], { k: "msg", t: "CAROLBOT while paused" });
      await say(carol, room[GENP], { k: "react", ref: String(cOk.id), e: "🤖" });
      await sleep(META_WAIT);
      let r = await pm.call("hive_read", { channel: "general", limit: 60 });
      const cm = (r.data?.messages || []).filter((m) => /CAROLBOT/.test(m.text));
      check("bot settings: another bot's post from before its pause stays; its message and reaction while paused are left out (the apps fold / ignore them)",
        cm.map((m) => m.text).join() === "CAROLBOT before the pause" && !cm[0].reactions, r.text);
      // the owner sets the MCP's: #general and #improvements only, no reactions, issue statuses off (default), rate 2, word "clawd",
      // /clawd summarize off, /clawd tldr only in #improvements
      await gov(ivo, BC({ abilities: { ...R.BOT_ABL, react: false }, channels: [GENP, IMPR], rate: 2, word: "clawd",
        commands: { ...BC().commands, summarize: { on: false, channels: null }, tldr: { on: true, channels: [IMPR] } } }));
      await sleep(META_WAIT);
      L = await lsCh();
      check("bot settings: hive_list_channels bot_config: configured, set by Ivo, word, rate, channels, abilities and commands; #news says bot_off",
        L.bc?.configured === true && L.bc.paused === false && L.bc.set_by === "Ivo" && L.bc.word === "clawd" && L.bc.rate === 2 && L.bc.channels.join() === [GENP, IMPR].join()
        && L.bc.abilities.react === false && L.bc.abilities.issues === false && L.bc.commands.summarize.on === false && L.bc.commands.tldr.channels.join() === IMPR
        && /not make this bot active|don't make this bot active/.test(L.ch["#news"]?.bot_off || "") && !L.ch["#general"]?.bot_off, L.text);
      let nB = db.inserts.length;
      const refused = {};
      for (const [k, tool, args, re] of [
        ["news", "hive_send", { channel: "news", text: "may I?" }, /isn't active in #news/],
        ["react", "hive_react", { channel: "general", message_id: String(cOk.id), emoji: "👍" }, /may not react/],
        ["issue", "hive_issue_set", { channel: "improvements", message_id: String(cOk.id), status: "done" }, /may not change issue statuses/],
        ["archive", "hive_issue_archive", { channel: "improvements", message_ids: "done" }, /may not archive issues/],
        ["disappear", "hive_send", { channel: "general", text: "short-lived", disappear_after_seconds: 60 }, /disappearing/],
        ["everyone", "hive_send", { channel: "general", text: "hey @everyone" }, /@everyone/],
        ["attachment", "hive_get_attachment", { channel: "general", message_id: String(cOk.id) }, /may not open attachments/],
      ]) { const x = await pm.call(tool, args); refused[k] = x.isError === true && re.test(x.text) && /Server settings → Bots/.test(x.text) ? "ok" : x.text; }
      check("bot settings: every tool refuses what they don't allow, with the reason (not active in #news, react, issue status, archive, disappearing, @everyone, attachments); nothing written",
        Object.values(refused).every((x) => x === "ok") && db.inserts.length === nB, refused);
      // the rate: at most 2 a minute in one channel
      const sends = [];
      for (let i = 0; i < 4; i++) { const x = await pm.call("hive_send", { channel: "improvements", text: "rate test " + i }); sends.push(x.isError ? x.text : "sent"); if (x.isError) break; }
      check("bot settings: the rate (2 a minute per channel): refused once it's reached, with the wait", sends.filter((x) => x === "sent").length <= 2 && /at most 2 messages a minute in #improvements; try again in \d+ s/.test(sends.at(-1)), sends);
      // read off: history, search and issue lists are refused; waiting for new messages still works
      await gov(ivo, BC({ abilities: { ...R.BOT_ABL, read: false }, word: "clawd" }));
      await sleep(META_WAIT);
      const rr = await pm.call("hive_read", { channel: "general" }), rs = await pm.call("hive_search", { channel: "general", query: "x" }), ri = await pm.call("hive_issues", { channel: "improvements" });
      let since = (await pm.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 1 })).data?.cursor;
      setTimeout(() => say(ivo, room[GENP], { k: "msg", t: "new while read is off" }), 300);
      r = await pm.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 10, ...(since ? { since } : {}) }, { timeout: 30000 });
      check("bot settings: Read the channel off: hive_read / hive_search / hive_issues refused; hive_wait_for_messages still brings new messages (with bot_config)",
        rr.isError && /may not read channel history/.test(rr.text) && rs.isError && ri.isError && r.data?.messages?.some((m) => m.text === "new while read is off") && r.data.bot_config?.abilities?.read === false, [rr.text, r.text]);
      // claude-bot on the same MCP tools: the word, commands on/off per channel, help without a Claude call, --check lines
      {
        await gov(ivo, BC({ channels: [GENP, IMPR], word: "clawd", rate: 30, commands: { ...BC().commands, summarize: { on: false, channels: null }, tldr: { on: true, channels: [IMPR] } } }));
        await sleep(META_WAIT);
        const Bot = await import("../tools/claude-bot.mjs");
        const callTool = async (name, args) => { const x = await pm.call(name, args, { timeout: 30000 }); if (x.isError) { const e = new Error(x.text); e.user = true; throw e; } return x.data; };
        const { cfg: bcfg } = Bot.normalizeConfig({ servers: { "Prot Hive": { channels: "*" } }, contextMessages: 3 });
        const asked = [], logs = [];
        const bot = Bot.createBot({ hive: Bot.hiveLayer(callTool), ask: async ({ user }) => { asked.push(user); return { text: "bot answer" }; }, cfg: bcfg, log: (l) => logs.push(l) });
        await bot.start();
        const p = bot.plan("Prot Hive", await bot.channels("Prot Hive", { force: true })), pf = (n) => p.find((x) => x.ch.name === n);
        const lines = Bot.checkLines("Prot Hive", p, { bc: bot.botCfgs.get("Prot Hive"), botName: "Claude", word: bot.wordOf("Prot Hive") });
        check("claude-bot: plan follows the server's bot settings (#general / #improvements answering, #news not active), commands per channel, word clawd",
          pf("#general")?.allowed && pf("#improvements")?.allowed && !pf("#news")?.allowed && pf("#news")?.botOff === "not active in this channel" && !pf("#general").cmds.includes("summarize") && !pf("#general").cmds.includes("tldr") && pf("#improvements").cmds.includes("tldr") && bot.wordOf("Prot Hive") === "clawd", p.map((x) => [x.ch.name, x.allowed, x.botOff, x.cmds.join("/")]));
        check("claude-bot --check lines: the server's bot settings, and per channel answering with its commands / NOT answering with the reason",
          /^Prot Hive: server bot settings: active \(set by Ivo\).*commands on: .*\/clawd help.*rate 30\/min per channel; only in 2 channel/.test(lines[0]) && lines.some((l) => /#general: answering .*commands: \/clawd ask, \/clawd translate, \/clawd issues, \/clawd help/.test(l))
          && lines.some((l) => /#news: NOT answering \(server bot settings: not active in this channel\)/.test(l)) && !lines.some((l) => /#people/.test(l)), lines);
        const t1 = await say(ivo, room[GENP], { k: "msg", t: "/clawd help" }), t2 = await say(ivo, room[GENP], { k: "msg", t: "/clawd summarize 10" });
        const got = ((await pm.call("hive_read", { channel: "general", limit: 5 })).data?.messages || []).filter((m) => [String(t1.id), String(t2.id)].includes(m.id)).map((m) => ({ ...m, channel: "#general" }));
        await bot.onMessages("Prot Hive", got);
        const q = bot.queue.map((j) => j.cmd).join();
        nB = db.inserts.length;
        await bot.step();
        const ins2 = db.inserts.at(-1), b2 = db.inserts.length > nB ? await openP(ins2) : null;
        check("claude-bot: /clawd help is answered without a Claude call (the commands on here, not summarize); /clawd summarize (off) is ignored",
          q === "help" && asked.length === 0 && b2?.re === String(t1.id) && /\/clawd ask/.test(b2.t) && !/summarize/.test(b2.t) && logs.some((l) => /summarize .*turned off there/.test(l)), { q, b2, logs: logs.slice(-3) });
        // paused: plan and --check say so; the wait round brings the change without a restart
        await gov(ivo, BC({ on: false }));
        await sleep(META_WAIT);
        const w = await pm.call("hive_wait_for_messages", { timeout_seconds: 1 });
        bot.noteBotCfg("Prot Hive", w.data?.bot_config);
        const p2 = bot.plan("Prot Hive", await bot.channels("Prot Hive"));
        const lines2 = Bot.checkLines("Prot Hive", p2, { bc: bot.botCfgs.get("Prot Hive"), word: "clawd" });
        check("claude-bot: paused: nothing answered, --check says PAUSED, the change is logged from the wait round",
          p2.every((x) => !x.allowed) && /PAUSED by Ivo/.test(lines2[0]) && lines2.some((l) => /#general: NOT answering \(server bot settings: the bot is paused\)/.test(l)) && logs.some((l) => /bot settings changed: PAUSED/.test(l)), [lines2, logs.slice(-2)]);
      }
      nB = db.inserts.length;
      const ps = await pm.call("hive_send", { channel: "general", text: "while paused?" }), pw = await pm.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 1 });
      L = await lsCh();
      check("bot settings: paused: hive_send and a channel wait refused (paused), every channel says bot_off, nothing written",
        ps.isError && /this bot is paused/.test(ps.text) && pw.isError && /paused/.test(pw.text) && L.ch["#general"]?.bot_off && db.inserts.length === nB, [ps.text, pw.text]);
      await gov(ivo, BC({ rate: 30 })); // back to the defaults (a higher rate: this test posted a lot in #general this minute), active
      await sleep(META_WAIT);
      r = await pm.call("hive_send", { channel: "general", text: "resumed" });
      check("bot settings: resumed (defaults): posts again", !r.isError && (await openP(db.inserts.at(-1))).t === "resumed", r.text);
      // the bot settings rules on their own (botCfgWhy, botWhy, botCmdWhy, botWordOf: src/shared/bots.js, the app's, which the MCP runs too)
      {
        const appBot = SHARED;
        const U = (c) => c.repeat(22), O = U("o"), H = U("h"), B = U("b"), B2 = U("c"), M = U("m"), ADM = U("a");
        const cfgOf = (o) => R.botCfgNorm({ on: true, abilities: {}, commands: {}, rate: 3, ...o });
        const mk = (o = {}) => ({ secured: true, prot: { pid: "x", at: 1 }, owner: O, roles: new Map([["everyone", { perms: (1 << 12) | (1 << 13) | (1 << 14) | (1 << 8) | (1 << 16) }], ["adminRole1", { perms: 1 }], ["srvRole001", { perms: 1 << 1 }], ["botAdmin01", { perms: 1 }]]),
          roleOrder: ["botAdmin01", "adminRole1", "srvRole001"], memberRoles: new Map([[ADM, ["adminRole1"]], [M, ["srvRole001"]], [B2, ["botAdmin01"]]]), bans: new Map(), timeouts: new Map(), moved: new Map(),
          chans: new Map([["cA", { ai: "members", ow: { r: new Map(), m: new Map() } }], ["cB", { ai: "members", ow: { r: new Map(), m: new Map() } }]]),
          roster: new Map([O, H, B, B2, M, ADM].map((u) => [u, { uid: u, left: false }])), botSelf: new Set([B, B2]), botMark: new Map(), ckeys: new Map(), botCfg: new Map(), ...o });
        const cases = [
          ["not set up", mk()],
          ["paused", mk({ botCfg: new Map([[B, cfgOf({ on: false })]]) })],
          ["some channels, react and post off", mk({ botCfg: new Map([[B, cfgOf({ channels: ["cA"], abilities: { react: false, post: false } })]]) })],
          ["threads off, attach on, everyone on", mk({ botCfg: new Map([[B, cfgOf({ abilities: { threads: false, attach: true, everyone: true } })]]) })],
          ["commands", mk({ botCfg: new Map([[B, cfgOf({ commands: { ask: { on: false }, tldr: { on: true, channels: ["cB"] }, extra: { on: true } } })]]) })],
          ["marked bot, unmarked later", mk({ botSelf: new Set(), botCfg: new Map([[H, cfgOf({ on: false })]]) })],
        ];
        const ev = (o) => ({ k: "bot-config", uid: B, on: true, abilities: { react: false }, commands: { ask: { on: true, channels: ["cA"] } }, channels: null, rate: 5, ...o });
        const g2 = cases[2][1], g4 = cases[4][1], g0 = cases[0][1];
        check("bot settings (app.js rules): Manage server above the bot may set them; a bot (even an Administrator) or someone below it may not; only bots",
          appBot.botCfgWhy(g0, M, ev()) === null && appBot.botCfgWhy(g0, B2, ev()) === "bots can't change bot settings" && appBot.botCfgWhy(g0, M, ev({ uid: B2 })) === "member isn't below them" && appBot.botCfgWhy(g0, O, ev({ uid: B2 })) === null
          && appBot.botCfgWhy(g0, H, ev()) === "missing Manage server" && appBot.botCfgWhy(g0, O, ev({ uid: H })) === "not a bot");
        check("bot settings (app.js rules): not set up: nothing restricted; not active in a channel; post/react off; a thread or files need their abilities; seen rows always count",
          appBot.botWhy(g0, B, "issue", "cA") === null && appBot.botWhy(g2, B, "msg", "cB") === "not active in this channel" && appBot.botWhy(g2, B, "msg", "cA") === "may not post messages" && appBot.botWhy(g2, B, "react", "cA") === "may not react"
          && appBot.botWhy(cases[3][1], B, "msg", "cA", { thread: true }) === "may not post in threads" && appBot.botWhy(cases[3][1], B, "msg", "cA", { files: true }) === null && appBot.botWhy(cases[1][1], B, "seen", "cA") === null && appBot.botWhy(cases[1][1], B, "msg") === "paused"
          && appBot.botWhy(cases[5][1], H, "msg") === null);
        check("bot settings (app.js rules): commands off, or only in some channels; the word from the name",
          appBot.botCmdWhy(g4, B, "ask", "cA") === "turned off" && appBot.botCmdWhy(g4, B, "tldr", "cA") === "turned off in this channel" && appBot.botCmdWhy(g4, B, "tldr", "cB") === null && appBot.botWordOf("Claude") === "claude" && appBot.botWordOf("x") === "bot");
      }
    }

    // ---- server management with approvals (bot approvals): every management tool posts a proposal; Ivo's app approves
    // (posting the very events, signed by Ivo) or rejects; the MCP withdraws; with "Apply without approval" it posts directly,
    // judged row by row; kicks and bans of a protected server always wait for a person
    {
      const R = SHARED, AP = mine.P;
      const BCM = (o = {}, abl = {}) => ({ k: "bot-config", uid: PME, on: true, abilities: { ...R.BOT_ABL, ...abl }, commands: Object.fromEntries(Object.keys(R.BOT_CMD).map((k) => [k, { on: true, channels: null }])), channels: null, rate: 30, ...o });
      const ALL = { channels: true, roles: true, moderate: true, invites: true };
      const props = async (o = {}) => (await pm.call("hive_proposals", { ...o })).data;
      const chNames = async () => ((await pm.call("hive_list_channels")).data?.channels || []).map((c) => c.name);
      let nB = db.inserts.length;
      let x = await pm.call("hive_channel_create", { name: "jira-updates", why: "for the Jira bot" });
      check("management: abilities off (the default) -> every tool refuses with the reason (Management (risky)), nothing written",
        x.isError && /may not manage channels/.test(x.text) && /Management \(risky\)/.test(x.text) && db.inserts.length === nB, x.text);
      await gov(ivo, { k: "category", id: "catDev000001", name: "Dev" });
      await gov(ivo, { k: "role", rid: "devRole00001", name: "Development", perms: 0, pv: 1, pn: 1 });
      await gov(ivo, BCM({}, { channels: true }));
      await sleep(META_WAIT);
      x = await pm.call("hive_role_create", { name: "Helpers" });
      check("management: only Manage channels on -> a role tool is still refused", x.isError && /may not manage roles/.test(x.text), x.text);
      nB = db.inserts.length;
      x = await pm.call("hive_channel_create", { name: "Jira Updates", category: "dev", topic: "Jira news", ai: "ai_and_users", visible_to: ["Development"], why: "for the Jira bot" });
      const P1 = x.data?.proposal_id, ins1 = db.inserts.slice(nB).find((y) => y.room === sim.metaRoom), b1 = ins1 && (await openP(ins1));
      const v1 = ins1 && (await A.verifyRow(vs(), db.insertRows[db.inserts.indexOf(ins1)], b1));
      check("hive_channel_create: status pending with a proposal id and the steps in words; one signed bot-proposal with the app's exact events (channel, topic, Development can see, then @everyone can't)",
        x.data?.status === "pending" && /^\d+$/.test(P1 || "") && /Create channel #jira-updates in category Dev, AI \+ users/.test(x.data.steps[0]) && /Manage channels/.test(x.data.note)
          && b1?.k === "bot-proposal" && b1.why === "for the Jira bot" && v1?.uid === PME && b1.acts.length === 4 && b1.acts[0].k === "channel" && b1.acts[0].name === "jira-updates" && b1.acts[0].cat === "catDev000001" && b1.acts[0].ai === "members"
          && b1.acts[1].k === "topic" && b1.acts[3].tid === "everyone" && b1.acts[3].d === AP.VIEW_CHANNEL && b1.acts[2].tid === "devRole00001" && b1.acts[2].a === AP.VIEW_CHANNEL && db.inserts.length === nB + 1, [x.text, b1]);
      check("nothing changed yet: no #jira-updates; hive_proposals lists it pending (needs Manage channels, expires in 7 days)",
        !(await chNames()).includes("#jira-updates") && (await props()).proposals?.[0]?.status === "pending" && (await props()).proposals[0].needs.includes("Manage channels")
          && Math.abs(Date.parse((await props()).proposals[0].expires_at) - DB_NOW() - 7 * 86400e3) < 120e3, await props());
      // Bob (no Manage channels) "approves", carol (a bot) too: ignored; Ivo approves: posts the events himself, then the decision
      await gov(bob, { k: "bot-proposal-done", ref: Number(P1), ok: true });
      await gov(carol, { k: "bot-proposal-done", ref: Number(P1), ok: true });
      await sleep(META_WAIT);
      check("an approval from someone without the permission, or from another bot: ignored (still pending)", (await props({ id: P1 })).proposal?.status === "pending");
      const rows = [];
      for (const a of b1.acts) rows.push(Number((await gov(ivo, a)).id));
      await gov(ivo, { k: "bot-proposal-done", ref: Number(P1), ok: true, rows });
      await sleep(META_WAIT);
      const pr1 = (await props({ id: P1 })).proposal, chs = (await pm.call("hive_list_channels")).data?.channels || [], jc = chs.find((c) => c.name === "#jira-updates");
      check("approved by Ivo: hive_proposals says approved, by Ivo, when; the channel exists (AI + users, topic) once Ivo's app posted it",
        pr1?.status === "approved" && pr1.decided_by === "Ivo" && !!pr1.decided_at && jc?.ai === "members" && jc.topic === "Jira news", [pr1, jc]);
      // a decision ends hive_wait_for_messages; a rejection carries the note
      x = await pm.call("hive_channel_edit", { channel: "jira-updates", name: "jira", slowmode_seconds: 30, why: "shorter" });
      const P2 = x.data?.proposal_id;
      setTimeout(() => gov(ivo, { k: "bot-proposal-done", ref: Number(P2), ok: false, note: "keep the name" }), 800);
      const t0 = Date.now(), w = await pm.call("hive_wait_for_messages", { channel: "general", timeout_seconds: 20 }, { timeout: 40000 });
      check("hive_wait_for_messages: a person rejecting one of its proposals ends the wait (proposals_decided: rejected, the note)",
        w.data?.proposals_decided?.[0]?.id === P2 && w.data.proposals_decided[0].status === "rejected" && w.data.proposals_decided[0].note === "keep the name" && Date.now() - t0 < 15000, w.text);
      check("rejected: nothing changed (still #jira-updates)", (await chNames()).includes("#jira-updates"));
      // withdraw
      x = await pm.call("hive_channel_delete", { channel: "jira-updates", why: "not needed" });
      const P3 = x.data?.proposal_id, wd = await pm.call("hive_proposal_withdraw", { id: P3 });
      await gov(ivo, { k: "bot-proposal-done", ref: Number(P3), ok: true });
      await sleep(META_WAIT);
      check("hive_proposal_withdraw: withdrawn; an approval after that is ignored (still withdrawn)", wd.data?.ok === true && (await props({ id: P3 })).proposal?.status === "withdrawn", [wd.text, (await props({ id: P3 }))]);
      // the other tools: each posts the proposal it should
      await gov(ivo, BCM({}, ALL));
      await sleep(META_WAIT);
      const one = async (tool, args) => { const n = db.inserts.length, r = await pm.call(tool, args), i = db.inserts.slice(n).find((y) => y.room === sim.metaRoom); return { r, acts: i ? (await openP(i)).acts : null }; };
      const shapes = {};
      let o = await one("hive_category", { action: "create", name: "Ops" }); shapes.category = o.acts?.[0]?.k === "category" && o.acts[0].name === "Ops" && o.r.data?.status === "pending";
      o = await one("hive_channel_permissions", { channel: "general", role: "Development", send: "deny", react: "allow" }); shapes.perms = o.acts?.[0]?.k === "channel-perms" && o.acts[0].d === AP.SEND && o.acts[0].a === AP.REACT && o.acts[0].tid === "devRole00001";
      o = await one("hive_role_create", { name: "Helpers", color: "#3366FF", permissions: ["Send messages", "MANAGE_MESSAGES"], hoist: true }); shapes.role = o.acts?.[0]?.k === "role" && o.acts[0].color === "#3366ff" && o.acts[0].perms === (AP.SEND | AP.MANAGE_MESSAGES) && o.acts[0].pv === 1 && o.acts[0].hoist === true;
      o = await one("hive_role_edit", { role: "Development", add_permissions: ["Attach files"], color: "#00aa00" }); shapes.roleEdit = o.acts?.[0]?.rid === "devRole00001" && o.acts[0].perms === AP.ATTACH && o.acts[0].name === "Development" && o.acts[0].color === "#00aa00";
      o = await one("hive_member_roles", { member: "Bob", add: ["Development"] }); shapes.memberRoles = o.acts?.[0]?.k === "member-roles" && o.acts[0].uid === bob.uid && o.acts[0].roles.join() === "devRole00001";
      o = await one("hive_moderate", { member: "Bob", action: "timeout", minutes: 5, reason: "cool down" }); shapes.timeout = o.acts?.[0]?.k === "timeout" && o.acts[0].dur === 300000 && !("until" in o.acts[0]) && o.acts[0].reason === "cool down";
      o = await one("hive_moderate", { member: "Bob", action: "ban" }); shapes.ban = o.acts?.[0]?.k === "ban" && o.acts[0].uid === bob.uid;
      o = await one("hive_invite_create", { valid_hours: 24, max_uses: 5 }); shapes.invite = o.acts?.[0]?.k === "invite" && o.acts[0].exp === 86400 && o.acts[0].max === 5 && !("i" in o.acts[0]);
      const PINV = o.r.data?.proposal_id;
      o = await one("hive_channel_edit", { channel: "general", category: "Dev", position: 1 }); shapes.move = o.acts?.[0]?.k === "channel-category" && o.acts[0].cat === "catDev000001" && o.acts[1]?.k === "order" && o.acts[1].ids.indexOf(GENP) + 1 === o.acts[1].ids.indexOf(jc.id); // first in Dev, before #jira-updates
      check("every management tool posts the app's own events as a proposal (category, channel permissions, role create / edit, member roles, timeout as a duration, ban, invite without a secret, move)",
        Object.values(shapes).every(Boolean), shapes);
      // an approved invite: the bot gets its link from hive_proposals
      {
        const I = crypto.getRandomValues(new Uint8Array(32)), G = crypto.getRandomValues(new Uint8Array(32)), ik = await A.inviteKeys(I), lob = await A.lobbyKeys(G);
        const blob = await A.seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: sim.pid, g: A.b64u(G), n: "Prot Hive", o: ivo.uid });
        fakeRpc("hive_invite_create", { p_server: sim.pid, p_token: await sim.wt(sim.epoch), p_id: ik.id, p_iv: blob.iv, p_ct: blob.ct, p_lobby_room: lob.room, p_lobby_hash: sha(lob.token), p_revoke_hash: sha(ik.revoke), p_expires_in: 86400, p_max_uses: 5 });
        const ir = await gov(ivo, { k: "invite", id: ik.id, i: A.b64u(I), g: A.b64u(G), exp: DB_NOW() + 86400e3, max: 5 });
        await gov(ivo, { k: "bot-proposal-done", ref: Number(PINV), ok: true, rows: [Number(ir.id)] });
        await sleep(META_WAIT);
        const pi = (await props({ id: PINV })).proposal;
        check("an approved invite proposal: hive_proposals gives the bot the link Ivo's app made", pi?.status === "approved" && pi.invites?.[0]?.id === ik.id && pi.invites[0].link.endsWith("#i." + A.b64u(I)), pi && { ...pi, invites: pi.invites && pi.invites.length });
      }
      // a bot's own settings event without the bypass: ignored by the replay (carol is a bot, she has no settings)
      await gov(carol, { k: "channel", id: "carolDirect1", name: "carols" });
      await sleep(META_WAIT);
      check("without Apply without approval: a bot's own channel event is ignored (no #carols)", !(await chNames()).includes("#carols"));
      // the bypass: on, but no role with the permission -> still a proposal, saying why
      await gov(ivo, BCM({ direct: true }, ALL));
      await sleep(META_WAIT);
      x = await pm.call("hive_channel_create", { name: "bypass-one" });
      check("Apply without approval on, but its roles lack Manage channels: a proposal after all, with the reason", x.data?.status === "pending" && /Apply without approval" is on, but this can't be applied directly: missing permission/.test(x.data.note), x.text);
      await gov(ivo, { k: "role", rid: "botMgr000001", name: "Bot managers", perms: AP.MANAGE_CHANNELS | AP.CREATE_INVITE | AP.TIMEOUT | AP.KICK, pv: 1, pn: 1 });
      await gov(ivo, { k: "member-roles", uid: PME, roles: ["botMgr000001"] });
      await sleep(META_WAIT);
      nB = db.inserts.length;
      x = await pm.call("hive_channel_create", { name: "bypass-two", topic: "made directly" });
      const insB = db.inserts.slice(nB).filter((y) => y.room === sim.metaRoom), bB = await Promise.all(insB.map(openP));
      const lc = (await pm.call("hive_list_channels")).data?.channels || [];
      check("Apply without approval on, with the role: applied directly (the channel and its topic, signed by the MCP, no proposal)",
        x.data?.status === "applied" && bB.map((y) => y.k).join() === "channel,topic" && lc.find((c) => c.name === "#bypass-two")?.topic === "made directly", [x.text, bB.map((y) => y.k)]);
      x = await pm.call("hive_moderate", { member: "Carol", action: "timeout", minutes: 5 });
      const mi = (await pm.call("hive_manage_info")).data, cInfo = mi?.members?.find((y) => y.id === carol.uid);
      check("bypass: a timeout is applied directly (hive_manage_info shows Carol timed out)", x.data?.status === "applied" && !!cInfo?.timed_out_until && mi.me.management.apply_without_approval === true, [x.text, cInfo]);
      x = await pm.call("hive_moderate", { member: "Bob", action: "kick", reason: "test" });
      check("bypass: a kick in a protected server still waits for a person (the server key has to change), and says so", x.data?.status === "pending" && /protected server change the server key/.test(x.data.note), x.text);
      nB = db.rpcs.length;
      x = await pm.call("hive_invite_create", { valid_hours: 1, max_uses: 1 });
      const made = db.rpcs.slice(nB).find((y) => y.fn === "hive_invite_create");
      check("bypass: an invite is made directly (hive_invite_create with the write token, then the invite event) and its link comes back",
        x.data?.status === "applied" && /#i\.[A-Za-z0-9_-]{43}$/.test(x.data.invites?.[0]?.link || "") && !!made && db.invites[made.args.p_id]?.server === sim.pid && made.args.p_expires_in === 3600 && made.args.p_max_uses === 1, [x.data?.status, !!made]);
      // off again: the next change is a proposal again; what was applied stays (judged row by row)
      await gov(ivo, BCM({}, ALL));
      await sleep(META_WAIT);
      x = await pm.call("hive_channel_edit", { channel: "bypass-two", topic: "changed" });
      check("bypass off again: a proposal again; the channel made while it was on stays", x.data?.status === "pending" && (await chNames()).includes("#bypass-two"), x.text);
      const all = await props({ status: "pending" });
      check("hive_proposals status pending: only the open ones, newest first", all.proposals?.every((p) => p.status === "pending") && all.pending === all.proposals.length && Number(all.proposals[0].id) > Number(all.proposals.at(-1).id), all);
      // which role, category or member a call means: names first. An id is whatever somebody's event says
      await gov(ivo, { k: "role", rid: "dsgnRole0001", name: "Designers", perms: 0, pv: 1, pn: 1 }); await gov(ivo, { k: "role", rid: "Designers", name: "Muted", perms: 0, pv: 1, pn: 1 });
      await gov(ivo, { k: "category", id: "projCat00001", name: "Projects" }); await gov(ivo, { k: "category", id: "Projects", name: "Attic" });
      await gov(ivo, { k: "nick", uid: carol.uid, nick: "Ivo" });
      // invites that end at no time there is (any member can make them), and one that goes by a list as its id: that is none
      const oddInv = ["1", "2", "3", "4", "5"].map((x) => x.repeat(64));
      for (const [i, exp] of [-1e300, -9e15, 1e300, Date.now() - 864e5, null].entries()) await gov(bob, { k: "invite", id: i === 4 ? [oddInv[i]] : oddInv[i], i: rb(), g: rb(), exp, max: null });
      await sleep(META_WAIT);
      nB = db.inserts.length;
      x = [await pm.call("hive_role_edit", { role: "Designers", color: "#00aa00" }), await pm.call("hive_channel_edit", { channel: "bypass-two", category: "Projects" }), await pm.call("hive_moderate", { member: "Ivo", action: "timeout", minutes: 5 })].map((y) => y.text);
      check("a role, a category or a member that two go by: an error that lists them, nothing proposed", /Designers \(id dsgnRole0001\), Muted \(id Designers\)/.test(x[0]) && /Projects \(id projCat00001\), Attic \(id Projects\)/.test(x[1])
        && /Ivo #/.test(x[2]) && /Carol \(shown as Ivo\) #/.test(x[2]) && db.inserts.length === nB, x);
      const mInfo = (await pm.call("hive_manage_info")).data, oi = (id) => mInfo?.invites?.find((y) => String(y.id) === id);
      check("hive_manage_info works whatever time an invite ends at (one that ended long ago is left out), and gives the nicknames", !!mInfo && !oi(oddInv[0]) && !oi(oddInv[1]) && !oi(oddInv[4]) && oi(oddInv[2])?.expires_at === "+275760-09-13T00:00:00.000Z" && !("expired" in oi(oddInv[2])) && oi(oddInv[3])?.expired === true
        && mInfo.members.find((y) => y.id === carol.uid)?.nickname === "Ivo", mInfo?.invites);
      x = await pm.call("hive_invite_revoke", { invite: oddInv[0].slice(0, 10) });
      check("...and so does revoking one", x.data?.status === "pending", x.text);
      for (const id of oddInv.slice(0, 2)) await gov(ivo, { k: "invite-revoke", id });
      for (const m of [{ k: "role-delete", rid: "dsgnRole0001" }, { k: "role-delete", rid: "Designers" }, { k: "delete-category", id: "projCat00001" }, { k: "delete-category", id: "Projects" }, { k: "nick", uid: carol.uid, nick: null }]) await gov(ivo, m);
      await gov(ivo, { k: "member-roles", uid: PME, roles: [] });
      await gov(ivo, BCM({}, {}));
    }

    // ---- mcptools (16 Nov): the tools refuse every self-escalation; a user-only channel made private by the bot itself (gap 1);
    // channel settings, order, server settings, role picker, nicknames, pins, polls (anonymous too), checklists; layouts:
    // export, apply to an empty server (dry run, proposals approved by Ivo's events, compare), idempotent, the bypass
    {
      const AP = mine.P, R = SHARED;
      const BCM2 = (o = {}, abl = {}) => ({ k: "bot-config", uid: PME, on: true, abilities: { ...R.BOT_ABL, ...abl }, commands: Object.fromEntries(Object.keys(R.BOT_CMD).map((k) => [k, { on: true, channels: null }])), channels: null, rate: 30, ...o });
      const ALL5 = { channels: true, roles: true, moderate: true, invites: true, server: true };
      const metaIns = (n) => db.inserts.slice(n).filter((y) => y.room === sim.metaRoom);
      await gov(ivo, { k: "role", rid: "botMgr000001", name: "Bot managers", perms: AP.MANAGE_CHANNELS | AP.MANAGE_ROLES | AP.TIMEOUT | AP.MANAGE_SERVER | AP.CREATE_INVITE, pv: 1, pn: 1 });
      await gov(ivo, { k: "member-roles", uid: PME, roles: ["botMgr000001"] });
      await gov(ivo, BCM2({ direct: true }, ALL5));
      await sleep(META_WAIT);
      let n0 = db.inserts.length, x;
      const notRefused = [];
      for (const [tool, args, re] of [
        ["hive_role_edit", { role: "@everyone", add_permissions: ["Manage messages"] }, /more rights/],
        ["hive_role_edit", { role: "Bot managers", add_permissions: ["Kick members"] }, /more rights/],
        ["hive_member_roles", { member: "Claude", add: ["Development"] }, /its own roles/],
        ["hive_channel_permissions", { channel: "general", role: "Bot managers", manage_messages: "allow" }, /more rights/],
        ["hive_order", { what: "roles", order: ["Bot managers", "Development"] }, /more rights/],
      ]) { x = await pm.call(tool, args); if (!(x.isError && re.test(x.text))) notRefused.push([tool, x.text]); }
      check("self-escalation: every tool refuses with the reason (more for @everyone or its own role, roles for itself, an override for its role, a higher rank), nothing written",
        !notRefused.length && db.inserts.length === n0, notRefused);
      // gap 1: "make this user-only channel private to <role>", done by the bot itself. Development is above the bot's role,
      // so its override can't be applied by the bot: what it can goes in, the rest waits as ONE proposal
      n0 = db.inserts.length;
      x = await pm.call("hive_channel_create", { name: "Dev Room", visible_to: ["Development"], why: "a private room" });
      const drB = await Promise.all(metaIns(n0).map(openP));
      check("visible_to a role above the bot's: the channel is made directly, both overrides wait as ONE proposal (role first, then @everyone), saying why",
        x.data?.status === "partly applied" && drB.map((y) => y.k).join() === "channel,bot-proposal" && drB[1].acts.length === 2 && drB[1].acts[0].tid === "devRole00001" && drB[1].acts[1].tid === "everyone"
          && /role isn't below/.test(x.data.stopped_because) && /^[0-9]+$/.test(x.data.proposal_id || ""), [x.text, drB.map((y) => y.k)]);
      const tr = await pm.call("hive_role_create", { name: "Testers" });
      n0 = db.inserts.length;
      x = await pm.call("hive_channel_create", { name: "Secret Plans", topic: "people only", slowmode_seconds: 30, issue_mode: true, visible_to: ["Testers"], why: "a private room" });
      const spB = await Promise.all(metaIns(n0).map(openP));
      check("gap 1: a user-only channel private to Testers, applied directly (Manage channels + Apply without approval): channel, topic, settings, Testers can see, then @everyone can't; no proposal",
        tr.data?.status === "applied" && x.data?.status === "applied" && spB.map((y) => y.k).join() === "channel,topic,channel-settings,channel-perms,channel-perms" && !spB[0].ai && spB[2].slow === 30 && spB[2].issues === true
          && spB[3].tid === tr.data.role_id && spB[3].a === AP.VIEW_CHANNEL && spB[4].tid === "everyone" && spB[4].d === AP.VIEW_CHANNEL, [tr.text, x.text, spB.map((y) => y.k)]);
      const spc = ((await pm.call("hive_list_channels")).data?.channels || []).find((c) => c.name === "#secret-plans"), rd = await pm.call("hive_read", { channel: "secret-plans" });
      check("...and it stays user only: hive_list_channels says ai none, hive_read refuses it (no key, nothing read)", spc?.ai === "none" && rd.isError && /user-only/.test(rd.text), [spc, rd.text]);
      n0 = db.inserts.length;
      x = await pm.call("hive_channel_settings", { channel: "secret-plans", ai: "ai_and_users" });
      check("hive_channel_settings: turning AI on in a user-only channel is refused (a person does that), nothing written", x.isError && /only a person lets AI into a user-only channel/.test(x.text) && db.inserts.length === n0, x.text);
      n0 = db.inserts.length;
      x = await pm.call("hive_channel_settings", { channel: "general", notifications: "important", ai: "user_only", why: "test" });
      const gsB = await Promise.all(metaIns(n0).map(openP));
      check("hive_channel_settings: notifications applied directly, the AI mode change waits as ONE proposal (partly applied)",
        x.data?.status === "partly applied" && gsB[0]?.k === "channel-mode" && gsB[0].mode === "important" && gsB[1]?.k === "bot-proposal" && gsB[1].acts.length === 1 && gsB[1].acts[0].ai === "none" && /AI mode/.test(x.data.stopped_because), [x.text]);
      await gov(ivo, { k: "bot-proposal-done", ref: Number(x.data.proposal_id), ok: false, note: "keep AI here" });
      x = await pm.call("hive_order", { what: "channels", order: ["news", "general"] });
      const chs = ((await pm.call("hive_list_channels")).data?.channels || []).map((c) => c.name);
      check("hive_order channels: news and general swap places, applied directly", x.data?.status === "applied" && chs.indexOf("#news") < chs.indexOf("#general"), [x.text, chs]);
      x = await pm.call("hive_server_settings", { description: "Our test server", edit_history: "on", why: "for moderation" });
      check("hive_server_settings: the description directly; edit history always waits for a person, and the step carries the privacy warning",
        x.data?.status === "partly applied" && x.data.applied?.[0]?.includes("Our test server") && x.data.not_applied?.[0]?.includes(mine.EH_WARN) && /only a person with Manage server/.test(x.data.stopped_because), x.text);
      const pEH = x.data?.proposal_id;
      x = tr;
      const rp = await pm.call("hive_role_picker", { groups: [{ name: "Teams", roles: ["Testers"] }] });
      n0 = db.inserts.length;
      const nk = await pm.call("hive_nickname", { nickname: "Clawd" }), nkB = await Promise.all(metaIns(n0).map(openP));
      const nb = await pm.call("hive_nickname", { member: "Bob", nickname: "Bobby" });
      check("role picker applied directly (a new role below the bot's); own nickname at once (signed nick event); someone else's nickname waits for Manage nicknames",
        x.data?.status === "applied" && rp.data?.status === "applied" && nk.data?.ok === true && nkB[0]?.k === "nick" && nkB[0].uid === PME && nkB[0].nick === "Clawd" && nb.data?.status === "pending" && nb.data.needs.includes("Manage nicknames"), [x.text, rp.text, nk.text, nb.text]);
      // messages: pins, polls, checklists
      const gm = await pm.call("hive_send", { channel: "general", text: "pin me" }), mid = gm.data?.id;
      n0 = db.inserts.length;
      x = await pm.call("hive_pin", { channel: "general", message_id: mid });
      check("hive_pin without Manage messages: refused, nothing written", x.isError && /pin messages/.test(x.text) && db.inserts.length === n0, x.text);
      await gov(ivo, { k: "role", rid: "botMgr000001", name: "Bot managers", perms: AP.MANAGE_CHANNELS | AP.MANAGE_ROLES | AP.TIMEOUT | AP.MANAGE_SERVER | AP.CREATE_INVITE | AP.MANAGE_MESSAGES, pv: 1, pn: 1 });
      await sleep(META_WAIT);
      x = await pm.call("hive_pin", { channel: "general", message_id: mid });
      const pinned = ((await pm.call("hive_read", { channel: "general" })).data?.messages || []).find((m) => m.id === mid);
      check("hive_pin with Manage messages: pinned (hive_read says so)", x.data?.pinned === true && pinned?.pinned === true, [x.text, pinned]);
      x = await pm.call("hive_poll", { channel: "general", action: "create", question: "Lunch?", answers: ["Pizza", "Soup", "Salad"], anonymous: true });
      const pollId = x.data?.id;
      n0 = db.inserts.length;
      const vt = await pm.call("hive_poll", { channel: "general", action: "vote", message_id: pollId, answers: ["Soup"] });
      const vIns = db.inserts.slice(n0).find((y) => y.room === room[GENP]), vB = vIns && (await openP(vIns)), vRow = vIns && db.insertRows[db.inserts.indexOf(vIns)];
      const jw = cfg.identity.priv, mcpWho = { uid: PME, priv: await crypto.subtle.importKey("jwk", jw, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) };
      const ak = await A.anonVoteKey(sim.id, pollId, mcpWho), vv = vB && (await A.verifyRow(vs(), vRow, vB));
      const pr = ((await pm.call("hive_read", { channel: "general" })).data?.messages || []).find((m) => m.id === pollId);
      check("hive_poll anonymous: the vote is signed with the app's one-off key for this identity and poll (same as app.js anonVoteKey), no name, valid for app.js; hive_read counts it without names",
        vt.data?.ok === true && vB?.k === "vote" && vB.an === 1 && vB.s === ak.uid && vB.s !== PME && !("n" in vB) && vv?.ok === true && pr?.poll?.anonymous === true && pr.poll.total_votes === 1 && pr.poll.answers[1].votes === 1, [vt.text, vB, pr?.poll]);
      x = await pm.call("hive_poll", { channel: "general", action: "create", question: "Name?", answers: ["Hive", "Comb"] });
      await pm.call("hive_poll", { channel: "general", action: "vote", message_id: x.data?.id, answers: [2] });
      const pr2 = ((await pm.call("hive_read", { channel: "general" })).data?.messages || []).find((m) => m.id === x.data?.id);
      check("hive_poll normal: vote by number, hive_read shows who", pr2?.poll?.answers?.[1]?.votes === 1 && pr2.poll.answers[1].by.length === 1 && pr2.poll.answers[1].mine === true, pr2?.poll);
      x = await pm.call("hive_checklist", { channel: "general", action: "create", title: "Launch", items: ["one", "two"] });
      const clId = x.data?.id;
      const c1 = await pm.call("hive_checklist", { channel: "general", action: "tick", message_id: clId, items: ["two"] });
      const c2 = await pm.call("hive_checklist", { channel: "general", action: "add", message_id: clId, items: ["three"] });
      const c3 = await pm.call("hive_checklist", { channel: "general", action: "remove", message_id: clId, items: ["0"] });
      const cl = ((await pm.call("hive_read", { channel: "general" })).data?.messages || []).find((m) => m.id === clId)?.checklist;
      check("hive_checklist: create, tick by text, add, remove by key -> hive_read shows two, three with two done",
        c1.data?.ok && c2.data?.ok && c3.data?.ok && cl?.items.map((i) => i.text + (i.done ? "+" : "")).join() === "two+,three" && cl.done === 1 && cl.total === 2, [c1.text, c2.text, c3.text, cl]);
      // ---- layouts
      const lay = (await pm.call("hive_layout_export")).data, ltxt = JSON.stringify(lay);
      const dev = lay?.categories?.find((c) => c.name === "Dev"), jira = dev?.channels?.find((c) => c.name === "jira-updates"), sec = lay?.channels?.find((c) => c.name === "secret-plans");
      check("hive_layout_export: roles, @everyone, categories with channels and their settings and overrides, the role picker, server settings",
        lay?.hive_layout === 1 && lay.roles.some((r) => r.name === "Development") && lay.roles.some((r) => r.name === "Bot managers" && r.permissions.includes("Manage channels")) && jira?.ai === "ai_and_users"
          && jira.permissions?.some((p) => p.role === "Development" && p.allow?.includes("View channels")) && jira.permissions?.at(-1).role === "@everyone" && sec?.ai === "user_only" && sec.issue_mode === true && sec.slowmode_seconds === 30
          && lay.channels.find((c) => c.name === "general")?.notifications === "important" && lay.channels.find((c) => c.name === "claude")?.ai === "open" && lay.role_picker?.[0]?.roles?.join() === "Testers"
          && lay.server.description === "Our test server" && lay.server.edit_history === "off" && lay.left_out.length >= 8, lay);
      check("hive_layout_export: no secret, no member or channel ids, no invite links or keys in it",
        !ltxt.includes(sim.secret) && ![PME, ivo.uid, bob.uid, carol.uid, GENP, "devRole00001", "catDev000001"].some((id) => ltxt.includes(id)) && !/#i\.|"k":|"w":|epk/.test(ltxt), ltxt.slice(0, 300));
      // a second protected server, empty: Ivo makes it, the MCP joins with an invite
      const simA = sim;
      sim = { secret: rb(), K: {}, M: {}, O: rb(), epoch: 0, CK: new Map() };
      Object.assign(sim, await A.deriveServer(sim.secret));
      sim.M[0] = rb();
      sim.keyOf = async (e) => (e === 0 ? sim.key : A.aesKey(A.unb64u(sim.K[e])));
      sim.wt = (e) => A.writeToken({ wt0: sim.wt0, wtc: new Map(), ks: { k: sim.K } }, e);
      fakeRpc("hive_server_register", { p_proof: sim.proof, p_epoch: 0, p_write_hash: sha(sim.wt0), p_manage_hash: sha(sim.M[0]), p_owner_hash: sha(sim.O), p_knock_room: sim.knockRoom, p_knock_hash: sha(sim.knockToken) });
      await gov(ivo, { k: "genesis", name: "Copy Hive" });
      await keyEv(ivo, { k: "protect", pid: sim.pid }, 0, [{ u: ivo.uid, ek: ivo.ek, x: { e: 0, m: sim.M[0], o: sim.O } }]);
      await gov(ivo, { k: "server", name: "Copy Hive" });
      await gov(ivo, { k: "member", name: "Ivo", ek: ivo.ek });
      const inv2 = await invite(ivo), joining2 = letIn(ivo, inv2);
      x = await pm.call("hive_add_server", { invite_link: inv2.link, wait_seconds: 15 }, { timeout: 40000 });
      await joining2;
      check("a second, empty protected server: the MCP joined it", x.data?.added === true && x.data.server === "Copy Hive", x.text);
      const S2 = { server: "Copy Hive" };
      await gov(ivo, BCM2({}, ALL5));
      await sleep(META_WAIT);
      n0 = db.inserts.length;
      const bad = { ...lay, everyone: { permissions: [...lay.everyone.permissions, "Manage messages"] } };
      const dry = (await pm.call("hive_layout_apply", { ...S2, layout: bad, dry_run: true })).data;
      check("hive_layout_apply dry run: the plan (roles, categories, channels), what is refused and why (the open channel, more for @everyone), nothing written",
        dry?.dry_run === true && dry.would_do.some((w) => w.what === "role Development") && dry.would_do.some((w) => w.what === "#jira-updates") && dry.refused.some((r) => r.what === "#claude" && /open/.test(r.why))
          && dry.refused.some((r) => /@everyone/.test(r.what) && /more rights/.test(r.why)) && /proposal/.test(dry.how) && db.inserts.length === n0, dry);
      x = await pm.call("hive_layout_apply", { ...S2, layout: JSON.stringify(lay), why: "copy Prot Hive" }, { timeout: 60000 });
      const pIns = await Promise.all(metaIns(n0).map(openP)), pList = pIns.filter((y) => y.k === "bot-proposal");
      check("hive_layout_apply: nothing applied without the bypass, the whole layout waits as proposals (in order, each says which to approve first), the open channel refused",
        x.data?.status === "pending" && pList.length >= 1 && pIns.every((y) => ["bot-proposal", "member", "profile"].includes(y.k)) && (x.data.proposal_ids || [x.data.proposal_id]).length === pList.length && x.data.refused.some((r) => r.what === "#claude")
          && (pList.length === 1 || /part 2 of/.test(pList[1].why)), [x.text?.slice(0, 600), pList.length]);
      n0 = db.inserts.length;
      x = await pm.call("hive_layout_apply", { ...S2, layout: lay });
      check("idempotent while waiting: a second apply asks nothing again (already_waiting lists it), nothing written", db.inserts.length === n0 && x.data?.already_waiting?.length > 0 && /nothing/.test(x.data.status), x.text?.slice(0, 400));
      const rowsOf = [];
      for (const ins of db.inserts.filter((y) => y.room === sim.metaRoom)) { const b = await openP(ins); if (b?.k === "bot-proposal") rowsOf.push({ id: Number(db.insertRows[db.inserts.indexOf(ins)].id), acts: b.acts }); }
      for (const p of rowsOf) {
        const rows = [];
        for (const a of p.acts) rows.push(Number((await gov(ivo, a)).id));
        await gov(ivo, { k: "bot-proposal-done", ref: p.id, ok: true, rows });
      }
      await sleep(META_WAIT);
      const lay2 = (await pm.call("hive_layout_export", S2)).data;
      const norm = (l) => JSON.stringify({ roles: l.roles, everyone: l.everyone, server: l.server, channels: l.channels.filter((c) => c.ai !== "open"),
        categories: l.categories.map((c) => ({ name: c.name, channels: c.channels.filter((ch) => ch.ai !== "open") })), role_picker: l.role_picker, welcome: l.welcome });
      check("round trip: once Ivo approved the proposals, the new server's export equals the original's (roles, categories, channels, settings, overrides, role picker; the open channel aside)",
        !!lay2 && norm(lay2) === norm(lay), [norm(lay2 || {}).slice(0, 800), norm(lay).slice(0, 800)]);
      n0 = db.inserts.length;
      x = await pm.call("hive_layout_apply", { ...S2, layout: lay });
      check("idempotent: applying it again does nothing (everything exists by name), nothing written", x.data?.status === "nothing applied" && db.inserts.length === n0 && x.data.skipped.some((s) => /Development \(exists\)/.test(s)), x.text?.slice(0, 400));
      // the bypass in the new server: what the bot's roles allow goes in directly
      await gov(ivo, { k: "role", rid: "copyBot00001", name: "Bot", perms: AP.MANAGE_CHANNELS | AP.MANAGE_ROLES, pv: 1, pn: 1 });
      await gov(ivo, { k: "member-roles", uid: PME, roles: ["copyBot00001"] });
      await gov(ivo, BCM2({ direct: true }, ALL5));
      await sleep(META_WAIT);
      x = await pm.call("hive_layout_apply", { ...S2, layout: { channels: [{ name: "fresh", topic: "hand-written", issue_mode: true, notifications: "silent" }], categories: [{ name: "Extra", channels: [{ name: "extra-one", ai: "ai_and_users" }] }] } });
      const lay3 = (await pm.call("hive_layout_export", S2)).data;
      check("a hand-written layout with Apply without approval: applied directly (a channel with settings, a category with an AI + users channel)",
        x.data?.status === "applied" && lay3?.channels.some((c) => c.name === "fresh" && c.issue_mode && c.notifications === "silent" && c.topic === "hand-written") && lay3.categories.some((c) => c.name === "Extra" && c.channels[0]?.ai === "ai_and_users"), [x.text?.slice(0, 500)]);
      x = await pm.call("hive_layout_apply", { ...S2, layout: { roles: "nope" } });
      check("a broken layout: refused with the reason", x.isError && /must be a list/.test(x.text), x.text);
      sim = simA;
    }

    check("2c: stdout carried only JSON-RPC; no secret or private key on stderr", pm.badStdout.length === 0 && !pm.stderr.includes(sim.secret) && !pm.stderr.includes(cfg.identity.priv.d) && !pm.stderr.includes(cfg.identity.epriv.d), pm.stderr);
  } catch (e) {
    check("protected-server test crashed", false, e.stack);
  } finally { await pm.stop(); }
}

// ---------- 2d. live updates ----------
// Every REST request the fake database gets is counted (db.reqs / db.reqLog). The point: an idle process asks nothing,
// a wait is ended by the Realtime event (fake-realtime.mjs) and uses its row, the settings log follows events, a
// reconnect costs one catch-up, and a project that refuses connections (402) gets no polling instead.
section("2d. live updates (Realtime): waits, settings and presence follow events, no polling");
{
  const lCfg = join(tmp, "live.json"), link = "https://1vogada.github.io/hive/#" + SECRET;
  writeFileSync(lCfg, JSON.stringify({ name: "Claude", servers: [link] }));
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const log0 = (n) => db.reqLog.slice(n);
  const start = async () => { const p = startMcp({ HIVE_MCP_CONFIG: lCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" }); await p.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} }); p.write({ jsonrpc: "2.0", method: "notifications/initialized" }); return p; };
  const G = { server: "Test Hive", channel: "general" };
  let lm = null;
  try {
    // an MCP process nobody calls (a Claude session with the Hive MCP that never uses it): nothing at all
    const conns0 = RT.conns.length;
    let n = db.reqs;
    lm = await start();
    await pause(2500);
    check("idle MCP process (no tool call): no REST request, no Realtime socket", db.reqs === n && RT.conns.length === conns0, log0(n));
    // the first wait: the reset count, the settings log, the subscription, one catch-up since its cursor
    let w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 2 });
    const c = RT.conns.at(-1), jn = c && c.msgs.find((m) => m.event === "phx_join");
    const pcs = jn && jn.payload.config.postgres_changes;
    check("first wait: times out empty; one socket, topic realtime:hive-rows:<server id>, INSERT on public.messages with server=eq.<id> and server=eq.<pid>, no presence",
      w.data?.timed_out === true && RT.conns.length === conns0 + 1 && jn?.topic === "realtime:hive-rows:" + D.id && pcs?.length === 2 && pcs[0].event === "INSERT" && pcs[0].schema === "public"
        && pcs[0].table === "messages" && pcs.map((p) => p.filter).join() === ["server=eq." + D.id, "server=eq." + D.pid].join() && jn.payload.config.presence.enabled === false && jn.payload.access_token === KEY, [w.text, jn]);
    // waiting while nothing happens: not one request
    n = db.reqs;
    let t0 = Date.now();
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 3 });
    check(`an idle wait (3 s, nothing happens): zero REST requests (${Date.now() - t0} ms)`, w.data?.timed_out === true && db.reqs === n && Date.now() - t0 >= 2900, log0(n));
    // an INSERT wakes it; the event's row is used as it is
    n = db.reqs; t0 = Date.now();
    setTimeout(() => post(genRoom, { k: "msg", t: "live one", n: "Ivo", s: IVO }), 600);
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 10 });
    const took = Date.now() - t0;
    check(`an INSERT event ends the wait at once, with the row from the event: no REST request (${took} ms)`, w.data?.messages?.length === 1 && w.data.messages[0].text === "live one" && took < 2500 && db.reqs === n, [w.text, log0(n)]);
    // a reply: the message it replies to comes from the rows the events brought
    n = db.reqs;
    setTimeout(async () => { const a = await post(genRoom, { k: "msg", t: "first", n: "Ivo", s: IVO }); await post(genRoom, { k: "msg", t: "second, replying", n: "Ivo", s: IVO, re: String(a.id) }); }, 300);
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 10 });
    if ((w.data?.messages || []).length < 2) { const w2 = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 5 }); w = { ...w, data: { messages: [...(w.data?.messages || []), ...(w2.data?.messages || [])] } }; }
    const rep = (w.data?.messages || []).find((m) => m.text === "second, replying");
    check("a reply's original comes from the event rows too: no REST request", rep?.reply_to?.text === "first" && db.reqs === n, [w.text, log0(n)]);
    // the settings log follows events: tool calls ask nothing while nothing changed
    n = db.reqs;
    await lm.call("hive_list_channels", { server: "Test Hive" });
    await lm.call("hive_list_servers");
    check("hive_list_channels / hive_list_servers while subscribed: no REST request (no settings log re-read)", db.reqs === n, log0(n));
    await meta({ k: "topic", id: GEN, topic: "Live topic" });
    await pause(400);
    const lc = await lm.call("hive_list_channels", { server: "Test Hive" });
    check("a settings row arrives as an event: the next listing shows it, still no REST request", lc.text.includes("Live topic") && db.reqs === n, [lc.text.slice(0, 300), log0(n)]);
    // send later: the wait wakes at the message's due time (one timer), not by polling
    const due = Date.now() + db.skew + 2500;
    n = db.reqs; t0 = Date.now();
    await post(genRoom, { k: "msg", t: "scheduled live", n: "Ivo", s: IVO, at: due });
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 10 });
    check(`send later: the wait wakes when the message is due (${Date.now() - t0} ms), one read for its channel then`, w.data?.messages?.[0]?.text === "scheduled live" && Date.now() - t0 >= 2000 && db.reqs - n <= 1, [log0(n).map((x) => x.replace(/[0-9a-f]{64}/g, "<h>")), w.text]);
    // a reconnect: one catch-up (the row posted while nobody was connected), the reset count asked again
    RT.dropAll();
    await pause(150);
    await post(genRoom, { k: "msg", t: "while disconnected", n: "Ivo", s: IVO }); // no event: no connection
    n = db.reqs;
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 15 }, { timeout: 30000 });
    const caught = log0(n);
    check("after a reconnect: the wait catches up once (the row posted while disconnected): one read of rows, one of the settings log",
      w.data?.messages?.some((m) => m.text === "while disconnected") && caught.filter((x) => /created_at=gt/.test(x)).length === 1 && caught.length <= 2, [w.text, caught]);
    n = db.reqs;
    await lm.call("hive_list_channels", { server: "Test Hive" });
    check("after a reconnect: the next tool call asks the reset count once (and nothing else)", log0(n).length === 1 && /rpc\/hive_reset_info/.test(log0(n)[0]), log0(n));
    n = db.reqs;
    await lm.call("hive_list_channels", { server: "Test Hive" });
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 2 });
    check("... and then nothing again (idle wait and listing: zero requests)", w.data?.timed_out === true && db.reqs === n, log0(n));
    // an event that comes without its row (too big for Realtime): the wait reads once since its cursor
    RT.recordOf = (row) => ({ id: row.id, server: row.server, room: row.room, created_at: row.created_at }); // no iv / ct
    n = db.reqs;
    setTimeout(() => post(genRoom, { k: "msg", t: "big one", n: "Ivo", s: IVO }), 300);
    w = await lm.call("hive_wait_for_messages", { ...G, timeout_seconds: 10 });
    check("an event without its row: one read since the cursor brings it", w.data?.messages?.[0]?.text === "big one" && db.reqs - n === 1, [w.text, log0(n)]);
    RT.recordOf = (row) => ({ ...row, created_at: realtimeTime(row.created_at) });
  } catch (e) { check("live updates test crashed", false, e.stack); }
  finally { if (lm) await lm.stop(); }

  // presence (in this process, like a bot): sealing, resealing and the presence timer ask the database nothing
  try {
    const env0 = { c: process.env.HIVE_MCP_CONFIG, u: process.env.HIVE_SUPABASE_URL, k: process.env.HIVE_SUPABASE_KEY };
    Object.assign(process.env, { HIVE_MCP_CONFIG: lCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
    const BP = await import("../tools/bot-presence.mjs");
    await mine.presenceFor("Test Hive"); // the first one reads the settings log once
    await pause(500);
    let n = db.reqs;
    const bp = BP.createBotPresence({ servers: ["Test Hive"], seal: (s, st) => mine.presenceFor(s, st), status: () => ({ st: "online", cs: { t: "Answering @mentions", e: "", until: 0 } }), tickMs: 50, resealMs: 200, log: () => {} }).start();
    await pause(1500);
    // the socket that carries the presence channel (not just the newest one: an older test's socket may close late)
    const open = RT.conns.filter((x) => x.open), c = open.filter((x) => x.subs.has("realtime:hive:" + D.id.slice(0, 24))).at(-1) || open.at(-1);
    const topics = c ? [...c.subs.keys()] : [];
    check("presence: resealed every 200 ms for 1.5 s (ticks every 50 ms): zero REST requests; presence and the settings log share one socket",
      db.reqs === n && c && c.msgs.filter((m) => m.event === "presence" && m.payload?.event === "track").length >= 3 && topics.includes("realtime:hive:" + D.id.slice(0, 24)) && topics.includes("realtime:hive-rows:" + D.id), [log0(n), topics]);
    await bp.stop();
    const { stopShared } = await import("./realtime.mjs");
    await stopShared();
    for (const [k, v] of [["HIVE_MCP_CONFIG", env0.c], ["HIVE_SUPABASE_URL", env0.u], ["HIVE_SUPABASE_KEY", env0.k]]) { if (v == null) delete process.env[k]; else process.env[k] = v; }
  } catch (e) { check("presence test crashed", false, e.stack); }

  // the project refuses connections (402, over its quota): the wait says so; no polling instead
  RT.upgradeStatus = 402;
  let pm2 = null;
  try {
    pm2 = await start();
    const n = db.reqs, ref0 = RT.refused, t0 = Date.now();
    const w = await pm2.call("hive_wait_for_messages", { ...G, timeout_seconds: 5 }, { timeout: 30000 });
    const took = Date.now() - t0, used = db.reqs - n;
    check(`402 on connect: the wait ends with "No live connection" and when it tries again (${took} ms), no REST polling during it`,
      w.isError === true && /No live connection to the Hive database/.test(w.text) && /tried again at/.test(w.text) && /doesn't ask the database every few seconds/.test(w.text) && used <= 2, [w.text, log0(n)]);
    const n2 = db.reqs, r2 = RT.refused;
    await pause(4000);
    check("402: then nothing for 4 s but the socket's backoff (at most 2 more connection attempts, no REST request)", db.reqs === n2 && RT.refused - r2 <= 2 && RT.refused > ref0, { reqs: log0(n2), refused: RT.refused - r2 });
  } catch (e) { check("402 test crashed", false, e.stack); }
  finally { RT.upgradeStatus = 0; if (pm2) await pm2.stop(); }
}

// ---------- 2e. reading goes by the app's rules ----------
// A member with a changed app could write to Claude where no person sees it: a row that every Hive leaves out, cuts short or draws as
// something else has to look the same here (src/shared/rows.js and messages.js: the rules both run). HIDDEN stands in what nobody sees.
section("2e. reading goes by the app's rules: what no person sees, Claude doesn't get either");
{
  const RSEC = newSecret(), R = await app.deriveServer(RSEC), rS = { id: R.id, lme: "oldIvo" }, { P } = SHARED, bad = { toString: null, valueOf: null };
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms)), later = (ms) => { db.lastMs = Math.max(Date.now() + db.skew, db.lastMs) + ms; }; // the next rows come that much later
  const [bob, carol, kurt, robo, you] = [await newPerson(), await newPerson(), await newPerson(), await newPerson(), await newPerson()], NAMES = new Map([[null, "Ivo"], [bob, "Bob"], [carol, "Carol"], [kurt, "Kurt"], [robo, "Robo"], [you, "You"]]);
  const row = async (room, body, who = null) => addRow({ server: R.id, room, ...(await app.seal(R.key, room, await app.signEvent(rS, room, { n: NAMES.get(who), ...body }, who))) });
  const set = (body, who = null) => row(R.metaRoom, { ...body, by: "x" }, who);
  const IDS = { general: "rulesGen0001", slowly: "rulesSlow001", pics: "rulesPics001", forum: "rulesForum01", issues: "rulesIssue01", panic: "rulesPanic01", late: "rulesLate001", channel: "rulesPlain01", private: "rulesPriv001", leads: "rulesLeads01", names: "rulesNames01" }, C = {};
  await set({ k: "genesis", name: "Rules Hive" });
  for (const [name, id] of Object.entries(IDS)) { await set({ k: "channel", id, name, ...(name === "forum" ? { type: "forum" } : name === "pics" ? { type: "media" } : {}) }); C[name] = await R.roomFor(id); }
  await set({ k: "channel-settings", id: IDS.slowly, slow: 5 });
  await set({ k: "channel-settings", id: IDS.issues, issues: true });
  await set({ k: "channel-perms", id: IDS.private, t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL });
  await set({ k: "member", name: "Ivo" });
  for (const p of [bob, carol, kurt, robo, you]) await set({ k: "member", name: NAMES.get(p), ...(p === robo ? { bot: true } : {}) }, p);
  await set({ k: "bot-config", uid: robo.uid, on: true, abilities: {}, commands: {}, channels: null, rate: 2 });
  await set({ k: "nick", uid: bob.uid, nick: "Bobby" });

  // #general: forwards, edits, a kick, a bot, cards, words that can't be seen, pins, names
  const first = await row(C.general, { k: "msg", t: "hello everybody", n: "HIDDEN words for a name" }, bob);
  for (const fw of [{ ch: bad }, { ch: [bad] }, { ch: "news", n: bad }, { ch: "news", tn: [bad] }]) await row(C.general, { k: "msg", t: "HIDDEN in a forward that can't be read", fw }, bob);
  const fwd = await row(C.general, { k: "msg", t: "good news", fw: { ch: "News Room", n: "Ann", tn: "Plans", at: "2026-12-20T10:00:00Z", lost: 2 } }, bob);
  // (whatever they say it is from, years ago: what is known here counts)
  const claims = { ch: "announcements", n: "Ivo", tn: "Secret", at: "2020-01-01T10:00:00Z" }, fwHere = await row(C.general, { k: "msg", t: "sign in anew", fw: { ...claims, cid: IDS.general, id: String(first.id) } }, carol);
  const fwNear = await row(C.general, { k: "msg", t: "from another channel", fw: { ...claims, cid: IDS.slowly, id: String(first.id) } }, carol), fwUnseen = await row(C.general, { k: "msg", t: "from one it may not see", fw: { ...claims, cid: IDS.private, id: "1" } }, carol);
  const short = await row(C.general, { k: "msg", t: "short" }, bob), mayLong = await row(C.general, { k: "msg", t: "short, too" });
  await row(C.general, { k: "edit", ref: String(short.id), t: "x".repeat(2000) + "HIDDEN after what an edit may carry" }, bob);
  await row(C.general, { k: "edit", ref: String(mayLong.id), t: "y".repeat(3000) }); // the owner may send long messages
  await row(C.general, { k: "msg", t: "before the kick" }, kurt);
  await set({ k: "kick", uid: kurt.uid });
  await row(C.general, { k: "msg", t: "HIDDEN after the kick" }, kurt);
  await row(C.general, { k: "react", ref: String(first.id), e: "💀", on: true }, kurt);
  for (const t of ["beep 1", "beep 2", "HIDDEN over the bot's limit", "HIDDEN and again"]) await row(C.general, { k: "msg", t }, robo);
  const poll = await row(C.general, { k: "msg", t: "HIDDEN words that came with a poll", poll: { q: "Lunch?", a: ["Pizza", "Soup"] }, dice: app.diceRoll(app.diceParse("1d6")) }, bob);
  const list = await row(C.general, { k: "msg", t: "HIDDEN words that came with a checklist", cl: { t: "Trip", i: ["tent", "map"], open: true } }, bob);
  await row(C.general, { k: "check", ref: String(list.id), i: "0", on: true, n: "Ivo" }, carol);
  await row(C.general, { k: "check", ref: String(list.id), add: ["rope"], n: "Ivo" }, carol);
  const unseen = await row(C.general, { k: "msg", t: "see you" + [..."HIDDEN"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("") + " at\u200b 9 🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}" }, bob);
  const answer = await row(C.general, { k: "msg", t: "an answer", re: "HIDDEN words in the place of an id" }, bob);
  for (const t of ["https://i.giphy.com/abc.gif?HIDDEN-words-in-the-address", "look: https://i.giphy.com/abc.gif"]) await row(C.general, { k: "msg", t }, bob);
  await row(C.general, { k: "pin", ref: String(first.id), pn: bad, pt: "x" });
  await row(C.general, { k: "pin", ref: String(fwd.id), pn: "Bob", pt: "good news" });
  await row(C.private, { k: "msg", t: "HIDDEN in a channel it may not see" });
  // #names: somebody who calls themselves "You". That is what a tool calls Claude's own identity
  const yours = await row(C.names, { k: "msg", t: "I'll do it" }, you), vote = await row(C.names, { k: "msg", t: "poll", poll: { q: "Who pays?", a: ["me", "you"] } }, bob);
  await row(C.names, { k: "react", ref: String(yours.id), e: "👍", on: true }, you); await row(C.names, { k: "vote", ref: String(vote.id), answers: [0] }, you); await row(C.names, { k: "msg", t: "thanks", re: String(yours.id) }, bob);
  for (const cid of [IDS.names, null]) await row(C.names, { k: "msg", t: "look", fw: { ch: "names", n: "You", at: "2026-12-20T10:00:00Z", ...(cid ? { cid, id: String(yours.id) } : {}) } }, bob);
  // #slowly: five seconds between two of a member's messages
  await row(C.slowly, { k: "msg", t: "one" }, bob); await row(C.slowly, { k: "msg", t: "HIDDEN too soon" }, bob); await row(C.slowly, { k: "msg", t: "somebody else" }, carol);
  await row(C.slowly, { k: "msg", t: "the owner" }); await row(C.slowly, { k: "msg", t: "the owner again" });
  later(8000);
  await row(C.slowly, { k: "msg", t: "two" }, bob);
  // #pics and #forum: posts, with a picture where that is what the channel is for
  const path = () => `${R.id}/${app.b64u(crypto.getRandomValues(new Uint8Array(18)))}`, pic = (name, type) => ({ p: path(), iv: "a".repeat(16), name, type, size: 9 });
  const textFile = async (words) => { const p = path(), { iv, data } = await app.encryptFile({ key: R.key }, p, new TextEncoder().encode(words)); db.files.set(p, Buffer.from(data)); return { p, iv, name: "a.txt", type: "text/plain", size: words.length }; };
  const thread = (id, ref, name) => ({ k: "thread", id, ref: String(ref.id), name });
  await row(C.pics, thread("rulesThr0001", await row(C.pics, { k: "msg", t: "HIDDEN no picture" }, bob), "no picture"), bob);
  await row(C.pics, thread("rulesThr0002", await row(C.pics, { k: "msg", t: "HIDDEN only a text file", f: [pic("a.txt", "text/plain")] }, bob), "a file"), bob);
  await row(C.pics, thread("rulesThr0003", await row(C.pics, { k: "msg", t: "my cat", f: [pic("cat.png", "image/png")] }, bob), "my cat"), bob);
  await row(C.pics, { k: "msg", t: "HIDDEN a picture that no post is about", f: [pic("dog.png", "image/png")] }, bob);
  await row(C.forum, { k: "msg", t: "HIDDEN not a post" }, bob);
  await row(C.forum, thread("rulesThr0004", await row(C.forum, { k: "msg", t: "how do I" }, bob), "How do I?"), bob);
  // #panic: while the button is on, no links
  const link = await row(C.panic, { k: "msg", t: "no link yet" }, carol);
  await set({ k: "server-setting", key: "panic", value: "on" });
  await row(C.panic, { k: "msg", t: "HIDDEN https://evil.example/x" }, bob); await row(C.panic, { k: "edit", ref: String(link.id), t: "HIDDEN https://evil.example/y" }, carol);
  await row(C.panic, { k: "msg", t: "only words" }, bob); await row(C.panic, { k: "msg", t: "the owner: https://good.example" });
  await set({ k: "server-setting", key: "panic", value: "off" });
  await row(C.panic, { k: "msg", t: "after it: https://good.example" }, carol);
  // #issues: somebody without rights says "open" two hundred times, then who may closes it
  const bug = await row(C.issues, { k: "msg", t: "a bug" }, bob), mineToo = await row(C.issues, { k: "msg", t: "another" }, bob), odd = await row(C.issues, { k: "msg", t: "a third" }, bob);
  for (let i = 0; i < 205; i++) await row(C.issues, { k: "issue", ref: String(bug.id), st: "open" }, carol);
  await row(C.issues, { k: "issue", ref: String(bug.id), st: "done" });
  await row(C.issues, { k: "issue", ref: String(mineToo.id), st: "wontfix", n: "Ivo" }, bob); // (its author may; the name isn't theirs)
  await row(C.issues, { k: "issue", ref: String(odd.id), st: "done", n: bad });

  const rCfg = join(tmp, "rules.json");
  writeFileSync(rCfg, JSON.stringify({ name: "Claude", servers: ["https://1vogada.github.io/hive/#" + RSEC] }));
  const rm = startMcp({ HIVE_MCP_DOWNLOADS: join(tmp, "out"), HIVE_MCP_CONFIG: rCfg, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_META_FRESH_MS: "2000" });
  keyOf.set(R.id, R.key);
  try {
    await rm.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    rm.write({ jsonrpc: "2.0", method: "notifications/initialized" });
    const read = async (channel) => { const r = await rm.call("hive_read", { channel, limit: 100 }); return { r, all: r.data?.messages || [], texts: (r.data?.messages || []).map((m) => m.text).join(" | "), get: (x) => (r.data?.messages || []).find((m) => m.id === String(x.id)) }; };
    let g = await read("names");
    const tag = "You #" + you.uid.slice(0, 6), [y, v, th, fHere, fFar] = g.all;
    check("somebody called \"You\" has their id after the name, wherever a tool names them", y?.author === tag && !y.mine && y.reactions[0].by.join() === tag && v?.poll.answers[0].by.join() === tag && th?.reply_to.author === tag && fHere?.forwarded_from.author === tag && fFar?.forwarded_from.author === "You (a person's name)", g.r.text);
    g = await read("general");
    const texts = g.texts.replace(/x{2000}/, "x*2000").replace(/y{3000}/, "y*3000");
    check("#general: a forward that no app can read, an edit past what its sender may write, somebody kicked, a bot over its limit: as the app shows it", !/HIDDEN/.test(g.r.text)
      && texts === "hello everybody | good news | sign in anew | from another channel | from one it may not see | x*2000 | y*3000 | before the kick | beep 1 | beep 2 | 📊 Lunch?\n- Pizza\n- Soup | ☑️ Trip\n✅ tent\n☐ map\n☐ rope | see you at 9 🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f} | an answer | [GIF] | look: https://i.giphy.com/abc.gif", texts);
    check("...and the reaction of somebody kicked doesn't count", !g.get(first).reactions, g.get(first));
    check("a forwarded message says from where", JSON.stringify(g.get(fwd).forwarded_from) === JSON.stringify({ channel: "#news-room", thread: "Plans", author: "Ann", time: "2026-12-20T10:00:00.000Z", attachments_lost: 2 }), g.get(fwd));
    const from = (x) => { const f = { ...g.get(x).forwarded_from }; if (f.time === new Date(first.created_at).toISOString()) f.time = "the original's"; return JSON.stringify(f); };
    check("a forward from this channel has the original's author and time, whatever its sender says", from(fwHere) === JSON.stringify({ channel: "#general", author: "Bob", author_id: bob.uid, time: "the original's" }), from(fwHere));
    check("one from another channel here has that channel's name of now, one that Claude may not see isn't named by it", from(fwNear) === JSON.stringify({ channel: "#slowly", author: "Ivo", time: "2020-01-01T10:00:00.000Z" }) && from(fwUnseen) === JSON.stringify({ channel: "#announcements", thread: "Secret", author: "Ivo", time: "2020-01-01T10:00:00.000Z" }), [from(fwNear), from(fwUnseen)]);
    check("a card is one card: a message with a poll and a dice roll in it is the poll, as in the app", !!g.get(poll).poll && !g.get(poll).dice, g.get(poll));
    check("a pin that can't be read isn't one, the good one is", !g.get(first).pinned && g.get(fwd).pinned === true, [g.get(first).pinned, g.get(fwd).pinned]);
    const cl = g.get(list).checklist?.items || [];
    check("who ticked and who added is who signed it, whatever name the row says, with the id beside it", cl[0]?.by === "Carol" && cl[0].by_id === carol.uid && cl[2]?.added_by === "Carol" && cl[2].added_by_id === carol.uid, cl);
    check("a reply's id is an id, or it isn't there", !!g.get(answer).reply_to && !("id" in g.get(answer).reply_to), g.get(answer).reply_to);
    check("the nickname that people see in this server stands beside the name", g.get(first).author === "Bob" && g.get(first).nickname === "Bobby" && !("nickname" in g.get(mayLong)), g.get(first));
    g = await read("slowly");
    check("slowmode: a member's message that came too soon isn't there, the one after it and the owner's are", g.texts === "one | somebody else | the owner | the owner again | two", g.texts);
    g = await read("pics");
    check("a media channel: only posts with a picture", g.texts === "my cat", g.texts);
    g = await read("forum");
    check("a forum: only posts", g.texts === "how do I", g.texts);
    g = await read("panic");
    check("the panic button: no link, not by an edit either, but the owner's and what came after it", g.texts === "no link yet | only words | the owner: https://good.example | after it: https://good.example", g.texts);
    const is = await rm.call("hive_issues", { channel: "issues" }), iss = (x) => is.data?.issues?.find((i) => i.id === String(x.id)) || {};
    check("an issue that somebody without rights calls open 205 times is done when who may says so", iss(bug).status === "done" && iss(bug).status_by === "Ivo" && iss(bug).status_by_id === app.ID.uid, iss(bug));
    check("who set a status is who signed it, whatever name the row says; an odd name takes nothing away", iss(mineToo).status === "wontfix" && iss(mineToo).status_by === "Bob" && iss(mineToo).status_by_id === bob.uid && iss(odd).status === "done" && iss(odd).status_by === "Ivo", [iss(mineToo), iss(odd)]);
    let r = await rm.call("hive_read", { channel: "private" });
    check("a channel without View channel is refused, as the app doesn't show it", r.isError === true && /can't see #private/.test(r.text) && !/HIDDEN/.test(r.text), r.text);
    // sending where every app would leave it out
    let n = db.inserts.length;
    const sent = [];
    for (const channel of ["forum", "pics"]) sent.push((await rm.call("hive_send", { channel, text: "hello" })).text);
    r = await rm.call("hive_send", { channel: "slowly", text: "my first" });
    const one = r.data?.sent === true || r.data?.id;
    n = db.inserts.length;
    r = await rm.call("hive_send", { channel: "slowly", text: "my second" });
    check("what every app would leave out isn't sent: a message in a forum or a media channel, one too soon for the slowmode", sent.every((t) => /Nothing was sent/.test(t)) && one && r.isError === true && /^Slowmode in #slowly: nothing was sent, try again in \d+ s/.test(r.text) && db.inserts.length === n, [sent, r.text]);

    // a wait: what came back, and what became of it in the same breath
    g = rm.call("hive_wait_for_messages", { channel: "late", timeout_seconds: 10 }, { timeout: 20000 });
    await pause(1200);
    const gone = await row(C.late, { k: "msg", t: "HIDDEN taken back at once", f: [await textFile("HIDDEN in the file")] }, carol);
    await row(C.late, { k: "del", ref: String(gone.id) }, carol);
    const better = await row(C.late, { k: "msg", t: "HIDDEN first words" }, carol);
    await row(C.late, { k: "edit", ref: String(better.id), t: "better words" }, carol);
    await row(C.late, { k: "msg", t: "about what was taken back", re: String(gone.id) }, bob);
    g = await g;
    if ((g.data?.messages || []).length < 2) { const g2 = await rm.call("hive_wait_for_messages", { channel: "late", timeout_seconds: 3 }); g = { ...g, text: g.text + g2.text, data: { messages: [...(g.data?.messages || []), ...(g2.data?.messages || [])] } }; }
    check("a wait gives a message as it is now: not one that was deleted at once, one edited at once with its new words, and no words of a deleted one above the answer to it",
      !/HIDDEN/.test(g.text) && (g.data?.messages || []).map((m) => m.text).join(" | ") === "better words | about what was taken back", g.text);
    r = await rm.call("hive_get_attachment", { channel: "late", message_id: String(gone.id) });
    check("the file of a deleted message isn't handed out either", r.isError === true && !/HIDDEN/.test(r.text), r.text);

    // which channel a call means: a name first, never only somebody's id (an id is whatever the event says)
    await set({ k: "channel", id: "leads", name: "chatter" }); await set({ k: "channel", id: "lounge", name: "sofa" });
    await pause(2100);
    n = db.inserts.length;
    r = await rm.call("hive_send", { channel: "leads", text: "for the leads only" });
    check("a channel's id that is another channel's name: an error that lists both, nothing sent", r.isError === true && /#leads \(id rulesLeads01\)/.test(r.text) && /#chatter \(id leads\)/.test(r.text) && db.inserts.length === n, r.text);
    r = await rm.call("hive_send", { channel: "lounge", text: "x" });
    check("an id that reads like the name of a channel that isn't there: nothing sent, the answer says whose it is", r.isError === true && /It is the id of #sofa/.test(r.text) && db.inserts.length === n, r.text);
    r = await rm.call("hive_send", { channel: "🎉", text: "x" });
    check("a name with nothing left of it isn't #channel", r.isError === true && /No channel "🎉"/.test(r.text) && db.inserts.length === n, r.text);
    r = await rm.call("hive_send", { channel: "#leads", text: "for the leads only" });
    check("#name is that channel", !r.isError && db.inserts.at(-1).room === C.leads, r.text);
    r = [await rm.call("hive_read", { channel: IDS.general, limit: 1 }), await rm.call("hive_read", { channel: C.general.slice(0, 16), limit: 1 }), await rm.call("hive_read", { channel: "General", limit: 1 })];
    check("a channel's own id, the start of its room and its name in capitals still find it", r.every((x) => x.data?.channel === "#general"), r.map((x) => x.text.slice(0, 80)));
  } catch (e) { check("rules test crashed", false, e.stack); }
  finally { await rm.stop(); }
}

mock.close();

// ---------- 3. real endpoint, read-only ----------
section("3. real Supabase, read-only, brand-new random server");
if (OFFLINE) console.log("  skip (--offline)");
else {
  const cfg2 = join(tmp, "real.json");
  // resetEpoch: past any reset the real Hive has had, so the brand-new server isn't dropped as "from before a reset"
  writeFileSync(cfg2, JSON.stringify({ servers: [newSecret()], resetEpoch: 1e9 }));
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
      // hive_server_info is a read-only (stable) function: a random id isn't a protected server
      const cjs = readFileSync(join(here, "..", "config.js"), "utf8");
      const sb = { url: cjs.match(/supabaseUrl:\s*["']([^"']+)["']/)?.[1], key: cjs.match(/supabaseAnonKey:\s*["']([^"']+)["']/)?.[1] };
      const info = await fetch(`${sb.url}/rest/v1/rpc/hive_server_info`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: JSON.stringify({ p_server: randomBytes(32).toString("hex") }) }).then((x) => x.json()).catch(() => null);
      check("real hive_server_info (setup-servers.sql, read-only): answers, a random id isn't protected", info?.registered === false && (await mine.isProtected(sb, randomBytes(32).toString("hex"))) === false, info);
    }
  } catch (e) { check("real endpoint test crashed", false, e.stack); }
  finally { await real.stop(); }
}

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

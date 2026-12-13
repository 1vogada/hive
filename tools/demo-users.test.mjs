#!/usr/bin/env node
// Offline tests for tools/demo-users.mjs. No real database, no real server: an in-process fake Supabase (setup-servers.sql's
// hive_post write gate, invites, lobbies; its clock 25 minutes ahead) and a protected server made with app.js's own code
// (sliced out of app.js like mcp/test.mjs does). "Ivo's open Hive" is played here: it lets the demo people in (key event +
// grant) and shares the user-only channels' keys once their roster entries are out, like grantJoin / ckTick in the app.
//
//   node tools/demo-users.test.mjs

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { scriptProblems, parseGap, parseArgs, loadScript } from "./demo-users.mjs";
import { attachRealtime } from "../mcp/fake-realtime.mjs";
import { buildApp } from "./build.mjs"; // app.js as the browser gets it, built from src/

const here = dirname(fileURLToPath(import.meta.url));
const TOOL = join(here, "demo-users.mjs");
let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log("  ok   " + name); }
  else { failed++; console.log("  FAIL " + name + (detail ? "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) : "")); }
}
const section = (t) => console.log("\n" + t);
const tmp = mkdtempSync(join(tmpdir(), "hive-demo-test-"));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- the app's own code, sliced out of app.js (the same slices as mcp/test.mjs) ----------
function loadAppFunctions() {
  const src = buildApp();
  const between = (from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a + 1);
    if (a < 0 || b < 0) throw new Error("app.js changed: can't find " + from);
    return src.slice(a, b);
  };
  const body = [
    "const enc = new TextEncoder(); const dec = new TextDecoder(); const MAX_FILES = 10; const LONG_MAX = 10000;",
    "const store = { json: (k, d = null) => d, get: () => null, set() {}, del() {} };",
    "const gated = () => false, curEpoch = () => 0, epochKey = async (s) => s.key, chanLayer = () => null, ckKey = async () => null, ckVerKey = async () => null;",
    between("function b64u(bytes)", "const rand ="),
    between("const rand =", "// ?demo="),
    between("function clean(s, max)", "function channelSlug"),
    between("function secretFrom(text)", "async function copy("),
    between("async function deriveServer(secret)", "// ---------- identity and signatures"),
    between("// ---------- identity and signatures", "// ---------- transport"),
    between("function cleanFiles(list, plain, serverId)", "const fileCache"),
    between("const VOICE_MAX = 300", "function voiceFile(s, f)"),
    between("const skidOf = ", "// a key from an authorized key event"),
    between("async function writeToken(s, e)", "function layerOf(iv)"),
    between("function layerOf(iv)", "// seal obj for a row"),
    between("// --- wrapping keys to people", "// What a key event gives me."),
    between("async function inviteKeys(raw)", "const inviteLink ="),
    between("function inviteFrom(text)", "// exp: seconds"),
    between("const kidOf = ", "async function ckKey("),
    "return { b64u, unb64u, hex, secretFrom, deriveServer, seal, unseal, canon, signEvent, verifyRow, verifyEvent, uidOf, CLOCK, ID, loadIdentity,"
      + " sha256hex, hkdfHex, aesKey, skidOf, kidOf, writeToken, layerOf, makeWraps, unwrapFrom, inviteKeys, lobbyKeys, inviteFrom };",
  ].join("\n");
  return new Function(body)();
}

// ---------- 1. the script and the argument parsing ----------
section("1. the script (tools/demo-users.json) and arguments");
const real = loadScript();
check("demo-users.json: no problems", scriptProblems(real).length === 0, scriptProblems(real));
check("4 or 5 people, every name ends in \" (demo)\"", real.people.length >= 4 && real.people.length <= 5 && real.people.every((p) => p.name.endsWith(" (demo)")));
check("the bio says it is a demo account", real.about === "Demo account for testing. Not a real person.");
const NEED = ["welcome", "general", "off-topic", "packing", "goods-intake", "stock-shortages", "shipping", "orders", "customer-service", "returns", "dev", "wms-packing-app", "checkout-project", "deploys", "bugs", "improvements", "management"];
const have = real.channels.map((c) => c.channel);
check("every channel of the brief is in it", NEED.every((c) => have.includes(c)), NEED.filter((c) => !have.includes(c)));
check("3 to 8 messages per channel (announcements: at most one, optional)", real.channels.every((c) => (c.channel === "announcements" ? c.messages.length <= 1 && c.optional : c.messages.length >= 3 && c.messages.length <= 8)));
const allText = real.channels.flatMap((c) => c.messages.map((m) => m.text)).join("\n");
check("only fake order numbers (DEMO-24xxx) and tickets (DEMO-1xx / DEMO-9x)", [...allText.matchAll(/DEMO-(\d+)/g)].every((m) => /^24\d{3}$|^1\d\d$|^9\d$/.test(m[1])) && !/#\d{5,}/.test(allText));
check("no real names, emails, phone numbers or links", !/\b(Petr|Chiel|Ivan|Milo|Lisa-Marie|Ivo|Brandon)\b/i.test(allText + JSON.stringify(real.people)) && !/@|https?:|www\.|\+\d{2}|\b0\d{9}\b/.test(allText));
check("replies and reactions are there", allText && real.channels.some((c) => c.messages.some((m) => m.reply_to != null)) && real.channels.some((c) => c.messages.some((m) => (m.react || []).length)));
const bad = scriptProblems({ about: "x", people: [{ id: "a", name: "Anna" }, { id: "b", name: "B (demo)" }], channels: [{ channel: "x", messages: [{ by: "b", text: "hi", reply_to: 0 }, { by: "c", text: "" }, { by: "b", text: "ok", react: [{ by: "b", emoji: "👍👍" }] }] }] });
check("bad scripts are caught (name without (demo), reply forward, unknown person, empty text, two emoji)", bad.length === 5 && /\(demo\)/.test(bad[0]) && bad.some((l) => /reply_to/.test(l)) && bad.some((l) => /one emoji/.test(l)), bad);
check("--gap: default 2-6, single values, ranges, nonsense refused", JSON.stringify(parseGap()) === "[2,6]" && JSON.stringify(parseGap("0")) === "[0,0]" && JSON.stringify(parseGap("1-3")) === "[1,3]" && (() => { try { parseGap("x"); return false; } catch { return true; } })());
check("arguments: --x value, --x=value, flags", (() => { const a = parseArgs(["post", "--server", "Imkershop Test", "--dry-run", "--gap=0"]); return a.cmd === "post" && a.opts.server === "Imkershop Test" && a.opts["dry-run"] === true && a.opts.gap === "0"; })());

// ---------- fake Supabase ----------
const KEY = "test-publishable-key";
const SKEW = 25 * 60e3;
const db = { rows: [], nextId: 1000, lastMs: 0, servers: {}, invites: {}, rpcs: [], failRoom: null, stale: 0, gets: 0 };
let RT = null; // the fake Realtime: every added row goes out as an INSERT event
const isoAt = (ms) => new Date(ms).toISOString();
function stamp() { db.lastMs = Math.max(Date.now() + SKEW, db.lastMs + 1); return isoAt(db.lastMs); }
function addRow({ server, room, iv, ct }) { const row = { id: db.nextId++, server, room, iv, ct, created_at: stamp() }; db.rows.push(row); if (RT) RT.insert(row); return row; }
const sha = (t) => createHash("sha256").update(String(t ?? "")).digest("hex");
class DbError extends Error { constructor(msg, hint, code = "P0001") { super(msg); this.hint = hint; this.code = code; } }
function fakeRpc(fn, a) {
  const raise = (msg, hint) => { throw new DbError(msg, hint); };
  const srv = (id) => { const v = db.servers[id]; if (!v) raise("This server isn't protected (or doesn't exist)."); return v; };
  switch (fn) {
    case "hive_post": {
      const v = srv(a.p_server), h = sha(a.p_token);
      const ok = h === v.write_hash || Object.values(db.invites).some((i) => i.server === a.p_server && i.lobby_room === a.p_room && i.lobby_hash === h && !i.revoked);
      if (!ok) { db.stale++; raise("The server key changed, or you are no longer in this server.", "hive-stale"); }
      if (db.failRoom && a.p_room === db.failRoom) raise("Something went wrong on the database's side (test).");
      if (!(a.p_iv.length >= 8 && a.p_iv.length <= 32) || !(a.p_ct.length >= 1 && a.p_ct.length <= 12000)) raise("check constraint");
      return addRow({ server: a.p_server, room: a.p_room, iv: a.p_iv, ct: a.p_ct });
    }
    case "hive_invite_open": {
      const i = db.invites[sha(a.p_token)];
      if (!i) raise("This invite link doesn't work.");
      if (i.revoked) raise("This invite was revoked.");
      i.uses++;
      return { server: i.server, iv: i.blob_iv, ct: i.blob_ct };
    }
  }
  throw new DbError("Could not find the function public." + fn, "", "PGRST202");
}
const mock = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json", Date: new Date(Date.now() + SKEW).toUTCString() }); res.end(JSON.stringify(body)); };
  if (req.headers.apikey !== KEY) return send(401, { message: "bad key" });
  if (u.pathname.startsWith("/rest/v1/rpc/") && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    const fn = u.pathname.slice("/rest/v1/rpc/".length), args = JSON.parse(raw || "{}");
    try {
      const out = fakeRpc(fn, args);
      db.rpcs.push({ fn, args });
      return send(200, fn === "hive_post" ? { id: out.id, created_at: out.created_at } : out);
    } catch (e) { return send(e.code === "PGRST202" ? 404 : 400, { code: e.code, message: e.message, hint: e.hint || null }); }
  }
  if (u.pathname !== "/rest/v1/messages" || req.method !== "GET") return send(404, { message: "no route" });
  db.gets++;
  let list = db.rows.slice();
  for (const [k, v] of u.searchParams) {
    if (["select", "order", "limit"].includes(k)) continue;
    const [op, ...rest] = v.split("."); const val = rest.join(".");
    const f = { eq: (x) => String(x) === val, gt: (x) => (k === "id" ? Number(x) > Number(val) : String(x) > val) }[op];
    if (!f) return send(400, { message: "op " + op });
    list = list.filter((r) => f(r[k]));
  }
  list.sort((a, b) => a.id - b.id);
  if (u.searchParams.has("limit")) list = list.slice(0, +u.searchParams.get("limit"));
  send(200, list);
});
RT = attachRealtime(mock, { key: KEY });
await new Promise((ok) => mock.listen(0, "127.0.0.1", ok));
const MOCK_URL = `http://127.0.0.1:${mock.address().port}`;
const ENV = { ...process.env, HIVE_SUPABASE_URL: MOCK_URL, HIVE_SUPABASE_KEY: KEY, HIVE_MCP_CONFIG: join(tmp, "must-not-be-used.json") };
delete ENV.HIVE_DEMO_INVITE;
function run(args, env = {}) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [TOOL, ...args], { env: { ...ENV, ...env } });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => ok({ code, out, err, all: out + err }));
  });
}

// ---------- 2. a protected server, made with app.js's code (createServer, rotateKey, ckRotate, createInvite) ----------
section("2. join, let in, roster entries (people, not bots), channel keys");
const person = async (name) => { const A = loadAppFunctions(); await A.loadIdentity(); A.CLOCK.off = SKEW; return { A, name, uid: A.ID.uid, ek: A.ID.ek, lme: ("lme" + name + "xxxxxxxx").slice(0, 12) }; };
const ivo = await person("Ivo"), A = ivo.A, rb = (n = 32) => A.b64u(crypto.getRandomValues(new Uint8Array(n)));
const sim = { secret: rb(), K: {}, M: {}, O: rb(), epoch: 0, CK: new Map() };
Object.assign(sim, await A.deriveServer(sim.secret));
sim.M[0] = rb();
sim.keyOf = async (e) => (e === 0 ? sim.key : A.aesKey(A.unb64u(sim.K[e])));
sim.wt = (e) => A.writeToken({ wt0: sim.wt0, wtc: new Map(), ks: { k: sim.K } }, e);
db.servers[sha(sim.proof)] = { epoch: 0, write_hash: sha(sim.wt0), manage_hash: sha(sim.M[0]) };
const sealFor = async (room, obj, layer = null) => {
  if (layer === "x") { const r = await A.seal(sim.kx, room, obj); return { iv: "x:" + r.iv, ct: r.ct }; }
  const e = sim.epoch, r = await A.seal(await sim.keyOf(e), room, obj);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
};
const gatePost = async (room, sealed, token = null) => fakeRpc("hive_post", { p_server: sim.pid, p_room: room, p_iv: sealed.iv, p_ct: sealed.ct, p_token: token || await sim.wt(sim.epoch) });
const say = async (who, room, body, layer = null) => gatePost(room, await sealFor(room, await who.A.signEvent({ id: sim.id, lme: who.lme }, room, { ...body, n: who.name }), layer));
const gov = (who, obj, layer = null) => say(who, sim.metaRoom, { ...obj, by: who.lme }, layer ?? (obj.k === "keys" || obj.k === "protect" ? "x" : null));
const keyEv = async (who, first, e, list) => { const { epk, w } = await who.A.makeWraps(sim.pid, list); return gov(who, { ...first, e, epk, w }, "x"); };
const rotate = async (members) => {
  const cur = sim.epoch, e = cur + 1, K = rb(), M = rb(), kid = await A.skidOf(K);
  sim.K[e] = K; sim.M[e] = M;
  Object.assign(db.servers[sim.pid], { epoch: e, write_hash: sha(await sim.wt(e)), manage_hash: sha(M) });
  sim.epoch = e;
  const prev = e >= 2 ? await A.seal(await sim.keyOf(e), "hive/prev|" + sim.id + "|" + e, { k: sim.K[cur] }) : null;
  await keyEv(ivo, { k: "keys", rot: true, kid, ...(prev ? { prev } : {}) }, e, members.map((m) => ({ u: m.uid, ek: m.ek, x: { e, k: K } })));
};
const chanKey = async (chId, members) => { // ckRotate: version 1 of a channel's own key
  const k = rb(), list = sim.CK.get(chId) || [], v = list.length + 1, kid = await A.kidOf(k);
  list.push({ v, kid, k }); sim.CK.set(chId, list);
  const { epk, w } = await ivo.A.makeWraps(sim.pid + "|ch|" + chId, members.map((m) => ({ u: m.uid, ek: m.ek, x: { v, k } })));
  await gov(ivo, { k: "chan-keys", id: chId, cv: v, kid, epk, w, rot: true });
};
const ckGrant = async (chId, members) => { // the current version for people who don't have it yet
  const cur = sim.CK.get(chId).at(-1);
  const { epk, w } = await ivo.A.makeWraps(sim.pid + "|ch|" + chId, members.map((m) => ({ u: m.uid, ek: m.ek, x: { v: cur.v, k: cur.k } })));
  await gov(ivo, { k: "chan-keys", id: chId, cv: cur.v, kid: cur.kid, epk, w });
};
const invite = async () => {
  const I = crypto.getRandomValues(new Uint8Array(32)), G = crypto.getRandomValues(new Uint8Array(32));
  const ik = await A.inviteKeys(I), lob = await A.lobbyKeys(G);
  const blob = await A.seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: sim.pid, g: A.b64u(G), n: "Imkershop Test", o: ivo.uid });
  db.invites[ik.id] = { server: sim.pid, blob_iv: blob.iv, blob_ct: blob.ct, lobby_room: lob.room, lobby_hash: sha(lob.token), revoked: false, uses: 0 };
  await gov(ivo, { k: "invite", id: ik.id, i: A.b64u(I), g: A.b64u(G), exp: null, max: null });
  return { I: A.b64u(I), link: "https://1vogada.github.io/hive/#i." + A.b64u(I), id: ik.id, lob };
};
const openRow = async (row) => {
  const l = A.layerOf(row.iv);
  if (row.iv === "plaintext") return JSON.parse(row.ct);
  const key = l.L === "x" ? sim.kx : l.L === "c" ? await A.aesKey(A.unb64u([...sim.CK.entries()].find(([id]) => room[id] === row.room)[1].find((x) => x.v === l.cv).k)) : await sim.keyOf(l.L);
  return A.unseal(key, row.room, l.iv, row.ct);
};
const vs = () => ({ id: sim.id, verCache: new Map(), nonces: new Map() });

await gov(ivo, { k: "genesis", name: "Imkershop Test" });
await keyEv(ivo, { k: "protect", pid: sim.pid }, 0, [{ u: ivo.uid, ek: ivo.ek, x: { e: 0, m: sim.M[0], o: sim.O } }]);
await gov(ivo, { k: "server", name: "Imkershop Test" });
// welcome, general, announcements: user only (no ai field in a protected server); dev: AI + users
const CH = { welcome: "chWelcome001", general: "chGeneral001", announcements: "chAnnounce01", dev: "chDev0000001" };
await gov(ivo, { k: "channel", id: CH.welcome, name: "welcome" });
await gov(ivo, { k: "channel", id: CH.general, name: "general" });
await gov(ivo, { k: "channel", id: CH.announcements, name: "announcements", ann: true });
await gov(ivo, { k: "channel", id: CH.dev, name: "dev", ai: "members" });
await gov(ivo, { k: "member", name: "Ivo", ek: ivo.ek });
const room = {};
for (const [, id] of Object.entries(CH)) room[id] = await sim.roomFor(id);
await rotate([ivo]); // "Reset server key": version 1
for (const id of [CH.welcome, CH.general, CH.announcements]) await chanKey(id, [ivo]);

const script = {
  about: "Demo account for testing. Not a real person.",
  people: [{ id: "sanne", name: "Sanne (demo)", job: "packing" }, { id: "daan", name: "Daan (demo)", job: "developer" }, { id: "noor", name: "Noor (demo)", job: "management" }],
  channels: [
    { channel: "announcements", optional: true, messages: [{ by: "noor", text: "Welcome, this is a test server 🐝" }] },
    { channel: "welcome", messages: [{ by: "noor", text: "Hi all 👋" }, { by: "sanne", text: "Hi! Packing here.", react: [{ by: "noor", emoji: "👋" }] }, { by: "daan", text: "Welcome!", reply_to: 0, react: [{ by: "sanne", emoji: "🐝" }, { by: "noor", emoji: "❤️" }] }] },
    { channel: "dev", messages: [{ by: "daan", text: "Deploying DEMO-103 to the test env." }, { by: "sanne", text: "Thanks!", reply_to: 0 }] },
    { channel: "general", messages: [{ by: "noor", text: "Good morning!" }, { by: "sanne", text: "Morning ☕", reply_to: 0 }] },
  ],
};
const SCRIPT = join(tmp, "script.json");
writeFileSync(SCRIPT, JSON.stringify(script));
const DIR = join(tmp, "people");
const base = ["--dir", DIR, "--script", SCRIPT];

// Ivo's open Hive: lets every join request in (keys admit + grant), then shares the user-only channels' keys with
// everyone whose roster entry (with ek, not a bot) is out
const answered = new Set(), joined = new Map(), granted = new Set(), memberRows = [];
let hiveOpen = true;
async function ivoHive(inv) {
  while (hiveOpen) {
    for (const row of db.rows.filter((x) => x.room === inv.lob.room && !answered.has(x.id))) {
      answered.add(row.id);
      let p;
      try { p = await A.unseal(inv.lob.key, row.room, row.iv, row.ct); } catch { continue; }
      if (!p || p.k !== "join" || p.inv !== inv.id) continue;
      const v = await A.verifyEvent({ id: sim.pid, verCache: new Map(), nonces: new Map() }, row, p);
      if (!v.ok) continue;
      const e = sim.epoch;
      await keyEv(ivo, { k: "keys", admit: { u: v.uid, inv: inv.id, req: String(row.id) } }, e, [{ u: v.uid, ek: p.ek, x: { e, ...(e ? { k: sim.K[e] } : {}) } }]);
      const gw = await A.makeWraps(sim.pid, [{ u: v.uid, ek: p.ek, x: { s: sim.secret } }]);
      const body = await A.signEvent({ id: sim.pid, lme: null }, inv.lob.room, { k: "grant", req: String(row.id), u: v.uid, epk: gw.epk, w: gw.w, n: "Ivo" });
      await gatePost(inv.lob.room, await A.seal(inv.lob.key, inv.lob.room, body));
      joined.set(v.uid, { uid: v.uid, ek: p.ek, name: p.name });
    }
    for (const row of db.rows.filter((x) => x.room === sim.metaRoom && !answered.has(x.id))) {
      answered.add(row.id);
      let p;
      try { p = await openRow(row); } catch { continue; }
      if (!p || p.k !== "member" || !joined.has(p.s)) continue;
      const v = await A.verifyRow(vs(), row, p);
      memberRows.push({ p, ok: v.ok && v.uid === p.s });
      if (p.bot === true || !p.ek || granted.has(p.s)) continue; // the app never wraps a user-only key to an AI member
      granted.add(p.s);
      await sleep(300);
      for (const id of [CH.welcome, CH.general, CH.announcements]) await ckGrant(id, [{ uid: p.s, ek: p.ek }]);
    }
    await sleep(80);
  }
}

const inv = await invite();
// without anyone answering: the join waits, says so, and keeps the request
const gets0 = db.gets;
let r = await run(["join", ...base, "--wait", "3"], { HIVE_DEMO_INVITE: inv.link });
check("join with nobody online: waits, then says to keep Hive open and run join again (exit 2)", r.code === 2 && /still waiting to be let in/.test(r.out) && /Keep Hive open/.test(r.out), r.all);
// no polling: each person looks at the lobby when it starts, again for its own join request's event and when the
// subscription goes live; 3 s of nothing adds no reads (polling every 3 s would have added more)
check("join waits on Realtime events, not by polling: a handful of reads in 3 s for three people, joined to their lobby topic",
  db.gets - gets0 <= 12 && RT.joins >= 1, { gets: db.gets - gets0, joins: RT.joins });
check("the invite was opened once per person (3 uses), from env HIVE_DEMO_INVITE", db.invites[inv.id].uses === 3, db.invites[inv.id].uses);
const files0 = readdirSync(DIR).filter((f) => f.endsWith(".json"));
check("an identity file per person, outside the repo", files0.sort().join() === "daan.json,noor.json,sanne.json", files0);
let cfg = JSON.parse(readFileSync(join(DIR, "sanne.json"), "utf8"));
check("a waiting join is kept like the MCP keeps it (pid, lobby, invite id), the invite link itself nowhere", cfg.pendingJoins?.length === 1 && cfg.pendingJoins[0].inv === inv.id && !JSON.stringify(cfg).includes(inv.I) && !r.all.includes(inv.I));
const hive = ivoHive(inv);
// join again without an invite: keeps waiting for the requests from before; Ivo's Hive lets them in now
r = await run(["join", ...base, "--wait", "40"]);
check("join (no invite: the waiting requests): all three let in and given every channel key, exit 0", r.code === 0 && (r.out.match(/ ok  /g) || []).length === 3 && /all 3 channel keys/.test(r.out), r.all);
check("no second use of the invite", db.invites[inv.id].uses === 3, db.invites[inv.id].uses);
check("join requests carry the demo names", [...joined.values()].map((x) => x.name).sort().join() === "Daan (demo),Noor (demo),Sanne (demo)", [...joined.values()]);
const uids = Object.fromEntries(["sanne", "daan", "noor"].map((id) => { const c = JSON.parse(readFileSync(join(DIR, id + ".json"), "utf8")); return [id, [...joined.values()].find((x) => x.name === c.name).uid]; }));
check("roster entries: signed, {k: member}, name ends in (demo), the demo bio, ECDH key, no bot flag", memberRows.length === 3 && memberRows.every((m) => m.ok && m.p.k === "member" && / \(demo\)$/.test(m.p.name) && /^Demo account for testing\. Not a real person\. Demo role: /.test(m.p.about) && /^[A-Za-z0-9_-]{87}$/.test(m.p.ek) && !("bot" in m.p)), memberRows.map((m) => m.p));
cfg = JSON.parse(readFileSync(join(DIR, "sanne.json"), "utf8"));
check("config: the server secret (not the invite), no waiting join, a signing + ECDH identity", cfg.servers.length === 1 && cfg.servers[0] === sim.secret && !(cfg.pendingJoins || []).length && cfg.identity?.priv?.d && cfg.identity?.epriv?.d);
// (the files, and the settings-log cache the MCP code keeps in .hive-mcp-cache/ next to each config)
const allFiles = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(d, e.name)) : [join(d, e.name)]));
check("nothing in the folder contains the invite", allFiles(DIR).every((f) => !readFileSync(f, "utf8").includes(inv.I)));

r = await run(["status", ...base]);
check("status: each person in \"Imkershop Test\" with all channel keys, a person not a bot", r.code === 0 && (r.out.match(/"Imkershop Test": in, all 3 channel keys/g) || []).length === 3 && /a person, not a bot/.test(r.out), r.all);

// ---------- 3. post ----------
section("3. post: dry run, posting, replies, reactions, idempotency, --again, errors, a key change");
let n0 = db.rows.length;
r = await run(["post", ...base, "--server", "Imkershop Test", "--dry-run"]);
check("--dry-run posts nothing and shows the plan (the announcement skipped: no Send there)", r.code === 0 && db.rows.length === n0 && /#welcome/.test(r.out) && /\[skip: Noor \(demo\) may not post in #announcements/.test(r.out) && /7 would be posted now/.test(r.out), r.all);
n0 = db.rows.length;
r = await run(["post", ...base, "--server", "imkershop test", "--gap", "0"]);
check("post: 7 messages and 3 reactions, exit 0 (the optional announcement skipped quietly)", r.code === 0 && /Done: 7 messages and 3 reactions posted/.test(r.out) && !/Skipped/.test(r.out), r.all);
const posted = [];
for (const row of db.rows.slice(n0)) {
  if (!Object.values(room).includes(row.room)) continue;
  const p = await openRow(row), v = await A.verifyRow(vs(), row, p);
  posted.push({ row, p, ok: v.ok && v.uid === p.s, ch: Object.keys(CH).find((k) => room[CH[k]] === row.room) });
}
const msgs = posted.filter((x) => x.p.k === "msg"), reacts = posted.filter((x) => x.p.k === "react");
check("every row signed by its demo person (the app's verifyRow)", posted.length === 10 && posted.every((x) => x.ok && Object.values(uids).includes(x.p.s)), posted.map((x) => [x.ch, x.p.k, x.ok]));
check("user-only channels sealed with the channel's own key (c1:), never the server key; #dev with the server key (e1:)", posted.filter((x) => x.ch !== "dev").every((x) => x.row.iv.startsWith("c1:")) && posted.filter((x) => x.ch === "dev").every((x) => x.row.iv.startsWith("e1:")));
check("texts, names and order as in the script", msgs.map((x) => `${x.ch}:${x.p.n}:${x.p.t}`).join("|") === "welcome:Noor (demo):Hi all 👋|welcome:Sanne (demo):Hi! Packing here.|welcome:Daan (demo):Welcome!|dev:Daan (demo):Deploying DEMO-103 to the test env.|dev:Sanne (demo):Thanks!|general:Noor (demo):Good morning!|general:Sanne (demo):Morning ☕", msgs.map((x) => x.p.t));
const idOf = (ch, t) => String(msgs.find((x) => x.ch === ch && x.p.t === t).row.id);
check("replies point at the right message (re)", msgs.find((x) => x.p.t === "Welcome!").p.re === idOf("welcome", "Hi all 👋") && msgs.find((x) => x.p.t === "Morning ☕").p.re === idOf("general", "Good morning!"));
check("reactions by the right people on the right messages", reacts.map((x) => `${x.p.e}:${x.p.s === uids.noor ? "noor" : x.p.s === uids.sanne ? "sanne" : "?"}:${x.p.ref === idOf("welcome", "Hi! Packing here.") ? "m1" : x.p.ref === idOf("welcome", "Welcome!") ? "m2" : "?"}`).join() === "👋:noor:m1,🐝:sanne:m2,❤️:noor:m2" && reacts.every((x) => x.p.on === true));
check("messages are marked as typed in Hive (es: native), none in the announcement channel", msgs.every((x) => x.p.es === "native") && !posted.some((x) => x.ch === "announcements"));
const sFile = readdirSync(DIR).find((f) => /^posted-[0-9a-f]{16}\.json$/.test(f));
check("a state file with what was posted", !!sFile && Object.keys(JSON.parse(readFileSync(join(DIR, sFile), "utf8")).posts).length === 7);

n0 = db.rows.length;
r = await run(["post", ...base, "--server", "Imkershop Test", "--gap", "0"]);
check("a second run posts nothing (everything was posted already)", r.code === 0 && db.rows.length === n0 && /everything was posted already/.test(r.out), r.all);

// an error halfway: stops cleanly, keeps what it posted, the next run goes on from there
db.failRoom = room[CH.dev];
n0 = db.rows.length;
r = await run(["post", ...base, "--server", "Imkershop Test", "--gap", "0", "--again"]);
check("--again posts again; a database error stops it with where and why (exit 1)", r.code === 1 && /Stopped at #dev message 0 \(Daan \(demo\)\): Something went wrong/.test(r.err) && /Run the same command again/.test(r.err) && db.rows.length - n0 === 6, r.all);
db.failRoom = null;
// the next run goes on from there; between two of its messages the server key changes (someone was kicked): its write
// token goes stale, it reads the settings log again, gets the new version and goes on
n0 = db.rows.length;
const stale0 = db.stale;
const going = run(["post", ...base, "--server", "Imkershop Test", "--gap", "0.6"]);
for (let i = 0; i < 400 && !db.rows.slice(n0).some((x) => Object.values(room).includes(x.room)); i++) await sleep(25);
await rotate([ivo, ...[...joined.values()]]);
const n1 = db.rows.length;
r = await going;
const after = db.rows.slice(n0).filter((x) => Object.values(room).includes(x.room));
check("the next run goes on where it stopped (4 messages)", r.code === 0 && /Done: 4 messages and 0 reactions/.test(r.out) && after.length === 4, r.all);
const after2 = db.rows.slice(n1).filter((x) => Object.values(room).includes(x.room));
check("a key change halfway: the stale write token refused, caught up, the rest posted under version 2", db.stale > stale0 && after2.length === 3 && after2.filter((x) => x.room === room[CH.dev]).every((x) => x.iv.startsWith("e2:")), { stale: db.stale - stale0, n: after2.length });

// ---------- 4. a bot-marked person is refused; leave ----------
section("4. refusals and leave");
await gov(ivo, { k: "bot-mark", uid: uids.daan, on: true });
r = await run(["post", ...base, "--server", "Imkershop Test", "--again", "--gap", "0", "--channel", "dev"]);
check("a person marked as AI member: their messages are skipped with the reason, the others post", r.code === 3 && /Daan \(demo\): marked as an AI member/.test(r.out) && /Done: 1 message /.test(r.out), r.all);
await gov(ivo, { k: "bot-mark", uid: uids.daan, on: false });
r = await run(["post", ...base, "--server", "Nope Server", "--gap", "0"]);
check("an unknown server: a clear message, nothing posted", r.code === 1 && /None of the demo people is in "Nope Server"/.test(r.err), r.all);
n0 = db.rows.length;
r = await run(["leave", ...base, "--server", "Imkershop Test"]);
const leaves = [];
for (const row of db.rows.slice(n0)) { try { const p = await openRow(row); if (p.k === "leave") leaves.push(p.s); } catch {} }
check("leave: a signed leave for each person, then the kick advice with their names", r.code === 0 && leaves.length === 3 && /Kick/.test(r.out) && /Sanne \(demo\), Daan \(demo\), Noor \(demo\)/.test(r.out), r.all);
cfg = JSON.parse(readFileSync(join(DIR, "sanne.json"), "utf8"));
check("leave: the server is gone from the person's config", cfg.servers.length === 0);
r = await run(["post", ...base, "--server", "Imkershop Test", "--dir", join(here, "..", "tmp-demo")]);
check("the MCP server's own config (HIVE_MCP_CONFIG from the environment) was never touched", !existsSync(join(tmp, "must-not-be-used.json")));
check("--dir inside the repo is refused", r.code === 1 && /outside the repo/.test(r.err) && !existsSync(join(here, "..", "tmp-demo")), r.all);

hiveOpen = false;
await hive;
mock.close();
rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

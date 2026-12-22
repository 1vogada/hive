// tools/calls-server/test.mjs: the ticket service (token.mjs), and the rules the page's worker (calls/e2ee.js) holds
// LiveKit's worker to. Real calls: tools/bench/calls.mjs.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { house, limiter, server, ticket } from "./token.mjs";

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("ok  ", name); };
const secret = "s".repeat(40), room = "ab".repeat(32), HOME = "https://hive.example";

await test("a ticket opens one room, for a minute, without data or a new name", () => {
  const [h, b, sig] = ticket(room, "k", secret, 1e12).split(".");
  assert.equal(createHmac("sha256", secret).update(h + "." + b).digest("base64url"), sig);
  const c = JSON.parse(Buffer.from(b, "base64url"));
  assert.equal(c.exp, 1e9 + 60); assert.equal(c.video.room, room); assert.equal(c.video.canPublishData, false); assert.equal(c.video.canUpdateOwnMetadata, false);
  for (const k of ["roomAdmin", "roomCreate", "roomList", "roomRecord", "ingressAdmin", "hidden"]) assert.equal(c.video[k], undefined);
  assert.match(c.sub, /^[A-Za-z0-9_-]{16}$/);
  assert.notEqual(c.sub, JSON.parse(Buffer.from(ticket(room, "k", secret).split(".")[1], "base64url")).sub);
});
await test("20 tickets a minute and 200 an hour per address", () => {
  let t = 0; const ok = limiter(() => t);
  for (let i = 0; i < 20; i++) assert.equal(ok("a"), true);
  assert.equal(ok("a"), false); assert.equal(ok("b"), true);
  let got = 20;
  for (let m = 1; m < 50; m++) { t = m * 61e3; for (let i = 0; i < 20; i++) if (ok("a")) got++; }
  assert.ok(got <= 200, String(got)); t = 3 * 3600e3; assert.equal(ok("a"), true);
  assert.equal(house("2001:db8:1:2:3:4:5:6"), house("2001:db8:1:2:9::1")); assert.equal(house("::ffff:1.2.3.4"), "::ffff:1.2.3.4");
});
const srv = server({ key: "k", secret, origins: [HOME] });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const ask = (body, o = {}) => fetch(`http://127.0.0.1:${srv.address().port}${o.path || "/token"}`, { method: o.method || "POST", headers: { origin: HOME, ...o.headers }, ...(o.method && o.method !== "POST" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
await test("only Hive's page, only real room numbers", async () => {
  const r = await ask({ room });
  assert.equal(r.status, 200); assert.equal(r.headers.get("access-control-allow-origin"), HOME); assert.ok((await r.json()).token);
  assert.equal((await ask({ room }, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await ask({ room: "lobby" })).status, 400);
  assert.equal((await ask("nonsense")).status, 400);
  assert.equal((await ask({ room }, { path: "/other" })).status, 404);
  assert.equal((await ask(null, { method: "GET" })).status, 405);
  assert.equal((await ask(null, { method: "OPTIONS" })).status, 204);
  assert.notEqual((await ask("x".repeat(5000)).catch(() => ({ status: 413 }))).status, 200);
});
await test("a made-up X-Forwarded-For doesn't get around the limit", async () => {
  let last;
  for (let i = 0; i < 22; i++) last = await ask({ room }, { headers: { "x-forwarded-for": `9.9.9.${i}, 5.5.5.5` } });
  assert.equal(last.status, 429);
});
srv.close(); srv.closeAllConnections();

await test("the worker: encryption can't be switched off by anything the page is told", () => {
  const on = {}, seen = [];
  const self = { addEventListener: (k, f) => { (on[k] ||= []).push(f); }, importScripts: () => {} };
  vm.runInNewContext(readFileSync(new URL("../../calls/e2ee.js", import.meta.url), "utf8"), self);
  const send = (kind, data) => { let stop = false; const e = { data: { kind, data }, stopImmediatePropagation: () => { stop = true; } }; for (const f of on.message) f(e); if (!stop) seen.push(e.data); return !stop; };
  assert.equal(send("enable", { enabled: true }), true);
  assert.equal(send("enable", { enabled: false }), false); assert.equal(send("enable", {}), false);
  assert.equal(send("setSifTrailer", { trailer: 1 }), false);
  for (const k of ["decode", "updateCodec", "setEncrypted"]) { send(k, { encrypted: false }); assert.equal(seen.at(-1).data.encrypted, true); }
  let stop = false; const e = { transformer: { options: { kind: "decode", encrypted: false } }, stopImmediatePropagation: () => { stop = true; } };
  for (const f of on.rtctransform) f(e);
  assert.equal(e.transformer.options.encrypted, true); assert.equal(stop, false);
});
console.log(`\n${n} passed`);

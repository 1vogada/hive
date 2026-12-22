#!/usr/bin/env node
// The push Edge Function (supabase/functions/push/index.ts) with a stand-in for Deno, the database and the push servers:
// the key it makes, the signed pass each push server gets, that a push is empty, and what it refuses. Then sw.js: when a
// push shows something.
import { readFileSync } from "node:fs";
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " -> " + JSON.stringify(got)}`); };
const db = { key: null, down: false, subs: [] }, sent = [], calls = [];
let serve = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: "https://db.example", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}' })[k] }, serve: (f) => { serve = f; } };
const json = (o) => new Response(JSON.stringify(o), { status: 200 });
globalThis.fetch = async (url, o) => {
  if (!url.startsWith("https://db.example/")) { sent.push({ url, ...o }); return new Response(null, { status: url.endsWith("gone") ? 410 : 201 }); }
  const fn = url.split("/").pop(), a = JSON.parse(o.body);
  calls.push({ fn, a, h: o.headers });
  if (db.down) return new Response("no function", { status: 404 });
  if (fn === "hive_push_keys") { if (a.p_pub && !db.key) db.key = { pub: a.p_pub, priv: a.p_priv }; return json(db.key); }
  if (fn === "hive_push_take") return json(db.subs);
  return new Response(null, { status: 204 });
};
const quiet = console.error; console.error = () => {};
await import("data:text/javascript," + encodeURIComponent(readFileSync(new URL("../supabase/functions/push/index.ts", import.meta.url), "utf8")));
const post = (b) => serve(new Request("https://f.example/push", { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b), headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }));
const T1 = "a".repeat(22), T2 = "b".repeat(22), get = () => serve(new Request("https://f.example/push"));

db.down = true;
let r = await get();
check("without setup-devices.sql: says so", r.status === 500 && /run setup-devices.sql/.test(await r.text()), r.status);
db.down = false;
r = await get();
check("opened in a browser: ready, and the key pair is made", r.status === 200 && (await r.text()) === "Hive push is ready" && !!db.key, r.status);
check("the new kind of secret key goes in apikey only", calls.at(-1).h.apikey === "sb_secret_x" && !calls.at(-1).h.Authorization, calls.at(-1).h);
db.subs = [{ id: "1", endpoint: "https://fcm.googleapis.com/fcm/send/abc" }, { id: "2", endpoint: "https://web.push.apple.com/gone" }];
r = await post({ tags: [T1], skip: T2 });
check("a ping: answered without saying who or how many", r.status === 200 && (await r.text()) === '{"ok":true}', r.status);
const take = calls.find((c) => c.fn === "hive_push_take").a;
check("the database gets the tags, the skip and the caller's address", take.p_tags[0] === T1 && take.p_skip === T2 && take.p_ip === "203.0.113.9", take);
check("both devices got an empty push", sent.length === 2 && sent.every((s) => s.method === "POST" && s.body === undefined && s.headers.TTL), sent.map((s) => s.url));
const drop = calls.find((c) => c.fn === "hive_push_drop");
check("the one that is gone is dropped", drop && drop.a.p_ids.join() === "2", drop);
const un = (s) => Buffer.from(s, "base64url");
for (const s of sent) {
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(s.headers.Authorization), c = JSON.parse(un(m[2]));
  const pub = await crypto.subtle.importKey("raw", un(m[4]), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, un(m[3]), Buffer.from(m[1] + "." + m[2]));
  const left = c.exp - Date.now() / 1000;
  check(`the pass for ${new URL(s.url).host}: signed with the stored key, for that server, under a day`, ok && m[4] === db.key.pub && c.aud === new URL(s.url).origin && left > 0 && left < 86400 && /^https:/.test(c.sub), c);
}
const n = sent.length;
for (const b of ["{", {}, { tags: [] }, { tags: ["x"] }, { tags: Array(61).fill(T1) }, { tags: [T1, 5] }]) { r = await post(b); if (r.status !== 400) check("refuses " + JSON.stringify(b).slice(0, 40), false, r.status); }
r = await post("x".repeat(5000));
check("junk and too much of it: refused, nothing sent", r.status === 413 && sent.length === n, r.status);
console.error = quiet;

// --- sw.js
const { runInNewContext } = await import("node:vm");
async function pushed({ wins = [], state = null, vendor = "Google Inc.", hour = 12 } = {}) {
  const on = {}, log = [];
  let live = [], done = null;
  class At extends Date { constructor(...a) { super(...(a.length ? a : ["2026-12-22T12:00:00"])); if (!a.length) this.setHours(hour, 30); } }
  const reg = { showNotification: async (t, o) => { const n = { t, ...o, close: () => { live = live.filter((x) => x !== n); } }; live.push(n); log.push(n); },
    getNotifications: async (f) => live.filter((n) => n.tag === f.tag) };
  const self = { addEventListener: (k, f) => { on[k] = f; }, clients: { matchAll: async () => wins }, registration: reg, navigator: { vendor } };
  runInNewContext(readFileSync(new URL("../sw.js", import.meta.url), "utf8"), { self, MessageChannel: class { constructor() { this.port1 = {}; this.port2 = { postMessage: (m) => this.port1.onmessage({ data: m }) }; } },
    setTimeout: (f) => setTimeout(f, 5), Date: At, caches: { open: async () => ({ match: async () => state && { json: async () => state } }) } });
  on.push({ waitUntil: (p) => { done = p; } });
  await done;
  return { log, live };
}
const win = (answers, visibilityState) => ({ visibilityState, postMessage: (m, [port]) => { if (answers) port.postMessage({ here: true }); } });
const Q = { on: true, from: "22:00", to: "08:00", skip: 0 };
let p = await pushed();
check("Hive closed: one plain \"New message\"", p.live.length === 1 && p.live[0].t === "New message" && p.live[0].tag === "hive-new" && !p.live[0].silent, p);
p = await pushed({ wins: [win(true, "visible")] });
check("Hive open in front: nothing", !p.log.length, p);
p = await pushed({ wins: [win(true, "hidden")] });
check("open in the background: its own notification is enough, this one is silent and gone", !p.live.length && p.log.every((n) => n.silent), p);
p = await pushed({ wins: [win(false, "hidden")] });
check("open but asleep: it shows", p.live.length === 1, p);
p = await pushed({ wins: [win(true, "visible")], vendor: "Apple Computer, Inc." });
check("Safari always gets one (or it takes the permission away), silent and gone", p.log.length === 1 && p.log[0].silent && !p.live.length, p);
p = await pushed({ state: { quiet: Q }, hour: 23 });
check("quiet hours: silent and gone", p.log.length === 1 && p.log[0].silent && !p.live.length, p);
p = await pushed({ state: { quiet: Q }, hour: 9 });
check("after them: it shows", p.live.length === 1, p);
p = await pushed({ state: { dnd: true } });
check("Do not disturb: silent and gone", !p.live.length, p);
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);

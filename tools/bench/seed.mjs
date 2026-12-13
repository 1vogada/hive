// tools/bench/seed.mjs: makes the demo state that speed.mjs and dom.mjs start from and saves it as a Playwright
// storageState file (the page origin's localStorage: the demo "database" plus alice's and bob's identities).
//
//   NODE_PATH=<node_modules with playwright> node tools/bench/seed.mjs <hive url> <out.json> [other origin ...]
//   e.g. node tools/bench/seed.mjs http://127.0.0.1:8791/ /tmp/seed.json http://127.0.0.1:8792
//
// Needs Playwright with its Chromium (see env.mjs; HIVE_SB there if jsDelivr can't be reached) and a Hive checkout
// served by tools/serve-dev.mjs. Demo mode only. Every origin after out.json gets the same state copied, so two
// checkouts served on two ports (base and branch) start from exactly the same servers, keys and rows.
//
// What it makes, as two people in one browser (alice and bob, so messages group, reply and react between two):
//   server "Bench":  #general 400 messages: runs of one to four from each, replies, reactions (some taken back),
//                    edits (some of replied-to messages), two pins, a poll with votes, a checklist with a tick, a
//                    thread with three messages, /silent and /important ones, greentext, code blocks, emoji,
//                    mentions, links, a long folded one; then six of bob's that alice hasn't read (the "new" line)
//                    #big 600 plain messages (three history pages: a 600-row log after two "Load older")
//                    #two 150 messages with a few reactions
//   server "Other":  #general 150 messages
// alice's last place is Bench #general. The text and order come from a fixed pseudo-random sequence; keys, ids and
// times differ per run (so make one state and copy it, as above, rather than seeding each checkout).
// ACCOUNT=1: alice also signs up for a demo account (signed in, so the boot pulls its read markers; the demo's account
// calls take 120 ms each) and has a DM with bob (40 messages, loaded at boot with the DMs). For boot.mjs.
import { writeFileSync } from "node:fs";
import { launch, context, open, settle, realErrors } from "./env.mjs";

const [BASE = "http://127.0.0.1:8791/", OUT = "/tmp/hive-bench-seed.json", ...COPY_TO] = process.argv.slice(2);
const errors = [];
const t0 = Date.now();
const browser = await launch();
const ctx = await context(browser, { errors });
const A = (await open(ctx, BASE, "alice")).page;
const B = (await open(ctx, BASE, "bob")).page;

// ---- a fixed pseudo-random sequence (mulberry32)
let seed = 0x5eed;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const TEXTS = [
  "hey, did the deploy go out?", "**bold** and *italic* and `code` with a [link](https://example.com/docs)",
  "```js\nconst x = 1;\nfunction f(a) { return a * 2; }\nconsole.log(f(x));\n```", "> quoted line\nreply under it", "lol 😂🔥",
  "a longer message that goes on for a while so that it wraps onto a second line in the chat log at normal widths, with some words",
  "||spoiler|| and ~~strike~~", "- list item one\n- list item two\n- three", "ok", "https://example.org/some/path?x=1",
  "@Alice can you look at this?", "@Bob thanks 🙏", "# Heading\nand a line under it", "-# small print here",
  "1. first\n2. second\n3. third", "👍", "🎉🎉🎉", "sure, after lunch", "```py\ndef f(x):\n    return x + 1\n```",
  "see [the notes](https://example.net/notes) ✨", "brb", "this one has a 🐝 in the middle", "`inline` only",
  "no idea tbh", "what about the other branch?", "pushed a fix, can you check again", "🤔",
];
const PLAIN = ["ok", "sounds good", "on it", "done", "looking now", "one sec", "yes", "no", "maybe later", "nice", "👍", "same here",
  "can you send the link?", "it works on my machine", "merging now", "lunch?", "the build is green again"];
const REACTS = ["👍", "😂", "🔥", "❤️", "🎉", "👀", "✅"];
const LONG = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of a long paste that gets folded`).join("\n");

// ---- page side: post one event, return the new row's id
const post = (page, srv, ch, p) => page.evaluate(async ([srv, ch, p]) => {
  const g = window.hiveGov, s = g.S.servers.get(srv);
  const chId = [...s.channels.values()].find((c) => c.name === ch).id;
  const row = await g.sendEvent(s, chId, p);
  return String(row.id);
}, [srv, ch, p]);
const who = (w) => (w === "a" ? A : B);

// ---- servers, channels, bob joins
const mk = await A.evaluate(async () => {
  const g = window.hiveGov;
  g.setName("Alice");
  const rid = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, "-").replace(/\//g, "_");
  const made = {};
  for (const name of ["Other", "Bench"]) {
    await g.createServer(name);
    const s = [...g.S.servers.values()].pop();
    if (name === "Bench") for (const ch of ["big", "two"]) await window.hiveBots.sendGov(s, { k: "channel", id: rid(), name: ch });
    made[name] = { id: s.id, secret: s.secret };
  }
  return made;
});
await B.evaluate(async (mk) => {
  const g = window.hiveGov;
  g.setName("Bob");
  for (const k of ["Other", "Bench"]) await g.joinSecret(mk[k].secret);
}, mk);
for (const p of [A, B]) await p.waitForFunction((mk) => ["Other", "Bench"].every((k) => {
  const s = window.hiveGov.S.servers.get(mk[k].id);
  return s && s.ready && [...s.channels.values()].length >= (k === "Bench" ? 3 : 1);
}), mk, { timeout: 30000 });
const BENCH = mk.Bench.id, OTHER = mk.Other.id;

// runs of one to four messages, taking turns
function authors(n) {
  const out = [];
  let w = "a";
  while (out.length < n) { const len = 1 + Math.floor(rnd() * 4); for (let i = 0; i < len && out.length < n; i++) out.push(w); w = w === "a" ? "b" : "a"; }
  return out;
}

// ---- Bench #general: 400 messages and the events about them
const ids = [], by = [], on = new Set(); // on: "msgIndex|emoji|who" of reactions that are on
const au = authors(400);
for (let i = 0; i < 400; i++) {
  const w = au[i];
  let p = { k: "msg", t: pick(TEXTS) + (i % 7 === 0 ? " #" + i : "") };
  if (i % 11 === 5 && i > 10) p.re = ids[i - 1 - Math.floor(rnd() * Math.min(60, i - 1))]; // a reply
  if (i === 40 || i === 260) p.t = LONG;
  if (i === 77) { p.t = "quiet one"; p.sl = true; }
  if (i === 233) { p.t = "everyone read this"; p.im = true; }
  if (i === 120 || i === 340) { p.t = ">be me\n>run benches\n>it's fast"; p.gt = true; }
  if (i === 300) p = { k: "msg", t: "📊 Lunch?", poll: { q: "Lunch?", a: ["Pizza", "Sushi", "Salad"], multi: false } };
  if (i === 320) p = { k: "msg", t: "☑️ Release\n☐ Tests\n☐ Notes\n☐ Deploy", cl: { t: "Release", i: ["Tests", "Notes", "Deploy"] } };
  ids.push(await post(who(w), BENCH, "general", p)); by.push(w);
  // reactions, some taken back
  if (rnd() < 0.14) {
    const j = Math.max(0, i - Math.floor(rnd() * 30)), e = pick(REACTS), r = rnd() < 0.5 ? "a" : "b", key = j + "|" + e + "|" + r;
    await post(who(r), BENCH, "general", { k: "react", ref: ids[j], e, on: !on.has(key) });
    if (on.has(key)) on.delete(key); else on.add(key);
  }
  // an edit of one of the author's own recent messages
  if (rnd() < 0.045) {
    const mine = []; for (let j = Math.max(0, i - 40); j <= i; j++) if (by[j] === w && j !== 300 && j !== 320) mine.push(j);
    if (mine.length) await post(who(w), BENCH, "general", { k: "edit", ref: ids[pick(mine)], t: "edited: " + pick(TEXTS) });
  }
  if (i === 150 || i === 330) await post(A, BENCH, "general", { k: "pin", ref: ids[i - 5], on: true, pn: by[i - 5] === "a" ? "Alice" : "Bob", pt: "pinned message", pat: new Date().toISOString() });
  if (i === 305) { await post(A, BENCH, "general", { k: "vote", ref: ids[300], answers: [1] }); await post(B, BENCH, "general", { k: "vote", ref: ids[300], answers: [0] }); }
  if (i === 325) await post(B, BENCH, "general", { k: "check", ref: ids[320], i: "0", on: true });
  if (i === 350) { // a thread on an earlier message, three messages in it
    const tid = await A.evaluate(async ([srv, ref]) => {
      const g = window.hiveGov, s = g.S.servers.get(srv), chId = [...s.channels.values()].find((c) => c.name === "general").id;
      const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, "-").replace(/\//g, "_");
      await g.sendEvent(s, chId, { k: "thread", id, ref, name: "Side chat" });
      return id;
    }, [BENCH, ids[348]]);
    for (const [w2, t] of [["a", "taking this here"], ["b", "ok, what's up?"], ["a", "the numbers look off"]]) {
      await who(w2).waitForFunction(([srv, tid]) => { const s = window.hiveGov.S.servers.get(srv); return s.thr && s.thr.byId.get(tid); }, [BENCH, tid]);
      await who(w2).evaluate(async ([srv, tid, t]) => { const s = window.hiveGov.S.servers.get(srv); await window.hiveChan.sendThreadEvent(s, s.thr.byId.get(tid), { k: "msg", t }); }, [BENCH, tid, t]);
    }
  }
  if (i % 50 === 49) console.log(`#general ${i + 1}/400 (${Math.round((Date.now() - t0) / 1000)} s)`);
}

// ---- #big 600, #two 150, Other #general 150
async function fill(srv, ch, n, reacts = 0) {
  const a = authors(n), list = [];
  for (let i = 0; i < n; i++) {
    list.push(await post(who(a[i]), srv, ch, { k: "msg", t: pick(PLAIN) + (i % 9 === 0 ? " (" + i + ")" : "") }));
    if (reacts && rnd() < reacts) await post(who(a[i] === "a" ? "b" : "a"), srv, ch, { k: "react", ref: list[Math.max(0, i - 3)], e: pick(REACTS), on: true });
    if (i % 100 === 99) console.log(`${ch} ${i + 1}/${n} (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
}
await fill(BENCH, "big", 600);
await fill(BENCH, "two", 150, 0.08);
await fill(OTHER, "general", 150, 0.05);

// ---- ACCOUNT=1: alice's demo account (made in the sign-in dialog that a boot can end with) and a DM with bob
if (process.env.ACCOUNT) {
  const bob = await B.evaluate(() => ({ uid: window.hiveDm.ID.uid, ek: window.hiveDm.ID.ek }));
  await A.evaluate(() => sessionStorage.setItem("hive-then-as-alice", "signin"));
  await A.reload();
  await A.waitForSelector("#dlgAccount[open]", { timeout: 60000 });
  await A.click("#dlgAccount .link-btn:has-text('Create an account')");
  const f = A.locator("#dlgAccount input");
  await f.nth(0).fill("alicebench"); await f.nth(1).fill("bench-password-1"); await f.nth(2).fill("bench-password-1");
  await A.click("#dlgAccount button[type=submit]");
  await A.check("#accSaved", { timeout: 60000 });
  await A.click("#dlgAccount button.primary:has-text('Done')");
  await A.waitForFunction(() => window.hiveDm.account.token && window.hiveDm.readSync.ok(), null, { timeout: 60000 });
  await A.evaluate(async (bob) => { await window.hiveDm.dmOpenWith(bob.uid, { ek: bob.ek, n: "Bob" }); }, bob);
  await A.waitForFunction(() => { const s = window.hiveDm.cur(); return s && s.dm; }, null, { timeout: 30000 });
  for (let i = 0; i < 40; i++) await A.evaluate((t) => window.hiveDm.submitComposer(t), pick(PLAIN) + " (dm " + i + ")");
  await settle(A, 800);
}

// ---- alice reads #general, then looks at #two while bob writes six more there: unread for her ("new" line)
await A.evaluate(async (srv) => {
  const g = window.hiveGov, s = g.S.servers.get(srv);
  await g.openServer(srv);
  const ch = (n) => [...s.channels.values()].find((c) => c.name === n).id;
  await window.hiveChan.openChannel(s, ch("general"));
  await new Promise((r) => setTimeout(r, 1500)); // read (scanReads)
  await window.hiveChan.openChannel(s, ch("two"));
}, BENCH);
for (let i = 0; i < 6; i++) await post(B, BENCH, "general", { k: "msg", t: pick(TEXTS) });
await settle(A, 800); await settle(B, 800);
await B.close(); // bob's tab goes; alice's stays the one whose state is saved
const gen = await A.evaluate((srv) => {
  const s = window.hiveGov.S.servers.get(srv);
  const id = [...s.channels.values()].find((c) => c.name === "general").id;
  localStorage.setItem("hive-as-alice:hive-last", srv); // next start: Bench #general
  localStorage.setItem("hive-as-alice:hive-chan-" + srv, id);
  return id;
}, BENCH);
if (process.env.ACCOUNT) await A.evaluate(() => window.hiveDm.readSync.sync()); // read markers up on the account, as 3 s after reading
await settle(A, 500);

// ---- save, and copy to the other origins
const st = await ctx.storageState();
const from = new URL(BASE).origin;
const mine = st.origins.find((o) => o.origin === from);
for (const o of COPY_TO) { const origin = new URL(o).origin; if (origin !== from) st.origins.push({ origin, localStorage: mine.localStorage.map((x) => ({ ...x })) }); }
writeFileSync(OUT, JSON.stringify(st));
const size = mine.localStorage.reduce((n, x) => n + x.name.length + x.value.length, 0);
console.log(JSON.stringify({ out: OUT, origins: st.origins.map((o) => o.origin), bench: BENCH, other: OTHER, general: gen, localStorageChars: size, seconds: Math.round((Date.now() - t0) / 1000) }));
const real = realErrors(errors);
console.log(real.length ? "ERRORS:\n" + real.join("\n") : "no page errors", `(${errors.length - real.length} blocked requests)`);
await browser.close();
process.exit(real.length ? 1 : 0);

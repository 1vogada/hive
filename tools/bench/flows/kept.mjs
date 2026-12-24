// messages of mine that aren't out, when something around them goes wrong: the page is thrown away, the answer gets lost, the server is down, their channel
// changes, another tab or device is at it too (src/chat/outbox.js, src/chat/delivery.js). What one can do with them: unsent.mjs
import {
  act, again, cancel, copied, cut, gone, heard, hers, hush, key, line, lost, menu, net, once, page, plainBob, run, says, second, seen, sent, thread, thrown, to, under, uploads, waits, write,
} from "../writing.mjs";

const unsent = (t, who = "alice") => run(t, who, `return everyUnsent().map(([, m]) => m.t + "!" + m.state)`);
const outbox = (t, who = "alice") => run(t, who, `return JSON.parse(store.get("hive-outbox") || "[]").map((e) => e.p.t)`);
const has = (t, words, ms = 9000, who = "bob") => t.until(who, `return boxFor(s, s.current).rows.some((m) => m.t === ${JSON.stringify(words)})`, ms).then((x) => x === true);
const all = async (t) => { for (const who of ["alice", "bob"]) await run(t, who, "await catchUp(s); return 0"); await t.wait(500); }; // both have read what they missed
const hide = (t, ch) => run(t, "alice", `const id = chan("${ch}").id; await sendGov(s, { k: "channel-perms", id, t: "m", tid: s.me, a: P.VIEW_CHANNEL, d: 0 }); await sendGov(s, { k: "channel-perms", id, t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }); return 0`);
const poll = (t, hours = 1) => run(t, "alice", `postTarget("main").post({ k: "msg", t: "📊 Pizza?", poll: { q: "Pizza?", a: ["yes", "no"], multi: false, end: laterFrom(BOX.main.d) + ${hours} * 3600e3 } }); return 0`);

export const cases = {
  "a phone throws the page away": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await says(t, "alice", "one");
    await to(t, "design"); await uploads(t, "off"); await write(t, "a long story about the harbour", ["a.txt"]); await t.wait(300); const u = await under(t); await to(t, "general"); await net(t, 60000); await write(t, "the address is 12 Hill Road"); await t.wait(200); const kept = await outbox(t);
    await thrown(t); const now = [await sent(t, "general"), await sent(t, "design"), await seen(t)];
    t.ok("one is on its way, one waits with its photo: as long as I look at Hive the page itself has them", u[1].endsWith("Keep this tab open, its files aren't saved · Try now · Delete") && !kept.length, [u, kept]);
    t.ok("both are there afterwards", now[0].at(-1) === "the address is 12 Hill Road!queued" && now[1].join() === "a long story about the harbour!failed" && now[2] === "|-|-", now);
    t.ok("the first goes out by itself, once", await has(t, "the address is 12 Hill Road") && (await t.wait(700), await hers(t)).join() === "one,the address is 12 Hill Road" && !(await unsent(t)).some((x) => /Hill/.test(x)), [await hers(t), await unsent(t)]);
    await to(t, "design"); t.ok("the other one says what is missing", (await under(t)).join() === "Its files weren't up yet when Hive was closed, so they are gone · Send without it · Delete", await under(t));
  },
  "it is put away, and comes back": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await net(t, 2500); await write(t, "see you at nine"); await t.wait(150);
    const look = (hidden) => run(t, "alice", `Object.defineProperty(document, "hidden", { get: () => ${hidden}, configurable: true }); document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); return 0`);
    await look(true); await t.wait(100); const kept = await outbox(t), [other, ev] = await second(t); await t.wait(500); const there = await ev(`return boxFor(s, chan("general").id).rows.map((m) => m.t + (m.local ? "!" + m.state : ""))`); await look(false); await gone(t); await t.wait(800);
    t.ok("another tab leaves it alone as long as that page is there", kept.join() === "see you at nine" && !there.length, [kept, there]); t.ok("it goes out once, and nothing stays behind", (await hers(t)).join() === "see you at nine" && !(await outbox(t)).length, [await hers(t), await outbox(t)]); await other.close();
  },
  "it got there, and I didn't hear of it": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await t.page("bob"); await says(t, "alice", "one");
    await lost(t); await write(t, "my door code is 1234"); await t.wait(200); await cut(t, "off"); const u = await under(t); await act(t, "Delete"); await t.wait(150); const mine = await sent(t, "general"); await cut(t, ""); await all(t); await t.wait(500);
    t.ok("deleted here: then it is deleted for everyone, and I am told", /^Waiting for the internet/.test(u.join()) && mine.join() === "one" && (await line(t)) === "Your message had gone out already. It is deleted now" && (await hers(t)).join() === "one,my door code is 1234!deleted", [u, mine, await line(t), await hers(t)]); await hush(t);
    await lost(t); await write(t, "and my alarm is off"); await t.wait(200); await act(t, "Delete"); await t.wait(400); await all(t); t.ok("... right away, when only the answer was lost", (await line(t)) === "Your message had gone out already. It is deleted now" && (await hers(t)).at(-1) === "and my alarm is off!deleted", [await line(t), await hers(t)]); await hush(t);
    await menu(t, "laterBtn", "In 1 hour"); await lost(t); await write(t, "happy birthday"); await t.wait(1000); await cut(t, "off"); await act(t, "Delete"); await t.wait(150); await cut(t, ""); await all(t); await t.wait(600);
    t.ok("the same with one that is scheduled", (await line(t)) === "Your message had gone out already. It is deleted now" && !(await waits(t, "general")).length, [await line(t), await waits(t, "general")]); await hush(t);
    t.fine = /524|Failed to fetch/; await lost(t, `Object.assign(new Error("error code: 524"), { details: "", hint: "", code: "" })`); await write(t, "see you at nine"); await t.wait(300); const red = await under(t); await act(t, "Retry"); await t.wait(500); await all(t);
    t.ok("an answer that says nothing, and Retry: the others have it once", red.join() === "Couldn't send · Retry · Delete" && (await hers(t)).filter((x) => x === "see you at nine").length === 1 && !(await under(t)).length, [red, await hers(t), await under(t)]);
    await p.locator("#text").click(); await key(p, "ArrowUp"); await t.wait(100); t.ok("it is an ordinary message now", /\{edit\}/.test(await seen(t)), await seen(t));
  },
  "two tabs: one sends it, and it is deleted in the other": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await says(t, "alice", "one"); const [other, ev] = await second(t); await ev(`window.__send = s.conn.send; s.conn.send = async () => { throw new TypeError("Failed to fetch"); }; return 0`);
    await net(t, "off"); await write(t, "my door code is 1234"); await t.wait(300); await ev(`obFlush(s); return 0`); await t.wait(400); await ev(`s.conn.send = async (...a) => { await new Promise((r) => setTimeout(r, 1200)); return window.__send.apply(s.conn, a); }; obFlush(s); return 0`); await t.wait(500);
    const there = await ev(`return boxFor(s, chan("general").id).rows.map((m) => m.t + (m.local ? "!" + m.state : ""))`); await act(t, "Delete"); await t.wait(150); const here = await sent(t, "general"); await t.until("bob", `return boxFor(s, s.current).rows.some((m) => m.deleted)`, 5000).catch(() => {});
    t.ok("it goes for everyone", there.at(-1) === "my door code is 1234!sending" && here.join() === "one" && (await hers(t)).join() === "one,my door code is 1234!deleted", [there, here, await hers(t)]); await other.close();
  },
  "no room left in this browser": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await net(t, "off"); t.fine = /quota/i;
    await run(t, "alice", `let n = 0; for (let size = 1 << 20; size >= 1; size >>= 1) for (;;) { try { localStorage.setItem("zz-full-" + n, "x".repeat(size)); n++; } catch { break; } } return 0`);
    await write(t, "the address is 12 Hill Road"); await t.wait(300); const u = await under(t), asked = await again(t); await t.p.alice.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("zz-full-")) localStorage.removeItem(k); });
    t.ok("it says that it isn't saved, and the browser asks", u.join() === "Waiting for the internet, then it sends itself. Keep this tab open, this browser has no room left to save it · Try now · Delete" && asked.join() === "beforeunload", [u, asked]);
  },
  "the server is down for a while": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await t.page("bob"); await net(t, "off"); for (const w of ["one", "two"]) await write(t, w); await t.wait(200); const u = await under(t); t.fine = /unavailable right now/;
    await run(t, "alice", `s.conn.send = async () => { throw Object.assign(new Error("The Hive database is unavailable right now. Hive stops asking it until 10:42."), { code: "hive-brake", hint: "hive-brake", details: null }); }; obFlush(s); return 0`); await t.wait(700); const v = await under(t);
    t.ok("that isn't my internet: it says so", u.length === 2 && u.every((x) => /^Waiting for the internet, then it sends itself/.test(x)) && v.length === 2 && v.every((x) => x === "Waiting for the server, then it sends itself · Try now · Delete"), [u, v]);
    await p.locator("#log .msg.pending").last().click({ button: "right", position: { x: 200, y: 12 } }); await t.wait(150); const m = await t.text("alice", ".mn-head"); await key(p, "Escape"); t.ok("its menu too", m.join() === "Waiting for the server | It sends itself when the server answers again", m);
    await net(t, "on"); await t.wait(700); t.ok("it is back: both go out, in their order", (await hers(t)).join() === "one,two" && !(await under(t)).length, [await hers(t), await under(t)]);
    const why = await run(t, "alice", `const e = (m, st, x) => obWhy(dbErr({ message: m, ...x }, st)); return [e("<html><h1>502 Bad Gateway</h1></html>", 502), e("error code: 524", 524), e("Too many", 429), e("TypeError: Failed to fetch", 0), e("new row violates row-level security", 403, { code: "42501" }), e("upstream request timeout", 504, { code: "X" })]`);
    t.ok("which answers are the server's, the internet's, or a no", why.join("|") === "srv|srv|srv|||srv" && why[4] === null, why);
  },
  "in a thread, and Hive is opened again somewhere else": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await to(t, "design"); await to(t, "design", "bob"); await thread(t); await run(t, "alice", `await openThread(s, "thr1111111111111"); return 0`); await t.wait(300); await net(t, "off");
    await write(t, "we leave at nine", [], "tText"); await t.wait(200); const u = await under(t, "alice", "#threadLog"); await run(t, "alice", "leaveThread(); return 0"); await to(t, "general"); await again(t);
    const got = await t.until("bob", `const x = s.thr && s.thr.byId.get("thr1111111111111"); return x && x.box.rows.some((m) => m.t === "we leave at nine")`, 9000).catch(() => false); t.ok("it goes out, though nobody has opened that channel", /^Waiting for the internet/.test(u.join()) && got === true && !(await outbox(t)).length, [u, got, await outbox(t)]);
  },
  "a photo in a channel that is made private without me": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t, "bob"); await page(t); await plainBob(t, `{ k: "channel-settings", id: chan("design").id, slow: 0 }`); await t.until("bob", `return !(s.g.memberRoles.get(s.me) || []).length`);
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "boats" }); return 0`); await t.until("bob", `return !!chan("boats")`);
    await to(t, "design", "bob"); await uploads(t, "off", "bob"); await write(t, "it waits", ["a.txt"], "text", "bob"); await t.wait(300); await to(t, "general", "bob"); await hide(t, "design"); await t.until("bob", `return !canSee(s, chan("design").id)`); await run(t, "bob", "obFlush(s); return 0"); const l = await heard(t, "bob", 1000), c = l.length ? await copied(t, "bob") : ""; await hush(t, "bob");
    t.ok("it waits there: with the next try I hear that it can't go, and can copy it", l.join() === "Your message in #design wasn't sent. You don't have permission to send messages in this channel Copy what you wrote" && c === "it waits", [l, c]);
    await to(t, "boats", "bob"); await uploads(t, 1500, "bob"); await write(t, "it goes up", ["b.txt"], "text", "bob"); await t.wait(150); await hide(t, "boats"); const l2 = await heard(t, "bob", 2600); t.ok("it goes up just then: the same", l2.length === 1 && /Copy what you wrote$/.test(l2[0]) && !(await sent(t, "boats")).length, [l2, await sent(t, "boats")]);
    const asked = await again(t, "bob"); t.ok("nobody can find them there any more, so the browser doesn't ask about them", !asked.length, asked); await p.bringToFront();
  },
  "an open channel is encrypted, and a photo waits there": async (t) => {
    await t.server({ protect: true, people: ["bob"] }); await page(t); await page(t, "bob"); t.fine = /Failed to fetch/; // (his app hands out keys, and that fails as well)
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "claude", plain: true }); return 0`); await t.until("bob", `const c = chan("claude"); return !!(c && c.plain)`); await to(t, "claude", "bob"); await to(t, "claude");
    await net(t, "off", "bob"); await write(t, "look at this", ["a.txt"], "text", "bob"); await t.wait(400); await write(t, "", ["b.txt"], "text", "bob"); await t.wait(400); const up = await run(t, "bob", `return everyUnsent().map(([, m]) => !!m.send.payload.f)`);
    await run(t, "alice", `await sendGov(s, { k: "channel-encrypt", id: chan("claude").id, ai: "none" }); return 0`); await t.until("bob", `return !chan("claude").plain`); await t.wait(500); await net(t, "on", "bob"); await t.until("alice", `return boxFor(s, s.current).rows.length === 2`, 5000).catch(() => {});
    const sealed = await run(t, "alice", `return boxFor(s, s.current).rows.every((m) => m.files.every((f) => f.iv))`); t.ok("it goes up once more, encrypted, and the others have it", up[0] === true && (await sent(t, "claude")).join() === "look at this[a.txt],[b.txt]" && sealed && !(await under(t, "bob")).length, [up, await sent(t, "claude"), sealed, await under(t, "bob")]);
  },
  "called off while it goes up": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await t.page("bob"); await uploads(t, "off"); await net(t, "off"); await write(t, "the photo", ["a.txt"]); await t.wait(200); await write(t, "words behind it"); await t.wait(200);
    await uploads(t, 6000); await net(t, "on"); await t.wait(500); const up = await under(t); await cancel(t); await t.wait(100); const back = await seen(t); t.ok("it waited, and now it goes up. Cancel: it is in the box again", /^Uploading… a\.txt · Cancel$/.test(up[0]) && back === "the photo[a.txt]|-|-", [up, back]);
    t.ok("what stands behind it goes at once", await has(t, "words behind it", 2500), await under(t)); await p.locator("#text").fill(""); await t.click("alice", "#tray .tray-x");
    await uploads(t, 2500); await once(t); await write(t, "the second photo", ["b.txt"]); await t.wait(250); await p.keyboard.type("x"); await act(t, "Retry"); await t.wait(200); await cancel(t); await t.wait(150); await act(t, "Send"); await t.wait(200); await cancel(t); await t.wait(200); const e = await under(t); await t.wait(3200);
    t.ok("Retry, Cancel, Send, Cancel: called off, also when its files are up a while later", e.join() === "b.txt,Not sent · Send · Delete" && (await hers(t)).join() === "words behind it" && (await under(t)).join() === e.join(), [e, await hers(t), await under(t)]);
  },
  "slowmode, and I write from my phone meanwhile": async (t) => {
    await t.server({ people: ["bob"] }); await page(t, "bob"); await plainBob(t, `{ k: "channel-settings", id: chan("general").id, slow: 5 }`); await t.until("bob", `return ((chanOf(s.g, chan("general").id) || {}).slow || 0) === 5 && !(s.g.memberRoles.get(s.me) || []).length`);
    await uploads(t, "off", "bob"); await write(t, "the photo", ["a.txt"], "text", "bob"); await t.wait(200); await uploads(t, 1000, "bob"); await run(t, "bob", "obFlush(s); return 0"); await t.wait(300); await run(t, "bob", `await sendEvent(s, chan("general").id, { k: "msg", t: "from my phone" }); return 0`); await t.wait(1200); const u = await under(t, "bob");
    t.ok("its photo was going up: it waits its turn", u.at(-1) === "Waiting its turn (slowmode), then it sends itself · Delete", u); t.ok("then it goes", await t.until("alice", `return boxFor(s, s.current).rows.some((m) => m.t === "the photo")`, 8000).catch(() => false) === true, await under(t, "bob"));
  },
  "a poll that is open for an hour": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); const open = () => run(t, "bob", `const m = boxFor(s, chan("general").id).rows.at(-1); return m && m.poll ? Math.round((m.poll.end - Date.now()) / 6e4) : null`), ago = (code) => run(t, "alice", `const m = [...boxFor(s, s.current).local.values()].at(-1), { payload } = m.send; ${code}; drawLocal(s, m); return 0`);
    await net(t, "off"); await poll(t); await t.wait(200); await ago("payload.poll.end -= 5400e3"); await net(t, "on"); await t.wait(600); t.ok("it waited an hour and a half: the others can vote for an hour", (await open()) === 60, await open()); // (its end is moved, instead of the clock)
    await menu(t, "laterBtn", "In 1 hour"); await once(t); await poll(t); await t.wait(1000); const [at, end] = await run(t, "alice", `const { at, poll } = [...boxFor(s, s.current).local.values()].at(-1).send.payload; return [at, poll.end].map((x) => Math.round((x - Date.now()) / 6e4))`), red = await under(t);
    await ago("payload.at -= 5400e3; payload.poll.end -= 5400e3"); await act(t, "Send now"); await t.wait(600); t.ok("scheduled, it couldn't be stored, and Send now after its time: the same", at === 60 && end === 120 && /^Meant for today at /.test(red[0]) && (await open()) === 60, [at, end, red, await open()]);
  },
  "two tabs, and a window that says Schedule": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await t.page("bob"); const [other, ev] = await second(t), says1 = () => other.evaluate(() => { const d = document.querySelector("dialog[open]"); return d ? [d.innerText.replace(/\s+/g, " ").match(/It goes out [^.]+/)?.[0], d.querySelector("button.primary").textContent].join() : null; });
    await menu(t, "laterBtn", "In 1 hour"); await p.locator("#text").click(); await p.keyboard.type("happy birthday"); await t.wait(700); await ev(`openPollDialog("main", "Pizza?"); return 0`); await t.wait(300); const w1 = await says1(); await p.bringToFront(); await p.locator("#text").click(); await key(p, "Enter"); await t.wait(600); const w2 = await says1();
    const f = other.locator("dialog[open] input:visible"); await f.nth(0).fill("yes"); await f.nth(1).fill("no"); await other.locator("dialog[open] button.primary").click(); await t.wait(800); const l = await waits(t, "general");
    t.ok("the first tab uses up the time: what the window says still counts for it", /^It goes out today at .+,Schedule poll$/.test(w1) && w1 === w2 && l.join() === "happy birthday,📊 Pizza?" && !(await hers(t)).length, [w1, w2, l, await hers(t)]); await other.close();
  },
  "a command that can't be done": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t), cmd = "/warn @Bob spamming links in general all day long"; t.fine = /Failed to fetch/; await run(t, "alice", `const f = sendGov; window.__gov = f; sendGov = async () => { throw new TypeError("Failed to fetch"); }; return 0`);
    await p.locator("#text").click(); await p.keyboard.type(cmd); await key(p, "Escape"); await key(p, "Enter"); await t.wait(500); t.ok("its words are in the box again", (await seen(t)) === cmd + "|-|-" && /^Not warned: couldn't reach the server/.test(await line(t)), [await seen(t), await line(t)]);
    await run(t, "alice", "sendGov = window.__gov; return 0"); await p.locator("#text").click(); await key(p, "Escape"); await key(p, "Enter"); await t.wait(500); t.ok("Enter again: done, and the box is empty", (await seen(t)) === "|-|-" && /Bob was warned/.test(await line(t)), [await seen(t), await line(t)]);
  },
  "a long message, and Send long messages is taken away": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); const p = await page(t, "bob"); await run(t, "alice", `await sendGov(s, { k: "role", rid: rid("Artist"), name: "Artist", color: "#e91e63", perms: P.LONG_MESSAGES, pv: 1, pn: 1, hoist: false, mentionable: true }); return 0`); await t.until("bob", `return myMaxLen(s, s.current) > 3000`);
    await net(t, "off", "bob"); await p.locator("#text").click(); await p.locator("#text").fill("a".repeat(2990) + " THE END"); await key(p, "Enter"); await t.wait(200); const u = await under(t, "bob"); await run(t, "alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [] }); return 0`); await t.until("bob", `return myMaxLen(s, s.current) === 2000`); await net(t, "on", "bob"); await t.wait(700);
    t.ok("it isn't cut in half: it stays, and says why", /^Waiting for the internet/.test(u.join()) && /^Couldn't send: messages can be 2,000 characters/.test((await under(t, "bob")).join()) && !(await hers(t, "alice")).length, [u, await under(t, "bob"), (await hers(t, "alice")).map((x) => x.length)]);
  },
  "for ten seconds, and nobody knows whether it got there": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await net(t, 60000); await menu(t, "disappearBtn", "After 10 seconds"); await write(t, "call me, I lost my keys"); await t.wait(200); const p = t.p.alice, url = p.url(); await p.goto("about:blank");
    await t.p.bob.evaluate(() => { const k = "hive-as-alice:hive-outbox", l = JSON.parse(localStorage.getItem(k)); for (const e of l) { e.p.exp -= 60e3; e.tr -= 60e3; } localStorage.setItem(k, JSON.stringify(l)); }); // (a minute goes by)
    await p.goto(url); await p.waitForFunction(() => window.hiveGov && window.hiveGov.S && window.hiveChan, null, { timeout: 30000 }); await t.until("alice", `const x = S.servers.get("${t.srv}"); return !!(x && x.ready && x.current)`, 15000); await t.wait(500); await hush(t); const u = await under(t);
    t.ok("it says so, and I can send it again", u.join() === "Hive was closed while it was on its way. It may have arrived, and have disappeared since · Send again · Delete", u); await act(t, "Send again"); await t.wait(600);
    const left = await run(t, "bob", `const m = boxFor(s, chan("general").id).rows.at(-1); return m ? [m.t, Math.round((m.exp - Date.now()) / 1000)] : null`); t.ok("Send again: for ten seconds from now", left && left[0] === "call me, I lost my keys" && left[1] >= 8 && left[1] <= 10, left);
  },
  "all of it goes from this device": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await uploads(t, "off"); await net(t, "off"); await write(t, "the photo", ["a.txt"]); await t.wait(200); await write(t, "secret words"); await t.wait(200); const asked = []; p.on("dialog", (d) => { asked.push(d.type()); d.dismiss().catch(() => {}); });
    await p.evaluate(() => { __e("wipeDevice()"); }); await t.wait(1500); const left = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("hive-as-alice:") && /secret words|the photo/.test(localStorage.getItem(k) || ""))); t.ok("the browser doesn't ask whether to stay, and nothing of them is left", !asked.length && !left.length, [asked, left]);
  },
};

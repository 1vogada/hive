// a chat that couldn't be loaded: what its log says, how it comes after all, and that nothing else suffers from it (src/chat/loading.js). The connection is
// taken away with writing.mjs' cut
import { act, again, cut, gone, hers, hush, key, line, lost, net, run, says, sent, thread, to, WIDE, write } from "../writing.mjs";

const OFF = "Couldn't load the messages", start = async (t, people = ["bob"]) => { await t.server({ people }); const p = await t.page("alice"); await p.setViewportSize(WIDE); await hush(t); return p; };
const post = (t, ch, texts, who = "bob") => run(t, who, `for (const x of ${JSON.stringify(texts)}) await sendEvent(s, chan("${ch}").id, { k: "msg", t: x }); return 0`);
const log = async (t, sel = "#log") => (await t.text("alice", sel)).join().replace(/\s+/g, " "), said = (t, sel) => t.text("alice", `${sel || "#log"} .log-off b`).then((x) => x.join());
const words = (t, sel = "#log") => t.p.alice.evaluate((q) => [...document.querySelectorAll(q + " .msg:not(.forum-op .msg) .text")].map((x) => x.textContent.trim()), sel);
const back = (t) => run(t, "alice", `await catchUp(s); return 0`); // the live feed is there again (connStatus), or the browser says that it is online
const blank = (t, ch) => run(t, "alice", `s.msgs.delete(chan("${ch}").id); return 0`); // a channel as after a reload: nothing of it is here yet
// how often something is read from now on: window.__reads
const count = (t) => run(t, "alice", `window.__reads = 0; const h = s.conn.history; s.conn.history = (...a) => { window.__reads++; return h.apply(s.conn, a); }; return 0`);
const many = (t, ch, n, id = "") => run(t, "bob", `for (let i = 0; i < ${n}; i++) await ${id ? `sendThreadEvent(s, s.thr.byId.get("${id}"), ` : `sendEvent(s, chan("${ch}").id, `}{ k: "msg", t: "line " + i }); return 0`);

export const cases = {
  "a channel": async (t) => {
    const p = await start(t); await post(t, "design", ["about the boat"]); await to(t, "design"); await to(t, "general"); await post(t, "design", ["the boat is red", "it leaves at nine"]); await t.until("alice", `return s.unread.get(chan("design").id) === 2`); await blank(t, "design");
    await cut(t, "off"); await to(t, "design"); const l = await log(t);
    t.ok("it says so, and not that this is the start of it", /Couldn't load the messages/.test(l) && !/This is the start|Welcome to/.test(l), l);
    await p.locator("#text").click(); await p.keyboard.type("me too"); await hush(t); await t.click("alice", "#log .log-off button", "Try again"); await t.wait(250);
    t.ok("Try again, and still nothing: it says that, the button can be pressed once more, what I was writing stays", (await line(t)) === "Couldn't load messages" && (await said(t)) === OFF && !(await p.locator("#log .log-off button").isDisabled()) && (await p.inputValue("#text")) === "me too", [await line(t), await log(t)]);
    await cut(t, ""); await t.click("alice", "#log .log-off button", "Try again"); await t.wait(400); const now = await words(t);
    t.ok("Try again: all of it is there, with the line in front of what is new", now.join() === "about the boat,the boat is red,it leaves at nine" && !(await said(t)) && (await t.text("alice", "#log .new-line")).length === 1 && (await p.inputValue("#text")) === "me too", [now, await log(t)]);
    await key(p, "Enter"); await gone(t); await t.wait(200); t.ok("I go on writing right away", (await sent(t, "design")).at(-1) === "me too", await sent(t, "design"));
  },
  "it comes by itself": async (t) => {
    const p = await start(t); await post(t, "design", ["the boat is red"]); await cut(t, "off"); await to(t, "design"); const off = await said(t); await cut(t, ""); await back(t); await t.wait(300);
    t.ok("as soon as Hive has caught up", off === OFF && (await words(t)).join() === "the boat is red" && !(await said(t)), [off, await words(t)]);
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "boats" }); return 0`); await t.until("bob", `return !!chan("boats")`); await post(t, "boats", ["mine is green"]); await cut(t, "down"); await to(t, "boats"); await hush(t); const u = await log(t); await cut(t, "");
    const came = await t.until("alice", `return boxFor(s, s.current).loaded`, 9000); await t.wait(150); t.ok("and after a while, when only the server didn't answer", /Hive can't reach the server\. It tries again by itself\./.test(u) && came === true && (await words(t)).join() === "mine is green" && !(await line(t)), [u, came, await words(t), await line(t)]);
  },
  "a thread": async (t) => {
    const p = await start(t); await thread(t); await run(t, "bob", `await openChannel(s, chan("general").id); await sendThreadEvent(s, s.thr.byId.get("thr1111111111111"), { k: "msg", t: "who drives?" }); return 0`); await t.wait(200);
    await run(t, "alice", `const b = s.thr.byId.get("thr1111111111111").box; Object.assign(b, { rows: [], loaded: false, more: false, tFirstId: null, tLastId: null }); b.byId.clear(); b.seen.clear(); return 0`); await count(t); await cut(t, "off"); // (as after a reload)
    await run(t, "alice", `renderLog(); openThread(s, "thr1111111111111"); return 0`); await t.wait(1200); const n = await run(t, "alice", "return window.__reads"), u = await log(t, "#threadLog");
    t.ok("Hive doesn't ask for it without an end", n > 0 && n < 5, n); t.ok("it says so there", /Couldn't load the messages/.test(u) && !/Loading/.test(u), u);
    await write(t, "me!", [], "tText"); await t.wait(200); await cut(t, ""); await back(t); await run(t, "alice", "flushAll(); return 0"); await t.wait(900); const w = await words(t, "#threadLog"), bar = await t.text("alice", "#log .thread-bar");
    t.ok("back online it is there, what I wrote goes out, and its line in the channel counts both", w.join() === "who drives?,me!" && !(await said(t, "#threadLog")) && /2 messages/.test(bar.join()), [w, bar, await log(t, "#threadLog")]);
  },
  "the number at a thread in the channel": async (t) => {
    await start(t); await thread(t); await run(t, "bob", `await sendThreadEvent(s, s.thr.byId.get("thr1111111111111"), { k: "msg", t: "who drives?" }); return 0`); await t.wait(200); await run(t, "alice", `const b = s.thr.byId.get("thr1111111111111").box; Object.assign(b, { rows: [], loaded: false }); b.byId.clear(); b.seen.clear(); return 0`);
    await count(t); await cut(t, "off"); await run(t, "alice", "renderLog(); return 0"); await t.wait(800); const n = await run(t, "alice", "return window.__reads"), a = (await t.text("alice", "#log .thread-bar")).join(), said = await line(t);
    await cut(t, ""); await back(t); await t.wait(300); const b = (await t.text("alice", "#log .thread-bar")).join(); t.ok("it is asked for once, nobody is bothered with it, and it comes when I'm back", n === 1 && !/message/.test(a) && !said && /1 message/.test(b), [n, a, said, b]);
  },
  "the chat beside": async (t) => {
    const p = await start(t); await post(t, "design", ["the boat is red"]); await cut(t, "off"); await run(t, "alice", `openSplit(s, chan("design").id); return 0`); await t.wait(300); const l = await log(t, "#splitLog");
    t.ok("it says so there", /Couldn't load the messages/.test(l) && !/Loading|This is the start/.test(l), l); await cut(t, ""); await t.click("alice", "#splitLog .log-off button", "Try again"); await t.wait(300);
    t.ok("Try again", (await words(t, "#splitLog")).join() === "the boat is red" && !(await said(t, "#splitLog")), await log(t, "#splitLog"));
    await run(t, "alice", `closeSplit(); const b = boxFor(s, chan("design").id); Object.assign(b, { rows: [], loaded: false, lastId: null }); b.byId.clear(); b.seen.clear(); return 0`); await cut(t, "off"); await run(t, "alice", `openSplit(s, chan("design").id); return 0`); await t.wait(200); await cut(t, ""); await back(t); await t.wait(300);
    t.ok("and by itself, once Hive has caught up", (await words(t, "#splitLog")).join() === "the boat is red" && !(await said(t, "#splitLog")), await log(t, "#splitLog"));
  },
  "a forum, and a board": async (t) => {
    const p = await start(t); await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "ideas", type: "forum" }); await sendGov(s, { k: "channel-settings", id: chan("design").id, issues: true }); return 0`);
    await t.until("bob", `return !!chan("ideas")`); await run(t, "bob", `const c = chan("ideas").id, row = await sendEvent(s, c, { k: "msg", t: "A bridge over the brook" }); await sendEvent(s, c, { k: "thread", id: "thr2222222222222", ref: String(row.id), name: "A bridge" }); return 0`); await post(t, "design", ["the gate squeaks"]);
    await cut(t, "off"); await to(t, "ideas"); const f = await log(t); t.ok("a forum says that its posts couldn't be loaded", /Couldn't load the posts/.test(f) && !/No posts yet/.test(f), f);
    await cut(t, ""); await t.click("alice", "#log .log-off button", "Try again"); await t.wait(400); t.ok("Try again brings them", (await t.text("alice", "#log .post-card")).some((x) => /A bridge/.test(x)) && !(await said(t)), await log(t));
    await run(t, "alice", `issueSetView(s, chan("design").id, true); return 0`); await cut(t, "off"); await to(t, "design"); const b = await log(t); await cut(t, ""); await back(t); await t.wait(400); const now = await log(t);
    t.ok("a board of issues too, and it is a board again when they are there", /Couldn't load the messages/.test(b) && !/No issues/.test(b) && (await t.p.alice.locator("#log .iss-board").count()) === 1 && /the gate squeaks/.test(now), [b, now]);
  },
  "older messages": async (t) => {
    const p = await start(t); await many(t, "general", 230); await t.wait(500); await again(t);
    await to(t, "general"); const b = p.locator("#log > .older"), had = (await words(t)).length; await cut(t, "off"); await b.click(); await t.wait(250);
    t.ok("they can't be loaded: the button can be pressed again", (await line(t)) === "Couldn't load older messages" && (await b.innerText()) === "Load older messages" && !(await b.isDisabled()), [await line(t), await b.innerText()]);
    await cut(t, ""); await b.focus(); await key(p, "Enter"); await t.wait(500); t.ok("and then they come", had < 230 && (await words(t)).length > had, [had, (await words(t)).length]);
  },
  "a channel that something else is loading just then": async (t) => {
    await start(t); await post(t, "design", ["the boat is red"]); await run(t, "alice", `store.set("hive-demo-lag", "600"); loadChannel(s, chan("design").id); return 0`); await t.wait(100); await to(t, "design"); const l = await log(t); await t.wait(900); await run(t, "alice", `store.del("hive-demo-lag"); return 0`);
    t.ok("it doesn't say that it is empty, and then its messages are there", !/This is the start|Welcome to/.test(l) && (await words(t)).join() === "the boat is red", [l, await words(t)]);
  },
  "search": async (t) => {
    const p = await start(t); await post(t, "design", ["the boat is red"]); await cut(t, "off"); await run(t, "alice", `openSearchPanel("boat"); return 0`); await t.wait(500); const u = (await t.text("alice", ".mf-panel")).join().replace(/\s+/g, " ");
    t.ok("a channel that couldn't be loaded isn't one where nothing was found", /couldn't be loaded/.test(u) && !/Still loading/.test(u), u); await cut(t, ""); await t.click("alice", ".mf-panel .srch-off button", "Try again"); await t.wait(500);
    t.ok("Try again finds it", (await t.text("alice", ".mf-panel .pn-item")).some((x) => /the boat is red/.test(x)), await t.text("alice", ".mf-panel"));
  },
  "Delete of one that had got there": async (t) => {
    const p = await start(t), odd = `new Error("something odd")`, bob = async () => { await run(t, "bob", "await catchUp(s); return 0"); await t.wait(300); return (await hers(t)).filter((x) => /door|wifi|attic/.test(x)).join(); }, told = "Your message had gone out already. It is deleted now"; // (the others didn't hear of it either: they find it when they catch up)
    await says(t, "alice", "one"); await lost(t, odd); await write(t, "my door code is 1234"); await t.wait(300); await act(t, "Delete"); await t.wait(500); const l = await line(t);
    t.ok("it goes for everyone at once", (await sent(t, "general")).join() === "one,my door code is 1234!deleted" && l === told && (await bob()) === "my door code is 1234!deleted", [await sent(t, "general"), l, await bob()]);
    await hush(t); await lost(t); await write(t, "my wifi is boats"); await t.wait(200); await cut(t, "off"); await act(t, "Delete"); await t.wait(200); const mine = (await sent(t, "general")).at(-1); await cut(t, ""); await back(t); await t.wait(500);
    t.ok("offline: as soon as I'm back", mine === "my door code is 1234!deleted" && (await bob()) === "my door code is 1234!deleted,my wifi is boats!deleted", [mine, await bob()]);
    await lost(t, odd); await write(t, "the key is in the attic"); await t.wait(300); await many(t, "general", 210); await t.wait(400); await again(t); await to(t, "general"); await t.wait(200); const here = (await sent(t, "general")).filter((x) => /attic/.test(x)).join(); await hush(t); await act(t, "Delete"); await t.wait(700); const l2 = await line(t);
    t.ok("also one that is further back by now than what is loaded", here === "the key is in the attic!failed" && l2 === told && /attic!deleted/.test(await bob()), [here, l2, await bob()]); t.fine = /something odd|Failed to fetch/;
  },
};

// messages of mine that aren't out: called off, refused, waiting, in red, and what becomes of them (src/chat/delivery.js, src/chat/outbox.js).
// The usual way from Enter on: enter.mjs
import { copied, heard, hush, line, menu, on, pick, png, readying, run, says, second, seen, sent, thread, to, under, uploads, waits, WIDE, write } from "../writing.mjs";

const key = (p, k) => p.keyboard.press(k), CONTRACT = { name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 hello") };
const cancel = (t, who = "alice", log = "#log") => t.click(who, `${log} .local-files .link-btn`, "Cancel");
const act = (t, label, who = "alice", log = "#log") => t.click(who, `${log} .local-status .link-btn`, label);
const page = async (t, who = "alice") => { const p = await t.page(who); await p.setViewportSize(WIDE); await hush(t, who); return p; };
const plainBob = (t, set) => run(t, "alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [] }); await sendGov(s, ${set}); return 0`);
// the connection of who: gone (what they send gets a network error), slow (ms), refusing for another reason, or there again
const net = (t, how, who = "alice") => run(t, who, `const f = window.__send ||= s.conn.send, wait = (ms) => new Promise((r) => setTimeout(r, ms)); s.conn.send = ${{
  off: `async () => { throw new TypeError("Failed to fetch"); }`, on: "f; obFlush(s)", refuse: `async () => { await wait(1200); throw new Error("refused"); }`,
}[how] || `async (...a) => { await wait(${how}); return f.apply(s.conn, a); }`}; return 0`);
const once = (t, who = "alice") => { t.fine = /Simulated failure/; return run(t, who, `store.set("hive-demo-fail-once", "1"); return 0`); }; // the next one can't be sent
const gone = (t, who = "alice") => t.until(who, `return ![...s.msgs.values()].some((b) => b.rows.some((m) => m.local && m.state === "sending"))`, 12000); // all of them have gone out by then (or are in red)
const hers = (t, who = "bob") => sent(t, "general", who); // what somebody else has
// the page is loaded again. → what the browser asked before
const again = async (t) => {
  const p = t.p.alice, asked = [], ask = (d) => { asked.push(d.type()); d.accept().catch(() => {}); };
  p.on("dialog", ask); await p.reload(); await p.waitForFunction(() => window.hiveGov && window.hiveGov.S && window.hiveChan, null, { timeout: 30000 });
  await t.until("alice", `const x = S.servers.get("${t.srv}"); return !!(x && x.ready && x.current)`, 15000); await t.wait(400); p.off("dialog", ask); return asked;
};

export const cases = {
  "called off, and something else is in the box by then": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await says(t, "alice", "a question"); await uploads(t, 1500);
    await write(t, "holiday photos", ["1.txt", "2.txt"]); await on(t, "Reply"); await menu(t, "disappearBtn", "After 1 hour"); await cancel(t); await t.wait(150); const a = [await seen(t), await run(t, "alice", "return BOX.main.d.ttl"), await under(t), await line(t)];
    t.ok("an answer and a timer for the next one: they stay for that, and it stays in the chat, with its photos", a[0] === "{reply}|-|-" && a[1] === 3600 && a[2].join() === "1.txt, 2.txt,Not sent · Send · Delete" && a[3] === "", a);
    await write(t, "my door code is 1234"); await t.wait(200); await act(t, "Send"); await gone(t); const out = await run(t, "alice", `return boxFor(s, s.current).rows.map((m) => m.t + (m.re ? "(re)" : "") + (m.exp ? " for a while" : "") + (m.local ? "!" + m.state : ""))`);
    t.ok("each goes out with what was picked for it, not with the other's", out.sort().join() === "a question,holiday photos,my door code is 1234(re) for a while", out);
    await write(t, "a long story", ["3.txt"]); await run(t, "alice", `startEdit(boxFor(s, s.current).rows.findLast((m) => !m.local)); return 0`); await t.wait(80); const was = await seen(t); await cancel(t); await t.wait(150);
    t.ok("an edit: it goes on", /\{edit\}/.test(was) && (await seen(t)) === was && (await under(t)).join() === "3.txt,Not sent · Send · Delete", [was, await seen(t), await under(t)]);
    await key(p, "Escape"); await act(t, "Delete"); await t.wait(100); t.ok("Delete: it is gone", !(await sent(t, "general")).some((x) => /long story/.test(x)) && !(await under(t)).length, await sent(t, "general"));
    await write(t, "another story", ["4.txt"]); await run(t, "alice", `voiceStart("main"); return 0`); await t.wait(900); await cancel(t); await t.wait(150); const rec = await run(t, "alice", "return BOX.main.d.voice && BOX.main.d.voice.state"); t.ok("a voice message: it is recorded on", rec === "rec" && (await under(t)).join() === "4.txt,Not sent · Send · Delete", [rec, await under(t)]);
    await run(t, "alice", `voiceDrop(BOX.main.d); return 0`); await p.locator("#log .msg.pending").last().click({ button: "right", position: { x: 200, y: 12 } }); await t.wait(150); const m = [await t.text("alice", ".mn-head"), await t.text("alice", ".mn .mn-i")]; await key(p, "Escape");
    t.ok("its menu says the same", /^Not sent \| You called it off$/.test(m[0].join()) && m[1].join() === "Send,Copy text,Delete", m);
    t.ok("nobody else has seen any of them", (await hers(t)).sort().join() === "a question,holiday photos[1.txt,2.txt],my door code is 1234(re)", await hers(t));
    // (the buttons stand there until it is drawn again: a quick finger, or a page that is busy)
    const both = () => p.evaluate(() => { const l = [...document.querySelectorAll("#log .msg:last-child .local-status .link-btn")]; for (const b of l) b.click(); return l.map((b) => b.textContent).join(); });
    await act(t, "Delete"); await hush(t); await once(t); await write(t, "in red"); await t.wait(150); const a1 = [await both(), await line(t)]; await t.wait(500); t.ok("Retry and Delete at once: it is deleted, and stays that way", a1.join() === "Retry,Delete," && !(await under(t)).length && ![...await sent(t, "general"), ...await hers(t)].some((x) => /in red/.test(x)), [a1, await under(t), await hers(t)]);
    await write(t, "one with a file", ["5.txt"]); await p.keyboard.type("x"); await cancel(t); await t.wait(150); const a2 = await both(); await t.wait(1800); t.ok("the same with a file", a2 === "Send,Delete" && !(await under(t)).length && ![...await sent(t, "general"), ...await hers(t)].some((x) => /with a file/.test(x)), [a2, await under(t), await hers(t)]);
    await p.locator("#text").fill(""); await run(t, "alice", `const f = s.conn.send; s.conn.send = async (...a) => { await new Promise((r) => setTimeout(r, 900)); return f.apply(s.conn, a); }; store.set("hive-demo-fail-once", "1"); return 0`); await write(t, "the last one"); await t.wait(150); await act(t, "Retry"); await run(t, "alice", `const m = [...boxFor(s, s.current).local.values()][0]; window.__m = m; return 0`); await t.wait(100);
    const late = await run(t, "alice", `trashLocal(s, __m); return $("toast").textContent`); await gone(t); t.ok("once it is on its way it can't be deleted here any more: it says so", late === "Too late, it is on its way" && (await hers(t)).at(-1) === "the last one", [late, await hers(t)]);
  },
  "slowmode: only what went out counts": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t, "bob"); await thread(t); await plainBob(t, `{ k: "channel-settings", id: chan("general").id, slow: 3600, tslow: 3600 }`); await t.until("bob", `return ((chanOf(s.g, chan("general").id) || {}).tslow || 0) === 3600 && !(s.g.memberRoles.get(s.me) || []).length`);
    const left = () => run(t, "bob", `return slowLeft(s, chan("general").id) > 0`), none = async (what, had) => t.ok(what + ": it doesn't count", had !== false && (await left()) === false, [had, await left()]);
    await uploads(t, 1200, "bob"); await hush(t, "bob"); await write(t, "a long story", ["1.txt"], "text", "bob"); const busy = await left(); await write(t, "the next one", [], "text", "bob"); const wait = await line(t, "bob"); await p.locator("#text").fill(""); await cancel(t, "bob"); await t.wait(100);
    t.ok("one is on its way: the next one has to wait", busy && /^Slowmode: you can send again in/.test(wait), [busy, wait]); await none("called off", (await seen(t, "bob")).startsWith("a long story[1.txt]"));
    await p.locator("#text").fill(""); await t.click("bob", "#tray .tray-x"); await once(t, "bob"); await write(t, "it fails", [], "text", "bob"); await t.wait(200); const red = await under(t, "bob"); await none("in red", red.length === 1); await act(t, "Delete", "bob"); await none("deleted");
    await readying(t, 100, "^bad", "bob"); await write(t, "", ["bad.txt"], "text", "bob"); await t.wait(500); await none("only a photo, which can't be sent", /^bad\.txt can't be sent/.test(await line(t, "bob"))); await hush(t, "bob");
    await run(t, "bob", `voiceStart("main"); return 0`); await t.wait(1300); await t.click("bob", ".voice-stop"); await t.wait(500); await t.click("bob", ".voice-send"); await t.wait(150); await cancel(t, "bob"); await t.wait(100); await none("a voice message that is called off", (await under(t, "bob")).at(-1) === "Not sent · Send · Delete"); await act(t, "Delete", "bob");
    await write(t, "then in words", [], "text", "bob"); await t.wait(300); t.ok("the one that goes out does", (await hers(t, "alice")).at(-1) === "then in words" && (await left()) === true, [await hers(t, "alice"), await left()]);
    await run(t, "bob", `await openThread(s, "thr1111111111111"); return 0`); await t.wait(300); await write(t, "in here", ["2.txt"], "tText", "bob"); await cancel(t, "bob", "#threadLog"); await t.wait(100); await p.locator("#tText").click(); await key(p, "Enter"); await t.wait(1700); const th = await run(t, "alice", `return s.thr.byId.get("thr1111111111111").box.rows.map((m) => m.t)`); t.ok("a thread has its own", th.join() === "in here" && !/Slowmode/.test(await line(t, "bob")), [th, await line(t, "bob")]);
  },
  "a file that is never read, and a red one with a timer": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await once(t); await write(t, "/disappear 10s call me when you are home"); await t.wait(200); const red = await under(t);
    // a file whose bytes never come: a phone's file in the cloud, without a connection
    await run(t, "alice", `const never = new File(["x".repeat(2000)], "from-the-cloud.jpg", { type: "image/jpeg" }), stuck = () => new Promise(() => {}); for (const k of ["arrayBuffer", "text", "bytes"]) never[k] = stuck; never.stream = () => new ReadableStream({ pull: stuck }); never.slice = () => { const b = new Blob(["x"]); b.arrayBuffer = stuck; b.stream = never.stream; return b; };
      const o = window.createImageBitmap; window.createImageBitmap = (f, ...a) => (f === never ? stuck() : o(f, ...a)); addFiles([never], $("text")); return 0`);
    await t.wait(200); const tray = await seen(t); await t.click("alice", "#tray .tray-x"); await write(t, "in general", ["ok.txt"]); await to(t, "design"); await write(t, "in design", ["fine.txt"]); const t0 = Date.now(); await t.until("alice", `return [chan("general"), chan("design")].every((c) => boxFor(s, c.id).rows.some((m) => m.files.length))`, 20000).catch(() => {});
    t.ok("the files after it wait a little, then they go out without it", tray === "[from-the-cloud.jpg]|-|-" && (await sent(t, "design")).join() === "in design[fine.txt]" && (await sent(t, "general")).includes("in general[ok.txt]"), [tray, Date.now() - t0, await sent(t, "design"), await sent(t, "general")]);
    await t.wait(300); t.ok("one that never went out doesn't disappear", red.length === 1 && (await sent(t, "general"))[0] === "call me when you are home!failed", [red, await sent(t, "general")]);
  },
  "a file that can't be sent any more": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await t.page("bob");
    await run(t, "alice", `window.__gone = false; const o = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function (...a) { return window.__gone && this instanceof File ? Promise.reject(new DOMException("The requested file could not be read", "NotReadableError")) : o.apply(this, a); }; return 0`);
    await p.locator("#text").click(); await p.keyboard.type("the contract"); await pick(t, "text", [CONTRACT]); await t.wait(500); await run(t, "alice", "window.__gone = true; return 0"); await key(p, "Enter"); await t.wait(600); const why = await under(t);
    t.ok("it was moved: said there, in words", why.join() === "contract.pdf can't be read any more. Was it moved or changed? Add it again · Send without it · Delete", why);
    await run(t, "alice", "window.__gone = false; return 0"); await write(t, "are you coming tonight?"); await t.wait(300); t.ok("the next one doesn't wait for it", (await hers(t)).join() === "are you coming tonight?", await hers(t));
    await act(t, "Send without it"); await t.wait(400); t.ok("Send without it: the words go", (await hers(t)).includes("the contract") && !(await under(t)).length, [await hers(t), await under(t)]);
    await run(t, "alice", `s.conn.__real = s.conn.upload; s.conn.upload = async () => { throw new Error("The object exceeded the maximum allowed size"); }; return 0`); await write(t, "a film", ["film.txt"]); await t.wait(500); const no = await under(t); await write(t, "and words"); await t.wait(300);
    t.ok("the storage doesn't take it: that isn't the internet, and nothing waits behind it", no.join() === "film.txt,Couldn't send: Upload failed: The object exceeded the maximum allowed size · Retry · Delete" && (await hers(t)).includes("and words"), [no, await hers(t)]);
    await run(t, "alice", "s.conn.upload = s.conn.__real; return 0"); await act(t, "Retry"); await t.wait(500); t.ok("Retry: it goes, with the file", (await hers(t)).includes("a film[film.txt]"), await hers(t));
    // seen once: for its photo, not for the words that go without it
    await readying(t, 900, "^secret"); await p.locator("#text").click(); await p.keyboard.type("dinner at eight"); await pick(t, "text", [await png(t, "secret.png")]); await t.wait(80); await t.click("alice", "#tray .vof-tog"); await p.locator("#text").click(); await key(p, "Enter"); await t.wait(1200); const once1 = await under(t); await act(t, "Send without it"); await t.wait(400);
    const m = await run(t, "bob", `const m = boxFor(s, s.current).rows.at(-1); return [m.t, m.exp || 0, !!m.vo]`); t.ok("seen once, and its photo can't be sent: the words that go without it stay for good", /^secret\.png can't be sent/.test(once1.at(-1)) && m.join() === "dinner at eight,0,false", [once1, m]);
    t.ok("what is out keeps no file in memory", await run(t, "alice", `return boxFor(s, s.current).rows.every((m) => !m.send && !m.back)`));
  },
  "two quick edits, and the first can't be saved": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await says(t, "alice", "one"); await says(t, "alice", "two");
    await run(t, "alice", `const real = s.conn.send; let n = 0; s.conn.send = async (...a) => { const i = ++n; await new Promise((r) => setTimeout(r, 500)); if (i === 1) throw new TypeError("Failed to fetch"); return real.apply(s.conn, a); }; return 0`);
    await p.locator("#text").click(); await key(p, "ArrowUp"); await t.wait(80); await p.keyboard.type(" three"); await key(p, "Enter"); await t.wait(80); await key(p, "ArrowUp"); await t.wait(80); const begins = await seen(t); await p.keyboard.type(" four"); await key(p, "Enter"); const l = await heard(t, "alice", 1600);
    t.ok("the second one has the words of both, so nothing is said and nothing comes back", begins === "two three{edit}|-|-" && !l.length && (await seen(t)) === "|-|-" && (await hers(t)).join() === "one,two three four*", [begins, l, await seen(t), await hers(t)]);
  },
  "one that is scheduled": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t); await run(t, "alice", `const real = s.conn.send; let n = 1; s.conn.send = async (...a) => { const r = await real.apply(s.conn, a); if (n-- > 0) throw new TypeError("Failed to fetch"); return r; }; return 0`);
    await menu(t, "laterBtn", "In 1 hour"); await write(t, "happy birthday Bob"); await t.wait(500); const said = await line(t); await key(p, "Enter"); await t.wait(400); await run(t, "alice", "obFlush(s); return 0"); await t.wait(400);
    t.ok("it is stored, and the answer gets lost: it is scheduled once", /Scheduled for today at .+ Scheduled…$/.test(said) && (await waits(t, "general")).join() === "happy birthday Bob" && !(await sent(t, "general")).length && (await seen(t)) === "|-|-", [said, await waits(t, "general"), await sent(t, "general"), await seen(t)]);
    await uploads(t, 1200); await menu(t, "laterBtn", "In 1 hour"); await write(t, "look at these", ["1.txt", "2.txt"]); const up = await under(t); await cancel(t); await t.wait(100); const back = [await seen(t), await t.p.alice.evaluate(() => document.querySelector("#composer .send").getAttribute("aria-label"))];
    t.ok("with photos: it says that they go up, and when it goes out", up.length === 2 && /^⏫? ?Uploading… 1\.txt, 2\.txt · Cancel$/.test(up[0]) && /^Goes out today at /.test(up[1]), up); t.ok("Cancel: all of it is in the box again, with its time", back.join() === "look at these[1.txt,2.txt]|-|-,Schedule", back);
    await run(t, "alice", `s.conn.__up2 = s.conn.upload; s.conn.upload = async () => { throw new Error("the storage is full"); }; return 0`); await key(p, "Enter"); await p.keyboard.type("the next one"); await t.wait(600); const red = await under(t);
    t.ok("it can't be stored: it stays there, with its photos", red.join().replace(/at [\d:]+( [AP]M)?/, "at X") === "1.txt, 2.txt,Meant for today at X,Couldn't schedule it: Upload failed: the storage is full · Retry · Delete" && (await seen(t)) === "the next one|-|-", [red, await seen(t)]);
    await run(t, "alice", `s.conn.upload = s.conn.__up2; return 0`); await act(t, "Retry"); await gone(t); await t.wait(100); t.ok("Retry: it is scheduled", (await waits(t, "general")).includes("look at these") && !(await under(t)).length && (await seen(t)) === "the next one|-|-", [await waits(t, "general"), await under(t), await seen(t)]);
    t.ok("Bob knows nothing of them", !(await hers(t)).length && !(await run(t, "bob", `return $("log").innerText.includes("birthday")`)), await hers(t));
  },
  "several wait, and their chat goes away": async (t) => {
    await t.server({ people: ["bob"], name: "Boats" }); await page(t, "bob"); const p = t.p.bob, three = async () => { await net(t, "off", "bob"); for (const w of ["waiting one", "waiting two"]) await write(t, w, [], "text", "bob"); await p.keyboard.type("and words in the box"); await t.wait(200); };
    await to(t, "design", "bob"); await three(); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: chan("design").id }); return 0`); const l = await heard(t, "bob", 1200); await net(t, "on", "bob"); l.push(...(await heard(t, "bob", 1200)).filter((x) => x !== l.at(-1))); const c = await copied(t, "bob");
    t.ok("deleted: one line, and Copy has all of their words", l.join() === "#design was deleted Copy what you wrote" && c === "waiting one\n\nwaiting two\n\nand words in the box", [l, c]); await hush(t, "bob");
    await three(); await run(t, "alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 3600e3 }); return 0`); await t.wait(400); await net(t, "on", "bob"); await t.wait(900); const u = await under(t, "bob"); t.ok("timed out: each of them says so", u.length === 2 && u.every((x) => /^Couldn't send: you're timed out until .+ · Retry · Delete$/.test(x)), u);
    await run(t, "alice", `await sendGov(s, { k: "kick", uid: uid("Bob") }); return 0`); const k = await heard(t, "bob", 1500), kc = await copied(t, "bob"), kept = await p.evaluate(() => Object.keys(localStorage).filter((x) => !x.startsWith("hive-demo-") && /waiting (one|two)|words in the box/.test(localStorage.getItem(x) || "")));
    t.ok("kicked: also of the ones in red, and nothing stays on this device", k.join() === 'You were kicked from "Boats" Copy what you wrote' && kc === "waiting one\n\nwaiting two\n\nand words in the box" && !kept.length, [k, kc, kept]);
  },
  "a timer counts from when it is out": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await uploads(t, 2500); await menu(t, "disappearBtn", "After 10 seconds"); await write(t, "the code is 4711", ["a.txt"]); await t.wait(300); const now = await run(t, "alice", `return boxFor(s, s.current).rows.map((m) => m.exp)`);
    const left = await t.until("bob", `const m = boxFor(s, chan("general").id).rows.find((x) => /4711/.test(x.t)); return m && m.exp - Date.now()`, 6000); t.ok("its file takes a while: the others have it for as long as I said", now.join() === "0" && left > 8500 && left < 10500, [now, left]);
  },
  "the page is left while something is on its way": async (t) => {
    await t.server({ people: ["bob"] }); await page(t); await t.page("bob"); await says(t, "alice", "one"); await uploads(t, 6000); await write(t, "a long story", ["photo.txt"]); await t.wait(150); const a = await again(t), u = await under(t);
    t.ok("a photo goes up: the browser asks. The words are there afterwards, and say what is missing", a.join() === "beforeunload" && (await sent(t, "general")).join() === "one,a long story!failed" && u.join() === "Its files weren't up yet when Hive was closed, so they are gone · Send without it · Delete", [a, await sent(t, "general"), u]);
    await act(t, "Send without it"); await t.wait(500); t.ok("they can go without it", (await hers(t)).join() === "one,a long story", await hers(t));
    await net(t, 4000); await write(t, "only words"); await t.wait(150); const w = await again(t); await t.until("bob", `return boxFor(s, s.current).rows.some((m) => m.t === "only words")`, 12000).catch(() => {}); await t.wait(1500);
    t.ok("words alone: nothing is asked, they go out by themselves, and once", !w.length && (await hers(t)).join() === "one,a long story,only words" && !(await under(t)).length, [w, await hers(t), await under(t)]);
    await once(t); await write(t, "one in red"); await t.wait(200); const r = await again(t), still = await sent(t, "general"); t.ok("one in red is still there, in red", !r.length && still.at(-1) === "one in red!failed", [r, still]);
    const [other, ev] = await second(t); const both = (await ev(`return boxFor(s, chan("general").id).rows.map((m) => m.t + (m.local ? "!" + m.state : ""))`)).at(-1); await act(t, "Delete"); await t.wait(300); const gone = (await ev(`return boxFor(s, chan("general").id).rows.map((m) => m.t)`)).at(-1); await other.close(); await again(t);
    t.ok("Delete: gone in every tab, and it doesn't come back", both === "one in red!failed" && gone === "only words" && !(await sent(t, "general")).some((x) => /in red/.test(x)), [both, gone, await sent(t, "general")]);
    await run(t, "alice", `const f = s.conn.send; s.conn.send = async (...a) => { await new Promise((r) => setTimeout(r, 3000)); return f.apply(s.conn, a); }; return 0`); await run(t, "alice", `startEdit(boxFor(s, s.current).rows.findLast((m) => !m.local)); return 0`); await t.p.alice.locator("#text").click(); await t.p.alice.keyboard.type("!"); await key(t.p.alice, "Enter"); await t.wait(100); const e = await again(t); t.ok("an edit is being saved: the browser asks", e.join() === "beforeunload", e);
  },
  "it can't go out while a thread lies over the chat": (t) => covered(t),
  "it can't go out while a thread lies over the chat (phone)": (t) => covered(t),
  "I may not write any more, in the middle of a sentence": async (t) => {
    await t.server({ people: ["bob"] }); const p = await page(t, "bob"), look = () => p.evaluate(() => { const x = document.getElementById("boxShut"); return [x && x.getClientRects().length ? x.innerText.replace(/\s+/g, " ").trim() : "", document.getElementById("text").disabled]; });
    await p.locator("#text").click(); await p.keyboard.type("half a sentence"); await plainBob(t, `{ k: "channel-settings", id: chan("general").id, ann: true }`); await t.wait(500); const ann = await look();
    t.ok("an announcement channel now: a line over the box says so, the words stay", /Only moderators can post in this announcement channel · Copy what you wrote$/.test(ann[0]) && ann[1] === true && (await seen(t, "bob")) === "half a sentence|-|-", [ann, await seen(t, "bob")]);
    await run(t, "bob", `navigator.clipboard.writeText = async (x) => { window.__copied = x; }; return 0`); await t.click("bob", "#boxShut button"); await t.wait(80); t.ok("they can be copied", (await run(t, "bob", "return window.__copied")) === "half a sentence");
    await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: chan("general").id, ann: false }); return 0`); await t.wait(400); const free = await look(); await p.locator("#text").click(); await key(p, "End"); await p.keyboard.type(", and the rest"); await key(p, "Enter"); await t.wait(300); t.ok("I may again: it goes on where it was", free.join() === ",false" && (await hers(t, "alice")).at(-1) === "half a sentence, and the rest", [free, await hers(t, "alice")]);
    await p.keyboard.type("more"); await run(t, "alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 6e5 }); return 0`); await t.wait(500); const out = await look(); t.ok("a timeout: the same", /You're timed out until .+ · Copy what you wrote$/.test(out[0]) && out[1] === true && (await seen(t, "bob")) === "more|-|-", [out, await seen(t, "bob")]);
  },
  "the buttons under one that isn't out (phone)": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await hush(t); await uploads(t, 1500); await write(t, "look", ["IMG_20261224_170312_the_harbour_in_the_evening.txt", "IMG_20261224_170315_the_harbour_in_the_evening.txt"]); await t.wait(100);
    const sizes = () => p.evaluate(() => [...document.querySelectorAll("#log :is(.local-files, .local-status) .link-btn")].map((b) => { const r = b.getBoundingClientRect(); return [b.textContent, Math.round(r.width), Math.round(r.height), r.right <= innerWidth]; })); const a = await sizes(); await p.locator("#text").fill("the next one"); await p.locator("#log .local-files .link-btn").tap(); await t.wait(150); const b = await sizes();
    t.ok("they can be hit with a finger, however long the names are", a.length === 1 && b.map((x) => x[0]).join() === "Send,Delete" && [...a, ...b].every(([, w, h, inside]) => w >= 40 && h >= 40 && inside), [a, b]);
    await p.locator("#log .local-status .link-btn", { hasText: "Send" }).tap(); await gone(t); await t.wait(150); t.ok("Send", (await hers(t))[0].startsWith("look["), await hers(t));
  },
};
// in a narrow window and on a phone a thread has all of the screen. Whoever writes in it doesn't see the message in the chat behind it
async function covered(t) {
  await t.server({ people: ["bob"] }); const p = await t.page("alice"); if (!t.phone) await p.setViewportSize({ width: 1000, height: 820 }); await thread(t); await hush(t); t.fine = /refused/; await net(t, "refuse");
  await p.locator("#text").click(); await p.keyboard.type("only words"); await (t.phone ? p.locator("#composer .send").tap() : key(p, "Enter")); await t.wait(100); await run(t, "alice", `await openThread(s, "thr1111111111111"); return 0`); const l = await heard(t, "alice", 1800);
  t.ok("it is said, with the way there", l.join().replace(" | ", " ") === "Your message in #general wasn't sent. refused Go there", l);
  await t.click("alice", "#toast button"); await t.wait(500); const there = await p.evaluate(() => { const x = [...document.querySelectorAll("#log .local-status")].at(-1), r = x && x.getBoundingClientRect(); return !!r && !!document.elementFromPoint(r.left + 4, r.top + 4)?.closest("#log .msg"); }); t.ok("Go there: one sees it", there && (await under(t)).at(-1) === "Couldn't send · Retry · Delete", [there, await under(t)]);
}

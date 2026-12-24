// where the letters go: a letter that is lost is better than one in another chat, and what one writes stays where it was meant to go,
// whatever is opened, closed, saved or taken away meanwhile (src/chat/type-on.js, src/composer/submit.js). More of it: keys.mjs
import { open } from "../env.mjs";
import { copied, line, readying, run, says, WIDE } from "../writing.mjs";

// what stands in the three boxes: "channel|chat beside|thread"
const boxes = (t, who = "alice") => t.p[who].evaluate(() => ["text", "splitText", "tText"].map((id) => document.getElementById(id).value).join("|"));
const empty = (t, who = "alice") => t.p[who].evaluate(async () => { document.activeElement.blur(); for (const id of ["text", "splitText", "tText"]) { const x = document.getElementById(id); x.value = ""; x.dispatchEvent(new Event("input")); } await new Promise((r) => setTimeout(r, 350)); for (const k of Object.keys(localStorage)) if (k.includes("hive-draft-")) localStorage.removeItem(k); });
const place = (t, who = "alice") => run(t, who, `const v = cur(); return !v ? "Home" : (v.dm ? "DM " + dmTitle(v) : v.channels.get(v.current).name) + (curThread() ? " + " + curThread().name : "")`);
const said = (t, who, ch) => run(t, who, `return boxFor(s, chan("${ch}").id).rows.map((m) => m.t)`);
// every message, edit, channel and new conversation takes a while from now on (0: no more)
const slow = (t, who, ms) => run(t, who, `for (const v of S.servers.values()) { const c = v.conn; if (!c.__slow) { c.__slow = 1; for (const k of ["send", "history"]) { const f = c[k]; c[k] = async function (...a) { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return f.apply(this, a); }; } } } if (!window.__rpc) { const f = serverRpc, d = demoConn; window.__rpc = 1; serverRpc = async (...a) => { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return f(...a); }; demoConn = (...a) => { const c = d(...a), h = c.history; c.history = async function (...x) { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return h.apply(this, x); }; return c; }; } window.__wait = ${ms}; return 0`);
// a file from the clipboard, wherever the focus is; the files that wait in the three boxes
const paste = async (t, who = "alice") => { await t.p[who].evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["hello"], "a.txt", { type: "text/plain" })); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }); await t.wait(150); };
const files = (t, who = "alice") => run(t, who, `return ["main", "split", "thread"].map((k) => BOX[k].d.files.length).join("|")`), noFiles = (t, who = "alice") => run(t, who, `let b; while ((b = document.querySelector(".tray:not([hidden]) .tray-x"))) b.click(); return 0`);
// files for a message box, as if they were picked; what a channel's messages have: "words[files]" each
const pick = (t, ta, ...names) => t.p.alice.locator({ text: "#fileInput", splitText: "#splitFile", tText: "#tFileInput" }[ta]).setInputFiles(names.map((n) => ({ name: n, mimeType: "text/plain", buffer: Buffer.from(n) })));
const sent = (t, ch, who = "alice") => run(t, who, `return boxFor(s, chan("${ch}").id).rows.map((m) => m.t + (m.files.length ? "[" + m.files.map((f) => f.name).join() + "]" : ""))`);
// what is on in the three boxes: "edit", "reply" or nothing; m is edited, wherever it is ("startEdit" of the last one I may edit there)
const edits = (t, who = "alice") => run(t, who, `return ["main", "split", "thread"].map((k) => { const { d } = BOX[k]; return d.edit ? "edit" : d.re ? "reply" : ""; }).join("|")`), editLast = (t, k) => run(t, "alice", `startEdit(rowsOf(BOX.${k}.d).rows.findLast((m) => canEdit(s, m))); return 0`);
const go = (t, ch) => run(t, "alice", `await openChannel(s, chan("${ch}").id); return 0`);
const thread = async (t, who = "alice", open = true) => { const ref = await says(t, who, "about the trip"); await run(t, who, `await sendEvent(s, s.current, { k: "thread", id: "thr1111111111111", ref: ${JSON.stringify(ref)}, name: "The trip" }); ${open ? 'await openThread(s, "thr1111111111111");' : ""} return 0`); };

export const cases = {
  "a look at something on top, then writing on": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await thread(t, "alice", false);
    const btns = ["savedBtn", "searchBtn", "inboxBtn", "calBtn", "tasksBtn", "pinsBtn", "threadsBtn", "toggleMembers"].map((x) => "#" + x);
    for (const [name, open, ta, want] of [["the chat beside", `openSplit(s, chan("design").id)`, "#splitText", "|half on|"], ["a thread", `closeSplit(); await openThread(s, "thr1111111111111")`, "#tText", "||half on"]]) {
      await run(t, "alice", `await openChannel(s, chan("general").id); ${open}; return 0`); await t.wait(300); const wrong = [];
      for (const b of btns) { if (!(await p.locator(b).isVisible())) { wrong.push(b + " isn't there"); continue; } await empty(t); await p.locator(ta).click(); await type("half "); await p.locator(b).click(); await t.wait(150); await p.keyboard.press("Escape"); await t.wait(150); await type("on"); const v = await boxes(t); if (v !== want) wrong.push(b + ": " + v); }
      t.ok(`${name}: ${btns.length} buttons, looked at and closed with Esc: it goes on there`, !wrong.length, wrong);
    }
    await empty(t); await p.locator("#tText").click(); await type("half "); await p.keyboard.press("Control+k"); await t.wait(200); await type("search"); await t.wait(150); await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await t.wait(150); await type("on");
    t.ok("Ctrl+K, something typed there, Esc (it empties the field) and Esc: on in the thread", (await boxes(t)) === "||half on", await boxes(t));
  },
  "a window closed with its own keys or with Back": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE);
    for (const [name, key, typed] of [["the quick switcher", "Control+k", "des"], ["settings", "Control+,", "dark"], ["the list of shortcuts", "Control+/", "chan"]]) {
      await empty(t); await p.locator("#text").click(); await p.keyboard.type("half a "); await p.keyboard.press(key); await t.wait(250); await p.keyboard.type(typed); await t.wait(150); await p.keyboard.press(key); await t.wait(250); await p.keyboard.type("sentence");
      t.ok(`${name}, something typed in it, the same keys again: it goes on in the box`, (await boxes(t)) === "half a sentence||", await boxes(t));
    }
    // what lies in the window's field is no reason to put the rest of it into a chat: it closed by itself
    await empty(t); await p.locator("#text").click(); await p.keyboard.type("half a "); await p.keyboard.press("Control+k"); await t.wait(200); await p.keyboard.type("des"); await run(t, "alice", `document.querySelector("dialog[open]").close(); return 0`); await p.keyboard.type("ign");
    t.ok("it closes by itself while one types in it: nothing of that in the chat", (await boxes(t)) === "half a ||", await boxes(t));
  },
  "\"Message\" to someone I haven't written to yet": async (t) => {
    await t.server({ people: ["bob", "carol"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE); await empty(t); await slow(t, "alice", 250);
    for (const name of ["Bob", "Carol"]) {
      await run(t, "alice", `await openServer("${t.srv}", chan("general").id); return 0`); await t.wait(150); await p.locator("#text").click();
      await p.locator("#memberList li", { hasText: name }).first().click(); await t.wait(300); const b = p.locator("dialog[open] button", { hasText: "Message" }).first(); if (name === "Bob") await b.click(); else { await b.focus(); await p.keyboard.press("Enter"); }
      await p.keyboard.type("a secret ", { delay: 20 }); await p.keyboard.press("Enter"); await t.until("alice", `return !!(cur() && cur().dm)`); await t.wait(200); await p.keyboard.type("hi"); const v = await boxes(t), g = await run(t, "alice", `const v = S.servers.get("${t.srv}"), c = chan("general") || [...v.channels.values()].find((x) => x.name === "general"); return [boxFor(v, c.id).rows.length, (store.json("hive-draft-" + v.id + "-" + c.id, null) || {}).t || ""]`);
      t.ok(`${name === "Bob" ? "with the mouse" : "with the keys"}: what is typed while it opens isn't in the channel, and nothing was opened with the space`, g.join() === "0," && !(await run(t, "alice", `return !!document.querySelector("dialog[open]")`)), g);
      t.ok("once it is there: in it", /hi\|\|$/.test(v) && (await place(t)) === "DM " + name, [v, await place(t)]); await empty(t);
    }
    await slow(t, "alice", 0);
  },
  "a thread in a channel that isn't open": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE); await thread(t, "alice", false);
    const link = await run(t, "alice", `await openThread(s, "thr1111111111111"); await sendThreadEvent(s, curThread(), { k: "msg", t: "inside" }); const m = curThread().box.rows.at(-1); closeThread(); return msgLinkUrl(s.id, chan("general").id, m.id, "thr1111111111111")`);
    const from = async () => { await run(t, "alice", `if (curThread()) closeThread(); await openChannel(s, chan("design").id); return 0`); await t.wait(150); await empty(t); await p.locator("#text").click(); await slow(t, "alice", 200); await run(t, "alice", `s.msgs.delete(chan("general").id); return 0`); };
    await from(); await p.keyboard.press("Control+k"); await t.wait(200); await p.keyboard.type("trip"); await t.wait(250); await p.keyboard.press("Enter"); await p.keyboard.type("yes", { delay: 15 }); await p.keyboard.press("Enter"); await p.keyboard.type(" and", { delay: 15 }); await t.wait(900); await slow(t, "alice", 0);
    t.ok("from the quick switcher, typed at once: in the thread, not in its channel", (await boxes(t)) === "|| and" && (await place(t)) === "general + The trip" && !(await said(t, "alice", "general")).includes("yes"), [await boxes(t), await place(t), await said(t, "alice", "general")]);
    await from(); await run(t, "alice", `jumpToLink(parseMsgLink(${JSON.stringify(link)})); return 0`); await p.keyboard.type("to the point", { delay: 25 }); await t.wait(1200); await slow(t, "alice", 0); const v = await boxes(t);
    t.ok("with a link to a message in it: nothing in the channel", v.startsWith("||") && (await place(t)) === "general + The trip", [v, await place(t)]);
    await p.locator("#threadX").click(); await t.wait(100); await empty(t); await p.locator("#threadsBtn").click(); await t.wait(200); await p.keyboard.press("Escape"); await p.keyboard.type("x"); t.ok("the thread's ✕: the channel again", (await boxes(t)) === "x||", await boxes(t));
  },
  "Alt+↑ in an empty box is the channel above, not an edit": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE);
    for (const key of ["Alt+ArrowUp", "Control+ArrowUp", "Shift+ArrowUp"]) { await run(t, "alice", `await openChannel(s, chan("design").id); return 0`); await empty(t); await says(t, "alice", "done"); await p.locator("#text").click(); await p.keyboard.press(key); await t.wait(150); t.ok(`${key}: ${key[0] === "A" ? "the channel above" : "nothing"}`, (await edits(t)) === "||" && (await place(t)) === (key[0] === "A" ? "general" : "design") && (await boxes(t)) === "||", [await edits(t), await place(t), await boxes(t)]); }
    await run(t, "alice", `await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); await p.keyboard.press("Alt+Shift+ArrowUp"); await t.wait(150); t.ok("in the chat beside too", (await edits(t)) === "||", await edits(t));
    await p.locator("#splitText").click(); await p.keyboard.press("ArrowUp"); await t.wait(100); t.ok("↑ alone edits the last message", (await edits(t)) === "|edit|" && (await boxes(t)) === "|done|", [await edits(t), await boxes(t)]);
  },
  "only what has words of its own can be edited": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await says(t, "alice", "just words");
    for (const [name, m] of Object.entries({ "a poll": `t: "📊 Which one?", poll: { q: "Which one?", a: ["a", "b"] }`, "a checklist": `t: "☑️ List", cl: { t: "List", i: ["milk"] }`, "something planned": `t: "📅 Game night", poll: { q: "Game night", a: ["Coming", "Maybe", "Can't come"] }, evt: { t: "Game night", at: Date.now() + 864e5 }`, "a game": `t: "🎮 Chess", game: { p: "chess-pack", g: "chess", t: "Chess", n: 2, d: "" }` })) {
      const id = await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", ${m} }); await new Promise((r) => setTimeout(r, 80)); return boxFor(s, s.current).rows.at(-1).id`), row = p.locator(`#log .msg[data-id="${id}"]`);
      await row.click({ button: "right", position: { x: 200, y: 12 } }); await t.wait(200); const l = await t.text("alice", ".mn .mn-i"); await p.keyboard.press("Escape"); await t.wait(100); await row.hover({ position: { x: 200, y: 12 } }); const acts = await row.locator(".actions button").evaluateAll((b) => b.map((x) => x.title));
      t.ok(`${name}: no Edit in its menu or its buttons`, l.length > 3 && !l.some((x) => /^Edit/.test(x)) && acts.length > 1 && !acts.includes("Edit"), [l, acts]);
    }
    await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await t.wait(100); t.ok("↑ is for the newest message: when that one can't be edited it does nothing", (await boxes(t)) === "||" && (await edits(t)) === "||", [await boxes(t), await edits(t)]);
    // a picture with nothing written under it: words can be put there, and it is still my newest message
    await p.locator("#fileInput").setInputFiles([{ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]); await p.locator("#text").click(); await p.keyboard.press("Enter"); await t.until("alice", `const m = boxFor(s, s.current).rows.at(-1); return !m.local && !m.t && m.files.length === 1`); await p.keyboard.press("ArrowUp"); const on = await edits(t); await p.keyboard.type("our trip"); await p.keyboard.press("Enter"); await t.wait(250); const now = await run(t, "alice", `const m = boxFor(s, s.current).rows.at(-1); return [m.t, m.files.length]`);
    t.ok("↑ after a picture without words: it gets some", on === "edit||" && now.join() === "our trip,1" && (await boxes(t)) === "||", [on, now, await boxes(t)]);
    await p.keyboard.press("ArrowUp"); await p.keyboard.press("Control+a"); await p.keyboard.press("Delete"); await p.keyboard.press("Enter"); await t.wait(200); const bare = await run(t, "alice", `const m = boxFor(s, s.current).rows.at(-1); return [m.t, m.files.length, m.edited]`);
    t.ok("all of them taken away: the picture stays, with nothing under it", bare.join() === ",1,true" && !(await t.text("alice", "dialog[open]")).length && (await boxes(t)) === "||" && (await edits(t)) === "||", [bare, await t.text("alice", "dialog[open]"), await boxes(t), await edits(t)]);
    await run(t, "alice", `startEdit(boxFor(s, s.current).rows[0]); return 0`); await p.keyboard.press("Control+a"); await p.keyboard.press("Delete"); await p.keyboard.press("Enter"); await t.wait(200); const asks = (await t.text("alice", "dialog[open]")).join(); await t.click("alice", "#dlgConfirmCancel"); await t.wait(150);
    t.ok("a message that is only words: it asks before it goes", /Delete/.test(asks) && (await said(t, "alice", "general"))[0] === "just words" && (await edits(t)) === "edit||", [asks, await said(t, "alice", "general"), await edits(t)]); await p.keyboard.press("Escape");
  },
  "the channel is deleted while a window lies over it": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"); await p.setViewportSize(WIDE);
    for (const [name, open, inIt] of [["the quick switcher", () => p.keyboard.press("Control+k"), ""], ["the quick switcher, typed in", () => p.keyboard.press("Control+k"), "abc"], ["settings", () => p.keyboard.press("Control+,"), ""], ["a menu", () => p.locator("#serverMenu").click(), ""]]) {
      await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "plans" }); return 0`); await t.until("bob", `return !!chan("plans")`); await run(t, "bob", `await openChannel(s, chan("plans").id); return 0`); await empty(t, "bob"); await p.locator("#text").click(); await p.keyboard.type("what I "); await open(); await t.wait(250); if (inIt) await p.keyboard.type(inIt);
      await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: chan("plans").id }); return 0`); await t.until("bob", `return !chan("plans")`); await t.wait(150); if (inIt) await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await t.wait(200); await p.keyboard.type("say"); await p.keyboard.press("Enter"); await p.keyboard.type("!");
      t.ok(`${name}, closed with Esc: the rest isn't in the channel that is there now`, (await boxes(t, "bob")) === "||" && !(await said(t, "bob", "general")).length && !(await run(t, "bob", `return !!document.querySelector("dialog[open]") || !!menuEl`)), [await boxes(t, "bob"), await place(t, "bob")]);
    }
  },
  "the main chat goes to a channel I can't write in while I write beside it": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"); await p.setViewportSize(WIDE);
    await run(t, "alice", `const id = rand(12); await sendGov(s, { k: "channel", id, name: "news" }); await sendGov(s, { k: "channel-perms", id, t: "r", tid: "everyone", a: 0, d: P.SEND }); return 0`); await t.until("bob", `return !!chan("news") && !!composerBlock(s, chan("news"))`);
    await run(t, "bob", `openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); await p.keyboard.type("half "); await p.keyboard.press("Control+k"); await t.wait(200); await p.keyboard.type("news"); await t.wait(200); await p.keyboard.press("Enter"); await t.wait(300); await p.keyboard.type("lost");
    t.ok("nowhere: it was opened to be read", (await boxes(t, "bob")) === "|half |" && (await place(t, "bob")) === "news", [await boxes(t, "bob"), await place(t, "bob")]);
    await p.locator("#splitLog").click({ position: { x: 40, y: 40 } }); await p.keyboard.type("on"); t.ok("a click beside: there again", (await boxes(t, "bob")) === "|half on|", await boxes(t, "bob"));
  },
  "the last words in the chat beside, when the main chat goes there": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE);
    for (const [name, go] of [["with the button that swaps them", () => p.locator("#splitSwap").click()], ["with Alt+↓", () => p.keyboard.press("Alt+ArrowDown")]]) {
      await run(t, "alice", `closeSplit(); await openChannel(s, chan("general").id); return 0`); await empty(t); await run(t, "alice", `openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); await p.keyboard.type("the last words"); await go(); await t.wait(400);
      t.ok(`${name}, at once: they are in the main box`, (await boxes(t)) === "the last words||" && (await place(t)) === "design", [await boxes(t), await place(t)]);
    }
  },
  "an edit takes a moment to be saved": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await says(t, "alice", "first"); await thread(t); await run(t, "alice", `await sendWords(BOX.thread.d, "in it"); return 0`);
    const last = (ch) => said(t, "alice", ch).then((l) => l[0]);
    for (const [name, ta, where] of [["the channel", "#text", 0], ["a thread", "#tText", 2], ["the chat beside", "#splitText", 1]]) {
      if (where === 1) { await run(t, "alice", `closeThread(); await openChannel(s, chan("design").id); await sendEvent(s, s.current, { k: "msg", t: "over there" }); await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(400); }
      const at = async () => (await boxes(t)).split("|")[where]; await empty(t); await p.locator(ta).click(); await p.keyboard.press("ArrowUp"); await type("!"); await slow(t, "alice", 500); await p.keyboard.press("Enter"); await t.wait(80); const free = await at(); await type("next one"); await t.wait(900);
      t.ok(`${name}: the box is free at once, and what is typed meanwhile stays`, free === "" && (await at()) === "next one", [free, await at()]);
      await slow(t, "alice", 0); await empty(t); await p.locator(ta).click(); await type("a draft"); await editLast(t, ["main", "split", "thread"][where]); await type("?"); await p.keyboard.press("Enter"); await t.wait(300);
      t.ok(`${name}: what stood in the box before the edit is back`, (await at()) === "a draft", await at());
    }
    await run(t, "alice", `closeSplit(); await openChannel(s, chan("general").id); return 0`); await empty(t); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await type("*"); await slow(t, "alice", 700); await p.keyboard.press("Enter"); await t.wait(60); await p.keyboard.press("Alt+ArrowDown"); await t.wait(80); await type("hello design"); await p.keyboard.press("Enter"); await type("more"); await t.wait(120);
    t.ok("the next channel doesn't wait for it", (await said(t, "alice", "design")).includes("hello design") && (await boxes(t)) === "more||", [await said(t, "alice", "design"), await boxes(t)]);
    await t.wait(1500); t.ok("and is left alone when it is saved", (await boxes(t)) === "more||" && (await said(t, "alice", "general")).some((x) => x.endsWith("*")), [await boxes(t), await last("general"), await said(t, "alice", "general")]); await slow(t, "alice", 0);
    // it isn't saved, and by then another channel is open: the words aren't lost
    await run(t, "alice", `await openChannel(s, chan("general").id); s.conn.send = async () => { await new Promise((r) => setTimeout(r, 300)); throw new Error("no"); }; return 0`); await empty(t); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await type(" long and new"); await p.keyboard.press("Enter"); await p.keyboard.press("Alt+ArrowDown"); await t.wait(600);
    const no = await line(t); await t.click("alice", "#toast button"); await t.wait(200); t.ok("not saved, and one is elsewhere: it says so, and there the edit is still on", no === "Your edit wasn't saved. Check your connection Go there" && (await place(t)) === "general" && (await boxes(t)).endsWith(" long and new||") && (await edits(t)) === "edit||", [no, await boxes(t), await edits(t)]); for (let i = t.errors.length; i--;) if (/Error: no\b/.test(t.errors[i])) t.errors.splice(i, 1); // (the case's own doing)
  },
  "an edit is being saved, and one goes on in the box": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), rows = () => said(t, "alice", "general"); await says(t, "alice", "first"); await says(t, "alice", "second"); await empty(t);
    const edit = (n) => run(t, "alice", `startEdit(boxFor(s, s.current).rows.at(${n})); return 0`), box = async () => (await boxes(t)).split("|")[0];
    await p.locator("#text").click(); await type("half a message"); await edit(-1); await p.keyboard.press("End"); await type(" X"); await slow(t, "alice", 500); await p.keyboard.press("Enter"); await t.wait(100); const back = await box(), grey = await t.p.alice.evaluate(() => document.querySelectorAll("#log > .msg.pending").length); await p.keyboard.press("Home"); await type("Oh "); await t.wait(800); await slow(t, "alice", 0);
    t.ok("what was in the box before it is there again at once, and one goes on with that", back === "half a message" && grey === 1 && !(await t.text("alice", "#log > .msg.pending")).length && (await box()) === "Oh half a message" && (await rows()).at(-1) === "second X" && (await edits(t)) === "||", [back, grey, await box(), await rows(), await edits(t)]);
    await empty(t); await p.locator("#text").click(); await edit(-1); await p.keyboard.press("Control+a"); await type("f"); await slow(t, "alice", 600); await p.keyboard.press("Enter"); await t.wait(80); await p.keyboard.press("Escape"); await t.wait(60); await edit(-2); await t.wait(1000); await slow(t, "alice", 0);
    t.ok("another message is being edited by then: that edit is left alone", (await box()) === "first" && (await edits(t)) === "edit||", [await box(), await edits(t), await rows()]); await p.keyboard.press("Escape");
  },
  "Enter, and on to another channel before it could go out": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await empty(t); const draft = (ch) => run(t, "alice", `return (store.json("hive-draft-" + s.id + "-" + chan("${ch}").id, null) || {}).t || ""`);
    await run(t, "alice", `await openChannel(s, chan("design").id); return 0`); await p.locator("#text").click(); await type("not finished"); await t.wait(350); await run(t, "alice", `await openChannel(s, chan("general").id); return 0`); await p.locator("#text").click();
    await run(t, "alice", `shortcodes = null; loadShortcodes = () => new Promise((r) => setTimeout(r, 500)); return 0`); await p.evaluate(() => document.execCommand("insertText", false, "see :fire: here")); await p.keyboard.press("Enter"); await t.wait(80); await p.keyboard.press("Alt+ArrowDown"); await t.wait(800);
    t.ok("it goes out where it was written, and the other channel's draft stays one", (await boxes(t)) === "not finished||" && !(await said(t, "alice", "design")).length && (await said(t, "alice", "general")).join() === "see :fire: here", [await boxes(t), await said(t, "alice", "design"), await said(t, "alice", "general")]);
    t.ok("nothing is said about it", (await line(t)) === "", await line(t)); await go(t, "general"); await t.wait(200); t.ok("its box is empty there", (await boxes(t)) === "||" && (await draft("general")) === "" && (await draft("design")) === "not finished", [await boxes(t), await draft("general"), await draft("design")]);
    // it can't go out: that is said, with the way back
    await run(t, "alice", `loadShortcodes = () => new Promise((r) => setTimeout(r, 300)); slowLeft = () => 9000; return 0`); await p.locator("#text").click(); await p.evaluate(() => document.execCommand("insertText", false, "and :fire: here")); await p.keyboard.press("Enter"); await t.wait(60); await go(t, "design"); await t.wait(500); const no = await line(t); await t.click("alice", "#toast button"); await t.wait(200);
    t.ok("it couldn't: it says why, with a way there", no === "Your message wasn't sent. Slowmode: you can send again in 0:09 Go there" && (await place(t)) === "general" && (await boxes(t)) === "and :fire: here||", [no, await place(t), await boxes(t)]);
  },
  "a file is pasted: it goes where the letters go": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE); await thread(t); await run(t, "alice", `openSplit(s, chan("design").id); return 0`); await t.wait(300);
    const off = () => p.evaluate(() => document.activeElement.blur());
    for (const [name, sel, want] of [["the channel", "#text", "1|0|0"], ["the chat beside", "#splitText", "0|1|0"], ["the thread", "#tText", "0|0|1"]]) { await noFiles(t); await p.locator(sel).click(); await off(); await paste(t); t.ok(`${name} was used last`, (await files(t)) === want, await files(t)); }
    await noFiles(t); await p.locator("#inboxBtn").click(); await t.wait(200); await paste(t); t.ok("the Inbox looked at in between: still the thread", (await files(t)) === "0|0|1", await files(t)); await p.keyboard.press("Escape"); await t.wait(150);
    await noFiles(t); await p.locator("#tText").click(); await p.keyboard.press("Control+k"); await t.wait(200); await paste(t); t.ok("a window is open: into none of them", (await files(t)) === "0|0|0", await files(t)); await p.keyboard.press("Escape"); await t.wait(150);
    await p.locator("#threadX").click(); await t.wait(100); await off(); await paste(t); t.ok("the thread's ✕: the one before it", (await files(t)) === "0|1|0", await files(t)); await noFiles(t);
    // its chat goes away by itself: a picture that is meant for it is in none of the others
    await run(t, "alice", `closeSplit(); await sendGov(s, { k: "channel", id: "goner0000001", name: "goner" }); return 0`); await t.until("bob", `return !!chan("goner")`); await run(t, "bob", `await openChannel(s, "goner0000001"); return 0`); const b = t.p.bob; await b.locator("#text").click(); await b.keyboard.type("only for us");
    const [late] = await Promise.all([b.waitForEvent("filechooser"), b.locator("#attachBtn").click()]); // (the browser's window to pick files, still open when it happens)
    await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "goner0000001" }); return 0`); await t.until("bob", `return !s.channels.has("goner0000001")`); await t.wait(250); await paste(t, "bob"); await b.keyboard.press("Enter"); await t.wait(200);
    t.ok("the channel I wrote in is gone: into no other one", (await files(t, "bob")) === "0|0|0" && !(await said(t, "alice", "general")).includes("") && (await place(t, "bob")) === "general", [await files(t, "bob"), await said(t, "alice", "general")]);
    await late.setFiles([{ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]); await t.wait(200); t.ok("nor one that was being picked for it", (await files(t, "bob")) === "0|0|0" && /^Not added/.test(await line(t, "bob")), [await files(t, "bob"), await line(t, "bob")]);
  },
  "photos that take a moment to be made ready": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE); await thread(t); await readying(t, 200);
    const pick = (sel, ...names) => p.locator(sel).setInputFiles(names.map((n) => ({ name: n, mimeType: "text/plain", buffer: Buffer.from(n) }))), names = () => run(t, "alice", `return boxFor(s, s.current).rows.at(-1).files.map((f) => f.name).join()`);
    await p.locator("#text").click(); await pick("#fileInput", "a.txt", "b.txt", "c.txt"); await p.locator("#tText").click(); await p.keyboard.type("only for the thread", { delay: 50 }); await t.wait(200);
    t.ok("one writes on in the thread: the keys stay there", (await boxes(t)) === "||only for the thread" && (await files(t)) === "3|0|0", [await boxes(t), await files(t)]);
    await noFiles(t); await empty(t); await p.locator("#text").click(); await pick("#fileInput", "a.txt", "b.txt"); await pick("#fileInput", "c.txt"); await p.keyboard.type("our trip"); await p.keyboard.press("Enter"); await t.wait(80); const early = await files(t); await t.wait(1000);
    t.ok("Enter before they are: they go along, all of them and in the order they were picked", (await names()) === "a.txt,b.txt,c.txt" && (await said(t, "alice", "general")).at(-1) === "our trip" && (await files(t)) === "0|0|0" && (await boxes(t)) === "||", [early, await names(), await said(t, "alice", "general"), await files(t), await boxes(t)]);
    await p.locator("#text").click(); await pick("#fileInput", "d.txt"); await p.keyboard.press("Alt+ArrowDown"); await p.keyboard.type("in design", { delay: 40 }); await t.wait(150); t.ok("another channel meanwhile: the keys are in that one's box", (await boxes(t)).startsWith("in design|") && (await place(t)).startsWith("design"), [await boxes(t), await place(t)]);
  },
  "what is attached belongs to the chat it was picked for": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), send = async (x) => { await p.locator("#text").click(); await type(x); await p.keyboard.press("Enter"); await t.wait(250); }; await p.setViewportSize(WIDE); await thread(t, "alice", false); await empty(t);
    await pick(t, "text", "a.txt"); await t.wait(150); await go(t, "design"); t.ok("another channel: nothing is attached there", (await files(t)) === "0|0|0" && !(await p.locator("#tray").isVisible()), await files(t));
    await send("hello design"); t.ok("and nothing goes along", (await sent(t, "design")).join() === "hello design", await sent(t, "design"));
    await go(t, "general"); t.ok("it waited in the first one", (await files(t)) === "1|0|0" && (await t.text("alice", "#tray .tray-name")).join() === "a.txt", [await files(t), await t.text("alice", "#tray .tray-name")]);
    await run(t, "alice", `openHome(); return 0`); await t.wait(150); await go(t, "general"); await run(t, "alice", `await openServer(s.id); return 0`); await t.wait(150); await send("with it"); t.ok("also after a look at Home, and it goes out from there", (await sent(t, "general")).at(-1) === "with it[a.txt]" && (await files(t)) === "0|0|0", [await sent(t, "general"), await files(t)]);
    // two chats that change places, and a thread that is closed
    for (const drafts of [true, false]) {
      const say = drafts ? "" : ", drafts off"; await run(t, "alice", `prefs.chat.drafts = ${drafts}; closeSplit(); await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(300); await noFiles(t); await empty(t);
      await p.locator("#text").click(); await type("for general"); await pick(t, "text", "a.txt"); await t.wait(120); await p.locator("#splitText").click(); await type("for design"); await pick(t, "splitText", "b.txt", "c.txt"); await t.wait(200); await p.locator("#splitSwap").click(); await t.wait(400);
      t.ok(`swapped${say}: the words and the files go with their chats`, (await boxes(t)) === "for design|for general|" && (await files(t)) === "2|1|0" && (await place(t)) === "design", [await boxes(t), await files(t), await place(t)]);
      await p.locator("#splitX").click(); await t.wait(100); await go(t, "general"); await t.wait(200);
      t.ok(drafts ? "the chat beside is closed, and opened in the middle: all of it is there" : "drafts off: a chat that isn't on screen any more keeps nothing", (await boxes(t)).split("|")[0] === (drafts ? "for general" : "") && (await files(t)) === (drafts ? "1|0|0" : "0|0|0"), [await boxes(t), await files(t)]);
      await go(t, "design"); t.ok(`and the other one${say}`, (await boxes(t)).split("|")[0] === (drafts ? "for design" : "") && (await files(t)) === (drafts ? "2|0|0" : "0|0|0"), [await boxes(t), await files(t)]); await noFiles(t); await empty(t); await go(t, "general"); await noFiles(t);
    }
    await run(t, "alice", `prefs.chat.drafts = true; await openThread(s, "thr1111111111111"); return 0`); await pick(t, "tText", "t.txt"); await t.wait(150); await p.locator("#threadX").click(); await t.wait(100); const shut = await files(t); await run(t, "alice", `await openThread(s, "thr1111111111111"); return 0`); await t.wait(150);
    t.ok("a thread that was closed has them again", shut === "0|0|0" && (await files(t)) === "0|0|1", [shut, await files(t)]); await noFiles(t); await p.locator("#threadX").click();
    // the browser's window to pick files is open, and another chat comes up meanwhile
    const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.locator("#attachBtn").click()]); await go(t, "design"); await chooser.setFiles([{ name: "late.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]); await t.wait(200);
    t.ok("picked for the one before: not in this one, and it says so", (await files(t)) === "0|0|0" && (await line(t)) === "Not added: the chat you picked them for isn't open any more", [await files(t), await line(t)]);
    const [again] = await Promise.all([p.waitForEvent("filechooser"), p.locator("#attachBtn").click()]); await again.setFiles([{ name: "now.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]); await t.wait(200); t.ok("the next ones are", (await files(t)) === "1|0|0", await files(t));
  },
  "photos aren't ready yet, and one goes on to another chat": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), out = (ch, n) => t.until("alice", `return boxFor(s, chan("${ch}").id).rows.filter((m) => !m.local).length === ${n}`, 4000).catch(() => {}); await empty(t); await readying(t, 500);
    await p.locator("#text").click(); await pick(t, "text", "1.txt", "2.txt"); await type("only for you"); await p.keyboard.press("Enter"); await go(t, "design"); await p.locator("#text").click(); await type("good morning"); await p.keyboard.press("Enter"); await t.wait(200);
    t.ok("Enter, another channel, a line there: that one goes out at once, by itself", (await sent(t, "design")).join() === "good morning" && (await files(t)) === "0|0|0", [await sent(t, "design"), await files(t)]);
    await out("general", 1); t.ok("the photos follow, where they were meant to go", (await sent(t, "general")).join() === "only for you[1.txt,2.txt]" && (await sent(t, "design")).join() === "good morning" && (await line(t)) === "", [await line(t), await sent(t, "general"), await sent(t, "design")]);
    await go(t, "general"); t.ok("and nothing is left of them there", (await boxes(t)) === "||" && (await files(t)) === "0|0|0", [await boxes(t), await files(t)]);
    // without the first Enter, and one that has no words
    await p.locator("#text").click(); await pick(t, "text", "3.txt"); await go(t, "design"); await p.locator("#text").click(); await type("and again"); await p.keyboard.press("Enter"); await t.wait(900);
    t.ok("not sent yet when one went on: they wait for it too", (await sent(t, "design")).at(-1) === "and again" && (await files(t)) === "0|0|0", [await sent(t, "design"), await files(t)]); await go(t, "general"); const three = await files(t); await noFiles(t);
    await p.locator("#text").click(); await pick(t, "text", "4.txt"); await p.keyboard.press("Enter"); await go(t, "design"); await out("general", 2); t.ok("a photo without a word goes as well", three === "1|0|0" && (await sent(t, "general")).at(-1) === "[4.txt]", [three, await sent(t, "general")]); await go(t, "general"); await noFiles(t);
  },
  "\"Message\" to someone, and it can't be opened": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await empty(t); await p.locator("#text").click(); await p.keyboard.type("half a ");
    await run(t, "alice", `const f = dmEnsure; dmEnsure = async () => { await new Promise((r) => setTimeout(r, 300)); dmEnsure = f; throw new Error("no connection"); }; dmOpenWith(uid("Bob"), s.g.roster.get(uid("Bob"))); return 0`); await p.keyboard.type("lost", { delay: 20 }); await t.wait(500); await p.keyboard.type("sentence");
    t.ok("one is still where one was, and so are the letters", (await boxes(t)) === "half a sentence||" && /^Couldn't open the conversation/.test(await line(t)), [await boxes(t), await line(t)]);
    for (let i = t.errors.length; i--;) if (/no connection/.test(t.errors[i])) t.errors.splice(i, 1); // (the case's own doing)
  },
  "a chat goes away while one writes in it: the words can be copied": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"); await p.setViewportSize(WIDE);
    const fresh = async (th) => { await run(t, "alice", `await sendGov(s, { k: "channel", id: "goner000000${th}", name: "goner${th}" }); return 0`); await t.until("bob", `return !!chan("goner${th}")`); return "goner000000" + th; }, del = async (id) => { await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "${id}" }); return 0`); await t.until("bob", `return !s.channels.has("${id}")`); await t.wait(200); };
    let id = await fresh(1); await run(t, "bob", `await openChannel(s, "${id}"); return 0`); await p.locator("#text").click(); await p.keyboard.type("in the channel"); await del(id); await p.keyboard.type("x"); t.ok("a channel", (await line(t, "bob")) === "#goner1 was deleted Copy what you wrote" && (await copied(t, "bob")) === "in the channel" && (await boxes(t, "bob")) === "||", [await line(t, "bob"), await boxes(t, "bob")]);
    id = await fresh(2); await run(t, "alice", `await openChannel(s, "${id}"); await sendEvent(s, "${id}", { k: "msg", t: "the start" }); await sendEvent(s, "${id}", { k: "thread", id: "thr2222222222222", ref: boxFor(s, "${id}").rows.at(-1).id, name: "The trip" }); return 0`); await t.until("bob", `return !!(s.thr && s.thr.byId.get("thr2222222222222"))`);
    await run(t, "bob", `await openChannel(s, "${id}"); await openThread(s, "thr2222222222222"); return 0`); await p.locator("#tText").click(); await p.keyboard.type("in the thread"); await del(id); t.ok("a thread, with its channel", (await line(t, "bob")) === "#goner2 was deleted Copy what you wrote" && (await copied(t, "bob")) === "in the thread", await line(t, "bob"));
    id = await fresh(3); await run(t, "bob", `await openChannel(s, chan("general").id); openSplit(s, "${id}"); return 0`); await t.wait(200); await p.locator("#splitText").click(); await p.keyboard.type("beside it"); await del(id); t.ok("the chat beside", (await line(t, "bob")) === "#goner3 was deleted Copy what you wrote" && (await copied(t, "bob")) === "beside it", await line(t, "bob"));
    id = await fresh(4); await run(t, "bob", `openSplit(s, "${id}"); $("toast").classList.remove("show"); return 0`); await t.wait(200); await p.locator("#text").click(); await p.keyboard.type("going "); await del(id); await p.keyboard.type("on"); t.ok("nothing was written in it: it just goes, and one writes on", (await line(t, "bob")) === "" && (await boxes(t, "bob")).startsWith("going on|"), [await line(t, "bob"), await boxes(t, "bob")]);
    await run(t, "alice", `await sendGov(s, { k: "kick", uid: uid("Bob") }); return 0`); await t.until("bob", `return !S.servers.has("${t.srv}")`); await t.wait(200); t.ok("kicked out of the server", /^You were kicked from "Bench" Copy what you wrote$/.test(await line(t, "bob")) && (await copied(t, "bob")) === "going on", await line(t, "bob"));
  },
  "several chats go away one after the other: the words of all of them": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"), write = async (sel, x) => { await p.locator(sel).click(); await p.keyboard.type(x); }, gone = `$("toast").classList.remove("show"); return 0`; await p.setViewportSize(WIDE);
    const chan = async (id, n, only) => { await run(t, "alice", `await sendGov(s, { k: "channel", id: "${id}", name: "${n}" }); ${only ? `await sendGov(s, { k: "channel-perms", id: "${id}", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }); await sendGov(s, { k: "channel-perms", id: "${id}", t: "r", tid: rid("Artist"), a: P.VIEW_CHANNEL, d: 0 });` : ""} return 0`); await t.until("bob", `return s.channels.has("${id}") && canSee(s, "${id}")`); return id; };
    const one = await chan("goner0000001", "one"), two = await chan("goner0000002", "two"); await run(t, "bob", `await openChannel(s, "${one}"); return 0`); await write("#text", "in the first"); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "${one}" }); return 0`); await t.until("bob", `return !s.channels.has("${one}")`); await t.wait(150);
    await run(t, "bob", `await openChannel(s, "${two}"); return 0`); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "${two}" }); return 0`); await t.until("bob", `return !s.channels.has("${two}")`); await t.wait(200);
    t.ok("a channel, and then the next one: the button stays", (await line(t, "bob")) === "#two was deleted Copy what you wrote" && (await copied(t, "bob")) === "in the first", await line(t, "bob"));
    const three = await chan("goner0000003", "three"); await run(t, "bob", `await openChannel(s, "${three}"); return 0`); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "${three}" }); return 0`); await t.until("bob", `return !s.channels.has("${three}")`); await t.wait(200); t.ok("once it was used, the next line doesn't have them again", (await line(t, "bob")) === "#three was deleted", await line(t, "bob"));
    // a role that has the channel in the middle and the one beside it
    await chan("roled0000001", "ours", true); await chan("roled0000002", "ours too", true); await run(t, "bob", `${gone.replace("return 0", "")} await openChannel(s, "roled0000001"); openSplit(s, "roled0000002"); return 0`); await t.wait(300); await write("#text", "in the middle"); await write("#splitText", "beside it"); await run(t, "alice", `await sendGov(s, { k: "member-roles", uid: uid("Bob"), roles: [] }); return 0`); await t.until("bob", `return !canSee(s, "roled0000001")`); await t.wait(250);
    const both = await line(t, "bob"), words = await copied(t, "bob"); t.ok("a role: the words of both", /^You can't see #ours any more Copy what you wrote$/.test(both) && words.split("\n\n").sort().join() === "beside it,in the middle", [both, words]);
    // a ban takes the channel first, then the server
    await run(t, "bob", `await openChannel(s, chan("general").id); return 0`); await write("#text", "my long unsent words"); await run(t, "alice", `await sendGov(s, { k: "ban", uid: uid("Bob") }); return 0`); await t.until("bob", `return !S.servers.has("${t.srv}")`); await t.wait(250);
    t.ok("banned: too", /^You were banned from "Bench" Copy what you wrote$/.test(await line(t, "bob")) && (await copied(t, "bob")) === "my long unsent words", await line(t, "bob"));
  },
  "the chat beside goes away while another server is in the middle, or Home": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"), other = await run(t, "bob", `await createServer("Mine", false); for (const d of document.querySelectorAll("dialog[open]")) d.close(); return cur().id`); await p.setViewportSize(WIDE); const pane = () => p.locator("#splitPane").isVisible(), middle = () => run(t, "bob", `return cur() ? cur().name : "Home"`);
    for (const [name, there, open] of [["another server", "Mine", `await openServer("${other}")`], ["Home", "Home", "openHome()"]]) for (const [what, how, says] of [["deleted", `await sendGov(s, { k: "delete-channel", id: chan("design").id })`, /^#design was deleted Copy what you wrote$/], ["kicked", `await sendGov(s, { k: "kick", uid: uid("Bob") })`, /^You were kicked from "[^"]+" Copy what you wrote$/]]) {
      await t.server({ people: ["bob"], name: name + " " + what }); await run(t, "bob", `$("toast").classList.remove("show"); ${open}; openSplit(S.servers.get("${t.srv}"), chan("design").id); return 0`); await t.wait(350); await p.locator("#splitText").click(); await p.keyboard.type("words beside"); await t.wait(100); const mid = await middle();
      await run(t, "alice", how + "; return 0"); await t.until("bob", `return !S.servers.has("${t.srv}") || !S.servers.get("${t.srv}").channels.has(SP.chId || "x")`); await t.wait(300); await p.keyboard.type(" more"); await p.keyboard.press("Enter"); await t.wait(100);
      t.ok(`${name} in the middle, ${what}: it closes, says so, and has the words`, says.test(await line(t, "bob")) && !(await pane()) && mid === there && (await middle()) === there && (await copied(t, "bob")) === "words beside", [await line(t, "bob"), await pane(), mid]);
    }
  },
  "Home is opened while something is still in the box": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x), home = () => run(t, "alice", `openHome(); return 0`), at = () => run(t, "alice", `return S.current === "${t.srv}" ? s.channels.get(s.current).name : "Home"`); await p.setViewportSize(WIDE); await says(t, "alice", "first"); await empty(t);
    // it had to wait for something, and Home is there before it could go out
    await run(t, "alice", `const f = ensureName; ensureName = async () => { await new Promise((r) => setTimeout(r, 400)); ensureName = f; return true; }; return 0`); await p.locator("#text").click(); await type("only for general"); await p.keyboard.press("Enter"); await home(); await t.wait(600);
    const there = `const v = S.servers.get("${t.srv}"); return boxFor(v, [...v.channels.values()].find((c) => c.name === "general").id).rows.map((m) => m.t).join()`; t.ok("Enter, then Home: it goes out in its channel", (await run(t, "alice", there)) === "first,only for general" && (await line(t)) === "" && (await at()) === "Home", [await line(t), await run(t, "alice", there), await at()]);
    // an edit that wasn't finished isn't a new message afterwards: it is still an edit
    const back = () => run(t, "alice", `await openServer("${t.srv}"); return 0`); await back(); await empty(t); await p.locator("#text").click(); await type("a draft"); await p.keyboard.press("Control+a"); await p.keyboard.press("Delete"); await p.keyboard.press("ArrowUp"); await type("!"); const edit = await boxes(t); await home(); await t.wait(100); const away = await boxes(t); await back(); await t.wait(200);
    t.ok("an edit, Home, and back: it is still on", edit === "only for general!||" && away === "||" && (await boxes(t)) === "only for general!||" && (await edits(t)) === "edit||", [edit, away, await boxes(t), await edits(t)]); await p.locator("#text").click(); await p.keyboard.press("Escape"); t.ok("Esc: the box is as it was before", (await boxes(t)) === "||" && (await edits(t)) === "||", [await boxes(t), await edits(t)]);
    // the chat that was in the middle is beside Home now: one box has its words
    await run(t, "alice", `openSplit(s, s.current); return 0`); await t.wait(200); await p.locator("#text").click(); await type("hello"); await home(); await t.wait(250); const beside = await boxes(t); await p.locator("#splitText").click(); await type(" world"); await p.keyboard.press("Enter"); await t.wait(300);
    await run(t, "alice", `await openServer("${t.srv}"); return 0`); await t.wait(250); t.ok("kept open beside Home, finished and sent there: it isn't in the main box again", beside === "|hello|" && (await said(t, "alice", "general")).at(-1) === "hello world" && (await boxes(t)) === "||", [beside, await said(t, "alice", "general"), await boxes(t)]);
    // a picture goes where the letters go
    await run(t, "alice", `await openChannel(s, chan("general").id); openSplit(s, chan("design").id); openHome(); return 0`); await t.wait(300); await p.locator("#splitText").click(); await paste(t); t.ok("a file pasted into the chat beside Home: it is there", (await files(t)) === "0|1|0", await files(t));
    await noFiles(t); await run(t, "alice", `openNotes(); return 0`); await t.wait(300); await p.locator(".notes-view textarea").first().click().catch(() => {}); await paste(t); t.ok("and into my notes: not into any chat", (await files(t)) === "0|0|0", await files(t));
  },
  "Enter, and the channel is deleted, or another one opened, before the message went out": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"); await run(t, "bob", `ensureName = async () => { await new Promise((r) => setTimeout(r, 700)); return true; }; return 0`); // (it waits for something)
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "goner0000001", name: "goner" }); return 0`); await t.until("bob", `return !!chan("goner")`); await run(t, "bob", `await openChannel(s, "goner0000001"); return 0`);
    await p.locator("#text").click(); await p.keyboard.type("only for goner"); await p.keyboard.press("Enter"); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "goner0000001" }); return 0`); await t.wait(1100);
    t.ok("deleted: it isn't sent anywhere, and the words can be copied", (await line(t, "bob")) === "Your message wasn't sent. That channel is gone Copy what you wrote" && (await copied(t, "bob")) === "only for goner" && !(await said(t, "bob", "general")).length && (await boxes(t, "bob")) === "||", [await line(t, "bob"), await said(t, "bob", "general"), await boxes(t, "bob")]);
    await run(t, "bob", `await openChannel(s, chan("general").id); return 0`); await p.locator("#text").click(); await p.keyboard.type("only for general"); await p.keyboard.press("Enter"); await run(t, "bob", `await openChannel(s, chan("design").id); return 0`); await t.wait(1100);
    t.ok("another one opened: it goes out in its own, and not there", !(await said(t, "bob", "design")).length && (await said(t, "bob", "general")).join() === "only for general" && (await boxes(t, "bob")) === "||", [await line(t, "bob"), await said(t, "bob", "design"), await said(t, "bob", "general"), await boxes(t, "bob")]);
  },
  "my other device deletes the channel I write in": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await run(t, "alice", `await sendGov(s, { k: "channel", id: "goner0000001", name: "goner" }); await openChannel(s, "goner0000001"); return 0`);
    const p2 = (await open(p.context(), p.url().split("?")[0], "alice")).page; for (let i = 0; i < 60 && !(await p2.evaluate((id) => __e(`!!(S.servers.get("${id}") && S.servers.get("${id}").ready)`), t.srv)); i++) await t.wait(100);
    await p.bringToFront(); await p.locator("#text").click(); await p.keyboard.type("only for "); await p2.evaluate((id) => __e(`(async () => { await sendGov(S.servers.get("${id}"), { k: "delete-channel", id: "goner0000001" }); return 0; })()`), t.srv);
    await t.until("alice", `return !s.channels.has("goner0000001")`); await t.wait(250); await p.keyboard.type("these people"); await p.keyboard.press("Enter"); await t.wait(200);
    t.ok("the rest isn't in the channel that is there now, and the words can be copied", (await boxes(t)) === "||" && !(await said(t, "alice", "general")).length && (await line(t)) === "#goner was deleted Copy what you wrote", [await boxes(t), await said(t, "alice", "general"), await line(t)]);
    // by hand, on this page
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "goner0000002", name: "goner" }); await openChannel(s, "goner0000002"); $("toast").classList.remove("show"); deleteChannel(s, "goner0000002"); return 0`); await t.wait(200); await t.click("alice", "#dlgConfirmOk"); await t.until("alice", `return !s.channels.has("goner0000002")`); await t.wait(700); await p.keyboard.type("hello");
    t.ok("deleted by hand: one knows, and the next channel's box is ready", (await boxes(t)) === "hello||" && !/was deleted/.test(await line(t)), [await boxes(t), await line(t)]);
  },
  "Esc while nothing is selected": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), esc = async () => { await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press("Escape"); await t.wait(100); return edits(t); }; await p.setViewportSize(WIDE); await thread(t); await run(t, "alice", `await sendThreadEvent(s, curThread(), { k: "msg", t: "in the thread" }); return 0`);
    await editLast(t, "main"); await p.locator("#text").click(); const a = [await edits(t), await esc()]; await run(t, "alice", `startReply(rowsOf(BOX.thread.d).rows.at(-1)); return 0`); await p.locator("#tText").click(); const b = [await edits(t), await esc()]; t.ok("the edit or the answer in the box one was writing in is called off, as it says", a.join() === "edit||,||" && b.join() === "||reply,||", [a, b]);
    await editLast(t, "main"); await run(t, "alice", `startReply(rowsOf(BOX.thread.d).rows.at(-1)); return 0`); await p.locator("#tText").click(); const c = await esc(); t.ok("only that one, and the thread stays open", c === "edit||" && (await place(t)) === "general + The trip", [c, await place(t)]);
  },
  "Enter and Send with nothing in the box": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), at = () => p.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName); await empty(t);
    await p.locator("#composer .send").click(); await t.wait(150); t.ok("Send: the box doesn't get the focus (a phone's keyboard would come up)", (await at()) !== "text", await at());
    await p.locator("#text").click(); await p.keyboard.press("Enter"); await t.wait(150); t.ok("Enter in it: it keeps it, and nothing is sent", (await at()) === "text" && !(await said(t, "alice", "general")).length, await at());
    await p.locator("#text").fill("hello"); await p.locator("#composer .send").click(); await t.wait(250); t.ok("Send with words in it: they go out, and one can write on", (await at()) === "text" && (await said(t, "alice", "general")).join() === "hello", [await at(), await said(t, "alice", "general")]);
  },
  "a server picked while the lists lie over the chat": async (t) => {
    const first = (await t.server({ people: ["bob"] })).id, p = await t.page("alice"); await run(t, "alice", `await createServer("Second", false); for (const d of document.querySelectorAll("dialog[open]")) d.close(); await openServer("${first}"); return 0`); await p.setViewportSize({ width: 620, height: 800 }); await t.wait(150); await empty(t);
    await p.locator("#openSide").click(); await t.wait(300); await t.click("alice", "#serverList .rail-btn:not(.active)"); await t.wait(400); await p.keyboard.type("abc"); t.ok("its channels are still in front, so nothing is typed under them", (await boxes(t)) === "||" && (await run(t, "alice", `return cur().name`)) === "Second", await boxes(t));
    await t.click("alice", "#channelList li:has-text('general')"); await t.wait(300); await p.keyboard.type("abc"); t.ok("a channel picked: its box", (await boxes(t)) === "abc||", await boxes(t));
  },
};

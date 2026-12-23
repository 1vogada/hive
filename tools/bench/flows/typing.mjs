// where the letters go: a letter that is lost is better than one in another chat, and what one writes stays where it was meant to go,
// whatever is opened, closed, saved or taken away meanwhile (src/chat/type-on.js, src/composer/submit.js). More of it: keys.mjs

const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const says = async (t, who, text) => { await run(t, who, `await sendEvent(s, s.current, { k: "msg", t: ${JSON.stringify(text)} }); return 0`); return t.until("alice", `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };
const WIDE = { width: 1500, height: 820 };
// what stands in the three boxes: "channel|chat beside|thread"
const boxes = (t, who = "alice") => t.p[who].evaluate(() => ["text", "splitText", "tText"].map((id) => document.getElementById(id).value).join("|"));
const empty = (t, who = "alice") => t.p[who].evaluate(async () => { document.activeElement.blur(); for (const id of ["text", "splitText", "tText"]) { const x = document.getElementById(id); x.value = ""; x.dispatchEvent(new Event("input")); } await new Promise((r) => setTimeout(r, 350)); for (const k of Object.keys(localStorage)) if (k.includes("hive-draft-")) localStorage.removeItem(k); });
const place = (t, who = "alice") => run(t, who, `const v = cur(); return !v ? "Home" : (v.dm ? "DM " + dmTitle(v) : v.channels.get(v.current).name) + (curThread() ? " + " + curThread().name : "")`);
const said = (t, who, ch) => run(t, who, `return boxFor(s, chan("${ch}").id).rows.map((m) => m.t)`);
// every message, edit, channel and new conversation takes a while from now on (0: no more)
const slow = (t, who, ms) => run(t, who, `for (const v of S.servers.values()) { const c = v.conn; if (!c.__slow) { c.__slow = 1; for (const k of ["send", "history"]) { const f = c[k]; c[k] = async function (...a) { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return f.apply(this, a); }; } } } if (!window.__rpc) { const f = serverRpc, d = demoConn; window.__rpc = 1; serverRpc = async (...a) => { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return f(...a); }; demoConn = (...a) => { const c = d(...a), h = c.history; c.history = async function (...x) { if (window.__wait) await new Promise((r) => setTimeout(r, window.__wait)); return h.apply(this, x); }; return c; }; } window.__wait = ${ms}; return 0`);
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
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize(WIDE); const edits = () => run(t, "alice", `return [S.compose, SP.compose, T.compose].map((c) => (c ? c.mode : "")).join("|")`);
    for (const key of ["Alt+ArrowUp", "Control+ArrowUp", "Shift+ArrowUp"]) { await run(t, "alice", `await openChannel(s, chan("design").id); return 0`); await empty(t); await says(t, "alice", "done"); await p.locator("#text").click(); await p.keyboard.press(key); await t.wait(150); t.ok(`${key}: ${key[0] === "A" ? "the channel above" : "nothing"}`, (await edits()) === "||" && (await place(t)) === (key[0] === "A" ? "general" : "design") && (await boxes(t)) === "||", [await edits(), await place(t), await boxes(t)]); }
    await run(t, "alice", `await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); await p.keyboard.press("Alt+Shift+ArrowUp"); await t.wait(150); t.ok("in the chat beside too", (await edits()) === "||", await edits());
    await p.locator("#splitText").click(); await p.keyboard.press("ArrowUp"); await t.wait(100); t.ok("↑ alone edits the last message", (await edits()) === "|edit|" && (await boxes(t)) === "|done|", [await edits(), await boxes(t)]);
  },
  "only what has words of its own can be edited": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await says(t, "alice", "just words");
    for (const [name, m] of Object.entries({ "a poll": `t: "📊 Which one?", poll: { q: "Which one?", a: ["a", "b"] }`, "a checklist": `t: "☑️ List", cl: { t: "List", i: ["milk"] }`, "something planned": `t: "📅 Game night", poll: { q: "Game night", a: ["Coming", "Maybe", "Can't come"] }, evt: { t: "Game night", at: Date.now() + 864e5 }`, "a game": `t: "🎮 Chess", game: { p: "chess-pack", g: "chess", t: "Chess", n: 2, d: "" }` })) {
      const id = await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", ${m} }); await new Promise((r) => setTimeout(r, 80)); return boxFor(s, s.current).rows.at(-1).id`), row = p.locator(`#log .msg[data-id="${id}"]`);
      await row.click({ button: "right", position: { x: 200, y: 12 } }); await t.wait(200); const l = await t.text("alice", ".mn .mn-i"); await p.keyboard.press("Escape"); await t.wait(100); await row.hover({ position: { x: 200, y: 12 } }); const acts = await row.locator(".actions button").evaluateAll((b) => b.map((x) => x.title));
      t.ok(`${name}: no Edit in its menu or its buttons`, l.length > 3 && !l.some((x) => /^Edit/.test(x)) && acts.length > 1 && !acts.includes("Edit"), [l, acts]);
    }
    await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await t.wait(100); t.ok("↑ edits the newest one that has", (await boxes(t)) === "just words||", await boxes(t));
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
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await says(t, "alice", "first"); await thread(t); await run(t, "alice", `await submitThread("in it"); return 0`);
    const last = (ch) => said(t, "alice", ch).then((l) => l[0]);
    for (const [name, ta, where] of [["the channel", "#text", 0], ["a thread", "#tText", 2], ["the chat beside", "#splitText", 1]]) {
      if (where === 1) { await run(t, "alice", `closeThread(); await openChannel(s, chan("design").id); await sendEvent(s, s.current, { k: "msg", t: "over there" }); await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(400); }
      const at = async () => (await boxes(t)).split("|")[where]; await empty(t); await p.locator(ta).click(); await p.keyboard.press("ArrowUp"); await type("!"); await slow(t, "alice", 500); await p.keyboard.press("Enter"); await t.wait(80); await type(" next one"); await t.wait(900);
      t.ok(`${name}: what is typed meanwhile stays, the edit is gone from the box`, (await at()) === "next one", await at());
      await slow(t, "alice", 0); await empty(t); await p.locator(ta).click(); await type("a draft"); await run(t, "alice", where === 1 ? `splitEdit(boxFor(s, SP.chId).rows.findLast((m) => canEdit(s, m))); return 0` : where === 2 ? `threadStartEdit(curThread().box.rows.findLast((m) => canEdit(s, m))); return 0` : `startEdit(boxFor(s, s.current).rows.findLast((m) => canEdit(s, m))); return 0`); await type("?"); await p.keyboard.press("Enter"); await t.wait(300);
      t.ok(`${name}: what stood in the box before the edit is back`, (await at()) === "a draft", await at());
    }
    await run(t, "alice", `closeSplit(); await openChannel(s, chan("general").id); return 0`); await empty(t); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await type("*"); await slow(t, "alice", 700); await p.keyboard.press("Enter"); await t.wait(60); await p.keyboard.press("Alt+ArrowDown"); await t.wait(80); await type("hello design"); await p.keyboard.press("Enter"); await type("more"); await t.wait(120);
    t.ok("the next channel doesn't wait for it", (await said(t, "alice", "design")).includes("hello design") && (await boxes(t)) === "more||", [await said(t, "alice", "design"), await boxes(t)]);
    await t.wait(1500); t.ok("and is left alone when it is saved", (await boxes(t)) === "more||" && (await said(t, "alice", "general")).some((x) => x.endsWith("*")), [await boxes(t), await last("general"), await said(t, "alice", "general")]); await slow(t, "alice", 0);
    // it isn't saved, and by then another channel is open: the words aren't lost
    await run(t, "alice", `await openChannel(s, chan("general").id); s.conn.send = async () => { await new Promise((r) => setTimeout(r, 300)); throw new Error("no"); }; return 0`); await empty(t); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await type(" long and new"); await p.keyboard.press("Enter"); await p.keyboard.press("Alt+ArrowDown"); await t.wait(600);
    t.ok("not saved, and one is elsewhere: it says so and still has the words", (await t.text("alice", "#toast.show")).join().replace(/\s+/g, " ") === "Couldn't save the edit, check your connection Copy what you wrote", await t.text("alice", "#toast.show")); for (let i = t.errors.length; i--;) if (/Error: no\b/.test(t.errors[i])) t.errors.splice(i, 1); // (the case's own doing)
  },
  "Enter, and on to another channel before it could go out": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), type = (x) => p.keyboard.type(x); await p.setViewportSize(WIDE); await empty(t); const draft = (ch) => run(t, "alice", `return (store.json("hive-draft-" + s.id + "-" + chan("${ch}").id, null) || {}).t || ""`);
    await run(t, "alice", `await openChannel(s, chan("design").id); return 0`); await p.locator("#text").click(); await type("not finished"); await t.wait(350); await run(t, "alice", `await openChannel(s, chan("general").id); return 0`); await p.locator("#text").click();
    await run(t, "alice", `shortcodes = null; loadShortcodes = () => new Promise((r) => setTimeout(r, 500)); return 0`); await p.evaluate(() => document.execCommand("insertText", false, "see :fire: here")); await p.keyboard.press("Enter"); await t.wait(80); await p.keyboard.press("Alt+ArrowDown"); await t.wait(800);
    t.ok("the other channel's draft isn't sent for it", (await boxes(t)) === "not finished||" && !(await said(t, "alice", "design")).length && !(await said(t, "alice", "general")).length, [await boxes(t), await said(t, "alice", "design"), await said(t, "alice", "general")]);
    t.ok("it says so, with a way there", (await t.text("alice", "#toast.show")).join().replace(/\s+/g, " ") === "Your message wasn't sent Go there", await t.text("alice", "#toast.show"));
    await t.click("alice", "#toast button"); await t.wait(300); t.ok("where the words still are", (await place(t)) === "general" && (await boxes(t)) === "see :fire: here||" && (await draft("design")) === "not finished", [await place(t), await boxes(t), await draft("design")]);
  },
  "a server picked while the lists lie over the chat": async (t) => {
    const first = (await t.server({ people: ["bob"] })).id, p = await t.page("alice"); await run(t, "alice", `await createServer("Second", false); for (const d of document.querySelectorAll("dialog[open]")) d.close(); await openServer("${first}"); return 0`); await p.setViewportSize({ width: 620, height: 800 }); await t.wait(150); await empty(t);
    await p.locator("#openSide").click(); await t.wait(300); await t.click("alice", "#serverList .rail-btn:not(.active)"); await t.wait(400); await p.keyboard.type("abc"); t.ok("its channels are still in front, so nothing is typed under them", (await boxes(t)) === "||" && (await run(t, "alice", `return cur().name`)) === "Second", await boxes(t));
    await t.click("alice", "#channelList li:has-text('general')"); await t.wait(300); await p.keyboard.type("abc"); t.ok("a channel picked: its box", (await boxes(t)) === "abc||", await boxes(t));
  },
};

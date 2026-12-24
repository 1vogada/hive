// the app without a mouse: a chat is one stop for the Tab key and ↑ ↓ go through its messages, what is typed with nothing selected goes
// into the message box, F6 goes round the window, a screen reader says what comes in

const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const says = async (t, who, text, more = "") => { await run(t, who, `await sendEvent(s, s.current, { k: "msg", t: ${JSON.stringify(text)}${more} }); return 0`); return t.until("alice", `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };
// where the keys are: the words of the message (row), or of what has the focus in it (in), or of anything else (at)
const HERE = `const a = document.activeElement, r = a.closest(".msg, .sys-line, .intro"), log = a.closest(".log"), w = (x) => (x.getAttribute("aria-label") || x.innerText || x.placeholder || x.id || x.tagName).trim().replace(/\\s+/g, " ").slice(0, 80);
  return a === document.body ? { at: "nothing" } : !r ? { at: a.id || w(a) } : { log: log.id || "notes", row: (r.querySelector(":scope > .body .text") || r).innerText.trim().replace(/\\s+/g, " ").slice(0, 60), id: r.dataset.id || "", in: a === r ? "" : w(a), bar: !!r.querySelector(".actions, .note-acts")?.getClientRects().length, ring: getComputedStyle(a).outlineStyle }`;
const here = (t, who = "alice") => run(t, who, HERE);
const press = async (t, who, ...keys) => { for (const k of keys) { await t.p[who].keyboard.press(k); await t.wait(40); } return here(t, who); };
const boxOf = (t, who, id = "text") => t.p[who].evaluate((q) => { const x = document.getElementById(q); return x.value; }, id);
const block = async (t, name) => { await run(t, "alice", `friendBlock(uid("${name}"), "${name}").catch(console.error); return 0`); await t.click("alice", "dialog[open] button", "Block"); await t.until("alice", `return isBlocked(uid("${name}")) && !document.querySelector("dialog[open]")`); };
const clear = (t, who, id = "text") => t.p[who].evaluate((q) => { const x = document.getElementById(q); x.value = ""; x.dispatchEvent(new Event("input")); document.activeElement.blur(); }, id);

export const cases = {
  "a chat is one stop for the Tab key": async (t) => {
    await t.server({ people: ["bob"] });
    const ids = []; for (const [who, x] of [["bob", "see https://example.com and https://example.org"], ["alice", "one"], ["bob", "two https://example.net"], ["bob", "three"]]) ids.push(await says(t, who, x));
    await t.click("alice", "#text");
    let h = await press(t, "alice", "Shift+F6");
    t.ok("from the box: the newest message, with a ring around it", h.row === "three" && h.in === "" && h.bar && h.ring === "solid", h);
    h = await press(t, "alice", "ArrowUp"); t.ok("↑: the one before", h.id === ids[2] && !h.in, h);
    h = await press(t, "alice", "Tab"); t.ok("Tab: what is in it, its link first", h.id === ids[2] && h.in === "https://example.net", h);
    h = await press(t, "alice", "Tab"); t.ok("then its buttons", h.id === ids[2] && h.in === "React", h);
    h = await press(t, "alice", "Shift+Tab", "Shift+Tab"); t.ok("Shift+Tab: back to the message itself", h.id === ids[2] && h.in === "", h);
    h = await press(t, "alice", "ArrowDown"); t.ok("↓: the next one", h.id === ids[3], h);
    h = await press(t, "alice", "ArrowDown"); t.ok("↓ on the newest: the message box", h.at === "text", h);
    h = await press(t, "alice", "Shift+F6", "Home"); t.ok("Home: the start of the chat", /^Welcome to #general/.test(h.row), h);
    h = await press(t, "alice", "ArrowDown"); t.ok("and ↓ from there: the first message", h.id === ids[0], h);
    h = await press(t, "alice", "End"); t.ok("End: the newest", h.id === ids[3], h);
    h = await press(t, "alice", "Escape"); t.ok("Esc: the message box", h.at === "text", h);
    let k = 0; const past = []; do { h = await press(t, "alice", "Shift+Tab"); past.push(h.at); k++; } while (!h.log && k < 12);
    t.ok("Shift+Tab gets there too, past what stands before the box", h.id === ids[3] && !h.in && k <= 3, [k, past, h]);
    await run(t, "alice", `$("text").focus(); return 0`);
    await press(t, "alice", "Shift+F6", "ArrowUp"); await run(t, "alice", `document.querySelector("#topBtns button:not([hidden])").focus(); return 0`);
    k = 0; do { h = await press(t, "alice", "Tab"); k++; } while (!h.log && k < 25);
    t.ok("Tab from the buttons on top: the chat, at the message where the keys were last", h.id === ids[2] && !h.in, h);
    h = await press(t, "alice", "ArrowDown"); k = 0; do { h = await press(t, "alice", "Tab"); k++; } while (h.id === ids[3] && k < 12);
    t.ok("and Tab goes on to the message box, past every other message", !h.log && k <= 7, [k, h]);
  },
  "Enter on a message is its menu, and the keys come back to it": async (t) => {
    await t.server({ people: ["bob"] });
    const ids = []; for (const x of ["one", "two", "three", "four"]) ids.push(await says(t, "alice", x));
    await t.click("alice", "#text"); await press(t, "alice", "Shift+F6", "ArrowUp");
    await press(t, "alice", "Enter"); await t.wait(150);
    t.ok("its menu is open", (await t.text("alice", ".mn .mn-i .mn-t")).includes("Pin message"), await t.text("alice", ".mn .mn-i .mn-t"));
    let h = await press(t, "alice", "Escape"); await t.wait(250); h = await here(t);
    t.ok("Esc closes it: on the same message", h.id === ids[2] && !h.in, h);
    await run(t, "bob", `await react(s, boxFor(s, s.current).byId.get(${JSON.stringify(ids[2])}), "👍"); return 0`);
    await t.until("alice", `return !!document.querySelector('#log .msg[data-id="${ids[2]}"] .react')`); h = await here(t);
    t.ok("someone reacts, the message is drawn again: still on it", h.id === ids[2] && !h.in && h.ring === "solid", h);
    await run(t, "alice", `scheduleRender(); return 0`); await t.wait(120); h = await here(t);
    t.ok("the whole chat is drawn again: still on it", h.id === ids[2] && !h.in, h);
    h = await press(t, "alice", "Tab"); t.ok("Tab: the reaction under it", /👍/.test(h.in), h);
    await press(t, "alice", "Enter"); await t.until("alice", `return !!document.querySelector('#log .msg[data-id="${ids[2]}"] .react.on')`); h = await here(t);
    t.ok("pressed: on the reaction still, which is mine now too", h.id === ids[2] && /👍/.test(h.in), h);
    await press(t, "alice", "Escape", "Enter"); await t.wait(150);
    await press(t, "alice", "d"); await press(t, "alice", "Enter"); await t.p.alice.waitForSelector("dialog.dlg[open]"); await t.wait(80);
    await t.p.alice.keyboard.press("Enter"); await t.until("alice", `return !document.querySelector('#log .msg[data-id="${ids[2]}"]') && !document.querySelector("dialog[open]")`); await t.wait(200); h = await here(t);
    t.ok("deleted: on the one after it", h.id === ids[3] && !h.in, h);
    await run(t, "alice", `await sendEvent(s, s.current, { k: "del", ref: ${JSON.stringify(ids[3])} }); return 0`); await t.until("alice", `return !document.querySelector('#log .msg[data-id="${ids[3]}"]')`); await t.wait(100); h = await here(t);
    t.ok("that one goes too, it was the last: on the one before", h.id === ids[1], h);
  },
  "what only the mouse could reach in a message": async (t) => {
    await t.server({ people: ["bob"] });
    const first = await says(t, "bob", "where are we going?"); for (let i = 0; i < 25; i++) await run(t, "bob", `await sendEvent(s, s.current, { k: "msg", t: "line ${i}" }); return 0`);
    await t.until("alice", `return boxFor(s, s.current).rows.at(-1).t === "line 24"`);
    const id = await says(t, "bob", "ask @Alice, it is ||a secret||", `, re: ${JSON.stringify(first)}`);
    await t.click("alice", "#text"); let h = await press(t, "alice", "Shift+F6");
    const label = await run(t, "alice", `return document.activeElement.getAttribute("aria-label")`);
    t.ok("a screen reader says who, when, what it answers, and not the secret", /^(Today\. )?Bob, .+: in reply to Bob: where are we going\? ask @Alice, it is \(spoiler\)/.test(label) && !/a secret/.test(label), label);
    h = await press(t, "alice", "Tab"); t.ok("the quote on top of it", /where are we going/.test(h.in), h);
    h = await press(t, "alice", "Tab"); t.ok("the mention", h.in === "@Alice,", h);
    h = await press(t, "alice", "Tab"); t.ok("the spoiler, by that name", h.in === "Spoiler", h);
    h = await press(t, "alice", "Enter"); t.ok("Enter shows it", h.in === "a secret" && await run(t, "alice", `return document.activeElement.matches(".spoiler.shown")`), h);
    h = await press(t, "alice", " "); t.ok("Space hides it again, and the chat didn't scroll away", h.in === "Spoiler" && h.id === id, h);
    await press(t, "alice", "Shift+Tab", "Enter"); await t.p.alice.waitForSelector("#dlgProfile[open]"); await t.wait(100);
    t.ok("Enter on the mention: who it is", /Alice/.test((await t.text("alice", "#dlgProfile")).join()));
    await t.p.alice.keyboard.press("Escape"); await t.wait(300); h = await here(t); t.ok("closed: on the mention again", h.id === id && h.in === "@Alice,", h);
    await press(t, "alice", "Shift+Tab", "Enter"); await t.wait(700); h = await here(t);
    t.ok("Enter on the quote: the keys are on the message it answers", h.id === first && !h.in && h.ring === "solid", h);
    t.ok("which is on the screen", await run(t, "alice", `const a = document.activeElement.getBoundingClientRect(), l = $("log").getBoundingClientRect(); return a.top >= l.top && a.bottom <= l.bottom`));
  },
  "a name in a poll, a checklist and an event opens who it is, like in a message": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), BOB = "#dlgProfile[open]", shut = async () => { await p.keyboard.press("Escape"); await t.until("alice", `return !document.querySelector("dialog[open], .mn")`); await t.wait(120); };
    const e = `{ t: "Games at @Bob, see #design", at: Date.now() + 9e6, w: "with @Bob", d: "Ask @Bob" }`;
    await run(t, "alice", `const c = s.current, e = ${e}; await sendEvent(s, c, { k: "msg", t: "Poll", poll: { q: "Is @Bob coming?", a: ["Ask @Bob", "No"], multi: false, end: null } });
      await sendEvent(s, c, { k: "msg", t: "List", cl: { t: "For @Bob", i: ["Call @Bob", "Pack"], open: true } }); await sendEvent(s, c, { k: "msg", t: "Games", evt: e, poll: evtPoll(e) }); return 0`);
    await t.until("alice", `return !!document.querySelector("#log .evt")`);
    for (const x of [".poll-q", ".cl-title", ".cl-label", ".evt-title", ".evt-line", ".evt-desc"]) {
      const at = p.locator(`#log ${x} .at`).first(); await at.click(); const card = await t.until("alice", `return !!document.querySelector("${BOB}")`, 1500); t.ok(`a click, ${x}`, card === true && /Bob/.test((await t.text("alice", BOB)).join())); await shut();
      await at.click({ button: "right" }); await t.wait(150); const menu = (await t.text("alice", ".mn")).join(); t.ok(`a right-click, ${x}: that person's menu`, /Bob.*Mention/.test(menu) && !/Reply/.test(menu), menu.slice(0, 80)); await shut();
    }
    t.ok("an event's title has its #channel as a link too", (await t.text("alice", "#log .evt-title .chan-link")).join() === "#design", await t.text("alice", "#log .evt-title"));
    await p.locator("#log .poll-opt .at").click(); await t.until("alice", `return !!document.querySelector("#log .poll-opt.mine")`); t.ok("in an answer of the poll a click votes, so the name doesn't look like a button of its own", !(await run(t, "alice", `return !!document.querySelector("${BOB}")`)) && await run(t, "alice", `const a = document.querySelector("#log .poll-opt .at"), q = document.querySelector("#log .poll-q .at"); return a.matches(":hover") && getComputedStyle(a).backgroundColor === getComputedStyle(q).backgroundColor`));
    await t.click("alice", "#text"); let h = await press(t, "alice", "Shift+F6", "Tab"); t.ok("with the keys: Tab goes to the name", /^@Bob/.test(h.in), h);
    await press(t, "alice", "Enter"); await t.until("alice", `return !!document.querySelector("${BOB}")`, 1500); t.ok("and Enter opens it", /Bob/.test((await t.text("alice", BOB)).join())); await shut();
    await press(t, "alice", "Escape", "ArrowUp", "ArrowUp"); const seen = []; for (let i = 0; i < 3; i++) { h = await press(t, "alice", "Tab"); seen.push(h.in); } t.ok("in a poll: the name in the question, then the answers", /^@Bob/.test(seen[0]) && /Ask @Bob/.test(seen[1]) && /No/.test(seen[2]), seen);
  },
  "the folded messages of someone who is blocked": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const a = await says(t, "carol", "hi"), b = await says(t, "bob", "spam one"); await says(t, "bob", "spam two"); await says(t, "carol", "bye");
    await block(t, "Bob"); await t.until("alice", `return !!document.querySelector("#log .blocked-msg")`);
    await t.click("alice", "#text"); let h = await press(t, "alice", "Shift+F6", "ArrowUp"); t.ok("↑ stops at the folded ones", /2 blocked messages/.test(h.row) && !h.in, h);
    await run(t, "alice", `scheduleRender(); return 0`); await t.wait(120); h = await here(t); t.ok("drawn again: still there", /2 blocked messages/.test(h.row), h);
    await press(t, "alice", "Enter"); await t.wait(200); h = await here(t); t.ok("Enter shows them: on the first of them", h.id === b, h);
    h = await press(t, "alice", "ArrowDown"); t.ok("↓ the second", h.row === "spam two", h);
    h = await press(t, "alice", "ArrowUp", "ArrowUp"); t.ok("↑ ↑ the one before both", h.id === a, h);
  },
  "older messages with ↑": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `for (let i = 0; i < 260; i++) await sendEvent(s, s.current, { k: "msg", t: "n " + i }); return 0`, 60000);
    await run(t, "alice", `const c = s.current; s.msgs.delete(c); await openChannel(s, chan("design").id); await openChannel(s, c); return 0`); await t.until("alice", `return !!document.querySelector("#log .older")`);
    await t.click("alice", "#text"); let h = await press(t, "alice", "Shift+F6", "Home"); const top = h.row, had = await run(t, "alice", `return document.querySelectorAll("#log .msg").length`);
    await press(t, "alice", "ArrowUp"); await t.until("alice", `return document.querySelectorAll("#log .msg").length > ${had}`); await t.wait(100); h = await here(t);
    t.ok("they are loaded, the keys stay on the same message", h.row === top, [top, h]);
    h = await press(t, "alice", "ArrowUp"); t.ok("↑ again: the one before it", h.row === "n " + (Number(top.slice(2)) - 1), h);
    h = await press(t, "alice", "PageDown"); const n1 = Number(h.row.slice(2)); t.ok("Page down: a screen further", n1 > Number(top.slice(2)) + 3, h);
    h = await press(t, "alice", "PageUp"); t.ok("Page up: back up", Number(h.row.slice(2)) < n1 - 3, h);
  },
  "a reply to a message that isn't loaded, here and in the chat beside": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"); await p.setViewportSize({ width: 1500, height: 800 });
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "the first" }); for (let i = 0; i < 420; i++) await sendEvent(s, s.current, { k: "msg", t: "n " + i }); const m = boxFor(s, s.current).rows.find((x) => x.t === "the first"); await sendEvent(s, s.current, { k: "msg", t: "I answer that", re: m.id }); window.__c = s.current; return 0`, 90000);
    const again = `s.msgs.delete(window.__c); await openChannel(s, chan("design").id);`, quote = (log) => p.locator(`#${log} .msg:has-text("I answer that") .reply-line`), seen = (log) => run(t, "alice", `const f = document.querySelector("#${log} .msg.flash"), r = f && f.getBoundingClientRect(), l = document.querySelector("#${log}").getBoundingClientRect(); return f && r.top >= l.top && r.bottom <= l.bottom ? f.querySelector(".text").textContent.trim() : ""`);
    await run(t, "alice", `${again} openSplit(s, window.__c); return 0`); await quote("splitLog").waitFor(); t.ok("the first isn't loaded yet", !(await run(t, "alice", `return boxFor(s, window.__c).rows.some((x) => x.t === "the first")`)));
    // without a connection it says so once
    await run(t, "alice", `window.__said = []; const was = toast; toast = (x, o) => { window.__said.push(x); return was(x, o); }; window.__h = s.conn.history; s.conn.history = async () => { throw new TypeError("Failed to fetch"); }; return 0`);
    await quote("splitLog").click(); await t.wait(500); t.ok("no connection: said once", (await run(t, "alice", `return window.__said.join("|")`)) === "Couldn't load older messages", await run(t, "alice", `return window.__said.join("|")`));
    for (let i = t.errors.length; i--;) if (/Failed to fetch/.test(t.errors[i])) t.errors.splice(i, 1); // (the one this case made)
    await run(t, "alice", `s.conn.history = window.__h; return 0`);
    await quote("splitLog").click(); await t.until("alice", `return !!document.querySelector("#splitLog .msg.flash")`, 8000); t.ok("the chat beside loads it and shows it", (await seen("splitLog")) === "the first", await seen("splitLog"));
    t.ok("the main chat stays where it was", (await run(t, "alice", `return s.channels.get(s.current).name`)) === "design");
    await run(t, "alice", `document.querySelector("#splitX").click(); ${again} await openChannel(s, window.__c); return 0`); await quote("log").waitFor(); await quote("log").click(); await t.until("alice", `return !!document.querySelector("#log .msg.flash")`, 8000); await t.wait(200);
    t.ok("in the main chat as well", (await seen("log")) === "the first", await seen("log"));
  },
  "the same keys in a thread, in the chat beside and in my notes": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice");
    await p.setViewportSize({ width: 1500, height: 800 });
    const ref = await says(t, "alice", "about the trip"); await run(t, "alice", `await sendEvent(s, s.current, { k: "thread", id: "thr111111111", ref: ${JSON.stringify(ref)}, name: "The trip" }); return 0`); await t.until("alice", `return !!(s.thr && s.thr.byId.get("thr111111111"))`);
    await run(t, "alice", `await openThread(s, "thr111111111"); for (const x of ["in here", "and here"]) await sendWords(BOX.thread.d, x); return 0`); await t.until("alice", `return document.querySelectorAll("#threadLog > .msg").length === 2`);
    await t.click("alice", "#tText"); let h = await press(t, "alice", "Shift+F6"); t.ok("a thread: Shift+F6 from its box", h.log === "threadLog" && h.row === "and here", h);
    h = await press(t, "alice", "ArrowUp", "ArrowUp"); t.ok("↑ up to what it is about", h.log === "threadLog" && /The trip/.test(h.row), h);
    h = await press(t, "alice", "Tab"); t.ok("Tab: the message it started from", /about the trip/.test(h.in), h);
    await press(t, "alice", "Enter"); await t.wait(700); h = await here(t); t.ok("Enter: on that one, in the channel", h.log === "log" && h.id === ref, h);
    await t.click("alice", "#tText"); h = await press(t, "alice", "Shift+F6", "Escape"); t.ok("Esc in a thread: its own box", h.at === "tText", h);
    await run(t, "alice", `closeThread(); await sendEvent(s, chan("design").id, { k: "msg", t: "drawn" }); openSplit(s, chan("design").id); return 0`); await t.until("alice", `return document.querySelectorAll("#splitLog > .msg").length === 1`);
    await t.click("alice", "#splitText"); h = await press(t, "alice", "Shift+F6"); t.ok("the chat beside", h.log === "splitLog" && h.row === "drawn", h);
    await run(t, "bob", `const d = chan("design").id; await openChannel(s, d); await react(s, boxFor(s, d).rows.at(-1), "👍"); return 0`); await t.until("alice", `return !!document.querySelector("#splitLog .react")`); h = await here(t); t.ok("drawn again: still on it", h.log === "splitLog" && h.row === "drawn", h);
    h = await press(t, "alice", "ArrowDown"); t.ok("↓: its own box", h.at === "splitText", h);
  },
  "typed with nothing selected": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize({ width: 1500, height: 800 });
    await says(t, "alice", "one"); await says(t, "bob", "two https://example.com");
    await clear(t, "alice"); await p.keyboard.type("hey you"); t.ok("into the message box, from the first letter on", (await boxOf(t, "alice")) === "hey you", await boxOf(t, "alice"));
    await clear(t, "alice"); await press(t, "alice", "Space", "Enter", "Tab"); t.ok("Space, Enter and Tab aren't typing", (await boxOf(t, "alice")) === "", await boxOf(t, "alice"));
    await clear(t, "alice"); await t.click("alice", "#text"); await press(t, "alice", "Shift+F6"); await p.keyboard.type("ok"); t.ok("on a message too", (await boxOf(t, "alice")) === "ok", await boxOf(t, "alice"));
    await clear(t, "alice"); await t.click("alice", "#channelList li:has-text('design')"); await t.wait(200); await p.keyboard.type("hi design"); t.ok("a channel was clicked, then typed: into its box", (await boxOf(t, "alice")) === "hi design" && (await run(t, "alice", `return s.channels.get(s.current).name`)) === "design", await boxOf(t, "alice"));
    await clear(t, "alice"); await run(t, "alice", `window.__w = dialogBox({ title: "Look", body: [mkEl("p", { text: "Nothing to write here" })] }); return 0`); await t.wait(150); await p.keyboard.type("abc"); t.ok("not behind a window", (await boxOf(t, "alice")) === "", await boxOf(t, "alice"));
    await p.keyboard.press("Escape"); await t.wait(200); await clear(t, "alice"); await run(t, "alice", `openMenu(document.querySelector("#topBtns button"), [{ label: "Apple", run() {} }, { label: "Banana", run() {} }]); return 0`); await t.wait(150); await p.keyboard.type("b"); t.ok("not while a menu is open", (await boxOf(t, "alice")) === "");
    await p.keyboard.press("Escape"); await t.wait(200); await clear(t, "alice"); await p.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Dead", code: "Quote", bubbles: true }))); t.ok("a key that waits for the letter it goes on (´ and then e)", (await here(t)).at === "text", await here(t));
    await clear(t, "alice"); await p.evaluate(() => { const e = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }); document.dispatchEvent(e); }); t.ok("Ctrl and a letter is no letter", (await here(t)).at === "nothing", await here(t));
    await p.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true }))); t.ok("but Ctrl+V is", (await here(t)).at === "text", await here(t));
    // the chat that was used last
    await run(t, "alice", `await openChannel(s, chan("general").id); openSplit(s, chan("design").id); return 0`); await t.wait(400); await clear(t, "alice"); await clear(t, "alice", "splitText");
    await p.locator("#splitLog").click({ position: { x: 20, y: 60 } }); await run(t, "alice", `document.activeElement.blur(); return 0`); await p.keyboard.type("beside"); t.ok("the chat beside was clicked: its box", (await boxOf(t, "alice", "splitText")) === "beside" && (await boxOf(t, "alice")) === "", [await boxOf(t, "alice", "splitText"), await boxOf(t, "alice")]);
    await clear(t, "alice", "splitText"); await p.locator("#splitX").click(); await t.wait(150); await run(t, "alice", `document.activeElement.blur(); return 0`); await p.keyboard.type("main"); t.ok("that one is closed: the main box", (await boxOf(t, "alice")) === "main", await boxOf(t, "alice"));
  },
  "nothing is typed into a chat that was not meant": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"); await p.setViewportSize({ width: 1500, height: 800 });
    await run(t, "alice", `await sendGov(s, { k: "channel-perms", id: chan("general").id, t: "r", tid: "everyone", a: 0, d: P.SEND }); return 0`);
    await t.until("bob", `return !!composerBlock(s, chan("general").id)`);
    await run(t, "bob", `openSplit(s, chan("design").id); return 0`); await t.wait(400); await run(t, "bob", `$("splitText").value = ""; return 0`);
    await p.locator("#log").click({ position: { x: 200, y: 40 } }); await run(t, "bob", `document.activeElement.blur(); return 0`); await p.keyboard.type("secret");
    t.ok("the main chat can't be written in: not into the one beside it", (await boxOf(t, "bob", "splitText")) === "" && (await boxOf(t, "bob")) === "", [await boxOf(t, "bob"), await boxOf(t, "bob", "splitText")]);
  },
  "what one writes in goes away: the rest isn't typed into another chat": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"), type = (x) => p.keyboard.type(x); await p.setViewportSize({ width: 1500, height: 800 });
    const boxes = async () => (await p.evaluate(() => ["text", "splitText", "tText"].map((id) => document.getElementById(id).value))).join("|"), name = () => run(t, "bob", `return s.channels.get(s.current).name`);
    const hide = (ch, off = true) => run(t, "alice", `await sendGov(s, { k: "channel-perms", id: chan("${ch}").id, t: "r", tid: "everyone", a: 0, d: ${off ? "P.VIEW_CHANNEL" : 0} }); return 0`), toast = () => t.text("bob", "#toast.show"), empty = () => p.evaluate(async () => { for (const id of ["text", "splitText", "tText"]) { const x = document.getElementById(id); x.value = ""; x.dispatchEvent(new Event("input")); } await new Promise((r) => setTimeout(r, 400)); for (const k of Object.keys(localStorage)) if (k.includes("hive-draft-")) localStorage.removeItem(k); });
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "plans" }); return 0`); await t.until("bob", `return !!chan("plans")`);
    // the chat beside, closed by a role (on a busy computer: what is due right after the click comes a second later)
    await run(t, "bob", `openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.evaluate(() => { window.__late = window.setTimeout; window.setTimeout = (f, ms, ...a) => window.__late(f, ms || 1000, ...a); }); await p.locator("#splitText").click(); await p.evaluate(() => { window.setTimeout = window.__late; }); await type("for design"); await hide("design"); await t.until("bob", `return $("splitPane").hidden`);
    await type(" only"); await p.keyboard.press("Enter"); await t.wait(1000); await type("and this"); t.ok("the chat beside is closed by a role that changed: nothing in the main chat", (await boxes()).startsWith("|"), await boxes());
    await p.locator("#log").click({ position: { x: 200, y: 60 } }); await type("now here"); t.ok("a click on the main chat: there again", (await boxes()).startsWith("now here|"), await boxes()); await empty(); await hide("design", false); await t.until("bob", `return canSee(s, chan("design").id)`);
    // its ✕: closed by hand
    await run(t, "bob", `openSplit(s, chan("design").id); return 0`); await t.wait(300); await p.locator("#splitText").click(); await type("x"); await p.locator("#splitX").click(); await t.wait(100); await type("main"); t.ok("closed with its ✕: the main chat", (await boxes()).startsWith("main|"), await boxes()); await empty();
    // a thread, and the channel it is in
    const ref = await says(t, "alice", "about the trip"); await run(t, "alice", `await sendEvent(s, s.current, { k: "thread", id: "thr111111111", ref: ${JSON.stringify(ref)}, name: "The trip" }); return 0`); await t.until("bob", `return !!(s.thr && s.thr.byId.get("thr111111111"))`);
    await run(t, "bob", `await openThread(s, "thr111111111"); return 0`); await p.locator("#tText").click(); await type("a secret"); await hide("general"); await t.until("bob", `return $("threadPane").hidden && s.current !== chan("general").id`);
    await type(" for you"); await p.keyboard.press("Enter"); t.ok("a thread and its channel are hidden: nothing in the channel that opens instead", (await boxes()).startsWith("|") && (await name()) !== "general", [await boxes(), await name()]);
    t.ok("it says so", (await toast()).join().startsWith("You can't see #general any more"), await toast()); await hide("general", false); await t.until("bob", `return canSee(s, chan("general").id)`);
    // the channel itself
    await t.click("bob", "#channelList li:has-text('plans')"); await t.wait(200); await type("half a sen"); await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: chan("plans").id }); return 0`); await t.until("bob", `return !chan("plans")`); await t.wait(150);
    await type("tence"); await p.keyboard.press("Enter"); await type("more"); t.ok("the channel is deleted: nothing in the one that opens instead", (await boxes()).startsWith("|") && (await here(t, "bob")).at === "nothing", [await boxes(), await here(t, "bob")]);
    t.ok("it says so, and keeps what was written", (await toast()).join().replace(/\s+/g, " ") === "#plans was deleted Copy what you wrote", await toast()); await p.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => 0);
    await t.click("bob", "#toast button"); await t.wait(150); const kept = await p.evaluate(() => navigator.clipboard.readText().catch((e) => String(e))); t.ok("one click copies it (and what was lost right before it)", /^(a secret\n\n)?half a sen$/.test(kept), kept);
    await t.click("bob", "#channelList li:has-text('design')"); await type("hi"); t.ok("a click on a channel: its box", (await boxes()).startsWith("hi|") && (await name()) === "design", [await boxes(), await name()]); await empty();
    // a channel I delete myself
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "old" }); await openChannel(s, chan("old").id); return 0`); const a = await t.page("alice"); await run(t, "alice", `document.activeElement.blur(); await sendGov(s, { k: "delete-channel", id: chan("old").id }); return 0`); await t.wait(150);
    await a.keyboard.type("mine"); t.ok("one that I deleted: I know, so I go on in the next one", (await boxOf(t, "alice")) === "mine", await boxOf(t, "alice"));
  },
  "the server or a window goes away while one writes": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"), one = await run(t, "bob", `return s.id`); await run(t, "bob", `await createServer("Bob's own", false); await openServer(${JSON.stringify(one)}); return 0`);
    const kick = async () => { await run(t, "alice", `await sendGov(s, { k: "kick", uid: uid("Bob") }); return 0`); await t.until("bob", `return !S.servers.has(${JSON.stringify(one)}) && !!cur() && !!cur().current`); await t.wait(200); }, at = () => p.evaluate(() => document.activeElement.id || document.activeElement.tagName);
    await p.locator("#text").click(); await run(t, "bob", `openServerSettings(s, "general"); return 0`).catch(() => 0); await t.until("bob", `return !!document.querySelector("dialog[open]")`); const f = p.locator("dialog[open] input[type=search], dialog[open] input:not([type=checkbox])").first(); await f.click(); await p.keyboard.type("my new na");
    await kick(); t.ok("thrown out while a window of that server is written in: it is closed", !(await run(t, "bob", `return !!document.querySelector("dialog[open]")`)));
    await p.keyboard.type("me"); t.ok("the rest isn't in the chat behind it", (await boxOf(t, "bob")) === "" && (await at()) !== "text", [await boxOf(t, "bob"), await at()]);
    await p.locator("#text").click(); await p.keyboard.type("ok"); t.ok("a click: there it is", (await boxOf(t, "bob")) === "ok", await boxOf(t, "bob"));
  },
  "nothing is typed where one can't see it": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await says(t, "bob", "look"); await clear(t, "alice"); const box = () => boxOf(t, "alice"), type = async (x) => { await p.keyboard.type(x); const v = await box(); await clear(t, "alice"); return v; };
    await p.setViewportSize({ width: 620, height: 800 }); await t.wait(100); t.ok("(a narrow window: the message box)", (await type("a")) === "a");
    await p.locator("#openSide").click(); await t.wait(300); await p.evaluate(() => document.activeElement.blur()); t.ok("the list of channels lies over the chat: nowhere", (await type("a")) === ""); await p.locator("#scrim").click({ position: { x: 500, y: 400 } }); await t.wait(300); t.ok("closed again: the box", (await type("a")) === "a");
    await p.setViewportSize({ width: 1280, height: 800 }); await p.evaluate(() => { const ta = document.getElementById("text"), bar = document.createElement("div"); bar.className = "voice-rec"; bar.textContent = "Recording"; ta.closest(".input-box").classList.add("voice-on"); ta.closest(".input-box").append(bar); }); await t.wait(50);
    t.ok("a voice message is being recorded over it: nowhere", (await type("a")) === ""); await p.evaluate(() => { const b = document.querySelector(".voice-rec"); b.parentNode.classList.remove("voice-on"); b.remove(); }); t.ok("and after that: the box", (await type("a")) === "a");
  },
  "a chat takes the keys when it is opened, not later": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), at = () => p.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName); await p.setViewportSize({ width: 1500, height: 800 });
    await run(t, "alice", `for (const c of ["general", "design"]) for (let i = 0; i < 3; i++) await sendEvent(s, chan(c).id, { k: "msg", t: c + i }); openSplit(s, chan("general").id); return 0`); await t.wait(300); await p.locator("#splitLog").click({ position: { x: 60, y: 60 } });
    // loading takes a while
    const slow = (on) => run(t, "alice", on ? `s.msgs.delete(chan("design").id); window.__h = s.conn.history; s.conn.history = async (...a) => { await new Promise((r) => setTimeout(r, 900)); return window.__h.apply(s.conn, a); }; return 0` : `s.conn.history = window.__h; return 0`);
    await slow(true); await t.click("alice", "#channelList li:has-text('design')"); await p.keyboard.type("hey"); t.ok("what is typed while it loads is in its box, not in the chat that was used before", (await boxOf(t, "alice")) === "hey" && (await boxOf(t, "alice", "splitText")) === "", [await boxOf(t, "alice"), await boxOf(t, "alice", "splitText")]);
    await p.locator("#splitText").click(); await p.keyboard.type("bes"); await t.wait(1100); await p.keyboard.type("ide"); t.ok("gone on to another box meanwhile: the chat doesn't take the keys back when it has loaded", (await boxOf(t, "alice", "splitText")) === "beside", [await boxOf(t, "alice"), await boxOf(t, "alice", "splitText")]); await slow(false); await clear(t, "alice", "splitText"); await clear(t, "alice");
    await run(t, "alice", `await openChannel(s, chan("general").id); return 0`); await slow(true); await t.click("alice", "#channelList li:has-text('design')"); await p.locator("#log").click({ position: { x: 200, y: 60 } }); await t.wait(1100); t.ok("clicked in the chat while it loads: nothing takes that away again", (await at()) === "BODY", await at());
    await p.keyboard.type("hey"); t.ok("(and what is typed then goes into its box)", (await boxOf(t, "alice")) === "hey", await boxOf(t, "alice")); await slow(false); await clear(t, "alice");
    // an edit that takes a while
    await says(t, "alice", "first"); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await p.keyboard.type(" one"); await run(t, "alice", `window.__send = sendEvent; sendEvent = async (...a) => { await new Promise((r) => setTimeout(r, 700)); return window.__send(...a); }; return 0`);
    await p.keyboard.press("Enter"); await p.locator("#splitText").click(); await p.keyboard.type("one"); await t.wait(900); await p.keyboard.type(" two"); t.ok("an edit is saved a moment later: the keys stay where they went", (await boxOf(t, "alice", "splitText")) === "one two", [await boxOf(t, "alice"), await boxOf(t, "alice", "splitText")]);
    // saved while another channel is open by then: its unsent words stay
    await run(t, "alice", `sendEvent = window.__send; await openChannel(s, chan("general").id); $("text").value = "unsent"; $("text").dispatchEvent(new Event("input")); await openChannel(s, chan("design").id); closeThread(); return 0`); await t.wait(400); await p.locator("#text").click(); await p.keyboard.press("ArrowUp"); await p.keyboard.type("!"); await run(t, "alice", `sendEvent = async (...a) => { await new Promise((r) => setTimeout(r, 700)); return window.__send(...a); }; return 0`);
    await p.keyboard.press("Enter"); await run(t, "alice", `openChannel(s, chan("general").id); return 0`); await t.wait(1000); t.ok("an edit is saved when another channel is open: that one's unsent words stay", (await boxOf(t, "alice")) === "unsent", await boxOf(t, "alice")); await run(t, "alice", `sendEvent = window.__send; return 0`);
  },
  "a click in the chat, then the keys": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await run(t, "alice", `for (let i = 0; i < 40; i++) await sendEvent(s, s.current, { k: "msg", t: "line " + i }); return 0`); const id = await says(t, "bob", "he ||dies|| at the end"); await run(t, "bob", `await react(s, boxFor(s, s.current).rows.at(-1), "👍"); return 0`); await p.locator("#log .react").waitFor();
    const log = p.locator("#log"), top = () => log.evaluate((x) => Math.round(x.scrollTop)), end = () => log.evaluate((x) => { x.scrollTop = x.scrollHeight; }), spoiler = p.locator("#log .spoiler"), moved = async (key) => { await end(); await t.wait(60); const was = await top(); await p.keyboard.press(key); await t.wait(250); return (await top()) - was; };
    await spoiler.click(); t.ok("a spoiler is clicked: open", await spoiler.evaluate((x) => x.matches(".shown"))); t.ok("↑ scrolls the messages, as before", (await moved("ArrowUp")) < 0, await here(t));
    t.ok("Shift+Space scrolls them too, and the spoiler stays open", (await moved("Shift+Space")) < 0 && await spoiler.evaluate((x) => x.matches(".shown"))); await log.evaluate((x) => { x.scrollTop -= 300; }); const was = await top(); await p.keyboard.press("Space"); await t.wait(250); t.ok("Space the other way", (await top()) > was && await spoiler.evaluate((x) => x.matches(".shown")), [was, await top()]);
    await end(); await spoiler.click(); await p.keyboard.type("ok"); t.ok("a letter goes into the message box", (await boxOf(t, "alice")) === "ok", await boxOf(t, "alice")); await clear(t, "alice");
    await p.locator("#log .react").click(); await t.wait(200); t.ok("a reaction is clicked: ↑ scrolls", (await moved("ArrowUp")) < 0, await here(t)); await end(); await p.locator("#log .react").click(); await t.wait(200); await p.keyboard.type("yes"); t.ok("and a letter goes into the box", (await boxOf(t, "alice")) === "yes", await boxOf(t, "alice")); await clear(t, "alice");
    // with the keys it is the other way round
    await t.click("alice", "#text"); await press(t, "alice", "Shift+F6", "Tab"); let h = await here(t); t.ok("Tab to the spoiler", h.id === id && /Spoiler|dies/.test(h.in), h); h = await press(t, "alice", "ArrowUp"); t.ok("↑ goes to the message before it", h.row === "line 39" && !h.in, h);
    // a menu opened with the mouse and closed with Esc
    await p.locator(`#log .msg[data-id="${id}"] .text`).click({ button: "right" }); await t.wait(150); await p.keyboard.press("Escape"); await t.wait(250); await p.keyboard.type("so"); t.ok("a menu opened with the mouse, closed with Esc, then typed: into the box", (await boxOf(t, "alice")) === "so", [await boxOf(t, "alice"), await here(t)]);
  },
  "its buttons don't lie on the words": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); const id = await says(t, "bob", "words"); await p.mouse.move(5, 5); await t.click("alice", "#text"); await p.mouse.move(5, 5);
    const seen = () => p.evaluate((x) => { const a = document.querySelector(`#log .msg[data-id="${x}"] .actions`), c = getComputedStyle(a); return a.getClientRects().length > 0 && c.opacity === "1"; }, id);
    await press(t, "alice", "Shift+F6"); t.ok("on the message: not there", !(await seen())); await press(t, "alice", "Tab"); t.ok("on one of them: there", await seen(), await here(t)); await press(t, "alice", "Shift+Tab"); t.ok("back on the message: gone", !(await seen()));
    await p.locator(`#log .msg[data-id="${id}"] .text`).hover(); t.ok("the mouse on it: there, as ever", await seen());
  },
  "↓ into the empty box and ↑ again, Esc with a panel open, wide code": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); const mine = await says(t, "alice", "mine"), last = await says(t, "bob", "```\n" + "a very long line of code ".repeat(20) + "\n```");
    await t.click("alice", "#text"); let h = await press(t, "alice", "Shift+F6", "ArrowDown"); t.ok("↓ on the newest: the box", h.at === "text", h); h = await press(t, "alice", "ArrowUp"); t.ok("↑ right after it: the message again, nothing is edited", h.id === last && !(await run(t, "alice", `return !!BOX.main.d.edit`)), h);
    await press(t, "alice", "ArrowDown"); await p.keyboard.type("a"); await p.keyboard.press("Backspace"); await p.keyboard.press("ArrowUp"); t.ok("something typed in between: ↑ edits my last message, as ever", (await run(t, "alice", `return BOX.main.d.edit && BOX.main.d.edit.id`)) === mine, await here(t)); await p.keyboard.press("Escape");
    h = await press(t, "alice", "Shift+F6", "Tab", "Tab"); t.ok("code that is wider than the message is a stop, after its Copy button", h.id === last && h.in === "Code", h); const at = () => p.evaluate(() => document.querySelector("#log .codeblock pre").scrollLeft); await press(t, "alice", "ArrowRight", "ArrowRight"); await t.wait(200); t.ok("→ moves it", (await at()) > 0, await at());
    await run(t, "alice", `openSearchPanel(""); return 0`); await p.locator("#mfPanel").waitFor(); await run(t, "alice", `$("log")._keys.go($("log")._keys.rows().at(-1)); return 0`); h = await press(t, "alice", "Escape"); await t.wait(250); h = await here(t);
    t.ok("Esc with a side panel open closes that first", !(await run(t, "alice", `return !!$("mfPanel")`)) && h.id === last, h); h = await press(t, "alice", "Escape"); t.ok("Esc again: the message box", h.at === "text", h);
    await p.evaluate(() => document.activeElement.blur()); await p.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "в", code: "KeyV", ctrlKey: true, bubbles: true, cancelable: true }))); t.ok("Ctrl+V with Cyrillic letters on the keyboard is Ctrl+V too", (await here(t)).at === "text", await here(t));
  },
  "a jump with the keys into another channel": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await run(t, "alice", `for (let i = 0; i < 30; i++) await sendEvent(s, chan("design").id, { k: "msg", t: i === 4 ? "needle" : "hay " + i }); return 0`);
    const find = async () => { await run(t, "alice", `closePanel(); await openChannel(s, chan("general").id); openSearchPanel(""); return 0`); await p.locator("#mfPanel .ls-find input").fill("needle"); await t.until("alice", `return !!document.querySelector("#mfPanel .pn-go")`); }, name = () => run(t, "alice", `return s.channels.get(s.current).name`);
    await find(); await p.locator("#mfPanel .ls-find input").focus(); await press(t, "alice", "ArrowDown", "Enter"); await t.until("alice", `return !!document.querySelector("#log .msg.flash")`); await t.wait(150); const h = await here(t);
    t.ok("Enter on what was found: the keys are on that message", (await name()) === "design" && h.row === "needle" && !h.in, h);
    await find(); await p.locator("#mfPanel .pn-go").first().click(); await t.until("alice", `return !!document.querySelector("#log .msg.flash")`); await t.wait(150); await p.keyboard.type("hi"); t.ok("a click on it, then typed: into that channel's box", (await name()) === "design" && (await boxOf(t, "alice")) === "hi", [await name(), await boxOf(t, "alice")]);
  },
  "F6 goes round the window": async (t) => {
    await t.server({ people: ["bob"] }); await says(t, "bob", "hello"); await clear(t, "alice");
    const at = async () => run(t, "alice", `const a = document.activeElement; return ["rail", "side", "topBar", "log", "composer", "members"].find((id) => $(id).contains(a)) || a.id || a.tagName`), seen = [];
    for (let i = 0; i < 6; i++) { await press(t, "alice", "F6"); seen.push(await at()); }
    t.ok("message box, members, servers, channels, top, messages", seen.join() === "composer,members,rail,side,topBar,log", seen);
    const back = []; for (let i = 0; i < 6; i++) { await press(t, "alice", "Shift+F6"); back.push(await at()); }
    t.ok("and Shift+F6 the other way", back.join() === "topBar,side,rail,members,composer,log", back);
    await run(t, "alice", `openHome(); return 0`); await t.wait(300); const home = []; for (let i = 0; i < 4; i++) { await press(t, "alice", "F6"); home.push(await run(t, "alice", `const a = document.activeElement; return ["rail", "side", "topBar", "homePage", "members"].find((id) => $(id).contains(a)) || a.tagName`)); }
    t.ok("at Home too", home.includes("homePage") && home.includes("rail") && home.includes("side"), home);
  },
  "F6 at a narrow window, with rules, a menu, a picture": async (t) => {
    const { secret } = await t.server({ people: ["bob"] }), p = await t.page("alice"); await says(t, "bob", "hello"); await clear(t, "alice"); await p.setViewportSize({ width: 900, height: 700 }); await t.wait(400);
    const where = (who) => run(t, who, `const a = document.activeElement; return ["rail", "side", "topBar", "slowInfo", "log", "composer", "members"].find((id) => $(id) && $(id).contains(a)) || a.id || a.tagName`);
    const round = async (who, key, n) => { const out = []; for (let i = 0; i < n; i++) { await press(t, who, key); out.push(await where(who)); } return out; };
    let l = await round("alice", "F6", 5); t.ok("the closed list of members is passed over", l.join() === "composer,rail,side,topBar,log", l);
    l = await round("alice", "Shift+F6", 5); t.ok("the other way too", l.join() === "topBar,side,rail,composer,log", l);
    await p.locator("#text").focus(); l = await round("alice", "Tab", 8); t.ok("Tab doesn't go into it either", !l.includes("members"), l);
    await run(t, "alice", `$("toggleMembers").click(); return 0`).catch(() => {}); await t.wait(500);
    if (await run(t, "alice", `return $("members").getBoundingClientRect().left < innerWidth - 50`)) { await p.evaluate(() => document.activeElement.blur()); l = await round("alice", "F6", 5); t.ok("open: it has its turn", l.includes("members"), l); await p.keyboard.press("Escape"); await p.mouse.click(300, 300); await t.wait(400); }
    await p.setViewportSize({ width: 1280, height: 800 }); await t.wait(400);
    await p.locator("#log .msg .text").first().click({ button: "right" }); await t.wait(200); const was = await where("alice"); await press(t, "alice", "F6"); t.ok("a menu is open: nothing moves", (await where("alice")) === was && (await t.text("alice", ".mn")).length > 0, [was, await where("alice")]); await p.keyboard.press("Escape");
    await run(t, "alice", `await sendGov(s, { k: "welcome", on: true, rules: "Be kind", roles: [] }); return 0`); await t.page("carol"); await run(t, "carol", `await addServer(${JSON.stringify(secret)}); openServer(${JSON.stringify(t.srv)}); return 0`); await t.until("carol", `return !!document.querySelector("#slowInfo:not([hidden]) button")`, 15000); await t.wait(400);
    await run(t, "carol", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); document.activeElement.blur(); return 0`); await t.wait(100); l = await round("carol", "F6", 7); t.ok("a server's rules: their strip is a part of its own", l.includes("slowInfo"), l);
  },
  "a key I gave to something else is that": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"); await run(t, "alice", `prefs.keys = { ...prefs.keys, side: "F6" }; savePrefs(); return 0`); const open = () => run(t, "alice", `return $("side").getBoundingClientRect().width > 0 && getComputedStyle($("side")).display !== "none"`), was = await open();
    await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press("F6"); await t.wait(400); t.ok("F6 is what I chose it for, not the way round the window", (await open()) !== was, [was, await open(), await here(t)]);
  },
  "what a screen reader says of a poll, a checklist, a table": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice");
    await run(t, "bob", `const c = s.current; await sendEvent(s, c, { k: "msg", t: "Poll", poll: { q: "Tea or coffee?", a: ["tea", "coffee"], multi: false, end: null } }); await sendEvent(s, c, { k: "msg", t: "List", cl: { t: "Trip", i: ["tent", "stove"], open: true } });
      await sendEvent(s, c, { k: "msg", t: "| who | what |\\n|---|---|\\n| Bob | soup |" }); await sendEvent(s, c, { k: "msg", t: "so $a^2+b^2$ it is" }); await sendEvent(s, c, { k: "msg", t: "then ||he dies|| at the end" }); return 0`);
    await t.until("alice", `return document.querySelectorAll("#log .msg").length >= 5`); await run(t, "alice", `const m = boxFor(s, s.current).rows; await sendFor(s, m.at(-5), { k: "vote", ref: m.at(-5).id, o: [1] }).catch(() => {}); return 0`);
    await t.click("alice", "#text"); const words = async () => run(t, "alice", `const a = document.activeElement.closest(".msg"); return a && a.getAttribute("aria-label")`), all = []; await press(t, "alice", "Shift+F6"); all.unshift(await words()); for (let i = 0; i < 4; i++) { await press(t, "alice", "ArrowUp"); all.unshift(await words()); }
    t.ok("a poll: its question, the answers, their votes", /Tea or coffee\? .*tea, \d votes?.*coffee, \d votes?/.test(all[0]), all[0]); t.ok("a checklist: what is done", /Trip.*tent, not done.*stove, not done/.test(all[1]), all[1]);
    t.ok("a table: cell by cell", /Table: who, what\. Bob, soup/.test(all[2]), all[2]); t.ok("a formula: as it was written", /a\^2\+b\^2/.test(all[3]), all[3]); t.ok("a spoiler: that there is one, not what it says", /then \(spoiler\) at the end/.test(all[4]), all[4]);
    t.ok("no words of buttons", !/React|Reply|Copy|More/.test(all.join()), all);
  },
  "a screen reader says what comes in": async (t) => {
    await t.server({ people: ["bob", "carol"] }); await run(t, "alice", `document.hasFocus = () => true; return 0`);
    const said = () => t.p.alice.evaluate(() => [...document.querySelectorAll('.fm-heard[role="log"] p')].map((p) => p.textContent));
    const hears = async (x) => { for (let i = 0; i < 40 && !(await said()).includes(x); i++) await t.wait(50); return (await said()).includes(x); };
    await says(t, "bob", "hello there"); t.ok("a message in the open channel", (await hears("Bob: hello there")) && (await said()).length === 1, await said());
    await run(t, "alice", `await sendEvent(s, s.current, { k: "msg", t: "mine" }); return 0`); await t.wait(400); t.ok("not my own", !(await said()).join().includes("mine"), await said());
    await run(t, "bob", `await sendEvent(s, chan("design").id, { k: "msg", t: "elsewhere" }); return 0`); await t.wait(500); t.ok("nor one in another channel", !(await said()).join().includes("elsewhere"), await said());
    await block(t, "Carol"); await run(t, "carol", `await sendEvent(s, s.current, { k: "msg", t: "from carol" }); return 0`); await t.wait(500); t.ok("nor someone I blocked", !(await said()).join().includes("from carol"), await said());
    await says(t, "bob", "oops"); await hears("Bob: oops"); await run(t, "bob", `await sendFor(s, boxFor(s, s.current).rows.at(-1), { k: "del", ref: boxFor(s, s.current).rows.at(-1).id }); return 0`); await t.wait(500); t.ok("one that was deleted is gone from there too", !(await said()).join().includes("oops"), await said());
    await run(t, "alice", `openSplit(s, chan("design").id); return 0`); await t.wait(400); await run(t, "bob", `await sendEvent(s, chan("design").id, { k: "msg", t: "two chats" }); return 0`); t.ok("with two chats open: which one it is in", await hears("In design, Bob: two chats") || await hears("In #design, Bob: two chats"), await said());
    await run(t, "alice", `closeSplit(); await sendGov(s, { k: "channel-settings", id: chan("design").id, nsfw: true }); await openChannel(s, chan("design").id); return 0`); await t.wait(300); await run(t, "bob", `await sendEvent(s, chan("design").id, { k: "msg", t: "behind the warning" }); return 0`); await t.wait(600); t.ok("nor what the channel asks one's age for first", !(await said()).join().includes("behind") && !(await t.text("alice", "#log .msg")).length, await said());
  },
  "# in the message box: the channels": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice");
    await run(t, "alice", `await sendGov(s, { k: "category", id: "cattrips0001", name: "Trips" }); for (const [id, name, cat] of [["chplanning01", "trip-planning", "cattrips0001"], ["chobshta0001", "Общи приказки"], ["chsecret0001", "secret-plans"], ["chhundred001", "100-days"]]) await sendGov(s, { k: "channel", id, name, ...(cat ? { cat } : {}) });
      await sendGov(s, { k: "channel-perms", id: "chsecret0001", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }); await openChannel(s, chan("general").id); return 0`);
    await t.until("bob", `return !!chan("общи-приказки") && !canSee(s, "chsecret0001")`);
    const list = (who) => t.text(who, "#sg-main .sg-o .sg-n"), type = async (who, x) => { const q = (await t.page(who)).locator("#text"); await q.fill(""); await q.pressSequentially(x); await t.wait(80); };
    await type("alice", "see #"); t.ok("all of them, in the order of the list on the left", (await list("alice")).join() === "general,design,общи-приказки,secret-plans,100-days,trip-planning", await list("alice"));
    await type("bob", "see #"); t.ok("only those that he can see", !(await list("bob")).includes("secret-plans") && (await list("bob")).length === 5, await list("bob"));
    const side = async () => (await t.text("alice", "#sg-main .sg-o .sg-v")).map((x) => x.trim()).join();
    await type("alice", "see #pl"); t.ok("a word in the name, too", (await list("alice")).join() === "secret-plans,trip-planning", await list("alice"));
    t.ok("its category is beside it, and of one that not everyone here can open that it is private, with a lock", (await side()) === "Private,Trips" && await run(t, "alice", `return document.querySelectorAll("#sg-main .sg-v .ui-ico").length`) === 1, await side());
    await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter"); await p.keyboard.type("today"); t.ok("Enter takes it, and one goes on writing", (await boxOf(t, "alice")) === "see #trip-planning today", await boxOf(t, "alice"));
    await type("alice", "виж #об"); await p.keyboard.press("Tab"); t.ok("another alphabet, with Tab", (await boxOf(t, "alice")) === "виж #общи-приказки ", await boxOf(t, "alice"));
    for (const [x, why] of [["nr#", "in a word"], ["##", "two of them"], ["# ", "a heading"], ["#nothinglikeit", "no such channel"], ["https://a.example/#gen", "an address"]]) { await type("alice", x); t.ok("no list: " + why, !(await list("alice")).length, await list("alice")); }
    await type("alice", "we're #1"); t.ok("#1 lists what starts with it", (await list("alice")).join() === "100-days", await list("alice")); await p.keyboard.press("Enter"); await t.until("alice", `return boxFor(s, s.current).rows.at(-1)?.t === "we're #1"`);
    t.ok("but Enter sends it as it is", await run(t, "alice", `return boxFor(s, s.current).rows.at(-1).t`) === "we're #1" && (await boxOf(t, "alice")) === "", await boxOf(t, "alice"));
    await type("alice", "go to #general"); await p.keyboard.press("Enter"); await t.until("alice", `return boxFor(s, s.current).rows.at(-1)?.t === "go to #general"`); t.ok("a name that is there in full: Enter sends", (await run(t, "alice", `return boxFor(s, s.current).rows.at(-1).t`)) === "go to #general");
    await run(t, "alice", `await sendGov(s, { k: "channel-perms", id: chan("design").id, t: "m", tid: uid("Bob"), a: 0, d: P.VIEW_CHANNEL }); await openChannel(s, "chsecret0001"); return 0`); await type("alice", "see #");
    t.ok("in a channel whose readers can open all of them, none is marked", (await side()) === "Channels,Channels,Channels,Channels,Channels,Trips", await side());
    await run(t, "alice", `await sendGov(s, { k: "channel-perms", id: "chsecret0001", t: "m", tid: uid("Bob"), a: P.VIEW_CHANNEL, d: 0 }); return 0`); await type("alice", "see #");
    t.ok("Bob is let in here, and kept out of another one: that one is", (await side()) === "Channels,Private,Channels,Channels,Channels,Trips", await side()); await run(t, "alice", `await openChannel(s, chan("general").id); return 0`);
    await run(t, "alice", `setChat("mention", false); return 0`); await type("alice", "see #"); t.ok("switched off with the names after @", !(await list("alice")).length); await run(t, "alice", `setChat("mention", true); return 0`); await p.locator("#text").fill("");
  },
  "the lists in the message box: the next line stays, and code has none": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), q = p.locator("#text");
    await run(t, "alice", `await sendGov(s, { k: "emoji", id: rand(9), name: "gameon", img: { p: s.id + "/" + rand(12), iv: rand(12) } }); return 0`);
    // the text with the caret at |, and the last letter typed by hand
    const type = async (x) => { const at = x.indexOf("|"); await q.fill(x.slice(0, at - 1) + x.slice(at + 1)); await p.evaluate((i) => document.getElementById("text").setSelectionRange(i, i), at - 1); await p.keyboard.type(x[at - 1]); await t.wait(80); return t.ev("alice", `return document.querySelectorAll("#sg-main:not([hidden]) .sg-o").length`); };
    for (const [x, want] of [["go to #desi|\nsecond line", "go to #design \nsecond line"], ["ask @bo|\nsecond line", "ask @Bob \nsecond line"], ["great :gameo|\nsecond line", /^great <:gameon:[\w-]+> \nsecond line$/], ["/later 1|\nsecond line", /^\/later 1\S+ \nsecond line$/],
      ["go to #desi| today", "go to #design today"], ["ask @bo|  him", "ask @Bob  him"]]) {
      const n = await type(x); await p.keyboard.press("Tab"); const v = await boxOf(t, "alice");
      t.ok(`Tab after ${JSON.stringify(x)}`, n > 0 && (want.test ? want.test(v) : v === want), [n, v]);
    }
    for (const x of ["see `#des|", "`npm i` and `#des|", "```\n#des|", "```js\ncolor: #des|\n```", "see `x #des|` here", "```\nhi @bo|", "see `x @bo|`", "```\nhi :gameo|", "see `:gameo|", "see `x :gameo|`"]) t.ok("no list in " + JSON.stringify(x), (await type(x)) === 0, await boxOf(t, "alice"));
    for (const x of ["it`s in #des|", "`npm i` in #des|", "`npm i`\n#des|", "```\ncode\n``` #des|", "it`s @bo|", "it`s\nfor @bo|", "it`s :gameo|", "`a` :gameo|"]) t.ok("but one in " + JSON.stringify(x), (await type(x)) > 0, await boxOf(t, "alice"));
    await q.fill("");
  },
  "#channel in a message opens it": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "chobshta0001", name: "Общи приказки" }); await sendGov(s, { k: "channel", id: "chsecret0001", name: "secret" }); await sendGov(s, { k: "channel-perms", id: "chsecret0001", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }); await openChannel(s, chan("general").id); return 0`);
    await t.until("bob", `return !!chan("общи-приказки") && !canSee(s, "chsecret0001")`);
    await says(t, "alice", "see #design, #Общи-Приказки and #secret. Not #nope, a#design, `#design`, ||#design||, #design2 or https://x.example/#design");
    const links = (who) => t.text(who, "#log .msg .chan-link"); await t.until("bob", `return document.querySelectorAll("#log .chan-link").length`);
    t.ok("those that are there, as they were written", (await links("alice")).join() === "#design,#Общи-Приказки,#secret", await links("alice"));
    t.ok("a channel that Bob can't see stays a word for him", (await links("bob")).join() === "#design,#Общи-Приказки", await links("bob"));
    t.ok("the rest of the message is as it was", (await t.text("bob", "#log .msg .text"))[0].replace(/\s+/g, " ").startsWith("see #design, #Общи-Приказки and #secret. Not #nope, a#design, #design, #design, #design2 or https://x.example/#design"), await t.text("bob", "#log .msg .text"));
    await t.p.bob.locator("#log .chan-link").first().click({ button: "right" }); await t.wait(150); t.ok("a right-click: that channel's menu", /design/.test((await t.text("bob", ".mn")).join()), (await t.text("bob", ".mn")).join().slice(0, 80)); await t.p.bob.keyboard.press("Escape"); await t.wait(200);
    await t.click("bob", "#log .chan-link", "#Общи"); await t.until("bob", `return s.current === "chobshta0001"`); t.ok("a click opens it", await run(t, "bob", `return s.current`) === "chobshta0001");
    await t.click("alice", "#text"); await press(t, "alice", "Shift+F6"); const h = await press(t, "alice", "Tab"); t.ok("Tab in the message: the link", h.in === "#design", h);
    await press(t, "alice", "Enter"); await t.until("alice", `return s.channels.get(s.current).name === "design"`); t.ok("Enter opens it, and the message box is ready", (await here(t)).at === "text" && await run(t, "alice", `return s.channels.get(s.current).name`) === "design", await here(t));
    await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: "chobshta0001" }); await openChannel(s, chan("general").id); return 0`); await t.wait(200);
    t.ok("a channel that was deleted is a word again", (await links("alice")).join() === "#design,#secret", await links("alice"));
    await run(t, "alice", `const c = s.current, e = { t: "Game night", at: Date.now() + 9e6, w: "#design", d: "Bring #secret things" }; await sendEvent(s, c, { k: "msg", t: "Poll", poll: { q: "Is #design ok?", a: ["#design", "No"], multi: false, end: null } });
      await sendEvent(s, c, { k: "msg", t: "List", cl: { t: "For #design", i: ["Look at #design", "Pack"], open: true } }); await sendEvent(s, c, { k: "msg", t: "Game night", evt: e, poll: evtPoll(e) }); return 0`);
    await t.until("alice", `return document.querySelector("#log .evt .chan-link")`); const inCards = await t.ev("alice", `return [".poll-q", ".poll-opt", ".cl-title", ".cl-item", ".evt-line", ".evt-desc"].map((x) => document.querySelectorAll("#log " + x + " .chan-link").length).join()`);
    t.ok("in a poll's question, a checklist and an event as well, not on a button", inCards === "1,0,1,1,1,1", inCards);
    await run(t, "alice", `$("text").value = "**see** #design"; if (!mdPreview.on) togglePreview(); updatePreview("main"); return 0`); t.ok("the preview under the box shows it the same way", (await t.text("alice", ".md-preview .chan-link, #mdPreview .chan-link, .composer .chan-link")).length > 0 || await run(t, "alice", `return !!document.querySelector(".md-preview-label")?.parentElement.querySelector(".chan-link")`));
  },
  "#name when two channels have it: the older one": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), made = await run(t, "alice", `return chan("design").id`);
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "chdesign0002", name: "design" }); await sendGov(s, { k: "channel", id: "chdesign0003", name: "design" }); await sendGov(s, { k: "order", ids: ["chdesign0002", "chdesign0003", ...s.created] });
      await sendGov(s, { k: "channel-perms", id: "chdesign0002", t: "r", tid: "everyone", a: 0, d: P.VIEW_CHANNEL }); await openChannel(s, chan("general").id); return 0`);
    await t.until("bob", `return s.chOrder[0] === "chdesign0002" && !canSee(s, "chdesign0002")`); await says(t, "alice", "see #design");
    const leads = (who, id) => t.until(who, `const all = document.querySelectorAll("#log .chan-link"); return all.length && all[all.length - 1].dataset.channel === ${JSON.stringify(id)}`, 2500);
    t.ok("one made later and dragged to the top doesn't take the name over", (await leads("alice", made)) === true && (await leads("bob", made)) === true);
    const q = p.locator("#text"); await q.pressSequentially("see #des"); await t.wait(80); const rows = await t.text("alice", "#sg-main .sg-o .sg-n"); t.ok("the list has it once", rows.join() === "design", rows);
    await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); await t.until("alice", `return document.querySelectorAll("#log .chan-link").length === 2`); await p.locator("#log .chan-link").last().click();
    await t.until("alice", `return s.channels.get(s.current).name === "design"`); t.ok("and what was picked is what opens", (await run(t, "alice", `return s.current`)) === made); await run(t, "alice", `await openChannel(s, chan("general").id); return 0`);
    await p.reload(); await t.until("alice", `return !!(s && s.g && s.current)`, 15000); t.ok("after a reload as well", (await leads("alice", made)) === true);
    const names = (id, name) => run(t, "alice", `await sendGov(s, { k: "rename-channel", id: ${JSON.stringify(id)}, name: ${JSON.stringify(name)} }); return 0`);
    await names(made, "drawings"); t.ok("the older one gets another name: the next one, of those that one can see", (await leads("alice", "chdesign0002")) === true && (await leads("bob", "chdesign0003")) === true);
    await names(made, "design"); t.ok("it has its name back: the older one again", (await leads("alice", made)) === true && (await leads("bob", made)) === true);
    await run(t, "alice", `await sendGov(s, { k: "delete-channel", id: ${JSON.stringify(made)} }); return 0`); t.ok("it is deleted: the next one", (await leads("alice", "chdesign0002")) === true && (await leads("bob", "chdesign0003")) === true);
  },
  "#channel in a forwarded message, and in the words of a link": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), here = await run(t, "alice", `return s.id`);
    const away = await run(t, "alice", `await createServer("Away", false); const v = [...S.servers.values()].pop(); for (const name of ["design", "outpost", "lobby"]) await sendGov(v, { k: "channel", id: rand(12), name }); await openServer(${JSON.stringify(here)}); return v.id`);
    const forward = async (to) => { await run(t, "alice", `const b = cur(); forwardFlow(b, boxFor(b, b.current).rows.at(-1)); return 0`); await t.wait(500); /* (a click right on the last one's place isn't meant for the window that just came up) */ await t.click("alice", "#dlgForward .ls-o", to); await p.keyboard.press("Control+Enter"); await t.until("alice", `return !document.querySelector("#dlgForward")`); };
    const open = async (id, name) => { await run(t, "alice", `const v = S.servers.get(${JSON.stringify(id)}); if (cur() !== v) await openServer(v.id); await openChannel(v, [...v.channels.values()].find((c) => c.name === ${JSON.stringify(name)}).id); return 0`); await t.until("alice", `const m = boxFor(cur(), cur().current).rows.at(-1); return !!m && !!m.fw && !!document.querySelector('#log .msg[data-id="' + m.id + '"] .fwd-text')`); return (await t.text("alice", "#log .fwd-text .chan-link")).length; };
    await says(t, "alice", "see #design"); await forward("design"); t.ok("forwarded in this server: a link", (await open(here, "design")) === 1);
    await run(t, "alice", `await openChannel(s, chan("general").id); return 0`); await forward("outpost"); t.ok("in another server, which has a channel of that name too: a word", (await open(away, "outpost")) === 0, await t.text("alice", "#log .fwd-text"));
    await forward("lobby"); t.ok("and from there to the next channel of that server: still a word", (await open(away, "lobby")) === 0 && await run(t, "alice", `return !!boxFor(cur(), cur().current).rows.at(-1).fw.cid`));
    await run(t, "alice", `await openServer(${JSON.stringify(here)}, chan("general").id); return 0`); const words = async (x) => { await says(t, "alice", x); return (await t.text("alice", "#log .msg .text")).at(-1); };
    t.ok("a link whose words are a channel's name has its address beside it", (await words("[#design](https://evil.example/)")) === "#design (evil.example)" && (await words("[📢\u3164＃design](https://evil.example/)")).endsWith("design (evil.example)"), await t.text("alice", "#log .msg .text"));
    t.ok("nor with a person's", (await words("[@Alice](https://evil.example/)")) === "@Alice (evil.example)", await t.text("alice", "#log .msg .text"));
    const as = await t.ev("alice", `return ["♯design", "see #design", "ask @Alice", "🧵 plans", "Bob › general › message", "PR #68", "the docs"].map((l) => { const el = document.createElement("div"); fillText(el, "[" + l + "](https://evil.example/)"); return el.textContent.slice(l.length); })`);
    t.ok("nor with a sign that only looks like the #, further into it, or like the chip of a thread or a message; other words stay as they are", as.join() === " (evil.example), (evil.example), (evil.example), (evil.example), (evil.example),,", as);
    // which labels get the address beside them, and which don't
    const named = async (list) => (await t.ev("alice", `return ${JSON.stringify(list)}.map(([l, u]) => { const el = document.createElement("div"); fillText(el, "[" + l + "](" + (u || "https://evil.example/x") + ")"); return [l, !!el.querySelector(".masked-host")]; })`));
    const like = await named([["#1-plans"], ["see #1-plans"], ["\u2D4Cdesign"], ["\u4E95design"], ["\u266Edesign"], ["\uFE5Fdesign"], ["#\uFE0F\u20E3design"], ["\u00AA#design"], ["(#design)"], ["design > message"], ["design \u276F message"], ["ask \uFE6BAlice"], ["\u202Engised#"], ["\u2066the docs\u2069"], ["#design on evil.com"], ["medium.com/@anna and paypal.com", "https://medium.com/@anna"]]);
    t.ok("every way to look like a channel, a person or a message, and words that are turned around", like.every((x) => x[1]), like.filter((x) => !x[1]));
    const own = await named([["medium.com/@anna", "https://medium.com/@anna"], ["https://www.youtube.com/@someone", "https://www.youtube.com/@someone"], ["example.com/#about", "https://example.com/#about"], ["Install @types/node", "https://www.npmjs.com/package/@types/node"], ["the C# guide"], ["C\u266F minor"], ["Settings \u203A Privacy"], ["read more \u203A"], ["We are #1"], ["issue #12: login"], ["mail me @ work"], ["send us a message"], ["\u4E95\u4E0A\u3055\u3093"]]);
    t.ok("an address that says itself where it goes, a package, C#, a path of a menu: left alone", own.every((x) => !x[1]), own.filter((x) => x[1]));
    t.ok("other words don't", (await words("[the new design](https://good.example/) [PR #12](https://good.example/)")) === "the new design PR #12", await t.text("alice", "#log .msg .text"));
  },
  "a name with nothing in it isn't #channel": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "chchannel001", name: "channel" }); for (let i = 0; i < 60; i++) await sendEvent(s, "chchannel001", { k: "msg", t: "keep " + i }); await openChannel(s, chan("general").id); return 0`, 30000);
    await says(t, "alice", "one #\u3164 two"); t.ok("# and a letter that can't be seen: no link", !(await t.text("alice", "#log .chan-link")).length, await run(t, "alice", `return document.querySelectorAll("#log .chan-link").length`));
    await run(t, "alice", `openSearchPanel(""); return 0`); const q = p.locator("#mfPanel .ls-find input"), found = async (x) => { await q.fill(x); await t.wait(400); return (await t.text("alice", "#mfPanel .pn-say")).join(); };
    for (const x of ["in:🎉 two", "in:# two", "in: two", 'in:"" two']) t.ok(`search ${x}: in every channel`, (await found(x)) === "1 result", await found(x));
    t.ok("in:#general still means that one", (await found("in:#general two")) === "1 result" && (await found("in:#design two")) === "", [await found("in:#general two"), await found("in:#design two")]);
    t.ok('and "in:" the word', (await found('"in:"')) === "", await found('"in:"'));
    await run(t, "alice", `closePanel(); await openChannel(s, "chchannel001"); clearChannelFlow(s, "chchannel001").catch(console.error); return 0`); await t.until("alice", `return !!document.querySelector("dialog[open] input")`);
    await p.locator("dialog[open] input").fill("!!!"); await p.keyboard.press("Enter"); await t.wait(500); t.ok("signs aren't the name that clears #channel", (await run(t, "alice", `return boxFor(s, "chchannel001").rows.length`)) === 60 && /type channel/i.test((await t.text("alice", "dialog[open]")).join()), await t.text("alice", "dialog[open]"));
    await p.locator("dialog[open] input").fill("#Channel"); await p.keyboard.press("Enter"); await t.until("alice", `return !document.querySelector("dialog[open]")`); t.ok("its name does", (await run(t, "alice", `return boxFor(s, "chchannel001").rows.length`)) === 0);
  },
  "a chat without messages, posts, an age gate": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    const tab = async (n) => { const out = []; for (let i = 0; i < n; i++) { const h = await press(t, "alice", "Tab"); out.push(h.at || h.row.slice(0, 20) + "|" + h.in); } return out; };
    const stop = () => p.evaluate(() => [...document.querySelectorAll("#log ~ .log-stop, #main .log-stop")].map((x) => x.tabIndex).join());
    t.ok("empty: Tab doesn't stop there", /^-1/.test(await stop()), await stop());
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "ideas", type: "forum" }); return 0`); await t.until("alice", `return !!chan("ideas")`);
    await run(t, "alice", `await openChannel(s, chan("ideas").id); return 0`); await t.wait(300);
    t.ok("posts: Tab finds what is there by itself", /^-1/.test(await stop()) && await run(t, "alice", `return !!document.querySelector("#log .post-intro button, #log button")`), await stop());
    await run(t, "alice", `document.querySelector("#log button").focus(); return 0`); const l = await tab(3); t.ok("and goes on from one to the next", new Set(l).size === 3, l);
  },
};

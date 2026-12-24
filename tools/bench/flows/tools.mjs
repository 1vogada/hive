// what people open from the message box and from a message: forwarding, saving, reminders, events, polls, checklists,
// scheduled messages, the panels beside the chat

// in every case: what is in a channel (by its name), without what is still being sent; a new channel; a message posted
const IN = `const got = (n) => boxFor(s, chan(n).id).rows.filter((m) => !m.local && !m.deleted).map((m) => m.t);`;
const channels = (t, ...names) => t.ev("alice", `for (const n of ${JSON.stringify(names)}) await sendGov(s, { k: "channel", id: rand(12), name: n })`);
const post = async (t, who, text, extra = "") => { await t.ev(who, `sendOptimistic(s, { chId: s.current }, { k: "msg", t: ${JSON.stringify(text)}${extra} })`); return t.until(who, `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };
// a picture, made there and sent; once: as view once
const photo = async (t, who, once) => {
  await t.ev(who, `const c = Object.assign(document.createElement("canvas"), { width: 300, height: 200 }); c.getContext("2d").fillRect(0, 0, 300, 200); await addFiles([new File([await new Promise((r) => c.toBlob(r))], "holiday.png", { type: "image/png" })], $("text"))`);
  if (once) await t.click(who, "#tray .vof-tog");
  await t.click(who, "#composer .send");
};

export const cases = {
  "forwarding to three places while one of them is deleted": async (t) => {
    await t.server({ people: [] });
    await channels(t, "one", "two", "three"); await post(t, "alice", "take this along");
    await t.ev("alice", `forwardFlow(s, boxFor(s, s.current).rows.at(-1))`);
    for (const n of ["one", "two", "three"]) await t.click("alice", "#dlgForward .ls-o", n);
    await t.ev("alice", `await sendGov(s, { k: "delete-channel", id: chan("one").id })`);
    await t.click("alice", "#dlgForwardOk");
    await t.until("alice", `return document.querySelector("#dlgForward .dlg-say:not([hidden])")`, 2000);
    const got = await t.ev("alice", `${IN} return ["two", "three"].map(got)`), say = await t.text("alice", "#dlgForward .dlg-say");
    t.ok("the other two have it", got.every((l) => l.join() === "take this along"), got);
    t.ok("the window says which one didn't get it, and why", /#one\b.*gone/.test(say[0] || ""), say);
    t.ok("nothing in it stays locked", await t.ev("alice", `return !document.querySelector("#dlgForward [inert]")`));
  },
  "forwarding where a channel's id has a | in it": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "channel", id: "a|b|c", name: "pipe" }); return 0`); await post(t, "alice", "take this along"); await t.ev("alice", `forwardFlow(s, boxFor(s, s.current).rows.at(-1)); return 0`);
    await t.click("alice", "#dlgForward .ls-o", "pipe"); await t.click("alice", "#dlgForwardOk"); await t.until("alice", `return !document.querySelector("#dlgForward")`);
    const got = await t.ev("alice", `${IN} return got("pipe")`); t.ok("the window opens, and that channel gets it", got.join() === "take this along", got);
  },
  "a message is deleted while its Forward window is open": async (t) => {
    await t.server({ people: ["bob"] });
    const id = await post(t, "alice", "not for everyone");
    await t.until("bob", `return boxFor(s, s.current).byId.has("${id}")`);
    await t.ev("bob", `forwardFlow(s, boxFor(s, s.current).byId.get("${id}"))`);
    await t.click("bob", "#dlgForward .ls-o", "design");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "del", ref: "${id}" })`);
    await t.until("bob", `return boxFor(s, s.current).byId.get("${id}").deleted`);
    await t.click("bob", "#dlgForwardOk"); await t.wait(400);
    t.ok("its words don't go out any more", !(await t.ev("bob", `${IN} return got("design")`)).length);
    t.ok("the window says why", /was deleted/.test((await t.text("bob", "#dlgForward")).join()), await t.text("bob", "#dlgForward .dlg-foot"));
  },
  "a message is deleted while I set a reminder on it, make a task of it, or edit it": async (t) => {
    await t.server({ people: ["bob"] });
    const id = await post(t, "alice", "gone soon");
    await t.until("bob", `return boxFor(s, s.current).byId.has("${id}")`);
    await t.ev("bob", `const m = boxFor(s, s.current).byId.get("${id}"); remindDialog(s, m); taskDialog(s, { m, key: null, text: m.t, task: null })`);
    await t.ev("alice", `startEdit(boxFor(s, s.current).byId.get("${id}"))`);
    const page = await t.page("alice"); await page.locator("#text").fill("written with care");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "del", ref: "${id}" })`);
    await t.until("bob", `return boxFor(s, s.current).byId.get("${id}").deleted`);
    for (const d of ["dlgTask", "dlgRemind"]) {
      if (d === "dlgTask") await t.click("bob", '#dlgTask [title="Give it to yourself"]');
      await t.click("bob", `#${d} .dlg-foot .primary`); await t.wait(150);
      t.ok(d + " says it's gone", /was deleted/.test((await t.text("bob", `#${d}`)).join()), await t.text("bob", `#${d}`));
      await t.ev("bob", `const d = document.getElementById("${d}"); if (d) d.close()`);
    }
    t.ok("nothing is kept of it", !(await t.ev("bob", `await savedMsgs.load(); return savedMsgs.items.length`)));
    await page.locator("#composer .send").click(); await t.wait(200);
    const said = (await t.text("alice", "#toast")).join(); await t.ev("alice", `navigator.clipboard.writeText = async (x) => { window.__copied = x; }`); await t.click("alice", "#toast button"); await t.wait(80);
    t.ok("what I wrote for the edit can be copied, and isn't sent as a message", /was deleted/.test(said) && (await t.ev("alice", "return window.__copied")) === "written with care" && (await page.locator("#text").inputValue()) === "", [said, await t.ev("alice", "return window.__copied"), await page.locator("#text").inputValue()]);
  },
  "a reminder that came due while Hive was closed": async (t) => {
    await t.server({ people: [] });
    await post(t, "alice", "call the baker");
    await t.ev("alice", `await remindAt(s, boxFor(s, s.current).rows.at(-1), Date.now() + 700, false)`); await t.wait(400);
    const p = await t.page("alice"); await p.goto("about:blank"); await t.wait(400); await p.goBack();
    await t.until("alice", `return !!(window.hiveGov && S.serversLoaded)`, 15000);
    await t.until("alice", `return savedMsgs.items.some((x) => x.remFired)`, 2500);
    const said = await t.text("alice", "#toast");
    t.ok("it rings as soon as Hive is open again, and says what about", /Reminder.*call the baker/.test(said.join()), said);
  },
  "reminders changed in another tab before they come due": async (t) => {
    await t.server({ people: [] }); for (const w of ["moved", "taken out", "stays"]) await post(t, "alice", w);
    const p = await t.page("alice"), p2 = await p.context().newPage(); await p2.goto(p.url()); await p2.waitForFunction(() => window.hiveGov && window.__e); for (let i = 0; i < 60 && !(await p2.evaluate(() => __e(`!!cur() && !!cur().current && boxFor(cur(), cur().current).rows.length > 2`))); i++) await t.wait(50);
    await t.ev("alice", `window.__told = []; const was = toast; toast = (x, o) => { if (/Reminder/.test(x)) window.__told.push(x); return was(x, o); }; for (const m of boxFor(s, s.current).rows.filter((x) => x.t)) await remindAt(s, m, Date.now() + 1200, false); await savedMsgs.flush();`);
    await p2.evaluate(() => __e(`(async () => { const s = cur(), one = (w) => boxFor(s, s.current).rows.find((m) => m.t === w); await savedMsgs.load();
      await remindAt(s, one("moved"), Date.now() + 36e5, false); savedMsgs.items.splice(savedMsgs.at({ sv: s.id, id: one("taken out").id }), 1); savedMsgs.save(); await savedMsgs.flush(); })()`));
    await t.until("alice", `return window.__told.length`, 5000); await t.wait(500);
    const got = await t.ev("alice", `const x = (w) => { const m = boxFor(s, s.current).rows.find((r) => r.t === w); return savedMsgs.items.find((y) => y.id === m.id); }; return { told: window.__told.map((w) => w.split(": ").pop()).join(), moved: remOn(x("moved") || {}) && x("moved").rem > Date.now(), out: !x("taken out") };`);
    t.ok("only the one that is still due rings; the others stay as they were changed", got.told === "stays" && got.moved && got.out, got);
  },
  "Saved messages opened right after saving one": async (t) => {
    await t.server({ people: [] });
    await post(t, "alice", "the first one"); await t.ev("alice", `await toggleSaved(s, boxFor(s, s.current).rows.at(-1))`); await t.wait(400);
    await post(t, "alice", "keep me too");
    await t.ev("alice", `await toggleSaved(s, boxFor(s, s.current).rows.at(-1)); openSaved()`); await t.wait(500);
    const l = await t.text("alice", "#mfPanel .pn-item");
    t.ok("it is in the list", l.length === 2 && /keep me too/.test(l.join()), l);
    t.ok("and it stays there", (await t.ev("alice", `await savedMsgs.load(); return savedMsgs.items.length`)) === 2);
  },
  "a message picked in a side panel is what I see then (phone)": async (t) => {
    await t.server({ people: [] });
    const id = await post(t, "alice", "the one I look for"), p = await t.page("alice");
    await t.ev("alice", `const m = boxFor(s, s.current).byId.get("${id}"); await toggleSaved(s, m, false); await togglePin(s, m)`);
    for (const [n, open] of [["Pinned messages", "pinsMenu()"], ["Saved messages", "openSaved()"]]) {
      await t.ev("alice", open); await t.click("alice", "#mfPanel .pn-go", "the one I look for"); await t.wait(450);
      t.ok(n, await t.ev("alice", `const b = document.querySelector('#log .msg[data-id="${id}"] .text').getBoundingClientRect(), x = document.elementFromPoint(b.left + 20, b.top + b.height / 2); return !!x && !!x.closest("#log")`), await t.text("alice", "#mfPanel"));
      await t.ev("alice", `closePanel()`);
    }
  },
  "a scheduled message with an effect is moved, and its text changed": async (t) => {
    await t.server({ people: [] });
    const all = `[...boxFor(s, s.current).later.values()].filter((m) => !m.deleted)`;
    await t.ev("alice", `BOX.main.d.later = nowSrv() + 36e5; await sendWords(BOX.main.d, "/effect confetti party")`);
    const lat = await t.until("alice", `return boxFor(s, s.current).later && ${all}.length && ${all}[0].lat`);
    await t.ev("alice", `await laterRepost(s, ${all}[0], ${lat} + 36e5)`);
    const moved = await t.ev("alice", `return ${all}.map((m) => [m.t, m.mfx, m.lat - ${lat}])`);
    t.ok("it is there once, an hour later, with its effect", JSON.stringify(moved) === '[["party","confetti",3600000]]', moved);
    await t.ev("alice", `await laterRepost(s, ${all}[0], ${all}[0].lat, "party tonight")`);
    const changed = await t.ev("alice", `return ${all}.map((m) => [m.t, m.mfx])`);
    t.ok("also with another text", JSON.stringify(changed) === '[["party tonight","confetti"]]', changed);
    // the list was open when it went out
    await t.ev("alice", `const m = ${all}[0]; m.lat = nowSrv() + 60; laterList(BOX.main.d); await new Promise((r) => setTimeout(r, 90))`);
    await t.click("alice", "#dlgLaterList .later-row button"); await t.click("alice", ".ctx button, .ctx [role^=menuitem]", "Delete"); await t.wait(200);
    t.ok("Delete says when it has gone out already", /has gone out already/.test((await t.text("alice", "#dlgLaterList")).join()) && (await t.ev("alice", `return ${all}.length`)) === 1, await t.text("alice", "#dlgLaterList .later-row"));
  },
  "a scheduled message where I may not write any more": async (t) => {
    await t.server({ people: ["bob"] });
    const mine = () => t.ev("bob", `return laterMine(BOX.main.d).map((m) => m.t).join()`), others = () => t.ev("alice", `const b = boxFor(s, s.current); return [...b.rows, ...(b.later ? b.later.values() : [])].filter((m) => m.n === "Bob" && !m.deleted).map((m) => m.t).join()`);
    await t.ev("bob", `BOX.main.d.later = nowSrv() + 36e5; await sendWords(BOX.main.d, "see you there")`); await t.until("bob", `return laterMine(BOX.main.d).length`);
    await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 6e5 })`); await t.until("bob", "return !!myTimeout(s)");
    await t.ev("bob", `laterList(BOX.main.d)`);
    const pick = async (what) => { await t.click("bob", "#dlgLaterList .ls-act.more"); await t.click("bob", ".mn .mn-i", what); await t.wait(300); return (await t.text("bob", "#dlgLaterList .later-row")).join(); };
    const now = await pick("Send now");
    t.ok("Send now says why not, and it stays scheduled", /Not sent: you're timed out until/.test(now) && (await mine()) === "see you there" && (await others()) === "see you there", [now, await mine(), await others()]);
    const move = await t.ev("bob", `try { const m = laterMine(BOX.main.d)[0]; await laterRepost(s, m, m.lat + 36e5); return "moved"; } catch (e) { return e.message; }`);
    t.ok("nor is it moved", /timed out/.test(move) && (await others()) === "see you there", [move, await others()]);
    await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: 0 }); await sendGov(s, { k: "channel-settings", id: s.current, slow: 5 })`); await t.until("bob", "return !myTimeout(s) && chanOf(s.g, s.current).slow === 5");
    await t.ev("bob", `await sendOptimistic(s, { chId: s.current }, { k: "msg", t: "hello" })`);
    const slow = await pick("Send now");
    t.ok("nor sooner than slowmode allows", /Not sent: slowmode: you can send again in/i.test(slow) && (await mine()) === "see you there", [slow, await mine()]);
    await pick("Delete");
    t.ok("it can be called off", !(await mine()) && (await others()) === "hello", [await mine(), await others()]);
  },
  "a time for the next message: the button beside the box says that it doesn't go out now": async (t) => {
    await t.server({ people: [] });
    const { alice } = t.p, says = async () => (await t.text("alice", "#composer .send")).join();
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "an old one" })`);
    await alice.locator("#text").fill("Happy birthday");
    await t.click("alice", "#cbChev"); await t.click("alice", "#laterBtn"); await t.click("alice", ".mn .mn-i", "In 1 hour"); await t.wait(80);
    t.ok("Schedule, not Send", await says() === "Schedule", await says());
    await t.ev("alice", `startEdit(boxFor(s, s.current).rows.find((m) => m.t === "an old one"))`);
    t.ok("an edit goes out at once", await says() === "Send", await says());
    await alice.keyboard.press("Escape"); await t.wait(80);
    t.ok("and after it the time is still set", await says() === "Schedule", await says());
    await t.click("alice", "#composer .send"); await t.until("alice", `return laterMine(BOX.main.d).length`);
    t.ok("it is scheduled, and the next one goes out at once", await says() === "Send" && (await t.ev("alice", `return laterMine(BOX.main.d)[0].t`)) === "Happy birthday", await says());
    await alice.locator("#text").fill("/later 3h see you"); await t.wait(50);
    t.ok("also with a time that was typed", await says() === "Schedule", await says());
  },
  "a text that is there already is written on, not wiped by the first key": async (t) => {
    await t.server({ people: [] });
    const page = await t.page("alice");
    await t.ev("alice", `BOX.main.d.later = nowSrv() + 36e5; await sendWords(BOX.main.d, "first line\\nsecond line")`);
    await t.until("alice", `return laterMine(BOX.main.d).length`);
    await t.ev("alice", `laterList(BOX.main.d)`);
    await t.click("alice", "#dlgLaterList .later-row button"); await t.click("alice", ".ctx button, .ctx [role^=menuitem]", "Edit the text"); await t.wait(150);
    await page.keyboard.type("!");
    const now = await t.ev("alice", `return document.activeElement.value`);
    t.ok("a scheduled message", now === "first line\nsecond line!", now);
    await t.ev("alice", `for (const d of [...document.querySelectorAll("dialog[open]")].reverse()) d.close(); mathsDialog("main", "a+b")`); await t.wait(100);
    await page.keyboard.type("=c");
    t.ok("a formula", (await t.ev("alice", `return document.activeElement.value`)) === "a+b=c");
  },
  "adding 14 items to a checklist fails half-way": async (t) => {
    await t.server({ people: [] });
    const page = await t.page("alice"), left = () => t.ev("alice", `return [...document.querySelectorAll("#dlgChecklistAdd .ls-lines input")].map((x) => x.value).filter(Boolean)`), on = () => t.ev("alice", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).map((x) => x.t)`);
    await post(t, "alice", "for the trip", `, cl: { t: "Trip", i: ["one"], open: true }`);
    await t.ev("alice", `const send = s.conn.send.bind(s.conn); window.sent = 0; s.conn.send = async (...a) => { if (++window.sent === 2) throw Object.assign(new Error("Failed to fetch"), { quiet: true }); return send(...a); };`);
    await t.click("alice", ".cl-add");
    await t.ev("alice", `const d = new DataTransfer(); d.setData("text/plain", Array.from({ length: 14 }, (_, n) => "- item " + (n + 1)).join("\\n")); document.querySelector("#dlgChecklistAdd .ls-lines input").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }))`);
    await t.click("alice", "#dlgChecklistAddOk"); await t.wait(300);
    t.ok("it says how many aren't on the list", /^4 items not added/.test((await t.text("alice", "#dlgChecklistAdd .dlg-foot")).join()) && (await left()).length === 4 && (await on()).length === 11, [await t.text("alice", "#dlgChecklistAdd .dlg-foot"), await left(), await on()]);
    await page.keyboard.press("Escape"); await t.wait(100);
    t.ok("Esc asks first", (await left()).length === 4, await t.text("alice", "dialog[open]"));
    await t.click("alice", "#dlgChecklistAddOk"); await t.wait(200);
    t.ok("and again adds the rest", (await on()).length === 15, await on());
  },
  "an item is taken off a checklist, and Undo": async (t) => {
    await t.server({ people: ["bob"] }); await post(t, "alice", "for the trip", `, cl: { t: "Trip", i: ["tent", "stove", "map"], open: true }`); await t.until("bob", `return document.querySelector("#log .cl-item")`);
    const list = (who) => t.ev(who, `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).map((x) => x.t + (x.done ? "+" : "")).join()`), x = async (what) => (await t.page("alice")).locator(`#log .cl-item.done [aria-label="Remove ${what}"]`).click(); // (drawn a moment after the list itself knows of the tick)
    await t.ev("bob", `[...document.querySelectorAll("#log .cl-item")].find((i) => i.innerText.includes("stove")).querySelector(".cl-check").click(); return 0`); await t.until("alice", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1))[1].done`);
    await x("stove"); await t.until("bob", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).length === 2`); t.ok("it is gone for everyone", (await list("bob")) === "tent,map", await list("bob"));
    t.ok("and it says what went", /^Removed “stove”/.test((await t.text("alice", ".toast")).join()), await t.text("alice", ".toast"));
    await t.click("alice", ".toast button, .toast a", "Undo"); await t.until("bob", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).length === 3`);
    t.ok("Undo: back where it was, with its tick, for everyone", (await list("bob")) === "tent,stove+,map" && (await list("alice")) === "tent,stove+,map", [await list("alice"), await list("bob")]);
    t.ok("Bob didn't write it: no button to take one off", !(await t.ev("bob", `return document.querySelectorAll("#log [aria-label^='Remove']").length`)));
  },
  "two items are taken off a checklist with the keyboard, and Ctrl+Z": async (t) => {
    await t.server({ people: ["bob"] }); await post(t, "alice", "for the trip", `, cl: { t: "Trip", i: ["tent", "stove", "map"], open: true }`); await t.until("bob", `return document.querySelector("#log .cl-item")`);
    const { alice } = t.p, list = () => t.ev("bob", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).map((x) => x.t).join()`), says = async () => (await t.text("alice", ".toast.show")).join(), left = (n) => t.until("bob", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).length === ${n}`);
    const off = async (what) => { await alice.locator(`#log [aria-label='Remove ${what}']`).focus(); await alice.keyboard.press("Enter"); };
    await off("tent"); await left(2); await t.wait(60); t.ok("it says how to take it back", /^Removed “tent”.*Undo ?Ctrl\+Z$/.test(await says()), await says());
    await off("map"); await left(1); await t.wait(60); t.ok("the second one joins the line", /^Removed 2 items/.test(await says()), await says());
    await alice.locator("#text").click(); await alice.keyboard.type("hi"); await alice.keyboard.press("Control+z"); await t.wait(150);
    t.ok("in the message box Ctrl+Z is about what I typed", (await alice.locator("#text").inputValue()) === "" && (await list()) === "stove", [await alice.locator("#text").inputValue(), await list()]);
    await t.ev("alice", `$("text").blur()`); await alice.keyboard.press("Control+z"); await left(3);
    t.ok("elsewhere both are back, for everyone, and the line is gone", (await list()) === "tent,stove,map" && !(await says()), [await list(), await says()]);
    await t.wait(600); await t.ev("alice", `document.querySelector(".toast-act").focus()`);
    t.ok("a line that is gone has no button any more", !(await t.ev("alice", `return document.activeElement.matches(".toast-act")`)));
  },
  "Undo is big enough for a finger (phone)": async (t) => {
    await t.server({ people: ["bob"] }); await post(t, "alice", "for the trip", `, cl: { t: "Trip", i: ["tent", "Ask everyone who comes along what they'd like to eat and drink, and write it down on the list here"], open: true }`);
    for (const what of ["Ask", "tent"]) {
      await t.p.alice.locator(`#log [aria-label^='Remove ${what}']`).tap(); await t.until("alice", `return /${what}|2 items/.test((document.querySelector(".toast.show") || {}).textContent)`, 2500); await t.wait(400);
      const r = await t.ev("alice", `const b = document.querySelector(".toast.show button").getBoundingClientRect(), l = document.querySelector(".toast.show").getBoundingClientRect(); return [b.width, b.height, l.left, innerWidth - l.right, b.top - l.top].map(Math.round)`);
      t.ok(what === "Ask" ? "after a long item" : "after a short one", r[0] >= 44 && r[1] >= 44 && r[2] >= 0 && r[3] >= 0 && r[4] >= 0, r);
    }
    await t.p.alice.locator(".toast.show button").tap(); await t.until("bob", `return document.querySelectorAll("#log .cl-item").length === 2`, 2500); t.ok("and it does it", (await t.text("bob", "#log .cl-item")).length === 2, await t.text("bob", "#log .cl-item"));
  },
  "who voted, reacted and is coming: the names everyone knows, not what an app claims": async (t) => {
    await t.server({ people: ["bob"] }); await post(t, "alice", "Pizza?", `, poll: { q: "Pizza?", a: ["yes", "no"], multi: false, end: null }`); await post(t, "alice", "Party", `, evt: { t: "Party", at: Date.now() + 72e5 }, poll: { q: "Party", a: ["Coming", "Maybe", "Can't come"], multi: false, end: null }`);
    await t.until("bob", `return document.querySelectorAll("#log .poll, #log .evt").length === 2`);
    const both = `for (const m of boxFor(s, s.current).rows.slice(-2)) { await castVote(s, m, [0]); await react(s, m, "👍"); } return 0`; await t.ev("bob", `S.name = "Alice"; ${both}`); await t.ev("alice", both);
    await t.until("alice", `return [...document.querySelectorAll("#log .react .n")].map((x) => x.textContent).join() === "2,2"`); await t.wait(150);
    const got = await t.ev("alice", `const w = (x) => [...document.querySelectorAll(x)].map((e) => (e.title || e.textContent).replace(/^.*(reacted by|Coming:) /, "")).join("|"); return [w("#log .poll-opt.mine"), w("#log .evt-who"), w("#log .react")]`);
    t.ok("in the poll, under the event and on the reactions", got[0] === "Bob, You" && /^Bob, You/.test(got[1]) && got[2] === "Bob, You|Bob, You", got);
  },
  "several places for a message, with the keyboard alone": async (t) => {
    await t.server({ people: [] }); await channels(t, "games", "music"); await post(t, "alice", "for all of you"); const p = await t.page("alice");
    await t.ev("alice", `forwardFlow(s, boxFor(s, s.current).rows.at(-1)); return 0`); await t.wait(200);
    const on = () => t.text("alice", "#dlgForward .ls-o.on .ls-t"), box = () => t.ev("alice", `const i = document.activeElement; return [i.value, i.value.slice(i.selectionStart, i.selectionEnd)].join("|")`);
    await p.keyboard.type("design"); await p.keyboard.press("Enter"); t.ok("Enter ticks it", (await on()).join() === "design", await on());
    t.ok("what was typed is selected, for the next name", (await box()) === "design|design", await box());
    await p.keyboard.type("music"); await p.keyboard.press("Enter"); await p.keyboard.press("Backspace"); t.ok("both", (await on()).sort().join() === "design,music", await on());
    const at = (await t.text("alice", "#dlgForward .ls-o.at .ls-t")).join(); await p.keyboard.press("Space"); const now = await on(); t.ok("Space in the empty box ticks the marked one", now.length === (["design", "music"].includes(at) ? 1 : 3) && (await box()) === "|", [at, now, await box()]);
    await p.keyboard.press("Space"); t.ok("and takes it back", (await on()).length === 2, await on());
    await p.keyboard.press("Control+Enter"); await t.until("alice", `return !document.querySelector("#dlgForward")`, 4000); t.ok("Ctrl+Enter sends it", await t.ev("alice", `return ["design", "music"].every((n) => { const b = s.msgs.get(chan(n).id); return b && b.rows.some((m) => m.t === "for all of you"); })`));
  },
  "marked words, a reply and an emoji where I may not write": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "channel", id: rand(12), name: "news", ann: true }); await openChannel(s, chan("news").id)`);
    await post(t, "alice", "big news for everyone");
    await t.until("bob", `return chan("news")`); await t.ev("bob", `await openChannel(s, chan("news").id)`);
    await t.until("bob", `return document.querySelector("#log .msg .text")`);
    await t.ev("bob", `const r = document.createRange(); r.selectNodeContents([...document.querySelectorAll("#log .msg .text")].pop()); getSelection().removeAllRanges(); getSelection().addRange(r)`);
    const page = await t.page("bob"); await page.locator("#log .msg .text").last().click({ button: "right" });
    const l = await t.text("bob", ".ctx [role^=menuitem]");
    t.ok("the menu has nothing for a box that is locked", l.some((x) => /^Copy the marked words/.test(x)) && !l.some((x) => /^(Quote|Reply)/.test(x)), l);
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await t.ev("bob", `startReply(boxFor(s, s.current).rows.at(-1))`); const said = await t.text("bob", "#toast");
    await t.ev("bob", `$("toast").textContent = ""; $("emojiBtn").click()`);
    const now = await t.ev("bob", `return [$("composeBar").hidden, $("text").value]`);
    t.ok("the ↩ of its row and the emoji button say so", /can't write here/.test(said.join()) && /can't write here/.test((await t.text("bob", "#toast")).join()) && now[0] && !now[1], [said, now]);
  },
  "a file, a GIF and a time for later where I may not write, and a file dropped on a forum": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `for (const x of [{ name: "news", ann: true }, { name: "ideas", type: "forum" }]) await sendGov(s, { k: "channel", id: rand(12), ...x })`);
    await t.until("bob", `return chan("news") && chan("ideas")`);
    const page = await t.page("bob"), at = (n) => t.ev("bob", `await openChannel(s, chan("${n}").id); $("toast").textContent = ""`), waiting = () => t.ev("bob", `return BOX.main.d.files.length`), said = async () => (await t.text("bob", "#toast")).join();
    const drop = () => page.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(["hello"], "notes.txt", { type: "text/plain" })); for (const k of ["dragenter", "dragover", "drop"]) document.getElementById("log").dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: dt })); });
    let asked = 0; page.on("filechooser", () => { asked++; });
    await at("news"); await drop(); await t.wait(120);
    t.ok("a file that is dropped there isn't taken, and it says so", (await waiting()) === 0 && /can't write here/.test(await said()), [await waiting(), await said()]);
    await at("news"); await t.ev("bob", `$("attachBtn").click()`); await t.wait(200);
    t.ok("the paperclip says so instead of asking for a file", asked === 0 && /can't write here/.test(await said()), [asked, await said()]);
    await at("news"); await t.ev("bob", `$("gifBtn").click(); $("effectBtn").click()`); await t.wait(100);
    t.ok("no GIFs to pick, no effect to set", !(await t.ev("bob", `return document.querySelectorAll(".ctx, #gifPanel").length`)) && /can't write here/.test(await said()), await said());
    await t.ev("bob", `$("laterBtn").click()`); await t.wait(120);
    t.ok("the clock shows what I scheduled before, without a way to add more", await t.ev("bob", `return !!document.querySelector("#dlgLaterList .ls-empty") && !document.querySelector("#dlgLaterList .ls-empty button, .ctx")`), await t.text("bob", "#dlgLaterList"));
    await page.keyboard.press("Escape");
    await at("ideas"); await drop(); await t.wait(120); const forum = await said(); await at("design");
    t.ok("nothing dropped on a forum waits in the next channel's box", (await waiting()) === 0 && /Only posts/.test(forum), [await waiting(), forum]);
    await drop(); await t.wait(120);
    t.ok("where I may write it is taken", (await waiting()) === 1);
  },
  "the empty list of archived issues": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendGov(s, { k: "channel-settings", id: s.current, issues: true })`);
    const ids = []; for (const x of ["The door squeaks", "No milk"]) ids.push(await post(t, "alice", x));
    await t.ev("alice", `openIssueArchive()`);
    t.ok("nothing is finished: nothing to press", (await t.text("alice", "#mfPanel .ls-empty button")).length === 0 && (await t.text("alice", "#mfPanel .ls-empty")).length === 1);
    await t.ev("alice", `await sendEvent(s, s.current, { k: "issue", ref: "${ids[0]}", st: "done" })`);
    await t.until("alice", `return document.querySelector("#mfPanel .ls-empty button")`);
    await t.click("alice", "#mfPanel .ls-empty button"); await t.click("alice", "dialog[open] .primary");
    await t.until("alice", `return document.querySelector("#mfPanel .pn-item")`);
    t.ok("its button moves what is finished there", /The door squeaks/.test((await t.text("alice", "#mfPanel .pn-item")).join()), await t.text("alice", "#mfPanel .pn-item"));
    // (the bar with "View archived" was drawn again meanwhile, with another number)
    await t.click("alice", "#issueArchBtn"); await t.wait(150);
    t.ok("which still closes the list", !(await t.ev("alice", `return !!panelOf("issues")`)));
  },
  "exporting the last 7 days when older messages aren't loaded yet": async (t) => {
    await t.server({ people: [] });
    for (const x of ["from last week", "from today"]) await post(t, "alice", x);
    // the oldest one loaded is ten days old, and there are older rows: one of them may be a scheduled message that shows in these days
    await t.ev("alice", `const box = boxFor(s, s.current); box.rows[0].at = new Date(Date.now() - 10 * 864e5).toISOString(); box.more = true; window.asked = 0; s.conn.history = async () => { window.asked++; return []; }; exportChannelFlow(s, s.current)`);
    await t.click("alice", "#dlgExport .fm-pick label, #dlgExport .fm-pick button", "7 days"); await t.click("alice", "#dlgExportOk"); await t.wait(300);
    t.ok("it reads further back", (await t.ev("alice", `return window.asked`)) === 1);
    t.ok("and exports what shows in them", /Exported 1 message/.test((await t.text("alice", "#toast")).join()), await t.text("alice", "#toast"));
  },
  "a saved file is called like the server and the channel, in any alphabet": async (t) => {
    await t.server({ people: [], name: "Дъга & приятели" }); const day = new Date().toISOString().slice(0, 10), long = "東京の天気".repeat(9);
    await t.ev("alice", `for (const [id, name] of [["chobshta0001", "Общи приказки"], ["chtokyo00001", ${JSON.stringify(long)}]]) await sendGov(s, { k: "channel", id, name }); for (const id of [chan("general").id, "chobshta0001", "chtokyo00001"]) await sendEvent(s, id, { k: "msg", t: "hello" });`);
    // (what the link says: a browser on a machine without a language, as here, calls every file that isn't plain letters "download")
    await t.ev("alice", `document.addEventListener("click", (e) => { if (e.target.download) window.__saved = e.target.download; }, true)`);
    const save = async (code, sel, words) => { await t.ev("alice", "window.__saved = ''; " + code); await t.wait(500); await t.click("alice", sel, words); return (await t.until("alice", "return window.__saved")) || ""; };
    const chat = (id) => save(`exportChannelFlow(s, ${id})`, "#dlgExportOk"), one = await chat(`"chobshta0001"`), two = await chat(`chan("general").id`), three = await chat(`"chtokyo00001"`), four = await save(`qrDialog(s, "https://hive.example/#x")`, "#dlgQr button", "Save picture");
    t.ok("an exported channel", one === `hive-дъга-приятели-общи-приказки-${day}.txt`, one); t.ok("one with a plain name", two === `hive-дъга-приятели-general-${day}.txt`, two);
    t.ok("a long one: no longer than a file's name can be, and no half letters", three.startsWith("hive-дъга-приятели-東京の天気東京の") && three.endsWith(`-${day}.txt`) && Buffer.byteLength(three) < 200 && !/\ufffd/.test(three), [Buffer.byteLength(three), three]);
    t.ok("the picture of an invite's code", four === "hive-invite-дъга-приятели.png", four);
    const odd = await t.ev("alice", `return ["a/b\\\\c:d*?\\"<>|", "..", "🎉", "-", "con.", "\\u202Egnp.exe", "1️⃣ first", "\\u3164", "x".repeat(300)].map((x) => fileWord(x, "none"))`);
    t.ok("nothing that a file system doesn't take, and nothing that can't be seen", odd.join() === ["abcd", "none", "none", "none", "con", "gnpexe", "1-first", "none", "x".repeat(40)].join(), odd);
  },
  "a time and a face after a colon, and Enter": async (t) => {
    await t.server({ people: [] });
    const page = await t.page("alice"), said = () => t.ev("alice", `return boxFor(s, s.current).rows.map((m) => m.t)`), list = async () => (await t.text("alice", ".sg .sg-o")).length;
    // (the names come from a site this bench doesn't reach)
    await t.ev("alice", `const it = (u, name) => ({ u, name, hex: "", order: 1, codes: [name], find: name }); shortcodes = new Map([["🕥", "clock1030"], ["🪜", "ladder"], ["🩺", "male-doctor"], ["💯", "100"], ["🔥", "fire"]].map(([u, n]) => [n, it(u, n)]))`);
    const type = async (words, ...keys) => { await page.locator("#text").focus(); await page.keyboard.type(words); const n = await list(); for (const k of [...keys, "Enter"]) await page.keyboard.press(k); await t.wait(120); return n; };
    t.ok(":30 lists the clocks", (await type("see you at :30")) === 1);
    t.ok("faces list nothing", (await type("nice :-D")) + (await type("haha :DD")) === 0);
    await type("then :30", "ArrowDown"); await page.keyboard.press("Enter"); await t.wait(120);
    for (const x of [":fire", ":100"]) { await type(x); await page.keyboard.press("Enter"); await t.wait(120); }
    const l = await said();
    t.ok("they go out as they were typed; a row that was chosen, and a name, become the emoji", l.join("|") === "see you at :30|nice :-D|haha :DD|then 🕥|🔥|💯", l);
  },
  "the + of the calendar is there where I can write, and only there": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `for (const x of [{ name: "news", ann: true }, { name: "ideas", type: "forum" }]) await sendGov(s, { k: "channel", id: rand(12), ...x })`);
    await t.until("bob", `return chan("news") && chan("ideas")`);
    await t.ev("bob", `openCalendar()`);
    const plus = async (open) => { await t.ev("bob", `await ${open}`); await t.wait(120); return t.ev("bob", `const b = document.querySelector('#mfPanel [aria-label^="Plan an event"]'); return b ? b.getAttribute("aria-label") : ""`); };
    t.ok("in a channel, and it says which", (await plus(`openChannel(s, chan("design").id)`)).endsWith("in #design"));
    t.ok("not where only moderators write", !(await plus(`openChannel(s, chan("news").id)`)));
    t.ok("not in a forum: an event shows nowhere there", !(await plus(`openChannel(s, chan("ideas").id)`)));
    t.ok("in a direct message", (await plus(`dmOpenFrom(s, uid("Alice")); if (!panelOf("cal")) openCalendar()`)).endsWith("in Alice"));
    const page = await t.page("bob");
    await page.locator('#mfPanel [aria-label^="Plan an event"]').click(); await page.locator("#dlgEvent input").first().fill("Tea for two"); await page.locator("#dlgEventOk").click();
    t.ok("and it arrives there", await t.until("bob", `const d = cur(), m = d && d.dm && boxFor(d, d.current).rows.at(-1); return !!(m && m.evt && !m.local)`));
  },
  "an event tomorrow evening": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `openEventDialog("main")`);
    const l = await t.text("alice", "#dlgEvent .evt-line");
    t.ok("is tomorrow, not in 2 days", /tomorrow$/.test(l[0] || ""), l);
  },
  "a poll and a checklist, written with the keyboard alone": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), write = async (open, title, lines) => { await t.ev("alice", `${open}; 0`); await t.wait(150); await p.keyboard.type(title); for (const x of lines) { await p.keyboard.press("Enter"); await p.keyboard.type(x); } };
    await write(`openPollDialog("main", "")`, "Where do we eat?", ["Pizza", "Sushi"]);
    t.ok("Enter goes on from the question to the answers", (await t.ev("alice", `return [...document.querySelectorAll("#dlgPoll .fm-in")].map((x) => x.value).join("|")`)) === "Where do we eat?|Pizza|Sushi", await t.ev("alice", `return [...document.querySelectorAll("#dlgPoll .fm-in")].map((x) => x.value).join("|")`));
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close()`);
    await write(`openChecklistDialog("main", "")`, "For the trip", []);
    await p.keyboard.press("Enter"); await t.wait(100);
    t.ok("and from a checklist's title to its items, without a red line", !(await t.text("alice", "#dlgChecklist .bad")).length && /^Item 1/.test(await t.ev("alice", `return document.activeElement.getAttribute("aria-label") || ""`)), await t.text("alice", "#dlgChecklist .bad"));
    await p.keyboard.type("Tent"); await p.keyboard.press("Enter"); await p.keyboard.type("Map"); await p.keyboard.press("Control+Enter");
    await t.until("alice", `return boxFor(s, s.current).rows.some((m) => m.cl)`, 3000);
    const cl = await t.ev("alice", `const m = boxFor(s, s.current).rows.find((m) => m.cl); return m && [m.cl.t, ...m.cl.i.map((x) => x.t || x)].join("|")`);
    t.ok("Ctrl+Enter posts it", cl === "For the trip|Tent|Map", cl);
  },
  "a window that a button behind the ^ opened gives the focus to the text again": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), at = () => t.ev("alice", `return document.activeElement.id || document.activeElement.tagName`);
    await t.click("alice", "#cbChev"); await t.click("alice", "#eventBtn"); await t.wait(200); await p.keyboard.press("Escape"); await t.wait(200);
    t.ok("with the mouse", (await at()) === "text", await at());
    await p.locator("#cbChev").focus(); await p.keyboard.press("Enter"); await t.wait(100); await p.locator("#pollBtn").focus(); await p.keyboard.press("Enter"); await t.wait(200); await p.keyboard.press("Escape"); await t.wait(200);
    t.ok("with the keyboard", (await at()) === "text", await at());
  },
  "who ticks, votes or gives an item to someone with the keyboard goes on from there": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `const c = s.current; await sendEvent(s, c, { k: "msg", t: "Trip", cl: { t: "Trip", i: ["Train", "Pack"], open: true } }); await sendEvent(s, c, { k: "msg", t: "Where?", poll: { q: "Where?", a: ["Pizza", "Sushi"], multi: false } })`);
    const { alice } = t.p, on = () => t.ev("alice", `const a = document.activeElement; return a.getAttribute("aria-label") || (a === document.body ? "nothing" : a.innerText)`);
    const press = async (sel, n, key) => { await alice.locator("#log " + sel).nth(n).focus(); await alice.keyboard.press(key); };
    await press(".cl-check", 1, "Space"); await t.until("alice", `return !!document.querySelector("#log .cl-item.done")`); await t.wait(60);
    t.ok("on the box that was ticked", await on() === "Pack", await on());
    await press(".poll-opt", 1, "Space"); await t.until("alice", `return !!document.querySelector("#log .poll-opt.mine")`); await t.wait(60);
    t.ok("on the answer that was chosen", /Sushi/.test(await on()), await on());
    await press(".cl-give", 0, "Enter"); await t.wait(150);
    await alice.keyboard.press("Tab"); await alice.keyboard.press("Enter"); await t.click("alice", "dialog[open] .dlg-foot button", "Save"); // ("Me" is beside the list)
    await t.until("alice", `return !document.querySelector("dialog[open]") && !!document.querySelector("#log .task-chip")`); await t.wait(100);
    t.ok("on the item's label, once the window has closed", (await on()) === "You", await on());
  },
  "a poll, a checklist and an event where I may not write": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await sendGov(s, { k: "channel", id: rand(12), name: "news", ann: true })`);
    await t.until("bob", `return chan("news")`);
    const page = await t.page("bob"), open = { dlgPoll: `openPollDialog("main", "Tea or coffee")`, dlgChecklist: `openChecklistDialog("main", "For the trip")`, dlgEvent: `openEventDialog("main", "Picnic", "")` };
    await t.ev("bob", `await openChannel(s, chan("news").id); ${Object.values(open).join("; ")}`);
    t.ok("no window opens, and it says why", (await t.ev("bob", `return !document.querySelector("dialog[open]")`)) && /moderators/.test((await t.text("bob", "#toast")).join()), await t.text("bob", "#toast"));
    // the windows are open, one over the other, when the right to write there goes away
    await t.ev("bob", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); await openChannel(s, chan("design").id)`);
    for (const id in open) { await t.ev("bob", open[id]); if (id !== "dlgEvent") for (const i of [0, 1]) await page.locator(`#${id} .ls-lines input`).nth(i).fill("Tea " + i); }
    await t.ev("alice", `await sendGov(s, { k: "channel-perms", id: chan("design").id, t: "r", tid: "everyone", a: 0, d: P.SEND })`);
    await t.until("bob", `return !iCan(s, P.SEND, chan("design").id)`);
    for (const id of Object.keys(open).reverse()) {
      if (id === "dlgPoll") { await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 6e5 })`); await t.until("bob", `return myTimeout(s)`); }
      await page.locator("#" + id + "Ok").click(); await t.wait(120);
      t.ok(id + " says why it isn't posted", (id === "dlgPoll" ? /Not posted: you're timed out until/ : /Not posted: you don't have permission/).test((await t.text("bob", `#${id} .dlg-foot`)).join()), await t.text("bob", `#${id} .dlg-foot`));
      await t.ev("bob", `const d = document.getElementById("${id}"); if (d) d.close()`);
    }
    t.ok("nothing hangs in the channel", !(await t.ev("bob", `return boxFor(s, chan("design").id).rows.length`)));
  },
  "a vote, an answer and new items while I am timed out": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `const say = (x) => sendOptimistic(s, { chId: s.current }, { k: "msg", ...x }), e = { t: "Party", at: Date.now() + 72e5 }; await say({ t: "Tea?", poll: { q: "Tea?", a: ["yes", "no"], multi: false, end: null } });
      await say({ t: "Secret?", poll: { q: "Secret?", a: ["yes", "no"], multi: false, end: null, anon: true } }); await say({ t: "Party", evt: e, poll: evtPoll(e) }); await say({ t: "Shop", cl: { t: "Shop", i: ["milk"], open: true } })`);
    await t.until("bob", `return document.querySelectorAll("#log .poll").length === 3 && !!document.querySelector("#log .evt")`);
    await t.click("bob", "#log .cl-add"); await (await t.page("bob")).locator("#dlgChecklistAdd input").first().fill("bread"); // (the window is open when it happens)
    await t.ev("alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 6e5 })`); await t.until("bob", "return !!myTimeout(s)");
    await t.ev("bob", `[...document.querySelectorAll("#dlgChecklistAdd button.primary")].pop().click()`); await t.wait(300);
    const win = (await t.text("bob", "#dlgChecklistAdd")).join();
    t.ok("items aren't added, and the window says why", /Items not added: you're timed out until/.test(win) && (await t.ev("alice", `return clItemsOf(s, boxFor(s, s.current).rows.at(-1)).length`)) === 1, win);
    await t.ev("bob", `for (const d of document.querySelectorAll("dialog[open]")) d.remove()`);
    const press = async (sel) => { await t.ev("bob", `$("toast").textContent = ""; document.querySelector(${JSON.stringify(sel)}).click()`); await t.wait(250); return (await t.text("bob", "#toast")).join(); }, all = [];
    for (const x of ["#log .poll:not(.anon) .poll-opt", "#log .poll.anon .poll-opt", "#log .evt-btn"]) all.push(await press(x));
    t.ok("a vote, an anonymous vote and Coming say it too", all.every((x) => /^You're timed out until/.test(x)), all);
    t.ok("nobody counts them, and no reminder is set", (await t.ev("alice", `return [...document.querySelectorAll("#log .poll-foot, #log .evt-btn.mine, #log .evt-who")].map((x) => x.innerText).join()`)).replace(/ · .*?(?=,|$)/g, "") === "0 votes,0 votes,0 of 1 done" && !(await t.ev("bob", `return store.get("hive-reminders")`)), await t.ev("alice", `return [...document.querySelectorAll("#log .poll-foot")].map((x) => x.innerText)`));
  },
  "a poll, a checklist and an event for a thread when another one was opened meanwhile": async (t) => {
    await t.server({ people: [] });
    for (const n of ["one", "two"]) { await post(t, "alice", "about " + n); await t.ev("alice", `await sendEvent(s, s.current, { k: "thread", id: rand(12), ref: boxFor(s, s.current).rows.at(-1).id, name: "${n}" })`); }
    const page = await t.page("alice"), thread = `const th = (n) => [...s.thr.byId.values()].find((x) => x.name === n);`;
    for (const [id, open] of Object.entries({ dlgPoll: `openPollDialog("thread", "Tea or coffee")`, dlgChecklist: `openChecklistDialog("thread", "For the trip")`, dlgEvent: `openEventDialog("thread", "Picnic", "")` })) {
      await t.ev("alice", `${thread} await openThread(s, th("one").id); ${open}`);
      if (id !== "dlgEvent") for (const i of [0, 1]) await page.locator(`#${id} .ls-lines input`).nth(i).fill("Tea " + i);
      await t.ev("alice", `${thread} await openThread(s, th("two").id)`);
      await page.locator(`#${id}Ok`).click(); await t.wait(120);
      const say = (await t.text("alice", `#${id} .dlg-foot`)).join();
      t.ok(id + " says that it is another thread", /^Not posted: another thread is open now/.test(say), say);
      if (id === "dlgPoll") {
        await t.ev("alice", `closeThread()`); await page.locator(`#${id}Ok`).click(); await t.wait(120);
        const shut = (await t.text("alice", `#${id} .dlg-foot`)).join();
        t.ok("or that none is open", /^Not posted: the thread isn't open any more/.test(shut), shut);
      }
      await t.ev("alice", `document.getElementById("${id}").close()`);
    }
    t.ok("nothing went into either", !(await t.ev("alice", `${thread} return th("one").box.rows.length + th("two").box.rows.length`)));
  },
  "a draft and a GIF where I may not write any more": async (t) => {
    await t.server({ people: ["bob"] });
    const page = await t.page("bob");
    await page.locator("#text").fill("written before");
    await t.ev("alice", `await sendGov(s, { k: "channel-perms", id: chan("general").id, t: "r", tid: "everyone", a: 0, d: P.SEND })`);
    await t.until("bob", `return $("text").disabled`);
    await page.locator("#composer .send").click({ force: true }); await t.wait(150); // (it is greyed out, and says why)
    const said = await t.text("bob", "#toast");
    t.ok("Send says why", /don't have permission/.test(said.join()), said);
    t.ok("what I wrote is still there", (await page.locator("#text").inputValue()) === "written before");
    await t.ev("bob", `$("toast").textContent = ""; await sendGif("https://media.giphy.com/media/x/giphy.gif")`);
    t.ok("so does a GIF", /don't have permission/.test((await t.text("bob", "#toast")).join()), await t.text("bob", "#toast"));
    t.ok("nothing hangs in the channel", !(await t.ev("bob", `return boxFor(s, s.current).rows.length`)));
  },
  "the quick times of a reminder and of Send later, on a small phone with a 12-hour clock (phone)": async (t) => {
    await t.server({ people: [] });
    await post(t, "alice", "remember this");
    await (await t.page("alice")).setViewportSize({ width: 360, height: 640 });
    const cut = `[...document.querySelectorAll(".mn-v")].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)`;
    await t.ev("alice", `prefs.clock = "12"; laterMenu("main", $("laterBtn"))`); await t.until("alice", `return document.querySelector('[data-kind="later"] .mn-v')`); await t.wait(150);
    t.ok("Send later: every time is whole", !(await t.ev("alice", `return ${cut}`)).length, await t.ev("alice", `return ${cut}`));
    await t.ev("alice", `closeMenu(); messageMenu(s, boxFor(s, s.current).rows.at(-1), null)`); await t.click("alice", '[data-kind="message"] .mn-i', /^Remind me/); await t.until("alice", `return document.querySelector(".mn-v")`); await t.wait(150);
    const at = await t.text("alice", ".mn-v");
    t.ok("Remind me: every time is whole", at.length > 3 && !(await t.ev("alice", `return ${cut}`)).length, [at, await t.ev("alice", `return ${cut}`)]);
  },
  "the empty list of scheduled messages makes the first one": async (t) => {
    await t.server({ people: [] });
    const page = await t.page("alice");
    await t.ev("alice", `laterList(BOX.main.d)`);
    await page.locator("#dlgLaterList .ls-empty button").click(); await page.locator("#dlgLaterOk").click();
    t.ok("both windows are closed and the message box is ready", await t.until("alice", `return !document.querySelector("dialog[open]") && document.activeElement === $("text")`, 1500));
    await page.keyboard.type("for later"); await page.keyboard.press("Enter");
    t.ok("what is sent next waits", await t.until("alice", `return laterMine(BOX.main.d).some((m) => m.t === "for later")`));
  },
  "a message tapped in a panel is in sight, not under the panel (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "Bring the blue tent" }); for (let i = 0; i < 30; i++) await sendEvent(s, s.current, { k: "msg", t: "word " + i })`);
    await t.until("alice", `return boxFor(s, s.current).rows.length > 30`); await t.ev("alice", `const m = boxFor(s, s.current).rows.find((m) => /tent/.test(m.t)); await toggleSaved(s, m); await togglePin(s, m)`);
    for (const [what, open] of [["found", `openSearchPanel("tent")`], ["saved", `openSaved()`], ["pinned", `pinsMenu()`], ["from the list of channels", `toggleSide(); openSearchPanel("tent")`]]) {
      await t.ev("alice", `$("log").scrollTop = 1e6; ${open}`); await t.wait(300); await p.locator("#mfPanel .pn-item").filter({ hasText: "tent" }).first().tap(); await t.wait(450);
      const got = await t.ev("alice", `const m = [...document.querySelectorAll("#log .msg")].find((x) => /tent/.test(x.innerText)), r = m && m.getBoundingClientRect(), on = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return on ? m.contains(on) || on.id || on.className : "not there"`);
      t.ok(what, got === true, got);
    }
  },
  // only the newest rows of a channel are loaded at first: here the last eight of them, given as a full page
  "a pin and an answered message that are further back can be reached": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "The key is under the pot" })`); await t.until("alice", `return boxFor(s, s.current).rows.length > 0`);
    await t.ev("alice", `const c = s.current, m = boxFor(s, c).rows.at(-1); await togglePin(s, m); for (let i = 0; i < 30; i++) await sendEvent(s, c, { k: "msg", t: "word " + i }); await sendEvent(s, c, { k: "msg", t: "Thanks, found it", re: m.id });
      const all = s.conn.history.bind(s.conn); s.conn.history = async (room, q = {}) => { const r = await all(room, q), l = r.slice(-8); return q.beforeId ? r : Array.from({ length: 200 }, (_, i) => l[i % l.length]); };`);
    const forget = () => t.ev("alice", `s.msgs.delete(s.current); await loadChannel(s, s.current); renderLog(); $("log").scrollTop = 1e6; return boxFor(s, s.current).rows.length`);
    const there = `const m = [...document.querySelectorAll("#log .msg")].find((x) => /under the pot/.test(x.innerText) && !/Thanks/.test(x.innerText)), r = m && m.getBoundingClientRect(), l = $("log").getBoundingClientRect(); return !!r && r.top >= l.top && r.bottom <= l.bottom`;
    t.ok("only the newest are loaded", (await forget()) === 8 && !(await t.ev("alice", there)));
    await p.locator("#log .reply-line").last().click(); t.ok("a click on the words that were answered goes there", await t.until("alice", there), await t.text("alice", "#toast"));
    await forget(); await t.ev("alice", "pinsMenu()"); const said = await t.text("alice", "#mfPanel .pn-body"); t.ok("the list of pins doesn't say that there are none", !/Nothing pinned yet/.test(said) && /Look further back/.test(said), said);
    await t.click("alice", "#mfPanel .srch-more button").catch(() => {}); t.ok("further back it is in the list", await t.until("alice", `return /under the pot/.test($("mfPanel").innerText)`), await t.text("alice", "#mfPanel .pn-body"));
  },
  "a view-once picture isn't lost by a double click, a click on it or a key that is held": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice");
    const card = async () => { await photo(t, "bob", true); const c = p.locator("#log .vof-card:not(.opened)"); await c.waitFor(); await t.wait(350); return c; };
    const middle = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; }, there = () => t.ev("alice", `return !!document.querySelector("#viewer img")`);
    const at = await middle(await card()); await p.mouse.click(...at); await t.wait(550); await p.mouse.click(...at); await t.wait(150);
    t.ok("a slow double click on the card", await there());
    await t.wait(500); await p.mouse.click(...(await middle(p.locator("#viewer img")))); await t.wait(150); t.ok("a click on the picture", await there());
    await p.mouse.click(20, 20); t.ok("a click beside it closes it", await t.until("alice", `return !$("viewer")`, 1500));
    await (await card()).focus(); await p.keyboard.down("Enter"); await t.wait(350); await p.keyboard.down("Enter"); await p.keyboard.up("Enter"); await t.wait(150);
    t.ok("Enter, held on the card", await there());
  },
  "a picture over the whole screen has the keys, and gives them back": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), at = () => t.ev("alice", `const a = document.activeElement; return a.getAttribute("aria-label") || a.title || a.innerText.trim() || a.id || a.tagName`);
    await photo(t, "alice"); const small = p.locator("#log .files .img"); await small.waitFor(); await t.wait(200);
    await small.focus(); await p.keyboard.press("Enter"); await t.until("alice", `return $("viewer")`);
    t.ok("it says what it is", await t.ev("alice", `const v = $("viewer"); return v.getAttribute("role") === "dialog" && v.getAttribute("aria-label") === "holiday.png" && v.contains(document.activeElement)`));
    const went = []; for (let i = 0; i < 3; i++) { await p.keyboard.press("Tab"); went.push(await at()); } t.ok("Tab goes round in it", went.join() === "Save,Close,Save", went);
    await p.keyboard.press("Escape"); t.ok("the keys are where they were", (await t.ev("alice", `return !$("viewer")`)) && (await at()) === "holiday.png", await at());
  },
};

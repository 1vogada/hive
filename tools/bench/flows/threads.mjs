// the thread beside the chat: its box, its ⋯ menu; what a message is in one line (a reply, a list); who gets rung

const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const says = async (t, who, text) => { await run(t, who, `sendOptimistic(s, { chId: s.current }, { k: "msg", t: ${JSON.stringify(text)} }); return 0`); return t.until(who, `const m = boxFor(s, s.current).rows.at(-1); return m && !m.local && m.t === ${JSON.stringify(text)} && m.id`); };
// a thread of Alice's in the open channel, and who opens it
const thread = async (t, ...who) => {
  const ref = await says(t, "alice", "about the trip");
  await run(t, "alice", `await sendEvent(s, s.current, { k: "thread", id: "thr111111111", ref: ${JSON.stringify(ref)}, name: "The trip" }); return 0`);
  for (const w of who) { await t.until(w, `return !!(s.thr && s.thr.byId.get("thr111111111"))`); await run(t, w, `await openThread(s, "thr111111111"); return 0`); await t.wait(200); }
};
// the thread's box as it is on the screen: can something be written, what does the strip say instead, its buttons
const BOX = `const seen = (id) => $(id).getClientRects().length > 0; return { box: seen("tComposer"), strip: seen("tClosed") ? $("tClosed").querySelector("span").innerText.trim() : "", open: seen("tReopen"), rules: seen("tRules"), tag: seen("threadClosedTag") ? $("threadClosedTag").textContent : "" }`;
const box = (t, who, want) => t.until(who, `const b = await (async () => { ${BOX} })(); return (${want}) && b`, 4000);
const now = (t, who) => run(t, who, BOX);
const rows = (t, who) => t.text(who, ".mn .mn-i .mn-t");
const more = async (t, who) => { await t.click(who, "#threadMore"); await t.wait(120); return rows(t, who); };

export const cases = {
  "a thread's box locks and unlocks with the chat's": async (t) => {
    await t.server({ people: ["bob"] }); await thread(t, "bob");
    t.ok("open at first", (await now(t, "bob")).box);
    await (await t.page("bob")).locator("#tText").fill("half a sentence");
    await run(t, "alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: Date.now() + 36e5 }); return 0`);
    const out = await box(t, "bob", "!b.box");
    t.ok("timed out: no box, the strip says until when", out && /^You're timed out until /.test(out.strip) && !out.open && !out.rules, out || await now(t, "bob"));
    const no = await run(t, "bob", `try { await sendWords(BOX.thread.d, "hello?"); return "sent"; } catch (e) { return e.message; }`);
    t.ok("nothing goes out around it", /^You're timed out/.test(no), no);
    t.ok("nor a voice message, nor a picture of a whiteboard", await run(t, "bob", `return voiceTarget("thread") === null && !!postNo(s, curThread(), curThread().chId)`));
    await run(t, "alice", `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: 0 }); return 0`);
    const back = await box(t, "bob", "b.box");
    t.ok("lifted: the box is back, with what stood in it", !!back && (await t.p.bob.locator("#tText").inputValue()) === "half a sentence", [back, await t.p.bob.locator("#tText").inputValue()]);
    await run(t, "alice", `await sendGov(s, { k: "channel-perms", id: s.current, t: "r", tid: "everyone", a: 0, d: P.SEND }); return 0`);
    const shut = await box(t, "bob", "!b.box");
    t.ok("nobody may write in its channel: the same in the thread", shut && /permission/.test(shut.strip), shut || await now(t, "bob"));
    t.ok("its owner still may", (await now(t, "alice")).tag === "");
  },
  "a thread, and rules that aren't accepted yet": async (t) => {
    await t.server({ people: ["bob"] }); await thread(t, "bob");
    await run(t, "bob", `store.del("hive-welcomed"); return 0`);
    await run(t, "alice", `await sendGov(s, { k: "welcome", on: true, rules: "Be kind", roles: [] }); return 0`);
    await t.until("bob", `return s.g.welcome.on`); await t.wait(300);
    if (!(await run(t, "bob", `return needsWelcome(s)`))) return t.ok("someone who was here before isn't asked", (await now(t, "bob")).box);
    const w = await box(t, "bob", "!b.box");
    t.ok("the strip says so, with a button to them", w && /server rules/.test(w.strip) && w.rules && !w.open, w || await now(t, "bob"));
  },
  "the ⋯ on top of a thread": async (t) => {
    await t.server({ people: ["bob"] }); await thread(t, "alice", "bob");
    const l = await more(t, "alice");
    t.ok("everything about it, and not the ✕ beside it once more", l.join() === "Rename,Close thread,Copy link,Copy name", l);
    t.ok("the button says that its menu is open", (await t.p.alice.locator("#threadMore").getAttribute("aria-expanded")) === "true");
    await t.click("alice", ".mn .mn-i", "Close thread");
    const shut = await box(t, "bob", "!b.box");
    t.ok("closed for the others too", shut && shut.strip === "This thread is closed" && shut.tag === "closed" && !shut.open, shut || await now(t, "bob"));
    const own = await now(t, "alice"), again = await more(t, "alice");
    t.ok("Alice may still write in it (she manages it), and open it again", own.box && own.tag === "closed" && again.includes("Reopen thread"), [own, again]);
    await t.click("alice", ".mn .mn-i", "Reopen thread");
    t.ok("open again", !!(await box(t, "bob", "b.box")));
    const b = await more(t, "bob");
    t.ok("Bob may only copy", b.join() === "Copy link,Copy name", b);
    await t.p.bob.keyboard.press("Escape"); await t.wait(400);
    const after = await run(t, "bob", `return { menu: !!document.querySelector(".mn"), thread: !!curThread(), focus: document.activeElement.id }`);
    t.ok("Escape: the menu is gone, the thread stays, the button has the focus", !after.menu && after.thread && after.focus === "threadMore", after);
  },
  "a file for a thread, where files aren't allowed": async (t) => {
    await t.server({ people: ["bob"] }); await thread(t, "bob");
    await run(t, "alice", 'await sendGov(s, { k: "channel-perms", id: s.current, t: "r", tid: "everyone", a: 0, d: P.ATTACH }); return 0'); await t.until("bob", "return !iCan(s, P.ATTACH, s.current)");
    await run(t, "bob", 'await addFiles([new File(["hello"], "a.txt", { type: "text/plain" })], $("tText")); return 0');
    await t.p.bob.locator("#tText").fill("look at this"); await t.p.bob.keyboard.press("Enter"); await t.wait(200);
    const now = await run(t, "bob", 'return [BOX.thread.d.files.length, $("tText").value, curThread().box.rows.length, $("toast").innerText.trim()]');
    t.ok("it says so, and the words and the file stay in the box", now[0] === 1 && now[1] === "look at this" && now[2] === 0 && /permission to attach files/.test(now[3]), now);
  },
  "what waits for a thread that has a slowmode, or is closed meanwhile": async (t) => {
    await t.server({ people: ["bob"] }); await thread(t, "bob");
    const off = (on) => run(t, "bob", on ? 'store.set("hive-offline-demo", "1"); return 0' : 'store.del("hive-offline-demo"); obFlush(s); return 0'), write = async (...l) => { for (const w of l) await run(t, "bob", `await sendWords(BOX.thread.d, ${JSON.stringify(w)}); return 0`); };
    const waits = () => t.text("bob", "#threadLog .local-status"), here = (list) => t.until("alice", `const l = s.thr.byId.get("thr111111111").box.rows.filter((m) => m.n === "Bob").map((m) => m.t).join(); return l === ${JSON.stringify(list)}`, 4000);
    await off(true); await write("one", "two");
    await run(t, "alice", 'await sendGov(s, { k: "channel-settings", id: s.current, tslow: 5 }); return 0'); await t.until("bob", "return chanOf(s.g, s.current).tslow === 5"); await off(false);
    t.ok("a slowmode for threads: the second one waits its turn", (await here("one")) === true && (await t.until("bob", 'return /^Waiting its turn/.test((document.querySelector("#threadLog .local-status") || {}).innerText || "")', 3000)) === true, await waits());
    await run(t, "alice", 'setThreadClosed(s, s.thr.byId.get("thr111111111"), true); return 0'); await t.until("bob", 'return !!s.thr.byId.get("thr111111111").closed'); await off(false);
    const no = await t.until("bob", 'const x = document.querySelector("#threadLog .local-status"); return !!x && /^Couldn.t send: this thread is closed/i.test(x.innerText) && x.innerText', 4000);
    t.ok("closed: nothing goes in after that, and it says why", !!no && (await here("one")) === true, [no, await waits()]);
    for (let i = t.errors.length; i--;) if (/Failed to fetch/.test(t.errors[i])) t.errors.splice(i, 1); // (no internet: the case's own doing)
  },
  "a message in one line: a spoiler stays hidden, code comes without its fences": async (t) => {
    await t.server({ people: [] });
    const spoiler = await says(t, "alice", "In the end ||he dies||, sadly"), code = await says(t, "alice", "Look:\n```js\nconst x = 1;\n```");
    const line = async (id, i) => { await run(t, "alice", `sendOptimistic(s, { chId: s.current }, { k: "msg", t: "answer ${i}", re: ${JSON.stringify(id)} }); return 0`); await t.wait(300); return (await t.text("alice", "#log .reply-line")).at(-1) || ""; };
    const a = await line(spoiler, 1), b = await line(code, 2);
    t.ok("over an answer", /In the end ▒▒▒, sadly/.test(a) && !/dies/.test(a), a);
    t.ok("code", /Look: const x = 1;/.test(b) && !b.includes("`") && !/\bjs\b/.test(b), b);
    await run(t, "alice", `await togglePin(s, boxFor(s, s.current).byId.get(${JSON.stringify(spoiler)})); return 0`); await t.wait(300);
    const sys = (await t.text("alice", "#log .sys")).at(-1) || "";
    t.ok("nor in the line that says it was pinned", !/dies/.test(sys), sys);
  },
  "reading further up: what happens above it doesn't move it, in the chat, in a thread and in the chat beside": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"); await p.setViewportSize({ width: 1500, height: 760 }); await thread(t, "bob");
    const CH = (n) => `const id = chan("${n}").id, box = boxFor(s, id), send = (m) => sendEvent(s, id, m);`, TH = `const th = s.thr.byId.get("thr111111111"), box = th.box, send = (m) => sendThreadEvent(s, th, m);`;
    for (const [what, log, its, open] of [["the chat", "log", CH("general"), ""], ["a thread", "threadLog", TH, `await openThread(s, "thr111111111");`], ["the chat beside", "splitLog", CH("design"), `closeThread(); openSplit(s, chan("design").id);`]]) {
      await run(t, "alice", `${open} ${its} for (let i = 1; i <= 60; i++) await send({ k: "msg", t: "no " + i }); return 0`); await run(t, "bob", `await loadChannel(s, chan("design").id); return 0`); await t.until("bob", `${its} return box.rows.some((m) => m.t === "no 60")`);
      await p.evaluate((l) => { const x = document.getElementById(l); x.scrollTop = x.scrollHeight - 1300; }, log); await t.wait(250);
      // (the first message whose words begin on the screen, and how far down)
      const see = () => p.evaluate((l) => { const x = document.getElementById(l), top = x.getBoundingClientRect().top, e = [...x.querySelectorAll(":scope > .msg .text")].find((e) => e.getBoundingClientRect().top >= top); return [e.innerText.trim(), Math.round(e.getBoundingClientRect().top - top)]; }, log), was = await see(), moved = [];
      const after = async (name) => { await t.wait(350); const now = await see(); if (now[0] !== was[0] || Math.abs(now[1] - was[1]) > 2) moved.push([name, ...now]); }, no = (n) => `box.rows.find((m) => m.t === "no ${n}")`;
      await run(t, "bob", `${its} await react(s, ${no(5)}, "👍"); return 0`); await after("a reaction");
      await run(t, "alice", `${its} await send({ k: "del", ref: ${no(6)}.id }); return 0`); await after("one is deleted");
      await run(t, "bob", `${its} await send({ k: "msg", t: "an answer", re: ${no(7)}.id }); return 0`); await after("somebody writes");
      await run(t, "alice", `${its} await send({ k: "del", ref: ${no(7)}.id }); return 0`); await after("one that was answered is deleted");
      t.ok(what, Number(was[0].slice(3)) > 12 && !moved.length, [was, ...moved]);
    }
  },
  "a new post and a forwarded message ring devices where Hive is closed": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `PUSH.pub = "a key"; await sendGov(s, { k: "channel", id: "forumchan001", name: "ideas", type: "forum" }); return 0`);
    await t.until("alice", `return !!s.channels.get("forumchan001")`);
    const id = await says(t, "alice", "take this along");
    const rung = () => run(t, "alice", `return (window.hivePushed || []).length`), n0 = await rung();
    await run(t, "alice", `await openChannel(s, "forumchan001"); return 0`); await t.click("alice", "#newPost");
    await t.p.alice.locator("dialog[open] input").first().fill("A better door"); await t.p.alice.locator("dialog[open] textarea").first().fill("It squeaks.");
    await t.click("alice", "dialog[open] .dlg-foot .primary");
    await t.until("alice", `return threadsIn(s, "forumchan001").length === 1`); await t.wait(200);
    const n1 = await rung();
    t.ok("a post rings once", n1 === n0 + 1, [n0, n1]);
    await run(t, "alice", `await openChannel(s, chan("general").id); forwardFlow(s, boxFor(s, s.current).byId.get(${JSON.stringify(id)})); return 0`);
    await t.click("alice", "#dlgForward .ls-o", "design"); await t.click("alice", "#dlgForwardOk"); await t.wait(500);
    t.ok("a forwarded message too", (await rung()) === n1 + 1, [n1, await rung()]);
  },
};

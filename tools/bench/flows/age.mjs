// an age-restricted channel before one has clicked Continue there (src/channels/age-warning.js): what is written in it shows nowhere,
// and what one was on the way to comes after Continue. Bob is the one who hasn't clicked it
import { open } from "../env.mjs";

const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const OK = (group) => `store.set("hive-nsfw-ok-" + s.id + "-${group ? "" : "adults000001"}", "1")`, TH = "thr1111111111111";
// #adults with one of everything in it, and PEPPER in all of its words. All of it for Bob
const adults = async (t) => {
  await t.server({ people: ["bob"] });
  await run(t, "alice", `await sendGov(s, { k: "channel", id: "adults000001", name: "adults" }); await sendGov(s, { k: "channel-settings", id: "adults000001", nsfw: true }); ${OK()}; return 0`);
  await t.until("bob", `return !!chan("adults") && nsfwBlocked(s, chan("adults"))`);
  await run(t, "bob", `window.__told = []; window.Notification = class { constructor(title, o) { __told.push(title + " | " + (o.body || "")); } close() {} }; Notification.permission = "granted"; S.swReg = null; window.away0 = away; return 0`);
  await run(t, "alice", `const c = "adults000001", b = uid("Bob"), say = async (p) => { await sendEvent(s, c, { k: "msg", ...p }); return boxFor(s, c).rows.at(-1); };
    const m = await say({ t: "PEPPER for @Bob" }); await togglePin(s, m);
    await sendEvent(s, c, { k: "thread", id: "${TH}", ref: m.id, name: "PEPPER thread" }); await sendThreadEvent(s, s.thr.byId.get("${TH}"), { k: "msg", t: "PEPPER in it for @Bob" });
    const l = await say({ t: "PEPPER list", cl: { t: "PEPPER list", i: ["PEPPER item"], open: true } }); await sendEvent(s, c, { k: "check", ref: l.id, i: "0", as: { u: b, d: dayStr(1) } });
    await say({ t: "PEPPER night", evt: { t: "PEPPER night", at: Date.now() + 1728e5, w: "PEPPER place" }, poll: { q: "PEPPER night", a: ["Coming", "Maybe", "Can't come"], multi: false, end: null } }); return 0`);
  await t.until("bob", `return s.unread.get("adults000001") >= 3 && myTasks().length === 1`);
};
const all = async (t, sel) => (await t.text("bob", sel)).join(" | ");
const warned = async (t) => /18 or older/.test(await all(t, "#log"));
const inside = (t) => run(t, "bob", `return [s.unread.get("adults000001") || 0, !!readAt("adults000001")]`);

export const cases = {
  "before Continue its words are nowhere": async (t) => {
    await adults(t); const p = t.p.bob, toast = await run(t, "bob", `return $("toast").innerText`), hidden = (x) => !/PEPPER/i.test(x);
    t.ok("a task for me: the line at the bottom only says where", /gave you a task in Bench › #adults/.test(toast) && hidden(toast), toast);
    await run(t, "bob", `const box = boxFor(s, "adults000001"), th = s.thr.byId.get("${TH}"); alertFor(s, "adults000001", box.rows[0]); alertFor(s, "adults000001", th.box.rows[0], th); return 0`);
    const told = await t.until("bob", `return __told.length >= 2 && __told`);
    t.ok("notifications: who and where, not what, nor the thread's name", told.length >= 2 && told.some((x) => /🧵 a thread/.test(x)) && told.every((x) => hidden(x) && /Alice/.test(x) && /#adults/.test(x) && /Age-restricted/.test(x)), told);
    for (const [name, code, n] of [["Inbox", "openInbox()", 2], ["My tasks", "openTasks()", 1], ["the calendar", "openCalendar()", 2]]) {
      await run(t, "bob", `${code}; return 0`); await t.wait(500); const said = await all(t, "#mfPanel");
      t.ok(`${name}: it is on the list, without its words`, hidden(said) && (said.match(/Age-restricted: open the channel to read it/g) || []).length === n && /Bench › #adults/.test(said), said);
    }
    await run(t, "bob", `openTasks(); return 0`); await t.wait(200);
    t.ok("a task I can't read can't be ticked off either", await p.locator("#mfPanel .task-item input").first().isDisabled());
    await run(t, "bob", `openSearchPanel("pepper"); return 0`); await t.wait(600); const found = await all(t, "#mfPanel");
    t.ok("search finds nothing in it, and says why", /Nothing found/.test(found) && /Not searched: #adults\. It is age-restricted/.test(found), found);
    await run(t, "bob", `closePanel(); quickSwitcher(); return 0`); await p.keyboard.type("~pepper"); await t.wait(200);
    t.ok("Ctrl+K doesn't know its threads", /Nothing found/.test(await all(t, "#dlgQuick")), await all(t, "#dlgQuick")); await p.keyboard.press("Escape"); await p.keyboard.press("Escape");
    await run(t, "bob", `await openChannel(s, "adults000001"); return 0`);
    for (const b of ["#pinsBtn", "#threadsBtn"]) { await p.locator(b).click(); await t.wait(250); const said = await all(t, "#toast.show"); t.ok(`${b} on top of it: only what to do first, and nothing lies over Continue`, /^Click Continue first, then its (pins|threads) open$/.test(said) && !(await all(t, "#mfPanel, .mn")), [said, await all(t, "#mfPanel, .mn")]); }
    t.ok("and nothing of it counts as read by all that", (await warned(t)) && (await inside(t)).join() === "3,false", await inside(t));
  },
  "on the way to something in it: the warning first, then that": async (t) => {
    await adults(t); const p = t.p.bob, links = await run(t, "bob", `const th = s.thr.byId.get("${TH}"), m = boxFor(s, "adults000001").rows[0]; return [msgLinkUrl(s.id, "adults000001", m.id), msgLinkUrl(s.id, "adults000001", th.box.rows[0].id, th.id)]`);
    const back = () => run(t, "bob", `if (curThread()) closeThread(); closePanel(); store.del("hive-nsfw-ok-" + s.id + "-adults000001"); await openChannel(s, chan("general").id); $("toast").classList.remove("show"); return 0`);
    const there = async () => ({ warned: await warned(t), thread: await run(t, "bob", `return !!curThread()`), said: await run(t, "bob", `return $("toast").classList.contains("show") ? $("toast").innerText : ""`) }), go = async () => { await p.locator("#log button", { hasText: "Continue" }).click(); await t.wait(700); return { flash: (await t.text("bob", ".msg.flash .text")).join(), thread: await run(t, "bob", `return !!curThread()`) }; };
    for (const [name, code, flash, thread] of [["a link to a message", `jumpToLink(parseMsgLink("${links[0]}"))`, /^PEPPER for/, false], ["a link to a message in a thread", `jumpToLink(parseMsgLink("${links[1]}"))`, /^PEPPER in it/, true],
      ["its thread, from a notification", `openThreadIn(s.id, "${TH}")`, null, true]]) {
      await back(); await run(t, "bob", `${code}; return 0`); await t.wait(400); const was = await there();
      t.ok(`${name}: the warning, and no thread beside it`, was.warned && !was.thread && !was.said, was); const got = await go();
      t.ok(`${name}: after Continue it opens`, got.thread === thread && (!flash || flash.test(got.flash)), got);
    }
    await back(); await run(t, "bob", `openInbox(); return 0`); await t.wait(500); await p.locator("#mfPanel .pn-item button, #mfPanel .pn-item").first().click(); await t.wait(400); t.ok("from the Inbox: the warning, and the Inbox doesn't lie over it", (await warned(t)) && !(await all(t, "#mfPanel")), await all(t, "#mfPanel")); const got = await go();
    t.ok("and then the message", /PEPPER/.test(got.flash), got);
    // somewhere else first: the thread isn't what one is on the way to any more
    await back(); await run(t, "bob", `await openThreadIn(s.id, "${TH}"); await openChannel(s, chan("design").id); await openChannel(s, "adults000001"); return 0`); await go();
    t.ok("another channel in between: Continue opens only the channel", !(await there()).thread);
    for (const [b, what] of [["#pinsBtn", "#mfPanel"], ["#threadsBtn", ".mn"]]) { await back(); await run(t, "bob", `await openChannel(s, "adults000001"); return 0`); await p.locator(b).click(); await go(); const said = await all(t, what); t.ok(`${b}, Continue: they open`, /PEPPER/.test(said), said); await p.keyboard.press("Escape"); await t.wait(150); }
  },
  "its export, a forward out of it, a reminder and saved messages": async (t) => {
    await adults(t); const p = t.p.bob, shut = `store.del("hive-nsfw-ok-" + s.id + "-adults000001")`, hidden = (x) => !/PEPPER/i.test(x);
    await run(t, "bob", `window.__file = ""; const f = URL.createObjectURL; URL.createObjectURL = (b) => { if (b.type.startsWith("text/plain")) b.text().then((x) => { window.__file = x; }); return f(b); }; exportChannelFlow(s, "adults000001"); return 0`); await t.wait(300);
    t.ok("its export asks first", /Age-restricted channel \| #adults may contain/.test(await all(t, "dialog[open]")) && !(await p.locator("#dlgExport").isVisible()), await all(t, "dialog[open]")); await t.click("bob", "#dlgConfirmCancel"); await t.wait(300);
    t.ok("Cancel: there is none", !(await p.locator("#dlgExport").isVisible()) && (await run(t, "bob", `return nsfwBlocked(s, chan("adults"))`)));
    await run(t, "bob", `deleteChannel(s, "adults000001"); return 0`).catch(() => {}); await t.wait(200); await t.click("bob", "#dlgConfirm button", "Export the messages"); await t.wait(400); const twice = await all(t, "dialog[open]"); await t.click("bob", "#dlgConfirmOk"); await t.wait(400); await t.click("bob", "#dlgExport button", /^Export$/);
    t.ok("from the question before it is deleted: the same, and Continue goes on to it", /Age-restricted channel/.test(twice) && /PEPPER list/.test(await t.until("bob", `return window.__file`)), twice); await t.wait(600); await run(t, "bob", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); ${shut}; return 0`);
    await run(t, "alice", `const th = s.thr.byId.get("${TH}"), m = th.box.rows.at(-1); await sendEvent(s, chan("general").id, { k: "msg", t: "just hello", fw: { id: m.id, cid: "adults000001", tid: th.id, tn: th.name, ch: "adults", n: "Alice", s: s.me, at: m.at, sv: s.pid } }); return 0`); await t.until("bob", `return boxFor(s, chan("general").id).rows.some((m) => m.fw)`); await run(t, "bob", `await openChannel(s, chan("general").id); return 0`); await t.wait(200);
    t.ok("a forward out of its thread doesn't say what that is called", /#adults › a thread/.test(await all(t, "#log")) && hidden(await all(t, "#log")), await all(t, "#log"));
    await run(t, "bob", `const m = boxFor(s, "adults000001").rows[0]; await remindAt(s, m, Date.now() + 1500, false); await toggleSaved(s, s.thr.byId.get("${TH}").box.rows[0]); openSaved(); return 0`); await t.wait(500); const list = await all(t, "#mfPanel");
    t.ok("saved messages: whose and where, not what", hidden(list) && (list.match(/Age-restricted: open the channel to read it/g) || []).length === 2 && /#adults › a thread/.test(list), list);
    await p.locator("#mfPanel .pn-item").first().hover(); await p.locator("#mfPanel button[title='Remind me'], #mfPanel button[title='Change the reminder']").first().click(); await t.wait(300); t.ok("nor does the window for a reminder", hidden(await all(t, "dialog[open]")) && /Age-restricted/.test(await all(t, "dialog[open]")), await all(t, "dialog[open]")); await p.keyboard.press("Escape");
    const told = await t.until("bob", `return __told.find((x) => /Reminder/.test(x))`, 9000); t.ok("nor the reminder itself", !!told && hidden(told) && /Age-restricted/.test(told) && hidden(await run(t, "bob", `return $("toast").innerText`)), told);
  },
  "the archive of an issue channel": async (t) => {
    await adults(t); const p = t.p.bob; await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: "adults000001", issues: true }); const m = boxFor(s, "adults000001").rows[0]; await issueSet(s, m, "done"); await issueArchive(s, "adults000001", [m]); return 0`); await t.until("bob", `return issueMode(s, "adults000001")`);
    await run(t, "bob", `await openChannel(s, "adults000001"); openIssueArchive(); return 0`); await t.wait(300); t.ok("before Continue: only what to do first", !(await all(t, "#mfPanel")) && /^Click Continue first, then its archived issues open$/.test(await all(t, "#toast.show")), [await all(t, "#mfPanel"), await all(t, "#toast.show")]);
    await p.locator("#log button", { hasText: "Continue" }).click(); await t.wait(600); t.ok("then they are there", /Archived issues/.test(await all(t, "#mfPanel")) && /PEPPER/.test(await all(t, "#mfPanel")), await all(t, "#mfPanel"));
  },
  "the warning itself: its keys, Go back, and the chat beside": async (t) => {
    await adults(t); const p = t.p.bob, at = () => p.evaluate(() => (document.activeElement.innerText || "").replace(/\s+/g, " ").slice(0, 40)), here = () => run(t, "bob", `return s.channels.get(s.current).name`), shut = () => run(t, "bob", `store.del("hive-nsfw-ok-" + s.id + "-adults000001"); return 0`);
    await run(t, "bob", `await openChannel(s, chan("design").id); await openChannel(s, chan("general").id); await openChannel(s, chan("design").id); return 0`); await p.locator("#channelList li", { hasText: "adults" }).first().click(); await t.wait(200);
    const first = await at(); await p.keyboard.press("Tab"); const a = await at(); await p.keyboard.press("Tab"); const b = await at(); t.ok("Tab goes from the warning to its buttons", /^Age-restricted channel/.test(first) && a === "Go back" && b === "Continue", [first, a, b]);
    await p.locator("#log button", { hasText: "Go back" }).click(); await t.wait(200); t.ok("Go back: where one was, not the first channel", (await here()) === "design", await here());
    await run(t, "bob", `openHome(); return 0`); await t.wait(150); await run(t, "bob", `await openServer(s.id, "adults000001"); return 0`); await p.locator("#log button", { hasText: "Go back" }).click(); await t.wait(200); t.ok("from Home: Home", (await run(t, "bob", `return S.home`)) === true);
    await run(t, "bob", `await openServer(s.id, chan("general").id); return 0`); await p.setViewportSize({ width: 1500, height: 820 }); await run(t, "bob", `openSplit(s, "adults000001"); return 0`); await t.wait(300); const was = await all(t, "#splitPane"); await t.click("bob", "#splitLog button", "Open it there"); await t.wait(200); await p.locator("#log button", { hasText: "Continue" }).click(); await t.wait(500);
    const both = await run(t, "bob", `return [SP.chId === "adults000001", $("splitPane").hidden]`); t.ok("opened from the chat beside, Continue: the messages are there on both sides", /age-restricted/i.test(was) && /PEPPER/.test(await all(t, "#log")) && !/age-restricted/i.test(await all(t, "#splitPane")), [was, both, await all(t, "#splitPane")]);
    // with the keys: Ctrl+K out of the message box, and the browser's back and forward
    await run(t, "bob", `closeSplit(); return 0`); await shut(); await run(t, "bob", `await openChannel(s, chan("general").id); return 0`); await p.locator("#text").click();
    await p.keyboard.press("Control+k"); await p.keyboard.type("#adults"); await t.wait(150); await p.keyboard.press("Enter"); await t.wait(250); const k = await at(); await p.keyboard.press("Tab"); const k2 = await at();
    await p.goBack(); await t.wait(300); const back = await run(t, "bob", `return [s.channels.get(s.current).name, document.activeElement.id]`); await p.goForward(); await t.wait(300); const fwd = await at();
    t.ok("with Ctrl+K, or the browser's forward: it has the focus as well", /^Age-restricted channel/.test(k) && k2 === "Go back" && back.join() === "general,text" && /^Age-restricted channel/.test(fwd), [k, k2, back, fwd]);
    // whoever may takes the restriction off while somebody looks at the warning
    await shut(); await p.reload(); await t.until("bob", `return !!(s && s.g && s.current && chan("adults"))`, 15000); await run(t, "bob", `await openChannel(s, "adults000001"); return 0`); const up = await warned(t); await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: "adults000001", nsfw: false }); return 0`);
    t.ok("the restriction goes while one looks at it: the messages come", up && !!(await t.until("bob", `return !nsfwBlocked(s, chan("adults")) && /PEPPER for/.test($("log").innerText)`, 3000)), await all(t, "#log"));
  },
  "Esc at the warning, and Esc with a side panel open": async (t) => {
    await adults(t); const p = t.p.bob; await run(t, "bob", `await openChannel(s, "adults000001"); return 0`); await p.keyboard.press("Escape"); await t.wait(150);
    t.ok("Esc doesn't mark as read what one can't see", (await inside(t)).join() === "3,false", await inside(t));
    await run(t, "alice", `for (let i = 0; i < 3; i++) await sendEvent(s, chan("general").id, { k: "msg", t: "line " + i }); return 0`); await run(t, "bob", `await openChannel(s, chan("general").id); return 0`); await t.until("bob", `return boxFor(s, s.current).rows.length >= 3`);
    const left = () => run(t, "bob", `return s.unread.get(chan("general").id) || 0`), mark = `const m = boxFor(s, s.current).rows.at(-2); markUnreadFrom(s, m); return 0`;
    await run(t, "bob", mark); const before = await left(); await p.locator("#text").click(); await p.locator("#savedBtn").click(); await t.wait(250); await p.locator("#text").focus(); await p.keyboard.press("Escape"); await t.wait(200);
    t.ok("a side panel open, the focus in the message box: Esc closes the panel, and what I marked as unread stays it", !(await run(t, "bob", `return !!$("mfPanel")`)) && before > 0 && (await left()) === before, [before, await left()]);
    await p.keyboard.press("Escape"); await t.wait(200); t.ok("the next Esc marks the channel as read", (await left()) === 0, await left());
  },
  "it becomes age-restricted while one is in it, and Continue in another tab": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob");
    await run(t, "alice", `await sendGov(s, { k: "channel", id: "adults000001", name: "adults" }); await openChannel(s, "adults000001"); await sendEvent(s, "adults000001", { k: "msg", t: "PEPPER" }); await sendEvent(s, "adults000001", { k: "thread", id: "${TH}", ref: boxFor(s, "adults000001").rows[0].id, name: "PEPPER thread" }); await sendThreadEvent(s, s.thr.byId.get("${TH}"), { k: "msg", t: "PEPPER in it" }); ${OK()}; return 0`);
    await t.until("bob", `return !!(s.thr && s.thr.byId.get("${TH}"))`); await run(t, "bob", `await openChannel(s, "adults000001"); await openThread(s, "${TH}"); return 0`); await p.locator("#tText").click(); await p.keyboard.type("half a ");
    await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: "adults000001", nsfw: true }); return 0`); await t.until("bob", `return nsfwBlocked(s, chan("adults"))`); await t.wait(300);
    t.ok("the channel and its thread go behind the warning", (await warned(t)) && !/PEPPER/.test(await all(t, "#log, #threadPane")), await all(t, "#log, #threadPane")); await p.keyboard.type("x");
    // the same person, in a second tab
    const p2 = (await open(p.context(), p.url().split("?")[0], "bob")).page, ev2 = (code) => p2.evaluate((c) => __e(c), `(async () => { const s = S.servers.get("${t.srv}"); ${code} })()`);
    for (let i = 0; i < 60 && !(await ev2("return !!(s && s.g && s.current && s.channels.get('adults000001'))")); i++) await t.wait(100);
    await ev2(`for (const d of document.querySelectorAll("dialog[open]")) d.close(); await openServer(s.id, "adults000001"); return 0`); await p2.locator("#log button", { hasText: "Continue" }).click(); await t.wait(700);
    t.ok("Continue in another tab: here too, and the thread is back with what one was writing", !(await warned(t)) && /PEPPER in it/.test(await all(t, "#threadLog")) && (await p.locator("#tText").inputValue()) === "half a ", [await all(t, "#log"), await all(t, "#threadLog"), await p.locator("#tText").inputValue()]);
  },
  "it becomes age-restricted while one writes in it: the words and the files are there after Continue": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("bob"), box = (sel) => p.locator(sel).inputValue(); await p.setViewportSize({ width: 1500, height: 820 }); let n = 0;
    for (const drafts of [true, false]) for (const [where, ta, input] of [["the channel", "#text", "#fileInput"], ["its thread", "#tText", "#tFileInput"], ["the chat beside", "#splitText", "#splitFile"]]) {
      const id = "adults00000" + ++n, th = "thradults000000" + n;
      await run(t, "alice", `await sendGov(s, { k: "channel", id: "${id}", name: "adults ${n}" }); await sendEvent(s, "${id}", { k: "msg", t: "PEPPER" }); await sendEvent(s, "${id}", { k: "thread", id: "${th}", ref: boxFor(s, "${id}").rows[0].id, name: "PEPPER thread" }); return 0`); await t.until("bob", `return !!(s.thr && s.thr.byId.get("${th}"))`);
      await run(t, "bob", `prefs.chat.drafts = ${drafts}; await openChannel(s, ${ta === "#splitText" ? 'chan("general").id' : `"${id}"`}); ${ta === "#tText" ? `await openThread(s, "${th}");` : ta === "#splitText" ? `openSplit(s, "${id}");` : ""} return 0`); await t.wait(250);
      await p.locator(ta).click(); await p.keyboard.type("half a message"); await p.locator(input).setInputFiles([{ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]); await t.wait(200);
      await run(t, "alice", `await sendGov(s, { k: "channel-settings", id: "${id}", nsfw: true }); return 0`); await t.until("bob", `return nsfwBlocked(s, s.channels.get("${id}"))`); await t.wait(250);
      if (ta === "#splitText") { t.ok(`${where}: its box is gone, with the files`, !(await p.locator("#splitForm").isVisible()) && !(await p.locator("#splitTray").isVisible())); await p.locator("#splitLog button", { hasText: "Open it there" }).click(); await t.wait(250); }
      await p.locator("#log button", { hasText: "Continue" }).click(); await t.wait(500); const now = ta === "#splitText" ? "#text" : ta, tray = await t.text("bob", ta === "#tText" ? "#tTray .tray-name" : "#tray .tray-name");
      t.ok(`${where}${drafts ? "" : ", drafts off"}`, (await box(now)) === "half a message" && tray.join() === "a.txt" && (ta !== "#tText" || /PEPPER/.test(await all(t, "#threadPane"))), [await box(now), tray]);
      await run(t, "bob", `let b; while ((b = document.querySelector(".tray:not([hidden]) .tray-x"))) b.click(); $("text").value = $("tText").value = ""; if (SP.sid) closeSplit(); if (curThread()) closeThread(); return 0`);
    }
  },
  "an age-restricted group": async (t) => {
    await t.server({ people: ["bob"] }); const G = `[...S.servers.values()].find((x) => x.dm && x.dm.kind === "group")`, ids = {};
    for (const w of ["alice", "bob"]) ids[w] = await run(t, w, "return ID.uid");
    for (const [w, o] of [["alice", "bob"], ["bob", "alice"]]) await run(t, w, `const r = s.g.roster.get("${ids[o]}"); await friendAdd(r.uid, r.ek, r.name); return 0`);
    await t.until("alice", "return friendsList().length === 1"); await t.until("bob", "return friendsList().length === 1"); await run(t, "alice", `await groupCreate(["${ids.bob}"], "Trio"); return 0`); await t.until("bob", `return !!(${G} && ${G}.g && dmChan(${G}))`, 15000);
    await run(t, "alice", `const g = ${G}, c = dmChan(g); await sendGov(g, { k: "channel-settings", id: c, nsfw: true }); store.set("hive-nsfw-ok-" + g.id + "-" + c, "1"); await sendEvent(g, c, { k: "msg", t: "PEPPER" }); return 0`); await t.until("bob", `const g = ${G}; return g.unread.get(dmChan(g)) === 1`);
    await run(t, "bob", "openHome(); return 0"); await t.wait(400); const row = await all(t, "#channelList li[data-dm]");
    t.ok("Home doesn't show its last message", /Trio/.test(row) && /Age-restricted: open the group to read it/.test(row) && !/PEPPER/.test(row), row);
    await run(t, "bob", `const g = ${G}; await openServer(g.id, dmChan(g)); openSearchPanel("pepper"); return 0`); await t.wait(400); const found = await all(t, "#mfPanel"); t.ok("search says which group it left out", /Not searched: Trio\./.test(found), found);
  },
};

// the top of a channel (src/ui/top-bar.js): its buttons, the ⋯ for what has no room, the person's own order
const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
const size = async (t, w, h = 800) => { const p = await t.page("alice"); await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(120); };
// what stands there: the buttons from left to right (their ids in the list of parts, "more" is the ⋯, "light" the plugins' light),
// whether all of it is inside the bar and nothing on top of something else, which buttons are small (for a finger; tiny: for anyone),
// the name (what shows of it, all of it), the ⋯'s number
const LOOK = `const H = $("topBar"), R = H.getBoundingClientRect(), box = (e) => e.getBoundingClientRect(), seen = (e) => e.getClientRects().length > 0, more = $("dmMenuBtn"), h1 = $("chanName");
  const btns = [...$("topBtns").children].filter(seen), all = [...[...H.children].filter((e) => seen(e) && e !== $("topBtns")), ...btns], words = document.createRange(); words.selectNodeContents(h1);
  const bad = all.filter((e, i) => box(e).left < R.left - 1 || box(e).right > R.right + 1 || (i && box(e).left < box(all[i - 1]).right - 1)).map((e) => e.id || e.className);
  const under = (px) => [...H.querySelectorAll("button")].filter((e) => seen(e) && e !== h1 && (box(e).width < px || box(e).height < px)).map((e) => e.id), small = under(43.5), tiny = under(26);
  const cut = btns.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.id);
  return { ids: btns.map((e) => e.dataset.id || (e === more ? "more" : "light")).join(" "), bad, small, tiny, cut, name: Math.round(box(h1).width) - 8, whole: Math.round(box(words).width), step: H.dataset.fit,
    more: seen(more) && { n: more.lastChild.hidden ? 0 : +more.lastChild.textContent, dot: more.classList.contains("has-new"), label: more.getAttribute("aria-label") } };`;
const bar = (t) => run(t, "alice", LOOK);
const rows = (t) => t.text("alice", ".mn .mn-i .mn-t");
const more = async (t) => { await t.click("alice", "#dmMenuBtn"); await t.wait(120); return rows(t); };
const shut = async (t) => { await (await t.page("alice")).keyboard.press("Escape"); await t.wait(80); };
const mine = (t, top) => run(t, "alice", `prefs.menus.kinds.top = ${JSON.stringify(top)}; savePrefs(); topBarDraw(); await new Promise((r) => setTimeout(r, 80)); return 0`);
const ALL = "threads search pins saved tasks calendar inbox invite split members";
const LONG = "a-rather-long-channel-name-here-and-more";
// Bob writes in a thread of the open channel, or to Alice
const thread = async (t) => {
  await run(t, "alice", `await sendEvent(s, s.current, { t: "Who comes?" }); return 0`);
  const ref = await t.until("alice", `const m = boxFor(s, s.current).rows.find((x) => x.t === "Who comes?"); return m && m.id`);
  await run(t, "alice", `await sendEvent(s, s.current, { k: "thread", id: "thr111111111", ref: ${JSON.stringify(ref)}, name: "The trip" }); return 0`);
  await t.until("bob", `return !!(s.thr && s.thr.byId.get("thr111111111"))`);
};
// a plugin with a panel of its own, that runs; and it uses something of mine now (the light)
const games = async (t) => {
  await run(t, "alice", `const b = await plLoadBuiltin("games"); plReg().list["games"] = { id: "games", src: "builtin", manifest: b.man, hash: b.hash, code: b.code, granted: [...b.man.permissions], states: {}, seen: [...b.man.permissions], on: true, sendOk: false, salt: plSalt(), at: Date.now(), ver: b.man.version, files: { ...b.files } }; plSave(); plStart("games"); return 0`);
  await t.until("alice", `return PL.run.has("games") && !$("plToolbarBtn").hidden`, 10000);
};
const lit = (t) => run(t, "alice", `plUse(PL.run.get("games"), "messages:read:current"); plPrivacyDraw(); await new Promise((r) => setTimeout(r, 150)); return 0`);
// in a call in this channel, as far as the page knows (no call server: tools/bench/calls.mjs has the real ones)
const call = (t, chan) => run(t, "alice", `store.set("hive-demo-calls", "http://localhost:7999"); const h = cur(); CALL.me = { s: h, ch: ${chan}, id: "abcdefghijklmnop", at: Date.now(), muted: false, deaf: false, cam: false, screen: false, hand: false, speaks: true, state: "on", peers: new Map(), tracks: new Map(), keyed: new Set(), levels: new Map(), mic: {} }; callsDrawn(h); await new Promise((r) => setTimeout(r, 150)); return 0`);
const hangUp = (t) => run(t, "alice", `const c = CALL.me; CALL.me = null; store.del("hive-demo-calls"); callsDrawn(c.s); await new Promise((r) => setTimeout(r, 150)); return 0`);

export const cases = {
  "with room all buttons stand there, in the order they always had, and there is no ⋯": async (t) => {
    await t.server({ people: [] });
    const b = await bar(t);
    t.ok("all of them", b.ids === ALL, b.ids);
    t.ok("nothing is off the edge or on something else", !b.bad.length && !b.cut.length, [b.bad, b.cut]);
    t.ok("Invite has its word", (await t.text("alice", "#invite")).join() === "Invite", await t.text("alice", "#invite"));
    const a = await run(t, "alice", `const g = $("topBtns"), nameless = [...g.children].filter((e) => !e.hidden && !e.getAttribute("aria-label")).map((e) => e.id); return { role: g.getAttribute("role"), name: g.getAttribute("aria-label"), nameless, menus: [...g.querySelectorAll('[aria-haspopup="menu"]:not([hidden])')].map((e) => e.id), pressed: $("toggleMembers").getAttribute("aria-pressed") }`);
    t.ok("one group with a name, every button has one", a.role === "toolbar" && !!a.name && !a.nameless.length, a);
    t.ok("those that open a menu say so, the members' says that the list is there", a.menus.join() === "threadsBtn,splitBtn" && a.pressed === "true", a);
    await t.click("alice", "#toggleMembers");
    t.ok("... and that it is gone after a click", (await t.until("alice", `return $("toggleMembers").getAttribute("aria-pressed") === "false" && $("app").classList.contains("no-members")`)) === true);
  },

  "narrower and wider again: always all of it in its place, the name first, the rest in the ⋯": async (t) => {
    await t.server({ people: [] });
    // (the frames as they are painted: this observer comes after the bar's own)
    await run(t, "alice", `window.__off = []; const look = () => { ${LOOK} }; new ResizeObserver(() => { const b = look(); if (b.bad.length) window.__off.push([innerWidth, ...b.bad]); }).observe($("topBar")); return 0`);
    const odd = [], steps = [];
    for (const w of [1280, 1160, 1100, 1040, 1001, 960, 900, 860, 820, 780, 740, 700, 690, 760, 880, 1000, 1200, 1280]) {
      await size(t, w);
      const b = await bar(t), named = b.name >= Math.min(b.whole, 110) - 1, inMenu = ALL.split(" ").filter((x) => !b.ids.split(" ").includes(x));
      if (b.bad.length || b.cut.length || b.tiny.length || !named || !!b.more !== inMenu.length > 0) odd.push([w, b]);
      steps.push([w, inMenu.length]);
    }
    t.ok("at each width: nothing off the edge, the name whole, a ⋯ only when something is in it", !odd.length, odd.slice(0, 3));
    t.ok("not one frame in between was painted wrong", (await run(t, "alice", "return window.__off")).length === 0, await run(t, "alice", "return window.__off.slice(0, 5)"));
    t.ok("the narrower, the more is in the menu", steps.find((x) => x[0] === 700)[1] > steps.find((x) => x[0] === 780)[1] && steps.find((x) => x[0] === 860)[1] === 0, steps);
    t.ok("wide again it is as it was", (await bar(t)).ids === ALL, (await bar(t)).ids);
    await size(t, 720);
    const b = await bar(t), there = b.ids.split(" "), names = { threads: "Threads", search: "Search", pins: "Pinned messages", saved: "Saved messages", tasks: "My tasks", calendar: "Calendar", inbox: "Inbox", invite: "Invite people", split: "Two chats side by side", members: "Member list" };
    const want = [...ALL.split(" ").filter((x) => !there.includes(x)).map((x) => names[x]), "Customise these buttons"], got = (await more(t)).map((x) => (x === "Members" ? "Member list" : x));
    t.ok("the ⋯ has exactly what isn't up there, in the same order", want.join() === got.join(), { there, want, got });
    t.ok("what matters most is still up there", ["search", "members", "inbox"].every((x) => there.includes(x)), there);
  },

  "a short name is whole at every width: a button goes before its last letters do": async (t) => {
    await t.server({ people: [] });
    const cut = await run(t, "alice", `const H = $("topBar"), h = $("chanName"), words = document.createRange(), out = [], next = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); words.selectNodeContents(h);
      for (let w = 400; w < 760; w += 3) { H.style.width = w + "px"; await next(); const miss = words.getBoundingClientRect().width - (h.getBoundingClientRect().width - 8); if (miss > .02) out.push([w, Math.round(miss * 10) / 10]); }
      H.style.width = ""; return out`);
    t.ok("nothing of #general is missing", !cut.length, cut);
  },

  "a theme with a light or a sparkle on the names: the name stays in the middle of the bar": async (t) => {
    await t.server({ people: [] });
    for (const fx of ["fx-ta-shine", "fx-ta-spot", "fx-ta-glint"]) {
      const off = await t.ev("alice", `const html = document.documentElement.classList; html.add("fx", "fx-move", "${fx}"); const r = document.createRange(); r.selectNodeContents($("chanName")); const a = r.getBoundingClientRect(), b = $("topBar").getBoundingClientRect(); html.remove("fx", "fx-move", "${fx}"); return Math.round(Math.abs(a.top + a.bottom - b.top - b.bottom) / 2)`);
      t.ok(fx, off <= 2, `${off} px away from the middle`);
    }
  },
  "a long name gives way before the last buttons do, and gets its room before the others": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `await sendGov(s, { k: "ch-edit", id: s.current, name: "${LONG}" }).catch(() => {}); const c = curChannel(); c.name = "${LONG}"; c.topic = "What this is about"; renderHead(); return 0`);
    await t.wait(150);
    const odd = [];
    for (const w of [1280, 1100, 900, 760, 700]) { await size(t, w); const b = await bar(t); if (b.bad.length || b.name < 110 || !b.ids.includes("search")) odd.push([w, b]); }
    t.ok("at least 110 px of the name, and Search", !odd.length, odd);
  },

  "a panel and a menu opened from the ⋯ belong to it": async (t) => {
    await t.server({ people: [] });
    await size(t, 760);
    const p = await t.page("alice");
    await more(t); await t.click("alice", ".mn .mn-i", "Calendar");
    t.ok("the panel is there", (await t.until("alice", `return !!panelOf("cal")`)) === true);
    await run(t, "alice", `$("mfPanel").querySelector("button").focus(); closePanel(); return 0`);
    t.ok("closed, the focus is on the ⋯", (await run(t, "alice", "return document.activeElement.id")) === "dmMenuBtn", await run(t, "alice", "return document.activeElement.id"));
    await more(t); await t.click("alice", ".mn .mn-i", "Two chats side by side");
    await t.wait(250);
    const m = await run(t, "alice", `const m = document.querySelector(".ctx.mn:not(.leaving)"), r = m.getBoundingClientRect(), b = $("dmMenuBtn").getBoundingClientRect(); return { top: Math.round(r.top - b.bottom), right: Math.round(innerWidth - r.right), open: $("dmMenuBtn").getAttribute("aria-expanded") }`);
    t.ok("the menu of a button in there opens at the ⋯, which says that it is open", m.top >= 0 && m.top < 14 && m.right < 40 && m.open === "true", m);
    await shut(t);
    t.ok("Esc closes it, the focus is on the ⋯", (await run(t, "alice", "return [document.activeElement.id, $(\"dmMenuBtn\").getAttribute(\"aria-expanded\")].join()")) === "dmMenuBtn,false", await run(t, "alice", "return document.activeElement.id"));
    await run(t, "alice", `$("savedBtn").click(); $("tasksBtn").click(); return 0`);
    t.ok("code may click a button that is in there", (await run(t, "alice", `return !!panelOf("tasks")`)) === true);
    await run(t, "alice", "closePanel(); return 0");
    await p.keyboard.press("Control+k"); await t.wait(150); await p.keyboard.type("calendar"); await t.wait(150); await p.keyboard.press("Enter");
    t.ok("and so does the quick switcher", (await t.until("alice", `return !!panelOf("cal")`)) === true);
  },

  "what a button in the ⋯ would show stands on the ⋯ and in its menu": async (t) => {
    await t.server({ people: ["bob"] });
    await thread(t);
    await mine(t, { hide: ["threads", "inbox", "tasks"] });
    t.ok("nothing new, nothing on it", (await bar(t)).more.n === 0 && !(await bar(t)).more.dot, (await bar(t)).more);
    await run(t, "bob", `await sendThreadEvent(s, s.thr.byId.get("thr111111111"), { t: "Me!" }); return 0`);
    await t.until("alice", `return threadUnreadIn(s, s.current) > 0`); await t.wait(700);
    const b = await bar(t);
    t.ok("a new message in a thread: a dot, and it is said", b.more.dot && /something new/.test(b.more.label), b.more);
    await run(t, "bob", `await sendEvent(s, s.current, { t: "@Alice look", m: [s.g.roster.values().next().value.uid] }); await sendEvent(s, s.current, { t: "@everyone hello", ev: 1 }); return 0`);
    const n = await t.until("alice", `return topBar.all.find((e) => e.p.id === "inbox").n`);
    if (typeof n === "number") {
      const c = await bar(t);
      t.ok("a mention: its number, in place of the dot", c.more.n === n && !c.more.dot && c.more.label === `More: ${n} new`, c.more);
      await more(t);
      t.ok("and the entries have their own", (await t.text("alice", ".mn .mn-badge")).length === 2, await t.text("alice", ".mn .mn-i"));
    } else t.ok("the mention came", false, n);
  },

  "my own order, and what is only in the ⋯, also after a reload; Reset gives back Hive's own": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice");
    await run(t, "alice", `openUserSettings("menus", "", "top"); return 0`);
    await p.locator('.mnu-rows .ls-row[data-id="calendar"] .ls-act').last().click(); await t.wait(100);
    t.ok("the eye: gone from the bar at once, the row says where it is", !(await bar(t)).ids.includes("calendar") && (await t.text("alice", '.mnu-rows .ls-row[data-id="calendar"]'))[0].includes("In the ⋯ menu"), [(await bar(t)).ids, await t.text("alice", '.mnu-rows .ls-row[data-id="calendar"]')]);
    const grip = p.locator('.mnu-rows .ls-row[data-id="members"] .ls-grip').first();
    await grip.focus(); for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowUp");
    await p.locator('.mnu-rows .ls-row[data-id="search"] .ls-act').first().focus(); await t.wait(400);
    const moved = (await bar(t)).ids;
    t.ok("moved with the keys: the bar follows", moved === "threads search pins saved tasks members inbox invite split more", moved);
    t.ok("its picture in the settings too", (await run(t, "alice", `return [...document.querySelectorAll(".tb-fig:not(.phone) .tb-b:not([hidden], .tb-in)")].map((e) => e.dataset.id || "more").join(" ")`)) === moved, await run(t, "alice", `return [...document.querySelectorAll(".tb-fig:not(.phone) .tb-b:not([hidden], .tb-in)")].map((e) => e.dataset.id || "more").join(" ")`));
    await p.reload(); await t.until("alice", `return !!(s && s.g && s.current && $("topBtns").children.length > 5)`, 15000); await t.wait(400);
    t.ok("the same after a reload", (await bar(t)).ids === moved, (await bar(t)).ids);
    t.ok("Calendar is in the ⋯", (await more(t)).join() === "Calendar,Customise these buttons", await rows(t));
    await t.click("alice", ".mn .mn-i", "Customise these buttons");
    t.ok("which leads to its page", (await t.until("alice", `const h = document.querySelector("#dlgUser[open] .us-head h2"); return h && h.textContent`)) === "Top of a channel");
    await t.click("alice", "#dlgUser .us-head-b button", "Reset"); await t.wait(150);
    t.ok("Reset: Hive's own order, and nothing left in what is stored", (await bar(t)).ids === ALL && (await run(t, "alice", "return prefs.menus.kinds.top || null")) === null, (await bar(t)).ids);
  },

  "a right-click on the top of a channel": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), right = async (sel) => { await p.locator(sel).first().click({ button: "right" }); await t.wait(120); return rows(t); };
    t.ok("on a button", (await right("#tasksBtn")).join() === "Only in the ⋯ menu,Customise these buttons", await rows(t));
    await t.click("alice", ".mn .mn-i", "Only in the ⋯ menu"); await t.wait(120);
    t.ok("it goes into the ⋯", !(await bar(t)).ids.includes("tasks") && !!(await bar(t)).more, (await bar(t)).ids);
    await t.click("alice", ".toast button", "Undo"); await t.wait(120);
    t.ok("Undo: it is back in its place", (await bar(t)).ids === ALL, (await bar(t)).ids);
    await right("#tasksBtn"); await t.click("alice", ".mn .mn-i", "Only in the ⋯ menu"); await t.wait(120); await p.keyboard.press("Control+z"); await t.wait(120);
    t.ok("Ctrl+Z does the same", (await bar(t)).ids === ALL, (await bar(t)).ids);
    t.ok("on Invite: the quick ways first", (await right("#invite")).length === 5, await rows(t));
    await shut(t);
    const on = await right("#chanName");
    t.ok("on the name: the channel's own menu, with the way to the buttons at its end", on.length > 8 && on.at(-1).startsWith("Customise these buttons"), on);
  },

  "a conversation has one ⋯: its own menu, with what has no room on top of it": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `const r = [...s.g.roster.values()].find((x) => x.name === "Bob"); await dmOpenWith(r.uid, { ek: r.ek, n: "Bob" }); return 0`);
    await t.until("alice", `const x = cur(); return !!(x && x.dm && x.current)`); await t.wait(300);
    const b = await bar(t);
    t.ok("no Threads, Invite or Members between two people, one ⋯", /^(call video )?search pins saved tasks calendar inbox split more$/.test(b.ids) && !b.bad.length, b);
    t.ok("the ⋯ is the conversation's", b.more.label === "Conversation options", b.more);
    const full = await more(t);
    t.ok("with room nothing is on top of its entries", !full.some((x) => ["Saved messages", "My tasks", "Calendar", "Inbox"].includes(x)), full);
    await shut(t);
    await mine(t, { hide: ["search", "tasks", "calendar"] });
    const l = await more(t);
    t.ok("what is put away comes first; Search isn't in there twice", l[0] === "My tasks" && l[1] === "Calendar" && l.filter((x) => /^Search/.test(x)).length === 1, l.slice(0, 6));
    t.ok("the way to the settings of the buttons is in it", l.some((x) => x.startsWith("Customise these buttons")), l.slice(-3));
    await shut(t);
  },

  "a group, Home and Notes to self": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    await run(t, "alice", `const u = [uid("Bob"), uid("Carol")], eks = new Map(keyMembers(s)); for (const x of u) Object.assign(peerOf(x, true), { st: "friend", ek: eks.get(x) }); await groupCreate(u, "Weekend"); return 0`);
    await t.until("alice", `const x = cur(); return !!(x && x.dm && x.dm.kind !== "dm" && x.current)`, 10000); await t.wait(300);
    const g = await bar(t);
    t.ok("a group: with Threads and Members, without Invite", /^threads (call video )?search pins saved tasks calendar inbox split members more$/.test(g.ids) && !g.bad.length, g);
    for (const [view, name] of [["friends", "Home"], ["notes", "Notes to self"]]) {
      await run(t, "alice", `DM.view = "${view}"; openHome(); return 0`); await t.wait(250);
      const h = await bar(t);
      t.ok(`${name}: only what is about everything`, h.ids === "saved tasks calendar inbox split" && !h.bad.length, h);
    }
    await mine(t, { hide: ["saved"] });
    t.ok("Home has a ⋯ too when something is in it", (await bar(t)).ids === "tasks calendar inbox split more", (await bar(t)).ids);
    await size(t, 700);
    t.ok("back in the server they are all there again", (await run(t, "alice", `await openServer(s.id); await new Promise((r) => setTimeout(r, 200)); ${LOOK}`)).ids.startsWith("threads search"), (await bar(t)).ids);
  },

  "two chats side by side: the bar over the main one fits its half, the other one's ⋯ is about that chat": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `openSplit(s, chan("design").id); await new Promise((r) => setTimeout(r, 300)); return 0`);
    const odd = [];
    for (const w of [1280, 1160, 1040, 960]) { await size(t, w); const b = await bar(t); if (b.bad.length || b.cut.length || b.tiny.length || b.name < b.whole - 1 || !b.ids.includes("search")) odd.push([w, b]); }
    t.ok("nothing off the edge, the name whole", !odd.length, odd);
    await size(t, 1280);
    t.ok("its button says that there is one beside", (await run(t, "alice", `return topBar.all.find((e) => e.p.id === "split").b.classList.contains("on")`)) === true);
    await t.click("alice", "#splitMore"); await t.wait(150);
    const m = await run(t, "alice", `const m = document.querySelector(".ctx.mn"), r = m.getBoundingClientRect(), b = $("splitMore").getBoundingClientRect(); return { title: m.querySelector(".mn-head").innerText, name: $("splitMore").getAttribute("aria-label"), open: $("splitMore").getAttribute("aria-expanded"), right: Math.abs(Math.round(r.right - b.right)) }`);
    t.ok("the ⋯ beside: design's menu, at its button", /design/.test(m.title) && m.name === "Channel options" && m.open === "true" && m.right < 12, m);
    await shut(t);
    await run(t, "alice", `closeSplit(); return 0`);
  },

  "with the keys: one stop of Tab, the arrows move, the focus stays on the bar when its button goes away": async (t) => {
    await t.server({ people: [] });
    const p = await t.page("alice"), at = () => run(t, "alice", "return document.activeElement.id");
    await p.locator("#threadsBtn").focus();
    await p.keyboard.press("ArrowRight"); await p.keyboard.press("ArrowRight");
    t.ok("the arrows move", (await at()) === "pinsBtn", await at());
    await p.keyboard.press("End");
    t.ok("End: the last one", (await at()) === "toggleMembers", await at());
    t.ok("only one of them is a stop of Tab", (await run(t, "alice", `return [...$("topBtns").querySelectorAll("button")].filter((b) => b.getClientRects().length && b.tabIndex === 0).length`)) === 1);
    await p.locator("#splitBtn").focus(); await size(t, 760);
    t.ok("narrower: its button is in the ⋯ now, and the focus is on that", (await at()) === "dmMenuBtn", [await at(), (await bar(t)).ids]);
    await p.keyboard.press("Enter"); await t.wait(150);
    t.ok("Enter opens it, the first entry has the focus", (await run(t, "alice", `return !!document.activeElement.closest(".mn-i")`)) === true, await at());
    await size(t, 1280);
    t.ok("wide again: the menu of a ⋯ that is gone closes, the focus is on the bar", (await t.until("alice", `return !document.querySelector(".ctx.mn") && !!document.activeElement.closest("#topBtns")`)) === true, await at());
    await run(t, "alice", `s.eh = true; renderHead(); $("chanEh").focus(); return 0`); await p.keyboard.press("Tab");
    t.ok("a mark beside the name is a stop before the buttons", (await run(t, "alice", `return !!document.activeElement.closest("#topBtns")`)) === true, await at());
    await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Space");
    t.ok("Space opens what it is about, like Enter", (await t.until("alice", `const d = document.querySelector("dialog[open] .us-head h2"); return d && d.textContent`)) === "Edit history", await run(t, "alice", `return [...document.querySelectorAll("dialog[open]")].map((d) => d.id + " " + d.innerText.slice(0, 60))`));
  },

  "the light of a plugin that uses something of mine always stays, also when the plugins' button is put away": async (t) => {
    await t.server({ people: [] });
    await games(t);
    t.ok("a plugin with a panel: the plugins' button is there", (await bar(t)).ids === ALL + " plugins", (await bar(t)).ids);
    await mine(t, { hide: ["plugins", "threads", "search"] });
    await lit(t);
    const b = await bar(t);
    t.ok("put away the button is in the ⋯; the light stands in front", b.ids.startsWith("light pins") && !b.ids.includes("plugins") && !b.bad.length, b);
    const odd = [];
    for (const w of [900, 760, 700]) { await size(t, w); const x = await bar(t); if (!x.ids.startsWith("light") || x.bad.length) odd.push([w, x]); }
    t.ok("at every width", !odd.length, odd);
    await more(t); await t.click("alice", ".mn .mn-i", "Plugins"); await t.wait(150);
    t.ok("the plugins' menu opens from the ⋯", (await rows(t)).includes("Your plugins"), await rows(t));
    await shut(t);
    await run(t, "alice", `plStop("games"); plPrivacyDraw(); await new Promise((r) => setTimeout(r, 150)); return 0`);
    t.ok("stopped: the light is out", !(await bar(t)).ids.includes("light"), (await bar(t)).ids);
  },

  "with less room the light gives up its name before a button changes; a mark beside the name has its words whole or not at all": async (t) => {
    await t.server({ people: [] });
    await games(t); await mine(t, { hide: ["plugins"] });
    const at = async (w) => { await size(t, w); return run(t, "alice", `const H = $("topBar"), l = $("plPrivacyBtn"), x = $("chanEh").querySelector(".eh-txt"); return { w: ${w}, step: H.dataset.fit, light: !l || l.hidden ? "" : l.innerText.trim() || "dot", words: x.getClientRects().length > 0, cut: x.scrollWidth > x.clientWidth + 1, whole: $("chanName").scrollWidth <= $("chanName").clientWidth + 1 }`); };
    await lit(t);
    const seen = [];
    for (const w of [1500, 1420, 1380, 1340, 1300, 1260, 1220, 1180, 1140, 1100]) seen.push(await at(w));
    const say = seen.map((x) => [x.w, x.step, x.light].join(" "));
    t.ok("wide: with the plugin's name", !!seen[0].light && seen[0].light !== "dot", say);
    t.ok("then only the dot, the buttons as they were", seen.some((x) => x.light === "dot" && x.step === "0"), say);
    t.ok("never a button without its word while the light has a name", !seen.some((x) => x.light !== "dot" && x.step !== "0"), say);
    await run(t, "alice", `plStop("games"); plPrivacyDraw(); s.eh = true; renderHead(); await new Promise((r) => setTimeout(r, 150)); return 0`);
    const eh = [];
    for (const w of [1500, 1300, 1200, 1100, 1000, 860, 760, 700]) eh.push(await at(w));
    t.ok("Edit history visible: in words with room, else only its picture, never half a word", eh[0].words && !eh.at(-1).words && !eh.some((x) => x.words && x.cut) && eh.every((x) => x.whole), eh.map((x) => [x.w, x.words, x.cut, x.whole].join(" ")));
  },

  "a phone: name, Search and the ⋯, big enough for a finger, nothing cut (phone)": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); $("app").classList.remove("show-side"); return 0`);
    const odd = [];
    for (const w of [430, 390, 360, 320]) { await size(t, w, 780); const b = await bar(t); if (b.bad.length || b.small.length || b.cut.length || !b.ids.includes("search") || !b.ids.endsWith("more") || b.name < Math.min(b.whole, 84) - 1) odd.push([w, b]); }
    t.ok("from 430 to 320 px", !odd.length, odd);
    await size(t, 360, 780);
    const at = await run(t, "alice", `const r = $("chanName").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]`), hit = await run(t, "alice", `return [-20, 0, 20].map((d) => { const e = document.elementFromPoint(${at[0]}, ${at[1]} + d); return !!e && !!e.closest("h1, #chanTopic"); })`);
    await t.p.alice.touchscreen.tap(at[0], at[1] - 18); await t.wait(300);
    t.ok("the channel's name: a tap beside it counts too, and opens Channel info", hit.every(Boolean) && (await run(t, "alice", `return !!panelOf("info")`)) === true, hit);
    await run(t, "alice", "closePanel(); return 0");
    t.ok("the member count is whole", (await bar(t)).ids.includes("members") && (await t.text("alice", "#onlineCount")).join() === "2", [(await bar(t)).ids, await t.text("alice", "#onlineCount")]);
    const l = await more(t);
    t.ok("the ⋯ is a sheet with the rest", (await run(t, "alice", `return !!document.querySelector("dialog.mn-sheet[open]")`)) === true && l.includes("Saved messages") && l.includes("Invite people") && !l.includes("Two chats side by side"), l);
    await t.click("alice", ".mn .mn-i", "Saved messages"); await t.wait(300);
    t.ok("a panel from it covers the chat", (await run(t, "alice", `const p = panelOf("saved"); return !!p && Math.round(p.getBoundingClientRect().width) === innerWidth`)) === true);
    await run(t, "alice", "closePanel(); return 0");
    await run(t, "alice", `const c = curChannel(); c.name = "${LONG}"; c.topic = "What this is about, in a few more words"; renderHead(); return 0`); await t.wait(150);
    const b = await bar(t);
    t.ok("a long name: cut with a …, Search and the ⋯ stay", !b.bad.length && b.ids.includes("search") && b.ids.endsWith("more") && b.name >= 108, b);
  },

  "a call going on: the bar keeps its place, the strip is only there in another channel (phone)": async (t) => {
    await t.server({ people: ["bob"] });
    await run(t, "alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); $("app").classList.remove("show-side"); return 0`);
    await size(t, 360, 780);
    const strip = () => run(t, "alice", `const e = $("callStrip"), p = $("callPanel"); return { strip: !!e && e.getClientRects().length > 0, panel: !!p && p.getClientRects().length > 0 }`), fine = (b) => !b.bad.length && !b.small.length && !b.cut.length && b.ids.includes("search") && b.ids.endsWith("more");
    await run(t, "alice", `await sendGov(s, { k: "channel", id: rand(12), name: "lounge", type: "voice" }); await new Promise((r) => setTimeout(r, 100)); await openChannel(s, chan("lounge").id); await new Promise((r) => setTimeout(r, 200)); return 0`);
    await call(t, "h.current");
    const a = await strip(), b = await bar(t);
    t.ok("in the call's own channel: its panel, no strip, from the first moment on", a.panel && !a.strip, a);
    t.ok("... and the bar is whole", fine(b), b);
    await run(t, "alice", `await openChannel(s, chan("design").id); await new Promise((r) => setTimeout(r, 200)); return 0`);
    const c = await strip(), d = await bar(t);
    t.ok("in another channel: the strip, no panel", c.strip && !c.panel, c);
    t.ok("... and the bar is whole", fine(d), d);
    await hangUp(t);
    t.ok("hung up: no strip", !(await strip()).strip, await strip());
    await run(t, "alice", `const r = [...s.g.roster.values()].find((x) => x.name === "Bob"); await dmOpenWith(r.uid, { ek: r.ek, n: "Bob" }); return 0`);
    await t.until("alice", `const x = cur(); return !!(x && x.dm && x.current)`); await t.wait(200);
    await run(t, "alice", `Object.assign(peerOf(cur().dm.uid, true), { st: "friend" }); store.set("hive-demo-calls", "http://localhost:7999"); callsDrawn(cur()); await new Promise((r) => setTimeout(r, 200)); return 0`);
    const e = await bar(t);
    t.ok("between two people: Call stands there", e.ids.startsWith("call ") && fine(e), e);
    await call(t, "h.current");
    const f = await bar(t), l = await more(t);
    t.ok("in the call it is gone, from the ⋯ too", !/call|video/.test(f.ids) && fine(f) && !l.some((x) => /^(Call|Video call)$/.test(x)), [f, l]);
    await shut(t); await hangUp(t);
  },
};

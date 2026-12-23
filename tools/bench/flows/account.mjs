// your account and everything about you: settings between devices, your name and profile, leaving, friends, notes, the settings pages

// One account on two of the bench's people: two devices of one person (kim). Made without the slow stretching of a password
const AUTH = "ab".repeat(32);
const kim = async (t, who = ["alice", "bob"]) => {
  for (const [i, w] of who.entries()) await t.ev(w, `const r = await accountRpc("${i ? "hive_login" : "hive_signup_v2"}", { p_username: "kim", ${i ? `p_password: "${AUTH}"` : `p_auth: "${AUTH}", p_rc_auth: "${AUTH}", p_vault: null`} }); account.set(r.token, r.username); await settingsSync.load(); await settingsSync.flush();`);
};
// what the account has; and without a connection to it (the errors that belong to that are no finding)
const kept = (t, who, code) => t.ev(who, `const v = await accountRpc("hive_get", { p_token: account.token, p_key: "settings" }); return ${code};`);
const cut = (t, who) => t.ev(who, `window.__net ||= demoAccountRpc; demoAccountRpc = async () => { throw new TypeError("Failed to fetch"); };`);
const back = async (t, who) => { await t.ev(who, `demoAccountRpc = window.__net;`); calm(t); };
const calm = (t, re = /Couldn't reach the server/) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };
const again = async (t, who) => { const p = await t.page(who); await p.reload(); await p.waitForFunction(() => window.hiveGov && window.hiveChan && window.__e); await t.ev(who, `await account.booted; await settingsSync.load(); await settingsSync.flush();`); };
// Kim with a vault, so that her identity and servers follow her. The first device makes the account, a new one is an empty
// browser that signs in through the window, like anybody. (Only the slow stretching of the password is left out.)
const QUICK = `accountKeys = async (secret, salt) => { const h = async (x) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(x + secret + salt))); return { auth: hex(await h("a")), vault: await crypto.subtle.importKey("raw", await h("v"), "AES-GCM", false, ["encrypt", "decrypt"]) }; };`;
const PW = "correct horse 7", READY = () => !!(window.hiveGov && window.hiveChan && window.__e), SETTLED = `while (!S.serversLoaded || (account.token && !afterSignIn.last)) await sleep(30); await afterSignIn.last; await sleep(250);`;
const first = (t, who, user = "kim") => t.ev(who, `${QUICK} const raw = crypto.getRandomValues(new Uint8Array(32)), pk = await pwKeys("${user}", "${PW}"), rk = await rcKeys("${user}", "ABCD"), r = await accountRpc("hive_signup_v2", { p_username: "${user}", p_auth: pk.auth, p_rc_auth: rk.auth, p_vault: await wrapVault(raw, pk.vault, rk.vault) }); account.set(r.token, r.username); await idVault.open(raw); await afterSignIn(); await serverSync.sync();`);
const empty = async (t, who) => { const a = await t.page("alice"), p = t.p[who] = await a.context().newPage(); p.setDefaultTimeout(6000); await p.goto(a.url().replace("demo=alice", "demo=" + who)); await p.waitForFunction(READY); await t.ev(who, `await sleep(200);`); return p; };
const signIn = async (t, who) => {
  const p = await t.page(who);
  await t.ev(who, `${QUICK} accountDialog("signin");`);
  await p.fill("#dlgAccount input[name=username]", "kim"); await p.fill("#dlgAccount input[name=password]", PW);
  const load = p.waitForEvent("load"); await p.click("#dlgAccountOk"); await load; await p.waitForFunction(READY); await t.ev(who, SETTLED);
};
// what people see of her in a server, and what one of her devices has
const seen = (t, who, id = null) => t.ev(who, `const v = ${id ? `S.servers.get("${id}")` : "s"}, r = v.g.roster.get(window.__kim) || {}; return { name: r.name, about: r.about, pr: r.pr, av: (r.av || {}).p || "", sav: (r.sav || {}).p || "", left: !!r.left };`);
const has = (t, who, id = null) => t.ev(who, `const v = ${id ? `S.servers.get("${id}")` : "s"}, p = myProfile(v); return { name: S.name, about: p.about, pr: p.pr, av: (p.av || {}).p || "", sav: (p.sav || {}).p || "", left: false };`);
const posts = (t, who, id = null) => t.ev(who, `const v = ${id ? `S.servers.get("${id}")` : "s"}; return v.metaLog.filter((e) => e.ver.uid === window.__kim && /^(member|profile|leave)$/.test(e.m.k)).length;`);
// what only happens later on that person's page, also over a reload: the server keys (window.__late), or reading a server at the start (window.__blind)
const LATER = `window.__e = (c) => eval(c);\nlearnKey = ((was) => async (...a) => !window.__late && was(...a))(learnKey);\nreadMeta = ((was) => async (s, live) => { if (!live && window.__blind) throw new TypeError("Failed to fetch"); return was(s, live); })(readMeta);\n`;
const later = async (p, flag) => {
  await p.addInitScript((f) => { window[f] = true; }, flag);
  await p.route(/\/app\.js(\?.*)?$/, async (r) => { const res = await r.fetch(), t = await res.text(), i = t.lastIndexOf("main();"); r.fulfill({ response: res, body: t.slice(0, i) + LATER + t.slice(i) }); });
};
// someone types in the profile's form and saves it (the same form as in the window and in Settings)
const typed = async (t, who, label, text) => {
  const r = await t.ev(who, `const ed = profileEditor(), i = [...ed.el.querySelectorAll(".fm-field")].find((x) => x.textContent.startsWith("${label}")).querySelector("input, textarea"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event("input", { bubbles: true })); await ed.save(); await sleep(400);`);
  if (r) throw new Error(r);
};
// whose entry seen, has and posts are about: the first one's
const mark = async (t, ...who) => { const uid = await t.ev(who[0], "return ID.uid"); for (const w of who) await t.ev(w, `window.__kim = "${uid}"`); };
// Hive starts again there
const anew = async (t, who) => { const p = await t.page(who); await p.reload(); await p.waitForFunction(READY); await t.ev(who, SETTLED); };
// The Hive from before 23 December 2026. OLD: what its sign-in on a new device said in every server. older: that person's device ran it
// until now: it has the notes of what it last posted in each server, and starts with today's Hive
const OLD = `{ k: "profile", name: "kim", about: "", pr: "", av: null, bn: null, ac: null, sav: null, bot: false, tz: null, bd: null, ns: null, ek: ID.ek }`;
const older = async (t, who, before = "", posted = "S.name, myProfile(v)") => { await t.ev(who, `for (const v of S.servers.values()) { const [name, prof] = [${posted}]; store.set("hive-roster-name-" + v.id + "-" + ID.uid, name); store.set("hive-roster-prof-" + v.id + "-" + ID.uid, canon(prof)); v.leaving = true; } ${before} store.del("hive-roster-mine");`); await anew(t, who); await mark(t, who); };
// a line that takes its time, both ways; leaving through the window
const SLOW = `for (const v of S.servers.values()) { const send = v.conn.send; v.conn.send = async (...a) => { await sleep(60); const r = await send(...a); await sleep(60); return r; }; }`;
const quit = async (t, who, words = "Leave server") => { await t.ev(who, words === "Leave server" ? "leaveFlow(s); await sleep(50);" : "groupLeave(s); await sleep(50);"); await t.click(who, "dialog[open] button", words); };
// Hive open in a second tab of that person's browser, once it has the server
const tab = async (t, who, id = t.srv) => { const p = await t.p[who].context().newPage(); await p.goto(t.p[who].url()); await p.waitForFunction(READY); for (let i = 0; i < 60 && !(await p.evaluate((v) => __e(`!!(S.servers.get("${v}") || {}).ready`), id)); i++) await t.wait(100); await t.wait(300); return p; };
// what an open tab saves sooner or later; whose it is, and the servers it has
const other = async (p) => { await p.waitForFunction(READY); await p.waitForTimeout(300); return p.evaluate(() => __e(`(() => { saveServers(); savePrefs(); stashDraft("main"); return account.user + "|" + [...S.servers.values()].map((v) => v.name).join(); })()`)); };
const befriend = (t, who) => t.ev(who, `const r = [...s.g.roster.values()].find((x) => x.name === "Alice"); await friendAdd(r.uid, r.ek, r.name); return r.uid;`);
const gone = (t, who, id = t.srv) => t.until(who, `return !S.servers.has("${id}")`);
const IMG = (n) => `({ p: "${"0123456789abcdef"[n].repeat(64)}/${"abcdefgh"}${n}", iv: "${"i".repeat(16)}", k: "${"k".repeat(43)}" })`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const SRV = "a".repeat(64), MINE = `({ theme: v.theme, words: v.prefs.keywords, dm: v.prefs.dmFrom })`, NOW = `return { theme: S.theme, words: prefs.keywords, dm: prefs.dmFrom };`;

export const cases = {
  "settings: a mute and a status that end on a device that just woke up": async (t) => {
    await kim(t);
    await t.ev("alice", `setLevel("s", "${SRV}", "mentions"); setLevel("s", "${SRV}", "none", 0.03); setCustom({ t: "Lunch", e: "", until: Date.now() + 1800 }); await settingsSync.flush();`);
    await t.ev("bob", `await settingsSync.load();`);
    await t.ev("bob", `setTheme("forest"); setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await settingsSync.flush();`);
    const want = { theme: "forest", words: ["pizza"], dm: "none" };
    await t.wait(1900);
    await cut(t, "alice"); await t.ev("alice", `refreshStatus(); endMutes();`); await t.wait(200); await back(t, "alice");
    t.ok("nothing ends without a connection", await t.ev("alice", `return !!prefs.notif.u["s-${SRV}"]`), await t.ev("alice", `return prefs.notif`));
    await t.ev("alice", `refreshStatus(); endMutes(); await new Promise((r) => setTimeout(r, 400)); await settingsSync.flush();`);
    const v = await kept(t, "alice", MINE);
    t.ok("what the other device changed is still on the account", same(v, want), v);
    t.ok("and here now", same(await t.ev("alice", NOW), want), await t.ev("alice", NOW));
    const e = await kept(t, "alice", `{ s: v.prefs.notif.s["${SRV}"], u: v.prefs.notif.u, custom: v.prefs.custom && v.prefs.custom.until > Date.now() }`);
    t.ok("both have ended, the mute with the level from before", e.s === "mentions" && same(e.u, {}) && !e.custom && await t.ev("alice", `return !prefs.custom && !muted.server("${SRV}")`), e);
  },
  "settings: a change made without a connection, in a tab that stays open": async (t) => {
    await kim(t);
    await cut(t, "alice"); await t.ev("alice", `setTheme("paper"); await settingsSync.flush();`);
    t.ok("it says that it isn't saved", /not saved to your account/i.test(await t.ev("alice", `return $("toast").textContent`)), await t.ev("alice", `return $("toast").textContent`));
    await t.ev("bob", `setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await settingsSync.flush();`);
    await back(t, "alice"); await t.ev("alice", `setLook("font", 18); await settingsSync.flush();`);
    const v = await kept(t, "alice", `{ ...${MINE}, font: v.prefs.look.font }`), want = { theme: "paper", words: ["pizza"], dm: "none", font: 18 };
    t.ok("both devices' changes are on the account", same(v, want), v);
    t.ok("and here", same(await t.ev("alice", NOW), { theme: "paper", words: ["pizza"], dm: "none" }), await t.ev("alice", NOW));
    t.ok("nothing waits any more", !(await t.ev("alice", `return store.get("hive-settings-wait")`)));
    await t.ev("bob", `await settingsSync.load();`);
    t.ok("the other device gets them", same(await t.ev("bob", NOW), { theme: "paper", words: ["pizza"], dm: "none" }), await t.ev("bob", NOW));
  },
  "settings: one click without a connection, then a restart": async (t) => {
    await kim(t);
    await t.ev("bob", `setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await settingsSync.flush();`);
    await cut(t, "alice"); await t.ev("alice", `setTheme("paper"); await settingsSync.flush();`); calm(t);
    await again(t, "alice");
    const want = { theme: "paper", words: ["pizza"], dm: "none" }, v = await kept(t, "alice", MINE);
    t.ok("the click counts, the other device's changes stay", same(v, want) && same(await t.ev("alice", NOW), want), [v, await t.ev("alice", NOW)]);
  },
  "settings: a device whose clock is a day ahead": async (t) => {
    await kim(t);
    await cut(t, "alice"); await t.ev("alice", `const now = Date.now; Date.now = () => now() + 864e5; try { setTheme("paper"); await settingsSync.flush(); } finally { Date.now = now; }`); calm(t);
    await t.ev("bob", `setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await settingsSync.flush();`);
    await again(t, "alice");
    const want = { theme: "paper", words: ["pizza"], dm: "none" }, v = await kept(t, "alice", MINE);
    t.ok("its old settings don't win", same(v, want) && same(await t.ev("alice", NOW), want), [v, await t.ev("alice", NOW)]);
  },
  "settings: a reload right after a change": async (t) => {
    await kim(t, ["alice"]);
    await t.ev("alice", `settingsSync.flush = () => Promise.resolve(); setTheme("paper"); setLevel("c", "chan1", "mentions");`);
    await again(t, "alice");
    const v = await kept(t, "alice", `[v.theme, v.prefs.notif.c.chan1]`);
    t.ok("it is here and on the account", same(v, ["paper", "mentions"]) && same(await t.ev("alice", `return [S.theme, prefs.notif.c.chan1]`), v), v);
  },
  "settings: an older Hive on another device": async (t) => {
    await kim(t, ["alice"]);
    await t.ev("alice", `prefs.quiet.on = true; prefs.quiet.from = "21:00"; prefs.keys = { quick: "Mod+J" }; saveCustomTheme(themeNew("dark")); await settingsSync.flush();`);
    // it saves everything it knows, and it knows neither quiet hours nor shortcuts nor custom themes
    await t.ev("alice", `const v = await accountRpc("hive_get", { p_token: account.token, p_key: "settings" }); for (const k of ["themes", "bg", ...NEWER_PREFS]) if (k !== "dmFrom") delete v.prefs[k]; v.prefs.dmFrom = "none"; v.theme = "forest"; await accountRpc("hive_set", { p_token: account.token, p_key: "settings", p_value: { ...v, at: Date.now() } }); await settingsSync.load();`);
    const here = `[S.theme, prefs.dmFrom, prefs.quiet.on, prefs.quiet.from, prefs.keys.quick, prefs.themes.length]`, want = ["forest", "none", true, "21:00", "Mod+J", 1], got = await t.ev("alice", `return ${here}`);
    t.ok("its changes come in, what it doesn't know stays", same(got, want), got);
    await t.ev("alice", `setLook("font", 18); await settingsSync.flush();`);
    const v = await kept(t, "alice", `[v.theme, v.prefs.dmFrom, v.prefs.quiet && v.prefs.quiet.on, v.prefs.quiet && v.prefs.quiet.from, (v.prefs.keys || {}).quick, (v.prefs.themes || []).length]`);
    t.ok("and the next change here puts it back on the account", same(v, want), v);
  },
  "settings: What's new put away here, and then an older Hive saves": async (t) => {
    await kim(t, ["alice"]);
    // (the older one's What's new ends with what it brought itself)
    await t.ev("alice", `prefs.news = ["old-one"]; savePrefs(); newsBar(); await settingsSync.flush();`);
    const bar = () => t.ev("alice", `return !!$("newsBar")`), before = await bar();
    await t.click("alice", "#newsBar .icon-btn"); await t.ev("alice", `await settingsSync.flush();`);
    await t.ev("alice", `const v = await accountRpc("hive_get", { p_token: account.token, p_key: "settings" }); v.prefs.news = ["old-one", "from-elsewhere"]; v.prefs.dmFrom = "none"; await accountRpc("hive_set", { p_token: account.token, p_key: "settings", p_value: { ...v, at: Date.now() } }); await settingsSync.load();`);
    t.ok("it doesn't come back", before && !(await bar()), [before, await bar()]);
    t.ok("what the older one changed is here", same(await t.ev("alice", `return [prefs.dmFrom, prefs.news.includes("from-elsewhere")]`), ["none", true]));
  },
  "settings: signing in, out, and as somebody else": async (t) => {
    await kim(t, ["alice"]);
    await t.ev("alice", `setTheme("forest"); setKeywords(["pizza"]); await settingsSync.flush();`);
    await t.ev("bob", `setTheme("paper"); setKeywords(["bob's"]);`); // (nobody signed in here yet)
    await t.ev("bob", `const r = await accountRpc("hive_login", { p_username: "kim", p_password: "${AUTH}" }); account.set(r.token, r.username); await settingsSync.load(); await settingsSync.flush();`);
    t.ok("the account's settings come in over the ones here", same(await t.ev("bob", NOW), { theme: "forest", words: ["pizza"], dm: "servers" }) && same(await kept(t, "alice", MINE), { theme: "forest", words: ["pizza"], dm: "servers" }), await t.ev("bob", NOW));
    await cut(t, "bob"); await t.ev("bob", `prefs.dmFrom = "none"; savePrefs(); await settingsSync.flush(); account.clear();`); await back(t, "bob");
    await t.ev("bob", `const r = await accountRpc("hive_login", { p_username: "kim", p_password: "${AUTH}" }); account.set(r.token, r.username); await settingsSync.load();`);
    t.ok("what couldn't be saved before signing out is saved after signing in again", (await kept(t, "alice", MINE)).dm === "none", await kept(t, "alice", MINE));
    await t.ev("bob", `account.clear(); const r = await accountRpc("hive_signup_v2", { p_username: "lee", p_auth: "${AUTH}", p_rc_auth: "${AUTH}", p_vault: null }); account.set(r.token, r.username); await settingsSync.load(); await settingsSync.flush();`);
    const lee = await kept(t, "bob", MINE);
    t.ok("somebody else starts with their own", same(lee, { theme: "system", words: [], dm: "servers" }) && same(await t.ev("bob", NOW), lee), lee);
    t.ok("and nothing of theirs gets to the first one", same(await kept(t, "alice", MINE), { theme: "forest", words: ["pizza"], dm: "none" }), await kept(t, "alice", MINE));
  },
  "settings: two tabs of one browser": async (t) => {
    await kim(t, ["alice"]);
    const p = await t.p.alice.context().newPage(); await p.goto(t.p.alice.url()); await p.waitForFunction(() => window.hiveGov && window.hiveChan && window.__e);
    const two = (code) => p.evaluate((c) => __e(`(async () => { ${c} })()`), code);
    await two(`await account.booted; await settingsSync.load();`);
    await t.ev("alice", `setLevel("c", "a", "none"); await settingsSync.flush();`); await two(`await settingsSync.load();`);
    await t.ev("alice", `setLevel("c", "a", "mentions"); await settingsSync.flush();`);
    await two(`setTheme("forest"); await settingsSync.flush();`);
    const v = await kept(t, "alice", `[v.theme, v.prefs.notif.c.a]`);
    t.ok("one tab's change doesn't undo the other's", same(v, ["forest", "mentions"]), v);
    const now = await two(`return [S.theme, channelOverride("a"), store.get("hive-settings-wait")];`);
    t.ok("and both show the same", same(now, ["forest", "mentions", null]), now);
  },
  "settings: two tabs of one browser, without an account": async (t) => {
    await t.server({ people: [] });
    const p = await tab(t, "alice"), two = (code) => p.evaluate((c) => __e(`(async () => { ${c} })()`), code), all = `return [S.theme, prefs.dmFrom, prefs.keywords.join(), prefs.themes.map((x) => x.name).join(), S.sound]`;
    await two(`prefs.dmFrom = "none"; savePrefs(); saveCustomTheme({ ...themeNew("dark"), name: "Mine" });`); await t.wait(150);
    await t.ev("alice", `setKeywords(["pizza"]); S.sound = false; store.set("hive-sound", "0"); setTheme("forest");`); await t.wait(150);
    const want = ["forest", "none", "pizza", "Mine", false], got = [await t.ev("alice", all), await two(all)];
    t.ok("both have what was changed in either", same(got, [want, want]), got);
    await t.ev("alice", `window.__n = 0; const set = store.set; store.set = function (...a) { window.__n++; return set.apply(this, a); };`); await two(`prefs.dmFrom = "friends"; savePrefs();`); await t.wait(300);
    t.ok("and taking it over writes nothing", (await t.ev("alice", `return [prefs.dmFrom, window.__n]`)).join() === "friends,0", await t.ev("alice", `return [prefs.dmFrom, window.__n]`));
    await p.close(); await anew(t, "alice");
    t.ok("also after a restart", same(await t.ev("alice", all), ["forest", "friends", "pizza", "Mine", false]), await t.ev("alice", all));
  },
  "settings: a folder and a theme made on each of two open devices": async (t) => {
    await t.server({ people: [] }); await t.page("bob"); await kim(t);
    const mine = (name) => `saveCustomTheme({ ...themeNew("dark"), name: "${name}" });`, sees = `return [prefs.folders.map((f) => f.name + (f.open ? " open" : "")).sort().join(), prefs.themes.map((x) => x.name).sort().join()]`;
    await t.ev("alice", `prefs.folders = [{ id: "old", name: "Old", color: "#5865f2", open: false, ids: [s.id] }]; savePrefs(); renderRail(); await settingsSync.flush();`); await t.ev("bob", `await settingsSync.load();`);
    await t.ev("bob", `prefs.folders[0].name = "Older"; prefs.folders.push({ id: "work", name: "Work", color: "#3ba55d", open: true, ids: ["${"b".repeat(64)}"] }); savePrefs(); ${mine("From there")} await settingsSync.flush();`);
    // here only a folder is opened, and a theme made
    await t.click("alice", "#rail .folder-btn"); await t.ev("alice", `${mine("From here")} await settingsSync.flush();`);
    const want = ["Older open,Work open", "From here,From there"], got = await t.ev("alice", sees);
    t.ok("all of it is here", same(got, want), got);
    const acc = await kept(t, "alice", `[v.prefs.folders.map((f) => f.name + (f.open ? " open" : "")).sort().join(), v.prefs.themes.map((x) => x.name).sort().join()]`);
    t.ok("and on the account", same(acc, want), acc);
  },
  "saved messages, reminders and favourite GIFs: two devices that are both open": async (t) => {
    await t.server({ people: ["bob"] }); await kim(t);
    for (const who of ["alice", "bob"]) await t.ev(who, `await savedMsgs.load(); await gifFavs.load();`);
    for (const x of ["one", "two", "three"]) await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "${x}" })`);
    await t.until("bob", `return boxFor(s, s.current).rows.some((m) => m.t === "three")`);
    const turn = (who, x, rem) => t.ev(who, `const m = boxFor(s, s.current).rows.find((r) => r.t === "${x}"); ${rem ? `await remindAt(s, m, Date.now() + 36e5, false)` : "await toggleSaved(s, m, false)"}; await savedMsgs.flush();`);
    const words = `.map((x) => boxFor(s, s.current).byId.get(x.id).t + (x.rem ? " (reminder)" : "")).sort().join(", ")`;
    const list = () => t.ev("alice", `return (await accountRpc("hive_get", { p_token: account.token, p_key: "saved" }))${words}`);
    await turn("alice", "one", true); await turn("bob", "two");
    t.ok("what one saves doesn't take away what the other saved", (await list()) === "one (reminder), two", await list());
    t.ok("and the other one has both now", (await t.ev("bob", `return savedMsgs.items${words}`)) === "one (reminder), two", await t.ev("bob", `return savedMsgs.items${words}`));
    await turn("bob", "one"); await turn("alice", "three");
    t.ok("what was taken out stays out", (await list()) === "three, two", await list());
    // a reminder that was set there rings here, on a Hive that has been open all the time
    for (const who of ["alice", "bob"]) await t.ev(who, `await idVault.open(new Uint8Array(32).fill(7)); await devicesCheck(true); await savedMsgs.load(); return 0`);
    await t.ev("bob", `window.__told = []; const was = toast; toast = (x, o) => { if (/Reminder/.test(x)) window.__told.push(x.split(": ").pop()); return was(x, o); }; return 0`);
    await t.ev("alice", `await remindAt(s, boxFor(s, s.current).rows.find((r) => r.t === "three"), Date.now() + 5000, false); await savedMsgs.flush(); clearTimeout(remTimer); return 0`);
    t.ok("the list of devices, which is looked at every five minutes, says that there is something new", await t.until("bob", `await devicesCheck(true); return savedMsgs.items.some((x) => x.rem)`, 4800)); await t.until("bob", `return window.__told.length`, 5000);
    t.ok("a reminder from another device rings here too", (await t.ev("bob", `return window.__told.join()`)) === "three", await t.ev("bob", `return window.__told.join()`));
    await t.ev("bob", `await savedMsgs.flush(); return 0`); await t.ev("alice", `await savedMsgs.load(); return 0`); t.ok("and the other one knows that it did", await t.ev("alice", `return savedMsgs.items.some((x) => x.remFired)`));
    const star = (who, x) => t.ev(who, `gifFavs.toggle({ url: "https://media.giphy.com/media/${x}/giphy.gif" }); await gifFavs.flush();`);
    const gifs = () => t.ev("alice", `return (await accountRpc("hive_get", { p_token: account.token, p_key: "gif_favs" })).map((f) => f.url.split("/")[4]).sort().join()`);
    await star("alice", "aa"); await star("bob", "bb"); await star("alice", "cc");
    t.ok("the same for GIFs", (await gifs()) === "aa,bb,cc", await gifs());
    await star("alice", "aa"); await star("bob", "dd");
    t.ok("and one that was taken out stays out", (await gifs()) === "bb,cc,dd", await gifs());
  },
  "a reminder set on one device rings on the other: 300 saved messages, and Hive there in the background": async (t) => {
    const clock = (await t.page("dave")).context().clock; await clock.install(); // (for the pages that are opened after it: their time can be run on)
    const on = async (min) => { for (let i = 0; i < min; i++) { await clock.fastForward(60e3); await t.wait(25); } await t.wait(150); };
    await t.server({ people: ["bob"] }); await kim(t);
    for (const who of ["alice", "bob"]) await t.ev(who, `await idVault.open(new Uint8Array(32).fill(7)); await savedMsgs.load(); await devicesCheck(true); return 0`);
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "bring the tent" }); const x = await seal(s.key, "hive/saved/" + s.id, { n: "Bob", t: "a message", cn: "general", tn: "" });
      savedMsgs.items = Array.from({ length: 290 }, (_, i) => ({ sv: s.id, ch: s.current, id: String(5000 + i), at: new Date().toISOString(), ts: Date.now() - i, ...x })); savedMsgs.save(); await savedMsgs.flush(); return 0`);
    await t.ev("bob", `await savedMsgs.load(); Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      window.__told = []; const was = toast; toast = (x, o) => { if (/Reminder/.test(x)) window.__told.push(x.split(": ").pop()); return was(x, o); };
      window.__asked = {}; const rpc = demoAccountRpc; demoAccountRpc = (fn, a) => { const k = fn + (a.p_key ? " " + a.p_key : ""); window.__asked[k] = (window.__asked[k] || 0) + 1; return rpc(fn, a); }; return 0`);
    const asked = () => t.ev("bob", `const a = window.__asked; window.__asked = {}; return [a.hive_devices, a["hive_get saved"] || 0]`);
    await on(60); const quiet = await asked(); t.ok("an hour without a change: the list of devices every ten minutes, the saved messages not at all", quiet[0] >= 5 && quiet[0] <= 7 && quiet[1] === 0, quiet);
    await t.ev("alice", `await toggleSaved(s, boxFor(s, s.current).rows.at(-1), false); await savedMsgs.flush(); return 0`); await on(15); const only = await asked();
    t.ok("nor when something is only saved", only[1] === 0, only);
    await t.ev("alice", `await remindAt(s, boxFor(s, s.current).rows.at(-1), Date.now() + 20 * 6e4); await savedMsgs.flush(); return 0`); await on(12);
    const got = [...await asked(), await t.ev("bob", `return savedMsgs.items.some((x) => x.rem)`)]; t.ok("a reminder is there after ten, with one look", got[1] === 1 && got[2], got);
    await on(10); t.ok("and rings", (await t.ev("bob", `return window.__told.join()`)) === "bring the tent", await t.ev("bob", `return window.__told`));
  },
  "saved messages in two tabs, without an account": async (t) => {
    await t.server({ people: [] });
    for (const x of ["one", "two"]) await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "${x}" })`);
    const p = await tab(t, "alice"), two = (code) => p.evaluate((c) => __e(`(async () => { ${c} })()`), code), save = (x) => `await toggleSaved(s, boxFor(s, s.current).rows.find((r) => r.t === "${x}"), false); await savedMsgs.flush();`;
    for (let i = 0; i < 40 && !(await two(`const s = cur(); return !!s && !!s.current && boxFor(s, s.current).rows.some((r) => r.t === "two")`)); i++) await t.wait(100);
    await t.ev("alice", `await savedMsgs.load();`); await two(`await savedMsgs.load();`);
    await t.ev("alice", save("one")); await two(`const s = cur(); ${save("two")}`);
    const n = await t.ev("alice", `return store.json("hive-saved", []).length`);
    t.ok("both are kept", n === 2, n);
  },
  "settings: another change while one is being saved": async (t) => {
    await kim(t, ["alice"]);
    await t.ev("alice", `setTheme("forest"); const p = settingsSync.flush(); await new Promise((r) => setTimeout(r, 180)); setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await p; await settingsSync.flush();`);
    const v = await kept(t, "alice", MINE);
    t.ok("both are kept", same(v, { theme: "forest", words: ["pizza"], dm: "none" }) && !(await t.ev("alice", `return store.get("hive-settings-wait")`)), v);
  },
  "profile: signing in on a new device changes nothing for anybody": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", pr: "she/her", av: ${IMG(1)}, per: [{ srv: s, nick: "", sav: ${IMG(2)} }] }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); const was = await seen(t, "bob"), n = await posts(t, "bob");
    await empty(t, "dave"); await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`);
    t.ok("the others see the same", same(await seen(t, "bob"), was) && was.name === "Kim the Great" && !!was.av && !!was.sav, [was, await seen(t, "bob")]);
    t.ok("nothing was posted", (await posts(t, "bob")) === n, [n, await posts(t, "bob")]);
    t.ok("the new device has it all", same(await has(t, "dave"), was), await has(t, "dave"));
  },
  "profile: servers that say different things about you": async (t) => {
    await t.server({ people: ["bob"] }); const bench = t.srv;
    const two = await t.ev("alice", `await createServer("Attic"); await sleep(50); const v = [...S.servers.values()].pop(); await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(300); return v.id;`);
    const uid = await t.ev("alice", "return ID.uid"); await t.ev("alice", `window.__kim = "${uid}"`);
    await t.ev("alice", `await sendMeta(S.servers.get("${bench}"), { k: "profile", name: "Kim Now", ...myProfile(s), about: "And beans", sav: ${IMG(3)} });`); // (from a device that isn't in the Attic)
    await first(t, "alice"); const was = [await seen(t, "alice", bench), await seen(t, "alice", two)], n = [await posts(t, "alice", bench), await posts(t, "alice", two)];
    await empty(t, "dave"); await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`);
    t.ok("each still says what it said", same([await seen(t, "dave", bench), await seen(t, "dave", two)], was) && same([await posts(t, "dave", bench), await posts(t, "dave", two)], n), [was, await seen(t, "dave", bench), await seen(t, "dave", two)]);
    t.ok("the new device has the newest, and the picture for one server only there", same([await has(t, "dave", bench), await has(t, "dave", two)], [{ ...was[0] }, { ...was[0], sav: "" }]), [await has(t, "dave", bench), await has(t, "dave", two)]);
  },
  "profile: an account of her own": async (t) => {
    await t.page("alice"); const p = await empty(t, "dave");
    await t.ev("dave", `${QUICK} accountDialog("signup");`);
    await p.fill("#dlgAccount input[name=username]", "kim"); for (const [i, x] of (await p.locator("#dlgAccount input[name=new-password]").all()).entries()) await x.fill(PW + (i ? "" : ""));
    await p.click("#dlgAccountOk"); await p.click("#dlgAccount label:has(#accSaved)"); await p.click("#dlgAccountOk"); await t.ev("dave", SETTLED);
    t.ok("her username is her name", (await t.ev("dave", "return S.name")) === "kim", await t.ev("dave", "return S.name"));
    const r = await t.ev("dave", `await createServer("Garden"); await sleep(100); const v = [...S.servers.values()].pop(); return v.g.roster.get(v.me).name;`);
    t.ok("and in her first server", r === "kim", r);
    await t.ev("dave", `setName("Kim"); await sleep(300);`); const v = await t.ev("dave", `const v = [...S.servers.values()].pop(); return v.g.roster.get(v.me).name;`);
    t.ok("until she types another one", v === "Kim", v);
  },
  "profile: cleared on one device, cleared for good": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim", about: "I grow tomatoes", pr: "she/her", av: ${IMG(1)} }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); await empty(t, "dave"); await signIn(t, "dave");
    await t.ev("dave", `await saveProfile({ name: "Kim", about: "", pr: "", av: null, bn: null, ac: null }); await sleep(400);`);
    const none = { name: "Kim", about: "", pr: "", av: "", sav: "", left: false }, n = await posts(t, "bob");
    t.ok("the others see nothing of it any more", same(await seen(t, "bob"), none), await seen(t, "bob"));
    await anew(t, "alice"); await anew(t, "dave");
    t.ok("also not after both devices started again", same(await seen(t, "bob"), none) && (await posts(t, "bob")) === n, [await seen(t, "bob"), n, await posts(t, "bob")]);
    t.ok("and it is gone on both", same([await has(t, "alice"), await has(t, "dave")], [none, none]), [await has(t, "alice"), await has(t, "dave")]);
  },
  "profile: all of it cleared at once, under the account's own name": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "alice", "bob");
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)}, per: [{ srv: s, nick: "", sav: ${IMG(2)} }] }); await sleep(300);`);
    await first(t, "alice"); await empty(t, "dave"); await signIn(t, "dave"); await mark(t, "alice", "dave");
    // (that is also what an older Hive says when it signs in on a new device: OLD)
    await t.ev("dave", `await saveProfile({ name: "kim", about: "", pr: "", av: null, bn: null, ac: null, per: [{ srv: s, nick: "", sav: null }] }); await sleep(600);`);
    const none = { name: "kim", about: "", pr: "", av: "", sav: "", left: false }, n = await posts(t, "bob");
    t.ok("her other device follows", same([await seen(t, "bob"), await has(t, "alice"), await has(t, "dave")], [none, none, none]), [await seen(t, "bob"), await has(t, "alice"), await has(t, "dave")]);
    await anew(t, "alice"); await anew(t, "dave");
    t.ok("and nothing comes back", same([await seen(t, "bob"), await has(t, "alice"), await has(t, "dave")], [none, none, none]) && (await posts(t, "bob")) === n, [await seen(t, "bob"), await has(t, "alice"), await has(t, "dave"), n, await posts(t, "bob")]);
  },
  "profile: changed on two devices, the last change counts": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim", about: "one" }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); await empty(t, "dave"); await signIn(t, "dave");
    await t.ev("dave", `await saveProfile({ ...profileLocal(), name: "Kimberly", about: "two", per: [{ srv: s, nick: "", sav: ${IMG(4)} }] }); await sleep(300);`);
    const n = await posts(t, "bob"); await t.ev("bob", `await sendMeta(s, { k: "profile", name: "Bobby" });`); await t.wait(400); // (any news from the server makes every device look again)
    const v = await seen(t, "bob");
    t.ok("both show it, and neither posts it back", same([v.name, v.about], ["Kimberly", "two"]) && (await posts(t, "bob")) === n && (await has(t, "alice")).name === "Kimberly", [v, await has(t, "alice"), n, await posts(t, "bob")]);
    await t.ev("alice", `const ed = profileEditor(); ed.name.value = "Kim"; ed.name.dispatchEvent(new Event("input", { bubbles: true })); await ed.save(); await sleep(400);`);
    const w = await seen(t, "bob");
    t.ok("the first device can go back to the old name", w.name === "Kim", w);
    t.ok("the picture for this server, from the other device, is still there", !!w.sav && w.about === "two", w);
  },
  "profile: a device that was used without an account before": async (t) => {
    await t.server({ people: ["bob"] }); const bench = t.srv;
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); const was = await seen(t, "bob"), n = await posts(t, "bob");
    const attic = await t.ev("dave", `await createServer("Attic"); const v = [...S.servers.values()].pop(); await saveProfile({ ...profileLocal(), name: "Kimmy", about: "old", pr: "they/them" }); await sleep(200); return v.id;`);
    await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`); await t.wait(300);
    t.ok("the others see the same as before", same(await seen(t, "bob"), was) && (await posts(t, "bob")) === n, [was, await seen(t, "bob")]);
    t.ok("the device shows her account's name and profile", same(await has(t, "dave", bench), was), await has(t, "dave", bench));
    const a = await t.ev("dave", `const v = S.servers.get("${attic}"), r = v.g.roster.get(ID.uid) || {}; return { name: r.name, about: r.about, ek: r.ek === ID.ek, owner: v.g.owner === ID.uid };`);
    t.ok("in the server she made there, too", same(a, { name: "Kim the Great", about: "I grow tomatoes", ek: true, owner: true }), a);
  },
  "profile: a server whose key comes later than the rest": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(200); await rotateKey(s); await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow beans" }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); const was = await seen(t, "bob"), n = await posts(t, "bob");
    const p = await empty(t, "dave"); await later(p, "__late"); await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`);
    const now = await t.ev("dave", "return [S.name, profileLocal().about, locked(s)]");
    t.ok("she is who she was in what can be read already", same(now, ["Kim the Great", "I grow beans", true]) && (await posts(t, "bob")) === n, now);
    await t.ev("dave", `window.__late = false; protRescan(s); await rosterSync(s); await sleep(300);`);
    t.ok("and with the key, nothing is posted over it", was.about === "I grow beans" && same(await seen(t, "bob"), was) && (await posts(t, "bob")) === n && same(await has(t, "dave"), was), [was, await seen(t, "bob"), await has(t, "dave"), n, await posts(t, "bob")]);
  },
  "profile: a name typed on a new device before it knows anything": async (t) => {
    await t.server({ protect: true, people: ["bob"] });
    await t.ev("alice", `await rotateKey(s); await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); const was = await seen(t, "bob");
    const p = await empty(t, "dave"); await later(p, "__late"); await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`);
    await typed(t, "dave", "Display name", "Kimberly");
    await t.ev("dave", `window.__late = false; protRescan(s); await rosterSync(s); await sleep(300);`);
    t.ok("is her name, and the rest of her profile stays", was.about === "I grow tomatoes" && same(await seen(t, "bob"), { ...was, name: "Kimberly" }) && same(await has(t, "dave"), { ...was, name: "Kimberly" }), [was, await seen(t, "bob"), await has(t, "dave")]);
  },
  "profile: a new device while a server can't be read": async (t) => {
    await t.server({ people: ["bob"] });
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(300);`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await first(t, "alice"); const was = await seen(t, "bob"), n = await posts(t, "bob");
    const p = await empty(t, "dave"); await later(p, "__blind"); await signIn(t, "dave"); await t.ev("dave", `window.__kim = "${uid}"`);
    await t.ev("bob", `await sendMeta(s, { k: "profile", name: "Bobby" });`); await t.wait(500); calm(t, /Failed to fetch/); // (the first thing this device hears of the server)
    t.ok("nothing is posted that it can't know", same(await seen(t, "bob"), was) && (await posts(t, "bob")) === n, [await seen(t, "bob"), n, await posts(t, "bob")]);
    await t.ev("dave", `await catchUp(s); await sleep(300);`);
    t.ok("and once it can be read, she is who she was", same(await has(t, "dave"), was) && (await posts(t, "bob")) === n, [await has(t, "dave"), n, await posts(t, "bob")]);
  },
  "profile: a server of her account that she isn't in the member list of": async (t) => {
    await t.server({ people: ["bob"] });
    // (joined on her first device without internet: nobody has heard of her there yet. It is the first one a new device opens)
    const two = await t.ev("bob", `await createServer("Attic"); await sleep(50); const v = [...S.servers.values()].pop(); return { id: v.id, secret: v.secret };`);
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)} }); await sleep(300); const sync = rosterSync; rosterSync = async () => {}; await addServer("${two.secret}", "Attic", 5); rosterSync = sync; S.order.reverse(); saveServers();`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await t.ev("alice", `rosterSync = async () => {};`); await first(t, "alice"); const was = await seen(t, "bob", t.srv);
    await empty(t, "dave"); await signIn(t, "dave");
    t.ok("a new device adds her under the name and with the profile that her other servers know", (await posts(t, "bob", two.id)) === 1 && same(await seen(t, "bob", two.id), was) && same(await seen(t, "bob", t.srv), was), [was, await posts(t, "bob", two.id), await seen(t, "bob", two.id)]);
  },
  "profile: the form begins with the newest, wherever that is": async (t) => {
    await t.server({ people: ["bob"] }); const bench = t.srv;
    const two = await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim", about: "old" }); await sleep(100); await createServer("Attic"); await sleep(50); const v = [...S.servers.values()].pop(); await openServer("${bench}"); return v.id;`);
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await t.ev("alice", `await sendMeta(S.servers.get("${two}"), { k: "profile", name: "Kim Now", ...myProfile(s), about: "new" }); await sleep(200);`); // (another device of hers, that isn't in the open server)
    await typed(t, "alice", "Pronouns", "she/her");
    const v = [await seen(t, "alice", bench), await seen(t, "alice", two)].map((x) => [x.name, x.about, x.pr]);
    t.ok("and only what was typed changes", same(v, [["Kim Now", "new", "she/her"], ["Kim Now", "new", "she/her"]]), v);
    await t.ev("alice", `const ed = profileEditor(), type = async (x) => { ed.name.value = x; ed.name.dispatchEvent(new Event("input", { bubbles: true })); await ed.save(); await sleep(150); }; await type("Kim Then"); await type("Kim Now");`);
    t.ok("saved twice in the same form, back to the first name", (await seen(t, "alice", two)).name === "Kim Now" && (await has(t, "alice", two)).name === "Kim Now", await seen(t, "alice", two));
  },
  "profile: changed without internet": async (t) => {
    await t.server({ people: ["bob"] });
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await t.ev("alice", `store.set("hive-offline-demo", "1"); setName("Kimberly"); await sleep(200); store.del("hive-offline-demo");`); calm(t, /Failed to fetch/);
    const n = await posts(t, "bob"); await t.ev("alice", `connStatus(s, "SUBSCRIBED"); await sleep(400);`);
    t.ok("goes out when the connection is back", (await seen(t, "bob")).name === "Kimberly" && (await posts(t, "bob")) === n + 1, [await seen(t, "bob"), n, await posts(t, "bob")]);
  },
  "profile: a new name with Hive open in two tabs": async (t) => {
    await t.server({ people: ["bob"] });
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    const p = await t.p.alice.context().newPage(); await p.goto(t.p.alice.url()); await p.waitForFunction(READY); await t.wait(500);
    await t.ev("alice", `setName("Kimberly"); await sleep(500);`); await t.ev("bob", `await sendMeta(s, { k: "profile", name: "Bobby" });`); await t.wait(600);
    const v = await seen(t, "bob"), n = await posts(t, "bob"), two = await p.evaluate(() => __e("S.name"));
    t.ok("the other tab doesn't put the old one back", v.name === "Kimberly" && two === "Kimberly", [v, n, two]);
  },
  "profile: a new device with an older Hive took it away, and then the first one is updated": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "alice", "bob");
    await t.ev("alice", `await saveProfile({ ...profileLocal(), name: "Kim the Great", about: "I grow tomatoes", av: ${IMG(1)}, per: [{ srv: s, nick: "", sav: ${IMG(2)} }] }); await sleep(200);`);
    await first(t, "alice"); const was = await seen(t, "bob");
    await older(t, "alice", `await sendMeta(s, ${OLD}); await sleep(100);`);
    t.ok("her name, profile and pictures are still there", same(await has(t, "alice"), was), [was, await has(t, "alice")]);
    t.ok("and everybody sees them again", same(await seen(t, "bob"), was), await seen(t, "bob"));
    const n = await posts(t, "bob"); await t.ev("alice", `await sendMeta(s, ${OLD}); await sleep(400);`);
    t.ok("also when one with an older Hive says it once more", same(await seen(t, "bob"), was) && same(await has(t, "alice"), was) && (await posts(t, "bob")) === n + 2, [await seen(t, "bob"), n, await posts(t, "bob")]);
    await t.ev("alice", `await saveProfile({ name: "kim", about: "", pr: "", av: null, bn: null, ac: null, per: [{ srv: s, nick: "", sav: null }] }); await sleep(300);`); await anew(t, "alice");
    t.ok("and she can still clear it herself", same(await seen(t, "bob"), { name: "kim", about: "", pr: "", av: "", sav: "", left: false }), await seen(t, "bob"));
  },
  "profile: changed right before the update, and not posted yet": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "alice", "bob"); const bench = t.srv;
    const two = await t.ev("alice", `await createServer("Attic"); await sleep(50); await saveProfile({ ...profileLocal(), name: "Kim", about: "one" }); await sleep(250); return [...S.servers.values()].pop().id;`);
    const n = [await posts(t, "alice", bench), await posts(t, "alice", two)], now = (v) => [v.name, v.about], rows = async () => [await posts(t, "alice", bench), await posts(t, "alice", two)];
    await older(t, "alice"); t.ok("the update itself posts nothing", same(await rows(), n), [n, await rows()]);
    await older(t, "alice", `store.set("hive-name", "Kimberly"); profileKeep({ ...profileLocal(), about: "two" });`);
    t.ok("goes out into every server", same([now(await has(t, "alice")), now(await seen(t, "alice", bench)), now(await seen(t, "alice", two))], [["Kimberly", "two"], ["Kimberly", "two"], ["Kimberly", "two"]]) && same(await rows(), n.map((x) => x + 1)), [await has(t, "alice"), await rows()]);
    // (the Attic got the next change, the first server didn't)
    await t.ev("alice", `await sendMeta(S.servers.get("${two}"), { k: "profile", name: "Kim K", ...myProfile(s) });`);
    await older(t, "alice", `store.set("hive-name", "Kim K");`, `v.id === "${two}" ? "Kim K" : "Kimberly", myProfile(v)`);
    t.ok("and into the one server that missed it", (await has(t, "alice")).name === "Kim K" && (await seen(t, "alice", bench)).name === "Kim K", [await has(t, "alice"), await seen(t, "alice", bench)]);
  },
  "profile: a second name while the first is on its way": async (t) => {
    await t.server({ people: ["bob"] });
    const uid = await t.ev("alice", "return ID.uid"); for (const w of ["alice", "bob"]) await t.ev(w, `window.__kim = "${uid}"`);
    await t.ev("alice", `const send = s.conn.send; s.conn.send = async (...a) => { await sleep(250); return send(...a); };`);
    const n = await posts(t, "bob");
    await t.ev("alice", `setName("Alice Two"); await sleep(100); setName("Alice Three"); await sleep(900);`);
    t.ok("goes out too", (await seen(t, "bob")).name === "Alice Three" && (await posts(t, "bob")) === n + 2, [await seen(t, "bob"), n, await posts(t, "bob")]);
    await t.ev("alice", `setName("Alice B"); await sleep(100); setName("Alice Three"); await sleep(900);`);
    t.ok("also when it is the one from before", (await seen(t, "bob")).name === "Alice Three", await seen(t, "bob"));
    const m = await posts(t, "bob"); await t.wait(700);
    t.ok("and then it is quiet", (await posts(t, "bob")) === m, [m, await posts(t, "bob")]);
  },
  "leaving: a server, and nothing puts you back": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice"); await anew(t, "bob"); await t.ev("bob", SLOW); // (joined a while ago)
    const n = await posts(t, "alice"); await quit(t, "bob"); await gone(t, "bob"); await t.wait(500);
    t.ok("off its member list for good", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1, [await seen(t, "alice"), n, await posts(t, "alice")]);
    await t.ev("alice", `await sendGov(s, { k: "rename-server", name: "Bench two" });`); await t.wait(300);
    t.ok("also when something happens there later", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1, [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: a protected server gives you no new key": async (t) => {
    await t.server({ protect: true, people: ["bob"] }); await mark(t, "bob", "alice");
    const has = () => t.ev("alice", "return keyMembers(s).has(window.__kim)"), was = await has();
    await anew(t, "bob"); await quit(t, "bob"); await gone(t, "bob"); await t.wait(400);
    t.ok("off the key list too", was && !(await has()), [was, await has()]);
  },
  "leaving: on one device, and with it on the others": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); await empty(t, "dave"); await signIn(t, "dave"); await mark(t, "bob", "alice", "dave");
    const n = await posts(t, "alice"), secret = await t.ev("bob", "return s.secret");
    await quit(t, "bob"); await gone(t, "bob"); await gone(t, "dave"); await t.wait(300);
    t.ok("both are out, and say so once", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1 && !(await t.ev("dave", `return S.servers.has("${t.srv}")`)), [await seen(t, "alice"), n, await posts(t, "alice")]);
    t.ok("the other device says why", (await t.text("dave", "#toast"))[0] === 'You left "Bench"', await t.text("dave", "#toast"));
    await t.ev("bob", `await serverSync.sync(); await joinSecret("${secret}"); await sleep(200); await serverSync.sync();`); await t.ev("dave", "await serverSync.sync(); await sleep(300);");
    t.ok("coming back on one brings it back on both", !(await seen(t, "alice")).left && (await posts(t, "alice")) === n + 2 && (await t.ev("dave", `return S.servers.has("${t.srv}")`)) && (await t.ev("bob", `return S.servers.has("${t.srv}")`)), [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: a protected server whose key changes while your other device is closed": async (t) => {
    await t.server({ protect: true, people: ["bob"] }); await first(t, "bob"); await empty(t, "dave"); await signIn(t, "dave"); await mark(t, "bob", "alice", "dave");
    const p = await t.page("dave"), at = p.url(), there = () => t.ev("dave", `const v = S.servers.get("${t.srv}"); return v ? { locked: locked(v), left: v.g.roster.get(v.me).left } : null`);
    const shut = () => p.goto("about:blank"), open = async () => { await p.goto(at); await p.waitForFunction(READY); await t.ev("dave", SETTLED); return there(); };
    await shut(); await quit(t, "bob"); await gone(t, "bob"); const link = await t.ev("alice", "await rotateKey(s, true); return createInvite(s, 3600, 20);");
    await t.ev("bob", `joinInvite(inviteFrom(${JSON.stringify(link)})).catch(console.error); 0`); await t.until("bob", `const v = S.servers.get("${t.srv}"); return !!v && v.ready && !locked(v) && inRoster(v)`, 9000); await t.ev("bob", "await serverSync.sync();");
    const n = await posts(t, "alice"), one = await open();
    t.ok("let back in with the new key: both are in it", same(one, { locked: false, left: false }) && !(await seen(t, "alice")).left && (await posts(t, "alice")) === n, [one, await seen(t, "alice"), n, await posts(t, "alice")]);
    await shut(); await quit(t, "bob"); await gone(t, "bob"); await t.ev("alice", "await rotateKey(s, true); await sleep(100);"); const two = await open();
    t.ok("left for good: both are out", two === null && (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1, [two, await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: with Hive open in two tabs": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice");
    const p = await tab(t, "bob"); await p.evaluate((id) => __e(`S.servers.get("${id}").joinedAt += 864e5, 0`), t.srv); // (joined with a clock that is a day ahead)
    const n = await posts(t, "alice"); await quit(t, "bob"); await gone(t, "bob"); await t.wait(600);
    t.ok("the other tab doesn't join again", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1 && !(await p.evaluate((id) => __e(`S.servers.has("${id}")`), t.srv)), [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "a draft, with its channel open in another tab too": async (t) => {
    await t.server({ people: [] }); await t.ev("alice", `await sendMeta(s, { k: "channel", id: rand(12), name: "second" });`); await t.until("alice", `return s.channels.size > 1`);
    const p = await tab(t, "alice"), two = (code) => p.evaluate((c) => __e(`(async () => { const s = cur(); ${c} })()`), code), box = () => p.evaluate(() => document.querySelector("#text").value);
    const [here, there] = await t.ev("alice", `return [s.current, [...s.channels.keys()].find((c) => c !== s.current)]`), away = `await openChannel(s, "${there}"); await openChannel(s, "${here}");`;
    const first = await t.page("alice"); await first.click("#text"); await first.keyboard.type("half a message"); await t.wait(400); // (kept 300 ms after the last key)
    await two(away);
    t.ok("the other tab's empty box doesn't throw it away, and has it the next time", (await box()) === "half a message", await box());
    await first.keyboard.press("Enter"); await t.until("alice", `return boxFor(s, s.current).rows.some((m) => m.t === "half a message" && m.id)`); await t.wait(100);
    await two(away);
    t.ok("and doesn't bring it back once it is sent", (await box()) === "", await box());
    await p.click("#text"); await p.keyboard.type("more"); await two(away);
    t.ok("what is written there is kept", (await box()) === "more", await box());
  },
  "friends, groups, nicknames and notes in two tabs, without an account": async (t) => {
    await t.server({ people: ["bob"] }); await befriend(t, "bob"); await t.until("alice", `return pendingIn().length === 1`);
    const uid = await t.ev("alice", `const [r] = pendingIn(); await friendAccept(r.uid); pnote(r.uid); return r.uid;`); await t.until("alice", `return !!dmServerOf("${uid}")`);
    const p = await tab(t, "alice"), two = (code) => p.evaluate((c) => __e(`(async () => { ${c} })()`), code), other = "Z".repeat(uid.length); await two(`for (let i = 0; i < 60 && !dmServerOf("${uid}"); i++) await sleep(50);`);
    // in the second tab: a group, a nickname, a note. Then in the first one something that saves the same lists
    await two(`await groupCreate(["${uid}"], "Trip"); myNickSet("${uid}", "Bobby"); pnoteSet("${uid}", "likes tea");`);
    await t.ev("alice", `dmClose(dmServerOf("${uid}")); myNickSet("${other}", "Zed"); pnoteSet("${other}", "from the workshop");`);
    const groups = `Object.values(DM.social.g).filter(groupOn).map((g) => g.n).join()`;
    t.ok("the group shows up in the other tab too", await t.until("alice", `return dmList().some((x) => x.name === "Trip")`), await t.ev("alice", `return ${groups}`));
    await p.close(); await anew(t, "alice"); await t.until("alice", `return !!DM.social`);
    const got = await t.ev("alice", `return [${groups}, myNick("${uid}"), myNick("${other}"), pnote("${uid}"), pnote("${other}")]`);
    t.ok("nothing is lost after a restart", same(got, ["Trip", "Bobby", "Zed", "likes tea", "from the workshop"]), got);
  },
  "servers: one made in each of two tabs, without an account": async (t) => {
    await t.server({ people: [] }); await t.ev("alice", `await hiveGov.createServer("To leave");`); const p = await tab(t, "alice");
    const names = `return S.order.map((id) => S.servers.get(id).name).sort().join()`, all = (await t.ev("alice", names)).split(","), one = all.find((x) => x !== "To leave");
    await p.evaluate(() => __e(`hiveGov.createServer("There")`)); await t.ev("alice", `await hiveGov.createServer("Here"); leaveServer([...S.servers.values()].find((v) => v.name === "To leave"));`);
    await p.close(); await anew(t, "alice");
    t.ok("both are there after a restart, and the one that was left isn't", (await t.ev("alice", names)) === [one, "Here", "There"].sort().join(), await t.ev("alice", names));
  },
  "leaving: and the page closes in the middle": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice");
    const n = await posts(t, "alice"); await t.ev("bob", "leaveServer = () => {};"); await quit(t, "bob"); await t.wait(300);
    await anew(t, "bob");
    t.ok("the next start leaves it, and doesn't join", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1 && !(await t.ev("bob", `return S.servers.has("${t.srv}")`)), [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: and coming back with the invite link": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice"); const secret = await t.ev("bob", "return s.secret");
    await quit(t, "bob"); await gone(t, "bob"); await t.ev("bob", `await joinSecret("${secret}"); await sleep(200);`); const n = await posts(t, "alice");
    await anew(t, "bob");
    t.ok("is in it again, and stays", !(await seen(t, "alice")).left && (await posts(t, "alice")) === n && (await t.ev("bob", `return S.servers.has("${t.srv}")`)), [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: every server, together with the account": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); await mark(t, "bob", "alice"); await anew(t, "bob"); await t.ev("bob", QUICK + SLOW);
    const n = await posts(t, "alice"), p = await t.page("bob"); await t.ev("bob", "deleteAccountFlow(); await sleep(50);");
    await t.click("bob", "#dlgDelAcc button", "Go on"); await p.fill("#delPw", PW); const load = p.waitForEvent("load"); await t.click("bob", "#dlgDelAcc button", "Delete my account"); await load; await t.wait(500);
    t.ok("off the member lists", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1, [await seen(t, "alice"), n, await posts(t, "alice")]);
  },
  "leaving: a backup from before takes you back in": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice");
    const keys = await t.ev("bob", `return Object.fromEntries(usLocalKeys().filter((k) => !BK_SKIP.test(k)).map((k) => [k, store.get(k)]));`);
    await quit(t, "bob"); await gone(t, "bob"); const p = await t.page("bob"), out = (await seen(t, "alice")).left;
    await t.ev("bob", `backupRestore({ keys: ${JSON.stringify(keys)} }); await sleep(50);`); const load = p.waitForEvent("load"); await t.click("bob", "dialog[open] button", "Restore"); await load; await p.waitForFunction(READY); await t.ev("bob", SETTLED);
    t.ok("into the servers that are in it", out && !(await seen(t, "alice")).left && (await t.ev("bob", `return S.servers.has("${t.srv}")`)), [out, await seen(t, "alice")]);
  },
  "leaving: a group, and being added again": async (t) => {
    await t.server({ people: ["bob"] }); await mark(t, "bob", "alice"); const ids = { alice: await t.ev("alice", "return ID.uid"), bob: await t.ev("bob", "return ID.uid") };
    for (const [w, u] of [["alice", ids.bob], ["bob", ids.alice]]) await t.ev(w, `const r = s.g.roster.get("${u}"); await friendAdd("${u}", r.ek, r.name);`);
    await t.until("bob", `return friendsList().length`); await t.until("alice", `return friendsList().length`);
    const id = t.srv = await t.ev("alice", `await groupCreate(["${ids.bob}"], "Trio"); return [...S.servers.values()].find((v) => v.dm && v.dm.kind === "group").id;`);
    await t.until("bob", `const v = S.servers.get("${id}"); return !!v && inRoster(v)`);
    const p = await tab(t, "bob");
    const n = await posts(t, "alice"); await t.ev("bob", `await openServer("${id}")`); await quit(t, "bob", "Leave group"); await gone(t, "bob"); await t.wait(400);
    t.ok("out of it, in the other tab too", (await seen(t, "alice")).left && (await posts(t, "alice")) === n + 1 && !(await p.evaluate((v) => __e(`S.servers.has("${v}")`), id)), [await seen(t, "alice"), n, await posts(t, "alice")]);
    await t.ev("alice", `await groupInvite(s, peerOf("${ids.bob}"));`); await t.until("bob", `const v = S.servers.get("${id}"); return !!v && inRoster(v)`); await t.wait(300);
    t.ok("and in it once someone adds you", !(await seen(t, "alice")).left && (await t.ev("bob", `return S.servers.has("${id}")`)), await seen(t, "alice"));
  },
  "signing out: right after you asked someone to be your friend": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); const p = await t.page("bob"), al = await befriend(t, "bob");
    await t.ev("bob", "usLogout(); await sleep(50);"); await p.check("#logoutAll"); const load = p.waitForEvent("load"); await p.click("#dlgConfirmOk"); await load; await p.waitForFunction(READY); await t.wait(200);
    t.ok("this device forgets them", !(await t.ev("bob", `return !!peerOf("${al}")`)));
    await signIn(t, "bob");
    t.ok("your account knows them", (await t.ev("bob", `return (peerOf("${al}") || {}).st`)) === "out", await t.ev("bob", `return peerOf("${al}")`));
  },
  "signing out: while the account can't be reached": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); const p = await t.page("bob"), al = await befriend(t, "bob"), says = async () => (await t.text("bob", "#dlgConfirm .fb-status"))[0] || "";
    await cut(t, "bob"); await t.ev("bob", "usLogout(); await sleep(50);"); await p.check("#logoutAll"); await p.click("#dlgConfirmOk"); await t.until("bob", `return !!document.querySelector("#dlgConfirm .fb-status.err")`);
    t.ok("it first says what would be lost", /^Not signed out: your latest changes to friends aren't in your account yet, and would be lost here\./.test(await says()) && (await t.ev("bob", `return !!account.token && !!peerOf("${al}")`)), await says());
    await back(t, "bob"); await p.uncheck("#logoutAll"); await cut(t, "bob"); await p.click("#dlgConfirmOk"); await t.until("bob", "return !account.token");
    t.ok("kept on this device, nothing is", /Your latest changes to friends aren't in your account yet: they stay on this device/.test((await t.text("bob", "#toast"))[0]) && (await t.ev("bob", `return !!peerOf("${al}")`)), await t.text("bob", "#toast"));
    calm(t);
  },
  "signing out: while the account can't be reached, with nothing new": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); const p = await t.page("bob"); await t.ev("bob", "await socialSync.sync(); await dmkSync(); await myNickSync.sync(); await pnoteSync.sync(); await settingsSync.flush();");
    await cut(t, "bob"); await t.ev("bob", "usLogout(); await sleep(50);"); await p.check("#logoutAll"); const load = p.waitForEvent("load"); await p.click("#dlgConfirmOk"); await load; calm(t);
    t.ok("it doesn't ask", true);
  },
  // Hive open in a second tab: it must not go on with what this browser no longer has
  "signing out: everything removed here, with Hive open in another tab": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); const p = await t.page("bob"), p2 = await tab(t, "bob"); await p2.click("#text"); await p2.keyboard.type("only for me"); await t.wait(450);
    await t.ev("bob", "usLogout(); await sleep(50);"); await p.check("#logoutAll"); const load = p.waitForEvent("load"); await p.click("#dlgConfirmOk"); await load; await p.waitForFunction(READY); await t.wait(300);
    const there = await other(p2); await p2.close(); await anew(t, "bob");
    const here = await t.ev("bob", `return { servers: S.servers.size, name: S.name, drafts: store.keys("hive-draft-").length }`);
    t.ok("the other tab is empty too", there === "|", there); t.ok("and nothing of it comes back", same(here, { servers: 0, name: "", drafts: 0 }), here);
  },
  "signing in: as another person, with the first one's Hive open in another tab": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "alice"); await first(t, "bob", "lee"); await t.ev("bob", `await hiveGov.createServer("Lee's own");`); const p2 = await tab(t, "bob");
    await t.ev("bob", `await signOutRun(() => false)();`); await signIn(t, "bob");
    const there = await other(p2); await p2.close(); await anew(t, "bob"); const names = await t.ev("bob", `return [...S.servers.values()].map((v) => v.name)`); calm(t, /You are signed out/); // (what the other tab was still asking for)
    t.ok("the other tab is the new person's", /^kim\|/.test(there) && !there.includes("Lee's own"), there); t.ok("who gets nothing of the first one's", names.length === 1 && !names.includes("Lee's own"), names);
  },
  "signing in: again, with Hive open in another tab": async (t) => {
    await t.server({ people: ["bob"] }); await first(t, "bob"); const p = await t.page("bob"), p2 = await tab(t, "bob"); await p2.evaluate((c) => __e(`(async () => { ${c} })()`), SETTLED);
    await t.ev("bob", `await signOutRun(() => false)(); ${QUICK} accountDialog("signin");`); await p.fill("#dlgAccount input[name=username]", "kim"); await p.fill("#dlgAccount input[name=password]", PW); await p.click("#dlgAccountOk"); await t.until("bob", `return !!account.token && !!idVault.key`);
    await p2.evaluate(() => __e(`accountRpc("hive_get", { p_token: account.token, p_key: "settings" }).catch(() => 0)`)); await t.wait(150); await p2.close(); await anew(t, "bob"); calm(t, /You are signed out/); // (the other tab hears that its own sign-in has ended)
    const now = await t.ev("bob", `return [account.user, !!idVault.key]`); t.ok("this browser stays signed in", same(now, ["kim", true]), now);
  },
  "a backup restored, with Hive open in another tab": async (t) => {
    await t.server({ people: ["bob"] }); const keys = await t.ev("bob", `return Object.fromEntries(usLocalKeys().filter((k) => !BK_SKIP.test(k)).map((k) => [k, store.get(k)]));`);
    await t.ev("bob", `await hiveGov.createServer("Made later");`); const p = await t.page("bob"), p2 = await tab(t, "bob");
    await t.ev("bob", `backupRestore({ keys: ${JSON.stringify(keys)} }); await sleep(50);`); const load = p.waitForEvent("load"); await t.click("bob", "dialog[open] button", "Restore"); await load; await p.waitForFunction(READY); await t.wait(300);
    await other(p2); await p2.close(); await anew(t, "bob");
    t.ok("it has what the backup had, and nothing from the other tab", same(await t.ev("bob", `return [...S.servers.keys()]`), [t.srv]), await t.ev("bob", `return [...S.servers.values()].map((v) => v.name)`));
  },
  "signing out: one name for it in the list of pages, in its window and in my own menu": async (t) => {
    await kim(t, ["alice"]); await t.ev("alice", `openUserSettings("account")`);
    const list = await t.text("alice", "#dlgUser .us-logout"); await t.click("alice", "#dlgUser .us-logout"); await t.wait(200);
    const win = await t.text("alice", "dialog.dlg[open] :is(h3, footer button[type=submit])"); await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close()`); await t.click("alice", "#meAvatar"); await t.click("alice", "[role=menuitem]", /^Account/); await t.wait(200);
    const menu = (await t.text("alice", "[role=menuitem]")).filter((x) => /(sign|log) out/i.test(x)); t.ok("Sign out", list.join() === "Sign out" && win.join("|") === "Sign out?|Sign out" && menu.join() === "Sign out", [list, win, menu]);
  },
};

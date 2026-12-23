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
  "settings: another change while one is being saved": async (t) => {
    await kim(t, ["alice"]);
    await t.ev("alice", `setTheme("forest"); const p = settingsSync.flush(); await new Promise((r) => setTimeout(r, 180)); setKeywords(["pizza"]); prefs.dmFrom = "none"; savePrefs(); await p; await settingsSync.flush();`);
    const v = await kept(t, "alice", MINE);
    t.ok("both are kept", same(v, { theme: "forest", words: ["pizza"], dm: "none" }) && !(await t.ev("alice", `return store.get("hive-settings-wait")`)), v);
  },
};

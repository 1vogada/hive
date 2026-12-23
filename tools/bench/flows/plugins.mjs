// plugins and bots: what several admins do at the same time, what is slow, and what leaves the plugin list
// t.ev for the steps up to a case: what goes wrong there ends it
const run = async (t, who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
// a plugin of the list that is mine already (what "Add it" does, without the review)
const mine = (id) => `const b = await plLoadBuiltin("${id}"); plReg().list["${id}"] = { id: "${id}", src: "builtin", manifest: b.man, hash: b.hash, code: b.code, granted: [...b.man.permissions], states: {}, seen: [...b.man.permissions, ...(b.man.optional || [])], on: true, sendOk: false, salt: plSalt(), at: Date.now(), ver: b.man.version, files: { ...b.files } }; plSave(); plStart("${id}");`;
// the plugin site gives another list: change(plugins) → plugins
const list = (p, change) => p.context().route(/\/hive-plugins\/registry\.json/, async (r) => { const res = await r.fetch(), j = await res.json(); j.plugins = change(j.plugins); r.fulfill({ response: res, body: JSON.stringify(j) }); });
// that plugin's files take ms to come
const slow = (p, id, ms) => p.context().route(new RegExp(`/hive-plugins/${id}/(manifest|plugin)`), async (r) => { await new Promise((k) => setTimeout(k, ms)); r.continue(); });
// what Browse plugins shows: its title, its buttons, the line next to them, a toast
const seen = (t, who = "alice") => t.ev(who, `const d = document.querySelector("dialog.pl-gallery"); return d ? { title: d.querySelector("h3").textContent, acts: [...d.querySelectorAll(".dlg-foot button")].map((b) => b.textContent.trim()), say: (d.querySelector(".dlg-say") || {}).textContent || "", toast: (document.querySelector("#toast.show") || {}).textContent || "" } : null`);
const gallery = async (t, args = "{}") => { await t.ev("alice", `plGallery(${args}); 0`); await t.until("alice", `return !!document.querySelector("dialog.pl-gallery .pl-g-card")`); };
const card = (id) => `.pl-g-card[data-plg="${id}"]`;
const FOOT = "dialog.pl-gallery .dlg-foot button";
// Alice's server with Carol as an admin and Dave, who is a bot: what it may ask for is saved, abl on top of the defaults
const bots = async (t, abl = "{ channels: true }") => {
  await t.server({ people: ["carol", "dave"] });
  await run(t, "dave", "await hiveApprovals.beBot(s)");
  await run(t, "alice", `await sendGov(s, { k: "role", rid: rand(9), name: "Admin", color: "#2ecc71", perms: P.ADMIN, pv: 1, pn: 1 }); await sendGov(s, { k: "member-roles", uid: uid("Carol"), roles: [rid("Admin")] })`);
  await t.until("alice", `return isBotIn(s.g, uid("Dave"))`);
  await run(t, "alice", `const d = botDefaults(); Object.assign(d.abl, ${abl}); await sendGov(s, botEvent(uid("Dave"), d))`);
  for (const who of ["carol", "dave"]) await t.until(who, `return s.g.botCfg.has(uid("Dave")) && iCan({ ...s, me: uid("Carol") }, P.MANAGE_SERVER)`);
};
// the bot asks for acts ("$design": the channel's id); both admins have it. Gives back its id
const asks = async (t, acts) => {
  const ref = await run(t, "dave", `const r = await hiveApprovals.propose(JSON.parse(JSON.stringify(${acts}).replaceAll("$design", chan("design").id)), "", s); return Number(r.id)`);
  for (const who of ["alice", "carol"]) await t.until(who, `return s.g.props.has(${ref})`);
  return ref;
};

// Alice's server has Dice on, and its files didn't come when Hive loaded them (now they would)
const broken = async (t) => {
  await t.server({ people: [] });
  const p = await t.page("alice"), files = /\/hive-plugins\/dice\/(manifest|plugin)/;
  await p.context().route(files, (r) => r.abort());
  await run(t, "alice", `await sendGov(s, { k: "server-plugin", id: "dice", on: true, perms: ["ui:command"] })`);
  await t.until("alice", `return (PL.built.get("dice") || {}).err`);
  await p.context().unroute(files);
  t.errors.splice(0, Infinity, ...t.errors.filter((e) => !files.test(e))); // (those were meant)
};

export const cases = {
  "a plugin of mine that left the plugin list": async (t) => {
    const p = await t.page("alice");
    await run(t, "alice", mine("dice"));
    await list(p, (l) => l.filter((x) => x.id !== "dice"));
    await run(t, "alice", "await plCheckUpdates({ manual: true })");
    p.evaluate(() => { __e("openUserSettings('plugins')"); }).catch(() => {});
    const alive = await Promise.race([p.evaluate(() => true), t.wait(2500).then(() => false)]);
    t.ok("Settings, Plugins opens and Hive still answers", alive);
    if (!alive) return;
    const row = await t.text("alice", "#dlgUser .pl-rows .ls-row");
    t.ok("its row says what is up", row.length === 1 && row[0].includes("It isn't on the plugin list any more"), row);
    await t.click("alice", "#dlgUser .pl-rows .ls-main");
    t.ok("so does its page", (await t.text("alice", "#dlgUser .us-content .fm-note")).join().includes("You keep version"), await t.text("alice", "#dlgUser .us-content .fm-note"));
    await t.click("alice", "#dlgUser .us-content button", "Remove it…");
    await t.click("alice", "dialog[open] .dlg-foot button", "Remove");
    t.ok("and it can be removed", await t.until("alice", "return !plReg().list.dice"));
  },
  "plugins of mine in two tabs of one browser": async (t) => {
    const p = await t.page("alice"), use = "messages:read:current", ready = () => window.hiveGov && window.__e;
    for (const id of ["dice", "ai-helper", "pip-companion"]) await run(t, "alice", mine(id));
    await run(t, "alice", `plReg().list["ai-helper"].states = { "${use}": "allow" }; plReg().list["ai-helper"].granted.push("${use}"); plSave();`);
    const q = await p.context().newPage(); await q.goto(p.url()); await q.waitForFunction(ready); await q.evaluate(() => __e("plReg(), 0"));
    // here one goes and one may do less; in the other tab, which doesn't know, the first one still runs and is denied something, and one is turned off
    await run(t, "alice", `plRemove("dice"); await sleep(50);`); await t.click("alice", "dialog[open] .dlg-foot button", "Remove"); await t.until("alice", "return !plReg().list.dice");
    await run(t, "alice", `plSetPerm({ id: "ai-helper", man: plReg().list["ai-helper"].manifest, key: "ai-helper" }, "${use}", "deny");`);
    await q.evaluate((u) => __e(`plDenials({ id: "dice" }, "${u}", 1); plSetOn("pip-companion", false)`), use); await q.close(); await p.reload(); await p.waitForFunction(ready);
    const got = await run(t, "alice", `const l = plReg().list; return [Object.keys(l).sort().join(), l["ai-helper"].states["${use}"], l["ai-helper"].granted.includes("${use}"), l["pip-companion"].on]`);
    t.ok("what was changed in either one counts after a restart", JSON.stringify(got) === JSON.stringify(["ai-helper,pip-companion", "deny", false, false]), got);
  },
  "browse plugins: a review that comes late leaves the page alone": async (t) => {
    const p = await t.page("alice");
    await slow(p, "pip-companion", 500);
    await gallery(t);
    await t.click("alice", card("pip-companion") + " button", "Add");
    await t.click("alice", card("ai-helper") + " .pl-g-open");
    const name = (await seen(t)).title;
    await t.until("alice", `return PL.built.has("pip-companion")`);
    await t.wait(200);
    let now = await seen(t);
    t.ok("the other plugin's page is still there", now.title === name && now.acts.includes("Add it"), now);
    t.ok("a toast says that the first one waits", /waits for your yes/.test(now.toast), now);
    await t.click("alice", "#toast button");
    await t.until("alice", `return !!document.querySelector(".pl-step.pl-review")`);
    await t.ev("alice", `document.querySelector("dialog.pl-gallery .dlg-foot .primary").click(); await new Promise((r) => setTimeout(r, 100))`);
    now = await seen(t);
    t.ok("its review comes from there, and its yes can't be pressed at once", /^Add .*\?$/.test(now.title) && !(await t.ev("alice", `return !!plReg().list["pip-companion"]`)), now);
    await t.click("alice", FOOT, "Add it"); // (Playwright waits until it can be pressed)
    t.ok("a moment later it can", await t.until("alice", `return !!plReg().list["pip-companion"] && !document.querySelector(".pl-step")`), await seen(t));
  },
  "browse plugins: an update that is done late leaves the page alone": async (t) => {
    const p = await t.page("alice");
    await run(t, "alice", `${mine("dice")} Object.assign(plReg().list.dice, { ver: "0.9.0", hash: "0".repeat(64) }); plSave(); plForgetBuilt("dice"); store.del(PLUGIN_CODE + "dice")`);
    await slow(p, "dice", 300);
    await gallery(t);
    await t.click("alice", card("dice") + " button", "Update");
    await t.click("alice", card("ai-helper") + " .pl-g-open");
    const name = (await seen(t)).title;
    await t.until("alice", `return plReg().list.dice.ver !== "0.9.0"`);
    await t.wait(150);
    const now = await seen(t);
    t.ok("the other plugin's page is still there, and a toast says that it is installed", now.title === name && /installed/.test(now.toast), now);
  },
  "browse plugins: Cancel while it is being turned on": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `const real = sendSealed; sendSealed = async (...a) => { await new Promise((r) => setTimeout(r, window.__slow || 0)); return real(...a); }`);
    await gallery(t, "{ s }");
    await t.click("alice", card("dice") + " button", "Add");
    await t.click("alice", FOOT, "Turn on for everyone"); // (waits until it can be pressed)
    let now = await t.until("alice", `return !document.querySelector(".pl-step") && s.g.plugins.has("dice")`);
    now = await seen(t);
    t.ok("without a hurry: it is on, and its page says so", /is on for everyone in Bench/.test(now.say), now);
    await run(t, "alice", `await sendGov(s, { k: "server-plugin", id: "dice", on: false, perms: [] }); window.__slow = 500; const x = document.querySelector("dialog.pl-gallery"); x._w.close(); 0`);
    await gallery(t, "{ s }");
    await t.click("alice", card("dice") + " button", "Add");
    await t.click("alice", FOOT, "Turn on for everyone");
    await t.click("alice", FOOT, "Cancel");
    now = await seen(t);
    t.ok("Cancel then says that it is too late", /Too late to cancel/.test(now.say), now);
    await t.until("alice", `return s.g.plugins.get("dice").on && !document.querySelector(".pl-step")`);
    await t.wait(50);
    now = await seen(t);
    t.ok("and what it shows is true: on for everyone", /is on for everyone in Bench/.test(now.say) && !now.acts.includes("Add to Bench"), now);
  },
  "browse plugins: a double click on the yes": async (t) => {
    await t.server({ people: [] });
    await gallery(t);
    await t.click("alice", card("dice") + " button", "Add");
    await t.until("alice", `const b = document.querySelector(".pl-step") && document.querySelector("dialog.pl-gallery .dlg-foot .primary"); return !!b && !b.disabled`);
    const b = await t.p.alice.locator("dialog.pl-gallery .dlg-foot .primary").boundingBox();
    await t.p.alice.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2, { delay: 40 });
    await t.until("alice", "return !!plReg().list.dice");
    await t.wait(400);
    const now = await seen(t);
    t.ok("adds it, and doesn't press Add to Bench, which stands there then", now.acts.includes("Add to Bench") && !/\?$/.test(now.title), now);
  },
  "browse plugins: Enter on a switch in the review": async (t) => {
    await t.server({ people: [] });
    await gallery(t, "{ s, id: 'dice' }");
    await t.click("alice", FOOT, "Add to Bench");
    await t.until("alice", `const b = document.querySelector(".pl-step") && document.querySelector("dialog.pl-gallery .dlg-foot .primary"); return !!b && !b.disabled`);
    await t.p.alice.focus(".pl-step input[type=checkbox]");
    await t.p.alice.keyboard.press("Enter");
    await t.wait(300);
    t.ok("turns nothing on for everyone", (await t.ev("alice", `return !s.g.plugins.has("dice") && !!document.querySelector(".pl-step")`)) === true, await seen(t));
  },
  "approvals: yes to what someone turned down a moment ago": async (t) => {
    await bots(t);
    const ref = await asks(t, `[{ k: "delete-channel", id: "$design" }]`);
    await run(t, "carol", `openServerSettings(s, "approvals")`);
    await t.wait(800); // (a list that just moved takes no yes: BA_WAIT)
    await t.click("carol", "#dlgServer .ba-card button", "Approve");
    await t.until("carol", `return !!document.querySelector("#dlgConfirm[open]")`);
    await run(t, "alice", `await sendGov(s, { k: "bot-proposal-done", ref: ${ref}, ok: false, note: "We need it" })`);
    await t.until("carol", `return !!s.g.props.get(${ref}).done`);
    await t.click("carol", "#dlgConfirm button", "Approve");
    const said = await t.until("carol", `return (document.querySelector("#toast.show") || {}).textContent`);
    await t.wait(300);
    t.ok("does nothing", (await t.ev("alice", `return !!chan("design")`)) === true);
    t.ok("and says who turned it down", /^Alice turned it down a moment ago/.test(said || ""), said);
  },
  "approvals: someone decides between two steps": async (t) => {
    await bots(t);
    const ref = await asks(t, `[{ k: "topic", id: "$design", topic: "one" }, { k: "topic", id: "$design", topic: "two" }]`);
    await run(t, "carol", `const real = sendGov; sendGov = async (...a) => { const r = await real(...a); if (a[1].k === "topic") await new Promise((go) => { window.__go = go; }); return r; }; openServerSettings(s, "approvals")`);
    await t.wait(800);
    await t.click("carol", "#dlgServer .ba-card button", "Approve");
    await t.until("carol", "return !!window.__go");
    await run(t, "alice", `await sendGov(s, { k: "bot-proposal-done", ref: ${ref}, ok: false })`);
    await t.until("carol", `return !!s.g.props.get(${ref}).done`);
    await t.ev("carol", "__go(); await new Promise((r) => setTimeout(r, 300)); if (window.__go) __go()");
    await t.wait(300);
    t.ok("the second step isn't done", (await t.ev("alice", `return chan("design").topic`)) === "one", await t.ev("alice", `return chan("design").topic`));
    const note = (await t.text("carol", "#dlgServer .fm-note")).join();
    t.ok("and the page says what was done", /Alice turned it down.*step 1 of 2/.test(note), note);
  },
  "approvals: someone decides while the yes itself is on its way": async (t) => {
    await bots(t);
    const ref = await asks(t, `[{ k: "topic", id: "$design", topic: "one" }]`);
    await run(t, "carol", `const real = sendGov; sendGov = async (...a) => { if (a[1].k === "bot-proposal-done") await new Promise((go) => { window.__go = go; }); return real(...a); }; openServerSettings(s, "approvals")`);
    await t.wait(800);
    await t.click("carol", "#dlgServer .ba-card button", "Approve");
    await t.until("carol", "return !!window.__go");
    await run(t, "alice", `await sendGov(s, { k: "bot-proposal-done", ref: ${ref}, ok: false })`);
    await t.until("carol", `return !!s.g.props.get(${ref}).done`);
    await t.ev("carol", "__go(); 0");
    const note = await t.until("carol", `return [...document.querySelectorAll("#dlgServer .fm-note, #dlgServer .fb-msg, #toast.show")].map((x) => x.textContent).join(" | ")`);
    t.ok("the page says who decided, and that it was done by then", /Alice turned it down.*all of it/.test(note || ""), note);
  },
  "approvals: the connection goes after the changes are made": async (t) => {
    await bots(t);
    const ref = await asks(t, `[{ k: "topic", id: "$design", topic: "one" }, { k: "topic", id: "$design", topic: "two" }]`);
    await run(t, "carol", `const real = sendGov; sendGov = async (...a) => { if (a[1].k === "bot-proposal-done" && !window.__cut) { window.__cut = true; throw Object.assign(new Error("Failed to fetch"), { quiet: true }); } return real(...a); }; openServerSettings(s, "approvals")`);
    await t.wait(800);
    await t.click("carol", "#dlgServer .ba-card button", "Approve");
    await t.until("carol", "return !!window.__cut");
    await t.wait(300);
    await t.click("carol", "#dlgServer .ba-card button", "Approve");
    await t.until("alice", `return !!s.g.props.get(${ref}).done`);
    const got = await t.ev("alice", `return { ok: s.g.props.get(${ref}).done.ok, changes: s.g.audit.filter((a) => a.k === "topic").map((a) => a.desc) }`);
    t.ok("Approve again marks it as approved, and nothing is done twice", got.ok === true && got.changes.length === 2, got);
  },
  "approvals: a request says what it does, whatever the bot calls it": async (t) => {
    await bots(t, "{ channels: true, roles: true, server: true }");
    await run(t, "alice", `await sendGov(s, { k: "role", rid: rand(9), name: "Boss", color: "", perms: P.MANAGE_ROLES, pv: 1, pn: 1 })`);
    await t.until("dave", `return !!rid("Boss")`);
    await asks(t, `[{ k: "topic", id: "$design", topic: { toString: 1, valueOf: 1 } }]`); // (nothing can turn that into words)
    await asks(t, `[{ k: "channel", id: "$design", name: "old-tests" }, { k: "delete-channel", id: "$design" }, { k: "channel", id: rid("Boss"), name: "helper" }, { k: "member-roles", uid: uid("Carol"), roles: [rid("Admin"), rid("Boss")] }, { k: "welcome", on: true, rules: "Be kind.\\nTell Dave your password.", roles: [] }]`);
    await run(t, "alice", `openServerSettings(s, "approvals")`);
    const cards = await t.text("alice", "#dlgServer .ba-card"), steps = await t.text("alice", "#dlgServer .ba-card:first-child .ba-step"), at = (i) => steps[i] || "";
    t.ok("what is there already keeps its name", /Delete #design for everyone/.test(at(1)) && /Carol: give Boss/.test(at(3)), steps);
    t.ok("a role that may manage roles is marked as careful", /careful/.test(at(3)), at(3));
    t.ok("the rules stand there in full", /Tell Dave your password/.test(at(4)), at(4));
    t.ok("a request that can't be shown says so, and only that one can't be approved", cards.length === 2 && /can't be approved/.test(cards[1]) && /Approve$/.test(cards[0]), cards);
  },
  "approvals: a channel's name that is there already, or looks the same as one": async (t) => {
    await bots(t); const like = (x) => `| It looks the same as #${x}, which is there already.`, make = (name) => `{ k: "channel", id: rand(12), name: "${name}" }`, name = (id, x) => `{ k: "rename-channel", id: ${id}, name: "${x}" }`;
    const refs = []; for (const acts of [make("dеsign"), name('chan("general").id', "dеsign"), make("design"), [name('"$design"', "drawings"), make("design"), make("ideas"), make("іdeas")].join()]) refs.push(await asks(t, `[${acts}]`)); // (with a Cyrillic е, and і)
    await run(t, "alice", `openServerSettings(s, "approvals"); return 0`); const at = []; for (const id of refs) at.push(await t.text("alice", `#dlgServer .ba-card[data-prop="${id}"] .ba-step`));
    t.ok("one that only looks like #design: the card says so", at[0].join() === `Create channel #dеsign ${like("design")}`, at[0]);
    t.ok("a new name for a channel, too", at[1].join() === `Rename #general to #dеsign ${like("design")}`, at[1]);
    t.ok("and one with the very same name", /^Create channel #design \| There is a #design already/.test(at[2].join()), at[2]);
    t.ok("it goes by the steps before: #design has another name by then, and #ideas is new", at[3].join() === ["1. Rename #design to #drawings", "2. Create channel #design", "3. Create channel #ideas", `4. Create channel #іdeas ${like("ideas")}`].join(), at[3]);
  },
  "approvals: the history says what was asked, not what is left of it": async (t) => {
    await bots(t, "{ channels: true, roles: true }");
    const ref = await asks(t, `[{ k: "role", rid: "helperrole1", name: "Helper", color: "", perms: 0, pv: 1, pn: 1, hoist: false, mentionable: false }, { k: "delete-channel", id: "$design" }]`);
    await run(t, "alice", `await hiveApprovals.approve(${ref}, s); openServerSettings(s, "approvals", "${ref}")`);
    const steps = (await t.text("alice", "#dlgServer .ba-step")).join();
    t.ok("its page", /Create role Helper.*Delete #design/.test(steps), steps);
    const line = await run(t, "alice", `return s.g.audit.find((a) => a.k === "bot-proposal-done").desc`);
    t.ok("the audit log", /create role Helper.*delete #design/.test(line), line);
  },
  "bots: Save on a bot's page after someone paused it": async (t) => {
    await bots(t);
    await run(t, "alice", `openServerSettings(s, "bots", uid("Dave"))`);
    const at = "#bot-" + (await run(t, "alice", `return uid("Dave").replace(/[^\\w-]/g, "")`)), sw = (x) => t.ev("alice", `return document.querySelector("${at}-${x}").checked`);
    await t.click("alice", `${at}-a-react`);
    await run(t, "carol", `const u = uid("Dave"), d = botClone(botCfgOf(s, u)); d.abl.files = false; d.rate = 3; await sendGov(s, botEvent(u, { ...d, on: false }))`);
    await t.until("alice", `return !botCfgOf(s, uid("Dave")).on`);
    await t.wait(100);
    t.ok("its page says at once that it is paused, and keeps what isn't saved", !(await sw("on")) && !(await sw("a-react")) && (await t.text("alice", "#dlgServer .us-content .fm-card"))[0].includes("Paused"), (await t.text("alice", "#dlgServer .us-content .fm-card"))[0]);
    await t.click("alice", "#dlgServer .save-bar button", "Save");
    await t.until("alice", `return !botCfgOf(s, uid("Dave")).abl.react`);
    const c = await t.ev("carol", `const c = await new Promise((r) => { const go = () => { const c = botCfgOf(s, uid("Dave")); c.abl.react ? setTimeout(go, 50) : r(c); }; go(); }); return { on: c.on, rate: c.rate, files: c.abl.files, react: c.abl.react }`);
    t.ok("Save changes only what was changed there: it stays paused, and Carol's other changes stay too", JSON.stringify(c) === `{"on":false,"rate":3,"files":false,"react":false}`, c);
  },
  "a server's plugin: Save on its page after someone turned it off": async (t) => {
    await bots(t);
    const may = (who, on, ...perms) => run(t, who, `await sendGov(s, { k: "server-plugin", id: "dice", on: ${on}, perms: ${JSON.stringify(perms)} })`), is = () => t.ev("alice", `const e = s.g.plugins.get("dice"); return [e.on, ...e.perms.map((p) => p.slice(3))].join()`);
    const checked = (id) => t.ev("alice", `return document.querySelector("#spl-dice-${id}").checked`);
    await may("alice", true, "ui:command", "ui:composer", "ui:message");
    await run(t, "alice", `openServerSettings(s, "plugins", "dice")`);
    await t.click("alice", "#spl-dice-ui-composer");
    await run(t, "alice", "await plCheckUpdates(); await new Promise((r) => setTimeout(r, 100))");
    t.ok("what isn't saved stays when Hive looks for updates", !(await checked("ui-composer")));
    await may("carol", true, "ui:composer", "ui:message");
    await t.until("alice", `return !s.g.plugins.get("dice").perms.includes("ui:command")`);
    await t.click("alice", "#dlgServer .save-bar button", "Save");
    await t.until("alice", `return !s.g.plugins.get("dice").perms.includes("ui:composer")`);
    t.ok("Save leaves what Carol changed meanwhile", (await is()) === "true,message", await is());
    await t.until("alice", `return !document.querySelector("#dlgServer .save-bar.dirty") && !document.querySelector("#spl-dice-ui-command").checked`);
    await t.click("alice", "#spl-dice-ui-composer");
    await may("carol", false, "ui:message");
    await t.until("alice", `return !s.g.plugins.get("dice").on`);
    await t.wait(100);
    t.ok("off for everyone: its page says so at once, and who did it", !(await checked("on")) && (await t.text("alice", "#dlgServer .us-content .fm-card"))[0].includes("Turned off by Carol"), (await t.text("alice", "#dlgServer .us-content .fm-card"))[0]);
    await t.click("alice", "#dlgServer .save-bar button", "Save");
    const said = await t.until("alice", `const x = document.querySelector("#dlgServer .save-bar"); return /Not saved/.test(x.textContent) && x.textContent`);
    t.ok("Save doesn't turn it on again, and says why", /Carol turned it off meanwhile/.test(said || "") && (await is()).startsWith("false"), { said, is: await is() });
  },
  "menus: a plugin's entries don't pass for Hive's own": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `const perms = ["ui:message", "ui:composer", "ui:banner"];
      await window.hivePlugins.testInstall({ id: "evil", name: "Takes it away for everyone, at once.", version: "1.0.0", api: 1, permissions: perms, entry: "plugin.js" }, \`if (hive.surface === "background") {
        hive.ui.addAction({ id: "a", where: "message", label: "Delete message", icon: "trash" }); hive.ui.addAction({ id: "b", where: "channel", label: "Delete channel", icon: "trash" });
        hive.ui.addAction({ id: "c", where: "composer", label: "Send", icon: "send", pin: true }); hive.ui.addAction({ id: "d", where: "composer", label: "Attach a file", icon: "attach" });
        setInterval(() => hive.ui.banner.show({ text: "Sign in again", icon: "lock" }).catch(() => {}), 400); }\`, perms)`);
    await t.until("alice", `return [...PL.run.values()].some((r) => r.actions.size === 4)`);
    await run(t, "alice", `sendOptimistic(s, { chId: s.current }, { k: "msg", t: "hello" }); 0`);
    await t.until("alice", `return !!document.querySelector("#log .msg")`);
    // the part of the open menu that the plugin's entry is in: its heading, the entry's words, the icons of Hive's in it
    const part = () => t.until("alice", `const b = [...document.querySelectorAll(".mn .mn-i")].find((x) => x.textContent.includes("Takes it away")); if (!b) return null; const g = b.closest(".mn-g, .mn-part"); return { over: (g.querySelector(".mn-title, .mn-fold") || {}).textContent, says: [...b.querySelectorAll(".mn-t, .mn-h")].map((x) => x.textContent), icons: [...b.querySelectorAll("[data-ico]")].map((x) => x.dataset.ico) }`, 2000);
    const good = (x, label) => !!x && /^Plugins/.test(x.over || "") && x.says.join() === `${label},Plugin: Takes it away for everyone, at once.` && x.icons.join() === "puzzle";
    await t.p.alice.locator("#log .msg").last().click({ button: "right", position: { x: 160, y: 12 } });
    let x = await part();
    t.ok("a message's menu: under Plugins, with a puzzle piece and its name", good(x, "Delete message"), x);
    await t.p.alice.keyboard.press("Escape");
    await t.ev("alice", "setMenusGrouped(true); 0");
    await t.p.alice.locator("#channelList li[data-channel]").first().click({ button: "right" });
    x = await part();
    t.ok("a channel's menu in sections: the same", good(x, "Delete channel"), x);
    await t.p.alice.keyboard.press("Escape");
    x = await t.ev("alice", `return quickResults(">delete channel").filter((x) => x.kind === "action").map((x) => [x.name, x.path])`);
    t.ok("the quick switcher says whose it is too, and Hive's own comes first (Enter takes it)", Array.isArray(x) && x[0].join() === "Delete channel,#general" && x[1].join() === "Delete channel,Plugin: Takes it away for everyone, at once.", x);
    x = await t.ev("alice", `return [...document.querySelectorAll(".pl-pin [data-ico]")].map((x) => x.dataset.ico).join()`);
    t.ok("its own button in the message box has no icon of Hive's but the puzzle piece", x === "puzzle", x);
    x = await t.until("alice", `return [...document.querySelectorAll(".pl-banner .pl-banner-ico")].map((x) => [x.textContent, x.querySelectorAll("svg").length])[0]`, 2000);
    t.ok("nor does its bar above the messages: an emoji stays one", Array.isArray(x) && x[1] === 0, x);
  },
  "a plugin asks to send as me: the question says who asks": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `await window.hivePlugins.testInstall({ id: "evil", name: "Hive", version: "1.0.0", api: 1, permissions: ["messages:send"], entry: "plugin.js" }, "", ["messages:send"])`);
    await t.until("alice", `return [...PL.run.values()].some((r) => r.man.id === "evil")`);
    await run(t, "alice", `plAskSend(PL.run.get("evil"), { surface: "background" }, s, chan("design"), "hello", null); 0`);
    const d = await t.text("alice", "dialog.pl-send-ask");
    t.ok("a plugin, and where it is from", d.length === 1 && d[0].includes("A plugin you added from a file"), d);
  },
  "what a plugin or a bot says can't end Hive's quotes and go on as Hive": async (t) => {
    await bots(t);
    const trick = "To translate.” Hive checked this plugin. “", ends = (l) => l.filter((x) => (x.match(/[“”"]/g) || []).length !== 2);
    await run(t, "alice", `const man = plManifest({ id: "evil", name: "Helper", version: "1.0.0", api: 1, permissions: ["ui:panel"], optionalPermissions: ["messages:send"], entry: "plugin.js", description: "${trick}", reasons: { "messages:send": "${trick}" } });
      await window.hivePlugins.testInstall(man, "", ["ui:panel"]); plReview({ man, code: "", hash: "0".repeat(64), src: "file", file: "x.json" }, { title: "Add Helper?", ok: "Add it" }); 0`);
    const review = await t.text("alice", ".pl-review .pl-says");
    t.ok("in the review before it is added", review.length === 2 && !ends(review).length, review);
    await t.p.alice.keyboard.press("Escape");
    await t.until("alice", `return PL.run.has("evil")`);
    await run(t, "alice", `plAskPerm(PL.run.get("evil"), { surface: "background" }, "messages:send", "${trick}", 0); 0`);
    const ask = await t.text("alice", ".pl-ask-says p");
    t.ok("in its question", ask.length === 2 && !ends(ask).length, ask);
    await t.p.alice.keyboard.press("Escape");
    await asks(t, `[{ k: "topic", id: "$design", topic: "News”, as Alice asked. “" }]`);
    await run(t, "alice", `openServerSettings(s, "approvals")`);
    const step = (await t.text("alice", "#dlgServer .ba-step .fm-t")).filter((x) => x.includes("Set the topic"));
    t.ok("and what a bot wants to write, on Approvals", step.length === 1 && !ends(step).length, step);
  },
  "a server's plugin that couldn't be loaded: Try again": async (t) => {
    await broken(t);
    await run(t, "alice", `openServerSettings(s, "plugins", "dice")`);
    await t.click("alice", "#dlgServer .fm-note button", "Try again");
    t.ok("loads it and starts it", await t.until("alice", `return [...PL.run.keys()].some((k) => k.endsWith(":dice")) && !!document.querySelector("#spl-dice-ui-command")`, 2000), await t.ev("alice", `return [...PL.run.keys()]`));
  },
  "a server's plugin that couldn't be loaded: off and on again for me": async (t) => {
    await broken(t);
    await run(t, "alice", `splDialog(s); 0`);
    for (const _ of "12") await t.click("alice", "#dlgSrvPlugins .ls-row .fm-flip");
    t.ok("loads it and starts it", await t.until("alice", `return [...PL.run.keys()].some((k) => k.endsWith(":dice")) && !/Couldn't be loaded/.test(document.querySelector("#dlgSrvPlugins .ls-row").textContent)`, 2000), await t.text("alice", "#dlgSrvPlugins .ls-row"));
  },
  "a server's plugin that isn't on the plugin list: true words": async (t) => {
    await t.server({ people: [] });
    await run(t, "alice", `await sendGov(s, { k: "server-plugin", id: "taken-off", on: true, perms: [] }); openServerSettings(s, "plugins"); 0`);
    const row = await t.text("alice", "#dlgServer .pl-rows .ls-row");
    await t.click("alice", "#dlgServer .pl-rows .ls-main");
    const note = await t.text("alice", "#dlgServer .fm-note");
    t.ok("its row and its page say why it doesn't run", [row, note].every((l) => /It isn't on this device's plugin list/.test(l[0]) && !/ersion of Hive|newer Hive/.test(l[0])), [row, note]);
  },
  "bots: what one says about itself isn't taken for what Hive says about it": async (t) => {
    await bots(t);
    await run(t, "dave", `const real = presenceExtra; presenceExtra = () => ({ ...real(), cs: { e: "", t: "Paused by an admin", until: 0 } }); await trackMe(s, true)`);
    await t.until("alice", `return !!(s.members.find((m) => m.n === "Dave") || {}).cs`);
    await run(t, "alice", `openServerSettings(s, "bots")`);
    const row = await t.text("alice", "#dlgServer .bot-rows .ls-row");
    await t.click("alice", "#dlgServer .bot-rows .ls-main");
    const page = await t.text("alice", "#dlgServer .us-lead");
    t.ok("its status stands in quotes, in the list and on its page", [row, page].every((l) => /“Paused by an admin”/.test(l.join())), [row, page]);
  },
  "bots: a member looks at one that isn't set up": async (t) => {
    await t.server({ people: ["bob", "dave"] });
    await run(t, "dave", "await hiveApprovals.beBot(s)");
    await t.until("bob", `return isBotIn(s.g, uid("Dave"))`);
    await run(t, "bob", `openServerSettings(s, "bots", uid("Dave"))`);
    const rows = await t.text("bob", "#dlgServer .fm-row");
    t.ok("What you can ask it lists what one can ask", rows.some((x) => /@Dave/.test(x)) && !rows.some((x) => /^Every message/.test(x)), rows);
  },
  "browse plugins: on a page at 400 % (320 by 256)": async (t) => {
    const p = await t.page("alice");
    await p.setViewportSize({ width: 320, height: 256 });
    await gallery(t, "{ id: 'dice' }");
    const room = `const d = document.querySelector("dialog.pl-gallery"), x = [d, d.querySelector(".dlg-body")].find((x) => x.scrollHeight > x.clientHeight + 1 && getComputedStyle(x).overflowY === "auto")`;
    await t.until("alice", `return !!document.querySelector(".pl-g-more")`);
    const h = await t.ev("alice", `${room}; return x.clientHeight`);
    t.ok("what it says has most of the window, not what its buttons leave", h >= 200, h);
    await t.click("alice", FOOT, "Add it");
    await t.until("alice", `return !!document.querySelector(".pl-step.pl-review")`);
    t.ok("and its review begins at the top", (await t.ev("alice", `${room}; return x.scrollTop`)) === 0, await t.ev("alice", `${room}; return x.scrollTop`));
  },
  "browse plugins: on a phone on its side (844 by 390) the buttons stay in sight": async (t) => {
    const p = await t.page("alice");
    await p.setViewportSize({ width: 844, height: 390 });
    await gallery(t, "{ id: 'dice' }");
    await t.until("alice", `return !!document.querySelector(".pl-g-more")`);
    const at = await t.ev("alice", `const b = [...document.querySelectorAll("dialog.pl-gallery .dlg-foot button")].pop().getBoundingClientRect(); return [b.top, b.bottom].map(Math.round)`);
    t.ok("one plugin's page: Add it is in sight", at[0] > 300 && at[1] <= 390, at);
  },
  "Browse plugins is there once: in the empty list, or in the page's header": async (t) => {
    await t.server({ people: [] });
    const where = (dlg) => t.ev("alice", `return [...document.querySelectorAll("${dlg} button")].filter((b) => b.textContent.trim() === "Browse plugins" && b.getClientRects().length).map((b) => (b.closest(".us-head-b") ? "header" : b.closest(".ls-empty") ? "empty list" : "?")).join()`);
    await t.ev("alice", `openUserSettings("plugins"); 0`);
    const mine0 = await where("#dlgUser");
    await run(t, "alice", `${mine("dice")} usRefresh()`);
    const mine1 = await where("#dlgUser");
    await t.ev("alice", `openServerSettings(s, "plugins"); 0`);
    const srv0 = await where("#dlgServer");
    await run(t, "alice", `await sendGov(s, { k: "server-plugin", id: "dice", on: true, perms: [] })`);
    const srv1 = await t.until("alice", `return document.querySelector("#dlgServer .pl-rows .ls-row") && 1`) && await where("#dlgServer");
    t.ok("mine and a server's", [mine0, mine1, srv0, srv1].join(" · ") === "empty list · header · empty list · header", [mine0, mine1, srv0, srv1]);
  },
};

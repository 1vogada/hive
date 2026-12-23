// plugins and bots: what several admins do at the same time, what is slow, and what leaves the plugin list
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

export const cases = {
  "a plugin of mine that left the plugin list": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", mine("dice"));
    await list(p, (l) => l.filter((x) => x.id !== "dice"));
    await t.ev("alice", "await plCheckUpdates({ manual: true })");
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
    await t.ev("alice", `${mine("dice")} Object.assign(plReg().list.dice, { ver: "0.9.0", hash: "0".repeat(64) }); plSave(); plForgetBuilt("dice"); store.del(PLUGIN_CODE + "dice")`);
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
    await t.ev("alice", `const real = sendSealed; sendSealed = async (...a) => { await new Promise((r) => setTimeout(r, window.__slow || 0)); return real(...a); }`);
    await gallery(t, "{ s }");
    await t.click("alice", card("dice") + " button", "Add");
    await t.click("alice", FOOT, "Turn on for everyone"); // (waits until it can be pressed)
    let now = await t.until("alice", `return !document.querySelector(".pl-step") && s.g.plugins.has("dice")`);
    now = await seen(t);
    t.ok("without a hurry: it is on, and its page says so", /is on for everyone in Bench/.test(now.say), now);
    await t.ev("alice", `await sendGov(s, { k: "server-plugin", id: "dice", on: false, perms: [] }); window.__slow = 500; const x = document.querySelector("dialog.pl-gallery"); x._w.close(); 0`);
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
};

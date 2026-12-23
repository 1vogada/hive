// plugins and bots: what several admins do at the same time, what is slow, and what leaves the plugin list
// a plugin of the list that is mine already (what "Add it" does, without the review)
const mine = (id) => `const b = await plLoadBuiltin("${id}"); plReg().list["${id}"] = { id: "${id}", src: "builtin", manifest: b.man, hash: b.hash, code: b.code, granted: [...b.man.permissions], states: {}, seen: [...b.man.permissions, ...(b.man.optional || [])], on: true, sendOk: false, salt: plSalt(), at: Date.now(), ver: b.man.version, files: { ...b.files } }; plSave(); plStart("${id}");`;
// the plugin site gives another list: change(plugins) → plugins
const list = (p, change) => p.context().route(/\/hive-plugins\/registry\.json/, async (r) => { const res = await r.fetch(), j = await res.json(); j.plugins = change(j.plugins); r.fulfill({ response: res, body: JSON.stringify(j) }); });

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
};

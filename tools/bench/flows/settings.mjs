// your own settings pages: what is typed or picked there stays, is saved, and can be taken back

const dlg = "#dlgUser";
// a setting's row, by its title; and the save bar's words ("" while it isn't there)
const row = (p, title) => p.locator(`${dlg} .us-content .fm-row`).filter({ has: p.getByText(title, { exact: true }) }).first();
const bar = (t, who = "alice") => t.ev(who, `const b = document.querySelector("#dlgUser .us-content .save-bar"); return b && getComputedStyle(b).visibility === "visible" && b.classList.contains("dirty") ? b.querySelector(".save-note").textContent : ""`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const cases = {
  "profile: typing on after Save": async (t) => {
    const p = await t.page("alice"), pro = p.locator(dlg).getByLabel(/^Pronouns/), about = p.locator(dlg).getByLabel(/^About me/);
    await t.ev("alice", `openUserSettings("profile")`);
    await pro.fill("she/her"); await pro.press("Enter"); await t.wait(100);
    await about.click(); await p.keyboard.type("Hello, bees", { delay: 20 }); await t.wait(800);
    t.ok("it is still there, and the page says that it isn't saved yet", (await about.inputValue()) === "Hello, bees" && /Unsaved/.test(await bar(t)), [await about.inputValue(), await bar(t)]);
    await p.locator(`${dlg} .save-bar button[type=submit]`).click(); await t.wait(300);
    const v = await t.ev("alice", `const x = profileLocal(); return [x.pr, x.about]`);
    t.ok("a second Save saves it", same(v, ["she/her", "Hello, bees"]) && !(await bar(t)), [v, await bar(t)]);
  },
  "profile: back to what it was before Save": async (t) => {
    const p = await t.page("alice"), pro = p.locator(dlg).getByLabel(/^Pronouns/);
    await t.ev("alice", `openUserSettings("profile")`);
    await pro.fill("they/them"); await pro.press("Enter"); await t.wait(100); await pro.fill(""); await t.wait(800);
    t.ok("that is a change too", /Unsaved/.test(await bar(t)) && (await pro.inputValue()) === "", [await bar(t), await pro.inputValue()]);
  },
  "profile: typing on while it is being saved": async (t) => {
    const p = await t.page("alice"), pro = p.locator(dlg).getByLabel(/^Pronouns/), about = p.locator(dlg).getByLabel(/^About me/);
    await t.ev("alice", `const was = saveProfile; saveProfile = async (d) => { await new Promise((r) => setTimeout(r, 400)); return was(d); }; openUserSettings("profile")`);
    await pro.fill("she/her"); await pro.press("Enter"); await about.click(); await p.keyboard.type("Hello"); await t.wait(1300);
    t.ok("it is still there, and not saved yet", (await about.inputValue()) === "Hello" && /Unsaved/.test(await bar(t)), [await about.inputValue(), await bar(t)]);
    t.ok("what was there at Save is saved", same(await t.ev("alice", `const x = profileLocal(); return [x.pr, x.about]`), ["she/her", ""]), await t.ev("alice", `return profileLocal()`));
  },
  "status: a link away from what was typed": async (t) => {
    const p = await t.page("alice"), text = p.locator(dlg).getByLabel("Status text"), quiet = row(p, "Quiet hours"), title = () => p.locator(`${dlg} .us-head h2`).innerText();
    await t.ev("alice", `openUserSettings("status")`);
    await text.fill("Writing cases"); await quiet.click(); await t.wait(100);
    t.ok("asks first", (await title()) === "Status" && (await text.inputValue()) === "Writing cases" && /Save or discard/.test(await bar(t)), [await title(), await bar(t)]);
    await quiet.click(); await t.wait(100);
    t.ok("a second click means it", /^Notifications/.test(await title()), await title());
  },
  "notifications: the account's settings come in while the page is open": async (t) => {
    const p = await t.page("alice"), flip = async (title) => { const c = row(p, title).locator("input[role=switch]"); await c.click(); return c.isChecked(); };
    await t.ev("alice", `openUserSettings("notifications"); applySynced(settingsSync.snapshot())`); // (what every start does)
    t.ok("quiet hours: on is on", (await flip("Do not disturb every day")) && (await t.ev("alice", `return prefs.quiet.on`)));
    t.ok("friends who come online: on is on", (await flip("Tell me when a friend comes online")) && (await t.ev("alice", `return prefs.fon.on`)));
    const box = p.locator(dlg).getByLabel("Words that alert you"), words = `return prefs.keywords`;
    await box.fill("bees"); await box.press("Enter");
    await t.ev("alice", `const v = settingsSync.snapshot(); v.prefs.keywords.push("cake"); applySynced(v)`); // (another device)
    await box.fill("honey"); await box.press("Enter");
    t.ok("words: another device's stay with the one typed here", same(await t.ev("alice", words), ["bees", "cake", "honey"]) && (await p.locator(`${dlg} .fm-words .fm-chip`).count()) === 3, await t.ev("alice", words));
    await p.locator(`${dlg} .fm-words`).getByLabel("Take out bees").click();
    t.ok("and one taken out here goes", same(await t.ev("alice", words), ["cake", "honey"]), await t.ev("alice", words));
  },
  "news that waits for a text box": async (t) => {
    const p = await t.page("alice"), pro = p.locator(dlg).getByLabel(/^Pronouns/), sw = () => row(p, "Name style").locator("input[role=switch]");
    await t.ev("alice", `openUserSettings("profile")`);
    await pro.focus(); await t.ev("alice", `usRefresh({ nav: true })`);
    t.ok("waits", await t.ev("alice", `return !!$("dlgUser")._news`));
    const r = await row(p, "Name style").boundingBox();
    await p.mouse.move(r.x + r.width - 30, r.y + r.height / 2); await p.mouse.down(); await t.wait(90); await p.mouse.up(); await t.wait(100);
    t.ok("the click that leaves the box does what it says", await sw().isChecked());
  },
};

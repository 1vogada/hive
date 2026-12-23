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
  "data: a settings file, then Undo": async (t) => {
    const p = await t.page("alice"), note = p.locator(`${dlg} .fm-note.ok`), all = `return [settingsSync.snapshot(), soundPref.name, soundPref.vol]`;
    await t.server({ people: [] });
    await t.ev("alice", `previewSound = ding = () => {}; store.set("hive-sound-custom", "data:audio/wav;base64,AAAA"); store.set("hive-sound-name", "custom"); store.set("hive-sound-vol", "0.35"); prefs.keywords = ["bees"]; savePrefs();
      saveCustomTheme({ id: "", name: "Mine", c: HiveTheme.baseOf("dark", []), scroll: null, fx: null, ms: null }); setLevel("s", s.id, "mentions"); openUserSettings("data")`);
    const was = await t.ev("alice", all), neon = await t.ev("alice", `return [HiveTheme.fxOf("fxneon", []), HiveTheme.scrollOf("honey", [])]`), here = was[0].prefs;
    const file = { ...was[0], kind: "hive-settings", theme: "paper", sound: !was[0].sound, soundName: "bell", soundVol: 0.9, prefs: { ...here, keywords: ["cake"], notif: {}, themes: here.themes.map((x) => ({ ...x, fx: neon[0], ...(neon[1] ? { scroll: neon[1] } : {}) })) } };
    const read = async () => { await p.locator(`${dlg} input[type=file][accept*=json]`).setInputFiles({ name: "friend.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) }); await note.waitFor(); };
    await read();
    const now = await t.ev("alice", all);
    t.ok("the file is in use", now[1] === "bell" && now[2] === 0.9 && now[0].theme === "paper" && same(now[0].prefs.keywords, ["cake"]) && !!now[0].prefs.themes[0].fx, now.slice(1));
    await t.ev("alice", `usGo("status"); usGo("data")`);
    await note.getByRole("button", { name: "Undo" }).click();
    const back = await t.ev("alice", all), off = Object.keys(was[0].prefs).filter((k) => !same(was[0].prefs[k], back[0].prefs[k]));
    t.ok("Undo brings back everything, my own sound too", same(back.slice(1), was.slice(1)) && !off.length && back[0].theme === was[0].theme && back[0].sound === was[0].sound, [back.slice(1), off]);
    await read(); await t.ev("alice", `setTheme("dark"); savePrefs(); usGo("status"); usGo("data")`);
    t.ok("with the next change of a setting the note goes: Undo would take that back too", !(await note.count()));
  },
  "notifications: listening to a sound": async (t) => {
    const p = await t.page("alice"), state = () => t.ev("alice", `return [window.__heard, soundPref.name]`), card = (k) => p.locator(`${dlg} .fm-opt`).filter({ has: p.locator(`input[value="${k}"]`) });
    await t.ev("alice", `window.__heard = []; previewSound = (k) => { window.__heard.push(k || soundPref.name); }; store.del("hive-sound-name"); openUserSettings("notifications")`);
    await card("chime").click({ position: { x: 60, y: 14 } });
    t.ok("a click on the one that is on plays it", same(await state(), [["chime"], "chime"]), await state());
    await card("pop").click({ position: { x: 50, y: 14 } });
    t.ok("another one plays once, and is on", same(await state(), [["chime", "pop"], "pop"]), await state());
    await card("bell").getByRole("button").click();
    t.ok("its play button only plays it", same(await state(), [["chime", "pop", "bell"], "pop"]), await state());
  },
  "buttons that did nothing don't say Saved": async (t) => {
    const p = await t.page("alice"), says = (b) => b.evaluate(async (x) => { const seen = new Set(), t0 = Date.now(); x.click(); while (Date.now() - t0 < 500) { seen.add(x.textContent.trim()); await new Promise((r) => setTimeout(r, 20)); } return [...seen].join("|"); });
    await p.evaluate(() => { navigator.clipboard.read = async () => []; class N { static permission = "granted"; } window.Notification = N; });
    await t.ev("alice", `ding = () => {}; openUserSettings("appearance")`);
    const paste = await says(p.locator(`${dlg} .ap-add`).getByRole("button", { name: "Paste" }));
    t.ok("Paste with no picture on the clipboard", !/✓|Saved/.test(paste), paste);
    await t.ev("alice", `S.swReg = null; usGo("notifications")`);
    const one = await says(row(p, "Popups are on").getByRole("button", { name: "Show me one" }));
    t.ok("Show me one", !/✓|Saved/.test(one), one);
  },
};

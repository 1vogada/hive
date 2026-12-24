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
  "keybinds: a change to what was searched for": async (t) => {
    const p = await t.page("alice"), find = p.locator(`${dlg} .us-content .ls-find input`), key = p.locator("#us-key-quick"), on = () => t.ev("alice", `return document.activeElement.id`);
    await t.ev("alice", `openUserSettings("keybinds")`);
    await find.fill("ctrl k"); await key.click(); await p.keyboard.press("Control+j"); await t.wait(80);
    t.ok("its row stays, with the focus", (await key.count()) === 1 && /J/.test(await key.innerText()) && (await on()) === "us-key-quick", [await key.count(), await on()]);
    await find.fill("ctrl j"); await t.wait(50);
    t.ok("typing again looks for it with its new keys", (await key.count()) === 1);
    await find.fill("zzz");
    t.ok("nothing found: the words name keys that are there", /ctrl j/.test(await p.locator(`${dlg} .kb-list .ls-empty`).innerText()), await p.locator(`${dlg} .kb-list .ls-empty`).innerText());
  },
  "keybinds: Reset all": async (t) => {
    const p = await t.page("alice"), all = p.locator(`${dlg} .us-head`).getByRole("button", { name: "Reset all" }), ask = p.locator("dialog[open]").last();
    await t.ev("alice", `setKey("quick", "Mod+J"); openUserSettings("keybinds")`);
    const says = t.ev("alice", `const seen = new Set(), t0 = Date.now(); while (Date.now() - t0 < 1200) { for (const b of document.querySelectorAll("#dlgUser .us-head button")) seen.add(b.textContent.trim()); await new Promise((r) => setTimeout(r, 30)); } return [...seen].join("|")`);
    await all.click(); await ask.getByRole("button", { name: "Cancel" }).click();
    t.ok("Cancel says nothing of Saved", !/Saved|✓/.test(await says), await says);
    await all.click(); await ask.getByRole("button", { name: "Reset all" }).click(); await t.wait(400);
    t.ok("afterwards the focus is on the first shortcut", (await t.ev("alice", `return [document.activeElement.className, Object.keys(prefs.keys).length]`)).join() === "kb-key,0", await t.ev("alice", `return [document.activeElement.tagName, document.activeElement.className]`));
  },
  "keybinds: the names of a Mac's keys": async (t) => {
    const p = await t.page("alice"), find = p.locator(`${dlg} .us-content .ls-find input`), key = p.locator("#us-key-quick");
    await p.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" })); await p.reload(); await t.until("alice", `return !!(window.hiveChan && cur())`);
    await t.ev("alice", `openUserSettings("keybinds")`);
    const got = [];
    for (const q of ["ctrl k", "cmd k", "Command K", "⌘ k", "⌘k", "cmd+k"]) { await find.fill(q); if (!(await key.count())) got.push(q); }
    t.ok("each of them finds ⌘ K", !got.length, got);
    await find.fill("zzz"); t.ok("nothing found: the words name keys that are there", /⌘ k/.test(await p.locator(`${dlg} .kb-list .ls-empty`).innerText()));
  },
  "chat box: Reset of the buttons": async (t) => {
    const p = await t.page("alice"), tile = p.locator(`${dlg} .cb-tile`).first(), at = () => t.ev("alice", `return document.activeElement.className`);
    await t.ev("alice", `openUserSettings("chatbox")`);
    await tile.focus(); await p.keyboard.press("Control+Shift+ArrowRight"); await t.wait(50);
    await p.locator(`${dlg} .fm-group`).filter({ hasText: "Message box buttons" }).getByRole("button", { name: "Reset" }).click(); await t.wait(100);
    t.ok("the focus goes to the first button", (await t.ev("alice", "return prefs.chat.cbLay")) === "" && /cb-tile/.test(await at()), await at());
  },
  "theme editor: undo and redo by keys": async (t) => {
    const p = await t.page("alice"), bg = () => t.ev("alice", "return ED.st.c.bg");
    await t.ev("alice", `openUserSettings("appearance"); openThemeEditor()`);
    const was = await bg();
    await t.ev("alice", `const w = document.querySelector("#dlgUser .te-main .fm-well"); w.value = "#102030"; w.dispatchEvent(new Event("input", { bubbles: true })); w.dispatchEvent(new Event("change", { bubbles: true }))`); await t.wait(500);
    await p.locator(`${dlg} .te-tool[aria-label=Undo]`).click();
    const first = await bg(); await p.keyboard.press("Control+Shift+Z");
    t.ok("Undo back to the start, then Ctrl+Shift+Z", first === was && was !== "#102030" && (await bg()) === "#102030", [was, first, await bg()]);
    await p.locator(`${dlg} .us-head h2`).click(); await p.keyboard.press("Control+z");
    t.ok("Ctrl+Z after a click beside everything", (await bg()) === was, await bg());
  },
  "theme editor: the floating preview's old place": async (t) => {
    const p = await t.page("alice");
    await t.ev("alice", `store.set("hive-ted-layout", JSON.stringify({ split: 0.3, h: 400, float: true, x: 340, y: 90, w: 500, open: {} })); openUserSettings("appearance"); openThemeEditor()`); await t.wait(500);
    const lies = await p.evaluate(() => { const r = document.querySelector("#dlgUser .te-pv.float").getBoundingClientRect(); return [...document.querySelectorAll("#dlgUser .te-main > .fm-field, #dlgUser .te-main [role=tab]")].filter((x) => { const q = x.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; }).map((x) => x.innerText); });
    t.ok("isn't over the name and the tabs", !lies.length, lies);
    const under = await p.evaluate(() => [...document.querySelectorAll("#dlgUser .save-bar button")].filter((x) => { const q = x.getBoundingClientRect(); return !x.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)); }).map((x) => x.innerText));
    t.ok("nor over the buttons that save", !under.length, under);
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
  "an empty list has the button that makes the first one, and the page's title has none": async (t) => {
    const p = await t.page("alice"), many = () => p.locator(dlg).getByRole("button", { name: "New theme" }).count(), head = () => p.locator(`${dlg} .us-head-b`).getByRole("button", { name: "New theme" }).count(), only = (label) => p.locator(`${dlg} .ap-shows`).getByText(label, { exact: true }).click();
    await t.ev("alice", `prefs.themes = []; savePrefs(); openUserSettings("appearance")`);
    t.ok("all themes: beside the title", (await many()) === 1 && (await head()) === 1, [await many(), await head()]);
    await only("Mine"); t.ok("none of my own: in the list", (await many()) === 1 && (await head()) === 0, [await many(), await head()]);
    await p.locator(dlg).getByRole("button", { name: "New theme" }).click(); await p.locator(`${dlg} .us-back`).click(); await t.wait(100);
    t.ok("back from the editor the focus is on it", /New theme/.test(await t.ev("alice", `return document.activeElement.textContent`)), await t.ev("alice", `return document.activeElement.outerHTML.slice(0, 120)`));
    await only("All"); t.ok("all again: beside the title", (await many()) === 1 && (await head()) === 1, [await many(), await head()]);
    await t.ev("alice", `menuSetQuick("message", []); usGo("menus", "", "message")`);
    const add = p.locator(dlg).getByRole("button", { name: "Add", exact: true });
    t.ok("a menu without quick buttons: in the list", (await add.count()) === 1 && (await p.locator(`${dlg} .ls-empty`).getByRole("button", { name: "Add" }).count()) === 1, await add.count());
  },
  "menus: a phone is told to hold and tap (phone)": async (t) => {
    await t.page("alice"); await t.ev("alice", `openUserSettings("menus")`);
    const says = await t.ev("alice", `return [...document.querySelectorAll("#dlgUser .us-content [data-sub]")].map((r) => r.innerText.replace(/\\s*\\n\\s*/g, ": "))`);
    t.ok("the list of menus", says.length > 8 && !says.some((x) => /click/i.test(x)) && says.some((x) => /^Message: Hold a message$/.test(x)), says); // (there is no ⋯ on a message without a mouse)
    await t.ev("alice", `usGo("menus", "", "server")`);
    const lead = await t.ev("alice", `return document.querySelector("#dlgUser .us-lead-in").innerText`);
    t.ok("and the page of one", /Hold a server, or tap its name/.test(lead), lead);
  },
  "chat box: the buttons in the drawer keep their whole names on a small phone (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), wide = `(text, like) => { const s = document.createElement("span"); s.textContent = text; s.style.cssText = "position:absolute;white-space:nowrap;font:" + like.font; document.body.append(s); const n = s.getBoundingClientRect().width; s.remove(); return n; }`;
    for (const w of [320, 360, 375, 390]) {
      await p.setViewportSize({ width: w, height: 700 });
      await t.ev("alice", `cbDrawerShow("main", true)`); await t.wait(120);
      const dr = await t.ev("alice", `const wide = ${wide}; return [...document.querySelectorAll(".cb-drawer .icon-btn")].filter((b) => b.getClientRects().length).map((b) => [b.dataset.short, wide(b.dataset.short, getComputedStyle(b, "::after")) <= b.clientWidth - 2 * parseFloat(getComputedStyle(b).paddingLeft)])`);
      await t.ev("alice", `cbDrawerShow("main", false); openUserSettings("chatbox")`); await t.wait(120);
      const us = await t.ev("alice", `const wide = ${wide}; return [...document.querySelectorAll("#dlgUser .cb-lay-list.dr .cb-tile-name")].map((n) => [n.textContent, wide(n.textContent, getComputedStyle(n)) <= n.parentNode.clientWidth - 2 * parseFloat(getComputedStyle(n.parentNode).paddingLeft)])`);
      await t.ev("alice", `$("dlgUser").close()`);
      t.ok(`${w} wide`, dr.length > 9 && us.length > 9 && [...dr, ...us].every((x) => x[1]), { drawer: dr.filter((x) => !x[1]).map((x) => x[0]), settings: us.filter((x) => !x[1]).map((x) => x[0]) });
    }
  },
  "the list of settings pages is one stop of Tab, and the arrows move in it": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    const at = () => t.ev("alice", `const a = document.activeElement; return (a.matches(".us-tab") ? "list: " : a.closest(".us-body") ? "page: " : a.closest(".us-nav") ? "nav: " : "elsewhere: ") + (a.getAttribute("aria-label") || a.innerText || a.placeholder || "").trim().split("\\n")[0]`);
    const press = async (k) => { await p.keyboard.press(k); await t.wait(30); return at(); };
    for (const [what, open, name] of [["mine", `openUserSettings("appearance")`, "Appearance"], ["the server's", `openServerSettings(s, "roles")`, "Roles"]]) {
      await t.ev("alice", open); await t.wait(100);
      const first = await at(), next = [await press("Tab"), await press("Tab")]; // (under mine there is also "What's new")
      t.ok(`${what}: Tab goes on to the page`, first === "list: " + name && !next.some((x) => /^list/.test(x)) && /^page: /.test(next[1]), [first, ...next]);
      const back = [await press("Shift+Tab"), await press("Shift+Tab")].filter((x) => /^list/.test(x))[0], down = await press("ArrowDown"), up = await press("ArrowUp"), over = await press("Shift+Tab");
      t.ok(`${what}: back again, and the arrows move in it`, back === first && /^list: /.test(down) && down !== first && up === first && /^nav: /.test(over), [back, down, up, over]);
      await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close()`); await t.wait(80);
    }
  },
  // (Android's back closes the window on top by a request of the browser's own; Escape is one too when Hive doesn't take the key first)
  "a phone's back goes from a page to the list of pages, then out (phone)": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    await p.evaluate(() => addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopImmediatePropagation(); }, true));
    const at = () => t.ev("alice", `const d = document.querySelector("dialog.us-dlg[open]"); return !d ? "out" : d.querySelector(".us-wrap.in-section") ? d.querySelector(".us-head h2").textContent : "the list"`);
    const back = async () => { await p.keyboard.press("Escape"); await t.wait(200); return at(); };
    for (const [what, open, name] of [["my settings", `openUserSettings()`, "Appearance"], ["the server's", `openServerSettings(s)`, "Roles"], ["a channel's", `openChannelSettings(s, s.current)`, "Permissions"]]) {
      await t.ev("alice", open); await t.wait(100); await p.locator("dialog.us-dlg[open] .us-tab").filter({ hasText: name }).first().click(); await t.wait(100);
      const steps = [await at(), await back(), await back()];
      t.ok(what, steps.join() === `${name},the list,out`, steps);
    }
    // what isn't saved holds it back, as it does the page's own way back
    await t.ev("alice", `openServerSettings(s, "overview")`); await t.wait(100);
    await p.locator("#dlgServer .us-content input[type=text]").first().fill("Another name"); await t.wait(100);
    const held = await back(); t.ok("with something that isn't saved it stays", held === "Overview" && (await p.locator("#dlgServer .us-content input[type=text]").first().inputValue()) === "Another name", held);
  },
  "the search box over the list of pages shows its words, in a narrow window too": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    for (const w of [1024, 820]) {
      await p.setViewportSize({ width: w, height: 700 });
      for (const [what, open] of [["mine", `openUserSettings("account")`], ["the server's", `openServerSettings(s, "overview")`], ["a channel's", `openChannelSettings(s, s.current)`]]) {
        const r = await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d.close(); ${open}; const i = [...document.querySelectorAll("dialog[open] input.set-q")].pop(), c = getComputedStyle(i), x = document.createElement("canvas").getContext("2d"); x.font = c.font; return [i.placeholder, Math.ceil(x.measureText(i.placeholder).width), Math.floor(i.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight))]`);
        t.ok(`${what}, ${w} wide`, r[0] && r[1] <= r[2], r);
      }
    }
  },
  "large emoji have the room they need, also in compact messages": async (t) => {
    await t.server({ people: [] });
    await t.ev("alice", `await sendEvent(s, s.current, { k: "msg", t: "\u{1F389}\u{1F389}" }); await sendEvent(s, s.current, { k: "msg", t: "\u{1F44D}" })`);
    await t.until("alice", `return document.querySelectorAll("#log .text.jumbo").length === 2`);
    const lines = () => t.ev("alice", `return [...document.querySelectorAll("#log .text.jumbo")].map((e) => parseFloat(getComputedStyle(e).lineHeight) / parseFloat(getComputedStyle(e).fontSize))`); // (an emoji font draws them about 1.2 high)
    let l = await lines(); t.ok("their line is as high as they are, so they don't lie on the words above and under them", l.every((x) => x >= 1.19), l);
    await t.ev("alice", `prefs.look.compact = true; savePrefs(); applyLook()`);
    l = await lines(); t.ok("and higher in compact messages, where no space is left between the rows", l.every((x) => x >= 1.4), l);
  },
  "compact messages in bubbles: a short message keeps the whole name": async (t) => {
    await t.server({ people: ["bob"], protect: false });
    await t.ev("bob", `await sendEvent(s, s.current, { k: "msg", t: "Hi" })`);
    await t.ev("alice", `prefs.look.compact = true; savePrefs(); applyLook(); setMsPref("bub", "on")`);
    await t.until("alice", `return [...document.querySelectorAll("#log .msg .who")].some((e) => e.textContent.includes("Bob"))`);
    const w = await t.ev("alice", `const e = [...document.querySelectorAll("#log .msg .who")].find((e) => e.textContent.includes("Bob")); return [e.clientWidth, e.scrollWidth]`);
    t.ok("the bubble is as wide as the name needs", w[1] - w[0] <= 1 && w[0] > 15, w);
  },
  "a server or a channel muted for an hour: its menu says until when": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), value = async () => { const r = (await t.text("alice", ".mn .mn-i")).find((x) => /^Notify me/.test(x)); return (r || "").replace(/^Notify me ?\|? ?/, ""); };
    for (const [what, open] of [["a channel", `channelMenu(s, s.current, { x: 200, y: 60 })`], ["the server", `serverMenuAt(s, { x: 200, y: 60 })`]]) {
      await t.ev("alice", open); await t.wait(100); const before = await value(); await p.getByRole("menuitem", { name: /^Notify me/ }).first().click(); await t.wait(150); await p.getByText("1 hour", { exact: true }).click(); await t.wait(100);
      await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await t.wait(200); await t.ev("alice", open); await t.wait(100);
      t.ok(what, !/until/.test(before) && /^Muted until .*\d/.test(await value()), [before, await value()]); await p.keyboard.press("Escape"); await t.wait(150);
    }
  },
  "a channel of a muted server: its menu says that it's the server, and until when": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice");
    // (what Mute and Notify me say in the menu of #design)
    const menu = async () => { await t.ev("alice", `channelMenu(s, chan("design").id, { x: 200, y: 60 })`); await t.wait(100); const l = await t.ev("alice", `const l = [...document.querySelectorAll(".mn [role^=menuitem]")].filter((e) => e.getClientRects().length); return ["Mute", "Notify me"].map((w) => { const e = l.find((e) => (e.getAttribute("aria-label") || e.innerText).startsWith(w)); return e ? (e.getAttribute("aria-label") || e.innerText.replace(/\\s*\\n\\s*/g, ", ")) + ", " + e.getAttribute("aria-checked") : "none"; })`);
      await p.getByRole("menuitem", { name: /^Notify me/ }).first().click(); await t.wait(120); const deep = (await t.text("alice", ".mn .mn-i")).filter((x) => /^As the server/.test(x)); await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await t.wait(150); return [...l, ...deep]; };
    const none = await menu(); t.ok("nothing is muted", none[0] === "Mute, false" && /^Notify me, All messages/.test(none[1]), none);
    await t.ev("alice", `setLevel("s", s.id, "none", 60)`); const hour = await menu(); t.ok("the server for an hour", /^Mute, Muted with the server until .*\d.*, true$/.test(hour[0]) && /^Notify me, Muted until .*\d/.test(hour[1]) && /Muted until .*\d/.test(hour[2]), hour);
    await t.ev("alice", `setLevel("s", s.id, "none")`); const on = await menu(); t.ok("the server, without an end", on[0] === "Mute, Muted with the server, true" && /^Notify me, Nothing/.test(on[1]), on);
    await t.ev("alice", `setLevel("c", chan("design").id, "none")`); const own = await menu(); t.ok("the channel too, by hand", own[0] === "Mute, Until you switch it off, true", own);
    await t.ev("alice", `setLevel("c", chan("design").id, "none", 60)`); const both = await menu(); t.ok("the channel for an hour", /^Mute, Muted until .*\d.*, true$/.test(both[0]), both);
    await t.ev("alice", `setLevel("c", chan("design").id, null); setLevel("s", s.id, "all"); await sendGov(s, { k: "channel-settings", id: chan("design").id, notif: "none" })`); await t.wait(300); const first = await menu(); t.ok("a channel that is silent to begin with, in a server that isn't", first[0] === "Mute, Until you switch it off, true" && /Nothing/.test(first[2]), first);
  },
  "settings search: the way people put it, with words that are in no setting's name": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), first = async (w) => { await p.locator("dialog[open]").last().getByPlaceholder("Search settings").fill(w); await t.wait(60); return ((await t.text("alice", "dialog[open] .set-hit"))[0] || "nothing").split(" | ")[0]; };
    await t.ev("alice", `openUserSettings("account")`);
    const l = {}; for (const w of ["turn off notifications", "change my name", "send with enter", "hide my status", "link preview", "log out"]) l[w] = await first(w);
    t.ok("your own settings", same(Object.values(l), ["Notifications & Sounds", "Display name", "Sending", "Appear offline (Invisible)", "Video embeds", "Sign out of this device"]), l);
    await t.ev("alice", `$("dlgUser").close(); openServerSettings(s, "overview")`); t.ok("the server's", same([await first("give someone a role"), await first("who deleted")], ["Members", "Audit log"]), [await first("give someone a role"), await first("who deleted")]);
    await t.ev("alice", `$("dlgServer").close(); openChannelSettings(s, s.current, "overview")`); t.ok("the channel's", (await first("hide the channel")) === "Private channel", await first("hide the channel"));
    t.ok("what isn't there still finds nothing", (await first("the pizza")) === "nothing", await first("the pizza"));
  },
  "a theme whose accent is nearly the page's colour: what has the focus and what is chosen can be seen": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    // (how much an edge stands out from the window it is on: 3 is what anybody can see)
    const against = (find, prop) => t.ev("alice", `const cx = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), lum = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const [r, g, b] = [...cx.getImageData(0, 0, 1, 1).data].map((x) => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const w = document.querySelector("dialog.dlg[open]"), a = lum(getComputedStyle(w.querySelector("${find}") || document.querySelector("${find}"))["${prop}"]), b = lum(getComputedStyle(w).backgroundColor); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)`);
    for (const [name, c] of [["dark", { bg: "#17181c", panel: "#1f2126", text: "#e8e6e1", accent: "#1c2340" }], ["light", { bg: "#ffffff", panel: "#ffffff", text: "#1c1a16", accent: "#fff1c2" }]]) {
      await t.ev("alice", `saveCustomTheme({ id: "", name: "Mine", c: ${JSON.stringify(c)} }); addChannelFlow(s)`); await t.until("alice", `return document.activeElement?.matches("dialog.dlg[open] .fm-box input")`);
      const box = await against(".fm-box:focus-within", "borderTopColor"), tile = await against(".cards .fm-opt.on", "borderTopColor"); await p.keyboard.press("Tab"); await t.wait(80); const ring = await against(":focus-visible", "outlineColor");
      t.ok(name + ": the box, the chosen tile, the ring", box >= 3 && tile >= 3 && ring >= 3, { box, tile, ring }); await p.keyboard.press("Escape"); await t.wait(200);
    }
  },
  "the theme that follows the device has the same name everywhere": async (t) => {
    const p = await t.page("alice"), names = [];
    await t.ev("alice", `setTheme("system"); openUserSettings("appearance")`); names.push(await t.ev("alice", `return document.querySelector("#dlgUser .us-content input[value=system]").closest("label").innerText.trim()`));
    await t.ev("alice", `usGo("accessibility")`); names.push(await t.ev("alice", `return document.querySelector("#dlgUser .us-content input[value=system]").closest("label").innerText.trim().split("\\n")[0]`));
    await t.ev("alice", `$("dlgUser").close(); $("meAvatar").click()`); await t.wait(150); const row = p.getByRole("menuitem", { name: /^Theme/ }).first(); names.push((await row.innerText()).trim().split("\n").pop());
    await row.click(); await t.wait(150); names.push(await t.ev("alice", `return [...document.querySelectorAll(".mn .mn-i[aria-checked=true] .mn-t")].pop().textContent`));
    t.ok("Appearance, Accessibility, my menu and its list", names.length === 4 && new Set(names).size === 1, names);
  },
};

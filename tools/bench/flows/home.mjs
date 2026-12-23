// home and what belongs to you: the encrypted backup, setting up, friends, Notes to self, your profile, folders, signing in

// Someone who is signed in (kim, or an account of their own), made without the slow stretching of a password. who: her devices
const AUTH = "ab".repeat(32);
const kim = async (t, who = ["alice"]) => {
  for (const [i, w] of who.entries()) await t.ev(w, `await idVault.open(new Uint8Array(32).fill(7)); const r = await accountRpc("${i ? "hive_login" : "hive_signup_v2"}", { p_username: "kim", ${i ? `p_password: "${AUTH}"` : `p_auth: "${AUTH}", p_rc_auth: "${AUTH}", p_vault: null`} }); account.set(r.token, r.username); await settingsSync.load(); await settingsSync.flush();`);
};
// no connection to the account, and one again (the errors that belong to that are no finding)
const cut = (t, who) => t.ev(who, `window.__net ||= demoAccountRpc; demoAccountRpc = async () => { throw new TypeError("Failed to fetch"); };`);
const back = async (t, who) => { await t.ev(who, `demoAccountRpc = window.__net;`); calm(t); };
const calm = (t, re = /Couldn't reach the server/) => { for (let i = t.errors.length; i--;) if (re.test(t.errors[i])) t.errors.splice(i, 1); };
// what the small message at the bottom says from now on
const hear = (t, who) => t.ev(who, `window.__said = []; const el = $("toast"), on = () => { const x = el.classList.contains("show") ? el.textContent : ""; if (x && __said.at(-1) !== x) __said.push(x); }; el.classList.remove("show"); new MutationObserver(on).observe(el, { childList: true, attributes: true, characterData: true, subtree: true });`);
const said = async (t, who) => { const v = await t.ev(who, `const v = __said; __said = []; $("toast").classList.remove("show"); return v;`); return v; };

// ---- the backup: the window up to its password, and the files that came out
const FILE_PW = "green tractor umbrella";
const backup = async (t) => {
  const p = await t.page("alice");
  if (!t.files) { t.files = []; p.on("download", (d) => t.files.push(d.suggestedFilename())); }
  await t.ev("alice", `backupFlow();`); await t.click("alice", "#dlgBackupOk"); await p.fill("#bkPw", FILE_PW); await p.fill("#bkPw2", FILE_PW);
};
const SLOW = `window.__chats ||= bkChats; bkChats = async (...a) => { await new Promise((r) => setTimeout(r, 500)); return window.__chats(...a); };`;
const strip = (t) => t.ev("alice", `return !!$("exportBar")`);

// ---- Notes to self of someone with hidden notes, one of them there. Making their key takes 300 ms longer than it does
const HID_PW = "hidden hidden 77";
const HID_REC = `const salt = crypto.getRandomValues(new Uint8Array(16)), key = await window.__key("${HID_PW}", salt, 100000); await hidSaveRec({ v: 1, salt: b64u(salt), it: 100000, chk: await seal(key, HID_CHK, { ok: 1 }) }); NV.hk = key; NV.hid = true; await notesSend("THE HIDDEN ONE"); hidLock();`;
const hidden = async (t, set = true) => {
  await t.server({ people: [] }); await kim(t);
  await t.ev("alice", `window.__key = hidKey; hidKey = async (...a) => { const k = await window.__key(...a); await new Promise((r) => setTimeout(r, 300)); return k; }; openNotes(); await notesLoad(); ${set ? HID_REC : ""}`);
  await hear(t, "alice");
  return t.page("alice");
};

// alice and bob, who share a server, are friends → who they are
const friends = async (t) => {
  const ids = { alice: await t.ev("alice", `return ID.uid`), bob: await t.ev("bob", `return ID.uid`) };
  for (const [w, o] of [["alice", "bob"], ["bob", "alice"]]) await t.ev(w, `const ro = s.g.roster.get("${ids[o]}"); await friendAdd(ro.uid, ro.ek, ro.name);`);
  await t.until("alice", `return friendsList().length`);
  return ids;
};

export const cases = {
  "a file dropped where nothing takes it doesn't open instead of Hive": async (t) => {
    await t.server({ people: [] });
    const over = (sel) => t.ev("alice", `const d = new DataTransfer(); d.items.add(new File(["x"], "x.txt", { type: "text/plain" })); const e = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: d }); document.querySelector(${JSON.stringify(sel)}).dispatchEvent(e); return e.defaultPrevented`);
    t.ok("on the list of channels", await over("#channels"));
    await t.ev("alice", "openHome()"); await t.wait(200);
    t.ok("on Home", await over("#homePage"));
    const text = await t.ev("alice", `const d = new DataTransfer(); d.setData("text/plain", "words"); const e = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: d }); document.querySelector("#homePage").dispatchEvent(e); return e.defaultPrevented`);
    t.ok("words dragged about are none of its business", text === false, text);
  },
  "backup: stopped while it is being made": async (t) => {
    await t.server({ people: [] }); await kim(t); await t.ev("alice", SLOW);
    await backup(t); await hear(t, "alice");
    await t.click("alice", "#dlgBackupOk"); await t.until("alice", `return /Making/.test($("dlgBackup").innerText)`); await t.click("alice", "#dlgBackup .dlg-foot button", "Stop");
    const now = await said(t, "alice"); await t.wait(1400);
    t.ok("it says that it was stopped", now.length === 1 && now[0] === "Stopped. No backup was made", now);
    const later = await said(t, "alice");
    t.ok("and nothing else later on", later.length === 0, later);
    t.ok("no file, and no device says that there is one", !t.files.length && !(await strip(t)), t.files);
  },
  "backup: no connection, then one again": async (t) => {
    await t.server({ people: [] }); await kim(t); await backup(t); await cut(t, "alice"); await hear(t, "alice");
    await t.click("alice", "#dlgBackupOk");
    const words = await t.until("alice", `const x = document.querySelector("#dlgBackup .dlg-say"); return x && !x.hidden && x.textContent`);
    t.ok("the window says why there is none", /^Not made: couldn't reach the server/.test(words), words);
    await t.wait(300);
    const v = await said(t, "alice");
    t.ok("nothing says that it is done", v.length === 0, v);
    t.ok("the password is still there", await t.ev("alice", `return $("bkPw").value`) === FILE_PW);
    await back(t, "alice"); await t.click("alice", "#dlgBackupOk");
    await t.until("alice", `return /EXPORTED/.test($("dlgBackup").innerText)`); await t.wait(300);
    t.ok("then it is made: one file, and the window says so", t.files.length === 1 && (await said(t, "alice")).length === 0 && await strip(t), t.files);
  },
  "backup: the window closed when it is too late to stop it": async (t) => {
    await t.server({ people: [] }); await kim(t); await backup(t); await hear(t, "alice");
    await t.ev("alice", `window.__net = demoAccountRpc; demoAccountRpc = async (fn, a) => { if (fn === "hive_set" && a.p_key === "exports") await new Promise((r) => setTimeout(r, 500)); return window.__net(fn, a); };`);
    await t.click("alice", "#dlgBackupOk"); await t.until("alice", `return /Telling your devices/.test($("dlgBackup").innerText)`);
    t.ok("Stop can't be pressed any more", await t.ev("alice", `return document.querySelector("#dlgBackup .dlg-foot button").disabled`));
    await t.click("alice", "#dlgBackup .dlg-x");
    const words = await t.until("alice", `const d = $("dlgBackup"); return d && /EXPORTED/.test(d.innerText) && d.innerText`);
    t.ok("the file comes, and it says so", /outside Hive/.test(words) && t.files.length === 1 && (await said(t, "alice")).length === 0, [words, t.files]);
  },
  "backup: notes that can't be read": async (t) => {
    await t.server({ people: [] }); await kim(t); await backup(t);
    await t.ev("alice", `window.__net = demoAccountRpc; demoAccountRpc = async (fn, a) => { if (fn === "hive_notes_list") throw new TypeError("Failed to fetch"); return window.__net(fn, a); };`);
    await t.click("alice", "#dlgBackupOk"); const words = await t.until("alice", `const d = $("dlgBackup"); return /EXPORTED/.test(d.innerText) && d.innerText`); calm(t);
    t.ok("the window says that they aren't in it", /isn't complete[\s\S]*Notes to self/.test(words), words);
  },

  "set-up: the browser's question about notifications stays unanswered": async (t) => {
    await t.ev("alice", `const N = function () {}; Object.defineProperty(N, "permission", { get: () => window.__perm || "default" }); N.requestPermission = () => new Promise((r) => { window.__answer = (p) => { window.__perm = p; r(p); }; }); Object.defineProperty(window, "Notification", { value: N, configurable: true, writable: true });
      setupWizard({ again: true, step: "notify" });`);
    const title = () => t.ev("alice", `return $("setupTitle").textContent`), press = (words) => t.click("alice", "#dlgSetup .dlg-foot button", words), at = async () => { await t.wait(120); return title(); };
    const asks = await at();
    await press("Turn on notifications"); await t.until("alice", `return /Your browser asks/.test($("dlgSetup").innerText)`);
    await press("Back"); const before = await at();
    t.ok("Back goes back", before === "Pick a look", before);
    await press("Next"); await press("Turn on notifications"); await press("Not now"); const after = await at();
    t.ok("Not now goes on", asks !== after && /server/.test(after), [asks, after]);
    await t.ev("alice", `__answer("granted");`); const late = await at();
    t.ok("an answer after that changes nothing", late === after, late);
    await press("Back"); const on = await at();
    t.ok("but the step knows it", on === "Notifications are on", on);
  },

  "friends: every way to them, while Notes to self was the last thing open on Home": async (t) => {
    await t.server({ people: [] }); await kim(t);
    const p = await t.page("alice"), here = `$("homePage").hidden ? "" : $("homePage").innerText`;
    const way = async (what, tab, go, words) => {
      await t.ev("alice", `openNotes(); openServer(s.id); DM.tab = "all";`);
      await go();
      const v = await t.until("alice", `const x = ${here}; return ${words}.test(x) && DM.view === "friends" && DM.tab === "${tab}"`, 1200);
      t.ok(what, v === true, await t.ev("alice", `return [DM.view, DM.tab, (${here}).slice(0, 80)]`));
      await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) (d._w || d).close(); closeMenu();`);
    };
    const ADD = "/Add a friend[^]*By their Hive username/";
    await way("Ctrl+K", "add", async () => { await p.keyboard.press("Control+k"); await p.keyboard.type("add a friend"); await p.waitForTimeout(150); await p.keyboard.press("Enter"); }, ADD);
    await way("the menu of Home", "add", async () => { await t.ev("alice", `openHome();`); await p.locator(".server-title").click({ button: "right" }); await t.click("alice", ".mn-i", "Add a friend"); }, ADD);
    await way("a new group, without friends", "add", async () => { await t.ev("alice", `groupCreateFlow();`); await t.click("alice", "#dlgPickFriends .ls-empty button", "Add a friend"); }, ADD);
    await way("the settings of online alerts, without friends", "add", async () => { await t.ev("alice", `prefs.fon.on = true; prefs.fon.all = false; openUserSettings("notifications");`); await t.click("alice", "#dlgUser .fm-row", "No friends yet"); }, ADD);
    await way("the last step of the set-up", "add", async () => { await t.ev("alice", `setupWizard({ again: true, step: "start" });`); await t.click("alice", "#dlgSetup .ls-main", "Add a friend"); }, ADD);
    await way("a friend request that came in", "pending", () => t.ev("alice", `const was = socialNotify, mia = [...ID.uid].reverse().join(""); let go = null; socialNotify = (a, b, f) => { go = f; }; prefs.frFrom = "everyone"; await socialEvent(mia, { k: "freq", ts: Date.now(), n: "Mia" }, true); socialNotify = was; go();`), "/Requests/");
    await way("the list on the left", "all", async () => { await t.ev("alice", `openHome();`); await t.click("alice", "li[data-home=friends]"); }, "/No friends yet|All/");
  },
  // their Hive takes nothing that was signed at another time, and mine said "Friend request sent"
  "friends: a request from a computer with a wrong clock": async (t) => {
    await t.server({ people: ["bob", "carol"] });
    const add = (who, off) => t.ev(who, `const real = Date.now.bind(Date), r = [...s.g.roster.values()].find((x) => x.name === "Alice"); Date.now = () => real() + ${off}; CLOCK.off = 0; const says = await friendAdd(r.uid, r.ek, r.name).catch((e) => fbText(e, "Not sent")); return [says, peerOf(r.uid).st]`);
    const hour = await add("bob", 36e5), month = await add("carol", -30 * 864e5);
    t.ok("an hour ahead: it gets there", (await t.until("alice", `const p = peerOf(uid("Bob")); return !!p && p.st === "in"`, 2500)) === true, hour);
    await t.ev("alice", 'return friendAccept(uid("Bob"))');
    t.ok("and he hears the answer", (await t.until("bob", "return friendsList().length", 2500)) === 1);
    t.ok("a month behind: it isn't sent, and says why", /^Not sent: the clock of this device is wrong/.test(month[0]) && month[1] === "none", month);
  },
  // what is noted before Hive knows the time is an hour ahead of what comes after it
  "friends: a conversation and a group on a computer whose clock is an hour ahead": async (t) => {
    await t.server({ people: ["bob"] }); await friends(t);
    const open = () => t.ev("alice", "return dmOpen(friendsList()[0])"), group = () => t.ev("alice", 'return groupCreate([friendsList()[0].uid], "Trip").catch((e) => fbText(e, "Not made"))');
    await t.ev("alice", "const real = Date.now.bind(Date); Date.now = () => real() + 36e5; CLOCK.off = 0; return 0");
    const says = await group(); await t.ev("alice", "await socialApply(); return 0");
    t.ok("a group that couldn't be made doesn't come back by itself", (await t.ev("alice", 'return [...S.servers.values()].filter((v) => v.dm && v.dm.kind === "group").length')) === 0, says);
    await t.ev("alice", "CLOCK.off = 0; await dmOpenWith(friendsList()[0].uid); dmClose(dmServerOf(friendsList()[0].uid)); return 0");
    t.ok("a conversation can be closed right after it was opened", (await open()) === false);
    await t.ev("alice", "const u = friendsList()[0].uid; CLOCK.off = 0; dmClose(dmServerOf(u)); CLOCK.off = -36e5; await dmOpenWith(u); return 0"); // (closed as the first thing, and known since)
    t.ok("and be opened right after it was closed", (await open()) === true);
  },
  "friends: the welcome page of someone without a server, after Notes to self": async (t) => {
    await kim(t); await t.ev("alice", `openNotes(); S.home = false; S.current = null; renderAll();`);
    await t.click("alice", "#welcome .ls-main", "Add a friend"); await t.wait(150);
    const v = await t.ev("alice", `return [DM.view, DM.tab, $("homePage").innerText.slice(0, 80)]`);
    t.ok("the friends page shows", v[0] === "friends" && v[1] === "add" && /Add a friend/.test(v[2]), v);
  },
  "friends: the menu of Home (phone)": async (t) => {
    await kim(t); await t.ev("alice", `openNotes(); $("app").classList.add("show-side");`); await t.wait(250);
    await t.click("alice", "#serverMenu"); await t.click("alice", ".mn-i", "Add a friend"); await t.wait(350);
    const v = await t.ev("alice", `const b = $("homePage").querySelector(".home-add input"), r = b && b.getBoundingClientRect(); return { view: DM.view, side: $("app").classList.contains("show-side"), box: !!r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b };`);
    t.ok("the page is in front of the list", v.view === "friends" && !v.side && v.box, v);
  },

  "hidden notes: closed or left while they unlock": async (t) => {
    const p = await hidden(t), open = () => t.ev("alice", `return { open: !!NV.hk || NV.hid, shown: /THE HIDDEN ONE/.test($("homePage").innerText), text: [...NV.rows.values()].some((r) => r.t === "THE HIDDEN ONE") }`);
    const none = (v) => !v.open && !v.shown && !v.text, unlock = async () => { await t.ev("alice", `openNotes(); hidUnlock();`); await t.until("alice", `return !!$("dlgInputField")`); await p.fill("#dlgInputField", HID_PW); await p.keyboard.press("Enter"); await t.wait(60); };
    await unlock(); await p.keyboard.press("Escape"); await t.wait(500);
    const a = await open();
    t.ok("Esc: they stay locked", none(a) && (await said(t, "alice")).length === 0, a);
    await unlock(); await p.keyboard.press("Escape"); await t.ev("alice", `openServer(s.id);`); await t.wait(400); await t.ev("alice", `openNotes();`);
    const b = await open();
    t.ok("Esc and off to a server: locked when I come back", none(b), b);
    await unlock(); await t.ev("alice", `openServer(s.id);`); await t.wait(500);
    const c = await t.ev("alice", `return [!!NV.hk, !!document.querySelector("dialog[open]")]`);
    t.ok("left with the window open: locked, and the window is gone", !c[0] && !c[1], c);
    await unlock(); await t.until("alice", `return !!NV.hk && !$("dlgInputField")`);
    const d = await open();
    t.ok("without all that they open", d.open && d.shown, d);
  },
  "hidden notes: closed while their password is set or changed": async (t) => {
    const p = await hidden(t, false), rec = () => t.ev("alice", `const r = await hidRecord(); return r && r.salt`), type = async (pw) => { await t.until("alice", `return !!$("dlgInputField")`); await p.fill("#dlgInputField", pw); await p.locator("#dlgInput input[type=password]").nth(1).fill(pw); await p.keyboard.press("Enter"); await t.wait(60); };
    await t.ev("alice", `hidUnlock();`); await type(HID_PW); await p.keyboard.press("Escape"); await t.wait(1200);
    t.ok("Esc at the first password: none is set", !(await rec()) && !(await t.ev("alice", `return !!NV.hk`)));
    await t.ev("alice", HID_REC); const was = await rec(); await t.ev("alice", `NV.hk = await window.__key("${HID_PW}", unb64u((await hidRecord()).salt), 100000); hidShow(true); hidChangePw();`);
    await type("another password 5"); await p.keyboard.press("Escape"); await t.wait(1200);
    t.ok("Esc at a new one: the old one counts", !!was && (await rec()) === was && (await said(t, "alice")).length === 0);
  },

  "profile: a nickname and a picture in the group or conversation that is open": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), srv = t.srv;
    const ids = await friends(t);
    const group = await t.ev("alice", `const g = await groupCreate(["${ids.bob}"], "Weekend trip"); const v = [...S.servers.values()].find((x) => x.dm && x.dm.kind === "group"); await openServer(v.id); return v.id;`);
    const one = () => t.text("alice", "#dlgProfileEdit .pf-one"), live = () => t.text("alice", "#dlgProfileEdit .pf-live .ls-tab");
    await t.ev("alice", `editProfileDialog();`); const a = (await one())[0] || "";
    t.ok("the group is there and picked", /^Only in one place/.test(a) && /Weekend trip/.test(a) && /For this group only/.test(a), a);
    await p.locator("#dlgProfileEdit .pf-one input:not([type=hidden])").first().fill("Captain"); await t.click("alice", "#dlgProfileEdit .dlg-foot button", "Save");
    t.ok("the nickname is there in the group, and nowhere else", await t.until("bob", `const g = S.servers.get("${group}"); return g && nickOf(g, "${ids.alice}") === "Captain" && !nickOf(S.servers.get("${srv}"), "${ids.alice}")`) === true, await t.ev("bob", `return [...S.servers.values()].map((x) => [x.name, nickOf(x, "${ids.alice}")])`));
    await t.until("alice", `return !$("dlgProfileEdit")`);
    await t.ev("alice", `await dmOpenWith("${ids.bob}");`); await t.until("alice", `return cur() && cur().dm && cur().dm.kind === "dm" && !!cur().g`);
    await t.ev("alice", `editProfileDialog();`); const b = (await one())[0] || "";
    t.ok("so are the direct messages that are open", /Bob/.test(b) && /For this conversation only/.test(b) && !/Weekend trip/.test(b), b);
    await t.ev("alice", `$("dlgProfileEdit")._w.close(); openServer("${srv}"); editProfileDialog();`); const c = (await one())[0] || "";
    t.ok("in a server only the servers", /^Only in Bench/.test(c) && /For this server only/.test(c), [c, await live()]);
  },

  "profile: the tabs over the card, with the keyboard": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), on = () => t.ev("alice", `const a = document.activeElement; return a.matches("#dlgProfileEdit .pf-live .ls-tab.on") && a.innerText`);
    await t.ev("alice", `editProfileDialog(); await new Promise((r) => setTimeout(r, 150)); document.querySelector("#dlgProfileEdit .pf-live .ls-tab.on").focus();`);
    const v = [await on()]; for (let i = 0; i < 2; i++) { await p.keyboard.press("ArrowRight"); v.push(await on()); }
    t.ok("the focus goes along, each time", v.join() === "Everywhere,Bench,Everywhere", v);
    const names = await t.ev("alice", `return [...document.querySelectorAll("#dlgProfileEdit .fm-sw")].map((b) => b.getAttribute("aria-label") || b.title)`);
    t.ok("no two colours of the banner have the same name", new Set(names).size === names.length && names.includes("The colour Hive gave you"), names);
  },

  "folder: all my servers in it, and direct messages beside them": async (t) => {
    await t.server({ people: ["bob"] }); const p = await t.page("alice"), ids = await friends(t);
    await t.ev("alice", `await dmOpenWith("${ids.bob}"); await createServer("Second"); openServer("${t.srv}"); folderDialog(null, railOrder());`); await t.until("alice", `return !!$("dlgFolder")`); await t.wait(250);
    const add = () => t.ev("alice", `return [...document.querySelectorAll("#dlgFolder button")].filter((b) => /Add servers/.test(b.textContent)).map((b) => [b.disabled, b.title, !!b.closest(".ls-empty")])`);
    const names = () => t.ev("alice", `return [...document.querySelectorAll("#dlgFolder .ls-row .ls-t")].map((x) => x.textContent)`);
    const a = await add(); t.ok("there is no server left to add, and it says so", a.length === 1 && a[0][0] && a[0][1] === "All your servers are in it", a);
    t.ok("no card in a card, no hole above the buttons", await t.ev("alice", `const d = $("dlgFolder"), b = d.querySelector(".dlg-body"), l = d.querySelector(".ls"), hole = b.getBoundingClientRect().bottom - l.getBoundingClientRect().bottom - parseFloat(getComputedStyle(b).paddingBottom); return !l.parentElement.closest(".fm-card:not(.bare)") && Math.abs(hole) < 4 || [hole, l.parentElement.className]`) === true);
    await p.locator("#dlgFolder .ls-grip").first().focus(); await p.keyboard.press("ArrowDown"); const o = await names(), f = await t.ev("alice", `const r = document.activeElement.closest("#dlgFolder .ls-row"); return document.activeElement.matches(".ls-grip") && r.querySelector(".ls-t").textContent`);
    t.ok("moved with the keyboard, the focus stays on that server", o.join() === "Second,Bench" && f === "Bench", [o, f]);
    await t.click("alice", "#dlgFolder .dlg-foot button", "Create folder"); await t.until("alice", `return !$("dlgFolder")`);
    t.ok("Create folder makes it", (await t.ev("alice", `return prefs.folders.map((f) => f.ids.map((id) => S.servers.get(id).name).join())`)).join("|") === "Second,Bench");
    await t.ev("alice", `folderDialog(prefs.folders[0]);`); for (let i = 0; i < 2; i++) await p.locator("#dlgFolder .ls-row button[aria-label^='Take it out']").first().click();
    const e = await add(); t.ok("without a server the button to add one stands where they would be, once", e.length === 1 && !e[0][0] && e[0][2], e);
  },

  "folder: its menu and its window, while settings come in from another device": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice"), folder = `prefs.folders = [{ id: "work", name: "Work", color: "#5865f2", open: false, ids: [s.id] }]; savePrefs(); renderRail();`, has = `return prefs.folders.map((f) => f.name + " " + f.color).join()`;
    const comes = (change) => t.ev("alice", `const v = settingsSync.snapshot(); v.prefs.keywords = ["pizza"]; ${change} applySynced(v);`);
    await t.ev("alice", folder); await p.locator("#rail .folder-btn").click({ button: "right" }); await comes(""); await p.locator(".ctx .mn-sws[title=Orange]").click();
    t.ok("a colour picked in the menu that was open is on the folder", (await t.ev("alice", has)) === "Work #faa61a", await t.ev("alice", has));
    await t.ev("alice", `${folder} folderDialog(folderById("work"));`); await p.fill("#dlgFolder input:not([type=hidden])", "Office"); await comes(`v.prefs.folders = [];`);
    await t.click("alice", "#dlgFolder .dlg-foot button", "Save"); await t.until("alice", `return !$("dlgFolder")`);
    t.ok("Save makes it again when it was taken apart there", (await t.ev("alice", has)) === "Office #5865f2", await t.ev("alice", has));
  },

  "nothing to save: no buttons at the bottom": async (t) => {
    await t.server({ people: [] });
    const v = await t.ev("alice", `const foot = (id) => { const d = $(id), v = [...d.querySelectorAll(".dlg-foot button")].map((b) => b.innerText); d._w.close(); return v; }; installHere = () => "other"; installHelp(); const dot = getComputedStyle(document.querySelector("#dlgInstall ul.in-steps li"), "::before").width, a = foot("dlgInstall"); backupInside({ name: "Alice", at: Date.now(), chats: [], notes: [], keys: {} }); return { install: a, backup: foot("dlgBackup"), dot };`);
    t.ok("installing Hive and an opened backup have only the ✕", v.install.length === 0 && v.backup.length === 0, v);
    t.ok("what is no step stands behind a dot, without a circle", parseFloat(v.dot) < 10, v.dot);
  },

  "signed out: the password was changed on another device": async (t) => {
    await kim(t, ["alice", "bob"]); await hear(t, "bob");
    await t.ev("alice", `await accountRpc("hive_change_auth", { p_token: account.token, p_old_auth: "${AUTH}", p_new_auth: "${"cd".repeat(32)}", p_vault: null });`);
    await t.ev("bob", `await devicesCheck(true).catch(() => {});`); await t.wait(250);
    const a = await said(t, "bob");
    t.ok("it says so, once", a.length === 1 && a[0] === "You were signed out of your Hive account" && !(await t.ev("bob", `return account.token`)), a);
    await t.ev("bob", `await accountRpc("hive_get", { p_token: "ef".repeat(32), p_key: "settings" }).catch(() => {});`); await t.wait(150);
    const b = await said(t, "bob"); t.ok("and not again", b.length === 0, b);
    calm(t, /signed out/i);
  },
  "signed out: while the window for a new password is open": async (t) => {
    await kim(t, ["alice", "bob"]); await hear(t, "bob");
    await t.ev("bob", `accountDialog("change");`);
    const p = await t.page("bob"), boxes = p.locator("#dlgAccount input[type=password]"); await boxes.nth(0).fill("purple monkey dishwasher"); for (const i of [1, 2]) await boxes.nth(i).fill("yellow tiger teapot");
    await t.ev("alice", `await accountRpc("hive_change_auth", { p_token: account.token, p_old_auth: "${AUTH}", p_new_auth: "${"cd".repeat(32)}", p_vault: null });`);
    await t.click("bob", "#dlgAccountOk"); await t.until("bob", `return !document.querySelector("dialog[open]") && !account.token`); await t.wait(300);
    const v = await said(t, "bob");
    t.ok("the window goes, and it says why, once", v.length === 1 && v[0] === "You were signed out of your Hive account" && !(await t.ev("bob", `return !!document.querySelector("dialog[open]")`)), v);
    calm(t, /signed out/i);
  },
  "signed out: from another device": async (t) => {
    await kim(t, ["alice", "bob"]); await t.ev("bob", `await devicesCheck(true);`); await hear(t, "bob");
    await t.ev("alice", `await accountRpc("hive_device_out", { p_token: account.token });`); await t.ev("bob", `await devicesCheck(true).catch(() => {});`);
    const words = await t.until("bob", `const d = $("dlgConfirm"); return d && d.innerText`), v = await said(t, "bob");
    t.ok("its window says so, no second message", /This device was signed out/.test(words) && v.length === 0, [words, v]);
    calm(t, /signed out/i);
  },

  "signing in: an account from before November 2026, and a new one": async (t) => {
    await kim(t); await t.ev("alice", `await signOutRun()(); await demoAccountRpc("hive_signup", { p_username: "oldanna", p_password: "purple monkey dishwasher" });`);
    const p = await t.page("alice"), words = () => t.ev("alice", `const x = document.querySelector("#dlgAccount .dlg-say"); return x && !x.hidden ? x.textContent : ""`);
    const fill = async (user) => { await t.ev("alice", `accountDialog("signin");`); await p.locator("#dlgAccount input").first().fill(user); await p.locator("#dlgAccount input[type=password]").first().fill("purple monkey dishwasher"); await t.click("alice", "#dlgAccountOk"); };
    await fill("oldanna"); const q = await t.until("alice", `const d = $("dlgConfirm"); return d && d.innerText`), a = await words();
    t.ok("nothing says that the password stays here while Hive asks if it may be sent", /sends your password/.test(q) && !a, [q, a]);
    await t.click("alice", "#dlgConfirmCancel"); await t.until("alice", `return !$("dlgConfirm")`);
    await t.ev("alice", `for (const d of document.querySelectorAll("dialog[open]")) d._w.close(); const real = accountKeys; accountKeys = async (...x) => { await new Promise((r) => setTimeout(r, 400)); return real(...x); };`);
    await fill("kim"); const b = await t.until("alice", `const x = document.querySelector("#dlgAccount .dlg-say"); return x && !x.hidden && x.textContent`, 2500);
    t.ok("for an account that uses the new way it does", /^Securing your password on this device/.test(b), b);
    await t.until("alice", `return /wrong/i.test($("dlgAccount").innerText)`);
    calm(t, /Not signed in/);
  },

  "hidden notes: nothing names them before they are open": async (t) => {
    await hidden(t);
    const shows = async () => {
      const out = {};
      for (const [name, open, id] of [["Keybinds", `openUserSettings("keybinds")`, "dlgUser"], ["the list of shortcuts", `shortcutSheet()`, "dlgKeys"], ["the backup window", `backupFlow()`, "dlgBackup"]]) {
        const v = await t.ev("alice", `${open}; await new Promise((r) => setTimeout(r, 60)); const d = $("${id}"), v = [/hidden notes/i.test(d.textContent), d.textContent]; (d._w || d).close(); return v;`);
        out[name] = v[0]; if (name === "the backup window") out.words = v[1];
      }
      out["Ctrl+K"] = await t.ev("alice", `return quickResults("flashlight").some((x) => /flash|hidden/i.test(x.name))`);
      return out;
    };
    const { words, ...locked } = await shows();
    t.ok("locked: neither Keybinds, the list of shortcuts, the backup nor a search", Object.values(locked).every((x) => x === false), locked);
    t.ok("the backup says what goes along with the keys", /Only the keys[^]*Notes to self and unsent drafts/.test(words), words);
    await t.ev("alice", `NV.hk = await window.__key("${HID_PW}", new Uint8Array(16), 100000);`);
    const open = await shows();
    t.ok("open: all three do", open.Keybinds && open["the list of shortcuts"] && open["the backup window"], open);
    await t.ev("alice", `hidLock(); await accountRpc("hive_set", { p_token: account.token, p_key: HID_ACC, p_value: { v: 0 } }); hidUnlock();`); await t.until("alice", `return !!$("dlgInputField")`);
    const boxes = await t.ev("alice", `return [...document.querySelectorAll("#dlgInput input[type=password]")].map((i) => i.autocomplete)`);
    t.ok("no password manager is asked to keep their password", boxes.length === 2 && boxes.every((x) => x === "off"), boxes);
  },
  "right after an update, with the page from before it still in the browser's cache": async (t) => {
    await t.server({ people: [] }); const p = await t.page("alice");
    // the old page has another top bar; asked for past the cache, it is today's
    await p.route((u) => u.pathname === "/" && !u.searchParams.has("fresh"), async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace(/ id="(topBar|topBtns)"/g, "").replace(/\s+integrity="[^"]*"/g, "") }); });
    await p.reload(); await t.wait(300); await p.waitForFunction(() => window.hiveGov && window.__e, null, { timeout: 5000 }).catch(() => {});
    t.ok("Hive starts, with the servers", await t.until("alice", `return S.servers.has("${t.srv}") && !!s.current && !location.search.includes("fresh")`, 4000), await t.ev("alice", `return [S.servers.size, location.search]`));
    for (let i = t.errors.length; i--;) if (/an old cached page/.test(t.errors[i])) t.errors.splice(i, 1); // (how the older page's start is stopped)
  },
};

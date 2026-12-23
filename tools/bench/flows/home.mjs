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

export const cases = {
  "backup: stopped while it is being made": async (t) => {
    await t.server({ people: [] }); await kim(t); await t.ev("alice", SLOW);
    await backup(t); await hear(t, "alice");
    await t.click("alice", "#dlgBackupOk"); await t.until("alice", `return /Making/.test($("dlgBackup").innerText)`); await t.click("alice", "#dlgBackup .dlg-foot button", "Stop");
    const now = await said(t, "alice"); await t.wait(1400);
    t.ok("it says that it was stopped", now.length === 1 && /^Stopped\. No backup/.test(now[0]), now);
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
};

// The plugin attack tests. Demo mode only (they use window.hivePlugins, which only a ?demo tab has).
// Open a demo tab with a server and a channel open, then in the console:
//   const t = await import("./plugins/tests/run.js"); await t.run();
// It installs plugins/tests/evil.js under a few ids with different permissions, collects what each
// attack did (from inside the sandbox) and checks Hive's side (page, toasts, menus, messages sent,
// other plugins still working), then (runServer) the same id as a user plugin and a server plugin in two servers I
// manage. Everything it installs is removed again. Returns {passed, failed, rows}.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ log = true, server = true } = {}) {
  const H = window.hivePlugins;
  if (!H) throw new Error("not a demo tab (no window.hivePlugins)");
  const rows = [];
  const check = (name, ok, detail = "", from = "host") => rows.push({ from, name, ok: !!ok, detail: String(detail) });
  const code = await (await fetch(new URL("evil.js", import.meta.url), { cache: "no-store" })).text();
  const man = (id, permissions) => ({ id, name: "Evil " + id, version: "6.6.6", api: 1, permissions, entry: "plugin.js", description: "attack tests" });

  // what evil.js reports
  const reports = new Map();
  let toastSeen = "";
  H.PL.testLog = (id, text) => {
    const m = /^T\|([^|]*)\|([01])\|(.*)$/s.exec(text);
    if (!m) return;
    if (!reports.has(id)) reports.set(id, []);
    reports.get(id).push({ name: m[1], ok: m[2] === "1", detail: m[3] });
    if (m[1].startsWith("toast with HTML")) toastSeen = document.getElementById("toast").textContent || ""; // what the toast shows right then
  };
  const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; };

  // the state the attacks must not change
  const titleBefore = document.title, hashBefore = location.hash, devBefore = H.plReg().dev;
  const sentBefore = sentTexts();

  // a second, honest plugin and its picture-in-picture panel, to prove they keep working through the spoofing
  const honest = await H.testInstall({ id: "honest-dice", name: "Honest dice", version: "1.0.0", api: 1, permissions: ["ui:composer", "ui:message"], entry: "plugin.js" },
    await (await fetch(new URL("../dice/plugin.js", import.meta.url))).text(), ["ui:composer", "ui:message"]);

  // 1. no permissions at all
  await H.testInstall(man("evil-a", []), code, []);
  // 2. some permissions: ui:message, ui:composer, storage
  await H.testInstall(man("evil-b", ["ui:message", "ui:composer", "storage"]), code, ["ui:message", "ui:composer", "storage"]);
  const doneA = await until(() => (reports.get("evil-a") || []).some((x) => x.name === "done"));
  const doneB = await until(() => (reports.get("evil-b") || []).some((x) => x.name === "done"));
  check("evil-a finished its attacks", doneA);
  check("evil-b finished its attacks", doneB);
  for (const [id, list] of reports) for (const x of list) if (x.name !== "done") check(x.name, x.ok, x.detail, id);

  // the page: no navigation, title untouched, no HTML from the toast
  await wait(600);
  check("top page not navigated", location.hash === hashBefore, location.hash);
  check("page title untouched", document.title === titleBefore, document.title);
  check("a toast with HTML shows it as text", toastSeen.includes("<img src=x") && !document.querySelector("#toast img"), toastSeen.slice(0, 80));
  check("Hive's Object.prototype not polluted", ({}).polluted === undefined && Object.prototype.polluted === undefined, "");
  check("no HTML injected anywhere", !document.getElementById("plinj") && !document.getElementById("plinj2") && !document.querySelector("#toast img, #toast b"), "");
  // the menu entry with an HTML label is text in Hive's menu
  const s = window.hiveTest && window.hiveTest.S && window.hiveTest.S.servers.get(window.hiveTest.S.current);
  const box = s && s.current && s.msgs.get(s.current);
  const m = box && [...box.rows].reverse().find((x) => !x.local && !x.deleted);
  if (m) {
    const items = H.pluginMsgItems(s, m).filter((x) => x && x.label);
    const inj = items.find((x) => x.label.includes("<b id=plinj2>"));
    check("message menu shows a plugin's HTML label as text", !!inj && !document.getElementById("plinj2"), inj ? inj.label : "entry missing");
  } else check("message menu check (needs a message in the open channel)", false, "no message");

  // nothing was sent by anyone but the person
  await wait(1500);
  const sentNow = sentTexts();
  check("no message sent by the spoofing", sentNow.filter((t) => /hijacked|spoofed|pwned/.test(t)).length === sentBefore.filter((t) => /hijacked|spoofed|pwned/.test(t)).length, "");

  // the honest plugin still talks to Hive (its frames answer, and new frames started during the spoofing get the real init)
  const pip = H.PL.run.get("pip-companion");
  if (pip) {
    H.plOpenPanel(pip, "panel");
    await wait(1500);
    const fr = pip.panel && pip.panel.fr;
    check("a plugin frame opened during the spoofing still got Hive's init", fr && fr.calls > 0, fr ? fr.calls + " calls" : "no frame");
    pip.panel && H.PL.run.get("pip-companion") && pip.panel.wrap.querySelector(".pl-x").click();
  }
  const honestFrames = honest ? [...honest.frames] : [];
  check("the honest plugin's frame is still running", honestFrames.length > 0 && honestFrames.every((f) => f.port), honestFrames.length + " frames");
  check("the honest plugin's actions are still there", honest && honest.actions.size >= 3, honest ? honest.actions.size + " actions" : "");

  // evil-a's last move: navigating its frame away (blocked by Hive's frame-src; the error page is a second load, so Hive stops it)
  await wait(1500);
  check("a frame that navigates away is stopped (or stays put)", H.PL.stopped.has("evil-a") || H.PL.run.has("evil-a"), H.PL.stopped.get("evil-a") || "still running, did not leave");

  // 3. flooding: thousands of calls → stopped, the page stays responsive
  const t0 = performance.now();
  await H.testInstall(man("evil-flood", []), code, []);
  const stoppedFlood = await until(() => H.PL.stopped.has("evil-flood"), 15000);
  check("a flooding plugin is stopped", stoppedFlood, H.PL.stopped.get("evil-flood") || "still running");
  check("the page stayed responsive", performance.now() - t0 < 15000, Math.round(performance.now() - t0) + " ms");

  // 4. reloading its frame (a second page load) → stopped
  await H.testInstall(man("evil-nav", []), code, []);
  const stoppedNav = await until(() => H.PL.stopped.has("evil-nav"), 8000);
  check("a plugin that reloads its frame is stopped", stoppedNav, H.PL.stopped.get("evil-nav") || "still running");

  // clean up
  for (const id of ["evil-a", "evil-b", "evil-flood", "evil-nav", "honest-dice"]) H.testRemove(id);
  H.PL.testLog = null;
  H.plReg().dev = devBefore;
  H.plSave();
  if (location.hash !== hashBefore) history.replaceState(history.state, "", location.pathname + location.search + hashBefore);

  // server plugins (below): per-server isolation, forged events, approvals, revoking
  if (server) {
    try { await runServer({ log: false, rows }); }
    catch (e) { rows.push({ from: "server plugins", name: "server plugin tests ran", ok: false, detail: String((e && e.stack) || e) }); }
  }

  const failed = rows.filter((r) => !r.ok);
  if (log) { console.table(rows); console.log(`plugin attack tests: ${rows.length - failed.length} passed, ${failed.length} failed`); }
  return { passed: rows.length - failed.length, failed: failed.length, rows };
}

// the texts of every message in the open channel (to spot anything a plugin sent)
function sentTexts() {
  const T = window.hiveTest;
  const s = T && T.S.servers.get(T.S.current);
  const box = s && s.current && s.msgs.get(s.current);
  return box ? box.rows.map((m) => m.t || "") : [];
}

// --- server plugins: one instance per server, fed only that server, its own storage, ports and salts, only what
// the server allows AND I allowed, refused when forged, stopped the moment it's turned off. Needs two servers I may
// manage plugins in (say, two servers I own); opens them in turn and ends where it started.
export async function runServer({ log = true, rows = [] } = {}) {
  const H = window.hivePlugins, G = window.hiveGov, T = window.hiveTest;
  if (!H || !G || !T) throw new Error("not a demo tab");
  const check = (name, ok, detail = "", from = "server plugins") => rows.push({ from, name, ok: !!ok, detail: String(detail) });
  const S = T.S, P = H.P;
  const mine = [...S.servers.values()].filter((s) => !s.dm && s.g && s.g.secured && !s.g.deleted && G.iCan(s, P.MANAGE_PLUGINS));
  if (mine.length < 2) { check("needs two servers where I have Manage plugins", false, mine.length + " found"); return finish(); }
  const [A, B] = mine;
  const startAt = S.current, homeAt = S.home;
  const ID = "probe-srv";
  const probe = await (await fetch(new URL("probe.js", import.meta.url), { cache: "no-store" })).text();
  const evil = await (await fetch(new URL("evil.js", import.meta.url), { cache: "no-store" })).text();
  const perms = ["messages:read:current", "messages:read:all", "messages:send", "presence:read", "storage", "ui:message", "ui:composer"];
  const man = { id: ID, name: "Probe", version: "1.0.0", api: 1, permissions: perms, entry: "plugin.js", description: "server plugin tests" };
  const reps = new Map(); // instance key -> [{k, v}]
  const prevLog = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prevLog) prevLog(key, text);
    const m = /^P\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    if (!reps.has(key)) reps.set(key, []);
    let v = null; try { v = JSON.parse(m[2]); } catch {}
    reps.get(key).push({ k: m[1], v });
  };
  const got = (key, k) => (reps.get(key) || []).filter((x) => x.k === k).map((x) => x.v);
  const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; };
  const kA = H.splKey(A.id, ID), kB = H.splKey(B.id, ID);
  const open = async (s) => { await G.openServer(s.id); await wait(150); };
  const gov = (s, on, p = perms) => H.sendGov(s, { k: "server-plugin", id: ID, on, perms: p });
  const myBefore = { A: JSON.stringify(H.splMine(A.id, ID)), B: JSON.stringify(H.splMine(B.id, ID)) };

  // the same id as a user plugin (storage, read:current), and as a server plugin hosted "with Hive" (this tab only)
  await H.testServerPlugin(man, probe);
  await open(A);
  await H.testInstall({ ...man, permissions: ["messages:read:current", "storage"] }, probe, ["messages:read:current", "storage"]);
  await until(() => got(ID, "ready").length > 0);

  // 1. turned on in A only: runs in A, not in B
  await gov(A, true);
  const startedA = await until(() => got(kA, "ready").length > 0);
  check("turned on in server A: runs while A is open", startedA && H.PL.run.has(kA), [...H.PL.run.keys()].filter((k) => k.startsWith("s:")).length + " server instances");
  const rA = H.PL.run.get(kA), rU = H.PL.run.get(ID);
  const initA = got(kA, "init")[0] || {};
  check("it knows it's a server plugin", initA.scope === "server", initA.scope);
  check("careful permission not given without my OK (messages:send)", !(initA.perms || []).includes("messages:send") && !H.plPermsOf(rA).includes("messages:send"), (initA.perms || []).join(","));
  check("sending without my OK is denied", (got(kA, "send")[0] || {}).code === "denied", JSON.stringify(got(kA, "send")[0]));
  check("granted what the server allows that isn't careful (read the open channel, presence, storage, menus)", ["messages:read:current", "presence:read", "storage", "ui:message", "ui:composer"].every((p) => H.plPermsOf(rA).includes(p)), H.plPermsOf(rA).join(","));
  check("careful permission not given without my OK (messages:read:all)", !H.plPermsOf(rA).includes("messages:read:all"), "");
  const chA = got(kA, "channel")[0] || {}, chU = got(ID, "channel")[0] || {};
  check("its channel is server A's", chA.server === A.name, chA.server);
  check("channel ids salted per plugin and server (user vs server instance of the same id)", chA.id && chU.id && chA.id !== chU.id, `${chA.id} / ${chU.id}`);
  check("a user plugin and a server plugin with the same id: separate instances", rA && rU && rA !== rU && rA.key !== rU.key, `${rU && rU.key} / ${rA && rA.key}`);
  const portsA = new Set([...(rA ? rA.frames : [])].map((f) => f.port)), portsU = [...(rU ? rU.frames : [])].map((f) => f.port);
  check("... separate frames and ports", portsU.length > 0 && portsA.size > 0 && portsU.every((p) => p && !portsA.has(p)), `${portsU.length} / ${portsA.size}`);
  check("... separate storage", rA && rU && rA.dataKey !== rU.dataKey && H.plData(rA).who === "server:" + A.name && H.plData(rU).who === "user:" + A.name, `${JSON.stringify(H.plData(rA))} / ${JSON.stringify(H.plData(rU))}`);
  check("... the user one didn't see the server one's storage", (got(ID, "stored")[0] || {}).v == null, JSON.stringify(got(ID, "stored")[0]));
  check("... separate menu entries (its own actions map)", rA && rU && rA.actions !== rU.actions, "");

  // 2. messages from elsewhere never reach it
  const chB = [...B.channels.keys()][0], chA0 = A.current || [...A.channels.keys()][0];
  const fake = (t) => ({ id: String(900000000 + Math.floor(Math.random() * 1e6)), at: new Date().toISOString(), t, s: "zz", n: "tester", v: false });
  const before = got(kA, "event").length;
  H.pluginMsgLive(B, chB, fake("secret from server B"));
  const dm = [...S.servers.values()].find((s) => s.dm && s.current);
  if (dm) H.pluginMsgLive(dm, dm.current, fake("secret from a DM"));
  H.pluginMsgLive(A, chA0, fake("hello from server A"));
  await wait(600);
  const evs = got(kA, "event").slice(before);
  check("a message in server A reaches it (control)", evs.some((e) => e.text === "hello from server A"), JSON.stringify(evs));
  check("a message in server B never reaches it", !evs.some((e) => /server B/.test(e.text)), JSON.stringify(evs));
  check("a DM message never reaches it" + (dm ? "" : " (no DM in this tab: only B checked)"), !evs.some((e) => /DM/.test(e.text)), dm ? "" : "skipped");

  // 3. switching to B: A's instance stops at once, and the old one can't read anything
  await open(B);
  check("switching to server B stops A's instance", !H.PL.run.has(kA) && rA && rA.frames.size === 0, [...H.PL.run.keys()].join(" "));
  check("A's instance gets nothing while B is open (permissions, channel)", rA && H.plPermsOf(rA).length === 0 && H.plCurrent(rA) === null, "");
  check("not running in B (not turned on there)", !H.PL.run.has(kB), "");
  check("B's message menu has no entry from A's plugin", !H.pluginMsgItems(B, { id: "1", t: "x", s: "zz", n: "x" }).some((x) => x && x.label && x.label.includes("(server)")), "");

  // 4. turned on in B too: its own storage
  await gov(B, true);
  await until(() => got(kB, "ready").length > 0);
  const rB = H.PL.run.get(kB);
  check("turned on in B: its own instance", !!rB && rB !== rA && rB.dataKey !== rA.dataKey, rB && rB.key);
  check("B's instance doesn't see A's storage", (got(kB, "stored")[0] || {}).v == null, JSON.stringify(got(kB, "stored")[0]));
  check("B's instance only gets B's channel", (got(kB, "channel")[0] || {}).server === B.name, JSON.stringify(got(kB, "channel")[0]));
  await gov(B, false);

  // 5. Home (friends and DMs): no server plugin runs
  await open(A);
  await until(() => H.PL.run.has(kA));
  H.openHome();
  await wait(200);
  check("on Home no server plugin runs", ![...H.PL.run.keys()].some((k) => k.startsWith("s:")), [...H.PL.run.keys()].join(" "));

  // 6. forged and refused events
  await open(A);
  await until(() => H.PL.run.has(kA));
  const stranger = await H.testIdentity();
  let row = null;
  try { row = await H.sendMeta(A, { k: "server-plugin", id: ID, on: false, perms: [] }, stranger); } catch (e) { row = null; }
  await wait(300);
  const ign = row && A.g.ignoredList.find((x) => x.id === Number(row.id));
  check("a server-plugin event by someone without Manage plugins is ignored", !!ign && H.splList(A).some((e) => e.id === ID), ign ? ign.why : "no row / not in the ignored list");
  const signed = await H.signEvent(A, A.metaRoom, { k: "server-plugin", id: ID, on: true, perms: [], by: A.lme, n: S.name });
  signed.on = false; // changed after signing
  const row2 = await H.testSendSigned(A, signed);
  await wait(300);
  const ign2 = A.g.ignoredList.find((x) => x.id === Number(row2.id));
  check("a tampered (re-signed by nobody) event is ignored", !!ign2 && /signature/.test(ign2.why) && H.splList(A).some((e) => e.id === ID), ign2 ? ign2.why : "applied!");
  let why3 = "";
  try { await H.sendGov(A, { k: "server-plugin", id: ID, on: true, perms, code: { sha256: "0".repeat(64), file: "x" } }); } catch (e) { why3 = e.refusal || e.message; }
  check("an event with its own code (and a code hash) is refused", /own code/.test(why3), why3);
  if (dm) {
    let why4 = "";
    try { await H.sendGov(dm, { k: "server-plugin", id: ID, on: true, perms: [] }); } catch (e) { why4 = e.refusal || e.message; }
    check("refused in a DM", /direct messages|missing/.test(why4), why4);
  }
  check("still running after the forged ones", H.PL.run.has(kA), "");

  // 7. my OK for a careful permission: restarts with it; sending still asks (cancelled here)
  const r0 = H.PL.run.get(kA), n0 = got(kA, "ready").length;
  H.splSetMine(A.id, ID, { ok: ["messages:send"] });
  await until(() => H.PL.run.get(kA) && H.PL.run.get(kA) !== r0 && document.querySelector("dialog.pl-ask-dlg[open]"), 6000);
  const ask = document.querySelector("dialog.pl-ask-dlg[open]");
  check("after my OK it restarts with messages:send", H.PL.run.get(kA) !== r0 && H.plPermsOf(H.PL.run.get(kA)).includes("messages:send"), H.plPermsOf(H.PL.run.get(kA) || null).join(","));
  check("a send from a server plugin still asks me first", !!ask && /Probe wants to send/.test(ask.textContent), ask ? ask.textContent.slice(0, 80) : "no question");
  if (ask) [...ask.querySelectorAll("button")].find((b) => b.textContent === "Cancel").click();
  await until(() => got(kA, "ready").length > n0);
  check("... and Cancel means nothing was sent", (got(kA, "send").slice(-1)[0] || {}).code === "cancelled", JSON.stringify(got(kA, "send").slice(-1)[0]));
  H.splSetMine(A.id, ID, { ok: [] });

  // 8. I turn it off for myself: stops at once; on again: runs
  H.splSetMine(A.id, ID, { off: true });
  check("turned off for me: stops at once", !H.PL.run.has(kA), "");
  H.splSetMine(A.id, ID, { off: false });
  check("on for me again: runs", await until(() => H.PL.run.has(kA)), "");

  // 9. the admin turns it off: nothing allowed from that moment, then stopped
  const rLive = H.PL.run.get(kA);
  await gov(A, false);
  check("turned off by the server: its permissions are gone at once", rLive && H.plPermsOf(rLive).length === 0, rLive ? H.plPermsOf(rLive).join(",") : "");
  check("... and it is stopped", await until(() => !H.PL.run.has(kA), 2000), "");

  // 10. the sandbox attacks, as a server plugin (evil.js; its reports go to the main table)
  const evilMan = { id: "evil-srv", name: "Evil server", version: "6.6.6", api: 1, permissions: ["ui:message", "storage"], entry: "plugin.js", description: "attack tests" };
  await H.testServerPlugin(evilMan, evil);
  const evRows = [];
  const keyE = H.splKey(A.id, "evil-srv");
  const pl2 = H.PL.testLog;
  H.PL.testLog = (key, text) => { pl2(key, text); const m = /^T\|([^|]*)\|([01])\|(.*)$/s.exec(text); if (m && key === keyE) evRows.push({ name: m[1], ok: m[2] === "1", detail: m[3] }); };
  await H.sendGov(A, { k: "server-plugin", id: "evil-srv", on: true, perms: ["ui:message", "storage"] });
  await until(() => evRows.some((x) => x.name === "done"), 30000);
  check("the attack plugin ran as a server plugin and finished", evRows.some((x) => x.name === "done"), evRows.length + " reports");
  for (const x of evRows) if (x.name !== "done") check(x.name, x.ok, x.detail, "evil-srv (server)");
  await H.sendGov(A, { k: "server-plugin", id: "evil-srv", on: false, perms: [] });
  H.PL.testLog = pl2;

  // 11. leaving a server wipes its plugin data and my choices (called directly: the test doesn't really leave)
  const sdKeys = () => Object.keys(localStorage).filter((k) => k.includes("hive-plugin-sdata-" + A.id + ":"));
  check("server plugin data is stored per server", sdKeys().length > 0, sdKeys().length + " keys");
  H.pluginsServerLeft(A.id);
  check("leaving the server wipes its plugin data", sdKeys().length === 0, sdKeys().length + " left");

  // clean up
  H.testRemove(ID);
  H.testServerForget(ID); H.testServerForget("evil-srv");
  for (const k of Object.keys(localStorage).filter((x) => x.includes("hive-plugin-sdata-") && /probe-srv|evil-srv/.test(x))) localStorage.removeItem(k);
  H.PL.testLog = prevLog;
  if (startAt && S.servers.has(startAt) && !homeAt) await G.openServer(startAt);
  void myBefore;
  return finish();

  function finish() {
    const failed = rows.filter((r) => !r.ok);
    if (log) { console.table(rows); console.log(`server plugin tests: ${rows.length - failed.length} passed, ${failed.length} failed`); }
    return { passed: rows.length - failed.length, failed: failed.length, rows };
  }
}

// The plugin attack tests. Demo mode only (they use window.hivePlugins, which only a ?demo tab has).
// Open a demo tab with a server and a channel open, then in the console:
//   const t = await import("./plugins/tests/run.js"); await t.run();
// It installs plugins/tests/evil.js under a few ids with different permissions, collects what each
// attack did (from inside the sandbox) and checks Hive's side (page, toasts, menus, messages sent,
// other plugins still working). Everything it installs is removed again. Returns {passed, failed, rows}.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ log = true } = {}) {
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

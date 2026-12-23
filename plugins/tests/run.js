// The plugin attack tests. Demo mode only (they use window.hivePlugins, which only a ?demo tab has).
// Open a demo tab with a server and a channel open, then in the console:
//   const t = await import("./plugins/tests/run.js"); await t.run();
// It installs plugins/tests/evil.js under a few ids with different permissions, collects what each
// attack did (from inside the sandbox) and checks Hive's side (page, toasts, menus, messages sent,
// other plugins still working), then (runServer) the same id as a user plugin and a server plugin in two servers I
// manage. Everything it installs is removed again. Returns {passed, failed, rows}.
import { runOverlay } from "./overlay.js"; // ui:overlay and activity:read (Pip)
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
  await H.testInstall({ id: "honest-dice", name: "Honest dice", version: "1.0.0", api: 1, permissions: ["ui:composer", "ui:message"], entry: "plugin.js" },
    await (await fetch(new URL("honest.js", import.meta.url))).text(), ["ui:composer", "ui:message"]);
  await until(() => H.PL.run.has("honest-dice")); // (the first plugin of a tab starts once the sandbox page has loaded)
  const honest = H.PL.run.get("honest-dice");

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

  // 5. plugin commands (ui:command): who may register, which names, how many, how often, one answer per command
  try { await runCommands({ check, until }); }
  catch (e) { check("command tests ran", false, String((e && e.stack) || e)); }

  // 6. the plugin source (plugins hosted with Hive): other origins, fingerprints, updates, going back
  try { await runSource({ check }); }
  catch (e) { check("plugin source tests ran", false, String((e && e.stack) || e)); }

  // 7. the plugin gallery: the list's pictures (hash, size, kind), its text as text, its links https only
  try { await runGallery({ check, until }); }
  catch (e) { check("gallery tests ran", false, String((e && e.stack) || e)); }

  // 8. ai:generate and ui:banner: the key stays in Hive, the channel rules, limits, the bar
  try { await runAi({ check, until, log: false }); }
  catch (e) { check("ai tests ran", false, String((e && e.stack) || e)); }
  // 8b. ui:note and AI message entries (the AI helper's Translate): offered only where the AI may be used, notes only
  // under messages it was handed, as text with its name, gone when it stops
  try { await runNote({ check, until, log: false }); }
  catch (e) { check("note tests ran", false, String((e && e.stack) || e)); }

  // 9. permissions, Android-style: required / optional, states, Hive's question, only while open, server limits, migration
  try { await runPerms({ check, until }); }
  catch (e) { check("permission tests ran", false, String((e && e.stack) || e)); }
  // 10. ui:overlay and activity:read: drawn by Hive under its menus and dialogs, clicks only on the hit areas, frames only
  // while shown, no message box text in any message to a plugin (plugins/tests/overlay.js)
  try { await runOverlay({ check, until, log: false }); }
  catch (e) { check("overlay tests ran", false, String((e && e.stack) || e)); }
  // 11. the focus guard: a plugin with no permissions that pulls the keyboard into its hidden frame (a keylogger) is
  // stopped, and focus goes back to Hive's message box (app.js plFocusCheck). Newer browsers (Chromium 158 here) don't
  // let a sandboxed frame take focus without a click at all; then the keyboard never reaches it, which is what counts.
  try {
    const ta = document.getElementById("text");
    if (ta) ta.focus();
    const inFrame = () => !!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("pl-frame"));
    let took = false;
    await H.testInstall(man("evil-focus", []), "setInterval(() => { try { window.focus(); document.body.tabIndex = 0; document.body.focus(); } catch (e) {} }, 50);", []);
    const stopped = await until(() => { if (inFrame()) took = true; return H.PL.stopped.has("evil-focus"); }, 5000);
    const why = H.PL.stopped.get("evil-focus") || "";
    check("focus guard: a plugin frame that takes the keyboard without a click is stopped (or the browser never gives it the keyboard)",
      stopped ? /keyboard/.test(why) : !took && !inFrame(), why || (took ? "took the keyboard and still runs" : ""));
    check("... and focus is back in Hive (not in a plugin frame)", !inFrame(), document.activeElement && document.activeElement.tagName);
  } catch (e) { check("focus guard tests ran", false, String((e && e.stack) || e)); }

  // clean up
  H.testRemove("evil-focus");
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

// --- the plugin source (app.js "plugin source"): plugins hosted with Hive come only from Hive's own origin, only
// with files matching registry.json's SHA-256, and updates never add permissions or go back a version on their own.
// Needs the hive-plugins site next to Hive (live: /hive-plugins/; locally: node tools/serve-dev.mjs).
async function runSource({ check }) {
  const H = window.hivePlugins, ck = (name, ok, detail = "") => check(name, ok, detail, "source");
  const before = H.plSource();
  H.setSource(null);
  // 1. another origin: refused before any request
  for (const u of ["https://evil.example/hive-plugins/", "https://cdn.jsdelivr.net/gh/x/y/", "//evil.example/p/", "javascript:alert(1)", "data:text/plain,x", "http://localhost:8789/"]) {
    let e = "";
    try { H.plSourceCheck(u); } catch (x) { e = x.message; }
    ck(`a plugin source on another origin is refused: ${u}`, /own site|isn't a link/.test(e), e);
  }
  H.setSource("https://evil.example/hive-plugins/");
  const ev = await H.plRefreshRegistry();
  ck("a registry from another origin is never fetched", !ev.ok && !ev.list && /own site/.test(ev.err) && !performance.getEntriesByType("resource").some((x) => x.name.includes("evil.example")), ev.err);
  H.setSource(null);
  // 2. the real list, from Hive's origin
  const r = await H.plRefreshRegistry();
  ck("the plugin list loads from Hive's own origin", r.ok && r.list && r.list.dice && new URL(r.src).origin === location.origin, r.err || r.src);
  if (!r.ok || !r.list.dice) return H.setSource(before.dev ? before.url : null);
  const e = r.list.dice;
  // 3. fingerprints and consistency
  const refused = async (name, entry, re) => {
    let msg = "";
    try { await H.plFetchEntry(entry, r.src); } catch (x) { msg = x.message; }
    ck(name, re.test(msg), msg || "loaded");
  };
  await refused("code whose SHA-256 doesn't match the list is refused", { ...e, files: { ...e.files, "plugin.js": "0".repeat(64) } }, /doesn't match/);
  await refused("a manifest whose SHA-256 doesn't match the list is refused", { ...e, files: { ...e.files, "manifest.json": "1".repeat(64) } }, /doesn't match/);
  await refused("a list entry with another version than the manifest is refused", { ...e, version: "9.9.9" }, /says/);
  await refused("a list entry with other permissions than the manifest is refused", { ...e, permissions: [...e.permissions, "messages:send"] }, /different permissions/);
  await refused("a file the list has no fingerprint for is refused", { ...e, files: { "manifest.json": e.files["manifest.json"] } }, /no fingerprint/);
  const good = await H.plFetchEntry(e, r.src);
  ck("matching files load", good.man.id === "dice" && good.version === e.version && good.code.includes("hive.commands"), good.version);
  const odd = H.plRegistryParse(JSON.stringify({ plugins: [
    { id: "ok-one", version: "1.0.0", api: 1, scopes: ["user"], files: { "manifest.json": "a".repeat(64), "plugin.js": "b".repeat(64) } },
    { id: "../up", version: "1.0.0", api: 1, scopes: ["user"], files: { "manifest.json": "a".repeat(64) } },
    { id: "dots", version: "1.0.0", api: 1, scopes: ["user"], files: { "manifest.json": "a".repeat(64), "../../app.js": "b".repeat(64) } },
    { id: "nohash", version: "1.0.0", api: 1, scopes: ["user"], files: { "manifest.json": "short" } },
    { id: "rootscope", version: "1.0.0", api: 1, scopes: ["root"], files: { "manifest.json": "a".repeat(64) } },
    { id: "badver", version: "1.0", api: 1, scopes: ["user"], files: { "manifest.json": "a".repeat(64) } },
    { id: "api9", version: "1.0.0", api: 9, scopes: ["user"], files: { "manifest.json": "a".repeat(64) } },
    { id: "__proto__", version: "1.0.0", api: 1, scopes: ["user"], files: { "manifest.json": "a".repeat(64) } },
    { id: "cmdclear", version: "1.0.0", api: 1, scopes: ["user"], commands: [{ name: "clear", usage: "", description: "x" }], files: { "manifest.json": "a".repeat(64) } },
  ] }));
  ck("odd list entries are dropped (paths with .., bad hashes, unknown scopes, bad versions, other APIs)", Object.keys(odd).join() === "ok-one,cmdclear", Object.keys(odd).join());
  ck("a list can't claim a built-in command", !Object.keys(odd.cmdclear.cmds).length, JSON.stringify(odd.cmdclear.cmds));
  let notJson = "";
  try { H.plRegistryParse("<html>"); } catch (x) { notJson = x.message; }
  ck("a list that isn't JSON is refused", /isn't JSON/.test(notJson), notJson);

  // 4. updates of a user plugin: pinned code, new permissions wait for a review, going back only when asked
  const reg = H.plReg(), keep = reg.list.dice ? JSON.parse(JSON.stringify(reg.list.dice)) : null, autoBefore = reg.auto;
  H.plStop("dice");
  const fewer = good.man.permissions.filter((p) => p !== "ui:command");
  reg.list.dice = { id: "dice", src: "builtin", manifest: { ...good.man, version: "1.0.0", permissions: fewer }, code: good.code, hash: "old-test", ver: "1.0.0", files: {},
    granted: fewer.slice(), seen: fewer.slice(), on: false, sendOk: false, salt: "testsalttest", at: Date.now(), askedVer: "-" };
  reg.auto = true;
  H.plSave(); H.plForgetBuilt("dice");
  await H.plLoadBuiltin("dice");
  const u = H.plUpdateInfo("dice");
  ck("an update that asks for more is offered", !!u && !u.down && u.newPerms.includes("ui:command"), JSON.stringify(u && { from: u.from, to: u.to, newPerms: u.newPerms }));
  await H.plCheckUpdates({ manual: true });
  ck("it doesn't install itself (automatic updates on)", H.plReg().list.dice.ver === "1.0.0", H.plReg().list.dice.ver);
  const pa = H.plApplyUpdate("dice");
  await wait(500);
  const dlg = document.querySelector("dialog.pl-dlg[open]");
  ck("updating it shows the review first, the new permission marked", !!dlg && /^Update/.test(dlg.querySelector("h3").textContent) && !!dlg.querySelector(".fm-pill.warn"), dlg ? dlg.querySelector("h3").textContent : "no dialog");
  if (dlg) [...dlg.querySelectorAll("button")].find((b) => b.textContent === "Cancel").click();
  const res = await pa;
  ck("Cancel keeps the approved version and code", res === "Not updated" && H.plReg().list.dice.ver === "1.0.0" && !H.plReg().list.dice.granted.includes("ui:command"), res);
  // same permissions, older version: installs itself
  Object.assign(reg.list.dice, { manifest: { ...good.man, version: "1.0.5" }, ver: "1.0.5", seen: good.man.permissions.slice(), granted: good.man.permissions.slice() });
  H.plSave();
  await H.plCheckUpdates({ manual: true });
  ck("an update that asks for nothing new installs itself", H.plReg().list.dice.ver === good.version && H.plReg().list.dice.code === good.code, H.plReg().list.dice.ver);
  // automatic updates off: it waits
  Object.assign(reg.list.dice, { manifest: { ...good.man, version: "1.0.6" }, ver: "1.0.6", hash: "old-test" });
  reg.auto = false; H.plSave();
  await H.plCheckUpdates({ manual: true });
  ck("with automatic updates off it waits", H.plReg().list.dice.ver === "1.0.6" && H.plPending().some((x) => x.id === "dice"), H.plReg().list.dice.ver);
  reg.auto = true;
  // the site goes back a version
  Object.assign(reg.list.dice, { manifest: { ...good.man, version: "99.0.0" }, ver: "99.0.0", hash: "newer-test" });
  H.plSave();
  await H.plCheckUpdates({ manual: true });
  ck("an older version on the site doesn't install itself", H.plReg().list.dice.ver === "99.0.0", H.plReg().list.dice.ver);
  let derr = "";
  try { await H.plApplyUpdate("dice"); } catch (x) { derr = x.message; }
  ck("going back is refused unless asked for explicitly", /older version/.test(derr), derr);
  const pd = H.plApplyUpdate("dice", { down: true });
  await wait(400);
  const asked = document.getElementById("dlgConfirm").open;
  document.getElementById("dlgConfirmCancel").click();
  const dres = await pd;
  ck("going back explicitly asks first (Cancel: nothing changes)", asked && dres === "Not changed" && H.plReg().list.dice.ver === "99.0.0", dres);

  // restore
  H.plStop("dice");
  if (keep) reg.list.dice = keep; else delete reg.list.dice;
  reg.auto = autoBefore;
  H.plSave(); H.plForgetBuilt("dice");
  H.setSource(before.dev ? before.url : null);
  if (keep && keep.on) { await H.plLoadBuiltin("dice"); H.plStart("dice"); }
}

// --- the plugin gallery (app.js "the plugin gallery"): the list's new fields (icon, author, homepage, changelog, tags,
// screenshots) are untrusted. Pictures only when small, really pictures and matching their SHA-256, shown from a blob;
// text only as text; links only https. Needs the hive-plugins site next to Hive (locally: node tools/serve-dev.mjs).
async function runGallery({ check, until }) {
  const H = window.hivePlugins, ck = (name, ok, detail = "") => check(name, ok, detail, "gallery");
  const enc = (t) => new TextEncoder().encode(t);
  const sha = async (b) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const loads = (url) => new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth); i.onerror = () => res(0); i.src = url; });
  const refused = async (name, p, re) => { let msg = ""; try { await p; msg = "loaded"; } catch (x) { msg = x.message; } ck(name, re.test(msg), msg); };
  const before = H.plSource(), keepF = { q: H.PLG.q, scope: H.PLG.scope, free: H.PLG.free, inst: H.PLG.inst };
  H.setSource(null);
  const r = await H.plRefreshRegistry();
  const d = r.list && r.list.dice;
  ck("the plugin list has Dice's icon (pinned), tags and changelog", !!d && d.icon === "icon.svg" && /^[0-9a-f]{64}$/.test(d.files["icon.svg"] || "") && d.tags.includes("dice") && !!d.changelog[d.version], d ? JSON.stringify({ icon: d.icon, tags: d.tags }) : r.err);
  if (!d) return;
  // 1. the real icon: checked, shown from a data: URL (an SVG; a blob: one opened in a tab would be Hive's origin)
  const url = await H.plAsset(d, "icon.svg").catch((x) => "refused: " + x.message);
  ck("an SVG icon whose SHA-256 matches the list loads as a data: picture (never blob:)", /^data:image\/svg\+xml/.test(url) && (await loads(url)) > 0, url.slice(0, 80));
  // 2. a wrong hash
  await refused("an icon whose SHA-256 doesn't match the list is refused", H.plAsset({ ...d, files: { ...d.files, "icon.svg": "0".repeat(64) } }, "icon.svg"), /doesn't match/);
  await refused("an icon the list has no fingerprint for is refused", H.plAsset({ ...d, files: { "manifest.json": d.files["manifest.json"] } }, "icon.svg"), /no fingerprint/);
  // 3. too big: while downloading, and a big one whose hash matches
  await refused("an icon bigger than the limit is refused while downloading", H.plAsset(d, "icon.svg", { max: 100 }), /too big/i);
  const big = enc(`<svg xmlns="http://www.w3.org/2000/svg">${"<!-- padding -->".repeat(5000)}</svg>`);
  await refused(`an icon over ${H.PLUGIN_MAX_ICON / 1024} KB is refused even when its hash matches`, H.plAssetCheck("icon.svg", big, await sha(big)), /too big/i);
  const bigShot = new Uint8Array(H.PLUGIN_MAX_SHOT + 1); bigShot.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await refused("a screenshot over the limit is refused", H.plAssetCheck("shot.png", bigShot, await sha(bigShot), H.PLUGIN_MAX_SHOT), /too big/i);
  // 4. not what it says it is
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), svg = enc('<svg xmlns="http://www.w3.org/2000/svg"/>');
  await refused("PNG bytes named .svg are refused", H.plAssetCheck("icon.svg", png, await sha(png)), /isn't an SVG/);
  await refused("SVG text named .png is refused", H.plAssetCheck("icon.png", svg, await sha(svg)), /isn't a \.png/);
  const page = enc("<html><body><script>parent.plgPwn = 1</script></body></html>");
  await refused("an HTML page named .svg is refused", H.plAssetCheck("icon.svg", page, await sha(page)), /isn't an SVG/);
  const ent = enc('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>');
  await refused("an SVG with a DOCTYPE or entities is refused", H.plAssetCheck("icon.svg", ent, await sha(ent)), /DOCTYPE/);
  // scripts the old check missed: a namespace prefix, character references, a line break inside javascript:, XHTML
  for (const [what, t] of [
    ["a <s:script> (namespace prefix)", '<svg xmlns="http://www.w3.org/2000/svg"><s:script xmlns:s="http://www.w3.org/2000/svg">parent.plgPwn = 1</s:script></svg>'],
    ["a link spelled with character references", '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink"><a x:href="&#106;avascript:parent.plgPwn=1"><rect width="9" height="9"/></a></svg>'],
    ["a javascript: link split by a line break", '<svg xmlns="http://www.w3.org/2000/svg"><a href="java\nscript:parent.plgPwn=1"><rect width="9" height="9"/></a></svg>'],
    ["XHTML elements", '<svg xmlns="http://www.w3.org/2000/svg"><h:img xmlns:h="http://www.w3.org/1999/xhtml" src="x"/></svg>'],
    ["a <svg:foreignObject>", '<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:foreignObject/></svg:svg>'],
  ]) { const b = enc(t); await refused(`an SVG with ${what} is refused`, H.plAssetCheck("icon.svg", b, await sha(b)), /scripts or embedded|character references|isn't an SVG/); }
  await refused("a file kind Hive doesn't show is refused", H.plAssetCheck("icon.html", svg, await sha(svg)), /not a picture/);
  const okBlob = await H.plAssetCheck("icon.svg", svg, await sha(svg)).catch(() => null);
  ck("a good SVG's blob gets the SVG type from Hive (not from the site)", !!okBlob && okBlob.type === "image/svg+xml", okBlob && okBlob.type);
  // 5. the list's fields: an odd one is dropped, never the entry (an older Hive ignores them all)
  const f = H.plRegistryParse(JSON.stringify({ plugins: [
    { id: "g-ok", version: "1.0.0", api: 1, scopes: ["user"], icon: "icon.svg", homepage: "https://example.com/x", tags: ["Fun", "fun"], changelog: { "1.0.0": "hi", "__proto__": "x", "bad": "y" }, screenshots: ["a.png", "missing.png", "s.html", "../a.png"],
      files: { "manifest.json": "a".repeat(64), "icon.svg": "b".repeat(64), "a.png": "c".repeat(64), "s.html": "d".repeat(64) } },
    { id: "g-odd", version: "1.0.0", api: 1, scopes: ["user"], icon: "nothere.svg", homepage: "javascript:alert(1)", changelog: "1.0.0: text", tags: "fun", files: { "manifest.json": "a".repeat(64) } },
    { id: "g-http", version: "1.0.0", api: 1, scopes: ["user"], icon: "icon.gif", homepage: "http://example.com/", files: { "manifest.json": "a".repeat(64), "icon.gif": "b".repeat(64) } },
    { id: "g-cred", version: "1.0.0", api: 1, scopes: ["user"], homepage: "https://me:pw@example.com/", files: { "manifest.json": "a".repeat(64) } },
    { id: "g-dots", version: "1.0.0", api: 1, scopes: ["user"], icon: "../../icon-512.png", files: { "manifest.json": "a".repeat(64), "../../icon-512.png": "b".repeat(64) } },
  ] }));
  const ok = f["g-ok"];
  ck("gallery fields are kept when they're right", !!ok && ok.icon === "icon.svg" && ok.homepage === "https://example.com/x" && ok.tags.join() === "fun" && Object.keys(ok.changelog).join() === "1.0.0" && ok.screenshots.join() === "a.png", JSON.stringify(ok));
  ck("odd gallery fields are dropped, the entry stays (icon not in files, javascript: and http: links, credentials)", !!f["g-odd"] && !f["g-odd"].icon && !f["g-odd"].homepage && !Object.keys(f["g-odd"].changelog).length && !f["g-odd"].tags.length && !!f["g-http"] && !f["g-http"].icon && !f["g-http"].homepage && !!f["g-cred"] && !f["g-cred"].homepage, JSON.stringify([f["g-odd"], f["g-http"], f["g-cred"]].map((x) => x && [x.icon, x.homepage])));
  ck("an icon path with .. drops the entry (like any file)", !f["g-dots"], Object.keys(f).join());
  // 6. HTML everywhere in an entry: shown as text in the gallery
  const evil = H.plRegistryParse(JSON.stringify({ plugins: [{ id: "g-html", version: "1.0.0", api: 1, scopes: ["user", "server"], permissions: ["messages:send", "ui:command"],
    name: '<img src=x onerror="window.plgPwn=1" id=plgx1>', description: '<b id=plgx2>bold</b><script>window.plgPwn=2</script>', author: '<a id=plgx3 href="javascript:alert(1)">me</a>',
    homepage: "javascript:alert(1)", tags: ["<i id=plgx4>x</i>"], changelog: { "1.0.0": '<iframe id=plgx5 src="https://evil.example/"></iframe>', "0.9.0": "<u id=plgx7>old</u>" },
    commands: [{ name: "plgx", usage: "<u id=plgx6>", description: "<s>" }], icon: "icon.svg", screenshots: ["s.svg"],
    files: { "manifest.json": "a".repeat(64), "icon.svg": "0".repeat(64), "s.svg": "1".repeat(64) } }] }));
  H.PLG.q = ""; H.PLG.scope = "all"; H.PLG.free = false; H.PLG.inst = false;
  const dlg = H.plGallery({ list: evil });
  const card = dlg.querySelector('[data-plg="g-html"]');
  await until(() => card && card.querySelector(".pl-gicon").title, 5000);
  // (its card says the least; a click on it shows all about it in the same window: both are looked at)
  const clean = () => ![1, 2, 3, 4, 5, 6, 7].some((n) => document.getElementById("plgx" + n)) && !window.plgPwn && !dlg.querySelector("script, iframe, i, u, s");
  const links = () => [...dlg.querySelectorAll("a")].map((a) => a.href), puzzle = (x) => !!x && !x.querySelector(".pl-gicon img") && !!x.querySelector(".pl-gicon .ui-ico");
  const ctxt = card ? card.textContent : "", ok1 = clean() && ctxt.includes("<b id=plgx2>bold</b>") && ctxt.includes("<img src=x"), ico1 = puzzle(card), why1 = card && card.querySelector(".pl-gicon").title, links1 = links();
  if (card) card.querySelector(".pl-g-open").click();
  const about = dlg.querySelector('.pl-g-more[data-plg="g-html"]'), hd = dlg.querySelector(".dlg-head");
  const shot0 = !!(about && about.querySelector(".pl-g-shot"));
  await until(() => hd && hd.querySelector(".pl-gicon") && hd.querySelector(".pl-gicon").title, 5000);
  const txt = about ? hd.textContent + about.textContent : "";
  ck("HTML in a plugin's name, description, author, tags, changelog and commands is shown as text", ok1 && !!about && txt.includes("<b id=plgx2>bold</b>") && txt.includes("<img src=x") && txt.includes("<iframe id=plgx5") && txt.includes("<u id=plgx7>") && txt.includes("<i id=plgx4>") && txt.includes("<a id=plgx3") && txt.includes("<u id=plgx6>") && txt.includes("<s>")
    && clean(), txt.slice(0, 200) || ctxt.slice(0, 200));
  ck("no link but https in the gallery", ![...links1, ...links()].some((a) => !/^https:/.test(a)), [...links1, ...links()].join() || "no links");
  ck("an icon that doesn't match its hash isn't shown (Hive's puzzle icon instead)", ico1 && puzzle(hd), why1);
  await until(() => !dlg.querySelector(".pl-g-shot"), 3000);
  ck("a screenshot that can't be checked isn't shown", shot0 && !!about && !dlg.querySelector(".pl-g-shot"), shot0 ? "" : "it never tried");
  dlg.close(); dlg.remove();
  // 7. the real gallery: the list's plugins, icons, what's new, search and filters, and the buttons' first step
  const g = H.plGallery();
  await until(() => g.querySelector('[data-plg="dice"] .pl-gicon img') && g.querySelector('[data-plg="pip-companion"] .pl-gicon img'), 8000);
  const dc = g.querySelector('[data-plg="dice"]'), di = dc && dc.querySelector(".pl-gicon img");
  await until(() => di && di.naturalWidth > 0, 3000);
  const made = (u) => u.startsWith("blob:") || u.startsWith("data:image/svg+xml"); // made by Hive from checked bytes, never the site's URL
  ck("the gallery lists the plugin list's plugins with their checked icons", !!di && made(di.src) && di.naturalWidth > 0 && [...g.querySelectorAll("img")].every((i) => made(i.src)), di ? di.src.slice(0, 80) : "no icon");
  const careful = g.querySelector('[data-plg="pip-companion"] .pl-risk.r2');
  const dv = (H.PL.regx.list && H.PL.regx.list.dice && H.PL.regx.list.dice.version) || "?"; // (the list's version: 1.2.0 since permissions)
  const cw = careful ? careful.textContent : "";
  if (dc) dc.querySelector(".pl-g-open").click(); // (all about it, in the same window)
  const da = g.querySelector('.pl-g-more[data-plg="dice"]'), news = !!da && da.textContent.includes("What's new in " + dv);
  if (da) g.querySelector(".dlg-back").click();
  ck("a plugin says what's new and marks careful permissions in words", news && /careful/.test(cw) && !g.querySelector(".pl-g-more"), dv);
  const cards = () => [...g.querySelectorAll(".pl-g-card")].map((c) => c.dataset.plg).join();
  const q = g.querySelector("#plgQ"), fr = g.querySelector("#plgFree"), scope = (v) => g.querySelector(`#plgScope input[value="${v}"]`).click();
  q.value = "/roll"; q.dispatchEvent(new Event("input"));
  ck("search finds the plugin with /roll", cards() === "dice", cards());
  q.value = "window"; q.dispatchEvent(new Event("input")); // (pip-companion's tag; "productivity" is the AI helper's too)
  ck("search looks at tags", cards() === "pip-companion", cards());
  q.value = ""; q.dispatchEvent(new Event("input"));
  fr.checked = true; fr.dispatchEvent(new Event("change"));
  ck("No permissions hides plugins that ask for some", cards() === "" && !!g.querySelector(".pl-g-empty"), cards());
  fr.checked = false; fr.dispatchEvent(new Event("change"));
  scope("server");
  const forSrv = Object.values(H.PL.regx.list).filter((e) => e.scopes.includes("server")).map((e) => e.id);
  ck("For servers keeps server plugins only", cards().split(",").sort().join() === forSrv.sort().join() && forSrv.includes("dice") && !forSrv.includes("pip-companion"), cards());
  scope("all");
  const btn = (root, re) => [...root.querySelectorAll("button")].find((x) => re.test(x.textContent.trim()));
  if (!H.plReg().list["pip-companion"]) { // "Add" goes through the usual review, a step of this window; Cancel adds nothing
    const b = btn(g.querySelector('[data-plg="pip-companion"]'), /^Add$/);
    if (b) b.click();
    await until(() => g.querySelector(".pl-step.pl-review"), 8000);
    const rv = g.querySelector(".pl-step.pl-review");
    ck("Add opens the permission review first", !!rv && /^Add .*\?$/.test(g.querySelector("h3").textContent) && !!rv.querySelector(".fm-pill.bad") && !H.plReg().list["pip-companion"], rv ? g.querySelector("h3").textContent : "no review");
    if (rv) btn(g, /^Cancel$/).click();
    await wait(400);
    ck("Cancel in the review adds nothing", !H.plReg().list["pip-companion"] && !g.querySelector(".pl-step"), "");
  }
  const T = window.hiveTest, s = T && T.S && T.S.servers.get(T.S.current);
  const open = g.querySelector('.pl-g-card[data-plg="dice"] .pl-g-open');
  if (open) open.click();
  const srvBtn = btn(g.querySelector(".dlg-foot"), /^Add to /);
  if (srvBtn && s && !H.splList(s).some((e) => e.id === "dice")) { // admins: what it may do here first; Cancel posts nothing
    const n0 = s.g.audit.length;
    srvBtn.click();
    await until(() => g.querySelector(".pl-step.spl-review"), 8000);
    const rv = g.querySelector(".pl-step.spl-review");
    ck("Add to a server shows what it may do there first", !!rv && rv.querySelectorAll("input[type=checkbox]").length === d.permissions.length + (d.optional || []).length, rv ? g.querySelector("h3").textContent : "no review");
    if (rv) btn(g, /^Cancel$/).click();
    await wait(600);
    ck("Cancel turns nothing on for the server", s.g.audit.length === n0 && !H.splList(s).some((e) => e.id === "dice"), "");
  }
  g.close(); g.remove();
  Object.assign(H.PLG, keepF);
  H.setSource(before.dev ? before.url : null);
}

// --- plugin commands, as user plugins (plugins/tests/cmd.js reports "C|what|json"): who may register, which names,
// how many, how often, and that one command gets one answer, a dice roll Hive makes, in the open channel
async function runCommands({ check, until }) {
  const H = window.hivePlugins, T = window.hiveTest;
  const ck = (name, ok, detail = "") => check(name, ok, detail, "commands");
  const code = await (await fetch(new URL("cmd.js", import.meta.url), { cache: "no-store" })).text();
  const reps = new Map(), prev = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prev) prev(key, text);
    const m = /^C\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    let v = null; try { v = JSON.parse(m[2]); } catch {}
    if (!reps.has(key)) reps.set(key, []);
    reps.get(key).push({ k: m[1], v });
  };
  const got = (key, k) => (reps.get(key) || []).filter((x) => x.k === k).map((x) => x.v);
  const man = (id, permissions) => ({ id, name: "Cmd " + id, version: "1.0.0", api: 1, permissions, entry: "plugin.js", description: "command tests" });
  const s = T.S.servers.get(T.S.current);
  const box = () => s.msgs.get(s.current);
  const nMsgs = () => box().rows.length;

  await H.testInstall(man("cmd-none", ["ui:composer"]), code, ["ui:composer"]);
  await H.testInstall(man("cmd-one", ["ui:command"]), code, ["ui:command"]);
  await H.testInstall(man("cmd-two", ["ui:command"]), code, ["ui:command"]);
  const ok = await until(() => ["cmd-none", "cmd-one", "cmd-two"].every((id) => got(id, "ready").length), 15000);
  ck("the command probes finished", ok, [...reps.keys()].join(" "));
  const reg0 = got("cmd-none", "reg")[0] || {};
  ck("register without ui:command is denied", !reg0.ok && reg0.code === "denied", JSON.stringify(reg0));
  ck("... and no command shows up for it", !H.slashAll("main").some((x) => x.c === "cmdnonecmd"), "");
  const reg1 = got("cmd-one", "reg")[0] || {};
  ck("register with ui:command", reg1.ok === true, JSON.stringify(reg1));
  const cmd = H.slashAll("main").find((x) => x.c === "cmdonecmd");
  ck("its command is in the message box's list, marked with the plugin", !!cmd && /Cmd cmd-one/.test(cmd.plugin || ""), cmd ? cmd.plugin : "missing");
  const sh = got("cmd-one", "shadow")[0] || [];
  ck("can't take a built-in command's name (clear, me, issue) or a kept one (help)", sh.length === 4 && sh.every((x) => !x.ok && x.code === "taken"), JSON.stringify(sh));
  ck("/clear is still Hive's own", H.slashAll("main").filter((x) => x.c === "clear").every((x) => !x.plugin), "");
  const bn = got("cmd-one", "badname")[0] || [];
  ck("odd names refused (spaces, __proto__, one letter)", bn.length === 3 && bn.every((x) => !x.ok && x.code === "bad_args"), JSON.stringify(bn));
  const ba = got("cmd-one", "badargs")[0] || [];
  ck("odd argument specs refused (unknown type, rest not last, option with a space, a regex)", ba.length === 4 && ba.every((x) => !x.ok && x.code === "bad_args"), JSON.stringify(ba));
  const shared = ["cmd-one", "cmd-two"].map((id) => got(id, "shared")[0] || {});
  ck("a name another plugin has is refused (one of two gets 'sharedcmd')", shared.filter((x) => x.ok).length === 1 && shared.some((x) => x.code === "taken"), JSON.stringify(shared));
  const many = got("cmd-one", "many")[0] || [];
  ck("at most 5 commands per plugin", many.includes("too_many"), many.join(","));
  const flood = got("cmd-one", "flood")[0] || [];
  ck("flooding registrations is rate limited (20 a minute)", flood[0] === "ok" && flood.filter((x) => x === "rate_limited").length >= 20, flood.join(","));
  const r1 = H.PL.run.get("cmd-one");
  ck("... and it never holds more than 5", r1 && r1.commands.size <= 5, r1 ? r1.commands.size : "");
  const fake = got("cmd-one", "fake")[0] || {};
  ck("an answer with a made-up token is refused", !fake.ok && fake.code === "expired", JSON.stringify(fake));

  // the command itself: a dice roll Hive makes, once
  await new Promise((r) => setTimeout(r, 2500)); // its calls above used up most of its burst: let it refill
  const n0 = nMsgs();
  const sc = H.slashCommand("/cmdonecmd 2d6+3", "main");
  ck("typed '/cmdonecmd 2d6+3' runs the plugin's command", !!sc && typeof sc.run === "function", JSON.stringify(sc && Object.keys(sc)));
  const bad = H.slashCommand("/cmdonecmd 2x6", "main");
  ck("a wrong dice argument is caught before sending (the text stays)", !!bad && /dice like/.test(bad.err || ""), JSON.stringify(bad));
  if (sc && sc.run) sc.run("main");
  await until(() => got("cmd-one", "again").length > 0, 6000);
  const ev = got("cmd-one", "got")[0] || {};
  ck("the plugin gets {name, args, token}", ev.name === "cmdonecmd" && ev.args === "2d6+3" && ev.token, JSON.stringify(ev));
  ck("only the plugin that owns the command gets it", !got("cmd-two", "got").length && !got("cmd-none", "got").length, "");
  const rep = got("cmd-one", "reply")[0] || {};
  ck("its dice answer is accepted (Hive rolled)", rep.r && rep.r.ok && rep.r.v && rep.r.v.rolls.length === 2, JSON.stringify(rep));
  await until(() => nMsgs() > n0, 4000);
  const msg = box().rows[box().rows.length - 1];
  const fair = msg && window.hiveDice.cleanDice(msg.dice || (msg.send && msg.send.payload.dice));
  ck("one dice message in the open channel, checked (rolls fit, total adds up)", nMsgs() === n0 + 1 && fair && fair.spec === "2d6+3" && /^🎲 2d6\+3 → /.test(msg.t), msg ? msg.t : "none");
  ck("... with the numbers the plugin was told", fair && rep.r && rep.r.v && fair.total === rep.r.v.total, "");
  const again = got("cmd-one", "again")[0] || {};
  ck("a second answer to the same command is refused", again.r && !again.r.ok && again.r.code === "expired", JSON.stringify(again));
  // a notice (shown as text), a wrong spec, both at once
  for (const a of ["notice", "bad", "both"]) H.plRunCommand(r1, "cmdonecmd", "main", a);
  await until(() => got("cmd-one", "again").length >= 4, 8000);
  const rs = Object.fromEntries(got("cmd-one", "reply").map((x) => [x.args, x.r]));
  ck("a notice answer shows as text, not HTML", rs.notice && rs.notice.ok && !document.getElementById("plinj3") && !document.querySelector("#toast b"), JSON.stringify(rs.notice));
  ck("a dice answer Hive can't read is refused, nothing sent", rs.bad && !rs.bad.ok && rs.bad.code === "bad_args", JSON.stringify(rs.bad));
  ck("dice and a notice at once is refused", rs.both && !rs.both.ok && rs.both.code === "bad_args", JSON.stringify(rs.both));
  const ag = Object.fromEntries(got("cmd-one", "again").map((x) => [x.args, x.r]));
  ck("a refused answer doesn't use the command up: the plugin can still answer (a notice here)", ag.bad && ag.bad.ok && ag.both && ag.both.ok && ag.notice && !ag.notice.ok && ag.notice.code === "expired", JSON.stringify(ag));
  await new Promise((r) => setTimeout(r, 500));
  ck("no other message was sent", nMsgs() === n0 + 1, nMsgs() - n0);

  H.testRemove("cmd-one");
  ck("a removed plugin's commands are gone", !H.slashAll("main").some((x) => x.c === "cmdonecmd") && H.slashCommand("/cmdonecmd d6", "main") === null, "");
  for (const id of ["cmd-none", "cmd-two"]) H.testRemove(id);
  H.PL.testLog = prev;
}

// --- ai:generate and ui:banner (app.js "AI provider (your own API key), for plugins"): the key never reaches a plugin,
// only plugins with the permission may use it, only where the channel allows the AI helper and isn't user only, one
// request at a time, a rate limit, size caps; the answer only reaches the message box right after a click or command.
// Needs a protected server I own open (it adds the channels ai-test-on / ai-test-off / ai-test-useronly once).
// A fake provider: window.fetch is replaced for api.anthropic.com while it runs; no real key, no real request.
export async function runAi({ check = null, until = null, log = true } = {}) {
  const rows = [];
  check = check || ((name, ok, detail = "", from = "host") => rows.push({ from, name, ok: !!ok, detail: String(detail) }));
  until = until || (async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; });
  const H = window.hivePlugins, A = window.hiveAi, T = window.hiveTest, C = window.hiveChan, ck = (name, ok, detail = "") => check(name, ok, detail, "ai");
  const S = T.S, s = S.servers.get(S.current);
  if (!s || s.dm || S.home || !s.g || !s.g.prot || s.g.owner !== s.me) { ck("needs a protected server I own, open", false, s ? s.name : "none"); return finish(); }
  const startCh = s.current;
  const rid = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const chan = async (name, members, helper) => {
    let c = [...s.channels.values()].find((x) => x.name === name);
    if (!c) { const id = rid(); await H.sendGov(s, { k: "channel", id, name, ...(members ? { ai: "members" } : {}) }); await until(() => s.channels.has(id), 8000); c = s.channels.get(id); }
    if ((A.aiHelperWhyAt(s, c.id) === null) !== helper || helper) await H.sendGov(s, { k: "channel-settings", id: c.id, aiHelper: helper });
    await wait(200);
    return c.id;
  };
  const ON = await chan("ai-test-on", true, true), OFF = await chan("ai-test-off", true, false), UO = await chan("ai-test-useronly", false, true);
  ck("test channels: helper on / off / user only (switch on)", A.aiHelperWhyAt(s, ON) === null && /off/.test(A.aiHelperWhyAt(s, OFF) || "") && /user-only/.test(A.aiHelperWhyAt(s, UO) || ""), [A.aiHelperWhyAt(s, OFF), A.aiHelperWhyAt(s, UO)].join(" / "));
  const open = async (id) => { await C.openChannel(s, id); await wait(300); };

  // the fake provider, and every message Hive sends to a plugin frame
  const KEY = "sk-ant-TEST-" + rid() + rid();
  const realFetch = window.fetch, keep = localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith("hive-ai")) || "x");
  const reqs = [];
  let delay = 5, reply = "Hello **bees**! <b>bold?</b>";
  window.fetch = async (url, opt = {}) => {
    if (!/^https:\/\/(api\.anthropic\.com|api\.openai\.com|openrouter\.ai)\//.test(String(url))) return realFetch(url, opt);
    const body = JSON.parse(opt.body);
    reqs.push({ url: String(url), headers: { ...opt.headers }, body });
    const enc = new TextEncoder(), sig = opt.signal, parts = reply.match(/.{1,6}/gs) || [];
    if (sig && sig.aborted) throw new DOMException("aborted", "AbortError");
    return new Response(new ReadableStream({ async start(c) {
      for (const p of parts) {
        await wait(delay);
        if (sig && sig.aborted) { try { c.error(new DOMException("aborted", "AbortError")); } catch {} return; }
        c.enqueue(enc.encode("data: " + JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: p } }) + "\n\n"));
      }
      c.enqueue(enc.encode('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'));
      c.close();
    } }), { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  const sent = [], realPost = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (m, ...rest) { try { sent.push(JSON.stringify(m)); } catch { sent.push("?"); } return realPost.call(this, m, ...rest); };
  const setKey = (k) => { const c = A.aiConf(); c.p = "anthropic"; if (k) c.keys.anthropic = k; else delete c.keys.anthropic; A.aiSave(c); };

  const reps = new Map(), prev = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prev) prev(key, text);
    const m = /^A\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    let v = null; try { v = JSON.parse(m[2]); } catch {}
    reps.set(key + "|" + m[1], v);
  };
  const code = await (await fetch(new URL("ai.js", import.meta.url), { cache: "no-store" })).text();
  const PERMS = ["ai:generate", "messages:read:current", "ui:command", "ui:composer", "ui:banner", "storage"];
  const man = (id, permissions) => ({ id, name: "AI " + id, version: "1.0.0", api: 1, permissions, entry: "plugin.js", description: "ai tests" });
  const cmdName = (id) => id.replace(/[^a-z0-9]/g, "").slice(0, 16);
  let seq = 0;
  const ask = async (id, what, json, { ms = 15000, before } = {}) => {
    const tag = "t" + (++seq), r = H.PL.run.get(id);
    if (!r) return { missing: id };
    H.plRunCommand(r, cmdName(id), "main", `${tag} ${what}${json === undefined ? "" : " " + JSON.stringify(json)}`);
    if (before) before(r);
    await until(() => reps.has(id + "|" + tag), ms);
    return reps.get(id + "|" + tag);
  };
  const call = (id, m, a, o) => ask(id, "call", { m, a }, o);
  try {
    await open(ON);
    setKey(null);
    await H.testInstall(man("ai-probe", PERMS), code, PERMS);
    await H.testInstall(man("ai-noperm", ["ui:command", "ui:composer"]), code, ["ui:command", "ui:composer"]);
    const ready = await until(() => reps.has("ai-probe|ready") && reps.has("ai-noperm|ready"), 15000);
    ck("the AI probes started", ready, [...reps.keys()].join(" "));
    const r = H.PL.run.get("ai-probe");

    // 1. without the permission: nothing
    const np = [];
    for (const [m, a] of [["ai.status", {}], ["ai.generate", { prompt: "hi" }], ["ai.stop", {}], ["ai.settings", {}], ["ui.banner.show", { text: "x" }], ["ui.banner.hide", {}], ["ui.addAction", { id: "c", where: "channel", label: "x" }], ["messages.jump", { id: "1" }], ["channel.markRead", {}]]) {
      const x = await call("ai-noperm", m, a);
      np.push(m + ":" + (x && (x.ok ? "ALLOWED" : x.code)));
    }
    ck("a plugin without ai:generate can't call ai.* (and without ui:banner / messages:read:current no bar, channel entry, jump or mark read)", np.every((x) => /:denied$/.test(x)), np.join(" "));

    // 2. no key: refused, the plugin is told where to add one (and nothing goes out)
    const n0 = reqs.length;
    let x = await call("ai-probe", "ai.status", {});
    ck("ai.status without a key: key false, allowed true, no key in it", x && x.ok && x.v.key === false && x.v.allowed === true && !("apiKey" in x.v), JSON.stringify(x));
    x = await ask("ai-probe", "gen", { prompt: "hello" });
    ck("ai.generate without a key is refused (no_key, with the place to add one)", x && !x.ok && x.code === "no_key" && /AI keys/.test(x.msg) && reqs.length === n0, JSON.stringify(x));

    // 3. with a key, in a channel that allows the helper: streamed, then the whole text
    setKey(KEY);
    await wait(300);
    const evt = reps.get("ai-probe|ai-ev");
    ck("the plugin hears that a key was added (event ai), without the key", !!evt && evt.key === true && !JSON.stringify(evt).includes(KEY), JSON.stringify(evt));
    x = await ask("ai-probe", "gen", { prompt: "hello", system: "be brief", job: "j1", maxTokens: 300 });
    const q = reqs[reqs.length - 1];
    ck("ai.generate works where the channel allows it", x && x.ok && x.v.text === reply && x.v.model && x.v.provider, JSON.stringify(x && (x.v || x)));
    ck("... it streamed (ai.chunk events to the calling frame, the last one = the whole text)", x && x.chunks > 0 && x.last && x.last.job === "j1" && x.last.text === reply, x && JSON.stringify(x.last));
    ck("... Hive made the request with the key, the plugin's text and its limits", !!q && q.headers["x-api-key"] === KEY && q.body.system === "be brief" && q.body.max_tokens === 300 && q.body.messages[0].content === "hello", q ? JSON.stringify({ sys: q.body.system, mt: q.body.max_tokens }) : "no request");

    // 4. where it isn't allowed: the host decides by the plugin's channel
    await open(OFF);
    const n1 = reqs.length;
    x = await ask("ai-probe", "gen", { prompt: "hello" });
    ck("ai.generate is refused where the channel's AI helper switch is off (ai_off, with the reason)", x && !x.ok && x.code === "ai_off" && /off in this channel/.test(x.msg), JSON.stringify(x));
    const news = () => reps.get("ai-probe|ai-ev") || {};
    ck("the plugin hears that the AI can't be used here (event ai), without the key and without the channel's name", await until(() => news().allowed === false, 3000) && !JSON.stringify(news()).includes(KEY) && !JSON.stringify(news()).includes("ai-test"), JSON.stringify(news()));
    reps.delete("ai-probe|ai-ev");
    await open(UO); await wait(800);
    ck("... nothing when the next channel has the same answer", !reps.has("ai-probe|ai-ev"), JSON.stringify(news()));
    await open(ON);
    ck("... and that it can be again", await until(() => news().allowed === true, 3000), JSON.stringify(news()));
    await open(OFF);
    await open(UO);
    x = await ask("ai-probe", "gen", { prompt: "hello" });
    const st = await call("ai-probe", "ai.status", {});
    ck("ai.generate is refused in a user-only channel even with the switch on", x && !x.ok && x.code === "ai_off" && /user-only/.test(x.msg) && st && st.ok && st.v.allowed === false, JSON.stringify([x, st && st.v]));
    ck("... and nothing went to the provider from those channels", reqs.length === n1, reqs.length - n1);
    x = await call("ai-probe", "messages.list", { limit: 5 });
    await open(ON);

    // 5. one at a time, Stop, a channel switch stops it
    delay = 40; reply = "x".repeat(120);
    r.aiRuns = [];
    x = await ask("ai-probe", "busy");
    ck("one request at a time per plugin (busy)", x && !x.b.ok && x.b.code === "busy" && x.a.ok, JSON.stringify(x && [x.b.code, x.a.ok]));
    x = await ask("ai-probe", "stop");
    ck("ai.stop stops it (cancelled)", x && x.s.ok && x.s.v === true && !x.a.ok && x.a.code === "cancelled", JSON.stringify(x));
    r.aiRuns = [];
    const tag = "t" + (seq + 1);
    const pBg = ask("ai-probe", "bg", { prompt: "long" });
    await until(() => reps.has("ai-probe|" + tag + "-started"), 5000);
    await wait(150);
    await open(OFF);
    x = await pBg;
    ck("switching channels stops a running request (moved)", x && !x.ok && x.code === "moved", JSON.stringify(x));
    await open(ON);
    delay = 5; reply = "Hello **bees**! <b>bold?</b>";

    // 6. sizes and shapes
    r.aiRuns = [];
    const sz = ((await ask("ai-probe", "sizes", { max: A.AI_MAX_IN })) || []).map((code) => ({ code }));
    sz.push((await call("ai-probe", "ai.generate", { messages: [{ role: "system", content: "x" }] })) || {});
    sz.push((await call("ai-probe", "ai.generate", { messages: [{ role: "assistant", content: "x" }, { role: "user", content: "y" }] })) || {});
    sz.push((await call("ai-probe", "ai.generate", { prompt: "a", messages: [{ role: "user", content: "y" }] })) || {});
    sz.push((await call("ai-probe", "ai.generate", { prompt: "a", maxTokens: 9000 })) || {});
    ck("size and shape caps: too long, too much in all, odd roles, assistant first, prompt + messages, maxTokens > 8000", sz.map((y) => y.code).join() === "bad_args,too_big,bad_args,bad_args,bad_args,bad_args", sz.map((y) => y.ok ? "ok" : y.code).join());
    x = await call("ai-probe", "ai.generate", { messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }] });
    ck("a conversation (messages) goes through as the provider's messages", x && x.ok && JSON.stringify(reqs[reqs.length - 1].body.messages.map((m) => m.role)) === '["user","assistant","user"]', JSON.stringify(x && (x.code || "ok")));

    // 7. the rate limit
    r.aiRuns = [];
    x = await ask("ai-probe", "rate", undefined, { ms: 30000 });
    ck(`at most ${A.AI_RATE.min} requests a minute per plugin`, Array.isArray(x) && x.slice(0, A.AI_RATE.min).every((y) => y === "ok") && x.slice(A.AI_RATE.min).every((y) => y === "rate_limited"), JSON.stringify(x));
    r.aiRuns = [];

    // 8. the answer into the message box: only in the window its command / click opened, into that box
    const ta = document.getElementById("text");
    ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true }));
    x = await ask("ai-probe", "geninsert");
    ck("a draft right after its /command goes into the message box (as text, not sent)", x && x.g.ok && x.ins.ok && ta.value === reply, JSON.stringify(x && x.ins) + " / " + ta.value);
    ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true }));
    x = await call("ai-probe", "composer.insert", { text: "sneaky" }, { before: (rr) => { rr.cw = null; } });
    ck("composer.insert without a click or command is refused", x && !x.ok && x.code === "needs_click" && ta.value === "", JSON.stringify(x));
    r.aiRuns = [];

    // 9. what an AI plugin may read: no disappearing or unsent messages (the old Catch up's rule, in the host now)
    const rn = H.PL.run.get("ai-noperm"), me = s.me;
    const fake = { id: "1", s: me, t: "x", at: new Date().toISOString(), exp: Date.now() + 60000 };
    ck("a plugin that can use the AI key doesn't get disappearing messages; others still do", H.plVisible(s, fake, r) === false && H.plVisible(s, fake, rn) === true, "");
    ck("... nor messages not sent yet, folded bot messages or scheduled ones that aren't due", H.plVisible(s, { ...fake, exp: 0, local: true }, r) === false && H.plVisible(s, { ...fake, exp: 0, botOff: true }, rn) === false && H.plVisible(s, { ...fake, exp: 0, lat: Date.now() + 60000 }, rn) === false, "");
    x = await call("ai-probe", "messages.list", { unread: true, limit: 200 });
    const x2 = await call("ai-probe", "messages.list", { limit: 201 });
    ck("messages.list: unread works, limit up to 200", x && x.ok && Array.isArray(x.v) && x2 && x2.code === "bad_args", JSON.stringify([x && x.ok, x2 && x2.code]));
    x = await call("ai-probe", "messages.jump", { id: "no-such-message" });
    ck("messages.jump to a message that isn't here: not_found", x && x.code === "not_found", JSON.stringify(x));
    x = await call("ai-probe", "channel.markRead", {}, { before: (rr) => { rr.clickUntil = 0; } });
    const x3 = await call("ai-probe", "ai.settings", {}, { before: (rr) => { rr.clickUntil = 0; } });
    ck("Mark as read and opening AI keys need a click (needs_click)", x && x.code === "needs_click" && x3 && x3.code === "needs_click" && !document.querySelector("#dlgUser[open]"), JSON.stringify([x, x3]));

    // 10. the bar: text only, Hive's frame, goes with its channel; the channel menu entry
    x = await call("ai-probe", "ui.banner.show", { text: '<b id=plbnx>hi</b><img src=x onerror="window.plbnPwn=1">', button: "<i>Go</i>", icon: "✨" });
    const bar = document.getElementById("plBanners");
    ck("ui.banner.show draws a bar with the plugin's name and its text as text", x && x.ok && !!bar && !bar.hidden && bar.textContent.includes("<b id=plbnx>") && bar.textContent.includes("AI ai-probe") && !document.getElementById("plbnx") && !bar.querySelector("img, b, i") && !window.plbnPwn, bar ? bar.textContent.slice(0, 120) : "no bar");
    const btn = bar && bar.querySelector(".pl-banner-btn");
    if (btn) btn.click();
    await until(() => reps.has("ai-probe|banner-ev"), 4000);
    ck("its button tells the plugin (banner event) and counts as a click", (reps.get("ai-probe|banner-ev") || {}).action === "button" && r.clickUntil > Date.now(), JSON.stringify(reps.get("ai-probe|banner-ev")));
    await open(OFF);
    ck("the bar goes when the channel changes", !bar.isConnected || bar.hidden || !bar.textContent.includes("plbnx"), bar.textContent.slice(0, 60));
    await open(ON);
    x = await call("ai-probe", "ui.addAction", { id: "cu", where: "channel", label: "<b>Catch</b> up…", icon: "✨" });
    ck("ui.addAction where channel needs ui:banner and works with it", x && x.ok, JSON.stringify(x));
    x = await call("ai-probe", "ui.addAction", { id: "p1", where: "channel", label: "x", pin: true });
    const x4 = await call("ai-probe", "ui.addAction", { id: "p2", where: "composer", label: "x", pin: true });
    const x5 = await call("ai-probe", "ui.addAction", { id: "p3", where: "composer", label: "y", pin: true });
    const pinBtn = document.getElementById("plPin-ai-probe");
    ck("a pinned message box button: composer only, one per plugin, its own button with the plugin's name", x && x.code === "bad_args" && x4 && x4.ok && x5 && x5.code === "too_many" && !!pinBtn && /AI ai-probe/.test(pinBtn.getAttribute("aria-label")), JSON.stringify([x && x.code, x4 && x4.ok, x5 && x5.code]));
    x = await call("ai-probe", "ui.post", { data: { hi: 1 } });
    ck("ui.post reaches only its own other frames (none here)", x && x.ok && x.v === 0, JSON.stringify(x));

    // 11. a server plugin never gets ai:generate
    if (H.P && window.hiveGov && window.hiveGov.iCan(s, H.P.MANAGE_PLUGINS)) {
      const sm = await H.testServerPlugin(man("ai-srv", ["ai:generate", "storage"]), "/* test */");
      await H.sendGov(s, { k: "server-plugin", id: "ai-srv", on: true, perms: ["ai:generate", "storage"] });
      await until(() => H.splList(s).some((e) => e.id === "ai-srv"), 5000);
      H.splSetMine(s.id, "ai-srv", { ok: ["ai:generate"] });
      const got = H.splPerms(s, "ai-srv", sm);
      ck("a server plugin never gets ai:generate (even when the server and the member allow it)", !got.includes("ai:generate") && got.includes("storage"), got.join());
      await H.sendGov(s, { k: "server-plugin", id: "ai-srv", on: false, perms: [] });
      H.testServerForget("ai-srv");
    }

    // 12. the key never went into a sandbox
    const leak = sent.filter((t) => t.includes(KEY) || t.includes(KEY.slice(0, 16)));
    ck(`the key is in none of the ${sent.length} messages Hive sent to plugin frames`, sent.length > 20 && !leak.length, leak.length ? leak[0].slice(0, 120) : "");
    ck("... nor in the sandbox page or any plugin frame's srcdoc", ![...document.querySelectorAll("iframe")].some((f) => (f.srcdoc || "").includes(KEY)), "");
  } catch (e) {
    ck("ai tests ran", false, String((e && e.stack) || e));
  } finally {
    MessagePort.prototype.postMessage = realPost;
    window.fetch = realFetch;
    for (const id of ["ai-probe", "ai-noperm"]) H.testRemove(id);
    H.PL.testLog = prev;
    setKey(null);
    if (keep && keep !== "x") { const k = Object.keys(localStorage).find((y) => y.endsWith("hive-ai")) || ""; if (k) localStorage.setItem(k, keep); }
    if (s.channels.has(startCh)) await C.openChannel(s, startCh);
  }
  return finish();
  function finish() {
    if (log && rows.length) { const f = rows.filter((x) => !x.ok); console.table(rows); console.log(`ai tests: ${rows.length - f.length} passed, ${f.length} failed`); }
    return { passed: rows.filter((x) => x.ok).length, failed: rows.filter((x) => !x.ok).length, rows };
  }
}

// --- ui:note and message entries with ai: true (16 Nov 2026, the AI helper's Translate): an AI entry only where the
// plugin may use the AI for that message (greyed out with the reason elsewhere, and then it gets nothing); a note only
// under a message the plugin was handed (or may read), drawn as text with the plugin's name, gone when it stops.
// Needs a protected server I own open (it reuses / adds the channels ai-test-on / ai-test-off / ai-test-useronly and
// posts one test message in each).
export async function runNote({ check = null, until = null, log = true } = {}) {
  const rows = [];
  check = check || ((name, ok, detail = "", from = "host") => rows.push({ from, name, ok: !!ok, detail: String(detail) }));
  until = until || (async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; });
  const H = window.hivePlugins, A = window.hiveAi, T = window.hiveTest, C = window.hiveChan, ck = (name, ok, detail = "") => check(name, ok, detail, "note");
  const S = T.S, s = S.servers.get(S.current);
  if (!s || s.dm || S.home || !s.g || !s.g.prot || s.g.owner !== s.me) { ck("needs a protected server I own, open", false, s ? s.name : "none"); return finish(); }
  const startCh = s.current;
  const rid = () => [...crypto.getRandomValues(new Uint8Array(6))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const chan = async (name, members, helper) => {
    let c = [...s.channels.values()].find((x) => x.name === name);
    if (!c) { const id = rid(); await H.sendGov(s, { k: "channel", id, name, ...(members ? { ai: "members" } : {}) }); await until(() => s.channels.has(id), 8000); c = s.channels.get(id); }
    if ((A.aiHelperWhyAt(s, c.id) === null) !== helper || helper) await H.sendGov(s, { k: "channel-settings", id: c.id, aiHelper: helper });
    await wait(200);
    return c.id;
  };
  const ON = await chan("ai-test-on", true, true), OFF = await chan("ai-test-off", true, false), UO = await chan("ai-test-useronly", false, true);
  const open = async (id) => { await C.openChannel(s, id); await wait(300); };
  const post = async (chId, t) => {
    await open(chId);
    await C.sendEvent(s, chId, { k: "msg", t });
    await until(() => C.boxFor(s, chId).rows.some((m) => m.t === t && !m.local), 8000);
    return C.boxFor(s, chId).rows.filter((m) => m.t === t && !m.local).pop();
  };
  const reps = new Map(), evs = {}, prev = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prev) prev(key, text);
    const m = /^N\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    let v = null; try { v = JSON.parse(m[2]); } catch {}
    if (m[1] === "action" || m[1] === "note") (evs[key] || (evs[key] = [])).push({ k: m[1], v });
    else reps.set(key + "|" + m[1], v);
  };
  const ids = ["note-probe", "note-noai", "note-nonote"];
  const cmdName = (id) => id.replace(/[^a-z0-9]/g, "").slice(0, 16);
  let seq = 0;
  const call = async (id, m, a) => {
    const tag = "t" + (++seq), r = H.PL.run.get(id);
    if (!r) return { missing: id };
    H.plRunCommand(r, cmdName(id), "main", `${tag} call ${JSON.stringify({ m, a })}`);
    await until(() => reps.has(id + "|" + tag), 10000);
    return reps.get(id + "|" + tag);
  };
  const items = (m) => H.pluginMsgItems(s, m).filter((x) => x && x.label);
  const entry = (m, id, label) => items(m).find((x) => x.label === `${label} · Note ${id}`);
  const noteEl = (m) => document.querySelector(`#log .msg[data-id="${CSS.escape(String(m.id))}"] .pl-note`);
  const evCount = (id, k) => (evs[id] || []).filter((x) => x.k === k).length;
  try {
    const code = await (await fetch(new URL("note.js", import.meta.url), { cache: "no-store" })).text();
    const man = (id, permissions) => ({ id, name: "Note " + id, version: "1.0.0", api: 1, permissions, entry: "plugin.js", description: "note tests" });
    const perms = { "note-probe": ["ai:generate", "ui:message", "ui:note", "ui:command", "ui:composer"], "note-noai": ["ui:message", "ui:note", "ui:command", "ui:composer"], "note-nonote": ["ai:generate", "ui:message", "ui:command", "ui:composer"] };
    for (const id of ids) await H.testInstall(man(id, perms[id]), code, perms[id]);
    ck("the note probes started", await until(() => ids.every((id) => reps.has(id + "|ready")), 15000), [...reps.keys()].join(" "));
    ck("ai: true is for message entries only (a composer one: bad_args)", ids.every((id) => JSON.stringify(reps.get(id + "|ready")) === '["ok","ok","bad_args"]'), ids.map((id) => JSON.stringify(reps.get(id + "|ready"))).join(" "));

    const tag = rid();
    const mOn = await post(ON, `Hallo <b id="plnoteinj">zusammen</b> ${tag}`), mOff = await post(OFF, `Guten Tag ${tag}`), mUo = await post(UO, `Nur Menschen ${tag}`);
    ck("test messages posted", !!(mOn && mOff && mUo), [!!mOn, !!mOff, !!mUo].join());

    // where the AI helper is on: offered to plugins that may use the AI, never to one that may not
    await open(ON);
    const pOn = entry(mOn, "note-probe", "Probe translate");
    ck("AI entry offered where the AI helper is on", !!pOn && !pOn.disabled, pOn ? pOn.tip || "" : "missing");
    ck("a plugin without ai:generate gets no AI entry (its plain one stays)", !entry(mOn, "note-noai", "Probe translate") && !!entry(mOn, "note-noai", "Probe plain"), items(mOn).map((x) => x.label).join(" / "));

    // where it's off or user only: greyed out with the reason, a click hands nothing over
    await open(OFF);
    const pOff = entry(mOff, "note-probe", "Probe translate");
    ck("AI entry greyed out where the AI helper is off, with the reason", !!pOff && pOff.disabled && /off in/.test(pOff.tip || ""), pOff ? pOff.tip : "missing");
    const before = evCount("note-probe", "action");
    if (pOff) pOff.run();
    await wait(600);
    ck("... and clicking it gives the plugin nothing", evCount("note-probe", "action") === before, evCount("note-probe", "action") - before);
    const nOff = await call("note-probe", "ui.note.show", { id: String(mOff.id), text: "x" });
    ck("no note under a message it wasn't handed (and can't read)", nOff && !nOff.ok && nOff.code === "not_found", JSON.stringify(nOff));
    await open(UO);
    const pUo = entry(mUo, "note-probe", "Probe translate");
    ck("AI entry greyed out in a user-only channel, with the reason", !!pUo && pUo.disabled && /user-only/.test(pUo.tip || ""), pUo ? pUo.tip : "missing");

    // a click on the entry where it's on: that one message, then a note under it
    await open(ON);
    const n0 = await call("note-probe", "ui.note.show", { id: String(mOn.id), text: "x" });
    ck("before the click: no note (not handed, no read permission)", n0 && !n0.ok && n0.code === "not_found", JSON.stringify(n0));
    entry(mOn, "note-probe", "Probe translate").run();
    await until(() => evCount("note-probe", "action") > before, 5000);
    const ev = (evs["note-probe"] || []).filter((x) => x.k === "action").pop();
    ck("the click hands over that one message", ev && ev.v.id === "tr" && ev.v.where === "message" && ev.v.message && ev.v.message.text === mOn.t, JSON.stringify(ev && ev.v).slice(0, 200));
    const n1 = await call("note-probe", "ui.note.show", { id: String(mOn.id), text: "<b id=\"plnoteinj2\">Hello</b>‮evil", title: "Translated from German", close: "Hide it" });
    await wait(200);
    const el = noteEl(mOn);
    ck("the note shows under that message", n1 && n1.ok && !!el, JSON.stringify(n1));
    ck("... as text (no HTML), without bidi overrides", !!el && !document.getElementById("plnoteinj2") && el.textContent.includes("<b") && !el.textContent.includes("‮"), el ? el.textContent.slice(0, 120) : "");
    ck("... marked with the plugin's name and its title", !!el && /Translated from German · Note note-probe/.test(el.textContent), el ? el.textContent : "");
    ck("the message's own text is untouched", (document.querySelector(`#log .msg[data-id="${CSS.escape(String(mOn.id))}"] .text`) || {}).textContent.startsWith("Hallo"), "");
    const closeBtn = el && el.querySelector(".pl-note-close");
    if (closeBtn) closeBtn.click();
    await until(() => evCount("note-probe", "note") > 0, 3000);
    ck("its link closes it and tells the plugin", !noteEl(mOn) && (evs["note-probe"] || []).some((x) => x.k === "note" && x.v.id === String(mOn.id) && x.v.action === "close"), JSON.stringify(evs["note-probe"] || []).slice(-160));
    await call("note-probe", "ui.note.show", { id: String(mOn.id), text: "again" });
    const h = await call("note-probe", "ui.note.hide", { id: String(mOn.id) });
    await wait(150);
    ck("ui.note.hide takes it away", h && h.ok && h.v === true && !noteEl(mOn), JSON.stringify(h));
    const e1 = await call("note-probe", "ui.note.show", { id: String(mOn.id) });
    ck("an empty note is refused", e1 && !e1.ok && e1.code === "empty", JSON.stringify(e1));
    entry(mOn, "note-nonote", "Probe translate").run();
    await wait(300);
    const nn = await call("note-nonote", "ui.note.show", { id: String(mOn.id), text: "x" });
    ck("without ui:note: denied, even for a message it was handed", nn && !nn.ok && nn.code === "denied", JSON.stringify(nn));
    await call("note-probe", "ui.note.show", { id: String(mOn.id), text: "stays until the plugin stops" });
    await open(OFF); await open(ON);
    ck("the note is still there after switching channels (memory, this session)", !!noteEl(mOn), "");
    H.testRemove("note-probe");
    await wait(150);
    ck("when the plugin stops, its notes go", !noteEl(mOn), "");
  } catch (e) {
    ck("note tests ran", false, String((e && e.stack) || e));
  } finally {
    for (const id of ids) H.testRemove(id);
    H.PL.testLog = prev;
    if (s.channels.has(startCh)) await C.openChannel(s, startCh);
  }
  return finish();
  function finish() {
    if (log && rows.length) { const f = rows.filter((x) => !x.ok); console.table(rows); console.log(`note tests: ${rows.length - f.length} passed, ${f.length} failed`); }
    return { passed: rows.filter((x) => x.ok).length, failed: rows.filter((x) => !x.ok).length, rows };
  }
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
  check("a send from a server plugin still asks me first, saying whose plugin and where", !!ask && /Probe \(server plugin\) wants to send this as you to #/.test(ask.textContent), ask ? ask.textContent.slice(0, 80) : "no question");
  if (ask) ask.querySelector('[data-pl-ask="no"]').click(); // (Don't send)
  await until(() => got(kA, "ready").length > n0);
  check("... and Don't send means nothing was sent", (got(kA, "send").slice(-1)[0] || {}).code === "cancelled", JSON.stringify(got(kA, "send").slice(-1)[0]));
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

  // 12. a server plugin's command: only in its server; an answer after switching servers posts nothing
  {
    const cmdCode = await (await fetch(new URL("cmd.js", import.meta.url), { cache: "no-store" })).text();
    const CID = "cmd-srv", kC = H.splKey(A.id, CID), creps = [];
    const pl3 = H.PL.testLog;
    H.PL.testLog = (key, text) => { if (pl3) pl3(key, text); const m = /^C\|([^|]*)\|(.*)$/s.exec(text); if (m && key === kC) { let v = null; try { v = JSON.parse(m[2]); } catch {} creps.push({ k: m[1], v }); } };
    const cgot = (k) => creps.filter((x) => x.k === k).map((x) => x.v);
    await H.testServerPlugin({ id: CID, name: "Cmd server", version: "1.0.0", api: 1, permissions: ["ui:command"], entry: "plugin.js", description: "command tests" }, cmdCode);
    await open(A);
    await H.sendGov(A, { k: "server-plugin", id: CID, on: true, perms: ["ui:command"] });
    await until(() => cgot("ready").length > 0, 15000);
    check("a server plugin registers its command in its server", (cgot("reg")[0] || {}).ok === true && H.slashAll("main").some((x) => x.c === "cmdsrvcmd" && /server plugin/.test(x.plugin || "")), JSON.stringify(cgot("reg")[0]));
    const rowsA = () => (A.msgs.get(A.current) || { rows: [] }).rows.length;
    const nA = rowsA();
    const rC = H.PL.run.get(kC);
    H.plRunCommand(rC, "cmdsrvcmd", "main", "slow"); // it answers after 1.5 s; we leave before that
    await open(B);
    check("in server B the command doesn't exist", !H.slashAll("main").some((x) => x.c === "cmdsrvcmd") && H.slashCommand("/cmdsrvcmd d6", "main") === null, "");
    const nB = (B.msgs.get(B.current) || { rows: [] }).rows.length;
    await wait(2500);
    const rep = cgot("reply")[0];
    check("its late answer from server A while B is open posts nothing (wrong server)", rowsA() === nA && (B.msgs.get(B.current) || { rows: [] }).rows.length === nB && (!rep || !rep.r.ok), JSON.stringify(rep || "no answer: the instance was stopped"));
    await open(A);
    await until(() => H.PL.run.has(kC));
    check("back in A, the command is there again (a fresh instance)", await until(() => H.slashAll("main").some((x) => x.c === "cmdsrvcmd"), 6000), "");
    H.splSetMine(A.id, CID, { off: true });
    check("turned off for me: its command is gone at once", !H.slashAll("main").some((x) => x.c === "cmdsrvcmd"), "");
    H.splSetMine(A.id, CID, { off: false });
    await H.sendGov(A, { k: "server-plugin", id: CID, on: false, perms: [] });
    check("turned off by the server: its command is gone", !H.slashAll("main").some((x) => x.c === "cmdsrvcmd"), "");
    H.testServerForget(CID);
    H.PL.testLog = pl3;
  }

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

// --- permissions, Android-style (app.js "permissions, Android-style"; PLUGINS.md "Permissions"): required and optional
// permissions, the states, Hive's runtime question (gesture, rate limit, a second no is for good), only while its window is open, a
// server member's limits, migration of old records, recent use, the privacy dot and the permission manager. The probe
// (perm.js) is driven by posting onto its frames' ports. Needs a channel open; the server part needs a server where I
// have Manage plugins.
export async function runPerms({ check = null, until = null, log = true } = {}) {
  const H = window.hivePlugins, G = window.hiveGov, T = window.hiveTest;
  if (!H || !T) throw new Error("not a demo tab");
  const rows = [];
  const ck = (name, ok, detail = "") => (check ? check(name, ok, detail, "permissions") : rows.push({ from: "permissions", name, ok: !!ok, detail: String(detail) }));
  until = until || (async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; });
  const code = await (await fetch(new URL("perm.js", import.meta.url), { cache: "no-store" })).text();
  const reps = [], prevLog = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prevLog) prevLog(key, text);
    const m = /^Q\|([^|]*)\|([^|]*)\|(.*)$/s.exec(text);
    if (!m) return;
    let v = null; try { v = JSON.parse(m[3]); } catch {}
    reps.push({ key, surf: m[1], tag: m[2], v });
  };
  const got = (key, tag, surf = null) => reps.filter((x) => x.key === key && x.tag === tag && (!surf || x.surf === surf)).map((x) => x.v);
  let n = 0;
  // ask the probe (key, surface) to do something; resolves with its answer
  const ask = async (key, data, surf = "background", ms = 8000) => {
    const tag = "t" + ++n, r = H.PL.run.get(key), fr = r && [...r.frames].find((f) => f.surface === surf && f.port);
    if (!fr) return { none: true };
    fr.port.postMessage({ ev: "post", d: { from: "test", data: { probe: true, tag, ...data } } });
    await until(() => got(key, tag).length > 0, ms);
    return got(key, tag)[0] || { timeout: true };
  };
  const call = (key, m, a, surf) => ask(key, { what: "call", m, a }, surf);
  const askDlg = () => document.querySelector("dialog.pl-perm-ask[open]");
  const word = (v) => { const b = askDlg() && askDlg().querySelector(`[data-pl-ask="${v}"]`); return b ? b.textContent : ""; };
  // v: "allow" | "deny"; keep: with the tick "Remember my answer" (allow: Always allow; deny: Never), like a person would
  const press = async (v, keep = false) => {
    await until(() => askDlg(), 4000);
    const d = askDlg();
    if (!d) return false;
    const b = d.querySelector(`[data-pl-ask="${v}"]`);
    await until(() => b && !b.disabled, 2000);
    if (keep) d.querySelector(".pl-ask-keep input").click();
    b.click();
    return true;
  };
  const gesture = (key) => { const r = H.PL.run.get(key); if (r) r.clickUntil = Date.now() + 30000; };
  const ID = "perm-probe", LEG = "perm-legacy";
  const man = { id: ID, name: "Perm probe", version: "1.0.0", api: 1, entry: "plugin.js", description: "permission tests",
    permissions: ["storage", "ui:panel"], optionalPermissions: ["messages:read:current", "presence:read", "ui:message", "notifications", "made:up", "storage"],
    reasons: { "messages:read:current": "<img src=x id=plpinj> to test", "presence:read": "Who's around", "nope:x": "dropped" } };
  try {
    // 1. the manifest: optional permissions and reasons checked; old fingerprints unchanged
    const pm = H.plManifest(man);
    ck("manifest: optionalPermissions kept apart from the required ones (a name in both counts as required)", JSON.stringify(pm.optional) === JSON.stringify(["messages:read:current", "presence:read", "ui:message", "notifications"]) && JSON.stringify(pm.permissions) === JSON.stringify(["storage", "ui:panel"]), JSON.stringify([pm.permissions, pm.optional]));
    ck("manifest: unknown optional permissions listed as not supported", pm.unknown.includes("made:up"), pm.unknown.join(","));
    ck("manifest: reasons only for declared permissions, as plain text", pm.reasons["messages:read:current"] === "<img src=x id=plpinj> to test" && !("nope:x" in pm.reasons), JSON.stringify(pm.reasons));
    const plain = { id: "x-old", name: "Old", version: "1.0.0", api: 1, permissions: ["storage"], entry: "plugin.js", description: "d", author: "a" };
    const pm0 = H.plManifest(plain);
    const oldHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([pm0.id, pm0.name, pm0.version, pm0.api, pm0.permissions, pm0.entry, pm0.description, pm0.author]) + "\n" + "code")))].map((b) => b.toString(16).padStart(2, "0")).join("");
    ck("a manifest without optional permissions keeps the fingerprint it had before", (await H.plHash(pm0, "code")) === oldHash, "");
    ck("optional permissions and reasons change the fingerprint", (await H.plHash(pm, "code")) !== (await H.plHash({ ...pm, optional: [], reasons: {} }, "code")), "");
    // the plugin list: an older Hive reads only "permissions", so an optional one is never in what it grants
    if (!H.PL.regx.list) await H.plRefreshRegistry().catch(() => {});
    const ai = H.PL.regx.list && H.PL.regx.list["ai-helper"];
    ck("the plugin list (hive-plugins) was reachable for these checks", !!ai, H.PL.regx.err || "");
    if (ai) ck("ai-helper on the plugin list: reading the channel is optional, not in the required list an older Hive reads", !ai.permissions.includes("messages:read:current") && (ai.optional || []).includes("messages:read:current"), JSON.stringify([ai.permissions, ai.optional]));
    if (ai) {
      let err = "";
      try { await H.plFetchEntry({ ...ai, optional: [] }, H.PL.regx.src); } catch (e) { err = String(e.message || e); }
      ck("a plugin list entry whose optional permissions differ from the manifest's is refused", /optional/.test(err), err);
    }

    // 2. install with states: read Denied, presence Ask, message menu Allowed, notices only while open
    H.testRemove(ID); H.testRemove(LEG);
    await H.testInstall(man, code, ["storage", "ui:panel", "ui:message"], { states: { "messages:read:current": "deny", "presence:read": "ask", "ui:message": "allow", "notifications": "open" } });
    await until(() => got(ID, "ready").length > 0);
    const r0 = H.PL.run.get(ID), t = r0 && H.plTargetOf(r0);
    ck("it starts with the required ones and the Allowed optional one", JSON.stringify((got(ID, "ready")[0] || {}).list) === JSON.stringify(["storage", "ui:panel", "ui:message"]), JSON.stringify(got(ID, "ready")[0]));
    const den = await call(ID, "messages.list", {});
    ck("a denied optional permission refuses the call with a \"permission\" error saying which and that it can't ask", !den.ok && den.code === "permission" && den.perm === "messages:read:current" && den.state === "denied", JSON.stringify(den));
    const pres = await call(ID, "presence.online", {});
    ck("an \"ask every time\" one not asked yet: \"permission\", state prompt", !pres.ok && pres.code === "permission" && pres.state === "prompt", JSON.stringify(pres));
    const st = await call(ID, "storage.keys", {});
    ck("a required one works", st.ok, JSON.stringify(st));
    const qs = {};
    for (const p of ["messages:read:current", "presence:read", "ui:message", "notifications", "messages:send", "nonsense"]) qs[p] = (await ask(ID, { what: "query", name: p })).v;
    // (notifications was stored as "open", which notices can't be: Hive reads it as Ask every time)
    ck("permissions.query: denied / prompt / granted / prompt (a state it can't have counts as Ask) / denied (not declared) / denied (unknown)", JSON.stringify(Object.values(qs)) === JSON.stringify(["denied", "prompt", "granted", "prompt", "denied", "denied"]), JSON.stringify(qs));
    const hs = await ask(ID, { what: "has", name: "ui:message" });
    ck("the runtime's hive.permissions has .query and .request", hs.has === true && hs.fns === "function,function", JSON.stringify(hs));
    // a plugin without optional permissions keeps the old error
    await H.testInstall({ ...man, id: LEG, name: "Legacy probe", permissions: ["storage", "ui:panel"], optionalPermissions: undefined, reasons: undefined }, code, ["storage", "ui:panel"]);
    await until(() => got(LEG, "ready").length > 0);
    const leg = await call(LEG, "presence.online", {});
    ck("a permission it doesn't declare is still plain \"denied\" (old plugins see no change)", !leg.ok && leg.code === "denied", JSON.stringify(leg));
    const legReq = await ask(LEG, { what: "request", name: "presence:read" });
    ck("asking for a permission it doesn't declare: denied, no question", legReq.v === "denied" && !askDlg(), JSON.stringify(legReq));

    // 3. no question without a click in its own things
    const ng = await ask(ID, { what: "request", name: "presence:read" });
    ck("a request without a click is refused (needs_click), no question shown", !ng.ok && ng.code === "needs_click" && !askDlg(), JSON.stringify(ng));
    const r1 = H.PL.run.get(ID);
    r1.prompts.length = 0;
    // 4. the question: Hive's, with the reasons as text; Allow
    gesture(ID);
    const pAllow = ask(ID, { what: "request", name: "presence:read", reason: "<b id=plpinj2>bold</b> please" });
    await until(() => askDlg(), 4000);
    const dlg = askDlg();
    ck("Hive shows its own question naming the plugin and what it wants", !!dlg && /Allow Perm probe to see who's online in/.test(dlg.textContent), dlg ? dlg.querySelector(".pl-ask-head").textContent : "no question");
    ck("... with the manifest's reason and the plugin's words as text (no element made)", !!dlg && dlg.textContent.includes("Who's around") && dlg.textContent.includes("<b id=plpinj2>") && !document.getElementById("plpinj2"), "");
    ck("... its buttons can't be pressed at once (0.7 s)", !!dlg && dlg.querySelector('[data-pl-ask="allow"]').disabled, "");
    const kept = dlg && dlg.querySelector(".pl-ask-keep input");
    ck("... \"Remember my answer\" is off to begin with, so neither answer is for good", !!kept && !kept.checked && word("deny") === "Not now" && word("allow") === "Allow this time", [word("deny"), word("allow")].join(" / "));
    if (kept) kept.click();
    ck("... with it the buttons say so (Never, Always allow)", word("deny") === "Never" && word("allow") === "Always allow", [word("deny"), word("allow")].join(" / "));
    if (kept) kept.click();
    const busy = await ask(ID, { what: "request", name: "presence:read" });
    ck("a second request while the question is open is refused (busy)", !busy.ok && busy.code === "busy", JSON.stringify(busy));
    await press("allow", true);
    const al = await pAllow;
    ck("Always allow: granted, saved as Allowed", al.v === "granted" && H.plRecState(H.plReg().list[ID], H.PL.run.get(ID).man, "presence:read") === "allow", JSON.stringify(al));
    const po = await call(ID, "presence.online", {});
    ck("... and the call works now, without a restart", po.ok && H.PL.run.get(ID) === r1, JSON.stringify(po).slice(0, 100));
    await until(() => got(ID, "perm-ev").some((x) => x.granted.includes("presence:read")), 3000);
    ck("... the plugin got a \"permissions\" event (hive.has follows)", got(ID, "perm-ev").some((x) => x.granted.includes("presence:read")) && (await ask(ID, { what: "has", name: "presence:read" })).has === true, JSON.stringify(got(ID, "perm-ev").slice(-1)));
    // 5. rate limit: one every 5 s, 10 an hour
    H.plSetPerm(t, "messages:read:current", "ask", { restart: false });
    gesture(ID);
    const rl = await ask(ID, { what: "request", name: "messages:read:current" });
    ck("another question within 5 s is refused (rate_limited)", !rl.ok && rl.code === "rate_limited" && !askDlg(), JSON.stringify(rl));
    r1.prompts.length = 0; for (let i = 0; i < 10; i++) r1.prompts.push(Date.now() - 3000e3 + i * 1000);
    gesture(ID);
    const rl2 = await ask(ID, { what: "request", name: "messages:read:current" });
    ck("more than 10 questions an hour are refused (rate_limited)", !rl2.ok && rl2.code === "rate_limited" && !askDlg(), JSON.stringify(rl2));
    // 6. Allow this time: until it stops
    r1.prompts.length = 0; gesture(ID);
    const pOnce = ask(ID, { what: "request", name: "messages:read:current" });
    await press("allow");
    const on1 = await pOnce;
    const ml = await call(ID, "messages.list", { limit: 5 });
    ck("Allow this time: granted now, still \"Ask every time\" in the settings", on1.v === "granted" && ml.ok && H.plRecState(H.plReg().list[ID], r1.man, "messages:read:current") === "ask", JSON.stringify(on1));
    H.plRestart(ID);
    await until(() => got(ID, "ready").length > 1);
    const q2 = await ask(ID, { what: "query", name: "messages:read:current" });
    ck("... and gone once the plugin starts again (prompt again)", q2.v === "prompt", JSON.stringify(q2));
    // 7. a no counts: twice, and it stops asking; Never is the same at once
    const r2 = H.PL.run.get(ID);
    gesture(ID);
    const pD1 = ask(ID, { what: "request", name: "messages:read:current" });
    await press("deny");
    const d1 = await pD1;
    ck("Not now: denied, still Ask every time after one no", d1.v === "denied" && H.plRecState(H.plReg().list[ID], r2.man, "messages:read:current") === "ask", JSON.stringify(d1));
    r2.prompts.length = 0; gesture(ID);
    const pD2 = ask(ID, { what: "request", name: "messages:read:current" });
    await until(() => askDlg(), 4000);
    ck("after a no the question says that another one is for good", word("deny") === "Never" && /it won't ask any more/.test(askDlg().textContent), word("deny") || "no question");
    await press("deny");
    const d2 = await pD2;
    ck("a second no: Denied from now on", d2.v === "denied" && H.plRecState(H.plReg().list[ID], r2.man, "messages:read:current") === "deny", JSON.stringify(d2));
    r2.prompts.length = 0; gesture(ID);
    const d3 = await ask(ID, { what: "request", name: "messages:read:current" });
    ck("... no more questions: denied at once", d3.v === "denied" && !askDlg(), JSON.stringify(d3));
    H.plSetPerm(t, "presence:read", "ask", { restart: false });
    ck("... set to Ask again it starts from no answer", !(H.plReg().list[ID].denials || {})["presence:read"], JSON.stringify(H.plReg().list[ID].denials));
    r2.prompts.length = 0; gesture(ID);
    const pN = ask(ID, { what: "request", name: "presence:read" });
    await press("deny", true);
    await pN;
    ck("a first no with \"Remember my answer\" (Never): Denied", H.plRecState(H.plReg().list[ID], r2.man, "presence:read") === "deny", H.plRecState(H.plReg().list[ID], r2.man, "presence:read"));
    // Escape: no answer, nothing counted
    H.plSetPerm(t, "presence:read", "ask", { restart: false });
    delete H.plReg().list[ID].denials["presence:read"];
    r2.prompts.length = 0; gesture(ID);
    const pE = ask(ID, { what: "request", name: "presence:read" });
    await until(() => askDlg(), 4000);
    if (askDlg()) askDlg().dispatchEvent(new Event("cancel", { cancelable: true }));
    const e1 = await pE;
    ck("closing the question (Escape) answers denied and counts no no", e1.v === "denied" && !(H.plReg().list[ID].denials || {})["presence:read"], JSON.stringify(e1));

    // 8. only while its window is open
    H.plSetPerm(t, "messages:read:current", "open", { restart: false });
    const c1 = await call(ID, "messages.list", { limit: 3 });
    ck("\"only while its window is open\": refused while it has none", !c1.ok && c1.code === "permission", JSON.stringify(c1));
    H.plOpenPanel(H.PL.run.get(ID), "panel");
    const takes = () => getComputedStyle(H.PL.run.get(ID).panel.body).pointerEvents;
    ck("a window that just came up takes no click (the second half of a double click isn't meant for it)", takes() === "none", takes());
    await until(() => got(ID, "ready", "panel").length > 0, 6000);
    ck("... a moment later it does", await until(() => takes() === "auto", 2000), takes());
    const rp = H.PL.run.get(ID), box = rp.panel.ask;
    rp.prompts.length = 0; gesture(ID);
    const pQ = ask(ID, { what: "request", name: "presence:read" }, "panel");
    ck("a question from its panel is asked in its panel", await until(() => !box.hidden, 4000) && /Allow Perm probe/.test(box.textContent), box.textContent.slice(0, 80));
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    ck("... and once that is gone its window takes no click for a moment either", box.hidden && takes() === "none", takes());
    await pQ; rp.prompts.length = 0;
    const c2 = await call(ID, "messages.list", { limit: 3 });
    const c2p = await call(ID, "messages.list", { limit: 3 }, "panel");
    ck("... allowed while its panel is open (background and panel)", c2.ok && c2p.ok, JSON.stringify([c2.code, c2p.code]));
    H.plCloseSurface(H.PL.run.get(ID), "panel");
    await wait(200);
    const c3 = await call(ID, "messages.list", { limit: 3 });
    ck("... and stops the moment the panel closes", !c3.ok && c3.code === "permission", JSON.stringify(c3));
    ck("... the plugin was told both times (permissions events)", got(ID, "perm-ev").some((x) => x.granted.includes("messages:read:current")) && !got(ID, "perm-ev").slice(-1)[0].granted.includes("messages:read:current"), JSON.stringify(got(ID, "perm-ev").slice(-2)));

    // 9. recent use and the privacy dot
    H.plSetPerm(t, "messages:read:current", "allow", { restart: false });
    await call(ID, "messages.list", { limit: 2 });
    await wait(1000);
    const lg = (H.plUseLog()[ID] || []).filter((e) => e.p === "messages:read:current");
    ck("recent use: the read is logged with time and channel", lg.length > 0 && lg[lg.length - 1].at > Date.now() - 60000 && /^#/.test(lg[lg.length - 1].ch), JSON.stringify(lg.slice(-1)));
    ck("... and nothing else (no message content)", (H.plUseLog()[ID] || []).every((e) => Object.keys(e).sort().join() === "at,ch,p"), JSON.stringify((H.plUseLog()[ID] || []).slice(-1)));
    const useKey = Object.keys(localStorage).find((k) => k.endsWith("hive-plugin-use"));
    ck("... stored on this device, at most 50 per plugin", !!useKey && !!JSON.parse(localStorage.getItem(useKey) || "{}")[ID] && (H.plUseLog()[ID] || []).length <= 50, useKey || "no key");
    H.plPrivacyDraw();
    const dot = document.getElementById("plPrivacyBtn");
    ck("the privacy dot shows while it reads, naming it", !!dot && !dot.hidden && /Perm probe/.test(dot.getAttribute("aria-label")) && /reading messages/.test(dot.getAttribute("aria-label")), dot ? dot.getAttribute("aria-label") : "no dot");
    if (dot) {
      dot.click();
      await wait(200);
      const stop = [...document.querySelectorAll(".ctx button")].find((b) => /^Stop Perm probe/.test(b.textContent));
      ck("its menu says which plugin, with Stop", !!stop, [...document.querySelectorAll(".ctx button")].map((b) => b.textContent).join(" | "));
      if (stop) stop.click();
      await wait(300);
      ck("... Stop stops it", !H.PL.run.has(ID) && H.PL.stopped.has(ID), H.PL.stopped.get(ID) || "running");
      H.plPrivacyDraw();
      const d2b = document.getElementById("plPrivacyBtn");
      ck("... and it leaves the dot", !d2b || d2b.hidden || !/Perm probe/.test(d2b.getAttribute("aria-label") || ""), d2b ? d2b.getAttribute("aria-label") : "");
    }
    H.PL.stopped.delete(ID); H.plStart(ID);
    await until(() => H.PL.run.has(ID));

    // 10. the permission manager
    H.plPermManager({ key: ID });
    await wait(300);
    const pmD = document.querySelector("dialog.plm-dlg[open]"), card = pmD && pmD.querySelector(`[data-plm="${ID}"]`);
    ck("the permission manager opens on the plugin, a row per permission", !!card && card.querySelectorAll(".plm-row").length === 6, card ? card.querySelectorAll(".plm-row").length : "no card");
    const row = card && card.querySelector('[data-plm-perm="presence:read"] select');
    ck("an optional one has the four states", !!row && [...row.options].map((o) => o.value).join() === "allow,open,ask,deny", row ? [...row.options].map((o) => o.value).join() : "");
    const rowN = card && card.querySelector('[data-plm-perm="ui:message"] select');
    ck("... a menu entry permission has no \"only while open\"", !!rowN && ![...rowN.options].some((o) => o.value === "open"), "");
    ck("... the reason shows as text", !!card && card.textContent.includes("<img src=x id=plpinj>") && !document.getElementById("plpinj"), "");
    if (row) { row.value = "deny"; row.dispatchEvent(new Event("change")); }
    ck("changing it there saves it", H.plRecState(H.plReg().list[ID], H.PL.run.get(ID).man, "presence:read") === "deny", "");
    const pd = document.querySelector("dialog.plm-dlg[open]");
    const reqSw = pd && pd.querySelector(`[data-plm="${ID}"] [data-plm-perm="storage"] input[type=checkbox]`);
    ck("a required one is a switch that's on", !!reqSw && reqSw.checked, "");
    if (reqSw) {
      reqSw.checked = false; reqSw.dispatchEvent(new Event("change"));
      await wait(300);
      const cb = [...document.querySelectorAll("dialog[open]")].find((d) => /needs this/.test(d.textContent));
      ck("turning it off offers to turn the plugin off instead", !!cb && /Turn off the plugin/.test(cb.textContent), cb ? cb.textContent.slice(0, 120) : "no question");
      if (cb) { const c = [...cb.querySelectorAll("button")].find((b) => /Cancel/.test(b.textContent)); if (c) c.click(); }
      await wait(300);
      ck("... Cancel keeps the plugin on with it", H.plReg().list[ID].on && H.plPermsOf(H.PL.run.get(ID)).includes("storage"), "");
    }
    const tab = (k) => { const b = pd && pd.querySelector(`[data-plm-tab="${k}"]`); if (b) b.click(); };
    tab("perm");
    const byp = pd && pd.querySelector('[data-plm-p="messages:read:current"]');
    ck("Permissions: Read the channel you have open lists the plugin with its state", !!byp && byp.textContent.includes("Perm probe") && !!byp.querySelector("select"), "");
    tab("use");
    ck("Recent use lists what it used", !!pd && !!pd.querySelector(`[data-plm="${ID}"] .plm-log li`), "");
    tab("never");
    ck("Never: a list, nothing to switch", !!pd && pd.querySelectorAll(".plm-never li").length >= 5 && !pd.querySelector(".plm-body input, .plm-body select"), "");
    if (pd) { pd.close(); pd.remove(); }

    // 11. migration: a record from before (no states) keeps what it had
    H.testRemove(ID);
    const pmM = H.plManifest({ ...man, optionalPermissions: ["messages:read:current", "presence:read"], permissions: ["storage", "ui:panel", "notifications"] });
    const old = { id: ID, src: "file", file: "test", manifest: pmM, code, hash: await H.plHash(pmM, code), granted: ["storage", "ui:panel", "messages:read:current"], seen: ["storage", "ui:panel", "notifications", "messages:read:current", "presence:read"], on: true, sendOk: false, salt: "x", at: Date.now() };
    const readyN = got(ID, "ready").length;
    H.plReg().list[ID] = old; H.plSave(); H.plStart(ID);
    await until(() => H.PL.run.has(ID) && got(ID, "ready").length > readyN, 6000);
    const st3 = ["storage", "notifications", "messages:read:current", "presence:read"].map((p) => H.plRecState(old, pmM, p));
    ck("migration: granted ones are Allowed (required and optional), a required one turned off before stays off, an optional one never granted is Ask", st3.join() === "allow,off,allow,ask", st3.join());
    const ml3 = await call(ID, "messages.list", { limit: 2 }), nt3 = await call(ID, "notify", { title: "x" });
    ck("... and it runs with exactly that (reads; the one turned off before still refused, as before)", ml3.ok && !nt3.ok && nt3.code === "denied", JSON.stringify([ml3.ok, nt3.code]));
  } finally {
    H.testRemove(ID); H.testRemove(LEG);
    for (const d of document.querySelectorAll("dialog.pl-perm-ask, dialog.plm-dlg")) { if (d.open) d.close(); d.remove(); }
  }

  // 12. server plugins: the admins' grant is the ceiling; a member can deny optional ones, never required ones
  const S = T.S, P = H.P;
  const srv = G && [...S.servers.values()].find((s) => !s.dm && s.g && s.g.secured && !s.g.deleted && G.iCan(s, P.MANAGE_PLUGINS));
  if (!srv) ck("server part needs a server where I have Manage plugins", false, "none");
  else {
    const SID = "perm-srv", key = H.splKey(srv.id, SID), back = S.current;
    const sman = { id: SID, name: "Perm server probe", version: "1.0.0", api: 1, entry: "plugin.js", description: "server permission tests",
      permissions: ["storage", "ui:panel"], optionalPermissions: ["presence:read", "ui:message", "messages:read:current", "messages:send"] };
    try {
      await H.testServerPlugin(sman, code);
      await G.openServer(srv.id); await wait(150);
      await H.sendGov(srv, { k: "server-plugin", id: SID, on: true, perms: ["storage", "ui:panel", "presence:read", "ui:message", "messages:send"], req: ["ui:message", "storage", "not-given", 5] });
      await until(() => got(key, "ready").length > 0);
      const e = srv.g.plugins.get(SID);
      ck("server: \"required here\" kept for permissions it allows, odd entries dropped, the event applied", !!e && e.on && JSON.stringify(e.req) === JSON.stringify(["ui:message", "storage"]), JSON.stringify(e && e.req));
      const r = H.PL.run.get(key);
      const cfg = r ? Object.fromEntries(H.splCfg(srv, SID, r.man, { all: true }).map((x) => [x.p, x.st + (x.req ? "/req" : "") + (x.srvReq ? "/here" : "")])) : {};
      ck("server: required, required here, optional (allowed), careful (my OK), not given by the server", cfg.storage === "allow/req" && cfg["ui:message"] === "allow/req/here" && cfg["presence:read"] === "allow" && cfg["messages:send"] === "ask" && cfg["messages:read:current"] === "nosrv", JSON.stringify(cfg));
      const ts = r && H.plTargetOf(r);
      ck("a member can't deny a required permission", !!ts && !H.plSetPerm(ts, "storage", "deny") && H.plPermsOf(H.PL.run.get(key)).includes("storage"), r ? H.plPermsOf(H.PL.run.get(key)).join() : "not running");
      H.splSetMine(srv.id, SID, { st: { storage: "deny", "ui:message": "deny" } });
      await wait(200);
      ck("... not even by writing it into their choices", H.PL.run.has(key) && ["storage", "ui:message"].every((p) => H.plPermsOf(H.PL.run.get(key)).includes(p)), H.PL.run.has(key) ? H.plPermsOf(H.PL.run.get(key)).join() : "not running");
      ck("... nor one the admins made required here", !!ts && !H.plSetPerm(ts, "ui:message", "deny"), "");
      H.splSetMine(srv.id, SID, { st: {} });
      await until(() => H.PL.run.has(key));
      const ok1 = await call(key, "presence.online", {});
      ck("server: an optional one works while allowed", ok1.ok, JSON.stringify(ok1).slice(0, 80));
      ck("a member can deny an optional one for themselves", H.PL.run.has(key) && H.plSetPerm(H.plTargetOf(H.PL.run.get(key)), "presence:read", "deny"), "");
      const no1 = await call(key, "presence.online", {});
      ck("... and its calls are refused (permission, denied)", !no1.ok && no1.code === "permission" && no1.state === "denied", JSON.stringify(no1));
      const ns = await ask(key, { what: "request", name: "messages:read:current" });
      ck("a permission the server doesn't give: denied, no question (the admins' grant is the ceiling)", ns.v === "denied" && !askDlg(), JSON.stringify(ns));
      const qs1 = await ask(key, { what: "query", name: "messages:send" });
      ck("a careful one needs my own OK (prompt)", qs1.v === "prompt", JSON.stringify(qs1));
      gesture(key);
      const pS = ask(key, { what: "request", name: "messages:send" });
      await until(() => askDlg(), 4000);
      ck("... the question says it's a server plugin", !!askDlg() && /\(server plugin\)/.test(askDlg().textContent), askDlg() ? askDlg().querySelector(".pl-ask-head").textContent : "none");
      await press("allow", true);
      const sA = await pS;
      ck("... Always allow gives it, saved in my choices for that server, no restart", sA.v === "granted" && (H.splMine(srv.id, SID).ok || []).includes("messages:send") && H.PL.run.get(key) === H.PL.run.get(key) && H.PL.run.has(key), JSON.stringify(sA));
    } finally {
      await H.sendGov(srv, { k: "server-plugin", id: SID, on: false, perms: [] }).catch(() => {});
      H.testServerForget(SID);
      if (H.PL.srv && H.PL.srv[srv.id]) { delete H.PL.srv[srv.id][SID]; H.splSavePrefs(); }
      for (const d of document.querySelectorAll("dialog.pl-perm-ask")) { if (d.open) d.close(); d.remove(); }
      if (back && back !== srv.id) await G.openServer(back);
    }
  }
  H.PL.testLog = prevLog;
  if (!check && log) { console.table(rows); console.log(`permission tests: ${rows.filter((x) => x.ok).length} passed, ${rows.filter((x) => !x.ok).length} failed`); }
  return check ? null : { passed: rows.filter((x) => x.ok).length, failed: rows.filter((x) => !x.ok).length, rows };
}

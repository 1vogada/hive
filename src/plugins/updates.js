import { DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { renderServerSettings, SD } from "../server/settings-dialog.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { usIsOpen, usRefresh } from "../settings/page.js";
import {
  PL, plDeclared, plIsOpt, plOptOf, plRecState, plReg, plSave, PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG,
} from "./plugins.js";
import { hasOwn, plRefreshRegistry, plSameFiles, plSource, plVerCmp } from "./source.js";
import { plForgetBuilt, plFromFile, plFromUrl, plLoadBuiltin } from "./pictures.js";
import { plMayRun, plPermText, plPin, plStart, plStop } from "./runtime.js";
import { plInstall, plRestart, plReview } from "./install.js";
import { plServerable, splList, splSoon, splSync } from "./server-plugins.js";

// ---- updates of the plugins hosted with Hive (plugin source)
// What the plugin site has for my user plugin id, against the version I approved: null (nothing else) or
// {id, from, to, down (older than mine), newPerms (asks for more than I've seen), gone (no longer asks for), changes, b}
export function plUpdateInfo(id) {
  const rec = plReg().list[id], b = PL.built.get(id);
  if (!rec || rec.src !== "builtin" || typeof rec.code !== "string" || !b || !b.man || b.stale || b.hash === rec.hash) return null;
  const from = rec.ver || (rec.manifest && rec.manifest.version) || "?", seen = rec.seen || [];
  return { id, from, to: b.man.version, down: plVerCmp(b.man.version, from) < 0, b,
    // (permissions) required ones it didn't ask for before, or that were optional and not allowed; new optional ones
    // aren't "more": they start at Ask every time and the plugin asks when it needs them
    newPerms: b.man.permissions.filter((p) => !seen.includes(p) || (plIsOpt(rec.manifest, p) && !rec.granted.includes(p))),
    gone: plDeclared(rec.manifest).filter((p) => !plDeclared(b.man).includes(p)),
    changes: (PL.regx.list && hasOwn(PL.regx.list, id) && PL.regx.list[id].changes) || "" };
}
export const plPending = () => Object.values(plReg().list).map((rec) => plUpdateInfo(rec.id)).filter(Boolean);
// install what the site has for id: new permissions go through the review (the new ones ticked by default, "new"),
// an older version only with down: true and a confirmation. Returns what happened (for the button).
export async function plApplyUpdate(id, { down = false, quiet = false } = {}) {
  const rec = plReg().list[id], u = plUpdateInfo(id);
  if (!rec || !u) return "No update";
  if (u.down && !down) throw new Error(`The plugin site has an older version (${u.to}) than yours (${u.from}): not installed`);
  if (u.down && !(await confirmBox({ title: `Go back to ${u.b.man.name} ${u.to}?`, ok: "Install older version",
    text: `You have ${u.from}. Only do this if the newer one has a problem: the older one may lack fixes.` }))) return "Not changed";
  // (permissions) what was allowed stays allowed, each optional one keeps its state (one that was required before:
  // Allowed if it was granted, else Ask every time)
  const decl = plDeclared(u.b.man);
  let granted = rec.granted.filter((p) => decl.includes(p)), sendOk = rec.sendOk;
  let states = Object.fromEntries(plOptOf(u.b.man).map((p) => [p, plRecState(rec, { permissions: [], optional: [p] }, p)]));
  if (u.newPerms.length) {
    const ans = await plReview({ man: u.b.man, hash: u.b.hash, src: "builtin" }, { title: `Update "${u.b.man.name}" to ${u.to}?`, ok: "Update", old: { ...rec } });
    if (!ans) return "Not updated";
    granted = ans.granted; sendOk = ans.sendOk; states = ans.states || {};
  }
  plPin(rec, u.b);
  rec.granted = granted; rec.sendOk = sendOk; rec.states = states;
  rec.seen = [...new Set([...(rec.seen || []), ...decl])];
  plSave();
  if (PL.run.has(id) || plMayRun(rec)) plRestart(id); else usRefresh();
  if (!quiet) toast(`${u.b.man.name}: ${u.to} installed`);
  return `${u.to} installed`;
}
// Check for updates: the plugin list again, the versions in use loaded again, updates that ask for nothing new
// installed (unless automatic updates are off), the others offered once ("Review…"); server plugins follow on their own
// (their instance restarts with the new code: splSync compares the code's hash). Returns a line for the button.
export function plCheckUpdates({ manual = false } = {}) {
  if (PL.checkP) return PL.checkP;
  PL.checkP = (async () => {
    const x = await plRefreshRegistry();
    for (const id of [...PL.built.keys()]) {
      const b = PL.built.get(id), e = x.list && hasOwn(x.list, id) ? x.list[id] : null;
      if (!hasOwn(PLUGIN_BUILTIN_REG, id) && !(DEMO && PL.testSrv.has(id))) { plForgetBuilt(id); continue; }
      if (e && (!b || !b.man || b.stale || b.version !== e.version || !plSameFiles(b.files, e.files))) plForgetBuilt(id);
    }
    const inUse = new Set(Object.values(plReg().list).filter((r) => r.src === "builtin").map((r) => r.id));
    for (const s of S.servers.values()) for (const e of splList(s)) if (plServerable(e.id)) inUse.add(e.id);
    if (manual || usIsOpen()) for (const id of PLUGIN_BUILTIN) inUse.add(id);
    await Promise.all([...inUse].filter((id) => hasOwn(PLUGIN_BUILTIN_REG, id)).map((id) => plLoadBuiltin(id)));
    const done = [];
    for (const u of plPending()) {
      const rec = plReg().list[u.id];
      if (!u.down && !u.newPerms.length && plReg().auto !== false) { await plApplyUpdate(u.id, { quiet: true }); done.push(`${u.b.man.name} ${u.to}`); }
      else if (!u.down && u.newPerms.length && rec.askedVer !== u.to) { // once per version: it asks for more
        rec.askedVer = u.to; plSave();
        setTimeout(() => toast(`${u.b.man.name} ${u.to} is out and asks for more: ${u.newPerms.map((p) => plPermText(u.id, p)).join(", ")}`, { action: "Review…", ms: 15000, run: () => plApplyUpdate(u.id).catch((e) => toast(String(e.message || e))) }), 800);
      }
    }
    splSoon();
    usRefresh();
    if (SD.s && SD.tab === "plugins") renderServerSettings();
    const waiting = plPending().filter((u) => !u.down).length;
    if (!x.ok) return "Couldn't reach the plugin site";
    const bad = [...PL.built.values()].find((b) => b && b.stale);
    if (bad) return `${bad.man.name}: kept ${bad.version} (${bad.stale})`;
    return done.length ? "Updated: " + done.join(", ") : waiting ? `${waiting} update${waiting === 1 ? "" : "s"} waiting` : "Up to date";
  })().finally(() => { PL.checkP = null; });
  return PL.checkP;
}
// Update all: every waiting update that isn't a step back (those asking for more open their review one by one)
async function plUpdateAll() {
  let n = 0;
  for (const u of plPending().filter((x) => !x.down)) if (/installed$/.test(await plApplyUpdate(u.id, { quiet: true }))) n++;
  return n ? `${n} updated` : "Nothing updated";
}
// Sync: the plugin list again (and updates), then every plugin frame restarted: user plugins from what I approved,
// server plugins from each server's settings log as it stands (g.plugins, replayed in row order like every setting)
export async function plSyncAll() {
  const line = await plCheckUpdates({ manual: true });
  for (const r of [...PL.run.values()]) plStop(r.key);
  PL.stopped.clear();
  for (const rec of Object.values(plReg().list)) if (plMayRun(rec)) plStart(rec.id);
  splSync();
  usRefresh();
  return line === "Up to date" ? "Synced" : line;
}
// the plugin site line with Check for updates / Sync (/ Update all, automatic updates: Settings only)
export function plSourceBox(where) {
  const x = PL.regx, src = plSource(), pend = plPending().filter((u) => !u.down);
  const box = mkEl("div", { class: "pl-source" });
  box.append(mkEl("p", { class: "us-desc", text: (src.url ? `Plugins hosted with Hive come from ${src.url}${src.dev ? " (test source)" : ""}` : `No plugin source: ${src.err}`)
    + (x.at ? ` · checked ${fmtAgo(x.at)}` : " · not checked yet") }));
  if (!x.ok && x.err) box.append(mkEl("p", { class: "pl-warn", text: `Couldn't reach the plugin site (${x.err}). Plugins keep running the last version that was checked and approved on this device.` }));
  for (const b of [...PL.built.values()].filter((y) => y && y.stale && y.man)) if (x.ok) box.append(mkEl("p", { class: "pl-warn", text: `${b.man.name}: ${b.stale}. This device keeps running ${b.version}, the last version that matched.` }));
  const btn = (text, fn, busy) => { const b = mkEl("button", { type: "button", text, "data-fb": "pl-src-" + where + "-" + text.replace(/\W/g, "") }); b.onclick = () => withFeedback(b, fn, { busy, fail: "Failed" }); return b; };
  const row = mkEl("div", { class: "us-btns" }, btn("Check for updates", () => plCheckUpdates({ manual: true }), "Checking…"), btn("Sync", plSyncAll, "Syncing…"));
  if (where === "user" && pend.length) row.prepend(btn(`Update all (${pend.length})`, plUpdateAll, "Updating…"));
  box.append(row);
  return box;
}
export async function plDevFlow(on) {
  const reg = plReg();
  if (on && !(await confirmBox({ title: "Allow plugins from outside Hive?", ok: "I understand the risks",
    text: "You can then install plugins from a link or a file. Their code isn't checked by anyone. Hive keeps them in a sandbox and asks you what each may do, but a plugin you let read your messages could try to pass them on. Only install plugins from people you trust." }))) return usRefresh();
  reg.dev = !!on;
  plSave();
  for (const rec of Object.values(reg.list)) if (rec.src !== "builtin") { if (on) plStart(rec.id); else plStop(rec.id); }
  usRefresh();
}
export async function plUrlFlow() {
  const url = await ask({ title: "Install a plugin from a link", hint: "A link to the plugin's manifest (JSON), over https. Hive can download from this site and cdn.jsdelivr.net (GitHub and npm files).", placeholder: "https://cdn.jsdelivr.net/gh/…/manifest.json", ok: "Next", max: 500 });
  if (!url) return;
  try { if (await plInstall(await plFromUrl(url))) toast("Plugin installed"); }
  catch (e) { toast(String(e.message || e), { ms: 6000 }); }
  usRefresh();
}
export function plFileFlow() {
  const inp = mkEl("input", { type: "file", accept: ".json,application/json", hidden: true });
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    inp.remove();
    if (!f) return;
    try { if (await plInstall(await plFromFile(f))) toast("Plugin installed"); }
    catch (e) { toast(String(e.message || e), { ms: 6000 }); }
    usRefresh();
  };
  document.body.append(inp);
  inp.click();
}

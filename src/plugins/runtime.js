import { $ } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { usRefresh } from "../settings/page.js";
import { vtxSoon } from "../features/voice-transcripts.js";
import {
  PL, plPermsOf, plReg, plSave, PLUGIN_ALLOW, PLUGIN_API, PLUGIN_BUILTIN_REG, PLUGIN_CSP, PLUGIN_DATA, PLUGIN_PERMS,
} from "./plugins.js";
import { plLoadBuiltin, plName, plSandbox } from "./pictures.js";
import { plRpc } from "./rpc.js";
import { plSlashChanged } from "./commands.js";
import { plBannersDraw, plCloseSurface, plComposerBtn, plToolbar } from "./surfaces.js";
import { plOvClose } from "./overlay.js";
import { plNotesGone } from "./notes.js";
import { plPermsFlow, plRestart } from "./install.js";
import { plPrivacySoon } from "./permissions.js";

// ---- running
export const plSalt = () => rand(12);
// an id a plugin can use (channels, people) that is useless anywhere else: salted per plugin, no database ids
export function plId(r, raw) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  const str = r.rec.salt + "|" + raw;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
// which plugins may run: on, not stopped this session, and (not built in) only with developer mode on
export const plMayRun = (rec) => !!rec && rec.on && !PL.stopped.has(rec.id) && (rec.src === "builtin" || plReg().dev);
// what a user plugin runs: the code I approved (pinned in its record; a plugin hosted with Hive turned on before
// pinning existed runs the current verified version once, and plStart pins that)
function plSourceOf(rec) {
  if (rec.src === "builtin" && typeof rec.code !== "string") { const b = PL.built.get(rec.id); return b && b.man ? b : null; }
  return rec.manifest && typeof rec.code === "string" ? { man: rec.manifest, code: rec.code, hash: rec.hash } : null;
}
// pin a version of a plugin hosted with Hive in my record of it (after my OK, or an update that asks for nothing new)
export function plPin(rec, b) {
  rec.code = b.code; rec.manifest = b.man; rec.hash = b.hash; rec.ver = b.man.version; rec.files = { ...(b.files || {}) };
}
// a user plugin (key = its id)
export function plStart(id) {
  const rec = plReg().list[id];
  if (!plMayRun(rec) || PL.run.has(id)) return;
  if (!PL.sandbox) { if (!PL.sandboxErr) plSandbox().then(() => plStart(id), () => {}); return; }
  const src = plSourceOf(rec);
  if (!src) { if (rec.src === "builtin" && !PL.built.has(id)) plLoadBuiltin(id).then((b) => { if (b) plStart(id); }); return; }
  if (rec.src === "builtin" && typeof rec.code !== "string") { plPin(rec, src); plSave(); } // turned on before pinning: this version from now on; new permissions still wait for an OK
  plLaunch({ key: id, sid: null, rec, src, dataKey: PLUGIN_DATA + id });
  plAskNew(rec, src.man);
}
// a permission as one line, with the commands it brings ("add slash commands (/roll)")
export const plPermText = (id, p) => PLUGIN_PERMS[p].label.toLowerCase() + (p === "ui:command" && Object.prototype.hasOwnProperty.call(PLUGIN_BUILTIN_REG, id) && PLUGIN_BUILTIN_REG[id].cmds
  ? " (" + Object.keys(PLUGIN_BUILTIN_REG[id].cmds).map((c) => "/" + c).join(", ") + ")" : "");
// a built-in user plugin that's on asks for more since a Hive update (Dice 1.1.0: ui:command): ask once, with a
// notice that can allow it right away (careful ones go through the review), instead of the new feature just missing.
// rec.asked: what was asked already (Settings → Plugins keeps showing "It asks for more than before").
function plAskNew(rec, man) {
  if (rec.src !== "builtin") return;
  const neu = man.permissions.filter((p) => !(rec.seen || []).includes(p) && !(rec.asked || []).includes(p));
  if (!neu.length) return;
  rec.asked = [...new Set([...(rec.asked || []), ...neu])];
  plSave();
  const easy = neu.every((p) => PLUGIN_PERMS[p].risk < 2);
  setTimeout(() => toast(`${man.name} ${man.version} can now ${neu.map((p) => plPermText(rec.id, p)).join(", ")}. Allow it?`,
    { action: easy ? "Allow" : "Review…", ms: 15000, run: () => (easy ? plGrant(rec.id, neu) : plPermsFlow(rec.id)) }), 1200);
}
// allow these (harmless or "sees some of your things") permissions for a user plugin, and restart it with them
export function plGrant(id, perms) {
  const rec = plReg().list[id];
  if (!rec) return;
  rec.granted = [...new Set([...rec.granted, ...perms])];
  rec.seen = [...new Set([...(rec.seen || []), ...perms])];
  plSave();
  plRestart(id);
  toast(`${plName(id)}: allowed`);
}
// one running instance: key (PL.run, PL.stopped), sid (a server plugin's server, else null), sig (what it was
// started with: a change restarts it), dataKey (its storage on this device)
// ?noplugins in the address: no plugin starts on this visit (a way back in when one makes Hive unusable)
const PL_OFF = new URLSearchParams(location.search).has("noplugins");
export function plLaunch({ key, sid, rec, src, dataKey, sig = "" }) {
  if (PL_OFF) { if (!plLaunch.said) { plLaunch.said = true; setTimeout(() => toast("Plugins are off for this visit (?noplugins in the address)", { ms: 6000 }), 1500); } return; }
  const r = { key, sid, sig, dataKey, rec, man: src.man, code: src.code, frames: new Set(), actions: new Map(), bucket: 80, bucketAt: Date.now(),
    strikes: 0, strikeAt: Date.now(), last: {}, cw: null, clickUntil: 0, sending: false, sent: [], pip: null, panel: null,
    commands: new Map(), cmdTokens: new Map(), cmdRegs: [], // (plugin commands)
    banner: null, ai: null, aiRuns: [], // (ui:banner, ai:generate)
    handed: new Map(), // (ui:note) "<server id>|<message id>" → {s, m}: the messages it got through its message entries
    once: new Set(), prompts: [], asking: null, useAt: {}, permSig: "" }; // (permissions: "Only this time", its questions, last uses)
  PL.run.set(key, r);
  r.permSig = plPermsOf(r).join(",");
  plFrame(r, "background", plHostBox());
  plToolbar(); plComposerBtn(); plSlashChanged(); vtxSoon(); // (voice transcripts)
  return r;
}
export function plStop(key, why) {
  const r = PL.run.get(key);
  if (!r) return;
  PL.run.delete(key);
  if (r.askClose) r.askClose(); // a send question still open: the answer is no
  if (r.asking) r.asking(null); // (permissions) its permission question goes too
  plPrivacySoon();
  if (r.ai) r.ai.ctl.abort(); // (ai:generate) its request stops
  if (r.banner) { r.banner = null; plBannersDraw(); } // (ui:banner)
  plOvClose(r); // (ui:overlay)
  plCloseSurface(r, "pip"); plCloseSurface(r, "panel");
  for (const fr of r.frames) plDropFrame(fr);
  r.frames.clear(); r.actions.clear();
  plNotesGone(r); // (ui:note)
  if (why) { PL.stopped.set(key, why); toast(`Plugin "${r.man.name}" was stopped: ${why}`, { ms: 6000 }); usRefresh(); }
  plToolbar(); plComposerBtn(); plSlashChanged(); vtxSoon(); // (voice transcripts)
}
// Focus guard: a sandboxed frame may call focus() on itself without a click (Chromium lets hidden, sandboxed frames do
// it), and every key typed afterwards goes to the plugin: a keylogger with no permission at all, also for the AI key
// typed into Settings. Focus may only sit in a plugin frame the person moved it to: a visible frame (not a background
// one) under the pointer while they weren't typing in Hive, or reached with Tab. Any other frame that takes it is
// stopped and focus goes back to where it was. A frame that has focus also passes plGesture, so this protects that too.
const PLF = { ok: null, prev: null, keyAt: 0, tabAt: 0 };
function plFocusCheck() {
  const f = document.activeElement;
  if (!f || f.tagName !== "IFRAME" || !f.classList.contains("pl-frame")) { PLF.ok = null; return; }
  if (PLF.ok === f) return;
  const now = Date.now();
  let owner = null;
  for (const r of PL.run.values()) for (const fr of r.frames) if (fr.f === f) owner = r;
  const bg = f.classList.contains("pl-background");
  // a visible frame: under the pointer (and not in the middle of typing in Hive), reached with Tab, or right after a
  // click on the plugin's own thing (its entry, bar or command: the AI helper puts the cursor in its panel's box)
  const legit = !bg && ((f.matches(":hover") && now - PLF.keyAt > 400) || now - PLF.tabAt < 1000 || (!!owner && now <= owner.clickUntil));
  if (legit) { PLF.ok = f; return; }
  // a background frame is never visible, so it has no reason at all: stopped. A visible one is sent back, and stopped
  // only when it keeps trying
  if (owner && (bg || (owner.focusStrikes = (owner.focusStrikes || 0) + 1) >= 3)) plStop(owner.key, "it tried to take the keyboard");
  try { f.blur(); } catch {}
  const back = PLF.prev && PLF.prev.isConnected ? PLF.prev : null;
  try { if (back) back.focus(); else window.focus(); } catch {}
}
if (window.self === window.top) {
  // focus back in Hive forgets the frame it was allowed in: a frame that pulls the keyboard back the moment the
  // person clicks Hive's message box (it got a click earlier, so the browser lets it) is judged again, not waved through
  document.addEventListener("focusin", (e) => { const t = e.target; if (!(t && t.tagName === "IFRAME" && t.classList.contains("pl-frame"))) { PLF.prev = t; PLF.ok = null; } }, true);
  document.addEventListener("keydown", (e) => { PLF.keyAt = Date.now(); if (e.key === "Tab") PLF.tabAt = PLF.keyAt; }, true);
  window.addEventListener("blur", () => setTimeout(plFocusCheck, 0));
  // focus moving from one frame to another never comes back through this window (no blur here): a slow look as well,
  // only while some plugin runs
  setInterval(() => { if (PL.run.size) plFocusCheck(); }, 250);
}
function plHostBox() {
  let el = $("plHost");
  if (!el) { el = mkEl("div", { id: "plHost", "aria-hidden": "true" }); document.body.append(el); }
  return el;
}
// one sandboxed frame of plugin r in parent (a node in this page or in the PiP window)
export function plFrame(r, surface, parent) {
  const doc = parent.ownerDocument;
  const f = doc.createElement("iframe");
  f.setAttribute("sandbox", "allow-scripts");
  f.setAttribute("csp", PLUGIN_CSP);
  f.setAttribute("allow", PLUGIN_ALLOW);
  f.setAttribute("referrerpolicy", "no-referrer");
  f.setAttribute("title", `Plugin: ${r.man.name}`);
  f.className = "pl-frame pl-" + surface;
  const fr = { r, surface, f, port: null, doc, loads: 0, n: ++PL.seq };
  f.addEventListener("load", () => {
    // the first load is the sandbox page; a second one means the plugin navigated its frame away: stop it
    if (++fr.loads > 1) { if (PL.run.get(r.key) === r) plStop(r.key, "it tried to leave its sandbox page"); return; }
    if (PL.run.get(r.key) !== r || !r.frames.has(fr)) return;
    const ch = new MessageChannel();
    fr.port = ch.port1;
    ch.port1.onmessage = (e) => plRpc(r, fr, e.data);
    f.contentWindow.postMessage({ hive: "init", api: PLUGIN_API, surface, granted: plPermsOf(r),
      plugin: { id: r.man.id, name: r.man.name, version: r.man.version, scope: r.sid ? "server" : "user" }, theme: plTheme(), code: r.code }, "*", [ch.port2]);
  });
  // srcdoc, not src: an opaque-origin frame can't be told apart from any other by URL, and this way it
  // needs no frame-src in Hive's policy (so the frame can't navigate itself anywhere either)
  f.srcdoc = PL.sandbox;
  r.frames.add(fr);
  parent.append(f);
  return fr;
}
export function plDropFrame(fr) {
  try { if (fr.port) fr.port.close(); } catch {}
  fr.port = null;
  fr.r.frames.delete(fr);
  fr.f.remove();
}
export function plTheme() {
  const cs = getComputedStyle(document.documentElement), out = {};
  for (const k of ["bg", "panel", "text", "muted", "line", "accent", "on-accent", "hover", "ok", "bad", "link", "code"]) {
    const v = cs.getPropertyValue("--" + k).trim();
    if (v && v.length < 100) out[k] = v;
  }
  out.dark = cs.colorScheme && cs.colorScheme.includes("dark") ? "1" : "0";
  return out;
}
export function plPost(fr, msg) { if (fr.port) try { fr.port.postMessage(msg); } catch {} }
// an event to every frame of every plugin that may have it (want(r) → payload, or undefined to skip)
export function plEmit(ev, want, { bgOnly = false } = {}) {
  for (const r of PL.run.values()) {
    const d = want(r);
    if (d === undefined) continue;
    for (const fr of r.frames) if (!bgOnly || fr.surface === "background") plPost(fr, { ev, d });
  }
}

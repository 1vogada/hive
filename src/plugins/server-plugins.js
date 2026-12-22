import { clean } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtDate, renderServerSettings, SD, srvCard } from "../server/settings-dialog.js";
import { cur } from "../render/render.js";
import { usHr, usIsOpen, usP, usRefresh, usSwitch } from "../settings/page.js";
import {
  PL, PL_STATES, plDeclared, plIsOpt, plStateOk, PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG, PLUGIN_PERMS, PLUGIN_SDATA,
  PLUGIN_SRV,
} from "./plugins.js";
import { plFp } from "./manifests.js";
import { hasOwn, plRefreshRegistry, plSource } from "./source.js";
import { plIconEl, plLoadBuiltin, plName, plRegEntry, plSandbox } from "./pictures.js";
import { plLaunch, plPermText, plSalt, plStop } from "./runtime.js";
import { PL_USER_ONLY } from "./overlay.js";
import { plPermManager, plUseForget } from "./permissions.js";
import { plSourceBox } from "./updates.js";
import { plGallery } from "./gallery.js";

// ---- server plugins
// A server's admins turn plugins on for everyone in it. The signed settings log carries it, replayed in row order
// like every setting, so every member's app ends up with the same list (g.plugins):
//   {k:"server-plugin", id, on: true|false, perms: [permission names]}
//     id: a plugin hosted with Hive that may run in servers (PLUGIN_BUILTIN_REG, scope "server"). Other ids are
//         kept (a newer Hive may know them) but never run. perms: what it may do in this server (names this Hive
//         doesn't know are kept and ignored). Each event replaces that plugin's entry.
//     No code travels in the event. Code an admin uploads (an encrypted attachment pinned by its sha256, each
//     member approving it once per code hash) is a later step: events with "code" are refused today, so no Hive
//     runs code it can't check.
//   Who may: Manage plugins (P.MANAGE_PLUGINS, bit 19; the owner and Administrators have every bit). Signed, in a
//   server with an owner, never in DMs or group DMs. A forged or unauthorized one is ignored by every app
//   (authorize) and shows in the audit log's "ignored" list.
// On each member's device (splSync, from the render hooks): an instance runs only while its server is the open
// one; its code is fetched from Hive's site the first time a server that uses it is opened. Switching away stops
// it and closes its windows; its storage stays (per server) until I leave the server or reset Hive. It may do what
// the server allows AND, for "careful" permissions (risk 2: reading everything, sending as me), what I allowed
// myself; sending always asks me first. I can turn any server plugin off for myself.
export const plServerable = (id) => (Object.prototype.hasOwnProperty.call(PLUGIN_BUILTIN_REG, id) && PLUGIN_BUILTIN_REG[id].scopes.includes("server")) || (DEMO && PL.testSrv.has(id));
export const splKey = (sid, id) => "s:" + sid + ":" + id;
// the permissions as they read for a server plugin (the same names and checks; scoped to the one server)
const SPL_DESC = {
  "messages:read:current": "Messages, names and times of the channel a member has open in this server, while it is open.",
  "messages:read:all": "Every new message in this server's channels the member can see, as it arrives (not older history, never other servers or DMs).",
  "messages:send": "Post text as the member in the channel they have open here. Hive asks them before each message.",
  "presence:read": "The names of the people online in this server.",
  "ui:message": "Entries in the menu of this server's messages; picking one gives the plugin that one message.",
  "ui:note": "Small text under this server's messages on each member's own device, marked with the plugin's name. Never posted or saved.",
  "ui:composer": "Entries in the message box's plugin menu while in this server; picking one gives it what the member typed, and it may put text in the box (they still press Send).",
  "ui:command": "Its own /commands in the member's message box while in this server. When they send one, it gets what they typed after it and may answer once: a dice roll that Hive makes and posts as them, or a notice only they see.",
  "ui:panel": "A small floating window inside Hive, marked with the plugin's name, while this server is open.",
  "ui:pip": "A picture-in-picture window (or a panel inside Hive), marked with the plugin's name, while this server is open.",
  "notifications": "Short notices with the plugin's name on them.",
  "storage": "Up to 256 KB on each member's device, for this server only (deleted when they leave it).",
  "ui:banner": "A small bar with its name above the messages of this server's channel a member has open, and entries in this server's channel menus.",
  "ai:generate": "Never given to a server plugin: a member's own AI key is only for plugins they install themselves.",
  "ui:overlay": "Never given to a server plugin: only plugins a member installs themselves may draw on top of their chat.",
  "activity:read": "Never given to a server plugin: only plugins a member installs themselves may know what they do in Hive.",
};
Object.setPrototypeOf(SPL_DESC, null); // lookups with names from rows ("constructor", "__proto__") find nothing
export const splDescOf = (p) => SPL_DESC[p] || PLUGIN_PERMS[p].desc;
const SPL_PERM = /^[a-z]+(:[a-z]+){0,3}$/;
// authorize's part
export function splWhy(s, g, m, actor) {
  if (!actor) return "unsigned";
  if (s.dm) return "not in direct messages";
  if (!g.secured) return "nobody owns the server yet";
  if (!(permsIn(g, actor) & P.MANAGE_PLUGINS)) return "missing Manage plugins";
  if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(m.id)) return "bad plugin id";
  if (typeof m.on !== "boolean") return "bad on/off";
  if (!Array.isArray(m.perms) || m.perms.length > 30 || !m.perms.every((p) => typeof p === "string" && p.length <= 40 && SPL_PERM.test(p))) return "bad permission list";
  if ("code" in m) return "plugins with their own code aren't supported yet (only plugins that come with Hive)";
  return null;
}
// applyGov's part (each event replaces the entry)
export function splApply(s, g, e, actor) {
  const m = e.m, old = g.plugins.get(m.id);
  // req (permissions, 16 Nov 2026): optional permissions the admins made required here, a subset of perms (anything
  // else in it is dropped, never the event: a Hive from before ignores the field, and only uses perms)
  const perms = [...new Set(m.perms)], req = Array.isArray(m.req) ? [...new Set(m.req.filter((p) => typeof p === "string" && perms.includes(p)))].slice(0, 30) : [];
  g.plugins.set(m.id, { id: m.id, on: m.on, perms, req, by: actor, at: e.at, since: m.on ? (old && old.on ? old.since : e.at) : null });
  splSoon();
}
// the audit log's line (before it's applied)
export function splDesc(s, m) {
  const old = s.g.plugins.get(m.id), name = plName(clean(m.id, 40));
  if (m.on === false) return `turned off the plugin ${name}`;
  const perms = Array.isArray(m.perms) ? m.perms.map((p) => (PLUGIN_PERMS[p] ? PLUGIN_PERMS[p].label.toLowerCase() : clean(p, 40))) : [];
  const req = Array.isArray(m.req) ? m.req.filter((p) => Array.isArray(m.perms) && m.perms.includes(p)).map((p) => (PLUGIN_PERMS[p] ? PLUGIN_PERMS[p].label.toLowerCase() : clean(p, 40))) : [];
  return `${old && old.on ? "changed what the plugin" : "turned on the plugin"} ${name}${old && old.on ? " may do" : ""}: ${perms.length ? perms.join("; ") : "nothing"}${req.length ? " (required here: " + req.join("; ") + ")" : ""}`;
}
// the server's entry for a plugin that's on (owned servers only), or null
export function splEntry(s, id) {
  if (!s || s.dm || !s.g || !s.g.secured || s.g.deleted) return null;
  const e = s.g.plugins.get(id);
  return e && e.on ? e : null;
}
export const splList = (s) => (s && !s.dm && s.g && s.g.secured && !s.g.deleted ? [...s.g.plugins.values()].filter((e) => e.on) : []);
// my choices, per server and plugin: {off, ok: [careful permissions I allowed], salt (its ids)}
function splPrefs() {
  if (!PL.srv) { const o = store.json(PLUGIN_SRV, null); PL.srv = o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
  return PL.srv;
}
export const splSavePrefs = () => store.set(PLUGIN_SRV, JSON.stringify(splPrefs()));
export function splMine(sid, id, make = false) {
  const all = splPrefs(), x = Object.prototype.hasOwnProperty.call(all, sid) && all[sid] && Object.prototype.hasOwnProperty.call(all[sid], id) ? all[sid][id] : null;
  if (x && typeof x === "object") { if (make && !x.salt) { x.salt = plSalt(); splSavePrefs(); } return x; }
  if (!make) return { off: false, ok: [] };
  const n = { off: false, ok: [], salt: plSalt() };
  if (!all[sid] || typeof all[sid] !== "object") all[sid] = {};
  all[sid][id] = n;
  splSavePrefs();
  return n;
}
export function splSetMine(sid, id, patch) {
  Object.assign(splMine(sid, id, true), patch);
  splSavePrefs();
  splSync();
}
// permissions a newer version of a plugin hosted with Hive added (PLUGIN_BUILTIN_REG since) that server s doesn't
// give it yet (Dice 1.1.0's "Add slash commands" in a server that turned Dice on before)
function splNewPerms(s, id) {
  const e = splEntry(s, id), b = PL.built.get(id), since = Object.prototype.hasOwnProperty.call(PLUGIN_BUILTIN_REG, id) && PLUGIN_BUILTIN_REG[id].since;
  if (!e || !since || !b || !b.man) return [];
  return b.man.permissions.filter((p) => Object.prototype.hasOwnProperty.call(since, p) && !e.perms.includes(p));
}
// an admin's one click: the server's grant plus these (a signed settings event like Save in Server settings → Plugins)
export async function splAllow(s, id, perms) {
  const e = splEntry(s, id);
  if (!e || !iCan(s, P.MANAGE_PLUGINS)) { toast("You need Manage plugins to change this"); return false; }
  let ok = true;
  try {
    await sendGov(s, { k: "server-plugin", id, on: true, perms: [...new Set([...e.perms, ...perms])], req: e.req || [] });
    splMarkSeen(s);
    splSetAsked(s, id, perms);
    toast(`${plName(id)} may now ${perms.map((p) => plPermText(id, p)).join(", ")} in ${s.name}`);
  } catch (err) { ok = false; toast("Not saved: " + (err.refusal || err.message || err), { ms: 5000 }); }
  if (SD.s === s && SD.tab === "plugins") setTimeout(() => renderServerSettings(), 50);
  return ok;
}
// admins (Manage plugins), once per server, plugin and permission on this device: "Dice now offers slash commands:
// allow?", instead of the new feature silently missing. mine.asked: what was asked (Save in Server settings marks all).
function splAskNew(s) {
  if (!iCan(s, P.MANAGE_PLUGINS)) return;
  for (const e of splList(s)) {
    if (!plServerable(e.id)) continue;
    const mine = splMine(s.id, e.id), asked = Array.isArray(mine.asked) ? mine.asked : [];
    const neu = splNewPerms(s, e.id).filter((p) => !asked.includes(p));
    if (!neu.length) continue;
    splSetAsked(s, e.id, neu);
    const b = PL.built.get(e.id);
    return void setTimeout(() => toast(`${plName(e.id)} ${b.man.version} can now ${neu.map((p) => plPermText(e.id, p)).join(", ")}. Allow it for everyone in ${s.name}?`,
      { action: "Allow", ms: 15000, run: () => splAllow(s, e.id, neu) }), 1200);
  }
}
export function splSetAsked(s, id, perms) {
  const m = splMine(s.id, id, true);
  m.asked = [...new Set([...(Array.isArray(m.asked) ? m.asked : []), ...perms])];
  splSavePrefs();
}
// (permissions, Android-style) what it may do in server s, one {p, req, srvReq, st, careful} per permission it declares:
// the server's grant is the ceiling (e.perms); required ones (the plugin's, or optional ones the admins made required
// here, e.req) are on while it's on for me; optional ones are mine to set (Allowed by default); careful ones (risk 2)
// always need my own OK, required or not (mine.ok, as before: Ask every time until I allow them). all: also the ones
// the server doesn't give ("nosrv") and ai:generate ("never"), for the permission manager.
export function splCfg(s, id, man, { all = false } = {}) {
  const e = splEntry(s, id);
  if (!e || !man || !plServerable(id)) return [];
  const mine = splMine(s.id, id);
  if (mine.off && !all) return [];
  const ok = Array.isArray(mine.ok) ? mine.ok : [], st0 = mine.st && typeof mine.st === "object" ? mine.st : {}, req = Array.isArray(e.req) ? e.req : [];
  const out = [];
  for (const p of plDeclared(man)) {
    if (!hasOwn(PLUGIN_PERMS, p)) continue;
    const opt = plIsOpt(man, p), careful = PLUGIN_PERMS[p].risk >= 2;
    if (PL_USER_ONLY.has(p)) { if (all) out.push({ p, req: !opt, st: "never", careful }); continue; } // (a member's own AI key, drawing on the chat, activity: never for a server plugin)
    if (!e.perms.includes(p)) { if (all) out.push({ p, req: !opt, st: "nosrv", careful }); continue; }
    const srvReq = opt && req.includes(p), mineSt = hasOwn(st0, p) && plStateOk(p, st0[p]) ? st0[p] : null;
    const st = careful ? (ok.includes(p) ? (mineSt === "open" ? "open" : "allow") : mineSt === "deny" ? "deny" : "ask")
      : !opt || srvReq ? "allow" : mineSt || "allow";
    out.push({ p, req: !opt || srvReq, srvReq, st, careful });
  }
  return out;
}
// what it may do there whatever its windows (Allowed): splWant's signature, the member cards
export const splPerms = (s, id, man) => splCfg(s, id, man).filter((x) => x.st === "allow").map((x) => x.p);
// is r's server the open one, and is it still on there (for me)?
export function splHere(r) {
  const s = cur();
  return !!s && !S.home && !s.dm && s.id === r.sid && !!splEntry(s, r.man.id) && !splMine(r.sid, r.man.id).off;
}
export function splWant(s, id) {
  const b = PL.built.get(id);
  if (!b || !b.man || !splEntry(s, id) || splMine(s.id, id).off) return null;
  const perms = splPerms(s, id, b.man);
  return { perms, sig: perms.join(",") + "|" + b.hash };
}
export function splSoon() {
  clearTimeout(PL.splT);
  PL.splT = setTimeout(() => {
    splSync();
    const d = document.querySelector("dialog.spl-dlg");
    if (d && d.redraw) d.redraw();
  }, 30);
}
// start the open server's plugins, stop everything else's (and what changed: it starts again with the new set)
// on in this server, but not on this device's plugin list: the list may be older than the plugin, so get it once
const splAsked = new Set();
function splUnknown(id) {
  if (splAsked.has(id)) return;
  splAsked.add(id);
  plRefreshRegistry().then(() => { if (plServerable(id)) splSoon(); }, () => {});
}
export function splSync() {
  if (!PL.ready) return;
  const s = cur(), here = s && !S.home && !s.dm && s.g ? s : null;
  for (const r of [...PL.run.values()]) {
    if (!r.sid) continue;
    const w = here && here.id === r.sid ? splWant(here, r.man.id) : null;
    if (!w || w.sig !== r.sig) plStop(r.key);
  }
  if (!here) return;
  for (const e of splList(here)) {
    if (!plServerable(e.id)) { splUnknown(e.id); continue; }
    if (splMine(here.id, e.id).off) continue;
    const key = splKey(here.id, e.id);
    if (PL.run.has(key) || PL.stopped.has(key)) continue;
    if (!PL.sandbox) { if (!PL.sandboxErr) plSandbox().then(splSoon, () => {}); continue; }
    const b = PL.built.get(e.id);
    if (!b) { plLoadBuiltin(e.id).then(splSoon); continue; }
    const w = splWant(here, e.id);
    if (!w) continue;
    plLaunch({ key, sid: here.id, sig: w.sig, src: b, dataKey: PLUGIN_SDATA + here.id + ":" + e.id,
      rec: { id: e.id, src: "builtin", granted: w.perms, salt: splMine(here.id, e.id, true).salt, sendOk: false, on: true } });
  }
  splNotice(here);
  splAskNew(here);
}
// the first time I open a server with plugins (and whenever the list or their permissions change): a notice
const splSig = (list) => list.map((e) => e.id + "=" + e.perms.join(",")).join(";");
function splNotice(s) {
  const list = splList(s).filter((e) => plServerable(e.id));
  if (!list.length || list.some((e) => !PL.built.has(e.id))) return;
  const all = splPrefs(), sig = splSig(list);
  if (all[s.id] && all[s.id]["~seen"] === sig) return;
  splMarkSeen(s);
  if (list.every((e) => e.by === s.me)) return; // my own doing: no news
  const names = list.filter((e) => !splMine(s.id, e.id).off).map((e) => plName(e.id));
  if (names.length) toast(`This server uses ${names.length === 1 ? "a plugin" : "plugins"}: ${names.join(", ")}`, { action: "Details", run: () => splDialog(s), ms: 8000 });
}
export function splMarkSeen(s) {
  const all = splPrefs();
  if (!all[s.id] || typeof all[s.id] !== "object") all[s.id] = {};
  all[s.id]["~seen"] = splSig(splList(s).filter((e) => plServerable(e.id)));
  splSavePrefs();
}
// leaveServer's hook: its plugins stop, their data and my choices for it go
export function pluginsServerLeft(sid) {
  for (const r of [...PL.run.values()]) if (r.sid === sid) plStop(r.key);
  for (const k of [...PL.stopped.keys()]) if (k.startsWith(splKey(sid, ""))) PL.stopped.delete(k);
  for (const k of store.keys(PLUGIN_SDATA + sid + ":")) store.del(k);
  const all = splPrefs();
  if (Object.prototype.hasOwnProperty.call(all, sid)) { delete all[sid]; splSavePrefs(); }
  plUseForget((k) => k.startsWith(splKey(sid, ""))); // (permissions) and what they used there
}
// --- Server settings → Plugins (Manage plugins changes them; everyone sees them)
export function srvPlugins(s, el) {
  const may = iCan(s, P.MANAGE_PLUGINS);
  // (the plugin store) only the ones that are on here; the others are turned on from Browse plugins
  const ids = [...PLUGIN_BUILTIN.filter(plServerable), ...(DEMO ? [...PL.testSrv] : [])].filter((id) => !!splEntry(s, id));
  const missing = ids.filter((id) => !PL.built.has(id));
  if (missing.length) Promise.all(missing.map(plLoadBuiltin)).then(() => { if (SD.s === s && SD.tab === "plugins") renderServerSettings(); });
  el.append(srvCard(null,
    mkEl("p", { class: "muted", text: "Plugins add features for everyone in this server. They come with Hive: nobody downloads or installs anything, turning one on (Browse plugins) is all it takes. Each member's Hive runs it walled off in a sandbox, only while they have this server open. It only sees this server (never other servers, direct messages or anyone's account), and only what you allow. Only the ones that are on are listed here." }),
    mkEl("p", { class: "muted", text: "Members can turn a plugin off for themselves. \"Careful\" permissions (reading everything, sending messages as the member) also need each member's own OK." }),
    !may && mkEl("p", { class: "muted", text: "You need Manage plugins to change these." }),
    mkEl("div", { class: "us-btns" }, mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", "data-plg-open": "server", onclick: () => plGallery({ s }) })), // (the gallery)
    ids.length > 0 && plSourceBox("server")));
  if (!splList(s).length) el.append(srvCard(null, mkEl("p", { class: "muted", text: may ? "No plugins are on in this server yet. Browse plugins to find one and turn it on for everyone here." : "No plugins are on in this server." })));
  for (const id of ids) {
    const b = PL.built.get(id), e = s.g.plugins.get(id);
    if (!b) { el.append(srvCard(plName(id), mkEl("p", { class: "muted", text: "Loading…" }))); continue; }
    if (!b.man) { el.append(srvCard(plName(id), mkEl("p", { class: "muted", text: "Couldn't be loaded" + (b.err ? ": " + b.err : "") }))); continue; }
    const man = b.man, on = !!(e && e.on), fid = "spl-" + id;
    const onBox = mkEl("input", { type: "checkbox", id: fid + "-on", class: "us-switch", role: "switch", disabled: !may, "aria-label": `${man.name} on for this server` });
    onBox.checked = on;
    // (permissions) the plugin's required and optional ones; an optional one that's allowed here can be made
    // "required here" (members can't deny it for themselves; careful ones still need each member's OK)
    const checks = new Map(), reqs = new Map(), list = mkEl("div", { class: "pl-perm-list" });
    for (const p of plDeclared(man)) {
      const d = PLUGIN_PERMS[p], opt = plIsOpt(man, p), c = mkEl("input", { type: "checkbox", id: fid + "-" + p.replace(/[^a-z]/g, "-"), disabled: !may });
      c.checked = e ? e.perms.includes(p) : d.risk < 2;
      checks.set(p, c);
      let rq = null;
      if (opt && !PL_USER_ONLY.has(p)) {
        rq = mkEl("input", { type: "checkbox", id: c.id + "-req", disabled: !may || !c.checked, "data-spl-req": p });
        rq.checked = !!(e && Array.isArray(e.req) && e.req.includes(p));
        reqs.set(p, rq);
        c.addEventListener("change", () => { rq.disabled = !may || !c.checked; if (!c.checked) rq.checked = false; });
      }
      const why = man.reasons && man.reasons[p];
      list.append(mkEl("div", { class: "pl-perm spl-adm-perm" }, c, mkEl("span", { class: "pl-perm-text" },
        mkEl("label", { class: "pl-perm-label", for: c.id, text: d.label }, mkEl("span", { class: "us-pill", text: opt ? "optional" : "required" }), d.risk >= 2 && mkEl("span", { class: "us-pill bad", text: "careful: each member decides too" })),
        why && mkEl("span", { class: "us-desc plm-why", text: "Why: " + why }),
        mkEl("span", { class: "us-desc", text: splDescOf(p) }),
        rq && mkEl("label", { class: "spl-req", for: rq.id }, rq, mkEl("span", { text: "Required for this server (members can't deny it for themselves)" })))));
    }
    if (!plDeclared(man).length) list.append(mkEl("p", { class: "muted", text: "It asks for no permissions." }));
    const save = mkEl("button", { type: "button", class: "primary", text: "Save", "data-fb": fid, hidden: !may });
    save.onclick = () => withFeedback(save, async () => {
      const perms = plDeclared(man).filter((p) => checks.get(p).checked), want = onBox.checked;
      const req = [...reqs].filter(([p, x]) => x.checked && perms.includes(p)).map(([p]) => p);
      const cur0 = s.g.plugins.get(id), same = (a, b) => a.length === b.length && a.every((p) => b.includes(p));
      if ((!cur0 && !want) || (cur0 && cur0.on === want && (!want || (same(cur0.perms, perms) && same(cur0.req || [], req))))) return "No change";
      await sendGov(s, { k: "server-plugin", id, on: want, perms, req });
      splMarkSeen(s);
      if (PLUGIN_BUILTIN_REG[id] && PLUGIN_BUILTIN_REG[id].since) splSetAsked(s, id, Object.keys(PLUGIN_BUILTIN_REG[id].since)); // decided here: no "allow?" notice later
      setTimeout(() => { if (SD.s === s && SD.tab === "plugins") renderServerSettings(); }, 50);
      return want ? (cur0 && cur0.on ? "Saved" : "Turned on") : "Turned off";
    }, { busy: "Saving…", fail: "Not saved" });
    const state = e ? `${on ? "On" : "Off"} for this server · ${on ? "turned on" : "turned off"} by ${e.by ? nameOf(s, e.by) : "someone"} · ${fmtDate(on ? e.since || e.at : e.at)}` : "Off for this server";
    // a newer version asks for more than this server gives it (Dice 1.1.0: slash commands): say so, with one click
    const neu = on ? splNewPerms(s, id) : [];
    let newBox = null;
    if (neu.length) {
      const allow = mkEl("button", { type: "button", class: "primary", text: "Allow", "data-fb": fid + "-new", hidden: !may });
      allow.onclick = () => withFeedback(allow, async () => { if (!(await splAllow(s, id, neu))) throw new Error("Not saved"); return "Allowed"; }, { busy: "Saving…", fail: "Not saved" });
      newBox = mkEl("div", { class: "spl-new" }, mkEl("p", { class: "pl-warn", text: `New in ${man.name} ${man.version}: it can ${neu.map((p) => plPermText(id, p)).join(", ")}. Not allowed here yet${may ? "" : " (someone with Manage plugins can allow it)"}.` }), may && allow);
    }
    el.append(srvCard(null,
      mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, plIconEl(plRegEntry(id), "sm"), mkEl("b", { text: man.name }), mkEl("span", { class: "us-pill", text: "v" + man.version }), on && mkEl("span", { class: "us-pill ok", text: "On" })),
        mkEl("label", { class: "spl-on", for: onBox.id }, onBox, mkEl("span", { text: "On for everyone here" }))),
      man.description && mkEl("p", { class: "muted", text: man.description }),
      mkEl("p", { class: "muted small", text: state }),
      newBox,
      mkEl("p", { class: "muted small pl-fp-line", title: b.hash, text: `Hosted with Hive (${(b.src || plSource().url || "")}${id}/) · fingerprint ${plFp(b.hash)}…` }),
      b.stale && mkEl("p", { class: "muted small", text: `Saved copy: ${b.stale}. This device runs ${b.version}, the last version that was checked.` }),
      mkEl("h4", { class: "spl-h4", text: "What it may do here" }), list,
      may && saveBar(save, { discard: () => { fbReset(fid); renderServerSettings(); } })));
  }
  // on in this server, but this Hive doesn't have it (a newer Hive turned it on)
  for (const e of splList(s).filter((x) => !ids.includes(x.id))) {
    const off = mkEl("button", { type: "button", text: "Turn off", "data-fb": "spl-off-" + e.id, hidden: !may });
    off.onclick = () => withFeedback(off, async () => { await sendGov(s, { k: "server-plugin", id: e.id, on: false, perms: [], req: [] }); setTimeout(() => renderServerSettings(), 50); return "Turned off"; }, { busy: "Saving…", fail: "Not saved" });
    el.append(srvCard(e.id, mkEl("p", { class: "muted", text: "On for this server, but this version of Hive doesn't have this plugin, so it doesn't run here." }), may && mkEl("div", { class: "row end" }, off)));
  }
  if (iCan(s, P.VIEW_AUDIT_LOG)) {
    const log = s.g.audit.filter((a) => a.k === "server-plugin").slice(-20).reverse();
    el.append(srvCard("Changes", log.length ? mkEl("ul", { class: "spl-log" }, ...log.map((a) => mkEl("li", { text: `${a.actor ? nameOf(s, a.actor) : a.n} ${a.desc} · ${fmtDate(a.at)}` })))
      : mkEl("p", { class: "muted", text: "No plugin has been turned on here yet." })));
  }
}
// --- what a member sees: one card per plugin that's on in server s (the dialog, and Settings → Plugins)
function splMemberCard(s, e, redraw) {
  const id = e.id, known = plServerable(id), b = PL.built.get(id), man = b && b.man, key = splKey(s.id, id);
  if (known && !b) plLoadBuiltin(id).then(redraw);
  const mine = splMine(s.id, id), on = !mine.off, uid = (s.id + "-" + id).replace(/[^\w-]/g, "");
  const sw = usSwitch("spl-me-" + uid, on && known, (v) => { splSetMine(s.id, id, { off: !v }); redraw(); });
  sw.setAttribute("aria-label", `${plName(id)} on for me in ${s.name}`);
  if (!known) sw.disabled = true;
  const pills = [];
  if (!known) pills.push(mkEl("span", { class: "us-pill warn", text: "Not in this version of Hive" }));
  else if (!on) pills.push(mkEl("span", { class: "us-pill", text: "Off for you" }));
  else if (PL.stopped.get(key)) pills.push(mkEl("span", { class: "us-pill bad", text: "Stopped: " + PL.stopped.get(key) }));
  else if (PL.run.has(key)) pills.push(mkEl("span", { class: "us-pill ok", text: "Running" }));
  else if (S.current !== s.id || S.home) pills.push(mkEl("span", { class: "us-pill", text: "Runs while this server is open" }));
  const perms = (man ? plDeclared(man) : Object.keys(PLUGIN_PERMS)).filter((p) => e.perms.includes(p) && PLUGIN_PERMS[p]);
  const cfg = man ? splCfg(s, id, man, { all: true }) : [], badge = (p) => { const x = cfg.find((y) => y.p === p); return x ? mkEl("span", { class: "us-pill" + (x.req ? " warn" : ""), text: x.srvReq ? "required here" : x.req ? "required" : `optional · ${(PL_STATES[x.st] || x.st).toLowerCase()}` }) : null; }; // (permissions)
  const ok = Array.isArray(mine.ok) ? mine.ok : [];
  const list = mkEl("div", { class: "pl-perm-list" });
  for (const p of perms) {
    const d = PLUGIN_PERMS[p];
    if (d.risk >= 2) {
      const c = mkEl("input", { type: "checkbox", id: "spl-ok-" + uid + "-" + p.replace(/[^a-z]/g, "-"), disabled: !on || !known });
      c.checked = ok.includes(p);
      c.onchange = () => { const set = new Set(splMine(s.id, id, true).ok || []); if (c.checked) set.add(p); else set.delete(p); splSetMine(s.id, id, { ok: [...set] }); redraw(); };
      list.append(mkEl("label", { class: "pl-perm", for: c.id }, c, mkEl("span", { class: "pl-perm-text" },
        mkEl("span", { class: "pl-perm-label", text: d.label }, mkEl("span", { class: "us-pill bad", text: "careful" }), badge(p)),
        mkEl("span", { class: "us-desc", text: splDescOf(p) + " The server allows it, but it only gets this when you tick it." }))));
    } else list.append(mkEl("div", { class: "pl-perm spl-perm" }, mkEl("span", { class: "pl-perm-text" }, mkEl("span", { class: "pl-perm-label", text: d.label }, badge(p)), mkEl("span", { class: "us-desc", text: splDescOf(p) }))));
  }
  if (!perms.length) list.append(usP("The server lets it do nothing."));
  const neu = known ? splNewPerms(s, id) : []; // (a newer version's permission the server hasn't given yet)
  return mkEl("div", { class: "us-card pl-card spl-card" },
    mkEl("div", { class: "pl-card-head" }, mkEl("div", { class: "pl-card-title" }, plIconEl(known ? plRegEntry(id) : null, "sm"), mkEl("b", { text: plName(id) }), ...pills), sw),
    man && man.description && usP(man.description),
    usP(`Turned on for ${s.name} by ${e.by ? nameOf(s, e.by) : "someone"}${e.since ? " · " + fmtDate(e.since) : ""} · comes with Hive, nothing to install`),
    perms.length > 0 && usP("What it may do here:"), list,
    neu.length > 0 && mkEl("p", { class: "pl-warn", text: `Version ${man.version} can also ${neu.map((p) => plPermText(id, p)).join(", ")}, but this server doesn't allow that yet. ${iCan(s, P.MANAGE_PLUGINS) ? "You can allow it in Server settings → Plugins." : "An admin can allow it in Server settings → Plugins."}` }),
    b && b.hash && mkEl("p", { class: "us-desc pl-fp-line", title: b.hash, text: "Fingerprint " + plFp(b.hash) + "…" }),
    known && man && mkEl("div", { class: "us-btns" }, // (permissions) the manager on this one; a plugin I stopped can start again
      mkEl("button", { type: "button", text: "Permissions", "aria-label": `Permissions of ${man.name} in ${s.name}`, onclick: () => plPermManager({ key }) }),
      PL.stopped.get(key) && mkEl("button", { type: "button", text: "Start again", onclick: () => { PL.stopped.delete(key); splSync(); redraw(); } })));
}
menuAdd("server", "main", { id: "plugins", name: "Plugins in this server", short: "Plugins", icon: "puzzle", at: 60, make: ({ s }) => { const n = splList(s).length; return n > 0 && { value: String(n), run: () => splDialog(s) }; } });
// Server menu → Plugins in this server
export function splDialog(s) {
  const old = document.querySelector("dialog.spl-dlg");
  if (old) { if (old.open) old.close(); old.remove(); }
  const dlg = mkEl("dialog", { class: "pl-dlg spl-dlg", "aria-label": `Plugins in ${s.name}` });
  const body = mkEl("div", { class: "spl-list" });
  const draw = () => {
    if (!dlg.isConnected) return;
    body.textContent = "";
    const list = splList(s);
    if (!list.length) body.append(usP("This server uses no plugins right now."));
    for (const e of list) body.append(splMemberCard(s, e, draw));
  };
  dlg.redraw = draw;
  const done = mkEl("button", { type: "button", class: "primary", text: "Done" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  done.onclick = close;
  dlg.oncancel = (ev) => { ev.preventDefault(); close(); };
  dlg.append(mkEl("h3", { ico: "puzzle", text: `Plugins in ${s.name}` }),
    usP("The server's admins turned these on for everyone here. They come with Hive, so there's nothing to install. Each runs walled off in a sandbox on your device, only while you have this server open, and only sees this server: never your other servers, your direct messages or your account. Turn one off and it stays off for you."),
    body, mkEl("div", { class: "row end" }, done));
  document.body.append(dlg);
  dlg.showModal();
  draw();
  done.focus();
}
// Settings → Plugins, second half
export function usServerPlugins(el) {
  el.append(usHr(), mkEl("h2", { class: "us-h pl-scope-h", ico: "puzzle", text: "Server plugins" }));
  el.append(usP("Turned on by a server's admins for everyone there. They run only while you have that server open, only see that server, and keep their data per server on this device (deleted when you leave it). You can turn any of them off for yourself."));
  let any = false;
  for (const id of S.order) {
    const s = S.servers.get(id), list = splList(s);
    if (!list.length) continue;
    any = true;
    el.append(mkEl("h4", { class: "pl-srv-h", text: s.name }));
    for (const e of list) el.append(splMemberCard(s, e, () => { if (usIsOpen()) usRefresh(); }));
  }
  if (!any) el.append(usP("None of your servers use plugins."));
}

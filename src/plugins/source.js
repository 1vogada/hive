import { cfg, DEMO } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { sha256hex } from "../core/crypto.js";
import {
  PL, plLine, plOptOf, plReg, PLUGIN_APIS, PLUGIN_BUILTIN, PLUGIN_BUILTIN_REG, PLUGIN_MAX_CODE, PLUGIN_MAX_MANIFEST,
  PLUGIN_PERMS,
} from "./plugins.js";
import { plFetchText, plHash, plManifest } from "./manifests.js";
import { PL_CMD_MAX, plCmdReserved } from "./commands.js";

// ---- plugin source: where the plugins hosted with Hive come from (PLUGINS.md, "Where Hive's plugins live")
// The repo 1vogada/hive-plugins (private is fine: GitHub Pages serves it publicly, and every browser has to download
// the code anyway; "private" only hides the repo's history and work in progress) is published at
// /hive-plugins/ on Hive's site (.github/workflows/pages.yml copies it in), the same origin, so index.html's connect-src 'self' covers it and
// nothing else is allowed: the source must always be on Hive's own origin (plSourceCheck), whatever is configured.
//   registry.json  {v: 1, plugins: [{id, name, version, api, scopes, permissions, description, commands, since, changes,
//                  files: {"manifest.json": sha256, "<entry>.js": sha256}, updated}]}, made by tools/build-registry.mjs
//   <id>/manifest.json, <id>/<entry>.js: downloaded only when needed and only run if their SHA-256 (text with CRLF → LF)
//                  matches the registry; the manifest's id and version must match it too.
// Where: config.js pluginSource, else "/hive-plugins/" on Hive's origin. For testing, "hive-plugin-source" in this
// browser's storage (hivePlugins.setSource(url) in a demo tab) replaces it, but only in demo mode or developer mode.
// Stored on this device: "hive-plugin-registry" {src, at, ok, err, list} (the last list, used offline and between
// checks, refreshed at most every PLUGIN_CHECK_MS unless I check by hand) and "hive-plugin-code-<id>" {man, code,
// hash, version, files, src} (the last verified code: what runs when the site can't be reached). A user plugin keeps
// the code I approved in its own record (rec.code, rec.ver, rec.files): an update replaces it on its own only when it
// asks for nothing new (and automatic updates are on), never to an older version without my explicit OK.
const PLUGIN_SOURCE_DEFAULT = "/hive-plugins/";
export const PLUGIN_SOURCE_KEY = "hive-plugin-source", PLUGIN_REGISTRY = "hive-plugin-registry", PLUGIN_CODE = "hive-plugin-code-";
export const PLUGIN_CHECK_MS = 6 * 3600e3, PLUGIN_MAX_REGISTRY = 256 * 1024;
export const PL_FILE = /^(?!.*\.\.)(?!\/)[\w\-./]{1,100}$/, PL_VER = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
export const plNorm = (t) => String(t).replace(/\r\n?/g, "\n");
export const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// "1.10.0" vs "1.9.2": -1, 0, 1
export const plVerCmp = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1; return 0; };
export const plSameFiles = (a, b) => !!a && !!b && JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
// a plugin source: a folder on Hive's own origin, over https (or this local dev server), nothing else
export function plSourceCheck(raw) {
  let u;
  try { u = new URL(String(raw || ""), location.href); } catch { throw new Error("The plugin source isn't a link"); }
  if (u.origin !== location.origin) throw new Error(`The plugin source must be on Hive's own site (${location.origin}), not ${u.origin}`);
  if (u.username || u.password || u.search || u.hash) throw new Error("The plugin source can't have a user name, ? or #");
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  return u.href;
}
export function plSource() {
  const o = store.get(PLUGIN_SOURCE_KEY), dev = !!o && (DEMO || plReg().dev);
  const raw = dev ? o : cfg.pluginSource || PLUGIN_SOURCE_DEFAULT;
  try { return { url: plSourceCheck(raw), dev }; } catch (e) { return { url: "", dev, err: String(e.message || e) }; }
}
// registry.json, checked: {id: entry}; anything odd in an entry drops that entry
export function plRegistryParse(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error("The plugin list (registry.json) isn't JSON"); }
  if (!o || typeof o !== "object" || !Array.isArray(o.plugins) || o.plugins.length > 100) throw new Error("The plugin list (registry.json) has no plugins");
  const out = {}, reserved = plCmdReserved();
  for (const p of o.plugins) {
    if (!p || typeof p !== "object" || Array.isArray(p)) continue;
    const id = String(p.id || ""), version = String(p.version || "");
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id) || hasOwn(out, id) || !PL_VER.test(version) || !PLUGIN_APIS.includes(Number(p.api))) continue;
    const f = p.files;
    if (!f || typeof f !== "object" || Array.isArray(f) || !hasOwn(f, "manifest.json")) continue;
    const files = {};
    let bad = Object.keys(f).length > 10;
    for (const [k, v] of Object.entries(f)) { if (!PL_FILE.test(k) || typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v)) bad = true; else files[k] = v; }
    if (bad) continue;
    const scopes = Array.isArray(p.scopes) ? [...new Set(p.scopes.filter((s) => s === "user" || s === "server"))] : [];
    if (!scopes.length) continue;
    const cmds = {};
    for (const c of Array.isArray(p.commands) ? p.commands.slice(0, PL_CMD_MAX) : []) {
      if (c && typeof c.name === "string" && /^[a-z][a-z0-9]{1,15}$/.test(c.name) && !reserved.has(c.name)) cmds[c.name] = { a: plLine(c.usage, 40), d: plLine(c.description, 80) || "A plugin command" };
    }
    const since = {};
    if (p.since && typeof p.since === "object") for (const [k, v] of Object.entries(p.since)) if (hasOwn(PLUGIN_PERMS, k) && PL_VER.test(String(v))) since[k] = String(v);
    out[id] = { id, name: plLine(p.name, 40) || id, version, api: Number(p.api), scopes, files, cmds, since,
      commands: Object.entries(cmds).map(([name, c]) => ({ name, usage: c.a, description: c.d })),
      permissions: (Array.isArray(p.permissions) ? p.permissions : []).filter((x) => typeof x === "string" && hasOwn(PLUGIN_PERMS, x)),
      ...plRegOptional(p),
      description: plLine(p.description, 300), changes: plLine(p.changes, 600), updated: plLine(p.updated, 40),
      ...plGalleryFields(p, files) };
  }
  return out;
}
// (permissions, Android-style) a registry entry's optionalPermissions and reasons (both optional; older Hives ignore them)
function plRegOptional(p) {
  const req = Array.isArray(p.permissions) ? p.permissions : [];
  const raw = Array.isArray(p.optionalPermissions) ? p.optionalPermissions : Array.isArray(p.optional) ? p.optional : []; // (optional: the list as this Hive stored it)
  const optional = [...new Set(raw.slice(0, 30).filter((x) => typeof x === "string" && hasOwn(PLUGIN_PERMS, x) && !req.includes(x)))];
  const reasons = {};
  if (p.reasons && typeof p.reasons === "object" && !Array.isArray(p.reasons)) {
    for (const [k, v] of Object.entries(p.reasons).slice(0, 40)) { const t = plLine(v, 200); if (t && hasOwn(PLUGIN_PERMS, k)) reasons[k] = t; }
  }
  return { optional, reasons };
}
// The gallery's fields of a registry entry (all optional; an odd one is dropped, never the entry): icon and screenshots
// must be pictures listed in files (so pinned by their SHA-256 like the code), homepage https only, the rest plain text
// (shown with textContent). PLUGINS.md, "The plugin gallery".
export const PL_PIC = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
export const plPicExt = (f) => { const m = /\.([a-z]+)$/.exec(String(f)); return m && hasOwn(PL_PIC, m[1]) ? m[1] : ""; };
export function plGalleryFields(p, files) {
  const pic = (f, kinds) => typeof f === "string" && PL_FILE.test(f) && kinds.includes(plPicExt(f)) && hasOwn(files, f);
  let homepage = "";
  if (typeof p.homepage === "string" && p.homepage.length <= 200) {
    try { const u = new URL(p.homepage); if (u.protocol === "https:" && !u.username && !u.password) homepage = u.href; } catch {}
  }
  const changelog = {};
  if (p.changelog && typeof p.changelog === "object" && !Array.isArray(p.changelog)) {
    for (const [v, t] of Object.entries(p.changelog).slice(0, 20)) { const x = plLine(t, 300); if (PL_VER.test(v) && x) changelog[v] = x; }
  }
  const tags = [...new Set((Array.isArray(p.tags) ? p.tags.slice(0, 8) : []).map((t) => plLine(t, 24).toLowerCase()).filter(Boolean))];
  const shots = [...new Set((Array.isArray(p.screenshots) ? p.screenshots.slice(0, 4) : []).filter((f) => pic(f, ["svg", "png", "jpg", "jpeg", "webp"])))];
  return { icon: pic(p.icon, ["svg", "png"]) ? p.icon : "", author: plLine(p.author, 60), homepage, changelog, tags, screenshots: shots };
}
// PLUGIN_BUILTIN_REG / PLUGIN_BUILTIN from a plugin list (null: keep what's there)
function plRegUse(list) {
  if (!list) return;
  for (const k of Object.keys(PLUGIN_BUILTIN_REG)) delete PLUGIN_BUILTIN_REG[k];
  for (const [id, e] of Object.entries(list)) PLUGIN_BUILTIN_REG[id] = { scopes: e.scopes, name: e.name, cmds: e.cmds, since: e.since, version: e.version };
  PLUGIN_BUILTIN.length = 0;
  PLUGIN_BUILTIN.push(...Object.keys(PLUGIN_BUILTIN_REG));
}
// the stored list (start-up); only if it came from the source in use now
export function plRegLoad() {
  const x = store.json(PLUGIN_REGISTRY, null), src = plSource().url;
  PL.regx = x && typeof x === "object" && x.src === src && x.list && typeof x.list === "object" ? { src, at: Number(x.at) || 0, ok: x.ok !== false, err: plLine(x.err, 200), list: x.list } : { src, at: 0, ok: true, err: "", list: null };
  // (stored by this Hive, but parsed again: same checks as from the network)
  if (PL.regx.list) { try { PL.regx.list = plRegistryParse(JSON.stringify({ plugins: Object.values(PL.regx.list) })); } catch { PL.regx.list = null; } }
  plRegUse(PL.regx.list);
  return PL.regx;
}
// fetch the list again; a failure keeps the last one (and says so)
export async function plRefreshRegistry() {
  if (PL.regP) return PL.regP;
  PL.regP = (async () => {
    const src = plSource();
    if (PL.regx.src !== src.url) PL.regx = { src: src.url, at: 0, ok: true, err: "", list: null };
    try {
      if (!src.url) throw new Error(src.err);
      const list = plRegistryParse(await plFetchText(new URL("registry.json", src.url).href, PLUGIN_MAX_REGISTRY, true));
      PL.regx = { src: src.url, at: Date.now(), ok: true, err: "", list };
    } catch (e) { PL.regx = { ...PL.regx, at: Date.now(), ok: false, err: String(e.message || e).slice(0, 200) }; }
    store.set(PLUGIN_REGISTRY, JSON.stringify(PL.regx));
    plRegUse(PL.regx.list);
    return PL.regx;
  })().finally(() => { PL.regP = null; });
  return PL.regP;
}
export const plRegistryReady = () => (PL.regx.list && PL.regx.src === plSource().url ? Promise.resolve(PL.regx) : plRefreshRegistry());
// one plugin's files from the source, each checked against the list's SHA-256; throws on any difference
export async function plFetchEntry(e, src) {
  const base = new URL(e.id + "/", src);
  const get = async (f, max) => {
    if (!hasOwn(e.files, f)) throw new Error(`The plugin list has no fingerprint for ${e.id}/${f}`);
    const t = plNorm(await plFetchText(new URL(f, base).href, max, true));
    if ((await sha256hex(t)) !== e.files[f]) throw new Error(`${e.id}/${f} doesn't match the plugin list (registry.json): refused`);
    return t;
  };
  const man = plManifest(JSON.parse(await get("manifest.json", PLUGIN_MAX_MANIFEST)));
  if (man.id !== e.id || man.version !== e.version) throw new Error(`${e.id}/manifest.json says ${man.id} ${man.version}, the plugin list ${e.id} ${e.version}: refused`);
  if (JSON.stringify([...man.permissions].sort()) !== JSON.stringify([...e.permissions].sort())) throw new Error(`${e.id}: its manifest and the plugin list ask for different permissions: refused`);
  if (JSON.stringify([...plOptOf(man)].sort()) !== JSON.stringify([...(e.optional || [])].sort())) throw new Error(`${e.id}: its manifest and the plugin list ask for different optional permissions: refused`);
  const code = await get(man.entry || "plugin.js", PLUGIN_MAX_CODE);
  return { man, code, hash: await plHash(man, code), version: man.version, files: { ...e.files }, src };
}

import { sha256hex } from "../core/crypto.js";
import { plLine, plOptOf, PLUGIN_APIS, PLUGIN_PERMS } from "./plugins.js";

// ---- manifests: everything checked, nothing else kept
export function plManifest(o) {
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("The manifest isn't a JSON object");
  const id = String(o.id || "");
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) throw new Error("The manifest's id must be 2-40 characters: a-z, 0-9 and -");
  const name = plLine(o.name, 40);
  if (!name) throw new Error("The manifest has no name");
  const version = String(o.version || "");
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(version)) throw new Error("The manifest's version must look like 1.0.0");
  const api = Number(o.api);
  if (!PLUGIN_APIS.includes(api)) throw new Error(`This plugin is made for plugin API ${o.api}; this Hive has API ${PLUGIN_APIS.join(", ")}`);
  const perms = Array.isArray(o.permissions) ? o.permissions.map(String).slice(0, 30) : [];
  const known = [...new Set(perms.filter((p) => PLUGIN_PERMS[p]))];
  // (permissions, Android-style) optionalPermissions: it works without them and asks at run time; a Hive from before
  // ignores the field, so it never grants one of them (silently or otherwise). reasons: {permission: why it asks}, text.
  // ("optional": the same list in a manifest this Hive already checked and stored, e.g. the saved copy of a plugin)
  const optSrc = Array.isArray(o.optionalPermissions) ? o.optionalPermissions : Array.isArray(o.optional) ? o.optional : [];
  const optRaw = optSrc.map(String).slice(0, 30);
  const optional = [...new Set(optRaw.filter((p) => PLUGIN_PERMS[p] && !known.includes(p)))];
  const unknown = [...new Set([...perms, ...optRaw].filter((p) => !PLUGIN_PERMS[p]))].map((p) => plLine(p, 40));
  const reasons = {};
  if (o.reasons && typeof o.reasons === "object" && !Array.isArray(o.reasons)) {
    for (const [k, v] of Object.entries(o.reasons).slice(0, 40)) { const t = plLine(v, 200); if (t && (known.includes(k) || optional.includes(k))) reasons[k] = t; }
  }
  const entry = o.entry == null ? "" : String(o.entry);
  if (entry && !/^(?!.*\.\.)(?!\/)[\w\-./]{1,100}\.js$/.test(entry)) throw new Error("The manifest's entry must be a relative path to a .js file");
  return { id, name, version, api, permissions: known, optional, reasons, unknown, entry,
    description: plLine(o.description, 300), author: plLine(o.author, 60), homepage: /^https:\/\/[^\s]{1,200}$/.test(String(o.homepage || "")) ? String(o.homepage) : "" };
}
// the fingerprint shown at install: SHA-256 over the checked manifest and the exact code (optional permissions and
// reasons only when a manifest has them, so every fingerprint from before stays the same)
export const plHash = (man, code) => {
  const opt = plOptOf(man), why = man.reasons && typeof man.reasons === "object" ? man.reasons : {};
  const x = [man.id, man.name, man.version, man.api, man.permissions, man.entry, man.description, man.author];
  if (opt.length || Object.keys(why).length) x.push(opt, Object.keys(why).sort().map((k) => [k, why[k]]));
  return sha256hex(JSON.stringify(x) + "\n" + code);
};
export const plFp = (h) => String(h || "").slice(0, 32).replace(/(.{4})/g, "$1 ").trim();

// what didn't work and why, already in words for people (fbText leaves them as they are; nothing for the console)
export const plFail = (text) => Object.assign(new Error(text), { plain: true, quiet: true });
export async function plFetchText(url, max, ours = false) {
  let res;
  // Hive's own files (the sandbox page, plugins hosted with Hive): the browser's cache, checked with the site each
  // time (a Hive update shows at once); anything else: never from a cache
  try { res = await fetch(url, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: ours ? "no-cache" : "no-store" }); }
  catch { throw new Error(ours ? "No connection to the plugin site" : "Couldn't download it. Hive's security policy only lets it download from this site and cdn.jsdelivr.net (files from GitHub and npm), and only over https"); }
  if (!res.ok) throw new Error(ours ? `The plugin site has a problem (HTTP ${res.status})` : `Couldn't download it (HTTP ${res.status})`);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > max) throw new Error("Too big for a plugin");
  const t = await res.text();
  if (t.length > max) throw new Error("Too big for a plugin");
  return t;
}

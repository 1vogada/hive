import { enc } from "../shared/basics.js";
import { hex, store } from "../core/helpers.js";
import { sha256hex } from "../core/crypto.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { PL, plLine, PLUGIN_BUILTIN_REG, PLUGIN_MAX_CODE, PLUGIN_MAX_MANIFEST, PLUGIN_SANDBOX } from "./plugins.js";
import { plFetchText, plHash, plManifest } from "./manifests.js";
import {
  hasOwn, PL_FILE, PL_PIC, plFetchEntry, plNorm, plPicExt, plRegistryReady, plSameFiles, plSourceCheck, PLUGIN_CODE,
} from "./source.js";

// ---- the gallery's pictures (a plugin's icon and screenshots): pinned by SHA-256 in the plugin list like the code,
// checked here byte by byte, then shown only as <img> from a URL made by Hive (blob:, or data: for an SVG). Never inline
// SVG markup, never the site's own URL or Content-Type: an SVG in an <img> runs no script and loads nothing, and the
// type comes from the checked file kind. Anything off (hash, size, kind) → refused, and the card shows Hive's plain puzzle icon.
export const PLUGIN_MAX_ICON = 64 * 1024, PLUGIN_MAX_SHOT = 512 * 1024;
export const PL_MAGIC = { png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff] };
// bytes of path → a Blob of its own kind, or throws (too big, not that kind of file, SHA-256 not the list's)
export async function plAssetCheck(path, bytes, hash, max = PLUGIN_MAX_ICON) {
  const ext = plPicExt(path), b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (!ext) throw new Error(`${path}: not a picture Hive shows`);
  if (b.length > max) throw new Error(`${path} is too big (${Math.ceil(b.length / 1024)} KB, at most ${Math.round(max / 1024)} KB): refused`);
  if (!/^[0-9a-f]{64}$/.test(String(hash || ""))) throw new Error(`The plugin list has no fingerprint for ${path}`);
  let data = b;
  if (ext === "svg") {
    let t;
    try { t = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { throw new Error(`${path} isn't an SVG (not text): refused`); }
    t = plNorm(t.replace(/^\ufeff/, ""));
    if (/<!DOCTYPE|<!ENTITY/i.test(t)) throw new Error(`${path} has a DOCTYPE or entities: refused`);
    // character references (&#106;) could spell out what the checks below look for: an icon needs none
    if (/&#/.test(t)) throw new Error(`${path} has character references: refused`);
    if (!/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t)) throw new Error(`${path} isn't an SVG: refused`);
    // a picture, not a page: no scripts (with or without a namespace prefix: <s:script>), event handlers, embedded
    // HTML, XHTML elements or script links, also when spaces or line breaks split them (a URL drops those). It's
    // shown from a data: URL (plAsset), which has no origin even when opened in a tab; this keeps it a picture anyway.
    if (/<(?:[\w.-]+:)?(?:script|foreignObject|iframe|embed|object|handler|listener|meta|link|base)[\s/>]|\son[a-z]+\s*=|<\?xml-stylesheet|xhtml/i.test(t)
      || /javascript:|vbscript:|data:text\/html/i.test(t.replace(/\s+/g, ""))) throw new Error(`${path} has scripts or embedded pages: refused`);
    data = enc.encode(t);
  } else {
    const ok = ext === "webp" ? String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP"
      : PL_MAGIC[ext].every((x, i) => b[i] === x);
    if (!ok) throw new Error(`${path} isn't a .${ext} file: refused`);
  }
  if (hex(await crypto.subtle.digest("SHA-256", data)) !== hash) throw new Error(`${path} doesn't match the plugin list (registry.json): refused`);
  return new Blob([data], { type: PL_PIC[ext] });
}
async function plFetchBytes(url, max) {
  let res;
  try { res = await fetch(url, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-cache" }); }
  catch { throw new Error("Couldn't download it"); }
  if (!res.ok) throw new Error(`Couldn't download it (HTTP ${res.status})`);
  if (Number(res.headers.get("content-length") || 0) > max) throw new Error(`Too big (at most ${Math.round(max / 1024)} KB): refused`);
  const b = new Uint8Array(await res.arrayBuffer());
  if (b.length > max) throw new Error(`Too big (at most ${Math.round(max / 1024)} KB): refused`);
  return b;
}
// a picture of registry entry e from the plugin source, checked → a blob: URL (cached per file and hash for the page's
// life; a few KB each). Rejects with the reason.
const PL_ASSETS = new Map();
export function plAsset(e, path, { max = PLUGIN_MAX_ICON, src = PL.regx.src } = {}) {
  const hash = e && e.files && hasOwn(e.files, path) ? e.files[path] : "";
  const key = [src, e && e.id, path, hash, max].join("|");
  if (PL_ASSETS.has(key)) return PL_ASSETS.get(key);
  const p = (async () => {
    if (!src || !e || !PL_FILE.test(path)) throw new Error("No plugin source");
    if (!hash) throw new Error(`The plugin list has no fingerprint for ${e.id}/${path}`);
    const url = new URL(path, new URL(e.id + "/", plSourceCheck(src)));
    const blob = await plAssetCheck(path, await plFetchBytes(url.href, max), hash, max);
    // an SVG as a data: URL, never blob:: a blob: SVG opened in its own tab ("Open image in new tab") is a document
    // of Hive's origin, a data: one has none. Pictures (PNG, JPEG, WebP) can't run anything, they stay blobs.
    if (blob.type === PL_PIC.svg) return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(await blob.text());
    return URL.createObjectURL(blob);
  })();
  PL_ASSETS.set(key, p);
  p.catch(() => PL_ASSETS.delete(key)); // (a refused one is tried again next time)
  return p;
}
// a plugin's icon: Hive's puzzle icon at once, replaced by the checked picture when there is one
export function plIconEl(e) {
  const box = mkEl("span", { class: "pl-gicon", "aria-hidden": "true" }, icon("puzzle"));
  if (e && e.icon) plAsset(e, e.icon).then((url) => {
    const img = mkEl("img", { alt: "", src: url, draggable: "false", decoding: "async", referrerpolicy: "no-referrer" });
    box.textContent = "";
    box.classList.add("pic");
    box.append(img);
  }, (err) => { box.title = "Icon not shown: " + plLine(err.message || err, 160); });
  return box;
}
// the plugin list's entry for a plugin hosted with Hive (for its icon on the Settings cards), or null
export const plRegEntry = (id) => (PL.regx.list && hasOwn(PL.regx.list, id) ? PL.regx.list[id] : null);
// the last verified code of id on this device, checked again (or null)
async function plCodeCached(id) {
  const c = store.json(PLUGIN_CODE + id, null);
  if (!c || typeof c !== "object" || typeof c.code !== "string" || !c.files) return null;
  try {
    const man = plManifest(c.man);
    if (man.id !== id || (await sha256hex(plNorm(c.code))) !== c.files[man.entry || "plugin.js"]) return null;
    return { man, code: plNorm(c.code), hash: await plHash(man, plNorm(c.code)), version: man.version, files: c.files, src: c.src };
  } catch { return null; }
}
// a plugin hosted with Hive: its current version from the plugin source (verified), else the last verified copy on
// this device (marked stale: the site couldn't be reached), else {err}. Once per page load or check, when something
// needs it (a user plugin that's on, Settings → Plugins, a server that uses it).
export function plLoadBuiltin(id) {
  if (!hasOwn(PLUGIN_BUILTIN_REG, id)) return Promise.resolve(PL.built.get(id) || null); // (demo tests preset theirs)
  if (PL.loading.has(id)) return PL.loading.get(id);
  const p = (async () => {
    const cached = await plCodeCached(id);
    try {
      const x = await plRegistryReady(), e = x.list && hasOwn(x.list, id) ? x.list[id] : null;
      if (!e) throw new Error(x.ok ? "it isn't on the plugin site's list" : x.err);
      let out = cached && cached.version === e.version && plSameFiles(cached.files, e.files) && cached.src === x.src ? cached : null;
      if (!out) {
        out = await plFetchEntry(e, x.src);
        store.set(PLUGIN_CODE + id, JSON.stringify({ man: out.man, code: out.code, files: out.files, src: out.src }));
      }
      PL.built.set(id, out);
      return out;
    } catch (err) {
      console.warn("plugin", id, err);
      const why = String(err.message || err);
      if (cached) { const out = { ...cached, stale: why }; PL.built.set(id, out); return out; } // offline: the last verified code
      PL.built.set(id, { err: why });
      return null;
    }
  })();
  PL.loading.set(id, p);
  return p;
}
// forget what was loaded for id (a check found a new list): the next use loads it again
export function plForgetBuilt(id) { PL.built.delete(id); PL.loading.delete(id); }
// a page shows plugins that aren't on this device yet: they are loaded (their name, icon and "is there an update" come with
// it), then draw() draws it again. Only when one did come in: a page asks for them each time it is drawn, so one that never
// comes (it left the plugin list) would have it load and draw for ever
export function plLoadMissing(ids, draw) {
  const missing = [...new Set(ids)].filter((id) => hasOwn(PLUGIN_BUILTIN_REG, id) && !PL.built.has(id));
  if (missing.length) Promise.all(missing.map(plLoadBuiltin)).then(() => { if (missing.some((id) => PL.built.has(id))) draw(); });
}
// one of mine that was on the plugin list once and isn't any more: what I have stays, nothing new comes
export const plGone = (rec) => rec.src === "builtin" && !!PL.regx.list && !hasOwn(PL.regx.list, rec.id);
// loaded because someone asked for it: what failed before (no connection then) is tried again
export function plLoadAsked(id) { const b = PL.built.get(id); if (b && !b.man) plForgetBuilt(id); return b && b.man ? Promise.resolve(b) : plLoadBuiltin(id); }
export const plLoadWhy = (id) => { const b = PL.built.get(id); return `${plName(id)} couldn't be loaded${b && b.err ? ": " + b.err : ""}`; };
// the sandbox page, fetched once when the first plugin starts
export function plSandbox() {
  if (!PL.sandboxP) PL.sandboxP = plFetchText(new URL(PLUGIN_SANDBOX, location.href).href, 64 * 1024, true)
    .then((t) => { PL.sandbox = t; return t; }, (e) => { console.warn("plugins: no sandbox page", e); PL.sandboxErr = String(e.message || e); throw e; });
  return PL.sandboxP;
}
export const plName = (id) => { const b = PL.built.get(id); return (b && b.man && b.man.name) || (Object.prototype.hasOwnProperty.call(PLUGIN_BUILTIN_REG, id) ? PLUGIN_BUILTIN_REG[id].name : id); };
// a plugin from a link to its manifest: https only; the code from the same site, next to it
export async function plFromUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new Error("That isn't a link"); }
  if (u.protocol !== "https:" && u.origin !== location.origin) throw new Error("Only https:// links");
  if (u.username || u.password) throw new Error("Links with a user name or password aren't allowed");
  const man = plManifest(JSON.parse(await plFetchText(u.href, PLUGIN_MAX_MANIFEST)));
  if (!man.entry) throw new Error("The manifest has no entry (the plugin's .js file)");
  const e = new URL(man.entry, u);
  if (e.origin !== u.origin) throw new Error("The plugin's code must come from the same site as its manifest");
  const code = await plFetchText(e.href, PLUGIN_MAX_CODE);
  return { man, code, hash: await plHash(man, code), src: "url", url: u.href };
}
// a plugin from a file: one JSON bundle {manifest: {...}, code: "..."} (PLUGINS.md)
export async function plFromFile(file) {
  if (!file || file.size > PLUGIN_MAX_CODE + PLUGIN_MAX_MANIFEST) throw new Error("Too big for a plugin");
  let o;
  try { o = JSON.parse(await file.text()); } catch { throw new Error("That file isn't a Hive plugin bundle (JSON)"); }
  if (!o || typeof o !== "object" || typeof o.code !== "string") throw new Error("The bundle needs a manifest and the code as a string");
  if (o.code.length > PLUGIN_MAX_CODE) throw new Error("Too big for a plugin");
  const man = plManifest(o.manifest);
  return { man, code: o.code, hash: await plHash(man, o.code), src: "file", file: plLine(file.name, 80) };
}

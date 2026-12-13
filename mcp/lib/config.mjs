import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { clean } from "../../src/shared/basics.js";
import { fail, secretFrom } from "./core.mjs";

// ---------- config ----------
const here = dirname(fileURLToPath(import.meta.url)); // mcp/lib
export function readJsonFile(path) {
  if (!existsSync(path)) return null;
  let conf;
  // no e.message: newer Node quotes part of the file in it, and the file holds the private key
  try { conf = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, "")); }
  catch { fail(`The config file ${path} is not valid JSON. Fix it or delete it.`); }
  if (!conf || typeof conf !== "object" || Array.isArray(conf)) fail(`The config file ${path} must hold a JSON object.`);
  return conf;
}
export const configPath = () => process.env.HIVE_MCP_CONFIG || join(homedir(), ".hive-mcp.json");
// hive_get_attachment's save_to: where files go, and the one kind of name it takes
export const downloadsDir = () => process.env.HIVE_MCP_DOWNLOADS || join(homedir(), "Downloads", "hive-mcp");
export function saveName(raw) {
  const n = String(raw ?? "").trim();
  if (!n || n.length > 120 || /[\/\\:\0-\x1f<>"|?*]/.test(n) || /^\.|\.$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n))
    fail("save_to must be a plain file name like report.pdf (no folders, no leading dot); it's saved in " + downloadsDir() + ".");
  return n;
}
export function readConfig() {
  const path = configPath();
  const conf = readJsonFile(path);
  return conf ? { path, conf } : { path, conf: {}, missing: true };
}
// owner-only (0600) on Unix; on Windows Node can only set the read-only bit, so the file is as private
// as the folder it is in (the user profile, which only the user and administrators can read)
export function writeConfig(path, conf) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + process.pid;
  writeFileSync(tmp, JSON.stringify(conf, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
  try { chmodSync(path, 0o600); } catch {}
}
function supabaseSettings(conf) {
  let url = process.env.HIVE_SUPABASE_URL || conf.supabaseUrl;
  let key = process.env.HIVE_SUPABASE_KEY || conf.supabaseKey || conf.supabaseAnonKey;
  if (!url || !key) {
    try {
      const js = readFileSync(join(here, "..", "..", "config.js"), "utf8");
      url ||= js.match(/supabaseUrl:\s*["']([^"']+)["']/)?.[1];
      key ||= js.match(/supabaseAnonKey:\s*["']([^"']+)["']/)?.[1];
    } catch {}
  }
  if (!url || !key) fail("No Supabase URL/key found. Set HIVE_SUPABASE_URL and HIVE_SUPABASE_KEY, or put supabaseUrl/supabaseKey in " + configPath() + ".");
  return { url: String(url).replace(/\/+$/, ""), key: String(key) };
}
export function serverEntries(conf) {
  const list = Array.isArray(conf.servers) ? conf.servers : [];
  const out = [], bad = [];
  list.forEach((e, i) => {
    const text = typeof e === "string" ? e : e && (e.invite || e.secret || e.link);
    const secret = secretFrom(text);
    if (secret) { if (!out.includes(secret)) out.push(secret); } else bad.push(i + 1);
  });
  return { secrets: out, bad };
}
export function context() {
  const { path, conf } = readConfig();
  const notice = conf.resetNotice && typeof conf.resetNotice === "object" && Number.isInteger(conf.resetNotice.epoch) ? conf.resetNotice : null;
  return { path, conf, sb: supabaseSettings(conf), name: clean(conf.name, 30) || "Claude", ...serverEntries(conf), resetNotice: notice };
}

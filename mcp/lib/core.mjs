import { plText } from "../../src/shared/basics.js";

// ---------- basics: this server's own limits, logging and errors (the app's limits and clean(): src/shared/basics.js) ----------
export const subtle = globalThis.crypto.subtle;

export const MAX_IMAGE = 5 * 1024 * 1024;
export const MAX_TEXT = 256 * 1024;
// Without a live Realtime subscription for a server (a process that never waited there, or the socket is down), a tool
// call reads its settings log again when the copy is older than this (tool calls only, never on a timer). With one,
// the log follows Realtime events and is never read again while nothing changes. HIVE_MCP_META_FRESH_MS changes it
// (technical; the tests use 2 s).
export const META_FRESH_MS = Math.max(1000, Number(process.env.HIVE_MCP_META_FRESH_MS) || 15000);
export const FETCH_TIMEOUT = 20000;

export const log = (...a) => console.error("[hive-mcp]", ...a);
export class UserError extends Error {}
export const fail = (msg) => { throw new UserError(msg); };
// a tool's answer without what nobody sees in the app (plText): a message, a name or a file could carry words that only Claude reads
export const asSeen = (v) => (typeof v === "string" ? plText(v) : Array.isArray(v) ? v.map(asSeen) : v && typeof v === "object" && v.type !== "image" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, asSeen(x)])) : v);
export const nameKey = (n) => plText(n).trim().toLowerCase(); // (for looking something up by the name that a tool gave)

// ---------- helpers (same behaviour as app.js) ----------
export const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
export function unb64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("bad base64url");
  return new Uint8Array(Buffer.from(str.replace(/=+$/, ""), "base64url"));
}
export const hex = (buf) => Buffer.from(buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf).toString("hex");

// "https://…/#secret" or a bare secret -> canonical base64url secret, or null
export function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = (s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s).replace(/=+$/, "");
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}

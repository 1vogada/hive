// ---------- basics: text, limits, logging and errors ----------
export const enc = new TextEncoder();
export const dec = new TextDecoder();
export const subtle = globalThis.crypto.subtle;

// same limits and constants as app.js
export const PLAIN_IV = "plaintext";
export const MAX_LEN = 2000;
// Send long messages: up to LONG_MAX for senders with that permission (textLimit), else MAX_LEN, like the app.
export const LONG_MAX = 10000;
export const CT_MAX = 12000;          // the database's limit on a row's ct; longer messages are compressed first
export const ZIP_OUT_MAX = 256 * 1024; // a compressed row never inflates past this (no zip bombs)
export const MAX_FILES = 10;
export const MAX_FILE = 10 * 1024 * 1024;
export const BUCKET = "hive";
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

// ---------- helpers (same behaviour as app.js) ----------
export const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
export function unb64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("bad base64url");
  return new Uint8Array(Buffer.from(str.replace(/=+$/, ""), "base64url"));
}
export const hex = (buf) => Buffer.from(buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf).toString("hex");
export const clean = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const channelSlug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9\-_ ]/g, "").replace(/ /g, "-") || "channel";

// "https://…/#secret" or a bare secret -> canonical base64url secret, or null
export function secretFrom(text) {
  const s = String(text || "").trim();
  const frag = (s.includes("#") ? s.slice(s.lastIndexOf("#") + 1) : s).replace(/=+$/, "");
  try { return unb64u(frag).length === 32 ? frag : null; } catch { return null; }
}

// ---------- emoji (same checks as oneEmoji in app.js) ----------
const EMOJI_TEST = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
const ONE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function normEmoji(e) {
  const cps = [...e];
  return cps.length === 2 && cps[1] === "️" && /\p{Emoji_Presentation}/u.test(cps[0]) ? cps[0] : e;
}
export function oneEmoji(e) {
  if (typeof e !== "string" || !e || e.length > 32 || !ONE_EMOJI.test(e) || !EMOJI_TEST.test(e)) return null;
  let n = 0;
  for (const _ of graphemes.segment(e)) if (++n > 1) return null;
  return normEmoji(e);
}

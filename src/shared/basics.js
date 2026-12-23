// ---------- shared rules: basics ----------
// src/shared/ is the code the app and the MCP server (mcp/lib/) both run, one copy for both: app.js gets these modules
// like any other, and Node imports them as they are. So nothing in here touches the page or the app's state, and a
// module uses only the ones before it (tools/check.mjs holds them to that; src/README.md "src/shared/").
// This one: the limits every Hive app enforces, the id format, clean().
export const enc = new TextEncoder();
export const dec = new TextDecoder();
export const MAX_LEN = 2000;
export const LONG_MAX = 10000;     // with Send long messages, and in DMs (see long messages)
export const CT_MAX = 12000;       // the database's limit on a row's ct (setup.sql); longer rows are compressed first
// Message sizes: everything in a sealed channel (messages, edits, reactions, votes) is padded before it is
// sealed, up to the next of these sizes in bytes, so the database can't tell a "yes" from a paragraph. Spaces around JSON
// mean nothing, so every Hive reads a padded row, older ones too. The last step is the most that fits in CT_MAX.
export const PAD_STEPS = [1024, 2048, 4096, 8984];
export const padTo = (n) => PAD_STEPS.find((x) => x >= n) || n;
export function padBytes(json) { // JSON bytes, spaces after them
  const n = padTo(json.length);
  if (n === json.length) return json;
  const out = new Uint8Array(n).fill(32);
  out.set(json);
  return out;
}
// the same for a compressed row, [0x00] + deflate-raw: nothing may come after deflated data, so the spaces go in front,
// in a stored block (5 bytes: not the last one, its length, the length's complement)
export function padZip(z) {
  const n = padTo(z.length + 6), fill = n - z.length - 6;
  if (n > PAD_STEPS.at(-1)) { const out = new Uint8Array(z.length + 1); out.set(z, 1); return out; }
  const out = new Uint8Array(n);
  out.set([0, 0, fill & 255, fill >> 8, ~fill & 255, (~fill >> 8) & 255]);
  out.fill(32, 6, 6 + fill);
  out.set(z, 6 + fill);
  return out;
}
export const PLAIN_IV = "plaintext";
export const MAX_FILE = 10 * 1024 * 1024;
export const MAX_FILES = 10;
export const BUCKET = "hive";
// inflating a compressed row stops at this many bytes, so a small row can't blow up into a huge one (a zip bomb)
export const ZIP_OUT_MAX = 256 * 1024;
// a member's id: 22 base64url characters (uidOf)
export const UID_RE = /^[A-Za-z0-9_-]{22}$/;
// (bidi overrides and isolates out: "invoice\u202Efdp.exe" showed as "invoiceexe.pdf", names could run backwards)
export function clean(s, max) { return String(s ?? "").replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim().slice(0, max); }
// the same where nothing may stop: a changed app can send something that can't be made into text ({toString: null}); that is ""
export const cleanAny = (s, max) => { try { return clean(s, max); } catch { return ""; } };
// a channel's name as every Hive writes it: small letters of any alphabet, digits, - and _; a space or a dash of any kind becomes
// a dash (also the dot between two Tibetan syllables), signs go. Two names that look the same are the same: ＡＢＣ and 𝓪𝓫𝓬 are abc,
// and what can't be seen goes, like a box around a letter. At most 5 marks on a letter (Burmese needs them), or a name would reach
// into the lines around it. On a name that went through it, it changes nothing.
// none: what comes out when nothing is left. "" where a name is looked up or compared, or "🎉" would find #channel
export function channelSlug(s, none = "channel") {
  const t = clean(s, 400).replace(/[\p{DI}\p{Me}]/gu, "").normalize("NFKC").toLowerCase().normalize("NFKC").replace(/[\p{Pd}\u2212\u0F0B]/gu, "-")
    .replace(/[^\p{L}\p{M}\p{N}\-_ ]/gu, "").replace(/(^|[-_ ])\p{M}+/gu, "$1").replace(/i\u0307+/g, "i").normalize("NFC").replace(/(\p{M}{5})\p{M}+/gu, "$1");
  return [...clean(t, 400)].slice(0, 40).join("").trim().replace(/ /g, "-") || none;
}

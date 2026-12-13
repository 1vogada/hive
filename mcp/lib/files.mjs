import { clean, dec, MAX_FILES, MAX_TEXT } from "./core.mjs";

// ---------- files ----------
export function cleanFiles(list, plain, serverId) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, MAX_FILES)) {
    if (!f || typeof f.p !== "string" || !f.p.startsWith(serverId + "/") || !/^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/.test(f.p)) continue;
    if (!plain && (typeof f.iv !== "string" || f.iv.length > 40)) continue; // (e<n>: or c<v>.<channel>: in front in protected servers)
    out.push({
      p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
      type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
      size: Number.isFinite(f.size) ? f.size : 0,
      w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
    });
  }
  return out;
}
// view-once attachments (app.js "view-once attachments"): {k:"msg", vf: [file meta]}. Never downloaded or decrypted
// here; a message keeps only what kind each one is ("photo" | "video" | "file"). Opened rows {k:"seen", ids, o: 1}
// say who opened one; it is gone VOF_GRACE after every member who can see the channel (bots aside) opened it, at the
// latest VOF_MAX after it was sent.
export const VOF_GRACE = 30, VOF_MAX = 7 * 86400;
const VOF_VIDEO = /^video\/|\.(mp4|m4v|webm|mov|ogv)$/i;
export const vofKinds = (list) => list.map((f) => (/^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(f.type) ? "photo" : VOF_VIDEO.test(f.type) || VOF_VIDEO.test(f.name) ? "video" : "file"));
export function vofText(kinds) {
  const n = kinds.length, one = kinds.every((k) => k === kinds[0]) ? kinds[0] : "file";
  return "view-once " + (n === 1 ? one : n + " " + one + "s");
}
export const anyFiles = (p) => (Array.isArray(p.f) && p.f.length > 0) || (Array.isArray(p.vf) && p.vf.length > 0);
// what the bytes really are (the type in a message is whatever the sender claimed)
export function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 6 && dec.decode(b.subarray(0, 4)) === "GIF8") return "image/gif";
  if (b.length > 12 && dec.decode(b.subarray(0, 4)) === "RIFF" && dec.decode(b.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rb|php|java|kt|c|h|cpp|hpp|cs|go|rs|sh|ps1|bat|sql|ya?ml|toml|ini|cfg|conf|log|env|svg)$/i;
export function looksText(f, bytes) {
  const typed = /^text\//.test(f.type) || /(json|xml|javascript|csv|yaml|sql|x-sh)/.test(f.type) || TEXT_EXT.test(f.name);
  if (!typed && f.type && f.type !== "application/octet-stream") return false;
  const head = bytes.subarray(0, 4096);
  if (head.includes(0)) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, MAX_TEXT))); } catch (e) {
    // a multi-byte character cut at the boundary is fine
    if (bytes.length <= MAX_TEXT) return false;
  }
  return true;
}

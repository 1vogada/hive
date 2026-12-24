import { dec, MAX_FILES } from "../../src/shared/basics.js";
import { cleanFile } from "../../src/shared/messages.js";
import { MAX_TEXT } from "./core.mjs";

// ---------- files ----------
export const cleanFiles = (list, plain, serverId) => (Array.isArray(list) ? list.slice(0, MAX_FILES).map((f) => cleanFile(f, plain, serverId)).filter(Boolean) : []);
// a file's type for a tool's answer: one that there is. The type is any text its sender likes, and no app shows it
const TYPES = /^(?:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml|heic|heif|tiff)|video\/(?:mp4|webm|ogg|quicktime|x-matroska|x-msvideo|mpeg)|audio\/(?:mpeg|mp4|x-m4a|aac|ogg|webm|wav|x-wav|flac|opus)|text\/(?:plain|csv|html|css|markdown|xml|javascript|x-python|x-log|calendar)|application\/(?:pdf|json|xml|zip|gzip|x-tar|x-7z-compressed|vnd\.rar|x-rar-compressed|x-zip-compressed|javascript|x-javascript|x-yaml|yaml|sql|x-sh|rtf|epub\+zip|msword|vnd\.ms-(?:excel|powerpoint)|vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)))(?:; ?(?:charset=[a-z0-9-]{1,12}|codecs="?[a-z0-9.,]{1,24}"?))?$/;
export const fileType = (f) => (TYPES.test(f.type) ? f.type : "application/octet-stream");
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

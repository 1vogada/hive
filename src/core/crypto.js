import { dec, enc, LONG_MAX, padBytes, padZip, ZIP_OUT_MAX } from "../shared/basics.js";
import { b64u, hex, unb64u } from "./helpers.js";

// ---------- crypto ----------
export async function deriveServer(secret) {
  const raw = unb64u(secret);
  if (raw.length !== 32) throw new Error("bad secret");
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey", "deriveBits"]);
  const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const bits = async (info) => hex(await crypto.subtle.deriveBits(hk(info), ikm, 256));
  const aes = (info) => crypto.subtle.deriveKey(hk(info), ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // protected servers (see "protected servers"): proof -> pid = sha256(proof) is the server's id in
  // the database once it is protected; kx seals the key events; wt0 is the write token while the
  // server key is still version 0; the knock room/token let an old member ask for the key
  const proof = await bits("hive/server-proof/v2");
  return {
    key: await aes("hive/aes-gcm/v1"),
    id: await bits("hive/server/v1"),
    metaRoom: await bits("hive/meta/v1"),
    roomFor: (channelId) => bits("hive/channel/v1/" + channelId),
    proof, pid: await sha256hex(proof),
    kx: await aes("hive/keys/v1"),
    wt0: await bits("hive/write/v2/e0"),
    knockRoom: await bits("hive/knock/room/v1"),
    knockToken: await bits("hive/knock/write/v1"),
  };
}
// sha256 of a text (a token, a proof) as 64 hex characters: what the database compares against
export async function sha256hex(text) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(text))); }
// HKDF-SHA256 over 32 raw bytes (a key, an invite secret)
export async function hkdfRaw(raw, info) {
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, ikm, 256));
}
export const hkdfHex = async (raw, info) => hex(await hkdfRaw(raw, info));
export const aesKey = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
// zip: [0x00] + deflate-raw(JSON) instead of the JSON (long messages, see rowFor); 0x00 never starts JSON,
// so unseal tells them apart, and old versions just can't parse it (they skip the row)
// pad: hide its size (padBytes)
export async function seal(key, aad, obj, zip = false, pad = false) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let pt = enc.encode(JSON.stringify(obj));
  if (zip) { const z = await deflateRaw(pt); if (pad) pt = padZip(z); else { pt = new Uint8Array(z.length + 1); pt.set(z, 1); } }
  else if (pad) pt = padBytes(pt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, pt);
  return { iv: b64u(iv), ct: b64u(new Uint8Array(ct)) };
}
export async function unseal(key, aad, iv, ct) {
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode(aad) }, key, unb64u(ct)));
  return JSON.parse(dec.decode(pt[0] === 0 ? await inflateRaw(pt.subarray(1)) : pt));
}

// --- long messages: a row whose ct would be over CT_MAX is deflated first (see rowFor). Inflating stops
// at ZIP_OUT_MAX bytes, so a small row can't blow up into a huge one (a zip bomb).
export const CAN_ZIP = (() => { try { new CompressionStream("deflate-raw"); new DecompressionStream("deflate-raw"); return true; } catch { return false; } })();
export async function deflateRaw(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
}
async function inflateRaw(bytes, max = ZIP_OUT_MAX) {
  const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > max) { rd.cancel().catch(() => {}); throw new Error("too big once inflated"); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// a plain row's compressed text ({t: {z: b64u deflate-raw}}) back to a string, before the signature check
// (the signature covers the text itself). Anything that doesn't inflate becomes "" (and fails the check).
export async function plainUnzip(p) {
  if (p && p.t && typeof p.t === "object" && typeof p.t.z === "string") {
    try { p.t = dec.decode(await inflateRaw(unb64u(p.t.z), LONG_MAX * 4)); } catch { p.t = ""; }
  }
  return p;
}

import { deflateRawSync, inflateRawSync } from "node:zlib";
import { b64u, dec, enc, hex, LONG_MAX, subtle, unb64u, ZIP_OUT_MAX } from "./core.mjs";

// ---------- crypto (mirrors deriveServer / seal / unseal in app.js) ----------
// protected servers (app.js, "protected servers"): proof -> pid = sha256(proof) is the server's id in the
// database once it is protected; kx seals the key events; wt0 is the write token while the server key is
// still version 0; the knock room/token let an old member ask for the key
export async function deriveServer(secret) {
  const raw = unb64u(secret);
  if (raw.length !== 32) throw new Error("bad secret");
  const ikm = await subtle.importKey("raw", raw, "HKDF", false, ["deriveKey", "deriveBits"]);
  const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) });
  const bits = async (info) => hex(await subtle.deriveBits(hk(info), ikm, 256));
  const aes = (info) => subtle.deriveKey(hk(info), ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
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
export async function sha256hex(text) { return hex(await subtle.digest("SHA-256", enc.encode(text))); }
// HKDF-SHA256 over 32 raw bytes (a key, an invite secret)
export async function hkdfRaw(raw, info) {
  const ikm = await subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, ikm, 256));
}
export const hkdfHex = async (raw, info) => hex(await hkdfRaw(raw, info));
export const aesKey = (raw) => subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
// invites <page>#i.<I> (createInvite / joinInvite in app.js)
export async function inviteKeys(raw) {
  const open = await hkdfHex(raw, "hive/invite/open/v1");
  return { open, id: await sha256hex(open), key: await aesKey(await hkdfRaw(raw, "hive/invite/key/v1")), revoke: await hkdfHex(raw, "hive/invite/revoke/v1") };
}
export async function lobbyKeys(raw) {
  return { room: await hkdfHex(raw, "hive/lobby/room/v1"), key: await aesKey(await hkdfRaw(raw, "hive/lobby/key/v1")), token: await hkdfHex(raw, "hive/lobby/write/v1") };
}
export function inviteFrom(text) {
  const t = String(text || "").trim(), at = t.lastIndexOf("#i.");
  const I = at >= 0 ? t.slice(at + 3) : t.startsWith("i.") ? t.slice(2) : "";
  try { return unb64u(I).length === 32 ? I : null; } catch { return null; }
}
// what a server key version / a channel key hashes to (the key events commit to it)
export const skidOf = (b64) => sha256hex("hive/srvkey|" + b64);
export const kidOf = async (b64) => (await sha256hex("hive/chankey|" + b64)).slice(0, 16);
// a row's key layer from its iv: "x:" key events (kx), "c<v>[.<channel>]:" a private channel's key,
// "e<n>:" server key version n, else version 0 (the secret's key)
export function layerOf(iv) {
  const t = String(iv || "");
  if (t.startsWith("x:")) return { L: "x", iv: t.slice(2) };
  const c = /^c(\d{1,6})(?:\.([A-Za-z0-9_-]{4,40}))?:(.+)$/.exec(t);
  if (c) return { L: "c", cv: Number(c[1]), ch: c[2] || null, iv: c[3] };
  const m = /^e(\d{1,6}):(.+)$/.exec(t);
  return m ? { L: Number(m[1]), iv: m[2] } : { L: 0, iv: t };
}
// unwrapping what someone wrapped to my ECDH key (ECDH P-256 + HKDF + AES-GCM, wrapKeyFor in app.js)
export const ECDH = { name: "ECDH", namedCurve: "P-256" };
async function wrapKeyFor(priv, pubB64, u, ctx) {
  const pub = await subtle.importKey("raw", unb64u(pubB64), ECDH, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  return aesKey(await hkdfRaw(shared, "hive/wrap/v1|" + ctx + "|" + u));
}
export async function unwrapFrom(who, ctx, epk, w) {
  if (!who.epriv || typeof epk !== "string" || !w || typeof w.iv !== "string" || typeof w.ct !== "string") return null;
  try { return await unseal(await wrapKeyFor(who.epriv, epk, w.u, ctx), "hive/wrap|" + ctx + "|" + w.u, w.iv, w.ct); } catch { return null; }
}
// zip: [0x00] + deflate-raw(JSON) instead of the JSON (long messages; 0x00 never starts JSON)
export async function seal(key, aad, obj, zip = false) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  let pt = enc.encode(JSON.stringify(obj));
  if (zip) { const z = deflateRawSync(pt); pt = new Uint8Array(z.length + 1); pt.set(z, 1); }
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, pt);
  return { iv: b64u(iv), ct: b64u(new Uint8Array(ct)) };
}
export async function unseal(key, aad, iv, ct) {
  const pt = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode(aad) }, key, unb64u(ct)));
  return JSON.parse(dec.decode(pt[0] === 0 ? inflateRawSync(pt.subarray(1), { maxOutputLength: ZIP_OUT_MAX }) : pt));
}
// a plain row's compressed text ({t: {z}}) back to a string, before its signature is checked
export function plainUnzip(p) {
  if (p && p.t && typeof p.t === "object" && typeof p.t.z === "string") {
    try { p.t = dec.decode(inflateRawSync(unb64u(p.t.z), { maxOutputLength: LONG_MAX * 4 })); } catch { p.t = ""; }
  }
  return p;
}
export async function decryptFile(key, path, iv, bytes) {
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: enc.encode("file:" + path) }, key, bytes));
}
// the sender id this MCP server used before it signed (stable per server): still sent as "lme" with
// edits/deletes/reactions, so messages from before signing can be edited where the app allows it
export async function senderId(secret) {
  return "claude-" + hex(await subtle.digest("SHA-256", enc.encode(secret + "mcp"))).slice(0, 12);
}

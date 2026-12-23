import { enc, UID_RE } from "../shared/basics.js";
import { b64u, hex, rand, store, unb64u } from "./helpers.js";
import { hkdfRaw } from "./crypto.js";
import { sameJwk } from "../account/vault.js";

// ---------- identity and signatures ----------
// One ECDSA P-256 key pair per person (each ?demo=<name> tab is its own person), kept in localStorage
// as JWK ("hive-identity"). uid = b64u(sha256(raw public key)).slice(0, 22) is the id others see.
// A signed event keeps the old fields at the top level, so older clients still read it:
//   {k, ...fields, n, s: uid, v: 2, nc: 12-byte nonce, ts: ms, pk: raw public key, sig}
//   sig = ECDSA-SHA256 over canon(event without sig) + "|" + server id + "|" + room
// It counts when the signature checks out, uid == hash(pk), no earlier row used the same nonce, and
// ts is within 10 minutes of the row's created_at. Results are cached by row id, keys by pk.
export const ID = { uid: "", pk: "", priv: null, ready: null };
export const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
export const ECDSA_SIG = { name: "ECDSA", hash: "SHA-256" };
export const TS_SKEW = 10 * 60 * 1000;
export const CLOCK = { off: 0 }; // the database's clock minus mine (from my own inserts), so ts lands in the window
export async function uidOf(raw) { return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", raw))).slice(0, 22); }
export function loadIdentity() {
  if (!ID.ready) ID.ready = (async () => {
    const saved = store.json("hive-identity", null);
    let priv = null, pub = null;
    if (saved && saved.priv && saved.pub) {
      try {
        priv = await crypto.subtle.importKey("jwk", saved.priv, ECDSA, true, ["sign"]);
        pub = await crypto.subtle.importKey("jwk", saved.pub, ECDSA, true, ["verify"]);
      } catch (e) { console.error("identity unreadable, making a new one", e); priv = null; }
    }
    if (!priv) {
      const kp = await crypto.subtle.generateKey(ECDSA, true, ["sign", "verify"]);
      priv = kp.privateKey; pub = kp.publicKey;
      store.set("hive-identity", JSON.stringify({ v: 1, at: Date.now(), priv: await crypto.subtle.exportKey("jwk", priv), pub: await crypto.subtle.exportKey("jwk", pub) }));
    }
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
    ID.priv = priv; ID.pk = b64u(raw); ID.uid = await uidOf(raw);
    await loadEcdh();
    return ID;
  })();
  return ID.ready;
}
// The identity's second key pair: ECDH P-256, for protected servers. Others wrap server keys to its
// public half (ID.ek, published in my signed roster events and join requests). Kept next to the
// signing key in "hive-identity" (epriv/epub) and synced with it through the account vault.
// Older ECDH keys of this device stay in "hive-ecdh-prev" (keys may have been wrapped to them).
export const ECDH = { name: "ECDH", namedCurve: "P-256" };
async function loadEcdh() {
  const saved = store.json("hive-identity", null) || {};
  let priv = null, pub = null;
  if (saved.epriv && saved.epub) {
    try {
      priv = await crypto.subtle.importKey("jwk", saved.epriv, ECDH, true, ["deriveBits"]);
      pub = await crypto.subtle.importKey("jwk", saved.epub, ECDH, true, []);
    } catch (e) { console.error("ECDH key unreadable, making a new one", e); priv = null; }
  }
  if (!priv) {
    const kp = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
    priv = kp.privateKey; pub = kp.publicKey;
    const now = store.json("hive-identity", null);
    if (now) store.set("hive-identity", JSON.stringify({ ...now, epriv: await crypto.subtle.exportKey("jwk", priv), epub: await crypto.subtle.exportKey("jwk", pub) }));
  }
  ID.epriv = priv;
  ID.ek = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", pub)));
  ID.eprev = [];
  for (const p of store.json("hive-ecdh-prev", [])) {
    try { ID.eprev.push(await crypto.subtle.importKey("jwk", p.priv, ECDH, false, ["deriveBits"])); } catch {}
  }
}
// the ECDH key pair from the account replaces this device's (which stays around for unwrapping)
export async function adoptEcdh(epriv, epub) {
  const local = store.json("hive-identity", null);
  if (!local) return;
  if (local.epriv && local.epub) {
    const prev = store.json("hive-ecdh-prev", []).filter((p) => p && !sameJwk(p.pub, local.epub) && !sameJwk(p.pub, epub));
    prev.unshift({ at: Date.now(), priv: local.epriv, pub: local.epub });
    store.set("hive-ecdh-prev", JSON.stringify(prev.slice(0, 5)));
  }
  store.set("hive-identity", JSON.stringify({ ...local, epriv, epub }));
  await loadEcdh();
}
// canonical JSON: keys sorted at every level, undefined left out (what JSON.parse gives back)
export function canon(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => canon(x === undefined ? null : x)).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
const FX_KINDS = new Set(["edit", "del", "react"]);
// who: the key to sign with ({uid, pk, priv}); my identity unless given (a rekey signs with the old one)
export async function signEvent(s, room, body, who = null) {
  await loadIdentity();
  who ||= ID;
  const o = JSON.parse(JSON.stringify({ ...body, s: who.uid, v: 2, nc: rand(12), ts: Math.round(Date.now() + CLOCK.off), pk: who.pk }));
  delete o.sig;
  // lme: my old random sender id, so my edits/deletes/reactions still reach messages I sent before signing
  if (FX_KINDS.has(o.k) && s.lme && s.lme !== who.uid) o.lme = s.lme;
  const sig = await crypto.subtle.sign(ECDSA_SIG, who.priv, enc.encode(canon(o) + "|" + s.id + "|" + room));
  o.sig = b64u(new Uint8Array(sig));
  return o;
}
// >>> anonymous poll keys (polls)
// A vote in an anonymous poll is signed with a one-off key for that poll instead of my identity: its private
// scalar = HKDF(my identity's private key, "hive-anon-vote|" + server id + "|" + poll id), so every device of the
// same identity gets the same key (changing a vote replaces it), and without my private key nobody can tell
// that key from anyone else's or link two of my polls. WebCrypto can't make a P-256 key from given bytes
// without its public point, so the point is computed here (BigInt, affine; once per poll, cached).
const P256 = { p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
  gx: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, gy: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n };
const ecMod = (a, m = P256.p) => ((a % m) + m) % m;
function ecInv(a, m = P256.p) {
  let r0 = ecMod(a, m), r1 = m, s0 = 1n, s1 = 0n;
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return ecMod(s0, m);
}
function ecAdd(A, B) {
  if (!A) return B;
  if (!B) return A;
  let l;
  if (A[0] === B[0]) {
    if (ecMod(A[1] + B[1]) === 0n) return null;
    l = ecMod((3n * A[0] * A[0] - 3n) * ecInv(2n * A[1]));
  } else l = ecMod((B[1] - A[1]) * ecInv(B[0] - A[0]));
  const x = ecMod(l * l - A[0] - B[0]);
  return [x, ecMod(l * (A[0] - x) - A[1])];
}
function ecMulG(k) {
  let R = null, Q = [P256.gx, P256.gy];
  for (; k > 0n; k >>= 1n) { if (k & 1n) R = ecAdd(R, Q); Q = ecAdd(Q, Q); }
  return R;
}
const big32 = (x) => { const h = x.toString(16).padStart(64, "0"), b = new Uint8Array(32); for (let i = 0; i < 32; i++) b[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return b; };
const ANON_KEYS = new Map(); // "uid|server|poll" -> Promise<{uid, pk, priv}>, with .v once it's ready
// who: whose identity ({uid, priv}, the private key extractable); mine unless given
export function anonVoteKey(serverId, pollId, who = null) {
  const k = (who ? who.uid : ID.uid) + "|" + serverId + "|" + pollId;
  let p = ANON_KEYS.get(k);
  if (!p) {
    p = (async () => {
      if (!who) { await loadIdentity(); who = ID; }
      const jwk = await crypto.subtle.exportKey("jwk", who.priv);
      const seed = await hkdfRaw(unb64u(jwk.d), "hive-anon-vote|" + serverId + "|" + pollId);
      const d = ecMod(BigInt("0x" + hex(seed)), P256.n - 1n) + 1n, [x, y] = ecMulG(d);
      const priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: b64u(big32(d)), x: b64u(big32(x)), y: b64u(big32(y)), ext: false }, ECDSA, false, ["sign"]);
      const raw = new Uint8Array(65);
      raw[0] = 4; raw.set(big32(x), 1); raw.set(big32(y), 33);
      return { uid: await uidOf(raw), pk: b64u(raw), priv };
    })();
    if (ANON_KEYS.size > 500) ANON_KEYS.clear();
    ANON_KEYS.set(k, p);
    p.then((v) => { p.v = v; }, () => ANON_KEYS.delete(k)); // renderPoll reads p.v without waiting
  }
  return p;
}
// <<< anonymous poll keys
export function noteClock(row, t0) {
  const at = row && Date.parse(row.created_at);
  if (!at) return;
  const off = at - (t0 + Date.now()) / 2;
  CLOCK.off = Math.abs(off) < 2000 || Math.abs(off) > 7 * 86400e3 ? 0 : off;
}
// ev: what I signed, row: what the database made of it. clockWrong: a wrong clock, so nobody takes it (verifyEvent: a signature from
// another time). clockMissed: but the right time came back with it, as with the first thing such a computer sends: once more, then
export const clockWrong = (ev, row) => Math.abs(ev.ts - Date.parse(row && row.created_at)) > TS_SKEW;
export const clockMissed = (ev, row) => clockWrong(ev, row) && Math.abs(Date.now() + CLOCK.off - Date.parse(row.created_at)) <= TS_SKEW;
export const CLOCK_WRONG = "the clock of this device is wrong. Set it right, then try again"; // (more than a week off: noteClock doesn't go by that)
const pkCache = new Map(); // pk -> Promise<{key, uid} | null>
export function importPk(pk) {
  let p = pkCache.get(pk);
  if (!p) {
    p = (async () => {
      try {
        const raw = unb64u(pk);
        if (raw.length !== 65) return null;
        return { key: await crypto.subtle.importKey("raw", raw, ECDSA, false, ["verify"]), uid: await uidOf(raw) };
      } catch { return null; }
    })();
    if (pkCache.size > 5000) pkCache.clear();
    pkCache.set(pk, p);
  }
  return p;
}
// {ok: true, uid} or {ok: false, why: "unsigned" | "bad" | "stale" | "replay"}
export async function verifyRow(s, row, p) {
  const key = String(row.id);
  const hit = s.verCache.get(key);
  if (hit) return hit;
  const r = await verifyEvent(s, row, p);
  if (!s.verCache.has(key)) s.verCache.set(key, r);
  return s.verCache.get(key);
}
export async function verifyEvent(s, row, p) {
  if (!p || typeof p !== "object" || p.v !== 2 || typeof p.sig !== "string") return { ok: false, why: "unsigned" };
  if (typeof p.pk !== "string" || typeof p.s !== "string" || !UID_RE.test(p.s) || typeof p.nc !== "string" || p.nc.length < 8 || p.nc.length > 40 || typeof p.ts !== "number") return { ok: false, why: "bad" };
  if (!(Math.abs(p.ts - Date.parse(row.created_at)) <= TS_SKEW)) return { ok: false, why: "stale" };
  const k = await importPk(p.pk);
  if (!k || k.uid !== p.s) return { ok: false, why: "bad" };
  const { sig, ...rest } = p;
  let good = false;
  try { good = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + s.id + "|" + row.room)); } catch {}
  if (!good) return { ok: false, why: "bad" };
  // the same signed event copied into another row is a replay; the lowest row id keeps it
  const id = Number(row.id), prev = s.nonces.get(p.nc);
  if (prev != null && prev !== id) {
    if (prev < id) return { ok: false, why: "replay" };
    s.verCache.set(String(prev), { ok: false, why: "replay" });
  }
  s.nonces.set(p.nc, id);
  return { ok: true, uid: p.s };
}
// >>> presence signatures (bot presence)
// A presence payload (trackMe; the bots: mcp/hive-mcp.mjs sealPresence) is signed like an event, with room
// "presence": {n, s, idle, st, cs?, v: 2, nc, ts, pk, sig}, sig over canon(payload without sig) + "|" + server id +
// "|presence". Apps re-sign it every PRES_RESIGN (refreshStatus), so a captured one counts for PRES_FRESH at most.
// Unsigned presence (apps from before this) still shows for people, never for a bot or for someone whose presence
// came signed before (onPresence). cache: Map "server|sig" -> Promise<bool> (one ECDSA check per payload).
export const PRES_FRESH = 40 * 60e3, PRES_RESIGN = 10 * 60e3;
export const PRES_CACHE = new Map();
// {ok: true, uid} | {ok: false, why: "unsigned" | "bad" | "stale"}
export async function presenceSigOk(serverId, p, now, cache = null, room = "presence") {
  if (!p || typeof p !== "object" || p.sig == null) return { ok: false, why: "unsigned" };
  if (p.v !== 2 || typeof p.sig !== "string" || typeof p.pk !== "string" || typeof p.s !== "string" || !UID_RE.test(p.s) || typeof p.ts !== "number" || typeof p.nc !== "string") return { ok: false, why: "bad" };
  if (!(Math.abs(now - p.ts) <= PRES_FRESH)) return { ok: false, why: "stale" };
  const check = async () => {
    const k = await importPk(p.pk);
    if (!k || k.uid !== p.s) return false;
    const { sig, ...rest } = p;
    try { return await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + serverId + "|" + room)); } catch { return false; }
  };
  let good;
  if (cache) {
    const key = serverId + "|" + p.sig;
    if (!cache.has(key)) { if (cache.size > 2000) cache.clear(); cache.set(key, check()); }
    good = await cache.get(key);
  } else good = await check();
  return good ? { ok: true, uid: p.s } : { ok: false, why: "bad" };
}
// <<< presence signatures

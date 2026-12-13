import { configPath, readJsonFile, writeConfig } from "./config.mjs";
import { b64u, enc, fail, hex, subtle, unb64u } from "./core.mjs";
import { ECDH, hkdfRaw } from "./crypto.mjs";

// ---------- identity and signatures (mirrors the same section of app.js) ----------
// Signed event: {k, ...fields, n, s: uid, v: 2, nc: 12-byte nonce, ts: ms, pk: raw public key, sig}
//   sig = ECDSA-SHA256 over canon(event without sig) + "|" + server id + "|" + room
//   uid = b64u(sha256(raw public key)).slice(0, 22)
// It counts when the signature checks out, uid == hash(pk), no earlier row used the same nonce, and
// ts is within 10 minutes of the row's created_at.
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
export const ECDSA_SIG = { name: "ECDSA", hash: "SHA-256" };
const TS_SKEW = 10 * 60 * 1000;
export const UID_RE = /^[A-Za-z0-9_-]{22}$/;
const FX_KINDS = new Set(["edit", "del", "react"]);
// the database's clock minus ours. from: "insert" once measured from the created_at of one of our own
// inserts (like app.js), "date" while only an HTTP Date header has been seen (before the first insert)
export const CLOCK = { off: 0, from: null };
// disappearing messages (see app.js): exp (epoch ms, the database's clock) in the signed payload; a
// channel's timer from {k:"channel-settings", id, ttl: seconds}; expires_at on the row for hive_sweep()
export const TTL_STEPS = [0, 300, 3600, 28800, 86400, 604800];
export const PER_MSG_MIN = 60, PER_MSG_MAX = 7 * 86400;
export const nowSrv = () => Date.now() + CLOCK.off;
export const expField = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
// send later (see app.js, "send later"): a message row may carry at (epoch ms, the database's clock, signed), when it is
// delivered. Others don't see it before then (hive_read, hive_search, hive_wait_for_messages, fetching it by id); it is
// placed at that time, and its disappearing timers count from it. My own show with scheduled_for.
export const LATER_MIN = 60e3, LATER_MAX = 30 * 86400e3, LATER_SKEW = 10 * 60e3;
export function laterOf(createdAt, p) {
  const at = p && p.at, c = Date.parse(createdAt || "");
  if (typeof at !== "number" || !Number.isFinite(at) || !c) return 0;
  return at > c && at <= c + LATER_MAX + LATER_SKEW ? Math.round(at) : 0;
}
// view-once mode (see app.js, "view-once mode"): {k:"server-setting", key:"viewonce", value:"on"|"off", grace,
// max} in the settings log (srv.voLog, by row id; any signed one counts here, there is no role replay). A
// message is view-once when the mode was on as of its row: exp also created_at + max (sent with that too). Seen
// rows {k:"seen", ids, exp} (signed) say who saw what when. A view-once message is gone `grace` after everyone
// in the roster (not left, joined before it, other than the sender) saw it, and for this MCP server `grace`
// after it saw someone else's message itself. Reading one with hive_read / hive_wait_for_messages counts as
// seeing it: a seen row goes out (the app's rule: what was on screen). Bans, kicks and channel access aren't
// tracked here, so "everyone" may wait for more people than the app does: never earlier than the app.
export const VO_GRACE = [10, 30, 60, 300], VO_MAX = [86400, 604800];
export const voNorm = (m) => ({ grace: VO_GRACE.includes(m.grace) ? m.grace : 30, max: VO_MAX.includes(m.max) ? m.max : 86400 });
export const voAt = (srv, rowId) => { let c = null; for (const e of srv.voLog || []) { if (e.id < rowId) c = e.cfg; else break; } return c; };
export const voNow = (srv) => (srv.voLog && srv.voLog.length ? srv.voLog[srv.voLog.length - 1].cfg : null);
export const rand = (n) => b64u(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export async function uidOf(raw) { return b64u(new Uint8Array(await subtle.digest("SHA-256", raw))).slice(0, 22); }
// anonymous poll votes (hive_poll): app.js's own code, copied between the markers (mcp/test.mjs compares them); who is always given here
const ID = null; // anonVoteKey's default, the app's own identity: never used here (who is always given)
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
// canonical JSON: keys sorted at every level, undefined left out (what JSON.parse gives back)
export function canon(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => canon(x === undefined ? null : x)).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
// s: {id: server id, lme: old sender id or null}; who: {uid, pk, priv}
export async function signEvent(s, room, body, who) {
  const o = JSON.parse(JSON.stringify({ ...body, s: who.uid, v: 2, nc: rand(12), ts: Math.round(Date.now() + CLOCK.off), pk: who.pk }));
  delete o.sig;
  if (FX_KINDS.has(o.k) && s.lme && s.lme !== who.uid) o.lme = s.lme;
  const sig = await subtle.sign(ECDSA_SIG, who.priv, enc.encode(canon(o) + "|" + s.id + "|" + room));
  o.sig = b64u(new Uint8Array(sig));
  return o;
}
const clampOff = (off) => (Math.abs(off) < 2000 || Math.abs(off) > 7 * 86400e3 ? 0 : off);
// t0: Date.now() just before the insert request
export function noteClock(row, t0) {
  const at = row && Date.parse(row.created_at);
  if (!at) return;
  CLOCK.off = clampOff(at - (t0 + Date.now()) / 2);
  CLOCK.from = "insert";
}
// a first guess before our first insert: the response's Date header (whole seconds, so +500 ms)
export function noteDateHeader(res, t0) {
  if (CLOCK.from === "insert") return;
  const at = Date.parse(res.headers.get("date") || "");
  if (!at) return;
  CLOCK.off = clampOff(at + 500 - (t0 + Date.now()) / 2);
  CLOCK.from = "date";
}
const pkCache = new Map(); // pk -> Promise<{key, uid} | null>
export function importPk(pk) {
  let p = pkCache.get(pk);
  if (!p) {
    p = (async () => {
      try {
        const raw = unb64u(pk);
        if (raw.length !== 65) return null;
        return { key: await subtle.importKey("raw", raw, ECDSA, false, ["verify"]), uid: await uidOf(raw) };
      } catch { return null; }
    })();
    if (pkCache.size > 5000) pkCache.clear();
    pkCache.set(pk, p);
  }
  return p;
}
// s: {id, verCache: Map, nonces: Map}. {ok: true, uid} or {ok: false, why: "unsigned" | "bad" | "stale" | "replay"}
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
  try { good = await subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + s.id + "|" + row.room)); } catch {}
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

// The signing identity lives in a JSON config file as identity: {v, at, priv: JWK, pub: JWK}.
// create: make one (and write it to the file) when the file has none. Never logged.
// The identity's second key pair (like loadEcdh in app.js): ECDH P-256, epriv/epub (JWK) next to the signing
// key. Protected servers wrap their keys to its public half (ek), which goes into the signed roster entry.
async function importIdentity(path, saved) {
  let id;
  try {
    const priv = await subtle.importKey("jwk", saved.priv, ECDSA, true, ["sign"]);
    const pub = await subtle.importKey("jwk", saved.pub, ECDSA, true, ["verify"]);
    const probe = enc.encode("hive-identity-check");
    if (!(await subtle.verify(ECDSA_SIG, pub, await subtle.sign(ECDSA_SIG, priv, probe), probe))) throw new Error("pair");
    const raw = new Uint8Array(await subtle.exportKey("raw", pub));
    id = { uid: await uidOf(raw), pk: b64u(raw), priv, epriv: null, ek: null };
  } catch {
    fail(`The signing identity in ${path} is unreadable. Remove its "identity" entry to make a new one (that is a new person to Hive: roles given to the old one don't carry over).`);
  }
  if (saved.epriv && saved.epub) {
    try {
      id.epriv = await subtle.importKey("jwk", saved.epriv, ECDH, true, ["deriveBits"]);
      id.ek = b64u(new Uint8Array(await subtle.exportKey("raw", await subtle.importKey("jwk", saved.epub, ECDH, true, []))));
    } catch {
      fail(`The ECDH key in ${path} (identity.epriv / identity.epub) is unreadable. Remove those two entries to make a new one (protected servers then wrap their keys to the new one after Claude's next roster entry).`);
    }
  }
  return id;
}
// ecdh: also make the ECDH key pair when the identity has none (the MCP server; claude-channel never does)
export async function loadIdentity(path, { create = true, ecdh = false } = {}) {
  const conf = readJsonFile(path);
  let saved = conf && conf.identity;
  if (!saved) {
    if (!create) return null;
    const kp = await subtle.generateKey(ECDSA, true, ["sign", "verify"]);
    saved = { v: 1, at: Date.now(), priv: await subtle.exportKey("jwk", kp.privateKey), pub: await subtle.exportKey("jwk", kp.publicKey) };
    // read again right before writing: another process may have made one meanwhile (then that one wins)
    const now = readJsonFile(path) || {};
    if (now.identity) saved = now.identity;
    else writeConfig(path, { ...now, identity: saved });
  }
  if (ecdh && !(saved.epriv && saved.epub)) {
    await importIdentity(path, saved); // the signing key must be fine first
    const kp = await subtle.generateKey(ECDH, true, ["deriveBits"]);
    const add = { epriv: await subtle.exportKey("jwk", kp.privateKey), epub: await subtle.exportKey("jwk", kp.publicKey) };
    const now = readJsonFile(path) || {};
    if (now.identity && now.identity.epriv && now.identity.epub) saved = now.identity;
    else if (now.identity && now.identity.pub && now.identity.pub.x === saved.pub.x) { saved = { ...now.identity, ...add }; writeConfig(path, { ...now, identity: saved }); }
  }
  return importIdentity(path, saved);
}
const identities = new Map(); // config path -> Promise<identity>
export function myIdentity() {
  const path = configPath();
  if (!identities.has(path)) {
    const p = loadIdentity(path, { ecdh: true });
    p.catch(() => identities.delete(path));
    identities.set(path, p);
  }
  return identities.get(path);
}

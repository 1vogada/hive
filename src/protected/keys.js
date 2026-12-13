import { CT_MAX, DEMO, enc, PLAIN_IV } from "../core/constants.js";
import { b64u, store, unb64u } from "../core/helpers.js";
import { aesKey, CAN_ZIP, deflateRaw, hkdfHex, seal, sha256hex, unseal } from "../core/crypto.js";
import { UID_RE } from "../core/identity.js";
import { getSb } from "../core/transport.js";
import { P, permsIn } from "../server/governance.js";
import { demoServerRpc } from "./deletes.js";
import { quietError } from "../server/role-picker.js";
import { chanLayer, ckAt, ckKey, ckVerKey } from "../channels/keys.js";
import { readMeta } from "../server/settings-logs.js";
import { disRpc, withExpiry } from "../features/disappearing.js";
import { resetRecheck } from "../account/resets.js";

// ---------- protected servers: versioned server keys, a write gate, invites ----------
// A legacy server's invite link IS its key, forever. A protected server (setup-servers.sql) has:
//
// Keys. K_0 is the old key from the secret. Each "key change" (kick, ban, Reset server key) makes a
//   random K_e (e = key version). Rows sealed with K_e carry "e<n>:" in front of their iv (rows with
//   a plain iv are version 0). Nobody who was removed before version e gets K_e.
// Key events, in the settings log but sealed with kx (from the secret: anyone with the secret can
//   read them, iv prefix "x:"), so a member's other devices and newcomers can find their keys:
//   {k:"protect", pid, e, epk, w}  owner only, once: from here on the server is protected (e: 0 for a
//                                  server made protected, 1 for an existing one: its K_0 is in old links)
//   {k:"keys", e, epk, w, rot?, prev?, admit?}
//       rot: true  a new version e = current + 1 (needs Kick, Ban or Manage server); prev = K_{e-1}
//                  sealed with K_e (AAD "hive/prev|<id>|<e>"), so members walk back to older history
//       else       a grant: version e (the current one) wrapped to more people (anyone who has it);
//                  admit {u, inv, req} when it let someone in through an invite
//   w: [{u: uid, iv, ct, m?: 1, o?: 1}]: one wrap per person: AES-GCM with HKDF(ECDH(epk, their ECDH
//   key), "hive/wrap/v1|<pid>|<uid>"), content {e, k?: K_e, m?: manage token, o?: owner token, s?: secret}.
//   Wraps are split over several rows (WRAPS_PER_ROW) for big servers.
// The database (pid = sha256(proof) is the server's id there) only takes rows for pid through hive_post
//   with the write token (from K_e, so only people who have K_e can post), the knock token (the knock
//   room only) or an invite's lobby token (its lobby only). After a key change the old token stops
//   working at once (no grace window: an honest client whose post is refused catches up and sends
//   again with the new key; a grace window would let the removed person post for that long too).
//   Rows of a protected server after its protect event only count when they came through pid and are
//   sealed with the version in force at their row id (or newer): anything a removed member adds under
//   another server id, or with an old key, is dropped by every client.
// Moderators (Kick, Ban, Manage server, Manage messages) get a manage token in their wraps (a new one
//   with every key version): key changes and real message deletes. The owner's wrap carries the owner
//   token: delete the server, hand ownership over.
// Invites: <page>#i.<I>. From I: the open token (sha256 = invite id), the blob key and the revoke
//   token. The database returns the blob {pid, g, n, o} only while the invite is valid (and counts a
//   use). g (random, one per invite) gives the invite's lobby: room, key and lobby token. The newcomer
//   posts a signed {k:"join", inv, ek, name} there; any member's app checks it (invite known, not
//   revoked, not expired at that row, uses left, not banned; manual approval: a moderator decides) and
//   lets them in: a keys event with admit, and {k:"grant", req, u, epk, w} in the lobby carrying the
//   secret. Nobody online: the request waits until someone opens Hive.
// Knocks: an old member without the current key (an older app at the time of the key change) posts a
//   signed {k:"knock", ek} in the knock room (sealed with kx). Anyone with the key wraps it to them if
//   they are in the roster, haven't left and aren't banned.
// Old secret links still open the server, but new people can't read anything after the protect event
//   or post anything at all: the app tells them to ask for an invite.
export const PROT = { sql: null, probe: null, creating: new Set() }; // sql: setup-servers.sql there? (null: not asked yet)
const MOD_PERMS = P.KICK | P.BAN | P.MANAGE_SERVER;  // may change the server key
export const MSG_MOD = MOD_PERMS | P.MANAGE_MESSAGES;       // gets the manage token
export const KEY_KINDS = new Set(["protect", "keys"]);
export const PROT_KINDS = new Set(["protect", "keys", "invite", "invite-revoke", "join-deny"]);
export const WRAPS_PER_ROW = 25;
export const EK_RE = /^[A-Za-z0-9_-]{87}$/;   // a raw P-256 public key (65 bytes)
export const HEX64 = /^[0-9a-f]{64}$/;
export const B64K = /^[A-Za-z0-9_-]{43}$/;    // 32 bytes
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the database functions of setup-servers.sql (demo mode: demoServerRpc)
export async function serverRpc(fn, args) {
  let data, error;
  if (DEMO) {
    try { data = await demoServerRpc(fn, args); } catch (e) { error = { message: e.message, code: e.code, hint: e.hint }; }
  } else {
    try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String(e && e.message || e) }; }
  }
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message || "");
    if (missing) PROT.sql = false;
    else if (/isn.t protected \(or doesn.t exist\)/.test(error.message || "")) resetRecheck(30000); // gone: maybe the Hive was reset
    const offline = !error.code && /fetch|network/i.test(error.message || "");
    const e = new Error(missing ? "Server setup needed: setup-servers.sql hasn't been run on this Hive's database yet."
      : offline ? "Couldn't reach the server. Check your connection and try again." : error.message || "Something went wrong.");
    e.code = missing ? "setup" : error.code; e.hint = error.hint || "";
    throw e;
  }
  PROT.sql = true;
  return data;
}
export const isStale = (e) => !!e && (e.hint === "hive-stale" || /key changed/i.test(e.message || ""));
// is setup-servers.sql there? (asked once)
export function protAvailable() {
  if (PROT.sql != null) return Promise.resolve(PROT.sql);
  if (!PROT.probe) PROT.probe = serverRpc("hive_server_info", { p_server: "0".repeat(64) })
    .then(() => true, (e) => (e.code === "setup" ? false : null))
    .then((v) => { PROT.probe = null; if (v != null) PROT.sql = v; return !!v; });
  return PROT.probe;
}

// --- my key material for a server: s.ks = {k: {e: b64 K_e}, m: {e: manage token}, o: owner token}
// ("hive-keys-<id>", in this browser like the server secret). s.ek: e -> AES key (0: the secret's key).
export function protInit(s) {
  const saved = store.json("hive-keys-" + s.id, null) || {};
  s.ks = { k: saved.k || {}, m: saved.m || {}, o: saved.o || null, c: saved.c && typeof saved.c === "object" ? saved.c : {} }; // c: private channels' keys {chId: {kid: b64}}
  s.ckc = new Map();
  s.ek = new Map([[0, s.key]]);
  s.prevs = new Map(); s.locked = []; s.wtc = new Map();
  s.kc = new Map(); s.ekc = new Map(); s.prevsC = new Map(); // candidate keys (see absorbKeys): open rows only
  s.absorbed = new Set(); s.keyGot = false; // key event rows already absorbed; a key was learned (unlockRows)
  s.lobbies = new Map(); s.lobbyRooms = new Map(); s.lobbySeen = new Set(); s.lobbyLast = new Map();
  s.joinReqs = new Map(); s.knocks = new Map(); s.granting = new Set(); s.grantTry = new Map();
  s.lobCtx = { id: s.pid, nonces: new Map(), lme: null };
  if (PROT.creating.has(s.id)) s.preProt = true;
}
export const saveKeys = (s) => store.set("hive-keys-" + s.id, JSON.stringify(s.ks));
export const hasKey = (s, e) => e === 0 || !!s.ks.k[e];
export async function epochKey(s, e) {
  if (s.ek.has(e)) return s.ek.get(e);
  const raw = s.ks.k[e];
  if (!raw) return null;
  const key = await aesKey(unb64u(raw));
  s.ek.set(e, key);
  return key;
}
// what a server key version hashes to: the rotation's (or protect's) event commits to it, so a wrap
// that carries another key is refused (like channel keys' kid)
export const skidOf = (b64) => sha256hex("hive/srvkey|" + b64);
// a key from an authorized key event, or a prev chain anchored in one. g: the state at that event (its
// epochs carry the kid). Rotations from older apps have no kid: then the first key seen stays.
export async function learnKey(s, g, e, b64) {
  if (!(e >= 1) || !B64K.test(String(b64))) return false;
  const ep = g && g.epochs.find((x) => x.e === e), kid = ep && ep.kid;
  if (kid && await skidOf(b64) !== kid) return false;
  if (s.ks.k[e] && (s.ks.k[e] === b64 || !kid)) return false;
  s.ks.k[e] = b64; s.ek.delete(e); s.wtc.delete(e); saveKeys(s); // (a committed key replaces one that got in under an older version)
  s.keyGot = true;
  return true;
}
// Candidate keys: what the first load's prepass finds in key events before the replay has checked who
// sent them (keyPrepass). They only open rows (a wrong one just fails the tag), never seal, post or
// count as having the key: that takes the authorized event (absorbKeys with auth).
export function candAdd(s, e, b64) {
  if (!(e >= 1) || !B64K.test(String(b64))) return false;
  const set = s.kc.get(e) || new Set();
  if (set.has(b64) || set.size >= 8) return false;
  set.add(b64); s.kc.set(e, set);
  return true;
}
export async function candKeys(s, e) {
  const set = s.kc.get(e);
  if (!set) return [];
  let m = s.ekc.get(e);
  if (!m) { m = new Map(); s.ekc.set(e, m); }
  for (const b of set) if (!m.has(b)) m.set(b, await aesKey(unb64u(b)));
  return [...m.values()];
}
export const gated = (s) => !!((s.g && s.g.prot) || s.preProt);
// the version I seal and post with: the server's current one (or the one I just made)
export function curEpoch(s) { return Math.max(s.g && s.g.prot ? s.g.epoch : 0, s.wEpoch || 0); }
// protected, but I don't have the current key (removed, or waiting to be let back in)
export const locked = (s) => !!(s && s.g && s.g.prot && !hasKey(s, s.g.epoch));
export async function writeToken(s, e) {
  if (e === 0) return s.wt0;
  if (!s.wtc.has(e)) s.wtc.set(e, await hkdfHex(unb64u(s.ks.k[e]), "hive/write/v2"));
  return s.wtc.get(e);
}
export function layerOf(iv) {
  const t = String(iv || "");
  if (t.startsWith("x:")) return { L: "x", iv: t.slice(2) };
  const c = /^c(\d{1,6})(?:\.([A-Za-z0-9_-]{4,40}))?:(.+)$/.exec(t); // a private channel's own key, version cv (files: and the channel)
  if (c) return { L: "c", cv: Number(c[1]), ch: c[2] || null, iv: c[3] };
  const m = /^e(\d{1,6}):(.+)$/.exec(t);
  return m ? { L: Number(m[1]), iv: m[2] } : { L: 0, iv: t };
}
// seal obj for a row: layer "x" (key events), or a key version (default: the current one); zip: see seal
export async function sealRow(s, room, obj, layer = null, zip = false) {
  if (layer === "x") { const r = await seal(s.kx, room, obj); return { iv: "x:" + r.iv, ct: r.ct }; }
  if (layer && layer.c) { // a private channel's key (chanLayer)
    const key = await ckKey(s, layer.c, layer.kid);
    if (!key) throw quietError("You don't have this private channel's key yet. Someone who has it shares it with you automatically when they're online. If nobody does, someone with Manage channels can reset it in the channel's settings → Access.");
    const r = await seal(key, room, obj, zip);
    return { iv: "c" + layer.v + ":" + r.iv, ct: r.ct };
  }
  const e = layer ?? curEpoch(s);
  const key = await epochKey(s, e);
  if (!key) throw quietError("You don't have this server's current key. Someone in it has to let you in again.");
  const r = await seal(key, room, obj, zip);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
}
// presence, typing and acks (broadcast, not rows): the current key too; nothing older than the
// version in force counts in a protected server (a removed member still has the old one)
export async function sealLive(s, aad, obj) {
  const e = gated(s) ? curEpoch(s) : 0, key = await epochKey(s, e);
  if (!key) return null;
  const r = await seal(key, aad, obj);
  return { iv: (e ? "e" + e + ":" : "") + r.iv, ct: r.ct };
}
export async function unsealLive(s, aad, iv, ct) {
  const l = layerOf(iv);
  if (l.L === "x" || (s.g && s.g.prot && l.L < s.g.epoch)) throw new Error("old key");
  const key = await epochKey(s, l.L);
  if (!key) throw new Error("no key");
  return unseal(key, aad, l.iv, ct);
}
// {p, L, cv} | {locked: version | "c"} | null (junk). chId: the channel a channel/thread row belongs to
export async function openRow(s, room, row, chId = null) {
  const l = layerOf(row.iv);
  const key = l.L === "c" ? await ckVerKey(s, chId, l.cv) : l.L === "x" ? s.kx : await epochKey(s, l.L);
  if (!key) {
    if (l.L !== "c") for (const k of await candKeys(s, l.L)) { try { return { p: await unseal(k, room, l.iv, row.ct), L: l.L, cv: 0 }; } catch {} } // (candidate keys, first load)
    return { locked: l.L };
  }
  try { return { p: await unseal(key, room, l.iv, row.ct), L: l.L, cv: l.cv || 0 }; } catch { return null; }
}
// the key version in force at a row id
function epochAt(g, id) { let e = 0; for (const x of g.epochs) { if (x.at < id) e = x.e; else break; } return e; }
// may this channel/thread row count? (L: its layer, "plain" for a plain channel's row; cv: the channel
// key version of an L "c" row). A private channel's rows after its first channel key must be sealed with
// the channel key version in force at their row id (or newer): nothing with the server key, nothing old.
export function rowAllowed(s, row, L, chId = null, cv = 0) {
  const g = s.g;
  if (L === "x") return false;
  if (!g || !g.prot || Number(row.id) <= g.prot.at) return L !== "c";
  if (row.server !== g.prot.pid) return false;
  const need = chId ? ckAt(g, chId, Number(row.id)) : 0;
  if (need || L === "c") return L === "c" && cv >= need && need > 0;
  return L === "plain" || L >= epochAt(g, Number(row.id));
}
// the settings log's own rule (authorize): key events only in layer x, nothing else there; after the
// protect event only rows through pid, never sealed with an older version than the one in force
export function protLayerWhy(g, e) {
  const x = e.ep === "x";
  if (KEY_KINDS.has(e.m.k) !== x) return "sealed with the wrong key";
  if (g.prot && e.id > g.prot.at) {
    if (e.srv !== g.prot.pid) return "not posted through the protected server";
    if (!x && e.ep < g.epoch) return "sealed with an old server key";
  }
  return null;
}
// authorize's part for PROT_KINDS (after: signed, not banned, the server has an owner)
// a key event's wraps: a list of objects ({u, …}); a null or a string in it broke describeMeta and the replay
export const wrapList = (w) => Array.isArray(w) && w.every((x) => x && typeof x === "object" && !Array.isArray(x));
export function protWhy(s, g, e, actor) {
  const m = e.m, k = m.k;
  if (k === "protect") {
    if (actor !== g.owner) return "only the owner can protect the server";
    if (g.prot) return "already protected";
    if (m.pid !== s.pid || e.srv !== s.pid) return "not this server";
    return (m.e === 0 || m.e === 1) && wrapList(m.w) && (m.kid == null || HEX64.test(m.kid)) ? null : "bad key version";
  }
  if (!g.prot) return "the server isn't protected";
  if (k === "keys") {
    if (!Number.isInteger(m.e) || !wrapList(m.w) || typeof m.epk !== "string") return "bad key event";
    if (m.rot) {
      if (m.e !== g.epoch + 1) return "not the next key version";
      if (m.kid != null && !HEX64.test(m.kid)) return "bad key commitment";
      return actor === g.owner || (permsIn(g, actor) & MOD_PERMS) ? null : "missing Kick, Ban or Manage server";
    }
    if (m.e !== g.epoch) return "not the current key version";
    const r = g.roster.get(actor);
    return actor === g.owner || ((g.access.get(actor) ?? -1) >= g.epoch && r && !r.left) ? null : "doesn't have the server key";
  }
  if (k === "invite") {
    if (!(permsIn(g, actor) & P.CREATE_INVITE)) return "missing Create invite";
    const okExp = m.exp === null || Number.isFinite(m.exp), okMax = m.max === null || (Number.isInteger(m.max) && m.max > 0);
    return HEX64.test(m.id || "") && B64K.test(m.i || "") && B64K.test(m.g || "") && okExp && okMax && !g.invites.has(m.id) ? null : "bad invite";
  }
  if (k === "invite-revoke") {
    const inv = g.invites.get(m.id);
    return inv && (inv.by === actor || (permsIn(g, actor) & P.MANAGE_SERVER)) ? null : "can't revoke that invite";
  }
  if (k === "join-deny") return permsIn(g, actor) & MOD_PERMS ? null : "missing Kick, Ban or Manage server";
  return "unknown";
}
// applyGov's part for PROT_KINDS
export function applyProt(g, e, actor) {
  const m = e.m;
  const noteWraps = () => {
    for (const w of m.w.slice(0, 5000)) {
      if (!w || !UID_RE.test(w.u)) continue;
      g.access.set(w.u, Math.max(g.access.get(w.u) ?? -1, m.e));
      if (w.m) g.maccess.set(w.u, Math.max(g.maccess.get(w.u) ?? -1, m.e));
      if (w.o && actor === g.owner) g.oFrom.set(w.u, actor); // only the owner has it to give
    }
  };
  const kid = HEX64.test(m.kid || "") ? m.kid : null; // what this version's key hashes to (learnKey); older apps sent none
  switch (m.k) {
    case "protect": g.prot = { pid: m.pid, at: e.id }; g.epoch = m.e; g.dbE = m.e; g.epochs = [{ e: m.e, at: e.id, kid }]; noteWraps(); break;
    case "keys": {
      // de: the database's key counter for this version, when it differs from e (a reset after an unfinished key change)
      if (m.rot) { g.epoch = m.e; g.dbE = Number.isInteger(m.de) && m.de > 0 ? m.de : m.e; g.epochs = [...g.epochs, { e: m.e, at: e.id, kid }]; }
      noteWraps();
      const a = m.admit;
      if (a && typeof a === "object" && typeof a.inv === "string" && UID_RE.test(a.u || "")) {
        g.admits.set(a.inv, new Set([...(g.admits.get(a.inv) || []), a.u]));
        if (a.req != null) g.reqDone.add(String(a.req));
      }
      break;
    }
    case "invite": g.invites.set(m.id, { id: m.id, i: m.i, g: m.g, exp: m.exp, max: m.max, by: actor, at: e.at, row: e.id, revoked: false }); break;
    case "invite-revoke": g.invites.set(m.id, { ...g.invites.get(m.id), revoked: true }); break;
    case "join-deny": g.reqDone.add(String(m.req)); break;
  }
}
// a row through the gate when the server is protected (directly under s.id when it isn't)
// exp: expires_at of a disappearing row (protected: through hive_post2 of setup-disappearing.sql)
export async function postRow(s, room, iv, ct, token = null, exp = null) {
  if (!gated(s) && !token) return s.rawSend(room, iv, ct, exp);
  const p_token = token || await writeToken(s, curEpoch(s));
  const args = { p_server: s.pid, p_room: room, p_iv: iv, p_ct: ct, p_token };
  const r = await withExpiry(exp, (x) => (x == null ? serverRpc("hive_post", args) : disRpc("hive_post2", { ...args, p_expires_at: new Date(x).toISOString() })));
  return { id: Number(r.id), server: s.pid, room, iv, ct, created_at: r.created_at };
}
// one row's {iv, ct}. A message or edit that wouldn't fit the database's ct limit (long messages) is
// compressed: sealed as [0x00] + deflate-raw(JSON), or in a plain channel with its text as {z} (after
// signing, so ch etc. stay readable). Everything else stays byte for byte what older versions read.
async function rowFor(s, room, payload, layer) {
  // layer {c: channel id}: that channel's own key when it has one (private channel in a protected server)
  const sl = layer === "x" ? "x" : layer && layer.c ? chanLayer(s, layer.c) : null;
  const make = (zip) => layer === "plain" ? plainRow(payload, zip) : sealRow(s, room, payload, sl, zip);
  let r = await make(false);
  const k = payload.k || "msg";
  if (r.ct.length > CT_MAX && CAN_ZIP && layer !== "x" && room !== s.metaRoom && (k === "msg" || k === "edit")) r = await make(true);
  if (r.ct.length > CT_MAX) throw quietError("Too long after encryption: shorten it a bit");
  return r;
}
async function plainRow(payload, zip) {
  if (!zip || typeof payload.t !== "string") return { iv: PLAIN_IV, ct: JSON.stringify(payload) };
  return { iv: PLAIN_IV, ct: JSON.stringify({ ...payload, t: { z: b64u(await deflateRaw(enc.encode(payload.t))) } }) };
}
// seal + post one event, again with the newest key when the database says the key changed
export async function sendSealed(s, room, payload, layer = null) {
  const exp = layer !== "x" && Number.isFinite(payload.exp) ? payload.exp : null; // a disappearing event: the row's expires_at
  for (let i = 0; ; i++) {
    const { iv, ct } = await rowFor(s, room, payload, layer);
    try { return await s.conn.send(room, iv, ct, exp); }
    catch (e) {
      if (!isStale(e) || !gated(s)) throw e;
      if (i >= 3) throw (await stuckKey(s)) || e;
      await sleep(700 * (i + 1));
      await readMeta(s, true).catch(() => {}); // the new key, if it's for me
    }
  }
}
// a post refused although I'm caught up: is the database on a key nobody got (an unfinished key change)?
async function stuckKey(s) {
  try {
    if (!s.g || !s.g.prot || locked(s)) return null;
    const info = await serverRpc("hive_server_info", { p_server: s.pid });
    if (!(info && Number.isInteger(info.epoch) && info.epoch !== (s.g.dbE ?? s.g.epoch))) return null; // ahead, or behind (a key event the database never took)
    const fix = s.g.owner === s.me || (permsIn(s.g, s.me) & MOD_PERMS) ? "Fix it in Server settings → Overview → Reset server key." : "The owner or a moderator fixes it in Server settings → Overview → Reset server key.";
    return quietError("A server key change didn't finish, so nobody can post here right now. " + fix);
  } catch (e) { console.error(e); return null; }
}
// a database call that needs the write token, again after catching up when the key just changed
export async function withWrite(s, fn) {
  for (let i = 0; ; i++) {
    try { return await fn(await writeToken(s, curEpoch(s))); }
    catch (e) { if (!isStale(e) || i >= 2) throw e; await sleep(700 * (i + 1)); await readMeta(s, true).catch(() => {}); }
  }
}

import { enc, fitsRe } from "../shared/basics.js";
import { EK_RE, HEX64 } from "../shared/keys.js";
import { b64u, store, toast, unb64u } from "../core/helpers.js";
import { aesKey, hkdfRaw } from "../core/crypto.js";
import { canon, ECDH, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { account, accountRpc, worked } from "../account/accounts.js";
import { accOwnsDevice, idVault } from "../account/vault.js";
import { enqueue, sendMeta } from "../server/lifecycle.js";
import { sleep } from "../protected/keys.js";
import { unlockRows } from "../protected/wraps.js";
import { quietError } from "../server/role-picker.js";
import { decryptFile, encryptFile } from "../chat/files.js";
import { dmOpen, nowMs, peerOf } from "./friends.js";
import { blockedBy } from "./direct.js";
import { RESET } from "../account/resets.js";

// ---------- 1-on-1 DMs: keys that keep changing ("key turns") ----------
// A DM's first key comes from both people's ECDH identity keys, so whoever gets one of those could read the DM from
// its first message to its last. Since key turns, that key only covers the DM's settings log and what was said before
// the first turn. Messages, threads, edits, reactions and files use keys that keep changing:
//
// - Each side posts a fresh ECDH public key in the DM's settings log, signed: {k:"dm-key", pub}. It does so again when
//   its newest one is older than turnEvery() and the DM is in use.
// - The log's order makes the keys: from every dm-key row on (once both sides have one), the pair (newest of theirs,
//   newest of mine) is in force. Both apps and all my devices see the same pairs.
//     ikm = ECDH(my fresh key, their fresh key) || the DM's secret      (the secret: both have to be broken)
//     m   = HKDF(ikm, "hive/dm/turn/v1|m|<lower uid's pub>|<higher uid's pub>")   what stays
//     x   = the same with "|x|"                                                   what disappears
//     kid = b64u(sha256("hive/dm/turn-id|<pub>|<pub>"))[:12]
//   A row's iv says which: "d<kid>:" (m) or "t<kid>:" (x: the row has an expiry). Its AAD is its room, as always.
// - A fresh private key is deleted TURN_GRACE after my next one is posted: from then on nobody can work those keys out
//   again, whatever else they get. x is deleted TURN_X after its pair ended, when every row it sealed has expired.
// - m stays, or I couldn't read my own history. It is kept like the rest of my things: in this browser ("hive-dmk")
//   and in the account key "dmkeys", sealed with the vault. So an identity key alone opens nothing after the first
//   turn; this browser's storage or the account's password still opens what I can read myself.
// - With an account, a fresh private key is in the account before its public half is posted, so no device is left out.
// - Someone who copied my keys loses the DM with my next turn (if they can't get into my account or my devices anymore).
// - A database that hides dm-key rows can keep a DM from turning, but never takes it back: I seal with the newest pair
//   I ever had (best), and never with the first key again once there was one.
// - Files: a key of their own, made for each file, inside the message ("k<key>." in the file's iv): they follow the
//   message's key, and are gone for good when a disappearing message's key is.
// Older apps ignore dm-key rows and don't post any: the DM stays on its first key until both sides have a newer one.
const DMK_KEY = "hive-dmk";
const TURN_GRACE = 86400e3, TURN_X = 31 * 86400e3, TURN_UNPOSTED = 2 * 86400e3;
const KID12 = /^[A-Za-z0-9_-]{12}$/, B43 = /^[A-Za-z0-9_-]{43}$/;
// d: {<DM server id>: {o: {<my pub>: [private d, made at, row id (0: not posted), ended at]}, e: {<kid>: [m, x, first row id, ended at]}}}
const DMK = { d: null, keys: new Map(), timer: 0, busy: Promise.resolve(), synced: false, told: new Set() };
const isDm1 = (s) => !!(s && s.dm && s.dm.kind === "dm");
const num0 = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// --- what is kept: normalized (old secrets dropped) and merged key by key, so two tabs or devices never undo each other
function dmkNorm(o, now = nowMs()) {
  const out = {};
  for (const [sid, d] of Object.entries(o && typeof o === "object" ? o : {})) {
    if (!HEX64.test(sid) || !d || typeof d !== "object") continue;
    const r = { o: {}, e: {} };
    for (const [pub, x] of Object.entries(d.o || {})) {
      if (!EK_RE.test(pub) || !Array.isArray(x) || !B43.test(x[0])) continue;
      const [at, id, end] = [num0(x[1]), num0(x[2]), num0(x[3])];
      if (end ? now > end + TURN_GRACE : !id && now > at + TURN_UNPOSTED) continue;
      r.o[pub] = [x[0], at, id, end];
    }
    for (const [kid, x] of Object.entries(d.e || {})) {
      if (!KID12.test(kid) || !Array.isArray(x) || !B43.test(x[0])) continue;
      const end = num0(x[3]);
      r.e[kid] = [x[0], B43.test(x[1]) && !(end && now > end + TURN_X) ? x[1] : "", num0(x[2]), end];
    }
    out[sid] = r;
  }
  return out;
}
const minSet = (a, b) => (a && b ? Math.min(a, b) : a || b);
function dmkMerge(a, b) {
  const out = {};
  for (const sid of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[sid] || { o: {}, e: {} }, y = b[sid] || { o: {}, e: {} }, r = out[sid] = { o: { ...x.o }, e: { ...x.e } };
    for (const [pub, v] of Object.entries(y.o)) { const w = r.o[pub]; r.o[pub] = w ? [w[0], w[1], w[2] || v[2], minSet(w[3], v[3])] : v; }
    for (const [kid, v] of Object.entries(y.e)) { const w = r.e[kid]; r.e[kid] = w ? [w[0], w[1] && v[1] ? w[1] : "", Math.max(w[2], v[2]), minSet(w[3], v[3])] : v; }
  }
  return dmkNorm(out);
}
function dmkLoad() {
  const saved = dmkNorm(store.json(DMK_KEY, {}));
  DMK.d = DMK.d ? dmkMerge(DMK.d, saved) : saved;
  return DMK.d;
}
const dmkOf = (sid) => (DMK.d || dmkLoad())[sid] || (DMK.d[sid] = { o: {}, e: {} });
function dmkSave() {
  const now = dmkLoad(), text = JSON.stringify(now);
  if (text !== store.get(DMK_KEY)) { store.set(DMK_KEY, text); dmkTouch(); }
}
// another account takes this device over: nothing of the person before stays in memory
export function dmkForget() { DMK.d = {}; DMK.keys.clear(); clearTimeout(DMK.timer); store.del(DMK_KEY); }

// --- the account's copy ("dmkeys")
function dmkTouch() { clearTimeout(DMK.timer); DMK.timer = setTimeout(() => dmkSync(), 2000); }
const dmkAcct = () => !!account.token && !!idVault.key && accOwnsDevice();
export function dmkSync() {
  clearTimeout(DMK.timer); DMK.timer = 0;
  return (DMK.busy = worked(DMK.busy.then(dmkSync1)));
}
export const dmkFlush = () => (DMK.timer ? dmkSync() : DMK.busy);
async function dmkAccount(token) {
  const blob = await accountRpc("hive_get", { p_token: token, p_key: "dmkeys" });
  return dmkNorm(blob ? await idVault.unseal("dmkeys", blob) : null); // (throws, and writes nothing, when it doesn't open)
}
async function dmkSync1() {
  const token = account.token;
  if (!dmkAcct() || RESET.stopped || store.frozen) return;
  const acc = await dmkAccount(token);
  if (token !== account.token || store.frozen) return;
  const had = canon(dmkLoad());
  DMK.d = dmkMerge(DMK.d, acc);
  const news = canon(DMK.d) !== had;
  if (news) store.set(DMK_KEY, JSON.stringify(DMK.d));
  DMK.synced = true;
  if (canon(acc) !== canon(DMK.d)) await accountRpc("hive_set", { p_token: token, p_key: "dmkeys", p_value: await idVault.seal("dmkeys", DMK.d) });
  for (const s of S.servers.values()) if (isDm1(s) && s.ready) { if (news) enqueue(s, () => dmkReplay(s)); dmkUnlock(s); }
}
// is my fresh private key in the account? (two devices that save at the same moment: one of them wins, so look again)
async function dmkPush(sid, pub) {
  for (let i = 0; i < 3; i++) {
    await dmkSync();
    const d = (await dmkAccount(account.token))[sid];
    if (d && d.o[pub]) return true;
  }
  return false;
}

// --- making the keys
const pubPair = (s, mine, theirs) => (ID.uid < s.dm.uid ? [mine, theirs] : [theirs, mine]);
async function kidOfPair(s, mine, theirs) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode("hive/dm/turn-id|" + pubPair(s, mine, theirs).join("|")));
  return b64u(new Uint8Array(h)).slice(0, 12);
}
async function pairKeys(s, mine, d, theirs) {
  const raw = unb64u(mine);
  const priv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33)), d }, ECDH, false, ["deriveBits"]);
  const pub = await crypto.subtle.importKey("raw", unb64u(theirs), ECDH, false, []); // (throws when it isn't a point of the curve)
  const dh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  const ikm = new Uint8Array([...dh, ...unb64u(s.secret)]), pair = pubPair(s, mine, theirs).join("|");
  const key = async (lane) => b64u(await hkdfRaw(ikm, "hive/dm/turn/v1|" + lane + "|" + pair));
  return [await key("m"), await key("x")];
}
export function dmKeyWhy(s, m, actor) {
  if (!isDm1(s)) return "only in a direct message";
  if (!actor || (actor !== s.me && actor !== s.dm.uid)) return "not one of the two people";
  return fitsRe(EK_RE, m.pub) ? null : "bad key";
}
// a dm-key row of the settings log, in order (also on every replay). s.g.dmk: {me, peer: the newest of each, all: theirs, kid, n}
export async function dmKeyApply(s, e, actor) {
  const g = (s.g.dmk ||= { me: null, peer: null, all: [], kid: null, n: 0 }), at = Date.parse(e.at) || nowMs(), pub = e.m.pub, before = canon(dmkOf(s.id));
  const mine = actor === s.me;
  g[mine ? "me" : "peer"] = { pub, id: e.id, at };
  if (!mine) { g.all.push(pub); if (g.all.length > 30) g.all.shift(); }
  if (mine && !dmkOf(s.id).o[pub]) dmkLoad(); // (made in another tab)
  const d = dmkOf(s.id);
  if (mine) for (const [p, x] of Object.entries(d.o)) {
    if (p === pub) x[2] = e.id;
    else if (x[2] && x[2] < e.id && !x[3]) x[3] = at;
  }
  if (g.me && g.peer) {
    s.dmkOn = true; // (s.g starts over on every replay, this stays)
    g.kid = await kidOfPair(s, g.me.pub, g.peer.pub); g.n = e.id;
    for (const [kid, x] of Object.entries(d.e)) if (kid !== g.kid && x[2] < e.id && !x[3]) x[3] = at; // the pair before this one ended here
    const own = d.o[g.me.pub], has = d.e[g.kid];
    if (has && has[2] < e.id) has[2] = e.id;
    if (own && !has) {
      try { const [m, x] = await pairKeys(s, g.me.pub, own[0], g.peer.pub); d.e[g.kid] = [m, x, e.id, 0]; }
      catch (err) { console.warn("a DM key that doesn't work:", err && err.message); }
    }
  }
  if (canon(d) !== before) dmkSave();
}

// my other device's keys came in after its rows: the log's dm-key rows again, now that the pairs can be worked out
async function dmkReplay(s) {
  s.g.dmk = null;
  for (const e of s.metaLog) if (e.m.k === "dm-key" && e.ver.ok && !dmKeyWhy(s, e.m, e.ver.uid)) await dmKeyApply(s, e, e.ver.uid);
}

// --- using them
// the newest pair I have a key for: [kid, entry], or null (no turn yet)
function best(s) {
  let out = null;
  for (const [kid, x] of Object.entries(dmkOf(s.id).e)) if (!out || x[2] > out[1][2]) out = [kid, x];
  return out;
}
// how a row of this DM's channel is sealed: {d: kid, lane}, or null (not a 1-on-1 DM, or no turn yet: the first key)
export async function dmkLayer(s, exp) {
  if (!isDm1(s)) return null;
  dmkCare(s);
  let b = best(s);
  if (!b) {
    if (!s.dmkOn) return null;
    await dmkSync(); // there was a turn, but this device has no key: the account's, else a turn of my own. Never back to the first key
    await enqueue(s, () => {}); // (its replay)
    b = best(s);
    if (!b && await dmkTurn(s).catch((e) => { console.error(e); return false; })) b = best(s);
    if (!b) throw quietError("Couldn't get this conversation's newest key. Check your connection and try again.");
  }
  return { d: b[0], lane: exp != null && b[1][1] ? "t" : "d" };
}
// the AES key; null: I don't have it (yet); undefined: it was deleted
export async function dmkKey(s, kid, lane) {
  if (!isDm1(s) || !KID12.test(kid)) return undefined;
  const at = lane === "t" ? 1 : 0;
  let x = dmkOf(s.id).e[kid];
  if (!x) x = dmkLoad()[s.id]?.e[kid]; // (another tab has it)
  if (!x) x = await pairFor(s, kid);
  if (!x) return null;
  if (!x[at]) return undefined;
  const c = s.id + kid + lane;
  if (!DMK.keys.has(c)) DMK.keys.set(c, await aesKey(unb64u(x[at])));
  return DMK.keys.get(c);
}
// a pair that isn't in my log's order (their app hadn't seen my newest key yet): one of my keys still here, one of theirs
async function pairFor(s, kid) {
  const d = dmkOf(s.id), g = s.g.dmk;
  if (!g) return null;
  for (const [mine, o] of Object.entries(d.o)) for (const theirs of g.all) {
    if (await kidOfPair(s, mine, theirs) !== kid) continue;
    const [m, x] = await pairKeys(s, mine, o[0], theirs);
    d.e[kid] = [m, x, 1, 0]; // (first row 1: not the one I seal with, unless the log says so later; the next turn ends it)
    dmkSave();
    return d.e[kid];
  }
  return null;
}
// rows I can't open yet: another of my devices made the key, the account has it (or gets it in a moment)
export function dmkWant(s) {
  if (s.dmkWait) return;
  s.dmkWait = (async () => {
    for (const ms of [300, 3000, 15000, 60000]) {
      await sleep(ms);
      if (!S.servers.has(s.id) || !waiting(s)) return;
      await dmkSync();
      await dmkUnlock(s);
      if (!waiting(s)) return;
    }
    if (DMK.told.has(s.id)) return;
    DMK.told.add(s.id);
    toast("Some messages here need a key this device doesn't have yet. Open Hive on the device you used last, then reload here.", { ms: 12000 });
  })().catch((e) => console.error(e)).finally(() => { s.dmkWait = null; });
}
const waiting = (s) => s.locked.some((r) => /^[dt]/.test(r.iv));
function dmkUnlock(s) {
  const have = (r) => { const kid = String(r.iv).slice(1, 13); return !!dmkOf(s.id).e[kid]; };
  return enqueue(s, () => (s.locked.some(have) ? unlockRows(s) : null)); // (after the replay above)
}

// --- turning
// every day a DM is used; less often once the kept keys fill the account's room for them (256 KB)
function turnEvery() { const n = (store.get(DMK_KEY) || "").length; return n > 140e3 ? 30 * 86400e3 : n > 80e3 ? 7 * 86400e3 : 86400e3; }
function turnDue(s) {
  const r = peerOf(s.dm.uid), g = s.g.dmk, own = g && g.me;
  if (!s.ready || s.gone || !S.servers.has(s.id) || !r || r.blk || blockedBy(r) || !(r.st === "friend" || dmOpen(r)) || RESET.stopped || store.frozen) return false;
  return !own || nowMs() - own.at > turnEvery() || !dmkOf(s.id).o[own.pub]; // (the last: made by a device that is gone)
}
// may this device make one? With an account only when the account can keep it, or my other devices couldn't read along
function mayTurn() {
  const id = store.json("hive-identity", null);
  return account.token || (id && id.acct) ? dmkAcct() : true;
}
export function dmkCare(s, ms = 1500 + Math.random() * 2500) {
  if (!isDm1(s) || s.dmkTimer) return;
  s.dmkTimer = setTimeout(async () => {
    s.dmkTimer = 0;
    try {
      const due = async () => { let d = false; await enqueue(s, () => { d = turnDue(s); }); return d; }; // (not in the middle of a replay)
      if (!mayTurn() || !(await due())) return;
      if (dmkAcct() && !(DMK.synced && dmkOf(s.id).o[(s.g.dmk && s.g.dmk.me || {}).pub])) await dmkSync();
      if (await due()) await dmkTurn(s);
    } catch (e) { console.error(e); }
  }, ms);
}
// a fresh key of mine: kept here and in the account first, then its public half goes into the settings log
function dmkTurn(s) {
  if (s.dmkTurning) return s.dmkTurning;
  const run = async () => {
    if (!mayTurn()) return false;
    const kp = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
    const pub = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))), { d } = await crypto.subtle.exportKey("jwk", kp.privateKey);
    dmkOf(s.id).o[pub] = [d, nowMs(), 0, 0];
    dmkSave();
    if (dmkAcct() && !(await dmkPush(s.id, pub))) return false; // (never posted: it goes away by itself)
    await sendMeta(s, { k: "dm-key", pub });
    return true;
  };
  // one tab at a time; the second one finds it done
  const locked = navigator.locks ? navigator.locks.request("hive-dmk|" + ID.uid + "|" + s.id, run) : run();
  s.dmkTurning = Promise.resolve(locked).finally(() => { s.dmkTurning = null; });
  return s.dmkTurning;
}
// for the conversation's menu: {on, at: when the key last changed}
export function dmkState(s) { const g = isDm1(s) && s.g.dmk; return { on: !!(g && g.kid), at: g && g.kid ? Math.max(g.me.at, g.peer.at) : 0 }; }
export function dmkTest() { return { DMK, dmkOf, dmkNorm, dmkMerge, dmkTurn, dmkSync, dmkSave, dmkLoad, dmkKey, best, turnDue, dmKeyWhy, encryptFile, decryptFile }; } // (demo hooks)

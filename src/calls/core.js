import { clean, enc, fitsRe, UID_RE } from "../shared/basics.js";
import { isBotIn, P, permsIn } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckCur, EK_RE, layerOf } from "../shared/keys.js";
import { cfg, DEMO } from "../core/constants.js";
import { b64u, store, unb64u } from "../core/helpers.js";
import { aesKey, hkdfHex, hkdfRaw, seal, unseal } from "../core/crypto.js";
import { canon, CLOCK, ECDH, ECDSA_SIG, importPk, signEvent } from "../core/identity.js";
import { curEpoch, gated, locked, sealLive, unsealLive } from "../protected/keys.js";
import { chanLayer, ckKey } from "../channels/keys.js";
import { isStageChan } from "../channels/forums.js";
import { trackMe } from "../chat/live.js";
import { sbIn } from "./board.js";
import { callsDrawn } from "./view.js";

// ---------- calls: who is in one, and their keys ----------
// A call belongs to a channel: a voice channel, or a DM's or group's one channel. Sound and video go through a LiveKit
// server of our own (tools/calls-server/), which passes them on and can't read them. This module is everything that
// server must not have a part in: who is in the call, and the keys. room.js talks to the server, view.js draws.
//
// Who is in it: my presence (trackMe) carries `call` while I'm in one:
//   {ch, id, pk, at, mu?, df?, v?, sc?, h?}  ch: the channel, id: my random name on the call server (a new one every time I
//   join), pk: a public key made for this call, at: when I joined, mu/df/v/sc: muted, deafened, camera on, sharing, a raised hand on a stage.
// Presence is signed (signEvent) and sealed with the server's key; in a private channel `call` is sealed once more with
// the channel's own key ({iv: "c<v>:…", ct}), so the others only see that I'm in some call. Older apps ignore it.
//
// The room's number on the call server (roomOf) is derived from the key the channel is sealed with. Whoever can't read
// the channel can't find the room, and when that key changes (someone was kicked, or lost the channel) everyone moves
// to a new one that the person can't follow to.
//
// The keys: everyone encrypts what they send with a key of their own, 32 random bytes made here. It goes to each other
// person in the call as {k: "keys", ch, id, n, w: {<their id>: {iv, ct}}} over the server's realtime channel (conn.call),
// signed, sealed like the channel, and inside that wrapped for that one person: ECDH between the two pk's of this call
// (pairKey). The private halves only ever exist in the two tabs' memory, so when the call is over nobody can open what
// was said in it, not even with every key Hive keeps. When someone comes or goes everyone makes a new key (rotate):
// whoever left can't hear what follows, whoever comes can't hear what was before.
// n counts my keys; LiveKit's frames say which one they use as n % 16.
export const CALL = { me: null }; // the call this tab is in: see newCall
export const KEY_RING = 16;
const CALL_ID_RE = /^[A-Za-z0-9_-]{12,24}$/;
const GRACE = 6000; // a presence entry gone this long means that person left (a phone that switches networks is back before)
const CALL_FRESH = 2 * 60e3; // a key message older than this is a copy someone kept
const SWITCH_MS = 700; // my new key is used this long after it was sent, so nobody misses a word

// the call server's address (config.js callsUrl; in demo mode localStorage "hive-demo-calls", for tests). "": no calls
export function callsUrl() {
  const u = DEMO ? store.get("hive-demo-calls") || "" : cfg.callsUrl || "";
  return /^https:\/\/[a-z0-9.-]+$/.test(u) || (DEMO && /^http:\/\/localhost:\d+$/.test(u)) ? u : "";
}

// --- who may be in a channel's call: whoever may write there. AI members never
export function callAllowed(s, uid, ch) {
  const c = s.channels.get(ch);
  if (!c || c.plain || !uid || !s.g || isBotIn(s.g, uid)) return false;
  const need = P.VIEW_CHANNEL | (isStageChan(s, ch) ? 0 : P.SEND); // (listening on a stage: whoever sees the channel)
  if ((permsIn(s.g, uid, ch, Date.now() + CLOCK.off) & need) !== need) return false;
  if (!s.g.secured) return true;
  const r = s.g.roster.get(uid);
  return !r || !r.left; // (someone who just joined may not be in the roster yet: they have the key, and signed)
}

// --- stage channels (stage.js): who runs one, and who may be heard and seen in the call (elsewhere: everyone in it)
const permsNow = (s, uid, ch) => permsIn(s.g, uid, ch, Date.now() + CLOCK.off);
export const callHost = (s, uid, ch) => !s.dm && !!(permsNow(s, uid, ch) & P.MANAGE_CHANNELS);
export function callSpeaks(s, uid, ch) {
  if (!isStageChan(s, ch)) return true;
  return !!(permsNow(s, uid, ch) & P.SEND) && (callHost(s, uid, ch) || ((chanOf(s.g, ch) || {}).spk || []).includes(uid));
}
export const callMax = (s, ch) => (isStageChan(s, ch) ? 100 : 25);

// --- the channel's key, for the room and for sealing
// a private channel's own key, else the server's current one
function chanRaw(s, ch) {
  const l = chanLayer(s, ch);
  if (l) return (s.ks.c[ch] || {})[l.kid] || null;
  if (ckCur(s.g, ch)) return null;
  const e = gated(s) ? curEpoch(s) : 0;
  return e ? s.ks.k[e] || null : s.secret;
}
export async function roomOf(s, ch) {
  const raw = locked(s) ? null : chanRaw(s, ch);
  return raw ? hkdfHex(unb64u(raw), "hive/call-room/v1|" + s.id + "|" + ch) : null;
}
async function sealCall(s, ch, aad, obj) {
  const l = chanLayer(s, ch);
  if (!l) return sealLive(s, aad, obj);
  const key = await ckKey(s, ch, l.kid);
  if (!key) return null;
  const r = await seal(key, aad, obj);
  return { iv: "c" + l.v + ":" + r.iv, ct: r.ct };
}
// → {ch, m}: ch is the private channel whose current key opened it (null: the server's key did). null: not for me
async function openCall(s, aad, iv, ct) {
  const l = layerOf(iv);
  if (l.L !== "c") return { ch: null, m: await unsealLive(s, aad, iv, ct) };
  for (const ch of s.g && s.g.ckeys ? s.g.ckeys.keys() : []) {
    const cur = ckCur(s.g, ch), key = cur && cur.v === l.cv ? await ckKey(s, ch, cur.kid) : null;
    if (key) try { return { ch, m: await unseal(key, aad, l.iv, ct) }; } catch {}
  }
  return null;
}
// what says it is about channel m.ch has to be sealed the way that channel is
const sealedRight = (s, o) => !!o && !!o.m && typeof o.m === "object" && typeof o.m.ch === "string" && o.ch === (ckCur(s.g, o.m.ch) ? o.m.ch : null);

// --- presence, out: what trackMe adds
export async function callPresence(s) {
  const c = CALL.me;
  if (!c || c.s !== s || !c.id) return {};
  const me = { ch: c.ch, id: c.id, pk: c.pk, at: c.at, ...(c.muted ? { mu: 1 } : {}), ...(c.deaf ? { df: 1 } : {}), ...(c.cam ? { v: 1 } : {}), ...(c.screen ? { sc: 1 } : {}), ...(c.hand ? { h: 1 } : {}) };
  if (!ckCur(s.g, c.ch)) return { call: me };
  const x = await sealCall(s, c.ch, "call:" + s.id, me);
  return x ? { call: x } : {};
}
// --- presence, in: onPresence's signed entries → s.calls: Map channel → Map call id → person
export async function callsIn(s, list, seq) {
  const next = new Map();
  for (const m of list) try { // (one that can't be read is left out by itself)
    let x = m.call, o = null;
    if (!x || typeof x !== "object") continue;
    try { o = typeof x.iv === "string" && typeof x.ct === "string" ? await openCall(s, "call:" + s.id, x.iv, x.ct) : { ch: null, m: x }; } catch {}
    if (!sealedRight(s, o)) continue;
    x = o.m;
    if (!fitsRe(CALL_ID_RE, x.id) || !fitsRe(EK_RE, x.pk) || !callAllowed(s, m.s, x.ch)) continue;
    if (!next.has(x.ch)) next.set(x.ch, new Map());
    const of = next.get(x.ch);
    if (of.size < 120 && !of.has(x.id)) of.set(x.id, { id: x.id, uid: m.s, n: clean(m.n, 30) || "someone", pk: x.pk, at: Number(x.at) || 0, mu: !!x.mu, df: !!x.df, v: !!x.v, sc: !!x.sc, h: !!x.h });
  } catch {}
  if (seq !== s.presSeq) return;
  const was = s.callsKey || "";
  s.calls = next;
  s.callsKey = JSON.stringify([...next].map(([ch, of]) => [ch, [...of.values()]]));
  if (CALL.me && CALL.me.s === s) peersIn(CALL.me);
  if (s.callsKey !== was) callsDrawn(s);
}
// the people in a channel's call, first come first
export const callPeople = (s, ch) => [...((s.calls && s.calls.get(ch)) || new Map()).values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

// --- my call
// c: {s, ch, room, id, pk, epriv, at, muted, deaf, cam, screen, peers: Map id → person (the others), keyed: ids whose key I
// have, n: my key's number, K: my key, setKey(id, raw, index): room.js's, ...room.js's own fields}
export async function newCall(s, ch, room, id) {
  const kp = await crypto.subtle.generateKey(ECDH, false, ["deriveBits"]);
  return { s, ch, room, id, pk: b64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))), epriv: kp.privateKey, at: Math.round(Date.now() + CLOCK.off),
    muted: false, deaf: false, cam: false, screen: false, speaks: callSpeaks(s, s.me, ch), hand: false, peers: new Map(), gone: new Map(), out: new Set(), keyed: new Map(), n: 0, K: null, held: [], timer: 0, chain: Promise.resolve(), asked: new Map(), told: new Map() };
}
// the others in my call changed (presence, or the call server says someone's connection is gone: c.out)
export function peersIn(c) {
  const now = Date.now(), pres = (c.s.calls && c.s.calls.get(c.ch)) || new Map();
  let changed = false;
  for (const [id, p] of pres) {
    if (id === c.id) continue;
    c.gone.delete(id);
    const old = c.peers.get(id);
    if (old && (old.uid !== p.uid || old.pk !== p.pk)) continue; // (an id belongs to whoever had it first)
    if (c.out.has(id)) continue;
    if (!old) changed = true;
    c.peers.set(id, p);
  }
  for (const [id, p] of c.peers) {
    if (pres.has(id) && !c.out.has(id)) continue;
    if (!c.gone.has(id)) { c.gone.set(id, now); setTimeout(() => { if (CALL.me === c) peersIn(c); }, GRACE + 50); }
    // no longer allowed in here (banned, timed out, the channel taken away): at once, no waiting for them to be back
    if (c.out.has(id) || now - c.gone.get(id) >= GRACE || !callAllowed(c.s, p.uid, c.ch)) { c.peers.delete(id); c.keyed.delete(id); c.gone.delete(id); changed = true; }
  }
  if (c.peers.size) { c.met ||= now; c.lastMet = now; } // (record.js: how long we talked)
  if (changed) {
    rotateSoon(c);
    const held = c.held; c.held = [];
    for (const m of held) if (now - m.got < 20000) keysIn(c, m).catch((e) => console.error(e));
  }
  return changed;
}

// --- keys
async function pairKey(c, theirPk, from, to) {
  const pub = await crypto.subtle.importKey("raw", unb64u(theirPk), ECDH, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, c.epriv, 256);
  return aesKey(await hkdfRaw(new Uint8Array(bits), "hive/call-key/v1|" + c.room + "|" + from + "|" + to));
}
const wrapAad = (c, from, to, n) => "hive/call-key|" + c.room + "|" + from + "|" + to + "|" + n;
export function rotateSoon(c, ms = 200) {
  clearTimeout(c.timer);
  c.timer = setTimeout(() => { c.chain = c.chain.then(() => (CALL.me === c ? rotate(c) : null)).catch((e) => console.error(e)); }, ms);
}
async function rotate(c) {
  if (!c.speaks) { c.K = null; return; } // (in a stage's audience: I send nothing)
  const first = !c.K, n = ++c.n;
  c.K = crypto.getRandomValues(new Uint8Array(32));
  await sendKeys(c, [...c.peers.values()]);
  const use = () => { if (CALL.me === c && c.n === n) c.setKey(c.id, c.K, n % KEY_RING); };
  if (first || !c.peers.size) await use(); else setTimeout(use, SWITCH_MS);
}
async function sendKeys(c, to) {
  if (!to.length || !c.K) return;
  const { n, K } = c, w = {};
  for (const p of to) try { w[p.id] = await seal(await pairKey(c, p.pk, c.id, p.id), wrapAad(c, c.id, p.id, n), { k: b64u(K) }); } catch (e) { console.error(e); }
  await sayCall(c, { k: "keys", n, w });
}
// signed by me, sealed like the channel. The realtime channel is down for a moment: once more a little later (and whoever
// misses a key asks for it, wantKeys)
export async function sayCall(c, body, again = 5) {
  const s = c.s, x = await sealCall(s, c.ch, "callmsg:" + s.id, await signEvent(s, "call", { ...body, ch: c.ch, id: c.id }));
  if (CALL.me !== c || !x) return;
  if (s.conn.call(x.iv, x.ct) === false && again > 0) setTimeout(() => { if (CALL.me === c && (body.k !== "keys" || body.n === c.n)) sayCall(c, body, again - 1).catch((e) => console.error(e)); }, 1500);
}
async function callSigOk(s, m) {
  if (m.v !== 2 || typeof m.sig !== "string" || typeof m.pk !== "string" || !UID_RE.test(m.s || "") || typeof m.ts !== "number" || Math.abs(Date.now() + CLOCK.off - m.ts) > CALL_FRESH) return false;
  const k = await importPk(m.pk);
  if (!k || k.uid !== m.s) return false;
  const { sig, ...rest } = m;
  try { return await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(rest) + "|" + s.id + "|call")); } catch { return false; }
}
// a message on the server's realtime channel (conn "call")
export async function onCallMsg(s, p) {
  const c = CALL.me;
  if (!c || c.s !== s || !p || typeof p.iv !== "string" || typeof p.ct !== "string") return;
  let o = null;
  try { o = await openCall(s, "callmsg:" + s.id, p.iv, p.ct); } catch { return; }
  if (!sealedRight(s, o) || o.m.ch !== c.ch || o.m.id === c.id || !(await callSigOk(s, o.m)) || CALL.me !== c) return;
  await keysIn(c, { ...o.m, got: Date.now() });
}
async function keysIn(c, m) {
  const p = c.peers.get(m.id);
  if (!p) { if (c.held.length < 100) c.held.push(m); return; } // their presence comes a moment later
  if (p.uid !== m.s) return;
  if (m.k === "want") {
    if (!Array.isArray(m.from) || !m.from.includes(c.id) || Date.now() - (c.told.get(p.id) || 0) < 1500) return;
    c.told.set(p.id, Date.now());
    return sendKeys(c, [p]);
  }
  if (!callSpeaks(c.s, p.uid, c.ch)) return; // from a stage's audience: no key, no sound
  if (m.k === "sb") return sbIn(c, p, m); // (the soundboard: board.js)
  if (m.k !== "keys" || !Number.isInteger(m.n) || m.n < 1 || m.n < (c.keyed.get(p.id) || 0)) return; // (an older key again: a copy)
  const x = m.w && typeof m.w === "object" && Object.hasOwn(m.w, c.id) ? m.w[c.id] : null;
  if (!x || typeof x.iv !== "string" || typeof x.ct !== "string") return;
  let raw;
  try { raw = unb64u((await unseal(await pairKey(c, p.pk, p.id, c.id), wrapAad(c, p.id, c.id, m.n), x.iv, x.ct)).k); } catch { return; }
  if (raw.length !== 32 || CALL.me !== c || !c.peers.has(p.id) || m.n < (c.keyed.get(p.id) || 0)) return;
  c.keyed.set(p.id, m.n);
  await c.setKey(p.id, raw, m.n % KEY_RING);
  callsDrawn(c.s);
}
// people whose key didn't reach me (a broadcast lost while a socket was down): ask them, every 3 s at most
export function wantKeys(c, force = null) {
  const now = Date.now(), from = [];
  for (const id of c.peers.keys()) {
    if ((c.keyed.has(id) && id !== force) || !callSpeaks(c.s, c.peers.get(id).uid, c.ch)) { c.asked.delete(id); continue; }
    const t = c.asked.get(id);
    if (t == null) { c.asked.set(id, now); if (id !== force) continue; }
    else if (now - t < 3000) continue;
    c.asked.set(id, now); from.push(id);
  }
  if (from.length) sayCall(c, { k: "want", from: from.slice(0, 50) }, 0).catch((e) => console.error(e));
}
// my call state (muted, camera…) changed, or I left: the others see it through presence
export const callTrack = (s, now = false) => trackMe(s, now).catch((e) => console.error(e));

import { fitsRe } from "../../src/shared/basics.js";
import { chanOf } from "../../src/shared/gov-rules.js";
import { aiModeOf } from "../../src/shared/governance.js";
import { ckAt, ckCur, ckIdOk, ckOf, keyOk, KID_RE, layerOf } from "../../src/shared/keys.js";
import { log, unb64u } from "./core.mjs";
import { aesKey, hkdfHex, kidOf, skidOf, unseal, unwrapFrom } from "./crypto.mjs";
import { govDefaults } from "./gov.mjs";
import { verifyRow } from "./identity.mjs";
import { applyEntry, rekeyTarget } from "./replay.mjs";

// ---------- keys: server key versions, private channels' keys, opening rows; the settings log replayed ----------
// --- keys (app.js: hasKey, epochKey, learnKey, absorbKeys, walkPrev, writeToken, openRow, rowAllowed)
const hasKey = (srv, e) => e === 0 || !!srv.ks.k[e];
export async function epochKey(srv, e) {
  if (srv.ek.has(e)) return srv.ek.get(e);
  const raw = srv.ks.k[e];
  if (!raw) return null;
  const key = await aesKey(unb64u(raw));
  srv.ek.set(e, key);
  return key;
}
export const gated = (srv) => !!srv.g.prot;
export const curEpoch = (srv) => (srv.g.prot ? srv.g.epoch : 0);
export const locked = (srv) => !!srv.g.prot && !hasKey(srv, srv.g.epoch);
export async function writeToken(srv, e) {
  if (e === 0) return srv.wt0;
  if (!srv.wtc.has(e)) srv.wtc.set(e, await hkdfHex(unb64u(srv.ks.k[e]), "hive/write/v2"));
  return srv.wtc.get(e);
}
// a key from an authorized key event (or a prev chain anchored in one); refused when it doesn't match the
// version's commitment (kid). Rotations from older apps have no kid: then the first key seen stays.
async function learnKey(srv, e, b64) {
  if (!(e >= 1) || !keyOk(b64)) return false;
  const ep = srv.g.epochs.find((x) => x.e === e), kid = ep && ep.kid;
  if (kid && await skidOf(b64) !== kid) return false;
  if (srv.ks.k[e] && (srv.ks.k[e] === b64 || !kid)) return false;
  srv.ks.k[e] = b64; srv.ek.delete(e); srv.wtc.delete(e);
  srv.keyGot = true;
  return true;
}
// what an AUTHORIZED key event wraps to me. There is no candidate-key prepass here: a row sealed with a
// version I learn later is opened by the next replay pass (replayMeta), so nothing an unchecked row says
// is ever used. Manage and owner tokens aren't kept: this server never moderates.
export async function absorbKeys(srv, e) {
  const m = e.m;
  if (Number.isInteger(m.e) && m.e >= 0 && Array.isArray(m.w)) {
    let mine = srv.unwraps.get(e.id);
    if (!mine) {
      mine = [];
      for (const w of m.w.slice(0, 5000)) if (w && w.u === srv.me) { const x = await unwrapFrom(srv.who, srv.pid, m.epk, w); if (x && typeof x === "object") mine.push(x); }
      srv.unwraps.set(e.id, mine);
    }
    for (const x of mine) if (x.k) await learnKey(srv, m.e, x.k);
  }
  if (m.rot && m.prev && Number.isInteger(m.e) && m.e >= 2) {
    const list = srv.prevs.get(m.e) || [];
    if (list.length < 5 && !list.some((p) => p.iv === m.prev.iv)) list.push(m.prev);
    srv.prevs.set(m.e, list);
  }
  await walkPrev(srv);
}
async function walkPrev(srv) {
  let more = true;
  while (more) {
    more = false;
    for (const [e, list] of srv.prevs) {
      if (!hasKey(srv, e) || hasKey(srv, e - 1)) continue;
      const key = await epochKey(srv, e);
      for (const pv of list) {
        try {
          const x = await unseal(key, "hive/prev|" + srv.id + "|" + e, pv.iv, pv.ct);
          if (x && await learnKey(srv, e - 1, x.k)) { more = true; break; }
        } catch {}
      }
    }
  }
}
const ckCtx = (srv, ch) => srv.pid + "|ch|" + ch;
export async function ckKey(srv, ch, kid) {
  const raw = ch && kid && srv.ks.c[ch] && srv.ks.c[ch][kid];
  if (!raw) return null;
  const k = ch + "|" + kid;
  if (!srv.ckc.has(k)) srv.ckc.set(k, await aesKey(unb64u(raw)));
  return srv.ckc.get(k);
}
export async function ckVerKey(srv, ch, v) {
  const x = ch ? (ckOf(srv.g, ch) || { vers: [] }).vers.find((y) => y.v === v) : null;
  return x ? ckKey(srv, ch, x.kid) : null;
}
export const ckHave = (srv, ch, kid) => !!(srv.ks.c[ch] && srv.ks.c[ch][kid]);
export function chanLayer(srv, chId) {
  const cur = srv.g.prot ? ckCur(srv.g, chId) : null;
  return cur ? { c: chId, v: cur.v, kid: cur.kid } : null;
}
// wraps to me in a chan-keys event; whatever the replay makes of the event, a key only counts for the
// version whose authorized kid it matches (ckVerKey)
export async function absorbChanKeys(srv, m) {
  if (!ckIdOk(m.id) || !Array.isArray(m.w) || !fitsRe(KID_RE, m.kid) || ckHave(srv, m.id, m.kid)) return false;
  for (const w of m.w.slice(0, 5000)) {
    if (!w || w.u !== srv.me) continue;
    const x = await unwrapFrom(srv.who, ckCtx(srv, m.id), m.epk, w);
    if (x && keyOk(x.k) && (await kidOf(x.k)) === m.kid) { (srv.ks.c[m.id] ||= {})[m.kid] = x.k; return true; }
  }
  return false;
}
async function walkChanPrev(srv) {
  for (const [ch, ck] of srv.g.ckeys) {
    for (let i = ck.vers.length - 1; i > 0; i--) {
      const x = ck.vers[i], y = ck.vers[i - 1];
      if (!x.prev || !ckHave(srv, ch, x.kid) || ckHave(srv, ch, y.kid)) continue;
      if (y.ai === "none") continue; // a version made while the channel was user only: never, whatever a prev offers (AI modes)
      try {
        const p = await unseal(await ckKey(srv, ch, x.kid), "hive/chprev|" + srv.id + "|" + ch + "|" + x.v, x.prev.iv, x.prev.ct);
        if (p && keyOk(p.k) && (await kidOf(p.k)) === y.kid) srv.ks.c[ch][y.kid] = p.k;
      } catch {}
    }
  }
}
// {p, L, cv} | {locked: version | "c"} | null (junk)
export async function openRow(srv, room, row, chId = null) {
  const l = layerOf(row.iv);
  const key = l.L === "c" ? await ckVerKey(srv, chId, l.cv) : l.L === "x" ? srv.kx : await epochKey(srv, l.L);
  if (!key) return { locked: l.L };
  try { return { p: await unseal(key, room, l.iv, row.ct), L: l.L, cv: l.cv || 0 }; } catch { return null; }
}
const epochAt = (g, id) => { let e = 0; for (const x of g.epochs) { if (x.at < id) e = x.e; else break; } return e; };
// may this channel row count? (protected: only through the gate after the protect event, sealed with the
// version in force at its row id or newer; a private channel's rows with its own key once it has one)
export function rowAllowed(srv, row, L, chId = null, cv = 0) {
  const g = srv.g;
  if (L === "x") return false;
  if (!g.prot || Number(row.id) <= g.prot.at) return L !== "c";
  if (row.server !== g.prot.pid) return false;
  const need = chId ? ckAt(g, chId, Number(row.id)) : 0;
  if (need || L === "c") return L === "c" && cv >= need && need > 0;
  return L === "plain" || L >= epochAt(g, Number(row.id));
}

// --- the settings log: every row is kept (srv.metaRows); each change replays all of them in id order.
// A row sealed with a key version I don't have yet is skipped; when the replay learned a key and some rows
// were skipped, it runs again (they may now open, in their place).
async function openMeta(srv, row) {
  const id = String(row.id);
  if (srv.metaOpen.has(id)) return srv.metaOpen.get(id);
  const l = layerOf(row.iv);
  if (l.L === "c") { srv.metaOpen.set(id, null); return null; } // channel keys never seal settings
  const key = l.L === "x" ? srv.kx : await epochKey(srv, l.L);
  if (!key) return { locked: l.L };
  let p;
  try { p = await unseal(key, srv.metaRoom, l.iv, row.ct); } catch { if (l.L === "x" || l.L === 0) srv.metaOpen.set(id, null); return null; }
  if (!p || typeof p !== "object" || typeof p.k !== "string") { srv.metaOpen.set(id, null); return null; }
  const o = { p, L: l.L };
  if (p.k === "rekey") o.rk = await rekeyTarget(srv, p, await verifyRow(srv, row, p));
  srv.metaOpen.set(id, o);
  return o;
}
export async function replayMeta(srv) {
  const rows = [...srv.metaRows.values()].sort((a, b) => Number(a.id) - Number(b.id));
  for (let pass = 0; pass < 10; pass++) {
    Object.assign(srv, { channels: new Map(), chOrder: [], orderPref: null, rooms: new Map(), name: null, g: govDefaults(), authHist: [], voLog: [], keyGot: false, cats: new Map(), chCat: new Map(), chMode: new Map(), catPref: null, desc: "", sset: {} });
    let held = 0;
    for (const row of rows) {
      // one bad event must never stop the replay (app.js rebuildMeta): everything after it (bans, role changes, keys) would be lost here
      try {
        const o = await openMeta(srv, row);
        if (!o) continue;
        if (o.locked != null) { held++; continue; }
        await applyEntry(srv, { id: Number(row.id), at: row.created_at, m: o.p, ver: await verifyRow(srv, row, o.p), ep: o.L, srv: row.server || null, rk: o.rk });
      } catch (e) { delete srv.g.now; log(`settings event ${row.id} skipped:`, (e && e.message) || e); }
    }
    await walkChanPrev(srv);
    srv.metaHeld = held;
    if (!srv.keyGot || !held) break;
  }
  for (const c of srv.channels.values()) if (aiModeOf(srv.g, c.id) === "none") { delete srv.ks.c[c.id]; for (const k of [...srv.ckc.keys()]) if (k.startsWith(c.id + "|")) srv.ckc.delete(k); } // a user-only channel's key: never kept, however it came (AI modes)
  for (const c of srv.channels.values()) { const x = chanOf(srv.g, c.id) || {}; c.ttl = x.ttl || 0; c.issues = x.issues === true; c.clearTo = srv.g.clears.get(c.id) || 0; }
}

import { b64u, unb64u } from "../core/helpers.js";
import { aesKey, seal, sha256hex, unseal } from "../core/crypto.js";
import { ID, UID_RE } from "../core/identity.js";
import { S } from "../core/state.js";
import { sendMeta } from "../server/lifecycle.js";
import { P, permsIn } from "../server/governance.js";
import { B64K, layerOf, locked, saveKeys, wrapList, WRAPS_PER_ROW } from "../protected/keys.js";
import { holdRow, inRoster, keyMembers, makeWraps, unwrapFrom } from "../protected/wraps.js";
import { firstHelper } from "../protected/invite-dialog.js";
import { canSee, KID_RE } from "./private.js";
import { aiModeOf, aiNewVer, aiShut } from "../server/ai-modes.js";
import { updateTitle } from "../chat/notifications.js";
import { renderRail, renderSide } from "../render/render.js";
import { renderHead, renderLog } from "../render/log.js";
import { openChannel, pickChannel } from "../ui/navigation.js";
import { curThread, T } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";

// --- the channel keys (protected servers)
export const ckOf = (g, ch) => (g && g.ckeys && g.ckeys.get(ch)) || null;
export const ckCur = (g, ch) => { const c = ckOf(g, ch); return c && c.vers.length ? c.vers[c.vers.length - 1] : null; };
// the channel key version in force at a row id (0: none, the server key)
export function ckAt(g, ch, id) { const c = ckOf(g, ch); let v = 0; if (c) for (const x of c.vers) { if (x.at < id) v = x.v; else break; } return v; }
// may uid have the channel's key? (in the roster, not banned or replaced, sees the channel)
export function ckAllowed(g, uid, ch) {
  if (!uid || g.bans.has(uid) || g.moved.has(uid)) return false;
  if (aiShut(g, uid, ch)) return false; // AI members never get a user-only channel's key, not even as the owner (AI modes)
  if (uid === g.owner) return true;
  const r = g.roster.get(uid);
  return !!r && !r.left && !!(permsIn(g, uid, ch) & P.VIEW_CHANNEL);
}
export const ckMembers = (g) => [...g.roster.values()].filter((r) => !r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid));
// is a new version due? (version 1: someone can't see it, or it's a user-only channel (AI modes); later:
// someone who has it can't anymore, or a user-only version would reach AI members now (aiNewVer))
export function ckDue(g, ch) {
  const cur = ckCur(g, ch);
  if (!cur) return aiModeOf(g, ch) === "none" || ckMembers(g).some((r) => !ckAllowed(g, r.uid, ch));
  if (aiNewVer(g, ch, cur)) return true;
  for (const [u, v] of ckOf(g, ch).access) if (v >= cur.v && !ckAllowed(g, u, ch)) return true;
  return false;
}
export function chanKeyWhy(s, g, e, actor) {
  const m = e.m;
  if (!g.prot) return "the server isn't protected";
  const c = s.channels.get(m.id);
  if (typeof m.id !== "string" || !c || c.plain) return "no such channel";
  if (!Number.isInteger(m.cv) || m.cv < 1 || !wrapList(m.w) || typeof m.epk !== "string" || !KID_RE.test(m.kid || "")) return "bad channel key event";
  if (!ckAllowed(g, actor, m.id)) return "can't see the channel";
  if (m.w.slice(0, 5000).some((w) => w && aiShut(g, w.u, m.id))) return "wraps the key to an AI member of a user-only channel"; // an older app (AI modes)
  const cur = ckCur(g, m.id), v0 = cur ? cur.v : 0;
  if (m.rot) {
    if (m.cv !== v0 + 1) return "not the next channel key version";
    return (permsIn(g, actor, m.id) & P.MANAGE_CHANNELS) || ckDue(g, m.id) ? null : "no reason to change the channel key";
  }
  if (!cur || m.cv !== v0 || m.kid !== cur.kid) return "not the current channel key";
  return actor === g.owner || (ckOf(g, m.id).access.get(actor) ?? -1) >= v0 ? null : "doesn't have the channel key";
}
export function applyChanKeys(g, e, actor) {
  const m = e.m, old = ckOf(g, m.id) || { vers: [], access: new Map() };
  const prev = m.prev && typeof m.prev.iv === "string" && typeof m.prev.ct === "string" ? { iv: m.prev.iv, ct: m.prev.ct } : null;
  const ck = { vers: m.rot ? [...old.vers, { v: m.cv, at: e.id, kid: m.kid, prev, by: actor, ai: aiModeOf(g, m.id) }] : old.vers, access: new Map(old.access) }; // ai: the mode it was made in (AI modes)
  for (const w of m.w.slice(0, 5000)) if (w && UID_RE.test(w.u)) ck.access.set(w.u, Math.max(ck.access.get(w.u) ?? -1, m.cv));
  g.ckeys.set(m.id, ck);
}
const ckCtx = (s, ch) => s.pid + "|ch|" + ch;
const kidOf = async (b64) => (await sha256hex("hive/chankey|" + b64)).slice(0, 16);
export async function ckKey(s, ch, kid) {
  const raw = ch && kid && s.ks && s.ks.c[ch] && s.ks.c[ch][kid];
  if (!raw) return null;
  const k = ch + "|" + kid;
  if (!s.ckc.has(k)) s.ckc.set(k, await aesKey(unb64u(raw)));
  return s.ckc.get(k);
}
export async function ckVerKey(s, ch, v) {
  const x = ch && s.g ? (ckOf(s.g, ch) || { vers: [] }).vers.find((y) => y.v === v) : null;
  return x ? ckKey(s, ch, x.kid) : null;
}
export const ckHave = (s, ch, kid) => !!(s.ks.c[ch] && s.ks.c[ch][kid]);
// how to seal a row of this channel: its current key, or null (the server key)
export function chanLayer(s, chId) {
  const cur = s.g && s.g.prot ? ckCur(s.g, chId) : null;
  return cur ? { c: chId, v: cur.v, kid: cur.kid } : null;
}
// a row sealed with a channel key I don't have: wait for it if I may see the channel, else drop it
// (and load the channel again if I'm let in later, see chanSeeChanged)
export function ckHold(s, row, chId, box) {
  if (layerOf(row.iv).L !== "c" || canSee(s, chId)) holdRow(s, row);
  else box.ckDropped = true;
}
// wraps to me in a chan-keys event (whatever the replay makes of it: keys only decrypt)
export async function absorbChanKeys(s, m) {
  // (a channel id, never "__proto__": this runs before the event is authorized and writes s.ks.c[m.id])
  if (typeof m.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(m.id) || m.id === "__proto__" || m.id === "constructor" || !Array.isArray(m.w) || !KID_RE.test(m.kid || "") || ckHave(s, m.id, m.kid)) return false;
  for (const w of m.w.slice(0, 5000)) {
    if (!w || w.u !== s.me) continue;
    const x = await unwrapFrom(ckCtx(s, m.id), m.epk, w);
    if (x && B64K.test(String(x.k)) && (await kidOf(x.k)) === m.kid) { (s.ks.c[m.id] ||= {})[m.kid] = x.k; saveKeys(s); return true; }
  }
  return false;
}
// older channel keys from newer ones (the prev of each accepted version)
export async function walkChanPrev(s) {
  let got = false;
  for (const [ch, ck] of s.g.ckeys) {
    for (let i = ck.vers.length - 1; i > 0; i--) {
      const x = ck.vers[i], y = ck.vers[i - 1];
      if (!x.prev || !ckHave(s, ch, x.kid) || ckHave(s, ch, y.kid)) continue;
      try {
        const p = await unseal(await ckKey(s, ch, x.kid), "hive/chprev|" + s.id + "|" + ch + "|" + x.v, x.prev.iv, x.prev.ct);
        if (p && B64K.test(String(p.k)) && (await kidOf(p.k)) === y.kid) { s.ks.c[ch][y.kid] = p.k; got = true; }
      } catch {}
    }
  }
  if (got) saveKeys(s);
  return got;
}
// before I post in a private channel: a key version that's due comes first, so nothing new goes out
// under a key someone who lost access still has
export async function ckBeforeSend(s, chId) {
  const g = s.g, c = s.channels.get(chId);
  if (!g || !g.prot || !c || c.plain || !ckAllowed(g, s.me, chId) || !ckDue(g, chId)) return;
  const cur = ckCur(g, chId);
  if (!cur || ckHave(s, chId, cur.kid)) await ckRotate(s, chId);
}
// a new version of a channel's key, for everyone who may see it (and its prev, when I have the old one).
// One at a time per channel.
export function ckRotate(s, ch) {
  s.ckRot ||= new Map();
  if (!s.ckRot.has(ch)) s.ckRot.set(ch, ckRotate1(s, ch).finally(() => s.ckRot.delete(ch)));
  return s.ckRot.get(ch);
}
async function ckRotate1(s, ch) {
  const g = s.g, cur = ckCur(g, ch), v = (cur ? cur.v : 0) + 1;
  const list = [...keyMembers(s)].filter(([u]) => ckAllowed(g, u, ch));
  if (!list.some(([u]) => u === s.me)) return false; // my ECDH key isn't out yet
  const K = b64u(crypto.getRandomValues(new Uint8Array(32))), kid = await kidOf(K);
  (s.ks.c[ch] ||= {})[kid] = K; saveKeys(s);
  // no prev when a user-only version is followed by one AI members get: they never reach the user-only history (AI modes)
  const old = cur && ckHave(s, ch, cur.kid) && !aiNewVer(g, ch, cur) ? s.ks.c[ch][cur.kid] : null;
  const prev = old ? await seal(await aesKey(unb64u(K)), "hive/chprev|" + s.id + "|" + ch + "|" + v, { k: old }) : null;
  const wraps = list.map(([u, ek]) => ({ u, ek, x: { v, k: K } }));
  for (let i = 0; i < wraps.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(ckCtx(s, ch), wraps.slice(i, i + WRAPS_PER_ROW));
    await sendMeta(s, { k: "chan-keys", id: ch, cv: v, kid, epk, w, ...(i === 0 ? { rot: true, ...(prev ? { prev } : {}) } : {}) });
    const now = ckCur(s.g, ch);
    if (!now || now.kid !== kid) return false; // someone else's new version won
  }
  return true;
}
async function ckGrant(s, ch, cur, need) {
  const K = s.ks.c[ch][cur.kid];
  for (let i = 0; i < need.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(ckCtx(s, ch), need.slice(i, i + WRAPS_PER_ROW).map(([u, ek]) => ({ u, ek, x: { v: cur.v, k: K } })));
    await sendMeta(s, { k: "chan-keys", id: ch, cv: cur.v, kid: cur.kid, epk, w });
  }
}
export function ckSoon(s, ms = null) {
  clearTimeout(s.ckTimer);
  s.ckTimer = setTimeout(() => ckTick(s).catch((e) => console.error(e)), ms ?? (firstHelper(s) === s.me ? 700 : 5000 + Math.random() * 4000));
}
// keys for private channels: version 1 when one is due, a new version when someone lost access, and
// the current one for people who can see the channel but don't have it yet
export async function ckTick(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g || !s.g.prot || locked(s) || !inRoster(s) || !ID.ek || s.ckBusy) return;
  s.ckBusy = true;
  const tried = (k) => { s.ckTry ||= new Map(); const t = s.ckTry.get(k); if (t && Date.now() - t < 60000) return true; s.ckTry.set(k, Date.now()); return false; };
  try {
    for (const c of [...s.channels.values()]) {
      const g = s.g;
      if (c.plain || !ckAllowed(g, s.me, c.id)) continue;
      const cur = ckCur(g, c.id);
      if (cur && !ckHave(s, c.id, cur.kid)) continue; // I'm waiting for it myself
      if (ckDue(g, c.id)) { if (!tried("r" + c.id + "." + (cur ? cur.v : 0))) await ckRotate(s, c.id).catch((e) => console.error(e)); continue; }
      if (!cur) continue;
      const acc = ckOf(g, c.id).access;
      const need = [...keyMembers(s)].filter(([u]) => u !== s.me && ckAllowed(g, u, c.id) && (acc.get(u) ?? -1) < cur.v && !tried("g" + c.id + u + cur.v));
      if (need.length) await ckGrant(s, c.id, cur, need).catch((e) => console.error(e));
    }
  } finally { s.ckBusy = false; }
}
// govChanged's hook: channels I just lost or got (the open one closes; rows I couldn't read load again),
// then the channel keys
export function chanSeeChanged(s) {
  if (!s.channels) return;
  const was = s.seeWas || (s.seeWas = new Map());
  let hidCur = false, changed = false;
  for (const chId of s.channels.keys()) {
    const now = canSee(s, chId), before = was.get(chId);
    was.set(chId, now);
    if (before === undefined || before === now) continue;
    changed = true;
    if (now) {
      const b = s.msgs.get(chId);
      if (b && b.ckDropped) s.msgs.delete(chId);
      if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === chId && t.box.ckDropped) t.box = { rows: [], byId: new Map(), seen: new Set(), pendingFx: new Map(), pins: new Map(), last: null, first: null, loaded: false, more: false, batch: false };
    } else {
      s.unread.delete(chId);
      if (s.mentions) s.mentions.delete(chId);
      if (s.current === chId) hidCur = true;
      const t = curThread();
      if (t && T.s === s && t.chId === chId) closeThread();
    }
  }
  if (S.current === s.id && hidCur) {
    s.current = null; pickChannel(s);
    renderSide();
    if (s.current) openChannel(s, s.current); else { renderHead(); renderLog(); }
  } else if (changed) { renderRail(); if (S.current === s.id) renderSide(); updateTitle(); }
  if (s.g && s.g.prot) ckSoon(s);
}

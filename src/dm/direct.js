import { clean, UID_RE } from "../shared/basics.js";
import { EK_RE, isStale } from "../shared/keys.js";
import { b64u, store, toast, unb64u } from "../core/helpers.js";
import { deriveServer, hkdfHex, hkdfRaw, sha256hex } from "../core/crypto.js";
import { ECDH, ID } from "../core/identity.js";
import { dbRpc } from "../core/transport.js";
import { S } from "../core/state.js";
import { addServer, applyMeta, leaveServer, sendMeta } from "../server/lifecycle.js";
import { nameOf } from "../server/rekey.js";
import { PROT, protAvailable, serverRpc } from "../protected/keys.js";
import { inRoster } from "../protected/wraps.js";
import { myProfile, rosterOf } from "../people/profiles.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { away } from "../chat/notifications.js";
import { readAt, readMs } from "../chat/read-markers.js";
import { renderRail } from "../render/render.js";
import { renderHead } from "../render/log.js";
import { openServer } from "../ui/navigation.js";
import { ensureName } from "../chat/flows.js";
import { T } from "../threads/rules.js";
import { closeThread } from "../threads/panel.js";
import { dropLocal } from "../chat/delivery.js";
import { draftsLeft } from "../composer/drafts.js";
import { DM, dmNoted, dmOpen, DMREG, groupOn, isBlocked, nowMs, peerOf, socialSave } from "./friends.js";
import { dmkCare } from "./turns.js";
import { peerName } from "./names.js";
import { inboxSend } from "./inbox.js";
import { homeSoon, openHome } from "./home.js";
import { boxNone } from "../chat/type-on.js";

// --- 1-on-1 DMs
// my ECDH private key that matches `mine` (the public key the other side used for me), else my current one
async function myEcdhFor(mine) {
  if (!mine || mine === ID.ek) return ID.epriv;
  for (const p of store.json("hive-ecdh-prev", [])) {
    try {
      const pub = await crypto.subtle.importKey("jwk", p.pub, ECDH, true, []);
      if (b64u(new Uint8Array(await crypto.subtle.exportKey("raw", pub))) === mine) return await crypto.subtle.importKey("jwk", p.priv, ECDH, false, ["deriveBits"]);
    } catch {}
  }
  return ID.epriv;
}
export async function dmSecretFor(r, mine = null) {
  const priv = await myEcdhFor(mine);
  const pub = await crypto.subtle.importKey("raw", unb64u(r.ek), ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  const [a, b] = [ID.uid, r.uid].sort();
  return b64u(await hkdfRaw(shared, "hive/dm/v1|" + a + "|" + b));
}
// The keys of all my 1-on-1 DMs, the ones not opened yet too. The other person knows our DM's key, so they could send it
// to me as a "group" (gdm) or as a server's secret link: opened as one of those, our DM would have an owner (them), who
// may delete my messages, ban me or let others write in it. So a secret from outside is looked up here first.
const secCanon = (sec) => b64u(unb64u(sec)); // (a base64url secret can be spelled in several ways)
const secCache = new Map(); // "<my key>|<uid>|<their key>" → the DM's secret, for people I have no DM with yet
async function dmSecrets() {
  const out = new Set();
  for (const r of Object.values(DM.social ? DM.social.p : {})) {
    if (r.sec) { out.add(secCanon(r.sec)); continue; }
    if (!r.ek || !ID.ek) continue;
    const k = ID.ek + "|" + r.uid + "|" + r.ek;
    if (!secCache.has(k)) { try { secCache.set(k, await dmSecretFor(r)); } catch { continue; } } // (a key that doesn't import: no DM either)
    out.add(secCache.get(k));
  }
  return out;
}
export async function isDmSecret(sec) { return (await dmSecrets()).has(secCanon(sec)); }
// our DM was open as a group or a server (an older Hive let that in): out with it, dmEnsure opens it as what it is
function dmDisplace(s) {
  if (s.dm) {
    const g = DM.social.g[s.id];
    if (g) { g.gone = Math.max(nowMs(), g.at); socialSave(); }
    dmUnload(s);
  } else leaveServer(s);
  store.del("hive-keys-" + s.id); // whatever "server keys" they handed out for it
}
const dmChanId = async (sec) => b64u(await hkdfRaw(unb64u(sec), "hive/dm/channel/v1")).slice(0, 16);
// the DM's write gate: a protected server at version 0 whose tokens both people derive from the secret
// (the same hashes from either side, so registering twice is fine). false: no gate (setup-servers.sql
// missing or unreachable): rows go in directly, like a legacy server
async function dmRegister(d, sec) {
  if (store.get(DMREG + d.id)) return true;
  if (!(await protAvailable())) return false;
  try {
    const raw = unb64u(sec);
    await serverRpc("hive_server_register", {
      p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0),
      p_manage_hash: await sha256hex(await hkdfHex(raw, "hive/dm/manage/v1")), p_owner_hash: await sha256hex(await hkdfHex(raw, "hive/dm/owner/v1")),
      p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
    });
    store.set(DMREG + d.id, "1");
    return true;
  } catch (e) {
    if (/already protected/i.test(e.message || "")) { store.set(DMREG + d.id, "1"); return true; } // registered (and maybe locked by a block): gated
    console.error(e); return false;
  }
}
// --- blocking in the database (1-on-1 DMs). While I block someone, our DM's write, manage, owner and
// knock tokens in hive_servers are random ones only my devices know (peer.bt, synced in hive-social),
// and its invites are revoked: the database refuses every row from either of us, and they can't undo
// it (their derived owner token no longer counts, and registering the id again is refused). Unblocking
// puts the derived tokens back. My app also drops rows that didn't come through the gate (dmGateRow),
// so nothing they sent under the plain server id meanwhile shows up later.
// They are told: {k:"blk"} / {k:"unblk"} in their inbox (signed), and their app sees hive_post refuse
// them. peer.bb / peer.ub: when they blocked / unblocked me (blocked while bb > ub); bbE: the DM's key
// version (epoch) then; a newer one means something changed (my next post finds out for sure).
export const blockedBy = (r) => !!r && r.bb > r.ub;
export const tokOk = (t) => !!t && typeof t === "object" && ["o", "w", "m", "k"].every((k) => typeof t[k] === "string" && t[k].length >= 32 && t[k].length <= 64);
export async function dmTokens(sec) {
  const d = await deriveServer(sec), raw = unb64u(sec);
  return { d, derived: { o: await hkdfHex(raw, "hive/dm/owner/v1"), w: d.wt0, m: await hkdfHex(raw, "hive/dm/manage/v1"), k: d.knockToken } };
}
const blockMissing = (e) => !!e && (["PGRST202", "42883"].includes(e.code) || /could not find the function/i.test(e.message || ""));
// the DM's tokens become t (auth: the owner token in force). setup-block.sql does it in one step and also
// changes the knock token and revokes invites; without it: hive_server_set_owner + hive_server_rotate
async function dmSetTokens(pid, auth, t) {
  const h = { p_write_hash: await sha256hex(t.w), p_manage_hash: await sha256hex(t.m), p_owner_hash: await sha256hex(t.o), p_knock_hash: await sha256hex(t.k) };
  if (DM.blockSql !== false) {
    try { const r = await dbRpc("hive_server_set_tokens", { p_server: pid, p_owner: auth, ...h }); DM.blockSql = true; return r; }
    catch (e) { if (!blockMissing(e)) throw e; DM.blockSql = false; console.warn("setup-block.sql isn't run: blocking leaves the DM's knock room open"); }
  }
  await serverRpc("hive_server_set_owner", { p_server: pid, p_owner: auth, p_owner_hash: h.p_owner_hash });
  const info = await serverRpc("hive_server_info", { p_server: pid });
  return serverRpc("hive_server_rotate", { p_server: pid, p_auth: t.o, p_epoch: info.epoch + 1, p_write_hash: h.p_write_hash, p_manage_hash: h.p_manage_hash });
}
// can the database lock and protect (setup-servers.sql)? No answer isn't a no: this throws then. Taken for a no, unblocking
// forgot the only tokens that open the DM again, and a new group was made without protection
export async function dmCanLock() {
  const yes = await protAvailable();
  if (PROT.sql == null) throw new Error("Couldn't reach the server. Check your connection and try again.");
  return yes;
}
// lock (on) or unlock our DM in the database. false: it can only hide (no setup-servers.sql, or no DM key)
export async function dmDbBlock(r, on) {
  if (!(await dmCanLock())) return false;
  if (!r.sec) { if (!r.ek) return false; r.sec = await dmSecretFor(r); }
  const { d, derived } = await dmTokens(r.sec);
  const tryAuth = async (list, t) => {
    let err = null;
    for (const a of list) { try { await dmSetTokens(d.pid, a, t); return; } catch (e) { err = e; if (!/owner/i.test(e.message || "")) throw e; } }
    throw err;
  };
  if (on) {
    await dmRegister(d, r.sec); // the DM has to be registered (by anyone) before it can be locked
    try { await tryAuth([derived.o, r.bt.o], r.bt); } // a second try (another device, a retry) holds r.bt already
    catch (e) { if (blockedBy(r)) return true; throw e; } // they locked it first: it's locked
    return true;
  }
  if (!tokOk(r.bt)) return true;
  await tryAuth([r.bt.o, derived.o], derived);
  return true;
}
// tell someone I block them (again, at most every 10 minutes, when they try to reach me)
export function blockTell(uid, r, live) {
  if (!live || !r.ek) return;
  const t = DM.told.get(uid) || 0;
  if (Date.now() - t < 600000) return;
  DM.told.set(uid, Date.now());
  inboxSend(uid, r.ek, { k: "blk", n: S.name }).catch((e) => console.error(e));
}
// what the DM shows me while they block me
export function dmBlockNote(s) {
  if (!s || !s.dm || s.dm.kind !== "dm") return "";
  const r = peerOf(s.dm.uid);
  if (r && r.blk) return `You blocked ${peerName(s.dm.uid)}. Unblock them to send messages here.`;
  return blockedBy(r) ? `${peerName(s.dm.uid)} blocked you. You can't send messages here.` : "";
}
// hive_post refused me in a 1-on-1 DM: its tokens only change when one of us blocks the other
async function dmRefused(s) {
  const r = peerOf(s.dm.uid);
  if (!r || r.blk) return;
  const fresh = !blockedBy(r);
  if (fresh) { r.bb = nowMs(); r.bbE = null; socialSave(); }
  await dmBlockEpoch(s, r);
  if (fresh) toast(dmBlockNote(s));
  if (S.current === s.id) renderHead();
  // what I tried to send stays unsent: no Retry that would post it once they unblock me
  setTimeout(() => {
    const box = s.msgs.get(dmChan(s));
    for (const m of box && box.local ? [...box.local.values()] : []) if (m.state === "failed") dropLocal(s, m);
  }, 6000);
}
// the DM's key version while they block me; a newer one later: they changed something (unblocked)
export async function dmBlockEpoch(s, r) {
  if (!blockedBy(r) || !s.dm.gate) return;
  let info;
  try { info = await serverRpc("hive_server_info", { p_server: s.pid }); } catch (e) { console.error(e); return; }
  if (!Number.isInteger(info && info.epoch)) return;
  if (r.bbE == null) { r.bbE = info.epoch; socialSave(); }
  else if (info.epoch > r.bbE) { r.ub = nowMs(); r.bbE = null; socialSave(); if (S.current === s.id) renderHead(); }
}
// handleRowInner's hook: a gated DM only takes rows that came through the gate
export const dmGateRow = (s, row) => !(s.dm.kind === "dm" && s.dm.gate && row.server && row.server !== s.pid);
export function dmBlockRedraw(uid) {
  const s = dmServerOf(uid);
  if (s && S.current === s.id) renderHead();
  homeSoon();
}

// addServer's hook for DM and group servers (before the settings log is read)
export function dmInit(s, dm) {
  s.dm = dm;
  if (s.g) s.g.dm = true; // AI modes: not in DMs and groups
  if (dm.gate) s.preProt = true; // every row through hive_post with the version-0 write token
}
// the 1-on-1 DM's channel: no settings row makes it (rebuildMeta adds it again before every replay)
export async function dmChannel(s) {
  if (s.dm && s.dm.ch && !s.channels.has(s.dm.ch)) await applyMeta(s, { k: "channel", id: s.dm.ch, name: "dm" });
}
export const dmChan = (s) => (s && s.dm ? s.dm.ch || s.chOrder[0] || null : null);
export function dmEnsure(r) {
  if (DM.loading.has(r.uid)) return DM.loading.get(r.uid);
  const job = (async () => {
    if (!r.sec) { r.sec = await dmSecretFor(r); socialSave(); }
    const d = await deriveServer(r.sec);
    let s = S.servers.get(d.id);
    if (s && !(s.dm && s.dm.kind === "dm")) { dmDisplace(s); s = null; }
    if (!s) {
      const gate = await dmRegister(d, r.sec);
      s = await addServer(r.sec, r.n || "Direct message", Date.now(), { dm: { kind: "dm", uid: r.uid, ch: await dmChanId(r.sec), gate } });
      await dmChannel(s);
      const send = s.conn.send; // refused by the gate: they blocked me (blocking in the database)
      s.conn.send = async (...a) => { try { return await send(...a); } catch (e) { if (isStale(e)) dmRefused(s).catch((x) => console.error(x)); throw e; } };
    }
    if (blockedBy(r)) dmBlockEpoch(s, r).catch((e) => console.error(e));
    DM.byUid.set(r.uid, s.id);
    await dmLoad(s);
    dmkCare(s); // (a DM's changing keys: my first one, or a new one when it's time)
    return s;
  })().finally(() => DM.loading.delete(r.uid));
  DM.loading.set(r.uid, job);
  return job;
}
// history, and the unread count since my read marker (live rows count by themselves)
export async function dmLoad(s) {
  const ch = dmChan(s);
  if (!ch || !s.channels.has(ch)) return;
  await loadChannel(s, ch);
  const box = boxFor(s, ch), mark = readMs(readAt(ch));
  const n = box.rows.filter((m) => m.s !== s.me && !m.deleted && !m.local && readMs(m.at) > mark).length;
  if (n && !(S.current === s.id && !away())) { s.unread.set(ch, Math.max(n, s.unread.get(ch) || 0)); renderRail(); }
  homeSoon();
}
// closes a DM or group server here without leaving it (blocked, left elsewhere)
export function dmUnload(s) {
  if (T.s === s) closeThread();
  try { s.conn.close(); } catch {}
  S.servers.delete(s.id);
  if (s.dm && s.dm.uid && DM.byUid.get(s.dm.uid) === s.id) DM.byUid.delete(s.dm.uid);
  draftsLeft();
  if (S.current === s.id) openHome(true); else homeSoon();
}
// leaveServer's hook for DM and group servers (instead of the account's server list). Left now is later than I came in (dmNoted)
export function dmLeft(s, at = 0) {
  if (s.dm && s.dm.kind === "group" && DM.social) {
    const g = DM.social.g[s.id];
    if (g && groupOn(g)) { g.gone = at || Math.max(nowMs(), g.at); socialSave(); }
  }
  if (s.dm && s.dm.uid) DM.byUid.delete(s.dm.uid);
}
export const dmServerOf = (uid) => { const id = DM.byUid.get(uid); return (id && S.servers.get(id)) || null; };
// handleRowInner's hook: blocked people's rows don't count; a 1-on-1 DM only takes the two of us;
// a new message (mine from another device too) puts the DM back in the list
export function dmRowOk(s, p, live, kind) {
  const from = String(p.s || ""), liveMsg = live && kind === "msg";
  if (isBlocked(from)) return false;
  if (s.dm.kind === "dm" && from !== s.me && from !== s.dm.uid) return false;
  if (liveMsg && s.dm.kind === "dm") {
    const r = peerOf(s.dm.uid);
    if (r && !dmOpen(r)) dmNoted(r, true);
  }
  if (liveMsg) dmkCare(s);
  if (kind === "msg") homeSoon(); // the list's preview
  return true;
}
// open (or start) the DM with uid. info: what a server roster says about them {ek, n}
export async function dmOpenWith(uid, info = {}) {
  if (!DM.social || uid === ID.uid || !UID_RE.test(uid || "")) return;
  const r = peerOf(uid, true);
  if (r.blk) return toast(`You blocked ${peerName(uid)}. Unblock them first (Home → Friends → Blocked)`);
  if (EK_RE.test(info.ek || "") && info.ek !== r.ek) { r.ek = info.ek; r.seen = nowMs(); }
  if (info.n && !r.n) r.n = clean(info.n, 30);
  if (!r.ek) return toast(`${peerName(uid)} needs to open a newer Hive before you can message them`);
  if (!(await ensureName())) return;
  dmNoted(r, true);
  const stay = boxNone(); // (a new one takes a moment)
  let s;
  try { s = await dmEnsure(r); } catch (e) { console.error(e); stay(); return toast("Couldn't open the conversation: " + e.message); }
  await openServer(s.id, dmChan(s));
  if (!inRoster(s)) await sendMeta(s, { k: "member", name: S.name, ...myProfile(s) }).catch((e) => console.error(e)); // my name and picture there
  if (!r.hello && !blockedBy(r)) { // tells their Hive about it (they may not be my friend, so not listening yet)
    try { await inboxSend(uid, r.ek, { k: "dm", n: S.name, ek: ID.ek, rek: r.ek }); r.hello = true; socialSave(); }
    catch (e) { console.error(e); }
  }
}
export function dmOpenFrom(s, uid) {
  if (s && s.dm && s.dm.uid === uid) return openServer(s.id, dmChan(s));
  const r = rosterOf(s, uid);
  return dmOpenWith(uid, { ek: r && r.ek, n: (r && r.name) || nameOf(s, uid) });
}
export function dmClose(s) {
  const r = s.dm && s.dm.uid && peerOf(s.dm.uid);
  if (r) dmNoted(r, false);
  if (S.current === s.id) openHome(); else homeSoon();
}

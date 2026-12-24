import { permsIn } from "../shared/governance.js";
import { EK_RE, KEY_KINDS, MSG_MOD } from "../shared/keys.js";
import { b64u, rand, toast, unb64u } from "../core/helpers.js";
import { aesKey, hkdfRaw, seal, sha256hex, unseal } from "../core/crypto.js";
import { ECDH, ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { enqueue, sendMeta } from "../server/lifecycle.js";
import { handleRow, isOwner, rebuildMeta } from "../server/governance.js";
import { govChanged } from "../server/rekey.js";
import {
  candAdd, candKeys, epochKey, hasKey, learnKey, PROT, protAvailable, saveKeys, serverRpc, skidOf, sleep, WRAPS_PER_ROW,
  writeToken,
} from "./keys.js";
import { quietError } from "../server/role-picker.js";
import { renderServerSettings, SD } from "../server/settings-dialog.js";
import { absorbChanKeys, walkChanPrev } from "../channels/keys.js";
import { readMeta } from "../server/settings-logs.js";
import { renderSide } from "../render/render.js";
import { renderHead, scheduleRender } from "../render/log.js";
import { confirmBox } from "../ui/dialogs.js";

// --- wrapping keys to people (ECDH P-256 + HKDF + AES-GCM)
export async function wrapKeyFor(priv, pubB64, u, ctx) {
  const pub = await crypto.subtle.importKey("raw", unb64u(pubB64), ECDH, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
  return aesKey(await hkdfRaw(shared, "hive/wrap/v1|" + ctx + "|" + u));
}
// list: [{u, ek, x: what they get}] -> {epk, w}
export async function makeWraps(ctx, list) {
  const eph = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const epk = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey)));
  const w = [];
  for (const r of list) {
    try {
      const key = await wrapKeyFor(eph.privateKey, r.ek, r.u, ctx);
      const b = await seal(key, "hive/wrap|" + ctx + "|" + r.u, r.x);
      w.push({ u: r.u, iv: b.iv, ct: b.ct, ...(r.x.m ? { m: 1 } : {}), ...(r.x.o ? { o: 1 } : {}) });
    } catch (e) { console.error("couldn't wrap for", r.u, e); }
  }
  return { epk, w };
}
export async function unwrapFrom(ctx, epk, w) {
  if (typeof epk !== "string" || !w || typeof w.iv !== "string" || typeof w.ct !== "string") return null;
  for (const priv of [ID.epriv, ...(ID.eprev || [])]) {
    if (!priv) continue;
    try { return await unseal(await wrapKeyFor(priv, epk, w.u, ctx), "hive/wrap|" + ctx + "|" + w.u, w.iv, w.ct); } catch {}
  }
  return null;
}
// What a key event gives me. auth: null in the first load's prepass, when nobody has checked who sent
// it yet: its keys only become candidates (candAdd). Else {actor, g, id}, from applyEntry once the
// replay authorized and applied the event: the key is mine (learnKey checks it against the
// commitment), the manage token comes only from the owner or a moderator and never over one I have,
// the owner token only from the owner. Anyone with the secret can post a key event under the old
// server id, so nothing a row says counts before the replay has accepted it (a kicked member used
// to plant a key of their own that way). True when I learned a server key I didn't have.
export async function absorbKeys(s, m, auth) {
  let got = false;
  if (auth && s.absorbed.has(auth.id)) return false;
  if (Number.isInteger(m.e) && m.e >= 0 && Array.isArray(m.w)) {
    for (const w of m.w.slice(0, 5000)) {
      if (!w || w.u !== s.me) continue;
      const x = await unwrapFrom(s.pid, m.epk, w);
      if (!x || typeof x !== "object") continue;
      if (!auth) { if (x.k && candAdd(s, m.e, x.k)) got = true; continue; }
      const { actor, g } = auth, owner = actor === g.owner;
      const fresh = !!x.k && await learnKey(s, g, m.e, x.k); // (replaces a key of an unfinished key change: its manage token goes too)
      if (fresh) got = true;
      if ((owner || isModIn(g, actor)) && typeof x.m === "string" && x.m.length >= 32 && (!s.ks.m[m.e] || fresh)) { s.ks.m[m.e] = x.m; saveKeys(s); }
      if (owner && typeof x.o === "string" && x.o.length >= 32 && s.ks.o !== x.o) { s.ks.o = x.o; saveKeys(s); }
    }
  }
  if (auth) s.absorbed.add(auth.id);
  if (m.rot && m.prev && Number.isInteger(m.e) && m.e >= 2) {
    const prevs = auth ? s.prevs : s.prevsC, list = prevs.get(m.e) || [];
    if (list.length < 5) list.push(m.prev);
    prevs.set(m.e, list);
  }
  if (auth && await walkPrev(s)) got = true;
  return got;
}
// older keys from newer ones (a fake prev can't open under the real K_e, so every candidate is tried).
// cand: over the prepass's candidate keys and prevs instead of mine
async function walkPrev(s, cand = false) {
  const prevs = cand ? s.prevsC : s.prevs, have = (e) => (cand ? e === 0 || s.kc.has(e) : hasKey(s, e));
  let got = false, more = true;
  while (more) {
    more = false;
    for (const [e, list] of prevs) {
      if (!have(e) || (!cand && have(e - 1))) continue;
      const keys = cand ? await candKeys(s, e) : [await epochKey(s, e)];
      pv: for (const pv of list) for (const key of keys) {
        try {
          const x = await unseal(key, "hive/prev|" + s.id + "|" + e, pv.iv, pv.ct);
          if (x && (cand ? candAdd(s, e - 1, x.k) : await learnKey(s, s.g, e - 1, x.k))) { got = more = true; if (!cand) break pv; }
        } catch {}
      }
    }
  }
  return got;
}
// the first load of the settings log: find my keys before the replay needs them
export async function keyPrepass(s, rows) {
  for (const r of rows) {
    if (typeof r.iv !== "string" || !r.iv.startsWith("x:")) continue;
    try {
      const m = await unseal(s.kx, s.metaRoom, r.iv.slice(2), r.ct);
      if (m && KEY_KINDS.has(m.k)) await absorbKeys(s, m, null);
    } catch {} // (junk, or odd things from a changed app: the log is read all the same)
  }
  await walkPrev(s, true);
}
// rows that came before their key: again, now that I may have it (the settings log rebuilt once)
export function holdRow(s, row) { if (s.locked.length < 3000) s.locked.push(row); }
export async function unlockRows(s) {
  const rows = s.locked.splice(0).sort((a, b) => Number(a.id) - Number(b.id));
  if (!rows.length) return;
  s.metaDefer = true;
  try {
    for (const r of rows) {
      const id = String(r.id);
      if (r.room === s.metaRoom) s.metaSeen.delete(id);
      else {
        const chId = s.rooms.get(r.room), b = chId && s.msgs.get(chId);
        if (b) b.seen.delete(id);
        const tid = s.thr && s.thr.rooms.get(r.room), t = tid && s.thr.byId.get(tid);
        if (t) t.box.seen.delete(id);
      }
      await handleRow(s, r, false);
    }
  } finally { s.metaDefer = false; }
  if (s.metaDirty) { s.metaDirty = false; await rebuildMeta(s); }
  if (s.ready && S.current === s.id) { renderSide(); renderHead(); scheduleRender(); }
  if (s.ready) govChanged(s); // e.g. my roster entry (with my ECDH key) now that I can post again
}
// my ECDH key changed (account sync): look for wraps to the new one
export function protRescan(s) {
  if (!s.metaLog) return;
  enqueue(s, async () => {
    s.absorbed.clear(); s.keyGot = false;
    await rebuildMeta(s); // key events are absorbed again as they're applied (applyEntry → absorbKeys)
    let got = s.keyGot; s.keyGot = false;
    for (const e of s.metaLog) if (e.m.k === "chan-keys" && await absorbChanKeys(s, e.m)) got = true;
    if (await walkChanPrev(s)) got = true;
    if (await walkPrev(s) || got) await unlockRows(s);
  });
}

// --- who gets keys
// everyone in the roster who hasn't left, isn't banned and has published an ECDH key; and me
export function keyMembers(s) {
  const g = s.g, out = new Map();
  if (ID.ek) out.set(s.me, ID.ek); // first: the first row of a key change carries my own wrap, so my next rows count
  for (const r of g.roster.values()) if (!r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid) && EK_RE.test(r.ek || "") && r.uid !== s.me) out.set(r.uid, r.ek);
  return out;
}
// in the roster without an ECDH key (an older app): left out of key changes until they open a new one
export function keyless(s) { const g = s.g; return [...g.roster.values()].filter((r) => !r.left && !g.bans.has(r.uid) && !g.moved.has(r.uid) && r.uid !== s.me && !EK_RE.test(r.ek || "")); }
export const isModIn = (g, uid) => uid === g.owner || !!(permsIn(g, uid) & MSG_MOD);
export const inRoster = (s, uid = s.me) => { const r = s.g && s.g.roster.get(uid); return !!r && !r.left; };
// wraps of version e for these people, split over rows; the first row is `first` (protect / rot)
export async function postKeyRows(s, e, list, first) {
  for (let i = 0; i === 0 || i < list.length; i += WRAPS_PER_ROW) {
    const { epk, w } = await makeWraps(s.pid, list.slice(i, i + WRAPS_PER_ROW));
    await sendMeta(s, i === 0 ? { ...first, e, epk, w } : { k: "keys", e, epk, w });
  }
}
export const tokenHash = (t) => sha256hex(t);

// A new server key: kick, ban, "Reset server key". The database first (only one change per version
// wins), then the key event with a wrap for everyone who stays. force: the owner's reset without the
// current key (Overview, when nobody gives it to them)
export function rotateKey(s, force = false) {
  if (!s.g.prot) return Promise.resolve(0);
  if (s.rotating) return s.rotating;
  s.rotating = (async () => {
    let g = s.g, cur0 = g.epoch, e = cur0 + 1;
    // what the database may take: the manage token of this version, my newest ones (a key event that
    // never reached the database left it on an older one), the owner token
    const myAuths = () => [...new Set([s.ks.m[cur0], ...Object.keys(s.ks.m).map(Number).filter(Number.isInteger).sort((a, b) => b - a).slice(0, 3).map((x) => s.ks.m[x]), s.ks.o].filter(Boolean))];
    if (!myAuths().length) throw new Error("This device doesn't have the server's moderator key (yet). Try again in a moment.");
    // the database's key counter, when it isn't where the key events say. Ahead: a key change that never
    // finished (its app was closed between the database and the key event), so nobody got that key and
    // every post is refused. Behind: a key event that never went to the database (or a wrong de), so
    // nobody can post with that key. Either way this reset goes right after the database's counter.
    const dbE = await keyCounterOff(s);
    if (dbE != null) { g = s.g; cur0 = g.epoch; e = cur0 + 1; }
    // Without the current key (nobody gave it to me: a moderator may have changed it and kept it to
    // themselves) only the owner's reset (force), or anyone's when the database and the key events
    // disagree. The new key then can't carry the old one (prev): newcomers can't read back past it.
    const old = e >= 2 && hasKey(s, cur0);
    if (e >= 2 && !old && !(force && s.ks.o) && dbE == null) throw new Error("You don't have the current server key.");
    const pe = (dbE ?? g.dbE ?? cur0) + 1;
    const K = b64u(crypto.getRandomValues(new Uint8Array(32))), M = rand(32), kid = await skidOf(K);
    s.ks.k[e] = K; s.ks.m[e] = M; s.ek.delete(e); s.wtc.delete(e); saveKeys(s); // first, so a crash can't lose the key the database already wants (nothing cached for e before now counts)
    try {
      const args = { p_server: s.pid, p_epoch: pe, p_write_hash: await tokenHash(await writeToken(s, e)), p_manage_hash: await tokenHash(M) };
      const auths = myAuths().filter((t) => t !== M);
      for (let i = 0; ; i++) {
        try { await serverRpc("hive_server_rotate", { ...args, p_auth: auths[i] }); break; }
        catch (err) { if (i + 1 >= auths.length || !/moderator key/i.test(err.message || "")) throw err; }
      }
    } catch (err) { delete s.ks.k[e]; delete s.ks.m[e]; s.wtc.delete(e); s.ek.delete(e); saveKeys(s); throw err; }
    s.wEpoch = e;
    const list = [...keyMembers(s)].map(([u, ek]) => ({ u, ek, x: { e, k: K, ...(isModIn(g, u) ? { m: M } : {}) } }));
    const prev = old ? await seal(await epochKey(s, e), "hive/prev|" + s.id + "|" + e, { k: s.ks.k[cur0] }) : null;
    await postKeyRows(s, e, list, { k: "keys", rot: true, kid, ...(prev ? { prev } : {}), ...(pe !== e ? { de: pe } : {}) });
    return list.length;
  })().finally(() => { s.rotating = null; });
  return s.rotating;
}

// The database's key counter when it isn't where the key events say even after catching up, else null.
// Ahead: a key change that never finished. A key event can lag the database by a moment (another
// moderator's change in flight), so that is looked at twice, 4 s apart. Behind: no honest app posts a
// key event before the database took it, so once is enough.
async function keyCounterOff(s) {
  const off = async () => {
    await readMeta(s, true).catch(() => {});
    const info = await serverRpc("hive_server_info", { p_server: s.pid });
    return info && Number.isInteger(info.epoch) && info.epoch !== (s.g.dbE ?? s.g.epoch) ? info.epoch : null;
  };
  const d = await off();
  if (d == null || d < (s.g.dbE ?? s.g.epoch)) return d;
  await sleep(4000);
  return off();
}

// Turns an owned server into a protected one (the owner): registers it, version 1 for everyone in
// the roster with an ECDH key. Keys are kept first, so a retry after a failure uses the same ones.
export async function protectServer(s) {
  const g = s.g;
  if (!isOwner(s) || g.prot) return;
  if (!(await protAvailable())) return toast(PROT.sql === false ? "Server setup needed: run setup-servers.sql in Supabase first" : "Couldn't reach the server. Check your connection and try again.");
  const without = keyless(s);
  const ok = await confirmBox({
    title: `Protect ${s.name}?`,
    text: "Kicks and bans become real: a new server key goes to everyone else, and the database refuses posts without it. Instead of the one secret link you get invites that expire, can be revoked and have a use limit. The old invite link stops working for new people (anyone who already had it can still read what was posted before now)."
      + (without.length ? `\n\n⚠ ${without.length} member${without.length === 1 ? " uses" : "s use"} an older Hive and won't get the new key until they open the new version: ${without.map((r) => r.name).slice(0, 20).join(", ")}${without.length > 20 ? ", …" : ""}. Anyone in the server lets them in then, automatically.` : ""),
    ok: "Protect server",
    // the dialog stays open (busy) until it's done or says why not
    run: async () => {
      // fresh tokens every time: nothing that reached this device before now may choose them. An
      // earlier try of mine that registered the server but didn't finish goes on with its own.
      const old = { k: s.ks.k[1], m: s.ks.m[1], o: s.ks.o };
      const put = (t) => { if (t.k) s.ks.k[1] = t.k; else delete s.ks.k[1]; if (t.m) s.ks.m[1] = t.m; else delete s.ks.m[1]; s.ks.o = t.o || null; s.ek.delete(1); s.wtc.delete(1); saveKeys(s); };
      put({ k: b64u(crypto.getRandomValues(new Uint8Array(32))), m: rand(32), o: rand(32) });
      try {
        await serverRpc("hive_server_register", {
          p_proof: s.proof, p_epoch: 1, p_write_hash: await tokenHash(await writeToken(s, 1)), p_manage_hash: await tokenHash(s.ks.m[1]),
          p_owner_hash: await tokenHash(s.ks.o), p_knock_room: s.knockRoom, p_knock_hash: await tokenHash(s.knockToken),
        });
      } catch (err) {
        put(old);
        if (!(old.k && old.m && old.o && /already protected/i.test(err.message || ""))) throw err;
      }
      s.preProt = true; s.wEpoch = 1;
      try {
        const list = [...keyMembers(s)].map(([u, ek]) => ({ u, ek, x: { e: 1, k: s.ks.k[1], ...(isModIn(g, u) ? { m: s.ks.m[1] } : {}), ...(u === s.me ? { o: s.ks.o } : {}) } }));
        await postKeyRows(s, 1, list, { k: "protect", pid: s.pid, kid: await skidOf(s.ks.k[1]) });
      } finally { s.preProt = false; }
      if (!s.g.prot) throw quietError("the protect event wasn't accepted");
    },
    fb: { busy: "Protecting…", done: "Protected", fail: "Not protected" },
  });
  if (ok) toast(`${s.name} is protected now. Make invites in Server settings → Invites`);
  if (SD.s === s) renderServerSettings();
}

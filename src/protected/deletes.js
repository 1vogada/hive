import { P } from "../shared/governance.js";
import { EK_RE, HEX64 } from "../shared/keys.js";
import { rand, store } from "../core/helpers.js";
import { sha256hex } from "../core/crypto.js";
import { ID } from "../core/identity.js";
import { demoInsert, demoNet, demoRows } from "../core/transport.js";
import { sendMeta } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { locked, saveKeys, serverRpc, sleep } from "./keys.js";
import { isModIn, makeWraps, rotateKey, tokenHash } from "./wraps.js";
import { demoDisMissing, demoSweep, EXP_MAX } from "../features/disappearing.js";
import { demoVoMissing } from "../features/view-once.js";
import { demoChannelClear } from "../channels/clear.js";

// --- real deletes and ownership with the database's tokens
export async function realDelete(s, m) {
  const auth = s.ks.m[s.g.epoch] || s.ks.o;
  if (!s.g.prot || !auth || !iCan(s, P.MANAGE_MESSAGES, m.th ? null : m.vch || s.current)) return 0; // (its own channel: it can be in the chat beside)
  const ids = [m.id, ...(m.fxRows || [])].filter((x) => /^\d+$/.test(String(x))).map(Number).slice(0, 500);
  if (!ids.length) return 0;
  const r = await serverRpc("hive_messages_delete", { p_server: s.pid, p_auth: auth, p_ids: ids });
  return r.deleted || 0;
}
// ownership in a protected server: a new owner token, wrapped to the new owner before the transfer.
// I keep the new token until the owner event is in (transferTo drops it), so a failed step can be
// tried again: the database only takes the token it has now.
export async function protTransfer(s, uid) {
  const r = s.g.roster.get(uid);
  if (!s.ks.o) throw new Error("This device doesn't have the owner key of this server.");
  if (!r || !EK_RE.test(r.ek || "")) throw new Error(`${nameOf(s, uid)} needs to open the new version of Hive first.`);
  const O = rand(32), e = s.g.epoch;
  await serverRpc("hive_server_set_owner", { p_server: s.pid, p_owner: s.ks.o, p_owner_hash: await tokenHash(O) });
  s.ks.o = O; saveKeys(s);
  const { epk, w } = await makeWraps(s.pid, [{ u: uid, ek: r.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), o: O, ...(s.ks.m[e] ? { m: s.ks.m[e] } : {}) } }]);
  await sendMeta(s, { k: "keys", e, epk, w });
}
// ownership just moved from an old identity of this device to my account's identity (rekeySync:
// automatic handover or rekey): the owner token (with the current keys) wrapped to my account's ECDH
// key, so my other devices get it too. A grant, no new key version; same person, so no new token.
export async function ownerKeyToMe(s) {
  const e = s.g.epoch;
  if (!s.g.prot || !s.ks.o || s.g.owner !== s.me || !ID.ek || locked(s)) return;
  const { epk, w } = await makeWraps(s.pid, [{ u: s.me, ek: ID.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), o: s.ks.o, ...(s.ks.m[e] ? { m: s.ks.m[e] } : {}) } }]);
  if (w.length) await sendMeta(s, { k: "keys", e, epk, w });
}
// I own it, but my owner token came from someone else (the old owner made it in a transfer, so a
// dishonest app could keep it): one of my own, then wrapped to my account's ECDH key
async function ownerTokenRenew(s) {
  const O = rand(32);
  await serverRpc("hive_server_set_owner", { p_server: s.pid, p_owner: s.ks.o, p_owner_hash: await tokenHash(O) });
  s.ks.o = O; saveKeys(s);
  await ownerKeyToMe(s);
}
// after a transfer, as the new owner (protTick): my own owner token, and a new key version when the
// old owner still holds this version's manage token without being a moderator (the database stops
// taking it). Not by the old owner: whoever makes the new tokens knows them.
export async function ownerTakeover(s, tried) {
  const g = s.g;
  if (g.owner !== s.me || !s.ks.o) return;
  if (g.oFrom.has(s.me) && g.oFrom.get(s.me) !== s.me && !tried("o" + g.epoch)) await ownerTokenRenew(s).catch((e) => console.error(e));
  const xo = g.exOwner;
  if (xo && xo !== s.me && !g.bans.has(xo) && (g.maccess.get(xo) ?? -1) >= g.epoch && !isModIn(g, g.moved.get(xo) || xo) && !tried("x" + g.epoch)) await rotateKey(s).catch((e) => console.error(e));
}

// Demo stand-in for setup-servers.sql: the same functions, checks and messages, over localStorage
// ("hive-demo-srv", shared by every demo tab, like the database). Not secure, only for trying it out.
export function demoDb() { const d = store.json("hive-demo-srv", null) || {}; d.servers ||= {}; d.invites ||= {}; return d; }
export async function demoServerRpc(fn, a) {
  demoNet();
  await sleep(40);
  const db = demoDb(), save = () => store.set("hive-demo-srv", JSON.stringify(db));
  const raise = (msg, hint) => { const e = new Error(msg); e.code = "P0001"; if (hint) e.hint = hint; throw e; };
  const hex64 = (x, what) => { if (typeof x !== "string" || !HEX64.test(x)) raise(`Bad ${what}. This needs the newest version of Hive, please reload the page.`); };
  const H = (t) => sha256hex(String(t ?? ""));
  const srv = (id) => { const v = db.servers[id]; if (!v) raise("This server isn't protected (or doesn't exist)."); if (v.deleted_at) raise("This server was deleted by its owner."); return v; };
  const mayManage = async (v, t) => { const h = await H(t); return h === v.manage_hash || h === v.owner_hash; };
  const now = Date.now(), iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  switch (fn) {
    case "hive_server_info": { const v = db.servers[a.p_server]; return v ? { registered: true, epoch: v.epoch, deleted: !!v.deleted_at } : { registered: false }; }
    // setup-block.sql (missing while localStorage "hive-demo-noblock" is set): every token at once, invites revoked
    case "hive_server_set_tokens": {
      if (localStorage.getItem("hive-demo-noblock")) break;
      const v = srv(a.p_server);
      for (const k of ["p_write_hash", "p_manage_hash", "p_owner_hash", "p_knock_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can do that.");
      Object.assign(v, { write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, owner_hash: a.p_owner_hash, knock_hash: a.p_knock_hash, epoch: v.epoch + 1, rotated_at: now });
      for (const i of Object.values(db.invites)) if (i.server === a.p_server) i.revoked = true;
      save(); return { epoch: v.epoch };
    }
    case "hive_server_register": {
      hex64(a.p_proof, "proof");
      for (const k of ["p_write_hash", "p_manage_hash", "p_owner_hash", "p_knock_room", "p_knock_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if (a.p_epoch !== 0 && a.p_epoch !== 1) raise("Bad key version.");
      const id = await H(a.p_proof), v = db.servers[id];
      if (v) { if (!v.deleted_at && v.owner_hash === a.p_owner_hash && v.write_hash === a.p_write_hash) return { id, epoch: v.epoch }; raise("This server is already protected."); }
      db.servers[id] = { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, owner_hash: a.p_owner_hash, knock_room: a.p_knock_room, knock_hash: a.p_knock_hash, created_at: now, deleted_at: null };
      save(); return { id, epoch: a.p_epoch };
    }
    // setup-disappearing.sql's two functions (missing while the demo flag hive-demo-nodis is set)
    case "hive_sweep": {
      if (demoDisMissing()) break;
      return demoSweep();
    }
    case "hive_post2":
      if (demoDisMissing()) break;
      if (a.p_expires_at != null && !(Date.parse(a.p_expires_at) > now && Date.parse(a.p_expires_at) <= now + EXP_MAX)) raise("A disappearing message must expire in the future and at most 30 days from now.", "hive-expiry");
      // falls through: hive_post, with the expiry
    case "hive_post": {
      hex64(a.p_server, "server id"); hex64(a.p_room, "room id");
      const v = db.servers[a.p_server];
      if (!v) raise("This server isn't protected (or doesn't exist).");
      if (v.deleted_at) raise("This server was deleted by its owner.");
      const h = await H(a.p_token);
      const ok = h === v.write_hash || (a.p_room === v.knock_room && h === v.knock_hash)
        || Object.values(db.invites).some((i) => i.server === a.p_server && i.lobby_room === a.p_room && i.lobby_hash === h && !i.revoked && (!i.expires_at || i.expires_at > now));
      if (!ok) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      const row = demoInsert(a.p_server, a.p_room, a.p_iv, a.p_ct, false, fn === "hive_post2" && a.p_expires_at ? Date.parse(a.p_expires_at) : null);
      return { id: row.id, created_at: row.created_at };
    }
    // setup-viewonce.sql: move expires_at EARLIER (never later, never onto a row without one), at most 200
    // ids, the time at least a second from now; unprotected servers' rows only, or (…_p) one protected
    // server's rows with its write token. Missing while the demo flag hive-demo-novo is set.
    case "hive_expire_early": case "hive_expire_early_p": {
      if (demoVoMissing()) break;
      if (!Array.isArray(a.p_ids) || a.p_ids.length > 200 || !a.p_ids.every((x) => Number.isSafeInteger(x))) raise("At most 200 message ids per call.");
      if (!Number.isFinite(Date.parse(a.p_until))) raise("Bad time.");
      const until = Math.max(Date.parse(a.p_until), now + 1000), want = new Set(a.p_ids);
      let keys = [];
      if (fn === "hive_expire_early_p") {
        hex64(a.p_server, "server id");
        const v = srv(a.p_server);
        if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
        keys = ["hive-demo-rows-" + a.p_server];
      } else {
        try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-rows-") && !db.servers[k.slice(15)]) keys.push(k); } } catch {}
      }
      let n = 0;
      for (const k of keys) {
        const all = store.json(k, []);
        let hit = false;
        for (const r of all) if (want.has(r.id) && r.expires_at && Date.parse(r.expires_at) > until) { r.expires_at = iso(until); n++; hit = true; }
        if (hit) store.set(k, JSON.stringify(all));
      }
      return { updated: n };
    }
    case "hive_server_rotate": {
      const v = srv(a.p_server); hex64(a.p_write_hash, "write hash"); hex64(a.p_manage_hash, "manage hash");
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      if (a.p_epoch !== v.epoch + 1) raise("Someone else changed the server key just now. Please try again.", "hive-epoch");
      Object.assign(v, { epoch: a.p_epoch, write_hash: a.p_write_hash, manage_hash: a.p_manage_hash, rotated_at: now });
      save(); return { epoch: a.p_epoch };
    }
    case "hive_server_set_manage": {
      const v = srv(a.p_server); hex64(a.p_manage_hash, "manage hash");
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      v.manage_hash = a.p_manage_hash; save(); return { ok: true };
    }
    case "hive_server_set_owner": {
      const v = srv(a.p_server); hex64(a.p_owner_hash, "owner hash");
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can do that.");
      v.owner_hash = a.p_owner_hash; save(); return { ok: true };
    }
    case "hive_server_delete": {
      const v = srv(a.p_server);
      if ((await H(a.p_owner)) !== v.owner_hash) raise("Only the owner can delete the server.");
      const n = demoRows(a.p_server).length;
      store.set("hive-demo-rows-" + a.p_server, "[]");
      for (const [id, i] of Object.entries(db.invites)) if (i.server === a.p_server) delete db.invites[id];
      v.deleted_at = now; save(); return { deleted: n };
    }
    case "hive_channel_clear": return demoChannelClear(db, a, srv, mayManage); // setup-clear.sql (clearing a channel)
    case "hive_messages_delete": {
      const v = srv(a.p_server);
      if (!(await mayManage(v, a.p_auth))) raise("You don't have the moderator key of this server.");
      const ids = new Set((a.p_ids || []).map(Number));
      if (ids.size > 500) raise("Too many messages at once (500 at most).");
      const all = demoRows(a.p_server), keep = all.filter((r) => !ids.has(r.id));
      store.set("hive-demo-rows-" + a.p_server, JSON.stringify(keep));
      return { deleted: all.length - keep.length };
    }
    case "hive_invite_create": {
      const v = srv(a.p_server);
      if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      for (const k of ["p_id", "p_lobby_room", "p_lobby_hash", "p_revoke_hash"]) hex64(a[k], k.slice(2).replace("_", " "));
      if (typeof a.p_iv !== "string" || a.p_iv.length < 8 || a.p_iv.length > 32 || typeof a.p_ct !== "string" || !a.p_ct.length || a.p_ct.length > 4000) raise("Bad invite.");
      if (a.p_expires_in != null && !(a.p_expires_in >= 60 && a.p_expires_in <= 30 * 86400)) raise("Invites expire after 1 minute to 30 days, or never.");
      if (a.p_max_uses != null && !(a.p_max_uses >= 1 && a.p_max_uses <= 1000)) raise("Invites can be used 1 to 1000 times, or without a limit.");
      if (db.invites[a.p_id]) raise("That invite exists already.");
      const exp = a.p_expires_in ? now + a.p_expires_in * 1000 : null;
      db.invites[a.p_id] = { server: a.p_server, blob_iv: a.p_iv, blob_ct: a.p_ct, lobby_room: a.p_lobby_room, lobby_hash: a.p_lobby_hash, revoke_hash: a.p_revoke_hash, expires_at: exp, max_uses: a.p_max_uses ?? null, uses: 0, revoked: false, created_at: now };
      save(); return { id: a.p_id, expires_at: iso(exp) };
    }
    case "hive_invite_open": {
      const id = await H(a.p_token), i = db.invites[id];
      if (!i) raise("This invite link doesn't work. It may be mistyped, or it was deleted with its server.");
      if ((db.servers[i.server] || {}).deleted_at) raise("This server was deleted by its owner.");
      if (i.revoked) raise("This invite was revoked.");
      if (i.expires_at && i.expires_at <= now) raise("This invite has expired.");
      if (i.max_uses && i.uses >= i.max_uses) raise("This invite has been used up.");
      i.uses++; save();
      return { server: i.server, iv: i.blob_iv, ct: i.blob_ct };
    }
    case "hive_invite_revoke": {
      const i = db.invites[a.p_id];
      if (!i) raise("Unknown invite.");
      if ((await H(a.p_auth)) !== i.revoke_hash && !(await mayManage(db.servers[i.server], a.p_auth))) raise("You can't revoke this invite.");
      i.revoked = true; save(); return { ok: true };
    }
    case "hive_invite_list": {
      const v = db.servers[a.p_server];
      if (!v || v.deleted_at) raise("This server isn't protected (or doesn't exist).");
      if ((await H(a.p_token)) !== v.write_hash) raise("The server key changed, or you are no longer in this server.", "hive-stale");
      return Object.entries(db.invites).filter(([, i]) => i.server === a.p_server).sort((x, y) => y[1].created_at - x[1].created_at)
        .map(([id, i]) => ({ id, uses: i.uses, max_uses: i.max_uses, expires_at: iso(i.expires_at), revoked: i.revoked, created_at: iso(i.created_at) }));
    }
  }
  const e = new Error("Could not find the function public." + fn); e.code = "PGRST202"; throw e;
}

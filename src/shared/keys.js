import { UID_RE } from "./basics.js";
import { aiModeOf, aiNewVer, aiShut, P, permsIn } from "./governance.js";
import { invExtra, invExtraWhy, invRoleGive } from "./gov-rules.js";

// ---------- shared rules: keys ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// What a protected server's settings log allows for server keys and private channels' keys. The keys themselves
// (WebCrypto, where they're kept) are the app's (src/protected/, src/channels/keys.js) and the MCP server's own.
export const MOD_PERMS = P.KICK | P.BAN | P.MANAGE_SERVER;  // may change the server key
export const MSG_MOD = MOD_PERMS | P.MANAGE_MESSAGES;       // gets the manage token
export const KEY_KINDS = new Set(["protect", "keys"]);
export const PROT_KINDS = new Set(["protect", "keys", "invite", "invite-revoke", "join-deny"]);
export const EK_RE = /^[A-Za-z0-9_-]{87}$/;   // a raw P-256 public key (65 bytes)
export const HEX64 = /^[0-9a-f]{64}$/;
export const B64K = /^[A-Za-z0-9_-]{43}$/;    // 32 bytes
// a key that somebody sent me: text only. A list with the key in it passes B64K too, and nothing opens with it afterwards
export const keyOk = (k) => typeof k === "string" && B64K.test(k);
// the database refused a write because the server key changed (refetch the keys, try again)
export const isStale = (e) => !!e && (e.hint === "hive-stale" || /key changed/i.test(e.message || ""));
// a row's iv says which key sealed it: x: (key events), e<version>: (a server key version), c<version>: (a channel key),
// d<kid>: / t<kid>: (a 1-on-1 DM's changing keys, src/dm/turns.js); a file's also k<its own key>: (in such a DM)
export function layerOf(iv) {
  const t = String(iv || "");
  if (t.startsWith("x:")) return { L: "x", iv: t.slice(2) };
  const c = /^c(\d{1,6})(?:\.([A-Za-z0-9_-]{4,40}))?:(.+)$/.exec(t); // a private channel's own key, version cv (files: and the channel)
  if (c) return { L: "c", cv: Number(c[1]), ch: c[2] || null, iv: c[3] };
  const d = /^([dt])([A-Za-z0-9_-]{12}):(.+)$/.exec(t);
  if (d) return { L: "d", lane: d[1], kid: d[2], iv: d[3] };
  const f = /^k([A-Za-z0-9_-]{43}):(.+)$/.exec(t);
  if (f) return { L: "k", key: f[1], iv: f[2] };
  const m = /^e(\d{1,6}):(.+)$/.exec(t);
  return m ? { L: Number(m[1]), iv: m[2] } : { L: 0, iv: t };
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

// --- channel keys
// a channel key's id (kidOf)
export const KID_RE = /^[0-9a-f]{16}$/;
// a channel whose own key may be kept (by its id): never under "__proto__", which would be in every object
export const ckIdOk = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) && id !== "__proto__" && id !== "constructor";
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

// --- key events: who may post one, and what it changes in the state (the events: src/protected/keys.js, src/channels/private.js)
// a key event's wraps: a list of objects ({u, …}); a null or a string in it broke describeMeta and the replay
export const wrapList = (w) => Array.isArray(w) && w.every((x) => x && typeof x === "object" && !Array.isArray(x));
// govWhy's part for PROT_KINDS (gov-check.js; after: signed, not banned, the server has an owner)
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
    return HEX64.test(m.id || "") && B64K.test(m.i || "") && B64K.test(m.g || "") && okExp && okMax && !g.invites.has(m.id) ? invExtraWhy(g, actor, m) : "bad invite";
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
        g.gave = invRoleGive(g, a, (g.admits.get(a.inv) || new Set()).size, Date.parse(e.at) || 0) ? e.id : 0; // (invites that give a role)
        g.admits.set(a.inv, new Set([...(g.admits.get(a.inv) || []), a.u]));
        if (a.req != null) g.reqDone.add(String(a.req));
      }
      break;
    }
    case "invite": g.invites.set(m.id, { id: m.id, i: m.i, g: m.g, exp: m.exp, max: m.max, by: actor, at: e.at, row: e.id, revoked: false, ...invExtra(m) }); break;
    case "invite-revoke": g.invites.set(m.id, { ...g.invites.get(m.id), revoked: true }); break;
    case "join-deny": g.reqDone.add(String(m.req)); break;
  }
}
// a private channel's key: the same two for "chan-keys"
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

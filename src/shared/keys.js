import { aiModeOf, aiNewVer, aiShut, P, permsIn } from "./governance.js";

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

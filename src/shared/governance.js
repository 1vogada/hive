import { UID_RE } from "./basics.js";

// ---------- shared rules: governance ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// The permission bits and who has which (permsIn), the kinds of settings events, AI modes. What the events are and
// how a server's settings log is replayed: src/server/governance.js.
export const P = {
  ADMIN: 1 << 0, MANAGE_SERVER: 1 << 1, MANAGE_ROLES: 1 << 2, MANAGE_CHANNELS: 1 << 3, KICK: 1 << 4, BAN: 1 << 5,
  MANAGE_MESSAGES: 1 << 6, MENTION_EVERYONE: 1 << 7, CREATE_INVITE: 1 << 8, VIEW_AUDIT_LOG: 1 << 9,
  MANAGE_NICKNAMES: 1 << 10, MANAGE_THREADS: 1 << 11, SEND: 1 << 12, REACT: 1 << 13, ATTACH: 1 << 14, TIMEOUT: 1 << 15,
  VIEW_CHANNEL: 1 << 16, // see channels (private channels: see "channel features"); on for @everyone by default
  LONG_MESSAGES: 1 << 17, // messages up to LONG_MAX instead of MAX_LEN (see long messages)
  MANAGE_EMOJI: 1 << 18, // the server's custom emoji (see custom server emoji) and soundboard sounds
  MANAGE_PLUGINS: 1 << 19, // turn the server's plugins on and off, and what they may do (see plugins, "server plugins")
  CHANGE_NICKNAME: 1 << 20, // set and reset your own nickname; on for @everyone by default (see nicknames, checkNick)
};
export const P_ALL = (1 << 21) - 1;
export const P_DEFAULT = P.SEND | P.REACT | P.ATTACH | P.CREATE_INVITE | P.VIEW_CHANNEL | P.CHANGE_NICKNAME;
// which permission each settings event needs (unknown kinds: MANAGE_SERVER)
export const META_NEED = {
  server: P.MANAGE_SERVER, "rename-server": P.MANAGE_SERVER, "server-profile": P.MANAGE_SERVER, "server-setting": P.MANAGE_SERVER,
  channel: P.MANAGE_CHANNELS, "rename-channel": P.MANAGE_CHANNELS, topic: P.MANAGE_CHANNELS, "delete-channel": P.MANAGE_CHANNELS,
  order: P.MANAGE_CHANNELS, category: P.MANAGE_CHANNELS, "rename-category": P.MANAGE_CHANNELS, "delete-category": P.MANAGE_CHANNELS,
  "category-order": P.MANAGE_CHANNELS, "channel-category": P.MANAGE_CHANNELS, "channel-mode": P.MANAGE_CHANNELS,
};
export const SELF_KINDS = new Set(["member", "profile", "leave"]);
export const MOD_KINDS = new Set(["kick", "ban", "unban", "timeout", "warn", "unwarn", "welcome", "self-roles"]); // (warn, unwarn: warnings)
export const CHAN_KINDS = new Set(["channel-settings", "channel-perms"]);
export const LOCKED_KINDS = new Set(["owner", "delete-server", "role", "role-delete", "role-order", "member-roles", ...MOD_KINDS, ...CHAN_KINDS,
  "protect", "keys", "invite", "invite-revoke", "join-deny", "chan-keys", "bot-mark", "channel-encrypt", "bot-config", "role-pick", "role-self", "bot-proposal", "bot-proposal-done"]); // need an owner first (bot approvals: bot-proposal(-done); role picker: role-pick, role-self; (protected servers: PROT_KINDS, chan-keys; AI modes: bot-mark; encrypting an open channel: channel-encrypt; bot settings: bot-config)
export const GOV_KINDS = new Set(["genesis", "claim", "server-profile", "nick", "rekey", "channel-clear", "emoji", "emoji-delete", "sound", "sound-delete", "server-plugin", ...SELF_KINDS, ...LOCKED_KINDS]); // applyGov; the rest applyMeta
export const AUTH_KINDS = new Set(["genesis", "claim", "owner", "role", "role-delete", "role-order", "member-roles", "rekey", "ban", "unban", "timeout", "self-roles", "role-self", "channel", ...CHAN_KINDS, "protect", "bot-mark", "channel-encrypt", "bot-config"]); // change who may do what (role-self: role picker; protect, bot-mark: AI modes; channel-encrypt: a channel's mode; bot-config: what a bot may do)
export const CLAIM_CHECKED = Date.parse("2026-12-14T00:00:00Z"); // claims from then on must respect CLAIM_WAIT (authorize); set just after this rule went live, so no claim every app accepted before goes back
export const CLAIM_WAIT = 14 * 86400e3; // others than the creator may claim a legacy server after this long
export const RID_RE = /^[A-Za-z0-9_-]{6,24}$/;
export const LEGACY_AUTH = { secured: false };
// what kick / ban / unban / timeout / warn / unwarn need (warnings: any one of the three); the longest timeout
export const WARN_PERMS = P.KICK | P.BAN | P.TIMEOUT;
export const MOD_NEED = { kick: P.KICK, ban: P.BAN, unban: P.BAN, timeout: P.TIMEOUT, warn: WARN_PERMS, unwarn: WARN_PERMS };
export const TIMEOUT_MAX = 8 * 86400e3;

// --- bans and roles that end by themselves (docs/ends.md)
// {k:"ban", uid, until: ms} and {k:"member-roles", uid, roles, ends: {rid: ms, 0 = no end}}. In the state (a server's g,
// or an authAt snapshot) a ban's entry has until, and roleEnds is uid -> Map(rid -> ms). A replay takes what ran out
// before an event away first (endExpired with the event's own time), and authPick judges a row by its own time, so
// every app gets the same answer whenever it looks.
export function nextEnd(a) {
  let t = Infinity;
  if (a.bans) for (const b of a.bans.values()) if (b.until) t = Math.min(t, b.until);
  if (a.roleEnds) for (const m of a.roleEnds.values()) for (const v of m.values()) t = Math.min(t, v);
  return t;
}
// takes away what has ended at t; true when something did. New maps, the old ones stay as they were (snapshots share them)
export function endExpired(a, t) {
  if (!(nextEnd(a) <= t)) return false;
  a.bans = new Map([...a.bans].filter(([, b]) => !(b.until && b.until <= t)));
  const roles = new Map(a.memberRoles), ends = new Map();
  for (const [uid, m] of a.roleEnds) {
    const left = new Map([...m].filter(([, v]) => v > t));
    if (left.size < m.size) roles.set(uid, (roles.get(uid) || []).filter((rid) => !m.has(rid) || left.has(rid)));
    if (left.size) ends.set(uid, left);
  }
  a.memberRoles = roles; a.roleEnds = ends; a.endedAt = t;
  return true;
}
// why a "member-roles" event's ends are bad, or null (at: the event's time)
export function roleEndsWhy(m, at) {
  if (!("ends" in m)) return null;
  if (!m.ends || typeof m.ends !== "object" || Array.isArray(m.ends)) return "bad role end";
  return Object.entries(m.ends).every(([rid, v]) => m.roles.includes(rid) && (v === 0 || (Number.isFinite(v) && v > at))) ? null : "bad role end";
}
// after a change of uid's roles: the ends an event sets (ends), and none for a role they no longer have
export function roleEndsSet(g, uid, ends = {}) {
  const has = g.memberRoles.get(uid) || [], m = new Map(g.roleEnds.get(uid) || []);
  for (const [rid, v] of Object.entries(ends)) if (v) m.set(rid, v); else m.delete(rid);
  for (const rid of [...m.keys()]) if (!has.includes(rid)) m.delete(rid);
  g.roleEnds = new Map(g.roleEnds);
  if (m.size) g.roleEnds.set(uid, m); else g.roleEnds.delete(uid);
}
// the state a row is judged by: g now, or the snapshot (h: authSnaps, by id) before it; at: the row's time (ms)
export function authPick(g, h, rowId, at = null) {
  let a = g;
  if (rowId != null && h.length) {
    if (rowId <= h[h.length - 1].id) {
      let lo = 0, hi = h.length - 1, best = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid].id < rowId) { best = mid; lo = mid + 1; } else hi = mid - 1; }
      if (best < 0) return LEGACY_AUTH;
      a = h[best];
    } else if (at != null && g.endedAt && at < g.endedAt) a = h[h.length - 1]; // from before something in g ran out
  }
  if (at == null || !(nextEnd(a) <= at)) return a;
  const old = a.endCopy; // the copy made for an earlier row (snapshots only: g changes)
  if (old && old.endedAt <= at && nextEnd(old) > at) return old;
  const c = { ...a, endCopy: null };
  endExpired(c, at);
  if (a !== g) a.endCopy = c;
  return c;
}

// --- permissions
// ch: a channel id (its overrides apply), at: the time to judge timeouts by (ms; default: the
// settings event being applied, else now)
export function permsIn(a, uid, ch = null, at = a.now ?? Date.now()) {
  if (!a.secured) return P_ALL; // legacy server nobody owns: old rules
  if (!uid) return 0;
  if (a.moved && a.moved.has(uid)) return 0; // a key replaced by a rekey
  if (ch && aiShut(a, uid, ch)) return 0; // an AI member in a user-only channel: nothing there, owner and Administrators included (AI modes)
  if (uid === a.owner) return P_ALL;
  if (a.bans && a.bans.has(uid)) return 0;
  let p = a.roles.get("everyone").perms;
  for (const rid of a.memberRoles.get(uid) || []) { const r = a.roles.get(rid); if (r) p |= r.perms; }
  if (p & P.ADMIN) return P_ALL;
  if (ch) p = chanPerms(a, uid, ch, p);
  const to = a.timeouts && a.timeouts.get(uid);
  if (to && at < to.until) return p & P.VIEW_CHANNEL; // timed out: read only
  return p;
}
// a channel's type and overrides on top of the server-wide permissions (see channel-perms)
export function chanPerms(a, uid, ch, p) {
  const c = a.chans && a.chans.get(ch);
  if (!c) return p;
  if (c.ann && !(p & (P.MANAGE_SERVER | P.MANAGE_CHANNELS))) p &= ~P.SEND; // announcement: only managers post (unless an override allows)
  const ev = c.ow.r.get("everyone");
  if (ev) p = (p & ~ev[1]) | ev[0];
  let A = 0, D = 0;
  for (const rid of a.memberRoles.get(uid) || []) { const o = c.ow.r.get(rid); if (o) { A |= o[0]; D |= o[1]; } }
  p = (p & ~D) | A;
  const mo = c.ow.m.get(uid);
  if (mo) p = (p & ~mo[1]) | mo[0];
  if (c.minRole && topPos(a, uid) < (a.roles.has(c.minRole) ? rolePos(a, c.minRole) : Infinity)) p &= ~P.VIEW_CHANNEL; // minimum role (deleted role: nobody)
  return p & P.VIEW_CHANNEL ? p : 0; // can't see it: nothing else in it either
}
export function rolePos(a, rid) {
  if (rid === "everyone") return 0;
  const i = a.roleOrder.indexOf(rid);
  return i < 0 ? -1 : a.roleOrder.length - i;
}
export function topPos(a, uid) {
  if (uid === a.owner) return Infinity;
  let best = 0;
  for (const rid of a.memberRoles.get(uid) || []) best = Math.max(best, rolePos(a, rid));
  return best;
}

// --- AI modes (src/server/ai-modes.js)
export function isBotIn(a, uid) { return !!a && !!uid && !!((a.botSelf && a.botSelf.has(uid)) || (a.botMark && a.botMark.has(uid))); }
// the mode of a channel in a governance state (s.g or an authAt snapshot)
export function aiModeOf(a, ch) {
  const c = a && a.chans ? a.chans.get(ch) : null;
  if (c && c.plain) return "open";
  if (!a || a.dm) return a ? "dm" : "legacy";
  if (!a.prot) return "legacy";
  return c && c.ai === "members" ? "members" : "none";
}
// an AI member in a user-only channel: no permissions, no key
export function aiShut(a, uid, ch) { return !!ch && isBotIn(a, uid) && aiModeOf(a, ch) === "none"; }
// the current channel key version was made while the channel was user only, and it isn't anymore: a new version
// without prev is due before AI members get anything
export function aiNewVer(g, ch, cur) { return !!cur && cur.ai === "none" && aiModeOf(g, ch) !== "none"; }
// a channel-settings event with only the AI helper (servers nobody owns may change that, like the timer)
export const helperOnly = (m) => "aiHelper" in m && !("ttl" in m) && !("slow" in m) && !("ann" in m) && !("ai" in m);
// {k:"bot-mark", uid, on}: who may mark a member as an AI
export function botMarkWhy(g, actor, m) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid) || typeof m.on !== "boolean") return "bad member";
  if (m.on && m.uid === actor) return null; // anyone may say they're an AI
  const mine = permsIn(g, actor);
  if (m.on ? !(mine & (P.ADMIN | P.MANAGE_SERVER | P.KICK)) : !(mine & P.ADMIN)) return m.on ? "missing Kick members, Manage server or Administrator" : "only the owner or an Administrator can take an AI mark away";
  if (m.uid === g.owner) return "can't do that to the owner";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  return null;
}

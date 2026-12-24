import { isBotIn, P, permsIn } from "./governance.js";
import { chanOf, PANIC_SLOW, panicFree } from "./gov-rules.js";
import { anyFiles, isImage, isVideo } from "./messages.js";
import { botWhy } from "./bots.js";

// ---------- shared rules: a channel's rows ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// Whether a row counts and shows, by the server's state as of that row (a: authAt). What one side leaves out the other
// leaves out too: a member with a changed app could otherwise write to Claude where no person sees it.

// the gate every channel and thread row passes before anything is applied (the app's gateEvent, the MCP server's gateRow).
// ver: verifyRow's answer, g: the state now, p: the row's payload, id and at: its row id and time (ms)
// null: drop it. Else {ok: signed and valid, sec: the server had an owner at that row, ev: may ping
// everyone, mm: may manage messages, lm: may send long messages (textLimit), bot: why a bot's message is folded}.
export function rowGate(ver, a, g, p, chId, id, at, { dm = false, thread = false } = {}) {
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const kind = p.k || "msg";
  // a vote in an anonymous poll (an: 1) is signed by a one-off key that is nobody's identity (anonVoteKey): there
  // is no one to check roles, bans, timeouts or bot settings against, so it only has to be signed (polls)
  if (kind === "vote" && p.an === 1) return ver.ok ? { ok: true, sec: !!a.secured, anon: true, ev: false, mm: false, lm: false } : null;
  const dmLong = dm && ver.ok; // DMs and group DMs: long messages for everyone in them (signed)
  if (dm && !ver.ok) return null; // DMs and groups: an unsigned row never counts (it could claim to be anyone)
  if (!a.secured) return { ok: ver.ok, sec: false, ev: true, mm: false, lm: dmLong };
  // the server has an owner: an unsigned row can't be checked against bans, roles, timeouts or slowmode
  // and could claim any member's id and name, so it doesn't count (shown as "unverified" until 8 Nov 2026)
  if (!ver.ok) return null;
  if (a.bans && a.bans.has(ver.uid)) return null; // banned: nothing they send after the ban counts
  { // kicked and not back (no new roster entry since): nothing they send after the kick counts, even when the key
    // change that should have locked them out didn't happen (it failed, or nobody online could make it)
    const r = g && g.roster.get(ver.uid);
    if (r && r.left && r.kicked && id > Number(r.kicked.id)) return null;
  }
  const perms = permsIn(a, ver.uid, chId, at);
  if (chId && !(perms & P.VIEW_CHANNEL)) return null; // can't see the channel: nothing they send there counts
  const need = kind === "msg" ? P.SEND | (anyFiles(p) ? P.ATTACH : 0) // (view-once attachments: vf counts too)
    : kind === "react" || kind === "vote" ? P.REACT : kind === "pin" ? P.MANAGE_MESSAGES : kind === "thread" || kind === "check" || kind === "game" ? P.SEND : 0; // check: checklists, game: moves
  if ((perms & need) !== need) return null;
  // a bot's settings (bot settings): what they don't allow is ignored; a message is kept but folded (gate.bot = why)
  const bot = botWhy(a, ver.uid, kind, chId, { thread, files: kind === "msg" && anyFiles(p) });
  if (bot && kind !== "msg") return null;
  return { ok: true, sec: true, ev: !!(perms & P.MENTION_EVERYONE) && !botWhy(a, ver.uid, "everyone"), mm: !!(perms & P.MANAGE_MESSAGES), lm: dmLong || !!(perms & P.LONG_MESSAGES), bot };
}

// --- channels that show only some messages
// a media channel takes messages with a picture or a video
export const mediaNo = (a, chId, files) => (chanOf(a, chId) || {}).type === "media" && !files.some((f) => isImage(f) || isVideo(f));
// a forum or media channel shows its posts, the messages that a thread hangs off (threadStart), and no others
export const postsOnly = (g, chId) => ["forum", "media"].includes((chanOf(g, chId) || {}).type);

// --- slowmode
// exempt: no owner yet, the owner, Manage messages or Manage channels there, or one of the channel's exempt roles
export function slowExemptAt(a, uid, chId) {
  if (!a.secured || uid === a.owner) return true;
  if (permsIn(a, uid, chId) & (P.MANAGE_MESSAGES | P.MANAGE_CHANNELS)) return true;
  const c = chanOf(a, chId), sx = c && c.sx;
  return !!(sx && sx.length && (a.memberRoles.get(uid) || []).some((r) => sx.includes(r)));
}
// the seconds between two of uid's messages there, 0: no slowmode for them. thread: the channel's thread slowmode. The
// panic button is a slowmode everywhere, and an exempt role doesn't help against that one
export function slowFor(a, uid, chId, thread) {
  if (!a || !a.secured) return 0;
  const c = chanOf(a, chId), sl = (c && (thread ? c.tslow : c.slow)) || 0;
  return Math.max(sl && !slowExemptAt(a, uid, chId) ? sl : 0, a.panic && !panicFree(a, uid, chId) ? PANIC_SLOW : 0);
}
export const SLOW_GRACE = 2000; // ms: clocks and the trip to the database
// uid's message (id, at: its row's) that came sooner after their previous one in the same place than the slowmode as of its row
// allows: every app drops it. rows: the messages there that show, oldest first ({id, s, at, local?})
export function slowSoon(a, rows, id, at, uid, chId, thread = false) {
  const sl = uid ? slowFor(a, uid, chId, thread) : 0;
  if (!sl) return false;
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i];
    if (m.local || m.s !== uid || m.id === id) continue;
    const t = Date.parse(m.at);
    if (t > at) continue;
    return at - t < sl * 1000 - SLOW_GRACE;
  }
  return false;
}

// --- bots: more of its messages in the minute before this one, in this channel or thread, than its settings allow: why the
// message is folded, or "" (rows as in slowSoon; botOff: folded ones don't count)
export function botOver(a, rows, id, at, uid) {
  const c = a.botCfg && isBotIn(a, uid) ? a.botCfg.get(uid) : null;
  if (!c) return "";
  let n = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const x = rows[i], t = Date.parse(x.at);
    if (t > at) continue;
    if (t <= at - 60e3) break;
    if (x.s === uid && x.id !== id && !x.botOff && !x.local) n++;
  }
  return n >= c.rate ? `over its limit of ${c.rate} message${c.rate === 1 ? "" : "s"} a minute here` : "";
}

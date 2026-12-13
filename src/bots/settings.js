import { UID_RE } from "../core/identity.js";
import { S } from "../core/state.js";
import { authAt, iCan, MOD_NEED, P, permsIn, RID_RE, rolePos, TIMEOUT_MAX, topPos } from "../server/governance.js";
import { chanOf, normOrder, normRole, normRoleList } from "../server/gov-apply.js";
import { nameOf } from "../server/rekey.js";
import { mkEl, openServerSettings } from "../server/settings-dialog.js";
import { aiBots, aiModeOf, chanAi, isBotIn } from "../server/ai-modes.js";
import { dispName, srvName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { curThread, T } from "../threads/rules.js";
import { scheduleThreadRender } from "../threads/panel.js";

// ---------- bot settings: what each bot may do, and which of its commands members can use ----------
// Server settings → Bots (srvBots; README "Bots"). One signed settings event per bot, replayed like every setting:
//   {k:"bot-config", uid, on, abilities: {name: true|false}, commands: {name: {on, channels: [channel ids] | null}},
//    channels: [channel ids] | null, rate: 1–60, word?: "claude"}
//   uid: a bot (isBotIn: it says it's one, or it was marked). Each event replaces that bot's whole settings.
//   on: false = paused. channels: where it's active (null: every channel whose AI mode lets bots in). rate: at most
//   this many of its messages a minute in one channel. word: what members type for its commands (/claude …; without
//   it: from its name, botWordOf). Abilities and commands: BOT_ABL / BOT_CMD (defaults); names this Hive doesn't know
//   are ignored, missing ones get their default.
//   Who may: Manage server (the owner and Administrators have it), for a bot below their own top role (the owner: any
//   bot), never a bot (not even for itself). Owned servers only, never DMs. LOCKED + AUTH kind: judged as of each row
//   (authAt), so what a bot posted before a pause stays. A forged or unauthorized event is ignored by every app and
//   listed in the audit log's ignored list.
//   No event for a bot: "not set up": only its roles and the AI modes limit it (as before this setting existed).
// How it's enforced:
//   - Every app of this version, on receipt (gateEvent → botWhy, the state as of the row): a bot's reactions, poll
//     votes, edits, deletes, issue statuses, archives and thread events its settings don't allow are ignored. Its
//     messages that aren't allowed (paused, not active in that channel, Post off, in a thread without Threads, files
//     without Send files, over its rate) are folded ("1 message from Claude hidden · Show": botFold), never notify and
//     never count as unread. Without "Ping @everyone" its @everyone / @here / role mentions ping nobody.
//     The rate is counted per channel over the messages this device has loaded (best effort: two devices with different
//     history loaded can disagree at the edge of a page).
//   - mcp/hive-mcp.mjs and tools/claude-bot.mjs read the same settings and refuse what isn't allowed, with the reason,
//     including what no app can see: reading history, opening attachments, disappearing messages, and which commands
//     it answers.
//   - It's a policy, not encryption: a bot in an AI + users channel has that channel's key whatever its settings say.
//     A modified bot can ignore them; every app still drops what it posts against them, but nobody can stop it reading.
//     Who can read a channel at all is the AI mode's job (user only = no key for any bot).

// >>> bot settings rules (mcp/lib/bot-rules.mjs has the same code; mcp/test.mjs compares the two)
export const BOT_ABL = { read: true, files: false, post: true, react: true, edit: true, threads: true, attach: false, disappear: false, everyone: false, issues: false, archive: false,
  channels: false, roles: false, moderate: false, invites: false, server: false }; // management (bot approvals): off until someone turns it on
export const BOT_CMD = { mention: true, reply: true, every: true, ask: true, summarize: true, tldr: true, translate: true, issues: true, help: true };
export const BOT_RATE = 6, BOT_RATE_MAX = 60;
export const BOT_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/, BOT_WORD_RE = /^[a-z][a-z0-9]{1,15}$/;
// the ability each kind of channel event (or MCP action) needs
const BOT_NEED = { msg: "post", react: "react", vote: "react", check: "post", edit: "edit", del: "edit", issue: "issues", "issue-archive": "archive",
  thread: "threads", "thread-name": "threads", "thread-state": "threads", "thread-tags": "threads",
  read: "read", attachment: "files", disappear: "disappear", everyone: "everyone" };
const BOT_NO = { post: "may not post messages", react: "may not react", edit: "may not edit or delete its messages", threads: "may not post in threads",
  attach: "may not send files", disappear: "may not send disappearing messages", everyone: "may not ping @everyone, @here or roles",
  issues: "may not change issue statuses", archive: "may not archive issues", read: "may not read channel history", files: "may not open attachments" };
const botObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const botChOk = (v) => v === null || (Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 40));
const botChList = (v) => (Array.isArray(v) ? [...new Set(v)] : null);
// authorize's part
export function botCfgWhy(g, actor, m) {
  if (typeof m.uid !== "string" || !UID_RE.test(m.uid)) return "bad member";
  if (isBotIn(g, actor)) return "bots can't change bot settings";
  if (!(permsIn(g, actor) & P.MANAGE_SERVER)) return "missing Manage server";
  if (!isBotIn(g, m.uid)) return "not a bot";
  if (actor !== g.owner && topPos(g, m.uid) >= topPos(g, actor)) return "member isn't below them";
  if (typeof m.on !== "boolean" || !botObj(m.abilities) || !botObj(m.commands)) return "bad bot settings";
  const ab = Object.entries(m.abilities), cm = Object.entries(m.commands);
  if (ab.length > 40 || !ab.every(([k, v]) => BOT_KEY_RE.test(k) && typeof v === "boolean")) return "bad bot abilities";
  if (cm.length > 40 || !cm.every(([k, v]) => BOT_KEY_RE.test(k) && botObj(v) && typeof v.on === "boolean" && botChOk(v.channels ?? null))) return "bad bot commands";
  if (!botChOk(m.channels ?? null)) return "bad channel list";
  if (!Number.isInteger(m.rate) || m.rate < 1 || m.rate > BOT_RATE_MAX) return "bad rate limit";
  if (m.word != null && (typeof m.word !== "string" || !BOT_WORD_RE.test(m.word))) return "bad command word";
  if (m.direct != null && typeof m.direct !== "boolean") return "bad bot settings"; // Apply without approval (bot approvals)
  return null;
}
// what's kept of an (authorized) event
export function botCfgNorm(m) {
  const abl = {}, cmd = {};
  for (const k of Object.keys(BOT_ABL)) abl[k] = typeof m.abilities[k] === "boolean" ? m.abilities[k] : BOT_ABL[k];
  for (const k of Object.keys(BOT_CMD)) { const c = botObj(m.commands[k]) ? m.commands[k] : null; cmd[k] = { on: c ? c.on : BOT_CMD[k], ch: c ? botChList(c.channels) : null }; }
  return { on: m.on, abl, cmd, ch: botChList(m.channels), rate: m.rate, word: typeof m.word === "string" ? m.word : null, direct: m.direct === true };
}
// why bot uid's event of this kind doesn't count (a: the state as of its row), or null. o.thread: posted in a thread;
// o.files: carries files. A bot without settings, and a member who isn't a bot: null
export function botWhy(a, uid, kind, chId = null, o = {}) {
  const c = a && a.botCfg && isBotIn(a, uid) ? a.botCfg.get(uid) : null;
  if (!c || kind === "seen") return null; // (view-once "seen" rows: reading, not acting)
  if (!c.on) return "paused";
  if (chId && c.ch && !c.ch.includes(chId)) return "not active in this channel";
  for (const n of [BOT_NEED[kind], o.thread && kind === "msg" && "threads", o.files && "attach"]) if (n && !c.abl[n]) return BOT_NO[n];
  return null;
}
// may members use bot uid's command name in channel chId (null: anywhere)? null or why not
export function botCmdWhy(a, uid, name, chId = null) {
  const c = a && a.botCfg && isBotIn(a, uid) ? a.botCfg.get(uid) : null;
  if (!c) return null;
  if (!c.on) return "paused";
  if (chId && c.ch && !c.ch.includes(chId)) return "not active in this channel";
  const x = c.cmd[name];
  if (!x || !x.on) return "turned off";
  if (chId && x.ch && !x.ch.includes(chId)) return "turned off in this channel";
  return null;
}
// the command word of a bot called name, when its settings don't give one: "Claude" -> "claude"
export const botWordOf = (name) => { const w = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 16); return w.length >= 2 ? w : "bot"; };
// <<< bot settings rules
// >>> bot approvals rules (mcp/lib/bot-rules.mjs has the same code; mcp/test.mjs compares the two)
// A bot never changes the server by itself: it proposes, and a person approves (Server settings → Bot approvals).
//   {k:"bot-proposal", acts: [1–PROP_ACTS management events], why?: the bot's reason}  signed by a bot (isBotIn). Nothing
//     changes yet. acts are the very settings events the app posts (BOT_MGMT kinds, only PROP_FIELDS), except: an invite
//     is {k:"invite", exp: seconds (0: never), max: uses (0: no limit), ch?} (the approver's app makes the secret), and a
//     timeout carries dur (ms; 0 lifts it) instead of until (counted from the approval).
//   {k:"bot-proposal-done", ref: the proposal's row id, ok, note?, rows?: [row ids of the events it posted], w?: 1}
//     ok true / false: a person (never a bot) with every permission the acts need (propNeed) approved / rejected it. On
//     approval their app first posts the acts itself, signed by them, so every normal check applies to the approver.
//     w: 1 = the bot that proposed it withdrew it (ok: false). PROP_TTL after its row's time a proposal has expired.
//   Proposals need the bot's settings (as of that row) to be saved, active, with the ability of every act on.
// Bypass ("Apply without approval", bot-config direct: true): a bot's own event of a BOT_MGMT kind counts only while, as of
//   its row, the bot is active, the matching ability is on, direct is on, its roles allow it (the normal checks after this)
//   and botDirectNo doesn't keep it for a person. Without that, and for every other kind (BOT_SELF_GOV aside: its own
//   roster entry, nickname, keys and proposals), a bot's settings event is ignored by every app of this version.
//   Owned servers only; a server nobody owns keeps its old rules.
// Never its own rights (selfRaiseWhy): no act may give the bot that proposes or posts it more than it has now: a role, a
//   permission (server-wide or in a channel: overrides, @everyone, a role it holds, a channel's minimum role, announcement
//   or AI mode), a higher rank among the roles, its own timeout, kick, ban or unban; nor roles or member overrides that give
//   another AI member more. Proposals with such an act don't count (propWhy), its own direct events neither (botDirectNo),
//   and the app's Approve checks it again on the state at that moment (propSelfWhy). A bot never takes self-assignable
//   roles either (role-self / self-roles that add one).
export const BOT_MGMT = { channel: "channels", "rename-channel": "channels", topic: "channels", "delete-channel": "channels", order: "channels", "channel-category": "channels",
  "channel-mode": "channels", "channel-settings": "channels", "channel-perms": "channels", category: "channels", "rename-category": "channels", "delete-category": "channels",
  "category-order": "channels", role: "roles", "role-delete": "roles", "role-order": "roles", "member-roles": "roles", "role-pick": "roles",
  timeout: "moderate", kick: "moderate", ban: "moderate", unban: "moderate", nick: "moderate", invite: "invites", "invite-revoke": "invites",
  "rename-server": "server", "server-profile": "server", "server-setting": "server", welcome: "server" };
const BOT_MGMT_NO = { channels: "may not manage channels", roles: "may not manage roles", moderate: "may not moderate members", invites: "may not create or revoke invites", server: "may not change the server's settings" };
const BOT_SELF_GOV = new Set(["member", "profile", "leave", "rekey", "keys", "chan-keys", "self-roles", "role-self", "bot-proposal", "bot-proposal-done"]);
export const PROP_TTL = 7 * 86400e3, PROP_ACTS = 30, PROP_MAX = 25, PROP_LEN = 6000, PROP_WHY = 300;
export const PROP_FIELDS = { channel: ["id", "name", "cat", "ai", "ann", "type", "mode"], "rename-channel": ["id", "name"], topic: ["id", "topic"], "delete-channel": ["id"], order: ["ids"],
  "channel-category": ["id", "cat"], "channel-mode": ["id", "mode"], "channel-settings": ["id", "slow", "ttl", "ann", "ai", "aiHelper", "issues", "issueTriage", "minRole"], "channel-perms": ["id", "t", "tid", "a", "d"],
  category: ["id", "name"], "rename-category": ["id", "name"], "delete-category": ["id"], "category-order": ["ids"],
  role: ["rid", "name", "color", "perms", "pv", "pn", "hoist", "mentionable", "nickSame", "nickHigher"], "role-delete": ["rid"], "role-order": ["ids"], "member-roles": ["uid", "roles"], "role-pick": ["groups"],
  timeout: ["uid", "dur", "reason"], kick: ["uid", "reason"], ban: ["uid", "reason"], unban: ["uid"], nick: ["uid", "nick"], invite: ["exp", "max", "ch"], "invite-revoke": ["id"],
  "rename-server": ["name"], "server-profile": ["desc"], "server-setting": ["key", "value", "grace", "max"], welcome: ["on", "rules", "roles"] };
const PROP_SETTINGS = ["viewonce", "edithist", "receipts"]; // the server settings a bot may ask for (not join approval)
// what the approver needs for each ability's acts (moderation: MOD_NEED per kind; nicknames: Manage nicknames)
const PROP_PERM = { channels: P.MANAGE_CHANNELS, roles: P.MANAGE_ROLES, invites: P.CREATE_INVITE, server: P.MANAGE_SERVER };
export const propNeed = (acts) => acts.reduce((p, a) => p | (a.k === "nick" ? P.MANAGE_NICKNAMES : PROP_PERM[BOT_MGMT[a.k]] || MOD_NEED[a.k] || 0), 0);
// what only a person's app can do, even with bypass on (null: a bot may do it directly)
function botDirectNo(g, actor, m) {
  if ((m.k === "kick" || m.k === "ban") && g.prot) return "kicks and bans in a protected server change the server key: a person has to approve them";
  if (m.k === "channel" && m.plain === true) return "bots can't make open (not encrypted) channels";
  if (m.k === "channel-settings" && "ai" in m) return "who can read a channel (its AI mode) is changed only by a person";
  if (m.k === "server-setting" && m.key === "edithist") return "edit history shows earlier versions of edited messages (a privacy risk): only a person with Manage server changes it";
  if (m.k === "server-setting" && !PROP_SETTINGS.includes(m.key)) return "a bot can't change that server setting";
  return selfRaiseWhy(g, actor, m);
}
// what act a would do to the parts of state g that decide someone's rights (null: nothing that matters here)
function raiseSim(g, a) {
  const blank = { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() } };
  switch (a.k) {
    case "role": { const old = g.roles.get(a.rid); return old ? { ...g, roles: new Map(g.roles).set(a.rid, normRole(a.rid, a, old)) } : null; } // a new role: nobody has it yet
    case "role-delete": {
      if (!g.roles.has(a.rid) || a.rid === "everyone") return null;
      const roles = new Map(g.roles); roles.delete(a.rid);
      return { ...g, roles, roleOrder: g.roleOrder.filter((x) => x !== a.rid), memberRoles: new Map([...g.memberRoles].map(([u, l]) => [u, l.filter((x) => x !== a.rid)])) };
    }
    case "role-order": return Array.isArray(a.ids) ? { ...g, roleOrder: normOrder(g, a.ids) } : null;
    case "member-roles": return typeof a.uid === "string" ? { ...g, memberRoles: new Map(g.memberRoles).set(a.uid, normRoleList(g, a.roles)) } : null;
    case "channel-perms": {
      const c = chanOf(g, a.id) || blank, ow = { r: new Map(c.ow.r), m: new Map(c.ow.m) }, map = a.t === "r" ? ow.r : ow.m;
      if (a.a || a.d) map.set(a.tid, [a.a | 0, a.d | 0]); else map.delete(a.tid);
      return { ...g, chans: new Map(g.chans).set(a.id, { ...blank, ...c, ow }) };
    }
    case "channel-settings": {
      const p = {};
      for (const f of ["ann", "minRole", "ai"]) if (f in a) p[f] = f === "minRole" ? a.minRole || null : a[f];
      return { ...g, chans: new Map(g.chans).set(a.id, { ...blank, ...(chanOf(g, a.id) || {}), ...p }) };
    }
    default: return null;
  }
}
// does uid have more in state b than in a: a permission (server-wide or in any channel) or a higher rank among the roles?
function rightsUp(a, b, uid) {
  if (permsIn(b, uid) & ~permsIn(a, uid)) return true;
  for (const id of new Set([...a.chans.keys(), ...b.chans.keys()])) if (permsIn(b, uid, id) & ~permsIn(a, uid, id)) return true;
  const t0 = topPos(a, uid), t1 = topPos(b, uid);
  if (t0 !== Infinity) for (const rid of a.roleOrder) if (b.roles.has(rid) && rolePos(a, rid) >= t0 && rolePos(b, rid) < t1) return true;
  return false;
}
// would act a raise bot's own rights (or another AI member's, through roles or a member override)? null, or why
function selfRaiseWhy(g, bot, a) {
  if (!botObj(a) || !g || !bot) return null;
  if ((a.k === "member-roles" && a.uid === bot) || (a.k === "channel-perms" && a.t === "m" && a.tid === bot)) return "a bot can't change its own roles or permissions";
  if (MOD_NEED[a.k] && a.uid === bot) return "a bot can't moderate itself";
  if (!g.secured || bot === g.owner || !g.chans) return null; // the owner has everything already
  if (a.k === "channel-settings" && a.ai === "members" && g.chans.has(a.id) && aiModeOf(g, a.id) === "none") return "only a person lets AI into a user-only channel (Channel settings → AI)"; // whether or not the bot could see it now
  // a channel the state doesn't know yet (made by an earlier step of the same proposal): judged as a new AI + users channel
  const base = (a.k === "channel-perms" || a.k === "channel-settings") && typeof a.id === "string" && !g.chans.has(a.id) ? { ...g, chans: new Map(g.chans).set(a.id, { slow: 0, ann: false, ttl: 0, ow: { r: new Map(), m: new Map() }, ai: "members" }) } : g;
  const after = raiseSim(base, a);
  if (!after) return null;
  if (rightsUp(base, after, bot)) return "it would give the bot itself more rights: a person does that in the app";
  const other = a.k === "member-roles" ? a.uid : a.k === "channel-perms" && a.t === "m" ? a.tid : null;
  return other && isBotIn(g, other) && rightsUp(base, after, other) ? "a bot can't give another bot more rights: a person does that in the app" : null;
}
// every act of a proposal by bot: the first reason one would raise its rights, or null (the app's Approve asks this again)
export const propSelfWhy = (g, bot, acts) => { for (const a of Array.isArray(acts) ? acts : []) { const w = selfRaiseWhy(g, bot, a); if (w) return w; } return null; };
// authorize's part, before the kind's own checks: null, or why a bot's settings event doesn't count
export function botGovWhy(g, actor, m) {
  if (!g.secured || !actor || !isBotIn(g, actor) || m.k === "bot-config") return null; // bot-config: botCfgWhy says bots can't
  if (m.k === "role-self" ? Array.isArray(m.add) && m.add.length > 0 : m.k === "self-roles" && Array.isArray(m.roles) && m.roles.some((r) => !(g.memberRoles.get(actor) || []).includes(r))) return "a bot can't give itself roles";
  if (BOT_SELF_GOV.has(m.k)) return null;
  if ((m.k === "nick" && m.uid === actor) || (m.k === "bot-mark" && m.uid === actor && m.on === true)) return null; // its own nickname; saying it's a bot
  const need = BOT_MGMT[m.k];
  if (!need) return "bots can't change that";
  const c = g.botCfg.get(actor);
  if (!c || !c.on) return "a bot's change needs a person's approval (its bot settings aren't saved, or it's paused)";
  if (!c.abl[need]) return "the bot " + BOT_MGMT_NO[need] + " (bot settings)";
  if (!c.direct) return "a bot's change needs a person's approval (Apply without approval is off)";
  return botDirectNo(g, actor, m);
}
// one act of a proposal: null, or why not
function propActWhy(a) {
  if (!botObj(a) || typeof a.k !== "string" || !BOT_MGMT[a.k]) return "not a management action";
  const ok = PROP_FIELDS[a.k];
  if (Object.keys(a).some((f) => f !== "k" && !ok.includes(f))) return "unexpected field in " + a.k;
  if (a.k === "channel" && (typeof a.id !== "string" || !RID_RE.test(a.id) || typeof a.name !== "string")) return "bad channel";
  if (a.k === "role" && (typeof a.rid !== "string" || (a.rid !== "everyone" && !RID_RE.test(a.rid)))) return "bad role id";
  if (a.k === "invite") return Number.isInteger(a.exp) && (a.exp === 0 || (a.exp >= 60 && a.exp <= 2592000)) && Number.isInteger(a.max) && a.max >= 0 && a.max <= 1000 && (a.ch == null || typeof a.ch === "string") ? null : "bad invite";
  if (a.k === "timeout") return typeof a.uid === "string" && UID_RE.test(a.uid) && Number.isInteger(a.dur) && a.dur >= 0 && a.dur <= TIMEOUT_MAX ? null : "bad timeout";
  if (a.k === "server-setting") return PROP_SETTINGS.includes(a.key) ? null : "a bot can't ask for that server setting";
  if (a.k === "nick") return typeof a.uid === "string" && UID_RE.test(a.uid) && (a.nick == null || typeof a.nick === "string") ? null : "bad nickname";
  return null;
}
// authorize's part for bot-proposal (at: the row's time)
export function propWhy(g, actor, m, at) {
  if (!isBotIn(g, actor)) return "only bots make proposals";
  const c = g.botCfg.get(actor);
  if (!c || !c.on) return "the bot's settings aren't saved, or it's paused";
  if (!Array.isArray(m.acts) || !m.acts.length || m.acts.length > PROP_ACTS) return "bad proposal";
  if (JSON.stringify(m.acts).length > PROP_LEN || (m.why != null && (typeof m.why !== "string" || m.why.length > PROP_WHY))) return "proposal too long";
  for (const a of m.acts) {
    const w = propActWhy(a);
    if (w) return w;
    if (!c.abl[BOT_MGMT[a.k]]) return "the bot " + BOT_MGMT_NO[BOT_MGMT[a.k]] + " (bot settings)";
    const sw = selfRaiseWhy(g, actor, a); // never its own rights, not even through a person (bot approvals)
    if (sw) return sw;
  }
  let n = 0;
  for (const p of g.props.values()) if (p.by === actor && !p.done && at < p.at + PROP_TTL) n++;
  return n >= PROP_MAX ? "too many open proposals" : null;
}
// authorize's part for bot-proposal-done
export function propDoneWhy(g, actor, m, at) {
  if (!Number.isInteger(m.ref) || typeof m.ok !== "boolean" || (m.note != null && (typeof m.note !== "string" || m.note.length > PROP_WHY))) return "bad decision";
  if (m.rows != null && (!Array.isArray(m.rows) || m.rows.length > PROP_ACTS || !m.rows.every(Number.isInteger))) return "bad decision";
  const p = g.props.get(m.ref);
  if (!p) return "no such proposal";
  if (p.done) return "already decided";
  if (at >= p.at + PROP_TTL) return "expired";
  if (m.w === 1) return actor === p.by && !m.ok ? null : "only the bot that proposed it can withdraw it";
  if (isBotIn(g, actor)) return "bots can't approve or reject";
  const need = propNeed(p.acts);
  return (permsIn(g, actor) & need) === need ? null : "missing the permission this needs";
}
export function propApply(g, e, actor) {
  const m = e.m, at = Date.parse(e.at) || 0;
  if (m.k === "bot-proposal") g.props.set(e.id, { id: e.id, by: actor, at, acts: JSON.parse(JSON.stringify(m.acts)), why: typeof m.why === "string" ? m.why : "", done: null });
  else g.props.set(m.ref, { ...g.props.get(m.ref), done: { ok: m.ok, w: m.w === 1, by: actor, at, id: e.id, note: typeof m.note === "string" ? m.note : "", rows: Array.isArray(m.rows) ? m.rows : [] } });
}
// "pending" | "approved" | "rejected" | "withdrawn" | "expired" (now: ms)
export const propState = (p, now) => (p.done ? (p.done.w ? "withdrawn" : p.done.ok ? "approved" : "rejected") : now >= p.at + PROP_TTL ? "expired" : "pending");
// <<< bot approvals rules

// --- what the settings page lists. at: how it's enforced ("app": every Hive app ignores or folds it; "bot": only the
// bot's own tools refuse it, apps can't see it happen)
export const BOT_ABL_INFO = [
  { k: "read", group: "Reading", ico: "eye", label: "Read the channel", short: "read", at: "bot", desc: "Read earlier messages for context, search them and sum them up.",
    more: "Off: it only sees the one message it answers. It still gets new messages in its channels (that's how it notices them)." },
  { k: "files", group: "Reading", ico: "attach", label: "Open attachments", short: "open files", at: "bot", desc: "Download and read files and pictures people send.", risk: "The files go to the bot's AI provider." },
  { k: "post", group: "Writing", ico: "send", label: "Post messages", short: "post", at: "app", desc: "Answer and post in its channels. Off: whatever it posts is folded away." },
  { k: "react", group: "Writing", ico: "smile", label: "React", short: "react", at: "app", desc: "Add emoji reactions and vote in polls." },
  { k: "edit", group: "Writing", ico: "edit", label: "Edit and delete its own messages", short: "edit its messages", at: "app", desc: "Fix or take back what it posted." },
  { k: "threads", group: "Writing", ico: "thread", label: "Post in threads", short: "threads", at: "app", desc: "Start threads and post in them.", more: "Hive's MCP server and the Claude bot can't post in threads yet; this is for other bot programs." },
  { k: "attach", group: "Writing", ico: "upload", label: "Send files", short: "send files", at: "app", desc: "Attach files and pictures to its messages.", more: "Hive's MCP server and the Claude bot can't send files yet; this is for other bot programs." },
  { k: "disappear", group: "Writing", ico: "timer", label: "Send disappearing messages", short: "disappearing messages", at: "bot", desc: "Give its own messages a timer. A channel's own timer applies to everyone anyway." },
  { k: "everyone", group: "Writing", ico: "megaphone", label: "Ping @everyone, @here and roles", short: "ping everyone", at: "app", desc: "Its @everyone, @here and role mentions notify people (it also needs Mention @everyone).", risk: "One message can notify the whole server." },
  { k: "issues", group: "Issues (moderation)", ico: "issue", label: "Change issue statuses", short: "issue statuses", at: "app", desc: "Set issues to open, in progress, done or won't fix, with its own rights in issue mode.", risk: "With Manage messages it can close anyone's issue." },
  { k: "archive", group: "Issues (moderation)", ico: "archive", label: "Archive issues", short: "archive issues", at: "app", desc: "Move done issues out of the issue list (they stay in the channel).", risk: "Archived issues leave the main view for everyone." },
  // management (bot approvals): what it may ask for; each request waits for a person unless "Apply without approval" is on
  { k: "channels", group: "Management (risky)", ico: "hash", label: "Manage channels", short: "ask to manage channels", at: "app", desc: "Ask to create, rename, move and delete channels and categories, set topics and slowmode, and a role's permissions in a channel.", risk: "A request it gets approved can delete channels or hide them from people.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage channels, unless \"Apply without approval\" below is on." },
  { k: "roles", group: "Management (risky)", ico: "tag", label: "Manage roles", short: "ask to manage roles", at: "app", desc: "Ask to create, edit and delete roles (name, colour, permissions) and to give members roles or take them away.", risk: "Roles decide who may do what: an approved request can hand out permissions.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage roles, unless \"Apply without approval\" below is on." },
  { k: "moderate", group: "Management (risky)", ico: "hammer", label: "Moderate members", short: "ask to moderate", at: "app", desc: "Ask to time out, kick, ban and unban members.", risk: "An approved request removes people from the server.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Timeout members, Kick members or Ban members, unless \"Apply without approval\" below is on." },
  { k: "server", group: "Management (risky)", ico: "gear", label: "Manage server settings", short: "ask to change server settings", at: "app", desc: "Ask to rename the server, change its description, view-once mode, message receipts, edit history and the welcome screen.", risk: "Server settings change what everyone sees: an approved request can turn on view-once mode or edit history.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Manage server, unless \"Apply without approval\" below is on. Edit history always waits for a person, with its privacy warning." },
  { k: "invites", group: "Management (risky)", ico: "link", label: "Create invites", short: "ask for invites", at: "app", desc: "Ask for invite links (how long they work, how many people) and to revoke them. Once one is approved, the bot gets the link.", risk: "Whoever gets an invite link can join the server.", more: "Off: the bot can't even ask. On: it can ask, and every request waits in Server settings → Bot approvals for a person who has Create invite, unless \"Apply without approval\" below is on." },
];
// the Claude bot's commands (tools/claude-bot.mjs). use(w, n): how to call it; ex: an example; needs: the ability it uses
export const BOT_CMD_INFO = [
  { k: "mention", ico: "at", use: (w, n) => `@${n} <question>`, desc: "Answers when someone @mentions it.", ex: (w, n) => `@${n} what's a good name for a channel about recipes?`, needs: "post" },
  { k: "reply", ico: "reply", use: () => "↩ Reply to its message", desc: "Answers replies to its own messages, so a conversation can go on.", ex: () => "(a reply to the bot) and in Dutch?", needs: "post" },
  { k: "every", ico: "chat", use: () => "", desc: "Answers every message where its own config file says so (everyMessage; open channels and channels that were open). Off: never.", ex: () => "", needs: "post" },
  { k: "ask", ico: "bot", slash: true, use: (w) => `/${w} ask <question>`, desc: "The same as an @mention.", ex: (w) => `/${w} ask how do I make a poll?`, needs: "post" },
  { k: "summarize", ico: "list", slash: true, use: (w) => `/${w} summarize [n]`, desc: "Sums up the last n messages here (30 if left out, at most 100).", ex: (w) => `/${w} summarize 50`, needs: "read" },
  { k: "tldr", ico: "file-text", slash: true, use: (w) => `/${w} tldr`, desc: "Sent as a reply: a short TL;DR of that one message.", ex: (w) => `(reply to a long message) /${w} tldr`, needs: "read" },
  { k: "translate", ico: "globe", slash: true, use: (w) => `/${w} translate <language> [text]`, desc: "Translates the text, or the message you reply to.", ex: (w) => `/${w} translate Dutch good morning everyone`, needs: "post" },
  { k: "issues", ico: "issue", slash: true, use: (w) => `/${w} issues [status]`, desc: "Lists the issues of an issue-mode channel (open ones, or open / doing / done / wontfix). No AI involved.", ex: (w) => `/${w} issues doing`, needs: "read" },
  { k: "help", ico: "info", slash: true, use: (w) => `/${w} help`, desc: "Lists the commands that work in this channel.", ex: (w) => `/${w} help`, needs: "post" },
];
export const BOT_AT = { app: "Every Hive app checks this: what it does against it is ignored or folded away.", bot: "Only the bot's own tools check this (Hive's MCP server and the Claude bot): no app can see a bot read or open something." };
export const botCfgOf = (s, uid) => (s && s.g && s.g.botCfg ? s.g.botCfg.get(uid) || null : null);
export const botWordFor = (s, uid) => { const c = botCfgOf(s, uid); return (c && c.word) || botWordOf((s.g.roster.get(uid) || {}).name); };
export function botDefaults() { return { on: true, abl: { ...BOT_ABL }, cmd: Object.fromEntries(Object.keys(BOT_CMD).map((k) => [k, { on: BOT_CMD[k], ch: null }])), ch: null, rate: BOT_RATE, word: null, direct: false }; }
export const botClone = (c) => ({ on: c.on, abl: { ...c.abl }, cmd: Object.fromEntries(Object.entries(c.cmd).map(([k, v]) => [k, { on: v.on, ch: v.ch ? [...v.ch] : null }])), ch: c.ch ? [...c.ch] : null, rate: c.rate, word: c.word || null, direct: !!c.direct });
export function botEvent(uid, d) {
  return { k: "bot-config", uid, on: d.on, abilities: { ...d.abl }, commands: Object.fromEntries(Object.entries(d.cmd).map(([k, v]) => [k, { on: v.on, channels: v.ch }])), channels: d.ch, rate: d.rate, ...(d.word ? { word: d.word } : {}), ...(d.direct ? { direct: true } : {}) }; // direct: Apply without approval (bot approvals)
}
export const botSame = (a, b) => JSON.stringify(botEvent("", a)) === JSON.stringify(botEvent("", b));
// "Claude can: read, post, react · Commands: @mention, replies, /claude ask, /claude summarize"
export function botSummary(d, word, name, s = null) {
  if (!d.on) return `${name} is paused: it does nothing here.`;
  const can = BOT_ABL_INFO.filter((x) => d.abl[x.k]).map((x) => x.short);
  const cmds = BOT_CMD_INFO.filter((x) => d.cmd[x.k] && d.cmd[x.k].on).map((x) => (x.k === "mention" ? "@mention" : x.k === "reply" ? "replies" : x.k === "every" ? "every message" : `/${word} ${x.k}`));
  const where = d.ch ? ` · in ${d.ch.length === 1 && s && s.channels.get(d.ch[0]) ? "#" + s.channels.get(d.ch[0]).name : d.ch.length + " channels"}` : "";
  const direct = d.direct && BOT_ABL_INFO.some((x) => x.group === "Management (risky)" && d.abl[x.k]) ? " · applies management changes WITHOUT approval" : "";
  return `${name} can: ${can.join(", ") || "nothing"} · Commands: ${cmds.join(", ") || "none"}${where} · at most ${d.rate} a minute per channel${direct}`;
}
// the audit log's line
export function botCfgDesc(s, m) {
  const name = nameOf(s, m.uid);
  if (!botObj(m.abilities) || !botObj(m.commands)) return `changed the bot settings of ${name}`;
  const d = botCfgNorm(m), old = botCfgOf(s, m.uid);
  if (!d.on) return `paused the bot ${name}`;
  return `${old && !old.on ? "resumed" : "set"} the bot ${name}: ${botSummary(d, d.word || botWordOf(name), name, s).replace(name + " can: ", "can ")}`;
}
export const botOffText = (why) => "Hidden by this server's bot settings: " + (why === "paused" ? "the bot is paused" : why) + ".";

// --- on receipt: handleRowInner / handleThreadRow, after govMsg. gate.bot (gateEvent): the settings as of the row
// don't allow it; else the rate: more of its messages in the minute before this one, in this channel or thread, than
// its settings allow
export function botMsgMark(s, box, row, msg, gate) {
  if (gate.bot) { msg.botOff = gate.bot; return; }
  if (!msg.v || !gate.sec) return;
  const a = authAt(s, Number(row.id)), c = a.botCfg && isBotIn(a, msg.s) ? a.botCfg.get(msg.s) : null;
  if (!c) return;
  const t = Date.parse(msg.at), from = t - 60e3;
  let n = 0;
  for (let i = box.rows.length - 1; i >= 0; i--) {
    const x = box.rows[i], xt = Date.parse(x.at);
    if (xt > t) continue;
    if (xt <= from) break;
    if (x.s === msg.s && x.id !== msg.id && !x.botOff && !x.local) n++;
  }
  if (n >= c.rate) msg.botOff = `over its limit of ${c.rate} message${c.rate === 1 ? "" : "s"} a minute here`;
}
// appendMessage's hook: a run of one bot's folded messages is one line; "Show" opens that run
export function botFold(s, m, log) {
  const who = dispName(s, m.s, m.n), k = log._botf;
  const line = (n) => `${n} message${n === 1 ? "" : "s"} from ${who} hidden`;
  if (k && k.uid === m.s && log.lastElementChild === k.el) { k.list.push(m); k.txt.textContent = line(k.list.length); return true; }
  const list = [m], txt = mkEl("span", { text: line(1) });
  const el = mkEl("div", { class: "msg blocked-msg bot-fold", title: botOffText(m.botOff) }, mkEl("span", { class: "blk-ico", ico: "bot" }), txt,
    mkEl("span", { class: "bot-fold-why", text: "· " + (m.botOff === "paused" ? "paused by the server's bot settings" : "not allowed by the server's bot settings") }),
    mkEl("button", { type: "button", class: "linkish", text: "Show", onclick: () => { for (const x of list) x.botShow = true; if (m.th) scheduleThreadRender(); else scheduleRender(); } }));
  log.append(el);
  log._botf = { uid: m.s, el, txt, list };
  log._last = null;
  return true;
}

// --- the message box: each bot's commands, with Tab completion (slashAll). Only in a channel's own box (the Claude bot
// can't post in threads), where the bot is active, may post and can see the channel, and only the commands that are on
// there. The text goes out as typed ("/claude summarize 20"): the bot reads it like any message.
// The Claude bot's own admin commands (tools/claude-bot.mjs: the server owner and Administrators; "@Claude status" works the
// same). Offered in the hints only to them. Not switches on the Bots page; its pause is the bot's own per-channel mute, the
// Bots page's Active switch is the server-wide one and wins.
const BOT_ADMIN_CMDS = [["status", "Admins: how the bot is doing here"], ["pause", "Admins: the bot's own mute in this channel (Server settings → Bots pauses it everywhere)"],
  ["resume", "Admins: undo the bot's own pause here"], ["forget", "Admins: it ignores everything said here before this"], ["pardon", "@name · Admins: clear someone's strikes and block"]];
const botAdminOpts = (s) => (s.g.owner === s.me || iCan(s, P.ADMIN) ? BOT_ADMIN_CMDS : []);
export function botSlash(k) {
  if (k !== "main") return [];
  const s = cur(), chId = s && s.current;
  if (!s || s.dm || !s.g || !s.g.secured || !chId || S.home || chanAi(s, chId) === "none") return [];
  const out = [];
  for (const r of aiBots(s)) {
    const word = botWordFor(s, r.uid);
    if (out.some((x) => x.c === word) || botWhy(s.g, r.uid, "msg", chId) || !(permsIn(s.g, r.uid, chId) & P.VIEW_CHANNEL)) continue;
    const subs = BOT_CMD_INFO.filter((x) => x.slash && !botCmdWhy(s.g, r.uid, x.k, chId));
    if (!subs.length) continue;
    const name = srvName(s, r.uid, r.name);
    out.push({ c: word, a: "<command> …", d: `Ask ${name}: ${subs.map((x) => x.k).join(", ")}`, bot: name + " (bot)", empty: true,
      tf: (x) => "/" + word + (x ? " " + x : ""),
      args: [{ n: "command", o: subs.map((x) => [x.k, x.use(word, name).replace(/^\/\S+\s+\S+\s*/, "") + (x.use(word, name).match(/^\/\S+\s+\S+\s+\S/) ? " · " : "") + x.desc]).concat(botAdminOpts(s)),
        chk: (v) => { const w = v.toLowerCase(); return Object.prototype.hasOwnProperty.call(BOT_CMD, w) && !subs.some((x) => x.k === w) ? `/${word} ${w} is turned off here (the server's bot settings)` : ""; } },
      { n: "text", rest: true }] });
  }
  return out;
}
// the command words of the bots in box k's server (slashMissingAll)
export const botWords = (k) => { const s = k === "thread" ? T.s : cur(); return s && !s.dm && s.g && s.g.secured ? [...new Set(aiBots(s).map((r) => botWordFor(s, r.uid)))] : []; };
// "/claude" where none of the bot's commands work: why (slashMissing); the text stays in the box
export function botCmdMissing(name, k) {
  const s = k === "thread" ? T.s : cur();
  if (!s || s.dm || !s.g || !s.g.secured) return null;
  const r = aiBots(s).find((b) => botWordFor(s, b.uid) === String(name).toLowerCase());
  if (!r) return null;
  const who = srvName(s, r.uid, r.name), chId = k === "thread" ? (curThread() || {}).chId : s.current;
  const out = (line) => ({ id: null, who: who + " (bot)", ico: "bot", c: name.toLowerCase(), a: "<command> …", d: `Commands of ${who}`, line,
    acts: iCan(s, P.MANAGE_SERVER) ? [{ label: "Bot settings", run: () => openServerSettings(s, "bots") }] : [] });
  if (k === "thread") return out(`${who} can't answer in threads: use /${name.toLowerCase()} in the channel itself`);
  if (!chId || chanAi(s, chId) === "none") return out(`This channel is user only: no bot reads it`);
  const w = botWhy(s.g, r.uid, "msg", chId);
  if (w === "paused") return out(`${who} is paused in this server (the server's bot settings)`);
  if (w) return out(`${who} ${w === "not active in this channel" ? "isn't active in this channel" : w} (the server's bot settings)`);
  if (!(permsIn(s.g, r.uid, chId) & P.VIEW_CHANNEL)) return out(`${who} can't see this channel`);
  return out(`Every command of ${who} is turned off here (the server's bot settings)`);
}

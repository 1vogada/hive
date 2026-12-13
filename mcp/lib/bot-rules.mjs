import { fail } from "./core.mjs";
import {
  aiModeOf, chanOf, isBotIn, MOD_NEED, normOrder, normRole, normRoleList, P, permsIn, RID_RE, rolePos, TIMEOUT_MAX,
  topPos,
} from "./gov.mjs";
import { UID_RE } from "./identity.mjs";
import { label } from "./servers.mjs";

// ---------- bot settings (app.js "bot settings": the same rules, copied between the markers) ----------
// {k:"bot-config", uid, on, abilities, commands, channels, rate, word?}: what a bot may do in a server, set in Server settings →
// Bots (Manage server). This MCP server is a bot: it refuses what its own settings don't allow (botRefuse), with the reason,
// and drops other bots' rows that the apps ignore or fold (gateRow). No settings saved for it: nothing extra is restricted.
// >>> bot settings rules (mcp/lib/bot-rules.mjs has the same code; mcp/test.mjs compares the two)
const BOT_ABL = { read: true, files: false, post: true, react: true, edit: true, threads: true, attach: false, disappear: false, everyone: false, issues: false, archive: false,
  channels: false, roles: false, moderate: false, invites: false, server: false }; // management (bot approvals): off until someone turns it on
const BOT_CMD = { mention: true, reply: true, every: true, ask: true, summarize: true, tldr: true, translate: true, issues: true, help: true };
const BOT_RATE = 6, BOT_RATE_MAX = 60;
const BOT_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/, BOT_WORD_RE = /^[a-z][a-z0-9]{1,15}$/;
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
function botCmdWhy(a, uid, name, chId = null) {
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
const botWordOf = (name) => { const w = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 16); return w.length >= 2 ? w : "bot"; };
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
const BOT_MGMT = { channel: "channels", "rename-channel": "channels", topic: "channels", "delete-channel": "channels", order: "channels", "channel-category": "channels",
  "channel-mode": "channels", "channel-settings": "channels", "channel-perms": "channels", category: "channels", "rename-category": "channels", "delete-category": "channels",
  "category-order": "channels", role: "roles", "role-delete": "roles", "role-order": "roles", "member-roles": "roles", "role-pick": "roles",
  timeout: "moderate", kick: "moderate", ban: "moderate", unban: "moderate", nick: "moderate", invite: "invites", "invite-revoke": "invites",
  "rename-server": "server", "server-profile": "server", "server-setting": "server", welcome: "server" };
export const BOT_MGMT_NO = { channels: "may not manage channels", roles: "may not manage roles", moderate: "may not moderate members", invites: "may not create or revoke invites", server: "may not change the server's settings" };
const BOT_SELF_GOV = new Set(["member", "profile", "leave", "rekey", "keys", "chan-keys", "self-roles", "role-self", "bot-proposal", "bot-proposal-done"]);
export const PROP_TTL = 7 * 86400e3, PROP_ACTS = 30, PROP_MAX = 25, PROP_LEN = 6000, PROP_WHY = 300;
const PROP_FIELDS = { channel: ["id", "name", "cat", "ai", "ann", "type", "mode"], "rename-channel": ["id", "name"], topic: ["id", "topic"], "delete-channel": ["id"], order: ["ids"],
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
export function selfRaiseWhy(g, bot, a) {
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
const propSelfWhy = (g, bot, acts) => { for (const a of Array.isArray(acts) ? acts : []) { const w = selfRaiseWhy(g, bot, a); if (w) return w; } return null; };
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
export function propActWhy(a) {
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
// what this MCP server's settings say, for hive_list_channels / hive_wait_for_messages and tools/claude-bot.mjs. Not set
// up: everything allowed (only roles and AI modes limit it), rate null (the bot's own limits only)
export function botConfigOut(srv, name = "Claude") {
  const g = srv.g, c = g.secured && isBotIn(g, srv.me) ? g.botCfg.get(srv.me) : null;
  const word = (c && c.word) || botWordOf((g.roster.get(srv.me) || {}).name || name);
  if (!c) return { configured: false, paused: false, word, rate: null, channels: null, abilities: Object.fromEntries(Object.keys(BOT_ABL).map((k) => [k, !BOT_MGMT_NO[k]])), apply_without_approval: false, commands: Object.fromEntries(Object.keys(BOT_CMD).map((k) => [k, { on: true, channels: null }])) };
  return { configured: true, paused: !c.on, word, rate: c.rate, channels: c.ch, abilities: { ...c.abl }, apply_without_approval: !!c.direct, commands: Object.fromEntries(Object.entries(c.cmd).map(([k, v]) => [k, { on: v.on, channels: v.ch }])),
    set_by: c.by ? (g.roster.get(c.by) || {}).name || "#" + c.by.slice(0, 6) : null, set_at: c.at || null };
}
// a tool call this MCP server's bot settings don't allow: a clear error (kind: as botWhy's; ch: the channel)
export function botRefuse(srv, kind, ch = null) {
  if (!srv.g.secured) return;
  const why = botWhy(srv.g, srv.me, kind, ch ? ch.id : null);
  if (!why) return;
  const what = why === "paused" ? "this bot is paused" : why === "not active in this channel" ? `this bot isn't active in #${ch ? ch.name : "this channel"}` : "this bot " + why;
  fail(`Not allowed by the bot settings of "${label(srv)}" (Server settings → Bots): ${what}.${["read", "attachment", "wait"].includes(kind) ? "" : " Every Hive app would ignore or hide it."} Someone with Manage server can change that.`);
}
// its rate (messages a minute in one channel): the apps fold what goes over it, so it's refused here first
export function botRateRefuse(srv, ch) {
  const c = srv.g.secured && isBotIn(srv.g, srv.me) ? srv.g.botCfg.get(srv.me) : null;
  if (!c) return;
  const now = Date.now(), list = ((srv.botSent ||= new Map()).get(ch.id) || []).filter((t) => t > now - 60e3);
  srv.botSent.set(ch.id, list);
  if (list.length >= c.rate) fail(`Not allowed by the bot settings of "${label(srv)}" (Server settings → Bots): at most ${c.rate} message${c.rate === 1 ? "" : "s"} a minute in #${ch.name}; try again in ${Math.ceil((list[0] + 60e3 - now) / 1000)} s. Every Hive app would fold the extra ones away.`);
}
export const botSentNote = (srv, ch) => { const l = (srv.botSent ||= new Map()).get(ch.id) || []; l.push(Date.now()); srv.botSent.set(ch.id, l); };
export const botRules = { BOT_ABL, BOT_CMD, botCfgWhy, botCfgNorm, botWhy, botCmdWhy, botWordOf }; // (bot settings, compared with app.js in mcp/test.mjs)
export const approvalRules = { BOT_MGMT, PROP_FIELDS, PROP_TTL, PROP_ACTS, botGovWhy, botDirectNo, propActWhy, propWhy, propDoneWhy, propNeed, propState, selfRaiseWhy, propSelfWhy }; // (bot approvals, compared with app.js in mcp/test.mjs)

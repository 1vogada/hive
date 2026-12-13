import {
  BOT_MGMT_NO, PROP_ACTS, PROP_LEN, PROP_TTL, PROP_WHY, propActWhy, propNeed, propState, selfRaiseWhy,
} from "./bot-rules.mjs";
import { b64u, channelSlug, clean, fail, unb64u } from "./core.mjs";
import { inviteKeys, lobbyKeys, seal, sha256hex } from "./crypto.mjs";
import { rpc } from "./db.mjs";
import { catName, govDefaults, isBotIn, P } from "./gov.mjs";
import { nowSrv } from "./identity.mjs";
import { curEpoch, writeToken } from "./keys.mjs";
import { refreshMeta } from "./meta.mjs";
import { ensureMember, insertMeta, mayWrite } from "./posting.mjs";
import { authorize } from "./replay.mjs";
import { label, resolve } from "./servers.mjs";

// ---------- server management, with a person's approval (app.js "bot approvals") ----------
// Every management tool builds the settings events the app itself posts (acts: channels, categories, roles, member roles,
// timeouts, kicks, bans, invites) and, by default, posts one signed {k:"bot-proposal", acts, why}. Nothing changes until a
// person with the permission approves it in Server settings → Bot approvals: their app then posts the acts, signed by
// them. Only while the server's bot settings have "Apply without approval" on for this bot (and the matching ability,
// and this bot's own roles allow it, and botDirectNo agrees) are the acts posted directly, signed by this MCP server.
// Before anything is written: an owned server, the ability ("Management (risky)" on the Bots page), the shape of every
// act (propActWhy), and the targets (channel, category, role, member, invite) exist.
const PERM_NAME = { ADMIN: "Administrator", MANAGE_SERVER: "Manage server", MANAGE_ROLES: "Manage roles", MANAGE_CHANNELS: "Manage channels", MANAGE_EMOJI: "Manage emoji",
  MANAGE_PLUGINS: "Manage plugins", MANAGE_MESSAGES: "Manage messages", MANAGE_THREADS: "Manage threads", MENTION_EVERYONE: "Mention @everyone", VIEW_AUDIT_LOG: "View audit log",
  CREATE_INVITE: "Create invite", VIEW_CHANNEL: "View channels", SEND: "Send messages", REACT: "Add reactions", ATTACH: "Attach files", LONG_MESSAGES: "Send long messages",
  KICK: "Kick members", BAN: "Ban members", TIMEOUT: "Timeout members", CHANGE_NICKNAME: "Change nickname", MANAGE_NICKNAMES: "Manage nicknames" };
export const permNames = (bits) => Object.keys(PERM_NAME).filter((k) => bits & P[k]).map((k) => PERM_NAME[k]);
const permKey = (x) => String(x || "").toLowerCase().replace(/[^a-z@]/g, "");
// ["Manage messages", "SEND", "send messages"] -> bits; unknown names: a clear error
export function permBits(list, what = "permissions") {
  if (list == null) return 0;
  if (!Array.isArray(list)) fail(`${what} must be a list of permission names, e.g. ["Send messages", "Manage messages"].`);
  let bits = 0;
  for (const x of list) {
    const k = Object.keys(PERM_NAME).find((p) => permKey(p) === permKey(x) || permKey(PERM_NAME[p]) === permKey(x));
    if (!k) fail(`Unknown permission "${x}". Known: ${Object.values(PERM_NAME).join(", ")}.`);
    bits |= P[k];
  }
  return bits;
}
export const MGMT_LABEL = { channels: "Manage channels", roles: "Manage roles", moderate: "Moderate members", invites: "Create invites", server: "Manage server settings" };
export const roleName = (srv, rid) => (rid === "everyone" ? "@everyone" : (srv.g.roles.get(rid) || {}).name || "a role");
export const memberName = (srv, uid) => (srv.g.roster.get(uid) || {}).name || "#" + String(uid).slice(0, 6);
const chName = (srv, id) => (srv.channels.has(id) ? "#" + srv.channels.get(id).name : "a channel");
export const isoOf = (ms) => (ms ? new Date(ms).toISOString() : null);
// an owned server, this bot's management ability on, it may post at all
export async function mgmtServer(ctx, a, abilities, signal) {
  const { srv } = await resolve(ctx, a, signal, { channel: false });
  const g = srv.g;
  if (srv.dm) fail("Not in direct messages.");
  if (!g.secured) fail(`"${label(srv)}" has no owner yet: management (and bot settings) need a server with an owner, and every app would ignore it.`);
  const c = isBotIn(g, srv.me) ? g.botCfg.get(srv.me) : null;
  const where = `"${label(srv)}" (Server settings → Bots → ${ctx.name} → Management (risky))`;
  if (!c) fail(`Not allowed by the bot settings of ${where}: this bot's settings were never saved, so management is off. Someone with Manage server can turn on ${abilities.map((x) => `"${MGMT_LABEL[x]}"`).join(" and ")} for it.`);
  if (!c.on) fail(`Not allowed by the bot settings of "${label(srv)}" (Server settings → Bots): this bot is paused. Someone with Manage server can change that.`);
  const off = abilities.filter((x) => !c.abl[x]);
  if (off.length) fail(`Not allowed by the bot settings of ${where}: this bot ${BOT_MGMT_NO[off[0]]} ("${MGMT_LABEL[off[0]]}" is off). Someone with Manage server can turn it on; every change would still wait for a person's approval unless "Apply without approval" is on too.`);
  await mayWrite(ctx, srv, signal);
  await ensureMember(ctx, srv, signal);
  return srv;
}
export function findRole(srv, spec) {
  const raw = String(spec ?? "").trim().replace(/^@/, ""), want = raw.toLowerCase();
  if (want === "everyone") return "everyone";
  const ids = srv.g.roleOrder.filter((rid) => srv.g.roles.has(rid));
  let hits = ids.filter((rid) => rid === raw);
  if (!hits.length) hits = ids.filter((rid) => srv.g.roles.get(rid).name.toLowerCase() === want);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) fail(`More than one role is called "${raw}": ids ${hits.join(", ")}. Use the id (hive_manage_info lists them).`);
  fail(`No role "${spec}" in "${label(srv)}". Roles: ${ids.map((rid) => srv.g.roles.get(rid).name).join(", ") || "none"} (and @everyone).`);
}
export function findMember(srv, spec) {
  const raw = String(spec ?? "").trim().replace(/^@/, ""), want = raw.toLowerCase();
  const all = [...srv.g.roster.values()];
  let hits = all.filter((r) => r.uid === raw);
  if (!hits.length && /^#[A-Za-z0-9_-]{4,}$/.test(raw)) hits = all.filter((r) => r.uid.startsWith(raw.slice(1)));
  if (!hits.length) hits = all.filter((r) => !r.left && r.name.toLowerCase() === want);
  if (!hits.length) hits = all.filter((r) => r.name.toLowerCase() === want);
  if (hits.length === 1) return hits[0].uid;
  if (hits.length > 1) fail(`More than one member is called "${raw}": ${hits.map((r) => "#" + r.uid.slice(0, 6)).join(", ")}. Use the id (hive_manage_info lists them).`);
  fail(`No member "${spec}" in "${label(srv)}" (hive_manage_info lists the members).`);
}
export function findCat(srv, spec) {
  const raw = String(spec ?? "").trim(), want = raw.toLowerCase(), cats = [...srv.cats.values()];
  let hits = cats.filter((c) => c.id === raw);
  if (!hits.length) hits = cats.filter((c) => c.name.toLowerCase() === want);
  if (hits.length === 1) return hits[0].id;
  if (hits.length > 1) fail(`More than one category is called "${raw}": ids ${hits.map((c) => c.id).join(", ")}. Use the id.`);
  fail(`No category "${spec}" in "${label(srv)}". Categories: ${cats.map((c) => c.name).join(", ") || "none"}.`);
}
// what a settings event would get from the replay if this MCP server posted it now: null (it counts) or why not
function dryRun(srv, m) {
  const g = srv.g, e = { id: srv.metaLastId + 0.5, at: new Date(nowSrv()).toISOString(), m: { ...m, s: srv.me }, ver: { ok: true, uid: srv.me }, ep: g.prot ? g.epoch : 0, srv: g.prot ? g.prot.pid : null };
  g.now = nowSrv();
  try { return authorize(srv, e, srv.me); } finally { delete g.now; }
}
// one act in plain words ("Create channel #jira-updates in category Dev, AI + users")
export function actText(srv, a, made = {}) {
  const ch = (id) => (made[id] ? "#" + made[id] : chName(srv, id)), cat = (id) => (srv.cats.has(id) ? srv.cats.get(id).name : made[id] || "a category");
  const role = (rid) => (made[rid] ? made[rid] : roleName(srv, rid)), who = (uid) => memberName(srv, uid), why = a.reason ? ` (reason: ${clean(a.reason, 200)})` : "";
  switch (a.k) {
    case "channel": made[a.id] = channelSlug(a.name); return `Create ${a.ann ? "announcement " : a.type ? a.type + " " : ""}channel #${channelSlug(a.name)}${typeof a.cat === "string" ? " in category " + cat(a.cat) : ""}${srv.g.prot ? (a.ai === "members" ? ", AI + users (bots can read it)" : ", user only (no bot can read it)") : ""}`;
    case "rename-channel": return `Rename ${ch(a.id)} to #${channelSlug(a.name)}`;
    case "topic": return clean(a.topic, 200) ? `Set the topic of ${ch(a.id)} to "${clean(a.topic, 200)}"` : `Clear the topic of ${ch(a.id)}`;
    case "delete-channel": return `Delete ${ch(a.id)} (for everyone)`;
    case "order": return `Reorder the channels: ${(Array.isArray(a.ids) ? a.ids : []).slice(0, 8).map(ch).join(", ")}`;
    case "channel-category": return typeof a.cat === "string" ? `Move ${ch(a.id)} to category ${cat(a.cat)}` : `Move ${ch(a.id)} out of its category`;
    case "channel-mode": return `Make ${ch(a.id)} ${a.mode} for notifications`;
    case "channel-settings": {
      const p = [];
      if ("slow" in a) p.push(a.slow ? `slowmode ${a.slow} s` : "slowmode off");
      if ("ttl" in a) p.push(a.ttl ? `disappearing messages after ${a.ttl} s` : "disappearing messages off");
      if ("ai" in a) p.push(a.ai === "members" ? "AI + users (bots can read new messages)" : "user only (no bot can read it)");
      if ("ann" in a) p.push(a.ann ? "an announcement channel" : "a normal text channel");
      if ("aiHelper" in a) p.push(a.aiHelper ? "AI helper allowed" : "AI helper off");
      if ("issues" in a) p.push(a.issues ? "issue mode on" : "issue mode off");
      if ("issueTriage" in a) p.push(a.issueTriage === "everyone" ? "everyone may set issue statuses" : "only Manage messages sets issue statuses");
      if ("minRole" in a) p.push(a.minRole ? "only " + role(a.minRole) + " and above see it" : "no minimum role");
      return `Set ${ch(a.id)}: ${p.join(", ") || "no change"}`;
    }
    case "channel-perms": {
      const t = a.t === "r" ? (a.tid === "everyone" ? "@everyone" : role(a.tid)) : who(a.tid);
      return !a.a && !a.d ? `In ${ch(a.id)}: ${t} back to the default permissions` : `In ${ch(a.id)}, for ${t}:${a.a ? " allow " + permNames(a.a).join(", ") : ""}${a.a && a.d ? ";" : ""}${a.d ? " deny " + permNames(a.d).join(", ") : ""}`;
    }
    case "category": made[a.id] = catName(a.name); return `Create category ${catName(a.name)}`;
    case "rename-category": return `Rename category ${cat(a.id)} to ${catName(a.name)}`;
    case "delete-category": return `Delete category ${cat(a.id)} (its channels stay, without a category)`;
    case "category-order": return "Reorder the categories";
    case "role": {
      const old = srv.g.roles.get(a.rid), perms = Number.isInteger(a.perms) ? a.perms : null;
      if (!old) { made[a.rid] = clean(a.name, 40) || "new role"; return `Create role ${made[a.rid]}${a.color ? " (colour " + a.color + ")" : ""}${perms ? " with " + permNames(perms).join(", ") : " with no permissions"}`; }
      const p = [];
      if (a.rid !== "everyone" && clean(a.name, 40) && clean(a.name, 40) !== old.name) p.push("rename to " + clean(a.name, 40));
      if (a.rid !== "everyone" && (a.color || null) !== (old.color || null)) p.push(a.color ? "colour " + a.color : "no colour");
      if (perms != null && perms !== old.perms) { const add = perms & ~old.perms, del = old.perms & ~perms; if (add) p.push("add " + permNames(add).join(", ")); if (del) p.push("remove " + permNames(del).join(", ")); }
      if (a.rid !== "everyone" && !!a.hoist !== !!old.hoist) p.push(a.hoist ? "show separately" : "don't show separately");
      if (a.rid !== "everyone" && !!a.mentionable !== !!old.mentionable) p.push(a.mentionable ? "anyone may @mention it" : "not @mentionable");
      return `Change role ${roleName(srv, a.rid)}: ${p.join(", ") || "no change"}`;
    }
    case "role-delete": return `Delete role ${role(a.rid)}`;
    case "role-order": return `Reorder the roles (top first): ${(Array.isArray(a.ids) ? a.ids : []).map(role).join(", ")}`;
    case "member-roles": {
      const before = new Set(srv.g.memberRoles.get(a.uid) || []), after = new Set(Array.isArray(a.roles) ? a.roles : []);
      const add = [...after].filter((r) => !before.has(r)).map(role), del = [...before].filter((r) => !after.has(r)).map(role);
      return `Change ${who(a.uid)}'s roles:${add.length ? " give " + add.join(", ") : ""}${add.length && del.length ? ";" : ""}${del.length ? " take away " + del.join(", ") : ""}${add.length || del.length ? "" : " no change"}`;
    }
    case "timeout": return a.dur ? `Time out ${who(a.uid)} for ${Math.round(a.dur / 60000)} minutes${why}` : `Lift ${who(a.uid)}'s timeout`;
    case "kick": return `Kick ${who(a.uid)}${why}`;
    case "ban": return `Ban ${who(a.uid)}${why}`;
    case "unban": return `Unban ${who(a.uid)}`;
    case "invite": return `Create an invite: ${a.exp ? "works for " + (a.exp >= 86400 ? Math.round(a.exp / 86400) + " day(s)" : Math.round(a.exp / 3600) + " hour(s)") : "never expires"}, ${a.max ? "up to " + a.max + " people" : "no use limit"}${a.ch ? ", opens " + ch(a.ch) : ""}`;
    case "invite-revoke": { const inv = srv.g.invites.get(a.id); return `Revoke the invite ${String(a.id).slice(0, 8)}${inv && inv.by ? " made by " + who(inv.by) : ""}`; }
    case "nick": return clean(a.nick, 32) ? `Change ${who(a.uid)}'s nickname to "${clean(a.nick, 32)}"` : `Reset ${who(a.uid)}'s nickname`;
    case "role-pick": return `Set the role picker: ${(Array.isArray(a.groups) ? a.groups : []).map((x) => `${clean(x.name, 40) || "Roles"}${x.one ? " (pick one)" : ""}: ${(x.roles || []).map(role).join(", ")}`).join("; ") || "no groups (off)"}`;
    case "rename-server": return `Rename the server to "${clean(a.name, 60)}"`;
    case "server-profile": return clean(a.desc, 1000) ? `Set the server description to "${clean(a.desc, 200)}"` : "Clear the server description";
    case "server-setting":
      if (a.key === "edithist") return a.value === "on" ? `Turn edit history ON. Warning: ${EH_WARN}` : "Turn edit history off (earlier versions of edited messages are hidden again)";
      if (a.key === "viewonce") return a.value === "on" ? `Turn view-once mode on: messages disappear ${a.grace || 30} s after everyone has seen them, at the latest after ${Math.round((a.max || 86400) / 86400)} day(s)` : "Turn view-once mode off";
      if (a.key === "receipts") return a.value === "read" ? "Message receipts: also show who read a message" : "Message receipts: only show that a message was delivered";
      return `Server setting ${a.key}: ${a.value}`;
    case "welcome": return a.on ? `Turn on the welcome screen${clean(a.rules, 2000) ? " with rules" : ""}${Array.isArray(a.roles) && a.roles.length ? ", self-assignable roles: " + a.roles.map(role).join(", ") : ""}` : "Turn off the welcome screen";
    default: return a.k;
  }
}
const actsText = (srv, acts, made = {}) => acts.map((a) => actText(srv, a, made));
// edit history's warning: the same words as app.js EH_WARN (mcp/test.mjs compares them)
export const EH_WARN = "People edit messages to fix mistakes or to take back something they regret sharing. Turning this on shows everyone what they wrote before. Only turn it on where it's really needed, for example to keep evidence for moderation.";
// a proposal as the tools show it
export function propOut(ctx, srv, p) {
  const st = propState(p, nowSrv()), d = p.done, out = { id: String(p.id), status: st, proposed_by: memberName(srv, p.by), ...(p.by === srv.me ? { mine: true } : {}), proposed_at: isoOf(p.at), steps: actsText(srv, p.acts), ...(p.why ? { why: p.why } : {}) };
  if (st === "pending") { out.expires_at = isoOf(p.at + PROP_TTL); out.needs = permNames(propNeed(p.acts)); }
  if (d) Object.assign(out, { decided_by: memberName(srv, d.by), decided_at: isoOf(d.at), ...(d.note ? { note: d.note } : {}) });
  if (st === "approved" && p.by === srv.me) { // an approved invite: its link, for the bot that asked for it
    const links = [...srv.g.invites.entries()].filter(([, v]) => d.rows.includes(v.row) && v.i && !v.revoked).map(([id, v]) => ({ id, link: pageBase(ctx) + "#i." + v.i }));
    if (links.length) out.invites = links;
  }
  return out;
}
// where invite links point: the page of the configured server links, else the public app
function pageBase(ctx) {
  const conf = (ctx && ctx.conf) || {};
  if (typeof conf.page === "string" && /^https?:\/\//.test(conf.page)) return conf.page.replace(/#.*$/, "");
  for (const e of Array.isArray(conf.servers) ? conf.servers : []) { const t = typeof e === "string" ? e : e && (e.invite || e.link); if (typeof t === "string" && /^https?:\/\/[^#]+#/.test(t)) return t.slice(0, t.indexOf("#")); }
  return "https://hive.kiripad.dev/";
}
// an invite, the way createInvite in app.js makes it (hive_invite_create with the write token, then the invite event)
async function inviteCreate(ctx, srv, exp, max, chId, signal) {
  const I = globalThis.crypto.getRandomValues(new Uint8Array(32)), G = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const ik = await inviteKeys(I), lob = await lobbyKeys(G);
  const blob = await seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: srv.pid, g: b64u(G), n: srv.name, o: srv.g.owner, ...(chId ? { ch: chId } : {}) });
  await rpc(ctx, "hive_invite_create", { p_server: srv.pid, p_token: await writeToken(srv, curEpoch(srv)), p_id: ik.id, p_iv: blob.iv, p_ct: blob.ct, p_lobby_room: lob.room,
    p_lobby_hash: await sha256hex(lob.token), p_revoke_hash: await sha256hex(ik.revoke), p_expires_in: exp || null, p_max_uses: max || null }, signal);
  const row = await insertMeta(ctx, srv, { k: "invite", id: ik.id, i: b64u(I), g: b64u(G), exp: exp ? Math.round(nowSrv() + exp * 1000) : null, max: max || null }, signal);
  return { row, id: ik.id, link: pageBase(ctx) + "#i." + b64u(I) };
}
// an act -> the event this MCP server would post itself (bypass); invites: a stand-in for the dry run
const directEv = (a, dry = false) => (a.k === "timeout" ? { k: "timeout", uid: a.uid, until: a.dur ? Math.round(nowSrv() + a.dur) : 0, ...(a.reason ? { reason: a.reason } : {}) }
  : a.k === "invite" && dry ? { k: "invite", id: "0".repeat(64), i: "A".repeat(43), g: "A".repeat(43), exp: a.exp ? nowSrv() + a.exp * 1000 : null, max: a.max || null } : a);
// acts in chunks that each fit one proposal (PROP_ACTS steps, PROP_LEN characters); a group's acts (one channel with its
// topic, settings and permissions) stay together when they fit
export function propChunks(groups) {
  const out = [], fits = (l) => l.length <= PROP_ACTS && JSON.stringify(l).length <= PROP_LEN;
  let cur = [];
  for (const grp of groups) {
    if (!grp.length) continue;
    if (fits([...cur, ...grp])) { cur.push(...grp); continue; }
    if (cur.length) out.push(cur);
    cur = [];
    for (const a of grp) {
      if (!fits([a])) fail(`One step is too long for a proposal (${actText({ channels: new Map(), cats: new Map(), g: govDefaults() }, a)}).`);
      if (!fits([...cur, a])) { out.push(cur); cur = []; }
      cur.push(a);
    }
  }
  if (cur.length) out.push(cur);
  return out;
}
// post the acts as proposals, in order (one when they fit, else parts that say which to approve first)
async function propose(ctx, srv, groups, why, signal) {
  const chunks = propChunks(groups), out = [], made = {};
  for (let i = 0; i < chunks.length; i++) {
    const part = chunks.length > 1 ? `(part ${i + 1} of ${chunks.length}${i ? ", after proposal " + out[i - 1].proposal_id : ""}) ` : "";
    const reason = clean(part + (why || ""), PROP_WHY);
    const row = await insertMeta(ctx, srv, { k: "bot-proposal", acts: chunks[i], ...(reason ? { why: reason } : {}) }, signal);
    await refreshMeta(ctx, srv, { force: true, signal });
    const p = srv.g.props.get(Number(row.id));
    if (!p) fail(`${i ? `Posted ${i} proposal(s) (${out.map((x) => x.proposal_id).join(", ")}), but the` : "The"} proposal was ignored by every Hive app: ${(srv.g.ign && srv.g.ign.get(Number(row.id))) || "not accepted"}.`);
    out.push({ proposal_id: String(row.id), steps: chunks[i].map((a) => actText(srv, a, made)), needs: permNames(propNeed(chunks[i])), expires_at: isoOf(p.at + PROP_TTL) });
  }
  return out;
}
// "Apply without approval": post acts one by one while the replay would take each from me now. {done, links, stopped, ignored}
async function applyDirect(ctx, srv, acts, signal) {
  const rows = [], links = [];
  for (let i = 0; i < acts.length; i++) {
    const a = acts[i];
    if (i > 0) await refreshMeta(ctx, srv, { force: true, signal });
    const w = dryRun(srv, directEv(a, true));
    if (w) return { done: i, links, stopped: w, ignored: null };
    let row;
    if (a.k === "invite") { const x = await inviteCreate(ctx, srv, a.exp, a.max, a.ch || null, signal); row = x.row; links.push({ id: x.id, link: x.link }); }
    else if (a.k === "invite-revoke") {
      const inv = srv.g.invites.get(a.id);
      if (inv && inv.i) await rpc(ctx, "hive_invite_revoke", { p_id: a.id, p_auth: (await inviteKeys(unb64u(inv.i))).revoke }, signal);
      row = await insertMeta(ctx, srv, a, signal);
    } else row = await insertMeta(ctx, srv, directEv(a), signal);
    rows.push(Number(row.id));
  }
  await refreshMeta(ctx, srv, { force: true, signal });
  return { done: acts.length, links, stopped: null, ignored: rows.map((id) => srv.g.ign && srv.g.ign.get(id)).filter(Boolean)[0] || null };
}
// why a list of acts can't be sent at all (bad shape, or it would raise this bot's own rights), or null
export function actsWhy(srv, acts) {
  for (const a of acts) {
    const w = propActWhy(a);
    if (w) return `Can't do that: ${w}.`;
    const sw = selfRaiseWhy(srv.g, srv.me, a);
    if (sw) return `Refused: ${sw}. ${SELF_NOTE}`;
  }
  return null;
}
const SELF_NOTE = "A bot never raises its own rights (no roles or permissions for itself, no higher rank, not through an approval either).";
// the tools' common end: straight in with "Apply without approval" (each act while the replay would take it from me now),
// the rest (or everything) as one proposal (more when it doesn't fit in one). groups: the acts in groups that stay together.
export async function manage(ctx, srv, acts, why, signal, groups = null) {
  const all = groups ? groups.flat() : acts;
  if (!all.length) fail("Nothing to change.");
  const bad = actsWhy(srv, all);
  if (bad) fail(bad);
  if (!groups && (acts.length > PROP_ACTS || JSON.stringify(acts).length > PROP_LEN)) fail(`Too much in one change (at most ${PROP_ACTS} steps).`);
  const c = srv.g.botCfg.get(srv.me), steps = actsText(srv, all);
  let done = 0, links = [], stopped = null;
  if (c.direct) {
    const r = await applyDirect(ctx, srv, all, signal);
    if (r.ignored) return { status: "ignored", server: label(srv), steps, why: r.ignored, note: "Posted, but every Hive app ignores it." };
    ({ done, links, stopped } = r);
    if (!stopped) return { status: "applied", server: label(srv), steps, note: "Applied directly (Apply without approval is on for this bot); it shows in the server's Bot approvals history and audit log.", ...(links.length ? { invites: links } : {}) };
  }
  let left = done, rest = [];
  for (const grp of groups || [acts]) { const n = Math.min(left, grp.length); left -= n; if (grp.length > n) rest.push(grp.slice(n)); }
  const props = await propose(ctx, srv, rest, why, signal), restActs = rest.flat(), needs = permNames(propNeed(restActs));
  const ids = props.map((p) => p.proposal_id), one = props.length === 1;
  const who = `a person with ${needs.join(" and ")} has to approve ${one ? "it" : `them, in this order (${ids.join(", ")})`} in Server settings → Bot approvals. Check with hive_proposals; hive_wait_for_messages also reports decisions.`;
  const where = one ? { proposal_id: ids[0], expires_at: props[0].expires_at } : { proposal_ids: ids, proposals: props, expires_at: props[0].expires_at };
  if (done) return { status: "partly applied", server: label(srv), applied: steps.slice(0, done), not_applied: steps.slice(done), stopped_because: stopped, ...where, needs, ...(links.length ? { invites: links } : {}),
    note: `Applied directly: ${done} of ${all.length} steps. Step ${done + 1} can't be applied directly (${stopped}), so it and the rest wait as ${one ? "one proposal" : props.length + " proposals"}: ${who}` };
  return { status: "pending", server: label(srv), ...where, steps, needs,
    note: `Nothing has changed yet: ${who}${c.direct ? ` "Apply without approval" is on, but this can't be applied directly: ${stopped}.` : ""}` };
}
export const WHY = { type: "string", maxLength: PROP_WHY, description: "Why you want this, in one or two sentences: shown to the person who approves it." };
export const MGMT_NOTE = " This does NOT change anything by itself: it posts a proposal that waits until a person with the permission approves it in the app (Server settings → Bot approvals), unless the server turned on \"Apply without approval\" for this bot. Returns status pending with proposal_id (check it with hive_proposals) or applied. Needs the matching ability under Management (risky) on the server's Bots page.";

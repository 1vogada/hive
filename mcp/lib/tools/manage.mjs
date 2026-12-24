import { channelSlug, clean } from "../../../src/shared/basics.js";
import { propState } from "../../../src/shared/bots.js";
import {
  chanOf, INV_GRACE, invEnded, nickWhy, RP_GROUPS, RP_ROLES, rpSafe, SLOW_STEPS,
} from "../../../src/shared/gov-rules.js";
import { isBotIn, P, permsIn } from "../../../src/shared/governance.js";
import { CH_MODES, TTL_STEPS } from "../../../src/shared/messages.js";
import { fail } from "../core.mjs";
import { memberName } from "../features.mjs";
import { inRoster } from "../gov.mjs";
import { nowSrv, rand, VO_GRACE, VO_MAX, voNow } from "../identity.mjs";
import { catOrderNow, chanSetActs, layoutOf, layoutPlan, parseLayout, permActs, reorder } from "../layouts.mjs";
import {
  actText, findCat, findMember, findRole, isoOf, manage, MGMT_LABEL, MGMT_NOTE, mgmtServer, permBits, permNames,
  propChunks, propOut, roleName, WHY,
} from "../manage.mjs";
import { refreshMeta } from "../meta.mjs";
import { ensureMember, insertMeta, mayWrite } from "../posting.mjs";
import { findChannel, label, PLAIN_ID, resolve } from "../servers.mjs";
import { intArg } from "../tool-args.mjs";
import { CHANNEL, RO, SERVER } from "./schema.mjs";

// ---------- tools: server management (they propose; a person approves in the app) ----------
export const MANAGE_TOOLS = [
  // ---- server management (bot approvals): proposals a person approves in the app, unless "Apply without approval" is on
  {
    name: "hive_manage_info", title: "Server roles, members, categories, invites",
    description: "What management tools need to know about a server: its roles (id, name, colour, position, permissions, member count), categories and their channels, members (id, name, nickname, roles, bot, timed out, banned), invites (protected servers; without revoked ones and those that ended more than a week ago), what this MCP server's own roles allow, its management abilities and whether \"Apply without approval\" is on (Server settings → Bots), and how many of its proposals wait for approval. Read-only.",
    inputSchema: { type: "object", properties: { server: SERVER }, additionalProperties: false }, annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      const g = srv.g, now = nowSrv(), c = g.secured && isBotIn(g, srv.me) ? g.botCfg.get(srv.me) : null;
      const count = new Map();
      for (const [u, l] of g.memberRoles) if (inRoster(srv, u)) for (const rid of l) count.set(rid, (count.get(rid) || 0) + 1);
      const roles = g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid, i, l) => { const r = g.roles.get(rid); return { id: rid, name: r.name, ...(r.color ? { color: r.color } : {}), position: l.length - i, permissions: permNames(r.perms), ...(r.hoist ? { hoist: true } : {}), ...(r.mentionable ? { mentionable: true } : {}), members: count.get(rid) || 0 }; });
      roles.push({ id: "everyone", name: "@everyone", position: 0, permissions: permNames(g.roles.get("everyone").perms) });
      const inCat = (id) => srv.chOrder.filter((x) => srv.chCat.get(x) === id).map((x) => "#" + srv.channels.get(x).name);
      const members = [...g.roster.values()].filter((r) => !r.left || g.bans.has(r.uid)).map((r) => {
        const to = g.timeouts.get(r.uid);
        return { id: r.uid, name: r.name, ...(g.nicks.has(r.uid) ? { nickname: g.nicks.get(r.uid) } : {}), roles: (g.memberRoles.get(r.uid) || []).filter((rid) => g.roles.has(rid)).map((rid) => g.roles.get(rid).name), ...(r.uid === g.owner ? { owner: true } : {}), ...(isBotIn(g, r.uid) ? { bot: true } : {}),
          ...(to && to.until > now ? { timed_out_until: isoOf(to.until) } : {}), ...(g.bans.has(r.uid) ? { banned: true } : {}), ...(r.uid === srv.me ? { me: true } : {}) };
      });
      const invites = g.prot ? [...g.invites.entries()].filter(([, v]) => !v.revoked && !(v.exp && v.exp <= now - INV_GRACE)).map(([id, v]) => ({ id, by: v.by ? memberName(srv, v.by) : null, expires_at: v.exp ? isoOf(v.exp) : null, max_uses: v.max || null, ...{ Expired: { expired: true }, "Used up": { used_up: true } }[invEnded(g, v, now)] })) : null; // (each stays in the settings log for good)
      const mine = [...g.props.values()].filter((p) => p.by === srv.me && propState(p, now) === "pending").length;
      return { server: label(srv), owned: g.secured, protected: !!g.prot, roles, categories: [...srv.cats.values()].map((x) => ({ ...(PLAIN_ID.test(x.id) ? { id: x.id } : {}), name: x.name, channels: inCat(x.id) })),
        channels_without_category: srv.chOrder.filter((x) => !srv.cats.has(srv.chCat.get(x))).map((x) => "#" + srv.channels.get(x).name), members, invites,
        me: { id: srv.me, permissions: g.secured ? permNames(permsIn(g, srv.me, null, now)) : ["everything (nobody owns this server)"],
          management: c ? { channels: c.abl.channels, roles: c.abl.roles, moderate: c.abl.moderate, invites: c.abl.invites, server_settings: c.abl.server, apply_without_approval: !!c.direct, paused: !c.on } : { configured: false, note: "Management is off until someone saves this bot's settings with it on (Server settings → Bots)." },
          pending_proposals: mine } };
    },
  },
  {
    name: "hive_channel_create", title: "Create channel (needs approval)",
    description: "Propose a new channel, optionally in a category, with a topic and the same settings hive_channel_settings has (slowmode, disappearing timer, issue mode, notifications, AI helper, minimum role), and visible only to some roles (visible_to: @everyone can't see it, those roles can). type: text (default), announcement (only Manage server / Manage channels post), forum, media, or voice (people talk in it; it has a text chat too. No bot can be in a call). ai (protected servers): user_only (default: no bot can read it, not even this one) or ai_and_users (bots like this one can read and post). With Apply without approval on, what this bot may do is applied at once and whatever it can't (say, an override for a role above its own) waits as ONE proposal for the rest. A user-only channel's key is never shared with this bot, also when it made the channel." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, name: { type: "string", maxLength: 40, description: "Channel name, e.g. jira-updates." },
      category: { type: "string", description: "Category name or id (hive_manage_info)." }, topic: { type: "string", maxLength: 200 },
      type: { type: "string", enum: ["text", "announcement", "forum", "media", "voice", "stage"], default: "text" }, ai: { type: "string", enum: ["user_only", "ai_and_users"], description: "Who can read it (protected servers)." },
      slowmode_seconds: { type: "integer", enum: SLOW_STEPS }, disappear_seconds: { type: "integer", enum: TTL_STEPS }, issue_mode: { type: "boolean" }, issue_triage: { type: "string", enum: ["moderators", "everyone"] },
      notifications: { type: "string", enum: CH_MODES }, ai_helper: { type: "boolean" }, min_role: { type: "string" },
      visible_to: { type: "array", items: { type: "string" }, maxItems: 20, description: "Role names or ids: only these roles (and admins) see it." }, why: WHY },
      required: ["name"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      if (!clean(a.name, 40)) fail("Give the channel a name.");
      const id = rand(12), ev = { k: "channel", id, name: channelSlug(a.name) }, roleOf = (r) => findRole(srv, r);
      if (a.category) ev.cat = findCat(srv, a.category);
      if (a.type === "announcement") ev.ann = true; else if (["forum", "media", "voice", "stage"].includes(a.type)) ev.type = a.type;
      if (a.ai === "ai_and_users") { if (!srv.g.prot) fail("AI modes only exist in protected servers: here anyone with the link can read every channel."); ev.ai = "members"; }
      const acts = [ev];
      if (clean(a.topic, 200)) acts.push({ k: "topic", id, topic: clean(a.topic, 200) });
      acts.push(...chanSetActs(srv, id, {}, { ...a, ai: null }, roleOf, true), ...permActs(srv, id, null, null, (a.visible_to || []).filter((r) => !/^@?everyone$/i.test(String(r).trim())), roleOf));
      return { channel_id: id, ...(await manage(ctx, srv, acts, a.why, signal)) };
    },
  },
  {
    name: "hive_channel_edit", title: "Edit channel (needs approval)",
    description: "Propose changes to a channel: a new name, topic (\"\" clears it), slowmode (seconds, 0 = off), and/or a move: category (name or id; \"none\" = out of its category) and position (1 = first in that category)." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, name: { type: "string", maxLength: 40 }, topic: { type: "string", maxLength: 200 },
      slowmode_seconds: { type: "integer", enum: SLOW_STEPS }, category: { type: "string" }, position: { type: "integer", minimum: 1, maximum: 500 }, why: WHY },
      required: ["channel"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      const ch = findChannel(srv, a.channel), acts = [];
      if (a.name != null && channelSlug(a.name) !== ch.name) acts.push({ k: "rename-channel", id: ch.id, name: channelSlug(a.name) });
      if (a.topic != null && clean(a.topic, 200) !== (ch.topic || "")) acts.push({ k: "topic", id: ch.id, topic: clean(a.topic, 200) });
      if (a.slowmode_seconds != null) { if (!SLOW_STEPS.includes(a.slowmode_seconds)) fail(`slowmode_seconds must be one of ${SLOW_STEPS.join(", ")}.`); acts.push({ k: "channel-settings", id: ch.id, slow: a.slowmode_seconds }); }
      const curCat = srv.cats.has(srv.chCat.get(ch.id)) ? srv.chCat.get(ch.id) : null;
      const cat = a.category == null ? curCat : /^(none|no category|-)$/i.test(String(a.category).trim()) || a.category === "" ? null : findCat(srv, a.category);
      if (cat !== curCat) acts.push({ k: "channel-category", id: ch.id, cat });
      if (a.position != null) {
        const inCat = srv.chOrder.filter((x) => x !== ch.id && (srv.cats.has(srv.chCat.get(x)) ? srv.chCat.get(x) : null) === cat);
        const before = inCat[Math.min(a.position, inCat.length + 1) - 1], ids = srv.chOrder.filter((x) => x !== ch.id);
        ids.splice(before ? ids.indexOf(before) : inCat.length ? ids.indexOf(inCat.at(-1)) + 1 : ids.length, 0, ch.id);
        if (ids.join() !== srv.chOrder.join()) acts.push({ k: "order", ids });
      }
      if (!acts.length) fail("Nothing to change: give a new name, topic, slowmode_seconds, category or position.");
      return manage(ctx, srv, acts, a.why, signal);
    },
  },
  {
    name: "hive_channel_delete", title: "Delete channel (needs approval)",
    description: "Propose deleting a channel for everyone." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, why: WHY }, required: ["channel"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      const ch = findChannel(srv, a.channel);
      return manage(ctx, srv, [{ k: "delete-channel", id: ch.id }], a.why, signal);
    },
  },
  {
    name: "hive_category", title: "Create, rename or delete a category (needs approval)",
    description: "Propose a channel category change: action create (name), rename (category, name) or delete (category; its channels stay, without a category)." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, action: { type: "string", enum: ["create", "rename", "delete"] }, category: { type: "string", description: "The category (name or id) to rename or delete." },
      name: { type: "string", maxLength: 40 }, why: WHY }, required: ["action"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      if (a.action === "create") { if (!clean(a.name, 40)) fail("Give the category a name."); const id = rand(12); return { category_id: id, ...(await manage(ctx, srv, [{ k: "category", id, name: clean(a.name, 40) }], a.why, signal)) }; }
      const id = findCat(srv, a.category);
      if (a.action === "rename") { if (!clean(a.name, 40)) fail("Give the new name."); return manage(ctx, srv, [{ k: "rename-category", id, name: clean(a.name, 40) }], a.why, signal); }
      if (a.action === "delete") return manage(ctx, srv, [{ k: "delete-category", id }], a.why, signal);
      fail("action must be create, rename or delete.");
    },
  },
  {
    name: "hive_channel_permissions", title: "Channel permissions for a role (needs approval)",
    description: "Propose a role's permission override in one channel (\"@everyone\" works too): for each of view, send, react, attach, manage_messages, manage_threads say allow, deny or default (left out: unchanged). Deny view for @everyone and allow it for a role to make a channel private to that role." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, role: { type: "string", description: "Role name or id, or @everyone." },
      ...Object.fromEntries(["view", "send", "react", "attach", "manage_messages", "manage_threads"].map((k) => [k, { type: "string", enum: ["allow", "deny", "default"] }])), why: WHY },
      required: ["channel", "role"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      const ch = findChannel(srv, a.channel), rid = findRole(srv, a.role), o = ((chanOf(srv.g, ch.id) || { ow: { r: new Map() } }).ow.r.get(rid)) || [0, 0];
      let [al, de] = o;
      const BITS = { view: P.VIEW_CHANNEL, send: P.SEND, react: P.REACT, attach: P.ATTACH, manage_messages: P.MANAGE_MESSAGES, manage_threads: P.MANAGE_THREADS };
      for (const [k, b] of Object.entries(BITS)) { const v = a[k]; if (v == null) continue; al &= ~b; de &= ~b; if (v === "allow") al |= b; else if (v === "deny") de |= b; }
      if (al === o[0] && de === o[1]) fail("Nothing to change: say allow, deny or default for at least one permission that differs from now.");
      return manage(ctx, srv, [{ k: "channel-perms", id: ch.id, t: "r", tid: rid, a: al, d: de }], a.why, signal);
    },
  },
  {
    name: "hive_role_create", title: "Create role (needs approval)",
    description: "Propose a new role: name, colour (#rrggbb), permissions (names like \"Send messages\", \"Manage messages\"; hive_manage_info lists what exists), shown separately in the member list (hoist), @mentionable. It is made below the approver's own roles." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, name: { type: "string", maxLength: 40 }, color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
      permissions: { type: "array", items: { type: "string" } }, hoist: { type: "boolean" }, mentionable: { type: "boolean" }, why: WHY }, required: ["name"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["roles"], signal);
      if (!clean(a.name, 40)) fail("Give the role a name.");
      const rid = rand(12);
      return { role_id: rid, ...(await manage(ctx, srv, [{ k: "role", rid, name: clean(a.name, 40), color: a.color ? a.color.toLowerCase() : null, perms: permBits(a.permissions), pv: 1, pn: 1, hoist: !!a.hoist, mentionable: !!a.mentionable }], a.why, signal)) };
    },
  },
  {
    name: "hive_role_edit", title: "Edit role (needs approval)",
    description: "Propose changes to a role (or @everyone's permissions): a new name, colour (#rrggbb, \"\" removes it), add_permissions / remove_permissions (names), hoist, mentionable." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, role: { type: "string" }, name: { type: "string", maxLength: 40 }, color: { type: "string" },
      add_permissions: { type: "array", items: { type: "string" } }, remove_permissions: { type: "array", items: { type: "string" } }, hoist: { type: "boolean" }, mentionable: { type: "boolean" }, why: WHY },
      required: ["role"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["roles"], signal);
      const rid = findRole(srv, a.role), old = srv.g.roles.get(rid);
      const perms = (old.perms | permBits(a.add_permissions, "add_permissions")) & ~permBits(a.remove_permissions, "remove_permissions");
      if (a.color != null && a.color !== "" && !/^#[0-9a-f]{6}$/i.test(a.color)) fail("color must look like #3366ff (or \"\" to remove it).");
      const ev = rid === "everyone" ? { k: "role", rid, perms, pv: 1, pn: 1, nickSame: !!old.nickSame, nickHigher: !!old.nickHigher }
        : { k: "role", rid, name: a.name != null && clean(a.name, 40) ? clean(a.name, 40) : old.name, color: a.color == null ? old.color || null : a.color ? a.color.toLowerCase() : null, perms, pv: 1, pn: 1,
          hoist: a.hoist == null ? !!old.hoist : !!a.hoist, mentionable: a.mentionable == null ? !!old.mentionable : !!a.mentionable, nickSame: !!old.nickSame, nickHigher: !!old.nickHigher };
      return manage(ctx, srv, [ev], a.why, signal);
    },
  },
  {
    name: "hive_role_delete", title: "Delete role (needs approval)",
    description: "Propose deleting a role (members lose it)." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, role: { type: "string" }, why: WHY }, required: ["role"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["roles"], signal);
      const rid = findRole(srv, a.role);
      if (rid === "everyone") fail("@everyone can't be deleted.");
      return manage(ctx, srv, [{ k: "role-delete", rid }], a.why, signal);
    },
  },
  {
    name: "hive_member_roles", title: "Give or take roles (needs approval)",
    description: "Propose giving roles to a member and/or taking roles away (role names or ids; member by name or id from hive_manage_info). A bot can't change its own roles directly, even with Apply without approval." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, member: { type: "string" }, add: { type: "array", items: { type: "string" } }, remove: { type: "array", items: { type: "string" } }, why: WHY },
      required: ["member"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["roles"], signal);
      const uid = findMember(srv, a.member), before = (srv.g.memberRoles.get(uid) || []).filter((rid) => srv.g.roles.has(rid));
      const add = (a.add || []).map((r) => findRole(srv, r)).filter((r) => r !== "everyone"), del = new Set((a.remove || []).map((r) => findRole(srv, r)));
      const roles = [...new Set([...before, ...add])].filter((r) => !del.has(r) || add.includes(r));
      if (roles.join() === before.join()) fail("Nothing to change: the member already has exactly those roles.");
      return manage(ctx, srv, [{ k: "member-roles", uid, roles }], a.why, signal);
    },
  },
  {
    name: "hive_moderate", title: "Timeout, kick, ban or unban (needs approval)",
    description: "Propose moderating a member: timeout (minutes, at most 8 days; they can read but not post), remove_timeout, kick (they can come back with an invite), ban (they can't, and what they send is hidden), unban. Only members below the approver's top role. In a protected server kicks and bans always wait for a person (the server key changes), even with Apply without approval." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, member: { type: "string" }, action: { type: "string", enum: ["timeout", "remove_timeout", "kick", "ban", "unban"] },
      minutes: { type: "integer", minimum: 1, maximum: 11520, default: 10 }, reason: { type: "string", maxLength: 200, description: "Shown in the audit log." }, why: WHY },
      required: ["member", "action"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["moderate"], signal);
      const uid = findMember(srv, a.member), reason = clean(a.reason, 200);
      if (uid === srv.me) fail("Not on itself.");
      if (uid === srv.g.owner) fail("Nobody can do that to the server's owner.");
      const r = reason ? { reason } : {};
      const ev = a.action === "timeout" ? { k: "timeout", uid, dur: intArg(a.minutes, 10, 1, 11520) * 60000, ...r } : a.action === "remove_timeout" ? { k: "timeout", uid, dur: 0 }
        : a.action === "unban" ? { k: "unban", uid } : a.action === "kick" || a.action === "ban" ? { k: a.action, uid, ...r } : fail("action must be timeout, remove_timeout, kick, ban or unban.");
      if (ev.k === "unban" && !srv.g.bans.has(uid)) fail(`${memberName(srv, uid)} isn't banned.`);
      return manage(ctx, srv, [ev], a.why, signal);
    },
  },
  {
    name: "hive_invite_create", title: "Create invite (needs approval)",
    description: "Propose an invite link for a protected server: valid_hours (0 = never expires; default 168 = 7 days, at most 720), max_uses (0 = no limit, at most 1000), optionally a channel it opens. Once approved, hive_proposals shows the link (status approved, invites). With Apply without approval on, the link comes back right away. Never post an invite link anywhere public." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, valid_hours: { type: "number", minimum: 0, maximum: 720, default: 168 }, max_uses: { type: "integer", minimum: 0, maximum: 1000, default: 0 }, channel: CHANNEL, why: WHY },
      additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["invites"], signal);
      if (!srv.g.prot) fail(`"${label(srv)}" isn't protected: it has one secret link instead of invites (the server's owner can protect it in Server settings → Overview).`);
      const h = a.valid_hours == null ? 168 : Number(a.valid_hours);
      if (!(h >= 0 && h <= 720)) fail("valid_hours must be 0 (never) to 720.");
      const exp = h === 0 ? 0 : Math.max(60, Math.round(h * 3600)), ch = a.channel ? findChannel(srv, a.channel) : null;
      return manage(ctx, srv, [{ k: "invite", exp, max: intArg(a.max_uses, 0, 0, 1000), ...(ch ? { ch: ch.id } : {}) }], a.why, signal);
    },
  },
  {
    name: "hive_invite_revoke", title: "Revoke invite (needs approval)",
    description: "Propose revoking an invite (its id, or the first 8+ characters of it, from hive_manage_info): the link stops working." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, invite: { type: "string" }, why: WHY }, required: ["invite"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["invites"], signal);
      const want = String(a.invite || "").trim().toLowerCase(), hits = [...srv.g.invites.keys()].filter((id) => want.length >= 8 && String(id).startsWith(want) && !srv.g.invites.get(id).revoked);
      if (hits.length !== 1) fail(hits.length ? "More than one invite starts like that: give more of its id." : `No open invite "${a.invite}" in "${label(srv)}" (hive_manage_info lists them).`);
      return manage(ctx, srv, [{ k: "invite-revoke", id: hits[0] }], a.why, signal);
    },
  },
  {
    name: "hive_proposals", title: "Proposals and their approvals",
    description: "List this MCP server's management proposals in a server and what became of them: pending (with what it needs and when it expires), approved (with who and when; an approved invite has its link), rejected (with the note), withdrawn, expired. id: just that one. all_bots: every bot's, not only this one's. Read-only.",
    inputSchema: { type: "object", properties: { server: SERVER, status: { type: "string", enum: ["pending", "decided", "all"], default: "all" }, id: { type: "string" }, all_bots: { type: "boolean", default: false },
      limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } }, additionalProperties: false },
    annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      await refreshMeta(ctx, srv, { force: true, signal });
      const now = nowSrv();
      if (a.id != null) { const p = srv.g.props.get(Number(a.id)); if (!p) fail(`No proposal ${a.id} in "${label(srv)}".`); return { server: label(srv), proposal: propOut(ctx, srv, p) }; }
      const list = [...srv.g.props.values()].filter((p) => (a.all_bots || p.by === srv.me) && (a.status === "pending" ? propState(p, now) === "pending" : a.status === "decided" ? propState(p, now) !== "pending" : true));
      return { server: label(srv), proposals: list.reverse().slice(0, intArg(a.limit, 20, 1, 100)).map((p) => propOut(ctx, srv, p)), pending: list.filter((p) => propState(p, now) === "pending").length };
    },
  },
  {
    name: "hive_proposal_withdraw", title: "Withdraw a proposal",
    description: "Take back one of this MCP server's pending proposals, so nobody can approve it any more.",
    inputSchema: { type: "object", properties: { server: SERVER, id: { type: "string" } }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      await refreshMeta(ctx, srv, { force: true, signal });
      const p = srv.g.props.get(Number(a.id));
      if (!p || p.by !== srv.me) fail(`No proposal ${a.id} of this MCP server in "${label(srv)}".`);
      const st = propState(p, nowSrv());
      if (st !== "pending") fail(`Proposal ${a.id} is ${st} already.`);
      await mayWrite(ctx, srv, signal);
      const row = await insertMeta(ctx, srv, { k: "bot-proposal-done", ref: p.id, ok: false, w: 1 }, signal);
      await refreshMeta(ctx, srv, { force: true, signal });
      const why = srv.g.ign && srv.g.ign.get(Number(row.id));
      if (why) fail("Not withdrawn: " + why + ".");
      return { ok: true, proposal: propOut(ctx, srv, srv.g.props.get(p.id)) };
    },
  },
  // ---- more management (bot approvals): channel settings, order, server settings, role picker, nicknames, layouts
  {
    name: "hive_channel_settings", title: "Channel settings: issue mode, AI mode, notifications, timer, private (needs approval)",
    description: "Propose changes to one channel's settings, everything Channel settings in the app has: issue_mode (on/off; issue_triage: moderators (default) or everyone may set statuses), ai (user_only or ai_and_users; protected servers), notifications (normal, silent: no pings, important: pings even people who muted it), disappear_seconds (the channel's disappearing-messages timer: 0 off, 300, 3600, 28800, 86400, 604800), slowmode_seconds, type (text or announcement), ai_helper (allow the app's AI helper plugin there), min_role (only that role and above see it; \"none\" removes it), visible_to (make it private to these roles: @everyone can't see it, they can; [\"@everyone\"] makes it public again). Only what differs from now is sent, as one proposal. Rules: an AI mode change always waits for a person; turning AI on in a user-only channel (user_only -> ai_and_users) is refused, a person does that in the app, because it would let this bot read it. In a user-only channel this bot can still set who sees it, the timer, slowmode, issue mode and notifications (with Manage channels), but never reads it or gets its key." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, channel: CHANNEL, issue_mode: { type: "boolean" }, issue_triage: { type: "string", enum: ["moderators", "everyone"] },
      ai: { type: "string", enum: ["user_only", "ai_and_users"] }, notifications: { type: "string", enum: CH_MODES }, disappear_seconds: { type: "integer", enum: TTL_STEPS },
      slowmode_seconds: { type: "integer", enum: SLOW_STEPS }, type: { type: "string", enum: ["text", "announcement"] }, ai_helper: { type: "boolean" }, min_role: { type: "string", description: "A role name or id, or \"none\"." },
      visible_to: { type: "array", items: { type: "string" }, maxItems: 20, description: "Role names: only they (and admins) see the channel. [\"@everyone\"]: public again." }, why: WHY },
      required: ["channel"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["channels"], signal);
      const ch = findChannel(srv, a.channel), cur = chanOf(srv.g, ch.id) || {}, roleOf = (r) => findRole(srv, r);
      const acts = [...chanSetActs(srv, ch.id, cur, a, roleOf), ...permActs(srv, ch.id, cur, null, a.visible_to, roleOf)];
      if (!acts.length) fail(`Nothing to change: #${ch.name} already has those settings.`);
      return manage(ctx, srv, acts, a.why, signal);
    },
  },
  {
    name: "hive_order", title: "Reorder channels, categories or roles (needs approval)",
    description: "Propose a new order. what: channels, categories or roles; order: names (or ids), first = top. The items you list keep the places they have now among themselves, in your order; everything else stays where it is (so [\"b\", \"a\"] just swaps a and b). Roles: a bot can't move roles so that its own ranks higher (refused). To move a channel into another category use hive_channel_edit." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, what: { type: "string", enum: ["channels", "categories", "roles"] }, order: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 500 }, why: WHY },
      required: ["what", "order"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, [a.what === "roles" ? "roles" : "channels"], signal);
      const uniq = (l) => { if (new Set(l).size !== l.length) fail("order names the same item twice."); return l; };
      if (a.what === "channels") { const now = srv.chOrder.slice(), ids = reorder(now, uniq(a.order.map((x) => findChannel(srv, x).id))); if (ids.join() === now.join()) fail("Nothing to change: the channels are in that order."); return manage(ctx, srv, [{ k: "order", ids }], a.why, signal); }
      if (a.what === "categories") { const now = catOrderNow(srv), ids = reorder(now, uniq(a.order.map((x) => findCat(srv, x)))); if (ids.join() === now.join()) fail("Nothing to change: the categories are in that order."); return manage(ctx, srv, [{ k: "category-order", ids }], a.why, signal); }
      if (a.what === "roles") {
        const now = srv.g.roleOrder.filter((rid) => srv.g.roles.has(rid)), picked = uniq(a.order.map((x) => findRole(srv, x)));
        if (picked.includes("everyone")) fail("@everyone is always at the bottom.");
        const ids = reorder(now, picked);
        if (ids.join() === now.join()) fail("Nothing to change: the roles are in that order.");
        return manage(ctx, srv, [{ k: "role-order", ids }], a.why, signal);
      }
      fail("what must be channels, categories or roles.");
    },
  },
  {
    name: "hive_server_settings", title: "Server name, description, view-once, receipts, edit history, welcome (needs approval)",
    description: "Propose server settings (Server settings → Overview, View-once mode, Edit history, Welcome): name, description, view_once (on/off, with view_once_grace_seconds 10/30/60/300 after everyone saw it and view_once_max_seconds 86400/604800), receipts (delivered or read), edit_history (on/off), welcome (on/off) with welcome_rules and self_assignable_roles (only roles with nothing beyond Send / React / Attach / Create invite / View / Change nickname). Edit history ALWAYS waits for a person, even with Apply without approval: it shows everyone what people wrote before they edited a message (a privacy risk), and the approval shows that warning. Join approval (auto / manual) isn't offered to bots. Needs \"Manage server settings\" under Management (risky) on the Bots page; the approver needs Manage server. The icon and banner are pictures: not from here." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, name: { type: "string", maxLength: 60 }, description: { type: "string", maxLength: 1000 }, view_once: { type: "string", enum: ["on", "off"] },
      view_once_grace_seconds: { type: "integer", enum: VO_GRACE }, view_once_max_seconds: { type: "integer", enum: VO_MAX }, receipts: { type: "string", enum: ["delivered", "read"] },
      edit_history: { type: "string", enum: ["on", "off"] }, welcome: { type: "string", enum: ["on", "off"] }, welcome_rules: { type: "string", maxLength: 2000 },
      self_assignable_roles: { type: "array", items: { type: "string" }, maxItems: 25 }, why: WHY }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["server"], signal), g = srv.g, acts = [];
      if (a.name != null && clean(a.name, 60) && clean(a.name, 60) !== srv.name) acts.push({ k: "rename-server", name: clean(a.name, 60) });
      if (a.description != null && a.description.trim().slice(0, 1000) !== (srv.desc || "")) acts.push({ k: "server-profile", desc: a.description.trim().slice(0, 1000) });
      const vo = voNow(srv);
      if (a.view_once === "on" || (a.view_once == null && vo && (a.view_once_grace_seconds != null || a.view_once_max_seconds != null))) {
        const grace = a.view_once_grace_seconds ?? (vo ? vo.grace : 30), max = a.view_once_max_seconds ?? (vo ? vo.max : 86400);
        if (!vo || vo.grace !== grace || vo.max !== max) acts.push({ k: "server-setting", key: "viewonce", value: "on", grace, max });
      } else if (a.view_once === "off" && vo) acts.push({ k: "server-setting", key: "viewonce", value: "off" });
      if (a.receipts && a.receipts !== (srv.sset.receipts === "read" ? "read" : "delivered")) acts.push({ k: "server-setting", key: "receipts", value: a.receipts });
      if (a.welcome != null || a.welcome_rules != null || a.self_assignable_roles != null) {
        const w = g.welcome || { on: false, roles: [], rules: "" }, ev = { k: "welcome", on: a.welcome == null ? !!w.on : a.welcome === "on", rules: a.welcome_rules != null ? clean(a.welcome_rules, 2000) : w.rules || "",
          roles: a.self_assignable_roles != null ? [...new Set(a.self_assignable_roles.map((r) => findRole(srv, r)))].filter((r) => r !== "everyone") : w.roles.filter((r) => g.roles.has(r)) };
        for (const rid of ev.roles) if (!rpSafe(g, rid)) fail(`${roleName(srv, rid)} can't be self-assignable: it carries more than Send / React / Attach / Create invite / View channels / Change nickname (or a channel override does).`);
        if (ev.on !== !!w.on || ev.rules !== (w.rules || "") || ev.roles.join() !== w.roles.join()) acts.push(ev);
      }
      const eh = a.edit_history && a.edit_history !== (srv.sset.edithist === "on" ? "on" : "off") ? { k: "server-setting", key: "edithist", value: a.edit_history } : null;
      if (!acts.length && !eh) fail("Nothing to change: the server already has those settings.");
      if (!eh) return manage(ctx, srv, acts, a.why, signal);
      return manage(ctx, srv, null, a.why, signal, [acts, [eh]]); // edit history last: it always waits for a person
    },
  },
  {
    name: "hive_role_picker", title: "Set the role picker's groups (needs approval)",
    description: "Propose the roles members may pick for themselves (Server settings → Roles → Role picker): groups of {name, pick_one, roles: [role names]}; the whole list replaces the old one ([] turns it off). Only roles with nothing beyond Send / React / Attach / Create invite / View channels / Change nickname qualify, below the approver's top role. Members then pick in the app (Pick your roles, /rolepicker). This bot never picks roles for itself." + MGMT_NOTE,
    inputSchema: { type: "object", properties: { server: SERVER, groups: { type: "array", maxItems: RP_GROUPS, items: { type: "object", properties: { name: { type: "string", maxLength: 40 }, pick_one: { type: "boolean" }, roles: { type: "array", items: { type: "string" }, maxItems: RP_ROLES } }, required: ["roles"], additionalProperties: false } }, why: WHY },
      required: ["groups"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const srv = await mgmtServer(ctx, a, ["roles"], signal), g = srv.g, seen = new Set();
      const groups = a.groups.map((x) => {
        const name = clean(x.name, 40) || "Roles", old = (g.pick || []).find((y) => y.name.toLowerCase() === name.toLowerCase());
        const roles = x.roles.map((r) => findRole(srv, r));
        for (const rid of roles) {
          if (rid === "everyone") fail("@everyone can't be in the role picker.");
          if (seen.has(rid)) fail(`${roleName(srv, rid)} is in two groups: a role is in one group at most.`);
          seen.add(rid);
          if (!rpSafe(g, rid)) fail(`${roleName(srv, rid)} can't be self-assignable: it carries more than Send / React / Attach / Create invite / View channels / Change nickname (or a channel override does).`);
        }
        return { id: old ? old.id : rand(9), name, one: x.pick_one === true, roles };
      });
      return manage(ctx, srv, [{ k: "role-pick", groups }], a.why, signal);
    },
  },
  {
    name: "hive_nickname", title: "Set or reset a nickname",
    description: "Set (nickname) or reset (nickname \"\") a nickname in a server. Without member, or with this bot itself: its own nickname, applied at once (needs Change nickname, on for @everyone by default). Another member's: a proposal (Moderate members under Management (risky); the approver needs Manage nicknames and the usual rank rules), unless Apply without approval is on and this bot's roles allow it.",
    inputSchema: { type: "object", properties: { server: SERVER, member: { type: "string", description: "Member name or id; leave out for this bot's own nickname." }, nickname: { type: "string", maxLength: 32, description: "\"\" resets it." }, why: WHY },
      required: ["nickname"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      const nick = clean(a.nickname, 32) || null;
      const uid = a.member == null || a.member === "" ? srv.me : findMember(srv, a.member);
      if (uid !== srv.me) { const s2 = await mgmtServer(ctx, a, ["moderate"], signal); return manage(ctx, s2, [{ k: "nick", uid, nick }], a.why, signal); }
      if (srv.dm) fail("Not in direct messages.");
      const w = nickWhy(srv.g, srv.me, srv.me, nowSrv());
      if (w) fail(`Can't change its own nickname in "${label(srv)}": ${w}.`);
      await mayWrite(ctx, srv, signal);
      await ensureMember(ctx, srv, signal);
      const row = await insertMeta(ctx, srv, { k: "nick", uid: srv.me, nick }, signal);
      await refreshMeta(ctx, srv, { force: true, signal });
      const why = srv.g.ign && srv.g.ign.get(Number(row.id));
      if (why) fail("Not changed: every Hive app ignores it (" + why + ").");
      return { ok: true, server: label(srv), nickname: nick, note: nick ? `Shows as "${nick}" in "${label(srv)}".` : "Nickname reset: it shows under its own name again." };
    },
  },
  {
    name: "hive_layout_export", title: "Export a server's layout as JSON",
    description: "A server's structure as JSON, to copy it to another server with hive_layout_apply (or to edit by hand first): roles (name, colour, permissions, hoist, mentionable, nickname scopes, top first), @everyone's permissions, categories with their channels and channels without one, each channel's type, topic, AI mode (user_only / ai_and_users / open), slowmode, disappearing timer, issue mode, notifications, AI helper, minimum role and role overrides (who may see it: private-to-roles), the role picker, the welcome screen, and the server's description, view-once mode, receipts and edit history. Never messages, members or their roles, bans, invites, keys or secrets (left_out lists what isn't in it). Read-only: needs no management ability.",
    inputSchema: { type: "object", properties: { server: SERVER }, additionalProperties: false }, annotations: RO,
    async run(ctx, a, { signal }) {
      const { srv } = await resolve(ctx, a, signal, { channel: false });
      if (srv.dm) fail("Not in direct messages.");
      return layoutOf(srv);
    },
  },
  {
    name: "hive_layout_apply", title: "Build a layout in a server (dry run, or needs approval)",
    description: "Builds a layout (from hive_layout_export, or hand-written in the same shape) in a server, in order: server settings, roles, categories, channels (each with its topic, settings and role overrides), then the order of categories and channels, the role picker and the welcome screen. Idempotent: roles, categories and channels that exist by name are skipped (never changed or deleted), and what this bot's pending proposals already ask for isn't asked again. dry_run: true shows the plan (steps, what would be skipped or refused and why) and writes nothing. Otherwise every step goes through the approval system like the other management tools: with Apply without approval (and this bot's roles allowing it) as much as possible is applied directly, the rest waits as proposals (one if it fits, else parts to approve in the order given). Refused, never asked: anything that would raise this bot's own rights (more permissions for @everyone or a role it has, an override that lets it do more), open channels, roles or categories it can't find for an override, and every part whose management ability is off. parts: only some of server, roles, channels, order, role_picker, welcome. New roles go below the existing ones; the server's name isn't copied.",
    inputSchema: { type: "object", properties: { server: SERVER, layout: { description: "The layout: an object (or its JSON text) as hive_layout_export returns it." }, dry_run: { type: "boolean", default: false },
      parts: { type: "array", items: { type: "string", enum: ["server", "roles", "channels", "order", "role_picker", "welcome"] } }, why: WHY }, required: ["layout"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async run(ctx, a, { signal }) {
      const L = parseLayout(a.layout), { srv } = await resolve(ctx, a, signal, { channel: false });
      if (srv.dm) fail("Not in direct messages.");
      if (!srv.g.secured) fail(`"${label(srv)}" has no owner yet: management needs a server with an owner.`);
      await refreshMeta(ctx, srv, { force: true, signal });
      const plan = layoutPlan(srv, L, Array.isArray(a.parts) && a.parts.length ? a.parts : null);
      const c = isBotIn(srv.g, srv.me) ? srv.g.botCfg.get(srv.me) : null;
      const off = (ab) => (!c ? "this bot's settings were never saved, so management is off" : !c.on ? "this bot is paused" : !c.abl[ab] ? `"${MGMT_LABEL[ab]}" is off for this bot (Server settings → Bots → Management (risky))` : null);
      const go = [];
      for (const x of plan.groups) { const w = off(x.ability); if (w) plan.refused.push({ what: x.what, why: w }); else go.push(x); }
      const summary = { server: label(srv), skipped: plan.skipped, already_waiting: plan.waiting, refused: plan.refused };
      if (a.dry_run) {
        const made = {};
        return { dry_run: true, ...summary, would_do: go.map((x) => ({ what: x.what, steps: x.acts.map((y) => actText(srv, y, made)) })), steps: go.reduce((s, x) => s + x.acts.length, 0),
          how: !go.length ? "Nothing to do." : c && c.direct ? "Apply without approval is on: steps this bot's roles allow would be applied at once, the rest would wait for a person." : `It would wait for a person's approval: ${propChunks(go.map((x) => x.acts)).length} proposal(s).`, note: "Nothing was written (dry run)." };
      }
      if (!go.length) return { status: plan.refused.length ? "nothing applied" : "nothing to do", ...summary };
      await mgmtServer(ctx, a, [...new Set(go.map((x) => x.ability))], signal);
      const r = await manage(ctx, srv, null, a.why || `Copy a server layout${L.from ? ' from "' + clean(L.from, 60) + '"' : ""}.`, signal, go.map((x) => x.acts));
      return { ...r, ...summary };
    },
  },
];

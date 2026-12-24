import { clean } from "../../src/shared/basics.js";
import { chanMgrPerms } from "../../src/shared/gov-rules.js";
import {
  aiModeOf, aiNewVer, aiShut, authPick, botMarkWhy, isBotIn, P, P_DEFAULT, permsIn,
} from "../../src/shared/governance.js";
import { ckAllowed, ckDue } from "../../src/shared/keys.js";
import { fail } from "./core.mjs";
import { nowSrv } from "./identity.mjs";

// ---------- governance: a port of app.js's replay ("server governance", "protected servers",
// "channel features: private channels and their keys"), minus what only draws the app ----------
// The server's state is a replay of its WHOLE settings log in row-id order. Each event is checked
// against the state just before it and skipped when it fails. Channel rows are judged by the state as of
// their row id (authAt). Not kept (no effect on what this server reads or may do): the audit log, the
// server's pictures, custom emoji and sounds.
// The rules themselves (permissions, event kinds, which event counts: govWhy) are the app's own code, in src/shared/:
// this is the replay around them. An event is judged whole, also the fields that this server has no use for: one that
// every app leaves out and this server takes would give Claude another server than people have.

export function govDefaults() {
  return {
    seen: 0, secured: false, securedAt: 0, owner: null, deleted: false,
    roles: new Map([["everyone", { perms: P_DEFAULT }]]), roleOrder: [], memberRoles: new Map(), roleEnds: new Map(), bans: new Map(), admits: new Map(), roster: new Map(),
    welcome: { on: false, rules: "", roles: [] }, pick: [], pickSince: 0, nicks: new Map(), timeouts: new Map(), warns: new Map(), chans: new Map(), moved: new Map(),
    prot: null, epoch: 0, dbE: null, epochs: [], access: new Map(), maccess: new Map(), oFrom: new Map(), invites: new Map(), reqDone: new Set(), ckeys: new Map(), clears: new Map(), ignored: 0,
    botSelf: new Set(), botMark: new Map(), // AI members (AI modes)
    plugins: new Map(), // server plugins (app.js "server plugins"): id -> {on, perms, req}; listed, never run here
    botCfg: new Map(), // bot settings (app.js "bot settings"): bot uid -> {on, abl, cmd, ch, rate, word, direct, by, at, id}
    panic: null, // the panic button (src/server/panic.js)
    props: new Map(), // bots' proposals (app.js "bot approvals"): row id -> {id, by, at, acts, why, done}
  };
}
// --- permissions (permsIn, chanPerms: src/shared/governance.js)
// the state as of a row id: the latest permission snapshot before it (srv.g after the last one)
// at: the row's time (ms), for bans and roles that end; rowId null: now
export const authAt = (srv, rowId, at = rowId == null ? nowSrv() : null) => authPick(srv.g, srv.authHist, rowId, at);
export function authSnap(g, id) {
  return { id, secured: g.secured, owner: g.owner, roles: new Map(g.roles), roleOrder: g.roleOrder.slice(), memberRoles: new Map(g.memberRoles), roleEnds: new Map(g.roleEnds), bans: new Map(g.bans), timeouts: new Map(g.timeouts), chans: new Map(g.chans), moved: new Map(g.moved),
    prot: !!g.prot, panic: g.panic, botSelf: new Set(g.botSelf), botMark: new Map(g.botMark), botCfg: new Map(g.botCfg) }; // (AI modes; bot settings)
}
// ---------- AI modes (the rules: src/shared/governance.js) ----------
// A channel's mode: "none" (user only: no AI member may read it; a protected server's encrypted channel without
// {k:"channel-settings", ai: "members"}), "members" (AI + users), "open" (plain), "legacy" (an unprotected
// server's encrypted channel: anyone with the link reads it, AI included). AI members: roster entries that ever
// said bot: true, and members marked with {k:"bot-mark", uid, on}. This MCP server is an AI member itself: it never
// reads or posts in a "none" channel, even with a key (chanRefuse).
// what hive_list_channels shows (and other code that answers in channels, e.g. a chat bot bridge): "none" | "members" | "open"
// (an unprotected server's encrypted channel counts as "members": anyone with its link reads it)
export function channelAi(srv, ch) { const m = aiModeOf(srv.g, typeof ch === "string" ? ch : ch.id); return m === "legacy" ? "members" : m; }
// the AI-mode rules in one object, for tools/demo-users.mjs and mcp/test.mjs (src/shared/'s: the code the app runs)
export const aiRules = { aiModeOf, aiShut, aiNewVer, isBotIn, botMarkWhy, chanMgrPerms, permsIn, ckDue, ckAllowed };
// may this MCP server read channel ch? Never a user-only one, and none that the app hides from it (no View channel: canSee in the app)
export const mayRead = (srv, ch) => channelAi(srv, ch) !== "none" && iCan(srv, P.VIEW_CHANNEL, ch.id);
// every tool that reads or writes a channel: why not
export function chanRefuse(srv, ch) {
  if (mayRead(srv, ch)) return;
  if (channelAi(srv, ch) !== "none") fail(authAt(srv, null).bans.has(srv.me) ? `This MCP server was banned from "${srv.name || "this server"}".`
    : `This MCP server can't see #${ch.name} in "${srv.name || "this server"}" (no View channel there): the app doesn't show it either, and would drop what it posts.`);
  fail(`#${ch.name} in "${srv.name || "this server"}" is a user-only channel: end-to-end encrypted for people only, no AI may read or post there. This MCP server doesn't touch it (someone with Manage channels can make it "AI + users" in Channel settings → AI).`);
}

// may I (this MCP server) do perm in channel ch, now?
export const iCan = (srv, perm, ch = null) => (permsIn(authAt(srv, null), srv.me, ch, nowSrv()) & perm) === perm;
export const catName = (n) => clean(n, 40) || "category";
export const inRoster = (srv, uid = srv.me) => { const r = srv.g.roster.get(uid); return !!r && !r.left; };

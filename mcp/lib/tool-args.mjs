import { LONG_MAX, MAX_LEN } from "../../src/shared/basics.js";
import { botWhy } from "../../src/shared/bots.js";
import { chanOf } from "../../src/shared/gov-rules.js";
import { P } from "../../src/shared/governance.js";
import { fail } from "./core.mjs";
import { rest } from "./db.mjs";
import { issueOn } from "./features.mjs";
import { channelAi, iCan, inRoster } from "./gov.mjs";
import { chanLayer, ckHave } from "./keys.mjs";
import { tsNorm, tsOut } from "./live.mjs";
import { accessWhy } from "./posting.mjs";

// ---------- what the tools take and say: message ids and times, text, server and channel flags ----------
// exp for an event about message m (react/edit/delete): the same as m's, never later
export const sameExp = (m) => (m.exp ? { exp: m.exp } : {});

export function checkText(text) {
  if (typeof text !== "string" || !text.trim()) fail("text is empty.");
  if (text.length > LONG_MAX) fail(`text is ${text.length} characters; Hive allows ${LONG_MAX} per message (over ${MAX_LEN} only with Send long messages). Split it into several messages.`);
  return text;
}
export const intArg = (v, def, min, max) => { const n = v == null || v === "" ? def : Math.floor(Number(v)); if (!Number.isFinite(n)) return def; return Math.min(max, Math.max(min, n)); };

// message id or ISO time -> created_at to compare against
export async function timeArg(ctx, srv, ch, v, what, signal) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) {
    const q = ch ? `id=eq.${s}&room=eq.${ch.room}&select=created_at` : `id=eq.${s}&server=in.(${srv.id},${srv.pid})&select=created_at`;
    const rows = await rest(ctx, q, { signal });
    if (!rows.length) fail(`${what}: no message ${s}${ch ? " in #" + ch.name : ""}.`);
    return tsOut(tsNorm(rows[0].created_at));
  }
  const k = tsNorm(s);
  if (!k) fail(`${what} must be a message id or an ISO time like 2026-11-04T10:00:00Z.`);
  return tsOut(k);
}
export const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("cancelled")); }, { once: true });
});

// what hive_list_servers says about a server besides its name and channels
export function serverFlags(s) {
  const g = s.g, o = {};
  if (g.deleted) o.deleted = true;
  if (g.prot) {
    o.protected = true;
    o.key_version = g.epoch;
    const why = accessWhy(s);
    if (why) o.cannot_post = why;
    else if (!(inRoster(s) && (g.roster.get(s.me) || {}).ek === s.who.ek)) o.note = "Not in the roster with its ECDH key yet: the next key change would leave this MCP server out. Its first post (or hive_add_server with the link again) fixes that.";
  } else if (g.secured) { const why = accessWhy(s); if (why) o.cannot_post = why; }
  const pl = g.secured && g.plugins ? [...g.plugins].filter(([, x]) => x.on).map(([id, x]) => ({ id, permissions: x.perms, ...(x.req && x.req.length ? { required: x.req } : {}) })) : [];
  if (pl.length) o.plugins = pl; // server plugins its members' Hive runs (read-only here; the MCP never runs plugins)
  return o;
}
export function channelFlags(srv, c) {
  const o = {};
  if (issueOn(srv, c)) { o.issues = true; if ((chanOf(srv.g, c.id) || {}).issueTriage === "everyone") o.issue_triage = "everyone"; } // issue mode
  const cl = !c.plain && chanLayer(srv, c.id);
  if (cl) { o.private = true; if (!ckHave(srv, c.id, cl.kid)) o.no_key = "A private channel with its own key, not shared with this MCP server: it can't read new messages there or post."; }
  if (srv.g.secured && !iCan(srv, P.VIEW_CHANNEL, c.id)) o.hidden = "This MCP server may not see this channel.";
  o.ai = channelAi(srv, c); // (AI modes)
  if (o.ai === "none") { delete o.no_key; delete o.private; o.ai_note = "User only: no AI may read or post here. This MCP server doesn't touch it."; }
  else if (o.ai === "members" && !srv.g.prot && !c.plain) o.ai_note = "An unprotected server: anyone with its link can read this channel, AI included.";
  else if (o.ai === "members") o.ai_note = "AI + users: people see that AI can read this channel.";
  if (c.encAt) { o.was_open = true; o.encrypted_since = String(c.encAt); } // an open channel that was encrypted (row id of the switch)
  if ((chanOf(srv.g, c.id) || {}).aiHelper === true) o.ai_helper = true;
  const bw = srv.g.secured && o.ai !== "none" ? botWhy(srv.g, srv.me, "wait", c.id) : null; // (bot settings)
  if (bw) o.bot_off = bw === "paused" ? "This bot is paused in this server (Server settings → Bots)." : "The server's bot settings don't make this bot active here (Server settings → Bots).";
  return o;
}

import { aiModeOf, P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { rand } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { catOf, sideGroups } from "./lifecycle.js";
import { locked } from "../protected/keys.js";
import { canSee } from "../channels/private.js";
import { sendMany } from "./send-many.js";

// ---------- copy a server's layout ----------
// A new server that starts with the same roles, categories and channels as one I'm in: the window New server → The layout of
// another one, or the server menu → "New server like this one…" (new-server.js). (Bots do the same through the MCP server's hive_layout_*:
// mcp/lib/layouts.mjs.) Only structure: roles and their permissions, categories, the channels I can see with their
// topic, settings and role permissions, the role picker, the welcome screen. Never messages, members, who has which role,
// bans, invites, pictures, emoji, commands, plugins or bots. Everything gets new ids, sent as the owner's ordinary signed events.
// the servers one can start from
export const copyable = () => S.order.map((id) => S.servers.get(id)).filter((s) => s && !s.dm && s.ready && s.g && !s.g.deleted && !locked(s));
// the events that build s's layout in an empty server I own (prot: a protected one, where channels have AI modes)
function layoutEvents(s, prot) {
  const g = s.g, out = [], rid = new Map([["everyone", "everyone"]]), cid = new Map();
  const rids = (l) => (l || []).map((x) => rid.get(x)).filter(Boolean);
  for (const old of g.roleOrder) if (g.roles.has(old)) rid.set(old, rand(12)); // (made top first: a new role goes below the others)
  for (const [old, id] of rid) {
    const r = g.roles.get(old);
    out.push({ k: "role", rid: id, name: r.name, color: r.color, perms: r.perms, pv: 1, pn: 1, hoist: r.hoist, mentionable: r.mentionable, nickSame: !!r.nickSame, nickHigher: !!r.nickHigher });
  }
  for (const id of s.catOrder) { cid.set(id, rand(12)); out.push({ k: "category", id: cid.get(id), name: s.cats.get(id).name }); }
  for (const { chs } of sideGroups(s)) for (const old of chs) {
    const c = s.channels.get(typeof old === "string" ? old : old.id), x = chanOf(g, c.id) || {}, id = rand(12), cat = cid.get(catOf(s, c.id));
    if (!canSee(s, c.id)) continue;
    out.push({ k: "channel", id, name: c.name, ...(cat ? { cat } : {}), ...(x.ann ? { ann: true } : {}), ...(x.type && x.type !== "text" ? { type: x.type } : {}),
      ...(c.mode && c.mode !== "normal" ? { mode: c.mode } : {}), ...(prot && (c.plain || aiModeOf(g, c.id) === "members") ? { ai: "members" } : {}) }); // (an open channel becomes AI + users: encrypted)
    if (c.topic) out.push({ k: "topic", id, topic: c.topic });
    // role permissions, @everyone last; the ones for single members stay behind. A lowest role that was deleted keeps everybody
    // out but the owner and administrators, and can't be set any more: View channel does the same in the copy
    const ows = new Map(x.ow ? x.ow.r : []), V = P.VIEW_CHANNEL;
    if (x.minRole && !rid.has(x.minRole)) for (const r of [...ows.keys(), "everyone"]) { const [a, d] = ows.get(r) || [0, 0]; ows.set(r, [a & ~V, r === "everyone" ? d | V : d]); }
    for (const [r, o] of [...ows].sort(([a], [b]) => (a === "everyone") - (b === "everyone"))) if (rid.has(r) && (o[0] || o[1])) out.push({ k: "channel-perms", id, t: "r", tid: rid.get(r), a: o[0], d: o[1] });
    const patch = {};
    for (const [k, v] of Object.entries(x)) if (!["ow", "ann", "type", "ai", "plain", "aiAt", "aiBy", "encAt", "spk"].includes(k) && v != null && v !== false && v !== 0 && !(Array.isArray(v) && !v.length)) patch[k] = v; // (spk: who may speak on a stage, people)
    if (patch.minRole && !(patch.minRole = rid.get(patch.minRole))) delete patch.minRole;
    if (patch.sx) patch.sx = rids(patch.sx);
    if (Object.keys(patch).length) out.push({ k: "channel-settings", id, ...patch });
  }
  const pick = (g.pick || []).map((x) => ({ ...x, roles: rids(x.roles) })).filter((x) => x.roles.length);
  if (pick.length) out.push({ k: "role-pick", groups: pick });
  if (g.welcome && g.welcome.on) out.push({ k: "welcome", on: true, rules: g.welcome.rules, roles: rids(g.welcome.roles) });
  return out;
}
// what there is to do for that in s, createServer's step instead of making #general. at: how much of it is done; skipped: how many
// of those the rules refused
export function layoutJob(from, s) {
  const evs = layoutEvents(from, !!s.g.prot);
  if (!evs.some((e) => e.k === "channel")) evs.push({ k: "channel", id: rand(12), name: "general" });
  return { name: from.name, evs, at: 0, skipped: 0 };
}
// does it, as fast as the database takes it (send-many.js; step(done, all, wait) and gone() as there). true: all of it is there, false:
// it was stopped. When it fails, the same job can be done again later: it goes on where it was
export async function copyLayout(s, job, step = () => {}, gone = () => false) {
  const from = job.at, all = job.evs.length;
  const one = (ev) => sendGov(s, ev).catch((e) => { if (!e.refusal) throw e; job.skipped++; });
  try { job.at += await sendMany(s, job.evs.slice(from), one, { step: (n, wait) => step(from + n, all, wait), gone }); } catch (e) { job.at += e.n; throw e; }
  return job.at === all;
}
export const copyMissed = (job) => (job.skipped ? `${job.skipped} setting${job.skipped === 1 ? "" : "s"} of ${job.name} couldn't be copied.` : "");

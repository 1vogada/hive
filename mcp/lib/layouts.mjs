import { channelSlug, clean } from "../../src/shared/basics.js";
import { propState } from "../../src/shared/bots.js";
import { chanOf, OW_BITS, RP_GROUPS, rpGroups, SLOW_STEPS } from "../../src/shared/gov-rules.js";
import { aiModeOf, P } from "../../src/shared/governance.js";
import { CH_MODES, TTL_STEPS } from "../../src/shared/messages.js";
import { fail } from "./core.mjs";
import { catName } from "./gov.mjs";
import { nowSrv, rand, VO_GRACE, VO_MAX, voNow } from "./identity.mjs";
import { actsWhy, permBits, permNames } from "./manage.mjs";
import { label } from "./servers.mjs";

// ---------- more server management: channel settings, order, server settings, role picker, nicknames, layouts ----------
// Same machinery as manage.mjs (manage: bypass where the replay would take it from me, the rest as proposals). Every act is the
// app's own event; selfRaiseWhy refuses anything that would give this bot more rights before anything is written.
const OW_ALIAS = { view: "VIEW_CHANNEL", send: "SEND", react: "REACT", attach: "ATTACH", manage_messages: "MANAGE_MESSAGES", manage_threads: "MANAGE_THREADS" };
// permission names for a channel override -> bits (only what overrides can carry)
function owBits(list, what) {
  if (list == null) return 0;
  const bits = permBits((Array.isArray(list) ? list : [list]).map((x) => OW_ALIAS[String(x).toLowerCase()] || x), what);
  if (bits & ~OW_BITS) fail(`${what}: a channel override can only allow or deny ${permNames(OW_BITS).join(", ")} (not ${permNames(bits & ~OW_BITS).join(", ")}).`);
  return bits;
}
const typeOf = (x) => (x && x.ann ? "announcement" : x && ["forum", "media", "voice", "stage"].includes(x.type) ? x.type : "text");
const aiArg = (v) => (v === "ai_and_users" ? "members" : v === "user_only" ? "none" : fail(`ai must be "user_only" or "ai_and_users".`));
// a channel's settings, by the tools' and layouts' names, as the app's events: only what differs from now. cur: its g.chans
// entry ({} for a channel that is still to be made), roleOf: role name -> id (null: leave that one out)
export function chanSetActs(srv, id, cur, o, roleOf, isNew = false) {
  const c = cur || {}, st = {}, acts = [];
  if (o.slowmode_seconds != null) { if (!SLOW_STEPS.includes(o.slowmode_seconds)) fail(`slowmode_seconds must be one of ${SLOW_STEPS.join(", ")}.`); if (o.slowmode_seconds !== (c.slow || 0)) st.slow = o.slowmode_seconds; }
  if (o.disappear_seconds != null) { if (!TTL_STEPS.includes(o.disappear_seconds)) fail(`disappear_seconds must be one of ${TTL_STEPS.join(", ")} (0 = off).`); if (o.disappear_seconds !== (c.ttl || 0)) st.ttl = o.disappear_seconds; }
  if (!isNew && (o.type === "announcement" || o.type === "text") && (o.type === "announcement") !== !!c.ann) st.ann = o.type === "announcement";
  if (!isNew && o.type != null && o.type !== typeOf(c) && !(["text", "announcement"].includes(o.type) && ["text", "announcement"].includes(typeOf(c)))) fail(`A channel's type can only change between text and announcement here (#${(srv.channels.get(id) || {}).name || id} is a ${typeOf(c)} channel).`);
  const type = isNew ? o.type || "text" : o.type === "announcement" || o.type === "text" ? o.type : typeOf(c);
  if (o.issue_mode != null && !!o.issue_mode !== (c.issues === true)) { if (o.issue_mode && (type === "forum" || type === "media")) fail("Issue mode only works in text channels (forum and media posts are threads)."); st.issues = !!o.issue_mode; }
  if (o.issue_triage != null) { const v = o.issue_triage === "everyone" ? "everyone" : o.issue_triage === "moderators" ? null : fail(`issue_triage must be "moderators" or "everyone".`); if (v !== (c.issueTriage || null)) st.issueTriage = v; }
  if (o.ai_helper != null && !!o.ai_helper !== (c.aiHelper === true)) st.aiHelper = !!o.ai_helper;
  if (o.min_role != null) {
    const none = /^(none|-|)$/i.test(String(o.min_role).trim()), rid = none ? null : roleOf(o.min_role);
    if (rid === "everyone") fail("min_role can't be @everyone (use \"none\" for no minimum role).");
    if ((none || rid) && (rid || null) !== (c.minRole || null)) st.minRole = rid || null;
  }
  if (Object.keys(st).length) acts.push({ k: "channel-settings", id, ...st });
  if (o.notifications != null) { if (!CH_MODES.includes(o.notifications)) fail(`notifications must be one of ${CH_MODES.join(", ")}.`); if (o.notifications !== (srv.chMode.get(id) || "normal")) acts.push({ k: "channel-mode", id, mode: o.notifications }); }
  if (o.ai != null && !isNew) {
    const want = aiArg(o.ai), ch = srv.channels.get(id);
    if (!srv.g.prot) fail("AI modes only exist in protected servers: here anyone with the link can read every channel.");
    if (ch && ch.plain) fail(`#${ch.name} is an open (not encrypted) channel: a person encrypts it first (Channel settings → Encrypt).`);
    if (want !== aiModeOf(srv.g, id)) acts.push({ k: "channel-settings", id, ai: want }); // on its own: this step always waits for a person
  }
  return acts;
}
// role overrides of a channel (perms: [{role, allow, deny}], visible_to: role names, or ["@everyone"] to make it public
// again) as the app's events, roles first and @everyone last (so whoever applies them still sees the channel in between)
export function permActs(srv, id, cur, perms, visible, roleOf) {
  const ow = (cur && cur.ow && cur.ow.r) || new Map(), want = new Map(), V = P.VIEW_CHANNEL;
  const now = (rid) => want.get(rid) || ow.get(rid) || [0, 0];
  for (const x of Array.isArray(perms) ? perms : []) {
    if (!x || typeof x !== "object") fail("permissions: each entry is {role, allow: [...], deny: [...]}.");
    const rid = roleOf(x.role);
    if (!rid) continue;
    const al = owBits(x.allow, "allow"), de = owBits(x.deny, "deny") & ~al;
    want.set(rid, [al, de]);
  }
  if (Array.isArray(visible) && visible.length) {
    if (visible.some((r) => /^@?everyone$/i.test(String(r).trim()))) { const [ea, ed] = now("everyone"); want.set("everyone", [ea, ed & ~V]); }
    else {
      for (const r of visible) { const rid = roleOf(r); if (!rid || rid === "everyone") continue; const [ra, rd] = now(rid); want.set(rid, [ra | V, rd & ~V]); }
      const [ea, ed] = now("everyone"); want.set("everyone", [ea & ~V, ed | V]);
    }
  }
  const acts = [];
  for (const [rid, [al, de]] of [...want].sort(([x], [y]) => (x === "everyone") - (y === "everyone"))) {
    const o = ow.get(rid) || [0, 0];
    if (o[0] !== al || o[1] !== de) acts.push({ k: "channel-perms", id, t: "r", tid: rid, a: al, d: de });
  }
  return acts;
}
export const catOrderNow = (srv) => { const ids = [...srv.cats.keys()], seen = new Set(), out = []; for (const id of [...(srv.catPref || []), ...ids]) if (srv.cats.has(id) && !seen.has(id)) { seen.add(id); out.push(id); } return out; };
// the given items take the places they have now, in the given order (everything else stays where it is)
export function reorder(all, picked) {
  const set = new Set(picked), slots = all.map((x, i) => (set.has(x) ? i : -1)).filter((i) => i >= 0), out = all.slice();
  slots.forEach((i, j) => { out[i] = picked[j]; });
  return out;
}
// what this bot's pending proposals would make (so a second layout_apply doesn't ask twice): lower-case names
function pendingNames(srv) {
  const out = { roles: new Set(), cats: new Set(), chans: new Set(), kinds: new Set() }, now = nowSrv();
  for (const p of srv.g.props.values()) if (p.by === srv.me && propState(p, now) === "pending") for (const a of p.acts) {
    if (a.k === "role" && !srv.g.roles.has(a.rid)) out.roles.add((clean(a.name, 40) || "new role").toLowerCase());
    if (a.k === "category") out.cats.add(catName(a.name).toLowerCase());
    if (a.k === "channel") out.chans.add(channelSlug(a.name));
    out.kinds.add(a.k === "server-setting" ? "server-setting:" + a.key : a.k === "role" && a.rid === "everyone" ? "role:everyone" : a.k);
  }
  return out;
}

// ---- layouts: a server's structure as JSON (hive_layout_export), and building it in another server (hive_layout_apply).
// Only structure and settings: roles, categories, channels with their settings and role overrides, the role picker, the
// welcome screen, a few server settings. Never messages, members, member roles, bans, invites, keys or secrets.
export const LAYOUT_V = 1;
const LAYOUT_LEFT_OUT = ["messages and threads", "members, their roles and nicknames", "bans, timeouts and the audit log", "invites, keys and secrets",
  "channel permissions for single members", "custom emoji, the server icon and banner (pictures)", "plugins and bot settings", "the server's name"];
export function layoutOf(srv) {
  const g = srv.g, roleNm = (rid) => (rid === "everyone" ? "@everyone" : (g.roles.get(rid) || {}).name || null);
  let memberOw = 0, ownCount = 0;
  const roles = g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid) => {
    const r = g.roles.get(rid);
    return { name: r.name, ...(r.color ? { color: r.color } : {}), permissions: permNames(r.perms), ...(r.hoist ? { hoist: true } : {}), ...(r.mentionable ? { mentionable: true } : {}),
      ...(r.nickSame ? { nickname_same_rank: true } : {}), ...(r.nickHigher ? { nickname_higher_rank: true } : {}) };
  });
  const chOut = (id) => {
    const c = srv.channels.get(id), x = chanOf(g, id) || {}, o = { name: c.name, type: typeOf(x) };
    if (c.topic) o.topic = c.topic;
    if (c.plain) o.ai = "open"; else if (g.prot) o.ai = aiModeOf(g, id) === "members" ? "ai_and_users" : "user_only";
    if (x.slow) o.slowmode_seconds = x.slow;
    if (x.ttl) o.disappear_seconds = x.ttl;
    if (x.issues === true) o.issue_mode = true;
    if (x.issueTriage === "everyone") o.issue_triage = "everyone";
    if (x.aiHelper === true) o.ai_helper = true;
    if (srv.chMode.get(id) && srv.chMode.get(id) !== "normal") o.notifications = srv.chMode.get(id);
    if (x.minRole && roleNm(x.minRole)) o.min_role = roleNm(x.minRole);
    const perms = [];
    if (x.ow) {
      for (const [rid, [al, de]] of x.ow.r) if (roleNm(rid) && (al || de)) perms.push({ role: roleNm(rid), ...(al ? { allow: permNames(al) } : {}), ...(de ? { deny: permNames(de) } : {}) });
      memberOw += x.ow.m.size;
    }
    if (perms.length) o.permissions = perms.sort((p, q) => (p.role === "@everyone") - (q.role === "@everyone"));
    return o;
  };
  const inCat = (cid) => srv.chOrder.filter((id) => (srv.cats.has(srv.chCat.get(id)) ? srv.chCat.get(id) : null) === cid).map(chOut);
  const vo = voNow(srv), picker = rpGroups(g).filter((x) => x.id !== "welcome").map((x) => ({ name: x.name, ...(x.one ? { pick_one: true } : {}), roles: x.roles.map(roleNm).filter(Boolean) }));
  for (const [, l] of g.memberRoles) if (l.length) ownCount++;
  const out = {
    hive_layout: LAYOUT_V, from: label(srv), exported_at: new Date(nowSrv()).toISOString(), protected: !!g.prot,
    server: { description: srv.desc || "", view_once: vo ? { on: true, grace_seconds: vo.grace, max_seconds: vo.max } : { on: false }, receipts: srv.sset.receipts === "read" ? "read" : "delivered", edit_history: srv.sset.edithist === "on" ? "on" : "off" },
    roles, everyone: { permissions: permNames(g.roles.get("everyone").perms) },
    channels: inCat(null), categories: catOrderNow(srv).map((cid) => ({ name: srv.cats.get(cid).name, channels: inCat(cid) })),
    ...(picker.length ? { role_picker: picker } : {}),
    ...(g.welcome && g.welcome.on ? { welcome: { on: true, rules: g.welcome.rules || "", self_assignable_roles: g.welcome.roles.map(roleNm).filter(Boolean) } } : {}),
    left_out: [...LAYOUT_LEFT_OUT, ...(memberOw ? [`${memberOw} channel permission(s) for single members`] : [])],
  };
  if (!g.secured) out.note = "Nobody owns this server: there are no roles or channel permissions to copy, only channels.";
  return out;
}
// a layout from JSON text or an object, checked enough to work with (hand-written ones too)
export function parseLayout(x) {
  let l = x;
  if (typeof x === "string") { try { l = JSON.parse(x); } catch (e) { fail("layout isn't valid JSON: " + e.message); } }
  if (!l || typeof l !== "object" || Array.isArray(l)) fail("layout must be an object like hive_layout_export returns ({roles, categories, channels, ...}).");
  if (l.hive_layout != null && l.hive_layout !== LAYOUT_V) fail(`This layout is version ${l.hive_layout}; this MCP server knows version ${LAYOUT_V}.`);
  const arr = (v, what) => (v == null ? [] : Array.isArray(v) ? v : fail(`layout.${what} must be a list.`));
  const chs = (list, what) => arr(list, what).map((c, i) => { if (!c || typeof c !== "object" || !clean(c.name, 40)) fail(`layout.${what}[${i}] needs a name.`); return c; });
  const cats = arr(l.categories, "categories").map((c, i) => { if (!c || typeof c !== "object" || !clean(c.name, 40)) fail(`layout.categories[${i}] needs a name.`); return { ...c, channels: chs(c.channels, `categories[${i}].channels`) }; });
  const roles = arr(l.roles, "roles").map((r, i) => { if (!r || typeof r !== "object" || !clean(r.name, 40)) fail(`layout.roles[${i}] needs a name.`); return r; });
  const n = roles.length + cats.length + cats.reduce((s, c) => s + c.channels.length, 0) + arr(l.channels, "channels").length;
  if (n > 400) fail("That layout is too big (more than 400 roles, categories and channels together).");
  return { ...l, roles, categories: cats, channels: chs(l.channels, "channels") };
}
// the plan for a layout in srv: groups of acts in order, and what is skipped, refused or already waiting
export function layoutPlan(srv, L, parts) {
  const g = srv.g, want = (p) => !parts || parts.includes(p), pend = pendingNames(srv);
  const groups = [], skipped = [], refused = [], waiting = [];
  const once = new Set(["order", "category-order", "role-pick", "welcome", "server-profile", "server-setting:viewonce", "server-setting:receipts", "server-setting:edithist", "role:everyone"]);
  const kk = (x) => (x.k === "server-setting" ? "server-setting:" + x.key : x.k === "role" && x.rid === "everyone" ? "role:everyone" : x.k);
  const add = (what, acts, ability) => { if (!acts.length) return; if (acts.some((x) => once.has(kk(x)) && pend.kinds.has(kk(x)))) { waiting.push(what); return null; } const w = actsWhy(srv, acts); if (w) { refused.push({ what, why: w.replace(/^(Refused|Can't do that): /, "") }); return null; } groups.push({ what, acts, ability }); return true; };
  // roles: by name; new ones below the others, in the layout's order (top first)
  const roleIds = new Map(g.roleOrder.filter((rid) => g.roles.has(rid)).map((rid) => [g.roles.get(rid).name.toLowerCase(), rid]));
  const roleOf = (where) => (nm) => {
    const k = String(nm ?? "").trim().replace(/^@/, "").toLowerCase();
    if (k === "everyone") return "everyone";
    if (roleIds.has(k)) return roleIds.get(k);
    refused.push({ what: where, why: `no role "${nm}" here${pend.roles.has(k) ? " yet (a proposal for it is waiting)" : ""}: left out` });
    return null;
  };
  if (want("roles")) {
    for (const r of L.roles) {
      const nm = clean(r.name, 40), k = nm.toLowerCase();
      if (k === "everyone" || k === "@everyone") continue;
      if (roleIds.has(k)) { skipped.push(`role ${nm} (exists)`); continue; }
      if (pend.roles.has(k)) { waiting.push(`role ${nm}`); continue; }
      const rid = rand(12), perms = (() => { try { return permBits(r.permissions); } catch (e) { refused.push({ what: `role ${nm}`, why: e.message }); return null; } })();
      if (perms == null) continue;
      if (r.color != null && !/^#[0-9a-f]{6}$/i.test(String(r.color))) { refused.push({ what: `role ${nm}`, why: "color must look like #3366ff" }); continue; }
      const ok = add(`role ${nm}`, [{ k: "role", rid, name: nm, color: r.color ? String(r.color).toLowerCase() : null, perms, pv: 1, pn: 1, hoist: r.hoist === true, mentionable: r.mentionable === true,
        nickSame: r.nickname_same_rank === true, nickHigher: r.nickname_higher_rank === true }], "roles");
      if (ok) roleIds.set(k, rid);
    }
    if (L.everyone && L.everyone.permissions != null) {
      let perms = null;
      try { perms = permBits(L.everyone.permissions); } catch (e) { refused.push({ what: "@everyone", why: e.message }); }
      const old = g.roles.get("everyone");
      if (perms != null && perms !== old.perms) add("@everyone's permissions", [{ k: "role", rid: "everyone", perms, pv: 1, pn: 1, nickSame: !!old.nickSame, nickHigher: !!old.nickHigher }], "roles");
      else if (perms != null) skipped.push("@everyone's permissions (the same)");
    }
  }
  // categories and channels: by name; a new channel comes with its topic, settings and role overrides in one group
  const catIds = new Map([...srv.cats.values()].map((c) => [c.name.toLowerCase(), c.id])), chIds = new Map([...srv.channels.values()].map((c) => [c.name, c.id]));
  const order = { cats: [], chans: [] };
  const chanGroup = (c, cid) => {
    const nm = channelSlug(c.name);
    if (chIds.has(nm)) { skipped.push(`#${nm} (exists)`); order.chans.push(chIds.get(nm)); return; }
    if (pend.chans.has(nm)) { waiting.push(`#${nm}`); return; }
    const id = rand(12), ev = { k: "channel", id, name: nm }, type = c.type || "text";
    if (!["text", "announcement", "forum", "media", "voice", "stage"].includes(type)) { refused.push({ what: `#${nm}`, why: `unknown type "${type}"` }); return; }
    if (cid) ev.cat = cid;
    if (type === "announcement") ev.ann = true; else if (type !== "text") ev.type = type;
    if (c.ai === "open") { refused.push({ what: `#${nm}`, why: "open (not encrypted) channels are made only by a person (Create channel → Open)" }); return; }
    if (c.ai === "ai_and_users") { if (g.prot) ev.ai = "members"; }
    else if (c.ai != null && c.ai !== "user_only") { refused.push({ what: `#${nm}`, why: `unknown ai "${c.ai}"` }); return; }
    const acts = [ev];
    if (clean(c.topic, 200)) acts.push({ k: "topic", id, topic: clean(c.topic, 200) });
    try { acts.push(...chanSetActs(srv, id, {}, { ...c, ai: null }, roleOf(`#${nm}`), true), ...permActs(srv, id, null, c.permissions, c.visible_to, roleOf(`#${nm}`))); }
    catch (e) { refused.push({ what: `#${nm}`, why: e.message }); return; }
    if (add(`#${nm}`, acts, "channels")) { chIds.set(nm, id); order.chans.push(id); }
  };
  if (want("channels")) {
    for (const c of L.channels) chanGroup(c, null);
    for (const cat of L.categories) {
      const nm = catName(cat.name), k = nm.toLowerCase();
      let cid = catIds.get(k) || null;
      if (cid) skipped.push(`category ${nm} (exists)`);
      else if (pend.cats.has(k)) { waiting.push(`category ${nm} and its channels`); continue; }
      else { cid = rand(12); if (add(`category ${nm}`, [{ k: "category", id: cid, name: nm }], "channels")) catIds.set(k, cid); else { if (cat.channels.length) refused.push({ what: `the channels of category ${nm}`, why: "the category can't be made" }); continue; } }
      order.cats.push(cid);
      for (const c of cat.channels) chanGroup(c, cid);
    }
  }
  if (want("order")) {
    const made = groups.flatMap((x) => x.acts), newCats = made.filter((a) => a.k === "category").map((a) => a.id), newChs = made.filter((a) => a.k === "channel").map((a) => a.id);
    const cats = [...catOrderNow(srv), ...newCats], chs = [...srv.chOrder, ...newChs];
    const cWant = reorder(cats, order.cats), chWant = reorder(chs, order.chans);
    if (order.cats.length > 1 && cWant.join() !== cats.join()) add("the categories' order", [{ k: "category-order", ids: cWant }], "channels");
    if (order.chans.length > 1 && chWant.join() !== chs.join()) add("the channels' order", [{ k: "order", ids: chWant }], "channels");
  }
  if (want("role_picker") && Array.isArray(L.role_picker) && L.role_picker.length) {
    if ((g.pick || []).length) skipped.push("role picker (this server has one)");
    else {
      const rof = roleOf("role picker"), groupsRp = L.role_picker.slice(0, RP_GROUPS).map((x) => ({ id: rand(9), name: clean(x && x.name, 40) || "Roles", one: !!(x && x.pick_one), roles: [...new Set((x && Array.isArray(x.roles) ? x.roles : []).map(rof).filter((r) => r && r !== "everyone"))] })).filter((x) => x.roles.length);
      if (groupsRp.length) add("role picker", [{ k: "role-pick", groups: groupsRp }], "roles");
    }
  }
  if (want("welcome") && L.welcome && L.welcome.on) {
    if (g.welcome && g.welcome.on) skipped.push("welcome screen (this server has one)");
    else add("welcome screen", [{ k: "welcome", on: true, rules: clean(L.welcome.rules, 2000), roles: [...new Set((Array.isArray(L.welcome.self_assignable_roles) ? L.welcome.self_assignable_roles : []).map(roleOf("welcome screen")).filter((r) => r && r !== "everyone"))] }], "server");
  }
  if (want("server") && L.server && typeof L.server === "object") {
    const S = L.server, acts = [];
    if (typeof S.description === "string" && S.description.trim().slice(0, 1000) !== (srv.desc || "")) acts.push({ k: "server-profile", desc: S.description.trim().slice(0, 1000) });
    const vo = voNow(srv), v = S.view_once;
    if (v && typeof v === "object" && typeof v.on === "boolean") {
      if (v.on && (!vo || vo.grace !== (v.grace_seconds ?? 30) || vo.max !== (v.max_seconds ?? 86400))) acts.push({ k: "server-setting", key: "viewonce", value: "on", grace: VO_GRACE.includes(v.grace_seconds) ? v.grace_seconds : 30, max: VO_MAX.includes(v.max_seconds) ? v.max_seconds : 86400 });
      if (!v.on && vo) acts.push({ k: "server-setting", key: "viewonce", value: "off" });
    }
    if ((S.receipts === "read" || S.receipts === "delivered") && S.receipts !== (srv.sset.receipts === "read" ? "read" : "delivered")) acts.push({ k: "server-setting", key: "receipts", value: S.receipts });
    if (acts.length) add("server settings", acts, "server");
    if ((S.edit_history === "on" || S.edit_history === "off") && S.edit_history !== (srv.sset.edithist === "on" ? "on" : "off")) add("edit history", [{ k: "server-setting", key: "edithist", value: S.edit_history }], "server");
  }
  return { groups, skipped, refused, waiting };
}

import { channelSlug, clean, cleanAny, enc } from "../../src/shared/basics.js";
import { botCfgNorm, propApply } from "../../src/shared/bots.js";
import { chanExtraPatch, govWhy, modReason, rekeyState, warnSet } from "../../src/shared/gov-check.js";
import {
  chanOf, invitesEnd, NICK_MAX, normOrder, normRole, normRoleList, orderIds, panicApply, rpNorm, rsApply, selfable,
  setChan,
} from "../../src/shared/gov-rules.js";
import { AUTH_KINDS, endExpired, GOV_KINDS, roleEndsSet } from "../../src/shared/governance.js";
import { applyChanKeys, applyProt, EK_RE, KEY_KINDS } from "../../src/shared/keys.js";
import { CH_MODES } from "../../src/shared/messages.js";
import { log, subtle, unb64u } from "./core.mjs";
import { authSnap, catName, govDefaults } from "./gov.mjs";
import { ECDSA_SIG, importPk, voNorm } from "./identity.mjs";
import { absorbChanKeys, absorbKeys } from "./keys.mjs";

// ---------- governance: rekeys, protected servers, authorizing and applying settings events, the replay ----------
// --- rekey: the same person under a new key ({k:"rekey", newPk, nsig}, signed by the old key)
export async function rekeyTarget(srv, m, ver) {
  if (!ver.ok || typeof m.newPk !== "string" || typeof m.nsig !== "string") return null;
  const k = await importPk(m.newPk);
  if (!k) return null;
  let ok = false;
  try { ok = await subtle.verify(ECDSA_SIG, k.key, unb64u(m.nsig), enc.encode("hive-rekey|" + srv.id + "|" + ver.uid + "|" + m.newPk)); } catch {}
  return { uid: k.uid, ok };
}
// Which event counts is not decided here: govWhy (src/shared/gov-check.js), the app's own check. This is what the ones that count change, as in
// app.js applyGov: what one of the two reads, the other has to read too, or an event that breaks off there counts in only one of them.
function applyGov(srv, e, actor) {
  const g = srv.g, m = e.m;
  switch (m.k) {
    case "genesis": { g.secured = true; g.owner = actor; g.securedAt = e.id; const n = cleanAny(m.name, 60); if (n) srv.name = n; break; }
    case "claim": g.secured = true; g.owner = actor; g.securedAt = e.id; break;
    case "owner": g.owner = m.uid; break;
    case "delete-server": g.deleted = true; break;
    case "server-plugin": { const perms = [...new Set(m.perms)]; g.plugins.set(m.id, { on: m.on, perms, req: Array.isArray(m.req) ? [...new Set(m.req.filter((p) => typeof p === "string" && perms.includes(p)))].slice(0, 30) : [] }); break; } // req: app.js splApply
    case "kick": case "ban": {
      const old = g.roster.get(m.uid) || { uid: m.uid, name: "#" + m.uid.slice(0, 6) };
      const why = { id: e.id, by: actor, reason: modReason(m), e: g.epoch };
      g.roster.set(m.uid, { ...old, left: true, kicked: m.k === "kick" ? why : old.kicked || null });
      if (m.k === "ban") { g.bans.set(m.uid, { ...why, ...(m.until ? { until: m.until } : {}) }); invitesEnd(g, m, e.id); }
      break;
    }
    case "unban": g.bans.delete(m.uid); break;
    case "welcome": g.welcome = { on: m.on, roles: [...new Set(m.roles)], rules: String(m.rules ?? "").replace(/\r/g, "").trim().slice(0, 2000) }; break;
    case "server-profile": if ("desc" in m) srv.desc = String(m.desc ?? "").slice(0, 1000).replace(/\r/g, "").trim(); break; // (layouts: the description; icon and banner aren't read here)
    case "nick": { const n = clean(m.nick, NICK_MAX); if (n) g.nicks.set(m.uid, n); else g.nicks.delete(m.uid); break; } // (hive_read gives it beside the name they chose)
    case "self-roles": {
      const want = new Set(m.roles.filter((rid) => typeof rid === "string" && selfable(g, rid)));
      const keep = (g.memberRoles.get(actor) || []).filter((rid) => !g.welcome.roles.includes(rid));
      g.memberRoles.set(actor, normRoleList(g, [...keep, ...want]));
      roleEndsSet(g, actor);
      break;
    }
    case "role-pick": g.pick = rpNorm(m); if (!g.pickSince && g.pick.length) g.pickSince = e.id; break; // (role picker)
    case "role-self": rsApply(g, actor, m); roleEndsSet(g, actor); break;
    case "channel-perms": {
      const old = chanOf(g, m.id), ow = { r: new Map(old ? old.ow.r : []), m: new Map(old ? old.ow.m : []) }, map = m.t === "r" ? ow.r : ow.m;
      if (m.a || m.d) map.set(m.tid, [m.a, m.d]); else map.delete(m.tid);
      setChan(g, m.id, { ow });
      break;
    }
    case "channel-settings": {
      const patch = {};
      for (const f of ["slow", "ann", "ttl"]) if (f in m) patch[f] = m[f];
      chanExtraPatch(m, patch, chanOf(g, m.id) || {});
      setChan(g, m.id, patch);
      break;
    }
    case "timeout":
      if (m.until > Date.parse(e.at)) g.timeouts.set(m.uid, { until: m.until }); else g.timeouts.delete(m.uid);
      break;
    case "warn": case "unwarn": warnSet(g, e, actor); break; // (only for rekeyWhy and warnWhy)
    case "role": { const old = g.roles.get(m.rid); g.roles.set(m.rid, normRole(m.rid, m, old)); if (!old) g.roleOrder.push(m.rid); break; }
    case "role-delete":
      g.roles.delete(m.rid);
      g.roleOrder = g.roleOrder.filter((x) => x !== m.rid);
      for (const [u, l] of g.memberRoles) if (l.includes(m.rid)) { g.memberRoles.set(u, l.filter((x) => x !== m.rid)); roleEndsSet(g, u); }
      break;
    case "role-order": g.roleOrder = normOrder(g, m.ids); break;
    case "member-roles": g.memberRoles.set(m.uid, normRoleList(g, m.roles)); roleEndsSet(g, m.uid, m.ends); break;
    case "member": case "profile": {
      const old = g.roster.get(actor), back = !old || old.left, has = (x) => Object.prototype.hasOwnProperty.call(m, x);
      g.roster.set(actor, { uid: actor, name: clean(m.name, 30) || clean(m.n, 30) || "someone", left: false, kicked: null,
        joinedId: back ? e.id : old.joinedId, // the row of the latest (re)join (view-once: who has to see what)
        bot: has("bot") ? m.bot === true : !!(old && old.bot),
        ek: has("ek") ? (typeof m.ek === "string" && EK_RE.test(m.ek) ? m.ek : null) : (old && old.ek) || null });
      if (m.bot === true) g.botSelf.add(actor); // once an AI member, always one here (AI modes)
      break;
    }
    case "bot-mark": if (m.on) g.botMark.set(m.uid, actor); else g.botMark.delete(m.uid); break; // (AI modes)
    case "bot-config": g.botCfg.set(m.uid, { ...botCfgNorm(m), by: actor, at: e.at, id: e.id }); break; // (bot settings)
    case "bot-proposal": case "bot-proposal-done": propApply(g, e, actor); break; // (bot approvals)
    case "leave": { const old = g.roster.get(actor); if (old) g.roster.set(actor, { ...old, left: true }); break; }
    case "rekey": rekeyState(g, actor, e.rk); break;
    case "protect": case "keys": case "invite": case "invite-revoke": case "join-deny": applyProt(g, e, actor); break;
    case "chan-keys": applyChanKeys(g, e, actor); break;
    case "channel-clear": { const cut = Math.min(m.upto, e.id); if (cut > (g.clears.get(m.id) || 0)) g.clears.set(m.id, cut); break; }
    // an open channel encrypted: from this row on its rows must be sealed, plain ones after it are dropped (rowPlain); what came before is
    // still read (before_encryption in hive_read)
    case "channel-encrypt": { const c = srv.channels.get(m.id); c.plain = false; c.encAt = e.id; setChan(g, m.id, { plain: false, ai: m.ai, encAt: e.id }); break; }
  }
}
const sortChannels = (srv) => { srv.chOrder = orderIds(srv.orderPref, srv.channels.keys(), (id) => srv.channels.has(id)); };
const chModeOf = (mode) => (CH_MODES.includes(mode) ? mode : "normal");
async function applyMeta(srv, m, e) {
  if (m.k === "server" || m.k === "rename-server") {
    const n = clean(m.name, 60);
    if (n) srv.name = n;
  } else if (m.k === "channel") {
    if (typeof m.id !== "string" || srv.channels.has(m.id)) return;
    const room = await srv.roomFor(m.id);
    srv.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room, plain: m.plain === true, topic: "", ttl: 0, clearTo: 0 });
    sortChannels(srv);
    srv.rooms.set(room, m.id);
    if (typeof m.cat === "string") srv.chCat.set(m.id, m.cat); // (bot approvals: categories)
    setChan(srv.g, m.id, {}); // every channel has its entry, so the rules tell a known channel from one a proposal makes (bot approvals)
    srv.chMode.set(m.id, chModeOf(m.mode));
    if (m.ann === true) setChan(srv.g, m.id, { ann: true });
    if (m.plain === true || m.ai === "members") setChan(srv.g, m.id, m.plain === true ? { plain: true } : { ai: "members" }); // (AI modes)
    if (["forum", "media", "voice", "stage"].includes(m.type)) setChan(srv.g, m.id, { type: m.type });
  } else if (m.k === "rename-channel") {
    const c = srv.channels.get(m.id);
    if (c) c.name = channelSlug(m.name);
  } else if (m.k === "topic") {
    const c = srv.channels.get(m.id);
    if (c) c.topic = clean(m.topic, 200);
  } else if (m.k === "delete-channel") {
    const c = srv.channels.get(m.id);
    if (!c) return;
    srv.channels.delete(m.id);
    sortChannels(srv);
    srv.rooms.delete(c.room);
  } else if (m.k === "order" && Array.isArray(m.ids)) { // the latest one wins, also for channels that come later
    srv.orderPref = m.ids.filter((x) => typeof x === "string").slice(0, 2000);
    sortChannels(srv);
  } else if (m.k === "category") { // categories, for the management tools (bot approvals; app.js applyMeta)
    if (typeof m.id === "string" && !srv.cats.has(m.id)) srv.cats.set(m.id, { id: m.id, name: catName(m.name) });
  } else if (m.k === "rename-category") {
    const c = srv.cats.get(m.id);
    if (c) c.name = catName(m.name);
  } else if (m.k === "delete-category") {
    srv.cats.delete(m.id);
  } else if (m.k === "channel-category" && typeof m.id === "string") {
    if (typeof m.cat === "string") srv.chCat.set(m.id, m.cat); else srv.chCat.delete(m.id);
  } else if (m.k === "category-order" && Array.isArray(m.ids)) { // (layouts: the categories' order, app.js sortCats)
    srv.catPref = m.ids.filter((x) => typeof x === "string").slice(0, 500);
  } else if (m.k === "channel-mode") { // notifications: normal | silent | important (app.js setChannelMode)
    if (srv.channels.has(m.id)) srv.chMode.set(m.id, chModeOf(m.mode));
  } else if (m.k === "server-setting" && ((m.key === "receipts" && (m.value === "delivered" || m.value === "read")) || (m.key === "edithist" && (m.value === "on" || m.value === "off")))) {
    srv.sset[m.key] = m.value; // (layouts: message receipts, edit history)
  } else if (m.k === "server-setting" && m.key === "viewonce" && (m.value === "on" || m.value === "off")) {
    srv.voLog.push({ id: e.id, cfg: m.value === "on" ? voNorm(m) : null }); // view-once mode (see VO_GRACE)
  } // unknown kinds: ignore
}
// tests (mcp/test.mjs): the settings rules alone, over hand-made entries {id, at, m, ver: {ok, uid}}; channels: ids that
// exist. Returns the state and each entry's verdict (null: applied, else why it was ignored). Settings kinds only.
export function govReplay(entries, { channels = [], dm = false, pid } = {}) {
  const srv = { id: "test", pid, dm, channels: new Map(channels.map((id) => [id, { id, name: id }])), chOrder: [...channels], orderPref: null, rooms: new Map(), g: govDefaults(), authHist: [], voLog: [] };
  const verdicts = [];
  for (const e0 of entries) {
    const e = { ep: 0, srv: null, ...e0 }, g = srv.g, actor = e.ver.ok ? e.ver.uid : null;
    g.seen++;
    if (g.createdAt == null) g.createdAt = e.at; // (claim wait: as applyEntry)
    if (e.m.k === "server" && g.creatorBy == null) g.creatorBy = typeof e.m.by === "string" ? e.m.by : "";
    g.now = Date.parse(e.at) || 0;
    endExpired(g, g.now);
    const why = govWhy(srv, e, actor);
    if (!why && GOV_KINDS.has(e.m.k)) applyGov(srv, e, actor);
    if (!why) panicApply(g, e, actor, dm);
    delete g.now;
    verdicts.push(why);
  }
  return { g: srv.g, verdicts, srv };
}
export async function applyEntry(srv, e) {
  const g = srv.g, m = e.m;
  g.seen++;
  if (g.createdAt == null) g.createdAt = e.at; // (claim wait, app.js applyEntry)
  if (m.k === "server" && g.creatorBy == null) g.creatorBy = typeof m.by === "string" ? m.by : "";
  const actor = e.ver.ok ? e.ver.uid : null;
  g.now = Date.parse(e.at) || 0; // timeouts are judged by the row's time, so a replay gives the same state
  endExpired(g, g.now); // bans and roles that ran out before this event
  const why = govWhy(srv, e, actor);
  if (why) { g.ignored++; (g.ign ||= new Map()).set(e.id, why); delete g.now; return; }
  const bots0 = g.botSelf.size;
  let panic = false;
  try {
    if (GOV_KINDS.has(m.k)) applyGov(srv, e, actor); else await applyMeta(srv, m, e);
    panic = panicApply(g, e, actor, !!srv.dm); // (the panic button, src/server/panic.js)
    if (KEY_KINDS.has(m.k)) await absorbKeys(srv, e); // the keys it wraps to me count now that it's authorized
    if (m.k === "chan-keys" && e.ep !== "x") await absorbChanKeys(srv, m); // a channel's key: only from an authorized event too (AI modes: an older app's grant to an AI member is refused)
  } catch (err) {
    if (!KEY_KINDS.has(m.k)) throw err; // (it changed nothing; replayMeta says so)
    log(`key event ${e.id} read in part:`, (err && err.message) || err); // what it did up to the wrap that can't be read stays, in every app too
  }
  delete g.now;
  if (AUTH_KINDS.has(m.k) || g.botSelf.size !== bots0 || g.gave === e.id || panic) srv.authHist.push(authSnap(g, e.id)); // (AI modes: a new AI member)
}

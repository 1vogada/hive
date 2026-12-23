import { channelSlug, clean, enc, UID_RE } from "../../src/shared/basics.js";
import { botCfgNorm, botCfgWhy, botGovWhy, propApply, propDoneWhy, propWhy } from "../../src/shared/bots.js";
import {
  chanOf, checkNick, checkWelcome, invExtra, invExtraWhy, invRoleGive, normOrder, normRole, normRoleList, panicApply,
  panicJoinNo, rpNorm, rpWhy, rsApply, rsWhy, selfable, setChan,
} from "../../src/shared/gov-rules.js";
import {
  AUTH_KINDS, botMarkWhy, CHAN_KINDS, CLAIM_CHECKED, CLAIM_WAIT, endExpired, GOV_KINDS, helperOnly, LOCKED_KINDS,
  META_NEED, MOD_KINDS, P, permsIn, roleEndsSet, SELF_KINDS,
} from "../../src/shared/governance.js";
import { B64K, EK_RE, HEX64, KEY_KINDS, MOD_PERMS, PROT_KINDS, protLayerWhy } from "../../src/shared/keys.js";
import { ttlOnly } from "../../src/shared/messages.js";
import { subtle, unb64u } from "./core.mjs";
import {
  applyChanKeys, authSnap, catName, chanKeyWhy, checkChan, checkMod, checkRoles, clearWhy, encWhy, govDefaults, ttlOk,
} from "./gov.mjs";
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
function uidKnown(g, uid) {
  if (g.roster.has(uid) || g.memberRoles.has(uid) || g.owner === uid || g.moved.has(uid) || g.bans.has(uid) || g.timeouts.has(uid)) return true;
  for (const to of g.moved.values()) if (to === uid) return true;
  return false;
}
function rekeyWhy(g, e, actor) {
  if (!actor) return "unsigned";
  const rk = e.rk;
  if (!rk || !rk.ok) return "the new key didn't sign it";
  if (rk.uid === actor) return "same key";
  if (uidKnown(g, rk.uid)) return "the new key is already in this server";
  return null;
}
function rekeyState(g, from, rk) {
  const to = rk.uid;
  g.moved.set(from, to);
  const r = g.roster.get(from);
  if (r) { g.roster.delete(from); g.roster.set(to, { ...r, uid: to, ek: null }); }
  const roles = g.memberRoles.get(from);
  if (roles) { g.memberRoles.delete(from); g.memberRoles.set(to, roles); }
  if (g.roleEnds.has(from)) { g.roleEnds.set(to, g.roleEnds.get(from)); g.roleEnds.delete(from); }
  if (g.owner === from) g.owner = to;
  if (g.bans.has(from)) g.bans.set(to, g.bans.get(from));
  if (g.timeouts.has(from)) g.timeouts.set(to, g.timeouts.get(from));
  for (const [id, c] of g.chans) if (c.ow.m.has(from)) {
    const mm = new Map(c.ow.m);
    mm.set(to, mm.get(from)); mm.delete(from);
    setChan(g, id, { ow: { r: c.ow.r, m: mm } });
  }
  for (const ck of g.ckeys.values()) if (ck.access.has(from)) { ck.access.set(to, Math.max(ck.access.get(to) ?? -1, ck.access.get(from))); ck.access.delete(from); }
  if (g.botSelf.has(from)) g.botSelf.add(to); // (AI modes)
  if (g.botMark.has(from)) g.botMark.set(to, g.botMark.get(from));
  if (g.botCfg.has(from)) { g.botCfg.set(to, g.botCfg.get(from)); g.botCfg.delete(from); } // (bot settings)
}
// --- protected servers: who may post key events (which key layer a settings row may use: protLayerWhy, src/shared/keys.js)
function protWhy(srv, g, e, actor) {
  const m = e.m, k = m.k;
  if (k === "protect") {
    if (actor !== g.owner) return "only the owner can protect the server";
    if (g.prot) return "already protected";
    if (m.pid !== srv.pid || e.srv !== srv.pid) return "not this server";
    return (m.e === 0 || m.e === 1) && Array.isArray(m.w) && (m.kid == null || HEX64.test(m.kid)) ? null : "bad key version";
  }
  if (!g.prot) return "the server isn't protected";
  if (k === "keys") {
    if (!Number.isInteger(m.e) || !Array.isArray(m.w) || typeof m.epk !== "string") return "bad key event";
    if (m.rot) {
      if (m.e !== g.epoch + 1) return "not the next key version";
      if (m.kid != null && !HEX64.test(m.kid)) return "bad key commitment";
      return actor === g.owner || (permsIn(g, actor) & MOD_PERMS) ? null : "missing Kick, Ban or Manage server";
    }
    if (m.e !== g.epoch) return "not the current key version";
    const r = g.roster.get(actor);
    return actor === g.owner || ((g.access.get(actor) ?? -1) >= g.epoch && r && !r.left) ? null : "doesn't have the server key";
  }
  if (k === "invite") return permsIn(g, actor) & P.CREATE_INVITE && HEX64.test(m.id || "") && !g.invites.has(m.id) ? invExtraWhy(g, actor, m) : "bad invite";
  if (k === "invite-revoke") { const inv = g.invites.get(m.id); return inv && (inv.by === actor || (permsIn(g, actor) & P.MANAGE_SERVER)) ? null : "can't revoke that invite"; }
  if (k === "join-deny") return permsIn(g, actor) & MOD_PERMS ? null : "missing Kick, Ban or Manage server";
  return "unknown";
}
function applyProt(g, e, actor) {
  const m = e.m;
  const noteWraps = () => {
    for (const w of m.w.slice(0, 5000)) {
      if (!w || !UID_RE.test(w.u)) continue;
      g.access.set(w.u, Math.max(g.access.get(w.u) ?? -1, m.e));
      if (w.m) g.maccess.set(w.u, Math.max(g.maccess.get(w.u) ?? -1, m.e));
    }
  };
  const kid = HEX64.test(m.kid || "") ? m.kid : null;
  if (m.k === "protect") { g.prot = { pid: m.pid, at: e.id }; g.epoch = m.e; g.epochs = [{ e: m.e, at: e.id, kid }]; noteWraps(); }
  else if (m.k === "keys") { if (m.rot) { g.epoch = m.e; g.epochs = [...g.epochs, { e: m.e, at: e.id, kid }]; } noteWraps();
    const a = m.admit;
    if (a && typeof a === "object" && typeof a.inv === "string" && UID_RE.test(a.u || "")) { // (invites that give a role)
      const was = g.admits.get(a.inv) || new Set();
      g.gave = invRoleGive(g, a, was.size, Date.parse(e.at) || 0) ? e.id : 0;
      g.admits.set(a.inv, new Set([...was, a.u]));
    }
  }
  else if (m.k === "invite") g.invites.set(m.id, { by: actor, revoked: false, row: e.id, exp: Number.isFinite(m.exp) ? m.exp : null, max: Number.isInteger(m.max) ? m.max : null, i: typeof m.i === "string" && B64K.test(m.i) ? m.i : null, ...invExtra(m) });
  else if (m.k === "invite-revoke") g.invites.set(m.id, { ...g.invites.get(m.id), revoked: true });
}

// null when the event may happen, else why not (authorize in app.js; CLAIM_WAIT, CLAIM_CHECKED: src/shared/governance.js)
export function authorize(srv, e, actor) {
  const g = srv.g, m = e.m, k = m.k;
  if (g.deleted) return "server deleted";
  if (e.ver.why && e.ver.why !== "unsigned") return "signature " + e.ver.why;
  const lw = protLayerWhy(g, e);
  if (lw) return lw;
  if (k === "genesis") return actor && g.seen === 1 ? null : "genesis that isn't the first event";
  if (actor && g.moved.has(actor)) return "this key was replaced by a newer one";
  const bw = botGovWhy(g, actor, m); // a bot: management only through a person, or with "Apply without approval" (bot approvals)
  if (bw) return bw;
  if (k === "rekey") return rekeyWhy(g, e, actor);
  if (k === "nick") return checkNick(g, actor, m);
  if (k === "channel-clear") return clearWhy(srv, g, m, actor);
  if (k === "emoji" || k === "emoji-delete" || k === "sound" || k === "sound-delete") return !actor ? "unsigned" : permsIn(g, actor) & P.MANAGE_EMOJI ? null : "missing Manage emoji and sounds";
  if (k === "server-plugin") { // app.js splWhy
    if (!actor) return "unsigned";
    if (srv.dm) return "not in direct messages";
    if (!g.secured) return "nobody owns the server yet";
    if (!(permsIn(g, actor) & P.MANAGE_PLUGINS)) return "missing Manage plugins";
    if (typeof m.id !== "string" || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(m.id) || typeof m.on !== "boolean") return "bad plugin";
    if (!Array.isArray(m.perms) || m.perms.length > 30 || !m.perms.every((p) => typeof p === "string" && p.length <= 40 && /^[a-z]+(:[a-z]+){0,3}$/.test(p))) return "bad permission list";
    return "code" in m ? "plugins with their own code aren't supported yet" : null;
  }
  if (!g.secured) {
    // app.js authorize: the creator at once, anyone else CLAIM_WAIT after the first event
    // (only for claims from CLAIM_CHECKED on: older ones stay as every app accepted them, so no owned server goes back
    // to having no owner)
    if (k === "claim") return !actor ? "unsigned" : g.creatorBy && m.by === g.creatorBy ? null
      : (Date.parse(e.at) || 0) < CLAIM_CHECKED ? null
      : (Date.parse(e.at) || 0) >= (g.createdAt ? Date.parse(g.createdAt) + CLAIM_WAIT : Infinity) ? null : "too early to claim";
    if (SELF_KINDS.has(k)) return actor ? null : "unsigned";
    if (k === "channel-settings" && ttlOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !srv.channels.has(m.id) ? "no such channel" : ttlOk(m.ttl) ? null : "bad disappearing-messages timer";
    if (k === "channel-settings" && helperOnly(m)) return !actor ? "unsigned" : typeof m.id !== "string" || !srv.channels.has(m.id) ? "no such channel" : typeof m.aiHelper === "boolean" ? null : "bad AI helper setting"; // (AI modes)
    if (LOCKED_KINDS.has(k)) return "nobody owns the server yet";
    return null; // old rules: anyone may change anything
  }
  if (!actor) return "unsigned";
  if (g.bans.has(actor)) return "banned";
  if (k === "claim") return "the server already has an owner";
  if ((k === "member" || k === "profile") && g.prot) {
    const r = g.roster.get(actor);
    if (r && r.left && r.kicked && (g.access.get(actor) ?? -1) <= (r.kicked.e ?? -1)) return "kicked, not let in again";
  }
  if (panicJoinNo(g, k, actor)) return "the panic button is on";
  if (SELF_KINDS.has(k)) return null;
  if (k === "owner") return actor !== g.owner ? "only the owner can transfer" : typeof m.uid === "string" && UID_RE.test(m.uid) && m.uid !== g.owner ? null : "bad user id";
  if (k === "delete-server") return actor === g.owner ? null : "only the owner can delete the server";
  if (k === "welcome") return checkWelcome(g, actor, m);
  if (k === "self-roles") return Array.isArray(m.roles) && g.welcome.on && g.roster.has(actor) && !g.roster.get(actor).left ? null : "no self-assignable roles here";
  if (k === "role-pick") return srv.dm ? "not in direct messages" : rpWhy(g, actor, m); // (role picker)
  if (k === "role-self") return srv.dm ? "not in direct messages" : rsWhy(g, actor, m, Date.parse(e.at) || 0);
  if (PROT_KINDS.has(k)) return protWhy(srv, g, e, actor);
  if (k === "chan-keys") return chanKeyWhy(srv, g, e, actor);
  if (k === "bot-mark") return botMarkWhy(g, actor, m); // (AI modes)
  if (k === "bot-config") return srv.dm ? "not in direct messages" : botCfgWhy(g, actor, m); // (bot settings)
  if (k === "bot-proposal") return srv.dm ? "not in direct messages" : propWhy(g, actor, m, Date.parse(e.at) || 0); // (bot approvals)
  if (k === "bot-proposal-done") return srv.dm ? "not in direct messages" : propDoneWhy(g, actor, m, Date.parse(e.at) || 0);
  if (k === "channel-encrypt") return encWhy(srv, g, m, actor); // an open channel encrypted
  if (MOD_KINDS.has(k)) return checkMod(g, actor, m, Date.parse(e.at) || 0);
  if (CHAN_KINDS.has(k)) return checkChan(srv, g, actor, m);
  if (LOCKED_KINDS.has(k)) return checkRoles(g, actor, m);
  return (permsIn(g, actor) & (META_NEED[k] ?? P.MANAGE_SERVER)) ? null : "missing permission";
}
function applyGov(srv, e, actor) {
  const g = srv.g, m = e.m;
  switch (m.k) {
    case "genesis": { g.secured = true; g.owner = actor; g.securedAt = e.id; const n = clean(m.name, 60); if (n) srv.name = n; break; }
    case "claim": g.secured = true; g.owner = actor; g.securedAt = e.id; break;
    case "owner": g.owner = m.uid; break;
    case "delete-server": g.deleted = true; break;
    case "server-plugin": { const perms = [...new Set(m.perms)]; g.plugins.set(m.id, { on: m.on, perms, req: Array.isArray(m.req) ? [...new Set(m.req.filter((p) => typeof p === "string" && perms.includes(p)))].slice(0, 30) : [] }); break; } // req: app.js splApply
    case "kick": case "ban": {
      const old = g.roster.get(m.uid) || { uid: m.uid, name: "#" + m.uid.slice(0, 6) };
      const why = { id: e.id, by: actor, reason: clean(m.reason, 200), e: g.epoch };
      g.roster.set(m.uid, { ...old, left: true, kicked: m.k === "kick" ? why : old.kicked || null });
      if (m.k === "ban") g.bans.set(m.uid, { ...why, ...(m.until ? { until: m.until } : {}) });
      break;
    }
    case "unban": g.bans.delete(m.uid); break;
    case "welcome": g.welcome = { on: m.on, roles: [...new Set(m.roles)], rules: typeof m.rules === "string" ? m.rules.slice(0, 2000) : "" }; break;
    case "server-profile": if (typeof m.desc === "string") srv.desc = m.desc.replace(/\r/g, "").trim().slice(0, 1000); break; // (layouts: the description; icon and banner aren't read here)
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
      for (const f of ["slow", "ann", "ttl", "tslow", "type", "issues"]) if (f in m) patch[f] = m[f];
      if ("issueTriage" in m) patch.issueTriage = m.issueTriage || null;
      if ("minRole" in m) patch.minRole = m.minRole || null;
      if ("sx" in m) patch.sx = [...new Set(m.sx)];
      if ("ai" in m) patch.ai = m.ai; // (AI modes)
      if ("aiHelper" in m) patch.aiHelper = m.aiHelper;
      if ("ttl" in m && ((chanOf(g, m.id) || {}).ttl || 0) !== m.ttl) clean(m.n, 30); // (a name that isn't text: no app applies a new timer then, so neither does this)
      setChan(g, m.id, patch);
      break;
    }
    case "timeout":
      if (m.until > Date.parse(e.at)) g.timeouts.set(m.uid, { until: m.until }); else g.timeouts.delete(m.uid);
      break;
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
    case "chan-keys": applyChanKeys(g, e); break;
    case "channel-clear": { const cut = Math.min(m.upto, e.id); if (cut > (g.clears.get(m.id) || 0)) g.clears.set(m.id, cut); break; }
    case "channel-encrypt": { const c = srv.channels.get(m.id); c.plain = false; c.encAt = e.id; setChan(g, m.id, { plain: false, ai: m.ai, encAt: e.id }); break; }
  }
}
async function applyMeta(srv, m, e) {
  if (m.k === "server" || m.k === "rename-server") {
    const n = clean(m.name, 60);
    if (n) srv.name = n;
  } else if (m.k === "channel") {
    if (typeof m.id !== "string" || srv.channels.has(m.id)) return;
    const room = await srv.roomFor(m.id);
    srv.channels.set(m.id, { id: m.id, name: channelSlug(m.name), room, plain: m.plain === true, topic: "", ttl: 0, clearTo: 0 });
    srv.chOrder.push(m.id);
    srv.rooms.set(room, m.id);
    if (typeof m.cat === "string") srv.chCat.set(m.id, m.cat); // (bot approvals: categories)
    setChan(srv.g, m.id, {}); // every channel has its entry, so the rules tell a known channel from one a proposal makes (bot approvals)
    if (["normal", "silent", "important"].includes(m.mode)) srv.chMode.set(m.id, m.mode);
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
    srv.chOrder = srv.chOrder.filter((x) => x !== m.id);
    srv.rooms.delete(c.room);
  } else if (m.k === "order" && Array.isArray(m.ids)) {
    const want = m.ids.filter((id) => srv.chOrder.includes(id));
    srv.chOrder = [...new Set([...want, ...srv.chOrder])];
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
  } else if (m.k === "channel-mode" && typeof m.id === "string") { // notifications: normal | silent | important (app.js setChannelMode)
    if (["normal", "silent", "important"].includes(m.mode)) srv.chMode.set(m.id, m.mode);
  } else if (m.k === "server-setting" && (m.key === "receipts" || m.key === "edithist") && typeof m.value === "string") {
    srv.sset[m.key] = m.value; // (layouts: message receipts, edit history)
  } else if (m.k === "server-setting" && m.key === "viewonce" && (m.value === "on" || m.value === "off")) {
    srv.voLog.push({ id: e.id, cfg: m.value === "on" ? voNorm(m) : null }); // view-once mode (see VO_GRACE)
  } // unknown kinds: ignore
}
// tests (mcp/test.mjs): the settings rules alone, over hand-made entries {id, at, m, ver: {ok, uid}}; channels: ids that
// exist. Returns the state and each entry's verdict (null: applied, else why it was ignored). Settings kinds only.
export function govReplay(entries, { channels = [], dm = false, pid } = {}) {
  const srv = { id: "test", pid, dm, channels: new Map(channels.map((id) => [id, { id, name: id }])), chOrder: [...channels], rooms: new Map(), g: govDefaults(), authHist: [], voLog: [] };
  const verdicts = [];
  for (const e0 of entries) {
    const e = { ep: 0, srv: null, ...e0 }, g = srv.g, actor = e.ver.ok ? e.ver.uid : null;
    g.seen++;
    if (g.createdAt == null) g.createdAt = e.at; // (claim wait: as applyEntry)
    if (e.m.k === "server" && g.creatorBy == null) g.creatorBy = typeof e.m.by === "string" ? e.m.by : "";
    g.now = Date.parse(e.at) || 0;
    endExpired(g, g.now);
    const why = authorize(srv, e, actor);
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
  const why = authorize(srv, e, actor);
  if (why) { g.ignored++; (g.ign ||= new Map()).set(e.id, why); delete g.now; return; }
  const bots0 = g.botSelf.size;
  if (GOV_KINDS.has(m.k)) applyGov(srv, e, actor); else await applyMeta(srv, m, e);
  const panic = panicApply(g, e, actor, !!srv.dm); // (the panic button, src/server/panic.js)
  if (KEY_KINDS.has(m.k)) await absorbKeys(srv, e); // the keys it wraps to me count now that it's authorized
  if (m.k === "chan-keys" && e.ep !== "x") await absorbChanKeys(srv, m); // a channel's key: only from an authorized event too (AI modes: an older app's grant to an AI member is refused)
  delete g.now;
  if (AUTH_KINDS.has(m.k) || g.botSelf.size !== bots0 || g.gave === e.id || panic) srv.authHist.push(authSnap(g, e.id)); // (AI modes: a new AI member)
}

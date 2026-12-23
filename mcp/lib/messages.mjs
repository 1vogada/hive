import { clean, LONG_MAX, PLAIN_IV, UID_RE } from "../../src/shared/basics.js";
import { botWhy } from "../../src/shared/bots.js";
import { chanOf, cleanRp } from "../../src/shared/gov-rules.js";
import { isBotIn, P, permsIn } from "../../src/shared/governance.js";
import {
  anyFiles, cleanChecklist, cleanEvent, cleanGame, cleanPoll, clEvent, clNowText, clState, expField, govFx, mayDelete,
  mayEdit, oneEmoji, rowPlain, textLimit,
} from "../../src/shared/messages.js";
import { fail, log } from "./core.mjs";
import { plainUnzip } from "./crypto.mjs";
import { rest, ROW, ts } from "./db.mjs";
import {
  addVote, cleanDice, clView, issueEvent, issueModeAt, issueOn, issueState, pollOut, pollTally, rpView,
} from "./features.mjs";
import { cleanFiles, VOF_GRACE, VOF_MAX, vofKinds, vofText } from "./files.mjs";
import { authAt, channelAi } from "./gov.mjs";
import { laterOf, nowSrv, verifyRow, voAt } from "./identity.mjs";
import { openRow, rowAllowed } from "./keys.mjs";
import { insert } from "./posting.mjs";

// ---------- channel events ----------
// null: junk or not allowed; {locked: true}: sealed with a key I don't have; else the event
export async function decodeRow(srv, ch, row) {
  let p, L = "plain", cv = 0;
  const pt = rowPlain(ch, row.id); // an open channel that was encrypted: plain before the switch, sealed after it
  if (pt) {
    if (row.iv !== PLAIN_IV) return null;
    try { p = plainUnzip(JSON.parse(row.ct)); } catch { return null; }
  } else {
    if (row.iv === PLAIN_IV) return null;
    const o = await openRow(srv, row.room, row, ch.id);
    if (!o) return null;
    if (o.locked != null) return { locked: true };
    ({ p, L, cv } = o);
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  if (!rowAllowed(srv, row, L, ch.id, cv)) return null; // protected: not through the gate, or sealed with an old key
  return { id: String(row.id), at: row.created_at, row, p, kind: p.k || "msg", chId: ch.id, pt };
}

// The gate every channel row passes (gateEvent in app.js). null: drop it. Else {ok: signed and valid,
// sec: the server had an owner at that row, mm: may manage messages, lm: may send long messages}.
// Permissions are judged by the state as of the row. Once a server has an owner, unsigned rows don't count.
export async function gateRow(srv, row, p, chId = null) {
  const ver = await verifyRow(srv, row, p);
  if (ver.why && ver.why !== "unsigned") return null; // forged, replayed or stale
  const a = authAt(srv, Number(row.id), Date.parse(row.created_at) || Date.now()), kind = p.k || "msg";
  // a vote in an anonymous poll (an: 1): signed by a one-off key that is nobody's identity, so only the signature counts
  if (kind === "vote" && p.an === 1) return ver.ok ? { ok: true, sec: !!a.secured, anon: true, mm: false, lm: false } : null;
  if (!a.secured) return { ok: ver.ok, sec: false, mm: false, lm: false };
  if (!ver.ok) return null;
  if (a.bans && a.bans.has(ver.uid)) return null;
  const perms = permsIn(a, ver.uid, chId, Date.parse(row.created_at) || Date.now());
  if (chId && !(perms & P.VIEW_CHANNEL)) return null;
  const need = kind === "msg" ? P.SEND | (anyFiles(p) ? P.ATTACH : 0) // (view-once attachments: vf counts too)
    : kind === "react" || kind === "vote" ? P.REACT : kind === "pin" ? P.MANAGE_MESSAGES : kind === "thread" || kind === "check" || kind === "game" ? P.SEND : 0; // check: checklists, game: moves
  if ((perms & need) !== need) return null;
  // a bot's settings (bot settings): what they don't allow is ignored; its messages are folded in the apps, left out here
  if (botWhy(a, ver.uid, kind, chId, { thread: !!chId && srv.rooms.get(row.room) !== chId, files: kind === "msg" && anyFiles(p) })) return null;
  return { ok: true, sec: true, mm: !!(perms & P.MANAGE_MESSAGES), lm: !!(perms & P.LONG_MESSAGES) };
}
// A row that breaks on the way (a changed app can put anything in one) is left out by itself, like in the app (handleRow):
// what reads a channel or waits for messages goes on with the ones after it
export const leftOut = (id, e) => log(`row ${id} left out:`, (e && e.message) || e);
// gate a batch, lowest row id first (the lowest id keeps a nonce); drops what fails
export async function gateEvents(srv, events) {
  for (const ev of [...events].sort((a, b) => Number(a.id) - Number(b.id))) {
    try { ev.gate = await gateRow(srv, ev.row, ev.p, ev.chId); } catch (e) { ev.gate = null; leftOut(ev.id, e); }
  }
  return events.filter((ev) => ev.gate);
}
const LEGACY_GATE = { ok: false, sec: false, mm: false, lm: false };
export function toMsg(srv, ch, ev) {
  const p = ev.p, gate = ev.gate || LEGACY_GATE;
  const files = cleanFiles(p.f, ev.pt ?? ch.plain, srv.id);
  const vof = vofKinds(cleanFiles(p.vf, ev.pt ?? ch.plain, srv.id)); // view-once attachments: only what kind they are
  const t = typeof p.t === "string" ? p.t.slice(0, textLimit(gate)) : "";
  if (!t.trim() && !files.length && !vof.length) return null;
  let vo = voAt(srv, Number(ev.id)), lat = laterOf(ev.at, p); // (send later)
  if (vof.length) vo = { grace: VOF_GRACE, max: Math.min(VOF_MAX, vo ? vo.max : Infinity), vof: true }; // app.js vofMsg
  const m = { id: ev.id, at: lat ? new Date(lat).toISOString() : ev.at, lat, s: String(p.s || ""), n: clean(p.n, 30) || "someone", t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, editAt: null, reacts: new Map(),
    exp: msgExp(srv, ch, ev, vo), rex: expField(p.rex), vo, gt: p.gt === true,
    iss0: !p.re && issueModeAt(srv, ch, Number(ev.id)), // issue mode as of its row: a new top-level message is an open issue
    pre: !!(ev.pt && ch.encAt) }; // sent while the channel was open (before it was encrypted): plain text in the database
  const dice = cleanDice(p.dice);
  if (dice) m.dice = dice; // a /roll result
  const poll = cleanPoll(p.poll);
  if (poll) m.poll = poll;
  const game = cleanGame(p.game); // a plugin's game (docs/games.md): the board is only in the app
  if (game) m.game = game;
  const evt = poll && cleanEvent(p.evt); // something planned (docs/events.md): its poll says who comes
  if (evt) m.evt = evt;
  const rp = cleanRp(p.rp); // a role picker message (app.js "role picker (UI)"): only from someone with Manage roles at that row
  if (rp && gate.ok && gate.sec && (permsIn(authAt(srv, Number(ev.id), Date.parse(ev.at) || Date.now()), String(p.s || ""), null, Date.parse(ev.at) || Date.now()) & P.MANAGE_ROLES)) m.rp = rp;
  const cl = cleanChecklist(p.cl); // a checklist: its items as they are now come from its "check" events (buildChannel)
  if (cl) m.cl = cl;
  if (vof.length) m.vof = vof;
  m.exp0 = m.exp; // before "seen" shortened it
  govMsg(srv, m, gate, !!ev.pt);
  return m;
}
// when a message disappears (0: never): its own exp, or its channel's timer as of its row (created_at + ttl),
// or view-once mode's fallback as of its row (created_at + max) (rowExp in app.js)
function msgExp(srv, ch, ev, vo = null) {
  let x = expField(ev.p.exp);
  const ttl = (chanOf(authAt(srv, Number(ev.id)), ch.id) || {}).ttl || 0;
  const at = Math.max(Date.parse(ev.at) || 0, laterOf(ev.at, ev.p)); // send later: from its time
  if (ttl && at && (!x || at + ttl * 1000 < x)) x = at + ttl * 1000;
  if (vo && at && (!x || at + vo.max * 1000 < x)) x = at + vo.max * 1000;
  return x;
}
// view-once: when m goes (0: not decided yet), from who saw it when (by: uid -> ms). Who has to see it
// (voNeed in app.js): the roster, not left, banned or replaced, joined before it, can see the channel, not the sender
function voDue(srv, ch, m, by) {
  const g = srv.g, gr = m.vo.grace * 1000, need = [];
  for (const [u, r] of g.roster) if (!r.left && !g.bans.has(u) && !g.moved.has(u) && u !== m.s && !(r.joinedId > Number(m.id)) && (permsIn(g, u, ch.id) & P.VIEW_CHANNEL)
    && !(m.vof && (r.bot || isBotIn(g, u)))) need.push(u); // a view-once attachment: bots can't open it
  let all = need.length ? 0 : null;
  for (const u of need) { const at = by.get(u); if (!at) { all = null; break; } if (at > all) all = at; }
  let due = all ? all + gr : 0;
  const mine = m.s !== srv.me && !m.vof ? by.get(srv.me) : 0;
  if (mine && (!due || mine + gr < due)) due = mine + gr;
  return due;
}
// hive_read / hive_wait_for_messages: what was returned counts as seen (one signed seen row per channel).
// Returns nothing; the messages' exp (disappears_at) is updated to this server's own "gone for me" time.
export async function markSeen(ctx, srv, ch, list, signal) {
  const ms = list.filter((m) => m.vo && !m.vof && m.s !== srv.me && !(m.seenBy && m.seenBy.has(srv.me))).slice(-200); // (a view-once attachment counts when opened in the app)
  const exp = Math.max(0, ...ms.map((m) => m.exp0 || 0));
  if (!ms.length || !(exp > nowSrv() + 5000)) return;
  try {
    const row = await insert(ctx, srv, ch, { k: "seen", ids: ms.map((m) => Number(m.id)), exp }, signal);
    const at = Date.parse(row.created_at) || nowSrv();
    for (const m of ms) { (m.seenBy ||= new Map()).set(srv.me, at); const d = at + m.vo.grace * 1000; if (!m.exp || d < m.exp) m.exp = d; }
  } catch (e) {
    if (signal?.aborted) throw e;
    log("couldn't send the seen row:", (e && e.message) || e);
  }
}
export const expired = (x) => x > 0 && x <= nowSrv();
// govMsg / govFx / mayEdit / mayDelete / applyFx: as in app.js (srv.me = my uid, srv.lme = my old sender id)
function govMsg(srv, msg, gate, pt = false) {
  msg.v = gate.ok; msg.sec = gate.sec;
  // a signed sender's name is the one the roster has (what the app shows, app.js govMsg), never the one the row
  // claims: that one only as claimed_name. Someone who was never in the roster but signed a row in an open
  // channel of an owned server (anyone with its public key can) is marked not a member.
  const r = gate.ok && UID_RE.test(msg.s) ? srv.g.roster.get(msg.s) : null;
  if (r && r.name && r.name !== msg.n) { msg.cn = msg.n; msg.n = r.name; }
  msg.out = !!(pt && gate.ok && gate.sec && !srv.g.roster.has(msg.s));
  if (!gate.ok) { msg.ls = msg.s; if (msg.s === srv.lme && !gate.sec) msg.s = srv.me; } // my own pre-signing messages
}
function applyFx(msg, f) {
  if (f.k === "edit") {
    if (f.t == null || !mayEdit(msg, f)) return;
    if (!msg.editAt || f.at >= msg.editAt) { msg.t = f.t; msg.gt = f.gt === true; msg.edited = true; msg.editAt = f.at; }
  } else if (f.k === "del") {
    if (mayDelete(msg, f)) msg.deleted = true;
  } else if (f.k === "react") {
    if (!f.e) return;
    const who = msg.reacts.get(f.e) || new Map();
    if (f.on) who.set(f.s, f.n); else { who.delete(f.s); if (f.lme && !f.sec) who.delete(f.lme); }
    if (who.size) msg.reacts.set(f.e, who); else msg.reacts.delete(f.e);
  }
}
// may this MCP server edit / delete m? (what the app will accept from its next, signed, edit)
function ownMsg(srv, m) {
  if (m.v) return m.s === srv.me;
  if (srv.g.secured) return false; // owned server: unsigned messages can't be edited by anyone anymore
  return m.s === srv.me || m.s === srv.lme || m.ls === srv.lme;
}

// events (oldest first, gated by gateEvents) -> visible chat, the way handleRow in app.js builds it
export function buildChannel(srv, ch, events) {
  const msgs = [], byId = new Map(), pendingFx = new Map(), pins = new Map(), gone = new Set(), seenBy = new Map(), openBy = new Map(), iss = { st: new Map(), arch: new Map() }, votes = new Map(), checks = new Map();
  const cut = ch.clearTo || 0, cleared = (x) => /^\d{1,18}$/.test(String(x ?? "")) && Number(x) <= cut;
  const one = (ev) => {
    const p = ev.p;
    if (cut && (cleared(ev.id) || (ev.kind !== "msg" && cleared(p.ref)))) return; // the channel was cleared after it
    if (ev.kind === "seen") { // view-once: signed only, only for earlier rows; the first time counts
      if (!ev.gate || !ev.gate.ok || !Array.isArray(p.ids)) return;
      const at = Date.parse(ev.at), uid = String(p.s || ""), into = p.o === 1 ? openBy : seenBy; // o: 1: opened a view-once attachment
      for (const x of p.ids.slice(0, 200)) {
        const id = String(x);
        if (!/^\d{1,18}$/.test(id) || Number(id) >= Number(ev.id)) continue;
        let by = into.get(id);
        if (!by) into.set(id, (by = new Map()));
        if (!(by.get(uid) <= at)) by.set(uid, at);
      }
      return;
    }
    // disappeared: the message (remembered, so what refers to it goes too), and events whose own exp passed
    if (ev.kind !== "msg" && (expired(expField(p.exp)) || gone.has(String(p.ref ?? "")))) return;
    if (ev.kind === "msg") {
      const m = toMsg(srv, ch, ev);
      if (!m) return;
      if (expired(m.exp)) { gone.add(m.id); return; }
      if (m.lat > nowSrv() && !(srv.laterNow && srv.laterNow.has(m.id))) { // send later: not due yet (laterNow: laterDue found it due)
        if (m.s !== srv.me) { laterSaw(srv, ch, m, ev.at); return; } // others': as if it weren't there
        m.sched = true; // mine: shown with scheduled_for
      }
      let i = msgs.length;
      while (i > 0 && msgs[i - 1].at > m.at) i--;
      msgs.splice(i, 0, m);
      byId.set(m.id, m);
      const fx = pendingFx.get(m.id);
      if (fx) { pendingFx.delete(m.id); for (const f of fx) applyFx(m, f); }
    } else if (ev.kind === "vote") {
      addVote(votes, ev); // poll votes, counted below
    } else if (ev.kind === "issue" || ev.kind === "issue-archive") {
      issueEvent(srv, ch, ev, iss); // issue mode: kept, judged against its message below
    } else if (ev.kind === "check") { // checklists: kept per message, judged against it below (clState)
      const f = {};
      govFx(f, ev.gate || LEGACY_GATE, p);
      const e = clEvent(p, ev.id, ev.at, f);
      if (e) { const l = checks.get(e.ref) || []; if (l.length < 3000) l.push(e); checks.set(e.ref, l); }
    } else if (ev.kind === "pin") {
      const ref = String(p.ref || "");
      if (!ref) return;
      if (p.on === false) pins.delete(ref); else pins.set(ref, true);
    } else if (ev.kind === "edit" || ev.kind === "del" || ev.kind === "react") {
      const f = {
        k: ev.kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: ev.at,
        t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, LONG_MAX) : null, gt: p.gt === true,
        e: oneEmoji(p.e), on: p.on !== false,
      };
      govFx(f, ev.gate || LEGACY_GATE, p);
      const ref = String(p.ref || "");
      const target = byId.get(ref);
      if (target) applyFx(target, f);
      else { const list = pendingFx.get(ref) || []; if (list.length < 100) list.push(f); pendingFx.set(ref, list); }
    }
  };
  for (const ev of events) { try { one(ev); } catch (e) { leftOut(ev.id, e); } }
  // view-once messages: gone once seen (see voDue), else their "seen by" and how long they have left
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m.vo) continue;
    m.seenBy = (m.vof ? openBy : seenBy).get(m.id) || new Map(); // a view-once attachment: who opened it
    const due = voDue(srv, ch, m, m.seenBy);
    if (due && (!m.exp || due < m.exp)) m.exp = due;
    if (expired(m.exp)) { msgs.splice(i, 1); byId.delete(m.id); }
  }
  for (const m of msgs) if (m.poll) m.pollRes = pollTally(m.poll, votes.get(m.id), srv.me, srv.g.roster);
  for (const m of msgs) if (m.cl) m.clItems = clState(m, m.cl, checks.get(m.id) || []); // checklists: the items as they are now
  const on = issueOn(srv, ch); // issue mode: {status, archived} on every message (m.iss also when it is off: hive_issues)
  for (const m of msgs) { m.iss = issueState(m, iss); if (on) m.issue = { status: m.iss.status, archived: m.iss.archived }; }
  return { msgs, byId, pins };
}

export function snippet(m, max) {
  let t = (m.t || "").replace(/\s+/g, " ").trim();
  if (!t && m.files.length) t = m.files.length === 1 ? "[attachment: " + m.files[0].name + "]" : `[${m.files.length} attachments]`;
  if (!t && m.vof) t = "[" + vofText(m.vof) + "]";
  return t.length > max ? t.slice(0, max) + "…" : t;
}
export function fmtMsg(srv, m, { byId, pins, channel } = {}) {
  const o = { id: m.id, time: m.at };
  if (channel) o.channel = "#" + channel.name;
  o.author = m.n; // the name the server knows for author_id (signed messages); claimed_name: what the message itself says
  if (m.cn && m.cn !== m.n) o.claimed_name = m.cn;
  o.author_id = m.s;
  if (m.out) o.not_a_member = true; // signed, but by someone who isn't in this server (an open channel takes anyone's rows)
  if (m.s === srv.me) o.mine = true;
  if ((srv.g.roster.get(m.s) || {}).bot) o.author_bot = true; // its roster entry says bot: true (an MCP server or another bot)
  o.verified = !!m.v; // signed, and the signature checks out: author_id is really who sent it
  // the server's owner or an Administrator, as of now; only for signed messages in an owned server (in an unowned
  // one everybody has every permission, so nobody is marked)
  if (m.v && srv.g.secured && m.s && (permsIn(srv.g, m.s) & P.ADMIN)) o.author_admin = true;
  if (!m.v && m.sec) o.unverified = "unsigned (old app): in this owned server it can't be proven who sent it";
  o.text = m.t;
  if (m.re) {
    const r = byId && byId.get(m.re);
    o.reply_to = r && !r.deleted ? { id: m.re, author: r.n, text: snippet(r, 120), ...(r.s === srv.me ? { mine: true } : {}) } : { id: m.re, text: expired(m.rex) ? "(message disappeared)" : "(original not loaded or deleted)" };
  }
  if (m.sched) o.scheduled_for = new Date(m.lat).toISOString(); // send later: mine, posted already, shown to the others at that time (time is when it shows)
  if (m.exp) o.disappears_at = new Date(m.exp).toISOString(); // a disappearing message: gone for everyone then
  if (m.vof) { // view-once attachments: never fetched or shown here, only what they are and who opened them
    o.text = (m.t ? m.t + "\n" : "") + `[${vofText(m.vof)}: it can only be opened once, in the Hive app; not available here]`;
    o.view_once_attachment = { what: vofText(m.vof), count: m.vof.length,
      opened_by: [...(m.seenBy || new Map()).keys()].filter((u) => u !== m.s).map((u) => (u === srv.me ? "you" : (srv.g.roster.get(u) || {}).name || "#" + u.slice(0, 6))) };
  } else if (m.vo) { // view-once mode: gone once seen; who has seen it (besides the sender)
    o.view_once = true;
    o.seen_by = [...(m.seenBy || new Map()).keys()].filter((u) => u !== m.s).map((u) => (u === srv.me ? "you" : (srv.g.roster.get(u) || {}).name || "#" + u.slice(0, 6)));
  }
  if (m.edited) o.edited = true;
  if (m.gt) o.greentext = true; // the sender has greentext on: their lines starting with ">" are 4chan-style greentext, not quotes
  if (m.reacts.size) o.reactions = [...m.reacts].map(([e, who]) => ({ emoji: e, count: who.size, by: [...who].map(([u, n]) => (srv.g.roster.get(u) || {}).name || n), ...(who.has(srv.me) ? { mine: true } : {}) }));
  if (m.files.length) o.attachments = m.files.map((f, i) => ({ index: i, name: f.name, type: f.type, size: f.size, ...(f.w ? { width: f.w, height: f.h } : {}) }));
  if (pins && pins.has(m.id)) o.pinned = true;
  if (m.dice) o.dice = m.dice; // a /roll result: {spec, sides, rolls, mod, total} (the text is its plain-text version)
  if (m.evt) o.event = { title: m.evt.t, starts_at: new Date(m.evt.at).toISOString(), ...(m.evt.end ? { ends_at: new Date(m.evt.end).toISOString() } : {}), ...(m.evt.w ? { where: m.evt.w } : {}), ...(m.evt.d ? { description: m.evt.d } : {}) };
  if (m.game) o.game = { name: m.game.g, title: m.game.t, plugin: m.game.p };
  if (m.poll && m.pollRes) o.poll = pollOut(m.poll, m.pollRes); // a poll: answers with counts (and who, unless it's anonymous)
  if (m.rp) { // a role picker message: the groups as they are now, as text too (in the app: a card with a button per role)
    o.role_picker = rpView(srv, m.rp);
    o.text = "[role picker] " + (o.role_picker.length ? o.role_picker.map((x) => `${x.group}${x.pick_one ? " (pick one)" : ""}: ${x.roles.map((r) => r.name + (r.mine ? " (yours)" : "")).join(", ")}`).join("; ") : "no roles to pick any more") + ". Members pick in the app (server menu → Pick your roles…).";
  }
  if (m.cl && m.clItems) { // a checklist: the items as they are now (the message's own text only has them as posted, unticked)
    o.checklist = clView(srv, m.cl, m.clItems);
    o.text = clNowText(m.cl, m.clItems);
  }
  if (m.pre) o.before_encryption = true; // sent while the channel was open: stored as plain text
  if (m.issue) o.issue = m.issue; // issue mode: {status: "open"|"doing"|"done"|"wontfix"|null (not an issue), archived}
  return o;
}

// send later: messages of others this process has seen held back, so hive_wait_for_messages can hand them out when
// they are due (srv.later: id -> {room, chId, at, created}); at most 500
export function laterSaw(srv, ch, m, created) {
  const l = (srv.later ||= new Map());
  if (!l.has(m.id) && l.size >= 500) l.delete(l.keys().next().value);
  l.set(m.id, { room: ch.room, chId: ch.id, at: m.lat, created });
}
// the held messages in scope that are due now, as they look now (edits applied; cancelled / disappeared ones
// left out): the rows of their channel from their own row on, through buildChannel
export async function laterDue(ctx, srv, ch, signal) {
  if (!srv.later || !srv.later.size) return [];
  const now = nowSrv(), due = [...srv.later].filter(([, x]) => x.at <= now && (!ch || x.room === ch.room));
  const out = [];
  for (const [id, x] of due) {
    srv.later.delete(id);
    const c = srv.channels.get(x.chId);
    if (!c || channelAi(srv, c) === "none") continue;
    const rows = await rest(ctx, `room=eq.${c.room}&${ROW}&created_at=gte.${ts(x.created)}&order=created_at.asc,id.asc&limit=1000`, { signal });
    const evs = [];
    for (const r of rows) { const ev = await decodeRow(srv, c, r); if (ev && !ev.locked) evs.push(ev); }
    // due by the clock it was checked with: the read's Date header may move the clock correction back a little
    srv.laterNow = new Set([id]);
    let b;
    try { b = buildChannel(srv, c, (await gateEvents(srv, evs)).sort((a, b2) => (a.at < b2.at ? -1 : a.at > b2.at ? 1 : Number(a.id) - Number(b2.id)))); }
    finally { srv.laterNow = null; }
    const m = b.byId.get(id);
    if (m && !m.deleted && Number(m.id) > (c.clearTo || 0)) out.push({ m, c, byId: b.byId });
  }
  return out;
}

// newest rows backwards until enough messages (older than `before`) are in, or maxRows
export async function loadHistory(ctx, srv, ch, { before = null, need = 30, maxRows = 3000, signal } = {}) {
  const rows = new Map(), events = new Map();
  let oldest = null, more = false, latest = null, pageSize = Math.min(1000, Math.max(200, need * 4)), counted = 0, lockedRows = 0;
  while (rows.size < maxRows) {
    let q = `room=eq.${ch.room}&${ROW}&order=created_at.desc,id.desc&limit=${pageSize}`;
    if (oldest) q += `&created_at=lte.${ts(oldest)}`;
    const page = await rest(ctx, q, { signal });
    let fresh = 0;
    for (const r of page) {
      const id = String(r.id);
      if (rows.has(id)) continue;
      rows.set(id, r); fresh++;
      if (!oldest || r.created_at < oldest) oldest = r.created_at;
      if (!latest || r.created_at > latest) latest = r.created_at;
      const ev = await decodeRow(srv, ch, r);
      if (!ev) continue;
      if (ev.locked) { lockedRows++; continue; }
      events.set(id, ev);
      if (ev.kind === "msg" && (!before || ev.at < before)) counted++;
    }
    more = page.length >= pageSize;
    if (!more || !fresh || counted >= need) break;
    pageSize = 1000;
  }
  const list = (await gateEvents(srv, [...events.values()])).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : Number(a.id) - Number(b.id)));
  return { events: list, more, latest, lockedRows };
}

export async function fetchMessage(ctx, srv, ch, id, signal) {
  if (!/^\d+$/.test(String(id ?? "").trim())) fail(`"${id}" is not a message id. Ids are numbers, as returned by hive_read.`);
  const held = srv.feed && srv.feed.rows.get(String(id).trim()); // a row a Realtime event already brought: no request
  const rows = held && held.row.room === ch.room ? [held.row] : await rest(ctx, `id=eq.${String(id).trim()}&room=eq.${ch.room}&${ROW}`, { signal });
  const ev = rows[0] && (await decodeRow(srv, ch, rows[0]));
  if (ev && ev.locked) fail(`Message ${id} in #${ch.name} is sealed with a key this MCP server doesn't have (a newer server key, or the private channel's own key).`);
  if (!ev || ev.kind !== "msg") fail(`No message ${id} in #${ch.name}.`);
  if (!(ev.gate = await gateRow(srv, ev.row, ev.p, ch.id))) {
    const v = await verifyRow(srv, ev.row, ev.p);
    if (!v.ok && v.why === "unsigned" && authAt(srv, Number(ev.id)).secured) fail(`Message ${id} in #${ch.name} isn't signed (an old version of Hive or of this MCP server sent it), so it doesn't count in this owned server.`);
    fail(`No message ${id} in #${ch.name} (or its sender wasn't allowed to post it, so the app doesn't show it).`);
  }
  let m = null;
  try { m = toMsg(srv, ch, ev); } catch (e) { leftOut(ev.id, e); }
  if (!m) fail(`Message ${id} in #${ch.name} is empty.`);
  if (m.lat > nowSrv() && m.s !== srv.me) fail(`No message ${id} in #${ch.name}.`); // send later: not there yet for anyone but its sender
  if (expired(m.exp)) fail(`Message ${id} in #${ch.name} has disappeared (it was a disappearing message).`);
  if (Number(m.id) <= (ch.clearTo || 0)) fail(`Message ${id} in #${ch.name} is gone: a moderator cleared the channel.`);
  return m;
}
export function checkOwn(srv, m, what) {
  if (ownMsg(srv, m)) return;
  if (!m.v && srv.g.secured && (m.s === srv.lme || m.ls === srv.lme || m.s === srv.me))
    fail(`Message ${m.id} was sent before this MCP server signed its messages. The server has an owner now, so unsigned messages can't be ${what} anymore.`);
  fail(`Message ${m.id} was sent by ${m.n}, not by you; only your own messages can be ${what}.`);
}

import { clean, PLAIN_IV, UID_RE } from "../../src/shared/basics.js";
import { chanOf, cleanRp, panicLinkNo } from "../../src/shared/gov-rules.js";
import { isBotIn, P, permsIn } from "../../src/shared/governance.js";
import {
  cardOf, CARDS, cardText, cleanChecklist, cleanDice, cleanEvent, cleanFw, cleanGame, cleanPin, cleanPoll, cleanWb,
  clEvent, clKeep, clState, evtPoll, expField, gifOnly, govFx, issKeep, mayDelete, mayEdit, oneEmoji, rowPlain,
  textLimit, threadStart, waitIn,
} from "../../src/shared/messages.js";
import { botOver, mediaNo, postsOnly, rowGate, SLOW_GRACE, slowFor, slowSoon } from "../../src/shared/rows.js";
import { fail, log } from "./core.mjs";
import { plainUnzip } from "./crypto.mjs";
import { rest, ROW, ts } from "./db.mjs";
import {
  addVote, clView, issueModeAt, issueOn, issueState, nameSaid, pollOut, pollTally, rpText, rpView, whoIs,
} from "./features.mjs";
import { cleanFiles, fileType, VOF_GRACE, VOF_MAX, vofKinds, vofText } from "./files.mjs";
import { authAt, mayRead } from "./gov.mjs";
import { laterOf, nowSrv, verifyRow, voAt } from "./identity.mjs";
import { openRow, rowAllowed } from "./keys.mjs";
import { feedAfter, feedCovers, tsNorm } from "./live.mjs";
import { isoOf } from "./manage.mjs";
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

// The gate every channel row passes: the app's own (rowGate, src/shared/rows.js: what it checks and answers), by the state as of
// the row. null: drop it. bot: a bot's message that its settings don't allow, folded in the apps and left out here (buildChannel)
async function gateRow(srv, row, p, chId = null) {
  const id = Number(row.id), at = Date.parse(row.created_at) || Date.now();
  return rowGate(await verifyRow(srv, row, p), authAt(srv, id, at), srv.g, p, chId, id, at, { thread: !!chId && srv.rooms.get(row.room) !== chId });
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
const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : Number(a.id) - Number(b.id));
const LEGACY_GATE = { ok: false, sec: false, mm: false, lm: false };
// a msg row as the apps read it (handleRowInner, then msgExtras), in their order: what makes them leave it out (nothing in it, no
// picture in a media channel, a link while the panic button is on, something in it that can't be read) leaves it out here
function toMsg(srv, ch, ev) {
  const p = ev.p, gate = ev.gate || LEGACY_GATE, id = Number(ev.id), when = Date.parse(ev.at) || Date.now();
  const files = cleanFiles(p.f, ev.pt ?? ch.plain, srv.id), vf = cleanFiles(p.vf, ev.pt ?? ch.plain, srv.id);
  const vof = vofKinds(vf); // view-once attachments: only what kind they are
  const t = typeof p.t === "string" ? p.t.slice(0, textLimit(gate)) : "";
  if (!t.trim() && !files.length && !vof.length) return null;
  if (mediaNo(authAt(srv, id), ch.id, [...files, ...vf])) return null;
  let vo = voAt(srv, id), lat = laterOf(ev.at, p); // (send later)
  if (vof.length) vo = { grace: VOF_GRACE, max: Math.min(VOF_MAX, vo ? vo.max : Infinity), vof: true }; // app.js vofMsg
  const m = { id: ev.id, ch: ch.id, at: lat ? new Date(lat).toISOString() : ev.at, lat, s: String(p.s || ""), n: clean(p.n, 30) || "someone", t, files, re: p.re ? String(p.re) : null, edited: false, deleted: false, editAt: null, reacts: new Map(),
    exp: msgExp(srv, ch, ev, vo), rex: expField(p.rex), vo, gt: p.gt === true,
    iss0: !p.re && issueModeAt(srv, ch, id), // issue mode as of its row: a new top-level message is an open issue
    pre: !!(ev.pt && ch.encAt) }; // sent while the channel was open (before it was encrypted): plain text in the database
  govMsg(srv, m, gate, !!ev.pt);
  if (gate.ok && gate.sec && panicLinkNo(authAt(srv, id, when), m.s, ch.id, p)) return null; // (the panic button)
  const poll = cleanPoll(p.poll), evt = poll && cleanEvent(p.evt), rp = cleanRp(p.rp);
  const x = {
    evt, poll: evt ? evtPoll(evt) : poll, // evt: something planned (docs/events.md), its poll says who comes
    cl: cleanChecklist(p.cl), // a checklist: its items as they are now come from its "check" events (buildChannel)
    game: cleanGame(p.game), // a plugin's game (docs/games.md): the board is only in the app
    wb: cleanWb(p.wb), // a whiteboard, the same
    dice: cleanDice(p.dice), // a /roll result
    rp: rp && gate.ok && gate.sec && (permsIn(authAt(srv, id, when), m.s, null, when) & P.MANAGE_ROLES) ? rp : null, // a role picker message: only from someone with Manage roles at that row
  };
  const card = cardOf(x); // an app draws one card and nothing of the others
  for (const k of CARDS) if (x[k] && (k === card || (k === "poll" && card === "evt"))) m[k] = x[k];
  const fw = cleanFw(p.fw); // forwarded: from where, as its sender's app says
  if (fw) m.fw = fw;
  if (vof.length) m.vof = vof;
  m.exp0 = m.exp; // before "seen" shortened it
  return m;
}
// a message that the apps draw as a card (a poll, a checklist, a dice roll…): the card's words are its text. The ones that came with
// it are for older apps, nobody sees them. Nor an address that only its GIF is shown of
function cardWords(srv, m) {
  const t = m.rp ? rpText(rpView(srv, m.rp)) : cardText(m, m.clItems) ?? (gifOnly(m) ? "[GIF]" : null);
  if (t != null) m.t = t;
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
  const all = [], byId = new Map(), pendingFx = new Map(), pins = new Map(), gone = new Set(), seenBy = new Map(), openBy = new Map(), iss = {}, votes = new Map(), checks = new Map(), threads = new Map();
  const cut = ch.clearTo || 0, cleared = (x) => /^\d{1,18}$/.test(String(x ?? "")) && Number(x) <= cut;
  const one = (ev) => {
    const p = ev.p, gate = ev.gate || LEGACY_GATE;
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
      if (gate.ok && gate.sec) { // a bot's folded messages, and too soon for the slowmode: every app leaves it out
        const at = Date.parse(ev.at);
        m.botOff = gate.bot || botOver(authAt(srv, Number(ev.id)), all, m.id, at, m.s);
        if (slowSoon(authAt(srv, Number(ev.id), at || Date.now()), all, m.id, at, m.s, ch.id)) return;
      }
      if (m.lat > nowSrv() && !(srv.laterNow && srv.laterNow.has(m.id))) { // send later: not due yet (laterNow: laterDue found it due)
        if (m.s !== srv.me) { laterSaw(srv, ch, m, ev.at); return; } // others': as if it weren't there
        m.sched = true; // mine: shown with scheduled_for
      }
      let i = all.length;
      while (i > 0 && all[i - 1].at > m.at) i--;
      all.splice(i, 0, m);
      byId.set(m.id, m);
      const fx = pendingFx.get(m.id);
      if (fx) { pendingFx.delete(m.id); for (const f of fx) applyFx(m, f); }
    } else if (ev.kind === "vote") {
      const m = byId.get(String(p.ref));
      if (!m || m.poll) addVote(votes, ev, m && m.poll); // poll votes, counted below
    } else if (ev.kind === "issue" || ev.kind === "issue-archive") {
      const rid = Number(ev.id); // issue mode: kept, judged against its message below
      issKeep(iss, p, rid, ev.at, gate, (chanOf(authAt(srv, rid), ch.id) || {}).issueTriage === "everyone");
    } else if (ev.kind === "thread") { // a forum or media channel shows the messages that a thread hangs off
      const x = threadStart(p);
      if (x && !threads.has(x.id)) threads.set(x.id, x.ref);
    } else if (ev.kind === "check") { // checklists: kept per message, judged against it below (clState)
      const f = {};
      govFx(f, gate, p);
      const e = clEvent(p, ev.id, ev.at, f);
      if (e) { const l = checks.get(e.ref) || []; clKeep(l, e); checks.set(e.ref, l); }
    } else if (ev.kind === "pin") {
      const ref = String(p.ref || "");
      if (!ref) return;
      if (p.on === false) pins.delete(ref); else pins.set(ref, cleanPin(p, ev.at));
    } else if (ev.kind === "edit" || ev.kind === "del" || ev.kind === "react") {
      if (ev.kind === "edit" && gate.ok && panicLinkNo(authAt(srv, Number(ev.id), Date.parse(ev.at) || Date.now()), String(p.s || ""), ch.id, p)) return; // (the panic button: no link edited in)
      const f = {
        k: ev.kind, s: String(p.s || ""), n: clean(p.n, 30) || "someone", at: ev.at, rid: ev.id,
        t: typeof p.t === "string" && p.t.trim() ? p.t.slice(0, textLimit(gate)) : null, gt: p.gt === true,
        e: oneEmoji(p.e), on: p.on !== false,
      };
      govFx(f, gate, p);
      const ref = String(p.ref || "");
      const target = byId.get(ref);
      if (target) applyFx(target, f);
      else { const list = pendingFx.get(ref) || []; waitIn(list, f, 100); pendingFx.set(ref, list); }
    }
  };
  for (const ev of events) { try { one(ev); } catch (e) { leftOut(ev.id, e); } }
  // view-once messages: gone once seen (see voDue), else their "seen by" and how long they have left
  for (let i = all.length - 1; i >= 0; i--) {
    const m = all[i];
    if (!m.vo) continue;
    m.seenBy = (m.vof ? openBy : seenBy).get(m.id) || new Map(); // a view-once attachment: who opened it
    const due = voDue(srv, ch, m, m.seenBy);
    if (due && (!m.exp || due < m.exp)) m.exp = due;
    if (expired(m.exp)) { all.splice(i, 1); byId.delete(m.id); }
  }
  // what is left out only now: a bot's folded messages, and what no post of a forum or media channel shows
  const posts = postsOnly(srv.g, ch.id) && new Set(threads.values());
  const msgs = all.filter((m) => !m.botOff && !(posts && (!posts.has(m.id) || mediaNo(srv.g, ch.id, m.files))));
  if (msgs.length < all.length) { byId.clear(); for (const m of msgs) byId.set(m.id, m); }
  for (const m of msgs) if (m.poll) m.pollRes = pollTally(m.poll, votes.get(m.id), srv.me, srv.g.roster);
  for (const m of msgs) if (m.cl) m.clItems = clState(m, m.cl, checks.get(m.id) || []); // checklists: the items as they are now
  const on = issueOn(srv, ch); // issue mode: {status, archived} on every message (m.iss also when it is off: hive_issues)
  for (const m of msgs) { m.iss = issueState(m, iss); if (on) m.issue = { status: m.iss.status, archived: m.iss.archived }; }
  for (const m of msgs) cardWords(srv, m);
  return { msgs, byId, pins };
}

export function snippet(m, max) {
  let t = (m.t || "").replace(/\s+/g, " ").trim();
  if (!t && m.files.length) t = m.files.length === 1 ? "[attachment: " + m.files[0].name + "]" : `[${m.files.length} attachments]`;
  if (!t && m.vof) t = "[" + vofText(m.vof) + "]";
  return t.length > max ? t.slice(0, max) + "…" : t;
}
// the ids among these (a view-once message's seen or opened list), without its sender
const whoSaw = (m) => [...(m.seenBy || new Map()).keys()].filter((u) => u !== m.s);
// Where a forward is from. When that is a channel here that Claude may read: what the channel is called now, and the original's author
// and time where it is loaded. Anything else is only what its sender's app wrote into it, nothing proves that
function fwView(srv, m, byId) {
  const f = m.fw, c = f.cid && srv.channels.get(f.cid), here = !!c && mayRead(srv, c), o = here && f.cid === m.ch && !f.tid && f.id && byId && byId.get(f.id), at = Date.parse(o ? o.at : f.at);
  const from = (here ? srv.dm : f.dm) ? { direct_message: true } : { channel: "#" + (here ? c.name : f.ch), ...(f.tn && (f.tid || !here) ? { thread: f.tn } : {}) };
  return { ...from, author: o ? nameSaid(o.n, o.s) : nameSaid(f.n), ...(o ? { author_id: o.s.slice(0, 40) } : {}), ...(at ? { time: isoOf(at) } : {}), ...(f.lost ? { attachments_lost: f.lost } : {}) };
}
export function fmtMsg(srv, m, { byId, pins, channel } = {}) {
  const o = { id: m.id, time: m.at };
  if (channel) o.channel = "#" + channel.name;
  o.author = nameSaid(m.n, m.s); // the name the server knows for author_id (signed messages)
  // what the message itself says, when that is somebody else's name here. Any other name isn't worth it: no app shows it
  if (m.cn && m.cn !== m.n && [...srv.g.roster.values()].some((r) => r.uid !== m.s && r.name === m.cn)) o.claimed_name = m.cn;
  const nick = m.v && srv.g.nicks.get(m.s);
  if (nick && nick !== m.n) o.nickname = nick; // the name that people see in this server
  o.author_id = m.s.slice(0, 40); // (longer: no Hive's, and nobody sees it)
  if (m.out) o.not_a_member = true; // signed, but by someone who isn't in this server (an open channel takes anyone's rows)
  if (m.s === srv.me) o.mine = true;
  if ((srv.g.roster.get(m.s) || {}).bot) o.author_bot = true; // its roster entry says bot: true (an MCP server or another bot)
  o.verified = !!m.v; // signed, and the signature checks out: author_id is really who sent it
  // the server's owner or an Administrator, as of now; only for signed messages in an owned server (in an unowned
  // one everybody has every permission, so nobody is marked)
  if (m.v && srv.g.secured && m.s && (permsIn(srv.g, m.s) & P.ADMIN)) o.author_admin = true;
  if (!m.v && m.sec) o.unverified = "unsigned (old app): in this owned server it can't be proven who sent it";
  if (m.fw) o.forwarded_from = fwView(srv, m, byId);
  o.text = m.t; // (of a card: its words, cardWords)
  if (m.re) {
    const r = byId && byId.get(m.re), id = /^\d{1,18}$/.test(m.re) ? { id: m.re } : {}; // (anything else is only words of its sender's)
    o.reply_to = r && !r.deleted ? { ...id, author: nameSaid(r.n, r.s), author_id: r.s, text: r.old ? "(an older message: what became of it since isn't loaded)" : snippet(r, 120), ...(r.s === srv.me ? { mine: true } : {}) } : { ...id, text: expired(m.rex) ? "(message disappeared)" : "(original not loaded or deleted)" };
  }
  if (m.sched) o.scheduled_for = new Date(m.lat).toISOString(); // send later: mine, posted already, shown to the others at that time (time is when it shows)
  if (m.exp) o.disappears_at = new Date(m.exp).toISOString(); // a disappearing message: gone for everyone then
  if (m.vof) { // view-once attachments: never fetched or shown here, only what they are and who opened them
    o.text = (m.t ? m.t + "\n" : "") + `[${vofText(m.vof)}: it can only be opened once, in the Hive app; not available here]`;
    o.view_once_attachment = { what: vofText(m.vof), count: m.vof.length, opened_by: whoSaw(m).map((u) => whoIs(srv, u)), opened_by_ids: whoSaw(m) };
  } else if (m.vo) { // view-once mode: gone once seen; who has seen it (besides the sender)
    o.view_once = true;
    o.seen_by = whoSaw(m).map((u) => whoIs(srv, u));
    o.seen_by_ids = whoSaw(m);
  }
  if (m.edited) o.edited = true;
  if (m.gt) o.greentext = true; // the sender has greentext on: their lines starting with ">" are 4chan-style greentext, not quotes
  if (m.reacts.size) o.reactions = [...m.reacts].map(([e, who]) => ({ emoji: e, count: who.size, by: [...who].map(([u, n]) => nameSaid((srv.g.roster.get(u) || {}).name || n, u)), by_ids: [...who.keys()], ...(who.has(srv.me) ? { mine: true } : {}) }));
  if (m.files.length) o.attachments = m.files.map((f, i) => ({ index: i, name: f.name, type: fileType(f), size: f.size, ...(f.w ? { width: f.w, height: f.h } : {}) }));
  if (pins && pins.has(m.id)) o.pinned = true;
  if (m.dice) o.dice = m.dice; // a /roll result: {spec, sides, rolls, mod, total} (the text says the same)
  if (m.evt) o.event = { title: m.evt.t, starts_at: new Date(m.evt.at).toISOString(), ...(m.evt.end ? { ends_at: new Date(m.evt.end).toISOString() } : {}), ...(m.evt.w ? { where: m.evt.w } : {}), ...(m.evt.d ? { description: m.evt.d } : {}) };
  if (m.game) o.game = { name: m.game.g, title: m.game.t, plugin: m.game.p };
  if (m.poll && m.pollRes) o.poll = pollOut(m.poll, m.pollRes); // a poll: answers with counts (and who, unless it's anonymous)
  if (m.rp) o.role_picker = rpView(srv, m.rp); // a role picker message: the groups as they are now
  if (m.cl && m.clItems) o.checklist = clView(srv, m.cl, m.clItems); // a checklist: the items as they are now
  if (m.pre) o.before_encryption = true; // sent while the channel was open: stored as plain text
  if (m.issue) o.issue = m.issue; // issue mode: {status: "open"|"doing"|"done"|"wontfix"|null (not an issue), archived}
  return o;
}

// send later: messages of others this process has seen held back, so hive_wait_for_messages can hand them out when
// they are due (srv.later: id -> {room, chId, at, created}); at most 500
function laterSaw(srv, ch, m, created) {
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
    if (!c || !mayRead(srv, c)) continue;
    const rows = await rest(ctx, `room=eq.${c.room}&${ROW}&created_at=gte.${ts(x.created)}&order=created_at.asc,id.asc&limit=1000`, { signal });
    const evs = [];
    for (const r of rows) { const ev = await decodeRow(srv, c, r); if (ev && !ev.locked) evs.push(ev); }
    // due by the clock it was checked with: the read's Date header may move the clock correction back a little
    srv.laterNow = new Set([id]);
    let b;
    try { b = buildChannel(srv, c, (await gateEvents(srv, evs)).sort(byTime)); }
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
  const list = (await gateEvents(srv, [...events.values()])).sort(byTime);
  return { events: list, more, latest, lockedRows };
}

// ---- a few new rows, or one message: what the apps make of them depends on what came before (a slowmode) and after (an edit, a delete)
async function eventsOf(srv, ch, rows) {
  const out = [];
  for (const r of rows) { try { const ev = await decodeRow(srv, ch, r); if (ev && !ev.locked) out.push(ev); } catch (e) { leftOut(r.id, e); } }
  return out;
}
// a channel's rows from the time `from` (ms) on, oldest first: out of what the subscription brought when nothing is missing there, else
// one read of the newest 200
async function rowsSince(ctx, srv, ch, from, signal) {
  const f = srv.feed, k = tsNorm(new Date(from).toISOString());
  if (f && feedCovers(f, k)) return feedAfter(f, f.cover > f.trimmed ? f.cover : f.trimmed, ch.room).map((x) => x.row);
  return (await rest(ctx, `room=eq.${ch.room}&${ROW}&created_at=gte.${ts(k)}&order=created_at.desc,id.desc&limit=200`, { signal })).reverse();
}
// the rows before these that a slowmode (or a bot's rate) counts from: three times as long, as a message that was held back holds back nobody
async function rowsBefore(ctx, srv, ch, evs, signal) {
  let from = Infinity;
  for (const ev of evs) if (ev.kind === "msg" && ev.gate.ok && ev.gate.sec) {
    const at = Date.parse(ev.at), a = authAt(srv, Number(ev.id), at), s = String(ev.p.s);
    const sec = Math.max(slowFor(a, s, ch.id, false), a.botCfg && a.botCfg.has(s) ? 60 : 0);
    if (sec) from = Math.min(from, at - 3000 * sec);
  }
  return from < Infinity ? rowsSince(ctx, srv, ch, from, signal) : [];
}
// events of a channel (decodeRow's, of every kind, some or all of what is new) -> buildChannel's answer
export async function buildNew(ctx, srv, ch, evs, signal) {
  const list = await gateEvents(srv, evs), have = new Set(evs.map((e) => e.id));
  const old = await gateEvents(srv, (await eventsOf(srv, ch, await rowsBefore(ctx, srv, ch, list, signal))).filter((e) => !have.has(e.id)));
  return buildChannel(srv, ch, [...old, ...list].sort(byTime));
}
// how long the slowmode of ch still holds back a message of this MCP server (ms): sent sooner, every app would leave it out. What it sent
// itself it knows (srv.sentAt: channel id -> when); right after a start it looks once
export async function slowLeft(ctx, srv, ch, signal) {
  const sl = slowFor(srv.g, srv.me, ch.id, false) * 1000;
  if (!sl) return 0;
  let last = srv.sentAt.get(ch.id) || 0;
  if (!last && Date.now() - srv.madeAt < sl) {
    const b = buildChannel(srv, ch, (await gateEvents(srv, await eventsOf(srv, ch, await rowsSince(ctx, srv, ch, nowSrv() - sl, signal)))).sort(byTime));
    last = Math.max(0, ...b.msgs.filter((m) => m.s === srv.me && !m.sched).map((m) => Date.parse(m.at)));
  }
  return Math.max(0, last + sl - SLOW_GRACE + 500 - nowSrv());
}
const msgId = (id) => (/^\d+$/.test(String(id ?? "").trim()) ? String(id).trim() : fail(`"${id}" is not a message id. Ids are numbers, as returned by hive_read.`));
// row, which should be message id: the message by itself, or why it isn't one
async function msgOf(srv, ch, id, row) {
  const ev = row && (await decodeRow(srv, ch, row));
  if (ev && ev.locked) fail(`Message ${id} in #${ch.name} is sealed with a key this MCP server doesn't have (a newer server key, or the private channel's own key).`);
  if (!ev || ev.kind !== "msg") fail(`No message ${id} in #${ch.name}.`);
  ev.gate = await gateRow(srv, ev.row, ev.p, ch.id);
  if (!ev.gate || ev.gate.bot) {
    const v = await verifyRow(srv, ev.row, ev.p);
    if (!v.ok && v.why === "unsigned" && authAt(srv, Number(ev.id)).secured) fail(`Message ${id} in #${ch.name} isn't signed (an old version of Hive or of this MCP server sent it), so it doesn't count in this owned server.`);
    fail(`No message ${id} in #${ch.name} (or its sender wasn't allowed to post it, so the app doesn't show it).`);
  }
  let m = null;
  try { m = toMsg(srv, ch, ev); } catch (e) { leftOut(ev.id, e); }
  if (!m) fail(`Message ${id} in #${ch.name} is empty, or something the app doesn't show.`);
  if (m.lat > nowSrv() && m.s !== srv.me) fail(`No message ${id} in #${ch.name}.`); // send later: not there yet for anyone but its sender
  if (expired(m.exp)) fail(`Message ${id} in #${ch.name} has disappeared (it was a disappearing message).`);
  if (Number(m.id) <= (ch.clearTo || 0)) fail(`Message ${id} in #${ch.name} is gone: a moderator cleared the channel.`);
  cardWords(srv, m);
  return m;
}
export async function fetchMessage(ctx, srv, ch, id, signal) {
  id = msgId(id);
  const held = srv.feed && srv.feed.rows.get(id); // a row a Realtime event already brought: no request
  const rows = held && held.row.room === ch.room ? [held.row] : await rest(ctx, `id=eq.${id}&room=eq.${ch.room}&${ROW}`, { signal });
  return msgOf(srv, ch, id, rows[0]);
}
// message id as the apps show it now: with the rows after it in its channel, `max` of them. old: true when there are more, so nobody can say
// here what became of it since. Its words (a reply's line, an attachment) are only handed out through this one
export async function messageNow(ctx, srv, ch, id, signal, max = 300) {
  id = msgId(id);
  const f = srv.feed, held = f && f.rows.get(id), all = !!held && held.row.room === ch.room && feedCovers(f, held.key);
  const rows = all ? [held.row, ...feedAfter(f, held.key, ch.room).map((x) => x.row)]
    : await rest(ctx, `room=eq.${ch.room}&id=gte.${id}&${ROW}&order=id.asc&limit=${max + 1}`, { signal });
  await msgOf(srv, ch, id, String((rows[0] || {}).id) === id ? rows[0] : null); // (or it says why not)
  const m = (await buildNew(ctx, srv, ch, await eventsOf(srv, ch, rows), signal)).byId.get(id);
  if (!m || m.deleted) fail(`Message ${id} in #${ch.name} was deleted, or isn't one the app shows.`);
  return !all && rows.length > max ? { ...m, old: true } : m;
}
export function checkOwn(srv, m, what) {
  if (ownMsg(srv, m)) return;
  if (!m.v && srv.g.secured && (m.s === srv.lme || m.ls === srv.lme || m.s === srv.me))
    fail(`Message ${m.id} was sent before this MCP server signed its messages. The server has an owner now, so unsigned messages can't be ${what} anymore.`);
  fail(`Message ${m.id} was sent by ${m.n}, not by you; only your own messages can be ${what}.`);
}

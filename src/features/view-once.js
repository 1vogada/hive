import { UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { dbRpc } from "../core/transport.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmtIn } from "../kit/when.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { gated, withWrite } from "../protected/keys.js";
import { openServerSettings, renderServerSettings, SD, srvCard, srvSwitch } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { isBotUid } from "../server/ai-modes.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { fmtTime, patchMessage } from "../render/message.js";
import { sendEvent } from "../chat/actions.js";
import { curThread } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { canManageServer, refreshDelivery } from "../chat/delivery.js";
import { expTrack, fmtTtl, goneSet, hiveSweep, nowSrv } from "./disappearing.js";
import { vofLine } from "./view-once-files.js";

// ---------- view-once mode ("disappear after seen") ----------
// A server setting (Manage server, signed, audit-logged; older apps ignore it):
//   {k:"server-setting", key:"viewonce", value:"on"|"off", grace: seconds (VO_GRACE), max: seconds (VO_MAX)}
// latest wins (s.vo); s.voLog keeps every change with its settings row id, so a message is view-once when
// the mode was on AS OF ITS ROW (voAt), whatever the sender's app knew. Turning it off changes new messages
// only: what was sent while it was on keeps its rules, and nothing that disappeared comes back.
// Who has to see a message (voNeed): every member in the roster (not left, kicked, banned or replaced by a
// rekey) who joined before the message and can see its channel (View channel, private channels), other
// than the sender, judged now. Needs at least one such member; otherwise only the fallback applies.
// Seen: a signed row {k:"seen", ids: [message row ids, at most 200], exp} in the channel's (or thread's) room,
// one per batch: scanReads queues messages from others that were on screen in a visible, focused tab, and
// voSeenFlush sends them 2.5 s after the first one (the MCP server sends one for what hive_read returns). Its
// time is the row's created_at (the database's clock); exp = the latest expiry of the messages it names, so
// the database sweeps it with them. Only signed seen rows count, only for messages with a lower row id.
// When it disappears (voCheck, m.exp; exp0 = the expiry it arrived with):
//   for everyone   `grace` after the last needed member saw it ("Seen by everyone · disappears in 30 s")
//   for a viewer   `grace` after I saw someone else's message, from my screens (all my devices: my seen row
//                  is in the database), even while others still haven't seen it
//   at the latest  `max` after it was sent: every message gets exp = send time + max (outExp; receivers also
//                  apply created_at + max, rowExp), the disappearing-messages path (expires_at, hive_sweep).
//                  Channel timers and the composer's ⏱ still apply: the earliest wins.
// Edits, reactions, pins, threads, saved entries, the inbox, search hits and reply lines go with it (expPurge).
// Saving and forwarding are off for view-once messages. Read receipts are forced to "read" (receiptsMode).
// The database (setup-viewonce.sql): once everyone has seen it, the sender's app and the last viewer's app ask
// hive_expire_early(ids, until) (protected servers: hive_expire_early_p with the write token) to move the
// expires_at of the message, its edit/reaction rows, the seen rows that only named finished messages and a
// thread under it EARLIER, to `until`; a sweep right after that deletes them. Without the SQL (VO.sql false)
// they are hidden on time and deleted at the fallback time; admins get a one-time note.
const VO_GRACE = [10, 30, 60, 300];   // disappear this long after everyone saw it
const VO_MAX = [86400, 604800];       // at the latest: 1 day, 7 days
const VO_MAX_DEMO = 60;               // demo mode only: 1 minute, for trying the fallback out
const VO_SEEN_WAIT = 2500;            // a seen row per channel/thread at most this often
export const VO_DEF = { grace: 30, max: 86400 };
const voMaxOk = (v) => VO_MAX.includes(v) || (DEMO && v === VO_MAX_DEMO);
export const voNorm = (m) => ({ grace: VO_GRACE.includes(m.grace) ? m.grace : VO_DEF.grace, max: voMaxOk(m.max) ? m.max : VO_DEF.max });
// sql: null not known yet, true there, false missing. asked: "server|message id" (or "server|r<seen row id>")
// already handed to hive_expire_early; due: their time. q: server id -> Map(until -> Set(row ids)).
// seenSent: "server|message id" I queued a seen row for; sq: box -> the batch being collected
const VO = { sql: null, noted: false, asked: new Set(), due: new Map(), q: new Map(), timer: 0, seenSent: new Set(), sq: new Map() };

// --- the setting
export function voSet(s, value, m) {
  s.vo = value === "on" ? voNorm(m) : null;
  (s.voLog ||= []).push({ id: s.metaApplied || 0, cfg: s.vo });
  if (s.ready) refreshDelivery();
}
export function voAt(s, rowId) {
  let cfg = null;
  for (const e of s.voLog || []) { if (e.id < rowId) cfg = e.cfg; else break; }
  return cfg;
}
export const voEver = (s) => !!(s.voLog && s.voLog.some((e) => e.cfg)); // was it ever on (messages of that time may be loaded)

// --- who has to see it, who has, when it goes
function voNeed(s, m, chId) {
  const g = s.g, out = [];
  if (!g) return out;
  for (const r of g.roster.values()) {
    if (r.left || r.uid === m.s || (m.ls && r.uid === m.ls) || g.bans.has(r.uid) || g.moved.has(r.uid)) continue;
    if (r.joinedId && r.joinedId > Number(m.id)) continue; // joined after it was sent
    if (!canSee(s, chId, r.uid)) continue;                  // private channel: only who has access
    if (m.vf && isBotUid(s, r.uid)) continue;               // a view-once attachment: bots can't open it (view-once attachments)
    out.push(r.uid);
  }
  return out;
}
export const voSeenBy = (box, id, uid) => !!(box.seenBy && box.seenBy.get(id) && box.seenBy.get(id).has(uid));
// {by: uid -> seen at (ms), need: [uid], all: when the last needed one saw it (0/null: not everyone), mine}
export function voState(s, box, m) {
  const seen = m.vf ? box.openBy : box.seenBy; // a view-once attachment: who has opened it (view-once attachments)
  const by = (seen && seen.get(m.id)) || new Map(), need = voNeed(s, m, m.vch);
  let all = need.length ? 0 : null;
  for (const u of need) { const at = by.get(u); if (!at) { all = null; break; } if (at > all) all = at; }
  return { by, need, all, mine: m.s !== s.me ? by.get(s.me) || 0 : 0 };
}
// m.exp from what is known now; true when its "seen" line changed (redraw). Asks the database once.
export function voCheck(s, box, m) {
  if (!m.vo || m.local || !m.vch) return false;
  const st = voState(s, box, m), gr = m.vo.grace * 1000;
  let due = st.all ? st.all + gr : 0;
  if (st.mine && !m.vf && (!due || st.mine + gr < due)) due = st.mine + gr; // gone from my screens after I saw it (an opened view-once attachment stays as "Opened")
  const x = due && (!m.exp0 || due < m.exp0) ? due : m.exp0 || 0;
  if (x !== m.exp) { m.exp = x; expTrack(x); }
  // the sender's app and the app of whoever completed it bring the rows' expiry forward
  if (st.all && (m.s === s.me || st.all === st.by.get(s.me)) && !VO.asked.has(s.id + "|" + m.id)) voAsk(s, box, m, st.all + gr);
  const sig = [...st.by.keys()].sort().join() + "|" + st.need.length + "|" + x;
  if (sig === m.voSig) return false;
  m.voSig = sig;
  return true;
}
export function voArrived(s, box, id, t, draw) {
  const m = box.byId.get(id);
  if (m && m.vo && voCheck(s, box, m) && draw) voRedraw(s, box, t, [m]);
}
// list: the messages whose "seen" line or time left changed. A few: only their rows (patchMessage), when that is
// enough; else (or no list) the whole log as before
export function voRedraw(s, box, t, list = null) {
  if (t) { if (curThread() === t) scheduleThreadRender(); return; }
  if (S.current !== s.id || !s.current || s.msgs.get(s.current) !== box) return;
  if (!list || list.length > 8 || !list.every((m) => patchMessage(s, s.current, m, "vo"))) scheduleRender();
}
// roster or access changed: everything loaded again
export function voRecheck(s) {
  if (!voEver(s) && !s.vofAny) return; // (vofAny: view-once attachments loaded)
  const each = (box, t) => { let ch = false; for (const m of box.rows) if (m.vo && voCheck(s, box, m)) ch = true; if (ch) voRedraw(s, box, t); };
  for (const box of s.msgs.values()) each(box, null);
  if (s.thr) for (const t of s.thr.byId.values()) each(t.box, t);
}

// --- seen rows: in (any member's, signed) and out (mine, batched)
export function voSeenRow(s, box, row, p, t) {
  const uid = String(p.s || ""), at = Date.parse(row.created_at), rid = Number(row.id);
  if (!UID_RE.test(uid) || !at || !Array.isArray(p.ids)) return;
  const ids = [];
  for (const x of p.ids.slice(0, 200)) { const id = String(x); if (/^\d{1,18}$/.test(id) && Number(id) < rid && !ids.includes(id)) ids.push(id); }
  if (!ids.length) return;
  box.seenBy ||= new Map(); box.seenRows ||= new Map(); box.openBy ||= new Map();
  box.seenRows.set(String(rid), ids);
  const into = p.o === 1 ? box.openBy : box.seenBy; // o: 1: opened a view-once attachment (view-once attachments)
  const redraw = [];
  for (const id of ids) {
    let by = into.get(id);
    if (!by) into.set(id, (by = new Map()));
    if (!(by.get(uid) <= at)) by.set(uid, at); // the first time counts
    const m = box.byId.get(id);
    if (m && voCheck(s, box, m)) redraw.push(m);
  }
  if (redraw.length && !box.batch) voRedraw(s, box, t, redraw);
}
export function voSeenQueue(s, box, m, chId, t) {
  const key = s.id + "|" + m.id;
  if (VO.seenSent.has(key)) return;
  VO.seenSent.add(key);
  let q = VO.sq.get(box);
  if (!q) { q = { s, chId, t, ms: [], timer: 0 }; VO.sq.set(box, q); }
  q.ms.push(m);
  if (!q.timer) q.timer = setTimeout(() => voSeenFlush(box), VO_SEEN_WAIT);
}
async function voSeenFlush(box) {
  const q = VO.sq.get(box);
  VO.sq.delete(box);
  if (!q || S.servers.get(q.s.id) !== q.s) return;
  const ms = q.ms.filter((m) => box.byId.get(m.id) === m && !voSeenBy(box, m.id, q.s.me)).slice(-200);
  const exp = Math.max(0, ...ms.map((m) => m.exp0 || 0));
  if (!ms.length || !(exp > nowSrv() + 5000)) return;
  const body = { k: "seen", ids: ms.map((m) => Number(m.id)), exp };
  try { if (q.t) await sendThreadEvent(q.s, q.t, body); else await sendEvent(q.s, q.chId, body); }
  catch (e) { console.warn("couldn't send the seen row:", (e && e.message) || e); for (const m of ms) VO.seenSent.delete(q.s.id + "|" + m.id); }
}

// --- the database: bring the expiry of finished messages forward (setup-viewonce.sql)
function voAsk(s, box, m, until) {
  const key = s.id + "|" + m.id;
  VO.asked.add(key); VO.due.set(key, until);
  if (VO.sql === false || !/^\d+$/.test(m.id)) return;
  const ids = [m.id, ...(m.fxRows || [])];
  const pin = box.pins && box.pins.get(m.id);
  if (pin && pin.rid) ids.push(pin.rid); // its pin row
  const t = !m.th && s.thr && s.thr.byRef ? s.thr.byRef.get(m.id) : null; // a thread under it goes with it
  if (t && t.startRow) ids.push(t.startRow);
  if (t && t.box) {
    for (const r of t.box.rows) if (!r.local) ids.push(r.id, ...(r.fxRows || []));
    if (t.box.seenRows) ids.push(...t.box.seenRows.keys());
  }
  voQueue(s, ids, until);
  // seen rows whose messages are all finished (or gone) go too, with the last of them
  const gone = goneSet(s);
  if (box.seenRows) for (const [rid, list] of box.seenRows) {
    if (VO.asked.has(s.id + "|r" + rid)) continue;
    let last = 0, ok = true;
    for (const id of list) { const d = VO.due.get(s.id + "|" + id); if (d) last = Math.max(last, d); else if (!gone.has(id)) { ok = false; break; } }
    if (ok) { VO.asked.add(s.id + "|r" + rid); voQueue(s, [rid], last || until); }
  }
}
function voQueue(s, ids, until) {
  let q = VO.q.get(s.id);
  if (!q) VO.q.set(s.id, (q = new Map()));
  const k = Math.ceil(Math.max(until, nowSrv() + 2000) / 1000) * 1000; // close times share a call
  if (!q.has(k)) q.set(k, new Set());
  for (const id of ids) if (/^\d{1,18}$/.test(String(id))) q.get(k).add(Number(id));
  clearTimeout(VO.timer);
  VO.timer = setTimeout(voFlush, 800);
}
async function voFlush() {
  const all = [...VO.q];
  VO.q.clear();
  const sweeps = new Set();
  for (const [sid, q] of all) {
    const s = S.servers.get(sid);
    if (!s) continue;
    for (const [until, set] of q) {
      const ids = [...set];
      for (let i = 0; i < ids.length; i += 200) {
        try { await voRpc(s, ids.slice(i, i + 200), Math.max(until, nowSrv() + 1500)); VO.sql = true; sweeps.add(until); }
        catch (e) { if (voMissing(e)) { voNoSql(); return; } console.warn("hive_expire_early:", (e && e.message) || e); }
      }
    }
  }
  // the rows are due now or soon: delete them then instead of at the next 10-minute sweep
  for (const at of sweeps) setTimeout(() => hiveSweep(true), Math.max(0, at - nowSrv()) + 2500);
}
function voRpc(s, ids, until) {
  const args = { p_ids: ids, p_until: new Date(until).toISOString() };
  if (gated(s)) return withWrite(s, (tok) => dbRpc("hive_expire_early_p", { p_server: s.pid, p_token: tok, ...args }));
  return dbRpc("hive_expire_early", args);
}
const voMissing = (e) => !!e && (["PGRST202", "42883"].includes(e.code) || /could not find the function|hive_expire_early/i.test(e.message || ""));
export const demoVoMissing = () => DEMO && !!store.get("hive-demo-novo"); // demo: act as if setup-viewonce.sql wasn't run
function voNoSql() {
  if (VO.sql !== false) console.warn("setup-viewonce.sql isn't run: seen view-once messages are hidden, but only deleted from the database at their fallback time");
  VO.sql = false;
  voNote();
}
// once per browser, to people who can do something about it (managers of the open server)
export function voNote() {
  if (VO.noted || VO.sql !== false) return;
  const s = cur();
  if (!s || !s.g || (s.g.secured && !iCan(s, P.MANAGE_SERVER))) return;
  VO.noted = true;
  if (store.get("hive-vo-note")) return;
  store.set("hive-vo-note", "1");
  toast("Run setup-viewonce.sql so seen view-once messages are deleted from the database right away. Until then they are hidden, and deleted at their fallback time.");
}

// --- drawing: "👁 Seen by …" under a view-once message, with a countdown (the ticker below)
export function voLine(s, box, m) {
  if (m.vf) return vofLine(s, box, m); // (view-once attachments)
  const st = voState(s, box, m), mine = m.s === s.me, nm = (u) => (u === s.me ? "you" : nameOf(s, u));
  const seen = st.need.filter((u) => st.by.has(u)), wait = st.need.filter((u) => !st.by.has(u));
  const list = (l) => (l.length <= 3 ? l.map(nm).join(", ") : `${l.length} people`);
  let text;
  if (st.all) text = "Seen by everyone · disappears in ";
  else if (!mine && st.mine) text = "You saw it · disappears for you in ";
  else if (!st.need.length) text = "View-once · nobody else can see it yet · disappears in ";
  else if (seen.length) text = `Seen by ${list(seen)} · waiting for ${list(wait)} · gone at the latest in `;
  else text = mine ? "Not seen yet · gone at the latest in " : "View-once · disappears after it's seen · at the latest in ";
  const left = mkEl("span", { class: "vo-left" });
  left.dataset.exp = String(m.exp || 0);
  const el = mkEl("div", { class: "vostat" + (st.all || st.mine ? " due" : "") }, mkEl("span", { class: "vo-ico", ico: "eye" }), mkEl("span", { text: " " + text }), left);
  const when = (u) => nm(u) + " " + fmtTime(new Date(st.by.get(u) - CLOCK.off));
  el.title = [`View-once: gone ${fmtTtl(m.vo.grace)} after everyone who can see this channel has seen it, at the latest ${fmtTtl(m.vo.max)} after it was sent.`,
    seen.length && "Seen by " + seen.map(when).join(", "), wait.length && "Not seen yet by " + wait.map(nm).join(", ")].filter(Boolean).join("\n");
  voLeftText(left);
  return el;
}
export function voLeftText(el, now = nowSrv()) {
  const x = Number(el.dataset.exp), txt = x ? fmtIn(x - now) : "";
  if (el.textContent !== txt) el.textContent = txt;
  const msg = el.closest(".msg");
  if (msg) msg.classList.toggle("vo-fading", !!x && x - now < 3000 && el.closest(".vostat.due") != null); // fades out over its last seconds
}
setInterval(() => { const now = nowSrv(); for (const el of document.querySelectorAll(".vo-left[data-exp]")) voLeftText(el, now); }, 1000);

// --- Server settings → View-once mode
export function srvViewOnce(s, el) {
  const vo = s.vo, manage = canManageServer(s, s.me), cfg = vo || VO_DEF;
  const opts = (list, v) => list.map((x) => mkEl("option", { value: String(x), text: fmtTtl(x), selected: x === v }));
  const tog = mkEl("input", { type: "checkbox", class: "us-switch", role: "switch", checked: !!vo, disabled: !manage }); // (settings regroup) a switch: it applies at once
  const grace = mkEl("select", { disabled: !manage, "aria-label": "Disappear after seen" }, opts(VO_GRACE, cfg.grace));
  const max = mkEl("select", { disabled: !manage, "aria-label": "At the latest after" }, opts([...(DEMO ? [VO_MAX_DEMO] : []), ...VO_MAX], cfg.max));
  // a toggle and two menus: the outcome as a toast; a refused change goes back to what it is
  const send = async (on) => {
    const ok = await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "viewonce", value: on ? "on" : "off", ...(on ? { grace: Number(grace.value), max: Number(max.value) } : {}) }),
      { done: on ? `View-once mode: messages disappear ${fmtTtl(Number(grace.value))} after everyone saw them` : "View-once mode is off for new messages", fail: "Not changed" });
    if (!ok && SD.s === s) renderServerSettings();
  };
  tog.onchange = () => send(tog.checked);
  grace.onchange = max.onchange = () => { if (s.vo) send(true); };
  const p = (text) => mkEl("p", { class: "muted", text });
  el.append(srvCard("Disappear after seen",
    srvSwitch(tog, "View-once mode", vo ? "On: new messages disappear once they've been seen." : "Off: messages stay."),
    mkEl("div", { class: "inv-opts" },
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Disappear after seen" }), grace),
      mkEl("label", { class: "srv-field" }, mkEl("span", { text: "At the latest after" }), max)),
    !manage && p("Only people who can manage the server can change this."),
    VO.sql === false && mkEl("p", { class: "warn-text", text: "setup-viewonce.sql isn't run in the database yet: seen messages are hidden on time, but their rows are only deleted at the fallback time." })));
  el.append(srvCard("How it works",
    p(`A message sent while this is on disappears for everyone ${fmtTtl(cfg.grace)} after every member who can see its channel has seen it (everyone in the server who isn't the sender, hasn't left or been removed, joined before it was sent and has access to that channel; in a private channel only the people with access). The sender sees "Seen by everyone · disappears in …" with a countdown.`),
    p(`Whoever has seen someone else's message also loses it from their own screens ${fmtTtl(cfg.grace)} after they saw it, on all their devices, even while others still haven't seen it. In a one-on-one server both happen at the same moment.`),
    p(`Seen means: the message was on the screen of a visible, focused Hive window (or Claude read it through the Hive MCP server). Messages that not everyone sees, for example because someone is away or uses an older Hive, still disappear ${fmtTtl(cfg.max)} after they were sent. Disappearing-message timers and the ⏱ button still apply; the earliest time wins.`),
    p("While this is on, read receipts are on for the whole server and can't be turned off: every member's Hive reports what they've seen, and every message shows who has seen it."),
    p("Edits, reactions, pins, threads and replies to it go with the message. Saving and forwarding are off for these messages. Nobody can prevent screenshots, photos of the screen or copied text."),
    p("Turning it off only changes new messages: what was sent while it was on still disappears after it's seen, and nothing that disappeared comes back."),
    p("In the database a disappeared message is deleted soon after (with setup-viewonce.sql and setup-disappearing.sql run), or at the latest at its fallback time.")));
}
menuAdd("server", "edit", { id: "viewonce", name: "View-once mode", short: "View once", icon: "eye", at: 64, make: ({ s }) => s.vo && { value: "On", run: () => openServerSettings(s, "viewonce") } });
if (DEMO) window.hiveVo = { VO, voAt, voNeed, voState, voCheck, voRecheck, voEver, voFlush, voSeenFlush, VO_GRACE, VO_MAX };

import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { expField, TTL_STEPS } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { dbRpc } from "../core/transport.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { iconGlyph, setIcon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { authAt, iCan } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { openChannelSettings } from "../channels/settings.js";
import { dispName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { cur, curChannel, renderSide } from "../render/render.js";
import { renderHead, scheduleRender } from "../render/log.js";
import { dropMessage, fmtDay, fmtTime } from "../render/message.js";
import { cancelCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { closeThread, renderThreadsBtn, scheduleThreadRender } from "../threads/panel.js";
import { cancelThreadCompose } from "../threads/composer.js";
import { cbAnchor } from "../composer/drawer.js";
import { laterBase, laterOf } from "./send-later.js";
import { voAt, voNote } from "./view-once.js";
import { vofMax } from "./view-once-files.js";
import { CMP } from "../chat/extras.js";
import { savedChanged, savedMsgs } from "../chat/saved.js";
import { renderInboxBadge } from "../chat/inbox.js";
import { clearCut } from "../channels/clear.js";
import { cancelSplitCompose, SP, splitChat, splitView } from "./split.js";

// ---------- disappearing messages ----------
// Two ways a message disappears:
//   channel timer   {k:"channel-settings", id, ttl: seconds} (0 = off; TTL_STEPS). Manage channels in an
//                   owned server; in a server nobody owns anyone may (signed), as long as the event
//                   carries only ttl. Every new message in the channel (and its threads) gets
//                   exp = send time + ttl. A "⏱" line in the channel's log says who changed it.
//   per message     the composer's ⏱ button (one message) or "/disappear 1h text": exp = now + that.
// exp (epoch ms, the database's clock) is part of the signed, sealed payload, so it can't be changed
// by anyone else, and every client enforces it: the message, its edits, reactions, pins and thread
// vanish from every view at exp, live (a timer) and after a reload (dropped on arrival). Receivers also
// apply the channel's timer as of the message's row (created_at + ttl), for messages from older apps.
// Events about a disappearing message (edit, del, react, pin, vote, thread start/rename/close) carry
// the same exp, never a later one: an edit can't extend it. A reply carries rex (when the message it
// answers disappears), so its "replying to" line can say "message disappeared" after a reload.
// The rows themselves: expires_at = exp (setup-disappearing.sql), deleted by hive_sweep(), which every
// open Hive calls on start and about every 10 minutes (once for all its tabs). Without that SQL the
// app sends without expires_at and only hides (DIS.sql = false; admins get a one-time note).
const TTL_DEMO = 10;                                    // demo mode only: 10 seconds, for trying it out
export const ttlOk = (v) => TTL_STEPS.includes(v) || (DEMO && v === TTL_DEMO);
const ttlChoices = () => [...(DEMO ? [TTL_DEMO] : []), ...TTL_STEPS.slice(1)]; // the composer's ⏱ menu
export function ttlMenuSteps(cur) { const l = [...TTL_STEPS, ...(DEMO ? [TTL_DEMO] : [])]; if (cur && !l.includes(cur)) l.push(cur); return l.sort((a, b) => a - b); }
export const EXP_MAX = 30 * 86400e3 + 5 * 60e3; // the database takes expiries up to 30 days ahead
const PER_MSG_MAX = 7 * 86400;          // /disappear: at most 7 days
export const nowSrv = () => Date.now() + CLOCK.off;
export const chanTtl = (s, chId) => (((s && s.g && chanOf(s.g, chId)) || {}).ttl) || 0;
export const goneSet = (s) => (s.goneIds ||= new Set()); // ids of messages that disappeared (this session)
export function fmtTtl(sec) {
  for (const [n, w] of [[604800, "week"], [86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]]) {
    if (sec >= n && sec % n === 0 && !(n === 604800 && sec === 604800)) { const k = sec / n; return k + " " + w + (k === 1 ? "" : "s"); }
  }
  return Math.round(sec) + " seconds";
}
export function fmtIn(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return sec + " s";
  const min = Math.ceil(sec / 60);
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60), mm = min % 60;
  if (h < 24) return h + " h" + (mm ? " " + mm + " min" : "");
  const d = Math.floor(h / 24), hh = h % 24;
  return d + (d === 1 ? " day" : " days") + (hh ? " " + hh + " h" : "");
}
function fmtLeftShort(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return sec < 60 ? sec + "s" : sec < 3600 ? Math.ceil(sec / 60) + "m" : sec < 86400 ? Math.round(sec / 3600) + "h" : Math.round(sec / 86400) + "d";
}

// --- the database part (setup-disappearing.sql); DIS.sql: null not known yet, true there, false missing
export const DIS = { sql: null, noted: false, next: { main: 0, thread: 0 } }; // next: the composers' ⏱ (seconds, one message)
const disMissing = (e) => !!e && (["PGRST202", "PGRST204", "42883", "42703"].includes(e.code)
  || /expires_at|hive_post2|hive_sweep|could not find the function|permission denied for (table|column)/i.test(e.message || ""));
export const demoDisMissing = () => DEMO && !!store.get("hive-demo-nodis"); // demo: act as if setup-disappearing.sql wasn't run
function disNoSql() {
  if (DIS.sql !== false) console.warn("setup-disappearing.sql isn't run: disappearing messages are hidden, but not deleted from the database");
  DIS.sql = false;
  disNote();
}
// once per browser, to people who can do something about it (admins of the open server)
function disNote() {
  if (DIS.noted || DIS.sql !== false) return;
  const s = cur();
  if (!s || !s.g || (s.g.secured && !iCan(s, P.MANAGE_SERVER) && !iCan(s, P.MANAGE_CHANNELS))) return;
  DIS.noted = true;
  if (store.get("hive-dis-note")) return;
  store.set("hive-dis-note", "1");
  toast("Run setup-disappearing.sql so expired messages are also deleted from the database. Until then they are only hidden.");
}
// one insert with expires_at = exp, again without it when the database doesn't know the column (or
// refuses that time): the expiry is in the payload anyway, so every app still hides it on time
export async function withExpiry(exp, insert) {
  if (exp == null || DIS.sql === false) return insert(null);
  try { const r = await insert(exp); DIS.sql = true; return r; }
  catch (e) {
    if (disMissing(e)) { disNoSql(); return insert(null); }
    if (e && e.hint === "hive-expiry") { console.warn("the database refused the expiry, sent without it:", e.message); return insert(null); }
    throw e;
  }
}
// demo stand-in for hive_sweep(): every demo row whose expires_at has passed
export function demoSweep() {
  const now = Date.now(), keys = [];
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith("hive-demo-rows-")) keys.push(k); } } catch {}
  for (const k of keys) {
    const all = store.json(k, []);
    const keep = all.filter((r) => !(r.expires_at && Date.parse(r.expires_at) < now));
    if (keep.length !== all.length) { n += all.length - keep.length; store.set(k, JSON.stringify(keep)); }
  }
  return { deleted: n, more: false };
}
// deletes expired rows (any server's: the function only ever removes rows whose own time is up).
// At most once per SWEEP_EVERY for all tabs of this browser; force: now.
const SWEEP_EVERY = DEMO ? 30e3 : 10 * 60e3, SWEEP_KEY = "hive-sweep-at";
export async function hiveSweep(force = false) {
  if (!force && DIS.sql === false) return 0; // not set up: don't ask again this session
  let last = 0;
  try { last = Number(localStorage.getItem(SWEEP_KEY)) || 0; } catch {}
  if (!force && Date.now() - last < SWEEP_EVERY - 2000) return 0;
  try { localStorage.setItem(SWEEP_KEY, String(Date.now())); } catch {}
  let total = 0;
  for (let i = 0; i < 10; i++) {
    let r;
    try { r = await dbRpc("hive_sweep", {}); }
    catch (e) { if (disMissing(e)) disNoSql(); else console.warn("hive_sweep:", e.message || e); return total; }
    DIS.sql = true;
    total += (r && r.deleted) || 0;
    if (!r || !r.more) break;
  }
  return total;
}
setTimeout(() => { hiveSweep(); setInterval(hiveSweep, SWEEP_EVERY); }, 4000);

// --- outgoing: the exp an event gets (sets or removes body.exp). msg: the earliest of a per-message exp
// (body.exp), the channel's timer and its thread's; anything about a message (ref): that message's;
// thread rename/close: the thread's. Never later than what it is about.
export function outExp(s, chId, t, body) {
  const k = body.k || "msg";
  let x = 0;
  const min = (v) => { if (v > 0 && (!x || v < x)) x = v; };
  const box = t ? t.box : boxFor(s, chId);
  if (k === "msg") {
    min(expField(body.exp));
    const ttl = chanTtl(s, chId), base = laterBase(body); // send later: timers count from its time
    if (ttl) min(base + ttl * 1000);
    if (s.vo) min(base + s.vo.max * 1000); // view-once mode: gone at the latest after its fallback time
    if (body.vo1) min(base + vofMax() * 1000); // a view-once attachment: at the latest after 7 days (view-once attachments)
  } else if (k === "seen" || k === "issue-archive") {
    min(expField(body.exp)); // view-once: the latest expiry of the messages it names (voSeenFlush); issue mode: the same for archived issues
  } else if (k === "thread-name" || k === "thread-state") {
    const t2 = s.thr && s.thr.byId.get(body.id);
    if (t2) min(t2.exp);
  } else if (body.ref != null) {
    const ref = box.byId.get(String(body.ref));
    if (ref) min(ref.exp);
  }
  if (t) min(t.exp);
  delete body.exp;
  if (x) {
    if (x <= nowSrv() + 1000) throw quietError("That message has disappeared");
    body.exp = x;
  }
  return body;
}
// a reply to a disappearing message: rex = when that one goes
export function replyExp(box, payload) { const o = box.byId.get(String(payload.re)); if (o && o.exp) payload.rex = o.exp; }
// re: {id, x}: has the message it points to disappeared?
export const replyGone = (s, re) => (re.x > 0 && re.x <= nowSrv()) || (!!s && goneSet(s).has(String(re.id)));

// --- incoming: when this row's event disappears (0: never). A message: also its channel's timer as of
// its row (so older apps' messages in a timed channel go too), and its thread's.
export function rowExp(s, row, p, chId, t) {
  let x = expField(p.exp);
  const min = (v) => { if (v > 0 && (!x || v < x)) x = v; };
  if ((p.k || "msg") === "msg") {
    const ttl = (chanOf(authAt(s, Number(row.id)), chId) || {}).ttl || 0, at = Math.max(Date.parse(row.created_at) || 0, laterOf(row, p)); // (send later: timers count from its time)
    if (ttl && at) min(at + ttl * 1000);
    const vo = voAt(s, Number(row.id)); // view-once mode as of the row: its fallback, also for older apps' messages
    if (vo && at) min(at + vo.max * 1000);
  }
  if (t) min(t.exp);
  return x;
}
// expired already, or about a message that has disappeared: drop it (remember a message's id)
export function expGoneOnArrival(s, id, kind, p, exp) {
  if (exp && exp <= nowSrv()) { if (kind === "msg") goneSet(s).add(id); return true; }
  return kind !== "msg" && p.ref != null && goneSet(s).has(String(p.ref));
}

// --- the timer: one setTimeout for the earliest exp anywhere; expPurge removes what is due
const EXPQ = { timer: 0, at: Infinity };
export function expTrack(at) {
  if (!(at > 0) || at >= EXPQ.at) return;
  EXPQ.at = at;
  clearTimeout(EXPQ.timer);
  EXPQ.timer = setTimeout(expPurge, Math.min(2 ** 31 - 1, Math.max(0, at - nowSrv()) + 30));
}
function expPurge() {
  EXPQ.at = Infinity; EXPQ.timer = 0;
  const now = nowSrv(), gone = [], changed = new Set(), more = new Set(); // more: changed by more than rows that went
  let next = Infinity;
  const later = (x) => { if (x > now && x < next) next = x; };
  for (const s of S.servers.values()) {
    const ids = goneSet(s);
    const sweepBox = (box, chId, t) => {
      for (let i = box.rows.length - 1; i >= 0; i--) {
        const m = box.rows[i];
        if (m.rex) { if (m.rex > now) later(m.rex); else if (!m.rexDone) { m.rexDone = true; changed.add(box); more.add(box); } }
        if (!m.exp) continue;
        if (m.exp > now) { later(m.exp); continue; }
        box.rows.splice(i, 1);
        box.byId.delete(m.id); box.pendingFx.delete(m.id);
        if (box.local && m.cn) box.local.delete(m.cn);
        ids.add(m.id);
        gone.push({ s, chId, t, id: m.id });
        changed.add(box);
      }
      for (const [ref, p] of box.pins) {
        if (ids.has(ref) || (p.exp && p.exp <= now)) { box.pins.delete(ref); changed.add(box); more.add(box); } else if (p.exp) later(p.exp);
      }
    };
    for (const [chId, box] of s.msgs) sweepBox(box, chId, null);
    if (s.thr) for (const t of s.thr.byId.values()) {
      if (!t.gone && ((t.exp && t.exp <= now) || (t.ref && ids.has(t.ref)))) {
        t.gone = true; t.unread = 0;
        gone.push({ s, chId: t.chId, t, thread: true });
        changed.add(boxFor(s, t.chId)); more.add(boxFor(s, t.chId)); // its bar under the parent
      } else if (t.exp && !t.gone) later(t.exp);
      sweepBox(t.box, t.chId, t);
    }
  }
  for (const x of savedMsgs.items) if (x.x) later(x.x);
  if (next < Infinity) expTrack(next);
  savedExpire(gone);
  if (gone.length || changed.size) expAfter(gone, changed, more);
}
// after expPurge: everything that showed or pointed to what just disappeared
function expAfter(gone, changed, more) {
  for (const g of gone) {
    if (g.thread) { if (curThread() === g.t) { closeThread(); toast("That thread disappeared"); } continue; }
    if (S.compose && S.compose.id === g.id) cancelCompose(); // replying to it, or editing it
    if (T.compose && T.compose.id === g.id) cancelThreadCompose();
    if (SP.compose && SP.compose.id === g.id) cancelSplitCompose();
  }
  const sv = splitView(); // the chat beside
  if (sv && changed.has(sv.box)) splitChat(sv.s, sv.chId);
  const s = cur();
  const box = s && s.current ? boxFor(s, s.current) : null;
  if (box && changed.has(box)) { // only the rows that went, when that is enough (dropMessage); else the whole log
    if (more.has(box) || !gone.every((g) => g.thread || g.t || g.s !== s || g.chId !== s.current || dropMessage(s, s.current, g.id))) scheduleRender();
    renderHead();
  }
  const t = curThread();
  if (t && changed.has(t.box)) scheduleThreadRender();
  if (gone.some((g) => g.thread) && s) { renderSide(); renderThreadsBtn(s); }
  if (gone.length) {
    renderInboxBadge(); // also redraws an open inbox
    const p = $("mfPanel");
    if (p && p.dataset.kind === "search" && p._run) p._run();
  }
}
// saved messages: entries of messages that disappeared (x: their expiry, kept with the entry)
export function savedExpire(gone) {
  const now = nowSrv(), keys = new Set(gone.filter((g) => g.id).map((g) => g.s.id + "|" + g.id));
  const before = savedMsgs.items.length;
  savedMsgs.items = savedMsgs.items.filter((x) => !(x.x > 0 && x.x <= now) && !keys.has(x.sv + "|" + x.id));
  if (savedMsgs.items.length !== before) { savedMsgs.save(); savedChanged(); }
}

// --- drawing: ⏱ on a message with how long it has left (the minute ticker below keeps it current)
export function expTag(exp) {
  const el = mkEl("span", { class: "edited exp-tag" }, mkEl("span", { class: "exp-ico", ico: "timer" }), mkEl("span", { class: "exp-left" }));
  el.dataset.es = S.emoji;
  emojify(el);
  el.dataset.exp = String(exp);
  expTagText(el);
  return el;
}
function expTagText(el, now = nowSrv()) {
  const exp = Number(el.dataset.exp), left = exp - now, l = el.querySelector(".exp-left");
  const txt = " " + fmtLeftShort(left);
  if (l && l.textContent !== txt) l.textContent = txt;
  const title = left > 0 ? `Disappears in ${fmtIn(left)} (${new Date(exp - CLOCK.off).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })})` : "Disappearing…";
  if (el.title !== title) el.title = title;
}
setInterval(() => { const now = nowSrv(); for (const el of document.querySelectorAll(".exp-tag[data-exp]")) expTagText(el, now); }, 1000);
// the channel's timer changes, as lines in its log (renderLog); only those within the loaded history
export function ttlNotes(s, chId, box) {
  const all = s.g && s.g.ttlLog ? s.g.ttlLog.filter((n) => n.ch === chId) : [];
  if (s.g && s.g.clearLog) { for (const n of s.g.clearLog) if (n.ch === chId) all.push(n); all.sort((a, b) => a.id - b.id); } // "#general was cleared by Alice" (clearing a channel)
  if (s.g && s.g.encLog) { for (const n of s.g.encLog) if (n.ch === chId) all.push(n); all.sort((a, b) => a.id - b.id); } // "Alice encrypted #claude" (encrypting an open channel)
  if (!box.more || !box.rows.length) return all;
  const first = Date.parse(box.rows[0].at);
  return all.filter((n) => Date.parse(n.at) >= first);
}
export function appendTtlNote(s, log, n) {
  const when = new Date(n.at), prev = log._last;
  if (!prev || new Date(prev.at).toDateString() !== when.toDateString()) log.append(mkEl("div", { class: "day", text: fmtDay(when) }));
  const who = n.by ? dispName(s, n.by, n.n) : n.n;
  const what = !n.ttl ? "turned off disappearing messages" : n.was ? `changed disappearing messages to ${fmtTtl(n.ttl)}` : `turned on disappearing messages: ${fmtTtl(n.ttl)}`;
  const c = n.clr || n.enc ? s.channels.get(n.ch) : null; // a cleared channel (clearing a channel), an encrypted one (encrypting an open channel)
  const el = mkEl("div", { class: "sys-line" }, mkEl("span", { class: "sys-ico", ico: n.clr ? "broom" : n.enc ? "lock" : "timer" }),
    n.clr ? mkEl("span", { class: "sys-text" }, `#${c ? c.name : "channel"} was cleared by `, mkEl("b", { text: who }))
      : n.enc ? mkEl("span", { class: "sys-text" }, mkEl("b", { text: who }), ` encrypted #${c ? c.name : "channel"} (${n.enc === "none" ? "user only" : "AI + users"}).${clearCut(s, n.ch) >= n.id ? "" : " Messages above this line were sent while it was open (plain text)."}`)
      : mkEl("span", { class: "sys-text" }, mkEl("b", { text: who }), " " + what),
    mkEl("span", { class: "time", text: fmtTime(when), title: when.toLocaleString() }));
  emojify(el);
  log.append(el);
  log._last = { at: n.at, s: "\u0000sys", n: "" }; // the next message starts a new group
}
// renderHeadExtras' hook: ⏱ next to the channel name, and the message box says so
export function renderTtlHead(s, c) {
  let el = $("chanTtl");
  if (!el) {
    el = mkEl("span", { id: "chanTtl", class: "chan-mode chan-ttl", hidden: true, role: "button", tabindex: "0" });
    el.onclick = () => { const sv = cur(), ch = curChannel(); if (sv && ch) openChannelSettings(sv, ch.id); };
    el.onkeydown = (e) => { if (e.key === "Enter") el.onclick(); };
    $("chanMode").after(el);
  }
  const ttl = s && c ? chanTtl(s, c.id) : 0;
  el.hidden = !ttl;
  setIcon(el, ttl ? "timer" : "");
  el.title = ttl ? `Disappearing messages: new messages disappear after ${fmtTtl(ttl)}` : "";
  // view-once mode: 👁 next to it (opens the setting)
  let ve = $("chanVo");
  if (!ve) {
    ve = mkEl("span", { id: "chanVo", class: "chan-mode chan-ttl chan-vo", hidden: true, role: "button", tabindex: "0", ico: "eye" });
    ve.onclick = () => { const sv = cur(); if (sv) openServerSettings(sv, "viewonce"); };
    ve.onkeydown = (e) => { if (e.key === "Enter") ve.onclick(); };
    el.after(ve);
  }
  const vo = s && c ? s.vo : null;
  ve.hidden = !vo;
  ve.title = vo ? `View-once mode: messages disappear ${fmtTtl(vo.grace)} after everyone who can see this channel has seen them (at the latest after ${fmtTtl(vo.max)})` : "";
  const ta = $("text"), base = ta.placeholder.replace(/ · (⏱ |👁 |disappearing: |view-once).*$/, "");
  ta.placeholder = !ta.disabled ? base + (ttl ? " · " + (iconGlyph("timer") || "disappearing: ") + fmtLeftShort(ttl * 1000) : "") + (vo ? " · " + iconGlyph("eye") + "view-once" : "") : base;
  if (ttl) disNote();
  if (vo) voNote();
}

// --- the composers' ⏱: the next message disappears after the time picked (one message, like Signal's
// per-message timer); "/disappear 1h text" does the same from the keyboard
export const DISAPPEAR_RE = /^\s*\/disappear(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i;
const DIS_USAGE = "Usage: /disappear 5m|1h|8h|1d|7d your message (it disappears after that time)";
export function parseDur(t) {
  const m = /^(\d{1,4}(?:\.\d+)?)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?)$/i.exec(String(t || "").trim());
  if (!m) return 0;
  const sec = Math.round(parseFloat(m[1]) * { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[m[2][0].toLowerCase()]);
  return sec >= (DEMO ? TTL_DEMO : 60) && sec <= PER_MSG_MAX ? sec : 0;
}
// "/disappear <time> <text>" → {text, sec}; anything else → {text, sec: 0}
export function disappearCmd(text) {
  const m = DISAPPEAR_RE.exec(text);
  if (!m) return { text, sec: 0 };
  const sec = parseDur(m[1]);
  if (!sec) throw quietError(DIS_USAGE);
  return { text: (m[2] || "").trim(), sec };
}
const disBtn = (k) => $(k === "thread" ? "tDisappearBtn" : "disappearBtn");
export function disDraw(k) {
  const ta = $(CMP[k].ta), b = disBtn(k), sec = DIS.next[k];
  const box = ta && ta.closest(".input-box");
  if (box) box.classList.toggle("disappear", !!sec || DISAPPEAR_RE.test(ta.value));
  if (!b) return;
  b.classList.toggle("on", !!sec);
  b.setAttribute("aria-pressed", String(!!sec));
  b.querySelector(".dis-left").textContent = sec ? fmtLeftShort(sec * 1000) : "";
  b.title = sec ? `Your next message disappears after ${fmtTtl(sec)}. Click to change` : "Send a disappearing message (or type /disappear 1h …)";
}
function disMenu(k, b) {
  const now = DIS.next[k], pick = (v) => () => { DIS.next[k] = v; disDraw(k); $(CMP[k].ta).focus(); };
  openMenu(cbAnchor(b), [ // (composer drawer: from ^ when it's in there)
    ...ttlChoices().map((v) => ({ label: "After " + fmtTtl(v), picked: now === v, run: pick(v) })),
    "-", { label: "Don't disappear", picked: !now, run: pick(0) },
  ], { kind: "timer", label: "Your next message disappears", side: "top", head: { title: "Your next message disappears", sub: "For everyone who gets it", icon: "timer" } });
}
// the timer of a whole channel or direct message, in its menu
const mayTtl = ({ s, ch, chId }) => { const id = ch || chId; return !!id && (s.dm && s.dm.kind === "dm" ? true : iCan(s, P.MANAGE_CHANNELS, id)); };
menuAdd(["channel", "dm"], "edit", { id: "ttl", name: "Disappearing messages", short: "Timer", icon: "timer", at: 70, make: (c) => {
  const id = c.ch || c.chId, now = chanTtl(c.s, id);
  return mayTtl(c) && { value: now ? fmtTtl(now) : "Off", sub: () => [
    ...ttlMenuSteps(now).map((v) => ({ label: v ? "After " + fmtTtl(v) : "Off", picked: now === v,
      run: () => (now === v ? null : withFeedback(null, () => sendGov(c.s, { k: "channel-settings", id, ttl: v }), { done: v ? `New messages disappear after ${fmtTtl(v)}` : "New messages stay", fail: "Timer not changed" })) })),
    { note: "New messages disappear for everyone, also from the database." },
  ] };
} });
export function wireDisappear() {
  for (const k of ["main", "thread"]) {
    if (disBtn(k)) continue;
    const b = mkEl("button", { type: "button", id: k === "thread" ? "tDisappearBtn" : "disappearBtn", class: "icon-btn disappear-btn", "aria-label": "Disappearing message", "aria-pressed": "false" },
      mkEl("span", { class: "dis-ico", ico: "timer" }), mkEl("span", { class: "dis-left" }));
    b.onclick = () => disMenu(k, b);
    $(CMP[k].btn).before(b);
    $(CMP[k].ta).addEventListener("input", () => disDraw(k));
    disDraw(k);
  }
}
// demo only: handles for the tests
if (DEMO) window.hiveDis = { DIS, hiveSweep, demoSweep, expPurge, EXPQ, nowSrv, goneSet, outExp, rowExp, fmtTtl, parseDur, get saved() { return savedMsgs; } };

import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { CLOCK, TS_SKEW } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { realDelete } from "../protected/deletes.js";
import { quietError } from "../server/role-picker.js";
import { canSee } from "../channels/private.js";
import { ckBeforeSend } from "../channels/keys.js";
import { isPostChan } from "../channels/forums.js";
import { applyFx, insertSorted, mentionsMe } from "../chat/incoming.js";
import { alertFor, away, updateTitle } from "../chat/notifications.js";
import { snippet } from "../chat/files.js";
import { uploadAttachments } from "../composer/attachments.js";
import { bumpJump, markSeen, readSeen } from "../chat/read-markers.js";
import { cur, renderSide, unreadDrawn } from "../render/render.js";
import { fmtTime, renderMessage } from "../render/message.js";
import { sendEvent } from "../chat/actions.js";
import { shouldNotify } from "../channels/notify-types.js";
import { curThread, T } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { refreshThreadBar, renderThreadMessage, renderThreadsBtn } from "../threads/panel.js";
import { queueAck } from "../chat/acks.js";
import { cfDialog } from "../settings/prefs.js";
import { countMention, keywordHit } from "../settings/notify-levels.js";
import { cbAnchor } from "../composer/drawer.js";
import { DIS, fmtIn, goneSet, nowSrv, outExp } from "./disappearing.js";
import { voArrived } from "./view-once.js";
import { CMP } from "../chat/extras.js";
import { inboxSoon } from "../chat/inbox.js";
import { dmTitle } from "../dm/names.js";
import { clearedId } from "../channels/clear.js";
import { pluginMsgLive } from "../plugins/rpc.js";
import { splitChat, splitSees } from "./split.js";

// ---------- send later (scheduled messages) ----------
// A message is sealed and posted right away with one more signed field, at: when it is delivered (epoch ms, the
// database's clock, like exp). Nothing has to be online at that time: every app holds the row back until then.
//   {k:"msg", t, ..., at}       at: 1 minute to 30 days after the row's created_at (sender's check; receivers take
//                               anything after created_at up to 30 days + TS_SKEW, else they ignore the field)
// The signed ts stays the real posting time, so verifyRow's 10-minute window (TS_SKEW) is untouched; at is just
// another field under the signature, so nobody can move it.
// Before at (receivers): not in box.rows, so nothing draws, counts, notifies, searches, pins, lists it in the inbox
// or acks it; it waits in box.later (and box.byId, so the sender's edits and deletes still land on it). At at: it goes
// into the log at its time (msg.at = at, msg.lat = at), with the unread count, notification, delivered ack and plugin
// event a live message gets (laterTick → laterLand). Loaded after at: an ordinary message placed at its time.
// The sender's own scheduled messages: the "⏰ N messages scheduled here" line above the composer → list with Edit time (repost with
// the new time, then delete the old one), Send now (the same without at), Cancel (the normal delete; a moderator
// in a protected server also removes the row, like Delete).
// Disappearing: exp counts from at (outExp, rowExp: base = at), so a 1 h timer means 1 h after it shows. The row's
// expires_at is still at most 30 days ahead (the database), so at + timer must fit in 30 days (laterCheck).
// View-once servers: scheduling is refused (its "gone after seen" clock would run while nobody can see it).
// Forum and media channels: not for new posts (a post's thread would show before its message); their threads work.
// Not scheduled: polls, GIFs, voice messages, forwards, edits (their own send paths, posted at once).
// Older apps don't know at: they show the message right away (at its posting time).
// Seen heads never sit on a delivered scheduled message (they go by row id, and its id is older than its place).
// Only the last 200 rows of a channel load at first: a message scheduled more than 200 rows back shows only once
// "load older" reaches it (placed at its time).
// Demo: the shortest is 10 s instead of 1 min, and the ⏰ menu has "In 20 seconds". Handle window.hiveLater.
const LATER_MIN = 60e3, LATER_MAX = 30 * 86400e3, LATER_DEMO_MIN = 10e3;
const laterMin = () => (DEMO ? LATER_DEMO_MIN : LATER_MIN);
const LATER = { next: { main: 0, thread: 0 }, timer: 0, at: Infinity };
// a message row's deliver-at time (0: none, or not a usable one)
export function laterOf(row, p) {
  const at = p && p.at, c = Date.parse((row && row.created_at) || "");
  if (typeof at !== "number" || !Number.isFinite(at) || !c) return 0;
  return at > c && at <= c + LATER_MAX + TS_SKEW ? Math.round(at) : 0;
}
// where an outgoing message's timers start: its at, or now
export const laterBase = (body) => (body && body.at > nowSrv() ? body.at : nowSrv());
// local time of a database-clock moment
const laterLocal = (at) => new Date(at - CLOCK.off);
function laterFmt(at) {
  const d = laterLocal(at), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dd = Math.round((day(d) - day(now)) / 86400e3);
  const when = dd === 0 ? "today" : dd === 1 ? "tomorrow" : dd > 1 && dd < 7 ? d.toLocaleDateString([], { weekday: "long" })
    : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  return when + " " + fmtTime(d);
}
const laterTz = () => {
  const off = -new Date().getTimezoneOffset(), a = Math.abs(off);
  let zone = "";
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  return (zone ? zone + ", " : "") + "UTC" + (off >= 0 ? "+" : "−") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
};
export const laterNote = (at) => `Scheduled for ${laterFmt(at)} (in ${fmtIn(at - nowSrv())}). It's stored now and shows for everyone then, even if you're offline.`;

// ---- when: "10m", "1h", "3h", "20:00", "8pm", "tonight", "tomorrow", "tomorrow 9:00", "mon 9:00", "2026-12-24 18:00"
export const LATER_OPTS = [["10m", "in 10 minutes"], ["1h", "in 1 hour"], ["3h", "in 3 hours"], ["tonight", "today at 20:00"], ["tomorrow 9:00", "tomorrow at 9:00"],
  ["monday 9:00", "Monday at 9:00"], ["20:00", "the next 20:00"], ["2026-12-24 18:00", "a date (your time zone)"]];
const LATER_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const LATER_REL = /^(\d{1,4}(?:\.\d{1,2})?)\s?(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/i;
const LATER_TIME = /^(\d{1,2})(?::(\d{2}))?\s?(am|pm)?$/i;
const LATER_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
function laterTime(tok) { // "9:00", "20:00", "8pm" → [h, m] or null (a bare number needs am/pm)
  const m = LATER_TIME.exec(tok || "");
  if (!m || (m[2] == null && !m[3])) return null;
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0); }
  return h <= 23 && mi <= 59 ? [h, mi] : null;
}
function laterDay(tok, now) { // a day word or date → a local midnight Date, or null
  const w = String(tok || "").toLowerCase(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (w === "today") return d0;
  if (w === "tomorrow" || w === "tmrw") return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 1);
  const wd = w.length >= 3 ? LATER_DAYS.findIndex((x) => x.startsWith(w)) : -1;
  if (wd >= 0) { const add = ((wd - d0.getDay() + 7) % 7) || 7; return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + add); } // the next one, never today
  const m = LATER_DATE.exec(w);
  if (m) { const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])); return d.getMonth() === Number(m[2]) - 1 ? d : null; }
  return null;
}
// the start of text → {at (database clock), used: characters taken} or null. Local times are this device's.
export function laterParse(text) {
  const toks = String(text || "").match(/^\s*(\S+)(\s+(\S+))?/);
  if (!toks) return null;
  const a = toks[1], b = toks[3], now = new Date(), off = CLOCK.off;
  const at = (d) => d.getTime() + off;
  let m = LATER_REL.exec(a);
  if (m) {
    const u = m[2][0].toLowerCase(), mul = u === "s" ? 1e3 : u === "m" ? 60e3 : u === "h" ? 3600e3 : u === "d" ? 86400e3 : 604800e3;
    return { at: Math.round(nowSrv() + Number(m[1]) * mul), used: toks[1].length + (toks[0].length - toks[0].trimStart().length) };
  }
  const lead = toks[0].length - toks[0].trimStart().length;
  if (/^tonight$/i.test(a)) return { at: at(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0)), used: lead + a.length };
  const tm = laterTime(a);
  if (tm) { // the next time it's that o'clock
    let d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), tm[0], tm[1]);
    if (d <= now) d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, tm[0], tm[1]);
    return { at: at(d), used: lead + a.length };
  }
  const day = laterDay(a, now);
  if (!day) return null;
  const bt = laterTime(b);
  if (bt) return { at: at(new Date(day.getFullYear(), day.getMonth(), day.getDate(), bt[0], bt[1])), used: toks[0].length };
  if (/^today$/i.test(a)) return null; // "today" needs a time
  return { at: at(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0)), used: lead + a.length }; // a day: 9:00
}
// /later's when argument while typing (slash command hints)
export function laterWhy(v, partial) {
  if (laterParse(v)) return "";
  const w = v.toLowerCase();
  if (laterDay(w, new Date()) || /^tonight$/.test(w)) return "";
  if (partial && (/^[\d.:-]{0,10}[a-z]{0,7}$/i.test(v) || ["tonight", "today", "tomorrow", ...LATER_DAYS].some((x) => x.startsWith(w)))) return "";
  return `"${v}" isn't a time: 10m, 3h, 20:00, tonight, tomorrow 9:00, mon 9:00 or 2026-12-24 18:00`;
}
const LATER_RE = /^\s*\/later(?:\s+|$)/i;
const LATER_USAGE = "Send later: /later <when> <message>, e.g. /later 3h hi, /later tomorrow 9:00 hi, /later 2026-12-24 18:00 hi";
// "/later <when> <text>" → {text, at}; otherwise the ⏰ button's pick for this box (or nothing)
export function laterCmd(text, k) {
  const m = LATER_RE.exec(text);
  if (!m) return { text, at: LATER.next[k] || 0 };
  const rest = text.slice(m[0].length), w = laterParse(rest);
  if (!w) throw quietError(LATER_USAGE);
  const t = rest.slice(w.used).trim();
  if (!t) throw quietError(LATER_USAGE);
  return { text: t, at: w.at };
}
// may this go out with at, as it is? Throws why not (the text stays in the box)
export function laterCheck(s, k, chId, t, payload) {
  if (s.vo) throw quietError("Send later is off in this server: view-once mode is on");
  if (!t && isPostChan(s, chId)) throw quietError("Send later doesn't work for new posts here, only in their threads");
  const left = payload.at - nowSrv();
  if (left < laterMin() - 2000) throw quietError(left <= 0 ? "Send later: that time has passed. Pick another one" : `Send later: at least ${DEMO ? "10 seconds" : "a minute"} ahead`);
  if (left > LATER_MAX) throw quietError("Send later: at most 30 days ahead");
  const pp = { ...payload };
  if (k && pp.exp == null && DIS.next[k]) pp.exp = laterBase(pp) + DIS.next[k] * 1000;
  outExp(s, chId, t, pp);
  if (pp.exp && pp.exp > nowSrv() + LATER_MAX) throw quietError(`Send later: it would disappear ${fmtIn(pp.exp - payload.at)} after it shows, which is more than 30 days from now. Schedule it earlier or turn the timer down`);
}

// ---- incoming: handleRowInner / handleThreadRow, right before a new message goes into the log.
// true: held back (not due yet). A due one gets its place (msg.at) and goes on as usual.
// a scheduled message whose sender was banned, or kicked and not back, before it was due: it never lands (otherwise
// a ban couldn't stop up to 30 days of queued messages and @everyone pings)
function laterGone(s, m) {
  const g = s && s.g;
  if (!g || !g.secured || !m.v || !m.lat) return false;
  const b = g.bans.get(m.s), r = g.roster.get(m.s);
  if (b && (Date.parse(b.at) || 0) <= m.lat) return true;
  return !!(r && r.left && r.kicked && (Date.parse(r.kicked.at) || 0) <= m.lat);
}
export function laterHold(s, box, chId, t, msg, row, p) {
  const at = laterOf(row, p);
  if (!at) return false;
  msg.lat = at;
  msg.at = new Date(at).toISOString();
  if (laterGone(s, msg)) return true; // (dropped: nothing shows, nothing notifies)
  if (at <= nowSrv()) { if (!box.last || msg.at > box.last) box.last = msg.at; return false; } // "read up to" covers it
  if (msg.s === s.me) msg.lp = p; // mine: what Edit time / Send now post again
  msg.lch = chId;
  (box.later ||= new Map()).set(msg.id, msg);
  box.byId.set(msg.id, msg); // the sender's edit / delete find it
  const fx = box.pendingFx.get(msg.id);
  if (fx) { box.pendingFx.delete(msg.id); for (const f of fx) applyFx(msg, f); }
  laterTrack(at);
  if (msg.s === s.me) laterChips();
  return true;
}
// one timer for the earliest at anywhere (like expTrack)
function laterTrack(at) {
  if (!(at > 0) || at >= LATER.at) return;
  LATER.at = at;
  clearTimeout(LATER.timer);
  LATER.timer = setTimeout(laterTick, Math.min(2 ** 31 - 1, Math.max(0, at - nowSrv()) + 30));
}
function laterTick() {
  clearTimeout(LATER.timer);
  LATER.at = Infinity; LATER.timer = 0;
  const now = nowSrv();
  let next = Infinity, mine = false;
  for (const s of S.servers.values()) {
    const sweep = (box, chId, t) => {
      if (!box.later || !box.later.size) return;
      for (const [id, m] of [...box.later]) {
        if (m.lat > now) { if (m.lat < next) next = m.lat; continue; }
        box.later.delete(id);
        if (m.s === s.me) mine = true;
        if (laterGone(s, m)) { box.byId.delete(id); continue; } // banned or kicked while it waited
        try { laterLand(s, box, chId, t, m); } catch (e) { console.error(e); }
      }
    };
    for (const [chId, box] of s.msgs) sweep(box, chId, null);
    if (s.thr) for (const t of s.thr.byId.values()) sweep(t.box, t.chId, t);
  }
  if (next < Infinity) laterTrack(next);
  if (mine) laterChips();
}
// its time came: into the log as if it arrived now (handleRowInner's live path)
function laterLand(s, box, chId, t, m) {
  if (m.deleted || !s.channels.has(chId) || clearedId(s, chId, m.id) || (t && t.gone)) return; // cancelled, or gone with its channel / thread
  if (m.exp && m.exp <= nowSrv()) { goneSet(s).add(m.id); box.byId.delete(m.id); return; }
  insertSorted(box.rows, m);
  if (!box.last || m.at > box.last) box.last = m.at;
  voArrived(s, box, m.id, t, false);
  inboxSoon();
  const mine = m.s === s.me, see = canSee(s, chId);
  if (!t) {
    const viewing = S.current === s.id && s.current === chId;
    if (viewing) renderMessage(s, chId, m);
    splitChat(s, chId); // (two chats side by side)
    if (see) pluginMsgLive(s, chId, m); // (plugins)
    if (mine || !see) return;
    queueAck(s, m.id, "delivered");
    if (!viewing && readSeen(chId, m.at)) { /* read on another device already */ }
    else if (!(viewing || splitSees(s, chId)) || away()) {
      s.unread.set(chId, (s.unread.get(chId) || 0) + 1);
      unreadDrawn(s, chId);
      updateTitle();
      if (mentionsMe(m.t, m.ev, s) || keywordHit(m.t)) countMention(s, chId);
      if (shouldNotify(s, chId, m)) alertFor(s, chId, m);
    } else markSeen(s, chId);
    if (viewing) bumpJump();
    return;
  }
  const open = curThread() === t;
  if (open) renderThreadMessage(s, t, m);
  if (!mine && see) {
    queueAck(s, m.id, "delivered");
    if (!open || away()) {
      t.unread++;
      if (shouldNotify(s, t.chId, m, { participant: t.mine || mentionsMe(m.t, m.ev, s) })) alertFor(s, t.chId, m, t);
      if (S.current === s.id) { renderSide(); renderThreadsBtn(s); }
    }
  }
  refreshThreadBar(s, t);
}

// ---- outgoing: sendOptimistic hands a message with at here (no "sending" copy in the log)
export async function laterSend(s, where, payload, attach) {
  const k = where.t ? "thread" : "main", chId = where.t ? where.t.chId : where.chId;
  LATER.next[k] = 0; laterDraw(k);
  try {
    if (attach.length && !payload.f) {
      await ckBeforeSend(s, chId);
      payload.f = await uploadAttachments(s, s.channels.get(chId) || {}, attach);
    }
    if (where.t) await sendThreadEvent(s, where.t, payload); else await sendEvent(s, where.chId, payload);
    laterChips();
    toast("⏰ Scheduled for " + laterFmt(payload.at), { action: "Scheduled…", run: () => laterList(k) });
  } catch (e) {
    if (!e || !e.quiet) console.error(e);
    const ta = $(CMP[k].ta);
    if (ta && !ta.value.trim() && payload.t) { ta.value = payload.t; ta.dispatchEvent(new Event("input")); } // the text back in the box
    toast("Couldn't schedule the message: " + String((e && (e.message || e.error)) || e || "error").slice(0, 200));
  }
}
// my messages that are still waiting, in a box (and, for a channel, its loaded threads)
function laterMine(s, k) {
  if (!s) return [];
  const out = [], add = (box) => { if (box && box.later) for (const m of box.later.values()) if (m.s === s.me && !m.deleted) out.push(m); };
  if (k === "thread") { const t = curThread(); if (t && T.s === s) add(t.box); }
  else if (s.current) {
    add(s.msgs.get(s.current));
    if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === s.current && !t.gone) add(t.box);
  }
  return out.sort((a, b) => a.lat - b.lat);
}
const laterSrv = (k) => (k === "thread" ? T.s : cur());
// where m lives: post an event about it there
function laterPost(s, m, payload) {
  if (!m.th) return sendEvent(s, m.lch, payload);
  const t = s.thr && s.thr.byId.get(m.th);
  return t ? sendThreadEvent(s, t, payload) : Promise.reject(new Error("no thread"));
}
async function laterCancel(s, m) {
  await laterPost(s, m, { k: "del", ref: m.id });
  if (s.g && s.g.prot) realDelete(s, m).catch((e) => console.warn("send later: the row stays in the database:", e.message || e)); // a moderator: the row goes too
  laterChips();
}
// Edit time (at) / Send now (at = 0): the same message again, then the old one deleted (a failed delete leaves two, a
// failed repost changes nothing)
async function laterRepost(s, m, at) {
  const p = m.lp || {};
  const body = { k: "msg", t: m.t };
  if (Array.isArray(p.f) && p.f.length) body.f = p.f;
  for (const key of ["re", "rex", "poll", "fw"]) if (p[key] != null) body[key] = p[key];
  if (m.sl) body.sl = true;
  if (m.im) body.im = true;
  if (m.gt) body.gt = true;
  if (at) body.at = at;
  if (p.exp && p.at) body.exp = laterBase(body) + Math.max(60e3, p.exp - p.at); // its own timer, from the new time (the channel's is added again)
  if (at) {
    const t = m.th && s.thr ? s.thr.byId.get(m.th) : null;
    laterCheck(s, null, m.lch, t, body); // (null: not the composer, its ⏱ pick doesn't count)
  }
  await laterPost(s, m, body);
  await laterCancel(s, m);
}

// ---- the ⏰ button in both composers: the next message goes out later
const laterBtn = (k) => $(k === "thread" ? "tLaterBtn" : "laterBtn");
function laterDraw(k) {
  const b = laterBtn(k), at = LATER.next[k];
  const ta = $(CMP[k].ta), box = ta && ta.closest(".input-box");
  if (box) box.classList.toggle("later", !!at || LATER_RE.test(ta.value));
  if (!b) return;
  b.classList.toggle("on", !!at);
  b.setAttribute("aria-pressed", String(!!at));
  b.querySelector(".later-at").textContent = at ? fmtTime(laterLocal(at)) : "";
  b.title = at ? `Your next message is scheduled for ${laterFmt(at)}. Click to change` : "Send later (or type /later 3h …)";
}
// the quick picks; pick(at) gets a database-clock time
function laterPicks() {
  const now = new Date(), y = now.getFullYear(), mo = now.getMonth(), d = now.getDate(), off = CLOCK.off;
  const out = [];
  if (DEMO) out.push(["In 20 seconds (demo)", nowSrv() + 20e3]);
  out.push(["In 1 hour", nowSrv() + 3600e3]);
  const tonight = new Date(y, mo, d, 20, 0);
  if (tonight - now > LATER_MIN) out.push(["Tonight", tonight.getTime() + off]);
  out.push(["Tomorrow morning", new Date(y, mo, d + 1, 9, 0).getTime() + off]);
  const mon = laterDay("monday", now);
  if (mon.getTime() !== new Date(y, mo, d + 1).getTime()) out.push([(now.getDay() === 1 ? "Next Monday" : "Monday") + " morning", new Date(mon.getFullYear(), mon.getMonth(), mon.getDate(), 9, 0).getTime() + off]);
  return out;
}
const laterPickItems = (title, pick, now = 0) => [
  ...laterPicks().map(([label, at]) => ({ label, value: laterFmt(at), icon: "clock", run: () => pick(at) })),
  { label: "Pick a date and time", icon: "calendar", value: now ? laterFmt(now) : "", run: async () => { const at = await laterCustom(title); if (at) pick(at); } },
];
const laterPickMenu = (at, title, pick) => openMenu(at, laterPickItems(title, pick), { kind: "later", label: title, head: { title, icon: "clock" } });
function laterMenu(k, b) {
  const now = LATER.next[k], s = laterSrv(k), n = laterMine(s, k).length;
  const set = (at) => { LATER.next[k] = at; laterDraw(k); $(CMP[k].ta).focus(); };
  openMenu(cbAnchor(b), [ // (composer drawer: from ^ when it's in there)
    ...laterPickItems("Send the next message later", set, now),
    now > 0 && { label: "Send right away", icon: "x", hint: "Not scheduled any more", run: () => set(0) },
    n > 0 && "-",
    n > 0 && { label: "Your scheduled messages here", icon: "calendar", value: String(n), run: () => laterList(k) },
  ], { kind: "later", side: "top", head: { title: "Send the next message later", sub: now ? "Set for " + laterFmt(now) : "Hive sends it by itself", icon: "clock" } });
}
// a date and time in this device's time zone → database-clock ms, or 0
function laterCustom(title) {
  return new Promise((resolve) => {
    const dlg = cfDialog("dlgLater");
    const pad = (n) => String(n).padStart(2, "0");
    const loc = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const start = new Date(Date.now() + 3600e3); start.setMinutes(0, 0, 0); start.setHours(start.getHours() + 1);
    const input = mkEl("input", { type: "datetime-local", class: "later-input", value: loc(start), min: loc(new Date(Date.now() + laterMin())), max: loc(new Date(Date.now() + LATER_MAX - 60e3)), required: true, "aria-label": "Date and time" });
    const err = mkEl("p", { class: "later-err", role: "alert" });
    const preview = mkEl("p", { class: "muted later-when" });
    const val = () => { const t = Date.parse(input.value); return Number.isFinite(t) ? t + CLOCK.off : 0; };
    const why = () => { const at = val(), left = at - nowSrv(); return !at ? "Pick a date and a time" : left < laterMin() ? "That's too soon: at least " + (DEMO ? "10 seconds" : "a minute") + " ahead" : left > LATER_MAX ? "At most 30 days ahead" : ""; };
    const draw = () => { const w = why(); err.textContent = w; err.hidden = !w; preview.textContent = w ? "" : "Shows " + laterFmt(val()) + " (in " + fmtIn(val() - nowSrv()) + ")"; };
    input.oninput = draw;
    let done = false;
    const close = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); resolve(v); };
    const form = mkEl("form", { noValidate: true, onsubmit: (e) => { e.preventDefault(); if (why()) return draw(); close(val()); } },
      mkEl("h3", { text: title }),
      mkEl("label", { class: "later-label" }, mkEl("span", { text: "Date and time" }), input),
      mkEl("p", { class: "muted later-tz", text: "Your time zone: " + laterTz() }),
      preview, err,
      mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => close(0) }), mkEl("button", { type: "submit", class: "primary", text: "Schedule" })));
    dlg.oncancel = (e) => { e.preventDefault(); close(0); };
    dlg.onclose = () => close(0);
    dlg.append(form);
    dlg.showModal();
    draw();
    input.focus();
  });
}
// the list: my messages waiting here, with Edit time / Send now / Cancel
function laterList(k) {
  const s = laterSrv(k);
  if (!s) return;
  const dlg = cfDialog("dlgLaterList");
  dlg.classList.add("later-dlg");
  const list = mkEl("ul", { class: "later-list" });
  const close = () => { clearInterval(timer); if (dlg.open) dlg.close(); };
  const act = (label, fn, fb) => mkEl("button", { type: "button", class: "ghost", text: label, onclick: (e) => withFeedback(e.currentTarget, fn, fb).then(() => setTimeout(draw, 900)) });
  const draw = () => {
    const ms = laterMine(s, k);
    list.textContent = "";
    if (!ms.length) list.append(mkEl("li", { class: "muted later-empty", text: "Nothing scheduled here." }));
    for (const m of ms) {
      const where = m.th && s.thr && s.thr.byId.get(m.th) ? "🧵 " + s.thr.byId.get(m.th).name + " · " : "";
      const edit = mkEl("button", { type: "button", class: "ghost", text: "Edit time" });
      edit.onclick = () => { laterPickMenu(edit, "Deliver it at", (at) => withFeedback(edit, () => laterRepost(s, m, at), { busy: "Moving…", done: "Moved", fail: "Not moved" }).then(() => setTimeout(draw, 900))); };
      list.append(mkEl("li", { class: "later-item" },
        mkEl("div", { class: "later-time", text: "⏰ " + laterFmt(m.lat), title: "in " + fmtIn(m.lat - nowSrv()) }),
        mkEl("div", { class: "later-text", text: where + snippet(m, 200) }),
        mkEl("div", { class: "row later-acts" }, edit,
          act("Send now", () => laterRepost(s, m, 0), { busy: "Sending…", done: "Sent", fail: "Not sent" }),
          act("Cancel", () => laterCancel(s, m), { busy: "Cancelling…", done: "Cancelled", fail: "Not cancelled" }))));
    }
  };
  const timer = setInterval(() => { if (!dlg.open) clearInterval(timer); else if (!dlg.querySelector("button.busy")) draw(); }, 15000);
  const c = k === "thread" ? null : s.channels.get(s.current), t = k === "thread" ? curThread() : null;
  const where = s.dm ? dmTitle(s) : t ? "🧵 " + t.name : c ? "#" + c.name : "";
  dlg.append(mkEl("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); close(); } },
    mkEl("h3", { text: "Scheduled messages" + (where ? " · " + where : "") }),
    mkEl("p", { class: "muted", text: "Stored already and shown to everyone at that time, even if you're offline. Times in " + laterTz() + "." }),
    list,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "submit", class: "primary", text: "Done" }))));
  dlg.oncancel = () => clearInterval(timer);
  draw();
  emojify(dlg);
  dlg.showModal();
}
// the "⏰ N messages scheduled here" lines above both composers
function laterChips() {
  for (const k of ["main", "thread"]) {
    const chip = $(k === "thread" ? "tLaterChip" : "laterChip");
    if (!chip) continue;
    const n = laterMine(laterSrv(k), k).length;
    chip.hidden = !n;
    chip.querySelector(".later-chip-txt").textContent = `${n} message${n > 1 ? "s" : ""} scheduled here · Show`;
    chip.title = n ? `${n} message${n > 1 ? "s" : ""} of yours scheduled here. Click to see, move or cancel` : "";
  }
}
export function wireLater() {
  for (const k of ["main", "thread"]) {
    if (laterBtn(k)) continue;
    const b = mkEl("button", { type: "button", id: k === "thread" ? "tLaterBtn" : "laterBtn", class: "icon-btn later-btn", "aria-label": "Send later", "aria-pressed": "false" },
      mkEl("span", { class: "later-ico", "aria-hidden": "true", text: "⏰" }), mkEl("span", { class: "later-at" }));
    b.onclick = () => laterMenu(k, b);
    $(CMP[k].btn).before(b);
    // a line above the box (not in it: the box has no room to spare)
    const chip = mkEl("div", { id: k === "thread" ? "tLaterChip" : "laterChip", class: "later-bar", hidden: true },
      mkEl("button", { type: "button", class: "link-btn", onclick: () => laterList(k) }, mkEl("span", { "aria-hidden": "true", text: "⏰ " }), mkEl("span", { class: "later-chip-txt" })));
    $(CMP[k].form).before(chip);
    $(CMP[k].ta).addEventListener("input", () => laterDraw(k));
    laterDraw(k);
  }
  setInterval(laterChips, 1500); // channel / thread switches, deletes from my other devices
  document.addEventListener("visibilitychange", () => { if (!document.hidden) laterTick(); }); // timers in hidden tabs run late
  if (DEMO) window.hiveLater = { LATER, laterOf, laterParse, laterCmd, laterCheck, laterTick, laterMine, laterRepost, laterCancel, laterList, laterChips, laterBase };
}

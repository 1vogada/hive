import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { CLOCK, TS_SKEW } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuEl, openMenu } from "../kit/menu.js";
import { fmGroup, fmQuote, focusBack, focusSpot } from "../kit/form.js";
import { lsEmpty, lsRow, lsTabs, lsWait } from "../kit/list.js";
import { dayText, dayValue, fmtIn, fmWhen, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { myMaxLen } from "../server/row-gate.js";
import { slowLeft } from "../server/legacy-claim.js";
import { realDelete } from "../protected/deletes.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { canSee } from "../channels/private.js";
import { threadSlowLeft } from "../channels/slowmode.js";
import { ckBeforeSend } from "../channels/keys.js";
import { isPostChan } from "../channels/forums.js";
import { chanInView } from "../channels/age-warning.js";
import { boxFor, fxCame, insertSorted, mentionsMe } from "../chat/incoming.js";
import { alertFor, away, updateTitle } from "../chat/notifications.js";
import { snippet } from "../chat/files.js";
import { uploadAttachments } from "../composer/attachments.js";
import { bumpJump, markSeen, readSeen } from "../chat/read-markers.js";
import { cur, renderSide, unreadDrawn } from "../render/render.js";
import { fmtTime, renderMessage } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { ask } from "../ui/dialogs.js";
import { sendEvent } from "../chat/actions.js";
import { shouldNotify } from "../channels/notify-types.js";
import { curThread, T } from "../threads/rules.js";
import { sendThreadEvent } from "../threads/sending.js";
import { refreshThreadBar, renderThreadMessage, renderThreadsBtn } from "../threads/panel.js";
import { queueAck } from "../chat/acks.js";
import { countMention, keywordHit } from "../settings/notify-levels.js";
import { cbAnchor } from "../composer/drawer.js";
import { DIS, goneSet, nowSrv, outExp } from "./disappearing.js";
import { voArrived } from "./view-once.js";
import { boxShut, CMP, editingIn, sendNo } from "../chat/extras.js";
import { boxScan, moreToScan, scanMore } from "../chat/all-chats.js";
import { inboxSoon } from "../chat/inbox.js";
import { blockedMsg } from "../dm/friends.js";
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
// The sender's own scheduled messages: the "⏰ N messages scheduled here" line above the composer → the list, each with ⋯: Change the
// time (repost with the new time, then delete the old one), Edit the text (the same), Send now (the same without at),
// Delete (the normal delete; a moderator in a protected server also removes the row, like Delete message).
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
const LATER_MIN = 60e3, LATER_DEMO_MIN = 10e3;
export const LATER_MAX = 30 * 86400e3;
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
const laterFmt = (at) => whenText(laterLocal(at).getTime());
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
  if (msg.s === s.me) msg.lp = p; // mine: what Change the time, Edit the text and Send now post again
  msg.lch = chId;
  (box.later ||= new Map()).set(msg.id, msg);
  box.byId.set(msg.id, msg); // the sender's edit / delete find it
  fxCame(box, msg);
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
    const viewing = chanInView(s, chId);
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
      if (!blockedMsg(s, m) && (mentionsMe(m.t, m.ev, s) || keywordHit(m.t))) countMention(s, chId);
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
    const no = sendNo(s, where, payload, attach);
    if (no) throw quietError(no);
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
// my messages that are still waiting: in a box (and, for a channel, its loaded threads), or everywhere this app has loaded
const laterIn = (box, s) => (box && box.later ? [...box.later.values()].filter((m) => m.s === s.me && !m.deleted) : []);
function laterMine(s, k) {
  if (!s) return [];
  const out = [];
  if (k === "thread") { const t = curThread(); if (t && T.s === s) out.push(...laterIn(t.box, s)); }
  else if (s.current) {
    out.push(...laterIn(s.msgs.get(s.current), s));
    if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === s.current && !t.gone) out.push(...laterIn(t.box, s));
  }
  return out.sort((a, b) => a.lat - b.lat);
}
const laterAll = () => [...S.servers.values()].flatMap((s) => [...[...s.msgs].filter(([ch]) => s.channels.has(ch)).map(([, box]) => box), ...(s.thr ? [...s.thr.byId.values()].filter((t) => !t.gone && s.channels.has(t.chId)).map((t) => t.box) : [])]
  .flatMap((box) => laterIn(box, s)).map((m) => ({ s, m }))).sort((a, b) => a.m.lat - b.m.lat);
const laterSrv = (k) => (k === "thread" ? T.s : cur());
// where m lives: post an event about it there
function laterPost(s, m, payload) {
  if (!m.th) return sendEvent(s, m.lch, payload);
  const t = s.thr && s.thr.byId.get(m.th);
  return t ? sendThreadEvent(s, t, payload) : Promise.reject(new Error("no thread"));
}
// its window may have been open while it went out, or was called off on another device
function laterStill(m) {
  if (m.deleted) throw quietError("it was deleted meanwhile");
  if (m.lat <= nowSrv()) throw quietError("it has gone out already");
}
async function laterCancel(s, m) {
  await laterPost(s, m, { k: "del", ref: m.id });
  if (!m.deleted) throw quietError("you can't see that channel any more"); // (then my delete doesn't count, and it will show there)
  if (s.g && s.g.prot) realDelete(s, m).catch((e) => console.warn("send later: the row stays in the database:", e.message || e)); // a moderator: the row goes too
  laterChips();
}
// another time (at), another text, or right now (at = 0): the same message again, then the old one deleted (a failed delete
// leaves two, a failed repost changes nothing). Where I may not write any more every app would leave the new one out, and the
// old one would be gone: so that is asked first, and the old one goes only once the new one is there
async function laterRepost(s, m, at, text = m.t) {
  laterStill(m);
  const p = m.lp || {}, t = m.th && s.thr ? s.thr.byId.get(m.th) : null;
  const body = { k: "msg", t: text };
  if (Array.isArray(p.f) && p.f.length) body.f = p.f;
  for (const key of ["re", "rex", "ef", "poll", "fw"]) if (p[key] != null) body[key] = p[key]; // (all a composer puts in one: also f, sl, im, gt, exp and at)
  if (m.sl) body.sl = true;
  if (m.im) body.im = true;
  if (m.gt) body.gt = true;
  if (at) body.at = at;
  if (p.exp && p.at) body.exp = laterBase(body) + Math.max(60e3, p.exp - p.at); // its own timer, from the new time (the channel's is added again)
  const wait = t ? threadSlowLeft(s, t) : slowLeft(s, m.lch), no = sendNo(s, t ? { t } : { chId: m.lch }, body) || (wait ? `Slowmode: you can send again in ${fmtLeft(wait)}` : "");
  if (no) throw quietError(no);
  if (at) laterCheck(s, null, m.lch, t, body); // (null: not the composer, its ⏱ pick doesn't count)
  const row = await laterPost(s, m, body);
  if (!(t ? t.box : boxFor(s, m.lch)).byId.has(String(row.id))) throw quietError("something changed here while it was on its way. Try again");
  await laterCancel(s, m);
}

// ---- the ⏰ button in both composers: the next message goes out later
const laterBtn = (k) => $(k === "thread" ? "tLaterBtn" : "laterBtn");
export function laterDraw(k) {
  const b = laterBtn(k), at = LATER.next[k];
  const ta = $(CMP[k].ta), box = ta && ta.closest(".input-box"), on = !!ta && !editingIn(k) && (!!at || LATER_RE.test(ta.value));
  if (box) box.classList.toggle("later", on);
  // the button beside the box says that it doesn't go out now (the ⏰ is often behind the ^, where nobody sees its time)
  const go = ta && ta.form && ta.form.querySelector(".send"), word = on ? "Schedule" : "Send";
  if (go && go.getAttribute("aria-label") !== word) { go.setAttribute("aria-label", word); go.querySelector(".send-txt").textContent = word; go.querySelector(".send-ico").replaceChildren(icon(on ? "alarm" : "send")); }
  if (go) go.title = on && at ? "Goes out " + laterFmt(at) : "";
  if (!b) return;
  b.classList.toggle("on", !!at);
  b.setAttribute("aria-pressed", String(!!at));
  b.querySelector(".later-at").textContent = at ? fmtTime(laterLocal(at)) : "";
  b.title = at ? `Your next message is scheduled for ${laterFmt(at)}. Click to change` : "Send later (or type /later 3h …)";
}
// the quick picks: [label, () => the time on the database's clock]
function laterPicks() {
  const now = new Date(), y = now.getFullYear(), mo = now.getMonth(), d = now.getDate(), local = (day, h) => () => new Date(y, mo, day, h, 0).getTime() + CLOCK.off;
  const monday = (8 - now.getDay()) % 7 || 7;
  return [DEMO && ["In 20 seconds (demo)", () => nowSrv() + 20e3], ["In 1 hour", () => nowSrv() + 3600e3],
    new Date(y, mo, d, 20, 0) - now > LATER_MIN && ["Tonight", local(d, 20)],
    ["Tomorrow morning", local(d + 1, 9)], monday > 1 && ["Monday morning", local(d + monday, 9)]].filter(Boolean);
}
// as menu entries (beside each its time alone: the name says the day); pick(at) gets the time, at: what it is set to now,
// quote: the message it is about
const laterPickItems = (title, pick, { at = 0, quote, ok } = {}) => [
  ...laterPicks().map(([label, when]) => ({ label, value: fmtTime(laterLocal(when())), icon: "clock", run: () => pick(when()) })),
  { label: "Pick a day and time…", icon: "calendar", run: async () => { const v = await laterCustom(title, { at, quote, ok }); if (v) pick(v); } },
];
const laterSet = (k, at) => { LATER.next[k] = at; laterDraw(k); $(CMP[k].ta).focus(); }; // the next message from box k goes out then (0: right away)
const laterWords = (k) => { const text = $(CMP[k].ta).value.trim(); return text && fmQuote({ icon: "chat", text }); }; // what is in the box already
function laterMenu(k, b) {
  if (boxShut($(CMP[k].ta))) return laterList(k); // (where I may not write there is no next message, only what I scheduled before)
  const now = LATER.next[k], s = laterSrv(k), n = laterMine(s, k).length;
  openMenu(cbAnchor(b), [ // (composer drawer: from ^ when it's in there)
    ...laterPickItems("Send the next message later", (at) => laterSet(k, at), { at: now, quote: () => laterWords(k) }),
    now > 0 && { label: "Send right away", icon: "x", hint: "Not scheduled any more", run: () => laterSet(k, 0) },
    "-", { label: "Scheduled messages…", icon: "list", value: n ? String(n) : "", run: () => laterList(k) },
  ], { kind: "later", side: "top", head: { title: "Send the next message later", sub: now ? "Set for " + laterFmt(now) : "Hive sends it by itself", icon: "clock" } });
}
// a date and time in this device's time zone → database-clock ms, or 0. at: what it is set to now
function laterCustom(title, { at = 0, quote = null, ok = "Schedule" } = {}) {
  const hour = new Date(Date.now() + 2 * 36e5);
  hour.setMinutes(0, 0, 0);
  // (the quick ones are in the menu this comes from too: it starts on a time of your own)
  const when = fmWhen({ title: "When", look: "rows", options: laterPicks().map(([label, f]) => ({ label, at: f })), value: at || hour.getTime() + CLOCK.off, now: nowSrv, min: laterMin(), max: LATER_MAX,
    say: (ms) => `Shows ${whenText(ms)}, in ${fmtIn(ms - Date.now())}`, soon: `At least ${DEMO ? "10 seconds" : "a minute"} ahead`, late: "At most 30 days ahead" });
  return dialogBox({ id: "dlgLater", title, sub: "It's stored now and shows then, even if you're offline.", icon: "alarm", size: "md",
    body: [quote && quote(), when, mkEl("span", { class: "fm-hint" }, "Your time zone: " + laterTz())],
    acts: [{ label: "Cancel", close: true }, { label: ok, primary: true, run: () => when.ok() && when.value }] }).done.then((v) => v || 0);
}
// my messages that wait: here (this channel with its threads, or this thread), or in every channel
export function laterList(k) {
  const s = laterSrv(k);
  if (!s) return;
  const c = k === "thread" ? null : s.channels.get(s.current), t = k === "thread" ? curThread() : null, state = new Map(); // state: message → what is happening to it, or went wrong
  const here = s.dm ? dmTitle(s) : t ? t.name : c ? "#" + c.name : "Here", box = mkEl("div", { class: "later-days" });
  let all = false;
  const say = (m, text, bad) => { if (text) state.set(m.id, { text, bad }); else state.delete(m.id); draw(); };
  const act = async (m, [busy, done, fail], fn) => {
    if (state.has(m.id) && !state.get(m.id).bad) return;
    say(m, busy);
    try { await fn(); say(m); toast(done); } catch (e) { if (!e || !e.quiet) console.error(e); say(m, fbText(e, fail), true); }
  };
  const move = (x, m) => (at) => act(m, ["Moving…", "Moved to " + laterFmt(at), "Not moved"], () => laterRepost(x, m, at));
  const menu = (x, m) => () => [
    { label: "Change the time", icon: "clock", sub: () => laterPickItems("Change the time", move(x, m), { at: m.lat, quote: () => fmQuote({ icon: "alarm", when: laterFmt(m.lat), text: snippet(m, 240) }), ok: "Move it" }) },
    { label: "Edit the text…", icon: "edit", run: () => ask({ title: "Edit the message", hint: "Shows " + laterFmt(m.lat), icon: "edit", label: "Message", value: m.t, rows: 3, max: myMaxLen(x, m.lch), emoji: true, ok: "Save", need: !(m.files && m.files.length), fb: { busy: "Saving…", done: "Saved", fail: "Not saved" }, run: (v) => (v === m.t ? true : laterRepost(x, m, m.lat, v)) }).then(draw) },
    { label: "Send now", icon: "send", run: () => act(m, ["Sending…", "Sent", "Not sent"], () => laterRepost(x, m, 0)) },
    all && { label: "Go to the channel", icon: "arrow", run: () => { w.close(); openServer(x.id, m.lch); } },
    "-", { label: "Delete", icon: "trash", danger: true, run: () => act(m, ["Deleting…", "Deleted. Nobody gets it", "Not deleted"], async () => { laterStill(m); await laterCancel(x, m); }) },
  ];
  const row = ({ s: x, m }) => {
    const th = m.th && x.thr && x.thr.byId.get(m.th), ch = x.channels.get(m.lch), st = state.get(m.id);
    const where = [all && (x.dm ? dmTitle(x) : `${x.name} › #${ch ? ch.name : "?"}`), th && !t && th.name].filter(Boolean).join(" › ");
    return { id: m.id, cls: "later-row", title: fmtTime(laterLocal(m.lat)), badges: [mkEl("span", { class: "ls-s" }, "in " + fmtIn(m.lat - nowSrv())), st && !st.bad && st.text], menu: menu(x, m),
      body: [mkEl("p", {}, snippet(m, 300)), where && mkEl("span", { class: "ls-s" }, th && !t && icon("thread"), where), st && st.bad && mkEl("p", { class: "fm-say bad" }, st.text)] };
  };
  // the first one: a time for what is written next in this box
  const first = async () => { const at = await laterCustom("Send the next message later", { at: LATER.next[k], quote: () => laterWords(k) }); if (at) { w.close(); laterSet(k, at); } };
  const draw = () => {
    const list = all ? laterAll() : laterMine(s, k).map((m) => ({ s, m })), days = new Map(), spot = focusSpot(box), shut = boxShut($(CMP[k].ta));
    for (const x of list) { const day = dayValue(laterLocal(x.m.lat)); if (!days.has(day)) days.set(day, []); days.get(day).push(x); }
    box.replaceChildren(...[...days].map(([day, l]) => fmGroup({ title: dayText(day) }, l.map((x) => lsRow(row(x))))),
      ...(list.length ? [] : box._scan ? [lsWait(2)] : [lsEmpty({ icon: "alarm", title: all ? "Nothing scheduled" : `Nothing scheduled in ${here}`, text: shut ? "What you send later waits here until it goes out." : "Pick when your next message goes out, or type /later 3h and the message.", act: !shut && { label: "Pick a time…", primary: true, run: first } })]),
      ...(all && !box._scan && moreToScan() ? [scanMore(() => boxScan(box, 5, () => false, draw, draw))] : []));
    emojify(box);
    if (spot) focusBack(box, spot);
  };
  // (what is scheduled elsewhere is in messages that may not be loaded yet: the newest ones of every channel are fetched)
  const tabs = lsTabs({ label: "Where", look: "seg", cls: "later-where", tabs: [{ id: "here", label: here }, { id: "all", label: "Everywhere" }], on: "here", set: (id) => { all = id === "all"; draw(); if (all) boxScan(box, 0, () => false, draw, draw); } });
  const w = dialogBox({ id: "dlgLaterList", title: "Scheduled messages", sub: "Stored already: they show on time even if you're offline.", icon: "alarm", size: "md", focus: "none", onclose: () => clearInterval(timer),
    body: [tabs, box, mkEl("span", { class: "fm-hint" }, "Your time zone: " + laterTz())] });
  const timer = setInterval(() => { if (!menuEl) draw(); }, 15000); // (the time passes, and one of them goes out)
  draw();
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
      mkEl("span", { class: "later-ico", ico: "alarm" }), mkEl("span", { class: "later-at" }));
    b.onclick = () => laterMenu(k, b);
    $(CMP[k].btn).before(b);
    // a line above the box (not in it: the box has no room to spare)
    const chip = mkEl("div", { id: k === "thread" ? "tLaterChip" : "laterChip", class: "later-bar", hidden: true },
      mkEl("button", { type: "button", class: "link-btn", onclick: () => laterList(k) }, mkEl("span", { ico: "alarm" }), " ", mkEl("span", { class: "later-chip-txt" })));
    $(CMP[k].form).before(chip);
    $(CMP[k].ta).addEventListener("input", () => laterDraw(k));
    laterDraw(k);
  }
  setInterval(laterChips, 1500); // channel / thread switches, deletes from my other devices
  document.addEventListener("visibilitychange", () => { if (!document.hidden) laterTick(); }); // timers in hidden tabs run late
  if (DEMO) window.hiveLater = { LATER, laterOf, laterParse, laterCmd, laterCheck, laterTick, laterMine, laterRepost, laterCancel, laterList, laterChips, laterBase };
}

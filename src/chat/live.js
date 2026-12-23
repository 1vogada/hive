import { clean } from "../shared/basics.js";
import { isBotIn } from "../shared/governance.js";
import { CLOCK, PRES_CACHE, presenceSigOk, signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { sealLive, unsealLive } from "../protected/keys.js";
import { cur } from "../render/render.js";
import { renderMembers, renderTyping } from "../render/members.js";
import { seenReack } from "./seen-heads.js";
import { friendPresence } from "../dm/friend-online.js";
import { prefs } from "../settings/prefs.js";
import { myStatus, presenceExtra, presenceOf } from "../settings/status.js";
import { nowSrv } from "../features/disappearing.js";
import { homeSoon } from "../dm/home.js";
import { CALL, callPresence, callsIn } from "../calls/core.js";

// ---------- catch-ups on focus / visibility / online ----------
// The realtime socket brings rows as they come; a catch-up (catchUp, catchUpThreads) reads what it may have missed,
// one request per server plus one per loaded channel (and thread). The socket coming back (SUBSCRIBED) always runs
// one. Focus, visibility and online run one only when something may have been missed: the network came back, the
// socket isn't joined, the tab was hidden 20 s or more (phones sleep, background tabs lose their socket), or the
// last one is over 2 minutes old. So switching between windows doesn't read every loaded channel of every server
// again each time (each read is a request the Supabase project counts).
export const BACK = { hiddenAt: 0, backAt: 0, away: 0 };
document.addEventListener("visibilitychange", () => { // added before main()'s handlers, so they see it
  if (document.hidden) BACK.hiddenAt = Date.now();
  else { BACK.away = BACK.hiddenAt ? Date.now() - BACK.hiddenAt : 0; BACK.backAt = Date.now(); }
});
// key: the server's stamp of that catch-up ("caughtAt": catchUp, "thrCaughtAt": catchUpThreads)
export function catchUpDue(s, ev, key = "caughtAt") {
  const since = Date.now() - (s[key] || 0);
  if (since < 3000) return false; // focus and visibilitychange come together
  if (ev && ev.type === "online") return true;
  if (s.status !== "SUBSCRIBED") return true;
  if (BACK.away >= 20000 && Date.now() - BACK.backAt < 5000) return true;
  return since > 2 * 60e3;
}

// ---------- presence + typing ----------
export async function trackMe(s, now = false) { // now: joining or leaving a call (core/pace.js)
  s.trackedAt = Date.now(); // (bot presence) re-signed every PRES_RESIGN (refreshStatus)
  if (myStatus() === "invisible" && !(CALL.me && CALL.me.s === s)) { if (s.conn.untrack) s.conn.untrack(now); return; } // not in presence at all (but in a call you are there: calls)
  // signed by me (bot presence: presenceSigOk), so nobody else can claim it
  const sl = await sealLive(s, "presence:" + s.id, await signEvent(s, "presence", { n: S.name || "someone", ...presenceExtra(), ...(await callPresence(s)) }));
  if (!sl) { if (s.conn.untrack) s.conn.untrack(); return; } // protected and I don't have its key
  if (S.servers.get(s.id) === s) s.conn.track(sl.iv, sl.ct, now); // (left or removed meanwhile: the socket is closed)
}
export async function onPresence(s, list) {
  s.lastPresence = list; // to redraw after my own status changes
  const seq = (s.presSeq = (s.presSeq || 0) + 1); // a newer sync that finishes first wins (bot presence)
  const out = [], seen = new Set();
  const invisible = myStatus() === "invisible";
  // (bot presence) decrypt and check every entry first: signed ones count first, and once a uid's presence came signed
  // (s.presSigned) an unsigned one claiming it is ignored; a bot's (AI member's) only counts signed
  const got = [], now = Date.now() + CLOCK.off;
  s.presSigned ||= new Set();
  for (const p of list) {
    try {
      const m = await unsealLive(s, "presence:" + s.id, p.iv, p.ct);
      if (!m || typeof m.s !== "string") continue;
      const v = await presenceSigOk(s.id, m, now, PRES_CACHE);
      if (!v.ok && v.why !== "unsigned") continue; // forged, someone else's key, or too old
      if (v.ok) s.presSigned.add(m.s);
      got.push({ m, signed: v.ok, row: { s: m.s, n: clean(m.n, 30) || "someone", ...presenceOf(m) } }); // (one that can't be read is left out here, by itself)
    } catch {}
  }
  got.sort((a, b) => b.signed - a.signed);
  for (const { m, signed, row } of got) {
    if (!signed && (s.presSigned.has(m.s) || isBotIn(s.g, m.s))) continue;
    if (seen.has(m.s) || (invisible && m.s === s.me)) continue;
    seen.add(m.s);
    out.push(row);
  }
  await callsIn(s, got.filter((x) => x.signed && x.m.call).map((x) => x.m), seq); // who is in which call (calls)
  if (seq !== s.presSeq) return;
  out.sort((a, b) => (a.idle - b.idle) || a.n.localeCompare(b.n));
  if (invisible) out.push({ s: s.me, n: S.name || "someone", st: "invisible", idle: false, cs: prefs.custom }); // only I see me
  const had = new Set((s.members || []).map((x) => x.s));
  if (out.some((x) => x.s !== s.me && !had.has(x.s))) seenReack(s); // someone came online: how far I've read (seen heads)
  s.members = out;
  // the member list is drawn again only when this sync changed it: a presence re-signed every PRES_RESIGN with the
  // same status changes nothing on screen. (The list also shows timeouts: one that ran out since it was drawn does.)
  const key = JSON.stringify(out), same = key === s.presKey && !timeoutEnded(s);
  s.presKey = key;
  if (S.current === s.id && !same) renderMembers();
  friendPresence(s); // (friend is online)
  if (s.dm) homeSoon(); // friends' online dots
}
// a timeout that ended after the member list was last drawn for this server (memberRow shows a timer while it lasts)
const timeoutEnded = (s) => !!(s.g && s.g.timeouts) && [...s.g.timeouts.values()].some((t) => t.until <= nowSrv() && t.until > (s.memAt || 0));
export async function onTyping(s, p) {
  let m;
  try { m = await unsealLive(s, "typing:" + s.id, p.iv, p.ct); } catch { return; }
  if (m.s === s.me) return;
  clearTimeout((s.typing.get(m.s) || {}).timer);
  const timer = setTimeout(() => { s.typing.delete(m.s); renderTyping(); }, 5000);
  s.typing.set(m.s, { n: clean(m.n, 30) || "someone", c: m.c, timer });
  renderTyping();
}
let lastTyping = 0;
export function setLastTyping(t) { lastTyping = t; } // (boot: a sent message ends the typing; an imported variable can't be assigned to)
export async function sendTyping(s = cur(), chId = s && s.current) {
  if (!prefs.chat.typing || !s || !chId || Date.now() - lastTyping < 3000) return; // (chat box settings)
  lastTyping = Date.now();
  const sl = await sealLive(s, "typing:" + s.id, { n: S.name, s: s.me, c: chId });
  if (sl) s.conn.typing(sl.iv, sl.ct);
}

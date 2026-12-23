import { clean, LONG_MAX, MAX_LEN, UID_RE } from "./basics.js";

// ---------- shared rules: messages ----------
// (src/shared/: the app and the MCP server both run this, see src/README.md)
// What a row in a channel may carry and do: text limits, edits and deletes, checklists, polls, timers.
// how much text a message (or edit) may carry: LONG_MAX when its signed sender had Send long messages at
// that row (owned servers), or in a DM; else MAX_LEN. Longer text is cut, not dropped.
export const textLimit = (gate) => (gate && gate.lm ? LONG_MAX : MAX_LEN);
// an edit, delete or reaction (f) gets its gate's verdict: v signed, sec the server has an owner, mm Manage messages
export function govFx(f, gate, p) {
  f.v = gate.ok; f.sec = gate.sec; f.mm = gate.mm;
  f.lme = gate.ok && typeof p.lme === "string" ? p.lme : null;
}
// edit (and delete) of msg by f's sender: a signed message only by its signer; an unsigned one by the
// same sender id while nobody owns the server, never after (moderators can still delete it)
export function mayEdit(msg, f) {
  if (msg.v) return !!f.v && f.s === msg.s;
  if (f.sec) return false;
  // msg.ls = the message's original sender id: govMsg swaps my own old messages over to my new uid,
  // so edits/deletes I made before signing (f.s = that old id) must still match it
  return f.s === msg.s || (!!msg.ls && f.s === msg.ls) || (!!f.lme && f.lme === (msg.ls || msg.s));
}
export const mayDelete = (msg, f) => mayEdit(msg, f) || (!!f.sec && !!f.v && !!f.mm);
// a row of channel c that isn't encrypted: an open channel, or one from before the channel was encrypted
export const rowPlain = (c, id) => !!c && (c.plain || (c.encAt > 0 && Number(id) < c.encAt));
// a message with files (view-once ones included)
export const anyFiles = (p) => (Array.isArray(p.f) && p.f.length > 0) || (Array.isArray(p.vf) && p.vf.length > 0); // gateEvent: Attach files
// a reaction: emoji characters only
export const ONE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
// disappearing messages (src/features/disappearing.js): a channel's timers, an event that only sets the timer, a row's expiry
export const TTL_STEPS = [0, 300, 3600, 28800, 86400, 604800]; // off, 5 min, 1 h, 8 h, 1 day, 7 days
export const ttlOnly = (m) => "ttl" in m && !("slow" in m) && !("ann" in m);
export const DATE_MAX = 864e13; // the last moment that can be written as a date: a time after it (a changed app's) is no time at all
export const expField = (v) => (Number.isFinite(v) && v > 0 && v <= DATE_MAX ? Math.round(v) : 0);
// a channel's notification type (src/channels/notify-types.js)
export const CH_MODES = ["normal", "silent", "important"];
// what turning edit history on warns about (Server settings, and the MCP server's proposals)
export const EH_WARN = "People edit messages to fix mistakes or to take back something they regret sharing. Turning this on shows everyone what they wrote before. Only turn it on where it's really needed, for example to keep evidence for moderation.";

// --- polls (src/features/polls.js)
export const POLL_MAX = 10, POLL_GRACE = 5000; // a vote clicked just before the end may get its row a moment later
export function cleanPoll(p) {
  if (!p || typeof p !== "object" || !Array.isArray(p.a)) return null;
  const a = p.a.slice(0, POLL_MAX).map((x) => clean(x, 100));
  if (a.length < 2 || a.some((x) => !x)) return null;
  return { q: clean(p.q, 300) || "Poll", a, multi: p.multi === true, end: Number.isFinite(p.end) && p.end > 0 && p.end <= DATE_MAX ? p.end : null, ...(p.anon === true ? { anon: true } : {}) };
}

// --- events (src/features/events.js): something planned, on a message whose poll asks who comes
export const EVT_TITLE = 100, EVT_DESC = 500, EVT_PLACE = 100, EVT_ANSWERS = ["Coming", "Maybe", "Can't come"];
export const EVT_AHEAD = 5 * 366 * 864e5, EVT_LONG = 60 * 864e5;
// {t: title, at: ms, end: ms | null, w: where, d: description}, or null when bad
export function cleanEvent(x) {
  if (!x || typeof x !== "object" || !Number.isInteger(x.at) || x.at < 1e12 || x.at > Date.now() + EVT_AHEAD) return null;
  const t = clean(x.t, EVT_TITLE), end = Number.isInteger(x.end) && x.end > x.at && x.end - x.at <= EVT_LONG ? x.end : null;
  return t ? { t, at: x.at, end, w: clean(x.w, EVT_PLACE), d: String(typeof x.d === "string" ? x.d : "").replace(/\r/g, "").trim().slice(0, EVT_DESC) } : null;
}
export const evtOver = (e) => e.end || e.at + 36e5; // when it is over: an hour after it starts when nobody said

// --- games (src/plugins/games.js, docs/games.md): a message that is a game of a plugin
export const GAME_TITLE = 80, GAME_SETUP = 6000, GAME_MOVE = 300, GAME_STATUS = 80, GAME_SEATS = 8;
// {p: plugin id, g: the game's name, t: title, n: seats (0: everyone), d: setup (the plugin's own text)}, or null when bad
export function cleanGame(x) {
  if (!x || typeof x !== "object" || typeof x.p !== "string" || !/^[a-z0-9-]{2,40}$/.test(x.p) || typeof x.g !== "string" || !/^[a-z][a-z0-9]{1,15}$/.test(x.g)) return null;
  const t = clean(x.t, GAME_TITLE), d = typeof x.d === "string" ? x.d : "";
  return t && Number.isInteger(x.n) && x.n >= 0 && x.n <= GAME_SEATS && d.length <= GAME_SETUP ? { p: x.p, g: x.g, t, n: x.n, d } : null;
}

// --- tasks (src/features/tasks.js): who a checklist item or an issue is for, and its day
// "as" of a "check" or "issue" row: {u: uid | null, d: "YYYY-MM-DD" | null} (both null: nobody's any more), or null when bad.
// d is a day, not a moment, so it is the same day in every time zone
export const isDay = (d) => { const t = new Date(d + "T00:00:00Z"); return !isNaN(t) && t.toISOString().startsWith(d); }; // (31 February is none: some browsers take it for 3 March, others for nothing)
export function cleanTask(x) {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const u = x.u ?? null, d = x.d ?? null;
  if (u !== null && !(typeof u === "string" && UID_RE.test(u))) return null;
  if (d !== null && !(typeof d === "string" && /^20\d\d-\d\d-\d\d$/.test(d) && isDay(d))) return null;
  return { u, d };
}

// --- checklists (src/features/checklists.js)
export const CL_MAX = 30, CL_ITEM = 100, CL_TITLE = 200, CL_ADD = 10;
export const CL_KEY = /^(\d{1,2}|\d{1,18}\.\d{1,2})$/;
export function cleanChecklist(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.i)) return null;
  const i = x.i.slice(0, CL_MAX).map((y) => clean(y, CL_ITEM));
  if (!i.length || i.some((y) => !y)) return null;
  return { t: clean(x.t, CL_TITLE) || "Checklist", i, open: x.open === true };
}
// the message text that goes with it (2,000 characters at most: what every app shows of a message)
export const clText = (cl) => ("☑️ " + cl.t + "\n" + cl.i.map((x) => "☐ " + x).join("\n")).slice(0, 2000);
// the list as it is now, as text (forwarding, the MCP's text)
export const clNowText = (cl, items) => "☑️ " + cl.t + "\n" + items.map((x) => (x.done ? "✅ " : "☐ ") + x.t).join("\n");
// one "check" row (p: its payload; rid, at: its row id and created_at; f: govFx's {v, sec, mm, lme}) -> what of it
// counts, or null: {ref, rid, at, s, n, v, sec, mm, lme, op: "tick" | "task" | "add" | "rm" | "back",
// key + on | key + as | add | rm}
export function clEvent(p, rid, at, f) {
  const ref = String(p.ref ?? ""), id = Number(rid);
  if (!/^\d{1,18}$/.test(ref) || !Number.isFinite(id) || Number(ref) >= id) return null; // only about an earlier row
  const e = { ref, rid: id, at: String(at || ""), s: String(p.s || ""), n: clean(p.n, 30) || "someone", v: !!f.v, sec: !!f.sec, mm: !!f.mm, lme: f.lme || null };
  if (!e.s) return null;
  if (typeof p.i === "string" && CL_KEY.test(p.i) && typeof p.on === "boolean") return { ...e, op: "tick", key: p.i, on: p.on };
  if (typeof p.i === "string" && CL_KEY.test(p.i) && p.as) { // (tasks) signed only
    const as = f.v ? cleanTask(p.as) : null;
    return as ? { ...e, op: "task", key: p.i, as } : null;
  }
  if (Array.isArray(p.add)) {
    const add = p.add.slice(0, CL_ADD).filter((y) => typeof y === "string").map((y) => clean(y, CL_ITEM)).filter(Boolean);
    return add.length ? { ...e, op: "add", add } : null;
  }
  if (Array.isArray(p.rm)) {
    const rm = [...new Set(p.rm.slice(0, CL_MAX * 2).filter((y) => typeof y === "string" && CL_KEY.test(y)))];
    return rm.length ? { ...e, op: p.un === true ? "back" : "rm", rm } : null; // (un: taken back)
  }
  return null;
}
// e (a clEvent) joins l, the events kept of its list: false when it changes nothing. They are judged later (clState), so
// nobody's may push out somebody else's: of each person's, only the newest tick and the newest task of an item stay, and
// the newest CL_EVS of ticks, of tasks and of the rest. The same rows leave the same events, whatever order they come in
export const CL_EVS = 3000;
export function clKeep(l, e) {
  let n = 0, same = null, first = null;
  for (const x of l) {
    if (x.v !== e.v || (x.v && x.s !== e.s) || (e.key ? x.op !== e.op : x.key)) continue; // (unsigned ones may be anybody's: all of them together)
    if (x.rid === e.rid) return false;
    n++;
    if (e.key && x.key === e.key) same = x;
    if (!first || x.rid < first.rid) first = x;
  }
  const old = same || (n < CL_EVS ? null : first);
  if (old && old.rid > e.rid) return false;
  if (old) l.splice(l.indexOf(old), 1);
  l.push(e);
  return true;
}
// msg: the checklist's message (govMsg's v, s, ls), cl: its cleanChecklist, evs: its clEvents in any order ->
// [{key, t, done, by: {s, n, at} (who ticked it) | null, add: {s, n, at} (who added it later) | null,
//   task: {u, d, s, n, at, rid} (who it is for, its day, and who said so) | null}]
export function clState(msg, cl, evs) {
  const items = cl.i.map((t, j) => ({ key: String(j), t, done: false, by: null, add: null, task: null }));
  const byKey = new Map(items.map((x) => [x.key, x])), gone = new Map(); // gone: item -> who took it off
  let live = items.length;
  for (const e of [...evs].sort((a, b) => a.rid - b.rid)) {
    if (e.op === "tick") {
      const x = byKey.get(e.key);
      if (x) { x.done = e.on; x.by = e.on ? { s: e.s, n: e.n, at: e.at } : null; } // (also of an item that is gone: it may come back)
    } else if (e.op === "task") {
      const x = byKey.get(e.key);
      if (x) x.task = e.as.u || e.as.d ? { ...e.as, s: e.s, n: e.n, at: e.at, rid: e.rid } : null;
    } else if (e.op === "add") {
      if (!cl.open && !mayDelete(msg, e)) continue; // mayDelete: the author (mayEdit), or Manage messages
      e.add.forEach((t, j) => {
        if (live >= CL_MAX) return;
        const x = { key: e.rid + "." + j, t, done: false, by: null, add: { s: e.s, n: e.n, at: e.at }, task: null };
        items.push(x); byKey.set(x.key, x); live++;
      });
    } else if (e.op === "rm" && mayDelete(msg, e)) {
      for (const k of e.rm) if (byKey.has(k) && !gone.has(k)) { gone.set(k, e.s); live--; }
    } else if (e.op === "back" && mayDelete(msg, e)) { // where it was, with its tick and whose it is: by who took it off, or with Manage messages
      for (const k of e.rm) if (gone.has(k) && (gone.get(k) === e.s || (e.sec && e.v && e.mm)) && live < CL_MAX) { gone.delete(k); live++; }
    }
  }
  return items.filter((x) => !gone.has(x.key));
}

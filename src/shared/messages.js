import { channelSlug, clean, fitsRe, LONG_MAX, MAX_FILES, MAX_LEN, UID_RE } from "./basics.js";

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
// the words that an edit (p) brings, at most max characters. null: none, so it changes nothing. "" takes the words of a message away, which
// only one with files can be without (editFits)
export const editText = (p, max) => (typeof p.t !== "string" || (p.t && !p.t.trim()) ? null : p.t.slice(0, max));
export const editFits = (t, files) => t != null && (t !== "" || files);
// a row of channel c that isn't encrypted: an open channel, or one from before the channel was encrypted
export const rowPlain = (c, id) => !!c && (c.plain || (c.encAt > 0 && Number(id) < c.encAt));
// a message with files (view-once ones included)
export const anyFiles = (p) => (Array.isArray(p.f) && p.f.length > 0) || (Array.isArray(p.vf) && p.vf.length > 0); // gateEvent: Attach files
// Images we are willing to show inline. SVG is left out on purpose: decrypted files are blob:
// URLs on our own origin, so we never render or open anything that could run script.
export const IMG_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
export const isImage = (f) => IMG_TYPES.has(f.type);
export const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/ogg", "video/quicktime"]);
export const isVideo = (f) => VIDEO_TYPES.has(f.type);
// an entry of a message's files as it is kept, null when nobody could fetch or open it
export function cleanFile(f, plain, serverId) {
  if (!f || typeof f.p !== "string" || !f.p.startsWith(serverId + "/") || !/^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/.test(f.p)) return null;
  if (!plain && (typeof f.iv !== "string" || f.iv.length > (f.iv[0] === "k" ? 80 : 40))) return null; // (e<n>: or c<v>.<channel>: in front in protected servers, k<key>: in DMs)
  return {
    p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
    ...(f.b === 1 && /^[0-9a-f]{64}\/[0-9a-f]{32}-/.test(f.p) ? { b: 1 } : {}), // in the big files bucket (trusted accounts)
    type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
    size: Number.isFinite(f.size) ? f.size : 0,
    w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
  };
}
// a reaction: emoji characters only
export const ONE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component})+$/u;
export const EMOJI_TEST = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
export const graphemes = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
// "👍️" and "👍" are the same emoji: drop a trailing VS16 after characters that are emoji by default
export function normEmoji(e) {
  const cps = [...e];
  return cps.length === 2 && cps[1] === "\uFE0F" && /\p{Emoji_Presentation}/u.test(cps[0]) ? cps[0] : e;
}
// exactly one emoji (incl. ZWJ sequences, flags, keycaps, skin tones), normalized, or null
export function oneEmoji(e) {
  if (typeof e !== "string" || !e || e.length > 32 || !ONE_EMOJI.test(e) || !EMOJI_TEST.test(e)) return null;
  if (graphemes) { let n = 0; for (const _ of graphemes.segment(e)) if (++n > 1) return null; }
  return normEmoji(e);
}
// what is about a message that isn't loaded yet (pages come newest first) waits for it and is judged then, by its author. So nobody's may
// push out anybody else's: a hundred reactions kept the author's own delete from counting. Of each person's, the newest `max` of a kind stay
export function waitIn(list, x, max) {
  const own = list.filter((y) => y.s === x.s && y.k === x.k);
  if (own.length >= max) {
    const old = own.reduce((a, b) => (Number(b.rid) < Number(a.rid) ? b : a));
    if (Number(old.rid) > Number(x.rid)) return false;
    list.splice(list.indexOf(old), 1);
  }
  return list.push(x) > 0;
}
// disappearing messages (src/features/disappearing.js): a channel's timers, an event that only sets the timer, a row's expiry
export const TTL_STEPS = [0, 300, 3600, 28800, 86400, 604800]; // off, 5 min, 1 h, 8 h, 1 day, 7 days
export const ttlOnly = (m) => "ttl" in m && !("slow" in m) && !("ann" in m);
export const DATE_MAX = 864e13; // the last moment that can be written as a date: a time after it (a changed app's) is no time at all
export const dateMs = (ms) => Math.max(-DATE_MAX, Math.min(ms, DATE_MAX)); // for writing one down: an invite may end anywhere, and new Date() has no words for a moment outside the calendar
export const expField = (v) => (Number.isFinite(v) && v > 0 && v <= DATE_MAX ? Math.round(v) : 0);
// a channel's notification type (src/channels/notify-types.js)
export const CH_MODES = ["normal", "silent", "important"];
// what turning edit history on warns about (Server settings, and the MCP server's proposals)
export const EH_WARN = "People edit messages to fix mistakes or to take back something they regret sharing. Turning this on shows everyone what they wrote before. Only turn it on where it's really needed, for example to keep evidence for moderation.";

// --- polls (src/features/polls.js)
export const POLL_MAX = 10;
export const POLL_GRACE = 5000; // a vote clicked just before the end may get its row a moment later
// did a vote come too late for this poll? (at: created_at of its row) It doesn't count, and doesn't push out one that does
export const voteLate = (poll, at) => !!(poll && poll.end) && Date.parse(at) > poll.end + POLL_GRACE;
// a vote as it is kept. an: one in an anonymous poll, without a name
export function voteFrom(p, id, at, an) {
  const a = Array.isArray(p.answers) ? [...new Set(p.answers.filter((x) => Number.isInteger(x) && x >= 0 && x < POLL_MAX))] : [];
  return { a, rid: Number(id), at, n: an ? "" : clean(p.n, 30) || "someone", an };
}
// a person's votes with one more, in the order of their rows. poll: null while its message isn't loaded. Nobody knows then which of
// them came too late, so none is dropped (many late ones would push out the one that counts, for whoever scrolls up from there)
export function voteKeep(list, v, poll) {
  let i = list.length;
  while (i && list[i - 1].rid > v.rid) i--;
  list.splice(i, 0, v);
  return poll ? list.filter((x) => !voteLate(poll, x.at)).slice(-50) : list;
}
// the one that counts: the latest from before the end. {n, a: the answers it gives here}, or null (none, or taken back)
export function voteOf(poll, list) {
  const v = list.findLast((x) => x.an === !!poll.anon && !voteLate(poll, x.at)), a = v ? v.a.filter((i) => i < poll.a.length).slice(0, poll.multi ? POLL_MAX : 1) : [];
  return a.length ? { n: v.n, a } : null;
}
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
export const evtPoll = (e) => ({ q: "📅 " + e.t, a: EVT_ANSWERS, multi: false, end: evtOver(e) }); // who comes. Always this, whatever poll a changed app sends with it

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

// --- dice (src/features/dice.js): a /roll result, {spec: "2d6+3", sides: 6, rolls: [4, 6], mod: 3, total: 13}
export const DICE_SIDES = [4, 6, 8, 10, 12, 20, 100];
export const DICE_MAX_N = 20, DICE_MAX_MOD = 999;
export const DICE_RE = /^(\d{1,2})?d(\d{1,3})([+-]\d{1,3})?$/;
// "2d6+3" → {n, sides, mod, spec}; "" → null; anything else → {err}
export function diceParse(raw) {
  const t = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const m = DICE_RE.exec(t);
  if (!m) return { err: "Write dice like d20, 2d6 or 2d6+3" };
  const n = m[1] ? Number(m[1]) : 1, sides = Number(m[2]), mod = m[3] ? Number(m[3]) : 0;
  if (n < 1) return { err: "Roll at least one die" };
  if (n > DICE_MAX_N) return { err: `At most ${DICE_MAX_N} dice at once` };
  if (!DICE_SIDES.includes(sides)) return { err: "Dice have 4, 6, 8, 10, 12, 20 or 100 sides" };
  if (Math.abs(mod) > DICE_MAX_MOD) return { err: `The bonus can be at most ${DICE_MAX_MOD}` };
  return { n, sides, mod, spec: (n > 1 ? n : "") + "d" + sides + (mod ? (mod > 0 ? "+" : "") + mod : "") };
}
// the plain-text fallback: "🎲 2d6+3 → 4 + 6 + 3 = 13", "🎲 d20 → 17", "🎲 d20-2 → 17 − 2 = 15"
export function diceText(d) {
  const parts = d.rolls.map(String);
  if (d.mod) parts.push(String(Math.abs(d.mod)));
  let sum = parts[0];
  for (let i = 1; i < parts.length; i++) sum += (i === d.rolls.length && d.mod < 0 ? " − " : " + ") + parts[i];
  return `🎲 ${d.spec} → ${parts.length > 1 ? sum + " = " + d.total : d.total}`;
}
// a received dice payload, checked: the spec parses, the rolls fit it, the total adds up. Else null (the text shows).
export function cleanDice(x) {
  if (!x || typeof x !== "object" || typeof x.spec !== "string" || x.spec.length > 12) return null;
  const d = diceParse(x.spec);
  if (!d || d.err || d.spec !== x.spec || x.sides !== d.sides || x.mod !== d.mod) return null;
  if (!Array.isArray(x.rolls) || x.rolls.length !== d.n || !x.rolls.every((r) => Number.isInteger(r) && r >= 1 && r <= d.sides)) return null;
  const total = x.rolls.reduce((a, b) => a + b, 0) + d.mod;
  if (x.total !== total) return null;
  return { spec: d.spec, sides: d.sides, rolls: x.rolls.slice(), mod: d.mod, total };
}

// --- forwarded messages (src/chat/forwarding.js) and whiteboards (src/features/whiteboard.js)
// a channel's or thread's id (forwards, saved messages)
export const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
// a forwarded message's fw as msgExtras keeps it: only these fields, each checked
export function cleanFw(f) {
  if (!f || typeof f !== "object") return null;
  return {
    ch: channelSlug(f.ch), n: clean(f.n, 30) || "someone", at: typeof f.at === "string" ? f.at.slice(0, 40) : "",
    tn: clean(f.tn, 100), cid: typeof f.cid === "string" && ID_RE.test(f.cid) ? f.cid : null,
    id: typeof f.id === "string" && /^\d{1,18}$/.test(f.id) ? f.id : null,
    tid: typeof f.tid === "string" && ID_RE.test(f.tid) ? f.tid : null,
    lost: Number.isInteger(f.lost) && f.lost > 0 ? Math.min(f.lost, MAX_FILES) : 0,
    dm: f.dm === 1 ? 1 : 0, // from a DM or group DM (no channel name worth showing)
    far: f.far === 1 ? 1 : 0, // it had been forwarded from another server before: its #names are that server's channels
  };
}
export function cleanWb(o) {
  return o && typeof o === "object" && fitsRe(/^[A-Za-z0-9_-]{16}$/, o.id) && fitsRe(/^[A-Za-z0-9_-]{43}$/, o.k) ? { id: o.id, k: o.k } : null;
}

// --- issues (src/features/issues.js): the messages of a channel in issue mode
export const ISS_ORDER = ["open", "doing", "done", "wontfix"], ISS_REF = /^\d{1,18}$/;
export const ISS_SELF = new Set(["open", "done", "wontfix"]); // what an author may set on their own message
// what an "issue" or "issue-archive" row says (p: its payload; rid, at: its row id and created_at; tri: every member could
// set a status then), kept in box.iss / box.isa / box.ist: message id -> events in row-id order. True when it was kept
export function issKeep(box, p, rid, at, gate, tri) {
  if (!gate.ok) return false; // signed only
  const e = { rid, at, s: String(p.s || ""), mm: gate.mm || !gate.sec, tri };
  let kept = false;
  const add = (map, ref, x) => {
    if (!ISS_REF.test(ref) || Number(ref) >= rid) return; // only about earlier rows
    const l = map.get(ref) || [];
    if (l.some((y) => y.rid === rid)) return;
    l.push(x); l.sort((a, b) => a.rid - b.rid);
    const own = l.filter((y) => y.s === x.s); // (judged later, so nobody's may push out anybody else's: of each person's the newest 200 stay)
    if (own.length > 200) l.splice(l.indexOf(own[0]), 1);
    map.set(ref, l);
    kept = true;
  };
  if (p.k === "issue" && p.as) { // (tasks)
    const as = cleanTask(p.as);
    if (as) add(box.ist ||= new Map(), String(p.ref ?? ""), { ...e, n: clean(p.n, 30) || "someone", as });
  } else if (p.k === "issue") {
    if (p.st !== null && !ISS_ORDER.includes(p.st)) return false;
    add(box.iss ||= new Map(), String(p.ref ?? ""), { ...e, st: p.st });
  } else {
    if (!Array.isArray(p.ids)) return false;
    for (const x of p.ids.slice(0, 200)) add(box.isa ||= new Map(), String(x), { ...e, un: p.un === true });
  }
  return kept;
}
// message m's state from them: {st: null when it is no issue, arch, task: who it is for, by: the event that set st, or null}
export function issState(box, m) {
  const own = (e) => !!m.v && e.s === m.s, of = (map) => (map && map.get(m.id)) || [];
  let st = m.iss0 ? "open" : null, arch = false, task = null, by = null;
  const tasks = of(box.ist).filter((e) => e.mm || e.tri || own(e)); // (tasks)
  const given = (e) => { let u = null; for (const t of tasks) if (t.rid < e.rid) u = t.as.u; return u === e.s; }; // it was theirs then
  for (const e of of(box.iss)) if (e.mm || e.tri || (own(e) && ISS_SELF.has(e.st)) || (e.st && given(e))) { st = e.st; by = e; }
  for (const e of of(box.isa)) if (e.mm || own(e)) arch = !e.un;
  const last = tasks[tasks.length - 1];
  if (last && (last.as.u || last.as.d)) task = { ...last.as, s: last.s, n: last.n, at: last.at, rid: last.rid };
  return { st, arch, task, by };
}

// --- cards: what an app draws in the place of a message's words. At most one of them, the first of these that it has
// (renderMsgExtras, then appendMessage; an event has a poll too). The words that came with it are for older apps
export const CARDS = ["evt", "poll", "cl", "game", "wb", "dice", "rp"];
export const cardOf = (m) => CARDS.find((k) => m[k]) || null;
// the card's words, null when it has none: whoever reads for somebody else (a forwarded message, the MCP server) goes by these, or they would
// say what nobody sees. items: a checklist's as they are now (clState)
export function cardText(m, items = null) {
  switch (cardOf(m)) {
    case "evt": return `📅 ${m.evt.t}\n<t:${Math.floor(m.evt.at / 1000)}:F>` + (m.evt.w ? "\n" + m.evt.w : "") + (m.evt.d ? "\n" + m.evt.d : "");
    case "poll": return "📊 " + m.poll.q + "\n" + m.poll.a.map((x) => "- " + x).join("\n");
    case "cl": return clNowText(m.cl, items || m.cl.i.map((t) => ({ t })));
    case "game": return "🎮 " + m.game.t;
    case "wb": return "🎨 Whiteboard";
    case "dice": return diceText(m.dice);
    default: return null;
  }
}
// the addresses in a text that the app shows as GIFs (src/features/gifs.js)
export const GIF_HOST = /^https:\/\/(static\.klipy\.com|media\d?\.tenor\.com|media\d?\.giphy\.com|i\.giphy\.com)\/[^\s]+$/i;
export const gifUrlsIn = (t) => (String(t || "").match(/https:\/\/\S+/g) || []).filter((u) => GIF_HOST.test(u)).slice(0, 4);
// a message that is nothing but one of them: the app shows the picture in the place of the address
export const gifOnly = (m) => !m.edited && m.t.trim() === gifUrlsIn(m.t)[0];

// --- pins, and the thread that a message starts
// what a "pin" row keeps of its message: who wrote it, the words, when, and who pinned it
export const cleanPin = (p, at) => ({ n: clean(p.pn, 30) || "someone", t: typeof p.pt === "string" ? p.pt.slice(0, 300) : "", at: typeof p.pat === "string" ? p.pat : at, by: clean(p.n, 30) });
// a "thread" row: {id: the thread's, ref: the message it hangs off, name, n: who started it}, or null
export const THREAD_NAME_MAX = 100;
export function threadStart(p) {
  const ref = String(p.ref || "");
  return typeof p.id === "string" && ID_RE.test(p.id) && ref && ref.length <= 64 ? { id: p.id, ref, name: clean(p.name, THREAD_NAME_MAX) || "thread", n: clean(p.n, 30) || "someone" } : null;
}

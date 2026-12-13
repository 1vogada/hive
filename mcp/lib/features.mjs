import { clean } from "./core.mjs";
import { authAt, chanOf, iCan, P, RP_GID, rpGroups, rpSafe } from "./gov.mjs";
import { mayDelete } from "./messages.mjs";

// ---------- message features: dice, polls, role picker cards, checklists, issues ----------
// a /roll result (the app's dice): {spec: "2d6+3", sides, rolls: [4, 6], mod: 3, total: 13}, checked like the app does
// (the rolls fit the spec, the total adds up); anything else is dropped and the text ("🎲 2d6+3 → 4 + 6 + 3 = 13") stays
const DICE_RE = /^(\d{1,2})?d(4|6|8|10|12|20|100)([+-]\d{1,3})?$/;
export function cleanDice(x) {
  if (!x || typeof x !== "object" || typeof x.spec !== "string") return null;
  const m = DICE_RE.exec(x.spec);
  if (!m) return null;
  const n = m[1] ? Number(m[1]) : 1, sides = Number(m[2]), mod = m[3] ? Number(m[3]) : 0;
  if (n < 1 || n > 20 || x.sides !== sides || x.mod !== mod || (n > 1 ? String(n) : "") + "d" + sides + (mod ? (mod > 0 ? "+" : "") + mod : "") !== x.spec) return null;
  if (!Array.isArray(x.rolls) || x.rolls.length !== n || !x.rolls.every((r) => Number.isInteger(r) && r >= 1 && r <= sides)) return null;
  const total = x.rolls.reduce((a, b) => a + b, 0) + mod;
  return x.total === total ? { spec: x.spec, sides, rolls: x.rolls.slice(), mod, total } : null;
}
// polls (app.js "5. polls"): {q, a: [2-10 answers], multi, end: ms|null, anon?: true}; votes {k:"vote", ref, answers,
// an?: 1}. Per sender the latest vote (highest row id) from before the end counts, [] takes it back. An anonymous
// poll's votes are signed with a one-off key per voter and poll and carry no name: nobody, this tool included, can
// tell who cast them, so an anonymous poll counts only those (an: 1) and a normal poll only the others.
export const POLL_MAX = 10, POLL_GRACE = 5000;
export function cleanPoll(p) {
  if (!p || typeof p !== "object" || !Array.isArray(p.a)) return null;
  const a = p.a.slice(0, POLL_MAX).map((x) => clean(x, 100));
  if (a.length < 2 || a.some((x) => !x)) return null;
  return { q: clean(p.q, 300) || "Poll", a, multi: p.multi === true, end: Number.isFinite(p.end) && p.end > 0 ? p.end : null, ...(p.anon === true ? { anon: true } : {}) };
}
// one vote event into votes (Map ref -> Map sender -> [{a, id, at, n, an}])
export function addVote(votes, ev) {
  const p = ev.p, ref = String(p.ref || ""), sender = String(p.s || "");
  if (!/^\d{1,18}$/.test(ref) || !sender) return;
  const an = !!(ev.gate && ev.gate.anon);
  const answers = Array.isArray(p.answers) ? [...new Set(p.answers.filter((x) => Number.isInteger(x) && x >= 0 && x < POLL_MAX))] : [];
  let per = votes.get(ref);
  if (!per) votes.set(ref, (per = new Map()));
  const list = per.get(sender) || [];
  list.push({ a: answers, id: Number(ev.id), at: ev.at, n: an ? "" : clean(p.n, 30) || "someone", an });
  list.sort((x, y) => x.id - y.id);
  per.set(sender, list.slice(-50));
}
// the results: {total, counts, voters (names; empty lists in an anonymous poll), mine (answer indexes)}
export function pollTally(poll, per, me) {
  const counts = poll.a.map(() => 0), voters = poll.a.map(() => []), anon = !!poll.anon;
  let total = 0, mine = [];
  if (per) for (const [sender, list] of per) {
    let v = null;
    for (let i = list.length - 1; i >= 0 && !v; i--) if (!!list[i].an === anon && (!poll.end || Date.parse(list[i].at) <= poll.end + POLL_GRACE)) v = list[i];
    if (!v) continue;
    let a = v.a.filter((i) => i < poll.a.length);
    if (!poll.multi) a = a.slice(0, 1);
    if (!a.length) continue;
    total++;
    for (const i of a) { counts[i]++; if (!anon) voters[i].push(v.n); }
    if (!anon && sender === me) mine = a;
  }
  return { total, counts, voters, mine };
}
// hive_read's poll field
export function pollOut(poll, r) {
  const ended = !!poll.end && Date.now() >= poll.end;
  return {
    question: poll.q, ...(poll.anon ? { anonymous: true, note: "Anonymous poll: each vote is signed with a one-off key, so who voted is not known (to this tool either); only the counts." } : {}),
    multiple_answers: poll.multi, ...(poll.end ? { ends_at: new Date(poll.end).toISOString() } : {}), ended, total_votes: r.total,
    answers: poll.a.map((text, i) => ({ text, votes: r.counts[i], percent: r.total ? Math.round((r.counts[i] * 100) / r.total) : 0,
      ...(poll.anon ? {} : { by: r.voters[i] }), ...(r.mine.includes(i) ? { mine: true } : {}) })),
  };
}
// a role picker message's rp field: {g: group id | "*" (every group)}, else null
export const cleanRp = (x) => (x && typeof x === "object" && typeof x.g === "string" && (x.g === "*" || x.g === "welcome" || RP_GID.test(x.g)) ? { g: x.g } : null);
// the picker as it is now (the app draws the card from the current groups too): [{group, pick_one, roles: [{name, mine?}]}]
export function rpView(srv, rp) {
  const g = srv.g, mine = new Set(g.memberRoles.get(srv.me) || []);
  return rpGroups(g).filter((x) => rp.g === "*" || x.id === rp.g).map((x) => ({ group: x.name, pick_one: x.one,
    roles: x.roles.filter((rid) => rpSafe(g, rid)).map((rid) => ({ name: g.roles.get(rid).name, ...(mine.has(rid) ? { mine: true } : {}) })) })).filter((x) => x.roles.length);
}
// Checklists (app.js "checklists"): {k:"msg", t: "☑️ title\n☐ item…" (the plain-text fallback), cl:{t, i: [1-30 items],
// open}} and, in the same room, {k:"check", ref, i: item key, on} (tick / untick: anyone who may post there, the
// latest per item wins), {k:"check", ref, add: [1-10 texts]} (the author, Manage messages, or anyone when cl.open)
// and {k:"check", ref, rm: [item keys]} (the author or Manage messages). Keys: "0".."n-1", then "<add row id>.<j>".
// The rules below are app.js's ">>> checklist rules" (mcp/test.mjs runs both on the same events and compares).
export const CL_MAX = 30, CL_ITEM = 100, CL_TITLE = 200, CL_ADD = 10;
const CL_KEY = /^(\d{1,2}|\d{1,18}\.\d{1,2})$/;
export function cleanChecklist(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.i)) return null;
  const i = x.i.slice(0, CL_MAX).map((y) => clean(y, CL_ITEM));
  if (!i.length || i.some((y) => !y)) return null;
  return { t: clean(x.t, CL_TITLE) || "Checklist", i, open: x.open === true };
}
export const clText = (cl) => ("☑️ " + cl.t + "\n" + cl.i.map((x) => "☐ " + x).join("\n")).slice(0, 2000);
export const clNowText = (cl, items) => "☑️ " + cl.t + "\n" + items.map((x) => (x.done ? "✅ " : "☐ ") + x.t).join("\n");
export function clEvent(p, rid, at, f) {
  const ref = String(p.ref ?? ""), id = Number(rid);
  if (!/^\d{1,18}$/.test(ref) || !Number.isFinite(id) || Number(ref) >= id) return null; // only about an earlier row
  const e = { ref, rid: id, at: String(at || ""), s: String(p.s || ""), n: clean(p.n, 30) || "someone", v: !!f.v, sec: !!f.sec, mm: !!f.mm, lme: f.lme || null };
  if (!e.s) return null;
  if (typeof p.i === "string" && CL_KEY.test(p.i) && typeof p.on === "boolean") return { ...e, op: "tick", key: p.i, on: p.on };
  if (Array.isArray(p.add)) {
    const add = p.add.slice(0, CL_ADD).filter((y) => typeof y === "string").map((y) => clean(y, CL_ITEM)).filter(Boolean);
    return add.length ? { ...e, op: "add", add } : null;
  }
  if (Array.isArray(p.rm)) {
    const rm = [...new Set(p.rm.slice(0, CL_MAX * 2).filter((y) => typeof y === "string" && CL_KEY.test(y)))];
    return rm.length ? { ...e, op: "rm", rm } : null;
  }
  return null;
}
export function clState(msg, cl, evs) {
  const items = cl.i.map((t, j) => ({ key: String(j), t, done: false, by: null, add: null }));
  const byKey = new Map(items.map((x) => [x.key, x])), gone = new Set();
  let live = items.length;
  for (const e of [...evs].sort((a, b) => a.rid - b.rid)) {
    if (e.op === "tick") {
      const x = byKey.get(e.key);
      if (x && !gone.has(x.key)) { x.done = e.on; x.by = e.on ? { s: e.s, n: e.n, at: e.at } : null; }
    } else if (e.op === "add") {
      if (!cl.open && !mayDelete(msg, e)) continue;
      e.add.forEach((t, j) => {
        if (live >= CL_MAX) return;
        const x = { key: e.rid + "." + j, t, done: false, by: null, add: { s: e.s, n: e.n, at: e.at } };
        items.push(x); byKey.set(x.key, x); live++;
      });
    } else if (e.op === "rm" && mayDelete(msg, e)) {
      for (const k of e.rm) if (byKey.has(k) && !gone.has(k)) { gone.add(k); live--; }
    }
  }
  return items.filter((x) => !gone.has(x.key));
}
// what hive_read shows: {title, others_can_add, done, total, items: [{key, text, done, by?, by_id?, at?, added_by?}]}
export function clView(srv, cl, items) {
  return { title: cl.t, others_can_add: cl.open, done: items.filter((x) => x.done).length, total: items.length,
    items: items.map((x) => ({ key: x.key, text: x.t, done: x.done, ...(x.by ? { by: x.by.s === srv.me ? "you" : x.by.n, by_id: x.by.s, at: x.by.at } : {}), ...(x.add ? { added_by: x.add.s === srv.me ? "you" : x.add.n } : {}) })) };
}
// Issue mode (app.js "issue mode"): {k:"issue", ref, st: "open"|"doing"|"done"|"wontfix"|null} and
// {k:"issue-archive", ids: [row ids ≤ 200], un?: true}, signed, in the channel's room; the latest valid one per ref
// (row-id order) wins. Who may (judged at the event's row, like issueRow / issueOf in app.js): anyone with Manage
// messages in the channel (anyone signed in a server nobody owns), every member while issueTriage was "everyone",
// and the message's signed author (open / done / wontfix on their own; archive / unarchive their own). A top-level
// message (not a reply) posted while the channel was in issue mode (as of its row) is "open" by itself. The channel
// setting {issues, issueTriage} needs Manage channels, so only in an owned server (authorize / checkChan: replay.mjs, gov.mjs).
const ISS_ST = new Set(["open", "doing", "done", "wontfix"]), ISS_SELF = new Set(["open", "done", "wontfix"]);
export const issueModeAt = (srv, ch, rowId) => (chanOf(authAt(srv, rowId), ch.id) || {}).issues === true;
// the channel shows issues now (not forum / media channels: their posts are threads)
export const issueOn = (srv, ch) => { const c = chanOf(srv.g, ch.id) || {}; return c.issues === true && (c.type || "text") === "text"; };
export function issueEvent(srv, ch, ev, iss) {
  const p = ev.p, rid = Number(ev.id);
  if (!ev.gate || !ev.gate.ok || !p.s) return; // signed only
  const e = { rid, s: String(p.s), n: clean(p.n, 30) || "someone", at: ev.at, mm: !!ev.gate.mm || !ev.gate.sec, tri: (chanOf(authAt(srv, rid), ch.id) || {}).issueTriage === "everyone" };
  const add = (map, ref, x) => {
    if (!/^\d{1,18}$/.test(ref) || Number(ref) >= rid) return; // only about earlier rows
    const l = map.get(ref) || [];
    if (l.length < 200 && !l.some((y) => y.rid === rid)) { l.push(x); map.set(ref, l); }
  };
  if (ev.kind === "issue") { if (p.st === null || ISS_ST.has(p.st)) add(iss.st, String(p.ref ?? ""), { ...e, st: p.st }); }
  else if (Array.isArray(p.ids)) for (const x of p.ids.slice(0, 200)) add(iss.arch, String(x), { ...e, un: p.un === true });
}
export function issueState(m, iss) {
  const own = (e) => !!m.v && e.s === m.s, byRow = (a, b) => a.rid - b.rid;
  let st = m.iss0 ? "open" : null, arch = false, by = null;
  for (const e of (iss.st.get(m.id) || []).sort(byRow)) if (e.mm || e.tri || (own(e) && ISS_SELF.has(e.st))) { st = e.st; by = e; }
  for (const e of (iss.arch.get(m.id) || []).sort(byRow)) if (e.mm || own(e)) arch = !e.un;
  return { status: st, archived: !!st && arch, ...(by ? { by: by.n, at: by.at } : {}) };
}
// what this MCP server may do to message m now (issueMay / issueMayArchive in app.js); null, or why not
export function issueWhy(srv, ch, m, st) {
  const g = srv.g;
  if (!g.secured || iCan(srv, P.MANAGE_MESSAGES, ch.id) || (chanOf(g, ch.id) || {}).issueTriage === "everyone") return null;
  if (m.v && m.s === srv.me && ISS_SELF.has(st)) return null;
  return st === "doing" ? "Only people with Manage messages can mark an issue In progress (this MCP server lacks it in #" + ch.name + ")."
    : m.v && m.s === srv.me ? "On its own message this MCP server may set open, done or wontfix; clearing the status needs Manage messages."
    : `Only the person who posted message ${m.id}, or someone with Manage messages in #${ch.name}, can change its issue status (this MCP server is neither, and the channel's triage isn't set to everyone).`;
}
export function archiveWhy(srv, ch, m) {
  if (!srv.g.secured || iCan(srv, P.MANAGE_MESSAGES, ch.id) || (m.v && m.s === srv.me)) return null;
  return `Only the person who posted message ${m.id}, or someone with Manage messages in #${ch.name}, can archive it.`;
}

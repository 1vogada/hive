import { clean } from "../../src/shared/basics.js";
import { chanOf, rpGroups, rpSafe } from "../../src/shared/gov-rules.js";
import { P } from "../../src/shared/governance.js";
import { cleanTask, POLL_GRACE, POLL_MAX } from "../../src/shared/messages.js";
import { authAt, iCan } from "./gov.mjs";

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
// (cleanPoll, POLL_MAX, POLL_GRACE: src/shared/messages.js)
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
export function pollTally(poll, per, me, roster = null) {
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
    const who = (roster && (roster.get(sender) || {}).name) || v.n; // (the name that the server knows, as for a message)
    for (const i of a) { counts[i]++; if (!anon) voters[i].push(who); }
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
// The rules (cleanChecklist, clEvent, clState, …) are the app's own: src/shared/messages.js.
// a task's person and day (app: src/features/tasks.js), as hive_read and hive_issues show them
export function taskView(srv, t) {
  if (!t) return {};
  const r = t.u && srv.g.roster.get(t.u);
  return { ...(t.u ? { assigned_to: t.u === srv.me ? "you" : r ? r.name : "someone", assigned_to_id: t.u } : {}), ...(t.d ? { due: t.d } : {}) };
}
// what hive_read shows: {title, others_can_add, done, total, items: [{key, text, done, by?, by_id?, at?, added_by?}]}
export function clView(srv, cl, items) {
  return { title: cl.t, others_can_add: cl.open, done: items.filter((x) => x.done).length, total: items.length,
    items: items.map((x) => ({ key: x.key, text: x.t, done: x.done, ...(x.by ? { by: x.by.s === srv.me ? "you" : x.by.n, by_id: x.by.s, at: x.by.at } : {}), ...(x.add ? { added_by: x.add.s === srv.me ? "you" : x.add.n } : {}), ...taskView(srv, x.task) })) };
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
  if (ev.kind === "issue" && p.as) { const as = cleanTask(p.as); if (as) add(iss.task ||= new Map(), String(p.ref ?? ""), { ...e, as }); }
  else if (ev.kind === "issue") { if (p.st === null || ISS_ST.has(p.st)) add(iss.st, String(p.ref ?? ""), { ...e, st: p.st }); }
  else if (Array.isArray(p.ids)) for (const x of p.ids.slice(0, 200)) add(iss.arch, String(x), { ...e, un: p.un === true });
}
export function issueState(m, iss) {
  const own = (e) => !!m.v && e.s === m.s, byRow = (a, b) => a.rid - b.rid;
  let st = m.iss0 ? "open" : null, arch = false, by = null;
  const tasks = ((iss.task && iss.task.get(m.id)) || []).filter((e) => e.mm || e.tri || own(e)).sort(byRow); // who it was given to
  const given = (e) => { let u = null; for (const t of tasks) if (t.rid < e.rid) u = t.as.u; return u === e.s; };
  for (const e of (iss.st.get(m.id) || []).sort(byRow)) if (e.mm || e.tri || (own(e) && ISS_SELF.has(e.st)) || (e.st && given(e))) { st = e.st; by = e; }
  for (const e of (iss.arch.get(m.id) || []).sort(byRow)) if (e.mm || own(e)) arch = !e.un;
  const last = tasks[tasks.length - 1], task = last && (last.as.u || last.as.d) ? last.as : null;
  return { status: st, archived: !!st && arch, ...(st && task ? { task } : {}), ...(by ? { by: by.n, at: by.at } : {}) };
}
// what this MCP server may do to message m now (issueMay / issueMayArchive in app.js); null, or why not
export function issueWhy(srv, ch, m, st) {
  const g = srv.g;
  if (!g.secured || iCan(srv, P.MANAGE_MESSAGES, ch.id) || (chanOf(g, ch.id) || {}).issueTriage === "everyone") return null;
  if (m.v && m.s === srv.me && ISS_SELF.has(st)) return null;
  if (st && m.iss && m.iss.task && m.iss.task.u === srv.me) return null; // given to it
  return st === "doing" ? "Only people with Manage messages can mark an issue In progress (this MCP server lacks it in #" + ch.name + ")."
    : m.v && m.s === srv.me ? "On its own message this MCP server may set open, done or wontfix; clearing the status needs Manage messages."
    : `Only the person who posted message ${m.id}, or someone with Manage messages in #${ch.name}, can change its issue status (this MCP server is neither, and the channel's triage isn't set to everyone).`;
}
export function archiveWhy(srv, ch, m) {
  if (!srv.g.secured || iCan(srv, P.MANAGE_MESSAGES, ch.id) || (m.v && m.s === srv.me)) return null;
  return `Only the person who posted message ${m.id}, or someone with Manage messages in #${ch.name}, can archive it.`;
}

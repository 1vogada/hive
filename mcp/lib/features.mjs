import { clean, likeYou } from "../../src/shared/basics.js";
import { chanOf, rpGroups, rpSafe } from "../../src/shared/gov-rules.js";
import { P } from "../../src/shared/governance.js";
import { ISS_SELF, issState, POLL_MAX, voteLate } from "../../src/shared/messages.js";
import { postsOnly } from "../../src/shared/rows.js";
import { authAt, iCan } from "./gov.mjs";

// ---------- message features: polls, role picker cards, checklists, issues ----------
// Who did something: the name that the server knows for their id, as for a message (the row's own is whatever its sender wrote
// there: said, only for someone who isn't in the roster). Wherever a tool gives a name, the id stands beside it; "you" is this
// server's own identity, so whoever goes by that name has their id after it, as in the app (otherName)
export const whoIs = (srv, uid, said = "") => {
  const tag = "#" + String(uid).slice(0, 6), n = (srv.g.roster.get(uid) || {}).name || said || tag;
  return uid === srv.me ? "you" : likeYou(n) ? `${n} ${tag}` : n;
};
// polls (app.js "5. polls"): {q, a: [2-10 answers], multi, end: ms|null, anon?: true}; votes {k:"vote", ref, answers,
// an?: 1}. Per sender the latest vote (highest row id) from before the end counts, [] takes it back. An anonymous
// poll's votes are signed with a one-off key per voter and poll and carry no name: nobody, this tool included, can
// tell who cast them, so an anonymous poll counts only those (an: 1) and a normal poll only the others.
// (cleanPoll, POLL_MAX, voteLate: src/shared/messages.js)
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
// the results: {total, counts, voters (names) and ids (theirs; both empty lists in an anonymous poll), mine (answer indexes)}
export function pollTally(poll, per, me, roster = null) {
  const counts = poll.a.map(() => 0), voters = poll.a.map(() => []), ids = poll.a.map(() => []), anon = !!poll.anon;
  let total = 0, mine = [];
  if (per) for (const [sender, list] of per) {
    let v = null;
    for (let i = list.length - 1; i >= 0 && !v; i--) if (!!list[i].an === anon && !voteLate(poll, list[i].at)) v = list[i];
    if (!v) continue;
    let a = v.a.filter((i) => i < poll.a.length);
    if (!poll.multi) a = a.slice(0, 1);
    if (!a.length) continue;
    total++;
    const who = (roster && (roster.get(sender) || {}).name) || v.n; // (the name that the server knows, as for a message)
    for (const i of a) { counts[i]++; if (!anon) { voters[i].push(who); ids[i].push(sender); } }
    if (!anon && sender === me) mine = a;
  }
  return { total, counts, voters, ids, mine };
}
// hive_read's poll field
export function pollOut(poll, r) {
  const ended = !!poll.end && Date.now() >= poll.end;
  return {
    question: poll.q, ...(poll.anon ? { anonymous: true, note: "Anonymous poll: each vote is signed with a one-off key, so who voted is not known (to this tool either); only the counts." } : {}),
    multiple_answers: poll.multi, ...(poll.end ? { ends_at: new Date(poll.end).toISOString() } : {}), ended, total_votes: r.total,
    answers: poll.a.map((text, i) => ({ text, votes: r.counts[i], percent: r.total ? Math.round((r.counts[i] * 100) / r.total) : 0,
      ...(poll.anon ? {} : { by: r.voters[i], by_ids: r.ids[i] }), ...(r.mine.includes(i) ? { mine: true } : {}) })),
  };
}
// the picker as it is now (the app draws the card from the current groups too): [{group, pick_one, roles: [{name, mine?}]}]
export function rpView(srv, rp) {
  const g = srv.g, mine = new Set(g.memberRoles.get(srv.me) || []);
  return rpGroups(g).filter((x) => rp.g === "*" || x.id === rp.g).map((x) => ({ group: x.name, pick_one: x.one,
    roles: x.roles.filter((rid) => rpSafe(g, rid)).map((rid) => ({ name: g.roles.get(rid).name, ...(mine.has(rid) ? { mine: true } : {}) })) })).filter((x) => x.roles.length);
}
export const rpText = (view) => "[role picker] " + (view.length ? view.map((x) => `${x.group}${x.pick_one ? " (pick one)" : ""}: ${x.roles.map((r) => r.name + (r.mine ? " (yours)" : "")).join(", ")}`).join("; ") : "no roles to pick any more") + ". Members pick in the app (server menu → Pick your roles…).";
// Checklists (app.js "checklists"): {k:"msg", t: "☑️ title\n☐ item…" (the plain-text fallback), cl:{t, i: [1-30 items],
// open}} and, in the same room, {k:"check", ref, i: item key, on} (tick / untick: anyone who may post there, the
// latest per item wins), {k:"check", ref, add: [1-10 texts]} (the author, Manage messages, or anyone when cl.open)
// and {k:"check", ref, rm: [item keys]} (the author or Manage messages). Keys: "0".."n-1", then "<add row id>.<j>".
// The rules (cleanChecklist, clEvent, clState, …) are the app's own: src/shared/messages.js.
// a task's person and day (app: src/features/tasks.js), as hive_read and hive_issues show them
export function taskView(srv, t) {
  if (!t) return {};
  return { ...(t.u ? { assigned_to: whoIs(srv, t.u, "someone"), assigned_to_id: t.u } : {}), ...(t.d ? { due: t.d } : {}) };
}
// what hive_read shows: {title, others_can_add, done, total, items: [{key, text, done, by?, by_id?, at?, added_by?, added_by_id?}]}
export function clView(srv, cl, items) {
  return { title: cl.t, others_can_add: cl.open, done: items.filter((x) => x.done).length, total: items.length,
    items: items.map((x) => ({ key: x.key, text: x.t, done: x.done, ...(x.by ? { by: whoIs(srv, x.by.s, x.by.n), by_id: x.by.s, at: x.by.at } : {}), ...(x.add ? { added_by: whoIs(srv, x.add.s, x.add.n), added_by_id: x.add.s } : {}), ...taskView(srv, x.task) })) };
}
// Issue mode (app.js "issue mode"): {k:"issue", ref, st: "open"|"doing"|"done"|"wontfix"|null} and
// {k:"issue-archive", ids: [row ids ≤ 200], un?: true}, signed, in the channel's room; the latest valid one per ref
// (row-id order) wins. Who may (judged at the event's row, like issueRow / issueOf in app.js): anyone with Manage
// messages in the channel (anyone signed in a server nobody owns), every member while issueTriage was "everyone",
// and the message's signed author (open / done / wontfix on their own; archive / unarchive their own). A top-level
// message (not a reply) posted while the channel was in issue mode (as of its row) is "open" by itself. The channel
// setting {issues, issueTriage} needs Manage channels, so only in an owned server (src/shared/gov-check.js).
export const issueModeAt = (srv, ch, rowId) => (chanOf(authAt(srv, rowId), ch.id) || {}).issues === true;
// the channel shows issues now (not forum / media channels: their posts are threads)
export const issueOn = (srv, ch) => (chanOf(srv.g, ch.id) || {}).issues === true && !postsOnly(srv.g, ch.id);
// a message's state for the tools: {status, archived, task?, by_id? and at? (who set the status, and when)}
export function issueState(m, iss) {
  const { st, arch, task, by } = issState(iss, m);
  return { status: st, archived: !!st && arch, ...(st && task ? { task } : {}), ...(by ? { by_id: by.s, at: by.at } : {}) };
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

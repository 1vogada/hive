import { clean } from "../shared/basics.js";
import { POLL_MAX, voteLate } from "../shared/messages.js";
import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { anonVoteKey, CLOCK_WRONG, clockMissed, clockWrong, signEvent } from "../core/identity.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmGroup, fmPick, fmSwitch } from "../kit/form.js";
import { lsLines } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { quietError } from "../server/role-picker.js";
import { ckBeforeSend } from "../channels/keys.js";
import { fillSaid } from "../channels/names.js";
import { youOr } from "../people/profiles.js";
import { scheduleRender } from "../render/log.js";
import { fillInline } from "../render/markdown.js";
import { patchMessage } from "../render/message.js";
import { ensureName } from "../chat/flows.js";
import { sendFor } from "../threads/sending.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { outExp } from "./disappearing.js";
import { postTarget, reactNo } from "../chat/extras.js";

// ---- 5. polls: {k:"msg", t:"📊 <question>", poll:{q, a:[2-10 answers], multi, end: ms|null, anon?: true}}
// Votes: {k:"vote", ref: poll message id, answers:[answer indexes]} in the same room; per sender the
// latest vote (highest row id) from before the end counts; [] takes the vote back.
// Anonymous polls (anon: true): votes are {k:"vote", ref, answers, an: 1} without a name, signed with a one-off
// key for that poll (anonVoteKey), so neither the app nor the stored rows say who voted. They pass the gate on
// their signature alone (gateEvent), so one vote per person rests on honest apps deriving one key per person.
// An anonymous poll counts only an: 1 votes, a normal one only the others. Older apps read anon as a normal
// poll: they count the anonymous votes (as "someone") and their own named votes, which newer apps ignore.
// handleRow / handleThreadRow hook for {k:"vote"}: true when it changed something
export function onVote(box, row, p, gate = null) {
  const ref = String(p.ref || ""), sender = String(p.s || "");
  if (!/^\d{1,18}$/.test(ref) || !sender) return false;
  const answers = Array.isArray(p.answers) ? [...new Set(p.answers.filter((x) => Number.isInteger(x) && x >= 0 && x < POLL_MAX))] : [], m = box.byId.get(ref);
  if (m && voteLate(m.poll, row.created_at)) return false;
  if (!box.votes) box.votes = new Map();
  let per = box.votes.get(ref);
  if (!per) { if (box.votes.size > 5000) return false; per = new Map(); box.votes.set(ref, per); }
  const list = per.get(sender) || [];
  if (list.length >= 50) list.shift();
  const an = !!(gate && gate.anon); // an anonymous poll's vote: no name kept
  list.push({ a: answers, rid: Number(row.id), at: row.created_at, n: an ? "" : clean(p.n, 30) || "someone", an });
  list.sort((x, y) => x.rid - y.rid);
  per.set(sender, list);
  return true;
}
const pollEnded = (poll) => !!poll.end && Date.now() >= poll.end;
// me: whose vote is "mine" (an anonymous poll: my key for it, see renderPoll); voters stays empty in an anonymous poll
export function pollTally(s, box, m, poll, me = s.me) {
  const counts = poll.a.map(() => 0), voters = poll.a.map(() => []);
  let total = 0, mine = [];
  const per = box.votes && box.votes.get(m.id), anon = !!poll.anon;
  if (per) for (const [sender, list] of per) {
    let v = null;
    for (let i = list.length - 1; i >= 0 && !v; i--) if (!!list[i].an === anon && !voteLate(poll, list[i].at)) v = list[i];
    if (!v) continue;
    let a = v.a.filter((i) => i < poll.a.length);
    if (!poll.multi) a = a.slice(0, 1);
    if (!a.length) continue;
    total++;
    for (const i of a) { counts[i]++; if (!anon) voters[i].push(youOr(s, sender, v.n)); }
    if (me && sender === me) mine = a;
  }
  return { counts, voters, total, mine };
}
function fmtUntil(ms) {
  const d = Math.max(0, ms - Date.now()), m = Math.ceil(d / 60000);
  if (m < 60) return m + "m";
  if (m < 48 * 60) return Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : "");
  return Math.round(m / 1440) + "d";
}
const pollTimers = new Map();
export function renderPoll(s, box, m, poll, body, text, log) {
  const ended = pollEnded(poll);
  // anonymous: my vote is the one signed with my key for this poll; until that key is worked out (a few ms, once)
  // nothing shows as mine, then it draws again
  let me = s.me;
  if (poll.anon) {
    const ak = m.local ? null : anonVoteKey(s.id, m.id);
    me = ak && ak.v ? ak.v.uid : null;
    if (ak && !ak.v) ak.then(() => pollRedraw(s, m), () => {});
  }
  const { counts, voters, total, mine } = pollTally(s, box, m, poll, me);
  const card = mkEl("div", { class: "poll" + (ended ? " ended" : "") + (poll.multi ? " multi" : "") + (poll.anon ? " anon" : "") });
  const q = mkEl("div", { class: "poll-q" });
  fillSaid(q, poll.q, s);
  card.append(poll.anon ? mkEl("div", { class: "poll-tag", title: POLL_ANON_INFO }, icon("lock"), " Anonymous poll") : mkEl("div", { class: "poll-tag" }, icon("poll"), " Poll"), q,
    mkEl("div", { class: "poll-sub", text: ended ? "Final results" : poll.multi ? "Select one or more answers" : "Select one answer" }));
  poll.a.forEach((ans, i) => {
    const pct = total ? Math.round((counts[i] * 100) / total) : 0;
    const chosen = mine.includes(i);
    const b = mkEl("button", { type: "button", class: "poll-opt" + (chosen ? " mine" : ""), disabled: ended });
    const bar = mkEl("span", { class: "poll-bar" });
    bar.style.width = pct + "%";
    const lab = mkEl("span", { class: "poll-label" });
    fillInline(lab, ans);
    b.append(bar, mkEl("span", { class: "poll-check", text: chosen ? "✓" : "" }), lab, mkEl("span", { class: "poll-num", text: `${counts[i]} · ${pct}%` }));
    b.title = poll.anon ? `${counts[i]} vote${counts[i] === 1 ? "" : "s"} (anonymous: no names)` : voters[i].length ? voters[i].join(", ") : "No votes yet";
    b.onclick = (e) => {
      e.stopPropagation();
      if (m.local) return toast("The poll is still being sent"); // the local copy turns into the real one in place, same object
      const next = poll.multi ? (chosen ? mine.filter((x) => x !== i) : [...mine, i].sort((x, y) => x - y)) : chosen ? [] : [i];
      castVote(s, m, next);
    };
    card.append(b);
  });
  const foot = mkEl("div", { class: "poll-foot", text: `${total} vote${total === 1 ? "" : "s"}` + (ended ? " · Poll ended" : poll.end ? " · ends in " + fmtUntil(poll.end) : "") });
  if (mine.length && !ended) {
    const undo = mkEl("button", { type: "button", class: "link-btn", text: "Remove vote" });
    undo.onclick = (e) => { e.stopPropagation(); castVote(s, m, []); };
    foot.append(" · ", undo);
  }
  card.append(foot);
  if (poll.anon) card.append(mkEl("div", { class: "poll-anon", text: POLL_ANON_LINE, title: POLL_ANON_INFO }));
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) foot.append(tag); text.replaceWith(card); }
  else body.append(card);
  // redraw when it ends (timers past ~24 days would overflow)
  if (!ended && poll.end && poll.end - Date.now() < 2e9 && !pollTimers.has(m.id)) {
    pollTimers.set(m.id, setTimeout(() => { pollTimers.delete(m.id); pollRedraw(s, m); }, poll.end - Date.now() + 500));
  }
}
// the poll's row drawn again (only it, when that is enough), or its thread's panel
function pollRedraw(s, m) { if (m.th) scheduleThreadRender(); else if (!patchMessage(s, m.vch, m, "vote")) scheduleRender(); }
export async function castVote(s, m, answers, what = "vote") { // true when it was sent
  const no = reactNo(s, m, what); // (an anonymous vote is asked nowhere else: nobody can check whose it is)
  if (no) { toast(no); return false; }
  try { await (m.poll && m.poll.anon ? sendAnonVote(s, m, answers) : sendFor(s, m, { k: "vote", ref: m.id, answers })); return true; }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Vote not counted")); return false; }
}
// what an anonymous poll hides and what it doesn't: on the card, its badge's hover and behind the ? in the window
const POLL_ANON_LINE = "Names aren't shown or stored with the votes. Not hidden: when a vote comes in. One vote per person is up to each app.";
const POLL_ANON_INFO = "Each vote is signed with a one-off key made for this poll from your own key, so neither Hive nor the stored data shows who voted, "
  + "and your votes in different polls can't be linked. Still visible: the time each vote arrives (if only one person is online, that gives it away). "
  + "Roles, bans and timeouts can't be checked for an anonymous vote, and someone running a modified app could vote more than once. "
  + "Older versions of Hive show it as a normal poll; votes made there are not anonymous and don't count here.";
// a vote in an anonymous poll: like sendFor, but signed with my key for this poll and without my name or id
async function sendAnonVote(s, m, answers) {
  const t = m.th ? s.thr && s.thr.byId.get(m.th) : null;
  if (m.th && !t) throw new Error("no thread");
  const chId = t ? t.chId : m.vch || s.current, c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  const room = t ? t.room : c.room;
  await ckBeforeSend(s, chId); // private channel: a new key first when one is due
  const key = await anonVoteKey(s.id, m.id);
  const body = { k: "vote", ref: m.id, answers, an: 1 }; // signEvent adds s = the poll key's id, never mine
  outExp(s, chId, t, body);
  const signed = await signEvent(s, room, body, key), row = await sendSealed(s, room, signed, c.plain ? "plain" : { c: chId });
  await enqueue(s, () => handleRow(s, row, false));
  if (clockMissed(signed, row)) return sendAnonVote(s, m, answers);
  if (clockWrong(signed, row)) throw quietError(CLOCK_WRONG); // (rowTaken can't tell: the row isn't signed as mine)
}
export function openPollDialog(k, question) {
  const chat = postTarget(k);
  if (!chat) return;
  const { s } = chat;
  const q = fmField({ label: "Question", placeholder: "Ask a question", value: question || "", max: 300, rows: 1 });
  const answers = lsLines({ label: "Answers", min: 2, max: POLL_MAX, letters: 100, placeholder: "Answer", add: "Add an answer", hint: `2 to ${POLL_MAX}`, from: q.input });
  const opt = { hours: 24, multi: false, anon: false };
  dialogBox({ id: "dlgPoll", title: "New poll", icon: "poll", size: "md", guard: true, focus: () => (question ? answers.querySelector("input") : q.input),
    body: [q, answers,
      fmPick({ title: "Ends after", look: "chips", value: opt.hours, set: (v) => { opt.hours = v; }, options: [[1, "1 hour"], [4, "4 hours"], [8, "8 hours"], [24, "1 day"], [72, "3 days"], [168, "1 week"], [0, "Never"]] }),
      fmGroup({}, fmSwitch({ title: "More than one answer", desc: "People can tick as many as they like.", set: (on) => { opt.multi = on; } }),
        // (off by default; not in a direct message: the other one would know)
        !(s.dm && s.dm.kind === "dm") && fmSwitch({ title: "Anonymous poll", desc: "Names aren't shown or stored with the votes. Can't be changed after posting.", more: POLL_ANON_INFO, set: (on) => { opt.anon = on; } }))],
    acts: [{ label: "Cancel", close: true }, { label: "Post poll", primary: true, fb: { fail: "Not posted" }, run: async (w) => {
      const ask = clean(q.value, 300), a = answers.values().map((x) => clean(x, 100)).filter(Boolean);
      if (!ask) { q.err("Write a question"); q.input.focus(); return false; }
      if (a.length < 2) { w.say("A poll needs at least two answers."); answers.focus(); return false; }
      if (new Set(a.map((x) => x.toLowerCase())).size !== a.length) { w.say("Two answers are the same."); return false; }
      if (!(await ensureName())) return false;
      const poll = { q: ask, a, multi: opt.multi, end: opt.hours ? Date.now() + opt.hours * 3600e3 : null, ...(opt.anon ? { anon: true } : {}) };
      chat.post({ k: "msg", t: "📊 " + ask, poll });
      return true;
    } }] });
}

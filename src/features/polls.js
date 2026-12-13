import { clean, toast } from "../core/helpers.js";
import { fbText, saveBar } from "../ui/save-bar.js";
import { anonVoteKey, signEvent } from "../core/identity.js";
import { icon } from "../ui/icons.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { ckBeforeSend } from "../channels/keys.js";
import { cur } from "../render/render.js";
import { scheduleRender } from "../render/log.js";
import { fillInline } from "../render/markdown.js";
import { ensureName } from "../chat/flows.js";
import { canPostInThread, curThread, T } from "../threads/rules.js";
import { sendFor } from "../threads/sending.js";
import { scheduleThreadRender } from "../threads/panel.js";
import { sendOptimistic } from "../chat/delivery.js";
import { outExp } from "./disappearing.js";
import { mfEl } from "../chat/extras.js";

// ---- 5. polls: {k:"msg", t:"📊 <question>", poll:{q, a:[2-10 answers], multi, end: ms|null, anon?: true}}
// Votes: {k:"vote", ref: poll message id, answers:[answer indexes]} in the same room; per sender the
// latest vote (highest row id) from before the end counts; [] takes the vote back.
// Anonymous polls (anon: true): votes are {k:"vote", ref, answers, an: 1} without a name, signed with a one-off
// key for that poll (anonVoteKey), so neither the app nor the stored rows say who voted. They pass the gate on
// their signature alone (gateEvent), so one vote per person rests on honest apps deriving one key per person.
// An anonymous poll counts only an: 1 votes, a normal one only the others. Older apps read anon as a normal
// poll: they count the anonymous votes (as "someone") and their own named votes, which newer apps ignore.
const POLL_MAX = 10, POLL_GRACE = 5000; // a vote clicked just before the end may get its row a moment later
export function cleanPoll(p) {
  if (!p || typeof p !== "object" || !Array.isArray(p.a)) return null;
  const a = p.a.slice(0, POLL_MAX).map((x) => clean(x, 100));
  if (a.length < 2 || a.some((x) => !x)) return null;
  return { q: clean(p.q, 300) || "Poll", a, multi: p.multi === true, end: Number.isFinite(p.end) && p.end > 0 ? p.end : null, ...(p.anon === true ? { anon: true } : {}) };
}
// handleRow / handleThreadRow hook for {k:"vote"}: true when it changed something
export function onVote(box, row, p, gate = null) {
  const ref = String(p.ref || ""), sender = String(p.s || "");
  if (!/^\d{1,18}$/.test(ref) || !sender) return false;
  const answers = Array.isArray(p.answers) ? [...new Set(p.answers.filter((x) => Number.isInteger(x) && x >= 0 && x < POLL_MAX))] : [];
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
    for (let i = list.length - 1; i >= 0 && !v; i--) if (!!list[i].an === anon && (!poll.end || new Date(list[i].at).getTime() <= poll.end + POLL_GRACE)) v = list[i];
    if (!v) continue;
    let a = v.a.filter((i) => i < poll.a.length);
    if (!poll.multi) a = a.slice(0, 1);
    if (!a.length) continue;
    total++;
    for (const i of a) { counts[i]++; if (!anon) voters[i].push(v.n); }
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
    if (ak && !ak.v) ak.then(() => (m.th ? scheduleThreadRender() : scheduleRender()), () => {});
  }
  const { counts, voters, total, mine } = pollTally(s, box, m, poll, me);
  const card = mfEl("div", { className: "poll" + (ended ? " ended" : "") + (poll.multi ? " multi" : "") + (poll.anon ? " anon" : "") });
  const q = mfEl("div", { className: "poll-q" });
  fillInline(q, poll.q);
  card.append(poll.anon ? mfEl("div", { className: "poll-tag", title: POLL_ANON_INFO }, icon("lock"), " Anonymous poll") : mfEl("div", { className: "poll-tag" }, icon("poll"), " Poll"), q,
    mfEl("div", { className: "poll-sub", textContent: ended ? "Final results" : poll.multi ? "Select one or more answers" : "Select one answer" }));
  poll.a.forEach((ans, i) => {
    const pct = total ? Math.round((counts[i] * 100) / total) : 0;
    const chosen = mine.includes(i);
    const b = mfEl("button", { type: "button", className: "poll-opt" + (chosen ? " mine" : ""), disabled: ended });
    const bar = mfEl("span", { className: "poll-bar" });
    bar.style.width = pct + "%";
    const lab = mfEl("span", { className: "poll-label" });
    fillInline(lab, ans);
    b.append(bar, mfEl("span", { className: "poll-check", textContent: chosen ? "✓" : "" }), lab, mfEl("span", { className: "poll-num", textContent: `${counts[i]} · ${pct}%` }));
    b.title = poll.anon ? `${counts[i]} vote${counts[i] === 1 ? "" : "s"} (anonymous: no names)` : voters[i].length ? voters[i].join(", ") : "No votes yet";
    b.onclick = (e) => {
      e.stopPropagation();
      if (m.local) return toast("The poll is still being sent"); // the local copy turns into the real one in place, same object
      const next = poll.multi ? (chosen ? mine.filter((x) => x !== i) : [...mine, i].sort((x, y) => x - y)) : chosen ? [] : [i];
      castVote(s, m, next);
    };
    card.append(b);
  });
  const foot = mfEl("div", { className: "poll-foot", textContent: `${total} vote${total === 1 ? "" : "s"}` + (ended ? " · Poll ended" : poll.end ? " · ends in " + fmtUntil(poll.end) : "") });
  if (mine.length && !ended) {
    const undo = mfEl("button", { type: "button", className: "link-btn", textContent: "Remove vote" });
    undo.onclick = (e) => { e.stopPropagation(); castVote(s, m, []); };
    foot.append(" · ", undo);
  }
  card.append(foot);
  if (poll.anon) card.append(mfEl("div", { className: "poll-anon", textContent: POLL_ANON_LINE, title: POLL_ANON_INFO }));
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) foot.append(tag); text.replaceWith(card); }
  else body.append(card);
  // redraw when it ends (timers past ~24 days would overflow)
  if (!ended && poll.end && poll.end - Date.now() < 2e9 && !pollTimers.has(m.id)) {
    pollTimers.set(m.id, setTimeout(() => { pollTimers.delete(m.id); if (m.th) scheduleThreadRender(); else scheduleRender(); }, poll.end - Date.now() + 500));
  }
}
async function castVote(s, m, answers) {
  try { await (m.poll && m.poll.anon ? sendAnonVote(s, m, answers) : sendFor(s, m, { k: "vote", ref: m.id, answers })); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Vote not counted")); }
}
// what an anonymous poll hides and what it doesn't: on the card, its badge's hover and in the poll dialog
const POLL_ANON_LINE = "Names aren't shown or stored with the votes. Not hidden: when a vote comes in. One vote per person is up to each app.";
const POLL_ANON_INFO = "Each vote is signed with a one-off key made for this poll from your own key, so neither Hive nor the stored data shows who voted, "
  + "and your votes in different polls can't be linked. Still visible: the time each vote arrives (if only one person is online, that gives it away). "
  + "Roles, bans and timeouts can't be checked for an anonymous vote, and someone running a modified app could vote more than once. "
  + "Older versions of Hive show it as a normal poll; votes made there are not anonymous and don't count here.";
// a vote in an anonymous poll: like sendFor, but signed with my key for this poll and without my name or id
async function sendAnonVote(s, m, answers) {
  const t = m.th ? s.thr && s.thr.byId.get(m.th) : null;
  if (m.th && !t) throw new Error("no thread");
  const chId = t ? t.chId : s.current, c = s.channels.get(chId);
  if (!c) throw new Error("no channel");
  const room = t ? t.room : c.room;
  await ckBeforeSend(s, chId); // private channel: a new key first when one is due
  const key = await anonVoteKey(s.id, m.id);
  const body = { k: "vote", ref: m.id, answers, an: 1 }; // signEvent adds s = the poll key's id, never mine
  outExp(s, chId, t, body);
  const row = await sendSealed(s, room, await signEvent(s, room, body, key), c.plain ? "plain" : { c: chId });
  await enqueue(s, () => handleRow(s, row, false));
}
export function openPollDialog(k, question) {
  const thread = k === "thread";
  const s = thread ? T.s : cur();
  const t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mfEl("dialog", { className: "mf-dlg poll-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const qIn = mfEl("input", { placeholder: "Ask a question", maxLength: 300, value: question || "", autocomplete: "off" });
  const answers = mfEl("div", { className: "poll-answers" });
  const addBtn = mfEl("button", { type: "button", className: "link-btn", textContent: "+ Add an answer" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const row = (v = "") => {
    const inp = mfEl("input", { placeholder: "Answer", maxLength: 100, value: v, autocomplete: "off" });
    const x = mfEl("button", { type: "button", className: "icon-btn", title: "Remove this answer" }, icon("x"));
    x.onclick = () => { if (answers.children.length > 2) { x.parentElement.remove(); sync(); } };
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim() && inp.parentElement === answers.lastElementChild && answers.children.length < POLL_MAX) { e.preventDefault(); addBtn.click(); } };
    answers.append(mfEl("div", { className: "poll-answer" }, inp, x));
    return inp;
  };
  const sync = () => {
    addBtn.hidden = answers.children.length >= POLL_MAX;
    for (const b of answers.querySelectorAll(".icon-btn")) b.disabled = answers.children.length <= 2;
  };
  addBtn.onclick = () => { row().focus(); sync(); };
  row(); row(); sync();
  const dur = mfEl("select", { className: "mf-select" });
  for (const [v, label] of [[0, "Never ends"], [1, "1 hour"], [4, "4 hours"], [8, "8 hours"], [24, "24 hours"], [72, "3 days"], [168, "1 week"]]) dur.append(mfEl("option", { value: String(v), textContent: label }));
  dur.value = "24";
  const multi = mfEl("input", { type: "checkbox" });
  const anon = mfEl("input", { type: "checkbox", className: "poll-anon-box" }); // off by default; not in a 1:1 DM (the other one would know)
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  form.append(
    mfEl("h3", { textContent: "Create a poll" }),
    mfEl("label", { className: "acc-field" }, mfEl("span", { textContent: "Question" }), qIn),
    mfEl("div", { className: "acc-field" }, mfEl("span", { textContent: "Answers (2 to 10)" }), answers, addBtn),
    mfEl("label", { className: "acc-field poll-dur" }, mfEl("span", { textContent: "Ends after" }), dur),
    mfEl("label", { className: "check" }, multi, mfEl("span", { textContent: "Allow more than one answer" })),
    s.dm && s.dm.kind === "dm" ? null : mfEl("label", { className: "check", title: POLL_ANON_INFO }, anon, mfEl("span", {}, mfEl("b", { textContent: "Anonymous poll" }), mfEl("br"),
      mfEl("small", { className: "muted", textContent: POLL_ANON_LINE + " Can't be changed after posting." }))),
    err,
    saveBar(mfEl("button", { className: "primary", type: "submit", textContent: "Post poll" }), { before: cancel, track: false }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = clean(qIn.value, 300);
    const a = [...answers.querySelectorAll("input")].map((i) => clean(i.value, 100)).filter(Boolean);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!q) return say("Write a question.");
    if (a.length < 2) return say("A poll needs at least two answers.");
    if (new Set(a.map((x) => x.toLowerCase())).size !== a.length) return say("Two answers are the same.");
    if (!(await ensureName())) return;
    const hours = Number(dur.value);
    const poll = { q, a, multi: multi.checked, end: hours ? Date.now() + hours * 3600e3 : null, ...(anon.checked ? { anon: true } : {}) };
    close();
    const t2 = thread ? curThread() : null;
    if (thread ? t2 !== t : (cur() !== s || !s.current)) return toast("The channel changed, poll not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: "📊 " + q, poll });
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  (qIn.value ? answers.querySelector("input") : qIn).focus();
}

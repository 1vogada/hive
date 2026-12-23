import { UID_RE } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { clState } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { isTouch, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmLabel, fmPick, fmQuote } from "../kit/form.js";
import { lsEmpty, lsWait } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { dayStr, dayText, fmDate } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { panelOf, pnHead, pnItem, sidePanel } from "../kit/panel.js";
import { quietError } from "../server/role-picker.js";
import { canSee } from "../channels/private.js";
import { dispName } from "../people/profiles.js";
import { boxFor, loadChannel, loadOlder } from "../chat/incoming.js";
import { away } from "../chat/notifications.js";
import { snippet } from "../chat/files.js";
import { ding } from "../settings/sound-theme.js";
import { sendEvent } from "../chat/actions.js";
import { sendFor } from "../threads/sending.js";
import { inDnd } from "../settings/status.js";
import { notifLevel } from "../settings/notify-levels.js";
import { personItems } from "../ui/choosers.js";
import { jumpToMessage, msgGone } from "../chat/message-links.js";
import { clCanPost } from "./checklists.js";
import { isBlocked } from "../dm/friends.js";
import { dmTitle } from "../dm/names.js";
import { issueMay, issueMode, issueOf } from "./issues.js";
import { openCalendar } from "./events.js";

// ---------- tasks: a checklist item or an issue given to someone, with a day ----------
// A field on the events that were there already, so an app from before this ignores it:
//   {k:"check", ref, i: item key, as: {u, d}}   a checklist item. Who may: anyone who may post there (as for ticking)
//   {k:"issue", ref, as: {u, d}}                an issue. Who may: its author, Manage messages, or everyone
//                                               with open triage. The person it is for may set its status
// u: the uid it is for, d: its day "YYYY-MM-DD" (cleanTask, src/shared/messages.js); null = none, both null = not a
// task any more. Signed only, the latest valid one per item (row-id order) wins. Kept and judged where the ticks and
// the statuses are: clState (x.task), issueOf (i.task).
// "My tasks" (the header's button, /tasks) lists the ones for me out of every server, DM and group, from the loaded
// messages: opening it loads every channel's newest page, "Look further back" older ones. Its badge counts the ones
// due today or late.
const taskWho = (s, u) => { const r = s.g && s.g.roster.get(u); return u === s.me ? "You" : dispName(s, u, r ? r.name : "someone who left"); };
const taskLate = (t, done) => !done && !!t.d && t.d < dayStr();
// the person and the day on a checklist item, an issue or a board card; edit: what a click does (null: may not change it)
export function taskChip(s, t, done, edit) {
  const kids = [t.u ? mkEl("span", { class: "task-who", text: taskWho(s, t.u) }) : null, t.d ? mkEl("span", { class: "task-day" }, icon("calendar"), dayText(t.d)) : null];
  const cls = "task-chip" + (t.u === s.me ? " me" : "") + (taskLate(t, done) ? " late" : "") + (done ? " done" : "");
  const title = (t.u ? "For " + (t.u === s.me ? "you" : taskWho(s, t.u)) : "Due") + (t.d ? (t.u ? ", due " : " ") + dayText(t.d) + (taskLate(t, done) ? " (late)" : "") : "") + ` · set by ${dispName(s, t.s, t.n)}`;
  if (!edit) return mkEl("span", { class: cls, title }, ...kids);
  return mkEl("button", { type: "button", class: cls, title: title + " · click to change", onclick: (e) => { e.stopPropagation(); edit(); } }, ...kids);
}
const taskSend = (s, m, ev) => (m.th ? sendFor(s, m, ev) : sendEvent(s, m.vch, ev));
// give it to someone: key is a checklist item's (null: the message is an issue)
export function taskDialog(s, { m, key, text, task }) {
  const now = task || { u: null, d: null }, sees = (u) => !s.g.secured || !!(permsIn(s.g, u, m.vch) & P.VIEW_CHANNEL), monday = dayStr((8 - new Date().getDay()) % 7 || 7);
  const people = () => {
    const l = personItems(s, { only: (r) => UID_RE.test(r.uid) && (r.uid === now.u || r.uid === s.me || (!s.g.bans.has(r.uid) && sees(r.uid))) }), has = (u) => l.some((x) => x.value === u);
    return [!has(s.me) && { value: s.me, label: "You", icon: "user" }, ...l, now.u && now.u !== s.me && !has(now.u) && { value: now.u, label: taskWho(s, now.u), icon: "user" }].filter(Boolean); // (whoever has it now stays in it, also after leaving)
  };
  // a day, not a moment: a few to click, or one of your own
  const days = [["", "No day"], [dayStr(), "Today"], [dayStr(1), "Tomorrow"], [monday, "Next Monday"]].filter(([v], i, l) => l.findIndex(([x]) => x === v) === i);
  let on = !now.d ? "" : days.some(([v]) => v === now.d) ? now.d : "own";
  const own = fmDate({ aria: "Day", value: now.d || dayStr(7), min: "2000-01-01", max: "2099-12-31", input: () => draw() });
  const who = fmChoose({ label: "Who", items: people, none: "Nobody", value: now.u || "", set: () => draw() }), mine = fmBtn({ label: "Me", icon: "user", tip: "Give it to yourself", run: () => { who.put(s.me); draw(); who.focus(); } });
  const told = mkEl("span", { class: "fm-hint" }), due = mkEl("p", { class: "fm-say", role: "status" });
  const picked = () => ({ u: who.value || null, d: (on === "own" ? own.value : on) || null }), same = (as) => as.u === (now.u || null) && as.d === (now.d || null);
  const draw = () => {
    const as = picked();
    told.textContent = !as.u ? "" : as.u === s.me ? "It's under My tasks." : "They get a message if they have Hive open, and find it under My tasks.";
    mine.hidden = as.u === s.me;
    own.hidden = on !== "own";
    due.textContent = as.d ? new Date(as.d + "T12:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) : ""; due.hidden = !due.textContent;
    w.ready(!same(as) || on === "own", task ? "Nothing changed yet" : "Pick a person or a day");
  };
  const save = async (as) => {
    if (same(as)) return true;
    const gone = msgGone(s, m);
    if (gone) throw quietError(gone);
    await taskSend(s, m, key === null ? { k: "issue", ref: m.id, as } : { k: "check", ref: m.id, i: key, as });
    const nm = as.u && (as.u === s.me ? "you" : taskWho(s, as.u));
    return nm ? `Given to ${nm.length > 20 ? nm.slice(0, 19) + "…" : nm}` : as.d ? "Day set" : "No longer a task";
  };
  const w = dialogBox({ id: "dlgTask", title: task ? "Change person or day" : "Give to someone", icon: "user-plus", size: "md", focus: () => who,
    body: [key === null ? fmQuote({ icon: "issue", text }) : fmQuote({ icon: "checklist", who: m.cl ? m.cl.t : "", text }),
      fmLabel({ label: "Who" }, mkEl("div", { class: "task-pick" }, who, mine), told),
      mkEl("div", { class: "fm-when" }, fmPick({ title: "Due", look: "chips", value: on, options: [...days, ["own", "Another day"]], set: (v) => { on = v; draw(); if (v === "own" && !isTouch) own.input.focus(); } }), own, due)],
    acts: [task && { label: "Take it back", left: true, tip: "Nobody, and no day", fb: { busy: "Saving…", fail: "Not saved" }, run: () => save({ u: null, d: null }) },
      { label: "Cancel", close: true }, { label: "Save", primary: true, fb: { busy: "Saving…", fail: "Not saved" }, run: () => {
        if (on === "own" && !own.value) { own.err(own.input.validity.badInput ? "That day isn't complete" : "Pick a day"); own.input.focus(); return false; }
        return save(picked());
      } }] });
  draw();
}

// ---- my tasks
// one box's tasks for me: [{s, chId, t, m, key, text, task, done}]
function boxTasks(s, chId, box, t, out) {
  for (const ref of box.checks ? box.checks.keys() : []) {
    const m = box.byId.get(ref);
    if (!m || m.deleted || !m.cl) continue;
    for (const x of clState(m, m.cl, box.checks.get(ref))) if (x.task && x.task.u === s.me) out.push({ s, chId, t, m, key: x.key, text: x.t, task: x.task, done: x.done });
  }
  if (!t && issueMode(s, chId)) for (const ref of box.ist ? box.ist.keys() : []) {
    const m = box.byId.get(ref), i = m && issueOf(s, box, m);
    if (i && i.task && i.task.u === s.me) out.push({ s, chId, t, m, key: null, text: snippet(m, 160), task: i.task, done: i.arch || i.st === "done" || i.st === "wontfix" });
  }
}
export function myTasks() {
  const out = [];
  for (const s of S.servers.values()) {
    for (const [chId, box] of s.msgs) if (s.channels.has(chId) && canSee(s, chId)) boxTasks(s, chId, box, null, out);
    if (s.thr) for (const t of s.thr.byId.values()) if (!t.stub && !t.lost && !t.gone && s.channels.has(t.chId) && canSee(s, t.chId)) boxTasks(s, t.chId, t.box, t, out);
  }
  return out.sort((a, b) => a.done - b.done || (a.task.d || "9999").localeCompare(b.task.d || "9999") || b.task.rid - a.task.rid);
}
let taskTimer = 0;
const taskSoon = () => { clearTimeout(taskTimer); taskTimer = setTimeout(renderTasks, 500); };
function renderTasks() {
  const today = dayStr(), open = myTasks().filter((x) => !x.done), n = open.filter((x) => x.task.d && x.task.d <= today).length, b = $("tasksBadge");
  b.hidden = !n;
  b.textContent = n > 99 ? "99+" : String(n);
  $("tasksBtn").title = "My tasks" + (n ? `: ${n} due today or late` : "");
  const p = panelOf("tasks");
  if (p) p.draw();
}
setInterval(() => { if (!document.hidden) renderTasks(); }, 10 * 60e3); // a new day makes a task late
// handleRow / handleThreadRow hook: a "check" or "issue" row that was kept. Live, and it gives me something: tell me
export function taskRow(s, chId, t, box, row, p, live) {
  taskSoon();
  if (!live || !p.as || p.as.u !== s.me || p.s === s.me || !canSee(s, chId) || isBlocked(p.s) || inDnd()) return;
  const l = [];
  boxTasks(s, chId, box, t, l);
  const x = l.find((y) => y.task.rid === Number(row.id));
  if (!x || x.done) return;
  const from = dispName(s, x.task.s, x.task.n), due = x.task.d ? ` (due ${dayText(x.task.d)})` : "", jump = () => { window.focus(); taskJump(x); };
  toast(`${from} gave you a task: ${x.text}${due}`, { action: "Show", run: jump, ms: 10000 });
  if (!away() || notifLevel(s, chId) === "none") return;
  ding();
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const secret = x.m.exp || x.m.vo; // a disappearing message's text never goes to the OS
  try { const n = new Notification(`${from} gave you a task${due}`, { body: secret ? "In a disappearing message" : x.text, tag: "hive-task-" + x.m.id, silent: true, icon: "icon-192.png" }); n.onclick = () => { jump(); n.close(); }; } catch {}
}
export const taskJump = (x) => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null);
export function openTasks() {
  const p = sidePanel("tasks", { title: "My tasks", sub: "What people gave you, in every server", icon: "checklist", btn: $("tasksBtn"), tools: [{ icon: "calendar", label: "Calendar", run: () => openCalendar() }], draw: drawTasks });
  if (p) taskScan(p);
}
const taskLost = (s, box) => [box.checks, box.ist].some((map) => map && [...map].some(([ref, l]) => !box.byId.has(ref) && l.some((e) => e.as && e.as.u === s.me)));
const taskScan = (p, back = 0) => boxScan(p, back, taskLost, () => p.draw(), renderTasks);
// for a panel over every channel (also the calendar, events.js): loads each channel's newest page; back: also older pages, a
// few per channel. lost(s, box, ch): this channel has something about a message that isn't here yet, so it gets older
// pages until it is
export async function boxScan(p, back, lost, draw, done) {
  if (p._scan) return;
  p._scan = true;
  draw();
  await Promise.all([...S.servers.values()].map(async (s) => {
    for (const ch of s.chOrder.slice()) {
      if (!p.isConnected) return;
      if (!s.channels.has(ch) || !canSee(s, ch)) continue;
      const box = boxFor(s, ch);
      try {
        if (!box.loaded) await loadChannel(s, ch);
        for (let i = 0; box.more && p.isConnected && i < 20 && (i < back || lost(s, box, ch)); i++) { const was = box.firstId; await loadOlder(s, ch); if (box.firstId === was) break; }
      } catch (e) { console.error(e); }
    }
  }));
  p._scan = false;
  done();
}
export const moreToScan = () => [...S.servers.values()].some((s) => s.chOrder.some((ch) => canSee(s, ch) && boxFor(s, ch).more));
// under each other by day: late, today, tomorrow, the next days, later, and without a day
const TASK_WHEN = ["Late", "Today", "Tomorrow", "This week", "Later", "No day"];
const taskWhen = (d) => (!d ? 5 : d < dayStr() ? 0 : d === dayStr() ? 1 : d === dayStr(1) ? 2 : d <= dayStr(7) ? 3 : 4);
function drawTasks(p) {
  const all = myTasks(), open = all.filter((x) => !x.done), done = all.filter((x) => x.done), out = [];
  if (p._scan) out.push(mkEl("p", { class: "pn-say" }, "Checking all your channels…"));
  if (!open.length) out.push(p._scan ? lsWait(2) : lsEmpty({ icon: "checklist", title: done.length ? "All done" : "Nothing for you yet", text: done.length ? "" : `${isTouch ? "Tap the person icon beside a checklist item" : "Point at a checklist item and click the person icon"} to give it to someone. Issues have it in their status menu.` }));
  TASK_WHEN.forEach((label, i) => {
    const l = open.filter((x) => taskWhen(x.task.d) === i);
    if (l.length) out.push(pnHead(label, String(l.length)), ...l.map(taskItem));
  });
  if (done.length) {
    out.push(mkEl("div", { class: "srch-more" }, fmBtn({ label: p._done ? "Hide what is done" : `Show what is done (${done.length})`, ghost: true, small: true, run: () => { p._done = !p._done; p.draw(); } })));
    if (p._done) out.push(...done.slice(0, 100).map(taskItem));
  }
  if (!p._scan && moreToScan()) out.push(scanMore(() => taskScan(p, 5)));
  return out;
}
export const scanMore = (run) => mkEl("div", { class: "srch-more" }, fmBtn({ label: "Look further back", icon: "history", small: true, tip: "Only the newest messages of each channel are checked at first", fb: false, run })); // (also the calendar)
function taskItem(x) {
  const { s, m, task: t } = x, c = s.channels.get(x.chId), may = x.key === null ? issueMay(s, m, x.done ? "open" : "done") : clCanPost(s, m);
  return pnItem({ cls: "task-item" + (x.done ? " done" : ""), tick: x.done, fixed: may ? "" : "You can't change this one", text: x.text, note: x.key !== null ? m.cl.t : "", where: s.dm ? dmTitle(s) : `${s.name} › #${c ? c.name : "?"}${x.t ? " › " + x.t.name : ""}`,
    when: t.d ? dayText(t.d) : "", late: taskLate(t, x.done), run: () => taskJump(x),
    set: async (on, box) => { if (!(await withFeedback(null, () => taskSend(s, m, x.key === null ? { k: "issue", ref: m.id, st: x.done ? "open" : "done" } : { k: "check", ref: m.id, i: x.key, on: !x.done }), { done: x.done ? "Open again" : "Done", fail: "Not saved" }))) box.checked = !on; } });
}
if (DEMO) window.hiveTasks = { myTasks, taskDialog, openTasks }; // test handle

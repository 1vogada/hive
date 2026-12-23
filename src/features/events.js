import { clean } from "../shared/basics.js";
import { cleanEvent, EVT_ANSWERS, EVT_DESC, EVT_PLACE, EVT_TITLE, evtOver } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmCols, fmField, fmLabel, fmPick, fmPreview } from "../kit/form.js";
import { lsEmpty, lsWait } from "../kit/list.js";
import { calMonth, dayStr, dayText, dayValue, fmDate, fmTime } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { panelOf, pnHead, pnItem, sidePanel } from "../kit/panel.js";
import { canSee } from "../channels/private.js";
import { isVoiceChan } from "../channels/forums.js";
import { chanLinks, fillSaid } from "../channels/names.js";
import { dispName } from "../people/profiles.js";
import { cur, curChannel } from "../render/render.js";
import { fillPlain } from "../render/markdown.js";
import { fmtTime } from "../render/message.js";
import { ensureName } from "../chat/flows.js";
import { chanItems } from "../ui/choosers.js";
import { postNo, postTarget } from "../chat/extras.js";
import { jumpToMessage, whereOf } from "../chat/message-links.js";
import { castVote, pollTally } from "./polls.js";
import { remDrop, remindAt, remOf } from "../chat/saved.js";
import { isBlocked } from "../dm/friends.js";
import { dmTitle } from "../dm/names.js";
import { boxScan, moreToScan, myTasks, openTasks, scanMore, taskJump } from "./tasks.js";
import { timeRel } from "./times.js";

// ---------- events and the calendar ----------
// Something planned: a message with a time, where people say if they're coming.
//   {k:"msg", t: "📅 Title <t:…:F>", poll: {q: "📅 Title", a: EVT_ANSWERS, end}, evt: {t, at, end, w, d}}
// evt is checked by cleanEvent (src/shared/messages.js). The answers are the poll's: an app from before this (and the MCP
// server) shows and counts it as a poll. Whoever says "Coming" gets a reminder a quarter of an hour before, through "Remind me…" (saved.js): so it's
// on the account, and pops up on whichever device has Hive open.
// The calendar (header button, /calendar) lists events out of every server, DM and group, from the loaded messages: opening
// it loads every channel's newest page. "hive-events" remembers where this device saw events still to come, so ones further back are found.
const EVT_REMIND = 15 * 60e3, EVT_KEY = "hive-events", EVT_KEEP = 300;
const evtDay = (ms) => dayValue(new Date(ms));
const evtClock = (ms) => fmtTime(new Date(ms));
// "Friday 25 December, 20:00 – 22:00"
function evtWhen(e) {
  const d = new Date(e.at), day = (x) => x.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(x.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  return `${day(d)}, ${evtClock(e.at)}` + (e.end ? " – " + (e.end - e.at < 864e5 ? "" : day(new Date(e.end)) + ", ") + evtClock(e.end) : "");
}
// how long until then. Up to ten days in days of the calendar: tomorrow evening is not "in 2 days"
function evtSoon(e) {
  const now = Date.now();
  if (now >= e.at) return now >= evtOver(e) ? "Over" : "Now";
  let n = 1;
  while (n < 11 && dayStr(n) !== evtDay(e.at)) n++;
  return n > 10 || e.at - now < 6 * 36e5 ? timeRel(e.at) : n === 1 ? "tomorrow" : `in ${n} days`;
}
const evtPoll = (e) => ({ q: "📅 " + e.t, a: EVT_ANSWERS, multi: false, end: evtOver(e) });

// ---- where events still to come are: {v: 1, l: [{sv, ch, id, at}]}
let evtSeen = null;
const evtIndex = () => evtSeen || (evtSeen = ((store.json(EVT_KEY, null) || {}).l || []).filter((x) => x && typeof x.sv === "string" && typeof x.ch === "string" && /^\d{1,18}$/.test(x.id) && Number.isFinite(x.at)));
// msgExtras' hook. The channel isn't on the message yet, so it's looked up a moment later
export function evtArrived(s, m) {
  if (evtOver(m.evt) < Date.now()) return;
  setTimeout(() => {
    const w = m.id && !m.th && !m.local ? whereOf(s, m) : null;
    if (!w || !w.ch || evtIndex().some((x) => x.sv === s.id && x.id === m.id)) return;
    evtSeen = [...evtIndex().filter((x) => x.at > Date.now() - 864e5), { sv: s.id, ch: w.ch, id: m.id, at: m.evt.at }].slice(-EVT_KEEP);
    store.set(EVT_KEY, JSON.stringify({ v: 1, l: evtSeen }));
    evtRedraw();
  }, 0);
}

// ---- the card
export function renderEvent(s, box, m, e, body, text) {
  const over = Date.now() >= evtOver(e), { voters, counts, mine } = pollTally(s, box, m, evtPoll(e));
  const d = new Date(e.at), card = mkEl("div", { class: "evt" + (over ? " over" : "") });
  const names = (i) => (counts[i] ? voters[i].slice(0, 12).join(", ") + (counts[i] > 12 ? ` and ${counts[i] - 12} more` : "") : "");
  const desc = e.d ? fillSaid(mkEl("div", { class: "evt-desc" }), e.d, s) : null, place = e.w ? mkEl("span") : null;
  const title = mkEl("div", { class: "evt-title" });
  for (const [el, t] of [[title, e.t], [place, e.w]]) if (el) { fillPlain(el, t); chanLinks(el, s); }
  card.append(mkEl("div", { class: "evt-date", "aria-hidden": "true" }, mkEl("span", { text: d.toLocaleDateString([], { month: "short" }) }), mkEl("b", { text: String(d.getDate()) })),
    mkEl("div", { class: "evt-main" },
      title,
      mkEl("div", { class: "evt-line" }, icon("clock"), mkEl("span", { text: evtWhen(e) }), mkEl("span", { class: "muted", text: " · " + evtSoon(e) })),
      place && mkEl("div", { class: "evt-line" }, icon("pin"), place), desc,
      mkEl("div", { class: "evt-ans", role: "group", "aria-label": "Are you coming?" }, EVT_ANSWERS.map((a, i) => mkEl("button", { type: "button", class: "evt-btn" + (mine.includes(i) ? " mine" : ""), "aria-pressed": String(mine.includes(i)), disabled: over, title: names(i) || "Nobody yet",
        onclick: (ev) => { ev.stopPropagation(); evtAnswer(s, m, e, mine.includes(i) ? null : i); } }, a, mkEl("span", { class: "evt-n", text: String(counts[i]) })))),
      counts[0] ? mkEl("div", { class: "evt-who muted", text: "Coming: " + names(0) }) : null,
      mine.includes(0) && !over && e.at - Date.now() > EVT_REMIND ? mkEl("div", { class: "evt-who muted", text: "You'll get a reminder 15 minutes before, if Hive is open." }) : null));
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) card.lastChild.append(tag); text.replaceWith(card); } else body.append(card);
}
async function evtAnswer(s, m, e, i) {
  if (m.local) return toast("The event is still being sent");
  if (!(await castVote(s, m, i === null ? [] : [i], "answer"))) return;
  if (i !== 0) return remDrop(s.id, m.id);
  if (e.at - Date.now() > 60e3 && !remOf(s.id, m.id)) await remindAt(s, m, Math.max(Date.now() + 30e3, e.at - EVT_REMIND), false);
}

// ---- planning one: k is the message box that asked, day the one it starts on ("2026-12-24")
const EVT_ENDS = [["", "Open-ended"], [60, "1 hour"], [120, "2 hours"], [180, "3 hours"], ["own", "Until a time"]];
export function openEventDialog(k, title = "", day = "") {
  const chat = postTarget(k);
  if (!chat) return;
  let ends = "";
  const { s } = chat, onDay = new Map(), voice = s.dm ? [] : chanItems(s, { only: (c) => isVoiceChan(s, c.id) });
  for (const x of calEvents()) onDay.set(x.day, (onDay.get(x.day) || 0) + 1);
  const draw = () => {
    const evt = read(clean(name.value, EVT_TITLE) || "What is it?");
    to.hidden = ends !== "own";
    if (evt) { look.replaceChildren(); renderEvent(s, {}, { id: "", s: s.me }, evt, look, null); emojify(look); }
  };
  const name = fmField({ label: "What", value: clean(title, EVT_TITLE), placeholder: "Game night", max: EVT_TITLE, input: () => draw() });
  const date = fmDate({ label: "Day", value: day >= dayStr() ? day : dayStr(1), min: dayStr(), marks: (d) => (onDay.has(d) ? { dots: ["ev"], say: `${onDay.get(d)} event${onDay.get(d) === 1 ? "" : "s"}` } : null), input: () => draw() });
  const from = fmTime({ label: "Starts", value: "20:00", input: () => draw() }), to = fmTime({ aria: "Ends at", value: "22:00", input: () => draw() });
  const where = fmField({ label: "Where", optional: true, placeholder: "A place, a channel or a link", max: EVT_PLACE, input: () => draw(),
    tool: voice.length > 0 && { icon: "volume", label: "One of this server's voice channels", run: (b) => openMenu(b, voice.map((c) => ({ label: c.label, pic: c.pic, run: () => where.put("#" + c.label) })), { label: "Voice channels", align: "end" }) } });
  const desc = fmField({ label: "Details", optional: true, rows: 2, max: EVT_DESC, emoji: true, input: () => draw() });
  const look = mkEl("div");
  const moment = () => new Date(date.value + "T" + from.value).getTime();
  // the event as it is filled in now, or null while it can't be one
  function read(what) {
    const at = moment();
    let end = ends === "own" ? new Date(date.value + "T" + to.value).getTime() : ends ? at + ends * 6e4 : NaN;
    if (ends === "own" && end <= at) { const n = new Date(end); n.setDate(n.getDate() + 1); end = n.getTime(); } // past midnight
    return cleanEvent({ t: what, at, end, w: where.value, d: desc.value });
  }
  draw();
  dialogBox({ id: "dlgEvent", title: "Plan an event", sub: "People say if they're coming and get a reminder. Everyone sees it in their own time zone.", icon: "calendar", size: "md", guard: true,
    body: [name, fmCols(date, from), mkEl("div", { class: "fm-when" }, fmPick({ title: "How long", look: "chips", value: ends, options: EVT_ENDS, set: (v) => { ends = v; draw(); if (v === "own") to.input.focus(); } }), to),
      where, desc, fmLabel({ label: "How it will look" }, fmPreview(look))],
    acts: [{ label: "Cancel", close: true }, { label: "Post event", primary: true, fb: { fail: "Not posted" }, run: async () => {
      const bad = (f, why) => { f.err(why); f.input.focus(); return false; };
      if (!clean(name.value, EVT_TITLE)) return bad(name, "Give it a name");
      if (!Number.isFinite(moment())) return bad(date.value ? from : date, date.value ? "Pick a time" : "Pick a day");
      if (moment() < Date.now()) return bad(date.value < dayStr() ? date : from, "That is over already");
      if (ends === "own" && !to.value) return bad(to, "Pick a time");
      const evt = read(name.value);
      if (!evt) return bad(date, "Pick a day in the next five years");
      if (!(await ensureName())) return false;
      chat.post({ k: "msg", t: `📅 ${evt.t} <t:${Math.floor(evt.at / 1000)}:F>`, poll: evtPoll(evt), evt });
      return true;
    } }] });
}

// ---- the calendar
function calEvents() {
  const out = [], add = (s, chId, t, box) => { for (const m of box.byId.values()) if (m.evt && !m.deleted && !isBlocked(m.s)) out.push({ day: evtDay(m.evt.at), at: m.evt.at, s, chId, t, m, e: m.evt, mine: pollTally(s, box, m, evtPoll(m.evt)).mine[0] }); };
  for (const s of S.servers.values()) {
    for (const [chId, box] of s.msgs) if (s.channels.has(chId) && canSee(s, chId)) add(s, chId, null, box);
    if (s.thr) for (const t of s.thr.byId.values()) if (!t.stub && !t.lost && !t.gone && s.channels.has(t.chId) && canSee(s, t.chId)) add(s, t.chId, t, t.box);
  }
  return out;
}
// everyone's birthday I can see (local time and birthday): "MM-DD" -> names
function calBirthdays() {
  const by = new Map(), had = new Set();
  for (const s of S.servers.values()) if (s.g) for (const r of s.g.roster.values()) {
    if (r.left || !r.bd || had.has(r.uid)) continue;
    had.add(r.uid);
    by.set(r.bd, [...(by.get(r.bd) || []), r.uid === s.me ? "You" : dispName(s, r.uid, r.name)]);
  }
  return by;
}
const evtRedraw = () => { const p = panelOf("cal"); if (p) { clearTimeout(p._soon); p._soon = setTimeout(() => { if (p.isConnected) p.draw(); }, 300); } };
setInterval(evtRedraw, 60e3); // new messages, answers and the time passing
export function openCalendar() {
  const at = { day: "", cal: null }; // the day picked in the month on top
  const p = sidePanel("cal", { title: "Calendar", sub: "Events, tasks and birthdays", icon: "calendar", btn: $("calBtn"), draw: (q) => drawCal(q, at) });
  if (p) calScan(p);
}
// where its + plans something: the chat that is open, when I can post in it ("" when not: then there is no +)
const planHere = () => { const s = cur(), c = curChannel(); return !s || !c || postNo(s, null, c.id) ? "" : s.dm ? dmTitle(s) : "#" + c.name; };
// renderHeadExtras' hook: another chat is open, or what I may do in it changed
export function calHead() { const p = panelOf("cal"); if (p && p._here !== planHere()) p.draw(); }
const calScan = (p, back = 0) => boxScan(p, back, (s, box, ch) => evtIndex().some((x) => x.sv === s.id && x.ch === ch && x.at > Date.now() - 36e5 && box.firstId && Number(x.id) < Number(box.firstId)), () => p.draw(), () => { if (p.isConnected) p.draw(); });
function drawCal(p, at) {
  const here = planHere(), plan = () => openEventDialog("", "", at.day);
  if (p._here !== here) { p._here = here; p.set({ tools: [here && { icon: "plus", label: "Plan an event in " + here, run: plan }, { icon: "checklist", label: "My tasks", run: () => openTasks() }] }); }
  const evs = calEvents(), tasks = myTasks().filter((x) => x.task.d && !x.done), bds = calBirthdays(), out = [];
  const onDay = (d) => ({ ev: evs.filter((x) => x.day === d), tk: tasks.filter((x) => x.task.d === d), bd: bds.get(d.slice(5)) || [] });
  at.marks = (d) => { const x = onDay(d); return { dots: [x.ev.length && "ev", x.tk.length && "tk", x.bd.length && "bd"].filter(Boolean), say: [x.ev.length && `${x.ev.length} event${x.ev.length === 1 ? "" : "s"}`, x.tk.length && `${x.tk.length} task${x.tk.length === 1 ? "" : "s"}`, x.bd.length && "birthday"].filter(Boolean).join(", ") }; };
  if (at.cal && at.cal.isConnected) at.cal.draw();
  else p.set({ top: (at.cal = calMonth({ value: at.day, again: true, marks: (d) => at.marks(d), pick: (d) => { at.day = d; p.draw(); }, shows: () => { if (at.day) { at.day = ""; at.cal.put(""); p.draw(); } } })) });
  // the picked day, or what's coming: events not over, my tasks, birthdays in the next 30 days
  let list = [];
  const bdItem = (d, names) => ({ day: d, at: 0, bd: names });
  if (at.day) { const x = onDay(at.day); list = [...(x.bd.length ? [bdItem(at.day, x.bd)] : []), ...x.tk.map((y) => ({ day: at.day, at: 1, task: y })), ...x.ev]; }
  else {
    list = [...evs.filter((x) => evtOver(x.e) > Date.now()), ...tasks.map((y) => ({ day: y.task.d, at: 1, task: y }))];
    for (let i = 0; i < 30; i++) { const d = dayStr(i), names = bds.get(d.slice(5)); if (names) list.push(bdItem(d, names)); }
  }
  list.sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at);
  if (p._scan) out.push(mkEl("p", { class: "pn-say" }, "Checking all your channels…"));
  let last = "";
  for (const x of list.slice(0, 200)) {
    if (x.day !== last) out.push(pnHead(dayText(last = x.day)));
    out.push(x.bd ? pnItem({ icon: "party", text: x.bd.length > 4 ? x.bd.slice(0, 4).join(", ") + ` and ${x.bd.length - 4} more` : x.bd.join(", "), note: x.bd.length > 1 ? "Birthdays" : "Birthday" })
      : x.task ? pnItem({ icon: "check", text: x.task.text, note: "Your task", run: () => taskJump(x.task) }) : calItem(x));
  }
  if (!list.length) out.push(p._scan ? lsWait(2) : lsEmpty({ icon: "calendar", title: at.day ? "Nothing on this day" : "Nothing planned", text: here ? "Everyone in the chat can say if they're coming." : "Open a chat you can write in to plan something.",
    act: here && { label: "Plan an event", primary: true, tip: "In " + here, run: plan } }));
  if (!p._scan && !at.day && moreToScan()) out.push(scanMore(() => calScan(p, 5)));
  return out;
}
function calItem(x) {
  const c = x.s.channels.get(x.chId);
  return pnItem({ icon: "calendar", text: x.e.t, when: evtClock(x.at), where: x.s.dm ? dmTitle(x.s) : `${x.s.name} › #${c ? c.name : "?"}`, note: x.e.w || "", badges: x.mine === undefined ? [] : [{ text: EVT_ANSWERS[x.mine], tone: x.mine === 0 ? "ok" : "" }],
    run: () => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null) });
}

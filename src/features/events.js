import { clean } from "../shared/basics.js";
import { cleanEvent, EVT_ANSWERS, EVT_DESC, EVT_PLACE, EVT_TITLE, evtOver } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { lsEmpty, lsWait } from "../kit/list.js";
import { panelOf, pnHead, pnItem, sidePanel } from "../kit/panel.js";
import { canSee } from "../channels/private.js";
import { dispName } from "../people/profiles.js";
import { cur } from "../render/render.js";
import { fillInline } from "../render/markdown.js";
import { fmtTime } from "../render/message.js";
import { ensureName } from "../chat/flows.js";
import { canPostInThread, curThread, T } from "../threads/rules.js";
import { sendOptimistic } from "../chat/delivery.js";
import { jumpToMessage, whereOf } from "../chat/message-links.js";
import { castVote, pollTally } from "./polls.js";
import { remDrop, remindAt, remOf } from "../chat/saved.js";
import { isBlocked } from "../dm/friends.js";
import { dmTitle } from "../dm/names.js";
import { boxScan, dayStr, moreToScan, myTasks, openTasks, scanMore, taskDay, taskJump } from "./tasks.js";
import { dayValue, timeRel } from "./times.js";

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
const evtSoon = (e) => { const now = Date.now(); return now >= evtOver(e) ? "Over" : now >= e.at ? "Now" : timeRel(e.at); };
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
  const desc = e.d ? mkEl("div", { class: "evt-desc" }) : null;
  if (desc) fillInline(desc, e.d);
  card.append(mkEl("div", { class: "evt-date", "aria-hidden": "true" }, mkEl("span", { text: d.toLocaleDateString([], { month: "short" }) }), mkEl("b", { text: String(d.getDate()) })),
    mkEl("div", { class: "evt-main" },
      mkEl("div", { class: "evt-title", text: e.t }),
      mkEl("div", { class: "evt-line" }, icon("clock"), mkEl("span", { text: evtWhen(e) }), mkEl("span", { class: "muted", text: " · " + evtSoon(e) })),
      e.w ? mkEl("div", { class: "evt-line" }, icon("pin"), mkEl("span", { text: e.w })) : null, desc,
      mkEl("div", { class: "evt-ans", role: "group", "aria-label": "Are you coming?" }, EVT_ANSWERS.map((a, i) => mkEl("button", { type: "button", class: "evt-btn" + (mine.includes(i) ? " mine" : ""), "aria-pressed": String(mine.includes(i)), disabled: over, title: names(i) || "Nobody yet",
        onclick: (ev) => { ev.stopPropagation(); evtAnswer(s, m, e, mine.includes(i) ? null : i); } }, a, mkEl("span", { class: "evt-n", text: String(counts[i]) })))),
      counts[0] ? mkEl("div", { class: "evt-who muted", text: "Coming: " + names(0) }) : null,
      mine.includes(0) && !over && e.at - Date.now() > EVT_REMIND ? mkEl("div", { class: "evt-who muted", text: "You'll get a reminder 15 minutes before, if Hive is open." }) : null));
  if (text && text.parentNode) { for (const tag of text.querySelectorAll(":scope > .edited")) card.lastChild.append(tag); text.replaceWith(card); } else body.append(card);
}
async function evtAnswer(s, m, e, i) {
  if (m.local) return toast("The event is still being sent");
  if (!(await castVote(s, m, i === null ? [] : [i]))) return;
  if (i !== 0) return remDrop(s.id, m.id);
  if (e.at - Date.now() > 60e3 && !remOf(s.id, m.id)) await remindAt(s, m, Math.max(Date.now() + 30e3, e.at - EVT_REMIND), false);
}

// ---- planning one
export function openEventDialog(k, title = "") {
  const thread = k === "thread", s = thread ? T.s : cur(), t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mkEl("dialog", { class: "mf-dlg evt-dlg", "aria-label": "Plan an event" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const d0 = new Date(Date.now() + 864e5), f = (label, el) => mkEl("label", { class: "acc-field" }, mkEl("span", { text: label }), el);
  const name = mkEl("input", { maxLength: EVT_TITLE, value: clean(title, EVT_TITLE), placeholder: "Game night", autocomplete: "off" });
  const day = mkEl("input", { type: "date", value: dayValue(d0) }), from = mkEl("input", { type: "time", value: "20:00" }), to = mkEl("input", { type: "time", value: "" });
  const where = mkEl("input", { maxLength: EVT_PLACE, placeholder: "A place, a channel or a link", autocomplete: "off" });
  const desc = mkEl("textarea", { rows: 3, maxLength: EVT_DESC });
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" }), say = (msg) => { err.textContent = msg; err.hidden = false; };
  dlg.append(mkEl("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const at = new Date(day.value + "T" + from.value).getTime();
    let end = to.value ? new Date(day.value + "T" + to.value).getTime() : null;
    if (!clean(name.value, EVT_TITLE)) return say("Give it a name.");
    if (!Number.isFinite(at)) return say("Pick a day and a time.");
    if (end !== null && end <= at) { const n = new Date(end); n.setDate(n.getDate() + 1); end = n.getTime(); } // past midnight
    if (at < Date.now()) return say("That time is over already.");
    const evt = cleanEvent({ t: name.value, at, end, w: where.value, d: desc.value });
    if (!evt) return say("Pick a time in the next five years.");
    if (!(await ensureName())) return;
    close();
    if (thread ? curThread() !== t : (cur() !== s || !s.current)) return toast("The channel changed, event not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: `📅 ${evt.t} <t:${Math.floor(at / 1000)}:F>`, poll: evtPoll(evt), evt });
  } },
    mkEl("h3", { text: "Plan an event" }), mkEl("p", { class: "muted", text: "Everyone here sees it in their own time zone and can say if they're coming." }),
    f("What", name), f("Day", day), mkEl("div", { class: "evt-times" }, f("Starts", from), f("Ends (optional)", to)), f("Where (optional)", where), f("Details (optional)", desc), err,
    saveBar(mkEl("button", { type: "submit", class: "primary", text: "Post event" }), { before: mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close }), track: false })));
  document.body.append(dlg);
  dlg.showModal();
  name.focus();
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
  const now = new Date(), at = { y: now.getFullYear(), m: now.getMonth(), day: "" }; // the month it shows, the day picked in it
  const p = sidePanel("cal", { title: "Calendar", sub: "Events, your tasks and birthdays", icon: "calendar", btn: $("calBtn"), draw: (q) => drawCal(q, at),
    tools: [canPlan() && { icon: "plus", label: "Plan an event in this channel", run: () => openEventDialog("") }, { icon: "checklist", label: "My tasks", run: () => openTasks() }] });
  if (p) calScan(p);
}
const canPlan = () => { const s = cur(); return !!(s && s.current && !S.home); };
const calScan = (p, back = 0) => boxScan(p, back, (s, box, ch) => evtIndex().some((x) => x.sv === s.id && x.ch === ch && x.at > Date.now() - 36e5 && box.firstId && Number(x.id) < Number(box.firstId)), () => p.draw(), () => { if (p.isConnected) p.draw(); });
function drawCal(p, at) {
  const evs = calEvents(), tasks = myTasks().filter((x) => x.task.d && !x.done), bds = calBirthdays(), out = [];
  const onDay = (d) => ({ ev: evs.filter((x) => x.day === d), tk: tasks.filter((x) => x.task.d === d), bd: bds.get(d.slice(5)) || [] });
  p.set({ top: calMonth(p, at, onDay) });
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
    if (x.day !== last) out.push(pnHead(taskDay(last = x.day)));
    out.push(x.bd ? pnItem({ icon: "party", text: x.bd.length > 4 ? x.bd.slice(0, 4).join(", ") + ` and ${x.bd.length - 4} more` : x.bd.join(", "), note: x.bd.length > 1 ? "Birthdays" : "Birthday" })
      : x.task ? pnItem({ icon: "check", text: x.task.text, note: "Your task", run: () => taskJump(x.task) }) : calItem(x));
  }
  if (!list.length) out.push(p._scan ? lsWait(2) : lsEmpty({ icon: "calendar", title: at.day ? "Nothing on this day" : "Nothing planned", text: "Type /event in a channel, or press + up here, to plan something." }));
  if (!p._scan && !at.day && moreToScan()) out.push(scanMore(() => calScan(p, 5)));
  return out;
}
// the month as a grid (weeks start on Monday): ← → ↑ ↓ move from day to day, also into the next month
function calMonth(p, at, onDay) {
  const today = dayStr(), first = new Date(at.y, at.m, 1), off = (first.getDay() + 6) % 7, grid = mkEl("div", { class: "cal-grid", role: "group", "aria-label": "Days" });
  const go = (n) => { const d = new Date(at.y, at.m + n, 1); at.y = d.getFullYear(); at.m = d.getMonth(); at.day = ""; p.draw(); };
  const nav = (n, ico, label) => mkEl("button", { type: "button", class: "icon-btn cal-nav", ico, title: label, "aria-label": label, onclick: () => go(n) });
  for (let i = 0; i < 7; i++) grid.append(mkEl("span", { class: "cal-wd", text: new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: "narrow" }) }));
  const stop = at.day || (today.startsWith(dayValue(first).slice(0, 7)) ? today : dayValue(first)); // the one day Tab goes to
  for (let i = 0, n = Math.ceil((off + new Date(at.y, at.m + 1, 0).getDate()) / 7) * 7; i < n; i++) {
    const d = new Date(at.y, at.m, 1 - off + i), v = dayValue(d), x = onDay(v), what = [x.ev.length && `${x.ev.length} event${x.ev.length === 1 ? "" : "s"}`, x.tk.length && `${x.tk.length} task${x.tk.length === 1 ? "" : "s"}`, x.bd.length && "birthday"].filter(Boolean).join(", ");
    grid.append(mkEl("button", { type: "button", class: "cal-day" + (d.getMonth() === at.m ? "" : " out") + (v === today ? " today" : "") + (v === at.day ? " on" : ""), "aria-pressed": String(v === at.day), title: what, "data-day": v, tabindex: v === stop ? "0" : "-1",
      "aria-label": d.toLocaleDateString([], { day: "numeric", month: "long" }) + (what ? ": " + what : ""), onclick: () => { at.day = at.day === v ? "" : v; p.draw(); } },
      String(d.getDate()), mkEl("span", { class: "cal-dots" }, x.ev.length ? mkEl("i", { class: "ev" }) : null, x.tk.length ? mkEl("i", { class: "tk" }) : null, x.bd.length ? mkEl("i", { class: "bd" }) : null)));
  }
  grid.onkeydown = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], b = e.target.closest(".cal-day");
    if (!by || !b) return;
    e.preventDefault();
    const d = new Date(b.dataset.day + "T12:00"); d.setDate(d.getDate() + by);
    if (d.getMonth() !== at.m) { at.y = d.getFullYear(); at.m = d.getMonth(); at.day = ""; p.draw(); }
    const to = p.querySelector(`.cal-day[data-day="${dayValue(d)}"]`);
    if (to) to.focus();
  };
  const here = at.y === new Date().getFullYear() && at.m === new Date().getMonth();
  return [mkEl("div", { class: "cal-head" }, nav(-1, "back", "Month before"), mkEl("b", { "aria-live": "polite" }, first.toLocaleDateString([], { month: "long", year: "numeric" })),
    !here && mkEl("button", { type: "button", class: "link-btn", onclick: () => { const n = new Date(); at.y = n.getFullYear(); at.m = n.getMonth(); at.day = ""; p.draw(); } }, "Today"), nav(1, "next", "Next month")), grid];
}
function calItem(x) {
  const c = x.s.channels.get(x.chId);
  return pnItem({ icon: "calendar", text: x.e.t, when: evtClock(x.at), where: x.s.dm ? dmTitle(x.s) : `${x.s.name} › #${c ? c.name : "?"}`, note: x.e.w || "", badges: x.mine === undefined ? [] : [{ text: EVT_ANSWERS[x.mine], tone: x.mine === 0 ? "ok" : "" }],
    run: () => jumpToMessage(x.s.id, x.chId, x.m.id, x.t ? x.t.id : null) });
}

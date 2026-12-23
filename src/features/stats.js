import { $, HISTORY } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmGroup, fmNote, fmPick, fmProgress } from "../kit/form.js";
import { lsEmpty, lsList, lsStats } from "../kit/list.js";
import { dayText, dayValue } from "../kit/when.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { closeServerSettings, renderServerSettings, SD } from "../server/settings-dialog.js";
import { chanIconEl } from "../channels/settings.js";
import { canSee } from "../channels/private.js";
import { isPostChan } from "../channels/forums.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { scheduleRender } from "../render/log.js";
import { fmtTime } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { clearedId } from "../channels/clear.js";
import { stCols, stNum, stTable } from "./stat-charts.js";

// ---------- server statistics ----------
// Server settings → Statistics: how many messages, on which days and hours, in which channels. Counted here, in this app,
// out of the messages it can read: nothing is sent, and there is no number the server or anyone else could look up. It says
// how many people wrote, never who writes how much.
// "Count" loads each channel I can see back to the start of the period (at most ST_PAGES pages at a time), newest days
// first, and shows what it has so far. Nothing is loaded without that button: a period that is all here already is shown
// straight away. Threads and forum posts aren't counted: each has a room of its own.
const ST_PAGES = 40;
const ST_SPANS = [[7, "7 days", "the last 7 days"], [30, "30 days", "the last 30 days"], [90, "90 days", "the last 90 days"], [364, "Year", "the last year"], [0, "All", "everything"]]; // (a year is 52 whole weeks)
// the page's state, lost with a reload. ran: the longest period counted; fail: channels that couldn't be loaded; paint: draws
// the new numbers into the page that is open
const ST = { sid: "", days: 30, look: "charts", run: 0, busy: false, ran: 0, fail: new Set(), part: 0, say: "", paint: null };
const ST_BACK = new WeakMap(); // a channel's box -> how far back its rows were read here (ms): the oldest message can be newer than that

const stDay = (add, d = new Date()) => { d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + add); return d; };
const stFrom = (days) => (days ? stDay(1 - days).getTime() : 0); // whole days, today is the last
const stLong = (days) => days || Infinity;
const statChans = (s) => s.chOrder.filter((id) => s.channels.has(id) && canSee(s, id));
const stReach = (s, id) => { const b = boxFor(s, id); return !b.loaded ? Infinity : !b.more ? 0 : Math.min(ST_BACK.get(b) || Infinity, b.rows.length ? Date.parse(b.rows[0].at) : Infinity); };
const statLeft = (s, days) => statChans(s).filter((id) => stReach(s, id) > stFrom(days)); // the channels that aren't here back to the start of it
// what is loaded now
function statCount(s, days) {
  const from = stFrom(days), to = stDay(1).getTime(), byDay = new Map(), hour = Array(24).fill(0), week = Array(7).fill(0), chans = [], people = new Set();
  let total = 0, first = to;
  for (const id of statChans(s)) {
    let n = 0;
    for (const m of boxFor(s, id).rows) {
      const at = Date.parse(m.at);
      if (!(at >= from && at < to) || m.deleted || m.local || clearedId(s, id, m.id)) continue;
      const d = new Date(at), k = dayValue(d);
      n++; byDay.set(k, (byDay.get(k) || 0) + 1); hour[d.getHours()]++; week[(d.getDay() + 6) % 7]++; people.add(m.s);
      if (at < first) first = at;
    }
    total += n;
    if (n || !isPostChan(s, id)) chans.push({ id, name: s.channels.get(id).name, n });
  }
  // how many days the server has been there, and how many of them are counted
  const born = Math.min(first, Date.parse(s.g.createdAt) || first), age = Math.max(1, Math.round((to - stDay(0, new Date(born)).getTime()) / 864e5)), here = [...s.g.roster.values()].filter((r) => !r.left);
  return { total, byDay, hour, week, people: people.size, joined: days ? here.filter((r) => r.joined && Date.parse(r.joined) >= from).length : here.length, chans: chans.sort((a, b) => b.n - a.n), long: days || age, over: Math.min(stLong(days), age) };
}
async function statLoad(s) {
  const run = ++ST.run, days = ST.days, from = stFrom(days), live = () => run === ST.run && SD.s === s, list = statLeft(s, days), since = from || Date.parse(s.g.createdAt) || 0;
  Object.assign(ST, { busy: true, ran: Math.max(ST.ran, stLong(days)), fail: new Set(), part: 0, say: "" });
  renderServerSettings();
  let shown = Date.now(), lost = 0;
  for (const [i, id] of list.entries()) {
    const c = s.channels.get(id), box = c && boxFor(s, id);
    if (!c) continue; // (deleted since the counting began)
    const step = (p) => { ST.part = (i + Math.max(0, Math.min(1, p))) / list.length; ST.say = `#${c.name}, channel ${i + 1} of ${list.length}`; if (Date.now() - shown > 700) { shown = Date.now(); if (ST.paint) ST.paint(); } };
    step(0);
    try {
      if (!box.loaded) await loadChannel(s, id);
      if (!box.loaded) throw new Error("not loaded"); // (loadChannel said why)
      for (let p = 0; p < ST_PAGES && box.more && box.firstId != null && stReach(s, id) > from && live(); p++) {
        const was = box.firstId, rows = await s.conn.history(c.room, { beforeId: was });
        box.more = rows.length >= HISTORY;
        await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
        for (const r of rows) ST_BACK.set(box, Math.min(ST_BACK.get(box) || Infinity, Date.parse(r.created_at)));
        if (box.firstId === was) break;
        step(Math.max((p + 1) / ST_PAGES, (Date.now() - stReach(s, id)) / (Date.now() - since)));
      }
      lost = 0;
    } catch (e) { console.error(e); ST.fail.add(id); lost++; }
    if (!live() || lost > 2) break; // (three in a row: there is no connection)
  }
  if (S.current === s.id) scheduleRender();
  if (run !== ST.run) return;
  ST.busy = false;
  if (ST.paint) ST.paint();
}
const statStop = () => { ST.run++; ST.busy = false; };

// the columns of the first chart: days up to a quarter of a year, then whole weeks back from today, then months
function stTime(r) {
  const date = (d, o) => d.toLocaleDateString([], o), short = { day: "numeric", month: "short" }, year = { month: "short", year: "numeric" }, about = (n) => (i) => (n < 8 || (n - 1 - i) % Math.round((n - 1) / 4) === 0); // (about five of them get words under them)
  const chart = (unit, n, val, name, tick) => ({ unit, vals: Array.from({ length: n }, (_, i) => val(i)), name, tick: (i) => (about(n)(i) ? tick(i) : "") });
  if (r.long <= 92) { const n = r.long, day = (i) => stDay(i + 1 - n); return chart("day", n, (i) => r.byDay.get(dayValue(day(i))) || 0, (i) => dayText(dayValue(day(i))), (i) => date(day(i), n < 8 ? { weekday: "short" } : short)); }
  if (r.long <= 750) {
    const n = Math.ceil(r.long / 7), end = (i) => (i + 1 - n) * 7, sum = (i) => { let t = 0; for (let k = 0; k < 7; k++) t += r.byDay.get(dayValue(stDay(end(i) - k))) || 0; return t; };
    return chart("week", n, sum, (i) => `${date(stDay(end(i) - 6), short)} to ${date(stDay(end(i)), n > 53 ? { ...short, year: "numeric" } : short)}`, (i) => date(stDay(end(i)), n > 53 ? year : short));
  }
  const now = stDay(0), old = stDay(1 - r.long), n = (now.getFullYear() - old.getFullYear()) * 12 + now.getMonth() - old.getMonth() + 1, month = (i) => new Date(now.getFullYear(), now.getMonth() + i + 1 - n, 1), by = new Map();
  for (const [k, v] of r.byDay) by.set(k.slice(0, 7), (by.get(k.slice(0, 7)) || 0) + v);
  return chart("month", n, (i) => by.get(dayValue(month(i)).slice(0, 7)) || 0, (i) => date(month(i), { month: "long", year: "numeric" }), (i) => date(month(i), year));
}
const stMsgs = (n) => `${stNum(n)} message${n === 1 ? "" : "s"}`;
const stHour = (h) => { const t = fmtTime(new Date(2024, 0, 1, h % 24)); return /[ap]\.?\s?m/i.test(t) ? t.replace(/[:.]00/, "").replace(/^0/, "") : t; }; // "20:00", "8 PM"
const stNames = (s, ids) => { const l = ids.map((id) => "#" + s.channels.get(id).name); return l.length < 4 ? l.join(", ").replace(/, ([^,]*)$/, " and $1") : `${l.slice(0, 2).join(", ")} and ${l.length - 2} more`; };

// ---- the page
// a chart, or its numbers as a table. The same chart goes on with new numbers while its columns stay what they are
function stShow(box, o, vals) {
  const key = ST.look + (o.unit || "") + vals.length, c = box.firstChild;
  if (ST.look === "table") { const rows = vals.map((v, i) => [o.name(i), v]); box.replaceChildren(stTable({ label: o.label, head: [o.head, "Messages"], rows: o.unit ? rows.reverse() : rows })); return; }
  if (c && box.dataset.k === key) { c.put(vals); return; }
  const el = stCols({ label: o.label, name: o.name, tick: o.tick, unit: stMsgs });
  el.put(vals);
  box.replaceChildren(el);
  box.dataset.k = key;
}
const stFocus = (q) => { const b = $("dlgServer").querySelector(q); if (b) b.focus({ preventScroll: true }); };
const stGo = (s) => { statLoad(s); stFocus(".st-run button"); };
export function srvStats(s, el) {
  if (ST.sid !== s.id) { statStop(); Object.assign(ST, { sid: s.id, ran: 0, fail: new Set() }); }
  ST.paint = null;
  const the = ST_SPANS.find(([v]) => v === ST.days)[2], many = statChans(s).length, shown = ST.busy || ST.ran >= stLong(ST.days) || !statLeft(s, ST.days).length;
  const pick = (label, options, value, set) => fmPick({ look: "seg", label, options, value, set: (v) => { set(v); renderServerSettings(); } });
  el.append(mkEl("div", { class: "st-top" }, pick("Period", ST_SPANS.map(([v, l]) => [v, l]), ST.days, (v) => { statStop(); ST.days = v; }),
    shown && pick("Show it as", [{ value: "charts", label: "Charts", icon: "poll" }, { value: "table", label: "Table", icon: "table" }], ST.look, (v) => { ST.look = v; })));
  if (!shown) {
    el.append(mkEl("div", { class: "fm-card" }, lsEmpty({ icon: "poll", title: `Count ${the}`, text: `Your app loads ${ST.days ? "that much of" : "all of"} the ${many === 1 ? "channel" : `${many} channels`} you can see and counts here. Nothing is sent.`, act: { label: "Count", primary: true, run: () => { stGo(s); } } })));
    return;
  }
  const bar = fmProgress({ label: "Counting" }), stop = fmBtn({ label: "Stop", run: () => { statStop(); paint(); } }), run = ST.busy && mkEl("div", { class: "st-run" }, mkEl("div", { class: "fm-card" }, bar, stop));
  const div = (cls) => mkEl("div", { class: cls }), note = div("st-note"), tiles = div("st-tiles"), body = div("st-body"), time = div("st-in"), hour = div("st-in"), week = div("st-in"), chans = div("st-chans");
  const first = fmGroup({ title: "Messages per day" }, time);
  const parts = [first, fmGroup({ title: "When people write", more: "In your time zone." }, mkEl("div", { class: "st-two" }, hour, week)), fmGroup({ title: "Channels", bare: true, foot: "The channels you can see. Threads, forum posts and what was deleted or has disappeared aren't counted." }, chans)];
  let was = "", rows = -1;
  const sum = () => statChans(s).reduce((n, id) => n + boxFor(s, id).rows.length, 0);
  function paint() {
    const r = statCount(s, ST.days), t = stTime(r), left = ST.busy ? [] : statLeft(s, ST.days), empty = !r.total && !ST.busy;
    rows = sum();
    if (ST.busy) bar.set(ST.part, ST.say);
    else if (run && !run.inert) { // counted: it says so and goes
      const had = run.contains(document.activeElement);
      bar.set(1, `${stMsgs(r.total)} counted`);
      run.inert = true; run.classList.add("done");
      if (had) stFocus(".st-top input:checked");
    }
    note.replaceChildren(...(left.length ? [fmNote({ title: "Not everything is counted", text: ST.fail.size ? `Couldn't load ${stNames(s, left)}.` : `${stNames(s, left)} ${left.length === 1 ? "goes" : "go"} back further than was read so far.`, act: { label: ST.fail.size ? "Try again" : "Read on", run: () => { stGo(s); } } })] : []));
    const day = r.total / r.over;
    tiles.replaceChildren(lsStats([{ value: stNum(r.total), label: r.total === 1 ? "Message" : "Messages", icon: "chat", tip: r.total > 9999 ? r.total.toLocaleString() : null }, { value: stNum(day >= 10 ? Math.round(day) : Math.round(day * 10) / 10), label: "A day, on average", icon: "calendar" },
      { value: stNum(r.people), label: r.people === 1 ? "Person who wrote" : "People who wrote", icon: "edit" }, { value: stNum(r.joined), label: ST.days ? "Joined" : "Members now", icon: ST.days ? "user-plus" : "users" }]));
    if (empty) { was = ""; body.replaceChildren(mkEl("div", { class: "fm-card" }, lsEmpty({ icon: "chat", title: "No messages", text: ST.days ? `Nobody wrote anything in ${the}.` : "Nobody has written anything yet." }))); return; }
    first.querySelector(".fm-h").textContent = "Messages per " + t.unit;
    stShow(time, { ...t, label: "Messages per " + t.unit, head: t.unit[0].toUpperCase() + t.unit.slice(1) }, t.vals);
    stShow(hour, { label: "Messages per hour of the day", head: "Hour", name: (i) => `${stHour(i)} to ${stHour(i + 1)}`, tick: (i) => (i % 6 ? "" : stHour(i)) }, r.hour);
    const wd = (i, weekday) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday });
    stShow(week, { label: "Messages per weekday", head: "Weekday", name: (i) => wd(i, "long"), tick: (i) => wd(i, "short") }, r.week);
    const now = JSON.stringify(r.chans);
    if (now !== was) { // (the list stays as it is while nothing in it changed: it may be open to its end, or have the focus)
      const all = was && !chans.querySelector(".ls-rest"), a = chans.contains(document.activeElement) && document.activeElement.closest(".ls-row"), max = Math.max(1, r.chans[0] ? r.chans[0].n : 1);
      was = now;
      chans.style.setProperty("--st-n", Math.max(1, ...r.chans.map((c) => stNum(c.n).length)) + "ch"); // (one width for all numbers, so all bars have the same scale)
      chans.replaceChildren(lsList({ label: "Channels", few: all ? 0 : 8, rows: r.chans.map((c) => ({ id: c.id, pic: mkEl("span", { class: "ch-pic" }, chanIconEl(s, s.channels.get(c.id))), title: c.name, tone: c.n ? "" : "dim", sub: c.n ? "" : "No messages", body: c.n > 0 && mkEl("span", { class: "st-bar" }, mkEl("i", { style: `width:${(c.n / max) * 100}%` })), value: c.n ? stNum(c.n) : "", tip: "Open this channel", run: () => { closeServerSettings(); openServer(s.id, c.id); } })) }));
      if (a) stFocus(`.st-chans [data-id="${CSS.escape(a.dataset.id)}"] .ls-main`);
    }
    if (!body.contains(first)) body.replaceChildren(...parts);
  }
  paint();
  ST.paint = () => { if (el.isConnected) paint(); }; // (not while another page is open)
  el.append(...[run, note, tiles, body].filter(Boolean));
  // what is written meanwhile counts too
  const t = setInterval(() => { if (!el.isConnected) clearInterval(t); else if (!ST.busy && sum() !== rows) paint(); }, 4000);
}

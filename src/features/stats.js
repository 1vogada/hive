import { HISTORY } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { dayValue } from "../kit/when.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { renderServerSettings, SD, srvCard } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { scheduleRender } from "../render/log.js";
import { clearedId } from "../channels/clear.js";

// ---------- server statistics ----------
// Server settings → Statistics: how many messages, on which days and hours, in which channels. Counted here, in this app,
// out of the messages it can read: nothing is sent, and there is no number the server or anyone else could look up.
// "Count" loads each channel I can see back to the start of the period (at most ST_PAGES pages), newest days first,
// and shows what it has so far. Threads and forum posts aren't counted: each has a room of its own.
const ST_PAGES = 40, ST_DAYS = [[7, "7 days"], [30, "30 days"], [90, "90 days"]];
const ST = { sid: "", days: 30, run: 0, busy: false, done: 0, all: 0, res: null, cut: [] }; // the page's state: lost with a reload

const stFrom = (days) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return d.getTime(); }; // whole days, today is the last
// what is loaded now, from ms `from` on
function statCount(s, days) {
  const from = stFrom(days), day = Array(days).fill(0), hour = Array(24).fill(0), week = Array(7).fill(0), chans = [], people = new Set();
  const index = new Map(day.map((_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return [dayValue(d), i]; }));
  let total = 0;
  for (const chId of s.chOrder) {
    if (!s.channels.has(chId) || !canSee(s, chId)) continue;
    let n = 0;
    for (const m of boxFor(s, chId).rows) {
      const d = new Date(m.at), i = m.deleted || m.local || clearedId(s, chId, m.id) ? undefined : index.get(dayValue(d));
      if (i === undefined) continue;
      n++; day[i]++; hour[d.getHours()]++; week[(d.getDay() + 6) % 7]++; people.add(m.s);
    }
    total += n;
    if (n) chans.push({ id: chId, name: s.channels.get(chId).name, n });
  }
  const joined = [...s.g.roster.values()].filter((r) => !r.left && r.joined && Date.parse(r.joined) >= from).length;
  return { from, total, day, hour, week, people: people.size, joined, chans: chans.sort((a, b) => b.n - a.n) };
}
async function statLoad(s, days) {
  const run = ++ST.run, from = stFrom(days), live = () => run === ST.run && SD.s === s, list = s.chOrder.filter((id) => s.channels.has(id) && canSee(s, id));
  Object.assign(ST, { sid: s.id, days, busy: true, done: 0, all: list.length, res: statCount(s, days), cut: [] });
  const show = () => { ST.res = statCount(s, days); if (live() && SD.tab === "stats") renderServerSettings(); };
  renderServerSettings();
  let shown = Date.now();
  for (const id of list) {
    const c = s.channels.get(id), box = boxFor(s, id);
    try {
      if (!box.loaded) await loadChannel(s, id);
      for (let i = 0; box.more && box.firstId != null && live(); i++) {
        if (box.rows.length && Date.parse(box.rows[0].at) < from) break;
        if (i >= ST_PAGES) { ST.cut.push(c.name); break; }
        const was = box.firstId, rows = await s.conn.history(c.room, { beforeId: was });
        box.more = rows.length >= HISTORY;
        await enqueue(s, async () => { box.batch = true; try { for (const r of rows) await handleRow(s, r, false); } finally { box.batch = false; } });
        if (box.firstId === was || (rows.length && rows.every((r) => Date.parse(r.created_at) < from))) break;
      }
    } catch (e) { console.error(e); ST.cut.push(c.name); }
    if (!live()) { if (run === ST.run) ST.busy = false; return; }
    ST.done++;
    if (Date.now() - shown > 700) { shown = Date.now(); show(); }
  }
  ST.busy = false;
  if (S.current === s.id) scheduleRender();
  show();
}

// ---- the charts: one series each, so one color, a bar's number in its tooltip, and the biggest one written out
const stNum = (n) => n.toLocaleString();
const stMsgs = (n) => `${stNum(n)} message${n === 1 ? "" : "s"}`;
function stBars(label, vals, name, tick) {
  const max = Math.max(...vals, 1), top = vals.indexOf(Math.max(...vals)), tip = mkEl("div", { class: "st-tip", hidden: true });
  const plot = mkEl("div", { class: "st-plot", role: "list", "aria-label": label }, vals.map((v, i) => {
    const bar = mkEl("div", { class: "st-col", role: "listitem", tabindex: "0", "aria-label": `${name(i)}: ${stMsgs(v)}` }, mkEl("i", { style: `height:${v ? Math.max(2, (v / max) * 100) : 0}%` }));
    const on = () => { tip.replaceChildren(mkEl("b", { text: stMsgs(v) }), " " + name(i)); tip.hidden = false; tip.style.left = Math.min(Math.max(bar.offsetLeft + bar.offsetWidth / 2, 70), plot.offsetWidth - 70) + "px"; };
    bar.onpointerenter = bar.onfocus = on;
    bar.onpointerleave = bar.onblur = () => { tip.hidden = true; };
    return bar;
  }));
  const axis = mkEl("div", { class: "st-axis", "aria-hidden": "true" }, vals.map((_, i) => mkEl("span", { text: tick(i) })));
  return mkEl("div", { class: "st-chart" }, mkEl("p", { class: "muted small", text: vals[top] ? `Most: ${name(top)}, ${stMsgs(vals[top])}` : "No messages" }), mkEl("div", { class: "st-wrap" }, plot, tip), axis);
}
export function srvStats(s, el) {
  const r = ST.sid === s.id ? ST.res : null, busy = ST.busy && ST.sid === s.id;
  const pick = mkEl("select", { "aria-label": "Period", disabled: busy }, ST_DAYS.map(([v, l]) => mkEl("option", { value: String(v), text: "Last " + l, selected: v === ST.days })));
  el.append(srvCard(null, mkEl("p", { class: "muted", text: "Counted in your own app from the messages you can read. Nobody else gets these numbers, and nothing is sent anywhere." }),
    mkEl("div", { class: "row" }, pick, busy ? mkEl("button", { type: "button", text: "Stop", onclick: () => { ST.run++; ST.busy = false; renderServerSettings(); } })
      : mkEl("button", { type: "button", class: "primary", text: r ? "Count again" : "Count", onclick: () => { statLoad(s, Number(pick.value)); } })),
    busy ? mkEl("p", { class: "muted small", role: "status", text: `Reading channel ${Math.min(ST.done + 1, ST.all)} of ${ST.all}…` }) : null,
    r && ST.cut.length ? mkEl("p", { class: "muted small", text: `Too much to read all of it, so these are counted in part: ${ST.cut.map((n) => "#" + n).join(", ")}.` }) : null));
  if (!r) return;
  const dayAt = (i) => { const d = new Date(r.from); d.setDate(d.getDate() + i); return d; }, two = (n) => String(n).padStart(2, "0");
  const wd = (i, weekday) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday }), n = r.day.length, step = n <= 7 ? 1 : n <= 30 ? 7 : 14;
  el.append(srvCard("In short", mkEl("div", { class: "st-tiles" }, [["Messages", r.total], ["A day", Math.round((r.total / n) * 10) / 10], ["People who wrote", r.people], ["Joined", r.joined]]
    .map(([l, v]) => mkEl("div", { class: "st-tile" }, mkEl("b", { text: stNum(v) }), mkEl("span", { text: l }))))),
  srvCard("Messages per day", stBars("Messages per day", r.day, (i) => dayAt(i).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }), (i) => ((n - 1 - i) % step ? "" : dayAt(i).toLocaleDateString([], { day: "numeric", month: "short" })))),
  srvCard("Busy hours", stBars("Messages per hour of the day", r.hour, (i) => `${two(i)}:00 to ${two((i + 1) % 24)}:00`, (i) => (i % 6 ? "" : two(i) + ":00"))),
  srvCard("Busy weekdays", stBars("Messages per weekday", r.week, (i) => wd(i, "long"), (i) => wd(i, "short"))),
  srvCard("Active channels", r.chans.length ? mkEl("ol", { class: "st-list" }, r.chans.slice(0, 15).map((c) => mkEl("li", {}, mkEl("span", { class: "st-name", text: "#" + c.name }), mkEl("span", { class: "st-track" }, mkEl("i", { style: `width:${(c.n / r.chans[0].n) * 100}%` })), mkEl("span", { class: "st-n", text: stNum(c.n) })))) : mkEl("p", { class: "muted", text: "No messages in this period." }),
    mkEl("p", { class: "muted small", text: "Messages in the channels you can see. Threads and forum posts aren't counted." })));
}

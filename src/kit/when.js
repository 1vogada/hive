import { dateMs } from "../shared/messages.js";
import { isTouch } from "../core/helpers.js";
import { mkEl } from "./el.js";
import { heard } from "./float.js";
import { openMenu, openPop } from "./menu.js";
import { fmBtn, fmCols, fmField, fmPick } from "./form.js";
import { fmtTime } from "../render/message.js";

// ---------- days, times and "for how long" ----------
// One way to ask for a moment and one way to say it, everywhere: an event, a reminder, a ban that ends, a message for later.
//   fmDate({label, value: "2026-12-24", min, max, marks, input, set})   a day: typed, or clicked in a month (marks: calMonth's)
//   fmTime({label, value: "20:00", input, set})                  a time: typed, or picked from a list
//   fmWhen({title, options, none, value, min, max, set})         "1 hour", "tomorrow at 9:00", or a day and a time of your own
//   fmAmount({title, options, value, own, set})                  a length or a number: a few to click, or your own
//   calMonth({value, min, max, marks, pick})                     a month to click a day in (← → ↑ ↓, Page up and down)
//   whenText(ms)   "tomorrow at 9:00" (ms, false: only "tomorrow")     dayText("2026-12-24")   "Tomorrow" (true: "tomorrow")     fmtIn(ms)   "2 h 5 min"
// A day is always "2026-12-24" (dayValue(date), dayStr(1) is tomorrow), a moment is ms.
const two = (n) => String(n).padStart(2, "0");
export const dayValue = (d) => `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; // (an <input type=date>'s value)
export const dayStr = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return dayValue(d); };
const dayDate = (v) => { const [y, m, n] = String(v).split("-").map(Number), d = new Date(2000, 0, 1); d.setFullYear(y, m - 1, n); return d; }; // (years before 100 too)
const clockValue = (d) => two(d.getHours()) + ":" + two(d.getMinutes());
const daysTo = (d) => Math.round((dayDate(dayValue(d)) - dayDate(dayStr())) / 864e5);
export const shortDay = (d) => d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
export function dayText(v, mid = false) { const d = dayDate(v), t = { 0: "Today", 1: "Tomorrow", "-1": "Yesterday" }[daysTo(d)]; return !t ? shortDay(d) : mid ? t.toLowerCase() : t; } // (mid: in the middle of a sentence)
// "today at 20:00", "tomorrow at 9:00", "Thursday at 20:00" (this week), "Thu, 24 Dec at 20:00"
export function whenText(ms, time = true) {
  const d = new Date(dateMs(ms)), n = daysTo(d);
  return `${n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 1 && n < 7 ? d.toLocaleDateString([], { weekday: "long" }) : shortDay(d)}${time ? ` at ${fmtTime(d)}` : ""}`;
}
export const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export function fmtIn(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return sec + " s";
  const min = Math.ceil(sec / 60);
  if (min < 60) return min + " min";
  const h = Math.floor(min / 60), mm = min % 60;
  if (h < 24) return h + " h" + (mm ? " " + mm + " min" : "");
  const d = Math.floor(h / 24), hh = h % 24;
  return d + (d === 1 ? " day" : " days") + (hh ? " " + hh + " h" : "");
}

// ---- a month as a grid; weeks start on Monday. A click on its name shows the twelve months of the year
//   value   the chosen day ("" none)       at      a day in the month it starts on (else the chosen one's, or this one)
//   min, max   the days that can be chosen     again   true: a click on the chosen day takes the choice back
//   marks(day) → {dots: ["ev", ...], say: "2 events"}: what is on that day      pick(day)      shows(): another month is there now
// → element with .value (the chosen day), .put(day), and .draw() (after marks changed)
export function calMonth(o) {
  const el = mkEl("div", { class: "cal" }), ok = (v) => (!o.min || v >= o.min) && (!o.max || v <= o.max);
  let on = o.value || "", at = dayDate(on || o.at || dayStr()), months = false;
  at.setDate(1);
  const head = (label, before, after, go, name) => {
    const btn = (n, ico, tip) => mkEl("button", { type: "button", class: "icon-btn cal-nav", ico, title: tip, "aria-label": tip, onclick: () => go(n) });
    return mkEl("div", { class: "cal-head" }, btn(-1, "back", before), mkEl("button", { type: "button", class: "cal-name", title: months ? "Back to the days" : "Pick a month", onclick: () => { months = !months; shown = ""; draw(); el.querySelector(".cal-name").focus(); } }, label),
      name && fmBtn({ label: name, ghost: true, small: true, run: () => { at = dayDate(dayStr()); at.setDate(1); months = false; if (o.shows) o.shows(); draw(dayStr()); } }), btn(1, "next", after));
  };
  const drawMonths = () => {
    const y = at.getFullYear(), now = dayStr().slice(0, 7);
    const grid = mkEl("div", { class: "cal-months", role: "group", "aria-label": "Months" }, Array.from({ length: 12 }, (_, m) => {
      const d = new Date(at); d.setMonth(m); const v = dayValue(d).slice(0, 7), last = new Date(d); last.setMonth(m + 1, 0);
      return mkEl("button", { type: "button", class: "cal-mon" + (m === at.getMonth() ? " on" : "") + (v === now ? " today" : ""), disabled: !!((o.max && v > o.max.slice(0, 7)) || (o.min && dayValue(last) < o.min)), onclick: () => { at.setMonth(m); months = false; shown = ""; if (o.shows) o.shows(); draw(); el.querySelector(".cal-name").focus(); } }, d.toLocaleDateString([], { month: "short" }));
    }));
    el.replaceChildren(head(String(y), "Year before", "Next year", (n) => { at.setFullYear(y + n); draw(); el.querySelectorAll(".cal-nav")[n < 0 ? 0 : 1].focus({ preventScroll: true }); }), grid);
    tell(String(y));
  };
  const month = (n) => { at.setMonth(at.getMonth() + n); if (o.shows) o.shows(); draw(); };
  let shown = ""; // (what was said last; "": the focus goes to its name now, that says it)
  const tell = (t) => { if (shown && t !== shown) heard(t); shown = t; };
  function draw(focus = "") {
    if (months) return drawMonths();
    const a = document.activeElement, had = !focus && a && el.contains(a) ? a.getAttribute("aria-label") : "";
    const y = at.getFullYear(), m = at.getMonth(), today = dayStr(), here = dayValue(at).slice(0, 7), off = (at.getDay() + 6) % 7, grid = mkEl("div", { class: "cal-grid", role: "group", "aria-label": "Days" });
    for (let i = 0; i < 7; i++) grid.append(mkEl("span", { class: "cal-wd", "aria-hidden": "true", text: new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: "short" }).slice(0, 2) }));
    const days = Array.from({ length: Math.ceil((off + new Date(y, m + 1, 0).getDate()) / 7) * 7 }, (_, i) => { const d = new Date(at); d.setDate(1 - off + i); return [dayValue(d), d]; });
    let stop = focus || (on.startsWith(here) ? on : today.startsWith(here) ? today : dayValue(at)); // (the one day Tab goes to: the first that can be chosen, when that one can't)
    if (!ok(stop)) { const can = days.filter(([v]) => ok(v)), first = can.find(([v]) => v.startsWith(here)) || can[0]; if (first) stop = first[0]; }
    for (const [v, d] of days) {
      const x = (o.marks && o.marks(v)) || {};
      grid.append(mkEl("button", { type: "button", class: "cal-day" + (d.getMonth() === m ? "" : " out") + (v === today ? " today" : "") + (v === on ? " on" : ""), "aria-pressed": String(v === on), "aria-current": v === today ? "date" : null, title: x.say || null, "data-day": v, tabindex: v === stop ? "0" : "-1", disabled: !ok(v),
        "aria-label": d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) + (x.say ? ": " + x.say : ""), onclick: () => { on = el.value = o.again && on === v ? "" : v; draw(v); o.pick(on); } },
        String(d.getDate()), x.dots && x.dots.length > 0 && mkEl("span", { class: "cal-dots" }, x.dots.map((k) => mkEl("i", { class: k })))));
    }
    grid.onkeydown = (e) => {
      const b = e.target.closest(".cal-day"), by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], mo = { PageUp: -1, PageDown: 1 }[e.key];
      if (!b || (!by && !mo) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); e.stopPropagation();
      const d = dayDate(b.dataset.day), day = d.getDate();
      if (by) d.setDate(day + by); else { d.setDate(1); d.setMonth(d.getMonth() + mo); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
      const v = dayValue(d);
      if (!ok(v)) return;
      if (v.slice(0, 7) !== here) { at = new Date(d); at.setDate(1); if (o.shows) o.shows(); draw(v); return; }
      for (const q of grid.querySelectorAll(".cal-day")) { q.tabIndex = q.dataset.day === v ? 0 : -1; if (q.dataset.day === v) q.focus(); }
    };
    const said = at.toLocaleDateString([], { month: "long", year: "numeric" });
    el.replaceChildren(head(said, "Month before", "Next month", month, today.startsWith(here) || !ok(today) ? "" : "Today"), grid);
    tell(said);
    const to = focus ? grid.querySelector(`[data-day="${focus}"]`) : had && [...el.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === had);
    if (to) to.focus({ preventScroll: true });
  }
  el.value = on;
  el.draw = () => draw();
  el.put = (v) => { on = el.value = v; draw(); };
  draw();
  return el;
}

// ---- a day, a time. Typed as the browser does it; the button in the box opens Hive's own month or list. A phone keeps its
// own wheel, and Firefox its own calendar (it can't be switched off there)
const ownPicker = () => !isTouch && !("MozAppearance" in document.documentElement.style);
export function fmDate(o) {
  const f = fmField({ ...o, type: "date", cls: "fm-date" + (o.cls ? " " + o.cls : ""), tool: ownPicker() && { icon: "calendar", label: "Pick a day", run: (b) => openPop(b, (lv) => calMonth({ value: f.value, min: o.min, max: o.max, marks: o.marks, pick: (d) => { lv.close(); f.put(d); } }), { label: "Pick a day", align: "end", cls: "mn-cal", focus: (lv) => lv.el.querySelector(".cal-day[tabindex='0']") }) } });
  return f;
}
export function fmTime(o) {
  const f = fmField({ ...o, type: "time", cls: "fm-date" + (o.cls ? " " + o.cls : ""), tool: ownPicker() && { icon: "clock", label: "Pick a time", run: (b) => openMenu(b, () => {
    // (it opens where the time in the box is, or where it is now)
    const [h, min] = (f.value || clockValue(new Date())).split(":").map(Number), near = Math.round((h * 60 + min) / 30) % 48;
    return Array.from({ length: 48 }, (_, i) => { const d = new Date(2024, 0, 1, Math.floor(i / 2), (i % 2) * 30), v = clockValue(d); return { label: fmtTime(d), picked: v === f.value, near: i === near, run: () => f.put(v) }; });
  }, { label: "Pick a time", align: "end", cls: "mn-times" }) } });
  return f;
}

// ---- a moment: a few to click, and a day and a time of your own
//   options  [[ms, "1 hour"], ...]: that long from now; or {label, at: () => ms, icon}: "Tomorrow at 9:00"
//   none     the words for no end ("For good"): value 0      own   the words for your own day and time, false: only the choices
//   value    the moment it is set to now (0: none, or the first choice)     start  the number of the choice it begins on when
//            there is no value yet, for one that isn't the first and with "none" there too
//   min, max how far from now it may be (ms); soon, late: what it says when it isn't
//   now      the clock it is counted on (the database's, for what every app has to agree on): value is on that clock too
//   say(ms)  the line under it ("Ends tomorrow at 9:00")     look   "chips", or "rows" with the moment on each
// → element with .value (ms, 0 for none) and .ok(): is it a moment that can be used? (it says why not)
export function fmWhen({ title, desc, label, options = [], none, own = "Pick a day and time", value = 0, min = 6e4, max = 0, now = Date.now, say = (ms) => capital(whenText(ms)), soon = "Pick a time in the future", late = "That is too far ahead", start = -1, set, look = "chips", cls }) {
  const off = () => now() - Date.now(), hour = (ms) => { const d = new Date(ms); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d; };
  const opts = options.filter(Boolean).map((x, i) => (Array.isArray(x) ? { value: "o" + i, label: x[1], at: () => now() + x[0] } : { ...x, value: "o" + i }));
  let on = value ? "own" : opts[start] ? opts[start].value : none ? "none" : opts.length ? opts[0].value : "own";
  const d0 = value ? new Date(value - off()) : hour(Date.now() + Math.max(min, Math.min(36e5, max || 36e5)));
  const day = fmDate({ label: "Day", value: dayValue(d0), min: dayValue(new Date(Date.now() + min)), max: max ? dayValue(new Date(Date.now() + max)) : null, input: () => tell() });
  const time = fmTime({ label: "Time", value: clockValue(d0), input: () => tell() });
  const box = fmCols(day, time), out = mkEl("p", { class: "fm-say", role: "status" });
  const get = () => { if (on === "none") return 0; if (on !== "own") return opts.find((x) => x.value === on).at(); const t = new Date(day.value + "T" + time.value).getTime(); return Number.isFinite(t) ? t + off() : NaN; };
  const why = () => { const v = get(); return on === "none" ? "" : !Number.isFinite(v) ? "Pick a day and a time" : v < now() + min - 1000 ? soon : max && v > now() + max + 1000 ? late : ""; };
  const show = (bad) => { const v = get(), w = bad ? why() : ""; out.classList.toggle("bad", !!w); out.textContent = w || (on === "none" || why() || (look === "rows" && on !== "own") ? "" : say(v - off())); out.hidden = !out.textContent; };
  const tell = () => { box.hidden = on !== "own"; show(on === "own"); if (set && !why()) set(get()); };
  // rows: the moment beside its name, without the day when that is today or already in the name ("Tomorrow morning 09:00")
  const at = (x) => { if (look !== "rows") return x; const ms = x.at() - off(), d = whenText(ms, false); return { ...x, extra: mkEl("span", { class: "fm-v", text: d === "today" || x.label.toLowerCase().includes(d.toLowerCase()) ? fmtTime(new Date(ms)) : capital(whenText(ms)) }) }; };
  const el = mkEl("div", { class: "fm-when" + (cls ? " " + cls : "") },
    (opts.length > 0 || none) && fmPick({ title, desc, label: label || title, look, value: on, options: [none && { value: "none", label: none }, ...opts.map(at), own && { value: "own", label: own, icon: look === "rows" && opts.some((x) => x.icon) ? "calendar" : null }].filter(Boolean), set: (v) => { on = v; tell(); if (v === "own" && !isTouch) day.input.focus(); } }), box, out);
  box.hidden = on !== "own";
  Object.defineProperty(el, "value", { get });
  el.ok = () => { const w = why(); show(true); if (w) (on === "own" ? day.input : out).focus(); return !w; };
  show(false);
  return el;
}
// ---- a length or a number: a few to click, and your own (own: {label, unit: "days", min, max, each: what one of them is
// in value's unit, start}). value and .value are in the options' unit; say(value) → a line under it
export function fmAmount({ title, desc, label, options, value, own = null, set, say, cls }) {
  const each = own ? own.each || 1 : 1, has = options.some(([v]) => v === value);
  let on = has || !own ? value : "own";
  const out = mkEl("p", { class: "fm-say", role: "status" });
  const num = own && fmField({ type: "number", aria: `${title || label}: ${own.unit}`, min: own.min, max: own.max, after: own.unit, value: has ? own.start || own.min : Math.round(value / each), input: () => tell(),
    check: (v) => (/^\d+$/.test(v) && +v >= own.min && +v <= own.max ? "" : `Pick ${own.min} to ${own.max} ${own.unit}`) });
  const get = () => (on === "own" ? +num.value * each : on), fine = () => on !== "own" || (/^\d+$/.test(num.value) && +num.value >= own.min && +num.value <= own.max);
  const paint = () => { if (num) num.hidden = on !== "own"; out.textContent = say && fine() ? say(get()) : ""; out.hidden = !out.textContent; };
  const tell = () => { paint(); if (num && on === "own") num.err(fine() ? "" : `Pick ${own.min} to ${own.max} ${own.unit}`); return set && fine() ? set(get()) : undefined; };
  // (a choice whose set fails goes back to the one before; a number someone types stays as it is typed)
  const pick = (v) => {
    const from = on, back = () => { on = from; paint(); };
    on = v;
    const r = tell();
    if (v === "own") { num.input.focus(); num.input.select(); }
    if (r === false) back();
    return r && typeof r.then === "function" ? r.then((x) => { if (x === false) back(); return x; }, (e) => { back(); throw e; }) : r;
  };
  const el = mkEl("div", { class: "fm-when" + (cls ? " " + cls : "") }, fmPick({ title, desc, label: label || title, look: "chips", value: on, options: [...options.map(([v, l]) => ({ value: v, label: l })), own && { value: "own", label: own.label || "Custom" }].filter(Boolean), set: pick }), num, out);
  paint();
  Object.defineProperty(el, "value", { get });
  el.ok = () => (fine() ? true : num.ok());
  return el;
}

import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { CLOCK } from "../core/identity.js";
import { mkEl } from "../kit/el.js";
import { fmCols, fmLive, fmPick } from "../kit/form.js";
import { dayValue, fmDate, fmTime } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { fmtTime } from "../render/message.js";
import { laterParse } from "./send-later.js";
import { CMP } from "../chat/extras.js";
import { cmpButton } from "../composer/extra-buttons.js";
import { putIn } from "./table-maths.js";

// ---------- times in everyone's own time zone ----------
// "<t:1798056000:F>" in a message (seconds since 1970, then how to write it; Discord's format) shows as that moment on
// the reader's own clock. Nothing but the number is sent: no time zone, and older apps show the tag as typed.
//   t 20:00 · T 20:00:30 · d 22/12/2026 · D 22 December 2026 · f (or nothing) date and time · F with the weekday · R in 3 hours
// Written with the 🕒 button (timeDialog) or "/time tomorrow 20:00 Game night". Hooks: fillInline / fillPlain
// (timeEl), snippet (timePlain: replies, notifications, search, pins).
const TIME_TAG = "<t:-?\\d{1,12}(?::[tTdDfFR])?>";
const TIME_RE = /<t:(-?\d{1,12})(?::([tTdDfFR]))?>/g, TIME_ONE = /^<t:(-?\d{1,12})(?::([tTdDfFR]))?>$/;
const TIME_MAX = 253402300799; // the year 9999
const TIME_STYLES = [["F", "With the weekday"], ["f", "Day and time"], ["D", "Day"], ["d", "Day, short"], ["t", "Time"], ["R", "Counts down by itself"]];
const REL = [["year", 31557600e3], ["month", 2629800e3], ["week", 604800e3], ["day", 86400e3], ["hour", 3600e3], ["minute", 60e3]];
let relFmt = null;
export function timeRel(ms) {
  relFmt ||= new Intl.RelativeTimeFormat("en");
  const d = ms - Date.now(), a = Math.abs(d);
  for (const [u, n] of REL) if (a >= n * (u === "minute" ? 1 : 1.5)) return relFmt.format(Math.round(d / n), u);
  return d >= 0 ? "in less than a minute" : "just now";
}
function timeText(ms, f) {
  const d = new Date(ms), date = (o) => d.toLocaleDateString([], o), long = { day: "numeric", month: "long", year: "numeric" };
  if (f === "t") return fmtTime(d);
  if (f === "T") return d.toLocaleTimeString([]);
  if (f === "d") return date();
  if (f === "D") return date(long);
  if (f === "F") return date({ weekday: "long", ...long }) + ", " + fmtTime(d);
  if (f === "R") return timeRel(ms);
  return date(long) + ", " + fmtTime(d);
}
const timeOf = (sec) => (Math.abs(sec) <= TIME_MAX ? sec * 1000 : null);
// a tag as an element, or null when it isn't a usable time
export function timeEl(tag) {
  const m = TIME_ONE.exec(tag), ms = m ? timeOf(Number(m[1])) : null;
  if (ms == null) return null;
  const f = m[2] || "f";
  const el = mkEl("time", { class: "t-tag", datetime: new Date(ms).toISOString(), title: timeText(ms, "F") + " (" + (f === "R" ? "your time" : timeRel(ms)) + ")", ico: "clock" }, timeText(ms, f));
  if (f === "R") el.dataset.rel = String(ms);
  return el;
}
export const timePlain = (t) => (t && t.includes("<t:") ? t.replace(TIME_RE, (all, sec, f) => { const ms = timeOf(Number(sec)); return ms == null ? all : timeText(ms, f || "f"); }) : t);
// "in 3 hours" goes stale
setInterval(() => {
  if (document.hidden) return;
  for (const el of document.querySelectorAll("time.t-tag[data-rel]")) { const t = timeRel(Number(el.dataset.rel)); if (el.lastChild.nodeValue !== t) el.lastChild.nodeValue = t; }
}, 20000);

// "/time <when> [text]": the tag, then the text ("" when it isn't a time: the command says how to write it)
export function timeCmd(arg) {
  const w = laterParse(arg);
  if (!w) return "";
  const sec = Math.floor((w.at - CLOCK.off) / 60000) * 60;
  return (`<t:${sec}:F> ` + arg.slice(w.used).trim()).trim();
}
// the 🕒 button: pick a moment and how it is written, it goes into the box where the caret is
function timeDialog(k) {
  const d0 = new Date(Date.now() + 36e5);
  d0.setMinutes(0, 0, 0);
  let how = "F", last = d0.getTime(), again = () => {};
  const tag = (f) => `<t:${Math.floor(last / 1000)}:${f}>`, draw = () => { const v = new Date(day.value + "T" + hm.value).getTime(); if (Number.isFinite(v) && Math.abs(v / 1000) <= TIME_MAX) { last = v; again(); return true; } return false; };
  const day = fmDate({ label: "Day", value: dayValue(d0), input: draw }), hm = fmTime({ label: "Time", value: String(d0.getHours()).padStart(2, "0") + ":00", input: draw });
  // each way of writing it, as everyone will see it
  const looks = fmLive((redo) => { again = redo; return fmPick({ title: "Shown as", look: "cards", cls: "t-looks", value: how, options: TIME_STYLES.map(([f, name]) => ({ value: f, label: timeEl(tag(f)), desc: name })), set: (f) => { how = f; } }); });
  let zone = "";
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  dialogBox({ id: "dlgTime", title: "Add a time", sub: `In your own time${zone ? ` (${zone})` : ""}. Everyone reads it in theirs.`, icon: "clock", size: "md", body: [fmCols(day, hm), looks],
    acts: [{ label: "Cancel", close: true }, { label: "Add to message", primary: true, run: () => { if (draw()) return tag(how); const f = day.value ? hm : day; f.err(day.value ? "Pick a time" : "Pick a day"); f.input.focus(); return false; } }] }).done.then((x) => {
    if (x) putIn(k, x + " ");
  });
}
export function wireTimes() {
  for (const k of ["main", "thread"]) cmpButton(k, { id: "timeBtn", tid: "tTimeBtn", ico: "clock", title: "Add a time everyone sees in their own time zone (or type /time)", run: () => { if ($(CMP[k].ta).disabled) return toast("You can't write here"); timeDialog(k); } });
}

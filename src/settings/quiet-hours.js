import { fmtTime } from "../render/message.js";

// ---------- quiet hours: Do not disturb by itself, every day between two times ----------
// prefs.quiet {on, from: "22:00", to: "08:00", skip}: this device's clock, off by default. While they run, myStatus() is
// "dnd" (unless I'm invisible) and inDnd() true, so everything Do not disturb does applies. skip: the end of the
// quiet hours I left early by picking Online or Idle (ms); the next ones start as usual.
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export function normQuiet(q) {
  q = q && typeof q === "object" ? q : {};
  const hm = (v, d) => (typeof v === "string" && HM.test(v) ? v : d);
  return { on: q.on === true, from: hm(q.from, "22:00"), to: hm(q.to, "08:00"), skip: Number(q.skip) > 0 ? Number(q.skip) : 0 };
}
// when the quiet hours that run at `now` end (ms), 0 when none do. The same two times: no quiet hours
export function quietEnd(q, now = Date.now()) {
  if (!q.on || q.from === q.to) return 0;
  const d = new Date(now), hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  if (!(q.from < q.to ? hm >= q.from && hm < q.to : hm >= q.from || hm < q.to)) return 0;
  const [h, m] = q.to.split(":").map(Number), end = new Date(d);
  end.setHours(h, m, 0, 0);
  if (end <= d) end.setDate(end.getDate() + 1);
  return q.skip >= end.getTime() ? 0 : end.getTime();
}
// "22:00" as this Hive writes times ("10:00 PM" with the 12-hour clock)
export function clockText(hm) { const [h, m] = hm.split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0); return fmtTime(d); }

import { mkEl } from "../server/settings-dialog.js";

// ---------- local time and birthday on the profile card ----------
// Two profile fields, only there when someone fills them in (Edit profile → "Local time and birthday"):
//   tz: a time zone name ("Europe/Sofia"), shown as the time it is there now   bd: "MM-DD", never a year
// They ride on the profile event like pronouns (normProf), sealed with each server's key; null clears one.
const tzSeen = new Map(); // name -> usable (asking Intl is slow, and a stranger's profile may hold anything)
export function normTz(z) {
  if (typeof z !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-/]{1,39}$/.test(z)) return null;
  if (!tzSeen.has(z)) { let ok = true; try { new Intl.DateTimeFormat("en", { timeZone: z }); } catch { ok = false; } if (tzSeen.size > 2000) tzSeen.clear(); tzSeen.set(z, ok); }
  return tzSeen.get(z) ? z : null;
}
const BD_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export function normBd(b) {
  const m = typeof b === "string" && /^(\d\d)-(\d\d)$/.exec(b);
  return m && BD_DAYS[m[1] - 1] >= Number(m[2]) && Number(m[2]) > 0 ? b : null;
}
// how many minutes z is ahead of UTC at ms
function tzOffset(z, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: z, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000) / 60000);
}
// "Tue 21:05 · 2 hours ahead of you"
export function tzText(z, ms = Date.now()) {
  const d = tzOffset(z, ms) + new Date(ms).getTimezoneOffset(), a = Math.abs(d), h = Math.floor(a / 60), m = a % 60;
  const time = new Date(ms).toLocaleTimeString([], { timeZone: z, weekday: "short", hour: "2-digit", minute: "2-digit" });
  return time + " · " + (!a ? "same time as you" : [h && `${h} hour${h === 1 ? "" : "s"}`, m && `${m} min`].filter(Boolean).join(" ") + (d > 0 ? " ahead of you" : " behind you"));
}
const bdMonth = (i) => new Date(2024, i, 1).toLocaleDateString([], { month: "long" });
export function bdText(b, z = null, ms = Date.now()) {
  const [m, d] = b.split("-").map(Number), p = new Intl.DateTimeFormat("en-CA", { timeZone: z || undefined, month: "2-digit", day: "2-digit" }).formatToParts(ms); // (today where they are)
  const today = ["month", "day"].map((t) => p.find((x) => x.type === t).value).join("-");
  const leap = new Date(ms).getFullYear() % 4 ? "02-28" : "02-29"; // 29 February: a day earlier in other years
  return new Date(2024, m - 1, d).toLocaleDateString([], { day: "numeric", month: "long" }) + ((b === "02-29" ? leap : b) === today ? " · today 🎂" : "");
}
// Edit profile's rows for draft d
export function timeRows(d, draw) {
  const mine = normTz(Intl.DateTimeFormat().resolvedOptions().timeZone), all = Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [];
  const first = [...new Set([mine, d.tz].filter(Boolean))], nice = (z) => z.replace(/_/g, " ");
  const tz = mkEl("select", { "aria-label": "Local time", onchange: () => { d.tz = tz.value || null; draw(); } }, mkEl("option", { value: "", text: "Don't show it" }),
    first.map((z) => mkEl("option", { value: z, text: nice(z) + (z === mine ? " (this device)" : "") })), all.filter((z) => !first.includes(z)).map((z) => mkEl("option", { value: z, text: nice(z) })));
  tz.value = d.tz || "";
  const [m0, d0] = d.bd ? d.bd.split("-") : ["", ""], two = (n) => String(n).padStart(2, "0");
  const mon = mkEl("select", { "aria-label": "Birthday: month", onchange: () => set() }, mkEl("option", { value: "", text: "Don't show it" }), BD_DAYS.map((_, i) => mkEl("option", { value: two(i + 1), text: bdMonth(i) })));
  const day = mkEl("select", { "aria-label": "Birthday: day", onchange: () => set() });
  const days = (want) => { // the month's days
    const n = BD_DAYS[mon.value - 1] || 0;
    day.replaceChildren(...Array.from({ length: n }, (_, i) => mkEl("option", { value: two(i + 1), text: String(i + 1) })));
    day.hidden = !n;
    if (n) day.value = two(Math.min(Number(want) || 1, n));
  };
  const set = () => { days(day.value); d.bd = mon.value ? normBd(mon.value + "-" + day.value) : null; draw(); };
  mon.value = m0; days(d0);
  return [mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Local time" }), tz),
    mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Birthday (day and month only)" }), mkEl("div", { class: "row" }, mon, day))];
}

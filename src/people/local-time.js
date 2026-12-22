import { mkEl } from "../kit/el.js";
import { fmDrop, fmLabel, fmLive } from "../kit/form.js";
import { fmChoose } from "../kit/choose.js";
import { prefs } from "../settings/prefs.js";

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
// the time it is in z, written as my own clock is set (Settings → Language & Time)
const zoneTime = (z, ms, more) => new Date(ms).toLocaleTimeString([], { timeZone: z, hour: prefs.clock === "12" ? "numeric" : "2-digit", minute: "2-digit", ...(prefs.clock === "auto" ? {} : { hour12: prefs.clock === "12" }), ...more });
// "Tue 21:05 · 2 hours ahead of you"
export function tzText(z, ms = Date.now()) {
  const d = tzOffset(z, ms) + new Date(ms).getTimezoneOffset(), a = Math.abs(d), h = Math.floor(a / 60), m = a % 60;
  return zoneTime(z, ms, { weekday: "short" }) + " · " + (!a ? "same time as you" : [h && `${h} hour${h === 1 ? "" : "s"}`, m && `${m} min`].filter(Boolean).join(" ") + (d > 0 ? " ahead of you" : " behind you"));
}
const bdMonth = (i) => new Date(2024, i, 1).toLocaleDateString([], { month: "long" });
export function bdText(b, z = null, ms = Date.now()) {
  const [m, d] = b.split("-").map(Number), p = new Intl.DateTimeFormat("en-CA", { timeZone: z || undefined, month: "2-digit", day: "2-digit" }).formatToParts(ms); // (today where they are)
  const today = ["month", "day"].map((t) => p.find((x) => x.type === t).value).join("-");
  const leap = new Date(ms).getFullYear() % 4 ? "02-28" : "02-29"; // 29 February: a day earlier in other years
  return new Date(2024, m - 1, d).toLocaleDateString([], { day: "numeric", month: "long" }) + ((b === "02-29" ? leap : b) === today ? " · today 🎂" : "");
}
// every time zone with the time it is there now, this device's own first (made again after a minute)
let tzMade = { at: 0, list: [] };
function tzItems(own) {
  const mine = normTz(Intl.DateTimeFormat().resolvedOptions().timeZone), all = Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [];
  if (Date.now() - tzMade.at > 60000) {
    const item = (z) => { const p = z.replace(/_/g, " ").split("/"), city = p.pop(); return { value: z, label: city, words: z.replace(/[_/]/g, " "), sub: [p.join(", "), zoneTime(z, Date.now())].filter(Boolean).join(" · ") }; };
    tzMade = { at: Date.now(), list: [...new Set([mine, ...all].filter(Boolean))].map((z) => ({ ...item(z), group: z === mine ? "This device" : "All time zones" })) };
  }
  return own && !tzMade.list.some((x) => x.value === own) ? [{ value: own, label: own.replace(/_/g, " ") }, ...tzMade.list] : tzMade.list;
}
// Edit profile's part for draft d
export function timePart(d, draw) {
  const [m0, d0] = d.bd ? d.bd.split("-") : ["", ""], two = (n) => String(n).padStart(2, "0"), days = (m) => Array.from({ length: BD_DAYS[m - 1] || 0 }, (_, i) => [two(i + 1), String(i + 1)]);
  const mon = { v: m0 }, day = { v: d0 || "01" };
  const set = () => { d.bd = mon.v ? normBd(mon.v + "-" + day.v) : null; draw(); };
  return [
    fmLabel({ label: "Local time", hint: "Your card says what time it is for you now." }, fmChoose({ label: "Local time", none: "Don't show it", items: () => tzItems(d.tz), value: d.tz || "", set: (z) => { d.tz = z || null; draw(); } })),
    fmLive((again) => fmLabel({ label: "Birthday", hint: "Day and month, never a year." }, mkEl("div", { class: "pf-bd" },
      fmDrop({ label: "Birthday: month", options: [["", "Don't show it"], ...BD_DAYS.map((_, i) => [two(i + 1), bdMonth(i)])], value: mon.v, set: (v) => { mon.v = v; if (v) day.v = two(Math.min(Number(day.v), BD_DAYS[v - 1])); set(); again(); } }),
      mon.v && fmDrop({ label: "Birthday: day", options: days(mon.v), value: day.v, set: (v) => { day.v = v; set(); } }))))];
}

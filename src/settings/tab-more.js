import { $, DEMO } from "../core/constants.js";
import { saveBar, saveHolds } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { fmGroup, fmLive, fmPick, fmRow } from "../kit/form.js";
import { profileLocal } from "../people/profiles.js";
import { fmtTime } from "../render/message.js";
import { clockText } from "./quiet-hours.js";
import { openNews } from "../features/whats-new.js";
import { prefs, STATUSES } from "./prefs.js";
import { clearCustom, customStatusPart, hushNote, setStatus } from "./status.js";
import { setClock } from "./notify-levels.js";
import { US, usGo, usRenderSection } from "./page.js";

// --- Status: the four, and a line of my own under my name (settings/status.js customStatusPart)
export function usStatus(el) {
  let note = () => {}, bar = null;
  const redraw = () => usRenderSection({ keepScroll: true });
  el.append(fmLive((again) => { note = again; return hushNote(again, { quiet: true }) || mkEl("div", { hidden: true }); }),
  fmPick({ label: "Status", look: "cards", cls: "st-pick", value: prefs.status, set: (k) => { setStatus(k); note(); }, options: [
    ["online", STATUSES.online, "Turns Idle by itself after 10 minutes away", "st-online"],
    ["idle", STATUSES.idle, "Shows that you're away", "st-idle"],
    ["dnd", STATUSES.dnd, "No popups, no sounds", "st-dnd"],
    ["invisible", STATUSES.invisible, "You look offline, but can read and send", "st-off"]] }));
  const q = prefs.quiet;
  el.append(fmGroup({}, fmRow({ title: "Quiet hours", icon: "clock", desc: q.on ? `Do not disturb every day, ${clockText(q.from)} to ${clockText(q.to)}.` : "Do not disturb by itself, every day between two times.", value: q.on ? "On" : "Off", go: () => { if (!saveHolds($("dlgUser"))) usGo("notifications", "Quiet hours"); } }))); // (not away from a status that was only typed)
  const part = customStatusPart(() => { if (bar) bar.saveCheck(); });
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save status" });
  const form = mkEl("form", { noValidate: true, onsubmit: (e) => { e.preventDefault(); if (part.ok()) { part.save(); redraw(); } } },
    fmGroup({ title: "Custom status", desc: "A line under your name, for people in your servers and conversations.", more: "Encrypted, like your name. People see it while you're online: not while Hive is closed or you're Invisible.",
      act: prefs.custom && { label: "Clear", icon: "x", ghost: true, aria: "Clear custom status", run: () => { clearCustom(); redraw(); } } }, part),
    bar = saveBar(save, { dirty: part.dirty, discard: redraw }));
  el.append(form);
}

// --- Language & Time (Keybinds: settings/shortcuts.js)
export function usLanguage(el) {
  const two = new Date(2024, 0, 1, 14, 5), clock = (o) => mkEl("span", { class: "clk", text: two.toLocaleTimeString([], o) }), long = { hour: "2-digit", minute: "2-digit" };
  el.append(fmPick({ title: "Time format", look: "cards", value: prefs.clock, set: (v) => setClock(v), options: [
    { value: "auto", label: "Automatic", desc: "As your browser writes it", extra: clock(long), cls: "clk-c" },
    { value: "24", label: "24-hour", desc: "From 00:00 to 23:59", extra: clock({ ...long, hour12: false }), cls: "clk-c" },
    { value: "12", label: "12-hour", desc: "With AM and PM", extra: clock({ hour: "numeric", minute: "2-digit", hour12: true }), cls: "clk-c" }] }),
  fmGroup({ title: "Language" }, fmRow({ title: "Hive is in English", icon: "globe", desc: "The only language for now." }),
    fmRow({ title: "Dates", icon: "calendar", desc: `They follow your browser's language (${navigator.language || "its default"}).`, value: new Date().toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" }) })),
  fmGroup({}, fmRow({ title: "Your local time", icon: "clock", desc: "Your profile can say what time it is for you.", value: profileLocal().tz ? "Shown" : "Not shown", go: () => usGo("profile", "Local time") })));
}

// --- bottom of the nav: which Hive this is (app.js's Last-Modified, when the server sends one)
export function usVersion(box) {
  box.textContent = "";
  box.append(mkEl("div", { text: "Hive" + (DEMO ? " · demo mode" : "") }));
  box.append(mkEl("button", { type: "button", class: "link-btn us-news", text: "What's new", onclick: openNews }));
  if (!US.ver) US.ver = fetch("app.js", { method: "HEAD", cache: "no-cache" }).then((r) => r.headers.get("last-modified")).catch(() => null);
  US.ver.then((lm) => {
    const t = lm ? new Date(lm) : null;
    if (t && !isNaN(t) && box.isConnected) box.append(mkEl("div", { text: "Updated " + t.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) + " " + fmtTime(t) }));
  });
}

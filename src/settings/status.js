import { clean } from "../shared/basics.js";
import { oneEmoji } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { ID, PRES_RESIGN } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmLive, fmNote } from "../kit/form.js";
import { fmEmoji } from "../kit/choose.js";
import { capital, fmWhen, whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { avatarRef, profileLocal } from "../people/profiles.js";
import { paintNs } from "../people/name-style.js";
import { paintImg } from "../people/pictures.js";
import { trackMe } from "../chat/live.js";
import { cur } from "../render/render.js";
import { fmtTime } from "../render/message.js";
import { renderMe } from "../render/members.js";
import { quietEnd } from "./quiet-hours.js";
import { normCustom, prefs, savePrefs, STATUSES } from "./prefs.js";
import { settingsSync } from "./sync.js";
import { usGo } from "./page.js";

// ---------- your status: online / idle / do not disturb / invisible ----------
// "online" turns into idle by itself after IDLE_MS without input (also while the tab is hidden).
// Sent in the encrypted presence payload: {n, s, idle, st, cs: {t, e, until}}. idle stays for older
// clients; invisible means not tracking presence at all (you can still read and send).
const IDLE_MS = 10 * 60 * 1000;
export const activity = { last: Date.now(), auto: false, quiet: false };
export function myStatus() {
  if (prefs.status === "invisible" || prefs.status === "dnd") return prefs.status;
  if (quietEnd(prefs.quiet)) return "dnd"; // (quiet hours)
  return prefs.status !== "online" ? prefs.status : activity.auto ? "idle" : "online";
}
export const inDnd = () => prefs.status === "dnd" || !!quietEnd(prefs.quiet); // (Invisible doesn't turn quiet hours off)
export function presenceExtra() {
  const st = myStatus();
  const out = { idle: st === "idle", st };
  if (prefs.custom) out.cs = prefs.custom;
  return out;
}
function retrackAll() { for (const s of S.servers.values()) trackMe(s).catch((e) => console.error(e)); }
const customOver = () => !!prefs.custom && !!prefs.custom.until && prefs.custom.until <= Date.now();
// rechecks auto-idle and the custom status expiry; republishes presence when something changed
export function refreshStatus(force) {
  const auto = Date.now() - activity.last >= IDLE_MS;
  const quiet = !!quietEnd(prefs.quiet);
  const changed = auto !== activity.auto || quiet !== activity.quiet;
  activity.auto = auto; activity.quiet = quiet;
  // a custom status that ran out: like a mute, only once the newest settings are here (endMutes)
  if (customOver()) settingsSync.newest().then((ok) => { if (ok && customOver()) { prefs.custom = null; savePrefs(); refreshStatus(true); } });
  if (changed || force) { retrackAll(); renderMe(); }
  else for (const s of S.servers.values()) if (s.ready && s.trackedAt && Date.now() - s.trackedAt >= PRES_RESIGN) trackMe(s).catch((e) => console.error(e)); // (bot presence) a fresh signature
}
export function bumpActivity() {
  activity.last = Date.now();
  if (activity.auto) refreshStatus();
}
export function setStatus(st) {
  if (!STATUSES[st]) return;
  prefs.status = st;
  // picking Online or Idle during quiet hours ends them for this time (quiet hours)
  const quiet = quietEnd(prefs.quiet);
  if (quiet && (st === "online" || st === "idle")) prefs.quiet.skip = quiet;
  savePrefs();
  refreshStatus(true);
  toast(st === "dnd" ? "Do not disturb: no notification popups or sounds" : st === "invisible" ? "Invisible: you show as offline, but can still read and send" : "Status: " + STATUSES[st]);
}
// the quiet hours that run now are over, this once; the status I picked stays as it is
function endQuiet() { prefs.quiet.skip = quietEnd(prefs.quiet); savePrefs(); refreshStatus(true); }
// why nothing pops up or plays right now, and the way out: on top of Status (quiet: only what isn't plain to see there) and of
// Notifications & Sounds. null while nothing is held back
export function hushNote(again, { quiet = false } = {}) {
  const end = quietEnd(prefs.quiet), left = prefs.dndImportant ? "Only /important messages get through" : "No popups and no sounds";
  if (prefs.status === "dnd") return quiet ? null : fmNote({ icon: "st-dnd", title: "You're on Do not disturb", text: left + " until you pick another status.", act: { label: "Change status", run: () => usGo("status") } });
  return !end ? null : fmNote({ icon: "clock", tone: "accent", title: `Quiet hours until ${fmtTime(new Date(end))}`, text: (prefs.status === "invisible" ? "" : "You show as Do not disturb. ") + left + " until then.", act: { label: "End them now", run: () => { endQuiet(); again(); } } });
}
// " · quiet hours until 08:00" while they run (quiet hours)
export function quietNote() { const end = quietEnd(prefs.quiet); return end ? " · quiet hours until " + fmtTime(new Date(end)) : ""; }
// for the user area (bottom left): a status dot on the avatar and the custom status under the name
export function renderMyStatus() {
  const av = $("meAvatar"), st = myStatus();
  av.dataset.st = st;
  av.title = "Status: " + STATUSES[st] + quietNote() + " (click to change)";
  av.setAttribute("aria-label", av.title);
  for (const d of document.querySelectorAll(".st-dot.mine")) paintMyDot(d);
  const el = $("meCustom");
  if (!el) return;
  el.textContent = "";
  el.hidden = !prefs.custom;
  if (prefs.custom) { el.append(customLine(prefs.custom)); el.title = (prefs.custom.e ? prefs.custom.e + " " : "") + prefs.custom.t; }
}
export function customLine(cs) {
  const sp = mkEl("span", { class: "cstatus" });
  if (cs.e) sp.append(mkEl("span", { class: "cs-emoji", text: cs.e }));
  if (cs.t) sp.append(mkEl("span", { class: "cs-text", text: cs.t }));
  emojify(sp);
  return sp;
}
// member list bits: status class + name with the custom status under it
export function memberStatusClass(li, m) {
  const st = m.st || (m.idle ? "idle" : "online");
  if (st !== "online") li.classList.add(st === "invisible" ? "offline" : st);
  li.title = st === "invisible" ? "Invisible (only you see yourself)" : STATUSES[st];
}
export function memberText(m, nameEl) {
  const box = mkEl("div", { class: "mtext" }, nameEl);
  if (m.cs) box.append(customLine(m.cs));
  return box;
}
// what onPresence makes of one decrypted payload (older clients only send idle)
export function presenceOf(m) {
  const st = Object.hasOwn(STATUSES, m.st) && m.st !== "invisible" ? m.st : m.idle === true ? "idle" : "online";
  return { st, idle: st === "idle", cs: normCustom(m.cs) };
}

// ---------- custom status ----------
// One emoji and a line under my name, for as long as it holds. The Status page and the window are the same part:
// customStatusPart(changed) → an element with .dirty(), .ok() (says what isn't right) and .save()
const CS_MAX = 80;
const csMidnight = () => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); };
const csMorning = () => { const d = new Date(); if (d.getHours() >= 8) d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };
const CS_ENDS = [[30 * 6e4, "30 minutes"], [36e5, "1 hour"], [4 * 36e5, "4 hours"], { label: "Today", at: csMidnight }], CS_TODAY = 3, CS_NEVER = -1;
// ready-made ones: the emoji, the words, and how long they usually hold (one of CS_ENDS, CS_NEVER, or a moment)
const CS_READY = [
  ["📅", "In a meeting", 1], ["🎧", "Focus time", 1], ["💻", "Working", 2], ["📚", "Studying", 2], ["☕", "On a break", 0], ["🍕", "Out for lunch", 1],
  ["🎮", "Playing", 2], ["🚗", "On the road", 1], ["🐝", "Busy as a bee", CS_TODAY], ["😴", "Asleep", csMorning], ["🤒", "Out sick", CS_TODAY], ["🏖️", "On holiday", CS_NEVER],
];
export function setCustom(cs) {
  prefs.custom = normCustom(cs);
  savePrefs();
  refreshStatus(true);
}
export function clearCustom() { setCustom(null); toast("Custom status cleared"); }
// my picture with the dot of my status on it, as others see it (renderMyStatus keeps the dot right)
const paintMyDot = (d) => { const st = myStatus(); d.className = "st-dot mine " + (st === "invisible" ? "offline" : st); d.title = STATUSES[st]; };
export function meWithDot() {
  const s = cur() || [...S.servers.values()][0] || null, av = memberAvatar(S.name || "?", ID.uid, "avatar", null), dot = mkEl("span");
  paintImg(av, s, (s && avatarRef(s, s.me)) || profileLocal().av);
  paintMyDot(dot);
  return mkEl("span", { class: "av-wrap" }, av, dot);
}
export function customStatusPart(changed = () => {}) {
  const c = prefs.custom || { t: "", e: "", until: 0 };
  let when = null, touched = false, again = () => {};
  // the end it has now is a choice of its own: changing only the words keeps it
  let own = c.until && c.until !== csMidnight() ? c.until : 0, start = !prefs.custom || c.until ? CS_TODAY : CS_NEVER;
  const name = mkEl("span", { class: "cs-see-n", text: S.name || "You" }), line = mkEl("span", { class: "cs-see-l" });
  paintNs(name, profileLocal().ns);
  const tell = () => { paint(); changed(); };
  const emoji = fmEmoji({ label: "Status emoji", value: c.e, none: "No emoji", set: (v) => { if (v && !oneEmoji(v)) { toast("Pick a standard emoji: a server's own ones only show in that server"); return false; } tell(); } });
  const text = fmField({ aria: "Status text", value: c.t, max: CS_MAX, placeholder: "What's up?", input: tell });
  const is = ([e, t]) => emoji.value === e && text.value.trim().toLowerCase() === t.toLowerCase();
  const ready = mkEl("div", { class: "fm-ready", role: "group", "aria-label": "Ready-made" }, CS_READY.map((r) => mkEl("button", { type: "button", onclick: () => {
    const off = is(r);
    emoji.put(off ? "" : r[0]); text.value = off ? "" : r[1];
    if (!off) { touched = true; own = typeof r[2] === "function" ? r[2]() : 0; start = own ? 0 : r[2]; again(); }
    tell();
  } }, r[0] + " " + r[1])));
  emojify(ready);
  const ends = fmLive((redo) => {
    again = redo;
    return (when = fmWhen({ title: "Clear after", none: "Don't clear", min: 0, options: [own && { label: capital(whenText(own)), at: () => own }, ...CS_ENDS], start: own ? 0 : start,
      say: (ms) => (ms === own ? "" : "Clears " + (ms === csMidnight() ? "at midnight" : whenText(ms))), set: () => { touched = true; changed(); } }));
  });
  const el = mkEl("div", { class: "cs-form" }, mkEl("div", { class: "cs-see", inert: true }, meWithDot(), mkEl("span", { class: "mtext" }, name, line)), mkEl("div", { class: "cs-line" }, emoji, text), ready, ends);
  function paint() {
    const t = clean(text.value, CS_MAX), e = emoji.value;
    line.replaceChildren(...(t || e ? [customLine({ t, e })] : []));
    [...ready.children].forEach((b, i) => b.setAttribute("aria-pressed", String(is(CS_READY[i]))));
  }
  paint();
  el.any = () => !!(emoji.value || clean(text.value, CS_MAX));
  el.dirty = () => emoji.value !== c.e || clean(text.value, CS_MAX) !== c.t || (touched && el.any());
  el.ok = () => !el.any() || when.ok();
  el.save = () => {
    if (!el.any()) return clearCustom();
    setCustom({ t: text.value, e: emoji.value, until: when.value });
    toast("Custom status set");
  };
  el.input = text.input;
  return el;
}
export function customStatusDialog() {
  let w = null;
  const part = customStatusPart(() => { if (w) ready(); });
  const ready = () => w.ready(part.any() || !!prefs.custom, "Type something or pick an emoji first");
  w = dialogBox({ id: "dlgStatus", size: "md", title: "Custom status", sub: "For people in your servers and conversations, under your name. Encrypted.", icon: "smile", body: [part], focus: part.input,
    acts: [prefs.custom && { label: "Clear status", left: true, run: () => { clearCustom(); return true; } }, { label: "Cancel", close: true },
      { label: "Save", primary: true, fb: false, run: () => { if (!part.ok()) return false; part.save(); return true; } }] });
  ready();
}

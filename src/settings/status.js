import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { PRES_RESIGN } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify, oneEmoji } from "../ui/emoji-packs.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { trackMe } from "../chat/live.js";
import { fmtTime } from "../render/message.js";
import { renderMe } from "../render/members.js";
import { openMenu } from "../ui/menus.js";
import { quietEnd } from "./quiet-hours.js";
import { cfDialog, elt, normCustom, prefs, savePrefs, STATUSES } from "./prefs.js";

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
// rechecks auto-idle and the custom status expiry; republishes presence when something changed
export function refreshStatus(force) {
  const auto = Date.now() - activity.last >= IDLE_MS;
  const quiet = !!quietEnd(prefs.quiet);
  let changed = auto !== activity.auto || quiet !== activity.quiet;
  activity.auto = auto; activity.quiet = quiet;
  if (prefs.custom && prefs.custom.until && prefs.custom.until <= Date.now()) { prefs.custom = null; savePrefs(); changed = true; }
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
// " · quiet hours until 08:00" while they run (quiet hours)
function quietNote() { const end = quietEnd(prefs.quiet); return end ? " · quiet hours until " + fmtTime(new Date(end)) : ""; }
export function statusMenu(x, y) {
  const it = (k, icon, hint) => ({ label: (prefs.status === k ? "✓ " : "   ") + STATUSES[k] + (hint ? " · " + hint : ""), icon, run: () => setStatus(k) });
  openMenu(x, y, [
    { label: "Edit profile…", icon: "👤", run: editProfileDialog },
    "-",
    { title: "Status" + quietNote() },
    it("online", "st-online", "idle when away 10 min"), it("idle", "st-idle"), it("dnd", "st-dnd", "no popups or sounds"), it("invisible", "st-off", "appear offline"),
    "-",
    { label: prefs.custom ? "Edit custom status" : "Set a custom status", icon: "💬", run: customStatusDialog },
    prefs.custom && { label: "Clear custom status", icon: "✕", run: () => setCustom(null) },
  ]);
}
// for the user area (bottom left): a status dot on the avatar and the custom status under the name
export function renderMyStatus() {
  const av = $("meAvatar"), st = myStatus();
  av.dataset.st = st;
  av.title = "Status: " + STATUSES[st] + quietNote() + " (click to change)";
  av.setAttribute("aria-label", av.title);
  const el = $("meCustom");
  if (!el) return;
  el.textContent = "";
  el.hidden = !prefs.custom;
  if (prefs.custom) { el.append(customLine(prefs.custom)); el.title = (prefs.custom.e ? prefs.custom.e + " " : "") + prefs.custom.t; }
}
export function customLine(cs) {
  const sp = elt("span", { className: "cstatus" });
  if (cs.e) sp.append(elt("span", { className: "cs-emoji", textContent: cs.e }));
  if (cs.t) sp.append(elt("span", { className: "cs-text", textContent: cs.t }));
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
  const box = elt("div", { className: "mtext" }, nameEl);
  if (m.cs) box.append(customLine(m.cs));
  return box;
}
// what onPresence makes of one decrypted payload (older clients only send idle)
export function presenceOf(m) {
  const st = STATUSES[m.st] && m.st !== "invisible" ? m.st : m.idle === true ? "idle" : "online";
  return { st, idle: st === "idle", cs: normCustom(m.cs) };
}

// ---------- custom status ----------
export const CS_EXPIRY = [["30m", "30 minutes", 30 * 6e4], ["1h", "1 hour", 36e5], ["4h", "4 hours", 4 * 36e5], ["today", "Today", 0], ["never", "Don't clear", 0]];
export const CS_EMOJI = ["🙂", "💻", "🎮", "🍕", "☕", "😴", "🏖️", "🤒", "📚", "🎧", "🚗", "🐝"];
export function setCustom(cs) {
  prefs.custom = normCustom(cs);
  savePrefs();
  refreshStatus(true);
}
// "Clear after" choice (CS_EXPIRY key) → until (ms, 0 = never)
export function csUntil(key) {
  const opt = CS_EXPIRY.find((o) => o[0] === key) || CS_EXPIRY[0];
  if (opt[0] === "today") { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); }
  return opt[2] ? Date.now() + opt[2] : 0;
}
function customStatusDialog() {
  const dlg = cfDialog("dlgStatus");
  const c = prefs.custom || { t: "", e: "", until: 0 };
  const emoji = elt("input", { className: "cs-emoji-in", value: c.e, maxLength: 16, placeholder: "🙂", autocomplete: "off" });
  emoji.setAttribute("aria-label", "Status emoji");
  const text = elt("input", { value: c.t, maxLength: 80, placeholder: "What's up?", autocomplete: "off" });
  text.setAttribute("aria-label", "Status text");
  const quick = elt("div", { className: "cs-quick" });
  for (const e of CS_EMOJI) { const b = elt("button", { type: "button", textContent: e, title: e }); b.onclick = () => { emoji.value = e; text.focus(); }; quick.append(b); }
  emojify(quick);
  const sel = elt("select", { className: "cf-select" });
  for (const [v, label] of CS_EXPIRY) sel.append(elt("option", { value: v, textContent: label }));
  sel.value = prefs.custom && !c.until ? "never" : "today";
  const err = elt("p", { className: "acc-err", hidden: true });
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  const clear = elt("button", { type: "button", className: "ghost", textContent: "Clear status" });
  const form = elt("form", { noValidate: true },
    elt("h3", { textContent: "Set a custom status" }),
    elt("p", { className: "muted", textContent: "Shows under your name in the member list, for everyone in your servers (encrypted, like your name)." }),
    elt("div", { className: "cs-row" }, emoji, text), quick,
    elt("label", { className: "cf-field" }, elt("span", { textContent: "Clear after" }), sel),
    err,
    saveBar(save, { before: [prefs.custom ? clear : null, cancel] }));
  cancel.onclick = () => dlg.close();
  clear.onclick = () => { setCustom(null); dlg.close(); toast("Custom status cleared"); };
  form.onsubmit = (e) => {
    e.preventDefault();
    const ev = emoji.value.trim();
    const em = ev ? oneEmoji(ev) : "";
    if (ev && !em) { err.textContent = "Use a single emoji (or leave it empty)."; err.hidden = false; return; }
    if (!em && !clean(text.value, 80)) { setCustom(null); dlg.close(); return; }
    setCustom({ t: text.value, e: em || "", until: csUntil(sel.value) });
    dlg.close();
    toast("Custom status set");
  };
  dlg.append(form);
  dlg.showModal();
  text.focus();
}

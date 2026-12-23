import { clean } from "../shared/basics.js";
import { isTouch, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmCols, fmGroup, fmLabel, fmLive, fmPick, fmRow, fmSelect, fmSlider, fmSwitch } from "../kit/form.js";
import { lsFind, lsLong } from "../kit/list.js";
import { fmWords } from "../kit/choose.js";
import { fmTime, fmtIn } from "../kit/when.js";
import { canSee } from "../channels/private.js";
import { ALERT_COOLDOWN, askNotify, renderBell, updateTitle } from "../chat/notifications.js";
import { pushRow } from "../chat/push.js";
import {
  ding, dropSound, previewSound, setSoundName, setSoundOn, setSoundVol, soundPref, SOUNDS, uploadSound,
} from "./sound-theme.js";
import { serverPic } from "../render/render.js";
import { clockText } from "./quiet-hours.js";
import { friendOnlinePart } from "../dm/friend-online.js";
import { LEVELS, prefs, savePrefs } from "./prefs.js";
import { hushNote, refreshStatus } from "./status.js";
import { channelOverride, levelButton, setDefaultLevel, setKeywords } from "./notify-levels.js";
import { railOrder } from "../ui/server-folders.js";
import { chanItems } from "../ui/choosers.js";
import { editList } from "./merge.js";
import { US, usIsOpen, usRefresh } from "./page.js";
import { dmList, dmTitle, groupAvatarEl, peerAvatarEl } from "../dm/names.js";
import { isInstalledApp } from "../ui/install-app.js";


// ---------- User settings → Notifications & Sounds ----------
// What stands in the way right now, then this device, the sound, what gets through, quiet hours, friends who come online,
// and what every server and chat does. Everything here works at once.
export function usNotifications(el) {
  let hush = () => {};
  el.append(fmLive((again) => { hush = again; return hushNote(again) || mkEl("div", { hidden: true }); }),
    fmLive(devicePart), fmLive(soundPart), whatPart(() => hush()), quietPart(() => hush()), fmLive(friendOnlinePart), placesPart());
  watchAllowed();
}

// --- this device: does the browser let popups through, and what works with Hive closed
const popupsAre = () => ("Notification" in window ? Notification.permission : "none");
function devicePart(again) {
  const p = popupsAre(), ios = /iPhone|iPad/.test(navigator.userAgent) && !isInstalledApp();
  const now = {
    granted: { title: "Popups are on", icon: "bell", desc: "You get one for new messages while Hive isn't in front.", ctl: fmBtn({ label: "Show me one", tip: "A popup and your sound, as a new message would do it", fb: false, run: samplePopup }) },
    denied: { title: "Your browser blocks popups", icon: "bell-off", tone: "danger", desc: `${isTouch ? "Tap" : "Click"} the icon left of the address and allow notifications for Hive. This page changes by itself then.` },
    none: { title: ios ? "Add Hive to your home screen first" : "This browser can't show popups", icon: "bell-off", desc: ios ? "An iPhone or iPad only lets installed apps notify you: tap Share, then Add to Home Screen, and open Hive from there." : "Sounds still play while Hive is open." },
  }[p] || { title: "Popups are off", icon: "bell-off", desc: "Get one for new messages while Hive isn't in front. Your browser asks you once.", ctl: fmBtn({ label: "Turn on", primary: true, fb: false, run: async () => { await askNotify(); again(); } }) };
  return fmGroup({ title: "On this device" }, fmRow(now), pushRow(),
    navigator.setAppBadge && fmSwitch({ title: "Number on the app icon", icon: "monitor", desc: "How many mentions and direct messages wait, in the taskbar or dock.", more: isInstalledApp() ? "" : "For Hive installed as an app: Devices & Data → Install Hive as an app.", on: prefs.badge, set: (on) => { prefs.badge = on; savePrefs(); updateTitle(); } }));
}
// a popup like a real one: the way to find out that the system hides them
async function samplePopup() {
  const o = { body: "This is what a new message looks like.", tag: "hive-sample", renotify: true, silent: true, icon: "icon-192.png", data: {} }; // (silent: the sound is Hive's own)
  ding();
  try { if (S.swReg) await S.swReg.showNotification("Hive", o); else new Notification("Hive", o); } catch (e) { console.error(e); }
  toast("Nothing came up? Then your system hides them: look for this browser in its notification settings", { ms: 9000 });
}
// allowed or blocked in the browser's own settings: said here at once
let allowed = null;
function watchAllowed() {
  if (allowed || !navigator.permissions) return;
  allowed = navigator.permissions.query({ name: "notifications" }).then((st) => { st.onchange = () => { renderBell(); if (usIsOpen() && US.tab === "notifications") usRefresh(); }; return st; }, () => null);
}

// --- sounds: on or off, which one, how loud, one of your own
function soundPart(again) {
  const own = !!store.get("hive-sound-custom");
  const list = Object.entries(SOUNDS).filter(([k]) => k !== "custom" || own).map(([value, d]) => {
    const label = value === "custom" ? "My own" : d.label;
    return { value, label, extra: mkEl("button", { type: "button", class: "icon-btn snd-play", ico: "play", title: "Only listen", "aria-label": `Listen to ${label}`, onclick: (e) => { e.preventDefault(); e.stopPropagation(); previewSound(value); } }) };
  });
  const which = fmPick({ label: "Which sound", look: "chips", cls: "snd", value: soundPref.name, options: list, set: (k) => { setSoundName(k); } });
  which.addEventListener("click", (e) => { if (e.target.value === soundPref.name) previewSound(e.target.value); }); // (the one that is on plays again; another one does when it is chosen)
  return fmGroup({ title: "Sounds", foot: "On or off follows your Hive account. Which sound and how loud stay in this browser." },
    fmSwitch({ title: "Play a sound with a notification", icon: S.sound ? "volume" : "volume-off", desc: "Hive's own, never the system's. Do not disturb silences it.", on: S.sound, set: (on) => { setSoundOn(on); again(); },
      sub: S.sound && [
        fmLabel({ label: "Which one", hint: "Press play to hear one before you choose it." }, which),
        fmSlider({ title: "Volume", desc: "Plays when you let go.", min: 0, max: 100, step: 5, unit: "%", def: 60, value: Math.round(soundPref.vol * 100), set: (v) => setSoundVol(v / 100) }),
        fmRow({ title: "A sound of your own", desc: "A short mp3, ogg or wav, up to 400 KB. It stays in this browser.",
          ctl: [own && fmBtn({ label: "Remove", ghost: true, run: () => { dropSound(); again(); } }), fmBtn({ label: own ? "Replace…" : "Choose a file…", run: () => { uploadSound(again); } })] })] }));
}

// --- what gets through
function whatPart(hush) {
  let shown = prefs.keywords; // (the page isn't drawn again while the cursor is in the box)
  const words = fmWords({ label: "Words that alert you", values: shown, max: 50, letters: 60, hold: "Add a word", fix: (w) => clean(w, 60), set: (l) => { setKeywords(editList(shown, l, prefs.keywords)); words.put(shown = prefs.keywords); },
    hint: "Your nickname, a project, a hobby: each one notifies you like an @mention and is marked in the chat. Not where you set Nothing." });
  return fmGroup({ title: "What notifies you", foot: `One place alerts you at most once every ${ALERT_COOLDOWN / 1000} seconds, so a burst of messages is one sound.` },
    words,
    fmSelect({ title: "Servers you join", desc: "What a new one starts with. The ones you're in keep their own.", options: Object.entries(LEVELS), value: prefs.notif.d, set: (v) => { setDefaultLevel(v); } }),
    fmSwitch({ title: "Let /important through Do not disturb", desc: "Messages sent with /important, and channels marked as important.", on: prefs.dndImportant, set: (on) => { prefs.dndImportant = on; savePrefs(); hush(); } }));
}

// --- quiet hours: Do not disturb between two times, every day (settings/quiet-hours.js)
function quietPart(hush) {
  const save = () => { prefs.quiet.skip = 0; savePrefs(); refreshStatus(true); hush(); };
  return fmLive((again) => {
    const day = mkEl("div", { class: "qh" }), pct = (hm) => { const [h, m] = hm.split(":").map(Number); return (h * 60 + m) / 14.4; };
    const time = (key, label) => fmTime({ label, value: prefs.quiet[key], set: (v, f) => { if (!v) return f.put(prefs.quiet[key]); prefs.quiet[key] = v.slice(0, 5); save(); draw(); } });
    // the day as a line, the quiet part of it marked, and where the day is now
    function draw() {
      const { from, to } = prefs.quiet, a = pct(from), b = pct(to), d = new Date(), part = (x, y) => mkEl("i", { style: `left:${x}%;width:${y - x}%` }), same = from === to;
      const long = (b - a + (b < a ? 100 : 0)) * 14.4 * 6e4, hour = (h) => (h === 24 && prefs.clock === "24" ? "24" : clockText(`${h % 24}:00`).replace(/[:.]00/, "").replace(/^0(?=\d)/, ""));
      day.replaceChildren(mkEl("div", { class: "qh-day", "aria-hidden": "true" }, same ? null : a < b ? part(a, b) : [part(a, 100), part(0, b)], mkEl("b", { style: `left:${(d.getHours() * 60 + d.getMinutes()) / 14.4}%`, title: "Now" })),
        mkEl("div", { class: "qh-h", "aria-hidden": "true" }, [0, 6, 12, 18, 24].map((h) => mkEl("span", { text: hour(h) }))),
        mkEl("p", { class: "fm-say" + (same ? " bad" : ""), role: "status", text: same ? "Pick two different times: these are the same, so nothing is quiet." : `${fmtIn(long)} every day, by this device's clock.` }));
    }
    draw();
    return fmGroup({ title: "Quiet hours" }, fmSwitch({ title: "Do not disturb every day", icon: "clock", desc: "Your status turns to Do not disturb by itself, and back afterwards.", on: prefs.quiet.on, set: (on) => { prefs.quiet.on = on; save(); again(); },
      sub: prefs.quiet.on && [fmCols(time("from", "From"), time("to", "Until")), day] }));
  });
}

// --- what every server and chat does, with the channels that have a level of their own
function placesPart() {
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean), dms = dmList();
  const all = [...servers.flatMap((s) => [{ s, name: s.name, grp: "Servers", pic: () => serverPic(s, "avatar sm") },
    ...chanItems(s, { only: (c) => canSee(s, c.id) && channelOverride(c.id) }).map((x) => ({ s, chId: x.value, name: "#" + x.label, sub: "In " + s.name, grp: "Servers", pic: x.pic }))]),
    ...dms.map((s) => ({ s, name: dmTitle(s), sub: s.dm.kind === "dm" ? "" : "Group", grp: "Direct messages", pic: () => (s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s)) }))];
  const row = (x) => ({ title: x.name, sub: x.sub, pic: x.pic(), cls: x.chId && "lv-in", acts: [levelButton({ s: x.s, chId: x.chId }, x.name)] });
  const list = lsLong({ label: "Every server and chat", items: all, row, group: servers.length && dms.length ? (x) => x.grp : null, empty: () => (all.length ? { icon: "search", title: "Nothing by that name", small: true } : { icon: "bell", title: "No servers or chats yet", text: "Each one you join or start shows up here.", small: true }) });
  const find = all.length > 9 && lsFind({ label: "Search servers and chats", input: (q) => { const w = q.trim().toLowerCase(); list.items(all.filter((x) => (x.name + " " + (x.sub || "")).toLowerCase().includes(w))); } });
  return fmGroup({ title: "Every server and chat", desc: servers.length ? `${isTouch ? "Hold" : "Right-click"} a channel → Notify me gives it a level of its own. It is listed under its server then.` : "", more: "Nothing still lets /important messages through, and unread counts still show.", bare: true }, find, list);
}

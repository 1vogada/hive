import { clean } from "../shared/basics.js";
import { DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify, oneEmoji } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { ALERT_COOLDOWN, askNotify, updateTitle } from "../chat/notifications.js";
import { usPush } from "../chat/push.js";
import { previewSound, setSoundName, setSoundOn, setSoundVol, soundPref, SOUNDS, uploadSound } from "./sound-theme.js";
import { fmtTime, fmtWhen } from "../render/message.js";
import { quietEnd } from "./quiet-hours.js";
import { usFriendOnline } from "../dm/friend-online.js";
import { openNews } from "../features/whats-new.js";
import { LEVELS, prefs, savePrefs, STATUSES } from "./prefs.js";
import { CS_EMOJI, CS_EXPIRY, csUntil, customLine, refreshStatus, setCustom, setStatus } from "./status.js";
import { serverLevel, setClock, setDefaultLevel, setKeywords, setLevel } from "./notify-levels.js";
import { railOrder } from "../ui/server-folders.js";
import {
  US, usBtn, usH, usHr, usId, usP, usPill, usRadios, usRange, usRenderSection, usRow, usSelect, usSwitch,
} from "./page.js";
import { isInstalledApp } from "../ui/install-app.js";

// --- Notifications
export function usNotifications(el) {
  const p = "Notification" in window ? Notification.permission : "unsupported";
  const notifCtl = p === "granted" ? usPill("On", "ok") : p === "denied" ? usPill("Blocked", "bad") : p === "unsupported" ? usPill("Not available")
    : usBtn("Turn on", async () => { await askNotify(); usRenderSection({ keepScroll: true }); }, "primary");
  el.append(usH("Desktop notifications"), usP("Your browser's popups, while Hive isn't the window in front."),
    usRow({ title: "Popups for new messages", ctl: notifCtl,
      desc: p === "granted" ? "You get a popup for new messages while Hive isn't in front."
        : p === "denied" ? "Your browser blocks them for this site. Allow notifications in the site settings (the icon left of the address), then reload."
          : p === "unsupported" ? "This browser can't show notifications." : "Get a popup for new messages while Hive isn't in front. Your browser will ask first." }));
  usPush(el);
  usSounds(el); // (settings regroup) Sounds was its own page
  const lid = usId(), did = usId();
  el.append(usHr(), usH("When you're notified"), usP("Which messages notify you, also on Do not disturb."),
    usRow({ title: "Default for servers you join", id: lid, desc: "Servers you're already in keep their own setting.",
      ctl: usSelect(lid, Object.entries(LEVELS), prefs.notif.d, (v) => { setDefaultLevel(v); toast("Servers you join: " + LEVELS[v]); }) }),
    usRow({ title: "Let /important through Do not disturb", id: did, desc: "Messages sent with /important (and important channels) still notify you while you're on Do not disturb.",
      ctl: usSwitch(did, prefs.dndImportant, (on) => { prefs.dndImportant = on; savePrefs(); }) }));
  const bid = usId();
  if (navigator.setAppBadge) el.append(usRow({ title: "Number on the app icon", id: bid, desc: "With Hive installed as an app: how many mentions and direct messages are waiting, on its icon in the taskbar or dock."
    + (isInstalledApp() ? "" : " Install it in Devices & Data."), ctl: usSwitch(bid, prefs.badge, (on) => { prefs.badge = on; savePrefs(); updateTitle(); }) }));
  usQuiet(el);
  usFriendOnline(el);
  // keywords
  const kid = usId();
  const kw = mkEl("textarea", { id: kid, class: "us-text us-kw", rows: 4, placeholder: "release\nbeekeeping\nmy nickname" });
  const was = document.querySelector("#dlgUser[open] .us-kw"), typed = was && was.form.querySelector(".save-bar.dirty") ? was.value : null; // (a switch of this page draws it again: what is typed stays)
  kw.value = typed === null ? prefs.keywords.join("\n") : typed;
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save keywords", disabled: typed === null });
  kw.oninput = () => { save.disabled = kw.value === prefs.keywords.join("\n"); };
  const kwBar = saveBar(save, { dirty: () => kw.value !== prefs.keywords.join("\n"), discard: () => { kw.value = prefs.keywords.join("\n"); save.disabled = true; kwBar.saveCheck(); } });
  el.append(usHr(), usH("Keyword alerts"),
    mkEl("form", { class: "us-form", onsubmit: (e) => { e.preventDefault(); setKeywords(kw.value); kw.value = prefs.keywords.join("\n"); save.disabled = true; kwBar.saveCheck(); } },
      mkEl("label", { class: "us-row-title", for: kid, text: "Words that notify you like an @mention" }),
      usP("One word or phrase per line, any case. Matching words are highlighted, and notify you unless the channel is set to Nothing."),
      kw, kwBar));
  if (typed !== null) kwBar.saveCheck();
  // per server
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  el.append(usHr(), usH("Notifications per server"),
    usP("Per channel: right-click it → Notify me. Nothing still lets /important messages through."));
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  for (const s of servers) {
    const id = usId();
    el.append(usRow({ title: s.name, id, cls: "us-row-tight", ctl: usSelect(id, Object.entries(LEVELS), serverLevel(s.id), (v) => { setLevel("s", s.id, v); toast(`${s.name}: ${LEVELS[v]}`); }) }));
  }
  el.append(usHr(), usP(`To keep it calm, Hive alerts you (popup and sound) at most once per channel or thread every ${ALERT_COOLDOWN / 1000} seconds: a burst of messages gives one ding.`, "us-desc us-note"));
}

// --- Quiet hours: Do not disturb between two times, every day (quiet-hours.js)
function usQuiet(el) {
  const oid = usId(), q = prefs.quiet;
  const save = () => { q.skip = 0; savePrefs(); refreshStatus(true); };
  const time = (key, title, desc) => {
    const id = usId(), i = mkEl("input", { type: "time", id, class: "us-time", required: true, disabled: !q.on });
    i.value = q[key];
    i.onchange = () => { if (!i.value) { i.value = q[key]; return; } q[key] = i.value.slice(0, 5); save(); note(); };
    return usRow({ title, id, desc, ctl: i, cls: q.on ? "" : "us-off" });
  };
  const live = usP("", "us-desc us-note");
  const note = () => { live.textContent = !q.on ? "" : q.from === q.to ? "Pick two different times." : quietEnd(q) ? "Quiet hours are on now. Pick Online or Idle under Status to end them early this once." : ""; live.hidden = !live.textContent; };
  el.append(usHr(), usH("Quiet hours"),
    usRow({ title: "Do not disturb every day", id: oid, desc: "Your status turns to Do not disturb by itself, and back afterwards.",
      ctl: usSwitch(oid, q.on, (on) => { q.on = on; save(); usRenderSection({ keepScroll: true }); }) }),
    time("from", "From", ""), time("to", "Until", "On this device's clock."), live);
  note();
}

// --- Sounds: a section of Notifications & Sounds (settings regroup; the old "sounds" id lands here, US_ALIAS)
function usSounds(el) {
  const oid = usId(), vid = usId();
  el.append(usHr(), usH("Sounds"), usP("The sound Hive plays for a notification, and how loud."),
    usRow({ title: "Notification sounds", id: oid, desc: "Hive plays its own sound (never the system one). Do not disturb silences it.",
    ctl: usSwitch(oid, S.sound, (on) => setSoundOn(on)) }));
  const hasCustom = !!store.get("hive-sound-custom");
  const play = (k, label) => mkEl("button", { type: "button", class: "icon-btn us-play", title: "Play " + label, "aria-label": "Play " + label, text: "▶", onclick: () => previewSound(k) });
  const opts = Object.entries(SOUNDS).filter(([k]) => k !== "custom" || hasCustom)
    .map(([k, d]) => { const label = k === "custom" ? "My own sound" : d.label; return [k, label, "", play(k, label)]; });
  el.append(usRadios("Sound", opts, soundPref.name, (k) => setSoundName(k)));
  el.append(mkEl("div", { class: "us-btns" }, usBtn(hasCustom ? "Upload a different sound…" : "Upload my own sound…", () => uploadSound(() => usRenderSection({ keepScroll: true })))),
    usP("A short mp3, ogg or wav up to 400 KB. It stays in this browser."));
  el.append(usRow({ title: "Volume", id: vid, desc: "Plays the sound when you let go.",
    ctl: usRange(vid, 0, 100, Math.round(soundPref.vol * 100), "%", null, (v) => setSoundVol(v / 100)) }));
  el.append(usP("On/off syncs with your Hive account; the chosen sound and the volume stay in this browser.", "us-desc us-note"));
}

// --- Status
export function usStatus(el) {
  const dot = (k) => mkEl("span", { class: "us-st us-st-" + k, "aria-hidden": "true" });
  el.append(usRadios("Status", [
    ["online", STATUSES.online, "Turns Idle by itself after 10 minutes away.", dot("online")],
    ["idle", STATUSES.idle, "", dot("idle")],
    ["dnd", STATUSES.dnd, "No notification popups or sounds.", dot("dnd")],
    ["invisible", STATUSES.invisible, "You show as offline, but can still read and send.", dot("invisible")],
  ], prefs.status, (k) => setStatus(k), "us-status"));
  // custom status, inline
  const c = prefs.custom || { t: "", e: "", until: 0 };
  const eid = usId(), tid = usId(), xid = usId();
  const emoji = mkEl("input", { id: eid, class: "us-cs-emoji", maxLength: 16, placeholder: "🙂", autocomplete: "off", "aria-label": "Status emoji" });
  emoji.value = c.e;
  const text = mkEl("input", { id: tid, class: "us-cs-text", maxLength: 80, placeholder: "What's up?", autocomplete: "off" });
  text.value = c.t;
  const quick = mkEl("div", { class: "cs-quick us-cs-quick" });
  for (const e of CS_EMOJI) quick.append(mkEl("button", { type: "button", text: e, title: e, "aria-label": "Use " + e, onclick: () => { emoji.value = e; text.focus(); } }));
  emojify(quick);
  const sel = usSelect(xid, CS_EXPIRY.map(([v, label]) => [v, label]), prefs.custom && !c.until ? "never" : "today", () => {});
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" });
  const now = prefs.custom ? mkEl("div", { class: "us-card us-cs-now" }, mkEl("span", { class: "us-desc", text: "Now: " }), customLine(prefs.custom),
    prefs.custom.until ? mkEl("span", { class: "us-desc", text: " · clears " + (new Date(prefs.custom.until).toDateString() === new Date().toDateString() ? "at " + fmtTime(new Date(prefs.custom.until)) : fmtWhen(prefs.custom.until)) }) : null) : null;
  const form = mkEl("form", { class: "us-form", noValidate: true, onsubmit: (e) => {
    e.preventDefault();
    const ev = emoji.value.trim(), em = ev ? oneEmoji(ev) : "";
    if (ev && !em) { err.textContent = "Use a single emoji (or leave it empty)."; err.hidden = false; return; }
    err.hidden = true;
    if (!em && !clean(text.value, 80)) { setCustom(null); toast("Custom status cleared"); }
    else { setCustom({ t: text.value, e: em || "", until: csUntil(sel.value) }); toast("Custom status set"); }
    usRenderSection({ keepScroll: true });
  } },
    mkEl("label", { class: "us-row-title", for: tid, text: "Custom status" }),
    usP("Shows under your name in the member list, for everyone in your servers (encrypted, like your name)."),
    now,
    mkEl("div", { class: "us-cs-row" }, emoji, text), quick,
    mkEl("div", { class: "us-cs-row us-cs-after" }, mkEl("label", { for: xid, class: "us-row-title", text: "Clear after" }), sel),
    err,
    saveBar(mkEl("button", { type: "submit", class: "primary", text: "Save status" }), {
      before: prefs.custom && usBtn("Clear status", () => { setCustom(null); toast("Custom status cleared"); usRenderSection({ keepScroll: true }); }, "ghost"),
      discard: () => usRenderSection({ keepScroll: true }) }));
  el.append(usHr(), form);
}

// --- Language & time (Keybinds: settings/shortcuts.js)
export function usLanguage(el) {
  el.append(usH("Language"), usP(`Hive is in English for now. Dates follow your browser's language (${navigator.language || "default"}).`));
  const d = new Date(); d.setHours(14, 5, 0, 0);
  const sample = (o) => d.toLocaleTimeString([], o);
  el.append(usHr(), usRadios("Time format", [
    ["auto", "Automatic", "Your browser's format: " + sample({ hour: "2-digit", minute: "2-digit" })],
    ["24", "24-hour", sample({ hour: "2-digit", minute: "2-digit", hour12: false })],
    ["12", "12-hour", sample({ hour: "numeric", minute: "2-digit", hour12: true })],
  ], prefs.clock, (v) => { setClock(v); toast("Time format saved"); }));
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

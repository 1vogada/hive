import { $ } from "../core/constants.js";
import { isTouch, store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { EMOJI_PACKS } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { menuAdd, menuKind, openKind } from "../kit/menu-parts.js";
import { account } from "../account/accounts.js";
import { accountMenuItems } from "../account/server-list.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { askNotify } from "../chat/notifications.js";
import {
  previewSound, setEmojiMine, setEmojiStyle, setSoundName, setSoundOn, setSoundVol, setTheme, soundPref, SOUNDS,
  themeName, uploadSound,
} from "../settings/sound-theme.js";
import { paintMe } from "../render/members.js";
import { openNews } from "../features/whats-new.js";
import { prefs, STATUSES } from "../settings/prefs.js";
import { customStatusDialog, quietNote, setCustom, setStatus } from "../settings/status.js";
import { quickSwitcher } from "../ui/quick-switcher.js";
import { keyText, shortcutSheet } from "../settings/shortcuts.js";
import { setLook } from "../settings/appearance.js";
import { openUserSettings } from "../settings/page.js";
import { installApp, isInstalledApp } from "../ui/install-app.js";

// ---------- my own menu ----------
// A click on my picture at the bottom left (or a right-click anywhere on that bar): my status, and the settings I change
// often, without opening Settings.
const meMenu = (at) => openKind("me", at, {}, { side: "top" });
export const mePic = (cls = "avatar") => paintMe(mkEl("span", { class: cls }));
export const customText = () => (prefs.custom ? [prefs.custom.e, prefs.custom.t].filter(Boolean).join(" ") : "");
menuKind("me", {
  at: 90, name: "You", title: "Your own menu", titles: { danger: "Account" }, icon: "smile", where: `${isTouch ? "Tap" : "Click"} your picture at the bottom left`, quick: ["settings", "find", "keys", "news"], open: ["main", "edit"],
  head: () => ({ title: S.name || "You", sub: customText() || (account.token ? "@" + account.user : "Not signed in"), pic: () => mePic(), tip: "Edit profile", run: () => editProfileDialog(),
    side: [{ label: "Edit profile", icon: "edit", run: () => editProfileDialog() }] }),
});
const ST_ICON = { online: "st-online", idle: "st-idle", dnd: "st-dnd", invisible: "st-off" };
const ST_HINT = { online: "Idle when you're away for 10 minutes", idle: "", dnd: "No pop-ups and no sounds", invisible: "You look offline" };
menuAdd("me", "main", [
  { id: "status", name: "Status", icon: "st-online", at: 10, make: () => [{ title: "Status", right: quietNote().replace(/^ · /, "") }, ...Object.keys(STATUSES).map((k) => ({ label: STATUSES[k], icon: ST_ICON[k], hint: ST_HINT[k], picked: prefs.status === k, cls: "st-" + k, run: () => setStatus(k) }))] },
  { id: "custom", name: "Custom status", short: "Status", icon: "smile", at: 20, make: () => ({ value: customText(), label: prefs.custom ? "Custom status" : "Set a custom status", run: () => customStatusDialog(),
    act: prefs.custom && { label: "Clear custom status", icon: "x", keep: true, run: () => setCustom(null) } }) },
]);
menuAdd("me", "notify", [
  { id: "notif", name: "Notifications", short: "Alerts", icon: "bell", at: 10, make: () => {
    const p = "Notification" in window ? Notification.permission : "none";
    return { value: p === "granted" ? "On" : p === "denied" ? "Blocked" : p === "none" ? "Not possible here" : "Off", icon: p === "granted" ? "bell" : "bell-off", sub: () => [
      p !== "granted" && p !== "none" && { label: "Turn on notifications", icon: "bell", hint: p === "denied" ? "The browser blocks them for now" : "The browser asks you once", run: () => askNotify() },
      { label: "Notification settings", icon: "gear", hint: "Per server, quiet hours, Do not disturb", run: () => openUserSettings("notifications") },
      { label: "Words that alert you", icon: "at", value: prefs.keywords.length ? String(prefs.keywords.length) : "", run: () => openUserSettings("notifications", "Words that alert you") }] };
  } },
  { id: "sound", name: "Sounds", icon: "volume", at: 20, make: () => ({ icon: S.sound ? "volume" : "volume-off", value: S.sound ? soundName(soundPref.name) : "Off", sub: soundList }) },
]);
menuAdd("me", "edit", [
  { id: "theme", name: "Theme", icon: "palette", at: 10, make: () => ({ value: S.theme === "system" ? "System" : themeName(S.theme), search: "Search themes", sub: themeList }) },
  { id: "size", name: "Text size", icon: "text", at: 20, make: () => ({ range: { min: 12, max: 20, value: prefs.look.font, def: 15, unit: " px", input: (v) => setLook("font", v) } }) },
  { id: "emoji", name: "Emoji style", short: "Emoji", icon: "smile", at: 30, make: () => ({ value: ((EMOJI_PACKS[S.emoji] || {}).label || "").replace(/ \(.*/, ""), sub: () => [...Object.entries(EMOJI_PACKS).map(([k, p]) => ({ label: p.label, picked: S.emoji === k, keep: true, run: () => setEmojiStyle(k) })),
    { title: "Other people's emoji" }, { label: "As each sender chose", picked: !S.emojiMine, keep: true, run: () => setEmojiMine(false) }, { label: "Always in my style", picked: S.emojiMine, keep: true, run: () => setEmojiMine(true) }] }) },
  { id: "settings", name: "All settings", short: "Settings", icon: "gear", at: 40, make: () => ({ kbd: keyText("settings"), run: () => openUserSettings() }) },
  { id: "find", name: "Quick switcher", short: "Find", icon: "search", at: 50, make: () => ({ kbd: keyText("quick"), run: () => quickSwitcher() }) },
  { id: "keys", name: "Keyboard shortcuts", short: "Shortcuts", icon: "keyboard", at: 60, make: () => ({ kbd: keyText("list"), run: () => shortcutSheet() }) },
  { id: "news", name: "What's new", short: "New", icon: "sparkle", at: 70, make: () => ({ run: () => openNews() }) },
  { id: "app", name: "Install as an app", short: "Install", icon: "download", at: 80, make: () => !isInstalledApp() && { run: () => installApp() } },
]);
menuAdd("me", "danger", { id: "account", name: "Account", icon: "user", calm: true, at: 10, make: () => ({ value: account.token ? account.user : "Not signed in",
  sub: accountMenuItems }) });

const soundName = (k) => SOUNDS[k].label.replace("…", "");
function soundList() {
  return [
    { label: "Play sounds", icon: "volume", on: S.sound, set: (on) => setSoundOn(on) },
    { label: "Volume", icon: "volume", range: { min: 0, max: 100, step: 5, value: Math.round(soundPref.vol * 100), unit: "%", change: (v) => setSoundVol(v / 100) } },
    { title: "When a message comes in" },
    ...Object.keys(SOUNDS).map((k) => ({ label: soundName(k), picked: soundPref.name === k, keep: true, run: () => { if (!setSoundName(k)) uploadSound(); } })),
    store.get("hive-sound-custom") && { label: "Upload a different one", icon: "upload", run: () => uploadSound() },
    "-", { label: "Play it", icon: "play", keep: true, run: () => previewSound() },
  ];
}
const themeDot = (id) => { const t = HiveTheme.resolve(id, prefs.themes).t; return `linear-gradient(135deg, ${t.bg} 50%, ${t.accent} 50%)`; };
function themeList() {
  const row = (id, label) => ({ label, dot: id === "system" ? "linear-gradient(135deg, #fff 50%, #1e1f22 50%)" : themeDot(id), picked: S.theme === id, keep: true, run: () => setTheme(id) });
  return [
    row("system", "Match my system"), ...HiveTheme.PRESET_ORDER.filter((k) => k !== "system").map((k) => row(k, themeName(k))),
    prefs.themes.length > 0 && { title: "Yours" }, ...prefs.themes.map((t) => row("c:" + t.id, t.name)),
    "-", { label: "Make your own, backgrounds", icon: "palette", run: () => openUserSettings("appearance") },
  ];
}
// the bar at the bottom left: a right-click anywhere on it, and a click on my picture
export function wireMe() {
  const av = $("meAvatar"), bar = av.closest(".me");
  av.tabIndex = 0;
  av.setAttribute("role", "button");
  av.setAttribute("aria-haspopup", "menu");
  av.onclick = () => meMenu(av);
  av.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); av.click(); } }; // a click, so a second press closes the menu
  bar.oncontextmenu = (e) => { e.preventDefault(); meMenu(av); };
}

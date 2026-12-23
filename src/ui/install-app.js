import { $, DEMO } from "../core/constants.js";
import { S } from "../core/state.js";
import { icon } from "./icons.js";
import { mkEl } from "../kit/el.js";
import { fmCopy, fmLabel, fmMore, fmNote, fmPick, fmPoints } from "../kit/form.js";
import { dialogBox } from "../kit/dialog.js";

// ---------- install as an app ----------
// A round button at the bottom of the server rail, always there in a browser tab and gone in the installed app
// (any of the display modes below, or iOS's navigator.standalone) and right after "appinstalled". A click runs
// the browser's own install prompt when it offered one (beforeinstallprompt); otherwise a dialog says how to
// install in this browser. The listeners go up at load: the browser can fire beforeinstallprompt before main()
// gets past the sign-in wizard. The quick settings menu and Settings → Data use installApp too.
const INSTALLED_MODES = ["(display-mode: standalone)", "(display-mode: window-controls-overlay)", "(display-mode: minimal-ui)"];
const FAKE_APP = DEMO && new URLSearchParams(location.search).has("standalone"); // test hook: ?demo=alice&standalone
export const isInstalledApp = () => FAKE_APP || !!S.appInstalled || navigator.standalone === true || INSTALLED_MODES.some((q) => matchMedia(q).matches);
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.installPrompt = e; });
addEventListener("appinstalled", () => { S.installPrompt = null; S.appInstalled = true; installUi(); });
function installUi() { const f = $("railFoot"); if (f) f.hidden = isInstalledApp(); }
export function wireInstall() {
  for (const q of INSTALLED_MODES) { const m = matchMedia(q); if (m.addEventListener) m.addEventListener("change", installUi); else m.addListener(installUi); }
  $("install").onclick = installApp;
  installUi();
}
export async function installApp() {
  const p = S.installPrompt;
  if (!p) return installHelp();
  S.installPrompt = null; // a prompt works once; the browser fires a new event if it offers again
  try { await p.prompt(); await p.userChoice; } catch { installHelp(); }
}
// What to press, by browser: {name, at: "In Chrome", steps: [[words, ...what it looks like]] (alt: either one, not one after
// the other), no: it can't be done there, apple: the installed app has a storage of its own}. What it looks like: "bar" (the
// address bar with its install icon), else the buttons to press, one after the other ("⋮", "Apps"; "=upload" is an icon)
const INSTALL_HOW = {
  chrome: { name: "Chrome", at: "In Chrome", alt: true, steps: [["Click the install icon at the right end of the address bar: a screen with a down arrow.", "bar"], ["Or choose this in the menu. Some versions say “Install Hive” right in it.", "⋮", "Cast, save and share", "Install page as app"]] },
  edge: { name: "Edge", at: "In Edge", alt: true, steps: [["Click the “App available” icon at the right end of the address bar.", "bar"], ["Or choose this in the menu.", "⋯", "Apps", "Install Hive"]] },
  brave: { name: "Brave", at: "In Brave", alt: true, steps: [["Click the install icon at the right end of the address bar: a screen with a down arrow.", "bar"], ["Or choose this in the menu. Some versions say “Install Hive” right in it.", "≡", "Cast, save and share", "Install page as app"]] },
  safari: { name: "Safari on a Mac", at: "In Safari", apple: true, steps: [["In the menu bar, choose this. Under Share it's there too.", "File", "Add to Dock…"], ["Then click Add. It needs macOS Sonoma or newer.", "Add"]] },
  firefox: { name: "Firefox", at: "In Firefox", no: "Firefox can't install web apps on a computer. Open Hive in Chrome, Edge or Brave and install it from there: your account brings your servers along." },
  ios: { name: "iPhone or iPad", at: "On iPhone or iPad", apple: true, steps: [["Tap the Share button: a square with an arrow pointing up. In Chrome, Firefox and Edge it's in the address bar or the ⋯ menu.", "=upload"], ["Choose this. Scroll down the list if you don't see it.", "Add to Home Screen"], ["Leave “Open as Web App” on if it's there, then tap Add.", "Add"]] },
  android: { name: "Android", at: "On Android", steps: [["Open the browser's menu: ⋮ or ≡.", "⋮"], ["Tap this, or “Add to Home screen”. Then tap Install.", "Install app"]] },
  androidff: { name: "Firefox on Android", at: "In Firefox on Android", steps: [["Open the menu.", "⋮"], ["Tap this, or “Install”.", "Add app to Home screen"]] },
  samsung: { name: "Samsung Internet", at: "In Samsung Internet", steps: [["Open the menu at the bottom.", "≡"], ["Tap this, or “Install” if it's offered.", "Add page to", "Home screen"]] },
  other: { name: "", at: "In this browser", alt: true, steps: [["Look in the browser's menu for “Install” or “Add to Home screen”."], ["No such item? Then this browser can't install web apps. Chrome, Edge or Brave can."]] },
};
function installHere() { // which of them this is
  const ua = navigator.userAgent || "", brands = ((navigator.userAgentData && navigator.userAgentData.brands) || []).map((b) => b.brand).join(" ");
  const firefox = /Firefox|FxiOS/.test(ua);
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return /SamsungBrowser/.test(ua) ? "samsung" : firefox ? "androidff" : "android";
  if (firefox) return "firefox";
  if (/Edg(A|iOS)?\//.test(ua) || /Microsoft Edge/.test(brands)) return "edge";
  if (/Chrome|Chromium|CriOS/.test(ua) || /Chromium/.test(brands)) return navigator.brave || /Brave/.test(brands) ? "brave" : "chrome";
  return /Macintosh/.test(ua) && /Safari/.test(ua) ? "safari" : "other";
}
function installSteps(k) {
  const h = INSTALL_HOW[k], line = (x) => icon(x, { mode: "hive" });
  if (h.no) return [fmNote({ icon: "info", text: h.no }), fmCopy({ value: location.origin + location.pathname, label: "Hive's address", say: "Address copied" })];
  const look = (parts) => (parts[0] === "bar" ? mkEl("span", { class: "in-bar", "aria-hidden": "true" }, line("lock"), mkEl("span", { text: location.host }), mkEl("b", {}, line("install")))
    : parts.length > 0 && mkEl("span", { class: "in-path" }, parts.flatMap((x, i) => [i > 0 && line("chevright"), mkEl("span", { class: "in-key" }, x[0] === "=" ? line(x.slice(1)) : x)])));
  return [mkEl(h.alt ? "ul" : "ol", { class: "in-steps" }, h.steps.map(([words, ...parts]) => mkEl("li", {}, mkEl("span", { text: words }), look(parts)))),
    h.apple && fmNote({ icon: "key", text: "On Apple devices the installed app keeps its own storage, apart from the browser: sign in to your Hive account in the app and your servers come along." })];
}
function installHelp() {
  const here = installHere(), others = Object.keys(INSTALL_HOW).filter((k) => k !== here && k !== "other");
  const more = mkEl("div", {}), show = (k) => more.replaceChildren(...installSteps(k).filter(Boolean));
  show(others[0]);
  dialogBox({ id: "dlgInstall", size: "md", title: "Install Hive as an app", sub: "Its own window and icon, like any other app.", icon: "download", body: [
    fmLabel({ label: INSTALL_HOW[here].at }, installSteps(here)),
    fmPoints([
      !INSTALL_HOW[here].apple && { icon: "database", title: "Your servers and chats stay", text: "Hive keeps its data per site in this browser profile, not per app. Install it from the browser and profile you use Hive in now." },
      { icon: "refresh", title: "An old Hive shortcut stopped opening?", text: "Uninstall the app or delete its icon, leave “also clear data” unticked, and install it again." }]),
    fmMore({ label: "Another browser or device", icon: "monitor" }, mkEl("div", { class: "in-other" }, fmPick({ label: "Browser or device", look: "chips", value: others[0], options: others.map((k) => ({ value: k, label: INSTALL_HOW[k].name })), set: (k) => { show(k); } }), more)),
  ], acts: [{ label: "Done", primary: true }], focus: "ok" });
}

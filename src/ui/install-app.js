import { $, DEMO } from "../core/constants.js";
import { S } from "../core/state.js";
import { mkEl } from "../server/settings-dialog.js";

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
// what to press in this browser: { name, steps: [..] (alt: either one, not in order), no: "can't install here", apple: own storage }
function installHow() {
  const ua = navigator.userAgent || "";
  const brands = ((navigator.userAgentData && navigator.userAgentData.brands) || []).map((b) => b.brand).join(" ");
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const firefox = /Firefox|FxiOS/.test(ua);
  const edge = /Edg(A|iOS)?\//.test(ua) || /Microsoft Edge/.test(brands);
  const brave = !!navigator.brave || /Brave/.test(brands);
  const samsung = /SamsungBrowser/.test(ua);
  const chromium = !firefox && (/Chrome|Chromium|CriOS/.test(ua) || /Chromium/.test(brands));
  if (ios) return { name: "On iPhone or iPad", apple: true, steps: [
    /CriOS|FxiOS|EdgiOS/.test(ua) ? "Tap the Share button (in the address bar or the ⋯ menu)." : "Tap the Share button (the square with an arrow pointing up).",
    "Choose “Add to Home Screen” (scroll down the list if you don't see it).",
    "Leave “Open as Web App” on if it's there, then tap Add."] };
  if (android) return { name: "On Android", steps: samsung
    ? ["Open the ≡ menu at the bottom.", "Tap “Add page to” → “Home screen”, or “Install” if it's offered."]
    : firefox ? ["Open the ⋮ menu.", "Tap “Add app to Home screen” (or “Install”)."]
    : ["Open the browser menu (⋮ or ≡).", "Tap “Install app” or “Add to Home screen”, then Install."] };
  if (firefox) return { name: "Firefox", no: "Firefox can't install web apps on a computer. Open this page in Chrome, Edge or Brave and install it from there; your account brings your servers along." };
  if (edge) return { name: "Edge", alt: true, steps: ["Click the “App available” icon at the right end of the address bar.", "Or open the ⋯ menu → Apps → “Install Hive”."] };
  if (chromium) return { name: brave ? "Brave" : "Chrome", alt: true, steps: [
    "Click the install icon at the right end of the address bar (a screen with a down arrow).",
    `Or open the ${brave ? "≡" : "⋮"} menu → “Cast, save and share” → “Install page as app” (some versions say “Install Hive” right in the menu).`] };
  if (/Macintosh/.test(ua) && /Safari/.test(ua)) return { name: "Safari", apple: true, steps: ["In the menu bar choose File → “Add to Dock” (or Share → “Add to Dock”).", "Click Add. It needs macOS Sonoma or newer."] };
  return { name: "this browser", steps: ["Look in the browser's menu for “Install” or “Add to Home screen”.", "No such item? This browser can't install web apps; Chrome, Edge or Brave can."] };
}
function installHelp() {
  const h = installHow();
  let dlg = $("dlgInstall");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgInstall", class: "install-dlg", "aria-labelledby": "installTitle" }); document.body.append(dlg); }
  dlg.textContent = "";
  dlg.append(mkEl("h3", { id: "installTitle", text: "Install Hive as an app" }),
    h.no ? mkEl("p", { text: h.no }) : mkEl("p", { class: "muted", text: (h.name.startsWith("On ") ? h.name : "In " + h.name) + ":" }),
    !h.no && mkEl(h.alt ? "ul" : "ol", { class: "install-steps" }, h.steps.map((t) => mkEl("li", { text: t }))),
    mkEl("p", { class: "muted", text: h.apple
      ? "On Apple devices the installed app keeps its own storage, apart from the browser: sign in to your Hive account in the app and your servers come along."
      : "Your servers and chats stay: Hive keeps its data per site in this browser profile, not per app. Install it from the browser and profile you use Hive in now." }),
    mkEl("p", { class: "muted", text: "An old Hive shortcut stopped opening? Remove it (uninstall the app or delete the icon; leave “also clear data” unticked) and install again." }),
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() })));
  if (!dlg.open) dlg.showModal();
}

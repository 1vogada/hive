import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import {
  fmFacts, fmGroup, fmKeys, fmLive, fmMore, fmNote, fmPick, fmPill, fmRow, fmSelect, fmSlider, fmSwitch,
} from "../kit/form.js";
import { applyTheme, setTheme, themeName } from "./sound-theme.js";
import { prefs, savePrefs } from "./prefs.js";
import { keyCaps, shortcutSheet } from "./shortcuts.js";
import { setLook } from "./appearance.js";
import { usGo } from "./page.js";
import { FX_LITE_DESC, FX_NAMES, themePic, usPreviewBox } from "./tab-appearance.js";
import { usFxStill } from "./effects-editor.js";
import { msTextRow } from "./message-style.js";
import { setChat } from "./chatbox.js";

// ---------- Settings → Accessibility: motion, effects, text size and contrast in one place ----------
// The same setters and keys as the pages they came from: prefs.look (setLook), prefs.fx, prefs.chat (setChat).
const still = matchMedia("(prefers-reduced-motion: reduce)");
let before = ""; // the theme that was on before one with a high contrast, while Hive is open: the way back

const motionCard = (pv) => fmLive((again) => {
  const look = (v) => { setLook("motion", v); pv.redraw(); again(); }, why = usFxStill();
  return fmGroup({ title: "Motion and effects" },
    fmSelect({ title: "Animations", desc: prefs.look.motion === "system" ? (still.matches ? "Your device asks for less motion, so Hive keeps still." : "Your device allows motion.") : prefs.look.motion === "reduce" ? "Hive keeps still, whatever your device says. Theme effects too." : "Hive moves, whatever your device says.",
      options: [["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], value: prefs.look.motion, set: look }),
    fmSelect({ title: "Theme effects", desc: "Glow, gradients, moving backdrops and lists as cards, in the themes that have them.", more: "Calm keeps the colours, the glow and the cards, but nothing moves. Off shows those themes in their plain colours, with plain lists.",
      options: Object.entries(FX_NAMES), value: prefs.fx, set: (v) => { prefs.fx = v; savePrefs(); applyTheme(); pv.redraw(); again(); } }),
    why && fmNote({ text: why }),
    fmSwitch({ title: "Lighter effects", desc: "Easier on a slow computer, and it looks almost the same. Only this device.", more: FX_LITE_DESC, on: HiveTheme.fxLite(), set: (on) => { HiveTheme.setFxLite(on); pv.redraw(); } }));
});
const textCard = (pv) => fmGroup({ title: "Text size", foot: "The rest of Hive follows your browser's zoom (Ctrl + and Ctrl −)." },
  fmSlider({ title: "Message text size", desc: "In every channel and conversation.", min: 12, max: 20, unit: "px", def: 15, value: prefs.look.font, live: (v) => { setLook("font", v); pv.redraw(); } }),
  msTextRow(pv.redraw),
  fmSelect({ title: "Text size in the message box", desc: "What you type.", options: [["0", "Like messages"], ...[13, 14, 15, 16, 18, 20, 22].map((n) => [String(n), n + " px"])], value: String(prefs.chat.font), set: (v) => { setChat("font", Number(v)); } }));
const contrastCard = (pv) => fmLive((again) => {
  const strong = ["contrast", "fxvolt"], now = HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", is = strong.includes(now);
  if (!is) before = now;
  const back = is ? (before && HiveTheme.known(before, prefs.themes) ? before : "system") : now, r = HiveTheme.resolve(S.theme, prefs.themes), checks = HiveTheme.checks(r.t, prefs.fx === "off" ? null : r.fx, r.ms), low = checks.filter(([, x, min]) => x < min).length;
  return fmGroup({ title: "Contrast", bare: true, more: "With Windows high contrast (forced colours) on, Hive uses your system's colours and switches theme effects and motion off by itself. A busy background picture can be dimmed and blurred in Appearance, Background." },
    fmPick({ look: "pics", size: [200, 62], label: "Contrast", value: now, set: (id) => { setTheme(id); pv.redraw(); again(); toast("Theme: " + themeName(id)); },
      options: [back, ...strong].map((id, i) => ({ value: id, label: id === "system" ? "My system" : themeName(id), desc: i === 0 ? (is ? "The one you had" : "Your theme now") : id === "contrast" ? "White on black, strong lines" : "The same, with effects", pic: themePic(id) })) }),
    matchMedia("(forced-colors: active)").matches && fmNote({ text: "Your system's high contrast is on: Hive uses its colours, and theme effects are off." }),
    fmMore({ label: "How readable your theme is", value: low ? `${low} to check` : `All ${checks.length} fine` }, fmFacts(checks.map(([label, x, min]) => ({ label, value: fmPill(`${x >= min ? "✓" : "✕"} ${x.toFixed(1)}:1`, x >= min ? "ok" : "warn") })))));
});
export function usAccessibility(el) {
  const pv = usPreviewBox();
  el.append(pv.el, motionCard(pv), textCard(pv), contrastCard(pv),
    fmGroup({ title: "Keyboard", desc: "Everything in Hive works without a mouse: Tab and the arrow keys move, Enter opens, Esc closes and goes back." },
      fmRow({ title: "Change the shortcuts", icon: "keyboard", go: () => usGo("keybinds") }),
      fmRow({ title: "See them all", icon: "list", ctl: keyCaps("list").length ? fmKeys(keyCaps("list")) : null, go: () => shortcutSheet() })));
}

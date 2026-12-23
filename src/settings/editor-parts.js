import { store } from "../core/helpers.js";
import {
  fmColor, fmMore, fmPick, fmRow, fmSelect, fmSlider, fmSwitch, fmText, fmTicks, focusBack, focusSpot,
} from "../kit/form.js";

// ---------- the theme editor's rows ----------
// The kit's own rows (kit/form.js) with an editor's habits: set(v) runs while something moves, a colour shows its #code. Every
// part of the editor (theme-editor.js, effects-editor.js, message-style.js) is a list of these calls, so all of it looks and
// works the same (docs/menu-style.md "The theme editor"). o: a row's other words (desc, more, off: what it waits for, sub...).
export const tedSwitch = (title, on, set, o = {}) => fmSwitch({ ...o, title, on, set: (v) => { set(v); } });
export const tedSelect = (title, options, value, set, o = {}) => fmSelect({ ...o, title, options, value, set: (v) => { set(v); } });
// two or three short words: all of them in view
export const tedSeg = (title, options, value, set, o = {}) => fmRow({ ...o, title, cls: "wide", ctl: fmPick({ look: "seg", label: title, options, value, off: !!o.off, set: (v) => { set(v); } }) });
// def: where a small ↺ puts it back to
export const tedRange = (title, min, max, value, unit, set, o = {}) => fmSlider({ ...o, title, min, max, value, unit, live: set });
// a colour. "" is one that follows another: auto says which ("Same as the accent"), shown() gives it, .sync() shows it again
// after that one changed. Picking a colour makes it one's own, ↺ gives it back (set(""))
export const tedColor = (title, value, set, o = {}) => fmColor({ ...o, title, value, hex: true, live: (c) => { set(c || ""); } });
// several that can be on together, as chips in one row ("Glow on": Names, Headings...). has(key), set(key, on)
export const tedTicks = (title, options, has, set, o = {}) => fmRow({ ...o, title, stack: true, ctl: fmTicks({ look: "chips", label: title, options, on: options.map(([k]) => k).filter(has), set: (k, on) => { set(k, on); } }) });
// one short note at the end of a part
export const tedNote = (text) => fmText(text, "ted-note");

// The editor's layout on this device (not synced: a big screen and a laptop want different ones): split = the settings
// column's share of the width, h = the preview's height, float = the preview as a window over the editor at x, y with
// width w, open = which folded parts are open.
const TED_LAY = "hive-ted-layout";
export const TED_H = 250; // the preview's usual height
export function tedLay() {
  const o = store.json(TED_LAY, {}) || {}, num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, +v)) : d);
  return { split: num(o.split, 0.25, 0.75, 0.55), h: Math.round(num(o.h, 160, 640, TED_H)), float: o.float === true,
    x: Math.round(num(o.x, -1, 4000, -1)), y: Math.round(num(o.y, -1, 4000, -1)), w: Math.round(num(o.w, 280, 1400, 460)), // x, y -1: not placed yet
    open: o.open && typeof o.open === "object" ? Object.fromEntries(Object.entries(o.open).filter(([k, v]) => /^[a-z]{1,12}$/.test(k) && typeof v === "boolean")) : {} };
}
export const tedLaySave = (patch) => store.set(TED_LAY, JSON.stringify({ ...tedLay(), ...patch }));
const tedOpen = (key, on) => { const { open } = tedLay(); if ((open[key] === true) !== on) tedLaySave({ open: { ...open, [key]: on } }); };

// a part that folds away: its name, what is set in it now (.say(text)), and rows made by make() the first time it is open.
// .again() draws them again, the focus stays on the same control. Whether it was open is kept (tedLay)
export function tedSec(key, label, make, o = {}) {
  const d = fmMore({ ...o, label, open: tedLay().open[key] === true, toggle: (on) => tedOpen(key, on) }), box = d.querySelector(".fm-fold-in");
  let made = false;
  const draw = () => { const spot = focusSpot(box); made = true; box.replaceChildren(...[make()].flat(3).filter(Boolean)); if (spot) focusBack(box, spot); };
  d.again = () => { if (d.open) draw(); else made = false; };
  d.querySelector("summary").addEventListener("click", () => { if (!made) draw(); }); // (before it opens: never an empty moment)
  d.again();
  return d;
}

import { mkEl } from "../server/settings-dialog.js";
import { usBtn, usId, usRange, usSelect, usSwitch } from "./page.js";

// --- the theme editor's rows: one builder for each kind of control, so every section (Colours, Scrollbars, Effects,
// the gradient editor, Bubbles, Message cards, Message text style) looks and works the same (docs/menu-style.md "The
// theme editor"). A row: its name, with a short line under it, on the left; one control on the right, in a column of one
// width. key: a fixed name for the control (data-k): a section that redraws itself gives the focus back to it.

// title + control; desc: a short line under the title
export function tedRow(title, ctl, { id = "", desc = "", key = "", cls = "" } = {}) {
  if (key) { const c = ctl.matches("input, select, button") ? ctl : ctl.querySelector("input, select"); if (c) c.dataset.k = key; }
  return mkEl("div", { class: "us-ted-row" + (cls ? " " + cls : "") },
    mkEl("div", { class: "us-ted-l" }, id ? mkEl("label", { class: "us-row-title", for: id, text: title }) : mkEl("span", { class: "us-row-title", text: title }),
      desc && mkEl("span", { class: "us-ted-desc", text: desc })),
    ctl);
}
// a row whose setting depends on another: dimmed and its controls disabled, with the reason under its label (why = "" or
// false: usable again). Nothing is hidden, so the row doesn't jump in or out of the list.
export function tedOff(row, why) {
  row.classList.toggle("off", !!why);
  for (const c of row.querySelectorAll("input, select, button")) c.disabled = !!why;
  let w = row.querySelector(".us-ted-why");
  if (why && !w) row.querySelector(".us-ted-l").append(w = mkEl("span", { class: "us-ted-why" }));
  if (w) { w.textContent = why || ""; w.hidden = !why; }
  return row;
}
// on or off: always a switch. off: why it can't be used now
export function tedSwitch(title, on, set, { off = "", ...o } = {}) {
  const id = usId();
  return tedOff(tedRow(title, usSwitch(id, on, set), { id, ...o }), off);
}
export function tedSelect(title, opts, value, set, o = {}) {
  const id = usId();
  return tedRow(title, usSelect(id, opts, value, set), { id, ...o });
}
// set: while it moves; done: when it is let go
export function tedRange(title, min, max, value, unit, set, { done = null, ...o } = {}) {
  const id = usId();
  return tedRow(title, usRange(id, min, max, value, unit, set, done), { id, ...o });
}
// a colour: the picker and its #hex, kept in step. value: "#rrggbb", or "" = automatic for a colour that can follow the
// theme: auto is what it follows ("Same as the accent") and shown() gives that colour. Picking one makes it your own,
// Reset puts it back to automatic (set("")). row.sync() shows the automatic colour again after the theme changed.
export function tedColor(title, value, set, { auto = "", shown = null, ...o } = {}) {
  const id = usId();
  const pick = mkEl("input", { type: "color", id, class: "us-color" });
  const hex = mkEl("input", { class: "us-hex", maxLength: 7, autocomplete: "off", spellcheck: false, "aria-label": title + " as a hex code" });
  const reset = auto && usBtn("Reset", () => { value = ""; set(""); row.sync(); pick.focus(); }, "us-ted-reset");
  if (reset) { reset.title = "Back to: " + auto; reset.setAttribute("aria-label", `Reset ${title}: ${auto}`); }
  const row = tedRow(title, mkEl("div", { class: "us-ted-ctl" }, reset, pick, hex), { id, desc: auto, ...o });
  const desc = auto && row.querySelector(".us-ted-desc");
  row.sync = () => {
    const c = value || (shown && shown()) || "#000000";
    pick.value = c;
    if (document.activeElement !== hex) { hex.value = c; hex.classList.remove("bad"); }
    if (auto) { reset.hidden = !value; desc.textContent = value ? "Your own colour" : auto; row.classList.toggle("auto", !value); }
  };
  const own = (c) => { value = c; set(c); row.sync(); };
  pick.oninput = () => own(pick.value);
  hex.oninput = () => {
    const m = /^#?([0-9a-f]{6})$/.exec(hex.value.trim().toLowerCase());
    hex.classList.toggle("bad", !m);
    if (m) own("#" + m[1]);
  };
  hex.onblur = () => row.sync();
  row.sync();
  return row;
}
// a few rows that need a common name to make sense ("Glow on": Names, Message text...)
export const tedGroup = (label, ...rows) => mkEl("div", { class: "us-ted-group", role: "group", "aria-label": label },
  mkEl("span", { class: "us-ted-cap", "aria-hidden": "true", text: label }), ...rows);
// the small print at the end of a section
export const tedNote = (text) => mkEl("p", { class: "us-desc us-fx-note", text });
// the heading of one part of the editor (Colours, Effects, Messages): a title and one line about it
export const tedHead = (title, desc) => mkEl("div", { class: "us-ted-head" }, mkEl("h3", { class: "us-h", text: title }), desc && mkEl("p", { class: "us-desc", text: desc }));

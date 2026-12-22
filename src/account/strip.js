import { $ } from "../core/constants.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmBtn } from "../kit/form.js";

// ---------- a strip under the header that asks something ----------
// askStrip(id, {icon, tone, title, text, acts: [{label, run, danger, primary, fb}]}): stays over every page until one of its
// buttons was pressed (a sign-in that Hive doesn't know, a backup that was made); askStrip(id, null) takes it away.
// tone "bad": as loud as Hive gets.
export function askStrip(id, o) {
  const old = $(id);
  if (!o) { if (old) old.remove(); return null; }
  const bar = mkEl("div", { id, class: "banner asks" + (o.tone ? " " + o.tone : ""), role: "alert" }, icon(o.icon || "info"),
    mkEl("p", {}, mkEl("b", {}, o.title), " ", mkEl("span", {}, o.text)), mkEl("div", { class: "asks-b" }, o.acts.map((a) => fmBtn({ small: true, ...a }))));
  if (old) old.replaceWith(bar); else $("demo").after(bar);
  return bar;
}

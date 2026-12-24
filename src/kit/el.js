import { icon, iconText } from "../ui/icons.js";
import { walked } from "./float.js";

// ---------- the kit ----------
// src/kit/ is what every menu, dialog, settings page and panel in Hive is built from (docs/menu-style.md):
//   el.js       mkEl: one element with its props, icon and children
//   float.js    where something that floats goes (next to a button, at a click) and what it's attached to
//   menu.js     menus: right-click menus, button menus, submenus, and bottom sheets on a phone
//   menu-rows.js   what a menu can hold: actions, switches, choices, sliders, tiles, emoji...
//   menu-parts.js  the menus of a message, channel, server, person...: every feature adds its own entries
//   form.js     rows, switches, choices, sliders, text fields, colours: what settings pages and windows are filled with
//   list.js     rows of people or things, a list to pick from, search boxes, tabs, "nothing here yet"
//   dialog.js   windows: a title, what is in it, its buttons; a sheet on a phone
//   panel.js    side panels: a list beside the chat (pinned, saved, inbox, tasks...)
// Nothing in here knows about servers or messages: a menu gets its words and what they do from whoever opens it.
export function mkEl(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "itext") n.append(...iconText(v)); // "🔒 Locked": the glyph becomes a UI icon
    else if (k === "ico") continue; // a UI icon first (below)
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n[k] = v;
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  if (props.ico) n.prepend(icon(props.ico), ...(n.textContent ? [" "] : []));
  return n;
}
// something that isn't a button but works like one (a spoiler in the middle of a line, the quote above a reply): the keys can go to
// it, and Enter is a click on it. role "button": Space too; "link": it leads somewhere. (One in a chat that was only clicked: Space goes
// on scrolling the messages)
export function actsAs(role, el) {
  el.setAttribute("role", role); el.tabIndex = 0;
  el.onkeydown = (e) => {
    if (e.target !== el || (!walked() && el.closest(".log")) || !(e.key === "Enter" || (e.key === " " && role === "button")) || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) el.click();
  };
  return el;
}
// a line of pieces ("role · #tag"), as kids for mkEl. One in Arabic or Hebrew would turn the number after it round ("3# · role"
// and the rest of the tag somewhere else), so there each piece is set apart
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
export const apart = (t) => [t].flat().flatMap((x) => (typeof x === "string" && RTL.test(x) ? x.split(" · ").flatMap((p, i) => [i > 0 && " · ", mkEl("bdi", {}, p)]) : [x]));

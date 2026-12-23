import { toast } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { moreMarks } from "../kit/float.js";
import { drawRows } from "../kit/menu-rows.js";
import { openMenu } from "../kit/menu.js";
import {
  menuChanged, menuHidden, menuHide, menuKinds, menuOrder, menuQuick, menuReset, menuSample, menuSections, menuSetQuick,
  QUICK_MAX, resetMenuSections, setMenusGrouped, setMenusSmall,
} from "../kit/menu-parts.js";
import { fmBtn, fmGroup, fmRow, fmSwitch } from "../kit/form.js";
import { lsList } from "../kit/list.js";
import { prefs } from "./prefs.js";
import { usGo, usRenderSection } from "./page.js";

// ---------- User settings → Menus ----------
// How right-click menus look, and what is in each kind of them: hide entries, change their order, pick the quick buttons.
// The page lists the kinds; a click opens one (US.sub: a page inside the page, settings/frame.js), and so does the small
// "Customise this menu" button in the menu itself. What someone changes is prefs.menus (kit/menu-parts.js).
const kindBy = (id) => menuKinds().find((k) => k.kind === id);
const again = () => usRenderSection({ keepScroll: true });
export function usMenusSub(id) {
  const k = kindBy(id);
  return k && { label: k.title, icon: k.icon, lead: k.where, tools: () => [menuChanged(id) && fmBtn({ label: "Reset this menu", icon: "undo", run: () => { menuReset(id); again(); toast(`${k.title}: as Hive makes it`); } })].filter(Boolean) };
}
export function usMenus(el, sub) {
  if (kindBy(sub)) return menuEditor(el, sub);
  const left = Object.keys(prefs.menus.open).length > 0;
  el.append(
    fmGroup({ title: "Look" },
      fmSwitch({ title: "Group long menus", desc: "Sections you open and close, with the danger zone last. Short menus stay as they are.", more: "Each kind of menu remembers which of its sections you left open.", on: prefs.menus.grouped, set: (on) => { setMenusGrouped(on); again(); },
        sub: prefs.menus.grouped && left ? [fmRow({ title: "Sections you left open", desc: "Open the usual ones again, in every menu.", ctl: fmBtn({ label: "Reset", aria: "Reset the sections you left open", run: () => { resetMenuSections(); again(); toast("Menus open their usual sections again"); } }) })] : [] }),
      fmSwitch({ title: "Smaller menus", desc: "Lower rows: more fits on the screen. On a phone menus keep their size.", on: prefs.menus.small, set: (on) => { setMenusSmall(on); } })),
    fmGroup({ title: "Your menus", desc: "Pick one to hide what you never use, change the order, or choose its quick buttons." },
      menuKinds().map((k) => { const r = fmRow({ icon: k.icon, title: k.name, desc: k.where, badge: menuChanged(k.kind) && "Changed", go: () => usGo("menus", "", k.kind) }); r.dataset.sub = k.kind; return r; })));
  return null;
}

// ---- one menu: its quick buttons, its sections, and beside them what it looks like
function menuEditor(el, kind) {
  const secs = menuSections(kind), parts = new Map(secs.flatMap((g) => g.parts.map((p) => [p.id, p]))), hidden = new Set(menuHidden(kind));
  const quick = menuQuick(kind).filter((id) => parts.has(id)), full = quick.length >= QUICK_MAX;
  const add = (id) => { menuSetQuick(kind, [...quick, id]); again(); };
  const free = secs.map((g) => ({ ...g, parts: g.parts.filter((p) => !quick.includes(p.id) && !hidden.has(p.id)) })).filter((g) => g.parts.length);
  const plus = fmBtn({ label: "Add", icon: "plus", small: quick.length > 0, primary: !quick.length, off: full && `${QUICK_MAX} is all that fits: take one out first`, run: (e, b) => openMenu(b, () => free.flatMap((g) => [{ title: g.title }, ...g.parts.map((p) => ({ label: p.name, icon: p.icon, run: () => add(p.id) }))]), { label: "Add a quick button", search: "Find an entry", align: "end" }) && undefined });
  const rows = mkEl("div", { class: "mnu-rows" },
    fmGroup({ title: "Quick buttons", desc: `Up to ${QUICK_MAX}, in a row at the top. They show where they make sense: Edit only on your own messages.`, act: quick.length > 0 && plus, bare: true },
      lsList({ label: "Quick buttons", sort: (ids) => { menuSetQuick(kind, ids); again(); },
        rows: quick.map((id) => ({ id, grip: true, icon: parts.get(id).icon, title: parts.get(id).name, off: hidden.has(id), acts: [{ icon: "x", label: "Take it out of the row", run: () => { menuSetQuick(kind, quick.filter((x) => x !== id)); again(); } }] })),
        empty: { small: true, icon: "star", title: "No quick buttons", text: "Add the ones you use most.", act: plus } })),
    secs.map((g) => fmGroup({ title: g.title, bare: true }, lsList({ label: g.title, sort: (ids) => { menuOrder(kind, g.sec, ids); again(); },
      rows: g.parts.map((p) => {
        const gone = hidden.has(p.id), star = quick.includes(p.id);
        return { id: p.id, grip: g.parts.length > 1, icon: p.icon, title: p.name, cls: gone ? "gone" : "", acts: [
          !gone && { icon: star ? "star-fill" : "star", name: "Quick button", on: star, label: star ? "Take it out of the quick buttons" : "Make it a quick button", off: !star && full && `${QUICK_MAX} quick buttons is all that fits`, run: () => { if (star) { menuSetQuick(kind, quick.filter((x) => x !== p.id)); again(); } else add(p.id); } },
          { icon: gone ? "eye-off" : "eye", name: "Hidden", on: gone, label: gone ? "Show it again" : "Hide it", run: () => { menuHide(kind, p.id, !gone); again(); } }] };
      }) }))),
    mkEl("p", { class: "fm-foot" }, "Plugins and new features add entries too. What you haven't moved keeps its usual place, and an entry only shows where it can do something."));
  const pv = mkEl("div", { class: "mn ctx mnu-pv", inert: true, "aria-hidden": "true" });
  const paint = () => { pv.replaceChildren(mkEl("div", { class: "mn-list" }, ...drawRows(menuSample(kind), { close() {}, sub() {}, grown() {}, redraw() {} }))); emojify(pv); requestAnimationFrame(() => moreMarks(pv.firstChild)); };
  paint();
  el.append(mkEl("div", { class: "mnu" }, rows, mkEl("aside", { class: "mnu-side" }, mkEl("span", { class: "fm-lab" }, "Preview"), pv)));
}

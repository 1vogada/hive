import { $ } from "../core/constants.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmGroup, fmMore, fmPoints } from "../kit/form.js";
import { lsFind, lsList, lsRow } from "../kit/list.js";
import { renderServerSettings, SD } from "./settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";

// ---------- a page that is one list ----------
// Server settings → Emoji, Sounds, Commands and Badges are the same page: how many there are and how many fit, a search from
// ten on, what was just added on top, the list, and a button beside the page's title that adds one. A kind says what they are:
//   {id: its page, many: "commands", icon, max, add: "New command",
//    none: what the empty page says, none2: the same to who may not add, foot: what right it takes
//    hint: a line under the heading, about: behind its "?" (or facts: {label, points}: a fold under the list)
//    list(s) → [{id, …}], may(s), title(x), words(s, x): what a search looks through
//    run(s): the button was pressed     row(s, x) → lsRow's words for one     top(s) → rows above them (what is on its way)
//    remove(s, x), gone(s, x): what deleting it does}

// names in the order people expect: cat_2 before cat_10
export const ownOrder = new Intl.Collator(undefined, { numeric: true }).compare;
// what someone is doing on the page; gone when they leave it. q: the search, edit: what is being changed, fresh: what they just added
export const ownState = (s, k) => (SD.own && SD.own.s === s && SD.own.k === k ? SD.own : (SD.own = { s, k, q: "", edit: null, fresh: new Set() }));
export const ownHere = (s, k) => SD.s === s && SD.tab === k.id;
export const ownRow = (id) => $("dlgServer").querySelector(`.own [data-id="${CSS.escape(id)}"]`);
const ownFull = (s, k) => (k.list(s).length >= k.max ? `All ${k.max} places are taken. Delete one to add another` : "");
const ownOn = (row) => { const b = row && (row.querySelector(".ls-main") || row.querySelector("button")); if (b) { b.focus({ preventScroll: true }); row.scrollIntoView({ block: "nearest" }); } return !!b; };
// drawn again, with the keyboard on that one; fresh: it was just added, so it stands on top with a "New" mark until the page is left
export function ownShow(s, k, id, fresh = false) {
  if (!ownHere(s, k)) return;
  if (fresh) ownState(s, k).fresh.add(id);
  renderServerSettings();
  ownOn(ownRow(id));
}
export async function ownDelete(s, k, x) {
  const at = [...$("dlgServer").querySelectorAll(".own .ls-row")].indexOf(ownRow(x.id));
  if (!(await confirmBox({ title: `Delete ${k.title(x)}?`, text: k.gone(s, x), ok: "Delete", run: () => k.remove(s, x), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } })) || !ownHere(s, k)) return false;
  renderServerSettings();
  const rows = $("dlgServer").querySelectorAll(".own .ls-row"); // (the keyboard goes on where it was)
  if (!ownOn(rows[Math.min(Math.max(at, 0), rows.length - 1)])) { const b = $("dlgServer").querySelector(".own .ls-empty button"); if (b) b.focus({ preventScroll: true }); }
  return true;
}

// ---- the button beside the title (an empty page has it in the middle instead), and the page
const ownNone = (s, k) => !k.list(s).length && !(k.top && k.top(s).length);
export const ownTools = (s, k) => (k.may(s) && !ownNone(s, k) ? [fmBtn({ label: k.add, icon: "plus", primary: true, off: ownFull(s, k), run: () => { k.run(s); } })] : null);
export function ownPage(s, el, k) {
  const st = ownState(s, k), may = k.may(s), all = k.list(s), full = ownFull(s, k), box = mkEl("div", { class: "own" }), fresh = (x) => st.fresh.has(x.id);
  const row = (x) => { const r = k.row(s, x); return r.nodeType ? r : lsRow({ id: x.id, title: k.title(x), ...r, badges: [fresh(x) && { text: "New", tone: "ok" }, r.badges] }); };
  const draw = () => {
    const q = st.q.trim().toLowerCase(), hit = q ? all.filter((x) => k.words(s, x).toLowerCase().includes(q)) : all;
    box.replaceChildren(lsList({ label: k.many, rows: [q || !k.top ? [] : k.top(s), hit.filter(fresh).map(row), hit.filter((x) => !fresh(x)).map(row)].flat(), empty: q ? { icon: "search", title: "Nothing found", text: "Try another word.", small: true }
      : { icon: k.icon, title: `No ${k.many} yet`, text: may ? k.none : k.none2, act: may && { label: k.add, icon: "plus", primary: true, run: () => { k.run(s); } } } }));
  };
  draw();
  el.append(fmGroup({ title: `${all.length} of ${k.max} ${k.many}`, more: k.about, bare: true, desc: !may ? "" : full ? full + "." : all.length ? k.hint : "", foot: may ? "" : k.foot },
    all.length > 9 && lsFind({ label: `Search ${k.many}`, value: st.q, input: (v) => { st.q = v; draw(); } }), box), ...(k.facts ? [fmMore({ label: k.facts.label, icon: "info" }, fmPoints(k.facts.points))] : []));
}

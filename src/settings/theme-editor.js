import { $ } from "../core/constants.js";
import { copy, store, toast } from "../core/helpers.js";
import { saveBar } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { topDialog } from "../kit/float.js";
import { menuEl, openMenu } from "../kit/menu.js";
import { fmBtn, fmField, fmGroup, fmMore, fmNote, focusBack, focusSpot } from "../kit/form.js";
import { lsTabs } from "../kit/list.js";
import { account } from "../account/accounts.js";
import { confirmBox } from "../ui/dialogs.js";
import { prefs, PREFS_KEY } from "./prefs.js";
import { US, usGo, usIsOpen } from "./page.js";
import { contrastFacts, deleteCustomTheme, saveCustomTheme, themeNew, usMini, usThemeName } from "./tab-appearance.js";
import { TED_H, tedColor, tedLay, tedLaySave, tedSec, tedSeg, tedSelect } from "./editor-parts.js";
import { FX_SUMS, tedEffects } from "./effects-editor.js";
import { tedMessages } from "./message-style.js";

// ---------- the theme editor ----------
// Settings → Appearance → New theme, or Edit on one of yours: a page inside the page (page.js US_TABS sub: "new", or the
// theme's id). A few base colours, everything else worked out from them (theme.js), effects, and how messages look, with a
// live preview and how readable it is beside them. What it changes is a draft; it is a theme once it is saved.
//   ed.st         {name, c, scroll, fx, keep, ms} in theme.js's formats. fx null: no effects. keep: what a switch turned off
//                 (theme.js normKeep). ms is always whole here (normMs makes it null when it is Hive's usual look)
//   ed.changed()  after every change: the preview, how readable it is, the folded parts' sums, the save bar, undo
//   ed.sec(key, label, make)   a part that folds away (editor-parts.js); ed.redo(key) draws its rows again
//   ed.again()    draws the open tab again       ed.follow(row, paint)   paint() (row.sync) when the base colours changed
let ED = null, from = ""; // the open editor; what a new theme starts as (a theme's id, "" the one in use)
const TED_TABS = [{ id: "colours", label: "Colours", icon: "droplet" }, { id: "effects", label: "Effects", icon: "sparkle" }, { id: "messages", label: "Messages", icon: "chat" }];
let tedTab = "colours"; // the open one, while Hive is open
const clone = (x) => JSON.parse(JSON.stringify(x));

// id: one of your themes to change; "" makes a new one that starts as the theme `as` (a preset, one of yours, or a draft)
export function openThemeEditor(id = "", as = "") {
  if (!id && prefs.themes.length >= HiveTheme.MAX_THEMES) { toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`); return; }
  ED = null; from = as;
  usGo("appearance", "", id || "new", { sure: true });
}
const ownTheme = (id) => prefs.themes.find((x) => x.id === id);
// what the page is called, and the buttons beside its name; nothing when that theme is gone (deleted on another device)
export function usThemeSub(id) {
  if (id !== "new" && !ownTheme(id)) return null;
  return { label: id === "new" ? "New theme" : "Edit theme", icon: "palette", wide: true, lead: "Pick a few colours, the rest follows. The preview shows it at once, Hive once you save.", tools: () => ED.tools() };
}
// a theme's code for a friend, with what has to be said about it: an older Hive can't read all of them
export function copyThemeCode(th) {
  const fx = HiveTheme.normFx(th.fx), ms = HiveTheme.msOn(HiveTheme.normMs(th.ms));
  copy(HiveTheme.encode({ name: th.name, c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms }), ms ? `Theme code copied, with its ${fx ? "effects and " : ""}message style (an older Hive can't add it: it needs this version)`
    : !fx ? "Theme code copied: paste it to a friend" : HiveTheme.isV1(fx) ? "Theme code copied, with its effects (a Hive from before effects can't add it)" : "Theme code copied, with its effects (an older Hive can't add it: it needs this version)");
}
export async function deleteTheme(id) {
  const th = ownTheme(id);
  if (!th || !(await confirmBox({ title: `Delete "${th.name}"?`, text: (account.token ? "It goes on all your devices. " : "") + "Anyone you shared its code with keeps their copy.", ok: "Delete" }))) return false;
  deleteCustomTheme(id);
  toast("Theme deleted");
  return true;
}

// the draft: a theme as it is stored (prefs.themes), or a new one's {name, c, scroll, fx, ms}
function draftOf(th) {
  const fx = th.fx2 !== undefined ? HiveTheme.themeFx(th) : HiveTheme.normFx(th.fx), keep = th.fx2 !== undefined ? HiveTheme.themeKeep(th) : th.keep || null;
  const ms = clone(HiveTheme.normMs(HiveTheme.themeMs(th)) || { bub: HiveTheme.MS_BUB, txt: HiveTheme.MS_TXT });
  if (!ms.card) ms.card = { ...HiveTheme.MS_CARD };
  return { name: th.name, c: { ...th.c }, scroll: HiveTheme.normScroll(th.scroll), fx: fx ? clone(fx) : null, keep: keep ? clone(keep) : {}, ms };
}
// what Save would store of it
function snap(st) { const f = HiveTheme.normFx(st.fx); return JSON.stringify([HiveTheme.cleanName(st.name), HiveTheme.normColors(st.c), HiveTheme.normScroll(st.scroll), f, HiveTheme.normKeep(st.keep, f), HiveTheme.normMs(st.ms)]); }

function tedStart(id) {
  const copied = id === "new" && !!from.c; // (a copy of a draft: what was changed in it is saved nowhere, so leaving asks)
  const st = copied ? { ...clone(from), name: usThemeName(from.name) } : draftOf(id === "new" ? themeNew(from || S.theme) : ownTheme(id)), first = JSON.stringify(st);
  const ed = { id, st, el: null, saved: copied ? "" : snap(st), kept: first, past: [first], at: 0, secs: {}, follows: [], undoBtn: null, redoBtn: null };
  let wait = 0, frame = 0;
  // ---- undo: the draft after each change; changes that follow each other quickly (a slider on its way) are one
  const keep = () => { clearTimeout(wait); wait = 0; const j = JSON.stringify(ed.st); if (j === ed.past[ed.at]) return; ed.past.length = ed.at + 1; ed.past.push(j); if (ed.past.length > 100) ed.past.shift(); ed.at = ed.past.length - 1; ed.buttons(); };
  const load = (j) => { Object.assign(ed.st, JSON.parse(j)); if (ed.name) ed.name.value = ed.st.name; ed.again(); ed.changed(false); ed.buttons(); };
  ed.buttons = () => {
    const pair = [ed.undoBtn, ed.redoBtn].filter(Boolean), at = document.activeElement;
    if (ed.undoBtn) ed.undoBtn.disabled = !ed.at && !wait;
    if (ed.redoBtn) ed.redoBtn.disabled = ed.at >= ed.past.length - 1;
    if (pair.includes(at) && at.disabled) { const b = pair.find((x) => !x.disabled); if (b) b.focus(); } // (that was the last step: the focus goes to the other one)
  };
  ed.undo = () => { keep(); if (ed.at) load(ed.past[--ed.at]); };
  ed.redoLast = () => { keep(); if (ed.at < ed.past.length - 1) load(ed.past[++ed.at]); };
  ed.put = (j) => { load(j); keep(); };
  ed.dirty = () => snap(ed.st) !== ed.saved;
  ed.changed = (note = true) => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (ed.draw) ed.draw(); });
    if (note) { clearTimeout(wait); wait = setTimeout(keep, 400); ed.buttons(); }
  };
  ed.sec = (key, label, make) => (ed.secs[key] = tedSec(key, label, make));
  ed.redo = (key) => { if (ed.secs[key]) ed.secs[key].again(); };
  ed.follow = (row, paint = row.sync) => { ed.follows.push([row, paint]); return row; };
  ed.coloured = () => { ed.follows = ed.follows.filter(([row]) => row.isConnected); for (const [, paint] of ed.follows) paint(); };
  ed.tools = () => {
    ed.undoBtn = fmBtn({ icon: "undo", aria: "Undo", tip: "Undo (Ctrl+Z)", cls: "te-tool", run: ed.undo });
    ed.redoBtn = fmBtn({ icon: "redo", aria: "Redo", tip: "Redo (Ctrl+Shift+Z)", cls: "te-tool", run: ed.redoLast });
    ed.buttons();
    const more = fmBtn({ icon: "more", aria: "More", tip: "More", cls: "te-tool", run: () => openMenu(more, () => [
      { label: "Share its code", hint: "A text a friend can add the theme with", icon: "link", run: () => copyThemeCode(ed.st) },
      ...(ed.id === "new" ? [] : [{ label: "Make a copy", icon: "copy", run: () => openThemeEditor("", ed.dirty() ? ed.st : "c:" + ed.id) }, "-", { label: "Delete…", icon: "trash", danger: true, run: async () => { if (await deleteTheme(ed.id)) usGo("appearance", "", "", { sure: true }); } }]),
    ], { label: "This theme", align: "end" }) });
    more.setAttribute("aria-haspopup", "menu");
    return [ed.undoBtn, ed.redoBtn, more];
  };
  return ed;
}
// Ctrl+Z and Ctrl+Shift+Z anywhere on the page, also when nothing on it has the focus (after a click beside everything), except
// in a text box (that undoes its own typing)
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented || !/^[zy]$/i.test(e.key)) return;
  if (!ED || !ED.el || !ED.el.getClientRects().length || topDialog() !== $("dlgUser") || menuEl) return;
  if (e.target.matches("textarea, input:not([type=checkbox], [type=radio], [type=range], [type=color])")) return;
  e.preventDefault();
  if (e.shiftKey || /y/i.test(e.key)) ED.redoLast(); else ED.undo();
});

export function usThemeEditor(el, id) {
  // the same page drawn again: what isn't saved yet stays
  const same = !!(ED && ED.id === id && ED.el && ED.el.isConnected && usIsOpen());
  if (!same || !ED.dirty()) ED = tedStart(id);
  const ed = ED, st = ed.st, isNew = id === "new";
  ed.el = el;
  const page = mkEl("div", { class: "te-page" });
  ed.again = () => {
    const spot = focusSpot(page);
    ed.secs = {}; ed.follows = [];
    page.replaceChildren(...({ colours: tedColours, effects: tedEffects, messages: tedMessages }[tedTab])(ed).flat(3).filter(Boolean));
    if (spot) focusBack(page, spot);
    sums();
  };
  const sums = () => { for (const [k, d] of Object.entries(ed.secs)) if (FX_SUMS[k] && st.fx) d.say(FX_SUMS[k](st.fx)); };
  ed.name = fmField({ label: "Name", value: st.name, max: 30, input: (v) => { st.name = v; ed.changed(); } });
  const pane = tedPreview();
  const bar = isNew
    ? saveBar(fmBtn({ label: "Create and use", primary: true, fb: { busy: "Saving…" }, run: () => tedSave(ed) }), { before: [fmBtn({ label: "Cancel", ghost: true, run: () => usGo("appearance", "", "", { sure: true }) })], dirty: () => "Not saved yet", holds: ed.dirty })
    : saveBar(fmBtn({ label: S.theme === "c:" + id ? "Save" : "Save and use", primary: true, fb: { busy: "Saving…", done: "Saved" }, run: () => tedSave(ed) }), { dirty: () => ed.dirty() && "Not saved yet", discard: () => ed.put(ed.kept) }); // (short: one line on a phone)
  ed.draw = () => {
    const t = HiveTheme.derive(st.c, null, st.scroll), fx = HiveTheme.normFx(st.fx);
    pane.show(usMini(t, null, fx, HiveTheme.normMs(st.ms)), HiveTheme.checks(t, fx, st.ms)); // (the theme's own look: no choice of mine over it)
    ed.coloured(); sums(); bar.saveCheck();
  };
  const grid = mkEl("div", { class: "te" });
  grid.append(mkEl("div", { class: "te-main" }, ed.name, lsTabs({ tabs: TED_TABS, on: tedTab, label: "Parts of the theme", set: (x) => { tedTab = x; ed.again(); } }), page), divider(grid), mkEl("div", { class: "te-side" }, pane));
  el.append(grid, bar);
  ed.again(); ed.draw();
  pane.place();
  if (!same) Promise.resolve().then(pane.opened); // (it is in the window then)
}
async function tedSave(ed) {
  const st = ed.st, isNew = ed.id === "new", id = saveCustomTheme({ id: isNew ? "" : ed.id, name: st.name, c: st.c, scroll: st.scroll, fx: st.fx, keep: st.keep, ms: st.ms });
  if (!id) throw Object.assign(new Error(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`), { plain: true, quiet: true });
  // kept only if the browser really stored it
  const full = store.get(PREFS_KEY) !== JSON.stringify(prefs), why = "This browser's storage is full. The theme is in use until you reload";
  if (!isNew) {
    if (full) throw Object.assign(new Error(why), { plain: true, quiet: true });
    st.name = ownTheme(id).name; ed.name.value = st.name; ed.saved = snap(st); ed.kept = JSON.stringify(st); // (another of your themes may have had that name)
    return true;
  }
  toast(full ? "Not saved: " + why.charAt(0).toLowerCase() + why.slice(1) : `Theme "${ownTheme(id).name}" saved and in use`);
  if (US.tab === "appearance") usGo("appearance", "", "", { sure: true });
  return false;
}

// ---- the Colours tab: the base colours, the ones that follow them until you pick your own, the scrollbars
function tedColours(ed) {
  const { st } = ed, now = () => HiveTheme.derive(st.c, null, st.scroll);
  const color = (k, title, auto, shown) => { const row = tedColor(title, st.c[k], (v) => { st.c[k] = v; ed.changed(); }, auto ? { auto, shown: () => shown(now()) } : {}); return auto ? ed.follow(row) : row; };
  const sb = (k) => (v) => { st.scroll[k] = v; ed.changed(); };
  return [
    fmGroup({ title: "Colours", desc: "Everything else is worked out from these, so it stays readable." }, color("bg", "Background"), color("panel", "Panels"), color("text", "Text"), color("accent", "Accent"),
      color("on", "Text on the accent", "Picked automatically", (t) => t.onAccent), color("box", "Message box", "Same as the panels", (t) => t.box), color("boxLine", "Message box border", "Same as the accent", (t) => t.boxFocus)),
    fmGroup({ title: "Scrollbars" }, color("sb", "Colour", "From the text and background", (t) => t.scrollThumb),
      tedSeg("Width", [["thin", "Thin"], ["normal", "Normal"]], st.scroll.size, sb("size")), tedSeg("Ends", [["round", "Rounded"], ["square", "Square"]], st.scroll.shape, sb("shape")),
      tedSelect("Show", [["always", "Always"], ["scrolling", "While scrolling"]], st.scroll.show, sb("show")))];
}

// ---- the preview: a small Hive, its size yours (the buttons, or its corner), beside the settings or floating over them, and
// under it how readable the theme is. Its size and place are this device's (tedLay)
function tedPreview() {
  const lay = tedLay(), wide = () => !matchMedia("(max-width: 860px)").matches;
  const box = mkEl("div", { class: "te-mini" }), warn = mkEl("div", { class: "te-warn" });
  const el = mkEl("section", { class: "te-pv", "aria-label": "Preview" });
  const keep = () => tedLaySave({ h: lay.h, float: lay.float, x: lay.x, y: lay.y, w: lay.w });
  const setH = (h) => { lay.h = Math.round(Math.min(640, Math.max(160, h))); el.style.setProperty("--te-h", lay.h + "px"); };
  const btn = (ico, title, run) => mkEl("button", { type: "button", class: "icon-btn te-pvb", ico, title, "aria-label": title, onclick: run });
  const pop = btn("pip", "", () => { lay.float = !lay.float; el.place(); keep(); pop.focus(); });
  // while it floats its name is a handle: drag it, or use the arrow keys on it
  const name = mkEl("span", { class: "te-pvt", text: "Preview" });
  name.onpointerdown = (e) => {
    if (e.button || !el.classList.contains("float")) return;
    e.preventDefault(); name.focus();
    try { name.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX - lay.x, sy = e.clientY - lay.y;
    name.onpointermove = (ev) => { lay.x = ev.clientX - sx; lay.y = ev.clientY - sy; el.place(); };
    name.onpointerup = name.onpointercancel = () => { name.onpointermove = null; keep(); };
  };
  name.onkeydown = (e) => {
    const d = e.shiftKey ? 40 : 10, by = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (!by || !el.classList.contains("float")) return;
    e.preventDefault(); lay.x += by[0]; lay.y += by[1]; el.place(); keep();
  };
  const grip = mkEl("button", { type: "button", class: "te-grip", title: "Drag to make the preview bigger or smaller (arrow keys too), double-click for the usual size", "aria-label": "Size of the preview (arrow keys)" });
  const setW = (w) => { lay.w = Math.round(Math.min(1400, Math.max(280, w))); el.place(); };
  grip.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault(); grip.focus();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX, sy = e.clientY, h = lay.h, w = el.getBoundingClientRect().width;
    grip.onpointermove = (ev) => { setH(h + ev.clientY - sy); if (el.classList.contains("float")) setW(w + ev.clientX - sx); };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; keep(); };
  };
  grip.onkeydown = (e) => {
    const d = e.shiftKey ? 60 : 20, by = { ArrowUp: [0, -d], ArrowDown: [0, d], ArrowLeft: [-d, 0], ArrowRight: [d, 0] }[e.key];
    if (!by) return;
    e.preventDefault(); setH(lay.h + by[1]); if (by[0] && el.classList.contains("float")) setW(lay.w + by[0]);
    keep();
  };
  grip.ondblclick = () => { setH(TED_H); setW(460); keep(); };
  const read = fmMore({ label: "Readability", open: lay.open.rd ?? wide(), toggle: (on) => tedLaySave({ open: { ...tedLay().open, rd: on } }) }), facts = read.querySelector(".fm-fold-in");
  el.append(mkEl("div", { class: "te-pvh" }, name, btn("minus", "Make the preview smaller", () => { setH(lay.h - 40); keep(); }), btn("plus", "Make the preview bigger", () => { setH(lay.h + 40); keep(); }), pop), box, warn, read, grip);
  setH(lay.h);
  // the theme drawn, and its checks (theme.js): text on the background and the panels is what a warning is about
  el.show = (mini, checks) => {
    box.replaceChildren(mini);
    const low = checks.filter(([, r, min]) => r < min), hard = checks.slice(0, 2).filter(([, r, min]) => r < min);
    const says = hard.length ? `${hard.map(([l, r], i) => `${i ? l.toLowerCase() : l}: ${r.toFixed(1)} to 1`).join(", ")}. Under 4.5 to 1 messages are hard to read, so make the text and the background more different.` : "";
    if (warn.dataset.says !== says) { warn.dataset.says = says; warn.replaceChildren(...(says ? [fmNote({ tone: "bad", text: says })] : [])); }
    facts.replaceChildren(contrastFacts(checks, hard.length ? "bad" : "warn"));
    read.say(low.length ? `${low.length} to check` : `All ${checks.length} fine`, hard.length ? "bad" : low.length ? "warn" : "");
  };
  el.place = () => {
    const on = lay.float && wide(), grid = el.closest(".te");
    el.classList.toggle("float", on);
    if (grid) grid.classList.toggle("alone", on);
    if (on) { name.tabIndex = 0; name.title = "Drag to move the preview (or use the arrow keys)"; } else { name.removeAttribute("tabindex"); name.title = ""; }
    pop.title = on ? "Put the preview back beside the settings" : "Float the preview over the settings"; pop.setAttribute("aria-label", pop.title); pop.setAttribute("aria-pressed", String(on));
    if (!on) { el.style.left = el.style.top = el.style.width = ""; return; }
    // the first time it goes where the settings leave room, over none of their controls when it fits there
    const first = lay.x < 0 || lay.y < 0;
    if (first && grid) lay.w = Math.round(Math.min(460, Math.max(300, innerWidth - grid.querySelector(".te-main").getBoundingClientRect().right - 40)));
    const w = Math.min(lay.w, innerWidth - 16);
    if (first) {
      lay.x = innerWidth - w - 24;
      const last = grid && grid.querySelector(".te-main > .ls-tabs > :last-child"), q = last && last.getBoundingClientRect();
      lay.y = q && q.right > lay.x ? Math.round(q.bottom) + 8 : 108; // (a narrow window has no room beside them: then under the tabs)
    }
    lay.x = Math.round(Math.min(Math.max(8, lay.x), innerWidth - w - 8)); lay.y = Math.round(Math.min(Math.max(8, lay.y), innerHeight - 80));
    el.style.left = lay.x + "px"; el.style.top = lay.y + "px"; el.style.width = w + "px"; el.style.setProperty("--te-y", lay.y + "px");
  };
  // the editor was just opened. A page (or a window) on its way in moves what floats in it along, so that waits until it stands.
  // The place kept from last time may lie over the name and the tabs now (in another window size, or it is from when the editor
  // was a window of its own): then it is found anew
  el.opened = async () => {
    if (!el.classList.contains("float")) return;
    const moves = [el.closest("dialog"), el.closest(".us-content")].flatMap((x) => (x ? x.getAnimations() : [])).filter((a) => a.effect && a.effect.getComputedTiming().endTime < 1000);
    if (moves.length) el.style.visibility = "hidden";
    await Promise.allSettled(moves.map((a) => a.finished));
    el.style.visibility = "";
    const r = el.getBoundingClientRect(), over = (x) => { const q = x.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; };
    if ([...el.closest(".te").querySelectorAll(".te-main > .fm-field, .te-main > .ls-tabs > *")].some(over)) { lay.x = lay.y = -1; el.place(); }
  };
  return el;
}
addEventListener("resize", () => { const pv = ED && ED.el && ED.el.isConnected && ED.el.querySelector(".te-pv"); if (pv) pv.place(); });
// the line between the settings and the preview: drag it (or use the arrow keys) to give either more room
function divider(grid) {
  const d = mkEl("div", { class: "te-div", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "Width of the settings (arrow keys)", "aria-valuemin": "25", "aria-valuemax": "75", title: "Drag to give the settings or the preview more room, double-click for the usual" });
  let v = 0;
  const set = (x, keep = false) => { v = Math.min(0.75, Math.max(0.25, x)); grid.style.setProperty("--te-l", v.toFixed(3) + "fr"); grid.style.setProperty("--te-r", (1 - v).toFixed(3) + "fr"); d.setAttribute("aria-valuenow", String(Math.round(v * 100))); if (keep) tedLaySave({ split: v }); };
  set(tedLay().split);
  d.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault(); d.focus();
    try { d.setPointerCapture(e.pointerId); } catch {}
    const r = grid.getBoundingClientRect();
    d.classList.add("on");
    d.onpointermove = (ev) => set((ev.clientX - r.left) / r.width);
    d.onpointerup = d.onpointercancel = () => { d.onpointermove = null; d.classList.remove("on"); set(v, true); };
  };
  d.onkeydown = (e) => { const x = { ArrowLeft: v - 0.03, ArrowRight: v + 0.03, Home: 0.25, End: 0.75 }[e.key]; if (x === undefined) return; e.preventDefault(); set(x, true); };
  d.ondblclick = () => set(0.55, true);
  return d;
}

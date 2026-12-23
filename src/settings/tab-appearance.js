import { $ } from "../core/constants.js";
import { colorFor, initials, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { EMOJI_PACKS, emojify, emojiGlyph } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import {
  fmBtn, fmBtns, fmColor, fmFacts, fmField, fmGroup, fmLive, fmNote, fmPick, fmPill, fmRow, fmSlider, fmSwitch,
} from "../kit/form.js";
import { lsEmpty, lsTabs } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { paintNs } from "../people/name-style.js";
import { applyTheme, msPers, setEmojiMine, setEmojiStyle, setTheme, themeName } from "./sound-theme.js";
import { fillText } from "../render/highlight.js";
import { fmtShort, fmtTime } from "../render/message.js";
import { prefs, savePrefs, setIconMode } from "./prefs.js";
import { US, usGo, usRenderSection } from "./page.js";
import { keptWhere } from "./tab-messages.js";
import { copyThemeCode, deleteTheme, openThemeEditor, usThemeEditor, usThemeSub } from "./theme-editor.js";

// ---------- Settings → Appearance: themes, the background, icons and emoji ----------
// --- the small Hive that shows a theme: on top of Appearance, Accessibility and Messages, and in the theme editor
// rich (Messages): with formatting, a name style and a message of one emoji, as those settings are now
function usPreview(rich = false) {
  const box = mkEl("div", { class: "log us-preview", "aria-label": "Preview of messages with these settings" });
  const other = S.emoji === "twitter" ? "apple" : "twitter"; // someone with another emoji style
  const t0 = new Date(Date.now() - 4 * 6e4);
  const msgs = [
    { n: "Maya", id: "maya", at: t0, t: rich ? "The **new frames** came in" : "Who checked the hives today? 🐝", es: other, ns: rich && { a: "#e0559a", b: "#7b6cf0", fx: "" } },
    { n: "Maya", id: "maya", at: new Date(t0.getTime() + 3e4), t: rich ? "🎉" : "The new frames came in 🎉", es: other, cont: true, big: rich && prefs.chat.jumbo },
    { n: S.name || "You", id: S.name || "you", at: new Date(), t: "On my way with the smoker 🍯🔥", mine: true },
  ];
  for (const m of msgs) {
    const gutter = mkEl("div", { class: "gutter" });
    const body = mkEl("div", { class: "body" });
    if (m.cont) gutter.append(mkEl("span", { class: "side-time", text: fmtShort(m.at) }));
    else {
      const av = mkEl("div", { class: "avatar", text: initials(m.n) }); av.style.background = colorFor(m.id); gutter.append(av);
      const who = mkEl("span", { class: "who", text: m.n });
      if (m.ns) paintNs(who, m.ns);
      body.append(mkEl("div", { class: "meta" }, who, mkEl("span", { class: "time", text: fmtTime(m.at) })));
    }
    const text = mkEl("div", { class: "text" + (m.big ? " jumbo" : "") });
    fillText(text, m.t, { md: !rich || prefs.chat.md });
    text.dataset.es = !S.emojiMine && m.es ? m.es : S.emoji;
    emojify(text, text.dataset.es, true); // (as in a message: a theme that paints its words leaves the emoji alone)
    body.append(text, mkEl("span", { class: "mb-time", text: fmtShort(m.at) })); // (message style: time at the end of a bubble)
    const row = mkEl("div", { class: "msg" + (m.cont ? " cont" : " first") + (m.mine ? " mine" : "") }, gutter, body);
    if (m.cont && box.lastElementChild) box.lastElementChild.classList.add("mb-nx");
    box.append(row);
  }
  return box;
}
// A small Hive (rail, channels, chat, composer) in token set t (theme.js) over background w (a
// prefs.bg, or null), with effects fx (theme.js normFx, or null) and message style ms (theme.js normMs,
// or null; pers: my own override, or null for the theme's own look), for the preview at the top and the
// theme editor. The messages are usPreview's (rich: with what Settings → Messages turns on and off).
export function usMini(t, w, fx = null, ms = null, pers = null, rich = false) {
  const box = mkEl("div", { class: "us-mini", "aria-hidden": "true" });
  HiveTheme.setVars(box, t);
  const main = mkEl("div", { class: "us-mini-main" });
  const css = w ? HiveTheme.wallCss(w) : "";
  HiveTheme.setFx(box, fx, t, HiveTheme.fxMoves(), !css); // your own background picture wins over the backdrop
  if (box.classList.contains("fx-move") && usMiniSeen) usMiniSeen.observe(box); // (its effects pause while out of view)
  const dim = css ? Math.max(w.dim, HiveTheme.dimFloor(HiveTheme.wallSamples(w), t)) : 0;
  HiveTheme.setMs(box, ms, t, fx, pers, dim ? HiveTheme.wallSamples(w).map((x) => HiveTheme.mix(x, t.bg, dim / 100)) : null, !css); // (message style)
  if (css) {
    const wall = mkEl("div", { class: "us-mini-wall" });
    wall.style.background = css;
    if (w.blur) wall.style.filter = `blur(${Math.ceil(w.blur / 2)}px)`; // the preview is about half size
    const shade = mkEl("div", { class: "us-mini-shade" });
    shade.style.opacity = Math.max(w.dim, HiveTheme.dimFloor(HiveTheme.wallSamples(w), t)) / 100;
    (w.all ? box : main).append(wall, shade);
    box.classList.add(w.all ? "wall-all" : "wall-chat");
    if (w.all) box.style.setProperty("--mini-op", w.op + "%");
  }
  main.append(mkEl("div", { class: "us-mini-head", text: "# hive-talk" }), usPreview(rich),
    mkEl("div", { class: "us-mini-cmp" }, mkEl("span", { text: "Message #hive-talk" }), mkEl("span", { class: "us-mini-send", ico: "send" })),
    // the chat's scrollbar (striped and faint: "only while scrolling")
    mkEl("div", { class: "us-mini-sb" + (t.scroll && t.scroll.show === "scrolling" ? " auto" : "") }, mkEl("i")));
  box.append(mkEl("div", { class: "us-mini-rail" }, mkEl("i", { class: "on" }), mkEl("i"), mkEl("i")),
    mkEl("div", { class: "us-mini-side" }, mkEl("b", { text: "The Apiary" }), ["general", "hive-talk", "honey"].map((n) => mkEl("span", { class: n === "hive-talk" ? "on" : "", text: "# " + n }))),
    main);
  return box;
}
// a preview with moving effects scrolled out of view (or closed) gets fx-off: style.css pauses it
const usMiniSeen = window.IntersectionObserver ? new IntersectionObserver((es) => {
  for (const e of es) { e.target.classList.toggle("fx-off", !e.isIntersecting); if (!e.target.isConnected) usMiniSeen.unobserve(e.target); }
}) : null;
// a theme card's swatch: background, a panel, two lines of text, the accent (and its effects, still)
function usThemeSwatch(t, fx = null) {
  const sw = mkEl("span", { class: "us-tsw", "aria-hidden": "true" }, mkEl("span", { class: "us-tsw-side" }),
    mkEl("span", { class: "us-tsw-body" }, mkEl("i", { class: "l1" }), mkEl("i", { class: "l2" }), mkEl("i", { class: "acc" })));
  HiveTheme.setVars(sw, t);
  HiveTheme.setFx(sw, fx, t, false);
  return sw;
}
// a preset's swatch never changes, and working out an effect theme's colours is most of what this page costs: made once
const usPresetSw = new Map();
export function usPresetSwatch(k) {
  if (!usPresetSw.has(k)) usPresetSw.set(k, usThemeSwatch(HiveTheme.presetTokens(k), HiveTheme.presetFx(k)));
  return usPresetSw.get(k).cloneNode(true);
}
// the swatch of any theme: a preset's, one of yours, or light and dark side by side for "My system"
export function themePic(id) {
  if (id === "system" || !HiveTheme.known(id, prefs.themes)) return mkEl("span", { class: "us-tsw-split" }, usPresetSwatch("light"), usPresetSwatch("dark"));
  if (!id.startsWith("c:")) return usPresetSwatch(id);
  const r = HiveTheme.resolve(id, prefs.themes);
  return usThemeSwatch(r.t, r.fx);
}
// how readable a theme is (theme.js checks): each pair of colours with its contrast, and what to aim for where that is too low
export const contrastFacts = (checks, tone = "warn") => fmFacts(checks.map(([label, r, min]) => ({ label, value: r >= min ? fmPill(`✓ ${r.toFixed(1)}:1`, "ok") : [mkEl("span", { class: "fm-hint" }, `aim for ${min}:1`), fmPill(`✕ ${r.toFixed(1)}:1`, tone)] })));
// the "✨ effects" badge on the card of a theme with effects; "cards" for one whose effects are only the lists as solid
// cards (the card themes, litecards: theme.js fxCardsOnly)
export const usFxBadge = (fx) => fx && mkEl("span", { class: "us-fx-badge" + (HiveTheme.fxCardsOnly(fx) ? " cards" : ""), text: HiveTheme.fxCardsOnly(fx) ? "cards" : "✨ effects", "aria-hidden": "true" });
const usThemeId = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
// a name not already used by another of your themes ("Ocean", "Ocean 2"...)
export function usThemeName(name, skipId = "") {
  const base = HiveTheme.cleanName(name) || "My theme", used = new Set(prefs.themes.filter((x) => x.id !== skipId).map((x) => x.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) { const n = HiveTheme.cleanName(base.slice(0, 26) + " " + i); if (!used.has(n.toLowerCase())) return n; }
}
// th: {id, name, c, scroll, fx, keep}; id "" adds a new one. Returns the saved id, or "" when the list is full.
export function saveCustomTheme(th) {
  const list = prefs.themes.slice(), i = th.id ? list.findIndex((x) => x.id === th.id) : -1;
  if (i < 0 && list.length >= HiveTheme.MAX_THEMES) return "";
  const id = i < 0 ? usThemeId() : th.id;
  // fx: the whole effects; keep: values kept while a switch is off (theme.js normThemes stores them as fx + fx2)
  const item = { id, name: usThemeName(th.name, id), c: th.c, scroll: HiveTheme.normScroll(th.scroll), fx: HiveTheme.normFx(th.fx), keep: th.keep || null,
    ms: HiveTheme.normMs(th.ms) }; // (message style)
  if (i < 0) list.push(item); else list[i] = item;
  prefs.themes = HiveTheme.normThemes(list);
  savePrefs();
  setTheme("c:" + id);
  return id;
}
export function deleteCustomTheme(id) {
  prefs.themes = prefs.themes.filter((x) => x.id !== id);
  savePrefs();
  if (S.theme === "c:" + id) setTheme("system"); else applyTheme();
}
// prefs.bg + patch; save: false while a slider is still moving (the change event saves)
function setWall(patch, save = true) {
  prefs.bg = HiveTheme.normWall({ ...prefs.bg, ...patch });
  if (save) savePrefs();
  applyTheme();
}
// a new theme that starts as the theme `as` looks (a preset, or one of yours: then it keeps its name, with a number)
export function themeNew(as) {
  const t = prefs.themes, mine = as.startsWith("c:");
  return { name: usThemeName(mine ? themeName(as) : "My theme"), c: HiveTheme.baseOf(as, t), scroll: HiveTheme.scrollOf(as, t), fx: HiveTheme.fxOf(as, t), ms: HiveTheme.msOf(as, t) };
}

// --- my own background picture: a file, or pasted
const WALL_ERRORS = {
  type: "That isn't a picture Hive can use: PNG, JPEG, WebP, GIF or AVIF.",
  read: "That picture couldn't be opened.",
  big: "That picture is too big, even made smaller.",
  full: `You have ${HiveTheme.MAX_IMGS} pictures already: remove one first.`,
  store: "This browser won't store pictures for Hive (a private window?).",
};
async function addWall(file) {
  let why = "";
  pictures = null;
  try { setWall({ k: "img", img: await HiveTheme.addImg(file) }); } catch (e) { why = WALL_ERRORS[e && e.message] || WALL_ERRORS.read; }
  if (US.tab === "appearance") usRenderSection({ keepScroll: true });
  toast(why || "Background set. The picture stays on this device.");
}
async function pasteWall() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((x) => x.startsWith("image/"));
      if (type) return addWall(new File([await item.getType(type)], "pasted", { type }));
    }
    return toast("There's no picture on the clipboard");
  } catch { return toast("Press Ctrl+V (⌘V on a Mac) here to paste a picture"); }
}
// Ctrl+V anywhere in Appearance: a picture becomes the background (and never reaches the composer), a theme's code opens
// the window that adds it
function apPaste(e) {
  if (US.tab !== "appearance" || US.sub || !e.clipboardData) return;
  const pic = [...e.clipboardData.files].find((x) => x.type.startsWith("image/")), code = e.clipboardData.getData("text/plain").trim();
  if (pic) addWall(pic);
  else if (/^hive-theme:/.test(code) && !e.target.matches("input, textarea")) addThemeCode(code);
  else return;
  e.preventDefault(); e.stopPropagation();
}

// --- the themes
const noTheme = "Your own themes show here. Start one from the theme you use now, or add one a friend shared.";
const SHOWS = { all: ["All", () => true], light: ["Light", (x) => !x.dark], dark: ["Dark", (x) => x.dark], cards: ["Cards", (x) => x.fx && HiveTheme.fxCardsOnly(x.fx)], effects: ["Effects", (x) => x.fx && !HiveTheme.fxCardsOnly(x.fx)], mine: ["Mine", (x) => x.own] };
let showing = "all"; // the ones to see, while Hive is open
// every theme as a card: {id, name, tip, pic, dark, fx, own}. Yours come first
function apThemes() {
  const one = (id, o) => { const r = HiveTheme.resolve(id, prefs.themes); return { id, name: r.name, pic: themePic(id), dark: r.t.dark, fx: r.fx, ...o }; };
  return [one("system", { tip: "Light or dark, following your device", fx: null }), ...prefs.themes.map((th) => one("c:" + th.id, { tip: "Your theme", own: th })),
    ...HiveTheme.PRESET_ORDER.filter((k) => k !== "system").map((k) => one(k, { tip: HiveTheme.PRESETS[k].desc || HiveTheme.PRESETS[k].name }))];
}
const themeMenu = (th) => [
  { label: "Edit", icon: "edit", run: () => openThemeEditor(th.id) },
  { label: "Make a copy", icon: "copy", run: () => openThemeEditor("", "c:" + th.id) },
  { label: "Share its code", hint: "A text a friend can add the theme with", icon: "link", run: () => copyThemeCode({ name: th.name, c: th.c, scroll: th.scroll, fx: HiveTheme.themeFx(th), ms: HiveTheme.themeMs(th) }) },
  "-", { label: "Delete…", icon: "trash", danger: true, run: async () => { if (await deleteTheme(th.id)) usRenderSection({ keepScroll: true }); } },
];
function themeCards(pick) {
  return fmLive((again) => {
    const all = apThemes(), list = all.filter(SHOWS[showing][1]);
    const grid = list.length ? fmPick({ look: "pics", size: [124, 58], label: "Theme", value: HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", set: (id) => { pick(id); },
      options: list.map((x) => ({ value: x.id, label: x.name, tip: x.tip, pic: x.pic, badge: x.fx ? (HiveTheme.fxCardsOnly(x.fx) ? "cards" : "effects") : null, menu: x.own && (() => themeMenu(x.own)) })) })
      : lsEmpty({ icon: "palette", title: "No themes of your own yet", text: noTheme, act: newTheme() });
    for (const r of grid.querySelectorAll('input[value^="c:"]')) r.dataset.sub = r.value.slice(2); // (back from the editor: the focus goes to that theme)
    return fmGroup({ title: "Theme", bare: true }, lsTabs({ look: "seg", cls: "ap-shows", label: "Which themes", on: showing, tabs: Object.entries(SHOWS).map(([id, [label]]) => ({ id, label })), set: (id) => { showing = id; again(); headAgain(); } }), grid);
  });
}
// a theme from a code: what it looks like before it is added. Its name and colours are someone else's: only ever text
function addThemeCode(code = "") {
  const show = mkEl("div", { class: "ap-code" });
  const look = () => {
    const v = f.value.trim(), th = HiveTheme.decode(v), fx = th && HiveTheme.normFx(th.fx);
    f.err(v && !th ? "That isn't a Hive theme code. Codes start with hive-theme: and hold only colours, effects, a message style and a name." : "");
    show.replaceChildren(...(th ? [usMini(HiveTheme.derive(th.c, null, th.scroll), null, fx, HiveTheme.normMs(th.ms)), mkEl("p", { class: "fm-p" }, mkEl("b", {}, th.name), " ", fx && fmPill(HiveTheme.fxCardsOnly(fx) ? "cards" : "effects"), " ", HiveTheme.msOn(HiveTheme.normMs(th.ms)) && fmPill("message style"))] : []));
    show.hidden = !th;
    w.ready(!!th, "Paste a theme code first");
  };
  const f = fmField({ label: "Theme code", value: code, placeholder: "hive-theme:…", max: 560, mono: true, spellcheck: false, input: look }); // codes: up to 535 characters (theme.js CODE_RE)
  const w = dialogBox({ id: "dlgThemeCode", title: "Add a theme", sub: "Paste the code a friend gave you.", icon: "palette", size: "md", body: [f, show], acts: [{ label: "Cancel", close: true }, { label: "Add and use", primary: true, run: () => {
    const th = HiveTheme.decode(f.value.trim()), id = th && saveCustomTheme({ id: "", name: th.name, c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms });
    if (!id) return f.err(`You have ${HiveTheme.MAX_THEMES} themes: delete one first.`);
    toast(`Theme "${themeName("c:" + id)}" added and in use`);
    if (US.tab === "appearance") usRenderSection({ keepScroll: true });
    return true;
  } }] });
  look();
}

// --- the background: everything to pick from in one grid, then how it sits behind the text
let pictures = null; // my own ones, as last read from this browser
function background(redraw, taken) {
  return fmLive((again) => {
    taken(again);
    const w = prefs.bg, t = HiveTheme.resolve(S.theme, prefs.themes).t, floor = HiveTheme.dimFloor(HiveTheme.wallSamples(w), t);
    const put = (patch, save = true) => { setWall(patch, save); redraw(); }, change = (patch) => { put(patch); again(); };
    const tile = (css) => { const x = mkEl("span", { class: "ap-tile" }); x.style.background = css; return x; };
    if (!pictures) HiveTheme.listImgs().then((l) => { pictures = l; again(); }, () => { pictures = []; });
    const file = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif", hidden: true, onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) addWall(f); } });
    const remove = async (id) => { await HiveTheme.delImg(id).catch(() => {}); pictures = null; if (prefs.bg.img === id) setWall({ k: "none", img: "" }); redraw(); again(); };
    const grid = fmPick({ look: "pics", size: [104, 58], label: "Background", value: w.k === "grad" ? "g:" + w.g : w.k === "img" ? "i:" + w.img : w.k,
      set: (v) => { change(v.startsWith("g:") ? { k: "grad", g: v.slice(2) } : v.startsWith("i:") ? { k: "img", img: v.slice(2) } : { k: v }); },
      options: [{ value: "none", label: "None", pic: tile("var(--bg)") }, { value: "solid", label: "One colour", pic: tile(w.c) }, ...Object.entries(HiveTheme.GRADS).map(([k, g]) => ({ value: "g:" + k, label: g.name, pic: tile(HiveTheme.gradCss(k)) })),
        ...(pictures || []).map((im, i) => ({ value: "i:" + im.id, label: `Picture ${i + 1}`, tip: im.w && im.h ? `${im.w} × ${im.h}` : null, pic: tile(`url("${im.url}") center / cover`), // (an object URL from theme.js)
          menu: () => [{ label: "Remove this picture", icon: "trash", danger: true, run: () => remove(im.id) }] }))] });
    const gone = w.k === "img" && pictures && !pictures.some((x) => x.id === w.img);
    return mkEl("div", { class: "fm-group" }, fmGroup({ title: "Background", desc: "Behind your messages, with a layer of the theme's own colour over it so text stays readable.", bare: true },
      grid, mkEl("div", { class: "ap-add" }, fmBtns(fmBtn({ label: "Add a picture…", icon: "image", run: () => file.click() }), fmBtn({ label: "Paste", icon: "copy", tip: "The picture on your clipboard (Ctrl+V works here too)", run: async () => { await pasteWall(); return false; } })), file,
        mkEl("p", { class: "fm-hint" }, HiveTheme.guest ? "Pictures stay in this tab only: they're gone when you close or reload it." : `Up to ${HiveTheme.MAX_IMGS} pictures. They stay on this device: never uploaded, never synced.`)),
      gone && fmNote({ text: "The picture you picked is on another device. Pictures stay where they were added, so nothing shows here." })),
    w.k !== "none" && fmGroup({ cls: "ap-wall" },
      w.k === "solid" && fmColor({ title: "Colour", value: w.c, hex: true, live: (c) => put({ c }, false), set: (c) => { change({ c }); } }),
      fmSwitch({ title: "Behind the whole app", desc: "The lists of channels and members let it show through too.", on: w.all, set: (on) => { change({ all: on }); },
        sub: w.all ? [fmSlider({ title: "Panel opacity", desc: "100%: the lists stay solid.", min: 60, max: 100, unit: "%", def: HiveTheme.WALL_DEFAULT.op, value: w.op, live: (v) => put({ op: v }, false), set: (v) => put({ op: v }) })] : [] }),
      fmSlider({ title: "Dim", desc: floor ? `At least ${floor}% with this theme and background, so text stays readable.` : "How much of the theme's own colour goes over it.", min: floor, max: 95, unit: "%", def: Math.max(HiveTheme.WALL_DEFAULT.dim, floor), value: Math.max(w.dim, floor), live: (v) => put({ dim: v }, false), set: (v) => put({ dim: v }) }),
      fmSlider({ title: "Blur", desc: "Softens a busy picture behind the text.", min: 0, max: 24, unit: "px", def: HiveTheme.WALL_DEFAULT.blur, value: w.blur, live: (v) => put({ blur: v }, false), set: (v) => put({ blur: v }) })));
  });
}

// --- the page. What is behind the cards goes with the theme: the dim it needs, which one can be edited
// the button that makes a theme stands beside the page's title, or in the middle of "Mine" while that is empty
const newTheme = () => { const b = fmBtn({ label: "New theme", icon: "plus", primary: true, tip: "Starts as the theme you use now", run: () => openThemeEditor() }); b.dataset.sub = "new"; return b; };
let headAgain = () => {};
export function usAppearanceTools() {
  return [fmLive((again) => { headAgain = again; return showing === "mine" && !prefs.themes.length ? mkEl("span", { hidden: true }) : newTheme(); })];
}
export function usAppearance(el, sub) {
  if (sub && usThemeSub(sub)) { usThemeEditor(el, sub); return; }
  const d = $("dlgUser"), pv = usPreviewBox();
  if (d && !d.dataset.wallPaste) { d.dataset.wallPaste = "1"; d.addEventListener("paste", apPaste); }
  let wall = () => {}, rows = () => {};
  el.append(pv.el, themeCards((id) => { setTheme(id); pv.redraw(); wall(); rows(); }));
  el.append(fmLive((again) => {
    rows = again;
    const own = prefs.themes.find((x) => S.theme === "c:" + x.id);
    return fmGroup({}, own ? fmRow({ title: "Edit this theme", icon: "edit", desc: `${own.name}: its colours, effects and how messages look.`, go: () => openThemeEditor(own.id) })
      : fmRow({ title: "Make your own from this theme", icon: "edit", desc: "Starts as the one you picked, then change what you like.", go: () => openThemeEditor() }),
    fmRow({ title: "Add a theme someone shared", icon: "link", desc: "Paste its code, and see it before you add it.", go: () => addThemeCode() }),
    fmRow({ title: "Theme effects", icon: "sparkle", desc: "Glow, gradients and movement of themes marked effects.", value: FX_NAMES[prefs.fx], go: () => usGo("accessibility", "Theme effects") }));
  }), background(pv.redraw, (f) => { wall = f; }));

  // the pictures of the other emoji styles come from a CDN: shown here only when Hive loads them anyway
  const web = S.emoji !== "native" || !S.emojiMine;
  const icons = (mode) => mkEl("span", { class: "ap-row" }, ["thread", "search", "pin", "bell", "gear", "attach", "smile", "lock"].map((n) => icon(n, { mode })));
  const emo = (k) => mkEl("span", { class: "ap-row emo", "data-es": k }, k === "native" || web ? ["😀", "🐝", "🍯", "🎉"].map((e) => emojiGlyph(e, k)) : icon("download", { mode: "hive" }));
  el.append(
    fmPick({ title: "UI icons", look: "pics", size: [300, 58], value: prefs.icons, set: (v) => { setIconMode(v); usRenderSection({ keepScroll: true }); },
      options: [{ value: "hive", label: "Hive icons", desc: "Simple lines, on every button and menu", pic: icons("hive") }, { value: "emoji", label: "Emoji", desc: "Drawn in your emoji style", pic: icons("emoji") }] }),
    fmPick({ title: "Emoji style", more: "The pictures of the iOS and Discord styles come from jsDelivr, a public file server. It sees your internet address and which emoji are loaded, never a message.", look: "pics", size: [200, 58], value: S.emoji, set: (k) => { setEmojiStyle(k); usRenderSection({ keepScroll: true }); },
      options: Object.entries(EMOJI_PACKS).map(([k, p]) => ({ value: k, label: k === "native" ? "Your device's" : p.label, desc: k === "native" ? "Whatever your system draws" : "The same on every device", pic: emo(k) })) }),
    fmGroup({}, fmSwitch({ title: "Use my emoji style for everyone's messages", desc: "Off: each message shows emoji in the style its sender picked, like Maya's in the preview.", on: S.emojiMine, set: (on) => { setEmojiMine(on); pv.redraw(); } })),
    fmGroup({ title: "More about how Hive looks", foot: keptWhere("your pictures") },
      fmRow({ title: "Messages", icon: "chat", desc: "Compact mode, bubbles and cards, the space between messages", go: () => usGo("messages") }),
      fmRow({ title: "Accessibility", icon: "access", desc: "Text size, animations and contrast", go: () => usGo("accessibility") }),
      fmRow({ title: "Menus", icon: "list", desc: "What is in the menus of messages, people and channels, and how big they are", go: () => usGo("menus") })));
}
// the small Hive on top of Appearance, Accessibility and Messages: {el, redraw}. It stays in view while the page scrolls under it
export function usPreviewBox(rich = false) {
  const pv = mkEl("div", { class: "us-preview-wrap" });
  // it shows what Hive shows: my own message style over the theme's, no effects while Theme effects is off
  const redraw = () => { const r = HiveTheme.resolve(S.theme, prefs.themes); pv.replaceChildren(usMini(r.t, prefs.bg, prefs.fx === "off" ? null : r.fx, r.ms, msPers(), rich)); };
  redraw();
  if (prefs.bg.k === "img" && prefs.bg.img) HiveTheme.loadImg(prefs.bg.img).then(() => { if (pv.isConnected) redraw(); });
  return { el: pv, redraw };
}
export const FX_NAMES = { full: "Full", calm: "Calm (no motion)", off: "Off" };
// "Lighter effects" (theme.js fxLite): your choice per device, off unless you turn it on. Also in first-time setup
export const FX_LITE_DESC = "For a slower computer: glass panels and see-through message bubbles get a tint instead of a live blur, and floating panels don't lean toward the mouse, so effect themes cost the graphics card much less. They look almost the same. Only this device.";

import { $ } from "../core/constants.js";
import { colorFor, initials, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { EMOJI_PACKS, emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../server/settings-dialog.js";
import { applyTheme, msPers, setEmojiMine, setEmojiStyle, setTheme, themeName } from "./sound-theme.js";
import { fmtShort, fmtTime } from "../render/message.js";
import { resetMenuSections, setMenusGrouped } from "../ui/grouped-menus.js";
import { prefs, savePrefs, setIconMode } from "./prefs.js";
import { setLook } from "./appearance.js";
import {
  US, usBtn, usGo, usH, usHr, usId, usP, usRadios, usRange, usRenderSection, usRow, usSelect, usSwitch,
} from "./page.js";
import { usFxStill } from "./effects-editor.js";
import { usMsTextRow, usThemeEditor } from "./message-style.js";
import { usWallBlock } from "../ui/channel-cards.js";
import { setChat } from "./chatbox.js";

// --- Appearance
function usPreview() {
  const box = mkEl("div", { class: "log us-preview", "aria-label": "Preview of messages with these settings" });
  const other = S.emoji === "twitter" ? "apple" : "twitter"; // someone with another emoji style
  const t0 = new Date(Date.now() - 4 * 6e4);
  const msgs = [
    { n: "Maya", id: "maya", at: t0, t: "Has anyone checked the hives today? 🐝", es: other },
    { n: "Maya", id: "maya", at: new Date(t0.getTime() + 3e4), t: "The new frames came in 🎉", es: other, cont: true },
    { n: S.name || "You", id: S.name || "you", at: new Date(), t: "On my way, bringing the smoker 🍯🔥", mine: true },
  ];
  for (const m of msgs) {
    const gutter = mkEl("div", { class: "gutter" });
    const body = mkEl("div", { class: "body" });
    if (m.cont) gutter.append(mkEl("span", { class: "side-time", text: fmtShort(m.at) }));
    else {
      const av = mkEl("div", { class: "avatar", text: initials(m.n) }); av.style.background = colorFor(m.id); gutter.append(av);
      body.append(mkEl("div", { class: "meta" }, mkEl("span", { class: "who", text: m.n }), mkEl("span", { class: "time", text: fmtTime(m.at) })));
    }
    const text = mkEl("div", { class: "text", text: m.t });
    text.dataset.es = !S.emojiMine && m.es ? m.es : S.emoji;
    emojify(text, text.dataset.es);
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
// theme editor. The messages are usPreview's.
export function usMini(t, w, fx = null, ms = null, pers = null) {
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
  main.append(mkEl("div", { class: "us-mini-head", text: "# hive-talk" }), usPreview(),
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
// the "✨ effects" badge on the card of a theme with effects; "cards" for one whose effects are only the lists as solid
// cards (the card themes, litecards: theme.js fxCardsOnly)
export const usFxBadge = (fx) => fx && mkEl("span", { class: "us-fx-badge" + (HiveTheme.fxCardsOnly(fx) ? " cards" : ""), text: HiveTheme.fxCardsOnly(fx) ? "cards" : "✨ effects", "aria-hidden": "true" });
const usThemeId = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
// a name not already used by another of your themes ("Ocean", "Ocean 2"...)
function usThemeName(name, skipId = "") {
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
export function setWall(patch, save = true) {
  prefs.bg = HiveTheme.normWall({ ...prefs.bg, ...patch });
  if (save) savePrefs();
  applyTheme();
}
// [value, label] for the theme pickers outside the settings page
export function themeChoices() {
  return [...HiveTheme.PRESET_ORDER.map((k) => [k, k === "system" ? "Match my system" : HiveTheme.PRESETS[k].name]),
    ...prefs.themes.map((x) => ["c:" + x.id, x.name + " (yours)"])];
}
const WALL_ERRORS = {
  type: "That isn't a picture Hive can use: PNG, JPEG, WebP, GIF or AVIF.",
  read: "That picture couldn't be opened.",
  big: "That picture is too big, even made smaller.",
  full: `You have ${HiveTheme.MAX_IMGS} pictures already: remove one first.`,
  store: "This browser won't store pictures for Hive (a private window?).",
};
export async function usAddWall(file) {
  try {
    const id = await HiveTheme.addImg(file);
    setWall({ k: "img", img: id });
    toast("Background set. The picture stays on this device.");
  } catch (e) { toast(WALL_ERRORS[e && e.message] || WALL_ERRORS.read); }
  if (US.tab === "appearance") usRenderSection({ keepScroll: true });
}
// Ctrl+V of a picture anywhere in Appearance makes it the background (and never reaches the composer)
function usWallPaste(e) {
  if (US.tab !== "appearance") return;
  const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => x.type.startsWith("image/"));
  if (!f) return;
  e.preventDefault(); e.stopPropagation();
  usAddWall(f);
}
export async function usPasteWall() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((x) => x.startsWith("image/"));
      if (type) return usAddWall(new File([await item.getType(type)], "pasted", { type }));
    }
    toast("There's no picture on the clipboard");
  } catch { toast("Press Ctrl+V (⌘V on a Mac) here to paste a picture"); }
}

export function usAppearance(el) {
  const d = $("dlgUser");
  if (d && !d.dataset.wallPaste) { d.dataset.wallPaste = "1"; d.addEventListener("paste", usWallPaste); }
  const curT = () => HiveTheme.resolve(S.theme, prefs.themes).t;
  const pv = mkEl("div", { class: "us-preview-wrap" });
  // the preview shows what the page shows: no effects while Effects is off
  const redraw = () => {
    const r = HiveTheme.resolve(S.theme, prefs.themes);
    pv.textContent = ""; pv.append(usMini(curT(), prefs.bg, prefs.fx === "off" ? null : r.fx, r.ms, msPers())); // with my own message style override (message style)
  };
  redraw();
  if (prefs.bg.k === "img" && prefs.bg.img) HiveTheme.loadImg(prefs.bg.img).then(() => { if (pv.isConnected) redraw(); });
  el.append(pv);
  const wallBox = mkEl("div", { class: "us-wall" });
  const ed = mkEl("div", { class: "us-ted", hidden: true });
  const pick = (id) => { setTheme(id); redraw(); usWallBlock(wallBox, redraw); };

  // theme cards: a radio group (arrow keys move between them)
  const cur = HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system";
  const name = usId();
  const grid = mkEl("div", { class: "us-tgrid" });
  const card = (id, label, title, sw, extra, fx) => {
    const rid = usId();
    const r = mkEl("input", { type: "radio", name, id: rid, value: id, class: "us-tcard-in" });
    r.checked = id === cur;
    r.onchange = () => { if (r.checked) pick(id); };
    grid.append(mkEl("div", { class: "us-tcard" + (id === cur ? " on" : "") + (extra ? " has-edit" : "") }, r,
      mkEl("label", { for: rid, title: fx ? title + (HiveTheme.fxCardsOnly(fx) ? " (lists as cards)" : " (with effects)") : title }, sw, mkEl("span", { class: "us-tcard-name", text: label })), usFxBadge(fx), extra));
  };
  for (const k of HiveTheme.PRESET_ORDER) {
    if (k === "system") card(k, "My system", "Match my system: light or dark, following your device", mkEl("span", { class: "us-tsw-split" }, usPresetSwatch("light"), usPresetSwatch("dark")));
    else { const p = HiveTheme.PRESETS[k], fx = HiveTheme.presetFx(k); card(k, p.name, p.desc || p.name, usPresetSwatch(k), null, fx); }
  }
  for (const th of prefs.themes) {
    const tfx = HiveTheme.themeFx(th);
    card("c:" + th.id, th.name, "Your theme", usThemeSwatch(HiveTheme.derive(th.c, null, th.scroll), tfx),
      mkEl("button", { type: "button", class: "icon-btn us-tcard-edit", title: "Edit " + th.name, "aria-label": "Edit " + th.name, ico: "edit", onclick: () => usThemeEditor(ed, th) }), tfx);
  }
  grid.append(mkEl("button", { type: "button", class: "us-tcard us-tnew", onclick: () => {
    if (prefs.themes.length >= HiveTheme.MAX_THEMES) return toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`);
    usThemeEditor(ed, { id: "", name: usThemeName("My theme"), c: HiveTheme.baseOf(S.theme, prefs.themes), scroll: HiveTheme.scrollOf(S.theme, prefs.themes), fx: HiveTheme.fxOf(S.theme, prefs.themes),
      ms: HiveTheme.msOf(S.theme, prefs.themes) });
  } }, mkEl("span", { class: "us-tnew-plus", "aria-hidden": "true", text: "+" }), mkEl("span", { class: "us-tcard-name", text: "New theme" })));
  const fs = mkEl("fieldset", { class: "us-radios" }, mkEl("legend", { class: "us-h", text: "Theme" }), grid);
  fs.addEventListener("change", () => { for (const c of grid.querySelectorAll(".us-tcard")) { const i = c.querySelector("input"); c.classList.toggle("on", !!(i && i.checked)); } });
  el.append(fs, ed);
  // (settings regroup) Theme effects moved to Accessibility, next to Animations; here a pointer with its value
  el.append(usRow({ title: "Theme effects", cls: "us-fx-mode",
    desc: `Glow, gradients and animations of themes marked ✨ effects, and the list cards of themes marked cards: ${US_FX[prefs.fx] || US_FX.full}. Set in Accessibility, next to Animations.`,
    ctl: usBtn("Accessibility…", () => usGo("accessibility", "Theme effects")) }));

  // import a shared theme
  const iid = usId();
  const code = mkEl("input", { id: iid, class: "us-input us-code-in", placeholder: "hive-theme:…", autocomplete: "off", spellcheck: false, maxLength: 560 }); // codes: up to 535 characters (theme.js CODE_RE: message style and cards, both lists' fine-tuning)
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" });
  el.append(mkEl("form", { class: "us-form us-import", onsubmit: (e) => {
    e.preventDefault();
    const th = HiveTheme.decode(code.value);
    if (!th) { err.textContent = "That isn't a Hive theme code. Codes start with hive-theme: and hold only colours, effects, a message style and a name."; err.hidden = false; return; }
    const id = saveCustomTheme({ id: "", name: th.name, c: th.c, scroll: th.scroll, fx: th.fx, ms: th.ms });
    if (!id) { err.textContent = `You have ${HiveTheme.MAX_THEMES} themes: delete one first.`; err.hidden = false; return; }
    toast(`Theme "${themeName("c:" + id)}" added`);
    usRenderSection({ keepScroll: true });
  } },
    mkEl("label", { class: "us-h", for: iid, text: "Add a theme someone shared" }),
    usP("Paste a theme code. Make your own with New theme, then Copy code to share it."),
    mkEl("div", { class: "us-cs-row" }, code, mkEl("button", { type: "submit", text: "Add" })), err));

  el.append(usHr(), wallBox);
  usWallBlock(wallBox, redraw);
  // (settings regroup) Message display moved: Compact mode and spacing → Messages; Chat font size and Animations → Accessibility
  // right-click menus in sections (grouped menus)
  const gid = usId();
  el.append(usHr(), usH("Menus"), usP("How right-click menus are laid out."),
    usRow({ title: "Group long menus", id: gid, desc: "Long right-click menus (channel, category, message, member, server, DM, friend, plugin) get sections you open and close: Actions, Notifications, Organise, Edit & settings, Copy & share, Plugins, and Danger zone last. Each kind of menu remembers which sections you left open. Short menus stay as they are.",
      ctl: usSwitch(gid, prefs.menus.grouped, (on) => { setMenusGrouped(on); usRenderSection({ keepScroll: true }); }) }));
  if (prefs.menus.grouped && Object.keys(prefs.menus.open).length) el.append(mkEl("div", { class: "us-btns" }, usBtn("Reset open sections", () => { resetMenuSections(); usRenderSection({ keepScroll: true }); toast("Menus open their usual sections again"); })));
  el.append(usHr(), usH("Icons and emoji"), usP("The icons on Hive's buttons and how emoji are drawn."));
  // UI icons: Hive's own, or the emoji Hive had before (in the emoji style below)
  const icoRow = (mode) => mkEl("span", { class: "us-ico-row", "aria-hidden": "true" }, ["thread", "search", "pin", "bell", "gear", "attach", "smile", "lock"].map((n) => icon(n, { mode })));
  el.append(usRadios("UI icons", [["hive", "Hive icons", "Simple line icons for buttons and menus", icoRow("hive")], ["emoji", "Emoji", "Emoji instead, drawn in your emoji style below", icoRow("emoji")]],
    prefs.icons, (v) => { setIconMode(v); usRenderSection({ keepScroll: true }); }, "us-ico-pick"));
  el.append(usRadios("Emoji style", Object.entries(EMOJI_PACKS).map(([k, p]) => [k, p.label, k === "native" ? "Whatever your device draws" : "Loaded from a CDN, the same on every device"]),
    S.emoji, (k) => { setEmojiStyle(k); redraw(); }));
  const eid = usId();
  el.append(usRow({ title: "Use my emoji style for everyone's messages", id: eid, desc: "Off: each message shows emoji in the style its sender picked (like Maya's in the preview).",
    ctl: usSwitch(eid, S.emojiMine, (on) => { setEmojiMine(on); redraw(); }) }));
  el.append(usHr(), usP("Compact mode and the space between messages are in Messages; text size, animations and theme effects in Accessibility.", "us-desc us-note"));
}
// the mini Hive at the top of Appearance, Accessibility and Messages: {el, redraw}
export function usPreviewBox() {
  const pv = mkEl("div", { class: "us-preview-wrap" });
  // the preview shows what the page shows: no effects while Effects is off
  const redraw = () => { const r = HiveTheme.resolve(S.theme, prefs.themes); pv.textContent = ""; pv.append(usMini(r.t, prefs.bg, prefs.fx === "off" ? null : r.fx, r.ms, msPers())); }; // with my message style override (message style)
  redraw();
  if (prefs.bg.k === "img" && prefs.bg.img) HiveTheme.loadImg(prefs.bg.img).then(() => { if (pv.isConnected) redraw(); });
  return { el: pv, redraw };
}
const US_FX = { full: "Full", calm: "Calm (no motion)", off: "Off" };

// "Lighter effects" (theme.js fxLite): your choice per device, off unless you turn it on. Also in first-time setup.
export const FX_LITE_DESC = "For a slower computer: glass panels and see-through message bubbles get a tint instead of a live blur, and floating panels don't lean toward the mouse, so effect themes cost the graphics card much less. They look almost the same. Only this device.";
function usFxLiteRow() {
  const id = usId();
  return usRow({ title: "Lighter effects", id, desc: FX_LITE_DESC,
    ctl: usSwitch(id, HiveTheme.fxLite(), (on) => { HiveTheme.setFxLite(on); toast(on ? "Lighter effects on (this device)" : "Lighter effects off"); }) });
}
// --- Accessibility (settings regroup): motion, effects, text size and contrast, gathered from Appearance and Chat box.
// The same setters and keys as before: prefs.look.motion / .font (setLook), prefs.fx, prefs.chat.font (setChat).
export function usAccessibility(el) {
  const pv = usPreviewBox();
  el.append(pv.el);
  const mid = usId(), fxid = usId();
  el.append(usH("Motion and effects"), usP("Less movement on screen: for motion sensitivity, focus, or a slow device."),
    usRow({ title: "Animations", id: mid, desc: "\"Match my system\" follows your device's reduced-motion setting. Reduce motion also stops theme effects from moving.",
      ctl: usSelect(mid, [["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], prefs.look.motion, (v) => { setLook("motion", v); usRenderSection({ keepScroll: true }); }) }),
    usRow({ title: "Theme effects", id: fxid, cls: "us-fx-mode",
      desc: "Glow, gradients and slow animations of themes marked ✨ effects, and the list cards of themes marked cards. Calm keeps the colours, glow and cards but nothing moves; Off shows their plain colours and lists." + usFxStill(),
      ctl: usSelect(fxid, Object.entries(US_FX), prefs.fx, (v) => { prefs.fx = v; savePrefs(); applyTheme(); usRenderSection({ keepScroll: true }); }) }),
    usFxLiteRow());
  const fid = usId(), bid = usId(), c = prefs.chat;
  el.append(usHr(), usH("Text size"), usP("Bigger or smaller message text. The rest of Hive follows your browser's zoom (Ctrl + and Ctrl −)."),
    usRow({ title: "Message text size", id: fid, desc: "The text of messages in every channel and DM.", ctl: usRange(fid, 12, 20, prefs.look.font, "px", (v) => { setLook("font", v); pv.redraw(); }) }),
    usMsTextRow(pv.redraw), // (message style)
    usRow({ title: "Text size in the message box", id: bid, desc: "What you type. \"Like messages\" follows Message text size.",
      ctl: usSelect(bid, [["0", "Like messages"], ...[13, 14, 15, 16, 18, 20, 22].map((n) => [String(n), n + " px"])], String(c.font), (v) => setChat("font", Number(v))) }));
  // contrast: the two high-contrast themes, one click away (setTheme, like the theme cards)
  const hc = mkEl("div", { class: "us-btns us-hc" });
  for (const id of ["contrast", "fxvolt"]) {
    if (!HiveTheme.known(id, prefs.themes)) continue;
    const on = S.theme === id;
    hc.append(usBtn((on ? "✓ " : "") + themeName(id), () => { setTheme(id); usRenderSection({ keepScroll: true }); toast("Theme: " + themeName(id)); }, on ? "primary" : ""));
  }
  el.append(usHr(), usH("Contrast"), usP("Strong contrast between text and background."),
    usRow({ title: "High contrast themes", desc: "White on black with a bright accent. Electric Drone adds ✨ effects (Theme effects above can calm or turn them off). Pick any other theme again in Appearance.", ctl: hc }),
    usP("With Windows high contrast (forced colours) on, Hive uses your system colours and switches theme effects and motion off by itself. A busy background picture can be dimmed and blurred in Appearance → Background.", "us-desc us-note"));
  el.append(usHr(), usH("Keyboard"), usP("Everything in Hive works with the keyboard. Ctrl+/ shows the shortcuts anywhere; Ctrl+K jumps to a channel or person."),
    mkEl("div", { class: "us-btns" }, usBtn("Keybinds", () => usGo("keybinds"))));
}

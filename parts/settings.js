// Hive, lazy part "settings": the settings pages.
// Code moved from app.js as it was; app.js loads this file the first time it is needed (hiveLoad, app.js
// "lazy parts"). The names in H come from app.js (partScope there); what the part returns, app.js calls through its
// stubs. Check after a change: node tools/parts.test.mjs (it also updates the id below with --fix).
hivePart("settings", "ae3e9d6da6", (H) => {
"use strict";
const {
  $, account, AI_PROVIDERS, aiConf, aiSave, ALERT_COOLDOWN, applySynced, applyTheme, askNotify, CB_ED, CB_SLOTS,
  CB_SW, CBD, cbDragWire, cbLay, cbLayMove, cbName, cbSlotEls, CEMO_ONE, cemoGlyph, cemoTok, clean, colorFor,
  confirmBox, copy, CS_EMOJI, CS_EXPIRY, csUntil, cur, customLine, dmList, dmTitle, EMOJI_PACKS, emojify,
  emojiGlyph, emojiNames, fmtShort, fmtTime, fmtWhen, FX_LITE_DESC, GUEST, guestWipe, icon, idVault, initials,
  installApp, isInstalledApp, LEVELS, mdPreview, mkEl, msPers, oneEmoji, openEmojiPicker, openMenu, plGallery,
  plPermsFlow, plReg, prefs, PREFS_KEY, previewSound, profileEditor, pvOn, qrForget, QUICK, quickRow, railOrder,
  RECEIPTS, receiptsMode, resetLook, resetMenuSections, S, saveBar, savePrefs, serverLevel, setChat, setClock,
  setCustom, setDefaultLevel, setEmojiMine, setEmojiStyle, setIconMode, setKeywords, setLevel, setLook,
  setMenusGrouped, setPv, setQr, setSoundName, setSoundOn, setSoundVol, setStatus, setTheme, settingsSync,
  shortcutTable, signOut, soundPref, SOUNDS, STATUSES, store, themeName, toast, togglePreview, uploadSound, US,
  usBtn, usFxBadge, usFxStill, usGo, usGreentext, usH, usHr, usId, usMsBubbleRows, usMsTextRow, usP, usPill,
  usRadios, usRange, usRenderSection, usRow, usSelect, usSocialPrivacy, usSwitch, usThemeSwatch,
} = H;

// --- Profile: the Edit profile form itself, inline
function usProfile(el) {
  const s = cur() || railOrder().map((id) => S.servers.get(id)).find((x) => x && x.g) || null;
  el.append(usP("Everyone in your servers sees your profile, encrypted like your messages. Your name, pronouns, about me, picture and banner are the same everywhere; a nickname and picture can also be set for one server."));
  const ed = profileEditor({ srv: s, pickServer: true, cancelText: "Reset", onSaved: () => usRenderSection({ keepScroll: true }), onCancel: () => usRenderSection({ keepScroll: true }) });
  el.append(mkEl("div", { class: "us-profile" }, ed.el));
}

// --- Privacy & Safety
function usPrivacy(el) {
  usSocialPrivacy(el); // friends and direct messages
  el.append(usH("Who sees what"),
    mkEl("ul", { class: "us-list" },
      mkEl("li", { text: "Your name, profile, status and messages are encrypted in your browser. Only people with a server's invite link can read them; the database only stores ciphertext and hashes." }),
      mkEl("li", { text: "Your Hive account (if you make one) never sees your password or recovery code, only a stretched form of them." })));
  const inv = usId();
  el.append(usRow({ title: "Appear offline (Invisible)", id: inv,
    desc: "You show as offline to everyone, but can still read and send. Same as picking Invisible under Status.",
    ctl: usSwitch(inv, prefs.status === "invisible", (on) => { setStatus(on ? "invisible" : "online"); }) }));
  el.append(usHr(), usH("Read receipts"),
    usP(`Set per server by people who can manage it (Server settings → Privacy → Read receipts). "${RECEIPTS.delivered}": others only see that a message reached someone. "${RECEIPTS.read}": your app also tells the sender when you've read it. In a server with view-once mode on, your app always tells everyone what you've seen (that's how messages know when to disappear).`));
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  else el.append(mkEl("ul", { class: "us-kv" }, servers.map((s) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: s.name }), usPill(RECEIPTS[receiptsMode(s)] + (s.vo ? " · view-once" : ""), receiptsMode(s) === "read" ? "warn" : "")))));
  const plain = [];
  for (const s of servers) for (const c of s.channels.values()) if (c.plain) plain.push(`🔓 #${c.name} in ${s.name}`);
  el.append(usHr(), usH("Channels that aren't encrypted"),
    usP("Channels marked with an open lock are stored as plain text so tools like Claude can read and post there with the site's public key. Anyone who has that key can read them, so don't put secrets there."),
    plain.length ? mkEl("ul", { class: "us-list" }, plain.slice(0, 30).map((t) => mkEl("li", { text: t }))) : usP("None in your servers.", "us-desc us-empty"));
  // (settings regroup) Danger zone → Clear local data moved to Devices & Data
}
// all of this person's hive-* keys (store keys; the demo's shared "database" excluded)
function usLocalKeys() { return store.keys("hive-"); }
async function usClearLocal() {
  const synced = !!(account.token && idVault.key);
  const ok = await confirmBox({
    title: "Clear local data?",
    text: (synced ? "You're signed in with sync on: sign in again afterwards to get your identity, servers and settings back. "
      : "You're not syncing with a Hive account, so your identity is gone for good and you'll need the invite links to get back into your servers. ")
      + (account.token ? "This signs you out and reloads the page." : "The page reloads afterwards."),
    ok: "Clear and reload",
  });
  if (!ok) return;
  if (account.token) { try { await signOut(); } catch (e) { console.error(e); } }
  if (GUEST) return guestWipe(); // a guest's data is all in this tab: same as leaving guest mode
  await HiveTheme.dropAllImgs(); // background images (IndexedDB)
  for (const k of usLocalKeys()) store.del(k);
  try { sessionStorage.clear(); } catch {}
  location.reload();
}

// --- Devices & Data
function usData(el) {
  const bytes = usLocalKeys().reduce((n, k) => n + k.length + (store.get(k) || "").length, 0);
  el.append(usH("This device"),
    usRow({ title: "Identity", desc: account.token && idVault.key ? "Kept in this browser and, encrypted, in your Hive account." : GUEST ? "Kept only in this tab: closing it ends this guest. A Hive account keeps it." : "Kept only in this browser. A Hive account keeps it safe on your other devices too.", ctl: usPill(account.token && idVault.key ? "Synced" : GUEST ? "This tab" : "This browser", account.token && idVault.key ? "ok" : "") }),
    usRow({ title: "Servers", desc: account.token && idVault.key ? "Your server list syncs with your account." : "Your server list is kept in this browser.", ctl: mkEl("span", { class: "us-value", text: String(S.servers.size) }) }),
    usRow({ title: "Storage used", desc: "What Hive keeps in this browser for you (messages are not stored here, they're read from the database).", ctl: mkEl("span", { class: "us-value", text: (bytes * 2 / 1024).toFixed(bytes > 5000 ? 0 : 1) + " KB" }) }));
  if (!isInstalledApp()) el.append(usRow({ title: "Install Hive as an app", desc: "Its own window and icon, and notifications on more phones. Also the button at the bottom of the server list.", ctl: usBtn("Install…", installApp, "primary") }));
  const file = mkEl("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usImport(f); } });
  el.append(usHr(), usH("Export and import settings"),
    usP("A JSON file with your settings: theme, emoji, sounds, status, notification levels, keywords, appearance and folders. No keys, no invite links."),
    mkEl("div", { class: "us-btns" }, usBtn("Export settings", usExport), usBtn("Import settings…", () => file.click()), file));
  // (settings regroup) was at the bottom of Privacy & Safety
  el.append(usHr(), usH("Danger zone"),
    usRow({ title: "Clear local data", cls: "us-danger-row",
      desc: "Removes everything Hive keeps in this browser for you: identity key, server list, settings, drafts, saved messages, your own sound and background pictures. Other people and your other devices are not affected.",
      ctl: usBtn("Clear local data…", usClearLocal, "us-danger") }));
}
function usSettingsFile() {
  return { kind: "hive-settings", ...settingsSync.snapshot(), sound: S.sound, soundName: soundPref.name === "custom" ? undefined : soundPref.name, soundVol: soundPref.vol };
}
function usExport() {
  const blob = new Blob([JSON.stringify(usSettingsFile(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = mkEl("a", { href: url, download: `hive-settings-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast("Settings exported");
}
async function usImport(f) {
  let v = null;
  try { if (f.size < 300000) v = JSON.parse(await f.text()); } catch {}
  if (!v || typeof v !== "object" || v.v !== 1 || (v.kind && v.kind !== "hive-settings")) return toast("That isn't a Hive settings file");
  applySynced(v); // the same path as settings loaded from the account
  if (SOUNDS[v.soundName] && v.soundName !== "custom") store.set("hive-sound-name", v.soundName);
  if (typeof v.soundVol === "number" && v.soundVol >= 0 && v.soundVol <= 1) store.set("hive-sound-vol", String(v.soundVol));
  settingsSync.touch(); // and on to the account, when signed in
  toast("Settings imported");
  usRenderSection({ keepScroll: true });
}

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
function usMini(t, w, fx = null, ms = null, pers = null) {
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

const usThemeId = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
// a name not already used by another of your themes ("Ocean", "Ocean 2"...)
function usThemeName(name, skipId = "") {
  const base = HiveTheme.cleanName(name) || "My theme", used = new Set(prefs.themes.filter((x) => x.id !== skipId).map((x) => x.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) { const n = HiveTheme.cleanName(base.slice(0, 26) + " " + i); if (!used.has(n.toLowerCase())) return n; }
}
// th: {id, name, c, scroll, fx, keep}; id "" adds a new one. Returns the saved id, or "" when the list is full.
function saveCustomTheme(th) {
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
function deleteCustomTheme(id) {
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

const WALL_ERRORS = {
  type: "That isn't a picture Hive can use: PNG, JPEG, WebP, GIF or AVIF.",
  read: "That picture couldn't be opened.",
  big: "That picture is too big, even made smaller.",
  full: `You have ${HiveTheme.MAX_IMGS} pictures already: remove one first.`,
  store: "This browser won't store pictures for Hive (a private window?).",
};
async function usAddWall(file) {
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
async function usPasteWall() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((x) => x.startsWith("image/"));
      if (type) return usAddWall(new File([await item.getType(type)], "pasted", { type }));
    }
    toast("There's no picture on the clipboard");
  } catch { toast("Press Ctrl+V (⌘V on a Mac) here to paste a picture"); }
}

function usAppearance(el) {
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
  const ed = mkEl("div", { class: "us-card us-ted", hidden: true });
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
    if (k === "system") card(k, "Match my system", "Light or dark, following your device", mkEl("span", { class: "us-tsw-split" }, usThemeSwatch(HiveTheme.presetTokens("light")), usThemeSwatch(HiveTheme.presetTokens("dark"))));
    else { const p = HiveTheme.PRESETS[k], fx = HiveTheme.presetFx(k); card(k, p.name, p.desc || p.name, usThemeSwatch(HiveTheme.presetTokens(k), fx), null, fx); }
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
    mkEl("label", { class: "us-row-title", for: iid, text: "Add a theme someone shared" }),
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
function usPreviewBox() {
  const pv = mkEl("div", { class: "us-preview-wrap" });
  // the preview shows what the page shows: no effects while Effects is off
  const redraw = () => { const r = HiveTheme.resolve(S.theme, prefs.themes); pv.textContent = ""; pv.append(usMini(r.t, prefs.bg, prefs.fx === "off" ? null : r.fx, r.ms, msPers())); }; // with my message style override (message style)
  redraw();
  if (prefs.bg.k === "img" && prefs.bg.img) HiveTheme.loadImg(prefs.bg.img).then(() => { if (pv.isConnected) redraw(); });
  return { el: pv, redraw };
}
const US_FX = { full: "Full", calm: "Calm (no motion)", off: "Off" };


function usFxLiteRow() {
  const id = usId();
  return usRow({ title: "Lighter effects", id, desc: FX_LITE_DESC,
    ctl: usSwitch(id, HiveTheme.fxLite(), (on) => { HiveTheme.setFxLite(on); toast(on ? "Lighter effects on (this device)" : "Lighter effects off"); }) });
}
// --- Accessibility (settings regroup): motion, effects, text size and contrast, gathered from Appearance and Chat box.
// The same setters and keys as before: prefs.look.motion / .font (setLook), prefs.fx, prefs.chat.font (setChat).
function usAccessibility(el) {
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
  const hc = mkEl("div", { class: "us-btns" });
  for (const id of ["contrast", "fxvolt"]) {
    if (!HiveTheme.known(id, prefs.themes)) continue;
    const on = S.theme === id;
    hc.append(usBtn((on ? "✓ " : "") + themeName(id), () => { setTheme(id); usRenderSection({ keepScroll: true }); toast("Theme: " + themeName(id)); }, on ? "primary" : ""));
  }
  el.append(usHr(), usH("Contrast"), usP("Strong contrast between text and background."),
    usRow({ title: "High contrast themes", desc: "White on black with a bright accent. Electric Drone adds ✨ effects (Theme effects above can calm or turn them off). Pick any other theme again in Appearance." }), hc,
    usP("With Windows high contrast (forced colours) on, Hive uses your system colours and switches theme effects and motion off by itself. A busy background picture can be dimmed and blurred in Appearance → Background.", "us-desc us-note"));
  el.append(usHr(), usH("Keyboard"), usP("Everything in Hive works with the keyboard. Ctrl+/ shows the shortcuts anywhere; Ctrl+K jumps to a channel or person."),
    mkEl("div", { class: "us-btns" }, usBtn("Keybinds", () => usGo("keybinds"))));
}

// --- Messages (settings regroup): how messages look for me. Compact mode and spacing came from Appearance, the rest
// from Chat box ("Messages, for you" and Greentext); same keys (prefs.look, prefs.chat) and setters as before.
// (quick reactions) Settings → Messages → Quick reactions: which six emoji a message's menu offers (prefs.qr), and in
// "My own picks" the six slots: a click opens the emoji picker for that slot (a pick already in another slot swaps
// with it), a drag (mouse or finger, sideways) or Alt+← / Alt+→ moves a slot, ← / → go to the next one.
let usQrDragAt = 0; // when a drag ended: the click that follows it doesn't open the picker
function usQuickReact(el) {
  const q = prefs.qr, sel = usId(), hint = usId();
  const nameOf = (e) => (cemoTok(e) ? ":" + CEMO_ONE.exec(e)[1] + ":" : emojiNames.get(e) || e);
  const glyph = (e) => cemoGlyph(e) || emojiGlyph(e, S.emoji, true);
  const again = (focus = -1) => {
    usRenderSection({ keepScroll: true });
    const d = $("dlgUser"), b = focus >= 0 && d && d.querySelector(`.us-qr-slot[data-i="${focus}"]`);
    if (b) b.focus({ preventScroll: true });
  };
  const modeDesc = {
    hive: QUICK.join(" ") + ", the same for everyone.",
    used: "The six you react with most, counted on this device.",
    mine: "Six you choose and order yourself.",
  }[q.mode];
  const pick = usSelect(sel, [["hive", "Hive's default"], ["used", "My most used"], ["mine", "My own picks"]], q.mode, (v) => {
    setQr({ mode: v });
    again();
    const d = $("dlgUser"), s2 = d && d.querySelector("select[data-qr]"); // (a new id after the redraw)
    if (s2) s2.focus({ preventScroll: true });
  });
  pick.dataset.qr = "mode";
  el.append(usHr(), usH("Quick reactions"),
    usP("The six emoji at the top of a message's menu: right-click a message, long-press it on a phone, or click its ⋯ button. The … after them opens all emoji."),
    usRow({ title: "Emoji to offer", id: sel, desc: modeDesc, ctl: pick }));
  let slots;
  if (q.mode !== "mine") {
    // what the menu shows right now (here: for the open server or DM)
    slots = mkEl("div", { class: "us-qr", role: "img", "aria-label": "Right now: " + quickRow().map(nameOf).join(", ") });
    for (const e of quickRow()) slots.append(mkEl("span", { class: "us-qr-slot", "aria-hidden": "true" }, glyph(e)));
    el.append(usRow({ title: "Right now", cls: "us-qr-row", ctl: slots,
      desc: q.mode === "used" ? "Counted from the reactions you add on this device only (not synced with your account). Older ones slowly count less, so the row follows what you use now. Until you have used six, Hive's defaults fill the rest." : "" }));
    if (q.mode === "used") el.append(usRow({ title: "Start counting again", desc: "Forgets what was counted on this device. The row goes back to Hive's default until you react again.",
      ctl: usBtn("Forget", () => { qrForget(); again(); toast("Reaction counts forgotten on this device"); }) }));
    return;
  }
  const move = (i, j) => {
    if (j < 0 || j > 5 || i === j) return false;
    const p = prefs.qr.picks.slice(), [x] = p.splice(i, 1);
    p.splice(j, 0, x);
    setQr({ picks: p });
    return true;
  };
  const choose = (i, b) => {
    const r = b.getBoundingClientRect();
    openEmojiPicker(r.left, r.bottom + 4, { title: `Quick reaction ${i + 1}`, pick: (e) => {
      const p = prefs.qr.picks.slice(), at = p.indexOf(e);
      if (at >= 0) p[at] = p[i]; // already in the row: the two swap
      p[i] = e;
      setQr({ picks: p });
      again(i);
    } });
  };
  slots = mkEl("div", { class: "us-qr edit", role: "group", "aria-label": "Your quick reactions" });
  q.picks.forEach((e, i) => {
    const b = mkEl("button", { type: "button", class: "us-qr-slot", "data-i": String(i), "aria-label": `Quick reaction ${i + 1} of 6: ${nameOf(e)}`,
      "aria-describedby": hint, title: nameOf(e) + ": click to change, drag to move" }, glyph(e));
    b.onclick = () => { if (Date.now() - usQrDragAt < 400) return; choose(i, b); };
    b.onkeydown = (ev) => {
      const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[ev.key];
      if (ev.key === "Home" || ev.key === "End") { ev.preventDefault(); slots.children[ev.key === "Home" ? 0 : 5].focus(); return; }
      if (!d || ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault();
      if (ev.altKey) { if (move(i, i + d)) again(i + d); }
      else if (slots.children[i + d]) slots.children[i + d].focus();
    };
    slots.append(b);
  });
  // drag to reorder: pointer events, so a finger works too (touch-action: pan-y in style.css keeps the page scrolling)
  let drag = null;
  const slotAt = (x, y) => { const h = document.elementFromPoint(x, y); return h && h.closest ? h.closest(".us-qr.edit .us-qr-slot") : null; };
  const stop = () => { if (!drag) return; drag.b.classList.remove("lift"); slots.classList.remove("dragging"); for (const x of slots.children) x.classList.remove("drop"); drag = null; };
  slots.onpointerdown = (ev) => {
    const b = ev.target.closest(".us-qr-slot");
    if (b && ev.button === 0) drag = { i: +b.dataset.i, b, x: ev.clientX, y: ev.clientY, id: ev.pointerId, on: false, over: null };
  };
  slots.onpointermove = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    if (!drag.on) {
      if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 6) return;
      drag.on = true;
      try { drag.b.setPointerCapture(ev.pointerId); } catch {}
      drag.b.classList.add("lift"); slots.classList.add("dragging");
    }
    const over = slotAt(ev.clientX, ev.clientY);
    drag.over = over && over !== drag.b && over.parentElement === slots ? over : null;
    for (const x of slots.children) x.classList.toggle("drop", x === drag.over);
  };
  slots.onpointerup = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag, over = d.over; // the slot that's lit up: where it lands
    stop();
    if (!d.on) return;
    usQrDragAt = Date.now();
    if (over && move(d.i, +over.dataset.i)) again(+over.dataset.i);
  };
  slots.onpointercancel = stop;
  slots.ondragstart = (ev) => ev.preventDefault(); // (the emoji pictures: no browser drag of the image)
  el.append(
    usRow({ title: "Your six", cls: "us-qr-row", ctl: slots,
      desc: "Click one to change it (any emoji, in your skin tone, or this server's own; one that's already in the row swaps places). Drag to move one, or press Alt + ← / → on it. A server's own emoji shows only in that server; elsewhere one of Hive's defaults takes its place." }),
    usRow({ title: "Reset my picks", desc: "Back to " + QUICK.join(" ") + ".", ctl: usBtn("Reset", () => { setQr({ picks: QUICK.slice() }); again(); toast("Quick reactions reset"); }) }),
    // read with each slot (after the rows: something between them would split their rounded group)
    mkEl("p", { id: hint, class: "us-desc", hidden: true, text: "Enter opens the emoji picker for it; Alt and the arrow keys move it." }));
}
function usMessages(el) {
  const pv = usPreviewBox();
  el.append(pv.el);
  const c = prefs.chat;
  const sw = (key, title, desc, redraw = false) => { const id = usId(); return usRow({ title, desc, id, ctl: usSwitch(id, c[key], (on) => setChat(key, on, redraw)) }); };
  const cid = usId(), sid = usId();
  el.append(usH("Layout"), usP("How tightly messages sit together."),
    usRow({ title: "Compact mode", id: cid, desc: "No avatars, tighter rows: more messages on screen.", ctl: usSwitch(cid, prefs.look.compact, (on) => { setLook("compact", on); pv.redraw(); }) }),
    ...usMsBubbleRows(pv.redraw), // (message style)
    usRow({ title: "Space between message groups", id: sid, desc: "Extra room above each new sender.", ctl: usRange(sid, 0, 24, prefs.look.spacing, "px", (v) => setLook("spacing", v)) }));
  el.append(usHr(), usH("What messages show"), usP("For you only: what others see doesn't change."),
    sw("md", "Formatting", "**bold**, *italic*, headers, lists, quotes and code blocks. Off: messages show exactly as typed (links and @mentions still work).", true),
    sw("jumbo", "Big emoji", "A message of only emoji shows them large.", true),
    sw("embeds", "Video embeds", "YouTube and video links get a player under the message (it only loads when you click it). Off: uploaded videos show as plain files too.", true),
    sw("files", "File previews", "Text, Markdown, code, JSON and CSV files show their first lines (small ones decrypt by themselves when you scroll to them, bigger ones on a click). Audio files get a player, PDFs an Open button. Everything is decrypted in your browser and never run: code shows as plain text. Off: every file is a download card.", true));
  usGreentext(el, sw);
  usQuickReact(el); // (quick reactions)
  el.append(usHr(), usRow({ title: "Reset layout and text size", desc: "Compact mode, the space between message groups, Message text size and Animations (Accessibility) go back to how Hive starts.",
    ctl: usBtn("Reset", () => { resetLook(); usRenderSection({ keepScroll: true }); toast("Layout and text size reset"); }) }));
  el.append(usP("These settings sync with your Hive account. An older Hive version that saves your settings keeps them as they were here.", "us-desc us-note"));
}

// effects to start from, in a theme's own colours
function usFxStarter(c) {
  const a = c.accent, stops = [a, HiveTheme.mix(a, "#ff3ea5", 0.55), HiveTheme.mix(a, "#3ec8ff", 0.55)];
  return { glow: { c: "", s: 35, names: true, text: false, chans: true, heads: true },
    bg: { stops: stops.slice(), deg: 135, type: "linear", anim: "drift", speed: 4, vis: 35 },
    ac: { stops: stops.slice(), deg: 90, type: "linear", anim: "drift", speed: 5 },
    use: { app: true, panels: false, rail: false, accent: true, text: true, box: true }, glass: 0, sky: "none", shimmer: true, pulse: false, hover: true, speed: 5,
    ta: "none", tai: 8 }; // (normFx's own defaults: the Text animation section showed an empty choice and "undefined s" before)
}
// a gradient for message text to start from: the text colour toward the accent and back
const usMtStarter = (c) => ({ stops: [c.text, HiveTheme.mix(c.text, c.accent, 0.7), c.text], deg: 90, type: "linear", anim: "drift", speed: 3, vis: 40 });

// The theme editor's layout on this device (not synced: a big screen and a laptop want different ones):
// split = the settings column's share of the width, h = the preview's height, float = the preview as a
// window over the editor at x, y with width w, open = which Effects sections are open.
const TED_LAY = "hive-ted-layout";
function tedLay() {
  const o = store.json(TED_LAY, {}) || {}, num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, +v)) : d);
  // (redesign) split 0.55: the settings get a little more room than the preview at first
  return { split: num(o.split, 0.25, 0.75, 0.55), h: Math.round(num(o.h, 160, 640, 210)), float: o.float === true,
    x: Math.round(num(o.x, -1, 4000, -1)), y: Math.round(num(o.y, -1, 4000, -1)), w: Math.round(num(o.w, 280, 1400, 460)), // x, y -1: not placed yet
    open: o.open && typeof o.open === "object" ? Object.fromEntries(Object.entries(o.open).filter(([k, v]) => /^[a-z]{1,12}$/.test(k) && typeof v === "boolean")) : {} };
}
const tedLaySave = (patch) => store.set(TED_LAY, JSON.stringify({ ...tedLay(), ...patch }));
// a part of the theme editor you can fold away; remembers whether it was open. (redesign) Folded unless you opened
// it (layout.md progressive disclosure: the editor opens as a short list you can scan), and its title row says what
// is set in it right now (tedSums fills the .us-fx-sum after every change), so a folded section still tells you.
function usFxSec(key, title, ...kids) {
  const open = tedLay().open[key] === true;
  const d = mkEl("details", { class: "us-fx-sec", open },
    mkEl("summary", { class: "us-fx-h" }, mkEl("span", { class: "us-fx-t", text: title }), mkEl("span", { class: "us-fx-sum", "data-sum": key })), ...kids);
  d.dataset.k = "sec-" + key;
  d.ontoggle = () => { if ((tedLay().open[key] === true) !== d.open) tedLaySave({ open: { ...tedLay().open, [key]: d.open } }); };
  return d;
}
// what each folded section of the theme editor holds, in a few words (st: the editor's state, theme.js formats)
function tedSum(key, st) {
  const fx = st.fx, ms = st.ms, on = (n, all) => (n ? `${n} of ${all} on` : "Off");
  const grad = (g) => !g ? "Off" : `${{ linear: "Linear", radial: "Radial", conic: "Conic" }[g.type] || "Linear"}, ${g.stops.length} colours` + (g.anim && g.anim !== "none" ? `, ${g.anim === "rotate" ? "rotating" : "drifting"}` : "");
  switch (key) {
    case "sb": { const s = st.scroll; return [s.size === "normal" ? "Normal" : "Thin", s.shape === "square" ? "square" : "rounded", s.show === "scrolling" ? "while scrolling" : "always shown"].join(", "); }
    case "bub": return !ms || !ms.bub.on ? "Off" : ms.card && ms.card.on ? "On, but cards replace them" : ms.bub.mineR ? "On, mine on the right" : "On";
    case "mcard": { const c = ms && ms.card; return !c || !c.on ? "Off" : (c.run ? "One per group" : "One per message") + (c.blur && c.op < 100 ? ", frosted" : ""); }
    case "mtx": {
      if (!ms) return "Hive's usual text";
      const x = ms.txt, d = HiveTheme.MS_TXT;
      const n = ["font", "size", "wt", "lh", "ls", "shadow", "it", "up", "mineC", "otherC", "link"].filter((k) => x[k] !== d[k]).length;
      return n ? (x.font && HiveTheme.MS_FONTS[x.font] ? HiveTheme.MS_FONTS[x.font][0] + (n > 1 ? `, ${n - 1} more` : "") : `${n} changed`) : "Hive's usual text";
    }
  }
  if (!fx) return "";
  switch (key) {
    case "glow": { const g = fx.glow, parts = ["names", "text", "chans", "heads"].filter((k) => g[k]).length; return !g.s || !parts ? "Off" : `Strength ${g.s}, on ${parts} of 4`; }
    case "bg": return grad(fx.bg);
    case "sky": return fx.sky === "none" || !HiveTheme.SKY[fx.sky] ? "None" : HiveTheme.SKY[fx.sky].name;
    case "ac": return grad(fx.ac);
    case "mt": return fx.mt ? "Gradient" + (fx.glow.text ? " and glow" : "") : fx.glow.text ? "Glow" : "Off";
    case "ta": return !fx.ta || fx.ta === "none" ? "None" : `${{ shine: "Shine", spot: "Spotlight", glint: "Glint" }[fx.ta] || fx.ta}, every ${fx.tai} s`;
    case "motion": return on(["shimmer", "pulse", "hover", "pop", "popMsg"].filter((k) => fx[k]).length, 5);
    case "side": { const l = [fx.cards && "Cards", fx.sideClear && "see-through", fx.sideCard && "glass card"].filter(Boolean); return l.length ? l.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Off"; }
    case "mem": { const l = [fx.memCards && "Cards", fx.memClear && "see-through", fx.memCard && "glass card"].filter(Boolean); return l.length ? l.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Off"; }
  }
  return "";
}
function tedSums(root, st) {
  for (const el of root.querySelectorAll(".us-fx-sum[data-sum]")) { const t = tedSum(el.dataset.sum, st); if (el.textContent !== t) el.textContent = t; }
}

// (redesign) a theme editor row whose setting depends on another: dimmed and its controls disabled, with the reason
// under its label (why = "" or false: usable again). Nothing is hidden, so the row doesn't jump in or out of the list.
function usTedOff(row, why) {
  row.classList.toggle("off", !!why);
  for (const c of row.querySelectorAll("input, select, button")) if (!c.closest(".us-ted-why")) c.disabled = !!why;
  let w = row.querySelector(":scope > .us-ted-why");
  if (why && !w) row.append(w = mkEl("span", { class: "us-ted-why" }));
  if (w) { w.textContent = why || ""; w.hidden = !why; }
  return row;
}

// (redesign) the heading of one part of the theme editor (Colours, Effects, Messages): a title and one line about it
const usTedHead = (title, desc) => mkEl("div", { class: "us-ted-head" }, mkEl("h4", { class: "us-ted-sub", text: title }), desc && mkEl("p", { class: "us-desc us-ted-lead", text: desc }));

// A gradient (theme.js normGrad): 2-10 colours, each at a position on the bar (drag its handle, arrow keys,
// or the % field); reorder by dragging the swatches (or the grip and arrow keys); add a colour between
// two; reverse; even spacing; presets; type, angle, animation, speed (and how much shows through, for a
// backdrop). g is edited in place; change() after every change. still: a gradient that never moves (message
// bubbles): no animation and speed.
function usGradEd(g, label, change, withVis, still = false) {
  const MAX = HiveTheme.MAX_STOPS;
  const box = mkEl("div", { class: "us-grad", role: "group", "aria-label": label });
  const posOf = () => (Array.isArray(g.pos) && g.pos.length === g.stops.length ? g.pos.slice() : HiveTheme.evenPos(g.stops.length));
  let sel = -1; // the colour picked last: a new one goes after it
  const strip = mkEl("div", { class: "us-grad-pv", "aria-hidden": "true" });
  const handles = mkEl("div", { class: "us-grad-hs" });
  const bar = mkEl("div", { class: "us-grad-bar" }, strip, handles);
  const stopsEl = mkEl("div", { class: "us-grad-stops" });
  const tools = mkEl("div", { class: "us-grad-tools" });
  const paint = () => {
    const p = posOf();
    strip.style.background = `linear-gradient(90deg, ${g.stops.map((s, i) => `${s} ${p[i]}%`).join(", ")})`;
    handles.querySelectorAll(".us-grad-h").forEach((h, i) => {
      h.style.left = p[i] + "%"; h.style.setProperty("--c", g.stops[i]);
      h.setAttribute("aria-valuenow", p[i]); h.setAttribute("aria-valuetext", p[i] + "%");
    });
    stopsEl.querySelectorAll(".us-grad-pos").forEach((f, i) => { if (document.activeElement !== f) f.value = p[i]; });
    const even = tools.querySelector(".us-grad-even");
    if (even) even.disabled = !g.pos;
  };
  const changed = () => { paint(); change(); };
  // a colour's position, kept between its neighbours (colours never pass each other on the bar)
  const setPos = (i, v) => {
    const p = posOf();
    p[i] = Math.round(Math.max(i ? p[i - 1] : 0, Math.min(i < p.length - 1 ? p[i + 1] : 100, v)));
    g.pos = p;
    changed();
  };
  // colour a goes to place b; the positions stay where they are
  const move = (a, b) => {
    if (b < 0 || b >= g.stops.length || a === b) return false;
    const [c] = g.stops.splice(a, 1);
    g.stops.splice(b, 0, c);
    sel = b; draw(); change();
    return true;
  };
  const add = () => {
    const n = g.stops.length, p = posOf();
    let i = sel >= 0 && sel < n - 1 ? sel : sel === n - 1 ? n - 2 : -1;
    if (i < 0) { i = 0; for (let j = 1; j < n - 1; j++) if (p[j + 1] - p[j] > p[i + 1] - p[i]) i = j; } // the widest gap
    g.stops.splice(i + 1, 0, HiveTheme.mix(g.stops[i], g.stops[i + 1], 0.5));
    if (g.pos) { p.splice(i + 1, 0, Math.round((p[i] + p[i + 1]) / 2)); g.pos = p; }
    sel = i + 1; draw(); change();
    const f = stopsEl.querySelectorAll("input[type=color]")[sel];
    if (f) f.focus();
  };
  let dragFrom = -1;
  const draw = () => {
    handles.textContent = ""; stopsEl.textContent = ""; tools.textContent = "";
    const p = posOf(), n = g.stops.length;
    g.stops.forEach((s, i) => {
      const h = mkEl("button", { type: "button", class: "us-grad-h", role: "slider", "aria-label": `${label}: position of colour ${i + 1}`, "aria-valuemin": "0", "aria-valuemax": "100" });
      h.onpointerdown = (e) => {
        if (e.button) return;
        e.preventDefault(); h.focus(); sel = i;
        try { h.setPointerCapture(e.pointerId); } catch {}
        const r = bar.getBoundingClientRect();
        h.onpointermove = (ev) => setPos(i, ((ev.clientX - r.left) / r.width) * 100);
        h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
      };
      h.onkeydown = (e) => {
        const step = e.shiftKey ? 10 : 1, at = posOf()[i];
        const to = { ArrowLeft: at - step, ArrowDown: at - step, ArrowRight: at + step, ArrowUp: at + step, Home: 0, End: 100, PageDown: at - 10, PageUp: at + 10 }[e.key];
        if (to === undefined) return;
        e.preventDefault(); setPos(i, to);
      };
      h.onfocus = () => { sel = i; };
      handles.append(h);
      const pick = mkEl("input", { type: "color", class: "us-color", value: s, "aria-label": `${label}: colour ${i + 1} of ${n}` });
      pick.oninput = () => { g.stops[i] = pick.value; changed(); };
      pick.onfocus = () => { sel = i; };
      const pos = mkEl("input", { type: "number", class: "us-grad-pos", min: "0", max: "100", step: "1", value: String(p[i]), "aria-label": `${label}: position of colour ${i + 1}, in %` });
      pos.onchange = () => { if (pos.value !== "" && Number.isFinite(+pos.value)) setPos(i, +pos.value); pos.value = posOf()[i]; };
      pos.onfocus = () => { sel = i; };
      const grip = mkEl("button", { type: "button", class: "icon-btn us-grad-grip", text: "⠿", draggable: "true", title: "Drag to move this colour (or use the arrow keys)", "aria-label": `Move colour ${i + 1} (left and right arrow keys)` });
      grip.onkeydown = (e) => {
        const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
        if (!d) return;
        e.preventDefault();
        if (move(i, i + d)) stopsEl.querySelectorAll(".us-grad-grip")[i + d].focus();
      };
      grip.ondragstart = (e) => { dragFrom = i; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", String(i)); } catch {} };
      grip.ondragend = () => { dragFrom = -1; stopsEl.querySelectorAll(".us-grad-stop").forEach((x) => x.classList.remove("drop")); };
      const kids = [grip, pick, mkEl("span", { class: "us-grad-at" }, pos, mkEl("span", { class: "us-grad-pct", text: "%", "aria-hidden": "true" }))];
      if (n > 2) kids.push(mkEl("button", { type: "button", class: "icon-btn us-grad-del", title: "Remove this colour", "aria-label": `Remove colour ${i + 1}`, text: "✕",
        onclick: () => { const q = posOf(); g.stops.splice(i, 1); q.splice(i, 1); g.pos = g.pos ? q : null; sel = -1; draw(); change(); } }));
      const sw = mkEl("span", { class: "us-grad-stop" + (i === sel ? " sel" : "") }, ...kids);
      sw.ondragover = (e) => { if (dragFrom < 0) return; e.preventDefault(); sw.classList.add("drop"); };
      sw.ondragleave = () => sw.classList.remove("drop");
      sw.ondrop = (e) => { e.preventDefault(); const from = dragFrom; dragFrom = -1; move(from, i); };
      stopsEl.append(sw);
    });
    if (n < MAX) tools.append(mkEl("button", { type: "button", class: "us-grad-add", text: "+ Colour", title: `Add a colour after the one picked last (up to ${MAX})`, onclick: add }));
    tools.append(
      mkEl("button", { type: "button", class: "us-grad-btn", text: "⇄ Reverse", title: "Reverse the order of the colours", onclick: () => {
        const q = posOf(); g.stops.reverse(); if (g.pos) g.pos = q.map((x) => 100 - x).reverse(); sel = -1; draw(); change();
      } }),
      mkEl("button", { type: "button", class: "us-grad-btn us-grad-even", text: "Even spacing", title: "Space the colours evenly", disabled: !g.pos, onclick: () => { g.pos = null; changed(); } }));
    paint();
  };
  // presets fill the colours (and positions)
  const presets = mkEl("div", { class: "us-grad-presets", role: "group", "aria-label": label + ": start from a preset" });
  for (const [k, pr] of Object.entries(HiveTheme.FX_GRADS)) {
    const b = mkEl("button", { type: "button", class: "us-grad-chip", title: pr.name, "aria-label": "Preset: " + pr.name });
    b.dataset.k = k;
    b.style.background = `linear-gradient(90deg, ${pr.stops.map((s, i) => (pr.pos ? `${s} ${pr.pos[i]}%` : s)).join(", ")})`;
    b.onclick = () => { g.stops = pr.stops.slice(); g.pos = pr.pos ? pr.pos.slice() : null; sel = -1; draw(); change(); };
    presets.append(b);
  }
  draw();
  const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
  const tid = usId(), aid = usId(), did = usId(), sid = usId(), vid = usId();
  const dirRow = row(g.type === "conic" ? "Start angle" : "Angle", usRange(did, 0, 358, g.deg, "°", (v) => { g.deg = v; change(); }), did);
  // (redesign) a radial gradient has no angle: the row stays where it is, dimmed with the reason, instead of vanishing
  const setDir = () => { dirRow.querySelector(".us-row-title").textContent = g.type === "conic" ? "Start angle" : "Angle"; usTedOff(dirRow, g.type === "radial" && "A radial gradient spreads from the middle, so it has no angle."); };
  setDir();
  box.append(bar, stopsEl, tools, mkEl("div", { class: "us-grad-pre" }, mkEl("span", { class: "us-grad-pre-l", text: "Presets" }), presets),
    row("Type", usSelect(tid, [["linear", "Linear"], ["radial", "Radial"], ["conic", "Conic (around a point)"]], g.type, (v) => { g.type = v; setDir(); change(); }), tid),
    dirRow,
    ...(still ? [] : [row("Animation", usSelect(aid, [["none", "None"], ["drift", "Drift"], ["rotate", "Rotate"]], g.anim, (v) => { g.anim = v; change(); }), aid),
      row("Speed", usRange(sid, 1, 10, g.speed, "", (v) => { g.speed = v; change(); }), sid)]));
  if (withVis) box.append(row("Shows through", usRange(vid, 5, 100, g.vis, "%", (v) => { g.vis = v; change(); }), vid),
    usP("Hive lays the theme's background over it as much as the text needs, so a strong gradient may show less than this.", "us-desc us-fx-note"));
  return box;
}

// The Effects block: st.fx is edited in place (null = no effects); st.keep holds what a switch turned off
// (theme.js normKeep), so turning it on again brings back exactly what was there. draw() redraws the preview.
function usFxBlock(st, draw) {
  const wrap = mkEl("div", { class: "us-fx us-ted-part" });
  const keep = () => st.keep || (st.keep = {});
  const clone = (x) => JSON.parse(JSON.stringify(x));
  let tiles = []; // the pattern tiles' redraws (the theme's colours or the pattern's options changed)
  const paintTiles = () => tiles.forEach((f) => f());
  st.onDraw = paintTiles;
  const render = () => {
    // a switch that redraws the block keeps the focus (found again by its data-k)
    const keepK = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.k || "" : "";
    const refocus = () => { const k = keepK && wrap.querySelector(`[data-k="${keepK}"]`); if (k) k.focus(); };
    wrap.textContent = "";
    tiles = [];
    const sw = (el, k) => { el.dataset.k = k; return el; };
    const sid = usId();
    wrap.append(usTedHead("Effects ✨", "Glow, gradients, a backdrop and motion. Themes with them carry the ✨ mark."),
      mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: sid, text: "Glow, gradients and motion" }),
        sw(usSwitch(sid, !!st.fx, (on) => {
          if (on) { st.fx = keep().fx ? clone(keep().fx) : usFxStarter(st.c); delete keep().fx; }
          else { keep().fx = st.fx; st.fx = null; }
          render(); draw();
        }), "on")));
    if (prefs.fx !== "full") wrap.append(usP(prefs.fx === "off" ? "Theme effects are Off (Appearance, above): this theme shows its plain colours until you turn them on. The preview shows them anyway." : "Theme effects are Calm (Appearance, above): colours and glow, but nothing moves.", "us-desc us-fx-note"));
    else if (usFxStill()) wrap.append(usP(usFxStill().trim(), "us-desc us-fx-note"));
    const fx = st.fx;
    if (!fx) {
      if (keep().fx) wrap.append(usP("Your effects are kept: turn this on again to get them back.", "us-desc us-fx-note"));
      return refocus();
    }
    if (!fx.pat) fx.pat = { ...HiveTheme.PAT_DEFAULT };
    const check = (label, on, set, k) => { const id = usId(), c = mkEl("input", { type: "checkbox", id }); c.checked = !!on; if (k) c.dataset.k = k; c.onchange = () => { set(c.checked); draw(); }; return mkEl("label", { class: "check us-fx-check", for: id }, c, mkEl("span", { text: label })); };
    const checks = (...kids) => mkEl("div", { class: "us-fx-checks" }, ...kids);
    // (redesign) a group of tick boxes with a label that says what they are for (toggles.md: introduce a group of checkboxes)
    const checksL = (label, ...kids) => { const c = checks(...kids); c.setAttribute("role", "group"); c.setAttribute("aria-label", label); c.prepend(mkEl("span", { class: "us-fx-checks-l", "aria-hidden": "true", text: label })); return c; };
    const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
    // a colour with "automatic": the picker keeps its own colour while automatic is ticked (kept in keep[kk])
    const autoColor = (label, autoLabel, value, fallback, set, kk) => {
      const id = usId(), aid = usId();
      const pick = mkEl("input", { type: "color", id, class: "us-color", value: value || keep()[kk] || fallback });
      pick.disabled = !value;
      pick.oninput = () => { set(pick.value); draw(); paintTiles(); };
      const auto = mkEl("input", { type: "checkbox", id: aid }); auto.checked = !value;
      auto.onchange = () => {
        if (auto.checked) { keep()[kk] = pick.value; set(""); } else { set(keep()[kk] || pick.value); delete keep()[kk]; }
        pick.disabled = auto.checked; draw(); paintTiles();
      };
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }), pick,
        mkEl("label", { class: "check us-ted-auto", for: aid }, auto, mkEl("span", { text: autoLabel })));
    };
    // a gradient that can be switched off (bg, ac, mt): off keeps it in keep[k], on brings it back
    const gradSwitch = (k, title, starter, onFresh) => {
      const id = usId();
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }),
        sw(usSwitch(id, !!fx[k], (on) => {
          if (on) { if (keep()[k]) { fx[k] = clone(keep()[k]); delete keep()[k]; } else { fx[k] = starter(); onFresh(); } }
          else { keep()[k] = fx[k]; fx[k] = null; }
          render(); draw();
        }), k));
    };
    // glow
    const gsid = usId();
    wrap.append(usFxSec("glow", "Glow",
      autoColor("Colour", "Same as the accent", fx.glow.c, st.c.accent, (v) => { fx.glow.c = v; }, "glowC"),
      row("Strength", usRange(gsid, 0, 100, fx.glow.s, "", (v) => { fx.glow.s = v; draw(); }), gsid),
      checksL("Glow on", check("Names", fx.glow.names, (on) => { fx.glow.names = on; }), check("Message text", fx.glow.text, (on) => { fx.glow.text = on; render(); }, "gtext"),
        check("Channel names", fx.glow.chans, (on) => { fx.glow.chans = on; }), check("Headings", fx.glow.heads, (on) => { fx.glow.heads = on; }))));
    // the backdrop gradient
    const bgKids = [gradSwitch("bg", "Use a background gradient", () => ({ ...usFxStarter(st.c).bg }), () => { fx.use.app = true; })];
    if (fx.bg) {
      const glid = usId();
      bgKids.push(usGradEd(fx.bg, "Background gradient", draw, true),
        checksL("Show it", check("Behind the app", fx.use.app, (on) => { fx.use.app = on; }), check("See-through panels", fx.use.panels, (on) => { fx.use.panels = on; }),
          check("Server rail", fx.use.rail, (on) => { fx.use.rail = on; })),
        row("Glass blur behind see-through panels", usRange(glid, 0, 24, fx.glass, "px", (v) => { fx.glass = v; draw(); }), glid));
    }
    wrap.append(usFxSec("bg", "Background gradient", ...bgKids));
    // the backdrop pattern: small tiles to pick from, then its options
    const t = HiveTheme.derive(st.c, null, st.scroll);
    const grid = mkEl("div", { class: "us-sky-grid", role: "radiogroup", "aria-label": "Backdrop pattern" });
    const gname = usId();
    for (const k of HiveTheme.SKIES) {
      const id = usId(), info = HiveTheme.SKY[k];
      const r = mkEl("input", { type: "radio", name: gname, id, value: k, class: "us-tcard-in" });
      r.checked = fx.sky === k;
      r.dataset.k = "sky-" + k;
      r.onchange = () => { if (!r.checked) return; fx.sky = k; render(); draw(); };
      const tile = mkEl("span", { class: "us-sky-tile", "aria-hidden": "true" });
      const paint = () => {
        const tt = HiveTheme.derive(st.c, null, st.scroll);
        HiveTheme.setVars(tile, tt);
        // smaller and stronger than on the page, so a 54 px tile shows what the pattern is (in its colour)
        HiveTheme.setFx(tile, k === "none" ? null : HiveTheme.normFx({ sky: k, pat: { ...fx.pat, size: Math.min(fx.pat.size, 45), dens: 200, op: 200 } }), tt, false);
      };
      paint(); tiles.push(paint);
      grid.append(mkEl("div", { class: "us-sky-card" + (fx.sky === k ? " on" : "") }, r,
        mkEl("label", { for: id, title: info ? info.name : "None" }, tile, mkEl("span", { class: "us-sky-name", text: info ? info.name : "None" }))));
    }
    const skyKids = [grid];
    if (fx.sky !== "none") {
      const p = fx.pat, info = HiveTheme.SKY[fx.sky], szid = usId(), dnid = usId(), opid = usId(), mvid = usId();
      const moving = p.mot ? p.mot === "move" : info.move;
      skyKids.push(autoColor("Pattern colour", "From the theme", p.c, t.accent, (v) => { p.c = v; }, "patC"),
        row("Size", usRange(szid, 50, 200, p.size, "%", (v) => { p.size = v; draw(); }, () => paintTiles()), szid));
      skyKids.push(usTedOff(row("Density", usRange(dnid, 50, 200, p.dens, "%", (v) => { p.dens = v; draw(); }, () => paintTiles()), dnid), !info.dens && `${info.name} has a fixed density.`)); // (redesign) dimmed, not gone
      skyKids.push(row("Strength", usRange(opid, 10, 200, p.op, "%", (v) => { p.op = v; draw(); }, () => paintTiles()), opid),
        row("Motion", usSelect(mvid, [["still", "Still"], ["move", fx.sky === "stars" ? "Twinkling" : "Slow drift"]], moving ? "move" : "still", (v) => { p.mot = v; draw(); }), mvid),
        usP("Patterns are made more see-through where they would make text hard to read (4.5:1 stays). They move only with Theme effects Full and motion allowed.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("sky", "Backdrop pattern", ...skyKids));
    // the accent gradient
    const acKids = [gradSwitch("ac", "Use an accent gradient", () => ({ ...usFxStarter(st.c).ac }), () => { fx.use.accent = fx.use.text = true; })];
    if (fx.ac) {
      acKids.push(usGradEd(fx.ac, "Accent gradient", draw, false),
        checksL("Use it for", check("Buttons and highlights", fx.use.accent, (on) => { fx.use.accent = on; }), check("Gradient text (names, headings)", fx.use.text, (on) => { fx.use.text = on; }),
          check("Message box border", fx.use.box, (on) => { fx.use.box = on; })),
        usP("Gradient text and buttons keep 4.5:1: Hive moves colours that would be hard to read toward the text colour. Gradient text moves with the gradient's animation.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("ac", "Accent gradient", ...acKids));
    // the message text itself
    const mtKids = [gradSwitch("mt", "Message text in its own gradient", () => usMtStarter(st.c), () => {})];
    if (fx.mt) mtKids.push(usGradEd(fx.mt, "Message text gradient", draw, false));
    mtKids.push(checks(check("Glow on message text", fx.glow.text, (on) => { fx.glow.text = on; if (on && !fx.glow.s) fx.glow.s = 35; render(); }, "mtglow")),
      usP("Every colour is moved toward the text colour until it is 4.5:1. Code, spoilers, links, mentions and emoji keep their own look. In long chats only the newest messages move.", "us-desc us-fx-note"));
    wrap.append(usFxSec("mt", "Message text", ...mtKids));
    // text animation
    const taid = usId(), tiid = usId();
    const taKids = [row("Text animation", usSelect(taid, [["none", "None"], ["shine", "Shine sweep, with a sparkle"], ["spot", "Spotlight (a soft light glides over)"], ["glint", "Glint (a sparkle now and then)"]], fx.ta,
      (v) => { fx.ta = v; render(); draw(); }), taid)];
    taKids.push(usTedOff(row(fx.ta === "spot" ? "One glide every" : "Every", usRange(tiid, 4, 20, fx.tai, " s", (v) => { fx.tai = v; draw(); }), tiid), fx.ta === "none" && "Pick a text animation first.")); // (redesign) dimmed, not gone
    taKids.push(usP("On names, headings, channel names, and message text in its own gradient. Names in a long chat: only the newest. Nothing moves with Calm, Off or reduced motion.", "us-desc us-fx-note"));
    wrap.append(usFxSec("ta", "Text animation", ...taKids));
    // motion and pop
    const spid = usId();
    wrap.append(usFxSec("motion", "Motion and pop",
      checksL("Turn on", check("Shimmer on the open channel", fx.shimmer, (on) => { fx.shimmer = on; }), check("Pulsing online dots", fx.pulse, (on) => { fx.pulse = on; }),
        check("Glow on hover and focus", fx.hover, (on) => { fx.hover = on; }),
        check("Pop: the letters you type light up", fx.pop, (on) => { fx.pop = on; }), check("New messages glow once", fx.popMsg, (on) => { fx.popMsg = on; })),
      row("Animation speed", usRange(spid, 1, 10, fx.speed, "", (v) => { fx.speed = v; draw(); }), spid)));
    // the channel list (fx.cards, sideClear, sideCard; theme.js sideStyle, app.js cardEnd / tilt) and the member list
    // (fx.memCards, memClear, memCard; memberfx), one builder for both. Search: US_FIND "Channel cards…", "Member cards…"
    // the channel cards' direction (fx.cardsL): kept in keep.cardsL while the cards are off, so it comes back with them;
    // the member cards' is in their fine-tuning (fx.ml.right: they slide left unless it is set)
    // their fine-tuning (fx.cl / fx.ml, theme.js CL / ML): each switch's options show only while it is on, in a part of
    // their own you can fold; values are kept while a switch is off (theme.js normFx keeps them; only those that show go
    // in a code)
    const listSec = (L) => {
      const cdid = usId();
      const o = fx[L.o] && typeof fx[L.o] === "object" ? fx[L.o] : (fx[L.o] = {});
      const ov = (k) => (k in o && o[k] != null ? o[k] : L.def[k]);
      let dirSel;
      if (L.mem) {
        dirSel = usSelect(cdid, [["left", "Left"], ["right", "Right"]], o.right ? "right" : "left", (v) => { if (v === "right") o.right = 1; else delete o.right; draw(); });
      } else {
        const cardsLeft = () => !!(fx.cards ? fx.cardsL : fx.cardsL || keep().cardsL);
        dirSel = usSelect(cdid, [["right", "Right"], ["left", "Left"]], cardsLeft() ? "left" : "right", (v) => {
          if (v === "left") { fx.cardsL = true; if (!fx.cards) keep().cardsL = true; } else { delete fx.cardsL; delete keep().cardsL; }
          draw();
        });
      }
      dirSel.dataset.k = L.pre + "dir";
      const oRange = (title, k, min, max, unit, shown) => {
        const id = usId(), el = usRange(id, min, max, shown ? shown() : ov(k), unit, (v) => { o[k] = v; draw(); });
        el.querySelector("input").dataset.k = L.pre + k;
        return row(title, el, id);
      };
      const kids = [checks(check(L.cardsLabel, fx[L.cards], (on) => {
        fx[L.cards] = on;
        if (!L.mem) { if (on) { if (keep().cardsL) fx.cardsL = true; delete keep().cardsL; } else if (fx.cardsL) keep().cardsL = true; }
        render();
      }, L.cards))];
      if (fx[L.cards]) {
        const chipKids = [checks(check("Chips fly off at the knock", !o.noChip, (on) => { if (on) delete o.noChip; else o.noChip = 1; render(); }, L.pre + "chips"))];
        if (!o.noChip) chipKids.push(oRange("Number of chips", "chipN", 25, 250, "%"), oRange("Chip size", "chipS", 50, 250, "%"));
        kids.push(usFxSec(L.subs[0], "Card options",
          row("Cards slide to the", dirSel, cdid),
          oRange("Slide distance", "slide", 0, 24, " px"),
          oRange("Slide speed", "slideS", 1, 10, ""),
          oRange("Knock strength", "knock", 0, 200, "%"),
          ...chipKids,
          oRange("Corners", "cRad", 0, 20, " px"),
          oRange("Room inside", "cPad", 2, 14, " px"),
          oRange(L.mem ? "Space between people" : "Space between cards", "cGap", 0, 16, " px"),
          oRange("Accent tint", "cTint", 0, 200, "%"),
          usP(`Slide distance 0: the cards don't move (no knock, no chips). Knock 0: no squash. The tint never goes past what keeps the ${L.names} 4.5:1.`, "us-desc us-fx-note")));
      }
      kids.push(checks(check(L.clearLabel, fx[L.clear], (on) => { fx[L.clear] = on; render(); }, L.clear)));
      if (fx[L.clear]) kids.push(usFxSec(L.subs[1], "See-through options",
        oRange(fx[L.card] ? "See-through amount (also the glass)" : "See-through amount", "clear", 0, 100, "%"),
        usP(`100 %: fully clear, the backdrop shows. 0 %: the ${L.noun}'s own colour.`, "us-desc us-fx-note")));
      kids.push(checks(check("Floating glass card that leans toward the mouse", fx[L.card], (on) => { fx[L.card] = on; render(); }, L.card)));
      if (fx[L.card]) {
        const glassKids = [oRange("Tilt intensity", "tilt", 0, 200, "%"),
          oRange("Glass blur", "gBlur", 0, 40, " px", () => ov("gBlur") == null ? fx.glass || 12 : ov("gBlur"))];
        if (!fx[L.clear]) glassKids.push(oRange("Glass opacity", "gFill", 0, 100, "%"));
        glassKids.push(oRange("Accent tint in the glass", "gTint", 0, 50, "%"),
          oRange("Corners", "gRad", 0, 28, " px"),
          oRange("Margin from the window's edges", "gGap", 0, 24, " px"),
          oRange("Rim highlight", "gRim", 0, 200, "%"),
          usP("Tilt 100 %: at most 5° sideways and 2.5° up and down; 0 %: no lean. " + (fx[L.clear] ? "With see-through on, its amount sets how clear the glass is. " : "") +
            "The blur shows only over a pattern or a sharp gradient edge, like the other glass.", "us-desc us-fx-note"));
        kids.push(usFxSec(L.subs[2], "Glass card options", ...glassKids));
      }
      if (fx[L.cards] || fx[L.clear] || fx[L.card]) kids.push(mkEl("div", { class: "us-btns" }, usBtn(`Reset the ${L.noun} options`, () => { fx[L.o] = {}; render(); draw(); })));
      kids.push(usP(L.help, "us-desc us-fx-note"));
      wrap.append(usFxSec(L.sec, L.title, ...kids));
    };
    listSec({ sec: "side", title: "Channel list", noun: "channel list", names: "channel names", cards: "cards", clear: "sideClear", card: "sideCard", o: "cl", def: HiveTheme.CL_DEF,
      subs: ["sidecards", "sideclear", "sideglass"], pre: "cl-", cardsLabel: "Channel cards that knock and shed chips on hover", clearLabel: "See-through channel list",
      help: "Cards: each channel becomes a small card in the accent colour; with a mouse it slides a little to the right or left when you point at it, stops just short of the edge with a small knock and drops a few chips. " +
        "See-through: the channel list loses its own background, so the backdrop shows behind it. Glass card: the channel list floats with rounded corners and leans a little toward the mouse. " +
        "Channel names stay 4.5:1. Nothing moves with Calm, Off, reduced motion or on touch screens; Lighter effects drops the chips and the blur. Narrow windows keep the plain channel drawer." });
    listSec({ mem: true, sec: "mem", title: "Member list", noun: "member list", names: "names", cards: "memCards", clear: "memClear", card: "memCard", o: "ml", def: HiveTheme.ML_DEF,
      subs: ["memcards", "memclear", "memglass"], pre: "ml-", cardsLabel: "Member cards that knock and shed chips on hover", clearLabel: "See-through member list",
      help: "The same three effects for the member list on the right. Cards: each person becomes a small card that slides a little to the left (or right) when you point at it, with a knock and a few chips. " +
        "See-through and the glass card: only on wide windows (the member list is a drawer below 1001 px, and it makes room for a thread). " +
        "Muted text stays 4.5:1. Nothing moves with Calm, Off, reduced motion or on touch screens; Lighter effects drops the chips and the blur." });
    refocus();
  };
  render();
  return wrap;
}

// --- message style: the theme editor's "Messages" block (bubbles, message text; theme.js "message style" for the
// format). st.ms is edited in place and is always whole here (normMs makes it null again when nothing differs
// from Hive's usual look). Switches keep their values while off: turning bubbles off keeps every bubble option,
// a fill keeps its colour and its gradient while another kind is picked, and a colour set back to "from the
// theme" is kept in ms.keep. draw() redraws the preview. Self-contained, so it can move with the editor.
function usMsBlock(st, draw) {
  const wrap = mkEl("div", { class: "us-fx us-ms us-ted-part" });
  const ms = st.ms, b = ms.bub, x = ms.txt, cd = ms.card;
  const keep = () => ms.keep || (ms.keep = {});
  const render = () => {
    const keepK = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.k || "" : "";
    wrap.textContent = "";
    const k = (el, key) => { el.dataset.k = key; return el; };
    const row = (title, ctl, id) => mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: title }), ctl);
    const range = (title, key, obj, prop, min, max, unit, redraw = false) => {
      const id = usId();
      return row(title, k(usRange(id, min, max, obj[prop], unit, (v) => { obj[prop] = v; draw(); }, redraw ? () => render() : null), key), id);
    };
    const select = (title, key, opts, value, set) => { const id = usId(); return row(title, k(usSelect(id, opts, value, (v) => { set(v); render(); draw(); }), key), id); };
    // off: why this one can't be used now (redesign: dimmed with the reason instead of left out)
    const check = (label, on, set, key, off = "") => {
      const id = usId(), c = mkEl("input", { type: "checkbox", id, disabled: !!off });
      c.checked = !!on; c.dataset.k = key;
      c.onchange = () => { set(c.checked); render(); draw(); };
      return mkEl("label", { class: "check us-fx-check", for: id, title: off || null }, c, mkEl("span", { text: label }, off && mkEl("small", { class: "us-ted-why", text: off })));
    };
    const checks = (...kids) => mkEl("div", { class: "us-fx-checks" }, ...kids);
    const checksL = (label, ...kids) => { const c = checks(...kids); c.setAttribute("role", "group"); c.setAttribute("aria-label", label); c.prepend(mkEl("span", { class: "us-fx-checks-l", "aria-hidden": "true", text: label })); return c; };
    // a colour that can follow the theme ("" in obj[prop]); the picker keeps its own colour meanwhile (ms.keep)
    const autoColor = (label, autoLabel, obj, prop, fallback, key, kk = prop) => { // kk: its name in ms.keep
      const id = usId(), aid = usId();
      const pick = mkEl("input", { type: "color", id, class: "us-color", value: obj[prop] || keep()[kk] || fallback });
      pick.disabled = !obj[prop]; pick.dataset.k = key;
      pick.oninput = () => { obj[prop] = pick.value; draw(); };
      const auto = mkEl("input", { type: "checkbox", id: aid }); auto.checked = !obj[prop]; auto.dataset.k = key + "-a";
      auto.onchange = () => {
        if (auto.checked) { keep()[kk] = pick.value; obj[prop] = ""; } else { obj[prop] = keep()[kk] || pick.value; delete keep()[kk]; }
        pick.disabled = auto.checked; draw();
      };
      return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }), pick,
        mkEl("label", { class: "check us-ted-auto", for: aid }, auto, mkEl("span", { text: autoLabel })));
    };
    // a bubble's fill: from the theme, a colour or a gradient (both kept while the other kind is picked)
    const t = HiveTheme.derive(st.c, null, st.scroll);
    const fillEd = (f, title, key, start) => {
      const kids = [select(title, key, [["theme", "From the theme"], ["solid", "A colour"], ["grad", "A gradient"]], f.k, (v) => {
        f.k = v;
        if (v === "solid" && !f.c) f.c = start;
        if (v === "grad" && !f.g) f.g = { stops: [start, HiveTheme.mix(start, st.c.accent, 0.45)], deg: 136, type: "linear", anim: "none", speed: 4, vis: 40, pos: null };
      })];
      if (f.k === "solid") {
        const id = usId(), pick = mkEl("input", { type: "color", id, class: "us-color", value: f.c });
        pick.dataset.k = key + "-c";
        pick.oninput = () => { f.c = pick.value; draw(); };
        kids.push(row("Colour", pick, id));
      }
      if (f.k === "grad") kids.push(usGradEd(f.g, title, draw, false, true));
      return mkEl("div", { class: "us-ms-fill" }, ...kids);
    };
    const sid = usId();
    wrap.append(usTedHead("Messages", "Bubbles, message cards and the look of message text in this theme. People can still choose their own in Settings → Messages."));
    // bubbles
    const bubKids = [mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: sid, text: "Show messages in bubbles" }),
      k(usSwitch(sid, b.on, (on) => { b.on = on; render(); draw(); }), "bub-on"))];
    if (b.on && cd.on) bubKids.push(usP("Message cards are on (below): they replace the bubbles. People who pick bubbles \"Always\" for themselves get these bubbles instead.", "us-desc us-fx-note"));
    if (!b.on) {
      if (JSON.stringify({ ...b, on: false }) !== JSON.stringify({ ...HiveTheme.MS_BUB, on: false })) bubKids.push(usP("Your bubble settings are kept: turn this on again to get them back.", "us-desc us-fx-note"));
    } else {
      const panelish = HiveTheme.contrast(t.panel, t.bg) >= 1.08 ? t.panel : HiveTheme.mix(t.bg, t.text, 0.08);
      bubKids.push(
        checksL("Layout", check("My messages on the right", b.mineR, (on) => { b.mineR = on; }, "bub-r"),
          check("My name on my bubbles", b.myName, (on) => { b.myName = on; }, "bub-name", !b.mineR && "Only with my messages on the right"),
          check("Stack a run of messages (tighter corners)", b.group, (on) => { b.group = on; }, "bub-grp"),
          check("A small tail on the first bubble", b.tail, (on) => { b.tail = on; }, "bub-tail")),
        fillEd(b.mine, "My bubbles", "bub-m", HiveTheme.mix(panelish, st.c.accent, 0.3)),
        fillEd(b.other, "Others' bubbles", "bub-o", panelish),
        range("Opacity", "bub-op", b, "op", 20, 100, "%"),
        range("Glass blur", "bub-blur", b, "blur", 0, 20, "px"),
        range("Corners", "bub-rad", b, "rad", 0, 24, "px"),
        range("Padding", "bub-pad", b, "pad", 4, 16, "px"),
        range("Widest bubble", "bub-w", b, "maxW", 40, 100, "%"),
        checks(check("Thin border", b.line, (on) => { b.line = on; }, "bub-line")));
      bubKids.push(b.line ? autoColor("Border colour", "The theme's line colour", b, "lineC", t.line, "bub-lc") : usTedOff(autoColor("Border colour", "The theme's line colour", b, "lineC", t.line, "bub-lc"), "Turn on Thin border first."));
      bubKids.push(
        select("Name", "bub-meta", [["in", "Inside the bubble, at the top"], ["out", "Above the bubble"]], b.meta, (v) => { b.meta = v; }),
        select("Time", "bub-time", [["top", "Next to the name"], ["end", "Small, at the end of every bubble"]], b.time, (v) => { b.time = v; }),
        usP("Replies, reactions, attachments, polls, threads and the rest sit inside the bubble. Text, links, times and gradient text in a bubble are moved until they are 4.5:1 on it. Gradients in bubbles stand still. With compact mode (Appearance) bubbles get small and keep the name on the text's line; glass blur costs more on slow devices.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("bub", "Bubbles", ...bubKids));
    // message cards (msgcards): each group of messages (or each message) on a rounded card, frosted where it shows
    const cid = usId();
    const cardKids = [mkEl("div", { class: "us-ted-row us-ted-master" }, mkEl("label", { class: "us-row-title", for: cid, text: "Show messages as cards" }),
      k(usSwitch(cid, cd.on, (on) => { cd.on = on; render(); draw(); }), "mc-on"))];
    if (!cd.on) {
      if (JSON.stringify({ ...cd, on: false }) !== JSON.stringify(HiveTheme.MS_CARD)) cardKids.push(usP("Your card settings are kept: turn this on again to get them back.", "us-desc us-fx-note"));
    } else {
      const panelish = HiveTheme.contrast(t.panel, t.bg) >= 1.08 ? t.panel : HiveTheme.mix(t.bg, t.text, t.dark ? 0.1 : 0.07);
      cardKids.push(
        select("Cards", "mc-run", [["run", "One per group of messages (picture and name inside)"], ["one", "One per message"]], cd.run ? "run" : "one", (v) => { cd.run = v === "run"; }),
        autoColor("Card colour", "The theme's panels", cd, "c", panelish, "mc-c", "cardC"),
        range("Fill", "mc-op", cd, "op", 30, 100, "%"),
        range("Accent on my cards", "mc-mine", cd, "mineT", 0, 40, "%"),
        range("Frosted blur", "mc-blur", cd, "blur", 0, 24, "px"),
        range("Corners", "mc-rad", cd, "rad", 0, 24, "px"),
        range("Padding", "mc-pad", cd, "pad", 4, 20, "px"),
        range("Gap between cards", "mc-gap", cd, "gap", 0, 16, "px"),
        checks(check("Rim (a thin edge, lighter on top)", cd.rim, (on) => { cd.rim = on; }, "mc-rim"),
          check("Soft shadow under each card", cd.shade, (on) => { cd.shade = on; }, "mc-shade"),
          check("Lift a little on hover", cd.lift, (on) => { cd.lift = on; }, "mc-lift", cd.run && "Only with one card per message")),
        usP("Cards replace bubbles while they are on. The blur only shows where something sharp is behind the chat (a pattern in Effects, or someone's own background) and only on the newest messages; under 100 % fill. With Lighter effects, reduced transparency or more contrast the cards stay without blur. The fill gets thicker on its own where the text would be hard to read over the background, and text, times and links are kept at 4.5:1 on the cards.", "us-desc us-fx-note"));
    }
    wrap.append(usFxSec("mcard", "Message cards", ...cardKids));
    // the text
    const lhOpts = [["0", "Normal"], ["120", "1.2"], ["135", "1.35"], ["150", "1.5"], ["165", "1.65"], ["180", "1.8"], ["200", "2"]];
    if (x.lh && !lhOpts.some(([v]) => +v === x.lh)) lhOpts.push([String(x.lh), (x.lh / 100).toFixed(2)]);
    const wtOpts = [["0", "Normal"], ["300", "Light"], ["500", "Medium"], ["600", "Semi-bold"], ["700", "Bold"], ["800", "Extra bold"]];
    if (x.wt === 400) wtOpts.push(["400", "Regular (400)"]);
    wrap.append(usFxSec("mtx", "Message text style",
      select("Font", "mtx-font", HiveTheme.MS_FONT_KEYS.map((f) => [f, HiveTheme.MS_FONTS[f][0]]), x.font, (v) => { x.font = v; }),
      range("Size", "mtx-size", x, "size", 80, 140, "%"),
      select("Weight", "mtx-wt", wtOpts, String(x.wt), (v) => { x.wt = +v; }),
      select("Line height", "mtx-lh", lhOpts, String(x.lh), (v) => { x.lh = +v; }),
      range("Letter spacing (1/100 em)", "mtx-ls", x, "ls", -3, 12, ""),
      select("Shadow", "mtx-sh", [["none", "None"], ["soft", "Soft shadow"], ["outline", "Outline"]], x.shadow, (v) => { x.shadow = v; }),
      checksL("Style", check("Italic", x.it, (on) => { x.it = on; }, "mtx-it"), check("Uppercase", x.up, (on) => { x.up = on; }, "mtx-up")),
      autoColor("My message text", "The theme's text colour", x, "mineC", st.c.text, "mtx-mc"),
      autoColor("Others' message text", "The theme's text colour", x, "otherC", st.c.text, "mtx-oc"),
      autoColor("Links", "The theme's link colour", x, "link", t.link, "mtx-ln"),
      usP("Fonts are the ones already on the device (nothing is downloaded), so they can look a little different elsewhere. The size is a share of Appearance → Chat font size. Every colour is moved toward a readable one until it is 4.5:1 against what is behind it. Code blocks keep their own font. The message text gradient and its glow are under Effects → Message text.", "us-desc us-fx-note")));
    const f = keepK && wrap.querySelector(`[data-k="${keepK}"]`);
    if (f) (f.matches("input, select, button") ? f : f.querySelector("input, select") || f).focus();
  };
  render();
  return wrap;
}

// The live preview of the theme editor as a panel you can make bigger (drag the corner, double-click it
// for the usual size), and on wide screens float as a window over the editor (drag its title bar, or
// arrow keys on it) or dock again. Its size and place are this device's (tedLay).
function usTedPreview(pv, grid, checks) {
  const lay = tedLay();
  const wrap = mkEl("div", { class: "us-ted-pvw" });
  const wide = () => !matchMedia("(max-width: 860px)").matches;
  const setH = (h) => { lay.h = Math.round(Math.min(640, Math.max(160, h))); wrap.style.setProperty("--ted-pv-h", lay.h + "px"); };
  const place = () => {
    const on = lay.float && wide();
    wrap.classList.toggle("float", on);
    grid.classList.toggle("pv-float", on);
    floatBtn.textContent = on ? "Dock" : "Float";
    floatBtn.title = on ? "Put the preview back next to the settings" : "Float the preview as a window you can move over the editor";
    floatBtn.setAttribute("aria-pressed", String(on));
    if (!on) { wrap.style.left = wrap.style.top = wrap.style.width = ""; return; }
    const w = Math.min(lay.w, innerWidth - 16);
    if (lay.x < 0 || lay.y < 0) { lay.x = innerWidth - w - 24; lay.y = 72; }
    lay.x = Math.round(Math.min(Math.max(8, lay.x), innerWidth - w - 8)); lay.y = Math.round(Math.min(Math.max(8, lay.y), innerHeight - 80));
    wrap.style.left = lay.x + "px"; wrap.style.top = lay.y + "px"; wrap.style.width = w + "px";
  };
  const save = () => tedLaySave({ h: lay.h, float: lay.float, x: lay.x, y: lay.y, w: lay.w });
  const btn = (text, title, onclick) => mkEl("button", { type: "button", class: "us-ted-pvb", text, title, "aria-label": title, onclick });
  const floatBtn = btn("Float", "", () => { lay.float = !lay.float; place(); save(); });
  const head = mkEl("div", { class: "us-ted-pvh" },
    mkEl("span", { class: "us-ted-pvt", tabindex: "0", text: "Live preview", title: "While floating: drag here to move it (or arrow keys)" }),
    mkEl("span", { class: "us-ted-pvz", role: "group", "aria-label": "Preview size" }, // (redesign) − and + as one small segmented control
      btn("−", "Make the preview smaller", () => { setH(lay.h - 40); save(); }),
      btn("+", "Make the preview bigger", () => { setH(lay.h + 40); save(); })),
    floatBtn);
  const title = head.firstChild;
  // moving it while it floats
  title.onpointerdown = (e) => {
    if (e.button || !wrap.classList.contains("float")) return;
    e.preventDefault();
    try { title.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX - lay.x, sy = e.clientY - lay.y;
    title.onpointermove = (ev) => { lay.x = ev.clientX - sx; lay.y = ev.clientY - sy; place(); };
    title.onpointerup = title.onpointercancel = () => { title.onpointermove = null; save(); };
  };
  title.onkeydown = (e) => {
    if (!wrap.classList.contains("float")) return;
    const d = e.shiftKey ? 40 : 10, mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (!mv) return;
    e.preventDefault(); lay.x += mv[0]; lay.y += mv[1]; place(); save();
  };
  // the resize corner: height (and width while floating); arrow keys too; double-click: the usual size
  const grip = mkEl("button", { type: "button", class: "us-ted-pvr", title: "Drag to resize the preview (arrow keys too); double-click for the usual size", "aria-label": "Resize the preview (arrow keys)" });
  grip.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault();
    try { grip.setPointerCapture(e.pointerId); } catch {}
    const sx = e.clientX, sy = e.clientY, h0 = lay.h, w0 = wrap.getBoundingClientRect().width;
    grip.onpointermove = (ev) => { setH(h0 + ev.clientY - sy); if (wrap.classList.contains("float")) { lay.w = Math.round(Math.min(1400, Math.max(280, w0 + ev.clientX - sx))); place(); } };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; save(); };
  };
  grip.onkeydown = (e) => {
    const d = e.shiftKey ? 60 : 20, mv = { ArrowUp: [0, -d], ArrowDown: [0, d], ArrowLeft: [-d, 0], ArrowRight: [d, 0] }[e.key];
    if (!mv) return;
    e.preventDefault(); setH(lay.h + mv[1]);
    if (mv[0] && wrap.classList.contains("float")) { lay.w = Math.min(1400, Math.max(280, lay.w + mv[0])); place(); }
    save();
  };
  grip.ondblclick = () => { setH(210); lay.w = 460; place(); save(); };
  // the readability list rides along under the preview (docked, sticky and floating); it can be folded away
  const rd = checks && mkEl("details", { class: "us-ted-rd" }, mkEl("summary", {}, mkEl("span", { class: "us-fx-t", text: "Readability" }), mkEl("span", { class: "us-fx-sum" })), checks);
  if (rd) {
    rd.open = lay.open.rd !== false;
    rd.ontoggle = () => tedLaySave({ open: { ...tedLay().open, rd: rd.open } });
  }
  wrap.append(head, pv, ...(rd ? [rd] : []), grip);
  setH(lay.h);
  queueMicrotask(place);
  tedPlace = { wrap, place }; // one window resize listener for every editor (below): only the open one is kept
  return wrap;
}
// the open theme editor's preview placing; the one listener lets go of a closed editor on the next resize
let tedPlace = null;
addEventListener("resize", () => {
  if (!tedPlace) return;
  if (!tedPlace.wrap.isConnected) { tedPlace = null; return; }
  tedPlace.place();
});
// the divider between the settings and the preview: drag it (or arrow keys) to give either more room
function usTedDivider(grid) {
  const d = mkEl("div", { class: "us-ted-div", role: "separator", tabindex: "0", "aria-orientation": "vertical", "aria-label": "Width of the settings column (arrow keys)", "aria-valuemin": "25", "aria-valuemax": "75", title: "Drag to make the settings or the preview wider; double-click to reset" });
  const set = (v, keepIt) => {
    v = Math.min(0.75, Math.max(0.25, v));
    grid.style.setProperty("--ted-l", v.toFixed(3) + "fr"); grid.style.setProperty("--ted-r", (1 - v).toFixed(3) + "fr");
    d.setAttribute("aria-valuenow", String(Math.round(v * 100)));
    d._v = v;
    if (keepIt) tedLaySave({ split: v });
  };
  set(tedLay().split);
  d.onpointerdown = (e) => {
    if (e.button) return;
    e.preventDefault();
    try { d.setPointerCapture(e.pointerId); } catch {}
    const r = grid.getBoundingClientRect();
    d.classList.add("on");
    d.onpointermove = (ev) => set((ev.clientX - r.left) / r.width);
    d.onpointerup = d.onpointercancel = () => { d.onpointermove = null; d.classList.remove("on"); set(d._v, true); };
  };
  d.onkeydown = (e) => {
    const v = { ArrowLeft: d._v - 0.03, ArrowRight: d._v + 0.03, Home: 0.25, End: 0.75 }[e.key];
    if (v === undefined) return;
    e.preventDefault(); set(v, true);
  };
  d.ondblclick = () => set(0.55, true);
  return d;
}

// The custom theme editor, in box: a few base colours, everything else derived (theme.js), with a
// live preview and the contrast checks. th: {id ("" = new), name, c: {bg, panel, text, accent, on, box,
// boxLine, sb}, scroll: {size, shape, show}, fx: effects (theme.js normFx) or null, keep: values kept
// while a switch is off (theme.js normKeep) or null}. A stored theme (prefs.themes) can be passed as it is.
function usThemeEditor(box, th) {
  const fx0 = th.fx2 !== undefined ? HiveTheme.themeFx(th) : HiveTheme.normFx(th.fx);
  const keep0 = th.fx2 !== undefined ? HiveTheme.themeKeep(th) : th.keep || null;
  const st = { name: th.name, c: { ...th.c }, scroll: HiveTheme.normScroll(th.scroll), fx: fx0 ? JSON.parse(JSON.stringify(fx0)) : null, keep: keep0 ? JSON.parse(JSON.stringify(keep0)) : {},
    ms: JSON.parse(JSON.stringify(HiveTheme.normMs(HiveTheme.themeMs(th)) || { bub: HiveTheme.MS_BUB, txt: HiveTheme.MS_TXT })) }; // (message style) always whole while editing
  if (!st.ms.card) st.ms.card = { ...HiveTheme.MS_CARD }; // (message cards, also whole; a stored theme keeps them in mc)
  box.textContent = "";
  box.hidden = false;
  const nid = usId();
  const nameIn = mkEl("input", { id: nid, class: "us-input", maxLength: 30, autocomplete: "off", value: st.name });
  const pv = mkEl("div", { class: "us-ted-pv" });
  const report = mkEl("div", { class: "us-ted-checks" });
  const rows = mkEl("div", { class: "us-ted-cols" });
  const colours = mkEl("div", { class: "us-ted-part us-ted-colours" }); // (redesign) the base colours, the optional ones, Scrollbars
  const autoRows = []; // optional colours: while "automatic", their picker shows what's used instead
  // unsaved changes: what Save would store, against what was stored
  const snap = () => { const f = HiveTheme.normFx(st.fx); return JSON.stringify([HiveTheme.cleanName(st.name), HiveTheme.normColors(st.c), HiveTheme.normScroll(st.scroll), f, HiveTheme.normKeep(st.keep, f), HiveTheme.normMs(st.ms)]); };
  let saved = th.id ? snap() : "";
  const hint = mkEl("span", { class: "us-ted-dirty", role: "status" });
  const bar = mkEl("div", { class: "us-ted-bar" });
  const markDirty = () => {
    const dirty = snap() !== saved;
    bar.classList.toggle("dirty", dirty);
    const prim = bar.querySelector("button.primary");
    if (prim) prim.classList.toggle("save-hl", dirty || !th.id); // (redesign) like the other save bars: the button that saves stands out
    const text = !th.id ? "New theme: not saved yet" : dirty ? "Unsaved changes" : "No unsaved changes";
    if (hint.textContent !== text) hint.textContent = text;
  };
  nameIn.oninput = () => { st.name = nameIn.value; markDirty(); };
  const draw = () => {
    const t = HiveTheme.derive(st.c, null, st.scroll), fx = HiveTheme.normFx(st.fx);
    pv.textContent = ""; pv.append(usMini(t, null, fx, HiveTheme.normMs(st.ms))); // the theme's own look (no personal override)
    for (const r of autoRows) if (!st.c[r.k]) r.set(r.shown(t));
    tedSums(rows, st); // (redesign) what each folded section holds
    report.textContent = "";
    const list = HiveTheme.checks(t, fx, st.ms);
    const low = list.filter(([, r, min]) => r < min);
    // WCAG AA for normal text: 4.5:1. Text on the background or panels is what the warning is about
    const hard = list.slice(0, 2).filter(([, r, min]) => r < min);
    if (hard.length) report.append(mkEl("p", { class: "us-warn", role: "alert", itext: "⚠ " + hard.map(([l, r]) => `${l}: ${r.toFixed(1)}:1`).join(", ") + ". That's below 4.5:1 (WCAG AA), so messages will be hard to read. Make the text and background colours further apart." }));
    else if (low.length) report.append(mkEl("p", { class: "us-warn soft", text: "Readable, but: " + low.map(([l, r, min]) => `${l.toLowerCase()} ${r.toFixed(1)}:1 (aim for ${min}:1)`).join(", ") + "." }));
    report.append(mkEl("ul", { class: "us-kv us-ratios" }, list.map(([l, r, min]) => mkEl("li", {}, mkEl("span", { class: "us-kv-k", text: l, title: l }),
      usPill(r.toFixed(1) + ":1 " + (r >= min ? "✓" : "✗"), r >= min ? "ok" : "bad")))));
    // (redesign) the folded Readability list still says how it stands, in words (not only a colour)
    const rsum = report.closest("details") && report.closest("details").querySelector(".us-fx-sum");
    if (rsum) { rsum.textContent = low.length ? `${low.length} to check` : `All ${list.length} pass`; rsum.classList.toggle("bad", !!hard.length); rsum.classList.toggle("warn", !hard.length && !!low.length); }
    markDirty();
  };
  // one colour: the picker plus its #hex, kept in step
  // auto: [tick box text, (tokens) => the colour used while it's ticked] for an optional colour
  const colorRow = (k, label, auto) => {
    const id = usId();
    const pick = mkEl("input", { type: "color", id, class: "us-color", value: st.c[k] || "#000000" });
    const hex = mkEl("input", { class: "us-hex", maxLength: 7, value: st.c[k] || "", autocomplete: "off", spellcheck: false, "aria-label": label + " as a hex code" });
    const set = (v) => { pick.value = v; hex.value = v; hex.classList.remove("bad"); };
    const after = () => { draw(); if (st.onDraw) st.onDraw(); };
    pick.oninput = () => { st.c[k] = pick.value; hex.value = pick.value; hex.classList.remove("bad"); after(); };
    hex.oninput = () => {
      const v = hex.value.trim().toLowerCase(), m = /^#?([0-9a-f]{6})$/.exec(v);
      hex.classList.toggle("bad", !m);
      if (m) { st.c[k] = "#" + m[1]; pick.value = st.c[k]; after(); }
    };
    const kids = [mkEl("label", { class: "us-row-title", for: id, text: label }), mkEl("div", { class: "us-ted-ctl" }, pick, hex)];
    if (auto) {
      const aid = usId();
      const a = mkEl("input", { type: "checkbox", id: aid });
      a.checked = !st.c[k];
      const sync = () => { pick.disabled = hex.disabled = a.checked; };
      a.onchange = () => { st.c[k] = a.checked ? "" : pick.value; sync(); after(); };
      sync();
      kids.push(mkEl("label", { class: "check us-ted-auto", for: aid }, a, mkEl("span", { text: auto[0] })));
      autoRows.push({ k, set, shown: auto[1] });
    }
    return mkEl("div", { class: "us-ted-row" }, ...kids);
  };
  colours.append(usTedHead("Colours", "Muted text, lines, hover, the red and green and the scrollbars are worked out from these, so they stay readable."),
    colorRow("bg", "Background"), colorRow("panel", "Panels"), colorRow("text", "Text"), colorRow("accent", "Accent"),
    colorRow("on", "Text on the accent", ["Pick automatically", (t) => t.onAccent]),
    colorRow("box", "Message box", ["Same as panels", (t) => t.box]),
    colorRow("boxLine", "Message box border", ["Same as the accent", (t) => t.boxFocus]));
  // Scrollbars: the thumb's colour, then width, shape and when it shows (theme.js normScroll)
  const sbOpt = (k, label, opts) => {
    const id = usId();
    return mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: id, text: label }),
      usSelect(id, opts, st.scroll[k], (v) => { st.scroll[k] = v; draw(); }));
  };
  colours.append(usFxSec("sb", "Scrollbars", // (redesign) folded like the effects' sections, with what is set in its title row
    colorRow("sb", "Thumb", ["Automatic (from the text and background)", (t) => t.scrollThumb]),
    sbOpt("size", "Width", [["thin", "Thin"], ["normal", "Normal"]]),
    sbOpt("shape", "Style", [["round", "Rounded"], ["square", "Square"]]),
    sbOpt("show", "Show", [["always", "Always"], ["scrolling", "Only while scrolling or pointed at"]])));
  const nameRow = mkEl("div", { class: "us-ted-part us-ted-name" }, mkEl("div", { class: "us-ted-row" }, mkEl("label", { class: "us-row-title", for: nid, text: "Name" }), nameIn));
  rows.append(nameRow, colours);
  rows.append(usFxBlock(st, () => draw()));
  rows.append(usMsBlock(st, () => draw())); // bubbles and message text (message style)
  const close = () => { box.hidden = true; box.textContent = ""; };
  // Save and the rest stay in view at the bottom while the editor scrolls (us-ted-bar)
  const btns = mkEl("div", { class: "us-btns" },
    usBtn(th.id ? "Save and use" : "Create and use", () => {
      const id = saveCustomTheme({ id: th.id, name: st.name, c: st.c, scroll: st.scroll, fx: st.fx, keep: st.keep, ms: st.ms });
      if (!id) return toast(`You have ${HiveTheme.MAX_THEMES} themes: delete one first`);
      // the page redraws right away, so the outcome is a toast: kept only if the browser really stored it
      if (store.get(PREFS_KEY) !== JSON.stringify(prefs)) return toast("Not saved: this browser's storage is full. It's in use until you reload");
      toast(`Theme "${themeName("c:" + id)}" saved` + (account.token ? " (syncs to your account)" : ""));
      usRenderSection({ keepScroll: true });
    }, "primary"),
    usBtn("Cancel", close, "ghost"),
    usBtn("Copy code", () => copy(HiveTheme.encode({ name: st.name, c: st.c, scroll: st.scroll, fx: st.fx, ms: st.ms }),
      HiveTheme.msOn(HiveTheme.normMs(st.ms)) ? `Theme code copied, with its ${HiveTheme.normFx(st.fx) ? "effects and " : ""}message style (an older Hive can't add it: it needs this version)`
        : !HiveTheme.normFx(st.fx) ? "Theme code copied: paste it to a friend"
          : HiveTheme.isV1(HiveTheme.normFx(st.fx)) ? "Theme code copied, with its effects (a Hive from before effects can't add it)"
            : "Theme code copied, with its effects (an older Hive can't add it: it needs this version)")),
    th.id && usBtn("Delete", async () => {
      if (!(await confirmBox({ title: `Delete "${th.name}"?`, text: "It goes on all your devices. Anyone you shared its code with keeps their copy.", ok: "Delete" }))) return;
      deleteCustomTheme(th.id);
      toast("Theme deleted");
      usRenderSection({ keepScroll: true });
    }, "us-danger"));
  bar.append(hint, btns);
  const left = mkEl("div", { class: "us-ted-main" }, rows);
  const side = mkEl("div", { class: "us-ted-side" });
  const grid = mkEl("div", { class: "us-ted-grid" });
  side.append(usTedPreview(pv, grid, report));
  grid.append(left, usTedDivider(grid), side);
  box.append(mkEl("h3", { class: "us-h", text: th.id ? "Edit theme" : "New theme" }), grid, bar);
  draw();
  nameIn.focus({ preventScroll: true }); // first: a focus() stops a smooth scroll that is under way
  box.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

// Background: none, a colour, a gradient or one of your pictures (this device only), with dim,
// blur and (whole app) panel opacity. redraw: the preview at the top of Appearance.
function usWallBlock(box, redraw) {
  box.textContent = "";
  const w = prefs.bg, t = HiveTheme.resolve(S.theme, prefs.themes).t;
  const again = () => { redraw(); usWallBlock(box, redraw); };
  // redraws the block, keeping the focus on the same control (values are fixed keys or [a-z0-9] ids)
  const change = (patch) => {
    const a = document.activeElement;
    const sel = a && box.contains(a) ? (a.type === "radio" ? `input[type=radio][value="${a.value}"]` : a.classList.contains("us-switch") ? "input.us-switch" : a.type === "color" ? "input[type=color]" : "") : "";
    setWall(patch); again();
    const f = sel && box.querySelector(sel);
    if (f) f.focus({ preventScroll: true });
  };
  box.append(usH("Background"), usP("Behind your messages. A layer of the theme's background colour goes over it, so text stays readable."));
  const kind = mkEl("div", { class: "us-seg", role: "radiogroup", "aria-label": "Background" });
  const gname = usId();
  for (const [k, label] of [["none", "None"], ["solid", "Colour"], ["grad", "Gradient"], ["img", "Picture"]]) {
    const id = usId();
    const r = mkEl("input", { type: "radio", name: gname, id, value: k });
    r.checked = w.k === k;
    r.onchange = () => {
      if (!r.checked) return;
      if (k !== "img" || prefs.bg.img) return change({ k });
      HiveTheme.listImgs().then((l) => change({ k, img: l.length ? l[l.length - 1].id : "" })); // the newest picture
    };
    kind.append(r, mkEl("label", { for: id, text: label }));
  }
  box.append(kind);
  if (w.k === "solid") {
    const id = usId();
    const c = mkEl("input", { type: "color", id, class: "us-color", value: w.c });
    c.oninput = () => { setWall({ c: c.value }, false); redraw(); };
    c.onchange = () => change({ c: c.value });
    box.append(usRow({ title: "Colour", id, ctl: c }));
  }
  if (w.k === "grad") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Gradient" });
    const gn = usId();
    for (const [k, v] of Object.entries(HiveTheme.GRADS)) {
      const id = usId();
      const r = mkEl("input", { type: "radio", name: gn, id, value: k, class: "us-tcard-in" });
      r.checked = w.g === k;
      r.onchange = () => { if (r.checked) change({ g: k }); };
      const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
      sw.style.background = HiveTheme.gradCss(k);
      g.append(mkEl("div", { class: "us-wcard" + (w.g === k ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: v.name }))));
    }
    box.append(g);
  }
  if (w.k === "img") {
    const g = mkEl("div", { class: "us-wgrid", role: "radiogroup", "aria-label": "Your pictures" });
    const file = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif", hidden: true,
      onchange: () => { const f = file.files && file.files[0]; file.value = ""; if (f) usAddWall(f); } });
    box.append(g, mkEl("div", { class: "us-btns" }, usBtn("Add a picture…", () => file.click()), usBtn("Paste", usPasteWall), file),
      usP(HiveTheme.guest ? "Pictures stay in this tab only: they're gone when you close or reload it." : `Pictures stay on this device: never uploaded, never synced. Your other devices show no background for them. Up to ${HiveTheme.MAX_IMGS}; you can also paste one with Ctrl+V.`));
    HiveTheme.listImgs().then((list) => {
      if (!g.isConnected) return;
      if (!list.length) { g.append(usP("No pictures yet.", "us-desc us-empty")); return; }
      const gn = usId();
      for (const im of list) {
        const id = usId();
        const r = mkEl("input", { type: "radio", name: gn, id, value: im.id, class: "us-tcard-in" });
        r.checked = w.img === im.id;
        r.onchange = () => { if (r.checked) change({ img: im.id }); };
        const sw = mkEl("span", { class: "us-wsw", "aria-hidden": "true" });
        sw.style.background = `url("${im.url}") center / cover`; // an object URL from theme.js
        const del = mkEl("button", { type: "button", class: "us-wdel", title: "Remove this picture", "aria-label": "Remove this picture", ico: "x", onclick: async () => {
          await HiveTheme.delImg(im.id).catch(() => {});
          if (prefs.bg.img === im.id) setWall({ img: "" });
          again();
        } });
        g.append(mkEl("div", { class: "us-wcard" + (w.img === im.id ? " on" : "") }, r, mkEl("label", { for: id }, sw, mkEl("span", { text: im.w && im.h ? `${im.w}×${im.h}` : "Picture" })), del));
      }
    });
  }
  if (w.k === "none") return;
  const floor = HiveTheme.dimFloor(HiveTheme.wallSamples(w), t);
  const aid = usId(), did = usId(), bid = usId(), oid = usId();
  box.append(
    usRow({ title: "Behind the whole app", id: aid, desc: "Off: only behind the chat. On: the channel list and member list let it show through too.",
      ctl: usSwitch(aid, w.all, (on) => change({ all: on })) }),
    usRow({ title: "Dim", id: did, desc: floor ? `At least ${floor}% with this theme and background, so text stays readable.` : "How much of the theme's background colour goes over it.",
      ctl: usRange(did, floor, 95, Math.max(w.dim, floor), "%", (v) => { setWall({ dim: v }, false); redraw(); }, (v) => setWall({ dim: v })) }),
    usRow({ title: "Blur", id: bid, desc: "Softens a busy picture behind the text.",
      ctl: usRange(bid, 0, 24, w.blur, "px", (v) => { setWall({ blur: v }, false); redraw(); }, (v) => setWall({ blur: v })) }));
  if (w.all) box.append(usRow({ title: "Panel opacity", id: oid, desc: "100%: the channel and member lists stay solid.",
    ctl: usRange(oid, 60, 100, w.op, "%", (v) => { setWall({ op: v }, false); redraw(); }, (v) => setWall({ op: v })) }));
}

// --- Notifications
function usNotifications(el) {
  const p = "Notification" in window ? Notification.permission : "unsupported";
  const notifCtl = p === "granted" ? usPill("On", "ok") : p === "denied" ? usPill("Blocked", "bad") : p === "unsupported" ? usPill("Not available")
    : usBtn("Turn on", async () => { await askNotify(); usRenderSection({ keepScroll: true }); }, "primary");
  el.append(usH("Desktop notifications"), usP("Your browser's popups, while Hive isn't the window in front."),
    usRow({ title: "Popups for new messages", ctl: notifCtl,
      desc: p === "granted" ? "You get a popup for new messages while Hive isn't in front."
        : p === "denied" ? "Your browser blocks them for this site. Allow notifications in the site settings (the icon left of the address), then reload."
          : p === "unsupported" ? "This browser can't show notifications." : "Get a popup for new messages while Hive isn't in front. Your browser will ask first." }));
  usSounds(el); // (settings regroup) Sounds was its own page
  const lid = usId(), did = usId();
  el.append(usHr(), usH("When you're notified"), usP("Which messages notify you, also on Do not disturb."),
    usRow({ title: "Default for servers you join", id: lid, desc: "Servers you're already in keep their own setting.",
      ctl: usSelect(lid, Object.entries(LEVELS), prefs.notif.d, (v) => { setDefaultLevel(v); toast("Servers you join: " + LEVELS[v]); }) }),
    usRow({ title: "Let /important through Do not disturb", id: did, desc: "Messages sent with /important (and important channels) still notify you while you're on Do not disturb.",
      ctl: usSwitch(did, prefs.dndImportant, (on) => { prefs.dndImportant = on; savePrefs(); }) }));
  // keywords
  const kid = usId();
  const kw = mkEl("textarea", { id: kid, class: "us-text", rows: 4, placeholder: "release\nbeekeeping\nmy nickname" });
  kw.value = prefs.keywords.join("\n");
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save keywords", disabled: true });
  kw.oninput = () => { save.disabled = kw.value === prefs.keywords.join("\n"); };
  const kwBar = saveBar(save, { dirty: () => kw.value !== prefs.keywords.join("\n") });
  el.append(usHr(), usH("Keyword alerts"),
    mkEl("form", { class: "us-form", onsubmit: (e) => { e.preventDefault(); setKeywords(kw.value); kw.value = prefs.keywords.join("\n"); save.disabled = true; kwBar.saveCheck(); } },
      mkEl("label", { class: "us-row-title", for: kid, text: "Words that notify you like an @mention" }),
      usP("One word or phrase per line, any case. Matching words are highlighted, and notify you unless the channel is set to Nothing."),
      kw, kwBar));
  // per server
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  el.append(usHr(), usH("Notifications per server"),
    usP("Per channel: right-click it → Notify me. Nothing still lets /important messages through."));
  if (!servers.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  for (const s of servers) {
    const id = usId();
    el.append(usRow({ title: s.name, id, cls: "us-row-tight", ctl: usSelect(id, Object.entries(LEVELS), serverLevel(s.id), (v) => { setLevel("s", s.id, v); toast(`${s.name}: ${LEVELS[v]}`); }) }));
  }
  el.append(usHr(), usP(`To keep it calm, Hive alerts you (popup and sound) at most once per channel or thread every ${ALERT_COOLDOWN / 1000} seconds: a burst of messages gives one ding.`, "us-desc us-note"));
}

// --- Sounds: a section of Notifications & Sounds (settings regroup; the old "sounds" id lands here, US_ALIAS)
function usSounds(el) {
  const oid = usId(), vid = usId();
  el.append(usHr(), usH("Sounds"), usP("The sound Hive plays for a notification, and how loud."),
    usRow({ title: "Notification sounds", id: oid, desc: "Hive plays its own sound (never the system one). Do not disturb silences it.",
    ctl: usSwitch(oid, S.sound, (on) => setSoundOn(on)) }));
  const hasCustom = !!store.get("hive-sound-custom");
  const play = (k, label) => mkEl("button", { type: "button", class: "icon-btn us-play", title: "Play " + label, "aria-label": "Play " + label, text: "▶", onclick: () => previewSound(k) });
  const opts = Object.entries(SOUNDS).filter(([k]) => k !== "custom" || hasCustom)
    .map(([k, d]) => { const label = k === "custom" ? "My own sound" : d.label; return [k, label, "", play(k, label)]; });
  el.append(usRadios("Sound", opts, soundPref.name, (k) => setSoundName(k)));
  el.append(mkEl("div", { class: "us-btns" }, usBtn(hasCustom ? "Upload a different sound…" : "Upload my own sound…", () => uploadSound(() => usRenderSection({ keepScroll: true })))),
    usP("A short mp3, ogg or wav up to 400 KB. It stays in this browser."));
  el.append(usRow({ title: "Volume", id: vid, desc: "Plays the sound when you let go.",
    ctl: usRange(vid, 0, 100, Math.round(soundPref.vol * 100), "%", null, (v) => setSoundVol(v / 100)) }));
  el.append(usP("On/off syncs with your Hive account; the chosen sound and the volume stay in this browser.", "us-desc us-note"));
}

// --- Status
function usStatus(el) {
  const dot = (k) => mkEl("span", { class: "us-st us-st-" + k, "aria-hidden": "true" });
  el.append(usRadios("Status", [
    ["online", STATUSES.online, "Turns Idle by itself after 10 minutes away.", dot("online")],
    ["idle", STATUSES.idle, "", dot("idle")],
    ["dnd", STATUSES.dnd, "No notification popups or sounds.", dot("dnd")],
    ["invisible", STATUSES.invisible, "You show as offline, but can still read and send.", dot("invisible")],
  ], prefs.status, (k) => setStatus(k), "us-status"));
  // custom status, inline
  const c = prefs.custom || { t: "", e: "", until: 0 };
  const eid = usId(), tid = usId(), xid = usId();
  const emoji = mkEl("input", { id: eid, class: "us-cs-emoji", maxLength: 16, placeholder: "🙂", autocomplete: "off", "aria-label": "Status emoji" });
  emoji.value = c.e;
  const text = mkEl("input", { id: tid, class: "us-cs-text", maxLength: 80, placeholder: "What's up?", autocomplete: "off" });
  text.value = c.t;
  const quick = mkEl("div", { class: "cs-quick us-cs-quick" });
  for (const e of CS_EMOJI) quick.append(mkEl("button", { type: "button", text: e, title: e, "aria-label": "Use " + e, onclick: () => { emoji.value = e; text.focus(); } }));
  emojify(quick);
  const sel = usSelect(xid, CS_EXPIRY.map(([v, label]) => [v, label]), prefs.custom && !c.until ? "never" : "today", () => {});
  const err = mkEl("p", { class: "acc-err", hidden: true, role: "alert" });
  const now = prefs.custom ? mkEl("div", { class: "us-card us-cs-now" }, mkEl("span", { class: "us-desc", text: "Now: " }), customLine(prefs.custom),
    prefs.custom.until ? mkEl("span", { class: "us-desc", text: " · clears " + (new Date(prefs.custom.until).toDateString() === new Date().toDateString() ? "at " + fmtTime(new Date(prefs.custom.until)) : fmtWhen(prefs.custom.until)) }) : null) : null;
  const form = mkEl("form", { class: "us-form", noValidate: true, onsubmit: (e) => {
    e.preventDefault();
    const ev = emoji.value.trim(), em = ev ? oneEmoji(ev) : "";
    if (ev && !em) { err.textContent = "Use a single emoji (or leave it empty)."; err.hidden = false; return; }
    err.hidden = true;
    if (!em && !clean(text.value, 80)) { setCustom(null); toast("Custom status cleared"); }
    else { setCustom({ t: text.value, e: em || "", until: csUntil(sel.value) }); toast("Custom status set"); }
    usRenderSection({ keepScroll: true });
  } },
    mkEl("label", { class: "us-row-title", for: tid, text: "Custom status" }),
    usP("Shows under your name in the member list, for everyone in your servers (encrypted, like your name)."),
    now,
    mkEl("div", { class: "us-cs-row" }, emoji, text), quick,
    mkEl("div", { class: "us-cs-row us-cs-after" }, mkEl("label", { for: xid, class: "us-row-title", text: "Clear after" }), sel),
    err,
    saveBar(mkEl("button", { type: "submit", class: "primary", text: "Save status" }), {
      before: prefs.custom && usBtn("Clear status", () => { setCustom(null); toast("Custom status cleared"); usRenderSection({ keepScroll: true }); }, "ghost"),
      discard: () => usRenderSection({ keepScroll: true }) }));
  el.append(usHr(), form);
}

// --- Keybinds (read-only) and Language & time
function usKeybinds(el) {
  el.append(usP("Keyboard shortcuts in Hive. They can't be changed (yet)."), shortcutTable());
}
function usLanguage(el) {
  el.append(usH("Language"), usP(`Hive is in English for now. Dates follow your browser's language (${navigator.language || "default"}).`));
  const d = new Date(); d.setHours(14, 5, 0, 0);
  const sample = (o) => d.toLocaleTimeString([], o);
  el.append(usHr(), usRadios("Time format", [
    ["auto", "Automatic", "Your browser's format: " + sample({ hour: "2-digit", minute: "2-digit" })],
    ["24", "24-hour", sample({ hour: "2-digit", minute: "2-digit", hour12: false })],
    ["12", "12-hour", sample({ hour: "numeric", minute: "2-digit", hour12: true })],
  ], prefs.clock, (v) => { setClock(v); toast("Time format saved"); }));
}

function cbLayEditor() {
  const wrap = mkEl("div", { class: "cb-lay" });
  let lists = { bar: [], dr: [] };
  const els = () => cbSlotEls("main");
  const move = (id, side, before) => { CB_ED.focus = id; cbLayMove(id, side, before, [...lists.bar, ...lists.dr]); };
  const how = (id, h) => {
    const side = lists.bar.includes(id) ? "bar" : "dr", l = lists[side], i = l.indexOf(id);
    if (h === "left" && i > 0) move(id, side, l[i - 1]);
    else if (h === "right" && i >= 0 && i < l.length - 1) move(id, side, l[i + 2] || null);
    else if (h === "bar" && side === "dr") move(id, "bar", lists.bar[0] || null);
    else if (h === "dr" && side === "bar") move(id, "dr", null);
  };
  const menu = (t) => {
    const id = t.dataset.slot, side = lists.bar.includes(id) ? "bar" : "dr", l = lists[side], i = l.indexOf(id), r = t.getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, [
      { title: cbName(id, els().get(id)) },
      side === "dr" ? { label: "Move to the bar", icon: "down", tip: "Ctrl+Shift+↓", run: () => how(id, "bar") }
        : { label: "Move to the drawer", icon: "chevup", tip: "Ctrl+Shift+↑", run: () => how(id, "dr") },
      { label: "Move left", icon: "back", tip: "Ctrl+Shift+←", disabled: i <= 0, run: i > 0 ? () => how(id, "left") : null },
      { label: "Move right", icon: "→", tip: "Ctrl+Shift+→", disabled: i >= l.length - 1, run: i < l.length - 1 ? () => how(id, "right") : null },
    ], t);
  };
  const ctx = {
    zones: () => [...wrap.querySelectorAll(".cb-lay-list")].map((z) => ({ side: z.dataset.side, el: z, items: [...z.querySelectorAll(".cb-tile")] })),
    drop: (id, side, before) => move(id, side, before),
    menu,
  };
  const draw = () => {
    const a = document.activeElement, keep = CB_ED.focus || (a && wrap.contains(a) && a.dataset.slot) || "";
    CB_ED.focus = "";
    const m = els(), l = cbLay();
    const off = Object.keys(CB_SW).filter((id) => !prefs.chat[CB_SW[id]]);
    // what can show in the main box: built-in slots not switched off (the 🧩 only while a plugin has entries), plugins' pins
    const avail = new Set([...Object.keys(CB_SLOTS).filter((id) => !off.includes(id) && (id !== "plugins" || (m.get(id) && !m.get(id).hidden))),
      ...[...m.keys()].filter((id) => id.startsWith("pl:") && !m.get(id).hidden)]);
    lists = { bar: l.bar.filter((id) => avail.has(id)), dr: l.dr.filter((id) => avail.has(id)) };
    for (const id of avail) if (!lists.bar.includes(id) && !lists.dr.includes(id)) lists.dr.push(id);
    const tile = (id, side, i, n) => {
      const b = m.get(id), name = cbName(id, b);
      const ico = CB_SLOTS[id] ? CB_SLOTS[id][3] : (b && b.dataset.ico) || "puzzle";
      const t = mkEl("button", { type: "button", class: "cb-tile", "data-slot": id, title: name + ": drag it, or click for Move options",
        "aria-label": `${name}, ${side === "bar" ? "in the bar" : "in the drawer"}, ${i + 1} of ${n}. Opens Move options; Ctrl+Shift+arrows move it` },
      ico ? mkEl("span", { class: "cb-tile-ico", "aria-hidden": "true" }, icon(ico)) : mkEl("span", { class: "cb-tile-ico cb-tile-gif", "aria-hidden": "true", text: "GIF" }),
      mkEl("span", { class: "cb-tile-name", text: name }));
      t.onclick = () => menu(t);
      t.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!(CBD.arm && CBD.arm.touch)) menu(t); });
      t.addEventListener("keydown", (e) => {
        if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return;
        const h = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "dr", ArrowDown: "bar" }[e.key];
        if (h) { e.preventDefault(); e.stopPropagation(); how(id, h); }
      });
      cbDragWire(t, ctx);
      return t;
    };
    const zone = (side, label, hint) => mkEl("div", { class: "cb-lay-zone" },
      mkEl("div", { class: "cb-lay-label", text: label }),
      mkEl("div", { class: "cb-lay-list", "data-side": side, role: "group", "aria-label": label },
        lists[side].length ? lists[side].map((id, i) => tile(id, side, i, lists[side].length)) : mkEl("span", { class: "cb-lay-empty", text: hint })));
    const reset = mkEl("button", { type: "button", class: "cb-lay-reset", ico: "undo", text: "Reset to default", disabled: !prefs.chat.cbLay,
      onclick: () => { setChat("cbLay", ""); toast("Message box buttons are back to the default"); } });
    wrap.replaceChildren(...[
      zone("bar", "In the bar", "Nothing: every button is in the drawer."),
      zone("dr", "In the drawer (the ^ button)", "Empty: drag buttons here to tuck them away."),
      off.length ? usP("Switched off below, so in neither place: " + off.map((id) => CB_SLOTS[id][2]).join(", ") + ".", "us-desc cb-lay-off") : null,
      mkEl("div", { class: "cb-lay-btns" }, reset)].filter(Boolean));
    if (keep) { const f = wrap.querySelector(`.cb-tile[data-slot="${CSS.escape(keep)}"]`); if (f) f.focus({ preventScroll: true }); }
  };
  CB_ED.draw = draw; CB_ED.wrap = wrap;
  draw();
  return wrap;
}

// ---- Settings → Chat box
function usChatbox(el) {
  const c = prefs.chat;
  const sw = (key, title, desc, redraw = false, after = null) => {
    const id = usId();
    return usRow({ title, desc, id, ctl: usSwitch(id, c[key], (on) => { setChat(key, on, redraw); if (after) after(on); }) });
  };
  // sending
  el.append(usRadios("Sending", [
    ["send", "Enter sends", "Shift+Enter makes a new line."],
    ["ctrl", "Ctrl+Enter sends", "Enter makes a new line (⌘+Enter on a Mac)."],
  ], c.enter, (v) => setChat("enter", v)));
  const lid = usId();
  el.append(usRow({ title: "Ask before sending long messages", id: lid, desc: "Shows the message and asks first when it's longer than this, in every server.",
    ctl: usSelect(lid, [["0", "Never"], ["500", "Over 500 characters"], ["1000", "Over 1,000 characters"], ["1500", "Over 1,500 characters"]], String(c.long), (v) => setChat("long", Number(v))) }),
  sw("typing", "Send a typing indicator", "Others see \"… is typing\" while you write. Off: you type unseen."));

  // preview before sending
  el.append(usHr(), usH("Preview before sending"),
    usP("Per server, conversation or group: before each message goes out you see it exactly as it will look (formatting, greentext, mentions, emoji, attachments, the reply, a disappearing timer, /silent or /important) and confirm it. Handy where you don't want to annoy someone or give the wrong idea. Also in the server's menu, and a \"🔎 Preview on\" chip in the message box shows when it's on."));
  const servers = railOrder().map((id) => S.servers.get(id)).filter(Boolean);
  const dms = dmList();
  if (!servers.length && !dms.length) el.append(usP("You're not in any servers yet.", "us-desc us-empty"));
  for (const s of [...servers, ...dms]) {
    const id = usId();
    el.append(usRow({ title: s.dm ? (s.dm.kind === "dm" ? "💬 " : "👥 ") + dmTitle(s) : s.name, id, cls: "us-row-tight", ctl: usSwitch(id, pvOn(s), (on) => setPv(s, on)) }));
  }

  // (settings regroup) Greentext moved to Messages (usGreentext)
  // helpers
  el.append(usHr(), usH("While you type"), usP("Suggestions and helpers in the message box."),
    sw("mention", "@mention suggestions", "A list of names when you type @."),
    sw("emojiSug", ":emoji: suggestions", "A list of emoji when you type :name."),
    sw("emojiType", "Turn :name: into emoji", "Typing or sending :fire: makes it 🔥."),
    sw("emoticons", "Turn :) into emoji", "Text faces become emoji when you send: :) 🙂  :D 😄  ;) 😉  :P 😛  :( 🙁  <3 ❤️. Not in `code`."),
    sw("slash", "Slash command hints", "The list of commands when you type /. The commands work either way."),
    sw("spell", "Spellcheck", "Your browser underlines spelling mistakes."),
    sw("drafts", "Keep drafts per channel", "Unsent text stays in each channel and thread until you come back (in this browser). Off: the box empties when you switch, and saved drafts are deleted.", false,
      (on) => { if (!on) for (const key of store.keys("hive-draft-")) store.del(key); }),
    (() => { const id = usId(); return usRow({ title: "Formatting preview under the box", id, desc: "The same as the formatting preview button: shows how your formatting will look while you type.",
      ctl: usSwitch(id, mdPreview.on, (on) => { if (mdPreview.on !== on) togglePreview(); }) }); })());

  // buttons and size
  el.append(usHr(), usH("Message box"), usP("Which buttons the box shows, where, and how tall it grows."),
    mkEl("div", { class: "us-row-title cb-lay-title", text: "Buttons: the bar and the drawer" }), // (composer drawer)
    usP("The buttons right of the text sit in the bar or in the drawer, the ^ button that opens a small panel of icons (like the hidden icons next to the Windows clock). Drag them between the two and to reorder, here or in the message box itself, or click one for Move options. A dot on ^ means something in there is on, like a ⏱ timer. When the window is narrow, what doesn't fit in the bar goes into the drawer by itself. The thread panel uses the same layout."),
    cbLayEditor(),
    sw("bAttach", "Add files button", "Pasting and dropping files works either way."),
    sw("bGif", "GIF button", ""),
    sw("bEmoji", "Emoji button", ""),
    sw("bPoll", "Poll button", "/poll works either way."),
    sw("bCheck", "Checklist button", "/checklist works either way."),
    sw("bFmt", "Formatting preview button", ""),
    sw("bSend", "Send button", "On touch screens it always shows."));
  const hid = usId();
  el.append(
    usRow({ title: "Box height before it scrolls", id: hid, desc: "How tall the box grows for long messages. Its text size is in Accessibility → Text size.",
      ctl: usSelect(hid, [["120", "Small (about 5 lines)"], ["180", "Normal (about 8 lines)"], ["280", "Tall (about 12 lines)"], ["420", "Very tall (about 18 lines)"]].concat([120, 180, 280, 420].includes(c.maxH) ? [] : [[String(c.maxH), c.maxH + " px"]]), String(c.maxH), (v) => setChat("maxH", Number(v))) }));
  // (settings regroup) "Messages, for you" moved to Messages, "Text size in the box" to Accessibility
  el.append(usHr(), usP("How messages look (formatting, big emoji, embeds, file previews, greentext) is in Messages. These settings sync with your Hive account. An older Hive version that saves your settings keeps them as they were here.", "us-desc us-note"));
}

// ---- Settings → AI keys
function usAi(el) {
  const c = aiConf(), P = AI_PROVIDERS[c.p];
  const save = () => { aiSave(c); usRenderSection({ keepScroll: true }); };
  el.append(usP("Your own key for an AI provider. Hive doesn't use it by itself: plugins you allow to \"Use your AI key\" (like the AI helper, which writes drafts and catches you up on what you missed) send their requests through Hive with it. They never see the key."));
  el.append(mkEl("div", { class: "us-card ai-privacy" },
    mkEl("b", { text: "Your key stays on this device" }),
    mkEl("p", { class: "us-desc", text: (GUEST ? "In this guest tab it's kept only in this tab. " : "It's kept only in this browser. ")
      + "It isn't saved in your Hive account, isn't synced to your other devices, isn't in settings exports and never goes to Hive's database. "
      + "Requests go straight from this browser to the provider, who bills you. Anyone who can use this browser profile could read the key, so give it a spending limit." }),
    mkEl("p", { class: "us-desc", text: "What a plugin sends with it leaves the encrypted chat and goes to the provider: what you type for it, and the messages it may read if you allowed that." })));
  const pid = usId();
  el.append(usHr(), usRow({ title: "Provider", id: pid, ctl: usSelect(pid, Object.entries(AI_PROVIDERS).map(([id, p]) => [id, p.label]), c.p, (v) => { c.p = v; save(); }) }));
  if (P.fake) el.append(usRow({ title: "API key", desc: "None: demo mode makes up a marked fake answer in this browser. Nothing is sent anywhere." })); // (demo mode only)
  else if (c.keys[c.p]) {
    const k = c.keys[c.p];
    el.append(usRow({ title: "API key", desc: `Saved on this device: ${k.slice(0, Math.min(7, k.length - 4))}…${k.slice(-4)}`,
      ctl: usBtn("Remove key", () => { delete c.keys[c.p]; aiSave(c); usRenderSection({ keepScroll: true }); toast("Key removed from this device"); }, "us-danger") }));
  } else {
    const kid = usId();
    const inp = mkEl("input", { id: kid, type: "password", class: "us-input ai-key", placeholder: P.hint, autocomplete: "off", spellcheck: "false", "aria-label": P.label + " API key" });
    inp.setAttribute("autocapitalize", "none");
    const add = () => {
      const v = inp.value.trim();
      if (!v) return inp.focus();
      if (v.length > 400 || !/^[\x21-\x7e]+$/.test(v)) return toast("That doesn't look like an API key");
      c.keys[c.p] = v; inp.value = "";
      save(); toast("Key saved on this device only");
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } };
    el.append(usRow({ title: "API key", id: kid, desc: c.p === "anthropic" ? "Make one at console.anthropic.com → API keys." : `From your ${P.label.replace(/ \(.*/, "")} account.`,
      ctl: mkEl("div", { class: "ai-key-row" }, inp, usBtn("Save", add, "primary")) }));
  }
  const mid = usId();
  if (P.models) el.append(usRow({ title: "Model", id: mid, desc: P.fake ? "" : "Haiku is fast and cheap, and plenty for chat messages.", ctl: usSelect(mid, P.models, c.model, (v) => { c.models[c.p] = v; save(); }) }));
  else {
    const inp = mkEl("input", { id: mid, class: "us-input", value: c.model, placeholder: "model id", autocomplete: "off", spellcheck: "false" });
    inp.onchange = () => { const v = inp.value.trim(); if (v && !/^[\w.:/@+-]{1,120}$/.test(v)) { toast("That isn't a model id"); return; } c.models[c.p] = v; aiSave(c); };
    el.append(usRow({ title: "Model", id: mid, desc: `The exact model id your ${P.label.replace(/ \(.*/, "")} account offers.`, ctl: inp }));
  }
  el.append(usHr(), usH("Plugins that may use it"));
  const users = Object.values(plReg().list).filter((rec) => Array.isArray(rec.granted) && rec.granted.includes("ai:generate"));
  for (const rec of users) el.append(usRow({ title: (rec.manifest && rec.manifest.name) || rec.id, desc: rec.on ? "On" : "Off (Settings → Plugins)", ctl: usBtn("Permissions…", () => plPermsFlow(rec.id)) }));
  if (!users.length) el.append(usP("None yet. The AI helper plugin writes drafts for you (the ✨ button, /ai) and summarizes what you missed (Catch up)."),
    mkEl("div", { class: "us-btns" }, mkEl("button", { type: "button", class: "primary", ico: "search", text: "Browse plugins", onclick: () => plGallery() })));
  el.append(usP("Plugins can only use the key where the channel allows the AI helper (Channel settings → AI, off by default; in DMs and groups the ⋯ menu), never in user-only channels, and never as a server plugin."));
}

return { usProfile, usPrivacy, usData, usAppearance, usAccessibility, usMessages, usNotifications, usStatus, usKeybinds, usLanguage, usChatbox, usAi };
});

import { FALLBACK_EMOJI, QUICK } from "../core/constants.js";
import { isTouch, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojiGlyph, normEmoji, oneEmoji } from "./emoji-packs.js";
import { icon } from "./icons.js";
import { dragDown, floatHost, placeFloat } from "../kit/float.js";
import { setEmojiDraw } from "../kit/menu-rows.js";
import { closeMenu, menuAsSheet, popOpened } from "../kit/menu.js";
import { cur } from "../render/render.js";
import { loadShortcodes, shortcodesWanted } from "./shortcodes.js";
import { normQr, prefs, savePrefs } from "../settings/prefs.js";
import { CEMO_ONE, cemoGlyph, cemoPickItems, cemoPickSec, cemoTok } from "../server/emoji.js";

// ---------- an emoji in a menu ----------
// a standard emoji (drawn in my style when the menu is emojified), or a server's own as its picture
export const emojiChip = (e) => (cemoTok(e) ? cemoGlyph(cemoTok(e)) : document.createTextNode(e));
setEmojiDraw((b, e) => {
  const tok = cemoTok(e);
  b.append(emojiChip(e));
  b.title = tok ? ":" + CEMO_ONE.exec(tok)[1] + ":" : e;
  if (tok) b.setAttribute("aria-label", b.title); else b.dataset.e = e; // (:name: on hover: emoji-hover.js)
});

// ---------- quick reactions ----------
// The six emoji at the top of a message's menu (right-click, long-press, the ⋯ button; threads too: all messageMenu)
// follow Settings → Messages → Quick reactions (prefs.qr, synced, see normQr). "My most used" counts the reactions I
// add on this device (hive-react-counts, not synced: an account save per reaction would be too much, and two devices
// would overwrite each other's counts): {emoji: score}; each new reaction first makes every score 2 % smaller, then adds
// 1 to its own, so old habits fade slowly (to half after about 35 reactions). At most QR_KEEP emoji, scores with 2
// decimals: a few hundred bytes. No timers: it only changes when I react. Read from storage each time (tiny), so another
// tab's reactions and another person signing in on this browser are never mixed up by a cached copy.
const QR_COUNTS = "hive-react-counts", QR_KEEP = 24, QR_DECAY = 0.98;
const qrOk = (e) => oneEmoji(e) === e || !!cemoTok(e);
function qrCounts() {
  const o = store.json(QR_COUNTS, {}), c = {};
  if (o && typeof o === "object" && !Array.isArray(o)) for (const [e, n] of Object.entries(o)) if (qrOk(e) && Number.isFinite(n) && n > 0) c[e] = Math.min(1e4, n);
  return c;
}
export function qrCount(e) {
  e = oneEmoji(e) || cemoTok(e);
  if (!e) return;
  const next = {};
  for (const [k, n] of Object.entries(qrCounts())) { const v = Math.round(n * QR_DECAY * 100) / 100; if (v >= 0.1) next[k] = v; }
  next[e] = Math.round(((next[e] || 0) + 1) * 100) / 100;
  store.set(QR_COUNTS, JSON.stringify(Object.fromEntries(Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, QR_KEEP))));
}
export function qrForget() { store.del(QR_COUNTS); }
// can e sit in s's row: an emoji anywhere, a server's own emoji only in that server
const qrUsable = (s, e) => !!oneEmoji(e) || (!!cemoTok(e) && !!s && !s.dm && !!(s.g && s.g.emoji && s.g.emoji.has(CEMO_ONE.exec(e)[2])));
// the row for s (default: the open server or DM): always six different emoji. What can't be used there, or is missing,
// becomes one of Hive's defaults (in "mine" in that slot's own place)
export function quickRow(s = cur()) {
  const q = prefs.qr;
  if (q.mode === "hive") return QUICK.slice();
  const out = q.mode === "mine" ? q.picks.map((e) => (qrUsable(s, e) ? e : null))
    : Object.entries(qrCounts()).sort((a, b) => b[1] - a[1]).map(([e]) => e).filter((e) => qrUsable(s, e)).slice(0, 6);
  while (out.length < 6) out.push(null);
  for (let i = 0; i < 6; i++) if (!out[i]) out[i] = QUICK.find((d) => !out.includes(d));
  return out;
}
export function setQr(patch) { prefs.qr = normQr({ ...prefs.qr, ...patch }); savePrefs(); }

// ---------- full emoji picker ----------
// Every Unicode emoji from emojibase-data (pinned version, checked with SRI), fetched the first time the picker opens.
const EMOJI_DATA = {
  url: "https://cdn.jsdelivr.net/npm/emojibase-data@16.0.3/en/compact.json",
  integrity: "sha384-H804zLYY1lvVk+UrOESN3ciovOecnk153QA/ycXujGbxvb6ohcSglh3GYaQNt3o2",
};
const EMOJI_GROUPS = [ // [emojibase group, heading, tab icon]; group 2 (bare skin tones / hair parts) is left out
  [0, "Smileys & emotion", "😀"], [1, "People & body", "👋"], [3, "Animals & nature", "🐻"], [4, "Food & drink", "🍔"],
  [5, "Travel & places", "✈️"], [6, "Activities", "⚽"], [7, "Objects", "💡"], [8, "Symbols", "🔣"], [9, "Flags", "🏁"],
];
const SKIN_MODS = ["", "1F3FB", "1F3FC", "1F3FD", "1F3FE", "1F3FF"];
const SKIN_NAMES = ["Default", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"];
const RECENT_MAX = 27;
export let emojiGroups = null, emojiLoading = null;
export const emojiNames = new Map();
export function loadEmojiData() {
  if (emojiGroups) return Promise.resolve(emojiGroups);
  if (!emojiLoading) emojiLoading = (async () => {
    const res = await fetch(EMOJI_DATA.url, { integrity: EMOJI_DATA.integrity, credentials: "omit" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const list = await res.json();
    const groups = EMOJI_GROUPS.map(([, label, icon], i) => ({ key: "g" + i, label, icon, items: [] }));
    const byGroup = new Map(EMOJI_GROUPS.map(([g], i) => [g, groups[i]]));
    list.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
    for (const e of list) {
      const grp = byGroup.get(e.group);
      if (!grp || typeof e.unicode !== "string") continue;
      const u = normEmoji(e.unicode);
      let skins = null;
      if (Array.isArray(e.skins)) {
        // per tone, the variant where every person has that tone
        skins = SKIN_MODS.map((mod, i) => {
          if (!i) return null;
          const sk = e.skins.find((x) => { const mods = String(x.hexcode).split("-").filter((h) => SKIN_MODS.includes(h)); return mods.length && mods.every((h) => h === mod); });
          if (sk) emojiNames.set(sk.unicode, sk.label);
          return sk ? sk.unicode : null;
        });
      }
      const emoticons = e.emoticon ? [].concat(e.emoticon).join(" ") : "";
      grp.items.push({ u, hex: e.hexcode, codes: [], order: e.order ?? 1e9, name: e.label, find: (e.label + " " + (e.tags || []).join(" ") + " " + emoticons).toLowerCase(), skins });
      emojiNames.set(u, e.label);
    }
    emojiGroups = groups;
    return groups;
  })().finally(() => { emojiLoading = null; });
  return emojiLoading;
}
export const recentEmoji = () => { const r = store.json("hive-emoji-recent", []); return Array.isArray(r) ? r.filter((e) => oneEmoji(e)).slice(0, RECENT_MAX) : []; };
function rememberEmoji(e) { store.set("hive-emoji-recent", JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, RECENT_MAX))); }
// Opens the picker as the current menu (so outside clicks / Escape close it): at a click or next to its button, like
// openMenu; on a phone along the bottom, over the keyboard. keep: stay open after a pick. The picker itself is drawn in
// the viewer's emoji style. own: false leaves out the open server's own emoji (where only a standard one can be kept: a
// channel's icon, a tag). none: {label, run}: a line under the search box that takes away the one there is now.
export function openEmojiPicker(at, { title, pick, keep = false, side = "bottom", own = true, none = null }) {
  closeMenu();
  let tone = Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const glyph = (u) => cemoGlyph(u) || emojiGlyph(u, S.emoji, true); // never a box: see canDraw (custom server emoji: their picture)
  const hand = (i) => "✋" + (i ? String.fromCodePoint(0x1F3FA + i) : "");

  const m = el("div", "ctx picker" + (menuAsSheet() ? " pk-sheet" : ""));
  m.setAttribute("role", "dialog"); m.setAttribute("aria-label", title || "Emoji");
  if (menuAsSheet()) m.append(el("div", "mn-grab"));
  const top = el("div", "pk-top");
  const search = el("input", "pk-search");
  search.type = "search"; search.placeholder = title === "React" ? "Search emoji to react with" : "Search emoji";
  search.setAttribute("aria-label", "Search emoji"); search.autocomplete = "off"; search.spellcheck = false;
  const skinBtn = el("button", "pk-skin"); skinBtn.type = "button";
  skinBtn.setAttribute("aria-haspopup", "true"); skinBtn.setAttribute("aria-expanded", "false");
  // the skin tones: a small pop-up of their own over the picker, anchored to the ✋ button
  const tones = el("div", "pk-tones"); tones.hidden = true;
  tones.setAttribute("role", "radiogroup"); tones.setAttribute("aria-label", "Skin tone");
  const tabs = el("div", "pk-tabs");
  const list = el("div", "pk-body");
  const foot = el("div", "pk-foot");
  top.append(search, skinBtn);
  m.append(top, tabs, list, foot, tones);
  if (none) { const b = el("button", "pk-none"); b.type = "button"; b.append(icon("x"), none.label); b.onclick = () => { closeMenu(); none.run(); }; top.after(b); }

  const drawSkinBtn = () => { skinBtn.textContent = ""; skinBtn.append(glyph(hand(tone))); skinBtn.title = "Skin tone: " + SKIN_NAMES[tone]; skinBtn.setAttribute("aria-label", skinBtn.title); };
  drawSkinBtn();
  const toneBtns = SKIN_NAMES.map((name, i) => {
    const b = el("button"); b.type = "button"; b.title = name; b.setAttribute("aria-label", name); b.setAttribute("role", "radio"); b.append(glyph(hand(i)));
    b.onclick = () => { tone = i; store.set("hive-skin", String(i)); closeTones(true); drawSkinBtn(); render(); };
    tones.append(b);
    return b;
  });
  // under the button, or above it when the picker has no room below (positioned inside the picker)
  const placeTones = () => {
    const p = m.getBoundingClientRect(), a = skinBtn.getBoundingClientRect(), r = tones.getBoundingClientRect();
    let t = a.bottom - p.top + 4;
    if (t + r.height > p.height - 4) t = Math.max(4, a.top - p.top - r.height - 4);
    tones.style.top = t + "px";
    tones.style.left = Math.max(4, Math.min(a.right - p.left - r.width, p.width - r.width - 4)) + "px";
  };
  const openTones = () => {
    toneBtns.forEach((b, i) => { b.classList.toggle("on", i === tone); b.setAttribute("aria-checked", String(i === tone)); b.tabIndex = i === tone ? 0 : -1; });
    tones.hidden = false; skinBtn.setAttribute("aria-expanded", "true");
    placeTones();
    toneBtns[tone].focus({ preventScroll: true });
  };
  function closeTones(back) {
    if (tones.hidden) return;
    const had = tones.contains(document.activeElement);
    tones.hidden = true; skinBtn.setAttribute("aria-expanded", "false");
    if (back && had) skinBtn.focus({ preventScroll: true });
  }
  skinBtn.onclick = () => { if (tones.hidden) openTones(); else closeTones(true); };
  skinBtn.onkeydown = (e) => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && tones.hidden) { e.preventDefault(); openTones(); } };
  tones.onkeydown = (e) => {
    const i = toneBtns.indexOf(document.activeElement), n = toneBtns.length;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n
      : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to >= 0) { e.preventDefault(); toneBtns[to].focus(); }
    else if (e.key === "Tab") { e.preventDefault(); closeTones(true); }
  };
  // Escape closes just the pop-up (the picker's own Escape is the document listener, after this one)
  m.addEventListener("keydown", (e) => { if (e.key === "Escape" && !tones.hidden) { e.preventDefault(); e.stopPropagation(); closeTones(true); } });
  // a click anywhere else in the picker closes it (outside the picker the whole picker closes)
  m.addEventListener("pointerdown", (e) => { if (!tones.hidden && !tones.contains(e.target) && !skinBtn.contains(e.target)) closeTones(false); });
  tones.addEventListener("focusout", (e) => { if (e.relatedTarget && !tones.contains(e.relatedTarget) && e.relatedTarget !== skinBtn) closeTones(false); });

  const hint = () => { foot.textContent = ""; foot.append(el("span", "pk-hint", title || "Emoji")); };
  const shown = (it) => (tone && it.skins && it.skins[tone]) || it.u;
  const secs = [];
  let seq = 0;
  // adds up to `max` more buttons to a section; returns true once it is complete
  const fill = (sec, max = Infinity) => {
    if (sec.filled) return true;
    const frag = document.createDocumentFragment();
    const end = Math.min(sec.items.length, sec.done + max);
    for (; sec.done < end; sec.done++) {
      const it = sec.items[sec.done];
      const u = shown(it);
      const b = el("button", "pk-e"); b.type = "button"; b.dataset.e = u;
      const name = (u !== it.u && emojiNames.get(u)) || it.name || emojiNames.get(u) || "";
      if (name) { b.dataset.n = name; b.title = name; }
      if (it.codes && it.codes.length) b.dataset.c = ":" + it.codes[0] + ":";
      b.setAttribute("aria-label", name || u);
      b.append(glyph(u));
      frag.append(b);
    }
    sec.grid.append(frag);
    if (sec.done < sec.items.length) return false;
    sec.filled = true;
    sec.grid.style.minHeight = "";
    return true;
  };
  const addSection = (key, label, icon, items) => {
    const box = el("div", "pk-sec");
    const grid = el("div", "pk-grid");
    grid.style.minHeight = (menuAsSheet() ? Math.ceil(items.length / 8) * 44 : Math.ceil(items.length / 9) * 36) + "px"; // rough, until it's filled
    box.append(el("div", "pk-h", label), grid);
    list.append(box);
    const sec = { key, items, box, grid, done: 0, filled: false, tab: null };
    if (icon) {
      const t = el("button", "pk-tab"); t.type = "button"; t.title = label; t.setAttribute("aria-label", label);
      t.append(glyph(icon));
      t.onclick = () => {
        for (const o of secs) { fill(o); if (o === sec) break; }
        list.scrollTop = box.offsetTop;
        spy();
      };
      tabs.append(t);
      sec.tab = t;
    }
    secs.push(sec);
    return sec;
  };
  const spy = () => {
    let at = secs[0];
    for (const o of secs) if (o.box.offsetTop <= list.scrollTop + 8) at = o;
    for (const o of secs) if (o.tab) o.tab.classList.toggle("on", o === at);
  };
  const render = () => {
    const my = ++seq;
    list.textContent = ""; tabs.textContent = ""; secs.length = 0;
    list.scrollTop = 0;
    const words = search.value.trim().toLowerCase().replace(/:/g, " ").split(/\s+/).filter(Boolean); // ":sob:" works too
    tabs.hidden = words.length > 0;
    if (words.length) {
      const hits = [];
      for (const g of emojiGroups || []) for (const it of g.items) if (words.every((w) => it.find.includes(w))) hits.push(it);
      if (own) hits.unshift(...cemoPickItems(cur()).filter((it) => words.every((w) => it.find.includes(w)))); // (custom server emoji)
      const q = words.join(" ");
      const score = (it) => { const n = it.name.toLowerCase(); return n === q || it.codes.includes(q) ? 0 : n.startsWith(q) ? 1 : (" " + it.find).includes(" " + words[0]) ? 2 : 3; };
      hits.sort((a, b) => score(a) - score(b));
      const label = hits.length ? "Results" : emojiGroups ? "No emoji found" : "Loading emoji…";
      fill(addSection("search", label, null, hits.slice(0, 300)));
      return;
    }
    const rec = recentEmoji();
    if (own) cemoPickSec(addSection); // the open server's own emoji first (custom server emoji)
    addSection("recent", rec.length ? "Recently used" : "Frequently used", "🕘", (rec.length ? rec : quickRow().filter((u) => !cemoTok(u))).map((u) => ({ u })));
    if (emojiGroups) for (const g of emojiGroups) addSection(g.key, g.label, g.icon, g.items);
    else list.append(el("div", "pk-loading", "Loading emoji…"));
    fill(secs[0]);
    spy();
    // the rest in small chunks, so opening stays instant even when canDraw has to measure every emoji
    let i = 1;
    const step = () => {
      if (my !== seq || !m.isConnected || i >= secs.length) return;
      if (fill(secs[i], 80)) i++;
      setTimeout(step, 0);
    };
    step();
  };
  const fallback = () => {
    list.textContent = ""; tabs.textContent = ""; secs.length = 0;
    fill(addSection("fallback", "Emoji", "😀", FALLBACK_EMOJI.map((u) => ({ u }))));
  };

  const choose = (u) => {
    rememberEmoji(u);
    if (!keep) closeMenu();
    pick(u);
  };
  list.onclick = (e) => { const b = e.target.closest("button.pk-e"); if (b) choose(b.dataset.e); };
  list.addEventListener("scroll", spy, { passive: true });
  list.onpointerover = (e) => {
    const b = e.target.closest("button.pk-e");
    if (!b) return;
    foot.textContent = "";
    foot.append(glyph(b.dataset.e), el("span", "", b.dataset.n || ""), el("span", "pk-code", b.dataset.c || ""));
  };
  m.onpointerleave = hint;
  search.oninput = render;
  search.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); const b = list.querySelector("button.pk-e"); if (b) choose(b.dataset.e); }
  };

  // before render(): its background filling stops once the picker is gone. Over a dialog (Settings → Quick reactions):
  // inside it, like openMenu, or the modal dialog would cover it
  floatHost().append(m);
  if (menuAsSheet()) dragDown(m, closeMenu);
  hint();
  render();
  const vv = window.visualViewport;
  m._place = () => {
    const was = m.classList.contains("pk-sheet");
    m.classList.toggle("pk-sheet", menuAsSheet());
    if (was !== menuAsSheet()) setTimeout(() => { if (m.isConnected) m._place(); }, 80); // (the phone was turned: its button gets its new place a moment later)
    if (menuAsSheet()) {
      m.style.left = m.style.top = ""; // along the bottom, above the phone's keyboard while it is open
      m.style.bottom = (vv ? Math.max(0, innerHeight - vv.height - vv.offsetTop) : 0) + "px";
      m.style.maxHeight = vv ? Math.round(vv.height * 0.8) + "px" : "";
    } else { m.style.bottom = m.style.maxHeight = ""; placeFloat(m, at && at.isConnected !== false ? at : { x: innerWidth / 2 - 170, y: 8 }, { side }); }
    if (!tones.hidden) placeTones();
  };
  m._place();
  if (vv && menuAsSheet()) vv.addEventListener("resize", m._place);
  popOpened(m, { onclose: () => { if (vv) vv.removeEventListener("resize", m._place); } });
  if (!isTouch) search.focus({ preventScroll: true });
  if (shortcodesWanted()) loadShortcodes().catch(() => {}); // also loads the emoji data; adds :codes: to search
  if (!emojiGroups) {
    loadEmojiData().then(() => { if (m.isConnected) render(); }).catch((err) => {
      console.error(err);
      if (!m.isConnected) return;
      toast("Couldn't load the full emoji list");
      fallback();
    });
  }
}

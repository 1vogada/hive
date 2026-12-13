import { P } from "../shared/governance.js";
import { $, FALLBACK_EMOJI } from "../core/constants.js";
import { copy, isTouch, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojiGlyph } from "./emoji-packs.js";
import { iCan } from "../server/governance.js";
import { locked } from "../protected/keys.js";
import { chanIcon, openChannelSettings } from "../channels/settings.js";
import { isPostChan } from "../channels/forums.js";
import { channelInvite, cloneChannelFlow, openChanInfo } from "../channels/options.js";
import { cur, curChannel } from "../render/render.js";
import { channelSteps, placeChannel } from "../render/sidebar.js";
import { markRead, openServer } from "./navigation.js";
import { closeMenu, menuOpened, openMenu } from "./menus.js";
import {
  emojiGroups, emojiNames, loadEmojiData, quickRow, recentEmoji, rememberEmoji, SKIN_NAMES,
} from "./emoji-picker.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "./shortcodes.js";
import { exportChannelFlow } from "../chat/export.js";
import { moveToCategoryMenu } from "./context-menus.js";
import { deleteChannel, renameChannel, setTopic } from "../chat/flows.js";
import { canManageChannel, channelMode, channelModeMenu, MODE_INFO } from "../channels/notify-types.js";
import { levelMenuItem } from "../settings/notify-levels.js";
import { clearChannelFlow, mayClear } from "../channels/clear.js";
import { encryptChannelFlow, mayEncrypt } from "../channels/encrypt.js";
import { cemoGlyph, cemoPickItems, cemoPickSec, cemoTok } from "../server/emoji.js";
import { pluginChanItems } from "../plugins/surfaces.js";

// --- :name: on hover: emoji in messages, reaction chips, the picker and the menu's quick reactions.
// Reverse map emoji -> its first shortcode, built from the shortcode data on first use. Lookups ignore
// VS16 and skin tones (👍🏽 is :+1: too). The data loads on the first emoji hover; the title is set as
// the pointer comes in, so the browser's own tooltip shows it (and copy/paste and search see nothing new).
let emojiByKey = null;
const emojiKey = (u) => String(u).replace(/[️\u{1F3FB}-\u{1F3FF}]/gu, "");
function emojiCodeOf(u) {
  if (!shortcodes || !emojiGroups || !u) return null;
  if (!emojiByKey) {
    emojiByKey = new Map();
    for (const g of emojiGroups) for (const it of g.items) if (it.codes.length && !emojiByKey.has(emojiKey(it.u))) emojiByKey.set(emojiKey(it.u), it);
  }
  const it = emojiByKey.get(emojiKey(u));
  return it ? ":" + it.codes[0] + ":" : null;
}
// the hovered element that should get a :name: title, and the emoji it shows
function emojiHoverEl(t) {
  const r = t.closest(".react[data-e], .pk-e, .ctx .emojis button[data-e]");
  if (r) return { el: r, u: r.dataset.e };
  const e = t.closest("img.emoji, .emo");
  const text = e && e.closest(".text"); // message text (also big emoji-only messages)
  if (!text) return null;
  const titled = e.parentElement.closest("[title]"); // e.g. the 📌 "Pinned" tag: keep its own tooltip
  if (titled && text.contains(titled)) return null;
  return { el: e, u: e.tagName === "IMG" ? e.alt : e.textContent };
}
function emojiTitle(el, u) {
  const code = emojiCodeOf(u);
  if (el.classList.contains("react")) el.title = code ? `${code} — reacted by ${el.dataset.who || ""}` : el.dataset.who || "";
  else if (el.classList.contains("pk-e")) { el.title = code || el.dataset.n || ""; if (code) el.dataset.c = code; }
  else if (code) el.title = code;
}
function emojiHover(ev) {
  const t = ev.target;
  if (!(t instanceof Element)) return;
  const h = emojiHoverEl(t);
  if (!h || !h.u) return;
  if (shortcodes) return emojiTitle(h.el, h.u);
  if (shortcodesWanted()) loadShortcodes().then(() => { if (h.el.isConnected) emojiTitle(h.el, h.u); }).catch(() => {});
}
document.addEventListener("pointerover", emojiHover, true); // capture: before the picker's own footer update

// Opens the picker as the current menu (so outside clicks / Escape close it). keep: stay open after a pick.
// The picker itself is drawn in the viewer's emoji style.
export function openEmojiPicker(x, y, { title, pick, keep = false }) {
  closeMenu();
  let tone = Math.min(5, Math.max(0, parseInt(store.get("hive-skin"), 10) || 0));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const glyph = (u) => cemoGlyph(u) || emojiGlyph(u, S.emoji, true); // never a box: see canDraw (custom server emoji: their picture)
  const hand = (i) => "✋" + (i ? String.fromCodePoint(0x1F3FA + i) : "");

  const m = el("div", "ctx picker");
  m.setAttribute("role", "dialog"); m.setAttribute("aria-label", title || "Emoji");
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
    grid.style.minHeight = Math.ceil(items.length / 9) * 36 + "px"; // rough, until it's filled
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
      hits.unshift(...cemoPickItems(cur()).filter((it) => words.every((w) => it.find.includes(w)))); // (custom server emoji)
      const q = words.join(" ");
      const score = (it) => { const n = it.name.toLowerCase(); return n === q || it.codes.includes(q) ? 0 : n.startsWith(q) ? 1 : (" " + it.find).includes(" " + words[0]) ? 2 : 3; };
      hits.sort((a, b) => score(a) - score(b));
      const label = hits.length ? "Results" : emojiGroups ? "No emoji found" : "Loading emoji…";
      fill(addSection("search", label, null, hits.slice(0, 300)));
      return;
    }
    const rec = recentEmoji();
    cemoPickSec(addSection); // the open server's own emoji first (custom server emoji)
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
    if (e.key === "Enter") { e.preventDefault(); const b = list.querySelector("button.pk-e"); if (b) choose(b.dataset.e); }
  };

  // before render(): its background filling stops once the picker is gone. Over a dialog (Settings → Quick reactions):
  // inside it, like openMenu, or the modal dialog would cover it
  ([...document.querySelectorAll("dialog[open]")].pop() || document.body).append(m);
  hint();
  render();
  m._place = () => {
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
    m.style.top = Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y) + "px";
    if (!tones.hidden) placeTones();
  };
  m._place();
  menuOpened(m);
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

export function channelMenu(s, chId, x, y) {
  const c = s.channels.get(chId);
  if (!c) return;
  const steps = channelSteps(s, chId);
  const mc = iCan(s, P.MANAGE_CHANNELS);
  openMenu(x, y, [
    { title: chanIcon(s, c) + (chanIcon(s, c) === "#" ? "" : " ") + c.name },
    s.unread.get(chId) && { label: "Mark as read", icon: "✓", run: () => markRead(s, chId) },
    ...pluginChanItems(s, chId), // (plugins: ui:banner's channel menu entries, the AI helper's "Catch up…")
    levelMenuItem("c", s, chId, x, y),
    canManageChannel(s, s.me) && { label: `Notification type: ${MODE_INFO[channelMode(s, chId)].label}…`, icon: MODE_INFO[channelMode(s, chId)].icon || "🔔", run: () => channelModeMenu(s, chId, x, y) },
    { label: "Copy channel name", icon: "⧉", run: () => copy("#" + c.name, "Copied") },
    !isPostChan(s, chId) && { label: "Export messages…", icon: "⬇", run: () => exportChannelFlow(s, chId) },
    c.plain && { label: "How Claude reads this", icon: "🤖", run: () => toast("Tell Claude to read the unencrypted Hive channel. It uses the public key from config.js") },
    mayEncrypt(s, chId) && { label: "Encrypt channel…", icon: "lock", run: () => encryptChannelFlow(s, chId) }, // (encrypting an open channel)
    mc && "-",
    mc && steps.up && { label: "Move up", icon: "↑", run: () => placeChannel(s, chId, steps.up) },
    mc && steps.down && { label: "Move down", icon: "↓", run: () => placeChannel(s, chId, steps.down) },
    mc && s.cats.size && { label: "Move to category…", icon: "▤", run: () => moveToCategoryMenu(s, chId, x, y) },
    { label: "Channel settings", icon: "⚙", run: () => openChannelSettings(s, chId) },
    { label: "Channel info", icon: "ℹ️", run: async () => { if (S.current !== s.id || s.current !== chId) await openServer(s.id, chId); if (curChannel() && curChannel().id === chId) openChanInfo(); } }, // (channel features)
    mc && { label: "Clone channel", icon: "⧉", run: () => cloneChannelFlow(s, chId) },
    s.g && s.g.prot && !locked(s) && (!s.g.secured || iCan(s, P.CREATE_INVITE)) && { label: "Invite to this channel…", icon: "🔗", run: () => channelInvite(s, chId) },
    mc && { label: c.topic ? "Change topic" : "Set topic", icon: "💬", run: () => setTopic(s, chId) },
    mc && { label: "Rename channel", icon: "✎", run: () => renameChannel(s, chId) },
    mayClear(s, chId) && { label: "Clear channel…", icon: "🧹", danger: true, run: () => clearChannelFlow(s, chId) }, // (clearing a channel)
    mc && { label: "Delete channel", icon: "🗑", danger: true, run: () => deleteChannel(s, chId) },
  ], $("channelList").querySelector(`li[data-channel="${CSS.escape(chId)}"]`), "channel");
}

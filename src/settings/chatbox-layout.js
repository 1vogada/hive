import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { inviteCard, mkEl } from "../server/settings-dialog.js";
import { fillText } from "../render/highlight.js";
import { openMenu } from "../ui/menus.js";
import { prefs } from "./prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { usH, usHr, usId, usP, usRadios, usRow, usSelect, usSwitch } from "./page.js";
import { pvOn, setChat, setPv } from "./chatbox.js";
import { CB_SLOTS, CB_SW, CBD, cbDragWire, cbLay, cbLayMove, cbName, cbSlotEls } from "../composer/drawer.js";
import { mdPreview, togglePreview } from "../chat/extras.js";
import { msgChip } from "../chat/message-links.js";
import { dmList, dmTitle } from "../dm/names.js";

// ---- Settings → Chat box: the same layout as two rows of tiles, In the bar / In the drawer
export const CB_ED = { draw: null, wrap: null, focus: "" }; // the editor on screen; applyChat redraws it (a switch, a synced change)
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
export function usChatbox(el) {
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
// Greentext: the samples, my > lines, other people's (Settings → Messages; was in Chat box). sw: usMessages' switch row
export function usGreentext(el, sw) {
  const c = prefs.chat;
  const sample = (gt) => {
    const t = mkEl("div", { class: "text" });
    fillText(t, gt ? ">be me\n>open Hive\n>>1 (a post link)\nnormal text" : "> a quote\nnormal text", { gt });
    return mkEl("div", { class: "us-card cb-sample" }, mkEl("div", { class: "cb-sample-label", text: gt ? "Greentext" : "Quote" }), t);
  };
  el.append(usHr(), usH("Greentext (4chan style)"), usP("Lines that start with >: a quote, or green text that keeps the >."),
    mkEl("div", { class: "cb-samples" }, sample(false), sample(true)),
    sw("gt", "My > lines are greentext", "Lines you start with > go out green, with the > kept, instead of as a quote. It travels with the message, so everyone with a current Hive sees it the way you meant (older Hive versions show quotes). >>12345 links to message 12345: right-click a message → Quote as >>…", true),
    usRadios("Other people's > lines", [
      ["sender", "As the sender meant", "Greentext from people who write greentext, quotes from everyone else."],
      ["quote", "Always as quotes", ""],
      ["green", "Always as greentext", ""],
    ], c.gtView, (v) => setChat("gtView", v, true)));
}
// markdown off: the text as typed; links (and Hive message links / invites) and @mentions still work
const PLAIN_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(@[^\s@]{1,30})/g;
export function fillPlain(el, text) {
  let i = 0;
  for (const m of text.matchAll(PLAIN_RE)) {
    if (m.index > i) el.append(text.slice(i, m.index));
    let node;
    if (m[1]) {
      node = msgChip(m[0]) || inviteCard(m[0]);
      if (!node) { node = document.createElement("a"); node.href = m[0]; node.textContent = m[0]; node.target = "_blank"; node.rel = "noopener noreferrer"; }
    } else { node = document.createElement("span"); node.className = "at"; node.textContent = m[0]; }
    el.append(node);
    i = m.index + m[0].length;
  }
  if (i < text.length) el.append(text.slice(i));
}

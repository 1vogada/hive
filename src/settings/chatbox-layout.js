import { isTouch, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmBtn, fmGroup, fmKeys, fmLive, fmPick, fmRow, fmSelect, fmSwitch, fmTicks } from "../kit/form.js";
import { lsEmpty, lsFind } from "../kit/list.js";
import { serverPic } from "../render/render.js";
import { prefs } from "./prefs.js";
import { railOrder } from "../ui/server-folders.js";
import { MOD_KEY } from "./shortcuts.js";
import { usGo } from "./page.js";
import { keptWhere } from "./tab-messages.js";
import { pvOn, setChat, setPv } from "./chatbox.js";
import {
  CB_SLOTS, CB_SW, CBD, cbDragWire, cbLay, cbLayMove, cbName, cbSlotEls, cbSlotItems,
} from "../composer/drawer.js";
import { mdPreview, togglePreview } from "../chat/extras.js";
import { draftsLeft } from "../composer/drafts.js";
import { dmList, dmTitle, groupAvatarEl, peerAvatarEl } from "../dm/names.js";

// ---- the message box's buttons (composer/drawer.js), as a picture of the box: the drawer open above it, the bar in it. The
// tiles are dragged like the real buttons, or moved with a click (a menu) and Ctrl+Shift+arrows
export const CB_ED = { draw: null, wrap: null, focus: "" }; // the editor on screen; applyChat redraws it (a switch, a synced change)
function cbLayEditor(reset) {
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
    const id = t.dataset.slot, side = lists.bar.includes(id) ? "bar" : "dr", l = lists[side];
    openMenu(t, [...cbSlotItems({ side, i: l.indexOf(id), n: l.length, move: (h) => how(id, h) }),
      ...(CB_SW[id] ? ["-", { label: "Hide this button", hint: "It comes back under Buttons to show", icon: "eye-off", run: () => { setChat(CB_SW[id], false); showing(); } }] : [])],
    { kind: "slot", owner: t, head: { title: cbName(id, els().get(id)), sub: side === "dr" ? "In the drawer (the ^ button)" : "In the bar", icon: (CB_SLOTS[id] && CB_SLOTS[id][3]) || "grip" } });
  };
  const ctx = {
    zones: () => [...wrap.querySelectorAll(".cb-lay-list")].map((z) => ({ side: z.dataset.side, el: z, items: [...z.querySelectorAll(".cb-tile")] })),
    drop: (id, side, before) => move(id, side, before),
    menu,
  };
  // the arrow keys go from tile to tile: along the row, or to the nearest one above or below
  const walk = (e, t) => {
    const all = [...wrap.querySelectorAll(".cb-tile")], i = all.indexOf(t), by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) return all[(i + by + all.length) % all.length];
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return null;
    const r = t.getBoundingClientRect(), down = e.key === "ArrowDown";
    return all.map((x) => [x, x.getBoundingClientRect()]).filter(([, q]) => (down ? q.top >= r.bottom - 2 : q.bottom <= r.top + 2))
      .sort(([, a], [, b]) => (down ? a.top - b.top : b.bottom - a.bottom) || Math.abs(a.left + a.width / 2 - r.left - r.width / 2) - Math.abs(b.left + b.width / 2 - r.left - r.width / 2)).map(([x]) => x)[0];
  };
  const draw = () => {
    const a = document.activeElement, keep = CB_ED.focus || (a && wrap.contains(a) && a.dataset.slot) || "";
    CB_ED.focus = "";
    const c = prefs.chat, m = els(), l = cbLay(), off = Object.keys(CB_SW).filter((id) => !c[CB_SW[id]]);
    // what can show in the main box: built-in slots not switched off (the plugins' button only while a plugin has entries), plugins' pins
    const avail = new Set([...Object.keys(CB_SLOTS).filter((id) => !off.includes(id) && (id !== "plugins" || (m.get(id) && !m.get(id).hidden))),
      ...[...m.keys()].filter((id) => id.startsWith("pl:") && !m.get(id).hidden)]);
    lists = { bar: l.bar.filter((id) => avail.has(id)), dr: l.dr.filter((id) => avail.has(id)) };
    for (const id of avail) if (!lists.bar.includes(id) && !lists.dr.includes(id)) lists.dr.push(id);
    const tile = (id, side, i, n) => {
      const b = m.get(id), name = cbName(id, b), ico = CB_SLOTS[id] ? CB_SLOTS[id][3] : (b && b.dataset.ico) || "puzzle";
      const t = mkEl("button", { type: "button", class: "cb-tile", "data-slot": id, title: name + ": drag it, or click to move it",
        "aria-label": `${name}, ${side === "bar" ? "in the bar" : "in the drawer"}, ${i + 1} of ${n}. Enter opens its menu, Ctrl+Shift+arrows move it` },
      mkEl("span", { class: "cb-tile-ico" + (ico ? "" : " cb-tile-gif"), "aria-hidden": "true" }, ico ? icon(ico) : "GIF"), mkEl("span", { class: "cb-tile-name", text: (CB_SLOTS[id] || [])[4] || name }));
      t.onclick = () => menu(t);
      t.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!(CBD.arm && CBD.arm.touch)) menu(t); });
      t.addEventListener("keydown", (e) => {
        if (e.altKey || e.metaKey) return;
        const h = e.ctrlKey && e.shiftKey && { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "dr", ArrowDown: "bar" }[e.key], to = !e.ctrlKey && !e.shiftKey && walk(e, t);
        if (!h && !to) return;
        e.preventDefault(); e.stopPropagation();
        if (h) how(id, h); else to.focus();
      });
      cbDragWire(t, ctx);
      return t;
    };
    const n = lists.dr.length, cols = n <= 6 || n === 9 ? 3 : 4; // (as many in a row as in the real one: cbFit)
    const zone = (side, label, hint) => mkEl("div", { class: "cb-lay-list " + side + (lists[side].length ? "" : " none"), "data-side": side, role: "group", "aria-label": label, style: side === "dr" ? { "--cols": String(cols) } : null },
      lists[side].length ? lists[side].map((id, i) => tile(id, side, i, lists[side].length)) : mkEl("span", { class: "cb-lay-empty", text: hint }));
    const still = (ico, cls = "") => mkEl("span", { class: "cb-lay-i " + cls, "aria-hidden": "true" }, icon(ico));
    wrap.replaceChildren(mkEl("div", { class: "cb-lay-chat", "aria-hidden": "true" }, [[52, 84], [38, 60, 46]].map((w) => mkEl("span", {}, mkEl("i"), mkEl("span", {}, w.map((x) => mkEl("b", { style: { width: x + "%" } })))))),
      zone("dr", "In the drawer (the ^ button)", "Empty: drag a button up here to tuck it away."),
      mkEl("div", { class: "cb-lay-box" }, c.bAttach && still("attach"), mkEl("span", { class: "cb-lay-ph", text: "Message #hive-talk", "aria-hidden": "true" }), still("chevup", "chev"), zone("bar", "In the bar", "Drag a button here"), c.bSend && still("send", "go")));
    reset.disabled = !c.cbLay;
    if (keep) { const f = wrap.querySelector(`.cb-tile[data-slot="${CSS.escape(keep)}"]`); if (f) f.focus({ preventScroll: true }); }
  };
  let showing = () => {}; // draws the ticks under it again
  wrap.ticks = (f) => { showing = f; };
  CB_ED.draw = draw; CB_ED.wrap = wrap;
  draw();
  return wrap;
}
function buttonsCard() {
  const reset = fmBtn({ label: "Reset", icon: "undo", small: true, tip: "Every button back where Hive puts it", run: () => { setChat("cbLay", ""); const t = lay.querySelector(".cb-tile"); if (t) t.focus({ preventScroll: true }); toast("Message box buttons are back to the default"); } }), lay = cbLayEditor(reset); // (nothing to reset now: the focus goes to the first button)
  return fmGroup({ title: "Message box buttons", act: reset, desc: `Drag a button into the box or up into the drawer, or ${isTouch ? "tap" : "click"} it.`,
    more: "The ^ button opens the drawer: a small panel of icons above the box, like the hidden icons next to the Windows clock. A dot on ^ means that something in there is on, like a timer. What doesn't fit in a narrow window goes into the drawer by itself. You can drag the buttons in the message box itself too, and threads use the same layout. With the keyboard: Ctrl + Shift + arrow keys move a button, on a touch screen hold it first." },
  lay,
  fmLive((again) => { lay.ticks(again); return fmRow({ title: "Buttons to show", stack: true, more: "Pasting and dropping files, /poll and /checklist work without their buttons too. On a touch screen the send button always shows.",
    ctl: fmTicks({ look: "chips", label: "Buttons to show", options: [["bAttach", "Add files"], ["bGif", "GIF"], ["bEmoji", "Emoji"], ["bPoll", "Poll"], ["bCheck", "Checklist"], ["bFmt", "Formatting preview"], ["bSend", "Send"]],
      on: ["bAttach", "bGif", "bEmoji", "bPoll", "bCheck", "bFmt", "bSend"].filter((k) => prefs.chat[k]), set: (k, on) => { setChat(k, on); } }) }); }),
  boxHeight());
}
function boxHeight() {
  const now = prefs.chat.maxH, list = [["120", "Small, about 5 lines"], ["180", "Normal, about 8 lines"], ["280", "Tall, about 12 lines"], ["420", "Very tall, about 18 lines"]];
  return fmSelect({ title: "Box height before it scrolls", desc: "How tall the box grows while you write a lot.", value: String(now), options: list.some(([v]) => v === String(now)) ? list : [...list, [String(now), now + " px"]], set: (v) => { setChat("maxH", Number(v)); } });
}

// ---- where I confirm each message first (prefs.chat.pv): the servers and conversations as switches, those that are on on top
function previewCard() {
  let q = "", all = false;
  const list = [...railOrder().map((id) => S.servers.get(id)).filter(Boolean), ...dmList()].sort((a, b) => pvOn(b) - pvOn(a)), nameOf = (s) => (s.dm ? dmTitle(s) : s.name);
  const box = mkEl("div", { class: "fm-card pv-list" });
  const row = (s) => fmSwitch({ pic: s.dm ? (s.dm.kind === "dm" ? peerAvatarEl(s.dm.uid) : groupAvatarEl(s)) : serverPic(s, "avatar sm"), title: mkEl("span", {}, nameOf(s)), on: pvOn(s), set: (on) => { setPv(s, on, true); } });
  const draw = () => {
    const w = q.trim().toLowerCase(), hits = list.filter((s) => nameOf(s).toLowerCase().includes(w)), few = w || all || hits.length <= 9 ? hits : hits.slice(0, Math.max(7, hits.filter(pvOn).length));
    box.replaceChildren(...few.map(row), ...(few.length < hits.length ? [fmRow({ title: `Show all ${hits.length}`, icon: "down", go: () => { all = true; draw(); box.children[few.length].querySelector("input").focus(); } })] : []));
    if (!hits.length) box.append(list.length ? lsEmpty({ small: true, icon: "search", title: "Nothing found", text: "Try another name." }) : lsEmpty({ small: true, icon: "chat", title: "No servers yet", text: "Join one or make your own, then it is here." }));
  };
  draw();
  return fmGroup({ title: "Preview before sending", bare: true, desc: "Where you switch it on, you see each message exactly as it will look and confirm it before it goes out.",
    more: "With its formatting, greentext, mentions, emoji, attachments, the reply, a disappearing timer, /silent or /important. It is also in a server's menu, and \"Preview on\" in the message box shows when it is on." },
  list.length > 9 && lsFind({ label: "Search servers and conversations", input: (v) => { q = v; draw(); } }), box);
}

// ---- Settings → Chat box
export function usChatbox(el) {
  const sw = (key, title, desc, more = "", o = {}) => fmSwitch({ title, desc, more, on: prefs.chat[key], set: (on) => { setChat(key, on); if (o.after) o.after(on); } });
  el.append(
    fmPick({ title: "Sending", look: "pics", size: [300, 62], value: prefs.chat.enter, set: (v) => { setChat("enter", v); }, options: [
      { value: "send", label: "Enter sends", desc: "Shift + Enter makes a new line", pic: mkEl("span", { class: "cb-keys" }, fmKeys(["Enter"])) },
      { value: "ctrl", label: `${MOD_KEY} + Enter sends`, desc: "Enter makes a new line", pic: mkEl("span", { class: "cb-keys" }, fmKeys([MOD_KEY, "Enter"])) }] }),
    fmGroup({},
      fmSelect({ title: "Ask before sending long messages", desc: "You see the message once more first, in every server.", value: String(prefs.chat.long), options: [["0", "Never"], ["500", "Over 500 characters"], ["1000", "Over 1,000 characters"], ["1500", "Over 1,500 characters"]], set: (v) => { setChat("long", Number(v)); } }),
      sw("typing", "Show when you're typing", "Others see “… is typing” while you write.", "Off: you type unseen. You still see when others type.")),
    buttonsCard(),
    fmGroup({ title: "While you type" },
      sw("mention", "@name and #channel suggestions", "A list of people when you type @, of channels when you type #."),
      sw("emojiSug", ":emoji: suggestions", "A list of emoji when you type :name."),
      sw("slash", "Slash command hints", "The list of commands when you type /.", "The commands work either way."),
      sw("emojiType", "Turn :name: into emoji", "Typing or sending :fire: makes it 🔥."),
      sw("emoticons", "Turn :) into emoji", "Text faces become emoji when you send.", ":) 🙂  :D 😄  ;) 😉  :P 😛  :( 🙁  <3 ❤️. Not in `code`."),
      fmSwitch({ title: "Formatting preview under the box", desc: "How your **bold** and lists will look, while you type.", on: mdPreview.on, set: (on) => { if (mdPreview.on !== on) togglePreview(); } }),
      sw("spell", "Spellcheck", "Your browser underlines spelling mistakes."),
      sw("drafts", "Keep drafts per channel", "Text you haven't sent waits in its channel or thread, in this browser.", "An edit, attached files and what you picked for the message (a time, an effect, a timer) wait there too, until you reload Hive. Off: the box empties when you switch, and saved drafts are deleted.",
        { after: (on) => { if (on) return; for (const key of store.keys("hive-draft-")) store.del(key); draftsLeft(); } })),
    previewCard(),
    fmGroup({ foot: keptWhere() },
      fmRow({ title: "How messages look", icon: "chat", desc: "Layout, bubbles, formatting, greentext and quick reactions", go: () => usGo("messages") }),
      fmRow({ title: "Text size in the message box", icon: "access", desc: "With the size of messages, in Accessibility", go: () => usGo("accessibility", "Text size in the message box") })));
}

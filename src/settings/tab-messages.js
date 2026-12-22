import { $, QUICK } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojiGlyph } from "../ui/emoji-packs.js";
import { mkEl } from "../server/settings-dialog.js";
import { emojiNames, openEmojiPicker, qrForget, quickRow, setQr } from "../ui/emoji-picker.js";
import { prefs } from "./prefs.js";
import { resetLook, setLook } from "./appearance.js";
import { usBtn, usH, usHr, usId, usP, usRange, usRenderSection, usRow, usSelect, usSwitch } from "./page.js";
import { usPreviewBox } from "./tab-appearance.js";
import { usMsBubbleRows } from "./message-style.js";
import { setChat } from "./chatbox.js";
import { usGreentext } from "./chatbox-layout.js";
import { CEMO_ONE, cemoGlyph, cemoTok } from "../server/emoji.js";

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
export function usMessages(el) {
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
  el.append(sw("nstyle", "Name styles", "People can give their name its own colors and an effect. Off: names only have the color of their role.", true));
  el.append(sw("mfx", "Message effects", "Confetti, fireworks and the others play over the chat when a message comes with one. Off: only when you press the button under it. They never play by themselves while Animations is set to Reduce."),
    sw("swipe", "Swipe to reply", "On a touch screen, drag a message to the left to reply to it."));
  usGreentext(el, sw);
  usQuickReact(el); // (quick reactions)
  el.append(usHr(), usRow({ title: "Reset layout and text size", desc: "Compact mode, the space between message groups, Message text size and Animations (Accessibility) go back to how Hive starts.",
    ctl: usBtn("Reset", () => { resetLook(); usRenderSection({ keepScroll: true }); toast("Layout and text size reset"); }) }));
  el.append(usP("These settings sync with your Hive account. An older Hive version that saves your settings keeps them as they were here.", "us-desc us-note"));
}

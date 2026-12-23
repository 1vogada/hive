import { QUICK } from "../core/constants.js";
import { GUEST, isTouch, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojiGlyph } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmGroup, fmLive, fmPick, fmRow, fmSelect, fmSlider, fmSwitch } from "../kit/form.js";
import { lsSlots } from "../kit/list.js";
import { account } from "../account/accounts.js";
import { fillText } from "../render/highlight.js";
import { emojiNames } from "../ui/emoji-data.js";
import { qrForget, quickRow, setQr } from "../ui/quick-reactions.js";
import { openEmojiPicker } from "../ui/emoji-picker.js";
import { prefs } from "./prefs.js";
import { resetLook, setLook } from "./appearance.js";
import { usRenderSection } from "./page.js";
import { usPreviewBox } from "./tab-appearance.js";
import { msMineRows } from "./message-style.js";
import { setChat } from "./chatbox.js";
import { CEMO_ONE, cemoGlyph, cemoTok } from "../server/emoji.js";

// ---------- Settings → Messages: how messages look for me ----------
// prefs.look (compact, font, spacing), prefs.chat (md, jumbo, embeds...) and prefs.qr, by the same setters as everywhere.

// the two layouts as small pictures: groups with a picture beside them, or a line each
const layoutPic = (tight) => mkEl("span", { class: "ms-pic" + (tight ? " tight" : "") }, (tight ? [58, 74, 42, 66] : [58, 74]).map((w, i) => mkEl("span", {}, !tight && mkEl("i", { class: "av" }), mkEl("i", { class: "nm" }), mkEl("i", { style: `width:${w}%` }), !tight && !i && mkEl("i", { style: "width:46%" }))));

export function usMessages(el) {
  const pv = usPreviewBox(true);
  const sw = (key, title, desc, more = "", o = {}) => fmSwitch({ title, desc, more, on: prefs.chat[key], set: (on) => { setChat(key, on, true); pv.redraw(); }, ...o });
  el.append(pv.el,
    fmGroup({ title: "Layout", bare: true },
      fmPick({ look: "pics", size: [300, 74], label: "Layout", value: prefs.look.compact, set: (v) => { setLook("compact", v); pv.redraw(); },
        options: [{ value: false, label: "Cosy", desc: "Pictures, and some room around them", pic: layoutPic(false) }, { value: true, label: "Compact", desc: "No pictures: more messages on screen", pic: layoutPic(true) }] }),
      mkEl("div", { class: "fm-card" }, fmSlider({ title: "Space between message groups", desc: "Extra room above each new sender.", min: 0, max: 24, unit: "px", def: 10, value: prefs.look.spacing, live: (v) => setLook("spacing", v) }))),
    fmLive((again) => fmGroup({ title: "Bubbles and cards" }, msMineRows(() => { pv.redraw(); again(); }))),
    fmGroup({ title: "Text" },
      fmSlider({ title: "Message text size", min: 12, max: 20, unit: "px", def: 15, value: prefs.look.font, live: (v) => setLook("font", v) }),
      sw("md", "Formatting", "Bold, headings, lists, quotes and code blocks.", "Off: messages show exactly as they were typed, with their **stars**. Links and @mentions still work."),
      sw("jumbo", "Big emoji", "A message of only emoji shows them large."),
      sw("nstyle", "Name styles", "The colours and effects people give their own name.", "Off: names only have the colour of their role.")),
    fmGroup({ title: "Links, files and effects" },
      sw("embeds", "Video embeds", "YouTube and video links get a player under the message.", "It only loads when you click it. Off: uploaded videos show as plain files too."),
      sw("files", "File previews", "The first lines of text and code, a player for audio.", "Text, Markdown, code, JSON and CSV files show their first lines: small ones by themselves when you scroll to them, bigger ones on a click. PDFs get an Open button. Everything is decrypted in your browser and never run: code shows as plain text. Off: every file is a download card."),
      sw("mfx", "Message effects", "Confetti, fireworks and the others play when a message comes with one.", "Off: only when you press the button under it. They never play by themselves while Animations (Accessibility) is on Reduce motion.")),
    greentext(), quickCard(),
    fmGroup({ foot: keptWhere() },
      fmRow({ title: "Reset layout and text size", desc: "Layout, the space between groups, text size and Animations go back to how Hive starts.",
        ctl: fmBtn({ label: "Reset", aria: "Reset layout and text size", run: () => { resetLook(); usRenderSection({ keepScroll: true }); toast("Layout and text size reset"); } }) })));
}

// where the settings of a page are kept (sync.js). but: what of it stays on this device
export const keptWhere = (but = "") => (account.token ? `What is on this page follows your account to your other devices${but && ", except " + but}.`
  : GUEST ? "You're a guest: this lasts as long as this tab. With a Hive account it follows you to your other devices." : "Kept on this device. With a Hive account it follows you to your other devices.");

// lines that start with >: what mine are for everyone, and how I see other people's
function greentext() {
  const sample = (gt) => { const t = mkEl("div", { class: "text" }); fillText(t, gt ? ">be me\n>open Hive\nit works" : "> a quote\nit works", { gt }); return mkEl("span", { class: "gt-pic" }, t); };
  return fmGroup({ title: "Greentext", bare: true, desc: "What your lines that start with > look like, for everyone.", more: "Green text that keeps its >, as on 4chan. Your choice travels with each message, so everyone with a current Hive sees it the way you meant (older versions show quotes). >>12345 becomes a link to message 12345: right-click a message, then Quote as >>12345." },
    fmPick({ look: "pics", size: [300, 78], label: "My lines that start with >", value: prefs.chat.gt, set: (v) => { setChat("gt", v, true); }, options: [{ value: false, label: "Quotes", pic: sample(false) }, { value: true, label: "Greentext", pic: sample(true) }] }),
    mkEl("div", { class: "fm-card" }, fmSelect({ title: "Other people's > lines", desc: "As they meant them: green from people who write greentext, quotes from everyone else.", value: prefs.chat.gtView, set: (v) => { setChat("gtView", v, true); },
      options: [["sender", "As they meant them"], ["quote", "Always as quotes"], ["green", "Always as greentext"]] })));
}

// the six emoji on top of a message's menu (prefs.qr). My own picks: a click opens the emoji picker for that place (one that
// is in the row already swaps with it), drag one or press Alt and an arrow key to move it
function quickCard() {
  const nameOf = (e) => (cemoTok(e) ? ":" + CEMO_ONE.exec(e)[1] + ":" : emojiNames.get(e) || e), glyph = (e) => cemoGlyph(e) || emojiGlyph(e, S.emoji, true);
  return fmLive((again) => {
    const { mode } = prefs.qr, mine = mode === "mine";
    const tiles = mkEl("div", { class: "qr", role: mine ? "group" : "img", "aria-label": mine ? "Your quick reactions" : "Right now: " + quickRow().map(nameOf).join(", ") });
    const back = mine && mkEl("button", { type: "button", class: "icon-btn fm-undo", ico: "undo", title: "Back to " + QUICK.join(" "), "aria-label": "Back to Hive's six", onclick: () => { setQr({ picks: QUICK.slice() }); draw(); tiles.children[0].focus(); toast("Quick reactions reset"); } });
    const choose = (i, b) => openEmojiPicker(b, { title: `Quick reaction ${i + 1}`, pick: (e) => {
      const p = prefs.qr.picks.slice(), at = p.indexOf(e);
      if (at >= 0) p[at] = p[i]; // (already in the row: the two swap)
      p[i] = e; setQr({ picks: p }); draw(); tiles.children[i].focus({ preventScroll: true });
    } });
    const tile = (e, i) => mkEl("button", { type: "button", class: "qr-t", title: `${nameOf(e)}: click to change it, drag to move it`, "aria-label": `Quick reaction ${i + 1} of 6: ${nameOf(e)}. Enter changes it, Alt and the arrow keys move it`, onclick: (x) => choose(i, x.currentTarget) }, glyph(e));
    const draw = () => {
      tiles.replaceChildren(...(mine ? prefs.qr.picks.map(tile) : quickRow().map((e) => mkEl("span", { class: "qr-t", "aria-hidden": "true" }, glyph(e)))));
      if (back) back.style.visibility = prefs.qr.picks.join() === QUICK.join() ? "hidden" : "";
    };
    draw();
    if (mine) lsSlots(tiles, { done: (a, b) => { const p = prefs.qr.picks.slice(), [x] = p.splice(a, 1); p.splice(b, 0, x); setQr({ picks: p }); draw(); } });
    return fmGroup({ title: "Reacting and replying" },
      fmRow({ title: "Quick reactions", desc: "The six emoji on top of a message's menu.", more: "Right-click a message, long-press it on a phone, or click its ⋯ button. The … after them opens all emoji.", cls: "wide",
        ctl: fmPick({ look: "seg", label: "Quick reactions", value: mode, options: [["hive", "Hive's"], ["used", "Most used"], ["mine", "My own"]], set: (v) => { setQr({ mode: v }); again(); } }) }),
      fmRow({ title: mine ? "Your six" : "Right now", cls: "wide qr-row", ctl: [back, tiles],
        desc: { hive: "The same for everyone.", used: "What you react with most, counted on this device.", mine: `${isTouch ? "Tap" : "Click"} one to change it, drag it to move it.` }[mode],
        more: { used: "Counted from the reactions you add on this device only, not synced with your account. Older ones slowly count less, so the row follows what you use now. Until you have used six, Hive's own fill the rest.",
          mine: "Any emoji, in your skin tone, or a server's own. One that is in the row already swaps places. A server's own emoji shows only in that server: elsewhere one of Hive's takes its place." }[mode] }),
      mode === "used" && fmRow({ title: "Start counting again", desc: "Forgets what was counted on this device.", ctl: fmBtn({ label: "Forget", aria: "Forget what was counted", run: () => { qrForget(); again(); toast("Reaction counts forgotten on this device"); } }) }),
      fmSwitch({ title: "Swipe to reply", desc: "On a touch screen: drag a message to the left.", on: prefs.chat.swipe, set: (on) => { setChat("swipe", on); } }));
  });
}

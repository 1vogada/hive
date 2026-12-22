import { $ } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { mkEl } from "../server/settings-dialog.js";
import { IMPORTANT_RE, SILENT_RE } from "./incoming.js";
import { cur } from "../render/render.js";
import { fillText } from "../render/highlight.js";
import { curThread, T } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";
import { cbChips, cbOut } from "../settings/chatbox.js";
import { DISAPPEAR_RE, disDraw } from "../features/disappearing.js";
import { growTa } from "../composer/box.js";
import { EFFECT_RE } from "../features/message-effects.js";
import { hideSlash, slashCommand, slashStarts } from "../composer/slash.js";

// ---------- messaging extras ----------
// Composer extras (formatting preview, slash commands, drafts), message links, forwarding, polls,
// video embeds, saved messages, the inbox and server-wide search. Hooks into the rest of the app:
//   handleRow / handleThreadRow  msgExtras(...) on every msg, onVote(...) for {k:"vote"}
//   appendMessage                renderMsgExtras(...)
//   messageMenu                  msgMenuExtras(...)
//   fillInline                   msgChip(...) for message links
//   openServer/openChannel/openThread/closeThread   stashDraft / restoreDraft
//   main                         wireMsgExtras() after the composers are wired, msgLinkFromHash() at boot
export const mfEl = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null && k !== false) n.append(k);
  return n;
};
// the two composers: the channel's and the thread panel's
export const CMP = {
  main: { ta: "text", form: "composer", pop: "slashPop", prev: "mdPreview", btn: "previewBtn", poll: "pollBtn", evt: "eventBtn", cl: "checklistBtn" },
  thread: { ta: "tText", form: "tComposer", pop: "tSlashPop", prev: "tMdPreview", btn: "tPreviewBtn", poll: "tPollBtn", evt: "tEventBtn", cl: "tChecklistBtn" },
};
export const composeOf = (k) => (k === "thread" ? T.compose : S.compose);
export const editingIn = (k) => { const c = composeOf(k); return !!(c && c.mode === "edit"); };
// after the text changed without an input event (draft restored, sent): height, tags, preview, popups
export function refreshComposer(k) {
  const ta = $(CMP[k].ta);
  growTa(ta);
  const box = ta.closest(".input-box");
  box.classList.toggle("silent", SILENT_RE.test(ta.value));
  box.classList.toggle("important", IMPORTANT_RE.test(ta.value));
  disDraw(k); // the ⏱ button and the input's disappearing look
  updatePreview(k);
  hideSlash(k);
  lenCount(k);
}
// the length counter (long messages): from 90% of my limit "1,834 / 2,000", red when over. The textarea
// takes 2,000 more than the limit, so a paste that's too long shows up as too long instead of being cut.
export function lenCount(k) {
  const ta = $(k === "thread" ? "tText" : "text"), box = ta && ta.closest(".input-box");
  if (!box) return;
  const s = k === "thread" ? T.s : cur(), t = k === "thread" ? curThread() : null;
  const limit = myMaxLen(s, k === "thread" ? t && t.chId : s && s.current);
  if (ta.maxLength !== limit + 2000) ta.maxLength = limit + 2000;
  let el = box.querySelector(".len-count");
  if (!el) { el = mkEl("span", { class: "len-count", "aria-live": "polite" }); ta.after(el); }
  const n = ta.value.length, over = n > limit;
  el.hidden = n < limit * 0.9;
  el.textContent = el.hidden ? "" : `${n.toLocaleString("en")} / ${limit.toLocaleString("en")}`;
  el.title = over ? tooLongText(s, limit) : "";
  el.classList.toggle("over", over);
  box.classList.toggle("too-long", over);
}

// ---- 2. formatting preview: the same renderer as messages, under the typing line. Off by default.
export const mdPreview = { on: store.get("hive-md-preview") === "1", raf: 0 };
export function updatePreview(k) {
  const c = CMP[k], ta = $(c.ta), box = $(c.prev), btn = $(c.btn);
  btn.classList.toggle("on", mdPreview.on);
  btn.setAttribute("aria-pressed", String(mdPreview.on));
  btn.title = mdPreview.on ? "Hide the formatting preview" : "Show a formatting preview";
  let text = ta.value.trim();
  if (!editingIn(k)) {
    const r = slashCommand(text, k);
    if (r && r.text != null) text = r.text;
    else if (r) text = ""; // a command (also a wrong one, or a plugin's that isn't on here): nothing to preview
    else if (/^\/[a-z0-9]{0,16}$/i.test(text) && slashStarts(text.slice(1).toLowerCase(), k)) text = ""; // "/ro": a command being typed
  }
  const dm = DISAPPEAR_RE.exec(text);
  if (dm) text = (dm[2] || "").trim();
  const em = EFFECT_RE.exec(text); // (message effects)
  if (em) text = (em[2] || "").trim();
  text = text.replace(SILENT_RE, "").replace(IMPORTANT_RE, "");
  const gt = prefs.chat.gt && /^>/m.test(text); // greentext: always a live preview, so you see how it goes out (chat box settings)
  cbChips();
  if (!(mdPreview.on || gt) || !text || $(c.form).hidden) { box.hidden = true; box.textContent = ""; return; }
  const t = mfEl("div", { className: "text" });
  fillText(t, cbOut(text), { gt: prefs.chat.gt, md: prefs.chat.md });
  t.dataset.es = S.emoji;
  emojify(t);
  box.textContent = "";
  box.append(mfEl("div", { className: "md-preview-label", textContent: mdPreview.on ? "Preview" : "Greentext preview" }), t);
  box.hidden = false;
}
export function togglePreview() {
  mdPreview.on = !mdPreview.on;
  store.set("hive-md-preview", mdPreview.on ? "1" : "0");
  updatePreview("main"); updatePreview("thread");
}

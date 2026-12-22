import { mkEl } from "../kit/el.js";
import { memberAvatar } from "./settings-dialog.js";
import { dispName } from "../people/profiles.js";
import { paintName } from "../people/name-style.js";
import { fmtTime } from "../render/message.js";

// ---------- a message as it will look ----------
// For a preview in settings (a command's answer, a badge behind a name): the markup of a real one, so it follows this
// device's message style and emoji, but light: nothing is loaded, sent or kept for it. It goes into fmPreview.
//   uid: who sent it     words(text, body): fills its text     marks: what stands behind the name
export function sampleMsg(s, uid, words, marks = null) {
  const name = dispName(s, uid), who = mkEl("span", { class: "who", text: name }), text = mkEl("div", { class: "text" });
  const body = mkEl("div", { class: "body" }, mkEl("div", { class: "meta" }, who, marks, mkEl("span", { class: "time", text: fmtTime(new Date()) })), text);
  paintName(who, s, uid);
  words(text, body);
  return mkEl("div", { class: "log" }, mkEl("div", { class: "msg first" + (uid === s.me ? " mine" : "") }, mkEl("div", { class: "gutter" }, memberAvatar(name, uid, "avatar", s)), body));
}

import { fmDrop, fmField, fmLabel, fmTick } from "../kit/form.js";
import { dialogBox } from "../kit/dialog.js";

// ---------- questions ----------
// The two windows everything asks with: ask (one thing to type) and confirmBox (yes or no). Built on kit/dialog.js.
// A red button is for what takes something away or can't be undone; every other question gets the accent.
const DANGER = /^(delete|remove|clear|leave|revoke|reset|block|ban|kick|log out|sign out|turn off|transfer|make .*owner|i understand)/i;
// the icon beside the question, from what its button says (icon: another one, or "" for none)
const SAYS = [
  [/^(delete|clear|wipe|empty|discard)/i, "trash"], [/^(leave|log out|sign out)/i, "logout"], [/^ban/i, "hammer"], [/^(kick|remove friend)/i, "user-x"], [/^(remove|revoke)/i, "minus"], [/^(block|turn off)/i, "block"],
  [/^(timeout|mute|snooze|remind)/i, "timer"], [/^warn/i, "warn"], [/^(rename|save|edit|set|change)/i, "edit"], [/^(create|add|make a|new)/i, "plus"], [/^(send|post|forward)/i, "send"], [/^(invite|join|copy)/i, "link"],
  [/^(transfer|make .*owner|claim)/i, "crown"], [/^download/i, "download"], [/^(upload|import|restore)/i, "upload"], [/^(encrypt|protect|lock|close)/i, "lock"], [/^(unlock|open|reopen)/i, "unlock"], [/^(reset|reload|update)/i, "refresh"],
  [/^(allow|turn on|enable|trust)/i, "shield"], [/^i understand/i, "alert"],
];
const iconFor = (ok, danger) => { const hit = SAYS.find(([re]) => re.test(ok)); return hit ? hit[1] : danger ? "alert" : "info"; };
// what the work gave back: false keeps the window open, words of its own go on the button, anything else is just "it worked"
const said = (r) => (r === false || typeof r === "string" ? r : true);
const lookOf = ({ icon, pic, ok, danger, tone }) => ({ pic, icon: icon === undefined ? iconFor(ok, danger) : icon || null, tone: tone || (danger ? "danger" : "") });

// ask({title, hint, value, placeholder, ok, max, ...}) → what was typed (trimmed), null on Cancel
//   check: words of a tick box (checked: how it starts); select: {label, options: [[value, label]], value} a drop-down.
//          With either it gives back {value, checked, choice} instead of the text.
//   run(answer): work done while the window stays open (busy, then done on the button; fb: withFeedback's words). It only
//          closes once that worked; a failure shows beside the button and keeps what was typed.
//   extra: an element of your own under the field. password: dots, not trimmed. rows: several lines. emoji: a button
//          that adds one. label, before, need (the button waits until something is typed), valid(v) → why it isn't right,
//          live(v) → words about what is in it now (kit/form.js fmField)
//   password: true for the account's own password; "new-password" or "off" for any other one (what a password manager may do)
//   icon, pic: another icon than the one its button has, or a picture in its place (who it is about)
export function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60, check = null, checked = false, select = null, run = null, fb = {}, danger = DANGER.test(ok), extra = null, password = false, icon, pic, tone, label = null, rows = 0, emoji = false, before = null, need = false, valid = null, live = null }) {
  const f = fmField({ id: "dlgInputField", label, aria: title, value, placeholder, max, rows, emoji, before, type: password ? "password" : "text", check: valid, live, autocomplete: password === true ? "current-password" : password || "off", input: (v) => { if (need) w.ready(!!v.trim()); } });
  const sel = select && fmDrop({ id: "dlgInputSelect", options: select.options, value: select.value });
  const tick = check && fmTick({ id: "dlgInputCheck", title: check, on: checked });
  let answer = null; // (never what the button says: it may be a password)
  const w = dialogBox({
    id: "dlgInput", title, sub: hint, ...lookOf({ icon, pic, ok, danger, tone }), body: [f, extra, sel && fmLabel({ label: select.label }, sel), tick], focus: f.input,
    acts: [{ label: "Cancel", close: true }, { label: ok, primary: true, danger, off: need && !value.trim() ? "Type something first" : "", fb, run: () => {
      if (!f.ok()) return false;
      const v = password ? f.value : f.value.trim();
      answer = check || select ? { value: v, checked: !!tick && tick.input.checked, choice: sel ? sel.value : null } : v;
      return run ? Promise.resolve(run(answer)).then(said) : true;
    } }],
  });
  return w.done.then((v) => (v === null || v === false ? null : answer));
}
// confirmBox({title, text, ok, ...}) → true or false. run, fb, danger, icon, pic as in ask
// extra: (dlg) => an element shown under the text (a choice; the caller reads it); cancel: another word for Cancel
export function confirmBox({ title, text = "", ok = "OK", run = null, fb = {}, extra = null, danger = DANGER.test(ok), icon, pic, tone, cancel = "Cancel", size = "sm" }) {
  const w = dialogBox({
    id: "dlgConfirm", title, sub: text, size, ...lookOf({ icon, pic, ok, danger, tone }), body: (box) => (extra ? extra(box.el) : null), focus: "ok",
    acts: [{ label: cancel, close: true }, { label: ok, primary: true, danger, fb, run: () => (run ? Promise.resolve(run(true)).then(said) : true) }],
  });
  return w.done.then((v) => v !== null && v !== false);
}

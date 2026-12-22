import { $ } from "../core/constants.js";
import { nextFbSeq, withFeedback } from "./feedback.js";

// ---------- dialogs ----------
// check: label of an optional checkbox; select: {label, options: [[value, label]], value} for an optional
// drop-down. With either, it resolves to {value, checked, choice} instead of the text.
// run(answer): optional async work done while the dialog stays open (busy → done on OK, see withFeedback;
// fb: its options). It only closes once run worked; a failure shows next to OK and keeps what was typed.
function fbDialog(okBtn, run, fb, close) {
  okBtn.dataset.fb = "dlg" + nextFbSeq(); // a new key: the last answer's state doesn't carry over
  okBtn.classList.remove("fb-busy", "fb-done"); okBtn.removeAttribute("aria-busy"); okBtn.style.minWidth = ""; okBtn.disabled = false; delete okBtn.dataset.fbShown;
  for (const n of okBtn.closest("form").querySelectorAll(".fb-status")) n.remove();
  let running = false;
  return (v, answer) => {
    if (!run || v === null || v === false) return close(v);
    if (running) return;
    running = true;
    withFeedback(okBtn, () => run(answer), fb).then((ok) => { if (ok) setTimeout(() => close(v), 600); else running = false; });
  };
}
const DANGER = /^(delete|remove|clear|leave|revoke|reset|block|ban|kick|log out|sign out|turn off|transfer|make .*owner|i understand)/i;
// extra (optional): an element shown above the drop-down (e.g. a choice; the caller reads it), gone again on close
// password: a password field (dots, not trimmed, emptied again on close)
export function ask({ title, hint = "", value = "", placeholder = "", ok = "OK", max = 60, check = null, checked = false, select = null, run = null, fb = {}, danger = DANGER.test(ok), extra = null, password = false }) {
  return new Promise((resolve) => {
    const dlg = $("dlgInput"), f = $("dlgInputField");
    for (const x of dlg.querySelectorAll(".ask-extra")) x.remove();
    if (extra) { extra.classList.add("ask-extra"); $("dlgInputSelectRow").before(extra); }
    $("dlgInputTitle").textContent = title;
    $("dlgInputHint").textContent = hint;
    $("dlgInputHint").hidden = !hint;
    $("dlgInputOk").textContent = ok;
    $("dlgInputOk").classList.toggle("danger-fill", !!danger);
    $("dlgInputCheckRow").hidden = !check;
    $("dlgInputCheck").checked = !!checked;
    if (check) $("dlgInputCheckText").textContent = check;
    const sel = $("dlgInputSelect");
    $("dlgInputSelectRow").hidden = !select;
    sel.textContent = "";
    if (select) {
      $("dlgInputSelectText").textContent = select.label;
      for (const [v, l] of select.options) { const o = document.createElement("option"); o.value = v; o.textContent = l; sel.append(o); }
      sel.value = select.value;
    }
    f.type = password ? "password" : "text";
    f.value = value; f.placeholder = placeholder; f.maxLength = max;
    // Resolve straight from the buttons: the dialog's own close event can lag behind.
    let done = false;
    const shape = (v) => (v === null ? null : check || select ? { value: v, checked: $("dlgInputCheck").checked, choice: select ? sel.value : null } : v);
    const close = (v) => {
      if (done) return; done = true; if (dlg.open) dlg.close();
      resolve(shape(v));
      if (extra) extra.remove();
      if (password) { f.value = ""; f.type = "text"; }
    };
    const go = fbDialog($("dlgInputOk"), run, fb, close);
    const finish = (v) => (done ? null : go(v, shape(v)));
    $("dlgInputCancel").onclick = () => close(null);
    $("dlgInputForm").onsubmit = (e) => { e.preventDefault(); finish(password ? f.value : f.value.trim()); };
    dlg.oncancel = () => close(null);
    dlg.showModal();
    f.focus(); f.select();
  });
}
// a red button is for what takes something away or can't be undone; every other question gets the accent
// extra (optional): (dlg) => an element shown under the text (e.g. a choice), gone again on close
export function confirmBox({ title, text = "", ok = "OK", run = null, fb = {}, extra = null, danger = DANGER.test(ok) }) {
  return new Promise((resolve) => {
    const dlg = $("dlgConfirm");
    $("dlgConfirmOk").classList.toggle("danger-fill", danger);
    $("dlgConfirmTitle").textContent = title;
    $("dlgConfirmText").textContent = text;
    $("dlgConfirmText").hidden = !text;
    $("dlgConfirmOk").textContent = ok;
    for (const x of dlg.querySelectorAll(".confirm-extra")) x.remove();
    const ex = extra ? extra(dlg) : null;
    if (ex) { ex.classList.add("confirm-extra"); $("dlgConfirmText").after(ex); }
    let done = false;
    const close = (v) => { if (done) return; done = true; if (ex) ex.remove(); if (dlg.open) dlg.close(); resolve(v); };
    const go = fbDialog($("dlgConfirmOk"), run, fb, close);
    $("dlgConfirmCancel").onclick = () => close(false);
    $("dlgConfirmForm").onsubmit = (e) => { e.preventDefault(); if (!done) go(true, true); };
    dlg.oncancel = () => close(false);
    dlg.showModal();
    $("dlgConfirmOk").focus();
  });
}

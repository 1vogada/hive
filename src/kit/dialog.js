import { withFeedback } from "../ui/feedback.js";
import { fbText } from "../ui/save-bar.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { apart, mkEl } from "./el.js";
import { aboveKeys, cameUp, dragDown, goBack, moreMarks, placeFloat, spotOf } from "./float.js";
import { closeMenu, menuEl } from "./menu.js";
import { fieldState, focusBack, focusSpot, msgSpot } from "./form.js";
import { motion } from "../ui/motion.js";

// ---------- windows ----------
// dialogBox(o) opens a window and returns it. Every pop-up window in Hive is one of these: a question, a form, a list to
// pick from, a card next to what was clicked. On a phone it is a sheet along the bottom (drag it down to close it), a big
// one the whole screen.
//   title, sub     what it is, and a quieter line under it (text, or an element)
//   icon | pic     left of the title: an icon on a tinted square, or a picture (an avatar, a server's icon)
//   head           elements (or (w) => elements) in place of icon, title and sub, from edge to edge: a banner, a picture. The
//                  title is still the window's name for a screen reader; ✕ and the tools lie on it as round buttons
//   tone           "danger" | "warn" | "ok": the icon's colour
//   size           "sm" a question (the default), "md" a form, "lg", "xl", "full" the whole window
//   body           what is in it: elements, or (w) => elements (kit/form.js and kit/list.js have the parts)
//   acts           its buttons, left to right:
//                    {label, close: true}            Cancel
//                    {label, primary: true, run}     the main one: Enter in a text box presses it too (Ctrl+Enter where Enter
//                                                    starts a new line). It has no icon
//                    danger  red    left  at the left end    icon    off  why it can't be pressed yet (its tooltip, and it
//                            shows beside the buttons when someone tries)    id    tip
//                    run(w)  may give back a promise: the button says it is busy, then "✓ Saved" (fb: {busy, done, fail}),
//                            then the window closes with what it gave back (a text: that is what the button says
//                            instead of done). It failed: the reason shows beside the
//                            buttons and everything typed is still there. false: the window stays open.
//                    keep    it stays open after run
//                    stop    true: it can be pressed while the main one still works (Stop, Hide); all others with a run are
//                            grey until that is done. Cancel and ✕ always work
//   tools          small buttons beside ✕: [{icon, label, run}]
//   back           () => ...: an arrow left of the title (a window with steps); step: [2, 5] shows how far it is
//   guard          someone writes a lot in it: Esc, a click beside it or a drag down asks once more before that is lost.
//                  () => words, for what isn't typed (a drawing, a recording): what would be lost ("" when nothing would);
//                  then ✕ and Cancel ask once more too
//   at             an element or {x, y}: a card next to it (side, align as in placeFloat) with the page still in view
//   top            true: high up in the window instead of the middle (a search)
//   focus          an element, "ok" (the main button) or "none"; else the first text box (on a phone only a question's)
//   id, cls        its name (one window of a name at a time) and class. Its form, title and buttons get names from it
//   shut           false: no ✕ and no way around the buttons (rare: something has to be answered)
//   onclose(value)
// → w: {el, body, done, close(value), set({...any of the above, dir}), say(text, tone), ready(on, why), dirty()}
//   done is a promise of what it was closed with: what run gave back, or null.
let boxN = 0;
const PHONE_W = 680;
const partsOf = (x, w) => [typeof x === "function" ? x(w) : x].flat(3).filter((n) => n != null && n !== false && n !== "");
export function dialogBox(o) {
  o = { size: "sm", acts: [], shut: true, ...o };
  closeMenu(); // (one that is open would stay behind this window, where nobody can reach it)
  const old = o.id && document.getElementById(o.id);
  if (old && old._w) old._w.close();
  const name = o.id || "box" + ++boxN, phone = innerWidth <= PHONE_W, full = o.size === "full" || o.size === "xl";
  const head = mkEl("header", { class: "dlg-head" }), body = mkEl("div", { class: "dlg-body" }), foot = mkEl("footer", { class: "dlg-foot row" });
  const say = mkEl("p", { class: "dlg-say", role: "alert", hidden: true });
  const form = mkEl("form", { class: "dlg-form", id: name + "Form", noValidate: true, autocomplete: "off" }, head, body, foot);
  const el = mkEl("dialog", { id: name, class: ["dlg", "dlg-" + o.size, o.top && "dlg-top", o.cls].filter(Boolean).join(" "), tabindex: "-1", "aria-labelledby": o.head ? null : name + "Title", "aria-label": o.head ? o.title : null }, !full && mkEl("div", { class: "mn-grab", "aria-hidden": "true" }), form);
  // the box someone was writing in: the browser gives it the focus back when the window goes, but with the caret at the start
  const from = document.activeElement, caret = from && from.selectionStart != null ? [from.selectionStart, from.selectionEnd, from.selectionDirection] : null;
  // the button on a settings page that opened it: the page may be drawn again while the window is up
  const page = from && from.closest(".us-scroll"), owner = page && page.closest("dialog"), spot = page && focusSpot(page);
  const log = from && from.closest(".log"), inLog = log && msgSpot(log); // (or a button in a message)
  let ended = false, held = 0, told = false, was = "", keys = () => {}, end = null, work = null; // work: what the pressed button is doing, a promise of its answer (null: it didn't work)
  const w = { el, body, form, done: new Promise((r) => { end = r; }) };
  el._w = w;
  w.close = (v = null) => {
    if (ended) return;
    ended = true; keys();
    if (menuEl && el.contains(menuEl)) closeMenu();
    if (el.open) el.close();
    if (caret && document.activeElement === from) from.setSelectionRange(...caret);
    el.remove();
    if (spot && !from.isConnected && owner.open && owner.querySelector(".us-scroll")) focusBack(owner.querySelector(".us-scroll"), spot);
    if (inLog) inLog();
    const now = from && !from.isConnected && spotOf(from);
    if (now && now.isConnected) goBack(() => now.focus({ preventScroll: true }));
    end(v === null && work ? work : v); // (closed while it ran or said that it worked: who asked still gets the answer)
    if (o.onclose) o.onclose(v);
  };
  w.dirty = () => fieldState(body) !== was;
  w.clean = () => { was = fieldState(body); }; // (what is in it now counts as not typed)
  w.say = (text, tone = "bad") => { say.textContent = text || ""; say.hidden = !text; say.dataset.tone = tone; if (text) foot.prepend(say); foot.hidden = !foot.childElementCount; marks(); };
  // someone wants out without a button. ask: only once more when something was typed
  const own = () => typeof o.guard === "function";
  const leave = (ask) => {
    if (o.shut === false) return motion.nudge(el);
    const lost = own() ? o.guard() : ask && w.dirty() ? "What you typed isn't saved." : "";
    if (lost && Date.now() - held > 6000) { held = Date.now(); w.say(lost + " Do it again to throw it away.", "warn"); return motion.nudge(el); }
    return w.close();
  };
  const marks = () => { moreMarks(body); moreMarks(el); }; // (el: on a low screen the window itself scrolls, not its middle)

  // ---- the parts
  const drawHead = () => {
    const pic = o.pic ? mkEl("span", { class: "dlg-pic" }, o.pic) : o.icon ? mkEl("span", { class: "dlg-ico" + (o.tone ? " " + o.tone : "") }, icon(o.icon)) : null;
    const tools = partsOf(o.tools || []).map((t) => (t.nodeType ? t : mkEl("button", { type: "button", class: "icon-btn dlg-tool", ico: t.icon, title: t.label, "aria-label": t.label, id: t.id, onclick: (e) => t.run(w, e.currentTarget) })));
    head.classList.toggle("own", !!o.head);
    head.replaceChildren(...[
      o.back && mkEl("button", { type: "button", class: "icon-btn dlg-tool dlg-back", ico: "back", title: "Back", "aria-label": "Back", onclick: () => o.back(w) }),
      ...(o.head ? partsOf(o.head, w) : [pic, mkEl("div", { class: "dlg-t" }, mkEl("h3", { id: name + "Title" }, o.title), o.sub && mkEl(o.sub.nodeType ? "div" : "p", { class: "dlg-sub", id: name + "Text" }, apart(o.sub)))]),
      (tools.length || o.shut) && mkEl("div", { class: "dlg-tools" }, tools, o.shut && mkEl("button", { type: "button", class: "icon-btn dlg-tool dlg-x", ico: "x", title: "Close (Esc)", "aria-label": "Close", onclick: () => (own() ? leave(true) : w.close()) })),
      o.step && mkEl("div", { class: "dlg-steps", role: "img", "aria-label": `Step ${o.step[0]} of ${o.step[1]}` }, Array.from({ length: o.step[1] }, (_, i) => mkEl("i", { class: i < o.step[0] ? "on" : "" }))),
    ].filter(Boolean));
    head.style.setProperty("--tools", tools.length + (o.shut ? 1 : 0));
    if (o.sub && !o.head) el.setAttribute("aria-describedby", name + "Text"); else el.removeAttribute("aria-describedby");
    emojify(head);
  };
  // which buttons can be pressed: not those that wait for something (off), and while one works only its own way out and Cancel
  const greys = () => { for (const b of foot.querySelectorAll("button")) if (b._act) { const off = b._off || !!(work && b._act.run && !b._act.stop); b.dataset.fbDis = off ? "1" : ""; if (b.getAttribute("aria-busy") !== "true" && !b.dataset.fbShown) b.disabled = off; } }; // (fbDis: what it is again once it has said "✓ Saved": ui/feedback.js)
  const press = async (a, b) => {
    if (b.disabled || b.getAttribute("aria-busy") === "true") return;
    if (!a.run) { if (a.close && own()) leave(true); else w.close(a.close ? null : a.value === undefined ? true : a.value); return; }
    w.say("");
    const out = (v) => { if (!a.keep && v !== false) w.close(v === undefined ? true : v); };
    let r;
    try { r = a.run(w, b); } catch (e) { console.error(e); w.say(fbText(e, (a.fb || {}).fail || "")); return; }
    if (!r || typeof r.then !== "function") { out(r); return; }
    let v;
    const t = performance.now();
    // (what took a moment says that it worked before the window goes; what was done at once just closes it)
    const run = withFeedback(b, async () => { v = await r; return v === false ? false : typeof v === "string" ? v : (a.fb || {}).done || "Done"; }, a.fb);
    const mine = a.keep || a.stop ? null : run.then((ok) => (ok ? (v === undefined ? true : v) : null));
    if (mine) { work = mine; greys(); }
    if (await run) setTimeout(() => out(v), a.keep || performance.now() - t < 250 ? 0 : 600); else if (mine && work === mine) { work = null; greys(); }
  };
  const drawActs = () => {
    const all = partsOf(o.acts).map((a) => {
      if (a.nodeType) return a;
      const b = mkEl("button", { type: a.primary ? "submit" : "button", id: a.id || (a.primary ? name + "Ok" : a.close ? name + "Cancel" : null), title: a.off || a.tip, disabled: !!a.off,
        class: [a.primary && "primary", a.danger && (a.primary ? "danger-fill" : "us-danger"), a.close && !a.plain && "ghost", a.left && "dlg-l", a.cls].filter(Boolean).join(" ") });
      if (a.icon) b.append(icon(a.icon), " ");
      b.append(a.label);
      b._act = a; b._off = !!a.off; b._why = typeof a.off === "string" ? a.off : "";
      if (!a.primary) b.onclick = () => press(a, b);
      return b;
    });
    foot.replaceChildren(...(say.hidden ? [] : [say]), ...all);
    foot.hidden = !foot.childElementCount;
    if (work) greys();
  };
  const drawBody = () => { body.replaceChildren(...partsOf(o.body, w)); body.hidden = !body.childNodes.length; emojify(body); };
  const main = () => foot.querySelector("button[type=submit]");
  // on: the main button can be pressed; why not is its tooltip, and it shows when someone tries: with the mouse, a finger or Enter
  w.ready = (on, why = "") => { const b = main(); if (!b) return; b._off = !on; b._why = why; if (b.getAttribute("aria-busy") !== "true") { b.title = on ? (b._act.tip || "") : why; greys(); } if (on && told) { told = false; w.say(""); } };
  const tellWhy = (b) => { if (!b || !b._off || !b._why || !b.disabled) return false; w.say(b._why, "note"); told = true; return true; };
  w.set = (p) => {
    const at = document.activeElement, had = body.contains(at), btn = foot.contains(at) && at.textContent;
    Object.assign(o, p);
    if (["title", "sub", "icon", "pic", "head", "tone", "tools", "back", "step"].some((k) => k in p)) drawHead();
    if ("acts" in p) drawActs();
    if ("body" in p) {
      w.say(""); drawBody(); body.scrollTop = el.scrollTop = 0; w.clean(); // (el: on a low screen all of the window scrolls)
      if (p.dir) motion.in(body, p.dir > 0 ? "from-right" : "from-left");
      if (had || p.dir) land();
    }
    // (the button with the focus was drawn again: the one with its words has it now, else the main one)
    if (btn && !el.contains(document.activeElement)) { const b = [...foot.querySelectorAll("button:not(:disabled)")].find((x) => x.textContent === btn) || main(); if (b) b.focus({ preventScroll: true }); }
    marks();
    return w;
  };

  // ---- how it closes, and the keys
  form.onsubmit = (e) => { e.preventDefault(); if (e.target !== form) return; const b = main(); if (b) press(b._act, b); };
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.isComposing) return;
    const b = main(), box = e.target.matches("input");
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); if (b && !tellWhy(b)) press(b._act, b); return; }
    if (box && e.target.matches("[type=checkbox], [type=color], [type=file]")) e.preventDefault(); // (Enter on a switch is no answer to the whole window)
    else if (box) tellWhy(b); // (the browser does nothing at all while the main button is grey)
  });
  foot.addEventListener("pointerdown", (e) => tellWhy(e.target.closest("button")));
  el.oncancel = (e) => { if (e.target !== el) return; e.preventDefault(); leave(!!o.guard); };
  el.onclose = () => { if (!el.open) w.close(); };
  let beside = false;
  const off = (e) => { const r = el.getBoundingClientRect(); return e.target === el && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right); };
  el.addEventListener("pointerdown", (e) => { beside = off(e); });
  el.addEventListener("click", (e) => { if (beside && off(e)) leave(true); beside = false; });
  for (const x of [body, el]) x.addEventListener("scroll", marks, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(marks).observe(body);

  const land = () => {
    const f = typeof o.focus === "function" ? o.focus(w) : o.focus;
    const text = [...body.querySelectorAll("input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=hidden], :disabled), textarea:not(:disabled)")].find((x) => x.offsetParent !== null);
    const to = f && f.nodeType ? f : f === "ok" ? main() : f === "none" ? null : text && (!phone || o.size === "sm") ? text : null;
    (to || el).focus({ preventScroll: true });
    if (!to || !to.value) return;
    if (to.matches("textarea")) { to.setSelectionRange(to.value.length, to.value.length); to.scrollTop = to.scrollHeight; } // (what is there is written on)
    else if (to === text) to.select();
  };
  drawHead(); drawActs(); drawBody();
  document.body.append(el);
  // a key that is still held, and the second half of a double click or tap (cameUp), are not for the window that just came up
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.repeat && !e.target.closest("textarea")) { e.preventDefault(); e.stopPropagation(); } }, true);
  cameUp();
  el.showModal();
  if (phone) { keys = aboveKeys(el); if (!full) dragDown(el, () => leave(!!o.guard)); }
  else if (o.at) { el.classList.add("dlg-at"); placeFloat(el, o.at, { side: o.side || "right", align: o.align || "start", gap: o.gap === undefined ? 10 : o.gap }); }
  land();
  w.clean(); marks();
  return w;
}

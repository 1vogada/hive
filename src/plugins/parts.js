import { quoted } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { cameUp } from "../kit/float.js";
import { fmFacts, fmPoints, fmRow, fmSwitch, fmText, named } from "../kit/form.js";
import { dialogBox } from "../kit/dialog.js";
import { PL_PERM_UI, plDeclared, PLUGIN_PERMS } from "./plugins.js";
import { plFp } from "./manifests.js";
import { hasOwn } from "./source.js";
import { plIconEl, plRegEntry } from "./pictures.js";
import { plWinBtn } from "./surfaces.js";
import { splDescOf } from "./server-plugins.js";

// ---------- what every plugin page and window is made of ----------
// A plugin, a permission and where the code comes from look the same everywhere: Settings → Plugins, a server's plugins,
// Browse plugins, the review before one is added, the permission manager, Hive's questions.
//   plWords(text)         a plugin's own text (its name, its reason...)
//   plFace(id)            its icon (plFaceOf(r): of a running one)    plCareful()   the mark of a permission to think about
//   plEntry(r, a, {...})  what it added to one of Hive's menus
//   plPermRow({p, man})   one permission: what it is, why the plugin wants it, what it means, its control
//   plFrom({...})         where its code comes from, to read
//   plWays(man, list)     where in Hive it shows up once it is on
//   plStep(w, {...})      a review: the next step of the open window w, or a window of its own
//   plQuestion(r, fr, {...})   Hive's question about something a plugin wants to do right now
// Everything a plugin's author wrote is a text node (never a title or badge given as a string: the kit would turn a "⚠" at
// its start into Hive's own icon), its icon is a checked picture, and its reasons stand in quotes, as its words.
export const plWords = (text, cls = "pl-w") => mkEl("span", { class: cls, text });
export const plFace = (id, own = false) => plIconEl(own ? null : plRegEntry(id)); // (own: from a link or a file, never another one's icon)
export const plFaceOf = (r) => plFace(r.man.id, !r.sid && r.rec.src !== "builtin");
// Nobody may take it for one of Hive's own entries, whatever words the plugin gave it: it has the plugin's icon, and whose it
// is stands under it (kit/menu-parts.js puts them all under the heading Plugins)
export const plWhose = (r) => `Plugin: ${r.man.name}${r.sid ? " (server)" : ""}`;
export const plEntry = (r, a, more) => ({ label: a.label, by: plWhose(r), pic: () => plFaceOf(r), ...more });
export const plCareful = () => mkEl("span", { class: "fm-pill bad pl-risk r2", ico: "warn", text: "careful" });
export const plSays = (text) => mkEl("span", { class: "pl-says" }, "It says: ", quoted(text));
// what it says about itself, in full, in "About it": the line under a page's title is cut on a phone (only shown there)
export const plAboutSay = (man, own = false) => man.description && fmText(own ? plSays(man.description) : plWords(man.description), "pl-about");
const PL_RISK_SAYS = ["Harmless. ", "It sees some of your things. ", "Careful, it can read a lot or act as you. "];
// what p means, in full (srv: as it reads for a server plugin), with how much there is to it first
export const plMeans = (p, srv = false) => PL_RISK_SAYS[PLUGIN_PERMS[p].risk] + (srv ? splDescOf(p) : PLUGIN_PERMS[p].desc);
export const plLines = (...lines) => lines.flat().filter(Boolean).map((x) => mkEl("span", { class: "pl-line" }, x));

// the ones to think about first (in the order they have, else)
export const plByRisk = (list, p = (x) => x) => [...list].sort((a, b) => PLUGIN_PERMS[p(b)].risk - PLUGIN_PERMS[p(a)].risk);

// one permission as a row. man: whose (for its reason); srv: in a server plugin; open: what it means stands there to be
// read, not behind the "?" (a review); badges, say: more marks, more lines; set: a switch; anything else: fmRow's own
export function plPermRow({ p, man = null, srv = false, open = false, badges = [], say = [], cls, ...o }) {
  const d = PLUGIN_PERMS[p], why = man && man.reasons && hasOwn(man.reasons, p) && man.reasons[p];
  const marks = [d.risk >= 2 && plCareful(), ...badges].filter(Boolean), lines = plLines(open && (srv ? splDescOf(p) : d.desc), why && plSays(why), say);
  const box = document.createDocumentFragment();
  box.append(...marks);
  const row = (o.set ? fmSwitch : fmRow)({ icon: (PL_PERM_UI[p] && PL_PERM_UI[p].ico) || "puzzle", title: d.label, badge: marks.length ? box : null, desc: lines.length ? lines : null, more: open ? null : plMeans(p, srv), ...o, cls: named("plm-row", cls) });
  (row.matches(".fm-item") ? row.firstChild : row).dataset.plmPerm = p;
  return row;
}
// the control in a row gets a name of its own (the same permission stands there once per plugin)
export function plNamed(row, label) {
  const c = row.querySelector(".fm-ctl :is(select, input)");
  if (c) { c.removeAttribute("aria-labelledby"); c.setAttribute("aria-label", label); }
  return row;
}

// where the code comes from: version, author, source and its fingerprint (the whole one is copied)
export const plFrom = ({ man, hash, src, url, file, was, more = [] }) => fmFacts([
  { label: "Version", value: man.version }, man.author && { label: "By", value: plWords(man.author) },
  { label: "From", value: src === "url" ? plWords(url || "a link") : src === "file" ? plWords("The file " + (file || "?")) : url ? plWords("Hive's plugin list, " + url) : "Hive's plugin list" },
  hash && { label: was && was !== hash ? "New fingerprint" : "Fingerprint", value: mkEl("span", { title: hash, text: plFp(hash) + "…" }), copy: hash, mono: true },
  was && was !== hash && { label: "It was", value: mkEl("span", { title: was, text: plFp(was) + "…" }), copy: was, mono: true }, ...more]);

// where it shows up in Hive: from what it asks for, and its commands from the plugin list
const PL_WAYS = [
  [["ui:pip", "ui:panel"], "puzzle", "The puzzle button at the top of a channel", "Opens its window."],
  [["ui:overlay"], "image", "On the chat", "Over the messages of the channel you have open."],
  [["ui:composer"], "edit", "The puzzle button of the message box", "Its entries for what you are writing."],
  [["ui:message"], "more", "The menu of a message", "Right-click one, or hold it on a phone."],
  [["ui:banner"], "megaphone", "The menu of a channel", "It can also show a small bar above the messages."],
  [["voice:transcribe"], "mic", "On voice messages", "A Transcript button."],
  [["voice:attach"], "mic", "When you record a voice message", "It shows the text before you send."],
];
function plWays(man, entry = null, has = null, key = "") {
  const may = (p) => (has ? has.includes(p) : plDeclared(man).includes(p)), cmds = may("ui:command") && entry && Array.isArray(entry.commands) ? entry.commands : [];
  return [...cmds.map((c) => ({ icon: "keyboard", title: plWords("Type /" + c.name + (c.usage ? " " + c.usage : "")), text: c.description ? plWords(c.description) : "" })),
    ...PL_WAYS.filter(([ps]) => ps.some(may)).map(([ps, icon, title, text]) => ({ icon, title, text, ctl: !!key && ps.includes("ui:panel") && plWinBtn(key, man) }))];
}
export const plWaysList = (...a) => { const l = plWays(...a); return l.length ? fmPoints(l) : null; };

const PL_ASK_WAIT = 700; // for that long a button that says yes can't be pressed: the click may have been meant for what was there before
// ---- a review: what it is about, what is in it, and one button that goes on. In the open window w it is the next step,
// with a way back; without one it gets a window of its own. Gives back what run() gave (it may take a while: the button
// shows that), or null for no: Cancel, the arrow, ✕. Once run() is under way there is no no any more: then they wait for what
// comes of it. Nothing has the focus, so no key says yes by itself.
// w.still() (gallery.js plgDo): false when the window shows something else by now: that stays there, and the answer is null
export function plStep(w, { title, sub, pic, body, ok, run, fb, cls }) {
  const inner = mkEl("div", { class: named("pl-step", cls) }, body), main = { label: ok, primary: true, fb };
  if (!w) {
    const box = dialogBox({ title, sub, pic, size: "md", cls: named("pl-dlg", cls), focus: "none", body: inner, acts: [{ label: "Cancel", close: true }, { ...main, run }] });
    box.ready(false);
    setTimeout(() => box.ready(true), PL_ASK_WAIT);
    return box.done;
  }
  const still = w.still || (() => true);
  if (!still()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let over = false, busy = false, left = false; // (busy: run() is under way; left: they said no meanwhile)
    const end = (v) => { if (over) return; over = true; resolve(v === undefined || v === false ? null : v); };
    const no = () => { if (!busy) return end(null); left = true; w.say("Too late to cancel: it is already on its way.", "note"); };
    const yes = () => {
      const r = run();
      if (!r || !r.then) { end(r); return false; }
      busy = true;
      return r.then((v) => { busy = false; if (v !== false) setTimeout(() => end(v), 0); else if (left) end(null); return v; }, (e) => { busy = false; if (!left) throw e; end(null); return false; });
    };
    w.done.then(no);
    w.set({ title, sub, pic, icon: null, tools: [], body: inner, focus: "none", back: () => { no(); }, dir: 1, acts: [{ label: "Cancel", cls: "ghost", run: () => { no(); return false; } }, { ...main, keep: true, run: yes }] });
    w.ready(false);
    setTimeout(() => { if (!over && still()) w.ready(true); }, PL_ASK_WAIT);
    cameUp();
  });
}

// a plugin's window came up, or Hive's question in it went away: its frame may be right under the pointer now. The second half of
// a double click isn't meant for it, and would count as a click on something of the plugin's own (plGesture); cameUp can't see
// into a frame. So it takes no clicks for half a second. Only the pointer waits, not the keyboard
export function plCalm(body) {
  body.style.pointerEvents = "none"; clearTimeout(body.calmT);
  body.calmT = setTimeout(() => { body.style.pointerEvents = ""; }, 500);
}

// who asks, under the title of a question of a running plugin: its name alone could be anything
export const plAsker = (r) => (r.sid ? `Turned on for everyone in ${(S.servers.get(r.sid) || {}).name || "this server"}` : r.rec.src === "builtin" ? "A plugin you added, hosted with Hive" : r.rec.src === "url" ? "A plugin you added from a link" : "A plugin you added from a file");
// ---- Hive's own question about what a plugin wants to do now: in the plugin's window when it came from there, else in a
// window on the page. Who asks is always on it. A button with wait can't be pressed for the first 0.7 s and never has the
// focus, so a plugin can't time one of your clicks or keys onto it.
//   head, sub    what it wants, and who it is            body      elements
//   acts         [{v, label, wait, focus}]: v is the answer    ends()   called the moment it is over
// → {done: a promise of the answer (null: closed, or the plugin stopped), close(v), say(v, label): another word on a button}
export function plQuestion(r, fr, { head, sub, body, acts, cls, ends }) {
  const surf = fr.surface === "pip" ? r.pip : fr.surface === "panel" ? r.panel : null, at = surf && surf.ask && surf.ask.hidden ? surf : null;
  let done = false, tidy = () => {}, answer = null;
  const q = { done: new Promise((res) => { answer = res; }), close: (v = null) => { if (done) return; done = true; if (ends) ends(); tidy(); answer(v); } };
  const btns = acts.map((a) => mkEl("button", { type: "button", "data-pl-ask": a.v, disabled: !!a.wait, text: a.label, onclick: () => q.close(a.v) }));
  const first = btns[acts.findIndex((a) => a.focus)], face = () => plFaceOf(r);
  q.say = (v, label) => { const b = btns[acts.findIndex((a) => a.v === v)]; if (b) b.textContent = label; };
  setTimeout(() => { for (const b of btns) b.disabled = false; }, PL_ASK_WAIT);
  if (at) {
    const box = at.ask, was = at.onClose;
    box.setAttribute("aria-label", head);
    box.replaceChildren(...[mkEl("div", { class: "pl-ask-top" }, face(), mkEl("div", {}, mkEl("div", { class: "pl-ask-head", text: head }), sub && mkEl("div", { class: "pl-ask-sub", text: sub }))), ...body, mkEl("div", { class: "pl-ask-btns" }, btns)].filter(Boolean));
    box.hidden = false; box.tabIndex = -1;
    box.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); q.close(); } };
    at.onClose = () => { q.close(); if (was) was(); };
    tidy = () => { box.hidden = true; box.textContent = ""; at.onClose = was || null; plCalm(at.body); };
    (first || box).focus();
  } else {
    const w = dialogBox({ title: mkEl("span", { class: "pl-ask-head", text: head }), sub: sub && plWords(sub), pic: face(), size: "sm", cls: named("pl-ask-dlg", cls), body, acts: btns, focus: first || "none", onclose: () => q.close() });
    tidy = () => w.close();
  }
  return q;
}

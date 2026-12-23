import { $ } from "../core/constants.js";
import { copy, isTouch, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmField } from "../kit/form.js";
import { lsRow } from "../kit/list.js";
import { nameOf } from "./rekey.js";
import { fmtDate, refreshServerSettings, renderServerSettings, SD } from "./settings-dialog.js";
import { ownDelete, ownHere, ownPage, ownRow, ownShow, ownState } from "./own-list.js";

// ---------- Emoji and Sounds: files in a list of their own ----------
// Server settings → Emoji and → Sounds are lists (own-list.js) of small files everyone here can use, each with a name of its
// own. People with Manage emoji and sounds add them (several at once: the button, dropped anywhere on the page, or pasted),
// rename them in their place in the list, and delete them. fileKind(k) makes a kind of such files; it says as well:
//   accept, box: the file box's name, drop: what dropping does, copy: its name is worth copying
//   face(s, x)     its picture, or a button to hear it     look(file): whether the browser can show it while it is on its way
//   make(s, file, only) → {id, note} once it is in, null when someone changed their mind; throws why not. only: just this one
//   fix(text) → the name as it is kept     why(s, name, x) → why x can't be called that, ""     around: ":" before and after it
//   send(s, x, name)     more(s, x): more entries for its ⋯ menu
const OWN = { now: null, jobs: new Map(), queue: Promise.resolve() }; // now: the kind whose page was drawn last; jobs: server/kind -> files on their way in, or why not
const ownJobs = (s, k) => { const key = s.id + "/" + k.id; if (!OWN.jobs.has(key)) OWN.jobs.set(key, { list: [] }); return OWN.jobs.get(key); };
export const fileKind = (k) => Object.assign(k, {
  foot: "To add, rename or delete them you need Manage emoji and sounds.", run: () => { const f = $("dlgServer").querySelector(".own-file"); if (f) f.click(); },
  hint: isTouch ? "" : k.hint, words: (s, x) => [k.title(x), x.by && nameOf(s, x.by)].join(" "), top: (s) => ownJobRows(ownJobs(s, k)), row: (s, x) => ownFileRow(s, k, x),
});
export function filesPage(s, el, k) {
  const st = ownState(s, k), may = k.may(s), file = may && mkEl("input", { type: "file", accept: k.accept, multiple: true, hidden: true, class: "own-file", "aria-label": k.box });
  OWN.now = k;
  if (may) ownDrops();
  if (st.edit && !k.list(s).some((x) => x.id === st.edit.id)) st.edit = null; // (someone deleted it)
  ownPage(s, el, k);
  if (file) { file.onchange = () => { const f = [...file.files]; file.value = ""; ownAdd(s, k, f); }; el.append(file); }
}

// ---- adding: one after the other, each with a row of its own until it is in; what didn't work keeps its row and says why
function ownAdd(s, k, files) {
  const box = ownJobs(s, k), draw = () => { if (ownHere(s, k)) refreshServerSettings(); };
  if (!files.length || !k.may(s)) return;
  box.list = box.list.filter((j) => j.st !== "bad");
  const room = Math.max(0, k.max - k.list(s).length - box.list.length), all = [...files], jobs = all.slice(0, room).map((file) => ({ file, name: file.name, st: "wait", why: "", url: k.look && k.look(file) ? URL.createObjectURL(file) : "" }));
  box.list.push(...jobs);
  if (all.length > room) box.list.push({ name: all.length - room === 1 ? all[room].name : `${all.length - room} ${room ? "more " : ""}files`, st: "bad", why: `There is room for ${k.max} ${k.many}` });
  const drop = (j) => { box.list = box.list.filter((x) => x !== j); if (j.url) URL.revokeObjectURL(j.url); };
  const one = async (j) => {
    j.st = "busy"; draw();
    try {
      const done = await k.make(s, j.file, all.length === 1);
      drop(j);
      if (done && ownHere(s, k)) ownState(s, k).fresh.add(done.id);
      if (done && done.note) toast(done.note);
      if (done && all.length === 1 && ownHere(s, k) && !ownState(s, k).edit) { ownRename(s, k, done.id); return; } // (its name came from the file: here is where to change it. Not in the middle of another name)
    } catch (e) { if (!e || !e.quiet) console.error(e); Object.assign(j, { st: "bad", why: fbText(e, "") }); }
    draw();
  };
  draw();
  for (const j of jobs) OWN.queue = OWN.queue.then(() => one(j));
}
// their rows; what failed for the same reason shares one
function ownJobRows(box) {
  const bad = new Map(), going = box.list.filter((j) => j.st !== "bad");
  for (const j of box.list) if (j.st === "bad") bad.set(j.why, [...(bad.get(j.why) || []), j]);
  return [...[...bad].map(([why, js]) => lsRow({ icon: "alert", tone: "bad", title: js.length > 1 ? `${js[0].name} and ${js.length - 1} more` : js[0].name, sub: why, acts: [{ icon: "x", label: "Put this away", run: () => { box.list = box.list.filter((j) => !js.includes(j)); renderServerSettings(); } }] })),
    ...going.map((j) => lsRow({ pic: j.url ? mkEl("img", { src: j.url, alt: "", class: "own-new" }) : null, icon: "upload", title: j.name, sub: j.st === "busy" ? "Adding…" : "Waiting", cls: "own-wait" }))];
}
// files dropped or pasted anywhere on the page (the settings window stays the same one, so once)
function ownDrops() {
  const d = $("dlgServer");
  if (d._ownDrops) return;
  d._ownDrops = true;
  let veil = null, deep = 0;
  const kind = () => (OWN.now && SD.s && SD.tab === OWN.now.id && OWN.now.may(SD.s) ? OWN.now : null), files = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  const off = () => { deep = 0; if (veil) veil.remove(); veil = null; };
  d.addEventListener("dragenter", (e) => { const k = files(e) && kind(); if (!k) return; e.preventDefault(); deep++; if (!veil) d.append((veil = mkEl("div", { class: "own-veil" }, mkEl("div", {}, icon("upload"), k.drop)))); });
  d.addEventListener("dragover", (e) => { if (files(e) && kind()) e.preventDefault(); });
  d.addEventListener("dragleave", () => { if (veil && --deep <= 0) off(); });
  d.addEventListener("drop", (e) => { const k = files(e) && kind(); off(); if (k) { e.preventDefault(); ownAdd(SD.s, k, e.dataTransfer.files); } });
  d.addEventListener("paste", (e) => { const k = kind(), f = e.clipboardData ? [...e.clipboardData.files] : []; if (k && f.length && !e.target.closest("input, textarea")) { e.preventDefault(); ownAdd(SD.s, k, f); } });
}

// ---- a name: its row becomes a text box; Enter keeps it, Esc leaves it as it was
function ownRename(s, k, id) {
  ownState(s, k).edit = { id, text: null, why: "", busy: false };
  renderServerSettings();
  const i = ownRow(id) && ownRow(id).querySelector("input");
  if (i) { i.focus(); i.select(); i.scrollIntoView({ block: "nearest" }); }
}
function ownRenamed(s, k, id) {
  if (ownHere(s, k)) ownState(s, k).edit = null;
  ownShow(s, k, id);
}
function ownEdit(s, k, st, x) {
  const ed = st.edit;
  const f = fmField({ aria: `Name of ${k.title(x)}`, value: ed.text === null ? x.name : ed.text, max: 32, before: k.around, after: k.around, spellcheck: false, enter: "done", readonly: ed.busy, input: (v) => { ed.text = v; ed.why = ""; } });
  if (ed.why) f.err(ed.why);
  const say = (why) => { Object.assign(ed, { why, busy: false }); if (!ownHere(s, k)) return; renderServerSettings(); const i = ownRow(x.id) && ownRow(x.id).querySelector("input"); if (i) i.focus(); };
  const save = async () => {
    const name = k.fix(f.value);
    if (ed.busy) return;
    if (name === x.name) { ownRenamed(s, k, x.id); return; }
    const why = k.why(s, name, x);
    if (why) { say(why); return; }
    ed.busy = true; f.input.readOnly = true; row.classList.add("own-wait");
    try { await k.send(s, x, name); ownRenamed(s, k, x.id); } catch (e) { if (!e || !e.quiet) console.error(e); say(fbText(e, "Not renamed")); }
  };
  const row = lsRow({ id: x.id, cls: "own-edit" + (ed.busy ? " own-wait" : ""), pic: k.face(s, x), title: f, acts: [{ icon: "check", label: "Keep this name", run: save }, { icon: "x", label: "Leave it as it was", run: () => ownRenamed(s, k, x.id) }] });
  f.input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ownRenamed(s, k, x.id); }
  };
  return row;
}
// one of them: a click renames it; without the right to, its name can still be copied
function ownFileRow(s, k, x) {
  const st = ownState(s, k), may = k.may(s), name = k.copy && { label: `Copy ${k.title(x)}`, icon: "copy", run: () => copy(k.title(x), "Copied") };
  if (may && st.edit && st.edit.id === x.id) return ownEdit(s, k, st, x);
  return { pic: k.face(s, x), sub: [x.by ? nameOf(s, x.by) : "Someone", fmtDate(x.at)].filter(Boolean).join(" · "), run: may ? () => ownRename(s, k, x.id) : null, tip: may ? "Rename" : "", acts: [!may && name],
    menu: may ? () => [{ label: "Rename", icon: "edit", run: () => ownRename(s, k, x.id) }, ...(k.more ? k.more(s, x) : []), name, "-", { label: "Delete…", icon: "trash", danger: true, run: () => ownDelete(s, k, x) }].filter(Boolean) : null };
}

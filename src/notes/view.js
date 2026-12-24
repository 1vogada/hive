import { $, DEMO } from "../core/constants.js";
import { copy, rangeFill, store, toast } from "../core/helpers.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon, setIcon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuShift, openMenu } from "../kit/menu.js";
import { fmBtn, focusBack, focusSpot, msgSpot } from "../kit/form.js";
import { lsEmpty, lsTabs, lsWait } from "../kit/list.js";
import { account } from "../account/accounts.js";
import { maxFile } from "../account/trusted.js";
import { idVault } from "../account/vault.js";
import { accountDialog } from "../account/server-list.js";
import { fmtSize } from "../chat/files.js";
import { cleanedFile } from "../composer/attachments.js";
import { fillText } from "../render/highlight.js";
import { fmtDay, fmtTime } from "../render/message.js";
import { confirmBox } from "../ui/dialogs.js";
import { keyCombo } from "../settings/keys.js";
import { keyHint } from "../settings/shortcuts.js";
import { DM } from "../dm/friends.js";
import {
  NOTE_FILES, NOTE_MAX, noteDelete, noteEdit, noteFileEl, noteList, notesLoad, notesOn, notesSend, NV,
} from "./notes.js";
import {
  FLASH_KEY, FLASH_MAX, FLASH_MIN, flashAt, flashPaint, flashPrefs, flashSet, hidArm, hidChangePw, hidLock, hidRecord,
  hidReset, hidShow, hidUnlock,
} from "./hidden.js";
import { openHome } from "../dm/home.js";
import { wireChat } from "../chat/row-keys.js";
import { useBox } from "../chat/type-on.js";

// ---- the view (in #homePage while Notes to self is open)
function notesHead() {
  setIcon($("chanIcon"), NV.hid ? "lock" : "file-text");
  $("chanName").textContent = NV.hid ? "Hidden notes" : "Notes to self";
  $("chanTopic").textContent = NV.hid ? "Only with your hidden password" : "Only you can read these";
  $("chanTopic").title = "";
}
function notesBuild() {
  const log = mkEl("div", { class: "log notes-log" });
  const ta = mkEl("textarea", { rows: 1, maxlength: NOTE_MAX, placeholder: "Note to self", "aria-label": "Note to self" });
  const bar = mkEl("div", { class: "compose-bar notes-edit-bar", hidden: true });
  const pick = mkEl("input", { type: "file", multiple: true, hidden: true });
  const attach = mkEl("button", { type: "button", class: "icon-btn", ico: "attach", title: "Add files (or paste or drop them). They're encrypted like the note", "aria-label": "Add files", onclick: () => pick.click() });
  const tray = mkEl("div", { class: "tray notes-tray", hidden: true });
  const add = (list) => { // true: there were files (they're added once their location is out)
    const files = [...(list || [])].filter((f) => f && f.size != null);
    if (!files.length) return false;
    if (NV.edit) { toast("Finish editing first: files go with a new note"); return true; }
    (async () => { for (const orig of files) {
      const f = orig.size > maxFile() ? orig : await cleanedFile(orig);
      if (!f) { toast(`${orig.name || "That picture"} looks damaged, so its location can't be taken out. Not added`); continue; }
      if (f.size > maxFile()) { toast(`${f.name} is too big (${fmtSize(maxFile())} at most)`); continue; }
      if (NV.att.length >= NOTE_FILES) { toast(`At most ${NOTE_FILES} files in one note`); break; }
      NV.att.push(f);
    }
    notesTray(); ta.focus(); })();
    return true;
  };
  pick.onchange = () => { add(pick.files); pick.value = ""; };
  ta.addEventListener("paste", (e) => { if (e.clipboardData && e.clipboardData.files.length && add(e.clipboardData.files)) e.preventDefault(); });
  const form = mkEl("form", { class: "composer notes-composer" }, mkEl("div", { class: "input-box" }, attach, ta, pick),
    mkEl("button", { class: "primary send", type: "submit", "aria-label": "Send" }, mkEl("span", { class: "send-txt", text: "Send" }), mkEl("span", { class: "send-ico" }, icon("send"))));
  const tabs = mkEl("div", { class: "home-top notes-top", hidden: true }); // (the hidden notes are open: notesTop)
  const el = mkEl("div", { class: "notes-view" }, tabs, log, bar, tray, form);
  el._parts = [tabs, log, bar, tray, form];
  wireChat(log, ta, "Your notes");
  el.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files") && !form.hidden) e.preventDefault(); });
  el.addEventListener("drop", (e) => { if (e.dataTransfer && e.dataTransfer.files.length && !form.hidden) { e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files); } });
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 180) + "px"; };
  ta.addEventListener("input", grow);
  const submit = async () => {
    const v = ta.value, cmd = v.trim().toLowerCase();
    if (cmd === "/unlock" || cmd === "/hidden") { ta.value = ""; grow(); return hidUnlock(); }
    if (cmd === "/lock") { ta.value = ""; grow(); if (NV.hk) hidLock("Hidden notes locked"); return; }
    const id = NV.edit, files = id ? [] : NV.att.splice(0);
    if (!id && !v.trim() && !files.length) return;
    ta.value = ""; grow(); NV.edit = null; notesTray(); notesDraw();
    try { if (id) await noteEdit(id, v); else await notesSend(v, files); }
    catch (e) {
      console.error(e);
      if (!ta.value) { ta.value = v; grow(); NV.edit = id; if (!NV.att.length) NV.att = files; notesTray(); notesDraw(); }
      toast((id ? "Not saved: " : "Not sent: ") + e.message);
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); submit(); };
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === "Escape" && NV.edit) { e.preventDefault(); e.stopPropagation(); NV.edit = null; ta.value = ""; grow(); notesDraw(); }
    else if (keyCombo(e) === "ArrowUp" && !ta.value) { // edit my last note, like in a chat
      const last = noteList(NV.hid).filter((r) => !r.wait).pop();
      if (last) { e.preventDefault(); noteStartEdit(last.id); }
    }
  });
  for (const ev of ["keydown", "pointerdown"]) el.addEventListener(ev, hidArm, { passive: true });
  log.addEventListener("mousemove", (e) => flashAt(e.clientX, e.clientY), { passive: true });
  log.addEventListener("mouseleave", () => flashAt(-9999, -9999), { passive: true });
  log.addEventListener("scroll", flashPaint, { passive: true });
  for (const ev of ["touchstart", "touchmove"]) log.addEventListener(ev, (e) => { const t = e.touches[0]; if (t) flashAt(t.clientX, t.clientY - 40); }, { passive: true }); // (a bit above the finger, so it doesn't cover the light)
  for (const ev of ["touchend", "touchcancel"]) log.addEventListener(ev, (e) => { if (!e.touches.length) flashAt(-9999, -9999); }, { passive: true });
  el.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".note[data-id]");
    if (!row || e.target.closest("a")) return;
    e.preventDefault(); e.stopPropagation();
    noteMenu(row.dataset.id, { x: e.clientX, y: e.clientY });
  });
  return el;
}
// the files waiting to go with the next note
export function notesTray() {
  const tray = NV.el && NV.el.querySelector(".notes-tray");
  if (!tray) return;
  tray.textContent = "";
  tray.hidden = !NV.att.length;
  NV.att.forEach((f, i) => tray.append(mkEl("div", { class: "tray-item" },
    mkEl("div", { class: "tray-ico" }, icon(/^image\//.test(f.type) ? "image" : "file")),
    mkEl("div", { class: "tray-name", text: f.name, title: `${f.name} · ${fmtSize(f.size)}` }),
    mkEl("button", { type: "button", class: "tray-x", ico: "x", title: "Remove", "aria-label": "Remove " + f.name, onclick: () => { NV.att.splice(i, 1); notesTray(); } }))));
}
function noteStartEdit(id) {
  const r = NV.rows.get(id), ta = NV.el && NV.el.querySelector("textarea");
  if (!r || r.t == null || !ta) return;
  NV.edit = id; ta.value = r.t; ta.dispatchEvent(new Event("input")); notesDraw();
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
}
function noteMenu(id, at) {
  const r = NV.rows.get(id);
  if (!r || r.t == null) return;
  openMenu(at, [
    { label: "Edit", icon: "edit", run: () => noteStartEdit(id) },
    r.t && { label: "Copy text", icon: "copy", run: () => copy(r.t, "Copied") },
    "-",
    { label: "Delete", icon: "trash", danger: true, tip: "Shift+click: delete without asking", run: () => {
      const go = () => noteDelete(id).catch((e) => toast("Not deleted: " + e.message));
      if (menuShift) return go(); // Shift+click: no "are you sure?"
      return confirmBox({ title: "Delete this note?", text: "It's gone for good, on every device.", ok: "Delete", icon: "trash" }).then((ok) => ok && go());
    } },
  ], { kind: "note", label: "Note", owner: NV.el.querySelector(`.note[data-id="${CSS.escape(id)}"]`) });
}
function notesRow(r, prev) {
  const d = new Date(r.at), first = !prev || prev.at < r.at - 7 * 60e3 || fmtDay(new Date(prev.at)) !== fmtDay(d);
  const text = mkEl("div", { class: "text" });
  fillText(text, r.t);
  const files = (r.f || []).length ? mkEl("div", { class: "note-files" }, ...r.f.map(noteFileEl)) : null;
  const upping = r.wait && r.up_n && r.f.length < r.up_n ? mkEl("div", { class: "muted small", text: `Encrypting and uploading ${r.up_n} file${r.up_n === 1 ? "" : "s"}…` }) : null;
  const act = (ico, title, fn, cls = "") => mkEl("button", { type: "button", class: "icon-btn" + cls, ico, title, "aria-label": title, onclick: (e) => { e.stopPropagation(); fn(e); } });
  const row = mkEl("div", { class: "msg mine note" + (first ? " first" : "") + (r.wait ? " pending" : "") + (NV.edit === r.id ? " editing" : ""), "data-id": r.id },
    mkEl("div", { class: "gutter" }, first ? null : mkEl("span", { class: "side-time", text: fmtTime(d) })),
    mkEl("div", { class: "body" },
      first ? mkEl("div", { class: "meta" }, mkEl("span", { class: "time", text: fmtTime(d), title: d.toLocaleString() })) : null,
      r.t ? text : null, files, upping, r.up && r.up - r.at > 2000 ? mkEl("span", { class: "edited", text: "(edited)", title: "Edited " + new Date(r.up).toLocaleString() }) : null),
    mkEl("div", { class: "note-acts" },
      act("edit", "Edit", () => noteStartEdit(r.id)),
      act("more", "More", (e) => noteMenu(r.id, e.currentTarget))));
  const more = row.querySelector(".note-acts").lastElementChild; more._at = () => (more.getClientRects().length ? null : row); // (with the flashlight on they don't show)
  return row;
}
// the bar on top while the hidden notes are open: both lists, the flashlight, and locking them again
function notesTop(bar) {
  const spot = focusSpot(bar), fp = flashPrefs();
  bar.hidden = !NV.hk;
  bar.textContent = "";
  if (!NV.hk) return;
  const lock = () => hidLock("Hidden notes locked");
  const more = mkEl("button", { type: "button", class: "icon-btn", ico: "more", title: "Hidden notes options", "aria-label": "Hidden notes options", "aria-haspopup": "menu", onclick: (e) => openMenu(e.currentTarget, [
    { label: "Change password…", icon: "key", run: hidChangePw }, { label: "Lock them now", icon: "lock", run: lock },
    "-", { label: "Delete all hidden notes…", icon: "trash", danger: true, run: hidReset },
  ], { kind: "notes", align: "end", head: { title: "Hidden notes", sub: "Behind their own password", icon: "unlock" } }) });
  const size = NV.hid && fp.on && mkEl("input", { type: "range", class: "flash-size", min: FLASH_MIN, max: FLASH_MAX, step: 10, value: fp.r, title: "Flashlight size", "aria-label": "Flashlight size" });
  if (size) { rangeFill(size); size.oninput = () => { rangeFill(size); store.set(FLASH_KEY, JSON.stringify({ ...flashPrefs(), r: Number(size.value) })); flashPaint(); }; }
  bar.append(mkEl("div", { class: "home-top-in" },
    mkEl("div", { class: "home-tabs" }, lsTabs({ label: "Notes", on: NV.hid ? "hidden" : "notes", tabs: [{ id: "notes", label: "Notes", icon: "file-text" }, { id: "hidden", label: "Hidden", icon: "unlock" }], set: (id) => { if (NV.hid !== (id === "hidden")) hidShow(id === "hidden"); } })),
    size, NV.hid && mkEl("button", { type: "button", class: "icon-btn flash-btn" + (fp.on ? " on" : ""), ico: "eye", "aria-label": "Flashlight", "aria-pressed": String(fp.on),
      title: fp.on ? "Flashlight on: only what's under the pointer (or your finger) shows. Click to turn it off" + keyHint("flash") : "Flashlight off. Click to show only what's under the pointer" + keyHint("flash"),
      onclick: () => flashSet({ on: !flashPrefs().on }) }, mkEl("span", { text: "Flashlight" })),
    more, fmBtn({ label: "Lock", icon: "lock", small: true, tip: "Lock hidden notes (or type /lock)", run: () => { lock(); } })));
  if (spot) focusBack(bar, spot);
}
// draws Notes to self into #homePage when it's open (keeps the draft and the scroll position); toBottom: scroll down
export function notesDraw(toBottom = false) {
  if (!notesOn()) return;
  const page = $("homePage");
  if (!page || page.hidden) return;
  notesHead();
  if (!NV.el) NV.el = notesBuild();
  if (NV.el.parentNode !== page) { page.textContent = ""; page.append(NV.el); toBottom = true; }
  page.classList.add("notes");
  const [tabs, log, bar, tray, form] = NV.el._parts, ta = form.querySelector("textarea");
  notesTop(tabs);
  const stick = toBottom || log.scrollHeight - log.scrollTop - log.clientHeight < 40, back = msgSpot(log);
  log.textContent = "";
  form.hidden = true;
  const msg = (o) => log.append(lsEmpty({ icon: "file-text", title: "Notes to self", ...o }));
  if (!account.token) msg({ text: "Notes, links and reminders that only you can ever read. They're encrypted in your browser and kept with your Hive account, so sign in or create an account first.",
    act: { label: "Sign in or create an account", primary: true, run: () => { accountDialog("signin"); } } });
  else if (!idVault.key) msg({ icon: "key", text: "Enter your password once on this device: your notes are encrypted with a key that only comes with it.",
    act: { label: "Enter password", primary: true, run: () => { accountDialog("signin", { reason: "Enter your password once on this device to open your notes and keep your identity and servers in sync." }); } } });
  else if (NV.st === "missing") msg({ icon: "database", title: "This Hive can't keep notes yet", text: "Its database doesn't have a place for them. Whoever runs it has to run setup-notes.sql in Supabase (SQL editor)." });
  else if (NV.st === "error") msg({ icon: "alert", title: "Couldn't load your notes", text: NV.err, act: { label: "Try again", icon: "refresh", run: () => { NV.st = ""; notesLoad(); } } });
  else if (NV.st !== "ok") { log.append(lsWait(3)); if (!NV.st) notesLoad(); }
  else {
    const list = noteList(NV.hid);
    log.append(mkEl("div", { class: "intro" },
      mkEl("h2", { itext: NV.hid ? "🔒 Hidden notes" : "Notes to self" }),
      mkEl("p", { text: NV.hid
        ? "Encrypted with your hidden notes password, which never leaves this browser. They lock again after 5 minutes without use, when you leave, or with /lock. Forget the password and they're gone for good." + (flashPrefs().on ? " Flashlight is on: move the pointer over a note (on a phone, hold a finger on it) to read it." : "")
        : "Only you can read these. They're encrypted in your browser before they're saved, with a key only your signed-in devices have: nobody else, not even this Hive's admins, can see them." })));
    if (!list.length) log.append(lsEmpty({ small: true, icon: NV.hid ? "lock" : "edit", title: NV.hid ? "No hidden notes yet" : "No notes yet", text: NV.hid ? "What you write below while this is open is hidden too." : "Write something below: a link, a draft, a reminder." }));
    const rows = mkEl("div", { class: "notes-rows" + (NV.hid && flashPrefs().on ? " flash" : "") });
    let prev = null, day = "";
    for (const r of list) {
      const dl = fmtDay(new Date(r.at));
      if (dl !== day) { rows.append(mkEl("div", { class: "day", text: dl })); day = dl; prev = null; }
      rows.append(notesRow(r, prev)); prev = r;
    }
    log.append(rows);
    form.hidden = false;
    ta.placeholder = NV.hid ? "Hidden note" : "Note to self";
    if (NV.again) { NV.again(); NV.again = null; }
  }
  const e = NV.edit && NV.rows.get(NV.edit);
  bar.hidden = !e;
  bar.textContent = "";
  if (e) bar.append(mkEl("span", { text: "Editing a note · Enter saves (empty deletes) · Esc cancels" }),
    mkEl("button", { type: "button", class: "icon-btn", ico: "x", title: "Cancel (Esc)", "aria-label": "Cancel", onclick: () => { NV.edit = null; ta.value = ""; ta.dispatchEvent(new Event("input")); notesDraw(); } }));
  emojify(log);
  back();
  if (stick) log.scrollTop = log.scrollHeight;
  flashPaint();
}
// leaving Notes to self: the hidden notes lock, the page goes back to the friends list
export function notesLeave() {
  if (NV.hk) hidLock();
  const page = $("homePage");
  if (page) page.classList.remove("notes");
  if (NV.el && NV.el.parentNode) NV.el.remove();
}
export function openNotes() {
  DM.view = "notes";
  openHome();
  $("app").classList.remove("show-side");
}
// they were opened by hand, or back led to them: their box takes the keys (chat/type-on.js). It is only there once they are loaded
export function notesKeys() {
  const ta = NV.el && NV.el.querySelector("textarea");
  if (!ta || !notesOn()) return;
  const again = useBox(ta);
  NV.again = ta.form.hidden ? again : null;
}
if (DEMO) window.hiveNotes = { NV, hidRecord, openNotes, notesLoad }; // test handle (hidden notes password change)

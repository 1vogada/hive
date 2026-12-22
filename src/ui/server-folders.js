import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { initials, rand, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { closeMenu, openMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { saveServers } from "../features/gifs.js";
import { renderRail, unreadOf } from "../render/render.js";
import { markRead } from "./navigation.js";
import { cfDialog, elt, prefs, savePrefs } from "../settings/prefs.js";

// ---------- server folders ----------
// prefs.folders: [{id, name, color, open, ids}]. A folder sits in the rail where its first server
// is in S.order, and moving servers keeps S.order matching what the rail shows (railLayout).
// Drag a server onto the middle of another to make a folder, onto a folder to add it, onto the
// top/bottom edge of anything to put it before/after (outside a folder = out of the folder).
// Folders that only hold servers this browser doesn't know are kept for the other devices.
const FOLDER_COLORS = ["#5865f2", "#3ba55d", "#faa61a", "#ed4245", "#eb459e", "#9b59b6", "#1abc9c", "#b7791f"];
const COLOR_NAMES = ["Blue", "Green", "Orange", "Red", "Pink", "Purple", "Teal", "Brown"];
export let railDrag = null, railDragEndedAt = 0;
const folderById = (fid) => prefs.folders.find((f) => f.id === fid) || null;
function folderOf(id) { return prefs.folders.find((f) => f.ids.includes(id)) || null; }
// [{id} | {f, ids}] in rail order
export function railLayout() {
  const owner = new Map();
  for (const f of prefs.folders) for (const id of f.ids) if (S.servers.has(id) && !owner.has(id)) owner.set(id, f);
  const out = [], done = new Set();
  for (const id of S.order) {
    if (!S.servers.has(id)) continue;
    const f = owner.get(id);
    if (!f) { out.push({ id }); continue; }
    if (done.has(f)) continue;
    done.add(f);
    out.push({ f, ids: f.ids.filter((x) => owner.get(x) === f) });
  }
  return out;
}
export function railOrder() { return railLayout().flatMap((it) => (it.f ? it.ids : [it.id])); }
function commitLayout(model) {
  const flat = [], keep = new Set();
  for (const it of model) {
    if (!it.f) { flat.push(it.id); continue; }
    it.f.ids = [...it.ids, ...it.f.ids.filter((x) => !S.servers.has(x))];
    if (it.f.ids.length) keep.add(it.f);
    flat.push(...it.ids);
  }
  prefs.folders = prefs.folders.filter((f) => keep.has(f) || (f.ids.length && f.ids.every((x) => !S.servers.has(x))));
  S.order = [...flat, ...S.order.filter((id) => !flat.includes(id))];
  saveServers();
  savePrefs();
  renderRail();
}
function newFolder(ids) {
  const f = { id: rand(8), name: "", color: FOLDER_COLORS[prefs.folders.length % FOLDER_COLORS.length], open: true, ids };
  prefs.folders.push(f);
  return f;
}
// target: {kind: "server", id, zone: before|after|merge} | {kind: "folder", fid, zone: before|after|into} | {kind: "end"}
export function dropServer(id, tg) {
  if (!tg || tg.id === id) return;
  const model = railLayout().map((it) => (it.f ? { f: it.f, ids: it.ids.slice() } : { id: it.id }));
  let from = model.length; // where it was (after its folder, if it was in one)
  for (let i = 0; i < model.length; i++) {
    const it = model[i];
    if (it.id === id) { model.splice(i, 1); from = i; break; }
    if (it.f && it.ids.includes(id)) { it.ids.splice(it.ids.indexOf(id), 1); from = i + 1; break; }
  }
  let made = false;
  if (tg.kind === "end") model.push({ id });
  else if (tg.kind === "new") { model.splice(from, 0, { f: newFolder([]), ids: [id] }); made = true; }
  else if (tg.kind === "folder") {
    const i = model.findIndex((it) => it.f && it.f.id === tg.fid);
    if (i < 0) return;
    if (tg.zone === "into") model[i].ids.push(id);
    else model.splice(tg.zone === "after" ? i + 1 : i, 0, { id });
  } else {
    let i = model.findIndex((it) => it.id === tg.id), j = -1;
    if (i < 0) { i = model.findIndex((it) => it.f && (j = it.ids.indexOf(tg.id)) >= 0); }
    if (i < 0) return;
    if (j >= 0) model[i].ids.splice(j + (tg.zone === "before" ? 0 : 1), 0, id); // inside a folder: stays in it
    else if (tg.zone === "merge") { model[i] = { f: newFolder([]), ids: [tg.id, id] }; made = true; }
    else model.splice(i + (tg.zone === "after" ? 1 : 0), 0, { id });
  }
  commitLayout(model);
  if (made) toast("Folder made. Right-click it to name it or pick a color");
}
export function folderEl(f, ids, button) {
  const servers = ids.map((id) => S.servers.get(id));
  const unread = servers.reduce((n, s) => n + unreadOf(s), 0);
  const hasCur = ids.includes(S.current);
  const label = f.name || servers.map((s) => s.name).join(", ");
  const wrap = elt("div", { className: "rail-folder" + (f.open ? " open" : "") });
  wrap.dataset.folder = f.id;
  wrap.style.setProperty("--fc", f.color);
  const b = elt("button", { className: "rail-btn folder-btn" + (hasCur && !f.open ? " active" : ""), title: label });
  b.dataset.folder = f.id;
  b.setAttribute("aria-label", "Folder " + label);
  b.setAttribute("aria-expanded", String(f.open));
  if (f.open) b.append(elt("span", { className: "folder-ico" }));
  else b.append(elt("span", { className: "folder-grid" }, ...servers.slice(0, 4).map((s) => elt("span", { textContent: initials(s.name) }))));
  if (!f.open && (unread || hasCur)) b.prepend(elt("span", { className: "pip" }));
  if (!f.open && unread) b.append(elt("span", { className: "badge", textContent: unread > 99 ? "99+" : unread }));
  b.onclick = () => { if (Date.now() - railDragEndedAt < 300) return; f.open = !f.open; savePrefs(); renderRail(); };
  wrap.append(b);
  if (f.open) for (const id of ids) wrap.append(button(id));
  return wrap;
}
export function folderMenu(fid, at) {
  const f = folderById(fid);
  if (!f) return null;
  const servers = f.ids.map((id) => S.servers.get(id)).filter(Boolean), n = servers.reduce((k, s) => k + unreadOf(s), 0);
  const color = (c) => { f.color = c; savePrefs(); renderRail(); };
  return openMenu(at, [
    n > 0 && { label: "Mark all as read", icon: "check", value: `${n} new`, run: () => servers.forEach((s) => markRead(s)) },
    { label: f.open ? "Collapse folder" : "Expand folder", icon: f.open ? "chevup" : "chevdown", run: () => { f.open = !f.open; savePrefs(); renderRail(); } },
    "-",
    { label: "Color", icon: "palette", swatches: FOLDER_COLORS.map((c, i) => [c, c, COLOR_NAMES[i]]), value: f.color, pick: color },
    { label: "Name and any color", icon: "edit", run: () => folderDialog(f) },
    "-",
    { label: "Take the servers out", icon: "folder-out", hint: "The folder goes, the servers stay", run: () => { prefs.folders = prefs.folders.filter((x) => x !== f); savePrefs(); renderRail(); } },
  ], { kind: "folder", label: "Folder", owner: $("serverList").querySelector(`.folder-btn[data-folder="${CSS.escape(fid)}"]`),
    head: { title: f.name || "Folder", sub: servers.map((s) => s.name).join(", "), icon: "folder", color: f.color } });
}
// in the server menu: folders without dragging (touch, keyboard)
menuAdd("server", "org", { id: "folder", name: "Folder", icon: "folder", at: 30, make: ({ s }) => {
  const inF = folderOf(s.id), nameOfF = (f) => f.name || f.ids.map((id) => (S.servers.get(id) || {}).name).filter(Boolean).join(", ");
  return { label: "Folder", value: inF ? nameOfF(inF) : "None", sub: () => [
    { label: "No folder", picked: !inF, run: () => { if (inF) dropServer(s.id, { kind: "folder", fid: inF.id, zone: "after" }); } },
    ...prefs.folders.filter((f) => f.ids.some((id) => S.servers.has(id))).map((f) => ({ label: nameOfF(f), dot: f.color, picked: f === inF, run: () => { if (f !== inF) dropServer(s.id, { kind: "folder", fid: f.id, zone: "into" }); } })),
    "-", inF ? { label: "Name and color", icon: "edit", run: () => folderDialog(inF) } : { label: "New folder", icon: "plus", run: () => { dropServer(s.id, { kind: "new" }); const f = folderOf(s.id); if (f) folderDialog(f); } },
  ] };
} });
function folderDialog(f) {
  const dlg = cfDialog("dlgFolder");
  const name = elt("input", { value: f.name, maxLength: 40, placeholder: "Folder name", autocomplete: "off" });
  name.setAttribute("aria-label", "Folder name");
  let color = f.color;
  const sw = elt("div", { className: "swatches" });
  const custom = elt("input", { type: "color", value: color, title: "Any color", className: "sw-custom" });
  const mark = () => { [...sw.querySelectorAll("button")].forEach((b) => b.classList.toggle("on", b.dataset.c === color)); custom.value = color; };
  for (const c of FOLDER_COLORS) {
    const b = elt("button", { type: "button", className: "sw", title: c });
    b.dataset.c = c; b.style.background = c;
    b.onclick = () => { color = c; mark(); };
    sw.append(b);
  }
  custom.oninput = () => { color = custom.value; mark(); };
  sw.append(custom);
  mark();
  const save = elt("button", { className: "primary", type: "submit", textContent: "Save" });
  const cancel = elt("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = () => dlg.close();
  const form = elt("form", { noValidate: true }, elt("h3", { textContent: "Folder" }), name, sw, elt("div", { className: "row end" }, cancel, save));
  form.onsubmit = (e) => {
    e.preventDefault();
    f.name = clean(name.value, 40);
    if (/^#[0-9a-f]{6}$/i.test(color)) f.color = color;
    savePrefs(); renderRail(); dlg.close();
  };
  dlg.append(form);
  dlg.showModal();
  name.focus();
}
// what's under the pointer while dragging a server
function railTargetAt(x, y) {
  const rail = $("rail").getBoundingClientRect();
  if (x < rail.left - 60 || x > rail.right + 60) return null; // dragged far off the rail: cancel
  const el = document.elementFromPoint(Math.min(Math.max(x, rail.left + 2), rail.right - 2), y);
  if (!el || !el.closest("#rail")) return null;
  const b = el.closest(".rail-btn[data-server], .folder-btn");
  if (b) {
    const r = b.getBoundingClientRect(), rel = (y - r.top) / r.height;
    const zone = rel < 0.25 ? "before" : rel > 0.75 ? "after" : "mid";
    if (b.dataset.folder) {
      const f = folderById(b.dataset.folder);
      return { kind: "folder", fid: b.dataset.folder, zone: zone === "mid" || (zone === "after" && f && f.open) ? "into" : zone, el: b };
    }
    if (b.dataset.server === railDrag.id) return { kind: "none" };
    return { kind: "server", id: b.dataset.server, zone: zone === "mid" ? "merge" : zone, el: b };
  }
  const fold = el.closest(".rail-folder");
  if (fold) return { kind: "folder", fid: fold.dataset.folder, zone: "into", el: fold.querySelector(".folder-btn") };
  const last = $("serverList").lastElementChild;
  if (!last || y > last.getBoundingClientRect().bottom) return { kind: "end", zone: "end", el: $("serverList") };
  return null;
}
function clearDropMarks() {
  for (const n of document.querySelectorAll("#rail .drop-before, #rail .drop-after, #rail .drop-merge, #rail .drop-into, #rail .drop-end")) n.classList.remove("drop-before", "drop-after", "drop-merge", "drop-into", "drop-end");
}
function railDragMove(x, y) {
  const d = railDrag;
  d.ghost.style.left = x - 24 + "px";
  d.ghost.style.top = y - 24 + "px";
  clearDropMarks();
  d.target = railTargetAt(x, y);
  if (d.target && d.target.el) d.target.el.classList.add("drop-" + d.target.zone);
}
function railDragEnd(commit) {
  const d = railDrag;
  railDrag = null;
  d.ghost.remove();
  d.el.classList.remove("dragging");
  clearDropMarks();
  document.body.classList.remove("rail-dragging");
  railDragEndedAt = Date.now();
  if (commit && d.target && d.target.kind !== "none") dropServer(d.id, d.target);
}
export function wireRailDrag() {
  const list = $("serverList");
  let pend = null;
  list.addEventListener("pointerdown", (e) => {
    pend = null;
    if (e.pointerType === "touch" || e.button !== 0 || railDrag) return;
    const b = e.target.closest(".rail-btn[data-server]");
    if (b) pend = { id: e.pointerId, x: e.clientX, y: e.clientY, b };
  });
  // move / up on the document: pointer capture doesn't always hold (and the drop can be off the list)
  document.addEventListener("pointermove", (e) => {
    if (railDrag && railDrag.pointer === e.pointerId) { railDragMove(e.clientX, e.clientY); return; }
    if (!pend || pend.id !== e.pointerId || Math.hypot(e.clientX - pend.x, e.clientY - pend.y) < 6) return;
    closeMenu();
    const b = pend.b;
    pend = null;
    const ghost = b.cloneNode(true);
    ghost.classList.add("rail-ghost");
    ghost.classList.remove("active");
    document.body.append(ghost);
    railDrag = { id: b.dataset.server, pointer: e.pointerId, ghost, el: b, target: null };
    b.classList.add("dragging");
    document.body.classList.add("rail-dragging");
    try { list.setPointerCapture(e.pointerId); } catch {}
    railDragMove(e.clientX, e.clientY);
  });
  const up = (commit) => (e) => {
    if (pend && pend.id === e.pointerId) pend = null;
    if (railDrag && railDrag.pointer === e.pointerId) railDragEnd(commit);
  };
  document.addEventListener("pointerup", up(true), true);
  document.addEventListener("pointercancel", up(false), true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && railDrag) { e.preventDefault(); railDragEnd(false); } });
  addEventListener("blur", () => { if (railDrag) railDragEnd(false); });
}

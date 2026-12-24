import { clean, MAX_FILES } from "../shared/basics.js";
import { IMG_TYPES } from "../shared/messages.js";
import { rand, toast } from "../core/helpers.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { bigPath, maxFile, needsBig } from "../account/trusted.js";
import { quietError } from "../server/role-picker.js";
import { encryptFile, fmtSize } from "../chat/files.js";
import { stripMeta } from "./strip-meta.js";
import { obNetErr } from "../chat/outbox.js";
import { vofTray } from "../features/view-once-files.js";
import { BOX, boxWith, inBox } from "./boxes.js";
import { boxOff, boxShut } from "../chat/extras.js";
import { canEditImage, openImageEditor } from "./image-editor.js";
import { useBox } from "../chat/type-on.js";

// ---------- composer attachments ----------
const SHRINKS = /^image\/(png|jpeg|webp)$/;
async function shrinkImage(file) {
  if (!SHRINKS.test(file.type)) return file;
  const bmp = await createImageBitmap(file);
  const big = Math.max(bmp.width, bmp.height);
  if (file.size <= 4 * 1024 * 1024 && big <= 4096) { bmp.close(); return file; }
  const scale = Math.min(1, 2560 / big);
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  const blob = await new Promise((r) => cv.toBlob(r, "image/webp", 0.9));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], (file.name || "image").replace(/\.\w+$/, "") + ".webp", { type: "image/webp" });
}

// a file as it may leave this device: without the place and the camera details a photo or video carries (strip-meta.js).
// A picture whose parts can't be read is drawn again. null: that didn't work either, so it can't be added
export async function cleanedFile(file) {
  let f = null;
  try { f = await stripMeta(file); } catch (e) { console.warn("strip:", e); }
  if (f) return f;
  try {
    const bmp = await createImageBitmap(file), cv = document.createElement("canvas");
    cv.width = bmp.width; cv.height = bmp.height;
    cv.getContext("2d").drawImage(bmp, 0, 0);
    bmp.close();
    const type = file.type === "image/png" ? "image/png" : "image/webp", blob = await new Promise((r) => cv.toBlob(r, type, 0.92));
    return blob && new File([blob], (file.name || "image").replace(/\.\w+$/, "") + (blob.type === "image/png" ? ".png" : ".webp"), { type: blob.type });
  } catch { return null; }
}

// a file as something to send: {name, type, size, file, url: an address to show it by, w, h}. What it is called and what it is are known at
// once, so it can go out right away: uploadAttachments waits for the rest. While it is being made ready (a huge picture smaller, its
// location out, its measures) wait is a promise, and there is no file yet. why: that didn't work, so it can't be sent
export function attachOf(original) {
  const { size } = original, type = original.type || "application/octet-stream";
  const a = { name: clean(original.name, 120) || (IMG_TYPES.has(type) ? "image.png" : "file"), type, size, file: null, url: null, w: 0, h: 0, off: false, why: "", wait: null };
  if (!size) a.why = `${a.name} is empty`;
  else if (size > maxFile() && !SHRINKS.test(type)) a.why = `${a.name} is over ${fmtSize(maxFile())}`;
  else a.wait = inTurn(() => makeReady(a, original)).catch((e) => { console.error(e); a.why = `Couldn't read ${a.name}`; }).then(() => { a.wait = null; });
  return a;
}
// one after the other: ten photos at once would be too much for a phone. One that takes very long (it is still in somebody's cloud, or on a drive that
// went to sleep) goes on beside the next ones
const TURN_MAX = 15e3;
let turn = Promise.resolve();
function inTurn(run) {
  const mine = turn.then(run);
  turn = Promise.race([mine.catch(() => {}), new Promise((r) => { turn.then(() => setTimeout(r, TURN_MAX)); })]);
  return mine;
}
async function makeReady(a, original) {
  let f = original;
  try { f = await shrinkImage(original); } catch {}
  if (f.size <= maxFile()) f = await cleanedFile(f);
  if (!f) { a.why = `${a.name} can't be sent: it looks damaged, so its location can't be taken out`; return; }
  if (f.size > maxFile()) { a.why = `${a.name} is over ${fmtSize(maxFile())}`; return; }
  Object.assign(a, { file: f, name: clean(f.name, 120) || a.name, type: f.type || a.type, size: f.size });
  if (!IMG_TYPES.has(a.type)) return;
  filePic(a);
  try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {}
}
// its address, as long as somebody looks at it. off: nobody does any more, it is on its way or was taken out
const filePic = (a) => { if (!a.off && !a.url && a.file && IMG_TYPES.has(a.type)) a.url = URL.createObjectURL(a.file); };
function fileOff(a) { a.off = true; if (a.url) URL.revokeObjectURL(a.url); a.url = null; }

// ---- the files of a draft (drafts.js): they belong to its chat, so no message takes along what was meant for another one, and wait
// there while its box is somewhere else, until a reload
export const takesFiles = (ta) => !!boxWith(ta); // (my notes have their own)
// they go out with a message, or are taken off: all of them, or these
export function takeFiles(d, list = [...d.files]) {
  for (const a of list) { const i = d.files.indexOf(a); if (i >= 0) d.files.splice(i, 1); fileOff(a); }
  if (!d.files.length) d.vo1 = false; // (view-once attachments)
  renderTray(d);
}
// they couldn't go: they are back
export function giveFiles(d, files) {
  for (const a of files) if (!a.why) { a.off = false; filePic(a); d.files.push(a); }
  renderTray(d);
}
// the browser's window to pick files, for box ta. Another chat may be there once they are picked (this one was deleted): they aren't for that
export function pickFiles(input, ta) { input._for = boxWith(ta).d.key; input.click(); }
export function filesPicked(input, ta) {
  const list = [...input.files], other = input._for && input._for !== boxWith(ta).d.key;
  input.value = "";
  if (list.length && other) return toast("Not added: the chat you picked them for isn't open any more");
  return addFiles(list, ta);
}
// ta: the message box they go with. From now on one writes in that one, unless one goes on to something else meanwhile. (While an edit is on
// it is no place for them, as the words of the next message aren't: a message that is out keeps the files it has)
export function addFiles(list, ta) {
  const b = boxWith(ta), d = b && b.d;
  if (!list.length || !d || !d.key || boxOff(ta)) return; // (they would wait there until I may write in it again)
  if (d.edit) return toast("A message that is out can't get more files. Save the edit first, then send them");
  const again = useBox(ta), free = Math.max(0, MAX_FILES - d.files.length), all = list.slice(0, free).map(attachOf), bad = all.filter((a) => a.why);
  if (list.length > free) toast(`Max ${MAX_FILES} files per message`); else if (bad.length) toast(bad[0].why);
  const good = all.filter((a) => !a.why);
  d.files.push(...good);
  renderTray(d);
  for (const a of good) a.wait.then(() => fileReady(d, a));
  return Promise.all(good.map((a) => a.wait)).then(again);
}
// (it may have been taken off again, or be on its way: then uploadAttachments says why it can't be sent)
function fileReady(d, a) {
  if (!d.files.includes(a)) return;
  if (a.why) { toast(a.why); takeFiles(d, [a]); } else renderTray(d);
}
// files dropped anywhere on a chat (pane) go with the message in its box k, and it says so while they are over it
export function wireDrop(pane, k) {
  const here = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files") && !!BOX[k].d.key && !e.defaultPrevented;
  const say = mkEl("div", { class: "drop", hidden: true }, mkEl("div", { text: "Drop to add to your message" }));
  let depth = 0;
  const off = () => { depth = 0; say.hidden = true; };
  pane.append(say);
  pane.addEventListener("dragenter", (e) => { if (!here(e)) return; e.preventDefault(); if (boxShut(BOX[k].ta)) return; depth++; say.hidden = false; });
  pane.addEventListener("dragover", (e) => { if (here(e)) e.preventDefault(); });
  pane.addEventListener("dragleave", () => { if (--depth <= 0) off(); });
  pane.addEventListener("drop", (e) => { if (!here(e)) return; e.preventDefault(); off(); addFiles([...e.dataTransfer.files], BOX[k].ta); });
}
// (nothing to draw while its box is in another chat)
export function renderTray(d) { const k = inBox(d); if (k) trayDraw(k); }
export function trayDraw(k) {
  const { tray, ta, d } = BOX[k], list = d.files, at = document.activeElement, cls = tray.contains(at) && at.matches(":focus-visible") && "." + at.classList[0], i = cls ? [...tray.querySelectorAll(cls)].indexOf(at) : 0;
  tray.hidden = !list.length || !!d.edit; // (they wait for the next message, like its words)
  tray.replaceChildren(...list.map((a) => {
    const sym = () => mkEl("div", { class: "tray-ico" + (a.wait ? " wait" : ""), title: a.wait ? "Getting it ready…" : null }, icon(IMG_TYPES.has(a.type) ? "image" : "file")), edit = canEditImage(a) && "Edit: crop, draw, blur";
    const pic = a.url ? mkEl("img", { src: a.url, alt: a.name, class: edit ? "can-edit" : null, title: edit || null }) : sym();
    if (a.url) pic.onerror = () => pic.replaceWith(sym()); // (a damaged one: like any file)
    const open = () => openImageEditor(a, list, () => renderTray(d), () => ta.focus()); // (edit a picture before sending)
    if (edit) pic.onclick = open;
    return mkEl("div", { class: "tray-item" }, pic, edit && mkEl("button", { type: "button", class: "tray-edit", ico: "edit", title: edit, "aria-label": "Edit " + a.name, onclick: open }),
      mkEl("div", { class: "tray-name", text: a.name, title: `${a.name} · ${fmtSize(a.size)}` }),
      mkEl("button", { type: "button", class: "tray-x", ico: "x", title: "Remove", "aria-label": "Remove " + a.name, onclick: () => takeFiles(d, [a]) }));
  }));
  vofTray(tray, d); // the "view once" toggle (view-once attachments)
  if (!cls) return; // (someone goes through them with the keys: on with the next one)
  const now = tray.hidden ? [] : tray.querySelectorAll(cls);
  (now[Math.min(i, now.length - 1)] || ta).focus();
}
// they go up, each when it is ready. One that can't be sent (.why): nothing does. still(): false when it was called off, then the rest stays here
export async function uploadAttachments(s, c, list, still = () => true) {
  const out = [];
  for (const a of list) { await a.wait; if (a.why) throw quietError(a.why); }
  for (const a of list) {
    if (!still()) return out;
    const bytes = await a.file.arrayBuffer().then((b) => new Uint8Array(b), () => { a.why = `${a.name} can't be read any more. Was it moved or changed? Add it again`; throw quietError(a.why); });
    const big = needsBig(bytes.length); // over 10 MB: trusted accounts only, in the big files bucket
    const path = big ? await bigPath(s.id) : `${s.id}/${rand(18)}`;
    const meta = { p: path, name: a.name, type: a.type, size: a.size };
    if (big) meta.b = 1;
    if (a.w) { meta.w = a.w; meta.h = a.h; }
    if (a.voice) meta.voice = a.voice; // (voice messages)
    if (a.vmsg) meta.vmsg = a.vmsg; // (video messages)
    const { iv, data } = c.plain ? { data: bytes } : await encryptFile(s, path, bytes, c.id);
    if (iv) meta.iv = iv;
    await s.conn.upload(path, data, "application/octet-stream", big).catch(uploadNo);
    out.push(meta);
  }
  return out;
}
// the storage didn't take it: said in words, unless it is only the connection (that is waited for)
function uploadNo(e) {
  if (obNetErr(e)) throw e;
  const why = String((e && (e.message || e.error)) || e);
  throw quietError(/bucket/i.test(why) ? "File uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + why);
}

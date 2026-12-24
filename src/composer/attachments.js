import { clean, MAX_FILES } from "../shared/basics.js";
import { IMG_TYPES } from "../shared/messages.js";
import { rand, toast } from "../core/helpers.js";
import { icon } from "../ui/icons.js";
import { bigPath, maxFile, needsBig } from "../account/trusted.js";
import { encryptFile, fmtSize } from "../chat/files.js";
import { stripMeta } from "./strip-meta.js";
import { vofTray } from "../features/view-once-files.js";
import { BOX, boxWith, inBox } from "./boxes.js";
import { boxOff } from "../chat/extras.js";
import { draftsLeft } from "./drafts.js";
import { canEditImage, openImageEditor } from "./image-editor.js";
import { useBox } from "../chat/type-on.js";

// ---------- composer attachments ----------
async function shrinkImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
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

// a file as something to send: a huge picture smaller, without its location, with its measures and an address to show it by
// → {file, name, type, size, url, w, h}, or {why}: why it can't be added
export async function attachOf(original) {
  let f = original;
  try { f = await shrinkImage(original); } catch {}
  if (f.size <= maxFile()) f = await cleanedFile(f);
  if (!f) return { why: `${original.name || "That picture"} looks damaged, so its location can't be taken out. Not added` };
  if (f.size > maxFile()) return { why: `${original.name || "That file"} is over ${fmtSize(maxFile())}` };
  if (!f.size) return { why: `${original.name || "That file"} is empty` };
  const a = { file: f, name: clean(f.name, 120) || (IMG_TYPES.has(f.type) ? "image.png" : "file"), type: f.type || "application/octet-stream", size: f.size, url: null, w: 0, h: 0 };
  if (IMG_TYPES.has(a.type)) {
    a.url = URL.createObjectURL(f);
    try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {}
  }
  return a;
}

// ---- the files of a draft (drafts.js): they belong to its chat, so no message takes along what was meant for another one, and wait
// there while its box is somewhere else, until a reload. d.ready: a promise while some are still being made ready. d.n: how often all of
// them were taken off, what was on its way then doesn't come in any more
export const takesFiles = (ta) => !!boxWith(ta); // (my notes have their own)
// all of them off
export function clearFiles(d) {
  takeFiles(d);
  d.n++; d.ready = null;
}
// they go out with a message, or are taken off
export function takeFiles(d, list = d.files) {
  const rest = d.files.filter((a) => !list.includes(a));
  for (const a of d.files.splice(0)) if (a.url && !rest.includes(a)) { URL.revokeObjectURL(a.url); a.url = null; }
  d.files.push(...rest);
  d.vo1 = false; // (view-once attachments)
  renderTray(d);
}
// they couldn't: they are back
export function giveFiles(d, files) {
  for (const a of files) if (IMG_TYPES.has(a.type)) a.url = URL.createObjectURL(a.file);
  d.files.push(...files);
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
// ta: the message box they go with. They show up one by one, as each is ready. From the first moment on one writes in that box, unless one
// goes on to something else meanwhile
export function addFiles(list, ta) {
  const b = boxWith(ta), d = b && b.d;
  if (!d || !d.key || boxOff(ta)) return; // (they would wait there until I may write in it again)
  const { n, files } = d, again = useBox(ta);
  const all = Promise.resolve(d.ready).then(async () => {
    for (const original of list) {
      if (d.n !== n) return;
      if (files.length >= MAX_FILES) { toast(`Max ${MAX_FILES} files per message`); break; }
      const a = await attachOf(original);
      if (d.n !== n) { if (a.url) URL.revokeObjectURL(a.url); return; }
      if (a.why) toast(a.why); else files.push(a);
      renderTray(d);
    }
    again();
  }).catch((e) => console.error(e)).then(() => { if (d.ready === all) { d.ready = null; draftsLeft(); } });
  d.ready = all;
  return all;
}
// (nothing to draw while its box is in another chat)
export function renderTray(d) { const k = inBox(d); if (k) trayDraw(k); }
export function trayDraw(k) {
  const { tray, ta, d } = BOX[k], list = d.files;
  tray.textContent = "";
  tray.hidden = !list.length;
  list.forEach((a, i) => {
    const item = document.createElement("div"); item.className = "tray-item";
    const sym = () => { const ico = document.createElement("div"); ico.className = "tray-ico"; ico.append(icon("file")); return ico; };
    if (a.url) { const img = document.createElement("img"); img.src = a.url; img.alt = a.name; img.onerror = () => img.replaceWith(sym()); item.append(img); // (a damaged one: like any file)
      if (canEditImage(a)) { // (edit a picture before sending)
        const b = document.createElement("button"); b.type = "button"; b.className = "tray-edit"; b.append(icon("edit")); b.title = "Edit: crop, draw, blur"; b.setAttribute("aria-label", "Edit " + a.name);
        img.classList.add("can-edit"); img.title = "Edit: crop, draw, blur";
        img.onclick = b.onclick = () => openImageEditor(a, list, () => renderTray(d), () => ta.focus());
        item.append(b);
      }
    }
    else item.append(sym());
    const nm = document.createElement("div"); nm.className = "tray-name"; nm.textContent = a.name; nm.title = `${a.name} · ${fmtSize(a.size)}`;
    const off = document.createElement("button"); off.className = "tray-x"; off.append(icon("x")); off.title = "Remove"; off.setAttribute("aria-label", "Remove " + a.name);
    off.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); list.splice(i, 1); renderTray(d); };
    item.append(nm, off);
    tray.append(item);
  });
  vofTray(tray, d); // the "view once" toggle (view-once attachments)
}
export async function uploadAttachments(s, c, list) {
  const out = [];
  for (const a of list) {
    const bytes = new Uint8Array(await a.file.arrayBuffer());
    const big = needsBig(bytes.length); // over 10 MB: trusted accounts only, in the big files bucket
    const path = big ? await bigPath(s.id) : `${s.id}/${rand(18)}`;
    const meta = { p: path, name: a.name, type: a.type, size: a.size };
    if (big) meta.b = 1;
    if (a.w) { meta.w = a.w; meta.h = a.h; }
    if (a.voice) meta.voice = a.voice; // (voice messages)
    if (a.vmsg) meta.vmsg = a.vmsg; // (video messages)
    if (c.plain) await s.conn.upload(path, bytes, a.type, big);
    else {
      const { iv, data } = await encryptFile(s, path, bytes, c.id);
      meta.iv = iv;
      await s.conn.upload(path, data, "application/octet-stream", big);
    }
    out.push(meta);
  }
  return out;
}

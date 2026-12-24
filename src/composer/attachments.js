import { clean, MAX_FILES } from "../shared/basics.js";
import { IMG_TYPES } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { rand, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { bigPath, maxFile, needsBig } from "../account/trusted.js";
import { encryptFile, fmtSize } from "../chat/files.js";
import { stripMeta } from "./strip-meta.js";
import { curChannel } from "../render/render.js";
import { curThread, T } from "../threads/rules.js";
import { prefs } from "../settings/prefs.js";
import { vofTray } from "../features/view-once-files.js";
import { boxOff } from "../chat/extras.js";
import { canEditImage, openImageEditor } from "./image-editor.js";
import { useBox } from "../chat/type-on.js";
import { SP } from "../features/split.js";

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

// ---- the files that go with a message. They belong to the chat they were picked for: while another one is in that message box they wait
// there, like the words (drafts.js, under the same keys), but only until a reload. So no message takes along what was meant for another chat.
// A list also says whose it is (.key), until when files are still being made ready for it (.ready), and how often it was emptied (.n): they
// don't come in after that
const TRAYS = {
  main: { ta: "text", tray: "tray", of: () => S, open: () => !!curChannel() },
  thread: { ta: "tText", tray: "tTray", of: () => T, open: () => !!curThread() },
  split: { ta: "splitText", tray: "splitTray", of: () => SP, open: () => !!SP.sid },
}; // of().attach: the files of the chat that is in that box
const chatFiles = new Map(); // a chat's key → its files
const trayOf = (ta) => Object.values(TRAYS).find((x) => x.ta === ta.id);
const traysWith = (list) => Object.values(TRAYS).filter((x) => x.of().attach === list);
export const takesFiles = (ta) => !!trayOf(ta); // (my notes have their own)
// the chat with that key is in box k now, without one: none
export function filesFor(k, key) {
  if (key && !chatFiles.has(key)) chatFiles.set(key, Object.assign([], { key }));
  renderTray(TRAYS[k].of().attach = key ? chatFiles.get(key) : []);
  clearTimeout(filesFor.t); filesFor.t = setTimeout(filesLeft); // (a moment later: two chats may be changing places)
}
// the chats that aren't in a box: their files wait, unless nothing is kept (chat box settings)
function filesLeft() {
  for (const [key, list] of chatFiles) {
    if (traysWith(list).length) continue;
    if (!prefs.chat.drafts) clearFiles(list);
    if (!list.length && !list.ready) chatFiles.delete(key);
  }
}
// all of them off
export function clearFiles(list) {
  takeFiles(list);
  list.n = (list.n || 0) + 1; list.ready = null;
}
// they go out with a message
export function takeFiles(list) {
  const out = list.splice(0);
  for (const a of out) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  list.vo1 = false; // (view-once attachments)
  renderTray(list);
  return out;
}
// the browser's window to pick files, for box ta. Another chat may be there once they are picked (this one was deleted): they aren't for that
export function pickFiles(input, ta) { input._for = trayOf(ta).of().attach.key; input.click(); }
export function filesPicked(input, ta) {
  const list = [...input.files], other = input._for && input._for !== trayOf(ta).of().attach.key;
  input.value = "";
  if (list.length && other) return toast("Not added: the chat you picked them for isn't open any more");
  return addFiles(list, ta);
}
// ta: the message box they go with. They show up one by one, as each is ready. From the first moment on one writes in that box, unless one
// goes on to something else meanwhile
export function addFiles(list, ta) {
  const x = trayOf(ta);
  if (!x || !x.open() || boxOff(ta)) return; // (they would wait there until I may write in it again)
  const into = x.of().attach, n = into.n, again = useBox(ta);
  const all = Promise.resolve(into.ready).then(async () => {
    for (const original of list) {
      if (into.n !== n) return;
      if (into.length >= MAX_FILES) { toast(`Max ${MAX_FILES} files per message`); break; }
      const a = await attachOf(original);
      if (into.n !== n) { if (a.url) URL.revokeObjectURL(a.url); return; }
      if (a.why) toast(a.why); else into.push(a);
      renderTray(into);
    }
    again();
  }).catch((e) => console.error(e)).then(() => { if (into.ready === all) into.ready = null; });
  into.ready = all;
  return all;
}
// (nothing to draw while they wait in a chat that isn't open)
export function renderTray(list) { for (const x of traysWith(list)) drawTray(x, list); }
function drawTray(x, list) {
  const tray = $(x.tray);
  tray.textContent = "";
  tray.hidden = !list.length;
  list.forEach((a, i) => {
    const item = document.createElement("div"); item.className = "tray-item";
    const sym = () => { const ico = document.createElement("div"); ico.className = "tray-ico"; ico.append(icon("file")); return ico; };
    if (a.url) { const img = document.createElement("img"); img.src = a.url; img.alt = a.name; img.onerror = () => img.replaceWith(sym()); item.append(img); // (a damaged one: like any file)
      if (canEditImage(a)) { // (edit a picture before sending)
        const b = document.createElement("button"); b.type = "button"; b.className = "tray-edit"; b.append(icon("edit")); b.title = "Edit: crop, draw, blur"; b.setAttribute("aria-label", "Edit " + a.name);
        img.classList.add("can-edit"); img.title = "Edit: crop, draw, blur";
        img.onclick = b.onclick = () => openImageEditor(a, list, () => renderTray(list), $(x.ta));
        item.append(b);
      }
    }
    else item.append(sym());
    const nm = document.createElement("div"); nm.className = "tray-name"; nm.textContent = a.name; nm.title = `${a.name} · ${fmtSize(a.size)}`;
    const off = document.createElement("button"); off.className = "tray-x"; off.append(icon("x")); off.title = "Remove"; off.setAttribute("aria-label", "Remove " + a.name);
    off.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); list.splice(i, 1); renderTray(list); };
    item.append(nm, off);
    tray.append(item);
  });
  vofTray(tray, list); // the "view once" toggle (view-once attachments)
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

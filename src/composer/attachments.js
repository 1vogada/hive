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
import { vofTray } from "../features/view-once-files.js";
import { boxOff } from "../chat/extras.js";
import { canEditImage, openImageEditor } from "./image-editor.js";
import { boxGone, useBox } from "../chat/type-on.js";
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
// files for a message: ta is the message box they go with (the channel's, a thread's, the one of the chat beside). They show up one by one,
// as each is ready. From the first moment on one writes in that box, unless one goes on to something else meanwhile
const TRAY = { text: ["tray", () => S.attach, () => !!curChannel()], tText: ["tTray", () => T.attach, () => !!curThread()], splitText: ["splitTray", () => SP.attach, () => !!SP.sid] };
const READYING = new Map(); // a message box's id → until all its files are ready
export const filesReady = (ta) => READYING.get(ta.id);
// what was picked with the button beside a box. Its chat may have gone away while the browser's file window was open: they aren't for the
// one that is there now
export function filesPicked(input, ta) {
  const list = [...input.files];
  input.value = "";
  if (list.length && boxGone(ta)) return toast("Not added: the chat you picked them for isn't there any more");
  return addFiles(list, ta);
}
export function addFiles(list, ta) {
  const [tray, now, open] = TRAY[ta.id];
  if (!open() || boxOff(ta)) return; // (they would wait there for the next chat I may write in)
  const into = now(), again = useBox(ta);
  const all = Promise.resolve(READYING.get(ta.id)).then(async () => {
    for (const original of list) {
      if (into.length >= MAX_FILES) { toast(`Max ${MAX_FILES} files per message`); break; }
      const a = await attachOf(original);
      if (a.why) toast(a.why); else into.push(a);
      if (into === now()) renderTray($(tray), into); // (else its chat is gone, and these with it)
    }
    again();
  }).catch((e) => console.error(e));
  READYING.set(ta.id, all);
  return all;
}
export function clearAttach() {
  for (const a of S.attach) if (a.url) URL.revokeObjectURL(a.url);
  S.attach = [];
  renderTray();
}
export function renderTray(tray = $("tray"), list = S.attach) {
  tray.textContent = "";
  tray.hidden = !list.length;
  list.forEach((a, i) => {
    const item = document.createElement("div"); item.className = "tray-item";
    const sym = () => { const ico = document.createElement("div"); ico.className = "tray-ico"; ico.append(icon("file")); return ico; };
    if (a.url) { const img = document.createElement("img"); img.src = a.url; img.alt = a.name; img.onerror = () => img.replaceWith(sym()); item.append(img); // (a damaged one: like any file)
      if (canEditImage(a)) { // (edit a picture before sending)
        const b = document.createElement("button"); b.type = "button"; b.className = "tray-edit"; b.append(icon("edit")); b.title = "Edit: crop, draw, blur"; b.setAttribute("aria-label", "Edit " + a.name);
        img.classList.add("can-edit"); img.title = "Edit: crop, draw, blur";
        img.onclick = b.onclick = () => openImageEditor(a, tray, list);
        item.append(b);
      }
    }
    else item.append(sym());
    const nm = document.createElement("div"); nm.className = "tray-name"; nm.textContent = a.name; nm.title = `${a.name} · ${fmtSize(a.size)}`;
    const x = document.createElement("button"); x.className = "tray-x"; x.append(icon("x")); x.title = "Remove"; x.setAttribute("aria-label", "Remove " + a.name);
    x.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); list.splice(i, 1); renderTray(tray, list); };
    item.append(nm, x);
    tray.append(item);
  });
  vofTray(tray, list); // the "view once" toggle (view-once attachments)
}
export async function uploadAttachments(s, c, list = S.attach) {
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

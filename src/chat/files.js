import { clean, enc, MAX_FILES } from "../shared/basics.js";
import { layerOf } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { b64u, isTouch, toast, unb64u } from "../core/helpers.js";
import { aesKey } from "../core/crypto.js";
import { icon, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { backCloses, cameUp } from "../kit/float.js";
import { tabRound } from "../kit/menu.js";
import { msgSpot } from "../kit/form.js";
import { curEpoch, epochKey, gated, noChanKey } from "../protected/keys.js";
import { chanLayer, ckKey, ckVerKey } from "../channels/keys.js";
import { prefs } from "../settings/prefs.js";
import { vofSnippet } from "../features/view-once-files.js";
import { isVideo, videoFile } from "../features/embeds.js";
import { voiceFile, voiceKeep } from "../features/voice.js";
import { dmkLayer } from "../dm/turns.js";
import { cemoPlain } from "../server/emoji.js";
import { filePreview } from "../features/file-previews.js";
import { vmsgFile, vmsgKeep } from "../features/video-message.js";
import { timePlain } from "../features/times.js";
import { motion } from "../ui/motion.js";

// ---------- files ----------
// Images we are willing to show inline. SVG is left out on purpose: decrypted files are blob:
// URLs on our own origin, so we never render or open anything that could run script.
export const IMG_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
export const isImage = (f) => IMG_TYPES.has(f.type);
export const fmtSize = (n) => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1).replace(".0", "") + " MB";

// a message in one line, for a list, a reply's line, a question, a notification
export function snippet(m, max) {
  // code without its fences; a spoiler stays one (it would be read in a reply's line, a list or a notification)
  let t = (m.t || "").replace(/```(?:[\w+#.-]+\n)?([\s\S]*?)```/g, " $1 ").replace(/\|\|[^|\n]+\|\|/g, "▒▒▒").replace(/\s+/g, " ").trim();
  t = timePlain(cemoPlain(t)); // <:name:id> → :name: (custom server emoji), <t:…> → the time
  if (!t && m.files && m.files.length === 1 && m.files[0].voice) t = "🎤 Voice message"; // (voice messages)
  if (!t && m.files && m.files.length === 1 && m.files[0].vmsg) t = "📹 Video message"; // (video messages)
  if (!t && m.vf && m.vf.length && !(m.files && m.files.length)) t = vofSnippet(m); // "📷 Photo · view once" (view-once attachments)
  if (!t && m.files && m.files.length) t = m.files.length === 1 ? (isImage(m.files[0]) ? "📷 Image" : "📎 " + m.files[0].name) : `📎 ${m.files.length} files`;
  return t.length > max ? t.slice(0, max) + "…" : t;
}

export function cleanFiles(list, plain, serverId) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, MAX_FILES)) {
    if (!f || typeof f.p !== "string" || !f.p.startsWith(serverId + "/") || !/^[0-9a-f]{64}\/[A-Za-z0-9_-]{8,64}$/.test(f.p)) continue;
    if (!plain && (typeof f.iv !== "string" || f.iv.length > (f.iv[0] === "k" ? 80 : 40))) continue; // (e<n>: in front in protected servers, k<key>: in DMs)
    out.push({
      p: f.p, iv: plain ? null : f.iv, name: clean(f.name, 120) || "file",
      ...(f.b === 1 && /^[0-9a-f]{64}\/[0-9a-f]{32}-/.test(f.p) ? { b: 1 } : {}), // in the big files bucket (trusted accounts)
      type: typeof f.type === "string" ? f.type.slice(0, 100).toLowerCase() : "application/octet-stream",
      size: Number.isFinite(f.size) ? f.size : 0,
      w: Number.isFinite(f.w) && f.w > 0 ? Math.min(f.w, 20000) : 0, h: Number.isFinite(f.h) && f.h > 0 ? Math.min(f.h, 20000) : 0,
    });
    voiceKeep(f, out[out.length - 1]); // voice: {d, w} (voice messages)
    vmsgKeep(f, out[out.length - 1]); // vmsg: {d, th} (video messages)
  }
  return out;
}

// a protected server's files: sealed with the server key of the moment, its version in front of the iv
// (in a private channel with its own key: that key, "c<version>.<channel id>:" in front)
// (in a 1-on-1 DM whose keys change: a key of its own, "k<key>:" in front; the message around it is what protects it)
export async function encryptFile(s, path, bytes, chId = null) {
  if (chId && await dmkLayer(s, null)) {
    const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + path) }, await aesKey(raw), bytes);
    return { iv: "k" + b64u(raw) + ":" + b64u(iv), data: new Uint8Array(ct) };
  }
  const cl = chId ? chanLayer(s, chId) : null;
  const e = gated(s) ? curEpoch(s) : 0, key = cl ? await ckKey(s, cl.c, cl.kid) : await epochKey(s, e);
  if (!key) throw cl ? noChanKey() : new Error("You don't have this server's current key");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + path) }, key, bytes);
  return { iv: (cl ? "c" + cl.v + "." + cl.c + ":" : e ? "e" + e + ":" : "") + b64u(iv), data: new Uint8Array(ct) };
}
export async function decryptFile(s, path, ivStr, bytes) {
  const l = layerOf(ivStr), key = l.L === "x" || l.L === "d" ? null : l.L === "k" ? await aesKey(unb64u(l.key)) : l.L === "c" ? await ckVerKey(s, l.ch, l.cv) : await epochKey(s, l.L);
  if (!key) throw new Error("no key for this file");
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(l.iv), additionalData: enc.encode("file:" + path) }, key, bytes));
}
const fileCache = new Map(); // path -> Promise<blob url>
export function fileUrl(s, f) {
  if (!fileCache.has(f.p)) {
    const job = (async () => {
      const bytes = await s.conn.download(f.p, !!f.b);
      const plain = f.iv
        ? await decryptFile(s, f.p, f.iv, bytes)
        : bytes;
      return URL.createObjectURL(new Blob([plain], { type: isImage(f) || isVideo(f) ? f.type : "application/octet-stream" }));
    })();
    job.catch(() => fileCache.delete(f.p));
    fileCache.set(f.p, job);
  }
  return fileCache.get(f.p);
}
export async function downloadFile(s, f) {
  try {
    const url = await fileUrl(s, f);
    const a = document.createElement("a");
    a.href = url; a.download = f.name || "file";
    document.body.append(a); a.click(); a.remove();
  } catch (e) { console.error(e); toast("Couldn't download that file"); }
}

// the picture itself on the clipboard, as a PNG (what every app takes). Asked for at once, inside the click: browsers
// only allow it then, so the picture is a promise.
export async function copyImage(s, f) {
  if (!window.ClipboardItem || !navigator.clipboard || !navigator.clipboard.write) return toast("This browser can't copy pictures. Save it instead");
  const png = async () => {
    const im = new Image();
    im.src = await fileUrl(s, f);
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    c.getContext("2d").drawImage(im, 0, 0);
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
  };
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]); toast("Picture copied"); }
  catch (e) { console.error(e); toast("Couldn't copy that picture. Save it instead"); }
}

export function renderFiles(s, m, body) {
  const wrap = document.createElement("div"); wrap.className = "files";
  const put = (el, f) => { el._file = f; wrap.append(el); }; // (_file: which one a right-click is on, menus/message.js)
  for (const f of m.files) {
    if (f.voice) { put(voiceFile(s, f), f); continue; } // a player (voice messages)
    if (f.vmsg) { put(vmsgFile(s, f), f); continue; } // (video messages)
    if (isImage(f)) {
      const b = document.createElement("button");
      b.className = "img";
      b.title = f.name;
      if (f.w && f.h) {
        const scale = Math.min(1, 400 / f.w, 300 / f.h);
        b.style.width = Math.max(40, Math.round(f.w * scale)) + "px";
        b.style.aspectRatio = `${f.w} / ${f.h}`;
      }
      const img = document.createElement("img");
      img.alt = f.name; img.draggable = false;
      b.append(img);
      fileUrl(s, f).then((u) => { img.src = u; b.classList.add("ready"); })
        .catch(() => { b.classList.add("err"); setIconText(b, "⚠ couldn't load image"); });
      b.onclick = (e) => { e.stopPropagation(); openViewer(s, f); };
      put(b, f);
    } else if (isVideo(f) && prefs.chat.embeds) {
      put(videoFile(s, f), f); // click to decrypt and play (Video embeds off: a plain file card)
    } else {
      put(filePreview(s, f) || fileCard(s, f), f); // text, audio, video by name, PDF (file previews)
    }
  }
  body.append(wrap);
}
// a file as a download card
function fileCard(s, f) {
  const b = document.createElement("button");
  b.className = "file";
  const ico = document.createElement("span"); ico.className = "file-ico"; ico.append(icon("file"));
  const txt = document.createElement("span"); txt.className = "file-txt";
  const nm = document.createElement("b"); nm.textContent = f.name;
  const sz = document.createElement("small"); sz.textContent = fmtSize(f.size);
  txt.append(nm, sz);
  const dl = document.createElement("span"); dl.className = "file-dl"; dl.append(icon("download"));
  b.append(ico, txt, dl);
  b.onclick = (e) => { e.stopPropagation(); downloadFile(s, f); };
  return b;
}

// ---- what fills the screen over the chat: a picture, a view-once attachment
// No <dialog>, it grows out of the small picture and back into it (ui/motion.js). So it sees to all this itself: the keys stay in it, and
// go back to what opened it; a phone's back closes it. It has the focus, not its ✕, and the second half of a double click isn't for it: that,
// or Enter still held, would close it at once, and a view-once picture is gone then
export function viewerUp(box, says) {
  const from = document.activeElement, log = from && from.closest(".log"), inLog = log && msgSpot(log);
  for (const [k, v] of Object.entries({ id: "viewer", role: "dialog", "aria-modal": "true", "aria-label": says, tabindex: "-1" })) box.setAttribute(k, v);
  box.addEventListener("keydown", (e) => { if (e.key === "Tab" && !e.ctrlKey && !e.altKey) tabRound(e, box); });
  document.body.append(box); cameUp();
  const back = backCloses(closeViewer, true);
  box.back = () => {
    back();
    if (inLog) inLog(); // (its message was drawn again meanwhile)
    if (from && from.isConnected && !(isTouch && from.matches("textarea, input"))) from.focus({ preventScroll: true });
  };
  box.focus({ preventScroll: true });
}
function openViewer(s, f) {
  closeViewer();
  const name = mkEl("span", { role: "status", text: `${f.name} · ${fmtSize(f.size)}` }), img = mkEl("img", { alt: f.name });
  const save = mkEl("button", { type: "button", ico: "download", text: "Save", onclick: () => downloadFile(s, f) });
  const box = mkEl("div", { class: "viewer" }, img, mkEl("div", { class: "viewer-bar" }, name, save, mkEl("button", { type: "button", ico: "x", "aria-label": "Close", onclick: closeViewer })));
  box.onclick = (e) => { if (e.target === box) closeViewer(); };
  viewerUp(box, f.name);
  fileUrl(s, f).then((u) => { img.src = u; }).catch(() => { name.textContent = "Couldn't load image"; });
}
export function closeViewer() { const v = $("viewer"); if (!v) return; if (v.vofDone) { const d = v.vofDone; v.vofDone = null; d(); } if (v.back) v.back(); motion.out(v); } // vofDone: view-once attachments

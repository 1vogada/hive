import { setIconText } from "../ui/icons.js";
import { fileUrl, fmtSize } from "../chat/files.js";
import { mfEl } from "../chat/extras.js";

// ---- 6. YouTube and video embeds (click to play; nothing loads from YouTube or a video host before that)
export const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/ogg", "video/quicktime"]);
export const isVideo = (f) => VIDEO_TYPES.has(f.type);
export const YT_RE = /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i;
export const VIDEO_URL = /\.(mp4|webm|m4v|mov|ogv)$/i;
export const urlsIn = (t) => String(t || "").match(/https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g) || [];
function ytStart(url) {
  const m = url.match(/[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}
const ytPlaying = new Set();  // msg id + video: clicked; after a redraw it stays a player (paused at the start)
export const videoEls = new Map();   // key -> wrapper with a <video>: re-used on redraw, so playback goes on
export function keepVideo(key, el) {
  videoEls.set(key, el);
  if (videoEls.size > 40) for (const [k, v] of videoEls) { if (videoEls.size <= 40) break; if (!v.isConnected) videoEls.delete(k); }
}
export function renderEmbeds(m, body) {
  const seen = new Set(), wrap = mfEl("div", { className: "embeds" }), key = m.cn || m.id; // cn: same key before and after the local copy turns real
  for (const u of urlsIn(m.t)) {
    if (seen.size >= 4 || seen.has(u)) continue;
    const yt = u.match(YT_RE);
    if (yt) { seen.add(u); wrap.append(ytEmbed(key + "|" + yt[1], yt[1], ytStart(u), u)); continue; }
    let p;
    try { p = new URL(u); } catch { continue; }
    if (VIDEO_URL.test(p.pathname)) { const v = linkVideo(key + "|" + u, u, p); if (v) { seen.add(u); wrap.append(v); } } // null: a malformed name, stays a plain link
  }
  if (wrap.childElementCount) body.append(wrap);
}
function ytEmbed(key, vid, start, url) {
  const box = mfEl("div", { className: "yt" });
  const play = (auto) => {
    box.textContent = "";
    const f = mfEl("iframe", { title: "YouTube video", referrerPolicy: "strict-origin-when-cross-origin" });
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.src = `https://www.youtube-nocookie.com/embed/${vid}?rel=0${auto ? "&autoplay=1" : ""}${start ? "&start=" + start : ""}`;
    box.append(f);
  };
  if (ytPlaying.has(key)) { play(false); return box; }
  const b = mfEl("button", { type: "button", className: "yt-thumb", title: "Play here (loads the video from youtube-nocookie.com)" });
  const img = mfEl("img", { alt: "YouTube video", loading: "lazy", referrerPolicy: "no-referrer", src: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` });
  img.onerror = () => img.remove();
  b.append(img, mfEl("span", { className: "yt-play", textContent: "▶" }), mfEl("span", { className: "yt-label", textContent: "YouTube" }));
  b.onclick = (e) => { e.stopPropagation(); ytPlaying.add(key); play(true); };
  box.append(b);
  return box;
}
// opt.muted: starts muted (uploaded videos, file previews); it only ever plays after a click on ▶
function videoBox(key, label, getSrc, opt = {}) {
  if (videoEls.has(key)) return videoEls.get(key);
  const box = mfEl("div", { className: "vid" });
  const b = mfEl("button", { type: "button", className: "vid-start" }, mfEl("span", { className: "yt-play", textContent: "▶" }), mfEl("span", { className: "vid-name", textContent: label }));
  b.onclick = async (e) => {
    e.stopPropagation();
    b.disabled = true; b.classList.add("busy");
    try {
      const v = mfEl("video", { controls: true, autoplay: true, playsInline: true, preload: "metadata" });
      if (opt.muted) { v.muted = true; v.defaultMuted = true; }
      v.src = await getSrc();
      box.textContent = "";
      box.append(v);
      keepVideo(key, box);
    } catch (err) { console.error(err); b.disabled = false; b.classList.remove("busy"); setIconText(b.lastChild, "⚠ couldn't load " + label); }
  };
  box.append(b);
  return box;
}
function linkVideo(key, url, p) {
  let name;
  // a malformed escape (".../%E0.mp4") used to throw here and blank the whole channel: no player then, the link stays
  try { name = decodeURIComponent(p.pathname.split("/").pop() || "video"); } catch { return null; }
  return videoBox("u:" + key, `${name} · ${p.hostname}`, async () => url);
}
// renderFiles hook: an uploaded video (decrypted to a blob: URL like images), muted until you unmute it
export function videoFile(s, f, getSrc = () => fileUrl(s, f)) { return videoBox("f:" + f.p, `${f.name} · ${fmtSize(f.size)}`, getSrc, { muted: true }); }

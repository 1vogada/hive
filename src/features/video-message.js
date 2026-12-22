import { MAX_FILE } from "../shared/basics.js";
import { toast } from "../core/helpers.js";
import { icon } from "../ui/icons.js";
import { composerExtras, lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft } from "../server/role-picker.js";
import { mkEl } from "../server/settings-dialog.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { boxFor } from "../chat/incoming.js";
import { markSeen } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { setCompose } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { setThreadCompose } from "../threads/composer.js";
import { sendOptimistic } from "../chat/delivery.js";
import { cfDialog } from "../settings/prefs.js";
import { replyExp } from "./disappearing.js";
import { composeOf } from "../chat/extras.js";
import { fileBytes } from "../chat/forwarding.js";
import { fmtVoice, vNow, voiceTarget, voiceToggle } from "./voice.js";
import { cmpButton } from "../composer/extra-buttons.js";

// ---------- video messages ----------
// The 📹 button in both message boxes (where I may attach files): a window with the camera's picture, Record, up to
// VMSG_MAX seconds, a look at it, Send. It goes out as an ordinary encrypted attachment (like voice messages) whose file
// entry also carries
//   vmsg: {d: seconds, th: a tiny JPEG of the first moment (base64), shown blurred until it's played}
// checked on receive (cleanVmsg); an older app shows a video file. The film is downloaded and decrypted when somebody
// presses play, never by itself. Recorded small (about 1 Mbit/s) so a minute stays under the 10 MB everybody may send.
const VMSG_MAX = 60, VMSG_TH = 3000;
const VMSG_TYPES = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
function cleanVmsg(v, type) {
  if (!v || typeof v !== "object" || Array.isArray(v) || !/^video\/(mp4|webm|quicktime)$/.test(type || "")) return null;
  if (typeof v.d !== "number" || !Number.isFinite(v.d) || v.d <= 0 || v.d > VMSG_MAX + 5) return null;
  const out = { d: Math.round(v.d * 10) / 10 };
  if (typeof v.th === "string" && v.th.length <= VMSG_TH && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(v.th)) out.th = v.th; // /9j/: a JPEG
  return out;
}
// cleanFiles hook
export function vmsgKeep(src, dst) { const v = src && dst && cleanVmsg(src.vmsg, dst.type); if (v) dst.vmsg = v; }

// ---- the button and the window
let vcam = null; // the open window: {k, tgt, stream, mr, chunks, state: asking|live|rec|saving|ready, ...}
let vcamFace = "user";
export function vmsgSync(k) {
  const b = cmpButton(k, { id: "vmsgBtn", tid: "tVmsgBtn", ico: "camera", title: "Record a video message", run: () => vmsgOpen(k) });
  b.hidden = !voiceTarget(k);
}
function camError(e) {
  const n = e && e.name;
  if (n === "NotAllowedError" || n === "SecurityError") return "Hive may not use your camera and microphone. Allow them for this site in your browser, then try again.";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "No camera found";
  if (n === "NotReadableError" || n === "AbortError") return "Your camera is busy: another app or a call may be using it";
  return "Couldn't start the camera";
}
const camStop = (v) => { if (v.stream) for (const t of v.stream.getTracks()) t.stop(); v.stream = null; };
async function vmsgOpen(k) {
  const tgt = voiceTarget(k);
  if (!tgt) return toast("You can't send files here");
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast("This browser can't record video messages");
  const v = vcam = { k, tgt, state: "asking", chunks: [], bytes: 0, dlg: cfDialog("dlgVmsg") };
  v.dlg.classList.add("vm-dlg");
  v.dlg.onclose = () => { if (vcam === v) vcam = null; vmsgEnd(v); };
  v.show = mkEl("div", { class: "vm-show" });
  v.bar = mkEl("div", { class: "row end vm-bar" });
  v.dlg.append(mkEl("h3", { text: "Video message" }), v.show, v.bar);
  v.dlg.showModal();
  await camStart(v);
}
function vmsgEnd(v) {
  clearInterval(v.tick);
  v.gone = true;
  try { if (v.mr && v.mr.state !== "inactive") v.mr.stop(); } catch {}
  camStop(v);
  if (v.url) { const x = v.show.querySelector("video"); if (x) { x.pause(); x.removeAttribute("src"); } URL.revokeObjectURL(v.url); v.url = null; }
  v.dlg.textContent = "";
}
async function camStart(v) {
  v.state = "asking"; vmsgDraw(v);
  camStop(v);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: { facingMode: vcamFace, width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } } });
  } catch (e) { if (!v.gone) { v.dlg.close(); toast(camError(e), { ms: 6000 }); } return; }
  if (v.gone) { for (const t of stream.getTracks()) t.stop(); return; }
  v.stream = stream;
  const face = (stream.getVideoTracks()[0].getSettings() || {}).facingMode;
  v.mirror = face !== "environment";
  try { v.cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").length; } catch { v.cams = 1; }
  if (v.gone) return;
  v.state = "live"; vmsgDraw(v);
}
function vmsgRec(v) {
  const want = VMSG_TYPES.find((x) => { try { return MediaRecorder.isTypeSupported(x); } catch { return false; } }) || "";
  const o = { videoBitsPerSecond: 1000000, audioBitsPerSecond: 48000 };
  try { v.mr = new MediaRecorder(v.stream, want ? { mimeType: want, ...o } : o); }
  catch (e) { console.error(e); return toast("This browser can't record video messages"); }
  v.type = (v.mr.mimeType || want || "video/webm").split(";")[0].trim().toLowerCase();
  v.chunks = []; v.bytes = 0;
  v.mr.ondataavailable = (e) => { if (e.data && e.data.size) { v.chunks.push(e.data); v.bytes += e.data.size; if (v.bytes > MAX_FILE - 400000) vmsgStop(v); } };
  v.mr.onstop = () => vmsgStopped(v);
  v.mr.onerror = (e) => { console.error(e.error || e); if (!v.gone) { v.dlg.close(); toast("Recording stopped: the camera failed"); } };
  const cam = v.show.querySelector("video");
  v.w = cam.videoWidth; v.h = cam.videoHeight; v.th = frameOf(cam, v.w, v.h);
  try { v.mr.start(500); } catch (e) { console.error(e); return toast("Couldn't start recording"); }
  v.t0 = performance.now(); v.state = "rec";
  v.tick = setInterval(() => {
    const t = (performance.now() - v.t0) / 1000;
    if (v.time) v.time.textContent = fmtVoice(Math.floor(t)) + " / " + fmtVoice(VMSG_MAX);
    if (v.fill) v.fill.style.width = Math.min(100, t / VMSG_MAX * 100) + "%";
    if (t >= VMSG_MAX) vmsgStop(v);
  }, 200);
  vmsgDraw(v);
}
function frameOf(video, w, h) {
  if (!w || !h) return "";
  try {
    const c = document.createElement("canvas"), k = 48 / Math.max(w, h);
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
    const u = c.toDataURL("image/jpeg", 0.6).split(",")[1] || "";
    return u.length <= VMSG_TH ? u : "";
  } catch { return ""; }
}
function vmsgStop(v) {
  if (v.state !== "rec") return;
  v.d = Math.min(VMSG_MAX, (performance.now() - v.t0) / 1000);
  v.state = "saving"; clearInterval(v.tick);
  try { v.mr.stop(); } catch { vmsgStopped(v); }
  vmsgDraw(v);
}
function vmsgStopped(v) {
  if (v.gone || v.state === "ready") return;
  camStop(v);
  v.blob = new Blob(v.chunks, { type: v.type }); v.chunks = [];
  if (!v.blob.size || v.d < 0.5) { toast(v.blob.size ? "That was too short to send" : "Nothing was recorded"); camStart(v); return; }
  if (v.blob.size > MAX_FILE) { toast("That recording is over 10 MB"); camStart(v); return; }
  v.url = URL.createObjectURL(v.blob);
  v.state = "ready"; vmsgDraw(v);
}
function vmsgDraw(v) {
  const btn = (text, run, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick: run });
  const close = btn("Cancel", () => v.dlg.close(), "ghost");
  v.time = v.fill = null;
  if (v.state === "rec") {
    v.time = mkEl("span", { class: "vm-time", text: "0:00 / " + fmtVoice(VMSG_MAX) }); v.fill = mkEl("i");
    v.show.append(mkEl("div", { class: "vm-rec" }, mkEl("span", { class: "voice-dot", "aria-hidden": "true" }), v.time), mkEl("div", { class: "vm-line" }, v.fill));
    const stop = btn("Stop", () => vmsgStop(v), "primary");
    v.bar.replaceChildren(close, stop); stop.focus();
    return;
  }
  if (v.state === "saving") { v.bar.replaceChildren(close); return; }
  v.show.replaceChildren();
  if (v.state === "asking") { v.show.append(mkEl("p", { class: "muted", text: "Waiting for the camera…" })); v.bar.replaceChildren(close); return; }
  if (v.state === "live") {
    const x = mkEl("video", { class: "vm-video" + (v.mirror ? " mirror" : ""), playsinline: true });
    x.muted = true; x.autoplay = true; x.srcObject = v.stream; x.play().catch(() => {});
    v.show.append(x);
    const rec = btn("Record", () => vmsgRec(v), "primary"); rec.disabled = true;
    x.onloadeddata = () => { rec.disabled = false; rec.focus(); };
    v.bar.replaceChildren(...[v.cams > 1 ? btn("Other camera", () => { vcamFace = vcamFace === "user" ? "environment" : "user"; camStart(v); }) : null, close, rec].filter(Boolean));
    return;
  }
  const x = mkEl("video", { class: "vm-video", playsinline: true, controls: true, src: v.url });
  fixLength(x);
  v.show.append(x);
  const send = btn("Send", () => vmsgSend(v), "primary");
  v.bar.replaceChildren(btn("Record again", () => { x.pause(); URL.revokeObjectURL(v.url); v.url = null; camStart(v); }), close, send);
  send.focus();
}
// a recording that doesn't say how long it is (webm): sent to its end once, the browser then knows
function fixLength(x) {
  x.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(x.duration)) return;
    const was = x.muted; x.muted = true;
    x.addEventListener("durationchange", function f() { if (!Number.isFinite(x.duration)) return; x.removeEventListener("durationchange", f); x.currentTime = 0; x.muted = was; });
    x.currentTime = 1e7;
  }, { once: true });
}
async function vmsgSend(v) {
  if (v.sending || v.state !== "ready") return;
  const now = voiceTarget(v.k), { s, chId, t } = v.tgt;
  if (!now || now.s !== s || now.chId !== chId || now.t !== t) return toast("You can't send files here anymore");
  v.sending = true;
  const ok = await ensureName();
  v.sending = false;
  if (!ok || v.gone) return;
  const wait = t ? threadSlowLeft(s, t) : slowLeft(s, chId);
  if (wait) return toast(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  const payload = { k: "msg", t: "" }, comp = composeOf(v.k);
  if (comp && comp.mode === "reply") { payload.re = comp.id; replyExp(t ? t.box : boxFor(s, chId), payload); }
  const vmsg = { d: Math.max(0.1, Math.round(v.d * 10) / 10) };
  if (v.th) vmsg.th = v.th;
  const a = { file: v.blob, name: "video-message." + (v.type === "video/mp4" ? "mp4" : "webm"), type: v.type, size: v.blob.size, url: null, w: v.w || 0, h: v.h || 0, vmsg };
  try { sendOptimistic(s, t ? { t } : { chId }, payload, [a]); }
  catch (e) { if (!e || !e.quiet) console.error(e); return toast(e && e.quiet ? e.message : "Couldn't send the video message"); }
  if (t) lastSentThread.set(t.id, Date.now()); else lastSent.set(chId, Date.now());
  v.dlg.close();
  if (comp && comp.mode === "reply") { if (v.k === "thread") setThreadCompose(null); else setCompose(null); }
  if (!t) { markSeen(s, chId); if (cur() === s && s.current === chId) composerExtras(s, curChannel()); }
}

// ---- in a message (renderFiles hook): the blurred first moment and ▶; pressing it fetches and plays with sound
const vmsgUrls = new Map(); // file path -> the film's blob URL, kept for replays (the newest 6)
export function vmsgFile(s, f) {
  const { d, th } = f.vmsg, w = f.w || 4, h = f.h || 3, k = Math.min(1, 320 / Math.max(w, h));
  const box = mkEl("div", { class: "vm" });
  if (f.w && f.h) { box.style.width = Math.max(140, Math.round(f.w * k)) + "px"; box.style.aspectRatio = `${f.w} / ${f.h}`; }
  const b = mkEl("button", { type: "button", class: "vm-play", title: "Play the video message", "aria-label": `Play the video message, ${fmtVoice(d)}` }, mkEl("span", { class: "vm-go" }, icon("play")), mkEl("span", { class: "vm-len", text: fmtVoice(d) }));
  if (th) { const i = mkEl("img", { alt: "", src: "data:image/jpeg;base64," + th }); b.prepend(i); }
  b.onclick = async (e) => {
    e.stopPropagation();
    if (b.classList.contains("busy")) return;
    b.classList.add("busy");
    try {
      let u = vmsgUrls.get(f.p);
      if (!u) {
        u = URL.createObjectURL(new Blob([await fileBytes(s, f)], { type: f.type }));
        vmsgUrls.set(f.p, u);
        if (vmsgUrls.size > 6) { const [p, old] = vmsgUrls.entries().next().value; vmsgUrls.delete(p); if (![...document.querySelectorAll(".vm video")].some((x) => x.src === old)) URL.revokeObjectURL(old); }
      }
      const x = mkEl("video", { src: u, controls: true, playsinline: true });
      fixLength(x);
      x.onclick = (ev) => ev.stopPropagation();
      x.onplay = () => { for (const o of document.querySelectorAll(".vm video")) if (o !== x) o.pause(); if (vNow) voiceToggle(vNow); };
      x.onerror = () => { x.replaceWith(mkEl("span", { class: "vm-err", text: "This browser can't play this video message" })); };
      b.replaceWith(x);
      x.play().catch(() => {});
      x.focus();
    } catch (err) { console.error(err); b.classList.remove("busy"); toast("Couldn't load the video message"); }
  };
  box.append(b);
  return box;
}

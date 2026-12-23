import { MAX_FILE } from "../shared/basics.js";
import { toast } from "../core/helpers.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu } from "../kit/menu.js";
import { fmBtn } from "../kit/form.js";
import { lsEmpty } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { composerExtras, lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft } from "../server/role-picker.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { boxFor } from "../chat/incoming.js";
import { markSeen } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { setCompose } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { setThreadCompose } from "../threads/composer.js";
import { sendOptimistic } from "../chat/delivery.js";
import { replyExp } from "./disappearing.js";
import { composeOf } from "../chat/extras.js";
import { fileBytes } from "../chat/forwarding.js";
import { fmtVoice, vNow, voiceTarget, voiceToggle } from "./voice.js";
import { dmTitle } from "../dm/names.js";
import { callPrefs } from "../calls/room.js";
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
// v, the open window: {k, tgt, win, show, bar, stream, mr, chunks, state: asking|none|live|rec|saving|ready, ...}
let vcamFace = "user", vcamPick = null, vcamMute = false; // chosen in the window, until Hive is closed: front or back, {cam, mic}, no sound
export function vmsgSync(k) {
  const b = cmpButton(k, { id: "vmsgBtn", tid: "tVmsgBtn", ico: "camera", title: "Record a video message", run: () => vmsgOpen(k) });
  b.hidden = !voiceTarget(k);
}
function camError(e) {
  const n = e && e.name;
  if (n === "NotAllowedError" || n === "SecurityError") return ["Hive may not use your camera", "Allow the camera and the microphone for this site in your browser, then try again."];
  if (n === "NotFoundError" || n === "OverconstrainedError") return ["No camera found", "Plug one in, then try again."];
  if (n === "NotReadableError" || n === "AbortError") return ["Your camera is busy", "Another app or a call may be using it."];
  return ["Couldn't start the camera", "Try again, or choose another one under ⋯."];
}
const camStop = (v) => { if (v.stream) for (const t of v.stream.getTracks()) t.stop(); v.stream = null; if (v.ears) v.ears.ctx.close().catch(() => {}); v.ears = null; };
async function vmsgOpen(k) {
  const tgt = voiceTarget(k);
  if (!tgt) return toast("You can't send files here");
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast("This browser can't record video messages");
  const { s, chId, t } = tgt, ch = s.channels.get(chId), comp = composeOf(k), v = { k, tgt, state: "asking", chunks: [], bytes: 0, cams: [] };
  v.show = mkEl("div", { class: "vm-show" }); v.bar = mkEl("div", { class: "vm-bar" });
  v.win = dialogBox({ id: "dlgVmsg", title: "Video message", icon: "camera", size: innerWidth <= 680 ? "full" : "lg", cls: "vm-dlg", focus: "none",
    sub: `${comp && comp.mode === "reply" ? "Your reply in" : "To"} ${t ? t.name : s.dm ? dmTitle(s) : "#" + (ch ? ch.name : "?")}, up to a minute`,
    tools: [{ icon: "more", label: "Camera and microphone", run: (w, b) => vmsgDevices(v, b) }], body: [v.show, v.bar],
    guard: () => (["rec", "saving", "ready"].includes(v.state) ? "Your recording isn't sent." : ""),
    acts: [{ label: "Cancel", close: true }, { label: "Send", primary: true, run: () => vmsgSend(v) }], onclose: () => vmsgEnd(v) });
  await camStart(v);
}
function vmsgEnd(v) {
  clearInterval(v.tick);
  v.gone = true;
  try { if (v.mr && v.mr.state !== "inactive") v.mr.stop(); } catch {}
  camStop(v); vmsgDrop(v);
}
// the film that was recorded goes
function vmsgDrop(v) {
  if (!v.url) return;
  const x = v.show.querySelector("video");
  if (x) { x.pause(); x.removeAttribute("src"); }
  URL.revokeObjectURL(v.url); v.url = null;
}
async function camStart(v) {
  clearInterval(v.tick);
  v.state = "asking"; vmsgDraw(v);
  camStop(v); vmsgDrop(v);
  // (the devices of Settings → Voice & Video, unless others were chosen here; one that isn't there now: the system's choice)
  const pick = (vcamPick ||= { cam: callPrefs.cam, mic: callPrefs.mic }), turn = v.turn = (v.turn || 0) + 1;
  const ask = (cam, mic, sound = true) => navigator.mediaDevices.getUserMedia({ audio: sound && { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: { ...(cam ? { deviceId: { exact: cam } } : { facingMode: vcamFace }), width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } } });
  const missing = (then) => (e) => { if (!/^(NotFound|Overconstrained)Error$/.test(e && e.name)) throw e; return then(); };
  let stream;
  try {
    stream = await ask(pick.cam, pick.mic).catch(missing(() => ask("", "").catch(missing(() => ask("", "", false))))); // (last: no microphone at all, a film without sound)
  } catch (e) { if (!v.gone && turn === v.turn) { console.warn("camera:", e && e.name); v.why = camError(e); v.state = "none"; vmsgDraw(v); } return; }
  if (v.gone || turn !== v.turn) { for (const t of stream.getTracks()) t.stop(); return; }
  v.stream = stream;
  const cam = stream.getVideoTracks()[0];
  v.mirror = (cam.getSettings() || {}).facingMode !== "environment";
  cam.onended = () => { if (v.stream !== stream) return; if (v.state === "rec") vmsgStop(v); else if (v.state === "live") { v.why = ["The camera is gone", "Plug it in again, or choose another one under ⋯."]; v.state = "none"; vmsgDraw(v); } };
  vmsgSound(v);
  try { v.cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch { v.cams = []; }
  if (v.gone || turn !== v.turn) return;
  v.state = "live"; vmsgDraw(v);
}
// the sound: on or off, and how loud it is (into an analyser, never to the speakers)
function vmsgSound(v) {
  const mic = v.stream && v.stream.getAudioTracks()[0];
  v.mic = !!mic;
  if (!mic) return;
  mic.enabled = !vcamMute;
  if (v.ears) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), an = ctx.createAnalyser();
    an.fftSize = 512; ctx.createMediaStreamSource(new MediaStream([mic])).connect(an); ctx.resume().catch(() => {});
    v.ears = { ctx, an, buf: new Float32Array(an.fftSize) };
  } catch { v.ears = null; }
}
const vmsgLoud = (v) => { if (!v.ears || vcamMute) return 0; v.ears.an.getFloatTimeDomainData(v.ears.buf); let sum = 0; for (const x of v.ears.buf) sum += x * x; return Math.min(1, Math.sqrt(Math.sqrt(sum / v.ears.buf.length)) * 1.6); };
// ⋯: which camera and microphone
async function vmsgDevices(v, b) {
  let all = [];
  try { all = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const off = v.state === "rec" ? "Not while it records" : v.state === "ready" ? "This one is recorded: Take it again first" : "", pick = vcamPick || {};
  const part = (title, icon, kind, key) => {
    const l = all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"), set = (id) => { pick[key] = id; if (key === "cam" && !id) vcamFace = "user"; camStart(v); };
    return [{ title }, { label: "The system's choice", icon, picked: !l.some((d) => d.deviceId === pick[key]), off, run: () => set("") }, ...l.map((d, i) => ({ label: d.label || `${title} ${i + 1}`, icon, picked: d.deviceId === pick[key], off, run: () => set(d.deviceId) }))];
  };
  openMenu(b, [...part("Camera", "camera", "videoinput", "cam"), "-", ...part("Microphone", "mic", "audioinput", "mic")], { kind: "vmsg", label: "Camera and microphone", align: "end" });
}
// the other camera: front and back on a phone, else the next one
function vmsgFlip(v) {
  const now = v.stream ? v.stream.getVideoTracks()[0].getSettings() : {};
  if (now.facingMode) { vcamFace = now.facingMode === "environment" ? "user" : "environment"; vcamPick.cam = ""; }
  else { const i = v.cams.findIndex((d) => d.deviceId === now.deviceId); vcamPick.cam = v.cams[(i + 1) % v.cams.length].deviceId; }
  camStart(v);
}
function vmsgRec(v) {
  const want = VMSG_TYPES.find((x) => { try { return MediaRecorder.isTypeSupported(x); } catch { return false; } }) || "";
  const o = { videoBitsPerSecond: 1000000, audioBitsPerSecond: 48000 };
  try { v.mr = new MediaRecorder(v.stream, want ? { mimeType: want, ...o } : o); }
  catch (e) { console.error(e); return v.win.say("This browser can't record video messages"); }
  v.type = (v.mr.mimeType || want || "video/webm").split(";")[0].trim().toLowerCase();
  v.chunks = []; v.bytes = 0;
  v.mr.ondataavailable = (e) => { if (e.data && e.data.size) { v.chunks.push(e.data); v.bytes += e.data.size; if (v.bytes > MAX_FILE - 400000) vmsgStop(v, true); } };
  v.mr.onstop = () => vmsgStopped(v);
  v.mr.onerror = (e) => { console.error(e.error || e); if (!v.gone) { camStart(v); v.win.say("Recording stopped: the camera failed"); } };
  const cam = v.show.querySelector("video");
  v.w = cam.videoWidth; v.h = cam.videoHeight; v.th = frameOf(cam, v.w, v.h);
  try { v.mr.start(500); } catch (e) { console.error(e); return v.win.say("Couldn't start recording"); }
  v.win.say("");
  v.t0 = performance.now(); v.own = true; v.state = "rec"; vmsgDraw(v);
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
// full: it stopped by itself, a minute is over
function vmsgStop(v, full = false) {
  if (v.state !== "rec") return;
  v.own = !full; v.d = vmsgLen(v);
  v.state = "saving"; vmsgDraw(v);
  try { v.mr.stop(); } catch { vmsgStopped(v); }
}
const vmsgLen = (v) => Math.min(VMSG_MAX, (performance.now() - v.t0) / 1000);
function vmsgStopped(v) {
  if (v.gone || !["rec", "saving"].includes(v.state)) return;
  if (v.state === "rec") { v.own = false; v.d = vmsgLen(v); } // (the camera went away)
  camStop(v);
  v.blob = new Blob(v.chunks, { type: v.type }); v.chunks = [];
  const bad = !v.blob.size ? "Nothing was recorded" : v.d < 0.5 ? "That was too short to send" : v.blob.size > MAX_FILE ? "That recording is over 10 MB" : "";
  if (bad) { camStart(v); v.win.say(bad, "warn"); return; }
  v.url = URL.createObjectURL(v.blob);
  v.state = "ready"; vmsgDraw(v);
}
// the picture and the line under it, as they are now
function vmsgDraw(v) {
  const st = v.state, round = (cls, ico, label, run) => mkEl("button", { type: "button", class: "icon-btn vm-b " + cls, ico, title: label, "aria-label": label, onclick: run });
  clearInterval(v.tick);
  v.win.ready(st === "ready", "Record something first");
  if (st === "rec") {
    const time = mkEl("span", { text: "0:00 / " + fmtVoice(VMSG_MAX) }), pill = mkEl("div", { class: "vm-rec", role: "timer" }, mkEl("span", { class: "voice-dot", "aria-hidden": "true" }), time);
    v.show.append(pill);
    v.main.classList.add("on"); v.main.title = "Stop"; v.main.setAttribute("aria-label", "Stop recording");
    if (v.flip) v.flip.hidden = true;
    v.tick = setInterval(() => {
      const t = vmsgLen(v);
      time.textContent = fmtVoice(Math.floor(t)) + " / " + fmtVoice(VMSG_MAX); pill.classList.toggle("late", VMSG_MAX - t <= 10);
      v.main.style.setProperty("--p", t / VMSG_MAX * 100 + "%"); v.sound.style.setProperty("--lvl", vmsgLoud(v));
      if (t >= VMSG_MAX) vmsgStop(v, true);
    }, 100);
    return;
  }
  if (st === "saving") { v.main.disabled = true; return; }
  if (st === "asking") {
    v.show.replaceChildren(mkEl("div", { class: "vm-wait", role: "status" }, lsEmpty({ icon: "camera", title: "Waiting for the camera", text: "Your browser may ask if Hive may use it." }))); // (what is under it stays, so nothing jumps)
    if (!v.bar.childElementCount) v.bar.append(mkEl("i"), round("vm-main", "", "Record", null), mkEl("i"));
    for (const b of v.bar.querySelectorAll("button")) b.disabled = true;
    return;
  }
  if (st === "none") { v.show.replaceChildren(lsEmpty({ icon: "camera-off", title: v.why[0], text: v.why[1], act: { label: "Try again", icon: "refresh", run: () => { camStart(v); } } })); v.bar.replaceChildren(); return; }
  if (st === "live") {
    const x = mkEl("video", { class: v.mirror ? "mirror" : null, playsinline: true });
    x.muted = true; x.autoplay = true; x.srcObject = v.stream; x.play().catch(() => {});
    v.show.replaceChildren(x);
    v.main = round("vm-main", "", "Record", () => (v.state === "rec" ? vmsgStop(v) : vmsgRec(v)));
    v.sound = round("vm-mic", "mic", "", () => { vcamMute = !vcamMute; vmsgSound(v); look(); });
    const look = () => { const on = v.mic && !vcamMute, l = !v.mic ? "No microphone found: this one has no sound" : on ? "Record without sound" : "Record the sound too"; v.sound.replaceChildren(icon(on ? "mic" : "mic-off")); v.sound.title = l; v.sound.setAttribute("aria-label", l); v.sound.classList.toggle("off", !on); v.sound.disabled = !v.mic; v.sound.style.setProperty("--lvl", 0); };
    look();
    v.flip = v.cams.length > 1 ? round("vm-flip", "swap", "Other camera", () => vmsgFlip(v)) : null;
    v.main.disabled = true;
    x.onloadeddata = () => { v.main.disabled = false; if (!v.win.el.contains(document.activeElement) || document.activeElement === v.win.el) v.main.focus({ preventScroll: true }); };
    v.bar.replaceChildren(v.sound, v.main, v.flip || mkEl("i"));
    v.tick = setInterval(() => v.sound.style.setProperty("--lvl", vmsgLoud(v)), 100);
    return;
  }
  const x = mkEl("video", { playsinline: true, controls: true, src: v.url }), again = fmBtn({ label: "Take it again", icon: "refresh", run: () => { camStart(v); } });
  fixLength(x);
  v.show.replaceChildren(x);
  v.bar.replaceChildren(mkEl("i"), again, mkEl("i"));
  // (Enter sends it, but not when it stopped by itself just as someone was about to press Stop)
  (v.own ? v.win.el.querySelector("#dlgVmsgOk") : x).focus({ preventScroll: true });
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
  if (v.state !== "ready") return false;
  const no = (why) => { v.win.say(why); return false; }, now = voiceTarget(v.k), { s, chId, t } = v.tgt;
  if (!now || now.s !== s || now.chId !== chId || now.t !== t) return no("You can't send files here anymore");
  if (!(await ensureName()) || v.gone) return false;
  const wait = t ? threadSlowLeft(s, t) : slowLeft(s, chId);
  if (wait) return no(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  const payload = { k: "msg", t: "" }, comp = composeOf(v.k);
  if (comp && comp.mode === "reply") { payload.re = comp.id; replyExp(t ? t.box : boxFor(s, chId), payload); }
  const vmsg = { d: Math.max(0.1, Math.round(v.d * 10) / 10) };
  if (v.th) vmsg.th = v.th;
  const a = { file: v.blob, name: "video-message." + (v.type === "video/mp4" ? "mp4" : "webm"), type: v.type, size: v.blob.size, url: null, w: v.w || 0, h: v.h || 0, vmsg };
  try { sendOptimistic(s, t ? { t } : { chId }, payload, [a]); }
  catch (e) { if (!e || !e.quiet) console.error(e); return no(e && e.quiet ? e.message : "Couldn't send the video message"); }
  if (t) lastSentThread.set(t.id, Date.now()); else lastSent.set(chId, Date.now());
  if (comp && comp.mode === "reply") { if (v.k === "thread") setThreadCompose(null); else setCompose(null); }
  if (!t) { markSeen(s, chId); if (cur() === s && s.current === chId) composerExtras(s, curChannel()); }
  return true;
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

import { MAX_FILE } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { isTouch, rand, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { topDialog } from "../kit/float.js";
import { menuEl } from "../kit/menu.js";
import { composerExtras } from "../server/legacy-claim.js";
import { fmtLeft } from "../server/role-picker.js";
import { slowLeft } from "../channels/slowmode.js";
import { markSeen } from "../chat/read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { inSight } from "../render/panes.js";
import { ensureName } from "../chat/flows.js";
import { sendOptimistic } from "../chat/delivery.js";
import { prefs } from "../settings/prefs.js";
import { laterFmt } from "./send-later.js";
import { BOX, draftDraw, inBox } from "../composer/boxes.js";
import { attachNo, postNo } from "../chat/extras.js";
import { toChat } from "../composer/submit.js";
import { replyInto } from "../composer/drafts.js";
import { fileBytes } from "../chat/forwarding.js";
import { vtxDraw, vtxRecEditor, vtxRecEnd, vtxRecStart, vtxRecVoice } from "./voice-transcripts.js";
import { vmsgSync } from "./video-message.js";

// ---------- voice messages ----------
// The 🎤 button in both message boxes (only where I may attach files): click to record (MediaRecorder:
// opus in webm, audio/mp4 on Safari), a timer and a level meter; Stop → a preview with Send / Discard.
// VOICE_MAX seconds at most (it stops by itself), Esc or 🗑 throws it away, with Undo. It belongs to the draft of its chat
// (d.voice, composer/drafts.js): when that chat leaves the message box, or a message is edited in it, the recording stops and
// waits there, like words and files. So the microphone is never on without its panel in sight. It goes out as an ordinary
// attachment (encrypted like every file, see uploadAttachments; the channel's or the message's exp like
// any message, see sendOptimistic) whose file entry also carries
//   voice: {d: seconds (0.1 steps, ≤ VOICE_MAX + 5), w: [1..128 integers 0..255]: the waveform's peaks}
// checked strictly on receive (cleanVoice); older apps just see an audio file. Since 16 Nov 2026 it may also carry
//   tx: the sender's transcript (text, ≤ VOICE_TX_MAX characters; see "voice message transcripts" below)
// which older apps drop. A voice message shows as a
// small player that downloads and decrypts only when you press play (never by itself); one plays at a time.
// Hooks: composerExtras / renderThreadHead (voiceSync), boxDraw (voiceDraw), draftsSweep (voiceDrop), uploadAttachments, cleanFiles (voiceKeep),
// reuploadFiles (forwarding), renderFiles, snippet.
export const VOICE_MAX = 300, VOICE_MIN = 0.5, VOICE_PEAKS = 64, VOICE_SPEEDS = [1, 1.5, 2], VOICE_TX_MAX = 4000;
const VOICE_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
// a recording, d.voice of its draft: {id, d, state: asking|rec|saving|ready, panel, seen: when that was last in sight, stream, mr, ctx, an, ...,
// gone: it was thrown away or sent}
let vrec = null; // the one that has the microphone, or asks for it
const vplay = new Map(); // player key (file path, or "rec:<id>" for the preview) -> state, shared by its redraws
export let vNow = null; // the player that's playing (only one at a time)
export const fmtVoice = (sec) => { const t = Math.max(0, Math.round(sec)); return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0"); };

export function cleanVoice(v, type) {
  if (!v || typeof v !== "object" || Array.isArray(v) || !/^audio\/[a-z0-9.+-]+$/.test(type || "")) return null;
  const { d, w } = v;
  if (typeof d !== "number" || !Number.isFinite(d) || d <= 0 || d > VOICE_MAX + 5) return null;
  if (!Array.isArray(w) || !w.length || w.length > 128 || !w.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return null;
  const out = { d: Math.max(0.1, Math.round(d * 10) / 10), w: w.slice() };
  // tx (voice transcripts): text only, control and direction characters out, at most VOICE_TX_MAX characters; else dropped
  if (typeof v.tx === "string") {
    const t = v.tx.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, VOICE_TX_MAX);
    if (t) out.tx = t;
  }
  return out;
}
// cleanFiles hook: a valid voice field stays on the cleaned file entry
export function voiceKeep(src, dst) { const v = src && dst && cleanVoice(src.voice, dst.type); if (v) dst.voice = v; }
// renderFiles hook: the player, and under it the transcript (voice transcripts: vtxDraw; empty and hidden without one)
export function voiceFile(s, f) {
  const p = voicePlayer(f.p, f.voice, () => fileBytes(s, f).then((b) => URL.createObjectURL(new Blob([b], { type: f.type }))));
  const tx = mkEl("div", { class: "vtx", hidden: true });
  tx._vtx = { s, f };
  vtxDraw(tx);
  return mkEl("div", { class: "voice-box" }, p, tx);
}

// where a voice message from this message box would go, or null (no box, can't post, can't attach)
export function voiceTarget(k) {
  const at = BOX[k].at();
  return at && !BOX[k].ta.disabled && !postNo(at.s, at.th, at.chId) && !attachNo(at.s, at.chId) ? { s: at.s, chId: at.chId, t: at.th } : null;
}
// composerExtras / renderThreadHead hook: the 🎤 button there or not
export function voiceSync(k) {
  const { ta } = BOX[k];
  if (!ta) return;
  const id = k === "thread" ? "tVoiceBtn" : "voiceBtn";
  let b = $(id);
  if (!b) {
    b = mkEl("button", { type: "button", id, class: "icon-btn voice-btn", title: "Record a voice message", "aria-label": "Record a voice message", ico: "mic", onclick: () => voiceStart(k) });
    ta.after(b);
  }
  b.hidden = !voiceTarget(k);
  vmsgSync(k); // 📹, under the same rules (video messages)
}
// boxDraw's hook: the recorder lies on top of box k while its chat has a voice message
export function voiceDraw(k) {
  const { d, form, ta } = BOX[k], box = ta.closest(".input-box"), r = d.edit ? null : d.voice, was = box.querySelector(".voice-rec"), had = !!was && was.contains(document.activeElement);
  if (was && !(r && r.panel === was)) { was.remove(); voiceHush(was); }
  box.classList.toggle("voice-on", !!r); form.classList.toggle("voice-active", !!r); // (the form's own Send hides meanwhile)
  if (r && r.panel.parentElement !== box) box.append(r.panel);
  if (r) voiceWord(r);
  if (had && !r && !ta.disabled && !isTouch) ta.focus();
  if (vrec && vrec.d.edit) voiceAway(vrec);
}
// what its button does, with what was picked for the next message
function voiceWord({ panel, d: { later } }) {
  const b = panel.querySelector(".voice-send"), word = later ? "Schedule" : "Send";
  if (b) { b.textContent = word; b.setAttribute("aria-label", word + " the voice message"); b.title = later ? "Goes out " + laterFmt(later) : ""; }
}
// its panel isn't in sight any more (voiceTick): the microphone goes off, and what was recorded waits in its chat
function voiceAway(r) {
  const { d } = r;
  if (r.state !== "rec" || performance.now() - r.t0 < VOICE_MIN * 1000) return void voiceDrop(d);
  voiceStop(r);
  if (d.edit) toast("Recording stopped. Your voice message is back after the edit"); else if (prefs.chat.drafts) toChat(d, "Recording stopped. Your voice message waits in its chat", "");
}
function micError(e) {
  const n = e && e.name;
  if (n === "NotAllowedError" || n === "SecurityError" || n === "PermissionDeniedError") return "Hive may not use your microphone. Allow it for this site in your browser, then try again.";
  if (n === "NotFoundError" || n === "OverconstrainedError" || n === "DevicesNotFoundError") return "No microphone found";
  if (n === "NotReadableError" || n === "AbortError") return "Your microphone is busy or not working";
  return "Couldn't start the microphone";
}
async function voiceStart(k) {
  const { d } = BOX[k];
  if (vrec || d.voice) return toast("You're already recording a voice message");
  if (!voiceTarget(k)) return toast("You can't send files here");
  const md = navigator.mediaDevices;
  if (typeof MediaRecorder === "undefined" || !md || !md.getUserMedia) return toast("This browser can't record voice messages");
  const r = vrec = d.voice = { id: rand(8), d, state: "asking", chunks: [], live: [], panel: mkEl("div", { class: "voice-rec", role: "group", "aria-label": "Voice message" }) };
  const failed = (why) => { if (!r.gone) { voiceDrop(d); toast(why); } };
  voicePanel(r); voiceDraw(k);
  let stream;
  try { stream = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { return failed(micError(e)); }
  if (!inBox(d)) voiceDrop(d);
  if (r.gone) { for (const x of stream.getTracks()) x.stop(); return; } // thrown away meanwhile, or one is somewhere else
  r.stream = stream;
  const want = VOICE_TYPES.find((x) => { try { return MediaRecorder.isTypeSupported(x); } catch { return false; } }) || "";
  try { r.mr = new MediaRecorder(stream, want ? { mimeType: want, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 }); }
  catch { try { r.mr = new MediaRecorder(stream); } catch (e) { console.error(e); return failed("This browser can't record voice messages"); } }
  r.type = ((r.mr.mimeType || want || "audio/webm").split(";")[0].trim().toLowerCase().replace(/^video\//, "audio/"));
  if (!/^audio\/(webm|mp4|ogg|aac|mpeg)$/.test(r.type)) r.type = "audio/webm";
  r.mr.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
  r.mr.onstop = () => voiceStopped(r);
  r.mr.onerror = (e) => { console.error(e.error || e); failed("Recording stopped: the microphone failed"); };
  try { // the level meter: the microphone into an analyser, never to the speakers
    r.ctx = new (window.AudioContext || window.webkitAudioContext)();
    r.an = r.ctx.createAnalyser(); r.an.fftSize = 1024;
    r.ctx.createMediaStreamSource(stream).connect(r.an);
    r.ctx.resume().catch(() => {});
  } catch { r.ctx = null; r.an = null; }
  try { r.mr.start(1000); }
  catch (e) { console.error(e); return failed("Couldn't start recording"); }
  r.t0 = r.seen = performance.now();
  r.state = "rec";
  r.tick = setInterval(() => voiceTick(r), 60);
  r.cap = setTimeout(() => { if (r.state === "rec") { voiceStop(r); toast("Voice messages can be 5 minutes at most"); } }, VOICE_MAX * 1000);
  voicePanel(r);
  vtxRecStart(r).catch((e) => console.warn("transcript:", e && e.name)); // (voice transcripts: only with voice:attach)
}
const VOICE_HID = 400; // ms out of sight: another chat is open, its pane is hidden (a window too narrow for two), or something lies over it. It isn't just changing places
function voiceTick(r) {
  if (r.gone || r.state !== "rec") return;
  const now = performance.now(), sec = (now - r.t0) / 1000;
  if (inSight(r.panel)) r.seen = now; else if (now - r.seen > VOICE_HID) return voiceAway(r);
  if (sec >= VOICE_MAX) { voiceStop(r); toast("Voice messages can be 5 minutes at most"); return; }
  let lvl = 0;
  if (r.an) {
    const buf = r.buf || (r.buf = new Float32Array(r.an.fftSize));
    r.an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    lvl = Math.sqrt(sum / buf.length);
  }
  r.live.push(lvl);
  if (r.timeEl) r.timeEl.textContent = fmtVoice(Math.floor(sec));
  if (r.meter) {
    const bars = r.meter.children, n = bars.length;
    for (let i = 0; i < n; i++) {
      const v = r.live[r.live.length - n + i] || 0;
      bars[i].style.height = Math.round(8 + Math.min(1, Math.sqrt(v) * 1.6) * 92) + "%";
    }
  }
}
function voiceStop(r) {
  if (r.state !== "rec") return;
  r.elapsed = (performance.now() - r.t0) / 1000;
  r.state = "saving";
  if (r.tx) r.tx.stop(); // (voice transcripts) the last words still come in
  try { if (r.mr.state !== "inactive") r.mr.stop(); else voiceStopped(r); } catch { voiceStopped(r); }
  voiceRelease(r);
  voicePanel(r);
}
// the microphone, the meter and the timers go (the recording itself stays)
function voiceRelease(r) {
  if (vrec === r) vrec = null;
  clearInterval(r.tick); clearTimeout(r.cap);
  if (r.stream) for (const x of r.stream.getTracks()) x.stop();
  if (r.ctx) r.ctx.close().catch(() => {});
  r.stream = null; r.ctx = null; r.an = null;
}
async function voiceStopped(r) {
  if (r.gone || r.done) return;
  r.done = true;
  const bad = (why) => { if (r.d.voice === r) { voiceDrop(r.d); toast(why); } else voiceFree(r); }; // (else: it was thrown away already)
  const blob = new Blob(r.chunks, { type: r.type });
  r.chunks = [];
  if (!blob.size) return bad("Nothing was recorded");
  if (blob.size > MAX_FILE) return bad("That recording is over 10 MB");
  const voice = await voiceAnalyze(blob, r.live, r.elapsed || 0);
  if (r.gone) return;
  if (r.tx) { r.txText = await vtxRecEnd(r); if (r.gone) return; } // (voice transcripts)
  if (voice.d < VOICE_MIN) return bad("That was too short to send");
  r.blob = blob; r.voice = voice; r.url = URL.createObjectURL(blob);
  r.state = "ready";
  voicePanel(r);
}
// {d, w}: the length and VOICE_PEAKS levels (RMS per slice, the loudest = 255) from the decoded audio;
// if this browser can't decode its own recording, the meter's levels and the timer
async function voiceAnalyze(blob, live, secs) {
  let d = secs, raw = null;
  try {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buf = await new OAC(1, 1, 44100).decodeAudioData(await blob.arrayBuffer());
    if (buf.duration > 0 && Number.isFinite(buf.duration)) d = buf.duration;
    raw = voicePeaks(buf);
  } catch (e) { console.warn("voice message: couldn't decode the recording, using the live levels", e); }
  if (!raw) raw = voiceResample(live, VOICE_PEAKS);
  const top = Math.max(0.02, ...raw);
  return { d: Math.max(0.1, Math.round(Math.min(d, VOICE_MAX + 1) * 10) / 10), w: raw.map((x) => Math.round(Math.min(1, x / top) * 255)) };
}
function voicePeaks(buf) {
  const n = buf.length, out = [], chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  for (let i = 0; i < VOICE_PEAKS; i++) {
    const a = Math.floor(i * n / VOICE_PEAKS), b = Math.min(n, Math.max(a + 1, Math.floor((i + 1) * n / VOICE_PEAKS)));
    let sum = 0;
    for (const ch of chans) for (let j = a; j < b; j++) sum += ch[j] * ch[j];
    out.push(b > a ? Math.sqrt(sum / ((b - a) * chans.length)) : 0);
  }
  return out;
}
function voiceResample(list, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * list.length / n), b = Math.max(a + 1, Math.floor((i + 1) * list.length / n));
    let m = 0;
    for (let j = a; j < b && j < list.length; j++) m = Math.max(m, list[j]);
    out.push(m);
  }
  return out;
}
// ---- what becomes of it
// nothing of it is needed any more
function voiceFree(r) {
  r.gone = true;
  voiceRelease(r);
  if (r.tx) r.tx.abort(); // (voice transcripts)
  try { if (r.mr && r.mr.state !== "inactive") r.mr.stop(); } catch {}
  const st = vplay.get("rec:" + r.id);
  if (st) { if (st.audio) { st.audio.pause(); st.audio.removeAttribute("src"); } if (vNow === st) vNow = null; vplay.delete(st.key); }
  if (r.url) URL.revokeObjectURL(r.url);
}
// draft d has none any more: it is sent, or its chat is gone. true when there was one
export function voiceDrop(d) {
  const r = d.voice;
  if (!r) return false;
  d.voice = null; voiceFree(r); draftDraw(d);
  return true;
}
// by hand, with a moment to think better of it
const VOICE_BACK = 7000; // ms
function voiceDiscard(r) {
  const { d } = r;
  if (r.state === "asking" || (r.state === "rec" && performance.now() - r.t0 < VOICE_MIN * 1000)) { voiceDrop(d); return toast("Voice message discarded"); }
  voiceStop(r);
  d.voice = null; draftDraw(d);
  const over = setTimeout(() => voiceFree(r), VOICE_BACK + 500);
  toast("Voice message discarded", { action: "Undo", ms: VOICE_BACK, run: () => { if (d.voice || r.gone || S.servers.get(d.s.id) !== d.s) return; clearTimeout(over); d.voice = r; draftDraw(d); } });
}
// nobody hears its preview any more
const voiceHush = (panel) => { const el = panel.querySelector("[data-vk]"), st = el && vplay.get(el.dataset.vk); if (st && st.audio) st.audio.pause(); };
// Esc: the one in the box that has the focus, or the only one there is when nothing has it
function voiceEsc(e) {
  if (e.key !== "Escape" || menuEl || topDialog() || $("viewer")) return;
  const a = document.activeElement, all = Object.values(BOX).filter(({ d, form }) => d.voice && !d.edit && d.voice.panel.offsetParent && (a === document.body || form.contains(a)));
  if (all.length !== 1) return;
  e.preventDefault(); e.stopPropagation();
  const r = all[0].d.voice;
  if (a.closest(".voice-tx-edit")) r.panel.querySelector(".voice-send").focus(); else voiceDiscard(r); // (out of the transcript first)
}
export function wireVoice() { document.addEventListener("keydown", voiceEsc, true); }

// the recorder over the message box: waiting / recording (timer, meter, Stop) / the preview (Send)
function voicePanel(r) {
  const p = r.panel, a = document.activeElement, on = (b) => { if (a === document.body || p.contains(a) || (p.parentElement && p.closest("form").contains(a))) b.focus(); }; // (not away from something else)
  p.textContent = "";
  r.timeEl = r.meter = null;
  const x = mkEl("button", { type: "button", class: "icon-btn voice-x", title: "Discard (Esc)", "aria-label": "Discard the voice message", ico: "trash", onclick: () => voiceDiscard(r) });
  if (r.state === "asking" || r.state === "saving") {
    p.append(x, mkEl("span", { class: "voice-wait", text: r.state === "asking" ? "Waiting for the microphone…" : "Getting it ready…" }));
    return;
  }
  if (r.state === "rec") {
    r.timeEl = mkEl("span", { class: "voice-time", text: "0:00", "aria-live": "off" });
    r.meter = mkEl("span", { class: "voice-meter", "aria-hidden": "true" }, Array.from({ length: 32 }, () => mkEl("i")));
    const stop = mkEl("button", { type: "button", class: "voice-stop", title: "Stop recording", onclick: () => voiceStop(r) }, mkEl("span", { class: "voice-stop-ico", "aria-hidden": "true" }), "Stop");
    p.append(x, mkEl("span", { class: "voice-dot", title: "Recording", "aria-label": "Recording" }), r.timeEl, mkEl("span", { class: "voice-max", text: "/ " + fmtVoice(VOICE_MAX) }), r.meter, stop);
    on(stop);
    return;
  }
  const send = mkEl("button", { type: "button", class: "primary voice-send", onclick: () => voiceSend(r) });
  p.append(x, voicePlayer("rec:" + r.id, r.voice, async () => r.url), send);
  voiceWord(r);
  vtxRecEditor(r); // (voice transcripts)
  on(send);
}
async function voiceSend(r) {
  if (r.state !== "ready" || r.sending) return;
  r.sending = true;
  const ok = await ensureName(), { d } = r, { s, chId, th: t } = d;
  r.sending = false;
  if (!ok || d.voice !== r) return;
  const no = postNo(s, t, chId) || attachNo(s, chId), wait = no ? 0 : slowLeft(s, chId, t);
  if (no || wait) return toast(no || `Slowmode: you can send again in ${fmtLeft(wait)}`);
  const payload = { k: "msg", t: "" }, out = replyInto(d, payload);
  const ext = { "audio/mp4": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/ogg": "ogg" }[r.type] || "webm";
  const a = { file: r.blob, name: "voice-message." + ext, type: r.type, size: r.blob.size, url: null, w: 0, h: 0, voice: vtxRecVoice(r) }; // (voice transcripts: with tx)
  try { sendOptimistic(s, t ? { t } : { chId }, payload, [a]); }
  catch (e) { if (!e || !e.quiet) console.error(e); return toast(e && e.quiet ? e.message : "Couldn't send the voice message"); }
  voiceDrop(d);
  out();
  if (!t) { markSeen(s, chId); if (cur() === s && s.current === chId) composerExtras(s, curChannel()); }
}

// ---- the player: ▶/❚❚, the waveform (click or ←/→ to seek), the time, the speed
function voicePlayer(key, voice, getUrl) {
  let st = vplay.get(key);
  if (!st) { st = { key, voice, getUrl, audio: null, pos: 0, speed: 1, busy: false, err: false, els: new Set() }; vplay.set(key, st); }
  const play = mkEl("button", { type: "button", class: "voice-play", onclick: (e) => { e.stopPropagation(); voiceToggle(st); } });
  const wave = mkEl("div", { class: "voice-wave", role: "slider", tabindex: "0", "aria-label": "Voice message position", "aria-valuemin": "0", "aria-valuemax": String(Math.round(voice.d)) },
    voice.w.map((h) => { const i = mkEl("i"); i.style.height = Math.max(10, Math.round(h / 255 * 100)) + "%"; return i; }));
  wave.onclick = (e) => { e.stopPropagation(); const b = wave.getBoundingClientRect(); if (b.width) voiceSeek(st, (e.clientX - b.left) / b.width * voice.d); };
  wave.onkeydown = (e) => {
    const step = { ArrowRight: 5, ArrowLeft: -5, Home: -1e9, End: 1e9 }[e.key];
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); voiceToggle(st); return; }
    if (!step) return;
    e.preventDefault(); e.stopPropagation();
    voiceSeek(st, voicePos(st) + step);
  };
  const time = mkEl("span", { class: "voice-dur" });
  const speed = mkEl("button", { type: "button", class: "voice-speed", title: "Playback speed", onclick: (e) => {
    e.stopPropagation();
    st.speed = VOICE_SPEEDS[(VOICE_SPEEDS.indexOf(st.speed) + 1) % VOICE_SPEEDS.length];
    if (st.audio) st.audio.playbackRate = st.speed;
    voicePaint(st);
  } });
  const el = mkEl("div", { class: "voice", "data-vk": key, onclick: (e) => e.stopPropagation() }, play, wave, time, speed);
  el.vp = { play, wave, time, speed };
  for (const o of st.els) if (!o.isConnected) st.els.delete(o); // older draws of it
  st.els.add(el);
  voicePaint(st, el);
  return el;
}
const voicePos = (st) => Math.min(st.voice.d, st.audio ? st.audio.currentTime || 0 : st.pos);
function voicePaint(st, only = null) {
  const d = st.voice.d, pos = voicePos(st), playing = !!(st.audio && !st.audio.paused && !st.audio.ended);
  const on = Math.round(pos / d * st.voice.w.length);
  for (const el of only ? [only] : st.els) {
    const { play, wave, time, speed } = el.vp;
    play.textContent = st.busy ? "…" : st.err ? "⚠" : playing ? "❚❚" : "▶︎";
    play.classList.toggle("busy", st.busy);
    const lbl = st.err ? "Couldn't load it. Try again" : playing ? "Pause" : "Play the voice message";
    play.setAttribute("aria-label", lbl); play.title = lbl;
    const bars = wave.children;
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle("on", i < on);
    wave.setAttribute("aria-valuenow", String(Math.round(pos)));
    wave.setAttribute("aria-valuetext", `${fmtVoice(pos)} of ${fmtVoice(d)}`);
    time.textContent = playing || pos > 0 ? fmtVoice(pos) : fmtVoice(d);
    speed.textContent = st.speed + "×";
    speed.setAttribute("aria-label", `Playback speed ${st.speed}×`);
  }
}
export async function voiceToggle(st) {
  if (st.busy) return;
  if (st.audio && !st.audio.paused) { st.audio.pause(); return; }
  if (!st.audio) {
    st.busy = true; st.err = false; voicePaint(st);
    try { st.audio = await voiceAudio(st); }
    catch (e) { console.warn("voice message:", e); st.busy = false; st.err = true; voicePaint(st); return toast("Couldn't load that voice message"); }
    st.busy = false;
  }
  if (vNow && vNow !== st && vNow.audio) vNow.audio.pause(); // one at a time
  for (const m of document.querySelectorAll(".fp audio")) m.pause(); // (file previews)
  vNow = st;
  const a = st.audio;
  if (a.ended || voicePos(st) >= st.voice.d - 0.05) a.currentTime = 0;
  a.playbackRate = st.speed;
  try { await a.play(); }
  catch (e) { if (!e || e.name !== "AbortError") { console.warn("voice message:", e); toast("Couldn't play that voice message"); } }
  voicePaint(st);
}
// the decrypted audio in an <audio> that is never in the page (no controls, never autoplays)
async function voiceAudio(st) {
  const url = await st.getUrl();
  const a = new Audio();
  a.preload = "auto";
  await new Promise((ok, no) => {
    a.onloadedmetadata = ok;
    a.onerror = () => no(new Error("this browser can't play it"));
    a.src = url;
  });
  a.onerror = null;
  if (!Number.isFinite(a.duration)) { // webm from MediaRecorder has no length in it: let the browser find it, so seeking works
    await new Promise((ok) => {
      const done = () => { clearTimeout(tm); a.removeEventListener("durationchange", chk); ok(); };
      const chk = () => { if (Number.isFinite(a.duration)) done(); };
      const tm = setTimeout(done, 3000);
      a.addEventListener("durationchange", chk);
      a.currentTime = 1e101;
    });
  }
  a.currentTime = Math.min(st.pos, Number.isFinite(a.duration) ? a.duration : st.pos);
  const loop = () => { if (!a.paused && !a.ended) { voicePaint(st); requestAnimationFrame(loop); } };
  a.onplay = () => { voicePaint(st); requestAnimationFrame(loop); };
  a.onpause = a.onseeked = a.ontimeupdate = () => voicePaint(st);
  a.onended = () => { a.currentTime = 0; st.pos = 0; voicePaint(st); };
  return a;
}
function voiceSeek(st, sec) {
  sec = Math.max(0, Math.min(st.voice.d, sec));
  if (st.audio) st.audio.currentTime = Number.isFinite(st.audio.duration) ? Math.min(sec, st.audio.duration) : sec;
  else st.pos = sec; // not loaded yet: it starts there when you press play
  voicePaint(st);
}

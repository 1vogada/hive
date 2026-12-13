import { DEMO } from "../core/constants.js";
import { copy, toast } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";
import { msgLinkUrl, whereOf } from "../chat/message-links.js";
import { fileBytes, forwardFlow } from "../chat/forwarding.js";
import { cleanVoice, fmtVoice, VOICE_TX_MAX, vrec } from "./voice.js";
import { remindDialog, remOf, savedMsgs, toggleSaved } from "../chat/saved.js";
import { PL, plGranted } from "../plugins/plugins.js";
import { PL_USER_ONLY } from "../plugins/overlay.js";
import { plPrivacySoon, plQuery, plUse } from "../plugins/permissions.js";

// ---------- voice message transcripts (plugin permissions voice:transcribe, voice:attach; since 16 Nov 2026) ----------
// PLUGINS.md "Voice transcripts". Hive does the work; the plugin (hive-plugins voice-transcripts) only switches it on for
// me, holds the language (voice.setup) and has the settings panel. The plugin never gets the audio or the text.
// Engine: the browser's own speech recognition, ON THE DEVICE ONLY: the Web Speech API with processLocally = true
// (Chrome 139+ on a computer). Hive never starts a recognizer without processLocally (Chrome's default sends the audio
// to Google), never where the browser lacks it (vtxSR) or ignores the audio track it is given (vtxTrackOk: it would
// listen to the microphone instead), and only once SpeechRecognition.available() says the language pack is on the
// device. The pack is downloaded by the browser itself, once, after Hive asked (vtxInstall). Nothing goes to Hive's
// site, the database or an AI provider, so the channel's AI switch doesn't come into it. An engine that sends audio off
// the device (an AI provider's speech-to-text with the person's key) would have to obey aiHelperWhyAt and say so in
// its permission's reason; none is built (see the report of 16 Nov, "voicetx").
//   voice:transcribe  a "Transcript" button under every voice message: the clip is decrypted (only on that click) and
//                     played SILENTLY into the recognizer (Web Audio: buffer → MediaStreamAudioDestination only, never
//                     the speakers), at normal speed, so a 1-minute clip takes about a minute. The text stays in this
//                     tab's memory (vtxMem, by file path), is never stored and never sent.
//   voice:attach      while I record, the recognizer also listens to the recording's microphone track; the preview
//                     shows the text above the message box, I can correct or remove it, and Send puts it into the voice
//                     field as tx (encrypted with the message like everything in it; cleanVoice: text, ≤ VOICE_TX_MAX).
//                     Older Hives drop tx and show the voice message as before.
// A transcript that came with a message (voice.tx) shows for everyone, collapsed, plugin or not: it is part of the
// message the sender chose to send.
export const VTX_LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
const vtxMem = new Map(); // file path -> {st: run|done|err, text, why, open, pos, d, partial, stop}
const vtxOpen = new Set(); // file paths whose transcript (sent with it, or made here) is unfolded
const VTX = { track: null, avail: new Map(), busy: null, t: 0 }; // track: start(track) works here (null: not checked)
const vtxSR = () => { const SR = window.SpeechRecognition; return typeof SR === "function" && "processLocally" in SR.prototype && typeof SR.available === "function" ? SR : null; };
// does start(track) take the track? A track that has ended must make it throw InvalidStateError; a browser that
// ignores the argument would start listening to the microphone instead, so it is stopped at once and counts as no.
function vtxTrackOk() {
  if (VTX.track !== null) return VTX.track;
  const SR = vtxSR();
  if (!SR) return (VTX.track = false);
  let ctx = null;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const t = ctx.createMediaStreamDestination().stream.getAudioTracks()[0];
    t.stop();
    const rec = new SR();
    rec.processLocally = true;
    try { rec.start(t); try { rec.abort(); } catch {} VTX.track = false; }
    catch (e) { VTX.track = !!e && e.name === "InvalidStateError"; }
  } catch { VTX.track = false; }
  if (ctx) ctx.close().catch(() => {});
  return VTX.track;
}
// the user plugin that turns on the Transcript button / transcripts while recording, or null
const vtxPlugin = (perm = "voice:transcribe") => { for (const r of PL.run.values()) if (!r.sid && plGranted(r, perm)) return r; return null; };
export const vtxLangOf = (r) => { const l = (r && r.vtxLang) || navigator.language || "en-US"; return VTX_LANG.test(l) ? l : "en-US"; };
function vtxLangName(l) { try { return new Intl.DisplayNames([navigator.language || "en"], { type: "language" }).of(l) || l; } catch { return l; } }
// "available" | "downloadable" | "downloading" | "unavailable" | "unsupported" (cached 30 s)
async function vtxAvail(lang, fresh = false) {
  const SR = vtxSR();
  if (!SR) return "unsupported";
  const c = VTX.avail.get(lang);
  if (c && !fresh && Date.now() - c.at < 30000) return c.v;
  let v = "unavailable";
  try { v = String(await SR.available({ langs: [lang], processLocally: true })); } catch {}
  VTX.avail.set(lang, { v, at: Date.now() });
  return v;
}
function vtxWhy(v, lang) {
  if (v === "unsupported") return "This browser can't turn speech into text on this device. Chrome 139 or newer on a computer can. (Hive never uses the online kind, which sends the audio away.)";
  if (v === "downloadable" || v === "downloading") return `Your browser needs its speech pack for ${vtxLangName(lang)} first.`;
  return `Your browser has no on-device speech pack for ${vtxLangName(lang)}. Try another language in the Voice transcripts panel (🧩 in the channel header); some browsers have none at all.`;
}
// what the plugin may know (never any text)
export async function vtxStatus(r) {
  const lang = vtxLangOf(r), v = await vtxAvail(lang, true);
  const ok = v !== "unsupported" && vtxTrackOk();
  return { engine: ok ? "on-device" : null, lang, pack: ok ? v : null, why: ok && v === "available" ? null : vtxWhy(ok ? v : "unsupported", lang),
    transcribe: plGranted(r, "voice:transcribe"), attach: plGranted(r, "voice:attach"), attachState: plQuery(r, "voice:attach") };
}
// the browser downloads its speech pack, after Hive asked
export async function vtxInstall(lang) {
  const SR = vtxSR();
  if (!SR || typeof SR.install !== "function" || !vtxTrackOk()) { toast(vtxWhy("unsupported", lang), { ms: 8000 }); return false; }
  const ok = await confirmBox({ title: `Download the speech pack for ${vtxLangName(lang)}?`, ok: "Download",
    text: "Your browser downloads it once from its maker (for Chrome: Google) and keeps it for every site; it can be tens of MB. After that, voice messages are written down on this device, without sending the audio anywhere." });
  if (!ok) return false;
  toast("Your browser is downloading the speech pack…");
  let done = false;
  try { done = !!(await SR.install({ langs: [lang], processLocally: true })); } catch (e) { console.warn("speech pack:", e && e.name); }
  VTX.avail.delete(lang);
  toast(done ? "Speech pack ready" : "Your browser couldn't download that speech pack");
  return done;
}
const vtxErr = (code) => Object.assign(new Error({
  "language-not-supported": "Your browser has no on-device speech pack for this language.",
  "service-not-allowed": "Your browser doesn't allow speech recognition on this site.", "not-allowed": "Your browser doesn't allow speech recognition on this site.",
  "audio-capture": "Couldn't read the audio.", network: "The browser wanted to go online for this, so it was stopped.",
}[code] || "The speech recognition failed."), { vtx: true });
const vtxClean = (t) => String(t || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, VOICE_TX_MAX);
// one on-device recognition over a live audio track: onText(all text so far) while it listens; stop() ends it (the last
// words still come in), abort() drops it. done → the text (an Error with a sentence when nothing came and it failed).
function vtxListen(track, lang, onText) {
  const SR = vtxSR();
  let prev = "", fin = "", want = true, rec = null, restarts = 0, fail = null, ok, no;
  const done = new Promise((a, b) => { ok = a; no = b; });
  const start = () => {
    rec = new SR();
    rec.lang = lang; rec.processLocally = true; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    fin = "";
    rec.onresult = (e) => {
      let f = "", t = "";
      for (let i = 0; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) f += " " + x[0].transcript; else t += " " + x[0].transcript; }
      fin = f;
      try { onText(vtxClean(prev + " " + f + " " + t)); } catch {}
    };
    rec.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") fail = e.error; };
    rec.onend = () => {
      prev = vtxClean(prev + " " + fin);
      fin = "";
      // on-device recognizers end by themselves after a pause: go on while the audio does
      if (want && !fail && track.readyState === "live" && restarts++ < 40) { try { start(); return; } catch { fail = "start"; } }
      want = false;
      if (fail && !prev) no(vtxErr(fail)); else ok(prev);
    };
    rec.start(track);
  };
  try { start(); } catch (e) { const d = Promise.reject(vtxErr(e && e.name)); d.catch(() => {}); return { done: d, stop() {}, abort() {} }; }
  return { done, stop() { want = false; try { rec.stop(); } catch {} }, abort() { want = false; try { rec.abort(); } catch {} } };
}

// ---- voice:transcribe: the Transcript button under a voice message
// the plugin started, stopped or its permissions changed: redraw; turned off, transcripts made here go (a running one stops)
export function vtxSoon() {
  if (VTX.t) return;
  VTX.t = setTimeout(() => {
    VTX.t = 0;
    if (!vtxPlugin()) { for (const m of vtxMem.values()) if (m.stop) m.stop(); vtxMem.clear(); }
    for (const el of document.querySelectorAll(".vtx")) vtxDraw(el);
  }, 50);
}
function vtxPaint(key) { for (const el of document.querySelectorAll(".vtx")) if (el._vtx && el._vtx.f.p === key) vtxDraw(el); }
export function vtxDraw(el) {
  if (!el._vtx) return;
  const { f } = el._vtx, key = f.p, tx = f.voice && f.voice.tx, m = vtxMem.get(key), r = vtxPlugin();
  el.textContent = "";
  if (!tx && !m && !r) { el.hidden = true; return; }
  el.hidden = false;
  const open = vtxOpen.has(key), text = tx || (m && m.text) || "";
  const tid = "vtx-" + key.replace(/[^\w-]/g, "_");
  const head = mkEl("div", { class: "vtx-head" });
  el.append(head);
  if (m && m.st === "run") {
    head.append(mkEl("span", { class: "vtx-run", role: "status", text: `Transcribing on this device… ${fmtVoice(m.pos)} / ${fmtVoice(m.d)}` }),
      mkEl("button", { type: "button", class: "vtx-stop", text: "Stop", onclick: (e) => { e.stopPropagation(); if (m.stop) m.stop(); } }));
    if (text) el.append(mkEl("div", { class: "vtx-text live", id: tid, text }));
    return;
  }
  if (tx || (m && m.st === "done" && m.text)) {
    const b = mkEl("button", { type: "button", class: "vtx-btn", "aria-expanded": String(open), "aria-controls": tid }, mkEl("span", { class: "vtx-chev", "aria-hidden": "true" }), "Transcript");
    b.onclick = (e) => { e.stopPropagation(); if (vtxOpen.has(key)) vtxOpen.delete(key); else vtxOpen.add(key); vtxPaint(key); };
    head.append(b);
    if (open) {
      el.append(mkEl("div", { class: "vtx-text", id: tid, text }),
        mkEl("div", { class: "vtx-note", text: tx ? "Written by the sender's device and sent with the voice message." : "Written on this device" + (m.partial ? " (stopped early)" : "") + ". Only you see it; it isn't saved." }));
    }
    return;
  }
  const b = mkEl("button", { type: "button", class: "vtx-btn", ico: "mic", text: m && m.st === "err" ? "Transcript: try again" : "Transcript",
    title: "Write it down on this device (nothing is sent)", onclick: (e) => { e.stopPropagation(); vtxClip(el._vtx.s, f); } });
  head.append(b);
  if (m && (m.st === "err" || (m.st === "done" && !m.text))) el.append(mkEl("div", { class: "vtx-note", role: "status", text: m.why || "No words found in it." }));
}
// decrypt the clip (only now), play it silently into the on-device recognizer, show what it hears
async function vtxClip(s, f) {
  const key = f.p, r = vtxPlugin();
  if (!r) return;
  const old = vtxMem.get(key);
  if (old && old.st === "run") return;
  if (VTX.busy) return toast("One voice message at a time: wait for the other transcript, or stop it");
  const lang = vtxLangOf(r);
  const fail = (why) => { vtxMem.set(key, { st: "err", why }); vtxPaint(key); };
  if (!vtxSR() || !vtxTrackOk()) return fail(vtxWhy("unsupported", lang));
  let v = await vtxAvail(lang, true);
  if (v === "downloadable" || v === "downloading") { if (!(await vtxInstall(lang))) return fail(vtxWhy(v, lang)); v = await vtxAvail(lang, true); }
  if (v !== "available") return fail(vtxWhy(v, lang));
  if (VTX.busy) return;
  const m = { st: "run", text: "", why: "", pos: 0, d: f.voice.d, partial: false, stop: null };
  vtxMem.set(key, m); VTX.busy = m;
  vtxOpen.add(key);
  vtxPaint(key);
  let ctx = null, track = null, tick = 0;
  try {
    m.stop = () => { m.partial = true; m.cancel = true; };
    const bytes = await fileBytes(s, f);
    if (m.cancel) throw Object.assign(new Error("Stopped."), { vtx: true });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const ab = bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer;
    const buf = await ctx.decodeAudioData(ab.slice(0));
    const src = ctx.createBufferSource(), dest = ctx.createMediaStreamDestination();
    src.buffer = buf;
    src.connect(dest); // into the recognizer only, never ctx.destination: nothing is heard
    await ctx.resume();
    track = dest.stream.getAudioTracks()[0];
    const job = vtxListen(track, lang, (t) => { m.text = t; vtxPaint(key); });
    m.stop = () => { m.partial = true; job.stop(); try { src.stop(); } catch {} };
    src.onended = () => setTimeout(() => job.stop(), 1500); // the last words
    const t0 = ctx.currentTime;
    src.start();
    plUse(r, "voice:transcribe");
    tick = setInterval(() => { m.pos = Math.min(buf.duration, ctx.currentTime - t0); r.useAt["voice:transcribe"] = Date.now(); plPrivacySoon(); vtxPaint(key); }, 500);
    m.text = await job.done;
    m.st = "done";
    if (!m.text) m.why = "No words found in it" + (lang ? ` (listening for ${vtxLangName(lang)}).` : ".");
  } catch (e) {
    console.warn("transcript:", e && (e.vtx ? e.message : e.name));
    m.st = "err"; m.why = e && e.vtx ? e.message : "Couldn't transcribe that voice message.";
  } finally {
    clearInterval(tick);
    if (track) track.stop();
    if (ctx) ctx.close().catch(() => {});
    m.stop = null;
    if (VTX.busy === m) VTX.busy = null;
    vtxPaint(key);
  }
}

// ---- voice:attach: a transcript while I record (hooks in voiceStart, voiceStop, voiceStopped, voicePanel, voiceSend, voiceDiscard)
export async function vtxRecStart(rr) {
  const r = vtxPlugin("voice:attach");
  if (!r || !rr.stream) return;
  if (!vtxSR() || !vtxTrackOk()) { rr.txWhy = vtxWhy("unsupported", vtxLangOf(r)); return; } // (said in the preview)
  const lang = vtxLangOf(r), v = await vtxAvail(lang);
  if (vrec !== rr || rr.state !== "rec" || !rr.stream) return;
  if (v !== "available") { rr.txWhy = vtxWhy(v, lang); return; }
  const track = rr.stream.getAudioTracks()[0];
  if (!track) return;
  rr.txText = "";
  rr.tx = vtxListen(track, lang, (t) => { rr.txText = t; plUse(r, "voice:attach"); });
  rr.tx.done.catch((e) => { rr.txWhy = e && e.vtx ? e.message : "The speech recognition failed."; });
  plUse(r, "voice:attach");
  const meter = rr.panel && rr.panel.querySelector(".voice-meter");
  if (meter) meter.before(mkEl("span", { class: "voice-txon", text: "Aa", title: "Writing down what you say, on this device", "aria-label": "Writing a transcript on this device" }));
}
// the last words, at most 4 s after Stop
export async function vtxRecEnd(rr) {
  if (!rr.tx) return "";
  let tm = 0;
  const late = new Promise((ok) => { tm = setTimeout(ok, 4000); }).then(() => { if (rr.tx) rr.tx.abort(); return rr.txText || ""; });
  const t = await Promise.race([rr.tx.done.catch(() => rr.txText || ""), late]);
  clearTimeout(tm);
  return vtxClean(t);
}
// the preview's transcript, above the message box: correct it, or remove it (then none is sent)
export function vtxRecEditor(rr) {
  if (rr.txEl) rr.txEl.remove();
  rr.txEl = null;
  if (!rr.tx && !rr.txWhy) return;
  const box = rr.panel && rr.panel.closest(".input-box");
  if (!box) return;
  const id = "vtxEdit" + rr.id;
  const ta = mkEl("textarea", { id, class: "voice-tx-in", rows: "2", maxlength: String(VOICE_TX_MAX), placeholder: "No words were recognized. Type the transcript, or leave it empty to send none.", spellcheck: "true" });
  ta.value = rr.txText || "";
  const rm = mkEl("button", { type: "button", class: "icon-btn voice-tx-x", title: "Don't send a transcript", "aria-label": "Don't send a transcript", ico: "x", onclick: () => { rr.txOff = true; vtxRecEditor(rr); } });
  rr.txEl = rr.txOff || !rr.tx
    ? mkEl("div", { class: "voice-tx-edit off" }, mkEl("span", { class: "voice-tx-note", text: rr.txOff ? "No transcript will be sent." : rr.txWhy || "" }),
      rr.txOff && mkEl("button", { type: "button", class: "ghost", text: "Send one after all", onclick: () => { rr.txOff = false; vtxRecEditor(rr); } }))
    : mkEl("div", { class: "voice-tx-edit" }, mkEl("div", { class: "voice-tx-head" }, mkEl("label", { for: id, text: "Transcript, sent with it (encrypted)" }), rm), ta);
  rr.txInput = rr.txOff || !rr.tx ? null : ta;
  ta.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); } };
  box.append(rr.txEl);
}
// the voice field to send: with tx when there is one to send
export function vtxRecVoice(rr) {
  const t = rr.txInput && !rr.txOff ? vtxClean(rr.txInput.value) : "";
  return t ? { ...rr.voice, tx: t } : rr.voice;
}
if (DEMO) window.hiveVoiceTx = { vtxSR, vtxTrackOk, vtxAvail, vtxStatus, vtxListen, vtxClip, vtxPlugin, vtxMem, vtxOpen, VTX, vtxClean, vtxSoon, cleanVoice, get userOnly() { return PL_USER_ONLY; } }; // tests: plugins/tests/voicetx.js

// ---- messageMenu hook
export function msgMenuExtras(s, m) {
  if (m.local || /^local:/.test(m.id)) return [];
  const w = whereOf(s, m);
  const isSaved = savedMsgs.has(s.id, m.id);
  return [
    { label: "Copy message link", icon: "🔗", run: () => copy(msgLinkUrl(s.id, w.ch, m.id, w.th), "Message link copied. It only works for people in this server") },
    // view-once messages: no forwarding, no saving (a copy elsewhere would outlive it); removing still works
    !m.vo && { label: "Forward", icon: "↪", run: () => forwardFlow(s, m) },
    (!m.vo || isSaved) && { label: isSaved ? "Remove from saved" : "Save message", icon: "🔖", run: () => toggleSaved(s, m) },
    !m.vo && { label: remOf(s.id, m.id) ? "Change reminder…" : "Remind me…", icon: "⏰", run: () => remindDialog(s, m) },
  ];
}

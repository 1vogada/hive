import { dec } from "../shared/basics.js";
import { store, toast, unb64u } from "../core/helpers.js";
import { S } from "../core/state.js";
import {
  CALL, callAllowed, callMax, callPeople, callSpeaks, callsUrl, callTrack, KEY_RING, newCall, peersIn, roomOf, wantKeys,
} from "./core.js";
import { sbStop } from "./board.js";
import { stageCheck } from "./stage.js";
import { callsDrawn, callTick } from "./view.js";
import { crSend } from "./record.js";

// ---------- calls: the connection to the call server ----------
// LiveKit's own client (calls/livekit-client.js, on Hive's origin, loaded at the first call) does the WebRTC work. What
// Hive adds or insists on:
//   - encryption is on before anything is sent, or the call doesn't start; calls/e2ee.js makes the worker refuse to turn
//     it off or to play a track that isn't encrypted, whatever the call server says
//   - the only thing the server gets from us is the room's number (roomOf). It answers with a ticket and a random name
//   - no STUN or other outside servers (iceServers: []), and everyone only ever connects to the call server, so nobody
//     in the call learns anyone's address
//   - sound at a constant bitrate, without pauses in the stream, and without the loudness every WebRTC packet normally
//     carries in the clear (CallPC): the size and timing of encrypted sound can otherwise give words away
//   - the client's own data messages aren't used at all; if they were, they'd be encrypted (the `encryption` option)
const LIB = "calls/livekit-client.js", WORKER = "calls/e2ee.js";
let libP = null, ears = null;
const lib = () => window.LivekitClient;
function loadLib() {
  if (!libP) libP = new Promise((ok, bad) => {
    const x = document.createElement("script");
    x.src = LIB;
    x.onload = () => { privatePC(); lib().setLogLevel("silent"); ok(lib()); };
    x.onerror = () => { x.remove(); libP = null; bad(new Error("Couldn't load the call code, check your connection")); };
    document.head.append(x);
  });
  return libP;
}
// Every connection a call makes: no loudness in the packets' headers (the "ssrc-audio-level" extension), and constant
// bitrate for sound (Opus "cbr=1", which the other side's description asks for)
const noLevel = (sdp) => String(sdp || "").replace(/^a=extmap:\d+(?:\/\w+)? urn:ietf:params:rtp-hdrext:(?:ssrc-audio-level|csrc-audio-level)[^\r\n]*\r?\n/gm, "");
export function cbrSdp(sdp) {
  const pt = [...String(sdp || "").matchAll(/^a=rtpmap:(\d+) opus\//gim)].map((m) => m[1]);
  let out = String(sdp || "");
  for (const p of new Set(pt)) {
    const line = new RegExp("^a=fmtp:" + p + " (?!.*\\bcbr=)([^\\r\\n]*)", "gm");
    if (new RegExp("^a=fmtp:" + p + " ", "m").test(out)) out = out.replace(line, `a=fmtp:${p} $1;cbr=1`);
    else out = out.replace(new RegExp("^(a=rtpmap:" + p + " [^\\r\\n]*)(\\r?\\n)", "gm"), `$1$2a=fmtp:${p} cbr=1$2`);
  }
  return out;
}
function privatePC() {
  const Base = window.RTCPeerConnection;
  if (!Base || Base.hive) return;
  window.RTCPeerConnection = class CallPC extends Base {
    static hive = true;
    async createOffer(...a) { const d = await super.createOffer(...a); return { type: d.type, sdp: noLevel(d.sdp) }; }
    async createAnswer(...a) { const d = await super.createAnswer(...a); return { type: d.type, sdp: noLevel(d.sdp) }; }
    setRemoteDescription(d) { return super.setRemoteDescription({ type: d.type, sdp: cbrSdp(noLevel(d.sdp)) }); }
  };
}

// --- this device's choices (Settings → Voice & Video), in this browser only
// mic, cam, out: device ids ("" the system's default); ns: noise suppression; ring: calls ring; vol: {uid: 0..100}
// sb: hear the soundboard; sbVol: how loud, 0..100
// ptt: push to talk, with the key pk {code, name}
export const callPrefs = { mic: "", cam: "", out: "", ns: true, ptt: false, pk: { code: "Backquote", name: "`" }, ring: true, sb: true, sbVol: 60, vol: {}, ...store.json("hive-calls", {}) };
export function saveCallPrefs(patch) { Object.assign(callPrefs, patch); store.set("hive-calls", JSON.stringify(callPrefs)); }

// --- push to talk: the microphone's track is switched off here except while the key (or the button in the call) is
// held. The others get silence, at the same constant size as speech, and the call server isn't told: from outside it
// doesn't show who talks when, like it would with a mute per press
let talkOff = 0;
function gate(c) { if (c && c.mic && !c.muted) c.mic.mediaStreamTrack.enabled = !callPrefs.ptt || !!c.talk; }
export function setTalk(on) {
  const c = CALL.me;
  clearTimeout(talkOff);
  if (!c) return;
  const go = () => { if (CALL.me !== c) return; c.talk = on; gate(c); document.querySelectorAll(".call-talk").forEach((b) => b.classList.toggle("on", on)); pttShow(on); };
  if (on) go(); else talkOff = setTimeout(go, 200); // (the end of the last word)
}
let pttShow = () => {}; // popout.js's buttons are in another document
export const pttShown = (fn) => { pttShow = fn; };
export function setPtt(patch) { saveCallPrefs(patch); const c = CALL.me; if (c) { c.talk = false; gate(c); callsDrawn(c.s); } }
// in a text box only keys that write nothing count, so typing doesn't talk (and the talk key doesn't type elsewhere)
const PTT_ANYWHERE = /^(F\d+|Control(Left|Right)|Alt(Left|Right)|Shift(Left|Right)|CapsLock|Insert|Pause|ScrollLock)$/;
export function pttWire(doc) {
  const writing = (e) => !PTT_ANYWHERE.test(e.code) && !!(e.target && e.target.closest && e.target.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable]"));
  let held = false;
  doc.addEventListener("keydown", (e) => {
    if (!CALL.me || !callPrefs.ptt || e.code !== callPrefs.pk.code || (writing(e) && !held)) return;
    if (!PTT_ANYWHERE.test(e.code)) e.preventDefault();
    if (!held) { held = true; setTalk(true); }
  });
  const up = () => { if (held) { held = false; setTalk(false); } };
  doc.addEventListener("keyup", (e) => { if (e.code === callPrefs.pk.code) up(); });
  doc.defaultView.addEventListener("blur", up); // (the key's release would go to another window)
}
const micOpts = () => ({ ...(callPrefs.mic ? { deviceId: callPrefs.mic } : {}), echoCancellation: true, autoGainControl: true, noiseSuppression: callPrefs.ns !== false });
const camOpts = () => ({ ...(callPrefs.cam ? { deviceId: callPrefs.cam } : {}), resolution: { width: 1280, height: 720, frameRate: 30 } });
export const canCall = () => isSecureContext && !!window.RTCPeerConnection && !!window.Worker && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  && !!(window.RTCRtpScriptTransform || (window.RTCRtpSender && "createEncodedStreams" in RTCRtpSender.prototype));
export const canShare = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);

async function askTicket(room) {
  let r;
  try { r = await fetch(callsUrl() + "/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room }), credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10000) }); }
  catch { throw new Error("The call server doesn't answer, try again in a moment"); }
  if (r.status === 429) throw new Error("Too many tries, wait a minute");
  if (!r.ok) throw new Error("The call server said no (" + r.status + ")");
  const { token } = await r.json(), id = JSON.parse(dec.decode(unb64u(String(token).split(".")[1]))).sub;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{12,24}$/.test(id)) throw new Error("The call server gave a bad answer");
  return { token, id };
}

// --- join, leave
// keep: what to carry over when moving to a new room ({move: true, muted, deaf, cam, mic: the open microphone track, tries})
let joining = 0;
export async function joinCall(s, ch, keep = {}) {
  if (!callsUrl()) return toast("Calls aren't set up on this Hive");
  if (!canCall()) return toast("This browser can't encrypt calls, so Hive doesn't start one. A current Chrome, Edge, Firefox or Safari can.");
  if (!callAllowed(s, s.me, ch)) return toast("You can't talk in this channel");
  if (CALL.me && CALL.me.s === s && CALL.me.ch === ch && !keep.move) return;
  if (!keep.move && callPeople(s, ch).length >= callMax(s, ch)) return toast("This call is full: " + callMax(s, ch) + " people");
  const talks = callSpeaks(s, s.me, ch); // no: in a stage's audience, without a microphone
  const turn = ++joining;
  if (CALL.me) await leaveCall({ keepMic: !!keep.move, stay: true });
  CALL.wait = { s, ch };
  callsDrawn(s);
  let mic = keep.mic || null, c = null;
  const off = () => turn !== joining; // left, or joined another one, while this was still starting
  const drop = () => { if (mic) mic.stop(); };
  try {
    const LK = await loadLib();
    if (!mic && !keep.noMic && talks) {
      try { mic = await LK.createLocalAudioTrack(micOpts()); }
      catch (e) { toast(e && e.name === "NotAllowedError" ? "Hive may not use your microphone: you can listen, and allow it in the browser's address bar" : "No microphone found: you can listen"); }
    }
    if (off()) return drop();
    const room = await roomOf(s, ch);
    if (!room) throw new Error("You don't have this channel's key yet");
    const { token, id } = await askTicket(room);
    if (off()) return drop();
    c = await newCall(s, ch, room, id);
    if (off()) return drop();
    Object.assign(c, { muted: !!keep.muted || !mic, deaf: !!keep.deaf, mic, noMic: !mic, talk: false, started: keep.move ? !!keep.started : !!s.dm && !callPeople(s, ch).length, since: keep.since || Date.now(), met: keep.met || 0, lastMet: keep.lastMet || 0, tracks: new Map(), levels: new Map(), state: "connecting", tries: keep.tries || 0, alone: true, last: 0 });
    c.lk = openRoom(LK, c);
    CALL.me = c; CALL.wait = null;
    await c.setKey(c.id, crypto.getRandomValues(new Uint8Array(32)), 0); // (nobody has this one: what I'd send before my first real key is noise to everyone)
    peersIn(c); // whoever is there already
    await callTrack(s, true); // now the others know me, and send me their keys
    await c.lk.setE2EEEnabled(true);
    await c.lk.connect(callsUrl().replace(/^http/, "ws"), token, { autoSubscribe: true, rtcConfig: { iceServers: [] }, maxRetries: 2 });
    if (CALL.me !== c) return;
    if (!c.lk.isE2EEEnabled) throw new Error("The call couldn't be encrypted, so it was stopped");
    c.state = "on"; setTimeout(() => { c.tries = 0; }, 30000);
    gate(c);
    if (mic && await micUp(c)) { if (c.muted) await mic.mute(); gate(c); hear(c, c.id, mic.mediaStreamTrack); }
    if (keep.cam && c.speaks) await setCam(true);
    callsDrawn(s);
    callTick();
  } catch (e) {
    if (c && CALL.me === c) await leaveCall(); else if (!off()) { drop(); CALL.wait = null; callsDrawn(s); }
    if (off() && !c) return;
    if (keep.move && keep.tries < 6) { console.warn("[calls] joining again", e); return moveAgain(s, ch, keep); }
    console.error(e);
    toast(/call|key|tries|encrypt/i.test(e.message || "") ? e.message : "Couldn't join the call");
  }
}
export async function leaveCall({ keepMic = false, stay = false } = {}) {
  if (!stay) joining++; // (stay: joinCall is already on its way to the next one)
  const c = CALL.me, w = CALL.wait;
  CALL.me = null; CALL.wait = null;
  if (w) callsDrawn(w.s);
  if (!c) return;
  clearTimeout(c.timer);
  sbStop();
  for (const l of c.levels.values()) l.stop();
  for (const t of c.tracks.values()) t.el.remove();
  for (const x of [c.camT, c.scrT, c.scrA]) if (x) x.stop();
  if (c.mic && !keepMic) c.mic.stop();
  c.K = null; c.epriv = null;
  if (!stay) crSend(c); // what the DM keeps of it (record.js)
  callTrack(c.s, true); // out of presence first: the others change their keys
  try { await c.lk.disconnect(!keepMic); } catch {}
  c.worker.terminate();
  callsDrawn(c.s);
}
// the channel's key changed: everyone who still has it meets in the new room
export async function moveCall(c, why = "") {
  if (c.moving) return;
  c.moving = true;
  console.warn("[calls] to a new connection:", why);
  const { s, ch } = c;
  if (c.tries > 6) { await leaveCall(); return toast("The call ended: no connection to the call server"); }
  if (c.screen) toast("Screen sharing stopped, start it again");
  await joinCall(s, ch, { move: true, muted: c.muted, deaf: c.deaf, cam: c.cam, mic: c.mic, noMic: c.noMic, started: c.started, since: c.since, met: c.met, lastMet: c.lastMet, tries: c.tries + (why === "lost" ? 1 : 0) });
}
function moveAgain(s, ch, keep) {
  const t = joining;
  CALL.wait = { s, ch };
  callsDrawn(s);
  setTimeout(() => { if (joining === t && !CALL.me) joinCall(s, ch, { ...keep, mic: null, tries: keep.tries + 1 }); }, 500 * 2 ** keep.tries);
}
export function callServerLeft(s) { if ((CALL.me && CALL.me.s === s) || (CALL.wait && CALL.wait.s === s)) leaveCall(); }

function openRoom(LK, c) {
  const { RoomEvent, Track } = LK;
  class Keys extends LK.BaseKeyProvider {
    constructor() { super({ sharedKey: false, ratchetWindowSize: 0, failureTolerance: -1, keyringSize: KEY_RING, keySize: 256 }); }
    async put(raw, id, index) { this.onSetEncryptionKey(await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits", "deriveKey"]), id, index); }
  }
  const keys = new Keys();
  c.worker = new Worker(WORKER);
  c.setKey = (id, raw, index) => keys.put(raw, id, index);
  const lk = new LK.Room({
    encryption: { keyProvider: keys, worker: c.worker },
    adaptiveStream: true, dynacast: true, disconnectOnPageLeave: true, stopLocalTrackOnUnpublish: true,
    publishDefaults: { dtx: false, red: false, stopMicTrackOnMute: false, audioPreset: { maxBitrate: 40000 }, videoCodec: "vp8", simulcast: true, forceStereo: false },
    ...(callPrefs.out ? { audioOutput: { deviceId: callPrefs.out } } : {}),
  });
  const mine = () => CALL.me === c, draw = () => { if (mine()) callsDrawn(c.s); };
  // a track the server says isn't encrypted is never attached (and the worker wouldn't let it through)
  lk.on(RoomEvent.TrackSubscribed, (t, pub, who) => {
    if (!mine() || !pub.isEncrypted) return;
    const kind = pub.source === Track.Source.ScreenShare ? "screen" : t.kind === "video" ? "cam" : pub.source === Track.Source.ScreenShareAudio ? "saudio" : "audio";
    const el = t.attach();
    if (t.kind === "audio") { el.muted = c.deaf; callAudioBox().append(el); }
    else { el.muted = true; el.playsInline = true; }
    c.tracks.set(who.identity + "|" + kind, { id: who.identity, kind, el, t });
    if (kind === "audio") hear(c, who.identity, t.mediaStreamTrack);
    applyVolumes(c);
    draw();
  });
  lk.on(RoomEvent.TrackUnsubscribed, (t, pub, who) => {
    for (const [k, x] of c.tracks) if (x.t === t) { x.el.remove(); c.tracks.delete(k); if (x.kind === "audio") unhear(c, who.identity); }
    t.detach();
    draw();
  });
  lk.on(RoomEvent.ParticipantConnected, (p) => { if (c.out.delete(p.identity) && mine()) peersIn(c); draw(); });
  lk.on(RoomEvent.ParticipantDisconnected, (p) => { c.out.add(p.identity); if (mine()) peersIn(c); draw(); });
  lk.on(RoomEvent.EncryptionError, (e, p) => { if (mine() && p && /MissingKey|InvalidKey/.test((e && e.message) || "") && c.peers.has(p.identity)) wantKeys(c, p.identity); });
  lk.on(RoomEvent.LocalTrackUnpublished, (pub) => { // sharing stopped from the browser's own bar
    if (!mine()) return;
    if (pub.source === Track.Source.ScreenShare && c.screen) { c.screen = false; if (c.scrA) { lk.localParticipant.unpublishTrack(c.scrA); c.scrA.stop(); } c.scrT = c.scrA = null; c.tracks.delete(c.id + "|screen"); callTrack(c.s); draw(); }
    if (pub.source === Track.Source.Camera && c.cam) { c.cam = false; c.camT = null; c.tracks.delete(c.id + "|cam"); callTrack(c.s); draw(); }
  });
  lk.on(RoomEvent.Reconnecting, () => { c.state = "reconnecting"; draw(); });
  lk.on(RoomEvent.Reconnected, () => { c.state = "on"; draw(); });
  lk.on(RoomEvent.Disconnected, () => { if (mine() && c.state !== "connecting") moveCall(c, "lost"); });
  return lk;
}
function callAudioBox() {
  let b = document.getElementById("callAudio");
  if (!b) { b = document.createElement("div"); b.id = "callAudio"; b.hidden = true; document.body.append(b); }
  return b;
}

// --- mute, deafen, camera, screen
// A microphone, a camera or a screen takes a while to get (the browser asks) and to go up. By then I may have left, or be in a stage's audience
// (stageOff): then it is switched off again, for there is no button for it any more
const mayGo = (c) => CALL.me === c && c.speaks;
async function takeDown(c, t) { t.stop(); try { await c.lk.localParticipant.unpublishTrack(t); } catch (e) { console.warn("[calls]", e); } }
async function micUp(c) {
  const { mic } = c;
  await c.lk.localParticipant.publishTrack(mic, { source: lib().Track.Source.Microphone });
  if (c.mic === mic) return true;
  await takeDown(c, mic); return false;
}
export async function setMuted(on) {
  const c = CALL.me;
  if (!c) return;
  if (!on && !c.speaks) return;
  if (!on && !c.mic) { // no microphone so far: ask for it again
    let mic;
    try { mic = await lib().createLocalAudioTrack(micOpts()); }
    catch { return toast("Hive may not use your microphone. Allow it in the browser's address bar."); }
    if (!mayGo(c) || c.mic) return mic.stop(); // (clicked twice: there is one by now)
    c.mic = mic; c.noMic = false;
    gate(c);
    if (!(await micUp(c))) return;
    hear(c, c.id, mic.mediaStreamTrack);
  }
  c.muted = on;
  if (!on && c.deaf) { c.deaf = false; deafNow(c); }
  if (c.mic) await (on ? c.mic.mute() : c.mic.unmute());
  gate(c);
  callTrack(c.s); callsDrawn(c.s);
}
function deafNow(c) { if (c.deaf) sbStop(); for (const x of c.tracks.values()) if (x.t.kind === "audio") x.el.muted = c.deaf; }
export async function setDeaf(on) {
  const c = CALL.me;
  if (!c) return;
  c.deaf = on;
  deafNow(c);
  if (on) c.wasMuted = c.muted;
  if (on ? !c.muted : c.muted && !c.wasMuted) return setMuted(on);
  callTrack(c.s); callsDrawn(c.s);
}
export async function setCam(on) {
  const c = CALL.me;
  if (!c || c.camBusy || c.cam === on || (on && !c.speaks)) return;
  c.camBusy = true;
  try {
    if (on) {
      const t = await lib().createLocalVideoTrack(camOpts());
      if (!mayGo(c)) return t.stop();
      await c.lk.localParticipant.publishTrack(t, { source: lib().Track.Source.Camera, simulcast: true });
      if (!mayGo(c)) return await takeDown(c, t);
      c.camT = t; c.cam = true;
      const el = t.attach(); el.muted = true; el.playsInline = true; el.classList.add("mirror");
      c.tracks.set(c.id + "|cam", { id: c.id, kind: "cam", el, t });
    } else {
      const t = c.camT;
      c.cam = false; c.camT = null; c.tracks.delete(c.id + "|cam");
      if (t) { t.detach(); await c.lk.localParticipant.unpublishTrack(t); t.stop(); }
    }
    callTrack(c.s);
  } catch (e) {
    console.error(e);
    toast(e && e.name === "NotAllowedError" ? "Hive may not use your camera. Allow it in the browser's address bar." : e && e.name === "NotFoundError" ? "No camera found" : "Couldn't turn the camera on");
  } finally { c.camBusy = false; callsDrawn(c.s); }
}
export async function setScreen(on) {
  const c = CALL.me;
  if (!c || c.scrBusy || c.screen === on || (on && !c.speaks)) return;
  c.scrBusy = true;
  try {
    if (on) {
      const Src = lib().Track.Source;
      const got = await lib().createLocalScreenTracks({ audio: true, selfBrowserSurface: "exclude", surfaceSwitching: "include", resolution: { width: 1920, height: 1080, frameRate: 30 } });
      if (!mayGo(c)) return got.forEach((t) => t.stop());
      c.scrT = got.find((t) => t.kind === "video"); c.scrA = got.find((t) => t.kind === "audio") || null;
      await c.lk.localParticipant.publishTrack(c.scrT, { source: Src.ScreenShare, simulcast: false });
      if (c.scrA) await c.lk.localParticipant.publishTrack(c.scrA, { source: Src.ScreenShareAudio });
      if (!mayGo(c)) { c.scrT = c.scrA = null; for (const t of got) await takeDown(c, t); return; }
      c.screen = true;
      const el = c.scrT.attach(); el.muted = true; el.playsInline = true;
      c.tracks.set(c.id + "|screen", { id: c.id, kind: "screen", el, t: c.scrT });
    } else {
      const ts = [c.scrT, c.scrA].filter(Boolean);
      c.screen = false; c.scrT = c.scrA = null; c.tracks.delete(c.id + "|screen");
      for (const t of ts) { t.detach(); await c.lk.localParticipant.unpublishTrack(t); t.stop(); }
    }
    callTrack(c.s);
  } catch (e) {
    if (!(e && e.name === "NotAllowedError")) { console.error(e); toast("Couldn't share the screen"); } // (NotAllowedError: the picker was closed)
  } finally { c.scrBusy = false; callsDrawn(c.s); }
}
// off the stage: microphone, camera and screen go (stage.js)
export async function stageOff(c) {
  if (c.cam) await setCam(false);
  if (c.screen) await setScreen(false);
  const mic = c.mic;
  c.mic = null; c.noMic = true; c.muted = true;
  if (mic) { unhear(c, c.id); await c.lk.localParticipant.unpublishTrack(mic); mic.stop(); }
}
// another microphone, camera or speaker, also in the middle of a call. kind: "mic" | "cam" | "out"
export async function setDevice(kind, id) {
  saveCallPrefs({ [kind]: id });
  if (kind === "out") earsOut();
  const c = CALL.me;
  if (!c) return;
  try {
    if (kind === "mic" && c.mic) { await c.mic.restartTrack(micOpts()); if (c.muted) await c.mic.mute(); gate(c); hear(c, c.id, c.mic.mediaStreamTrack); }
    if (kind === "cam" && c.camT) await c.camT.restartTrack(camOpts());
    if (kind === "out") await c.lk.switchActiveDevice("audiooutput", id || "default");
  } catch (e) { console.error(e); toast("Couldn't switch to that device"); }
}
export function setVolume(uid, v) {
  const vol = { ...callPrefs.vol };
  if (v === 100) delete vol[uid]; else vol[uid] = v;
  saveCallPrefs({ vol });
  if (CALL.me) applyVolumes(CALL.me);
}
export const volumeOf = (uid) => (Number.isFinite(callPrefs.vol[uid]) ? Math.min(100, Math.max(0, callPrefs.vol[uid])) : 100);
function applyVolumes(c) {
  for (const x of c.tracks.values()) if (x.t.kind === "audio") { const p = c.peers.get(x.id); x.el.volume = p ? volumeOf(p.uid) / 100 : 1; }
}

// the page's one AudioContext for calls: measures who speaks, plays the soundboard (on the speakers picked for calls)
export function callEars() {
  if (!ears) { ears = new AudioContext(); earsOut(); }
  return ears;
}
function earsOut() { if (ears && ears.setSinkId) ears.setSinkId(callPrefs.out || "").catch((e) => console.warn("[calls] speakers", e)); }

// --- who is speaking: measured here, from the sound I hear (the server isn't told)
function hear(c, id, track) {
  unhear(c, id);
  if (!track) return;
  try {
    callEars();
    if (ears.state === "suspended") ears.resume().catch(() => {});
    const src = ears.createMediaStreamSource(new MediaStream([track])), an = ears.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    c.levels.set(id, { an, buf: new Uint8Array(an.fftSize), until: 0, stop: () => { try { src.disconnect(); } catch {} } });
  } catch (e) { console.error(e); }
}
function unhear(c, id) { const l = c.levels.get(id); if (l) { l.stop(); c.levels.delete(id); } }
export function speakingNow(c) {
  const on = new Set(), now = Date.now();
  for (const [id, l] of c.levels) {
    l.an.getByteTimeDomainData(l.buf);
    let sum = 0;
    for (const v of l.buf) sum += (v - 128) ** 2;
    if (Math.sqrt(sum / l.buf.length) > 2.2) l.until = now + 350;
    if (l.until > now && !(id === c.id && c.muted)) on.add(id);
  }
  return on;
}

// --- once a second or so while in a call (callTick): am I still allowed, is the key still the same, is a key missing
export async function callCheck() {
  const c = CALL.me;
  if (!c || c.moving) return;
  if (S.servers.get(c.s.id) !== c.s || !callAllowed(c.s, c.s.me, c.ch)) { await leaveCall(); return toast("You can't talk in that channel anymore, so you left the call"); }
  peersIn(c);
  applyVolumes(c);
  await stageCheck(c);
  if (CALL.me !== c) return;
  wantKeys(c);
  const room = await roomOf(c.s, c.ch);
  if (CALL.me === c && room && room !== c.room) moveCall(c, "key");
}

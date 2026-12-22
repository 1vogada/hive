import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { muted } from "../features/gifs.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { isVoiceChan } from "../channels/forums.js";
import { dispName } from "../people/profiles.js";
import { away } from "../chat/notifications.js";
import { ding } from "../settings/sound-theme.js";
import { cur, curChannel, renderSide } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { memberMenu } from "../menus/member.js";
import { inDnd, myStatus } from "../settings/status.js";
import { openUserSettings } from "../settings/page.js";
import { dmShown, dmTitle } from "../dm/names.js";
import { homeSoon } from "../dm/home.js";
import { CALL, callAllowed, callPeople, callSpeaks, callsUrl, roomOf } from "./core.js";
import {
  callCheck, callPrefs, canShare, cbrSdp, joinCall, leaveCall, moveCall, pttWire, setCam, setDeaf, setMuted, setPtt,
  setScreen, setTalk, setVolume, speakingNow, volumeOf,
} from "./room.js";
import { sbDraw, sbOpen, sbToggle } from "./board.js";
import { stageCrowd, stageHand } from "./stage.js";
import { canPop, popDraw, popOpen, popTalking, popToggle, popWire } from "./popout.js";

// ---------- calls: what you see ----------
// The panel above the messages of a voice channel (and of a DM or group while there is a call in it): who is in the call,
// cameras and shared screens, the buttons. The bar at the bottom of the channel list, wherever you are in Hive, while
// you're in a call (on phones: a strip at the top). Under a voice channel in the list: who is in it. A DM's 📞 and 📹
// buttons in its header, and the card that rings when someone calls.
const RING_MS = 45000;
const V = { big: null, tick: 0, slow: 0, rung: new Set(), ring: null };

export const callWhere = (s, ch) => (s.dm ? dmTitle(s) : "#" + ((s.channels.get(ch) || {}).name || "?"));
export const btn = (ico, title, run, cls = "", on = null) => mkEl("button", { type: "button", class: "icon-btn call-btn" + (cls ? " " + cls : ""), title, "aria-label": title, ico, onclick: (e) => { e.stopPropagation(); run(e); }, ...(on === null ? {} : { "aria-pressed": String(!!on) }) });

// something about a server's calls changed (someone came or went, muted, a camera): draw what shows it
export function callsDrawn(s) {
  if (S.current === s.id && !s.dm) renderSide();
  else if (s.dm) homeSoon();
  callPanel(); callBar(); popDraw(); callHeadBtns(cur(), curChannel()); ringCheck(s);
}

// --- the channel list: who is in a voice channel, under its row
export function callRows(s, chId) {
  if (!callsUrl() || !isVoiceChan(s, chId)) return [];
  const all = callPeople(s, chId), list = all.filter((p) => callSpeaks(s, p.uid, chId)), fans = all.length - list.length;
  return [...list.map((p) => {
    const li = mkEl("li", { class: "call-who", "data-call": p.id, title: dispName(s, p.uid, p.n) }, memberAvatar(dispName(s, p.uid, p.n), p.uid, "avatar xs", s), mkEl("span", { class: "name", text: dispName(s, p.uid, p.n) }), ...marks(p));
    li.onclick = () => openServer(s.id, chId);
    li.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); personMenu(s, p, { x: e.clientX, y: e.clientY }); };
    return li;
  }), ...(fans ? [mkEl("li", { class: "call-who fans", text: fans + " listening", onclick: () => openServer(s.id, chId) })] : [])];
}
export const marks = (p) => [p.sc && mkEl("span", { class: "call-mark live", ico: "monitor", title: "Sharing their screen" }), p.v && mkEl("span", { class: "call-mark", ico: "camera", title: "Camera on" }),
  p.df ? mkEl("span", { class: "call-mark off", ico: "headphones-off", title: "Deafened" }) : p.mu && mkEl("span", { class: "call-mark off", ico: "mic-off", title: "Muted" })].filter(Boolean);
// someone in a call: their normal menu, and on top how loud they are for me and (on a stage) who may speak
const personMenu = (s, p, at) => memberMenu(s, { s: p.uid, n: p.n }, at, { caller: p });
menuAdd("member", "main", { id: "volume", name: "Volume in a call", short: "Volume", icon: "volume", at: 5, make: ({ caller, uid }) => caller && CALL.me && caller.id !== CALL.me.id
  && { label: "Volume, only for you", range: { min: 0, max: 100, step: 5, value: volumeOf(uid), def: 100, fmt: (v) => (v ? v + "%" : "Muted"), input: (v) => setVolume(uid, v) } } });

// --- a DM's header: call, video call
function callHeadBtns(s, c) {
  let box = $("callHead");
  const show = !!(callsUrl() && s && s.dm && c && callAllowed(s, s.me, c.id) && !inHere(s, c.id) && dmShown(s));
  if (!box) {
    if (!show) return;
    box = mkEl("span", { id: "callHead", class: "call-head" }, btn("phone", "Call", () => { const x = cur(); if (x && x.current) joinCall(x, x.current); }), btn("camera", "Video call", () => { const x = cur(); if (x && x.current) joinCall(x, x.current, { cam: true }); }));
    $("searchBtn").before(box);
  }
  box.hidden = !show;
}
const inHere = (s, ch) => !!((CALL.me && CALL.me.s === s && CALL.me.ch === ch) || (CALL.wait && CALL.wait.s === s && CALL.wait.ch === ch));

// --- the panel
function callPanel() {
  let el = $("callPanel");
  const s = cur(), c = curChannel(), here = !!(s && c && callsUrl());
  const people = here ? callPeople(s, c.id) : [], me = here && inHere(s, c.id);
  const show = here && !c.plain && (isVoiceChan(s, c.id) || (s.dm && (people.length > 0 || me)));
  if (!el) {
    if (!show) return;
    el = mkEl("section", { id: "callPanel", class: "call-panel", "aria-label": "Call" }, mkEl("div", { class: "call-tiles" }), mkEl("div", { class: "call-ctl" }));
    document.querySelector("#main > .log-wrap").before(el);
  }
  el.hidden = !show;
  if (!show) { el.querySelector(".call-tiles").textContent = ""; stageCrowd(el, s, "", []); sbDraw(el, null); return; }
  const mine = CALL.me && inHere(s, c.id) ? CALL.me : null;
  const tiles = el.querySelector(".call-tiles"), ctl = el.querySelector(".call-ctl");
  // tiles are kept while their person and kind stay, so a playing video isn't torn out of the page on every change
  const want = [];
  const list = mine && !people.some((p) => p.id === mine.id) ? [...people, meIn(mine)] : people;
  stageCrowd(el, s, c.id, list, (p, at) => personMenu(s, p, at));
  for (const p of list) {
    if (!callSpeaks(s, p.uid, c.id)) continue;
    if (mine && p.id === mine.id) Object.assign(p, { mu: mine.muted, df: mine.deaf, v: mine.cam, sc: mine.screen, h: mine.hand });
    if (mine && mine.tracks.has(p.id + "|screen")) want.push([p, "screen"]);
    want.push([p, "cam"]);
  }
  const have = new Map([...tiles.children].map((x) => [x.dataset.tile, x]));
  const keys = want.map(([p, k]) => p.id + "|" + k);
  if (V.big && !keys.includes(V.big)) V.big = null;
  for (const [k, x] of have) if (!keys.includes(k)) x.remove();
  want.forEach(([p, kind], i) => {
    const key = p.id + "|" + kind;
    let t = have.get(key);
    if (!t) {
      t = mkEl("div", { class: "call-tile", "data-tile": key, "data-id": p.id }, mkEl("div", { class: "call-face" }), mkEl("div", { class: "call-name" }));
      t.onclick = () => { if (!t.querySelector("video")) return; V.big = V.big === key ? null : key; callPanel(); };
      t.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); const now = callPeople(s, c.id).find((x) => x.id === p.id); if (now) personMenu(s, now, { x: e.clientX, y: e.clientY }); };
    }
    if (tiles.children[i] !== t) tiles.insertBefore(t, tiles.children[i] || null);
    tileDraw(s, mine, t, p, kind, key);
  });
  el.classList.toggle("has-video", !!tiles.querySelector("video"));
  el.classList.toggle("has-big", !!V.big);
  el.classList.toggle("empty", !want.length);
  sbDraw(el, mine && mine.speaks ? mine : null);
  const wait = !!CALL.wait && inHere(s, c.id) && !mine;
  const sig = JSON.stringify([s.id, c.id, wait, mine && [mine.state, mine.muted, mine.deaf, mine.cam, mine.screen, mine.speaks, mine.hand, mine.peers.size, mine.tracks.size > 0, talkSig(), popOpen(), sbOpen()], people.length, callAllowed(s, s.me, c.id), callAloneText(s, mine)]);
  if (ctl.dataset.sig === sig && ctl.childNodes.length) return; // (focus stays on the button just pressed)
  const focus = ctl.contains(document.activeElement) ? document.activeElement.dataset.b : "";
  ctl.dataset.sig = sig;
  ctl.replaceChildren(...(mine ? controls(mine, true) : wait ? [mkEl("span", { class: "call-note", text: "Connecting…" }), hang()] : lobby(s, c, people)));
  if (mine) ctl.prepend(mkEl("span", { class: "call-note", ico: "lock", title: "Sound and video are encrypted on your device. The call server can't hear or see them.", text: mine.state === "on" ? callAloneText(s, mine) || "End-to-end encrypted" : mine.state === "reconnecting" ? "Reconnecting…" : "Connecting…" }));
  if (focus) { const b = ctl.querySelector(`[data-b="${focus}"]`); if (b) b.focus(); }
}
const callAloneText = (s, c) => (c && !c.peers.size ? (s.dm ? "Calling…" : "Nobody else is here yet") : "");
const meIn = (c) => ({ id: c.id, uid: c.s.me, n: S.name, at: c.at, mu: c.muted, df: c.deaf, v: c.cam, sc: c.screen, h: c.hand });
function tileDraw(s, mine, t, p, kind, key) {
  const x = mine && mine.tracks.get(key), face = t.querySelector(".call-face"), name = t.querySelector(".call-name");
  const isMe = !!mine && p.id === mine.id, nm = isMe ? "You" : dispName(s, p.uid, p.n);
  const vid = x && (kind === "screen" || p.v || isMe) ? x.el : null;
  if (vid) { if (face.firstChild !== vid || face.childNodes.length > 1) face.replaceChildren(vid); if (vid.paused) vid.play().catch(() => {}); }
  else if (!face.querySelector(".avatar") || face.dataset.uid !== p.uid || face.dataset.n !== nm) { face.replaceChildren(memberAvatar(dispName(s, p.uid, p.n), p.uid, "avatar lg", s)); face.dataset.uid = p.uid; face.dataset.n = nm; }
  t.classList.toggle("video", !!vid);
  t.classList.toggle("screen", kind === "screen");
  t.classList.toggle("big", V.big === key);
  const linking = mine && !isMe && mine.state === "on" && !mine.keyed.has(p.id);
  t.classList.toggle("linking", !!linking);
  name.replaceChildren(...(kind === "screen" ? [icon("monitor"), " " + (isMe ? "Your screen" : nm + "'s screen")] : [...marks({ ...p, sc: 0, v: 0 }), mkEl("span", { text: nm + (linking ? " · connecting" : "") })]));
  t.title = vid ? "Click to make it " + (V.big === key ? "small" : "big") : "";
}
function lobby(s, c, people) {
  const may = callAllowed(s, s.me, c.id);
  const talks = callSpeaks(s, s.me, c.id);
  const say = people.length ? `${people.length} in the call` : "Nobody is in here";
  return [mkEl("span", { class: "call-note", text: may ? say : say + ". You can't talk in this channel" }),
    may && mkEl("button", { type: "button", class: "primary call-join", ico: "phone", text: s.dm ? "Join the call" : talks ? "Join voice" : "Listen", onclick: () => joinCall(s, c.id) }),
    may && talks && mkEl("button", { type: "button", class: "call-join", ico: "camera", text: "Join with video", onclick: () => joinCall(s, c.id, { cam: true }) })].filter(Boolean);
}
// push to talk: hold it, for people without the key at hand (phones, the floating window)
const talkSig = () => (callPrefs.ptt ? callPrefs.pk.name : "");
function talkBtn(c) {
  if (!callPrefs.ptt || c.muted || !c.mic) return null;
  const b = mkEl("button", { type: "button", class: "call-talk", ico: "mic", title: "Your microphone is only on while you hold this, or the key " + callPrefs.pk.name, text: "Hold to talk (" + callPrefs.pk.name + ")" });
  b.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} setTalk(true); };
  b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => setTalk(false);
  b.oncontextmenu = (e) => e.preventDefault(); // (a long press on phones)
  b.onkeydown = (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); setTalk(true); } };
  b.onkeyup = (e) => { if (e.key === " " || e.key === "Enter") setTalk(false); };
  return b;
}
export const popControls = (c) => [talkBtn(c), ...controls(c, false, true)].filter(Boolean);
const hang = () => btn("phone-off", "Leave the call", () => leaveCall(), "hang");
function controls(c, all, cam = all) {
  const b = (id, x) => { x.dataset.b = id; return x; };
  return [
    all && talkBtn(c),
    !c.speaks && all && b("hand", btn("hand", c.hand ? "Lower your hand" : "Raise your hand: ask to speak", stageHand, c.hand ? "on" : "", c.hand)),
    c.speaks && b("mic", btn(c.muted ? "mic-off" : "mic", c.muted ? "Unmute" : "Mute", () => setMuted(!c.muted), c.muted ? "off" : "", c.muted)),
    b("deaf", btn(c.deaf ? "headphones-off" : "headphones", c.deaf ? "Undeafen" : c.speaks ? "Deafen: hear nobody, and mute yourself" : "Deafen: hear nobody", () => setDeaf(!c.deaf), c.deaf ? "off" : "", c.deaf)),
    cam && c.speaks && b("cam", btn(c.cam ? "camera" : "camera-off", c.cam ? "Turn the camera off" : "Turn the camera on", () => setCam(!c.cam), c.cam ? "on" : "", c.cam)),
    all && c.speaks && canShare() && b("scr", btn("monitor", c.screen ? "Stop sharing your screen" : "Share your screen", () => setScreen(!c.screen), c.screen ? "on" : "", c.screen)),
    all && c.speaks && b("snd", btn("music", sbOpen() ? "Close the soundboard" : "Soundboard: play a sound for everyone here", () => sbToggle(callPanel), sbOpen() ? "on" : "", sbOpen())),
    all && document.fullscreenEnabled && c.tracks.size > 0 && b("full", btn("expand", "Full screen", () => { const p = $("callPanel"); if (document.fullscreenElement) document.exitFullscreen(); else p.requestFullscreen().catch(() => toast("Full screen didn't open")); })),
    all && canPop() && b("pop", btn("pip", popOpen() ? "Close the floating window" : "Pop out: a small window that stays on top", popToggle, popOpen() ? "on" : "", popOpen())),
    all && b("set", btn("gear", "Voice & Video settings", () => { if (document.fullscreenElement) document.exitFullscreen(); openUserSettings("calls"); })),
    b("hang", hang()),
  ].filter(Boolean);
}

// --- the bar over my name in the channel list, and on phones a strip at the top of the page
function callBar() {
  const c = CALL.me || CALL.wait, where = callWhere;
  for (const [id, before] of [["callBar", document.querySelector("#side > .me")], ["callStrip", $("demo")]]) {
    let el = $(id);
    if (!c) { if (el) el.remove(); continue; }
    if (!el) { el = mkEl("div", { id, class: "call-bar", role: "status" }); before.before(el); }
    const mine = CALL.me, sig = JSON.stringify([c.s.id, c.ch, where(c.s, c.ch), mine && [mine.state, mine.muted, mine.deaf, mine.speaks]]);
    if (el.dataset.sig === sig) continue;
    el.dataset.sig = sig;
    const go = mkEl("button", { type: "button", class: "call-go", title: "Go to the call", onclick: () => { openServer(c.s.id, c.ch); $("app").classList.remove("show-side"); } },
      mkEl("span", { class: "call-state" + (mine && mine.state === "on" ? " on" : ""), text: mine && mine.state === "on" ? "In a call" : "Connecting…" }), mkEl("span", { class: "call-where", text: where(c.s, c.ch) + (c.s.dm ? "" : " · " + c.s.name) }));
    el.replaceChildren(go, ...(mine ? controls(mine, false) : [hang()]));
  }
}

// --- ringing: someone started a call in a DM or group. For 45 s, not in do not disturb, not for a muted conversation
function ringCheck(s) {
  if (!s.dm || !callsUrl()) return;
  const ch = s.current && s.channels.has(s.current) ? s.current : [...s.channels.keys()][0];
  const people = ch ? callPeople(s, ch) : [], others = people.filter((p) => p.uid !== s.me);
  const busy = inHere(s, ch) || people.some((p) => p.uid === s.me); // in it, here or on another device
  const now = Date.now(), first = others[0];
  if (V.ring && V.ring.s === s && (!first || busy || V.ring.id !== first.id)) ringStop();
  if (!first || busy || V.rung.has(first.id)) return;
  V.rung.add(first.id);
  if (V.rung.size > 200) V.rung.delete(V.rung.values().next().value);
  if (callPrefs.ring === false || inDnd() || !dmShown(s) || muted.server(s.id) || Math.abs(now - first.at) > RING_MS || !callAllowed(s, s.me, ch)) return;
  ringStart(s, ch, first);
}
function ringStart(s, ch, p) {
  ringStop();
  const name = dispName(s, p.uid, p.n), text = s.dm.kind === "dm" ? "is calling you" : "started a call in " + dmTitle(s);
  const el = mkEl("div", { id: "callRing", class: "call-ring", role: "alertdialog", "aria-label": name + " " + text }, memberAvatar(name, p.uid, "avatar lg", s),
    mkEl("div", { class: "call-ring-text" }, mkEl("b", { text: name }), mkEl("span", { text })),
    btn("phone", "Answer", () => { ringStop(); openServer(s.id, ch); joinCall(s, ch); }, "answer"),
    btn("camera", "Answer with video", () => { ringStop(); openServer(s.id, ch); joinCall(s, ch, { cam: true }); }, "answer"),
    btn("phone-off", "Ignore", ringStop, "hang"));
  document.body.append(el);
  const beep = () => { if (S.sound) ding(); };
  beep();
  V.ring = { s, id: p.id, el, beep: setInterval(beep, 2500), end: setTimeout(ringStop, RING_MS), note: null };
  if (away() && "Notification" in window && Notification.permission === "granted") {
    const opts = { body: "Calling on Hive", tag: "hive-call", silent: true, icon: "icon-192.png", data: { server: s.id, channel: ch } };
    if (S.swReg) S.swReg.showNotification(name + " " + text, opts).catch(() => {});
    else try { V.ring.note = new Notification(name + " " + text, opts); V.ring.note.onclick = () => { window.focus(); openServer(s.id, ch); }; } catch {}
  }
}
function ringStop() {
  const r = V.ring;
  if (!r) return;
  V.ring = null;
  clearInterval(r.beep); clearTimeout(r.end);
  r.el.remove();
  if (r.note) r.note.close();
  if (S.swReg) S.swReg.getNotifications({ tag: "hive-call" }).then((l) => l.forEach((n) => n.close())).catch(() => {});
}

// --- while I'm in a call: who is speaking (8 times a second), and callCheck every 2 s
export function callTick() {
  clearInterval(V.tick);
  if (CALL.me && myStatus() === "invisible") toast("While you're in a call, people in " + (CALL.me.s.dm ? "this chat" : CALL.me.s.name) + " can see you're online");
  let was = "";
  V.tick = setInterval(() => {
    const c = CALL.me;
    if (!c) { if (!CALL.wait) { clearInterval(V.tick); V.tick = 0; } return; }
    const on = speakingNow(c), key = [...on].sort().join();
    if (key !== was) {
      was = key;
      for (const x of document.querySelectorAll(".call-tile[data-id], .call-who[data-call]")) x.classList.toggle("talking", on.has(x.dataset.id || x.dataset.call));
      popTalking(on);
    }
    if (Date.now() - V.slow > 2000) { V.slow = Date.now(); callCheck().catch((e) => console.error(e)); }
  }, 125);
}
// the head of a channel was drawn (renderHead): its panel, its buttons
export function callHead(s, c) { callHeadBtns(s, c); callPanel(); const st = $("callStrip"); if (st) st.classList.toggle("here", !!(s && c && inHere(s, c.id))); }
export function wireCalls() {
  pttWire(document);
  popWire(callPanel);
  addEventListener("pagehide", () => { if (CALL.me) leaveCall(); });
  document.addEventListener("fullscreenchange", () => callPanel());
}
if (DEMO) window.hiveCalls = { CALL, V, joinCall: (...a) => joinCall(...a), leaveCall: (...a) => leaveCall(...a), callPeople, roomOf, setMuted: (...a) => setMuted(...a), setDeaf: (...a) => setDeaf(...a), setCam: (...a) => setCam(...a), setScreen: (...a) => setScreen(...a), cbrSdp: (x) => cbrSdp(x), setPtt: (x) => setPtt(x), callPrefs, moveCall: (...a) => moveCall(...a) }; // for tools/bench/calls.mjs

// tools/bench/calls.mjs: real calls between three demo tabs over a real LiveKit server on this machine, with Chromium's
// fake microphone and camera (nothing is recorded, nothing is played: --mute-audio). Checks that people hear and see
// each other, that the call server only ever gets ciphertext and room numbers, that keys change when someone comes or
// goes, that a removed member stays out, and the DM ringing.
//
//   LIVEKIT=<livekit-server binary> NODE_PATH=<node_modules with playwright> node tools/bench/calls.mjs <hive url> [screenshot folder]
//   Demo mode only, about a minute. Exit code 1 if something fails. Building the server: tools/calls-server/README.md.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { gunzipSync } from "node:zlib";
import { server as tokenServer } from "../calls-server/token.mjs";
import { open, realErrors, settle } from "./env.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const URL_ = process.argv[2], SHOTS = process.argv[3], ONLY = process.env.ONLY; // ONLY=voice, ONLY=dm or ONLY=stage: just that part
if (!URL_ || !process.env.LIVEKIT) { console.error("usage: LIVEKIT=<binary> node tools/bench/calls.mjs <hive url> [screenshot folder]"); process.exit(2); }
let bad = 0;
const errors = [];
const watchdog = setTimeout(() => { console.log("took too long, stopped"); lk.kill(); process.exit(1); }, 110000);
process.on("exit", () => lk.kill());
for (const x of ["SIGTERM", "SIGINT"]) process.on(x, () => process.exit(1));
process.on("unhandledRejection", (e) => { console.log("FAIL", String((e && e.message) || e).slice(0, 400), errors.slice(0, 8)); lk.kill(); process.exit(1); });
process.on("uncaughtException", (e) => { console.log("FAIL", String((e && e.stack) || e).slice(0, 600)); lk.kill(); process.exit(1); });
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ": " + JSON.stringify(got)}`); };

// --- the call server: LiveKit + the ticket service behind one address, like Caddy does it
const key = "test", secret = randomBytes(32).toString("hex");
const conf = `port: 7880\nbind_addresses: ["127.0.0.1"]\nlogging: {level: error}\nrtc: {tcp_port: 7881, udp_port: 7882, node_ip: 127.0.0.1, use_external_ip: false, enable_loopback_candidate: true}\nroom: {max_participants: 25, empty_timeout: 20, departure_timeout: 5}\nkeys: {${key}: ${secret}}`;
const lk = spawn(process.env.LIVEKIT, ["--config-body", conf], { stdio: ["ignore", "inherit", "inherit"] });
const wire = []; // every request the call server gets: what it is told
const tickets = tokenServer({ key, secret, origins: [new URL(URL_).origin] }).listen(7890, "127.0.0.1");
const front = createServer((req, res) => {
  const to = req.url === "/token" ? 7890 : 7880;
  if (to === 7890) { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => wire.push(b)); } else wire.push(req.url);
  req.pipe(request({ port: to, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-for": "10.0.0.1" } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }).on("error", () => { res.writeHead(502); res.end(); }));
}).on("upgrade", (req, sock, head) => {
  wire.push(req.url);
  const up = connect(7880, "127.0.0.1", () => { up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n"); up.write(head); up.pipe(sock).pipe(up); });
  up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
}).listen(7900, "127.0.0.1");
const CALLS = "http://localhost:7900";

// --- three people in one browser
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio", "--disable-features=LocalNetworkAccessChecks", "--auto-select-desktop-capture-source=Entire screen", "--autoplay-policy=no-user-gesture-required"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["microphone", "camera"], deviceScaleFactor: SHOTS ? 2 : 1 });
const SB = process.env.HIVE_SB && readFileSync(process.env.HIVE_SB);
await ctx.route(/cdn\.jsdelivr\.net/, (r) => (SB && /supabase/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "text/javascript", body: SB }) : r.abort()));
// the page's own policy stays on, with this test's call server in it
await ctx.route((u) => u.pathname === "/", async (r) => {
  const res = await r.fetch();
  r.fulfill({ response: res, body: (await res.text()).replace(/\s+integrity="[^"]*"/g, "").replace("connect-src 'self'", `connect-src 'self' ${CALLS} ${CALLS.replace("http", "ws")}`) });
});
await ctx.addInitScript((calls) => {
  try { for (const u of ["alice", "bob", "carol"]) localStorage.setItem("hive-as-" + u + ":hive-setup-done", "1"); localStorage.setItem("hive-demo-calls", calls); } catch {} // (a sandboxed frame has none)
  addEventListener("DOMContentLoaded", () => { const el = document.getElementById("toast"); if (el) new MutationObserver(() => { if (el.textContent) (window.toasts ||= []).push(el.textContent); }).observe(el, { childList: true, subtree: true, characterData: true }); });
  // keeps every connection a call makes, to read its numbers
  const Base = window.RTCPeerConnection; window.pcs = [];
  window.RTCPeerConnection = class extends Base { constructor(...a) { super(...a); window.pcs.push(this); } };
}, CALLS);
ctx.on("page", (p) => {
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  p.on("console", (m) => { if (process.env.LOG && /\[calls\]/.test(m.text())) console.log("   ", m.text()); if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) errors.push("console: " + m.text().slice(0, 300)); });
});
const P = {};
for (const n of ["alice", "bob", "carol"]) { P[n] = (await open(ctx, URL_, n)).page; await settle(P[n]); }
const { alice, bob, carol } = P;
const until = async (page, fn, arg, ms = 12000) => { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }); return true; } catch { return false; } };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

const mk = await alice.evaluate(async () => {
  hiveGov.setName("Alice");
  await hiveGov.createServer("Friends", true);
  const s = [...hiveGov.S.servers.values()].pop(), id = "voicechan001";
  await hiveGov.sendMeta(s, { k: "channel", id, name: "lounge", type: "voice" });
  await hiveGov.openServer(s.id, id);
  return { id: s.id, ch: id };
});
const invite = () => alice.evaluate(async (id) => (await hiveProt.createInvite(hiveGov.S.servers.get(id), 3600, 5)), mk.id);
for (const n of ["bob", "carol"]) {
  const inv = await invite();
  await P[n].evaluate(async ([n, inv]) => { hiveGov.setName(n[0].toUpperCase() + n.slice(1)); await hiveProt.joinInvite(/#i\.([\w-]{43})/.exec(inv)[1]); }, [n, inv]).catch((e) => console.log("join", n, e.message));
  check(`${n} is in the server`, await until(P[n], (id) => { const s = hiveGov.S.servers.get(id); return s && s.g.prot && !hiveProt.locked(s) && s.g.roster.has(hiveGov.ID.uid); }, mk.id, 15000), inv);
  await P[n].evaluate(([id, ch]) => hiveGov.openServer(id, ch), [mk.id, mk.ch]);
}
check("the voice channel shows a join button", await until(bob, () => /Join voice/.test((document.getElementById("callPanel") || {}).textContent || "")), "");
await shot(bob, "1-lobby");

// --- voice
const join = (page, opts = {}) => page.evaluate(([id, ch, o]) => hiveCalls.joinCall(hiveGov.S.servers.get(id), ch, o), [mk.id, mk.ch, opts]);
const inCall = (n) => until(P[n], () => hiveCalls.CALL.me && hiveCalls.CALL.me.state === "on");
// everyone has everyone's key, and hears a sound that isn't silence (Chromium's fake microphone beeps once a second)
const hears = (page, k) => until(page, (k) => { const c = hiveCalls.CALL.me; if (!c || c.peers.size !== k || c.keyed.size !== k) return false; window.heard ||= new Set(); for (const [id, l] of c.levels) { l.an.getByteTimeDomainData(l.buf); if (id !== c.id && l.buf.some((v) => Math.abs(v - 128) > 4)) window.heard.add(id); } return [...c.peers.keys()].every((id) => window.heard.has(id)); }, k);
const st = (page) => page.evaluate(() => { const c = hiveCalls.CALL.me; if (!c) return { gone: true, toasts: window.toasts }; return { state: c.state, peers: c.peers.size, keyed: c.keyed.size, n: c.n, tracks: [...c.tracks.keys()].length, heard: [...(window.heard || [])].length, remote: c.lk.remoteParticipants.size, toasts: window.toasts }; });
await alice.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close())); // ("Copy this", the invite: no clipboard here)
if (!ONLY || ONLY === "voice") {
await join(alice); check("alice joins", await inCall("alice"), errors);
if (bad) process.exit((lk.kill(), 1));
await join(bob); check("bob joins", await inCall("bob"), errors);
if (bad) { console.log(errors.slice(-5)); lk.kill(); process.exit(1); }
check("alice hears bob", await hears(alice, 1), await st(alice)); check("bob hears alice", await hears(bob, 1), await st(bob));
const n1 = await alice.evaluate(() => hiveCalls.CALL.me.n);
await join(carol); check("carol joins", await inCall("carol"), errors);
for (const n of ["alice", "bob", "carol"]) check(`${n} hears both others`, await hears(P[n], 2), await st(P[n]));
const n2 = await alice.evaluate(() => hiveCalls.CALL.me.n);
check("a new key when someone joins", n2 > n1, [n1, n2]);
check("the channel list shows who is in it", await alice.evaluate(() => document.querySelectorAll("#channelList .call-who").length) === 3, "");

// --- what goes over the wire: constant size, no loudness, and nothing readable
const size = (page) => page.evaluate(async () => {
  const pc = window.pcs.filter((p) => p.connectionState === "connected").pop(), out = [];
  let last = null;
  for (let i = 0; i < 25; i++) {
    for (const x of (await pc.getStats()).values()) if (x.type === "outbound-rtp" && x.kind === "audio") { if (last && x.packetsSent > last.packetsSent) out.push((x.bytesSent - last.bytesSent) / (x.packetsSent - last.packetsSent)); last = x; }
    await new Promise((r) => setTimeout(r, 120));
  }
  return { min: Math.min(...out), max: Math.max(...out), n: out.length, level: pc.getSenders().some((s) => s.track && s.track.kind === "audio" && s.getParameters().headerExtensions.some((h) => /audio-level/.test(h.uri))), sdp: /cbr=1/.test(pc.currentRemoteDescription.sdp), stun: pc.getConfiguration().iceServers.length };
});
const z = await size(alice);
check("sound goes out at a constant size", z.n > 10 && z.max - z.min < 1, z);
check("no loudness in the packets, no outside server", !z.level && z.stun === 0, z);
// what LiveKit's library packs into its request (zipped and base64), opened, and the ticket
const told = wire.map((u) => {
  const q = u.startsWith("{") ? new URLSearchParams() : new URL(u, CALLS).searchParams, jr = q.get("join_request"), raw = jr && Buffer.from(jr, "base64");
  const at = raw ? raw.indexOf(Buffer.from([0x1f, 0x8b])) : -1;
  return u.replace(/=.*/, "") + (u.startsWith("{") ? u : "") + (q.get("access_token") ? Buffer.from(q.get("access_token").split(".")[1], "base64") : "") + (at >= 0 ? gunzipSync(raw.subarray(at)).toString("latin1") : raw ? raw.toString("latin1") : "");
}).join("\n");
if (process.env.LOG) console.log(told.slice(0, 1500).replace(/[^\x20-\x7e\n]/g, "."));
check("the call server was told no name and no id", !/alice|bob|carol|lounge|friends/i.test(told) && !told.includes(mk.id) && !told.includes(mk.ch) && !told.includes(await alice.evaluate(() => hiveGov.ID.uid)), told.match(/.{30}(alice|bob|carol|lounge|friends).{30}/i));

// --- a lying call server: says alice's sound isn't encrypted. The worker must not believe it
const lie = await bob.evaluate(async () => {
  const c = hiveCalls.CALL.me, x = [...c.tracks.values()].find((t) => t.kind === "audio"), id = x.t.mediaStreamID;
  c.worker.postMessage({ kind: "enable", data: { enabled: false, participantIdentity: c.id, local: true } });
  c.worker.postMessage({ kind: "setEncrypted", data: { participantIdentity: x.id, trackId: id, encrypted: false } });
  await new Promise((r) => setTimeout(r, 300));
  window.heard = new Set();
  return true;
});
check("still encrypted after a \"not encrypted\" from the server", lie && await hears(bob, 2) && await (async () => { await alice.evaluate(() => { window.heard = new Set(); }); return hears(alice, 2); })(), await st(alice));

// --- without the key it is noise: bob's app forgets carol's key
const deafTo = await bob.evaluate(async () => {
  const c = hiveCalls.CALL.me, id = [...c.peers.keys()][1];
  c.asked.set = () => c.asked; c.asked.get = () => Infinity; // (a key that doesn't fit makes Hive ask for the right one: not yet)
  for (let i = 0; i < 16; i++) await c.setKey(id, crypto.getRandomValues(new Uint8Array(32)), i);
  await new Promise((r) => setTimeout(r, 700));
  const loud = [];
  const l = c.levels.get(id);
  for (let i = 0; i < 30; i++) { l.an.getByteTimeDomainData(l.buf); loud.push(Math.max(...l.buf.map((v) => Math.abs(v - 128)))); await new Promise((r) => setTimeout(r, 60)); }
  return loud;
});
check("with a wrong key there is no sound at all", deafTo.every((v) => v <= 4), deafTo);
await bob.evaluate(() => { const a = hiveCalls.CALL.me.asked; delete a.get; delete a.set; window.heard = new Set(); });
check("and Hive asks for the right one by itself", await hears(bob, 2), await st(bob));

// --- video and screen
await alice.evaluate(() => hiveCalls.setCam(true));
const sees = (page, kind) => until(page, (kind) => [...hiveCalls.CALL.me.tracks.values()].some((x) => x.kind === kind && x.id !== hiveCalls.CALL.me.id && x.el.isConnected && x.el.videoWidth > 100 && x.el.currentTime > 0.5), kind, 15000);
check("carol sees alice's camera", await sees(carol, "cam"), await st(carol));
await alice.evaluate(() => hiveCalls.setScreen(true));
check("carol sees alice's screen", await sees(carol, "screen"), [await st(carol), await st(alice)]);
await shot(carol, "2-video");
await alice.evaluate(async () => { await hiveCalls.setCam(false); await hiveCalls.setScreen(false); });
check("camera off: the video goes", await until(carol, () => !document.querySelector("#callPanel video")), "");

// --- mute
await alice.evaluate(() => hiveCalls.setMuted(true));
check("the others see alice is muted", await until(carol, () => !!document.querySelector('#callPanel .call-mark.off')), "");
await shot(carol, "3-voice");
await alice.evaluate(() => hiveCalls.setMuted(false));

// --- push to talk: silence unless the key is held, and the server isn't told
await alice.evaluate(() => { hiveCalls.setPtt({ ptt: true }); });
const beeps = (page, from, ms = 2600) => page.evaluate(async ([uid, ms]) => { const c = hiveCalls.CALL.me, id = [...c.peers.values()].find((p) => p.uid === uid).id, l = c.levels.get(id); let max = 0; await new Promise((r) => setTimeout(r, 600)); for (let t = 0; t < ms; t += 40) { l.an.getByteTimeDomainData(l.buf); max = Math.max(max, ...l.buf.map((v) => Math.abs(v - 128))); await new Promise((r) => setTimeout(r, 40)); } return max; }, [from, ms]);
const aliceId = await alice.evaluate(() => hiveGov.ID.uid);
const off = await beeps(bob, aliceId);
await alice.evaluate(() => document.activeElement && document.activeElement.blur());
await alice.keyboard.down("Backquote"); const held = await beeps(bob, aliceId); await shot(alice, "7-push-to-talk"); await alice.keyboard.up("Backquote");
check("push to talk: silent, heard while the key is held", off <= 2 && held > 4, [off, held]);
await alice.click("#text"); await alice.waitForTimeout(300); await alice.keyboard.press("Backquote");
check("and typing the key in the message box writes it", await alice.evaluate(() => document.getElementById("text").value === "`" && !hiveCalls.CALL.me.talk), await alice.evaluate(() => document.getElementById("text").value));
await alice.fill("#text", "");
await alice.evaluate(() => { hiveCalls.setPtt({ ptt: false }); });

// --- the soundboard: everyone plays their own copy, nothing of it goes to the call server
const wire0 = wire.length;
await bob.evaluate(() => { window.played = 0; const o = AudioScheduledSourceNode.prototype.start; AudioScheduledSourceNode.prototype.start = function (...a) { window.played++; return o.apply(this, a); }; const b = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.played++; window.lastBuf = this.buffer && this.buffer.duration; return b.apply(this, a); }; });
await alice.click('#callPanel [data-b="snd"]');
await alice.click('#callPanel [data-snd="b:horn"]');
check("alice plays a sound: bob hears it and sees who", await until(bob, () => window.played > 0 && /Air horn/.test((document.querySelector("#callPanel .call-sb") || {}).textContent || "")), await bob.evaluate(() => window.played));
await alice.evaluate(async (id) => { // a two-second mp3-like file: here a WAV with a tone
  const s = hiveGov.S.servers.get(id), n = 44100 * 2, v = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 20) * 9000, true);
  hiveGov.openServerSettings(s, "sounds");
  const inp = document.querySelector('dialog[open] input[aria-label="Sound file"]'), dt = new DataTransfer();
  dt.items.add(new File([v.buffer], "Our_song.wav", { type: "audio/wav" })); inp.files = dt.files; inp.onchange();
}, mk.id);
check("a sound of the server's own reaches everyone", await until(bob, (id) => hiveSounds.sndList(hiveGov.S.servers.get(id)).some((x) => x.name === "Our song"), mk.id), await alice.evaluate(() => [window.toasts, (document.querySelector("dialog[open]") || {}).innerText]));
await shot(alice, "10-sounds");
await alice.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
await alice.waitForTimeout(1000); // (one sound per person in 0.9 s)
await alice.click('#callPanel .call-snd:not([data-snd^="b:"]):not(.add)');
check("and plays, as long as it was", await until(bob, () => Math.abs((window.lastBuf || 0) - 2) < 0.05), await bob.evaluate(() => [window.lastBuf, window.played, hiveSounds.SBS.live.size, (document.querySelector("#callPanel .call-sb") || {}).textContent]));
await shot(alice, "11-board");
await bob.evaluate(() => { hiveCalls.callPrefs.sb = false; window.played = 0; }); await alice.waitForTimeout(1000); await alice.click('#callPanel [data-snd="b:drum"]'); await alice.waitForTimeout(700);
check("turned off: bob hears none", await bob.evaluate(() => window.played) === 0, "");
check("a member without the permission can't add one", await bob.evaluate(async (id) => { const s = hiveGov.S.servers.get(id), n = hiveSounds.sndList(s).length; try { await hiveGov.sendMeta(s, { k: "sound", id: "sneaky00001", name: "x", f: hiveSounds.sndList(s)[0].f }); } catch {} await new Promise((r) => setTimeout(r, 500)); return hiveSounds.sndList(s).length === n; }, mk.id), "");
check("the call server got nothing for it", wire.length === wire0, wire.slice(wire0));
const drawn = await alice.evaluate(async () => { const out = {}; for (const [k, x] of Object.entries(hiveSounds.SB_OWN)) { const o = new OfflineAudioContext(1, 48000 * 3, 48000), len = x.draw(o, o.destination, 0), d = (await o.startRendering()).getChannelData(0); let max = 0, last = 0; d.forEach((v, i) => { max = Math.max(max, Math.abs(v)); if (Math.abs(v) > 0.01) last = i / 48000; }); out[k] = [+max.toFixed(2), +last.toFixed(2), len]; } return out; });
check("Hive's own sounds: loud enough, not too loud, as long as they say", Object.values(drawn).every(([max, last, len]) => max > 0.1 && max <= 1 && last > 0.3 && last <= len), drawn);
if (process.env.LOG) console.log("    ", JSON.stringify(drawn));
await alice.click('#callPanel [data-b="snd"]');

// --- the floating window
if (await alice.evaluate(() => !!window.documentPictureInPicture)) {
  await alice.evaluate(() => hiveCalls.setCam(true)); await bob.evaluate(() => hiveCalls.setCam(true));
  await sees(alice, "cam");
  await alice.click('#callPanel [data-b="pop"]');
  check("popped out: people, a playing video, buttons", await until(alice, () => { const w = documentPictureInPicture.window, d = w && w.document; return d && d.querySelectorAll(".call-tile").length === 3 && d.querySelectorAll("[data-b]").length >= 4 && [...d.querySelectorAll("video")].some((v) => v.videoWidth > 100 && v.currentTime > 0.3); }), await alice.evaluate(() => { const w = window.documentPictureInPicture.window; return w ? w.document.body.innerHTML.slice(0, 600) : "no window"; }));
  const pp = ctx.pages().find((p) => ![alice, bob, carol].includes(p)); if (pp) { // (Playwright's request routes break this window's own stylesheet link, so the test puts the styles in)
    await alice.evaluate(async () => { const d = documentPictureInPicture.window.document, x = d.createElement("style"); x.textContent = await (await fetch("style.css")).text(); d.head.append(x); });
    await pp.waitForTimeout(300); await shot(pp, "8-popout");
  }
  await alice.evaluate(() => documentPictureInPicture.window && documentPictureInPicture.window.close());
  await alice.evaluate(() => hiveCalls.setCam(false)); await bob.evaluate(() => hiveCalls.setCam(false));
} else console.log("--   no floating windows in this browser");

// --- leaving, and being removed
const room1 = await alice.evaluate(() => hiveCalls.CALL.me.room), k1 = await alice.evaluate(() => hiveCalls.CALL.me.n);
await carol.evaluate(() => hiveCalls.leaveCall());
check("carol leaves: a new key", await until(alice, (n) => hiveCalls.CALL.me.peers.size === 1 && hiveCalls.CALL.me.n > n, k1), await st(alice));
await join(carol); await inCall("carol"); await hears(carol, 2);
await alice.evaluate(async ([id, uid]) => { const s = hiveGov.S.servers.get(id); await hiveGov.sendMeta(s, { k: "kick", uid }); }, [mk.id, await carol.evaluate(() => hiveGov.ID.uid)]);
check("kicked: carol's call ends", await until(carol, () => !hiveCalls.CALL.me, null, 15000), await st(carol));
await alice.evaluate((id) => hiveProt.rotateKey(hiveGov.S.servers.get(id)).catch(() => {}), mk.id);
check("the others move to a new room", await until(alice, (r) => hiveCalls.CALL.me && hiveCalls.CALL.me.room !== r && hiveCalls.CALL.me.state === "on", room1, 15000), await st(alice));
await bob.evaluate(() => { window.heard = new Set(); });
check("and hear each other there", await until(bob, (r) => hiveCalls.CALL.me && hiveCalls.CALL.me.room !== r, room1, 15000) && await hears(bob, 1), await st(bob));
await alice.evaluate(() => hiveCalls.leaveCall()); await bob.evaluate(() => hiveCalls.leaveCall());

}
// --- a stage: alice (Manage channels) speaks, bob listens, asks, speaks, and is sent back. carol only listens
if (ONLY === "stage") {
  await alice.evaluate(async (id) => { const s = hiveGov.S.servers.get(id); await hiveGov.sendMeta(s, { k: "channel", id: "stagechan001", name: "town-hall", type: "stage" }); await hiveGov.openServer(s.id, "stagechan001"); }, mk.id);
  for (const p of [bob, carol]) { await until(p, (id) => hiveGov.S.servers.get(id).channels.has("stagechan001"), mk.id); await p.evaluate((id) => hiveGov.openServer(id, "stagechan001"), mk.id); }
  mk.ch = "stagechan001";
  check("a listener is offered Listen, a host Join voice", await until(bob, () => /Listen/.test(document.getElementById("callPanel").textContent) && !/video/.test(document.getElementById("callPanel").textContent)) && await until(alice, () => /Join voice/.test(document.getElementById("callPanel").textContent)), "");
  await join(alice); await inCall("alice");
  await bob.evaluate(() => { window.asked = 0; const o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (...a) => { window.asked++; return o(...a); }; });
  await bob.click("#callPanel .call-join"); await inCall("bob"); await join(carol); await inCall("carol");
  const from = (page, uid, on = true) => until(page, ([uid, on]) => { const c = hiveCalls.CALL.me, p = [...c.peers.values()].find((x) => x.uid === uid), l = p && c.levels.get(p.id); if (!on) return !l; if (!l) return false; l.an.getByteTimeDomainData(l.buf); return l.buf.some((v) => Math.abs(v - 128) > 4); }, [uid, on]);
  const aId = await alice.evaluate(() => hiveGov.ID.uid), bId = await bob.evaluate(() => hiveGov.ID.uid);
  check("the audience hears the host", await from(bob, aId) && await from(carol, aId), await st(bob));
  check("without a microphone, a key or buttons to speak", await bob.evaluate(() => { const c = hiveCalls.CALL.me; return !window.asked && !c.mic && !c.K && !document.querySelector('#callPanel [data-b="mic"], #callPanel [data-b="cam"], #callPanel [data-b="snd"]'); }), await st(bob));
  await bob.evaluate(() => { const c = hiveCalls.CALL.me; c.speaks = true; return hiveCalls.setMuted(false); }); // a changed app that speaks anyway
  await alice.waitForTimeout(1500);
  check("someone who speaks anyway isn't heard", await alice.evaluate((u) => { const c = hiveCalls.CALL.me, p = [...c.peers.values()].find((x) => x.uid === u); return !c.keyed.has(p.id); }, bId), await st(alice));
  check("and his own app puts him back", await until(bob, () => { const c = hiveCalls.CALL.me; return !c.speaks && !c.mic; }), await st(bob));
  const late = await bob.evaluate(async () => {
    const c = hiveCalls.CALL.me, lp = c.lk.localParticipant, up = lp.publishTrack.bind(lp), got = []; lp.publishTrack = async (t, o) => { got.push(t); await new Promise((r) => setTimeout(r, 2600)); return up(t, o); };
    c.speaks = true; await Promise.all([hiveCalls.setMuted(false), hiveCalls.setCam(true)]); delete lp.publishTrack;
    return { off: got.map((t) => t.kind + " " + t.mediaStreamTrack.readyState).sort().join(), up: lp.trackPublications.size, muted: c.muted, cam: c.cam, mic: !!c.mic };
  });
  check("also while his microphone and camera are still on their way up: both are off", late.off === "audio ended,video ended" && !late.up && late.muted && !late.cam && !late.mic, JSON.stringify(late));
  await bob.click('#callPanel [data-b="hand"]');
  check("the host sees the raised hand", await until(alice, () => !!document.querySelector("#callPanel .call-fan.hand button")), await alice.evaluate(() => document.getElementById("callPanel").innerText));
  await shot(alice, "12-stage"); await shot(bob, "13-listening");
  await alice.click("#callPanel .call-fan.hand button");
  check("let up: bob gets the buttons", await until(bob, () => !!document.querySelector('#callPanel [data-b="mic"]')), await st(bob));
  await bob.click('#callPanel [data-b="mic"]');
  check("and everyone hears him", await from(alice, bId) && await from(carol, bId), await st(alice));
  await alice.evaluate(async ([id, uid]) => { await hiveGov.sendMeta(hiveGov.S.servers.get(id), { k: "channel-settings", id: "stagechan001", spk: { uid, on: false } }); }, [mk.id, bId]);
  check("sent back: his microphone is off, his key gone", await until(bob, () => { const c = hiveCalls.CALL.me; return !c.speaks && !c.mic; }) && await until(alice, (u) => { const c = hiveCalls.CALL.me; return ![...c.peers.values()].some((p) => p.uid === u && c.keyed.has(p.id)); }, bId), await st(alice));
  check("a listener can't let himself up", await bob.evaluate(async ([id, uid]) => { const s = hiveGov.S.servers.get(id); try { await hiveGov.sendMeta(s, { k: "channel-settings", id: "stagechan001", spk: { uid, on: true } }); } catch {} await new Promise((r) => setTimeout(r, 2500)); return !hiveCalls.CALL.me.speaks; }, [mk.id, bId]), "");
  for (const p of [alice, bob, carol]) await p.evaluate(() => hiveCalls.leaveCall());
}
// --- a DM rings
if (!ONLY || ONLY === "dm") {
const uid = {}, ek = {};
for (const n of ["alice", "bob"]) { uid[n] = await P[n].evaluate(() => hiveDm.ID.uid); ek[n] = await P[n].evaluate(() => hiveDm.ID.ek); }
await bob.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Alice" }), [uid.alice, ek.alice]);
await alice.evaluate(([u, k]) => hiveDm.dmOpenWith(u, { ek: k, n: "Bob" }), [uid.bob, ek.bob]);
check("a DM has call buttons", await until(alice, () => { const x = document.getElementById("callBtn"); return x && !x.hidden && !document.getElementById("videoBtn").hidden; }), "");
await alice.click("#callBtn");
check("bob's Hive rings", await until(bob, () => !!document.getElementById("callRing"), null, 15000), await st(alice));
await shot(bob, "4-ringing");
await bob.click('#callRing [aria-label="Answer"]');
check("they talk", await inCall("bob") && await hears(alice, 1) && await hears(bob, 1), [await st(alice), await st(bob)]);
await shot(bob, "5-dm-call");
await alice.setViewportSize({ width: 390, height: 780 }); await alice.waitForTimeout(300); await shot(alice, "6-phone");
await alice.evaluate(() => hiveCalls.leaveCall()); await bob.evaluate(() => hiveCalls.leaveCall());
check("the DM keeps a line about the call, one", await until(bob, () => document.querySelectorAll("#log .call-rec").length === 1 && /^Call, /.test(document.querySelector("#log .call-rec").textContent)), await bob.evaluate(() => document.getElementById("log").innerText.slice(-300)));
await alice.setViewportSize({ width: 1280, height: 800 });
await alice.evaluate(() => { const s = hiveGov.S.servers.get(hiveGov.S.current); return hiveCalls.joinCall(s, s.current); }); await inCall("alice"); await alice.waitForTimeout(3500);
await alice.evaluate(() => hiveCalls.leaveCall());
check("a missed call says so, with a button to call back", await until(bob, () => !!document.querySelector("#log .call-rec.missed .call-back")), await bob.evaluate(() => document.getElementById("log").innerText.slice(-300)));
await bob.waitForTimeout(400); await shot(bob, "9-missed");
check("hung up: nothing left on the page", await until(bob, () => !document.querySelector("#callBar, #callStrip, #callRing, #callAudio audio")), "");
}

clearTimeout(watchdog);
await browser.close(); front.close(); front.closeAllConnections(); tickets.close(); lk.kill();
const errs = realErrors(errors);
if (errs.length) { bad++; console.log("page errors:", errs.slice(0, 10)); }
console.log(bad ? `${bad} failed` : "all good");
process.exit(bad ? 1 : 0);

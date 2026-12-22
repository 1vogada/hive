// Voice transcripts tests (voice:transcribe, voice:attach). Demo mode only, never shipped.
// Open a demo tab with a server and a channel you can post in, then in the console:
//   const t = await import("./plugins/tests/voicetx.js"); await t.runVoiceTx();
// The browser pane / a test profile has no on-device speech pack, so this replaces, for this tab only:
//   - navigator.mediaDevices.getUserMedia: a generated tone (oscillator → MediaStreamDestination). It is never connected
//     to the speakers, so nothing is heard.
//   - window.SpeechRecognition: a fake on-device recognizer that checks what Hive asks of it (processLocally, a live
//     track) and "hears" fixed words while the track it was given is live.
// What it can't test: a real recognizer (Chrome's on-device speech packs), real accuracy, real install(). Reload the
// tab afterwards to get the real objects back.
// Messages it sends go to the open channel of the demo tab (localStorage only).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runVoiceTx({ log = true } = {}) {
  const H = window.hivePlugins, V = window.hiveVoiceTx;
  if (!H || !V) throw new Error("not a demo tab (no window.hivePlugins / hiveVoiceTx)");
  if (!document.getElementById("voiceBtn")) throw new Error("open a channel you can post in first");
  const rows = [];
  const ck = (name, ok, detail = "") => rows.push({ name, ok: !!ok, detail: String(detail) });
  const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await wait(100); } return false; };

  // ---- the fakes (see the top)
  const srLog = [];
  const fake = { avail: "available", words: "hello from the test recognizer", ignoreTrack: false, heard: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain(), d = ctx.createMediaStreamDestination();
    g.gain.value = 0.3; o.frequency.value = 220; o.connect(g); g.connect(d); o.start(); await ctx.resume(); // (never ctx.destination)
    return d.stream;
  };
  class FakeSR {
    static async available(o) { srLog.push(["available", o && o.processLocally]); return fake.avail; }
    static async install(o) { srLog.push(["install", JSON.stringify(o)]); fake.avail = "available"; return true; }
    start(track) {
      if (!fake.ignoreTrack && (!track || track.readyState !== "live")) throw new DOMException("not live", "InvalidStateError");
      srLog.push(["start", this.processLocally === true, this.lang, !!track]);
      if (fake.ignoreTrack) return; // (an old browser: would listen to the microphone)
      const words = fake.words.split(" "); let n = 0;
      const alt = (t, f) => { const a = [{ transcript: t }]; a.isFinal = f; return a; };
      this._t = setInterval(() => {
        if (track.readyState !== "live" || n >= words.length) return;
        n++;
        if (n === words.length) fake.heard++;
        this.onresult && this.onresult({ resultIndex: 0, results: [alt(words.slice(0, n).join(" "), n === words.length)] });
      }, 120);
    }
    stop() { srLog.push(["stop"]); clearInterval(this._t); setTimeout(() => this.onend && this.onend(), 30); }
    abort() { srLog.push(["abort"]); clearInterval(this._t); setTimeout(() => this.onend && this.onend(), 10); }
  }
  FakeSR.prototype.processLocally = false;
  const realSR = window.SpeechRecognition;
  const reset = () => { V.VTX.track = null; V.VTX.avail.clear(); V.vtxMem.clear(); V.vtxOpen.clear(); };

  const ID = "voicetx-test";
  const code = await (await fetch(new URL("perm.js", import.meta.url), { cache: "no-store" })).text(); // the permission probe
  const reps = [], prevLog = H.PL.testLog;
  H.PL.testLog = (key, text) => {
    if (prevLog) prevLog(key, text);
    const m = /^Q\|([^|]*)\|([^|]*)\|(.*)$/s.exec(text);
    if (m) { let v = null; try { v = JSON.parse(m[3]); } catch {} reps.push({ key, tag: m[2], v }); }
  };
  let n = 0;
  const call = async (m, a) => {
    const tag = "v" + ++n, r = H.PL.run.get(ID), fr = r && [...r.frames].find((f) => f.surface === "background" && f.port);
    if (!fr) return { none: true };
    fr.port.postMessage({ ev: "post", d: { from: "test", data: { probe: true, tag, what: "call", m, a } } });
    await until(() => reps.some((x) => x.key === ID && x.tag === tag));
    return (reps.find((x) => x.key === ID && x.tag === tag) || {}).v || { timeout: true };
  };
  const lastVtx = () => { const a = [...document.querySelectorAll(".vtx")]; return a[a.length - 1]; };
  const record = async (ms = 1500) => {
    document.getElementById("voiceBtn").click();
    await until(() => document.querySelector(".voice-stop"), 4000);
    const h = fake.heard;
    await wait(ms);
    await until(() => fake.heard > h, 8000); // (a hidden tab's timers are slow: until every word came)
    document.querySelector(".voice-stop").click();
    await until(() => document.querySelector(".voice-send"), 8000);
  };
  const others = H.plReg().list["voice-transcripts"]; // the store's copy, if installed: off during the test
  if (others && H.PL.run.has("voice-transcripts")) H.plStop("voice-transcripts");

  try {
    // 1. the voice field: tx checked like the rest
    const w = [1, 2, 3];
    const cv = (tx) => V.cleanVoice({ d: 2, w, tx }, "audio/webm");
    ck("cleanVoice keeps a text tx (trimmed, control and direction characters out)", cv("  hi‮ there\u0007 ").tx === "hi there", JSON.stringify(cv("  hi‮ there\u0007 ")));
    ck("cleanVoice drops a tx that isn't text, or is empty", !("tx" in cv(5)) && !("tx" in cv({ a: 1 })) && !("tx" in cv("   ")), "");
    ck("cleanVoice cuts tx at 4,000 characters", cv("x".repeat(5000)).tx.length === 4000, "");
    ck("server plugins never get voice:transcribe / voice:attach", V.userOnly.has("voice:transcribe") && V.userOnly.has("voice:attach"), "");

    // 2. the engine checks
    window.SpeechRecognition = undefined; reset();
    ck("no SpeechRecognition: no engine", !V.vtxSR() && V.vtxTrackOk() === false, "");
    window.SpeechRecognition = class { static async available() { return "available"; } start() {} }; reset();
    ck("a recognizer without processLocally (online only): no engine", !V.vtxSR(), "");
    window.SpeechRecognition = FakeSR; fake.ignoreTrack = true; reset(); srLog.length = 0;
    ck("a recognizer that ignores the track it is given: no engine (and it is stopped at once)", V.vtxTrackOk() === false && srLog.some((x) => x[0] === "abort"), JSON.stringify(srLog));
    fake.ignoreTrack = false; reset(); srLog.length = 0;
    ck("on-device recognizer that takes a track: engine", V.vtxTrackOk() === true, JSON.stringify(srLog));

    // 3. the plugin: required voice:transcribe, optional voice:attach (Allowed here), the RPC
    await H.testInstall({ id: ID, name: "Voice test", version: "1.0.0", api: 1, entry: "plugin.js", permissions: ["voice:transcribe", "storage"], optionalPermissions: ["voice:attach"] },
      code, ["voice:transcribe", "storage", "voice:attach"], { states: { "voice:attach": "allow" } });
    await until(() => reps.some((x) => x.key === ID && x.tag === "ready"));
    const st = await call("voice.status", {});
    ck("voice.status: on-device engine, pack, language, both permissions (no text in it)", st.ok && st.v.engine === "on-device" && st.v.pack === "available" && st.v.transcribe && st.v.attach && !("text" in st.v), JSON.stringify(st));
    const bad = await call("voice.setup", { lang: "en US<script>" });
    ck("voice.setup refuses a language that isn't a tag", !bad.ok && bad.code === "bad_args", JSON.stringify(bad));
    const nl = await call("voice.setup", { lang: "nl-NL" });
    ck("voice.setup sets the language Hive listens for", nl.ok && nl.v.lang === "nl-NL", JSON.stringify(nl));
    const ins = await call("voice.install", {});
    ck("voice.install only right after a click in the plugin's own things", !ins.ok && ins.code === "needs_click", JSON.stringify(ins));
    await call("voice.setup", { lang: "en-US" });

    // 4. sender: a transcript while recording, shown before sending, correctable, sent with the voice message
    srLog.length = 0;
    await record(1500);
    const ta = document.querySelector(".voice-tx-in");
    ck("recording with voice:attach: the recognizer ran on the device, on the recording's track", srLog.some((x) => x[0] === "start" && x[1] === true && x[3] === true) && !srLog.some((x) => x[0] === "start" && x[1] !== true), JSON.stringify(srLog));
    ck("the preview shows the transcript above the message box", !!ta && ta.value === fake.words, ta && ta.value);
    ta.value = "Hello, corrected by the sender.";
    document.querySelector(".voice-send").click();
    await until(() => lastVtx() && lastVtx().textContent.includes("Transcript") && !document.querySelector(".voice-tx-edit"), 6000);
    const sent = lastVtx();
    ck("the sent voice message has a collapsed Transcript button", sent && sent.querySelector(".vtx-btn[aria-expanded=false]"), sent && sent.innerHTML.slice(0, 200));
    sent.querySelector(".vtx-btn").click();
    await wait(100);
    ck("unfolded: the corrected text and who wrote it", lastVtx().textContent.includes("Hello, corrected by the sender.") && lastVtx().textContent.includes("sender's device"), lastVtx().textContent);

    // 5. removed in the preview: none is sent
    await record(1000);
    document.querySelector(".voice-tx-x").click();
    await wait(50);
    ck("× in the preview: no transcript will be sent", (document.querySelector(".voice-tx-edit") || {}).textContent.includes("No transcript will be sent"), "");
    document.querySelector(".voice-send").click();
    await until(() => !document.querySelector(".voice-tx-edit") && lastVtx() && lastVtx() !== sent, 6000);
    const plain = lastVtx();
    ck("…and that message has the Transcribe button instead", plain && plain.querySelector(".vtx-btn") && !plain.querySelector(".vtx-btn[aria-expanded]"), plain && plain.textContent);

    // 6. receiver: Transcript on a voice message without one: decrypted, played silently into the recognizer
    srLog.length = 0;
    const storeBefore = JSON.stringify(localStorage).length;
    plain.querySelector(".vtx-btn").click();
    const ran = await until(() => lastVtx().textContent.includes("Transcribing on this device"), 4000);
    ck("Transcript: shows progress while it listens", ran, lastVtx().textContent);
    ck("…the privacy dot names the plugin", await until(() => (document.getElementById("plPrivacyBtn") || {}).textContent === "Voice test", 2000), (document.getElementById("plPrivacyBtn") || {}).textContent);
    await until(() => [...V.vtxMem.values()].some((m) => m.st === "done"), 15000);
    ck("…the text it heard, made on this device", lastVtx().textContent.includes(fake.words) && lastVtx().textContent.includes("Written on this device"), lastVtx().textContent);
    ck("…with processLocally and a live track", srLog.some((x) => x[0] === "start" && x[1] === true && x[3]) && !srLog.some((x) => x[0] === "start" && !x[1]), JSON.stringify(srLog));
    ck("…kept in memory only (nothing new in this browser's storage holds it)", !JSON.stringify(localStorage).includes(fake.words), JSON.stringify(localStorage).length - storeBefore);

    // 7. what it says when it can't
    const again = async () => { reset(); V.vtxSoon(); await wait(120); lastVtx().querySelector(".vtx-btn").click(); };
    fake.avail = "unavailable"; await again(); await wait(300);
    ck("no speech pack for the language: says so", lastVtx().textContent.includes("no on-device speech pack"), lastVtx().textContent);
    fake.avail = "downloadable"; srLog.length = 0; await again();
    const asks = () => { const d = document.getElementById("dlgConfirm"); return !!d && d.open; };
    await until(asks, 2000);
    ck("pack not downloaded yet: Hive asks before the browser downloads it", asks() && document.getElementById("dlgConfirmTitle").textContent.includes("speech pack"), document.getElementById("dlgConfirmTitle").textContent);
    document.getElementById("dlgConfirmCancel").click();
    await wait(300);
    ck("…Cancel: nothing installed", !srLog.some((x) => x[0] === "install"), JSON.stringify(srLog));
    fake.avail = "downloadable"; await again();
    await until(asks, 2000);
    document.getElementById("dlgConfirmOk").click();
    await until(() => [...V.vtxMem.values()].some((m) => m.st === "done"), 15000);
    ck("…Download: the browser's install(), then the transcript", srLog.some((x) => x[0] === "install") && lastVtx().textContent.includes(fake.words), lastVtx().textContent);
    window.SpeechRecognition = undefined; await again(); await wait(300);
    ck("a browser that can't: says which can (and that Hive never uses the online kind)", lastVtx().textContent.includes("Chrome 139"), lastVtx().textContent);
    window.SpeechRecognition = FakeSR;

    // 8. turned off: the button goes, a sent transcript stays
    H.testRemove(ID);
    await wait(150);
    ck("plugin off: no Transcribe button", lastVtx().hidden === true, lastVtx().outerHTML.slice(0, 120));
    ck("plugin off: a transcript sent with a message still shows", !sent.isConnected || sent.textContent.includes("Transcript") || [...document.querySelectorAll(".vtx")].some((e) => e.textContent.includes("Transcript") && !e.hidden), "");
  } catch (e) {
    ck("no exception", false, e && e.stack);
  } finally {
    H.testRemove(ID);
    H.PL.testLog = prevLog;
    window.SpeechRecognition = realSR;
    reset();
    if (others && others.on) H.plStart("voice-transcripts");
  }
  const failed = rows.filter((r) => !r.ok).length;
  if (log) console.table(rows);
  return { passed: rows.length - failed, failed, rows };
}

import { toast } from "../core/helpers.js";
import { fmBtn, fmGroup, fmLive, fmNote, fmRow, fmSelect, fmSlider, fmSwitch } from "../kit/form.js";
import { callsUrl } from "./core.js";
import { callPrefs, canCall, saveCallPrefs, setDevice, setPtt } from "./room.js";
import { sbStop } from "./board.js";

// ---------- calls: Settings → Voice & Video ----------
const KEY_NAMES = { Space: "Space", ControlLeft: "Left Ctrl", ControlRight: "Right Ctrl", AltLeft: "Left Alt", AltRight: "Right Alt", ShiftLeft: "Left Shift", ShiftRight: "Right Shift" };
const pttKeyName = (e) => KEY_NAMES[e.code] || (e.key.length === 1 ? e.key.toUpperCase() : e.key === "Dead" || e.key === "Unidentified" ? e.code : e.key);
// a button that waits for the key to hold while talking
function pttKey() {
  const b = fmBtn({ label: callPrefs.pk.name, run: () => {
    b.textContent = "Press a key…";
    const stop = () => { removeEventListener("keydown", got, true); b.removeEventListener("blur", stop); b.textContent = callPrefs.pk.name; };
    const got = (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code && e.code !== "Escape") setPtt({ pk: { code: e.code, name: pttKeyName(e) } });
      stop();
    };
    addEventListener("keydown", got, true); b.addEventListener("blur", stop); b.focus();
  } });
  return b;
}
let devices = []; // what the browser said last (so the page stands still when it opens again)
export function usCalls(el) {
  let redraw = () => {};
  const load = async () => { try { devices = await navigator.mediaDevices.enumerateDevices(); } catch {} redraw(); };
  const pick = (title, icon, kind, pref) => {
    const all = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"), v = callPrefs[pref] || "";
    return fmSelect({ title, icon, value: v, set: (id) => setDevice(pref, id),
      options: [["", "The system's choice"], ...all.map((d, i) => [d.deviceId, d.label || `${title} ${i + 1}`]), ...(v && !all.some((d) => d.deviceId === v) ? [[v, "Not plugged in now"]] : [])] });
  };
  el.append(
    !callsUrl() ? fmNote({ icon: "phone-off", title: "No calls here", text: "This Hive has no call server, so there are no voice or video calls (docs/calls.md)." })
      : !canCall() ? fmNote({ tone: "warn", title: "This browser can't encrypt calls", text: "So Hive won't start one here. A current Chrome, Edge, Firefox or Safari can." }) : "",
    fmLive((again) => { redraw = again; return fmGroup({ title: "Devices" },
      pick("Microphone", "mic", "audioinput", "mic"), pick("Camera", "camera", "videoinput", "cam"), "setSinkId" in HTMLMediaElement.prototype && pick("Speakers", "headphones", "audiooutput", "out"),
      !devices.some((d) => d.label) && fmRow({ title: "Show device names", icon: "info", desc: "The browser tells their names once Hive may use the microphone. Nothing is recorded.", ctl: fmBtn({ label: "Allow", small: true, fb: { busy: "Asking…", done: "Allowed" }, run: async () => {
        try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); load(); }
        catch { toast("The browser said no. Allow it in the address bar."); return false; }
      } }) })); }),
    fmLive((again) => fmGroup({ title: "Calls" },
      fmSwitch({ title: "Push to talk", desc: "Your microphone is only on while you hold a key, or the button in the call.", on: callPrefs.ptt, set: (on) => { setPtt({ ptt: on }); again(); },
        sub: callPrefs.ptt ? [fmRow({ title: "Push to talk key", desc: "Works while a Hive window is in front. A key that writes something, like a letter, doesn't count while you type.", ctl: pttKey() })] : [] }),
      fmSwitch({ title: "Noise suppression", desc: "The browser takes out steady noise, like a fan. From the next time you join.", on: callPrefs.ns !== false, set: (on) => { saveCallPrefs({ ns: on }); } }),
      fmSwitch({ title: "Ring when someone calls", desc: "In direct messages and groups. Never in do not disturb, or for a muted conversation.", on: callPrefs.ring !== false, set: (on) => { saveCallPrefs({ ring: on }); } }),
      fmSwitch({ title: "Soundboard", desc: "Hear the sounds people play in a call. Turned off, only you don't hear them.", on: callPrefs.sb !== false, set: (on) => { saveCallPrefs({ sb: on }); if (!on) sbStop(); again(); },
        sub: callPrefs.sb !== false ? [fmSlider({ title: "Soundboard volume", desc: "On top of a person's own volume in the call.", min: 10, max: 100, step: 10, unit: "%", def: 60, value: Number.isFinite(callPrefs.sbVol) ? callPrefs.sbVol : 60, set: (v) => { saveCallPrefs({ sbVol: v }); } })] : [] }))),
    fmGroup({ title: "Privacy" }, fmRow({ icon: "lock", title: "Every call is end-to-end encrypted, always", desc: "The keys are made on your devices for that one call and never go to the call server.",
      more: "The server passes sound and video on without being able to hear or see them. It does see your internet address, when you're in a call and how much data that is." })));
  load();
}

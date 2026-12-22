import { toast } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { usBtn, usH, usId, usP, usRow, usSelect, usSwitch } from "../settings/page.js";
import { callsUrl } from "./core.js";
import { callPrefs, canCall, saveCallPrefs, setDevice, setPtt } from "./room.js";
import { sbStop } from "./board.js";

// ---------- calls: Settings → Voice & Video ----------
const KEY_NAMES = { Space: "Space", ControlLeft: "Left Ctrl", ControlRight: "Right Ctrl", AltLeft: "Left Alt", AltRight: "Right Alt", ShiftLeft: "Left Shift", ShiftRight: "Right Shift" };
const pttKeyName = (e) => KEY_NAMES[e.code] || (e.key.length === 1 ? e.key.toUpperCase() : e.key === "Dead" || e.key === "Unidentified" ? e.code : e.key);
export function usCalls(el) {
  if (!callsUrl()) { el.append(usP("This Hive has no call server, so there are no voice or video calls (docs/calls.md).")); return; }
  if (!canCall()) el.append(usP("This browser can't encrypt calls, so Hive won't start one here. A current Chrome, Edge, Firefox or Safari can."));
  el.append(usH("Devices"));
  const box = mkEl("div", {});
  el.append(box);
  const draw = async () => {
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
    const named = list.some((d) => d.label);
    const pick = (title, desc, kind, pref) => {
      const id = usId(), all = list.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications");
      const opts = [["", "The system's choice"], ...all.map((d, i) => [d.deviceId, d.label || `${title} ${i + 1}`])];
      if (callPrefs[pref] && !all.some((d) => d.deviceId === callPrefs[pref])) opts.push([callPrefs[pref], "Not plugged in now"]);
      return usRow({ title, desc, id, ctl: usSelect(id, opts, callPrefs[pref] || "", (v) => setDevice(pref, v)) });
    };
    box.replaceChildren(pick("Microphone", "", "audioinput", "mic"), pick("Camera", "", "videoinput", "cam"));
    if ("setSinkId" in HTMLMediaElement.prototype) box.append(pick("Speakers", "", "audiooutput", "out"));
    if (!named) box.append(usRow({ title: "Show device names", desc: "The browser tells their names once Hive may use the microphone. Nothing is recorded.", ctl: usBtn("Allow", async () => {
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); draw(); }
      catch { toast("The browser said no. Allow it in the address bar."); }
    }) }));
  };
  draw();
  const ns = usId(), ring = usId(), ptt = usId();
  const key = usBtn(callPrefs.pk.name, () => {
    key.textContent = "Press a key…";
    const got = (e) => {
      e.preventDefault(); e.stopImmediatePropagation(); stop();
      if (e.code && e.code !== "Escape") setPtt({ pk: { code: e.code, name: pttKeyName(e) } });
      key.textContent = callPrefs.pk.name;
    };
    const lost = () => { stop(); key.textContent = callPrefs.pk.name; };
    const stop = () => { removeEventListener("keydown", got, true); key.removeEventListener("blur", lost); };
    addEventListener("keydown", got, true); key.addEventListener("blur", lost); key.focus();
  });
  const keyRow = usRow({ title: "Push to talk key", desc: "Works while a Hive window is in front. A key that writes something, like a letter, doesn't count while you type.", ctl: key });
  keyRow.hidden = !callPrefs.ptt;
  const sb = usId(), sbv = usId(), volRow = usRow({ title: "Soundboard volume", desc: "On top of a person's own volume in the call.", id: sbv, ctl: usSelect(sbv, [100, 80, 60, 40, 20].map((n) => [String(n), n + "%"]), String(callPrefs.sbVol || 60), (x) => saveCallPrefs({ sbVol: Number(x) })) });
  volRow.hidden = callPrefs.sb === false;
  el.append(usH("Calls"),
    usRow({ title: "Push to talk", desc: "Your microphone is only on while you hold a key, or the button in the call.", id: ptt, ctl: usSwitch(ptt, callPrefs.ptt, (on) => { setPtt({ ptt: on }); keyRow.hidden = !on; }) }),
    keyRow,
    usRow({ title: "Noise suppression", desc: "The browser takes out steady noise, like a fan. From the next time you join.", id: ns, ctl: usSwitch(ns, callPrefs.ns !== false, (on) => saveCallPrefs({ ns: on })) }),
    usRow({ title: "Ring when someone calls", desc: "In direct messages and groups. Never in do not disturb, or for a muted conversation.", id: ring, ctl: usSwitch(ring, callPrefs.ring !== false, (on) => saveCallPrefs({ ring: on })) }),
    usRow({ title: "Soundboard", desc: "Hear the sounds people play in a call. Turned off, only you don't hear them.", id: sb, ctl: usSwitch(sb, callPrefs.sb !== false, (on) => { saveCallPrefs({ sb: on }); if (!on) sbStop(); volRow.hidden = !on; }) }),
    volRow,
    usH("Privacy"),
    usP("Every call is end-to-end encrypted, always. The keys are made on your devices for that one call and never go to the call server. The server passes sound and video on without being able to hear or see them. It does see your internet address, when you're in a call and how much data that is."));
}

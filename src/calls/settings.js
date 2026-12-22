import { toast } from "../core/helpers.js";
import { mkEl } from "../server/settings-dialog.js";
import { usBtn, usH, usId, usP, usRow, usSelect, usSwitch } from "../settings/page.js";
import { callsUrl } from "./core.js";
import { callPrefs, canCall, saveCallPrefs, setDevice } from "./room.js";

// ---------- calls: Settings → Voice & Video ----------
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
  const ns = usId(), ring = usId();
  el.append(usH("Calls"),
    usRow({ title: "Noise suppression", desc: "The browser takes out steady noise, like a fan. From the next time you join.", id: ns, ctl: usSwitch(ns, callPrefs.ns !== false, (on) => saveCallPrefs({ ns: on })) }),
    usRow({ title: "Ring when someone calls", desc: "In direct messages and groups. Never in do not disturb, or for a muted conversation.", id: ring, ctl: usSwitch(ring, callPrefs.ring !== false, (on) => saveCallPrefs({ ring: on })) }),
    usH("Privacy"),
    usP("Every call is end-to-end encrypted, always. The keys are made on your devices for that one call and never go to the call server. The server passes sound and video on without being able to hear or see them. It does see your internet address, when you're in a call and how much data that is."));
}

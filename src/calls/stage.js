import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { isStageChan } from "../channels/forums.js";
import { dispName } from "../people/profiles.js";
import { CALL, callHost, callSpeaks, callTrack, KEY_RING, rotateSoon } from "./core.js";
import { stageOff } from "./room.js";
import { callsDrawn } from "./view.js";

// ---------- calls: stage channels ----------
// A voice channel where a few people speak and the rest listen. Whoever has Manage channels is a host and always speaks;
// others speak once a host lets them: {k:"channel-settings", id, spk: {uid, on}} in the signed settings log, so everyone's
// app has the same list (core.js callSpeaks). A listener's app never opens the microphone. And nobody depends on that: only
// speakers' keys are accepted, so what anyone else would send stays noise to everyone.
// A listener raises a hand (`h` in the presence, see callPresence); hosts see it and answer with "Let them speak".
export const SPK_MAX = 25;
export const stageHand = () => { const c = CALL.me; if (!c || c.speaks) return; c.hand = !c.hand; callTrack(c.s); callsDrawn(c.s); };

// every 2 s in a call (callCheck): did the list change since?
export async function stageCheck(c) {
  if (!isStageChan(c.s, c.ch) && c.speaks) return;
  for (const p of c.peers.values()) {
    if (callSpeaks(c.s, p.uid, c.ch) || !c.keyed.delete(p.id)) continue;
    for (let i = 0; i < KEY_RING; i++) await c.setKey(p.id, crypto.getRandomValues(new Uint8Array(32)), i); // off the stage: their key opens nothing anymore
  }
  const now = callSpeaks(c.s, c.s.me, c.ch);
  if (CALL.me !== c || now === c.speaks) return;
  c.speaks = now; c.hand = false;
  if (now) { rotateSoon(c, 0); toast("You can speak now: turn your microphone on"); }
  else { await stageOff(c); toast("You're in the audience now"); }
  callTrack(c.s); callsDrawn(c.s);
}
const stageLet = (s, ch, uid, on) => withFeedback(null, () => sendGov(s, { k: "channel-settings", id: ch, spk: { uid, on } }), { done: on ? "They can speak now" : "Moved to the audience", fail: "Not changed" });
// a host's line in the menu of someone in the call
menuAdd("member", "main", { id: "speak", name: "Let them speak (stage)", short: "Speak", icon: "mic", at: 6, make: ({ caller }) => {
  const c = CALL.me;
  if (!caller || !c || !isStageChan(c.s, c.ch) || !callHost(c.s, c.s.me, c.ch) || callHost(c.s, caller.uid, c.ch)) return null;
  const on = callSpeaks(c.s, caller.uid, c.ch);
  return { label: on ? "Move to the audience" : "Let them speak", icon: on ? "mic-off" : "mic", run: () => stageLet(c.s, c.ch, caller.uid, !on) };
} });

// --- the audience, under the speakers: raised hands first
export function stageCrowd(panel, s, ch, people, menu) {
  let el = panel.querySelector(".call-crowd");
  const list = isStageChan(s, ch) ? people.filter((p) => !callSpeaks(s, p.uid, ch)).sort((a, b) => b.h - a.h) : [];
  if (!list.length) { if (el) el.remove(); return; }
  if (!el) { el = mkEl("div", { class: "call-crowd" }); panel.querySelector(".call-tiles").after(el); }
  const host = callHost(s, s.me, ch), shown = list.slice(0, 40), sig = JSON.stringify([s.id, ch, host, list.length, shown.map((p) => [p.id, p.h, dispName(s, p.uid, p.n)])]);
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.replaceChildren(mkEl("span", { class: "call-note", text: list.length + " listening" }), ...shown.map((p) => {
    const n = dispName(s, p.uid, p.n);
    const x = mkEl("span", { class: "call-fan" + (p.h ? " hand" : ""), "data-id": p.id, title: p.h ? n + " wants to speak" : n }, memberAvatar(n, p.uid, "avatar xs", s), mkEl("span", { class: "name", text: n }),
      p.h ? icon("hand") : null,
      p.h && host ? mkEl("button", { type: "button", class: "primary", text: "Let them speak", onclick: () => stageLet(s, ch, p.uid, true) }) : null);
    x.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); menu(p, { x: e.clientX, y: e.clientY }); };
    return x;
  }), ...(list.length > shown.length ? [mkEl("span", { class: "muted small", text: "and " + (list.length - shown.length) + " more" })] : []));
}

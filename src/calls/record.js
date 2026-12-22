import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { composerBlock } from "../server/legacy-claim.js";
import { mkEl } from "../server/settings-dialog.js";
import { sendOptimistic } from "../chat/delivery.js";
import { DIS } from "../features/disappearing.js";
import { callsUrl } from "./core.js";
import { joinCall } from "./room.js";

// ---------- calls: what a DM keeps of a call ----------
// When whoever started a call in a DM or group leaves it, their Hive posts one message:
//   {k:"msg", t:"📞 Missed call", cr:{d:0}}   or   {k:"msg", t:"📞 Call, 12 min", cr:{d:720}}
// d: seconds with someone else in it, 0: nobody answered. An ordinary message, so it is encrypted and signed, waits for
// people who were offline and makes the usual badge and notification. t is what older apps and the MCP show.
const CR_MAX = 7 * 86400;
export const cleanCr = (x) => (x && typeof x === "object" && Number.isInteger(x.d) && x.d >= 0 && x.d <= CR_MAX ? { d: x.d } : null);
export const crOf = (m) => m.cr || (m.local && m.send && cleanCr(m.send.payload.cr)) || null;
const crTime = (d) => (d < 60 ? "under a minute" : d < 3600 ? Math.round(d / 60) + " min" : Math.floor(d / 3600) + " h " + Math.round((d % 3600) / 60) + " min");
export function crSend(c) {
  const { s, ch } = c, chan = s.channels.get(ch);
  if (!s.dm || !c.started || !S.servers.has(s.id) || !chan || composerBlock(s, chan)) return;
  const d = c.met ? Math.min(CR_MAX, Math.max(1, Math.round((c.lastMet - c.met) / 1000))) : 0;
  if (!d && Date.now() - c.since < 3000) return; // pressed by accident
  const next = DIS.next.main;
  DIS.next.main = 0; // (the message box's own ⏱ is for the message being written there)
  try { sendOptimistic(s, { chId: ch }, { k: "msg", t: d ? "📞 Call, " + crTime(d) : "📞 Missed call", cr: { d } }); } finally { DIS.next.main = next; }
}
// instead of the message's text (render/message.js)
export function crCard(s, m, cr) {
  const mine = m.s === s.me, missed = !cr.d;
  return mkEl("span", { class: "call-rec" + (missed && !mine ? " missed" : "") }, icon(missed ? "phone-off" : "phone"),
    mkEl("span", { text: missed ? (mine ? "Nobody answered" : "Missed call") : "Call, " + crTime(cr.d) }),
    missed && !mine && callsUrl() && mkEl("button", { type: "button", class: "call-back", text: "Call back", onclick: () => { if (s.channels.has(m.vch || s.current)) joinCall(s, s.current); } }));
}

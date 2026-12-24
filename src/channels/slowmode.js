import { SLOW_STEPS } from "../shared/gov-rules.js";
import { slowFor, slowSoon } from "../shared/rows.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { menuAdd } from "../kit/menu-parts.js";
import { authAt } from "../server/governance.js";
import { fmtSlow } from "../server/legacy-claim.js";

// --- slowmode (the rules: src/shared/rows.js)
// a message (row) that came sooner after the same sender's previous one in this box than the slowmode
// as of that row allows (row times): every app drops it. thread: the channel's thread slowmode
export const slowDrop = (s, box, row, uid, chId, thread) => slowSoon(authAt(s, Number(row.id), Date.parse(row.created_at) || Date.now()), box.rows, String(row.id), Date.parse(row.created_at), uid, chId, thread);
// how long I still have to wait in channel chId, or in its thread t: 0 when I may write there now. It counts from my last message there, also one
// that is on its way or waits, but not from one that couldn't go out or that I called off
export const lastSent = new Map(); // a channel's or a thread's id → when something of mine went out there last (this tab), also what doesn't show there: a scheduled one
export function slowLeft(s, chId, t = null) {
  const sl = slowFor(s.g, s.me, t ? t.chId : chId, !!t), box = t ? t.box : s.msgs.get(chId);
  if (!sl) return 0;
  let last = lastSent.get(t ? t.id : chId) || 0;
  const m = box && box.rows.findLast((r) => r.s === s.me && !r.local);
  if (m) last = Math.max(last, Date.parse(m.at) - CLOCK.off);
  if (box && box.local) for (const x of box.local.values()) if (x.state !== "failed") last = Math.max(last, Date.parse(x.at));
  return Math.max(0, last + sl * 1000 - Date.now());
}
// in the channel's menu
menuAdd("channel", "edit", { id: "slow", name: "Slowmode", icon: "slow", at: 60, make: ({ s, chId, x, mc }) => mc && s.g.secured && { value: x.slow ? fmtSlow(x.slow) : "Off", sub: () => SLOW_STEPS.map((v) => ({
  label: v ? "One message every " + fmtSlow(v) : "Off", picked: (x.slow || 0) === v,
  run: () => ((x.slow || 0) === v ? null : withFeedback(null, () => sendGov(s, { k: "channel-settings", id: chId, slow: v }), { done: v ? `Slowmode: one message every ${fmtSlow(v)}` : "Slowmode is off", fail: "Slowmode not changed" })) })) } });

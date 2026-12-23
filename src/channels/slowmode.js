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
// the thread composer's wait (like slowLeft)
export const lastSentThread = new Map(); // thread id -> when I last sent there (this tab)
export function threadSlowLeft(s, t) {
  const sl = slowFor(s.g, s.me, t.chId, true);
  if (!sl) return 0;
  let last = lastSentThread.get(t.id) || 0;
  const r = t.box.rows;
  for (let i = r.length - 1; i >= 0; i--) if (r[i].s === s.me) { last = Math.max(last, r[i].local ? Date.parse(r[i].at) : Date.parse(r[i].at) - CLOCK.off); break; }
  return Math.max(0, last + sl * 1000 - Date.now());
}
// in the channel's menu
menuAdd("channel", "edit", { id: "slow", name: "Slowmode", icon: "slow", at: 60, make: ({ s, chId, x, mc }) => mc && s.g.secured && { value: x.slow ? fmtSlow(x.slow) : "Off", sub: () => SLOW_STEPS.map((v) => ({
  label: v ? "One message every " + fmtSlow(v) : "Off", picked: (x.slow || 0) === v,
  run: () => ((x.slow || 0) === v ? null : withFeedback(null, () => sendGov(s, { k: "channel-settings", id: chId, slow: v }), { done: v ? `Slowmode: one message every ${fmtSlow(v)}` : "Slowmode is off", fail: "Slowmode not changed" })) })) } });

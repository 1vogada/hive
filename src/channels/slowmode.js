import { P, permsIn } from "../shared/governance.js";
import { chanOf, PANIC_SLOW, panicFree, SLOW_STEPS } from "../shared/gov-rules.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { menuAdd } from "../kit/menu-parts.js";
import { authAt } from "../server/governance.js";
import { fmtSlow } from "../server/legacy-claim.js";

// --- slowmode: who's exempt, threads, and the receivers' side
// exempt: no owner yet, the owner, Manage messages or Manage channels there, or one of the channel's exempt roles
export function slowExemptAt(a, uid, chId) {
  if (!a.secured || uid === a.owner) return true;
  if (permsIn(a, uid, chId) & (P.MANAGE_MESSAGES | P.MANAGE_CHANNELS)) return true;
  const c = chanOf(a, chId), sx = c && c.sx;
  return !!(sx && sx.length && (a.memberRoles.get(uid) || []).some((r) => sx.includes(r)));
}
// the seconds between two of uid's messages there, 0: no slowmode for them. thread: the channel's thread slowmode. The
// panic button is a slowmode everywhere, and an exempt role doesn't help against that one
export function slowFor(a, uid, chId, thread) {
  if (!a || !a.secured) return 0;
  const c = chanOf(a, chId), sl = (c && (thread ? c.tslow : c.slow)) || 0;
  return Math.max(sl && !slowExemptAt(a, uid, chId) ? sl : 0, a.panic && !panicFree(a, uid, chId) ? PANIC_SLOW : 0);
}
const SLOW_GRACE = 2000; // ms: clocks and the trip to the database
// a message (row) that came sooner after the same sender's previous one in this box than the slowmode
// as of that row allows (row times): every app drops it. thread: the channel's thread slowmode
export function slowDrop(s, box, row, uid, chId, thread) {
  const sl = uid ? slowFor(authAt(s, Number(row.id), Date.parse(row.created_at) || Date.now()), uid, chId, thread) : 0;
  if (!sl) return false;
  const at = Date.parse(row.created_at);
  for (let i = box.rows.length - 1; i >= 0; i--) {
    const m = box.rows[i];
    if (m.local || m.s !== uid || m.id === String(row.id)) continue;
    const t = Date.parse(m.at);
    if (t > at) continue;
    return at - t < sl * 1000 - SLOW_GRACE;
  }
  return false;
}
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

import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { sleep } from "../protected/keys.js";
import { quietError } from "./role-picker.js";
import { obBrake } from "../chat/outbox.js";

// ---------- many settings, one after the other ----------
// A badge for 46 people is 46 events, and the database takes only so many from one network: 15 in 10 seconds and 60 a minute
// in an open server, 60 in 10 seconds and 120 a minute in a protected one (setup-hardening-2.sql (c), setup-flood-fix.sql).
// So they go out one after the other and stay a little below that (MANY: at most n in that many ms). When it is too many
// anyway (someone else on the same network, what I write meanwhile), the same one goes again after a while.
//   sendMany(s, list, send, {step, gone})   send(x) → its promise, or false: nothing has to be sent for this one any more
//       step(n, wait)  n are done; wait: the next one only goes out in that many ms    gone()  true: someone stopped it
//       → how many are done: all of them, unless it was stopped between two. What else goes wrong is thrown, e.n says how many were done
//   sendManyIn(bar, s, list, send, {say, fail, left})   the same in a window: bar (fmProgress) says how far it is ("Given to 15
//       of 46"), closing the window stops it. say: "Given to"   fail: "Not given", when not even one went through (the button's
//       own fail is "" then)   left: what else to know when it was stopped   → true: all are done, false: it was stopped
//   manySoon(wait)   the words for a wait that someone notices
const MANY = { open: [[12, 1e4], [50, 6e4]], prot: [[50, 1e4], [100, 6e4]], again: [5e3, 1e4, 15e3, 3e4, 3e4, 3e4, 6e4] };
const manySent = { open: [], prot: [] }; // when the last ones went out
const manyWait = (kind) => Math.max(0, ...MANY[kind].map(([n, ms]) => (manySent[kind].at(-n) || 0) + ms - Date.now()));
export async function sendMany(s, list, send, { step = () => {}, gone = () => false } = {}) {
  const hold = async (ms) => { if (ms > 0) step(n, ms); for (const end = Date.now() + ms; Date.now() < end && !gone();) await sleep(Math.min(250, end - Date.now())); };
  let n = 0, tries = 0;
  try {
    while (n < list.length && !gone()) {
      const kind = s.g.prot ? "prot" : "open", l = manySent[kind], wait = manyWait(kind);
      step(n, 0);
      if (wait) { await hold(wait); continue; }
      const job = send(list[n]);
      if (job) {
        try { await job; } catch (e) {
          if (!obBrake(e)) l.push(Date.now()); // (one that was refused for what it says is in the database too)
          else if (tries < MANY.again.length) { await hold(MANY.again[tries++]); continue; }
          throw e;
        }
        l.push(Date.now()); l.splice(0, l.length - 100);
      }
      n++; tries = 0;
    }
  } catch (e) { throw Object.assign(e, { n }); }
  step(n, 0);
  return n;
}
export const manySoon = (wait) => { const sec = Math.ceil(wait / 5e3) * 5; return wait > 1500 ? `. Only so many go out at a time: the next ones follow in about ${sec < 60 ? `${sec} seconds` : "a minute"}` : ""; };
export async function sendManyIn(bar, s, list, send, { say, fail, left = "" }) {
  const all = list.length, others = [...bar.parentNode.children].filter((x) => x !== bar), part = (n) => `${say.toLowerCase()} ${n} of ${all}`;
  const step = (n, wait) => {
    const soon = manySoon(wait);
    bar.hidden = all < 4 && !soon && bar.hidden;
    bar.set(n / all, `${say} ${n} of ${all}${soon}`);
  };
  for (const x of others) x.inert = true; // (who is picked now would not get it)
  try {
    const n = await sendMany(s, list, send, { step, gone: () => !bar.isConnected });
    if (n < all) toast(`Stopped: ${part(n)}${left && ". " + left}`);
    return n === all;
  } catch (e) {
    if (!e.quiet) console.error(e);
    throw Object.assign(quietError(e.n ? `Stopped: ${part(e.n)}. ${fbText(e, "")}` : fbText(e, fail)), { plain: true });
  } finally { bar.hidden = true; for (const x of others) x.inert = false; }
}

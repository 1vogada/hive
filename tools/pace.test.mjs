// node tools/pace.test.mjs: presence updates never go over Supabase's limit (src/core/pace.js), against its own rule: a
// bucket of 5 per channel that gets one back every 6 seconds, and an update too many closes the channel.
import { presencePace } from "../src/core/pace.js";
let bad = 0;
const check = (name, ok, more = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : JSON.stringify(more)); if (!ok) bad++; };

function world() {
  let now = 0, jobs = [], n = 0, tokens = 5, at = 0;
  const w = { said: [], closed: false,
    pace: null, now: () => now,
    run(ms) { const end = now + ms; for (;;) { const j = jobs.filter((x) => x.t <= end).sort((a, b) => a.t - b.t)[0]; if (!j) break; jobs = jobs.filter((x) => x !== j); now = Math.max(now, j.t); j.f(); } now = end; } };
  w.pace = presencePace((st) => {
    tokens = Math.min(5, tokens + (now - at) / 6000); at = now;
    if (tokens < 1) w.closed = true; else tokens--;
    w.said.push([now, st]);
  }, () => now, (f, ms) => { jobs.push({ id: ++n, t: now + ms, f }); return n; }, (id) => { jobs = jobs.filter((x) => x.id !== id); });
  return w;
}
let w = world();
w.pace.set("a");
check("one update goes at once", w.said.length === 1 && w.said[0][0] === 0, w.said);
w = world();
for (let i = 0; i < 40; i++) { w.pace.set("mute " + i); w.run(300); }
check("40 mutes in 12 seconds: the channel stays open", !w.closed && w.said.length <= 5, w.said);
w.run(20000);
check("the last state always gets through", w.said.at(-1)[1] === "mute 39", w.said);
w = world();
for (let i = 0; i < 10; i++) w.pace.set(i);
w.pace.set("left", true);
check("leaving a call doesn't wait behind them", w.said.at(-1)[1] === "left" && w.said.at(-1)[0] === 0 && !w.closed, w.said);
w = world();
w.pace.set("joined", true); w.pace.set(null, true);
check("nothing any more (untrack) is said too", w.said.length === 2 && w.said[1][1] === null, w.said);
w = world();
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 5000; i++) { w.pace.set(i, rnd() < 0.2); w.run(rnd() * 4000); }
check("5,000 random ones: never too many", !w.closed, w.said.length);
w = world();
for (let i = 0; i < 10; i++) w.pace.set(i);
w.pace.stop(); w.run(60000);
check("after closing nothing more goes out", w.said.length === 3, w.said);
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);

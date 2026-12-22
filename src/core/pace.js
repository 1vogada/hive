// ---------- presence, at the pace Supabase allows ----------
// Its realtime server takes 5 presence updates per channel in 30 seconds (one more every 6 s after that). The next one
// makes it CLOSE the channel, and supabase-js doesn't join a closed channel again: no live messages in that server until
// a reload. Turning the microphone on and off a few times is enough. So updates go through here: a few at once, then
// one per PACE_MS with only the newest state. now: joining or leaving a call, which may use the last ones kept for it.
const PACE_MAX = 5, PACE_KEEP = 2, PACE_MS = 6500;
export function presencePace(go, clock = Date.now, later = setTimeout, stop = clearTimeout) {
  let left = PACE_MAX, at = clock(), next = null, timer = 0;
  const run = () => {
    stop(timer); timer = 0;
    if (!next) return;
    const t = clock(), more = Math.floor((t - at) / PACE_MS);
    if (more > 0) { left = Math.min(PACE_MAX, left + more); at = left === PACE_MAX ? t : at + more * PACE_MS; }
    if (left <= (next.now ? 0 : PACE_KEEP)) { timer = later(run, Math.max(50, at + PACE_MS - t)); return; }
    if (left === PACE_MAX) at = t;
    left--;
    const { state } = next;
    next = null;
    go(state);
  };
  return {
    // state: what to say, null: nothing any more
    set(state, now = false) { next = { state, now: now || !!(next && next.now) }; run(); },
    // the channel was joined (again): it counts from the start there
    fresh() { left = PACE_MAX; at = clock(); },
    stop() { stop(timer); timer = 0; next = null; },
  };
}

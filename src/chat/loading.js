import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { heard } from "../kit/float.js";
import { lsEmpty } from "../kit/list.js";
import { boxFor, loadChannel } from "./incoming.js";
import { curThread, loadThread } from "../threads/rules.js";
import { useBox } from "./type-on.js";
import { splitView } from "../features/split.js";


// ---------- a chat's messages, read for the first time ----------
// The newest page of a channel or a thread is read once: when it is opened, or when something wants to know what is in it. box.loaded is on from when that
// begins (what comes in live meanwhile joins it), and who asks while it is on its way waits for the same one (box.loading).
// When it fails (box.failed) its log says so, with a button, instead of "This is the start". What is on screen then is read again by itself: when Hive has
// caught up (catchUp), and every now and then until it has. What is only drawn with its number of messages (a thread's bar, a post: countThread) isn't asked
// for again by drawing it: each answer draws it once more, so without a connection that would never end.
const LOAD_TRIES = [5000, 10000, 20000, 40000, 60000];
export const boxIn = (box) => box.loaded && !box.loading; // its newest page is here

// read: gets the rows in. after(was): that is over, and worked unless box.failed. was: its log had said that it couldn't be loaded
export function loadOnce(s, box, read, after) {
  if (box.loaded) return box.loading || Promise.resolve();
  const was = box.failed;
  box.loaded = true;
  box.loading = (async () => {
    try { await read(); box.failed = false; s.loadTries = 0; }
    catch (e) { console.error(e); box.loaded = false; box.failed = true; loadLater(s); }
  })().then(() => { box.loading = null; after(was); });
  return box.loading;
}
function loadLater(s) {
  if (s.loadTimer) return;
  const n = s.loadTries = (s.loadTries || 0) + 1;
  s.loadTimer = setTimeout(() => { s.loadTimer = 0; loadAgain(s); }, LOAD_TRIES[Math.min(n, LOAD_TRIES.length) - 1]);
}
// what is on screen and couldn't be loaded: once more
export function loadAgain(s) {
  if (S.servers.get(s.id) !== s || !s.ready) return;
  const main = S.current === s.id ? s.current : null, v = splitView(), beside = v && v.s === s ? v.chId : null, open = curThread();
  for (const chId of new Set([main, beside])) if (s.channels.has(chId) && boxFor(s, chId).failed) loadChannel(s, chId, true);
  for (const t of s.thr ? s.thr.byId.values() : []) if (t.box.failed && (t === open || t.chId === main || t.chId === beside)) loadThread(s, t, true);
}

// it didn't work, and somebody asked for it. shown: its log is on screen. That says so from now on; the second time only a line at the bottom tells
export function loadNo(shown, was, what) { if (shown && !was) heard(what); else toast(what); }
// what its log says then. again: loads it once more; ta: its message box
export const loadFailed = (box, again, ta, what = "messages") => lsEmpty({ icon: "alert", cls: "log-off", title: `Couldn't load the ${what}`,
  text: navigator.onLine === false ? "You're offline. They load by themselves once you're back online." : "Hive can't reach the server. It tries again by itself.",
  act: { label: "Try again", icon: "refresh", run: async () => { await again(); if (ta && !box.failed && document.activeElement === document.body) useBox(ta); } } });

// the button on top of a log, for what was written before. load: reads a page of that, and draws the log again when it is there
export function olderBtn(load, label = "Load older messages") {
  const b = mkEl("button", { type: "button", class: "older", text: label });
  b.onclick = async () => {
    const had = b === document.activeElement;
    b.disabled = true; b.textContent = "Loading…";
    await load();
    b.disabled = false; b.textContent = label; // (it is still here: that didn't work)
    if (had && document.activeElement === document.body) b.focus({ preventScroll: true });
  };
  return b;
}

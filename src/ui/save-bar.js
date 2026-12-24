import { DEMO } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fieldState } from "../kit/form.js";
import { sendMeta } from "../server/lifecycle.js";
import { quietError } from "../server/role-picker.js";
import { motion } from "./motion.js";

// ---------- the save bar: a form's commit buttons (Save, Apply, Create…) in a bar that never scrolls away ----------
// saveBar(save, {before, dirty, discard, root, track}) → <div class="row end save-bar">. It stays at the bottom of
// whatever scrolls with the content passing under it; it comes after the fields, so it's also last in the tab order.
// While there are unsaved changes it says so ("Unsaved changes", or the string dirty() returns), the save button is
// highlighted, and a Discard button shows (only when discard is given). On a settings page it isn't there at all until
// something was changed (unless it holds other buttons too), and leaving the page asks once more (saveHolds).
//   before:  other buttons, left of save (Cancel, Delete, Preview…)
//   dirty:   () => bool | string, for pages that keep a draft across redraws. Without it the bar compares the
//            fields (inputs, selects, textareas) in root with how they were when it was first shown.
//   holds:   () => bool: does leaving the page need asking? (a bar that says "Not saved yet" about something nobody touched)
//   root:    where the fields are (default: the bar's parent); typing, changes and clicks in it re-check
//   track:   false for a form that makes something new (a poll, an invite link): just the bar, no hint
// bar.saveCheck() re-checks after a change made in code. When withFeedback reports a save from the bar as done,
// the fields as they are now become the new starting point (bar.saveClean).
export function saveBar(save, { before = [], dirty = null, discard = null, root = null, track = true, holds = null, cls = "" } = {}) {
  const note = mkEl("span", { class: "save-note", "aria-live": "polite" });
  const disc = discard && mkEl("button", { type: "button", class: "ghost", text: "Discard", title: "Put back what is saved", hidden: true, onclick: discard });
  const bar = mkEl("div", { class: "row end save-bar" + (track && ![].concat(before).some(Boolean) ? "" : " keep") + (cls ? " " + cls : "") }, note, ...[].concat(before), disc, save);
  let base = null, r = null, fresh = false; // fresh: just saved, and dirty() may not know yet (until the next edit)
  const check = () => {
    const v = !track || (dirty && fresh) ? false : dirty ? dirty() : r ? fieldState(r, bar) !== base : false;
    const was = bar.classList.contains("dirty");
    bar.classList.toggle("dirty", !!v); bar.classList.remove("held");
    if (was && !v) bar.dispatchEvent(new CustomEvent("saveclean", { bubbles: true })); // (settings/frame.js: news that waited can be drawn)
    note.textContent = v ? (typeof v === "string" ? v : "Unsaved changes") : "";
    if (save) save.classList.toggle("save-hl", !!v);
    if (disc) disc.hidden = !v;
  };
  const edited = () => { fresh = false; bar.heldAt = 0; check(); };
  bar.saveHolds = holds;
  bar.saveCheck = edited; // after an edit made in code (a picture picked, a draft changed by a button)
  bar.saveClean = () => { if (r) base = fieldState(r, bar); fresh = true; check(); };
  if (!track) { requestAnimationFrame(() => saveBarFloat(bar)); return bar; }
  // once the page has put it in place (render functions build everything, then append): watch the fields above it
  const start = (again) => {
    r = root || bar.parentElement;
    if (!r) { if (again) requestAnimationFrame(() => start(false)); return; }
    base = fieldState(r, bar);
    r.addEventListener("input", edited);
    r.addEventListener("change", edited);
    // buttons that change a draft (tri-state, Remove, chips, Upload…)
    r.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("button") && !bar.contains(e.target)) setTimeout(edited, 0); });
    check();
    requestAnimationFrame(() => saveBarFloat(bar));
  };
  Promise.resolve().then(() => start(true));
  return bar;
}
// the bars in root that hold something someone would lose. Not those of a page that was already left: on a phone it stays
// there, unseen, behind the list of pages
const holding = (root) => [...root.querySelectorAll(".save-bar.dirty")].filter((b) => b.getClientRects().length && (!b.saveHolds || b.saveHolds()));
// someone is about to leave root while something in it isn't saved: the first time its bar shakes and says so, and true
// comes back (don't leave yet); again within a few seconds, and they mean it
export function saveHolds(root) {
  const bar = root && holding(root)[0];
  if (!bar || Date.now() - (bar.heldAt || 0) < 6000) return false;
  bar.heldAt = Date.now(); bar.classList.add("held");
  bar.querySelector(".save-note").textContent = "Save or discard this first";
  bar.scrollIntoView({ block: "nearest" });
  motion.nudge(bar);
  return true;
}
export const unsaved = (root) => holding(root).length > 0;
// the bar's "more below" shadow (style.css .save-bar.floating): only while it floats over content that goes on under it
function saveBarFloat(bar) {
  // the area that scrolls it: looked up once (getComputedStyle up the tree), again only if the bar has moved
  let sc = bar.sbScroller;
  if (!sc || !sc.isConnected || !sc.contains(bar)) {
    sc = bar.parentElement;
    while (sc && sc !== document.body) { const o = getComputedStyle(sc).overflowY; if (o === "auto" || o === "scroll") break; sc = sc.parentElement; }
    bar.sbScroller = sc = sc && sc !== document.body ? sc : null;
  }
  if (!sc) return bar.classList.remove("floating");
  saveScrollers.add(sc); // its scroll events re-check its bars (below); other scrollers (the chat) are ignored
  // the scroller growing or shrinking (a dialog opening, a section folding) changes it too; let go once it's gone
  if (!sc.sbWatch && window.ResizeObserver) {
    (sc.sbWatch = new ResizeObserver(() => {
      if (!sc.isConnected) { sc.sbWatch.disconnect(); return; }
      for (const b of sc.querySelectorAll(".save-bar")) saveBarFloat(b);
    })).observe(sc);
  }
  const more = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2;
  bar.classList.toggle("floating", more && bar.getBoundingClientRect().bottom >= sc.getBoundingClientRect().bottom - 3);
}
// scrolling: only areas known to hold a save bar, at most once a frame (scroll events come faster on some screens)
const saveScrollers = new WeakSet(), saveScrolled = new Set();
document.addEventListener("scroll", (e) => {
  const t = e.target;
  if (!saveScrollers.has(t)) return;
  if (!saveScrolled.size) requestAnimationFrame(() => {
    for (const sc of saveScrolled) for (const b of sc.querySelectorAll(".save-bar")) saveBarFloat(b);
    saveScrolled.clear();
  });
  saveScrolled.add(t);
}, { capture: true, passive: true });
// a readable reason: governance refusals (sendGov), rate limits, being signed out, the network
const FB_START = /^(The|A|An|This|That|That's|These|It|You|Your|You're|Too|Only|Not|No|Nobody|Someone|Something|There|Couldn't|Could|Can't|Send|Sent|Wrong|View|Messages|Usernames|Unknown|Simulated|Join|Invites|Hidden|Files|Bad|Slowmode|Usage|Stopped|Server|Links|Enter|Big|At|Another|Adding|Pick|Write|Give|Check|Wait|Ask|Try)\b/;
export function fbText(e, fail = "Not saved") {
  if (e && e.pending) return e.message;
  let why;
  if (e && e.refusal) why = refusalText(e.refusal);
  else if (e && (e.plain || e.quiet)) why = e.message; // already written for people ("You're timed out until 9:41" isn't a network timeout)
  else {
    const m = String((e && e.message) || e || "");
    if (/too many/i.test(m)) why = m;
    else if (/signed out|sign in again|28000/i.test(m) || (e && e.code === "28000")) why = "you're signed out. Sign in again, then try once more.";
    else if ((typeof navigator !== "undefined" && navigator.onLine === false) || /failed to fetch|fetch failed|network|load failed|reach the server|timed? ?out|offline/i.test(m))
      why = "couldn't reach the server. Check your connection and try again.";
    else if (/row-level security|permission denied|42501/i.test(m)) why = "the server refused it (no permission).";
    else why = m ? m.replace(/^Error:\s*/, "") : "something went wrong.";
  }
  if (FB_START.test(why)) why = why.charAt(0).toLowerCase() + why.slice(1); // (not a name: "Not sent: Bob needs a newer Hive first")
  return fail ? `${fail}: ${why}` : why.charAt(0).toUpperCase() + why.slice(1);
}
// authorize()'s reasons (about "them", the actor) said to me
const REFUSALS = {
  "missing permission": "you don't have the permission for that",
  "can't grant permissions they don't have": "you can't give a permission you don't have",
  "can't set permissions they don't have": "you can't set a permission you don't have",
  "role isn't below theirs": "that role isn't below your own top role",
  "member isn't below them": "that member isn't below your own top role",
  "can't change the owner's roles": "you can't change the owner's roles",
  "needs a role to make roles": "you need a role of your own to create roles",
  "can't move roles at or above their own": "you can only move roles that are below your own top role",
  "can't delete that role": "you can't delete that role (it isn't below your top role)",
  "only the owner can transfer": "only the owner can transfer the server",
  "nobody owns the server yet": "nobody owns this server yet. Claim it first (Server settings → Overview)",
  "unsigned": "it wasn't signed",
  "banned": "you're banned from this server",
  "this key was replaced by a newer one": "this device's key was replaced. Reload the page",
  "a role can't be self-assignable": "people can't pick a role themselves that may do more than View channels, Send messages, Attach files, Add reactions, Create invite and Change nickname",
  "a role with strong permissions can't be self-assignable": "people can't pick a role themselves that may do more than View channels, Send messages, Attach files, Add reactions, Create invite and Change nickname",
  "role isn't self-assignable": "that isn't a role to pick yourself any more",
  "timed out": "you're timed out here",
  // nicknames (checkNick)
  "missing Change nickname": "your roles don't let you change your own nickname here (Change nickname is off)",
  "missing Manage nicknames": "you need Manage nicknames to change other members' nicknames",
  "member has the same top role": "that member has the same top role as you. A role of yours needs \"Also rename people with the same top role\" (Server settings → Roles → Permissions)",
  "member is above them": "that member's top role is above yours. A role of yours needs \"Also rename people with a higher role\" (Server settings → Roles → Permissions)",
  "only the owner changes the owner's nickname": "only the owner can change the owner's nickname",
  "can't grant nickname scopes they don't have": "you can't let a role change same-role or higher members' nicknames unless one of your own roles can",
  "no self-assignable roles here": "this server has no roles to pick",
  "the server already has an owner": "the server already has an owner",
  "signature stale": "the clock of this device is wrong. Try again, or set it right if that doesn't help", // (often Hive has the right time by now: noteClock)
  // a channel's settings: a role that was picked, and deleted before it was saved
  "bad target": "that role was deleted",
  "bad minimum role": "the role you picked as the lowest was deleted",
  "bad exempt roles": "a role you picked was deleted",
};
export function refusalText(why) {
  why = String(why || "not allowed");
  return REFUSALS[why] || why.replace(/\bthemselves\b/g, "yourself").replace(/\btheirs\b/g, "yours").replace(/\btheir\b/g, "your").replace(/\bthem\b/g, "you").replace(/\bthey\b/g, "you")
    .replace(/^missing (.+)$/, "you need $1");
}
// A settings event only counts once the replay accepts it (authorize). sendGov sends it, then waits (up to
// 8 s) until its row shows up in the audit log (applied) or in the ignored list (refused: throws with
// e.refusal = authorize's reason). Demo test hook: localStorage "hive-demo-fail-meta-once" = "1" makes the
// next one fail like a network error (then it's removed).
export async function sendGov(s, obj) {
  if (DEMO && store.get("hive-demo-fail-meta-once")) { store.del("hive-demo-fail-meta-once"); throw new Error("Simulated network failure (hive-demo-fail-meta-once)"); }
  const row = await sendMeta(s, obj);
  const why = await metaVerdict(s, row);
  if (why) throw Object.assign(new Error(why), { refusal: why, quiet: true });
  return row;
}
export async function metaVerdict(s, row, ms = 8000) {
  const id = Number(row && row.id), end = Date.now() + ms;
  const has = (list, f) => { for (let i = list.length - 1; i >= 0; i--) if (f(list[i])) return list[i]; return null; };
  for (;;) {
    const g = s.g;
    const ign = g && has(g.ignoredList, (x) => x.id === id);
    if (ign) return ign.why;
    if (g && has(g.audit, (x) => x.id === id)) return null;
    if (s.gone || !S.servers.has(s.id)) throw quietError("the server is gone");
    if (Date.now() > end) throw Object.assign(quietError("Sent, but not confirmed yet. Check again in a moment."), { pending: true });
    await new Promise((r) => setTimeout(r, 100));
  }
}

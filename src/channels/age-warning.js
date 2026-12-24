import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { GUEST, store, toast, userKey } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { lsEmpty } from "../kit/list.js";
import { closePanel, panelOf } from "../kit/panel.js";
import { sideGroups } from "../server/lifecycle.js";
import { canSee } from "./private.js";
import { cur, curChannel } from "../render/render.js";
import { chatInFront, goToChannel, openChannel, recentPlaces } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { openHome } from "../dm/home.js";
import { SP, splitLoad } from "../features/split.js";

// ---------- age-restricted channels ----------
// channel-settings {nsfw: true}: a warning stands in front of the channel until one clicks Continue there, once per channel and
// browser ("hive-nsfw-ok-<server>-<channel>"). Until then nothing that is written in it is shown anywhere else either, nor what its
// threads are called: whatever lists messages of several channels asks wordsFrom, or leaves the channel out.
const nsfwKey = (s, chId) => "hive-nsfw-ok-" + s.id + "-" + chId;
export const nsfwBlocked = (s, c) => !!(s && s.g && c && (chanOf(s.g, c.id) || {}).nsfw && !store.get(nsfwKey(s, c.id)));
// is it the open channel, with its messages on screen? Behind the warning nothing of it is drawn, and nothing counts as read
export const chanInView = (s, chId) => S.current === s.id && s.current === chId && !nsfwBlocked(s, s.channels.get(chId));
// words from that channel, for a list or a notification: what stands there instead of them while its warning is up
export const wordsFrom = (s, chId, text) => (nsfwBlocked(s, s.channels.get(chId)) ? `Age-restricted: open the ${s.dm ? "group" : "channel"} to read it` : text);
// (and the name of a thread in it. name: what somebody else says it is)
export const threadName = (s, t, name = t.name) => (nsfwBlocked(s, s.channels.get(t.chId)) ? "a thread" : name);
const warning = (s, c) => ({ icon: "age", title: s.dm ? "Age-restricted group" : "Age-restricted channel", text: `${s.dm ? "This group" : "#" + c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.` });

let shown = ""; // the channel whose warning is in the main chat (its nsfwKey)
// what was asked for in there, a thread or a message: it comes after Continue. (Opening any channel calls it off)
let next = null;
export function afterWarning(run = null) { next = run; if (!run) shown = ""; }
// the same, when somebody just clicked on it: the warning is what is in front now. what: "its pins", when nothing else tells that it was heard
export function warnFirst(run, what) {
  next = run; chatInFront(); closePanel();
  if (what) toast(`Click Continue first, then ${what} open`);
}
// the channel opens, and what was asked for in there
async function goOn(s, chId, to) {
  const run = next;
  shown = "";
  await openChannel(s, chId, to);
  if (run) run();
  if (SP.sid === s.id && SP.chId === chId) splitLoad(); // (the chat beside is the same one)
}
// where Go back leads: the last place one was in that is still there and has no warning of its own, else the first channel
function backFrom(s, c) {
  for (const { srv, ch } of recentPlaces()) {
    if (srv === "home") return () => openHome();
    const v = S.servers.get(srv), to = v && v.channels.get(ch);
    if (to && to !== c && canSee(v, ch) && !nsfwBlocked(v, to)) return () => goToChannel(v, ch);
  }
  const other = s.dm ? null : sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x)));
  return other && (() => openChannel(s, other));
}
const saidAll = (s, c) => { const w = warning(s, c); return `${w.title}. ${w.text}`; };
// it is there already, and stays: who is on one of its buttons with the keys goes on from there
export const gateStays = (s, c, log) => !!c && shown === nsfwKey(s, c.id) && nsfwBlocked(s, c) && !!log.firstChild && log.firstChild._says === saidAll(s, c);
export function renderNsfwGate(s, c, log) {
  const key = nsfwKey(s, c.id), says = saidAll(s, c);
  const el = lsEmpty({ ...warning(s, c), cls: "age-gate", act: [backFrom(s, c) && { label: "Go back", run: () => (backFrom(s, c) || openHome)() }, { label: "Continue", primary: true, run: () => { store.set(key, "1"); return goOn(s, c.id); } }] });
  el._says = says; el.tabIndex = -1; el.setAttribute("role", "group"); el.setAttribute("aria-label", says);
  log.append(el);
  emojify(log);
  if (shown !== key && (panelOf("pins") || panelOf("issues"))) closePanel(); // (of this channel, and it lies over Continue)
  shown = key;
}
// in the chat beside it only says so: run opens that channel in the main chat
export const gateBeside = (s, c, run) => lsEmpty({ ...warning(s, c), text: `Open ${s.dm ? "it" : "#" + c.name} in the main chat first. It may contain content that isn't suitable for everyone.`, cls: "age-gate", act: [{ label: "Open it there", run }] });
// it was opened by hand: the warning has the focus, as the message box would (that one is hidden, and may still have it), and Tab goes on to its buttons
export function gateFocus() { const el = $("log").querySelector(".age-gate"); if (el) el.focus({ preventScroll: true }); }
// the restriction was taken off while the warning is on screen (renderHead's hook)
export function gateLifted(s, c) { if (shown && c && shown === nsfwKey(s, c.id) && !nsfwBlocked(s, c)) goOn(s, c.id, "here"); }
// the same question as a window, for something that doesn't open the channel (its export). True: go on
export async function ageAsk(s, c) {
  if (!nsfwBlocked(s, c)) return true;
  const { icon, title, text } = warning(s, c);
  if (!(await confirmBox({ icon, title, text, ok: "Continue" }))) return false;
  store.set(nsfwKey(s, c.id), "1");
  if (S.current === s.id && s.current === c.id) goOn(s, c.id, "here"); else if (SP.sid === s.id && SP.chId === c.id) splitLoad();
  return true;
}
// Continue was clicked in another tab of mine: here the warning goes too
addEventListener("storage", (e) => {
  if (GUEST || e.storageArea !== localStorage || !e.newValue) return;
  const s = cur(), c = curChannel(), is = (v, chId) => !!v && e.key === userKey(nsfwKey(v, chId));
  if (c && is(s, c.id)) goOn(s, c.id, "here");
  else if (is(S.servers.get(SP.sid), SP.chId)) splitLoad();
});

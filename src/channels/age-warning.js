import { chanOf } from "../shared/gov-rules.js";
import { GUEST, store, userKey } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { lsEmpty } from "../kit/list.js";
import { closePanel } from "../kit/panel.js";
import { sideGroups } from "../server/lifecycle.js";
import { cur, curChannel } from "../render/render.js";
import { chatInFront, openChannel } from "../ui/navigation.js";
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
// (and the name of a thread in it)
export const threadName = (s, t) => (nsfwBlocked(s, s.channels.get(t.chId)) ? "a thread" : t.name);
// for a list of what is in the open channel ("pins", "threads"): kit/list.js' lsEmpty
export const ageNote = (s, what) => ({ icon: "age", title: "Age-restricted", text: `Click Continue in the ${s.dm ? "group" : "channel"} first, then its ${what} show here.` });
// what was asked for in there, a thread or a message: it comes after Continue. (Opening any channel calls it off)
let next = null;
export function afterWarning(run = null) { next = run; }
// the same, when somebody just clicked on it: the warning is what is in front now
export function warnFirst(run) { next = run; chatInFront(); closePanel(); }
export function renderNsfwGate(s, c, log) {
  const other = s.dm ? null : sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x)));
  log.append(lsEmpty({ icon: "age", title: s.dm ? "Age-restricted group" : "Age-restricted channel", text: `${s.dm ? "This group" : "#" + c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.`,
    act: [other && { label: "Go back", run: () => { openChannel(s, other); } },
      { label: "Continue", primary: true, run: async () => { const run = next; store.set(nsfwKey(s, c.id), "1"); await openChannel(s, c.id); if (run) run(); } }] }));
  emojify(log);
}
// Continue was clicked in another tab of mine: here the warning goes too
addEventListener("storage", (e) => {
  if (GUEST || e.storageArea !== localStorage || !e.newValue) return;
  const s = cur(), c = curChannel(), is = (v, chId) => !!v && e.key === userKey(nsfwKey(v, chId));
  if (c && is(s, c.id)) { const run = next; openChannel(s, c.id, "here").then(() => run && run()); }
  else if (is(S.servers.get(SP.sid), SP.chId)) splitLoad();
});

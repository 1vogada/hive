import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn } from "../kit/form.js";
import { canSee } from "../channels/private.js";
import { threadName } from "../channels/age-warning.js";
import { boxFor, loadChannel, loadOlder } from "./incoming.js";
import { dmTitle } from "../dm/names.js";

// ---------- looking through every chat ----------
// The Inbox, My tasks, the calendar and the search show something out of every channel and thread. They go over what is loaded, so
// opening their panel loads the newest page of every channel first.

// run(s, chId, box, t) for each channel I can see (t null) and for each of its threads t
export function eachChat(run, servers = S.servers.values()) {
  for (const s of servers) {
    for (const [chId, box] of s.msgs) if (s.channels.has(chId) && canSee(s, chId)) run(s, chId, box, null);
    if (s.thr) for (const t of s.thr.byId.values()) if (!t.stub && !t.lost && !t.gone && s.channels.has(t.chId) && canSee(s, t.chId)) run(s, t.chId, t.box, t);
  }
}
// where that is: "Server › #channel › thread"
export function chatPlace(s, chId, t = null) {
  const c = s.channels.get(chId);
  return [...(s.dm ? [dmTitle(s)] : [s.name, "#" + (c ? c.name : "?")]), t && threadName(s, t)].filter(Boolean).join(" › ");
}
// loads each channel's newest page for the panel p, which says so meanwhile (p._scan); back: also older pages, a few per channel.
// lost(s, box, ch): this channel has something about a message that isn't here yet, so it gets older pages until it is
export async function boxScan(p, back, lost, draw, done) {
  if (p._scan) return;
  p._scan = true;
  draw();
  await Promise.all([...S.servers.values()].map(async (s) => {
    for (const ch of s.chOrder.slice()) {
      if (!p.isConnected) return;
      if (!s.channels.has(ch) || !canSee(s, ch)) continue;
      const box = boxFor(s, ch);
      try {
        if (!box.loaded) await loadChannel(s, ch);
        for (let i = 0; box.more && p.isConnected && i < 20 && (i < back || lost(s, box, ch)); i++) { const was = box.firstId; await loadOlder(s, ch); if (box.firstId === was) break; }
      } catch (e) { console.error(e); }
    }
  }));
  p._scan = false;
  done();
}
export const scanSays = (p) => p._scan && mkEl("p", { class: "pn-say" }, "Checking all your channels…");
export const moreToScan = () => [...S.servers.values()].some((s) => s.chOrder.some((ch) => canSee(s, ch) && boxFor(s, ch).more));
export const scanMore = (run) => mkEl("div", { class: "srch-more" }, fmBtn({ label: "Look further back", icon: "history", small: true, tip: "Only the newest messages of each channel are checked at first", fb: false, run }));

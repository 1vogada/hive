import { P } from "../shared/governance.js";
import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns, fmGroup, fmMore, fmNote, fmPill, fmRow, fmSwitch } from "../kit/form.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtDate, openServerSettings } from "../server/settings-dialog.js";
import { fmtSize } from "../chat/files.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtAgo } from "../threads/rules.js";
import { PL, plDeclared, plReg, plSave, PLUGIN_DATA, PLUGIN_MAX_DATA, PLUGIN_PERMS, PLUGIN_SDATA } from "./plugins.js";
import { plSource } from "./source.js";
import { plGone, plRegEntry } from "./pictures.js";
import { plPermText, plStart, plStop } from "./runtime.js";
import { plOvSetOff } from "./overlay.js";
import { plAboutSay, plFrom, plWaysList, plWords } from "./parts.js";
import { plCheckUpdate, plRemove, plRestart, plSetOn } from "./install.js";
import { plPermLine, plPermParts, plTargets, plUseForget, plUseLines, plUseList } from "./permissions.js";
import { plApplyUpdate, plDevFlow, plUpdateInfo } from "./updates.js";
import { splEntry, splNewPerms, splSetMine, splSync } from "./server-plugins.js";
import { plGallery } from "./gallery.js";

// ---------- a plugin's page ----------
// Everything about one plugin in one place: in Settings → Plugins, and in a server's list of plugins as they are for me.
// (What a server's admins decide for everyone has a page of its own: Server settings → Plugins, server-plugins.js.)
//   plTargetBy(key)      the plugin by its key: "dice", or "s:<server>:dice" for a server's; null when it is gone
//   plStateBadge(t)      a badge when something is up with it: off, stopped
//   plStateLine(t)       the same in words
//   plPage(t, again)     its page: what needs a word first, on or off, where to find it, what it may do, what it used
//                        lately, about it. again: draws the page once more after a change; leave: called before it opens
//                        Server settings (a window closes then)
export const plTargetBy = (key) => plTargets().find((t) => t.key === key) || null;
const plRecOf = (t) => (t.sid ? null : plReg().list[t.id] || null);
const plOutside = (t) => { const rec = plRecOf(t); return !!rec && rec.src !== "builtin"; };
export const plAsleep = (t) => plOutside(t) && !plReg().dev; // (from a link or a file, and developer mode is off)
export const PL_GONE = "It isn't on the plugin list any more";
export function plStateBadge(t) {
  if (!t.on) return fmPill(t.sid ? "Off for you" : "Off");
  return PL.stopped.has(t.key) ? fmPill("Stopped", "bad") : null;
}
function plStateLine(t) {
  if (!t.on) return t.sid ? "Off for you: it doesn't run and gets nothing." : "Off: it doesn't run and gets nothing.";
  if (PL.stopped.has(t.key)) return "It was stopped.";
  if (plAsleep(t)) return "It waits for developer mode.";
  if (!t.sid && plGone(plRecOf(t)) && !PL.run.has(t.key)) return "It doesn't run.";
  if (PL.run.has(t.key)) return t.sid ? "Running, and only sees this server." : "Running, wherever you are in Hive.";
  return t.sid && (S.home || S.current !== t.sid) ? "It runs while you have this server open." : "It starts in a moment.";
}

export function plPage(t, again, { leave = () => {} } = {}) {
  const forAll = () => { leave(); openServerSettings(t.s, "plugins", t.id); };
  const rec = plRecOf(t), man = t.man, b = PL.built.get(t.id), { mine, fixed, not } = plPermParts(t);
  const entry = plOutside(t) ? null : plRegEntry(t.id), has = [...mine, ...fixed].filter((x) => x.st !== "deny" && x.st !== "off").map((x) => x.p);
  const ways = t.on && plWaysList(man, entry, has, t.key), sends = rec && mine.concat(fixed).some((x) => x.p === "messages:send" && x.st !== "deny" && x.st !== "off"), used = plUseLines(t.key);
  return [
    ...plPageNotes(t, again, forAll),
    fmGroup({},
      t.sid ? fmSwitch({ title: "On for you", desc: plStateLine(t), more: `${t.s.name} has it on for everyone. Turn it off and it stays off for you, on this device.`, on: t.on, set: (on) => { splSetMine(t.sid, t.id, { off: !on }); again(); } })
        : fmSwitch({ title: "On", desc: plStateLine(t), id: "pl-on-" + t.id, on: t.on, set: (on) => plSetOn(t.id, on).then(again) }),
      rec && t.on && has.includes("ui:overlay") && fmSwitch({ title: "Show on the chat", desc: "Over the messages of the channel you have open. Not on Home, and not while the tab is in the background.", id: "pl-ov-" + t.id, on: !rec.ovOff, set: (on) => { plOvSetOff(t.id, !on); } })), // (ui:overlay)
    ways && fmGroup({ title: "Where to find it" }, ways),
    (mine.length > 0 || sends || !fixed.length) && fmGroup({ title: "What it may do", more: mine.length > 0 && "Allowed: whenever it runs. Only while its window is open: not in the background. Ask every time: Hive asks you when it needs it. Denied: never." },
      mine.map((x) => plPermLine(t, x, again)),
      sends && fmSwitch({ icon: "hand", title: "Ask me before each message it sends", desc: "Recommended. Without it, it can post up to 10 messages a minute under your name.", id: "pl-asksend-" + t.id, on: !rec.sendOk, set: (on) => { rec.sendOk = !on; plSave(); } }),
      !mine.length && !sends && fmRow({ icon: "check", title: not.length ? "Nothing for you to decide" : "It asks for no permissions", desc: not.length ? "The server lets it do nothing." : "It can't see or do anything of yours." })),
    fixed.length > 0 && fmGroup({ title: mine.length || sends ? "It can't work without" : "What it may do", desc: t.sid ? "Turn it off for you to take these away." : mine.length || sends ? "To take one of these away, turn it off." : "It can't work without these. To take one away, turn it off." }, fixed.map((x) => plPermLine(t, x, again, { mark: false }))),
    not.length > 0 && fmMore({ label: "What it doesn't get here", desc: `${not.length} more it asks for`, icon: "block" }, not.map((x) => plPermLine(t, x, again))),
    used.length > 0 && fmMore({ label: "Recent use", desc: `Last use: ${fmtAgo(used[0].at)}`, icon: "history" }, plUseList(t.key), fmBtns(fmBtn({ label: "Clear", icon: "broom", small: true, aria: `Clear the recent use of ${t.name}`, run: () => { plUseForget((k) => k === t.key); again(); } }))),
    plAbout(t, again, { rec, b, entry }),
    t.sid && iCan(t.s, P.MANAGE_PLUGINS) && fmGroup({}, fmRow({ icon: "gear", title: "For everyone in this server", desc: "What it may do here, and turning it off for all.", go: forAll })),
    rec && fmGroup({}, fmRow({ icon: "trash", tone: "danger", title: "Remove it…", desc: "It stops. What it was allowed and what it saved here are deleted.", go: () => plRemove(t.id).then(again) })),
  ].filter(Boolean);
}
// what needs a word before anything else: it was stopped, there is an update, it wants more, its code is a saved copy
function plPageNotes(t, again, forAll) {
  const rec = plRecOf(t), b = PL.built.get(t.id), man = t.man, up = rec ? plUpdateInfo(t.id) : null, out = [], words = (l) => l.map((p) => PLUGIN_PERMS[p].label).join(", ");
  const waiting = rec ? man.permissions.filter((p) => !(rec.seen || []).includes(p)) : [], neu = t.sid ? splNewPerms(t.s, t.id) : [];
  if (t.on && PL.stopped.has(t.key)) out.push(fmNote({ tone: "bad", icon: "stop", title: "It was stopped", text: PL.stopped.get(t.key), act: { label: "Start it again", run: () => { PL.stopped.delete(t.key); if (t.sid) splSync(); else plStart(t.id); again(); } } }));
  if (plAsleep(t)) out.push(fmNote({ icon: "moon", title: "It doesn't run", text: "It came from outside Hive, and developer mode is off.", act: { label: "Developer mode…", run: () => { plDevFlow(true); } } }));
  if (rec && plGone(rec)) out.push(fmNote({ icon: "info", title: PL_GONE, text: typeof rec.code === "string" ? `You keep version ${man.version}, but no updates come for it. You can remove it at the end of this page.` : "Its code isn't on this device, so it doesn't run. You can remove it at the end of this page." }));
  if (up && !up.down) out.push(fmNote({ tone: up.newPerms.length ? "warn" : "", icon: "refresh", title: `${up.to} is out, you have ${up.from}`, text: up.changes, cls: "pl-up",
    body: [up.newPerms.length > 0 && mkEl("span", {}, "It asks for more: ", words(up.newPerms), ". You see that first."), up.gone.length > 0 && mkEl("span", {}, "No longer asks for: ", words(up.gone), ".")],
    act: fmBtn({ label: up.newPerms.length ? "Update…" : "Update", small: true, primary: true, fbKey: "pl-up-" + t.id, fb: { busy: "Updating…", fail: "Not updated" }, run: () => plApplyUpdate(t.id) }) }));
  if (waiting.length) out.push(fmNote({ tone: "warn", icon: "shield", title: "It asks for more than before", text: `${words(waiting)}. Below you say yes or no.` }));
  if (neu.length) out.push(fmNote({ icon: "info", title: `Version ${man.version} could do more`, text: `${neu.map((p) => plPermText(t.id, p)).join(", ")}. ${t.s.name} doesn't allow that yet${iCan(t.s, P.MANAGE_PLUGINS) ? "." : ": someone with Manage plugins can."}`, act: iCan(t.s, P.MANAGE_PLUGINS) ? { label: "Settings", run: forAll } : null }));
  if (b && b.stale && !plOutside(t)) out.push(fmNote({ icon: "download", title: "A saved copy runs", text: `${b.stale}. This device keeps ${b.version || man.version}, the last version that was checked.` }));
  return out;
}
// who made it, where its code comes from, what it saved here, and the way back to an older version
function plAbout(t, again, { rec, b, entry }) {
  const man = t.man, out = plOutside(t), key = t.sid ? PLUGIN_SDATA + t.sid + ":" + t.id : PLUGIN_DATA + t.id, size = (store.get(key) || "").length, e = t.sid ? splEntry(t.s, t.id) : null;
  const up = rec ? plUpdateInfo(t.id) : null, src = (b && b.src) || plSource().url || "";
  const clear = async () => {
    if (!(await confirmBox({ title: `Clear what ${t.name} saved?`, text: `Its settings and lists on this device${t.sid ? " for " + t.s.name : ""} are gone for good. The plugin stays.`, ok: "Clear" }))) return;
    store.del(key);
    if (t.sid) { plStop(t.key); splSync(); } else plRestart(t.id); // (it starts again with nothing)
    again();
  };
  return fmMore({ label: "About it", desc: ["Version ", man.version, man.author && ", by ", man.author && plWords(man.author)], icon: "info", badge: rec && out && fmPill(rec.src === "url" ? "From a link" : "From a file", "warn") },
    plAboutSay(man, out), plFrom({ man, hash: rec ? rec.hash : b && b.hash, src: rec ? rec.src : "builtin", url: rec && out ? rec.url : src && src + t.id + "/", file: rec && rec.file,
      more: [e && { label: "Turned on by", value: `${e.by ? nameOf(t.s, e.by) : "someone"}${e.since ? ", " + fmtDate(e.since) : ""}` }, rec && rec.at && { label: "Added", value: fmtDate(rec.at) }] }),
    plDeclared(man).includes("storage") && fmRow({ title: "What it saved on this device", desc: `${size > 2 ? fmtSize(size) : "Nothing yet"}, at most ${fmtSize(PLUGIN_MAX_DATA)}`, ctl: size > 2 && fmBtn({ label: "Clear…", small: true, run: () => { clear(); } }) }),
    rec && rec.src === "url" && fmRow({ title: "Newer code at its link", desc: "It never updates by itself: new code shows you its fingerprint first.", ctl: fmBtn({ label: "Check", icon: "refresh", small: true, fbKey: "pl-chk-" + t.id, fb: { busy: "Checking…", fail: "Couldn't check" }, run: () => plCheckUpdate(t.id) }) }),
    up && up.down && fmRow({ title: "The plugin list went back a version", desc: `It has ${up.to} now, you have ${up.from}. Yours stays unless you say otherwise.`, ctl: fmBtn({ label: `Go back to ${up.to}…`, small: true, fbKey: "pl-up-" + t.id, fb: { busy: "Updating…", fail: "Not updated" }, run: () => plApplyUpdate(t.id, { down: true }) }) }),
    entry && fmRow({ icon: "search", title: "See it in Browse plugins", desc: "What's new, earlier versions, its home page.", go: () => { plGallery({ id: t.id, s: t.s }); } }));
}

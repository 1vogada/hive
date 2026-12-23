import { UID_RE } from "../shared/basics.js";
import { isTouch, toast } from "../core/helpers.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmGroup, fmLabel, fmPick, fmRow, fmSwitch } from "../kit/form.js";
import { nameOrder } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import { editList } from "../settings/merge.js";
import { closeUserSettings, openUserSettings } from "../settings/page.js";
import { friendsList, peerOf } from "./friends.js";
import { dmOpenWith } from "./direct.js";
import { peerAvatarEl, peerName, peerStatus } from "./names.js";
import { socialNotify } from "./inbox.js";
import { friendSt } from "./friend-actions.js";
import { openFriends } from "./home.js";

// ---------- a ping when a friend comes online ----------
// prefs.fon {on, all, f: [uid]}: off by default; for every friend, or the ones picked here or in a friend's menu. It
// reads what the friends page's dots read (our DM's presence), so someone Invisible never shows up. No ping for who was
// online already when Hive (re)connected, for a short drop, or twice within FON_GAP.
const FON_GAP = 10 * 60e3, FON_DROP = 60e3, FON_SETTLE = 8000;
const fonSeen = new Map(); // uid -> {on, at: since when (0: since before I looked), told: my last ping}
export function normFon(o) {
  o = o && typeof o === "object" ? o : {};
  return { on: o.on === true, all: o.all !== false, f: [...new Set((Array.isArray(o.f) ? o.f : []).filter((u) => UID_RE.test(u)))].slice(0, 500) };
}
const fonFor = (uid) => prefs.fon.on && (prefs.fon.all || prefs.fon.f.includes(uid));
// onPresence's hook, for a 1-on-1 DM
export function friendPresence(s) {
  if (!s.dm || s.dm.kind !== "dm") return;
  const uid = s.dm.uid, on = peerStatus(uid) !== "offline", now = Date.now(), was = fonSeen.get(uid);
  if (was && was.on === on) return;
  fonSeen.set(uid, { on, at: was ? now : 0, told: was ? was.told : 0 });
  if (!on || !was || now - (s.subAt || now) < FON_SETTLE) return;
  if (now - was.at < FON_DROP || now - was.told < FON_GAP) return;
  const r = peerOf(uid);
  if (!r || r.st !== "friend" || r.blk || !fonFor(uid)) return;
  fonSeen.get(uid).told = now;
  socialNotify(peerName(uid) + " is online", `${isTouch ? "Tap" : "Click"} to open your conversation`, () => dmOpenWith(uid), "hive-online-" + uid);
}
function setFonPick(uid, on) {
  prefs.fon.f = on ? [...new Set([...prefs.fon.f, uid])] : prefs.fon.f.filter((u) => u !== uid);
  savePrefs();
}
// in the menus about a friend
menuAdd(["member", "friend", "dm"], "notify", { id: "online", name: "Tell me when they're online", short: "Online", icon: "bell", at: 60, make: (c) => {
  if (friendSt(c) !== "friend") return null;
  if (prefs.fon.on && prefs.fon.all) return { label: "Online alerts", value: "All friends", run: () => openUserSettings("notifications", "When a friend comes online") };
  return { on: fonFor(c.uid), set: (on) => {
    if (on && !prefs.fon.on) { prefs.fon.on = true; prefs.fon.all = false; } // the first one also turns the alerts on, for the picked friends
    setFonPick(c.uid, on);
    toast(on ? `You get an alert when ${c.shown} comes online` : `No more alerts when ${c.shown} comes online`);
  } };
} });
// Settings → Notifications & Sounds
export function friendOnlinePart(again) {
  const f = prefs.fon, save = (o) => { Object.assign(prefs.fon, o); savePrefs(); again(); };
  const list = friendsList().map((r) => ({ value: r.uid, label: peerName(r.uid), pic: () => peerAvatarEl(r.uid) })).sort((a, b) => nameOrder(a.label, b.label));
  const known = new Set(list.map((x) => x.value));
  let shown = f.f.filter((u) => known.has(u)); // (the others are no friends just now, or still loading: they stay picked)
  return fmGroup({ title: "When a friend comes online" },
    fmSwitch({ title: "Tell me when a friend comes online", icon: "users", desc: "A popup and a sound, not on Do not disturb.", more: "At most once in 10 minutes for each friend, and not when they were only gone for a moment. Friends who are Invisible never show up.", on: f.on, set: (on) => { save({ on }); },
      sub: f.on && [
        fmRow({ title: "Which friends", ctl: fmPick({ look: "seg", label: "Which friends", value: f.all ? "all" : "pick", options: [["all", "All of them"], ["pick", "Only some"]], set: (v) => { save({ all: v === "all" }); } }) }),
        !f.all && (list.length ? fmLabel({ label: "Only these", hint: "Also in the menu of each friend." }, fmChoose({ many: true, items: list, value: shown, add: "Add a friend", set: (l) => { prefs.fon.f = editList(shown, l, prefs.fon.f); shown = l; savePrefs(); } }))
          : fmRow({ title: "No friends yet", desc: "Add someone on the Friends page first.", go: () => { closeUserSettings(); openFriends("add"); } }))] }));
}

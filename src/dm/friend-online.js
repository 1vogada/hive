import { UID_RE } from "../shared/basics.js";
import { toast } from "../core/helpers.js";
import { menuAdd } from "../kit/menu-parts.js";
import { prefs, savePrefs } from "../settings/prefs.js";
import {
  openUserSettings, usH, usHr, usId, usP, usRenderSection, usRow, usSelect, usSwitch,
} from "../settings/page.js";
import { friendsList, peerOf } from "./friends.js";
import { dmOpenWith } from "./direct.js";
import { peerName, peerStatus } from "./names.js";
import { socialNotify } from "./inbox.js";
import { friendSt } from "./friend-actions.js";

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
  socialNotify(peerName(uid) + " is online", "Click to open your conversation", () => dmOpenWith(uid), "hive-online-" + uid);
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
export function usFriendOnline(el) {
  const oid = usId(), wid = usId(), f = prefs.fon;
  const again = () => usRenderSection({ keepScroll: true });
  el.append(usHr(), usH("When a friend comes online"),
    usRow({ title: "Tell me when a friend comes online", id: oid, desc: "A popup and a sound, not on Do not disturb. Friends who are Invisible never show up.",
      ctl: usSwitch(oid, f.on, (on) => { f.on = on; savePrefs(); again(); }) }));
  if (!f.on) return;
  el.append(usRow({ title: "Which friends", id: wid, desc: f.all ? "" : "Turn on the ones you want below, or in a friend's right-click menu.",
    ctl: usSelect(wid, [["all", "All my friends"], ["pick", "Only the ones I pick"]], f.all ? "all" : "pick", (v) => { f.all = v === "all"; savePrefs(); again(); }) }));
  if (f.all) return;
  const list = friendsList().map((r) => [r.uid, peerName(r.uid)]).sort((a, b) => a[1].localeCompare(b[1]));
  if (!list.length) el.append(usP("No friends yet. Add someone on the Friends page first.", "us-desc us-empty"));
  for (const [uid, name] of list) { const id = usId(); el.append(usRow({ title: name, id, cls: "us-row-tight", ctl: usSwitch(id, f.f.includes(uid), (on) => setFonPick(uid, on)) })); }
}

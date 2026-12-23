import { P } from "../shared/governance.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { S } from "../core/state.js";
import { fmGroup, fmLive, fmMore, fmPick, fmPoints, fmRow, fmSwitch } from "../kit/form.js";
import { lsList } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { iCan } from "../server/governance.js";
import { openServerSettings } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { serverPic } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { RECEIPTS, receiptsMode } from "../chat/delivery.js";
import { prefs, savePrefs } from "./prefs.js";
import { setBlur } from "./look-away.js";
import { setStatus } from "./status.js";
import { railOrder } from "../ui/server-folders.js";
import { closeUserSettings } from "./page.js";
import { DM, DM_FROM, FR_FROM } from "../dm/friends.js";
import { peerAvatarEl, peerName } from "../dm/names.js";
import { dirPublish, friendUnblock } from "../dm/friend-actions.js";


// ---------- User settings → Privacy & Safety ----------
// Who can reach me, what others see, each server's read receipts, the people I blocked, and what isn't encrypted. Who makes
// sure of it (this Hive, other people's apps, the database) is behind each part's "?".

function reachPart() {
  return [
    fmPick({ title: "Who can send you direct messages", value: prefs.dmFrom, more: "Your own Hive checks this: what is refused is ignored, without telling the sender.",
      options: [["servers", DM_FROM.servers, "Also anyone you share a group with.", "users"], ["friends", DM_FROM.friends, "Conversations you already have stay open.", "user"],
        ["none", DM_FROM.none, "New conversations from anyone but your friends are ignored. Friends can still message you.", "block"]],
      set: (v) => { prefs.dmFrom = v; savePrefs(); toast("Saved: " + DM_FROM[v]); } }),
    fmPick({ title: "Who can send you friend requests", value: prefs.frFrom, more: "Your own Hive checks this too. The friend directory (with a Hive account) only gives out your public keys, never your name or servers, and only while your username can be found.",
      options: [["everyone", FR_FROM.everyone, "Also anyone who knows your Hive username: it can be found in the friend directory.", "globe"], ["fof", FR_FROM.fof, "Only people who are friends with one of your friends. Your username can still be found.", "users"],
        ["servers", FR_FROM.servers, "Only people you share a server with. Your username can't be found.", "home"], ["none", FR_FROM.none, "Requests are ignored, and your username can't be found.", "block"]],
      set: (v) => { prefs.frFrom = v; savePrefs(); withFeedback(null, async () => { await dirPublish(); return "Saved: " + FR_FROM[v]; }, { fail: "Saved on this device, but the friend directory wasn't updated" }); } })];
}
const seenPart = () => fmGroup({ title: "What others can see" },
  fmSwitch({ title: "Appear offline (Invisible)", icon: "st-off", desc: "You show as offline to everyone, but can still read and send.", more: "The same as picking Invisible under Status.", on: prefs.status === "invisible", set: (on) => { setStatus(on ? "invisible" : "online"); } }),
  fmSwitch({ title: "Show when you're typing", icon: "keyboard", desc: "Others see \"… is typing\" while you write.", on: prefs.chat.typing, set: (on) => { prefs.chat.typing = on; savePrefs(); } }),
  fmSwitch({ title: "Hide the chat when I look away", icon: "eye-off", desc: "What is written blurs while another window is in front, for whoever can see your screen.", more: "Messages, names and what you're typing blur as soon as Hive's window isn't the one in front, and clear up when you click it.", on: prefs.blur, set: (on) => { setBlur(on); } }));

function receiptsPart() {
  const list = railOrder().map((id) => S.servers.get(id)).filter(Boolean), rank = (s) => (s.vo ? 2 : receiptsMode(s) === "read" ? 1 : 0);
  return fmGroup({ title: "Read receipts", bare: true, desc: "Each server decides, for everyone in it.",
    more: `"${RECEIPTS.delivered}": others only see that a message reached someone. "${RECEIPTS.read}": your app also tells the sender when you've read it. With view-once on, your app always tells everyone what you've seen: that is how messages know when to disappear. Who can manage a server sets it in Server settings → Privacy.` },
    lsList({ label: "Read receipts in your servers", few: 6, empty: { small: true, icon: "checks", text: "You're not in any servers yet." },
      rows: list.sort((a, b) => rank(b) - rank(a)).map((s) => ({ pic: serverPic(s), title: s.name, badges: s.vo ? [{ text: "View-once on", tone: "warn" }] : [], value: RECEIPTS[receiptsMode(s)],
        acts: iCan(s, P.MANAGE_SERVER) ? [{ icon: "gear", label: `Change it in ${s.name}'s settings`, run: () => { openServerSettings(s, "receipts"); } }] : [] })) }));
}
const blockedPart = () => fmLive((again) => {
  const list = DM.social ? Object.values(DM.social.p).filter((r) => r.blk).sort((a, b) => b.bat - a.bat) : [];
  if (!list.length) return fmGroup({ title: "Blocked people" }, fmRow({ title: "Nobody is blocked", icon: "user-x", desc: "Block someone from their profile, a message or Home → Friends. Their messages and friend requests are hidden then." }));
  return fmGroup({ title: "Blocked people", bare: true, desc: "Their messages, direct messages and friend requests are hidden.", badge: String(list.length) },
    lsList({ label: "Blocked people", few: 8, rows: list.map((r) => ({ pic: peerAvatarEl(r.uid, "avatar"), title: peerName(r.uid), sub: r.bat ? `Blocked ${whenText(r.bat, false)}` : "Blocked",
        acts: [{ words: true, label: "Unblock", aria: `Unblock ${peerName(r.uid)}`, fb: { busy: "Unblocking…", done: "Unblocked", fail: "Still blocked" }, run: () => friendUnblock(r.uid).then(() => { setTimeout(again, 700); return "Unblocked"; }) }] })) }));
});
function plainPart() {
  const list = [];
  for (const id of railOrder()) { const s = S.servers.get(id); if (s) for (const c of s.channels.values()) if (c.plain && canSee(s, c.id)) list.push([s, c]); }
  const why = "They are stored as plain text, so tools like Claude can read and post there with the site's public key. They have an open lock in the channel list.";
  if (!list.length) return fmGroup({ title: "Channels that aren't encrypted", more: why }, fmRow({ title: "None", icon: "lock", desc: "Every channel in your servers is encrypted." }));
  return fmGroup({ title: "Channels that aren't encrypted", bare: true, more: why, badge: { text: String(list.length), tone: "warn" }, desc: "Anyone who has this site's public key can read these. Don't put secrets there." },
    lsList({ label: "Channels that aren't encrypted", few: 8, rows: list.map(([s, c]) => ({ icon: "unlock", tone: "warn", title: "#" + c.name, sub: s.name, go: true, run: () => { closeUserSettings(); openServer(s.id, c.id); } })) }));
}
const encryptedPart = () => fmMore({ label: "What is encrypted, and what isn't", icon: "lock" }, fmPoints([
  { icon: "lock", tone: "ok", title: "Encrypted in your browser", text: "Messages, files, your name, profile and status, and the names of servers and channels. Only the people in that server or conversation can read them. In a server that isn't protected, so can anyone with its invite link." },
  { icon: "key", tone: "ok", title: "Your password and recovery code stay here", text: "Your Hive account never sees them, only a stretched form that can't be turned back." },
  { icon: "database", title: "What the database still sees", text: "Random-looking ids, how much is sent, when, and how big it is." }]));

export function usPrivacy(el) {
  el.append(...reachPart(), seenPart(), blockedPart(), receiptsPart(), plainPart(), encryptedPart());
}

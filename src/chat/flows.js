import { clean } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { channelSlug, clearHash, copy, GUEST, inviteUrl, store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { fmGroup } from "../kit/form.js";
import { lsList } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { account } from "../account/accounts.js";
import { addServer, catOf, leaveServer } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { joiningNow, rosterToAll, sendLeave } from "../server/rekey.js";
import { gated, locked, sleep } from "../protected/keys.js";
import { inRoster } from "../protected/wraps.js";
import { quietError } from "../server/role-picker.js";
import { chanIcon } from "../channels/settings.js";
import { chanNameSays } from "../channels/new-channel.js";
import { isPostChan } from "../channels/forums.js";
import { deleteServerFlow, transferFlow } from "../server/members.js";
import { mySaid } from "../people/profiles.js";
import { trackMe } from "./live.js";
import { serverPic } from "../render/render.js";
import { renderMe } from "../render/members.js";
import { openServer } from "../ui/navigation.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { exportChannelFlow } from "./export.js";
import { prefs } from "../settings/prefs.js";
import { setLevel } from "../settings/notify-levels.js";
import { isDmSecret } from "../dm/direct.js";
import { clearChannelFlow, mayClear } from "../channels/clear.js";

// ---------- flows ----------
export async function ensureName() {
  while (!S.name) {
    const n = await ask({ title: "What should people call you?", hint: "Your name is encrypted too: only people in your servers and conversations see it.", label: "Your name", ok: "Save", icon: "user", max: 30, emoji: true, need: true });
    if (n === null) return false;
    if (clean(n, 30)) setName(clean(n, 30));
  }
  return true;
}
// the name I typed: into every server (rosterToAll). nameIs: only what this device calls me
export function setName(n) {
  nameIs(n);
  mySaid(["n"]);
  rosterToAll();
}
export function nameIs(n) {
  S.name = n;
  store.set("hive-name", n);
  renderMe();
  for (const s of S.servers.values()) trackMe(s);
}
// Signed in with no name yet: a new device. It goes by the account's username until one of my servers says what people call me
// (rosterLearn); with a new account it stays my name. Nothing is posted for it. Only a guest's automatic "Guest-1234", which
// is in servers already, really becomes the username.
export function nameFromAccount() {
  const u = clean(account.user, 30);
  if (!u || !account.token) return;
  if (!S.name) nameIs(u); else if (GUEST && /^Guest-\d{4}$/.test(S.name)) setName(u);
}

// Into a server with its secret, or it throws why not. granted: the secret came from someone letting me in through an invite
// (not from an old link). false: nothing happened (no name given, or the server is gone)
export async function joinNow(secret, granted = false) {
  if (await isDmSecret(secret)) { clearHash(); throw quietError("That link is for one of your direct messages, not a server"); } // (direct.js, dmSecrets)
  if (!(await ensureName())) return false;
  joiningNow.add(secret);
  try {
    const known = new Set(S.servers.keys());
    const s = await addServer(secret);
    joiningNow.delete(secret);
    if (s.gone) { clearHash(); return false; }
    // an old secret link to a server that is protected now: it only opens for people who are in it
    if (!granted && !known.has(s.id) && locked(s) && !inRoster(s)) {
      clearHash();
      leaveServer(s);
      throw Object.assign(quietError(`This link is from before ${s.name} was protected, so it lets nobody new in. Ask someone in it for an invite.`), { old: true });
    }
    // a server new to me starts at my default level (Settings → Notifications)
    if (!known.has(s.id) && prefs.notif.d !== "all" && !prefs.notif.s[s.id]) setLevel("s", s.id, prefs.notif.d);
    await openServer(s.id);
    if (!s.chOrder.length && s.name === "Server") toast("Joined, but this server looks empty. Is the link right?");
    return true;
  } finally { joiningNow.delete(secret); }
}
// the same where nothing is open to say it in (a link that was clicked, being let in)
export async function joinSecret(secret, granted = false) {
  try { await joinNow(secret, granted); }
  catch (e) {
    if (!e.quiet) console.error(e);
    if (e.old) dialogBox({ id: "dlgOldLink", title: "This link doesn't work anymore", sub: e.message, icon: "link", tone: "warn" });
    else toast(e.quiet ? e.message : fbText(e, "Couldn't join that server"));
  }
}

// ---- renaming, deleting, leaving: one question each. first: what one may want to do before that (rows; each opens its own window)
const askFirst = (label, ...rows) => { const l = rows.filter(Boolean); return l.length ? () => fmGroup({ title: label, bare: true }, lsList({ label, rows: l })) : null; };
export async function renameServer(s) {
  await ask({ title: "Rename server", label: "Name", pic: serverPic(s, "avatar sm"), value: s.name, ok: "Rename", max: 60, need: true, run: async (n) => {
    if (clean(n, 60) !== s.name) await sendGov(s, { k: "rename-server", name: clean(n, 60) });
  }, fb: { busy: "Renaming…", done: "Renamed", fail: "Not renamed" } });
}
export async function leaveFlow(s) {
  const own = isOwner(s), others = [...s.g.roster].filter(([uid, r]) => uid !== s.me && !r.left).length;
  if (!(await confirmBox({ title: `Leave ${s.name}?`, pic: serverPic(s, "avatar sm"), ok: "Leave server",
    text: (gated(s) ? "To come back you need a new invite." : "The only way back in is its invite link.") + (own ? " You stay its owner." : ""),
    extra: askFirst("Before you go",
      own && others > 0 && { icon: "crown", title: "Make someone else the owner", sub: "As long as you own it, nobody else can protect it, hand it over or delete it.", go: true, run: (e) => { transferFlow(s, e.currentTarget.closest(".ls-row")); } },
      own && !others && { icon: "trash", title: "Delete it instead", sub: "Nobody else is in it.", go: true, run: () => { deleteServerFlow(s); } },
      !gated(s) && iCan(s, P.CREATE_INVITE) && { icon: "link", title: "Copy its invite link", sub: "To come back later.", run: () => copy(inviteUrl(s.secret), "Invite link copied. Keep it private: whoever has it can read everything") }),
    run: () => Promise.race([sleep(8000), sendLeave(s).catch((e) => console.error(e))]), fb: { busy: "Leaving…", done: "You left" } }))) return; // (off the member list; without internet I leave all the same)
  leaveServer(s);
}
export async function renameChannel(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: "Rename channel", label: "Name", icon: chanIcon(s, ch), value: ch.name, ok: "Rename", max: 40, need: true, live: (v) => chanNameSays(s, v, chId), run: async (n) => {
    if (channelSlug(n) !== ch.name) await sendGov(s, { k: "rename-channel", id: chId, name: channelSlug(n) });
  }, fb: { busy: "Renaming…", done: "Renamed", fail: "Not renamed" } });
}
export async function setTopic(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: `Topic of #${ch.name}`, hint: "Beside the name, at the top of the channel. Leave it empty for none.", icon: "text", value: ch.topic || "", placeholder: "What is this channel for?", ok: "Save", max: 200, emoji: true, run: async (t) => {
    if (clean(t, 200) !== (ch.topic || "")) await sendGov(s, { k: "topic", id: chId, topic: clean(t, 200) });
  }, fb: { done: "Saved", fail: "Topic not set" } });
}
export async function deleteChannel(s, chId) {
  const ch = s.channels.get(chId);
  await confirmBox({ title: `Delete #${ch.name}?`, text: `It disappears for everyone in ${s.name}, with everything in it. This can't be undone.`, ok: "Delete channel",
    extra: askFirst("Before that",
      !isPostChan(s, chId) && { icon: "download", title: "Export the messages", sub: "As a file on this device.", go: true, run: () => { exportChannelFlow(s, chId); } },
      gated(s) && mayClear(s, chId) && { icon: "broom", title: "Clear it", sub: "That takes the messages off the database too. Deleting only the channel leaves them there, encrypted.", go: true, run: () => { clearChannelFlow(s, chId); } }),
    run: () => sendGov(s, { k: "delete-channel", id: chId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

export async function renameCategory(s, catId) {
  const c = s.cats.get(catId);
  await ask({ title: "Rename category", label: "Name", icon: "folder", value: c.name, ok: "Rename", max: 40, need: true, run: async (n) => {
    if (clean(n, 40) !== c.name) await sendGov(s, { k: "rename-category", id: catId, name: clean(n, 40) });
  }, fb: { busy: "Renaming…", done: "Renamed", fail: "Not renamed" } });
}
export async function deleteCategory(s, catId) {
  const c = s.cats.get(catId), n = s.chOrder.filter((id) => catOf(s, id) === catId).length;
  await confirmBox({ title: `Delete the category ${c.name}?`, text: n ? `Only the heading goes. ${n === 1 ? "The channel in it stays" : `The ${n} channels in it stay`}, without a category.` : "There is no channel in it.", ok: "Delete category",
    run: () => sendGov(s, { k: "delete-category", id: catId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

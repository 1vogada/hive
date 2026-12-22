import { clean } from "../shared/basics.js";
import { CH_MODES } from "../shared/messages.js";
import { channelSlug, clearHash, GUEST, rand, secretFrom, store, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { account } from "../account/accounts.js";
import { addServer, createServer, leaveServer, sendMeta } from "../server/lifecycle.js";
import { joiningNow, rosterSync } from "../server/rekey.js";
import { locked, protAvailable } from "../protected/keys.js";
import { inRoster } from "../protected/wraps.js";
import { inviteFrom } from "../protected/invites.js";
import { joinInvite } from "../protected/joins.js";
import { quietError } from "../server/role-picker.js";
import { CH_TYPES } from "../channels/forums.js";
import { copyable } from "../server/copy-layout.js";
import { aiPicker } from "../server/ai-modes.js";
import { trackMe } from "./live.js";
import { cur } from "../render/render.js";
import { placeChannel } from "../render/sidebar.js";
import { renderMe } from "../render/members.js";
import { openChannel, openServer } from "../ui/navigation.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { MODE_INFO } from "../channels/notify-types.js";
import { prefs } from "../settings/prefs.js";
import { setLevel } from "../settings/notify-levels.js";
import { isDmSecret } from "../dm/direct.js";
import { allowPlain } from "../channels/encrypt.js";

// ---------- flows ----------
export async function ensureName() {
  while (!S.name) {
    const n = await ask({ title: "What should people call you?", hint: "Your name is encrypted too, only people in your servers see it.", placeholder: "Your name", ok: "Save", max: 30 });
    if (n === null) return false;
    if (clean(n, 30)) setName(clean(n, 30));
  }
  return true;
}
export function setName(n) {
  S.name = n;
  store.set("hive-name", n);
  renderMe();
  for (const s of S.servers.values()) { trackMe(s); rosterSync(s); }
}
// Signed in with no name yet (a new device, or a guest's automatic "Guest-1234"): the account's
// username becomes the name, saved like any other. Edit profile still changes it.
export function nameFromAccount() {
  const u = clean(account.user, 30);
  if (!u || !account.token) return;
  if (S.name && !(GUEST && /^Guest-\d{4}$/.test(S.name))) return;
  setName(u);
}
export async function editName() {
  const n = await ask({ title: "Your name", value: S.name, ok: "Save", max: 30 });
  if (n && clean(n, 30)) setName(clean(n, 30));
}

// like: a server to start from (the server menu's "New server like this one…")
export async function createFlow(like = null) {
  if (!(await ensureName())) return;
  // always protected when this Hive's database has setup-servers.sql. The choice is hidden: only
  // localStorage["hive-allow-unprotected"] = "1" (set by hand in the browser console) shows the tick box
  const prot = await protAvailable();
  const choose = prot && localStorage.getItem("hive-allow-unprotected") === "1";
  const from = copyable(), pre = from.includes(like) ? like : null; // (also a button's click event)
  const r = await ask({ title: "Name your server", value: pre ? clean(pre.name + " 2", 60) : `${S.name}'s server`,
    select: from.length ? { label: "Channels and roles", value: pre ? pre.id : "", options: [["", "Start empty"], ...from.map((s) => [s.id, "Same as " + s.name])] } : null, ok: "Create",
    hint: prot ? "" : "Protected servers (invites that expire, real kicks and bans) need setup-servers.sql in the database first.",
    check: choose ? "Protected (recommended): invites that expire or can be revoked, real kicks and bans" : null, checked: true });
  if (r === null) return;
  const n = typeof r === "string" ? r : r.value;
  if (!n || !clean(n, 60)) return;
  try { await createServer(clean(n, 60), prot && (!choose || (typeof r === "object" && r.checked)), (typeof r === "object" && r.choice && S.servers.get(r.choice)) || null); }
  catch (e) { console.error(e); toast(e.code === "setup" ? e.message : fbText(e, "Server not created")); }
}
export async function joinFlow() {
  const link = await ask({ title: "Join a server", hint: "Paste the invite link you got.", placeholder: "https://…#…", ok: "Join", max: 500 });
  if (!link) return;
  const inv = inviteFrom(link); // a protected server's invite: <page>#i.<…>
  if (inv) return joinInvite(inv);
  const secret = secretFrom(link);
  if (!secret) return toast("That doesn't look like a full invite link");
  await joinSecret(secret);
}
// granted: the secret came from someone letting me in through an invite (not from an old link)
export async function joinSecret(secret, granted = false) {
  if (await isDmSecret(secret)) { clearHash(); return toast("That link is for one of your direct messages, not a server"); } // (direct.js, dmSecrets)
  if (!(await ensureName())) return;
  joiningNow.add(secret);
  try {
    const known = new Set(S.servers.keys());
    const s = await addServer(secret);
    joiningNow.delete(secret);
    if (s.gone) { clearHash(); return; }
    // an old secret link to a server that is protected now: it only opens for people who are in it
    if (!granted && !known.has(s.id) && locked(s) && !inRoster(s)) {
      clearHash();
      leaveServer(s);
      return confirmBox({ title: "This link doesn't work anymore", text: `${s.name} is a protected server now: old invite links don't let new people in. Ask someone in it for a new invite.`, ok: "OK" });
    }
    // a server new to me starts at my default level (Settings → Notifications)
    if (!known.has(s.id) && prefs.notif.d !== "all" && !prefs.notif.s[s.id]) setLevel("s", s.id, prefs.notif.d);
    await openServer(s.id);
    if (!s.chOrder.length && s.name === "Server") toast("Joined, but this server looks empty. Is the link right?");
  } catch (e) { console.error(e); toast(fbText(e, "Couldn't join that server")); }
  finally { joiningNow.delete(secret); }
}

export async function renameServer(s) {
  await ask({ title: "Rename server", value: s.name, ok: "Save", run: async (n) => {
    if (clean(n, 60) && clean(n, 60) !== s.name) await sendGov(s, { k: "rename-server", name: clean(n, 60) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
export async function leaveFlow(s) {
  if (!(await confirmBox({ title: `Leave ${s.name}?`, text: "You can only get back in with the invite link.", ok: "Leave" }))) return;
  await sendMeta(s, { k: "leave" }).catch((e) => console.error(e)); // off the member list
  leaveServer(s);
}
export async function renameChannel(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: "Rename channel", value: ch.name, ok: "Save", max: 40, run: async (n) => {
    if (n && channelSlug(n) !== ch.name) await sendGov(s, { k: "rename-channel", id: chId, name: channelSlug(n) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
export async function setTopic(s, chId) {
  const ch = s.channels.get(chId);
  await ask({ title: `Topic for #${ch.name}`, hint: "Shows next to the channel name. Leave empty to clear it.", value: ch.topic || "", ok: "Save", max: 200, run: async (t) => {
    if (clean(t, 200) !== (ch.topic || "")) await sendGov(s, { k: "topic", id: chId, topic: clean(t, 200) });
  }, fb: { done: "Saved", fail: "Topic not set" } });
}
export async function deleteChannel(s, chId) {
  const ch = s.channels.get(chId);
  await confirmBox({ title: `Delete #${ch.name}?`, text: `It disappears for everyone in ${s.name}.`, ok: "Delete",
    run: () => sendGov(s, { k: "delete-channel", id: chId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

export async function addCategoryFlow(s = cur(), chId = null) {
  if (!s) return;
  const id = rand(12);
  const n = await ask({ title: "New category", hint: chId ? "" : "Drag channels into it, or use Move to category on a channel.", placeholder: "Category name", ok: "Create", max: 40, run: async (v) => {
    if (!clean(v, 40)) throw quietError("give it a name");
    await sendGov(s, { k: "category", id, name: clean(v, 40) });
  }, fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
  if (n && chId) await placeChannel(s, chId, { cat: id, end: true });
}
export async function renameCategory(s, catId) {
  const c = s.cats.get(catId);
  await ask({ title: "Rename category", value: c.name, ok: "Save", max: 40, run: async (n) => {
    if (clean(n, 40) && clean(n, 40) !== c.name) await sendGov(s, { k: "rename-category", id: catId, name: clean(n, 40) });
  }, fb: { done: "Renamed", fail: "Not renamed" } });
}
export async function deleteCategory(s, catId) {
  const c = s.cats.get(catId);
  await confirmBox({ title: `Delete category ${c.name}?`, text: "Only the category goes. Its channels stay, without a category.", ok: "Delete",
    run: () => sendGov(s, { k: "delete-category", id: catId }), fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}

export async function addChannelFlow(s = cur(), plain = false, cat = null, ann = false, type = "text") {
  if (!s) return;
  const kind = CH_TYPES[type] && type !== "text" ? type : null; // forum / media channel (channel features)
  const id = rand(12);
  const picker = plain || s.dm ? null : aiPicker(s, { open: !ann && !kind && allowPlain() }); // who can read it (AI modes; "Open" hidden: encrypting an open channel)
  const make = async (r) => {
    const name = typeof r === "string" ? r : r.value;
    const mode = picker ? picker.value() : plain ? "open" : "none";
    const isPlain = mode === "open";
    if (!clean(name, 40)) throw quietError("give it a name");
    const meta = { k: "channel", id, name: channelSlug(name) };
    if (isPlain) meta.plain = true;
    if (mode === "members" && s.g && s.g.prot) meta.ai = "members"; // AI + users (left out: user only) (AI modes)
    if (ann && !isPlain) meta.ann = true; // announcement channel (older clients see a normal one)
    if (kind && !isPlain) meta.type = kind; // forum / media channel (older clients see a text channel)
    if (typeof r === "object" && r.choice && r.choice !== "normal" && CH_MODES.includes(r.choice)) meta.mode = r.choice;
    if (cat && s.cats.has(cat)) meta.cat = cat; // older clients ignore this and list it without a category
    await sendGov(s, meta);
  };
  const r = await ask({
    title: plain ? "New Claude channel" : ann ? "New announcement channel" : kind ? `New ${kind} channel` : "New channel",
    hint: plain ? "Open: NOT encrypted. Anyone with the app's public key can read and post here, Claude included. Never put secrets in it."
      : ann ? "Only people with Manage server or Manage channels can post in it. Everyone else reads and reacts." : kind ? CH_TYPES[kind].hint : "",
    placeholder: plain ? "claude" : "new-channel", value: plain ? "claude" : "", ok: "Create", max: 40,
    extra: picker,
    select: { label: "Notifications", value: "normal", options: CH_MODES.map((k) => [k, MODE_INFO[k].choice]) },
    run: make, fb: { busy: "Creating…", done: "Created", fail: "Not created" },
  });
  if (r === null || !s.channels.has(id)) return;
  if (S.current !== s.id) await openServer(s.id, id); else await openChannel(s, id);
}

import { clean } from "../shared/basics.js";
import { isTouch, rand, store, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { deriveServer, sha256hex } from "../core/crypto.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { fmField } from "../kit/form.js";
import { lsPick, nameOrder } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { addServer, leaveServer, sendMeta } from "../server/lifecycle.js";
import { isOwner } from "../server/governance.js";
import { joiningNow, nameOf, rosterSync } from "../server/rekey.js";
import { hasKey, PROT, protAvailable, serverRpc } from "../protected/keys.js";
import { postKeyRows, rotateKey } from "../protected/wraps.js";
import { grantMember } from "../protected/invite-dialog.js";
import { protTransfer } from "../protected/deletes.js";
import { quietError } from "../server/role-picker.js";
import { renderLog } from "../render/log.js";
import { openServer } from "../ui/navigation.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { ensureName } from "../chat/flows.js";
import { DM, DM_GROUP_MAX, friendsList, nowMs, peerOf, socialSave } from "./friends.js";
import { dmChan, dmLoad } from "./direct.js";
import { groupMembers, peerAvatarEl, peerName } from "./names.js";
import { inboxSend } from "./inbox.js";
import { homeSoon, openHome } from "./home.js";

// --- group DMs
export async function groupCreate(uids, name) {
  if (!(await ensureName())) throw quietError("set your name first");
  const people = uids.map((u) => peerOf(u)).filter((r) => r && r.st === "friend" && !r.blk && r.ek).slice(0, DM_GROUP_MAX - 1);
  if (!people.length) throw new Error("pick at least one friend");
  const label = clean(name, 60) || clean([S.name, ...people.map((r) => peerName(r.uid, true))].join(", "), 60); // (everyone in the group sees it: no private nicknames)
  const secret = rand(32), d = await deriveServer(secret), prot = await protAvailable();
  let keys = null, s = null;
  try {
    if (prot) {
      keys = { k: {}, m: { 0: rand(32) }, o: rand(32) };
      await serverRpc("hive_server_register", {
        p_proof: d.proof, p_epoch: 0, p_write_hash: await sha256hex(d.wt0), p_manage_hash: await sha256hex(keys.m[0]),
        p_owner_hash: await sha256hex(keys.o), p_knock_room: d.knockRoom, p_knock_hash: await sha256hex(d.knockToken),
      });
      store.set("hive-keys-" + d.id, JSON.stringify(keys));
      PROT.creating.add(d.id);
    }
    DM.social.g[d.id] = { sec: secret, n: label, at: nowMs(), gone: 0 };
    socialSave();
    try {
      s = await addServer(secret, label, Date.now(), { dm: { kind: "group" } });
      await sendMeta(s, { k: "genesis", name: label });
      if (prot) await postKeyRows(s, 0, [{ u: s.me, ek: ID.ek, x: { e: 0, m: keys.m[0], o: keys.o } }], { k: "protect", pid: s.pid });
    } finally { PROT.creating.delete(d.id); if (s) s.preProt = false; }
    await sendMeta(s, { k: "channel", id: rand(12), name: "chat" });
    await rosterSync(s);
  } catch (e) { // half a group, with nobody asked into it yet, is of no use: it goes, and a second try starts from the beginning
    if (s) leaveServer(s); else if (DM.social.g[d.id]) { DM.social.g[d.id].gone = nowMs(); socialSave(); }
    store.del("hive-keys-" + d.id);
    throw e;
  }
  const missed = [];
  for (const r of people) await groupInvite(s, r).catch((e) => { console.error(e); missed.push(peerName(r.uid)); });
  await openServer(s.id);
  return missed.length ? `Group made, but ${missed.join(", ")} couldn't be added yet`
    : prot ? "Group made" : "Group made (setup-servers.sql isn't run: removing someone can't lock them out)";
}
// the current key for them (after a key change), then the secret through their inbox
export async function groupInvite(s, r) {
  if (s.g.prot && s.g.epoch > 0) await grantMember(s, r.uid, r.ek, false);
  await inboxSend(r.uid, r.ek, { k: "gdm", n: S.name, ek: ID.ek, sec: s.secret, gn: s.name });
}
export function groupEnsure(id, g, fresh = false) {
  if (S.servers.has(id)) return Promise.resolve(S.servers.get(id));
  if (DM.loading.has(id)) return DM.loading.get(id);
  const job = (async () => {
    if (fresh) joiningNow.add(g.sec); // let in again after a kick: selfRemoved waits for my new roster entry
    let s;
    try { s = await addServer(g.sec, g.n || "Group", Date.now(), { dm: { kind: "group" } }); }
    finally { if (fresh) joiningNow.delete(g.sec); }
    await dmLoad(s);
    return s;
  })().finally(() => DM.loading.delete(id));
  DM.loading.set(id, job);
  return job;
}
// a group's history again (after a block or unblock: rows are filtered as they come in)
export function groupReload(uid) {
  for (const s of S.servers.values()) {
    if (!s.dm || s.dm.kind !== "group" || !s.g || !s.g.roster.has(uid)) continue;
    const ch = dmChan(s);
    if (!ch) continue;
    s.msgs.delete(ch);
    dmLoad(s).then(() => { if (S.current === s.id) renderLog(); }).catch((e) => console.error(e));
  }
}
export async function groupAddFlow(s) {
  if (!isOwner(s)) return toast("Only the group's owner can add people");
  const inside = new Set(groupMembers(s).map((r) => r.uid));
  const room = DM_GROUP_MAX - inside.size;
  if (room <= 0) return toast(`A group has at most ${DM_GROUP_MAX} people`);
  await pickFriendsDialog({ title: `Add people to ${s.name}`, icon: "user-plus", ok: "Add", max: room, exclude: inside, fb: { busy: "Adding…", done: "Added", fail: "Not added" }, run: async (res) => {
    for (const uid of res.uids) { const r = peerOf(uid); if (r && r.ek) await groupInvite(s, r); }
    return res.uids.length === 1 ? `${peerName(res.uids[0])} was added` : `${res.uids.length} people were added`;
  } });
}
export async function groupRemove(s, uid) {
  const n = nameOf(s, uid);
  await confirmBox({
    title: `Remove ${n} from ${s.name}?`, ok: "Remove", icon: "user-minus", fb: { busy: "Removing…", done: "Removed", fail: "Not removed" },
    text: s.g.prot ? "The group gets a new key: they can't read or post anything new." : "setup-servers.sql isn't run here, so they keep the key: only honest apps stop showing them.",
    run: async () => { await sendGov(s, { k: "kick", uid }); if (s.g.prot) await rotateKey(s); },
  });
}
// the owner leaves and the group goes on: the member who joined first owns it ("": I'm not its owner, or I'm alone in it)
const groupHeir = (s) => { const l = isOwner(s) ? groupMembers(s).filter((r) => r.uid !== s.me).sort((a, b) => String(a.joined).localeCompare(String(b.joined))) : []; return l.length ? l[0].uid : ""; };
export async function groupLeave(s) {
  const next = groupHeir(s);
  await confirmBox({
    title: `Leave ${s.name}?`, text: next ? `The group goes on, and ${nameOf(s, next)} owns it then. You only get back in when they add you again.` : isOwner(s) ? "You are the last one in it, so nobody can add you again." : "You only get back in when its owner adds you again.", ok: "Leave group", fb: { busy: "Leaving…", done: "Left", fail: "Not left" },
    run: async () => {
      const to = groupHeir(s);
      if (to) {
        if (s.g.prot) await protTransfer(s, to);
        await sendGov(s, { k: "owner", uid: to });
      }
      s.rosterBusy = true; // rosterSync must not join me again before I'm gone
      try { await sendMeta(s, { k: "leave" }); } catch (e) { s.rosterBusy = false; throw e; }
      setTimeout(() => leaveServer(s), 650); // after the dialog showed it worked
    },
  });
}
export async function groupRename(s) {
  await ask({ title: "Rename group", label: "Name", hint: "Everyone in the group sees it.", value: s.name, ok: "Save", max: 60, need: true, fb: { busy: "Saving…", done: "Renamed", fail: "Not renamed" },
    run: async (v) => { const n = clean(v, 60); if (n && n !== s.name) await sendGov(s, { k: "rename-server", name: n }); } });
}
// govChanged's hook: the list and the header follow names; the owner changes the key after someone left
export function dmGovChanged(s) {
  if (s.dm.kind === "dm") { const n = peerName(s.dm.uid); if (s.name !== n) s.name = n; }
  else if (groupLeftWithKey(s) && !s.leaveRot) {
    // a moment later and only if still needed: the owner's other devices see the same leave (one wins
    // in the database, the others are refused and pick up its key event)
    s.leaveRot = setTimeout(() => {
      s.leaveRot = 0;
      if (groupLeftWithKey(s)) rotateKey(s).catch((e) => console.warn("group key change after a leave:", e.message));
    }, 400 + Math.random() * 3000);
  }
  homeSoon();
}
// a group I own where someone left on their own but still has the current key
function groupLeftWithKey(s) {
  const g = s.g;
  if (!g || !g.prot || !isOwner(s) || s.rotating || !s.ready || s.gone || !hasKey(s, g.epoch)) return false;
  return [...g.roster.values()].some((r) => r.left && !r.kicked && r.uid !== s.me && !g.moved.has(r.uid) && (g.access.get(r.uid) ?? -1) >= g.epoch);
}
// friends (at most max) to add to a group, or to start one with; exclude: who is in it already. run({uids, name}) does it;
// what it gives back is on the button
function pickFriendsDialog({ title, sub, icon, ok, max, exclude = new Set(), name = false, run, fb = {} }) {
  const on = new Set(), list = friendsList().filter((r) => !exclude.has(r.uid)).sort((a, b) => nameOrder(peerName(a.uid), peerName(b.uid)));
  const none = !friendsList().length ? { title: "No friends yet", text: "A group is made of friends, so add someone first." } : { title: "All your friends are in it already", text: "Add someone new as a friend first." };
  const nameIn = name && list.length > 0 && fmField({ label: "Group name", optional: true, max: 60, placeholder: "Everyone sees it" });
  const pick = lsPick({ on, search: list.length > 0 && "Find a friend", label: "Friends", empty: { icon: "users", ...none, act: { label: "Add a friend", icon: "user-plus", run: () => { w.close(null); DM.tab = "add"; openHome(); } } },
    items: list.map((r) => ({ value: r.uid, label: peerName(r.uid), pic: () => peerAvatarEl(r.uid) })),
    pick: (it) => {
      if (on.has(it.value)) on.delete(it.value); else if (on.size >= max) return toast(`At most ${max}`); else on.add(it.value);
      w.set({ sub: count() });
      return w.ready(on.size > 0, "Pick someone first");
    } });
  const count = () => (on.size ? `${on.size} of up to ${max} picked` : sub || `Up to ${max} people`);
  const w = dialogBox({ id: "dlgPickFriends", title, sub: count(), icon, size: "md", body: [nameIn, pick], focus: () => (isTouch ? null : pick.input),
    acts: [{ label: "Cancel", close: true }, { label: ok, primary: true, off: "Pick someone first", fb, run: async () => {
      const want = { uids: [...on], name: nameIn ? clean(nameIn.value, 60) : "" };
      return (await run(want)) || want;
    } }] });
  return w.done;
}
export async function groupCreateFlow() {
  await pickFriendsDialog({ title: "New group", icon: "users", ok: "Create group", max: DM_GROUP_MAX - 1, name: true, run: (res) => groupCreate(res.uids, res.name), fb: { busy: "Creating…", done: "Created", fail: "Not created" } });
}

import { clean, enc, UID_RE } from "../shared/basics.js";
import { EK_RE } from "../shared/keys.js";
import { DEMO } from "../core/constants.js";
import { b64u, hex, rand, store, unb64u } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { canon, ECDSA_SIG, ID, importPk } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmPoints } from "../kit/form.js";
import { account, accountRpc } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { nameOf } from "../server/rekey.js";
import { PROT, protAvailable, sleep } from "../protected/keys.js";
import { quietError } from "../server/role-picker.js";
import { rosterOf } from "../people/profiles.js";
import { confirmBox } from "../ui/dialogs.js";
import { ensureName } from "../chat/flows.js";
import { prefs } from "../settings/prefs.js";
import { DIR_PUB, DM, nowMs, peerOf, socialApply, socialSave } from "./friends.js";
import { blockedBy, dmDbBlock, tokOk } from "./direct.js";
import { peerName } from "./names.js";
import { inboxSend, mfHashes } from "./inbox.js";
import { groupReload } from "./groups.js";

// --- friend actions
// The friend actions resolve with what to say when it worked and throw (readable) when it didn't, for
// withFeedback (socialDo: a toast; a button: busy → done / the reason next to it)
export async function friendAdd(uid, ek, name, via = "server") {
  if (!DM.social) throw new Error("not ready yet, try again in a moment");
  if (uid === ID.uid) throw new Error("that's you");
  const r = peerOf(uid, true);
  if (r.blk) throw new Error(`you blocked ${name || peerName(uid)}. Unblock them first`);
  if (blockedBy(r)) throw new Error(`${peerName(uid)} blocked you, so the request can't be sent`);
  if (r.st === "friend") return `You're already friends with ${peerName(uid)}`;
  if (r.st === "in") return friendAccept(uid);
  if (EK_RE.test(ek || "")) r.ek = ek;
  if (name && !r.n) r.n = clean(name, 30);
  if (!r.ek) throw new Error(`${peerName(uid)} needs to open a newer Hive first`);
  if (!(await ensureName())) throw quietError("set your name first");
  const was = { st: r.st, at: r.at, via: r.via };
  r.st = "out"; r.at = nowMs(); r.via = via;
  socialSave();
  try { await inboxSend(uid, r.ek, { k: "freq", n: S.name, ek: ID.ek, via, mf: await mfHashes(uid) }); }
  catch (e) { Object.assign(r, was); socialSave(); throw e; }
  return `Friend request sent to ${peerName(uid)}`;
}
export const socialDo = (btn, fn, o = {}) => withFeedback(btn, fn, { busy: "Sending…", done: "Done", fail: "Didn't work", ...o });
export async function friendAccept(uid) {
  const r = peerOf(uid);
  if (!r || r.st !== "in") return `You and ${peerName(uid)} are friends`;
  if (!(await ensureName())) throw quietError("set your name first");
  const was = r.at;
  r.st = "friend"; r.at = nowMs();
  socialSave();
  try { await inboxSend(uid, r.ek, { k: "facc", n: S.name, ek: ID.ek }); }
  catch (e) { r.st = "in"; r.at = was; socialSave(); throw e; }
  socialApply();
  return `You and ${peerName(uid)} are friends now`;
}
// decline an incoming request, cancel mine, or remove a friend. They hear about it (fdrop), so their side
// matches; a decline just makes my request disappear on their screen. Mine changes first: telling them is
// best effort (a request I cancelled while offline is answered with another fdrop if they accept it).
export async function friendDrop(uid, why = "remove") {
  const r = peerOf(uid);
  if (!r || r.st === "none") return "";
  const go = async () => {
    r.st = "none"; r.at = nowMs(); r.note = "";
    socialSave(); socialApply();
    await inboxSend(uid, r.ek, { k: "fdrop" }).catch((e) => console.error(e));
    return why === "remove" ? `${peerName(uid)} is no longer your friend` : why === "cancel" ? "Request cancelled" : "Request ignored";
  };
  if (why !== "remove") return go();
  await confirmBox({ title: `Remove ${peerName(uid)}?`, text: "You stop being friends. Your direct messages stay.", ok: "Remove friend", icon: "user-minus", run: go, fb: { busy: "Removing…", done: "Removed", fail: "Not removed" } });
  return "";
}
// name: what they call themselves (kept with the block); shown: what I call them
export async function friendBlock(uid, name, shown = "") {
  const r = peerOf(uid, true);
  if (!r || r.blk) return;
  const locks = (await protAvailable()) || PROT.sql == null; // (no answer from the database: Block itself says so)
  await confirmBox({
    title: `Block ${shown || name || peerName(uid)}?`, ok: "Block", fb: { busy: "Blocking…", done: "Blocked", fail: "Not blocked" },
    extra: () => fmPoints([
      { icon: "bell", text: "They're told, and stop being your friend." },
      locks ? { icon: "lock", text: "The database stops taking anything in your direct messages, from them and from you, until you unblock them." }
        : { icon: "warn", tone: "warn", text: "They're only hidden: this Hive's database isn't set up for more (setup-servers.sql), so they could still add messages to your conversation. You never see them." },
      { icon: "eye-off", text: "Their friend requests and their messages in groups are hidden, on all your devices (with a Hive account)." },
    ]),
    run: async () => {
      if (!r.n && name) r.n = clean(name, 30);
      const prev = { blk: r.blk, bat: r.bat, bt: r.bt };
      if (!tokOk(r.bt)) r.bt = { o: rand(32), w: rand(32), m: rand(32), k: rand(32) }; // kept first: a retry (or another device) uses the same
      r.blk = true; r.bat = nowMs();
      socialSave();
      let db;
      try { db = await dmDbBlock(r, true); } catch (e) { Object.assign(r, prev); socialSave(); throw e; }
      if (!db) r.bt = null; // only hidden
      if (r.st !== "none") { r.st = "none"; r.at = nowMs(); }
      socialSave(); socialApply();
      groupReload(uid);
      if (r.ek) inboxSend(uid, r.ek, { k: "blk", n: S.name }).catch((e) => console.error(e));
      return db ? "Blocked" : "Blocked (only hidden)";
    },
  });
}
export async function friendUnblock(uid) {
  const r = peerOf(uid);
  if (!r || !r.blk) return "";
  await dmDbBlock(r, false); // our DM's own tokens again (throws: still blocked, try again)
  r.blk = false; r.bat = nowMs(); r.bt = null;
  socialSave(); socialApply();
  groupReload(uid);
  if (r.ek) inboxSend(uid, r.ek, { k: "unblk", n: S.name }).catch((e) => console.error(e));
  return `${peerName(uid)} is unblocked`;
}
// ---- the friend part of the menus about someone: a member's, a friend's and a direct message's (c: menus/member.js)
// how it stands between us: "" (that's me, or not known yet) | "none" | "out" | "in" | "friend" | "blocked"
export function friendSt(c) {
  if (!DM.social || !c.signed || c.me) return "";
  const r = peerOf(c.uid);
  return !r ? "none" : r.blk ? "blocked" : r.st;
}
menuAdd(["member", "friend", "dm"], "main", { id: "friend", name: "Add friend", short: "Friend", icon: "user-plus", at: 60, make: (c) => ({
  none: [{ run: () => socialDo(null, () => friendAdd(c.uid, c.ek, c.name, "server"), { done: "Friend request sent", fail: "Request not sent" }) }],
  out: [{ label: "Cancel friend request", icon: "user-x", run: () => socialDo(null, () => friendDrop(c.uid, "cancel"), { fail: "Not cancelled" }) }],
  in: [{ label: "Accept friend request", icon: "check", run: () => socialDo(null, () => friendAccept(c.uid), { fail: "Not accepted" }) },
    { id: "friend-no", label: "Ignore friend request", icon: "x", run: () => socialDo(null, () => friendDrop(c.uid, "decline")) }],
}[friendSt(c)]) });
menuAdd(["member", "friend", "dm"], "danger", [
  { id: "friend-drop", name: "Remove friend", short: "Unfriend", icon: "user-minus", at: 10, make: (c) => friendSt(c) === "friend" && { danger: true, run: () => friendDrop(c.uid, "remove") } },
  { id: "block", name: "Block", icon: "block", at: 20, make: (c) => { const st = friendSt(c); return st && (st === "blocked" ? { label: "Unblock", icon: "undo", run: () => socialDo(null, () => friendUnblock(c.uid)) } : { danger: true, run: () => friendBlock(c.uid, c.name, c.shown) }); } },
]);
// the profile card's friend button
export function friendCardBtn(s, uid, close) {
  const r = peerOf(uid), st = r ? r.st : "none";
  if (!DM.social || uid === s.me) return null;
  const btn = (text, fn, o) => mkEl("button", { type: "button", text, onclick: (e) => socialDo(e.currentTarget, fn, o) });
  if (r && r.blk) return btn("Unblock", () => friendUnblock(uid), { busy: "Unblocking…", done: "Unblocked" });
  if (st === "friend") return mkEl("button", { type: "button", class: "ghost", itext: "✓ Friends", disabled: true, title: "You're friends" });
  if (st === "out") return mkEl("button", { type: "button", text: "Request sent", disabled: true });
  if (st === "in") return btn("Accept friend", () => friendAccept(uid), { busy: "Accepting…", done: "Friends", fail: "Not accepted" });
  const ro = rosterOf(s, uid);
  return btn("Add friend", () => friendAdd(uid, ro && ro.ek, (ro && ro.name) || nameOf(s, uid), "server"), { done: "Request sent", fail: "Not sent" });
}

// --- the username directory (setup-friends.sql)
const dirMissing = (e) => !!e && (["PGRST202", "42883", "42P01"].includes(e.code) || /could not find the function|hive_dir_/i.test(e.message || ""));
async function friendRpc(fn, args) {
  try {
    const r = DEMO ? await demoFriendRpc(fn, args) : await accountRpc(fn, args);
    DM.dirSql = true;
    return r;
  } catch (e) {
    if (dirMissing(e)) { DM.dirSql = false; throw Object.assign(new Error("Server setup needed: setup-friends.sql hasn't been run on this Hive's database yet. You can still add people from a server you share."), { code: "setup" }); }
    throw e;
  }
}
// my card, while this device uses my account's identity. Only when something in it changed.
export async function dirPublish(force = false) {
  if (!account.token || !idVault.key || !ID.ek || DM.dirSql === false) return;
  const id = store.json("hive-identity", null);
  if (!id || id.acct !== account.user) return;
  const open = prefs.frFrom === "everyone" || prefs.frFrom === "fof";
  const want = [account.user, ID.uid, ID.ek, open].join("|");
  if (!force && store.get(DIR_PUB) === want) return;
  const body = { v: 1, u: account.user, uid: ID.uid, pk: ID.pk, ek: ID.ek, ts: nowMs() };
  const sig = await crypto.subtle.sign(ECDSA_SIG, ID.priv, enc.encode(canon(body) + "|hive/dir/v1"));
  await friendRpc("hive_dir_publish", { p_token: account.token, p_card: { ...body, sig: b64u(new Uint8Array(sig)) }, p_open: open });
  store.set(DIR_PUB, want);
}
// a card from the directory: signed by the key it names, for the username asked about
async function dirCheck(card, user) {
  if (!card || typeof card !== "object" || card.v !== 1 || card.u !== user || !UID_RE.test(card.uid || "") || !EK_RE.test(card.ek || "") || typeof card.sig !== "string") throw new Error("The directory gave back something odd. Try again later.");
  const k = await importPk(card.pk);
  if (!k || k.uid !== card.uid) throw new Error("The directory entry doesn't match its key.");
  const { sig, ...body } = card;
  let ok = false;
  try { ok = await crypto.subtle.verify(ECDSA_SIG, k.key, unb64u(sig), enc.encode(canon(body) + "|hive/dir/v1")); } catch {}
  if (!ok) throw new Error("The directory entry's signature doesn't check out.");
  return card;
}
export async function friendByName(raw) {
  const user = String(raw || "").trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.-]{3,24}$/.test(user)) throw new Error("Usernames are 3 to 24 characters: letters, numbers, dot, dash or underscore.");
  if (!account.token) throw Object.assign(new Error("Adding friends by username needs a Hive account: sign in first. You can always add people from a server you share (click their name)."), { code: "signin" });
  if (user === account.user) throw new Error("That's your own username.");
  await dirPublish().catch(() => {}); // so they can find me back
  const found = await friendRpc("hive_dir_lookup", { p_token: account.token, p_username: user });
  if (found == null) throw new Error("Nobody with that username takes friend requests by username. Check the spelling, or add them from a server you share.");
  const card = await dirCheck(found, user);
  if (card.uid === ID.uid) throw new Error("That's you (this device uses that account's identity).");
  const r = peerOf(card.uid, true);
  if (!r.n) r.n = user;
  await friendAdd(card.uid, card.ek, user, "name");
  return peerOf(card.uid);
}
// demo stand-in for setup-friends.sql (localStorage "hive-demo-dir", the demo accounts for sessions);
// localStorage["hive-demo-nofriends"] = "1" acts as if the file wasn't run
async function demoFriendRpc(fn, a) {
  await sleep(60);
  if (localStorage.getItem("hive-demo-nofriends")) { const e = new Error("Could not find the function public." + fn); e.code = "PGRST202"; throw e; }
  const acc = store.json("hive-demo-accounts", null) || {}, users = acc.users || {}, sessions = acc.sessions || {};
  const db = store.json("hive-demo-dir", null) || {};
  db.dir ||= {}; db.look ||= {};
  const raise = (m, code) => { const e = new Error(m); e.code = code || "P0001"; throw e; };
  const need = async () => {
    const t = a.p_token;
    const s = typeof t === "string" && /^[0-9a-f]{64}$/.test(t) ? sessions[hex(await crypto.subtle.digest("SHA-256", enc.encode(t)))] : null;
    if (!s || s.exp < Date.now() || !users[s.u]) raise("You are signed out. Please sign in again.", "28000");
    return s.u;
  };
  const save = () => store.set("hive-demo-dir", JSON.stringify(db));
  switch (fn) {
    case "hive_dir_publish": {
      const n = await need(), c = a.p_card;
      if (!c || typeof c !== "object" || Array.isArray(c) || JSON.stringify(c).length > 2048) raise("Bad directory card.");
      if (c.u !== n || !UID_RE.test(c.uid || "") || !EK_RE.test(c.ek || "") || typeof c.pk !== "string" || c.pk.length !== 87 || typeof c.sig !== "string") raise("Bad directory card.");
      db.dir[n] = { card: c, open: a.p_open === true, at: Date.now() }; save();
      return { ok: true };
    }
    case "hive_dir_unpublish": { const n = await need(); delete db.dir[n]; save(); return { ok: true }; }
    case "hive_dir_lookup": {
      const n = await need(), now = Date.now();
      const l = (db.look[n] || []).filter((t) => t > now - 86400e3);
      if (l.filter((t) => t > now - 600000).length >= 30 || l.length >= 200) raise("Too many username lookups. Wait a few minutes and try again.");
      l.push(now); db.look[n] = l; save();
      const want = String(a.p_username || "").trim().toLowerCase(), d = db.dir[want];
      if (!d || !d.open || !users[want]) return null;
      return d.card;
    }
  }
  raise("Could not find the function public." + fn, "PGRST202");
}

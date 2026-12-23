import { clean, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { nickWhy } from "../shared/gov-rules.js";
import { store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { refusalText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { menuAdd } from "../kit/menu-parts.js";
import { account, accountRpc, worked } from "../account/accounts.js";
import { accOwnsDevice, idVault } from "../account/vault.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { renderGovHead } from "../server/legacy-claim.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { memberByName, srvName } from "./profiles.js";
import { cur, curChannel, renderSide } from "../render/render.js";
import { renderHead, scheduleRender } from "../render/log.js";
import { renderMembers } from "../render/members.js";
import { ask } from "../ui/dialogs.js";
import { T } from "../threads/rules.js";
import { renderThread } from "../threads/panel.js";
import { nowSrv } from "../features/disappearing.js";
import { nowMs } from "../dm/friends.js";
import { peerName, serverWith } from "../dm/names.js";
import { homeSoon } from "../dm/home.js";

// ---------- private nicknames (only I see them) ----------
// A name I give someone for myself, like a contact name: shown instead of theirs wherever I see them (messages,
// member list, @mentions, DMs, friends, profile cards), in every server. Never sent to them, the server or plugins:
// what leaves this device (an @mention I insert, a group's default name, plugin data) uses srvName. In messages,
// "@Their name" shows as "@my nickname" (the real text in its tooltip). Set from a member's or a DM's right-click menu.
// Kept in "hive-nicks" here and on the account (key "nicks", sealed with the vault key like "read"):
// {v: 1, n: {uid: {n: nickname, "" once removed, at: ms}}}; merging keeps the later entry per person, so a removal
// travels too. Pulled after a sign-in, at start and every 5 minutes; pushed 2 s after a change here.
const MYNICK_KEY = "hive-nicks", MYNICK_ACC = "nicks", MYNICK_CAP = 3000;
let myNicks = null; // {uid: {n, at}}, read from the store on first use
function normMyNicks(o) {
  const src = o && typeof o === "object" && o.n && typeof o.n === "object" ? o.n : {}, out = {};
  for (const [uid, e] of Object.entries(src).slice(0, MYNICK_CAP * 2)) {
    if (!UID_RE.test(uid) || !e || typeof e !== "object" || !Number.isFinite(e.at) || e.at <= 0) continue;
    out[uid] = { n: clean(typeof e.n === "string" ? e.n : "", NICK_MAX), at: e.at };
  }
  return out;
}
const myNicksAll = () => myNicks || (myNicks = normMyNicks(store.json(MYNICK_KEY, null)));
export function myNick(uid) {
  if (!uid) return "";
  const all = myNicksAll(), e = Object.prototype.hasOwnProperty.call(all, uid) ? all[uid] : null;
  return (e && e.n) || "";
}
function myNicksSave() {
  for (const [uid, e] of Object.entries(normMyNicks(store.json(MYNICK_KEY, null)))) if (!myNicks[uid] || myNicks[uid].at < e.at) myNicks[uid] = e; // (given in another tab of this browser)
  const all = Object.entries(myNicksAll()).sort((a, b) => b[1].at - a[1].at).slice(0, MYNICK_CAP); // the newest
  myNicks = Object.fromEntries(all);
  store.set(MYNICK_KEY, JSON.stringify({ v: 1, n: myNicks }));
}
// sets (or with "" removes) my nickname for uid; true when it changed
export function myNickSet(uid, n, at = nowMs(), sync = true) {
  if (!UID_RE.test(uid || "")) return false;
  n = clean(n || "", NICK_MAX);
  const all = myNicksAll(), was = Object.prototype.hasOwnProperty.call(all, uid) ? all[uid] : null;
  if (was && (was.at >= at || (was.n === n && sync))) return false;
  all[uid] = { n, at };
  myNicksSave();
  if (sync) myNickSync.touch();
  myNicksRedraw();
  return true;
}
// names follow everywhere they're on screen
let myNicksDraw = 0;
function myNicksRedraw() {
  clearTimeout(myNicksDraw);
  myNicksDraw = setTimeout(() => {
    for (const s of S.servers.values()) if (s.dm && s.dm.kind === "dm") { const n = peerName(s.dm.uid); if (s.name !== n) s.name = n; }
    const s = cur();
    if (s) { renderMembers(); renderHead(); scheduleRender(); if (s.g) renderGovHead(s, curChannel()); }
    if (T.s && T.id) renderThread({ keep: true });
    renderSide(); homeSoon();
  }, 30);
}
// "@Carol," in a message: "@my nickname for Carol," (cur(): the server on screen)
export function atShown(tok) {
  if (!myNicks && !store.get(MYNICK_KEY)) return tok; // no nicknames: nothing to look up
  const s = cur();
  if (!s || !s.g) return tok;
  const raw = tok.slice(1), bare = raw.replace(/[.,!?;:)\]}'"]+$/, "");
  for (const n of bare === raw ? [raw] : [raw, bare]) {
    const uid = memberByName(s, n), my = uid && myNick(uid);
    if (my) return "@" + my + raw.slice(n.length);
  }
  return tok;
}
async function myNickFlow(uid, name) {
  const now = myNick(uid), real = name || peerName(uid, true);
  await ask({ title: now ? `Change your nickname for ${real}` : `Give ${real} a nickname`, pic: memberAvatar(real, uid, "avatar", serverWith(uid)),
    hint: `Only you see it, everywhere in Hive${myNickSync.ok() ? ", on all your devices" : " on this device"}.${now ? " Leave it empty to remove it." : ""}`,
    value: now, placeholder: real, ok: "Save", max: NICK_MAX,
    run: async (n) => { myNickSet(uid, n); }, fb: { done: "Saved", fail: "Not saved" } });
}
// in the menus about someone else
menuAdd(["member", "friend", "dm"], "edit", { id: "my-nick", name: "Private nickname", short: "My name", icon: "tag", at: 20, make: (c) => {
  if (!c.signed || c.me) return null;
  const now = myNick(c.uid);
  return [{ label: now ? "Private nickname" : "Add a private nickname", value: now, tip: "A name only you see", run: () => myNickFlow(c.uid, c.said) },
    now && { id: "my-nick-x", label: "Remove private nickname", icon: "undo", run: () => { myNickSet(c.uid, ""); toast("Nickname removed"); } }];
} });
export const myNickSync = {
  timer: 0, busy: Promise.resolve(),
  ok() { return !!account.token && !!idVault.key && accOwnsDevice(); }, // (like readSync: never into another account)
  touch() {
    if (!this.ok()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 2000);
  },
  reset() { clearTimeout(this.timer); this.timer = 0; },
  flush() { return this.timer ? this.sync() : this.busy; },
  sync() {
    clearTimeout(this.timer); this.timer = 0;
    this.busy = worked(this.busy.then(() => this.run()));
    return this.busy;
  },
  async run() {
    const token = account.token;
    if (!this.ok()) return;
    const blob = await accountRpc("hive_get", { p_token: token, p_key: MYNICK_ACC });
    const acc = blob ? normMyNicks(await idVault.unseal(MYNICK_ACC, blob)) : null; // throws (writes nothing) when it doesn't open
    if (token !== account.token) return;
    for (const [uid, e] of Object.entries(acc || {})) myNickSet(uid, e.n, e.at, false);
    const mine = myNicksAll();
    if (acc && Object.entries(mine).every(([uid, e]) => acc[uid] && acc[uid].at === e.at && acc[uid].n === e.n)) return; // the account has it all
    if (!acc && !Object.keys(mine).length) return; // nothing anywhere
    await accountRpc("hive_set", { p_token: token, p_key: MYNICK_ACC, p_value: await idVault.seal(MYNICK_ACC, { v: 1, n: mine }) });
  },
};

// ---------- server nicknames ----------
// A member's nickname in one server, the same for everyone there: {k:"nick", uid, nick} in the signed settings log
// (who may: nickWhy, src/shared/gov-rules.js), kept in g.nicks cut to NICK_MAX (applyGov); null or "" resets it. Set
// in Edit profile (my own) and from the member menus.
export const NICK_MAX = 32;
export function nickOf(s, uid) { return (s && s.g && s.g.nicks && s.g.nicks.get(uid)) || ""; }
// the replay's own rule (nickWhy), for me now: null = may, else the refusal
export const nickWhyMe = (s, uid) => !s || !s.g ? "no server" : nickWhy(s.g, s.me, uid, nowSrv());
export const mayNick = (s, uid) => !nickWhyMe(s, uid);
async function nickFlow(s, uid) {
  const now = nickOf(s, uid), who = uid === s.me ? "your" : nameOf(s, uid) + "'s";
  await ask({ title: `Change ${who} nickname`, hint: `Everyone in ${s.name} sees it in place of ${nameOf(s, uid)}.${now ? " Leave it empty to take it away." : ""}`, value: now, placeholder: nameOf(s, uid), ok: "Save", max: NICK_MAX, pic: memberAvatar(srvName(s, uid), uid, "avatar", s),
    run: async (n) => { if (clean(n, NICK_MAX) !== now) await sendGov(s, { k: "nick", uid, nick: clean(n, NICK_MAX) }); },
    fb: { done: "Saved", fail: "Nickname not changed" } });
}
async function nickReset(s, uid) {
  const self = uid === s.me, who = self ? "Your" : nameOf(s, uid) + "'s";
  await withFeedback(null, () => sendGov(s, { k: "nick", uid, nick: null }), { done: `${who} nickname was reset`, fail: "Nickname not reset" });
}
// In a member's menu. Shown: my own always (greyed with the reason when my roles don't allow it), someone else's when I
// have Manage nicknames (greyed when their role is out of my reach), else left out. Reset only while there is one.
menuAdd("member", "edit", { id: "nick", name: "Nickname in this server", short: "Nickname", icon: "edit", at: 10, make: ({ s, uid, me, signed }) => {
  if (!s.g || !signed) return null;
  const why = nickWhyMe(s, uid);
  if (why && !me && !(s.g.secured && iCan(s, P.MANAGE_NICKNAMES))) return null;
  const off = why ? refusalText(why).replace(/^./, (x) => x.toUpperCase()) : "", now = nickOf(s, uid);
  return [{ label: me ? "Change my nickname" : "Change nickname", value: now, off, run: () => nickFlow(s, uid) },
    now && { id: "nick-x", label: me ? "Reset my nickname" : "Reset nickname", icon: "undo", off, run: () => nickReset(s, uid) }];
} });

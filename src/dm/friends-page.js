import { $ } from "../core/constants.js";
import { isTouch } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmCopyBtn, fmField, fmGroup, fmNote, fmRow, focusBack, focusSpot } from "../kit/form.js";
import { lsBar, lsEmpty, lsFind, lsLong, lsTabs, lsWait, nameOrder } from "../kit/list.js";
import { whenText } from "../kit/when.js";
import { account } from "../account/accounts.js";
import { accountDialog } from "../account/server-list.js";
import { memberAvatar, rosterAll, uidTag } from "../server/settings-dialog.js";
import { openProfile } from "../people/profile-card.js";
import { isBotUid } from "../server/ai-modes.js";
import { avatarRef, dispName } from "../people/profiles.js";
import { unreadOf } from "../render/render.js";
import { friendMenu, mayRing } from "../menus/dm.js";
import { prefs } from "../settings/prefs.js";
import { customLine } from "../settings/status.js";
import { railOrder } from "../ui/server-folders.js";
import { openUserSettings } from "../settings/page.js";
import { DM, DM_FROM, FR_FROM, friendsList, peerOf, pendingIn } from "./friends.js";
import { blockedBy, dmChan, dmOpenWith, dmServerOf } from "./direct.js";
import { peerAvatarEl, peerName, peerStatus, serverWith, ST_LABEL } from "./names.js";
import { friendAccept, friendAdd, friendByName, friendDrop, friendUnblock, socialDo } from "./friend-actions.js";
import { groupCreateFlow } from "./groups.js";
import { homeSoon } from "./home.js";
import { joinCall } from "../calls/room.js";


// ---------- Home → Friends ----------
// The page in #homePage while no conversation is open: who is online, all friends, friend requests, who I blocked, and
// adding someone. DM.tab says which part shows ("online", "all", "pending": the requests, "blocked", "add"); anything may
// set it and call homeDraw(). That also runs after every change of a friend or of someone's status (homeSoon), so each
// part says what it is made of (its key) and is drawn again only when that changed: what someone types, the focus and the
// place they scrolled to stay.
const HP = {
  tab: "", el: null, parts: [], // the part that is there now
  q: "", user: "", note: null, // the search box; the username typed under "Add a friend", and what came of the last one
  done: new Map(), // requests accepted here just now: uid → when they asked. They stay in their place, with "Message"
  seen: {}, // how far each list was scrolled (lsLong's `seen`)
};
const seenOf = (list) => (HP.seen[list] = HP.seen[list] || {});
const HOME_TABS = ["online", "all", "pending", "blocked"];
export function homeDraw() {
  const page = $("homePage");
  if (DM.view === "notes" || !page || page.hidden) return; // (Notes to self draws itself: notesDraw)
  if (!DM.social) { HP.el = null; page.replaceChildren(mkEl("div", { class: "home-in" }, lsWait(4))); return; }
  if (!HP.el || HP.el.parentNode !== page || HP.tab !== DM.tab) homeBuild(page);
  for (const draw of HP.parts) draw();
}
function homeBuild(page) {
  const fresh = !HP.el || HP.el.parentNode !== page, lists = (t) => t === "online" || t === "all";
  if (fresh || !(lists(HP.tab) && lists(DM.tab))) HP.q = "";
  HP.tab = DM.tab; HP.parts = []; HP.seen = {}; HP.done.clear(); HP.note = null;
  const was = page.contains(document.activeElement) && document.activeElement.closest(".home-tabs");
  const make = { add: addView, pending: asksView, blocked: blockedView }[DM.tab] || listView;
  HP.el = mkEl("div", { class: "home-frame" }, DM.tab === "add" ? addHead() : homeTabs(), mkEl("div", { class: "home-scroll" }, mkEl("div", { class: "home-in" }, make())));
  for (const draw of HP.parts) draw();
  page.replaceChildren(HP.el);
  if (was) { const b = page.querySelector(".home-tabs .ls-tab.on"); if (b) b.focus({ preventScroll: true }); }
}
export const homeFresh = () => { HP.el = null; }; // (Home opens: made anew, without what was typed or done here before)
const homeGo = (tab) => { DM.tab = tab; homeDraw(); };
// one part of the page. key(): what it is made of; make(): its elements
function homePart(key, make, cls = "home-part") {
  const el = mkEl("div", { class: cls });
  let was = null;
  HP.parts.push(() => {
    const k = JSON.stringify(key());
    if (k === was) return;
    const spot = was === null ? null : focusSpot(el);
    was = k;
    el.replaceChildren(...[make()].flat().filter(Boolean));
    if (!spot) return;
    focusBack(el, spot);
    if (!el.contains(document.activeElement)) { const b = el.querySelector(".ls-acts button, .ls-main") || document.querySelector(".home-tabs .ls-tab.on"); if (b) b.focus({ preventScroll: true }); } // (what was pressed is gone: the next one)
  });
  return el;
}
const homeTabs = () => mkEl("div", { class: "home-top" }, mkEl("div", { class: "home-top-in" },
  homePart(() => HOME_TABS.map((t) => homeList(t).length), () => {
    const n = HOME_TABS.map((t) => homeList(t).length), tab = (id, label, i, o = {}) => ({ id, label, n: n[i], ...o });
    return lsTabs({ label: "Friends", on: DM.tab, set: homeGo, tabs: [tab("online", "Online", 0), tab("all", "All", 1), tab("pending", "Requests", 2, { hot: true }), tab("blocked", "Blocked", 3)] });
  }, "home-tabs"),
  fmBtn({ label: mkEl("span", { text: "Add friend" }), aria: "Add friend", icon: "user-plus", primary: true, cls: "home-add-b", run: () => { homeGo("add"); } })));

// who is in a tab ("pending": who asked me, not who I asked), in the order they show
const byName = (a, b) => nameOrder(peerName(a.uid), peerName(b.uid));
const isOnline = (r) => peerStatus(r.uid) !== "offline";
function homeList(tab) {
  const all = Object.values(DM.social.p);
  if (tab === "pending") return pendingIn().sort((a, b) => b.at - a.at);
  if (tab === "blocked") return all.filter((r) => r.blk).sort((a, b) => b.bat - a.bat);
  const l = friendsList().sort((a, b) => isOnline(b) - isOnline(a) || byName(a, b));
  return tab === "online" ? l.filter(isOnline) : l;
}
// (beside every name: anyone can take one that looks just like a friend's)
const idTag = (uid) => mkEl("span", { class: "home-tag", text: uidTag(uid) });
// what a row shows of someone, for a part's key
const homeFace = (uid) => { const s = serverWith(uid); return [uid, peerName(uid), peerStatus(uid), (s && avatarRef(s, uid)) || ""]; };
const presOf = (uid) => { const s = dmServerOf(uid); return s && s.members.find((x) => x.s === uid); };
const inBoth = (uid) => railOrder().map((id) => S.servers.get(id)).filter((s) => { const r = s && s.g && s.g.roster.get(uid); return r && !r.left && !s.g.bans.has(uid); });
const andMore = (l) => (l.length > 3 ? `${l.slice(0, 2).join(", ")} and ${l.length - 2} more` : l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : l[0] || "");
const upper = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// ---- friends: online, all
function listView() {
  const find = () => HP.q.trim().toLowerCase();
  const shown = () => { const q = find(), all = homeList(q ? "all" : DM.tab); return q ? all.filter((r) => [peerName(r.uid), peerName(r.uid, true), uidTag(r.uid)].some((t) => t.toLowerCase().includes(q))) : all; };
  const list = homePart(() => [find(), friendsList().length, shown().map((r) => { const s = dmServerOf(r.uid), p = presOf(r.uid); return [...homeFace(r.uid), (p && p.cs) || "", blockedBy(r), s ? unreadOf(s) : 0, mayRing(s, dmChan(s))]; })], () => {
    const l = shown(), on = l.filter(isOnline).length;
    if (l.length) return lsLong({ label: "Friends", items: l, row: friendRow, seen: seenOf("friends"), group: DM.tab === "all" || find() ? (r) => (isOnline(r) ? `Online · ${on}` : `Offline · ${l.length - on}`) : null });
    if (!friendsList().length) return lsEmpty({ icon: "users", title: "No friends yet", text: "Add someone from a server you share, or by their Hive username. Then you can write to each other here, only the two of you.", act: { label: "Add a friend", icon: "user-plus", primary: true, run: () => { homeGo("add"); } } });
    if (find()) return lsEmpty({ icon: "search", title: "No friend by that name", text: "Not among your friends yet? Add them.", act: { label: "Add a friend", icon: "user-plus", run: () => { homeGo("add"); } } });
    return lsEmpty({ icon: "moon", title: "Nobody is online right now", text: "Write to them anyway: they get it when they are back.", act: { label: "Show all friends", run: () => { homeGo("all"); } } });
  });
  const box = lsFind({ label: "Search your friends", value: HP.q, input: (v) => { HP.q = v; HP.seen = {}; homeDraw(); }, keys: (e) => {
    const first = list.querySelector(".ls-main");
    if (!first || (e.key !== "ArrowDown" && e.key !== "Enter")) return;
    e.preventDefault();
    if (e.key === "Enter") first.click(); else first.focus();
  } });
  return [homePart(() => !!friendsList().length, () => (friendsList().length ? lsBar(box, fmBtn({ label: "New group", icon: "users", run: () => { groupCreateFlow(); } })) : null)), list];
}
function friendRow(r) {
  const uid = r.uid, s = dmServerOf(uid), ch = dmChan(s), p = presOf(uid), n = s ? unreadOf(s) : 0, st = ST_LABEL[peerStatus(uid)];
  return { id: uid, pic: peerAvatarEl(uid, "avatar"), title: peerName(uid), badges: [idTag(uid), n > 0 && mkEl("span", { class: "ls-n hot", text: `${n > 99 ? "99+" : n} new` })], sub: blockedBy(r) ? "Blocked you" : p && p.cs ? [mkEl("span", { text: st + " ·" }), customLine(p.cs)] : st,
    run: () => { dmOpenWith(uid); }, menuAt: (at) => friendMenu(uid, at),
    acts: [{ icon: "chat", label: "Message", run: () => { dmOpenWith(uid); } }, mayRing(s, ch) && { icon: "phone", label: "Call", run: () => { joinCall(s, ch); } }] };
}

// ---- requests: who asked me, who I asked
function asksView() {
  const sent = () => Object.values(DM.social.p).filter((r) => r.st === "out" && !r.blk).sort((a, b) => b.at - a.at);
  const mine = () => [...homeList("pending"), ...[...HP.done.keys()].map((u) => peerOf(u)).filter((r) => r && r.st === "friend" && !r.blk)].sort((a, b) => (HP.done.get(b.uid) || b.at) - (HP.done.get(a.uid) || a.at));
  return [homePart(() => [mine(), sent()].map((l) => l.map((r) => [...homeFace(r.uid), r.st, r.note, r.via, r.at, inBoth(r.uid).map((s) => s.name)])), () => {
    const a = mine(), b = sent();
    if (!a.length && !b.length) return lsEmpty({ icon: "user-plus", title: "No friend requests", text: "When someone asks to be your friend, you decide here. The ones you send show up here too, until they answer.", act: { label: "Add a friend", icon: "user-plus", run: () => { homeGo("add"); } } });
    return [a.length > 0 && fmGroup({ title: "For you", bare: true }, lsLong({ label: "Requests for you", items: a, row: askRow, seen: seenOf("for") })),
      b.length > 0 && fmGroup({ title: "Sent by you", bare: true }, lsLong({ label: "Requests sent by you", items: b, row: sentRow, seen: seenOf("by") }))];
  }), homePart(() => prefs.frFrom, () => fmGroup({}, reachRow("Who can send you friend requests", FR_FROM[prefs.frFrom], "inbox")))];
}
function askRow(r) {
  const uid = r.uid, name = peerName(uid), both = inBoth(uid).map((s) => s.name), row = { id: uid, cls: "ask", pic: peerAvatarEl(uid, "avatar"), title: name, badges: [idTag(uid)], menuAt: (at) => friendMenu(uid, at) };
  if (r.st === "friend") return { ...row, tone: "ok", sub: "You're friends now", acts: [{ words: true, icon: "chat", label: "Message", aria: `Message ${name}`, primary: true, run: () => { dmOpenWith(uid); } }] };
  return { ...row, sub: upper([both.length ? `you're both in ${andMore(both)}` : r.via === "name" ? "found you by your username" : "wants to be your friend", whenText(r.at)].join(" · ")), body: r.note && mkEl("div", { class: "home-say", text: r.note }),
    acts: [{ words: true, label: "Accept", aria: `Accept ${name}`, primary: true, run: () => { askYes(uid); } }, { words: true, label: "Ignore", aria: `Ignore ${name}`, ghost: true, run: () => { socialDo(null, () => friendDrop(uid, "decline")); } }] };
}
// yes: the row stays in its place and says so (a toast only when it didn't work)
async function askYes(uid) {
  HP.done.set(uid, peerOf(uid).at);
  await withFeedback(null, async () => { await friendAccept(uid); return false; }, { fail: "Not accepted" });
  if (peerOf(uid).st !== "friend") HP.done.delete(uid);
  homeDraw();
}
const sentRow = (r) => ({ id: r.uid, pic: peerAvatarEl(r.uid, "avatar"), title: peerName(r.uid), sub: `Asked ${whenText(r.at)}${r.via === "name" ? ", by username" : ""}`, menuAt: (at) => friendMenu(r.uid, at),
  acts: [{ words: true, label: "Cancel", aria: `Cancel the request to ${peerName(r.uid)}`, ghost: true, run: () => { socialDo(null, () => friendDrop(r.uid, "cancel"), { fail: "Not cancelled" }); } }] });

// ---- people I blocked
const blockedView = () => homePart(() => homeList("blocked").map((r) => [...homeFace(r.uid), r.bat, !!r.bt]), () => {
  const l = homeList("blocked"), loose = l.filter((r) => !r.bt).length;
  if (!l.length) return lsEmpty({ icon: "block", title: "Nobody is blocked", text: "Block someone from their profile, a message or the ⋯ next to their name. You don't see what they write any more, and they can't message you or ask to be friends." });
  return [loose > 0 && fmNote({ tone: "warn", title: loose === l.length ? "They are only hidden" : "Some of them are only hidden", text: "This Hive's database can't lock a conversation (setup-servers.sql isn't run), so they could still add messages to yours. You never see them." }),
    fmGroup({ bare: true, foot: "They were told. You don't see their messages, also not in groups, and nothing new comes into your conversation until you unblock them." },
      lsLong({ label: "Blocked people", items: l, seen: seenOf("blocked"), row: (r) => ({ id: r.uid, pic: peerAvatarEl(r.uid, "avatar"), title: peerName(r.uid), badges: [idTag(r.uid), !r.bt && { text: "Only hidden", tone: "warn" }], sub: r.bat ? `Blocked ${whenText(r.bat)}` : "Blocked", menuAt: (at) => friendMenu(r.uid, at),
        acts: [{ words: true, label: "Unblock", aria: `Unblock ${peerName(r.uid)}`, fbKey: "unblock-" + r.uid, fb: { busy: "Unblocking…", done: "Unblocked", fail: "Still blocked" }, run: () => friendUnblock(r.uid) }] }) }))];
});

// ---- add a friend: by username, or someone from a server we share
const addHead = () => mkEl("div", { class: "home-top" }, mkEl("div", { class: "home-top-in" },
  mkEl("button", { type: "button", class: "icon-btn home-back", ico: "back", title: "Back to your friends", "aria-label": "Back to your friends", onclick: () => homeGo("all") }), mkEl("h2", { text: "Add a friend" })));
function addView() {
  let first = null;
  const user = homePart(() => [!!account.token, account.user], () => { const x = addByName(); first = x.focus; return x.el; });
  setTimeout(() => { if (HP.tab === "add" && first && !isTouch && user.isConnected) first(); }, 0);
  return [user, metView(), homePart(() => [account.token ? account.user : "", prefs.frFrom, prefs.dmFrom], () => fmGroup({ title: "How people reach you" },
    account.token && fmRow({ title: "Your username", icon: "at", cls: "wide", desc: prefs.frFrom === "everyone" || prefs.frFrom === "fof" ? "Give it to someone, so they can add you." : "It can't be found right now: only people from your servers can ask you.", value: "@" + account.user, ctl: fmCopyBtn({ value: account.user, small: true, say: "Username copied" }) }),
    reachRow("Who can send you friend requests", FR_FROM[prefs.frFrom], "inbox"), reachRow("Who can send you direct messages", DM_FROM[prefs.dmFrom], "chat")))];
}
// (opens Privacy & Safety at that setting; back here, the row says what it is now)
const reachRow = (title, value, icon) => fmRow({ title, icon, value, go: () => { openUserSettings("privacy", title); const d = $("dlgUser"); if (d) d.addEventListener("close", homeSoon, { once: true }); } });
function addByName() {
  if (!account.token) return { el: fmGroup({ title: "By their Hive username", bare: true }, fmNote({ icon: "user", title: "For this you both need a Hive account", text: "You can add people from your servers without one.", act: { label: "Sign in", run: () => { accountDialog("signin"); } } })) };
  const note = mkEl("div", { class: "home-note", role: "status" }), say = () => note.replaceChildren(...(HP.note ? [fmNote({ tone: "ok", text: HP.note.text, act: HP.note.act })] : []));
  const name = fmField({ label: null, aria: "Their Hive username", before: "@", placeholder: "username", value: HP.user, max: 25, spellcheck: false, enter: "send", input: (v) => { HP.user = v; } });
  const go = fmBtn({ label: "Send request", primary: true, fb: { busy: "Sending…", done: "Sent" }, run: () => send() });
  const send = async () => {
    const who = name.value.trim().replace(/^@/, "");
    HP.note = null; say();
    if (!who) { name.err("Type their username first"); name.input.focus(); return false; }
    try {
      const r = await friendByName(who), friends = r && r.st === "friend";
      HP.note = { text: friends ? `You and ${peerName(r.uid)} are friends now.` : `Friend request sent to ${who}. It is under Requests until they answer.`, act: friends ? { label: "Message", run: () => { dmOpenWith(r.uid); } } : { label: "Show requests", run: () => { homeGo("pending"); } } };
      name.put(""); say();
      return "Sent";
    } catch (e) {
      if (e.code === "signin") setTimeout(() => accountDialog("signin"), 400);
      name.err(fbText(e, "")); name.input.focus();
      return false;
    }
  };
  say();
  return { focus: () => name.input.focus(), el: fmGroup({ title: "By their Hive username", desc: "Not the name you see in a server, but the one they sign in with." },
    mkEl("form", { class: "home-add", novalidate: true, onsubmit: (e) => { e.preventDefault(); go.click(); } }, name, go), note) };
}
// everyone in my servers who isn't a friend yet (whom I asked here stays, and says so)
function metPeople() {
  const out = new Map();
  for (const id of railOrder()) {
    const s = S.servers.get(id);
    if (!s || !s.g) continue;
    for (const ro of rosterAll(s)) {
      const x = out.get(ro.uid), r = peerOf(ro.uid);
      if (x) { x.s.push(s); if (!x.ek && ro.ek) x.ek = ro.ek; continue; }
      if (ro.uid === ID.uid || ro.uid === s.me || s.g.bans.has(ro.uid) || isBotUid(s, ro.uid) || (r && (r.blk || r.st === "friend"))) continue;
      out.set(ro.uid, { uid: ro.uid, own: ro.name || "", name: dispName(s, ro.uid, ro.name) || peerName(ro.uid), ek: ro.ek || (r && r.ek) || "", st: r ? r.st : "none", s: [s] });
    }
  }
  return [...out.values()].sort((a, b) => nameOrder(a.name, b.name));
}
function metView() {
  const find = lsFind({ label: "Search people", input: (v) => { HP.q = v; HP.seen = {}; homeDraw(); } });
  const row = (x) => ({ id: x.uid, pic: memberAvatar(x.name, x.uid, "avatar", x.s[0]), title: x.name, badges: [idTag(x.uid)], sub: x.st === "in" ? "Wants to be your friend" : andMore(x.s.map((s) => s.name)), run: () => { openProfile(x.s[0], x.uid, x.own || x.name); }, value: x.st === "out" ? "Request sent" : "",
    acts: [x.st === "out" ? { icon: "x", label: "Cancel request", run: () => { socialDo(null, () => friendDrop(x.uid, "cancel"), { fail: "Not cancelled" }); } }
      : x.st === "in" ? { words: true, label: "Accept", aria: `Accept ${x.name}`, primary: true, run: () => friendAccept(x.uid), fb: { busy: "Accepting…", fail: "Not accepted" } }
        : { words: true, icon: "user-plus", label: "Add", aria: `Add ${x.name}`, off: x.ek ? "" : "They have to open a newer Hive first", run: () => friendAdd(x.uid, x.ek, x.own || x.name, "server").then(() => false), fb: { busy: "Sending…", fail: "Not sent" } }] }); // (false: the row says that it was sent)
  return fmGroup({ title: "From your servers", bare: true, desc: metPeople().length ? "This works without an account. Click someone to see their profile first." : "" },
    homePart(() => metPeople().length > 7, () => (metPeople().length > 7 ? find : null)),
    homePart(() => [HP.q, metPeople().map((x) => [x.uid, x.name, x.st, !!x.ek, x.s.map((s) => s.name), avatarRef(x.s[0], x.uid) || ""])], () => {
      const all = metPeople(), q = HP.q.trim().toLowerCase(), l = q ? all.filter((x) => (x.name + "\n" + x.own).toLowerCase().includes(q)) : all;
      if (l.length) return lsLong({ label: "People from your servers", items: l, row, seen: seenOf("met") });
      return lsEmpty({ small: true, icon: q ? "search" : "users", text: q ? "Nobody by that name in your servers." : S.servers.size ? "Nobody left to add: everyone in your servers is your friend already, or you're the only one there." : "Join a server to meet people: everyone in it shows up here." });
    }));
}

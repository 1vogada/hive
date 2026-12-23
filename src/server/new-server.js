import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { GUEST, initials, isTouch, secretFrom, toast, unb64u } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmField, fmGroup, fmLive, fmNote, fmPick, fmPicture, fmProgress, fmRow, fmSwitch } from "../kit/form.js";
import { lsList } from "../kit/list.js";
import { fmChoose } from "../kit/choose.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { account } from "../account/accounts.js";
import { accountDialog, hiveMark } from "../account/server-list.js";
import { createServer, unmakeServer } from "./lifecycle.js";
import { PROT, protAvailable, sleep } from "../protected/keys.js";
import { inviteFrom, inviteKeys } from "../protected/invites.js";
import { openInviteDialog } from "../protected/invite-dialog.js";
import { inviteMine, joinInvite, pendingJoins, startJoin } from "../protected/joins.js";
import { quietError } from "./role-picker.js";
import { canSee } from "../channels/private.js";
import { manySoon } from "./send-many.js";
import { copyable, copyLayout, copyMissed } from "./copy-layout.js";
import { uploadImage } from "../people/pictures.js";
import { cropImage, pickImage } from "../people/crop.js";
import { serverPic } from "../render/render.js";
import { openServer } from "../ui/navigation.js";
import { ensureName, joinNow, joinSecret } from "../chat/flows.js";
import { srvItems } from "../ui/choosers.js";
import { MSG_HASH } from "../chat/message-links.js";
import { DM } from "../dm/friends.js";
import { isDmSecret } from "../dm/direct.js";
import { openHome } from "../dm/home.js";

// ---------- a new server, and joining one ----------
// The window New server: its picture and name, what it starts with, and whether it is protected. It stays open until the
// server is there, then "Invite people" (protected/invite-dialog.js) comes up in the new server.
// like: a server to start from (the server menu's "New server like this one…"); also a button's click event
const NS_NAME = 60;
export async function createFlow(like = null) {
  if (!(await ensureName())) return;
  await protAvailable();
  const from = copyable(), one = from.includes(like) ? like : null, st = { typed: false, like: one ? one.id : "", copies: !!one, blob: null, url: "", prot: true };
  const other = () => (st.copies && S.servers.get(st.like)) || null;
  const usual = () => (other() ? clean(`${other().name} 2`, NS_NAME) : `${S.name}'s server`);

  // the picture (its letters come from the name) and the name
  const name = fmField({ label: "Name", value: usual(), max: NS_NAME, enter: "done", check: (v) => (clean(v, NS_NAME) ? "" : "A server needs a name"), hint: "You can change the name and the picture any time.", input: () => { st.typed = true; letters(); } });
  const face = mkEl("div", { class: "ns-face" }), letters = () => { const l = face.querySelector(".ns-l"); if (l) l.textContent = initials(clean(name.value, NS_NAME) || "?"); };
  const draw = (focus) => {
    face.replaceChildren(fmPicture({ label: "The server's picture", shape: "square", bare: true, on: !!st.url, make: () => (st.url ? mkEl("img", { src: st.url, alt: "" }) : mkEl("span", { class: "ns-l" })),
      pick: async () => {
        const f = await pickImage(), blob = f && await cropImage(f, { w: 256, h: 256, title: "Crop the server icon" });
        if (blob) { st.blob = blob; st.url = URL.createObjectURL(blob); draw(true); }
      },
      clear: () => { st.blob = null; st.url = ""; draw(true); } }));
    letters();
    if (focus) face.firstElementChild.focus();
  };
  draw();

  // empty, or with the channels and roles of a server I'm in
  const size = (s) => { const n = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`; return [n(s.chOrder.filter((c) => canSee(s, c)).length, "channel"), n(s.g.roleOrder.length, "role"), s.catOrder.length > 0 && (s.catOrder.length === 1 ? "1 category" : `${s.catOrder.length} categories`)].filter(Boolean).join(", "); };
  const renamed = () => { if (!st.typed) { name.value = usual(); letters(); } };
  const lost = "It isn't there any more. Pick another one"; // (left or deleted while this window is open)
  let redraw = null;
  const start = from.length > 0 && fmPick({ title: "Start with", look: "cards", value: st.copies ? "like" : "", options: [{ value: "", label: "An empty server", icon: "hash", desc: "One channel, #general. The rest is up to you." }, { value: "like", label: "The layout of another one", icon: "copy", desc: "Its channels and roles, without people or messages." }],
    set: (v) => { st.copies = v === "like"; if (st.copies && !st.like) st.like = (from.find((s) => s.id === S.current) || from[0]).id; redraw(); renamed(); } });
  const which = fmLive((again) => {
    redraw = again;
    return !st.copies ? mkEl("div", { hidden: true }) : fmGroup({}, fmRow({ title: "Copy from", desc: other() ? size(other()) : lost, more: "Also its categories, topics, channel settings and permissions, the role picker and the welcome screen. Never members, bans, invites, pictures, emoji, commands, plugins or bots. A big server takes a minute or two.",
      ctl: fmChoose({ items: srvItems(from), value: st.like, set: (v) => { st.like = v; again(); renamed(); } }) }));
  });

  // protected whenever this Hive's database can do it. Not doing it is hidden: only localStorage["hive-allow-unprotected"] = "1"
  // (set by hand in the browser's console) shows the switch. PROT.sql: true | false | null (it couldn't be asked)
  const safe = fmLive((again) => {
    if (PROT.sql === false) return fmNote({ tone: "warn", icon: "unlock", title: "It won't be protected", text: "Invites that end and kicks and bans that are real need setup-servers.sql in this Hive's database first." });
    if (PROT.sql == null) return fmNote({ tone: "warn", icon: "alert", title: "Hive can't reach its database", text: "Check your connection, then try again.", act: { label: "Try again", fb: { busy: "Trying…" }, run: async () => { await protAvailable(); again(); ready(); return false; } } });
    const what = "Invites can end and be revoked, and someone you kick or ban can't read anything new.", loose = localStorage.getItem("hive-allow-unprotected") === "1";
    return loose ? fmGroup({}, fmSwitch({ icon: "shield", title: "Protected", desc: st.prot ? what : "One invite link that works for good. Whoever has it can read everything, also after a kick.", on: st.prot, set: (on) => { st.prot = on; again(); } }))
      : fmNote({ tone: "ok", icon: "shield", title: "It is protected", text: what });
  });

  // Closing the window (Cancel, ✕) calls it off, also while it is being made
  const bar = fmProgress({ label: "Making the server" }), making = mkEl("div", { hidden: true }, bar);
  const make = async () => {
    if (!name.ok()) return false;
    const src = other(), gone = () => !w.el.isConnected, others = [...w.body.children].filter((x) => x !== making);
    if (st.copies && !src) throw quietError("The server to copy from isn't there any more. Pick another one");
    for (const x of others) x.inert = true;
    try {
      if (src) { making.hidden = false; bar.set(null, `Copying the layout of ${src.name}…`); making.scrollIntoView({ block: "nearest" }); }
      const { s, part, rest } = await createServer(clean(name.value, NS_NAME), PROT.sql === true && st.prot, src, { step: copySays(bar, src), gone, open: false });
      let pic = "";
      if (st.blob && !gone()) try { await sendGov(s, { k: "server-profile", icon: await uploadImage(s, new Uint8Array(await st.blob.arrayBuffer()), false) }); }
      catch (e) { console.error(e); pic = fbText(e, "Its picture isn't saved") + " You can add it in Server settings → Overview."; }
      if (gone()) return calledOff(s);
      if (!rest) await openServer(s.id);
      return { s, rest, part: [part, pic].filter(Boolean).join(" ") };
    } finally { making.hidden = true; for (const x of others) x.inert = false; }
  };
  const w = dialogBox({ id: "dlgNewServer", title: "New server", sub: "A place of your own, for the people you invite.", icon: "plus", size: "md", focus: () => (isTouch ? null : name.input),
    body: [mkEl("div", { class: "ns-who" }, face, name), start, which, safe, making],
    acts: [{ label: "Cancel", close: true }, { label: "Create server", primary: true, fb: { busy: "Creating…", done: "Created", fail: "Not created" }, run: make }] });
  const ready = () => w.ready(PROT.sql != null, "Hive can't reach its database");
  ready();
  const made = await w.done;
  if (!made) return;
  if (made.part) await madeBox(made);
  if (made.rest) await openServer(made.s.id);
  openInviteDialog(made.s);
}
const copySays = (bar, from) => (i, n, wait) => bar.set(i / n, `Copying the layout of ${from.name}: ${i} of ${n}${manySoon(wait)}`);
async function calledOff(s) {
  try { await unmakeServer(s); toast("Stopped. No server was made"); }
  catch (e) { console.error(e); toast(`${fbText(e, `Stopped, but ${s.name} is still in your server list`)} You can delete it in Server settings → Overview.`, { ms: 9000 }); }
  return false;
}
// it is there, but something in it isn't. rest: what is left of a layout, to go on with
async function madeBox({ s, part, rest }) {
  const bar = fmProgress({ label: "Copying the rest" });
  bar.hidden = true;
  const again = async () => { bar.hidden = false; try { return await copyLayout(s, rest, copySays(bar, rest), () => !w.el.isConnected); } finally { bar.hidden = true; } };
  const w = dialogBox({ id: "dlgMade", title: `${s.name} is made`, sub: part, icon: "info", body: rest && bar, focus: "ok", acts: rest ? [{ label: "Open it as it is", close: true }, { label: "Try the rest again", primary: true, fb: { busy: "Copying…", done: "Copied", fail: "Not all of it is copied" }, run: again }]
    : [{ label: "Go on", primary: true }] });
  if (await w.done && rest && rest.skipped) toast(copyMissed(rest));
}

// ---- joining. What a pasted text is: {kind, ...}. "" nothing; "mine" a server I'm in (s); "asked" one I asked to join
// already (j); "invite" to a protected server (I); "open" a server's one link (secret); else "no", with why
async function linkIs(text) {
  const t = String(text || "").trim(), I = inviteFrom(t), secret = I ? null : secretFrom(t), at = t.lastIndexOf("#");
  if (!t) return { kind: "" };
  if (!I && !secret) return { kind: "no", why: at >= 0 && MSG_HASH.test(t.slice(at)) ? "That is a link to a message. An invite lets you into the server first." : at >= 0 ? "That isn't a whole invite link: its end is missing." : "That isn't an invite link. It has a # and a long code at the end." };
  if (secret && await isDmSecret(secret)) return { kind: "no", why: "That link is for one of your direct messages, not a server." };
  const s = inviteMine(I, secret);
  if (s) return { kind: "mine", s };
  const id = I && (await inviteKeys(unb64u(I))).id, j = I && pendingJoins().find((x) => x.inv === id);
  if (j) return { kind: "asked", j };
  const host = /^https?:\/\/([^/?#]+)/i.exec(t);
  return { kind: I ? "invite" : "open", I, secret, host: host && host[1].toLowerCase() !== location.host ? host[1] : "" };
}
// join with it. It was pasted by the person, so nothing asks again (a link that was opened: protected/joins.js inviteAsk)
function linkGo(x, join) {
  if (x.kind === "mine") return openServer(x.s.id);
  if (x.kind === "asked") return startJoin(x.j, true);
  return x.kind === "invite" ? joinInvite(x.I) : join(x.secret);
}
export async function joinLink(text) { // (the setup's last step: the link was typed there, its window is gone)
  const x = await linkIs(text);
  return x.kind === "no" ? toast(x.why) : x.kind ? linkGo(x, joinSecret) : null;
}
// The window Join a server: it says at once what was pasted, and who still has to answer
export function joinFlow() {
  let is = { kind: "" }, turn = 0, wait = 0;
  const said = mkEl("div", { class: "js-said", role: "status", hidden: true });
  const show = () => {
    const shares = `Everyone in it sees your name${S.name ? ` (${S.name})` : ""} and your profile.`, far = is.host ? ` The link is from ${is.host}: if that is another Hive, open it there.` : "";
    const note = { mine: () => ({ icon: "check", title: `You're in ${is.s.name} already` }), asked: () => ({ icon: "hourglass", title: `You asked to join ${is.j.n} ${whenText(is.j.at)}`, text: "Someone in it still has to let you in." }),
      invite: () => ({ icon: "shield", title: "An invite to a protected server", text: `You ask to join, and someone in it lets you in. ${shares}${far}` }), open: () => ({ icon: "link", title: "A link to a server", text: `You're in right away. ${shares}${far}` }) }[is.kind];
    said.hidden = !note;
    said.replaceChildren(...(note ? [fmNote({ tone: "ok", ...note() })] : []));
    if (word() !== was) { was = word(); w.set({ acts: acts() }); }
    w.ready(!!note, is.kind === "no" ? "That isn't an invite link" : "Paste the link first");
  };
  const look = async (v) => {
    const t = ++turn, x = await linkIs(v);
    if (t !== turn) return;
    clearTimeout(wait);
    is = x; show();
    if (x.kind === "no") wait = setTimeout(() => { if (t === turn && box.isConnected) box.err(x.why); }, 700); // (someone types it by hand)
  };
  const box = fmField({ label: "Invite link", placeholder: `https://${location.host}/#…`, max: 500, spellcheck: false, enter: "go", type: "url", input: look,
    tool: isTouch && navigator.clipboard && navigator.clipboard.readText && { icon: "paste", label: "Paste", run: async () => { try { box.put((await navigator.clipboard.readText()).trim()); } catch { box.err("Hive can't read the clipboard here. Hold a finger in the box and choose Paste."); } } } });
  const go = async () => {
    const x = await linkIs(box.value);
    if (!x.kind || x.kind === "no") { box.err(x.why || "Paste the link first"); box.input.focus(); return false; }
    const job = Promise.resolve(linkGo(x, joinNow)), up = () => { const d = $("dlgJoinWait"); return d && d.open; };
    while (!up() && !(await Promise.race([job.then(() => true), sleep(60).then(() => false)]))); // (a window of its own takes over: waiting to be let in, or why it didn't work)
    w.close();
    return false;
  };
  const word = () => ({ mine: "Open it", asked: "Show the request" }[is.kind] || "Join");
  let was = word();
  const acts = () => [{ label: "Cancel", close: true }, { label: word(), primary: true, fb: { busy: "Joining…", fail: "Couldn't join" }, run: go }];
  const w = dialogBox({ id: "dlgJoinServer", title: "Join a server", sub: "With the invite link someone sent you.", icon: "link", focus: box.input, acts: acts(),
    body: [box, said, askedFor(() => w.close())] });
  w.ready(false, "Paste the link first");
}
// the servers I asked to join that didn't answer yet; a click shows the request, which can be taken back there
function askedFor(first = null) {
  const l = pendingJoins();
  return l.length > 0 && fmGroup({ title: "Waiting to be let in", bare: true }, lsList({ label: "Servers you asked to join", rows: l.map((j) => ({ pic: serverPic({ name: j.n }, "avatar sm"), title: j.n, sub: `Asked ${whenText(j.at)}`, go: true, run: () => { if (first) first(); startJoin(j, true); } })) }));
}

// ---- the page while there is no server: what one can do now (render/log.js). why: this browser can't (boot.js)
let welcomeWas = "";
export function welcomeDraw(why = "") {
  const now = JSON.stringify([why, !!account.token, pendingJoins().map((j) => [j.pid, j.n])]);
  if (welcomeWas === now) return;
  welcomeWas = now;
  const rows = [
    { icon: "plus", title: "Create a server", sub: "With its own channels and roles. Then invite people.", run: () => createFlow() },
    { icon: "link", title: "Join with an invite", sub: "Paste the link someone sent you.", run: () => joinFlow() },
    account.token ? { icon: "user-plus", title: "Add a friend", sub: "By their Hive username, to write or call.", run: () => { DM.tab = "add"; openHome(); } }
      : !GUEST && { icon: "key", title: "Sign in or create an account", sub: "Your servers and friends come with it.", run: () => { accountDialog("signin"); } }].filter(Boolean);
  $("welcome").replaceChildren(mkEl("div", { class: "wc-in" },
    mkEl("header", {}, hiveMark(), mkEl("h2", { text: "Welcome to Hive" }), mkEl("p", { text: "A server is where you and your friends talk. It is encrypted in your browser, so only the people in it can read it." })),
    why ? fmNote({ tone: "bad", text: why }) : lsList({ label: "How to start", rows: rows.map((r) => ({ ...r, go: true })) }), !why && askedFor()));
}

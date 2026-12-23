import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { DEMO_USER, GUEST, GUEST_PRE, secretFrom, store, toast, userKey } from "../core/helpers.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmField, fmGroup, fmNote, fmPick, fmPoints, fmRow, fmSwitch } from "../kit/form.js";
import { lsList, lsRow } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { account, accountRpc } from "./accounts.js";
import { afterSignIn, idVault } from "./vault.js";
import { accountDialog, hiveMark, serverSync } from "./server-list.js";
import { gifFavs } from "../features/gifs.js";
import { inviteFrom } from "../protected/invites.js";
import { inviteAsk, inviteDrop, joinInvite } from "../protected/joins.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { editProfileDialog } from "../people/edit-profile.js";
import { askNotify } from "../chat/notifications.js";
import { setTheme } from "../settings/sound-theme.js";
import { fmtTime } from "../render/message.js";
import { openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { createFlow, joinSecret, setName } from "../chat/flows.js";
import { prefs } from "../settings/prefs.js";
import { settingsSync } from "../settings/sync.js";
import { FX_LITE_DESC, usFxBadge, usPresetSwatch } from "../settings/tab-appearance.js";
import { DM } from "../dm/friends.js";
import { openHome } from "../dm/home.js";
import { homeDraw } from "../dm/friends-page.js";
import { backupPick } from "./backup.js";

// ---------- guest mode and the setup wizard ----------
// Guest mode (storage: GUEST_PRE near the top). Entering it marks this tab and reloads, so S, the
// account and the identity all start again from the guest's empty storage: a fresh identity and a
// "Guest-1234" name. A reload keeps the guest; closing the tab ends it.
// "Keep it" makes an account: signing up uploads the guest's identity, servers and settings (the
// usual identitySync / serverSync / settingsSync path, which reads the guest's storage). Then:
// - this browser has no Hive of its own (no identity, session or servers): the guest's keys move
//   into localStorage and the tab stops being a guest. This browser now is that account.
// - it has one: it's left exactly as it is. It may be someone else's (a guest on a shared computer),
//   so it neither becomes the guest's previous identity (rekeySync would hand its roles over) nor
//   gets replaced. The guest lives on in the account; signing in outside guest mode brings it here.
export const SETUP_DONE = "hive-setup-done"; // the wizard ran (or was skipped) for this person
export const SETUP_STEP = "hive-setup-step"; // a new guest tab picks the wizard up at this step after its reload
export const THEN_KEY = "hive-then" + (DEMO_USER ? "-as-" + DEMO_USER : ""); // sessionStorage: what a guest's last reload was for
export let bootDone = null;
const booted = new Promise((r) => { bootDone = r; });
function guestEnter() {
  try {
    sessionStorage.setItem(GUEST_PRE + "on", "1");
    sessionStorage.setItem(GUEST_PRE + "hive-name", "Guest-" + (1000 + (crypto.getRandomValues(new Uint16Array(1))[0] % 9000)));
    sessionStorage.setItem(GUEST_PRE + SETUP_STEP, "name");
  } catch { toast("This browser doesn't allow guest mode here"); return; }
  store.frozen = true;
  location.reload(); // keeps an invite link in the address: the guest tab gets it
}
// then: "signin" opens Sign in after the reload
export async function guestWipe(then = "") {
  if (account.token) {
    await Promise.allSettled([settingsSync.flush(), serverSync.flush(), gifFavs.flush()]);
    try { await accountRpc("hive_logout", { p_token: account.token }); } catch (e) { console.error(e); }
  }
  store.frozen = true; // nothing (drafts on pagehide...) writes guest keys back
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k && k.startsWith(GUEST_PRE)) sessionStorage.removeItem(k); }
    if (then) sessionStorage.setItem(THEN_KEY, then);
  } catch {}
  location.reload();
}
export async function guestLeave() {
  const kept = account.token && idVault.key;
  const ok = await confirmBox({ title: "Leave guest mode?",
    text: (kept ? `This guest is saved in your account ${account.user}: sign in to it to get its identity and servers back. `
      : "This guest's identity, servers and settings are deleted for good. To keep them, make an account first. ")
      + "The tab goes back to this browser's own Hive.",
    ok: "Leave guest mode" });
  if (ok) await guestWipe();
}
// this browser's own Hive (outside guest mode): only whether there is one, nothing of it is used
function deviceHasHive() {
  try {
    const get = (k) => localStorage.getItem(userKey(k));
    let list = [];
    try { list = JSON.parse(get("hive-servers")) || []; } catch {}
    return !!(get("hive-identity") || get("hive-session") || (Array.isArray(list) && list.length));
  } catch { return true; } // can't tell: leave it alone
}
// resolves true when the guest is saved in an account (the page may be reloading into it)
export async function guestKeep() {
  if (!GUEST) return false;
  if (!account.token && !(await accountDialog("signup"))) return false;
  if (!account.token || !idVault.key) { toast("Couldn't open your account's vault. Sign in again in this tab."); return false; }
  // the upload after signing up; on a retry (that one failed, e.g. offline) run it again
  await (store.json("hive-identity", {}).acct === account.user ? afterSignIn.last : afterSignIn());
  await Promise.allSettled([settingsSync.flush(), serverSync.flush(), gifFavs.flush()]);
  const me = store.json("hive-identity", null);
  if (!me || me.acct !== account.user) { toast("Couldn't save the guest to your account yet. Try again in a moment."); return false; }
  if (deviceHasHive()) {
    renderGuestBar();
    await confirmBox({ title: "Saved to " + account.user, ok: "OK",
      text: `Your guest identity, servers and settings are in the account ${account.user} now. This browser already has its own Hive, so that was left as it is. On another device (or a guest tab), just sign in. Only on your own device: leave guest mode and sign in to make ${account.user} this browser's Hive.` });
    return true;
  }
  // move in: every guest key to localStorage, then out of guest mode
  const keys = store.keys("hive-").filter((k) => k !== SETUP_STEP), wrote = [];
  try {
    for (const k of keys) { localStorage.setItem(userKey(k), sessionStorage.getItem(GUEST_PRE + k)); wrote.push(k); }
    localStorage.setItem(userKey(SETUP_DONE), "1");
  } catch (e) { // storage full: undo, stay a guest (the account has it all anyway)
    console.error(e);
    for (const k of wrote) { try { localStorage.removeItem(userKey(k)); } catch {} }
    toast("Saved to your account, but this browser's storage is full. It stays a guest tab: sign in on your other devices.");
    renderGuestBar();
    return true;
  }
  store.frozen = true;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i); if (k && k.startsWith(GUEST_PRE)) sessionStorage.removeItem(k); }
    sessionStorage.setItem(THEN_KEY, "kept");
  } catch {}
  location.reload();
  return true;
}
// the strip under the header in a guest tab
export function renderGuestBar() {
  let bar = $("guestBar");
  if (!GUEST) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = mkEl("div", { id: "guestBar", class: "banner guest", role: "status" });
    $("demo").after(bar);
  }
  const kept = !!(account.token && idVault.key);
  bar.textContent = "";
  bar.append(...[mkEl("span", { text: kept ? `Guest tab, signed in as ${account.user}. Gone from this browser when you close the tab.` : "Guest: everything here is gone when you close this tab" }),
    kept ? null : mkEl("button", { type: "button", class: "primary", text: "Keep it: make an account", onclick: () => guestKeep() }),
    // signed in, and this browser has no Hive of its own: it can become this account's for good
    kept && !deviceHasHive() ? mkEl("button", { type: "button", class: "primary", text: "Keep in this browser", onclick: () => guestKeep() }) : null,
    mkEl("button", { type: "button", class: "ghost", text: "Leave guest mode", onclick: guestLeave })].filter(Boolean));
  bar.hidden = false;
}

// The setup window, for new people: how to use Hive (account, sign in, this device, guest), a name, a look, notifications,
// then a first server. One question a step, nothing is chosen for anybody, and "Skip setup" is always there.
// main() opens it on a true first visit BEFORE the identity exists, and waits only for step 1 (setup.chosen): picking
// Guest reloads into a guest tab before anything lands in localStorage. The rest of the boot runs under the other steps.
// An invite link opened on a first visit becomes the last step's "Join this server" (main hands it over).
export const SETUP = { dlg: null, invite: "" };
export function firstVisit() {
  return !GUEST && !store.get("hive-identity") && !store.json("hive-servers", []).length && !account.token && !store.get(SETUP_DONE);
}
export const setupOpen = () => !!(SETUP.dlg && SETUP.dlg.open);
export function setupInvite(text) { SETUP.invite = text; if (setupOpen() && SETUP.redraw) SETUP.redraw(); }
// one question of the full window: a sign (an icon in a cell of the honeycomb, or an element), the question, a line about it
// and what is under it. The heading can get the cursor, for a step without a box to fill in (also: account/resets.js)
export function setupPage({ id = "setupTitle", icon, mark, title, lead }, ...body) {
  return mkEl("section", { class: "setup-step", "aria-labelledby": id }, mkEl("div", { class: "setup-top" }, mark || (icon && mkEl("span", { class: "setup-hex", "aria-hidden": "true", ico: icon })),
    mkEl("h2", { id, tabindex: "-1", text: title }), lead && mkEl("p", { class: "setup-lead", text: lead })), body);
}
const SETUP_LOOKS = ["system", "light", "dark", "midnight", "forest", "blossom"]; // the first ones on show; the rest are a click away
// again: from Settings (an existing person); step: "how" | "name" | "look" | "notify" | "start"
// signin: open Sign in straight away (they left guest mode to sign in)
// signup: open Create account straight away (the reset notice's "Create a new account")
export function setupWizard({ again = false, step = "how", signin = false, signup = false } = {}) {
  let chose = null, over = false, focus = null, all = false; // over: this window has done its part; focus: what gets the cursor in this step; all: every look on show
  const chosen = new Promise((r) => { chose = r; });
  const STEPS = ["how", "name", "look", "Notification" in window && Notification.permission === "default" && "notify", "start"].filter(Boolean);
  const first = !again && step === "how"; // nothing exists yet: boot is waiting on step 1
  let at = STEPS.includes(step) ? step : step === "notify" ? "start" : "how";
  if (at !== "how") chose("resume");
  const finish = async (then = null) => {
    over = true;
    store.set(SETUP_DONE, "1");
    store.del(SETUP_STEP);
    chose("device");
    SETUP.redraw = null;
    w.close();
    const inv = SETUP.invite; SETUP.invite = "";
    if (!then) { if (inv) inviteDrop(inv); return; }
    await booted; // the last step's actions need the saved servers loaded
    if (then === "invite") return inviteAsk(inv); // the link that brought them here: "Join a server?" (inviteAsk)
    if (then === "join") return joinFromText(inv); // a link they pasted in the last step: that was the answer
    if (then === "create") return createFlow();
    if (then === "friend") { openHome(); DM.tab = "add"; homeDraw(); }
  };
  const joinFromText = (t) => {
    const inv = inviteFrom(t);
    if (inv) return joinInvite(inv);
    const sec = secretFrom(t);
    if (!sec) return toast("That doesn't look like a full invite link");
    const known = [...S.servers.values()].find((x) => x.secret === sec);
    return known ? openServer(known.id) : joinSecret(sec);
  };
  // Skip setup / Esc: done; an invite link that brought them here still asks
  const skip = () => finish(SETUP.invite ? "invite" : null);
  // past step 1 the boot can go on; the step is kept so a reload (a new guest tab) picks it up again
  // the step is kept for a reload only on a first run: "Run setup again" doesn't come back on every start
  const go = (s) => { const dir = STEPS.indexOf(s) - STEPS.indexOf(at); at = s; if (s !== "how") chose("device"); if (!again) store.set(SETUP_STEP, s); draw(dir); };
  const next = () => { go(STEPS[STEPS.indexOf(at) + 1]); return false; };
  const back = { label: "Back", left: true, cls: "ghost", run: () => { go(STEPS[STEPS.indexOf(at) - 1]); return false; } };
  // signed in: the account brings the rest (name, settings, servers), so setup ends here
  const signIn = async () => {
    if (!(await accountDialog("signin"))) return;
    finish(SETUP.invite ? "invite" : null);
    toast("Signed in. Your servers and settings come from your account");
  };
  const signUp = async () => {
    if (GUEST) { if (await guestKeep()) { if (!store.frozen) go("name"); } return; }
    if (await accountDialog("signup")) go("name");
  };
  const beGuest = async () => {
    // back on step 1 of a first visit: the boot already made an identity here. Nothing uses it
    // yet, so it goes, and this browser stays a first visit (as if Guest was picked at once).
    const unused = first && !account.token && !S.servers.size && !store.json("hive-servers", []).length;
    if (!unused && !(await confirmBox({ title: "Switch this tab to a guest?", text: "This tab gets a new, empty guest identity. Your own Hive in this browser stays as it is: leave guest mode to get back to it.", ok: "Continue as guest", icon: "hourglass" }))) return;
    if (unused) { store.del("hive-identity"); store.del("hive-name"); store.del(SETUP_STEP); }
    guestEnter();
  };

  // ---- the steps: {icon | mark, title, lead, body: [...], acts, go: Enter on the question goes on}
  const HOW = () => {
    if (account.token) return { icon: "check", title: `You're signed in as ${account.user}`, lead: `Your identity, servers and settings sync with your account${GUEST ? ", in this guest tab" : ""}. The next steps are quick.`, go: true, acts: [{ label: "Next", primary: true, run: next }] };
    const row = (icon, title, sub, run, tag) => lsRow({ icon, title, sub, run, go: true, badges: [tag] });
    const signup = row("user-plus", GUEST ? "Keep it: make an account" : "Create an account", GUEST ? "Your guest identity, servers and settings move into it, for all your devices." : "Just a username and a password. The same Hive on all your devices.", signUp, { text: "Recommended", tone: "ok" });
    if (GUEST) return { icon: "hourglass", title: "Keep what you do here?", lead: "You're a guest: everything lives in this tab only.", body: [lsList({ label: "How to go on", rows: [signup, row("hourglass", "Stay a guest", "It's all gone when you close this tab. Links opened in another tab don't share this guest.", () => go("name"))] })] };
    return { mark: !again && hiveMark(), title: again ? "How do you want to use Hive?" : "Welcome to Hive", lead: again ? "What you write is end-to-end encrypted in your browser either way." : "Chat for you and your friends, end-to-end encrypted in your browser. How do you want to use it?", body: [
      fmGroup({ title: "With an account", level: 3 }, signup, row("key", "Sign in", "You already have a Hive account.", signIn)),
      fmGroup({ title: "Without one", level: 3 },
        row("monitor", first ? "Use on this device only" : "Keep using this device only", "Everything stays in this browser. You can make an account later.", () => { chose("device"); go("name"); }),
        row("hourglass", "Continue as guest", "Only this tab: it's all gone when you close it. Links opened in another tab start their own setup.", beGuest)),
      fmBtn({ label: "Restore from a backup…", icon: "upload", ghost: true, small: true, cls: "setup-quiet", tip: "A .hivebackup file you made in Hive before", run: () => { backupPick(); } }),
    ] };
  };
  const NAME = () => {
    const says = mkEl("b", {}), hello = mkEl("p", {}), face = mkEl("span", { class: "setup-face" });
    const show = (v) => { const n = clean(v, 30); says.textContent = n || "You"; hello.textContent = n ? `Hi, I'm ${n}` : "Hi everyone"; face.replaceChildren(memberAvatar(n || "You", ID.uid || "", "avatar")); };
    const name = fmField({ id: "setupName", label: "Your name", value: S.name, max: 30, placeholder: "What people call you", autocomplete: "nickname", emoji: true, enter: "next", hint: "Encrypted too: only people in your servers see it. Change it any time.", input: show });
    show(S.name);
    focus = name.input;
    return { icon: "user", title: "What should people call you?", lead: "This is how you look in a chat.", body: [
      mkEl("div", { class: "setup-live", "aria-hidden": "true" }, face, mkEl("div", {}, mkEl("div", {}, says, mkEl("time", { text: fmtTime(new Date()) })), hello)), name,
      // the profile editor needs a server to store a picture with, so on a first run the picture waits until then
      again && S.order.length ? fmGroup({}, fmRow({ icon: "image", title: "Picture, pronouns and about me", desc: "Your profile", go: () => { editProfileDialog(); } })) : fmNote({ icon: "image", text: "A picture, pronouns and an about me come with your first server: Settings → Profile." }),
    ], acts: [back, { label: "Next", primary: true, run: () => {
      const n = clean(name.value, 30);
      if (n && n !== S.name) setName(n);
      // a full or blocked storage keeps it for this page only: say so (setup goes on either way)
      if (n && store.get("hive-name") !== n) toast("Not saved: this browser couldn't store your name, it's used until you reload");
      return next();
    } }] };
  };
  const LOOK = () => {
    const now = HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", rest = HiveTheme.PRESET_ORDER.filter((k) => !SETUP_LOOKS.includes(k));
    if (rest.includes(now)) all = true;
    const card = (k) => {
      const p = HiveTheme.PRESETS[k];
      return { value: k, label: k === "system" ? "Same as my device" : p.name, tip: k === "system" ? "Light or dark, whichever your device uses" : p.desc, cls: SETUP_LOOKS.includes(k) ? "" : "rest",
        pic: k === "system" ? mkEl("span", { class: "us-tsw-split" }, usPresetSwatch("light"), usPresetSwatch("dark")) : usPresetSwatch(k), extra: usFxBadge(k !== "system" && HiveTheme.presetFx(k)) };
    };
    // one group of radio buttons, so the arrow keys go through all that are on show
    const pick = fmPick({ label: "Theme", look: "cards", cls: "setup-looks" + (all ? "" : " few"), value: now, options: [...SETUP_LOOKS, ...rest].map(card), set: (k) => { setTheme(k); } });
    const more = !all && fmBtn({ label: `Show ${rest.length} more`, icon: "palette", ghost: true, small: true, cls: "setup-quiet", run: () => { all = true; pick.classList.remove("few"); more.remove(); pick.querySelector(".rest input").focus(); } });
    focus = pick.querySelector("input:checked") || pick.querySelector("input");
    return { icon: "palette", title: "Pick a look", lead: "It changes right away. Your own themes and backgrounds are in Settings\u00a0→\u00a0Appearance.", body: [pick, more,
      // lighter effects: asked here, never decided for you (Settings → Accessibility has the same switch)
      fmGroup({}, fmSwitch({ id: "setupFxLite", title: "Lighter effects", desc: "For a slower computer: themes with glass and glow cost it less.", more: FX_LITE_DESC + " Change it any time in Settings → Accessibility.", on: HiveTheme.fxLite(), set: (on) => { HiveTheme.setFxLite(on); } })),
    ], acts: [back, { label: "Next", primary: true, run: next }] };
  };
  const NOTIFY = () => {
    const p = Notification.permission;
    // what one looks like (chat/notifications.js notify)
    const ping = mkEl("div", { class: "setup-ping", "aria-hidden": "true" }, hiveMark(), mkEl("div", {}, mkEl("b", { text: "Emma · #general (Friends)" }), mkEl("p", { text: "Movie night on Friday?" })), mkEl("time", { text: "now" }));
    if (p === "granted") return { icon: "bell", go: true, title: "Notifications are on", lead: "You get one for new messages while Hive isn't in front of you.", body: [ping, fmPoints([{ icon: "bell-off", title: "Too many?", text: "Right-click a server or a channel to mute it, or turn on Do not disturb." }, { icon: "volume", title: "The sound", text: "Another one, or none: Settings → Notifications & Sounds." }])], acts: [back, { label: "Next", primary: true, run: next }] };
    if (p === "denied") return { icon: "bell-off", go: true, title: "Notifications are blocked", lead: "Your browser doesn't let Hive show them. That's fine: unread messages still show in Hive and in the tab's title.", body: [fmNote({ icon: "info", text: "Changed your mind? Click the icon left of the address, allow notifications, and reload Hive." })], acts: [back, { label: "Next", primary: true, run: next }] };
    return { icon: "bell", title: "Know when someone writes?", lead: "Hive can show a notification for new messages while it isn't in front of you.", body: [ping, fmPoints([
      { icon: "bell", title: "Only if you want", text: "Your browser asks you once. You can turn it on later too: Settings → Notifications & Sounds." },
      { icon: "bell-off", title: "As few as you like", text: "Mute a server or a channel, only hear @mentions, or set quiet hours." }])],
    acts: [back, { label: "Not now", cls: "ghost", run: next }, { label: "Turn on notifications", primary: true, run: async () => { await askNotify(); if (at === "notify" && !over) draw(0); return false; }, fb: { busy: "Your browser asks…" } }] };
  };
  const START = () => {
    // the same "Join a server?" question as everywhere else comes after this (inviteAsk), not a join right here
    if (SETUP.invite) return { icon: "users", go: true, title: "Your invite is ready", lead: "You opened an invite link. Hive asks once more before you join that server.", acts: [back, { label: "Finish", primary: true, run: () => { finish("invite"); return false; } }] };
    const good = (t) => !!(inviteFrom(t) || secretFrom(t));
    let typed = false;
    const end = () => [back, { label: typed ? "Join" : "Finish", primary: true, run: () => {
      if (!typed) { finish(null); return false; }
      if (!link.ok()) return false;
      SETUP.invite = link.value.trim();
      finish("join");
      return false;
    } }];
    const link = fmField({ id: "setupLink", label: "An invite link from a friend", icon: "link", placeholder: "https://…#…", max: 500, spellcheck: false, enter: "go", check: (v) => (good(v.trim()) ? "" : "That doesn't look like a full invite link."), input: (v) => { if (!!v.trim() !== typed) { typed = !typed; w.set({ acts: end() }); } } });
    focus = link.input;
    return { icon: "users", title: S.order.length ? "A server to talk in" : "Your first server", lead: "A server is where you and your friends talk. Whoever has its invite link can join.", body: [link,
      lsList({ label: "Or", rows: [
        lsRow({ icon: "plus", title: "Create a server", sub: "Your own, with its own channels and roles. Then invite people.", run: () => finish("create"), go: true }),
        account.token && lsRow({ icon: "user-plus", title: "Add a friend", sub: "By their Hive username, to write to each other directly.", run: () => finish("friend"), go: true }),
      ] }),
    ], acts: end() };
  };
  const look = () => {
    focus = null;
    const p = { how: HOW, name: NAME, look: LOOK, notify: NOTIFY, start: START }[at](), body = setupPage(p, p.body || []), h = body.querySelector("h2");
    // ↑ ↓ move between the choices of a list, from the question too; Enter on a question without choices goes on
    body.onkeydown = (e) => {
      const rows = [...body.querySelectorAll(".ls-main")], a = document.activeElement, j = rows.indexOf(a), down = e.key === "ArrowDown";
      if (e.key === "Enter" && a === h && p.go) { e.preventDefault(); w.el.querySelector("button[type=submit]").click(); return; }
      if (!rows.length || (j < 0 && a !== h) || (!down && e.key !== "ArrowUp")) return;
      e.preventDefault(); (j < 0 ? rows.at(down ? 0 : -1) : rows[(j + (down ? 1 : -1) + rows.length) % rows.length]).focus();
    };
    // the cursor: in the box to fill in, else on the question itself (a screen reader reads it, and no choice looks made)
    focus ||= h;
    return { step: [STEPS.indexOf(at) + 1, STEPS.length], body, acts: p.acts || [] };
  };
  const draw = (dir) => { w.set({ ...look(), dir }); focus.focus({ preventScroll: true }); };
  const w = dialogBox({ id: "dlgSetup", size: "full", cls: "setup-dlg", title: "Set up Hive", pic: hiveMark(), tools: [fmBtn({ label: "Skip setup", ghost: true, small: true, run: () => { skip(); } })], focus: () => focus, onclose: () => { if (!over) skip(); }, ...look() });
  SETUP.dlg = w.el;
  SETUP.redraw = () => { if (at === "start") draw(0); };
  if (signin && at === "how" && !account.token && !GUEST) signIn();
  else if (signup && at === "how" && !account.token) signUp();
  return { chosen };
}

import { clean } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { DEMO_USER, GUEST, GUEST_PRE, secretFrom, store, toast, userKey } from "../core/helpers.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "./accounts.js";
import { afterSignIn, idVault } from "./vault.js";
import { accountDialog, serverSync } from "./server-list.js";
import { gifFavs } from "../features/gifs.js";
import { inviteFrom } from "../protected/invites.js";
import { inviteAsk, inviteDrop, joinInvite } from "../protected/joins.js";
import { mkEl } from "../server/settings-dialog.js";
import { setTheme } from "../settings/sound-theme.js";
import { openServer } from "../ui/navigation.js";
import { confirmBox } from "../ui/dialogs.js";
import { createFlow, joinSecret, setName } from "../chat/flows.js";
import { prefs } from "../settings/prefs.js";
import { settingsSync } from "../settings/sync.js";
import { FX_LITE_DESC, usFxBadge, usPresetSwatch } from "../settings/tab-appearance.js";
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

// The setup wizard, for new people: how to use Hive (account, sign in, this device, guest), a name,
// light or dark, then a first server. main() opens it on a true first visit BEFORE the identity
// exists, and waits only for step 1 (setup.chosen): picking Guest reloads into a guest tab before
// anything lands in localStorage. The rest of the boot runs under steps 2 to 4.
// An invite link opened on a first visit becomes step 4's "Join this server" (main hands it over).
export const SETUP = { dlg: null, invite: "" };
export function firstVisit() {
  return !GUEST && !store.get("hive-identity") && !store.json("hive-servers", []).length && !account.token && !store.get(SETUP_DONE);
}
export const setupOpen = () => !!(SETUP.dlg && SETUP.dlg.open);
export function setupInvite(text) { SETUP.invite = text; if (setupOpen() && SETUP.redraw) SETUP.redraw(); }
// again: from Settings (an existing person); step: "how" | "name" | "look" | "start"
// signin: open Sign in straight away (they left guest mode to sign in)
// signup: open Create account straight away (the reset notice's "Create a new account")
export function setupWizard({ again = false, step = "how", signin = false, signup = false } = {}) {
  let chose = null;
  const chosen = new Promise((r) => { chose = r; });
  let dlg = $("dlgSetup");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgSetup", class: "setup-dlg", "aria-labelledby": "setupTitle" }); document.body.append(dlg); }
  SETUP.dlg = dlg;
  const STEPS = ["how", "name", "look", "start"];
  const first = !again && step === "how"; // nothing exists yet: boot is waiting on step 1
  let at = STEPS.includes(step) ? step : "how";
  if (at !== "how") chose("resume");
  const finish = async (then = null) => {
    store.set(SETUP_DONE, "1");
    store.del(SETUP_STEP);
    chose("device");
    SETUP.redraw = null;
    if (dlg.open) dlg.close();
    const inv = SETUP.invite; SETUP.invite = "";
    if (!then) { if (inv) inviteDrop(inv); return; }
    await booted; // step 4's actions need the saved servers loaded
    if (then === "invite") return inviteAsk(inv); // the link that brought them here: "Join a server?" (inviteAsk)
    if (then === "join") return joinFromText(inv); // a link they pasted in step 4: that was the answer
    if (then === "create") return createFlow();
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
  dlg.oncancel = (e) => { e.preventDefault(); skip(); };
  // past step 1 the boot can go on; the step is kept so a reload (a new guest tab) picks it up again
  // the step is kept for a reload only on a first run: "Run setup again" doesn't come back on every start
  const go = (s) => { at = s; if (s !== "how") chose("device"); if (!again) store.set(SETUP_STEP, s); draw(); };
  const btn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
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
  const draw = () => {
    const i = STEPS.indexOf(at);
    dlg.textContent = "";
    const head = mkEl("div", { class: "setup-top" },
      mkEl("span", { class: "setup-count", text: `Step ${i + 1} of ${STEPS.length}` }),
      mkEl("div", { class: "setup-dots", "aria-hidden": "true" }, STEPS.map((s, j) => mkEl("span", { class: j <= i ? "on" : "" }))),
      btn("Skip setup", skip, "link-btn setup-skip"));
    const body = mkEl("div", { class: "setup-body" });
    const foot = mkEl("div", { class: "setup-foot" });
    const back = i > 0 ? btn("Back", () => go(STEPS[i - 1]), "ghost") : null;
    let focus = null;
    if (at === "how") {
      body.append(mkEl("h2", { id: "setupTitle", text: "Welcome to Hive" }),
        mkEl("p", { class: "setup-lead", text: "Chat that's end-to-end encrypted in your browser. A server is just an invite link: whoever has the link can join." }));
      const choice = (title, desc, run, tag = "") => mkEl("button", { type: "button", class: "setup-choice", onclick: run },
        mkEl("span", { class: "setup-choice-title" }, title, tag && mkEl("span", { class: "us-pill ok", text: tag })), mkEl("span", { class: "setup-choice-desc", text: desc }));
      const list = mkEl("div", { class: "setup-choices", role: "group", "aria-label": "How do you want to use Hive?" });
      if (account.token) {
        body.append(mkEl("p", { class: "setup-note", text: `You're signed in as ${account.user}${GUEST ? " in this guest tab" : ""}. Your identity, servers and settings sync with your account.` }));
        const next = btn("Next", () => go("name"), "primary");
        foot.append(mkEl("span"), next);
        focus = next;
      } else if (GUEST) {
        list.append(choice("Keep it: make an account", "Your guest identity, servers and settings move into the account and sync across devices.", signUp, "Recommended"),
          choice("Stay a guest", "Only this tab: it's all gone when you close it. Links opened in another tab don't share this guest.", () => go("name")));
      } else {
        list.append(choice("Create an account", "Your identity, servers and settings sync across your devices. Just a username and a password.", signUp, "Recommended"),
          choice("Sign in", "You already have a Hive account.", signIn),
          choice(first ? "Use on this device only" : "Keep using this device only", "No account. Everything stays in this browser, the way Hive always worked.", () => { chose("device"); go("name"); }),
          choice("Restore from a backup", "A .hivebackup file you made in Hive before.", backupPick),
          choice("Continue as guest", "Only this tab: it's all gone when you close it. Links opened in another tab start their own setup.", async () => {
            // back on step 1 of a first visit: the boot already made an identity here. Nothing uses it
            // yet, so it goes, and this browser stays a first visit (as if Guest was picked at once).
            const unused = first && !account.token && !S.servers.size && !store.json("hive-servers", []).length;
            if (!unused && !(await confirmBox({ title: "Switch this tab to a guest?", text: "This tab gets a new, empty guest identity. Your own Hive in this browser stays as it is: leave guest mode to get back to it.", ok: "Continue as guest" }))) return;
            if (unused) { store.del("hive-identity"); store.del("hive-name"); store.del(SETUP_STEP); }
            guestEnter();
          }));
      }
      if (list.childElementCount) {
        body.append(list);
        // ↑ ↓ move between the choices
        list.onkeydown = (e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          const all = [...list.children], j = all.indexOf(document.activeElement);
          if (j < 0) return;
          e.preventDefault();
          all[(j + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
        };
        focus = list.firstChild;
      }
    } else if (at === "name") {
      const input = mkEl("input", { id: "setupName", value: S.name, maxLength: 30, placeholder: "Your name", autocomplete: "nickname" });
      const form = mkEl("form", { class: "setup-form", noValidate: true },
        mkEl("h2", { id: "setupTitle", text: "What should people call you?" }),
        mkEl("p", { class: "setup-lead", text: "Your name is encrypted too: only people in your servers see it. You can change it any time." }),
        mkEl("label", { class: "acc-field", for: "setupName" }, mkEl("span", { text: "Display name" })), input,
        // the profile editor needs a server to store a picture with, so the picture waits until then
        mkEl("p", { class: "setup-note", text: "A profile picture, pronouns and an about me can wait: Settings → Profile, once you're in a server." }));
      form.onsubmit = (e) => {
        e.preventDefault();
        const n = clean(input.value, 30);
        if (n && n !== S.name) setName(n);
        // a full or blocked storage keeps it for this page only: say so (setup goes on either way)
        if (n && store.get("hive-name") !== n) toast("Not saved: this browser couldn't store your name, it's used until you reload");
        go("look");
      };
      body.append(form);
      foot.append(back, mkEl("button", { type: "button", class: "primary", text: "Next", onclick: () => form.requestSubmit() }));
      focus = input;
    } else if (at === "look") {
      body.append(mkEl("h2", { id: "setupTitle", text: "Pick a look" }),
        mkEl("p", { class: "setup-lead", text: "It changes right away. Your own themes and backgrounds are in Settings → Appearance." }));
      // the presets as cards, like Settings → Appearance (a radio group: arrow keys move between them)
      const fs = mkEl("fieldset", { class: "setup-theme us-radios", "aria-label": "Theme" });
      const grid = mkEl("div", { class: "us-tgrid setup-tgrid" });
      const curT = HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system";
      for (const k of HiveTheme.PRESET_ORDER) {
        const r = mkEl("input", { type: "radio", name: "setupTheme", value: k, id: "setupTheme-" + k, class: "us-tcard-in" });
        r.checked = k === curT;
        r.onchange = () => { if (!r.checked) return; setTheme(k); for (const c of grid.querySelectorAll(".us-tcard")) c.classList.toggle("on", c.contains(r)); };
        const sw = k === "system" ? mkEl("span", { class: "us-tsw-split" }, usPresetSwatch("light"), usPresetSwatch("dark"))
          : usPresetSwatch(k);
        const label = k === "system" ? "Same as my device" : HiveTheme.PRESETS[k].name;
        grid.append(mkEl("div", { class: "us-tcard" + (k === curT ? " on" : "") }, r, mkEl("label", { for: "setupTheme-" + k, title: label }, sw, mkEl("span", { class: "us-tcard-name", text: label })), usFxBadge(k !== "system" && HiveTheme.presetFx(k))));
      }
      fs.append(grid);
      // lighter effects: asked here, never decided for you (Settings → Accessibility has the same switch)
      const lid = "setupFxLite", lite = mkEl("input", { type: "checkbox", id: lid, class: "us-switch", role: "switch" });
      lite.checked = HiveTheme.fxLite();
      lite.onchange = () => HiveTheme.setFxLite(lite.checked);
      const liteRow = mkEl("div", { class: "setup-lite" }, lite,
        mkEl("label", { for: lid }, mkEl("b", { text: "Lighter effects" }), mkEl("span", { class: "setup-lite-d", text: FX_LITE_DESC + " Change it any time in Settings → Accessibility." })));
      body.append(fs, liteRow);
      foot.append(back, btn("Next", () => go("start"), "primary"));
      focus = fs.querySelector("input:checked") || fs.querySelector("input");
    } else {
      body.append(mkEl("h2", { id: "setupTitle", text: "Get started" }));
      if (SETUP.invite) {
        // the same "Join a server?" question as everywhere else comes after this (inviteAsk), not a join right here
        body.append(mkEl("p", { class: "setup-lead", text: "You opened an invite link. When you finish, Hive asks whether you want to join that server." }));
        const done = btn("Finish", () => finish("invite"), "primary");
        foot.append(back, done);
        focus = done;
      } else {
        body.append(mkEl("p", { class: "setup-lead", text: "Got an invite link from a friend? Paste it here. Or make a server of your own and invite people to it." }));
        const link = mkEl("input", { id: "setupLink", placeholder: "https://…#…", maxLength: 500, autocomplete: "off", spellcheck: "false" });
        const err = mkEl("p", { class: "acc-err", role: "alert", hidden: true });
        const form = mkEl("form", { class: "setup-form", noValidate: true },
          mkEl("label", { class: "acc-field", for: "setupLink" }, mkEl("span", { text: "Invite link" })),
          mkEl("div", { class: "setup-join" }, link, mkEl("button", { type: "submit", class: "primary", text: "Join" })), err);
        form.onsubmit = (e) => {
          e.preventDefault();
          const t = link.value.trim();
          if (!inviteFrom(t) && !secretFrom(t)) { err.textContent = t ? "That doesn't look like a full invite link." : "Paste an invite link first."; err.hidden = false; link.focus(); return; }
          SETUP.invite = t;
          finish("join");
        };
        body.append(form, mkEl("div", { class: "setup-or", text: "or" }), btn("Create a server", () => finish("create")));
        foot.append(back, btn("Skip for now", () => finish(null), "ghost"));
        focus = link;
      }
    }
    dlg.append(mkEl("div", { class: "setup-card" }, head, body, foot.childElementCount ? foot : null));
    if (!dlg.open) dlg.showModal();
    if (focus) focus.focus();
  };
  SETUP.redraw = () => { if (at === "start") draw(); };
  draw();
  if (signin && at === "how" && !account.token && !GUEST) signIn();
  else if (signup && at === "how" && !account.token) signUp();
  return { chosen };
}

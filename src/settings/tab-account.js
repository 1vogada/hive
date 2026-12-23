import { colorFor, copy, GUEST } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { saveBar } from "../ui/save-bar.js";
import { ID } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns, fmCopy, fmGroup, fmNote, fmPill, fmPoints, fmRow, fmTick } from "../kit/form.js";
import { account } from "../account/accounts.js";
import { ACCF, trustDialog } from "../account/trusted.js";
import { idVault } from "../account/vault.js";
import { accountDialog, signOutRun } from "../account/server-list.js";
import { safetyNumber } from "../server/settings-dialog.js";
import { profileLocal } from "../people/profiles.js";
import { paintNs } from "../people/name-style.js";
import { paintImg } from "../people/pictures.js";
import { profileEditor } from "../people/edit-profile.js";
import { cur } from "../render/render.js";
import { confirmBox } from "../ui/dialogs.js";
import { prefs } from "./prefs.js";
import { customLine, meWithDot } from "./status.js";
import { closeUserSettings, usGo, usRefresh, usRenderSection } from "./page.js";
import { wipeDevice } from "./tab-data.js";
import { guestKeep, guestLeave, setupWizard } from "../account/setup.js";
import { deleteAccountFlow, devicesPart } from "../account/devices.js";

// ---------- User settings → My Account ----------
// Who I am here: the card on top as others see it, the Hive account (or what one is good for), the devices it is signed in
// on (account/devices.js), the key behind everything I send, and at the end the ways out.
// Profile, Privacy & Safety and Devices & Data have files of their own beside this one (people/edit-profile.js for Profile).

// is what I have here in my Hive account too?
export const inAccount = () => !!(account.token && idVault.key);
// mode, opts: accountDialog's; the page is drawn again once it is done (signed in or not)
const accountFlow = (mode, opts) => { accountDialog(mode, opts).then(() => usRefresh({ nav: true })); };
const syncOn = () => accountFlow("signin", { reason: "Enter your password once on this device to keep your identity and server list in sync." });

export async function usLogout() {
  // signing out alone leaves the identity and the server keys here: whoever opens Hive next reads everything. The box is
  // only offered when it's all in the account too (and not in a guest tab, which forgets itself).
  const all = inAccount() && !GUEST ? fmTick({ id: "logoutAll", title: "Remove everything from this device too", desc: "For a computer other people use. Signing in again brings it back, except unsent drafts, plugins and AI keys." }) : null;
  if (!(await confirmBox({ title: "Sign out?", ok: "Sign out", extra: () => all,
    text: "Your identity, servers and settings stay on this device: whoever uses it can still open Hive and read your messages.",
    run: signOutRun(() => !!all && all.input.checked), fb: { busy: "Signing out…", done: "Signed out", fail: "Not signed out" } }))) return;
  if (all && all.input.checked) return wipeDevice();
  usRefresh({ nav: true });
}

// me as others see me
function meCard() {
  const p = profileLocal(), s = cur() || [...S.servers.values()][0] || null;
  const banner = mkEl("div", { class: "me-card-b" }), name = mkEl("span", { class: "me-card-n", text: S.name || "No name yet" });
  banner.style.background = p.ac || colorFor(ID.uid || S.name || "?");
  paintImg(banner, s, p.bn);
  paintNs(name, p.ns);
  return mkEl("section", { class: "me-card", "aria-label": "You" }, banner,
    mkEl("div", { class: "me-card-in" }, meWithDot(),
      mkEl("div", { class: "me-card-t" }, name,
        mkEl("span", { class: "me-card-s", text: account.token ? "@" + account.user + (GUEST ? ", in a guest tab" : "") : GUEST ? "Guest, only in this tab" : "Not signed in, only in this browser" }),
        prefs.custom && customLine(prefs.custom)),
      fmBtn({ label: "Edit profile", icon: "edit", run: () => usGo("profile") })));
}
const WHY_ACCOUNT = [
  { icon: "monitor", title: "The same Hive on every device", text: "Your identity, servers, friends, GIF favourites and settings follow you." },
  { icon: "shield", title: "Nothing lost with this browser", text: "Without one, clearing the browser's data takes your identity and servers with it." },
  { icon: "lock", title: "A username and a password, no email", text: "Your password never leaves this device." },
];
function accountPart() {
  if (!account.token) return fmGroup({ title: "Hive account", desc: GUEST ? "You're a guest: everything is gone when you close this tab. An account keeps it." : "You can chat without one. This is what it does for you." }, fmPoints(WHY_ACCOUNT),
    GUEST ? fmBtns(fmBtn({ label: "Keep it: make an account", primary: true, run: () => { guestKeep().then(() => usRefresh({ nav: true })); } }), fmBtn({ label: "Sign in", tip: "Only in this tab", run: () => accountFlow("signin") }), fmBtn({ label: "Leave guest mode…", ghost: true, run: () => { guestLeave(); } }))
      : fmBtns(fmBtn({ label: "Create an account", primary: true, run: () => accountFlow("signup") }), fmBtn({ label: "Sign in", run: () => accountFlow("signin") }), fmBtn({ label: "Forgot your password?", ghost: true, run: () => accountFlow("recover") })));
  const byName = prefs.frFrom === "everyone" || prefs.frFrom === "fof"; // (the friend directory gives my card out then)
  return fmGroup({ title: "Hive account", badge: ACCF.trusted && { text: "Trusted: bigger limits", tone: "ok" } },
    fmRow({ title: "Username", desc: byName ? "You sign in with it, and friends can add you by it." : "You sign in with it. Nobody can find you by it.", more: "It can't be changed. In your servers people see your display name (Profile), not this. Who can find you by it: Privacy & Safety → Who can send you friend requests.", value: account.user, ctl: fmBtn({ icon: "copy", ghost: true, small: true, aria: "Copy your username", tip: "Copy", run: () => { copy(account.user, "Username copied"); } }) }),
    fmRow({ title: "Password", desc: "Changing it signs your other devices out.", ctl: fmBtn({ label: "Change…", aria: "Change password", run: () => accountFlow("change") }) }),
    fmRow({ title: "Recovery code", desc: "The only way back in if you forget your password.", more: "You saw it once: when you made the account, or when you last reset your password. Keep it in a password manager, because nobody can reset the password for you. Resetting your password with the code gives you a new one. Lost it? An encrypted backup (Devices & Data) keeps your identity and servers too." }),
    fmRow({ title: "Identity and server sync", desc: idVault.key ? "Your identity, servers and settings follow you to every device you sign in on." : "Off on this device: only your settings follow you.", ctl: idVault.key ? fmPill("On", "ok") : fmPill("Off", "warn") }),
    ACCF.manager && fmRow({ title: "Trusted accounts", desc: "Who gets bigger limits on this Hive. You manage it.", go: () => trustDialog() }));
}
const identityPart = () => fmGroup({ title: "Your identity", desc: "Everything you send is signed with a key that is only yours.", more: "The key is made and kept in this browser" + (inAccount() ? ", and encrypted in your account" : "") + ". Your user ID is a hash of its public half, the same in every server. A role, a nickname or owning a server belongs to this ID, not to your name." },
  fmRow({ title: "User ID", desc: "The same in every server.", stack: true, ctl: fmCopy({ value: ID.uid, say: "User ID copied" }) }),
  fmRow({ title: "Safety number", desc: "Compare it with what a friend sees on your profile, in person or on a call. When it matches, messages from you really are from you.", stack: true, ctl: fmCopy({ value: safetyNumber(ID.uid), say: "Safety number copied", cls: "acc-safety" }) }));

export function usAccount(el) {
  el.append(meCard());
  if (account.token && !idVault.key) el.append(fmNote({ tone: "warn", title: "Your identity and servers don't sync here yet", text: "Enter your password once on this device, and they follow you.", act: { label: "Turn sync on…", primary: true, run: syncOn } }));
  el.append(accountPart());
  if (account.token) el.append(devicesPart());
  el.append(identityPart(), fmGroup({ title: account.token ? "Setup and signing out" : "Setup" },
    fmRow({ title: "Setup wizard", desc: "The first steps again: account, name, light or dark, joining a server.", ctl: fmBtn({ label: "Start", aria: "Start the setup wizard", run: () => { closeUserSettings(); setupWizard({ again: true }); } }) }),
    account.token && fmRow({ title: "Sign out of this device", desc: "Your account keeps what is in it.", ctl: fmBtn({ label: "Sign out…", icon: "logout", run: () => { usLogout(); } }) })));
  if (account.token) el.append(fmGroup({}, fmRow({ icon: "trash", tone: "danger", title: "Delete my account…", desc: "Your username, identity and everything saved in the account, for good.", go: () => { deleteAccountFlow(); } })));
}

// --- Profile: the same form as the Edit profile window, with a save bar
export function usProfile(el) {
  let bar = null;
  const again = () => usRenderSection({ keepScroll: true }), ed = profileEditor({ changed: () => { if (bar) bar.saveCheck(); } });
  const save = mkEl("button", { type: "submit", class: "primary", text: "Save", "data-fb": "profile-save" });
  const form = mkEl("form", { noValidate: true, class: "pf-page" }, ed.el, bar = saveBar(save, { dirty: ed.dirty, discard: again }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!ed.ok() || !(await withFeedback(save, ed.save, ed.fb))) return;
    bar.saveCheck(); // (what was typed meanwhile isn't saved yet)
    setTimeout(() => { if (form.isConnected) usRefresh({ nav: true }); }, 700); // (the check shows first; not under someone's fingers)
  };
  el.append(form);
}

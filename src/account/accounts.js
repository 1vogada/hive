import { DEMO } from "../core/constants.js";
import { store } from "../core/helpers.js";
import { getSb } from "../core/transport.js";
import { ACCF, accFlagsLoad, demoAccountRpc } from "./trusted.js";
import { idVault } from "./vault.js";
import { serverSync } from "./server-list.js";
import { gifFavs } from "../features/gifs.js";
import { pnoteSync } from "../people/private-notes.js";
import { myNickSync } from "../people/nicknames.js";
import { readSync } from "../chat/read-markers.js";
import { settingsSync } from "../settings/sync.js";
import { notesReset } from "../notes/notes.js";
import { sessionEnded } from "./devices.js";

// ---------- accounts ----------
// Username + password + one recovery code, for things that follow you to other devices (GIF
// favourites, settings, and your identity and server list). Nothing to do with your chat name.
// The database side is setup-accounts.sql + setup-accounts-v2.sql: plain Postgres functions
// called with rpc. In demo mode a fake backend in localStorage stands in for it.
//
// Version 2 accounts (all new ones; old ones move over when they sign in) never send the password
// or the recovery code. The browser stretches each one (accountKeys) into "auth", which the
// database stores as a bcrypt hash like a password, and a "vault" AES key that never leaves the
// browser. The browser makes the recovery code itself. See "Your identity on every device" below.
export const account = {
  token: store.get("hive-session") || "",
  user: store.get("hive-session-user") || "",
  booted: Promise.resolve(),
  set(token, user) {
    this.token = token; this.user = user;
    store.set("hive-session", token); store.set("hive-session-user", user);
    accFlagsLoad(); // trusted / Hive manager (trusted accounts)
    gifFavs.reset(); gifFavs.load();
    settingsSync.reset(); settingsSync.load();
  },
  clear() {
    const kept = store.get("hive-session"), newer = !!kept && kept !== this.token; // another tab of this browser has signed in again since: that sign-in stays
    this.token = ""; this.user = "";
    if (!newer) { store.del("hive-session"); store.del("hive-session-user"); }
    ACCF.manager = ACCF.trusted = false; ACCF.tok = "";
    gifFavs.reset();
    settingsSync.reset();
    serverSync.reset();
    readSync.reset();
    myNickSync.reset();
    pnoteSync.reset();
    idVault.close(newer);
    notesReset(); // (forgets the notes and locks the hidden ones)
  },
};
export async function accountRpc(fn, args) {
  let data, error;
  if (DEMO) {
    try { data = await demoAccountRpc(fn, args); } catch (e) { error = { message: e.message, code: e.code }; }
  } else {
    try { ({ data, error } = await getSb().rpc(fn, args)); } catch (e) { error = { message: String(e && e.message || e) }; }
  }
  if (error) {
    // the session ended on the server: signed out from another device (that has its own window), the password changed or the
    // account deleted there, or the Hive was reset. An answer to a session from before this one says nothing about this one
    if (error.code === "28000" && (!args || !args.p_token || args.p_token === account.token)) sessionEnded("You were signed out of your Hive account");
    const offline = !error.code && /fetch|network/i.test(error.message || "");
    const e = new Error(offline ? "Couldn't reach the server. Check your connection and try again." : error.message || "Something went wrong.");
    e.code = error.code;
    throw e;
  }
  if (data && typeof data === "object" && typeof data.error === "string") throw new Error(data.error);
  return data;
}
// a save that runs by itself: what went wrong is only in the console, and who waits for it hears false (accountSave)
export const worked = (job) => job.then(() => true, (e) => { console.error(e); return false; });

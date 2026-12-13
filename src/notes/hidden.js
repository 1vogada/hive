import { enc } from "../core/constants.js";
import { b64u, store, toast, unb64u } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { account, accountRpc } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { mkEl } from "../server/settings-dialog.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import {
  HID_AAD, HID_ACC, HID_AWAY, HID_CHK, HID_IDLE, HID_ROUNDS, noteFilesForget, noteOpen, notesOk, notesOn, NV,
} from "./notes.js";
import { notesDraw, notesTray } from "./view.js";

// ---- hidden notes (tier 2)
async function hidKey(pw, salt, it) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(pw).normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: it }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
// the account's hidden-notes record {salt, it, chk}, or null when there is none yet
async function hidRecord() {
  const blob = await accountRpc("hive_get", { p_token: account.token, p_key: HID_ACC });
  const o = blob && blob.v ? await idVault.unseal(HID_ACC, blob) : null;
  return o && typeof o.salt === "string" && o.chk && Number.isFinite(o.it) ? o : null;
}
async function hidMake(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), key = await hidKey(pw, salt, HID_ROUNDS);
  return { key, rec: { v: 1, salt: b64u(salt), it: HID_ROUNDS, chk: await seal(key, HID_CHK, { ok: 1 }) } };
}
const hidSaveRec = async (rec) => accountRpc("hive_set", { p_token: account.token, p_key: HID_ACC, p_value: await idVault.seal(HID_ACC, rec) });
const HID_PW_MIN = 6;
// a second password field for "type it again", in ask()'s dialog
function hidAgainField() {
  const f = mkEl("input", { type: "password", autocomplete: "off", placeholder: "Type it again", "aria-label": "Type the password again" });
  f.style.cssText = "width: 100%; margin-top: 8px";
  return f;
}
export async function hidUnlock() {
  if (!notesOk()) return toast("Sign in to your Hive account first");
  if (NV.hk) { hidShow(true); return; }
  let rec;
  try { rec = await hidRecord(); } catch (e) { return toast("Couldn't check: " + e.message); }
  if (!rec) { // the first time: pick the password
    const again = hidAgainField();
    await ask({ title: "Set a password for hidden notes", password: true, max: 200, ok: "Set password", extra: again, placeholder: "Password",
      hint: "Hidden notes are encrypted with this password and only appear after you type /unlock here. Nobody can reset it for you: if you forget it, your hidden notes are lost for good.",
      run: async (pw) => {
        if ([...pw].length < HID_PW_MIN) throw new Error(`At least ${HID_PW_MIN} characters`);
        if (pw !== again.value) throw new Error("The two passwords don't match");
        if ((await hidRecord())) throw new Error("A hidden notes password was just set on another device. Close this and try /unlock again.");
        const { key, rec } = await hidMake(pw);
        await hidSaveRec(rec);
        await hidOpened(key);
      }, fb: { busy: "Setting…", done: "Unlocked", fail: "Not set" } });
    again.value = "";
    return;
  }
  const it = Math.min(Math.max(rec.it | 0, 100000), 5000000);
  await ask({ title: "Unlock hidden notes", password: true, max: 200, ok: "Unlock", placeholder: "Password",
    run: async (pw) => {
      const key = await hidKey(pw, unb64u(rec.salt), it);
      try { await unseal(key, HID_CHK, rec.chk.iv, rec.chk.ct); } catch { throw new Error("Wrong password"); }
      await hidOpened(key);
    }, fb: { busy: "Unlocking…", done: "Unlocked", fail: "Not unlocked" } });
}
async function hidOpened(key) {
  NV.hk = key;
  for (const r of NV.rows.values()) if (r.t == null) await noteOpen(r);
  hidArm();
  hidShow(true);
}
export function hidShow(on) {
  NV.hid = !!(on && NV.hk); NV.edit = null; NV.att = []; notesTray();
  const ta = NV.el && NV.el.querySelector("textarea");
  if (ta) ta.value = "";
  notesDraw(true);
}
// forget the key and every decrypted hidden note
export function hidLock(why = "") {
  clearTimeout(NV.idle); clearTimeout(NV.away); NV.idle = NV.away = 0;
  if (!NV.hk) return;
  const wasHid = NV.hid;
  NV.hk = null; NV.hid = false;
  for (const r of NV.rows.values()) if (r.h) { noteFilesForget(r.f || []); r.t = null; r.f = []; r.h = false; }
  if (NV.edit && !NV.rows.get(NV.edit)?.t) NV.edit = null;
  if (wasHid && NV.el) { const ta = NV.el.querySelector("textarea"); if (ta) ta.value = ""; NV.att = []; notesTray(); }
  notesDraw(true);
  if (why) toast(why);
}
// locks after HID_IDLE without a key or a click in Notes to self
export function hidArm() {
  clearTimeout(NV.idle);
  if (NV.hk) NV.idle = setTimeout(() => hidLock("Hidden notes locked (5 minutes without use)"), HID_IDLE);
}
document.addEventListener("visibilitychange", () => {
  clearTimeout(NV.away); NV.away = 0;
  if (document.hidden && NV.hk) NV.away = setTimeout(() => hidLock(), HID_AWAY);
});
export async function hidChangePw() {
  if (!NV.hk) return;
  const again = hidAgainField();
  await ask({ title: "Change the hidden notes password", password: true, max: 200, ok: "Change", extra: again, placeholder: "New password",
    hint: "Every hidden note is encrypted again with the new one. If you forget it, your hidden notes are lost for good.",
    run: async (pw) => {
      if ([...pw].length < HID_PW_MIN) throw new Error(`At least ${HID_PW_MIN} characters`);
      if (pw !== again.value) throw new Error("The two passwords don't match");
      const { key, rec } = await hidMake(pw);
      const hid = [...NV.rows.values()].filter((r) => r.h && r.t != null);
      const sealed = [];
      for (const r of hid) sealed.push([r, await seal(key, HID_AAD, r.f && r.f.length ? { v: 1, t: r.t, f: r.f } : { v: 1, t: r.t })]);
      // the notes first: if this stops halfway, the old password still opens the rest (and the new record isn't there yet)
      for (const [r, b] of sealed) { await accountRpc("hive_note_put", { p_token: account.token, p_id: r.id, p_body: b }); r.b = b; }
      await hidSaveRec(rec);
      NV.hk = key; hidArm();
    }, fb: { busy: "Changing…", done: "Changed", fail: "Not changed" } });
  again.value = "";
}
export async function hidReset() {
  const gone = [...NV.rows.values()].filter((r) => r.t == null || r.h);
  await confirmBox({ title: "Delete all hidden notes?", ok: "Delete them and the password",
    text: `For a forgotten password: this deletes every hidden note${NV.hk ? "" : " (the notes your account can't open without it)"} and the password, for good. Then /unlock sets a new password.`,
    run: async () => {
      for (let i = 0; i < gone.length; i += 1000) await accountRpc("hive_note_del", { p_token: account.token, p_ids: gone.slice(i, i + 1000).map((r) => r.id) });
      await accountRpc("hive_set", { p_token: account.token, p_key: HID_ACC, p_value: { v: 0 } });
      for (const r of gone) NV.rows.delete(r.id);
      hidLock();
    }, fb: { busy: "Deleting…", done: "Deleted", fail: "Not deleted" } });
}
// ---- flashlight (hidden notes): the notes are blank except a circle of light around the pointer, so someone looking
// over your shoulder sees almost nothing. Phones: hold a finger on the notes to light up under it. On by default; the
// switch and the size are remembered on this device ("hive-notes-flash": {on, r}). Ctrl+. switches it. The box you
// type in stays readable.
export const FLASH_KEY = "hive-notes-flash", FLASH_MIN = 50, FLASH_MAX = 260;
export const flashPrefs = () => { const o = store.json(FLASH_KEY, null) || {}; return { on: o.on !== false, r: Math.min(Math.max(Number(o.r) || 110, FLASH_MIN), FLASH_MAX) }; };
export function flashSet(p) { store.set(FLASH_KEY, JSON.stringify({ ...flashPrefs(), ...p })); notesDraw(); }
const FP = { x: -9999, y: -9999 }; // the light, in page coordinates (off the page: dark)
export function flashPaint() {
  const rows = NV.el && NV.el.querySelector(".notes-rows.flash");
  if (!rows) return;
  const b = rows.getBoundingClientRect();
  rows.style.setProperty("--fx", FP.x - b.left + "px");
  rows.style.setProperty("--fy", FP.y - b.top + "px");
  rows.style.setProperty("--fr", flashPrefs().r + "px");
}
export function flashAt(x, y) { FP.x = x; FP.y = y; flashPaint(); }
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key !== "." && e.code !== "Period") || !notesOn() || !NV.hid) return;
  e.preventDefault();
  flashSet({ on: !flashPrefs().on });
  toast(flashPrefs().on ? "Flashlight on: move the pointer (or hold a finger) over a note to read it" : "Flashlight off");
});

import { enc } from "../shared/basics.js";
import { b64u, store, toast, unb64u } from "../core/helpers.js";
import { seal, unseal } from "../core/crypto.js";
import { fmBtn, fmField } from "../kit/form.js";
import { account, accountRpc } from "../account/accounts.js";
import { idVault } from "../account/vault.js";
import { quietError } from "../server/role-picker.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { keyHit } from "../settings/shortcuts.js";
import {
  HID_ACC, HID_AWAY, HID_CHK, HID_IDLE, HID_OLD, HID_ROUNDS, hidAad, noteFilesForget, noteOpen, notesOk, notesOn, NV,
} from "./notes.js";
import { notesDraw, notesTray } from "./view.js";

// ---- hidden notes (tier 2)
// (extractable: a password change keeps this key, sealed with the new one, until every note has moved over; it only
// ever lives in memory, like before)
async function hidKey(pw, salt, it) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(pw).normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: it }, base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}
// the account's hidden-notes record {salt, it, chk}, or null when there is none yet
export async function hidRecord() {
  const blob = await accountRpc("hive_get", { p_token: account.token, p_key: HID_ACC });
  const o = blob && blob.v ? await idVault.unseal(HID_ACC, blob) : null;
  return o && typeof o.salt === "string" && o.chk && Number.isFinite(o.it) ? o : null;
}
async function hidMake(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), key = await hidKey(pw, salt, HID_ROUNDS);
  return { key, rec: { v: 1, salt: b64u(salt), it: HID_ROUNDS, chk: await seal(key, HID_CHK, { ok: 1 }) } };
}
const hidSaveRec = async (rec) => accountRpc("hive_set", { p_token: account.token, p_key: HID_ACC, p_value: await idVault.seal(HID_ACC, rec) });
const HID_PW_MIN = 8; // (for a new one; it was 6 until 22 Dec 2026)
// a second password box for a new password, under ask()'s own; and what is wrong with the first one
const hidAgainField = () => fmField({ label: "Type it again", type: "password", max: 200 });
const hidShort = (pw) => ([...pw].length < HID_PW_MIN ? `At least ${HID_PW_MIN} characters` : "");
// Making the key takes a moment. Who closes the window in it (Esc, because somebody comes in), leaves Notes to self or signs out
// finds them locked. el: something in that window, which goes too
const hidHere = (el) => { const token = account.token; return () => (el.isConnected && notesOn() && account.token === token) || (el.closest("dialog").close(), false); };
export async function hidUnlock() {
  if (!notesOk()) return toast("Sign in to your Hive account first");
  if (NV.hk) { hidShow(true); return; }
  const token = account.token;
  let rec;
  try { rec = await hidRecord(); } catch (e) { return toast("Couldn't check: " + e.message); }
  if (!notesOn() || token !== account.token) return; // (left meanwhile: no window about them anywhere else)
  if (!rec) { // the first time: pick the password
    const again = hidAgainField(), here = hidHere(again);
    await ask({ title: "Set a password for hidden notes", icon: "lock", label: "Password", password: "new-password", max: 200, ok: "Set password", extra: again, valid: hidShort,
      hint: "Hidden notes are encrypted with this password and only appear after you type /unlock here. Nobody can reset it for you: if you forget it, your hidden notes are lost for good.",
      run: async (pw) => {
        if (pw !== again.value) { again.err("The two passwords don't match"); again.input.focus(); return false; }
        if ((await hidRecord())) throw new Error("A hidden notes password was just set on another device. Close this and try /unlock again.");
        const { key, rec } = await hidMake(pw);
        if (!here()) return false; // (closed: there is none then)
        await hidSaveRec(rec);
        return (await hidOpened(key, null, here)) || "Password set";
      }, fb: { busy: "Setting…", done: "Unlocked", fail: "Not set" } });
    again.value = "";
    return;
  }
  const it = Math.min(Math.max(rec.it | 0, 100000), 5000000);
  const forgot = fmBtn({ label: "Forgot the password?", ghost: true, small: true, cls: "acc-forgot", fb: false, run: async (e, b) => { const d = b.closest("dialog"); if (await hidReset()) d.close(); } }), here = hidHere(forgot);
  await ask({ title: "Unlock hidden notes", hint: "With the password you set for them.", label: "Password", password: "off", max: 200, ok: "Unlock", extra: forgot,
    run: async (pw) => {
      const key = await hidKey(pw, unb64u(rec.salt), it);
      if (!here()) return false;
      try { await unseal(key, HID_CHK, rec.chk.iv, rec.chk.ct); } catch { throw quietError("Wrong password"); }
      // a password change that stopped halfway: the old key comes with the new password (hidFinish moves the rest)
      let old = null;
      if (rec.old) try { old = await crypto.subtle.importKey("raw", unb64u((await unseal(key, HID_OLD, rec.old.iv, rec.old.ct)).k), "AES-GCM", true, ["encrypt", "decrypt"]); } catch {}
      if (!(await hidOpened(key, old, here))) return false;
      if (old) hidFinish(rec).catch((e) => console.error(e)); // (in the background; tried again at the next unlock)
    }, fb: { busy: "Unlocking…", done: "Unlocked", fail: "Not unlocked" } });
}
// → are they open now? (here: hidHere's)
async function hidOpened(key, old, here) {
  if (!here()) return false;
  NV.hk = key; NV.hko = old;
  for (const r of NV.rows.values()) if (r.t == null) await noteOpen(r);
  if (!here()) { if (NV.hk === key) hidLock(); return false; }
  hidArm();
  hidShow(true);
  return true;
}
// moves every hidden note still under the old password (NV.hko) to the current one, then drops the old key from the
// account's record rec. Only once every note is loaded: a note it didn't see would be left under a key nobody has.
async function hidFinish(rec) {
  const key = NV.hk;
  if (!key || !NV.hko || NV.st !== "ok") return;
  for (const r of [...NV.rows.values()].filter((x) => x.h && x.old && x.t != null)) {
    const b = await seal(key, hidAad(r.id), r.f && r.f.length ? { v: 1, t: r.t, f: r.f } : { v: 1, t: r.t });
    await accountRpc("hive_note_put", { p_token: account.token, p_id: r.id, p_body: b });
    r.b = b; r.old = false;
  }
  if (NV.hk !== key) return; // locked meanwhile: the next unlock finishes
  const now = await hidRecord();
  if (!now || !now.old || now.chk.ct !== rec.chk.ct) return; // finished, reset or changed again elsewhere
  const { old, ...done } = now;
  await hidSaveRec(done);
  NV.hko = null;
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
  NV.hk = null; NV.hko = null; NV.hid = false;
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
  await ask({ title: "Change the hidden notes password", icon: "key", label: "New password", password: "new-password", max: 200, ok: "Change password", extra: again, valid: hidShort,
    hint: "Every hidden note is encrypted again with the new one. If you forget it, your hidden notes are lost for good.",
    run: async (pw) => {
      if (pw !== again.value) { again.err("The two passwords don't match"); again.input.focus(); return false; }
      if (NV.st !== "ok") throw new Error("Your notes are still loading. Try again in a moment.");
      const prev = await hidRecord();
      if (!prev) throw new Error("Hidden notes were reset on another device.");
      if (NV.hko) await hidFinish(prev); // an earlier change that stopped halfway: finish it first
      if (NV.hko) throw new Error("An earlier password change hasn't finished yet. Try again in a moment.");
      const { key, rec } = await hidMake(pw);
      if (!again.isConnected) return false; // (closed: it stays the old one)
      if (!NV.hk) throw new Error("They were locked meanwhile. Unlock them again first.");
      // the new record goes first and keeps the old key, sealed with the new one: from here on only the new password
      // opens anything, and if this stops halfway (tab closed, connection lost), the next unlock with the new password
      // still opens every note and finishes moving them (hidFinish). Before, the notes moved first under a key whose
      // salt was only saved at the end: stopping halfway lost them for good.
      const raw = new Uint8Array(await crypto.subtle.exportKey("raw", NV.hk));
      const next = { ...rec, old: await seal(key, HID_OLD, { k: b64u(raw) }) };
      raw.fill(0);
      await hidSaveRec(next);
      NV.hko = NV.hk; NV.hk = key; hidArm();
      for (const r of NV.rows.values()) if (r.h && r.t != null) r.old = true;
      try { await hidFinish(next); }
      catch (e) { console.error(e); toast("Password changed. Some hidden notes still have to move over: that finishes the next time you unlock them."); }
    }, fb: { busy: "Changing…", done: "Changed", fail: "Not changed" } });
  again.value = "";
}
export async function hidReset() {
  const gone = [...NV.rows.values()].filter((r) => r.t == null || r.h);
  return confirmBox({ title: "Delete all hidden notes?", ok: "Delete them and the password",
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
  if (e.defaultPrevented || !keyHit(e, "flash") || !notesOn() || !NV.hid) return;
  e.preventDefault();
  flashSet({ on: !flashPrefs().on });
  toast(flashPrefs().on ? "Flashlight on: move the pointer (or hold a finger) over a note to read it" : "Flashlight off");
});

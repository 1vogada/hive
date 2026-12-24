import { invEnded } from "../shared/gov-rules.js";
import { b64u, copy, fileWord, inviteUrl, sideBySide, toast, unb64u } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { aesKey, hkdfHex, hkdfRaw, seal, sha256hex } from "../core/crypto.js";
import { mkEl } from "../kit/el.js";
import { whenText } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { gated, locked, serverRpc, withWrite } from "./keys.js";
import { rotateKey, tokenHash } from "./wraps.js";
import { quietError } from "../server/role-picker.js";
import { serverPic } from "../render/render.js";
import { ask } from "../ui/dialogs.js";
import { nowSrv } from "../features/disappearing.js";

// --- invites
// the invite dialog's choices (setup-servers.sql allows 1 minute to 30 days or never, 1 to 1000 uses or no limit).
// The defaults (7 days, no limit) are what the quick "copy a link" paths make.
export const INV_EXP = [[1800, "30 min"], [3600, "1 hour"], [21600, "6 hours"], [43200, "12 hours"], [86400, "1 day"], [604800, "7 days"], [2592000, "30 days"], [0, "Never"]];
export const INV_MAX = [[1, "1"], [5, "5"], [10, "10"], [25, "25"], [50, "50"], [100, "100"], [0, "No limit"]];
export const INV_DEF = { exp: 604800, max: 0 };
export async function inviteKeys(raw) {
  const open = await hkdfHex(raw, "hive/invite/open/v1");
  return { open, id: await sha256hex(open), key: await aesKey(await hkdfRaw(raw, "hive/invite/key/v1")), revoke: await hkdfHex(raw, "hive/invite/revoke/v1") };
}
export async function lobbyKeys(raw) {
  return { room: await hkdfHex(raw, "hive/lobby/room/v1"), key: await aesKey(await hkdfRaw(raw, "hive/lobby/key/v1")), token: await hkdfHex(raw, "hive/lobby/write/v1") };
}
export const inviteLink = (I) => location.origin + location.pathname + "#i." + I;
export function inviteFrom(text) {
  const t = String(text || "").trim(), at = t.lastIndexOf("#i.");
  const I = at >= 0 ? t.slice(at + 3) : t.startsWith("i.") ? t.slice(2) : "";
  try { return unb64u(I).length === 32 ? I : null; } catch { return null; }
}
// exp: seconds (0 = never), max: uses (0 = no limit). Returns the link.
export async function createInvite(s, exp, max, chId = null, out = null, { role = null, label = "" } = {}) { // out.row: the invite event's row (bot approvals)
  if (locked(s)) throw new Error("You don't have this server's current key");
  const I = crypto.getRandomValues(new Uint8Array(32)), G = crypto.getRandomValues(new Uint8Array(32));
  const ik = await inviteKeys(I), lob = await lobbyKeys(G);
  // ch: a channel invite, opens that channel once in (channel features; older apps ignore it)
  const blob = await seal(ik.key, "hive/invite/" + ik.id, { v: 1, pid: s.pid, g: b64u(G), n: s.name, o: s.g.owner, ...(chId ? { ch: chId } : {}) });
  await withWrite(s, async (wt) => serverRpc("hive_invite_create", {
    p_server: s.pid, p_token: wt, p_id: ik.id, p_iv: blob.iv, p_ct: blob.ct, p_lobby_room: lob.room, p_lobby_hash: await tokenHash(lob.token),
    p_revoke_hash: await tokenHash(ik.revoke), p_expires_in: exp || null, p_max_uses: max || null,
  }));
  const row = await sendGov(s, { k: "invite", id: ik.id, i: b64u(I), g: b64u(G), exp: exp ? Math.round(nowSrv() + exp * 1000) : null, max: max || null, ...(role ? { role } : {}), ...(label ? { label } : {}) });
  if (out) out.row = row;
  return inviteLink(b64u(I));
}
// What the settings log says is what counts: nobody's Hive lets anyone in with an invite that is revoked there. The database hears of it
// as well, so that whoever opens the link is told at once. It takes the link's own key for that, or a moderator's (an app that was
// changed can have put another link in the log)
const linkOff = async (s, inv) => serverRpc("hive_invite_revoke", { p_id: inv.id, p_auth: (await inviteKeys(unb64u(inv.i))).revoke })
  .catch((e) => { const mod = s.ks.m[s.g.epoch] || s.ks.o; if (!mod || !/can.t revoke/.test(e.message)) throw e; return serverRpc("hive_invite_revoke", { p_id: inv.id, p_auth: mod }); });
export async function revokeInvite(s, inv) {
  await linkOff(s, inv).catch((e) => { if (!/can.t revoke|Unknown invite/.test(e.message)) throw e; }); // (no connection: nothing is done yet)
  await sendGov(s, { k: "invite-revoke", id: inv.id });
}
// Somebody was kicked or banned in a protected server: everyone who is left gets a new key. A ban has ended every invite as well: its
// event says so (BAN_ENDS), and the links that were still open stop opening before the key changes.
// → {inv: what to say about the invites, err: why the key didn't change, or null}
export const BAN_ENDS = { inv: true }; // (invitesEnd in src/shared/gov-rules.js)
export async function shutOut(s, uid, ban) {
  const at = ban && (s.g.bans.get(uid) || {}).id, over = [...s.g.invites.values()].filter((inv) => at && inv.cut === at && !(inv.exp && inv.exp <= nowSrv()));
  const open = over.filter((inv) => !invEnded(s.g, { ...inv, revoked: false }, nowSrv())), n = open.length, out = { inv: "", err: null };
  const off = (list) => sideBySide(list, 6, (inv) => linkOff(s, inv).catch(() => linkOff(s, inv)).catch((e) => console.error(e))); // (a second try, for a phone on a train)
  if (n) out.inv = ` ${n} open invite${n === 1 ? " was" : "s were"} revoked too (they could have come back with one as someone new): make a new one when you need it.`;
  await off(open);
  try { await rotateKey(s); } catch (e) { console.error(e); out.err = e; }
  off(over.filter((inv) => !open.includes(inv))); // (used up, says the settings log: any member's app can write that)
  return out;
}
// the copy-invite buttons: a legacy server's secret link, or a new 7-day invite
export async function copyInvite(s) {
  if (!gated(s)) return copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately");
  try { copy(await createInvite(s, INV_DEF.exp, INV_DEF.max), "Invite link copied: it works for 7 days, no use limit (click Invite for more options)"); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// the same, as a QR code to scan
export async function showInviteQr(s) {
  if (!gated(s)) return qrDialog(s, inviteUrl(s.secret), INV_OPEN_QR);
  try { qrDialog(s, await createInvite(s, INV_DEF.exp, INV_DEF.max), invQrNote({ exp: Date.now() + INV_DEF.exp * 1000, max: INV_DEF.max })); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// an invite link as a QR code to scan. qr.js draws it in the page: the link is the key, so no QR service ever sees it.
// note: what whoever scans it can do, and for how long
export const INV_OPEN_QR = "Anyone who scans this can join and read everything in the server. Only show it to people you trust.";
export function qrDialog(s, link, note) {
  let m;
  try { m = window.HiveQR.matrix(link); } catch (e) { console.error(e); toast("Couldn't make a QR code of that link"); return; }
  const name = s.name || "Hive server";
  dialogBox({ id: "dlgQr", title: "Scan to join", sub: name, pic: serverPic(s, "avatar sm"), size: "md", focus: "ok",
    body: mkEl("figure", { class: "qr-card" }, window.HiveQR.toSvg(m, { label: "QR code of an invite to " + name }), note && mkEl("figcaption", {}, note)),
    acts: [{ label: "Save picture", icon: "download", left: true, keep: true, fb: { done: "Saved" }, run: () => saveQr(m, name) },
      { label: "Copy link", primary: true, keep: true, fb: { done: "Copied" }, run: () => copyLink(link) }] });
}
// for a window's button: "Copied" on the button itself, and where the browser says no, the link to copy by hand
async function copyLink(link) {
  try { await navigator.clipboard.writeText(link); } catch { await ask({ title: "Copy this", value: link, max: 4000 }); return false; }
}
// whole pixels per module and about 1000px across: sharp when printed or shown on another screen
async function saveQr(m, name) {
  const c = window.HiveQR.toCanvas(m, { scale: Math.max(4, Math.floor(1000 / (m.length + 8))) }), b = await new Promise((r) => c.toBlob(r, "image/png"));
  if (!b) throw quietError("the picture couldn't be made");
  const url = URL.createObjectURL(b), a = document.createElement("a");
  a.href = url; a.download = "hive-invite-" + fileWord(name, "server") + ".png";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
// what an invite allows, in words (the invite window, its QR code, the page Invites)
export const invUntil = (exp) => (exp ? "until " + whenText(exp) : "until someone revokes it");
export const invFor = (n) => (n === 1 ? "one person" : n ? `${n} people` : "any number of people");
export const invQrNote = (inv) => `Anyone who scans this can ask to join. It works ${invUntil(inv.exp)}, for ${invFor(inv.max)}.`;

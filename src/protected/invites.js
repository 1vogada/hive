import { P } from "../shared/governance.js";
import { B64K } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { b64u, copy, inviteUrl, toast, unb64u } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { aesKey, hkdfHex, hkdfRaw, seal, sha256hex } from "../core/crypto.js";
import { CLOCK } from "../core/identity.js";
import { iCan } from "../server/governance.js";
import { gated, locked, serverRpc, withWrite } from "./keys.js";
import { tokenHash } from "./wraps.js";
import { mkEl } from "../server/settings-dialog.js";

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
  const row = await sendGov(s, { k: "invite", id: ik.id, i: b64u(I), g: b64u(G), exp: exp ? Math.round(Date.now() + CLOCK.off + exp * 1000) : null, max: max || null, ...(role ? { role } : {}), ...(label ? { label } : {}) });
  if (out) out.row = row;
  return inviteLink(b64u(I));
}
export async function revokeInvite(s, inv) {
  const ik = await inviteKeys(unb64u(inv.i));
  await serverRpc("hive_invite_revoke", { p_id: inv.id, p_auth: ik.revoke });
  await sendGov(s, { k: "invite-revoke", id: inv.id });
}
// After a ban: the banned person could read every invite link in the settings log, so they could come
// straight back as someone new. Every open invite stops working in the database (anyone with the link may
// revoke it there) and is marked revoked in the settings log where I may (my own, or Manage server).
// Returns how many.
export async function banRevokeInvites(s) {
  if (!s.g || !s.g.prot) return 0;
  let n = 0;
  for (const inv of [...s.g.invites.values()].slice(0, 200)) {
    if (!inv || inv.revoked || !B64K.test(inv.i || "") || (inv.exp && inv.exp < Date.now())) continue;
    try {
      await serverRpc("hive_invite_revoke", { p_id: inv.id, p_auth: (await inviteKeys(unb64u(inv.i))).revoke });
      n++;
      if (inv.by === s.me || iCan(s, P.MANAGE_SERVER)) await sendGov(s, { k: "invite-revoke", id: inv.id });
    } catch (e) { console.error(e); }
  }
  return n;
}
export const banInvNote = (n) => n ? ` ${n} open invite${n === 1 ? " was" : "s were"} revoked too (they could have come back with one as someone new): make a new one when you need it.` : "";
// the copy-invite buttons: a legacy server's secret link, or a new 7-day invite
export async function copyInvite(s) {
  if (!gated(s)) return copy(inviteUrl(s.secret), "Invite link copied. Anyone with it can join, share it privately");
  try { copy(await createInvite(s, INV_DEF.exp, INV_DEF.max), "Invite link copied: it works for 7 days, no use limit (click Invite for more options)"); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// the same, as a QR code to scan
export async function showInviteQr(s) {
  if (!gated(s)) return qrDialog(s, inviteUrl(s.secret), "Anyone who scans this can join and read everything in the server. Only show it to people you trust.");
  try { qrDialog(s, await createInvite(s, INV_DEF.exp, INV_DEF.max), "Anyone who scans this can ask to join. This invite works for 7 days, with no use limit (click Invite for more options)."); }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "No invite made")); }
}
// an invite link as a QR code. qr.js draws it in the page: the link is the key, so no QR service ever sees it
export function qrDialog(s, link, note) {
  let m;
  try { m = window.HiveQR.matrix(link); } catch (e) { console.error(e); toast("Couldn't make a QR code of that link"); return; }
  let dlg = $("dlgQr");
  if (!dlg) { dlg = mkEl("dialog", { id: "dlgQr", class: "qr-dlg", "aria-labelledby": "qrTitle" }); document.body.append(dlg); }
  const name = s.name || "Hive server";
  dlg.textContent = "";
  dlg.append(mkEl("h3", { id: "qrTitle", text: name }),
    mkEl("div", { class: "qr-box" }, window.HiveQR.toSvg(m, { label: "QR code of an invite to " + name })),
    mkEl("p", { class: "muted", text: note }),
    mkEl("div", { class: "row end" },
      mkEl("button", { type: "button", text: "Download PNG", onclick: () => saveQr(m, name) }),
      mkEl("button", { type: "button", text: "Copy link", onclick: () => copy(link, "Invite link copied") }),
      mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() })));
  if (!dlg.open) dlg.showModal();
}
// whole pixels per module and about 1000px across: sharp when printed or shown on another screen
function saveQr(m, name) {
  const c = window.HiveQR.toCanvas(m, { scale: Math.max(4, Math.floor(1000 / (m.length + 8))) });
  c.toBlob((b) => {
    if (!b) { toast("Couldn't make the picture"); return; }
    const url = URL.createObjectURL(b), a = document.createElement("a");
    a.href = url; a.download = "hive-invite-" + (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "server") + ".png";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, "image/png");
}
// what the QR dialog says about one invite (the invite dialog, Server settings → Invites)
export function invQrNote(inv) {
  return `Anyone who scans this can ask to join until the invite is revoked. ${invTerms(inv)}.`;
}
// One wording for an invite's terms, in the invite dialog and in Server settings → Invites:
// "Expires 16 Nov, 14:30 · up to 10 people"; with joined: "… · 3 of 10 joined · 7 left" (dead: no "left").
function invWhen(t) {
  const d = new Date(t), o = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  if (d.getFullYear() !== new Date().getFullYear()) o.year = "numeric";
  return d.toLocaleString([], o);
}
export function invTerms(inv, joined = null, dead = false) {
  const exp = !inv.exp ? "Never expires" : (inv.exp <= Date.now() ? "Expired " : "Expires ") + invWhen(inv.exp);
  const ppl = (n) => `${n} ${n === 1 ? "person" : "people"}`;
  const uses = joined == null ? (inv.max ? "up to " + ppl(inv.max) : "no limit on people")
    : inv.max ? `${joined} of ${inv.max} joined` + (dead ? "" : ` · ${Math.max(0, inv.max - joined)} left`) : `${joined} joined` + (dead ? "" : " · no limit");
  return exp + " · " + uses;
}

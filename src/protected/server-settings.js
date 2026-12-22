import { P } from "../shared/governance.js";
import { copy, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { mkEl } from "../kit/el.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { locked, serverRpc, withWrite } from "./keys.js";
import { copyInvite, inviteLink, invQrNote, invTerms, qrDialog, revokeInvite, showInviteQr } from "./invites.js";
import { grantJoin, joinWhy, openInviteDialog, openJoins } from "./invite-dialog.js";
import {
  fmtDate, memberAvatar, refreshServerSettings, renderServerSettings, roleChip, SD, srvCard, uidTag,
} from "../server/settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";

// ---------- protected servers in Server settings: the Invites tab (Protection itself: server/overview.js) ----------
// the Invites tab: a legacy server's one link; a protected server's new invites, join requests and invites so far
export function srvInvites(s, el) {
  const g = s.g;
  if (!g.prot) {
    el.append(srvCard("Invite link",
      mkEl("p", { text: "This server has one invite link. Anyone who has it can read everything and join, and that can't be taken back: there's no way to revoke it or to remove someone for real." }),
      mkEl("p", { class: "muted", text: isOwner(s) ? "Protect the server (Overview) to get invites that expire or can be revoked, and kicks and bans that lock people out for real." : "Once the server is protected (by its owner, in Overview) there are invites that expire, and kicks and bans that lock people out for real. Until then, only share the link with people you trust." }),
      iCan(s, P.CREATE_INVITE) ? mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Invite people…", onclick: () => openInviteDialog(s) }),
        mkEl("button", { type: "button", text: "Copy invite link", onclick: () => copyInvite(s) }),
        mkEl("button", { type: "button", text: "Show QR code", onclick: () => showInviteQr(s) }))
        : mkEl("p", { class: "muted", text: "You don't have Create invite." })));
    return;
  }
  if (locked(s)) { el.append(srvCard("Invites", mkEl("p", { class: "muted", itext: "🔒 This device doesn't have the server's current key." }))); return; }
  const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
  // a new invite
  if (iCan(s, P.CREATE_INVITE)) {
    // the invite dialog (how long, how many people, which channel; then the link, QR code, Share)
    el.append(srvCard("Create an invite", mkEl("p", { class: "muted", text: "Whoever opens the link asks to join; a member's Hive lets them in (or a moderator, with manual approval). The link only works until it expires, is used up or revoked." }),
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", ico: "link", text: "Create invite…", onclick: () => openInviteDialog(s) }))));
  }
  // join requests
  const manual = g.approval === "manual", reqs = openJoins(s);
  const appr = mkEl("div", { class: "inv-appr" });
  for (const [v, l] of [["auto", "Let people in automatically: any member's Hive checks the invite"], ["manual", "A moderator approves every join request"]]) {
    appr.append(mkEl("label", { class: "check" }, mkEl("input", { type: "radio", name: "invAppr", value: v, checked: g.approval === v, disabled: !iCan(s, P.MANAGE_SERVER),
      onchange: async () => {
        await withFeedback(null, () => sendGov(s, { k: "server-setting", key: "approval", value: v }), { done: v === "manual" ? "Join requests now wait for a moderator" : "People with a valid invite get in automatically", fail: "Not changed" });
        if (SD.s === s) renderServerSettings(); // a refused one goes back to what it is
      } }), mkEl("span", { text: l })));
  }
  const list = mkEl("div", { class: "mem-table" });
  for (const r of reqs) {
    const why = joinWhy(s, r), inv = g.invites.get(r.inv);
    list.append(mkEl("div", { class: "mem-row inv-req" }, memberAvatar(r.n, r.uid, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: r.n }), " ", mkEl("span", { class: "uid", text: uidTag(r.uid) })),
        mkEl("div", { class: "muted small", text: `asked ${fmtDate(r.at)} ${new Date(r.at).toLocaleTimeString([], { timeStyle: "short" })}` + (inv ? ` · invite by ${nameOf(s, inv.by)}` + (inv.label ? ` (${inv.label})` : "") + (inv.role && g.roles.has(inv.role) ? `, gives ${g.roles.get(inv.role).name}` : "") : "") + (why ? ` · can't get in: ${why}` : manual ? " · waiting for a moderator" : " · being let in…") })),
      mkEl("div", {}),
      mod ? mkEl("div", { class: "row" },
        !why && mkEl("button", { type: "button", class: "primary", text: "Let in", "data-fb": "join-in:" + r.req, onclick: async (e) => {
          if (await withFeedback(e.currentTarget, () => grantJoin(s, r), { busy: "Letting in…", done: "Let in", fail: "Not let in" })) toast(`${r.n} is in`);
          renderServerSettings();
        } }),
        mkEl("button", { type: "button", text: "Turn down", "data-fb": "join-deny:" + r.req, onclick: async (e) => {
          await withFeedback(e.currentTarget, () => sendGov(s, { k: "join-deny", req: r.req, u: r.uid }), { busy: "Turning down…", done: "Turned down", fail: "Not turned down" });
          renderServerSettings();
        } })) : mkEl("div", {})));
  }
  if (!reqs.length) list.append(mkEl("p", { class: "muted", text: "No join requests waiting." }));
  el.append(srvCard("Join requests", appr, list));
  // the invites
  const st = SD.invStats && SD.invStats.s === s ? SD.invStats : null;
  if (!st || Date.now() - st.at > 15000) {
    SD.invStats = { s, at: Date.now(), map: st ? st.map : new Map() };
    withWrite(s, (wt) => serverRpc("hive_invite_list", { p_server: s.pid, p_token: wt }))
      .then((rows) => { SD.invStats = { s, at: Date.now(), map: new Map(rows.map((x) => [x.id, x])) }; if (SD.s === s && SD.tab === "invites") refreshServerSettings(); })
      .catch((e) => console.error(e));
  }
  const stats = (SD.invStats && SD.invStats.map) || new Map();
  const tbl = mkEl("div", { class: "mem-table" });
  for (const inv of [...g.invites.values()].reverse()) {
    const db = stats.get(inv.id), joined = (g.admits.get(inv.id) || new Set()).size;
    const expired = (inv.exp && inv.exp <= Date.now()) || (db && db.expires_at && Date.parse(db.expires_at) <= Date.now()), usedUp = inv.max && joined >= inv.max;
    const state = inv.revoked || (db && db.revoked) ? "revoked" : expired ? "expired" : usedUp ? "used up" : "";
    // the invite dialog's wording ("Expires 16 Nov, 14:30 · 3 of 10 joined · 7 left"), plus how often it was opened
    const head = state && state !== "expired" ? state[0].toUpperCase() + state.slice(1) : ""; // "Revoked", "Used up" ("Expired …" is in the terms)
    const dbExp = db && db.expires_at ? Date.parse(db.expires_at) : null, until = inv.exp && dbExp ? Math.min(inv.exp, dbExp) : inv.exp || dbExp;
    const uses = invTerms({ exp: until, max: inv.max }, joined, !!state) + (db ? ` · opened ${db.uses}×` : "");
    const mayRevoke = !state && (inv.by === s.me || iCan(s, P.MANAGE_SERVER));
    tbl.append(mkEl("div", { class: "mem-row inv-row" + (state ? " dead" : "") }, memberAvatar(nameOf(s, inv.by), inv.by, "avatar sm", s),
      mkEl("div", { class: "who-col" }, mkEl("div", {}, inv.label ? mkEl("span", { class: "nm", text: inv.label }) : mkEl("span", { class: "nm", text: nameOf(s, inv.by) }), " · ", mkEl("span", { class: "muted", text: (inv.label ? nameOf(s, inv.by) + " · " : "") + fmtDate(inv.at) }),
        inv.role && g.roles.has(inv.role) ? [" ", roleChip(g.roles.get(inv.role))] : null),
        mkEl("div", { class: "muted small", text: [head, uses].filter(Boolean).join(" · ") })),
      mkEl("div", {}),
      mkEl("div", { class: "row" },
        !state && mkEl("button", { type: "button", text: "Copy", onclick: () => copy(inviteLink(inv.i), "Invite link copied") }),
        !state && mkEl("button", { type: "button", text: "QR", title: "Show a QR code of this invite", "aria-label": "Show a QR code of this invite", onclick: () => qrDialog(s, inviteLink(inv.i), invQrNote(inv)) }),
        mayRevoke && mkEl("button", { type: "button", class: "danger", text: "Revoke", onclick: async () => {
          if (!(await confirmBox({ title: "Revoke this invite?", text: "The link stops working right away. People it already let in stay.", ok: "Revoke",
            run: () => revokeInvite(s, inv), fb: { busy: "Revoking…", done: "Revoked", fail: "Not revoked" } }))) return;
          SD.invStats = null; toast("Invite revoked");
          renderServerSettings();
        } }))));
  }
  if (!g.invites.size) tbl.append(mkEl("p", { class: "muted", text: "No invites yet." }));
  el.append(srvCard("Invites", tbl));
}

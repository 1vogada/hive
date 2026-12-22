import { clean, UID_RE } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { INV_LABEL, invRoleable } from "../shared/gov-rules.js";
import { B64K, EK_RE, layerOf } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { copy, inviteUrl, store, toast, unb64u } from "../core/helpers.js";
import { fbReset, withFeedback } from "../ui/feedback.js";
import { saveBar } from "../ui/save-bar.js";
import { seal, unseal } from "../core/crypto.js";
import { ID, signEvent, verifyEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { sendMeta, sideGroups } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { serverGone } from "../server/rekey.js";
import { curEpoch, gated, locked, postRow, protAvailable, serverRpc } from "./keys.js";
import { inRoster, isModIn, keyMembers, makeWraps } from "./wraps.js";
import { createInvite, INV_DEF, INV_EXP, INV_MAX, invQrNote, invTerms, lobbyKeys, qrDialog } from "./invites.js";
import { ownerTakeover } from "./deletes.js";
import { refreshServerSettings, SD } from "../server/settings-dialog.js";
import { chanPrivate } from "../channels/private.js";
import { readForward } from "../chat/incoming.js";
import { trackMe } from "../chat/live.js";

// ---- the invite dialog: every invite button opens it (the header's Invite, the server menu, a channel's
// "Invite to this channel…", Server settings → Invites). People who may create invites pick how long the link
// works, how many people it lets in and (protected servers) which channel it opens; then the same dialog
// shows the link with Copy, QR code and Share. A legacy server only has its one secret link: that's shown.
// A role on join and a label ride on the invite event in the settings log (docs/invites.md).
// opt.ch: the channel to start on (a channel invite).
export function openInviteDialog(s, opt = {}) {
  if (!s || s.dm) return;
  let dlg = $("dlgInvite");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgInvite", class: "inv-dlg", "aria-labelledby": "invDlgTitle", "aria-describedby": "invDlgLead" });
    document.body.append(dlg);
  }
  const name = s.name || "Hive server", prot = gated(s);
  const st = { exp: INV_DEF.exp, max: INV_DEF.max, ch: opt.ch && s.channels.has(opt.ch) ? opt.ch : "", customExp: false, customMax: false, days: 3, uses: 3, role: "", label: "" };
  fbReset("inv-dlg-make"); fbReset("inv-dlg-quick");
  const head = (lead) => [mkEl("h3", { id: "invDlgTitle", itext: "🔗 Invite people to " + name }), mkEl("p", { id: "invDlgLead", class: "muted", itext: lead })];
  const done = () => mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() });
  const show = (...kids) => { dlg.textContent = ""; dlg.append(...kids.flat().filter(Boolean)); if (!dlg.open) dlg.showModal(); };
  const chName = (id) => (id && s.channels.has(id) ? s.channels.get(id).name : "");

  // the link, with Copy, QR code, Share and Done (after creating; a legacy server's one link)
  const linkView = (link, lead, note, terms, qrNote = note) => {
    const box = mkEl("input", { readOnly: true, value: link, "aria-label": "Invite link", onclick: () => box.select() });
    const status = mkEl("p", { class: "muted small inv-copied", role: "status" });
    const share = typeof navigator.share === "function" && mkEl("button", { type: "button", ico: "external", text: "Share", onclick: async () => {
      try { await navigator.share({ title: "Join " + name + " on Hive", text: "Join " + name + " on Hive", url: link }); }
      catch (e) { if (e && e.name !== "AbortError") { console.error(e); toast("Couldn't share it. Copy the link instead"); } }
    } });
    show(head(lead),
      terms && mkEl("p", { class: "inv-sum", text: terms }),
      mkEl("div", { class: "inv-out" }, box),
      status,
      note && mkEl("p", { class: "muted small", text: note }),
      mkEl("div", { class: "row end" },
        mkEl("button", { type: "button", ico: "copy", text: "Copy", onclick: () => copy(link, "Invite link copied") }),
        mkEl("button", { type: "button", ico: "qr", text: "QR code", title: "Show a QR code of this invite", onclick: () => qrDialog(s, link, qrNote) }),
        share,
        prot && mkEl("button", { type: "button", class: "ghost", text: "New invite", onclick: () => openInviteDialog(s, { ch: st.ch || null }) }),
        done()));
    box.focus(); box.select();
    return status;
  };
  // a link made just now: copied straight away too (the old one-click behaviour), quietly if the browser won't
  const made = (link, inv) => {
    if (!dlg.open) return copy(link, "Invite link copied");
    const status = linkView(link, "Your invite link is ready.", "Whoever opens it asks to join. You can revoke it any time in Server settings → Invites.",
      invTerms(inv) + (chName(inv.ch) ? " · opens #" + chName(inv.ch) : "") + (inv.role ? " · gives " + s.g.roles.get(inv.role).name : ""), invQrNote(inv));
    Promise.resolve().then(() => navigator.clipboard.writeText(link))
      .then(() => { status.textContent = "Copied to your clipboard."; }, () => {});
  };

  if (!iCan(s, P.CREATE_INVITE)) return show(head("You don't have Create invite in this server. Ask someone who does for a link."), mkEl("div", { class: "row end" }, done()));
  if (locked(s)) return show(head("🔒 This device doesn't have the server's current key, so it can't make invites. Someone in the server gives it to you when they're online."), mkEl("div", { class: "row end" }, done()));
  if (!prot) {
    linkView(inviteUrl(s.secret), "This server has one invite link. Anyone who has it can join and read everything, and it can't expire or be revoked.",
      isOwner(s) ? "Protect the server (Server settings → Overview) to get invites that expire, have a use limit and can be revoked."
        : "Once its owner protects the server there are invites that expire and can be revoked. Until then, only share this link with people you trust.",
      null, "Anyone who scans this can join and read everything in the server. Only show it to people you trust.");
    return;
  }

  // the form: chips for the presets, Custom opens a number box
  let sync = () => {};
  const chips = (group, legend, list, key, customKey, numKey, unit, lo, hi) => {
    const fs = mkEl("fieldset", { class: "inv-pick" }, mkEl("legend", { text: legend }));
    const wrap = mkEl("div", { class: "inv-chips" });
    const num = mkEl("input", { type: "number", min: String(lo), max: String(hi), step: "1", value: String(st[numKey]), "aria-label": `${legend}: ${unit} (${lo} to ${hi})`,
      oninput: () => { st[numKey] = num.value; sync(); } });
    const custom = mkEl("label", { class: "inv-custom", hidden: true }, num, mkEl("span", { text: unit }));
    const pick = (v, isCustom) => { st[customKey] = isCustom; if (!isCustom) st[key] = v; sync(); };
    for (const [v, l] of list) wrap.append(mkEl("label", { class: "inv-chip" }, mkEl("input", { type: "radio", name: group, value: String(v), checked: v === st[key], onchange: () => pick(v, false) }), mkEl("span", { text: l })));
    wrap.append(mkEl("label", { class: "inv-chip" }, mkEl("input", { type: "radio", name: group, value: "custom", onchange: () => { pick(null, true); num.focus(); num.select(); } }), mkEl("span", { text: "Custom" })));
    fs.append(wrap, custom);
    fs._custom = custom;
    return fs;
  };
  const expF = chips("invExp", "Valid for", INV_EXP, "exp", "customExp", "days", "days", 1, 30);
  const maxF = chips("invMax", "Max uses", INV_MAX, "max", "customMax", "uses", "people", 1, 1000);
  // which channel it opens once they're in (the blob's ch; without one, where the server usually opens)
  const chans = sideGroups(s).flatMap((x) => x.chs).filter((id) => s.channels.has(id));
  const chSel = chans.length > 1 && mkEl("select", { id: "invDlgCh", onchange: () => { st.ch = chSel.value; sync(); } },
    mkEl("option", { value: "", text: "Where the server usually opens" }),
    chans.map((id) => mkEl("option", { value: id, text: "#" + chName(id) + (chanPrivate(s.g, id) ? " (private)" : ""), selected: id === st.ch })));
  const chF = chSel && mkEl("div", { class: "srv-field inv-ch" }, mkEl("label", { for: "invDlgCh", text: "Opens channel" }), chSel);
  // the role people get, and a label only members see
  const rids = s.g.roleOrder.filter((rid) => invRoleable(s.g, s.me, rid)), roleName = (rid) => (s.g.roles.get(rid) || {}).name || "";
  const roleSel = rids.length > 0 && mkEl("select", { id: "invDlgRole", onchange: () => { st.role = roleSel.value; sync(); } },
    mkEl("option", { value: "", text: "No role" }), rids.map((rid) => mkEl("option", { value: rid, text: roleName(rid) })));
  const roleF = roleSel ? mkEl("div", { class: "srv-field inv-ch" }, mkEl("label", { for: "invDlgRole", text: "Gives the role" }), roleSel)
    : iCan(s, P.MANAGE_ROLES) && s.g.roleOrder.length > 0 && mkEl("p", { class: "muted small", text: "None of your roles can come with an invite: only roles without moderation or management permissions can." });
  const labIn = mkEl("input", { id: "invDlgLabel", maxLength: INV_LABEL, placeholder: "For example: friends from school", autocomplete: "off", oninput: () => { st.label = labIn.value; } });
  const labF = mkEl("div", { class: "srv-field inv-ch" }, mkEl("label", { for: "invDlgLabel", text: "Label (members can see it)" }), labIn);
  const appr = mkEl("p", { class: "muted small", itext: s.g.approval === "manual"
    ? "🛡 Join requests wait for a moderator in this server (Server settings → Invites)."
    : "🛡 People with a valid link are let in automatically by any member's Hive (Server settings → Invites)." });
  const sum = mkEl("p", { class: "inv-sum", role: "status", "aria-live": "polite" });
  const make = mkEl("button", { type: "button", class: "primary", text: "Create link", "data-fb": "inv-dlg-make" });
  const quick = mkEl("button", { type: "button", class: "ghost", text: "Copy default link", "data-fb": "inv-dlg-quick", title: "Make a 7-day link with no use limit and copy it" });
  // the chosen terms in seconds / uses, or why they don't work
  const chosen = () => {
    let exp = st.exp, max = st.max;
    if (st.customExp) { const d = Number(st.days); if (!Number.isInteger(d) || d < 1 || d > 30) return { err: "Valid for: pick 1 to 30 days." }; exp = d * 86400; }
    if (st.customMax) { const n = Number(st.uses); if (!Number.isInteger(n) || n < 1 || n > 1000) return { err: "Max uses: pick 1 to 1000 people." }; max = n; }
    return { exp, max, ch: st.ch || null, role: st.role || null, label: clean(st.label, INV_LABEL) };
  };
  sync = () => {
    expF._custom.hidden = !st.customExp; maxF._custom.hidden = !st.customMax;
    const p = chosen();
    make.disabled = !!p.err;
    sum.classList.toggle("err", !!p.err);
    sum.textContent = p.err || invTerms({ exp: p.exp ? Date.now() + p.exp * 1000 : null, max: p.max }) + (chName(p.ch) ? " · opens #" + chName(p.ch) : "") + (p.role ? " · gives " + roleName(p.role) : "");
  };
  const create = async (btn, p) => {
    let link = null;
    await withFeedback(btn, async () => { link = await createInvite(s, p.exp, p.max, p.ch, null, p); }, { busy: "Creating…", done: "Created", fail: "No invite made" });
    if (link) made(link, { exp: p.exp ? Date.now() + p.exp * 1000 : null, max: p.max, ch: p.ch, role: p.role });
  };
  make.onclick = () => { const p = chosen(); if (!p.err) create(make, p); };
  quick.onclick = () => create(quick, { exp: INV_DEF.exp, max: INV_DEF.max, ch: st.ch || null });
  show(head("Whoever opens the link asks to join. It works until it expires, is used up or is revoked (Server settings → Invites)."),
    expF, maxF, chF, roleF, labF, appr, sum,
    saveBar(make, { before: [quick, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() })], track: false }));
  sync();
  const first = expF.querySelector("input:checked");
  if (first) first.focus();
}
// a lobby per invite: rows there are join requests and grants
async function deriveLobbies(s) {
  for (const inv of s.g.invites.values()) {
    if (s.lobbies.has(inv.id) || !B64K.test(inv.g)) continue;
    const lob = await lobbyKeys(unb64u(inv.g));
    s.lobbies.set(inv.id, lob); s.lobbyRooms.set(lob.room, inv.id);
  }
}
// lobby and knock rooms: every row since the last look (requests wait there while nobody is online)
export async function lobbyCatchUp(s) {
  if (!s.g.prot || s.lobbyBusy || !S.servers.has(s.id)) return;
  s.lobbyBusy = true;
  try {
    await deriveLobbies(s);
    const rooms = [s.knockRoom];
    for (const inv of s.g.invites.values()) if (!inv.revoked && (!inv.exp || inv.exp > Date.now() - 7 * 864e5) && s.lobbies.has(inv.id)) rooms.push(s.lobbies.get(inv.id).room);
    for (const room of rooms) s.lobbyLast.set(room, (await readForward(s, room, s.lobbyLast.get(room) || 0, false)).last);
  } catch (e) { console.error(e); } finally { s.lobbyBusy = false; }
}
// handleRow's hook for knock and lobby rooms
export async function lobbyRow(s, row) {
  const id = String(row.id);
  if (s.lobbySeen.has(id)) return;
  s.lobbySeen.add(id);
  if (!s.g.prot || row.server !== s.pid) return;
  let p;
  if (row.room === s.knockRoom) {
    const l = layerOf(row.iv);
    if (l.L !== "x") return;
    try { p = await unseal(s.kx, s.knockRoom, l.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "knock" || !EK_RE.test(p.ek || "")) return;
    s.knocks.set(ver.uid, { uid: ver.uid, ek: p.ek, row: Number(row.id), at: row.created_at });
  } else {
    const invId = s.lobbyRooms.get(row.room), lob = invId && s.lobbies.get(invId);
    if (!lob) return;
    try { p = await unseal(lob.key, row.room, row.iv, row.ct); } catch { return; }
    const ver = await verifyEvent(s.lobCtx, row, p);
    if (!ver.ok || p.k !== "join" || p.inv !== invId || !EK_RE.test(p.ek || "")) return;
    s.joinReqs.set(id, { req: id, uid: ver.uid, ek: p.ek, n: clean(p.name, 30) || "someone", inv: invId, at: row.created_at });
  }
  protSoon(s);
}
// may this join request get in? null, or why not
export function joinWhy(s, r) {
  const g = s.g, inv = g.invites.get(r.inv), admitted = g.admits.get(r.inv);
  if (!inv) return "unknown invite";
  if (inv.revoked) return "the invite was revoked";
  if (inv.exp && Date.parse(r.at) > inv.exp) return "the invite had expired";
  if (inv.max && admitted && admitted.size >= inv.max && !admitted.has(r.uid)) return "the invite was used up";
  if (g.bans.has(r.uid)) return "banned";
  if (g.panic) return "the panic button is on";
  if (g.moved.has(r.uid)) return "an old key of someone";
  return null;
}
// join requests nobody has answered yet
export function openJoins(s) { return [...s.joinReqs.values()].filter((r) => !s.g.reqDone.has(r.req) && !(inRoster(s, r.uid) && (s.g.access.get(r.uid) ?? -1) >= s.g.epoch)); }
// let a newcomer in: version e for them in the settings log, the secret for them in the lobby
export async function grantJoin(s, r) {
  if (s.granting.has(r.req)) return;
  s.granting.add(r.req);
  try {
    const e = s.g.epoch;
    const { epk, w } = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}) } }]);
    await sendMeta(s, { k: "keys", e, epk, w, admit: { u: r.uid, inv: r.inv, req: r.req } });
    const lob = s.lobbies.get(r.inv);
    const gw = await makeWraps(s.pid, [{ u: r.uid, ek: r.ek, x: { s: s.secret } }]);
    const body = await signEvent(s.lobCtx, lob.room, { k: "grant", req: r.req, u: r.uid, epk: gw.epk, w: gw.w, n: S.name });
    const sealed = await seal(lob.key, lob.room, body);
    await postRow(s, lob.room, sealed.iv, sealed.ct);
  } finally { s.granting.delete(r.req); }
}
// a version-e wrap for someone already in (knock, missed by a key change, new moderator)
export async function grantMember(s, uid, ek, withManage) {
  const e = s.g.epoch, M = withManage ? s.ks.m[e] : null;
  const { epk, w } = await makeWraps(s.pid, [{ u: uid, ek, x: { e, ...(e ? { k: s.ks.k[e] } : {}), ...(M ? { m: M } : {}) } }]);
  await sendMeta(s, { k: "keys", e, epk, w });
}
// who answers: the online key holder with the lowest uid goes first; everyone else waits a while
// (so two apps rarely answer the same request, and a request still gets answered if that one is gone)
export function firstHelper(s) {
  const g = s.g;
  const here = s.members.map((m) => m.s).filter((u) => UID_RE.test(u) && inRoster(s, u) && (g.access.get(u) ?? -1) >= g.epoch);
  return here.sort()[0] || null;
}
export function protSoon(s, ms = null) {
  clearTimeout(s.protTimer);
  s.protTimer = setTimeout(() => protTick(s).catch((e) => console.error(e)), ms ?? (firstHelper(s) === s.me ? 400 : 5000 + Math.random() * 4000));
}
async function protTick(s) {
  if (!s.ready || s.gone || !S.servers.has(s.id) || !s.g.prot) return;
  if (locked(s)) return knockMaybe(s);
  const g = s.g, tried = (k) => { const t = s.grantTry.get(k); if (t && Date.now() - t < 60000) return true; s.grantTry.set(k, Date.now()); return false; };
  await deriveLobbies(s);
  await ownerTakeover(s, tried);
  for (const r of openJoins(s)) {
    if (joinWhy(s, r) || g.approval === "manual" || tried("j" + r.req)) continue;
    await grantJoin(s, r).catch((e) => console.error(e));
  }
  const members = keyMembers(s);
  for (const k of s.knocks.values()) if (inRoster(s, k.uid) && !g.bans.has(k.uid) && !g.moved.has(k.uid) && (g.access.get(k.uid) ?? -1) < g.epoch && !members.has(k.uid)) members.set(k.uid, k.ek);
  for (const [uid, ek] of members) {
    if (uid === s.me || g.bans.has(uid)) continue;
    const knock = s.knocks.get(uid);
    const needKey = (g.access.get(uid) ?? -1) < g.epoch, needM = isModIn(g, uid) && (g.maccess.get(uid) ?? -1) < g.epoch && !!s.ks.m[g.epoch];
    if ((!needKey && !needM) || tried("m" + uid + "." + g.epoch + "." + needM)) continue;
    await grantMember(s, uid, knock && needKey ? knock.ek : ek, needM).catch((e) => console.error(e));
  }
  if (SD.s === s && SD.tab === "invites") refreshServerSettings();
}
// I'm in the roster but without the current key: ask in the knock room (again after 10 minutes)
async function knockMaybe(s) {
  if (!locked(s) || !inRoster(s) || s.g.bans.has(s.me) || !ID.ek) return;
  const k = "hive-knock-" + s.id + "-" + s.g.epoch;
  if (Date.now() - (Number(store.get(k)) || 0) < 600000) return;
  store.set(k, String(Date.now()));
  try {
    const body = await signEvent(s.lobCtx, s.knockRoom, { k: "knock", ek: ID.ek, n: S.name });
    const { iv, ct } = await seal(s.kx, s.knockRoom, body);
    await postRow(s, s.knockRoom, "x:" + iv, ct, s.knockToken);
  } catch (e) { console.error(e); store.del(k); }
}
// govAfterLoad's hook: is it deleted in the database? then the lobbies and my keys
export async function protAfterLoad(s) {
  if (await protAvailable()) {
    try {
      s.dbInfo = await serverRpc("hive_server_info", { p_server: s.pid });
      if (s.dbInfo.registered && s.dbInfo.deleted) { serverGone(s); return; }
    } catch (e) { console.error(e); }
  }
  if (s.g.prot) lobbyCatchUp(s).then(() => protSoon(s));
}
// govChanged's hook
export function protChanged(s) {
  if (!s.g.prot) return;
  if (s.trackedE !== curEpoch(s)) { s.trackedE = curEpoch(s); trackMe(s); } // presence under the new key
  if (s.g.invites.size > s.lobbies.size) setTimeout(() => lobbyCatchUp(s), 0);
  protSoon(s);
}

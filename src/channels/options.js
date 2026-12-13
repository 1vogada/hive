import { clean } from "../shared/basics.js";
import { P, rolePos, topPos } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { ckCur } from "../shared/keys.js";
import { $ } from "../core/constants.js";
import { channelSlug, copy, rand, store, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { muted } from "../features/gifs.js";
import { catOf, sideGroups } from "../server/lifecycle.js";
import { iCan, isOwner } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { fmtSlow } from "../server/legacy-claim.js";
import { locked, PROT, protAvailable, serverRpc, withWrite } from "../protected/keys.js";
import { keyless, keyMembers, protectServer, rotateKey } from "../protected/wraps.js";
import {
  copyInvite, inviteLink, invQrNote, invTerms, qrDialog, revokeInvite, showInviteQr,
} from "../protected/invites.js";
import { grantJoin, joinWhy, openInviteDialog, openJoins } from "../protected/invite-dialog.js";
import { quietError } from "../server/role-picker.js";
import {
  fmtDate, memberAvatar, mkEl, refreshServerSettings, renderServerSettings, rosterAll, SD, srvCard, uidTag,
} from "../server/settings-dialog.js";
import { chanIconEl, openChannelSettings, renderChannelSettings } from "./settings.js";
import { canSee, chanPrivate } from "./private.js";
import { CH_TYPES } from "./forums.js";
import { aiInfoLines } from "../server/ai-modes.js";
import { boxFor, loadChannel } from "../chat/incoming.js";
import { cur, curChannel } from "../render/render.js";
import { renderHead, renderLog } from "../render/log.js";
import { fillText } from "../render/highlight.js";
import { openChannel } from "../ui/navigation.js";
import { ask, confirmBox } from "../ui/dialogs.js";
import { threadLastAt, threadsIn } from "../threads/rules.js";
import { fmtWhen, openPanel } from "../chat/side-panels.js";

// --- channel options: NSFW, icon, auto-archive, default notifications, description, guidelines
// channel-settings {nsfw: bool, icon: one emoji | null, arch: seconds (ARCH_STEPS, 0 = never),
//   notif: "all"|"mentions"|"none"|null, desc: text (1000), guide: text (2000)}
export const ARCH_STEPS = [0, 3600, 86400, 259200, 604800];
export const archLabel = (sec) => ({ 3600: "1 hour", 86400: "24 hours", 259200: "3 days", 604800: "1 week" })[sec] || "never";
// a thread with no message (or reopen) for longer than its channel's auto-archive: archived, i.e. closed
// (Manage threads or its starter reopen it; reopening counts as activity)
export function threadArchived(s, t) {
  const c = s && s.g ? chanOf(s.g, t.chId) : null;
  if (!c || !c.arch || t.closed) return false;
  const last = [threadLastAt(t), t.reopenAt || ""].sort().pop();
  return !!last && Date.now() + CLOCK.off - Date.parse(last) > c.arch * 1000;
}
// age-restricted: a click-through once per channel (this browser)
const nsfwKey = (s, chId) => "hive-nsfw-ok-" + s.id + "-" + chId;
export const nsfwBlocked = (s, c) => !!(s && s.g && c && (chanOf(s.g, c.id) || {}).nsfw && !store.get(nsfwKey(s, c.id)));
export function renderNsfwGate(s, c, log) {
  log.append(mkEl("div", { class: "nsfw-gate" },
    mkEl("div", { class: "nsfw-ico", ico: "age" }),
    mkEl("h2", { text: "Age-restricted channel" }),
    mkEl("p", { text: `#${c.name} may contain content that isn't suitable for everyone. You must be 18 or older to continue.` }),
    mkEl("div", { class: "row" },
      mkEl("button", { type: "button", class: "ghost", text: "Go back", onclick: () => { const o = sideGroups(s).flatMap((g) => g.chs).find((x) => x !== c.id && !nsfwBlocked(s, s.channels.get(x))); if (o) openChannel(s, o); } }),
      mkEl("button", { type: "button", class: "primary", text: "Continue", onclick: () => { store.set(nsfwKey(s, c.id), "1"); renderHead(); renderLog(); loadChannel(s, c.id).then(() => { if (curChannel() === c) renderLog(); }); } }))));
  emojify(log);
}
// a channel's default notification level (the person's own choice for the channel wins; a muted server stays muted)
export function chanDefaultLevel(s, chId) {
  const n = s && s.g ? (chanOf(s.g, chId) || {}).notif : null;
  return n && !muted.server(s.id) ? n : null;
}
// the guidelines, pinned above the channel's messages (folded away per channel until they change)
export function chanGuideEl(s, c, banner = false) {
  const t = s && s.g ? (chanOf(s.g, c.id) || {}).guide : "";
  if (!t) return null;
  const k = "hive-guide-closed-" + c.id, sig = String(t.length) + t.slice(0, 40);
  const d = mkEl("details", { class: "chan-guide" + (banner ? " banner" : "") }, mkEl("summary", { itext: "📜 Channel guidelines" }));
  const body = mkEl("div", { class: "guide-body" });
  fillText(body, t);
  d.append(body);
  d.open = !banner || store.get(k) !== sig;
  if (banner) d.ontoggle = () => { if (d.open) store.del(k); else store.set(k, sig); };
  emojify(d);
  return d;
}
// renderHeadExtras' hook: the guidelines banner, the ℹ button
export function chanHeadExtras(s, c) {
  let g = $("chanGuide");
  const wrap = $("log").parentElement;
  const el = c && s && !nsfwBlocked(s, c) ? chanGuideEl(s, c, true) : null;
  if (g && (!el || g.dataset.key !== c.id + "|" + el.textContent)) { g.remove(); g = null; }
  if (el && !g) { el.id = "chanGuide"; el.dataset.key = c.id + "|" + el.textContent; wrap.before(el); }
  for (const id of ["chanName", "chanTopic", "chanIcon"]) { // click the channel's name or topic: Channel info (the header has no room for one more button)
    const x = $(id);
    x.classList.toggle("info-link", !!c);
    x.onclick = c ? () => openChanInfo() : null;
    if (c) x.title = id === "chanTopic" && c.topic ? c.topic + " · click for channel info" : "Channel info";
  }
  const p = $("mfPanel");
  if (p && p.dataset.kind === "info") drawChanInfo(p);
}
// the ℹ panel: everything about the channel in one place
export function openChanInfo() {
  const p = openPanel("info", "Channel info", $("chanName"));
  if (p) drawChanInfo(p);
}
function drawChanInfo(p) {
  const s = cur(), c = curChannel(), body = p._body;
  body.textContent = "";
  if (!s || !c) return;
  const g = s.g, x = chanOf(g, c.id) || {}, made = (s.metaLog || []).find((e) => e.m.k === "channel" && e.m.id === c.id);
  const line = (k, v) => v ? mkEl("div", { class: "info-line" }, mkEl("span", { class: "muted", text: k }), mkEl("span", { itext: v })) : null;
  const priv = g.secured && chanPrivate(g, c.id), cur0 = g.prot ? ckCur(g, c.id) : null;
  const seeing = g.secured ? rosterAll(s).filter((m) => canSee(s, c.id, m.uid)).length : null;
  const desc = mkEl("div", { class: "info-desc" });
  if (x.desc) fillText(desc, x.desc);
  body.append(mkEl("div", { class: "info-box" },
    mkEl("h3", { class: "info-name" }, chanIconEl(s, c), " " + c.name),
    c.topic ? mkEl("p", { class: "info-topic", text: c.topic }) : null,
    x.desc ? desc : null,
    mkEl("div", { class: "info-lines" },
      line("Type", c.plain ? "🔓 Not encrypted (Claude can read it)" : x.ann ? "📢 Announcement" : `${(CH_TYPES[x.type] || CH_TYPES.text).icon} ${(CH_TYPES[x.type] || CH_TYPES.text).label}`),
      line("Who can see it", priv ? `🔒 Private · ${seeing} member${seeing === 1 ? "" : "s"}${g.prot && !c.plain ? (cur0 ? " · own key" : "") : " · hidden, not secret"}` : "Everyone"),
      ...aiInfoLines(s, c, line), // who can read it, the AI helper (AI modes)
      line("Slowmode", x.slow ? fmtSlow(x.slow) + (x.tslow ? ` · threads ${fmtSlow(x.tslow)}` : "") : x.tslow ? `threads ${fmtSlow(x.tslow)}` : ""),
      line("Age-restricted", x.nsfw ? "🔞 Yes" : ""),
      line("Threads archived after", x.arch ? archLabel(x.arch) : ""),
      line("Default notifications", x.notif ? { all: "All messages", mentions: "Only @mentions", none: "Nothing" }[x.notif] : ""),
      line("Pinned", boxFor(s, c.id).pins.size ? String(boxFor(s, c.id).pins.size) : ""),
      line("Threads", threadsIn(s, c.id).length ? String(threadsIn(s, c.id).length) : ""),
      line("Created", made ? `${fmtWhen(made.at)}${made.ver && made.ver.ok ? " by " + nameOf(s, made.ver.uid) : ""}` : "")),
    chanGuideEl(s, c),
    mkEl("div", { class: "row" }, mkEl("button", { type: "button", itext: "⚙ Channel settings", onclick: () => openChannelSettings(s, c.id) }))));
  emojify(body);
}
// Clone channel (Manage channels): a new channel with the same type, category, settings and
// permission overrides; no messages, threads, pins or keys. Overrides first (roles and members, then
// @everyone), so whoever clones a private channel keeps seeing the clone.
export async function cloneChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !iCan(s, P.MANAGE_CHANNELS, chId)) return;
  const id = rand(12), x = chanOf(s.g, chId) || { ow: { r: new Map(), m: new Map() } };
  let skipped = 0;
  // the dialog stays open (busy) until the clone is made with everything it may have; a refused
  // channel says why there, a refused override or setting is counted and said afterwards
  const name = await ask({ title: `Clone #${c.name}`, hint: "Same settings and permissions, no messages.", value: (c.name + "-copy").slice(0, 40), ok: "Clone", max: 40,
    run: async (name) => {
      if (!clean(name, 40)) throw quietError("give it a name");
      const soft = (p) => p.catch((e) => { if (!e.refusal) throw e; skipped++; });
      if (!s.channels.has(id)) {
        const meta = { k: "channel", id, name: channelSlug(name) };
        if (c.plain) meta.plain = true;
        if (x.ann) meta.ann = true;
        if (x.type && x.type !== "text") meta.type = x.type;
        if (c.mode && c.mode !== "normal") meta.mode = c.mode;
        if (catOf(s, chId)) meta.cat = catOf(s, chId);
        await sendGov(s, meta);
      }
      skipped = 0;
      if (c.topic) await soft(sendGov(s, { k: "topic", id, topic: c.topic }));
      const ows = [...[...x.ow.m].map(([tid, o]) => ["m", tid, o]), ...[...x.ow.r].filter(([tid]) => tid !== "everyone").map(([tid, o]) => ["r", tid, o]), ...(x.ow.r.has("everyone") ? [["r", "everyone", x.ow.r.get("everyone")]] : [])];
      for (const [t, tid, o] of ows) await soft(sendGov(s, { k: "channel-perms", id, t, tid, a: o[0], d: o[1] }));
      const patch = {}; // every setting the channel has (also ones added later), minus the overrides
      for (const [k, v] of Object.entries(x)) if (k !== "ow" && v != null && v !== false && !(Array.isArray(v) && !v.length) && v !== 0) patch[k] = v;
      delete patch.ann; delete patch.type; // came with the channel
      delete patch.plain; delete patch.aiAt; delete patch.aiBy; // (AI modes: not settings; ai and aiHelper are copied)
      if (Object.keys(patch).length) await soft(sendGov(s, { k: "channel-settings", id, ...patch }));
    }, fb: { busy: "Cloning…", done: "Cloned", fail: "Not cloned" } });
  if (name === null || !s.channels.has(id)) return;
  toast(skipped ? `#${channelSlug(name)} made, but some settings weren't allowed` : `#${channelSlug(name)} made`);
  if (S.current === s.id) openChannel(s, id);
}
// Access tab: "posting requires a role", a shortcut for two overrides (@everyone: no Send messages;
// that role: Send messages)
export function postRoleCard(s, c) {
  const g = s.g, manage = iCan(s, P.MANAGE_CHANNELS, c.id), owner = isOwner(s), top = topPos(g, s.me), SEND = P.SEND;
  const ow = (chanOf(g, c.id) || { ow: { r: new Map() } }).ow, ev = ow.r.get("everyone") || [0, 0];
  const locked0 = !!(ev[1] & SEND), allowed = g.roleOrder.filter((rid) => ((ow.r.get(rid) || [0, 0])[0] & SEND));
  const pick = mkEl("select", { disabled: !manage, "aria-label": "Role that can post" }, g.roleOrder.filter((rid) => owner || rolePos(g, rid) < top).map((rid) => mkEl("option", { value: rid, text: g.roles.get(rid).name })));
  const set = async (rid, btn) => {
    const ok = await withFeedback(btn, async () => {
      if (rid) { const o = ow.r.get(rid) || [0, 0]; await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: rid, a: o[0] | SEND, d: o[1] & ~SEND }); }
      await sendGov(s, { k: "channel-perms", id: c.id, t: "r", tid: "everyone", a: ev[0] & ~SEND, d: rid ? ev[1] | SEND : ev[1] & ~SEND });
    }, { done: "Saved", fail: "Not saved" });
    if (ok) toast(rid ? `Only ${g.roles.get(rid).name} (and whoever else is allowed) can post now` : "Everyone can post again");
    renderChannelSettings();
  };
  return srvCard("✍ Who can post",
    mkEl("p", { class: "muted small", text: locked0 ? `Posting needs a role here${allowed.length ? ": " + allowed.map((r) => g.roles.get(r).name).join(", ") : ""}.` : "Everyone who can see the channel can post (unless their roles say otherwise)." }),
    g.roleOrder.length ? mkEl("div", { class: "row" }, pick, mkEl("button", { type: "button", disabled: !manage, text: "Posting requires this role", "data-fb": "ch-postrole:" + c.id, onclick: (e) => set(pick.value, e.currentTarget) })) : mkEl("p", { class: "muted small", text: "Make a role first (Server settings → Roles)." }),
    locked0 && mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "ghost", disabled: !manage, text: "Let everyone post again", "data-fb": "ch-postall:" + c.id, onclick: (e) => set(null, e.currentTarget) })));
}
// channel invites (protected servers): an invite whose link opens that channel after joining (the invite
// dialog, with that channel picked)
export function channelInvite(s, chId) { openInviteDialog(s, { ch: chId }); }

// Overview: protected or not, and the way there
export function protCard(s) {
  const g = s.g, card = srvCard("Protection");
  if (g.prot) {
    const mod = isOwner(s) || iCan(s, P.KICK) || iCan(s, P.BAN) || iCan(s, P.MANAGE_SERVER);
    const waiting = [...keyMembers(s).keys()].filter((u) => u !== s.me && (g.access.get(u) ?? -1) < g.epoch);
    const without = keyless(s);
    card.append(mkEl("p", { itext: `🛡 Protected server · key version ${g.epoch}` }),
      mkEl("p", { class: "muted", text: "Kicks and bans are real here: the server key changes, the removed person can't read anything new, and the database refuses their posts. People join with invites that expire or can be revoked. What someone already read before they were removed, they keep." }));
    if (waiting.length || without.length) card.append(mkEl("p", { class: "muted", text: [waiting.length && `Waiting for the current key: ${waiting.map((u) => nameOf(s, u)).join(", ")} (anyone online gives it to them).`, without.length && `On an older Hive, no key until they update: ${without.map((r) => r.name).join(", ")}.`].filter(Boolean).join(" ") }));
    // force: the owner without the current key (nobody gives it to them; a moderator may have changed it
    // and kept it to themselves): the owner token still lets them make a new one for everyone
    const reset = (force) => mkEl("div", { class: "row" }, mkEl("button", { type: "button", text: force ? "Reset server key anyway…" : "Reset server key…", onclick: async () => {
      let n = 0;
      if (await confirmBox({ title: "Reset the server key?", text: force
        ? "Only if nobody gives you the current key: a moderator may have changed it and kept it to themselves. Everyone in the server gets a new key from you. What was posted with the key you don't have stays unreadable to you, and people who join later can't read back past this point. Then check who has moderator roles."
        : "Everyone in the server gets a new key; anyone who still has the old one (someone you removed, a device you lost) can't read or post anything new. Useful after taking moderator roles away, too.", ok: "Reset key",
        run: async () => { n = await rotateKey(s, force); }, fb: { busy: "Changing the key…", done: "Done", fail: "Key not changed" } }))
        toast(`New server key (version ${s.g.epoch}) for ${n} ${n === 1 ? "person" : "people"}`);
      if (SD.s === s) renderServerSettings();
    } }));
    const ownerKey = isOwner(s) && !!s.ks.o;
    if (locked(s)) card.append(mkEl("p", { class: "muted", itext: "🔒 This device doesn't have the current key." + (ownerKey ? " If nobody gives it to you, you can still reset it:" : "") }), ...(ownerKey ? [reset(true)] : []));
    else if (mod) card.append(reset(false));
    return card;
  }
  if (PROT.sql === false) {
    card.append(mkEl("p", { class: "muted", text: "Server setup needed: protected servers (invites that expire, real kicks and bans) need setup-servers.sql in this Hive's database." }));
    return card;
  }
  if (PROT.sql == null) protAvailable().then(() => { if (SD.s === s) refreshServerSettings(); });
  card.append(mkEl("p", { class: "muted", text: "Not protected: the invite link is the key. Anyone who ever had it can read everything, kicks and bans only work on honest apps, and links can't expire or be revoked." }));
  if (!g.secured) card.append(mkEl("p", { class: "muted", text: "Nobody owns this server yet. Claim it first (above); then the owner can protect it." }));
  else if (!isOwner(s)) card.append(mkEl("p", { class: "muted", text: "Only the owner can protect this server." }));
  else {
    const without = keyless(s);
    card.append(mkEl("p", { text: "Protecting it gives the server a new key that only current members get, invites instead of the secret link, and kicks and bans that lock people out for real. Old links stop letting new people in." }),
      without.length ? mkEl("p", { class: "muted", itext: `⚠ On an older Hive (they get the key once they update): ${without.map((r) => r.name).join(", ")}` }) : null,
      mkEl("div", { class: "row" }, mkEl("button", { type: "button", class: "primary", text: "Protect this server…", disabled: PROT.sql !== true, onclick: () => protectServer(s) })));
  }
  return card;
}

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
        mkEl("div", { class: "muted small", text: `asked ${fmtDate(r.at)} ${new Date(r.at).toLocaleTimeString([], { timeStyle: "short" })}` + (inv ? ` · invite by ${nameOf(s, inv.by)}` : "") + (why ? ` · can't get in: ${why}` : manual ? " · waiting for a moderator" : " · being let in…") })),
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
      mkEl("div", { class: "who-col" }, mkEl("div", {}, mkEl("span", { class: "nm", text: nameOf(s, inv.by) }), " · ", mkEl("span", { class: "muted", text: fmtDate(inv.at) })),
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

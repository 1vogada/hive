import { clean, PLAIN_IV } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { setChan } from "../shared/gov-rules.js";
import { rowPlain } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { copy, rand, toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { enqueue } from "../server/lifecycle.js";
import { iCan } from "../server/governance.js";
import { sendSealed } from "../protected/keys.js";
import { holdRow, unlockRows } from "../protected/wraps.js";
import { quietError } from "../server/role-picker.js";
import { CS, renderChannelSettings } from "./settings.js";
import { ckSoon } from "./keys.js";
import { boxFor, loadChannel, loadOlder } from "../chat/incoming.js";
import { cur, curChannel, renderSide } from "../render/render.js";
import { renderHead, scheduleRender } from "../render/log.js";
import { confirmBox } from "../ui/dialogs.js";
import { exportChannelFlow } from "../chat/export.js";
import { curThread, threadsIn } from "../threads/rules.js";
import { renderThreadHead, scheduleThreadRender } from "../threads/panel.js";
import { cfDialog } from "../settings/prefs.js";
import { clearChannel, CLR, mayClear } from "./clear.js";

// ---------- encrypting an open (Claude) channel ----------
// Open channels ("New Claude channel", c.plain) keep their messages as plain JSON (iv "plaintext"): anyone with the
// app's public key (it is in config.js) reads them. They only existed because the old Claude tools couldn't encrypt;
// the MCP server and the Claude bot read and post in "AI + users" channels now. So an open channel can be turned into
// an encrypted one, and making new ones is hidden (localStorage["hive-allow-plain"] = "1", set by hand in the
// browser console, brings the menu items and the "Open" choice back).
//   {k:"channel-encrypt", id, ai: "members" | "none"}   in the settings log, signed. Manage channels in that channel,
//     protected servers only, only while the channel is still open. Replayed in row order like every setting
//     (authorize at its row), so a reload, another device and someone who joins later get the same switch.
// From the event's row id (c.encAt, g.chans' encAt) on, the channel is an ordinary encrypted channel with that AI mode:
// rows of its room and of its threads' rooms with a higher id must be sealed (server key; a user-only one gets its
// own key at once, ckDue), plain rows after it are dropped (rowPlain). Rows before it stay plain: shown with a small
// open lock ("sent before encryption") and a line "Alice encrypted #claude" where the switch was (encLog), unless
// they are deleted. Encrypted rows that arrive while the channel still looks open here (the switch not seen yet) are
// held (encHold) and handled again once it is (encPurge), like rows sealed with a key I don't have yet.
// History (encryptChannelFlow): "Delete the old unencrypted messages" (ticked by default) runs the clear path right
// after the event: {k:"channel-clear", id, upto: the switch's row id} plus hive_channel_clear (setup-clear.sql) with
// the manage token over the channel's room and its threads' rooms. That needs Manage messages and the moderator key
// on this device too; without them the box is off and says why, and the old rows stay (readable with the public key).
// Files posted while it was open are plain files in the storage bucket: the public key can't delete them (the bucket
// is insert-only), so the dialog lists them afterwards, for a manual delete in Supabase (Storage → hive).
// Older apps don't know the event: they keep treating the channel as open, so they see none of the new (encrypted)
// messages and what they post there is dropped by every app of this version and the MCP server. So right after the
// switch the converting app posts one more PLAIN row: every app of this version ignores it (it is after the switch),
// older apps and plaintext readers (tools/claude-channel.mjs without the MCP config) show it:
//   {k:"msg", t: "🔒 #claude is encrypted now…", ch, enc: {ai, at: the switch's row id}}
// Issue statuses, pins, reactions and edits of old messages stay (new ones are encrypted rows like any other) unless
// the history is deleted; threads started before the switch go on, encrypted from the switch on.
export const allowPlain = () => { try { return localStorage.getItem("hive-allow-plain") === "1"; } catch { return false; } };
export const encAtOf = (s, m) => { const c = s && m && m.vch ? s.channels.get(m.vch) : null; return (c && c.encAt) || 0; };
const ENC = { held: 0 }; // rows held back (encHold), for the test handle
// authorize's part
export function encWhy(s, g, m, actor) {
  if (s.dm) return "not in direct messages";
  if (!g.prot) return "only in a protected server";
  const c = typeof m.id === "string" ? s.channels.get(m.id) : null;
  if (!c) return "no such channel";
  if (!c.plain) return "the channel is encrypted already";
  if (m.ai !== "members" && m.ai !== "none") return "bad AI mode";
  return permsIn(g, actor, m.id) & P.MANAGE_CHANNELS ? null : "missing Manage channels";
}
// applyGov's part
export function encApply(s, g, e, actor) {
  const m = e.m, c = s.channels.get(m.id);
  c.plain = false; c.encAt = e.id;
  setChan(g, m.id, { plain: false, ai: m.ai, encAt: e.id, aiAt: e.id, aiBy: actor }); // the AI notice shows (AI + users)
  g.encLog.push({ ch: m.id, id: e.id, at: e.at, by: actor, n: clean(m.n, 30) || "someone", enc: m.ai });
}
// an encrypted row in a channel that is still open here: the switch may just not be known yet (protected servers:
// only members can post at all). Handled again by encPurge once it is; a few hundred per channel at most
export function encHold(s, c, row, box) {
  if (!c.plain || !s.g || !s.g.prot || row.iv === PLAIN_IV || (box.encHeld || 0) >= 300) return;
  box.encHeld = (box.encHeld || 0) + 1; ENC.held++;
  holdRow(s, row);
}
// govChanged's part: loaded plain rows from after a switch go; held encrypted rows come in
export function encPurge(s) {
  const g = s.g;
  if (!g || !g.encLog || !g.encLog.length) return;
  s.encDone ||= new Set();
  let fresh = false, hit = false;
  for (const n of g.encLog) {
    const c = s.channels.get(n.ch);
    if (!c || !c.encAt) continue;
    const sweep = (box) => {
      for (let i = box.rows.length - 1; i >= 0; i--) {
        const m = box.rows[i];
        if (m.pt && !m.local && Number(m.id) > c.encAt) { box.rows.splice(i, 1); box.byId.delete(m.id); hit = true; }
      }
    };
    if (s.msgs.has(n.ch)) sweep(s.msgs.get(n.ch));
    if (s.thr) for (const t of s.thr.byId.values()) if (t.chId === n.ch) sweep(t.box);
    if (!s.encDone.has(n.ch + "@" + c.encAt)) { s.encDone.add(n.ch + "@" + c.encAt); fresh = true; }
  }
  if (fresh && s.locked && s.locked.length) enqueue(s, () => unlockRows(s));
  if ((hit || fresh) && S.current === s.id) { renderSide(); renderHead(); scheduleRender(); if (curThread()) { renderThreadHead(); scheduleThreadRender(); } }
}
// may I encrypt this channel (the UI)? null, or why not
function encWhyNot(s, chId) {
  const c = s && s.channels.get(chId);
  if (!c || !c.plain) return "This channel is encrypted already.";
  if (s.dm) return "Direct messages are always encrypted.";
  if (!s.g || !s.g.prot) return "Only a protected server's channels can be encrypted: protect the server first (Server settings → Overview → Protection), or make a new server.";
  if (s.g.deleted) return "This server was deleted.";
  if (!iCan(s, P.MANAGE_CHANNELS, chId)) return "Someone with Manage channels can encrypt it (Channel settings → AI).";
  return null;
}
const mayEncrypt = (s, chId) => !encWhyNot(s, chId);
// every page of the channel's history (so every thread start and every file), as far as it goes
async function encLoadAll(s, chId) {
  const box = boxFor(s, chId);
  if (!box.loaded) await loadChannel(s, chId);
  for (let i = 0; box.more && i < 30; i++) { const was = box.firstId; await loadOlder(s, chId); if (box.firstId === was) break; }
  return box;
}
// the plain files of the channel and of its threads that are loaded here (stored unencrypted in the bucket)
function encPlainFiles(s, chId) {
  const out = [], seen = new Set(), boxes = [boxFor(s, chId), ...(s.thr ? [...s.thr.byId.values()].filter((t) => t.chId === chId).map((t) => t.box) : [])];
  for (const b of boxes) for (const m of b.rows) if (m.pt && !m.local) for (const f of m.files || []) if (!f.iv && !seen.has(f.p)) { seen.add(f.p); out.push({ p: f.p, name: f.name }); }
  return out;
}
// Channel settings → AI, the banner, the channel menu: the dialog
menuAdd("channel", "edit", { id: "encrypt", name: "Encrypt channel", short: "Encrypt", icon: "lock", at: 80, make: ({ s, chId }) => mayEncrypt(s, chId) && { hint: "Only its members can read it from then on", run: () => encryptChannelFlow(s, chId) } });
async function encryptChannelFlow(s, chId) {
  closeMenu();
  const c = s && s.channels.get(chId);
  const why = encWhyNot(s, chId);
  if (why) return toast(why);
  const box = boxFor(s, chId);
  if (!box.loaded) await loadChannel(s, chId);
  const auth = s.g.prot && (s.ks.m[s.g.epoch] || s.ks.o);
  const delWhy = !mayClear(s, chId) ? "You need Manage messages in #" + c.name + " to delete them." : !auth ? "This device doesn't have the server's moderator key." : CLR.sql === false ? "The database doesn't have setup-clear.sql." : "";
  const n = box.rows.filter((m) => !m.local).length, nt = threadsIn(s, chId).length;
  const count = box.more ? "Every message" : n === 1 ? "The 1 message" : n + " messages", anyFiles = box.more || encPlainFiles(s, chId).length > 0;
  const name = "encai" + rand(4);
  let pick = null, del = null, result = null;
  const radio = (v, l, d) => mkEl("label", { class: "check" }, mkEl("input", { type: "radio", name, value: v, checked: v === "members" }),
    mkEl("span", {}, mkEl("b", { itext: l }), mkEl("br"), mkEl("small", { class: "muted", text: d })));
  await confirmBox({
    title: `Encrypt #${c.name}?`,
    text: `From now on everything new in #${c.name} (messages, files, reactions, threads) is end-to-end encrypted, like any other channel: the app's public key can't read it anymore. This can't be undone.`,
    ok: "Encrypt channel",
    extra: () => {
      pick = mkEl("fieldset", { class: "ai-pick" }, mkEl("legend", { text: "Who can read it" }), mkEl("div", { class: "inv-appr" },
        radio("members", "🤖 AI + users (recommended)", "Claude and this server's other AI members keep reading and posting here, encrypted. Everyone sees that AI can read it."),
        radio("none", "🛡 User only", "No AI can read it anymore, Claude included.")));
      del = mkEl("input", { type: "checkbox", checked: !delWhy, disabled: !!delWhy });
      const exp = mkEl("button", { type: "button", class: "linkish", text: "Export the messages first…", onclick: () => { $("dlgConfirmCancel").click(); exportChannelFlow(s, chId); } });
      return mkEl("div", { class: "enc-extra" }, pick,
        mkEl("label", { class: "check" + (delWhy ? " off" : "") }, del, mkEl("span", {}, mkEl("b", { text: "Delete the old unencrypted messages from the database (can't be undone)" }), mkEl("br"),
          mkEl("small", { class: "muted", text: delWhy ? delWhy + " They stay: readable here (marked as sent before encryption) and in the database, for anyone with the app's public key."
            : `${count}${nt ? `, ${nt} thread${nt === 1 ? "" : "s"}` : ""}, their reactions and pins go, for everyone. Untick to keep them: they stay readable here (marked as sent before encryption), and in the database for anyone with the app's public key.` }))),
        anyFiles && mkEl("p", { class: "muted small", text: "Files posted here while it was open are plain files in the file storage. Hive can't delete those (only the Supabase dashboard can): you get a list of them afterwards." }),
        mkEl("p", { class: "muted small", text: "Everyone needs this version of Hive (a reload): older versions keep treating the channel as open, can't read the new messages, and what they post here is hidden." }),
        exp);
    },
    run: async () => { result = await encryptChannel(s, chId, { ai: (pick.querySelector("input:checked") || {}).value || "members", del: !!(del && del.checked && !del.disabled) }); return "Encrypted"; },
    fb: { busy: "Encrypting…", done: "Encrypted", fail: "Not encrypted" },
  });
  if (!result) return;
  if (CS.s === s) renderChannelSettings();
  if (result.cleared && result.cleared !== true) toast(`#${c.name} is encrypted, but deleting the old messages failed: ${result.cleared}`);
  if (result.files.length) encFilesDialog(s, c, result.files);
}
// the switch, the notice for older apps, the delete
async function encryptChannel(s, chId, { ai = "members", del = false } = {}) {
  const why = encWhyNot(s, chId);
  if (why) throw quietError(why);
  const c = s.channels.get(chId);
  await encLoadAll(s, chId); // every thread start (the delete takes their rooms too) and every file (the list)
  const files = encPlainFiles(s, chId);
  const row = await sendGov(s, { k: "channel-encrypt", id: chId, ai: ai === "none" ? "none" : "members" });
  const at = Number(row.id);
  // for older apps and plaintext readers: one last plain row, after the switch, so every app of this version ignores it
  const t = `🔒 #${c.name} is encrypted now. Reload Hive to update it: older versions can't read the new messages here, and what they post in this channel isn't shown to anyone.`;
  try { await sendSealed(s, c.room, await signEvent(s, c.room, { k: "msg", t, n: S.name, s: s.me, ch: c.name, enc: { ai: ai === "none" ? "none" : "members", at } }), "plain"); }
  catch (e) { console.warn("encrypt: the notice for older apps wasn't posted", e); }
  let cleared = false;
  if (del) {
    try { await clearChannel(s, chId, { upto: at }); cleared = true; } // the clear path: the event, then hive_channel_clear
    catch (e) { cleared = fbText(e, "not deleted"); }
  }
  ckSoon(s, 300); // a user-only channel gets its own key right away (ckDue)
  return { at, files, cleared };
}
// the plain files nobody can delete from here
function encFilesDialog(s, c, files) {
  const dlg = cfDialog("dlgEncFiles");
  const list = files.map((f) => `hive/${f.p}  (${f.name})`).join("\n");
  const done = () => { if (dlg.open) dlg.close(); };
  dlg.oncancel = done;
  dlg.append(mkEl("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); done(); } },
    mkEl("h3", { ico: "unlock", text: `${files.length} unencrypted file${files.length === 1 ? " stays" : "s stay"} in the storage` }),
    mkEl("p", { text: `These were posted in #${c.name} while it was open. They are plain files: anyone with the app's public key who knows a path can download them. Hive can't delete them (the storage only takes new files from the app). To remove them: Supabase dashboard → Storage → hive → the folder ${s.id.slice(0, 8)}…, select them, Delete.` }),
    Object.assign(mkEl("textarea", { class: "enc-files", readonly: true, rows: Math.min(10, files.length + 1) }), { value: list }),
    mkEl("p", { class: "muted small", text: "Files in threads are only listed when the thread was loaded on this device." }),
    mkEl("div", { class: "row end" },
      mkEl("button", { type: "button", text: "Copy the list", onclick: () => copy(list, "Copied") }),
      mkEl("button", { type: "submit", class: "primary", text: "Done" }))));
  dlg.showModal();
}
// renderHead's part: the open channel's banner gets "Encrypt it" for people who may
export function encBanner(s, c) {
  const b = $("plainBanner");
  if (!b) return;
  let btn = b.querySelector(".enc-btn");
  const on = !!(c && c.plain && mayEncrypt(s, c.id));
  if (!on) { if (btn) btn.remove(); return; }
  if (!btn) { btn = mkEl("button", { type: "button", class: "enc-btn small primary", ico: "lock", text: "Encrypt it" }); b.append(" ", btn); }
  btn.onclick = () => { const sv = cur(), ch = curChannel(); if (sv && ch) encryptChannelFlow(sv, ch.id); };
}
// Channel settings → AI, for an open channel
export function encCard(s, c) {
  const why = encWhyNot(s, c.id);
  return mkEl("div", { class: "enc-card" },
    mkEl("p", { class: "muted small", text: "This channel isn't encrypted: anyone with the app's public key can read it. Encrypt it to make it an AI + users channel (Claude keeps working) or a user-only one." }),
    why ? mkEl("p", { class: "muted small", text: why })
      : mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "primary", ico: "lock", text: "Encrypt this channel…", onclick: () => encryptChannelFlow(s, c.id) })));
}
if (DEMO) window.hiveEnc ={ ENC, rowPlain, encWhy, encWhyNot, mayEncrypt, encryptChannel, encryptChannelFlow, encPlainFiles, allowPlain }; // test handle

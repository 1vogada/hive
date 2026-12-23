import { clean, PLAIN_IV } from "../shared/basics.js";
import { P, permsIn } from "../shared/governance.js";
import { setChan } from "../shared/gov-rules.js";
import { rowPlain } from "../shared/messages.js";
import { $, DEMO } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { fbText, sendGov } from "../ui/save-bar.js";
import { signEvent } from "../core/identity.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { closeMenu } from "../kit/menu.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmBtns, fmCopyBtn, fmField, fmNote, fmPick, fmPoints, fmTick } from "../kit/form.js";
import { dialogBox } from "../kit/dialog.js";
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
  const count = box.more ? "Every message" : !n ? "What the database still has of them" : n === 1 ? "The 1 message" : n + " messages", anyFiles = box.more || encPlainFiles(s, chId).length > 0;
  let ai = "members", del = null, result = null;
  await confirmBox({
    title: `Encrypt #${c.name}?`, size: "md",
    text: "What is written from now on is end-to-end encrypted. This can't be undone.",
    ok: "Encrypt channel",
    extra: () => {
      del = fmTick({ title: "Delete the old messages that aren't encrypted", on: !delWhy, off: delWhy && delWhy + " So they stay: readable here, marked as sent before encryption, and in the database for anyone with the app's public key.",
        desc: `${count}${nt ? `, ${nt} thread${nt === 1 ? "" : "s"}` : ""}, their reactions and pins go, for everyone and for good. Without this they stay: readable here, marked as sent before encryption, and in the database for anyone with the app's public key.` });
      return [
        fmPick({ title: "Who can read it then", look: "cards", value: ai, set: (v) => { ai = v; }, options: [
          { value: "members", label: "AI + users", icon: "bot", badge: "Recommended", desc: "Claude and the server's other AI members go on reading and writing here. Everyone sees that they can." },
          { value: "none", label: "User only", icon: "shield", desc: "No AI can read it any more, Claude included." }] }), del,
        fmPoints([{ icon: "lock", title: "Everything new", text: "Files, reactions and threads too: the app's public key can't read any of it." }, anyFiles && { icon: "file", title: "Files from before stay", text: "They are plain files in the file storage, and Hive can't delete those. You get a list of them afterwards." },
          { icon: "refresh", title: "Everyone needs this version of Hive", text: "A reload is enough. An older one can't read the new messages, and what it posts here is hidden." }]),
        fmBtns(fmBtn({ label: "Export the messages first…", icon: "download", run: () => { $("dlgConfirmCancel").click(); exportChannelFlow(s, chId); } }))];
    },
    run: async () => { result = await encryptChannel(s, chId, { ai, del: !!del && del.input.checked && !del.input.disabled }); return "Encrypted"; },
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
  const list = files.map((f) => `hive/${f.p}  (${f.name})`).join("\n");
  dialogBox({ id: "dlgEncFiles", title: files.length === 1 ? "One file stays unencrypted" : `${files.length} files stay unencrypted`, sub: `From when #${c.name} was open`, icon: "unlock", tone: "warn", size: "md", focus: "none",
    body: [fmPoints([
      { icon: "globe", title: "Anyone who knows a path can download it", text: "With the app's public key. They are plain files in the file storage, which Hive can only add to." },
      { icon: "trash", title: "Only Supabase can delete them", text: `In its dashboard: Storage, hive, the folder ${s.id.slice(0, 8)}…, select them, Delete.` }]),
    fmField({ label: "Files", value: list, rows: Math.min(8, files.length + 1), readonly: true, mono: true, hint: "Files in a thread are only here when this device had loaded the thread." }),
    fmBtns(fmCopyBtn({ value: list, label: "Copy the list", say: "Copied" }))] });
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
  return fmNote({ icon: "globe", tone: "warn", title: "This channel isn't encrypted", text: "Anyone with the app's public key can read it and write here, Claude included. " + (why ? why.replace("(Channel settings → AI)", "here") : "Encrypt it, and only the server's members can. Claude can keep working in it."), act: !why && { label: "Encrypt it…", icon: "lock", primary: true, run: () => { encryptChannelFlow(s, c.id); } } });
}
if (DEMO) window.hiveEnc ={ ENC, rowPlain, encWhy, encWhyNot, mayEncrypt, encryptChannel, encryptChannelFlow, encPlainFiles, allowPlain }; // test handle

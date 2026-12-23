import { channelSlug, clean, MAX_FILES, MAX_LEN } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { clNowText } from "../shared/messages.js";
import { isTouch, rand, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { actsAs, apart, mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmField, fmNote, fmProgress } from "../kit/form.js";
import { lsPick } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { BIG_FILE, bigPath, needsBig } from "../account/trusted.js";
import { iCan } from "../server/governance.js";
import { myMaxLen } from "../server/row-gate.js";
import { fmtUntilShort, lastSent, myTimeout, slowLeft } from "../server/legacy-claim.js";
import { locked } from "../protected/keys.js";
import { needsWelcome } from "../server/welcome.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { canSee } from "../channels/private.js";
import { slowFor } from "../channels/slowmode.js";
import { isPostChan } from "../channels/forums.js";
import { panicCheck } from "../server/panic.js";
import { dispName } from "../people/profiles.js";
import { pushPing } from "./push.js";
import { decryptFile, encryptFile } from "./files.js";
import { openServer } from "../ui/navigation.js";
import { loadShortcodes, shortcodes, shortcodesWanted } from "../ui/shortcodes.js";
import { sendEvent } from "./actions.js";
import { ensureName } from "./flows.js";
import { prefs } from "../settings/prefs.js";
import { placeItems } from "../ui/choosers.js";
import { cbOut, gtMark } from "../settings/chatbox.js";
import { ID_RE, jumpToMessage, msgGone, whereOf } from "./message-links.js";
import { clItemsOf } from "../features/checklists.js";
import { msgQuote } from "./saved.js";
import { dmBlockNote } from "../dm/direct.js";
import { dmTitle } from "../dm/names.js";

// ---- 4. forwarding: {k:"msg", t, f, fw:{ch, n, at, tn?, cid?, id?, tid?, lost?, dm?, far?}}. Attachments are
// downloaded, decrypted and uploaded again for the target (encrypted with its key, or plain for a
// not-encrypted channel); cid/id/tid (to jump to the original) only when it stays in the same server.
// a forwarded message's fw as msgExtras keeps it: only these fields, each checked
export function cleanFw(f) {
  if (!f || typeof f !== "object") return null;
  return {
    ch: channelSlug(f.ch), n: clean(f.n, 30) || "someone", at: typeof f.at === "string" ? f.at.slice(0, 40) : "",
    tn: clean(f.tn, 100), cid: typeof f.cid === "string" && ID_RE.test(f.cid) ? f.cid : null,
    id: typeof f.id === "string" && /^\d{1,18}$/.test(f.id) ? f.id : null,
    tid: typeof f.tid === "string" && ID_RE.test(f.tid) ? f.tid : null,
    lost: Number.isInteger(f.lost) && f.lost > 0 ? Math.min(f.lost, MAX_FILES) : 0,
    dm: f.dm === 1 ? 1 : 0, // from a DM or group DM (no channel name worth showing)
    far: f.far === 1 ? 1 : 0, // it had been forwarded from another server before: its #names are that server's channels
  };
}
// Where it is from, for whoever reads it. Its channel is one of this server's that I can see: then this is what the channel (and
// the thread) is called now, and m the message itself when it is loaded here, whatever the one who forwarded it says. What isn't
// known here is as they said; nothing is loaded for it
export function fwFrom(s, f) {
  const t = f.cid && f.tid && s.thr && s.thr.byId.get(f.tid), cid = t ? t.chId : f.cid, c = cid && canSee(s, cid) && s.channels.get(cid);
  const box = c && (f.tid ? t && t.box : s.msgs.get(cid)), m = (box && f.id && box.byId.get(f.id)) || null, dm = c ? s.dm : f.dm;
  return { m, ch: dm ? "a direct message" : "#" + (c ? c.name : f.ch), tn: dm || (c && !f.tid) ? "" : c && t && !t.stub ? t.name : f.tn };
}
// does m's text come from another server, or from who knows where?
export const isFar = (m) => !!m.fw && (!m.fw.cid || !!m.fw.far);
export function renderFwHead(s, m, body, text) {
  const f = m.fw, from = fwFrom(s, f), o = from.m, who = o ? (o.v ? dispName(s, o.s, o.n) : o.n) : f.n, at = o ? o.at : f.at;
  const head = mkEl("div", { class: "fwd-head" }, mkEl("span", { class: "fwd-ico", text: "↪" }), "Forwarded from ",
    mkEl("b", { text: from.ch + (from.tn ? " › " + from.tn : "") }), apart(" · " + who + (at && !isNaN(new Date(at)) ? " · " + new Date(at).toLocaleDateString() : "")));
  if (f.cid && f.id) { actsAs("link", head).classList.add("link"); head.title = "Jump to the original"; head.onclick = (e) => { e.stopPropagation(); jumpToMessage(s.id, f.cid, f.id, f.tid); }; }
  if (f.lost) head.append(mkEl("span", { class: "fwd-lost", text: ` · ${f.lost} attachment${f.lost > 1 ? "s" : ""} couldn't be forwarded` }));
  const meta = body.querySelector(":scope > .meta");
  body.insertBefore(head, meta ? meta.nextSibling : body.firstChild);
  if (text) text.classList.add("fwd-text");
}
export async function fileBytes(s, f) {
  const bytes = await s.conn.download(f.p, !!f.b);
  return f.iv ? decryptFile(s, f.p, f.iv, bytes) : bytes;
}
// read(f): the file's bytes (the window keeps them while it sends to several places)
async function reuploadFiles(files, dst, dstChan, read) {
  const out = [];
  let lost = 0;
  for (const f of files.slice(0, MAX_FILES)) {
    try {
      const bytes = await read(f);
      if (bytes.length > BIG_FILE) throw new Error("too big");
      const big = needsBig(bytes.length); // a big file forwarded: needs a trusted account too (bigPath throws otherwise)
      const path = big ? await bigPath(dst.id) : `${dst.id}/${rand(18)}`;
      const meta = { p: path, name: f.name, type: f.type, size: bytes.length };
      if (big) meta.b = 1;
      if (f.w) { meta.w = f.w; meta.h = f.h; }
      if (f.voice) meta.voice = f.voice; // (voice messages)
      if (f.vmsg) meta.vmsg = f.vmsg; // (video messages)
      if (dstChan.plain) await dst.conn.upload(path, bytes, f.type, big);
      else { const { iv, data } = await encryptFile(dst, path, bytes, dstChan.id); meta.iv = iv; await dst.conn.upload(path, data, "application/octet-stream", big); }
      out.push(meta);
    } catch (e) { console.error(e); lost++; }
  }
  return { files: out, lost };
}

// ---- where to: a window with every channel I can write in and my DMs, several at once
const FW_MAX = 5;
// why nothing I send there would arrive right now, "" when it does (what the message box checks: every app drops the rest)
function forwardStop(s, chId, m) {
  const no = (s.dm && dmBlockNote(s)) || (s.g && s.g.secured && (locked(s) ? "You don't have this server's current key." : myTimeout(s) ? `You're timed out until ${fmtUntilShort(myTimeout(s).until)}.` : needsWelcome(s) ? "Accept this server's rules first." : ""));
  if (no) return no;
  if (s.g && !iCan(s, P.SEND, chId)) return "You can't post there.";
  if (isPostChan(s, chId)) return "Only posts show there.";
  return m.files.length && s.g && s.g.secured && !iCan(s, P.ATTACH, chId) ? "You can't attach files there." : "";
}
// the places, those I wrote in last (in this tab, or in what is loaded) on top. A plain message in a forum shows nowhere
function forwardPlaces(m) {
  const all = placeItems({ only: (s, ch) => !isPostChan(s, ch) }).map((it) => {
    const cut = it.value.indexOf("|"), s = S.servers.get(it.value.slice(0, cut)), chId = it.value.slice(cut + 1), rows = (s.msgs.get(chId) || {}).rows || [], mine = rows.findLast((r) => r.s === s.me && !r.local), no = forwardStop(s, chId, m);
    return { ...it, s, chId, name: s.dm ? dmTitle(s) : "#" + it.label, last: Math.max(lastSent.get(chId) || 0, mine ? Date.parse(mine.at) || 0 : 0), note: s.channels.get(chId).plain ? "Not encrypted" : "", ...(no ? { off: no, sub: no } : {}) };
  });
  const top = all.filter((it) => it.last && !it.off && !(S.current === it.s.id && it.s.current === it.chId)).sort((a, b) => b.last - a.last).slice(0, FW_MAX);
  return [...top.map((it) => ({ ...it, group: "Recent", sub: it.s.dm ? it.sub : it.s.name })), ...all.filter((it) => !top.includes(it))];
}
// slowmode there lets one message of mine through at a time: no words of my own right after the copy
const oneAtATime = (s, chId) => slowFor(s.g, s.me, chId, false) > 0;
// (the window may have been open for a while: the channel was deleted since, or I'm not in that server any more)
const placeGone = ({ s, chId }) => (S.servers.get(s.id) !== s ? "You're not in that server any more." : s.channels.has(chId) ? "" : "That channel is gone.");
// one copy, and words of my own as a message right after it. What became of it: lost: attachments that couldn't be
// copied, cut: the text was longer than I may send there, mute: the words didn't go
async function forwardTo(s, m, src, it, read, words) {
  const still = () => { const gone = msgGone(s, m), no = placeGone(it) || (gone && gone + "."); if (no) throw quietError(no); };
  still();
  const { s: dst, chId } = it, srcChan = s.channels.get(src.ch), dstChan = dst.channels.get(chId);
  const no = forwardStop(dst, chId, m), wait = no ? 0 : slowLeft(dst, chId);
  if (no) throw quietError(no);
  if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}.`);
  let files = [], lost = 0;
  if (m.files.length) ({ files, lost } = await reuploadFiles(m.files, dst, dstChan, read));
  const fw = { ch: srcChan.name, n: m.n, at: m.at };
  if (src.tn) fw.tn = src.tn;
  if (s.dm) fw.dm = 1; // older apps show the channel, "#dm"
  if (dst === s) { fw.cid = src.ch; fw.id = m.id; if (src.th) fw.tid = src.th; }
  if (isFar(m)) fw.far = 1;
  if (lost) fw.lost = lost;
  let t = m.t || "";
  if (m.evt) t = `📅 ${m.evt.t}\n<t:${Math.floor(m.evt.at / 1000)}:F>` + (m.evt.w ? "\n" + m.evt.w : "") + (m.evt.d ? "\n" + m.evt.d : "");
  else if (m.poll) t = "📊 " + m.poll.q + "\n" + m.poll.a.map((x) => "- " + x).join("\n"); // a poll goes as text, without the voting
  if (m.cl) t = clNowText(m.cl, clItemsOf(s, m)); // a checklist too, as it is now (✅ ticked, ☐ not)
  const lim = myMaxLen(dst, chId), cut = t.length > lim ? lim : 0; // long messages stay long where I may send them
  const payload = { k: "msg", t: t.slice(0, lim), fw };
  if (m.exp) payload.exp = m.exp; // a disappearing message's copy disappears with it
  if (files.length) payload.f = files;
  if (!payload.t.trim() && !files.length) payload.t = "(the attachments couldn't be forwarded)";
  panicCheck(dst, chId, payload); // (links while the panic button is on)
  still(); // (copying its files took a while)
  await sendEvent(dst, chId, payload);
  lastSent.set(chId, Date.now()); // (slowmode counts from here)
  pushPing(dst, chId, null, payload);
  if (!words) return { lost, cut };
  try {
    if (oneAtATime(dst, chId)) throw quietError("slowmode");
    const own = gtMark({ k: "msg", t: words });
    panicCheck(dst, chId, own);
    await sendEvent(dst, chId, own);
    pushPing(dst, chId, null, own);
  } catch (e) { if (!e.quiet) console.error(e); return { lost, cut, mute: true }; }
  return { lost, cut };
}
function forwardFlow(s, m) {
  if (m.local) return;
  const src = whereOf(s, m), srcChan = s.channels.get(src.ch);
  if (!srcChan) return;
  const places = forwardPlaces(m), on = new Set(), sent = [], kept = new Map();
  let stop = false, go = "Forward"; // go: the button's words
  // several places: each file is read and decrypted once (small ones)
  const read = (f) => { if (kept.has(f.p)) return kept.get(f.p); const b = fileBytes(s, f); if (on.size > 1 && f.size < 1e7) kept.set(f.p, b); return b; };
  const way = fmProgress({ label: "Forwarding" });
  const warn = fmNote({ tone: "warn", icon: "unlock", text: " " }), slow = fmNote({ icon: "slow", text: " " });
  const words = fmField({ label: "Your own words", optional: true, placeholder: "Sent as a message right after it", max: MAX_LEN, emoji: true, input: () => draw() });
  const names = (list) => list.map((it) => it.name).join(" and "), say = (note, text) => { note.hidden = !text; note.querySelector(".fm-text > span").textContent = text; };
  const list = lsPick({ on, items: places, search: "Find a channel, server or DM", label: "Where to", empty: { icon: "forward", title: "Nowhere to forward to", text: "Channels and DMs you can write in show here." },
    pick: (it) => { if (on.has(it.value)) on.delete(it.value); else if (on.size >= FW_MAX) return toast(`At most ${FW_MAX} at once`); else on.add(it.value); draw(); } });
  // from an encrypted channel into one that isn't: said before it goes, and on the button
  const draw = () => {
    const to = places.filter((it) => on.has(it.value)), bare = srcChan.plain ? [] : to.filter((it) => (it.s.channels.get(it.chId) || {}).plain), mute = words.value.trim() ? to.filter((it) => oneAtATime(it.s, it.chId)) : [], open = bare.length > 0, was = go;
    go = open ? "Forward anyway" : to.length > 1 ? `Forward to ${to.length} places` : "Forward";
    say(warn, open ? `${names(bare)} ${bare.length > 1 ? "aren't" : "isn't"} encrypted: anyone with the site's public key can read what you forward there.` : "");
    say(slow, mute.length ? `Slowmode in ${names(mute)}: your own words can't go along there.` : "");
    if (was !== go) w.set({ acts: acts() });
    w.ready(on.size > 0, "Pick where to");
  };
  const send = async () => {
    if (!(await ensureName())) return false;
    const gone = msgGone(s, m);
    if (gone) throw quietError(gone);
    if (prefs.chat.emojiType && !shortcodes && /:[a-z0-9_+-]+:/i.test(words.value) && shortcodesWanted()) await loadShortcodes().catch(() => {}); // (as in the message box)
    const to = places.filter((it) => on.has(it.value)), bad = [], own = cbOut(words.value).trim().slice(0, MAX_LEN);
    way.hidden = to.length < 2 && !m.files.length; list.inert = words.inert = true;
    try {
      for (const [i, it] of to.entries()) {
        if (stop) break;
        way.set(m.files.length && to.length < 2 ? null : i / to.length, `Forwarding to ${it.name}…`);
        try { sent.push({ it, ...(await forwardTo(s, m, src, it, read, own)) }); on.delete(it.value); Object.assign(it, { off: "Forwarded", note: "Forwarded" }); }
        catch (e) {
          if (!e.quiet) console.error(e);
          const no = placeGone(it);
          if (no) { on.delete(it.value); it.off = no; } // (it can't go there any more: trying again is for the others)
          it.sub = fbText(e, ""); bad.push(it);
        }
      }
    } finally { kept.clear(); way.hidden = true; list.inert = words.inert = false; }
    if (stop) { forwardSaid(sent, to.length); return false; } // (closed halfway: what went is said, the rest doesn't go)
    if (!bad.length) return { sent };
    list.draw(); draw();
    w.say(bad.length === 1 ? `Not forwarded to ${bad[0].name}. ${bad[0].sub}` : `${bad.length} of ${to.length} didn't go. The list says why.`);
    return false;
  };
  const acts = () => [{ label: "Cancel", close: true }, { label: go, primary: true, off: on.size ? "" : "Pick where to", run: send, fb: { busy: "Forwarding…", done: "Forwarded", fail: "Not forwarded" } }];
  warn.hidden = slow.hidden = way.hidden = true;
  const w = dialogBox({ id: "dlgForward", title: "Forward", sub: m.exp ? "The copy disappears when this message does." : m.files.length ? "Its attachments are copied for each place." : `To up to ${FW_MAX} places at once.`, icon: "forward", size: "md", cls: "dlg-pick fwd-dlg",
    body: [msgQuote(s, m), list, warn, words, slow, way], acts: acts(), focus: isTouch ? "none" : list.input, onclose: () => { stop = true; } });
  w.done.then((r) => { if (r && r.sent) forwardSaid(r.sent, r.sent.length); });
}
// what became of it, with a way there
function forwardSaid(sent, of) {
  if (!sent.length) return;
  const { it, cut } = sent[0], mute = sent.filter((x) => x.mute), lost = Math.max(...sent.map((x) => x.lost)), one = sent.length === 1, away = one && !(S.current === it.s.id && it.s.current === it.chId);
  toast(`Forwarded to ${one ? (it.s.dm ? "" : it.s.name + " › ") + it.name + (of > 1 ? " only" : "") : of > sent.length ? `${sent.length} of ${of} places` : of + " places"}` + (lost ? ` (${lost} attachment${lost > 1 ? "s" : ""} couldn't be copied)` : "") + (one && cut ? ` (cut to ${cut.toLocaleString("en")} characters)` : "") + (mute.length ? `. Your own words didn't go${one ? "" : " to " + mute.map((x) => x.it.name).join(" and ")}` : ""),
    away ? { action: "Go there", run: () => openServer(it.s.id, it.chId), ms: 5000 } : undefined);
}
// in a message's menu (not a view-once one: a copy elsewhere would outlive it)
menuAdd("message", "share", { id: "forward", name: "Forward…", short: "Forward", icon: "forward", at: 25, make: ({ s, m }) => !m.vo && { run: () => forwardFlow(s, m) } });

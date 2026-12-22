import { clean, MAX_FILES } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { clNowText } from "../shared/messages.js";
import { channelSlug, rand, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { menuAdd } from "../kit/menu-parts.js";
import { BIG_FILE, bigPath, needsBig } from "../account/trusted.js";
import { iCan } from "../server/governance.js";
import { myMaxLen } from "../server/row-gate.js";
import { canSee } from "../channels/private.js";
import { decryptFile, encryptFile, snippet } from "./files.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent } from "./actions.js";
import { ensureName } from "./flows.js";
import { mfEl } from "./extras.js";
import { ID_RE, jumpToMessage, whereOf } from "./message-links.js";
import { clItemsOf } from "../features/checklists.js";
import { DM } from "../dm/friends.js";
import { dmList, dmTitle } from "../dm/names.js";

// ---- 4. forwarding: {k:"msg", t, f, fw:{ch, n, at, tn?, cid?, id?, tid?, lost?}}. Attachments are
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
  };
}
export function renderFwHead(s, m, body, text) {
  const f = m.fw;
  const head = mfEl("div", { className: "fwd-head" }, mfEl("span", { className: "fwd-ico", textContent: "↪" }), "Forwarded from ",
    mfEl("b", { textContent: f.dm ? "a direct message" : "#" + f.ch + (f.tn ? " › " + f.tn : "") }), " · " + f.n + (f.at && !isNaN(new Date(f.at)) ? " · " + new Date(f.at).toLocaleDateString() : ""));
  if (f.cid && f.id) { head.classList.add("link"); head.title = "Jump to the original"; head.onclick = (e) => { e.stopPropagation(); jumpToMessage(s.id, f.cid, f.id, f.tid); }; }
  if (f.lost) head.append(mfEl("span", { className: "fwd-lost", textContent: ` · ${f.lost} attachment${f.lost > 1 ? "s" : ""} couldn't be forwarded` }));
  const meta = body.querySelector(":scope > .meta");
  body.insertBefore(head, meta ? meta.nextSibling : body.firstChild);
  if (text) text.classList.add("fwd-text");
}
export async function fileBytes(s, f) {
  const bytes = await s.conn.download(f.p, !!f.b);
  return f.iv ? decryptFile(s, f.p, f.iv, bytes) : bytes;
}
async function reuploadFiles(src, files, dst, dstChan) {
  const out = [];
  let lost = 0;
  for (const f of files.slice(0, MAX_FILES)) {
    try {
      const bytes = await fileBytes(src, f);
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
// a modal list of every channel in every server: resolves {s, chId} or null
function pickChannelDialog(title, hint) {
  return new Promise((resolve) => {
    const dlg = mfEl("dialog", { className: "mf-dlg pick-dlg" });
    let done = false;
    const finish = (v) => { if (done) return; done = true; if (dlg.open) dlg.close(); dlg.remove(); resolve(v); };
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    const filter = mfEl("input", { type: "search", placeholder: "Find a channel, server or DM", autocomplete: "off" });
    const list = mfEl("div", { className: "pick-list" });
    const draw = () => {
      const q = filter.value.trim().toLowerCase().replace(/^#/, "");
      list.textContent = "";
      for (const id of S.order) {
        const s = S.servers.get(id);
        const chs = s.chOrder.filter((ch) => canSee(s, ch) && (!q || s.channels.get(ch).name.includes(q) || s.name.toLowerCase().includes(q)));
        if (!chs.length) continue;
        list.append(mfEl("div", { className: "pick-server", textContent: s.name }));
        for (const ch of chs) {
          const c = s.channels.get(ch);
          const b = mfEl("button", { type: "button", className: "pick-ch" }, mfEl("span", { className: "hash" }, icon(c.plain ? "unlock" : "hash")), mfEl("span", { textContent: c.name }));
          if (S.current === s.id && s.current === ch) b.append(mfEl("small", { textContent: " (here)" }));
          b.onclick = () => finish({ s, chId: ch });
          list.append(b);
        }
      }
      // DMs and group DMs (one channel each), after the servers
      const dms = typeof dmList === "function" && DM.social ? dmList().filter((s) => !q || dmTitle(s).toLowerCase().includes(q)) : [];
      for (const s of dms) {
        const ch = s.chOrder.find((c) => canSee(s, c));
        if (!ch) continue;
        if (s === dms[0]) list.append(mfEl("div", { className: "pick-server", textContent: "Direct messages" }));
        const b = mfEl("button", { type: "button", className: "pick-ch" }, mfEl("span", { className: "hash" }, icon(s.dm.kind === "dm" ? "at" : "users")), mfEl("span", { textContent: dmTitle(s) }));
        if (S.current === s.id) b.append(mfEl("small", { textContent: " (here)" }));
        b.onclick = () => finish({ s, chId: ch });
        list.append(b);
      }
      if (!list.childElementCount) list.append(mfEl("p", { className: "muted", textContent: "No channels match." }));
      emojify(list);
    };
    filter.oninput = draw;
    filter.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); const b = list.querySelector("button"); if (b) b.click(); } };
    const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
    cancel.onclick = () => finish(null);
    dlg.append(mfEl("h3", { textContent: title }), hint ? mfEl("p", { className: "muted", textContent: hint }) : null, filter, list, mfEl("div", { className: "row end" }, cancel));
    document.body.append(dlg);
    draw();
    dlg.showModal();
    filter.focus();
  });
}
async function forwardFlow(s, m) {
  if (m.local) return;
  const src = whereOf(s, m), srcChan = s.channels.get(src.ch);
  if (!srcChan) return;
  const pick = await pickChannelDialog("Forward message", `${m.n}: ${snippet(m, 80)}`);
  if (!pick) return;
  const dst = pick.s, dstChan = dst.channels.get(pick.chId);
  if (!dstChan) return;
  if (!srcChan.plain && dstChan.plain && !(await confirmBox({ title: `Forward into #${dstChan.name}?`, text: "That channel is NOT encrypted: anyone with the site's public key can read what you forward there.", ok: "Forward anyway" }))) return;
  if (!(await ensureName())) return;
  if (dst.g && !iCan(dst, P.SEND, pick.chId)) return toast(`Not forwarded: you can't post in ${dst.dm ? dmTitle(dst) : "#" + dstChan.name}`);
  if (m.files.length) toast("Forwarding…");
  try {
    let files = [], lost = 0;
    if (m.files.length) ({ files, lost } = await reuploadFiles(s, m.files, dst, dstChan));
    const fw = { ch: srcChan.name, n: m.n, at: m.at };
    if (src.tn) fw.tn = src.tn;
    if (s.dm) fw.dm = 1; // older apps show the channel, "#dm"
    if (dst === s) { fw.cid = src.ch; fw.id = m.id; if (src.th) fw.tid = src.th; }
    if (lost) fw.lost = lost;
    let t = m.t || "";
    if (m.evt) t = `📅 ${m.evt.t}\n<t:${Math.floor(m.evt.at / 1000)}:F>` + (m.evt.w ? "\n" + m.evt.w : "") + (m.evt.d ? "\n" + m.evt.d : "");
    else if (m.poll) t = "📊 " + m.poll.q + "\n" + m.poll.a.map((x) => "- " + x).join("\n"); // a poll goes as text, without the voting
    if (m.cl) t = clNowText(m.cl, clItemsOf(s, m)); // a checklist too, as it is now (✅ ticked, ☐ not)
    const lim = myMaxLen(dst, pick.chId), cut = t.length > lim; // long messages stay long where I may send them
    const payload = { k: "msg", t: t.slice(0, lim), fw };
    if (m.exp) payload.exp = m.exp; // a disappearing message's copy disappears with it
    if (files.length) payload.f = files;
    if (!payload.t.trim() && !files.length) payload.t = "(the attachments couldn't be forwarded)";
    await sendEvent(dst, pick.chId, payload);
    toast(`Forwarded to ${dst.dm ? dmTitle(dst) : (dst !== s ? dst.name + " › " : "") + "#" + dstChan.name}` + (lost ? ` (${lost} attachment${lost > 1 ? "s" : ""} couldn't be copied)` : "") + (cut ? ` (cut to ${lim.toLocaleString("en")} characters)` : ""));
  } catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not forwarded")); }
}
// in a message's menu (not a view-once one: a copy elsewhere would outlive it)
menuAdd("message", "share", { id: "forward", name: "Forward", icon: "forward", at: 25, make: ({ s, m }) => !m.vo && { run: () => forwardFlow(s, m) } });

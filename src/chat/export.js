import { clState } from "../shared/messages.js";
import { HISTORY } from "../core/constants.js";
import { fileWord, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmNote, fmPick, fmProgress } from "../kit/form.js";
import { shortDay } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { ageAsk } from "../channels/age-warning.js";
import { boxFor, loadChannel } from "./incoming.js";
import { fmtSize, snippet } from "./files.js";
import { renderLog } from "../render/log.js";
import { LATER_MAX } from "../features/send-later.js";
import { fwFrom } from "./forwarding.js";
import { dmTitle } from "../dm/names.js";
import { clearedId } from "../channels/clear.js";

// ---- export a channel: every message I can read, decrypted in this browser, to a .txt or .json file.
// Not in it: view-once and disappearing messages (they're meant not to be kept), threads, deleted ones.
const EXPORT_PAGES = 200; // × HISTORY rows at most
function exportText(s, where, list, box) {
  const byId = new Map(list.map((m) => [m.id, m]));
  const pad = (n) => String(n).padStart(2, "0");
  const when = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const lines = [`${where}`, `Exported from Hive on ${when(new Date().toISOString())}, ${list.length} message${list.length > 1 ? "s" : ""}. Decrypted: anyone with this file can read it.`, ""];
  for (const m of list) {
    if (m.re) { const o = byId.get(m.re); lines.push(`    ↳ reply to ${o ? o.n + ": " + snippet(o, 60) : "an older message"}`); }
    if (m.fw) { const from = fwFrom(s, m.fw); lines.push(`    ↪ forwarded from ${from.ch} · ${(from.m || m.fw).n}`); }
    const text = (m.t || "").replace(/\r\n?|\n|[\u2028\u2029\u0085]/g, "\n    "); // every line break (a lone \r too) indents: no forged "[time] name:" lines
    lines.push(`[${when(m.at)}] ${m.n}: ${text}${m.edited ? " (edited)" : ""}`);
    if (m.poll) lines.push(`    📊 ${m.poll.q}: ${m.poll.a.join(" / ")}`);
    if (m.cl) for (const x of clState(m, m.cl, (box.checks && box.checks.get(m.id)) || [])) lines.push(`    ${x.done ? "✅" : "☐"} ${x.t}${x.by ? " (" + x.by.n + ")" : ""}`);
    for (const f of m.files || []) lines.push(`    📎 ${f.name} (${fmtSize(f.size || 0)})`);
  }
  return new Blob([lines.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" });
}
function exportData(s, where, list, box) {
  const out = { app: "Hive", where, exported: new Date().toISOString(), messages: list.map((m) => ({
    id: m.id, at: m.at, from: m.n, uid: m.v ? m.s : null, text: m.t || "", edited: !!m.edited, ...(m.re ? { replyTo: m.re } : {}),
    ...(m.files && m.files.length ? { files: m.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) } : {}),
    ...(m.fw ? { forwardedFrom: ((from) => ({ channel: from.ch, from: (from.m || m.fw).n, at: (from.m || m.fw).at }))(fwFrom(s, m.fw)) } : {}),
    ...(m.evt ? { event: { title: m.evt.t, at: new Date(m.evt.at).toISOString(), ...(m.evt.end ? { end: new Date(m.evt.end).toISOString() } : {}), ...(m.evt.w ? { where: m.evt.w } : {}), ...(m.evt.d ? { description: m.evt.d } : {}) } } : {}),
    ...(m.poll ? { poll: { question: m.poll.q, answers: m.poll.a, ...(m.poll.anon ? { anonymous: true } : {}) } } : {}),
    ...(m.cl ? { checklist: { title: m.cl.t, items: clState(m, m.cl, (box.checks && box.checks.get(m.id)) || []).map((x) => ({ text: x.t, done: x.done, ...(x.by ? { by: x.by.n, at: x.by.at } : {}) })) } } : {}),
  })) };
  return new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
}
// the window: which kind of file, how far back; it shows how far it has read, and closing it stops that. True once the file is saved
export async function exportChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !(await ageAsk(s, c))) return false;
  const where = s.dm ? dmTitle(s, true) : `${s.name} › #${c.name}`, way = fmProgress({ label: "Reading the messages" });
  let fmt = "txt", days = 0, stop = false;
  way.hidden = true;
  const run = async () => {
    // back: a scheduled message is stored where it was written, up to 30 days before the day it shows, so it reads that much further
    const from = days ? Date.now() - days * 864e5 : 0, back = from && from - LATER_MAX, box = boxFor(s, chId), oldest = () => (box.rows.length ? Date.parse(box.rows[0].at) : Date.now());
    const say = () => way.set(from ? Math.min(1, (Date.now() - oldest()) / (Date.now() - back)) : box.more ? null : 1, `${box.rows.length.toLocaleString("en")} messages read, back to ${shortDay(new Date(oldest()))}`);
    busy(true);
    try {
      await loadChannel(s, chId); // (never opened: its newest page first)
      if (!box.loaded) throw new Error("couldn't reach the server");
      let pages = 0;
      for (say(); !stop && box.firstId != null && box.more !== false && oldest() > back && pages < EXPORT_PAGES; say()) {
        pages++;
        const rows = await s.conn.history(c.room, { beforeId: box.firstId });
        box.more = rows.length >= HISTORY;
        await enqueue(s, async () => { box.batch = true; for (const r of rows) { try { await handleRow(s, r, false); } catch (e) { console.error(e); } } box.batch = false; });
        if (!rows.length) break;
      }
      if (S.current === s.id && s.current === chId) renderLog({ keep: true });
      if (stop) return false;
      const list = box.rows.filter((m) => !m.deleted && !m.local && !m.vo && !m.exp && !clearedId(s, chId, m.id) && Date.parse(m.at) >= from);
      if (!list.length) throw quietError(from ? "there's nothing from those days" : "there's nothing to export");
      const blob = fmt === "json" ? exportData(s, where, list, box) : exportText(s, where, list, box);
      const a = mkEl("a", { href: URL.createObjectURL(blob), download: `hive-${fileWord(s.dm ? where : s.name, "hive")}-${fileWord(c.name, "hive")}-${new Date().toISOString().slice(0, 10)}.${fmt}` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return { n: list.length, part: box.more !== false && oldest() > from }; // part: over EXPORT_PAGES, the oldest ones aren't in it
    } finally { busy(false); }
  };
  const picks = [
    fmPick({ title: "File", look: "cards", value: fmt, options: [["txt", "Text (.txt)", "Easy to read, line by line", "file-text"], ["json", "Data (.json)", "For programs, with every detail", "terminal"]], set: (v) => { fmt = v; } }),
    fmPick({ title: "How far back", look: "chips", value: days, options: [[0, "Everything"], [7, "7 days"], [30, "30 days"], [365, "A year"]], set: (v) => { days = v; } }),
  ], busy = (on) => { for (const x of picks) x.disabled = on; way.hidden = !on; };
  const w = dialogBox({ id: "dlgExport", title: "Export messages", sub: s.dm ? dmTitle(s) : `#${c.name} in ${s.name}`, icon: "download", size: "md", focus: "ok",
    body: [picks, fmNote({ icon: "unlock", text: "The file is saved on this device, decrypted: anyone who gets it can read it." }), mkEl("span", { class: "fm-hint" }, "Not in it: threads, and deleted, view-once or disappearing messages. Attachments are only named."), way],
    acts: [{ label: "Cancel", close: true }, { label: "Export", primary: true, run, fb: { busy: "Exporting…", done: "Exported", fail: "Not exported" } }], onclose: () => { stop = true; } });
  const got = await w.done;
  if (got && got.n) toast(`Exported ${got.n.toLocaleString("en")} message${got.n > 1 ? "s" : ""}` + (got.part ? ". Only the newest ones: the channel is very long" : ""), { ms: got.part ? 6000 : 2500 });
  return !!got;
}

import { clState } from "../shared/messages.js";
import { HISTORY } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { enqueue } from "../server/lifecycle.js";
import { handleRow } from "../server/governance.js";
import { quietError } from "../server/role-picker.js";
import { mkEl } from "../server/settings-dialog.js";
import { boxFor } from "./incoming.js";
import { fmtSize, snippet } from "./files.js";
import { renderLog } from "../render/log.js";
import { confirmBox } from "../ui/dialogs.js";
import { dmTitle } from "../dm/names.js";
import { clearedId } from "../channels/clear.js";

// ---- export a channel: every message I can read, decrypted in this browser, to a .txt or .json file.
// Not in it: view-once and disappearing messages (they're meant not to be kept), threads, deleted ones.
const EXPORT_PAGES = 200; // × HISTORY rows at most
export async function exportChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c) return;
  let fmt = "txt";
  const ok = await confirmBox({
    title: `Export #${c.name}?`, ok: "Export",
    text: "Hive loads the whole history of this channel and saves it as a file on this device, decrypted: anyone who gets the file can read it. View-once and disappearing messages and threads are left out.",
    run: async () => {
      const box = boxFor(s, chId);
      let pages = 0;
      while (box.firstId != null && box.more !== false && pages++ < EXPORT_PAGES) {
        const rows = await s.conn.history(c.room, { beforeId: box.firstId });
        box.more = rows.length >= HISTORY;
        await enqueue(s, async () => { box.batch = true; for (const r of rows) { try { await handleRow(s, r, false); } catch (e) { console.error(e); } } box.batch = false; });
        if (!rows.length) break;
      }
      if (S.current === s.id && s.current === chId) renderLog({ keep: true });
      const list = box.rows.filter((m) => !m.deleted && !m.local && !m.vo && !m.exp && !clearedId(s, chId, m.id));
      if (!list.length) throw quietError("there's nothing to export");
      const stamp = new Date().toISOString().slice(0, 10);
      const where = s.dm ? dmTitle(s) : `${s.name} › #${c.name}`;
      let blob;
      if (fmt === "json") {
        const out = { app: "Hive", where, exported: new Date().toISOString(), messages: list.map((m) => ({
          id: m.id, at: m.at, from: m.n, uid: m.v ? m.s : null, text: m.t || "", edited: !!m.edited, ...(m.re ? { replyTo: m.re } : {}),
          ...(m.files && m.files.length ? { files: m.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) } : {}),
          ...(m.fw ? { forwardedFrom: { channel: m.fw.dm ? "a direct message" : "#" + m.fw.ch, from: m.fw.n, at: m.fw.at } } : {}),
          ...(m.evt ? { event: { title: m.evt.t, at: new Date(m.evt.at).toISOString(), ...(m.evt.end ? { end: new Date(m.evt.end).toISOString() } : {}), ...(m.evt.w ? { where: m.evt.w } : {}), ...(m.evt.d ? { description: m.evt.d } : {}) } } : {}),
          ...(m.poll ? { poll: { question: m.poll.q, answers: m.poll.a, ...(m.poll.anon ? { anonymous: true } : {}) } } : {}),
          ...(m.cl ? { checklist: { title: m.cl.t, items: clState(m, m.cl, (box.checks && box.checks.get(m.id)) || []).map((x) => ({ text: x.t, done: x.done, ...(x.by ? { by: x.by.n, at: x.by.at } : {}) })) } } : {}),
        })) };
        blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
      } else {
        const byId = new Map(list.map((m) => [m.id, m]));
        const pad = (n) => String(n).padStart(2, "0");
        const when = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
        const lines = [`${where}`, `Exported from Hive on ${when(new Date().toISOString())}, ${list.length} message${list.length > 1 ? "s" : ""}. Decrypted: anyone with this file can read it.`, ""];
        for (const m of list) {
          if (m.re) { const o = byId.get(m.re); lines.push(`    ↳ reply to ${o ? o.n + ": " + snippet(o, 60) : "an older message"}`); }
          if (m.fw) lines.push(`    ↪ forwarded from ${m.fw.dm ? "a direct message" : "#" + m.fw.ch} · ${m.fw.n}`);
          const text = (m.t || "").replace(/\r\n?|\n|[\u2028\u2029\u0085]/g, "\n    "); // every line break (a lone \r too) indents: no forged "[time] name:" lines
          lines.push(`[${when(m.at)}] ${m.n}: ${text}${m.edited ? " (edited)" : ""}`);
          if (m.poll) lines.push(`    📊 ${m.poll.q}: ${m.poll.a.join(" / ")}`);
          if (m.cl) for (const x of clState(m, m.cl, (box.checks && box.checks.get(m.id)) || [])) lines.push(`    ${x.done ? "✅" : "☐"} ${x.t}${x.by ? " (" + x.by.n + ")" : ""}`);
          for (const f of m.files || []) lines.push(`    📎 ${f.name} (${fmtSize(f.size || 0)})`);
        }
        blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" });
      }
      const safe = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "hive";
      const a = mkEl("a", { href: URL.createObjectURL(blob), download: `hive-${safe(s.dm ? dmTitle(s) : s.name)}-${safe(c.name)}-${stamp}.${fmt}` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast(`Exported ${list.length} message${list.length > 1 ? "s" : ""}` + (pages > EXPORT_PAGES ? " (the newest ones: the channel is very long)" : ""));
    }, fb: { busy: "Exporting…", done: "Exported", fail: "Not exported" },
    extra: (dlg) => {
      const sel = mkEl("select", { "aria-label": "Format", onchange: () => { fmt = sel.value; } },
        mkEl("option", { value: "txt", text: "Text (.txt), easy to read" }), mkEl("option", { value: "json", text: "Data (.json), for programs" }));
      return mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Format" }), sel);
    },
  });
  return ok;
}

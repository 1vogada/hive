import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../server/settings-dialog.js";
import { isPostChan } from "../channels/forums.js";
import { boxFor, loadBackTo, loadChannel } from "./incoming.js";
import { cur } from "../render/render.js";
import { fmtDay } from "../render/message.js";
import { cfDialog } from "../settings/prefs.js";
import { flashTo } from "./message-links.js";
import { closePanel } from "./side-panels.js";
import { issueBoardOn } from "../features/issue-board.js";
import { dayValue } from "../features/times.js";

// ---------- jump to a date ----------
// A click on a day line in the log, "Jump to a date…" in a channel's menu or in the search panel: pick a day, and the
// channel scrolls to its first message (or the next one after it, when nobody wrote that day). Older history is read
// in one go down to that day (conn.idAt finds the row, loadBackTo reads up to JUMP_PAGES pages), so the log has no gap.
export const canJumpDate = (s, chId) => !!s && !!chId && !isPostChan(s, chId) && !issueBoardOn(s, chId);
export function jumpDateDialog(at = null) {
  const s = cur(), chId = s && s.current;
  if (!canJumpDate(s, chId)) return toast("Jumping to a date works in a channel's message list");
  closePanel();
  const dlg = cfDialog("dlgJumpDate"), now = new Date(), c = s.channels.get(chId);
  const day = mkEl("input", { type: "date", value: dayValue(at || now), max: dayValue(now), required: true, "aria-label": "Day to jump to" });
  const go = (d) => { dlg.close(); jumpToDate(s, chId, d); };
  const ago = (label, days, months = 0) => mkEl("button", { type: "button", text: label, onclick: () => {
    // a month back from the 31st: that month's last day, not a day in the next one
    const last = new Date(now.getFullYear(), now.getMonth() - months + 1, 0).getDate();
    go(new Date(now.getFullYear(), now.getMonth() - months, Math.min(now.getDate(), last) - days));
  } });
  dlg.append(mkEl("form", { onsubmit: (e) => {
    e.preventDefault();
    const [y, m, d] = day.value.split("-").map(Number);
    if (y && m && d) { const x = new Date(2000, 0, 1); x.setFullYear(y, m - 1, d); go(x); }
  } },
  mkEl("h3", { text: "Jump to a date" }),
  mkEl("p", { class: "muted", text: s.dm ? "The first message of that day in this conversation." : `The first message of that day in #${c.name}.` }),
  day,
  mkEl("div", { class: "jd-quick" }, ago("Yesterday", 1), ago("A week ago", 7), ago("A month ago", 0, 1), ago("A year ago", 0, 12), mkEl("button", { type: "button", text: "The very start", onclick: () => go(new Date(0)) })),
  mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() }), mkEl("button", { type: "submit", class: "primary", text: "Jump" }))));
  dlg.showModal();
  day.focus();
}
async function jumpToDate(s, chId, day) {
  const here = () => S.current === s.id && s.current === chId;
  const from = new Date(day); from.setHours(0, 0, 0, 0);
  await loadChannel(s, chId);
  const box = boxFor(s, chId), real = () => box.rows.filter((m) => !m.local && !m.deleted);
  if (box.more && box.firstId != null && !(real().length && Date.parse(real()[0].at) < from.getTime())) {
    toast("Going back to that day…", { ms: 20000 });
    try {
      const id = await s.conn.idAt(s.channels.get(chId).room, from.toISOString());
      if (id != null && id < box.firstId && !(await loadBackTo(s, chId, id))) return toast("That day is too far back to load in one go. Try a later one first", { ms: 5000 });
    } catch (e) { console.error(e); return toast("Couldn't load that day"); }
  }
  if (!here()) return;
  // only what is drawn (not a folded blocked message, not one the server's settings hide)
  const log = $("log"), later = real().filter((m) => Date.parse(m.at) >= from.getTime());
  const m = later.find((x) => log.querySelector(`:scope > .msg[data-id="${CSS.escape(x.id)}"]`));
  if (!m) return toast(real().length ? "Nothing was written on or after that day" : "No messages here yet");
  flashTo(m.id, log, "start");
  const got = new Date(m.at), end = new Date(from); end.setDate(end.getDate() + 1);
  if (from.getTime() <= 0) toast("The start of this channel");
  else toast(got < end ? fmtDay(got) : `Nothing on that day. The next message is from ${fmtDay(got)}`, { ms: 3500 });
}
export function wireJumpDate() {
  $("log").addEventListener("click", (e) => {
    const d = e.target.closest && e.target.closest(".day");
    if (!d || d.parentElement !== $("log")) return;
    const s = cur();
    if (!canJumpDate(s, s && s.current)) return;
    let n = d.nextElementSibling;
    while (n && !n.dataset.id) n = n.nextElementSibling;
    const m = n && boxFor(s, s.current).byId.get(n.dataset.id);
    jumpDateDialog(m ? new Date(m.at) : null);
  });
}

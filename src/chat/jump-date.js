import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns, fmProgress } from "../kit/form.js";
import { calMonth, dayValue } from "../kit/when.js";
import { dialogBox } from "../kit/dialog.js";
import { closePanel } from "../kit/panel.js";
import { isPostChan } from "../channels/forums.js";
import { nsfwBlocked } from "../channels/age-warning.js";
import { boxFor, loadBackTo, loadChannel } from "./incoming.js";
import { cur } from "../render/render.js";
import { fmtDay } from "../render/message.js";
import { flashTo } from "./message-links.js";
import { issueBoardOn } from "../features/issue-board.js";

// ---------- jump to a date ----------
// A click on a day line in the log, "Jump to a date…" in a channel's menu or in the search panel: pick a day, and the
// channel scrolls to its first message (or the next one after it, when nobody wrote that day). Older history is read
// in one go down to that day (conn.idAt finds the row, loadBackTo reads up to JUMP_PAGES pages), so the log has no gap.
export const canJumpDate = (s, chId) => !!s && !!chId && !isPostChan(s, chId) && !issueBoardOn(s, chId) && !nsfwBlocked(s, s.channels.get(chId));
// at: the day it starts on
export function jumpDateDialog(at = null) {
  const s = cur(), chId = s && s.current;
  if (!canJumpDate(s, chId)) return toast("Jumping to a date works in a channel's message list");
  closePanel();
  const box = boxFor(s, chId), rows = box.rows.filter((m) => !m.local && !m.deleted), days = new Map(), now = new Date();
  for (const m of rows) { const d = dayValue(new Date(m.at)); days.set(d, (days.get(d) || 0) + 1); }
  // a month back from the 31st: that month's last day, not a day in the next one
  const ago = (days, months = 0) => { const last = new Date(now.getFullYear(), now.getMonth() - months + 1, 0).getDate(); return new Date(now.getFullYear(), now.getMonth() - months, Math.min(now.getDate(), last) - days); };
  const go = async (day) => {
    w.say(""); body.inert = true; way.hidden = false;
    const why = await jumpToDate(s, chId, day, w.close).catch((e) => { console.error(e); return "Couldn't load that day"; });
    body.inert = false; way.hidden = true;
    if (why) w.say(why); // (still open: another day can be tried)
  };
  // (the whole channel is loaded: nothing lies before its first day)
  const today = dayValue(now), first = !box.more && rows.length ? dayValue(new Date(rows[0].at)) : "", start = dayValue(at || now);
  const quick = [["Yesterday", ago(1)], ["A week ago", ago(7)], ["A month ago", ago(0, 1)], ["A year ago", ago(0, 12)]].filter(([, d]) => dayValue(d) >= first).concat([["The very start", new Date(0)]]);
  const cal = calMonth({ value: start < first ? first : start > today ? today : start, max: today, min: first,
    marks: (d) => (days.has(d) ? { dots: ["ev"], say: `${days.get(d)} message${days.get(d) === 1 ? "" : "s"}` } : null), pick: (d) => { const [y, mo, n] = d.split("-").map(Number); go(new Date(y, mo - 1, n)); } });
  const body = mkEl("div", { class: "jd" }, fmBtns(quick.map(([label, d]) => fmBtn({ label, small: true, fb: false, run: () => go(d) }))), cal), way = fmProgress({ label: "Going back to that day", text: "Going back to that day…" });
  way.hidden = true;
  const w = dialogBox({ id: "dlgJumpDate", title: "Jump to a date", sub: s.dm ? "To the first message of that day." : `To the first message of that day in #${s.channels.get(chId).name}.`, icon: "calendar", size: "sm", focus: () => cal.querySelector(".cal-day[tabindex='0']"),
    body: [body, way, mkEl("span", { class: "fm-hint" }, box.more ? "Dots show what is loaded. Older days can have messages too." : "Dots: days with messages.")] });
}
// goes to the first message on or after that day: "" when it is there (leave() is called first), else why not
async function jumpToDate(s, chId, day, leave) {
  const here = () => S.current === s.id && s.current === chId;
  const from = new Date(day); from.setHours(0, 0, 0, 0);
  await loadChannel(s, chId);
  const box = boxFor(s, chId), real = () => box.rows.filter((m) => !m.local && !m.deleted);
  if (box.more && box.firstId != null && !(real().length && Date.parse(real()[0].at) < from.getTime())) {
    const id = await s.conn.idAt(s.channels.get(chId).room, from.toISOString());
    if (id != null && id < box.firstId && !(await loadBackTo(s, chId, id))) return "That day is too far back to load in one go. Try a later one first.";
  }
  if (!here()) { leave(); return ""; }
  // only what is drawn (not a folded blocked message, not one the server's settings hide)
  const log = $("log"), later = real().filter((m) => Date.parse(m.at) >= from.getTime());
  const m = later.find((x) => log.querySelector(`:scope > .msg[data-id="${CSS.escape(x.id)}"]`));
  if (!m) return real().length ? "Nothing was written on or after that day." : "No messages here yet.";
  leave();
  flashTo(m.id, log, "start");
  const got = new Date(m.at), end = new Date(from); end.setDate(end.getDate() + 1);
  if (from.getTime() <= 0) toast("The start of this channel");
  else toast(got < end ? fmtDay(got) : `Nothing on that day. The next message is from ${fmtDay(got)}`, { ms: 3500 });
  return "";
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

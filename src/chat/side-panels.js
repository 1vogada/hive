import { iconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { lsEmpty } from "../kit/list.js";
import { pnItem, sidePanel } from "../kit/panel.js";
import { fmtTime } from "../render/message.js";

// ---- side panels made the older way (kit/panel.js is the way now): warnings, channel info, issues, the calendar, tasks
export function openPanel(kind, title, btn) {
  const p = sidePanel(kind, { title, btn });
  if (p) { p._body = p.body; p._head = p.firstElementChild; }
  return p;
}
export function fmtWhen(at) { const d = new Date(at); return isNaN(d) ? "" : d.toDateString() === new Date().toDateString() ? fmtTime(d) : d.toLocaleDateString() + " " + fmtTime(d); }
export const panelItem = ({ where = "", who, when, text, tag, unread, onJump, onRemove, xTitle = "Remove" }) =>
  pnItem({ where, who, when, text, badges: tag ? [mkEl("span", { class: "fm-pill" }, ...iconText(tag))] : [], unread, run: onJump, acts: onRemove ? [{ icon: "x", label: xTitle, run: onRemove }] : [] });
const panelEmpty = (icon, title, text) => lsEmpty({ icon, title, text });

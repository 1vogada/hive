import { P } from "../shared/governance.js";
import { mkEl } from "../kit/el.js";
import { fmBtn, fmBtns } from "../kit/form.js";
import { lsLong } from "../kit/list.js";
import { dayText, dayValue } from "../kit/when.js";
import { iCan } from "../server/governance.js";
import { nameOf } from "../server/rekey.js";
import { memberAvatar, SD, srvGo } from "../server/settings-dialog.js";
import { fmtTime } from "../render/message.js";

// ---------- what was changed here ----------
// Entries of a server's settings log as rows, newest first, with a heading for each day: a bot's settings, a server's
// plugins. list: from g.audit; kind: what "See all" shows in the audit log ("bot-config"); empty: lsEmpty's words
export function changeRows(s, list, { label = "Changes", kind = "", empty = null } = {}) {
  const all = lsLong({ label, items: list.slice().reverse(), empty: empty || { small: true, icon: "history", title: "Nothing was changed yet" }, group: (a) => dayText(dayValue(new Date(a.at))),
    row: (a) => { const name = a.actor ? nameOf(s, a.actor) : a.n; return { pic: memberAvatar(name, a.actor, "avatar", s), title: mkEl("span", { text: name }), sub: a.desc, when: fmtTime(new Date(a.at)) }; } });
  return [all, kind && list.length > 0 && iCan(s, P.VIEW_AUDIT_LOG) && fmBtns(fmBtn({ label: "Open the audit log", icon: "history", ghost: true, small: true, run: () => { SD.auditKind = kind; SD.auditUser = ""; srvGo("audit"); } }))].filter(Boolean);
}

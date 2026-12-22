import { $ } from "../core/constants.js";
import { mkEl } from "../server/settings-dialog.js";
import { CMP } from "../chat/extras.js";

// ---------- message box buttons made by features ----------
// One more button in message box k ("main" | "thread"), made once, before the formatting preview's. Its place in the
// bar or the ^ drawer comes from CB_SLOTS / CB_LAY_DEF (composer/drawer.js), which has to name both ids.
export function cmpButton(k, { id, tid, ico, title, run, cls = "" }) {
  const bid = k === "thread" ? tid : id;
  let b = $(bid);
  if (b) return b;
  b = mkEl("button", { type: "button", id: bid, class: "icon-btn" + (cls ? " " + cls : ""), title, "aria-label": title.replace(/ \(.*$/, ""), ico });
  b.onclick = () => run(b);
  $(CMP[k].btn).before(b);
  return b;
}

import { P } from "../shared/governance.js";
import { S } from "../core/state.js";
import { iCan } from "../server/governance.js";
import { composerBlock, composerExtras, lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { boxFor, IMPORTANT_RE, SILENT_RE } from "./incoming.js";
import { renderTray } from "../composer/attachments.js";
import { markSeen } from "./read-markers.js";
import { cur, curChannel } from "../render/render.js";
import { sendEvent, setCompose } from "./actions.js";
import { sendOptimistic } from "./delivery.js";
import { gtMark, sendCheck } from "../settings/chatbox.js";
import { disappearCmd, replyExp } from "../features/disappearing.js";
import { laterBase, laterCheck, laterCmd } from "../features/send-later.js";
import { vofOut } from "../features/view-once-files.js";
import { mfxCmd, mfxSet } from "../features/message-effects.js";

// ---------- sending ----------
export async function submitComposer(text) {
  const s = cur();
  if (!s || !s.current) return;
  const c = S.compose, chId = s.current, no = composerBlock(s, curChannel());
  if (no) throw quietError(no); // (a draft, or the right to write went away while it was written)
  if (c && c.mode === "edit") {
    const m = boxFor(s, chId).byId.get(c.id);
    if (m && m.deleted) throw quietError("That message was deleted"); // (what was written stays in the box)
    if (m && text !== m.t) {
      const ev = gtMark({ k: "edit", ref: c.id, t: text });
      await sendCheck(s, "main", { payload: ev, box: boxFor(s, chId), chId, edit: m }); // preview before sending (chat box settings)
      await sendEvent(s, chId, ev);
    }
    setCompose(null);
    return;
  }
  const lat = laterCmd(text, "main"); // "/later 1h hi" or the ⏰ button: posted now, shown at that time (send later)
  text = lat.text;
  const dis = disappearCmd(text); // "/disappear 1h hi": this one message disappears after an hour
  text = dis.text;
  const mfx = mfxCmd(text, "main"); // "/effect confetti hi", or the pick for this box (message effects)
  text = mfx.text;
  const payload = { k: "msg", t: text };
  if (mfx.ef) payload.ef = mfx.ef;
  if (lat.at) payload.at = lat.at;
  if (dis.sec) payload.exp = laterBase(payload) + dis.sec * 1000;
  if (SILENT_RE.test(text)) { payload.t = text.replace(SILENT_RE, "").trim(); payload.sl = true; }
  else if (IMPORTANT_RE.test(text)) { payload.t = text.replace(IMPORTANT_RE, "").trim(); payload.im = true; }
  if (!payload.t && !S.attach.length) return;
  if (S.attach.length && s.g.secured && !iCan(s, P.ATTACH, s.current)) throw quietError("You don't have permission to attach files in this channel");
  const wait = slowLeft(s, s.current);
  if (wait) throw quietError(`Slowmode: you can send again in ${fmtLeft(wait)}`);
  if (c && c.mode === "reply") { payload.re = c.id; replyExp(boxFor(s, s.current), payload); }
  gtMark(payload); // greentext (chat box settings)
  if (payload.at) laterCheck(s, "main", chId, null, payload); // (send later)
  vofOut(s, chId, S.attach, payload); // the tray's "view once" (view-once attachments)
  await sendCheck(s, "main", { payload, files: S.attach, box: boxFor(s, chId), chId }); // preview before sending (chat box settings)
  mfxSet("main", "");
  lastSent.set(s.current, Date.now());
  // shows right away as "sending"; uploads and the insert carry on in the background (see sendOptimistic)
  const files = S.attach.splice(0);
  for (const a of files) if (a.url) { URL.revokeObjectURL(a.url); a.url = null; }
  renderTray();
  setCompose(null);
  S.marker = null;
  sendOptimistic(s, { chId: s.current }, payload, files);
  markSeen(s, s.current);
  composerExtras(s, curChannel());
}

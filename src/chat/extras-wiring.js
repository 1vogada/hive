import { $, DEMO } from "../core/constants.js";
import { S } from "../core/state.js";
import { account } from "../account/accounts.js";
import { boxFor } from "./incoming.js";
import { menuEl } from "../ui/menus.js";
import { sendEvent } from "./actions.js";
import { wireDisappear } from "../features/disappearing.js";
import { wireLater } from "../features/send-later.js";
import { updatePreview } from "./extras.js";
import { slashCommand } from "../composer/slash.js";
import { stashDraft, wrapComposer } from "../composer/drafts.js";
import { jumpToLink, jumpToMessage, msgLinkUrl, parseMsgLink } from "./message-links.js";
import { cleanPoll, pollTally } from "../features/polls.js";
import { cleanChecklist, clEvent, clState, clText } from "../features/checklists.js";
import { closePanel } from "./side-panels.js";
import { openSaved, savedMsgs } from "./saved.js";
import { inboxItems, openInbox, renderInboxBadge } from "./inbox.js";
import { parseSearch } from "./search.js";

// ---- wiring (called from main once both composers are set up)
export function wireMsgExtras() {
  wrapComposer("main");
  wrapComposer("thread");
  wireDisappear(); // ⏱ in both composers
  wireLater(); // ⏰ Send later in both composers (send later)
  $("savedBtn").onclick = openSaved;
  $("inboxBtn").onclick = openInbox;
  // message links: jump inside the app instead of navigating
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    const l = a && parseMsgLink(a.href);
    if (!l) return;
    e.preventDefault();
    jumpToLink(l);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !$("mfPanel") || menuEl || document.querySelector("dialog[open]")) return;
    if (e.target.closest && e.target.closest("textarea") && !e.target.closest("#mfPanel")) return;
    e.preventDefault(); closePanel();
  });
  document.addEventListener("pointerdown", (e) => {
    const p = $("mfPanel");
    if (!p || p.contains(e.target) || (p._btn && p._btn.contains(e.target)) || (e.target.closest && e.target.closest(".ctx, dialog"))) return;
    closePanel();
  }, true);
  // a search panel belongs to its server
  setInterval(() => { const p = $("mfPanel"); if (p && p.dataset.kind === "search" && p._server !== S.current) closePanel(); }, 1000);
  // sign in / out: the saved list follows the account
  const aSet = account.set, aClear = account.clear;
  account.set = function (...a) { aSet.apply(this, a); savedMsgs.reload(); };
  account.clear = function (...a) { aClear.apply(this, a); savedMsgs.reload(); };
  savedMsgs.load();
  const keep = () => { stashDraft("main"); stashDraft("thread"); };
  addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => { if (document.hidden) keep(); });
  updatePreview("main"); updatePreview("thread");
  renderInboxBadge();
  if (DEMO && window.hiveTest) Object.assign(window.hiveTest, { parseMsgLink, msgLinkUrl, jumpToMessage, savedMsgs, inboxItems, parseSearch, slashCommand, cleanPoll, pollTally, sendEvent, boxFor, cleanChecklist, clEvent, clState, clText });
}
// ---------- end of messaging extras ----------

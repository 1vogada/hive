import { clean, LONG_MAX } from "../shared/basics.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { warnBang } from "../server/warnings.js";
import { cur } from "../render/render.js";
import { setCompose } from "../chat/actions.js";
import { curThread, T } from "../threads/rules.js";
import { setThreadCompose } from "../threads/composer.js";
import { prefs } from "../settings/prefs.js";
import { expTrack, replyGone } from "../features/disappearing.js";
import {
  CMP, composeOf, editingIn, lenCount, mdPreview, refreshComposer, togglePreview, updatePreview,
} from "../chat/extras.js";
import { slashCommand } from "./slash.js";
import { sgAgain } from "./suggest.js";
import { openPollDialog } from "../features/polls.js";
import { openChecklistDialog } from "../features/checklists.js";
import { openEventDialog } from "../features/events.js";

// ---- 11. drafts: unsent text (and who you're replying to) per channel and per thread, kept in
// localStorage ("hive-draft-<server>-<channel>", "hive-draft-t-<server>-<thread>"), cleared on send
export const draftCtx = { main: null, thread: null };
const draftKey = (k, ctx) => (k === "thread" ? "hive-draft-t-" : "hive-draft-") + ctx;
export function draftHere(k) {
  if (k === "thread") { const t = curThread(); return t ? T.s.id + "-" + t.id : null; }
  const s = cur();
  return s && s.current ? s.id + "-" + s.current : null;
}
export function stashDraft(k) {
  const ctx = draftCtx[k];
  if (!ctx) return;
  if (!prefs.chat.drafts) { store.del(draftKey(k, ctx)); return; } // drafts off: nothing kept, the box empties on a switch (chat box settings)
  const st = composeOf(k), ta = $(CMP[k].ta);
  const t = st && st.mode === "edit" ? st.prev || "" : ta.value;
  const re = st && st.mode === "reply" ? { id: st.id, n: st.n, ...(st.x ? { x: st.x } : {}) } : null;
  if (!t.trim() && !re) store.del(draftKey(k, ctx));
  else store.set(draftKey(k, ctx), JSON.stringify({ t: t.slice(0, LONG_MAX), re, at: Date.now() }));
}
export function restoreDraft(k) {
  const here = draftHere(k);
  if (here === draftCtx[k]) return;
  draftCtx[k] = here;
  if (!here) return;
  const d = store.json(draftKey(k, here), null);
  const ta = $(CMP[k].ta);
  ta.value = d && typeof d.t === "string" ? d.t.slice(0, LONG_MAX) : "";
  let re = d && d.re && typeof d.re.id === "string" && /^\d{1,18}$/.test(d.re.id) ? { mode: "reply", id: d.re.id, n: clean(d.re.n, 30) || "someone", x: Number(d.re.x) || 0 } : null;
  if (re && replyGone(k === "thread" ? T.s : cur(), re)) re = null; // replying to a message that has disappeared since
  if (re && re.x) expTrack(re.x);
  if (k === "thread") setThreadCompose(re); else setCompose(re);
  refreshComposer(k);
}

// wraps a composer's submit: slash commands first, then the normal send; afterwards preview/draft
export function wrapComposer(k) {
  const c = CMP[k], form = $(c.form), ta = $(c.ta), orig = form.onsubmit;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!editingIn(k)) {
      const r = slashCommand(warnBang(ta.value), k); // "!warn @x spam" works like "/warn @x spam" (warnings)
      if (r && r.err) { // a wrong or missing argument, or a plugin's command without the plugin here: the text stays (slash commands)
        const a = r.miss && r.miss.acts[0];
        toast(r.err, a ? { action: a.label, run: () => Promise.resolve(a.run()).catch(() => {}), ms: 7000 } : r.miss ? { ms: 6000 } : undefined);
        sgAgain(k); return;
      }
      if (r && r.run) { ta.value = ""; ta.dispatchEvent(new Event("input")); stashDraft(k); r.run(k); return; }
      if (r) { if (!r.text.trim()) return toast(r.usage); ta.value = r.text; }
    }
    await orig.call(form, e);
    refreshComposer(k);
    if (/^\/\w/.test(ta.value) && !editingIn(k) && document.activeElement === ta) sgAgain(k); // (/later with a time that isn't one stays: so does what is wrong with it)
    stashDraft(k);
  };
  let saveT = 0;
  ta.addEventListener("input", () => {
    lenCount(k);
    cancelAnimationFrame(mdPreview.raf);
    mdPreview.raf = requestAnimationFrame(() => updatePreview(k));
    clearTimeout(saveT); saveT = setTimeout(() => stashDraft(k), 300);
  });
  $(c.btn).onclick = togglePreview;
  $(c.poll).onclick = () => openPollDialog(k, "");
  $(c.evt).onclick = () => openEventDialog(k, "");
  $(c.cl).onclick = () => openChecklistDialog(k, "");
}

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
import { boxMoved } from "./submit.js";
import { openPollDialog } from "../features/polls.js";
import { openChecklistDialog } from "../features/checklists.js";
import { openEventDialog } from "../features/events.js";

// ---- 11. drafts: unsent text (and who you're replying to) per channel and per thread, kept in
// localStorage ("hive-draft-<server>-<channel>", "hive-draft-t-<server>-<thread>"), cleared on send
export const draftCtx = { main: null, thread: null };
export const draftKey = (k, ctx) => (k === "thread" ? "hive-draft-t-" : "hive-draft-") + ctx;
export function draftHere(k) {
  if (k === "thread") { const t = curThread(); return t ? T.s.id + "-" + t.id : null; }
  const s = cur();
  return s && s.current ? s.id + "-" + s.current : null;
}
// drafts off (chat box settings): nothing is kept, the box empties when one goes to another chat. But two chats side by side that change places
// (features/split.js) have their words in the other box right away
const draftsGoing = new Map();
// box: {st: its reply or edit, ta}. was: what the last draftKeep or draftIn gave for it. A box that nobody has written in since
// has nothing to keep: another tab of this browser may have kept something for this chat meanwhile, or sent it
export const draftIn = ({ st, ta }) => JSON.stringify([st && st.mode === "edit" ? st.prev || "" : ta.value, st && st.mode === "reply" ? { id: st.id, n: st.n, ...(st.x ? { x: st.x } : {}) } : null]);
export function draftKeep(key, box, was) {
  const now = draftIn(box), [t, re] = JSON.parse(now), d = { t: t.slice(0, LONG_MAX), re, at: Date.now() };
  if (!prefs.chat.drafts) { store.del(key); draftsGoing.set(key, d); setTimeout(() => draftsGoing.clear()); return ""; }
  if (now === was) return was;
  if (!t.trim() && !re) store.del(key); else store.set(key, JSON.stringify(d));
  return now;
}
// what is kept for that chat of server s: {t: its words, re: the reply}. No key: no chat, so nothing
export function draftAt(key, s) {
  const d = key ? draftsGoing.get(key) || store.json(key, null) : null, r = d && d.re;
  let re = r && typeof r.id === "string" && /^\d{1,18}$/.test(r.id) ? { mode: "reply", id: r.id, n: clean(r.n, 30) || "someone", x: Number(r.x) || 0 } : null;
  if (re && replyGone(s, re)) re = null; // replying to a message that has disappeared since
  if (re && re.x) expTrack(re.x);
  return { t: d && typeof d.t === "string" ? d.t.slice(0, LONG_MAX) : "", re };
}
const draftWas = { main: "", thread: "" }, draftBox = (k) => ({ st: composeOf(k), ta: $(CMP[k].ta) });
export function stashDraft(k) {
  const ctx = draftCtx[k];
  if (ctx) draftWas[k] = draftKeep(draftKey(k, ctx), draftBox(k), draftWas[k]);
}
export function restoreDraft(k) {
  const here = draftHere(k), key = here && draftKey(k, here);
  if (here === draftCtx[k]) return;
  draftCtx[k] = here;
  boxMoved(k, key);
  const { t, re } = draftAt(key, k === "thread" ? T.s : cur());
  $(CMP[k].ta).value = t;
  if (k === "thread") setThreadCompose(re); else setCompose(re);
  draftWas[k] = draftIn(draftBox(k));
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

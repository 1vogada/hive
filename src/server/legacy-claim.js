import { CLAIM_WAIT, P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { sendGov } from "../ui/save-bar.js";
import { CLOCK } from "../core/identity.js";
import { icon, iconGlyph, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { iCan, isOwner } from "./governance.js";
import { locked } from "../protected/keys.js";
import { inRoster } from "../protected/wraps.js";
import { needsWelcome, openWelcome } from "./welcome.js";
import { fmtLeft, rpOfferStep } from "./role-picker.js";
import { slowExemptAt, slowFor } from "../channels/slowmode.js";
import { isPostChan } from "../channels/forums.js";
import { fmtEnd } from "./ends.js";
import { panicLine } from "./panic.js";
import { cur, curChannel } from "../render/render.js";
import { renderHead } from "../render/log.js";
import { fmtTime } from "../render/message.js";
import { confirmBox } from "../ui/dialogs.js";
import { cbChips } from "../settings/chatbox.js";
import { nowSrv } from "../features/disappearing.js";
import { lenCount } from "../chat/extras.js";
import { voiceSync } from "../features/voice.js";
import { dmBlockNote } from "../dm/direct.js";

// --- claiming a legacy server
export const claimable = (s) => !!s.g && !s.g.secured && !s.g.deleted && s.g.seen > 0;
export const isCreator = (s) => !!s.g.creatorBy && s.g.creatorBy === s.lme;
export const claimOpensAt = (s) => (s.g.createdAt ? Date.parse(s.g.createdAt) + CLAIM_WAIT + 120e3 : Infinity); // (+2 min: the row's database time decides, see authorize)
export const mayClaim = (s) => claimable(s) && (isCreator(s) || Date.now() >= claimOpensAt(s));
export async function claimFlow(s) {
  if (!mayClaim(s)) return;
  const ok = await confirmBox({ title: `Claim ${s.name}?`, text: "You become its owner: from then on only signed changes count, and only people you give roles to can change channels, roles and settings. Messages without a signature (an old version of Hive) stop counting from then on.", ok: "Claim ownership",
    run: () => sendGov(s, { k: "claim" }), fb: { busy: "Claiming…", done: "Claimed", fail: "Not claimed" } });
  if (ok) toast(`You own ${s.name} now`);
}
// renderHead's hook: the claim banner, and the message box when I may not send
export function renderGovHead(s, c) {
  const b = $("claimBanner");
  if (b) b.hidden = !(s && s.ready && claimable(s) && isCreator(s) && !store.get("hive-claim-later-" + s.id));
  // protected server whose current key I don't have
  let pb = $("protBanner");
  if (!pb && b) { pb = mkEl("div", { id: "protBanner", class: "banner prot", hidden: true }); b.after(pb); }
  const st = s && s.ready && locked(s) ? (inRoster(s) ? "waiting" : "outside") : null;
  if (pb) {
    pb.hidden = !st;
    setIconText(pb, st === "waiting" ? "🔒 This server's key changed while your Hive couldn't get it. Someone in the server lets you back in automatically as soon as they're online."
      + (isOwner(s) && s.ks.o ? " If nobody does, you can reset the key: Server settings → Overview → Reset server key anyway." : "")
      : st ? "🔒 You don't have this protected server's key: you were removed, or you came in with an old link. Ask someone in it for an invite." : "");
  }
  const ta = $("text");
  const why = composerBlock(s, c);
  if (ta.disabled !== !!why) ta.disabled = !!why;
  if (why) ta.placeholder = why;
  composerExtras(s, c);
  lenCount("main"); // the limit depends on my roles in this channel
}
export const fmtUntilShort = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? fmtTime(new Date(ms)) : fmtEnd(ms));
export function myTimeout(s) { const t = s && s.g && s.g.secured && s.g.timeouts.get(s.me); return t && t.until > nowSrv() ? t : null; }
// why I can't post in channel c right now (the placeholder), or null
export function composerBlock(s, c) {
  if (s && c && s.dm) { const b = dmBlockNote(s); if (b) return b; } // a DM where one of us blocks the other
  if (!s || !c || !s.g || !s.g.secured) return null;
  if (locked(s)) return iconGlyph("lock") + "You don't have this server's current key";
  const to = myTimeout(s);
  if (to) {
    clearTimeout(composerBlock.timer); // unlocks by itself when it runs out
    composerBlock.timer = setTimeout(() => { if (cur() === s) renderHead(); }, Math.min(2 ** 31 - 1, to.until - nowSrv() + 300));
    return `You're timed out until ${fmtUntilShort(to.until)}`;
  }
  if (needsWelcome(s)) return "Accept the server rules to start chatting";
  if (!iCan(s, P.SEND, c.id)) return (chanOf(s.g, c.id) || {}).ann ? iconGlyph("megaphone") + "Only moderators can post in this announcement channel" : "You don't have permission to send messages in this channel";
  return null;
}
// slowmode: one message per N seconds per person in the channel (Manage messages / Manage channels
// are exempt). Kept by honest clients only: the composer counts down and won't send before.
export const fmtSlow = (sec) => (sec >= 3600 ? sec / 3600 + "h" : sec >= 60 ? sec / 60 + "m" : sec + "s");
const slowExempt = (s, chId) => slowExemptAt(s.g, s.me, chId); // (exempt roles too: channel features)
export const lastSent = new Map(); // channel id -> when I last sent there (this tab)
export function slowLeft(s, chId) {
  const sl = slowFor(s.g, s.me, chId, false);
  if (!sl) return 0;
  let last = lastSent.get(chId) || 0;
  const box = s.msgs.get(chId);
  if (box) for (let i = box.rows.length - 1; i >= 0; i--) { const m = box.rows[i]; if (m.s === s.me) { last = Math.max(last, m.local ? Date.parse(m.at) : Date.parse(m.at) - CLOCK.off); break; } }
  return Math.max(0, last + sl * 1000 - Date.now());
}
export function composerExtras(s, c) {
  voiceSync("main"); // the 🎤 button (voice messages)
  cbChips(); // "Preview on" (chat box settings)
  let el = $("slowInfo");
  if (!el) { el = mkEl("div", { id: "slowInfo", class: "slow-info", hidden: true }); $("composer").before(el); }
  clearInterval(composerExtras.timer);
  el.classList.remove("waiting");
  if (c && needsWelcome(s)) { // the rules first: a button here, and the screen opens by itself once per visit
    el.hidden = false; el.textContent = "";
    el.append(icon("rules"), " This server has rules. ", mkEl("button", { type: "button", class: "link-btn", text: "Read and accept them", onclick: () => openWelcome(s) }));
    if (!s.welcomeShown) { s.welcomeShown = true; setTimeout(() => { if (cur() === s && needsWelcome(s)) openWelcome(s); }, 50); }
    return;
  }
  rpOfferStep(s, c); // newcomers: Pick your roles, once (role picker)
  if (c && s && s.g && s.g.panic) { // (the panic button)
    const line = panicLine(s), txt = line.querySelector("span.panic-left");
    el.hidden = false; el.textContent = ""; el.append(line);
    const draw = () => {
      if (cur() !== s || !curChannel() || curChannel().id !== c.id || !line.isConnected) { clearInterval(composerExtras.timer); return; }
      const left = slowLeft(s, c.id);
      txt.textContent = left > 0 ? ` You can send again in ${fmtLeft(left)}.` : "";
      if (!left) clearInterval(composerExtras.timer);
    };
    draw();
    if (slowLeft(s, c.id)) composerExtras.timer = setInterval(draw, 1000);
    return;
  }
  const ch = c && s && s.g ? chanOf(s.g, c.id) : null;
  if (!ch || !ch.slow || !s.g.secured || isPostChan(s, c.id)) { el.hidden = true; return; } // (a forum has no message box here: its New post button counts down)
  const draw = () => {
    if (cur() !== s || !curChannel() || curChannel().id !== c.id) { clearInterval(composerExtras.timer); return; }
    const left = slowLeft(s, c.id);
    el.hidden = false;
    el.classList.toggle("waiting", left > 0);
    setIconText(el, slowExempt(s, c.id) ? `🐢 Slowmode ${fmtSlow(ch.slow)} · you're exempt`
      : left > 0 ? `🐢 Slowmode: you can send again in ${fmtLeft(left)}` : `🐢 Slowmode is on: one message every ${fmtSlow(ch.slow)}`);
    if (!left) clearInterval(composerExtras.timer);
  };
  draw();
  if (slowLeft(s, c.id)) composerExtras.timer = setInterval(draw, 1000);
}

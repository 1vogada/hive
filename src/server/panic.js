import { P } from "../shared/governance.js";
import { PANIC_SLOW, panicLinkNo } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { fmBtn, fmGroup, fmNote, fmPoints, fmProgress, fmTick } from "../kit/form.js";
import { whenText } from "../kit/when.js";
import { authAt, iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { openJoins, protSoon } from "../protected/invite-dialog.js";
import { quietError } from "./role-picker.js";
import { renderServerSettings, SD } from "./settings-dialog.js";
import { sendMany, sendManyIn } from "./send-many.js";
import { confirmBox } from "../ui/dialogs.js";
import { setOpenSrv } from "../settings/search.js";

// ---------- the panic button ----------
// For a raid: one click and nobody new gets in, every channel and thread has a slowmode and links are off, until it is
// lifted. {k:"server-setting", key:"panic", value:"on"|"off"} (Manage server, owned servers; the rules are in
// shared/gov-rules.js, the MCP server runs them too). Who sorts it out isn't held back (panicFree: the owner and
// everyone with a moderator permission).
// - Joins: no app lets a waiting request in (joinWhy), and a join in the settings log is refused. The requests wait;
//   lifting it asks what to do with them.
// - Slowmode: slowFor (channels/slowmode.js), the sender's countdown and every reader's app.
// - Links: refused when sending (panicCheck), and every reader's app drops a message that has one anyway (panicDrop,
//   judged by the state as of its row, so what was sent before stays).
// An older Hive ignores all this until it is reloaded.
export const mayPanic = (s) => !!s && !s.dm && !!s.g && s.g.secured && iCan(s, P.MANAGE_SERVER);
export function panicDrop(s, row, uid, chId, p) { return panicLinkNo(authAt(s, Number(row.id), Date.parse(row.created_at) || Date.now()), uid, chId, p); }
// why a message of mine doesn't go out now (it has a link), or ""
export const panicNo = (s, chId, payload) => (s && s.g && panicLinkNo(s.g, s.me, chId, payload) ? "The panic button is on: links and GIFs are off until a moderator lifts it" : "");
export function panicCheck(s, chId, payload) { const no = panicNo(s, chId, payload); if (no) throw quietError(no); }
function panicOn(s, btn = null) {
  return withFeedback(btn, () => sendGov(s, { k: "server-setting", key: "panic", value: "on" }), { busy: "Locking down…", done: btn ? "On" : "Panic button is on: no new members, slowmode and no links", fail: "Not turned on" });
}
// join requests that came in while it was on
const panicJoins = (s) => (s.g.panic && s.joinReqs ? openJoins(s).filter((r) => Date.parse(r.at) >= Date.parse(s.g.panic.at)) : []);
const panicWho = (s) => [...new Map(panicJoins(s).map((r) => [r.uid, r.n])).values()]; // their names, once each (someone may ask with two links)
async function panicOff(s, btn = null) {
  const wait = panicWho(s), n = wait.length;
  const lift = () => sendGov(s, { k: "server-setting", key: "panic", value: "off" });
  const fb = { busy: "Lifting…", done: btn && !n ? "Lifted" : "Lifted: the server works as before", fail: "Not lifted" };
  if (!n) { if (await withFeedback(btn, lift, fb)) protSoon(s, 0); return; }
  const deny = fmTick({ title: n === 1 ? "Turn them down" : `Turn all ${n} down`, desc: "Otherwise they get in the usual way.", on: true }), bar = fmProgress({ label: "Turning them down" });
  bar.hidden = true;
  await confirmBox({ title: "Lift the panic button?", ok: "Lift it", icon: "shield",
    text: `${n === 1 ? "One person" : n + " people"} asked to join while it was on: ${wait.slice(0, 5).join(", ")}${n > 5 ? ` and ${n - 5} more` : ""}.`,
    extra: () => [deny, bar],
    run: async () => {
      fb.fail = ""; // (sendManyIn has words of its own)
      // first, or the lift lets them in. Who asks while this goes on is turned down too
      for (let l; deny.input.checked && (l = panicJoins(s)).length;) if (!(await sendManyIn(bar, s, l, (r) => sendGov(s, { k: "join-deny", req: r.req, u: r.uid }), { say: "Turned down", fail: "Not lifted", left: "The panic button is still on" }))) return false;
      fb.fail = "Not lifted";
      // (the last of many: when the database wants a pause just then, it waits like the others did)
      const soon = (n, wait) => { if (wait > 1500) { bar.hidden = false; bar.set(1, "Only so many messages go out at a time: it is lifted in a few seconds"); } };
      if (await sendMany(s, [0], lift, { step: soon, gone: () => !bar.isConnected })) return true;
      toast("The panic button is still on");
      return false;
    }, fb });
  protSoon(s, 0);
}
menuAdd("server", "danger", { id: "panic", name: "Panic button", short: "Panic", icon: "shield", at: 50, make: ({ s }) => mayPanic(s) && (s.g.panic
  ? { label: "Lift the panic button", run: () => panicOff(s) }
  : { danger: true, hint: "No new members or links, slow messages", run: () => panicOn(s) }) });
// the line above the message box while it's on; the span is for the countdown
export function panicLine(s) {
  return mkEl("div", { class: "panic-line" }, icon("shield"),
    ` Panic button is on: nobody new gets in, one message every ${PANIC_SLOW} seconds, no links.`, mkEl("span", { class: "panic-left" }),
    mayPanic(s) && [" ", mkEl("button", { type: "button", class: "link-btn", text: "Lift it", onclick: () => panicOff(s) })]);
}
// --- Server settings → Panic button: how it is now and the button, then what it does
export function srvPanic(s, el) {
  const on = s.g.panic, n = panicWho(s).length;
  const btn = fmBtn({ label: on ? "Lift it" : "Press the panic button", primary: true, danger: !on, fbKey: "panic:" + s.id, fb: false, run: async (e, b) => {
    await (on ? panicOff(s, b) : panicOn(s, b));
    if (SD.s !== s || SD.tab !== "panic") return;
    renderServerSettings();
    if (!$("dlgConfirm")) $("dlgServer").querySelector(".pan-now button").focus({ preventScroll: true });
  } });
  el.append(...[
    mkEl("div", { class: "fm-card pan-now" + (on ? " on" : "") }, mkEl("span", { class: "pan-i" }, icon(on ? "alert" : "shield")),
      mkEl("div", { class: "pan-t", role: "status" }, mkEl("b", {}, on ? "The panic button is on" : "Everything is normal"), mkEl("span", {}, on ? `Since ${whenText(Date.parse(on.at))}, pressed by ${nameOf(s, on.by)}.${n ? ` ${n === 1 ? "One person" : `${n} people`} asked to join meanwhile.` : ""}` : "The button works at once, for everyone. Whoever may manage the server can lift it again.")), btn),
    !s.g.prot && fmNote({ tone: "warn", title: "This server isn't protected", text: "Someone with the invite link can still read along without joining.", act: { label: "Go to Protection", run: () => setOpenSrv(s, "overview", "Protection") } }),
    fmGroup({ title: on ? "While it is on" : "What it does" }, fmPoints([
      { icon: "user-x", title: "Nobody new gets in", text: "Requests to join wait. Whoever lifts it decides about them." },
      { icon: "slow", title: "Slow messages", text: `Everyone can send one message every ${PANIC_SLOW} seconds, in every channel and thread.` },
      { icon: "link", title: "No links and GIFs", text: "Not in polls, forwarded messages and edits either." },
      { icon: "shield", title: "Moderators go on as usual", text: "The owner and everyone who may manage messages, channels or the server, kick, ban or time out isn't held back." },
      { icon: "history", title: "Messages from before stay", text: "Nothing is deleted." }]))].filter(Boolean));
}

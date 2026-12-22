import { P } from "../shared/governance.js";
import { PANIC_SLOW, panicLinkNo } from "../shared/gov-rules.js";
import { withFeedback } from "../ui/feedback.js";
import { sendGov } from "../ui/save-bar.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { menuAdd } from "../kit/menu-parts.js";
import { authAt, iCan } from "./governance.js";
import { nameOf } from "./rekey.js";
import { openJoins, protSoon } from "../protected/invite-dialog.js";
import { quietError } from "./role-picker.js";
import { renderServerSettings, SD, srvCard } from "./settings-dialog.js";
import { confirmBox } from "../ui/dialogs.js";
import { fmtWhen } from "../chat/side-panels.js";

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
export function panicCheck(s, chId, payload) {
  if (s && s.g && panicLinkNo(s.g, s.me, chId, payload)) throw quietError("The panic button is on: links and GIFs are off until a moderator lifts it");
}
function panicOn(s, btn = null) {
  return withFeedback(btn, () => sendGov(s, { k: "server-setting", key: "panic", value: "on" }), { busy: "Locking down…", done: "Panic button is on: no new members, slowmode and no links", fail: "Not turned on" });
}
// join requests that came in while it was on
const panicJoins = (s) => (s.g.panic && s.joinReqs ? openJoins(s).filter((r) => Date.parse(r.at) >= Date.parse(s.g.panic.at)) : []);
async function panicOff(s, btn = null) {
  const wait = panicJoins(s);
  const lift = () => sendGov(s, { k: "server-setting", key: "panic", value: "off" });
  const fb = { busy: "Lifting…", done: "Lifted: the server works as before", fail: "Not lifted" };
  if (!wait.length) { if (await withFeedback(btn, lift, fb)) protSoon(s, 0); return; }
  let deny = null;
  await confirmBox({ title: "Lift the panic button?", ok: "Lift it",
    text: `${wait.length === 1 ? "One person" : wait.length + " people"} asked to join while it was on: ${wait.slice(0, 5).map((r) => r.n).join(", ")}${wait.length > 5 ? " and more" : ""}.`,
    extra: () => {
      deny = mkEl("input", { type: "checkbox", checked: true });
      return mkEl("label", { class: "check" }, deny, mkEl("span", { text: "Turn them down (otherwise they get in the usual way)" }));
    },
    run: async () => {
      if (deny.checked) for (const r of wait) await sendGov(s, { k: "join-deny", req: r.req, u: r.uid }); // first, or the lift lets them in
      await lift();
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
// --- Server settings → Panic button
export function srvPanic(s, el) {
  const on = s.g.panic, p = (text) => mkEl("p", { class: "muted", text });
  const btn = mkEl("button", { type: "button", class: on ? "primary" : "danger-fill", "data-fb": "panic", text: on ? "Lift the panic button" : "Press the panic button" });
  btn.onclick = async () => { if (on) await panicOff(s, btn); else await panicOn(s, btn); if (SD.s === s) renderServerSettings(); };
  el.append(srvCard(null,
    p(on ? `On since ${fmtWhen(on.at)}, pressed by ${nameOf(s, on.by)}.` : "For when the server is raided or spammed. One click, and until someone lifts it:"),
    mkEl("ul", { class: "us-list" },
      mkEl("li", { text: "Nobody new gets in. Requests to join wait." }),
      mkEl("li", { text: `Everyone can send one message every ${PANIC_SLOW} seconds.` }),
      mkEl("li", { text: "Links and GIFs are off." })),
    p("The owner and people with a moderator permission (manage messages, channels or the server, kick, ban or timeout) can go on as usual. Messages from before stay."),
    mkEl("div", { class: "row" }, btn)));
  if (!s.g.prot) el.append(srvCard("This server isn't protected", p("In a server without protection, someone with the invite link can read along without joining. Protect it (Overview → Protection) to really keep new people out.")));
}

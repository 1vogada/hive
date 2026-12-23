import { emojify } from "../ui/emoji-packs.js";
import { mkEl } from "../kit/el.js";
import { fmColor, fmLive, fmNote, fmPick, fmPreview, fmRow, fmSwitch } from "../kit/form.js";
import { roleColor } from "../server/governance.js";
import { normColor, rosterOf } from "./profiles.js";
import { PF_COLORS } from "./edit-profile.js";
import { prefs } from "../settings/prefs.js";

// ---------- name styles ----------
// Colors and an effect for your own name, everywhere people see it: messages, the member list, your card. A profile
// field like pronouns (Edit profile → Name style):
//   ns: {a: "#rrggbb", b: "#rrggbb" | null, fx: "" | "glow" | "shimmer"}   b: a second color, for a gradient
// It wins over the color of a role. extras.css makes a color lighter or darker where the theme needs it, so a
// name stays readable. Whoever doesn't want to see them: Settings → Messages → Name styles (prefs.chat.nstyle).
const NS_FX = [["", "None"], ["glow", "Glow"], ["shimmer", "Shimmer"]];
export function normNs(x) {
  if (!x || typeof x !== "object" || !normColor(x.a)) return null;
  return { a: normColor(x.a), b: normColor(x.b), fx: NS_FX.some(([v]) => v && v === x.fx) ? x.fx : "" };
}
const NS_PIC = /\p{Extended_Pictographic}/u; // an emoji would vanish in a gradient (the text is a cut-out): one color then
function nsApply(el, ns) {
  const grad = (ns.b || ns.fx === "shimmer") && !NS_PIC.test(el.textContent);
  el.classList.add("ns", ...(grad ? ["ns-grad"] : []), ...(ns.fx && (grad || ns.fx !== "shimmer") ? ["ns-" + ns.fx] : []));
  el.style.setProperty("--ns-a", ns.a);
  el.style.setProperty("--ns-b", ns.b || `color-mix(in oklab, ${ns.a} 40%, white)`);
}
// a name on screen: their own style, else their role's color
export function paintName(el, s, uid) {
  const r = rosterOf(s, uid), c = s && s.g && roleColor(s.g, uid);
  if (r && r.ns && prefs.chat.nstyle) nsApply(el, r.ns);
  else if (c) el.style.color = c;
}
export const paintNs = (el, ns) => { if (ns && prefs.chat.nstyle) nsApply(el, ns); };
// Edit profile's part for draft d: on or off, and while it is on the colours, the effect and how that looks in a chat
// (.named(): the name is another one now)
export function nsPart(d, draw) {
  let last = d.ns || { a: "#c99a1b", b: null, fx: "" };
  const sample = mkEl("div", { class: "ns-line" });
  const paint = () => { const n = mkEl("b", {}, d.name || "Your name"); paintNs(n, d.ns); sample.replaceChildren(n, mkEl("span", {}, "This is how your name looks in a chat")); emojify(sample); };
  const put = (x) => { d.ns = normNs(last = { ...last, ...x }); paint(); draw(); };
  const el = fmLive((again) => {
    const now = d.ns;
    paint();
    return fmSwitch({ title: "Name style", desc: "Colours and an effect for your name.", on: !!now, set: (on) => { d.ns = on ? normNs(last) : null; again(); draw(); }, sub: now && [
      fmColor({ title: "Colour", palette: PF_COLORS, value: now.a, live: (a) => put({ a }) }),
      fmColor({ title: "Second colour", desc: "Together they make a gradient.", palette: PF_COLORS, def: "None", value: now.b, live: (b) => put({ b }) }),
      fmRow({ title: "Effect", ctl: fmPick({ label: "Effect", look: "seg", options: NS_FX, value: now.fx, set: (fx) => { put({ fx }); } }) }),
      prefs.chat.nstyle ? fmPreview(sample) : fmNote({ text: "You turned name styles off (Settings → Messages), so you don't see them. Others do." })] });
  });
  el.named = paint;
  return el;
}

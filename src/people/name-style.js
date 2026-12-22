import { roleColor } from "../server/governance.js";
import { mkEl } from "../server/settings-dialog.js";
import { normColor, rosterOf } from "./profiles.js";
import { prefs } from "../settings/prefs.js";

// ---------- name styles ----------
// Colors and an effect for your own name, everywhere people see it: messages, the member list, your card. A profile
// field like pronouns (Edit profile → Name style):
//   ns: {a: "#rrggbb", b: "#rrggbb" | null, fx: "" | "glow" | "shimmer"}   b: a second color, for a gradient
// It wins over the color of a role. extras.css makes a color lighter or darker where the theme needs it, so a
// name stays readable. Whoever doesn't want to see them: Settings → Messages → Name styles (prefs.chat.nstyle).
const NS_FX = [["", "No effect"], ["glow", "Glow"], ["shimmer", "Shimmer"]];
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
// Edit profile's row for draft d
export function nsRow(d, draw) {
  const st = { on: !!d.ns, a: (d.ns && d.ns.a) || "#b7791f", b: (d.ns && d.ns.b) || "#c0398b", two: !!(d.ns && d.ns.b), fx: (d.ns && d.ns.fx) || "" };
  const set = () => { d.ns = st.on ? normNs({ a: st.a, b: st.two ? st.b : null, fx: st.fx }) : null; more.hidden = !st.on; b.hidden = !st.two; draw(); };
  const col = (k, label) => mkEl("input", { type: "color", value: st[k], "aria-label": label, oninput: (e) => { st[k] = e.target.value; set(); } });
  const box = (k, label) => mkEl("label", { class: "check" }, mkEl("input", { type: "checkbox", checked: st[k], onchange: (e) => { st[k] = e.target.checked; set(); } }), " " + label);
  const b = col("b", "Second name color"), fx = mkEl("select", { "aria-label": "Name effect", onchange: () => { st.fx = fx.value; set(); } }, NS_FX.map(([v, l]) => mkEl("option", { value: v, text: l, selected: v === st.fx })));
  const more = mkEl("div", { class: "row ns-more" }, col("a", "Name color"), box("two", "Second color"), b, fx);
  more.hidden = !st.on; b.hidden = !st.two;
  return mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Name style" }), box("on", "Give my name its own color"), more);
}

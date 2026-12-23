import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { fmBtn, fmFlip, fmGroup, fmMore, fmNote, fmPill, fmRow, fmSwitch } from "../kit/form.js";
import { lsList } from "../kit/list.js";
import { usGo, usIsOpen, usRefresh, usRenderSection } from "../settings/page.js";
import { PL, plGranted, plReg } from "./plugins.js";
import { plLoadBuiltin, plName } from "./pictures.js";
import { PL_OFF } from "./runtime.js";
import { plOvSetOff } from "./overlay.js";
import { plFace, plWords } from "./parts.js";
import { plPermsFlow, plRemove, plRestart, plSetOn } from "./install.js";
import { plPermManager } from "./permissions.js";
import {
  plApplyUpdate, plDevFlow, plFileFlow, plPending, plUpdateAll, plUpdateInfo, plUpdatesPart, plUrlFlow,
} from "./updates.js";
import { plServerable, splList } from "./server-plugins.js";
import { plAsleep, plPage, plTargetBy } from "./plugin-page.js";
import { splMineRow } from "./server-page.js";
import { plGallery } from "./gallery.js";

// ---- Settings → Plugins
// The plugins I have, one row each with its switch; a click opens its page (plugin-page.js, a page inside the page). Then
// the ones my servers have on, updates, and developer mode. New ones are found in Browse plugins (gallery.js).
const USP = { dev: false }; // (is the developer mode part unfolded?)
const uspAgain = () => usRenderSection({ keepScroll: true });
export function usPluginsTools() { return [fmBtn({ label: "Browse plugins", icon: "search", primary: true, run: () => { plGallery(); } })]; }
export function usPluginsSub(key) {
  const t = plTargetBy(key), rec = t && !t.sid && plReg().list[t.id], own = rec && rec.src !== "builtin", say = (t && t.man.description) || "";
  return t && { label: t.name, lead: own ? `${rec.src === "url" ? "From a link" : "From a file"}, not checked by Hive.${say && ` It says: “${say}”`}` : `${t.sid ? `On in ${t.s.name}. ` : ""}${say}`, pic: t.face };
}
export function usPlugins(el, key) {
  const t = key && plTargetBy(key), reg = plReg(), recs = Object.values(reg.list), pend = plPending().filter((u) => !u.down);
  if (t) return el.append(...plPage(t, uspAgain));
  const srv = S.order.flatMap((sid) => { const s = S.servers.get(sid); return splList(s).map((e) => ({ s, e })); });
  // (what isn't on this device yet: its name, icon and "is there an update" come with it)
  const missing = [...new Set([...recs.filter((r) => r.src === "builtin").map((r) => r.id), ...srv.map(({ e }) => e.id).filter(plServerable)])].filter((id) => !PL.built.has(id));
  if (missing.length) Promise.all(missing.map(plLoadBuiltin)).then(() => { if (usIsOpen()) usRefresh(); });
  return el.append(...[
    PL_OFF && fmNote({ tone: "warn", title: "Plugins are off for this visit", text: "Because of ?noplugins in the address. Nothing is lost." }),
    pend.length > 0 && fmNote({ icon: "refresh", title: pend.length === 1 ? "One update" : `${pend.length} updates`, text: pend.map((u) => `${u.b.man.name} ${u.to}`).join(", "), act: fmBtn({ label: pend.length === 1 ? "Update" : "Update all", small: true, primary: true, fbKey: "pl-src-user-all", fb: { busy: "Updating…", fail: "Not updated" }, run: plUpdateAll }) }),
    fmGroup({ title: "Your plugins", bare: true, foot: recs.length > 0 && "They work in every server and direct message, as far as you allow. They and what they save stay on this device." },
      lsList({ label: "Your plugins", cls: "pl-rows", rows: recs.map((rec) => [plName(rec.id), rec]).sort((a, b) => a[0].localeCompare(b[0])).map(([, rec]) => usPluginRow(rec)),
        empty: { icon: "puzzle", title: "No plugins yet", text: "A game, a translator, a small companion on the chat: pick one and it is on in a moment.", act: { label: "Browse plugins", icon: "search", primary: true, run: () => { plGallery(); } } } })),
    srv.length > 0 && fmGroup({ title: "From your servers", bare: true, foot: "A server's admins turned these on for everyone there. They run only while you have that server open, and only see that server." },
      lsList({ label: "Plugins from your servers", cls: "pl-rows", rows: srv.map(({ s, e }) => splMineRow(s, e, uspAgain, (k) => usGo("plugins", "", k), true)) })),
    fmGroup({}, fmRow({ icon: "shield", title: "Permissions", desc: "What each plugin may do and what it used lately, all in one list.", go: () => { plPermManager(); } })),
    recs.some((r) => r.src === "builtin") && plUpdatesPart("user"),
    fmMore({ label: "Developer mode", desc: "Plugins from a link or a file, and your own.", icon: "terminal", badge: reg.dev && fmPill("On", "warn"), open: USP.dev, toggle: (on) => { USP.dev = on; } },
      fmSwitch({ title: "Allow plugins from outside Hive", id: "plDev", desc: "Off by default: nobody checks their code.", more: "Hive still keeps them in the sandbox and asks you what each may do. But one that you let read your messages could try to pass them on.", on: reg.dev, set: (on) => plDevFlow(on) }),
      reg.dev && fmRow({ icon: "link", title: "Add one from a link…", desc: "A link to its manifest, on this site or cdn.jsdelivr.net (files from GitHub and npm).", go: () => { plUrlFlow(); } }),
      reg.dev && fmRow({ icon: "file", title: "Add one from a file…", desc: "A plugin bundle: one JSON file with the manifest and the code.", go: () => { plFileFlow(); } }),
      fmRow({ icon: "edit", title: "Write your own", desc: "PLUGINS.md in Hive's code says how, and what a plugin can never do." }))].filter(Boolean));
}
// one of mine: its icon, name, what it does, a switch, and the rest behind ⋯
function usPluginRow(rec) {
  const id = rec.id, t = plTargetBy(id), b = PL.built.get(id), up = plUpdateInfo(id), on = !!rec.on, r = PL.run.get(id), own = rec.src !== "builtin";
  const menu = () => [t && { label: "Permissions…", icon: "shield", run: () => plPermsFlow(id) },
    r && plGranted(r, "ui:overlay") && { label: "Show on the chat", icon: "eye", on: !rec.ovOff, set: (v) => { plOvSetOff(id, !v); } },
    on && { label: "Start it again", icon: "refresh", off: t && plAsleep(t) ? "It waits for developer mode" : "", run: () => { plRestart(id); toast(`${plName(id)} starts again`); } },
    up && !up.down && { label: `Update to ${up.to}${up.newPerms.length ? "…" : ""}`, icon: "download", run: () => { plApplyUpdate(id).catch((e) => toast(fbText(e, "Not updated"))); } }, "-",
    { label: "Remove…", icon: "trash", danger: true, run: () => { plRemove(id); } }].filter(Boolean);
  const base = { id, title: t ? t.name : plName(id), pic: plFace(id, own), menu, acts: [fmFlip({ id: "pl-on-" + id, on, label: `${t ? t.name : plName(id)} on`, set: (v) => plSetOn(id, v) })] };
  if (!t) return { ...base, sub: b && b.err ? `Couldn't be loaded: ${b.err}` : "Loading…" };
  const waits = t.man.permissions.some((p) => !(rec.seen || []).includes(p));
  return { ...base, page: id, run: () => usGo("plugins", "", id), sub: PL.stopped.has(id) && on ? `Stopped: ${PL.stopped.get(id)}` : on && plAsleep(t) ? "It waits for developer mode" : t.man.description || "",
    badges: [plWords(t.man.version, "pl-ver"), own && fmPill(rec.src === "url" ? "From a link" : "From a file", "warn"), PL.stopped.has(id) && on && fmPill("Stopped", "bad"), up && !up.down && fmPill(`Update ${up.to}`, "ok"), waits && fmPill("Asks for more", "warn")] };
}

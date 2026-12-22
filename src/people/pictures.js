import { enc } from "../shared/basics.js";
import { b64u, colorFor, hex, initials, rand, rangeFill, toast, unb64u } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { fmFacts, fmPill } from "../kit/form.js";
import { fmtDate, roleChip, uidTag } from "../server/settings-dialog.js";
import { badgeChip } from "../server/badges.js";
import { bdText, tzText } from "./local-time.js";
import { paintNs } from "./name-style.js";
import { decryptFile, encryptFile } from "../chat/files.js";
import { cfDialog } from "../settings/prefs.js";
import { customLine } from "../settings/status.js";

// --- encrypted pictures
export const imgJobs = new Map(), imgReady = new Map(); // "path|key" -> Promise<blob url> / the blob url once there
export const imgKey = (s, ref) => ref.p + "|" + (ref.k || (s ? s.id : ""));
function sniffType(b) { return b[0] === 0x89 ? "image/png" : b[0] === 0xff ? "image/jpeg" : b[0] === 0x47 ? "image/gif" : "image/webp"; }
const anyConn = (s) => (s && s.conn) || ([...S.servers.values()][0] || {}).conn || null;
export function imgUrl(s, ref) {
  const key = imgKey(s, ref);
  let job = imgJobs.get(key);
  if (!job && (!anyConn(s) || (!ref.k && !s))) return Promise.reject(new Error("no server yet")); // not cached: try again later
  if (!job) {
    job = (async () => {
      const conn = anyConn(s);
      if (!conn || (!ref.k && !s)) throw new Error("no server");
      const bytes = await conn.download(ref.p);
      const plain = ref.k
        ? new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(ref.iv), additionalData: enc.encode("file:" + ref.p) }, await crypto.subtle.importKey("raw", unb64u(ref.k), "AES-GCM", false, ["decrypt"]), bytes))
        : await decryptFile(s, ref.p, ref.iv, bytes); // a server icon/banner: the server key (of its version)
      const url = URL.createObjectURL(new Blob([plain], { type: sniffType(plain) }));
      imgReady.set(key, url);
      return url;
    })();
    job.catch(() => setTimeout(() => { if (imgJobs.get(key) === job) imgJobs.delete(key); }, 20000)); // try again later
    imgJobs.set(key, job);
  }
  return job;
}
// el: an avatar, banner or icon box. src: an image ref, or a blob: url (previews). Keeps the
// initials/color when there's nothing or it can't be loaded.
export function paintImg(el, s, src) {
  if (!src) return;
  // only the initials (text) and an older picture go; buttons inside (the card's ✕) stay
  const put = (u) => { for (const c of [...el.childNodes]) if (c.nodeType === 3 || c.tagName === "IMG") c.remove(); el.classList.add("has-img"); el.prepend(mkEl("img", { src: u, alt: "", draggable: "false" })); };
  if (typeof src === "string") return put(src);
  const ready = imgReady.get(imgKey(s, src));
  if (ready) return put(ready);
  imgUrl(s, src).then(put).catch(() => {});
}
// own: a random key for this one file (profile pictures), else the server's key (server icon/banner)
export async function uploadImage(s, bytes, own) {
  const conn = anyConn(s);
  if (!conn) throw new Error("Join a server first");
  let ref, data;
  if (own) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
    const p = hex(crypto.getRandomValues(new Uint8Array(32))) + "/" + rand(18);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("file:" + p) }, key, bytes));
    ref = { p, iv: b64u(iv), k: b64u(raw) };
  } else {
    const p = `${s.id}/${rand(18)}`;
    const r = await encryptFile(s, p, bytes);
    data = r.data; ref = { p, iv: r.iv };
  }
  try { await conn.upload(ref.p, data, "application/octet-stream"); }
  catch (e) { const m = String(e && (e.message || e.error) || e); throw new Error(/bucket/i.test(m) ? "Image uploads aren't set up yet: run setup-storage.sql in Supabase" : "Upload failed: " + m); }
  const url = URL.createObjectURL(new Blob([bytes], { type: sniffType(bytes) })); // shows right away, no download
  imgReady.set(imgKey(s, ref), url); imgJobs.set(imgKey(s, ref), Promise.resolve(url));
  return ref;
}

// --- cropping: pan (drag, arrow keys) and zoom (wheel, slider, +/-) inside a w:h frame, then w×h webp
export function cropImage(file, { w, h, round = false, title = "Crop the picture" }) {
  return new Promise((resolve) => {
    createImageBitmap(file).then((bmp) => {
      const dlg = cfDialog("dlgCrop");
      dlg.classList.add("crop-dlg");
      const VW = Math.max(200, Math.min(360, innerWidth - 72)), VH = Math.round(VW * h / w), dpr = Math.min(2, devicePixelRatio || 1);
      const cv = mkEl("canvas", { class: "crop-cv", width: Math.round(VW * dpr), height: Math.round(VH * dpr), tabindex: 0, "aria-label": "Picture: drag or use the arrow keys to move it, + and - to zoom" });
      cv.style.width = VW + "px"; cv.style.height = VH + "px";
      const base = Math.max(VW / bmp.width, VH / bmp.height);
      let zoom = 1, ox = (VW - bmp.width * base) / 2, oy = (VH - bmp.height * base) / 2;
      const sc = () => base * zoom;
      const draw = () => {
        ox = Math.min(0, Math.max(VW - bmp.width * sc(), ox)); oy = Math.min(0, Math.max(VH - bmp.height * sc(), oy));
        const c = cv.getContext("2d");
        c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, VW, VH);
        c.drawImage(bmp, ox, oy, bmp.width * sc(), bmp.height * sc());
      };
      const slider = mkEl("input", { type: "range", min: "1", max: "5", step: "0.01", value: "1", "aria-label": "Zoom" });
      const zoomTo = (z, cx = VW / 2, cy = VH / 2) => { z = Math.min(5, Math.max(1, z)); const k = z / zoom; ox = cx - (cx - ox) * k; oy = cy - (cy - oy) * k; zoom = z; slider.value = String(z); rangeFill(slider); draw(); };
      slider.oninput = () => zoomTo(Number(slider.value));
      let drag = null;
      cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, ox, oy }; };
      cv.onpointermove = (e) => { if (!drag) return; ox = drag.ox + e.clientX - drag.x; oy = drag.oy + e.clientY - drag.y; draw(); };
      cv.onpointerup = cv.onpointercancel = () => { drag = null; };
      cv.onwheel = (e) => { e.preventDefault(); zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.offsetX, e.offsetY); };
      cv.onkeydown = (e) => {
        const step = e.shiftKey ? 40 : 10, mv = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
        if (mv) { e.preventDefault(); ox += mv[0]; oy += mv[1]; draw(); }
        else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomTo(zoom * 1.1); }
        else if (e.key === "-") { e.preventDefault(); zoomTo(zoom / 1.1); }
      };
      let done = false;
      const finish = (v) => { if (done) return; done = true; bmp.close(); if (dlg.open) dlg.close(); resolve(v); };
      const ok = mkEl("button", { type: "button", class: "primary", text: "Apply", onclick: () => {
        const out = mkEl("canvas", { width: w, height: h }), f = w / VW;
        const c = out.getContext("2d");
        c.imageSmoothingQuality = "high";
        c.drawImage(bmp, ox * f, oy * f, bmp.width * sc() * f, bmp.height * sc() * f);
        out.toBlob((b) => finish(b), "image/webp", 0.86);
      } });
      dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
      dlg.append(mkEl("h3", { text: title }),
        mkEl("div", { class: "crop-frame" + (round ? " round" : "") }, cv),
        mkEl("label", { class: "crop-zoom" }, mkEl("span", { text: "Zoom" }), slider),
        mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => finish(null) }), ok));
      dlg.showModal();
      rangeFill(slider);
      draw();
      cv.focus();
    }).catch(() => { toast("That picture can't be read"); resolve(null); });
  });
}
export function pickImage() {
  return new Promise((resolve) => {
    const inp = mkEl("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" });
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}

// --- the profile card (the popup, and the live preview in Edit profile)
// info: {uid, name, nick: what they are called here in place of their name, here: their nickname in this server while mine for
// them is shown, pr, about, av, bn, ac, cs, st, tz, bd, ns, badges, roles: [role], ends, joined, owner, you, friend: "" or what
// stands between us, bot}; av/bn: ref or blob: url. The card has two parts: who it is (cardTop) and what there is to know (cardMore).
// The popup (profile-card.js) puts its buttons between them.
const CARD_ST = { online: "Online", idle: "Idle", dnd: "Do not disturb", invisible: "Invisible", offline: "Offline" };
// o.say(): for me: the bubble with my status is a button that changes it (and is there without one)
export function cardTop(s, info, o = {}) {
  const shown = info.nick || info.name || "someone", tint = info.ac || colorFor(info.uid || info.name || "?");
  const banner = mkEl("div", { class: "pc-banner" + (info.bn ? " has-banner" : ""), style: `--pc:${tint}` });
  paintImg(banner, s, info.bn);
  const st = CARD_ST[info.st] ? info.st : "", av = mkEl("div", { class: "avatar pc-av", text: initials(shown), role: "img", title: CARD_ST[st], "aria-label": [shown, CARD_ST[st]].filter(Boolean).join(", ") });
  av.style.background = colorFor(info.uid || info.name || "?");
  paintImg(av, s, info.av);
  if (st) av.dataset.st = st;
  const cs = info.cs, says = (cs || o.say) && mkEl(o.say ? "button" : "div", { type: o.say ? "button" : null, class: "pc-says" + (cs ? "" : " none"), title: cs ? [cs.e, cs.t].filter(Boolean).join(" ") : null, onclick: o.say || null },
    cs ? customLine(cs) : [icon("smile"), " Add a status"]);
  const nm = mkEl("span", { class: "pc-nm", text: shown });
  paintNs(nm, info.ns); // (name styles)
  const sub = [info.nick && info.name, info.here && `${info.here} here`, info.uid && uidTag(info.uid), info.pr].filter(Boolean);
  return [banner, mkEl("div", { class: "pc-head" }, av, says),
    mkEl("div", { class: "pc-names" },
      mkEl("h3", { class: "pc-name" }, nm, info.bot && mkEl("span", { class: "tag bot-tag", text: "BOT", title: info.bot }), // (AI modes)
        info.owner && mkEl("span", { class: "pc-crown", role: "img", ico: "crown", title: "Owner of this server", "aria-label": "Owner of this server" }), info.you && fmPill("you"), info.friend && fmPill(info.friend)),
      sub.length > 0 && mkEl("p", { class: "pc-sub" }, sub.flatMap((x, i) => [i ? " · " : null, mkEl("span", { class: info.uid && x === uidTag(info.uid) ? "uid" : null, text: x })])),
      info.badges && info.badges.length > 0 && mkEl("div", { class: "chips pc-badges" }, info.badges.map(badgeChip)))]; // (badges)
}
// o.facts: more lines like "Member since"; o.role: a button after the roles
const CARD_ROLES = 9; // (more than that are folded)
export function cardMore(s, info, o = {}) {
  const line = (title, ...kids) => mkEl("div", { class: "pc-line" }, mkEl("h4", { text: title }), ...kids);
  const roles = (info.roles || []).map((r) => roleChip(r, null, info.ends ? info.ends.get(r.id) : 0)), rest = roles.length > CARD_ROLES + 1 ? roles.slice(CARD_ROLES) : [];
  const all = rest.length > 0 && mkEl("button", { type: "button", class: "pc-rest", text: `+${rest.length} more`, onclick: () => { for (const x of rest) x.hidden = false; all.remove(); } });
  for (const x of rest) x.hidden = true;
  const [time, off] = info.tz ? tzText(info.tz).split(" · ") : []; // (local time and birthday)
  const facts = [
    time && { icon: "clock", label: "Local time", value: [time, off && mkEl("small", { text: off })] },
    info.bd && { icon: "party", label: "Birthday", value: bdText(info.bd, info.tz) },
    info.joined && { icon: "calendar", label: "Member since", value: fmtDate(info.joined) },
    ...(o.facts || [])].filter(Boolean);
  const rows = [info.about && line("About me", mkEl("div", { class: "pc-about", text: info.about })),
    (roles.length > 0 || o.role) && line("Roles", mkEl("div", { class: "chips" }, roles, all, o.role)), facts.length > 0 && fmFacts(facts)].filter(Boolean);
  return rows.length ? mkEl("div", { class: "fm-card pc-card" }, rows) : null;
}
export function profileCardEl(s, info) {
  const more = cardMore(s, info), card = mkEl("div", { class: "pcard" }, cardTop(s, info), more && mkEl("div", { class: "pc-body" }, more));
  emojify(card);
  return card;
}

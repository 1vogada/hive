import { clean, MAX_FILES } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { rand } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { canon } from "../core/identity.js";
import { emojify, oneEmoji } from "../ui/emoji-packs.js";
import { icon, setIconText } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { openMenu, redrawMenu } from "../kit/menu.js";
import { maxFile } from "../account/trusted.js";
import { iCan } from "../server/governance.js";
import { myMaxLen } from "../server/row-gate.js";
import { composerBlock, lastSent, slowLeft } from "../server/legacy-claim.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { chanIcon } from "./settings.js";
import { ckBeforeSend } from "./keys.js";
import { archLabel, chanGuideEl, threadArchived } from "./options.js";
import { dispName } from "../people/profiles.js";
import { loadOlder } from "../chat/incoming.js";
import { fileUrl, fmtSize, IMG_TYPES, isImage, snippet } from "../chat/files.js";
import { cleanedFile, uploadAttachments } from "../composer/attachments.js";
import { renderLog } from "../render/log.js";
import { sendEvent } from "../chat/actions.js";
import {
  canCloseThread, canRenameThread, curThread, fmtAgo, loadThread, THREAD_NAME_MAX, threadCount, threadLastAt, threadsIn,
} from "../threads/rules.js";
import { openThread, renderThread } from "../threads/panel.js";
import { isVideo, VIDEO_TYPES } from "../features/embeds.js";

// --- forum and media channels
// channel-settings {type: "text"|"forum"|"media"|"voice"|"stage", tags: [{id, n, e}], fsort: "latest"|"created"} (and
// {k:"channel", ..., type} at creation; older apps see a text channel). In a forum or media channel every
// post is a thread: its first message in the channel (the post's text and files), then
// {k:"thread", id, ref, name: title, tags: [tag ids]} on it. {k:"thread-tags", id, tags} changes a
// post's tags (whoever may rename it). The channel shows a list of posts (media: a gallery) instead of
// the message log. A media channel's messages need a picture or video: every Hive drops the others
// (judged by the channel's type as of the row).
export const CH_TYPES = { // hint: for the channel itself, line: beside the other types
  text: { icon: "#", label: "Text", line: "Messages, one below the other.", hint: "" },
  forum: { icon: "💬", label: "Forum", line: "Posts with a title and tags, each with its own replies.", hint: "Every post is a thread with a title and tags; the channel shows a list of posts." },
  media: { icon: "🖼", label: "Media", line: "Posts with a picture or a video, shown as a gallery.", hint: "Every post needs a picture or video; the channel shows them as a gallery, each with its own thread." },
  voice: { icon: "🔊", label: "Voice", line: "People join it to talk, with their camera or screen.", hint: "Join it to talk, with camera and screen sharing if you like. It has a text chat too." }, // (calls)
  stage: { icon: "🎤", label: "Stage", line: "A few people speak. Everyone else listens and can raise a hand.", hint: "A few people speak and everyone else listens. Listeners can raise a hand to be let up." },
};
Object.setPrototypeOf(CH_TYPES, null); // lookups with names from rows ("constructor", "__proto__") find nothing
const TAG_ID = /^[A-Za-z0-9_-]{1,16}$/;
const chanType = (s, chId) => { const c = s && s.g ? chanOf(s.g, chId) : null; return c && CH_TYPES[c.type] ? c.type : "text"; };
export const isPostChan = (s, chId) => { const t = chanType(s, chId); return t === "forum" || t === "media"; };
export const isVoiceChan = (s, chId) => ["voice", "stage"].includes(chanType(s, chId)); // (calls)
export const isStageChan = (s, chId) => chanType(s, chId) === "stage"; // (calls/stage.js)
// a channel's tags, or null when they're bad
export function normTags(list) {
  if (!Array.isArray(list) || list.length > 20) return null;
  const out = [], ids = new Set();
  for (const x of list) {
    if (!x || typeof x !== "object" || !TAG_ID.test(x.id || "") || ids.has(x.id)) return null;
    const n = clean(x.n, 24);
    if (!n) return null;
    ids.add(x.id);
    out.push({ id: x.id, n, e: x.e ? oneEmoji(x.e) : null });
  }
  return out;
}
export const postTags = (x) => (Array.isArray(x) ? [...new Set(x.filter((v) => typeof v === "string" && TAG_ID.test(v)))].slice(0, 5) : []);
const tagsOf = (s, chId) => (chanOf(s.g, chId) || {}).tags || [];
export function postTagChips(s, t) {
  const all = tagsOf(s, t.chId), box = mkEl("span", { class: "post-tags" });
  for (const id of t.tags || []) { const x = all.find((y) => y.id === id); if (x) box.append(mkEl("span", { class: "post-tag", text: (x.e ? x.e + " " : "") + x.n })); }
  return box;
}
const mediaOf = (m) => (m && !m.deleted ? (m.files || []).find((f) => isImage(f) || isVideo(f)) || null : null);
const PV = new Map(); // forum view per channel (this tab): {sort, tag}
export function renderPosts(s, c, log, box, top) {
  const type = chanType(s, c.id), cs = chanOf(s.g, c.id) || {}, tags = cs.tags || [];
  const v = PV.get(s.id + c.id) || { sort: cs.fsort || "latest", tag: null };
  PV.set(s.id + c.id, v);
  const may = !s.g.secured || iCan(s, P.SEND, c.id);
  const head = mkEl("div", { class: "intro post-intro" },
    mkEl("h2", { text: `${chanIcon(s, c)} ${c.name}` }),
    mkEl("p", { class: "muted", text: c.topic || CH_TYPES[type].hint }));
  const sort = mkEl("select", { "aria-label": "Sort posts", onchange: () => { v.sort = sort.value; renderLog({ keep: true }); } },
    mkEl("option", { value: "latest", text: "Latest activity" }), mkEl("option", { value: "created", text: "Newest posts" }));
  sort.value = v.sort;
  const bar = mkEl("div", { class: "post-bar" },
    mkEl("button", { type: "button", class: "primary", text: type === "media" ? "+ New media post" : "+ New post", disabled: !may || !!composerBlock(s, c), title: composerBlock(s, c) || "", onclick: () => newPostDialog(s, c) }),
    sort);
  const chips = mkEl("div", { class: "post-filter" });
  if (tags.length) {
    const chip = (id, label) => mkEl("button", { type: "button", class: "post-tag" + (v.tag === id ? " on" : ""), "aria-pressed": String(v.tag === id), text: label, onclick: () => { v.tag = v.tag === id ? null : id; renderLog({ keep: true }); } });
    chips.append(chip(null, "All"), ...tags.map((x) => chip(x.id, (x.e ? x.e + " " : "") + x.n)));
  }
  log.append(head, bar, chips);
  let posts = threadsIn(s, c.id).filter((t) => !v.tag || (t.tags || []).includes(v.tag));
  if (type === "media") posts = posts.filter((t) => mediaOf(box.byId.get(t.ref)));
  const when = (t) => (v.sort === "created" ? t.at : threadLastAt(t));
  posts.sort((a, b) => postRank(s, a) - postRank(s, b) || (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));
  const list = mkEl("div", { class: type === "media" ? "post-grid" : "post-list" });
  posts.forEach((t, i) => list.append(type === "media" ? mediaTile(s, t, box) : postCard(s, t, box, i < 40)));
  if (!posts.length) list.append(mkEl("p", { class: "muted post-empty", text: box.loaded ? (v.tag ? "No posts with that tag." : "No posts yet.") : "Loading…" }));
  log.append(list);
  if (box.more) log.append(mkEl("button", { type: "button", class: "older", text: "Load older posts", onclick: (e) => { e.target.disabled = true; loadOlder(s, c.id); } }));
  emojify(log);
  log.scrollTop = top || 0;
}
// archived and closed posts go below the open ones (see auto-archive)
const postRank = (s, t) => (t.closed || threadArchived(s, t) ? 1 : 0);
function postCard(s, t, box, load) {
  if (load && !t.box.loaded) loadThread(s, t); // for the count and the last activity
  const op = box.byId.get(t.ref), n = Math.max(0, threadCount(t));
  const arch = threadArchived(s, t);
  const card = mkEl("button", { type: "button", class: "post-card" + (t.unread ? " unread" : "") + (t.closed || arch ? " closed" : ""), onclick: () => openThread(s, t.id) },
    mkEl("div", { class: "post-title" }, mkEl("b", { text: t.name }), t.closed ? mkEl("span", { class: "muted small" }, " ", icon("lock"), " closed") : arch ? mkEl("span", { class: "muted small" }, " ", icon("archive"), " archived") : null),
    postTagChips(s, t),
    op && !op.deleted ? mkEl("div", { class: "post-snip", text: snippet(op, 180) }) : null,
    mkEl("div", { class: "post-meta muted small", text: [dispName(s, t.starter, t.starterN), t.box.loaded ? `${n}${t.box.more ? "+" : ""} repl${n === 1 ? "y" : "ies"}` : "", "active " + fmtAgo(threadLastAt(t)), t.unread ? `${t.unread} new` : ""].filter(Boolean).join(" · ") }));
  const img = mediaOf(op);
  if (img && isImage(img)) { const th = mkEl("img", { class: "post-thumb", alt: "" }); fileUrl(s, img).then((u) => { th.src = u; }).catch(() => th.remove()); card.prepend(th); }
  return card;
}
function mediaTile(s, t, box) {
  if (!t.box.loaded) loadThread(s, t);
  const op = box.byId.get(t.ref), f = mediaOf(op);
  const tile = mkEl("button", { type: "button", class: "media-tile" + (t.unread ? " unread" : ""), title: t.name, onclick: () => openThread(s, t.id) });
  if (isImage(f)) { const im = mkEl("img", { alt: t.name }); fileUrl(s, f).then((u) => { im.src = u; }).catch(() => {}); tile.append(im); }
  else tile.append(mkEl("div", { class: "media-video", text: "▶ " + f.name }));
  tile.append(mkEl("div", { class: "media-cap" }, mkEl("b", { text: t.name }), mkEl("small", { text: `${threadCount(t)} · ${fmtAgo(threadLastAt(t))}` })));
  return tile;
}
// New post: title, text, tags, files (media: at least one picture or video). The first message, then the thread on it.
function newPostDialog(s, c) {
  const type = chanType(s, c.id), tags = tagsOf(s, c.id), pick = new Set();
  const dlg = mkEl("dialog", { class: "post-dlg", "aria-label": "New post" });
  const title = mkEl("input", { maxLength: THREAD_NAME_MAX, placeholder: "Title", "aria-label": "Title" });
  const text = mkEl("textarea", { maxLength: myMaxLen(s, c.id), rows: 5, placeholder: type === "media" ? "Say something about it (optional)" : "What's it about?", "aria-label": "Text" });
  const file = mkEl("input", { type: "file", multiple: true, accept: type === "media" ? "image/*,video/*" : "", "aria-label": "Files" });
  const chips = mkEl("div", { class: "post-filter" }, tags.map((x) => {
    const b = mkEl("button", { type: "button", class: "post-tag", text: (x.e ? x.e + " " : "") + x.n, "aria-pressed": "false",
      onclick: () => { if (pick.has(x.id)) pick.delete(x.id); else if (pick.size < 5) pick.add(x.id); b.classList.toggle("on", pick.has(x.id)); b.setAttribute("aria-pressed", String(pick.has(x.id))); } });
    return b;
  }));
  const err = mkEl("p", { class: "warn-note", hidden: true });
  const go = mkEl("button", { type: "button", class: "primary", text: "Post", "data-fb": "post-new:" + rand(6) });
  const close = () => { dlg.close(); dlg.remove(); };
  go.onclick = async () => {
    const name = clean(title.value, THREAD_NAME_MAX), body = text.value.trim().slice(0, myMaxLen(s, c.id)), files = [...file.files];
    const fail = (t) => { err.hidden = false; err.textContent = t; };
    if (!name) return fail("Give the post a title.");
    if (type === "media" && !files.some((f) => IMG_TYPES.has(f.type) || VIDEO_TYPES.has(f.type))) return fail("A media post needs a picture or video.");
    if (files.some((f) => f.size > maxFile())) return fail(`Files can be ${fmtSize(maxFile())} at most.`);
    if (files.length && s.g.secured && !iCan(s, P.ATTACH, c.id)) return fail("You can't attach files in this channel.");
    const wait = slowLeft(s, c.id);
    if (wait) return fail(`Slowmode: you can post again in ${fmtLeft(wait)}.`);
    err.hidden = true;
    const id = rand(12);
    // busy on the button; "✓ Posted" only once the post's thread is there, else why not next to it
    const ok = await withFeedback(go, async () => {
      lastSent.set(c.id, Date.now());
      const list = [];
      for (const orig of files.slice(0, MAX_FILES)) {
        const f = await cleanedFile(orig); // no location in photos
        if (!f) throw quietError(`${orig.name || "a picture"} looks damaged, so its location can't be taken out`);
        const a = { file: f, name: clean(f.name, 120) || "file", type: f.type || "application/octet-stream", size: f.size, w: 0, h: 0 };
        if (IMG_TYPES.has(a.type)) { try { const bmp = await createImageBitmap(f); a.w = bmp.width; a.h = bmp.height; bmp.close(); } catch {} }
        list.push(a);
      }
      await ckBeforeSend(s, c.id);
      const f = list.length ? await uploadAttachments(s, c, list) : [];
      const row = await sendEvent(s, c.id, { k: "msg", t: body || (f.length ? "" : name), ...(f.length ? { f } : {}) });
      await sendEvent(s, c.id, { k: "thread", id, ref: String(row.id), name, ...(pick.size ? { tags: [...pick] } : {}) });
      if (!(s.thr && s.thr.byId.get(id))) throw quietError("you can't start posts here");
    }, { busy: "Posting…", done: "Posted", fail: "Not posted" });
    if (!ok) return;
    setTimeout(() => {
      close();
      if (s.thr && s.thr.byId.get(id) && !s.thr.byId.get(id).stub) openThread(s, id);
    }, 600);
  };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.append(mkEl("div", { class: "post-form" },
    mkEl("h3", { text: `New post in ${chanIcon(s, c)} ${c.name}` }),
    chanGuideEl(s, c),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: "Title" }), title),
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: type === "media" ? "Text (optional)" : "Text" }), text),
    tags.length ? mkEl("div", { class: "srv-field" }, mkEl("span", { text: "Tags (up to 5)" }), chips) : null,
    mkEl("label", { class: "srv-field" }, mkEl("span", { text: type === "media" ? "Pictures or videos" : "Files (optional)" }), file),
    err,
    mkEl("div", { class: "row end" }, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: close }), go)));
  document.body.append(dlg);
  emojify(dlg);
  dlg.showModal();
  title.focus();
}
// may I change this post's tags (whoever may rename it); its tags as tick boxes, for its menu and the 🏷 on top of it
export const taggable = (s, t) => isPostChan(s, t.chId) && tagsOf(s, t.chId).length > 0 && canRenameThread(s, t, s.me);
export const postTagsList = (s, t) => tagsOf(s, t.chId).map((x) => {
  const now = tagJobs.has(t) ? tagJobs.get(t).tags : new Set(t.tags || []), has = now.has(x.id);
  return { id: x.id, label: x.n, ...(x.e ? { pic: () => mkEl("span", { class: "mn-emo", text: x.e }) } : { icon: "tag" }), check: has, keep: true, off: !has && now.size >= 5 ? "A post can have 5 tags" : "", run: () => { tickTag(s, t, x.id, !has); } };
});
// each change sends the post's whole list, so a tick made while one is on its way waits for it, and shows as ticked meanwhile
const tagJobs = new Map(); // post → {tags: what it should have, again: ticked since the last one went out}
async function tickTag(s, t, id, on) {
  const busy = tagJobs.get(t), job = busy || { tags: new Set(t.tags || []), again: false };
  if (on) job.tags.add(id); else job.tags.delete(id);
  if (busy) { busy.again = true; return; }
  tagJobs.set(t, job);
  let ok = true;
  do {
    job.again = false;
    const want = [...job.tags];
    ok = await withFeedback(null, async () => {
      await sendEvent(s, t.chId, { k: "thread-tags", id: t.id, tags: want });
      if (canon([...(t.tags || [])].sort()) !== canon([...want].sort())) throw quietError("you can't change this post's tags");
    }, { done: "Tags saved", fail: "Tags not changed" });
  } while (ok && job.again);
  tagJobs.delete(t);
  redrawMenu();
  if (curThread() === t) renderThread({ keep: true });
}
// the thread panel: archived threads say so (and reopen); a forum post's 🏷 button changes its tags
// (whoever may rename it)
export function postThreadHead(s, t) {
  const arch = threadArchived(s, t), c = chanOf(s.g, t.chId) || {};
  const sp = $("tClosed").querySelector("span");
  if (sp) setIconText(sp, arch ? `🗄 Archived: no messages for ${archLabel(c.arch)}` : "🔒 This thread is closed");
  if (arch) { $("threadClosedTag").hidden = false; $("threadClosedTag").textContent = "archived"; $("tReopen").hidden = !canCloseThread(s, t, s.me); $("threadCloseBtn").hidden = true; }
  else $("threadClosedTag").textContent = "closed";
  emojify($("tClosed"));
  let b = $("threadTags");
  if (!b) { b = mkEl("button", { type: "button", id: "threadTags", class: "icon-btn", title: "Tags", "aria-label": "Change the tags" , ico: "tag" }); $("threadRename").after(b); }
  b.hidden = !taggable(s, t);
  b.onclick = () => openMenu(b, () => postTagsList(s, t), { kind: "tags", label: "Tags", align: "end", head: { title: "Tags", sub: "Up to 5", icon: "tag" } });
}

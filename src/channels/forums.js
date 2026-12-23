import { clean, MAX_FILES } from "../shared/basics.js";
import { P } from "../shared/governance.js";
import { chanOf } from "../shared/gov-rules.js";
import { $ } from "../core/constants.js";
import { isTouch, rand, toast } from "../core/helpers.js";
import { withFeedback } from "../ui/feedback.js";
import { fbText } from "../ui/save-bar.js";
import { canon } from "../core/identity.js";
import { emojify, oneEmoji } from "../ui/emoji-packs.js";
import { icon, setIconText } from "../ui/icons.js";
import { apart, mkEl } from "../kit/el.js";
import { redrawMenu } from "../kit/menu.js";
import { fmField, fmFiles, fmMore, fmNote, fmPreview, fmTicks } from "../kit/form.js";
import { lsEmpty, lsList, lsTabs, lsWait } from "../kit/list.js";
import { dialogBox } from "../kit/dialog.js";
import { maxFile } from "../account/trusted.js";
import { iCan } from "../server/governance.js";
import { myMaxLen, tooLongText } from "../server/row-gate.js";
import { composerBlock, lastSent, slowLeft } from "../server/legacy-claim.js";
import { needsWelcome } from "../server/welcome.js";
import { fmtLeft, quietError } from "../server/role-picker.js";
import { memberAvatar } from "../server/settings-dialog.js";
import { chanIcon } from "./settings.js";
import { CK_MISSING, ckBeforeSend, ckMissing } from "./keys.js";
import { archLabel, chSaid, guideRead, threadArchived } from "./options.js";
import { panicNo } from "../server/panic.js";
import { dispName } from "../people/profiles.js";
import { boxFor, loadOlder } from "../chat/incoming.js";
import { pushPing } from "../chat/push.js";
import { fileUrl, fmtSize, IMG_TYPES, isImage, snippet } from "../chat/files.js";
import { attachOf, uploadAttachments } from "../composer/attachments.js";
import { cur } from "../render/render.js";
import { renderLog } from "../render/log.js";
import { fillText } from "../render/highlight.js";
import { fmtTime } from "../render/message.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent } from "../chat/actions.js";
import {
  curThread, fmtAgo, loadThread, mayEditThread, THREAD_NAME_MAX, threadCount, threadLastAt, threadsIn,
} from "../threads/rules.js";
import { openThread, renderThread } from "../threads/panel.js";
import { prefs } from "../settings/prefs.js";
import { attachNo } from "../chat/extras.js";
import { draftCtx, stashDraft } from "../composer/drafts.js";
import { isVideo, VIDEO_TYPES } from "../features/embeds.js";
import { cemoMsg } from "../server/emoji.js";
import { canEditImage, openImageEditor } from "../composer/image-editor.js";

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
  const may = !s.g.secured || iCan(s, P.SEND, c.id), no = composerBlock(s, c) || (type === "media" && !npMayAttach(s, c) ? "You can't attach files here, and a media post needs one" : "");
  const head = mkEl("div", { class: "intro post-intro" },
    mkEl("h2", { text: `${chanIcon(s, c)} ${c.name}` }),
    mkEl("p", { class: "muted", text: c.topic || CH_TYPES[type].hint }));
  const again = (what) => { renderLog({ keep: true }); const b = log.querySelector(what); if (b) b.focus({ preventScroll: true }); }; // (drawn again: the keyboard stays where it was)
  const sort = lsTabs({ look: "seg", label: "Sort posts", on: v.sort, tabs: [{ id: "latest", label: "Latest activity" }, { id: "created", label: "Newest posts" }], set: (id) => { v.sort = id; again(".post-bar .ls-tab.on"); } });
  const d = npDraft(s, c); // (going: its window was closed while it is on its way)
  const bar = mkEl("div", { class: "post-bar" },
    mkEl("button", { type: "button", id: "newPost", class: "primary", ico: npAny(d) ? "edit" : "plus", text: d.going ? "Posting…" : npAny(d) ? "Finish your post" : type === "media" ? "New media post" : "New post", disabled: !may || !!no || !!d.going, title: no, onclick: () => newPostDialog(s, c) }),
    sort);
  const chips = mkEl("div", { class: "post-filter" });
  if (tags.length) {
    const chip = (id, label) => mkEl("button", { type: "button", class: "post-tag" + (v.tag === id ? " on" : ""), "aria-pressed": String(v.tag === id), "data-tag": id || "", text: label, onclick: () => { v.tag = v.tag === id ? null : id; again(`.post-filter [data-tag="${id || ""}"]`); } });
    chips.append(chip(null, "All"), ...tags.map((x) => chip(x.id, (x.e ? x.e + " " : "") + x.n)));
  }
  log.append(head, bar, chips);
  let posts = threadsIn(s, c.id).filter((t) => !v.tag || (t.tags || []).includes(v.tag));
  if (type === "media") posts = posts.filter((t) => mediaOf(box.byId.get(t.ref)));
  const when = (t) => (v.sort === "created" ? t.at : threadLastAt(t));
  posts.sort((a, b) => postRank(s, a) - postRank(s, b) || (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));
  const list = mkEl("div", { class: type === "media" ? "post-grid" : "post-list" });
  posts.forEach((t, i) => list.append(type === "media" ? mediaTile(s, t, box) : postCard(s, t, box, i < 40)));
  log.append(posts.length ? list : !box.loaded ? lsWait(3) : v.tag ? lsEmpty({ icon: "tag", title: "No posts with that tag", act: { label: "Show all", run: () => { v.tag = null; again('.post-filter [data-tag=""]'); } } })
    : ckMissing(s, c.id) ? lsEmpty({ icon: "lock", title: "Waiting for this channel's key", text: CK_MISSING })
    : lsEmpty({ icon: type === "media" ? "image" : "chat", title: "No posts yet", text: !may || no ? "What people post here shows in this place." : type === "media" ? "Post a picture or a video, and it hangs here for everyone." : "Start the first one: a title, and what it is about." }));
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
    mkEl("div", { class: "post-meta muted small" }, apart([dispName(s, t.starter, t.starterN), t.box.loaded ? `${n}${t.box.more ? "+" : ""} repl${n === 1 ? "y" : "ies"}` : "", "active " + fmtAgo(threadLastAt(t)), t.unread ? `${t.unread} new` : ""].filter(Boolean).join(" · "))));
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
// ---- a new post: title, text, tags, files (media: at least one picture or video). The first message, then the thread on it.
// Nothing written gets lost: the words are the channel's own unsent text (composer/drafts.js, in the message box that is
// hidden here; the title is its first line), so they outlive a reload. Its tags and files last as long as this tab.
const NP_KEPT = new Map(); // server + channel → {title, text, tags: Set, files: [attachments]}
const npBox = (s, c) => (draftCtx.main === s.id + "-" + c.id ? $("text") : null);
const npAny = (d) => !!(d && (d.title.trim() || d.text.trim() || d.files.length));
function npDraft(s, c) {
  const kept = NP_KEPT.get(s.id + c.id);
  if (kept) return kept;
  const box = npBox(s, c), t = box ? box.value : "", cut = t.indexOf("\n"), first = cut < 0 ? t : t.slice(0, cut), fits = first.length <= THREAD_NAME_MAX;
  return { title: fits ? first : "", text: fits ? (cut < 0 ? "" : t.slice(cut + 1)) : t, tags: new Set(), files: [] };
}
function npKeep(s, c, d) {
  const box = npBox(s, c), any = npAny(d);
  if (any) NP_KEPT.set(s.id + c.id, d); else NP_KEPT.delete(s.id + c.id);
  if (!box) return;
  box.value = any && prefs.chat.drafts ? d.title + "\n" + d.text : "";
  stashDraft("main");
}
const npFree = (a) => { for (const u of [a.url, a.see]) if (u) URL.revokeObjectURL(u); };
function npForget(s, c, d) {
  for (const a of d.files) npFree(a);
  Object.assign(d, { title: "", text: "", tags: new Set(), files: [], up: null, half: null });
  npKeep(s, c, d);
}
const npSeen = (a) => IMG_TYPES.has(a.type) || VIDEO_TYPES.has(a.type); // what a media channel shows
const npThumb = (a) => (a.url ? mkEl("img", { src: a.url, alt: "" }) : a.see ? mkEl("video", { src: a.see, preload: "metadata", muted: true }) : null);
// why I can't post here now, or ""
const npWhy = (s, c, half = false) => { const no = composerBlock(s, c), wait = no || half ? 0 : slowLeft(s, c.id); return no ? no.replace(/^[^\p{L}]+/u, "") : wait ? `Slowmode: you can post again in ${fmtLeft(wait)}` : ""; };
const npMayAttach = (s, c) => !s.g.secured || iCan(s, P.ATTACH, c.id);

// A post is its files, its first message and the thread on it. When the internet goes away in between, the draft keeps what is
// done (up, half) and the next try goes on from there: nothing goes out twice, and slowmode doesn't count it again. What was
// changed since goes out as it is now
const npUp = (x) => canon(x.files.map((a) => [a.no, a.url || ""])), npFirst = (x) => x.body || (x.files.length ? "" : x.name), npKey = (x) => canon([npFirst(x), npUp(x)]);
function npHalf(s, c, d, x) { // its first message, when that is out already and still there
  const h = d.half, box = h && h.key === npKey(x) && s.msgs.get(c.id), m = box && box.byId.get(h.ref);
  return m && !m.deleted ? h : null;
}
async function npSend(s, c, d, x) {
  let h = npHalf(s, c, d, x);
  if (!h) {
    const no = (x.files.length ? attachNo(s, c.id) : "") || panicNo(s, c.id, { t: npFirst(x) }); // (the rest is asked while the window is open: npWhy)
    if (no) throw quietError(no);
    await ckBeforeSend(s, c.id);
    if (x.files.length && !(d.up && d.up.key === npUp(x))) d.up = { key: npUp(x), f: await uploadAttachments(s, c, x.files) };
    const row = await sendEvent(s, c.id, { k: "msg", t: npFirst(x), ...(x.files.length ? { f: d.up.f } : {}) });
    if (!boxFor(s, c.id).byId.has(String(row.id))) throw quietError("something changed here while it was on its way. Try again"); // (every app leaves it out: no post without its message)
    lastSent.set(c.id, Date.now()); // (slowmode: a post that didn't go out doesn't count)
    h = d.half = { key: npKey(x), ref: String(row.id), id: rand(12) };
  }
  await sendEvent(s, c.id, { k: "thread", id: h.id, ref: h.ref, name: x.name, ...(x.tags.length ? { tags: x.tags } : {}) });
  if (!(s.thr && s.thr.byId.get(h.id))) throw quietError("you can't start posts here");
  pushPing(s, c.id, null, { k: "msg", t: npFirst(x) }); // (for whoever has Hive closed)
  return { id: h.id }; // (words alone would stand on the button: kit/dialog.js)
}
// how it will look when someone opens it, in this device's own message style. Nothing is loaded for it: the files are here
function npLook(s, c, { name, body, tags, files }) {
  const words = mkEl("div", { class: "text" }), t = body || (files.length ? "" : name), pics = files.filter((a) => a.url), rest = files.filter((a) => !a.url);
  const msg = mkEl("div", { class: "body" }, mkEl("div", { class: "meta" }, mkEl("span", { class: "who", text: dispName(s, s.me) }), mkEl("span", { class: "time", text: fmtTime(new Date()) })), t ? words : null,
    files.length ? mkEl("div", { class: "files" },
      pics.map((a) => { const k = a.w ? Math.min(1, 400 / a.w, 300 / a.h) : 1; return mkEl("span", { class: "img ready", style: a.w ? `width:${Math.max(40, Math.round(a.w * k))}px;aspect-ratio:${a.w} / ${a.h}` : null }, npThumb(a)); }),
      rest.map((a) => mkEl("span", { class: "file" }, mkEl("span", { class: "file-ico" }, icon(a.see ? "play" : "file")), mkEl("span", { class: "file-txt" }, mkEl("b", { text: a.name }), mkEl("small", { text: fmtSize(a.size) }))))) : null);
  if (t) { fillText(words, t, { gt: prefs.chat.gt, md: prefs.chat.md }); cemoMsg(s, msg, { t }); }
  return fmPreview(mkEl("div", { class: "np-look" }, mkEl("h4", { class: name ? "" : "none", text: name || "No title yet" }), postTagChips(s, { chId: c.id, tags }),
    mkEl("div", { class: "log" }, mkEl("div", { class: "msg first mine" }, mkEl("div", { class: "gutter" }, memberAvatar(dispName(s, s.me), s.me, "avatar", s)), msg))));
}

function newPostDialog(s, c) {
  const media = chanType(s, c.id) === "media", all = tagsOf(s, c.id), max = myMaxLen(s, c.id), mayAttach = npMayAttach(s, c), guide = (chanOf(s.g, c.id) || {}).guide || "";
  const d = npDraft(s, c), had = npAny(d);
  let look = false, gone = false, saveT = 0, adding = Promise.resolve(), coming = 0, sending = null;
  const keep = () => { clearTimeout(saveT); npKeep(s, c, d); }, typed = () => { clearTimeout(saveT); saveT = setTimeout(keep, 300); };
  const now = () => ({ name: clean(d.title, THREAD_NAME_MAX), body: d.text.trim(), tags: all.filter((x) => d.tags.has(x.id)).map((x) => x.id), files: d.files });
  const why = () => npWhy(s, c, npHalf(s, c, d, now()));

  const title = fmField({ label: "Title", value: d.title, max: THREAD_NAME_MAX, placeholder: media ? "What is it?" : "What is it about?", enter: "next", input: (v) => { d.title = v; typed(); } });
  title.input.onkeydown = (e) => { if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.isComposing) { e.preventDefault(); text.input.focus(); } }; // (a title alone isn't sent by a slip)
  const text = fmField({ label: "Text", cls: media ? "np-text" : "np-text long", optional: media, value: d.text, rows: media ? 3 : 7, max, over: true, emoji: true, placeholder: media ? "Say something about it" : "", check: (v) => (v.trim().length > max ? tooLongText(s, max) : ""), input: (v) => { d.text = v; typed(); } });
  const tagPick = all.length > 0 && fmTicks({ title: all.length > 5 ? "Tags, up to 5" : "Tags", look: "chips", on: d.tags, options: all.map((x) => ({ value: x.id, label: (x.e ? x.e + " " : "") + x.n })),
    set: (id, on) => { if (on && d.tags.size >= 5) { w.say("A post can have 5 tags. Take one away first.", "note"); return false; } if (on) d.tags.add(id); else d.tags.delete(id); w.say(""); keep(); } });

  // ---- its files: dropped, pasted or chosen; the first picture is what a media channel shows
  const list = mkEl("div", { class: "np-files" });
  const focusRow = (no, what) => { const b = list.querySelector(`[data-id="${CSS.escape(no)}"] ${what}`); if (b) b.focus({ preventScroll: true }); };
  const drawFiles = () => {
    const cover = media ? d.files.find(npSeen) : null, many = d.files.length > 1;
    list.replaceChildren(...[(d.files.length > 0 || coming > 0) && lsList({ label: "Files", sort: many && ((ids) => { const g = document.activeElement.closest("[data-id]"); d.files.sort((x, y) => ids.indexOf(x.no) - ids.indexOf(y.no)); keep(); drawFiles(); if (g) focusRow(g.dataset.id, ".ls-grip"); }),
      rows: [...d.files.map((a) => ({ id: a.no, grip: many, pic: npThumb(a), icon: "file", title: a.name, sub: [fmtSize(a.size), a.w ? `${a.w} × ${a.h}` : ""].filter(Boolean).join(" · "), badges: [a === cover && many && "Cover"],
        acts: [canEditImage(a) && { icon: "edit", label: "Crop, draw or blur", name: "Edit", run: () => edit(a) }, { icon: "x", label: "Take it out", name: "Take out", run: () => { npFree(a); d.files.splice(d.files.indexOf(a), 1); keep(); drawFiles(); (list.querySelector("button") || zone).focus(); } }] })),
        ...Array.from({ length: coming }, () => lsWait(1))] })].filter(Boolean));
    zone.hidden = d.files.length + coming >= MAX_FILES;
    zone.classList.toggle("big", media && !d.files.length && !coming);
  };
  const add = (l) => {
    if (!mayAttach) return w.say("You can't attach files in this channel.");
    if (look) see(false);
    w.say("");
    const free = MAX_FILES - d.files.length - coming, take = l.slice(0, Math.max(0, free)), why = l.length > take.length ? [`A post can have ${MAX_FILES} files`] : [];
    coming += take.length; drawFiles();
    adding = adding.then(async () => {
      for (const f of take) {
        const a = await attachOf(f);
        coming--;
        if (a.why) why.push(a.why); else if (gone && !NP_KEPT.has(s.id + c.id)) npFree(a); else { a.no = rand(6); if (VIDEO_TYPES.has(a.type)) a.see = URL.createObjectURL(a.file); d.files.push(a); }
      }
      if (gone) return;
      keep(); drawFiles();
      if (why.length) w.say(why.join("\n"));
    });
  };
  // (the message box's picture editor changes the attachment, then draws the tray it was given)
  const edit = (a) => { const tray = mkEl("div", {}); new MutationObserver((_, me) => { me.disconnect(); drawFiles(); focusRow(a.no, ".ls-act"); }).observe(tray, { childList: true }); openImageEditor(a, tray, d.files); };
  const zone = fmFiles({ label: media ? "Add pictures or videos" : "Add files", icon: media ? "image" : "attach", many: true, accept: media ? "image/*,video/*" : null, add, hint: `${isTouch ? "" : "You can also drop or paste them. "}${fmtSize(maxFile()).replace(".0 ", " ")} each at most.` });

  const files = mayAttach && mkEl("div", { class: "np-part" }, list, zone);
  const rules = guide && fmMore({ label: "Guidelines of this channel", icon: "rules", open: !had && !guideRead(c.id, guide) }, chSaid(guide, "np-guide"));
  const again = had && fmNote({ icon: "history", text: "You started this earlier. It isn't posted yet.", act: { label: "Start over…", run: () => { confirmBox({ title: "Throw this post away?", text: "What you wrote here, its tags and its files are gone then.", ok: "Throw away", icon: "trash", danger: true }).then((yes) => { if (yes) { npForget(s, c, d); w.close("again"); newPostDialog(s, c); } }); } } });
  const form = media ? [again, rules, files, title, text, tagPick] : [again, rules, title, text, tagPick, files];

  const post = async (name) => {
    await adding;
    if (gone) return false; // (closed while its files were still being read)
    if (media && !d.files.some(npSeen)) { w.say("A media post needs a picture or a video."); zone.focus(); return false; }
    sending = npSend(s, c, d, { ...now(), name });
    try { return await sending; } finally { sending = null; }
  };
  const acts = () => [{ label: look ? "Back to writing" : "Preview", icon: look ? "edit" : "eye", id: "npLook", left: true, keep: true, run: () => see(!look) },
    { label: "Post", primary: true, off: why(), fb: { busy: "Posting…", done: "Posted", fail: "Not posted" }, run: () => {
      const name = now().name, no = why();
      if (!name) { if (look) see(false); title.err("Give the post a title."); title.input.focus(); return false; }
      if (d.text.trim().length > max && look) see(false);
      if (!text.ok()) return false;
      if (no) { w.say(no + "."); return false; }
      return post(name);
    } }];
  const see = (on) => { look = on; w.set({ body: on ? npLook(s, c, now()) : form, acts: acts() }); (w.el.querySelector(on ? "#npLook" : "textarea") || w.el).focus({ preventScroll: true }); };
  const w = dialogBox({ id: "dlgNewPost", title: media ? "New media post" : "New post", sub: "In #" + c.name, icon: media ? "image" : "edit", size: "lg", body: form, acts: acts(), focus: had ? "none" : title.input,
    guard: () => (prefs.chat.drafts || sending || !npAny(d) ? "" : "What you wrote isn't posted."), // (unsent text is kept: nothing to ask)
    onclose: (v) => {
      gone = true; clearInterval(clock); clearTimeout(saveT);
      if (v === "again") return;
      const draw = () => { if (cur() === s && s.current === c.id) renderLog({ keep: true }); }, forget = () => { npForget(s, c, d); draw(); }, open = (id) => { const t = s.thr && s.thr.byId.get(id); if (t && !t.stub) openThread(s, id); };
      if (v && v.id) { forget(); return open(v.id); }
      if (!sending && !prefs.chat.drafts) return forget();
      d.going = !!sending; // (it goes on without the window)
      npKeep(s, c, d); draw();
      if (sending) sending.finally(() => { d.going = false; }).then(({ id }) => { forget(); toast("Posted", { action: "Open", ms: 6000, run: () => open(id) }); },
        (e) => { draw(); toast(fbText(e, "Not posted").replace(/\.?$/, ".") + " What you wrote is still there.", { action: "Open it", ms: 10000, run: () => newPostDialog(s, c) }); });
      else if (npAny(d)) toast("Kept as a draft", { action: "Throw away", ms: 6000, run: forget });
    } });
  zone.from(w.el);
  drawFiles();
  if (had && !isTouch) { const i = d.title.trim() ? text.input : title.input; i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); }
  // slowmode, or a timeout, may run out while someone writes: the button counts down and comes back by itself
  let was = why();
  const clock = setInterval(() => {
    const no = why(), b = w.el.querySelector("#dlgNewPostOk");
    if (sending || !b || (!no && !was)) return;
    if (!no) w.say("");
    w.ready(!no, no); was = no;
    if (b.getAttribute("aria-busy") !== "true") b.textContent = no && slowLeft(s, c.id) && !composerBlock(s, c) ? `Post in ${fmtLeft(slowLeft(s, c.id))}` : "Post";
  }, 500);
  if (was && composerBlock(s, c)) w.say(was + ".", "note");
}
// may I change this post's tags (whoever may rename it); its tags as tick boxes, for its menu and the 🏷 on top of it
export const taggable = (s, t) => isPostChan(s, t.chId) && tagsOf(s, t.chId).length > 0 && mayEditThread(s, t);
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
// the thread panel: archived threads say so (and reopen). no: why I can't write in it (chat/extras.js postNo), said where the
// message box was
export function postThreadHead(s, t, no) {
  const arch = threadArchived(s, t), c = chanOf(s.g, t.chId) || {};
  const sp = $("tClosed").querySelector("span");
  if (sp) setIconText(sp, arch ? `🗄 Archived: no messages for ${archLabel(c.arch)}` : t.closed || !no ? "🔒 This thread is closed" : "🔒 " + no);
  $("tRules").hidden = arch || t.closed || !needsWelcome(s);
  if (arch) { $("threadClosedTag").hidden = false; $("threadClosedTag").textContent = "archived"; $("tReopen").hidden = !mayEditThread(s, t); }
  else $("threadClosedTag").textContent = "closed";
  emojify($("tClosed"));
}

import { GIF_HOST } from "../shared/messages.js";
import { $ } from "../core/constants.js";
import { isTouch, store, toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { mkEl } from "../kit/el.js";
import { placeFloat } from "../kit/float.js";
import { menuAsSheet, openPop } from "../kit/menu.js";
import { fmNote } from "../kit/form.js";
import { lsEmpty, lsFind, lsKeys, lsTabs } from "../kit/list.js";
import { account } from "../account/accounts.js";
import { accountDialog } from "../account/server-list.js";
import { GIF_NAMES, gifFavs, gifProviders, gifSearch, toggleGifFav } from "./gifs.js";
import { boxFor } from "../chat/incoming.js";
import { setCompose } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { curThread } from "../threads/rules.js";
import { sendThreadGif } from "../threads/sending.js";
import { sendCheck } from "../settings/chatbox.js";
import { cbAnchor } from "../composer/drawer.js";
import { postTarget } from "../chat/extras.js";

// ---------- the GIF picker ----------
// openGifs(o): GIFs from KLIPY and GIPHY and my favourites, in a pop-up by the GIF button, a sheet on a phone (kit/menu.js
// openPop). A click sends one, its star keeps it. Where they come from: gifs.js.
//   thread  it goes to the open thread (else to the open chat)
//   q       what to look for at once (/gif cat)      favs  starts with my favourites
// Keys: letters search, wherever the focus is. ↓ goes from the search box into the GIFs, the arrows from one to the next, Enter
// sends it, Tab goes on to its star. On a computer its left and top edge can be dragged, and its corner: the size is kept.
const GIF_WORDS = ["hello", "yes", "no", "thanks", "lol", "wow", "sad", "love", "party", "good night"]; // to click, before anything is typed
const GIF_COL = 140, GIF_GAP = 6, GIF_W = 300, GIF_H = 260; // px: a column at least; between two; the pop-up at least
const GIF_LONG = 12e3, GIF_SOON = 900; // ms: longer than that is no answer; how long the quicker one waits for the other
let gifNow = null; // the open one: {thread, close(), stars()}
// threadOnly: only when it is the thread's (that thread was closed)
export function closeGifs(threadOnly = false) { if (gifNow && (!threadOnly || gifNow.thread)) gifNow.close(); }
export function gifsStarred() { if (gifNow) gifNow.stars(); } // the account's favourites came in, or someone signed in or out

export function openGifs({ thread = false, q = "", favs = false } = {}) {
  const th = thread ? curThread() : null, ta = $(th ? "tText" : "text"), own = cbAnchor($(th ? "tGifBtn" : "gifBtn"));
  const btn = own && own.getClientRects().length ? own : { getBoundingClientRect: () => ta.getBoundingClientRect() }; // (no GIF button there: by the text box)
  const phone = menuAsSheet(), sources = gifProviders(), off = store.json("hive-gif-off", []), on = new Set(sources.filter((p) => !(Array.isArray(off) && off.includes(p))));
  const size = { w: +store.get("hive-gif-width") || 0, h: +store.get("hive-gif-height") || 0 };
  let lv = null, mine = favs, st = null, at = null; // mine: my favourites are open; st: the list on screen; at: the GIF Tab stops at

  // ---- its parts, top to bottom
  let typeT = 0;
  const find = lsFind({ label: "Search GIFs", value: q, input: () => { clearTimeout(typeT); typeT = setTimeout(look, !find.input.value.trim() ? 0 : mine ? 60 : 350); } });
  const look = () => { clearTimeout(typeT); if (!st || st.q !== find.input.value.trim()) start(); };
  const tabs = lsTabs({ label: "GIFs", tabs: [{ id: "all", label: "GIFs" }, { id: "favs", label: "Favourites", icon: "star" }], on: mine ? "favs" : "all", set: (id) => { if (mine === (id === "favs")) return; mine = !mine; start(); } });
  const tab = (id) => { tabs.pick(id); mine = id === "favs"; start(); };
  const words = mkEl("div", { class: "fm-ready gf-words", role: "group", "aria-label": "Ready searches" }, GIF_WORDS.map((w) => mkEl("button", { type: "button", onclick: () => { find.input.value = w; find.input.oninput(); look(); if (!isTouch) toFind(); } }, w)));
  words.onwheel = (e) => { if (!e.deltaX && words.scrollWidth > words.clientWidth) { e.preventDefault(); words.scrollLeft += e.deltaY; } };
  lsKeys(words);
  const note = mkEl("div", { class: "gf-note" }), cols = mkEl("div", { class: "gf-cols", role: "group", "aria-label": "GIFs" }), tail = mkEl("div", { class: "gf-tail" }), body = mkEl("div", { class: "gf-body" }, words, note, cols, tail);
  const nameEl = mkEl("span", { class: "gf-name", "aria-hidden": "true" }), by = mkEl("div", { class: "gf-by" }), live = mkEl("span", { class: "fm-heard", role: "status" });
  const el = mkEl("div", { class: "gf", tabindex: "-1" }, mkEl("div", { class: "gf-top" }, find), tabs, body, mkEl("div", { class: "gf-foot" }, nameEl, by), live, !phone && ["x", "y", "x y"].map((axis) => grip(axis)));

  // ---- the list: columns, each GIF goes into the shortest one (their heights are known), so what the sources take turns with
  // still reads from left to right. A new search is a new list: answers for the one before are dropped
  const start = () => kept(startOver);
  // what had the focus may be drawn again. The search box has it then; on a phone the picker itself, or the keyboard came up
  function kept(draw) {
    const was = el.contains(document.activeElement);
    draw();
    if (was && !el.contains(document.activeElement)) { if (isTouch) el.focus({ preventScroll: true }); else toFind(); }
  }
  function startOver() {
    clearTimeout(typeT);
    if (st) st.stop.abort();
    const had = mine && st && st.mine ? st.items.length : 0, was = body.scrollTop;
    st = { q: find.input.value.trim(), mine, items: [], rest: [], cols: [], high: [], seen: new Set(), busy: false, stop: new AbortController(), feeds: mine ? [] : sources.filter((p) => on.has(p)).map((p) => ({ p, page: 0, more: true, busy: false, err: null, got: [] })) };
    at = null; nameEl.textContent = "";
    find.hidden = !mine && !sources.length; find.input.placeholder = mine ? "Search your favourites" : "Search GIFs"; find.input.setAttribute("aria-label", find.input.placeholder);
    words.hidden = mine || !on.size || !!st.q;
    note.replaceChildren(); layout(); paintBy();
    if (mine) showMine(had); else if (!sources.length) say(noKey()); else if (!on.size) say(chickens()); else more();
    if (body.scrollTop !== (had ? was : 0)) body.scrollTop = had ? was : 0;
  }
  const say = (...x) => { tail.replaceChildren(...x.filter(Boolean)); };
  const wide = () => (el.isConnected ? body.clientWidth : phone ? innerWidth : (size.w || 420) - 12) - (phone ? 24 : 16);
  function layout() {
    const n = Math.max(2, Math.floor((wide() + GIF_GAP) / (GIF_COL + GIF_GAP)));
    if (!st || n === st.cols.length) return;
    const a = cols.contains(document.activeElement) ? document.activeElement : null;
    st.cols = Array.from({ length: n }, () => mkEl("div", { class: "gf-col" })); st.high = st.cols.map(() => 0);
    st.items.forEach(place);
    cols.replaceChildren(...st.cols);
    if (a) a.focus({ preventScroll: true });
  }
  const place = (it) => { const i = st.high.reduce((b, h, k) => (h < st.high[b] - 0.05 ? k : b), 0); st.high[i] += it.tall + 0.05; it.col = i; st.cols[i].append(it.el); };
  function add(list) {
    for (const g of list) { const it = tile(g); st.items.push(it); place(it); }
    if (!at && st.items.length) stopAt(st.items[0]);
  }
  function tile(g) {
    const ok = g.w > 0 && g.h > 0, name = String(g.title || "").trim() || "GIF";
    const img = mkEl("img", { src: g.preview || g.url, alt: "", loading: "lazy", draggable: "false", referrerpolicy: "no-referrer", style: `aspect-ratio:${ok ? `${g.w} / ${g.h}` : "1"}` });
    const pick = mkEl("button", { type: "button", class: "gf-pick", tabindex: "-1", title: name, "aria-label": name, onclick: () => { lv.close(); sendGif(g.url, th); } }, img);
    const star = mkEl("button", { type: "button", class: "gf-star", tabindex: "-1", "aria-label": "Favourite" }); // (beside the other button, not in it: a click on it sends nothing)
    const it = { g, name, tall: ok ? g.h / g.w : 1, col: 0, pick, star, el: mkEl("div", { class: "gf-tile" }, pick, star), wait: false, paint: () => { const yes = gifFavs.has(g.url); star.replaceChildren(icon(yes ? "star-fill" : "star")); star.classList.toggle("on", yes); star.setAttribute("aria-pressed", String(yes)); star.title = yes ? "Remove from favourites" : "Add to favourites"; } };
    img.onerror = () => { img.remove(); pick.append(mkEl("span", { style: img.getAttribute("style") }, name)); }; // (its name instead of a broken picture)
    star.onclick = () => starred(it);
    it.el._it = it; it.paint();
    return it;
  }
  const starred = async (it) => {
    if (!account.token) { const back = { thread, q: find.input.value.trim(), favs: mine }; lv.close(); if ((await toggleGifFav(it.g)) !== null) openGifs(back); return; } // (the window to sign in comes first)
    if (it.wait) return;
    it.wait = true;
    try { const yes = await toggleGifFav(it.g); it.paint(); if (yes !== null) live.textContent = yes ? "Added to your favourites" : "Removed from your favourites"; } finally { it.wait = false; }
  };
  // the next page of every source that has one, taking turns: KLIPY, GIPHY, KLIPY, GIPHY... One that is slow comes in later
  async function more() {
    const s = st, want = s.feeds.filter((f) => f.more && !f.busy);
    if (s.busy || !want.length) return;
    s.busy = true;
    let soon = null;
    const enough = new Promise((r) => { soon = () => setTimeout(r, GIF_SOON); });
    const jobs = want.map(async (f) => {
      const c = new AbortController(), end = () => c.abort(), t = setTimeout(end, GIF_LONG);
      s.stop.signal.addEventListener("abort", end);
      f.busy = true; f.err = null;
      try { const r = await gifSearch(f.p, s.q, f.page, c.signal); f.page++; f.more = r.more; f.got = r.list; soon(); } catch (e) { f.more = false; f.err = e; if (!s.stop.signal.aborted) console.error(e); }
      clearTimeout(t); f.busy = false;
      if (f.late) { f.late = false; if (s === st) found(); }
    });
    ends();
    await Promise.race([Promise.all(jobs), enough]);
    s.busy = false;
    for (const f of want) f.late = f.busy;
    if (s === st) found();
  }
  function found() {
    // (with what is not on the page yet: the slower source's come in among them)
    const lists = [st.rest, ...st.feeds.map((f) => { const l = f.got.filter((g) => !st.seen.has(g.url) && st.seen.add(g.url)); f.got = []; return l; })], all = [], first = !st.items.length;
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) all.push(l[i]);
    st.rest = all; inView(); ends();
    if (first && !st.feeds.some((f) => f.busy)) live.textContent = st.items.length ? `${st.items.length + st.rest.length} GIFs` : "No GIFs found";
    soon();
  }
  // what stands under the GIFs, or in their place
  const ends = () => kept(drawEnds);
  function drawEnds() {
    const bad = st.feeds.filter((f) => f.err), busy = st.busy || st.feeds.some((f) => f.busy), names = (l) => l.map((f) => GIF_NAMES[f.p]).join(" and "), again = (small) => ({ label: "Try again", small, run: () => { for (const f of bad) f.more = true; more(); } });
    const offline = navigator.onLine === false, many = bad.some((f) => f.err.status === 429), key = bad.some((f) => [401, 403].includes(f.err.status));
    const why = offline ? "You're offline." : many ? "Too many searches for now. Try again in a minute." : key ? `${names(bad)} turned down this Hive's key (config.js).` : `${names(bad)} didn't answer.`;
    if (!st.items.length) {
      if (busy) return say(waiting());
      if (bad.length === st.feeds.length) return say(lsEmpty({ icon: "alert", title: "The GIFs didn't load", text: why, act: again(false) }));
      return say(lsEmpty({ icon: "search", title: st.q ? `No GIFs for “${st.q.slice(0, 40)}”` : "No GIFs right now", text: bad.length ? why : "Try another word, or fewer of them.", act: [st.q && { label: "See what's popular", run: () => { find.input.value = ""; find.input.oninput(); start(); } }, bad.length > 0 && again(false)] }));
    }
    note.replaceChildren(...(bad.length && bad.every((f) => !f.page) && bad.length < st.feeds.length ? [fmNote({ text: why, act: again(true) })] : []));
    if (!busy && bad.some((f) => f.page) && !st.feeds.some((f) => f.more)) return say(lsEmpty({ small: true, text: "The next ones didn't load. " + why, act: again(true) }));
    return say(busy && mkEl("p", { class: "gf-more", role: "status" }, "Loading more…"));
  }
  // what is found waits in st.rest until it is near. First come as many as fill the view, so that the picker is there sooner
  function inView() { const w = (wide() + GIF_GAP) / st.cols.length, h = phone ? innerHeight * 0.7 : size.h || 480; while (st.rest.length && Math.min(...st.high) * w < h) add([st.rest.shift()]); }
  const soon = () => { requestAnimationFrame(() => setTimeout(fillUp)); };
  // the next ones, while the end is near (the first page may not even fill it)
  function fillUp() {
    if (!st || !el.isConnected || body.scrollTop + body.clientHeight < body.scrollHeight - 600) return;
    if (st.rest.length) { add(st.rest.splice(0, 20)); fillUp(); } else more();
  }
  const waiting = () => mkEl("div", { class: "gf-cols gf-wait", role: "status", "aria-label": "Loading GIFs" }, st.cols.map((_, i) => mkEl("div", { class: "gf-col" }, [0, 1, 2, 3].map((k) => mkEl("i", { style: `aspect-ratio:${[1.6, 1, 1.3, 0.8, 1.8][(i * 2 + k) % 5]}` })))));
  const noKey = () => lsEmpty({ icon: "image", title: "GIF search isn't set up here", text: "It needs a free key from KLIPY or GIPHY in config.js. You can still paste a GIF's link from klipy.com or giphy.com: it shows up as a GIF.", act: { label: "My favourites", run: () => tab("favs") } });
  const chickens = () => {
    const box = lsEmpty({ title: "Nobody here but us chickens!", text: `${sources.map((p) => GIF_NAMES[p]).join(" and ")} ${sources.length > 1 ? "are both" : "is"} turned off.`, act: sources.map((p) => ({ label: `Turn on ${GIF_NAMES[p]}`, run: () => turn(p) })) }), pic = mkEl("div", { class: "gf-hens", "aria-hidden": "true" }, "🐔🐔🐔");
    emojify(pic); box.prepend(pic);
    return box;
  };

  // ---- my favourites, newest first. One whose star was taken off stays until the list is drawn again
  function showMine(had) {
    if (!account.token) return say(lsEmpty({ icon: "star", title: "Keep the GIFs you like", text: "Sign in, and your favourites are there on all your devices.", act: { label: "Sign in or create an account", primary: true, run: async () => { lv.close(); if (await accountDialog("signin", { reason: "Sign in to save favourites on all your devices." })) openGifs({ thread, favs: true }); } } }));
    if (!gifFavs.loaded && gifFavs.failed) return say(lsEmpty({ icon: "alert", title: "Your favourites didn't load", text: navigator.onLine === false ? "You're offline." : "Hive's server didn't answer.", act: { label: "Try again", run: () => { gifFavs.failed = false; start(); } } }));
    if (!gifFavs.loaded) { gifFavs.load(); return say(waiting()); }
    const has = st.q.toLowerCase().split(/\s+/).filter(Boolean), list = gifFavs.list().sort((a, c) => (c.at || 0) - (a.at || 0)).filter((f) => has.every((w) => String(f.title || "").toLowerCase().includes(w)));
    st.rest = list.slice(had); add(list.slice(0, had)); inView(); paintBy(list); // (drawn again: as many as before, so that it can stay where it was scrolled to)
    if (st.q) live.textContent = list.length ? `${list.length} favourites` : "No favourites found";
    if (list.length) return say();
    if (st.q) return say(lsEmpty({ icon: "search", title: `No favourite for “${st.q.slice(0, 40)}”`, text: "Only their names are searched.", act: sources.length > 0 && { label: "Look in all GIFs", run: () => tab("all") } }));
    return say(lsEmpty({ icon: "star", title: "No favourites yet", text: isTouch ? "Tap the star on a GIF to keep it here. In the chat, hold a GIF and choose Add GIF to favourites." : "Click the star on a GIF to keep it here. In the chat, right-click a GIF and choose Add GIF to favourites.", act: sources.length > 0 && { label: "Look at GIFs", run: () => tab("all") } }));
  }

  // ---- the bottom: the name of the one under the mouse or the keys, and who they come from: each source can be left out there
  const turn = (p) => { if (!on.delete(p)) on.add(p); store.set("hive-gif-off", JSON.stringify(sources.filter((x) => !on.has(x)))); start(); };
  function paintBy(list = []) {
    const a = by.contains(document.activeElement) ? document.activeElement.dataset.p : "", from = [...new Set(list.map((f) => GIF_NAMES[f.provider]).filter(Boolean))].sort();
    if (mine) by.replaceChildren(...(from.length ? ["Powered by " + from.join(" + ")] : []));
    else by.replaceChildren(...(on.size ? [mkEl("span", {}, "Powered by")] : []), ...sources.map((p) => mkEl("button", { type: "button", class: "gf-src", "data-p": p, "aria-pressed": String(on.has(p)), "aria-label": `GIFs from ${GIF_NAMES[p]}`, title: on.has(p) ? `Leave out GIFs from ${GIF_NAMES[p]}` : `Show GIFs from ${GIF_NAMES[p]}`, onclick: () => turn(p) }, icon(on.has(p) ? "check" : "plus"), GIF_NAMES[p])));
    const b = a && by.querySelector(`[data-p="${a}"]`);
    if (b) b.focus({ preventScroll: true });
  }

  // ---- the keys, the mouse
  const toFind = () => { const i = find.input; i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length); };
  function stopAt(it, focus = false) {
    if (at) at.pick.tabIndex = at.star.tabIndex = -1;
    at = it; it.pick.tabIndex = it.star.tabIndex = 0;
    if (focus) { it.pick.focus({ preventScroll: true }); it.el.scrollIntoView({ block: "nearest" }); }
  }
  const itOf = (node) => { const t = node && node.closest && node.closest(".gf-tile"); return t ? t._it : null; };
  const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
  const near = (col, y) => itOf([...col.children].sort((a, b) => Math.abs(mid(a) - y) - Math.abs(mid(b) - y))[0]);
  const next = (it, k) => {
    const col = st.cols[it.col], side = st.cols[it.col + (k === "ArrowRight" ? 1 : -1)];
    if (k === "ArrowDown") return itOf(it.el.nextElementSibling); if (k === "ArrowUp") return itOf(it.el.previousElementSibling);
    if (k === "Home") return st.items[0]; if (k === "End") { add(st.rest.splice(0)); return st.items[st.items.length - 1]; }
    if (k.startsWith("Page")) return near(col, mid(it.el) + (k === "PageDown" ? 1 : -1) * Math.max(100, body.clientHeight - 60));
    return side && side.children.length ? near(side, mid(it.el)) : null;
  };
  el.addEventListener("keydown", (e) => {
    const a = document.activeElement, k = e.key, it = itOf(a), own = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || k === "Escape" || k === "Tab") return;
    if (a === find.input) {
      if (k === "Enter") { own(); if (!e.repeat) { look(); if (phone) a.blur(); } } else if ((k === "ArrowDown" || k === "PageDown") && at) { own(); stopAt(at, true); }
      return;
    }
    if (it && /^(Arrow|Page|Home$|End$)/.test(k)) { own(); const to = next(it, k); if (to) stopAt(to, true); else if (k === "ArrowUp") toFind(); return; }
    if (it && k === "Enter" && e.repeat) return own(); // (still held from the search box)
    if (k === "ArrowDown" && at && !it) { own(); return stopAt(at, true); }
    if (k === "Backspace" || (k.length === 1 && k !== " ")) toFind(); // (the letter lands in it)
  });
  body.addEventListener("focusin", (e) => { const it = itOf(e.target); if (it) { if (it !== at) stopAt(it); nameEl.textContent = it.name; } });
  body.addEventListener("pointerover", (e) => { const it = e.pointerType === "mouse" && itOf(e.target); if (it) nameEl.textContent = it.name; });
  body.addEventListener("scroll", fillUp, { passive: true });

  // ---- its size: an edge or the corner is dragged. A double click on one forgets it
  function paintSize() { for (const [k, v] of [["--gf-w", size.w], ["--gf-h", size.h]]) if (v) lv.el.style.setProperty(k, v + "px"); else lv.el.style.removeProperty(k); }
  function grip(axis) {
    const g = mkEl("div", { class: "gf-grip " + axis, "aria-hidden": "true", title: "Drag to change the size" }), of = (x) => axis.includes(x);
    const put = () => { paintSize(); placeFloat(lv.el, btn, AT); };
    const keep = () => { if (of("x")) store.set("hive-gif-width", String(size.w)); if (of("y")) store.set("hive-gif-height", String(size.h)); };
    g.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      const r = lv.el.getBoundingClientRect(), b = btn.getBoundingClientRect(), into = (v, a, z) => Math.round(Math.max(a, Math.min(v, z)));
      g.setPointerCapture(e.pointerId);
      const move = (m) => { if (of("x")) size.w = into(r.width + e.clientX - m.clientX, GIF_W, r.right - 8); if (of("y")) size.h = into(r.height + e.clientY - m.clientY, GIF_H, b.top - 14); put(); };
      const up = () => { g.onpointermove = g.onpointerup = g.onpointercancel = null; keep(); };
      g.onpointermove = move; g.onpointerup = g.onpointercancel = up;
    };
    g.ondblclick = () => { if (of("x")) { size.w = 0; store.del("hive-gif-width"); } if (of("y")) { size.h = 0; store.del("hive-gif-height"); } put(); };
    return g;
  }

  // ---- open
  const AT = { side: "top", align: "end" }, see = window.ResizeObserver && new ResizeObserver(() => { layout(); soon(); });
  start();
  lv = openPop(btn, (x) => { lv = x; paintSize(); return el; }, { ...AT, cls: "gf-pop", kind: "gifs", label: "GIFs", fill: true, stay: true, back: ta, focus: () => (isTouch ? el : find.hidden ? tabs.querySelector(".on") : find.input),
    onclose: () => { clearTimeout(typeT); st.stop.abort(); if (see) see.disconnect(); gifNow = null; } });
  lv.el.id = "gifPanel";
  gifNow = { thread: !!th, close: () => lv.close(), stars: () => { if (mine) start(); else for (const it of st.items) it.paint(); } };
  if (see) see.observe(body); else soon();
  gifFavs.load(); // (some may have been added on another device)
}
async function sendGif(url, th) {
  if (th) { const t = curThread(); if (t && t.id === th.id) await sendThreadGif(url); else toast("That thread is closed, so the GIF wasn't sent"); return; }
  const chat = GIF_HOST.test(url) && postTarget("main"); // (says why, where I may not write)
  if (!chat || !(await ensureName())) return;
  try {
    const { s } = chat, payload = { k: "msg", t: url }, chId = s.current;
    if (S.compose && S.compose.mode === "reply") payload.re = S.compose.id;
    await sendCheck(s, "main", { payload, box: boxFor(s, chId), chId, gif: true }); // (chat box settings)
    chat.post(payload);
    setCompose(null);
  } catch (e) { if (e.keep) return; if (!e.quiet) console.error(e); toast(fbText(e, "GIF not sent")); }
}

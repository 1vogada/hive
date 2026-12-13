import { enc } from "../shared/basics.js";
import { $, cfg } from "../core/constants.js";
import { rand, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "../ui/emoji-packs.js";
import { icon } from "../ui/icons.js";
import { account, accountRpc } from "../account/accounts.js";
import { accountDialog, serverSync } from "../account/server-list.js";
import { boxFor } from "../chat/incoming.js";
import { cur } from "../render/render.js";
import { setCompose } from "../chat/actions.js";
import { ensureName } from "../chat/flows.js";
import { curThread } from "../threads/rules.js";
import { sendThreadGif } from "../threads/sending.js";
import { sendOptimistic } from "../chat/delivery.js";
import { sendCheck } from "../settings/chatbox.js";
import { motion } from "../ui/motion.js";

// ---------- GIFs (KLIPY / Giphy) ----------
// Searching needs API keys in config.js. Pasting a KLIPY, Giphy or (old) Tenor GIF link works without keys.
export const GIF_HOST = /^https:\/\/(static\.klipy\.com|media\d?\.tenor\.com|media\d?\.giphy\.com|i\.giphy\.com)\/[^\s]+$/i;
const gifProviders = () => [cfg.klipyKey && "klipy", cfg.giphyKey && "giphy"].filter(Boolean);
const GIF_NAMES = { klipy: "KLIPY", giphy: "GIPHY" };
function klipyCustomer() {
  let id = store.get("hive-klipy-id");
  if (!id) { id = rand(12); store.set("hive-klipy-id", id); }
  return id;
}
// page counts from 0; returns { list, more } where more = the provider has another page
const GIF_PAGE = 30;
async function gifSearch(provider, q, page = 0) {
  if (provider === "klipy") {
    const u = new URL(`https://api.klipy.com/api/v1/${encodeURIComponent(cfg.klipyKey)}/gifs/${q ? "search" : "trending"}`);
    u.search = new URLSearchParams({ page: String(page + 1), per_page: String(GIF_PAGE), customer_id: klipyCustomer(), content_filter: "medium", format_filter: "gif", ...(q ? { q } : {}) });
    const j = await (await fetch(u)).json();
    const raw = Array.isArray(j.data) ? j.data : (j.data && j.data.data) || [];
    const hasNext = j.data && !Array.isArray(j.data) ? j.data.has_next : j.has_next;
    const list = raw.map((g) => {
      const f = g.file || {};
      const big = (f.md || f.hd || f.sm || {}).gif, small = (f.sm || f.xs || f.md || {}).gif;
      const pv = small || big || {};
      return { url: big && big.url, preview: pv.url, w: pv.width, h: pv.height, title: g.title || "", provider: "klipy" };
    }).filter((g) => g.url && GIF_HOST.test(g.url));
    return { list, more: raw.length > 0 && (hasNext === undefined ? raw.length >= GIF_PAGE : !!hasNext) };
  }
  const offset = page * GIF_PAGE;
  const u = new URL(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`);
  u.search = new URLSearchParams({ api_key: cfg.giphyKey, limit: String(GIF_PAGE), offset: String(offset), rating: "pg-13", ...(q ? { q } : {}) });
  const j = await (await fetch(u)).json();
  const raw = j.data || [];
  const total = j.pagination && j.pagination.total_count;
  // GIPHY refuses offsets past 4999
  const more = raw.length > 0 && offset + raw.length < Math.min(total == null ? Infinity : total, 4999);
  const list = raw.map((g) => ({ url: g.images?.downsized?.url || g.images?.original?.url, preview: g.images?.fixed_width?.url, w: +g.images?.fixed_width?.width, h: +g.images?.fixed_width?.height, title: g.title || "", provider: "giphy" })).filter((g) => g.url);
  return { list, more };
}
// GIF links in a message text (the ones that show as inline GIFs)
export const gifUrlsIn = (t) => (String(t || "").match(/https:\/\/\S+/g) || []).filter((u) => GIF_HOST.test(u)).slice(0, 4);
const gifProviderOf = (url) => { const m = /(klipy|giphy|tenor)\.com\//i.exec(url); return m ? m[1].toLowerCase() : ""; };
// Favorite GIFs are saved in your Hive account (key gif_favs), so they show on every device you
// sign in on. This is the in-memory copy: loaded at start, on sign-in and whenever the picker
// opens; changes are saved a moment later (one save at a time, in order). The server takes
// 256 KB per key, so the oldest favorites are dropped when the list gets bigger than that.
const GIF_FAVS_KEY = "gif_favs", GIF_FAVS_BYTES = 250000;
export const gifFavs = {
  items: [], loaded: false, failed: false, dirty: false, gen: 0, timer: 0, loading: null, saving: Promise.resolve(),
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((f) => f && typeof f.url === "string" && GIF_HOST.test(f.url) && !seen.has(f.url) && seen.add(f.url));
  },
  list() { return this.items.slice(); },
  has(url) { return this.items.some((f) => f.url === url); },
  // after a load or sign-out: an open picker redraws its stars (and the favorites view)
  changed() { const p = $("gifPanel"); if (p && p.favsChanged) p.favsChanged(); },
  reset() {
    clearTimeout(this.timer); this.timer = 0;
    this.items = []; this.loaded = false; this.failed = false; this.dirty = false; this.loading = null; this.gen++;
    this.changed();
  },
  load() {
    if (!account.token) return Promise.resolve();
    if (this.dirty) return this.flush();   // local changes win; they get saved instead
    if (this.loading) return this.loading;
    const g = this.gen, token = account.token;
    const p = this.loading = (async () => {
      try {
        await this.saving;
        const v = await accountRpc("hive_get", { p_token: token, p_key: GIF_FAVS_KEY });
        if (g !== this.gen || this.dirty) return;
        this.items = this.clean(v); this.loaded = true; this.failed = false;
        this.changed();
      } catch (e) {
        console.error(e);
        if (g === this.gen && !this.loaded) { this.failed = true; this.changed(); }
      }
      finally { if (this.loading === p) this.loading = null; }
    })();
    return p;
  },
  // only after the list is loaded (else a save would wipe the favorites on the server);
  // returns true when the GIF is now a favorite
  toggle(g) {
    const i = this.items.findIndex((f) => f.url === g.url);
    if (i >= 0) this.items.splice(i, 1);
    else {
      const preview = typeof g.preview === "string" && GIF_HOST.test(g.preview) ? g.preview : g.url;
      this.items.unshift({ url: g.url, preview, w: +g.w || 0, h: +g.h || 0, title: String(g.title || "").slice(0, 200), provider: g.provider || gifProviderOf(g.url), at: Date.now() });
    }
    this.dirty = true;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 600);
    return i < 0;
  },
  flush() {
    clearTimeout(this.timer); this.timer = 0;
    if (!this.dirty || !account.token) return this.saving;
    this.dirty = false;
    const g = this.gen, token = account.token;
    // newest first; drop the oldest until it fits
    const l = this.items.slice().sort((a, c) => (c.at || 0) - (a.at || 0));
    while (l.length && enc.encode(JSON.stringify(l)).length > GIF_FAVS_BYTES) l.pop();
    if (l.length < this.items.length) {
      this.items = this.items.filter((f) => l.includes(f));
      toast("Your GIF favorites were full, so the oldest ones were removed");
    }
    this.saving = this.saving.then(async () => {
      try { await accountRpc("hive_set", { p_token: token, p_key: GIF_FAVS_KEY, p_value: l }); }
      catch (e) {
        console.error(e);
        if (g !== this.gen || !account.token) return;
        this.dirty = true;
        toast("Couldn't save your GIF favorites: " + e.message);
      }
    });
    return this.saving;
  },
};
// Star / menu action. Signed out: asks to sign in first, then adds the GIF (if it isn't already a
// favorite on the account). Returns the new state, or null when nothing changed.
export async function toggleGifFav(g) {
  let addOnly = false;
  if (!account.token) {
    if (!(await accountDialog("signin", { reason: "Sign in to save favorites on all your devices." }))) return null;
    addOnly = true;
  }
  if (!gifFavs.loaded) await gifFavs.load();
  if (!gifFavs.loaded) { toast("Couldn't load your GIF favorites. Try again in a moment."); return null; }
  if (addOnly && gifFavs.has(g.url)) return true;
  return gifFavs.toggle(g);
}
// favorites stay in sync when the tab is closed or hidden soon after a change
addEventListener("pagehide", () => gifFavs.flush());
document.addEventListener("visibilitychange", () => { if (document.hidden) gifFavs.flush(); });
export function closeGifs() { const p = $("gifPanel"); if (p) motion.out(p); }
export function openGifs() {
  if ($("gifPanel")) return closeGifs();
  const providers = gifProviders();
  const panel = document.createElement("div"); panel.className = "gif-panel"; panel.id = "gifPanel";
  const head = document.createElement("div"); head.className = "gif-head";
  const input = document.createElement("input"); input.placeholder = "Search GIFs"; input.type = "search";
  const grid = document.createElement("div"); grid.className = "gif-grid";
  const foot = document.createElement("div"); foot.className = "gif-foot";
  // every provider with a key has an on/off switch; results from the ones that are on take turns
  const saved = store.json("hive-gif-off", []);
  const on = new Set(providers.filter((p) => !saved.includes(p)));
  const tabs = document.createElement("div"); tabs.className = "gif-tabs";
  const x = document.createElement("button"); x.type = "button"; x.className = "icon-btn"; x.append(icon("x")); x.onclick = closeGifs; x.setAttribute("aria-label", "Close");
  const drawTabs = () => {
    const active = providers.filter((p) => on.has(p));
    foot.textContent = active.length ? "Powered by " + active.map((p) => GIF_NAMES[p]).join(" + ") : "";
    tabs.textContent = "";
    for (const p of providers) {
      const b = document.createElement("label"); b.className = "gif-switch" + (on.has(p) ? " on" : "");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = on.has(p);
      const knob = document.createElement("span"); knob.className = "knob";
      const name = document.createElement("span"); name.textContent = GIF_NAMES[p];
      cb.onchange = () => {
        if (cb.checked) on.add(p); else on.delete(p);
        store.set("hive-gif-off", JSON.stringify(providers.filter((q) => !on.has(q))));
        drawTabs(); run();
      };
      b.append(cb, knob, name);
      tabs.append(b);
    }
    const fb = document.createElement("button"); fb.type = "button"; fb.className = "gif-fav-tab" + (fav ? " on" : "");
    fb.textContent = (fav ? "★" : "☆") + " Favorites"; fb.setAttribute("aria-pressed", String(fav));
    fb.title = fav ? "Back to all GIFs" : "Show your favorite GIFs";
    fb.onclick = () => { fav = !fav; input.placeholder = fav ? "Search favorites" : "Search GIFs"; drawTabs(); run(); input.focus(); };
    tabs.append(fb);
  };
  let fav = false; // showing favorites instead of search results
  const chickens = () => {
    grid.textContent = "";
    const box = document.createElement("div"); box.className = "chickens";
    const big = document.createElement("div"); big.className = "chickens-ico"; big.textContent = "🐔🐔🐔";
    const txt = document.createElement("div"); txt.textContent = "Nobody here but us chickens!";
    box.append(big, txt);
    emojify(box);
    grid.append(box);
  };
  // Flex columns (one per ~140px, at least 2); each GIF goes into the shortest one (heights known
  // from w/h, leftmost on a tie), so the grid scrolls down and the alternating provider order
  // still reads left to right, top to bottom.
  // st = paging state of the current search; a new search replaces it, so late answers are dropped.
  let st = null;
  const colCount = () => Math.max(2, Math.floor((grid.clientWidth - 16 + 6) / 146));
  const place = (it) => {
    let i = 0;
    for (let k = 1; k < st.heights.length; k++) if (st.heights[k] < st.heights[i] - 0.05) i = k;
    st.heights[i] += it.ratio + 0.05;
    st.cols[i].append(it.el);
  };
  // (re)build the columns and put the loaded GIFs back in their order; no refetch
  const layout = () => {
    if (!st) return;
    const n = colCount();
    if (n === st.cols.length) return;
    st.wrap.textContent = "";
    st.cols = Array.from({ length: n }, () => { const c = document.createElement("div"); c.className = "gif-col"; return c; });
    st.wrap.append(...st.cols);
    st.heights = st.cols.map(() => 0);
    for (const it of st.items) place(it);
  };
  const addGif = (g) => {
    const ok = g.w > 0 && g.h > 0;
    const tile = document.createElement("div"); tile.className = "gif-tile";
    const b = document.createElement("button"); b.type = "button"; b.className = "gif-pick"; b.title = g.title;
    const img = document.createElement("img"); img.src = g.preview; img.alt = g.title; img.loading = "lazy";
    img.style.aspectRatio = ok ? `${g.w} / ${g.h}` : "1";
    b.append(img);
    b.onclick = () => { closeGifs(); sendGif(g.url); };
    // the star is a sibling of the pick button, so clicking it never sends the GIF
    const star = document.createElement("button"); star.type = "button"; star.className = "gif-star";
    const drawStar = (isFav) => {
      star.textContent = isFav ? "★" : "☆"; star.classList.toggle("on", isFav);
      star.setAttribute("aria-pressed", String(isFav));
      star.title = isFav ? "Remove from favorites" : "Add to favorites"; star.setAttribute("aria-label", star.title);
    };
    drawStar(gifFavs.has(g.url));
    star.onclick = async (e) => {
      e.stopPropagation();
      if (star.disabled) return;
      star.disabled = true;
      try { const now = await toggleGifFav(g); if (now != null) drawStar(now); } finally { star.disabled = false; }
    };
    tile.redrawStar = () => drawStar(gifFavs.has(g.url));
    tile.append(b, star);
    const it = { ratio: ok ? g.h / g.w : 1, el: tile };
    st.items.push(it);
    place(it);
  };
  // favorites view: newest first, filtered by title; an unstarred tile stays until the view is redrawn
  const showFavs = () => {
    if (!account.token) {
      st.status.textContent = "Sign in to keep favorite GIFs on all your devices. ";
      const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = "Sign in or create an account";
      b.onclick = () => accountDialog("signin");
      st.status.append(b);
      return;
    }
    if (!gifFavs.loaded && gifFavs.failed) {
      st.status.textContent = "Couldn't load your favorites. ";
      const b = document.createElement("button"); b.type = "button"; b.className = "link-btn"; b.textContent = "Try again";
      b.onclick = () => { gifFavs.failed = false; run(); };
      st.status.append(b);
      return;
    }
    if (!gifFavs.loaded) { st.status.textContent = "Loading your favorites…"; gifFavs.load(); return; }
    const q = st.q.toLowerCase();
    const list = gifFavs.list().sort((a, c) => (c.at || 0) - (a.at || 0)).filter((f) => !q || String(f.title || "").toLowerCase().includes(q));
    for (const f of list) addGif(f);
    st.count = list.length;
    st.status.textContent = list.length ? "" : q ? `No favorites match “${st.q}”.` : "No favorites yet. Hover a GIF (or tap it on a phone) and press ☆ to keep it here. You can also right-click a GIF in the chat.";
    st.status.classList.toggle("msg", !list.length);
  };
  // the account's favorites were (re)loaded or you signed in/out: redraw the stars, and the
  // favorites view itself (an unstarred tile still stays until then)
  panel.favsChanged = () => {
    if (fav) { const top = grid.scrollTop; run(); grid.scrollTop = top; return; }
    if (st) for (const it of st.items) it.el.redrawStar();
  };
  const loadMore = async () => {
    const s = st;
    if (!s || s.loading) return;
    const want = s.feeds.filter((f) => f.more);
    if (!want.length) return;
    s.loading = true;
    s.status.textContent = "Loading…";
    const res = await Promise.allSettled(want.map((f) => gifSearch(f.p, s.q, f.page)));
    if (s !== st) return;
    s.loading = false;
    const lists = res.map((r, k) => {
      const f = want[k];
      if (r.status === "rejected") { console.error(r.reason); f.more = false; return []; }
      f.page++; f.more = r.value.more;
      return r.value.list.filter((g) => !s.seen.has(g.url) && s.seen.add(g.url));
    });
    // take turns per page: KLIPY, GIPHY, KLIPY, GIPHY, ...
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) { addGif(l[i]); s.count++; }
    const failed = res.every((r) => r.status === "rejected");
    s.status.textContent = s.count ? (failed ? "Couldn't load more GIFs" : "") : (failed ? "Couldn't load GIFs" : "No GIFs found");
    s.status.classList.toggle("msg", !s.count);
    if (!failed) fill();
  };
  // keep loading while the bottom is (nearly) in view, e.g. the first page doesn't fill the panel
  const fill = () => { if (st && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 300) loadMore(); };
  grid.addEventListener("scroll", fill, { passive: true });
  const run = () => {
    st = null;
    grid.textContent = ""; grid.scrollTop = 0;
    const active = providers.filter((p) => on.has(p));
    // favorites show whatever the provider switches say
    if (!fav && !active.length) return chickens();
    const wrap = document.createElement("div"); wrap.className = "gif-cols";
    const status = document.createElement("div"); status.className = "gif-status msg";
    grid.append(wrap, status);
    st = { q: input.value.trim(), feeds: fav ? [] : active.map((p) => ({ p, page: 0, more: true })), wrap, cols: [], heights: [], items: [], seen: new Set(), count: 0, loading: false, status };
    layout();
    if (fav) showFavs(); else loadMore();
  };
  if (window.ResizeObserver) new ResizeObserver(() => { layout(); fill(); }).observe(grid);
  // The panel sits at the right of the composer: drag its left edge for width, its top edge for
  // height. Sizes are remembered and clamped to the chat area; on narrow screens it stays full width.
  const MIN_W = 300, MIN_H = 260;
  const size = { w: +store.get("hive-gif-width") || 0, h: +store.get("hive-gif-height") || 0 };
  const room = () => {
    const m = (panel.closest(".main") || document.body).getBoundingClientRect(), r = panel.getBoundingClientRect();
    return { w: r.right - Math.max(m.left, 0) - 8, h: r.bottom - Math.max(m.top, 0) - 8 };
  };
  const applySize = () => {
    if (!panel.isConnected) return;
    const r = room();
    const can = innerWidth >= 500 && r.w >= MIN_W + 20;
    panel.classList.toggle("resizable", can);
    panel.style.width = can && size.w ? Math.round(Math.min(Math.max(size.w, MIN_W), r.w)) + "px" : "";
    panel.style.height = can && size.h ? Math.round(Math.min(Math.max(size.h, MIN_H), r.h)) + "px" : "";
    layout(); fill();
  };
  const grip = (axis) => {
    const el = document.createElement("div"); el.className = "gif-grip gif-grip-" + axis; el.setAttribute("aria-hidden", "true");
    el.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      const r = panel.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      const move = (ev) => {
        if (axis === "x") size.w = r.width + x0 - ev.clientX; else size.h = r.height + y0 - ev.clientY;
        applySize();
      };
      const up = () => {
        el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
        const b = panel.getBoundingClientRect();
        if (axis === "x") { size.w = Math.round(b.width); store.set("hive-gif-width", String(size.w)); }
        else { size.h = Math.round(b.height); store.set("hive-gif-height", String(size.h)); }
      };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
    return el;
  };
  const onWinResize = () => { if (!panel.isConnected) removeEventListener("resize", onWinResize); else applySize(); };
  addEventListener("resize", onWinResize);
  head.append(input, x);
  panel.append(grip("x"), grip("y"), tabs, head, grid, foot);
  if (!providers.length) {
    head.remove(); tabs.remove();
    grid.className = "gif-empty";
    grid.textContent = "GIF search needs a free KLIPY or Giphy API key in config.js. Until then you can paste a GIF link from klipy.com or giphy.com and it shows up as a GIF.";
  } else {
    drawTabs();
    let t = 0;
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(run, 350); });
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeGifs(); $("text").focus(); } });
    run();
  }
  (S.gifThread && curThread() ? $("tComposer") : $("composer")).append(panel);
  applySize();
  if (providers.length && on.size) input.focus();
  gifFavs.load(); // pick up favorites added on another device
}
async function sendGif(url) {
  if (S.gifThread && curThread()) return sendThreadGif(url);
  const s = cur();
  if (!s || !s.current || !GIF_HOST.test(url)) return;
  if (!(await ensureName())) return;
  try {
    const payload = { k: "msg", t: url }, chId = s.current;
    if (S.compose && S.compose.mode === "reply") payload.re = S.compose.id;
    await sendCheck(s, "main", { payload, box: boxFor(s, chId), chId, gif: true }); // (chat box settings)
    if (cur() !== s || s.current !== chId) return;
    setCompose(null);
    sendOptimistic(s, { chId }, payload);
  } catch (e) { if (e.keep) return; console.error(e); toast("Couldn't send the GIF"); }
}
// GIF links in a message become inline GIFs; a message that is only a GIF link hides the link
export function renderGifs(m, body, textEl) {
  const urls = gifUrlsIn(m.t);
  if (!urls.length) return;
  if (textEl && m.t.trim() === urls[0] && !m.edited) textEl.remove();
  const wrap = document.createElement("div"); wrap.className = "files";
  for (const u of urls) {
    const b = document.createElement("div"); b.className = "gif";
    const img = document.createElement("img"); img.src = u; img.alt = "GIF"; img.referrerPolicy = "no-referrer";
    img.onerror = () => b.remove();
    b.append(img);
    wrap.append(b);
  }
  body.append(wrap);
}

export const muted = {
  server: (id) => store.get("hive-mute-s-" + id) === "1",
  channel: (id) => store.get("hive-mute-c-" + id) === "1",
  toggle(kind, id) {
    const k = `hive-mute-${kind}-${id}`;
    if (store.get(k) === "1") { store.del(k); return false; }
    store.set(k, "1"); return true;
  },
};

export function saveServers() {
  store.set("hive-servers", JSON.stringify(S.order.map((id) => {
    const s = S.servers.get(id);
    return { secret: s.secret, name: s.name, at: s.joinedAt };
  })));
  serverSync.touch(); // the server list on my account
}

import { enc } from "../shared/basics.js";
import { cfg } from "../core/constants.js";
import { rand, store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { account, accountRpc } from "../account/accounts.js";
import { accountDialog, serverSync } from "../account/server-list.js";
import { gifsStarred } from "./gif-picker.js";
import { mergeEntries, sameSettings } from "../settings/merge.js";

// ---------- GIFs (KLIPY / Giphy) ----------
// What a search asks for, my favourites, and the GIFs in messages; the picker is gif-picker.js.
// Searching needs API keys in config.js. Pasting a KLIPY, Giphy or (old) Tenor GIF link works without keys.
export const GIF_HOST = /^https:\/\/(static\.klipy\.com|media\d?\.tenor\.com|media\d?\.giphy\.com|i\.giphy\.com)\/[^\s]+$/i;
export const gifProviders = () => [cfg.klipyKey && "klipy", cfg.giphyKey && "giphy"].filter(Boolean);
export const GIF_NAMES = { klipy: "KLIPY", giphy: "GIPHY", tenor: "Tenor" };
function klipyCustomer() {
  let id = store.get("hive-klipy-id");
  if (!id) { id = rand(12); store.set("hive-klipy-id", id); }
  return id;
}
async function gifAsk(url, params, signal) {
  const u = new URL(url); u.search = new URLSearchParams(params);
  const r = await fetch(u, { signal });
  if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { status: r.status }); // (429: too many searches)
  return r.json();
}
// page counts from 0; returns { list, more } where more = the provider has another page. An answer is good for ten minutes:
// opening the picker again, or going back to a word, asks nobody
const GIF_PAGE = 30, GIF_KEEP = 6e5, gifKept = new Map();
export async function gifSearch(provider, q, page = 0, signal = undefined) {
  const key = [provider, page, q].join(" "), old = gifKept.get(key);
  if (old && Date.now() - old.at < GIF_KEEP) return old.found;
  const found = await (provider === "klipy" ? klipySearch : giphySearch)(q, page, signal);
  gifKept.delete(key); gifKept.set(key, { at: Date.now(), found });
  if (gifKept.size > 60) gifKept.delete(gifKept.keys().next().value);
  return found;
}
async function klipySearch(q, page, signal) {
  const j = await gifAsk(`https://api.klipy.com/api/v1/${encodeURIComponent(cfg.klipyKey)}/gifs/${q ? "search" : "trending"}`,
    { page: String(page + 1), per_page: String(GIF_PAGE), customer_id: klipyCustomer(), content_filter: "medium", format_filter: "gif", ...(q ? { q } : {}) }, signal);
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
async function giphySearch(q, page, signal) {
  const offset = page * GIF_PAGE;
  const j = await gifAsk(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`, { api_key: cfg.giphyKey, limit: String(GIF_PAGE), offset: String(offset), rating: "pg-13", ...(q ? { q } : {}) }, signal);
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
// Favourite GIFs are saved in your Hive account (key gif_favs), so they show on every device you
// sign in on. This is the in-memory copy: loaded at start, on sign-in and whenever the picker
// opens; changes are saved a moment later (one save at a time, in order). The server takes
// 256 KB per key, so the oldest favourites are dropped when the list gets bigger than that.
const GIF_FAVS_KEY = "gif_favs", GIF_FAVS_BYTES = 250000;
export const gifFavs = {
  items: [], loaded: false, failed: false, dirty: false, gen: 0, timer: 0, loading: null, saving: Promise.resolve(),
  base: [], // the list as the account had it when this one was last loaded or saved
  clean(l) {
    if (!Array.isArray(l)) return [];
    const seen = new Set();
    return l.filter((f) => f && typeof f.url === "string" && GIF_HOST.test(f.url) && !seen.has(f.url) && seen.add(f.url));
  },
  list() { return this.items.slice(); },
  has(url) { return this.items.some((f) => f.url === url); },
  // after a load or sign-out: an open picker redraws its stars (and the favourites)
  changed() { gifsStarred(); },
  reset() {
    clearTimeout(this.timer); this.timer = 0;
    this.items = []; this.base = []; this.loaded = false; this.failed = false; this.dirty = false; this.loading = null; this.gen++;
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
        this.items = this.clean(v); this.base = this.items.slice(); this.loaded = true; this.failed = false;
        this.changed();
      } catch (e) {
        console.error(e);
        if (g === this.gen && !this.loaded) { this.failed = true; this.changed(); }
      }
      finally { if (this.loading === p) this.loading = null; }
    })();
    return p;
  },
  // only after the list is loaded (else a save would wipe the favourites on the server);
  // returns true when the GIF is now a favourite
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
    const g = this.gen, token = account.token, mine = this.items.slice(), base = this.base;
    this.saving = this.saving.then(async () => {
      try {
        // what was starred or taken out here goes into the list as it is now: another device may have changed it since this one loaded it
        const theirs = this.clean(await accountRpc("hive_get", { p_token: token, p_key: GIF_FAVS_KEY }));
        // newest first; drop the oldest until it fits
        const l = mergeEntries(base, mine, theirs, (f) => f.url).sort((a, c) => (c.at || 0) - (a.at || 0)), n = l.length;
        while (l.length && enc.encode(JSON.stringify(l)).length > GIF_FAVS_BYTES) l.pop();
        if (l.length < n) toast("Your GIF favourites were full, so the oldest ones were removed");
        if (!sameSettings(l, theirs)) await accountRpc("hive_set", { p_token: token, p_key: GIF_FAVS_KEY, p_value: l });
        if (g !== this.gen) return;
        const now = mergeEntries(mine, this.items, l, (f) => f.url);
        this.base = l;
        if (!sameSettings(now, this.items)) { this.items = now; this.changed(); }
      }
      catch (e) {
        console.error(e);
        if (g !== this.gen || !account.token) return;
        this.dirty = true;
        toast("Couldn't save your GIF favourites: " + e.message);
      }
    });
    return this.saving;
  },
};
// Star / menu action. Signed out: asks to sign in first, then adds the GIF (if it isn't already a
// favourite on the account). Returns the new state, or null when nothing changed.
export async function toggleGifFav(g) {
  let addOnly = false;
  if (!account.token) {
    if (!(await accountDialog("signin", { reason: "Sign in to save favourites on all your devices." }))) return null;
    addOnly = true;
  }
  if (!gifFavs.loaded) await gifFavs.load();
  if (!gifFavs.loaded) { toast("Couldn't load your GIF favourites. Try again in a moment."); return null; }
  if (addOnly && gifFavs.has(g.url)) return true;
  return gifFavs.toggle(g);
}
// favourites stay in sync when the tab is closed or hidden soon after a change
addEventListener("pagehide", () => gifFavs.flush());
document.addEventListener("visibilitychange", () => { if (document.hidden) gifFavs.flush(); });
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

const muteOn = (v) => v === "1" || Number(v) > Date.now(); // a mute flag: "1", or until when (ms)
export const muted = {
  server: (id) => muteOn(store.get("hive-mute-s-" + id)),
  channel: (id) => muteOn(store.get("hive-mute-c-" + id)),
};

let savedServers = new Set(); // the secrets of the servers this tab saved last
export function saveServers() {
  const mine = S.order.map((id) => {
    const s = S.servers.get(id);
    return { secret: s.secret, name: s.name, at: s.joinedAt };
  });
  const here = new Set(mine.map((x) => x.secret));
  // one that was joined in another tab of this browser stays in the list: without an account its key is nowhere else
  const others = store.json("hive-servers", []).filter((x) => x && x.secret && !here.has(x.secret) && !savedServers.has(x.secret));
  savedServers = here;
  store.set("hive-servers", JSON.stringify([...mine, ...others]));
  serverSync.touch(); // the server list on my account
}

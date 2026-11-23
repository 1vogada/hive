// Hive, lazy part "dialogs": dialogs: invite, GIFs, polls, checklists, new post, export and clone a channel, quick appearance.
// Code moved from app.js as it was; app.js loads this file the first time it is needed (hiveLoad, app.js
// "lazy parts"). The names in H come from app.js (partScope there); what the part returns, app.js calls through its
// stubs. Check after a change: node tools/parts.test.mjs (it also updates the id below with --fix).
hivePart("dialogs", "f606f176c5", (H) => {
"use strict";
const {
  $, account, accountDialog, applyTheme, ask, boxFor, canPostInThread, catOf, cfDialog, chanGuideEl, chanIcon,
  channelSlug, chanOf, chanPrivate, chanType, ckBeforeSend, CL_ITEM, CL_MAX, CL_TITLE, clean, clearedId, clLines,
  closeGifs, clState, clText, confirmBox, copy, createInvite, cur, curThread, dmTitle, elt, EMOJI_PACKS, emojify,
  enqueue, ensureName, EXPORT_PAGES, fbReset, fmtLeft, fmtSize, gated, GIF_NAMES, gifFavs, gifProviders, gifSearch,
  handleRow, HISTORY, iCan, icon, IMG_TYPES, INV_DEF, INV_EXP, INV_MAX, inviteUrl, invQrNote, invTerms, isOwner,
  lastSent, locked, MAX_FILE, MAX_FILES, mfEl, mkEl, myMaxLen, openChannel, openThread, openUserSettings, P,
  POLL_ANON_INFO, POLL_ANON_LINE, POLL_MAX, prefs, qrDialog, quietError, rand, renderLog, resetLook, S, saveBar,
  savePrefs, sendEvent, sendGif, sendGov, sendOptimistic, setEmojiMine, setEmojiStyle, setIconMode, setLook,
  setMenusGrouped, setMsPref, setTheme, sideGroups, slowLeft, snippet, store, T, tagsOf, themeChoices,
  THREAD_NAME_MAX, toast, toggleGifFav, uploadAttachments, VIDEO_TYPES, withFeedback,
} = H;

function openGifs() {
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

// ---- the invite dialog: every invite button opens it (the header's Invite, the server menu, a channel's
// "Invite to this channel…", Server settings → Invites). People who may create invites pick how long the link
// works, how many people it lets in and (protected servers) which channel it opens; then the same dialog
// shows the link with Copy, QR code and Share. A legacy server only has its one secret link: that's shown.
// What hive_invites can't hold (a label, a role on join, approval per invite) isn't offered.
// opt.ch: the channel to start on (a channel invite).
function openInviteDialog(s, opt = {}) {
  if (!s || s.dm) return;
  let dlg = $("dlgInvite");
  if (!dlg) {
    dlg = mkEl("dialog", { id: "dlgInvite", class: "inv-dlg", "aria-labelledby": "invDlgTitle", "aria-describedby": "invDlgLead" });
    document.body.append(dlg);
  }
  const name = s.name || "Hive server", prot = gated(s);
  const st = { exp: INV_DEF.exp, max: INV_DEF.max, ch: opt.ch && s.channels.has(opt.ch) ? opt.ch : "", customExp: false, customMax: false, days: 3, uses: 3 };
  fbReset("inv-dlg-make"); fbReset("inv-dlg-quick");
  const head = (lead) => [mkEl("h3", { id: "invDlgTitle", itext: "🔗 Invite people to " + name }), mkEl("p", { id: "invDlgLead", class: "muted", itext: lead })];
  const done = () => mkEl("button", { type: "button", class: "primary", text: "Done", onclick: () => dlg.close() });
  const show = (...kids) => { dlg.textContent = ""; dlg.append(...kids.flat().filter(Boolean)); if (!dlg.open) dlg.showModal(); };
  const chName = (id) => (id && s.channels.has(id) ? s.channels.get(id).name : "");

  // the link, with Copy, QR code, Share and Done (after creating; a legacy server's one link)
  const linkView = (link, lead, note, terms, qrNote = note) => {
    const box = mkEl("input", { readOnly: true, value: link, "aria-label": "Invite link", onclick: () => box.select() });
    const status = mkEl("p", { class: "muted small inv-copied", role: "status" });
    const share = typeof navigator.share === "function" && mkEl("button", { type: "button", ico: "external", text: "Share", onclick: async () => {
      try { await navigator.share({ title: "Join " + name + " on Hive", text: "Join " + name + " on Hive", url: link }); }
      catch (e) { if (e && e.name !== "AbortError") { console.error(e); toast("Couldn't share it. Copy the link instead"); } }
    } });
    show(head(lead),
      terms && mkEl("p", { class: "inv-sum", text: terms }),
      mkEl("div", { class: "inv-out" }, box),
      status,
      note && mkEl("p", { class: "muted small", text: note }),
      mkEl("div", { class: "row end" },
        mkEl("button", { type: "button", ico: "copy", text: "Copy", onclick: () => copy(link, "Invite link copied") }),
        mkEl("button", { type: "button", ico: "qr", text: "QR code", title: "Show a QR code of this invite", onclick: () => qrDialog(s, link, qrNote) }),
        share,
        prot && mkEl("button", { type: "button", class: "ghost", text: "New invite", onclick: () => openInviteDialog(s, { ch: st.ch || null }) }),
        done()));
    box.focus(); box.select();
    return status;
  };
  // a link made just now: copied straight away too (the old one-click behaviour), quietly if the browser won't
  const made = (link, inv) => {
    if (!dlg.open) return copy(link, "Invite link copied");
    const status = linkView(link, "Your invite link is ready.", "Whoever opens it asks to join. You can revoke it any time in Server settings → Invites.",
      invTerms(inv) + (chName(inv.ch) ? " · opens #" + chName(inv.ch) : ""), invQrNote(inv));
    Promise.resolve().then(() => navigator.clipboard.writeText(link))
      .then(() => { status.textContent = "Copied to your clipboard."; }, () => {});
  };

  if (!iCan(s, P.CREATE_INVITE)) return show(head("You don't have Create invite in this server. Ask someone who does for a link."), mkEl("div", { class: "row end" }, done()));
  if (locked(s)) return show(head("🔒 This device doesn't have the server's current key, so it can't make invites. Someone in the server gives it to you when they're online."), mkEl("div", { class: "row end" }, done()));
  if (!prot) {
    linkView(inviteUrl(s.secret), "This server has one invite link. Anyone who has it can join and read everything, and it can't expire or be revoked.",
      isOwner(s) ? "Protect the server (Server settings → Overview) to get invites that expire, have a use limit and can be revoked."
        : "Once its owner protects the server there are invites that expire and can be revoked. Until then, only share this link with people you trust.",
      null, "Anyone who scans this can join and read everything in the server. Only show it to people you trust.");
    return;
  }

  // the form: chips for the presets, Custom opens a number box
  let sync = () => {};
  const chips = (group, legend, list, key, customKey, numKey, unit, lo, hi) => {
    const fs = mkEl("fieldset", { class: "inv-pick" }, mkEl("legend", { text: legend }));
    const wrap = mkEl("div", { class: "inv-chips" });
    const num = mkEl("input", { type: "number", min: String(lo), max: String(hi), step: "1", value: String(st[numKey]), "aria-label": `${legend}: ${unit} (${lo} to ${hi})`,
      oninput: () => { st[numKey] = num.value; sync(); } });
    const custom = mkEl("label", { class: "inv-custom", hidden: true }, num, mkEl("span", { text: unit }));
    const pick = (v, isCustom) => { st[customKey] = isCustom; if (!isCustom) st[key] = v; sync(); };
    for (const [v, l] of list) wrap.append(mkEl("label", { class: "inv-chip" }, mkEl("input", { type: "radio", name: group, value: String(v), checked: v === st[key], onchange: () => pick(v, false) }), mkEl("span", { text: l })));
    wrap.append(mkEl("label", { class: "inv-chip" }, mkEl("input", { type: "radio", name: group, value: "custom", onchange: () => { pick(null, true); num.focus(); num.select(); } }), mkEl("span", { text: "Custom" })));
    fs.append(wrap, custom);
    fs._custom = custom;
    return fs;
  };
  const expF = chips("invExp", "Valid for", INV_EXP, "exp", "customExp", "days", "days", 1, 30);
  const maxF = chips("invMax", "Max uses", INV_MAX, "max", "customMax", "uses", "people", 1, 1000);
  // which channel it opens once they're in (the blob's ch; without one, where the server usually opens)
  const chans = sideGroups(s).flatMap((x) => x.chs).filter((id) => s.channels.has(id));
  const chSel = chans.length > 1 && mkEl("select", { id: "invDlgCh", onchange: () => { st.ch = chSel.value; sync(); } },
    mkEl("option", { value: "", text: "Where the server usually opens" }),
    chans.map((id) => mkEl("option", { value: id, text: "#" + chName(id) + (chanPrivate(s.g, id) ? " (private)" : ""), selected: id === st.ch })));
  const chF = chSel && mkEl("div", { class: "srv-field inv-ch" }, mkEl("label", { for: "invDlgCh", text: "Opens channel" }), chSel);
  const appr = mkEl("p", { class: "muted small", itext: s.g.approval === "manual"
    ? "🛡 Join requests wait for a moderator in this server (Server settings → Invites)."
    : "🛡 People with a valid link are let in automatically by any member's Hive (Server settings → Invites)." });
  const sum = mkEl("p", { class: "inv-sum", role: "status", "aria-live": "polite" });
  const make = mkEl("button", { type: "button", class: "primary", text: "Create link", "data-fb": "inv-dlg-make" });
  const quick = mkEl("button", { type: "button", class: "ghost", text: "Copy default link", "data-fb": "inv-dlg-quick", title: "Make a 7-day link with no use limit and copy it" });
  // the chosen terms in seconds / uses, or why they don't work
  const chosen = () => {
    let exp = st.exp, max = st.max;
    if (st.customExp) { const d = Number(st.days); if (!Number.isInteger(d) || d < 1 || d > 30) return { err: "Valid for: pick 1 to 30 days." }; exp = d * 86400; }
    if (st.customMax) { const n = Number(st.uses); if (!Number.isInteger(n) || n < 1 || n > 1000) return { err: "Max uses: pick 1 to 1000 people." }; max = n; }
    return { exp, max, ch: st.ch || null };
  };
  sync = () => {
    expF._custom.hidden = !st.customExp; maxF._custom.hidden = !st.customMax;
    const p = chosen();
    make.disabled = !!p.err;
    sum.classList.toggle("err", !!p.err);
    sum.textContent = p.err || invTerms({ exp: p.exp ? Date.now() + p.exp * 1000 : null, max: p.max }) + (chName(p.ch) ? " · opens #" + chName(p.ch) : "");
  };
  const create = async (btn, p) => {
    let link = null;
    await withFeedback(btn, async () => { link = await createInvite(s, p.exp, p.max, p.ch); }, { busy: "Creating…", done: "Created", fail: "No invite made" });
    if (link) made(link, { exp: p.exp ? Date.now() + p.exp * 1000 : null, max: p.max, ch: p.ch });
  };
  make.onclick = () => { const p = chosen(); if (!p.err) create(make, p); };
  quick.onclick = () => create(quick, { exp: INV_DEF.exp, max: INV_DEF.max, ch: st.ch || null });
  show(head("Whoever opens the link asks to join. It works until it expires, is used up or is revoked (Server settings → Invites)."),
    expF, maxF, chF, appr, sum,
    saveBar(make, { before: [quick, mkEl("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => dlg.close() })], track: false }));
  sync();
  const first = expF.querySelector("input:checked");
  if (first) first.focus();
}

// New post: title, text, tags, files (media: at least one picture or video). The first message, then the thread on it.
function newPostDialog(s, c) {
  const type = chanType(s, c.id), tags = tagsOf(s, c.id), pick = new Set();
  const dlg = mkEl("dialog", { class: "srv-dlg post-dlg", "aria-label": "New post" });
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
    if (files.some((f) => f.size > MAX_FILE)) return fail("Files can be 10 MB at most.");
    if (files.length && s.g.secured && !iCan(s, P.ATTACH, c.id)) return fail("You can't attach files in this channel.");
    const wait = slowLeft(s, c.id);
    if (wait) return fail(`Slowmode: you can post again in ${fmtLeft(wait)}.`);
    err.hidden = true;
    const id = rand(12);
    // busy on the button; "✓ Posted" only once the post's thread is there, else why not next to it
    const ok = await withFeedback(go, async () => {
      lastSent.set(c.id, Date.now());
      const list = [];
      for (const f of files.slice(0, MAX_FILES)) {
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

// Clone channel (Manage channels): a new channel with the same type, category, settings and
// permission overrides; no messages, threads, pins or keys. Overrides first (roles and members, then
// @everyone), so whoever clones a private channel keeps seeing the clone.
async function cloneChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c || !iCan(s, P.MANAGE_CHANNELS, chId)) return;
  const id = rand(12), x = chanOf(s.g, chId) || { ow: { r: new Map(), m: new Map() } };
  let skipped = 0;
  // the dialog stays open (busy) until the clone is made with everything it may have; a refused
  // channel says why there, a refused override or setting is counted and said afterwards
  const name = await ask({ title: `Clone #${c.name}`, hint: "Same settings and permissions, no messages.", value: (c.name + "-copy").slice(0, 40), ok: "Clone", max: 40,
    run: async (name) => {
      if (!clean(name, 40)) throw quietError("give it a name");
      const soft = (p) => p.catch((e) => { if (!e.refusal) throw e; skipped++; });
      if (!s.channels.has(id)) {
        const meta = { k: "channel", id, name: channelSlug(name) };
        if (c.plain) meta.plain = true;
        if (x.ann) meta.ann = true;
        if (x.type && x.type !== "text") meta.type = x.type;
        if (c.mode && c.mode !== "normal") meta.mode = c.mode;
        if (catOf(s, chId)) meta.cat = catOf(s, chId);
        await sendGov(s, meta);
      }
      skipped = 0;
      if (c.topic) await soft(sendGov(s, { k: "topic", id, topic: c.topic }));
      const ows = [...[...x.ow.m].map(([tid, o]) => ["m", tid, o]), ...[...x.ow.r].filter(([tid]) => tid !== "everyone").map(([tid, o]) => ["r", tid, o]), ...(x.ow.r.has("everyone") ? [["r", "everyone", x.ow.r.get("everyone")]] : [])];
      for (const [t, tid, o] of ows) await soft(sendGov(s, { k: "channel-perms", id, t, tid, a: o[0], d: o[1] }));
      const patch = {}; // every setting the channel has (also ones added later), minus the overrides
      for (const [k, v] of Object.entries(x)) if (k !== "ow" && v != null && v !== false && !(Array.isArray(v) && !v.length) && v !== 0) patch[k] = v;
      delete patch.ann; delete patch.type; // came with the channel
      delete patch.plain; delete patch.aiAt; delete patch.aiBy; // (AI modes: not settings; ai and aiHelper are copied)
      if (Object.keys(patch).length) await soft(sendGov(s, { k: "channel-settings", id, ...patch }));
    }, fb: { busy: "Cloning…", done: "Cloned", fail: "Not cloned" } });
  if (name === null || !s.channels.has(id)) return;
  toast(skipped ? `#${channelSlug(name)} made, but some settings weren't allowed` : `#${channelSlug(name)} made`);
  if (S.current === s.id) openChannel(s, id);
}

async function exportChannelFlow(s, chId) {
  const c = s.channels.get(chId);
  if (!c) return;
  let fmt = "txt";
  const ok = await confirmBox({
    title: `Export #${c.name}?`, ok: "Export",
    text: "Hive loads the whole history of this channel and saves it as a file on this device, decrypted: anyone who gets the file can read it. View-once and disappearing messages and threads are left out.",
    run: async () => {
      const box = boxFor(s, chId);
      let pages = 0;
      while (box.firstId != null && box.more !== false && pages++ < EXPORT_PAGES) {
        const rows = await s.conn.history(c.room, { beforeId: box.firstId });
        box.more = rows.length >= HISTORY;
        await enqueue(s, async () => { box.batch = true; for (const r of rows) { try { await handleRow(s, r, false); } catch (e) { console.error(e); } } box.batch = false; });
        if (!rows.length) break;
      }
      if (S.current === s.id && s.current === chId) renderLog({ keep: true });
      const list = box.rows.filter((m) => !m.deleted && !m.local && !m.vo && !m.exp && !clearedId(s, chId, m.id));
      if (!list.length) throw quietError("there's nothing to export");
      const stamp = new Date().toISOString().slice(0, 10);
      const where = s.dm ? dmTitle(s) : `${s.name} › #${c.name}`;
      let blob;
      if (fmt === "json") {
        const out = { app: "Hive", where, exported: new Date().toISOString(), messages: list.map((m) => ({
          id: m.id, at: m.at, from: m.n, uid: m.v ? m.s : null, text: m.t || "", edited: !!m.edited, ...(m.re ? { replyTo: m.re } : {}),
          ...(m.files && m.files.length ? { files: m.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) } : {}),
          ...(m.fw ? { forwardedFrom: { channel: m.fw.dm ? "a direct message" : "#" + m.fw.ch, from: m.fw.n, at: m.fw.at } } : {}),
          ...(m.poll ? { poll: { question: m.poll.q, answers: m.poll.a, ...(m.poll.anon ? { anonymous: true } : {}) } } : {}),
          ...(m.cl ? { checklist: { title: m.cl.t, items: clState(m, m.cl, (box.checks && box.checks.get(m.id)) || []).map((x) => ({ text: x.t, done: x.done, ...(x.by ? { by: x.by.n, at: x.by.at } : {}) })) } } : {}),
        })) };
        blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
      } else {
        const byId = new Map(list.map((m) => [m.id, m]));
        const pad = (n) => String(n).padStart(2, "0");
        const when = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
        const lines = [`${where}`, `Exported from Hive on ${when(new Date().toISOString())}, ${list.length} message${list.length > 1 ? "s" : ""}. Decrypted: anyone with this file can read it.`, ""];
        for (const m of list) {
          if (m.re) { const o = byId.get(m.re); lines.push(`    ↳ reply to ${o ? o.n + ": " + snippet(o, 60) : "an older message"}`); }
          if (m.fw) lines.push(`    ↪ forwarded from ${m.fw.dm ? "a direct message" : "#" + m.fw.ch} · ${m.fw.n}`);
          const text = (m.t || "").replace(/\r?\n/g, "\n    ");
          lines.push(`[${when(m.at)}] ${m.n}: ${text}${m.edited ? " (edited)" : ""}`);
          if (m.poll) lines.push(`    📊 ${m.poll.q}: ${m.poll.a.join(" / ")}`);
          if (m.cl) for (const x of clState(m, m.cl, (box.checks && box.checks.get(m.id)) || [])) lines.push(`    ${x.done ? "✅" : "☐"} ${x.t}${x.by ? " (" + x.by.n + ")" : ""}`);
          for (const f of m.files || []) lines.push(`    📎 ${f.name} (${fmtSize(f.size || 0)})`);
        }
        blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/plain;charset=utf-8" });
      }
      const safe = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "hive";
      const a = mkEl("a", { href: URL.createObjectURL(blob), download: `hive-${safe(s.dm ? dmTitle(s) : s.name)}-${safe(c.name)}-${stamp}.${fmt}` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast(`Exported ${list.length} message${list.length > 1 ? "s" : ""}` + (pages > EXPORT_PAGES ? " (the newest ones: the channel is very long)" : ""));
    }, fb: { busy: "Exporting…", done: "Exported", fail: "Not exported" },
    extra: (dlg) => {
      const sel = mkEl("select", { "aria-label": "Format", onchange: () => { fmt = sel.value; } },
        mkEl("option", { value: "txt", text: "Text (.txt), easy to read" }), mkEl("option", { value: "json", text: "Data (.json), for programs" }));
      return mkEl("label", { class: "acc-field" }, mkEl("span", { text: "Format" }), sel);
    },
  });
  return ok;
}

function appearanceDialog() {
  const dlg = cfDialog("dlgLook");
  const field = (label, ctl, extra) => elt("label", { className: "cf-field" }, elt("span", { textContent: label }), elt("span", { className: "cf-ctl" }, ctl, extra));
  const select = (opts, value, onchange) => {
    const s = elt("select", { className: "cf-select" });
    for (const [v, label] of opts) s.append(elt("option", { value: v, textContent: label }));
    s.value = value;
    s.onchange = () => onchange(s.value);
    return s;
  };
  const check = (on, onchange) => { const c = elt("input", { type: "checkbox", checked: on }); c.onchange = () => onchange(c.checked); return c; };
  const range = (min, max, value, onchange) => {
    const out = elt("output", { className: "cf-out", textContent: value + "px" });
    const r = elt("input", { type: "range", min, max, step: 1, value, className: "cf-range" });
    r.oninput = () => { out.textContent = r.value + "px"; onchange(+r.value); };
    return [r, out];
  };
  const look = setLook;
  const theme = select(themeChoices(), HiveTheme.known(S.theme, prefs.themes) ? S.theme : "system", setTheme);
  const emoji = select(Object.entries(EMOJI_PACKS).map(([k, p]) => [k, p.label]), S.emoji, setEmojiStyle);
  const icons = select([["hive", "Hive icons"], ["emoji", "Emoji"]], prefs.icons, setIconMode); // (UI icons)
  const mine = check(S.emojiMine, (on) => setEmojiMine(on));
  const compact = check(prefs.look.compact, (on) => look("compact", on));
  const [font, fontOut] = range(12, 20, prefs.look.font, (v) => look("font", v));
  const [gap, gapOut] = range(0, 24, prefs.look.spacing, (v) => look("spacing", v));
  const motion = select([["system", "Match my system"], ["reduce", "Reduce motion"], ["full", "Allow animations"]], prefs.look.motion, (v) => look("motion", v));
  const menus = check(prefs.menus.grouped, setMenusGrouped); // (grouped menus)
  const fxSel = select([["full", "Full"], ["calm", "Calm (no motion)"], ["off", "Off"]], prefs.fx, (v) => { prefs.fx = v; savePrefs(); applyTheme(); }); // (effect themes)
  const bubSel = select([["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.bub, (v) => setMsPref("bub", v)); // (message style)
  const cardSel = select([["theme", "Theme default"], ["on", "Always"], ["off", "Never"]], prefs.chat.mcard, (v) => setMsPref("mcard", v)); // (message cards)
  const done = elt("button", { className: "primary", type: "button", textContent: "Done" });
  const reset = elt("button", { className: "ghost", type: "button", textContent: "Reset layout" });
  done.onclick = () => dlg.close();
  reset.onclick = () => { resetLook(); appearanceDialog(); };
  const more = elt("button", { className: "link-btn", type: "button", textContent: "Custom themes and backgrounds…", onclick: () => { dlg.close(); openUserSettings("appearance"); } });
  dlg.append(
    elt("h3", { textContent: "Appearance" }),
    field("Theme", theme),
    field("Theme effects (✨ themes)", fxSel),
    more,
    field("UI icons", icons),
    field("Emoji style", emoji),
    field("Use my emoji style for everyone's messages", mine),
    elt("div", { className: "sep" }),
    field("Compact mode (no avatars, tighter rows)", compact),
    field("Message bubbles", bubSel),
    field("Message cards", cardSel),
    field("Message text size", font, fontOut),
    field("Space between message groups", gap, gapOut),
    field("Animations", motion),
    field("Group long right-click menus into sections", menus),
    // (settings regroup) where the rest of these live in Settings
    elt("button", { className: "link-btn", type: "button", textContent: "More: motion, text size and contrast (Accessibility)…", onclick: () => { dlg.close(); openUserSettings("accessibility"); } }),
    elt("div", { className: "row end" }, reset, done),
  );
  dlg.showModal();
  done.focus();
}

function openPollDialog(k, question) {
  const thread = k === "thread";
  const s = thread ? T.s : cur();
  const t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mfEl("dialog", { className: "mf-dlg poll-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const qIn = mfEl("input", { placeholder: "Ask a question", maxLength: 300, value: question || "", autocomplete: "off" });
  const answers = mfEl("div", { className: "poll-answers" });
  const addBtn = mfEl("button", { type: "button", className: "link-btn", textContent: "+ Add an answer" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const row = (v = "") => {
    const inp = mfEl("input", { placeholder: "Answer", maxLength: 100, value: v, autocomplete: "off" });
    const x = mfEl("button", { type: "button", className: "icon-btn", title: "Remove this answer" }, icon("x"));
    x.onclick = () => { if (answers.children.length > 2) { x.parentElement.remove(); sync(); } };
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim() && inp.parentElement === answers.lastElementChild && answers.children.length < POLL_MAX) { e.preventDefault(); addBtn.click(); } };
    answers.append(mfEl("div", { className: "poll-answer" }, inp, x));
    return inp;
  };
  const sync = () => {
    addBtn.hidden = answers.children.length >= POLL_MAX;
    for (const b of answers.querySelectorAll(".icon-btn")) b.disabled = answers.children.length <= 2;
  };
  addBtn.onclick = () => { row().focus(); sync(); };
  row(); row(); sync();
  const dur = mfEl("select", { className: "mf-select" });
  for (const [v, label] of [[0, "Never ends"], [1, "1 hour"], [4, "4 hours"], [8, "8 hours"], [24, "24 hours"], [72, "3 days"], [168, "1 week"]]) dur.append(mfEl("option", { value: String(v), textContent: label }));
  dur.value = "24";
  const multi = mfEl("input", { type: "checkbox" });
  const anon = mfEl("input", { type: "checkbox", className: "poll-anon-box" }); // off by default; not in a 1:1 DM (the other one would know)
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  form.append(
    mfEl("h3", { textContent: "Create a poll" }),
    mfEl("label", { className: "acc-field" }, mfEl("span", { textContent: "Question" }), qIn),
    mfEl("div", { className: "acc-field" }, mfEl("span", { textContent: "Answers (2 to 10)" }), answers, addBtn),
    mfEl("label", { className: "acc-field poll-dur" }, mfEl("span", { textContent: "Ends after" }), dur),
    mfEl("label", { className: "check" }, multi, mfEl("span", { textContent: "Allow more than one answer" })),
    s.dm && s.dm.kind === "dm" ? null : mfEl("label", { className: "check", title: POLL_ANON_INFO }, anon, mfEl("span", {}, mfEl("b", { textContent: "Anonymous poll" }), mfEl("br"),
      mfEl("small", { className: "muted", textContent: POLL_ANON_LINE + " Can't be changed after posting." }))),
    err,
    saveBar(mfEl("button", { className: "primary", type: "submit", textContent: "Post poll" }), { before: cancel, track: false }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = clean(qIn.value, 300);
    const a = [...answers.querySelectorAll("input")].map((i) => clean(i.value, 100)).filter(Boolean);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!q) return say("Write a question.");
    if (a.length < 2) return say("A poll needs at least two answers.");
    if (new Set(a.map((x) => x.toLowerCase())).size !== a.length) return say("Two answers are the same.");
    if (!(await ensureName())) return;
    const hours = Number(dur.value);
    const poll = { q, a, multi: multi.checked, end: hours ? Date.now() + hours * 3600e3 : null, ...(anon.checked ? { anon: true } : {}) };
    close();
    const t2 = thread ? curThread() : null;
    if (thread ? t2 !== t : (cur() !== s || !s.current)) return toast("The channel changed, poll not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: "📊 " + q, poll });
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  (qIn.value ? answers.querySelector("input") : qIn).focus();
}

function openChecklistDialog(k, title) {
  const thread = k === "thread";
  const s = thread ? T.s : cur();
  const t = thread ? curThread() : null;
  if (!s || (thread ? !t : !s.current)) return;
  if (thread && !canPostInThread(s, t, s.me)) return toast("This thread is closed");
  const dlg = mfEl("dialog", { className: "mf-dlg poll-dlg cl-dlg" });
  const close = () => { if (dlg.open) dlg.close(); dlg.remove(); };
  dlg.oncancel = (e) => { e.preventDefault(); close(); };
  const form = mfEl("form", { noValidate: true });
  const tIn = mfEl("input", { placeholder: "What is the list for?", maxLength: CL_TITLE, value: title || "", autocomplete: "off" });
  const items = mfEl("div", { className: "poll-answers" });
  const addBtn = mfEl("button", { type: "button", className: "link-btn", textContent: "+ Add an item" });
  const err = mfEl("p", { className: "acc-err", hidden: true });
  const sync = () => {
    addBtn.hidden = items.children.length >= CL_MAX;
    for (const b of items.querySelectorAll(".icon-btn")) b.disabled = items.children.length <= 1;
  };
  const row = (v = "", after = null) => {
    const inp = mfEl("input", { placeholder: "Item", maxLength: CL_ITEM, value: v, autocomplete: "off" });
    const x = mfEl("button", { type: "button", className: "icon-btn", title: "Remove this item" }, icon("x"));
    x.onclick = () => { if (items.children.length > 1) { x.parentElement.remove(); sync(); } };
    // Enter on the last item adds the next one; pasting several lines makes one item of each
    inp.onkeydown = (e) => { if (e.key === "Enter" && inp.value.trim() && inp.parentElement === items.lastElementChild && items.children.length < CL_MAX) { e.preventDefault(); addBtn.click(); } };
    inp.onpaste = (e) => {
      const lines = clLines(e.clipboardData && e.clipboardData.getData("text"));
      if (lines.length < 2) return;
      e.preventDefault();
      inp.value = lines[0];
      let at = inp.parentElement;
      for (const l of lines.slice(1)) { if (items.children.length >= CL_MAX) break; at = row(l, at).parentElement; }
      sync();
    };
    const r = mfEl("div", { className: "poll-answer" }, inp, x);
    if (after) after.after(r); else items.append(r);
    return inp;
  };
  addBtn.onclick = () => { row().focus(); sync(); };
  row(); row(); sync();
  const open = mfEl("input", { type: "checkbox", checked: true });
  const cancel = mfEl("button", { type: "button", className: "ghost", textContent: "Cancel" });
  cancel.onclick = close;
  form.append(
    mfEl("h3", { textContent: "Create a checklist" }),
    mfEl("label", { className: "acc-field" }, mfEl("span", { textContent: "Title" }), tIn),
    mfEl("div", { className: "acc-field" }, mfEl("span", { textContent: `Items (1 to ${CL_MAX})` }), items, addBtn),
    mfEl("label", { className: "check" }, open, mfEl("span", { textContent: "Anyone who can post here can add items" })),
    mfEl("p", { className: "muted cl-hint", textContent: "Everyone who can post here can tick and untick items. You and people with Manage messages can always add and remove items." }),
    err,
    saveBar(mfEl("button", { className: "primary", type: "submit", textContent: "Post checklist" }), { before: cancel, track: false }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const ttl = clean(tIn.value, CL_TITLE);
    const list = [...items.querySelectorAll("input")].map((i) => clean(i.value, CL_ITEM)).filter(Boolean).slice(0, CL_MAX);
    const say = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!ttl) return say("Give the checklist a title.");
    if (!list.length) return say("Write at least one item.");
    if (!(await ensureName())) return;
    const cl = { t: ttl, i: list, open: open.checked };
    close();
    const t2 = thread ? curThread() : null;
    if (thread ? t2 !== t : (cur() !== s || !s.current)) return toast("The channel changed, checklist not sent");
    sendOptimistic(s, thread ? { t } : { chId: s.current }, { k: "msg", t: clText(cl), cl });
  };
  dlg.append(form);
  document.body.append(dlg);
  dlg.showModal();
  (tIn.value ? items.querySelector("input") : tIn).focus();
}

return { openGifs, openInviteDialog, newPostDialog, cloneChannelFlow, exportChannelFlow, appearanceDialog, openPollDialog, openChecklistDialog };
});

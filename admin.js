// Hive admin page (setup-admin.sql). app.js loads this file (loadAdminJs) the first time Settings > My Account >
// Admin > Open admin page is used, and it uses app.js's helpers: mkEl, accountRpc, store, toast, copy,
// confirmBox, ask, hex, enc, DEMO and demoAdminAddToken.
//
// The admin token: 32 random bytes as 64 hex characters, made here in the browser. The database keeps only its
// SHA-256, which gets there when the person who runs the Hive pastes the one SQL line shown here into the Supabase
// SQL editor. No database function can add a token. In demo mode (?demo=<name>) a button stands in for the SQL editor.
// Where the browser keeps it (tokenStore): by default only this tab (sessionStorage "hive-admin-token"), because
// every 1vogada.github.io site shares this origin's localStorage. Only with "Remember the admin token on this
// device" on (localStorage "hive-admin-remember" = "1") is it also in localStorage. A token an older build left in
// localStorage without that switch moves into this tab's sessionStorage, and the localStorage copy goes.
//
// Nothing here polls: it loads when opened, after each action and on Refresh. A wrong token is counted by the
// database (10 in a row lock the admin functions for 15 minutes), so the page checks it once (hive_admin_check)
// before asking for anything else.
"use strict";
(() => {
  const TOKEN_KEY = "hive-admin-token", REMEMBER_KEY = "hive-admin-remember";
  const PAGE = 25, LOG_PAGE = 50;

  // ---- where the token lives: this tab (sessionStorage) unless remembered (then localStorage too).
  // Keys get app.js's ?demo=<name> prefix (userKey), so each demo person has their own.
  const key = (k) => (typeof userKey === "function" ? userKey(k) : k);
  const io = (st) => ({
    get: (k) => { try { return st().getItem(key(k)) || ""; } catch { return ""; } },
    set: (k, v) => { try { st().setItem(key(k), v); } catch {} },
    del: (k) => { try { st().removeItem(key(k)); } catch {} },
  });
  const tab = io(() => sessionStorage), dev = io(() => localStorage);
  const tokenStore = {
    remembered: () => dev.get(REMEMBER_KEY) === "1",
    get() {
      const old = dev.get(TOKEN_KEY);
      if (old && !this.remembered()) { if (!tab.get(TOKEN_KEY)) tab.set(TOKEN_KEY, old); dev.del(TOKEN_KEY); } // an older build's copy
      return tab.get(TOKEN_KEY) || (this.remembered() ? dev.get(TOKEN_KEY) : "");
    },
    set(t) { tab.set(TOKEN_KEY, t); if (this.remembered()) dev.set(TOKEN_KEY, t); },
    remember(on) {
      const t = this.get();
      if (on) { dev.set(REMEMBER_KEY, "1"); if (t) dev.set(TOKEN_KEY, t); }
      else { dev.del(REMEMBER_KEY); dev.del(TOKEN_KEY); }
    },
    forget() { tab.del(TOKEN_KEY); dev.del(TOKEN_KEY); dev.del(REMEMBER_KEY); },
  };
  const A = {
    dlg: null, body: null, refresh: null,
    token: "", who: "", err: "", setup: false, busy: false, seq: 0,
    q: "", off: 0, total: 0, accounts: [], tokens: [], log: [], logMore: false,
    made: null, // a token just made here: {token, hash, label}, shown once
    showSql: false,
  };

  // ---- pure helpers (tools/admin.test.mjs checks them)
  const TOKEN_RE = /^[0-9a-f]{64}$/;
  const cleanLabel = (s) => String(s ?? "").replace(/[^A-Za-z0-9 _.-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40) || "admin";
  // the one line for the SQL editor: only the hash, and a label that can't break out of its quotes
  function sqlLine(hash, label) {
    if (!TOKEN_RE.test(hash)) throw new Error("Bad token hash.");
    return `insert into public.hive_admin_tokens (token_hash, label) values ('${hash}', '${cleanLabel(label)}') on conflict (token_hash) do nothing;`;
  }
  async function sha256hex(s) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
  const isMissing = (e) => !!e && (["PGRST202", "42883"].includes(e.code) || /could not find the function/i.test(e.message || ""));
  const when = (t) => (t ? new Date(t).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");

  async function rpc(fn, args = {}) {
    try { return await accountRpc(fn, { p_admin: A.token, ...args }); }
    catch (e) {
      if (isMissing(e)) { A.setup = true; throw new Error("Server setup needed: setup-admin.sql hasn't been run on this Hive's database yet."); }
      throw e;
    }
  }

  // ---- loading: the check first (a wrong token would otherwise count once per call), then the rest
  async function loadAll({ keepLog = false } = {}) {
    const seq = ++A.seq;
    A.token = tokenStore.get();
    A.err = ""; A.setup = false;
    if (!A.token) { A.who = ""; return render(); }
    A.busy = true; render();
    try {
      const c = await rpc("hive_admin_check");
      if (seq !== A.seq) return;
      A.who = c.who;
      const [acc, tok, log] = await Promise.all([
        rpc("hive_admin_accounts", { p_search: A.q, p_offset: A.off, p_limit: PAGE }),
        rpc("hive_admin_tokens"),
        rpc("hive_admin_audit", { p_before: null, p_limit: keepLog ? Math.max(LOG_PAGE, A.log.length) : LOG_PAGE }),
      ]);
      if (seq !== A.seq) return;
      A.total = acc.total; A.accounts = acc.accounts || [];
      if (!A.accounts.length && A.off > 0 && A.total > 0) { A.off = Math.max(0, Math.floor((A.total - 1) / PAGE) * PAGE); return loadAll({ keepLog }); }
      A.tokens = tok.tokens || [];
      A.log = log.entries || [];
      A.logMore = A.log.length >= (keepLog ? Math.max(LOG_PAGE, A.log.length) : LOG_PAGE);
    } catch (e) {
      if (seq !== A.seq) return;
      A.who = ""; A.err = e.message;
    } finally {
      if (seq === A.seq) { A.busy = false; render(); }
    }
  }
  async function loadOlderLog(btn) {
    const last = A.log[A.log.length - 1];
    if (!last) return;
    btn.disabled = true;
    try {
      const r = await rpc("hive_admin_audit", { p_before: last.id, p_limit: LOG_PAGE });
      A.log.push(...(r.entries || []));
      A.logMore = (r.entries || []).length >= LOG_PAGE;
    } catch (e) { toast(e.message); }
    render();
  }

  // ---- actions: a confirm step, the call, then everything loads again
  async function act(fn, args, done) {
    try { const r = await rpc(fn, args); toast(done(r)); }
    catch (e) { toast(e.message); }
    await loadAll({ keepLog: true });
  }
  async function lockAcc(a) {
    const lock = !a.disabled;
    const ok = await confirmBox(lock
      ? { title: `Lock ${a.username}?`, text: "They're signed out everywhere and can't sign in, reset their password or use the account until you unlock it. Their messages and servers stay.", ok: "Lock account" }
      : { title: `Unlock ${a.username}?`, text: "They can sign in again with their password.", ok: "Unlock account" });
    if (ok) await act("hive_admin_set_locked", { p_username: a.username, p_locked: lock }, (r) => (r.locked ? `${r.username} is locked` : `${r.username} is unlocked`));
  }
  async function signOutAcc(a) {
    const ok = await confirmBox({ title: `Sign out ${a.username} everywhere?`, text: "Every device signed in to this account is signed out. They can sign in again with their password.", ok: "Sign out everywhere" });
    if (ok) await act("hive_admin_signout", { p_username: a.username }, (r) => `${r.username}: ${r.sessions} session(s) signed out`);
  }
  async function deleteAcc(a) {
    const typed = await ask({
      title: `Delete ${a.username}?`,
      hint: "This deletes the account: its sign-in, saved identity, server list, settings and its card in the friend directory. Messages stay (they're encrypted in their servers). This can't be undone. Type the username to confirm.",
      placeholder: a.username, ok: "Delete account", danger: true, max: 24,
    });
    if (typed == null) return;
    if (String(typed).trim().toLowerCase() !== a.username) { toast("The username didn't match. Nothing was deleted."); return; }
    await act("hive_admin_delete", { p_username: a.username, p_confirm: a.username }, (r) => `${r.username} was deleted`);
  }
  async function revokeTok(t) {
    const ok = await confirmBox({
      title: `Revoke admin token ${t.who}?`,
      text: t.mine ? "That's the token this device uses: the admin page stops working here (it forgets the token too). Make a new one to come back." : "Whoever has this token can't use the admin tools any more.",
      ok: "Revoke",
    });
    if (!ok) return;
    try {
      await rpc("hive_admin_revoke_token", { p_id: t.id });
      toast("Admin token revoked");
      if (t.mine) tokenStore.forget();
    } catch (e) { toast(e.message); }
    await loadAll({ keepLog: true });
  }

  // ---- the token on this device
  async function makeToken(labelInput) {
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await sha256hex(token);
    tokenStore.set(token);
    A.token = token; A.who = ""; A.err = "";
    A.made = { token, hash, label: cleanLabel(labelInput) };
    render();
  }
  function useToken(input) {
    const t = input.value.trim().toLowerCase();
    if (!TOKEN_RE.test(t)) { toast("An admin token is 64 characters, 0-9 and a-f."); return; }
    tokenStore.set(t);
    A.made = null; A.off = 0;
    loadAll();
  }
  async function forgetToken() {
    const ok = await confirmBox({ title: "Forget the admin token on this device?", text: "It's removed from this tab and from this browser's storage, and Remember is turned off. The token stays valid in the database (revoke it here first if nobody should use it any more). To use the admin page here again, paste the token or make a new one.", ok: "Forget it" });
    if (!ok) return;
    tokenStore.forget();
    Object.assign(A, { token: "", who: "", made: null, showSql: false, accounts: [], tokens: [], log: [], total: 0, off: 0 });
    render();
  }

  // ---- drawing
  const h4 = (text) => mkEl("h4", { text });
  const btn = (text, onclick, cls = "") => mkEl("button", { type: "button", class: cls, text, onclick });
  const codeBox = (text, msg) => mkEl("div", { class: "adm-copy" }, mkEl("code", { class: "adm-code", text }), btn("Copy", () => copy(text, msg)));
  // "Remember the admin token on this device": off by default, never decided for the user
  function rememberRow() {
    const guest = typeof GUEST !== "undefined" && GUEST;
    const cb = mkEl("input", { type: "checkbox", id: "admRemember", checked: !guest && tokenStore.remembered(), disabled: guest });
    cb.onchange = () => {
      tokenStore.remember(cb.checked);
      toast(cb.checked ? "The admin token is remembered on this device" : "The admin token is kept in this tab only");
    };
    return mkEl("div", { class: "adm-remember" },
      mkEl("label", { class: "check", for: "admRemember" }, cb, mkEl("span", { text: "Remember the admin token on this device" })),
      mkEl("p", { class: "adm-meta", text: guest
        ? "Not in a guest tab: it keeps the token in this tab only."
        : "Off: only this tab keeps it; paste it again after closing the tab. On: it stays in this browser's storage, which every other 1vogada.github.io site can read too." }));
  }

  function tokenSection() {
    const sec = mkEl("section", { class: "adm-sec" }, h4("Admin token"));
    if (A.made) {
      const m = A.made;
      sec.append(
        mkEl("p", { text: (tokenStore.remembered() ? "Your new admin token. It's remembered on this device. " : "Your new admin token. Only this tab keeps it (unless you turn on Remember below): copy it now, a password manager is a good place, so you can paste it again later or on another device. ") + "You won't see it again here." }),
        codeBox(m.token, "Admin token copied"),
        mkEl("p", { text: DEMO
          ? "On a real Hive you'd now paste this line into Supabase > SQL Editor and run it. In this demo the button below does that."
          : "Now paste this line into Supabase > SQL Editor and press Run. It holds only the token's hash, never the token." }),
        codeBox(sqlLine(m.hash, m.label), "SQL line copied"),
        mkEl("div", { class: "adm-btns" },
          DEMO && btn("Add it to the demo database", () => { try { demoAdminAddToken(m.hash, m.label); toast("Added to the demo database"); } catch (e) { toast(e.message); } }),
          btn("Done: check the token", () => { A.made = null; loadAll(); }, "primary")),
        rememberRow());
      return sec;
    }
    if (!A.token) {
      const input = mkEl("input", { type: "password", autocomplete: "off", spellcheck: false, placeholder: "64 characters, 0-9 and a-f", "aria-label": "Admin token" });
      input.setAttribute("autocapitalize", "none");
      const label = mkEl("input", { type: "text", maxLength: 40, placeholder: "Name for it, like: my laptop", "aria-label": "Name for the new admin token" });
      sec.append(
        mkEl("p", { text: "No admin token in this tab. Paste one you made before:" }),
        mkEl("form", { class: "adm-search", onsubmit: (e) => { e.preventDefault(); useToken(input); } }, input, mkEl("button", { type: "submit", class: "primary", text: "Use it" })),
        mkEl("p", { text: "Or make a new one. You'll get one line to paste into the Supabase SQL editor; the database only ever sees the token's hash." }),
        mkEl("form", { class: "adm-search", onsubmit: (e) => { e.preventDefault(); makeToken(label.value); } }, label, mkEl("button", { type: "submit", text: "Make an admin token" })),
        rememberRow());
      return sec;
    }
    if (A.who) sec.append(mkEl("p", { text: `${tokenStore.remembered() ? "This device" : "This tab"} uses admin token ${A.who}.` }));
    else if (A.busy) sec.append(mkEl("p", { class: "adm-meta", text: "Checking the token…" }));
    else {
      sec.append(mkEl("p", { class: "adm-err", text: A.err || "The token wasn't checked yet." }));
      if (!A.setup) sec.append(mkEl("p", { class: "adm-meta", text: "Just made it? Paste its SQL line into Supabase > SQL Editor first (Show the SQL line), then Try again." }));
    }
    if (A.showSql) {
      const line = mkEl("div", { class: "adm-meta", text: "…" });
      sec.append(line);
      sha256hex(A.token).then((h) => { line.replaceWith(codeBox(sqlLine(h, "admin"), "SQL line copied")); });
    }
    sec.append(mkEl("div", { class: "adm-btns" },
      !A.who && !A.busy && btn("Try again", () => loadAll(), "primary"),
      btn(A.showSql ? "Hide the SQL line" : "Show the SQL line", () => { A.showSql = !A.showSql; render(); }),
      btn("Forget the admin token on this device", forgetToken, "us-danger")),
      rememberRow());
    return sec;
  }

  function accountsSection() {
    const sec = mkEl("section", { class: "adm-sec" }, h4("Accounts"));
    const q = mkEl("input", { type: "search", value: A.q, maxLength: 24, placeholder: "Search usernames", "aria-label": "Search usernames", spellcheck: false });
    q.setAttribute("autocapitalize", "none");
    sec.append(mkEl("form", { class: "adm-search", role: "search", onsubmit: (e) => { e.preventDefault(); A.q = q.value.trim().toLowerCase(); A.off = 0; loadAll({ keepLog: true }); } },
      q, mkEl("button", { type: "submit", text: "Search" })));
    const from = A.total ? A.off + 1 : 0, to = A.off + A.accounts.length;
    sec.append(mkEl("div", { class: "adm-pager" },
      mkEl("span", { class: "adm-meta", text: A.total ? `${from}-${to} of ${A.total} account${A.total === 1 ? "" : "s"}${A.q ? ` with "${A.q}"` : ""}` : A.q ? `No accounts with "${A.q}"` : "No accounts yet" }),
      mkEl("span", { class: "adm-btns" },
        btn("Previous", () => { A.off = Math.max(0, A.off - PAGE); loadAll({ keepLog: true }); }, A.off > 0 ? "" : "adm-hide"),
        btn("Next", () => { A.off += PAGE; loadAll({ keepLog: true }); }, to < A.total ? "" : "adm-hide"))));
    const list = mkEl("div", { class: "adm-list" });
    for (const a of A.accounts) {
      const pills = [];
      if (a.disabled) pills.push(usPillA("Locked by admin", "bad"));
      if (a.locked_until) pills.push(usPillA("Wrong-password lockout until " + new Date(a.locked_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "warn"));
      if (a.kdf === 1) pills.push(usPillA("Old sign-in"));
      if (a.in_directory) pills.push(usPillA("In friend directory"));
      const meta = [`Created ${when(a.created_at)}`, `last sign-in ${when(a.last_sign_in)}`, `${a.sessions} session${a.sessions === 1 ? "" : "s"}`];
      if (a.disabled && a.disabled_at) meta.push(`locked ${when(a.disabled_at)}`);
      if (a.former && a.former.length) meta.push("was " + a.former.join(", "));
      list.append(mkEl("div", { class: "adm-acc" },
        mkEl("div", { class: "adm-acc-top" }, mkEl("b", { text: a.username }), ...pills),
        mkEl("div", { class: "adm-meta", text: meta.join(" · ") }),
        mkEl("div", { class: "adm-btns" },
          btn(a.disabled ? "Unlock" : "Lock", () => lockAcc(a)),
          btn("Sign out everywhere", () => signOutAcc(a)),
          btn("Delete…", () => deleteAcc(a), "us-danger"))));
    }
    sec.append(list);
    return sec;
  }
  const usPillA = (text, kind = "") => mkEl("span", { class: "us-pill" + (kind ? " " + kind : ""), text });

  function tokensSection() {
    const sec = mkEl("section", { class: "adm-sec" }, h4("Admin tokens"),
      mkEl("p", { class: "adm-meta", text: "Only their hashes are in the database. New ones can only be added in the SQL editor." }));
    for (const t of A.tokens) {
      sec.append(mkEl("div", { class: "adm-acc" },
        mkEl("div", { class: "adm-acc-top" }, mkEl("b", { text: t.label || "admin" }), mkEl("code", { text: t.who }), t.mine && usPillA("This device", "ok")),
        mkEl("div", { class: "adm-meta", text: `Added ${when(t.created_at)} · last used ${when(t.last_used_at)}` }),
        mkEl("div", { class: "adm-btns" }, btn("Revoke…", () => revokeTok(t), "us-danger"))));
    }
    return sec;
  }

  const ACTIONS = { lock: "locked", unlock: "unlocked", signout: "signed out", delete: "deleted", "revoke token": "revoked admin token", lockout: "locked the admin tools" };
  function logSection() {
    const sec = mkEl("section", { class: "adm-sec" }, h4("Audit log"));
    if (!A.log.length) { sec.append(mkEl("p", { class: "adm-meta", text: "Nothing yet." })); return sec; }
    const ul = mkEl("ul", { class: "adm-log" });
    for (const e of A.log) {
      ul.append(mkEl("li", {},
        mkEl("span", { class: "adm-meta", text: when(e.at) }), " ",
        mkEl("code", { text: e.who }), " ",
        mkEl("span", { text: (ACTIONS[e.action] || e.action) + (e.target ? " " + e.target : "") + (e.detail ? " (" + e.detail + ")" : "") })));
    }
    sec.append(ul);
    if (A.logMore) sec.append(mkEl("div", { class: "adm-btns" }, btn("Older entries", (ev) => loadOlderLog(ev.currentTarget))));
    return sec;
  }

  function render() {
    if (!A.body) return;
    const keep = A.dlg.scrollTop;
    A.body.textContent = "";
    A.refresh.disabled = A.busy || !A.token;
    A.body.append(mkEl("p", { class: "adm-meta", text: "For the person who runs this Hive. See the accounts, lock or delete one, sign it out everywhere. Every change is in the audit log below. Messages are encrypted and never readable here." }));
    if (A.setup) A.body.append(mkEl("p", { class: "adm-err", text: A.err }));
    else A.body.append(tokenSection());
    if (A.who) A.body.append(accountsSection(), tokensSection(), logSection());
    if (A.busy && A.who) A.body.prepend(mkEl("p", { class: "adm-meta", role: "status", text: "Loading…" }));
    A.dlg.scrollTop = keep;
  }

  function css() {
    if (document.getElementById("adminCss")) return;
    const st = document.createElement("style");
    st.id = "adminCss";
    st.textContent = `
dialog.adm-dlg { width: min(720px, calc(100vw - 16px)); max-width: none; max-height: calc(100dvh - 16px); overflow-y: auto; padding: 0; }
.adm-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--panel); border-bottom: 1px solid var(--line); }
.adm-head h3 { flex: 1; margin: 0; }
.adm-body { padding: 14px; display: flex; flex-direction: column; gap: 14px; }
.adm-body p { margin: 0 0 8px; }
.adm-dlg button { min-height: 36px; }
.adm-dlg input:not([type="checkbox"]) { margin: 0; min-height: 36px; }
.adm-sec { border: 1px solid var(--line); border-radius: 10px; padding: 12px; min-width: 0; }
.adm-sec h4 { margin: 0 0 8px; font-size: 15px; }
.adm-btns { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.adm-search { display: flex; gap: 8px; margin: 0 0 10px; }
.adm-search input { flex: 1; min-width: 0; }
.adm-pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.adm-acc { display: flex; flex-direction: column; gap: 6px; padding: 10px 0; border-top: 1px solid var(--line); min-width: 0; }
.adm-list .adm-acc:first-child, .adm-sec > p + .adm-acc { border-top: 0; }
.adm-acc-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; overflow-wrap: anywhere; }
.adm-meta { font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
.adm-err { color: var(--bad); overflow-wrap: anywhere; }
.adm-copy { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 10px; }
.adm-code { flex: 1; min-width: 0; display: block; font: 13px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; padding: 8px 10px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line); word-break: break-all; user-select: all; }
.adm-log { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 14px; overflow-wrap: anywhere; }
.adm-hide { visibility: hidden; }
.adm-remember { margin-top: 12px; }
.adm-remember .check { margin: 0 0 2px; min-height: 32px; align-items: center; }
.adm-remember .check input { margin: 0; width: 20px; height: 20px; }
@media (max-width: 520px) { .adm-copy { flex-direction: column; align-items: stretch; } .adm-btns button { flex: 1 1 auto; } }
`;
    document.head.append(st);
  }

  function ensureDlg() {
    if (A.dlg) return;
    css();
    const dlg = mkEl("dialog", { id: "dlgAdmin", class: "adm-dlg", "aria-labelledby": "admTitle" });
    A.refresh = btn("Refresh", () => loadAll({ keepLog: true }));
    dlg.append(
      mkEl("div", { class: "adm-head" }, mkEl("h3", { id: "admTitle", text: "Admin" }), A.refresh,
        mkEl("button", { type: "button", class: "ghost", text: "✕", title: "Close", "aria-label": "Close", onclick: () => dlg.close() })),
      A.body = mkEl("div", { class: "adm-body" }));
    dlg.addEventListener("close", () => { A.made = null; A.showSql = false; }); // a new token is shown only once
    A.dlg = dlg;
    document.body.append(dlg);
  }

  function open() {
    ensureDlg();
    if (!A.dlg.open) A.dlg.showModal();
    loadAll();
  }

  window.hiveAdmin = { open, sqlLine, cleanLabel, tokenStore };
})();

// somebody who writes in many chats at once, at random: words, replies, edits, files (also ones that take a while to be made ready), what is picked with
// ⏰ ✨ ⏱, and in between other channels, servers, threads, a direct message, the chat beside, a narrow window, another tab that writes and sends, too.
// Meanwhile somebody else deletes, hides and closes what they write in, takes messages away, gives them a timeout, throws them out, also while a message
// is on its way. The internet is gone for a while, or the server is down, and now and then a message gets there and nobody hears of it. After each step
// everything is compared with a model that doesn't ask the app what it thinks: what each message box shows, the messages of every chat, what could be copied
// when a chat went away. In the end the others must have the same messages of mine as I do. So nothing gets lost, and nothing goes out twice, in another chat
// or after it was deleted. (Step by step, one thing at a time: drafts.mjs, unsent.mjs, kept.mjs)
//   node tools/bench/flows.mjs <url> random                           a few hundred steps, always the same ones (about a minute)
//   SEEDS=1-40 STEPS=500 node tools/bench/flows.mjs <url> random      other ones. Who fails says the number and the last steps before it
const { SEEDS = "", STEPS = "", KIND = "" } = process.env;
const KINDS = { plain: {}, "drafts aren't kept": { drafts: false }, "a protected server": { protect: true } };
const seeds = (x) => x.split(",").flatMap((r) => { const [a, b = a] = r.split("-").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });

// runs inside the app (as text: it can't use anything of this file)
function player({ seed, drafts, home, ids, dm }) {
  let x = (seed * 7919) % 2147483647, n = 0, doing = "", gate = null, asked = null, tidy = null, flying = []; // (flying: messages that wait for their files, [{m, y, v: its server}])
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647, odds = (p) => rnd() < p, pick = (l) => l[Math.floor(rnd() * l.length)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await wait(10); } return true; };
  const hist = [], bad = [], fail = (what) => { bad.push(what); };
  prefs.chat.drafts = drafts; prefs.chat.confirmDel = true;
  let copied = null; navigator.clipboard.writeText = async (t) => { copied = t; };
  // a file is made ready at once, or (gate) when I say so: raw are those that aren't. The addresses of the pictures that wait are counted
  const ready = cleanedFile, raw = new Set(); cleanedFile = async (f) => { if (gate) await gate.on; return ready(f); };
  const urls = new Map(), mk = URL.createObjectURL.bind(URL), rm = URL.revokeObjectURL.bind(URL); URL.createObjectURL = (b) => { const u = mk(b); if (/^f\d+\.png$/.test(b.name || "")) urls.set(u, b.name); return u; }; URL.revokeObjectURL = (u) => { urls.delete(u); rm(u); };
  // the connection: "" (there), "off" or "down" (the server doesn't answer). lose: the next message gets there, but neither I nor the others hear of it
  let net = "", lose = false; demoNet = () => { if (net) throw net === "off" ? new TypeError("Failed to fetch") : Object.assign(new Error("The database is unavailable right now"), { code: "hive-brake", hint: "hive-brake" }); };
  const ins = demoInsert; demoInsert = (...a) => { if (!lose) return ins(...a); lose = false; const BC = window.BroadcastChannel; window.BroadcastChannel = class { postMessage() {} close() {} }; try { ins(...a); } finally { window.BroadcastChannel = BC; } throw new TypeError("Failed to fetch"); };
  const cv = document.createElement("canvas"); cv.width = 40; cv.height = 30; cv.getContext("2d").fillRect(0, 0, 40, 30); const PIC = Uint8Array.from(atob(cv.toDataURL("image/png").split(",")[1]), (c) => c.charCodeAt(0));

  // ---- the model: a chat → what should be there. t: the words of the next message, re: what it answers {id}, edit {id, was, t}, f: its files, later, ef, ttl:
  // what was picked, rows and sched: its messages, also those that wait, are in red or were called off. early: written before the chat could be loaded. ghosts:
  // deleted, and they had got there already (so they are deleted once I hear of it)
  const M = new Map(), none = () => ({ t: "", re: null, edit: null, f: [], later: 0, ef: "", ttl: false });
  const at = (s, chId, th = "") => { const key = [s.id, chId, th].join("/"); if (!M.has(key)) M.set(key, { key, sid: s.id, chId, th, ...none(), rows: null, sched: [], early: [], ghosts: [] }); return M.get(key); };
  const srv = (m) => S.servers.get(m.sid), thr = (m) => { const s = srv(m); return (m.th && s && s.thr && s.thr.byId.get(m.th)) || null; }, there = (m) => { const s = srv(m); return !!s && s.channels.has(m.chId) && (!m.th || (!!thr(m) && !thr(m).gone)); };
  const anyBox = (m) => (!there(m) ? null : m.th ? thr(m).box : boxFor(srv(m), m.chId)), boxOfChat = (m) => { const b = anyBox(m); return b && b.loaded ? b : null; };
  const nm = (m) => { const s = srv(m); return (s ? (s.dm ? "DM" : s.name) : "?") + "#" + ((s && s.channels.get(m.chId)) || {}).name + (m.th ? "~" + (thr(m) || {}).name : ""); };
  const mayNot = (m) => { const s = srv(m); return !there(m) || !!postNo(s, thr(m), m.chId) || slowLeft(s, m.chId, thr(m)) > 0; }; // (what one may do isn't what is tested here)
  const EL = { main: { ta: "text", form: "composer", tray: "tray", bar: "composeBar", later: "laterBtn", ef: "effectBtn", ttl: "disappearBtn" }, split: { ta: "splitText", form: "splitForm", tray: "splitTray", bar: "splitBar", line: "splitPicks" }, thread: { ta: "tText", form: "tComposer", tray: "tTray", bar: "tComposeBar", later: "tLaterBtn", ef: "tEffectBtn", ttl: "tDisappearBtn" } };
  const on = (id) => { const e = $(id); return e && e.getClientRects().length ? e : null; };
  // which chat each box is for: what is open
  const open = () => { const s = cur(), t = curThread(), v = S.servers.get(SP.sid), a = T.aside; return { main: s && s.current ? at(s, s.current) : null, split: v && !(v === s && s.current === SP.chId) ? at(v, SP.chId) : null, thread: t ? at(T.s, t.chId, t.id) : a && a.s === s && s.current === a.chId ? at(a.s, a.chId, a.th.id) : null }; };
  const usable = () => { const o = open(); return Object.keys(EL).filter((k) => o[k] && on(EL[k].form) && !$(EL[k].ta).disabled); };
  const words = (m) => (m.edit ? m.edit.t : m.t);

  // ---- what is on the screen, and what should be
  const seen = (k) => { const e = EL[k], tray = on(e.tray), bar = on(e.bar), line = e.line && on(e.line) ? on(e.line).firstChild.textContent : ""; return [$(e.ta).value, tray ? [...tray.querySelectorAll(".tray-name")].map((y) => y.textContent).join() : "", bar ? (/^Edit/.test(bar.innerText) ? "edit" : "reply") : "",
    (e.line ? [/goes out/.test(line) && "later", (/comes with (\w+)/.exec(line) || [])[1], /disappears/.test(line) && "timer"] : [$(e.later).classList.contains("on") && "later", (/comes with (\w+)/.exec($(e.ef).title) || [])[1], $(e.ttl).classList.contains("on") && "timer"]).filter(Boolean).join(), $(e.form).querySelector(".send").getAttribute("aria-label")].join(" | "); };
  const wanted = (k, m) => [words(m), m.edit ? "" : m.f.join(), m.edit ? "edit" : m.re ? "reply" : "", (k === "split" && m.edit ? [] : [m.later && "later", m.ef, m.ttl && "timer"]).filter(Boolean).join(), m.later && !m.edit ? "Schedule" : "Send"].join(" | ");
  const filesOf = (r) => (!r.local ? r.files : r.send.attach.length ? r.send.attach : r.send.payload.f || []).map((f) => f.name);
  const said = (r) => (r.deleted ? "deleted" : `${r.t}[${filesOf(r).join()}]${r.re ? "→" + r.re : ""}${mfxOf(r) ? "*" + mfxOf(r) : ""}${(r.local ? r.send.left : r.exp) ? "⏱" : ""}`), says = (y) => (y.del ? "deleted" : `${y.t}[${y.f.join()}]${y.re ? "→" + y.re.id : ""}${y.ef ? "*" + y.ef : ""}${y.ttl ? "⏱" : ""}`);
  // (not in which order: a line can overtake a picture that is still being uploaded)
  const less = (a, b) => { const l = [...b]; return a.filter((z) => { const i = l.indexOf(z); if (i >= 0) l.splice(i, 1); return i < 0; }); };
  function misplaced() { for (const m of M.values()) { const b = boxOfChat(m); if (!b || !m.rows) continue; const got = [...b.rows.map((r) => (r.local && r.send.payload.at ? "later: " : "") + said(r)), ...[...(b.later || new Map()).values()].map((r) => "later: " + said(r))], want = [...m.rows.map(says), ...m.sched.map((y) => "later: " + says(y))];
    const no = less(want, got), odd = less(less(got, want), m.ghosts); if (no.length || odd.length) return { chat: nm(m), "should be there": no, "is there": odd }; } return null; }
  async function check() {
    const o = open();
    for (const [k, e] of Object.entries(EL)) {
      const m = o[k];
      if (!on(e.form)) { const left = [e.tray, e.bar, e.line].filter((id) => id && on(id)); if (left.length) fail({ box: k, "no box, but": left }); continue; }
      if (!m) { fail({ box: k, "is there": "without a chat" }); continue; }
      const got = seen(k), want = wanted(k, m); if (got !== want) fail({ box: k, chat: nm(m), "should show": want, shows: got });
    }
    if (!(await until(() => !misplaced(), 1500))) fail(misplaced());
    for (const s of S.servers.values()) for (const b of [...s.msgs.values(), ...[...s.thr.byId.values()].map((t) => t.box)]) clearTimeout(b.obTimer); // (what waits is tried again when I say so)
    for (const m of M.values()) { const b = boxOfChat(m); if (b && !m.rows) { m.rows = b.rows.filter((r) => !r.local).map((r) => ({ id: r.id, t: r.t, f: filesOf(r), re: r.re ? { id: r.re } : null, ef: r.mfx || "", ttl: !!r.exp, del: r.deleted }));
      for (const y of m.early.splice(0)) { const i = m.rows.findIndex((z) => !("box" in z) && says(z) === says(y)); if (i < 0) m.rows.push(y); else m.rows[i] = Object.assign(y, { id: m.rows[i].id }); } } else if (b) for (const y of m.rows) if (!y.id) y.id = (b.rows.find((r) => !r.local && said(r) === says(y) && !m.rows.some((z) => z.id === r.id)) || {}).id || ""; }
    const held = [...M.values()].flatMap((m) => m.f.filter((f) => /png$/.test(f) && !raw.has(f))).sort().join(), kept = [...urls.values()].sort().join(); if (held !== kept) fail({ "pictures in memory": kept, "should be": held });
    if (document.querySelector("dialog[open]")) { fail({ "a window is open": document.querySelector("dialog[open]").innerText.slice(0, 80) }); }
  }
  // after a step: other chats are in the boxes now. Without "Keep drafts" one that is in no box any more is empty
  let was = open();
  function moved() {
    const now = open(), all = Object.values(now);
    if (!drafts) for (const m of M.values()) if (!all.includes(m)) Object.assign(m, none());
    was = now;
  }
  const waiting = (l) => l.some((a) => a.wait), settle = () => until(() => ![...DRAFTS.values()].some((d) => d.go || (!gate && waiting(d.files)))), delivered = () => until(() => ![...M.values()].some((m) => { const b = boxOfChat(m); return b && b.rows.some((r) => isSaving(r) || (r.local && r.state === "sending" && !(gate && waiting(r.send.attach)))); }));

  // ---- a message goes out: all of it leaves the box at once, also when its files aren't ready
  function goes(m) {
    const t = m.t.trim(), { f, re, ef, ttl, later } = m, up = f.some((z) => raw.has(z));
    if (mayNot(m) || (!t && !f.length)) return;
    const y = { id: "", t, f, re, ef, ttl, later, box: m.t }; (later ? m.sched : m.rows || m.early).push(y); if (up) flying.push({ m, y, v: srv(m) });
    Object.assign(m, none(), { edit: m.edit }); return y;
  }
  // called off: all that is in y is in the box of its chat again. When something else is in there it stays where it is
  function comes(m, y) {
    if (m.t.trim() || m.re || m.edit || m.f.length || m.later || m.ef || m.ttl) return;
    const r = y.re && boxOfChat(m).byId.get(y.re.id); // (what it answers may be gone by now)
    drop(m, y); Object.assign(m, { t: y.box, f: y.f, re: r && r.deleted ? null : y.re, ef: y.ef, ttl: y.ttl, later: y.later });
  }
  const drop = (m, y) => { const l = [m.rows, m.early, m.sched].find((z) => z && z.includes(y)); l.splice(l.indexOf(y), 1); };
  const deleted = (m, y) => { drop(m, y); if (y.lost) m.ghosts.push(...["deleted", says(y)].map((w) => (y.later ? "later: " : "") + w)); }; // (by me, before it was out)
  // a message of mine that isn't out, by its row, and one of the buttons under such a one, in a chat that is open: [its box, chat, message, button]
  const mineAs = (m, r) => [...(m.rows || []), ...m.early, ...m.sched].find((z) => !z.id && says(z) === said(r)), unsent = (m) => { const b = anyBox(m); return b ? b.rows.filter((r) => r.local) : []; };
  const waits = () => [...M.values()].flatMap((m) => unsent(m).filter((r) => r.state === "queued").map((r) => [m, r])), openIn = (v, c) => Object.values(open()).some((m) => m && m.sid === v.id && m.chId === c.id);
  function under(sel, test = () => true) {
    const k = pick(usable()), m = k && open()[k], b = k && pick([...$({ main: "log", split: "splitLog", thread: "threadLog" }[k]).querySelectorAll(sel)].filter((y) => test(y.textContent) && boxOfChat(m).byId.has(y.closest(".msg").dataset.id))); if (!b) return null; // (one that was called off a moment ago may still be drawn)
    const r = boxOfChat(m).byId.get(b.closest(".msg").dataset.id), y = mineAs(m, r); if (!y) fail({ "not out yet, but not of mine": said(r) }); return y ? [k, m, y, b, r] : null;
  }
  const key = (k, y, more = {}) => $(EL[k].ta).dispatchEvent(new KeyboardEvent("keydown", { key: y, bubbles: true, cancelable: true, ...more }));
  // what the other tab does with the draft of chat m: o is in localStorage then, or nothing is (it was sent there)
  function elsewhere(m, o) { draftsKeep(); const name = "hive-draft-" + (m.th ? `t-${m.sid}-${m.th}` : `${m.sid}-${m.chId}`), v = o && JSON.stringify({ ...o, at: Date.now() + n }); if (v) store.set(name, v); else store.del(name); dispatchEvent(new StorageEvent("storage", { key: userKey(name), newValue: v, storageArea: localStorage })); Object.assign(m, none(), { edit: m.edit, f: m.f }, o || {}); }
  const nowIs = (m, r) => ((m.rows || []).find((y) => y.id === r.id) || r).t; // (r may not have its new words yet)
  const rowIn = (m, test) => { const b = boxOfChat(m), l = b ? b.rows.filter((r) => !r.local && !r.deleted && test(r)) : []; return l.length ? pick(l.slice(-6)) : null; };
  const forget = (m, id) => { if (m.re && m.re.id === id) m.re = null; if (m.edit && m.edit.id === id) m.edit = null; }, V = () => ids.map((id) => S.servers.get(id)).filter(Boolean), chans = (v) => [...v.channels.values()].filter((c) => canSee(v, c.id)), threads = () => V().flatMap((v) => [...v.thr.byId.values()].filter((t) => chans(v).some((c) => c.id === t.chId) && !t.gone).map((t) => [v, t]));
  // what I do. Each says what it did, or nothing when it couldn't
  const mine = {
    channel: () => { const s = cur(), c = s && !s.dm && pick(chans(s)); if (!c) return; const li = [...document.querySelectorAll("#channelList li[data-channel]")].find((l) => l.dataset.channel === c.id); if (!li) return; li.click(); return c.name; },
    above: () => { const k = pick(usable()); if (!k) return; key(k, odds(0.5) ? "ArrowUp" : "ArrowDown", { altKey: true }); return "with Alt+arrow"; },
    server: () => { const v = pick(V()), b = v && document.querySelector(`#serverList .rail-btn[data-server="${v.id}"]`); if (!b) return; b.click(); return v.name; },
    go: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; openServer(v.id, c.id); return v.name + "#" + c.name; },
    home: () => { openHome(); return "opened"; },
    dm: () => { if (!S.servers.get(dm)) return; openServer(dm); return "opened"; },
    back: async () => { const h = history.state && history.state.hiveIdx; if (!h) return; history.back(); await wait(40); return "in the browser"; },
    beside: () => { const v = pick([...V(), S.servers.get(dm)]), c = v && pick(chans(v)); if (!c) return; openSplit(v, c.id); return v.name + "#" + c.name; },
    keep: () => { const s = cur(); if (!s || !s.current) return; openSplit(s, s.current); return "this one beside"; },
    swap: () => { if (!on("splitSwap")) return; $("splitSwap").click(); return "the two"; },
    shut: () => { if (!on("splitX")) return; $("splitX").click(); return "the one beside"; },
    narrow: async () => { const st = $("app").style; st.width = st.width ? "" : "760px"; await wait(60); return st.width ? "window" : "no more"; },
    thread: () => { const p = pick(threads()); if (!p) return; openThread(p[0], p[1].id); return p[0].name + "~" + p[1].name; },
    unthread: () => { if (!on("threadX")) return; $("threadX").click(); return "closed"; },
    goon: async () => { const b = [...document.querySelectorAll(".age-gate button")].find((y) => y.textContent === "Continue" && y.getClientRects().length); if (!b) return; b.click(); await wait(40); return "behind the warning"; },
    words: () => { const k = pick(usable()); if (!k) return; const m = open()[k], ta = $(EL[k].ta), w = "w" + ++n, front = odds(0.15); ta.value = front ? w + " " + ta.value : ta.value + " " + w; ta.dispatchEvent(new Event("input", { bubbles: true })); if (m.edit) m.edit.t = ta.value; else m.t = ta.value; return k + " " + w; },
    empty: () => { const k = pick(usable()), m = k && open()[k]; if (!k || !words(m)) return; const ta = $(EL[k].ta); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); if (m.edit) m.edit.t = ""; else m.t = ""; return k; },
    file: async () => { const k = pick(usable()), m = k && open()[k]; if (!k || m.f.length > 7) return; const l = Array.from({ length: odds(0.3) ? 2 : 1 }, () => "f" + ++n + (odds(0.7) ? ".png" : ".txt")); addFiles(l.map((f) => (/png$/.test(f) ? new File([PIC], f, { type: "image/png" }) : new File([f], f, { type: "text/plain" }))), $(EL[k].ta)); if (m.edit) return k + " (not while an edit is on)"; m.f.push(...l); if (gate) for (const f of l) raw.add(f); return k + " " + l; },
    unfile: () => { const k = pick(usable()), l = k && on(EL[k].tray) ? [...$(EL[k].tray).querySelectorAll(".tray-x")] : []; if (!l.length) return; const i = Math.floor(rnd() * l.length); l[i].click(); return k + " " + open()[k].f.splice(i, 1); },
    reply: () => { const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, () => true); if (!r) return; startReply(r); m.edit = null; m.re = { id: r.id }; return k; },
    edit: () => { const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, (y) => canEdit(srv(m), y)); if (!r) return; startEdit(r); if (!m.edit || m.edit.id !== r.id) m.edit = { id: r.id, was: nowIs(m, r), t: nowIs(m, r) }; return k; },
    up: () => { const k = pick(usable()), m = k && open()[k], b = k && boxOfChat(m); if (!b || $(EL[k].ta).value) return; const r = b.rows.findLast((y) => y.s === srv(m).me && !y.deleted); key(k, "ArrowUp"); if (r && canEdit(srv(m), r) && (!m.edit || m.edit.id !== r.id)) m.edit = { id: r.id, was: nowIs(m, r), t: nowIs(m, r) }; return k + " in the empty box"; },
    esc: () => { const k = pick(usable()), m = k && open()[k]; if (!k) return; key(k, "Escape"); if (m.edit) m.edit = null; else if (m.re) m.re = null; else m.f = []; return k; },
    pick: async () => { const k = pick(usable()), m = k && open()[k]; if (!k) return; if (k === "split") { const b = on("splitPicks") && $("splitPicks").querySelector("button"); if (!b) return; b.click(); Object.assign(m, { later: 0, ef: "", ttl: false }); return "split nothing"; }
      const [w, v, l] = pick([["later", ++n, "In 1 hour"], ["ef", "hearts", "Hearts"], ["ef", "confetti", "Confetti"], ["ef", "", "No effect"], ["ttl", true, "After 1 hour"], ["ttl", false, "Don't disappear"]]); $(EL[k][w]).click(); await wait(0); const i = menuEl && [...menuEl.querySelectorAll(".mn-i")].find((y) => y.textContent.includes(l)); if (!i) return fail({ "not in the menu": l }); i.click(); await wait(0); m[w] = v; return `${k} ${l}`; },
    send: async () => { const k = pick(usable()), m = k && open()[k]; if (!k || (net && m.edit)) return; const e = m.edit, y = e && (m.rows || []).find((z) => z.id === e.id); $(EL[k].form).requestSubmit(); if (!e) { const w = m.f.some((f) => raw.has(f)); goes(m); return k + (w ? " (its files aren't ready)" : ""); }
      if (!e.t.trim() && y && !y.f.length) { if (!(await until(() => $("dlgConfirmCancel") && on("dlgConfirmCancel"), 1000))) fail({ "an edit saved empty": "nothing asks" }); else $("dlgConfirmCancel").click(); await wait(60); return k + " an emptied edit: not deleted after all"; }
      if (postNo(srv(m), thr(m), m.chId)) return k + " an edit, not allowed"; if (y) y.t = e.t.trim(); m.edit = null; return k + " an edit"; },
    slow: () => { if (gate) return; gate = {}; gate.on = new Promise((r) => { gate.off = r; }); return "files from now on"; },
    offline: () => { if (net) return; net = odds(0.7) ? "off" : "down"; return net === "off" ? "the internet is gone" : "the server is down"; },
    // what waited goes out, or says that it can't any more. (Behind one whose files aren't ready it goes on waiting for its turn)
    online: async (end) => { if (!end && !net && !waits().length) return; const n = waits().length; net = ""; for (const s of S.servers.values()) await catchUp(s); flushAll(); if (!(await until(() => !waits().some(([m, r]) => r.obFor !== "slow" && !(gate && unsent(m).some((z) => z.state === "sending" && waiting(z.send.attach)))), 8000))) fail({ "still waiting": waits().map(([m, r]) => [nm(m), said(r), r.obFor]) }); await delivered(); quietLine(); return `the connection is there, ${n} waited`; },
    lose: async () => { const k = pick(usable()), m = k && open()[k]; if (!k || net || m.edit || !m.rows || !m.t.trim() || m.f.length || mayNot(m)) return; lose = true; $(EL[k].form).requestSubmit(); const y = goes(m); y.lost = true; await until(() => !lose, 1000); lose = false; return `${k}, and nobody hears of it`; },
    // those on their way go out, each in its chat. One that can't any more stays there, in red, or waits its turn. Its chat is gone: its words are to be copied, if they weren't already
    ready: async () => { if (!gate) return; quietLine(); gate.off(); gate = null; raw.clear(); await settle(); await delivered(); const l = flying.splice(0), gone = l.filter(({ m, y, v }) => !y.told && (M.get(m.key) !== m || srv(m) !== v)); if (gone.length && l.every((z) => z.y.told || gone.includes(z))) { await until(() => $("toast").classList.contains("show"), 3000); await wait(100 * l.length); copies(gone.map(({ y }) => y.t).filter(Boolean)); } return "all files"; },
    cancel: () => { const u = under(".local-files .link-btn"); if (!u) return; const [k, m, y, b, r] = u, i = flying.findIndex((z) => z.y === y), off = r.called; quietLine(); b.click(); if (off || tooLate()) return `${k} "${y.t}": ${off ? "it was already" : "too late"}`; if (i >= 0) flying.splice(i, 1); comes(m, y); return `${k} "${y.t}"`; },
    again: () => { const u = under(".local-status .link-btn", (x) => x !== "Delete"); if (!u) return; const [k, m, y, b] = u, what = b.textContent; b.click(); if (y.f.some((f) => raw.has(f)) && !flying.some((z) => z.y === y)) flying.push({ m, y, v: srv(m) }); return `${k} "${y.t}": ${what}`; }, // (it goes, or can't once more)
    trash: () => { const u = under(".local-status .link-btn", (x) => x === "Delete"); if (!u) return; const [k, m, y, b] = u, i = flying.findIndex((z) => z.y === y); quietLine(); b.click(); if (tooLate()) return `${k} "${y.t}": too late`; if (i >= 0) flying.splice(i, 1); deleted(m, y); return `${k} "${y.t}"`; },
    unsay: async () => { if (net) return; const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, (y) => y.s === srv(m).me); if (!r) return; await deleteMessage(srv(m), r, true); const y = m.rows && m.rows.find((z) => z.id === r.id); if (y) y.del = true; forget(m, r.id); return k; },
    tab: () => { const m = drafts && pick([...M.values()].filter(there)); if (!m) return; const w = "tab" + ++n; elsewhere(m, { t: w, re: null }); return `another one wrote ${w} in ${nm(m)}`; },
    tabsent: () => { const m = drafts && pick([...M.values()].filter((y) => there(y) && (y.t.trim() || y.re))); if (!m) return; elsewhere(m, null); return `another one sent it in ${nm(m)}`; },
    tabtrash: () => { const l = [...M.values()].flatMap((m) => unsent(m).filter((r) => r.obKept && r.state !== "sending").map((r) => [m, r])); if (!l.length) return; const [m, r] = pick(l), y = mineAs(m, r), name = "hive-outbox-gone", v = JSON.stringify([...store.json(name, []), r.cn]); store.set(name, v); dispatchEvent(new StorageEvent("storage", { key: userKey(name), newValue: v, storageArea: localStorage })); deleted(m, y); return `another one deleted "${y.t}", which wasn't out, in ${nm(m)}`; },
    // what somebody else does: code is for their page, came what is seen of it here, then what it changes
    hide: async () => { const v = pick(V()), c = v && !v.g.prot && pick([...v.channels.values()]); if (!c || (net && openIn(v, c))) return; await delivered(); const off = canSee(v, c.id), l = off ? losing((m) => m.sid === v.id && m.chId === c.id, "hidden") : []; return ask(v, `await sendGov(s, { k: "channel-perms", id: "${c.id}", t: "r", tid: "everyone", a: 0, d: ${off ? "P.VIEW_CHANNEL" : 0} })`, () => canSee(v, c.id) === !off, () => copies(l), `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    mute: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const no = () => { const o = ((chanOf(v.g, c.id) || {}).ow || { r: new Map() }).r.get("everyone"); return !!o && !!(o[1] & P.SEND); }, off = !no(); return ask(v, `await sendGov(s, { k: "channel-perms", id: "${c.id}", t: "r", tid: "everyone", a: 0, d: ${off ? "P.SEND" : 0} })`, () => no() === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    timeout: () => { const v = pick(V()); if (!v) return; const off = !myTimeout(v); return ask(v, `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: ${off ? Date.now() + 36e5 : 0} })`, () => !!myTimeout(v) === off, null, v.name + (off ? "" : " no more")); },
    age: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const off = !(chanOf(v.g, c.id) || {}).nsfw; if (off) for (const y of Object.keys(localStorage)) if (y.includes("nsfw") && y.includes(c.id)) localStorage.removeItem(y); return ask(v, `await sendGov(s, { k: "channel-settings", id: "${c.id}", nsfw: ${off} })`, () => !!(chanOf(v.g, c.id) || {}).nsfw === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    slowmode: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const off = !(chanOf(v.g, c.id) || {}).slow; return ask(v, `await sendGov(s, { k: "channel-settings", id: "${c.id}", slow: ${off ? 3600 : 0} })`, () => !!(chanOf(v.g, c.id) || {}).slow === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    lock: () => { const p = pick(threads()); if (!p) return; const [v, t] = p, off = !t.closed; return ask(v, `await sendEvent(s, "${t.chId}", { k: "thread-state", id: "${t.id}", closed: ${off} })`, () => t.closed === off, null, `${v.name}~${t.name} ${off ? "" : "no more"}`); },
    remove: async () => { const v = pick(V()), c = v && odds(0.5) && pick([...v.channels.values()]), id = "new" + String(++n).padStart(9, "0"); if (!c || (net && openIn(v, c))) return; await delivered(); const l = losing((m) => m.sid === v.id && m.chId === c.id, "deleted"); return ask(v, `await sendGov(s, { k: "delete-channel", id: "${c.id}" }); await sendGov(s, { k: "channel", id: "${id}", name: "${c.name}" })`, () => !v.channels.has(c.id) && v.channels.has(id), () => { for (const m of [...M.values()]) if (m.chId === c.id) M.delete(m.key); return copies(l); }, `${v.name}#${c.name}, and a new one`); },
    clear: () => { const v = pick(V()), c = v && pick(chans(v).filter((y) => ![...v.thr.byId.values()].some((t) => t.chId === y.id))), m = c && at(v, c.id), b = m && boxOfChat(m), id = b && (b.rows.findLast((r) => !r.local) || {}).id; if (!id || m.sched.length) return; const w = m.edit && Object.values(open()).includes(m) && m.edit.t !== m.edit.was ? [m.edit.t.trim()] : []; quietLine();
      return ask(v, `await sendGov(s, { k: "channel-clear", id: "${c.id}", upto: ${id} })`, () => clearCut(v, c.id) >= Number(id), () => { m.rows = b.rows.map((r) => m.rows.find((y) => y.id === r.id) || m.rows.find((y) => !y.id && says(y) === said(r)) || { t: "?", f: [] }); /* (one of mine was still on its way: it comes after) */ m.re = null; m.edit = null; return copies(w); }, `${v.name}#${c.name}`); },
    says: () => { const v = pick(V()), c = v && pick(chans(v)), w = "a" + ++n, m = c && at(v, c.id); if (!c || !m.rows) return; return ask(v, `await sendEvent(s, "${c.id}", { k: "msg", t: "${w}" })`, () => { const b = boxOfChat(m); return !b || b.rows.some((r) => r.t === w); }, () => { m.rows.push({ id: "", t: w, f: [] }); }, `${w} in ${nm(m)}`); },
    unsays: () => { const m = pick(Object.values(open()).filter((y) => y && y.rows && !srv(y).dm)), r = m && rowIn(m, () => true); if (!r) return; const y = m.rows.find((z) => z.id === r.id), l = m.edit && m.edit.id === r.id && m.edit.t !== m.edit.was ? [m.edit.t.trim()] : []; quietLine(); return ask(srv(m), m.th ? `await sendThreadEvent(s, s.thr.byId.get("${m.th}"), { k: "del", ref: "${r.id}" })` : `await sendEvent(s, "${m.chId}", { k: "del", ref: "${r.id}" })`, () => r.deleted, () => { if (y) y.del = true; for (const z of M.values()) if (z.sid === m.sid) forget(z, r.id); return copies(l); }, `"${r.t}" in ${nm(m)}`); },
    kick: async () => { const v = pick(V()); if (!v || net || v.g.prot || !odds(0.4)) return; await delivered(); for (const m of M.values()) if (m.sid === v.id) for (const r of unsent(m)) if (r.send.payload.at) drop(m, mineAs(m, r)); const l = losing((m) => m.sid === v.id, "kicked"), { id, secret, name } = v; return ask(v, `await sendGov(s, { k: "kick", uid: uid("Bob") })`, () => !S.servers.has(id), async () => { copies(l); for (const m of M.values()) if (m.sid === id) Object.assign(m, none(), { rows: null, early: [], ghosts: [] }); // (nothing of a server that I'm not in stays on this device)
      await addServer(secret); await until(() => S.servers.get(id) && S.servers.get(id).ready && S.servers.get(id).current); }, name + ", and I come back"); },
  };
  // what is being written in the chats that go away is to be copied from the line that says so
  const quietLine = () => { copied = null; goneSaid.words = []; $("toast").classList.remove("show"); $("toast").textContent = ""; }, tooLate = () => /^Too late/.test($("toast").textContent);
  // (also of my messages there that aren't out: when one of its chats is open, or I'm thrown out. Else a deleted chat says it for those that wait or are in red, and one that is on its way says it when it gets there)
  function losing(test, how) {
    quietLine(); const l = Object.values(open()).filter((m) => m && test(m)), all = l.length || how === "kicked";
    const rows = [...M.values()].filter(test).flatMap((m) => unsent(m).filter((r) => all || (how === "deleted" && r.state !== "sending")).map((r) => [m, r])).filter(([m, r]) => { const y = mineAs(m, r); return !y || (!y.told && (y.told = true)); }); // (one that was in it when the channel was hidden, and it is deleted now: that was said then)
    return [...new Set([...l.flatMap((m) => [m.t.trim(), m.edit && m.edit.t !== m.edit.was ? m.edit.t.trim() : ""]), ...rows.map(([, r]) => r.t.trim())])].filter(Boolean);
  }
  function copies(l) { const b = on("toast") && $("toast").querySelector("button"); if (b && /^Copy/.test(b.textContent)) b.click(); const got = (copied || "").split("\n\n"); for (const w of l) if (!got.includes(w)) fail({ "can't be copied": w, "but this can": copied, line: $("toast").textContent }); }
  function ask(v, code, came, then, what) { asked = { sid: v.id, code, came, then }; return what; }

  const often = { channel: 4, go: 3, words: 9, file: 4, reply: 4, edit: 4, send: 9, pick: 5, thread: 3, beside: 2, swap: 3, esc: 2, slow: 3, ready: 2, cancel: 4, again: 2, trash: 3, goon: 6, hide: 2, online: 5, lose: 3 }, bag = Object.keys(mine).flatMap((k) => Array(often[k] || 1).fill(k)), top = () => Number(localStorage.getItem("hive-demo-seq-all")) || 0;
  const after = async () => { await settle(); moved(); hist.push(hist.pop() + " → " + Object.values(was).map((m) => (m ? nm(m) : "-")).join(" | ")); await check(); if (bad.length) tidy = { bad: bad.slice(0, 3), last: hist.slice(-14) }; return tidy; };
  return {
    // up to so many steps, fewer when somebody else has to do the next one
    async steps(many) {
      let i = 0; await check(); for (; i < many && !bad.length; i++) {
        let k = pick(bag), did; for (let j = 0; j < 40 && did === undefined; j++) { k = doing = pick(bag); try { did = await mine[k](); } catch (e) { fail({ [k]: String((e && e.stack) || e).slice(0, 500) }); did = "threw"; } }
        hist.push(k + " " + did); if (asked) { await delivered(); return { n: i + 1, ask: { sid: asked.sid, code: asked.code }, top: top() }; }
        if (!drafts || odds(0.6)) await wait(odds(0.7) ? 0 : 30); await after(); // (a draft that isn't kept goes a moment after its box went on)
      }
      await delivered(); return { n: i, bad: tidy, top: top() };
    },
    // in the end what still waits goes out. out: what the others must have then, [server, channel, thread, who I am there, its messages of mine]
    async end() {
      for (const k of ["ready", "online"]) { const did = await mine[k](true); if (did !== undefined) { hist.push(k + " " + did); await after(); await delivered(); } }
      const out = [...M.values()].filter((m) => boxOfChat(m) && canSee(srv(m), m.chId)).map((m) => [m.sid, m.chId, m.th, srv(m).me, boxOfChat(m).rows.filter((r) => !r.local && r.s === srv(m).me && !r.deleted).map((r) => `${r.t}[${filesOf(r)}]`).sort()]); return { bad: tidy, out, top: top() };
    },
    // rows: what they stored for it
    async came(rows) { const a = asked; asked = null; if (!(await until(a.came, 8000))) { if (rows.some(([sid, id, iv]) => !demoRows(sid).some((r) => r.id === id && r.iv === iv))) return { lost: true, top: top() }; fail({ "never came": hist.at(-1) }); } await wait(30); if (a.then) await a.then(); await after(); await delivered(); return { bad: tidy, top: top() }; },
    hist, home, stuck: () => ({ "never ends": doing, last: hist.slice(-12) }),
  };
}

async function play(t, { seed, steps, drafts = true, protect = false }) {
  t.fine = /Failed to fetch|unavailable right now|Couldn't reach the server/; // (the connection comes and goes)
  const made = [], run = async (who, code) => { const v = await t.ev(who, code); if (typeof v === "string" && v.startsWith("ERR")) throw new Error(v); return v; };
  for (const name of ["One", "Two"]) {
    const { id } = await t.server({ people: ["bob"], name, protect: protect && name === "Two" }); made.push(id);
    await run("alice", `await sendGov(s, { k: "channel", id: rand(12), name: "third" }); for (const ch of ["general", "design", "third"]) await sendEvent(s, chan(ch).id, { k: "msg", t: "hello in " + ch }); return 0`); await t.until("bob", `return !!chan("third")`);
    await t.until("bob", `try { for (const ch of ["general", "design", "third"]) { await openChannel(s, chan(ch).id); if (!boxFor(s, s.current).rows.some((m) => m.s === s.me)) await sendEvent(s, s.current, { k: "msg", t: "mine in " + ch }); } return true; } catch { return false; }`, 20000);
    for (const [i, ch] of ["general", "design"].entries()) await run("bob", `const c = chan("${ch}").id, id = "thr${i}" + s.id.replace(/[^a-z0-9]/gi, "x").slice(0, 9); await sendEvent(s, c, { k: "thread", id, ref: boxFor(s, c).rows.at(-1).id, name: "talk ${i + 1}" }); await sendThreadEvent(s, s.thr.byId.get(id), { k: "msg", t: "inside" }); return 0`);
  }
  await run("bob", `await dmOpenWith(uid("Alice"), s.g.roster.get(uid("Alice"))); return 0`); await t.until("bob", "return !!(cur() && cur().dm)"); const dm = await run("bob", `await sendEvent(cur(), cur().current, { k: "msg", t: "mine here" }); return cur().id`);
  const p = await t.page("bob"); await p.setViewportSize({ width: 1500, height: 820 }); await p.bringToFront(); await t.wait(150);
  await p.evaluate(([src, o]) => { for (const d of document.querySelectorAll("dialog[open]")) d.close(); window.__player = __e("(" + src + ")")(o); }, [player.toString(), { seed, drafts, ids: made, dm }]);
  // (the demo's database is one entry of localStorage: when two tabs store something in the same instant one of the two is lost. The game ends there)
  await run("alice", `const f = demoInsert; window.__rows = []; demoInsert = (...a) => { const r = f(...a); __rows.push([r.server, r.id, r.iv]); return r; }; return 0`);
  let bad = null, done = 0, lost = false;
  while (done < steps && !bad && !lost) {
    const r = await Promise.race([p.evaluate((n) => __player.steps(n), Math.min(steps - done, 40)), t.wait(60e3).then(async () => ({ n: 0, bad: await Promise.race([p.evaluate(() => __player.stuck()), t.wait(3000).then(() => "the page doesn't answer any more")]) }))]); done += r.n; bad = r.bad; t.top = Math.max(t.top || 0, r.top);
    if (r.ask) { t.srv = r.ask.sid; const rows = await run("alice", `__rows.length = 0; ${r.ask.code}; return __rows`), c = await p.evaluate((l) => __player.came(l), rows); bad = c.bad; lost = !!c.lost; t.top = Math.max(t.top, c.top); }
  }
  if (!bad && !lost) {
    const e = await p.evaluate(() => __player.end()); bad = e.bad; t.top = Math.max(t.top || 0, e.top);
    for (const [sid, ch, th, me, mine] of bad ? [] : e.out) {
      t.srv = sid; const theirs = await run("alice", `if (!s.ready) return null; await catchUp(s); const t = ${JSON.stringify(th)} && s.thr.byId.get(${JSON.stringify(th)}), b = t ? t.box : boxFor(s, ${JSON.stringify(ch)}); if (!b.loaded) await (t ? loadThread(s, t) : loadChannel(s, ${JSON.stringify(ch)})); return b.rows.filter((r) => r.s === ${JSON.stringify(me)} && !r.deleted).map((r) => r.t + "[" + r.files.map((f) => f.name) + "]").sort()`);
      if (theirs && theirs.join("|") !== mine.join("|")) { bad = { chat: [sid, ch, th].join("/"), "I have": mine, "Alice has": theirs, steps: await p.evaluate(() => __player.hist.filter((h) => /line|lose|trash|again|cancel|kick/.test(h.split(" ")[0]))) }; break; }
    }
  }
  t.ok(`${done} steps: everything is where it was meant to be${lost ? " (then the demo's database lost something)" : ""}`, !bad, bad);
}

export const cases = Object.fromEntries((SEEDS ? seeds(SEEDS) : [1, 2, 3, 4]).flatMap((seed, i) => (KIND ? [KIND] : SEEDS ? Object.keys(KINDS) : [Object.keys(KINDS)[i % 3]]).map((kind) => [`random steps, number ${seed} (${kind})`, (t) => play(t, { seed, steps: Number(STEPS) || 120, ...KINDS[kind] })])));

// somebody who writes in many chats at once, at random: words, replies, edits, files, what is picked with ⏰ ✨ ⏱, and in between other channels, servers,
// threads, a direct message, the chat beside, a narrow window, another tab. Meanwhile somebody else deletes, hides and closes what they write in, takes
// messages away, gives them a timeout, throws them out. After each step everything is compared with a model that doesn't ask the app what it thinks:
// what each message box shows, the messages of every chat, what could be copied when a chat went away. So nothing gets lost, and nothing lands in
// another chat. (Step by step, one thing at a time: drafts.mjs)
//   node tools/bench/flows.mjs <url> random                           a few hundred steps, always the same ones (about a minute)
//   SEEDS=1-40 STEPS=500 node tools/bench/flows.mjs <url> random      other ones. Who fails says the number and the last steps before it
const { SEEDS = "", STEPS = "", KIND = "" } = process.env;
const KINDS = { plain: {}, "drafts aren't kept": { drafts: false }, "a protected server": { protect: true } };
const seeds = (x) => x.split(",").flatMap((r) => { const [a, b = a] = r.split("-").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });

// runs inside the app (as text: it can't use anything of this file)
function player({ seed, drafts, home, ids, dm }) {
  let x = (seed * 7919) % 2147483647, n = 0, gate = null, asked = null, tidy = null;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647, odds = (p) => rnd() < p, pick = (l) => l[Math.floor(rnd() * l.length)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, ms = 4000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await wait(10); } return true; };
  const hist = [], bad = [], fail = (what) => { bad.push(what); };
  prefs.chat.drafts = drafts; prefs.chat.confirmDel = true;
  let copied = null; navigator.clipboard.writeText = async (t) => { copied = t; };
  // a file is made ready at once, or (gate) when I say so. The addresses of the pictures that wait are counted
  const ready = attachOf; attachOf = async (f) => { if (gate) await gate.on; return ready(f); };
  const urls = new Map(), mk = URL.createObjectURL.bind(URL), rm = URL.revokeObjectURL.bind(URL); URL.createObjectURL = (b) => { const u = mk(b); if (/^f\d+\.png$/.test(b.name || "")) urls.set(u, b.name); return u; }; URL.revokeObjectURL = (u) => { urls.delete(u); rm(u); };
  const cv = document.createElement("canvas"); cv.width = 40; cv.height = 30; cv.getContext("2d").fillRect(0, 0, 40, 30); const PIC = Uint8Array.from(atob(cv.toDataURL("image/png").split(",")[1]), (c) => c.charCodeAt(0));

  // ---- the model: a chat → what should be there. t: the words of the next message, re: what it answers {id}, edit {id, was, t}, f: its files, pend: those that aren't
  // ready, later, ef, ttl: what was picked, go: it was sent, and waits for its files, other: what another tab wrote there, rows and sched: its messages
  const M = new Map(), none = () => ({ t: "", re: null, edit: null, f: [], pend: [], later: 0, ef: "", ttl: false, go: null, other: null });
  const at = (s, chId, th = "") => { const key = [s.id, chId, th].join("/"); if (!M.has(key)) M.set(key, { key, sid: s.id, chId, th, ...none(), rows: null, sched: [] }); return M.get(key); };
  const srv = (m) => S.servers.get(m.sid), thr = (m) => { const s = srv(m); return (m.th && s && s.thr && s.thr.byId.get(m.th)) || null; }, there = (m) => { const s = srv(m); return !!s && s.channels.has(m.chId) && (!m.th || (!!thr(m) && !thr(m).gone)); };
  const boxOfChat = (m) => { const b = !there(m) ? null : m.th ? thr(m).box : boxFor(srv(m), m.chId); return b && b.loaded ? b : null; };
  const nm = (m) => { const s = srv(m); return (s ? (s.dm ? "DM" : s.name) : "?") + "#" + ((s && s.channels.get(m.chId)) || {}).name + (m.th ? "~" + (thr(m) || {}).name : ""); };
  const mayNot = (m) => { const s = srv(m); return !there(m) || !!postNo(s, thr(m), m.chId) || (m.th ? threadSlowLeft(s, thr(m)) : slowLeft(s, m.chId)) > 0; }; // (what one may do isn't what is tested here)
  const EL = { main: { ta: "text", form: "composer", tray: "tray", bar: "composeBar", later: "laterBtn", ef: "effectBtn", ttl: "disappearBtn" }, split: { ta: "splitText", form: "splitForm", tray: "splitTray", bar: "splitBar", line: "splitPicks" }, thread: { ta: "tText", form: "tComposer", tray: "tTray", bar: "tComposeBar", later: "tLaterBtn", ef: "tEffectBtn", ttl: "tDisappearBtn" } };
  const on = (id) => { const e = $(id); return e && e.getClientRects().length ? e : null; };
  // which chat each box is for: what is open
  const open = () => { const s = cur(), t = curThread(), v = S.servers.get(SP.sid), a = T.aside; return { main: s && s.current ? at(s, s.current) : null, split: v && !(v === s && s.current === SP.chId) ? at(v, SP.chId) : null, thread: t ? at(T.s, t.chId, t.id) : a && a.s === s && s.current === a.chId ? at(a.s, a.chId, a.th.id) : null }; };
  const usable = () => { const o = open(); return Object.keys(EL).filter((k) => o[k] && on(EL[k].form) && !$(EL[k].ta).disabled); };
  const words = (m) => (m.edit ? m.edit.t : m.t);

  // ---- what is on the screen, and what should be
  const seen = (k) => { const e = EL[k], tray = on(e.tray), bar = on(e.bar), line = e.line && on(e.line) ? on(e.line).firstChild.textContent : ""; return [$(e.ta).value, tray ? [...tray.querySelectorAll(".tray-name")].map((y) => y.textContent).join() : "", bar ? (/^Edit/.test(bar.innerText) ? "edit" : "reply") : "",
    (e.line ? [/goes out/.test(line) && "later", (/comes with (\w+)/.exec(line) || [])[1], /disappears/.test(line) && "timer"] : [$(e.later).classList.contains("on") && "later", (/comes with (\w+)/.exec($(e.ef).title) || [])[1], $(e.ttl).classList.contains("on") && "timer"]).filter(Boolean).join(), $(e.form).querySelector(".send").getAttribute("aria-label")].join(" | "); };
  const wanted = (k, m) => [words(m), m.f.join(), m.edit ? "edit" : m.re ? "reply" : "", (k === "split" && m.edit ? [] : [m.later && "later", m.ef, m.ttl && "timer"]).filter(Boolean).join(), m.later && !m.edit ? "Schedule" : "Send"].join(" | ");
  const said = (r) => (r.deleted ? "deleted" : `${r.t}[${(r.upNames && r.upNames.length ? r.upNames : r.files.map((f) => f.name)).join()}]${r.re ? "→" + r.re : ""}${mfxOf(r) ? "*" + mfxOf(r) : ""}${r.exp ? "⏱" : ""}`), says = (y) => (y.del ? "deleted" : `${y.t}[${y.f.join()}]${y.re ? "→" + y.re.id : ""}${y.ef ? "*" + y.ef : ""}${y.ttl ? "⏱" : ""}`);
  // (not in which order: a line can overtake a picture that is still being uploaded)
  const less = (a, b) => { const l = [...b]; return a.filter((z) => { const i = l.indexOf(z); if (i >= 0) l.splice(i, 1); return i < 0; }); };
  function misplaced() { for (const m of M.values()) { const b = boxOfChat(m); if (!b || !m.rows) continue; const got = [...b.rows.map(said), ...[...(b.later || new Map()).values()].map((r) => "later: " + said(r))], want = [...m.rows.map(says), ...m.sched.map((y) => "later: " + says(y))];
    const no = less(want, got), odd = less(got, want); if (no.length || odd.length) return { chat: nm(m), "should be there": no, "is there": odd }; } return null; }
  async function check() {
    const o = open();
    for (const [k, e] of Object.entries(EL)) {
      const m = o[k];
      if (!on(e.form)) { const left = [e.tray, e.bar, e.line].filter((id) => id && on(id)); if (left.length) fail({ box: k, "no box, but": left }); continue; }
      if (!m) { fail({ box: k, "is there": "without a chat" }); continue; }
      const got = seen(k), want = wanted(k, m); if (got !== want) fail({ box: k, chat: nm(m), "should show": want, shows: got });
    }
    if (!(await until(() => !misplaced(), 1500))) fail(misplaced());
    for (const m of M.values()) { const b = boxOfChat(m); if (b && !m.rows) m.rows = b.rows.map((r) => ({ id: r.id, t: r.t, f: r.files.map((f) => f.name), re: r.re ? { id: r.re } : null, ef: r.mfx || "", ttl: !!r.exp, del: r.deleted })); else if (b) for (const y of m.rows) if (!y.id) y.id = (b.rows.find((r) => !r.local && said(r) === says(y) && !m.rows.some((z) => z.id === r.id)) || {}).id || ""; }
    const held = [...M.values()].flatMap((m) => m.f.filter((f) => /png$/.test(f))).sort().join(), kept = [...urls.values()].sort().join(); if (held !== kept) fail({ "pictures in memory": kept, "should be": held });
    if (document.querySelector("dialog[open]")) { fail({ "a window is open": document.querySelector("dialog[open]").innerText.slice(0, 80) }); }
  }
  // after a step: other chats are in the boxes now. Without "Keep drafts" one that is in no box any more is empty; what another tab wrote is there when a box comes to it
  let was = open();
  function moved() {
    const now = open(), all = Object.values(now);
    for (const k in now) { const m = now[k]; if (m && m.other && was[k] !== m) { Object.assign(m, m.other); m.other = null; } }
    if (!drafts) for (const m of M.values()) if (!all.includes(m) && !m.go) Object.assign(m, none());
    was = now;
  }
  const settle = () => until(() => ![...DRAFTS.values()].some((d) => (d.go && !at(d.s, d.chId, d.th ? d.th.id : "").go) || (d.ready && !gate))), delivered = () => until(() => ![...M.values()].some((m) => { const b = boxOfChat(m); return b && b.rows.some((r) => r.local); }));

  // ---- a message goes out: what was there when Enter was pressed, without what was taken off since
  const sentNow = (m) => ({ raw: m.t, re: m.re, later: m.later, ef: m.ef, ttl: m.ttl });
  function goes(m, go) {
    const f = [...m.f], t = go.raw.trim();
    if (mayNot(m) || (!t && !f.length)) return;
    const y = { id: "", t, f, re: m.re && go.re, ef: m.ef && go.ef, ttl: m.ttl && go.ttl }; (m.later && go.later ? m.sched : m.rows || (m.rows = [])).push(y);
    m.f = []; m.other = null; for (const [w, no] of [["re", null], ["later", 0], ["ef", ""], ["ttl", false]]) if (m[w] === (m[w] && go[w])) m[w] = no;
    if (m.t.startsWith(go.raw)) m.t = m.t.slice(go.raw.length).trimStart(); else if (m.t.endsWith(go.raw)) m.t = m.t.slice(0, m.t.length - go.raw.length).trimStart();
  }
  const key = (k, y, more = {}) => $(EL[k].ta).dispatchEvent(new KeyboardEvent("keydown", { key: y, bubbles: true, cancelable: true, ...more })), wrote = (m) => { if (m.other) { m.other = null; draftsKeep(); } };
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
    words: () => { const k = pick(usable()); if (!k) return; const m = open()[k], ta = $(EL[k].ta), w = "w" + ++n, front = odds(0.15); ta.value = front ? w + " " + ta.value : ta.value + " " + w; ta.dispatchEvent(new Event("input", { bubbles: true })); if (m.edit) m.edit.t = ta.value; else { m.t = ta.value; wrote(m); } return k + " " + w; },
    empty: () => { const k = pick(usable()), m = k && open()[k]; if (!k || m.edit || !m.t) return; const ta = $(EL[k].ta); ta.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); m.t = ""; wrote(m); return k; },
    file: async () => { const k = pick(usable()), m = k && open()[k]; if (!k || m.f.length + m.pend.length > 7) return; const l = Array.from({ length: odds(0.3) ? 2 : 1 }, () => "f" + ++n + (odds(0.7) ? ".png" : ".txt")); addFiles(l.map((f) => (/png$/.test(f) ? new File([PIC], f, { type: "image/png" }) : new File([f], f, { type: "text/plain" }))), $(EL[k].ta)); (gate ? m.pend : m.f).push(...l); return k + " " + l; },
    unfile: () => { const k = pick(usable()), l = k ? [...$(EL[k].tray).querySelectorAll(".tray-x")] : []; if (!l.length) return; const i = Math.floor(rnd() * l.length); l[i].click(); return k + " " + open()[k].f.splice(i, 1); },
    reply: () => { const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, () => true); if (!r) return; startReply(r); m.edit = null; m.re = { id: r.id }; wrote(m); return k; },
    edit: () => { const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, (y) => canEdit(srv(m), y)); if (!r) return; startEdit(r); if (!m.edit || m.edit.id !== r.id) m.edit = { id: r.id, was: r.t, t: r.t }; return k; },
    up: () => { const k = pick(usable()), m = k && open()[k], b = k && boxOfChat(m); if (!b || $(EL[k].ta).value) return; const r = b.rows.findLast((y) => y.s === srv(m).me && !y.deleted); key(k, "ArrowUp"); if (r && canEdit(srv(m), r) && !m.edit) m.edit = { id: r.id, was: r.t, t: r.t }; return k + " in the empty box"; },
    esc: () => { const k = pick(usable()), m = k && open()[k]; if (!k) return; key(k, "Escape"); if (m.go && !m.edit) m.go = null; else if (m.edit) m.edit = null; else if (m.re) { m.re = null; wrote(m); } else { m.f = []; m.pend = []; } return k; },
    pick: async () => { const k = pick(usable()), m = k && open()[k]; if (!k) return; if (k === "split") { const b = on("splitPicks") && $("splitPicks").querySelector("button"); if (!b) return; b.click(); Object.assign(m, { later: 0, ef: "", ttl: false }); return "split nothing"; }
      const [w, v, l] = pick([["later", ++n, "In 1 hour"], ["ef", "hearts", "Hearts"], ["ef", "confetti", "Confetti"], ["ef", "", "No effect"], ["ttl", true, "After 1 hour"], ["ttl", false, "Don't disappear"]]); $(EL[k][w]).click(); await wait(0); const i = [...document.querySelectorAll(".mn .mn-i")].find((y) => y.textContent.includes(l)); if (!i) return fail({ "not in the menu": l }); i.click(); await wait(0); m[w] = v; return `${k} ${l}`; },
    send: () => { const k = pick(usable()), m = k && open()[k]; if (!k) return; const e = m.edit; $(EL[k].form).requestSubmit(); if (m.go) return k + " (one is on its way)";
      if (e) { if (mayNot(m) && !m.th && srv(m) && postNo(srv(m), null, m.chId)) return k + " an edit, not allowed"; const y = (m.rows || []).find((z) => z.id === e.id); if (y) y.t = e.t.trim(); m.edit = null; return k + " an edit"; }
      if (m.pend.length) { m.go = { ...sentNow(m), n: m.pend.length }; return k + " (its files aren't ready)"; } goes(m, sentNow(m)); return k; },
    slow: () => { if (gate) return; gate = {}; gate.on = new Promise((r) => { gate.off = r; }); return "files from now on"; },
    ready: async () => { if (!gate) return; gate.off(); gate = null; await settle(); for (const m of M.values()) { const l = m.pend.splice(0), go = m.go; m.go = null; if (go) { m.f.push(...l.splice(0, go.n)); goes(m, go); } m.f.push(...l); } return "all files"; },
    unsay: async () => { const k = pick(usable()), m = k && open()[k], r = k && rowIn(m, (y) => y.s === srv(m).me); if (!r) return; await deleteMessage(srv(m), r, true); const y = m.rows && m.rows.find((z) => z.id === r.id); if (y) y.del = true; forget(m, r.id); return k; },
    tab: () => { if (!drafts) return; const m = pick([...M.values()].filter((y) => there(y) && !y.go)); if (!m) return; draftsKeep(); const w = "tab" + ++n; store.set("hive-draft-" + (m.th ? `t-${m.sid}-${m.th}` : `${m.sid}-${m.chId}`), JSON.stringify({ t: w, re: null, at: Date.now() + n })); m.other = { t: w, re: null }; if (!Object.values(open()).includes(m)) { Object.assign(m, m.other); m.other = null; } return `another one wrote ${w} in ${nm(m)}`; },
    // what somebody else does: code is for their page, came what is seen of it here, then what it changes
    hide: () => { const v = pick(V()), c = v && !v.g.prot && pick([...v.channels.values()]); if (!c) return; const off = canSee(v, c.id), l = off ? losing((m) => m.sid === v.id && m.chId === c.id) : []; return ask(v, `await sendGov(s, { k: "channel-perms", id: "${c.id}", t: "r", tid: "everyone", a: 0, d: ${off ? "P.VIEW_CHANNEL" : 0} })`, () => canSee(v, c.id) === !off, () => copies(l), `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    mute: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const no = () => { const o = ((chanOf(v.g, c.id) || {}).ow || { r: new Map() }).r.get("everyone"); return !!o && !!(o[1] & P.SEND); }, off = !no(); return ask(v, `await sendGov(s, { k: "channel-perms", id: "${c.id}", t: "r", tid: "everyone", a: 0, d: ${off ? "P.SEND" : 0} })`, () => no() === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    timeout: () => { const v = pick(V()); if (!v) return; const off = !myTimeout(v); return ask(v, `await sendGov(s, { k: "timeout", uid: uid("Bob"), until: ${off ? Date.now() + 36e5 : 0} })`, () => !!myTimeout(v) === off, null, v.name + (off ? "" : " no more")); },
    age: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const off = !(chanOf(v.g, c.id) || {}).nsfw; if (off) for (const y of Object.keys(localStorage)) if (y.includes("nsfw") && y.includes(c.id)) localStorage.removeItem(y); return ask(v, `await sendGov(s, { k: "channel-settings", id: "${c.id}", nsfw: ${off} })`, () => !!(chanOf(v.g, c.id) || {}).nsfw === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    slowmode: () => { const v = pick(V()), c = v && pick(chans(v)); if (!c) return; const off = !(chanOf(v.g, c.id) || {}).slow; return ask(v, `await sendGov(s, { k: "channel-settings", id: "${c.id}", slow: ${off ? 3600 : 0} })`, () => !!(chanOf(v.g, c.id) || {}).slow === off, null, `${v.name}#${c.name} ${off ? "" : "no more"}`); },
    lock: () => { const p = pick(threads()); if (!p) return; const [v, t] = p, off = !t.closed; return ask(v, `await sendEvent(s, "${t.chId}", { k: "thread-state", id: "${t.id}", closed: ${off} })`, () => t.closed === off, null, `${v.name}~${t.name} ${off ? "" : "no more"}`); },
    remove: () => { const v = pick(V()), c = v && odds(0.5) && pick([...v.channels.values()]), id = "new" + String(++n).padStart(9, "0"); if (!c) return; const l = losing((m) => m.sid === v.id && m.chId === c.id); return ask(v, `await sendGov(s, { k: "delete-channel", id: "${c.id}" }); await sendGov(s, { k: "channel", id: "${id}", name: "${c.name}" })`, () => !v.channels.has(c.id) && v.channels.has(id), () => { for (const m of [...M.values()]) if (m.chId === c.id) M.delete(m.key); return copies(l); }, `${v.name}#${c.name}, and a new one`); },
    clear: () => { const v = pick(V()), c = v && pick(chans(v).filter((y) => ![...v.thr.byId.values()].some((t) => t.chId === y.id))), m = c && at(v, c.id), b = m && boxOfChat(m), id = b && (b.rows.findLast((r) => !r.local) || {}).id; if (!id || m.sched.length) return; const w = m.edit && Object.values(open()).includes(m) && m.edit.t !== m.edit.was ? [m.edit.t.trim()] : []; quietLine();
      return ask(v, `await sendGov(s, { k: "channel-clear", id: "${c.id}", upto: ${id} })`, () => clearCut(v, c.id) >= Number(id), () => { m.rows = b.rows.map((r) => m.rows.find((y) => y.id === r.id) || m.rows.find((y) => !y.id && says(y) === said(r)) || { t: "?", f: [] }); /* (one of mine was still on its way: it comes after) */ m.re = null; m.edit = null; return copies(w); }, `${v.name}#${c.name}`); },
    says: () => { const v = pick(V()), c = v && pick(chans(v)), w = "a" + ++n, m = c && at(v, c.id); if (!c || !m.rows) return; return ask(v, `await sendEvent(s, "${c.id}", { k: "msg", t: "${w}" })`, () => { const b = boxOfChat(m); return !b || b.rows.some((r) => r.t === w); }, () => { m.rows.push({ id: "", t: w, f: [] }); }, `${w} in ${nm(m)}`); },
    unsays: () => { const m = pick(Object.values(open()).filter((y) => y && y.rows && !srv(y).dm)), r = m && rowIn(m, () => true); if (!r) return; const y = m.rows.find((z) => z.id === r.id), l = m.edit && m.edit.id === r.id && m.edit.t !== m.edit.was ? [m.edit.t.trim()] : []; quietLine(); return ask(srv(m), m.th ? `await sendThreadEvent(s, s.thr.byId.get("${m.th}"), { k: "del", ref: "${r.id}" })` : `await sendEvent(s, "${m.chId}", { k: "del", ref: "${r.id}" })`, () => r.deleted, () => { if (y) y.del = true; for (const z of M.values()) if (z.sid === m.sid) forget(z, r.id); return copies(l); }, `"${r.t}" in ${nm(m)}`); },
    kick: () => { const v = pick(V()); if (!v || !odds(0.4)) return; const l = losing((m) => m.sid === v.id), { id, secret, name } = v; if (v.g.prot) return; return ask(v, `await sendGov(s, { k: "kick", uid: uid("Bob") })`, () => !S.servers.has(id), async () => { copies(l); for (const m of M.values()) if (m.sid === id) { const { t, re } = m; Object.assign(m, none(), drafts ? { t, re } : {}, { rows: null }); }
      await addServer(secret); await until(() => S.servers.get(id) && S.servers.get(id).ready && S.servers.get(id).current); }, name + ", and I come back"); },
  };
  // what is being written in the chats that go away is to be copied from the line that says so
  const quietLine = () => { copied = null; goneSaid.words = []; $("toast").classList.remove("show"); };
  function losing(test) { quietLine(); return [...new Set(Object.values(open()).filter((m) => m && test(m)).flatMap((m) => [m.t.trim(), m.edit && m.edit.t !== m.edit.was ? m.edit.t.trim() : ""]))].filter(Boolean); }
  function copies(l) { const b = on("toast") && $("toast").querySelector("button"); if (b && /^Copy/.test(b.textContent)) b.click(); const got = (copied || "").split("\n\n"); for (const w of l) if (!got.includes(w)) fail({ "can't be copied": w, "but this can": copied, line: $("toast").textContent }); }
  function ask(v, code, came, then, what) { asked = { sid: v.id, code, came, then }; return what; }

  const often = { channel: 4, go: 3, words: 9, file: 4, reply: 4, edit: 4, send: 9, pick: 5, thread: 3, beside: 2, swap: 3, esc: 2, slow: 2, ready: 4, goon: 6, hide: 2 }, bag = Object.keys(mine).flatMap((k) => Array(often[k] || 1).fill(k)), top = () => Number(localStorage.getItem("hive-demo-seq-all")) || 0;
  const after = async () => { await settle(); moved(); hist.push(hist.pop() + " → " + Object.values(was).map((m) => (m ? nm(m) : "-")).join(" | ")); await check(); if (bad.length) tidy = { bad: bad.slice(0, 3), last: hist.slice(-14) }; return tidy; };
  return {
    // up to so many steps, fewer when somebody else has to do the next one
    async steps(many) {
      let i = 0; await check(); for (; i < many && !bad.length; i++) {
        let k = pick(bag), did; for (let j = 0; j < 40 && did === undefined; j++) { k = pick(bag); try { did = await mine[k](); } catch (e) { fail({ [k]: String((e && e.stack) || e).slice(0, 500) }); did = "threw"; } }
        hist.push(k + " " + did); if (asked) { await delivered(); return { n: i + 1, ask: { sid: asked.sid, code: asked.code }, top: top() }; }
        if (!drafts || odds(0.6)) await wait(odds(0.7) ? 0 : 30); await after(); // (a draft that isn't kept goes a moment after its box went on)
      }
      await delivered(); return { n: i, bad: tidy, top: top() };
    },
    async came() { const a = asked; asked = null; if (!(await until(a.came, 8000))) fail({ "never came": hist.at(-1) }); await wait(30); if (a.then) await a.then(); await after(); await delivered(); return { bad: tidy, top: top() }; },
    // in the end all of it is sent or taken off, and nothing is left in memory
    hist, home,
  };
}

async function play(t, { seed, steps, drafts = true, protect = false }) {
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
  let bad = null, done = 0;
  while (done < steps && !bad) {
    const r = await p.evaluate((n) => __player.steps(n), Math.min(steps - done, 40)); done += r.n; bad = r.bad; t.top = Math.max(t.top || 0, r.top);
    if (r.ask) { t.srv = r.ask.sid; await run("alice", r.ask.code + "; return 0"); const c = await p.evaluate(() => __player.came()); bad = c.bad; t.top = Math.max(t.top, c.top); }
  }
  t.ok(`${done} steps: everything is where it was meant to be`, !bad, bad);
}

export const cases = Object.fromEntries((SEEDS ? seeds(SEEDS) : [1, 2, 3, 4]).flatMap((seed, i) => (KIND ? [KIND] : SEEDS ? Object.keys(KINDS) : [Object.keys(KINDS)[i % 3]]).map((kind) => [`random steps, number ${seed} (${kind})`, (t) => play(t, { seed, steps: Number(STEPS) || 120, ...KINDS[kind] })])));

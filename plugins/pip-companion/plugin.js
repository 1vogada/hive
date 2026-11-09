// PiP companion: the channel you have open in Hive, live, in a small window that stays on top of
// your other apps (Document Picture-in-Picture; a floating panel inside Hive where the browser has
// none), with a box to reply. Open it from the 🧩 button in the channel header.
// It follows whatever channel or DM you open in Hive (permission messages:read:current: never
// anything else). Replies go through Hive, which asks you first (messages:send).
(() => {
  "use strict";
  if (hive.surface === "background") return; // nothing to do in the background: Hive's 🧩 menu opens the window

  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k.startsWith("on")) n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...kids);
    return n;
  };

  const css = el("style");
  css.textContent = `
    [hidden] { display: none !important; }
    body { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    header { padding: 8px 12px; border-bottom: 1px solid var(--hive-line); display: flex; gap: 8px; align-items: baseline; min-width: 0; }
    header b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    header span { color: var(--hive-muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    main { flex: 1; overflow-y: auto; padding: 6px 12px 10px; overscroll-behavior: contain; }
    .m { padding: 2px 0; }
    .m.first { margin-top: 8px; }
    .who { font-weight: 600; font-size: 13px; }
    .who.me { color: var(--hive-accent); }
    .who time { color: var(--hive-muted); font-weight: 400; font-size: 11px; margin-left: 6px; }
    .t { white-space: pre-wrap; overflow-wrap: anywhere; }
    .t .re { color: var(--hive-muted); font-size: 12px; margin-right: 4px; }
    .m.pending .t { opacity: .6; }
    .files { color: var(--hive-muted); font-size: 12px; }
    .empty { color: var(--hive-muted); text-align: center; margin-top: 30vh; padding: 0 16px; }
    .form { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--hive-line); }
    textarea { flex: 1; resize: none; height: 38px; max-height: 120px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--hive-line); background: var(--hive-panel); color: var(--hive-text); }
    textarea:focus { outline: 2px solid var(--hive-accent); outline-offset: -1px; }
    button { border: 0; border-radius: 8px; padding: 0 14px; background: var(--hive-accent); color: var(--hive-on-accent); font-weight: 600; cursor: pointer; }
    button:disabled { opacity: .5; cursor: default; }
    #status { color: var(--hive-muted); font-size: 12px; padding: 0 10px 6px; min-height: 0; }
    #status:empty { display: none; }
  `;
  document.head.append(css);

  const title = el("b", { text: "…" }), sub = el("span");
  const list = el("main", { "aria-live": "polite" });
  const box = el("textarea", { placeholder: "Reply", rows: "1", maxlength: "2000", "aria-label": "Reply" });
  const send = el("button", { type: "button", text: "Send" }); // no <form> submit: the sandbox has no forms
  const form = el("div", { class: "form" }, box, send);
  const status = el("div", { id: "status", role: "status" });
  document.body.append(el("header", {}, title, sub), list, status, form);

  const canSend = hive.has("messages:send");
  let channel = null;

  const fmtTime = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  function render(ch, msgs) {
    channel = ch;
    title.textContent = ch ? ch.title : "No channel open";
    sub.textContent = ch && ch.server ? ch.server : "";
    document.title = ch ? ch.title : "PiP companion";
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.textContent = "";
    if (!ch) list.append(el("div", { class: "empty", text: "Open a channel or a DM in Hive and it shows here." }));
    else if (!msgs.length) list.append(el("div", { class: "empty", text: "No messages yet." }));
    let prev = null;
    for (const m of msgs) {
      const first = !prev || prev.author.id !== m.author.id || Date.parse(m.at) - Date.parse(prev.at) > 5 * 60000;
      const row = el("div", { class: "m" + (first ? " first" : "") + (m.pending ? " pending" : "") });
      if (first) row.append(el("div", { class: "who" + (m.author.me ? " me" : "") }, m.author.name, el("time", { text: fmtTime(m.at) })));
      const t = el("div", { class: "t" });
      if (m.reply) t.append(el("span", { class: "re", text: "↩" }));
      t.append(m.text + (m.edited ? " (edited)" : ""));
      row.append(t);
      if (m.files) row.append(el("div", { class: "files", text: `📎 ${m.files} ${m.files === 1 ? "file" : "files"} (open Hive to see)` }));
      list.append(row);
      prev = m;
    }
    if (nearBottom) list.scrollTop = list.scrollHeight;
    const ok = canSend && ch && ch.canSend;
    form.hidden = !ok;
    box.placeholder = ch ? `Reply in ${ch.title}` : "Reply";
    if (!canSend) status.textContent = "Read only: sending isn't allowed for this plugin (Hive settings → Plugins).";
    else if (ch && !ch.canSend) status.textContent = "You can't post in this channel.";
    else if (status.dataset.sticky !== "1") status.textContent = "";
  }

  // one refresh at a time; anything that comes in meanwhile makes one more
  let busy = false, again = false;
  async function refresh() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const [ch, msgs] = await Promise.all([hive.channel.current(), hive.messages.list({ limit: 60 })]);
      render(ch, ch ? msgs : []);
    } catch (e) {
      status.textContent = "Couldn't read the channel (" + (e.code || e.message) + ")";
    } finally {
      busy = false;
      if (again) { again = false; refresh(); }
    }
  }
  hive.on("channel", refresh);
  hive.on("messages", refresh);
  hive.on("message", refresh);

  const WHY = {
    cancelled: "Not sent.", slowmode: "Slowmode: wait a moment.", cant_send: "You can't post in this channel.",
    no_channel: "No channel is open in Hive.", denied: "Sending isn't allowed for this plugin.", too_long: "Too long.",
    rate_limited: "Too many messages, wait a minute.", busy: "Still waiting for the last one.", no_name: "Set your name in Hive first.",
  };
  async function submit() {
    const text = box.value.trim();
    if (!text || send.disabled) return;
    send.disabled = true;
    status.dataset.sticky = "1";
    status.textContent = "Waiting for your OK…";
    try {
      await hive.messages.send({ text });
      box.value = "";
      status.textContent = "";
    } catch (e) {
      status.textContent = WHY[e.code] || "Couldn't send (" + (e.code || e.message) + ")";
    } finally {
      send.disabled = false;
      status.dataset.sticky = "";
      box.focus();
    }
  }
  send.onclick = submit;
  box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } };
  box.oninput = () => { box.style.height = "38px"; box.style.height = Math.min(box.scrollHeight + 2, 120) + "px"; };

  refresh();
})();

import { LONG_MAX } from "../shared/basics.js";
import { panicLinkNo } from "../shared/gov-rules.js";
import { $, DEMO } from "../core/constants.js";
import { store, toast } from "../core/helpers.js";
import { S } from "../core/state.js";
import { myMaxLen } from "../server/row-gate.js";
import { composerBlock, lastSent, slowLeft } from "../server/legacy-claim.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { isPostChan } from "../channels/forums.js";
import { boxFor } from "../chat/incoming.js";
import { jumpState, markSeen } from "../chat/read-markers.js";
import { insertAtCaret } from "../composer/mentions.js";
import { renderLog } from "../render/log.js";
import { jumpTo } from "../render/message.js";
import { markRead } from "../ui/navigation.js";
import { canPostInThread, curThread, T } from "../threads/rules.js";
import { sendOptimistic } from "../chat/delivery.js";
import { openUserSettings } from "../settings/page.js";
import { DIS, replyExp } from "../features/disappearing.js";
import { CMP } from "../chat/extras.js";
import { draftHere } from "../composer/drafts.js";
import { VTX_LANG, vtxInstall, vtxLangOf, vtxSoon, vtxStatus } from "../features/voice-transcripts.js";
import { AI_MAX_IN, PL, plErr, plGranted, plLine, plText, PLUGIN_MAX_DATA, PLUGIN_MAX_MSG } from "./plugins.js";
import { PL_MAGIC } from "./pictures.js";
import { plPost, plStop } from "./runtime.js";
import { plChanInfo, plCurrent, plEvery, plMsg, plOnline, plVisible } from "./rpc.js";
import { gameData, gameMove, gameStart } from "./games.js";
import { PL_CMD_MAX, PL_CMD_MS, plAskSend, plCmdArgs, plCmdReserved, plSlashChanged } from "./commands.js";
import { plBannersDraw, plCloseSurface, plComposerBtn, plComposerWin, plOpenPanel, plOpenPip } from "./surfaces.js";
import { OV, plOvDraw, plOvHits, plOvMenu, plOvOpen, plOvPaint, plOvSetOff } from "./overlay.js";
import { plActWatch } from "./activity.js";
import { plNoteHide, plNoteShow } from "./notes.js";
import { plGesture, plQuery, plRequest } from "./permissions.js";
import { plAiGenerate, plAiStatus } from "./ai-provider.js";
import { diceParse, diceRoll, diceText } from "../features/dice.js";

// ---- the methods (API 1). Add new ones here; never change what an existing one means (PLUGINS.md, "Versions").
export const PLUGIN_RPC = {
  "channel.current": { perm: ["messages:read:current", "messages:read:all"], use: false, run(r) { const x = plCurrent(r); return x ? plChanInfo(r, x.s, x.c) : null; } },
  "messages.list": {
    // unread: only the messages that came in since I last read this channel (not mine, not thread replies; none when
    // this device never read it: the same as the red "new" line). limit 1-200 (100 before 10 Nov 2026).
    perm: "messages:read:current", args: { limit: "int?:1:200", unread: "bool?" },
    run(r, fr, a) {
      const x = plCurrent(r);
      if (!x) return [];
      let rows = boxFor(x.s, x.c.id).rows.filter((m) => plVisible(x.s, m, r));
      if (a.unread) {
        const mk = S.marker && S.marker.chId === x.c.id ? S.marker.at : null;
        rows = mk ? rows.filter((m) => !m.th && m.at > mk && m.s !== x.s.me) : [];
      }
      return rows.slice(-(a.limit || 50)).map((m) => plMsg(r, x.s, m));
    },
  },
  "messages.jump": { // scroll Hive to one of the open channel's messages (an id it got from messages.list or an event)
    perm: "messages:read:current", use: false, args: { id: "str:64" },
    run(r, fr, a) {
      const x = plCurrent(r);
      if (!x) throw plErr("no_channel");
      if (!plEvery(r, "jump", 250)) throw plErr("rate_limited");
      const m = boxFor(x.s, x.c.id).byId.get(a.id);
      if (!m || !plVisible(x.s, m, r)) throw plErr("not_found");
      jumpTo(String(m.id));
      return true;
    },
  },
  "channel.markRead": { // "Mark as read" for the open channel: only right after a click (its panel, its bar, its entries)
    perm: "messages:read:current", use: false,
    run(r, fr) {
      const x = plCurrent(r);
      if (!x) throw plErr("no_channel");
      if (!plGesture(r, fr)) throw plErr("needs_click");
      const { s, c } = x;
      markRead(s, c.id);
      markSeen(s, c.id);
      if (S.marker && S.marker.chId === c.id) { S.marker = null; renderLog({ keep: true }); }
      const log = $("log"); log.scrollTop = log.scrollHeight;
      jumpState();
      return true;
    },
  },
  "messages.send": {
    perm: "messages:send", args: { text: "str:" + LONG_MAX, replyTo: "str?:64" },
    async run(r, fr, a) {
      const x = plCurrent(r);
      if (!x) throw plErr("no_channel");
      const { s, c } = x;
      const text = plText(a.text, LONG_MAX).trim();
      if (!text) throw plErr("empty");
      if (text.length > myMaxLen(s, c.id)) throw plErr("too_long");
      if (composerBlock(s, c) || isPostChan(s, c.id)) throw plErr("cant_send");
      if (r.sending) throw plErr("busy"); // one at a time, so a plugin can't stack up dialogs
      if (!S.name) throw plErr("no_name");
      r.sending = true;
      try {
        const now = Date.now();
        r.sent = r.sent.filter((t) => now - t < 60000);
        if (r.sent.length >= 10) throw plErr("rate_limited"); // also with "don't ask": at most 10 a minute
        const re = a.replyTo && boxFor(s, c.id).byId.has(a.replyTo) ? a.replyTo : null;
        // after a "no", the next question waits (5 s, 10 s, 20 s… up to a minute) and the third "no" in a row stops the
        // plugin: asking again at once locked Hive behind the question, Esc or not, on every reload
        if (!r.rec.sendOk && Date.now() < (r.askAfter || 0)) throw plErr("rate_limited");
        if (!r.rec.sendOk && !(await plAskSend(r, fr, s, c, text, re))) {
          if (Date.now() - (r.askNoAt || 0) > 600e3) r.askNo = 0; // "no"s count as in a row within 10 minutes
          r.askNo = (r.askNo || 0) + 1; r.askNoAt = Date.now();
          r.askAfter = Date.now() + Math.min(60000, 5000 * 2 ** (r.askNo - 1));
          if (r.askNo >= 3) setTimeout(() => plStop(r.key, "it kept asking to send messages you said no to"), 0);
          throw plErr("cancelled");
        }
        r.askNo = 0;
        // still there, still allowed (the dialog may have been open a while)
        if (!S.servers.has(s.id) || !s.channels.has(c.id) || composerBlock(s, c) || !plGranted(r, "messages:send")) throw plErr("cant_send");
        if (slowLeft(s, c.id)) throw plErr("slowmode");
        if (panicLinkNo(s.g, s.me, c.id, { t: text })) throw plErr("cant_send"); // (the panic button)
        const payload = { k: "msg", t: text };
        if (re) { payload.re = re; replyExp(boxFor(s, c.id), payload); }
        r.sent.push(Date.now());
        lastSent.set(c.id, Date.now());
        const keep = DIS.next.main; DIS.next.main = 0; // the composer's ⏱ is for the person's own next message
        try { sendOptimistic(s, { chId: c.id }, payload, []); } finally { DIS.next.main = keep; }
        return { ok: true };
      } finally { r.sending = false; }
    },
  },
  "presence.online": { perm: "presence:read", run(r) { return plOnline(r); } },
  "ui.addAction": {
    // where "channel" (10 Nov 2026): an entry in the channel menu (ui:banner). pin (composer only, one per plugin): its
    // own button in the message box instead of an entry in the 🧩 menu. icon: taken, but no longer shown (23 Dec 2026): what a
    // plugin adds has the plugin's own icon, so that it can't look like one of Hive's entries
    perm: (a) => (a.where === "message" ? "ui:message" : a.where === "channel" ? "ui:banner" : "ui:composer"),
    // ai (message only, 16 Nov 2026, ui:note): an entry that sends the message to the person's AI provider (Translate).
    // Hive offers it only where the plugin may use the AI for that message (it holds ai:generate, the channel's AI
    // helper switch is on, not user only, not a disappearing message); elsewhere it shows greyed out with the reason
    // and the plugin never gets the message.
    args: { id: "str:32", where: ["message", "composer", "channel"], label: "str:40", icon: "str?:8", pin: "bool?", ai: "bool?" },
    run(r, fr, a) {
      if (!/^[\w-]{1,32}$/.test(a.id)) throw plErr("bad_args");
      if (!r.actions.has(a.id) && r.actions.size >= 8) throw plErr("too_many");
      const label = plLine(a.label, 40);
      if (!label || (a.pin && a.where !== "composer") || (a.ai && a.where !== "message")) throw plErr("bad_args");
      if (a.pin && [...r.actions.values()].some((x) => x.pin && x.id !== a.id)) throw plErr("too_many");
      r.actions.set(a.id, { id: a.id, where: a.where, label, pin: !!a.pin, ai: !!a.ai });
      plComposerBtn();
      return true;
    },
  },
  "ui.removeAction": { args: { id: "str:32" }, run(r, fr, a) { r.actions.delete(a.id); plComposerBtn(); return true; } },
  // ui:note (16 Nov 2026): a small note under one message, drawn by Hive, only on this device, gone on reload
  "ui.note.show": {
    perm: "ui:note", args: { id: "str:64", text: "str?:4000", title: "str?:80", close: "str?:24" },
    run(r, fr, a) { return plNoteShow(r, a); },
  },
  "ui.note.hide": { perm: "ui:note", args: { id: "str:64" }, run(r, fr, a) { return plNoteHide(r, a.id); } },
  // ui:banner (10 Nov 2026): one small bar above the open channel's messages, Hive's own frame around its text
  "ui.banner.show": {
    perm: "ui:banner", args: { text: "str:160", button: "str?:24", icon: "str?:8" },
    run(r, fr, a) {
      const x = plCurrent(r);
      if (!x) throw plErr("no_channel");
      const text = plLine(a.text, 160);
      if (!text) throw plErr("empty");
      r.banner = { text, button: plLine(a.button, 24), icon: plLine(a.icon, 8), key: x.s.id + "|" + x.c.id, n: ++PL.seq };
      plBannersDraw();
      return true;
    },
  },
  "ui.banner.hide": { perm: "ui:banner", run(r) { if (r.banner) { r.banner = null; plBannersDraw(); } return true; } },
  // its own frames talk to each other through Hive (its background and its panel, say); nobody else gets it
  "ui.post": {
    args: { data: "json", to: ["background", "panel", "pip"] },
    run(r, fr, a) {
      let n = 0;
      for (const f of r.frames) if (f !== fr && (!a.to || f.surface === a.to)) { plPost(f, { ev: "post", d: { from: fr.surface, data: a.data === undefined ? null : a.data } }); n++; }
      return n;
    },
  },
  "ui.toast": {
    args: { text: "str:200" },
    run(r, fr, a) {
      if (!plEvery(r, "toast", 1500)) throw plErr("rate_limited");
      const t = plLine(a.text, 200);
      if (t) toast(`🧩 ${r.man.name}: ${t}`, { ms: 3500 });
      return true;
    },
  },
  "notify": {
    perm: "notifications", args: { title: "str:60", body: "str?:200" },
    async run(r, fr, a) {
      if (!plEvery(r, "notify", 3000)) throw plErr("rate_limited");
      const title = plLine(a.title, 60), body = plLine(a.body, 200);
      if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") { toast(`🧩 ${r.man.name}: ${title}${body ? " · " + body : ""}`, { ms: 4000 }); return "toast"; }
      const opts = { body: (title ? title + "\n" : "") + body, tag: "hive-plugin-" + r.key, data: {} };
      try { if (S.swReg) await S.swReg.showNotification(`${r.man.name} (plugin)`, opts); else new Notification(`${r.man.name} (plugin)`, opts); } catch {}
      return "system";
    },
  },
  "composer.insert": {
    perm: "ui:composer", args: { text: "str:" + LONG_MAX },
    run(r, fr, a) {
      // only right after the person picked one of its message box entries (or sent one of its /commands, clicked its bar,
      // or clicked in its own panel or window), into that box, while it still writes to the same conversation
      const w = plComposerWin(r, fr);
      if (!w) throw plErr("needs_click");
      const ta = $(CMP[w.k].ta);
      if (!ta || ta.disabled || ta.readOnly || draftHere(w.k) !== w.here) throw plErr("no_channel");
      if (w.k === "main" ? $("composer").hidden || !plCurrent(r) : !curThread() || (r.sid && T.s.id !== r.sid)) throw plErr("no_channel");
      const t = plText(a.text, Math.min(LONG_MAX, ta.maxLength > 0 ? ta.maxLength : LONG_MAX));
      if (!t) return false;
      insertAtCaret(t, ta);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    },
  },
  "storage.get": { perm: "storage", args: { key: "str:64" }, run(r, fr, a) { const d = plData(r); return Object.prototype.hasOwnProperty.call(d, a.key) ? d[a.key] : null; } },
  "storage.keys": { perm: "storage", run(r) { return Object.keys(plData(r)); } },
  "storage.set": {
    perm: "storage", args: { key: "str:64", value: "json" },
    run(r, fr, a) {
      if (!plKeyOk(a.key)) throw plErr("bad_args");
      const d = plData(r);
      d[a.key] = a.value;
      const raw = JSON.stringify(d);
      if (raw.length > PLUGIN_MAX_DATA) throw plErr("quota");
      store.set(r.dataKey, raw);
      return true;
    },
  },
  "storage.remove": { perm: "storage", args: { key: "str:64" }, run(r, fr, a) { const d = plData(r); delete d[a.key]; store.set(r.dataKey, JSON.stringify(d)); return true; } },
  "ui.pip.open": {
    perm: "ui:pip", args: { width: "int?:200:1200", height: "int?:200:1200" },
    async run(r, fr, a) {
      // a window over other apps only straight after a click (the browser's rule too)
      // (and the click was the plugin's: any click in Hive also makes the page active)
      if (!(navigator.userActivation && navigator.userActivation.isActive) || !plGesture(r, fr)) throw plErr("needs_click");
      return plOpenPip(r, a);
    },
  },
  "ui.pip.close": { perm: "ui:pip", use: false, run(r) { plCloseSurface(r, "pip"); return true; } },
  // only for a click of the person's (its entry, bar, command, or in its frame): a panel it opens itself made "only while
  // its window is open" permissions always on, and reopening at once when closed kept them on
  "ui.panel.open": { perm: "ui:panel", run(r, fr) { if (!r.panel && !plGesture(r, fr)) throw plErr("needs_click", "Only right after you click something of the plugin's."); return plOpenPanel(r, "panel"); } },
  "ui.panel.close": { perm: "ui:panel", run(r) { plCloseSurface(r, "panel"); return true; } },
  "ui.close": { surface: ["pip", "panel"], run(r, fr) { plCloseSurface(r, fr.surface); return true; } },
  // plugin commands (ui:command, see "plugin commands" below)
  "commands.register": {
    perm: "ui:command", surface: ["background"], args: { name: "str:16", description: "str?:80", args: "json?" },
    run(r, fr, a) {
      const now = Date.now();
      r.cmdRegs = r.cmdRegs.filter((t) => now - t < 60000);
      if (r.cmdRegs.length >= 20) throw plErr("rate_limited"); // 20 (re)registrations a minute
      r.cmdRegs.push(now);
      if (!/^[a-z][a-z0-9]{1,15}$/.test(a.name)) throw plErr("bad_args");
      if (plCmdReserved().has(a.name)) throw plErr("taken"); // never a built-in command's name
      for (const x of PL.run.values()) if (x.man.id !== r.man.id && x.commands.has(a.name)) throw plErr("taken"); // nor another plugin's
      if (!r.commands.has(a.name) && r.commands.size >= PL_CMD_MAX) throw plErr("too_many");
      const args = plCmdArgs(a.args);
      if (!args) throw plErr("bad_args");
      r.commands.set(a.name, { name: a.name, desc: plLine(a.description, 80), args });
      plSlashChanged();
      return true;
    },
  },
  "commands.unregister": { perm: "ui:command", args: { name: "str:16" }, run(r, fr, a) { const had = r.commands.delete(a.name); plSlashChanged(); return had; } },
  "commands.reply": {
    perm: "ui:command", surface: ["background"], args: { token: "str:32", dice: "str?:16", notice: "str?:200", done: "bool?" },
    run(r, fr, a) {
      const tk = r.cmdTokens.get(a.token);
      if (!tk || tk.used || Date.now() - tk.at > PL_CMD_MS) throw plErr("expired"); // one answer per command, within 15 s
      if ((a.dice != null) + (a.notice != null) + (a.done != null) !== 1 || a.done === false) throw plErr("bad_args");
      if (a.done) { tk.used = true; return true; } // (10 Nov 2026) taken care of, nothing to show: it opened its panel, say
      if (a.notice != null) {
        const t = plLine(a.notice, 200);
        if (!t) throw plErr("empty");
        tk.used = true;
        toast(`🧩 ${r.man.name}: ${t}`, { ms: 4500 });
        return true;
      }
      const d = diceParse(a.dice);
      if (!d || d.err) throw plErr("bad_args");
      // where the command was typed: still there, still allowed (a server plugin: its own server only)
      const { s, chId, t } = tk, c = s.channels.get(chId);
      if ((r.sid && s.id !== r.sid) || !S.servers.has(s.id) || !c) throw plErr("no_channel");
      if (t ? !(s.thr && s.thr.byId.get(t.id) === t) || !canPostInThread(s, t, s.me) : composerBlock(s, c) || isPostChan(s, chId)) throw plErr("cant_send");
      if (t ? threadSlowLeft(s, t) : slowLeft(s, chId)) throw plErr("slowmode");
      if (!S.name) throw plErr("no_name");
      tk.used = true;
      // Hive rolls, not the plugin; no preview or question in between, so nobody can re-roll a result (dice)
      const roll = diceRoll(d), box = t ? t.box : boxFor(s, chId);
      const payload = { k: "msg", t: diceText(roll), dice: roll };
      if (tk.re && box.byId.has(tk.re)) { payload.re = tk.re; replyExp(box, payload); }
      if (t) lastSentThread.set(t.id, Date.now()); else lastSent.set(chId, Date.now());
      sendOptimistic(s, t ? { t } : { chId }, payload);
      return { spec: roll.spec, rolls: roll.rolls, mod: roll.mod, total: roll.total };
    },
  },
  // games in a channel (game:play, 22 Dec 2026): the game it has open, see games.js
  "game.current": { perm: "game:play", use: false, run(r) { return gameData(r); } },
  "game.start": {
    perm: "game:play", args: { game: "str:16", title: "str:80", seats: "int:0:8", setup: "str?:6000", token: "str?:32" },
    run(r, fr, a) { if (!plGesture(r, fr)) throw plErr("needs_click"); return gameStart(r, a); },
  },
  "game.move": {
    perm: "game:play", args: { data: "str:300", status: "str?:80" },
    run(r, fr, a) { if (!a.data) throw plErr("empty"); if (!plGesture(r, fr)) throw plErr("needs_click"); return gameMove(r, a); },
  },
  // ui:overlay (16 Nov 2026): drawn on top of the chat by Hive, from the plugin's frames (see "ui:overlay" below)
  "ui.overlay.open": { perm: "ui:overlay", surface: ["background"], run(r, fr) { return plOvOpen(r, fr); } },
  "ui.overlay.close": { perm: "ui:overlay", run(r) { if (r.ov) { r.ov.el.remove(); r.ov = null; } return true; } },
  "ui.overlay.sheet": {
    perm: "ui:overlay", args: { id: "str:32", png: "str:" + PLUGIN_MAX_MSG },
    async run(r, fr, a) {
      if (!/^[\w.:-]{1,32}$/.test(a.id)) throw plErr("bad_args");
      if (!r.ovSheets) r.ovSheets = new Map();
      if (!r.ovSheets.has(a.id) && r.ovSheets.size >= OV.sheets) throw plErr("too_many");
      const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(a.png);
      if (!m) throw plErr("bad_args");
      let bytes;
      try { bytes = Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0)); } catch { throw plErr("bad_args"); }
      if (!PL_MAGIC.png.every((x, i) => bytes[i] === x)) throw plErr("bad_args"); // PNG bytes only, decoded by Hive
      let img;
      try { img = await createImageBitmap(new Blob([bytes], { type: "image/png" })); } catch { throw plErr("bad_args"); }
      if (img.width > OV.sheetEdge || img.height > OV.sheetEdge || img.width * img.height > OV.sheetPx || PL.run.get(r.key) !== r) { img.close(); throw plErr("too_big"); }
      const old = r.ovSheets.get(a.id);
      if (old) old.close();
      r.ovSheets.set(a.id, img);
      if (r.ov) plOvPaint(r);
      return { w: img.width, h: img.height };
    },
  },
  "ui.overlay.draw": { // one frame, only as the answer to an "overlay.tick"
    perm: "ui:overlay", args: { ops: "json?", hit: "json?" },
    run(r, fr, a) { if (!fr.ovFrame) throw plErr("rate_limited"); return plOvDraw(r, a.ops, a.hit); },
  },
  "ui.overlay.menu": { perm: "ui:overlay", args: { items: "json" }, run(r, fr, a) { return plOvMenu(r, a.items); } },
  "ui.overlay.set": {
    perm: "ui:overlay", args: { label: "str?:80", say: "str?:200", hide: [true] },
    run(r, fr, a) {
      const ov = r.ov;
      if (!ov) throw plErr("bad_args");
      if (a.label != null) { ov.label = plLine(a.label, 80); plOvHits(r); }
      if (a.say != null && ov.shown && plEvery(r, "ov-say", 1500)) ov.live.textContent = plLine(a.say, 200); // for screen readers
      if (a.hide) plOvSetOff(r.key, true);
      return true;
    },
  },
  // activity:read (16 Nov 2026): what happens, never what it says (see "activity:read" below)
  // (voice transcripts) the language Hive's recognizer uses for this plugin, whether this browser can, the speech pack
  "voice.status": { perm: ["voice:transcribe", "voice:attach"], use: false, run(r) { if (r.sid) throw plErr("denied"); return vtxStatus(r); } },
  "voice.setup": { perm: ["voice:transcribe", "voice:attach"], use: false, args: { lang: "str?:35" },
    run(r, fr, a) {
      if (r.sid) throw plErr("denied");
      if (a.lang != null) { if (a.lang && !VTX_LANG.test(a.lang)) throw plErr("bad_args", "That isn't a language tag like en-US."); r.vtxLang = a.lang; vtxSoon(); }
      return vtxStatus(r);
    } },
  "voice.install": { perm: ["voice:transcribe", "voice:attach"], use: false,
    async run(r, fr) {
      if (r.sid) throw plErr("denied");
      if (!plGesture(r, fr)) throw plErr("needs_click", "Only right after you click something in the plugin's panel.");
      await vtxInstall(vtxLangOf(r));
      return vtxStatus(r);
    } },
  "activity.watch": { perm: "activity:read", args: { words: "json?" }, run(r, fr, a) { if (r.sid) throw plErr("denied"); return plActWatch(r, a.words || []); } },
  // ai:generate (10 Nov 2026): the person's own AI provider, through Hive. See "AI for plugins" below.
  "ai.status": { perm: "ai:generate", use: false, run(r) { return plAiStatus(r); } },
  "ai.generate": {
    perm: "ai:generate", args: { system: "str?:8000", prompt: "str?:" + AI_MAX_IN, messages: "json?", maxTokens: "int?:16:8000", job: "str?:32" },
    run(r, fr, a) { return plAiGenerate(r, fr, a); },
  },
  "ai.stop": { perm: "ai:generate", use: false, args: { job: "str?:32" }, run(r, fr, a) { const j = r.ai; if (!j || (a.job && j.job !== a.job)) return false; j.ctl.abort(); return true; } },
  "ai.settings": { // Settings → AI keys (where the key is added), only right after a click
    perm: "ai:generate", use: false,
    run(r, fr) { if (!plGesture(r, fr)) throw plErr("needs_click"); openUserSettings("ai"); return true; },
  },
  // (permissions, 16 Nov 2026) "granted" | "denied" | "prompt" (it may ask: permissions.request after a click of yours)
  "permissions.query": { args: { name: "str:40" }, run(r, fr, a) { return plQuery(r, a.name); } },
  // Hive's own question, like Android's: Allow / Only this time / Deny (+ Don't ask again). Only right after a click
  // in the plugin's own things, one at a time, at most one every 5 s and 10 an hour per plugin; after 2 Denys it stops
  // asking (the state becomes Denied until the person changes it in Settings). Returns "granted" or "denied".
  "permissions.request": { args: { name: "str:40", reason: "str?:200" }, run(r, fr, a) { return plRequest(r, fr, a); } },
  "log": {
    args: { level: ["info", "warn", "error"], text: "str:2000" },
    run(r, fr, a) { if (DEMO && PL.testLog) PL.testLog(r.key, a.text); if (plEvery(r, "log", 200)) (console[a.level || "info"] || console.info)(`[plugin ${r.man.id}${r.sid ? " (server plugin)" : ""}]`, plText(a.text, 2000)); return true; },
  },
};
const plKeyOk = (k) => /^[\w.:-]{1,64}$/.test(k) && !["__proto__", "constructor", "prototype"].includes(k);
export function plData(r) { const d = store.json(r.dataKey, {}); return d && typeof d === "object" && !Array.isArray(d) ? d : {}; }

import { clean } from "../shared/basics.js";
import { cleanGame, GAME_MOVE, GAME_STATUS } from "../shared/messages.js";
import { toast } from "../core/helpers.js";
import { fbText } from "../ui/save-bar.js";
import { S } from "../core/state.js";
import { composerBlock, lastSent, slowLeft } from "../server/legacy-claim.js";
import { mkEl } from "../server/settings-dialog.js";
import { canSee } from "../channels/private.js";
import { lastSentThread, threadSlowLeft } from "../channels/slowmode.js";
import { isPostChan } from "../channels/forums.js";
import { dispName, srvName } from "../people/profiles.js";
import { boxFor } from "../chat/incoming.js";
import { away } from "../chat/notifications.js";
import { ding } from "../settings/sound-theme.js";
import { confirmBox } from "../ui/dialogs.js";
import { sendEvent } from "../chat/actions.js";
import { canPostInThread } from "../threads/rules.js";
import { sendFor } from "../threads/sending.js";
import { sendOptimistic } from "../chat/delivery.js";
import { inDnd } from "../settings/status.js";
import { notifLevel } from "../settings/notify-levels.js";
import { jumpToMessage } from "../chat/message-links.js";
import { isBlocked } from "../dm/friends.js";
import { PL, plErr, plGranted } from "./plugins.js";
import { plRefreshRegistry } from "./source.js";
import { plName } from "./pictures.js";
import { plEmit, plId } from "./runtime.js";
import { plCurrent, plEvery, plVisible } from "./rpc.js";
import { PL_CMD_MS, plCmdMissing } from "./commands.js";
import { plOpenPanel } from "./surfaces.js";

// ---------- games in a channel (plugins) ----------
// A plugin with "game:play" can start a game as a message and send moves for it. Hive keeps the game: who started it,
// who took a seat, every move in order, signed and sealed like any message. The rules are the plugin's: it gets the
// moves and works out the board, so everyone's app comes to the same one (a move the rules don't allow is skipped by
// every plugin alike). Hive never runs or shows anything from a move except the short status line, as text.
//   {k:"msg", t: "🎮 Chess (…)", game:{p: plugin id, g: game name, t: title, n: seats, d: setup}}   (cleanGame)
//       n: 1-8 seats, the starter has the first one; 0: no seats, everyone can play (a quiz)
//   {k:"game", ref, j: 1}                 takes the next free seat (needs Send messages, like a message)
//   {k:"game", ref, d: move, st: status}  a move; with seats only from someone who has one
// The card under the message is Hive's own (renderGame); its button opens the plugin's panel with that game (r.game).
// Older apps show the text and ignore the moves. The plugin's side: PLUGINS.md "Games".
const GAME_KEEP = 2000; // rows per game
const gameText = (g) => `🎮 ${g.t} (play it in Hive with the ${plName(g.p)} plugin)`;

// handleRow / handleThreadRow hook for {k:"game"}: true when it was kept
export function onGame(s, chId, t, box, row, p, gate, live) {
  const ref = String(p.ref || ""), rid = Number(row.id);
  if (!gate.ok || !/^\d{1,18}$/.test(ref)) return false;
  const e = p.j === 1 ? { j: true } : typeof p.d === "string" && p.d && p.d.length <= GAME_MOVE ? { d: p.d, st: clean(p.st, GAME_STATUS) } : null;
  if (!e) return false;
  const all = box.games || (box.games = new Map());
  let list = all.get(ref);
  if (!list) { if (all.size > 5000) return false; all.set(ref, list = []); }
  if (list.length >= GAME_KEEP || list.some((x) => x.rid === rid)) return false;
  list.push({ ...e, rid, s: String(p.s), n: clean(p.n, 30) || "someone", at: row.created_at });
  list.sort((a, b) => a.rid - b.rid);
  gameSoon();
  const m = box.byId.get(ref);
  if (live && m && m.game) gameTell(s, chId, t, box, m, p.s);
  return true;
}
// {seats: [uid], moves: [row], st: the last status}
function gameState(box, m) {
  const g = m.game, seats = g.n ? [m.s] : [], moves = [];
  for (const e of (box.games && box.games.get(m.id)) || []) {
    if (e.j) { if (seats.length < g.n && !seats.includes(e.s)) seats.push(e.s); } else if (!g.n || seats.includes(e.s)) moves.push(e);
  }
  return { seats, moves, st: (moves.findLast((e) => e.st) || { st: "" }).st };
}
const gameBox = (s, m) => (m.th ? (s.thr && s.thr.byId.get(m.th) || {}).box : boxFor(s, m.vch));
const gameMay = (s, m) => {
  if (m.th) { const t = s.thr && s.thr.byId.get(m.th); return !!t && canPostInThread(s, t, s.me); }
  const c = s.channels.get(m.vch);
  return !!c && !composerBlock(s, c);
};
// someone played in a game I have a seat in, and I don't have it open
function gameTell(s, chId, t, box, m, by) {
  if (by === s.me || !canSee(s, chId) || isBlocked(by) || inDnd()) return;
  const { seats, st } = gameState(box, m);
  if (!seats.includes(s.me) || [...PL.run.values()].some((r) => r.panel && r.game && r.game.m === m && !away())) return;
  toast(`🎮 ${dispName(s, by, "Someone")} played: ${m.game.t}${st ? ` · ${st}` : ""}`, { action: "Show", run: () => jumpToMessage(s.id, chId, m.id, t ? t.id : null), ms: 8000 });
  if (away() && notifLevel(s, chId) !== "none") ding();
}

// --- the card
export function renderGame(s, box, m, g, body, text) {
  const { seats, moves, st } = m.local ? { seats: g.n ? [s.me] : [], moves: [], st: "" } : gameState(box, m);
  const mine = seats.includes(s.me), free = seats.length < g.n, may = !m.local && gameMay(s, m);
  const who = g.n ? seats.map((u) => dispName(s, u, m.s === u ? m.n : "someone")).join(" vs ") + (free ? " · waiting for a player" : "") : "Everyone can play";
  const n = g.n ? moves.length : new Set(moves.map((e) => e.s)).size;
  const card = mkEl("div", { class: "poll game-card" }, mkEl("div", { class: "poll-tag", text: `🎮 ${plName(g.p)}` }), mkEl("div", { class: "poll-q", text: g.t }), mkEl("div", { class: "poll-sub", text: who }),
    st ? mkEl("div", { class: "game-st", text: st }) : null,
    mkEl("div", { class: "poll-foot game-foot" }, mkEl("button", { type: "button", class: free && !mine && may ? "primary" : "", disabled: !!m.local, text: g.n ? (mine ? "Open the game" : free && may ? "Join" : "Watch") : "Play",
      onclick: async (e) => { e.stopPropagation(); if (free && !mine && may && gameRun(s, g) && !(await gameSend(s, m, { j: 1 }))) return; gameOpen(s, m); } }),
      n ? mkEl("span", { text: g.n ? `${n} ${n === 1 ? "move" : "moves"}` : `${n} ${n === 1 ? "person" : "people"} played` }) : null));
  if (text && text.parentNode) text.replaceWith(card); else body.append(card);
}
async function gameSend(s, m, ev) {
  try { await (m.th ? sendFor(s, m, { k: "game", ref: m.id, ...ev }) : sendEvent(s, m.vch, { k: "game", ref: m.id, ...ev })); return true; }
  catch (e) { if (!e.quiet) console.error(e); toast(fbText(e, "Not sent")); return false; }
}
// the running plugin for a game: the server's first
const gameRun = (s, g) => [...PL.run.values()].filter((r) => r.man.id === g.p && plGranted(r, "game:play") && plGranted(r, "ui:panel") && (!r.sid || r.sid === s.id)).sort((a, b) => !!b.sid - !!a.sid)[0];
function gameOpen(s, m) {
  const r = gameRun(s, m.game);
  if (!r) return gameMissing(m);
  r.clickUntil = Date.now() + 10000; // the person pressed its game's button (plGesture)
  gameShow(r, s, m);
}
function gameShow(r, s, m) {
  r.game = { s, m };
  plOpenPanel(r, "panel");
  gamePost(r);
}
async function gameMissing(m) {
  const find = () => plCmdMissing(m.game.g, m.th ? "thread" : "main");
  let x = find();
  if (!x) { await plRefreshRegistry().catch(() => {}); x = find(); } // the plugin list on this device may be older than the plugin
  const a = x && x.acts[0];
  if (!a) return toast(x ? x.line : `This game needs the ${plName(m.game.p)} plugin (Settings → Plugins → Browse plugins). If you have it, reload Hive`);
  if (await confirmBox({ title: "Play this game", text: `${x.line}.`, ok: a.label })) a.run();
}

// --- what the plugin gets: {id, game, title, setup, seats, players: [{id, name, me}], moves: [{by, name, me, seat, at, data}],
// seat: mine or -1, canPlay, starter: {id, me}}. null when there's no game open for it (or it was deleted)
export function gameData(r) {
  const x = r.game;
  if (!x || !S.servers.has(x.s.id) || (r.sid && x.s.id !== r.sid)) return null;
  const { s, m } = x, box = gameBox(s, m);
  if (!box || box.byId.get(m.id) !== m || !canSee(s, m.th ? s.thr.byId.get(m.th).chId : m.vch) || !plVisible(s, m, r)) return null;
  const { seats, moves } = gameState(box, m), name = (u, n) => srvName(s, u, n);
  return { id: plId(r, "g|" + s.id + "|" + m.id), game: m.game.g, title: m.game.t, setup: m.game.d, seats: m.game.n,
    players: seats.map((u) => ({ id: plId(r, "u|" + u), name: name(u, u === m.s ? m.n : "someone"), me: u === s.me })), seat: seats.indexOf(s.me), canPlay: gameMay(s, m), starter: { id: plId(r, "u|" + m.s), me: m.s === s.me },
    moves: moves.map((e) => ({ by: plId(r, "u|" + e.s), name: name(e.s, e.n), me: e.s === s.me, seat: seats.indexOf(e.s), at: String(e.at), data: e.d })) };
}
const gamePost = (r) => plEmit("game", (x) => (x === r && plGranted(r, "game:play") ? gameData(r) : undefined));
let gameT = 0;
const gameSoon = () => { clearTimeout(gameT); gameT = setTimeout(() => { for (const r of PL.run.values()) if (r.game) gamePost(r); }, 60); };

// --- the methods' work (methods.js)
export async function gameStart(r, a) {
  const tk = a.token ? r.cmdTokens.get(a.token) : null, x = tk ? null : plCurrent(r);
  if (a.token && (!tk || tk.used || Date.now() - tk.at > PL_CMD_MS)) throw plErr("expired");
  if (!tk && !x) throw plErr("no_channel");
  const s = tk ? tk.s : x.s, chId = tk ? tk.chId : x.c.id, t = tk ? tk.t : null, c = s.channels.get(chId);
  const g = cleanGame({ p: r.man.id, g: a.game, t: a.title, n: a.seats, d: a.setup });
  if (!g) throw plErr("bad_args");
  if ((r.sid && s.id !== r.sid) || !S.servers.has(s.id) || !c) throw plErr("no_channel");
  if (t ? !(s.thr && s.thr.byId.get(t.id) === t) || !canPostInThread(s, t, s.me) : composerBlock(s, c) || isPostChan(s, chId)) throw plErr("cant_send");
  if (t ? threadSlowLeft(s, t) : slowLeft(s, chId)) throw plErr("slowmode");
  if (!S.name) throw plErr("no_name");
  if (!plEvery(r, "game", 3000)) throw plErr("rate_limited");
  if (tk) tk.used = true;
  if (t) lastSentThread.set(t.id, Date.now()); else lastSent.set(chId, Date.now());
  const box = t ? t.box : boxFor(s, chId), sent = sendOptimistic(s, t ? { t } : { chId }, { k: "msg", t: gameText(g), game: g }), m = box.rows[box.rows.length - 1];
  await sent;
  if (!m || m.local || !m.game || PL.run.get(r.key) !== r) return false; // not sent (yet): its card opens it later
  gameShow(r, s, m);
  return true;
}
export async function gameMove(r, a) {
  const x = r.game, d = gameData(r);
  if (!d) throw plErr("not_found");
  if (!d.canPlay || (d.seats && d.seat < 0)) throw plErr("cant_send");
  if (!plEvery(r, "gmove", 150)) throw plErr("rate_limited");
  if (!(await gameSend(x.s, x.m, { d: a.data, ...(a.status ? { st: clean(a.status, GAME_STATUS) } : {}) }))) throw plErr("failed");
  return true;
}

import { $, DEMO } from "../core/constants.js";
import { S } from "../core/state.js";
import { icon } from "../ui/icons.js";
import { msgSpot } from "../kit/form.js";
import { lsWait } from "../kit/list.js";
import { renderGovHead } from "../server/legacy-claim.js";
import { chanIcon, chanIconEl } from "../channels/settings.js";
import { isPostChan, renderPosts } from "../channels/forums.js";
import { gateStays, nsfwBlocked, renderNsfwGate } from "../channels/age-warning.js";
import { welcomeDraw } from "../server/new-server.js";
import { aiHead, aiIntro } from "../server/ai-modes.js";
import { boxFor, loadChannel, loadOlder } from "../chat/incoming.js";
import { boxIn, loadFailed, olderBtn } from "../chat/loading.js";
import { updateTitle } from "../chat/notifications.js";
import { cur, curChannel } from "./render.js";
import { appendMessage, logPlace, pinDrop, pinWaits } from "./message.js";
import { renderHeadExtras } from "../channels/notify-types.js";
import { threadLock } from "../threads/panel.js";
import { readSoon } from "../chat/acks.js";
import { seenDraw } from "../chat/seen-heads.js";
import { fxNewSeen, fxNewStart } from "../ui/channel-cards.js";
import { appendTtlNote, ttlNotes } from "../features/disappearing.js";
import { boxesFollow } from "../composer/boxes.js";
import { dmIntro } from "../dm/names.js";
import { homeHead } from "../dm/home.js";
import { callHead } from "../calls/view.js";
import { encBanner } from "../channels/encrypt.js";
import { pluginsView } from "../plugins/rpc.js";
import { issueHead } from "../features/issues.js";
import { boardHold, issueBoardOn, renderIssueBoard } from "../features/issue-board.js";
import { splitDirty, splitHead } from "../features/split.js";
import { topBarDraw } from "../ui/top-bar.js";

export function renderHead() {
  boxesFollow(); // (what is open may be something else than a moment ago)
  const s = cur();
  const c = curChannel();
  $("chanName").textContent = c ? c.name : s ? "no channels" : "welcome";
  $("chanIcon").replaceChildren(c ? chanIconEl(s, c) : icon("hash"));
  $("chanTopic").textContent = c && c.topic ? c.topic : "";
  $("chanTopic").title = c && c.topic ? c.topic : "";
  $("demo").hidden = !DEMO;
  $("plainBanner").hidden = !(c && c.plain);
  encBanner(s, c); // "Encrypt it" for those who may (encrypting an open channel)
  $("welcome").hidden = !!s;
  if (!s) welcomeDraw();
  $("log").hidden = !s;
  $("composer").hidden = !c;
  if (c) $("text").placeholder = `Message ${chanIcon(s, c)}${c.name}${c.plain ? " (not encrypted)" : ""}`;
  aiHead(s, c); // the AI + users warning, the AI helper's buttons (AI modes)
  renderHeadExtras(s, c);
  renderGovHead(s, c);
  homeHead(s, c); // Home: the friends page, a DM's name (friends and direct messages)
  callHead(); // the call panel (calls)
  splitHead(); // (two chats side by side)
  threadLock(); // (the thread beside)
  topBarDraw(); // the buttons beside the name
  updateTitle();
  pluginsView(); // (plugins)
}

export let renderTimer = 0;
export function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => { renderTimer = 0; renderLog({ keep: true }); splitDirty(); }, 16); // (0 again: patchMessage knows none is waiting)
}

export function renderLog({ keep = false } = {}) {
  pluginsView(); // (plugins)
  if (boardHold()) return; // a card is being dragged: redrawn on the drop (issue board)
  const log = $("log");
  if (gateStays(cur(), curChannel(), log)) return; // the warning of an age-restricted channel is on screen
  // where the log was: only a redraw in place (keep) goes back there, and reading it forces a layout of the old rows.
  // A pin waiting for this frame (pinLog) counts as at the bottom; this drawing places the log itself, so it goes
  const put = keep && !pinWaits(log) && logPlace(log);
  const prevTop = keep ? log.scrollTop : 0;
  pinDrop(log);
  const back = msgSpot(log);
  log.textContent = "";
  log._last = null;
  log._markerDone = false;
  log._marker = S.marker; log._day = new Date().toDateString(); // the "new" line and "Today" / "Yesterday" as drawn (patchMessage)
  const s = cur();
  if (!s) return;
  fxNewStart(fxNewSeen.get(s.id + ":" + s.current)); // (effect themes: new messages glow once)
  const c = curChannel();
  const box = c ? boxFor(s, s.current) : null;
  if (c && nsfwBlocked(s, c)) return renderNsfwGate(s, c, log); // age-restricted, not clicked through yet (channel features)
  if (c && isPostChan(s, c.id)) return renderPosts(s, c, log, box, keep ? prevTop : 0); // forum / media channel (channel features)
  if (c && issueBoardOn(s, c.id) && !box.failed) return renderIssueBoard(s, c, log, box, keep ? prevTop : 0); // List | Board: the board (issue board)
  if (box && box.failed) log.append(loadFailed(box, () => loadChannel(s, c.id), $("text")));
  else if (box && box.more) log.append(olderBtn(() => loadOlder(s, c.id)));
  else if (box && !boxIn(box)) log.append(lsWait(3));
  else {
    const intro = document.createElement("div");
    intro.className = "intro";
    const h = document.createElement("h2");
    const p = document.createElement("p");
    if (c && s.dm) dmIntro(s, h, p);
    else if (c) {
      h.replaceChildren("Welcome to ", ...(chanIcon(s, c) === "#" ? ["#"] : [chanIconEl(s, c), " "]), c.name);
      p.textContent = aiIntro(s, c); // what the channel's mode means (AI modes)
    } else {
      h.textContent = "No channels yet";
      p.textContent = "Make one with the + next to Channels.";
    }
    intro.append(h, p);
    log.append(intro);
  }
  if (!c) return;
  // "Alice turned on disappearing messages: 1 day" lines go between the messages, by time
  const notes = ttlNotes(s, s.current, box);
  let ni = 0;
  for (const m of box.rows) {
    while (ni < notes.length && Date.parse(notes[ni].at) <= Date.parse(m.at)) appendTtlNote(s, log, notes[ni++]);
    appendMessage(s, box, m);
  }
  while (ni < notes.length) appendTtlNote(s, log, notes[ni++]);
  seenDraw(s, box, log, false); // who has read how far
  readSoon(); // and what I can see now counts as read
  issueHead(s, c); // the filter's counts, the archived list (issue mode)
  back();
  if (put) put(); else log.scrollTop = log.scrollHeight;
}

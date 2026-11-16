---
date: 2026-11-09
branch: installbtn
base: 6745086
commit: ac1b624
merged: 2026-11-09 into main (388cc73)
task: "Permanent install button at the bottom of the server rail"
status: done
pc: work PC
---

# Install button in the server rail

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

A round "Install Hive as an app" button now sits at the bottom of the server rail and stays there while the
servers scroll. It hides when Hive already runs as an installed app. Clicking it opens the browser's own install
prompt, or short steps for the browser in use when there is none.

## What changed

- Install button pinned to the bottom of the server rail (download icon, ⤓ in Emoji mode).
- The old ⤓ in the user panel is gone, so there is one install button. The quick settings menu and the Install row
  in Settings → Data do the same thing and show whenever Hive is not installed.
- Without a browser prompt, a dialog gives steps for iOS (Share → Add to Home Screen), Android (Samsung and
  Firefox too), Edge, Chrome/Brave, macOS Safari (Add to Dock) and Firefox desktop (can't; use another browser).
  It says chats and servers stay (data is kept per site), that Apple's installed app has its own storage so you
  sign in there, and to remove an old shortcut that stopped opening and install again.

## Design decisions

- Hidden when running as an installed app: display-mode standalone, window-controls-overlay or minimal-ui, or iOS
  `navigator.standalone`; also reacts to display-mode changes and hides right after `appinstalled`.
- Demo-only hook `?demo=alice&standalone` to test the hidden state.

## Code map

- `app.js`, `style.css`, `index.html`: rail button, install dialog, shared install action for the menu and
  Settings → Data. `sw.js` and `manifest.json` unchanged.
- README line, HANDOFF note.

## Formats

none

## Tests

- `node mcp/test.mjs --offline`: 246 passed, 0 failed.
- Demo-tested (demo mode): desktop in light, 375 px in dark with the drawer open, Emoji icons, keyboard focus ring
  and Enter, pinned at the bottom with 20 extra rail buttons, hidden by the standalone hook and by a fired
  `appinstalled`, manifest and icons load.
- **Not tested:** a real browser install prompt. The test browser pane could not register `sw.js` (the file
  loads with status 200), so the prompt never fired there.

## Known limits and risks

- Whether the browser offers its own prompt depends on the service worker registering; untested in the pane.

## Follow-ups

- Check the real install prompt in Chrome/Edge on the live site.

## Ivo must do

- nothing

## Commits

- `ac1b624` Install button pinned to the bottom of the server rail
- Worktree: `wt-installbtn` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.

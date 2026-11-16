---
date: 2026-11-09
branch: plgallery
base: 75196c7
commit: 092d1bd
merged: 2026-11-09 into main (15f7824)
task: "Plugin gallery page"
status: done
pc: work PC
---

# Plugin gallery (Browse plugins)

Backfilled on 9 Nov 2026 from the agent's final chat report and git; the agent did not write this file itself.

## In short

Settings → Plugins (and Server settings → Plugins for people with Manage plugins) has a "Browse plugins" gallery:
one card per plugin with icon, description, what it may do in plain words, what's new, and buttons to turn it on
for yourself or for the server. Icons, changelog and tags come from the plugin registry and are checked by hash
like the code.

## What changed

- Cards: icon, name, version, author, description, tags, the /commands it adds, For you / For servers; each
  permission in plain words with its risk (harmless / sees some / careful) and a click for the full explanation;
  "What's new in x.y.z" with earlier versions folded; state (Installed, Installed · off, Update available, On or Off
  in this server).
- Search plus filters: All, For me, For servers, No permissions, Installed.
- Actions: "Turn on for me" (normal permission review), "Update to …" (normal update path), "Turn on for this server"
  for admins (review, then the normal signed server-plugin event), "Open settings", "Turn off" (asks first for a
  server plugin).
- Icons also show on the plugin cards in Settings and Server settings.
- Plugin repo: drew `icon.svg` for Dice and PiP companion; added icon, tags and changelog to their manifests.

## Design decisions

- New registry fields are optional, so older Hives ignore them; `tools/build-registry.mjs` still writes the old
  one-line `changes` for them. Plugin versions unchanged (code and fingerprints didn't change), so nobody is offered
  an update.
- Icons and screenshots are pinned by SHA-256 in `files` like code; max 64 KB per icon, 512 KB per screenshot; file
  kind checked by content; SVG with a DOCTYPE or entities refused; pictures shown only as `<img src=blob:>` from the
  checked bytes, never inline SVG. All registry text goes in as text.
- `homepage` must be https.

## Code map

- `app.js`, `style.css`: gallery dialog, cards, filters, actions; icons on existing plugin cards.
- `hive-plugins` repo: `tools/build-registry.mjs` checks and hashes the new fields; icons and manifests.
- README, PLUGINS.md ("The plugin gallery"), HANDOFF, hive-plugins README.

## Formats

- Registry entry, new optional fields: `icon`, `screenshots`, `author`, `homepage` (https only), `changelog` (one
  text per version), `tags`. Icon and screenshot files listed with their SHA-256 in `files`.

## Tests

- Plugin attack suite: 330 passed, 0 failed (30 new gallery tests: bad icon hash refused, oversized icon refused,
  HTML in text fields shown as text). In a brand-new demo tab where no plugin has run yet, two older "honest plugin"
  checks fail on the first run (existing test timing, not this branch); a second run passes.
- `node mcp/test.mjs --offline`: 273 passed. check-sandbox ok.
- Demo-tested (one demo person, two servers): user and server flows; light, dark with Emoji icons, high contrast
  at 375 px.
- **Not tested:** a real PNG icon or screenshots (none published yet), the live Pages site, Firefox/Safari.

## Known limits and risks

- The gallery depends on the hive-plugins Pages site serving the new registry.

## Follow-ups

- none named by the agent.

## Ivo must do

- Push `hive-plugins` first (commits `e18df38` and `d51359d`), turn on Pages for it if needed (main, root), check
  that its `registry.json` and `dice/icon.svg` load on `1vogada.github.io/hive-plugins/`, then deploy Hive.

## Commits

- `092d1bd` Plugin gallery: Browse plugins, with icons, changelog and tags from the registry
- `hive-plugins` repo: `d51359d` (icons, changelog, tags), on top of `e18df38`; not pushed at the time of the report.
- Worktree: `wt-plgallery` in the session scratchpad (work PC), pushed: yes (with main), uncommitted files: none.

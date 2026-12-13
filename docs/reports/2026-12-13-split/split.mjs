// How app.js and style.css were split into src/ on 13 Dec 2026 (kept to show how; not needed to build Hive).
//   node split.mjs <dir with the old app.js + style.css> <folder to write src/ into>, then node tools/check.mjs --fix
// Cuts at marker lines (section comments, or a declaration: then the comments right above it come along). EDITS
// (edits.json: the setters, since an imported variable can't be assigned to) are applied to app.js first; each must
// match exactly `n` times. A build of the result equals the old files with those edits, apart from blank lines.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

const [, , SRC_DIR, OUT] = process.argv;
const HEAD = '(() => {\n"use strict";\n', FOOT = "})();\n";

export const EDITS = JSON.parse(readFileSync(new URL("./edits.json", import.meta.url), "utf8"));

// [path, marker]. Marker: a line's exact text, or else the unique line it starts. "^" first: also take the comment
// lines right above it. A marker that isn't a comment always takes the comments above it.
const JS = [
  ["core/guards.js", null],
  ["core/constants.js", "^// Hive: end-to-end encrypted servers and channels on a static page."],
  ["core/helpers.js", "// ---------- helpers ----------"],
  ["ui/feedback.js", "// ---------- feedback: busy"],
  ["ui/save-bar.js", "// ---------- the save bar:"],
  ["core/crypto.js", "// ---------- crypto ----------"],
  ["core/identity.js", "// ---------- identity and signatures ----------"],
  ["core/transport.js", "// ---------- transport ----------"],
  ["core/state.js", "// ---------- state ----------"],
  ["ui/emoji-packs.js", "// ---------- emoji packs ----------"],
  ["ui/icons.js", "// ---------- UI icons ----------"],
  ["account/accounts.js", "// ---------- accounts ----------"],
  ["account/trusted.js", "// ---- trusted accounts and Hive managers"],
  ["account/vault.js", "// ---------- Your identity on every device"],
  ["account/server-list.js", "// ---- server list on the account"],
  ["features/gifs.js", "// ---------- GIFs (KLIPY / Giphy)"],
  ["server/lifecycle.js", "// ---------- server lifecycle ----------"],
  ["server/governance.js", "// ---------- server governance:"],
  ["server/gov-apply.js", "// ---------- role picker: self-assignable roles (rules)"],
  ["server/rekey.js", "// --- rekey: the same person under a new key"],
  ["server/row-gate.js", "// --- channel and thread rows: one gate"],
  ["server/legacy-claim.js", "// --- claiming a legacy server"],
  ["protected/keys.js", "// ---------- protected servers:"],
  ["protected/wraps.js", "// --- wrapping keys to people"],
  ["protected/invites.js", "// --- invites"],
  ["protected/invite-dialog.js", "// ---- the invite dialog:"],
  ["protected/joins.js", "// --- the newcomer's side: pending joins"],
  ["protected/deletes.js", "// --- real deletes and ownership"],
  ["server/welcome.js", "// ---------- welcome screen, rules, self-assignable roles"],
  ["server/role-picker.js", "// ---------- role picker (UI):"],
  ["server/settings-dialog.js", "// ---------- server settings dialog, member list, profiles"],
  ["channels/settings.js", "// ---------- channel settings: overview"],
  ["channels/private.js", "// ---------- channel features: private channels and their keys"],
  ["channels/slowmode.js", "// --- slowmode: who's exempt"],
  ["channels/keys.js", "// --- the channel keys (protected servers)"],
  ["channels/access.js", "// --- Channel settings → Access"],
  ["channels/options-tab.js", "// --- Channel settings → Options:"],
  ["channels/forums.js", "// --- forum and media channels"],
  ["channels/options.js", "// --- channel options: NSFW, icon"],
  ["server/roles.js", "// --- roles"],
  ["server/members.js", "// --- members"],
  ["server/member-list.js", "// --- member list (right side)"],
  ["people/profile-card.js", "// --- the profile card: click a name"],
  ["server/warnings.js", "// ---------- warnings:"],
  ["server/ai-modes.js", "// ---------- AI modes:"],
  ["bots/settings.js", "// ---------- bot settings:"],
  ["bots/settings-page.js", "// --- Server settings → Bots"],
  ["bots/approvals.js", "// ---------- bot approvals:"],
  ["people/profiles.js", "// ---------- profiles: picture, banner"],
  ["people/nicknames.js", "const NICK_MAX = 32;"],
  ["people/pictures.js", "// --- encrypted pictures"],
  ["people/edit-profile.js", "// --- Edit profile:"],
  ["chat/incoming.js", "// ---------- incoming rows ----------"],
  ["server/settings-logs.js", "// ---------- the settings logs, kept in this browser"],
  ["chat/live.js", "// ---------- catch-ups on focus"],
  ["chat/notifications.js", "// ---------- notifications ----------"],
  ["chat/files.js", "// ---------- files ----------"],
  ["composer/attachments.js", "// ---------- composer attachments"],
  ["chat/read-markers.js", "// ---------- pins, read markers, jump, search"],
  ["settings/sound-theme.js", "// ---------- sound, theme, settings"],
  ["composer/mentions.js", "// ---------- @mention autocomplete"],
  ["render/render.js", "// ---------- rendering ----------"],
  ["render/sidebar.js", "// ---------- channel sidebar: order, categories"],
  ["render/panes.js", "// ---------- channel sidebar: collapse and resize"],
  ["render/log.js", "function renderHead("],
  ["render/markdown.js", "// --- tiny safe formatter:"],
  ["render/highlight.js", "// --- syntax highlighting for ```"],
  ["render/message.js", "const TIME_OPTS"],
  ["render/members.js", "function renderMembers("],
  ["ui/navigation.js", "// ---------- navigation ----------"],
  ["ui/dialogs.js", "// ---------- dialogs ----------"],
  ["ui/menus.js", "// ---------- right-click menus"],
  ["ui/grouped-menus.js", "// ---------- grouped menus"],
  ["ui/emoji-picker.js", "// ---------- quick reactions"],
  ["ui/shortcodes.js", "// ---------- :shortcode: emoji"],
  ["ui/emoji-hover.js", "// --- :name: on hover:"],
  ["chat/export.js", "// ---- export a channel:"],
  ["ui/context-menus.js", "function moveToCategoryMenu("],
  ["chat/actions.js", "// ---------- message actions"],
  ["chat/flows.js", "// ---------- flows ----------"],
  ["chat/sending.js", "// ---------- sending ----------"],
  ["channels/notify-types.js", "// ---------- channel notification types"],
  ["threads/rules.js", "// ---------- threads ----------"],
  ["threads/sending.js", "// ---- sending"],
  ["threads/panel.js", "// ---- panel"],
  ["threads/composer.js", "// ---- the panel's composer"],
  ["chat/delivery.js", "// ---------- delivery status:"],
  ["chat/acks.js", "// ---- acks"],
  ["chat/seen-heads.js", "// ---------- seen heads:"],
  ["settings/prefs.js", "^// Comfort: your status, custom status"],
  ["settings/status.js", "// ---------- your status:"],
  ["settings/notify-levels.js", "// ---------- notification levels:"],
  ["ui/server-folders.js", "// ---------- server folders"],
  ["ui/quick-switcher.js", "// ---------- quick switcher"],
  ["settings/shortcuts.js", "// ---------- keyboard shortcuts"],
  ["settings/appearance.js", "// ---------- appearance ----------"],
  ["settings/sync.js", "// ---------- settings synced to your account"],
  ["settings/page.js", "// ---------- user settings page"],
  ["settings/search.js", "// ---- settings search"],
  ["settings/tab-account.js", "// --- My Account"],
  ["settings/tab-appearance.js", "// --- Appearance"],
  ["settings/tab-messages.js", "// --- Messages (settings regroup)"],
  ["settings/effects-editor.js", "// --- effect themes:"],
  ["settings/message-style.js", "// --- message style, for me:"],
  ["ui/channel-cards.js", "// ---- the channel list as cards"],
  ["settings/tab-more.js", "// --- Notifications"],
  ["settings/chatbox.js", "// ---------- chat box settings"],
  ["composer/drawer.js", "// ---- composer drawer:"],
  ["settings/chatbox-layout.js", "// ---- Settings → Chat box: the same layout"],
  ["features/disappearing.js", "// ---------- disappearing messages"],
  ["features/send-later.js", "// ---------- send later"],
  ["features/view-once.js", "// ---------- view-once mode"],
  ["features/edit-history.js", "// ---------- edit history"],
  ["features/view-once-files.js", "// ---------- view-once attachments"],
  ["chat/extras.js", "// ---------- messaging extras ----------"],
  ["composer/slash.js", "// ---- 7. slash commands"],
  ["composer/drafts.js", "// ---- 11. drafts"],
  ["chat/message-links.js", "// ---- 3. message links"],
  ["chat/forwarding.js", "// ---- 4. forwarding"],
  ["features/polls.js", "// ---- 5. polls"],
  ["features/checklists.js", "// ---- 5b. checklists"],
  ["features/embeds.js", "// ---- 6. YouTube and video embeds"],
  ["features/voice.js", "// ---------- voice messages ----------"],
  ["features/voice-transcripts.js", "// ---------- voice message transcripts"],
  ["chat/side-panels.js", "// ---- side panels (saved, inbox, search)"],
  ["chat/saved.js", "// ---- 8. saved messages"],
  ["chat/inbox.js", "// ---- 9. inbox:"],
  ["chat/search.js", "// ---- 10. search:"],
  ["chat/extras-wiring.js", "// ---- wiring (called from main"],
  ["dm/friends.js", "// ---------- friends and direct messages"],
  ["dm/direct.js", "// --- 1-on-1 DMs"],
  ["dm/names.js", "// --- names, pictures, status"],
  ["dm/inbox.js", "// --- the inbox"],
  ["dm/friend-actions.js", "// --- friend actions"],
  ["dm/groups.js", "// --- group DMs"],
  ["notes/notes.js", "// ---------- Notes to self"],
  ["notes/hidden.js", "// ---- hidden notes (tier 2)"],
  ["notes/view.js", "// ---- the view (in #homePage"],
  ["dm/home.js", "// --- Home: the button on the rail"],
  ["account/setup.js", "// ---------- guest mode and the setup wizard"],
  ["channels/clear.js", "// ---------- clearing a channel"],
  ["channels/encrypt.js", "// ---------- encrypting an open (Claude) channel"],
  ["server/emoji.js", "// ---------- custom server emoji"],
  ["plugins/plugins.js", "// ---------- plugins ----------"],
  ["plugins/manifests.js", "// ---- manifests:"],
  ["plugins/source.js", "// ---- plugin source:"],
  ["plugins/pictures.js", "// ---- the gallery's pictures"],
  ["plugins/runtime.js", "// ---- running"],
  ["plugins/rpc.js", "// ---- the RPC:"],
  ["plugins/methods.js", "// ---- the methods (API 1)"],
  ["plugins/commands.js", "// ---- plugin commands (ui:command)"],
  ["plugins/surfaces.js", "// ---- surfaces:"],
  ["plugins/overlay.js", "// ---- ui:overlay:"],
  ["plugins/activity.js", "// ---- activity:read:"],
  ["plugins/notes.js", "// ---- ui:note:"],
  ["plugins/install.js", "// ---- installing, permissions, removing"],
  ["plugins/permissions.js", "// ---- permissions, Android-style"],
  ["plugins/updates.js", "// ---- updates of the plugins hosted"],
  ["plugins/settings.js", "// ---- Settings → Plugins"],
  ["plugins/server-plugins.js", "// ---- server plugins"],
  ["plugins/gallery.js", "// ---- the plugin gallery:"],
  ["features/file-previews.js", "// ---------- file previews"],
  ["plugins/ai-provider.js", "// ---------- AI provider"],
  ["features/issues.js", "// ---------- issue mode"],
  ["features/issue-board.js", "// ---------- issue board"],
  ["features/dice.js", "// ---------- dice"],
  ["account/resets.js", "// ---------- Hive resets"],
  ["ui/install-app.js", "// ---------- install as an app"],
  ["boot.js", "// ---------- boot ----------"],
  ["ui/motion.js", "// ---------- motion:"],
  ["main.js", "main();"],
];

const CSS = [
  ["base.css", null],
  ["layout.css", "/* rail */"],
  ["messages.css", "/* messages: a fixed 36px gutter"],
  ["menus.css", "/* right-click menu */"],
  ["dialogs.css", "/* dialogs */"],
  ["chat-features.css", "/* emoji packs */"],
  ["comfort.css", "/* ===== comfort: status, custom status"],
  ["extras.css", "/* ---------- messaging extras"],
  ["profiles.css", "/* ===== profiles: pictures, profile card"],
  ["settings.css", "/* user settings page: full screen"],
  ["motion.css", "/* ===== motion: enter / exit animations"],
  ["setup.css", "/* setup wizard (new people) and the guest strip */"],
  ["channels.css", "/* ---------- channel features: private channels"],
  ["dm.css", "/* friends and direct messages:"],
  ["chatbox.css", "/* ===== chat box settings:"],
  ["voice.css", "/* ---------- voice messages:"],
  ["plugins.css", "/* ---------- plugins (PLUGINS.md)"],
  ["icons.css", "/* ---------- UI icons (app.js"],
  ["slash-dice.css", "/* ---------- slash commands: argument hints"],
  ["composer-drawer.css", "/* composer drawer (app.js"],
  ["bots.css", "/* ---------- bot settings:"],
  ["issue-board.css", "/* ---------- issue board"],
  ["send-later.css", "/* ---------- send later"],
  ["plugin-gallery.css", "/* ---------- plugin bars (ui:banner)"],
  ["role-picker.css", "/* ---------- role picker:"],
  ["scrollbars.css", "/* ---------- scrollbars:"],
  ["plugin-permissions.css", "/* ---- plugin permissions, Android-style"],
  ["view-once.css", "/* view-once attachments:"],
  ["effects.css", "/* ===== effect themes"],
  ["message-style.css", "/* ===== message style:"],
  ["notes.css", "/* Notes to self (notesDraw"],
];

// Cuts are made where the markers are; then each piece loses its trailing blank lines and tools/build.mjs puts
// exactly one back between two pieces. So the build differs from the original only in blank lines at the cuts
// (sections that followed each other without one get one; two in a row become one). check: diff -B.
function cut(text, map, what) {
  if (!text.endsWith("\n")) throw new Error(what + " doesn't end with a newline");
  const lines = text.slice(0, -1).split("\n");
  const starts = [0];
  for (const [path, marker0] of map.slice(1)) {
    let marker = marker0, up = false;
    if (marker.startsWith("^")) { up = true; marker = marker.slice(1); }
    let hits = lines.map((l, i) => (l === marker ? i : -1)).filter((i) => i >= 0);
    if (hits.length !== 1) hits = lines.map((l, i) => (l.startsWith(marker) ? i : -1)).filter((i) => i >= 0);
    if (hits.length !== 1) throw new Error(`${what} ${path}: marker ${JSON.stringify(marker)} matches ${hits.length} lines`);
    let at = hits[0];
    if (up || !/^(\/\/|\/\*)/.test(marker)) while (at > 0 && /^\/\//.test(lines[at - 1])) at--;
    if (at <= starts[starts.length - 1]) throw new Error(`${what} ${path}: out of order (line ${at + 1})`);
    starts.push(at);
  }
  let fixedGaps = 0;
  const chunks = starts.map((s, i) => {
    const part = lines.slice(s, i + 1 < starts.length ? starts[i + 1] : lines.length);
    let n = part.length;
    while (n > 0 && part[n - 1] === "") n--;
    if (i + 1 < starts.length && part.length - n !== 1) fixedGaps++;
    if (n === 0) throw new Error(`${what} ${map[i][0]}: empty`);
    return part.slice(0, n).join("\n") + "\n";
  });
  console.log(`${what}: ${chunks.length} pieces, ${fixedGaps} cuts where the blank line between them was added or trimmed`);
  return chunks;
}

let app = readFileSync(join(SRC_DIR, "app.js"), "utf8");
for (const e of EDITS) {
  const n = app.split(e.find).length - 1;
  if (n !== e.n) throw new Error(`edit ${JSON.stringify(e.find.slice(0, 60))}: expected ${e.n} matches, found ${n}`);
  app = app.split(e.find).join(e.replace);
}
writeFileSync(join(tmpdir(), "hive-app.edited.js"), app); // the old app.js with EDITS: compare a build of src/ with it (diff -B)
if (!app.startsWith(HEAD) || !app.endsWith(FOOT)) throw new Error("app.js isn't wrapped as expected");
const body = app.slice(HEAD.length, -FOOT.length);
const jsChunks = cut(body, JS, "app.js");
const css = readFileSync(join(SRC_DIR, "style.css"), "utf8");
const cssChunks = cut(css, CSS, "style.css");

if (existsSync(join(OUT, "src"))) rmSync(join(OUT, "src"), { recursive: true });
const write = (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); };
JS.forEach(([path], i) => { if (path !== "main.js") write(join(OUT, "src", path), jsChunks[i]); });
write(join(OUT, "src", "main.js"), JS.filter(([p]) => p !== "main.js").map(([p]) => `import "./${p}";`).join("\n") + "\n\n" + jsChunks[jsChunks.length - 1]);
CSS.forEach(([path], i) => write(join(OUT, "src", "css", path), cssChunks[i]));
write(join(OUT, "src", "style.css"), CSS.map(([p]) => `@import "./css/${p}";`).join("\n") + "\n");
const sizes = JS.map(([p], i) => [p, jsChunks[i].split("\n").length - 1]);
console.log(`${JS.length} modules, ${CSS.length} stylesheets`);
console.log("smallest:", sizes.slice().sort((a, b) => a[1] - b[1]).slice(0, 8).map((x) => x.join(" ")).join(", "));
console.log("largest:", sizes.slice().sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x.join(" ")).join(", "));

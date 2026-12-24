# Hive docs

One page per feature. What Hive is, how it works and what it can do: the [README](../README.md).

## Servers, channels and people

- [Making servers and channels](servers-and-channels.md): a new server, joining one, new channels and categories, who can open a channel, folders in the server list
- [Protected servers](protected-servers.md): a server key that changes when someone is kicked or banned, invites with limits, a database that refuses posts without the key
- [Copy a server's layout](copy-layout.md): a new server with the same channels and roles
- [Welcome screen and rules](welcome-screen.md): what new people see first, and what they agree to before they can write
- [Your profile](profile.md): pictures, a nickname and a picture per server, local time and birthday, custom status, private notes about people
- [Events and calendar](events.md): plan something with a time, see who's coming, reminders, a month view
- [Server statistics](statistics.md): busy hours and active channels, counted in your own app
- [Badges and name styles](badges.md): small marks a server gives to people, and colors for your own name
- [Mini games](games.md): chess, four in a row and quizzes in a channel (the Games plugin)
- [Custom commands](commands.md): a server's own /commands with a fixed answer
- [Invites that give a role](invites.md): a role and a name on an invite link
- [Friends and direct messages](friends-and-dms.md): Home, friends and their requests, DMs and group DMs, blocking
- [Roles, members, bans and the audit log](roles-and-members.md): who may do what, who is in, who is out, and who changed what
- [Role picker](role-picker.md): members give themselves roles
- [Nicknames](nicknames.md): a name for one server, and who may set it
- [Panic button](panic-button.md): one click against a raid: no new members, slowmode on, links off
- [Bans and roles with an end](ends.md): a ban or a role that ends by itself
- [Warnings](warnings.md): /warn, !warn and the warnings list
- [Trusted accounts and Hive managers](trusted-accounts.md): lifting upload and notes limits for people you trust
- [Age-restricted channels](age-restricted.md): the warning in front of one, and what shows nowhere before you click Continue
- [Issue mode](issue-mode.md): a channel that tracks its messages as issues
- [Tasks](tasks.md): a checklist item or an issue given to someone with a day, and the My tasks list
- [Clearing a channel](clearing-a-channel.md): every message of a channel removed at once
- [Your devices](devices.md): where you're signed in, signing a device out or erasing it, the new sign-in warning
- [Encrypted backup](backup.md): keys and chats in one locked file, restoring it, and the warning that it was exported
- [Deleting your account](delete-account.md): what goes and what stays

## Messages

- [Disappearing messages](disappearing-messages.md): a channel timer, or one message at a time
- [View-once mode and attachments](view-once.md): messages that go once everyone has seen them; pictures and files that open once
- [Send later](send-later.md): scheduled messages
- [Editing a picture before sending](picture-editor.md): crop, turn, draw, arrows, text, blur, cover
- [Sending when back online](outbox.md): messages written without internet wait and go out by themselves, a chat that couldn't be loaded comes by itself
- [Two chats side by side](split-view.md): one chat stays open while you're in another
- [Voice messages](voice-messages.md): record, listen, send; one that isn't sent waits in its chat
- [Video messages](video-messages.md): a short clip from your camera
- [Tables and maths](tables-and-maths.md): tables and formulas drawn in messages
- [Whiteboard](whiteboard.md): draw together live, then post the result as a picture
- [Emoji, GIFs and the list while you type](emoji-and-gifs.md): commands, names and emoji above the message box, the two pickers and their keys
- [Small message tools](message-tools.md): times in everyone's own time zone, jump to a date, message effects, swipe to reply
- [File previews](file-previews.md): text, CSV, audio, video and PDF files shown under their message
- [Notes to self](notes-to-self.md): a chat with yourself that only you can read
- [Notifications](notifications.md): popups, levels, muting for a while, words that alert you, quiet hours, a ping when a friend comes online, the number on the app icon
- [Notifications when Hive is closed](push.md): what they say, who learns what, and how to set them up
- [Photos without their location, and hiding the chat](looking-away-and-photos.md): what is taken out of files you send; blurring the chat while another window is in front

## Calls

- [Voice and video calls](calls.md): voice channels, calls in DMs, camera and screen sharing, what keeps them private, and your own call server

## AI and bots

- [AI modes](ai-modes.md): who can read a channel: users only, AI and users, or open
- [AI helper](ai-helper.md): the plugin that writes drafts and catch-ups with your own API key
- [Claude bot](claude-bot.md): Claude answering in Hive: how to run it, what goes to Anthropic
- [Jira and Confluence bot](jira-bot.md): Atlassian changes posted into channels
- [Bots](bots.md): what each bot may do, its commands, when it shows online
- [Bot approvals](bot-approvals.md): bots change a server only with a person's OK
- [Demo people for a test server](demo-people.md): made-up colleagues for a test server
- [Claude channels](claude-channels.md): the old unencrypted channels, and encrypting one

## Plugins, settings and menus

- [Plugins](plugins.md): finding and turning on plugins, their permissions, server plugins (the API: [PLUGINS.md](../PLUGINS.md))
- [What's new](whats-new.md): the list after an update, and how to add to it
- [Where settings are](settings.md): every page of your settings, a server's and a channel's, and what is on it
- [Changing the shortcuts](shortcuts.md): your own keys, and what the quick switcher (Ctrl+K) finds
- [Chat box settings](chat-box-settings.md): greentext, preview before sending and the other message box options
- [Menus](menus.md): hide and move entries, quick buttons, sections, smaller menus, the
  [buttons on top of a channel](menus.md#the-buttons-on-top-of-a-channel)
- [Building menus, windows, settings and panels](menu-style.md): the parts they are all made of, and how they look

## Accounts, security and running a Hive

- [Accounts](accounts.md): your identity, name, servers and settings on every device, the first visit, and what the database can see
- [Security model](security-model.md): what protects what, and the security notes
- [Hidden message sizes](hidden-sizes.md): why every message looks about as long as the next
- [Setup](setup.md): your own Hive: Supabase, the setup files in order, and the state of each
- [Reset](reset.md): starting a whole Hive over
- [Things Ivo asked for that are easy to forget](ivo-asked.md): how a feature is shipped and checked

## History

- [Handoff of 20 Nov 2026](handoff-2026-11-20.md): where things stood: machines, the build log from 4 to 20 Nov, branches, what was open
- [Reports](reports/README.md): one per piece of work, newest first
- [Moving Hive to hive.kiripad.dev](DOMAIN-MOVE.md): why Hive moved to its own domain, and how

## Elsewhere in the repo

- [PLUGINS.md](../PLUGINS.md): the plugin API, permissions and sandbox
- [mcp/README.md](../mcp/README.md): the MCP server for Claude
- [src/README.md](../src/README.md): the app's code: the map, the build and its rules
- [CLAUDE.md](../CLAUDE.md): notes for working on the code
- [tools/HIVE-BOT-SESSION.md](../tools/HIVE-BOT-SESSION.md): the Claude bot's rules in an interactive session

A new feature gets its own page here and a line above. `node tools/check-links.mjs` (part of `node tools/test.mjs`)
checks that every link between the pages, and every `#heading` one names, still leads somewhere.

Until 13 Dec 2026 these pages were sections of README.md and parts of HANDOFF.md ([how they moved](reports/2026-12-13-docs.md)).

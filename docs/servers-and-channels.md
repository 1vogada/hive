# Making servers and channels, joining, and folders

## A new server

The **+** at the end of the server list → **Create a server**. The page you see without a server, the last question of the [first visit](accounts.md#the-first-visit) and the [quick switcher](shortcuts.md#the-quick-switcher) (`> create`) open the same window.

- **Name and picture**: without a picture it shows the letters of the name. Both can be changed later in Server settings → Overview.
- **Start with**: an empty server with one channel, or **The layout of another one**: the channels and roles of a server you're in ([what is copied](copy-layout.md)). Only asked when there is one you can copy.
- The window says that the server is [protected](protected-servers.md), or why it can't be: this Hive's database hasn't had `setup-servers.sql`. When the database doesn't answer, it waits instead of making a server without protection (**Try again**).

It stays open until the server is there, and says so when something didn't work; nothing half-made stays behind. Then **Invite people** opens in the new server.

## Joining a server

The **+** → **Join with an invite** and paste the link. The window says at once what it is: an invite to a protected server (someone in it lets you in), the one link of a server that isn't protected (you're in right away), a server you're in already, one you asked to join before, or not an invite, and why. On a phone **Paste** takes it from the clipboard.

**Waiting to be let in** lists the servers you asked that haven't answered; click one to see the request or cancel it. A link you open instead of pasting it asks first: [Protected servers](protected-servers.md).

## Leaving, renaming, deleting

- **Leaving**: right-click the server → **Leave server**. The question says what coming back takes (a new invite, or its link when it isn't protected). If you own it, it offers to make someone else the owner first, or to delete it when nobody else is in it. You're off its member list then, and your other devices leave it too: the ones that are open at once, the others when Hive starts there. Without a connection you only leave it on this device, and its people still see you in the list.
- **Renaming**: right-click a server or a channel → **Rename server**, **Rename channel**, **Change topic**.
- **Deleting a channel** takes it away for everyone, but its messages stay in the database, encrypted. The question offers to export them first, or to [clear the channel](clearing-a-channel.md), which takes them off the database too. Deleting a category keeps its channels.

## A new channel

The **+** next to "Channels", or right-click a category → **New channel here**, then its kind. It needs Manage channels; the kind can still be changed in the window.

| Kind | What it is |
| --- | --- |
| Text | messages, files and threads |
| Announcements | only people who manage it write, everyone reads |
| Forum, Media | every post is a thread with a title; a gallery of pictures and videos |
| Voice, Stage | [talking](calls.md), with a call server |

- **Name**: small letters and digits of any alphabet (`общи-приказки`, `日本語`), - and _. A space or a dash of any kind becomes a -, other signs and emoji go (a channel can have an [icon](settings.md) instead). The box says what your words become, and when there is a channel with that name already, or with one that only looks the same (`аnnоuncеments` with three Cyrillic letters). So do Rename and the channel's Overview.
- **Private channel**: only the owner, administrators and the people and roles you add [can open it](#who-can-open-a-channel). In a protected server it gets a key of its own; in one that isn't protected it is only hidden, and the window says so.
- **Who can read it**: people only, or AI members too ([AI modes](ai-modes.md)).
- **Topic and notifications**: a line beside the channel's name, and what it notifies ([more in its settings](settings.md)).

**Clone channel** in a channel's menu (or **Make a copy** on its Overview) makes another one with the same settings and permissions, without the messages. When the copy lets someone in whom the original keeps out, because you may not set that for them, it says who.

**`#name` in a message** is a link to that channel, also in a poll, a checklist, an event and a channel's description and guidelines. Type `#` and pick one from [the list](emoji-and-gifs.md#the-list-above-the-message-box), or write it yourself. It is only a link for people who can see the channel; to everyone else it is a word like any other. When two channels have one name, it leads to the older one (of those that you can see), wherever they are in the list. After a channel is renamed, the old name in older messages is no link any more.

**Category** in the menu of the **+** makes a heading in the channel list, with the channels you pick. Right-click a channel → **Move** puts it into another one, or drag it there.

## Who can open a channel

Right-click a channel → **Settings** → **Access** (needs Manage channels; everyone else sees there how it is):

- **Private channel**: only the owner, administrators and the people and roles on the list can open it.
- **Limit it further**: a **Lowest role** (whoever has no role that high can't open it, whatever else they are allowed; when that role is deleted only the owner and administrators can, and deleting it says so first) and **Keep out** (people who can't open it, also when a role of theirs could).
- **"5 people can open it"** lists them and says why, with what you have chosen so far.

The page **Permissions** has the same right as "View channel", next to writing, reacting and the others: for everyone, a role or one person. What one role allows wins over what another role denies, so a role that is denied keeps nobody out whom another role lets in.

- In a server where **View channels** is off for everyone and a role has it, that role opens a private channel too. It stands under the list ("Sees every channel, so this one too"), and there you can take it out. A new channel that isn't private is open to such roles only, and its window says so.
- Who can open it only changes with **Save**. When people get in who couldn't open it before, Save asks first and names them: they can read back what was written before, and nobody can take that back.
- Only what you changed is saved: whom another manager let in or took out meanwhile stays in or out.
- Whoever changes it stays in: when you would lose the channel yourself, you are put on the list.
- You can only set what your own roles allow you. Is more than that set for someone, you can't change a part of it: **Clear all** on their page in Permissions takes it all away, then you can set what you may.
- **What it doesn't hide:** in a protected server nobody else can read a private channel, not even a moderator. But its name can still show in the audit log ([security model](security-model.md)).

## Folders in the server list

- Drag a server onto another one, or right-click it → **Folder** → **New folder…**.
- Click a folder to open and close it. Right-click it to mark everything in it as read, give it a color, or **Edit folder…**: its name, color and servers, in the order you drag them. **Take the folder apart** puts the servers back in the list.
- A folder is only yours, and syncs with your account like your other settings.

## Code

`src/server/new-server.js` (the windows, and the page without a server), `src/server/lifecycle.js` (`createServer`, `addServer`), `src/channels/new-channel.js`, `src/channels/names.js` (`#name` as a link and in the list), `channelSlug` in `src/shared/basics.js` (what a name may be: the app and the MCP server use the same rule), `src/channels/access.js` and `permissions.js` (who can open it), `src/chat/flows.js` (the questions), `src/ui/server-folders.js`.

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

- **Name**: small letters without spaces or signs. The box says what your words become, and when there is a channel with that name already.
- **Private channel**: only the owner, administrators and the people and roles you add can open it. In a protected server it gets a key of its own; in one that isn't protected it is only hidden, and the window says so.
- **Who can read it**: people only, or AI members too ([AI modes](ai-modes.md)).
- **Topic and notifications**: a line beside the channel's name, and what it notifies ([more in its settings](settings.md)).

**Category** in the same menu makes a heading in the channel list, with the channels you pick. Right-click a channel → **Move** puts it into another one, or drag it there.

## Folders in the server list

- Drag a server onto another one, or right-click it → **Folder** → **New folder…**.
- Click a folder to open and close it. Right-click it to mark everything in it as read, give it a color, or **Edit folder…**: its name, color and servers, in the order you drag them. **Take the folder apart** puts the servers back in the list.
- A folder is only yours, and syncs with your account like your other settings.

## Code

`src/server/new-server.js` (the windows, and the page without a server), `src/server/lifecycle.js` (`createServer`, `addServer`), `src/channels/new-channel.js`, `src/chat/flows.js` (the questions), `src/ui/server-folders.js`.

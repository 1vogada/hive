# Emoji, GIFs and the list while you type

## The list above the message box

Type `/`, `@`, `#` or `:` with two letters, and what fits comes up right above the box: commands, people, channels and emoji. It is the
same in a channel, in a thread, in the [second chat](split-view.md) and while you edit a message (commands don't work there).

- **↑ ↓** and **Page up / Page down** go through it, **Enter** or **Tab** takes one, and so does a click or a tap. **Esc** closes
  it for this word. The line at the bottom says which keys do something. **Ctrl+Z** takes back what was put in.
- **`/`** alone shows every command in groups: this server's own first, then Hive's, each plugin's and each bot's. Commands
  that don't work here are at the end, with the reason and the button that helps (**Add it**, **Allow**, **Swap the two**).
  Keep typing to narrow it down, by the name or by what it does: `/dice` finds `/roll`.
- **After a command's name** the list shows what can follow it, with the part you are typing marked, the values it can take, and
  in red what is wrong before you send. **Tab** takes a value and goes to the next part, **Enter** sends the message. A command
  with something wrong in it isn't sent: the text stays.
- **`@`** finds people by any part of their name and by your [private nickname](nicknames.md) for them. Who wrote here
  lately comes first, someone who can't see this channel last. Under them are the roles you may mention, and @everyone with the
  right for it. Someone who calls themselves "everyone" or "here" can't be mentioned alone by you then: their row says that it
  rings the whole channel.
- **`#`** finds the channels of this server that you can see, by the start of any word in their name. What goes out is the name as
  you read it (`#general`), and everyone who can see that channel can click it. A lock and "Private" beside one: not everyone
  who reads this chat can open it, and for them it is only a word. Of two channels with one name the older one is listed. See
  [Making servers and channels](servers-and-channels.md#a-new-channel). "we're #1" is left alone: there Enter sends.
- **`:sm`** finds emoji by their name, this server's own first, then the ones you use. `:name:` typed out becomes its emoji by itself.
  A time such as "see you at :30" goes out with **Enter** as it is; there **Tab** takes an emoji, or Enter after an arrow key. A face
  (":-D") brings no list.

In code (between two backticks, or in a block between three) nothing comes up for a name or an emoji: there it is only text.

Each of these has its switch in Settings → Chat box → **While you type**. Without the list the commands still work.

## The emoji picker

The smiley in the message box (or in the drawer behind **^**), **More emoji** on a message for a reaction, and every place that
takes an emoji: a channel's icon, a badge, a status, a tag.

- **Start typing** to search, wherever the focus is. Names, words and `:names:` are found, also of the server's own emoji.
- **↓** goes from the search box into the emoji, the arrows, **Home**, **End** and the page keys walk through all of them, and the one
  that is marked stands big at the bottom with its name. **Enter** takes it. With **Shift** the picker stays open, so you can
  take several. A click in the message box's picker always leaves it open; a reaction closes it unless you hold Shift.
- **The row of icons** goes to a group: the server's own, the ones you used last, then the usual groups.
- **The hand** beside the search box sets the skin tone for all of them.
- On a phone it is a sheet along the bottom. What you have written stands under the emoji, with a button that takes the last thing back.

Adding emoji of your own to a server: Server settings → Emoji. How emoji are drawn (your device's, iOS's or Discord's): Settings →
Appearance → **Emoji style**.

## GIFs

The **GIF** button in the message box, or `/gif cat`. A click sends the GIF, as a reply when you were writing one.

- **Before you type** you see what is popular, with a row of ready words to click. The search starts by itself while you type.
- **Keys**: **↓** goes into the GIFs, the arrows from one to the next, **Enter** sends it, **Tab** goes to its star.
- **Favourites**: the star on a GIF keeps it (point at it with the mouse; on a phone it always shows), and so does a right-click
  on a GIF in the chat → **Add GIF to favourites**. They are in the tab **Favourites**, newest first. That takes a
  [Hive account](accounts.md), and you have them on all your devices.
- **Where they come from** stands at the bottom right. Click **KLIPY** or **GIPHY** to leave that one out, once more to have it back.
- **Its size** on a computer: drag its left or top edge, or the corner between them. A double click there puts it back. The size is
  remembered on this device.
- **Esc**, a click beside it or once more on **GIF** closes it. It stays while you scroll the chat behind it or look something up in
  another window.

When one of the two doesn't answer you get the other one's GIFs, a line that says so, and **Try again**. A search needs a key in
`config.js` (`klipyKey`, `giphyKey`; the lines above them say where to get one). Without one, a pasted link from klipy.com or
giphy.com still shows as a GIF. KLIPY and GIPHY see your search words and your internet address (KLIPY also a random number
this browser made up), not who you are in Hive or where you post.

## How it works

`src/composer/suggest.js` draws the list and has its keys; what is in it comes from `src/composer/slash-list.js` (commands),
`src/composer/mentions.js`, `src/channels/names.js` (`#`) and `src/ui/shortcodes.js`. A plugin's or a server's commands show up by themselves. The pickers are
`src/ui/emoji-picker.js` (its data and what you used last: `emoji-data.js`) and `src/features/gif-picker.js` (searching, favourites
and GIFs in messages: `gifs.js`), both a pop-up of the kit ([openPop](menu-style.md)). Nearly two thousand emoji buttons are made a few
lines at a time, as they come near. On this device: `hive-emoji-recent`, `hive-skin`, `hive-gif-off`, `hive-gif-width`,
`hive-gif-height`; favourites are the account's `gif_favs`. Check: `tools/bench/pickers.mjs`.

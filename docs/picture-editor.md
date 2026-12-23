# Editing a picture before sending

Add a picture to a message (📎, paste or drop) and click it, or the ✎ on it, above the message box. Also in threads.
Not for GIFs, which would lose their movement.

It opens as large as the window. The tools are in the line over the picture (on a phone under it, by your thumb; on a phone held
sideways left of it), each with its letter:

- **Crop** (C): the whole picture is marked. Pull a corner or a side, or drag over the part to keep, then **Crop**, Enter or Done.
  **Free, Square, 4:3** and **16:9** keep a shape (3:4 and 9:16 on a tall picture), and the button with the two triangles mirrors
  the picture. The size you'll get is under the title.
- **Turn right** (R) for photos on their side.
- **Draw** (D), **Arrow** (A), **Box** (B) and **Text** (T), in eight colours (1 to 8) and three sizes. Text: click where it goes and
  type; a colour or a size you pick then is for that text. Hold Shift for a straight arrow or a square.
- **Blur** (U) makes an area unreadable; **Cover** (V) puts a solid box over it. For passwords and the like use Cover.
- **Undo** and **Redo**: the arrows, or Ctrl+Z and Ctrl+Y.
- **Closer**: + and −, or Ctrl and the mouse wheel, or two fingers. Move about with the wheel, two fingers, Space held down, or the
  hand (H), which is there while you're close. The number between − and + (or 0) shows all of it again.
- **Without a mouse**: Tab to the picture. The arrow keys move a point, Enter starts a line there and ends it. With Crop picked the
  arrows move what is marked, with Shift they make it smaller or larger, and Enter crops.

**Done** puts the finished picture in your message; **Cancel**, ✕ or Esc leaves the old one (they ask once more when something is
changed). Open a picture again that you edited and there is **Back to the original**, beside undo, for as long as it is in the
message box.

Everything happens on your device. What is sent is a new picture with the changes in it: no original, no steps, no photo
details (place, camera). What you cropped, blurred or covered isn't in the file. Blur boils the area down to a few cells
with random noise, so letters can't be worked out from it the way they can from a plain blur or a fine mosaic. The same in short is
behind ⓘ at the top right of the window.

A PNG stays a PNG (sharp screenshots) unless that comes out over 4 MB, then it becomes WebP. The original of an edited picture is
only kept in memory, with the attachment it belongs to: it goes when the message is sent or the picture is taken out.

Code: `src/composer/image-editor.js`, opened from `renderTray` in `src/composer/attachments.js`. The surface (zoom, fingers, keys,
typing on it), how strokes look and the bar of tools are in `src/composer/drawing.js` and `src/css/drawing.css`, which the
[whiteboard](whiteboard.md) uses too.

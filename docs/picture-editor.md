# Editing a picture before sending

Add a picture to a message (📎, paste or drop) and click it, or the ✎ on it, above the message box. Also in threads.
Not for GIFs, which would lose their movement.

- **Crop**: drag over the part to keep, move it or pull its corners, then Crop. **Turn right** for photos on their side.
- **Draw, Arrow, Box, Text** in eight colours and three sizes.
- **Blur** makes an area unreadable; **Cover** puts a solid box over it. For passwords and the like use Cover.
- Undo and redo: the arrows, or Ctrl+Z and Ctrl+Y. Done puts the finished picture in your message; Cancel leaves the old one.

Everything happens on your device. What is sent is a new picture with the changes in it: no original, no steps, no photo
details (place, camera). What you cropped, blurred or covered isn't in the file. Blur boils the area down to a few cells
with random noise, so letters can't be worked out from it the way they can from a plain blur or a fine mosaic.

A PNG stays a PNG (sharp screenshots) unless that comes out over 4 MB, then it becomes WebP. Code:
`src/composer/image-editor.js`, opened from `renderTray` in `src/composer/attachments.js`.

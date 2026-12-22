# Photos without their location, and hiding the chat

## No location in photos

Phones write where and when a photo was taken, and with what, into the file. Hive encrypts files, but everyone in the
channel can save them. So before a file is encrypted `src/composer/strip-meta.js` takes that out, for messages, forum
posts and notes. There is no switch.

| File | What happens |
|---|---|
| JPEG, PNG, WebP | Exif, XMP, IPTC, comments and text parts are cut out. The picture itself is not compressed again. The colour profile and which way up it is stay. Extra pictures or a video hidden after a JPEG (motion photos) go too |
| HEIC, AVIF, TIFF, DNG | the location is overwritten in place; the date and the camera's name stay |
| MP4, MOV, 3GP | the location is overwritten in place; the date stays |
| A picture that can't be read | drawn again as a new picture; if that fails too it isn't added, and a message says so |

Not touched: PDFs, office files, ZIPs and other files. Photos sent before 22 Dec 2026 keep what they had.
`node tools/strip-meta.test.mjs` (part of `node tools/test.mjs`) checks every kind.

## Hide the chat when you look away

Settings → Privacy & Safety → What others can see → **Hide the chat when I look away** (off until you turn it on): messages,
names and what you are typing are blurred while another window is in front, also in the picture a window switcher shows. Notification popups
still show their text. Code: `src/settings/look-away.js`, the styles in `src/css/comfort.css`.

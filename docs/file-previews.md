# File previews

Every file is decrypted in your browser, as before; nothing new is stored or sent. Files are treated as hostile:

- **Text-like** (`.txt .log .md .json .csv .tsv` and code: `.js .ts .py .c .css .html .sql .svg .sh .yaml` and more, or a
  `text/*` type): only ever put in the page as text. Code (HTML and SVG included) is shown, never run or rendered. Markdown
  goes through Hive's own message formatter (no HTML, no pictures; links work like in messages), up to 40 KB, then plain.
  At most the first 200 KB is decoded; files that look binary get no preview. Folded to 12 lines with Show more.
- **Lazy:** text files up to 256 KB decrypt when they scroll into view; bigger ones only after "Show a preview".
  Audio, video and PDF only on a click.
- **Audio** (mp3, ogg/opus, wav, m4a/aac, flac, webm, if the browser can play it) and **video**: a `blob:` URL whose type
  comes from Hive's own list, never the sender's type string. Videos start muted. One player at a time.
- **PDF:** must start with `%PDF-`, then opens in a new tab in the browser's own PDF viewer (`application/pdf` blob).
- Settings → Messages: "File previews" off → every file is a download card; "Video embeds" off → no video players.
- Video links: a link whose file name has a broken `%` escape (like `%E0`) used to throw and blank the whole channel; it
  now stays a plain link (security audit, 8 Nov).

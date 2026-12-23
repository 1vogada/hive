import { store } from "../core/helpers.js";
import { S } from "../core/state.js";
import { emojify } from "./emoji-packs.js";

// ---------- UI icons ----------
// Hive's own icons for its buttons, menus and labels. Never for what people write: messages, reactions,
// names, channel/tag emoji and the emoji picker keep their emoji. One style: 24×24 grid, 2px stroke,
// round caps and joins, currentColor (so every theme, high contrast too, just works); ".f" parts are filled.
// prefs.icons: "hive" (these, the default) | "emoji" (the emoji Hive used before, ICON_EMOJI, drawn in my
// emoji style like messages are).
//   icon(name | glyph, {title, cls, mode}) → <span class="ui-ico" data-ico="name" aria-hidden="true">. A
//     glyph (an old emoji like "🧵") is mapped to its name; one that isn't ours stays as text (emojified).
//     title: a labelled image (role="img") instead of aria-hidden. mode: draw it in that mode always.
//   iconText("🔒 Locked") → [icon("lock"), " Locked"] when the text starts with one of our glyphs, else [text]. Only for words of
//     Hive's own: what people wrote (a name, a role) is put in as it is, their emoji stays an emoji
//   setIcon(el, name), setIconText(el, text): replace el's content
//   mkEl(tag, {ico: "lock", text: "Locked"}) puts the icon first; {itext: "🔒 Locked"} = iconText
//   openMenu items: {icon: "lock"} (or the old glyph) goes through icon()
//   iconsRefresh(root): redraws every icon after a mode or emoji style change
export const ICON_SVG = {
  chat: '<path d="M4.5 4.5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H12l-5 3.5v-3.5H4.5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z"/>',
  thread: '<path d="M16.5 7.5V5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 5v6.5A1.5 1.5 0 0 0 4 13h1.5v3l2.5-2.2"/><path d="M10 8.5h10a1.5 1.5 0 0 1 1.5 1.5v6.5A1.5 1.5 0 0 1 20 18h-1.5v3L15 18h-5a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 10 8.5z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/>',
  pin: '<path d="M9 3.5h6M10 3.5v5.2a2 2 0 0 1-.6 1.4L7 12.5V14h10v-1.5l-2.4-2.4a2 2 0 0 1-.6-1.4V3.5M12 14v6.5"/>',
  unread: '<path d="M13 4.5H6.5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2.2V20l4-3.5h4.8a2 2 0 0 0 2-2V11"/><circle cx="18.5" cy="5.5" r="3" fill="currentColor" stroke="none"/>',
  checks: '<path d="M2.5 12.5l4 4 8.5-9"/><path d="M11.5 15.5l1.5 1.5 8.5-9.5"/>',
  bookmark: '<path d="M6.5 3.5h11v17L12 16.5l-5.5 4z"/>',
  inbox: '<path d="M3.5 13.5L6 5.5h12l2.5 8V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z"/><path d="M3.5 13.5H8l1.5 2.5h5l1.5-2.5h4.5"/>',
  link: '<path d="M10 13.5a4.5 4.5 0 0 0 6.4.4l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4l-1.3 1.3"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4-.4L5 12.7a4.5 4.5 0 0 0 6.4 6.4l1.3-1.3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15.5 4.7a3.5 3.5 0 0 1 0 6.6M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  "user-x": '<circle cx="10" cy="8" r="4"/><path d="M3 20.5a7 7 0 0 1 11-5.7M16.5 15l5 5M21.5 15l-5 5"/>',
  "user-plus": '<circle cx="10" cy="8" r="4"/><path d="M3 20.5a7 7 0 0 1 11-5.7M19 14v7M15.5 17.5h7"/>',
  "user-minus": '<circle cx="10" cy="8" r="4"/><path d="M3 20.5a7 7 0 0 1 11-5.7M15.5 17.5h7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  more: '<circle class="f" cx="5" cy="12" r="1.75"/><circle class="f" cx="12" cy="12" r="1.75"/><circle class="f" cx="19" cy="12" r="1.75"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  "bell-off": '<path d="M8.6 5.9A6 6 0 0 1 18 11v4M6 11v5.5L4.5 18H18M10 20.5a2 2 0 0 0 4 0M3.5 3.5l17 17"/>',
  gear: '<path d="M9.93 5.31l.22-2.93h3.7l.22 2.93a7 7 0 0 1 2.69 1.55l2.65-1.27 1.85 3.2-2.43 1.66a7 7 0 0 1 0 3.1l2.43 1.66-1.85 3.2-2.65-1.27a7 7 0 0 1-2.69 1.55l-.22 2.93h-3.7l-.22-2.93a7 7 0 0 1-2.69-1.55l-2.65 1.27-1.85-3.2 2.43-1.66a7 7 0 0 1 0-3.1L2.74 8.79l1.85-3.2 2.65 1.27a7 7 0 0 1 2.69-1.55z"/><circle cx="12" cy="12" r="2.75"/>',
  download: '<path d="M12 3.5V15M7 10.5l5 5 5-5M4.5 17.5v3h15v-3"/>',
  upload: '<path d="M12 15.5V4M7 8.5l5-5 5 5M4.5 17.5v3h15v-3"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  sliders: '<path d="M3.5 7.5h9M17.5 7.5h3M3.5 16.5h3M11.5 16.5h9"/><circle cx="15" cy="7.5" r="2.5"/><circle cx="9" cy="16.5" r="2.5"/>',
  grip: '<circle class="f" cx="9" cy="6" r="1.5"/><circle class="f" cx="15" cy="6" r="1.5"/><circle class="f" cx="9" cy="12" r="1.5"/><circle class="f" cx="15" cy="12" r="1.5"/><circle class="f" cx="9" cy="18" r="1.5"/><circle class="f" cx="15" cy="18" r="1.5"/>',
  home: '<path d="M3.5 11.5L12 4l8.5 7.5"/><path d="M6 9.5v11h12v-11M10 20.5v-6h4v6"/>',
  medal: '<circle cx="12" cy="15" r="5.5"/><path d="M8.6 10.7L5.5 3.5h4l2.5 6 2.5-6h4l-3.1 7.2"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5"/>',
  database: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
  contrast: '<circle cx="12" cy="12" r="9"/><path class="f" d="M12 3a9 9 0 0 1 0 18z"/>',
  access: '<circle class="f" cx="12" cy="4.6" r="1.9"/><path d="M4.5 8.6c2.4.9 4.9 1.3 7.5 1.3s5.1-.4 7.5-1.3M12 9.9v5M12 14.9l-3.2 6M12 14.9l3.2 6"/>',
  hash: '<path d="M9.5 3.5l-2 17M16.5 3.5l-2 17M4.5 8.5h16M3.5 15.5h16"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  attach: '<path d="M20 11l-7.8 7.8a5 5 0 0 1-7-7l8.3-8.3a3.3 3.3 0 0 1 4.7 4.7l-8.1 8.1a1.7 1.7 0 0 1-2.4-2.4L15 6.6"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14.5a4.5 4.5 0 0 0 8 0"/><circle class="f" cx="9" cy="9.5" r="1.25"/><circle class="f" cx="15" cy="9.5" r="1.25"/>',
  poll: '<rect x="4" y="12" width="4" height="8" rx="1"/><rect x="10" y="4" width="4" height="16" rx="1"/><rect x="16" y="8.5" width="4" height="11.5" rx="1"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M9.8 5.8a9 9 0 0 1 2.2-.3c6 0 9.5 6.5 9.5 6.5a16.4 16.4 0 0 1-2.8 3.6M6.2 7.4A15.8 15.8 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.3-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17"/>',
  send: '<path d="M4 4.5L21 12 4 19.5 6.8 12z"/><path d="M6.8 12H12"/>',
  back: '<path d="M19.5 12h-15M10.5 6l-6 6 6 6"/>',
  next: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>', // (the channel header's forward button: "forward" is the message one)
  up: '<path d="M12 19.5v-15M6 10.5l6-6 6 6"/>',
  chevup: '<path d="M6.5 14.5l5.5-5.5 5.5 5.5"/>', // the ^ of the message box drawer (composer drawer)
  down: '<path d="M12 4.5v15M6 13.5l6 6 6-6"/>',
  chevdown: '<path d="M6.5 9.5l5.5 5.5 5.5-5.5"/>',
  chevright: '<path d="M9.5 6.5l5.5 5.5-5.5 5.5"/>',
  edit: '<path d="M16 4l4 4L9 19l-5 1 1-5z"/><path d="M13.5 6.5l4 4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 7.7-1.6"/>',
  crown: '<path d="M3.5 7.5L8 12l4-7 4 7 4.5-4.5-2 11.5h-13z"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/>',
  reply: '<path d="M9.5 6.5L4 12l5.5 5.5"/><path d="M4 12h9.5a6.5 6.5 0 0 1 6.5 6.5v1"/>',
  forward: '<path d="M14.5 6.5L20 12l-5.5 5.5"/><path d="M20 12h-9.5A6.5 6.5 0 0 0 4 18.5v1"/>',
  quote: '<path d="M5.5 5.5v13M10 8.5h9M10 12h9M10 15.5h6"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5v-4M9.5 2.5h5M18 7.5l1.5-1.5"/>',
  alarm: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2M3.5 6l3-2.5M20.5 6l-3-2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6.5V12l3.5 2.5"/>', // a time in a message (times)
  history: '<path d="M4 12a8.3 8.3 0 1 0 2.6-6M4 4v4.5h4.5"/><path d="M12 7.8V12l3 2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 2.5v4.5M16 2.5v4.5"/>', // jump to a date
  party: '<path d="M8.5 9L3 21l12-5.5z"/><path d="M14 8.5c1-1 1-2.5 0-4M16 11c1.5-1.5 3.5-1.5 5-.5M12.5 11.5L18 6"/><path d="M19 3h.01M21 6.5h.01M17.5 15.5h.01"/>', // message effects
  crop: '<path d="M7 2.5V17h14.5M2.5 7H17v14.5"/>', // the picture editor and the whiteboard
  easel: '<rect x="3" y="4" width="18" height="12.5" rx="1.5"/><path d="M8 20.5l2-4M16 20.5l-2-4M7 12.5c1.5-4 3-4 4-1.5s2.5 1.5 5.5-3"/>',
  eraser: '<path d="M4.5 15.5L14 6a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L12 20H8.5l-4-4a.4.4 0 0 1 0-.5zM9.5 10.5l6 6M12 20h8"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  swap: '<path d="M4 8.5h15M15.5 5l3.5 3.5-3.5 3.5M20 15.5H5M8.5 12L5 15.5 8.5 19"/>',
  arrow: '<path d="M5 19L19 5M10 5h9v9"/>',
  square: '<rect x="4" y="5" width="16" height="14" rx="1.5"/>',
  cover: '<rect class="f" x="4" y="7" width="16" height="10" rx="1.5"/>',
  text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
  droplet: '<path d="M12 3.5c3.5 4.2 6 7 6 10.5a6 6 0 0 1-12 0c0-3.5 2.5-6.3 6-10.5z"/><path d="M9 14.5a3 3 0 0 0 3 2.5"/>',
  mirror: '<path d="M12 3.5v2M12 8.5v2M12 13.5v2M12 18.5v2"/><path d="M8.5 7v10H3zM15.5 7v10H21z"/>',
  rotate: '<rect x="4" y="10" width="11" height="10.5" rx="1.5"/><path d="M12 4.5h2a6 6 0 0 1 6 6V13M17.5 10.5L20 13l2.5-2.5M14 2L11.5 4.5 14 7"/>',
  redo: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.5h-4.5"/>',
  sigma: '<path d="M17.5 6.5V4H6l6 8-6 8h11.5v-2.5"/>', // tables and maths
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15M15 4.5v15"/>',
  "align-left": '<path d="M4 5.5h16M4 10h10M4 14.5h16M4 19h10"/>', "align-center": '<path d="M4 5.5h16M7 10h10M4 14.5h16M7 19h10"/>', "align-right": '<path d="M4 5.5h16M10 10h10M4 14.5h16M10 19h10"/>',
  hourglass: '<path d="M6.5 3.5h11M6.5 20.5h11M8 3.5V6c0 3 4 3.5 4 6s-4 3-4 6v2.5M16 3.5V6c0 3-4 3.5-4 6s4 3 4 6v2.5"/>',
  slow: '<path d="M4.6 18.3a8.5 8.5 0 1 1 14.8 0"/><path d="M12 14l-4.5-3.5"/><circle class="f" cx="12" cy="14" r="1.6"/>',
  broom: '<path d="M12 2.5V10M7.5 10h9l2 10.5h-13zM10 20.5l.5-4.5M14 20.5l-.5-4.5"/>',
  megaphone: '<path d="M3.5 9.5v5h3l9 5v-15l-9 5zM6.5 14.5l1.5 6h3l-1.2-4.6M19 9.5a3.5 3.5 0 0 1 0 5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.75"/><path d="M21 15l-5-5-10 10"/>',
  file: '<path d="M6 3.5h8.5l4 4v13H6z"/><path d="M14 3.5V8h4.5"/>',
  rules: '<path d="M6 3.5h8.5l4 4v13H6z"/><path d="M14 3.5V8h4.5M9 12.5h6.5M9 16.5h6.5"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10.5h14V9M10 13h4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  "folder-out": '<path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 17v-6M9.5 13.5L12 11l2.5 2.5"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5v-3h5v3M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6"/>',
  key: '<circle cx="8" cy="15.5" r="4.5"/><path d="M11.2 12.3L20 3.5M16.5 7l2.5 2.5M14 9.5l2 2"/>',
  logout: '<path d="M9.5 20.5h-4A1.5 1.5 0 0 1 4 19V5a1.5 1.5 0 0 1 1.5-1.5h4M15.5 16.5L20 12l-4.5-4.5M20 12H9.5"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>',
  paste: '<path d="M9 5H6.5a2 2 0 0 0-2 2v11.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H15"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M12 10.5v6M9.3 13.8l2.7 2.7 2.7-2.7"/>',
  hammer: '<path d="M13.5 3l7.5 7.5-3.5 3.5L10 6.5z"/><path d="M12.5 11.5l-8 8"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z"/><circle class="f" cx="7.5" cy="11.5" r="1.25"/><circle class="f" cx="10" cy="7.5" r="1.25"/><circle class="f" cx="15" cy="7.5" r="1.25"/>',
  qr: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM14 20.5h.01M20.5 14h.01"/>',
  list: '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12M3.5 6.5h.01M3.5 12h.01M3.5 17.5h.01"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.5h-4.5"/>',
  undo: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4.5h4.5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle class="f" cx="12" cy="7.75" r="1.25"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle class="f" cx="12" cy="16.5" r="1.25"/>',
  warn: '<path d="M10.3 4.3L2.9 17.5a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4"/><circle class="f" cx="12" cy="17" r="1.2"/>',
  block: '<circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/>',
  at: '<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5V13a2.5 2.5 0 0 0 5 0v-1a8.5 8.5 0 1 0-3.5 6.9"/>',
  play: '<path d="M7 4.5v15L19.5 12z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',
  tag: '<path d="M3.5 12.5v-8a1 1 0 0 1 1-1h8l8.1 8.1a1.5 1.5 0 0 1 0 2.1l-6.8 6.8a1.5 1.5 0 0 1-2.1 0z"/><circle class="f" cx="8" cy="8" r="1.5"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V5M9 13v1.5M15 13v1.5M2 12.5v3M22 12.5v3"/><circle class="f" cx="12" cy="4" r="1.5"/>',
  volume: '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12"/>',
  "volume-off": '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  music: '<path d="M9 17.5v-12l11-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="15.5" r="2.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  "mic-off": '<path d="M9 9V6a3 3 0 0 1 6 0v5M9 11a3 3 0 0 0 4.4 2.6M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.5 6.5 0 0 1-.4 2.2M12 17.5V21M3.5 3.5l17 17"/>',
  phone: '<path d="M5.5 3.5h3l1.8 4.5-2.2 1.6a12 12 0 0 0 6.3 6.3l1.6-2.2 4.5 1.8v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.7a2 2 0 0 1 2-2.2z"/>',
  "phone-off": '<path d="M3 14.6c5-5.4 13-5.4 18 0l-1.7 2.6-3.9-1.3-.4-2.8a10 10 0 0 0-6 0l-.4 2.8-3.9 1.3z"/>',
  camera: '<rect x="3" y="6.5" width="12" height="11" rx="2"/><path d="M15 11l6-3.5v9L15 13"/>',
  "camera-off": '<path d="M9.5 6.5H13a2 2 0 0 1 2 2V11l6-3.5v9l-3.5-2M15 16.8a2 2 0 0 1-1.6.7H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 1.8-2M3.5 3.5l17 17"/>',
  headphones: '<path d="M4 16v-4a8 8 0 0 1 16 0v4"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.5"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.5"/>',
  "headphones-off": '<path d="M4 16v-4a8 8 0 0 1 1.7-4.9M8.6 4.7A8 8 0 0 1 20 12v3.5M3.5 3.5l17 17"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.5"/><path d="M16.5 16.5V19a1.5 1.5 0 0 0 1.5 1.5h1"/>',
  hand: '<path d="M7 12.5V6.2a1.6 1.6 0 0 1 3.2 0V11M10.2 10.5V4.6a1.6 1.6 0 0 1 3.2 0v5.9M13.4 10.5V5.7a1.6 1.6 0 0 1 3.2 0v6.8M16.6 9.7a1.6 1.6 0 0 1 3.2 0V14a7 7 0 0 1-7 7h-.6a7 7 0 0 1-5.6-2.8l-3.2-4.3a1.6 1.6 0 0 1 2.5-2L7 13.3"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8.5 20.5h7M12 16v4.5"/>',
  install: '<path d="M13 4H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-1M8.5 20.5h7M12 16v4.5M17.5 3v7M14.5 7.2l3 3 3-3"/>',
  mobile: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>', // a phone as a device ("phone" is a call)
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>',
  age: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7.5 10l1.5-1.5v7"/><circle cx="14.5" cy="10.25" r="1.75"/><circle cx="14.5" cy="14" r="2"/>',
  ruler: '<rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M6.5 8v3M10.5 8v4M14.5 8v3M18.5 8v4"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9l-5.3 2.8 1.1-5.9-4.3-4.1 5.9-.8z"/>',
  "star-fill": '<path fill="currentColor" d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9l-5.3 2.8 1.1-5.9-4.3-4.1 5.9-.8z"/>',
  dot: '<circle class="f" cx="12" cy="12" r="4.5"/>',
  "st-online": '<circle class="f" cx="12" cy="12" r="6.5"/>',
  "st-idle": '<path class="f" d="M18.5 14.5A7 7 0 1 1 9.5 5.5a5.5 5.5 0 0 0 9 9z"/>',
  "st-dnd": '<path class="f" fill-rule="evenodd" d="M12 5.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM8.5 10.75h7v2.5h-7z"/>',
  "st-off": '<circle cx="12" cy="12" r="5" stroke-width="3"/>',
  sparkle: '<path d="M10 3.5l1.6 4.4a3 3 0 0 0 1.8 1.8l4.4 1.6-4.4 1.6a3 3 0 0 0-1.8 1.8L10 19.1l-1.6-4.4a3 3 0 0 0-1.8-1.8L2.2 11.3l4.4-1.6a3 3 0 0 0 1.8-1.8z"/><path d="M18.5 2.5v4M16.5 4.5h4M19 16v3M17.5 17.5h3"/>',
  stop: '<rect class="f" x="6" y="6" width="12" height="12" rx="2"/>',
  issue: '<circle cx="12" cy="12" r="8.5"/><circle class="f" cx="12" cy="12" r="3"/>',
  "file-text": '<path d="M6 3.5h8.5l4 4v13H6z"/><path d="M14 3.5V8h4.5M9 12.5h6.5M9 16.5h4.5"/>',
  "file-audio": '<path d="M6 3.5h8.5l4 4v13H6z"/><path d="M14 3.5V8h4.5M11.5 17.5v-6l3.5-1"/><circle cx="10" cy="17.5" r="1.5"/>',
  "file-pdf": '<path d="M6 3.5h8.5l4 4v13H6z"/><path d="M14 3.5V8h4.5"/><rect x="8.5" y="12" width="7" height="5" rx="1"/>',
  "iss-open": '<circle class="f" cx="12" cy="12" r="6.5"/>',
  "iss-doing": '<circle class="f" cx="12" cy="12" r="6.5"/>',
  "iss-done": '<circle class="f" cx="12" cy="12" r="6.5"/>',
  "iss-wontfix": '<circle cx="12" cy="12" r="5" stroke-width="3"/>',
  puzzle: '<path d="M3.75 7.75h4.25a2.5 2.5 0 1 1 4 0h4.25V12a2.5 2.5 0 1 1 0 4v4.25H3.75z"/>', // plugins
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect class="f" x="12" y="12" width="6.5" height="4.5" rx="1"/>', // a plugin's floating window
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 2.5v4M16 2.5v4"/>',
  board: '<rect x="3.5" y="4" width="4.5" height="16" rx="1"/><rect x="9.75" y="4" width="4.5" height="10" rx="1"/><rect x="16" y="4" width="4.5" height="13" rx="1"/>', // the issue board (List | Board)
  checklist: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><path d="M5.3 7.1l1.5 1.5 3.4-3.7M13.5 7h7M13.5 17h7"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/>', // checklist messages, /checklist
  dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle class="f" cx="8.5" cy="8.5" r="1.4"/><circle class="f" cx="12" cy="12" r="1.4"/><circle class="f" cx="15.5" cy="15.5" r="1.4"/>', // dice messages, /roll
  // the groups of the emoji picker (smile, hand and history are above)
  leaf: '<path d="M19.8 4.2C10.8 3.7 5 7.6 5 13.6a5.4 5.4 0 0 0 5.4 5.4c6 0 9.9-5.4 9.4-14.8z"/><path d="M3.5 20.5c1.8-4.6 5.1-7.7 9.7-9.7"/>',
  food: '<path d="M4.5 3.5v4.3a2.7 2.7 0 0 0 5.4 0V3.5M7.2 3.5v17"/><path d="M17.8 20.5v-17c-2.6 1.3-4 4.3-4 8.2v2.1h4"/>',
  car: '<path d="M5 16.5H3.8a1 1 0 0 1-1-1v-2.9a1.5 1.5 0 0 1 1.1-1.4l2.4-.7 2.3-3.4a1.8 1.8 0 0 1 1.5-.8h4a1.8 1.8 0 0 1 1.4.7l2.8 3.5 1.8.5a1.5 1.5 0 0 1 1.1 1.4v3.1a1 1 0 0 1-1 1H19M9.5 16.5h5M6.5 10.5H18M12 6.4v4.1"/><circle cx="7.25" cy="16.5" r="2.2"/><circle cx="16.75" cy="16.5" r="2.2"/>',
  ball: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M3.5 12h17M6 6c3.2 3.2 3.2 8.8 0 12M18 6c-3.2 3.2-3.2 8.8 0 12"/>',
  bulb: '<path d="M9.2 17.2c0-2.3-3.4-3.4-3.4-7.7a6.2 6.2 0 0 1 12.4 0c0 4.3-3.4 5.4-3.4 7.7z"/><path d="M9.8 20.5h4.4"/>',
  heart: '<path d="M12 20S3.5 15.2 3.5 9A4.6 4.6 0 0 1 12 6.5 4.6 4.6 0 0 1 20.5 9C20.5 15.2 12 20 12 20z"/>',
  flag: '<path d="M5.5 21V3.5M5.5 4.8c4.2-2.4 7.6 1.8 13 0v8.6c-5.4 1.8-8.8-2.4-13 0"/>',
  backspace: '<path d="M9 5.5h10.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9L3 12z"/><path d="M11.5 9.5l5 5M16.5 9.5l-5 5"/>', // takes the last thing typed away
};
// the "Emoji" look: what each icon was before (typographic ones stay text, as they were)
export const ICON_EMOJI = {
  unread: "🔵", checks: "✔️",
  chat: "💬", thread: "🧵", search: "🔎", pin: "📌", bookmark: "🔖", inbox: "📥", link: "🔗", users: "👥", user: "👤",
  "user-x": "👢", "user-plus": "➕", "user-minus": "➖", plus: "+", minus: "−", more: "⋯", bell: "🔔", "bell-off": "🔕",
  gear: "⚙", download: "⤓", upload: "⤒", menu: "☰", hash: "#", x: "✕", check: "✓", attach: "📎", smile: "😀",
  poll: "📊", eye: "👁", send: "➤", back: "←", next: "→", up: "↑", down: "↓", chevup: "⌃", chevdown: "⌄", chevright: "›", edit: "✎", lock: "🔒", unlock: "🔓", crown: "👑",
  shield: "🛡", reply: "↩", forward: "↪", quote: "»", timer: "⏱", alarm: "⏰", sigma: "Σ", table: "▦", "align-left": "⇤", "align-center": "↔", "align-right": "⇥", hourglass: "⏳", crop: "✂️", mirror: "🪞", easel: "🎨", eraser: "🧽", split: "◫", swap: "⇄", arrow: "↗", square: "▭", cover: "⬛", text: "T", droplet: "💧", rotate: "⟳", redo: "↻", clock: "🕒", history: "🕰", sliders: "🎚", grip: "⠿", home: "🏠", medal: "🏅", terminal: "⌘", database: "💾", contrast: "◐", access: "♿", "eye-off": "🕶", calendar: "📅", party: "🎉", slow: "🐢", broom: "🧹",
  megaphone: "📢", image: "🖼", file: "📄", rules: "📜", archive: "🗄", folder: "🗂", "folder-out": "⇱", trash: "🗑",
  key: "🔑", logout: "⎋", copy: "⧉", paste: "📋", hammer: "🔨", palette: "🎨", qr: "▦", list: "▤", refresh: "↻", undo: "↺",
  external: "↗", info: "ℹ️", alert: "❗", warn: "⚠", block: "🚫", at: "@", play: "▶", keyboard: "⌨", tag: "🏷",
  bot: "🤖", volume: "🔊", "volume-off": "🔈", music: "♪", mic: "🎤", hand: "✋", "mic-off": "🔇", phone: "📞", "phone-off": "📵", camera: "📹", "camera-off": "🙈", headphones: "🎧", "headphones-off": "🙉", expand: "⛶", moon: "🌙", sun: "☀️", install: "📲", monitor: "🖥", mobile: "📱", globe: "🌐",
  age: "🔞", ruler: "📏", star: "☆", "star-fill": "★", dot: "●", "st-online": "🟢", "st-idle": "🌙", "st-dnd": "⛔",
  "st-off": "⚪", sparkle: "✨", stop: "■", issue: "◉", "file-text": "📄", "file-audio": "🎵", "file-pdf": "📕",
  "iss-open": "🟢", "iss-doing": "🟡", "iss-done": "🟣", "iss-wontfix": "⚪", puzzle: "🧩", pip: "🗗", dice: "🎲", board: "📋", calendar: "📅", checklist: "☑️",
  leaf: "🌿", food: "🍔", car: "🚗", ball: "⚽", bulb: "💡", heart: "💛", flag: "🚩", backspace: "⌫",
};
// other glyphs the code used for the same things
const ICON_ALIAS = {
  "⬇": "download", "✍": "edit", "🔐": "key", "⛔": "block", "📷": "image", "📁": "folder", "🌙": "moon", "🙋": "user",
  "🍏": "smile", "🎮": "smile", "🙂": "smile", "⏫": "upload", "🟩": "quote", "👥+": "user-plus", "⚙️": "gear", "🟢": "st-online", "⚪": "st-off",
};
const ICON_ONLY = ["leaf", "food", "car", "ball", "bulb", "heart", "flag"]; // (asked for by name; a heart someone wrote stays theirs)
const ICON_OF = new Map();
for (const [n, e] of Object.entries(ICON_EMOJI)) if (!ICON_ONLY.includes(n)) { ICON_OF.set(e, n); ICON_OF.set(e.replace(/️/g, ""), n); }
for (const [g, n] of Object.entries(ICON_ALIAS)) ICON_OF.set(g, n);
export let iconMode = (store.json("hive-prefs", {}) || {}).icons === "emoji" ? "emoji" : "hive"; // prefs.icons (setIconMode)
export function setIconModeNow(m) { iconMode = m; } // (applyIcons in prefs, when the setting changes; an imported variable can't be assigned to)
const iconOwn = (o, k) => (Object.hasOwn(o, k) ? o[k] : ""); // ("constructor" is no icon of ours)
const glyphName = (x) => ICON_OF.get(x) || ICON_OF.get(String(x).replace(/️/g, "")) || null;
export const iconName = (x) => (Object.hasOwn(ICON_SVG, x) ? x : glyphName(x));
const iconTpl = new Map(); // name → parsed <svg>, cloned for each use
function iconFill(el) {
  const n = el.dataset.ico, mode = el.dataset.mode || iconMode;
  el.textContent = "";
  if (mode === "emoji" || !iconOwn(ICON_SVG, n)) {
    el.classList.add("emo");
    el.textContent = iconOwn(ICON_EMOJI, n) || n;
    el.dataset.es = S.emoji; // its own style: an emojify of the menu / message around it leaves it alone
    emojify(el, S.emoji);
    return;
  }
  el.classList.remove("emo");
  delete el.dataset.es;
  let t = iconTpl.get(n);
  if (!t) {
    t = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    t.setAttribute("viewBox", "0 0 24 24"); t.setAttribute("focusable", "false");
    t.innerHTML = iconOwn(ICON_SVG, n);
    iconTpl.set(n, t);
  }
  el.append(t.cloneNode(true));
}
export function icon(x, { title = "", cls = "", mode = "" } = {}) {
  const el = document.createElement("span");
  el.className = "ui-ico" + (cls ? " " + cls : "");
  el.dataset.ico = iconName(x) || x;
  if (mode) el.dataset.mode = mode;
  if (title) { el.setAttribute("role", "img"); el.setAttribute("aria-label", title); el.title = title; } else el.setAttribute("aria-hidden", "true");
  iconFill(el);
  return el;
}
export function iconText(str) {
  const m = /^(\S+?)\s+([\s\S]*)$/.exec(str || "");
  const n = m && !/^[\x20-\x7e]+$/.test(m[1]) && glyphName(m[1]); // (a glyph, never the name of one: "crown Alice", "# general" stay words)
  return n ? [icon(n), " " + m[2]] : [str || ""];
}
export function setIcon(el, x) { if (el) el.replaceChildren(...(x ? [icon(x)] : [])); }
export function setIconText(el, str) { if (el) el.replaceChildren(...iconText(str)); }
export function iconsRefresh(root = document) {
  document.documentElement.classList.toggle("emoji-icons", iconMode === "emoji");
  for (const el of root.querySelectorAll(".ui-ico[data-ico]")) iconFill(el);
}
// text for places that can only hold text (a placeholder): the emoji in the Emoji look, else nothing
export const iconGlyph = (name) => (iconMode === "emoji" ? (ICON_EMOJI[name] || "") + " " : "");

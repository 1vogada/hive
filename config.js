// Fill these in from Supabase: Project Settings > API.
// The anon (publishable) key is meant to be public; row level security in setup.sql protects the table.
// Leave them empty to run in demo mode (chat only works between tabs of the same browser).
window.CHAT_CONFIG = {
  supabaseUrl: "https://kkdoytehcvnjefuibvdj.supabase.co",
  supabaseAnonKey: "sb_publishable_zKwERBdWl9svJE8craZRmQ_NaR1JXI_",

  // Voice and video calls: the address of your own call server (tools/calls-server/README.md). Empty: no calls.
  // The same address has to be in index.html's Content-Security-Policy (connect-src, https:// and wss://).
  callsUrl: "https://calls.kiripad.dev",

  // Optional: GIF search. Both keys are free and are meant to sit in a web page.
  // KLIPY: make a developer account on klipy.com > create an app > copy its API (app) key.
  // Giphy: developers.giphy.com > Create an App > API key.
  // Without keys, pasting a GIF link from klipy.com or giphy.com still shows the GIF.
  klipyKey: "E8xdYdOFq8ukE5bxTN5IKaTLGb0bgsPEjTI4nk9CyfdjrPhzC9kgXLDJgwfCVEfl",
  giphyKey: "wGeYR1KAyn4hoSWmu9c9D5uyboMG2pCv"
};

// Fill these in from Supabase: Project Settings > API.
// The anon (publishable) key is meant to be public; row level security in setup.sql protects the table.
// Leave them empty to run in demo mode (chat only works between tabs of the same browser).
window.CHAT_CONFIG = {
  supabaseUrl: "https://zwigicjqxkfpwoylkiqp.supabase.co",
  supabaseAnonKey: "sb_publishable_2js5pfDHFCSWIWWIejfnIQ_Hzvp4eCK",

  // Optional: GIF search. Both keys are free and are meant to sit in a web page.
  // Tenor: Google Cloud console > enable "Tenor API" > Credentials > API key (restrict it to this site).
  // Giphy: developers.giphy.com > Create an App > API key.
  // Without keys, pasting a GIF link from tenor.com or giphy.com still shows the GIF.
  tenorKey: "",
  giphyKey: "wGeYR1KAyn4hoSWmu9c9D5uyboMG2pCv"
};

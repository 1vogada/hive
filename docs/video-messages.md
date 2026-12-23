# Video messages

A short clip from your camera, sent like a voice message.

- In the message box: **^ → camera button** (Video message). The big round button starts and stops; the ring around it fills up
  over the minute, and it stops by itself at the end. Then watch it, and **Send** or **Take it again**. The window says where it
  goes. Also in threads and direct messages. The button is there where you may attach files.
- Under the picture: the microphone (green rises in it as it hears you; press it to record without sound) and, with more than one
  camera, **Other camera** (front and back on a phone). **⋯** at the top lists every camera and microphone by name; it starts
  with the ones from Settings → Voice & Video. What you choose here stays until Hive is closed.
- Your browser asks for the camera and microphone the first time. The camera goes off when you stop or close the window. When it
  can't start, the window says why, with Try again. Without a microphone it records without sound.
- Closing the window while it records, or before you sent it, asks once more.
- In the chat it shows a blurred first moment, the length and ▶. The clip is downloaded and decrypted only when somebody
  presses play, never by itself, and one plays at a time.
- It is an ordinary encrypted attachment of at most 10 MB (recorded at about 1 Mbit/s, 480p), as MP4 where the browser can
  record that, else WebM. Its file entry also carries `vmsg: {d: seconds, th: a tiny JPEG}`, checked by `cleanVmsg`. An app
  from before this shows a video file.

Code: `src/features/video-message.js`.

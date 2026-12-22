# Video messages

A short clip from your camera, sent like a voice message.

- In the message box: **^ → camera button** (Video message). Record, Stop, watch it back, then Send or Record again. Up to a
  minute. With more than one camera (a phone) there is an Other camera button before you record. Also in threads and direct
  messages. The button is there where you may attach files.
- Your browser asks for the camera and microphone the first time. The camera goes off when you stop or close the window.
- In the chat it shows a blurred first moment, the length and ▶. The clip is downloaded and decrypted only when somebody
  presses play, never by itself, and one plays at a time.
- It is an ordinary encrypted attachment of at most 10 MB (recorded at about 1 Mbit/s, 480p), as MP4 where the browser can
  record that, else WebM. Its file entry also carries `vmsg: {d: seconds, th: a tiny JPEG}`, checked by `cleanVmsg`. An app
  from before this shows a video file.

Code: `src/features/video-message.js`.

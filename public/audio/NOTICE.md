# Audio notice

The MP3 files in this folder are the app's spoken Tamil prompts. They were generated with Microsoft
Edge neural text-to-speech (voice `ta-IN-PallaviNeural`, speed -10%) using the open-source
[edge-tts](https://github.com/rany2/edge-tts) tool, which calls an unofficial Microsoft endpoint.
`e2e/fixtures/*.wav` (the fake-microphone test audio) were made the same way.

These generated recordings are not covered by the repository's MIT licence. They are included so
the prototype speaks Tamil out of the box. To regenerate them run `node scripts/make-audio.mjs`;
to replace them, record each line in `src/data/phrases.js` with a human voice and save it as
`<id>.mp3` here. If a file is missing, the app falls back to the browser's Tamil speech voice, and
then to showing the text on screen.

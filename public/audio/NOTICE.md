# Audio notice

The MP3 files in this folder are the app's spoken Tamil prompts. They were generated with Microsoft
Edge neural text-to-speech (voice `ta-IN-PallaviNeural`, speed -10%) using the open-source
[edge-tts](https://github.com/rany2/edge-tts) tool, which calls an unofficial Microsoft endpoint.
`e2e/fixtures/*.wav` (the fake-microphone test audio) were made the same way.

The MP3 files in `en/` are the same prompts in English, for the app's English mode. They were
generated the same way from the `en` text in `src/data/phrases.js`, with the voice
`en-IN-NeerjaNeural` at speed -5% (`node scripts/make-audio.mjs --lang en`), and the same terms
apply to them.

These generated recordings are not covered by the repository's MIT licence. They are included so
the prototype speaks Tamil out of the box. To regenerate them run `node scripts/make-audio.mjs`;
to replace them, record each line in `src/data/phrases.js` with a human voice and save it as
`<id>.mp3` here (`en/<id>.mp3` for English). If a file is missing, the app falls back to the
browser's Tamil (or English) speech voice, and then to showing the text on screen.

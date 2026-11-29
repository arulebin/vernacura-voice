# Sample voice notice

The WAV files in this folder are the "sample family" recordings: two takes each of அம்மா, அப்பா,
பால், பூ and மீன், used when a visitor taps "Try it with a sample family" before recording their own
voice. They are synthetic text-to-speech sample recordings, not a real parent's voice. They were
generated with Microsoft Edge neural text-to-speech (voice `ta-IN-PallaviNeural`; take 1 at normal
speed, take 2 at -8%) using the open-source [edge-tts](https://github.com/rany2/edge-tts) tool, which
calls an unofficial Microsoft endpoint, then trimmed and converted to 16 kHz mono 16-bit WAV with
ffmpeg.

These generated recordings are not covered by the repository's MIT licence. They are included so
the prototype can be tried out of the box. To regenerate them run `node scripts/make-sample.mjs`
(add `--force` to redo existing files). The app labels these words "மாதிரி குரல் / sample voice"
and Settings can remove them; a parent's own recording of a word always replaces the sample.

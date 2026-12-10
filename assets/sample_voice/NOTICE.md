# Sample voice notice

The WAV files in this folder are the "sample family" recordings: two takes each of அம்மா, அப்பா,
பால், பூ and மீன், used when a parent taps "Try it with sample voices" before recording their own
voice. They are synthetic text-to-speech sample recordings, not a real parent's voice. They were
generated with Microsoft Edge neural text-to-speech (voice `ta-IN-PallaviNeural`; take 1 at normal
speed, take 2 at -8%) using the open-source [edge-tts](https://github.com/rany2/edge-tts) tool, which
calls an unofficial Microsoft endpoint, then trimmed and converted to 16 kHz mono 16-bit WAV with
ffmpeg. They come from the web prototype's sample family (`public/sample` on the `web-prototype`
branch) and are the same files as `test/fixtures/scoring/`.

These generated recordings are not covered by the repository's licence. They are included so the
app can be tried out of the box. The app labels these words "மாதிரி குரல் / Sample voice", the
setting can be turned off on the Family Voice page, and a parent's own recording of a word always
replaces the sample.

| File | Word | Kids pack voice key |
| --- | --- | --- |
| `amma-1.wav`, `amma-2.wav` | அம்மா | `kid_mother_ta` |
| `appa-1.wav`, `appa-2.wav` | அப்பா | `kid_father_ta` |
| `paal-1.wav`, `paal-2.wav` | பால் | `kid_milk_ta` |
| `poo-1.wav`, `poo-2.wav` | பூ | `kid_flower_ta` |
| `meen-1.wav`, `meen-2.wav` | மீன் | `kid_fish_ta` |

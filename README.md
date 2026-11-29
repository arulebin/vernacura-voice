# Vernacura voice

[![Vernacura voice launch film: the parent records a word, the child says it back, the phone scores it against the parent's voice and praises in Tamil](docs/launch/preview.gif)](docs/launch/vernacura-launch.mp4)

**[Watch the 22-second launch film](docs/launch/vernacura-launch.mp4)** · [Poster](docs/launch/poster.jpg) · [Live demo](https://vernacura-voice.onrender.com)

Tamil home speech practice for young children with speech delay, run hands-free by the parent's voice, and scored against the parent's own recording of each word.

Built for the Scaler x Wispr hackathon, Round 2 ("build voice-first tools for India"), theme: healthcare access.

Team: Ebin A, Akash Roshan S, Jeswin A H

**Live demo:** https://vernacura-voice.onrender.com (open it in Chrome and allow the microphone; the therapist PIN for the live site is shared with the judges in the submission).

## What it does

A speech therapist gives a family words to practise at home. Most families in India see a therapist once a week or once a month, and in between nobody tells them whether the child is getting closer. Vernacura turns that practice into a short daily session that the parent runs by speaking Tamil, with both hands free to hold the child.

The voice flow, step by step:

1. **Add a word.** The parent picks a picture (for example 🥛 பால், milk), hears a beep, and says the word twice. The app plays the recording back and asks "சரியா இருக்கா?" (does it sound right?). The parent says "சரி" or "ஆமா" to save it, or "இல்ல" to record again. These two takes become the reference, so the target is the family's own dialect.
2. **Start a session.** One tap on the big start button starts a session of 5 words. The app reminds the parent: "டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க." (switch off the TV; stay quiet while the child speaks).
3. **Noise check.** Before each turn the app measures the room for 1 second. If it is louder than −35 dBFS it says "சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?" (it's noisy, can we turn the TV down?) and checks again every 5 seconds, up to 3 times, then pauses.
4. **Prompt.** The picture fills the screen and the parent's recording plays.
5. **Child's turn.** The microphone opens 300 ms after playback ends and waits up to 6 seconds for the child.
6. **Score.** The browser compares the child's attempt with the parent's recordings (MFCC features + dynamic time warping, see below). No audio leaves the device for this step.
7. **Feedback.** The app speaks a Tamil line and shows stars. The child never sees a number.
   - Score 75 or more: "சூப்பர்! நல்லா சொல்லிட்ட!", 3 stars, next word.
   - 50 to 74 and better than this word's best from earlier sessions: "முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு", 2 stars, try again.
   - 50 to 74 otherwise: "நல்லா சொன்ன! இன்னொரு தடவ சொல்லு", 1 star, try again.
   - Under 50: "கேளு" (listen) and a cue, 1 star. Before try 2 the whole word plays at 0.8 speed with pitch preserved. Before try 3 the first sound plays, then a pause, then the word.
   - After try 3 under 75: "நல்லா ட்ரை பண்ண!" (you tried well), next word.
8. **Command window.** For 4 seconds after feedback the app listens for a short spoken command from the parent: next, again, correct or pause (table below).
9. **End of session.** The parent sees the scores for each word. The app asks "இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க" (how was today? tell me), records the parent's note, shows the transcript, and asks "தெரபிஸ்டுக்கு அனுப்பட்டுமா?" (send it to the therapist?). "சரி" uploads the scores, the note and each word's best attempt.
10. **Therapist.** The therapist opens the therapist screen with a PIN, sees sessions grouped by family code, a per-word score chart, the note audio and transcript, and the child's best attempts, and records a voice reply.
11. **Reply.** The parent's home screen shows a banner, "தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க" (the therapist has sent a reply). One tap plays it.

Hard cases are handled by rule, without asking the child to retry:

- **Silence** (no voice in 6 s): the word is replayed once, without using a try. A second silence moves on with "பரவாயில்ல, அடுத்தது பாக்கலாம்" (that's okay, let's see the next one).
- **Odd sounds** (shorter than 0.15 s, or more than 3 times the reference length, such as crying or babble): the word is skipped with "பரவாயில்ல". After two in one session, the session ends warmly.
- **Parent talking over the child**: if the attempt's pitch is close to the parent's, it is not scored. The app says "குட்டி சொல்லட்டும்" (let the little one speak) and listens again. This check can be switched off in Settings.

## Verified

These screenshots come from the automated end-to-end run (`npm run e2e`), in which Chrome's fake microphone plays recorded Tamil speech into the app. The words, the child's attempts, the parent's note and the therapist's reply all go in through the microphone. Headless Chrome has no speech recognition, so the yes/no questions are answered with the on-screen buttons that every spoken command also has. In this run the "parent" and the "child" are the same synthetic voice (with the parent-voice check switched off), so the high score for the right word is close to a self-match; the point of the run is that the whole flow works end to end, and the scoring accuracy is measured separately (see "How scoring works"). The run passes 14 of 14 checks locally and against `docker compose up` from a fresh clone.

| Record a word by voice | Hands-free practice: right word | Wrong word: a cue |
|---|---|---|
| ![The app asks "சரியா இருக்கா?" (does it sound right?) after the parent recorded பால் twice](docs/img/03-record-paal-ask.png) | ![பால் (milk) scored high: "சூப்பர்! நல்லா சொல்லிட்ட!" (super, you said it well), stars animating in](docs/img/05-practice-great.png) | ![மீன் (fish) attempt scored low, the app gives a listening cue](docs/img/06-practice-cue.png) |
| **Parent summary** | **Therapist screen** | **Therapist reply at home** |
| ![Session summary with tries and best score per word](docs/img/07-summary.png) | ![Per-word best score chart and tries for the session](docs/img/09-therapist-detail.png) | ![Home screen banner: the therapist has sent a reply](docs/img/11-home-reply-banner.png) |

## Quick start

```
docker compose up
```

Then open **http://localhost:3000** in Chrome and allow the microphone when asked.

- No API keys, accounts or `.env` file are needed.
- Demo therapist PIN: **1234**.
- `.env.example` lists the optional variables (`PORT`, `DATA_DIR`, `THERAPIST_PIN`).
- Chrome is recommended. Spoken commands and note transcription use the browser's Web Speech API, which Chrome supports for Tamil (`ta-IN`). In other browsers the app still works with on-screen buttons, and notes are recorded without a transcript.
- Microphone access needs `localhost` or HTTPS. To try it on a phone, serve it over HTTPS (for example behind a tunnel or a reverse proxy).

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/arulebin/vernacura-voice)

`render.yaml` deploys the same Docker image as `docker compose up`, over HTTPS (which the microphone needs), with a 1 GB disk at `/app/data` for sessions and replies. Render asks for `THERAPIST_PIN` when you create it; use something other than 1234. A persistent disk needs a paid instance; for a free demo, set `plan: free` and remove the `disk` block, and the data then resets whenever the service restarts.

## How scoring works

All scoring runs in the browser, in plain JavaScript written for this project (`src/audio/`). There is no model, no key and no server call.

1. Both recordings are resampled to 16 kHz and trimmed of leading and trailing silence.
2. Each is turned into MFCC features: 25 ms frames every 10 ms, 26 mel bands from 100 to 5,000 Hz, cepstral coefficients c1 to c8 (c0, loudness, is dropped), then mean and variance normalised per recording. A quiet child and a loud parent are compared on the shape of the sound.
   A child's shorter vocal tract puts every resonance higher than an adult's, so the attempt is also analysed with its frequency axis compressed by 1.1, 1.2, 1.3, 1.4 and 1.5 (vocal-tract-length warping) and the closest match counts. The calibration "child" voices were made by the same uniform frequency scaling that the warp undoes, so this step will help less on real children than it does on the calibration set.
3. Dynamic time warping lines the two sequences up frame by frame, so a child who says the word more slowly is not penalised for speed. The distance is the path cost divided by the number of path steps.
4. The distance maps linearly to a score from 0 to 100 using two calibrated constants (`SCORING` in `src/audio/score.js`, tuned by `scripts/calibrate.mjs`). The attempt is compared with every reference for the word and the best match counts.
5. **Compared with the parent's other words.** With at least 8 other words recorded, the score is relative: how much closer the attempt is to the target word than to the three nearest of the parent's other words. A child's voice, the microphone and the room push all distances up together, and this margin cancels them out. On the calibration set the ROC AUC for telling the right word from a wrong one rises from 0.92 to 0.94 for wrong words the parent has not recorded, and to 0.97 for words they have (`auc` in `docs/calibration-summary.json`).
6. **Unsure scores.** A score within 8 points of 50 is marked uncertain. The child hears encouragement instead of a corrective cue, and the attempt is marked uncertain in the device's history (showing these to the therapist is a Round 3 item). A match that is almost exactly the parent's own take (same voice size, very small distance) is treated as the parent talking, like the pitch check.
7. When the parent says "கரெக்ட்" (correct), the attempt is stored as score 100 with an `override` flag, it is excluded from the word's best score, and it becomes an extra reference for that word.

No speech-to-text runs on the child. Kanyakumari pronunciation is the target because the target is the parent's own voice.

**Calibration on synthetic speech (not children).** `scripts/calibrate.mjs` grades the scorer on synthetic Tamil text-to-speech. The parent is Microsoft's two ta-IN neural voices, two takes per word. The child is 14 other voices with pitch and formants raised 35%: six ta-LK/MY/SG voices that reuse the ta-IN models, and eight multilingual voices that speak Tamil with an accent. Constants are fitted on half the child voices and half the 20 starter words and tested on the other halves; pairs where a voice reuses the parent's own TTS model are excluded. When at least 8 other words are recorded, the attempt is also compared with them (see step 5). With the parent's other 19 words recorded, the same word scores 50+ in 78% of held-out attempts (73% when compared with the target word alone; 45% to 88% depending on the voice). A word the parent has not recorded scores 50+ in 8%, and 3% if it has been recorded. Near-miss forms a child might say (கார்→டார், பால்→பா, வலி/வழி and others) score 50+ in 51%, so the scorer cannot reliably catch near-misses yet. Full output is in `docs/calibration-summary.json`. Real children will score differently; that needs real recordings and a speech therapist, which is the first step of the pilot.

## Voice commands

Commands are accepted only in the 4-second window after feedback, and only when the whole utterance is 3 words or fewer. Tamil speech recognition returns English words in Tamil script, so both forms are listed. The full word lists are in `LEXICON` in `src/voice/commands.js`.

| Command | Tamil | English | What it does |
|---|---|---|---|
| Next | அடுத்தது, நெக்ஸ்ட் | next | Moves to the next word |
| Again | மறுபடியும், இன்னொரு தடவ | again | Replays the prompt without using a try |
| Correct | கரெக்ட் | correct | Parent override: scores 100 and saves the attempt as a reference |
| Pause | நிறுத்து, போதும் | stop, pause | Pauses the session |
| Yes | சரி, ஆமா | yes | Answers yes to "சரியா இருக்கா?" and "தெரபிஸ்டுக்கு அனுப்பட்டுமா?" |
| No | வேண்டாம், இல்ல | no | Answers no to the same questions |

"சரி" is only ever yes. It is never a session command, because parents say it all the time while encouraging a child. If a command is not understood the app says "புரியல, திரும்ப சொல்லுங்க" (didn't catch that, say it again), and every command also has an on-screen button.

## Privacy

- Words, reference recordings, attempts and unsent sessions stay in the browser's IndexedDB on the parent's device.
- Nothing is uploaded until the parent says yes to "தெரபிஸ்டுக்கு அனுப்பட்டுமா?". Then the server receives the session scores, the spoken note and its transcript, and the best attempt for each word.
- Families are identified by a random 6-digit code stored in the browser. No names, phone numbers or emails are collected.
- The therapist screen is protected by a PIN (`THERAPIST_PIN`, default `1234` for the demo). This is a demo-level lock. A real deployment needs proper therapist accounts and HTTPS.
- Spoken commands and note transcription use the browser's Web Speech API. In Chrome that audio is sent to Google's speech service. The recogniser only listens in the parent's command windows (4 seconds after each piece of feedback, and the yes/no questions); the child's scored attempts are recorded by the app's own microphone code and scored locally. A child talking during a command window can still be heard by the recogniser.
- Server data is stored as JSON and WAV files in `DATA_DIR` (a Docker volume in `docker-compose.yml`).

## Project structure

```
server/            Express API + static hosting of the built app
  index.js         routes (see docs/ARCHITECTURE.md)
  store.js         JSON + WAV file storage in DATA_DIR
src/
  audio/           dsp.js, mfcc.js, dtw.js, score.js (scoring engine)
                   wav.js, recorder.js, player.js (browser audio I/O)
  voice/           speak.js (Tamil lines), commands.js (spoken commands)
  data/            words.js (starter picture words), phrases.js (spoken lines)
  session/         runner.js (practice state machine, UI-agnostic)
  store/           db.js (IndexedDB)
  screens/         Home, AddWord, Practice, Summary, Settings, Therapist
  App.jsx, main.jsx, api.js, styles.css
public/audio/      pre-recorded Tamil voice prompts (MP3)
scripts/           calibrate.mjs (scoring constants), gen_tts.py + make-audio.mjs (voice prompts)
test/              engine, voice, runner and server tests
docs/              ARCHITECTURE.md, demo-script.md, pitch-deck.html, pitch-deck.pdf
```

## Tests

```
npm install
npm test
```

Unit tests (116) use Node's built-in test runner. They cover the scoring engine, command matching and WAV encoding, the practice state machine with fake audio, and the server API.

End-to-end test (14 checks, about 2 minutes, needs Chrome or Edge installed):

```
npm run e2e
```

It starts the server, then drives real Chrome with Playwright. Chrome's fake-microphone flag plays recorded Tamil speech (`e2e/fixtures/*.wav`) into the app, so the whole voice flow runs with nobody at the computer: record மீன் and பால் by voice, run a hands-free practice session in which the "child" says பால் (மீன் scores 0 and gets a cue; பால் scores 100, but the child audio is the same synthetic voice as the parent's recording, so that is a self-match and checks the flow, not accuracy), send the parent's voice note, open the therapist screen with the PIN, record a voice reply, and check that the parent's home screen shows the reply banner. Speech recognition is not available in headless Chrome, so the run also exercises the on-screen button fallback. Screenshots go to `e2e/screenshots/`.

## Local development

```
npm install
npm start      # API on http://localhost:3000
npm run dev    # Vite dev server on http://localhost:5173, forwards /api to port 3000
```

Run both in separate terminals and open http://localhost:5173. To build the app the way Docker does, run `npm run build` and then `npm start`; the server serves `dist/` on port 3000.

To regenerate the Tamil voice prompts (optional; the MP3s are committed): install `edge-tts` with `pip install edge-tts`, then run `node scripts/make-audio.mjs`.

## Limitations

- **Not clinically validated.** This prototype has not been used with children. The scores are a practice aid and do not diagnose anything. The scoring check in our pilot plan (agreement with a therapist on real recordings) has not been run yet.
- **Adult versus child voices.** MFCC + DTW compares a small child's voice with an adult's. It can praise a wrong sound or miss a right one, especially for sounds that differ by a single consonant. The constants were calibrated on synthetic Tamil speech from several voices, not on children.
- **Pitch check.** The "parent talking over the child" check compares median pitch. It can be fooled by a high-pitched adult or a low-pitched child, which is why it can be switched off.
- **Speech recognition depends on the browser.** Commands and transcripts need Chrome, an internet connection, and the browser vendor's speech service. Without them the app falls back to buttons, and notes are recorded without a transcript.
- **Therapist access is a shared PIN.** There are no therapist accounts and no linking of families to a specific therapist.
- **One device per family.** Words and history live in that browser's IndexedDB. Clearing site data removes them.
- **Tamil only** for now, with an English text toggle.

## Credits

- Tamil voice prompts (`public/audio/`) and the end-to-end test audio (`e2e/fixtures/`) were generated with Microsoft Edge neural text-to-speech through the open-source [edge-tts](https://github.com/rany2/edge-tts) tool. They are not covered by the MIT licence; see `public/audio/NOTICE.md`. We plan to replace the prompts with recordings by a Tamil-speaking team member.
- Built with React, Vite, Express and Node.js.
- Statistics in the pitch deck: Indian Speech and Hearing Association (2015 estimate, via Mohan, Anjum and Rao 2017), Rehabilitation Council of India (2022, via Ramkumar et al.), Sidhu, Malhi and Jerath (2013), and Census of India 2011.

## License

MIT.

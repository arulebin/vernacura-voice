# Architecture

Vernacura voice is a single-page React app with a small Node/Express server. Everything that touches the child's voice runs in the browser. The server only stores what a parent chooses to send to the therapist, and the therapist's voice replies.

```
 Parent's phone / laptop (Chrome)                              Server (Docker, port 3000)
 ┌─────────────────────────────────────────────────────┐       ┌──────────────────────────┐
 │ Screens (React)                                      │       │ server/index.js (Express)│
 │  Home · AddWord · Practice · Summary · Settings      │       │  serves dist/ (SPA)      │
 │  Therapist (PIN)                                     │       │  /api/* routes           │
 │        │                                             │       │        │                 │
 │ session/runner.js  (practice state machine)          │ HTTP  │ server/store.js          │
 │   │        │            │             │              │◄─────►│  JSON + WAV files        │
 │ audio/     audio/       voice/        store/db.js    │  JSON │  in DATA_DIR             │
 │ recorder   score.js     speak.js      (IndexedDB)    │       └──────────────────────────┘
 │ player     mfcc, dtw    commands.js                  │
 │ wav        dsp                │                      │
 │                               ▼                      │
 │                   Web Speech API (browser vendor's   │
 │                   speech service: commands + notes)  │
 └─────────────────────────────────────────────────────┘
```

## Modules

| Module | Files | Responsibility |
|---|---|---|
| A. Scoring engine | `src/audio/dsp.js`, `mfcc.js`, `dtw.js`, `score.js`, `scripts/calibrate.mjs`, `scripts/gen_tts.py` | Resampling, silence trimming, RMS level, median pitch; MFCC features; DTW distance; distance to score; feedback band. Pure JS, runs in the browser and in Node tests. |
| B. Audio I/O and voice | `src/audio/wav.js`, `recorder.js`, `player.js`, `src/voice/speak.js`, `commands.js`, `src/data/phrases.js`, `scripts/make-audio.mjs`, `public/audio/*.mp3` | Microphone with echo cancellation, noise suppression and auto gain all off; utterance detection; playback at a rate with pitch preserved; beep; Tamil prompts from MP3 with a `speechSynthesis` fallback; command matching; dictation. |
| C. Server | `server/index.js`, `server/store.js` | Express on Node 22. Serves `dist/` with SPA fallback, JSON body limit 25 MB, stores sessions, notes, clips and replies as files in `DATA_DIR`. |
| D. Parent UI | `index.html`, `src/main.jsx`, `src/App.jsx`, `src/styles.css`, `src/store/db.js`, `src/api.js`, `src/screens/{Home,AddWord,Practice,Summary,Settings}.jsx`, `src/session/runner.js` | App shell (routes by state, no router library), IndexedDB, the practice state machine, weekly goal and stickers. |
| E. Therapist UI | `src/screens/Therapist.jsx`, `src/screens/therapist.css` | PIN entry, sessions grouped by family, per-word inline SVG bar chart, note and clip players, transcript, record and send a voice reply. |
| F. Docs | `README.md`, `docs/*` | This file, the demo script and the pitch deck. |

The app shell routes by a state string: `home | words | add:<wordId> | practice | summary | settings | therapist`.

## Data on the device

- Family code: random 6 digits in `localStorage` key `vernacura.family`.
- Settings: `localStorage` key `vernacura.settings`, `{ pitchCheck: true, showEnglish: true }`.
- IndexedDB database `vernacura`, version 1:
  - `words`: `{ id, label, refs: [{ wav: ArrayBuffer }], createdAt }`
  - `attempts`: `{ auto id, sessionId, wordId, try, score, override, ts }`
  - `sessions`: `{ id, startedAt, endedAt, results, sent }`
- Weekly goal: distinct days this week (Monday to Sunday) with at least one scored attempt; the goal is 5. Stickers count sessions, never correct answers.

## Data flow

1. **Add a word.** `recorder.js` records two takes after a beep → `encodeWav` → stored as `refs` in IndexedDB `words`. `speak('ask_ok')` asks "சரியா இருக்கா?"; `listenForCommand(['yes','no'])` decides save or re-record.
2. **Practice.** `runner.js` loads the word's refs → `prepareReference` (trim, MFCC, duration, pitch). For each turn: `Mic.measureNoise` → play the reference → `Mic.recordUtterance` → `scoreAttempt` → `band` → `say(<feedback id>)` → `listenForCommand([...], { ms: 4000 })`. Each attempt is written to `attempts`.
3. **Summary.** Per-word tries and best scores are shown to the parent. `dictate()` transcribes the spoken note; the note itself is recorded with `Mic.recordFree`.
4. **Send.** On yes, `api.js` POSTs `/api/sessions` with the results, transcript, note WAV and best-attempt clips (base64). The session is marked `sent`.
5. **Therapist.** `Therapist.jsx` GETs `/api/sessions` with header `x-therapist-pin`, plays notes and clips from the WAV endpoints, records a reply with `Mic.recordFree` and POSTs it.
6. **Reply.** The parent's Home screen checks `/api/replies?family=CODE`, shows the banner, plays `/api/replies/:sessionId.wav` and marks it heard.

## API endpoints

Therapist PIN comes from `THERAPIST_PIN` (default `1234`) and is sent as header `x-therapist-pin`. `family` is a 6-digit code.

```
GET  /api/health                         → { ok:true }
POST /api/sessions   body { family, startedAt, endedAt, results:[{wordId, label, emoji, tries, scores:number[], best, override}],
                            transcript, noteWav?: base64, bestClips?: { [wordId]: base64 wav } }
                                         → { id }
GET  /api/sessions                (PIN) → [{ id, family, startedAt, endedAt, results, transcript, hasNote, clips:[wordId], reply? }] newest first
GET  /api/sessions/:id/note.wav   (PIN) → audio/wav
GET  /api/sessions/:id/clips/:wordId.wav (PIN) → audio/wav
POST /api/sessions/:id/reply      (PIN) body { wav: base64 } → { ok:true }
GET  /api/replies?family=CODE           → [{ sessionId, createdAt, heard }]   (unheard first)
GET  /api/replies/:sessionId.wav?family=CODE → audio/wav  (family must match)
POST /api/replies/:sessionId/heard?family=CODE → { ok:true }
```

Errors: 401 `{ error: 'pin' }` on a bad PIN, 400 on bad input, 404 when missing.

## Scoring engine

```
attempt (16 kHz) ─► trimSilence ─► duration check ─► MFCC c1–c8 at 6 vocal-tract warps (CMVN) ─► DTW vs each ref ─► min distance ─► score 0–100
                                     │
                                     ├─ < 0.15 s                → too_short
                                     └─ > 3 × reference length  → too_long
```

- MFCC: pre-emphasis 0.97, 25 ms Hamming frames every 10 ms, 512-point FFT, 26 mel bands from 100 to 5,000 Hz, cepstra c1–c8 (c0 dropped), per-utterance mean and variance normalisation.
- Vocal-tract-length warping: the attempt's filterbank is also computed with frequencies scaled by 1.1–1.5 (one FFT pass, six filterbanks), and the lowest DTW distance over warps and references counts. Scoring a 1.5 s clip against 2 references takes about 14 ms, and about 27 ms with a 19-word cohort (`timingMs` in `docs/calibration-summary.json`).
- DTW: Euclidean frame distance, Sakoe-Chiba band, distance = total cost ÷ path steps.
- Score: linear from `SCORING.good` (100) to `SCORING.bad` (0), clamped. The constants are tuned by `scripts/calibrate.mjs`.
- Cohort: with at least 8 other recorded words, the score comes from the margin m = (d_c − d_t) / d_c, where d_t is the distance to the target word's references and d_c the mean of the three smallest distances to the parent's other words (each at its own best warp). Fewer than 8 other words: the absolute score is used. Returned as `cohortUsed`, `margin`, `absScore`.
- `uncertain`: the score is within 8 points of 50. The runner then gives "good, say it once more" instead of a corrective cue.
- `looksLikeSameVoice(result)`: best warp 1.0 and a distance below the fitted same-voice threshold, i.e. the parent reading the word, not the child. Treated like the pitch check (and switched off with it).
- `looksLikeParent(attemptPitch, parentPitch)`: true when the attempt's median pitch is below 1.2 × the parent reference's.

## Practice state machine rules

`src/session/runner.js` is plain async JavaScript with injected dependencies (mic, player, speech, scorer, clock, storage), so the whole flow is unit-tested in Node with fakes.

**Session.** 5 words. Echo rule: during practice the app never records and recognises at the same time, and both stay off while the app is speaking, plus 300 ms. The one exception is the parent's voice note on the summary screen, where dictation and recording run together so the therapist gets both the transcript and the audio.

**Before each turn.**
- Noise check: measure 1 s. Above −35 dBFS → `noisy`, recheck every 5 s, up to 3 times, then pause the session.

**One turn.** Play the reference; open the mic 300 ms after playback; wait up to 6 s for voice; stop after 1 s of silence or 4 s of speech.

**Result of a turn.**

| Situation | Spoken line | Stars | Try used? | Next step |
|---|---|---|---|---|
| Score ≥ 75 | `great` | 3 | yes | next word |
| 50–74 and above this word's best from earlier sessions | `better` | 2 | yes | next try |
| 50–74 otherwise | `good` | 1 | yes | next try |
| < 50 | `listen`, then a cue | 1 | yes | next try |
| Try 3 and still < 75 | `tried` only, no cue | - | yes | next word |
| Silence, first time | (word replays) | - | no | same try |
| Silence, second time | `okay_next` | - | no | next word |
| Odd sound (`too_short` / `too_long`) | `okay` | - | no | skip word; after 2 in a session, `done_session` |
| Parent's voice (pitch check on) | `child_speak` | - | no | listen again |

**Cues.** Before try 2: the whole reference at 0.8 speed with pitch preserved. Before try 3: the first 300 ms of the trimmed reference, a 400 ms pause, then the whole word.

**Command window.** 4 s after feedback, whole utterance ≤ 3 words. Allowed: `next`, `again`, `correct`, `pause`.
- `next`: move to the next word.
- `again`: replay the prompt, no try used.
- `correct`: parent override. Stores score 100 flagged `override`, excluded from the word's best, and the attempt becomes an extra reference for that word.
- `pause`: pause the session (`paused`).
- No command: the default next step from the table above.
- "சரி" is only yes/no, never a session command.

**Display.** Stars to the child, never numbers. Numbers appear only on the parent's session summary and the therapist screen.

**End.** `how_today` → record the note (until 3 s of silence or 60 s) → transcript → `send_ask` → yes: upload, `sent`; no: keep unsent on the device.

## Dependencies and fallbacks

| Dependency | Used for | If it is missing |
|---|---|---|
| Our own MFCC + DTW code | Scoring every attempt | Always available; no network, no key |
| Web Speech API (`SpeechRecognition`, `ta-IN`) | Parent commands, note transcript | On-screen buttons; note saved as audio without a transcript |
| Pre-recorded MP3 prompts (`public/audio`) | Tamil voice lines | `speechSynthesis` in `ta-IN`, then large on-screen text |
| edge-tts (build time only) | Generating the MP3s | The committed files keep working; they can be re-recorded by a person |
| Node 22 + Express, file storage | Therapist inbox and replies | Once the page has loaded, practice and scoring run on the device; sending and replies need the server |

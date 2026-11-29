# Architecture

Vernacura voice is a single-page React app with a small Node/Express server. Everything that touches the child's voice runs in the browser. The server only stores what a parent chooses to send to the therapist, and the therapist's voice replies.

```
 Parent's phone / laptop (Chrome)                              Server (Docker, port 3000)
 ┌─────────────────────────────────────────────────────┐       ┌──────────────────────────┐
 │ Screens (React), in DesktopShell at ≥ 1024 px        │       │ server/index.js (Express)│
 │  Onboarding · Home · AddWord · Practice · Summary    │       │  serves dist/ (SPA)      │
 │  Progress · Settings · Therapist (PIN)               │       │  /api/* routes           │
 │        │                                             │       │        │                 │
 │ session/runner.js  (practice state machine)          │ HTTP  │ server/store.js          │
 │   │        │            │             │              │◄─────►│  JSON + WAV files        │
 │ audio/     audio/       voice/        store/db.js    │  JSON │  in DATA_DIR             │
 │ recorder   score.js     speak.js      (IndexedDB)    │       │  sessions/, families/    │
 │ player     mfcc, dtw    commands.js   data/sample.js │       └──────────────────────────┘
 │ wav        dsp                │       (localStorage) │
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
| C. Server | `server/index.js`, `server/store.js` | Express on Node 22. Serves `dist/` with SPA fallback, JSON body limit 25 MB, stores sessions, notes, clips and replies as files in `DATA_DIR`, and each family's therapist word list in `DATA_DIR/families/<family>.json`. Per-IP rate limits on uploads, parent lookups and wrong PINs. |
| D. Parent UI | `index.html`, `src/main.jsx`, `src/App.jsx`, `src/styles.css`, `src/store/db.js`, `src/api.js`, `src/screens/{Home,AddWord,Practice,Summary,Settings}.jsx`, `src/screens/addword.css`, `src/session/runner.js`, `src/data/ui-text.js`, `src/data/ui-text-content.js` | App shell (routes by state, no router library), IndexedDB, the practice state machine, weekly goal and stickers. The word grid has three tabs with level chips and puts the therapist's suggested items first, with a badge. |
| E. Therapist UI | `src/screens/Therapist.jsx`, `src/screens/therapist.css` | PIN entry, sessions grouped by family, per-word inline SVG bar chart, note and clip players, transcript, record and send a voice reply. Per family: a Trend view (sessions per week over 8 weeks, each word's best score session by session, the latest note) and a Word list picker (up to 80 items, saved with the PIN). |
| F. Docs | `README.md`, `docs/*` | This file, the demo script, the pitch deck and the screenshots in `docs/img/`. |
| G. First run and sample family | `src/screens/Onboarding.jsx`, `src/data/sample.js`, `src/data/phrases.js` (`welcome`, `ask_name`, `consent`, `consent_thanks`), `public/sample/*.wav`, `public/sample/NOTICE.md`, `scripts/make-sample.mjs` | Spoken setup: welcome, the child's name (dictation or typing, optional age), the parent's consent (spoken "சரி" or a tap on ✓), then record own words or load the sample family. The same component runs alone as the consent step (route `consent`). `sample.js` keeps the child, consent and sample state in `localStorage` and loads or removes the sample words. |
| H. Content | `src/data/words.js` | 92 practice items: 16 sounds (`glyph` is the Tamil letter shown on the tile), 65 picture words, 11 little sentences, each with `category` and `level` (1 early, 2 harder). Helpers: `wordsBy(category, level)`, `categoryOf(w)`, `suggestedFirst(words, ids)`. |
| I. Progress | `src/screens/Progress.jsx`, `src/screens/progress.css`, `src/screens/progress-lib.js`, `src/data/ui-text-progress.js` | Parent progress screen: 5-week practice calendar and one card per word with a sparkline, latest best, session count and unsure count. `progress-lib.js` is pure (no browser APIs) and also computes the therapist's family trend (`familyTrend`, `sessionsPerWeek`, `latestNote`, `sparklinePath`). |
| J. Desktop layout | `src/screens/DesktopPanel.jsx`, `src/desktop.css` | At 1024 px and wider the app sits in a phone frame on the right and an explanatory panel on the left (three steps, a tip for the current screen, "Try a sample family" or "Start practice"). Below 1024 px the wrappers are `display: contents` and the panel is hidden. |

The app shell routes by a state string: `onboarding | consent | home | words | add:<wordId> | practice | summary | progress | settings | therapist`.

- The first visit opens `onboarding` until `vernacura.onboarded` is set (finished or skipped).
- Recording routes (`words`, `add:*`, `practice`) need a consent record. Without one, `go()` opens `consent` and continues to the requested route once the parent agrees. Settings can also open `consent` directly; it then returns to Settings.
- The microphone is open only on `words`, `add:*`, `practice` and `summary`; leaving them releases it.

## Data on the device

`localStorage` keys:

| Key | Value | Written by |
|---|---|---|
| `vernacura.family` | random 6-digit family code | `App.jsx` |
| `vernacura.settings` | `{ pitchCheck: true, showEnglish: true }` | `App.jsx` (Settings) |
| `vernacura.onboarded` | `'1'` once the first-run setup was finished or skipped | `sample.js` `markOnboarded` |
| `vernacura.child` | `{ name, ageYears? }`; the name is cleaned of fillers ("அவன் பேரு ..."), at most 3 words and 30 characters | `sample.js` `saveChild` |
| `vernacura.consent` | `{ at: ISO time, method: 'voice' or 'tap', version: 1 }`; ignored if the version does not match the current consent text | `sample.js` `saveConsent`, removed by `withdrawConsent` |
| `vernacura.sample` | `'1'` while the sample recordings are loaded | `sample.js` `loadSampleFamily` |
| `vernacura.sampleLens` | `{ wordId: samples in take 1 }`, so a word the parent re-records counts as their own and is never removed as a sample | `sample.js` `loadSampleFamily` |

The therapist's PIN is kept in `sessionStorage` (`vernacura.pin`) for the open tab only. The child's name and the consent record never leave the device.

- IndexedDB database `vernacura`, version 1:
  - `words`: `{ id, label, refs: [{ wav: ArrayBuffer }], createdAt }`
  - `attempts`: `{ auto id, sessionId, wordId, try, score, override, ts }`
  - `sessions`: `{ id, startedAt, endedAt, results, sent }`
  - `attempts` rows may also carry `uncertain: true` (score within 8 points of 50).
  - `words` refs carry `extra: true` for an attempt the parent marked correct (at most 3 kept per word).
- Weekly goal: distinct days this week (Monday to Sunday) with at least one scored attempt; the goal is 5. Stickers count sessions, never correct answers.
- IndexedDB helpers in `src/store/db.js`: `getWords`, `saveWord`, `renameWord`, `addRef`, `deleteWord`, `addAttempts`, `prevBest`, `saveSession`, `markSessionSent`, `listSessions`, `weeklyGoal`, `stickers`, `clearAll`, and the read-only progress queries `allAttempts()` (oldest first), `practiceDays(since)` (a Set of local `YYYY-MM-DD` keys), `progressByWord()` (each word's best per session, most recently practised first) and `wordLabels()` (id to the family's label, without decoding audio).

## Data flow

0. **First run.** `Onboarding.jsx` plays `welcome`, asks `ask_name` and dictates the name (`dictate()`, or typing) → `saveChild`. It plays `consent`, then `listenForCommand(['yes','no'], { ms: 7000 })` or the ✓/✗ buttons → `saveConsent('voice' | 'tap')`. "Try a sample family" → `loadSampleFamily()` fetches `public/sample/<id>-1.wav` and `-2.wav` for அம்மா, அப்பா, பால், பூ, மீன் and saves them with `saveWord`, all or nothing.
1. **Add a word.** `recorder.js` records two takes after a beep → `encodeWav` → stored as `refs` in IndexedDB `words`. `speak('ask_ok')` asks "சரியா இருக்கா?"; `listenForCommand(['yes','no'])` decides save or re-record.
2. **Practice.** `runner.js` loads the word's refs → `prepareReference` (trim, MFCC, duration, pitch). For each turn: `Mic.measureNoise` → play the reference → `Mic.recordUtterance` → `scoreAttempt` → `band` → `say(<feedback id>)` → `listenForCommand([...], { ms: 4000 })`. Each attempt is written to `attempts`.
3. **Summary.** Per-word tries and best scores are shown to the parent. `dictate()` transcribes the spoken note; the note itself is recorded with `Mic.recordFree`.
4. **Send.** On yes, `api.js` POSTs `/api/sessions` with the results, transcript, note WAV and best-attempt clips (base64). The session is marked `sent`.
5. **Therapist.** `Therapist.jsx` GETs `/api/sessions` with header `x-therapist-pin`, plays notes and clips from the WAV endpoints, records a reply with `Mic.recordFree` and POSTs it.
6. **Reply.** The parent's Home screen checks `/api/replies?family=CODE`, shows the banner, plays `/api/replies/:sessionId.wav` and marks it heard.
7. **Progress.** `Progress.jsx` reads `progressByWord()`, `practiceDays()` and `wordLabels()` from IndexedDB, and `getWordList(family)` to put suggested words first. Nothing is uploaded.
8. **Word list.** The therapist's Word list picker GETs `/api/families/:family/words` and PUTs the ticked ids with the PIN. The parent's word grid and Progress screen GET the same list with the family code; offline they keep the plain order.
9. **Trend.** The Trend view uses the session list the therapist screen already loaded (`GET /api/sessions`) and computes the charts with `familyTrend()` and `sessionsPerWeek()`; it needs no extra endpoint.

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
GET  /api/families/:family/words        → { words:[wordId], updatedAt }   ({ words:[], updatedAt:null } if never set)
PUT  /api/families/:family/words  (PIN) body { words:[wordId] }  (at most 80, each [a-z0-9_-]{1,40}, duplicates dropped)
                                         → { words, updatedAt }
```

Errors: 401 `{ error: 'pin' }` on a bad PIN, 400 on bad input, 404 when missing, 429 with `Retry-After` when one IP sends too many uploads, parent lookups or wrong PINs.

## Scoring engine

```
attempt (16 kHz) ─► trimSilence ─► duration check ─► MFCC c1–c8 at 6 vocal-tract warps (CMVN) ─► DTW vs each ref ─► min distance ─► score 0–100
                                     │
                                     ├─ < 0.15 s                → too_short
                                     └─ > 3 × max(0.5 s, longest reference) → too_long
```

- Length check: the reference length counts as at least 0.5 s, so a parent's quick syllable (மா) does not make a child's stretched one "too long".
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

# Architecture

Vernacura voice is a single-page React app with a small Node/Express server. Everything that touches the child's voice runs in the browser. The server only stores what a parent chooses to send to the therapist, and the therapist's voice replies.

```
 Parent's phone / laptop (Chrome)                              Server (Docker, port 3000)
 ┌─────────────────────────────────────────────────────┐       ┌──────────────────────────┐
 │ Screens (React), in DesktopShell at ≥ 1024 px        │       │ server/index.js (Express)│
 │  Onboarding + Intake · Home · AddWord · Practice     │       │  serves dist/ (SPA)      │
 │  Summary · Progress · Settings · Therapist (PIN)     │       │  /api/* routes, checks   │
 │        │                                             │       │        │                 │
 │ session/runner.js  (practice state machine)          │ HTTP  │ server/store.js          │
 │   │        │            │             │              │◄─────►│  JSON + WAV files        │
 │ audio/     audio/       voice/        store/db.js    │  JSON │  in DATA_DIR             │
 │ recorder   score.js     speak.js      (IndexedDB)    │       │  sessions/, families/    │
 │ player     mfcc, dtw    commands.js   store/family.js│       │  in-memory session index │
 │ wav        dsp                │       data/sample.js │       └──────────────────────────┘
 │                               │       data/intake.js │
 │                               │       (localStorage) │
 │                               ▼                      │
 │                   Web Speech API (browser vendor's   │
 │                   speech service: commands + notes)  │
 └─────────────────────────────────────────────────────┘
```

## Modules

| Module | Files | Responsibility |
|---|---|---|
| A. Scoring engine | `src/audio/dsp.js`, `mfcc.js`, `dtw.js`, `score.js`, `scripts/calibrate.mjs`, `scripts/gen_tts.py` | Resampling, silence trimming, RMS level, median pitch; MFCC features; DTW distance; distance to score; feedback band. Pure JS, runs in the browser and in Node tests. |
| B. Audio I/O and voice | `src/audio/wav.js`, `recorder.js`, `player.js`, `src/voice/speak.js`, `commands.js`, `src/data/phrases.js`, `scripts/make-audio.mjs`, `public/audio/*.mp3`, `public/audio/en/*.mp3` | Microphone with echo cancellation, noise suppression and auto gain all off; utterance detection; playback at a rate with pitch preserved; beep; prompts from MP3 in the app language (Tamil `audio/<id>.mp3`, English `audio/en/<id>.mp3`) with a `speechSynthesis` fallback (`ta-IN` or `en-IN`); command matching; dictation in `ta-IN` or `en-IN`. |
| C. Server | `server/index.js`, `server/store.js` | Express on Node 22. Serves `dist/` with SPA fallback, JSON body limit 25 MB, stores sessions, notes, clips and replies as files in `DATA_DIR`, and each family's therapist word list and token hash in `DATA_DIR/families/<family>.json`. Binds a family code to the phone's token on its first upload, deletes a family on request, validates scores and parses every WAV. Keeps an in-memory index (session id → family, startedAt, createdAt), built from `sessions/` at start and updated on every write, so a family's replies are read from that family's files only; the files stay the source of truth. Per-address rate limits on uploads, parent lookups and wrong PINs (a soft and a hard PIN lockout). |
| D. Parent UI | `index.html`, `src/main.jsx`, `src/App.jsx`, `src/route.js`, `src/styles.css`, `src/store/db.js`, `src/store/family.js`, `src/store/persist.js`, `src/api.js`, `src/screens/{Home,AddWord,Practice,Summary,Settings}.jsx`, `src/screens/next-lib.js`, `src/screens/addword.css`, `src/session/runner.js`, `src/session/recover.js`, `src/data/ui-text.js`, `src/data/ui-text-content.js`, `src/data/ui-text-parent.js` | App shell (routes by state, mirrored in the URL hash; no router library), IndexedDB, the practice state machine, weekly goal and stickers. The word grid has three tabs with level chips and puts the therapist's suggested items first, with a badge. Stars and a band word for the parent by default (`showNumbers` adds the score); Correct with a 5 s Undo; approved child tries listed with Remove; leaving a session asks first and keeps the words tried; tries saved as they happen and a session cut short offered on Home; unsent sessions kept in an outbox and retried; one request for persistent storage; a Practise next card (`next-lib.js`). |
| E. Therapist UI | `src/screens/Therapist.jsx`, `src/screens/therapist.css`, `src/screens/therapist/` (`PinForm`, `FamilyList`, `FamilyPanel`, `SessionDetail`, `TrendView`, `WordListEditor`, `ReplyRecorder`, `AuthAudio`, `Flags`, `charts`, `ThBoundary`, `lib.js`) | PIN entry (the demo PIN hint shows only when `/api/health` reports `demoPin`), sessions grouped by family, per-word inline SVG bar chart, note and clip players behind the PIN header (`AuthAudio`), transcript, record and send a voice reply. Per family: a Trend view (sessions per week over 8 weeks, each word's best score session by session, the latest note) and a Word list picker (up to 80 items, search, category filter, a mark on recorded words, Saved state). `Flags` marks sample-voice results (faded, left out of the latest score), parent overrides (a ring) and best scores that matched an approved child attempt (a diamond, with a note to ask the family to re-record). An error boundary keeps one bad record from blanking the screen. |
| F. Docs | `README.md`, `docs/*` | This file, the demo script, the pitch deck and the screenshots in `docs/img/`. |
| G. First run and sample family | `src/screens/Onboarding.jsx`, `src/data/sample.js`, `src/data/phrases.js` (`welcome`, `ask_name`, `consent`, `consent_thanks`), `public/sample/*.wav`, `public/sample/NOTICE.md`, `scripts/make-sample.mjs` | Spoken setup, steps `lang → welcome → name → consent → intake → choose`: the app language, the welcome, the child's name (dictation or typing, optional age), the parent's consent (spoken "சரி" or a tap on ✓), the intake questions (module K), then record own words or load the sample family. The current step survives a reload (`sessionStorage` `vernacura.onboardingStep`). The same component runs alone as the consent step (route `consent`). `sample.js` keeps the child, consent and sample state in `localStorage` and loads or removes the sample words. The child's name is cut on a grapheme boundary to the input's length. |
| H. Content | `src/data/words.js` | 92 practice items: 16 sounds (`glyph` is the Tamil letter shown on the tile), 65 picture words, 11 little sentences, each with `category` and `level` (1 early, 2 harder). Helpers: `wordsBy(category, level)`, `categoryOf(w)`, `suggestedFirst(words, ids)`. |
| I. Progress | `src/screens/Progress.jsx`, `src/screens/progress.css`, `src/screens/progress-lib.js`, `src/data/ui-text-progress.js` | Parent progress screen: 5-week practice calendar and one card per word with a sparkline, latest best, session count and unsure count. `progress-lib.js` is pure (no browser APIs) and also computes the therapist's family trend (`familyTrend`, `sessionsPerWeek`, `latestNote`, `sparklinePath`). |
| J. Desktop layout | `src/screens/DesktopPanel.jsx`, `src/desktop.css` | At 1024 px and wider the app sits in a phone frame on the right and an explanatory panel on the left (the language switch with a tip for reviewers, three steps, a tip for the current screen, "Try a sample family" or "Start practice"). Below 1024 px the wrappers are `display: contents` and the panel is hidden. |
| K. Intake screening | `src/data/intake.js`, `src/screens/Intake.jsx`, `src/screens/intake.css`, `src/data/phrases.js` (`intake_*`), `public/audio/intake_*.mp3`, `public/audio/en/intake_*.mp3` | 5 to 7 questions about the child, one per screen, spoken in the app language with big answer buttons; yes/no questions also take a spoken yes or no. Pure data and functions: `QUESTIONS` (with `askWhen` age conditions and `voice` yes/no mappings), `FLAG_RULES` (`urgent`, `doctor`, `hearing`), `LEVEL_RULES`, `STARTS`, `ADVICE`, and `routeIntake(answers) → { flags, level, start, stage, message, advice, doctorFirst }`. The result screen shows the doctor or hearing-test advice first when a flag is raised, then the suggested start, and says it is a screening. Saved to `vernacura.intake`; the answers so far survive a reload (`sessionStorage` `vernacura.intakeDraft`). Home shows the advice and the suggested start; Settings can redo the questions. |
| L. App language | `src/data/lang.js`, `src/screens/LangToggle.jsx` | `settings.lang` is `'ta'` (default) or `'en'`. It picks which line is large (`displayOrder`, `pickLines`), the prompt folder (`speak.js` `audioUrl`) and the recogniser language (`recognitionLang`: `ta-IN` or `en-IN`). `wordParts` and `wordLine` give an item's English-mode name, "பால் · paal · milk". Scoring does not depend on the language. |

The app shell routes by a state string: `onboarding | consent | home | words | add:<wordId> | practice | summary | progress | settings | therapist`.

- Every route is also a URL hash (`src/route.js`): `home` ↔ `#/home`, `add:paal` ↔ `#/add/paal`. Route changes push browser history, so the phone's Back button moves inside the app, and a reload opens the same screen. `landingRoute()` sends `practice` (it needs a tap to open the mic) and a `summary` without its session to `home`, and everything to `onboarding` until the setup is done.
- Leaving `practice` (Back or End) asks first, in the page; the words already tried are kept as a shorter session.
- The first visit opens `onboarding` until `vernacura.onboarded` is set (finished or skipped).
- Recording routes (`words`, `add:*`, `practice`) need a consent record. Without one, `go()` opens `consent` and continues to the requested route once the parent agrees. Settings can also open `consent` directly; it then returns to Settings.
- The microphone is open only on `words`, `add:*`, `practice` and `summary`; leaving them releases it.

## Data on the device

`localStorage` keys:

| Key | Value | Written by |
|---|---|---|
| `vernacura.family` | random 6-digit family code; replaced by a new random code when the server answers 409 `family-taken` | `App.jsx`, `store/family.js` `setFamilyCode` |
| `vernacura.familyToken` | 128-bit random token, base64url (22 characters), made on first use and sent as `x-family-token` | `store/family.js` `getFamilyToken` |
| `vernacura.settings` | `{ pitchCheck: true, showEnglish: true, lang: 'ta', showNumbers: false }`; `lang` is `'ta'` or `'en'`; `showNumbers` adds the 0 to 100 score next to the parent's stars | `App.jsx` (Settings, LangToggle) |
| `vernacura.intake` | `{ answers, route, at, version: 1 }`; the route is worked out again from the answers on read, so it always matches the current rules | `intake.js` `saveIntake`, removed by `clearIntake` (Settings: redo the questions, clear all data) |
| `vernacura.persistAsked` | `'1'` once `navigator.storage.persist()` was asked | `store/persist.js` |
| `vernacura.onboarded` | `'1'` once the first-run setup was finished or skipped | `sample.js` `markOnboarded` |
| `vernacura.child` | `{ name, ageYears? }`; the name is cleaned of fillers ("அவன் பேரு ..."), at most 3 words and 30 characters | `sample.js` `saveChild` |
| `vernacura.consent` | `{ at: ISO time, method: 'voice' or 'tap', version: 1 }`; ignored if the version does not match the current consent text | `sample.js` `saveConsent`, removed by `withdrawConsent` |
| `vernacura.sample` | `'1'` while the sample recordings are loaded | `sample.js` `loadSampleFamily` |
| `vernacura.sampleLens` | `{ wordId: samples in take 1 }`, so a word the parent re-records counts as their own and is never removed as a sample | `sample.js` `loadSampleFamily` |

`sessionStorage` (this tab only): `vernacura.pin` (the therapist's PIN, `therapist/lib.js`), `vernacura.onboardingStep` and `vernacura.intakeDraft` (the setup step and the intake answers so far, so a reload resumes the setup). The child's name, the consent record and the intake answers never leave the device. When storage is blocked, the family code and token live in memory for that page load.

- IndexedDB database `vernacura`, version 1:
  - `words`: `{ id, label, refs: [{ wav: ArrayBuffer }], createdAt }`
  - `attempts`: `{ auto id, sessionId, wordId, try, score, override, ts }`
  - `sessions`: `{ id, startedAt, endedAt, results, sent, outbox?, recovered? }`; `outbox` holds the upload of a session the parent chose to send that could not go yet
  - `attempts` rows may also carry `uncertain: true` (score within 8 points of 50).
  - `words` refs carry `extra: true` for an attempt the parent marked correct (at most 3 kept per word).
- Weekly goal: distinct days this week (Monday to Sunday) with at least one scored attempt; the goal is 5. Stickers count sessions, never correct answers.
- Each scored try is written to `attempts` as soon as it is final; the `sessions` row is written when the session ends. Tries whose session has no row belong to a session that stopped early, and Home offers it (`session/recover.js` `sessionFromAttempts`). Home sends outbox sessions when it opens and when the phone comes back online (`flushOutboxOnce`).
- IndexedDB helpers in `src/store/db.js`: `getWords`, `saveWord`, `renameWord`, `addRef`, `removeExtraRef`, `deleteWord`, `addAttempts`, `prevBest`, `saveSession`, `markSessionSent`, `saveOutbox`, `interruptedSessions`, `listSessions`, `weeklyGoal`, `stickers`, `clearAll`, and the read-only progress queries `allAttempts()` (oldest first), `practiceDays(since)` (a Set of local `YYYY-MM-DD` keys), `progressByWord()` (each word's best per session, most recently practised first) and `wordLabels()` (id to the family's label, without decoding audio).

## Data flow

0. **First run.** `Onboarding.jsx` asks for the app language (`settings.lang`), plays `welcome`, asks `ask_name` and dictates the name (`dictate()`, or typing) → `saveChild`. It plays `consent`, then `listenForCommand(['yes','no'], { ms: 7000 })` or the ✓/✗ buttons → `saveConsent('voice' | 'tap')`, then asks once for persistent storage. `Intake.jsx` plays `intake_intro` and each question (`intake_*`), takes a tap or a spoken yes/no (`answerFromCommand`), then `saveIntake(answers)` → `routeIntake` → plays `intake_doctor`, `intake_hearing_test` or `intake_done` and shows the result. "Try a sample family" → `loadSampleFamily()` fetches `public/sample/<id>-1.wav` and `-2.wav` for அம்மா, அப்பா, பால், பூ, மீன் and saves them with `saveWord`, all or nothing.
1. **Add a word.** `recorder.js` records two takes after a beep → `encodeWav` → stored as `refs` in IndexedDB `words`. `speak('ask_ok')` asks "சரியா இருக்கா?"; `listenForCommand(['yes','no'])` decides save or re-record.
2. **Practice.** `runner.js` loads the word's refs → `prepareReference` (trim, MFCC, duration, pitch). For each turn: `Mic.measureNoise` → play the reference → `Mic.recordUtterance` → `scoreAttempt` → `band` → `say(<feedback id>)` → `listenForCommand([...], { ms: 4000 })`. Each attempt is written to `attempts`.
3. **Summary.** Per-word tries and best scores are shown to the parent. `dictate()` transcribes the spoken note; the note itself is recorded with `Mic.recordFree`.
4. **Send.** On yes, `api.js` POSTs `/api/sessions` with the `x-family-token` header, the results (each with `matchedExtra` and `sampleVoice` flags; `sample: true` on the session when every word was a sample word), transcript, note WAV and best-attempt clips (base64). A WAV shorter than 0.2 s is padded with silence first. On 409 `family-taken` the phone saves a new random code and sends once more. On success the session is marked `sent`; when the send fails it is kept with an `outbox` and retried later.
5. **Therapist.** `Therapist.jsx` GETs `/api/sessions` with header `x-therapist-pin`, plays notes and clips from the WAV endpoints, records a reply with `Mic.recordFree` and POSTs it.
6. **Reply.** The parent's Home screen checks `/api/replies?family=CODE` (with the token), shows the banner, plays `/api/replies/:sessionId.wav?family=CODE&token=…` and marks it heard.
7. **Progress.** `Progress.jsx` reads `progressByWord()`, `practiceDays()` and `wordLabels()` from IndexedDB, and `getWordList(family)` to put suggested words first. Nothing is uploaded.
8. **Word list.** The therapist's Word list picker GETs `/api/families/:family/words` and PUTs the ticked ids with the PIN. The parent's word grid and Progress screen GET the same list with the family code; offline they keep the plain order.
9. **Trend.** The Trend view uses the session list the therapist screen already loaded (`GET /api/sessions`) and computes the charts with `familyTrend()` and `sessionsPerWeek()`; it needs no extra endpoint.
10. **Consent withdrawn.** Settings calls `DELETE /api/families/:family` with the token, shows whether the server copy was deleted, then removes the consent record on the phone.

## API endpoints

Therapist PIN comes from `THERAPIST_PIN` (default `1234`) and is sent as header `x-therapist-pin`. `family` is a 6-digit code. (TOKEN) marks calls that need the family token in header `x-family-token` (`[A-Za-z0-9_-]{22,128}`); the server stores only its SHA-256 hash.

```
GET    /api/health                       → { ok:true, demoPin }   (demoPin: the server runs with the demo PIN 1234)
POST   /api/sessions             (TOKEN) body { family, startedAt, endedAt,
                                   results:[{wordId, label, emoji, tries, scores:number[], best, override, matchedExtra?, sampleVoice?}],
                                   transcript, noteWav?: base64, bestClips?: { [wordId]: base64 wav }, sample? }
                                         → { id }   the first upload binds the code to the token; another token → 409 family-taken
GET    /api/sessions              (PIN)  → [{ id, family, startedAt, endedAt, results, transcript, sample, hasNote, clips:[wordId], createdAt, reply? }] newest first
GET    /api/sessions/:id/note.wav (PIN)  → audio/wav
GET    /api/sessions/:id/clips/:wordId.wav (PIN) → audio/wav
POST   /api/sessions/:id/reply    (PIN)  body { wav: base64 } → { ok:true }
GET    /api/replies?family=CODE  (TOKEN) → [{ sessionId, createdAt, heard }]   unheard first; [] while no token is bound to the code
GET    /api/replies/:sessionId.wav?family=CODE&token=TOKEN → audio/wav   (an <audio> element cannot send headers; the log redacts the token)
POST   /api/replies/:sessionId/heard?family=CODE (TOKEN) → { ok:true }
DELETE /api/families/:family     (TOKEN) → { ok:true, deleted: <sessions removed> }
                                           removes sessions, notes, clips, replies, word list and token binding;
                                           a code with sessions but no bound token → 403 family-unbound
GET    /api/families/:family/words       → { words:[wordId], updatedAt }   ({ words:[], updatedAt:null } if never set)
PUT    /api/families/:family/words (PIN) body { words:[wordId] }  (at most 80, each [a-z0-9_-]{1,40}, duplicates dropped)
                                         → { words, updatedAt }
```

Errors are JSON `{ error }`, never a stack trace:

| Status | When |
|---|---|
| 400 | Bad input (see the validation rules below), invalid JSON, a body over 25 MB |
| 401 | `pin`: a wrong or missing PIN. `family-token`: a family call without a valid token |
| 403 | `family-token`: the token does not match the one bound to the code. `family-unbound`: a delete for a code whose sessions no phone has claimed yet |
| 404 | A missing session, reply or file; a reply that belongs to another family |
| 409 | `family-taken`: an upload under a code bound to another phone's token |
| 429 | With `Retry-After`: too many uploads (30 per hour), reply or delete calls (120 per minute), word-list reads (60 per minute), or wrong PINs from one address |

**PIN lockout**, per address over 10 minutes: after 10 wrong PINs a wrong PIN gets 429 but the right PIN still opens (several people in one clinic may share an address); after 30, every attempt gets 429 until the window ends.

## Validation rules

Checked by `server/index.js` before anything is stored; the store checks ids again, so no id can become a path outside `DATA_DIR`.

- `family`: exactly 6 digits. Session ids: UUIDs. Word ids in paths and `bestClips` keys: `[a-z0-9_-]{1,40}`; a result's `wordId` is a string of 1 to 80 characters.
- `results`: at most 50. Each `scores`: at most 20 items, each a finite number from 0 to 100 with at most one decimal place; `best` the same, or null. `tries`: a whole number from 0 to 20. `label`: a string of at most 60 characters. `emoji` is cut to 32 characters. `override`, `matchedExtra`, `sampleVoice` and `sample` are stored as booleans.
- `transcript`: a string of at most 4,000 characters. `startedAt` and `endedAt`: a number or a string of at most 64 characters.
- `bestClips`: at most 50 keys.
- Every WAV (note, clips, reply) is base64 (a `data:` prefix is allowed), at most 10 MB, and parsed chunk by chunk: `RIFF`/`WAVE`, a `fmt ` chunk before `data`, PCM (8, 16, 24 or 32 bit) or IEEE float (32 or 64 bit), 1 or 2 channels, 8 to 48 kHz, a consistent block size, and 0.2 to 70 seconds of audio that fits in the file.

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

**Display.** Stars to the child, never numbers. The parent's summary and Progress show stars and a band word (great, getting there, keep practising); the 0 to 100 number appears there only with `showNumbers` on. The therapist screen always shows the numbers.

**Sample words.** Sample-family words skip the pitch check and the same-voice check (their reference is a synthetic voice), and a session made only of sample words is 3 words.

**End.** `how_today` → record the note (until 3 s of silence or 60 s) → transcript → `send_ask` → yes: upload, `sent`; no: keep unsent on the device.

## Dependencies and fallbacks

| Dependency | Used for | If it is missing |
|---|---|---|
| Our own MFCC + DTW code | Scoring every attempt | Always available; no network, no key |
| Web Speech API (`SpeechRecognition`, `ta-IN` or `en-IN`) | Parent commands, note transcript | On-screen buttons; note saved as audio without a transcript |
| Pre-recorded MP3 prompts (`public/audio`, `public/audio/en`) | Tamil and English voice lines | `speechSynthesis` in `ta-IN` or `en-IN`, then large on-screen text |
| edge-tts (build time only) | Generating the MP3s | The committed files keep working; they can be re-recorded by a person |
| Node 22 + Express, file storage | Therapist inbox and replies | Once the page has loaded, practice and scoring run on the device; sends wait in the outbox until the server answers; replies need the server |

# Vernacura voice prototype: build contract

This is the design contract the Round 2 prototype was built against. It fixes every shared
interface between the modules (A to F) and lists which files belong to which module. The rules
below are the product behaviour the runtime implements and the tests check. Later additions
(cohort scoring, the uncertain flag, same-voice detection, rate limits) are described in
docs/ARCHITECTURE.md.

## Product (one core flow, end to end)
Tamil home speech practice for children (2–6) with speech delay, run hands-free by the parent's voice.
1. **Add a word**: parent picks a picture, says the word twice after a beep → saved as references.
   App plays it back and asks "சரியா இருக்கா?"; yes saves, no re-records.
2. **Practice session** (5 words): picture fills screen, parent's recording plays, mic opens 300 ms
   after playback, child says the word, app scores it in the browser (MFCC + DTW, no keys), speaks
   Tamil feedback with stars, gives cues, listens 4 s for a spoken parent command.
3. **End of session**: parent speaks a note ("இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க"), app transcribes
   it (Web Speech, if available), asks "தெரபிஸ்டுக்கு அனுப்பட்டுமா?", yes uploads to the server.
4. **Therapist screen** (PIN): sessions by family, per-word scores chart, note audio + transcript,
   record a voice reply. Parent's home screen shows a banner; tap plays the reply.
No API keys anywhere. Must run with `docker compose up` on port 3000.

## Rules for feedback (from the graded design)
- score ≥ 75 → `great`, 3 stars, next word.
- 50–74 and above this word's best from EARLIER sessions → `better`, 2 stars, next try.
- 50–74 otherwise → `good`, 1 star, next try.
- < 50 → `listen` then a cue, 1 star, next try. Cue before try 2: whole reference at 0.8 speed with
  pitch preserved. Cue before try 3: first sound (first 300 ms of trimmed reference), 400 ms pause, word.
- After try 3 under 75 → `tried` only (no cue), next word.
- Silence (no voice in 6 s): replay word once (no try used); second silence → `okay_next`, next word.
- Odd sound (`too_short` / `too_long` from scoreAttempt): never ask a retry, say `okay`, skip word;
  after 2 odd sounds in a session, end the session warmly (`done_session`).
- Parent talking over child (pitch check, can be switched off in Settings): `child_speak`, listen again, no try used.
- Noise check before each turn: measure 1 s; above −35 dBFS → `noisy`, recheck every 5 s up to 3 times, then pause.
- Commands (only in the 4 s window after feedback, whole utterance ≤ 3 words): next / again / correct / pause.
  "correct" = parent override: stores score 100 flagged `override`, excluded from best, and the attempt
  becomes an extra reference for that word. "சரி" is only yes/no, never a session command.
- Stars to the child, never numbers. Numbers only on the session summary (parent) and therapist screen.

## File ownership and interfaces

### A. Scoring engine (module owner: engine)
`src/audio/dsp.js`, `src/audio/mfcc.js`, `src/audio/dtw.js`, `src/audio/score.js`, `scripts/calibrate.mjs`,
`scripts/gen_tts.py`, `test/engine.test.js`.
```js
// dsp.js
export const TARGET_RATE = 16000;
export function resample(f32, fromRate, toRate=16000): Float32Array
export function rmsDb(f32, start?, end?): number            // dBFS
export function trimSilence(f32, rate, opts?): Float32Array
export function medianPitch(f32, rate=16000): number        // Hz, 0 if unknown
export function concat(chunks: Float32Array[]): Float32Array
export const durationOf = (f32, rate=16000) => seconds
// score.js
export const SCORING = { good, bad };   // tuned constants
export function prepareReference(pcm16k): { pcm, feats, duration, pitch }
export function scoreAttempt(pcm16k, refs[]): { status:'ok'|'too_short'|'too_long', score?, distance?, duration, pitch, pcm? }
export function looksLikeParent(attemptPitch, parentPitch, factor=1.2): boolean
export function band(score, previousBest): 'great'|'better'|'good'|'cue'
```

### B. Browser audio I/O + voice (module owner: audio)
`src/audio/wav.js`, `src/audio/recorder.js`, `src/audio/player.js`, `src/voice/speak.js`,
`src/voice/commands.js`, `src/data/phrases.js`, `scripts/make-audio.mjs`, `public/audio/*.mp3`,
`test/voice.test.js`.
```js
// wav.js (pure, testable in Node)
export function encodeWav(f32, rate=16000): Uint8Array        // 16-bit PCM mono WAV
export function decodeWav(bytes: Uint8Array|ArrayBuffer): { pcm: Float32Array, rate }
export function toBase64(bytes): string ; export function fromBase64(str): Uint8Array

// recorder.js (browser)
export class Mic {
  static async open(): Promise<Mic>   // getUserMedia {echoCancellation:false, noiseSuppression:false, autoGainControl:false}
  async measureNoise(ms=1000): Promise<number>                 // dBFS RMS
  async recordUtterance({ waitMs=6000, maxSpeechMs=4000, endSilenceMs=1000, onsetDb, onLevel }):
      Promise<{ status:'ok'|'silence', pcm: Float32Array /*16 kHz, 200 ms pre-roll*/ }>
  async recordFree({ maxMs=60000, endSilenceMs=3000, onLevel }): Promise<Float32Array>  // for notes/replies
  stop(): void            // ends any recording in progress early (resolves it)
  close(): void
}
// player.js (browser)
export async function playPcm(f32, { rate=1, startMs=0, durationMs } = {}): Promise<void>   // <audio>, preservesPitch
export async function beep(ms=200): Promise<void>
export async function playUrl(url): Promise<void>
// phrases.js
export const PHRASES = { [id]: { ta, en } }   // ids listed below
// speak.js
export async function say(id, lang=appLang()): Promise<void>   // plays /audio/<id>.mp3 (English mode: /audio/en/<id>.mp3);
                                               // falls back to speechSynthesis ta-IN / en-IN; then resolves after a short delay
export function phraseText(id, lang='ta'): string
export function audioUrl(id, lang='ta'): string
// commands.js
export const LEXICON = { next:[...], again:[...], correct:[...], pause:[...], yes:[...], no:[...], start:[...] }
export function matchCommand(transcript, allowed: string[]): string|null   // pure, testable
export function speechSupported(): boolean
export async function listenForCommand(allowed, { ms=4000, lang=listenLang() }): Promise<{ command: string|null, heard: string }>
export async function dictate({ lang=listenLang(), maxMs=60000, onPartial }): Promise<string>   // '' if unsupported
// listenLang() is 'ta-IN' in Tamil mode and 'en-IN' in English mode (src/data/lang.js recognitionLang).
// One LEXICON serves both: Tamil words, English words in Tamil script, and plain English.
```
Interface notes added after the first build (details in docs/ARCHITECTURE.md):
- App language: `settings.lang` is `'ta'` (default) or `'en'` (`src/data/lang.js`). It decides the
  large line on screen, the prompt folder and the recogniser language. Scoring does not depend on it.
- English prompts: `public/audio/en/<id>.mp3`, one per phrase id, from the `en` text in `phrases.js`
  (`node scripts/make-audio.mjs --lang en`). The `en` text is written to be spoken aloud.
Phrase ids (Tamil text is fixed, keep exactly):
`ask_ok` சரியா இருக்கா? · `say_now` இப்போ சொல்லுங்க · `say_again` இன்னொரு தடவ சொல்லுங்க ·
`rules` டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க. · `start` ஆரம்பிக்கலாம்! ·
`great` சூப்பர்! நல்லா சொல்லிட்ட! · `better` முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு ·
`good` நல்லா சொன்ன! இன்னொரு தடவ சொல்லு · `listen` கேளு · `tried` நல்லா ட்ரை பண்ண! ·
`okay` பரவாயில்ல · `okay_next` பரவாயில்ல, அடுத்தது பாக்கலாம் ·
`noisy` சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா? · `child_speak` குட்டி சொல்லட்டும் ·
`didnt_get` புரியல, திரும்ப சொல்லுங்க · `how_today` இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க ·
`send_ask` தெரபிஸ்டுக்கு அனுப்பட்டுமா? · `sent` அனுப்பிட்டேன் · `done_session` இன்னைக்கு பயிற்சி முடிஞ்சது! ·
`paused` கொஞ்சம் நிறுத்தியிருக்கேன் · `new_reply` தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க

Phrase ids added for the first-run setup (full Tamil and English text in `src/data/phrases.js`):
`welcome` (what the app does) · `ask_name` குழந்தையோட பேர் என்ன? சொல்லுங்க. · `consent` (what is
recorded, that nothing goes to the therapist without a yes, that Settings can delete everything; ends
with சரியா?) · `consent_thanks` நன்றி! இப்போ ஆரம்பிக்கலாம்.

Phrase ids for the intake screening (`src/data/intake.js`; every id starts with `intake_`, and the Tamil
still needs a native speaker's check): `intake_intro` (asks to ask a few questions; says it is not a
diagnosis) · `intake_age` குழந்தைக்கு எத்தனை வயசு? · `intake_first_words` · `intake_phrases` ·
`intake_understand` · `intake_who` குழந்தை பேசுறது யாருக்கெல்லாம் புரியுது? · `intake_hearing` ·
`intake_lost` · and the three results: `intake_doctor` (see a doctor first; a screening, not a
diagnosis) · `intake_hearing_test` (get a hearing test) · `intake_done` (here is a good place to start).

Every phrase id has a Tamil clip at `public/audio/<id>.mp3` and an English clip at
`public/audio/en/<id>.mp3`.

### C. Server (module owner: server)
`server/index.js`, `server/store.js`, `test/server.test.js`. Express, Node 22, ESM. Serves `dist/`
with SPA fallback, JSON limit 25 MB. Data in `DATA_DIR` (default `./data`), JSON files + WAVs.
Therapist PIN from `THERAPIST_PIN` (default `1234`), sent as header `x-therapist-pin`.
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
401 `{error:'pin'}` on a bad PIN; 400 on bad input; 404 when missing. `family` is a 6-digit code.

Interface notes added after the first build (full list and validation rules in docs/ARCHITECTURE.md):
- Family calls (`POST /api/sessions`, the three `/api/replies` calls, `DELETE /api/families/:family`)
  carry the phone's family token in header `x-family-token` (the reply WAV takes `?token=`). The first
  upload binds the code to the token. 401 `family-token` without a token, 403 with a wrong one,
  409 `family-taken` when an upload uses a code bound to another phone.
- `DELETE /api/families/:family` deletes the family's sessions, notes, clips, replies, word list and
  token binding; the parent's app calls it when consent is withdrawn.
- `GET /api/health` → `{ ok:true, demoPin }`.
- Results may also carry `matchedExtra` and `sampleVoice`; a session may carry `sample`.
- `GET/PUT /api/families/:family/words`: the therapist's word list for a family (PUT needs the PIN).

### D. Parent UI (module owner: parent-ui)
`index.html`, `src/main.jsx`, `src/App.jsx`, `src/styles.css`, `src/store/db.js`, `src/api.js`,
`src/screens/Home.jsx`, `src/screens/AddWord.jsx`, `src/screens/Practice.jsx`, `src/screens/Summary.jsx`,
`src/screens/Settings.jsx`, `src/session/runner.js` (the practice state machine as plain async JS, UI-agnostic,
injectable deps so it can be unit-tested), `test/runner.test.js`.
App shell routes by state (no router lib): `home | words | add:<wordId> | practice | summary | settings | therapist`.
`App.jsx` imports `src/screens/Therapist.jsx` (owned by E) as `export default function Therapist({ onBack })`.
Family code: random 6 digits in localStorage `vernacura.family`. Settings in localStorage `vernacura.settings`
`{ pitchCheck: true, showEnglish: true }`.
IndexedDB `vernacura` v1 stores: `words` {id, label, refs:[{wav:ArrayBuffer}], createdAt}, `attempts`
{auto id, sessionId, wordId, try, score, override, ts}, `sessions` {id, startedAt, endedAt, results, sent}.
Weekly goal = distinct days this week (Mon–Sun) with ≥1 scored attempt; goal 5; stickers = sessions count.

### E. Therapist UI (module owner: therapist-ui)
`src/screens/Therapist.jsx`, `src/screens/therapist.css`. Uses fetch directly against the C API and
`Mic`/`encodeWav`/`toBase64`/`playPcm` from B. PIN entry, then sessions grouped by family code, per-session
detail: per-word best score as an inline SVG bar chart (no chart lib), tries, note player, transcript,
best-attempt clip players, record-reply (Mic.recordFree, Stop button) → POST reply.

### F. Docs (module owner: docs)
`README.md`, `docs/pitch-deck.html`, `docs/pitch-deck.pdf`, `docs/demo-script.md`, `docs/ARCHITECTURE.md`.

## Conventions
- ESM everywhere, plain JS + JSX (no TypeScript), React 18, no UI libraries, no CSS frameworks.
- Tests: `node --test test/` (Node 22 built-in runner). Browser-only modules are not imported by tests.
- Commits, Docker checks and pushes are done at integration time.

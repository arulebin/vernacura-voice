# Vernacura voice

[![Vernacura voice launch film: the parent records a word, the child says it back, the phone scores it against the parent's voice and praises in Tamil](docs/launch/preview.gif)](docs/launch/vernacura-launch.mp4)

**[Watch the 3-minute demo](https://youtu.be/grWNYggef3I)** · [22-second launch film](docs/launch/vernacura-launch.mp4) · [Poster](docs/launch/poster.jpg) · [Live demo](https://vernacura-voice.onrender.com)

Tamil home speech practice for young children with speech delay, run hands-free by the parent's voice, and scored against the parent's own recording of each word.

Built for the Scaler x Wispr hackathon, Round 2 ("build voice-first tools for India"), theme: healthcare access.

Team: Ebin A, Akash Roshan S, Jeswin A H

**Live demo:** https://vernacura-voice.onrender.com (open it in Chrome and allow the microphone; the therapist PIN for the live site is shared with the judges in the submission).

## For reviewers (no Tamil needed)

1. Switch the app to English: choose **English** on the first setup step, or tap **தமிழ் | EN** on the home screen or in Settings. The app then speaks English, shows English first with the Tamil underneath, and listens for English commands (next, again, correct, stop, yes, no).
2. Answer the setup questions (five to seven taps, or say "yes" / "no"), or tap **Skip the questions**. Any answers are fine for a test run; answering "only sometimes" to the hearing question shows how the app points a family to a hearing test.
3. Try the sample family: tap "Try it with a sample family", then Start practice, and say "amma", "appa" or "paal" back when a picture comes up. A session made only of sample words is 3 words long. The parent voice check is off for sample words, so your own adult voice is scored.
4. Or record any word in your own language as the parent (for example "apple", typed as your own word on the record screen), then say it back as the child.

The scoring compares sounds, not words, so it works in any language. The parent sees stars by default; **Settings → Show numbers** adds the 0 to 100 score. The therapist PIN is 1234 locally (the live site's PIN is in the submission). Chrome is recommended.

![English mode on a laptop: the language switch, the tip for reviewers, and the home screen with the sample family](docs/img/20-english-mode.png)

## What it does

A speech therapist gives a family words to practise at home. Most families in India see a therapist once a week or once a month, and in between nobody tells them whether the child is getting closer. Vernacura turns that practice into a short daily session that the parent runs by speaking Tamil, with both hands free to hold the child.

**First visit.** A short setup, spoken in Tamil (or English), runs once. "Skip" is on every step.

1. **Language.** Two big buttons, தமிழ் and English. English mode speaks English prompts, shows English first with the Tamil underneath, and listens in English; it is there for people who do not speak Tamil. **Home** and **Settings** have the same switch.
2. **Welcome.** The app says in Tamil what it does: practise at home in the parent's own voice, the phone checks the child's try, and the therapist hears the parent's notes.
3. **The child's name.** The app asks "குழந்தையோட பேர் என்ன? சொல்லுங்க." (what is your child's name? say it). In Chrome the parent can say the name; it can also be typed. The age (2 to 7+) is optional. Home then greets the child by name.
4. **Consent before any recording.** The app reads out what it records and that nothing goes to the therapist until the parent says yes, then asks "சரியா?" (is that okay?). The parent says "சரி" or taps ✓. The consent is stored on the device with the time and how it was given (voice or tap), and Settings shows it and can withdraw it. Until the parent agrees, the recording screens (add a word, practice) open this step first. India's Digital Personal Data Protection Act 2023 requires verifiable parental consent before a child's data is processed; this step is how the app records it.
5. **A few questions about the child.** A short spoken screening, five to seven questions, one per screen, each read aloud with big answer buttons: when the first words came, whether the child joins two words, follows a small instruction without pointing, who understands the child, whether the child turns to their name or a sound, and whether the child has stopped saying words they used to say. The age question is skipped when the age was given on the name step. Yes/no questions also take a spoken "ஆமா" / "இல்ல" (yes / no). Rules in `src/data/intake.js` (`routeIntake`) turn the answers into:
   - **Red flags first.** Lost words or skills: "please see a child doctor soon". Speech later than expected for the age, or not following a simple instruction: "please see a doctor or a speech therapist in person". Not turning to name or sounds, or a hearing worry: "please get a hearing test". The result screen shows these before anything else and says the family can still practise meanwhile.
   - **A suggested start**: early sounds, first words, harder words or little sentences, from the same answers.

   The screen says plainly that this is a screening and that only a doctor or speech therapist can diagnose. The answers stay on the phone (`vernacura.intake`). Home repeats the advice and the suggested start, and Settings can ask the questions again. The questions are ported from the team's Android intake questionnaire; the Tamil wording still needs a native speaker's check.
6. **Record or try.** The parent chooses to record their own words, or **"Try it with a sample family"**: five words (அம்மா, அப்பா, பால், பூ, மீன்) recorded in a synthetic sample voice, so a session can run straight away. These words are labelled "மாதிரி குரல்" (sample voice) on the home screen. Recording a word in the parent's own voice replaces its sample, and Settings can remove all of them.

The voice flow, step by step:

1. **Add a word.** The parent picks something to practise from three tabs (sounds, words, little sentences; see "What there is to practise" below), for example 🥛 பால் (milk), hears a beep, and says the word twice. The app plays the recording back and asks "சரியா இருக்கா?" (does it sound right?). The parent says "சரி" or "ஆமா" to save it, or "இல்ல" to record again. These two takes become the reference, so the target is the family's own dialect.
2. **Start a session.** One tap on the big start button starts a session of 5 words (3 when every word is a sample word). The app reminds the parent: "டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க." (switch off the TV; stay quiet while the child speaks).
3. **Noise check.** Before each turn the app measures the room for 1 second. If it is louder than −35 dBFS it says "சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?" (it's noisy, can we turn the TV down?) and checks again every 5 seconds, up to 3 times, then pauses.
4. **Prompt.** The picture (for a sound, its Tamil letter) fills the screen and the parent's recording plays.
5. **Child's turn.** The microphone opens 300 ms after playback ends and waits up to 6 seconds for the child.
6. **Score.** The browser compares the child's attempt with the parent's recordings (MFCC features + dynamic time warping, see below). No audio leaves the device for this step.
7. **Feedback.** The app speaks a Tamil line and shows stars. The child never sees a number.
   - Score 75 or more: "சூப்பர்! நல்லா சொல்லிட்ட!", 3 stars, next word.
   - 50 to 74 and better than this word's best from earlier sessions: "முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு", 2 stars, try again.
   - 50 to 74 otherwise: "நல்லா சொன்ன! இன்னொரு தடவ சொல்லு", 1 star, try again.
   - Under 50: "கேளு" (listen) and a cue, 1 star. Before try 2 the whole word plays at 0.8 speed with pitch preserved. Before try 3 the first sound plays, then a pause, then the word.
   - After try 3 under 75: "நல்லா ட்ரை பண்ண!" (you tried well), next word.
8. **Command window.** For 4 seconds after feedback the app listens for a short spoken command from the parent: next, again, correct or pause (table below). After "correct" an **Undo** button stays up for 5 seconds.
9. **End of session.** The parent sees each word's tries with stars and a word for the band (great, getting there, keep practising); **Show numbers** in Settings adds the 0 to 100 score. The app asks "இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க" (how was today? tell me) and records the parent's note with a running timer; it never stops on silence in the first 8 seconds, and the parent can play the note back before sending. It shows the transcript and asks "தெரபிஸ்டுக்கு அனுப்பட்டுமா?" (send it to the therapist?). "சரி" uploads the scores, the note and each word's best attempt.
10. **Therapist.** The therapist opens the therapist screen with a PIN, sees sessions grouped by family code, a per-word score chart, the note audio and transcript, and the child's best attempts, and records a voice reply. Scores that need a second look are marked: words practised against the synthetic sample voice (faded, left out of the latest score), tries the parent marked correct (a ring), and best scores that matched an earlier approved child attempt instead of the parent's recording (a diamond, with a note asking the family to record the word again).
11. **Reply.** The parent's home screen shows a banner, "தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க" (the therapist has sent a reply). One tap plays it.

Hard cases are handled by rule, without asking the child to retry:

- **Silence** (no voice in 6 s): the word is replayed once, without using a try. A second silence moves on with "பரவாயில்ல, அடுத்தது பாக்கலாம்" (that's okay, let's see the next one).
- **Odd sounds** (shorter than 0.15 s, or more than 3 times the reference length, such as crying or babble): the word is skipped with "பரவாயில்ல". After two in one session, the session ends warmly. The reference length counts as at least 0.5 s, so a parent's quick syllable such as மா does not make a child's stretched one "too long".
- **Parent talking over the child**: if the attempt's pitch is close to the parent's, it is not scored. The app says "குட்டி சொல்லட்டும்" (let the little one speak) and listens again. This check can be switched off in Settings. It is always off for the sample family's words, whose reference is a synthetic voice, not the parent's.

**What there is to practise.** 92 items in three tabs, each with level chips (all, early sounds, harder sounds). A therapist should approve or replace the list (`src/data/words.js`).

| Tab | Items | Examples | Levels |
|---|---|---|---|
| Sounds (ஒலிகள்) | 16 | vowels அ ஆ இ உ, then early syllables மா பா தா நா கா வா, then the late sounds சா லா ரா ழா ளா றா, in the order children usually learn them. The tile shows the Tamil letter. | 10 early, 6 harder |
| Words (வார்த்தைகள்) | 65 | the first 20 starter words (அம்மா, பால், மீன் ...), then animals, food, things, vehicles, body parts and nature, each with a picture, most with a one-line meaning hint | early and harder |
| Little sentences (சின்ன வாக்கியங்கள்) | 11 | two-word sentences in spoken Tamil, such as பால் குடி (drink milk) and தண்ணி வேணும் (I want water) | early and harder |

**Progress for the parent.** Home has a Progress button (முன்னேற்றம்). It shows a practice calendar for the last 5 weeks (Monday to Sunday, goal 5 days of 7) and one card per word with a small line of the best score in each session, the latest best as stars, the number of sessions and how many scores were unsure. A **Practise next** card lists the therapist's words not recorded yet and the weakest words, and Home shows the same hint. Everything is read from the device; the only network call is the therapist's word list, and the screen works without it.

**Approved tries.** When the parent says "correct", that try becomes an extra reference for the word (at most 3 per word). The record screen lists these approved child recordings, and each one can be removed.

**Around a session.**

- Every screen has its own address (`#/home`, `#/practice`, `#/add/paal`), so the phone's Back button moves inside the app.
- Leaving a practice session (Back or End) asks first, in the page, and keeps the words already tried as a shorter session.
- Each try is saved the moment it is scored. If the page is reloaded or closed mid-session, Home offers that session to review and send.
- A session that could not be sent (no network) waits on the phone and is sent again when Home opens or the phone comes back online.
- After consent and after the first recording, the app asks the browser once to keep its storage, so the phone does not clear the parent's recordings when space runs low.
- The child's name is cut on a letter boundary, so a Tamil name never ends in half a letter.

**For the therapist, per family.** Next to each family code on the therapist screen are two more views:

- **Trend:** sessions per week over the last 8 weeks, each word's best score session by session (with the sample-voice, parent-marked-correct and approved-attempt markers described above), and the family's latest note (audio and transcript).
- **Word list:** the therapist ticks the items this family should practise (up to 80), with a search box, a category filter, a mark on words the family has already recorded, and a Saved state. It is saved with `PUT /api/families/:family/words` (PIN) and read by the parent's app with `GET /api/families/:family/words` (family code only). In the parent's word grid those items carry a "தெரபிஸ்ட் பரிந்துரை" (suggested by your therapist) badge, come first, and each tab shows how many it holds. They also come first on the parent's Progress screen.

The demo PIN hint on the PIN screen appears only when the server still runs with the demo PIN (`/api/health` reports `demoPin: true`).

**On a laptop.** At 1024 px wide and above, the app sits in a phone frame on the right and a panel on the left explains the three steps, gives a tip for the current screen, and offers "Try a sample family" or "Start practice". Below 1024 px the layout is the phone layout.

## Verified

These screenshots come from the automated end-to-end run (`npm run e2e`), in which Chrome's fake microphone plays recorded Tamil speech into the app. The words, the child's attempts, the parent's note and the therapist's reply all go in through the microphone. Headless Chrome has no speech recognition, so the yes/no questions are answered with the on-screen buttons that every spoken command also has. In this run the "parent" and the "child" are the same synthetic voice (with the parent-voice check switched off), so the high score for the right word is close to a self-match; the point of the run is that the whole flow works end to end, and the scoring accuracy is measured separately (see "How scoring works"). The run has 14 checks. It starts after the first-run setup, with consent already recorded, so the setup questions are covered by the unit tests and the screenshots below.

| Record a word by voice | Hands-free practice: right word | Wrong word: a cue |
|---|---|---|
| ![The app asks "சரியா இருக்கா?" (does it sound right?) after the parent recorded பால் twice](docs/img/03-record-paal-ask.png) | ![பால் (milk) scored high: "சூப்பர்! நல்லா சொல்லிட்ட!" (super, you said it well), stars animating in](docs/img/05-practice-great.png) | ![மீன் (fish) attempt scored low, the app gives a listening cue](docs/img/06-practice-cue.png) |
| **Parent summary** | **Therapist screen** | **Therapist reply at home** |
| ![Session summary with tries and best score per word](docs/img/07-summary.png) | ![Per-word best score chart and tries for the session](docs/img/09-therapist-detail.png) | ![Home screen banner: the therapist has sent a reply](docs/img/11-home-reply-banner.png) |

### Screens on a laptop

These were captured at 1440×900 from a fresh browser profile against a local server (`npm run build`, then `node server/index.js` with an empty `DATA_DIR`), with Playwright driving Chrome. The setup was answered on screen (name typed, consent tapped) and the sample family loaded. The therapist then set a word list for the family with the PIN, and two sessions were run and sent while Chrome's fake microphone played பால் on a loop (`e2e/fixtures/paal-loop.wav`, pitch check off). That is why பால் scores 100 and the other sample words score low; the screens show the flow, not scoring accuracy.

| First visit: welcome | Consent before any recording | Home with the sample family |
|---|---|---|
| ![Spoken welcome in Tamil with three points: practise at home in your own voice, the phone checks the child's try, the therapist hears your notes](docs/img/12-first-run-welcome.png) | ![Consent step: the spoken consent text, the DPDP Act note, and the I agree and I don't agree buttons](docs/img/13-first-run-consent.png) | ![Home greets Kavya by name; a sample voice badge says 5 words use the sample voice, with a link to record your own](docs/img/14-home-sample-family.png) |
| **Word grid: sounds tab** | **Progress: practice days** | **Progress: word by word** |
| ![Three tabs (sounds, words, little sentences) with level chips; sound tiles show the Tamil letter; the words and sentences tabs show the therapist's suggestion count](docs/img/15-words-sounds-tab.png) | ![Five-week practice calendar, Monday to Sunday, with today marked as practised and the weekly count](docs/img/16-progress-calendar.png) | ![Word cards with the therapist-suggested badge first, a sparkline of the best score per session and the latest best](docs/img/17-progress-words.png) |
| **Therapist: family trend** | **Therapist: family word list** | |
| ![Best score per word, session by session, with the change since the first session, and the family's latest note](docs/img/18-therapist-trend.png) | ![Word list picker with the family's suggested words ticked, 6 of 80](docs/img/19-therapist-word-list.png) | |

### Setup questions, English mode and score markers

Captured the same way at 1440×900 from the current build (`npm run build`, then the server with an empty `DATA_DIR` on port 3530, Playwright driving Chrome with பால் on the fake microphone). The setup was answered in Tamil with the age set to 3; the answers shown raise the hearing flag and suggest first words. The parent then recorded பால், loaded the sample family, switched to English and ran a session, tapping Correct on the sample words. For the trend, three earlier sessions for the same family were posted to `POST /api/sessions` with that phone's family token, dated 7, 14 and 21 days back, one of them with a best score that matched an approved child attempt. Those scores are made up to show the chart markers; they are not measurements.

| Setup: one question per screen | Setup result: hearing test first, then a suggested start |
|---|---|
| ![Question 5 of 6, read aloud: when you call your child by name or there is a sound behind them, do they turn to look? Four big answer buttons in Tamil with English underneath, and a prompt to say yes or no or tap](docs/img/21-intake-question.png) | ![Result screen: get a hearing test, with the note that this is a screening and only a doctor or speech therapist can diagnose, the advice, and Suggested start: first words](docs/img/22-intake-result.png) |
| **English mode: practice** | **Therapist trend with markers** |
| ![Practice in English mode: the word shows as அம்மா · amma · mother, three stars, Super! You said it well!, and a Marked correct bar with Undo above the Next, Again, Correct and Pause buttons](docs/img/23-english-practice.png) | ![Trend per word: sample voice tags on the sample words, rings where the parent marked a try correct, a diamond where பந்து matched an earlier approved attempt, and the legend](docs/img/24-therapist-trend-markers.png) |

## Quick start

```
docker compose up
```

Then open **http://localhost:3000** in Chrome and allow the microphone when asked.

Without Docker (Node 22):

```
npm install
npm run build
npm start
```

- The first visit opens the spoken setup: the language, a welcome, the child's name, consent, and the setup questions (each step can be skipped). Tap **"Try it with a sample family"** on its last step, or on the home screen, to practise at once with five words in the sample voice. Settings removes them later.
- No API keys, accounts or `.env` file are needed.
- Checked from a fresh clone: `docker compose up` serves the app on port 3000 with no `.env`, and the end-to-end voice test passes against it (`E2E_BASE=http://localhost:3000 node e2e/flow.e2e.mjs`, 14 of 14 checks).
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
6. **Unsure scores.** A score within 8 points of 50 is marked uncertain. The child hears encouragement instead of a corrective cue, and the attempt is marked uncertain in the device's history (the parent's Progress screen counts them per word; showing them to the therapist is a Round 3 item). A match that is almost exactly the parent's own take (same voice size, very small distance) is treated as the parent talking, like the pitch check.
7. When the parent says "கரெக்ட்" (correct), the attempt is stored as score 100 with an `override` flag, it is excluded from the word's best score, and it becomes an extra reference for that word.

No speech-to-text runs on the child. Kanyakumari pronunciation is the target because the target is the parent's own voice.

**Calibration on synthetic speech (not children).** `scripts/calibrate.mjs` grades the scorer on synthetic Tamil text-to-speech. The parent is Microsoft's two ta-IN neural voices, two takes per word. The child is 14 other voices with pitch and formants raised 35%: six ta-LK/MY/SG voices that reuse the ta-IN models, and eight multilingual voices that speak Tamil with an accent. Constants are fitted on half the child voices and half the 20 starter words and tested on the other halves; pairs where a voice reuses the parent's own TTS model are excluded. When at least 8 other words are recorded, the attempt is also compared with them (see step 5). With the parent's other 19 words recorded, the same word scores 50+ in 78% of held-out attempts (73% when compared with the target word alone; 45% to 88% depending on the voice). A word the parent has not recorded scores 50+ in 8%, and 3% if it has been recorded. Near-miss forms a child might say (கார்→டார், பால்→பா, வலி/வழி and others) score 50+ in 51%, so the scorer cannot reliably catch near-misses yet. Full output is in `docs/calibration-summary.json`. Real children will score differently; that needs real recordings and a speech therapist, which is the first step of the pilot.

## Voice commands

Commands are accepted only in the 4-second window after feedback, and only when the whole utterance is 3 words or fewer. Tamil speech recognition returns English words in Tamil script, so both forms are listed. In English mode the recogniser listens in English (`en-IN`) and the English words apply (also "yeah", "nope", "repeat", "one more time"). The full word lists are in `LEXICON` in `src/voice/commands.js`.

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

- Nothing is recorded until the parent agrees in the consent step, by saying "சரி" or tapping ✓. The consent record (`vernacura.consent` in `localStorage`: the time, the method, voice or tap, and the consent text version) stays on the device. Settings shows when and how consent was given and can withdraw it; after that, recording screens ask again.
- **Withdrawing consent also deletes the server copy.** Settings calls `DELETE /api/families/:family`, which removes the family's sessions, notes, clips, replies, word list and token binding, and shows whether it worked.
- Words, reference recordings, attempts and unsent sessions stay in the browser's IndexedDB on the parent's device.
- Nothing is uploaded until the parent says yes to "தெரபிஸ்டுக்கு அனுப்பட்டுமா?". Then the server receives the session scores, the spoken note and its transcript, and the best attempt for each word.
- Families are identified by a random 6-digit code stored in the browser. The child's name (and optional age) and the answers to the setup questions are kept only in the browser; they are never sent to the server. No phone numbers or emails are collected. "Clear all data" in Settings deletes the words, recordings, history, the child's name, the setup answers and the sample words on the phone.
- **A family token guards each family's data.** Each phone makes a 128-bit random token (`vernacura.familyToken`) and sends it as `x-family-token` with every family call. The first upload under a family code binds the code to that token; the server keeps only its SHA-256 hash. After that only that phone can upload under the code, read the therapist's replies or delete the family's data. Knowing the 6-digit code is not enough. If a code is already bound to another phone, the app picks a new code and sends again.
- **Parents see stars, not numbers, by default.** The 0 to 100 score is still computed and sent to the therapist; the parent can turn on **Show numbers** in Settings. The child only ever sees stars.
- The therapist's word list for a family is stored on the server under the family code. Anyone with the code can read it (the parent's app does this to show the badges); only the PIN can change it.
- The sample family's recordings (`public/sample/*.wav`) are synthetic text-to-speech, not a real parent's voice. They are generated with Microsoft Edge neural text-to-speech, labelled "sample voice" in the app, and not covered by the MIT licence; see `public/sample/NOTICE.md`.
- The therapist screen is protected by a PIN (`THERAPIST_PIN`, default `1234` for the demo). This is a demo-level lock. After 10 wrong PINs from one address in 10 minutes, wrong PINs get 429 but the right PIN still opens (a clinic may share one address); after 30, every attempt gets 429 until the window ends. A real deployment needs proper therapist accounts and HTTPS.
- Spoken commands and note transcription use the browser's Web Speech API. In Chrome that audio is sent to Google's speech service. The recogniser only listens in the parent's command windows (4 seconds after each piece of feedback, and the yes/no questions); the child's scored attempts are recorded by the app's own microphone code and scored locally. A child talking during a command window can still be heard by the recogniser.
- Server data is stored as JSON and WAV files in `DATA_DIR` (a Docker volume in `docker-compose.yml`).

## API notes

The full list is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#api-endpoints). In short:

- Therapist calls send `x-therapist-pin`. Family calls (upload a session, list and play replies, mark a reply heard, delete the family) send `x-family-token`; the reply audio URL carries it as `?token=` because an `<audio>` element cannot send headers, and the server log redacts it.
- `GET /api/health` returns `{ ok: true, demoPin }`; `demoPin` is true while the server runs with the demo PIN.
- `DELETE /api/families/:family` deletes everything the server holds for a family (needs its token).
- Status codes: 400 bad input, 401 a wrong PIN or a missing token, 403 wrong family token, 409 `family-taken` when a code belongs to another phone, 404 missing, 429 with `Retry-After` when one address sends too much.
- Uploads are checked strictly: every score is a number from 0 to 100 with at most one decimal, at most 50 words and 20 tries per word, labels up to 60 characters, transcripts up to 4,000; every WAV is parsed chunk by chunk (PCM or float, mono or stereo, 8 to 48 kHz, 0.2 to 70 seconds, at most 10 MB).

## Project structure

```
server/            Express API + static hosting of the built app
  index.js         routes, validation, PIN lockout, family tokens (see docs/ARCHITECTURE.md)
  store.js         JSON + WAV file storage in DATA_DIR, in-memory session index, token binding
src/
  audio/           dsp.js, mfcc.js, dtw.js, score.js (scoring engine)
                   wav.js, recorder.js, player.js (browser audio I/O)
  voice/           speak.js (spoken lines, Tamil or English), commands.js (spoken commands)
  data/            words.js (92 sounds, words and little sentences, levels), phrases.js (spoken lines),
                   intake.js (setup questions and routing rules), lang.js (app language),
                   sample.js (sample family, child's name, consent record),
                   ui-text*.js (Tamil and English screen text)
  session/         runner.js (practice state machine, UI-agnostic), recover.js (sessions cut short, retries)
  store/           db.js (IndexedDB, progress queries), family.js (family code and token),
                   persist.js (persistent storage request)
  screens/         Onboarding + Intake (first-run setup, consent, questions), Home, AddWord, Practice,
                   Summary, Progress + progress-lib.js + next-lib.js, Settings, LangToggle,
                   Therapist + therapist/ (PIN, families, session detail, Trend, Word list, charts),
                   DesktopPanel (laptop layout)
  route.js         route ↔ URL hash, for the Back button and reloads
  App.jsx, main.jsx, api.js, styles.css, desktop.css
public/audio/      pre-recorded Tamil voice prompts (MP3); en/ holds the English ones
public/sample/     sample family recordings (synthetic voice, see NOTICE.md)
scripts/           calibrate.mjs (scoring constants), gen_tts.py + make-audio.mjs (voice prompts),
                   make-sample.mjs (sample family recordings)
test/              engine, voice, runner, server, words, sample, progress, intake, lang, route,
                   recover, next and persist tests
docs/              ARCHITECTURE.md, demo-script.md, pitch-deck.html, pitch-deck.pdf, img/ (screenshots)
```

## Tests

```
npm install
npm test
```

Unit tests (252) use Node's built-in test runner. They cover the scoring engine, command matching and WAV encoding, the practice state machine with fake audio, the server API (family tokens, consent deletion, score and WAV validation, the PIN lockout, the word-list endpoints), the practice content and levels, the sample family, child's name and consent record, the setup questions and their routing rules, the progress and trend calculations, the app language (which text is large, which prompts play, which language is heard), the URL routes, recovering a session cut short, and the Practise next card.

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

To regenerate the voice prompts (optional; the MP3s are committed): install `edge-tts` with `pip install edge-tts`, then run `node scripts/make-audio.mjs` for Tamil and `node scripts/make-audio.mjs --lang en` for English (`public/audio/en/`).

## Limitations

- **Not clinically validated.** This prototype has not been used with children. The scores are a practice aid and do not diagnose anything. The scoring check in our pilot plan (agreement with a therapist on real recordings) has not been run yet.
- **Calibrated on synthetic speech only.** The scoring constants were fitted on Tamil text-to-speech voices, with pitch-raised voices standing in for children. No real child's recording has been scored yet.
- **Near-miss errors.** MFCC + DTW compares a small child's voice with an adult's. It can praise a wrong sound or miss a right one, especially for sounds that differ by a single consonant: near-miss forms score 50+ in 51% of calibration attempts.
- **The setup questions are a screening, not validated.** They are ported from the team's intake questionnaire, and the red flags follow the CDC's "act early" signs (lost skills, late words or phrases, not responding to sounds). A clinician still has to review the rules, and a native speaker the Tamil wording. The app never diagnoses.
- **Pitch check.** The "parent talking over the child" check compares median pitch. It can be fooled by a high-pitched adult or a low-pitched child, which is why it can be switched off.
- **Speech recognition depends on the browser.** Commands and transcripts need Chrome, an internet connection, and the browser vendor's speech service. Without them the app falls back to buttons, and notes are recorded without a transcript.
- **Therapist access is a single shared PIN.** There are no therapist accounts and no linking of families to a specific therapist.
- **No offline install.** There is no service worker, so the app cannot be installed and opened without a network. Once the page has loaded, practice and scoring run on the phone, and unsent sessions wait and are retried.
- **Consent is recorded on the device only.** The server does not hold a copy of the consent record, and clearing site data removes it. A pilot also needs a written consent form and an ethics review with the partner clinic.
- **One device per family.** Words, history and the family token live in that browser. Clearing site data removes them, and a new phone starts as a new family.
- **Tamil and English** prompts only. The scoring itself works in any language, because it compares the child's try with the parent's own recording.

## Credits

- Tamil and English voice prompts (`public/audio/`, `public/audio/en/`), the sample family's recordings (`public/sample/`) and the end-to-end test audio (`e2e/fixtures/`) were generated with Microsoft Edge neural text-to-speech through the open-source [edge-tts](https://github.com/rany2/edge-tts) tool. They are not covered by the MIT licence; see `public/audio/NOTICE.md` and `public/sample/NOTICE.md`. We plan to replace the prompts with recordings by a Tamil-speaking team member.
- Built with React, Vite, Express and Node.js.
- Statistics in the pitch deck: Indian Speech and Hearing Association (2015 estimate, via Mohan, Anjum and Rao 2017), Rehabilitation Council of India (2022, via Ramkumar et al.), Sidhu, Malhi and Jerath (2013), and Census of India 2011.

## License

MIT.

# Vernacura

Speech practice at home, in Tamil and English, run by a family member and followed by a speech therapist. A Flutter app for Android (it also runs in Chrome).

## Watch: Vernacura in 90 seconds

[![Vernacura launch video: speech practice at home in the parent's own cloned voice](docs/media/vernacura-launch.jpg)](docs/media/vernacura-launch.mp4)

Click the picture to play the video ([`docs/media/vernacura-launch.mp4`](docs/media/vernacura-launch.mp4), 1080p, 90 s). It covers the problem, voice navigation in Tamil, and new words and praise in the parent's own cloned voice. The phone screens in it are recreations of the app; the score shown is an example.

Vernacura covers three conditions, and each is scored the way that condition needs:

| Who practises | Compared with | Why |
|---|---|---|
| A child with speech delay | The parent's own recording of the word, sound against sound, on the phone, offline | The child is learning how the word sounds in this family's speech. A speech recogniser cannot judge a three-year-old's half-formed word. |
| An adult with aphasia (after a stroke) | The right word: speech recognition, then a letter-by-letter match on the Tamil text | In aphasia the problem is finding the word, not the sound of it. |
| An adult after oral-cancer surgery | The person's own first attempts at the same item | After tongue or jaw surgery speech will not match a healthy voice; comparing with one only measures the surgery. |

All three run through one practice engine. Each condition is a "pack" that sets the content, the scoring method and the wording, so a new condition is a new pack, not a new app.

Team: Ebin A, Akash Roshan S, Jeswin A H (Code Guardians, St. Xavier's Catholic College of Engineering, Nagercoil).

The voice-first web prototype that came before this app is on the [`web-prototype`](https://github.com/arulebin/vernacura-voice/tree/web-prototype) branch; the `round2-submission` tag marks it as submitted for Round 2 of the Scaler x Wispr hackathon. Its scoring engine and hands-free session rules were ported to this app line for line.

## For reviewers (no Tamil needed)

1. Build and run the app (see [Build and run](#build-and-run)). On the first screen choose **English**. The app then speaks English, shows English first with Tamil underneath, and listens in English (`en_IN`). Settings has the same switch.
2. Sign up as a parent ("My child"), answer the intake questions (or choose **Talk it through (recommended)** and answer by voice), and give consent. Any answers are fine for a test run; "no first words yet" at age 2 or older shows a referral flag.
3. Open **Practice → Family Voice** and tap **Try it with sample voices**: five words (அம்மா, அப்பா, பால், பூ, மீன்) in a synthetic sample voice, so a hands-free session runs at once. Or record any word yourself as the parent, then say it back as the child.
4. Start the hands-free session and say the word back when its picture comes up. Say "next", "again", "correct" or "stop" after the feedback.
5. Tap **Say where to go** on any main tab and say "progress", "family voice" or "train my child".

The child scoring compares sounds, not words, so it works for a word in any language. The parent sees stars by default; **Settings → Show the score after each try** adds the 0 to 100 score under the stars.

## What it does

A speech therapist gives a family words to practise at home. Most families in India see a therapist once a week or less, and in between nobody tells them whether practice is working. Vernacura turns that practice into a short daily session the family runs by voice, scores each try with the method that fits the condition, and shows the therapist what happened between visits.

### Sign-up and consent

- Sign-in uses a mobile number and a password. The welcome and sign-in screens read themselves aloud, and the mobile number can be dictated digit by digit (never the password).
- "Who is this for?" picks the path: my child, myself or someone I care for. For a child the app asks the child's name and age (2 to 18) and uses parent wording throughout ("your child").
- **Parental consent** is asked at sign-up, before anything is recorded (India's Digital Personal Data Protection Act 2023 requires verifiable parental consent before a child's data is processed). **Me → Delete account and data** removes the profile, all practice results and the Family Voice recordings on the phone. Deletion needs a tap; a spoken "yes" never deletes.
- An optional **assisted mode** (Settings → Helper) adds a hand-over step and a note for the therapist, for a helper such as an ASHA worker running the session.

### The intake

About 10 to 15 questions, in Tamil or English, with big picture buttons. The first answer picks a path: child, stroke, mouth or tongue surgery, or another adult cause. Fixed rules (`lib/logic/intake_engine.dart`, `lib/data/intake/intake_questions.dart`) turn the answers into five outputs:

| Output | How | Used for |
|---|---|---|
| Condition pack | The path | Content, scoring method, wording |
| Start level 1 to 3 | Child: the weakest answer wins (no first words yet: level 1). Stroke: points for understanding, naming, repeating and asking for needs (0 to 10). Surgery: points for being understood by family and on the phone; never level 3 if most of the tongue was removed | Today's plan and practice order. The therapist can change it |
| Focus areas (top 3) | From single answers, for example slurred speech: clear speech first | Which exercises the plan recommends |
| Red flags | Stroke symptoms now: emergency. Under 6 weeks after surgery: ask the surgeon. Swallowing trouble. Age 2+ with no words: see a speech therapist | Emergency and doctor-first flags keep practice closed until the person confirms their care team said yes; referral flags are shown as advice |
| Therapist summary | Plain sentences from the answers | The therapist's patient page |

After a stroke, the intake separates word-finding trouble (aphasia pack) from slurred speech (clear-speech focus). The results show on Today, on Me and to the therapist.

**Talk it through (spoken intake).** Instead of tapping, the parent can just talk, in Tamil or English (`lib/logic/intake_conversation.dart`, `lib/ui/intake/intake_conversation_page.dart`). The online helper reflects back what it understood ("did I get that right?"), asks only what is still missing, and fills in the same questionnaire. Voice, big buttons or typing all work, with "say it again" and "slower". The helper only proposes answers: the app accepts one only if it is a real option of a question being asked now, unclear answers are confirmed with buttons, and the same fixed rules decide the pack, level, focus and red flags. If a warning sign is confirmed the conversation stops and the app shows its own fixed safety message, never model text. If the helper fails, times out or answers something unusable, the intake continues as tap questions with the answers kept. A spoken "yes" to the helper's read-back confirms every answer it read back.

### Family Voice

The parent records the practice words on the phone: two takes per word, played back with "Does it sound right?" before anything is saved (`lib/logic/family_voice_store.dart`, `lib/ui/practice/family_voice_page.dart`). These recordings are the reference the child is scored against, so the target is the family's own pronunciation and dialect. Any word can be re-recorded at any time.

- **Sample voices:** five words in a synthetic voice, labelled "மாதிரி குரல் / Sample voice", so a session can start before the parent records anything. A parent's own recording always replaces the sample. See `assets/sample_voice/NOTICE.md`.
- **Tries marked correct become references:** when the parent says "correct", that try is kept as an extra reference for the word (the newest 3), so the word's model grows from real practice.
- **How we talk at home ("Speaks like the family"):** the parent gives 2 to 5 phrases they actually say to the child, an optional pet name and place. The online helper rewrites every line the child hears in that family's Tamil (`lib/logic/family_style.dart`, `lib/ui/practice/family_style_card.dart`). The pet name never leaves the phone: the helper writes `{name}` and the phone fills it in. Every rewritten line is checked (Tamil script, at most 60 characters); with no custom lines, each line is the app's usual one.
- **Make more words in my voice:** when the local voice server answers (see [Voice cloning](#voice-cloning-local-demo)), the page offers to make words the parent has not recorded, in the parent's own voice. The parent hears each one and decides whether to keep it; kept words are labelled "made from your voice".

### Hands-free practice for children

One tap starts the session; after that the word plays, the mic opens by itself, the child's try is scored on the phone, the feedback is spoken, and the parent steers by voice. No reading is needed, so a grandparent can run it once the words are recorded. The rules are in `lib/logic/hands_free_rules.dart`.

| Score | What the child hears | Next |
|---|---|---|
| 75 or more | "Great", 3 stars | Next word |
| 50 to 74 | "Better" or "Good" (2 stars if better than this word's earlier best) | Try again |
| Under 50 | "Listen" | Try 2: the word played slowed down. Try 3: the first sound, then the word |
| Last try under 75 | "You tried well" | Next word |

- 3 tries per word; "again" can add tries, up to 5.
- **Silence:** the word plays again without using a try; 2 silences move on to the next word.
- **A cough or crying** (shorter than 0.15 s of speech, or more than 3× the parent's recording, at least 0.5 s): the word is skipped; a second one ends the session warmly.
- **Parent says "correct":** scored 100 (not counted as the word's best), saved as an extra reference, with 5 s to undo.
- After feedback the parent has 4 s to say a command. The mic opens 0.3 s after the model word ends.
- **Noise check before every try:** 1 s of the room is measured. Above −35 dBFS: "It's a bit noisy, let's wait", recheck every 5 s, pause after 3. **"We are in a noisy place"** (Settings, or the switch on the noisy tip) keeps practice going in a hall or a busy home and only shows a tip.
- **First-sound hint in the parent's own voice:** try 3 plays the first 300 ms of the parent's recording, a pause, then the whole word.
- **A grown-up talking over the child:** a try in an adult pitch, or the parent's own voice, is not scored and does not use a try ("let the little one say it"). This check can be switched off in Settings.
- The result stays on screen 2.5 s. Words without a recording are skipped in hands-free, so the screen never switches modes. The mic bar is fixed at the bottom of the screen.
- **Records and stars:** an attempt counts as correct at 70 or more; the session summary gives one star per word whose best try was 70+. Labels: 85+ Excellent, 70+ Good, 45+ Getting there, below 45 Keep practising. The child only ever sees stars.

### Corrections: where it went wrong

After a hard try, the parent sees roughly where in the word the try sounded different (`lib/logic/scoring/mismatch.dart`, `lib/logic/tamil_syllables.dart`, `lib/ui/practice/mismatch_hint_card.dart`):

- The scorer has already lined the child's try up with the parent's recording (the DTW path). Each stretch of the parent's word gets a local distance, smoothed over about 70 ms. The stretch that matches worst, if it is at least 1.4× worse than the rest of the word, becomes "the start", "the middle" or "the end of the word", mapped to the Tamil syllable there: "The end of the word ("…ழம்") sounded different".
- A fixed tip for that sound, written by us and marked for therapist review (`lib/data/learning/sound_tips.dart`).
- A button to hear that part slowly: the parent's recording at 0.7× speed.

This says where to listen, not which phoneme was wrong: MFCC distances also rise at noise, breaths and quick transitions, which is why a stretch is only reported when it stands out clearly.

**Sounds to work on** (Progress tab, `lib/logic/sound_profile.dart`): a sound that keeps coming up (3 flags across 2 or more words in 21 days, or one flag and 3 low-scoring words) is listed with its tip and a **Practise ழ** button that starts a session of words with that sound (`lib/logic/sound_practice.dart`). If the family has recorded too few words with that sound, the online helper suggests simple ones (for example பழம், குழந்தை, தோழி) for the parent to record (`lib/logic/word_suggestions.dart`); suggestions are checked before they are shown.

### Aphasia practice

Exercises for adults after a stroke, in Tamil and English (`lib/data/learning/aphasia_content.dart`, `lib/data/learning/packs/aphasia_pack.dart`): everyday phrases said along, finish the sentence, repeat, name the picture with hints, listen and point, everyday needs, clear speech, and **Copy the voice**, which is hands-free like the children's flow and uses the family's recordings.

- The phone's speech recognition writes down what was said. It is compared letter by letter with the target word (and any accepted alternatives): a 0 to 100 similarity on Tamil letters (`lib/logic/speech_service.dart`).
- **Cue penalties:** naming with hints lowers the credit the way therapists score cued answers: **0 / 5 / 10 / 20 points** off for no hint, a meaning hint, the first sound, the full word. Hints used are logged per attempt.
- Below 85, the letters that were off are listed as "tricky" for the therapist.

### Oral-cancer practice

A daily mixed session of about 10 minutes built for the day, plus a monthly clarity check (`lib/data/learning/oral/`, `lib/logic/baseline_scoring.dart`). The pack shows a safety line first and stays closed until the person confirms their care team said they may start.

- Each attempt's score: the server's character error rate (1 − CER) when the optional server is set up, else the server's score, else the phone's text match. Each source keeps its own starting point.
- **The first 3 attempts** at an item are the starting point; no score is shown for them.
- "Now" is the median of the latest 3 attempts.
- **5+ points above the start: "Clearer than when you started". 10+ points below: "Harder today, rest and try later". In between: "About the same".** Getting worse needs a bigger change than getting better, so one off day reads as normal.
- The patient sees only these kind messages; the therapist sees the numbers.
- Monthly clarity check: fixed order, no hints; an item counts as understood when the error rate is 0.25 or less.

### Voice navigation

A **Say where to go** button on every main patient tab (`lib/logic/voice_navigation.dart`, `lib/logic/voice_intent.dart`, `lib/ui/home/voice_nav_button.dart`):

- The five tabs (Today, Practice, Progress, Care team, Me), "train my child" / "குழந்தைக்கு பயிற்சி குடு" (their exercises), "ழ practice பண்ணணும்" (a session of words with ழ), "family voice", the video call screen, a voice note, settings, "read this screen", and "என்ன சொல்லலாம்" (a "What can I say?" sheet).
- **Free sentences:** keywords in Tamil, English and Tanglish are matched first; if none fits, the sentence goes to the online helper, which picks one of the allowed destinations or none. "டாக்டர் கிட்ட பேசணும்" opens the therapist call screen.
- **Confirmations by voice:** every yes/no question takes ஆமா / சரி or இல்ல / வேண்டாம் (`lib/ui/design/ask_yes_no.dart`), and the voice note asks "Send?" by voice.
- **What voice never does:** voice alone never sends, deletes, calls or pays. Navigation only opens a screen or speaks; destructive confirmations need a tap for yes.

### After the session

- **Summary for the therapist:** one tap at the end of a session makes 3 lines in English for the therapist and 3 in Tamil for the parent (`lib/logic/session_summary.dart`, `lib/ui/practice/therapist_summary_card.dart`). Answers containing diagnosis words are rejected; the parent edits the lines, then saves. The therapist sees it on the patient page.
- **Voice notes:** the parent records a note of up to a minute about how it went; the therapist replies by voice, and a banner on the parent's home screen plays the reply (`lib/ui/practice/voice_note_card.dart`, `lib/ui/therapist/voice_notes_section.dart`).
- **Progress:** practice days, exercise results over time and sounds to work on.

### The therapist side

The therapist signs in on a separate login and gets a share code. A family enters that code on the **Care team** page to link; unlinking removes the therapist's access.

- **Dashboard** (`lib/ui/therapist/therapist_dashboard_page.dart`): the caseload, the share code, upcoming sessions (confirm, decline, mark done).
- **Patient page** (`lib/ui/therapist/patient_detail_page.dart`): the intake summary, recent attempts ("what the app heard, newest first"), progress (median change for the oral pack, the clarity check), session summaries, voice notes and replies.
- **Practice plan:** the therapist can set the pack and level 1 to 3, or "Follow the intake", and leave a note that shows on the patient's home screen.
- **Bookings** and **video calls** on Jitsi Meet: one private room per therapist and family, named `vernacura-` plus 128 random bits, created on first use and deleted on unlinking (`lib/logic/video_room.dart`, [docs/video-calls.md](docs/video-calls.md)).

### Comfort settings

Text size, speaking speed (slow, relaxed, normal), how long a pause ends an answer, read instructions aloud, high contrast and reduce motion (`lib/logic/comfort_settings.dart`).

## How scoring works

### Child: sound against sound

All in Dart on the phone, in a background isolate, offline (`lib/logic/scoring/`: `dsp.dart`, `mfcc.dart`, `dtw.dart`, `score.dart`, `on_device_scorer.dart`). No model and no network.

1. Both recordings become 16 kHz mono audio and are trimmed of leading and trailing silence. Speech must last 60 ms before it counts, which filters clicks and bangs (`lib/logic/utterance_detector.dart`).
2. Each is turned into MFCC sound features, normalised per recording, so a quiet child and a loud parent are compared on the shape of the sound.
3. **Six vocal-tract sizes:** a child's shorter vocal tract puts every resonance higher, so the child's try is also analysed with its frequency axis compressed (1.0× to 1.5×) and the closest match counts.
4. **Dynamic time warping** lines each version up with each of the parent's takes (and the references kept from "correct" tries), so a slow or fast child is not penalised for speed. The smallest distance wins.
5. **Distance to score:** 2.09 or less = 100, 3.0 or more = 0, a straight line in between.
6. **Compared with the parent's other words too:** with 8 or more other recorded words, the score says how much closer the try is to the target than to those words, so saying "அப்பா" on the "அம்மா" card scores low even in the same voice. A child's voice, the microphone and the room push all distances up together, and this margin cancels them out. With fewer words the plain distance is used.

| Check | Rule |
|---|---|
| Too short | Under 0.15 s of speech: a click or cough, not scored |
| Too long | Over 3× the parent's recording (at least 0.5 s): crying or chatter, not scored |
| Unsure | Within 8 points of 50 (42 to 58): no corrective cue |
| Parent's own voice | No warp needed and distance under 1.74: "Let the little one say it", not scored |

Fallbacks: a word with no reference recording uses the phone's speech recognition; if scoring a recording fails, the app says so and switches to on-phone listening; attempts with no usable score are skipped, never counted as zero.

The constants were tuned on computer-generated Tamil speech in the web prototype, not on children yet (see [Limitations](#limitations)).

### Aphasia and oral cancer

See [Aphasia practice](#aphasia-practice) and [Oral-cancer practice](#oral-cancer-practice) above: speech recognition and a Tamil letter match with cue penalties, and comparison with the person's own median starting point with the +5 / −10 rule.

## Voice commands

During hands-free practice, in the 4 seconds after feedback:

| Command | Tamil | English | What it does |
|---|---|---|---|
| Next | அடுத்து, அடுத்தது | next | Moves to the next word |
| Again | மறுபடி, மறுபடியும், திரும்ப | again, repeat | Plays the word again |
| Correct | கரெக்ட் | correct | Parent override: scores 100 and keeps the try as a reference |
| Stop | நிறுத்து, போதும், இன்னைக்கு போதும் | stop, pause, enough | Ends or pauses the session |
| Yes / No (confirmations) | ஆமா, சரி / இல்ல, வேண்டாம் | yes, ok / no | Answers the app's yes/no questions |

Longer free sentences ("அந்த வார்த்தையை இன்னும் ஒரு வாட்டி சொல்லிக் காட்டுங்க") go to the online helper, which picks one of the allowed commands or none, in about 2 seconds. "Correct" is keyword-only and never left to a model: it permanently keeps a recording, so we chose a word parents do not say as casual praise. The word lists are in `lib/logic/voice_commands.dart`. Every command also has an on-screen button.

## AI use and safety

**Where a model is used.** Claude (Anthropic API, model `claude-opus-5-5`) does the language work: the spoken intake conversation, rewriting the child's lines in the family's Tamil, the 3-line therapist summary, understanding free-form commands and navigation, and suggesting simple practice words for a hard sound. The client is plain HTTP to the Messages API in `lib/logic/claude_client.dart` (no SDK), with a 25 s timeout.

**Where it is not.** No model scores a child: speech models are trained on adults and cannot judge a toddler's half-formed word, so the child's score comes from our own sound comparison on the phone. The phone's own speech recognition turns speech into text.

**Rules around every call:**

- **Text only.** Claude never receives audio. No names or phone numbers are sent: the child is "your child", and the pet name is filled in on the phone after the reply.
- **Every answer is checked** before it is used: intake answers must be real options of questions being asked now; rewritten lines must be Tamil script and short; summaries are rejected if they contain diagnosis words; commands and destinations must be one of the allowed ones. Anything else is discarded.
- **Fixed rules decide anything clinical.** The pack, the level, the focus areas and the red flags come from the tested intake rules; safety messages are fixed text, never model text.
- **Tap fallbacks.** No key, no internet, a timeout, an HTTP error, a refusal or an unusable answer all fall back: the intake continues as tap questions with the answers kept, the usual spoken lines are used, keyword commands still work, and the summary button says it needs the online helper. Children's practice and scoring never need it.

For this build the API key is compiled into the app from `secrets.json` (see below). A real deployment should route these calls through a server so no key is on the phone.

## Voice cloning (local demo)

New practice words in the parent's own voice, made by an open-source Tamil voice model (IndicF5 by AI4Bharat) on a laptop GPU from the parent's own recordings. The server scripts and setup are in [`tools/voiceclone/`](tools/voiceclone/README.md).

- The app's Family Voice page shows **"Make more words in my voice"** only when the server answers at `VOICE_CLONE_URL` (default `http://127.0.0.1:8765`; client `lib/logic/voice_clone_client.dart`, card `lib/ui/practice/voice_clone_card.dart`).
- It needs at least 3 words in the parent's own voice, sends up to 5 of them with their text, and makes up to 10 words one by one, about 15 s each.
- Checked with our own scorer: a cloned "அம்மா" scored 100 against the speaker's real "அம்மா" and 0 to 39 against other words.
- **Consent:** only the parent's own voice, for their own child's practice; the parent approves every word; made words are labelled.

## Privacy

- **Consent first.** Nothing is recorded before the parent's consent at sign-up. **Me → Delete account and data** deletes the profile, all practice results and the Family Voice recordings on the phone (tap to confirm).
- **Recordings stay on the phone.** Family Voice recordings and children's practice audio are stored on the device and scored there. The therapist does not hear the parent's reference recordings.
- **What goes to Firebase:** the profile, intake answers, attempts and scores, session summaries the parent saved, voice notes the parent chose to send (at most about 800 KB and a minute each), bookings and the plan. Access is limited by `firestore.rules`: a person reads and writes their own data; a therapist reads a patient's data only while that patient is linked to the therapist's code, and may set only the plan, the note and the video room.
- **What goes to Claude:** text only, without names or phone numbers (see [AI use and safety](#ai-use-and-safety)).
- **Speech recognition** uses the phone's own service (on Android, Google's); for Tamil this usually needs the internet.
- **Video calls** go through the Jitsi server set in `JITSI_SERVER_URL`; room names carry no personal data. See [docs/video-calls.md](docs/video-calls.md) for the server choice and self-hosting.
- The sample voices are synthetic text-to-speech, not a real person's voice.

## Architecture

```
Flutter app (Android, web)
  UI (lib/ui)            go_router screens, accessible design system
  Logic (lib/logic)      practice engine, hands-free rules, intake rules,
                         voice commands and navigation, condition packs
    scoring/             MFCC + vocal-tract warps + DTW, in a background isolate, offline
    claude_client.dart   online helper over HTTPS (text only, answers validated, optional)
  Data (lib/data)        content packs (kids, aphasia, oral cancer), intake questions,
                         Firestore services, models
        |                         |                          |
  Firebase Auth +          Jitsi Meet                 Optional servers
  Cloud Firestore          (video calls)              API_BASE_URL: adult scoring (CER)
  (firestore.rules)                                   VOICE_CLONE_URL: local voice server
```

- The phone's speech-to-text and text-to-speech (`speech_to_text`, `flutter_tts`) do recognition and the spoken prompts. The app warns when the Tamil voice or Tamil recognition is missing and opens the voice installer.
- Attempts made offline are saved and synced by Firestore when the network is back.

## Project layout

```
lib/
  main.dart                      Firebase init (USE_FIREBASE_EMULATOR for e2e), router
  data/
    intake/                      condition.dart, intake_questions.dart, intake_record.dart
    learning/                    kids_words, aphasia_content, sound_tips, practice_catalog,
                                 letter/question/sentence data, child_profile
      packs/                     condition_pack + kids, aphasia, oral_cancer packs
      oral/                      oral-cancer content pack (see its README.md)
    database_service/            users, bookings, voice messages (Firestore)
    models/                      user, therapist, booking, practice and oral records, voice message
    vernacura_api_service.dart   optional scoring server (API_BASE_URL)
  logic/
    scoring/                     dsp, mfcc, dtw, score, mismatch, wav, on_device_scorer
    hands_free_rules.dart        what happens after each try
    intake_engine.dart           fixed intake rules
    intake_conversation.dart     spoken intake (helper prompts and answer checks)
    baseline_scoring.dart        oral-cancer scoring against the person's start
    self_baseline_feedback.dart  the kind progress messages
    claude_client.dart           online helper client
    family_style.dart            "speaks like the family"
    session_summary.dart         3-line therapist summary
    voice_commands.dart, voice_intent.dart, voice_navigation.dart, command_listener.dart
    sound_profile.dart, sound_practice.dart, word_suggestions.dart, mismatch_hint.dart,
    tamil_syllables.dart, spoken_digits.dart
    family_voice_store.dart, utterance_detector.dart, utterance_recorder.dart,
    speech_service.dart, video_room.dart, comfort_settings.dart, language_service.dart
  ui/
    auth/  home/  intake/  practice/  progress/  care/  profile/  therapist/
    video_call/  voice/  design/
assets/                          images, icon, sample_voice/ (synthetic, see NOTICE.md)
test/                            unit and widget tests
integration_test/app_test.dart   end-to-end test on a device against the Firebase emulators
tools/voiceclone/                local voice server (IndicF5), see its README
tool/                            icon and image helper scripts
docs/video-calls.md              Jitsi setup
firestore.rules, firebase.json   Firestore access rules, hosting and emulator config
```

## Build and run

Needs the Flutter SDK (Dart 3.12 or newer) and, for Android, the Android SDK. The app's minimum Android version is 8.0 (API 26), required by the Jitsi SDK.

```
flutter pub get
```

**The online helper key.** The Claude features need an Anthropic API key at build time. Create your own `secrets.json` in the project root, never commit it (it is in `.gitignore`):

```
{ "ANTHROPIC_API_KEY": "your-key-here" }
```

Without it the app still runs; every helper feature uses its tap fallback.

**Android (phone or emulator):**

```
flutter run --dart-define-from-file=secrets.json
flutter build apk --release --dart-define-from-file=secrets.json
```

The APK is written to `build/app/outputs/flutter-apk/app-release.apk`.

**Web, in Chrome:**

```
flutter run -d chrome --web-port 5000 --dart-define-from-file=secrets.json
```

Chrome asks for the microphone. Tamil speech recognition in Chrome uses the browser's speech service. The web build can be deployed with `flutter build web` and `firebase deploy --only hosting`.

**Optional settings** (all `--dart-define`):

| Name | Default | What it is |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Online helper key (put it in `secrets.json`) |
| `JITSI_SERVER_URL` | `https://meet.ffmuc.net` (a public Jitsi server, for the demo) | Video call server; see `docs/video-calls.md` |
| `API_BASE_URL` | none | Optional server for adult scoring (character error rate) |
| `VOICE_CLONE_URL` | `http://127.0.0.1:8765` | Local voice server for Family Voice |
| `USE_FIREBASE_EMULATOR` | false | Use the local Firebase emulators (end-to-end tests) |

### Firebase setup

The repository is configured for our Firebase project (`lib/firebase_options.dart`, `android/app/google-services.json`). To use your own:

1. Create a Firebase project and enable **Authentication → Email/Password** (the app turns the mobile number into an account name internally) and **Cloud Firestore**.
2. Run `flutterfire configure` to regenerate `lib/firebase_options.dart` and `android/app/google-services.json`.
3. Review and deploy the rules: `firebase deploy --only firestore:rules` (they are not deployed automatically).
4. Therapist accounts are created on the therapist sign-up screen; each gets a share code for families.

## Tests

```
flutter test
```

About 450 unit and widget tests: the scoring engine (MFCC, DTW, the cohort margin, the first-sound cut, where a try went wrong), the hands-free rules, voice commands, free-sentence intents and navigation, spoken yes/no, the intake rules and the spoken intake's answer checks, the Claude client and its fallbacks, family-style lines, session summaries, word suggestions, the sound profile, Tamil syllables, spoken digits, each condition pack, the baseline scoring, Family Voice storage, video-room naming and voice notes.

End-to-end test on a phone, against the local Firebase emulators (never live data):

```
firebase emulators:start --only auth,firestore --project vernacura
adb reverse tcp:9099 tcp:9099 && adb reverse tcp:8080 tcp:8080
flutter drive --driver=test_driver/integration_test.dart \
  --target=integration_test/app_test.dart \
  --dart-define=USE_FIREBASE_EMULATOR=true
```

It signs up the child, stroke and mouth-surgery paths, runs the intake and practice with a fake microphone, and checks the therapist link and the video call screen.

## Limitations

- **Not clinically validated.** The app has not been used with children or patients yet. Scores are a practice aid and never a diagnosis. Measuring agreement between the app's score and a therapist's judgement is the first step of a pilot.
- **Child scoring was tuned on synthetic speech.** The constants come from computer-generated Tamil voices with pitch-raised voices standing in for children. Near-miss forms (one consonant different) are often scored as right.
- **Corrections are approximate.** They say roughly where in the word the try differed, not which sound was wrong. The sound tips still need a therapist's review.
- **Adult packs need the internet** for Tamil speech recognition today. Children's practice works offline.
- **The online helper needs the internet and an API key**, and the key is in the app for this build. A production build needs a server in between.
- **The intake rules and the Tamil wording** need review by a clinician and a native speaker before real use.
- **The pitch check** can be fooled by a high-pitched adult or a low-pitched child; it can be switched off.
- **Family Voice recordings live on one phone.** A new phone starts without them, and the therapist does not hear them.
- **Voice cloning is a laptop demo,** not part of the phone app, and needs an NVIDIA GPU.
- **Tamil and English only** for prompts and content. The child scoring itself works in any language.
- **No connection to hospital record systems.** It runs alongside the therapist's own practice.

## Roadmap

- A pilot with a clinic: calibrate the child scorer on real children's recordings with therapists, and measure agreement.
- Tamil speech recognition on the phone with open Indian-language models (for example IndicConformer), so adult packs work offline.
- New words in the parent's voice in the app itself, through our own server, with the same consent and approval rules.
- Route all online-helper calls through our own server, so no key is on the phone.
- Optional sharing of selected recordings with the therapist.
- More packs: apraxia and stuttering.

## Credits

- Sample voices (`assets/sample_voice/`) were generated with Microsoft Edge neural text-to-speech through [edge-tts](https://github.com/rany2/edge-tts); they are not covered by the MIT licence (see `assets/sample_voice/NOTICE.md`).
- Voice cloning demo: [IndicF5](https://github.com/AI4Bharat/IndicF5) by AI4Bharat (MIT).
- Video calls: [Jitsi Meet](https://jitsi.org/) (Apache-2.0).
- Built with Flutter, Firebase and the Anthropic API.

## License

MIT

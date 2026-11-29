# Demo video script (2:54)

This is the shot list for the Round 2 demo video, as it was filmed on the current build. The rules ask for 3:00 or less. The cut runs 2:54.

The video is made by two scripts. Nobody holds a phone or a microphone.

```
npm run build
node e2e/demo-capture.mjs             # films the real app in Chrome, about 6 minutes
node scripts/compose-demo.mjs --draft # quick render to review
node scripts/compose-demo.mjs         # final render, subtitles, chapters, thumbnail
```

`demo-capture.mjs` runs the app with its own Node server, exactly what `docker compose up` starts. It swaps only the microphone: a scripted stream plays short clips made with text to speech. Everything else is the real app. The screen is filmed at 1440 by 900, so the laptop layout shows: the explainer panel on the left and the app in a phone frame on the right.

`compose-demo.mjs` rebuilds the soundtrack from the exact audio the app played, adds an English voice over in the gaps, and lays it out at 1920 by 1080. The recording sits at the top left at full size. Every spoken line gets a caption in the band under it: who is speaking and the English, then a transliteration, then the Tamil. Taps and typing show as a dark chip at the lower left of the recording. The right column holds the shot label, the narration as text, and notes.

## Ground rules

- **Honest voices.** Every voice is synthetic. The parent is a Tamil text to speech voice (an English one says "apple" in shot 9). The child is a different voice with its pitch raised. The therapist is a third voice. The narrator is English text to speech. A line on screen says so for the whole video.
- **Default settings.** The parent voice check stays on. The child clips are pitch raised, so the app scores them as a child. "Show numbers" stays off, so the parent sees stars.
- **No speech recognition.** Spoken commands, spoken answers and dictation need Chrome's online speech service, and the filming browser runs without it. So the parent taps the command buttons, types the child's name, and taps the consent and the intake answers. A note on screen says so.
- **Labelled edits.** Narration only plays in silence. If a silence is too short, the frame holds and says "paused for narration". Silent waits of 1.2 s or more play at 2× (the TV recheck at 4×), each labelled "sped up". Every cut is labelled with its length: the consent thank-you and the intake's spoken intro, intake questions 3 to 5, the spoken practice intro, the second half of "better than before! say it once more", the rest of "super!" for the ball, the note's quiet end and the rest of its playback, the wait before the therapist screen, opening the latest session, the rest of the reply at home (it was heard in full a few seconds earlier), and the second take of "apple".
- **History made the same way.** Before filming, the script records மீன் (fish) and பந்து (ball) by voice and runs two short practice sessions, so the trend views have something to show. The filmed run then starts on the language screen with the same family (only the first-run answers are forgotten).

## Shot list

### 1. The problem (0:00 to 0:06)

Title card: Vernacura voice, Tamil speech practice at home in the parent's own voice, the team, and the problem in one line.

> Narration: "Between therapy visits, nobody tells a parent if their child is getting closer."

### 2. First run (0:06 to 0:37)

- The language screen, தமிழ் or English. The parent taps தமிழ்.
- The welcome screen starts speaking ("Welcome! Practise your child's words at home, in your own voice…") and the parent taps Next.
- The app asks for the child's name. The parent types கவின் (Kavin) while it asks, and taps age 4.
- The consent screen speaks: "The app records the words you and your child say. It sends them to the therapist only when you say yes." The parent taps ✓ சரி.
- Cut: the thank-you and the intake's spoken intro.
- The intake questions, one per screen, each spoken and answered by a tap as soon as it shows: first words before 1½ years; two words together "sometimes"; (cut: follows a small request "yes", family understands and others about half, turns to their name "yes"); no lost words. The age came from the name step, so there are six questions.
- The result: "நன்றி!" with the suggested start, "first words", and no doctor or hearing flag. Other answers lead to "please see a doctor first" or "get a hearing test" (a note says so). Okay, continue.
- The last setup screen repeats the suggested start. The parent picks "Record our own words".

> Narration: "A short screening suggests where to start."

### 3. Add a word (0:37 to 0:54)

The parent taps பால் (milk). "இப்போ சொல்லுங்க", beep, take one; "இன்னொரு தடவ சொல்லுங்க", beep, take two. The app plays take one back and asks "சரியா இருக்கா?" (does it sound right?). The parent taps ✓.

> Narration: "Their own voice is the target, so their dialect is right."

### 4. Practice (0:54 to 1:25)

Back home, one tap on Start. Cut: the spoken intro (7 s).

- Milk: the room check, the parent's recording plays, the child says பால், and the app says "சூப்பர்! நல்லா சொல்லிட்ட!" with three stars. The parent taps அடுத்தது (next).
- Fish: the child says "oon" instead of "meen". The app says "கேளு" (listen) at once, with one star, then plays the word slower (0.8×). The child tries "mee". The app says "முன்னவிட நல்லா சொன்ன!" (better than before) with two stars; the rest of the line is cut. The parent taps கரெக்ட் (correct): three stars, "super", and the "Marked correct · Undo" bar stays up for 5 s.

> Narration: "Scored on the phone, in stars." and "A wrong sound: listen, then the word, slower."

### 5. Noise (1:25 to 1:42)

Ball. Synthetic TV noise plays into the microphone during the room check. The app says "சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?" (it's noisy, can we turn the TV down?), waits and checks again (sped up 4×), then plays the word. The child says பந்து: "சூப்பர்!" and three stars (the rest of the line is cut). The parent taps Next and the session ends: "இன்னைக்கு பயிற்சி முடிஞ்சது!"

> Narration: "The TV is on, so the app asks for quiet."

### 6. Note and send (1:42 to 2:04)

The summary shows each word as stars and a word (சூப்பர், இன்னும் பழகணும்), not numbers, with "✓ you" on the word the parent marked correct. The app asks how today went and records the parent's note with a Recording timer: "இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது." (Today he said milk well. Fish was a bit hard.) It stops after a quiet pause (the quiet end is cut). The app asks "தெரபிஸ்டுக்கு அனுப்பட்டுமா?"; the parent taps "Play it back" (the first seconds play, the rest is cut), then "Yes, send". Sent.

> Narration: "Stars for the parent too, and a voice note."

No transcript here, because dictation needs Chrome's online speech service. The audio note is attached and sent.

### 7. Therapist (2:04 to 2:23)

PIN 1234 (typing sped up), the family list, then the Trend view: best score per word, session by session, across the three sessions, with the "parent marked correct" mark on fish. The Word list tab: the therapist searches "meen" and ticks மீன், searches "poo" and ticks பூ, and saves: "Saved ✓". Cut: opening the latest session. Record voice reply: "நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க." (You're doing well. Practise fish a bit more this week.) Send to family.

> Narration: "The therapist sees the trend, picks words to practise, and replies by voice."

### 8. Back home (2:23 to 2:33)

The reply banner is on the parent's home screen. One tap: the app announces the reply and it plays (cut after a few seconds, labelled); the banner turns to "Heard ✓ · tap to play again". Then Progress: the "Practise next" card first (record பூ, which the therapist suggested; மீன் needs a little more practice), then the practice calendar.

> Narration: "At home: the reply, and what to practise next."

### 9. In English (2:33 to 2:48)

For reviewers who don't speak Tamil. On Home the parent taps EN: the screen switches to English first, with the Tamil underneath. Add words: the grid says "Any language works: record a word in your own language (for example "apple"), then your child says it back. The check compares sounds, not words." The parent taps ஆப்பிள் and records it in English. The app speaks English: "Say it now." Take one: "apple". Cut: the second take. The app plays take one back and asks "Does it sound right?"; Yes, save.

> Narration: "Don't speak Tamil? Use English. Any word works."

### End card (2:48 to 2:54)

Open source · `docker compose up` · No API keys · github.com/arulebin/vernacura-voice · Live: vernacura-voice.onrender.com · Team: Ebin A, Akash Roshan S, Jeswin A H.

> Narration: "A tap can't tell how a child said a word. Only voice can."

## Not filmed

Leaving a session (the in-page "End the practice here?" and the kept partial session), Back through the hash routes, the sample family (its words skip the parent voice check), the therapist's sample-voice and approved-attempt marks (this family has neither), and the intake's doctor and hearing-test results.

## Outputs

- `demo-out/vernacura-demo.mp4`: the video, 1920 by 1080, 30 fps, loudness about −16 LUFS.
- `demo-out/vernacura-demo.srt`: the narration, the English meaning of every caption, and every tap, for upload.
- `demo-out/chapters.txt`: chapter times for the YouTube description.
- `demo-out/thumbnail.jpg`: 1280 by 720.

## Changing it

- Timings, cuts and narration live in `scripts/compose-demo.mjs` (`VO`, `SHOTS`, `NOTES`, `TAPS`, and `plan()`). `node scripts/compose-demo.mjs --plan` prints the total in a second without rendering.
- What happens on screen lives in `e2e/demo-capture.mjs`. After a UI change, film again; the composer reads everything from the new capture.
- Check `demo-out/capture/state.json` after filming. In this take: milk 100; fish 2 ("oon"), then "mee" marked correct by the parent (an override counts as 100 but not as the best, so the summary shows "keep practising" next to "✓ you"); ball 79. Earlier sessions: fish 5 and 54, ball 78 (its try in the first session went unscored).
- If the total goes over 2:55, shorten a narration line first. Each line that does not fit its silence adds a held frame.

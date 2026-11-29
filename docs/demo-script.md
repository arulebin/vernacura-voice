# Demo video script (2:54)

This is the shot list for the Round 2 demo video, as it was filmed. The rules ask for 3:00 or less. The cut runs 2:54.

The video is made by two scripts. Nobody holds a phone or a microphone.

```
npm run build
node e2e/demo-capture.mjs             # films the real app in Chrome, about 6 minutes
node scripts/compose-demo.mjs --draft # quick render to review
node scripts/compose-demo.mjs         # final render, subtitles, chapters, thumbnail
```

`demo-capture.mjs` runs the app with its own Node server, exactly what `docker compose up` starts. It swaps only the microphone: a scripted stream plays short Tamil clips made with text to speech. Everything else is the real app. The screen is filmed at 1440 by 900, so the laptop layout shows: the explainer panel on the left and the app in a phone frame on the right.

`compose-demo.mjs` rebuilds the soundtrack from the exact audio the app played, adds an English voice over in the gaps, and lays it out at 1920 by 1080. The recording sits at the top left at full size. Every spoken line gets a caption in the band under it: who is speaking and the English, then a transliteration, then the Tamil. The right column holds the shot label, the narration as text, and notes.

## Ground rules

- **Honest voices.** Every voice is synthetic. The parent is a Tamil text to speech voice. The child is a different voice with its pitch raised. The therapist is a third voice. The narrator is English text to speech. A line on screen says so for the whole video.
- **Default settings.** The parent voice check stays on. The child clips are pitch raised, so the app scores them as a child. If a child clip sounds too much like the parent, the app answers "let the little one speak" and the scripts would show it.
- **No speech recognition.** Spoken commands and dictation need Chrome's online speech service, and the filming browser runs without it. So the parent taps the command buttons, types the child's name, and taps ✓ for consent. A note on screen says this each time.
- **Labelled edits.** Narration only plays in silence. If a silence is too short, the frame holds and says "paused for narration". Silent waiting may be sped up ("sped up 2×"). Three things are cut, each labelled with its length: the consent thank you line, the spoken intro before practice, and the second half of the reply when it plays at home (it was heard in full a few seconds earlier).
- **History made the same way.** Before filming, the script records மீன் (fish) and பந்து (ball) by voice and runs two short practice sessions, so the trend views have something to show. The filmed run then starts from the first visit screen with the same family.

## Shot list

### 1. The problem (0:00 to 0:06)

Title card: Vernacura voice, Tamil speech practice at home in the parent's own voice, the team, and the problem in one line.

> Narration: "Between therapy visits, nobody tells a parent if their child is getting closer."

### 2. First run (0:06 to 0:29)

- The welcome screen speaks its first two sentences: "Welcome! Practise words with your child at home, in your own voice." Then the parent taps Next.
- The app asks for the child's name. The parent types கவின் (Kavin) and taps age 4.
- The consent screen speaks: "The app records the words you and your child say. It sends them to the therapist only when you say yes." The parent taps ✓ சரி.
- Cut: the thank you line (4 s).
- The parent picks "Record our own words".
- Note: in Chrome the parent can say the name and answer சரி; here the name is typed and ✓ is tapped.

### 3. What to practise (0:29 to 0:34)

The word screen. The parent taps through the three tabs: sounds (அ, ஆ, மா, பா…), little sentences (அம்மா வா…), then words.

> Narration: "Ninety two things to practise: sounds, words and little sentences."

### 4. Add a word (0:34 to 0:50)

The parent taps பால் (milk). Beep, take one, beep, take two. The app plays take one back and asks "சரியா இருக்கா?" (does it sound right?). The parent taps ✓.

> Narration: "Their own voice is the target, so the family's dialect is right."

### 5. Practice (0:50 to 1:03)

Back home, one tap on Start. Cut: the spoken intro (7 s). The milk picture fills the screen, the parent's recording plays, the child says பால், and the app says "சூப்பர்! நல்லா சொல்லிட்ட!" with three stars. The parent taps அடுத்தது (next).

> Narration: "Scored on the phone. The child only sees stars."

### 6. A wrong sound (1:03 to 1:27)

Fish. The child says "oon" instead of "meen". The app says "கேளு" (listen) and shows one star, then plays the word slower (0.8×). The child tries "mee". The app says "முன்னவிட நல்லா சொன்ன!" (better than before) with two stars. The parent taps கரெக்ட் (correct), which marks it right and keeps the try as a new reference.

> Narration: "A wrong sound. The app says listen, and slows the word down."

### 7. Noise (1:27 to 1:49)

Ball. Synthetic TV noise plays into the microphone during the room check. The app says "சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?" (it's noisy, can we turn the TV down?), waits, checks again (part of the wait sped up 3×), then plays the word. The child says பந்து, three stars, and the session ends: "இன்னைக்கு பயிற்சி முடிஞ்சது!"

> Narration: "The TV is on. The app asks for quiet, then checks again."

### 8. Note and send (1:49 to 2:09)

The summary shows each word's best score. The app asks how today went and the parent speaks a note: "இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது." (Today he said milk well. Fish was a bit hard.) The app asks "தெரபிஸ்டுக்கு அனுப்பட்டுமா?" and the parent taps ✓. Sent.

> Narration: "The parent sees each word's score, and speaks a note."

Note: no transcript here, because dictation needs Chrome's online speech service. The audio note is attached and sent.

### 9. Therapist (2:09 to 2:31)

PIN 1234, the family list, then the Trend view: best score per word, session by session, across the three sessions. The Word list tab: the therapist ticks மீன் and பூ and saves. Back to the latest session, Record voice reply: "நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க." (You're doing well. Practise fish a bit more this week.) Send to family.

> Narration: "The therapist sees the family's trend, sets the words to practise, and replies by voice."

### 10. Back home (2:31 to 2:47)

The reply banner is on the parent's home screen. One tap: the app announces the reply and it plays (cut after a few seconds, labelled). Then the Progress screen: the practice calendar, and a card per word with its trend line, the therapist's words first. Last, the word grid: பூ and மீன் now carry the "suggested by your therapist" badge.

> Narration: "Practice days and each word's trend, read from this phone."

### End card (2:47 to 2:54)

Open source · `docker compose up` · No API keys · github.com/arulebin/vernacura-voice · Live: vernacura-voice.onrender.com · Team: Ebin A, Akash Roshan S, Jeswin A H.

> Narration: "A tap can't tell how a child said a word. Only voice can."

## Outputs

- `demo-out/vernacura-demo.mp4`: the video, 1920 by 1080, 30 fps, loudness about −16 LUFS.
- `demo-out/vernacura-demo.srt`: the narration plus the English meaning of every caption, for upload.
- `demo-out/chapters.txt`: chapter times for the YouTube description.
- `demo-out/thumbnail.jpg`: 1280 by 720.

## Changing it

- Timings, cuts and narration live in `scripts/compose-demo.mjs` (`VO`, `SHOTS`, `NOTES`, and `plan()`). `node scripts/compose-demo.mjs --plan` prints the total in a second without rendering.
- What happens on screen lives in `e2e/demo-capture.mjs`. After a UI change, film again; the composer reads everything from the new capture.
- Check `demo-out/capture/state.json` after filming. In this take: milk 100, fish 0 then a closer try marked correct by the parent, ball 80. Earlier sessions: fish 4 and 55, ball 77.
- If the total goes over 2:55, shorten a narration line first. Each line that does not fit its silence adds a held frame.

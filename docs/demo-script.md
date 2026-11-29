# Demo video script (3 minutes)

A shot-by-shot script for the Round 2 demo video. Record the screen and your voice together. Target length 2:50, hard limit 3:00.

Two people are easiest: **Parent** (speaks the Tamil commands and records the words) and **Child** (an adult playing the child, who says the words). One person can do both.

## Before you record

1. Start the app: `docker compose up`, then open http://localhost:3000 in Chrome. Allow the microphone.
2. **Settings → switch off the pitch check** ("parent talking over the child"). An adult playing the child has an adult voice, and with the check on the app will say "குட்டி சொல்லட்டும்" and refuse to score. Mention this once in the video (shot 5).
3. Add **4 words in advance** (for example அம்மா, பந்து, பூ, மீன்) so a 5-word session is ready once பால் is added on camera.
4. Optional: run one short practice session before recording, so the "better than before" line can appear (it needs a best score from an earlier session).
5. Have a second device (phone or speaker) ready to play loud TV or music for the noise moment.
6. Open a second Chrome window (or tab) for the therapist screen, not yet logged in.
7. Close notifications, set the browser zoom so the picture and buttons are large, and use a quiet room. Turn the fan off.
8. Do a 20-second test recording and listen to it: both the app's Tamil voice and your voice must be audible.

## Recording tools

- **Windows:** Xbox Game Bar (Win + G, then the record button, or Win + Alt + R) records one window with system audio and the microphone. Or **OBS Studio**: add a "Window capture" source for Chrome, plus "Desktop audio" and "Mic/Aux", record at 1920×1080, 30 fps.
- Use Chrome. Spoken commands and transcripts need it.
- Use a headset microphone if you have one, but play the app's audio through speakers so viewers hear it. If the app hears its own voice, move the speakers away from the mic.
- Upload to YouTube as **Unlisted**, title "Vernacura voice: Tamil speech practice run by the parent's voice (Scaler x Wispr Round 2)". Check that the video plays while logged out, then paste the link into the README and the deck.

## Shot list

### Shot 1. The problem (0:00 to 0:15)
**Show:** the app's home screen, still.
**Say (English):**
> "A speech therapist gives a family words to practise at home. Most families here see one once a week or once a month, and in between nobody tells them if the child is getting closer. In 2015 India had about 2,500 speech-language pathologists and audiologists, most of them in cities. This is Vernacura: daily Tamil speech practice, run by the parent's voice."

### Shot 2. Add a word in the parent's voice (0:15 to 0:40)
**Show:** Words → tap the 🥛 பால் picture.
**Say (English, quickly):** "First the parent records the word, twice."
**Action:** After the beep, **Parent says "பால்"**. After the second beep, **Parent says "பால்"** again.
**App plays it back and says:** "சரியா இருக்கா?"
**Parent says:** "சரி"
**Show:** the word saved with its recording.
**Say:** "The target is the parent's own voice, so the family's dialect is the right answer."

### Shot 3. Start the session (0:40 to 0:50)
**Show:** Home → tap the big mic button once.
**App says:** "டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க." then "ஆரம்பிக்கலாம்!"
**Say:** "One tap, and from here it is hands-free."

### Shot 4. A good attempt (0:50 to 1:05)
**Show:** the picture fills the screen; the parent's recording plays.
**Child says the word clearly**, copying the parent.
**App says:** "சூப்பர்! நல்லா சொல்லிட்ட!" with 3 stars.
**Say:** "It compares the child's sound with the parent's recording, in the browser. The child sees stars, never numbers."

### Shot 5. A weak attempt and the cue (1:05 to 1:30)
**Show:** next word.
**Child says a different sound** (for example "ம்ம்" or only "பா").
**App says:** "கேளு" and plays the word slowly (0.8 speed).
**Child tries again**, a little closer.
**App says:** "நல்லா சொன்ன! இன்னொரு தடவ சொல்லு" (or "முன்னவிட நல்லா சொன்ன!..." if a previous best exists).
**Say:** "For this video an adult is playing the child, so I have switched off the pitch check in Settings. Normally it stops the parent's own voice from being scored."

### Shot 6. Spoken commands (1:30 to 1:50)
**After the feedback, Parent says:** "கரெக்ட்"
**Show:** the attempt marked as the parent's override.
**Say:** "The parent knows the child best. கரெக்ட் marks the attempt right and keeps it as an extra reference."
**After the next feedback, Parent says:** "அடுத்தது"
**Show:** the next word appears.
**Say:** "Commands only work in the four seconds after feedback, and சரி is never a command, because parents say it all the time."

### Shot 7. Noise and silence (1:50 to 2:05)
**Action:** Before the next turn, play loud TV or music on the second device near the microphone.
**App says:** "சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?"
**Action:** stop the noise. The app continues.
**Then the Child stays silent.** After 6 seconds the app replays the word once. Stay silent again.
**App says:** "பரவாயில்ல, அடுத்தது பாக்கலாம்"
**Say:** "Noise pauses the turn, and silence is never counted as a failure."
If time is short, skip the silence part.

### Shot 8. Summary, spoken note, send (2:05 to 2:25)
**Show:** the session summary with each word's tries and best score.
**App says:** "இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க"
**Parent says:** "இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது." (Today he said paal well. Meen was a bit hard.)
**Show:** the transcript appears on screen.
**App says:** "தெரபிஸ்டுக்கு அனுப்பட்டுமா?"
**Parent says:** "சரி"
**App says:** "அனுப்பிட்டேன்"

### Shot 9. Therapist screen (2:25 to 2:45)
**Show:** switch to the second window → Therapist → enter PIN **1234**.
**Show:** the new session under the family code, the per-word score chart, play a few seconds of the parent's note and one best-attempt clip.
**Action:** tap Record reply. **Therapist says:** "நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க." (You're doing well. Practise meen a bit more this week.) Tap Stop, then Send.
**Say:** "The therapist hears the day, sees which words moved, and answers with a voice note."

### Shot 10. Parent hears the reply (2:45 to 2:55)
**Show:** back to the parent's home screen. The banner appears: "தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க". Tap it; the reply plays.
**Say:**
> "One visit a month can now guide the days in between. Vernacura voice runs with docker compose up, needs no API keys, and scores every attempt on the device."

End on the home screen for 2 seconds.

## If something goes wrong while recording

- A command is not recognised: say it again clearly after "புரியல, திரும்ப சொல்லுங்க", or tap the on-screen button and keep going. Cut the retry in editing if needed.
- The app refuses to score an adult "child": the pitch check is still on. Switch it off in Settings.
- No transcript appears: speech recognition needs Chrome and an internet connection. The note is still saved as audio.
- Over 3 minutes: shorten shots 5 and 7 first.

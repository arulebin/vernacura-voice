# Demo video script (2:52)

This is the shot list for the Round 2 demo video. The video must be 3:00 or shorter. This plan runs 2:52, which leaves a few seconds of margin.

The plan has eleven shots. Each shot below gives the time range, what is on screen, what the app and the people say, the burned-in captions, and the English narration.

Two people make it easiest. The **parent** records the words and speaks the Tamil commands. The **child** is played by an adult who says the words. One person can do both.

## Rules for this video

- An adult plays the child, so the pitch check ("parent talking over the child") must be **off** in Settings. With it on, the app answers an adult "child" with "let the little one speak" and does not score the attempt. Shot 5 says this on screen.
- The English narration is recorded **afterwards** as a voice-over. It goes only in the gaps. It never plays over the app's Tamil, over the parent or child speaking, or while the microphone is open (the child's turn, the 4-second command window after feedback, and the spoken note). Where a gap is too short, hold a still frame for the length of the line and label it "paused".
- Every Tamil line gets a burned-in caption in this order: English, then a Latin transliteration, then the Tamil script. Example: *"Next" (adutthathu, அடுத்தது)*.
- Every shot has a small corner label, such as "5/11 Scoring".
- Shots 4 and 5 run as one uncut take. Any other cut gets a small on-screen label, such as "cut: 5 s of waiting".

## Before you record

1. Start the app with `docker compose up` and open http://localhost:3000 in Chrome. Allow the microphone.
2. In Settings, switch off the pitch check.
3. Record 4 words in advance: மீன் (meen, fish) plus three easy ones, for example அம்மா (amma), பந்து (pandhu) and பூ (poo). பால் (paal, milk) is added on camera in shot 3, which makes a 5-word session.
4. Run one rehearsal session. Give the fish word a middling attempt (a score around 60 to 70) and give the others clear attempts (75 or more). The app opens a session with the newest easy word and puts the word with the lowest earlier best score straight after it, so the recorded session runs milk, fish, then the rest. Do a dry run to confirm the order.
5. Have a second device ready to play loud TV sound for shot 8.
6. Open a second Chrome window for the therapist screen, not yet logged in.
7. Set the browser zoom to 125 to 150% so the picture, stars and buttons are large. Close notifications. Use a quiet room and switch off the fan.
8. Rehearse the misheard command in shot 7: say one short unclear word in the command window, check that the app says "didn't catch that, say it again" and listens once more, then say "correct" inside that second window.
9. Make a 20-second test recording and listen to it. The app's Tamil voice and the people's voices must both be clear.

## Shot list

### Shot 1. The problem (0:00 to 0:17)

- **Corner label:** 1/11 Problem
- **Screen:** the app's home screen, still. Title caption: "Vernacura voice: Tamil speech practice at home, run by the parent's voice".
- **Narration (0:00 to 0:17):**
  > "A speech therapist gives a family words to practise at home. Most families see one once a week or once a month, and in between nobody tells them if the child is getting closer. Vernacura is daily Tamil speech practice, run by the parent's voice."

### Shot 2. It starts with one command (0:17 to 0:23)

- **Corner label:** 2/11 Start-up
- **Screen:** a terminal running `docker compose up`, then the browser opening localhost:3000 on the home screen.
- **Caption:** "Started from the GitHub repo with docker compose up. No API keys."
- **Narration (0:17 to 0:23):**
  > "It runs from the GitHub repo with one command and no API keys."

### Shot 3. The parent records a word (0:23 to 0:45)

- **Corner label:** 3/11 Add a word
- **Narration first (0:23 to 0:26), over the word list:**
  > "First the parent records the word for milk, twice."
- **Action (0:26 to 0:40):** tap the milk picture. After the beep the parent says பால். After the second beep the parent says it again. The app plays the recording back and asks; the parent answers.
- **Captions, in order:**
  - Parent: "Milk" (paal, பால்)
  - App: "Does it sound right?" (sariyaa irukkaa?, சரியா இருக்கா?)
  - Parent: "Yes" (sari, சரி)
- **Narration after (0:40 to 0:45), over the saved word:**
  > "The target is the parent's own voice, so the family's dialect is the right answer."

### Shot 4. One tap, then hands-free (0:45 to 0:54)

- **Corner label:** 4/11 Start
- **Narration first (0:45 to 0:49), over the home screen:**
  > "One tap starts the session. After that the parent's hands stay free."
- **Action (0:49):** tap the big mic button once. Do not cut from here to the end of shot 5.
- **Captions:**
  - App: "Switch off the TV. Stay quiet while the child speaks." (tiviyai anaichidunga. kuzhandhai sollumbodhu amaidhiyaa irunga, டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க.)
  - App: "Let's start!" (aarambikkalaam!, ஆரம்பிக்கலாம்!)

### Shot 5. Scoring, one uncut take (0:54 to 1:10)

- **Corner label:** 5/11 Scoring
- **Caption for the whole shot (top of screen):** "An adult plays the child in this video, so the pitch check is off in Settings."
- **Action (0:54 to 1:05, uncut):** the picture of milk fills the screen and the parent's recording plays. The child says பால் clearly. The app scores it and shows 3 stars.
- **Captions:**
  - Child: "Milk" (paal, பால்)
  - App: "Super, you said it well!" (super! nallaa sollitta!, சூப்பர்! நல்லா சொல்லிட்ட!)
- **Narration (1:05 to 1:10), on a held frame of the 3 stars, labelled "paused":**
  > "The browser scored that on the device, against the parent's recording. The child only ever sees stars."

### Shot 6. A wrong sound and a cue (1:10 to 1:30)

- **Corner label:** 6/11 Cue
- **Narration first (1:10 to 1:12), over the fish picture before the prompt plays:**
  > "Now a wrong sound."
- **Action (1:12 to 1:27):** the parent's recording of மீன் plays. The child says a clearly different sound, for example only "een". The app says "listen" at once and shows 1 star. The parent stays quiet for the 4-second command window, then the app plays the word at 0.8 speed. In rehearsal, check the wrong sound scores under 42: from 42 to 58 the app treats the score as unsure and says "good, say it once more" without a cue. If that happens, use a more different sound. The child tries again, closer.
- **Captions:**
  - Child: a wrong sound for "fish" (meen, மீன்)
  - App: "Listen" (kelu, கேளு), then the word played slower
  - App: "Good, say it once more" (nallaa sonna! innoru thadava sollu, நல்லா சொன்ன! இன்னொரு தடவ சொல்லு)
  - If the closer try beats the rehearsal score, the app says this line instead; caption whichever plays: "Better than before, say it once more" (munnavida nallaa sonna! innoru thadava sollu, முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு)
- **Narration (1:27 to 1:30), on a held frame:**
  > "Under 50, it slows the word down for the next try."
- **Cut:** the child's third try, labelled "cut: third try".

### Shot 7. Spoken commands (1:30 to 1:50)

- **Corner label:** 7/11 Commands
- **Narration first (1:30 to 1:34), over the next picture before the prompt plays:**
  > "After each attempt the parent has four seconds to give a spoken command."
- **Action (1:34 to 1:47):** the child makes a near attempt at the third word. In the command window the parent says one short unclear word. The app asks again. The parent says கரெக்ட். The app marks the attempt right with 3 stars and moves on. Cut through the fourth word's prompt and attempt (label it "cut"), then in its command window the parent says அடுத்தது and the last word appears.
- **Captions:**
  - App: "Didn't catch that, say it again" (puriyala, thirumba sollunga, புரியல, திரும்ப சொல்லுங்க)
  - Parent: "Correct" (karekt, கரெக்ட்)
  - App: "Super, you said it well!" (super! nallaa sollitta!, சூப்பர்! நல்லா சொல்லிட்ட!)
  - Parent: "Next" (adutthathu, அடுத்தது)
- **Narration (1:47 to 1:50), on a held frame:**
  > "'Correct' marks it right and keeps it as a new reference."

### Shot 8. Noise and silence (1:50 to 2:10)

- **Corner label:** 8/11 Noise and silence
- **Narration first (1:50 to 1:52):**
  > "Now the TV is on."
- **Action (1:52 to 2:07):** before the last word's turn, play loud TV sound on the second device near the microphone. The app asks for it to be turned down. Stop the TV. The app checks again and continues. Then the child stays silent. After 6 seconds the word replays once. The child stays silent again, and the app moves on. Cut the waiting, labelled "cut: waiting".
- **Captions:**
  - App: "It's noisy, can we turn the TV down?" (saththam adhigamaa irukku, tivi saththam kuraikkalaamaa?, சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?)
  - App: "That's okay, let's see the next one" (paravaayilla, adutthathu paakkalaam, பரவாயில்ல, அடுத்தது பாக்கலாம்)
- **Narration (2:07 to 2:10), on a held frame:**
  > "Silence never counts as a failed try."

### Shot 9. Summary, spoken note, send (2:10 to 2:30)

- **Corner label:** 9/11 Note and send
- **Narration first (2:10 to 2:13), over the summary screen; hold the frame if the question starts sooner:**
  > "At the end the parent sees each word's score and speaks a note."
- **Action (2:13 to 2:30):** the app asks how today went. The parent answers in Tamil. The transcript appears. The app asks whether to send it; the parent says yes, and the app confirms.
- **Captions:**
  - App: "How was today? Tell me." (innaikku eppadi irundhadhu? sollunga, இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க)
  - Parent: "Today he said milk well. Fish was a bit hard." (innaikku paal nallaa sonnaan. meen konjam kashtamaa irundhadhu, இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது.)
  - App: "Send it to the therapist?" (therapistukku anuppattumaa?, தெரபிஸ்டுக்கு அனுப்பட்டுமா?)
  - Parent: "Yes" (sari, சரி)
  - App: "Sent" (anuppitten, அனுப்பிட்டேன்)

### Shot 10. The therapist (2:30 to 2:43)

- **Corner label:** 10/11 Therapist
- **Narration (2:30 to 2:35), over PIN entry (1234) and the per-word chart:**
  > "The therapist sees which words moved, hears the best attempt and replies by voice."
- **Action (2:35 to 2:43):** play two seconds of the child's best attempt. Tap Record reply, the therapist speaks, tap Stop, then Send. Trim the reply, labelled "cut".
- **Caption:**
  - Therapist: "You're doing well. Practise fish a bit more this week." (nallaa panreenga. indha vaaram meen innum konjam payirchi pannunga, நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க.)

### Shot 11. The parent hears the reply (2:43 to 2:52)

- **Corner label:** 11/11 Reply
- **Action (2:43 to 2:47):** back on the parent's home screen the banner shows. Tap it; the reply plays for a moment.
- **Caption:** App banner: "The therapist has sent a reply" (therapist badhil anuppiyirukkaanga, தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க)
- **End card (2:47 to 2:52):** "Vernacura voice. Open source. docker compose up. No API keys." plus the GitHub URL.
- **Narration (2:47 to 2:52), over the end card:**
  > "A tap can't tell how a child said a word. Only voice can."

## Recording and editing tips

- Use no music under any speech. If you want music at all, keep it to the end card.
- Make captions at least 36 px tall at 1080p, with a dark band behind them so they read over the picture.
- Upload an English .srt file with the same caption text, and add YouTube chapters that match the corner labels (0:00 Problem, 0:17 Start-up, 0:23 Add a word, 0:45 Start, 0:54 Scoring, 1:10 Cue, 1:30 Commands, 1:50 Noise and silence, 2:10 Note and send, 2:30 Therapist, 2:43 Reply).
- Keep the browser zoom at 125 to 150% for every shot in the app.
- Keep shots 4 and 5 as one uncut take. Label every other cut on screen.
- Check that the exported file is 2:55 or shorter before uploading.
- After upload, switch on YouTube's auto-captions and watch once with the sound off. They should make sense without the burned-in captions; fix the .srt if they do not.
- Record with Xbox Game Bar (Win + Alt + R) or OBS Studio (window capture of Chrome, plus desktop audio and microphone, 1920 by 1080). Play the app's audio through speakers so viewers hear it, and move the speakers away from the mic if the app starts hearing itself.
- Upload as Unlisted with the title "Vernacura voice: Tamil speech practice run by the parent's voice (Scaler x Wispr Round 2)". Check that it plays while logged out, then paste the link into the README and the deck.

## If something goes wrong while recording

- The app says "let the little one speak" and does not score: the pitch check is still on. Switch it off in Settings.
- A command is misheard twice: tap the on-screen button and carry on, then cut the retry and label the cut.
- No transcript appears: speech recognition needs Chrome and an internet connection. The note is still saved as audio.
- The session order is wrong: run another rehearsal session, giving fish a lower score than the other three words.
- The cut runs over 2:55: shorten the waiting in shot 8 first, then the reply in shot 10.

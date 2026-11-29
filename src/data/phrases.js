// Every line the app speaks. Tamil text is fixed by SPEC.md; public/audio/<id>.mp3 is generated
// from it by scripts/make-audio.mjs. English is a short gloss shown under the Tamil.

export const PHRASES = {
  ask_ok: { ta: 'சரியா இருக்கா?', en: 'Is that right?' },
  say_now: { ta: 'இப்போ சொல்லுங்க', en: 'Say it now' },
  say_again: { ta: 'இன்னொரு தடவ சொல்லுங்க', en: 'Say it once more' },
  rules: {
    ta: 'டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க.',
    en: 'Turn off the TV. Stay quiet while the child speaks.',
  },
  start: { ta: 'ஆரம்பிக்கலாம்!', en: "Let's begin!" },
  great: { ta: 'சூப்பர்! நல்லா சொல்லிட்ட!', en: 'Super! You said it well!' },
  better: { ta: 'முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு', en: 'Better than before! Say it again' },
  good: { ta: 'நல்லா சொன்ன! இன்னொரு தடவ சொல்லு', en: 'Well said! Say it again' },
  listen: { ta: 'கேளு', en: 'Listen' },
  tried: { ta: 'நல்லா ட்ரை பண்ண!', en: 'Good try!' },
  okay: { ta: 'பரவாயில்ல', en: "That's okay" },
  okay_next: { ta: 'பரவாயில்ல, அடுத்தது பாக்கலாம்', en: "That's okay, let's see the next one" },
  noisy: { ta: 'சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?', en: "It's noisy. Can we turn the TV down?" },
  child_speak: { ta: 'குட்டி சொல்லட்டும்', en: 'Let the little one say it' },
  didnt_get: { ta: 'புரியல, திரும்ப சொல்லுங்க', en: "Didn't catch that, please say it again" },
  how_today: { ta: 'இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க', en: 'How did today go? Tell me' },
  send_ask: { ta: 'தெரபிஸ்டுக்கு அனுப்பட்டுமா?', en: 'Shall I send it to the therapist?' },
  sent: { ta: 'அனுப்பிட்டேன்', en: 'Sent' },
  done_session: { ta: 'இன்னைக்கு பயிற்சி முடிஞ்சது!', en: "Today's practice is done!" },
  paused: { ta: 'கொஞ்சம் நிறுத்தியிருக்கேன்', en: "I've paused for a bit" },
  new_reply: { ta: 'தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க', en: 'The therapist has sent a reply' },
};

export const PHRASE_IDS = Object.keys(PHRASES);

// Every line the app speaks. Tamil text is fixed by SPEC.md; public/audio/<id>.mp3 is generated
// from it by scripts/make-audio.mjs. The English is the gloss shown under the Tamil, and in
// English mode it is what the app says (public/audio/en/<id>.mp3, `make-audio.mjs --lang en`),
// so it is written to be spoken aloud.

export const PHRASES = {
  ask_ok: { ta: 'சரியா இருக்கா?', en: 'Does it sound right?' },
  say_now: { ta: 'இப்போ சொல்லுங்க', en: 'Say it now.' },
  say_again: { ta: 'இன்னொரு தடவ சொல்லுங்க', en: 'Say it once more.' },
  rules: {
    ta: 'டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க.',
    en: 'Please turn off the TV, and stay quiet while your child speaks.',
  },
  start: { ta: 'ஆரம்பிக்கலாம்!', en: "Let's begin!" },
  great: { ta: 'சூப்பர்! நல்லா சொல்லிட்ட!', en: 'Super! You said it well!' },
  better: { ta: 'முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு', en: 'Better than before! Say it once more.' },
  good: { ta: 'நல்லா சொன்ன! இன்னொரு தடவ சொல்லு', en: 'Well said! Say it once more.' },
  listen: { ta: 'கேளு', en: 'Listen.' },
  tried: { ta: 'நல்லா ட்ரை பண்ண!', en: 'Good try!' },
  okay: { ta: 'பரவாயில்ல', en: "That's okay." },
  okay_next: { ta: 'பரவாயில்ல, அடுத்தது பாக்கலாம்', en: "That's okay. Let's try the next one." },
  noisy: { ta: 'சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?', en: "It's a bit noisy. Can we turn the TV down?" },
  child_speak: { ta: 'குட்டி சொல்லட்டும்', en: 'Let the little one say it.' },
  didnt_get: { ta: 'புரியல, திரும்ப சொல்லுங்க', en: "Sorry, I didn't catch that. Please say it again." },
  how_today: { ta: 'இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க', en: 'How did today go? Tell me.' },
  send_ask: { ta: 'தெரபிஸ்டுக்கு அனுப்பட்டுமா?', en: 'Shall I send this to the therapist?' },
  sent: { ta: 'அனுப்பிட்டேன்', en: 'Sent to the therapist.' },
  done_session: { ta: 'இன்னைக்கு பயிற்சி முடிஞ்சது!', en: "Today's practice is done!" },
  paused: { ta: 'கொஞ்சம் நிறுத்தியிருக்கேன்', en: 'Paused for now.' },
  new_reply: { ta: 'தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க', en: 'The therapist has sent you a reply.' },

  // ---- first-run setup ----
  welcome: {
    ta: 'வணக்கம்! வீட்டுலயே உங்க குரல்ல குழந்தையோட வார்த்தைகள பயிற்சி பண்ணலாம். குழந்தை சொல்றத இந்த போனே சரிபார்க்கும். நீங்க சொல்ற செய்திய தெரபிஸ்ட் கேப்பாங்க.',
    en: "Welcome! Practise words with your child at home, in your own voice. This phone checks how your child says each word, and your therapist hears your voice notes.",
  },
  ask_name: { ta: 'குழந்தையோட பேர் என்ன? சொல்லுங்க.', en: "What is your child's name? Please say it." },
  consent: {
    ta: 'நீங்களும் குழந்தையும் சொல்ற வார்த்தைகள இந்த ஆப் பதிவு பண்ணும். நீங்க சரின்னு சொன்னா மட்டும் தான் தெரபிஸ்டுக்கு அனுப்பும். அதுவரைக்கும் எல்லாம் இந்த போன்லயே இருக்கும். செட்டிங்ஸ்ல எப்ப வேணும்னாலும் எல்லாத்தையும் அழிக்கலாம். சரியா?',
    en: 'This app records the words that you and your child say. It sends them to the therapist only when you say yes. Until then, everything stays on this phone. You can delete everything in Settings at any time. Is that okay?',
  },
  consent_thanks: { ta: 'நன்றி! இப்போ ஆரம்பிக்கலாம்.', en: 'Thank you! We can start now.' },
};

export const PHRASE_IDS = Object.keys(PHRASES);

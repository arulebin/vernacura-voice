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

  // ---- first-run setup: the intake screening (src/data/intake.js) ----
  // Not in SPEC.md; ported from the team's Android intake. Every id starts with intake_.
  // The Tamil needs a native speaker's check.
  intake_intro: {
    ta: 'குழந்தையப் பத்தி சில கேள்விகள் கேக்கட்டுமா? அஞ்சு ஆறு கேள்வி தான். இது டாக்டர் பரிசோதனை இல்ல; எங்க இருந்து ஆரம்பிக்கலாம்னு பாக்க தான்.',
    en: 'May I ask a few questions about your child? Just five or six. This is not a diagnosis; it only helps us choose where to start.',
  },
  intake_age: { ta: 'குழந்தைக்கு எத்தனை வயசு?', en: 'How old is your child?' },
  intake_first_words: {
    ta: 'குழந்தை "அம்மா", "அப்பா" மாதிரி முதல் வார்த்தைகள எப்போ சொல்ல ஆரம்பிச்சுது? சும்மா மழலை இல்ல, அர்த்தத்தோட சொன்னது.',
    en: "When did your child first say words like 'amma' or 'appa'? Words said on purpose, not just babbling.",
  },
  intake_phrases: {
    ta: '"அம்மா வா", "இன்னும் பால்" மாதிரி ரெண்டு வார்த்தைய சேர்த்து பேசுதா?',
    en: "Does your child put two words together, like 'amma vaa' or 'more milk'?",
  },
  intake_understand: {
    ta: 'நீங்க கை காட்டாம, "உன் செருப்ப எடுத்துட்டு வா" மாதிரி சின்ன வேலைய சொன்னா, புரிஞ்சு செய்யுதா?',
    en: "Without you pointing, does your child do a small task like 'bring your slippers' when you ask?",
  },
  intake_who: { ta: 'குழந்தை பேசுறது யாருக்கெல்லாம் புரியுது?', en: "Who understands your child's speech?" },
  intake_hearing: {
    ta: 'பேர் சொல்லி கூப்பிட்டா, இல்லன்னா பின்னாடி சத்தம் கேட்டா, குழந்தை திரும்பி பாக்குதா?',
    en: 'When you call your child by name, or there is a sound behind them, do they turn to look?',
  },
  intake_lost: {
    ta: 'முன்னாடி சொன்ன வார்த்தைகள, இல்லன்னா செஞ்ச விஷயங்கள, குழந்தை இப்போ நிறுத்திடுச்சா?',
    en: 'Has your child stopped saying words, or doing things, that they used to do?',
  },
  intake_doctor: {
    ta: 'நன்றி. உங்க பதில்கள பாத்தா, முதல்ல ஒரு டாக்டர்கிட்ட காட்டுறது நல்லது. இது ஒரு சின்ன சோதனை தான், நோய் கண்டுபிடிப்பு இல்ல. இங்க பயிற்சியும் பண்ணலாம்.',
    en: 'Thank you. From your answers, please see a doctor first. This is only a screening, not a diagnosis. You can still practise here too.',
  },
  intake_hearing_test: {
    ta: 'நன்றி. குழந்தைக்கு ஒரு காது பரிசோதனை பண்ணுங்க. கேக்குறது பேச்சுக்கு ரொம்ப முக்கியம்.',
    en: "Thank you. Please get your child's hearing tested. Hearing matters a lot for speech.",
  },
  intake_done: {
    ta: 'நன்றி! எங்க இருந்து ஆரம்பிக்கலாம்னு கீழ காட்டியிருக்கோம்.',
    en: 'Thank you! Here is a good place to start.',
  },
};

export const PHRASE_IDS = Object.keys(PHRASES);

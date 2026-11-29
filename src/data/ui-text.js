// On-screen text of the parent app, Tamil first. Every entry is { ta, en }: Tamil is
// what the parent sees large; English is a smaller gloss, shown only when
// settings.showEnglish is on. Spoken lines live in phrases.js, not here.
//
// The Tamil is everyday spoken Tamil (Kanyakumari parents), not written Tamil, and
// keeps English words people actually say in Tamil script (தெரபிஸ்ட், மைக், சேவ்).
// Lines marked `// check` need a native speaker's review.
//
// Some English glosses are also end-to-end test selectors (e2e/flow.e2e.mjs):
// "Today's practice", "Start recording", "Record again", "Saved ✓", "Done talking",
// "Sent to the therapist ✓". Keep them word for word.
//
// {name} placeholders are filled from `vars`.

import { createElement as h } from 'react';

export const UI = {
  // ---- shared ----
  brand: { ta: 'வெர்னகுரா', en: 'Vernacura' },
  backHome: { ta: '← முதல் பக்கம்', en: 'Home' }, // check
  toHome: { ta: 'முதல் பக்கம் →', en: 'Home →' }, // check
  home: { ta: 'முதல் பக்கம்', en: 'Home' }, // check
  therapist: { ta: 'தெரபிஸ்ட்', en: 'Therapist' },
  settings: { ta: 'செட்டிங்ஸ்', en: 'Settings' },

  // ---- home ----
  replyPlaying: { ta: 'தெரபிஸ்ட் பேசுறாங்க…', en: 'Playing…' },
  replyRetry: { ta: 'போட முடியல, மறுபடியும் தொடுங்க', en: "Couldn't play, tap to retry" }, // check
  replyTap: { ta: 'தொட்டு கேளுங்க', en: 'Tap to listen' },
  startPractice: { ta: 'பயிற்சி ஆரம்பிக்கலாம்', en: 'Start practice' },
  needWords: {
    ta: 'முதல்ல சில வார்த்தைகள பதிவு பண்ணுங்க. ஒரு வார்த்தைக்கு ஒரு நிமிஷம் தான்.',
    en: 'Record a few words first. It takes a minute per word.',
  },
  micError: {
    ta: 'மைக் கிடைக்கல. மைக்க அனுமதிச்சிட்டு மறுபடியும் தொடுங்க.', // check
    en: 'Microphone: {err}. Allow the mic and tap Start again.',
  },
  addWords: { ta: 'வார்த்தைகள் சேர்க்க', en: 'Add words' },
  recordedCount: { ta: '{n}/20 பதிவாச்சு', en: '{n}/20 recorded' }, // check
  days: { ta: 'நாள்', en: 'days' },
  stickerShelf: { ta: 'ஸ்டிக்கர்கள்', en: 'Sticker shelf' },
  stickerCount: { ta: '{n} ஸ்டிக்கர்', en: '{n} stickers' },
  stickerEmpty: {
    ta: 'ஒவ்வொரு பயிற்சி முடிஞ்சதும் ஒரு ஸ்டிக்கர் கிடைக்கும்.',
    en: 'Every finished session adds a sticker.',
  },
  familyCode: { ta: 'குடும்ப எண்', en: 'Family code' },
  familyGive: { ta: 'இந்த எண்ண உங்க தெரபிஸ்ட்கிட்ட குடுங்க.', en: 'Give this to your therapist.' },

  // ---- word grid ----
  yourWords: { ta: 'உங்க வார்த்தைகள்', en: 'Your words' },
  wordsHint: {
    ta: 'படத்த தொட்டு, உங்க வீட்டுல சொல்ற மாதிரியே அந்த வார்த்தைய சொல்லுங்க.',
    en: 'Tap a picture and say the word the way your family says it.',
  },
  recorded: { ta: 'பதிவாச்சு', en: 'recorded' },

  // ---- record a word ----
  backWords: { ta: '← வார்த்தைகள்', en: 'Words' },
  recordWord: { ta: 'வார்த்தை பதிவு', en: 'Record a word' },
  familyWord: {
    ta: 'இந்த படத்துக்கு உங்க வீட்டுல என்ன சொல்லுவீங்க?',
    en: "Your family's word for this picture",
  },
  starterWord: { ta: 'நாங்க வச்ச வார்த்தை: {ta}', en: 'Starter word: {ta} ({en})' }, // check
  steps: { ta: 'படிகள்', en: 'Steps' },
  step1: { ta: 'பீப் சத்தம் கேட்டதும் சொல்லுங்க', en: 'Say it after the beep' },
  step2: { ta: 'இன்னொரு தடவ சொல்லுங்க', en: 'Say it once more' },
  step3: { ta: 'சரியா இருக்கான்னு கேளுங்க', en: 'Check it sounds right' },
  yesSave: { ta: 'சரி', en: 'Yes, save' },
  noAgain: { ta: 'வேண்டாம்', en: 'No, again' },
  startRecording: { ta: 'பதிவு பண்ணுங்க', en: 'Start recording' },
  recordAgain: { ta: 'மறுபடியும் பதிவு பண்ணுங்க', en: 'Record again' },
  nextWord: { ta: 'அடுத்த வார்த்தை', en: 'Next word' },
  saved: { ta: 'சேவ் ஆயிடுச்சு ✓', en: 'Saved ✓' },
  nameSaved: { ta: 'பேர் சேவ் ஆயிடுச்சு.', en: 'Name saved.' },
  saveNameOnly: { ta: 'பேர மட்டும் சேவ் பண்ணு', en: 'Save name only' }, // check
  deleteRecording: { ta: 'பதிவ அழிச்சிடு', en: 'Delete recording' },
  micBlocked: {
    ta: 'மைக் கிடைக்கல. பிரவுசர்ல மைக்க அனுமதிச்சிட்டு மறுபடியும் ட்ரை பண்ணுங்க.', // check
    en: 'The microphone is blocked. Allow it in the browser and try again.',
  },
  notHeard: {
    ta: 'வார்த்தை கேக்கல. போன் பக்கத்துல வந்து மறுபடியும் சொல்லுங்க.',
    en: "We didn't hear the word. Move closer to the phone and try again.",
  },
  somethingWrong: { ta: 'ஏதோ தப்பாயிடுச்சு. மறுபடியும் ட்ரை பண்ணுங்க.', en: 'Something went wrong. Try again.' },

  // ---- summary ----
  nothingPractised: { ta: 'இந்த தடவ எந்த வார்த்தையும் பயிற்சி பண்ணல.', en: 'No words were practised this time.' },
  todaysPractice: { ta: 'இன்னைக்கு பயிற்சி', en: "Today's practice" },
  summaryMeta: {
    ta: '{n} வார்த்தை · சுமார் {m} நிமிஷம் · இந்த வாரம் {d}/{g} நாள்',
    en: '{n} words · about {m} min · this week {d}/{g} days',
  },
  colWord: { ta: 'வார்த்தை', en: 'Word' },
  colTries: { ta: 'தடவ', en: 'Tries' },
  colBest: { ta: 'அதிக மார்க்', en: 'Best' }, // check
  you: { ta: 'நீங்க', en: 'you' },
  youMarked: { ta: 'நீங்க சரின்னு சொன்னது', en: 'You marked an attempt correct' }, // check
  scoresGuide: {
    ta: 'இந்த மார்க், குழந்தையோட குரல உங்க பதிவோட ஒப்பிட்டு வருது. இது ஒரு வழிகாட்டி தான், பரீட்சை இல்ல.', // check
    en: "Scores compare your child's voice with your own recording. They are a guide, not a test.",
  },
  voiceNote: { ta: 'தெரபிஸ்டுக்கு ஒரு வாய்ஸ் மெசேஜ்', en: 'Voice note for the therapist' },
  doneTalking: { ta: 'பேசி முடிஞ்சது', en: 'Done talking' },
  whatWeHeard: { ta: 'நாங்க கேட்டது (திருத்தலாம்)', en: 'What we heard (you can fix it)' },
  typingOptional: {
    ta: 'டைப் பண்ண வேண்டாம்; உங்க வாய்ஸ் மெசேஜ் கூடவே போகும்.',
    en: 'Typing is optional; your voice note is attached.',
  },
  yesSend: { ta: 'சரி', en: 'Yes, send' },
  noDontSend: { ta: 'வேண்டாம்', en: "Don't send" },
  sending: { ta: 'அனுப்பிக்கிட்டு இருக்கு…', en: 'Sending…' },
  sentToTherapist: { ta: 'தெரபிஸ்டுக்கு அனுப்பியாச்சு ✓', en: 'Sent to the therapist ✓' },
  sendFailed: { ta: 'அனுப்ப முடியல. நெட் இருக்கான்னு பாருங்க.', en: "Couldn't reach the server." }, // check
  tryAgain: { ta: 'மறுபடியும் அனுப்பு', en: 'Try again' },
  sendAfterAll: { ta: 'இருந்தாலும் அனுப்பு', en: 'Send after all' }, // check
  recordNote: { ta: 'வாய்ஸ் மெசேஜ் சொல்லுங்க', en: 'Record a note' },
  done: { ta: 'முடிஞ்சது', en: 'Done' },

  // ---- settings ----
  pitchCheck: { ta: 'பெரியவங்க குரல் கண்டுபிடிப்பு', en: 'Parent voice check' }, // check
  pitchCheckDetail: {
    ta: 'குழந்தை சொல்லும்போது பெரியவங்க பேசினா கண்டுபிடிச்சு, மறுபடியும் கேக்கும். குழந்தைய தப்பா நினைச்சா இத ஆஃப் பண்ணுங்க.', // check
    en: 'Notices when a grown-up talks over the child and listens again. Turn off if it gets the child wrong.',
  },
  showEnglish: { ta: 'இங்கிலீஷும் காட்டு', en: 'Show English' },
  showEnglishDetail: { ta: 'ஒவ்வொரு தமிழ் வரிக்கும் கீழே இங்கிலீஷ் அர்த்தம்.', en: 'English meaning under each Tamil line.' },
  familyCodeDetail: {
    ta: 'உங்க பயிற்சிகள தெரபிஸ்ட் இந்த எண்ணுல தான் பார்ப்பாங்க. வேற போன்ல உள்ள எண்ணோட ஒத்துப்போக மட்டும் மாத்துங்க.', // check
    en: 'Your therapist sees your sessions under this code. Change it only to match another phone.',
  },
  saveCode: { ta: 'எண்ண சேவ் பண்ணு', en: 'Save code' },
  codeSaved: { ta: 'குடும்ப எண் சேவ் ஆயிடுச்சு.', en: 'Family code saved.' },
  codeInvalid: { ta: 'எண்ணுல சரியா 6 இலக்கம் இருக்கணும்.', en: 'The code must be exactly 6 digits.' },
  clearData: { ta: 'எல்லாத்தையும் அழிக்க', en: 'Clear data' },
  clearDataHint: {
    ta: 'இந்த போன்ல உள்ள வார்த்தைகள், மார்க், ஸ்டிக்கர் எல்லாம் அழிஞ்சிடும். தெரபிஸ்டுக்கு அனுப்பினது அவங்ககிட்டயே இருக்கும்.',
    en: 'Deletes all recorded words, scores and stickers on this phone. Sessions already sent stay with the therapist.',
  },
  clearAll: { ta: 'எல்லாத்தையும் அழி…', en: 'Clear all data…' },
  confirmClear: { ta: 'அழிக்கட்டுமா?', en: 'Confirm clearing data' },
  deleteEverything: { ta: 'இந்த போன்ல உள்ள எல்லாத்தையும் அழிக்கட்டுமா?', en: 'Delete everything on this phone?' },
  cannotUndo: { ta: 'அழிச்சா திரும்ப கிடைக்காது.', en: 'This cannot be undone.' },
  yesDelete: { ta: 'சரி, அழி', en: 'Yes, delete' },
  keepData: { ta: 'வேண்டாம்', en: 'Keep my data' },
  cleared: { ta: 'எல்லாம் அழிச்சாச்சு.', en: 'All data cleared.' },
};

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : s);

/** Plain text of a key in one language, for attributes (placeholder, title). */
export function t(k, lang = 'ta', vars) {
  const e = UI[k];
  if (!e) return k;
  return fill(e[lang] ?? e.ta, vars);
}

/** Text for an aria-label: Tamil, plus the English in brackets when it is shown. */
export function label(k, showEnglish, vars) {
  return showEnglish ? `${t(k, 'ta', vars)} (${t(k, 'en', vars)})` : t(k, 'ta', vars);
}

/** Tamil, with the English gloss underneath in a smaller line when showEnglish is on. */
export function T({ k, showEnglish, vars }) {
  const e = UI[k];
  if (!e) return k;
  return h(
    'span',
    { className: 'ui' },
    h('span', { className: 'ui-ta', lang: 'ta' }, fill(e.ta, vars)),
    showEnglish ? h('small', { className: 'gloss', lang: 'en' }, fill(e.en, vars)) : null,
  );
}

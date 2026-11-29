// On-screen text added for the parent screens (leaving a session, undo, stars instead of
// numbers, the voice note, "practise next", sessions kept after a reload, the outbox).
// Same { ta, en } shape and helpers as ui-text.js, kept in its own file so the screens'
// text can change without touching the shared one.
// Everyday spoken Tamil; lines marked `// check` need a native speaker's review.
// {name} placeholders are filled from `vars`.

import { createElement as h, useContext } from 'react';
import { appLang } from './lang.js';
import { Pair, LangContext } from './ui-text.js';

export const UI_PARENT = {
  // ---- leaving a practice session ----
  leaveTitle: { ta: 'பயிற்சிய இங்கயே முடிக்கலாமா?', en: 'End the practice here?' }, // check
  leaveBody: {
    ta: 'இதுவரை சொன்ன வார்த்தைகள் சேவ் ஆகும்.', // check
    en: 'The words practised so far are kept.',
  },
  leaveYes: { ta: 'முடிச்சிடு', en: 'End practice' }, // check
  leaveNo: { ta: 'தொடரு', en: 'Keep practising' }, // check

  // ---- correct / undo ----
  markedCorrect: { ta: 'சரின்னு குறிச்சாச்சு', en: 'Marked correct' }, // check
  undo: { ta: 'திரும்ப எடு', en: 'Undo' }, // check

  // ---- stars instead of numbers ----
  bandGreat: { ta: 'சூப்பர்', en: 'Great' },
  bandMid: { ta: 'நல்லா வருது', en: 'Getting there' }, // check
  bandLow: { ta: 'இன்னும் பழகணும்', en: 'Keep practising' }, // check
  showNumbers: { ta: 'மார்க் எண்ணா காட்டு', en: 'Show numbers' }, // check
  showNumbersDetail: {
    ta: 'நட்சத்திரத்தோட 0–100 மார்க்கும் காட்டும். தெரபிஸ்ட் எப்பவும் எண் பாப்பாங்க.', // check
    en: 'Shows the 0–100 score next to the stars. The therapist always sees the numbers.',
  },
  starsGuide: {
    ta: '★★★ சூப்பர் · ★★ நல்லா வருது · ★ இன்னும் பழகணும். இது ஒரு வழிகாட்டி தான், பரீட்சை இல்ல.', // check
    en: '★★★ great · ★★ getting there · ★ keep practising. A guide, not a test.',
  },

  // ---- voice note ----
  recordingNow: { ta: 'பதிவாகுது… {t}', en: 'Recording… {t}' }, // check
  playNote: { ta: 'கேட்டு பாருங்க', en: 'Play it back' }, // check
  stopNote: { ta: 'நிறுத்து', en: 'Stop' },

  // ---- practise next (progress + home) ----
  nextTitle: { ta: 'அடுத்து பழக', en: 'Practise next' }, // check
  nextRecord: { ta: 'தெரபிஸ்ட் சொன்னது, இன்னும் பதிவு பண்ணல:', en: 'Suggested by the therapist, not recorded yet:' }, // check
  nextLow: { ta: 'இன்னும் கொஞ்சம் பழகணும்:', en: 'Needs a little more practice:' }, // check
  nextLowHint: {
    ta: 'அடுத்த பயிற்சில இவை தானா வரும்.', // check
    en: 'The next session picks these by itself.',
  },
  homeNextRecord: { ta: 'தெரபிஸ்ட் சொன்னது: {w} பதிவு பண்ணுங்க', en: 'Therapist suggests recording {w}' }, // check
  homeNextLow: { ta: 'அடுத்து பழக: {w}', en: 'Practise next: {w}' }, // check
  unsureExplain: {
    ta: '"சரியா தெரியல" = மார்க் நடுவுல வந்துச்சு, அதனால ஆப் திருத்தாம ஊக்கப்படுத்துச்சு.', // check
    en: '"Unsure" means the score was too close to call, so the app encouraged instead of correcting.',
  },

  // ---- sessions kept after a reload, and the outbox ----
  interrupted: {
    ta: 'போன பயிற்சி பாதில நின்னுடுச்சு: என்ன பழகினோம்னு பாருங்க', // check
    en: 'Your last session stopped early: see what was practised',
  },
  dismiss: { ta: 'வேண்டாம்', en: 'Dismiss' },
  outboxSending: { ta: 'சேவ் ஆன {n} பயிற்சிய அனுப்புது…', en: 'Sending {n} saved session(s)…' }, // check
  outboxSent: { ta: 'சேவ் ஆன பயிற்சி தெரபிஸ்டுக்கு போயாச்சு ✓', en: 'Saved session sent to the therapist ✓' }, // check
  outboxWaiting: {
    ta: '{n} பயிற்சி அனுப்ப காத்திருக்கு; நெட் வந்ததும் தானா போகும்.', // check
    en: '{n} session(s) waiting to send; they go by themselves when you are online.',
  },
  sendQueued: {
    ta: 'இப்போ அனுப்ப முடியல. சேவ் பண்ணியாச்சு; நெட் வந்ததும் தானா போகும்.', // check
    en: "Couldn't send now. It is saved and goes by itself when you are online.",
  },

  // ---- word recording screen ----
  approvedTitle: { ta: 'நீங்க சரின்னு சொன்ன குழந்தை பதிவுகள்', en: "Your child's tries you marked correct" }, // check
  approvedHint: {
    ta: 'இவையும் ஒப்பிட பயன்படும். தப்பா குறிச்சிருந்தா எடுத்துடுங்க.', // check
    en: 'These are also used for scoring. Remove any you marked by mistake.',
  },
  approvedN: { ta: 'பதிவு {n}', en: 'Try {n}' },
  play: { ta: 'கேளு', en: 'Play' },
  remove: { ta: 'எடுத்துடு', en: 'Remove' }, // check
  sampleTag: { ta: 'மாதிரி குரல்', en: 'sample voice' },
  recordInYourVoice: { ta: 'உங்க குரல்ல பதிவு பண்ணுங்க', en: 'Record in your voice' },

  // ---- reply banner ----
  replyHeard: { ta: 'கேட்டாச்சு ✓ · மறுபடி கேக்க தொடுங்க', en: 'Heard ✓ · tap to play again' }, // check

  // ---- the intake screening's advice (src/data/intake.js) ----
  adviceDoctor: {
    ta: 'ஒரு டாக்டரையும் பாருங்க. பயிற்சி தொடரலாம்.', // check
    en: 'Please also see a doctor. Practice can continue.',
  },
  adviceHearing: {
    ta: 'ஒரு காது பரிசோதனையும் பண்ணுங்க. பயிற்சி தொடரலாம்.', // check
    en: 'Please also get a hearing test. Practice can continue.',
  },
  adviceBoth: {
    ta: 'ஒரு டாக்டரையும் பாருங்க, காது பரிசோதனையும் பண்ணுங்க. பயிற்சி தொடரலாம்.', // check
    en: 'Please also see a doctor and get a hearing test. Practice can continue.',
  },
  redoTitle: { ta: 'குழந்தையப் பத்தின கேள்விகள்', en: 'Questions about your child' }, // check
  redoHint: {
    ta: 'கேள்விகள மறுபடி கேட்டு, எங்க இருந்து ஆரம்பிக்கலாம்னு மறுபடி பாக்கும். பதிவுகள் அப்படியே இருக்கும்.', // check
    en: 'Asks the setup questions again and picks a new starting point. Your recordings stay.',
  },
  redoQuestions: { ta: 'கேள்விகள மறுபடி கேளு', en: 'Redo the questions' }, // check

  // ---- settings: consent withdrawal ----
  serverDeleting: { ta: 'சர்வர்ல உள்ளத அழிக்குது…', en: 'Deleting from the server…' }, // check
  serverDeleted: {
    ta: 'சர்வர்ல இருந்த பயிற்சிகள், மெசேஜ்கள் அழிஞ்சது ✓', // check
    en: 'Sessions and notes on the server were deleted ✓',
  },
  serverDeleteFailed: {
    ta: 'சர்வர்ல அழிக்க முடியல. நெட் இருக்கும்போது மறுபடி முயற்சி பண்ணுங்க.', // check
    en: "Couldn't delete the server copy. Try again when you are online.",
  },
  retryDelete: { ta: 'மறுபடி அழி', en: 'Try deleting again' }, // check
};

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : s);

/** Plain text of a key in one language (default: the app language), for attributes. */
export function tx(k, lang = appLang(), vars) {
  const e = UI_PARENT[k];
  if (!e) return k;
  return fill(e[lang] ?? e.ta, vars);
}

/** Text for an aria-label: Tamil (plus the English in brackets when shown), or English in English mode. */
export function labelX(k, showEnglish, vars) {
  if (appLang() === 'en') return tx(k, 'en', vars);
  return showEnglish ? `${tx(k, 'ta', vars)} (${tx(k, 'en', vars)})` : tx(k, 'ta', vars);
}

/** One entry as the large line and the smaller one (same markup as T in ui-text.js). */
export function TX({ k, showEnglish, vars }) {
  const e = UI_PARENT[k];
  const lang = useContext(LangContext);
  if (!e) return k;
  return h(Pair, { ta: fill(e.ta, vars), en: fill(e.en, vars), showEnglish, lang });
}

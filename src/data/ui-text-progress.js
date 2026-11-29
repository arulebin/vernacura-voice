// On-screen text of the parent progress screen, Tamil first, same { ta, en } shape and
// helpers as ui-text.js (English mode flips the order there too). Kept separate so the
// two files can change independently.
// Everyday spoken Tamil; lines marked `// check` need a native speaker's review.
// {name} placeholders are filled from `vars`.

import { createElement as h } from 'react';
import { appLang } from './lang.js';
import { Pair } from './ui-text.js';

export const UI_PROGRESS = {
  progress: { ta: 'முன்னேற்றம்', en: 'Progress' },
  progressSub: { ta: 'குழந்தை எப்படி வளருது', en: "How your child's practice is going" }, // check

  // calendar
  calendar: { ta: 'பயிற்சி நாட்கள்', en: 'Practice days' },
  calendarHint: {
    ta: 'பச்சை நாள் = அன்னைக்கு பயிற்சி பண்ணீங்க. வாரத்துக்கு 7ல 5 நாள் தான் இலக்கு.', // check
    en: 'Green = practised that day. The goal is 5 of 7 days a week.',
  },
  thisWeek: { ta: 'இந்த வாரம் {d}/{g} நாள்', en: 'This week {d}/{g} days' },
  weekDone: { ta: 'இலக்கு முடிஞ்சது', en: 'Goal reached' }, // check
  weekCount: { ta: '{d}/{g}', en: '{d} of {g} days' },
  calendarLabel: {
    ta: 'கடைசி 5 வாரம்: {n} நாள் பயிற்சி', // check
    en: 'Last 5 weeks: practised on {n} days',
  },
  dayPractised: { ta: 'பயிற்சி பண்ணாச்சு', en: 'practised' },
  dayNot: { ta: 'பயிற்சி இல்ல', en: 'no practice' },

  // words
  wordsTitle: { ta: 'ஒவ்வொரு வார்த்தையும்', en: 'Word by word' }, // check
  wordsHint: {
    ta: 'கோடு = ஒவ்வொரு பயிற்சிலயும் கிடைச்ச அதிக மார்க். மேல போனா முன்னேற்றம்.', // check
    en: 'The line is the best score in each session. Going up means progress.',
  },
  suggested: { ta: 'தெரபிஸ்ட் சொன்னது', en: 'Therapist suggested' },
  latestBest: { ta: 'கடைசி அதிக மார்க்', en: 'Latest best' }, // check
  sessionsN: { ta: '{n} பயிற்சி', en: '{n} sessions' },
  sessions1: { ta: '1 பயிற்சி', en: '1 session' },
  uncertainN: { ta: '{n} தடவ சரியா தெரியல', en: '{n} unsure scores' }, // check
  notYet: { ta: 'இன்னும் பயிற்சி பண்ணல', en: 'Not practised yet' },
  oneSession: { ta: 'இன்னும் ஒரு பயிற்சி பண்ணா கோடு தெரியும்', en: 'One more session to see a line' }, // check
  sparkLabel: { ta: '{w}: மார்க் {list}', en: '{w}: best scores {list}' },
  noScore: { ta: 'மார்க் இல்ல', en: 'no score' },

  // empty and loading
  loading: { ta: 'கொஞ்சம் பொறுங்க…', en: 'Loading…' },
  emptyTitle: { ta: 'இன்னும் பயிற்சி பண்ணல', en: 'No practice yet' },
  emptyBody: {
    ta: 'முதல் பயிற்சி முடிஞ்சதும், குழந்தையோட முன்னேற்றம் இங்க தெரியும்.',
    en: "After the first session, your child's progress shows here.",
  },
  loadFailed: { ta: 'இந்த போன்ல உள்ள பதிவுகள படிக்க முடியல.', en: "Couldn't read the practice history on this phone." }, // check
  scoresGuide: {
    ta: 'இந்த மார்க் ஒரு வழிகாட்டி தான், பரீட்சை இல்ல.',
    en: 'Scores are a guide, not a test.',
  },
};

// Short weekday names, Monday first.
export const WEEKDAYS = [
  { ta: 'தி', en: 'Mon' },
  { ta: 'செ', en: 'Tue' },
  { ta: 'பு', en: 'Wed' },
  { ta: 'வி', en: 'Thu' },
  { ta: 'வெ', en: 'Fri' },
  { ta: 'ச', en: 'Sat' },
  { ta: 'ஞா', en: 'Sun' },
];

export const MONTHS = [
  { ta: 'ஜன', en: 'Jan' },
  { ta: 'பிப்', en: 'Feb' },
  { ta: 'மார்', en: 'Mar' },
  { ta: 'ஏப்', en: 'Apr' },
  { ta: 'மே', en: 'May' },
  { ta: 'ஜூன்', en: 'Jun' },
  { ta: 'ஜூலை', en: 'Jul' },
  { ta: 'ஆக', en: 'Aug' },
  { ta: 'செப்', en: 'Sep' },
  { ta: 'அக்', en: 'Oct' },
  { ta: 'நவ', en: 'Nov' },
  { ta: 'டிச', en: 'Dec' },
];

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : s);

/** Plain text of a key in one language (default: the app language), for attributes. */
export function tp(k, lang = appLang(), vars) {
  const e = UI_PROGRESS[k];
  if (!e) return k;
  return fill(e[lang] ?? e.ta, vars);
}

/** Text for an aria-label: Tamil (plus the English in brackets when shown), or English in English mode. */
export function labelP(k, showEnglish, vars) {
  if (appLang() === 'en') return tp(k, 'en', vars);
  return showEnglish ? `${tp(k, 'ta', vars)} (${tp(k, 'en', vars)})` : tp(k, 'ta', vars);
}

/** The large line and the smaller one, in the app language's order; same markup as T in ui-text.js. */
export function TP({ k, showEnglish, vars }) {
  const e = UI_PROGRESS[k];
  if (!e) return k;
  return h(Pair, { ta: fill(e.ta, vars), en: fill(e.en, vars), showEnglish });
}

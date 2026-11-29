// On-screen text for the practice-content screens (category tabs, level chips,
// therapist suggestions). Same shape and rules as ui-text.js: every entry is
// { ta, en }, Tamil first in everyday spoken Tamil, English as a smaller gloss
// shown only when settings.showEnglish is on (English mode flips the order, see
// displayOrder in lang.js). Lines marked `// check` need a
// native speaker's review. {name} placeholders are filled from `vars`.

import { createElement as h } from 'react';
import { appLang } from './lang.js';
import { Pair } from './ui-text.js';
import { CATEGORIES } from './words.js';

export const CONTENT_UI = {
  // one entry per category, from words.js, so the tab names live in one place
  ...Object.fromEntries(CATEGORIES.map((c) => [`cat_${c.id}`, { ta: c.ta, en: c.en }])),
  categories: { ta: 'வகைகள்', en: 'Categories' },
  levels: { ta: 'நிலை', en: 'Level' },
  levelAll: { ta: 'எல்லாம்', en: 'All' },
  level1: { ta: 'முதல் ஒலிகள்', en: 'Early sounds' }, // check
  level2: { ta: 'கொஞ்சம் கஷ்டம்', en: 'Harder sounds' }, // check
  catCount: { ta: '{n}/{total}', en: '{n} of {total} recorded' },
  suggested: { ta: 'தெரபிஸ்ட் பரிந்துரை', en: 'Suggested by your therapist' },
  suggestedCount: { ta: 'தெரபிஸ்ட் பரிந்துரை {n}', en: '{n} suggested by your therapist' },
  soundsHint: {
    ta: 'ஒவ்வொரு ஒலியையும் வாய திறந்து, கொஞ்சம் நீட்டி சொல்லுங்க: மா…', // check
    en: 'Say each sound with the mouth open, a little stretched: maa…',
  },
  sentencesHint: {
    ta: 'ரெண்டு வார்த்தையையும் சேர்த்து, வீட்டுல சொல்ற மாதிரியே சொல்லுங்க.', // check
    en: 'Say both words together, the way you would at home.',
  },
  emptyFilter: { ta: 'இதுல ஒண்ணும் இல்ல.', en: 'Nothing here.' }, // check
};

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m)) : s);

/** Plain text of a key in one language (default: the app language), for attributes. */
export function tc(k, lang = appLang(), vars) {
  const e = CONTENT_UI[k];
  if (!e) return k;
  return fill(e[lang] ?? e.ta, vars);
}

/** Text for an aria-label: Tamil (plus the English in brackets when shown), or English in English mode. */
export function labelC(k, showEnglish, vars) {
  if (appLang() === 'en') return tc(k, 'en', vars);
  return showEnglish ? `${tc(k, 'ta', vars)} (${tc(k, 'en', vars)})` : tc(k, 'ta', vars);
}

/** The large line and the smaller one, in the app language's order; same markup as T in ui-text.js. */
export function TC({ k, showEnglish, vars }) {
  const e = CONTENT_UI[k];
  if (!e) return k;
  return h(Pair, { ta: fill(e.ta, vars), en: fill(e.en, vars), showEnglish });
}

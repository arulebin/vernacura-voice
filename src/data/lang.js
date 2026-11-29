// The app language: 'ta' (default) or 'en', from settings.lang. It decides which text is
// shown large, which voice prompts play, and which language the speech recogniser listens
// for. Scoring does not depend on it: the child's try is compared with the parent's own
// recording as sound, so any language works.
//
// App.jsx calls setAppLang() on every render with the current setting, so the plain
// helpers here (and in speak.js, commands.js and ui-text.js) see the same value as the
// screens. Pure functions only; safe to import in Node.

export const LANGS = ['ta', 'en'];

/** 'en' stays 'en'; anything else is Tamil, the default. */
export function normaliseLang(v) {
  return v === 'en' ? 'en' : 'ta';
}

let current = 'ta';

export function setAppLang(lang) {
  current = normaliseLang(lang);
  return current;
}

export function appLang() {
  return current;
}

/**
 * Which language is the large line and which the small one.
 *   Tamil mode:   Tamil large; English underneath only when showEnglish is on.
 *   English mode: English large; Tamil always underneath (the parent still sees the Tamil).
 */
export function displayOrder(lang, showEnglish) {
  if (normaliseLang(lang) === 'en') return { main: 'en', sub: 'ta' };
  return { main: 'ta', sub: showEnglish ? 'en' : null };
}

/**
 * The two lines to render for a { ta, en } pair: { main: { lang, text }, sub: { lang, text } | null }.
 * Tamil mode keeps today's markup exactly (an empty English gloss is still rendered). In
 * English mode an entry with no English shows its Tamil large and nothing underneath.
 */
export function pickLines({ ta = '', en = '' } = {}, lang, showEnglish) {
  const { main, sub } = displayOrder(lang, showEnglish);
  const text = { ta, en };
  if (main === 'en' && !en) return { main: { lang: 'ta', text: ta }, sub: null };
  return { main: { lang: main, text: text[main] }, sub: sub ? { lang: sub, text: text[sub] } : null };
}

/** BCP 47 tag for the Web Speech recogniser. */
export function recognitionLang(lang) {
  return normaliseLang(lang) === 'en' ? 'en-IN' : 'ta-IN';
}

const TAMIL = /[஀-௿]/;
export const isTamil = (s) => TAMIL.test(String(s ?? ''));

/**
 * A practice item's name for English mode: the parent's label (Tamil, or their own word),
 * how to say a Tamil starter word in Latin letters, and the English meaning, e.g.
 * { label: 'பால்', roman: 'paal', en: 'milk' } → "பால் · paal · milk". A renamed label
 * ("apple") drops the romanisation; a meaning that only repeats the label is dropped too.
 */
export function wordParts(word = {}, label = word.label ?? word.ta) {
  const name = String(label || word.ta || '');
  const renamed = name !== word.ta && name !== word.glyph;
  const roman = !renamed && word.roman && !String(word.en || '').includes(word.roman) ? word.roman : '';
  const en = word.en && word.en.toLowerCase() !== name.toLowerCase() ? word.en : '';
  return { label: name, roman, en, renamed };
}

/** The same parts as one line of text: "பால் · paal · milk". */
export function wordLine(word, label) {
  const p = wordParts(word, label);
  return [p.label, p.roman, p.en].filter(Boolean).join(' · ');
}

// First-run family data, all on this phone (localStorage), plus the "sample family":
//   vernacura.sample      '1' while sample recordings are loaded
//   vernacura.sampleLens  { wordId: samples in take 1 } so a word the parent re-records
//                          is recognised as their own and never removed as a sample
//   vernacura.onboarded   '1' once the first-run setup was finished or skipped
//   vernacura.child       { name, ageYears? }
//   vernacura.consent     { at: ISO time, method: 'voice' | 'tap', version }
// The sample recordings are synthetic speech (public/sample, see NOTICE.md there), so a
// first-time visitor can run a session before recording their own voice.
// Pure apart from the defaults (fetch, localStorage, IndexedDB), which tests replace.

import { decodeWav } from '../audio/wav.js';
import { saveWord, deleteWord } from '../store/db.js';
import { wordById } from './words.js';

export const SAMPLE_WORD_IDS = ['amma', 'appa', 'paal', 'poo', 'meen'];
export const SAMPLE_KEY = 'vernacura.sample';
export const SAMPLE_LENS_KEY = 'vernacura.sampleLens';
export const ONBOARDED_KEY = 'vernacura.onboarded';
export const CHILD_KEY = 'vernacura.child';
export const CONSENT_KEY = 'vernacura.consent';
export const CONSENT_VERSION = 1;

const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage blocked
  }
}

function getItem(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function setItem(storage, key, value) {
  try {
    if (storage) storage.setItem(key, value);
  } catch {
    /* keeps working for this visit */
  }
}

function removeItem(storage, key) {
  try {
    if (storage) storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function getJson(storage, key) {
  try {
    const v = JSON.parse(getItem(storage, key) || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

// ---------- sample family ----------

/** URLs of the two takes for each sample word. */
export function sampleUrls(base = BASE) {
  const b = base.endsWith('/') ? base : `${base}/`;
  return SAMPLE_WORD_IDS.map((id) => ({ id, urls: [1, 2].map((n) => `${b}sample/${id}-${n}.wav`) }));
}

/**
 * Fetches the sample takes, decodes them and saves each word with both takes as its
 * reference. Returns the word ids saved. Throws if any take can't be fetched or decoded,
 * before anything is saved.
 */
export async function loadSampleFamily({
  fetchImpl = globalThis.fetch,
  save = saveWord,
  storage = defaultStorage(),
  base = BASE,
} = {}) {
  const items = await Promise.all(
    sampleUrls(base).map(async ({ id, urls }) => {
      const takes = await Promise.all(
        urls.map(async (url) => {
          const res = await fetchImpl(url);
          if (!res.ok) throw new Error(`sample ${url}: ${res.status}`);
          const { pcm } = decodeWav(new Uint8Array(await res.arrayBuffer()));
          if (!pcm.length) throw new Error(`sample ${url}: empty`);
          return pcm;
        }),
      );
      return { id, takes };
    }),
  );
  const lens = {};
  for (const { id, takes } of items) {
    await save(id, wordById(id)?.ta || id, takes);
    lens[id] = takes[0].length;
  }
  setItem(storage, SAMPLE_KEY, '1');
  setItem(storage, SAMPLE_LENS_KEY, JSON.stringify(lens));
  return items.map((i) => i.id);
}

/**
 * Which recorded words still hold the sample voice. words: [{ id, refs: Float32Array[] }].
 * A sample word the parent has since re-recorded (first take changed) counts as their own.
 */
export function sampleIdsInUse(words, storage = defaultStorage()) {
  if (getItem(storage, SAMPLE_KEY) !== '1') return [];
  const lens = getJson(storage, SAMPLE_LENS_KEY);
  return (words || [])
    .filter((w) => SAMPLE_WORD_IDS.includes(w.id) && w.refs?.length > 0)
    .filter((w) => !lens || lens[w.id] == null || w.refs[0]?.length === lens[w.id])
    .map((w) => w.id);
}

/** Words in a sample-only session: short, so a first try takes about a minute. */
export const SAMPLE_SESSION_WORDS = 3;

/**
 * How a practice session treats the sample family. words: the recorded words, as for
 * sampleIdsInUse. Returns { sampleIds: Set of ids whose references are the sample voice
 * (the parent-voice checks are skipped for them: the reference is not the parent, so an
 * adult trying it with their own voice is expected), wordsPerSession: SAMPLE_SESSION_WORDS
 * when every recorded word is a sample word, else null (the normal session length) }.
 */
export function samplePlan(words, storage = defaultStorage()) {
  const sampleIds = new Set(sampleIdsInUse(words, storage));
  const recorded = (words || []).filter((w) => w.refs?.length > 0);
  const allSample = recorded.length > 0 && recorded.every((w) => sampleIds.has(w.id));
  return { sampleIds, wordsPerSession: allSample ? SAMPLE_SESSION_WORDS : null };
}

/** Deletes the words that still hold the sample voice and forgets the sample. Returns the ids deleted. */
export async function removeSampleFamily(words, { del = deleteWord, storage = defaultStorage() } = {}) {
  const ids = sampleIdsInUse(words, storage);
  for (const id of ids) await del(id);
  forgetSample(storage);
  return ids;
}

export function forgetSample(storage = defaultStorage()) {
  removeItem(storage, SAMPLE_KEY);
  removeItem(storage, SAMPLE_LENS_KEY);
}

// ---------- first run, child, consent ----------

export function isOnboarded(storage = defaultStorage()) {
  return getItem(storage, ONBOARDED_KEY) === '1';
}

export function markOnboarded(storage = defaultStorage()) {
  setItem(storage, ONBOARDED_KEY, '1');
}

/** The first-run setup shows again on the next visit (Settings: redo the questions). */
export function unmarkOnboarded(storage = defaultStorage()) {
  removeItem(storage, ONBOARDED_KEY);
}

// Words parents tend to say around a name ("அவன் பேரு கவின்", "her name is Kavya").
const NAME_FILLERS = new Set([
  'பேரு', 'பேர்', 'பெயர்', 'அவன்', 'அவள்', 'அவ', 'அவங்க', 'என்', 'எங்க', 'எங்கள்', 'பையன்',
  'பொண்ணு', 'குழந்தை', 'குட்டி', 'தான்', 'ஆகும்', 'my', 'name', 'is', 'his', 'her', 'our',
  'son', 'daughter', 'child', 'baby', 'the', "it's", 'its',
]);

/** The longest name the name inputs accept: their maxLength (UTF-16 units, as the browser counts). */
export const NAME_MAX = 40;

/**
 * The longest start of `s` that fits in `max` UTF-16 units without splitting a grapheme
 * (a Tamil letter with its vowel sign, an emoji with its modifier).
 */
export function cutGraphemes(s, max = NAME_MAX) {
  const str = String(s ?? '');
  if (str.length <= max) return str;
  let parts;
  try {
    parts = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str), (x) => x.segment);
  } catch {
    parts = [...str]; // no Intl.Segmenter: whole code points at least
  }
  let out = '';
  for (const g of parts) {
    if (out.length + g.length > max) break;
    out += g;
  }
  return out;
}

/** A tidy child's name from what was typed or dictated: fillers dropped, at most 3 words and NAME_MAX. */
export function cleanName(text) {
  const words = String(text ?? '')
    .normalize('NFC')
    .replace(/[\p{P}\p{S}\d]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((w) => !NAME_FILLERS.has(w.toLowerCase()));
  const name = (kept.length ? kept : words).slice(-3).join(' ');
  const capped = cutGraphemes(name, NAME_MAX).trim();
  // Latin names: capitalise each word ("kavya" → "Kavya").
  return capped.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** { name, ageYears? } or null. */
export function readChild(storage = defaultStorage()) {
  const c = getJson(storage, CHILD_KEY);
  if (!c || typeof c.name !== 'string' || !c.name.trim()) return null;
  const out = { name: c.name.trim() };
  if (Number.isFinite(c.ageYears) && c.ageYears > 0 && c.ageYears < 19) out.ageYears = c.ageYears;
  return out;
}

/** Saves the child's name (cleaned); an empty name removes the entry. Returns what was stored. */
export function saveChild({ name, ageYears } = {}, storage = defaultStorage()) {
  const clean = cleanName(name);
  if (!clean) {
    removeItem(storage, CHILD_KEY);
    return null;
  }
  const child = { name: clean };
  const age = Number(ageYears);
  if (ageYears != null && ageYears !== '' && Number.isFinite(age) && age > 0 && age < 19) child.ageYears = age;
  setItem(storage, CHILD_KEY, JSON.stringify(child));
  return child;
}

export function forgetChild(storage = defaultStorage()) {
  removeItem(storage, CHILD_KEY);
}

/** The stored consent if it is for the current consent text, else null. */
export function readConsent(storage = defaultStorage()) {
  const c = getJson(storage, CONSENT_KEY);
  if (!c || c.version !== CONSENT_VERSION || !c.at || Number.isNaN(Date.parse(c.at))) return null;
  if (c.method !== 'voice' && c.method !== 'tap') return null;
  return c;
}

export const hasConsent = (storage = defaultStorage()) => readConsent(storage) != null;

/** Records the parent's yes. method: 'voice' (said சரி) or 'tap' (pressed ✓). */
export function saveConsent(method, storage = defaultStorage(), now = new Date()) {
  const c = { at: now.toISOString(), method: method === 'voice' ? 'voice' : 'tap', version: CONSENT_VERSION };
  setItem(storage, CONSENT_KEY, JSON.stringify(c));
  return c;
}

export function withdrawConsent(storage = defaultStorage()) {
  removeItem(storage, CONSENT_KEY);
}

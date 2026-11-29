// Shared helpers for the therapist screen: PIN storage, the PIN-protected fetch, formatting,
// score bands, and the per-result flags the parent's app sends with each session.
import { WORDS } from '../../data/words.js';

export const PIN_KEY = 'vernacura.pin';
export const FAMILY_RE = /^\d{6}$/;
export const MAX_WORD_LIST = 80;
export const REPLY_MAX_MS = 60000;
export const EXPLAINER =
  "Scores compare the child's attempt with the parent's own recording. They support, not replace, your clinical judgement.";

// ---------- PIN ----------

export function readPin() {
  try {
    return sessionStorage.getItem(PIN_KEY) || '';
  } catch {
    return '';
  }
}

export function writePin(pin) {
  try {
    if (pin) sessionStorage.setItem(PIN_KEY, pin);
    else sessionStorage.removeItem(PIN_KEY);
  } catch {
    /* storage blocked: the PIN just won't survive a reload */
  }
}

export class AuthError extends Error {
  constructor() {
    super('Wrong PIN');
    this.code = 401;
  }
}

export function networkMessage(err) {
  if (err instanceof AuthError) return 'Wrong PIN';
  if (err && err.name === 'TypeError') return 'Could not reach the server. Check the connection and try again.';
  return (err && err.message) || 'Something went wrong. Please try again.';
}

export async function apiFetch(path, pin, opts = {}) {
  const headers = { 'x-therapist-pin': pin, ...(opts.headers || {}) };
  if (opts.body) headers['content-type'] = 'application/json';
  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) throw new AuthError();
  if (res.status === 404) {
    const e = new Error('Not found on the server.');
    e.code = 404;
    throw e;
  }
  if (!res.ok) throw new Error(`Server error (${res.status}). Please try again.`);
  return res;
}

// ---------- formatting ----------

export function fmtDateTime(v) {
  if (v == null || v === '') return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function fmtDay(t) {
  if (!t) return '—';
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function timeOf(v) {
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function durationLabel(start, end) {
  const ms = timeOf(end) - timeOf(start);
  if (!(ms > 0) || !timeOf(start)) return '';
  const min = Math.round(ms / 60000);
  return min < 1 ? 'under 1 min' : `${min} min`;
}

/** "3 words", "1 session". */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function truncate(text, maxChars) {
  const chars = Array.from(String(text));
  return chars.length > maxChars ? `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…` : chars.join('');
}

// ---------- scores ----------

export function bandOf(score) {
  if (!isNum(score)) return 'none';
  if (score >= 75) return 'high';
  if (score >= 50) return 'mid';
  return 'low';
}

export const BAND_COLOUR = { high: '#2f8f5b', mid: '#d4900f', low: '#d1483f', none: '#b9b3aa' };

export function resultsOf(session) {
  return Array.isArray(session && session.results) ? session.results.filter(Boolean) : [];
}

export function averageBest(results) {
  const bests = results.map((r) => r.best).filter(isNum);
  if (!bests.length) return null;
  return Math.round(bests.reduce((a, b) => a + b, 0) / bests.length);
}

export function wordInfo(r) {
  const w = WORDS.find((x) => x.id === r.wordId);
  return {
    label: r.label || (w && w.ta) || r.wordId || 'word',
    emoji: r.emoji || (w && w.emoji) || '',
    en: w ? w.en : '',
  };
}

export function groupByFamily(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const fam = s && s.family ? String(s.family) : 'unknown';
    if (!map.has(fam)) map.set(fam, []);
    map.get(fam).push(s);
  }
  const groups = [...map.entries()].map(([family, list]) => {
    const sorted = [...list].sort((a, b) => timeOf(b.startedAt) - timeOf(a.startedAt));
    return { family, sessions: sorted, latest: timeOf(sorted[0] && sorted[0].startedAt) };
  });
  return groups.sort((a, b) => b.latest - a.latest);
}

export function hasReply(s) {
  return Boolean(s && s.reply);
}

// ---------- flags sent with each result (all optional: absent means false) ----------

export const SAMPLE_LABEL = 'Sample voice (synthetic), not a real parent recording';
export const OVERRIDE_LABEL = 'parent marked correct';
export const MATCHED_LABEL = 'matched an earlier approved attempt';
export const FLAGS_EXPLAINER =
  'Parent marked correct: the parent said a try was right. It shows as 100 in All scores but is not counted in Best. ' +
  "Matched an earlier approved attempt: the best score came from comparing with one of the child's tries that the " +
  "parent approved before, not with the parent's own recording, so it can run high.";
export const RERECORD_ADVICE =
  "Ask the family to record the parent's own take of these words again, so the score compares with an adult model:";

/** The session was practised against the sample family's references (`sample: true`). */
const sessionSample = (session) => Boolean(session && session.sample === true);

/**
 * Whether one result was scored against the synthetic sample voice. Per-result `sampleVoice`
 * flags are used when the session carries any; a session marked `sample` without them counts
 * every result as sample.
 */
export function isSampleResult(r, session) {
  if (!r) return false;
  const results = resultsOf(session);
  if (results.some((x) => x.sampleVoice === true)) return r.sampleVoice === true;
  return r.sampleVoice === true || sessionSample(session);
}

/** 'all' | 'some' | 'none': how much of a session used the sample voice. */
export function sampleState(session) {
  const results = resultsOf(session);
  if (!results.length) return sessionSample(session) ? 'all' : 'none';
  const n = results.filter((r) => isSampleResult(r, session)).length;
  if (!n) return 'none';
  return n === results.length ? 'all' : 'some';
}

export const isOverride = (r) => Boolean(r && r.override === true);
export const isMatchedExtra = (r) => Boolean(r && r.matchedExtra === true);

/** First result for a word in a session (the trend keeps the first, too), or null. */
export function resultFor(session, wordId) {
  return resultsOf(session).find((r) => r.wordId === wordId) || null;
}

/**
 * Words whose best score came from an approved child attempt, across `sessions`, newest
 * first: [{ wordId, label, emoji, en, count, latest }].
 */
export function reRecordWords(sessions) {
  const map = new Map();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const t = timeOf(s && s.startedAt) || timeOf(s && s.createdAt);
    const seen = new Set();
    for (const r of resultsOf(s)) {
      if (!isMatchedExtra(r) || typeof r.wordId !== 'string' || seen.has(r.wordId)) continue;
      seen.add(r.wordId);
      const prev = map.get(r.wordId);
      const info = wordInfo(r);
      if (prev) {
        prev.count++;
        if (t > prev.latest) prev.latest = t;
      } else {
        map.set(r.wordId, { wordId: r.wordId, ...info, count: 1, latest: t });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.latest - a.latest || a.wordId.localeCompare(b.wordId));
}

/** Ids of words the family has practised with their own recording (sample-voice results left out). */
export function recordedWordIds(sessions) {
  const ids = new Set();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    for (const r of resultsOf(s)) {
      if (typeof r.wordId === 'string' && !isSampleResult(r, s)) ids.add(r.wordId);
    }
  }
  return ids;
}

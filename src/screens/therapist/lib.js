// Shared helpers for the therapist screen: PIN storage, the PIN-protected fetch, formatting,
// score bands and word lookup.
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

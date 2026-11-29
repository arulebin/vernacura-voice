// Spoken parent commands via the Web Speech API (Chrome's ta-IN recogniser, or en-IN in English
// mode), plus a pure matcher. Safe to import in Node: `window` is only touched inside functions.
import { appLang, recognitionLang } from '../data/lang.js';

/** The recogniser language for the app language: 'ta-IN' (Tamil mode) or 'en-IN' (English mode). */
export const listenLang = (lang = appLang()) => recognitionLang(lang);

// Tamil script, English as Chrome's ta-IN recogniser writes it in Tamil script, and English
// (what the en-IN recogniser returns in English mode). One lexicon serves both languages.
export const LEXICON = {
  next: ['அடுத்தது', 'அடுத்து', 'அடுத்த', 'நெக்ஸ்ட்', 'next'],
  again: ['மறுபடியும்', 'மறுபடி', 'இன்னொரு தடவ', 'இன்னொரு தடவை', 'திரும்ப', 'அகெய்ன்', 'again', 'repeat', 'one more time'],
  // Not "star": parents say it as praise, and "correct" permanently adds a reference.
  correct: ['கரெக்ட்', 'கரெக்ட்டு', 'correct'],
  pause: ['நிறுத்து', 'போதும்', 'ஸ்டாப்', 'stop', 'pause'],
  yes: ['சரி', 'ஆமா', 'ஆமாம்', 'ஓகே', 'ok', 'okay', 'yes', 'yeah', 'yep', 'எஸ்'],
  no: ['வேண்டாம்', 'வேணாம்', 'இல்ல', 'இல்லை', 'நோ', 'no', 'nope'],
  start: ['ஆரம்பி', 'ஆரம்பிக்கலாம்', 'ஸ்டார்ட்', 'start'],
};

const MAX_WORDS = 3;
const MIN_CONFIDENCE = 0.7;

/** NFC, lowercase, drop zero-width chars and punctuation/symbols, collapse spaces. */
export function normalise(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[​-‍⁠﻿­]/g, '')
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LATIN = /^[a-z0-9 ]+$/;
const isWordChar = (ch) => !!ch && /[\p{L}\p{N}\p{M}]/u.test(ch);
const isMark = (ch) => !!ch && /\p{M}/u.test(ch);

// Pre-normalised lexicon: [{ command, phrase, latin }]
const ENTRIES = Object.entries(LEXICON).flatMap(([command, phrases]) =>
  phrases.map((p) => {
    const phrase = normalise(p);
    return { command, phrase, latin: LATIN.test(phrase) };
  })
);

/**
 * Returns the command (one of `allowed`) the transcript asks for, or null.
 * Accepts only short utterances (≤ 3 words) containing a lexicon phrase. Latin phrases must be
 * whole words; Tamil phrases must start a word and may carry a suffix ("அடுத்ததுக்கு"), but may
 * not end mid-syllable. Overlapping matches keep the longest; two different commands → null.
 */
export function matchCommand(transcript, allowed = Object.keys(LEXICON)) {
  const text = normalise(transcript);
  if (!text) return null;
  if (text.split(' ').length > MAX_WORDS) return null;
  const allow = new Set(allowed || []);
  const hits = [];
  for (const { command, phrase, latin } of ENTRIES) {
    if (!allow.has(command)) continue;
    let from = 0;
    while (from <= text.length) {
      const at = text.indexOf(phrase, from);
      if (at < 0) break;
      from = at + 1;
      const end = at + phrase.length;
      const before = text[at - 1];
      const after = text[end];
      if (isWordChar(before)) continue; // must start a word
      if (latin ? isWordChar(after) : isMark(after)) continue;
      hits.push({ command, start: at, end, len: phrase.length });
    }
  }
  if (hits.length === 0) return null;
  // Drop any hit contained in a longer hit (e.g. "ஸ்டார்" inside "ஸ்டார்ட்").
  const kept = hits.filter(
    (h) => !hits.some((o) => o !== h && o.len > h.len && o.start <= h.start && o.end >= h.end)
  );
  const commands = new Set(kept.map((h) => h.command));
  return commands.size === 1 ? [...commands][0] : null;
}

function Recognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function speechSupported() {
  return !!Recognition();
}

// Only one recogniser at a time: Chrome errors ('aborted') if two overlap.
let active = null;
function abortActive() {
  if (active) {
    const a = active;
    active = null;
    try {
      a.cancel();
    } catch {
      /* ignore */
    }
  }
}

function safeStop(rec) {
  try {
    rec.onresult = rec.onerror = rec.onend = rec.onnomatch = null;
  } catch {
    /* ignore */
  }
  try {
    rec.stop();
  } catch {
    /* ignore */
  }
  try {
    rec.abort();
  } catch {
    /* ignore */
  }
}

/**
 * Listen once for a spoken command, in the app language unless `lang` is given. Never throws; resolves { command: null, heard: '' } on
 * timeout, no speech, error, or when speech recognition is unsupported.
 */
export function listenForCommand(allowed, { ms = 4000, lang = listenLang() } = {}) {
  return new Promise((resolve) => {
    const SR = Recognition();
    if (!SR) return resolve({ command: null, heard: '' });
    abortActive();
    let rec;
    let done = false;
    let heard = '';
    let timer = null;
    const finish = (command) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (active && active.rec === rec) active = null;
      if (rec) safeStop(rec);
      resolve({ command: command || null, heard });
    };
    try {
      rec = new SR();
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 5;
      rec.continuous = false;
      rec.onresult = (event) => {
        for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
          const result = event.results[i];
          for (let j = 0; j < result.length; j++) {
            const alt = result[j];
            const t = (alt && alt.transcript) || '';
            if (!t) continue;
            if (!heard) heard = t.trim();
            const conf = alt.confidence;
            if (conf && conf < MIN_CONFIDENCE) continue;
            const command = matchCommand(t, allowed);
            if (command) {
              heard = t.trim();
              return finish(command);
            }
          }
        }
      };
      rec.onerror = () => finish(null);
      rec.onnomatch = () => {};
      rec.onend = () => finish(null);
      active = { rec, cancel: () => finish(null) };
      timer = setTimeout(() => finish(null), Math.max(500, ms));
      rec.start();
    } catch {
      finish(null);
    }
  });
}

/** Cancel a listenForCommand in progress (resolves it with command null). */
export function stopListening() {
  abortActive();
}

let dictation = null;

/**
 * Continuous dictation with interim results. Restarts the recogniser when Chrome ends it, until
 * maxMs or stopDictation(). Resolves the final transcript; '' if unsupported. Never throws.
 */
export function dictate({ lang = listenLang(), maxMs = 60000, onPartial } = {}) {
  return new Promise((resolve) => {
    const SR = Recognition();
    if (!SR) return resolve('');
    if (dictation) dictation.stop();
    abortActive();
    const startedAt = Date.now();
    let finals = [];
    let interim = '';
    let stopped = false;
    let done = false;
    let rec = null;
    let maxTimer = null;
    let graceTimer = null;
    const text = () => [...finals, interim].map((s) => s.trim()).filter(Boolean).join(' ');
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(maxTimer);
      clearTimeout(graceTimer);
      if (rec) safeStop(rec);
      if (dictation && dictation.id === handle.id) dictation = null;
      resolve(text());
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try {
        rec && rec.stop(); // lets Chrome flush the last final result, then 'end' fires
      } catch {
        /* ignore */
      }
      graceTimer = setTimeout(finish, 1500);
    };
    const handle = { id: Symbol('dictation'), stop };
    dictation = handle;
    const begin = () => {
      if (stopped || done) return finish();
      try {
        rec = new SR();
        rec.lang = lang;
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.onresult = (event) => {
          let pending = '';
          for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
            const r = event.results[i];
            const t = (r[0] && r[0].transcript) || '';
            if (r.isFinal) finals.push(t);
            else pending += t;
          }
          interim = pending;
          if (onPartial) {
            try {
              onPartial(text());
            } catch {
              /* UI callback errors must not kill dictation */
            }
          }
        };
        rec.onerror = (e) => {
          const fatal = ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'];
          if (e && fatal.includes(e.error)) stop();
        };
        rec.onend = () => {
          if (interim) {
            finals.push(interim); // Chrome sometimes ends without finalising the last words
            interim = '';
          }
          if (stopped || Date.now() - startedAt >= maxMs) return finish();
          setTimeout(begin, 150);
        };
        rec.start();
      } catch {
        if (Date.now() - startedAt >= maxMs || stopped) finish();
        else setTimeout(begin, 300);
      }
    };
    maxTimer = setTimeout(stop, maxMs);
    begin();
  });
}

/** End a dictate() in progress; it resolves with what was heard. */
export function stopDictation() {
  if (dictation) dictation.stop();
}

// The app's voice: pre-generated clips in the app language (Tamil: public/audio/<id>.mp3,
// English: public/audio/en/<id>.mp3), with speechSynthesis (ta-IN / en-IN) and then a short
// silent pause as fallbacks. say() always resolves; the UI shows the text anyway.
import { PHRASES } from '../data/phrases.js';
import { tryPlayUrl } from '../audio/player.js';
import { appLang, normaliseLang } from '../data/lang.js';

const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';
const FALLBACK_PAUSE_MS = 1200;

export function phraseText(id, lang = 'ta') {
  const p = PHRASES[id];
  if (!p) return '';
  return p[lang] || p.ta || '';
}

/** The pre-recorded clip of a phrase: Tamil at audio/<id>.mp3, English at audio/en/<id>.mp3. */
export function audioUrl(id, lang = 'ta') {
  return normaliseLang(lang) === 'en' ? `${BASE}audio/en/${id}.mp3` : `${BASE}audio/${id}.mp3`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The browser voice for a language: ta-IN (or any ta) for Tamil, en-IN (or any en) for English. */
export function pickVoice(voices, lang = 'ta') {
  const code = normaliseLang(lang);
  const list = voices || [];
  const exact = new RegExp(`^${code}[-_]IN$`, 'i');
  const any = new RegExp(`^${code}\\b`, 'i');
  return list.find((v) => exact.test(v.lang)) || list.find((v) => any.test(v.lang)) || null;
}

function browserVoice(lang) {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  return pickVoice(window.speechSynthesis.getVoices() || [], lang);
}

function synthesize(text, lang) {
  return new Promise((resolve) => {
    const voice = browserVoice(lang);
    if (!voice || !text) return resolve(false);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    // Chrome sometimes never fires onend; allow ~150 ms per character plus slack.
    const timer = setTimeout(() => {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
      finish(true);
    }, 2000 + text.length * 150);
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 0.9;
      u.onend = () => finish(true);
      u.onerror = () => finish(false);
      window.speechSynthesis.speak(u);
    } catch {
      finish(false);
    }
  });
}

/** Speak a phrase by id in the app language (or `lang`). Resolves when done (never rejects). */
export async function say(id, lang = appLang()) {
  const text = phraseText(id, lang);
  try {
    if (PHRASES[id] && (await tryPlayUrl(audioUrl(id, lang)))) return;
  } catch {
    /* fall through */
  }
  try {
    if (await synthesize(text, lang)) return;
  } catch {
    /* fall through */
  }
  await wait(FALLBACK_PAUSE_MS);
}

/** Warm the HTTP cache so the first say() of each phrase starts instantly. */
export function preloadSpeech(ids = Object.keys(PHRASES), lang = appLang()) {
  if (typeof fetch === 'undefined') return Promise.resolve();
  return Promise.allSettled(ids.map((id) => fetch(audioUrl(id, lang)).then((r) => r.blob()))).then(() => {});
}

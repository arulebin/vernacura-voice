// The app's voice: pre-generated Tamil clips (public/audio/<id>.mp3), with speechSynthesis and
// then a short silent pause as fallbacks. say() always resolves; the UI shows the text anyway.
import { PHRASES } from '../data/phrases.js';
import { tryPlayUrl } from '../audio/player.js';

const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';
const FALLBACK_PAUSE_MS = 1200;

export function phraseText(id, lang = 'ta') {
  const p = PHRASES[id];
  if (!p) return '';
  return p[lang] || p.ta || '';
}

export function audioUrl(id) {
  return `${BASE}audio/${id}.mp3`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function tamilVoice() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find((v) => /^ta[-_]IN$/i.test(v.lang)) || voices.find((v) => /^ta\b/i.test(v.lang)) || null
  );
}

function synthesize(text) {
  return new Promise((resolve) => {
    const voice = tamilVoice();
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

/** Speak a phrase by id. Resolves when done (never rejects). */
export async function say(id) {
  const text = phraseText(id, 'ta');
  try {
    if (PHRASES[id] && (await tryPlayUrl(audioUrl(id)))) return;
  } catch {
    /* fall through */
  }
  try {
    if (await synthesize(text)) return;
  } catch {
    /* fall through */
  }
  await wait(FALLBACK_PAUSE_MS);
}

/** Warm the HTTP cache so the first say() of each phrase starts instantly. */
export function preloadSpeech(ids = Object.keys(PHRASES)) {
  if (typeof fetch === 'undefined') return Promise.resolve();
  return Promise.allSettled(ids.map((id) => fetch(audioUrl(id)).then((r) => r.blob()))).then(() => {});
}

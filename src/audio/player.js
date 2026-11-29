// Browser playback: recorded PCM (via a WAV blob in an <audio> element, so playbackRate keeps the
// pitch), short beeps (WebAudio), and URLs. Every promise settles: they resolve when playback ends,
// and also resolve (with a console warning) on errors or after a timeout so a hands-free flow can
// never hang on audio.
import { encodeWav } from './wav.js';
import { TARGET_RATE } from './dsp.js';

const SLACK_MS = 2500; // timeout margin beyond the expected duration
let current = null; // the element playing now, so stopPlayback() can end it

function setPreservesPitch(audio) {
  audio.preservesPitch = true;
  audio.mozPreservesPitch = true;
  audio.webkitPreservesPitch = true;
}

/**
 * Play an <audio> source and settle when it ends. Resolves true when it played to the end (or was
 * stopped), false on error / blocked autoplay / timeout.
 */
function playElement(src, { rate = 1, expectedMs, loadTimeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    let audio;
    try {
      audio = new Audio();
    } catch {
      return resolve(false);
    }
    let done = false;
    let timer = null;
    const finish = (ok, why) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      audio.onended = audio.onerror = audio.onloadedmetadata = null;
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
      if (current && current.audio === audio) current = null;
      if (!ok && why) console.warn('[player]', why, typeof src === 'string' ? src.slice(0, 80) : '');
      resolve(ok);
    };
    const arm = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(false, 'playback timed out'), ms);
    };
    stopPlayback();
    current = { audio, stop: () => finish(true) };
    setPreservesPitch(audio);
    audio.preload = 'auto';
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false, 'audio error');
    audio.onloadedmetadata = () => {
      const d = audio.duration;
      if (Number.isFinite(d) && d > 0) arm((d * 1000) / rate + SLACK_MS);
    };
    arm(expectedMs != null ? expectedMs + SLACK_MS : loadTimeoutMs);
    audio.src = src;
    audio.playbackRate = rate;
    setPreservesPitch(audio); // some browsers reset these on src change
    try {
      const p = audio.play();
      if (p && p.catch) p.catch((e) => finish(false, `play() rejected: ${e && e.name}`));
    } catch (e) {
      finish(false, `play() threw: ${e && e.name}`);
    }
  });
}

/**
 * Play mono PCM (16 kHz). `rate` changes speed with pitch preserved (0.8 for the slow cue);
 * `startMs`/`durationMs` play only a window (e.g. the first 300 ms as a first-sound cue).
 */
export async function playPcm(f32, { rate = 1, startMs = 0, durationMs } = {}) {
  if (!f32 || !f32.length) return;
  const sr = TARGET_RATE;
  const from = Math.max(0, Math.min(f32.length, Math.round((startMs * sr) / 1000)));
  const to = durationMs != null ? Math.min(f32.length, from + Math.round((durationMs * sr) / 1000)) : f32.length;
  if (to <= from) return;
  let slice = f32.subarray(from, to);
  if (from > 0 || to < f32.length) slice = fadeEdges(slice, sr); // avoid clicks at cut points
  const url = URL.createObjectURL(new Blob([encodeWav(slice, sr)], { type: 'audio/wav' }));
  try {
    await playElement(url, { rate, expectedMs: ((to - from) / sr) * 1000 / rate });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function fadeEdges(slice, sr, ms = 8) {
  const out = Float32Array.from(slice);
  const n = Math.min(Math.round((sr * ms) / 1000), Math.floor(out.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

/** Play an audio URL to the end. */
export async function playUrl(url) {
  await playElement(url);
}

/** Like playUrl but tells you whether it actually played (used by speak.js for its fallback). */
export function tryPlayUrl(url) {
  return playElement(url);
}

/** End whatever <audio> playback is in progress (its promise resolves). */
export function stopPlayback() {
  if (current) current.stop();
}

let ctx = null;
function audioContext() {
  if (ctx && ctx.state !== 'closed') return ctx;
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  ctx = AC ? new AC() : null;
  return ctx;
}

/** Call from a user tap so later beeps can play without a gesture (Chrome autoplay policy). */
export async function unlockAudio() {
  const c = audioContext();
  if (c && c.state === 'suspended') {
    try {
      await c.resume();
    } catch {
      /* ignore */
    }
  }
}

/** A gentle 880 Hz beep. */
export async function beep(ms = 200) {
  const c = audioContext();
  if (!c) return;
  try {
    if (c.state === 'suspended') await Promise.race([c.resume(), wait(500)]);
    const t0 = c.currentTime + 0.01;
    const dur = Math.max(0.05, ms / 1000);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.3, t0 + 0.015);
    gain.gain.setValueAtTime(0.3, t0 + Math.max(0.016, dur - 0.05));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(c.destination);
    await new Promise((resolve) => {
      const safety = setTimeout(resolve, ms + 500);
      osc.onended = () => {
        clearTimeout(safety);
        resolve();
      };
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    });
    osc.disconnect();
    gain.disconnect();
  } catch (e) {
    console.warn('[player] beep failed', e);
    await wait(ms);
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

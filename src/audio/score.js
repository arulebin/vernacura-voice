// Scores a child's attempt against the parent's reference recordings.
// No speech-to-text runs on the child: the comparison is sound-to-sound, so
// the family's own dialect is the target and never counts as an error.

import { mfcc, mfccWarped } from './mfcc.js';
import { dtw } from './dtw.js';
import { trimSilence, durationOf, medianPitch, TARGET_RATE } from './dsp.js';

// Distance -> score mapping, tuned in scripts/calibrate.mjs on Tamil speech
// from 16 TTS voices with child-like (pitch + formant raised) copies.
// At or below `good` scores 100; at or above `bad` scores 0. Fitted so a
// different word scores 75+ about 4% of the time and 50+ about 12%
// (counting the hardest, same-voice-model pairs); the same word said by a
// different speaker scores 50+ about 73% of the time.
export const SCORING = { good: 2.09, bad: 3.0 };

export const LIMITS = {
  minSeconds: 0.15, // less speech than this is a click or cough, not a word
  maxLengthRatio: 3, // longer than 3x the reference is crying, babble or chatter
};

// Vocal-tract-length warps tried on the attempt (see mfcc.js). 1 = same size
// as the parent (a 2nd parent take, or an approved attempt used as a
// reference); 1.5 = a small child against a deep adult voice.
export const WARPS = [1, 1.1, 1.2, 1.3, 1.4, 1.5];

/** Speech-only length (no silence padding), used for the length limits. */
const speechSeconds = (pcm, rate) => durationOf(trimSilence(pcm, rate, { padMs: 0 }), rate);

/** Pre-computes what scoring needs from one parent recording. */
export function prepareReference(pcm, rate = TARGET_RATE) {
  const trimmed = trimSilence(pcm, rate);
  return {
    pcm: trimmed,
    feats: mfcc(trimmed, rate),
    duration: speechSeconds(pcm, rate),
    pitch: medianPitch(trimmed, rate),
  };
}

export const distanceToScore = (d) => {
  const { good, bad } = SCORING;
  const s = (100 * (bad - d)) / (bad - good);
  return Math.round(Math.max(0, Math.min(100, s)));
};

/** Features of a (trimmed) attempt at every warp in WARPS. */
export const attemptFeatures = (trimmedPcm, rate = TARGET_RATE) => mfccWarped(trimmedPcm, rate, WARPS);

/** Best (lowest) DTW distance between any warp of the attempt and any reference. */
export function matchDistance(warpedFeats, refs) {
  let distance = Infinity;
  for (const ref of refs) for (const feats of warpedFeats) distance = Math.min(distance, dtw(feats, ref.feats).distance);
  return distance;
}

/**
 * @param attemptPcm Float32Array at 16 kHz
 * @param refs array of prepareReference() results (parent takes + approved attempts)
 * @returns {status:'ok'|'too_short'|'too_long', score?, distance?, pitch, duration, pcm?}
 *   duration = seconds of speech (silence trimmed, no padding); pcm = trimmed attempt
 */
export function scoreAttempt(attemptPcm, refs, rate = TARGET_RATE) {
  const trimmed = trimSilence(attemptPcm, rate);
  const duration = speechSeconds(attemptPcm, rate);
  const pitch = medianPitch(trimmed, rate);
  if (duration < LIMITS.minSeconds) return { status: 'too_short', duration, pitch };
  // Against the longest reference, so a short parent take does not turn a
  // slow but real attempt into an "odd sound".
  const refDuration = Math.max(0.3, ...refs.map((r) => r.duration));
  if (duration > LIMITS.maxLengthRatio * refDuration) {
    return { status: 'too_long', duration, pitch };
  }
  const distance = matchDistance(attemptFeatures(trimmed, rate), refs);
  return { status: 'ok', score: distanceToScore(distance), distance, duration, pitch, pcm: trimmed };
}

/** True when the attempt sounds like an adult talking over the child. */
export function looksLikeParent(attemptPitch, parentPitch, factor = 1.2) {
  if (!attemptPitch || !parentPitch) return false;
  return attemptPitch < parentPitch * factor;
}

/** Feedback band for a score, matching the spoken lines in phrases.js. */
export function band(score, previousBest) {
  if (score >= 75) return 'great';
  if (score >= 50) return previousBest != null && score > previousBest ? 'better' : 'good';
  return 'cue';
}

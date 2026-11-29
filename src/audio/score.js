// Scores a child's attempt against the parent's reference recordings.
// No speech-to-text runs on the child: the comparison is sound-to-sound, so
// the family's own dialect is the target and never counts as an error.
//
// Two scores are computed (constants fitted by scripts/calibrate.mjs on
// synthetic Tamil TTS speech, see docs/calibration-summary.json):
// - absolute: the best DTW distance to the target word's references, mapped
//   linearly to 0-100 (SCORING).
// - cohort: how much closer the attempt is to the target than to the parent's
//   OTHER recorded words. margin = (d_c - d_t) / d_c, where d_t is the target
//   distance and d_c the mean of the 3 smallest distances to other words,
//   mapped to 0-100 with constants that depend on how many other words there
//   are (COHORT.bySize). It needs at least COHORT.minWords other words; with
//   fewer it falls back to the absolute score.
// On held-out calibration voices and words, the cohort score separated same
// from different words better (ROC AUC 0.945 vs 0.922) at the same
// false-pass rate, so it is the default when a cohort is passed.

import { mfcc, mfccWarped } from './mfcc.js';
import { dtw } from './dtw.js';
import { trimSilence, durationOf, medianPitch, TARGET_RATE } from './dsp.js';

// Absolute mapping: distance at or below `good` scores 100, at or above
// `bad` scores 0. Fitted so a different word (said by any of the calibration
// voices, near-copies included) scores 75+ about 4% of the time and 50+ about
// 12%; for genuinely different speakers that is about 1.5% and 7.5%.
export const SCORING = { good: 2.09, bad: 3.0 };

// Cohort mapping: margin at or above `good` scores 100, at or below `bad`
// scores 0. Fitted so a different word the parent has NOT recorded, said by a
// different speaker, scores 75+ about 1.5% and 50+ about 7.5% of the time
// (the absolute score's rates on the same pairs). A smaller cohort gives
// larger margins, so the constants are per cohort size (`n` other words),
// interpolated in between and clamped outside.
// `warps`: 'all' lets each other word use its own best warp (default, more
// accurate); 'target' measures them at the warp that fitted the target best
// (cheaper). `good`/`bad` are the 19-word 'all' constants.
export const COHORT = {
  k: 3,
  minWords: 8, // below 8 other words the cohort did no better than absolute
  warps: 'all',
  good: 0.146,
  bad: -0.119,
  bySize: {
    all: [
      { n: 5, good: 0.231, bad: -0.043 }, { n: 8, good: 0.195, bad: -0.076 }, { n: 10, good: 0.188, bad: -0.093 },
      { n: 14, good: 0.159, bad: -0.103 }, { n: 19, good: 0.146, bad: -0.119 },
    ],
    target: [
      { n: 5, good: 0.265, bad: 0.007 }, { n: 8, good: 0.223, bad: -0.025 }, { n: 10, good: 0.218, bad: -0.05 },
      { n: 14, good: 0.19, bad: -0.061 }, { n: 19, good: 0.17, bad: -0.069 },
    ],
  },
};

// Which score `score` reports when a usable cohort is passed (both are always returned).
export const DEFAULT_METHOD = 'cohort';

// Feature options used for references and attempts (see mfcc.js). Deltas
// were tested (weight 0.5 and 1) and left off: +0.003 AUC at most.
export const FEATURES = { deltas: 0 };

// `uncertain` when the score is within `band` of the 50 pass mark. Flagging
// the most extreme warp (1.5) as well was tested and left off: it flagged a
// further ~11% of attempts without lowering the false-pass rate.
export const UNCERTAIN = { band: 8, flagExtremeWarp: false };

// looksLikeSameVoice(): best warp 1.0 and target distance below this. Parent
// re-takes scored 0.80-1.43, child-like attempts at warp 1.0 scored 2.05+.
export const SAME_VOICE = { maxDistance: 1.74 };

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
export function prepareReference(pcm, rate = TARGET_RATE, features = FEATURES) {
  const trimmed = trimSilence(pcm, rate);
  return {
    pcm: trimmed,
    feats: mfcc(trimmed, rate, features),
    duration: speechSeconds(pcm, rate),
    pitch: medianPitch(trimmed, rate),
  };
}

const clamp100 = (s) => Math.round(Math.max(0, Math.min(100, s)));

export const distanceToScore = (d, { good, bad } = SCORING) => clamp100((100 * (bad - d)) / (bad - good));

export const marginToScore = (m, { good, bad } = COHORT) => clamp100((100 * (m - bad)) / (good - bad));

/** Cohort constants for `n` other words (COHORT.bySize, linear in between, clamped outside). */
export function cohortConstants(n, warps = COHORT.warps) {
  const table = COHORT.bySize[warps] || COHORT.bySize.all;
  if (n <= table[0].n) return table[0];
  for (let i = 1; i < table.length; i++) {
    const hi = table[i];
    if (n <= hi.n) {
      const lo = table[i - 1];
      const t = (n - lo.n) / (hi.n - lo.n);
      return { n, good: lo.good + t * (hi.good - lo.good), bad: lo.bad + t * (hi.bad - lo.bad) };
    }
  }
  return table[table.length - 1];
}

/** Features of a (trimmed) attempt at every warp in WARPS. */
export const attemptFeatures = (trimmedPcm, rate = TARGET_RATE, features = FEATURES) =>
  mfccWarped(trimmedPcm, rate, WARPS, features);

/** Best DTW match over every warp of the attempt and every reference. */
export function bestMatch(warpedFeats, refs) {
  let distance = Infinity;
  let warpIndex = 0;
  let refIndex = 0;
  refs.forEach((ref, r) => {
    for (let w = 0; w < warpedFeats.length; w++) {
      const d = dtw(warpedFeats[w], ref.feats).distance;
      if (d < distance) {
        distance = d;
        warpIndex = w;
        refIndex = r;
      }
    }
  });
  return { distance, warpIndex, warp: WARPS[warpIndex], refIndex };
}

/** Best (lowest) DTW distance between any warp of the attempt and any reference. */
export const matchDistance = (warpedFeats, refs) => bestMatch(warpedFeats, refs).distance;

/** Mean of the k smallest values. */
export function meanSmallest(values, k = COHORT.k) {
  const s = [...values].sort((a, b) => a - b).slice(0, k);
  return s.reduce((a, b) => a + b, 0) / s.length;
}

/** margin = (d_c - d_t) / d_c; positive when the target is the closest word. */
export function cohortMargin(targetDistance, otherWordDistances, k = COHORT.k) {
  const dc = meanSmallest(otherWordDistances, k);
  return dc > 0 && Number.isFinite(dc) ? (dc - targetDistance) / dc : 0;
}

/**
 * Distance from the attempt to each other word: the minimum over that word's
 * refs and over `featsList` (one feature sequence per warp to try).
 */
export function cohortDistances(featsList, cohort) {
  return cohort.map((wordRefs) => {
    let d = Infinity;
    for (const ref of wordRefs) for (const f of featsList) d = Math.min(d, dtw(f, ref.feats).distance);
    return d;
  });
}

/** True when the score is close enough to the pass mark (or the warp extreme enough) to be unsure. */
export function isUncertain(score, warp, u = UNCERTAIN) {
  if (Math.abs(score - 50) <= u.band) return true;
  return Boolean(u.flagExtremeWarp) && warp === WARPS[WARPS.length - 1];
}

/**
 * @param attemptPcm Float32Array at 16 kHz
 * @param refs array of prepareReference() results (parent takes + approved attempts)
 * @param opts.cohort optional: the parent's OTHER words, one array of
 *   prepareReference() results per word. Needs >= COHORT.minWords words.
 * @param opts.method 'cohort' | 'absolute': which score `score` reports
 *   when the cohort is usable (default DEFAULT_METHOD).
 * @param opts.cohortWarps 'target' | 'all' (default COHORT.warps).
 *   A ref with `extra: true` (an approved child attempt) is used for scoring
 *   but never makes looksLikeSameVoice() true.
 * @returns {status:'ok'|'too_short'|'too_long', score?, distance?, pitch, duration, pcm?,
 *   absScore?, margin?, cohortUsed?, cohortSize?, bestWarp?, uncertain?, bestRefExtra?}
 *   duration = seconds of speech (silence trimmed, no padding); pcm = trimmed attempt;
 *   distance = best distance to the target; absScore = absolute score;
 *   margin = cohort margin (null without a usable cohort); cohortUsed = whether
 *   `score` is the cohort score; cohortSize = other words passed (non-empty);
 *   bestWarp = the vocal-tract warp of the best match (1 = no warp);
 *   uncertain = too close to the pass mark to trust (see UNCERTAIN).
 */
export function scoreAttempt(attemptPcm, refs, rate = TARGET_RATE, opts = {}) {
  const { cohort = null, method = DEFAULT_METHOD, features = FEATURES, cohortWarps = COHORT.warps } = opts;
  const trimmed = trimSilence(attemptPcm, rate);
  const duration = speechSeconds(attemptPcm, rate);
  const pitch = medianPitch(trimmed, rate);
  if (duration < LIMITS.minSeconds) return { status: 'too_short', duration, pitch };
  // Against the longest reference, so a short parent take does not turn a
  // slow but real attempt into an "odd sound".
  // At least 0.5 s: a parent's quick syllable (மா) must not make a child's stretched one "too long".
  const refDuration = Math.max(0.5, ...refs.map((r) => r.duration));
  if (duration > LIMITS.maxLengthRatio * refDuration) {
    return { status: 'too_long', duration, pitch };
  }
  const warped = attemptFeatures(trimmed, rate, features);
  const { distance, warpIndex, warp, refIndex } = bestMatch(warped, refs);
  const absScore = distanceToScore(distance);
  // Only well-formed words count: arrays of prepareReference() results with features.
  const usable = Array.isArray(cohort)
    ? cohort.filter(Array.isArray).map((w) => w.filter((r) => r && Array.isArray(r.feats) && r.feats.length > 0)).filter((w) => w.length > 0)
    : [];
  let margin = null;
  if (usable.length >= COHORT.minWords && Number.isFinite(distance)) {
    try {
      const featsList = cohortWarps === 'all' ? warped : [warped[warpIndex]];
      margin = cohortMargin(distance, cohortDistances(featsList, usable));
    } catch {
      margin = null; // the optional cohort must never break scoring: fall back to absolute
    }
  }
  const cohortUsed = margin !== null && method === 'cohort';
  const score = cohortUsed ? marginToScore(margin, cohortConstants(usable.length, cohortWarps)) : absScore;
  return {
    status: 'ok', score, distance, duration, pitch, pcm: trimmed,
    absScore, margin, cohortUsed, cohortSize: usable.length, bestWarp: warp, uncertain: isUncertain(score, warp),
    // The best match was a reference marked `extra` (an approved child attempt).
    bestRefExtra: Boolean(refs[refIndex]?.extra),
  };
}

/** True when the attempt sounds like an adult talking over the child. */
export function looksLikeParent(attemptPitch, parentPitch, factor = 1.2) {
  if (!attemptPitch || !parentPitch) return false;
  return attemptPitch < parentPitch * factor;
}

/**
 * True when a scored attempt is most likely the parent's own voice (saying the
 * word again over the child): no vocal-tract warp was needed and it is almost
 * as close to the references as a second parent take. Independent of pitch.
 */
export function looksLikeSameVoice(result, maxDistance = SAME_VOICE.maxDistance) {
  if (!result || result.status !== 'ok' || result.bestRefExtra) return false;
  return result.bestWarp === 1 && result.distance < maxDistance;
}

/** Feedback band for a score, matching the spoken lines in phrases.js. */
export function band(score, previousBest) {
  if (score >= 75) return 'great';
  if (score >= 50) return previousBest != null && score > previousBest ? 'better' : 'good';
  return 'cue';
}

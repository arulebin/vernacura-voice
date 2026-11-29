// Scoring engine tests: pure signal processing, no network, no calibration files.
//   node --test test/engine.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resample, rmsDb, trimSilence, medianPitch, concat, durationOf, TARGET_RATE } from '../src/audio/dsp.js';
import { mfcc, withDeltas } from '../src/audio/mfcc.js';
import { dtw } from '../src/audio/dtw.js';
import {
  prepareReference, scoreAttempt, looksLikeParent, looksLikeSameVoice, band, SCORING, COHORT, WARPS, UNCERTAIN,
  cohortMargin, cohortConstants, isUncertain, marginToScore, meanSmallest, DEFAULT_METHOD,
} from '../src/audio/score.js';

const RATE = TARGET_RATE;

const sine = (hz, seconds, amp = 0.5, rate = RATE) => {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
};

const silence = (seconds, rate = RATE) => new Float32Array(Math.round(seconds * rate));

/** Harmonic tone (like a voiced vowel) at f0 with 1/k harmonic roll-off. */
const harmonic = (f0, seconds, amp = 0.3) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let k = 1; f0 * k < 4000; k++) {
    for (let i = 0; i < out.length; i++) out[i] += ((amp / k) * Math.sin((2 * Math.PI * f0 * k * i) / RATE));
  }
  return out;
};

// Vowel formants (Hz), roughly adult values.
const VOWELS = { a: [750, 1250, 2600], i: [300, 2300, 3000], u: [320, 800, 2400], e: [480, 1900, 2600], o: [500, 900, 2500] };

/**
 * A synthetic "word": voiced segments, each a harmonic source shaped by
 * resonances at the vowel's formants. Phase runs on across segments so there
 * are no clicks. `stretch` slows the whole word down, as a child might.
 */
function synthWord(vowels, { f0 = 140, segSeconds = 0.18, stretch = 1, formantScale = 1, seed = 1 } = {}) {
  const segLen = Math.round(segSeconds * stretch * RATE);
  const out = new Float32Array(segLen * vowels.length);
  let rnd = seed;
  const noise = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647 - 0.5) * 0.002;
  for (let s = 0; s < vowels.length; s++) {
    const formants = VOWELS[vowels[s]].map((f) => f * formantScale);
    const gains = [];
    for (let k = 1; f0 * k < 7000; k++) {
      const h = f0 * k;
      let g = 0;
      for (const f of formants) g += 1 / (1 + ((h - f) / 90) ** 2);
      gains.push(g / k ** 0.5);
    }
    for (let i = 0; i < segLen; i++) {
      const n = s * segLen + i;
      let v = 0;
      for (let k = 0; k < gains.length; k++) v += gains[k] * Math.sin((2 * Math.PI * f0 * (k + 1) * n) / RATE);
      out[n] = 0.08 * v + noise();
    }
  }
  // 10 ms fade in/out
  const fade = Math.round(0.01 * RATE);
  for (let i = 0; i < fade; i++) {
    out[i] *= i / fade;
    out[out.length - 1 - i] *= i / fade;
  }
  return out;
}

const pad = (pcm, before = 0.3, after = 0.3) => concat([silence(before), pcm, silence(after)]);

// ---------------------------------------------------------------- dsp

test('resample changes length by the rate ratio', () => {
  const x = sine(440, 1, 0.5, 48000);
  assert.equal(resample(x, 48000, 16000).length, 16000);
  assert.equal(resample(sine(440, 1, 0.5, 44100), 44100, 16000).length, 16000);
  assert.equal(resample(x, 48000, 48000).length, x.length);
});

test('resample keeps a low tone intact', () => {
  const y = resample(sine(200, 0.5, 0.5, 48000), 48000);
  assert.ok(Math.abs(rmsDb(y) - rmsDb(sine(200, 0.5))) < 0.2);
});

test('rmsDb of a known sine and of silence', () => {
  // RMS of a sine with amplitude A is A/sqrt(2): 0.5 -> -9.03 dBFS
  assert.ok(Math.abs(rmsDb(sine(1000, 1, 0.5)) - 20 * Math.log10(0.5 / Math.SQRT2)) < 0.05);
  assert.ok(Math.abs(rmsDb(sine(1000, 1, 1)) - -3.01) < 0.05);
  assert.ok(rmsDb(silence(0.5)) < -150);
  // start/end window
  const x = concat([silence(0.5), sine(500, 0.5, 0.5)]);
  assert.ok(rmsDb(x, 0, 8000) < -150);
  assert.ok(Math.abs(rmsDb(x, 8000, 16000) - -9.03) < 0.1);
});

test('trimSilence removes leading and trailing padding', () => {
  const word = sine(300, 0.5, 0.3);
  const padded = pad(word, 0.6, 0.8);
  const trimmed = trimSilence(padded, RATE);
  const d = durationOf(trimmed);
  // keeps the word plus at most ~60 ms pad each side plus one 20 ms frame
  assert.ok(d >= 0.48 && d <= 0.5 + 0.16 + 0.04, `duration ${d}`);
  assert.equal(trimSilence(silence(1), RATE).length, 0);
});

test('trimSilence ignores low background noise', () => {
  let r = 7;
  const noise = (s) => Float32Array.from({ length: Math.round(s * RATE) }, () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 0.002);
  const x = concat([noise(0.5), sine(250, 0.4, 0.4), noise(0.5)]);
  const d = durationOf(trimSilence(x, RATE));
  assert.ok(d < 0.6, `duration ${d}`);
});

test('medianPitch finds 200 Hz and 300 Hz harmonic tones within 5%', () => {
  for (const f0 of [200, 300]) {
    const p = medianPitch(harmonic(f0, 0.6), RATE);
    assert.ok(Math.abs(p - f0) / f0 < 0.05, `${f0} Hz -> ${p}`);
  }
  const p = medianPitch(synthWord(['a', 'i'], { f0: 280 }), RATE);
  assert.ok(Math.abs(p - 280) / 280 < 0.05, `synth word 280 Hz -> ${p}`);
});

test('medianPitch returns 0 for silence', () => {
  assert.equal(medianPitch(silence(0.5), RATE), 0);
});

test('concat and durationOf', () => {
  const c = concat([new Float32Array([1, 2]), new Float32Array([3])]);
  assert.deepEqual(Array.from(c), [1, 2, 3]);
  assert.equal(durationOf(new Float32Array(8000)), 0.5);
});

// ---------------------------------------------------------------- mfcc

test('mfcc has one frame per 10 ms hop and a fixed width', () => {
  const x = synthWord(['a', 'i', 'u']);
  const feats = mfcc(x, RATE);
  assert.equal(feats.length, Math.floor((x.length - 400) / 160) + 1);
  const width = feats[0].length;
  assert.ok(width >= 8, `width ${width}`);
  for (const f of feats) assert.equal(f.length, width);
  for (const f of feats) for (const v of f) assert.ok(Number.isFinite(v));
  assert.deepEqual(mfcc(new Float32Array(100), RATE), []);
});

test('mfcc static coefficients are mean/variance normalised', () => {
  const feats = mfcc(synthWord(['a', 'i', 'u', 'e']), RATE);
  const statics = 8; // the first coefficients are always the CMVN'd cepstra
  for (let d = 0; d < statics; d++) {
    let mean = 0;
    for (const f of feats) mean += f[d];
    mean /= feats.length;
    let v = 0;
    for (const f of feats) v += (f[d] - mean) ** 2;
    v /= feats.length;
    assert.ok(Math.abs(mean) < 1e-4, `dim ${d} mean ${mean}`);
    assert.ok(Math.abs(v - 1) < 0.01, `dim ${d} var ${v}`);
  }
});

test('mfcc ignores loudness (c0 dropped + CMVN)', () => {
  const x = synthWord(['a', 'u']);
  const quiet = x.map((v) => v * 0.1);
  assert.ok(dtw(mfcc(x, RATE), mfcc(quiet, RATE)).distance < 1e-3);
});

// ---------------------------------------------------------------- dtw

test('dtw of a sequence with itself is 0', () => {
  const a = mfcc(synthWord(['a', 'i', 'u']), RATE);
  const r = dtw(a, a);
  assert.equal(r.distance, 0);
  assert.equal(r.steps, a.length);
});

test('dtw is roughly symmetric', () => {
  const a = mfcc(synthWord(['a', 'i', 'u']), RATE);
  const b = mfcc(synthWord(['o', 'e', 'a'], { stretch: 1.3 }), RATE);
  const ab = dtw(a, b).distance;
  const ba = dtw(b, a).distance;
  assert.ok(ab > 0);
  assert.ok(Math.abs(ab - ba) / ab < 0.1, `${ab} vs ${ba}`);
});

test('dtw handles very different lengths and empty input', () => {
  const a = mfcc(synthWord(['a', 'i']), RATE);
  const b = mfcc(synthWord(['a', 'i'], { stretch: 2.5 }), RATE);
  const r = dtw(a, b);
  assert.ok(Number.isFinite(r.distance));
  assert.ok(r.steps >= b.length);
  assert.equal(dtw([], b).distance, Infinity);
  const one = [new Float32Array([0, 0]), new Float32Array([1, 1])];
  assert.ok(Number.isFinite(dtw(one, [new Float32Array([0, 0])]).distance));
});

// ---------------------------------------------------------------- score

test('scoreAttempt returns too_short for a 0.05 s blip', () => {
  const ref = prepareReference(pad(synthWord(['a', 'i', 'u'])));
  const r = scoreAttempt(pad(sine(300, 0.05, 0.4)), [ref]);
  assert.equal(r.status, 'too_short');
  assert.equal(r.score, undefined);
});

test('scoreAttempt returns too_long for more than 3x the reference', () => {
  const word = synthWord(['a', 'i', 'u']); // 0.54 s
  const ref = prepareReference(pad(word));
  const babble = synthWord(['a', 'i', 'u', 'e', 'o', 'a', 'i', 'u', 'e', 'o', 'a']); // ~2 s
  const r = scoreAttempt(pad(babble), [ref]);
  assert.equal(r.status, 'too_long');
  assert.ok(r.duration > 3 * ref.duration);
});

test('scoreAttempt: the same word time-stretched beats a different word', () => {
  const refs = [prepareReference(pad(synthWord(['a', 'i', 'u']))), prepareReference(pad(synthWord(['a', 'i', 'u'], { stretch: 0.9 })))];
  const same = scoreAttempt(pad(synthWord(['a', 'i', 'u'], { stretch: 1.35, f0: 260 })), refs);
  const other = scoreAttempt(pad(synthWord(['o', 'e', 'a'], { stretch: 1.35, f0: 260 })), refs);
  assert.equal(same.status, 'ok');
  assert.equal(other.status, 'ok');
  assert.ok(same.distance < other.distance, `${same.distance} vs ${other.distance}`);
  assert.ok(same.score > other.score, `${same.score} vs ${other.score}`);
  assert.ok(same.score >= 50, `same word scored ${same.score}`);
  assert.ok(same.pcm instanceof Float32Array);
  assert.ok(Math.abs(same.pitch - 260) / 260 < 0.05);
});

test('scoreAttempt: a child-like copy (formants raised 30%) still matches', () => {
  const refs = [prepareReference(pad(synthWord(['a', 'i', 'u'])))];
  const child = scoreAttempt(pad(synthWord(['a', 'i', 'u'], { formantScale: 1.3, f0: 290, stretch: 1.2 })), refs);
  const otherChild = scoreAttempt(pad(synthWord(['u', 'a', 'e'], { formantScale: 1.3, f0: 290, stretch: 1.2 })), refs);
  assert.ok(child.score > otherChild.score, `${child.score} vs ${otherChild.score}`);
});

test('scoreAttempt: identical recording scores 100', () => {
  const pcm = pad(synthWord(['e', 'o', 'i']));
  const r = scoreAttempt(pcm, [prepareReference(pcm)]);
  assert.equal(r.score, 100);
  assert.equal(r.distance, 0);
});

test('SCORING constants are ordered', () => {
  assert.ok(SCORING.good < SCORING.bad);
});

test('prepareReference trims and measures', () => {
  const ref = prepareReference(pad(synthWord(['a', 'i']), 0.5, 0.5));
  assert.ok(ref.duration < 0.55);
  assert.ok(ref.feats.length > 20);
  assert.ok(Math.abs(ref.pitch - 140) / 140 < 0.05);
});

test('band boundaries', () => {
  assert.equal(band(100, null), 'great');
  assert.equal(band(75, null), 'great');
  assert.equal(band(75, 90), 'great');
  assert.equal(band(74, null), 'good');
  assert.equal(band(74, 60), 'better');
  assert.equal(band(60, 60), 'good');
  assert.equal(band(60, 70), 'good');
  assert.equal(band(50, null), 'good');
  assert.equal(band(50, 49), 'better');
  assert.equal(band(50, 0), 'better');
  assert.equal(band(49, null), 'cue');
  assert.equal(band(49, 10), 'cue');
  assert.equal(band(0, null), 'cue');
});

test('looksLikeParent', () => {
  assert.equal(looksLikeParent(120, 120), true); // same voice
  assert.equal(looksLikeParent(140, 120), true); // within 1.2x
  assert.equal(looksLikeParent(144, 120), false); // exactly 1.2x is not below
  assert.equal(looksLikeParent(300, 120), false); // child voice
  assert.equal(looksLikeParent(300, 220, 1.5), true); // custom factor
  assert.equal(looksLikeParent(0, 120), false); // unknown pitch never blocks
  assert.equal(looksLikeParent(120, 0), false);
});

// ---------------------------------------------------------------- deltas option

test('mfcc deltas option appends weighted deltas after the statics', () => {
  const x = synthWord(['a', 'i', 'u']);
  const plain = mfcc(x, RATE);
  const full = mfcc(x, RATE, { deltas: 1 });
  const half = mfcc(x, RATE, { deltas: 0.5 });
  assert.equal(full.length, plain.length);
  assert.equal(full[0].length, 2 * plain[0].length);
  for (let t = 0; t < plain.length; t++) {
    for (let d = 0; d < plain[0].length; d++) {
      assert.ok(Math.abs(full[t][d] - plain[t][d]) < 1e-6, 'statics unchanged');
      const w = plain[0].length + d;
      assert.ok(Math.abs(half[t][w] - 0.5 * full[t][w]) < 1e-5, 'delta scales with the weight');
    }
  }
  assert.equal(mfcc(x, RATE, { deltas: 0 })[0].length, plain[0].length);
});

test('withDeltas: +-2 frame regression, zero on a constant sequence, edges clamped', () => {
  const ramp = Array.from({ length: 6 }, (_, t) => new Float32Array([t, 5]));
  const d = withDeltas(ramp, 1);
  // middle frames of a unit ramp: (1*2 + 2*4) / 10 = 1; the constant dim gives 0
  assert.ok(Math.abs(d[2][2] - 1) < 1e-6);
  assert.ok(Math.abs(d[3][2] - 1) < 1e-6);
  for (const f of d) assert.equal(f[3], 0);
  assert.ok(d[0][2] > 0 && d[0][2] < 1, 'edge frame uses clamped neighbours');
  assert.deepEqual(withDeltas([], 1), []);
});

// ---------------------------------------------------------------- cohort scoring

// Ten distinct 3-vowel "words"; the target is a-i-u.
const COHORT_WORDS = [['o', 'e', 'a'], ['u', 'a', 'e'], ['e', 'o', 'i'], ['i', 'u', 'o'], ['o', 'a', 'u'], ['e', 'i', 'a'], ['u', 'e', 'o'], ['a', 'o', 'e'], ['i', 'e', 'u'], ['o', 'u', 'i']];
const refsOf = (vowels) => [prepareReference(pad(synthWord(vowels))), prepareReference(pad(synthWord(vowels, { stretch: 0.9 })))];
const target = refsOf(['a', 'i', 'u']);
const cohort = COHORT_WORDS.map(refsOf);
const childSay = (vowels) => pad(synthWord(vowels, { stretch: 1.25, f0: 280, formantScale: 1.2 }));

test('cohort: the target word has a larger margin than a different word', () => {
  const same = scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort });
  const other = scoreAttempt(childSay(['e', 'o', 'u']), target, RATE, { cohort });
  for (const r of [same, other]) {
    assert.equal(r.status, 'ok');
    assert.equal(r.cohortUsed, true);
    assert.equal(r.cohortSize, cohort.length);
    assert.equal(typeof r.margin, 'number');
    assert.ok(Number.isInteger(r.absScore));
    assert.equal(typeof r.uncertain, 'boolean');
    assert.ok(WARPS.includes(r.bestWarp));
  }
  assert.ok(same.margin > 0, `same margin ${same.margin}`);
  assert.ok(same.margin > other.margin, `${same.margin} vs ${other.margin}`);
  assert.ok(same.score > other.score, `${same.score} vs ${other.score}`);
  // `score` is the cohort score (the default method); absScore is the old score
  assert.equal(DEFAULT_METHOD, 'cohort');
  assert.equal(same.score, marginToScore(same.margin, cohortConstants(cohort.length)));
});

test('cohort: method absolute and both warp modes stay available', () => {
  const pcm = childSay(['a', 'i', 'u']);
  const abs = scoreAttempt(pcm, target, RATE, { cohort, method: 'absolute' });
  assert.equal(abs.cohortUsed, false);
  assert.equal(abs.score, abs.absScore);
  assert.equal(typeof abs.margin, 'number', 'margin is still reported');
  const t = scoreAttempt(pcm, target, RATE, { cohort, cohortWarps: 'target' });
  const a = scoreAttempt(pcm, target, RATE, { cohort, cohortWarps: 'all' });
  // letting each other word pick its own warp can only bring them closer
  assert.ok(a.margin <= t.margin + 1e-12, `${a.margin} vs ${t.margin}`);
});

test('cohort: falls back to the absolute score with too few other words', () => {
  const few = cohort.slice(0, COHORT.minWords - 1);
  const r = scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort: few });
  assert.equal(r.cohortUsed, false);
  assert.equal(r.margin, null);
  assert.equal(r.score, r.absScore);
  // empty words do not count towards the minimum
  const padded = scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort: [...few, [], []] });
  assert.equal(padded.cohortUsed, false);
  // malformed cohorts (raw PCM, nulls, objects) never throw; they are ignored
  const junk = [...Array(10)].map(() => [new Float32Array(16000)]);
  const bad = scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort: [...junk, null, {}, 'x', [null, {}]] });
  assert.equal(bad.status, 'ok');
  assert.equal(bad.cohortUsed, false);
  assert.equal(bad.score, bad.absScore);
  assert.equal(scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort: 'nope' }).cohortUsed, false);
});

test('scoreAttempt without a cohort keeps the old result shape and score', () => {
  const r = scoreAttempt(childSay(['a', 'i', 'u']), target);
  for (const k of ['status', 'score', 'distance', 'duration', 'pitch', 'pcm']) assert.ok(k in r, k);
  assert.equal(r.cohortUsed, false);
  assert.equal(r.margin, null);
  assert.equal(r.score, r.absScore);
  assert.equal(r.score, Math.round(Math.max(0, Math.min(100, (100 * (SCORING.bad - r.distance)) / (SCORING.bad - SCORING.good)))));
});

test('cohortMargin and meanSmallest', () => {
  assert.equal(meanSmallest([5, 1, 3, 2], 3), 2);
  assert.equal(meanSmallest([4], 3), 4);
  assert.ok(Math.abs(cohortMargin(1, [2, 2, 2, 9]) - 0.5) < 1e-12);
  assert.ok(cohortMargin(3, [2, 2, 2]) < 0);
  assert.equal(cohortMargin(1, []), 0);
});

test('cohortConstants: exact sizes, interpolation and clamping', () => {
  const table = COHORT.bySize.all;
  const last = table[table.length - 1];
  assert.deepEqual(cohortConstants(last.n), last);
  assert.deepEqual(cohortConstants(100), last);
  assert.deepEqual(cohortConstants(1), table[0]);
  const [a, b] = [table[1], table[2]];
  const mid = cohortConstants((a.n + b.n) / 2);
  assert.ok(Math.abs(mid.good - (a.good + b.good) / 2) < 1e-12);
  assert.ok(Math.abs(mid.bad - (a.bad + b.bad) / 2) < 1e-12);
  for (const row of [...COHORT.bySize.all, ...COHORT.bySize.target]) assert.ok(row.good > row.bad);
  assert.notDeepEqual(cohortConstants(10, 'target'), cohortConstants(10, 'all'));
});

// ---------------------------------------------------------------- uncertainty

test('isUncertain: within the band of 50, and the optional extreme-warp rule', () => {
  const band8 = { band: 8, flagExtremeWarp: false };
  assert.equal(isUncertain(50, 1.2, band8), true);
  assert.equal(isUncertain(42, 1.2, band8), true);
  assert.equal(isUncertain(58, 1.2, band8), true);
  assert.equal(isUncertain(41, 1.2, band8), false);
  assert.equal(isUncertain(59, 1.2, band8), false);
  assert.equal(isUncertain(100, 1.5, band8), false);
  assert.equal(isUncertain(100, 1.5, { band: 8, flagExtremeWarp: true }), true);
  assert.equal(isUncertain(100, 1.4, { band: 8, flagExtremeWarp: true }), false);
  assert.equal(UNCERTAIN.band, 8);
});

test('scoreAttempt sets uncertain from its own score', () => {
  const r = scoreAttempt(childSay(['a', 'i', 'u']), target, RATE, { cohort });
  assert.equal(r.uncertain, isUncertain(r.score, r.bestWarp));
  const pcm = pad(synthWord(['e', 'o', 'i']));
  const exact = scoreAttempt(pcm, [prepareReference(pcm)]);
  assert.equal(exact.score, 100);
  assert.equal(exact.uncertain, false);
});

// ---------------------------------------------------------------- same voice

test('looksLikeSameVoice: the parent again (warp 1, close) yes; a child-like voice no', () => {
  const parentAgain = scoreAttempt(pad(synthWord(['a', 'i', 'u'], { stretch: 1.05, seed: 3 })), target);
  assert.equal(parentAgain.bestWarp, 1);
  assert.equal(looksLikeSameVoice(parentAgain), true);
  const child = scoreAttempt(pad(synthWord(['a', 'i', 'u'], { formantScale: 1.35, f0: 300, stretch: 1.2 })), target);
  assert.equal(looksLikeSameVoice(child), false);
  // the threshold can be overridden; non-ok results are never the parent
  assert.equal(looksLikeSameVoice(parentAgain, 0), false);
  assert.equal(looksLikeSameVoice({ status: 'too_short' }), false);
  assert.equal(looksLikeSameVoice(null), false);
});

test('looksLikeSameVoice ignores matches against approved child attempts (extra refs)', () => {
  const childPcm = pad(synthWord(['a', 'i', 'u'], { formantScale: 1.35, f0: 300 }));
  const approved = { ...prepareReference(childPcm), extra: true };
  const r = scoreAttempt(childPcm, [...target, approved]);
  assert.equal(r.bestWarp, 1);
  assert.ok(r.distance < 1e-9);
  assert.equal(r.bestRefExtra, true);
  assert.equal(looksLikeSameVoice(r), false);
  assert.equal(looksLikeSameVoice({ ...r, bestRefExtra: false }), true);
});

test('scoreAttempt with a 10-word cohort stays fast', () => {
  const pcm = childSay(['a', 'i', 'u']);
  scoreAttempt(pcm, target, RATE, { cohort });
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) scoreAttempt(pcm, target, RATE, { cohort });
  const ms = (performance.now() - t0) / 5;
  assert.ok(ms < 150, `${ms.toFixed(1)} ms`);
});

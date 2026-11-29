// Tunes and grades the scorer in src/audio/score.js on synthetic Tamil TTS
// speech (Microsoft edge-tts neural voices, not real children).
//
//   node scripts/calibrate.mjs <work-dir>
//
// 1. Generates every starter word in the Tamil neural voices (India, Sri Lanka,
//    Malaysia, Singapore) and 8 multilingual voices with edge-tts, plus a 2nd
//    (slower, higher) and 3rd (faster, lower) take for the two parent voices,
//    the minimal pair வலி/வழி, and near-miss forms a child might say
//    (கார்->டார், பால்->பா, ...).
// 2. Makes a "child-like" copy of each non-parent clip: pitch and formants
//    raised 35%, speed restored.
// 3. Computes every DTW distance once (each attempt x each parent word x each
//    reference x each warp), then derives the absolute and cohort scores.
// 4. Held-out evaluation: the child voices are split in two halves and the
//    words in two halves; constants fitted on one (voice half, word half)
//    quadrant are tested on the opposite quadrant (other voices AND other
//    target words), and the four test quadrants are pooled.
// 5. Prints a compact table (absolute vs cohort, held-out), AUCs, the
//    near-miss breakdown, the uncertainty trade-off, the same-voice detector,
//    per-voice spread and timing; fits the constants on all data; writes
//    <work-dir>/summary.json and copies it to docs/calibration-summary.json.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORDS } from '../src/data/words.js';
import {
  prepareReference, scoreAttempt, attemptFeatures, cohortMargin, distanceToScore, marginToScore,
  looksLikeSameVoice, SCORING, COHORT, UNCERTAIN, SAME_VOICE, WARPS, FEATURES, DEFAULT_METHOD,
} from '../src/audio/score.js';
import { dtw } from '../src/audio/dtw.js';
import { trimSilence, concat } from '../src/audio/dsp.js';

const dir = path.resolve(process.argv[2] || 'calibration');
const here = path.dirname(fileURLToPath(import.meta.url));
const PARENTS = ['ta-IN-PallaviNeural', 'ta-IN-ValluvarNeural'];
// The ta-LK/MY/SG voices turn out to share the two ta-IN voice models (one
// female, one male) with different prosody: against a parent of the same
// model they are a near-copy, not a different speaker. The multilingual
// voices speak Tamil with an accent and are genuinely different speakers.
const TAMIL_CHILDREN = [
  'ta-LK-SaranyaNeural', 'ta-LK-KumarNeural', 'ta-MY-KaniNeural',
  'ta-MY-SuryaNeural', 'ta-SG-VenbaNeural', 'ta-SG-AnbuNeural',
];
const ACCENTED_CHILDREN = [
  'en-US-EmmaMultilingualNeural', 'en-US-AvaMultilingualNeural', 'fr-FR-VivienneMultilingualNeural',
  'pt-BR-ThalitaMultilingualNeural', 'en-US-BrianMultilingualNeural', 'fr-FR-RemyMultilingualNeural',
  'it-IT-GiuseppeMultilingualNeural', 'ko-KR-HyunsuMultilingualNeural',
];
const CHILDREN = [...TAMIL_CHILDREN, ...ACCENTED_CHILDREN];
// Voice half A (2 F + 2 M accented, both models among the Tamil voices); the rest is half B.
const VOICE_HALF_A = new Set([
  'ta-LK-SaranyaNeural', 'ta-MY-SuryaNeural', 'ta-SG-VenbaNeural',
  'en-US-EmmaMultilingualNeural', 'fr-FR-VivienneMultilingualNeural', 'en-US-BrianMultilingualNeural', 'it-IT-GiuseppeMultilingualNeural',
]);
const MODEL = {
  'ta-IN-PallaviNeural': 'F', 'ta-LK-SaranyaNeural': 'F', 'ta-MY-KaniNeural': 'F', 'ta-SG-VenbaNeural': 'F',
  'ta-IN-ValluvarNeural': 'M', 'ta-LK-KumarNeural': 'M', 'ta-MY-SuryaNeural': 'M', 'ta-SG-AnbuNeural': 'M',
};
/** 'copy' = same TTS model as the parent; 'tamil' = the other Tamil model; 'accent' = multilingual voice. */
const relation = (parent, child) => (!MODEL[child] ? 'accent' : MODEL[child] === MODEL[parent] ? 'copy' : 'tamil');
const TAKE2 = { rate: '-15%', pitch: '+8Hz' };
const TAKE3 = { rate: '+10%', pitch: '-5Hz' }; // the parent saying the word again (over the child)
// Test-only words (not in the app's starter list): a ல/ழ minimal pair.
const EXTRA_WORDS = [{ id: 'vali', ta: 'வலி' }, { id: 'vazhi', ta: 'வழி' }];
// Near-miss forms a child might say for a target word. `src` reuses another
// word's clips instead of generating new ones.
const NEAR_MISS = [
  { target: 'kaar', id: 'nm_taar', ta: 'டார்', kind: 'k -> retroflex t (fronting)' },
  { target: 'kaar', id: 'nm_thaar', ta: 'தார்', kind: 'k -> dental th (fronting)' },
  { target: 'kaakkaa', id: 'nm_taattaa', ta: 'டாட்டா', kind: 'k -> t (fronting)' },
  { target: 'paal', id: 'nm_paa', ta: 'பா', kind: 'final consonant dropped' },
  { target: 'meen', id: 'nm_mee', ta: 'மீ', kind: 'final consonant dropped' },
  { target: 'paappa', src: 'appa', kind: 'first syllable dropped (= அப்பா, a recorded word)' },
  { target: 'bus', id: 'nm_but', ta: 'பட்', kind: 'final s -> t' },
  { target: 'thanni', id: 'nm_thanni_dental', ta: 'தன்னி', kind: 'retroflex n -> dental n' },
  { target: 'poonai', id: 'nm_poonaa', ta: 'பூனா', kind: 'final ai -> aa' },
  { target: 'muttai', id: 'nm_muthai', ta: 'முத்தை', kind: 'retroflex t -> dental th' },
  { target: 'vali', src: 'vazhi', kind: 'minimal pair l / zh (வழி for வலி)' },
  { target: 'vazhi', src: 'vali', kind: 'minimal pair zh / l (வலி for வழி)' },
];
for (const nm of NEAR_MISS) nm.clip = nm.src || nm.id;
const STARTER = WORDS.map((w) => w.id);
const REF_WORDS = [...STARTER, ...EXTRA_WORDS.map((w) => w.id)];
const WI = Object.fromEntries(REF_WORDS.map((w, i) => [w, i]));
const wordHalf = (id) => REF_WORDS.indexOf(id) % 2; // alternate words: 0 = half A, 1 = half B
// Fit targets: different words 75+ at most this often, and 50+ at most this often.
// Absolute: on all voices (incl. near-copies), as before. Cohort: on real-speaker
// different words the parent has not recorded, at the rates the absolute
// method reaches on real speakers, so both run at the same false-pass rate.
const FIT = { diff75: 0.04, diff50: 0.12 };
const FIT_COHORT = { diff75: 0.015, diff50: 0.075 };
// CAL_SWEEP=0 skips the deltas sweep (only the shipped features), for quick reruns.
const FEATURE_SWEEP = process.env.CAL_SWEEP === '0' ? [{ deltas: 0 }] : [{ deltas: 0 }, { deltas: 0.5 }, { deltas: 1 }];
const NW = WARPS.length;
const NR = REF_WORDS.length;

// ------------------------------------------------------------------ clips

function ensureClips() {
  const jobs = [];
  const all = [...WORDS, ...EXTRA_WORDS];
  for (const w of all) {
    for (const v of [...PARENTS, ...CHILDREN]) jobs.push({ text: w.ta, voice: v, out: path.join(dir, 'mp3', `${w.id}__${v}.mp3`), child: CHILDREN.includes(v) });
    for (const v of PARENTS) {
      jobs.push({ text: w.ta, voice: v, ...TAKE2, out: path.join(dir, 'mp3', `${w.id}__${v}__take2.mp3`) });
      jobs.push({ text: w.ta, voice: v, ...TAKE3, out: path.join(dir, 'mp3', `${w.id}__${v}__take3.mp3`) });
    }
  }
  for (const nm of NEAR_MISS.filter((n) => !n.src)) {
    for (const v of CHILDREN) jobs.push({ text: nm.ta, voice: v, out: path.join(dir, 'mp3', `${nm.id}__${v}.mp3`), child: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  const missing = jobs.filter((j) => !fs.existsSync(j.out));
  if (missing.length) {
    const jobFile = path.join(dir, 'jobs.json');
    fs.writeFileSync(jobFile, JSON.stringify(missing.map(({ child, ...j }) => j)));
    console.log(`generating ${missing.length} TTS clips (needs network)...`);
    execFileSync('python', [path.join(here, 'gen_tts.py'), jobFile], { stdio: 'inherit' });
  }
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  for (const j of jobs) {
    if (!fs.existsSync(j.out)) throw new Error(`missing ${j.out}: rerun (TTS needs network)`);
    const base = path.basename(j.out, '.mp3');
    const plain = path.join(dir, 'raw', `${base}.f32`);
    const child = path.join(dir, 'raw', `${base}__child.f32`);
    if (!fs.existsSync(plain)) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', j.out, '-ac', '1', '-ar', '16000', '-f', 'f32le', plain]);
    }
    if (j.child && !fs.existsSync(child)) {
      // edge-tts mp3 is 24 kHz: play it 1.35x faster (pitch + formants up), then slow it back down.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', j.out, '-af', 'asetrate=24000*1.35,aresample=16000,atempo=0.7407',
        '-ac', '1', '-ar', '16000', '-f', 'f32le', child]);
    }
  }
}

const load = (name) => {
  const buf = fs.readFileSync(path.join(dir, 'raw', `${name}.f32`));
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
};

// ------------------------------------------------------------------ stats

const pct = (arr, p) => {
  const s = Float64Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const share = (arr, f) => (arr.length ? arr.filter(f).length / arr.length : NaN);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const fmtPct = (x) => (Number.isNaN(x) ? '   -  ' : `${(100 * x).toFixed(1)}%`.padStart(6));
const r3 = (x) => +x.toFixed(3);

/** ROC AUC by Mann-Whitney: P(positive value > negative value), ties count half. */
function auc(pos, neg) {
  const all = [...pos.map((v) => [v, 1]), ...neg.map((v) => [v, 0])].sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j < all.length && all[j][0] === all[i][0]) j++;
    const avgRank = (i + j + 1) / 2;
    for (let k = i; k < j; k++) if (all[k][1]) rankSum += avgRank;
    i = j;
  }
  return (rankSum - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

/** Absolute: put score 75 and 50 at the FIT quantiles of different-word distances. */
function fitAbsolute(diff) {
  const t75 = pct(diff, 100 * FIT.diff75);
  const t50 = pct(diff, 100 * FIT.diff50);
  const span = 4 * Math.max(0.01, t50 - t75);
  return { good: Math.floor((t50 - span / 2) * 100) / 100, bad: Math.floor((t50 + span / 2) * 100) / 100 };
}

/** Cohort: same rule on margins (higher = better), fitted on real-speaker different words. */
function fitCohort(diffMargins) {
  const m75 = pct(diffMargins, 100 * (1 - FIT_COHORT.diff75));
  const m50 = pct(diffMargins, 100 * (1 - FIT_COHORT.diff50));
  const span = 4 * Math.max(0.005, m75 - m50);
  return { good: Math.ceil((m50 + span / 2) * 1000) / 1000, bad: Math.ceil((m50 - span / 2) * 1000) / 1000 };
}

// ------------------------------------------------------------------ distances

/** Distances from one warped attempt to every reference of one parent: [word][ref][warp]. */
function distRow(warped, parentRefs) {
  const D = new Float64Array(NR * 2 * NW);
  for (let wi = 0; wi < NR; wi++) {
    for (let r = 0; r < 2; r++) {
      const ref = parentRefs[wi][r];
      for (let w = 0; w < NW; w++) D[(wi * 2 + r) * NW + w] = dtw(warped[w], ref.feats).distance;
    }
  }
  return D;
}

/**
 * Target distance (best over `refIdx` and warps), the best warp, and the
 * cohort margin over `cohortIdx`: `margin` measures each other word at the
 * target's best warp (both refs), `marginAll` lets each other word use its own
 * best warp.
 */
function evalPair(D, t, cohortIdx, { refIdx = [0, 1], k = COHORT.k } = {}) {
  let dt = Infinity;
  let wb = 0;
  for (const r of refIdx) for (let w = 0; w < NW; w++) {
    const v = D[(t * 2 + r) * NW + w];
    if (v < dt) { dt = v; wb = w; }
  }
  const atWarp = cohortIdx.map((o) => Math.min(D[(o * 2) * NW + wb], D[(o * 2 + 1) * NW + wb]));
  const allWarps = cohortIdx.map((o) => {
    let m = Infinity;
    for (let i = 0; i < 2 * NW; i++) m = Math.min(m, D[o * 2 * NW + i]);
    return m;
  });
  return { dt, warp: WARPS[wb], margin: cohortMargin(dt, atWarp, k), marginAll: cohortMargin(dt, allWarps, k) };
}

// Deterministic PRNG for the cohort-size sweep.
let seed = 12345;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const sample = (arr, n) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};

// Smaller cohorts (a family that has recorded fewer words): random subsets.
const SIZES = { size5: 5, size8: 8, size10: 10, size14: 14 };
/** Cohort variants: k smallest (1, 5) and smaller cohorts. */
const variants = (D, t, cohort) => ({
  k1: evalPair(D, t, cohort, { k: 1 }), k5: evalPair(D, t, cohort, { k: 5 }),
  ...Object.fromEntries(Object.entries(SIZES).map(([k, n]) => [k, evalPair(D, t, sample(cohort, n))])),
});

/** Builds every evaluation example for one feature configuration. */
function buildExamples(features) {
  seed = 12345;
  const trim = (pcm) => trimSilence(pcm, 16000);
  const refs = {};
  for (const p of PARENTS) {
    refs[p] = REF_WORDS.map((w) => [prepareReference(load(`${w}__${p}`), 16000, features), prepareReference(load(`${w}__${p}__take2`), 16000, features)]);
  }
  const feat = (name) => attemptFeatures(trim(load(name)), 16000, features);
  const ex = [];
  const starterIdx = STARTER.map((w) => WI[w]);
  const cohortFor = (target, exclude = []) => starterIdx.filter((i) => i !== WI[target] && !exclude.includes(i));
  const push = (o) => ex.push({ vh: o.voice && CHILDREN.includes(o.voice) ? (VOICE_HALF_A.has(o.voice) ? 0 : 1) : null, wh: wordHalf(o.target), ...o });

  for (const c of CHILDREN) {
    const childF = Object.fromEntries([...REF_WORDS, ...NEAR_MISS.filter((n) => !n.src).map((n) => n.id)].map((w) => [w, feat(`${w}__${c}__child`)]));
    const adultF = Object.fromEntries(STARTER.map((w) => [w, feat(`${w}__${c}`)]));
    for (const p of PARENTS) {
      const rel = relation(p, c);
      const Dc = Object.fromEntries(Object.entries(childF).map(([w, f]) => [w, distRow(f, refs[p])]));
      for (const target of STARTER) {
        const t = WI[target];
        const D = Dc[target];
        push({ row: 'same', voice: c, rel, parent: p, target, said: target, ...evalPair(D, t, cohortFor(target)),
          oneRef: evalPair(D, t, cohortFor(target), { refIdx: [0] }), var: variants(D, t, cohortFor(target)) });
        for (const said of STARTER) {
          if (said === target) continue;
          const Ds = Dc[said];
          const unseen = cohortFor(target, [WI[said]]);
          const recorded = evalPair(Ds, t, cohortFor(target));
          push({ row: 'diff', voice: c, rel, parent: p, target, said, ...evalPair(Ds, t, unseen),
            marginIn: recorded.margin, marginAllIn: recorded.marginAll, var: variants(Ds, t, unseen) });
        }
      }
      for (const nm of NEAR_MISS) {
        push({ row: 'nearMiss', voice: c, rel, parent: p, target: nm.target, said: nm.clip, kind: nm.kind, ...evalPair(Dc[nm.clip], WI[nm.target], cohortFor(nm.target)) });
      }
      for (const target of STARTER) {
        const D = distRow(adultF[target], refs[p]);
        push({ row: 'otherAdult', voice: c, rel, parent: p, target, said: target, ...evalPair(D, WI[target], cohortFor(target)) });
      }
    }
  }
  for (const p of PARENTS) {
    for (const target of STARTER) {
      const t = WI[target];
      const D2 = distRow(attemptFeatures(refs[p][t][1].pcm, 16000, features), refs[p]);
      push({ row: 'take2', voice: p, rel: 'self', parent: p, target, said: target, ...evalPair(D2, t, cohortFor(target), { refIdx: [0] }) });
      const D3 = distRow(feat(`${target}__${p}__take3`), refs[p]);
      push({ row: 'take3', voice: p, rel: 'self', parent: p, target, said: target, ...evalPair(D3, t, cohortFor(target)) });
    }
  }
  return { ex, refs };
}

// ------------------------------------------------------------------ evaluation

const real = (e) => e.rel === 'tamil' || e.rel === 'accent';
const ROWS = {
  same: ['SAME word, child-like, real speakers', (e) => e.row === 'same' && real(e)],
  sameAccent: ['  of which accented voices', (e) => e.row === 'same' && e.rel === 'accent'],
  sameTamil: ['  of which other Tamil voice model', (e) => e.row === 'same' && e.rel === 'tamil'],
  sameOneRef: ['SAME word, real speakers, 1 ref only', (e) => e.row === 'same' && real(e), 'oneRef'],
  otherAdult: ['SAME word, adult (not raised), real', (e) => e.row === 'otherAdult' && real(e)],
  sameCopy: ['SAME word, near-copy voice (optimistic)', (e) => e.row === 'same' && e.rel === 'copy'],
  take2: ["parent's 2nd take vs 1st take", (e) => e.row === 'take2'],
  take3: ["parent's 3rd take vs takes 1+2", (e) => e.row === 'take3'],
  diff: ['DIFFERENT word, all voices (unrecorded)', (e) => e.row === 'diff'],
  diffReal: ['DIFFERENT word, real (unrecorded)', (e) => e.row === 'diff' && real(e)],
  diffRealIn: ['DIFFERENT word, real (word recorded)', (e) => e.row === 'diff' && real(e), 'in'],
  nearMiss: ['NEAR-MISS form, child-like, real', (e) => e.row === 'nearMiss' && real(e)],
  ...Object.fromEntries(Object.entries(SIZES).flatMap(([v, n]) => [
    [`sameC${n}`, [`SAME word, real, cohort of ${n} words`, (e) => e.row === 'same' && real(e), v]],
    [`diffRealC${n}`, [`DIFFERENT word, real, cohort of ${n}`, (e) => e.row === 'diff' && real(e), v]],
  ])),
};

// A method turns an example into a raw value (higher = more like the target),
// fits its constants on different-word raws, and maps raw -> 0..100.
const METHODS = {
  absolute: {
    raw: (e, v) => -(v === 'oneRef' ? e.oneRef : e).dt,
    fit: (raws) => fitAbsolute(raws.map((x) => -x)),
    score: (raw, f) => distanceToScore(-raw, f),
  },
  cohort: {
    raw: (e, v) => (v === 'in' ? e.marginIn : (v === 'oneRef' ? e.oneRef : v?.startsWith('size') ? e.var[v] : e).margin),
    fit: fitCohort,
    fitOnReal: true,
    score: marginToScore,
  },
  cohortAllWarps: {
    raw: (e, v) => (v === 'in' ? e.marginAllIn : (v === 'oneRef' ? e.oneRef : v?.startsWith('size') ? e.var[v] : e).marginAll),
    fit: fitCohort,
    fitOnReal: true,
    score: marginToScore,
  },
};
const MN = Object.keys(METHODS);

function evaluate(ex) {
  // Fit per (voice half, word half) quadrant; parent rows (no voice half) use both voice halves.
  const fits = {};
  const fitOn = (vh, wh) => {
    const key = `${vh}${wh}`;
    if (!fits[key]) {
      const sel = (e) => (vh === '*' || e.vh === vh) && (wh === '*' || e.wh === wh);
      const d = ex.filter((e) => e.row === 'diff' && sel(e));
      const dr = d.filter(real);
      // fpr5 / fpr10: raw thresholds that pass 5% / 10% of real-speaker different words.
      // Cohort methods also get constants per smaller cohort size (`cohort:size5` ...).
      fits[key] = Object.fromEntries(MN.flatMap((m) => ['', ...(m === 'absolute' ? [] : Object.keys(SIZES))].map((v) => {
        const raws = d.map((e) => METHODS[m].raw(e, v || undefined));
        const realRaws = dr.map((e) => METHODS[m].raw(e, v || undefined));
        return [v ? `${m}:${v}` : m, { ...METHODS[m].fit(METHODS[m].fitOnReal ? realRaws : raws), fpr5: pct(realRaws, 95), fpr10: pct(realRaws, 90) }];
      })));
    }
    return fits[key];
  };
  const heldOutFit = (e) => fitOn(e.vh === null ? '*' : 1 - e.vh, 1 - e.wh);
  const allFit = fitOn('*', '*');
  const strip = (f) => ({ good: f.good, bad: f.bad });

  const table = {};
  const scored = {};
  for (const [key, [label, f, variant]] of Object.entries(ROWS)) {
    const rows = ex.filter(f).map((e) => {
      const fit = heldOutFit(e);
      const o = { e, warp: (variant === 'oneRef' ? e.oneRef : e).warp };
      for (const m of MN) {
        const raw = METHODS[m].raw(e, variant);
        const fk = m !== 'absolute' && variant?.startsWith('size') ? `${m}:${variant}` : m;
        o[m] = METHODS[m].score(raw, fit[fk]);
        o[`${m}_p5`] = raw > fit[fk].fpr5;
        o[`${m}_p10`] = raw > fit[fk].fpr10;
      }
      return o;
    });
    scored[key] = rows;
    const stats = (m) => ({
      '50+': r3(share(rows, (r) => r[m] >= 50)), '75+': r3(share(rows, (r) => r[m] >= 75)), median: pct(rows.map((r) => r[m]), 50),
      passAtFpr5: r3(share(rows, (r) => r[`${m}_p5`])), passAtFpr10: r3(share(rows, (r) => r[`${m}_p10`])),
    });
    table[key] = { label, n: rows.length, ...Object.fromEntries(MN.map((m) => [m, stats(m)])), medianDistance: r3(pct(rows.map((r) => (variant === 'oneRef' ? r.e.oneRef.dt : r.e.dt)), 50)) };
  }

  const same = ex.filter(ROWS.same[1]);
  const diffReal = ex.filter(ROWS.diffReal[1]);
  const nearMiss = ex.filter(ROWS.nearMiss[1]);
  const rawOf = (m, rows, v) => rows.map((e) => METHODS[m].raw(e, v));
  const aucs = {};
  for (const m of MN) {
    aucs[m] = {
      diffUnrecorded: auc(rawOf(m, same), rawOf(m, diffReal)),
      diffRecorded: auc(rawOf(m, same), rawOf(m, diffReal, 'in')),
      nearMiss: auc(rawOf(m, same), rawOf(m, nearMiss)),
      voiceHalfA: auc(rawOf(m, same.filter((e) => e.vh === 0)), rawOf(m, diffReal.filter((e) => e.vh === 0))),
      voiceHalfB: auc(rawOf(m, same.filter((e) => e.vh === 1)), rawOf(m, diffReal.filter((e) => e.vh === 1))),
    };
    if (m !== 'absolute') {
      const key = m === 'cohort' ? 'margin' : 'marginAll';
      for (const v of ['k1', 'k5', ...Object.keys(SIZES)]) aucs[m][v] = auc(same.map((e) => e.var[v][key]), diffReal.map((e) => e.var[v][key]));
    }
    for (const k of Object.keys(aucs[m])) aucs[m][k] = +aucs[m][k].toFixed(4);
  }
  // Blend (indicator only, in-sample scaling): standardised absolute + cohortAllWarps.
  const sd = (a) => { const mu = mean(a); return Math.sqrt(mean(a.map((x) => (x - mu) ** 2))); };
  const sA = sd(rawOf('absolute', diffReal));
  const sC = sd(rawOf('cohortAllWarps', diffReal));
  const blend = (rows, v) => rows.map((e) => METHODS.absolute.raw(e, v) / sA + METHODS.cohortAllWarps.raw(e, v) / sC);
  aucs.blend = { diffUnrecorded: +auc(blend(same), blend(diffReal)).toFixed(4), diffRecorded: +auc(blend(same), blend(diffReal, 'in')).toFixed(4), nearMiss: +auc(blend(same), blend(nearMiss)).toFixed(4) };

  // Per child voice: same word 50+ (held-out), real pairs only.
  const perVoice = {};
  for (const r of scored.same) (perVoice[r.e.voice] ||= []).push(r);
  const spread = (m) => {
    const v = Object.values(perVoice).map((rs) => share(rs, (r) => r[m] >= 50));
    const mu = mean(v);
    return { min: r3(Math.min(...v)), max: r3(Math.max(...v)), mean: r3(mu), sd: r3(Math.sqrt(mean(v.map((x) => (x - mu) ** 2)))) };
  };
  const perVoiceSpread = Object.fromEntries(MN.map((m) => [m, spread(m)]));
  perVoiceSpread.voices = Object.fromEntries(Object.entries(perVoice).map(([v, rs]) => [v, Object.fromEntries(MN.map((m) => [m, r3(share(rs, (r) => r[m] >= 50))]))]));

  // Near-miss per form.
  const nmForms = {};
  for (const r of scored.nearMiss) (nmForms[`${r.e.target}<-${r.e.said}`] ||= { kind: r.e.kind, rows: [] }).rows.push(r);
  const nearMissForms = Object.fromEntries(Object.entries(nmForms).map(([k, { kind, rows }]) => [k, {
    kind, n: rows.length,
    ...Object.fromEntries(MN.map((m) => [m, { '50+': r3(share(rows, (r) => r[m] >= 50)), '75+': r3(share(rows, (r) => r[m] >= 75)), mean: Math.round(mean(rows.map((r) => r[m]))) }])),
  }]));

  // Uncertainty trade-off: flag |score-50| <= band (and optionally best warp = 1.5).
  const uncertainty = {};
  const RULES = { band8: { band: 8, flagExtremeWarp: false }, band8_warp15: { band: 8, flagExtremeWarp: true }, band5: { band: 5, flagExtremeWarp: false }, band12: { band: 12, flagExtremeWarp: false } };
  for (const m of MN) {
    for (const [name, u] of Object.entries(RULES)) {
      const flag = (r) => Math.abs(r[m] - 50) <= u.band || (u.flagExtremeWarp && r.warp === WARPS[NW - 1]);
      const pos = scored.same;
      const negs = scored.diffReal;
      const nm = scored.nearMiss;
      uncertainty[`${m}_${name}`] = {
        flaggedSame: r3(share(pos, flag)), flaggedDiff: r3(share(negs, flag)), flaggedNearMiss: r3(share(nm, flag)),
        falsePassAll: r3(share(negs, (r) => r[m] >= 50)), falsePassUnflagged: r3(share(negs.filter((r) => !flag(r)), (r) => r[m] >= 50)),
        nearMissPassAll: r3(share(nm, (r) => r[m] >= 50)), nearMissPassUnflagged: r3(share(nm.filter((r) => !flag(r)), (r) => r[m] >= 50)),
        falseFailAll: r3(share(pos, (r) => r[m] < 50)), falseFailUnflagged: r3(share(pos.filter((r) => !flag(r)), (r) => r[m] < 50)),
      };
    }
  }
  const warpUse = Object.fromEntries(['same', 'otherAdult', 'take3', 'diffReal', 'nearMiss'].map((k) => {
    const rows = ex.filter(ROWS[k][1]);
    return [k, Object.fromEntries(WARPS.map((w) => [w, r3(share(rows, (e) => e.warp === w))]))];
  }));

  // Same-voice detector: positive = parent's 3rd take; negatives = child-like same word at warp 1.
  const svFit = (wh) => {
    const pos = ex.filter((e) => e.row === 'take3' && (wh === '*' || e.wh === wh)).map((e) => e.dt);
    const negs = ex.filter((e) => e.row === 'same' && (wh === '*' || e.wh === wh) && e.warp === 1).map((e) => e.dt);
    const lo = Math.max(...pos);
    const hi = negs.length ? Math.min(...negs) : lo + 1;
    return { threshold: Math.round(((lo + Math.max(lo, hi)) / 2) * 100) / 100, maxPositive: r3(lo), minNegative: r3(hi) };
  };
  const svHeld = (rows) => r3(share(rows, (e) => e.warp === 1 && e.dt < svFit(1 - e.wh).threshold));
  const svAt = (thr, rows) => r3(share(rows, (e) => e.warp === 1 && e.dt < thr));
  const svRows = {
    parentTake3: ex.filter(ROWS.take3[1]), childSameReal: same, childSameCopy: ex.filter(ROWS.sameCopy[1]),
    otherAdultReal: ex.filter(ROWS.otherAdult[1]), sameModelAdult: ex.filter((e) => e.row === 'otherAdult' && e.rel === 'copy'),
    childDiffReal: diffReal, childNearMiss: nearMiss,
  };
  const sameVoice = {
    fittedOnAll: svFit('*'),
    heldOut: Object.fromEntries(Object.entries(svRows).map(([k, r]) => [k, svHeld(r)])),
    withShipped: Object.fromEntries(Object.entries(svRows).map(([k, r]) => [k, svAt(SAME_VOICE.maxDistance, r)])),
  };

  // Confusable pairs (held-out, real speakers).
  const pairs = {};
  for (const r of scored.diffReal) (pairs[`${r.e.target}<-${r.e.said}`] ||= []).push(r);
  const confusable = Object.entries(pairs).map(([k, rs]) => ({ pair: k, n: rs.length, ...Object.fromEntries(MN.map((m) => [m, { mean: Math.round(mean(rs.map((r) => r[m]))), '50+': r3(share(rs, (r) => r[m] >= 50)) }])) }))
    .sort((a, b) => b.absolute.mean - a.absolute.mean).slice(0, 12);

  return {
    fits: Object.fromEntries(Object.entries(fits).filter(([k]) => k !== '**').map(([k, f]) => [k, Object.fromEntries(Object.entries(f).map(([m, v]) => [m, strip(v)]))])),
    allFit: Object.fromEntries(Object.entries(allFit).map(([m, v]) => [m, strip(v)])),
    table, aucs, perVoice: perVoiceSpread, nearMissForms, uncertainty, warpUse, sameVoice, confusable,
  };
}

// ------------------------------------------------------------------ report

const SHORT = { absolute: 'absolute', cohort: 'cohort@target-warp', cohortAllWarps: 'cohort@all-warps' };

function printTable(title, r) {
  console.log(`\n${title}`);
  console.log(`${''.padEnd(48)}${MN.map((m) => SHORT[m].padEnd(22)).join('')}`);
  console.log(`${'case (held-out)'.padEnd(42)}${'n'.padStart(6)}${MN.map(() => '   50+    75+ @5%FPR').join(' ')}`);
  for (const row of Object.values(r.table)) {
    console.log(`${row.label.padEnd(42)}${String(row.n).padStart(6)}${MN.map((m) => ` ${fmtPct(row[m]['50+'])} ${fmtPct(row[m]['75+'])} ${fmtPct(row[m].passAtFpr5)}`).join(' ')}`);
  }
  const a = r.aucs;
  console.log('AUC (same vs ...)       diff-unrecorded  diff-recorded  near-miss  voice-half A / B');
  for (const m of MN) console.log(`  ${SHORT[m].padEnd(22)} ${String(a[m].diffUnrecorded).padEnd(16)} ${String(a[m].diffRecorded).padEnd(14)} ${String(a[m].nearMiss).padEnd(10)} ${a[m].voiceHalfA} / ${a[m].voiceHalfB}`);
  console.log(`  ${'blend abs+cohort@all'.padEnd(22)} ${String(a.blend.diffUnrecorded).padEnd(16)} ${String(a.blend.diffRecorded).padEnd(14)} ${a.blend.nearMiss}`);
  for (const m of ['cohort', 'cohortAllWarps']) console.log(`  ${SHORT[m]} variants: k=1 ${a[m].k1}  k=5 ${a[m].k5}  cohort of 5 words ${a[m].size5}  8 ${a[m].size8}  10 ${a[m].size10}  14 ${a[m].size14}`);
  console.log(`same 50+ per child voice (min-max, sd): ${MN.map((m) => `${SHORT[m]} ${r.perVoice[m].min}-${r.perVoice[m].max} (${r.perVoice[m].sd})`).join('  ')}`);
}

/**
 * Paired bootstrap over child voices (the 14 voices resampled with
 * replacement): 95% interval of AUC(B) - AUC(A), same word vs `negRow`.
 * exA / exB are index-aligned example lists (same order, maybe different features).
 */
function bootstrapAucDiff(exA, mA, exB, mB, negRow = 'diffReal', B = 300) {
  const pos = ROWS.same[1];
  const neg = ROWS[negRow][1];
  const byVoice = {};
  exA.forEach((e, i) => {
    if (!(pos(e) || neg(e))) return;
    (byVoice[e.voice] ||= { pos: [], neg: [] })[pos(e) ? 'pos' : 'neg'].push(i);
  });
  const voices = Object.keys(byVoice);
  const aucOf = (ex, m, vs) => {
    const p = [];
    const n = [];
    for (const v of vs) {
      for (const i of byVoice[v].pos) p.push(METHODS[m].raw(ex[i]));
      for (const i of byVoice[v].neg) n.push(METHODS[m].raw(ex[i]));
    }
    return auc(p, n);
  };
  const point = aucOf(exB, mB, voices) - aucOf(exA, mA, voices);
  seed = 777;
  const diffs = [];
  for (let b = 0; b < B; b++) {
    const vs = voices.map(() => voices[Math.floor(rand() * voices.length)]);
    diffs.push(aucOf(exB, mB, vs) - aucOf(exA, mA, vs));
  }
  return { diff: +point.toFixed(4), ci95: [+pct(diffs, 2.5).toFixed(4), +pct(diffs, 97.5).toFixed(4)] };
}

function timing(refs) {
  const word = load(`thaathaa__${CHILDREN[7]}__child`);
  const clip = concat([word, word]).slice(0, 24000);
  const p = PARENTS[1];
  const twoRefs = refs[p][WI.thaathaa];
  const cohort = STARTER.filter((w) => w !== 'thaathaa').map((w) => refs[p][WI[w]]);
  const time = (f) => {
    f();
    const N = 20;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) f();
    return +((performance.now() - t0) / N).toFixed(1);
  };
  return {
    scoreAttempt_1_5s_2refs: time(() => scoreAttempt(clip, twoRefs)),
    scoreAttempt_1_5s_2refs_cohort19_targetWarp: time(() => scoreAttempt(clip, twoRefs, 16000, { cohort, method: 'cohort', cohortWarps: 'target' })),
    scoreAttempt_1_5s_2refs_cohort19_allWarps: time(() => scoreAttempt(clip, twoRefs, 16000, { cohort, method: 'cohort', cohortWarps: 'all' })),
  };
}

/** The engine's own scoreAttempt must agree with the tensor-derived numbers. */
function consistencyCheck(ex, refs) {
  for (const e of [ex.find((x) => x.row === 'same' && x.rel === 'accent'), ex.find((x) => x.row === 'same' && x.rel === 'tamil' && x.target === 'kaar')]) {
    const cohort = STARTER.filter((w) => w !== e.target).map((w) => refs[e.parent][WI[w]]);
    const pcm = load(`${e.target}__${e.voice}__child`);
    const a = scoreAttempt(pcm, refs[e.parent][WI[e.target]], 16000, { cohort, cohortWarps: 'target' });
    const b = scoreAttempt(pcm, refs[e.parent][WI[e.target]], 16000, { cohort, cohortWarps: 'all' });
    const ok = Math.abs(a.distance - e.dt) < 1e-9 && Math.abs(a.margin - e.margin) < 1e-9 && Math.abs(b.margin - e.marginAll) < 1e-9 && a.bestWarp === e.warp;
    if (!ok) throw new Error(`scoreAttempt disagrees with the calibration tensor: ${JSON.stringify({ a: [a.distance, a.margin, b.margin, a.bestWarp], e: [e.dt, e.margin, e.marginAll, e.warp] })}`);
    if (looksLikeSameVoice(a)) throw new Error('looksLikeSameVoice fired on a child-like attempt');
  }
  const p = PARENTS[0];
  const take3 = scoreAttempt(load(`kaar__${p}__take3`), refs[p][WI.kaar]);
  if (!looksLikeSameVoice(take3)) throw new Error(`looksLikeSameVoice missed the parent's 3rd take: ${take3.bestWarp} ${take3.distance}`);
}

const shippedMethod = () => (DEFAULT_METHOD === 'absolute' ? 'absolute' : COHORT.warps === 'all' ? 'cohortAllWarps' : 'cohort');

function run() {
  ensureClips();
  const sweep = [];
  let shipped = null;
  for (const features of FEATURE_SWEEP) {
    const t0 = performance.now();
    const { ex, refs } = buildExamples(features);
    const r = evaluate(ex);
    const isShipped = features.deltas === FEATURES.deltas;
    console.log(`\n=== features deltas=${features.deltas}${isShipped ? ' (shipped)' : ''}: ${ex.length} examples in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
    printTable('held-out: constants fitted on the opposite (voice half, word half) quadrant', r);
    sweep.push({ features, auc: r.aucs, table: r.table, fittedOnAll: r.allFit, ex });
    if (isShipped) shipped = { ex, refs, r };
  }
  const { ex, refs, r } = shipped;
  consistencyCheck(ex, refs);
  const sm = shippedMethod();

  const ex0 = sweep.find((s) => s.features.deltas === 0).ex;
  const exOf = (d) => sweep.find((s) => s.features.deltas === d)?.ex;
  const comparisons = {
    'cohort@target-warp - absolute': bootstrapAucDiff(ex0, 'absolute', ex0, 'cohort'),
    'cohort@all-warps - absolute': bootstrapAucDiff(ex0, 'absolute', ex0, 'cohortAllWarps'),
    'cohort@all-warps - cohort@target-warp': bootstrapAucDiff(ex0, 'cohort', ex0, 'cohortAllWarps'),
    'near-miss: cohort@all-warps - absolute': bootstrapAucDiff(ex0, 'absolute', ex0, 'cohortAllWarps', 'nearMiss'),
    ...(exOf(1) ? {
      'absolute: deltas 0.5 - 0': bootstrapAucDiff(ex0, 'absolute', exOf(0.5), 'absolute'),
      'absolute: deltas 1 - 0': bootstrapAucDiff(ex0, 'absolute', exOf(1), 'absolute'),
      'cohort@all-warps: deltas 0.5 - 0': bootstrapAucDiff(ex0, 'cohortAllWarps', exOf(0.5), 'cohortAllWarps'),
      'cohort@all-warps: deltas 1 - 0': bootstrapAucDiff(ex0, 'cohortAllWarps', exOf(1), 'cohortAllWarps'),
      'near-miss, cohort@all-warps: deltas 1 - 0': bootstrapAucDiff(ex0, 'cohortAllWarps', exOf(1), 'cohortAllWarps', 'nearMiss'),
    } : {}),
  };
  console.log('\nAUC differences (same vs different word, real speakers), paired bootstrap over child voices, 95% CI:');
  for (const [k, v] of Object.entries(comparisons)) console.log(`  ${k.padEnd(44)} ${v.diff >= 0 ? '+' : ''}${v.diff}  [${v.ci95[0]}, ${v.ci95[1]}]`);

  console.log(`\nnear-miss forms (held-out, child-like real speakers), 50+ / 75+ / mean:  ${MN.map((m) => SHORT[m]).join('  |  ')}`);
  for (const [k, f] of Object.entries(r.nearMissForms)) {
    console.log(`  ${k.padEnd(26)}${MN.map((m) => `${fmtPct(f[m]['50+'])} ${fmtPct(f[m]['75+'])} ${String(f[m].mean).padStart(4)}`).join('  |')}   ${f.kind}`);
  }
  console.log('\nuncertainty (held-out): flagged same / diff / near-miss;  false pass (diff 50+) all -> unflagged;  near-miss 50+ all -> unflagged;  false fail (same <50) all -> unflagged');
  for (const [k, u] of Object.entries(r.uncertainty)) {
    console.log(`  ${k.padEnd(28)} ${fmtPct(u.flaggedSame)} ${fmtPct(u.flaggedDiff)} ${fmtPct(u.flaggedNearMiss)}   FP ${fmtPct(u.falsePassAll)} -> ${fmtPct(u.falsePassUnflagged)}   NM ${fmtPct(u.nearMissPassAll)} -> ${fmtPct(u.nearMissPassUnflagged)}   FF ${fmtPct(u.falseFailAll)} -> ${fmtPct(u.falseFailUnflagged)}`);
  }
  console.log('best warp share:', JSON.stringify(r.warpUse));
  console.log(`\nsame voice (best warp 1 and distance < threshold): fitted on all ${JSON.stringify(r.sameVoice.fittedOnAll)}, shipped ${SAME_VOICE.maxDistance}`);
  console.log('  held-out (threshold fitted on the other word half):', JSON.stringify(r.sameVoice.heldOut));
  console.log('  with shipped threshold:                          ', JSON.stringify(r.sameVoice.withShipped));
  console.log('\nmost confusable (target <- said), held-out mean score / 50+:');
  for (const p of r.confusable) console.log(`  ${p.pair.padEnd(20)}${MN.map((m) => ` ${String(p[m].mean).padStart(3)} ${fmtPct(p[m]['50+'])}`).join('  |')}`);

  const t = timing(refs);
  console.log(`\ntiming (Node): 1.5 s attempt vs 2 refs ${t.scoreAttempt_1_5s_2refs} ms; + 19-word cohort: target warp ${t.scoreAttempt_1_5s_2refs_cohort19_targetWarp} ms, all warps ${t.scoreAttempt_1_5s_2refs_cohort19_allWarps} ms`);

  console.log(`\nfitted on ALL data (shipped features): ${MN.map((m) => `${SHORT[m]} ${JSON.stringify(r.allFit[m])}`).join('  ')}`);
  const bySize = Object.fromEntries(['cohort', 'cohortAllWarps'].map((m) => [m,
    [...Object.entries(SIZES).map(([v, n]) => ({ n, ...r.allFit[`${m}:${v}`] })), { n: STARTER.length - 1, ...r.allFit[m] }]]));
  for (const [m, b] of Object.entries(bySize)) console.log(`  ${SHORT[m]} bySize: ${JSON.stringify(b)}`);
  const shippedTable = COHORT.bySize[COHORT.warps === 'all' ? 'all' : 'target'];
  const fittedTable = bySize[COHORT.warps === 'all' ? 'cohortAllWarps' : 'cohort'];
  if (JSON.stringify(shippedTable.map(({ n, good, bad }) => [n, good, bad])) !== JSON.stringify(fittedTable.map(({ n, good, bad }) => [n, good, bad]))) {
    console.log('  -> COHORT.bySize in score.js differs from this fit: update it');
  }
  if (r.allFit.absolute.good !== SCORING.good || r.allFit.absolute.bad !== SCORING.bad) console.log('  -> SCORING in score.js differs from this fit: update it');
  if (r.sameVoice.fittedOnAll.threshold !== SAME_VOICE.maxDistance) console.log('  -> SAME_VOICE.maxDistance in score.js differs from this fit: update it');
  console.log(`in score.js: SCORING ${JSON.stringify(SCORING)}  COHORT ${JSON.stringify(COHORT)}  FEATURES ${JSON.stringify(FEATURES)}  DEFAULT_METHOD '${DEFAULT_METHOD}' (-> ${SHORT[sm]})`);
  console.log('\nfeature sweep, AUC same vs different word (unrecorded) / near-miss:');
  for (const s of sweep) console.log(`  deltas=${s.features.deltas}: ${MN.map((m) => `${SHORT[m]} ${s.auc[m].diffUnrecorded} / ${s.auc[m].nearMiss}`).join('   ')}`);

  const summary = {
    createdAt: new Date().toISOString(),
    data: 'synthetic Tamil TTS speech (Microsoft edge-tts neural voices); child-like = pitch + formants x1.35 (asetrate), tempo restored. Not real children.',
    parents: PARENTS, children: CHILDREN, voiceHalfA: [...VOICE_HALF_A], words: STARTER, extraWords: EXTRA_WORDS, nearMiss: NEAR_MISS,
    takes: { take2: TAKE2, take3: TAKE3 },
    method: {
      heldOut: 'constants fitted on one (child-voice half, target-word half) quadrant and tested on the opposite quadrant (other voices and other target words); the 4 test quadrants are pooled',
      real: 'real = the child voice is a different TTS model from the parent (near-copy ta-LK/MY/SG voices against their own ta-IN model excluded)',
      unrecorded: 'cohort for a different word excludes the said word (the parent has not recorded it); "recorded" keeps it',
      passAtFpr5: 'share passing a held-out threshold set to pass 5% of real-speaker different words (matched operating point)',
      auc: 'ROC AUC of the raw value (-distance, or margin) for same word vs different word, real-speaker pairs; threshold-free',
      fitTargets: { absolute: FIT, cohort: FIT_COHORT, note: 'absolute fitted on all-voice different words; cohort on real-speaker unrecorded different words' },
      methods: SHORT,
    },
    shipped: { features: FEATURES, scoring: SCORING, cohort: COHORT, defaultMethod: DEFAULT_METHOD, evaluatedAs: sm, uncertain: UNCERTAIN, sameVoice: SAME_VOICE },
    fittedOnAll: r.allFit,
    cohortBySize: bySize,
    heldOutFits: r.fits,
    table: r.table,
    auc: r.aucs,
    perChildVoiceSame50: r.perVoice,
    nearMissForms: r.nearMissForms,
    uncertainty: r.uncertainty,
    bestWarpShare: r.warpUse,
    sameVoice: r.sameVoice,
    confusablePairs: r.confusable,
    aucComparisons: comparisons,
    featureSweep: sweep.map((s) => ({ features: s.features, auc: s.auc, fittedOnAll: s.fittedOnAll, table: Object.fromEntries(Object.entries(s.table).map(([k, v]) => [k, Object.fromEntries(['n', ...MN].map((m) => [m, v[m]]))])) })),
    timingMs: t,
  };
  const out = `${JSON.stringify(summary, null, 2)}\n`;
  fs.writeFileSync(path.join(dir, 'summary.json'), out);
  fs.writeFileSync(path.join(here, '..', 'docs', 'calibration-summary.json'), out);
  console.log(`\nwrote ${path.join(dir, 'summary.json')} and docs/calibration-summary.json`);
}

run();

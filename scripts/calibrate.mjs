// Tunes the distance -> score mapping in src/audio/score.js on real Tamil speech.
//
//   node scripts/calibrate.mjs <work-dir>
//
// 1. Generates every starter word in the Tamil neural voices (India, Sri Lanka,
//    Malaysia, Singapore) with edge-tts, plus a 2nd, slower and slightly
//    higher "take" for the two parent voices (a parent says each word twice).
// 2. Makes a "child-like" copy of each clip: pitch and formants raised 35%,
//    speed restored, the way a small child's voice sits higher than an adult's.
// 3. Uses two voices as the "parent" (refs = take 1 + take 2, as in the app)
//    and the six others, raised, as the "child", then compares the SAME word
//    against a DIFFERENT word through the real scorer (trim, VTLN warps, DTW).
// 4. Prints a summary table, the most confusable word pairs and the timing of
//    one scoreAttempt call, fits SCORING, and writes <work-dir>/summary.json.
// A good mapping gives most same-word attempts 50+ and few different words 50+.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORDS } from '../src/data/words.js';
import { prepareReference, scoreAttempt, attemptFeatures, matchDistance, SCORING } from '../src/audio/score.js';
import { trimSilence, concat } from '../src/audio/dsp.js';

const dir = path.resolve(process.argv[2] || 'calibration');
const PARENTS = ['ta-IN-PallaviNeural', 'ta-IN-ValluvarNeural'];
// The ta-LK/MY/SG voices turn out to share the two ta-IN voice models (one
// female, one male) with different prosody: against a parent of the same
// model they are a near-copy, not a different speaker. The multilingual
// voices speak Tamil with an accent (Whisper transcribes them correctly) and
// are genuinely different speakers, so they carry the honest numbers.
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
const MODEL = {
  'ta-IN-PallaviNeural': 'F', 'ta-LK-SaranyaNeural': 'F', 'ta-MY-KaniNeural': 'F', 'ta-SG-VenbaNeural': 'F',
  'ta-IN-ValluvarNeural': 'M', 'ta-LK-KumarNeural': 'M', 'ta-MY-SuryaNeural': 'M', 'ta-SG-AnbuNeural': 'M',
};
/** 'copy' = same TTS model as the parent; 'tamil' = the other Tamil model; 'accent' = multilingual voice. */
const relation = (parent, child) => (!MODEL[child] ? 'accent' : MODEL[child] === MODEL[parent] ? 'copy' : 'tamil');
const VOICES = [...PARENTS, ...CHILDREN];
const TAKE2 = { rate: '-15%', pitch: '+8Hz' };
// Fit targets: different words 75+ at most this often, and 50+ at most this often.
const FIT = { diff75: 0.04, diff50: 0.12 };
const here = path.dirname(fileURLToPath(import.meta.url));

function ensureClips() {
  const jobs = [];
  for (const w of WORDS) {
    for (const v of VOICES) jobs.push({ text: w.ta, voice: v, out: path.join(dir, 'mp3', `${w.id}__${v}.mp3`) });
    for (const v of PARENTS) jobs.push({ text: w.ta, voice: v, ...TAKE2, out: path.join(dir, 'mp3', `${w.id}__${v}__take2.mp3`) });
  }
  fs.mkdirSync(dir, { recursive: true });
  const jobFile = path.join(dir, 'jobs.json');
  fs.writeFileSync(jobFile, JSON.stringify(jobs));
  if (jobs.some((j) => !fs.existsSync(j.out))) {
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
    if (!base.endsWith('__take2') && !fs.existsSync(child)) {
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

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

const toScore = (d, { good, bad }) => Math.round(Math.max(0, Math.min(100, (100 * (bad - d)) / (bad - good))));
const share = (arr, f) => arr.filter(f).length / arr.length;
const fmtPct = (x) => `${(100 * x).toFixed(1)}%`.padStart(6);

/**
 * score >= 75  <=>  d <= 0.75*good + 0.25*bad ;  score >= 50  <=>  d <= (good+bad)/2.
 * Put those two thresholds at the FIT quantiles of different-word distances.
 */
function fitScoring(diff) {
  const t75 = pct(diff, 100 * FIT.diff75);
  const t50 = pct(diff, 100 * FIT.diff50);
  const span = 4 * Math.max(0.01, t50 - t75);
  const good = Math.floor((t50 - span / 2) * 100) / 100;
  const bad = Math.floor((t50 + span / 2) * 100) / 100;
  return { good, bad };
}

function run() {
  ensureClips();
  const trim = (pcm) => trimSilence(pcm, 16000);

  // References: parent take 1 + take 2, the way the app records them.
  const refs = {};
  for (const p of PARENTS) for (const w of WORDS) {
    refs[`${p}/${w.id}`] = [prepareReference(load(`${w.id}__${p}`)), prepareReference(load(`${w.id}__${p}__take2`))];
  }
  // Attempts: features at every VTLN warp, computed once per clip.
  const child = {};
  const adult = {};
  for (const c of CHILDREN) for (const w of WORDS) {
    child[`${c}/${w.id}`] = attemptFeatures(trim(load(`${w.id}__${c}__child`)));
    adult[`${c}/${w.id}`] = attemptFeatures(trim(load(`${w.id}__${c}`)));
  }

  // Rows: 'same*' = the child says the target word, 'diff*' = a different word.
  // Real = the child voice is a genuinely different speaker from the parent.
  const rows = { same: [], sameAccent: [], sameTamil: [], sameCopy: [], sameOneRef: [], otherAdult: [], take2: [], diff: [], diffReal: [] };
  const pairs = {}; // "target<-said" -> distances (real speakers only)
  const perVoice = {};
  for (const p of PARENTS) for (const w of WORDS) {
    const r = refs[`${p}/${w.id}`];
    rows.take2.push(matchDistance(attemptFeatures(r[1].pcm), [r[0]]));
    for (const c of CHILDREN) {
      const rel = relation(p, c);
      const d = matchDistance(child[`${c}/${w.id}`], r);
      rows[{ accent: 'sameAccent', tamil: 'sameTamil', copy: 'sameCopy' }[rel]].push(d);
      if (rel !== 'copy') {
        rows.same.push(d);
        (perVoice[c] ||= []).push(d);
        rows.sameOneRef.push(matchDistance(child[`${c}/${w.id}`], [r[0]]));
        rows.otherAdult.push(matchDistance(adult[`${c}/${w.id}`], r));
      }
      for (const o of WORDS) {
        if (o.id === w.id) continue;
        const dd = matchDistance(child[`${c}/${o.id}`], r);
        rows.diff.push(dd);
        if (rel !== 'copy') {
          rows.diffReal.push(dd);
          (pairs[`${w.id}<-${o.id}`] ||= []).push(dd);
        }
      }
    }
  }

  // Fit on ALL different-word pairs, including the near-copy voices: that is
  // the harder case (no speaker difference to help) and stands in for a
  // child's own approved attempt being used as a reference.
  const fitted = fitScoring(rows.diff);
  const LABELS = {
    same: 'SAME word, child-like, real speakers (2 refs)',
    sameAccent: '  of which accented voices',
    sameTamil: '  of which other Tamil voice model',
    sameOneRef: 'SAME word, real speakers, 1 ref only',
    otherAdult: 'SAME word, adult (not raised), real speakers',
    sameCopy: 'SAME word, near-copy voice (optimistic)',
    take2: "parent's 2nd take vs 1st take",
    diff: 'DIFFERENT word, all voices',
    diffReal: 'DIFFERENT word, real speakers',
  };
  const table = (scoring) => Object.entries(LABELS).map(([k, label]) => {
    const scores = rows[k].map((d) => toScore(d, scoring));
    return { row: k, label, n: scores.length, '50+': share(scores, (s) => s >= 50), '75+': share(scores, (s) => s >= 75), medianScore: pct(scores, 50), medianDistance: +pct(rows[k], 50).toFixed(3) };
  });
  const print = (title, scoring) => {
    console.log(`\n${title}  good=${scoring.good} bad=${scoring.bad}`);
    console.log(`${'case'.padEnd(46)}${'n'.padStart(6)}${'50+'.padStart(8)}${'75+'.padStart(8)}  median score / distance`);
    const t = table(scoring);
    for (const r of t) console.log(`${r.label.padEnd(46)}${String(r.n).padStart(6)}  ${fmtPct(r['50+'])}  ${fmtPct(r['75+'])}  ${String(r.medianScore).padStart(4)} / ${r.medianDistance}`);
    return t;
  };

  const show = (name, arr) => console.log(`${name.padEnd(12)}`, [5, 10, 25, 50, 75, 90].map((p) => `p${p}=${pct(arr, p).toFixed(3)}`).join('  '), `n=${arr.length}`);
  console.log('DTW distance percentiles');
  show('same word', rows.same);
  show('diff word', rows.diff);
  show('diff (real)', rows.diffReal);
  show('2nd take', rows.take2);

  const currentTable = print('Current SCORING', SCORING);
  const fittedTable = print(`Fitted SCORING (diff 75+ <= ${100 * FIT.diff75}%, 50+ <= ${100 * FIT.diff50}%)`, fitted);
  if (fitted.good !== SCORING.good || fitted.bad !== SCORING.bad) {
    console.log(`\n-> set SCORING = { good: ${fitted.good}, bad: ${fitted.bad} } in src/audio/score.js`);
  }

  // Per child voice (real-speaker pairs only), same word 50+ with current SCORING.
  console.log('\nsame word 50+ by child voice:', Object.entries(perVoice)
    .map(([v, ds]) => `${v.replace(/Neural$/, '')} ${fmtPct(share(ds, (d) => toScore(d, SCORING) >= 50)).trim()}`).join(', '));

  // Confusable pairs (current SCORING): how often a child saying `said` gets 50+ on `target`.
  const pairStats = Object.entries(pairs).map(([k, ds]) => {
    const scores = ds.map((d) => toScore(d, SCORING));
    return { pair: k, n: scores.length, '50+': share(scores, (s) => s >= 50), '75+': share(scores, (s) => s >= 75), meanScore: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) };
  }).sort((a, b) => b.meanScore - a.meanScore);
  console.log('\nmost confusable (target <- what the child said), current SCORING:');
  for (const p of pairStats.slice(0, 12)) console.log(`  ${p.pair.padEnd(22)} mean ${String(p.meanScore).padStart(3)}  50+ ${fmtPct(p['50+'])}  75+ ${fmtPct(p['75+'])}`);
  const WATCH = ['paal<-poo', 'poo<-paal', 'appa<-amma', 'amma<-appa', 'paappa<-appa', 'appa<-paappa', 'poo<-poonai', 'poonai<-poo', 'maamaa<-amma', 'paatti<-paappa'];
  console.log('watch list:');
  for (const k of WATCH) {
    const p = pairStats.find((x) => x.pair === k);
    if (p) console.log(`  ${k.padEnd(22)} mean ${String(p.meanScore).padStart(3)}  50+ ${fmtPct(p['50+'])}  75+ ${fmtPct(p['75+'])}`);
  }

  // Timing: one 1.5 s attempt against 2 references, through the full scoreAttempt.
  const word = load(`thaathaa__${CHILDREN[0]}__child`);
  const clip = concat([word, word]).slice(0, 24000);
  const twoRefs = refs[`${PARENTS[1]}/thaathaa`];
  scoreAttempt(clip, twoRefs); // warm up
  const N = 20;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) scoreAttempt(clip, twoRefs);
  const ms = (performance.now() - t0) / N;
  console.log(`\nscoreAttempt, 1.5 s clip vs 2 refs: ${ms.toFixed(1)} ms`);

  const example = scoreAttempt(load(`paal__${CHILDREN[0]}__child`), refs[`${PARENTS[0]}/paal`]);
  console.log('example paal (child-like) vs paal (parent):', example.status, example.score, example.distance?.toFixed(3));

  const summary = {
    createdAt: new Date().toISOString(),
    parents: PARENTS, children: CHILDREN, words: WORDS.map((w) => w.id), take2: TAKE2,
    childTransform: 'pitch + formants x1.35 (asetrate), tempo restored',
    note: 'ta-LK/MY/SG voices share the ta-IN voice models; rows marked real exclude same-model (near-copy) pairs',
    scoring: { current: SCORING, fitted, fitTargets: FIT },
    percentiles: Object.fromEntries(Object.entries(rows).map(([k, a]) => [k, Object.fromEntries([5, 10, 25, 50, 75, 90].map((p) => [`p${p}`, +pct(a, p).toFixed(4)]))])),
    table: { current: currentTable, fitted: fittedTable },
    confusablePairs: pairStats.slice(0, 20),
    watchList: WATCH.map((k) => pairStats.find((x) => x.pair === k)).filter(Boolean),
    perChildVoiceSame50: Object.fromEntries(Object.entries(perVoice).map(([v, ds]) => [v, share(ds, (d) => toScore(d, SCORING) >= 50)])),
    timingMs: { scoreAttempt_1_5s_2refs: +ms.toFixed(2) },
  };
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log(`\nwrote ${path.join(dir, 'summary.json')}`);
}

run();

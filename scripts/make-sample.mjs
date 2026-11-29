// Generate the "sample family" parent recordings: public/sample/<id>-1.wav and <id>-2.wav for the
// five starter words, so a first-time visitor can try a session before recording anything.
// Two takes per word (take 2 slightly slower), synthetic voice via scripts/gen_tts.py (edge-tts),
// then ffmpeg to 16 kHz mono 16-bit WAV with leading/trailing silence trimmed.
// Existing WAVs are skipped; pass --force to redo all.
// Usage: node scripts/make-sample.mjs [--force]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, statSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_WORD_IDS } from '../src/data/sample.js';
import { wordById } from '../src/data/words.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'sample');
const VOICE = 'ta-IN-PallaviNeural';
const RATES = ['+0%', '-8%']; // take 1, take 2
const force = process.argv.includes('--force');

mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'vernacura-sample-'));

const takes = SAMPLE_WORD_IDS.flatMap((id) =>
  RATES.map((rate, i) => ({
    id,
    text: wordById(id).ta,
    rate,
    mp3: join(tmp, `${id}-${i + 1}.mp3`),
    wav: join(outDir, `${id}-${i + 1}.wav`),
  })),
);
for (const t of takes) if (force && existsSync(t.wav)) rmSync(t.wav);
const todo = takes.filter((t) => !existsSync(t.wav) || statSync(t.wav).size === 0);

if (todo.length) {
  const jobsPath = join(tmp, 'jobs.json');
  writeFileSync(
    jobsPath,
    JSON.stringify(todo.map((t) => ({ text: t.text, voice: VOICE, rate: t.rate, out: t.mp3 }))),
    'utf8',
  );
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  for (let round = 1; round <= 3; round++) {
    const r = spawnSync(python, [join(root, 'scripts', 'gen_tts.py'), jobsPath], {
      stdio: 'inherit',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    if (r.error) {
      console.error(`could not run ${python}: ${r.error.message}`);
      process.exit(1);
    }
    const missing = todo.filter((t) => !existsSync(t.mp3) || statSync(t.mp3).size === 0);
    if (missing.length === 0) break;
    if (round === 3) {
      console.error(`missing:\n${missing.map((t) => t.mp3).join('\n')}`);
      process.exit(1);
    }
  }
  // Trim silence at both ends (keep ~60 ms), short fade, 16 kHz mono s16.
  const trim =
    'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,' +
    'areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,areverse';
  for (const t of todo) {
    const r = spawnSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', t.mp3, '-af', trim, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', t.wav],
      { stdio: 'inherit' },
    );
    if (r.error || r.status !== 0) {
      console.error(`ffmpeg failed for ${t.wav}${r.error ? `: ${r.error.message}` : ''}`);
      process.exit(1);
    }
  }
}

rmSync(tmp, { recursive: true, force: true });
const total = takes.reduce((n, t) => n + statSync(t.wav).size, 0);
console.log(`${takes.length} sample takes in ${outDir} (${(total / 1024).toFixed(0)} KB total)`);

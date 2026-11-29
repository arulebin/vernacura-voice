// Generate the app's voice prompts for every phrase in src/data/phrases.js with edge-tts
// (free Microsoft neural voices, no key). Existing files are skipped; pass --force to redo all.
//   Tamil (default):  public/audio/<id>.mp3     from `ta`, ta-IN-PallaviNeural, -10%
//   English (--lang en): public/audio/en/<id>.mp3  from `en`, en-IN-NeerjaNeural, -5%
// Usage: node scripts/make-audio.mjs [--lang ta|en] [--force]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync, statSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHRASES } from '../src/data/phrases.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LANG_OPTS = {
  ta: { dir: join(root, 'public', 'audio'), voice: 'ta-IN-PallaviNeural', rate: '-10%' },
  en: { dir: join(root, 'public', 'audio', 'en'), voice: 'en-IN-NeerjaNeural', rate: '-5%' },
};
const argLang = process.argv.find((a) => a.startsWith('--lang='))?.slice(7) ??
  process.argv[process.argv.indexOf('--lang') + 1];
const lang = process.argv.some((a) => a === '--lang' || a.startsWith('--lang=')) ? argLang : 'ta';
if (!LANG_OPTS[lang]) {
  console.error(`unknown --lang ${lang}; use ta or en`);
  process.exit(1);
}
const { dir: outDir, voice: VOICE, rate: RATE } = LANG_OPTS[lang];
const force = process.argv.includes('--force');

mkdirSync(outDir, { recursive: true });
const jobs = Object.entries(PHRASES).map(([id, p]) => {
  const out = join(outDir, `${id}.mp3`);
  if (force && existsSync(out)) rmSync(out);
  return { text: p[lang], voice: VOICE, rate: RATE, out };
});

const tmp = mkdtempSync(join(tmpdir(), 'vernacura-tts-'));
const jobsPath = join(tmp, 'jobs.json');
writeFileSync(jobsPath, JSON.stringify(jobs, null, 2), 'utf8');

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
  const missing = jobs.filter((j) => !existsSync(j.out) || statSync(j.out).size === 0);
  if (missing.length === 0) break;
  console.error(`round ${round}: ${missing.length} clip(s) missing, retrying`);
  if (round === 3) {
    console.error(missing.map((j) => j.out).join('\n'));
    process.exit(1);
  }
}

rmSync(tmp, { recursive: true, force: true });
const total = jobs.reduce((n, j) => n + statSync(j.out).size, 0);
console.log(`${jobs.length} clips in ${outDir} (${(total / 1024).toFixed(0)} KB total)`);

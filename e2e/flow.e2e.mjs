// End-to-end test of the whole voice flow in real Chrome with a fake microphone.
//
//   npm run e2e            (builds first)   or   node e2e/flow.e2e.mjs
//
// Chrome's --use-file-for-fake-audio-capture plays a WAV into getUserMedia, so
// the app hears real Tamil speech without anyone at the computer:
//   run 1: the "mic" says மீன் (meen) on a loop  -> record the word "fish"
//   run 2: the "mic" says பால் (paal) on a loop  -> record "milk", then practise.
// In practice the child-mic says பால், so "milk" must score high and "fish" low.
// Then the parent's voice note is sent, the therapist (PIN) replies by voice,
// and the parent's home screen must show the reply banner.
// Web Speech recognition is unavailable in headless Chrome, so this run also
// proves the on-screen button fallback works.

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT || 3100);
// E2E_BASE=http://localhost:3000 tests an already running app (e.g. `docker compose up`)
// instead of starting a local server. It expects an empty data volume.
const EXTERNAL = process.env.E2E_BASE;
const BASE = EXTERNAL || `http://localhost:${PORT}`;
const PIN = process.env.E2E_PIN || '1234'; // set E2E_PIN when testing a deployment with its own PIN
const SHOTS = path.join(root, 'e2e', 'screenshots');
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && fs.existsSync(p));

const results = [];
const consoleLog = [];
let current = null; // page in use, for failure screenshots
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

async function startServer(dataDir) {
  if (EXTERNAL) {
    const r = await fetch(`${BASE}/api/health`).catch(() => null);
    if (!r?.ok) throw new Error(`nothing healthy at ${BASE}`);
    return { kill() {} };
  }
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, THERAPIST_PIN: PIN, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return proc;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill();
  throw new Error('server did not start');
}

async function openBrowser(profileDir, wav) {
  const ctx = await chromium.launchPersistentContext(profileDir, {
    executablePath: CHROME,
    headless: process.env.HEADED ? false : true,
    viewport: { width: 420, height: 860 },
    permissions: ['microphone'],
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  // Both "parent" and "child" are the same synthetic voice here, so the
  // parent-overlap pitch check must be off (as the demo script also says).
  // The first-run setup (welcome, child's name, spoken consent) is skipped here: this test
  // covers the practice flow. The parent has already agreed, as the consent step records.
  await ctx.addInitScript(() => {
    localStorage.setItem('vernacura.settings', JSON.stringify({ pitchCheck: false, showEnglish: true }));
    localStorage.setItem('vernacura.onboarded', '1');
    if (!localStorage.getItem('vernacura.consent')) {
      localStorage.setItem('vernacura.consent', JSON.stringify({ at: new Date().toISOString(), method: 'tap', version: 1 }));
    }
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/api/')) errors.push(`${r.status()} ${r.url()}`);
  });
  page.on('console', (m) => {
    consoleLog.push(`[${m.type()}] ${m.text()}`);
    if (m.type() === 'error' && !/speech|recogn|network|favicon|Failed to load resource/i.test(m.text())) errors.push(m.text());
  });
  current = page;
  return { ctx, page, errors };
}

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

async function recordWord(page, taLabel, shotName) {
  await page.goto(BASE);
  await page.locator('.btn-wide.btn-secondary').first().click(); // "Add words"
  await page.locator('.tile', { hasText: taLabel }).first().click();
  await page.getByRole('button', { name: /Start recording|Record again/ }).click();
  await page.locator('.btn-yes').waitFor({ timeout: 90_000 }); // two takes + playback + "சரியா இருக்கா?"
  await shot(page, `${shotName}-ask`);
  await page.locator('.btn-yes').click();
  await page.getByText('Saved ✓').waitFor({ timeout: 15_000 });
  await shot(page, `${shotName}-saved`);
}

async function main() {
  if (!CHROME) throw new Error('No Chrome/Edge found; set CHROME_PATH');
  if (!EXTERNAL && !fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Run npm run build first');
  fs.mkdirSync(SHOTS, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vernacura-e2e-'));
  const dataDir = path.join(tmp, 'data');
  const profile = path.join(tmp, 'profile');
  const server = await startServer(dataDir);
  const fixture = (n) => path.join(root, 'e2e', 'fixtures', `${n}-loop.wav`);
  let ok = false;
  try {
    // Run 1: record "fish" while the mic says மீன்.
    var b = await openBrowser(profile, fixture('meen'));
    await b.page.goto(BASE);
    await shot(b.page, '01-home-empty');
    await recordWord(b.page, 'மீன்', '02-record-meen');
    check('record a word by voice (மீன்)', true, elapsed());
    await b.ctx.close();

    // Run 2: the mic now says பால்.
    b = await openBrowser(profile, fixture('paal'));
    const { page, errors } = b;
    await recordWord(page, 'பால்', '03-record-paal');
    check('record a second word by voice (பால்)', true, elapsed());

    await page.goto(BASE);
    await shot(page, '04-home-ready');
    await page.locator('.btn-start').click();
    let sawGreat = false;
    let sawCue = false;
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      if (await page.locator('h1', { hasText: "Today's practice" }).isVisible().catch(() => false)) break;
      const cls = (await page.locator('main.practice').getAttribute('class').catch(() => '')) || '';
      if (!sawGreat && cls.includes('band-great')) {
        sawGreat = true;
        await shot(page, '05-practice-great');
      }
      if (!sawCue && cls.includes('band-cue')) {
        sawCue = true;
        await shot(page, '06-practice-cue');
      }
      await page.waitForTimeout(250);
    }
    await page.locator('h1', { hasText: "Today's practice" }).waitFor({ timeout: 5_000 });
    check('practice session runs hands-free to the summary', true, elapsed());
    check('child saying the right word gets "great" (3 stars)', sawGreat);
    check('wrong word gets a cue', sawCue);

    const rows = await page.locator('table.results tbody tr').count();
    await shot(page, '07-summary');
    check('summary lists both words', rows === 2, `rows=${rows}`);
    // Voice note: starts by itself. It ends either on "Done talking" or by itself
    // after 3 s of silence (the fixture has 2.2 s gaps, so both happen); then send.
    const doneTalking = page.getByRole('button', { name: /Done talking/ });
    await doneTalking.or(page.locator('.btn-yes')).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
    if (await doneTalking.isVisible().catch(() => false)) await doneTalking.click().catch(() => {});
    await page.locator('.btn-yes').waitFor({ timeout: 30_000 });
    await page.locator('.btn-yes').click();
    await page.getByText('Sent to the therapist ✓').waitFor({ timeout: 20_000 });
    await shot(page, '08-note-sent');

    const api = await (await fetch(`${BASE}/api/sessions`, { headers: { 'x-therapist-pin': PIN } })).json();
    const s = api[0];
    check('server received the session with a voice note and clips', api.length === 1 && s.hasNote && s.clips.length >= 1,
      `results=${s?.results?.length} clips=${s?.clips?.length}`);
    const best = Object.fromEntries((s?.results || []).map((r) => [r.wordId, r.best]));
    check('பால் scores high (≥ 75)', best.paal >= 75, `paal=${best.paal}`);
    check('மீன் scores low (< 50) when the child says பால்', best.meen < 50, `meen=${best.meen}`);
    const unauth = await fetch(`${BASE}/api/sessions`);
    check('therapist data needs the PIN', unauth.status === 401);

    // Therapist replies by voice.
    await page.goto(BASE);
    await page.locator('button.link', { hasText: /Therapist|தெரபிஸ்ட்/ }).first().click();
    await page.locator('input').first().fill(PIN);
    await page.locator('button[type="submit"]').click();
    await page.locator('.th-row').first().click();
    await page.locator('.th-chart svg').waitFor({ timeout: 10_000 });
    await shot(page, '09-therapist-detail');
    check('therapist sees the session chart', true);
    await page.getByRole('button', { name: /Record voice reply/ }).click();
    await page.getByRole('button', { name: /Stop/ }).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(2500);
    await page.getByRole('button', { name: /Stop/ }).click();
    await page.getByRole('button', { name: /Send to family/ }).click();
    await page.getByText('Reply sent.').waitFor({ timeout: 15_000 });
    await shot(page, '10-therapist-replied');
    check('therapist sends a voice reply', true);

    // Parent sees and plays the reply.
    await page.goto(BASE);
    await page.locator('.reply-banner').waitFor({ timeout: 10_000 });
    await shot(page, '11-home-reply-banner');
    await page.locator('.reply-banner').click();
    check('parent home shows the therapist reply banner', true);
    await page.waitForTimeout(1500);

    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await b.ctx.close();
    ok = results.every((r) => r.ok);
  } catch (e) {
    check('flow completed', false, e.message.split('\n')[0]);
    if (current) await shot(current, 'zz-failure').catch(() => {});
    if (typeof b !== 'undefined') await b.ctx.close().catch(() => {});
  } finally {
    server.kill();
    fs.writeFileSync(path.join(SHOTS, 'console.log'), consoleLog.join('\n'));
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch {}
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed in ${elapsed()}; screenshots in e2e/screenshots`);
  fs.writeFileSync(path.join(SHOTS, 'result.json'), JSON.stringify({ ok, results, seconds: (Date.now() - t0) / 1000 }, null, 2));
  process.exit(ok ? 0 : 1);
}

main();

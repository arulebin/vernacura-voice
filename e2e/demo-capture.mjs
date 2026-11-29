// Films the demo video's app footage: the real app in headless Chrome, driven by a scripted
// microphone. Nothing is mocked inside the app; only getUserMedia is replaced by a stream that
// carries synthetic speech (edge-tts) and a quiet noise floor.
//
//   npm run build && node e2e/demo-capture.mjs          (then: node scripts/compose-demo.mjs)
//
// Output in demo-out/capture/: frames/ + frames.json (CDP screencast JPEGs, each with its
// compositor timestamp), events.json (every audio
// playback, beep, mic clip and named mark, with Date.now() times), media/ (the exact audio
// the page played, including blob: WAVs), state.json (scores read back from the app).
//
// 1. Clips: demo-out/mic/*.wav are made with scripts/gen_tts.py + ffmpeg if missing.
//    Parent = ta-IN-PallaviNeural. Child = ta-IN-ValluvarNeural (+70 Hz) with pitch and
//    formants raised x1.35 (asetrate), tempo restored. TV = pink noise ~-26 dBFS.
//    The parent's English "apple" (English mode) is en-IN-PrabhatNeural.
// 2. Setup (not filmed): skips the first-run setup, gives consent, records மீன் and பந்து by
//    voice, then runs and sends two short sessions (one scored try per word) so the Progress
//    screen and the therapist's Trend view have a history. The filmed session then runs
//    பால் (added on camera) -> மீன் -> பந்து (see selectWords in src/session/runner.js).
//    Before filming, only the first-run keys (onboarded, child, consent, intake) are removed
//    from localStorage, so the filmed run starts on the language screen with the same family.
// 3. Filmed, 1440x900 desktop layout (explainer panel + phone frame): first run (language
//    தமிழ், welcome, child's name typed, consent tapped, the intake questions answered by tap,
//    the suggested start, "record our own words"), add பால் by voice, one tap to start, milk
//    (3 stars, parent taps Next), fish (wrong sound "oon": "listen" at once, then the word
//    slower; closer try "mee"; parent taps Correct, the Undo bar shows for 5 s), TV noise then
//    பந்து, summary with stars + voice note (Recording timer) + play it back + Yes send,
//    therapist PIN + Trend + word list search (meen, poo) + Saved + voice reply, parent:
//    reply banner (heard state) + Progress with "Practise next", then English mode: EN on
//    Home, the word grid's any-language tip, ஆப்பிள் recorded with an English "apple" (the
//    English prompts play), saved.
// Speech recognition (spoken commands, dictation) needs Chrome's online speech service, which
// headless Chrome lacks, so commands and answers are tapped and the name is typed.
// Settings stay at their defaults (pitch check ON, numbers off: the parent sees stars).

import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo-out');
const MIC = path.join(OUT, 'mic');
const CAP = path.join(OUT, 'capture');
const PORT = Number(process.env.DEMO_PORT || 3170);
const BASE = `http://localhost:${PORT}`;
const PIN = '1234';
const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && fs.existsSync(p));
const VIEW = { width: 1440, height: 900 }; // >= 1024 px: the desktop layout
const CHILD_NAME = 'கவின்';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. clips ----------

const CHILD = { voice: 'ta-IN-ValluvarNeural', pitch: '+70Hz' };
const CLIPS = [
  // name, text, voice, rate, pitch, kind (parent | child | plain)
  ['parent_paal_1', 'பால்', 'ta-IN-PallaviNeural', '+0%', '+0Hz', 'parent'],
  ['parent_paal_2', 'பால்', 'ta-IN-PallaviNeural', '-8%', '+0Hz', 'parent'],
  ['parent_meen_1', 'மீன்', 'ta-IN-PallaviNeural', '+0%', '+0Hz', 'parent'],
  ['parent_meen_2', 'மீன்', 'ta-IN-PallaviNeural', '-8%', '+0Hz', 'parent'],
  ['parent_pandhu_1', 'பந்து', 'ta-IN-PallaviNeural', '+0%', '+0Hz', 'parent'],
  ['parent_pandhu_2', 'பந்து', 'ta-IN-PallaviNeural', '-8%', '+0Hz', 'parent'],
  ['child_paal', 'பால்', CHILD.voice, '-10%', CHILD.pitch, 'child'],
  ['child_pandhu', 'பந்து', CHILD.voice, '-10%', CHILD.pitch, 'child'],
  ['child_padhu', 'பது', CHILD.voice, '+10%', CHILD.pitch, 'child'], // an early, weaker try at பந்து
  ['child_oon', 'ஊன்', CHILD.voice, '+10%', CHILD.pitch, 'child'], // wrong sound for மீன்: "oon"
  ['child_mee', 'மீ', CHILD.voice, '+10%', CHILD.pitch, 'child'], // closer try: "mee"
  ['parent_note', 'இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது.', 'ta-IN-PallaviNeural', '+0%', '+0Hz', 'parent'],
  ['therapist_reply', 'நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க.', 'ta-LK-KumarNeural', '+0%', '+0Hz', 'parent'],
  // English mode: the parent records ஆப்பிள் as an English "apple" (any language works).
  ['parent_apple_1', 'apple', 'en-IN-PrabhatNeural', '+0%', '+0Hz', 'parent'],
  ['parent_apple_2', 'apple', 'en-IN-PrabhatNeural', '-8%', '+0Hz', 'parent'],
];

function makeClips() {
  fs.mkdirSync(path.join(MIC, 'tts'), { recursive: true });
  const jobs = CLIPS.filter(([n]) => !fs.existsSync(path.join(MIC, `${n}.wav`))).map(([n, text, voice, rate, pitch]) => ({
    text, voice, rate, pitch, out: path.join(MIC, 'tts', `${n}.mp3`),
  }));
  if (jobs.length) {
    const jf = path.join(MIC, 'tts', 'jobs.json');
    fs.writeFileSync(jf, JSON.stringify(jobs, null, 1));
    execFileSync('python', [path.join(root, 'scripts', 'gen_tts.py'), jf], { stdio: 'inherit' });
  }
  for (const [n, , , , , kind] of CLIPS) {
    const wav = path.join(MIC, `${n}.wav`);
    if (fs.existsSync(wav)) continue;
    // edge-tts MP3 is 24 kHz. Child: play 1.35x faster (pitch + formants up), then restore tempo.
    const af = kind === 'child' ? 'asetrate=24000*1.35,aresample=16000,atempo=0.740741' : 'aresample=16000';
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(MIC, 'tts', `${n}.mp3`), '-af', af, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
  }
  const tv = path.join(MIC, 'tv_noise.wav');
  if (!fs.existsSync(tv)) {
    // "TV on": 5 s of band-limited pink noise with a slow speech-like wobble, about -26 dBFS RMS.
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=1:duration=5:seed=7', '-af',
      "highpass=f=150,lowpass=f=6000,volume='1+0.35*sin(2*PI*3.7*t)+0.2*sin(2*PI*1.3*t)':eval=frame,afade=t=in:d=0.15,afade=t=out:st=4.8:d=0.2,loudnorm=I=-25:LRA=5:TP=-6,aresample=16000",
      '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', tv]);
  }
}

// ---------- page instrumentation (runs before the app's own code) ----------

function initScript() {
  const log = (e) => {
    try {
      window.__demoLog(e);
    } catch {
      /* binding not ready */
    }
  };
  // Scripted microphone: one AudioContext feeds a MediaStreamDestination with a -65 dBFS noise
  // floor; __mic.play(name) mixes /__demo/<name>.wav into it. Every getUserMedia() gets a clone.
  let mic = null;
  const ensure = () => {
    if (mic) return mic;
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; // white noise, RMS 0.577
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const g = ctx.createGain();
    g.gain.value = Math.pow(10, -65 / 20) / 0.577;
    noise.connect(g).connect(dest);
    noise.start();
    mic = { ctx, dest, cache: new Map() };
    return mic;
  };
  const load = async (name) => {
    const m = ensure();
    if (!m.cache.has(name)) {
      const ab = await (await fetch(`/__demo/${name}.wav`)).arrayBuffer();
      m.cache.set(name, await m.ctx.decodeAudioData(ab));
    }
    return m.cache.get(name);
  };
  window.__mic = {
    load,
    async play(name) {
      const m = ensure();
      if (m.ctx.state !== 'running') await m.ctx.resume();
      const buf = await load(name);
      const s = m.ctx.createBufferSource();
      s.buffer = buf;
      s.connect(m.dest);
      const ended = new Promise((r) => (s.onended = r));
      s.start();
      log({ type: 'mic', name, t: Date.now() + m.ctx.baseLatency * 1000, dur: buf.duration });
      await ended;
      return buf.duration;
    },
  };
  navigator.mediaDevices.getUserMedia = async () => {
    const m = ensure();
    if (m.ctx.state !== 'running') await m.ctx.resume().catch(() => {});
    log({ type: 'gum', t: Date.now() });
    return new MediaStream(m.dest.stream.getAudioTracks().map((t) => t.clone()));
  };

  // Soundtrack log: every <audio> playback (blob: sources are saved), every oscillator (beep).
  let n = 0;
  const pid = Math.random().toString(36).slice(2, 7); // ids unique across page loads
  const b64 = (ab) => {
    let s = '';
    const u = new Uint8Array(ab);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const el = this;
    const id = `${pid}-${++n}`;
    const src = el.currentSrc || el.src || '';
    log({ type: 'media', id, src, t: Date.now(), rate: el.playbackRate, from: el.currentTime, volume: el.volume, muted: el.muted });
    if (src.startsWith('blob:') || src.includes('/api/')) {
      fetch(src)
        .then((r) => r.arrayBuffer())
        .then((ab) => window.__demoBlob(id, b64(ab)))
        .catch((e) => log({ type: 'blob-fail', id, err: String(e) }));
    }
    const on = (kind) => () => log({ type: `media-${kind}`, id, t: Date.now(), at: el.currentTime, rate: el.playbackRate });
    el.addEventListener('playing', on('playing'), { once: true });
    el.addEventListener('ended', on('ended'), { once: true });
    el.addEventListener('pause', on('pause'), { once: true });
    return origPlay.call(this);
  };
  const oStart = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (when = 0) {
    const lead = Math.max(0, when - this.context.currentTime);
    log({ type: 'osc', t: Date.now() + lead * 1000, freq: this.frequency.value, wave: this.type });
    return oStart.call(this, when);
  };
  const oStop = OscillatorNode.prototype.stop;
  OscillatorNode.prototype.stop = function (when = 0) {
    const lead = Math.max(0, when - this.context.currentTime);
    log({ type: 'osc-stop', t: Date.now() + lead * 1000 });
    return oStop.call(this, when);
  };

  // A tap ripple so viewers can see where the (scripted) finger tapped. Overlay only.
  addEventListener(
    'pointerdown',
    (e) => {
      const dot = document.createElement('div');
      dot.style.cssText = `position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;border-radius:50%;
        background:rgba(40,40,40,.28);border:3px solid rgba(255,255,255,.9);pointer-events:none;z-index:99999;
        transition:transform .5s ease-out,opacity .5s ease-out;`;
      document.documentElement.appendChild(dot);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        dot.style.transform = 'scale(1.6)';
        dot.style.opacity = '0';
      }));
      setTimeout(() => dot.remove(), 700);
    },
    true,
  );
}

// ---------- helpers ----------

const events = [];
const frames = []; // { f, t } screencast frames
const media = new Map(); // id -> saved file
const mark = (name, extra = {}) => {
  events.push({ type: 'mark', name, t: Date.now(), ...extra });
  console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${name}${extra.info ? ' ' + extra.info : ''}`);
};
let T0 = Date.now();

async function startServer(dataDir) {
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, THERAPIST_PIN: PIN, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return proc;
    } catch {}
    await sleep(200);
  }
  proc.kill();
  throw new Error('server did not start');
}

async function openContext(profile) {
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME,
    headless: !process.env.HEADED,
    viewport: VIEW,
    deviceScaleFactor: 1, // 1440x900 frames, shown 1:1 in the 1920x1080 composition
    colorScheme: 'light',
    locale: 'ta-IN',
    permissions: ['microphone'],
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'],
  });
  await ctx.exposeBinding('__demoLog', (_src, e) => {
    events.push(e);
  });
  await ctx.exposeBinding('__demoBlob', (_src, id, b64) => {
    const f = path.join(CAP, 'media', `blob-${id}.wav`);
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
    media.set(id, f);
  });
  await ctx.addInitScript(initScript);
  await ctx.route('**/__demo/*.wav', (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
    const f = path.join(MIC, name);
    if (!/^[\w-]+\.wav$/.test(name) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'no clip' });
    route.fulfill({ status: 200, contentType: 'audio/wav', body: fs.readFileSync(f) });
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on('pageerror', (e) => console.log('[pageerror]', String(e)));
  page.on('response', (r) => r.status() >= 400 && console.log('[http]', r.status(), r.url()));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(`[console.${m.type()}]`, m.text().slice(0, 160));
  });
  return { ctx, page };
}

/** Wait until an event matching pred appears after index `from`. */
async function waitEvent(pred, { from = 0, timeout = 30000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (let i = from; i < events.length; i++) if (pred(events[i])) return events[i];
    await sleep(15);
  }
  throw new Error('timed out waiting for an event');
}

/** Time a beep ends (osc-stop after the osc start), then a little more, then play the clip. */
async function afterNextBeep(page, from) {
  await waitEvent((e) => e.type === 'osc', { from });
  const stop = await waitEvent((e) => e.type === 'osc-stop', { from });
  const wait = stop.t - Date.now() + 250;
  if (wait > 0) await sleep(wait);
}

async function recordWordByVoice(page, taLabel, clips, { film = false, word = '', askWait = 700, dwell = 1600, scroll = false } = {}) {
  if (film) mark('words-grid');
  const tile = page.locator('.tile').filter({ has: page.locator('.tile-label', { hasText: new RegExp(`^${taLabel}$`) }) }).first();
  if (scroll) {
    await tile.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await sleep(900);
  }
  await tile.click();
  if (film) mark('recorder', { word });
  await sleep(film ? dwell : 300);
  let from = events.length;
  await page.getByRole('button', { name: /Start recording|Record again/ }).first().click();
  if (film) mark('rec-start', { word });
  for (const clip of clips) {
    await afterNextBeep(page, from);
    from = events.length;
    if (film) mark(`say-${clip}`);
    await page.evaluate((c) => window.__mic.play(c), clip);
  }
  await page.locator('.btn-yes').waitFor({ timeout: 60000 });
  if (film) mark('ask');
  // Let "சரியா இருக்கா?" finish before answering.
  const askFrom = events.length - 3;
  await waitEvent((e) => e.type === 'media-ended' && events.some((m) => m.type === 'media' && m.id === e.id && /ask_ok/.test(m.src)), {
    from: Math.max(0, askFrom - 10),
    timeout: 10000,
  }).catch(() => {});
  if (film) mark('ask-done', { word });
  await sleep(film ? askWait : 100);
  await page.locator('.btn-yes').click();
  if (film) mark('tap-yes', { word });
  await page.getByText('Saved ✓').first().waitFor({ timeout: 15000 });
  if (film) mark('saved', { word });
}

async function flash(page, name) {
  // A 400 ms magenta frame for audio/video sync; cut out of the final video.
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.id = '__sync';
    d.style.cssText = 'position:fixed;inset:0;background:#ff00ff;z-index:100000';
    document.documentElement.appendChild(d);
  });
  await page.waitForTimeout(60);
  mark(`sync-${name}-on`);
  await page.waitForTimeout(400);
  await page.evaluate(() => document.getElementById('__sync')?.remove());
  mark(`sync-${name}-off`);
}

// ---------- the practice session, driven by app state ----------

/**
 * Plays the child's clips and taps the parent's commands as the session reaches each phase.
 * opts.clips: { word: [clip for the 1st listening, 2nd, ...] } (the last one repeats)
 * opts.tvWord: play the TV noise during this word's first noise check
 * opts.command(word, band, listens): { cmd: 'next' | 'correct', wait } or null
 */
async function drivePractice(page, { clips, tvWord = null, command }) {
  const seen = {}; // word -> count of listening phases
  const tapped = new Set();
  let prev = '';
  let prevUndo = false;
  let tvPlayed = false;
  const deadline = Date.now() + 240000;
  const CMD = { next: 'அடுத்தது', correct: 'கரெக்ட்' };
  while (Date.now() < deadline) {
    const s = await page
      .evaluate(() => {
        const m = document.querySelector('main.practice');
        if (!m) return null;
        return {
          cls: m.className,
          word: document.querySelector('.picture-label')?.textContent || '',
          ear: Boolean(document.querySelector('.ear')),
          stars: document.querySelectorAll('.stars .star.on').length,
          undo: Boolean(document.querySelector('.undo-bar')),
        };
      })
      .catch(() => null);
    if (!s) {
      if (await page.locator('h1', { hasText: "Today's practice" }).isVisible().catch(() => false)) return;
      await sleep(40);
      continue;
    }
    const phase = (s.cls.match(/phase-(\w+)/) || [])[1];
    const band = (s.cls.match(/band-(\w+)/) || [])[1];
    const key = `${s.word}|${phase}|${band}|${s.ear}|${s.undo}`;
    if (key !== prev) {
      if (s.undo !== prevUndo) mark(s.undo ? 'undo-on' : 'undo-off', { word: s.word });
      prevUndo = s.undo;
      prev = key;
      mark(`ph:${s.word || '-'}:${phase}`, { word: s.word, phase, band, ear: s.ear, stars: s.stars, info: `${band} ${s.ear ? 'ear' : ''}` });
      if (phase === 'listening') {
        seen[s.word] = (seen[s.word] || 0) + 1;
        const list = clips[s.word] || [];
        const clip = list[Math.min(seen[s.word], list.length) - 1];
        if (clip) {
          await sleep(450);
          mark(`child-${clip}`);
          page.evaluate((c) => window.__mic.play(c), clip).catch(() => {});
        }
      }
      if (phase === 'noise' && s.word === tvWord && !tvPlayed) {
        tvPlayed = true;
        mark('tv-on');
        page.evaluate(() => window.__mic.play('tv_noise')).catch(() => {});
      }
      if (phase === 'command' && s.ear) {
        const id = `${s.word}|${seen[s.word] || 0}`;
        const c = !tapped.has(id) && command(s.word, band, seen[s.word] || 0);
        if (c) {
          tapped.add(id);
          await sleep(c.wait);
          mark(`tap-${c.cmd}`, { word: s.word });
          await page.locator('.btn-cmd', { hasText: CMD[c.cmd] }).click();
        }
      }
    }
    await sleep(30);
  }
  throw new Error('practice did not finish');
}

/** Summary: let the note flow run (optionally speaking a note), then send. */
async function sendSummary(page, { note = null, film = false } = {}) {
  const done = page.getByRole('button', { name: /Done talking/ });
  await done.waitFor({ timeout: 30000 });
  await page.waitForTimeout(film ? 500 : 200);
  if (note) {
    if (film) mark('note-say');
    await page.evaluate((c) => window.__mic.play(c), note);
    // The note ends by itself: 3 s of quiet, and never before 8 s (the Recording timer runs).
  } else {
    await done.click();
  }
  const from = events.length;
  await page.locator('.btn-yes').waitFor({ timeout: 30000 });
  if (film) mark('send-ask');
  await page.locator('.btn-yes').scrollIntoViewIfNeeded();
  if (film) {
    // "Shall I send this?": play the note back first, then Yes, send.
    await phraseEnded('send_ask', from).catch(() => {});
    await page.waitForTimeout(500);
    const pf = events.length;
    await page.locator('.btn-play-note').click();
    mark('note-play');
    const pm = await waitEvent((e) => e.type === 'media' && e.src.startsWith('blob:'), { from: pf, timeout: 10000 });
    await waitEvent((e) => (e.type === 'media-ended' || e.type === 'media-pause') && e.id === pm.id, { from: pf, timeout: 20000 }).catch(() => {});
    mark('note-played');
    await page.waitForTimeout(600);
  } else {
    await page.waitForTimeout(300);
  }
  await page.locator('.btn-yes').click();
  if (film) mark('tap-send');
  await page.getByText('Sent to the therapist ✓').waitFor({ timeout: 20000 });
  if (film) mark('sent');
}

/** Wait for the app to start (or stop) playing one of its phrases (public/audio/<id>.mp3). */
async function phrasePlaying(id, from, timeout = 20000) {
  const m = await waitEvent((e) => e.type === 'media' && e.src.endsWith(`/audio/${id}.mp3`), { from, timeout });
  return waitEvent((e) => e.type === 'media-playing' && e.id === m.id, { from, timeout });
}
async function phraseEnded(id, from, timeout = 30000) {
  const m = await waitEvent((e) => e.type === 'media' && e.src.endsWith(`/audio/${id}.mp3`), { from, timeout });
  return waitEvent((e) => (e.type === 'media-ended' || e.type === 'media-pause') && e.id === m.id, { from, timeout });
}
const untilT = async (t) => {
  const w = t - Date.now();
  if (w > 0) await sleep(w);
};

/** Smooth-scroll an element into view inside the phone frame (or the page). */
const scrollTo = (page, sel, block = 'start') =>
  page.evaluate(([s, b]) => document.querySelector(s)?.scrollIntoView({ block: b, behavior: 'smooth' }), [sel, block]);

// ---------- main ----------

async function main() {
  if (!CHROME) throw new Error('No Chrome found; set CHROME_PATH');
  if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Run npm run build first');
  makeClips();
  fs.rmSync(CAP, { recursive: true, force: true });
  fs.mkdirSync(path.join(CAP, 'media'), { recursive: true });
  // The app's phrases: Tamil audio/<id>.mp3, English audio/en/<id>.mp3 (saved as en_<id>.mp3).
  for (const f of fs.readdirSync(path.join(root, 'public', 'audio'))) {
    if (f.endsWith('.mp3')) fs.copyFileSync(path.join(root, 'public', 'audio', f), path.join(CAP, 'media', f));
  }
  for (const f of fs.readdirSync(path.join(root, 'public', 'audio', 'en'))) {
    if (f.endsWith('.mp3')) fs.copyFileSync(path.join(root, 'public', 'audio', 'en', f), path.join(CAP, 'media', `en_${f}`));
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vernacura-demo-'));
  const profile = path.join(tmp, 'profile');
  const server = await startServer(path.join(tmp, 'data'));
  let ok = false;
  const setupScores = [];
  try {
    // ---- setup, not filmed ----
    let b = await openContext(profile);
    const p = b.page;
    await p.goto(BASE);
    await p.locator('.ob-skip').click(); // the first-run setup is filmed below
    await p.locator('.btn-start').waitFor();
    await p.locator('button.btn-secondary.btn-wide').first().click(); // Add words: consent first
    await p.locator('.ob-yes-no .btn-yes').click();
    await p.locator('.aw-tabs').waitFor({ timeout: 20000 });
    await recordWordByVoice(p, 'மீன்', ['parent_meen_1', 'parent_meen_2']);
    await p.locator('.bar .btn-quiet').first().click(); // ← Words
    await recordWordByVoice(p, 'பந்து', ['parent_pandhu_1', 'parent_pandhu_2']);
    await p.locator('.bar .btn-quiet').first().click(); // ← Words
    await p.locator('.bar .btn-quiet').first().click(); // ← Home
    console.log('setup: மீன் and பந்து recorded');
    // Two earlier sessions, one scored try per word (the parent taps Next after it).
    for (const clips of [
      { 'பந்து': ['child_padhu'], 'மீன்': ['child_oon'] },
      { 'பந்து': ['child_pandhu'], 'மீன்': ['child_mee'] },
    ]) {
      await p.locator('.btn-start').click();
      await drivePractice(p, { clips, command: () => ({ cmd: 'next', wait: 300 }) });
      setupScores.push(await p.locator('table.results tbody tr').allInnerTexts());
      await sendSummary(p);
      await p.locator('.btn-summary-done').click(); // Done: home
      await p.locator('.btn-start').waitFor();
      await sleep(400);
    }
    console.log('setup sessions:', JSON.stringify(setupScores));
    await b.ctx.close();
    events.length = 0;
    media.clear();
    for (const f of fs.readdirSync(path.join(CAP, 'media'))) if (f.startsWith('blob-')) fs.rmSync(path.join(CAP, 'media', f));

    // ---- filmed ----
    b = await openContext(profile);
    const { page } = b;
    // Back to a first visit for this family: only the first-run answers are forgotten.
    await page.goto(`${BASE}/api/health`).catch(() => {});
    await page.evaluate(() =>
      ['vernacura.onboarded', 'vernacura.child', 'vernacura.consent', 'vernacura.intake'].forEach((k) => localStorage.removeItem(k)),
    );
    await page.setContent('<html><body style="margin:0;background:#fff6e6"></body></html>');
    T0 = Date.now();
    // Film with the CDP screencast: every frame arrives with its own timestamp (seconds since
    // the epoch, the same clock as Date.now()), so the soundtrack can be rebuilt exactly.
    const cdp = await b.ctx.newCDPSession(page);
    fs.mkdirSync(path.join(CAP, 'frames'), { recursive: true });
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const name = `${String(frames.length + 1).padStart(6, '0')}.jpg`;
      fs.writeFileSync(path.join(CAP, 'frames', name), Buffer.from(data, 'base64'));
      frames.push({ f: name, t: metadata.timestamp * 1000, recv: Date.now() });
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VIEW.width, maxHeight: VIEW.height });
    mark('screencast-on');
    await page.waitForTimeout(600);
    await flash(page, 'start');
    await page.waitForTimeout(300);
    let from = events.length;
    mark('app-load');
    await page.goto(BASE);
    await page.locator('main.ob-lang').waitFor();
    mark('lang');
    page
      .evaluate(() =>
        Promise.all(
          ['child_paal', 'child_oon', 'child_mee', 'child_pandhu', 'tv_noise', 'parent_paal_1', 'parent_paal_2', 'parent_note', 'therapist_reply', 'parent_apple_1', 'parent_apple_2'].map(
            (c) => window.__mic.load(c),
          ),
        ),
      )
      .catch(() => {});

    // Shot 2: first run. Language: தமிழ்.
    await page.waitForTimeout(1400);
    from = events.length;
    await page.locator('.ob-lang-btn', { hasText: 'தமிழ்' }).click();
    mark('tap-lang');
    // Welcome: the first sentence, then Next.
    await page.locator('.ob-welcome').waitFor();
    mark('welcome');
    const w = await phrasePlaying('welcome', from);
    await untilT(w.t + 4700);
    from = events.length; // before the tap: the next phrase starts as the screen changes
    await page.locator('.ob-next').click();
    mark('tap-ob-next');
    await page.locator('.ob-name input').waitFor();
    // The parent starts typing while the question is still being asked.
    const an = await phrasePlaying('ask_name', from).catch(() => null);
    if (an) await untilT(an.t + 1500);
    mark('type-name');
    await page.locator('.ob-name input').pressSequentially(CHILD_NAME, { delay: 130 });
    await phraseEnded('ask_name', from).catch(() => {});
    await page.waitForTimeout(150);
    await page.locator('.ob-age', { hasText: /^4$/ }).click();
    mark('tap-age');
    await page.waitForTimeout(450);
    from = events.length;
    await page.locator('.ob-next').click();
    mark('tap-name-next');
    // Consent: two sentences ("records the words", "sends only when you say yes"), then ✓.
    const c = await phrasePlaying('consent', from);
    await page.waitForTimeout(1500);
    await scrollTo(page, '.ob-yes-no', 'end');
    await untilT(c.t + 9350);
    from = events.length;
    await page.locator('.ob-yes-no .btn-yes').click();
    mark('tap-consent');
    // Intake: the intro's first sentence, then the questions, answered by tap.
    await page.locator('.in[data-pos="intro"]').waitFor({ timeout: 20000 });
    mark('intake');
    const ii = await phrasePlaying('intake_intro', from, 20000);
    await untilT(ii.t + 2700);
    from = events.length;
    await page.locator('.in[data-pos="intro"] .ob-actions .btn-primary').click();
    mark('tap-begin');
    // Age 4 is known from the name step, so six questions. Each answer is an option index:
    // first words before 1½, two words together sometimes, follows a request, family
    // understands (others about half), turns to name, no lost words: no flags, start at
    // first words.
    const ANSWERS = [
      ['intake_first_words', 0, 1900],
      ['intake_phrases', 1, 1250],
      ['intake_understand', 0, 1100],
      ['intake_who', 1, 1250],
      ['intake_hearing', 0, 1100],
      ['intake_lost', 0, 1100],
    ];
    for (const [id, opt, dwell] of ANSWERS) {
      const q = await phrasePlaying(id, from, 15000);
      mark(`q-${id}`);
      await untilT(q.t + dwell);
      from = events.length;
      await page.locator('.in-option').nth(opt).click();
      mark(`ans-${id}`, { opt });
    }
    await page.locator('.in[data-pos="result"]').waitFor({ timeout: 10000 });
    mark('intake-result');
    // "Thank you!", then Continue: the same suggestion shows on the next screen.
    const idn = await phrasePlaying('intake_done', from).catch(() => null);
    await untilT((idn?.t || Date.now()) + 1900);
    mark('intake-done');
    await page.locator('.in[data-pos="result"] .ob-actions .btn-primary').click();
    mark('tap-continue');
    await page.locator('.ob-choice-own').waitFor({ timeout: 20000 });
    mark('choose');
    await page.waitForTimeout(3000); // the narration about the screening plays here
    await page.locator('.ob-choice-own').click();
    mark('tap-own');

    // Shot 3: add பால் by voice.
    await page.locator('.aw-tabs').waitFor();
    await page.waitForTimeout(900);
    await recordWordByVoice(page, 'பால்', ['parent_paal_1', 'parent_paal_2'], { film: true, word: 'paal', askWait: 3400, dwell: 1000 });
    await page.waitForTimeout(900);
    await page.locator('.bar .btn-quiet').first().click(); // ← Words
    await page.waitForTimeout(300);
    await page.locator('.bar .btn-quiet').first().click(); // ← Home
    await page.locator('.btn-start').waitFor();
    mark('home-ready');
    await page.waitForTimeout(1000);

    // Shots 4-5: one tap, then hands-free practice.
    mark('tap-start');
    await page.locator('.btn-start').click();
    await drivePractice(page, {
      clips: { 'பால்': ['child_paal'], 'மீன்': ['child_oon', 'child_mee'], 'பந்து': ['child_pandhu'] },
      tvWord: 'பந்து',
      command: (word, band, n) => {
        if (word === 'பால்' && band === 'great') return { cmd: 'next', wait: 2400 };
        if (word === 'மீன்' && n >= 2 && band !== 'great') return { cmd: 'correct', wait: 900 };
        if (word === 'பந்து' && band === 'great') return { cmd: 'next', wait: 600 };
        return null;
      },
    });
    mark('summary');

    // Shot 6: stars, the spoken note (Recording timer), play it back, Yes send.
    await sendSummary(page, { note: 'parent_note', film: true });
    const summaryRows = await page.locator('table.results tbody tr').allInnerTexts();
    await page.waitForTimeout(1600);

    // Shot 7: the therapist.
    await page.locator('.btn-summary-done').click(); // Done: home
    await page.waitForTimeout(700);
    await page.locator('button.link', { hasText: /Therapist|தெரபிஸ்ட்/ }).first().click();
    mark('therapist-pin');
    await page.waitForTimeout(600);
    await page.locator('#th-pin-input').pressSequentially(PIN, { delay: 150 });
    await page.waitForTimeout(300);
    await page.locator('button[type="submit"]').click();
    await page.locator('.th-family').first().waitFor();
    mark('therapist-list');
    await page.waitForTimeout(1000);
    await page.locator('.th-family__actions button', { hasText: 'Trend' }).first().click();
    await page.locator('.th-trend').waitFor({ timeout: 10000 });
    mark('trend');
    await page.waitForTimeout(1000);
    await scrollTo(page, '.th-trend', 'start');
    await page.waitForTimeout(1900);
    await page.locator('.th-tab', { hasText: 'Word list' }).click();
    await page.locator('.th-picker').waitFor({ timeout: 10000 });
    mark('wordlist');
    await page.waitForTimeout(500);
    const pick = (ta) =>
      page.locator('label.th-pick').filter({ has: page.locator('span[lang="ta"]', { hasText: new RegExp(`^${ta}$`) }) }).first();
    const search = page.locator('.th-search').first();
    await search.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(600);
    await search.click();
    mark('search-meen');
    await search.pressSequentially('meen', { delay: 120 });
    await page.waitForTimeout(700);
    await pick('மீன்').click();
    mark('pick-meen');
    await page.waitForTimeout(600);
    await search.fill('');
    mark('search-poo');
    await search.pressSequentially('poo', { delay: 120 });
    await page.waitForTimeout(700);
    await pick('பூ').click();
    mark('pick-poo');
    await page.waitForTimeout(600);
    const saveBtn = page.getByRole('button', { name: 'Save word list' });
    await saveBtn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(500);
    await saveBtn.click();
    await page.locator('.th-picker__saved').waitFor({ timeout: 10000 });
    mark('list-saved');
    await page.waitForTimeout(1000);
    await page.locator('.th-tab', { hasText: 'Sessions' }).click();
    await page.locator('.th-familyview .th-row').first().waitFor();
    await page.waitForTimeout(500);
    await page.locator('.th-familyview .th-row').first().click();
    await page.locator('.th-chart svg').first().waitFor({ timeout: 10000 });
    mark('therapist-session');
    await page.waitForTimeout(900);
    const recBtn = page.getByRole('button', { name: /Record voice reply/ });
    await recBtn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(1300);
    await recBtn.click();
    await page.getByRole('button', { name: /Stop/ }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    mark('reply-say');
    await page.evaluate(() => window.__mic.play('therapist_reply'));
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: /Stop/ }).click();
    mark('reply-stop');
    await page.getByRole('button', { name: /Send to family/ }).waitFor();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /Send to family/ }).click();
    await page.getByText('Reply sent.').waitFor({ timeout: 15000 });
    mark('reply-sent');
    await page.waitForTimeout(800);

    // Shot 8: the parent: reply banner (then its heard state), Progress with Practise next.
    await page.locator('.th-header .th-btn--ghost').first().click(); // ← Home
    await page.locator('.reply-banner').waitFor({ timeout: 10000 });
    mark('banner');
    await page.waitForTimeout(900);
    from = events.length;
    await page.locator('.reply-banner').click();
    mark('tap-banner');
    const replyPlay = await waitEvent((e) => e.type === 'media' && e.src.includes('/api/'), { from, timeout: 15000 });
    await waitEvent((e) => e.type === 'media-ended' && e.id === replyPlay.id, { from, timeout: 20000 }).catch(() => {});
    mark('reply-heard');
    await page.locator('.reply-banner.is-heard').waitFor({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await page.locator('.sample-progress').click();
    await page.locator('.pg-next').waitFor({ timeout: 10000 });
    mark('progress');
    await page.waitForTimeout(3400);
    await page.locator('main.progress .bar .btn-quiet').first().click(); // ← Home
    await page.locator('.btn-start').waitFor();
    await page.waitForTimeout(500);

    // Shot 9: English mode, for reviewers who don't speak Tamil.
    await page.locator('.home-top .lang-toggle button[lang="en"]').click();
    mark('lang-en');
    await page.waitForTimeout(1600);
    await page.locator('button.btn-secondary.btn-wide').first().click(); // Add words
    await page.locator('.aw-any-lang').first().waitFor({ timeout: 10000 });
    mark('grid-en');
    await page.waitForTimeout(1000);
    await recordWordByVoice(page, 'ஆப்பிள்', ['parent_apple_1', 'parent_apple_2'], { film: true, word: 'apple', askWait: 500, dwell: 900, scroll: true });
    await page.waitForTimeout(1200);
    await flash(page, 'end');
    await page.waitForTimeout(300);

    const api = await (await fetch(`${BASE}/api/sessions`, { headers: { 'x-therapist-pin': PIN } })).json();
    await cdp.send('Page.stopScreencast').catch(() => {});
    await b.ctx.close();
    fs.writeFileSync(path.join(CAP, 'frames.json'), JSON.stringify(frames));
    fs.writeFileSync(path.join(CAP, 'state.json'), JSON.stringify({ setupScores, summaryRows, sessions: api }, null, 2));
    ok = true;
  } finally {
    server.kill();
    // Blob WAVs are referenced by media id; store which file each id became.
    for (const e of events) if (e.type === 'media' && media.has(e.id)) e.file = path.basename(media.get(e.id));
    for (const e of events) {
      if (e.type !== 'media' || e.file) continue;
      const m = e.src.match(/\/audio\/(en\/)?([\w-]+)\.mp3/);
      if (m) e.file = `${m[1] ? 'en_' : ''}${m[2]}.mp3`;
    }
    fs.writeFileSync(path.join(CAP, 'events.json'), JSON.stringify(events, null, 1));
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch {}
  }
  console.log(ok ? `captured to ${CAP}` : 'capture failed');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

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
// 2. Setup (not filmed): records மீன் and பந்து by voice, so the filmed session runs
//    பால் (added on camera) -> மீன் -> பந்து (see selectWords in src/session/runner.js).
// 3. Filmed: add பால் by voice, one tap to start, milk (parent taps Next), fish (wrong sound
//    "oon", cue, closer try "mee", parent taps Correct), noise + silence on ball, summary + spoken note + send, therapist
//    PIN + chart + best attempt + voice reply, parent home banner + reply.
// Settings stay at their defaults (pitch check ON).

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
const VIEW = { width: 430, height: 900 };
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
  ['child_oon', 'ஊன்', CHILD.voice, '+10%', CHILD.pitch, 'child'], // wrong sound for மீன்: "oon"
  ['child_mee', 'மீ', CHILD.voice, '+10%', CHILD.pitch, 'child'], // closer try: "mee"
  ['parent_note', 'இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது.', 'ta-IN-PallaviNeural', '+0%', '+0Hz', 'parent'],
  ['therapist_reply', 'நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க.', 'ta-LK-KumarNeural', '+0%', '+0Hz', 'parent'],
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
    deviceScaleFactor: 2,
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

async function recordWordByVoice(page, taLabel, clips, { film = false } = {}) {
  if (film) mark('words-grid');
  await page.locator('.tile', { hasText: taLabel }).first().click();
  if (film) mark('recorder');
  await sleep(film ? 1600 : 300);
  let from = events.length;
  await page.getByRole('button', { name: /Start recording|Record again/ }).click();
  if (film) mark('rec-start');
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
  await sleep(film ? 700 : 100);
  await page.locator('.btn-yes').click();
  if (film) mark('tap-yes');
  await page.getByText('Saved ✓').waitFor({ timeout: 15000 });
  if (film) mark('saved');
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

async function drivePractice(page) {
  const seen = {}; // word -> count of listening phases
  let prev = '';
  let tvPlayed = false;
  let tappedNext = false;
  let tappedCorrect = false;
  const deadline = Date.now() + 240000;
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
          phrase: document.querySelector('.phrase-ta')?.textContent?.trim() || '',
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
    const key = `${s.word}|${phase}|${band}|${s.ear}`;
    if (key !== prev) {
      prev = key;
      mark(`ph:${s.word || '-'}:${phase}`, { word: s.word, phase, band, ear: s.ear, stars: s.stars, info: `${band} ${s.ear ? 'ear' : ''}` });
      if (phase === 'listening') {
        seen[s.word] = (seen[s.word] || 0) + 1;
        const clip =
          s.word === 'பால்' ? 'child_paal' : s.word === 'மீன்' ? (seen[s.word] === 1 ? 'child_oon' : 'child_mee') : null;
        if (clip) {
          await sleep(450);
          mark(`child-${clip}`);
          page.evaluate((c) => window.__mic.play(c), clip).catch(() => {});
        }
      }
      if (phase === 'noise' && s.word === 'பந்து' && !tvPlayed) {
        tvPlayed = true;
        mark('tv-on');
        page.evaluate(() => window.__mic.play('tv_noise')).catch(() => {});
      }
      if (phase === 'command' && s.ear) {
        if (s.word === 'பால்' && band === 'great' && !tappedNext) {
          tappedNext = true;
          await sleep(3300);
          mark('tap-next');
          await page.locator('.btn-cmd', { hasText: 'அடுத்தது' }).click();
        } else if (s.word === 'மீன்' && (seen[s.word] || 0) >= 2 && band !== 'great' && !tappedCorrect) {
          tappedCorrect = true;
          await sleep(3300);
          mark('tap-correct');
          await page.locator('.btn-cmd', { hasText: 'கரெக்ட்' }).click();
        }
      }
    }
    await sleep(30);
  }
  throw new Error('practice did not finish');
}

// ---------- main ----------

async function main() {
  if (!CHROME) throw new Error('No Chrome found; set CHROME_PATH');
  if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Run npm run build first');
  makeClips();
  fs.rmSync(CAP, { recursive: true, force: true });
  fs.mkdirSync(path.join(CAP, 'media'), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, 'public', 'audio'))) {
    if (f.endsWith('.mp3')) fs.copyFileSync(path.join(root, 'public', 'audio', f), path.join(CAP, 'media', f));
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vernacura-demo-'));
  const profile = path.join(tmp, 'profile');
  const server = await startServer(path.join(tmp, 'data'));
  let ok = false;
  try {
    // ---- setup, not filmed: fish and ball recorded by the parent's voice ----
    let b = await openContext(profile);
    await b.page.goto(BASE);
    await b.page.locator('.btn-wide.btn-secondary').first().click();
    await recordWordByVoice(b.page, 'மீன்', ['parent_meen_1', 'parent_meen_2']);
    await b.page.locator('.bar .btn-quiet').first().click(); // ← Words
    await recordWordByVoice(b.page, 'பந்து', ['parent_pandhu_1', 'parent_pandhu_2']);
    console.log('setup: மீன் and பந்து recorded');
    await b.ctx.close();
    events.length = 0;
    media.clear();
    for (const f of fs.readdirSync(path.join(CAP, 'media'))) if (f.startsWith('blob-')) fs.rmSync(path.join(CAP, 'media', f));

    // ---- filmed ----
    b = await openContext(profile);
    const { page } = b;
    T0 = Date.now();
    await page.goto(BASE);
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
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: VIEW.width * 2, maxHeight: VIEW.height * 2 });
    mark('screencast-on');
    await page.locator('.btn-start').waitFor();
    await page.evaluate(() => Promise.all(['child_paal', 'child_oon', 'child_mee', 'tv_noise', 'parent_paal_1', 'parent_paal_2', 'parent_note', 'therapist_reply'].map((c) => window.__mic.load(c))));
    await page.waitForTimeout(800);
    await flash(page, 'start');
    await page.waitForTimeout(400);
    mark('home');
    await page.waitForTimeout(2500);

    // Shot 3: add பால் by voice.
    await page.locator('.btn-wide.btn-secondary').first().click();
    await page.waitForTimeout(1200);
    await recordWordByVoice(page, 'பால்', ['parent_paal_1', 'parent_paal_2'], { film: true });
    await page.waitForTimeout(1800);
    await page.locator('.bar .btn-quiet').first().click(); // ← Words
    await page.waitForTimeout(700);
    await page.locator('.bar .btn-quiet').first().click(); // ← Home
    mark('home-ready');
    await page.waitForTimeout(2000);

    // Shots 4-8: one tap, then hands-free practice.
    mark('tap-start');
    await page.locator('.btn-start').click();
    await drivePractice(page);
    mark('summary');

    // Shot 9: spoken note, then send.
    const done = page.getByRole('button', { name: /Done talking/ });
    await done.waitFor({ timeout: 30000 });
    await page.waitForTimeout(500);
    mark('note-say');
    await page.evaluate(() => window.__mic.play('parent_note'));
    await page.locator('.btn-yes').waitFor({ timeout: 30000 });
    mark('send-ask');
    await page.locator('.btn-yes').scrollIntoViewIfNeeded();
    await page.waitForTimeout(2600);
    await page.locator('.btn-yes').click();
    mark('tap-send');
    await page.getByText('Sent to the therapist ✓').waitFor({ timeout: 20000 });
    mark('sent');
    const summaryRows = await page.locator('table.results tbody tr').allInnerTexts();
    await page.waitForTimeout(2200);

    // Shot 10: the therapist.
    await page.locator('.btn-primary.btn-wide').click(); // Done -> home
    await page.waitForTimeout(900);
    await page.locator('button.link', { hasText: /Therapist|தெரபிஸ்ட்/ }).first().click();
    mark('therapist-pin');
    await page.waitForTimeout(700);
    await page.locator('#th-pin-input').pressSequentially(PIN, { delay: 180 });
    await page.waitForTimeout(400);
    await page.locator('button[type="submit"]').click();
    await page.locator('.th-row').first().waitFor();
    mark('therapist-list');
    await page.waitForTimeout(1300);
    await page.locator('.th-row').first().click();
    await page.locator('.th-chart svg').waitFor({ timeout: 10000 });
    mark('therapist-chart');
    await page.evaluate(() => document.querySelector('.th-chart').scrollIntoView({ block: 'start', behavior: 'smooth' }));
    await page.waitForTimeout(2400);
    await page.evaluate(() => document.querySelector('.th-table').scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(2000);
    // Best attempt for milk: play about 2 s of it.
    const clip = page.locator('.th-clip', { hasText: 'பால்' }).locator('audio');
    await clip.waitFor({ timeout: 10000 });
    await clip.evaluate((a) => a.closest('.th-clip').scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(900);
    mark('best-attempt');
    await clip.evaluate((a) => a.play());
    await page.waitForTimeout(2000);
    await clip.evaluate((a) => a.pause());
    await page.waitForTimeout(400);
    const recBtn = page.getByRole('button', { name: /Record voice reply/ });
    await recBtn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    await page.waitForTimeout(900);
    await recBtn.click();
    await page.getByRole('button', { name: /Stop/ }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    mark('reply-say');
    await page.evaluate(() => window.__mic.play('therapist_reply'));
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: /Stop/ }).click();
    mark('reply-stop');
    await page.getByRole('button', { name: /Send to family/ }).waitFor();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: /Send to family/ }).click();
    await page.getByText('Reply sent.').waitFor({ timeout: 15000 });
    mark('reply-sent');
    await page.waitForTimeout(1200);

    // Shot 11: the parent's home screen.
    await page.locator('.th-header .th-btn--ghost').first().click(); // ← Back
    await page.locator('.reply-banner').waitFor({ timeout: 10000 });
    mark('banner');
    await page.waitForTimeout(1300);
    const from = events.length;
    await page.locator('.reply-banner').click();
    mark('tap-banner');
    const replyPlay = await waitEvent((e) => e.type === 'media' && e.src.includes('/api/'), { from, timeout: 15000 });
    await waitEvent((e) => e.type === 'media-ended' && e.id === replyPlay.id, { from, timeout: 20000 }).catch(() => {});
    mark('reply-heard');
    await page.waitForTimeout(1000);
    await flash(page, 'end');
    await page.waitForTimeout(300);

    const api = await (await fetch(`${BASE}/api/sessions`, { headers: { 'x-therapist-pin': PIN } })).json();
    await cdp.send('Page.stopScreencast').catch(() => {});
    await b.ctx.close();
    fs.writeFileSync(path.join(CAP, 'frames.json'), JSON.stringify(frames));
    fs.writeFileSync(path.join(CAP, 'state.json'), JSON.stringify({ summaryRows, sessions: api }, null, 2));
    ok = true;
  } finally {
    server.kill();
    // Blob WAVs are referenced by media id; store which file each id became.
    for (const e of events) if (e.type === 'media' && media.has(e.id)) e.file = path.basename(media.get(e.id));
    for (const e of events) if (e.type === 'media' && !e.file && /\/audio\/[\w-]+\.mp3/.test(e.src)) e.file = e.src.split('/').pop();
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

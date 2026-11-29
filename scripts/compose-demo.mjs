// Builds the demo video from what e2e/demo-capture.mjs filmed.
//
//   npm run build && node e2e/demo-capture.mjs     (films the app, ~3.5 min)
//   node scripts/compose-demo.mjs --draft           (fast review render, ~2 min)
//   node scripts/compose-demo.mjs                   (final render)
//
// Needs: Chrome (CHROME_PATH), ffmpeg 7+ with libass (on PATH), python with edge-tts 7
// (scripts/gen_tts.py, for the English voice-over), Windows fonts Segoe UI + Nirmala UI
// (copied into demo-out/compose/fonts for libass; Nirmala UI has the Tamil glyphs).
//
// Reads demo-out/capture/ (screencast frames with timestamps, events.json, media/) and writes:
//   demo-out/vernacura-demo.mp4 (or vernacura-demo-draft.mp4 with --draft): 1920x1080,
//     H.264/AAC, 30 fps; title card, phone recording on the left, shot label + captions +
//     narration text + notes on the right, end card
//   demo-out/vernacura-demo.srt: the English voice-over and the meaning of every caption
//   demo-out/chapters.txt: mm:ss chapter list for the YouTube description
//   demo-out/compose/: work files (plan.json lists shot starts, VO times, holds, speed-ups)
// It prints a warning when the total runs over 2:55 (MAX_TOTAL); shorten VO lines or waits.
//
// - Soundtrack: rebuilt from the log, not recorded: every <audio> playback (exact file, start,
//   offset, rate, stop), every beep (880 Hz oscillator) and every clip fed to the scripted mic,
//   each placed at its own timestamp. The screencast frames carry timestamps on the same clock.
// - Edit: one mapping from capture time to output time. Silent waits may be sped up and a frame
//   may be held so the English voice-over fits between Tamil lines; both are labelled on screen.
// - Captions (English, transliteration, Tamil) come from the logged sounds themselves.

import { chromium } from 'playwright-core';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHRASES } from '../src/data/phrases.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo-out');
const CAP = path.join(OUT, 'capture');
const WORK = path.join(OUT, 'compose');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 30;
const TITLE = 4.5; // title card seconds
const END = 5.5; // end card seconds
const PHONE = { x: 150, y: 40, w: 478, h: 1000 }; // 430x900 CSS px scaled to 1000 px high
const MAX_TOTAL = 175; // 2:55
const DRAFT = process.argv.includes('--draft');

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...opts }).toString();
const dur = (f) => Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).trim());
const fwd = (p) => p.replace(/\\/g, '/');

// ---------- text for captions ----------

const TRANSLIT = {
  ask_ok: 'sariyaa irukkaa?',
  say_now: 'ippo sollunga',
  say_again: 'innoru thadava sollunga',
  rules: 'tiviyai anaichidunga. kuzhandhai sollumbodhu amaidhiyaa irunga.',
  start: 'aarambikkalaam!',
  great: 'super! nallaa sollitta!',
  better: 'munnavida nallaa sonna! innoru thadava sollu',
  good: 'nallaa sonna! innoru thadava sollu',
  listen: 'kelu',
  tried: 'nallaa trai panna!',
  okay: 'paravaayilla',
  okay_next: 'paravaayilla, adutthathu paakkalaam',
  noisy: 'saththam adhigamaa irukku, tivi saththam kuraikkalaamaa?',
  child_speak: 'kutti sollattum',
  didnt_get: 'puriyala, thirumba sollunga',
  how_today: 'innaikku eppadi irundhadhu? sollunga',
  send_ask: 'therapistukku anuppattumaa?',
  sent: 'anuppitten',
  done_session: 'innaikku payirchi mudinjadhu!',
  paused: 'konjam niruththiyirukken',
  new_reply: 'therapist badhil anuppiyirukkaanga',
};
const ENGLISH = {
  ask_ok: 'Does it sound right?',
  rules: 'Switch off the TV. Stay quiet while the child speaks.',
  start: "Let's start!",
  great: 'Super, you said it well!',
  good: 'Well said! Say it once more',
  how_today: 'How was today? Tell me.',
  send_ask: 'Send it to the therapist?',
};
const WORDS = {
  paal: { en: 'Milk', tr: 'paal', ta: 'பால்' },
  meen: { en: 'Fish', tr: 'meen', ta: 'மீன்' },
  pandhu: { en: 'Ball', tr: 'pandhu', ta: 'பந்து' },
};
const wordId = (ta) => Object.keys(WORDS).find((k) => WORDS[k].ta === ta);
const NOTE_TA = 'இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது.';
const REPLY_TA = 'நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க.';
const MIC_CAPTIONS = {
  parent_paal_1: { who: 'PARENT · take 1', en: 'Milk', tr: 'paal', ta: 'பால்' },
  parent_paal_2: { who: 'PARENT · take 2', en: 'Milk', tr: 'paal', ta: 'பால்' },
  child_paal: { who: 'CHILD', en: 'Milk', tr: 'paal', ta: 'பால்' },
  child_oon: { who: 'CHILD · a wrong sound', en: '"oon" instead of "meen" (fish)', tr: 'oon', ta: 'ஊன்' },
  child_mee: { who: 'CHILD · a closer try', en: '"mee" for "meen" (fish)', tr: 'mee', ta: 'மீ' },
  tv_noise: { who: 'TV ON', en: '(loud TV noise near the phone)', tr: '', ta: '' },
  parent_note: { who: "PARENT'S NOTE", en: 'Today he said milk well. Fish was a bit hard.', tr: 'innaikku paal nallaa sonnaan. meen konjam kashtamaa irundhadhu.', ta: NOTE_TA },
  therapist_reply: { who: 'THERAPIST', en: "You're doing well. Practise fish a bit more this week.", tr: 'nallaa panreenga. indha vaaram meen innum konjam payirchi pannunga.', ta: REPLY_TA },
};
const TAPS = {
  'tap-yes': { who: 'PARENT TAPS', en: 'Yes', tr: 'sari', ta: 'சரி' },
  'tap-send': { who: 'PARENT TAPS', en: 'Yes, send', tr: 'sari', ta: 'சரி' },
  'tap-next': { who: 'PARENT TAPS A COMMAND', en: 'Next', tr: 'adutthathu', ta: 'அடுத்தது' },
  'tap-correct': { who: 'PARENT TAPS A COMMAND', en: 'Correct', tr: 'karekt', ta: 'கரெக்ட்' },
  'tap-start': { who: 'ONE TAP', en: 'Start practice', tr: 'payirchi aarambikkalaam', ta: 'பயிற்சி ஆரம்பிக்கலாம்' },
  'tap-banner': { who: 'PARENT TAPS', en: 'The reply banner', tr: '', ta: '' },
};

// ---------- voice-over (English, en-IN-NeerjaNeural) ----------
// `at` is where the line may start: a mark, a sound, or the title card. If the silence there is
// shorter than the line, the frame is held ("paused for narration").

const VO = [
  { id: 'vo01', at: { title: 0.4 }, text: 'Therapists give families words to practise at home, but between visits nobody tells the parent if the child is getting closer.' },
  { id: 'vo03', at: { mark: 'home', plus: 0.2 }, text: 'First, the parent records milk, twice.' },
  { id: 'vo04', at: { after: 'ask_ok', n: 1 }, text: "The parent's own voice is the target, so their dialect is right." },
  { id: 'vo05', at: { mark: 'home-ready', plus: 0.1 }, text: 'One tap, then hands-free.' },
  { id: 'vo06', at: { after: 'great', n: 1 }, text: "Scored on the phone, against the parent's recording. The child only sees stars." },
  { id: 'vo07', at: { after: 'listen', n: 1 }, text: 'A wrong sound. The app says "listen", and slows the word down.' },
  { id: 'vo08', at: { after: 'good', n: 1 }, text: "Closer. The parent's Correct marks it right." },
  { id: 'vo09', at: { after: 'noisy', n: 1 }, text: 'Now the TV is on. The app asks for it to be turned down, then checks the room again.' },
  { id: 'vo10', at: { mark: 'ph:பந்து:listening', plus: 0.4 }, text: 'Then the child stays quiet. The word plays once more, and silence never counts as a failed try.' },
  { id: 'vo11', at: { after: 'parent_note', n: 1 }, text: "At the end, the parent sees each word's score, and speaks a note." },
  { id: 'vo12', at: { after: 'sent', n: 1 }, text: "The note, the scores and each word's best attempt go to the therapist." },
  { id: 'vo13', at: { mark: 'therapist-list', plus: 0.2 }, text: 'The therapist sees which words moved, hears the best attempt, and replies by voice.' },
  { id: 'vo14', at: { mark: 'reply-sent', plus: 0.3 }, text: 'At home, one tap plays the reply.' },
  { id: 'vo15', at: { end: 0.6 }, text: "A tap can't tell how a child said a word. Only voice can." },
];

// ---------- shots ----------

const SHOTS = [
  { label: '1/10 Problem', from: { title: 0 } },
  { label: '2/10 Add a word', from: { mark: 'words-grid', plus: -1.3 } },
  { label: '3/10 Start', from: { mark: 'home-ready', plus: 0 } },
  { label: '4/10 Scoring', from: { mark: 'ph:பால்:noise', plus: 0 } },
  { label: '5/10 Cue', from: { mark: 'ph:மீன்:noise', plus: 0 } },
  { label: '6/10 Commands', from: { mark: 'ph:மீன்:feedback', nth: 2, plus: -0.2 } },
  { label: '7/10 Noise and silence', from: { mark: 'ph:பந்து:noise', plus: 0 } },
  { label: '8/10 Note and send', from: { mark: 'summary', plus: 0 } },
  { label: '9/10 Therapist', from: { mark: 'therapist-pin', plus: -1.0 } },
  { label: '10/10 Reply', from: { mark: 'reply-sent', plus: 1.5 } },
];
const NOTES = [
  // [from shot index, to shot index (exclusive)], text
  [[0, 1], 'Filmed in Chrome on this laptop, with the app served by its own Node server (what docker compose up runs). No API keys, no accounts.'],
  [[1, 2], "The parent's two takes go in through the microphone and become the reference for this word."],
  [[3, 6], 'Settings at their defaults: the parent-voice (pitch) check is ON. The child is a pitch-raised voice, so it is scored as a child.'],
  [[3, 4], 'Commands can be spoken (அடுத்தது, கரெக்ட்…) in Chrome; tapped here because this recording runs without the online speech service.'],
  [[5, 6], 'Commands can be spoken (அடுத்தது, கரெக்ட்…) in Chrome; tapped here because this recording runs without the online speech service.'],
  [[6, 7], 'The "TV" is synthetic pink noise played into the microphone.'],
  [[7, 8], "No transcript here: dictation needs Chrome's online speech service, which this recording runs without. The audio note is attached and sent."],
  [[8, 9], 'Therapist screen, opened with the demo PIN 1234.'],
];
const DISCLAIMER = 'Voices in this demo are synthetic text-to-speech; a pitch-raised voice plays the child.';

// ---------- load the capture ----------

const events = JSON.parse(fs.readFileSync(path.join(CAP, 'events.json'), 'utf8'));
const frames = JSON.parse(fs.readFileSync(path.join(CAP, 'frames.json'), 'utf8'));
const marks = events.filter((e) => e.type === 'mark');
const markT = (name, nth = 1) => {
  const m = marks.filter((x) => x.name === name)[nth - 1];
  if (!m) throw new Error(`no mark ${name}`);
  return m.t;
};
const RAW0 = markT('sync-start-off') + 250; // film starts on the home screen, after the sync flash
const RAW1 = markT('sync-end-on') - 120;

function buildSounds() {
  const out = [];
  const byId = (type, id) => events.find((e) => e.type === type && e.id === id);
  const lastMarkBefore = (t, re) => [...marks].reverse().find((m) => m.t <= t && re.test(m.name));
  for (const e of events.filter((x) => x.type === 'media')) {
    if (!e.file || !fs.existsSync(path.join(CAP, 'media', e.file))) continue;
    const playing = byId('media-playing', e.id);
    const t0 = playing ? playing.t : e.t;
    const ends = events.filter((x) => (x.type === 'media-ended' || x.type === 'media-pause') && x.id === e.id).map((x) => x.t);
    const t1 = ends.length ? Math.min(...ends) : t0 + 1000;
    const srcDur = ((t1 - t0) / 1000) * (e.rate || 1);
    if (srcDur < 0.08) continue; // the silent unlock clip
    let kind = 'other';
    let key = null;
    if (/\.mp3$/.test(e.file)) {
      kind = 'phrase';
      key = e.file.replace('.mp3', '');
    } else if (e.src.includes('/api/replies/')) {
      kind = 'reply';
    } else {
      const m = lastMarkBefore(t0, /^(ph:|rec-start|saved|best-attempt|reply-say|tap-banner|summary)/);
      if (m?.name === 'rec-start') kind = 'review';
      else if (m?.name === 'best-attempt') kind = 'best';
      else if (m?.name?.startsWith('ph:')) {
        kind = m.phase === 'cue' ? 'cue' : 'model';
        key = wordId(m.word);
      }
    }
    out.push({ src: 'media', file: path.join(CAP, 'media', e.file), t0, t1, offset: e.from || 0, rate: e.rate || 1, kind, key });
  }
  for (const e of events.filter((x) => x.type === 'osc')) {
    const stop = events.find((x) => x.type === 'osc-stop' && x.t >= e.t);
    out.push({ src: 'beep', file: path.join(WORK, 'beep.wav'), t0: e.t, t1: stop ? stop.t : e.t + 210, offset: 0, rate: 1, kind: 'beep' });
  }
  for (const e of events.filter((x) => x.type === 'mic')) {
    out.push({ src: 'mic', file: path.join(OUT, 'mic', `${e.name}.wav`), t0: e.t, t1: e.t + e.dur * 1000, offset: 0, rate: 1, kind: 'mic', key: e.name });
  }
  return out.filter((s) => s.t1 > RAW0 && s.t0 < RAW1).sort((a, b) => a.t0 - b.t0);
}

// ---------- the edit: capture time (ms) -> output time (s) ----------

class Edit {
  constructor() {
    this.speeds = []; // { a, b, speed } in raw ms, non-overlapping
    this.holds = []; // { at (raw ms), dur (s) }
  }
  out(t) {
    // Output seconds (after the title card) at raw ms t. A hold at `at` counts once t > at.
    let s = 0;
    let cur = RAW0;
    const segs = [...this.speeds].sort((x, y) => x.a - y.a);
    for (const g of segs) {
      if (t <= g.a) break;
      s += (Math.min(t, g.a) - cur) / 1000;
      const inside = Math.min(t, g.b) - g.a;
      s += inside / 1000 / g.speed;
      cur = Math.min(t, g.b);
    }
    if (t > cur) s += (t - cur) / 1000;
    for (const h of this.holds) if (t > h.at) s += h.dur;
    return TITLE + s;
  }
  /** Inverse for frame picking: output seconds -> raw ms (a held frame repeats its time). */
  raw(T) {
    let lo = RAW0;
    let hi = RAW1;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (this.out(mid) < T) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  speedAt(t) {
    return this.speeds.find((g) => t >= g.a && t < g.b)?.speed || 1;
  }
  holdAt(T) {
    // a hold occupies [out(at), out(at)+dur)
    return this.holds.find((h) => {
      const s = this.out(h.at);
      return T >= s && T < s + h.dur;
    });
  }
}

function resolve(at, sounds, edit, appEnd) {
  if (at.title != null) return { T: at.title };
  if (at.end != null) return { T: appEnd + at.end };
  let t;
  if (at.mark) t = markT(at.mark, at.nth || 1);
  else if (at.after) {
    const s = sounds.filter((x) => (x.kind === 'phrase' || x.kind === 'mic') && x.key === at.after)[(at.n || 1) - 1];
    if (!s) throw new Error(`no phrase ${at.after}`);
    t = s.t1;
  }
  t += (at.plus || 0) * 1000;
  return { t, T: edit.out(t) };
}

// ---------- assets ----------

async function renderAssets() {
  fs.mkdirSync(path.join(WORK, 'fonts'), { recursive: true });
  for (const f of ['Nirmala.ttc', 'segoeui.ttf', 'segoeuib.ttf', 'segoeuii.ttf', 'seguisb.ttf']) {
    const src = path.join('C:/Windows/Fonts', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(WORK, 'fonts', f));
  }
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.2:sample_rate=48000', '-af',
    'volume=0.3,afade=t=in:d=0.015,afade=t=out:st=0.15:d=0.05', '-ac', '1', path.join(WORK, 'beep.wav')]);
  const css = `
    *{margin:0;box-sizing:border-box} body{width:1920px;height:1080px;overflow:hidden;font-family:'Segoe UI',system-ui,sans-serif;color:#2a1c12;
      background:radial-gradient(1200px 900px at 20% 30%,#fff6e6 0%,#ffeccd 60%,#fbdfb2 100%)}
    .ta{font-family:'Nirmala UI','Latha',sans-serif}`;
  const pages = {
    bg: `<style>${css}
      .phone{position:absolute;left:${PHONE.x - 14}px;top:${PHONE.y - 14}px;width:${PHONE.w + 28}px;height:${PHONE.h + 28}px;border-radius:46px;
        background:#2a1c12;box-shadow:0 30px 60px rgba(90,55,20,.28),0 6px 16px rgba(90,55,20,.25)}
      .brand{position:absolute;left:770px;top:52px;font-size:30px;font-weight:600;letter-spacing:.3px;color:#a83a15}
      .brand small{font-weight:400;color:#5c4636;font-size:24px;margin-left:14px}
      .card{position:absolute;left:770px;top:262px;width:1080px;height:560px;border-radius:28px;background:#fffaf2;border:2px solid #e7cfa9;
        box-shadow:0 2px 0 rgba(90,55,20,.12),0 10px 30px rgba(90,55,20,.08)}
      .rule{position:absolute;left:770px;top:1000px;width:1080px;height:2px;background:#e7cfa9}
      </style><div class="phone"></div><div class="brand">Vernacura voice<small>Tamil speech practice at home</small></div>
      <div class="card"></div><div class="rule"></div>`,
    mask: `<style>body{width:${PHONE.w}px;height:${PHONE.h}px;background:#000;margin:0}div{width:100%;height:100%;border-radius:34px;background:#fff}</style><div></div>`,
    title: `<style>${css}
      .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 170px}
      .k{font-size:30px;letter-spacing:4px;text-transform:uppercase;color:#a83a15;font-weight:600}
      h1{font-size:132px;line-height:1.02;font-weight:700;margin:22px 0 26px;letter-spacing:-2px}
      .sub{font-size:48px;line-height:1.25;color:#5c4636;max-width:1350px}
      .sub .ta{font-size:44px;color:#2a1c12}
      .team{margin-top:64px;font-size:34px;color:#2a1c12}.team b{font-weight:600}
      .dis{position:absolute;left:170px;bottom:70px;font-size:26px;color:#5c4636}
      .dot{display:inline-block;width:18px;height:18px;border-radius:50%;background:#f2b51c;margin-right:16px;vertical-align:middle}
      </style><div class="wrap"><div class="k"><span class="dot"></span>Scaler × Wispr hackathon · Round 2 · healthcare access</div>
      <h1>Vernacura voice</h1><div class="sub">Tamil speech practice at home, run by the parent's voice<br><span class="ta">பேச்சுப் பயிற்சி, அம்மா அப்பா குரலில்</span></div>
      <div class="team"><b>Team:</b> Ebin A, Akash Roshan S, Jeswin A H</div></div><div class="dis">${DISCLAIMER}</div>`,
    end: `<style>${css}
      .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 170px}
      h1{font-size:110px;font-weight:700;letter-spacing:-1.5px;margin-bottom:40px}
      .row{display:flex;gap:22px;flex-wrap:wrap;margin-bottom:46px}
      .pill{font-size:40px;padding:14px 30px;border-radius:999px;background:#fffaf2;border:2px solid #e7cfa9}
      .pill code{font-family:Consolas,monospace;font-size:38px;color:#a83a15}
      .url{font-size:58px;font-weight:600;color:#23764a}
      .team{margin-top:46px;font-size:32px;color:#5c4636}
      .dis{position:absolute;left:170px;bottom:70px;font-size:26px;color:#5c4636}
      </style><div class="wrap"><h1>Vernacura voice</h1><div class="row"><span class="pill">Open source</span><span class="pill"><code>docker compose up</code></span>
      <span class="pill">No API keys</span></div><div class="url">github.com/arulebin/vernacura-voice</div>
      <div class="team">Team: Ebin A, Akash Roshan S, Jeswin A H</div></div><div class="dis">${DISCLAIMER}</div>`,
  };
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  for (const [name, html] of Object.entries(pages)) {
    const size = name === 'mask' ? { width: PHONE.w, height: PHONE.h } : { width: 1920, height: 1080 };
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><meta charset="utf-8">${html}`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(WORK, `${name}.png`) });
    await page.close();
  }
  await browser.close();
}

function makeVoiceOver() {
  const dir = path.join(WORK, 'vo');
  fs.mkdirSync(dir, { recursive: true });
  const jobs = [];
  for (const v of VO) {
    const meta = path.join(dir, `${v.id}.txt`);
    const mp3 = path.join(dir, `${v.id}.mp3`);
    // Regenerate when the line's text changed.
    const key = `${v.text}|+12%`;
    if (fs.existsSync(meta) && fs.readFileSync(meta, 'utf8') !== key) fs.rmSync(mp3, { force: true });
    fs.writeFileSync(meta, key);
    jobs.push({ text: v.text, voice: 'en-IN-NeerjaNeural', rate: '+12%', out: mp3 });
  }
  const jf = path.join(dir, 'jobs.json');
  fs.writeFileSync(jf, JSON.stringify(jobs));
  execFileSync('python', [path.join(root, 'scripts', 'gen_tts.py'), jf], { stdio: 'inherit' });
  for (const v of VO) {
    v.file = path.join(dir, `${v.id}.mp3`);
    v.dur = dur(v.file) - 0.1; // edge-tts adds a little trailing silence
  }
}

// ---------- plan: speed-ups and holds ----------

function plan(sounds) {
  const edit = new Edit();
  // Dead time sped up (silent stretches only; checked below).
  const silentStretch = (a, b, speed, margin = 400) => {
    // largest sound-free run inside [a, b]
    let start = a;
    const runs = [];
    for (const s of sounds.filter((x) => x.t1 > a && x.t0 < b).sort((x, y) => x.t0 - y.t0)) {
      if (s.t0 > start) runs.push([start, s.t0]);
      start = Math.max(start, s.t1);
    }
    if (b > start) runs.push([start, b]);
    for (const [x, y] of runs) if (y - x > 2 * margin + 1200) edit.speeds.push({ a: x + margin, b: y - margin, speed });
  };
  // The second silent wait on the ball (the first one carries narration).
  silentStretch(markT('ph:பந்து:noise', 2), markT('ph:பந்து:feedback'), 3);
  // Waiting between screens.
  silentStretch(markT('tap-send'), markT('therapist-pin') - 900, 2);
  silentStretch(markT('best-attempt') + 2600, markT('reply-say'), 2);
  silentStretch(markT('reply-say') + 5200, markT('reply-sent'), 2);
  edit.speeds.sort((x, y) => x.a - y.a);
  for (const g of edit.speeds) {
    const hit = sounds.find((s) => s.t1 > g.a && s.t0 < g.b);
    if (hit) throw new Error(`speed-up over a sound: ${hit.file}`);
  }
  // Voice-over: start each line in a silence; hold the frame when the silence is too short.
  const appEnd = () => edit.out(RAW1);
  const placed = [];
  let prevEnd = 0;
  for (const v of VO) {
    const r = resolve(v.at, sounds, edit, appEnd());
    if (v.at.end != null) {
      placed.push(v);
      continue;
    }
    if (v.at.title != null) {
      // spills from the title card into the first app frames: hold the first frame
      v.T = r.T;
      const room = edit.out(sounds[0].t0) - v.T - 0.35;
      if (v.dur > room) edit.holds.push({ at: RAW0 + 1, dur: +(v.dur - room).toFixed(2), why: v.id, label: false });
      prevEnd = v.T + v.dur;
      placed.push(v);
      continue;
    }
    let t = r.t;
    // never start under a sound that is still playing
    for (const s of sounds) if (s.t0 <= t && s.t1 > t) t = s.t1 + 150;
    v.t = t;
    v.T = Math.max(edit.out(t) + 0.12, prevEnd + 0.3);
    const next = sounds.find((s) => s.t0 >= t);
    const gapEnd = (next ? edit.out(next.t0) : appEnd()) - 0.35;
    if (v.T + v.dur > gapEnd) edit.holds.push({ at: t + 1, dur: +(v.T + v.dur - gapEnd).toFixed(2), why: v.id, label: true });
    prevEnd = v.T + v.dur;
    placed.push(v);
  }
  return { edit, appEnd: appEnd() };
}

// ---------- captions (ASS) and subtitles (SRT) ----------

const assTime = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const srtTime = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
};
const esc = (s) => s.replace(/\{/g, '(').replace(/\}/g, ')');
const C = { ink: '&H121C2A&', ink2: '&H36465C&', terra: '&H153AA8&', leaf: '&H4A7623&' };

function captionFor(s) {
  if (s.kind === 'phrase') {
    const p = PHRASES[s.key];
    if (!p) return null;
    return { who: 'APP SAYS', en: ENGLISH[s.key] || p.en, tr: TRANSLIT[s.key] || '', ta: p.ta };
  }
  if (s.kind === 'mic') return MIC_CAPTIONS[s.key] || null;
  if (s.kind === 'model' && WORDS[s.key]) return { who: "APP PLAYS THE PARENT'S RECORDING", ...WORDS[s.key] };
  if (s.kind === 'cue' && WORDS[s.key])
    return { who: s.rate < 1 ? 'APP PLAYS THE WORD SLOWER (0.8×)' : 'APP PLAYS A CUE', ...WORDS[s.key] };
  if (s.kind === 'review') return { who: 'APP PLAYS TAKE 1 BACK', ...WORDS.paal };
  if (s.kind === 'best') return { who: "CHILD'S BEST ATTEMPT (therapist screen)", ...WORDS.paal };
  if (s.kind === 'reply') return { ...MIC_CAPTIONS.therapist_reply, who: "THERAPIST'S REPLY PLAYS AT HOME" };
  return null;
}

function buildCaptions(sounds, edit, appEnd, total) {
  const items = [];
  for (const s of sounds) {
    const c = captionFor(s);
    if (c) items.push({ T0: edit.out(s.t0), T1: edit.out(s.t1), c });
  }
  for (const [name, c] of Object.entries(TAPS)) {
    if (marks.some((m) => m.name === name)) {
      const T = edit.out(markT(name));
      items.push({ T0: T, T1: T + 1.6, c });
    }
  }
  items.sort((a, b) => a.T0 - b.T0);
  for (let i = 0; i < items.length; i++) {
    const nxt = items[i + 1];
    let end = Math.max(items[i].T1 + 3, items[i].T0 + 3.5);
    if (nxt) end = Math.min(end, nxt.T0 - 0.02);
    items[i].T1 = Math.min(end, appEnd);
  }

  const shotStarts = SHOTS.map((sh) => resolve(sh.from, sounds, edit, appEnd).T);
  const lines = [];
  const ev = (layer, a, b, text, style = 'Base') => lines.push(`Dialogue: ${layer},${assTime(a)},${assTime(b)},${style},,0,0,0,,${text}`);
  // shot labels
  SHOTS.forEach((s, i) => {
    if (s.chapterOnly) return;
    const a = Math.max(i === 0 ? TITLE : shotStarts[i], TITLE);
    const b = i + 1 < shotStarts.length ? shotStarts[i + 1] : appEnd;
    const [num, ...rest] = s.label.split(' ');
    ev(2, a, b, `{\\an7\\pos(776,120)\\fs34\\b1\\c${C.terra}\\bord0\\shad0}${num}  {\\fs62\\c${C.ink}}${esc(rest.join(' '))}`);
  });
  // captions: speaker tag, English, transliteration, Tamil (top of the card)
  for (const it of items) {
    const { who, en, tr, ta } = it.c;
    let t = `{\\fs27\\b1\\c${C.terra}\\fsp2}${esc(who)}\\N{\\fs16} \\N{\\fsp0\\fs54\\b1\\c${C.ink}}${esc(en)}`;
    if (tr) t += `\\N{\\fs14} \\N{\\fs38\\b0\\i1\\c${C.ink2}}${esc(tr)}`;
    if (ta) t += `\\N{\\fs14} \\N{\\fnNirmala UI\\fs46\\i0\\b0\\c${C.ink}}${esc(ta)}`;
    ev(3, it.T0, it.T1, t, 'Cap');
  }
  // narration text at the bottom of the card, for viewers watching without sound
  for (const v of VO) {
    if (v.T < TITLE || v.T > appEnd) continue;
    ev(1, v.T, Math.min(v.T + v.dur + 0.6, appEnd), `{\\fs21\\b1\\c${C.leaf}\\fsp2}NARRATION\\N{\\fs8} \\N{\\fsp0\\fs31\\b0\\i1\\c${C.ink2}}${esc(v.text)}`, 'Narr');
  }
  // notes: every note of a shot, stacked, bottom-aligned above the rule
  const fnTa = (x) => x.replace(/([஀-௿…]+)/g, '{\\fnNirmala UI}$1{\\fnSegoe UI}');
  for (let i = 0; i < SHOTS.length; i++) {
    const texts = NOTES.filter(([[x, y]]) => i >= x && i < y).map(([, x]) => fnTa(x));
    if (!texts.length) continue;
    const A = Math.max(shotStarts[i], TITLE);
    const B = i + 1 < shotStarts.length ? shotStarts[i + 1] : appEnd;
    ev(1, A, B, texts.join('\\N{\\fs12} \\N{\\fs29}'), 'Note');
  }
  ev(1, TITLE, appEnd, `{\\an7\\pos(776,1020)\\fs26\\c${C.ink2}\\bord0\\shad0}${DISCLAIMER}`);
  // edit labels: holds and speed-ups, on the phone
  for (const h of edit.holds.filter((x) => x.label)) {
    const a = edit.out(h.at - 1);
    ev(4, a, a + h.dur, `{\\an8\\pos(${PHONE.x + PHONE.w / 2},${PHONE.y + 14})\\fs26\\b1\\bord9\\3c&H121C2A&\\c&HFFFFFF&\\shad0\\3a&H30&}  paused for narration  `);
  }
  for (const g of edit.speeds) {
    ev(4, edit.out(g.a), edit.out(g.b), `{\\an8\\pos(${PHONE.x + PHONE.w / 2},${PHONE.y + 14})\\fs26\\b1\\bord9\\3c&H121C2A&\\c&HFFFFFF&\\shad0\\3a&H30&}  sped up ${g.speed}×  `);
  }
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Base,Segoe UI,40,&H00121C2A,&H00121C2A,&H00121C2A,&H00000000,0,0,0,0,100,100,0,0,3,0,0,7,776,90,40,1
Style: Cap,Segoe UI,40,&H00121C2A,&H00121C2A,&H00121C2A,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,830,110,300,1
Style: Narr,Segoe UI,31,&H0036465C,&H0036465C,&H0036465C,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,830,110,290,1
Style: Note,Segoe UI,29,&H0036465C,&H0036465C,&H0036465C,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,776,90,98,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
`;
  fs.writeFileSync(path.join(WORK, 'demo.ass'), '\ufeff' + ass);

  // SRT: the voice-over and the meaning of every caption, in time order.
  const srt = [];
  for (const v of VO) srt.push({ a: v.T, b: v.T + v.dur, text: v.text });
  for (const it of items) {
    const { who, en, ta } = it.c;
    const tag = who.charAt(0) + who.slice(1).toLowerCase();
    srt.push({ a: it.T0, b: it.T1, text: `[${tag}] ${en}${ta ? ` (${ta})` : ''}` });
  }
  srt.push({ a: 0, b: TITLE, text: 'Vernacura voice: Tamil speech practice at home, run by the parent\'s voice. Team: Ebin A, Akash Roshan S, Jeswin A H.' });
  srt.push({ a: TITLE, b: TITLE + 6, text: `[Note] ${DISCLAIMER}` });
  srt.push({ a: total - END, b: total, text: 'Open source · docker compose up · no API keys · github.com/arulebin/vernacura-voice' });
  srt.sort((x, y) => x.a - y.a);
  fs.writeFileSync(
    path.join(OUT, 'vernacura-demo.srt'),
    srt.map((s, i) => `${i + 1}\n${srtTime(s.a)} --> ${srtTime(s.b)}\n${s.text}\n`).join('\n'),
  );
  const chapters = SHOTS.map((s, i) => {
    const T = i === 0 ? 0 : shotStarts[i];
    const m = Math.floor(T / 60);
    const sec = Math.floor(T % 60);
    return `${m}:${String(sec).padStart(2, '0')} ${s.label.replace(/^\d+\/\d+ /, '')}`;
  });
  fs.writeFileSync(path.join(OUT, 'chapters.txt'), chapters.join('\n') + '\n');
  return { shotStarts, items };
}

// ---------- video: frames on the output timeline ----------

function buildPhoneList(edit, appEnd) {
  const n = Math.round((appEnd - TITLE) * FPS);
  const rows = [];
  let fi = 0;
  let prev = null;
  let run = 0;
  for (let k = 0; k < n; k++) {
    const T = TITLE + (k + 0.5) / FPS;
    const r = edit.raw(T);
    while (fi + 1 < frames.length && frames[fi + 1].t <= r) fi++;
    const f = frames[fi].f;
    if (f === prev) run++;
    else {
      if (prev) rows.push([prev, run]);
      prev = f;
      run = 1;
    }
  }
  rows.push([prev, run]);
  const list = rows.map(([f, c]) => `file '${fwd(path.join(CAP, 'frames', f))}'\nduration ${(c / FPS).toFixed(6)}`).join('\n');
  fs.writeFileSync(path.join(WORK, 'phone.txt'), `ffconcat version 1.0\n${list}\nfile '${fwd(path.join(CAP, 'frames', prev))}'\n`);
}

// ---------- audio mix ----------

function buildAudio(sounds, edit, total) {
  const inputs = [];
  const parts = [];
  const gain = { phrase: 1.0, model: 1.0, cue: 1.0, review: 1.0, best: 1.3, reply: 1.0, beep: 0.5, mic: 1.0, vo: 1.05 };
  const add = (file, startT, { offset = 0, len, rate = 1, g = 1 }) => {
    const i = inputs.length / 2;
    inputs.push('-i', file);
    let f = `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono,atrim=start=${offset.toFixed(3)}${len ? `:duration=${len.toFixed(3)}` : ''},asetpts=PTS-STARTPTS`;
    if (Math.abs(rate - 1) > 0.001) f += `,atempo=${rate.toFixed(4)}`;
    f += `,volume=${g},adelay=${Math.round(startT * 1000)}:all=1[s${i}]`;
    parts.push(f);
  };
  for (const s of sounds) {
    const T0 = edit.out(s.t0);
    const T1 = edit.out(s.t1);
    if (edit.speedAt(s.t0) !== 1) throw new Error('sound inside a speed-up');
    if (Math.abs(T1 - T0 - (s.t1 - s.t0) / 1000) > 0.05) console.warn(`sound spans a hold: ${path.basename(s.file)} at ${T0.toFixed(1)}s`);
    const len = ((s.t1 - s.t0) / 1000) * s.rate;
    add(s.file, T0, { offset: s.offset, len: s.src === 'mic' ? undefined : len, rate: s.rate, g: gain[s.kind] ?? 1 });
  }
  for (const v of VO) add(v.file, v.T, { g: gain.vo });
  const n = inputs.length / 2;
  const graph = `${parts.join(';')};${Array.from({ length: n }, (_, i) => `[s${i}]`).join('')}amix=inputs=${n}:normalize=0:dropout_transition=0,apad=whole_dur=${total.toFixed(3)},atrim=duration=${total.toFixed(3)}[mix]`;
  const raw = path.join(WORK, 'mix-raw.wav');
  fs.writeFileSync(path.join(WORK, 'mix.graph'), graph);
  sh('ffmpeg', ['-v', 'error', '-y', ...inputs, '-/filter_complex', path.join(WORK, 'mix.graph'), '-map', '[mix]', '-c:a', 'pcm_f32le', raw]);
  // Normalise: measure loudness, then a static gain to -16 LUFS and a true-peak limiter (no clipping).
  const err = execFileSyncStderr(['-hide_banner', '-i', raw, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-']);
  const info = JSON.parse(err.slice(err.lastIndexOf('{'), err.lastIndexOf('}') + 1));
  const g = -16 - Number(info.input_i);
  const final = path.join(WORK, 'mix.wav');
  sh('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-af', `volume=${g.toFixed(2)}dB,alimiter=limit=0.84:attack=2:release=60:level=disabled,aformat=channel_layouts=stereo`, '-ar', '48000', '-c:a', 'pcm_s16le', final]);
  console.log(`audio: ${n} sounds, input ${info.input_i} LUFS, gain ${g.toFixed(1)} dB`);
  return final;
}

function execFileSyncStderr(args) {
  return spawnSync('ffmpeg', args, { encoding: 'utf8', maxBuffer: 1 << 26 }).stderr || '';
}

// ---------- main ----------

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  await renderAssets();
  makeVoiceOver();
  const sounds = buildSounds();
  const { edit, appEnd } = plan(sounds);
  const total = appEnd + END;
  console.log(`app footage ${(appEnd - TITLE).toFixed(1)} s, total ${total.toFixed(1)} s, holds ${edit.holds.map((h) => `${h.why}:${h.dur.toFixed(1)}`).join(' ')}`);
  console.log(`speed-ups ${edit.speeds.map((g) => `${((g.b - g.a) / 1000).toFixed(1)}s@${g.speed}x`).join(' ')}`);
  if (total > MAX_TOTAL) console.warn(`TOO LONG: ${total.toFixed(1)} s > ${MAX_TOTAL} s`);
  for (const v of VO) v.T = v.at.end != null ? appEnd + v.at.end : v.T;
  const { shotStarts } = buildCaptions(sounds, edit, appEnd, total);
  fs.writeFileSync(
    path.join(WORK, 'plan.json'),
    JSON.stringify({ total, appEnd, shots: SHOTS.map((s, i) => [s.label, shotStarts[i]]), vo: VO.map((v) => [v.id, v.T, v.dur]), holds: edit.holds, speeds: edit.speeds }, null, 1),
  );
  buildPhoneList(edit, appEnd);
  const mix = buildAudio(sounds, edit, total);

  const outFile = path.join(OUT, DRAFT ? 'vernacura-demo-draft.mp4' : 'vernacura-demo.mp4');
  const fc = [
    `[1:v]settb=AVTB,setpts=PTS-STARTPTS+${TITLE}/TB,scale=${PHONE.w}:${PHONE.h}:flags=lanczos,format=rgba[ph]`,
    `[2:v]format=gray,setpts=PTS-STARTPTS+${TITLE}/TB[mk]`,
    `[ph][mk]alphamerge[phm]`,
    `[0:v][phm]overlay=${PHONE.x}:${PHONE.y}:eof_action=pass:shortest=0[v1]`,
    `[3:v]format=rgba,fade=t=out:st=${TITLE - 0.5}:d=0.5:alpha=1[ti]`,
    `[v1][ti]overlay=0:0:eof_action=pass[v2]`,
    `[4:v]format=rgba,fade=t=in:st=0:d=0.6:alpha=1,setpts=PTS-STARTPTS+${(total - END).toFixed(3)}/TB[en]`,
    `[v2][en]overlay=0:0:eof_action=pass[v3]`,
    `[v3]subtitles=filename=demo.ass:fontsdir=fonts,format=yuv420p[v]`,
  ].join(';');
  const appLen = appEnd - TITLE;
  sh(
    'ffmpeg',
    [
      '-v', 'error', '-y',
      '-loop', '1', '-framerate', String(FPS), '-t', total.toFixed(3), '-i', 'bg.png',
      '-f', 'concat', '-safe', '0', '-i', 'phone.txt',
      '-loop', '1', '-framerate', String(FPS), '-t', appLen.toFixed(3), '-i', 'mask.png',
      '-loop', '1', '-framerate', String(FPS), '-t', String(TITLE), '-i', 'title.png',
      '-loop', '1', '-framerate', String(FPS), '-t', String(END), '-i', 'end.png',
      '-i', mix,
      '-filter_complex', fc,
      '-map', '[v]', '-map', '5:a',
      '-r', String(FPS), '-c:v', 'libx264', '-preset', DRAFT ? 'veryfast' : 'slow', '-crf', DRAFT ? '26' : '19',
      '-tune', 'stillimage', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '192k', '-t', total.toFixed(3),
      outFile,
    ],
    { cwd: WORK },
  );
  console.log(`wrote ${outFile} (${total.toFixed(1)} s)`);
}

main().catch((e) => {
  console.error(e.stderr ? String(e.stderr) : e);
  process.exit(1);
});

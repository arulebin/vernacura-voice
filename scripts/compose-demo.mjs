// Builds the demo video from what e2e/demo-capture.mjs filmed.
//
//   npm run build && node e2e/demo-capture.mjs     (films the app, ~7 min with the setup)
//   node scripts/compose-demo.mjs --plan            (timings only: demo-out/compose/plan.json)
//   node scripts/compose-demo.mjs --draft           (fast review render)
//   node scripts/compose-demo.mjs                   (final render, plus the thumbnail)
//   node scripts/compose-demo.mjs --thumb           (the thumbnail only)
//
// Needs: Chrome (CHROME_PATH), ffmpeg 7+ with libass (on PATH), python with edge-tts 7
// (scripts/gen_tts.py, for the English voice-over), Windows fonts Segoe UI + Nirmala UI
// (copied into demo-out/compose/fonts for libass; Nirmala UI has the Tamil glyphs).
//
// Reads demo-out/capture/ (screencast frames with timestamps, events.json, media/) and writes:
//   demo-out/vernacura-demo.mp4 (or vernacura-demo-draft.mp4 with --draft): 1920x1080,
//     H.264/AAC, 30 fps. Title card; the 1440x900 desktop recording 1:1 at the top left;
//     captions for every spoken line in the band under it; shot label, narration text and
//     notes in the column on the right; end card.
//   demo-out/vernacura-demo.srt: the English voice-over and the meaning of every caption
//   demo-out/chapters.txt: mm:ss chapter list for the YouTube description
//   demo-out/thumbnail.jpg: 1280x720 (final render only)
//   demo-out/compose/: work files (plan.json lists shot starts, VO times, holds, speed-ups)
// It prints a warning when the total runs over 2:55 (MAX_TOTAL); shorten VO lines or waits.
//
// - Soundtrack: rebuilt from the log, not recorded: every <audio> playback (exact file, start,
//   offset, rate, stop), every beep (880 Hz oscillator) and every clip fed to the scripted mic,
//   each placed at its own timestamp. The screencast frames carry timestamps on the same clock.
// - Edit: one mapping from capture time to output time. Silent waits may be sped up or cut and
//   a frame may be held so the English voice-over fits between Tamil lines; each is labelled on
//   screen. Nothing with sound is ever sped up or cut.
// - Captions (English, transliteration, Tamil) come from the logged sounds themselves.

import { chromium } from 'playwright-core';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PHRASES } from '../src/data/phrases.js';
import { QUESTIONS } from '../src/data/intake.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'demo-out');
const CAP = path.join(OUT, 'capture');
const WORK = path.join(OUT, 'compose');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 30;
const END = 5.6; // end card seconds
const DESK = { x: 16, y: 16, w: 1440, h: 900 }; // the 1440x900 capture, 1:1
const COL = { x: 1488, r: 24 }; // right column: left edge, right margin
const BAND_Y = 930; // caption band under the recording
const MAX_TOTAL = 175; // 2:55
const DRAFT = process.argv.includes('--draft');
let TITLE = 5; // title card seconds; grows to fit the first narration line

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
  ask_name: 'kuzhandhaiyoda per enna? sollunga.',
  consent_thanks: 'nandri! ippo aarambikkalaam.',
  intake_done: 'nandri! enga irundhu aarambikkalaam-nu keezha kaattiyirukkom.',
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
// Long first-run lines: only the part heard before the parent moved on, one caption per sentence.
// [from s, to s (null = end), caption] in the phrase's own time.
const PHRASE_PARTS = {
  welcome: [
    [0, null, {
      en: "Welcome! Practise your child's words at home, in your own voice… (the parent taps Next)",
      tr: 'vanakkam! veettulaye unga kuralla kuzhandhaiyoda vaarththaigala…',
      ta: 'வணக்கம்! வீட்டுலயே உங்க குரல்ல குழந்தையோட வார்த்தைகள…',
    }],
  ],
  consent: [
    [0, 5.0, {
      en: 'The app records the words you and your child say.',
      tr: 'neengalum kuzhandhaiyum solra vaarththaigala indha aap padhivu pannum.',
      ta: 'நீங்களும் குழந்தையும் சொல்ற வார்த்தைகள இந்த ஆப் பதிவு பண்ணும்.',
    }],
    [5.0, null, {
      en: 'It sends them to the therapist only when you say yes.',
      tr: 'neenga sarinnu sonnaa mattum dhaan therapistukku anuppum.',
      ta: 'நீங்க சரின்னு சொன்னா மட்டும் தான் தெரபிஸ்டுக்கு அனுப்பும்.',
    }],
  ],
};
// The intake questions are answered by tap as soon as they are on screen, so only the start of
// each is heard: the caption gives the question's meaning, the Tamil heard, and the answer tapped.
const INTAKE_Q = {
  intake_first_words: { en: "When did your child first say words like 'amma' or 'appa'?", tr: 'kuzhandhai "ammaa", "appaa" maadhiri mudhal vaarththaigala…', ta: 'குழந்தை "அம்மா", "அப்பா" மாதிரி முதல் வார்த்தைகள…' },
  intake_phrases: { en: "Does your child put two words together, like 'amma vaa'?", tr: '"ammaa vaa", "innum paal" maadhiri…', ta: '"அம்மா வா", "இன்னும் பால்" மாதிரி…' },
  intake_understand: { en: 'Without you pointing, does your child do a small task when asked?', tr: 'neenga kai kaattaama…', ta: 'நீங்க கை காட்டாம…' },
  intake_who: { en: "Who understands your child's speech?", tr: 'kuzhandhai pesuradhu yaarukkellaam puriyudhu?', ta: 'குழந்தை பேசுறது யாருக்கெல்லாம் புரியுது?' },
  intake_hearing: { en: 'When you call your child by name, do they turn to look?', tr: 'per solli kooppittaa…', ta: 'பேர் சொல்லி கூப்பிட்டா…' },
  intake_lost: { en: 'Has your child stopped saying words they used to say?', tr: 'munnaadi sonna vaarththaigala…', ta: 'முன்னாடி சொன்ன வார்த்தைகள…' },
};
PHRASE_PARTS.intake_intro = [
  [0, null, {
    en: 'May I ask a few questions about your child?',
    tr: 'kuzhandhaiya patthi sila kelvigal kekkattumaa?',
    ta: 'குழந்தையப் பத்தி சில கேள்விகள் கேக்கட்டுமா?',
  }],
];
const WORDS = {
  paal: { en: 'Milk', tr: 'paal', ta: 'பால்' },
  meen: { en: 'Fish', tr: 'meen', ta: 'மீன்' },
  pandhu: { en: 'Ball', tr: 'pandhu', ta: 'பந்து' },
  apple: { en: 'apple (said in English)', tr: '', ta: '' },
};
const wordId = (ta) => Object.keys(WORDS).find((k) => WORDS[k].ta === ta);
const NOTE_TA = 'இன்னைக்கு பால் நல்லா சொன்னான். மீன் கொஞ்சம் கஷ்டமா இருந்தது.';
const REPLY_TA = 'நல்லா பண்றீங்க. இந்த வாரம் மீன் இன்னும் கொஞ்சம் பயிற்சி பண்ணுங்க.';
const MIC_CAPTIONS = {
  parent_paal_1: { who: 'PARENT · take 1', en: 'Milk', tr: 'paal', ta: 'பால்' },
  parent_paal_2: { who: 'PARENT · take 2', en: 'Milk', tr: 'paal', ta: 'பால்' },
  child_paal: { who: 'CHILD', en: 'Milk', tr: 'paal', ta: 'பால்' },
  child_pandhu: { who: 'CHILD', en: 'Ball', tr: 'pandhu', ta: 'பந்து' },
  child_oon: { who: 'CHILD · a wrong sound', en: '"oon" instead of "meen" (fish)', tr: 'oon', ta: 'ஊன்' },
  child_mee: { who: 'CHILD · a closer try', en: '"mee" for "meen" (fish)', tr: 'mee', ta: 'மீ' },
  tv_noise: { who: 'TV ON', en: '(loud TV noise near the phone)', tr: '', ta: '' },
  parent_note: { who: "PARENT'S NOTE", en: 'Today he said milk well. Fish was a bit hard.', tr: 'innaikku paal nallaa sonnaan. meen konjam kashtamaa irundhadhu.', ta: NOTE_TA },
  parent_apple_1: { who: 'PARENT, IN ENGLISH · take 1', en: 'apple', tr: '', ta: '' },
  parent_apple_2: { who: 'PARENT, IN ENGLISH · take 2', en: 'apple', tr: '', ta: '' },
  therapist_reply: { who: 'THERAPIST', en: "You're doing well. Practise fish a bit more this week.", tr: 'nallaa panreenga. indha vaaram meen innum konjam payirchi pannunga.', ta: REPLY_TA },
};
// Captions for taps and typing, by mark name; `name:word` is looked up first (marks carry a word).
const TAPS = {
  'tap-lang': { who: 'PARENT TAPS', en: 'Tamil', tr: 'thamizh', ta: 'தமிழ்', len: 1.4 },
  'type-name': { who: 'PARENT TYPES', en: "The child's name: Kavin", tr: 'kavin', ta: 'கவின்', len: 2.2 },
  'tap-consent': { who: 'PARENT TAPS ✓', en: 'I agree', tr: 'sari', ta: 'சரி' },
  'tap-begin': { who: 'PARENT TAPS', en: 'Start the questions', tr: 'kelvigala aarambikkalaam', ta: 'கேள்விகள ஆரம்பிக்கலாம்', len: 1.2 },
  'tap-continue': { who: 'PARENT TAPS', en: 'Okay, continue', tr: 'sari, adutthathu', ta: 'சரி, அடுத்தது', len: 1.4 },
  'tap-own': { who: 'PARENT TAPS', en: 'Record our own words', tr: 'enga vaarththaigala padhivu panrom', ta: 'எங்க வார்த்தைகள பதிவு பண்றோம்' },
  'tap-yes': { who: 'PARENT TAPS', en: 'Yes', tr: 'sari', ta: 'சரி' },
  'tap-yes:apple': { who: 'PARENT TAPS', en: 'Yes, save', tr: '', ta: '' },
  'note-play': { who: 'PARENT TAPS', en: 'Play it back', tr: 'kettu paarunga', ta: 'கேட்டு பாருங்க', len: 1.0 },
  'tap-send': { who: 'PARENT TAPS', en: 'Yes, send', tr: 'sari', ta: 'சரி' },
  'tap-next': { who: 'PARENT TAPS A COMMAND', en: 'Next', tr: 'adutthathu', ta: 'அடுத்தது' },
  'tap-correct': { who: 'PARENT TAPS A COMMAND', en: 'Correct (Undo stays on offer for 5 s)', tr: 'karekt', ta: 'கரெக்ட்' },
  'tap-start': { who: 'ONE TAP', en: 'Start practice', tr: 'payirchi aarambikkalaam', ta: 'பயிற்சி ஆரம்பிக்கலாம்' },
  'search-meen': { who: 'THERAPIST SEARCHES', en: '"meen" (fish)', tr: '', ta: '', len: 1.2 },
  'pick-meen': { who: 'THERAPIST TICKS', en: 'Fish', tr: 'meen', ta: 'மீன்', len: 1.0 },
  'search-poo': { who: 'THERAPIST SEARCHES', en: '"poo" (flower)', tr: '', ta: '', len: 1.2 },
  'pick-poo': { who: 'THERAPIST TICKS', en: 'Flower', tr: 'poo', ta: 'பூ', len: 1.0 },
  'list-saved': { who: 'THERAPIST SAVES', en: 'The suggested words for this family', tr: '', ta: '', len: 1.6 },
  'tap-banner': { who: 'PARENT TAPS', en: 'The reply banner', tr: '', ta: '' },
  'lang-en': { who: 'PARENT TAPS', en: 'EN: the app in English', tr: '', ta: '', len: 2.2 },
};

// ---------- voice-over (English, en-IN-NeerjaNeural) ----------
// `at` is where the line may start: a mark, a sound, or the title card. If the silence there is
// shorter than the line, the frame is held ("paused for narration").

const VO = [
  { id: 'vo01', at: { title: 0.5 }, text: 'Between therapy visits, nobody tells a parent if their child is getting closer.' },
  { id: 'vo02', at: { mark: 'choose', plus: 0.2 }, text: 'A short screening suggests where to start.' },
  { id: 'vo05', at: { mark: 'ask-done', plus: 0.1 }, text: 'Their own voice is the target, so their dialect is right.' },
  { id: 'vo07', at: { after: 'great', n: 1 }, text: 'Scored on the phone, in stars.' },
  { id: 'vo08', at: { after: 'listen', n: 1 }, text: 'A wrong sound: listen, then the word, slower.' },
  { id: 'vo10', at: { after: 'noisy', n: 1 }, text: 'The TV is on, so the app asks for quiet.' },
  { id: 'vo11', at: { after: 'parent_note', n: 1 }, text: 'Stars for the parent too, and a voice note.' },
  { id: 'vo12', at: { mark: 'therapist-list', plus: 0.2 }, text: 'The therapist sees the trend, picks words to practise, and replies by voice.' },
  { id: 'vo14', at: { mark: 'progress', plus: 0.3 }, text: 'At home: the reply, and what to practise next.' },
  { id: 'vo16', at: { mark: 'lang-en', plus: 0.3 }, text: "Don't speak Tamil? Use English. Any word works." },
  { id: 'vo15', at: { end: 0.6 }, text: "A tap can't tell how a child said a word. Only voice can." },
];

// ---------- shots ----------

const SHOTS = [
  { label: '1/9 The problem', from: { title: 0 } },
  { label: '2/9 First run', from: { mark: 'lang', plus: -0.4 } },
  { label: '3/9 Add a word', from: { mark: 'recorder', plus: -0.4 } },
  { label: '4/9 Practice', from: { mark: 'home-ready', plus: -0.2 } },
  { label: '5/9 Noise', from: { mark: 'ph:பந்து:noise', plus: 0 } },
  { label: '6/9 Note and send', from: { mark: 'summary', plus: 0 } },
  { label: '7/9 Therapist', from: { mark: 'therapist-pin', plus: -0.6 } },
  { label: '8/9 Back home', from: { mark: 'reply-sent', plus: 1.0 } },
  { label: '9/9 In English', from: { mark: 'lang-en', plus: -0.6 } },
  { label: 'Run it yourself', from: { end: 0 }, chapterOnly: true },
];
const NOTES = [
  // [from shot index, to shot index (exclusive)], text
  [[1, 2], "In Chrome the parent can say the name and answer சரி or ஆமா. This recording runs without Chrome's online speech service, so the name is typed and the answers are tapped."],
  [[1, 2], 'The questions are a screening, not a diagnosis. Other answers lead to "see a doctor first" or "get a hearing test".'],
  [[2, 3], 'மீன் and பந்து were recorded the same way before filming, and two short sessions were run, so there is some history to show later.'],
  [[3, 5], 'Settings at their defaults: the parent voice (pitch) check is ON. The child is a pitch raised voice, so it is scored as a child.'],
  [[3, 5], 'Commands can be spoken (அடுத்தது, கரெக்ட்…) in Chrome; tapped here.'],
  [[4, 5], 'The "TV" is synthetic pink noise played into the microphone.'],
  [[5, 6], "Default settings: the parent sees stars; numbers can be switched on. No transcript here: dictation needs Chrome's online speech service. The audio note is attached and sent."],
  [[6, 7], 'Therapist screen, opened with the demo PIN 1234. The trend includes the two sessions run before filming.'],
  [[7, 8], 'The reply, the calendar and Practise next are read from this phone.'],
  [[8, 9], 'English mode: English first, English voice prompts. The parent\'s "apple" is a synthetic English voice.'],
];
const DISCLAIMER = 'Voices in this demo are synthetic text to speech; a pitch raised voice plays the child.';

// ---------- load the capture ----------

const events = JSON.parse(fs.readFileSync(path.join(CAP, 'events.json'), 'utf8'));
const frames = JSON.parse(fs.readFileSync(path.join(CAP, 'frames.json'), 'utf8'));
const marks = events.filter((e) => e.type === 'mark');
const hasMark = (name) => marks.some((x) => x.name === name);
const markT = (name, nth = 1) => {
  const m = marks.filter((x) => x.name === name)[nth - 1];
  if (!m) throw new Error(`no mark ${name}`);
  return m.t;
};
const RAW0 = markT('app-load') + 150; // film starts as the app loads, after the sync flash
const RAW1 = markT('sync-end-on') - 120;

// Seconds until a clip's trailing silence (below -45 dBFS for 0.25 s or more), plus 60 ms.
const audible = new Map();
function audibleDur(file) {
  if (!audible.has(file)) {
    const err = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=n=-45dB:d=0.25', '-f', 'null', '-'], { encoding: 'utf8' }).stderr || '';
    const starts = [...err.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
    const ends = [...err.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
    const total = dur(file);
    // A trailing silence has a start and either no end or an end at the clip's end.
    const last = starts[starts.length - 1];
    const trailing = last != null && (ends.length < starts.length || ends[ends.length - 1] >= total - 0.02);
    audible.set(file, trailing && last > 0.1 ? last + 0.06 : total);
  }
  return audible.get(file);
}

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
      const m = lastMarkBefore(t0, /^(ph:|rec-start|saved|reply-say|tap-banner|summary|therapist-session|note-play)/);
      if (m?.name === 'rec-start') {
        kind = 'review';
        key = m.word || 'paal';
      } else if (m?.name === 'note-play') kind = 'noteplay';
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
    const file = path.join(OUT, 'mic', `${e.name}.wav`);
    // Text to speech clips end in up to a second of silence: the sound ends where the voice does.
    const len = Math.min(e.dur, audibleDur(file));
    out.push({ src: 'mic', file, t0: e.t, t1: e.t + len * 1000, offset: 0, rate: 1, kind: 'mic', key: e.name });
  }
  return out.filter((s) => s.t1 > RAW0 && s.t0 < RAW1).sort((a, b) => a.t0 - b.t0);
}

// ---------- the edit: capture time (ms) -> output time (s) ----------

class Edit {
  constructor() {
    this.speeds = []; // { a, b, speed } in raw ms, non-overlapping; speed Infinity = a cut
    this.holds = []; // { at (raw ms), dur (s) }
  }
  out(t) {
    // Output seconds at raw ms t. A hold at `at` counts once t > at.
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
}

function resolve(at, sounds, edit, appEnd) {
  if (at.title != null) return { T: at.title };
  if (at.end != null) return { T: appEnd + at.end };
  let t;
  if (at.mark) t = markT(at.mark, at.nth || 1);
  else if (at.after || at.afterAny) {
    const keys = at.afterAny || [at.after];
    const s = sounds.filter((x) => (x.kind === 'phrase' || x.kind === 'mic') && keys.includes(x.key))[(at.n || 1) - 1];
    if (!s) throw new Error(`no phrase ${keys.join('/')}`);
    t = s.t1;
  }
  t += (at.plus || 0) * 1000;
  return { t, T: edit.out(t) };
}

// ---------- assets ----------

const CSS = `
  *{margin:0;box-sizing:border-box} body{width:1920px;height:1080px;overflow:hidden;font-family:'Segoe UI',system-ui,sans-serif;color:#2a1c12;
    background:radial-gradient(1200px 900px at 20% 30%,#fff6e6 0%,#ffeccd 60%,#fbdfb2 100%)}
  .ta{font-family:'Nirmala UI','Latha',sans-serif}`;

async function renderAssets() {
  fs.mkdirSync(path.join(WORK, 'fonts'), { recursive: true });
  for (const f of ['Nirmala.ttc', 'segoeui.ttf', 'segoeuib.ttf', 'segoeuii.ttf', 'seguisb.ttf']) {
    const src = path.join('C:/Windows/Fonts', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(WORK, 'fonts', f));
  }
  sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.2:sample_rate=48000', '-af',
    'volume=0.3,afade=t=in:d=0.015,afade=t=out:st=0.15:d=0.05', '-ac', '1', path.join(WORK, 'beep.wav')]);
  const pages = {
    bg: `<style>${CSS}
      .desk{position:absolute;left:${DESK.x - 2}px;top:${DESK.y - 2}px;width:${DESK.w + 4}px;height:${DESK.h + 4}px;border-radius:16px;
        background:#e7cfa9;box-shadow:0 18px 40px rgba(90,55,20,.18),0 4px 12px rgba(90,55,20,.14)}
      .brand{position:absolute;left:${COL.x}px;top:30px;font-size:24px;font-weight:600;color:#a83a15}
      .brand small{display:block;font-weight:400;color:#5c4636;font-size:19px;margin-top:2px}
      .vrule{position:absolute;left:${COL.x - 16}px;top:30px;width:2px;height:1020px;background:#ecd6b4}
      .band{position:absolute;left:${DESK.x}px;top:${BAND_Y - 6}px;width:${DESK.w}px;height:2px;background:#ecd6b4}
      </style><div class="desk"></div><div class="vrule"></div><div class="band"></div>
      <div class="brand">Vernacura voice<small>Tamil speech practice at home</small></div>`,
    mask: `<style>body{width:${DESK.w}px;height:${DESK.h}px;background:#000;margin:0}div{width:100%;height:100%;border-radius:14px;background:#fff}</style><div></div>`,
    title: `<style>${CSS}
      .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 170px}
      .k{font-size:30px;letter-spacing:4px;text-transform:uppercase;color:#a83a15;font-weight:600}
      h1{font-size:132px;line-height:1.02;font-weight:700;margin:22px 0 26px;letter-spacing:-2px}
      .sub{font-size:48px;line-height:1.25;color:#5c4636;max-width:1400px}
      .sub .ta{font-size:42px;color:#2a1c12}
      .prob{margin-top:46px;font-size:38px;line-height:1.3;color:#2a1c12;max-width:1400px;padding-left:24px;border-left:6px solid #f2b51c}
      .team{margin-top:46px;font-size:32px;color:#2a1c12}.team b{font-weight:600}
      .dis{position:absolute;left:170px;bottom:60px;font-size:26px;color:#5c4636}
      .dot{display:inline-block;width:18px;height:18px;border-radius:50%;background:#f2b51c;margin-right:16px;vertical-align:middle}
      </style><div class="wrap"><div class="k"><span class="dot"></span>Scaler × Wispr hackathon · Round 2 · healthcare access</div>
      <h1>Vernacura voice</h1><div class="sub">Tamil speech practice at home, in the parent's own voice<br><span class="ta">வீட்டிலேயே பேச்சுப் பயிற்சி, பெற்றோரின் சொந்தக் குரலில்</span></div>
      <div class="prob">Therapists give families words to practise at home. Between visits, nobody tells the parent if the child is getting closer.</div>
      <div class="team"><b>Team:</b> Ebin A, Akash Roshan S, Jeswin A H</div></div><div class="dis">${DISCLAIMER}</div>`,
    end: `<style>${CSS}
      .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 170px}
      h1{font-size:110px;font-weight:700;letter-spacing:-1.5px;margin-bottom:40px}
      .row{display:flex;gap:22px;flex-wrap:wrap;margin-bottom:46px}
      .pill{font-size:40px;padding:14px 30px;border-radius:999px;background:#fffaf2;border:2px solid #e7cfa9}
      .pill code{font-family:Consolas,monospace;font-size:38px;color:#a83a15}
      .url{font-size:56px;font-weight:600;color:#23764a}
      .live{margin-top:18px;font-size:40px;color:#2a1c12}.live b{font-weight:600}
      .team{margin-top:46px;font-size:32px;color:#5c4636}
      .dis{position:absolute;left:170px;bottom:60px;font-size:26px;color:#5c4636}
      </style><div class="wrap"><h1>Vernacura voice</h1><div class="row"><span class="pill">Open source</span><span class="pill"><code>docker compose up</code></span>
      <span class="pill">No API keys</span></div><div class="url">github.com/arulebin/vernacura-voice</div>
      <div class="live"><b>Live:</b> vernacura-voice.onrender.com</div>
      <div class="team">Team: Ebin A, Akash Roshan S, Jeswin A H</div></div><div class="dis">${DISCLAIMER}</div>`,
  };
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  for (const [name, html] of Object.entries(pages)) {
    const size = name === 'mask' ? { width: DESK.w, height: DESK.h } : { width: 1920, height: 1080 };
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
    const key = `${v.text}|+18%`;
    if (fs.existsSync(meta) && fs.readFileSync(meta, 'utf8') !== key) fs.rmSync(mp3, { force: true });
    fs.writeFileSync(meta, key);
    if (!fs.existsSync(mp3)) jobs.push({ text: v.text, voice: 'en-IN-NeerjaNeural', rate: '+18%', out: mp3 });
  }
  if (jobs.length) {
    const jf = path.join(dir, 'jobs.json');
    fs.writeFileSync(jf, JSON.stringify(jobs));
    execFileSync('python', [path.join(root, 'scripts', 'gen_tts.py'), jf], { stdio: 'inherit' });
  }
  for (const v of VO) {
    v.file = path.join(dir, `${v.id}.mp3`);
    v.dur = dur(v.file) - 0.1; // edge-tts adds a little trailing silence
  }
}

// ---------- plan: speed-ups, cuts and holds ----------

function plan(sounds) {
  const edit = new Edit();
  // Dead time sped up or cut (silent stretches only; checked below).
  const silentStretch = (a, b, speed, margin = 400) => {
    if (!(b > a)) return;
    let start = a;
    const runs = [];
    for (const s of sounds.filter((x) => x.t1 > a && x.t0 < b).sort((x, y) => x.t0 - y.t0)) {
      if (s.t0 > start) runs.push([start, s.t0]);
      start = Math.max(start, s.t1);
    }
    if (b > start) runs.push([start, b]);
    for (const [x, y] of runs) if (y - x > 2 * margin + 1200) edit.speeds.push({ a: x + margin, b: y - margin, speed });
  };
  const M = (name, plus = 0, nth = 1) => (marks.filter((x) => x.name === name)[nth - 1]?.t ?? NaN) + plus * 1000;
  const CUT = Infinity;
  // A labelled cut may remove whole sounds (and trim one that runs into it); see keepSounds.
  const cutWith = (a, b, label) => {
    if (b > a) edit.speeds.push({ a, b, speed: CUT, label, sounds: true });
  };
  const ph = (key, n = 1) => sounds.filter((x) => x.kind === 'phrase' && x.key === key)[n - 1];
  const ruled = ph('rules');
  const started = ph('start');
  if (ruled && started) cutWith(ruled.t0 - 250, started.t1 + 200, 'cut: the spoken intro');
  const thanks = ph('consent_thanks');
  // The consent thank-you and the intake's spoken intro (its screen shows the same words).
  const q1 = ph('intake_first_words');
  const intro = ph('intake_intro');
  if (thanks && q1 && intro) cutWith(thanks.t0 - 100, Math.max(q1.t0 - 60, intro.t1 + 20), 'cut: thank-you and intro lines');
  // Intake: questions 3 to 5 are cut (answered the same way: one tap each).
  const q3 = ph('intake_understand');
  const q6 = ph('intake_lost');
  if (q3 && q6) cutWith(q3.t0 - 60, q6.t0 - 60, 'cut: questions 3 to 5');
  // Fish: "better than before!" is kept, "say it once more" is cut before the parent's Correct.
  const better = ph('better');
  if (better) cutWith(better.t0 + 2300, M('tap-correct') - 250, 'cut: the rest of the line');
  // Ball: "super!" and the stars, then on to the end of the session.
  const great3 = ph('great', 3);
  const doneS = ph('done_session');
  if (great3 && doneS) cutWith(great3.t0 + 1500, doneS.t0 - 120, 'cut: the rest of the line');
  // Therapist: switching to the Sessions tab and opening the latest session.
  cutWith(M('list-saved') + 900, M('therapist-session') + 300, 'cut: opening the latest session');
  const reply = sounds.find((x) => x.kind === 'reply');
  if (reply) cutWith(reply.t0 + 2300, M('reply-heard') + 200, 'cut: the rest of the reply');
  // The note played back: its first seconds, then the rest is cut (heard in full just before).
  const noteBack = sounds.find((x) => x.kind === 'noteplay');
  if (noteBack) cutWith(noteBack.t0 + 2300, noteBack.t1 + 150, 'cut: the rest of the note');
  // English word: take 1 is shown, take 2 is cut (the same steps as பால் above).
  const apple1 = sounds.find((x) => x.kind === 'mic' && x.key === 'parent_apple_1');
  const appleBack = sounds.find((x) => x.kind === 'review' && x.key === 'apple');
  if (apple1 && appleBack) cutWith(apple1.t1 + 250, appleBack.t0 - 250, 'cut: the second take');
  // The TV wait: after the narration, the rest of the 5 s recheck is sped up.
  const noisy = ph('noisy');
  if (noisy) silentStretch(noisy.t1 + 2700, M('ph:பந்து:model'), 4, 300);
  // Fish: after "listen" and the narration, the rest of the command window.
  const listened = ph('listen');
  if (listened) silentStretch(listened.t1 + 3000, M('ph:மீன்:cue'), 2, 250);
  // The Undo's 5 s: after the narration, the rest at 2x.
  const greatAgain = ph('great', 2);
  if (greatAgain) silentStretch(greatAgain.t1 + 2600, M('undo-off'), 2, 200);
  // The note's quiet end (it stops itself after 3 s of quiet): after the narration, cut.
  const note = sounds.find((x) => x.kind === 'mic' && x.key === 'parent_note');
  const sendAsk = ph('send_ask');
  if (note && sendAsk) cutWith(note.t1 + 3000, sendAsk.t0 - 400, "cut: the note's quiet end");
  // Therapist: typing the PIN, and the family list before Trend.
  silentStretch(M('therapist-pin'), M('therapist-list'), 2, 200);
  // Waiting between screens.
  silentStretch(M('tap-send'), M('therapist-pin') - 700, CUT);
  silentStretch(M('reply-say') + 5200, M('reply-sent'), 2);
  silentStretch(M('list-saved') + 700, M('reply-say'), 2, 300); // back, open the session, scroll to the reply
  silentStretch(M('pick-poo') + 300, M('list-saved') - 100, 2, 200);
  silentStretch(M('summary'), M('note-say'), 2, 300);
  edit.speeds.sort((x, y) => x.a - y.a);
  // Sounds inside a labelled cut go; one running into it is trimmed (and faded) at the cut.
  for (const g of edit.speeds.filter((x) => x.sounds)) {
    for (let i = sounds.length - 1; i >= 0; i--) {
      const s = sounds[i];
      if (s.t1 <= g.a || s.t0 >= g.b) continue;
      if (s.t0 >= g.a && s.t1 <= g.b) sounds.splice(i, 1);
      else if (s.t0 < g.a) Object.assign(s, { t1: g.a, fade: true });
      else if (g.b - s.t0 < 300) Object.assign(s, { offset: s.offset + ((g.b - s.t0) / 1000) * s.rate, t0: g.b }); // a few ms lost at its start
      else throw new Error(`a sound runs out of a cut: ${s.file}`);
    }
  }
  for (const g of edit.speeds) {
    const hit = sounds.find((s) => s.t1 > g.a && s.t0 < g.b);
    if (hit) throw new Error(`speed-up over a sound: ${hit.file}`);
  }
  // Voice-over: start each line in a silence; hold the frame when the silence is too short.
  const appEnd = () => edit.out(RAW1);
  const placeVO = () => {
    edit.holds = [];
    let prevEnd = 0;
    for (const v of VO) {
      if (v.at.end != null) continue;
      if (v.at.title != null) {
        // the title card is made long enough for its line
        v.T = v.at.title;
        TITLE = Math.max(TITLE, v.T + v.dur + 0.7);
        prevEnd = v.T + v.dur;
        continue;
      }
      const r = resolve(v.at, sounds, edit, appEnd());
      let t = r.t;
      // never start under a sound that is still playing
      for (const s of sounds) if (s.t0 <= t && s.t1 > t) t = s.t1 + 150;
      v.t = t;
      v.T = Math.max(edit.out(t) + 0.12, prevEnd + 0.3);
      const next = sounds.find((s) => s.t0 >= t);
      const gapEnd = (next ? edit.out(next.t0) : appEnd()) - 0.35;
      v.held = v.T + v.dur > gapEnd;
      if (v.held) edit.holds.push({ at: t + 1, dur: +(v.T + v.dur - gapEnd).toFixed(2), why: v.id, label: true });
      // The stretch of capture this line plays over (kept at full speed below).
      v.rawEnd = v.held && next ? next.t0 : edit.raw(v.T + v.dur);
      prevEnd = v.T + v.dur;
    }
  };
  placeVO();
  // Every other silent wait of 1.2 s or more (no app sound, no narration, no other edit) is
  // played at 2x, labelled. Then the narration is placed again on the shorter timeline.
  const busy = [
    ...sounds.map((x) => [x.t0, x.t1]),
    ...VO.filter((v) => v.t != null).map((v) => [v.t - 200, v.rawEnd + 300]),
    ...edit.speeds.map((g) => [g.a - 100, g.b + 100]),
  ].sort((x, y) => x[0] - y[0]);
  let free = RAW0 + 500;
  const gaps = [];
  for (const [x, y] of busy) {
    if (x > free) gaps.push([free, x]);
    free = Math.max(free, y);
  }
  if (RAW1 - 500 > free) gaps.push([free, RAW1 - 500]);
  for (const [x, y] of gaps) if (y - x >= 1200) edit.speeds.push({ a: x + 300, b: y - 300, speed: 2 });
  edit.speeds.sort((x, y) => x.a - y.a);
  placeVO();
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

/** Caption items for one sound: [{ t0, t1 (raw ms), c }] */
function captionsFor(s) {
  const one = (c) => (c ? [{ t0: s.t0, t1: s.t1, c }] : []);
  if (s.kind === 'phrase') {
    const parts = PHRASE_PARTS[s.key];
    if (parts) {
      return parts
        .map(([a, b, c]) => ({ t0: s.t0 + a * 1000, t1: b == null ? s.t1 : Math.min(s.t1, s.t0 + b * 1000), c: { who: 'APP SAYS', ...c } }))
        .filter((x) => x.t1 > x.t0 + 200);
    }
    if (s.key.startsWith('en_')) {
      // English mode: the app speaks English.
      const p = PHRASES[s.key.slice(3)];
      return p ? one({ who: 'APP SAYS, IN ENGLISH', en: p.en, tr: '', ta: '' }) : [];
    }
    if (INTAKE_Q[s.key]) {
      const q = QUESTIONS.find((x) => x.phrase === s.key);
      const n = QUESTIONS.filter((x) => x.id !== 'c_age').indexOf(q) + 1;
      const ans = marks.find((m) => m.name === `ans-${s.key}` && m.t >= s.t0);
      const o = ans && q?.options[ans.opt];
      const c = INTAKE_Q[s.key];
      return one({ who: `APP ASKS · ${n}/6`, en: `${c.en}${o ? `   → tapped: ${o.en}` : ''}`, tr: c.tr, ta: `${c.ta}${o ? `   → ${o.ta}` : ''}` });
    }
    const p = PHRASES[s.key];
    if (!p) return [];
    return one({ who: 'APP SAYS', en: ENGLISH[s.key] || p.en, tr: TRANSLIT[s.key] || '', ta: p.ta });
  }
  if (s.kind === 'mic') return one(MIC_CAPTIONS[s.key] || null);
  if (s.kind === 'model' && WORDS[s.key]) return one({ who: "APP PLAYS THE PARENT'S RECORDING", ...WORDS[s.key] });
  if (s.kind === 'cue' && WORDS[s.key]) return one({ who: s.rate < 1 ? 'APP PLAYS THE WORD SLOWER (0.8×)' : 'APP PLAYS A CUE', ...WORDS[s.key] });
  if (s.kind === 'review') return one({ who: 'APP PLAYS TAKE 1 BACK', ...(WORDS[s.key] || WORDS.paal) });
  if (s.kind === 'noteplay') return one({ ...MIC_CAPTIONS.parent_note, who: 'APP PLAYS THE NOTE BACK' });
  if (s.kind === 'reply') return one({ ...MIC_CAPTIONS.therapist_reply, who: "THERAPIST'S REPLY PLAYS AT HOME" });
  return [];
}

function buildCaptions(sounds, edit, appEnd, total) {
  const items = [];
  for (const s of sounds) for (const x of captionsFor(s)) items.push({ T0: edit.out(x.t0), T1: edit.out(x.t1), c: x.c });
  // Taps and typing: a chip on the recording's lower left, so a line the app speaks right
  // after a tap does not replace it.
  const taps = [];
  for (const m of marks) {
    const c = (m.word && TAPS[`${m.name}:${m.word}`]) || TAPS[m.name];
    if (!c || m.t < RAW0 || m.t > RAW1) continue;
    const T = edit.out(m.t);
    taps.push({ T0: T, T1: T + Math.max(c.len || 1.6, 1.6) + 0.4, c });
  }
  taps.sort((a, b) => a.T0 - b.T0);
  taps.forEach((x, i) => {
    if (taps[i + 1]) x.T1 = Math.min(x.T1, taps[i + 1].T0 - 0.02);
    x.T1 = Math.min(x.T1, appEnd);
  });
  items.sort((a, b) => a.T0 - b.T0);
  for (let i = 0; i < items.length; i++) {
    const nxt = items[i + 1];
    let end = Math.max(items[i].T1 + 2.5, items[i].T0 + 3);
    if (nxt) end = Math.min(end, nxt.T0 - 0.02);
    items[i].T1 = Math.min(end, appEnd);
  }

  const shotStarts = SHOTS.map((sh) => resolve(sh.from, sounds, edit, appEnd).T);
  const lines = [];
  // libass misdraws the next event on a layer after a zero-length one: skip those.
  const ev = (layer, a, b, text, style = 'Base') => b - a >= 0.04 && lines.push(`Dialogue: ${layer},${assTime(a)},${assTime(b)},${style},,0,0,0,,${text}`);
  const labelled = SHOTS.filter((s) => !s.chapterOnly);
  // shot labels (right column, top)
  labelled.forEach((s, i) => {
    const a = Math.max(i === 0 ? TITLE : shotStarts[i], TITLE);
    const b = i + 1 < labelled.length ? shotStarts[i + 1] : appEnd;
    const [num, ...rest] = s.label.split(' ');
    ev(2, a, b, `{\\fs26\\b1\\c${C.terra}\\fsp1}${num}\\N{\\fs8} \\N{\\fs50\\fsp0\\c${C.ink}}${esc(rest.join(' '))}`, 'Label');
  });
  // captions: speaker tag + English, transliteration, Tamil (the band under the recording)
  for (const it of items) {
    const { who, en, tr, ta } = it.c;
    const fsEn = who.length + en.length > 78 ? 31 : 37;
    const fsTa = ta.length > 58 ? 29 : 34;
    let t = `{\\fs23\\b1\\c${C.terra}\\fsp2}${esc(who)}   {\\fsp0\\fs${fsEn}\\b1\\c${C.ink}}${esc(en)}`;
    if (tr) t += `\\N{\\fs27\\b0\\i1\\c${C.ink2}}${esc(tr)}`;
    if (ta) t += `\\N{\\fnNirmala UI\\fs${fsTa}\\i0\\b0\\c${C.ink}}${esc(ta)}`;
    ev(3, it.T0, it.T1, t, 'Cap');
  }
  // narration text in the right column, for viewers watching without sound
  for (const v of VO) {
    if (v.T < TITLE || v.T > appEnd) continue;
    ev(1, v.T, Math.min(v.T + v.dur + 0.8, appEnd), `{\\fs20\\b1\\c${C.leaf}\\fsp2}NARRATION\\N{\\fs8} \\N{\\fsp0\\fs31\\b0\\i1\\c${C.ink2}}${esc(v.text)}`, 'Narr');
  }
  // notes: every note of a shot, stacked, bottom-aligned above the disclaimer
  const fnTa = (x) => x.replace(/([஀-௿…]+)/g, '{\\fnNirmala UI}$1{\\fnSegoe UI}');
  for (let i = 0; i < labelled.length; i++) {
    const texts = NOTES.filter(([[x, y]]) => i >= x && i < y).map(([, x]) => fnTa(x));
    if (!texts.length) continue;
    const A = Math.max(shotStarts[i], TITLE);
    const B = i + 1 < labelled.length ? shotStarts[i + 1] : appEnd;
    ev(1, A, B, `{\\fs19\\b1\\c${C.terra}\\fsp2}NOTE\\N{\\fs6} \\N{\\fsp0\\fs25\\b0\\c${C.ink2}}` + texts.join('\\N{\\fs10} \\N{\\fs25}'), 'Note');
  }
  ev(1, TITLE, appEnd, `{\\fs20\\c${C.ink2}}${DISCLAIMER}`, 'Disc');
  // tap chips: the recording's lower left
  const fnTaChip = (x) => x.replace(/([஀-௿…]+)/g, '{\\fnNirmala UI}$1{\\fnSegoe UI}');
  for (const x of taps) {
    const { who, en, ta } = x.c;
    const body = `{\\fs19\\b1\\c&H8CCBF5&\\fsp2}${esc(who)}{\\fsp0}   {\\fs30\\b1\\c&HFFFFFF&}${esc(en)}${ta ? `{\\b0}  ·  ${fnTaChip(esc(ta))}` : ''}`;
    ev(5, x.T0, x.T1, `{\\q2\\an1\\pos(${DESK.x + 26},${DESK.y + DESK.h - 24})\\bord11\\3c&H121C2A&\\shad0\\3a&H18&}  ${body}  `);
  }
  // edit labels: holds, speed-ups and cuts, over the top of the recording
  const tag = (txt) => `{\\an8\\pos(${DESK.x + 736},${DESK.y + 10})\\fs25\\b1\\bord9\\3c&H121C2A&\\c&HFFFFFF&\\shad0\\3a&H30&}  ${txt}  `;
  for (const h of edit.holds.filter((x) => x.label)) {
    const a = edit.out(h.at - 1);
    ev(4, a, a + h.dur, tag('paused for narration'));
  }
  for (const g of edit.speeds) {
    const a = edit.out(g.a);
    if (g.speed === Infinity) ev(4, a, a + 1.8, tag(`${g.label || 'cut: waiting'} (${Math.round((g.b - g.a) / 1000)} s)`));
    else ev(4, a, edit.out(g.b), tag(`sped up ${g.speed}×`));
  }
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Base,Segoe UI,40,&H00121C2A,&H00121C2A,&H00121C2A,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,${COL.x},${COL.r},40,1
Style: Label,Segoe UI,40,&H00121C2A,&H00121C2A,&H00121C2A,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,${COL.x},${COL.r},112,1
Style: Narr,Segoe UI,31,&H0036465C,&H0036465C,&H0036465C,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,${COL.x},${COL.r},268,1
Style: Note,Segoe UI,25,&H0036465C,&H0036465C,&H0036465C,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,${COL.x},${COL.r},96,1
Style: Disc,Segoe UI,20,&H0036465C,&H0036465C,&H0036465C,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,${COL.x},${COL.r},30,1
Style: Cap,Segoe UI,37,&H00121C2A,&H00121C2A,&H00121C2A,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,${DESK.x + 22},${1920 - DESK.x - DESK.w},${BAND_Y},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join('\n')}
`;
  fs.writeFileSync(path.join(WORK, 'demo.ass'), '\ufeff' + ass);

  // SRT: the voice-over and the meaning of every caption, in time order.
  const srt = [];
  for (const v of VO) srt.push({ a: v.T, b: v.T + v.dur, text: v.text });
  for (const it of [...items, ...taps]) {
    const { who, en, ta } = it.c;
    const tagTxt = (who.charAt(0) + who.slice(1).toLowerCase()).replace(/english/g, 'English');
    srt.push({ a: it.T0, b: it.T1, text: `[${tagTxt}] ${en}${ta ? ` (${ta})` : ''}` });
  }
  srt.push({ a: 0, b: Math.min(4, TITLE), text: "Vernacura voice: Tamil speech practice at home, in the parent's own voice. Team: Ebin A, Akash Roshan S, Jeswin A H." });
  srt.push({ a: TITLE, b: TITLE + 5, text: `[Note] ${DISCLAIMER}` });
  srt.push({ a: total - END, b: total - END + 3, text: 'Open source · docker compose up · no API keys · github.com/arulebin/vernacura-voice · live: vernacura-voice.onrender.com' });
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
  const gain = { phrase: 1.0, model: 1.0, cue: 1.0, review: 1.0, reply: 1.0, beep: 0.5, mic: 1.0, vo: 1.05 };
  const add = (file, startT, { offset = 0, len, rate = 1, g = 1, fade = false }) => {
    const i = inputs.length / 2;
    inputs.push('-i', file);
    let f = `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono,atrim=start=${offset.toFixed(3)}${len ? `:duration=${len.toFixed(3)}` : ''},asetpts=PTS-STARTPTS`;
    if (Math.abs(rate - 1) > 0.001) f += `,atempo=${rate.toFixed(4)}`;
    if (fade && len) f += `,afade=t=out:st=${Math.max(0, len / rate - 0.15).toFixed(3)}:d=0.15`;
    f += `,volume=${g},adelay=${Math.round(startT * 1000)}:all=1[s${i}]`;
    parts.push(f);
  };
  for (const s of sounds) {
    const T0 = edit.out(s.t0);
    const T1 = edit.out(s.t1);
    if (edit.speedAt(s.t0) !== 1) throw new Error('sound inside a speed-up');
    if (Math.abs(T1 - T0 - (s.t1 - s.t0) / 1000) > 0.05) console.warn(`sound spans a hold: ${path.basename(s.file)} at ${T0.toFixed(1)}s`);
    const len = ((s.t1 - s.t0) / 1000) * s.rate;
    add(s.file, T0, { offset: s.offset, len: s.src === 'mic' && !s.fade ? undefined : len, rate: s.rate, g: gain[s.kind] ?? 1, fade: s.fade });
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

// ---------- thumbnail ----------

async function makeThumbnail() {
  // The milk word with its 3 stars: a settled frame just before the parent's Next.
  const t = hasMark('tap-next') ? markT('tap-next') - 300 : markT('home-ready');
  const f = [...frames].reverse().find((x) => x.t <= t) || frames[0];
  const img = fs.readFileSync(path.join(CAP, 'frames', f.f)).toString('base64');
  const s = 0.835; // the phone frame (x 812..1278 of the capture) fills the right half
  const html = `<!doctype html><meta charset="utf-8"><style>${CSS}
    body{width:1280px;height:720px}
    .shot{position:absolute;left:660px;top:0;width:${Math.round(470 * s) + 60}px;height:720px;overflow:hidden;
      -webkit-mask-image:linear-gradient(90deg,transparent,#000 36px,#000 calc(100% - 36px),transparent)}
    .shot img{position:absolute;left:-${Math.round(790 * s)}px;top:-${Math.round(14 * s)}px;width:${Math.round(1440 * s)}px;height:${Math.round(900 * s)}px}
    .t{position:absolute;left:64px;top:120px;width:580px}
    .k{font-size:24px;letter-spacing:3px;text-transform:uppercase;color:#a83a15;font-weight:600}
    h1{font-size:84px;line-height:1;font-weight:700;letter-spacing:-1.5px;margin:18px 0 24px}
    p{font-size:40px;line-height:1.18;font-weight:600;color:#2a1c12}
    .ta{display:block;margin-top:18px;font-size:30px;font-weight:600;color:#5c4636}
    </style><div class="shot"><img src="data:image/jpeg;base64,${img}"></div>
    <div class="t"><div class="k">Tamil speech practice</div><h1>Vernacura voice</h1>
    <p>Practice at home, scored against the parent's own voice<span class="ta">பெற்றோரின் சொந்தக் குரலில்</span></p></div>`;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, 'thumbnail.jpg'), type: 'jpeg', quality: 92 });
  await browser.close();
  console.log(`thumbnail from frame ${f.f}`);
}

// ---------- main ----------

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  if (process.argv.includes('--thumb')) return makeThumbnail(); // the thumbnail only
  makeVoiceOver();
  const sounds = buildSounds();
  const { edit, appEnd } = plan(sounds);
  const total = appEnd + END;
  console.log(`title ${TITLE.toFixed(1)} s, app footage ${(appEnd - TITLE).toFixed(1)} s, total ${total.toFixed(1)} s, holds ${edit.holds.map((h) => `${h.why}:${h.dur.toFixed(1)}`).join(' ')}`);
  console.log(`speed-ups ${edit.speeds.map((g) => `${((g.b - g.a) / 1000).toFixed(1)}s@${g.speed}x`).join(' ')}`);
  if (total > MAX_TOTAL) console.warn(`TOO LONG: ${total.toFixed(1)} s > ${MAX_TOTAL} s`);
  for (const v of VO) if (v.at.end != null) v.T = appEnd + v.at.end;
  const { shotStarts } = buildCaptions(sounds, edit, appEnd, total);
  fs.writeFileSync(
    path.join(WORK, 'plan.json'),
    JSON.stringify({ title: TITLE, total, appEnd, shots: SHOTS.map((s, i) => [s.label, shotStarts[i]]), vo: VO.map((v) => [v.id, v.T, v.dur]), holds: edit.holds, speeds: edit.speeds.map((g) => ({ ...g, speed: g.speed === Infinity ? 'cut' : g.speed })) }, null, 1),
  );
  if (process.argv.includes('--plan')) return;
  await renderAssets();
  buildPhoneList(edit, appEnd);
  const mix = buildAudio(sounds, edit, total);

  const outFile = path.join(OUT, DRAFT ? 'vernacura-demo-draft.mp4' : 'vernacura-demo.mp4');
  const fc = [
    `[1:v]settb=AVTB,setpts=PTS-STARTPTS+${TITLE}/TB,scale=${DESK.w}:${DESK.h}:flags=lanczos,format=rgba[ph]`,
    `[2:v]format=gray,setpts=PTS-STARTPTS+${TITLE}/TB[mk]`,
    `[ph][mk]alphamerge[phm]`,
    `[0:v][phm]overlay=${DESK.x}:${DESK.y}:eof_action=pass:shortest=0[v1]`,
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
      '-loop', '1', '-framerate', String(FPS), '-t', TITLE.toFixed(3), '-i', 'title.png',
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
  if (!DRAFT) await makeThumbnail();
}

main().catch((e) => {
  console.error(e.stderr ? String(e.stderr) : e);
  process.exit(1);
});

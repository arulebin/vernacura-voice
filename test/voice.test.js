// Module B tests: pure parts only (wav, command matching, phrases + their clips).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav, decodeWav, toBase64, fromBase64 } from '../src/audio/wav.js';
import { matchCommand, LEXICON, normalise } from '../src/voice/commands.js';
import { PHRASES } from '../src/data/phrases.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function sine(n, rate = 16000, hz = 440, amp = 0.8) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

test('WAV round-trip stays within one 16-bit step', () => {
  const pcm = sine(16000);
  pcm[10] = 1;
  pcm[11] = -1;
  pcm[12] = 0.99999;
  pcm[13] = -0.5;
  const { pcm: back, rate } = decodeWav(encodeWav(pcm, 16000));
  assert.equal(rate, 16000);
  assert.equal(back.length, pcm.length);
  let worst = 0;
  for (let i = 0; i < pcm.length; i++) worst = Math.max(worst, Math.abs(back[i] - pcm[i]));
  assert.ok(worst <= 1 / 32768 + 1e-9, `max error ${worst}`);
});

test('WAV encode clamps out-of-range samples and NaN', () => {
  const { pcm } = decodeWav(encodeWav(Float32Array.from([2, -2, NaN]), 8000));
  assert.ok(pcm[0] > 0.9999 && pcm[0] <= 1);
  assert.equal(pcm[1], -1);
  assert.equal(pcm[2], 0);
});

test('WAV header fields are a valid 16-bit mono RIFF', () => {
  const bytes = encodeWav(new Float32Array(100), 22050);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes.length, 44 + 200);
  assert.equal(tag(0), 'RIFF');
  assert.equal(v.getUint32(4, true), bytes.length - 8);
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(v.getUint32(16, true), 16);
  assert.equal(v.getUint16(20, true), 1); // PCM
  assert.equal(v.getUint16(22, true), 1); // mono
  assert.equal(v.getUint32(24, true), 22050);
  assert.equal(v.getUint32(28, true), 44100); // byte rate
  assert.equal(v.getUint16(32, true), 2); // block align
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(tag(36), 'data');
  assert.equal(v.getUint32(40, true), 200);
});

function floatStereoWav(left, right, rate) {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 8 + 10);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, buf.byteLength - 8, true);
  w(8, 'WAVE');
  w(12, 'LIST'); // an extra chunk before fmt must be skipped
  v.setUint32(16, 2, true);
  w(22, 'fmt ');
  v.setUint32(26, 16, true);
  v.setUint16(30, 3, true); // IEEE float
  v.setUint16(32, 2, true);
  v.setUint32(34, rate, true);
  v.setUint32(38, rate * 8, true);
  v.setUint16(42, 8, true);
  v.setUint16(44, 32, true);
  w(46, 'data');
  v.setUint32(50, n * 8, true);
  for (let i = 0; i < n; i++) {
    v.setFloat32(54 + i * 8, left[i], true);
    v.setFloat32(58 + i * 8, right[i], true);
  }
  return buf; // ArrayBuffer input on purpose
}

test('decodeWav reads 32-bit float stereo and mixes to mono', () => {
  const left = Float32Array.from([0.5, -0.25, 1, 0]);
  const right = Float32Array.from([0.1, -0.75, 0, 0.3]);
  const { pcm, rate } = decodeWav(floatStereoWav(left, right, 44100));
  assert.equal(rate, 44100);
  assert.equal(pcm.length, 4);
  for (let i = 0; i < 4; i++) assert.ok(Math.abs(pcm[i] - (left[i] + right[i]) / 2) < 1e-6);
});

test('decodeWav rejects non-WAV input', () => {
  assert.throws(() => decodeWav(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])));
});

test('base64 round-trips bytes (and accepts data: URLs)', () => {
  const bytes = encodeWav(sine(5000, 16000, 300, 0.5));
  const b64 = toBase64(bytes);
  assert.match(b64, /^[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(fromBase64(b64), bytes);
  assert.deepEqual(fromBase64(`data:audio/wav;base64,${b64}`), bytes);
  assert.equal(toBase64(new Uint8Array([104, 105])), 'aGk=');
  assert.deepEqual(fromBase64(''), new Uint8Array(0));
});

test('base64 works without Buffer (browser path)', () => {
  const saved = globalThis.Buffer;
  try {
    globalThis.Buffer = undefined;
    const bytes = new Uint8Array(100000).map((_, i) => (i * 7) & 255);
    const b64 = toBase64(bytes);
    assert.equal(b64, saved.from(bytes).toString('base64'));
    assert.deepEqual(fromBase64(b64), bytes);
  } finally {
    globalThis.Buffer = saved;
  }
});

const ALL = Object.keys(LEXICON);
const SESSION = ['next', 'again', 'correct', 'pause'];

test('matchCommand: Tamil script', () => {
  assert.equal(matchCommand('அடுத்தது', SESSION), 'next');
  assert.equal(matchCommand('அடுத்த', SESSION), 'next');
  assert.equal(matchCommand('மறுபடியும்', SESSION), 'again');
  assert.equal(matchCommand('இன்னொரு தடவை', SESSION), 'again');
  assert.equal(matchCommand('போதும்', SESSION), 'pause');
  assert.equal(matchCommand('சரி', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('ஆமாம்', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('வேணாம்', ['yes', 'no']), 'no');
  assert.equal(matchCommand('இல்லை', ['yes', 'no']), 'no');
  assert.equal(matchCommand('ஆரம்பிக்கலாம்', ['start']), 'start');
});

test('matchCommand: Tamil-script English from the ta-IN recogniser', () => {
  assert.equal(matchCommand('நெக்ஸ்ட்', SESSION), 'next');
  assert.equal(matchCommand('அகெய்ன்', SESSION), 'again');
  assert.equal(matchCommand('கரெக்ட்', SESSION), 'correct');
  assert.equal(matchCommand('ஸ்டார்', SESSION), null); // praise, not an override
  assert.equal(matchCommand('ஸ்டாப்', SESSION), 'pause');
  assert.equal(matchCommand('ஓகே', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('நோ', ['yes', 'no']), 'no');
  assert.equal(matchCommand('ஸ்டார்ட்', ALL), 'start');
});

test('matchCommand: English, case and punctuation', () => {
  assert.equal(matchCommand('Next', SESSION), 'next');
  assert.equal(matchCommand('  NEXT!! ', SESSION), 'next');
  assert.equal(matchCommand('again?', SESSION), 'again');
  assert.equal(matchCommand('Correct.', SESSION), 'correct');
  assert.equal(matchCommand('ok', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('Okay!', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('start', ALL), 'start'); // not "star"
  assert.equal(matchCommand('அடுத்தது.', SESSION), 'next');
  assert.equal(matchCommand('சரி​!', ['yes']), 'yes'); // zero-width space stripped
  assert.equal(matchCommand('next please', SESSION), 'next');
});

test('matchCommand: whole-word rules for English', () => {
  assert.equal(matchCommand('nothing', ['no']), null);
  assert.equal(matchCommand('stopped', SESSION), null);
  assert.equal(matchCommand('nextdoor', SESSION), null);
});

test('matchCommand: long sentences rejected', () => {
  assert.equal(matchCommand('அவன் அடுத்தது என்ன சொன்னான்', SESSION), null);
  assert.equal(matchCommand('go to the next one', SESSION), null);
});

test('matchCommand: ambiguous and empty input rejected', () => {
  assert.equal(matchCommand('next again', SESSION), null);
  assert.equal(matchCommand('சரி வேண்டாம்', ['yes', 'no']), null);
  assert.equal(matchCommand('', SESSION), null);
  assert.equal(matchCommand(undefined, SESSION), null);
  assert.equal(matchCommand('...', SESSION), null);
  assert.equal(matchCommand('வாழைப்பழம்', SESSION), null);
});

test('matchCommand: only allowed commands count', () => {
  assert.equal(matchCommand('சரி', SESSION), null); // சரி is yes/no only, never a session command
  assert.equal(matchCommand('next', ['yes', 'no']), null);
  assert.equal(matchCommand('next', []), null);
  // With only one of two spoken commands allowed, the other is ignored.
  assert.equal(matchCommand('next again', ['again']), 'again');
});

test('LEXICON has every command, normalised entries unchanged', () => {
  for (const c of ['next', 'again', 'correct', 'pause', 'yes', 'no', 'start']) {
    assert.ok(Array.isArray(LEXICON[c]) && LEXICON[c].length > 0, c);
    for (const p of LEXICON[c]) assert.equal(normalise(p), p, `${c}: ${p}`);
  }
});

const SPEC_PHRASES = {
  ask_ok: 'சரியா இருக்கா?',
  say_now: 'இப்போ சொல்லுங்க',
  say_again: 'இன்னொரு தடவ சொல்லுங்க',
  rules: 'டிவியை அணைச்சிடுங்க. குழந்தை சொல்லும்போது அமைதியா இருங்க.',
  start: 'ஆரம்பிக்கலாம்!',
  great: 'சூப்பர்! நல்லா சொல்லிட்ட!',
  better: 'முன்னவிட நல்லா சொன்ன! இன்னொரு தடவ சொல்லு',
  good: 'நல்லா சொன்ன! இன்னொரு தடவ சொல்லு',
  listen: 'கேளு',
  tried: 'நல்லா ட்ரை பண்ண!',
  okay: 'பரவாயில்ல',
  okay_next: 'பரவாயில்ல, அடுத்தது பாக்கலாம்',
  noisy: 'சத்தம் அதிகமா இருக்கு, டிவி சத்தம் குறைக்கலாமா?',
  child_speak: 'குட்டி சொல்லட்டும்',
  didnt_get: 'புரியல, திரும்ப சொல்லுங்க',
  how_today: 'இன்னைக்கு எப்படி இருந்தது? சொல்லுங்க',
  send_ask: 'தெரபிஸ்டுக்கு அனுப்பட்டுமா?',
  sent: 'அனுப்பிட்டேன்',
  done_session: 'இன்னைக்கு பயிற்சி முடிஞ்சது!',
  paused: 'கொஞ்சம் நிறுத்தியிருக்கேன்',
  new_reply: 'தெரபிஸ்ட் பதில் அனுப்பியிருக்காங்க',
  welcome:
    'வணக்கம்! வீட்டுலயே உங்க குரல்ல குழந்தையோட வார்த்தைகள பயிற்சி பண்ணலாம். குழந்தை சொல்றத இந்த போனே சரிபார்க்கும். நீங்க சொல்ற செய்திய தெரபிஸ்ட் கேப்பாங்க.',
  ask_name: 'குழந்தையோட பேர் என்ன? சொல்லுங்க.',
  consent:
    'நீங்களும் குழந்தையும் சொல்ற வார்த்தைகள இந்த ஆப் பதிவு பண்ணும். நீங்க சரின்னு சொன்னா மட்டும் தான் தெரபிஸ்டுக்கு அனுப்பும். அதுவரைக்கும் எல்லாம் இந்த போன்லயே இருக்கும். செட்டிங்ஸ்ல எப்ப வேணும்னாலும் எல்லாத்தையும் அழிக்கலாம். சரியா?',
  consent_thanks: 'நன்றி! இப்போ ஆரம்பிக்கலாம்.',
};

test('every SPEC phrase is present with exact Tamil and an English gloss', () => {
  for (const [id, ta] of Object.entries(SPEC_PHRASES)) {
    assert.ok(PHRASES[id], `missing ${id}`);
    assert.equal(PHRASES[id].ta, ta, id);
    assert.ok(typeof PHRASES[id].en === 'string' && PHRASES[id].en.trim(), `${id} en`);
  }
  // The intake screening's lines (intake_*) are not in SPEC.md; test/intake.test.js covers them.
  const spoken = Object.keys(PHRASES).filter((id) => !id.startsWith('intake_'));
  assert.deepEqual(spoken.sort(), Object.keys(SPEC_PHRASES).sort());
});

test('every phrase has a non-empty mp3 in public/audio', () => {
  for (const id of Object.keys(PHRASES)) {
    const file = join(root, 'public', 'audio', `${id}.mp3`);
    assert.ok(existsSync(file), `missing ${file}`);
    const size = statSync(file).size;
    assert.ok(size > 1000 && size < 200000, `${id}.mp3 is ${size} bytes`);
  }
});

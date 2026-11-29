// Server API tests (module C). Runs the real Express app on an ephemeral port with temp dirs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp, rateLimiter } from '../server/index.js';

const PIN = '4321';
const FAMILY = '123456';
const OTHER_FAMILY = '654321';

let tmp, server, base;

// Minimal valid 16-bit mono 16 kHz WAV with the given samples.
function makeWav(samples = [0, 1000, -1000, 0]) {
  const dataLen = samples.length * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataLen, 40);
  samples.forEach((s, i) => buf.writeInt16LE(s, 44 + i * 2));
  return buf;
}

const NOTE = makeWav([1, 2, 3, 4, 5]);
const CLIP = makeWav([9, 8, 7]);
const REPLY = makeWav([42, -42]);

const api = (p, opts = {}) => {
  const headers = { ...(opts.headers || {}) };
  let body = opts.body;
  if (body !== undefined && typeof body !== 'string') {
    body = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  return fetch(base + p, { ...opts, headers, body });
};
const withPin = (pin = PIN) => ({ 'x-therapist-pin': pin });

const sessionBody = (over = {}) => ({
  family: FAMILY,
  startedAt: '2026-11-29T10:00:00.000Z',
  endedAt: '2026-11-29T10:06:00.000Z',
  results: [
    { wordId: 'amma', label: 'அம்மா', emoji: '👩', tries: 2, scores: [55, 80], best: 80, override: false },
    { wordId: 'paal', label: 'பால்', emoji: '🥛', tries: 1, scores: [100], best: 100, override: true },
  ],
  transcript: 'இன்னைக்கு நல்லா இருந்தது',
  noteWav: NOTE.toString('base64'),
  bestClips: { amma: CLIP.toString('base64') },
  ...over,
});

let sessionId;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'vernacura-server-'));
  const dataDir = path.join(tmp, 'data');
  const distDir = path.join(tmp, 'dist');
  await fs.mkdir(distDir, { recursive: true });
  await fs.writeFile(path.join(distDir, 'index.html'), '<!doctype html><title>spa-shell</title>');
  const app = createApp({ dataDir, pin: PIN, distDir, logRequests: false });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(tmp, { recursive: true, force: true });
});

test('health', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
});

test('create session with note and clip', async () => {
  const res = await api('/api/sessions', { method: 'POST', body: sessionBody() });
  assert.equal(res.status, 200);
  const { id } = await res.json();
  assert.match(id, /^[0-9a-f-]{36}$/);
  sessionId = id;
});

test('create session without audio', async () => {
  const res = await api('/api/sessions', {
    method: 'POST',
    body: sessionBody({ family: OTHER_FAMILY, noteWav: undefined, bestClips: undefined, results: [] }),
  });
  assert.equal(res.status, 200);
});

test('validation: bad family', async () => {
  for (const family of ['12345', '1234567', 'abcdef', 123456, '12345a']) {
    const res = await api('/api/sessions', { method: 'POST', body: sessionBody({ family }) });
    assert.equal(res.status, 400, `family ${family}`);
    assert.ok((await res.json()).error);
  }
});

test('validation: results must be an array of at most 50', async () => {
  let res = await api('/api/sessions', { method: 'POST', body: sessionBody({ results: 'nope' }) });
  assert.equal(res.status, 400);
  const many = Array.from({ length: 51 }, (_, i) => ({ wordId: `w${i}`, scores: [] }));
  res = await api('/api/sessions', { method: 'POST', body: sessionBody({ results: many }) });
  assert.equal(res.status, 400);
});

test('validation: bad wav', async () => {
  const notWav = Buffer.from('hello world, not a wav file').toString('base64');
  let res = await api('/api/sessions', { method: 'POST', body: sessionBody({ noteWav: notWav }) });
  assert.equal(res.status, 400);
  res = await api('/api/sessions', { method: 'POST', body: sessionBody({ noteWav: '%%%not-base64%%%' }) });
  assert.equal(res.status, 400);
  res = await api('/api/sessions', { method: 'POST', body: sessionBody({ bestClips: { amma: notWav } }) });
  assert.equal(res.status, 400);
});

test('validation: traversal wordId in bestClips', async () => {
  for (const key of ['../../evil', 'a/b', 'AMMA', '', 'x'.repeat(41)]) {
    const res = await api('/api/sessions', {
      method: 'POST',
      body: sessionBody({ bestClips: { [key]: CLIP.toString('base64') } }),
    });
    assert.equal(res.status, 400, `key ${JSON.stringify(key)}`);
  }
});

test('validation: invalid JSON body → 400 JSON', async () => {
  const res = await fetch(base + '/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'invalid JSON');
  assert.ok(!JSON.stringify(body).includes('at '), 'no stack trace');
});

test('list sessions requires PIN', async () => {
  let res = await api('/api/sessions');
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'pin' });
  res = await api('/api/sessions', { headers: withPin('0000') });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'pin' });
  res = await api('/api/sessions', { headers: withPin() });
  assert.equal(res.status, 200);
});

test('list sessions: newest first, no blobs', async () => {
  const res = await api('/api/sessions', { headers: withPin() });
  const list = await res.json();
  assert.equal(list.length, 2);
  assert.equal(list[0].family, OTHER_FAMILY, 'newest first');
  const s = list.find((x) => x.id === sessionId);
  assert.equal(s.family, FAMILY);
  assert.equal(s.hasNote, true);
  assert.deepEqual(s.clips, ['amma']);
  assert.equal(s.transcript, 'இன்னைக்கு நல்லா இருந்தது');
  assert.equal(s.results.length, 2);
  assert.deepEqual(s.results[0].scores, [55, 80]);
  assert.equal(s.results[1].override, true);
  assert.equal(s.reply, undefined);
  const text = JSON.stringify(list);
  assert.ok(!('noteWav' in s) && !('bestClips' in s));
  assert.ok(!text.includes(NOTE.toString('base64')) && !text.includes(CLIP.toString('base64')));
});

test('note and clip download', async () => {
  let res = await api(`/api/sessions/${sessionId}/note.wav`);
  assert.equal(res.status, 401);

  res = await api(`/api/sessions/${sessionId}/note.wav`, { headers: withPin() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), NOTE);

  res = await api(`/api/sessions/${sessionId}/clips/amma.wav`, { headers: withPin() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), CLIP);

  res = await api(`/api/sessions/${sessionId}/clips/paal.wav`, { headers: withPin() });
  assert.equal(res.status, 404);
  res = await api(`/api/sessions/${sessionId}/clips/..%2F..%2Fx.wav`, { headers: withPin() });
  assert.equal(res.status, 400);
  res = await api(`/api/sessions/not-a-uuid/note.wav`, { headers: withPin() });
  assert.equal(res.status, 400);
  res = await api(`/api/sessions/00000000-0000-4000-8000-000000000000/note.wav`, { headers: withPin() });
  assert.equal(res.status, 404);
});

test('reply upload', async () => {
  let res = await api(`/api/sessions/${sessionId}/reply`, { method: 'POST', body: { wav: REPLY.toString('base64') } });
  assert.equal(res.status, 401);
  res = await api(`/api/sessions/${sessionId}/reply`, {
    method: 'POST', headers: withPin(), body: { wav: 'bm90IGEgd2F2' },
  });
  assert.equal(res.status, 400);
  res = await api(`/api/sessions/00000000-0000-4000-8000-000000000000/reply`, {
    method: 'POST', headers: withPin(), body: { wav: REPLY.toString('base64') },
  });
  assert.equal(res.status, 404);
  res = await api(`/api/sessions/${sessionId}/reply`, {
    method: 'POST', headers: withPin(), body: { wav: REPLY.toString('base64') },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });

  const list = await (await api('/api/sessions', { headers: withPin() })).json();
  const s = list.find((x) => x.id === sessionId);
  assert.equal(s.reply.heard, false);
  assert.ok(s.reply.createdAt);
});

test('replies listing per family', async () => {
  let res = await api(`/api/replies?family=${FAMILY}`);
  assert.equal(res.status, 200);
  const list = await res.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].sessionId, sessionId);
  assert.equal(list[0].heard, false);
  assert.ok(list[0].createdAt);

  res = await api(`/api/replies?family=${OTHER_FAMILY}`);
  assert.deepEqual(await res.json(), []);

  res = await api('/api/replies?family=12');
  assert.equal(res.status, 400);
  res = await api('/api/replies');
  assert.equal(res.status, 400);
});

test('reply wav: right family gets bytes, wrong family 404', async () => {
  let res = await api(`/api/replies/${sessionId}.wav?family=${FAMILY}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), REPLY);

  res = await api(`/api/replies/${sessionId}.wav?family=${OTHER_FAMILY}`);
  assert.equal(res.status, 404);
});

test('mark heard', async () => {
  let res = await api(`/api/replies/${sessionId}/heard?family=${OTHER_FAMILY}`, { method: 'POST' });
  assert.equal(res.status, 404);
  res = await api(`/api/replies/${sessionId}/heard?family=${FAMILY}`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const list = await (await api(`/api/replies?family=${FAMILY}`)).json();
  assert.equal(list[0].heard, true);
});

test('SPA fallback serves index.html', async () => {
  for (const p of ['/', '/practice', '/therapist/abc']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /spa-shell/);
  }
  const missingAsset = await fetch(base + '/assets/missing.js');
  assert.equal(missingAsset.status, 404);
});

test('unknown /api route → 404 JSON', async () => {
  let res = await api('/api/nope');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await res.json(), { error: 'not found' });
  res = await api('/api/sessions/x/y/z', { method: 'DELETE' });
  assert.equal(res.status, 404);
});

test('missing dist/index.html shows a build hint', async () => {
  const app = createApp({
    dataDir: path.join(tmp, 'data2'), pin: PIN, distDir: path.join(tmp, 'no-dist'), logRequests: false,
  });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/practice`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /npm run build/);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});


test('rateLimiter blocks after max hits within the window and resets after it', () => {
  let t = 0;
  const rl = rateLimiter({ max: 3, windowMs: 1000, now: () => t });
  for (let i = 0; i < 3; i++) {
    assert.equal(rl.blocked('a'), 0);
    rl.hit('a');
  }
  assert.ok(rl.blocked('a') > 0, 'blocked after 3 hits');
  assert.equal(rl.blocked('b'), 0, 'other clients unaffected');
  t = 1000;
  assert.equal(rl.blocked('a'), 0, 'window reset');
});

test('wrong PINs are locked out with 429 after 10 tries', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-pin-'));
  const app = createApp({ dataDir: dir, pin: '4321', distDir: dir, logRequests: false });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${base}/api/sessions`, { headers: { 'x-therapist-pin': '0000' } });
      assert.equal(r.status, 401);
    }
    const locked = await fetch(`${base}/api/sessions`, { headers: { 'x-therapist-pin': '4321' } });
    assert.equal(locked.status, 429, 'even the right PIN waits once locked out');
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

// ---------- therapist word list per family ----------

const putWords = (family, words, pin = PIN) =>
  api(`/api/families/${family}/words`, { method: 'PUT', headers: pin == null ? {} : withPin(pin), body: { words } });

test('word list: unset family reads as an empty list without a PIN', async () => {
  const res = await api(`/api/families/${FAMILY}/words`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.deepEqual(body.words, []);
});

test('word list: PUT requires the therapist PIN', async () => {
  let res = await putWords(FAMILY, ['amma'], null);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'pin' });
  res = await putWords(FAMILY, ['amma'], '0000');
  assert.equal(res.status, 401);
  const after = await (await api(`/api/families/${FAMILY}/words`)).json();
  assert.deepEqual(after.words, [], 'nothing saved without the PIN');
});

test('word list: validation of family code and ids', async () => {
  for (const family of ['12345', '1234567', 'abcdef', '..%2F..', '12345a']) {
    let res = await api(`/api/families/${family}/words`);
    assert.equal(res.status, 400, `GET family ${family}`);
    res = await putWords(family, ['amma']);
    assert.equal(res.status, 400, `PUT family ${family}`);
  }
  for (const words of [['../evil'], ['AMMA'], [''], ['x'.repeat(41)], [42], [null], ['a b']]) {
    const res = await putWords(FAMILY, words);
    assert.equal(res.status, 400, `words ${JSON.stringify(words)}`);
    assert.ok((await res.json()).error);
  }
  let res = await api(`/api/families/${FAMILY}/words`, { method: 'PUT', headers: withPin(), body: { words: 'amma' } });
  assert.equal(res.status, 400);
  res = await api(`/api/families/${FAMILY}/words`, { method: 'PUT', headers: withPin(), body: ['amma'] });
  assert.equal(res.status, 400);
  res = await putWords(FAMILY, Array.from({ length: 81 }, (_, i) => `w${i}`));
  assert.equal(res.status, 400, 'more than 80 ids');
  res = await putWords(FAMILY, Array.from({ length: 80 }, (_, i) => `w${i}`));
  assert.equal(res.status, 200, 'exactly 80 ids is fine');
});

test('word list: round trip, de-duplicated, replaced on save', async () => {
  let res = await putWords(FAMILY, ['paal', 'amma', 'paal', 'kaar_2']);
  assert.equal(res.status, 200);
  const saved = await res.json();
  assert.deepEqual(saved.words, ['paal', 'amma', 'kaar_2']);
  assert.ok(saved.updatedAt);

  res = await api(`/api/families/${FAMILY}/words`);
  const read = await res.json();
  assert.deepEqual(read.words, ['paal', 'amma', 'kaar_2']);
  assert.equal(read.updatedAt, saved.updatedAt);

  await putWords(FAMILY, ['meen']);
  assert.deepEqual((await (await api(`/api/families/${FAMILY}/words`)).json()).words, ['meen']);
  await putWords(FAMILY, []);
  assert.deepEqual((await (await api(`/api/families/${FAMILY}/words`)).json()).words, [], 'clearing works');
  await putWords(FAMILY, ['amma', 'appa']);
});

test('word list: families are isolated, and the file lives under families/', async () => {
  await putWords(OTHER_FAMILY, ['poo']);
  assert.deepEqual((await (await api(`/api/families/${FAMILY}/words`)).json()).words, ['amma', 'appa']);
  assert.deepEqual((await (await api(`/api/families/${OTHER_FAMILY}/words`)).json()).words, ['poo']);
  assert.deepEqual((await (await api('/api/families/111111/words')).json()).words, []);
  const file = JSON.parse(await fs.readFile(path.join(tmp, 'data', 'families', `${FAMILY}.json`), 'utf8'));
  assert.deepEqual(file.words, ['amma', 'appa']);
});

test('word list: wrong PINs on PUT count toward the lockout', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-words-'));
  const app = createApp({ dataDir: dir, pin: '4321', distDir: dir, logRequests: false });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (pin) =>
    fetch(`${base}/api/families/${FAMILY}/words`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-therapist-pin': pin },
      body: JSON.stringify({ words: ['amma'] }),
    });
  try {
    for (let i = 0; i < 10; i++) assert.equal((await put('0000')).status, 401);
    const locked = await put('4321');
    assert.equal(locked.status, 429);
    const read = await fetch(`${base}/api/families/${FAMILY}/words`);
    assert.equal(read.status, 200, 'reads are not blocked by the PIN lockout');
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

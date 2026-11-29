// Server API tests (module C). Runs the real Express app on an ephemeral port with temp dirs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp, rateLimiter, parseWav } from '../server/index.js';
import { createStore } from '../server/store.js';

const PIN = '4321';
const FAMILY = '123456';
const OTHER_FAMILY = '654321';

// Each family's phone has its own token (128 random bits, base64url, as src/store/family.js makes).
const newToken = () => crypto.randomBytes(16).toString('base64url');
const TOKENS = { [FAMILY]: newToken(), [OTHER_FAMILY]: newToken() };
const tokenFor = (family) => (TOKENS[family] ??= newToken());
const withToken = (token) => ({ 'x-family-token': token });
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

let tmp, server, base;

// A WAV with the given header fields and `dataBytes` of audio (silence plus a small ramp).
function makeWav({ seconds = 0.25, rate = 16000, channels = 1, bits = 16, format = 1, seed = 1, dataBytes, extraChunk } = {}) {
  const blockAlign = (channels * bits) / 8;
  const len = dataBytes ?? Math.round(seconds * rate) * blockAlign;
  const extra = extraChunk ? 8 + extraChunk.length + (extraChunk.length & 1) : 0;
  const buf = Buffer.alloc(44 + extra + len);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + extra + len, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(format, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bits, 34);
  let off = 36;
  if (extraChunk) {
    buf.write('LIST', off, 'ascii');
    buf.writeUInt32LE(extraChunk.length, off + 4);
    extraChunk.copy(buf, off + 8);
    off += extra;
  }
  buf.write('data', off, 'ascii');
  buf.writeUInt32LE(len, off + 4);
  for (let i = 0; i + 1 < len; i += 2) buf.writeInt16LE(((i * seed) % 2000) - 1000, off + 8 + i);
  return buf;
}

const NOTE = makeWav({ seconds: 1, seed: 3 });
const CLIP = makeWav({ seconds: 0.5, seed: 5 });
const REPLY = makeWav({ seconds: 0.3, seed: 7 });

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

// Upload as the family's own phone (its token), unless another token (or null: none) is given.
const postSession = (body, token = tokenFor(body.family)) =>
  api('/api/sessions', { method: 'POST', headers: token == null ? {} : withToken(token), body });
// Parent-side reads as the family's phone.
const familyGet = (p, family = FAMILY, opts = {}) =>
  api(p, { ...opts, headers: { ...withToken(tokenFor(family)), ...(opts.headers || {}) } });

// A separate server for tests that need their own data or PIN state.
async function withServer(opts, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-srv-'));
  const app = createApp({ dataDir: path.join(dir, 'data'), pin: '4321', distDir: dir, logRequests: false, ...opts(dir) });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    await fn(`http://127.0.0.1:${srv.address().port}`, dir, app);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

let sessionId;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'vernacura-server-'));
  const dataDir = path.join(tmp, 'data');
  const distDir = path.join(tmp, 'dist');
  await fs.mkdir(distDir, { recursive: true });
  await fs.writeFile(path.join(distDir, 'index.html'), '<!doctype html><title>spa-shell</title>');
  // This server takes many uploads; the default upload cap is tested on its own below.
  const app = createApp({ dataDir, pin: PIN, distDir, logRequests: false, limits: { uploadsPerHour: 1000 } });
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
  assert.deepEqual(await res.json(), { ok: true, demoPin: false });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
});

test('health: demoPin is true only with the demo PIN 1234', async () => {
  await withServer(() => ({ pin: '1234' }), async (b) => {
    assert.deepEqual(await (await fetch(`${b}/api/health`)).json(), { ok: true, demoPin: true });
  });
  await withServer(() => ({ pin: '98765' }), async (b) => {
    assert.deepEqual(await (await fetch(`${b}/api/health`)).json(), { ok: true, demoPin: false });
  });
});

test('create session with note and clip', async () => {
  const res = await postSession(sessionBody());
  assert.equal(res.status, 200);
  const { id } = await res.json();
  assert.match(id, /^[0-9a-f-]{36}$/);
  sessionId = id;
});

test('create session without audio', async () => {
  const res = await postSession(sessionBody({ family: OTHER_FAMILY, noteWav: undefined, bestClips: undefined, results: [] }));
  assert.equal(res.status, 200);
});

test('validation: bad family', async () => {
  for (const family of ['12345', '1234567', 'abcdef', 123456, '12345a']) {
    const res = await postSession(sessionBody({ family }), TOKENS[FAMILY]);
    assert.equal(res.status, 400, `family ${family}`);
    assert.ok((await res.json()).error);
  }
});

test('validation: results must be an array of at most 50', async () => {
  let res = await postSession(sessionBody({ results: 'nope' }));
  assert.equal(res.status, 400);
  const many = Array.from({ length: 51 }, (_, i) => ({ wordId: `w${i}`, scores: [] }));
  res = await postSession(sessionBody({ results: many }));
  assert.equal(res.status, 400);
});

test('validation: bad wav', async () => {
  const notWav = Buffer.from('hello world, not a wav file').toString('base64');
  let res = await postSession(sessionBody({ noteWav: notWav }));
  assert.equal(res.status, 400);
  res = await postSession(sessionBody({ noteWav: '%%%not-base64%%%' }));
  assert.equal(res.status, 400);
  res = await postSession(sessionBody({ bestClips: { amma: notWav } }));
  assert.equal(res.status, 400);
});

test('validation: traversal wordId in bestClips', async () => {
  for (const key of ['../../evil', 'a/b', 'AMMA', '', 'x'.repeat(41)]) {
    const res = await postSession(sessionBody({ bestClips: { [key]: CLIP.toString('base64') } }));
    assert.equal(res.status, 400, `key ${JSON.stringify(key)}`);
  }
});

test('validation: invalid JSON body → 400 JSON', async () => {
  const res = await fetch(base + '/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...withToken(TOKENS[FAMILY]) },
    body: '{not json',
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'invalid JSON');
  assert.ok(!JSON.stringify(body).includes('at '), 'no stack trace');
});

test('validation: scores, best and tries', async () => {
  const result = (over) => ({ wordId: 'amma', label: 'அம்மா', tries: 1, scores: [50], best: 50, ...over });
  const rejected = [
    { scores: [1e308] },
    { scores: [-1] },
    { scores: [100.1] },
    { scores: [55.55] },
    { scores: ['80'] },
    { scores: [null] }, // what NaN and Infinity become in JSON
    { scores: [true] },
    { scores: 80 },
    { scores: Array.from({ length: 21 }, () => 50), tries: 20 },
    { best: 1e308 },
    { best: 101 },
    { best: '80' },
    { tries: 21 },
    { tries: -1 },
    { tries: 1.5 },
    { tries: '2' },
    { tries: 1e308 },
  ];
  for (const over of rejected) {
    const res = await postSession(sessionBody({ results: [result(over)] }));
    assert.equal(res.status, 400, JSON.stringify(over));
    assert.ok((await res.json()).error);
  }
  const accepted = [
    { scores: [0, 100, 55.5, 33.3], tries: 4, best: 100 },
    { scores: [], tries: 0, best: null },
    { scores: Array.from({ length: 20 }, () => 50), tries: 20 },
    { tries: undefined, best: undefined },
  ];
  for (const over of accepted) {
    const res = await postSession(sessionBody({ results: [result(over)], noteWav: undefined, bestClips: undefined }));
    assert.equal(res.status, 200, JSON.stringify(over));
  }
});

test('validation: label and transcript lengths', async () => {
  const withLabel = (label) => sessionBody({ results: [{ wordId: 'amma', label, scores: [50] }], noteWav: undefined, bestClips: undefined });
  assert.equal((await postSession(withLabel('அ'.repeat(61)))).status, 400, '61-char label');
  assert.equal((await postSession(withLabel(42))).status, 400, 'non-string label');
  assert.equal((await postSession(withLabel('அ'.repeat(60)))).status, 200, '60-char label');
  const withTranscript = (transcript) => sessionBody({ transcript, noteWav: undefined, bestClips: undefined });
  assert.equal((await postSession(withTranscript('x'.repeat(4001)))).status, 400, '4001-char transcript');
  assert.equal((await postSession(withTranscript('x'.repeat(4000)))).status, 200, '4000-char transcript');
});

test('validation: a header-only WAV (no audio) is rejected', async () => {
  const headerOnly = makeWav({ dataBytes: 0 });
  assert.equal(headerOnly.length, 44);
  let res = await postSession(sessionBody({ noteWav: headerOnly.toString('base64') }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /noteWav is shorter/);
  res = await postSession(sessionBody({ bestClips: { amma: headerOnly.toString('base64') } }));
  assert.equal(res.status, 400);
  // Just "RIFF....WAVE" with no chunks at all.
  res = await postSession(sessionBody({ noteWav: headerOnly.subarray(0, 12).toString('base64') }));
  assert.equal(res.status, 400);
});

test('validation: a WAV whose data chunk claims more bytes than it has is rejected', async () => {
  const wav = makeWav({ seconds: 0.5 });
  wav.writeUInt32LE(wav.length * 4, 40);
  const res = await postSession(sessionBody({ noteWav: wav.toString('base64') }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /truncated/);
});

test('parseWav: accepts real audio in the supported formats', () => {
  assert.equal(parseWav(makeWav({ seconds: 0.2 })).seconds, 0.2);
  assert.equal(parseWav(makeWav({ seconds: 70, rate: 8000, bits: 8 })).seconds, 70);
  assert.equal(parseWav(makeWav({ channels: 2 })).channels, 2);
  assert.equal(parseWav(makeWav({ format: 3, bits: 32 })).format, 3);
  assert.equal(parseWav(makeWav({ rate: 8000 })).sampleRate, 8000);
  assert.equal(parseWav(makeWav({ rate: 48000, bits: 24 })).sampleRate, 48000);
  const withList = makeWav({ seconds: 0.3, extraChunk: Buffer.from('INFOabc') }); // odd size, padded
  assert.ok(Math.abs(parseWav(withList).seconds - 0.3) < 1e-9, 'skips other chunks before data');
});

test('parseWav: rejects headers-only, too short/long and unsupported formats', () => {
  const rejects = (buf, re, why) => assert.throws(() => parseWav(buf, 'w'), (e) => e.status === 400 && re.test(e.message), why);
  rejects(makeWav({ dataBytes: 0 }), /shorter/, 'header only');
  rejects(makeWav({ seconds: 0.19 }), /shorter/, '0.19 s');
  rejects(makeWav({ seconds: 70.01, rate: 8000, bits: 8 }), /longer/, '70.01 s');
  rejects(makeWav({ format: 2 }), /PCM or IEEE float/, 'ADPCM');
  rejects(makeWav({ format: 0xfffe }), /PCM or IEEE float/, 'extensible');
  rejects(makeWav({ format: 3, bits: 16 }), /sample size/, '16-bit float');
  rejects(makeWav({ bits: 12, dataBytes: 8000 }), /sample size/, '12-bit PCM');
  rejects(makeWav({ channels: 3, bits: 16 }), /mono or stereo/, '3 channels');
  rejects(makeWav({ channels: 0, dataBytes: 8000 }), /mono or stereo/, '0 channels');
  rejects(makeWav({ rate: 7999 }), /8-48 kHz/, '7999 Hz');
  rejects(makeWav({ rate: 96000 }), /8-48 kHz/, '96 kHz');
  rejects(Buffer.from('RIFF\0\0\0\0WAVE'), /no fmt/, 'no chunks');
  rejects(Buffer.from('RIFF\0\0\0\0WAVX'), /not a WAV/, 'not WAVE');

  const noData = makeWav({ seconds: 0.25 });
  noData.write('junk', 36, 'ascii');
  rejects(noData, /no audio data/, 'no data chunk');

  const dataFirst = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEdata\x04\0\0\0\0\0\0\0', 'latin1'), makeWav().subarray(12)]);
  rejects(dataFirst, /before its fmt/, 'data before fmt');

  const badAlign = makeWav();
  badAlign.writeUInt16LE(3, 32);
  rejects(badAlign, /inconsistent/, 'block align');

  const shortFmt = makeWav();
  shortFmt.writeUInt32LE(8, 16);
  rejects(shortFmt, /fmt/, 'fmt chunk under 16 bytes');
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
  assert.equal(list.length, 8, 'two sessions plus six accepted by the validation tests');
  assert.equal(list[list.length - 2].family, OTHER_FAMILY, 'newest first');
  const s = list.find((x) => x.id === sessionId);
  assert.equal(s, list[list.length - 1], 'the first upload is last');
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
  assert.ok(!text.includes(TOKENS[FAMILY]) && !text.includes(sha256(TOKENS[FAMILY])), 'no token or hash');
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
  res = await api(`/api/sessions/${sessionId}/reply`, {
    method: 'POST', headers: withPin(), body: { wav: makeWav({ dataBytes: 0 }).toString('base64') },
  });
  assert.equal(res.status, 400, 'a header-only reply is rejected');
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
  let res = await familyGet(`/api/replies?family=${FAMILY}`);
  assert.equal(res.status, 200);
  const list = await res.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].sessionId, sessionId);
  assert.equal(list[0].heard, false);
  assert.ok(list[0].createdAt);

  res = await familyGet(`/api/replies?family=${OTHER_FAMILY}`, OTHER_FAMILY);
  assert.deepEqual(await res.json(), []);

  res = await familyGet('/api/replies?family=12');
  assert.equal(res.status, 400);
  res = await familyGet('/api/replies');
  assert.equal(res.status, 400);
});

test('replies need the family token', async () => {
  let res = await api(`/api/replies?family=${FAMILY}`);
  assert.equal(res.status, 401, 'no token');
  assert.deepEqual(await res.json(), { error: 'family-token' });
  res = await api(`/api/replies?family=${FAMILY}`, { headers: withToken('short') });
  assert.equal(res.status, 401, 'malformed token');
  res = await api(`/api/replies?family=${FAMILY}`, { headers: withToken(TOKENS[OTHER_FAMILY]) });
  assert.equal(res.status, 403, "another family's token");
  assert.deepEqual(await res.json(), { error: 'family-token' });
  res = await api(`/api/replies?family=${FAMILY}`, { headers: withToken(newToken()) });
  assert.equal(res.status, 403, 'a stranger with the code only');
  res = await api(`/api/replies?family=${FAMILY}&token=${TOKENS[FAMILY]}`);
  assert.equal(res.status, 401, 'the listing does not take the token from the query string');

  res = await api('/api/replies?family=222222', { headers: withToken(newToken()) });
  assert.equal(res.status, 200, 'a code no phone has claimed has no replies');
  assert.deepEqual(await res.json(), []);
});

test('reply wav: right family gets bytes, wrong family 404', async () => {
  let res = await familyGet(`/api/replies/${sessionId}.wav?family=${FAMILY}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), REPLY);

  res = await familyGet(`/api/replies/${sessionId}.wav?family=${OTHER_FAMILY}`, OTHER_FAMILY);
  assert.equal(res.status, 404);
});

test('reply wav: token in the header or the query string (for <audio>); wrong or missing is refused', async () => {
  let res = await api(`/api/replies/${sessionId}.wav?family=${FAMILY}&token=${TOKENS[FAMILY]}`);
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), REPLY);
  res = await api(`/api/replies/${sessionId}.wav?family=${FAMILY}`);
  assert.equal(res.status, 401);
  res = await api(`/api/replies/${sessionId}.wav?family=${FAMILY}&token=${newToken()}`);
  assert.equal(res.status, 403);
  res = await api(`/api/replies/${sessionId}.wav?family=${FAMILY}`, { headers: withToken(TOKENS[OTHER_FAMILY]) });
  assert.equal(res.status, 403);
});

test('mark heard', async () => {
  let res = await familyGet(`/api/replies/${sessionId}/heard?family=${OTHER_FAMILY}`, OTHER_FAMILY, { method: 'POST' });
  assert.equal(res.status, 404);
  res = await api(`/api/replies/${sessionId}/heard?family=${FAMILY}`, { method: 'POST' });
  assert.equal(res.status, 401, 'no token');
  res = await api(`/api/replies/${sessionId}/heard?family=${FAMILY}`, { method: 'POST', headers: withToken(newToken()) });
  assert.equal(res.status, 403, 'wrong token');
  res = await api(`/api/replies/${sessionId}/heard?family=${FAMILY}&token=${TOKENS[FAMILY]}`, { method: 'POST' });
  assert.equal(res.status, 401, 'only the audio GET takes the query-string token');
  let list = await (await familyGet(`/api/replies?family=${FAMILY}`)).json();
  assert.equal(list[0].heard, false, 'refused calls changed nothing');
  res = await familyGet(`/api/replies/${sessionId}/heard?family=${FAMILY}`, FAMILY, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  list = await (await familyGet(`/api/replies?family=${FAMILY}`)).json();
  assert.equal(list[0].heard, true);
});

// ---------- family token binding ----------

test('family token: an upload without a valid token is refused', async () => {
  for (const token of [null, '', 'short', 'x'.repeat(21), 'has spaces in it 1234567', 'a'.repeat(129)]) {
    const res = await postSession(sessionBody({ family: '333333' }), token);
    assert.equal(res.status, 401, `token ${JSON.stringify(token)}`);
    assert.deepEqual(await res.json(), { error: 'family-token' });
  }
  const res = await api('/api/families/333333/words');
  assert.deepEqual((await res.json()).words, []);
  await assert.rejects(fs.access(path.join(tmp, 'data', 'families', '333333.json')), 'a refused upload binds nothing');
});

test('family token: the first upload binds the code to sha256(token)', async () => {
  const file = JSON.parse(await fs.readFile(path.join(tmp, 'data', 'families', `${FAMILY}.json`), 'utf8'));
  assert.equal(file.tokenHash, sha256(TOKENS[FAMILY]));
  assert.ok(!JSON.stringify(file).includes(TOKENS[FAMILY]), 'the token itself is never stored');
});

test('family token: another token on a bound code gets 409 family-taken and stores nothing', async () => {
  const before = (await (await api('/api/sessions', { headers: withPin() })).json()).length;
  const res = await postSession(sessionBody(), newToken());
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'family-taken' });
  const res2 = await postSession(sessionBody({ family: FAMILY }), TOKENS[OTHER_FAMILY]);
  assert.equal(res2.status, 409);
  const after = (await (await api('/api/sessions', { headers: withPin() })).json()).length;
  assert.equal(after, before);
  const ok = await postSession(sessionBody({ noteWav: undefined, bestClips: undefined }));
  assert.equal(ok.status, 200, 'the owning phone still uploads');
});

test('family token: a 400 body is rejected before anything is bound', async () => {
  const res = await postSession(sessionBody({ family: '444444', results: 'nope' }), newToken());
  assert.equal(res.status, 400);
  await assert.rejects(fs.access(path.join(tmp, 'data', 'families', '444444.json')));
});

// ---------- delete a family's data (consent withdrawn) ----------

test('delete family: needs the family token', async () => {
  await withServer(() => ({}), async (b, dir) => {
    const post = (family, token) =>
      fetch(`${b}/api/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...withToken(token) },
        body: JSON.stringify(sessionBody({ family })),
      });
    const del = (family, headers = {}) => fetch(`${b}/api/families/${family}`, { method: 'DELETE', headers });
    const tA = newToken();
    const tB = newToken();
    assert.equal((await post(FAMILY, tA)).status, 200);
    assert.equal((await post(OTHER_FAMILY, tB)).status, 200);

    let res = await del(FAMILY);
    assert.equal(res.status, 401);
    res = await del(FAMILY, withToken(tB));
    assert.equal(res.status, 403);
    res = await del('12345', withToken(tA));
    assert.equal(res.status, 400);
    const sessions = await (await fetch(`${b}/api/sessions`, { headers: withPin() })).json();
    assert.equal(sessions.length, 2, 'refused deletes removed nothing');
  });
});

test('delete family: removes sessions, notes, clips, replies, word list and binding; others untouched', async () => {
  await withServer(() => ({}), async (b, dir) => {
    const data = path.join(dir, 'data');
    const post = (family, token) =>
      fetch(`${b}/api/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...withToken(token) },
        body: JSON.stringify(sessionBody({ family })),
      });
    const tA = newToken();
    const tB = newToken();
    const ids = [];
    for (let i = 0; i < 2; i++) ids.push((await (await post(FAMILY, tA)).json()).id);
    const otherId = (await (await post(OTHER_FAMILY, tB)).json()).id;
    await fetch(`${b}/api/sessions/${ids[0]}/reply`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...withPin() }, body: JSON.stringify({ wav: REPLY.toString('base64') }),
    });
    await fetch(`${b}/api/families/${FAMILY}/words`, {
      method: 'PUT', headers: { 'content-type': 'application/json', ...withPin() }, body: JSON.stringify({ words: ['amma'] }),
    });
    await fs.access(path.join(data, 'sessions', ids[0], 'reply.wav'));

    const res = await fetch(`${b}/api/families/${FAMILY}`, { method: 'DELETE', headers: withToken(tA) });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, deleted: 2 });

    for (const id of ids) {
      await assert.rejects(fs.access(path.join(data, 'sessions', `${id}.json`)));
      await assert.rejects(fs.access(path.join(data, 'sessions', id)));
    }
    await assert.rejects(fs.access(path.join(data, 'families', `${FAMILY}.json`)));
    await fs.access(path.join(data, 'sessions', `${otherId}.json`));
    await fs.access(path.join(data, 'sessions', otherId, 'note.wav'));

    const list = await (await fetch(`${b}/api/sessions`, { headers: withPin() })).json();
    assert.deepEqual(list.map((s) => s.id), [otherId]);
    const words = await (await fetch(`${b}/api/families/${FAMILY}/words`)).json();
    assert.deepEqual(words.words, []);
    const replies = await (await fetch(`${b}/api/replies?family=${FAMILY}`, { headers: withToken(tA) })).json();
    assert.deepEqual(replies, [], 'the old token sees nothing (the code is unbound)');

    const again = await fetch(`${b}/api/families/${FAMILY}`, { method: 'DELETE', headers: withToken(tA) });
    assert.deepEqual(await again.json(), { ok: true, deleted: 0 }, 'deleting twice is fine');
    assert.equal((await post(FAMILY, newToken())).status, 200, 'the freed code can be claimed again');
  });
});

// ---------- sessions stored before family tokens ----------

test('legacy family: unbound until its next upload; then token rules apply', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-legacy-'));
  const data = path.join(dir, 'data');
  const legacyId = crypto.randomUUID();
  await fs.mkdir(path.join(data, 'sessions'), { recursive: true });
  await fs.mkdir(path.join(data, 'families'), { recursive: true });
  await fs.writeFile(path.join(data, 'sessions', `${legacyId}.json`), JSON.stringify({
    id: legacyId, family: FAMILY, startedAt: null, endedAt: null, results: [], transcript: '',
    hasNote: false, clips: [], createdAt: '2026-11-01T00:00:00.000Z', reply: { createdAt: '2026-11-02T00:00:00.000Z', heard: false },
  }));
  await fs.writeFile(path.join(data, 'families', `${FAMILY}.json`), JSON.stringify({ words: ['amma'], updatedAt: '2026-11-01T00:00:00.000Z' }));
  const app = createApp({ dataDir: data, pin: PIN, distDir: dir, logRequests: false });
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const b = `http://127.0.0.1:${srv.address().port}`;
  try {
    const sessions = await (await fetch(`${b}/api/sessions`, { headers: withPin() })).json();
    assert.deepEqual(sessions.map((s) => s.id), [legacyId], 'the index is built from existing files at startup');

    const t = newToken();
    let res = await fetch(`${b}/api/replies?family=${FAMILY}`, { headers: withToken(t) });
    assert.deepEqual(await res.json(), [], 'no replies are shown before the code is bound');
    res = await fetch(`${b}/api/families/${FAMILY}`, { method: 'DELETE', headers: withToken(t) });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'family-unbound' });

    res = await fetch(`${b}/api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...withToken(t) }, body: JSON.stringify(sessionBody()),
    });
    assert.equal(res.status, 200, 'the next upload binds the code');
    const file = JSON.parse(await fs.readFile(path.join(data, 'families', `${FAMILY}.json`), 'utf8'));
    assert.deepEqual(file.words, ['amma'], 'binding keeps the word list');
    assert.equal(file.tokenHash, sha256(t));

    res = await fetch(`${b}/api/replies?family=${FAMILY}`, { headers: withToken(t) });
    const replies = await res.json();
    assert.deepEqual(replies.map((r) => r.sessionId), [legacyId], 'the legacy reply is visible to the binding phone');
    res = await fetch(`${b}/api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...withToken(newToken()) }, body: JSON.stringify(sessionBody()),
    });
    assert.equal(res.status, 409);
    res = await fetch(`${b}/api/families/${FAMILY}`, { method: 'DELETE', headers: withToken(t) });
    assert.deepEqual(await res.json(), { ok: true, deleted: 2 });
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('delete family: a code nobody claimed and with no sessions reports nothing to delete', async () => {
  const res = await api('/api/families/555555', { method: 'DELETE', headers: withToken(newToken()) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, deleted: 0 });
});

// ---------- store index ----------

test('store: listReplies reads only that family\'s session files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-store-'));
  try {
    const store = createStore(dir);
    const mine = [];
    for (let i = 0; i < 3; i++) mine.push(await store.createSession({ family: FAMILY, results: [] }));
    const others = [];
    for (let i = 0; i < 5; i++) others.push(await store.createSession({ family: OTHER_FAMILY, results: [] }));
    await store.saveReply(mine[1], REPLY);

    const realReadFile = fs.readFile;
    const read = [];
    fs.readFile = (p, ...rest) => {
      read.push(String(p));
      return realReadFile.call(fs, p, ...rest);
    };
    let replies;
    try {
      replies = await store.listReplies(FAMILY);
    } finally {
      fs.readFile = realReadFile;
    }
    assert.deepEqual(replies.map((r) => r.sessionId), [mine[1]]);
    const sessionReads = read.filter((p) => p.includes(`${path.sep}sessions${path.sep}`));
    assert.equal(sessionReads.length, 3, 'one read per session of this family');
    for (const id of others) assert.ok(!sessionReads.some((p) => p.includes(id)), 'no other family file read');

    // A fresh store over the same directory rebuilds the index from the files.
    const again = createStore(dir);
    assert.equal(await again.countSessions(FAMILY), 3);
    assert.equal(await again.countSessions(OTHER_FAMILY), 5);
    assert.equal((await again.listSessions()).length, 8);
    await again.deleteFamily(OTHER_FAMILY);
    assert.equal(await again.countSessions(OTHER_FAMILY), 0);
    assert.equal((await again.listSessions()).length, 3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('store: concurrent claims of one code bind exactly one token', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-claim-'));
  try {
    const store = createStore(dir);
    const hashes = Array.from({ length: 6 }, () => sha256(newToken()));
    const results = await Promise.all(hashes.map((h) => store.claimFamily(FAMILY, h)));
    assert.equal(results.filter((r) => r === 'bound').length, 1);
    assert.equal(results.filter((r) => r === 'mismatch').length, 5);
    const winner = hashes[results.indexOf('bound')];
    assert.equal(await store.checkFamily(FAMILY, winner), 'ok');
    // setWordList keeps the binding.
    await store.setWordList(FAMILY, ['amma']);
    assert.equal(await store.checkFamily(FAMILY, winner), 'ok');
    assert.deepEqual((await store.getWordList(FAMILY)).words, ['amma']);
    assert.equal(await store.checkFamily(OTHER_FAMILY, winner), 'unbound');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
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
    assert.equal(rl.count('a'), i);
    rl.hit('a');
  }
  assert.ok(rl.blocked('a') > 0, 'blocked after 3 hits');
  assert.equal(rl.retryMs('a'), 1000);
  assert.equal(rl.blocked('b'), 0, 'other clients unaffected');
  t = 1000;
  assert.equal(rl.blocked('a'), 0, 'window reset');
  assert.equal(rl.count('a'), 0);
});

test('PIN lockout: after 10 wrong PINs, wrong ones get 429 but the right PIN still opens (soft block)', async () => {
  await withServer(() => ({}), async (b) => {
    const get = (pin) => fetch(`${b}/api/sessions`, { headers: { 'x-therapist-pin': pin } });
    for (let i = 0; i < 10; i++) assert.equal((await get('0000')).status, 401);
    const wrong = await get('0000');
    assert.equal(wrong.status, 429, 'an 11th wrong PIN waits');
    assert.ok(Number(wrong.headers.get('retry-after')) > 0);
    assert.equal((await get('4321')).status, 200, 'a typo-prone clinic network is not locked out');
  });
});

test('PIN lockout: after 30 wrong PINs even the right PIN gets 429 (hard block)', async () => {
  await withServer(() => ({}), async (b) => {
    const get = (pin) => fetch(`${b}/api/sessions`, { headers: { 'x-therapist-pin': pin } });
    for (let i = 0; i < 30; i++) assert.equal((await get('0000')).status, i < 10 ? 401 : 429, `attempt ${i + 1}`);
    const locked = await get('4321');
    assert.equal(locked.status, 429, 'brute force is capped at 30 guesses per window');
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    const reply = await fetch(`${b}/api/sessions/${crypto.randomUUID()}/reply`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-therapist-pin': '4321' }, body: '{}',
    });
    assert.equal(reply.status, 429, 'every PIN endpoint is blocked');
    assert.equal((await fetch(`${b}/api/health`)).status, 200, 'other routes are not');
  });
});

// ---------- therapist word list per family ----------

const putWords = (family, words, pin = PIN) =>
  api(`/api/families/${family}/words`, { method: 'PUT', headers: pin == null ? {} : withPin(pin), body: { words } });

test('word list: unset family reads as an empty list without a PIN', async () => {
  const res = await api('/api/families/777777/words');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.deepEqual(body.words, []);
  const bound = await (await api(`/api/families/${FAMILY}/words`)).json();
  assert.deepEqual(bound, { words: [], updatedAt: null }, 'a bound family with no list reads as empty, no token hash');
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
  assert.equal(saved.tokenHash, undefined);

  res = await api(`/api/families/${FAMILY}/words`);
  const read = await res.json();
  assert.deepEqual(read.words, ['paal', 'amma', 'kaar_2']);
  assert.equal(read.updatedAt, saved.updatedAt);
  assert.equal(read.tokenHash, undefined, 'the token hash is never served');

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
  assert.equal(file.tokenHash, sha256(TOKENS[FAMILY]), 'saving the word list keeps the binding');
  const res = await postSession(sessionBody({ noteWav: undefined, bestClips: undefined }), newToken());
  assert.equal(res.status, 409, 'and the binding still holds');
});

test('uploads are capped at 30 per hour per address by default', async () => {
  await withServer(() => ({}), async (b) => {
    const token = newToken();
    const body = JSON.stringify(sessionBody({ noteWav: undefined, bestClips: undefined }));
    const post = () => fetch(`${b}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', ...withToken(token) }, body });
    for (let i = 0; i < 30; i++) assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 429);
  });
});

test('word list: GET is rate-limited', async () => {
  await withServer(() => ({}), async (b) => {
    for (let i = 0; i < 60; i++) assert.equal((await fetch(`${b}/api/families/${FAMILY}/words`)).status, 200);
    const res = await fetch(`${b}/api/families/${OTHER_FAMILY}/words`);
    assert.equal(res.status, 429, 'the limit is per address, across family codes');
  });
});

test('word list: wrong PINs on PUT count toward the lockout', async () => {
  await withServer(() => ({}), async (b) => {
    const put = (pin) =>
      fetch(`${b}/api/families/${FAMILY}/words`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-therapist-pin': pin },
        body: JSON.stringify({ words: ['amma'] }),
      });
    for (let i = 0; i < 10; i++) assert.equal((await put('0000')).status, 401);
    assert.equal((await put('0000')).status, 429);
    assert.equal((await put('4321')).status, 200, 'soft block: the right PIN still saves');
    for (let i = 0; i < 19; i++) assert.equal((await put('0000')).status, 429);
    assert.equal((await put('4321')).status, 429, 'hard block after 30 failures');
    const read = await fetch(`${b}/api/families/${FAMILY}/words`);
    assert.equal(read.status, 200, 'reads are not blocked by the PIN lockout');
  });
});

// ---------- client: src/store/family.js and src/api.js ----------

function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    map: m,
  };
}

test('client: getFamilyToken makes one 128-bit base64url token and keeps it', async () => {
  const storage = fakeStorage();
  globalThis.localStorage = storage;
  try {
    const { getFamilyToken, newFamilyCode } = await import('../src/store/family.js');
    const t = getFamilyToken();
    assert.match(t, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(Buffer.from(t, 'base64url').length, 16);
    assert.equal(getFamilyToken(), t, 'stable');
    assert.equal(storage.getItem('vernacura.familyToken'), t);
    storage.setItem('vernacura.familyToken', 'bad');
    assert.notEqual(getFamilyToken(), 'bad', 'a malformed saved token is replaced');
    for (let i = 0; i < 50; i++) assert.match(newFamilyCode(), /^\d{6}$/);
  } finally {
    delete globalThis.localStorage;
  }
});

test('client: api.js sends the token, and on 409 picks a new family code and retries once', async () => {
  const storage = fakeStorage();
  globalThis.localStorage = storage;
  const realFetch = globalThis.fetch;
  const calls = [];
  let answers = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    const [status, body] = answers.shift() ?? [200, {}];
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  try {
    storage.setItem('vernacura.family', FAMILY);
    const apiJs = await import('../src/api.js');
    const { getFamilyToken } = await import('../src/store/family.js');
    const token = getFamilyToken();

    answers = [[409, { error: 'family-taken' }], [200, { id: 'abc' }]];
    const r = await apiJs.postSession({ family: FAMILY, results: [] });
    assert.equal(calls.length, 2);
    const newCode = storage.getItem('vernacura.family');
    assert.match(newCode, /^\d{6}$/);
    assert.notEqual(newCode, FAMILY);
    assert.deepEqual(r, { id: 'abc', family: newCode });
    assert.equal(JSON.parse(calls[0].opts.body).family, FAMILY);
    assert.equal(JSON.parse(calls[1].opts.body).family, newCode);
    for (const c of calls) assert.equal(c.opts.headers['x-family-token'], token);

    calls.length = 0;
    answers = [[409, { error: 'family-taken' }], [409, { error: 'family-taken' }]];
    assert.equal(await apiJs.postSession({ family: newCode, results: [] }), null, 'only one retry');
    assert.equal(calls.length, 2);

    calls.length = 0;
    answers = [[200, []], [200, { ok: true }], [200, { words: ['amma'] }], [200, { ok: true, deleted: 1 }], [403, { error: 'family-token' }]];
    assert.deepEqual(await apiJs.getReplies(FAMILY), []);
    assert.equal(await apiJs.markHeard('id1', FAMILY), true);
    assert.deepEqual(await apiJs.getWordList(FAMILY), ['amma']);
    assert.equal(await apiJs.deleteFamilyData(FAMILY), true);
    assert.equal(await apiJs.deleteFamilyData(FAMILY), false);
    assert.equal(await apiJs.deleteFamilyData('12'), false);
    assert.equal(calls.length, 5);
    for (const c of calls) assert.equal(c.opts.headers['x-family-token'], token, c.url);
    assert.equal(calls[3].opts.method, 'DELETE');
    assert.equal(calls[3].url, `/api/families/${FAMILY}`);
    assert.equal(apiJs.replyUrl('id1', FAMILY), `/api/replies/id1.wav?family=${FAMILY}&token=${token}`);

    answers = [[200, { ok: true, demoPin: true }], [200, { ok: true, demoPin: false }]];
    assert.equal(await apiJs.isDemoPin(), true);
    assert.equal(await apiJs.isDemoPin(), false);
    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    assert.equal(await apiJs.postSession({ family: FAMILY, results: [] }), null, 'never throws');
    assert.equal(await apiJs.deleteFamilyData(FAMILY), false);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
});

test('client: postSession pads a 0.15-0.2 s clip with silence so the server accepts it', async () => {
  const { encodeWav, toBase64 } = await import('../src/audio/wav.js');
  const { padShortWav, postSession: post } = await import('../src/api.js');
  const pcm = Float32Array.from({ length: 2400 }, (_, i) => Math.sin(i / 5) * 0.5); // 0.15 s at 16 kHz
  const short = toBase64(encodeWav(pcm, 16000));
  assert.throws(() => parseWav(Buffer.from(short, 'base64')), /shorter/);
  const padded = Buffer.from(padShortWav(short), 'base64');
  const info = parseWav(padded);
  assert.equal(info.seconds, 0.2);
  assert.deepEqual(padded.subarray(44, 44 + 4800), Buffer.from(short, 'base64').subarray(44), 'the attempt itself is unchanged');
  assert.ok(padded.subarray(44 + 4800).every((b) => b === 0), 'trailing silence');

  const long = toBase64(encodeWav(new Float32Array(4000), 16000));
  assert.equal(padShortWav(long), long, 'a long enough clip is untouched');
  const empty = toBase64(encodeWav(new Float32Array(0), 16000));
  assert.equal(padShortWav(empty), empty, 'an empty clip is not padded into a valid one');
  assert.equal(padShortWav('%%%'), '%%%');

  globalThis.localStorage = fakeStorage();
  const realFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = JSON.parse(opts.body);
    return new Response('{"id":"x"}', { status: 200 });
  };
  try {
    await post({ family: FAMILY, results: [], noteWav: short, bestClips: { amma: short, paal: long } });
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
  }
  assert.equal(parseWav(Buffer.from(sent.bestClips.amma, 'base64')).seconds, 0.2);
  assert.equal(parseWav(Buffer.from(sent.noteWav, 'base64')).seconds, 0.2);
  assert.equal(sent.bestClips.paal, long);
});

test('sample-voice and approved-attempt flags reach the therapist list', async () => {
  const body = sessionBody({
    noteWav: undefined,
    bestClips: undefined,
    sample: true,
    results: [{ wordId: 'paal', label: 'பால்', emoji: '🥛', tries: 1, scores: [90], best: 90, matchedExtra: true, sampleVoice: true }],
  });
  const res = await postSession(body);
  assert.equal(res.status, 200);
  const { id } = await res.json();
  const list = await (await api('/api/sessions', { headers: withPin() })).json();
  const s = list.find((x) => x.id === id);
  assert.equal(s.sample, true);
  assert.equal(s.results[0].matchedExtra, true);
  assert.equal(s.results[0].sampleVoice, true);
});

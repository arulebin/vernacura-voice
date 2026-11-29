// Vernacura voice server: a small JSON + WAV API (see SPEC.md, module C) and the built SPA from dist/.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore, UUID_RE, WORD_ID_RE, MAX_WORD_LIST } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FAMILY_RE = /^\d{6}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{22,128}$/; // the client sends 22 chars: 128 random bits, base64url
const MAX_WAV_BYTES = 10 * 1024 * 1024;
const MAX_RESULTS = 50;
const MAX_SCORES = 20;
const MAX_TRIES = 20;
const MAX_LABEL = 60;
const MAX_TRANSCRIPT = 4000;
const MIN_WAV_SECONDS = 0.2;
const MAX_WAV_SECONDS = 70;
const DEMO_PIN = '1234';
const BASE64_RE = /^[A-Za-z0-9+/\r\n]*={0,2}[\r\n]*$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}
const bad = (message) => new HttpError(400, message);
const notFound = (message = 'not found') => new HttpError(404, message);

/**
 * Walk the RIFF chunks of a WAV and check it holds real audio: a 'fmt ' chunk with PCM (1) or
 * IEEE float (3) samples, 1-2 channels at 8-48 kHz, then a 'data' chunk of 0.2-70 s that fits in
 * the file. Returns { format, channels, sampleRate, bitsPerSample, dataBytes, seconds }; throws 400.
 */
export function parseWav(buf, field = 'wav') {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw bad(`${field} is not a WAV file`);
  }
  let fmt = null;
  let dataBytes = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + size > buf.length) throw bad(`${field} has a broken fmt chunk`);
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        blockAlign: buf.readUInt16LE(body + 12),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (!fmt) throw bad(`${field} has audio data before its fmt chunk`);
      if (body + size > buf.length) throw bad(`${field} is truncated`);
      dataBytes = size;
      break;
    }
    off = body + size + (size & 1); // chunks are padded to an even length
  }
  if (!fmt) throw bad(`${field} has no fmt chunk`);
  if (dataBytes === null) throw bad(`${field} has no audio data`);
  const { format, channels, sampleRate, blockAlign, bitsPerSample } = fmt;
  const okBits = format === 1 ? [8, 16, 24, 32] : format === 3 ? [32, 64] : null;
  if (!okBits) throw bad(`${field} must be PCM or IEEE float audio`);
  if (!okBits.includes(bitsPerSample)) throw bad(`${field} has an unsupported sample size`);
  if (channels < 1 || channels > 2) throw bad(`${field} must be mono or stereo`);
  if (sampleRate < 8000 || sampleRate > 48000) throw bad(`${field} must be sampled at 8-48 kHz`);
  if (blockAlign !== (channels * bitsPerSample) / 8) throw bad(`${field} has an inconsistent fmt chunk`);
  const seconds = dataBytes / (sampleRate * blockAlign);
  if (seconds < MIN_WAV_SECONDS) throw bad(`${field} is shorter than ${MIN_WAV_SECONDS} s`);
  if (seconds > MAX_WAV_SECONDS) throw bad(`${field} is longer than ${MAX_WAV_SECONDS} s`);
  return { format, channels, sampleRate, bitsPerSample, dataBytes, seconds };
}

// Decode a base64 WAV (optionally a data: URL) into a Buffer, or throw 400.
function decodeWav(value, field) {
  if (typeof value !== 'string' || value.length === 0) throw bad(`${field} must be a base64 WAV`);
  let str = value;
  const comma = str.startsWith('data:') ? str.indexOf(',') : -1;
  if (comma !== -1) str = str.slice(comma + 1);
  if (str.length > Math.ceil((MAX_WAV_BYTES * 4) / 3) + 8) throw bad(`${field} is larger than 10 MB`);
  if (!BASE64_RE.test(str)) throw bad(`${field} is not valid base64`);
  const buf = Buffer.from(str, 'base64');
  if (buf.length > MAX_WAV_BYTES) throw bad(`${field} is larger than 10 MB`);
  parseWav(buf, field);
  return buf;
}

const isTime = (v) => v == null || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 64);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
// A score is a finite number 0..100 with at most one decimal place (the engine sends integers).
const isScore = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;

function cleanResult(r, i) {
  const at = `results[${i}]`;
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(`${at} must be an object`);
  if (typeof r.wordId !== 'string' || r.wordId.length === 0 || r.wordId.length > 80) {
    throw bad(`${at}.wordId must be a string`);
  }
  if (r.label != null && typeof r.label !== 'string') throw bad(`${at}.label must be a string`);
  if (typeof r.label === 'string' && r.label.length > MAX_LABEL) {
    throw bad(`${at}.label is longer than ${MAX_LABEL} characters`);
  }
  const scores = r.scores ?? [];
  if (!Array.isArray(scores)) throw bad(`${at}.scores must be an array`);
  if (scores.length > MAX_SCORES) throw bad(`${at}.scores may hold at most ${MAX_SCORES} items`);
  if (!scores.every(isScore)) throw bad(`${at}.scores must be numbers 0-100 with at most one decimal`);
  const tries = r.tries ?? scores.length;
  if (!Number.isInteger(tries) || tries < 0 || tries > MAX_TRIES) {
    throw bad(`${at}.tries must be a whole number 0-${MAX_TRIES}`);
  }
  if (r.best != null && !isScore(r.best)) throw bad(`${at}.best must be a number 0-100 with at most one decimal`);
  return {
    wordId: r.wordId,
    label: r.label ?? '',
    emoji: str(r.emoji, 32),
    tries,
    scores,
    best: r.best ?? null,
    override: Boolean(r.override),
    // Shown to the therapist: the best score matched an approved child attempt, or the word
    // was practised against the synthetic sample voice rather than a parent recording.
    matchedExtra: Boolean(r.matchedExtra),
    sampleVoice: Boolean(r.sampleVoice),
  };
}

function validateSessionBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('body must be a JSON object');
  const { family, startedAt, endedAt, results, transcript, noteWav, bestClips, sample } = body;
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw bad('family must be a 6-digit code');
  if (!isTime(startedAt) || !isTime(endedAt)) throw bad('startedAt/endedAt must be a timestamp');
  if (!Array.isArray(results)) throw bad('results must be an array');
  if (results.length > MAX_RESULTS) throw bad(`results may hold at most ${MAX_RESULTS} items`);
  if (transcript != null && typeof transcript !== 'string') throw bad('transcript must be a string');
  if (typeof transcript === 'string' && transcript.length > MAX_TRANSCRIPT) {
    throw bad(`transcript is longer than ${MAX_TRANSCRIPT} characters`);
  }
  const cleanResults = results.map(cleanResult);

  const note = noteWav == null || noteWav === '' ? null : decodeWav(noteWav, 'noteWav');
  const clips = {};
  if (bestClips != null) {
    if (typeof bestClips !== 'object' || Array.isArray(bestClips)) throw bad('bestClips must be an object');
    const keys = Object.keys(bestClips);
    if (keys.length > MAX_RESULTS) throw bad(`bestClips may hold at most ${MAX_RESULTS} items`);
    for (const wordId of keys) {
      if (!WORD_ID_RE.test(wordId)) throw bad('bestClips key must match [a-z0-9_-]{1,40}');
      if (bestClips[wordId] == null) continue;
      clips[wordId] = decodeWav(bestClips[wordId], `bestClips.${wordId}`);
    }
  }
  return {
    session: {
      family,
      startedAt: startedAt ?? null,
      endedAt: endedAt ?? null,
      results: cleanResults,
      transcript: transcript ?? '',
      sample: Boolean(sample),
    },
    note,
    clips,
  };
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// The family token from the x-family-token header (or, where allowed, ?token=), or null.
function familyToken(req, { allowQuery = false } = {}) {
  let token = req.get('x-family-token');
  if (token == null && allowQuery && typeof req.query.token === 'string') token = req.query.token;
  return typeof token === 'string' && TOKEN_RE.test(token) ? token : null;
}

function pinMatches(given, pin) {
  if (typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(String(pin)).digest();
  return crypto.timingSafeEqual(a, b);
}

function sessionId(req) {
  const id = req.params.id;
  if (!UUID_RE.test(id)) throw bad('session id must be a UUID');
  return id.toLowerCase();
}

function familyParam(req) {
  const family = req.query.family;
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw bad('family must be a 6-digit code');
  return family;
}

function familyPathParam(req) {
  const { family } = req.params;
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw bad('family must be a 6-digit code');
  return family;
}

function validateWordList(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('body must be a JSON object');
  const { words } = body;
  if (!Array.isArray(words)) throw bad('words must be an array');
  if (words.length > MAX_WORD_LIST) throw bad(`words may hold at most ${MAX_WORD_LIST} items`);
  for (const id of words) {
    if (typeof id !== 'string' || !WORD_ID_RE.test(id)) throw bad('each word id must match [a-z0-9_-]{1,40}');
  }
  return [...new Set(words)];
}

async function sendWav(res, file) {
  if (!file) throw notFound();
  const buf = await fsp.readFile(file);
  res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
  res.end(buf);
}

// Wrap an async handler so rejections reach the error handler (Express 4 does not do this).
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const BUILD_MISSING = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Vernacura voice</title></head>
<body style="font-family:system-ui,sans-serif;padding:2rem;max-width:40rem">
<h1>Vernacura voice</h1><p>The app has not been built yet. Run <code>npm run build</code>, then restart the server.</p>
<p>The API is up at <a href="/api/health">/api/health</a>.</p></body></html>`;

/**
 * Fixed-window counter per key. hit(key) counts one event; blocked(key) returns
 * the milliseconds left in the window once `max` events were counted, else 0;
 * count(key) is the number of events in the current window and retryMs(key) the
 * milliseconds until it ends.
 */
export function rateLimiter({ max, windowMs, now = () => Date.now() }) {
  const hits = new Map();
  const entry = (key) => {
    const t = now();
    let e = hits.get(key);
    if (!e || t - e.start >= windowMs) {
      e = { start: t, count: 0 };
      hits.set(key, e);
      if (hits.size > 10_000) for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
    }
    return e;
  };
  return {
    hit: (key) => void entry(key).count++,
    blocked: (key) => {
      const e = entry(key);
      return e.count >= max ? windowMs - (now() - e.start) : 0;
    },
    count: (key) => entry(key).count,
    retryMs: (key) => {
      const e = entry(key);
      return windowMs - (now() - e.start);
    },
  };
}

// Therapist PIN lockout, per client address over a 10-minute window.
//  - After PIN_SOFT_LIMIT failures a wrong PIN gets 429 instead of 401, but the right PIN still
//    opens: a clinic where several people share one network address (NAT) must not be locked
//    out for ten minutes because of a few typos.
//  - After PIN_HARD_LIMIT failures every attempt gets 429, the right PIN too. This caps a brute
//    force at 30 guesses per address per window (the 4-digit space then takes days per address),
//    and the 429s after the soft limit still count toward it.
const PIN_WINDOW_MS = 10 * 60_000;
const PIN_SOFT_LIMIT = 10;
const PIN_HARD_LIMIT = 30;

export function createApp({
  dataDir = process.env.DATA_DIR || path.resolve('data'),
  pin = process.env.THERAPIST_PIN || DEMO_PIN,
  distDir = path.resolve(__dirname, '..', 'dist'),
  logRequests = !['production', 'test'].includes(process.env.NODE_ENV),
  // Per-address request caps: uploads per hour, reply and word-list reads per minute.
  limits: { uploadsPerHour = 30, replyReadsPerMinute = 120, wordReadsPerMinute = 60 } = {},
} = {}) {
  const store = createStore(dataDir);
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy or tunnel, set TRUST_PROXY (e.g. 1) so rate limits see the real client address.
  if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
  app.set('store', store);

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    });
    if (logRequests) {
      const t0 = Date.now();
      res.on('finish', () => {
        const url = req.originalUrl.replace(/([?&]token=)[^&]*/g, '$1[redacted]');
        console.log(`${req.method} ${url} ${res.statusCode} ${Date.now() - t0}ms`);
      });
    }
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '25mb' }));

  // In-memory limits per client address. A prototype guard against guessing the
  // PIN or a family code and against filling the disk; not a substitute for
  // real accounts in production.
  const failedPins = rateLimiter({ max: PIN_HARD_LIMIT, windowMs: PIN_WINDOW_MS });
  const uploads = rateLimiter({ max: uploadsPerHour, windowMs: 60 * 60_000 });
  const replyLookups = rateLimiter({ max: replyReadsPerMinute, windowMs: 60_000 });
  const wordLookups = rateLimiter({ max: wordReadsPerMinute, windowMs: 60_000 });
  const tooMany = (res, retryMs) =>
    res.status(429).set('Retry-After', String(Math.ceil(retryMs / 1000))).json({ error: 'too many requests' });

  // See PIN_SOFT_LIMIT / PIN_HARD_LIMIT above for why the right PIN still opens after a few typos.
  const requirePin = (req, res, next) => {
    const failures = failedPins.count(req.ip);
    if (failures >= PIN_HARD_LIMIT) return tooMany(res, failedPins.retryMs(req.ip));
    if (pinMatches(req.get('x-therapist-pin'), pin)) return next();
    failedPins.hit(req.ip);
    if (failures >= PIN_SOFT_LIMIT) return tooMany(res, failedPins.retryMs(req.ip));
    return res.status(401).json({ error: 'pin' });
  };

  // Family token checks. The 6-digit code says which family; the token (x-family-token,
  // 128 random bits made on the parent's phone) proves the caller is that family's phone.
  // The server keeps only sha256(token), bound to the code by the code's first upload.
  const tokenHashOf = (req, opts) => {
    const token = familyToken(req, opts);
    if (!token) throw new HttpError(401, 'family-token');
    return sha256(token);
  };
  // For reads: → true when the token matches, false when no token is bound to the code yet
  // (so the family has nothing visible); a wrong token is a 403.
  async function familyAuthorised(req, family, opts) {
    const result = await store.checkFamily(family, tokenHashOf(req, opts));
    if (result === 'mismatch') throw new HttpError(403, 'family-token');
    return result === 'ok';
  }
  const limit = (limiter) => (req, res, next) => {
    const blocked = limiter.blocked(req.ip);
    if (blocked) return tooMany(res, blocked);
    limiter.hit(req.ip);
    next();
  };

  // demoPin: the server runs with the demo PIN, so the therapist screen may show it as a hint.
  const demoPin = String(pin) === DEMO_PIN;
  api.get('/health', (req, res) => res.json({ ok: true, demoPin }));

  // Parent uploads a finished session. The first upload for a family code binds the code to the
  // phone's token; later uploads must carry the same token, or get 409 family-taken (the phone
  // then picks a new code).
  api.post('/sessions', limit(uploads), h(async (req, res) => {
    const { session, note, clips } = validateSessionBody(req.body);
    const claim = await store.claimFamily(session.family, tokenHashOf(req));
    if (claim === 'mismatch') return res.status(409).json({ error: 'family-taken' });
    const id = await store.createSession(session, { note, clips });
    res.json({ id });
  }));

  // Therapist: all sessions, newest first, metadata only (never audio).
  api.get('/sessions', requirePin, h(async (req, res) => {
    const sessions = await store.listSessions();
    res.set('Cache-Control', 'no-store');
    res.json(sessions.map((s) => {
      const out = {
        id: s.id,
        family: s.family,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        results: s.results,
        transcript: s.transcript,
        sample: Boolean(s.sample),
        hasNote: Boolean(s.hasNote),
        clips: s.clips || [],
        createdAt: s.createdAt,
      };
      if (s.reply) out.reply = { createdAt: s.reply.createdAt, heard: Boolean(s.reply.heard) };
      return out;
    }));
  }));

  api.get('/sessions/:id/note.wav', requirePin, h(async (req, res) => {
    await sendWav(res, await store.notePath(sessionId(req)));
  }));

  api.get('/sessions/:id/clips/:wordId.wav', requirePin, h(async (req, res) => {
    const id = sessionId(req);
    const { wordId } = req.params;
    if (!WORD_ID_RE.test(wordId)) throw bad('wordId must match [a-z0-9_-]{1,40}');
    await sendWav(res, await store.clipPath(id, wordId));
  }));

  api.post('/sessions/:id/reply', requirePin, h(async (req, res) => {
    const id = sessionId(req);
    const wav = decodeWav(req.body?.wav, 'wav');
    if (!(await store.saveReply(id, wav))) throw notFound('session not found');
    res.json({ ok: true });
  }));

  // Parent: replies for this family's sessions, unheard first. Needs the family token.
  api.get('/replies', limit(replyLookups), h(async (req, res) => {
    const family = familyParam(req);
    const authorised = await familyAuthorised(req, family);
    res.set('Cache-Control', 'no-store');
    res.json(authorised ? await store.listReplies(family) : []);
  }));

  // Loads a session only if it belongs to the family in the query string and the family token
  // matches; otherwise 404 (403 for a wrong token).
  async function familySession(req, opts) {
    const family = familyParam(req);
    const id = sessionId(req);
    if (!(await familyAuthorised(req, family, opts))) throw notFound();
    const session = await store.getSession(id);
    if (!session || session.family !== family || !session.reply) throw notFound();
    return session;
  }

  // An <audio> element cannot send headers, so this one also accepts the token as ?token=.
  api.get('/replies/:id.wav', limit(replyLookups), h(async (req, res) => {
    const session = await familySession(req, { allowQuery: true });
    await sendWav(res, await store.replyPath(session.id));
  }));

  api.post('/replies/:id/heard', limit(replyLookups), h(async (req, res) => {
    const session = await familySession(req);
    await store.markHeard(session.id);
    res.json({ ok: true });
  }));

  // Consent withdrawn: delete the family's sessions, notes, clips, replies, word list and token
  // binding. Needs the family token. A code no phone has claimed yet: nothing to delete when it
  // holds no sessions; sessions uploaded before tokens existed stay until the phone that made
  // them has claimed the code with an upload (403 family-unbound), so a stranger who only knows
  // the code cannot erase them.
  api.delete('/families/:family', limit(replyLookups), h(async (req, res) => {
    const family = familyPathParam(req);
    if (!(await familyAuthorised(req, family))) {
      if ((await store.countSessions(family)) > 0) return res.status(403).json({ error: 'family-unbound' });
      return res.json({ ok: true, deleted: 0 });
    }
    const { sessions } = await store.deleteFamily(family);
    res.json({ ok: true, deleted: sessions });
  }));

  // Therapist-set word list for a family. Reading needs only the family code (the parent's
  // app badges these words; it holds nothing personal) and is rate-limited; replacing it
  // needs the therapist PIN.
  api.get('/families/:family/words', limit(wordLookups), h(async (req, res) => {
    const family = familyPathParam(req);
    const list = await store.getWordList(family);
    res.set('Cache-Control', 'no-store');
    res.json(list || { words: [], updatedAt: null });
  }));

  api.put('/families/:family/words', requirePin, h(async (req, res) => {
    const family = familyPathParam(req);
    const words = validateWordList(req.body);
    res.json(await store.setWordList(family, words));
  }));

  api.use((req, res) => res.status(404).json({ error: 'not found' }));

  app.use('/api', api);

  // Built SPA, with index.html for client-side routes.
  app.use(express.static(distDir, { index: 'index.html', maxAge: '1h', setHeaders: (res, file) => {
    if (path.basename(file) === 'index.html') res.set('Cache-Control', 'no-cache');
  } }));

  const indexHtml = path.join(distDir, 'index.html');
  app.get('*', (req, res) => {
    // A missing asset (has a file extension) is a real 404, not the app shell.
    if (path.extname(req.path)) return res.status(404).type('text/plain').send('Not found');
    if (!fs.existsSync(indexHtml)) return res.status(200).type('html').send(BUILD_MISSING);
    res.set('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });

  // JSON errors, never a stack trace.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = Number(err.status || err.statusCode) || 500;
    if (status < 400 || status > 599) status = 500;
    let message = 'internal error';
    if (err.type === 'entity.too.large') message = 'body too large';
    else if (err.type === 'entity.parse.failed') message = 'invalid JSON';
    else if (status < 500 && err.expose !== false && err.message) message = err.message;
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.end();
    res.status(status).json({ error: message });
  });

  return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Vernacura voice listening on http://localhost:${port}`);
    if (!process.env.THERAPIST_PIN || process.env.THERAPIST_PIN === DEMO_PIN) {
      console.warn('THERAPIST_PIN is the demo default (1234). Set THERAPIST_PIN for anything beyond a demo.');
    }
  });
}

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
const MAX_WAV_BYTES = 10 * 1024 * 1024;
const MAX_RESULTS = 50;
const MAX_TRANSCRIPT = 20000;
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
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw bad(`${field} is not a WAV file`);
  }
  return buf;
}

const isTime = (v) => v == null || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 64);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanResult(r, i) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(`results[${i}] must be an object`);
  if (typeof r.wordId !== 'string' || r.wordId.length === 0 || r.wordId.length > 80) {
    throw bad(`results[${i}].wordId must be a string`);
  }
  const scores = Array.isArray(r.scores) ? r.scores.slice(0, 20).map(num).filter((n) => n !== null) : [];
  return {
    wordId: r.wordId,
    label: str(r.label, 200),
    emoji: str(r.emoji, 32),
    tries: num(r.tries) ?? scores.length,
    scores,
    best: num(r.best),
    override: Boolean(r.override),
  };
}

function validateSessionBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('body must be a JSON object');
  const { family, startedAt, endedAt, results, transcript, noteWav, bestClips } = body;
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw bad('family must be a 6-digit code');
  if (!isTime(startedAt) || !isTime(endedAt)) throw bad('startedAt/endedAt must be a timestamp');
  if (!Array.isArray(results)) throw bad('results must be an array');
  if (results.length > MAX_RESULTS) throw bad(`results may hold at most ${MAX_RESULTS} items`);
  if (transcript != null && typeof transcript !== 'string') throw bad('transcript must be a string');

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
      results: results.map(cleanResult),
      transcript: (transcript ?? '').slice(0, MAX_TRANSCRIPT),
    },
    note,
    clips,
  };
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
 * the milliseconds left in the window once `max` events were counted, else 0.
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
  };
}

export function createApp({
  dataDir = process.env.DATA_DIR || path.resolve('data'),
  pin = process.env.THERAPIST_PIN || '1234',
  distDir = path.resolve(__dirname, '..', 'dist'),
  logRequests = !['production', 'test'].includes(process.env.NODE_ENV),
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
        console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - t0}ms`);
      });
    }
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '25mb' }));

  // In-memory limits per client address. A prototype guard against guessing the
  // PIN or a family code and against filling the disk; not a substitute for
  // real accounts in production.
  const failedPins = rateLimiter({ max: 10, windowMs: 10 * 60_000 });
  const uploads = rateLimiter({ max: 30, windowMs: 60 * 60_000 });
  const replyLookups = rateLimiter({ max: 120, windowMs: 60_000 });
  const tooMany = (res, retryMs) =>
    res.status(429).set('Retry-After', String(Math.ceil(retryMs / 1000))).json({ error: 'too many requests' });

  const requirePin = (req, res, next) => {
    const blocked = failedPins.blocked(req.ip);
    if (blocked) return tooMany(res, blocked);
    if (!pinMatches(req.get('x-therapist-pin'), pin)) {
      failedPins.hit(req.ip);
      return res.status(401).json({ error: 'pin' });
    }
    next();
  };
  const limit = (limiter) => (req, res, next) => {
    const blocked = limiter.blocked(req.ip);
    if (blocked) return tooMany(res, blocked);
    limiter.hit(req.ip);
    next();
  };

  api.get('/health', (req, res) => res.json({ ok: true }));

  // Parent uploads a finished session.
  api.post('/sessions', limit(uploads), h(async (req, res) => {
    const { session, note, clips } = validateSessionBody(req.body);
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

  // Parent: replies for this family's sessions, unheard first.
  api.get('/replies', limit(replyLookups), h(async (req, res) => {
    const family = familyParam(req);
    res.set('Cache-Control', 'no-store');
    res.json(await store.listReplies(family));
  }));

  // Loads a session only if it belongs to the family in the query string; otherwise 404.
  async function familySession(req) {
    const family = familyParam(req);
    const session = await store.getSession(sessionId(req));
    if (!session || session.family !== family || !session.reply) throw notFound();
    return session;
  }

  api.get('/replies/:id.wav', limit(replyLookups), h(async (req, res) => {
    const session = await familySession(req);
    await sendWav(res, await store.replyPath(session.id));
  }));

  api.post('/replies/:id/heard', limit(replyLookups), h(async (req, res) => {
    const session = await familySession(req);
    await store.markHeard(session.id);
    res.json({ ok: true });
  }));

  // Therapist-set word list for a family. Reading needs only the family code (the parent's
  // app badges these words); replacing it needs the therapist PIN.
  api.get('/families/:family/words', limit(replyLookups), h(async (req, res) => {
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
    if (!process.env.THERAPIST_PIN || process.env.THERAPIST_PIN === '1234') {
      console.warn('THERAPIST_PIN is the demo default (1234). Set THERAPIST_PIN for anything beyond a demo.');
    }
  });
}

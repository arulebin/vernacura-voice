// IndexedDB store for the parent app (SPEC.md D). Database `vernacura` v1:
//   words    { id, label, refs:[{ wav: ArrayBuffer, extra? }], createdAt }
//   attempts { id (auto), sessionId, wordId, try, score, override, uncertain?, ts }
//   sessions { id, startedAt, endedAt, results, sent, outbox?, recovered? }
//     outbox: the upload the parent asked to send that could not go yet (src/session/recover.js)
// Recordings are stored as 16-bit WAV and come back out as Float32Array PCM.

import { encodeWav, decodeWav } from '../audio/wav.js';
import { practiceDaySet, wordProgress, toMs } from '../screens/progress-lib.js';
import { orphanGroups } from '../session/recover.js';

const DB_NAME = 'vernacura';
const DB_VERSION = 1;
const MAX_EXTRA_REFS = 3; // override references kept per word (newest), on top of the parent's own
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('words')) db.createObjectStore('words', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('attempts')) {
        const s = db.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true });
        s.createIndex('wordId', 'wordId');
        s.createIndex('sessionId', 'sessionId');
      }
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function store(name, mode = 'readonly') {
  const db = await openDb();
  return db.transaction(name, mode).objectStore(name);
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const toWavBuffer = (pcm) => {
  const bytes = encodeWav(pcm, 16000);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

const fromWav = (ref) => {
  try {
    return decodeWav(ref.wav).pcm;
  } catch {
    return null;
  }
};

/**
 * All recorded words: [{ id, label, refs: Float32Array[], extras: boolean[], slots: number[], createdAt }].
 * extras[i] is true when refs[i] is an approved child attempt rather than a parent take;
 * slots[i] is refs[i]'s place in the stored list (for removeExtraRef).
 */
export async function getWords() {
  const rows = await done((await store('words')).getAll());
  return rows.map((w) => {
    const decoded = (w.refs || [])
      .map((r, i) => ({ pcm: fromWav(r), extra: isExtra(r || {}, i), slot: i }))
      .filter((r) => r.pcm);
    return { ...w, refs: decoded.map((r) => r.pcm), extras: decoded.map((r) => r.extra), slots: decoded.map((r) => r.slot) };
  });
}

/** Saves (or replaces) a word with its parent recordings. refsPcm null keeps the existing ones. */
export async function saveWord(id, label, refsPcm) {
  const s = await store('words', 'readwrite');
  const existing = await done(s.get(id));
  const s2 = await store('words', 'readwrite');
  const refs = refsPcm ? refsPcm.map((pcm) => ({ wav: toWavBuffer(pcm), extra: false })) : existing?.refs || [];
  await done(s2.put({ id, label, refs, createdAt: existing?.createdAt ?? Date.now() }));
}

/** Changes only the label (the family's own word for the picture). */
export async function renameWord(id, label) {
  const s = await store('words', 'readwrite');
  const existing = await done(s.get(id));
  if (!existing) return;
  const s2 = await store('words', 'readwrite');
  await done(s2.put({ ...existing, label }));
}

// The parent's own recordings come first; overrides are flagged `extra` (older rows
// have no flag, so anything after the first two counts as extra).
const isExtra = (ref, i) => ref.extra === true || (ref.extra === undefined && i >= 2);

/**
 * Adds one more reference (an attempt the parent marked correct). Keeps at most
 * MAX_EXTRA_REFS of these per word, the newest, so a few lucky overrides can't
 * outweigh the parent's own recordings.
 */
export async function addRef(id, pcm) {
  const s = await store('words', 'readwrite');
  const existing = await done(s.get(id));
  if (!existing) return;
  const all = [...(existing.refs || []), { wav: toWavBuffer(pcm), extra: true }];
  const own = all.filter((r, i) => !isExtra(r, i));
  const extras = all.filter((r, i) => isExtra(r, i)).slice(-MAX_EXTRA_REFS);
  const s2 = await store('words', 'readwrite');
  await done(s2.put({ ...existing, refs: [...own, ...extras] }));
}

/**
 * Removes one approved child attempt (an `extra` reference) from a word: the parent marked
 * it correct by mistake. slot: its place in the stored list (getWords' slots[i]).
 * The parent's own recordings are never removed here. → true when one was removed.
 */
export async function removeExtraRef(id, slot) {
  const s = await store('words', 'readwrite');
  const existing = await done(s.get(id));
  const refs = existing?.refs || [];
  if (!Number.isInteger(slot) || slot < 0 || slot >= refs.length || !isExtra(refs[slot], slot)) return false;
  const s2 = await store('words', 'readwrite');
  await done(s2.put({ ...existing, refs: refs.filter((_, i) => i !== slot) }));
  return true;
}

/** Deletes a word's recordings and its attempts, so a re-recorded word starts with no previous best. */
export async function deleteWord(id) {
  const db = await openDb();
  const tx = db.transaction(['words', 'attempts'], 'readwrite');
  tx.objectStore('words').delete(id);
  const attempts = tx.objectStore('attempts');
  const keys = attempts.index('wordId').getAllKeys(id);
  keys.onsuccess = () => {
    for (const key of keys.result || []) attempts.delete(key);
  };
  await txDone(tx);
}

/** attempts: [{ sessionId, wordId, try, score, override, uncertain?, ts }] */
export async function addAttempts(attempts) {
  if (!attempts?.length) return;
  const db = await openDb();
  const tx = db.transaction('attempts', 'readwrite');
  const s = tx.objectStore('attempts');
  for (const a of attempts) {
    const row = {
      sessionId: a.sessionId,
      wordId: a.wordId,
      try: a.try,
      score: a.score,
      override: !!a.override,
      ts: a.ts ?? Date.now(),
    };
    if (a.uncertain) row.uncertain = true; // the scorer was unsure (near the 50 line)
    s.add(row);
  }
  await txDone(tx);
}

/** Best non-override score for a word from sessions other than `excludingSessionId`, or null. */
export async function prevBest(wordId, excludingSessionId) {
  const s = await store('attempts');
  const rows = await done(s.index('wordId').getAll(wordId));
  let best = null;
  for (const a of rows) {
    if (a.override || a.score == null || a.sessionId === excludingSessionId) continue;
    if (best == null || a.score > best) best = a.score;
  }
  return best;
}

/** session: { id, startedAt, endedAt, results, sent } */
export async function saveSession(session) {
  await done((await store('sessions', 'readwrite')).put({ sent: false, ...session }));
}

export async function markSessionSent(id) {
  const s = await store('sessions', 'readwrite');
  const row = await done(s.get(id));
  if (!row) return;
  const { outbox, ...rest } = row; // the upload is not needed once it went
  await done((await store('sessions', 'readwrite')).put({ ...rest, sent: true }));
}

/**
 * Keeps an upload the parent asked to send but that could not go (offline, server down),
 * so it is sent later by itself (recover.js flushOutbox). payload: postSession's input.
 */
export async function saveOutbox(id, payload) {
  const s = await store('sessions', 'readwrite');
  const row = await done(s.get(id));
  const base = row || {
    id,
    startedAt: payload?.startedAt,
    endedAt: payload?.endedAt,
    results: payload?.results || [],
  };
  await done((await store('sessions', 'readwrite')).put({ ...base, sent: false, outbox: payload }));
}

/**
 * Tries stored for sessions that have no session row (the page was reloaded or closed
 * mid-session), grouped: [{ id, attempts, lastTs }], newest first. excludeId: a session
 * still running.
 */
export async function interruptedSessions(excludeId) {
  const db = await openDb();
  const tx = db.transaction(['attempts', 'sessions']);
  const [rows, keys] = await Promise.all([
    done(tx.objectStore('attempts').getAll()),
    done(tx.objectStore('sessions').getAllKeys()),
  ]);
  return orphanGroups(rows, new Set(keys)).filter((g) => g.id !== excludeId);
}

/** Newest first. */
export async function listSessions() {
  const rows = await done((await store('sessions')).getAll());
  return rows.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}

function weekStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

const dayKey = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** Distinct days this week (Mon–Sun, local time) with at least one scored attempt. */
export async function weeklyGoal() {
  const from = weekStart();
  const to = from + 7 * 24 * 3600 * 1000;
  const rows = await done((await store('attempts')).getAll());
  const days = new Set(rows.filter((a) => a.score != null && a.ts >= from && a.ts < to).map((a) => dayKey(a.ts)));
  return { days: days.size, goal: 5 };
}

/** One sticker per finished session. */
export async function stickers() {
  return done((await store('sessions')).count());
}

// ---------- progress queries (read-only; the parent progress screen) ----------

/** Every attempt on this device, oldest first. */
export async function allAttempts() {
  const rows = await done((await store('attempts')).getAll());
  return rows.sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

/**
 * Local day keys ('YYYY-MM-DD') with at least one scored attempt at or after sinceDate
 * (a Date, ms or ISO string; omit for all time). Returns a Set.
 */
export async function practiceDays(sinceDate) {
  const since = sinceDate == null ? null : toMs(sinceDate);
  return practiceDaySet(await allAttempts(), since);
}

/**
 * Per-word progress: [{ wordId, points: [{ sessionId, ts, best }], latestBest, sessions,
 * attempts, uncertain, lastTs }], most recently practised first (see progress-lib.js).
 */
export async function progressByWord() {
  return wordProgress(await allAttempts());
}

/** Map wordId → the family's own label, without decoding any recordings. */
export async function wordLabels() {
  const rows = await done((await store('words')).getAll());
  return new Map(rows.filter((w) => w && w.id).map((w) => [w.id, w.label || '']));
}

/** Deletes every word, attempt and session on this device. */
export async function clearAll() {
  if (dbPromise) {
    try {
      (await dbPromise).close();
    } catch {
      /* ignore */
    }
  }
  dbPromise = null;
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

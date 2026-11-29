// File-backed store for sessions, parent notes, best-attempt clips and therapist replies.
//
// Layout under dataDir:
//   sessions/<id>.json              session metadata (+ reply: { createdAt, heard })
//   sessions/<id>/note.wav          parent's spoken note
//   sessions/<id>/clips/<wordId>.wav best attempt per word
//   sessions/<id>/reply.wav         therapist's voice reply
//   families/<family>.json          { words: [ids], updatedAt, tokenHash? }: the therapist's
//                                   suggested words, and sha256(family token) once a phone
//                                   has claimed the code with its first upload
//
// An in-memory index (session id → family, startedAt, createdAt) is built from sessions/ when
// the store is created and kept up to date on every write, so a family's replies are read from
// that family's files only. The files stay the source of truth.
//
// Callers (server/index.js) validate ids before they reach here; the store re-checks them so a
// bad id can never become a path outside dataDir.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WORD_ID_RE = /^[a-z0-9_-]{1,40}$/;
export const FAMILY_RE = /^\d{6}$/;
export const MAX_WORD_LIST = 80;
const HASH_RE = /^[0-9a-f]{64}$/;

function assertId(id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new Error('bad session id');
}
function assertWordId(wordId) {
  if (typeof wordId !== 'string' || !WORD_ID_RE.test(wordId)) throw new Error('bad word id');
}
function assertFamily(family) {
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw new Error('bad family code');
}
function assertHash(hash) {
  if (typeof hash !== 'string' || !HASH_RE.test(hash)) throw new Error('bad token hash');
}

/** Constant-time comparison of two sha256 hex digests. */
export function hashesEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HASH_RE.test(a) || !HASH_RE.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

// Write to a temp file in the same directory, then rename over the target.
async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

// Runs fn() after every earlier call with the same key has settled (per-key mutex).
function keyedLock() {
  const tails = new Map();
  return (key, fn) => {
    const prev = tails.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return run;
  };
}

export function createStore(dataDir = path.resolve('data')) {
  const root = path.resolve(dataDir);
  const sessionsDir = path.join(root, 'sessions');
  const familiesDir = path.join(root, 'families');
  const familyPath = (family) => (assertFamily(family), path.join(familiesDir, `${family}.json`));

  const jsonPath = (id) => (assertId(id), path.join(sessionsDir, `${id}.json`));
  const dirOf = (id) => (assertId(id), path.join(sessionsDir, id));

  const withFamily = keyedLock();

  // Strictly increasing timestamps so "newest first" is stable even within one millisecond.
  let lastStamp = 0;
  const stamp = () => {
    lastStamp = Math.max(Date.now(), lastStamp + 1);
    return new Date(lastStamp).toISOString();
  };

  async function readSession(id) {
    try {
      return JSON.parse(await fs.readFile(jsonPath(id), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async function writeSession(session) {
    await writeAtomic(jsonPath(session.id), JSON.stringify(session, null, 2));
  }

  // ---------- session index ----------

  /** id → { family, startedAt, createdAt } */
  const index = new Map();
  const indexEntry = (s) => ({ family: s.family, startedAt: s.startedAt ?? null, createdAt: String(s.createdAt ?? '') });

  async function buildIndex() {
    let names;
    try {
      names = await fs.readdir(sessionsDir);
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!UUID_RE.test(id)) continue;
      try {
        const s = await readSession(id);
        if (s && typeof s.family === 'string') index.set(id, indexEntry(s));
      } catch {
        // skip a corrupt file rather than failing the whole store
      }
    }
  }

  const ready = buildIndex();
  ready.catch(() => {}); // surfaced by the first call that awaits it

  // Ids for one family (or all), newest first by server receive time.
  function idsNewestFirst(family) {
    const rows = [];
    for (const [id, e] of index) if (family === undefined || e.family === family) rows.push([id, e.createdAt]);
    rows.sort((a, b) => b[1].localeCompare(a[1]));
    return rows.map((r) => r[0]);
  }

  async function readMany(ids) {
    const out = [];
    for (const id of ids) {
      try {
        const s = await readSession(id);
        if (s) out.push(s);
        else index.delete(id); // removed outside the store
      } catch {
        // skip a corrupt file rather than failing the whole listing
      }
    }
    return out;
  }

  // ---------- family file ----------

  // { words, updatedAt, tokenHash } with defaults; null when missing. Throws on a corrupt file.
  async function readFamily(family) {
    let raw;
    try {
      raw = await fs.readFile(familyPath(family), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    const data = JSON.parse(raw);
    return {
      words: Array.isArray(data?.words) ? data.words.filter((w) => typeof w === 'string' && WORD_ID_RE.test(w)) : [],
      updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : null,
      tokenHash: typeof data?.tokenHash === 'string' && HASH_RE.test(data.tokenHash) ? data.tokenHash : null,
    };
  }

  async function writeFamily(family, record) {
    const out = { words: record.words ?? [], updatedAt: record.updatedAt ?? null };
    if (record.tokenHash) out.tokenHash = record.tokenHash;
    await writeAtomic(familyPath(family), JSON.stringify(out, null, 2));
  }

  return {
    root,
    ready,

    // session: { family, startedAt, endedAt, results, transcript }; note: Buffer|null;
    // clips: { [wordId]: Buffer }. Returns the new id.
    async createSession(session, { note = null, clips = {} } = {}) {
      await ready;
      assertFamily(session.family);
      const id = crypto.randomUUID();
      const dir = dirOf(id);
      const clipIds = Object.keys(clips);
      clipIds.forEach(assertWordId);
      if (note) await writeAtomic(path.join(dir, 'note.wav'), note);
      for (const wordId of clipIds) {
        await writeAtomic(path.join(dir, 'clips', `${wordId}.wav`), clips[wordId]);
      }
      const record = {
        id,
        family: session.family,
        startedAt: session.startedAt ?? null,
        endedAt: session.endedAt ?? null,
        results: session.results ?? [],
        transcript: session.transcript ?? '',
        sample: Boolean(session.sample),
        hasNote: Boolean(note),
        clips: clipIds,
        createdAt: stamp(),
      };
      await writeSession(record);
      index.set(id, indexEntry(record));
      return id;
    },

    getSession: readSession,

    // All sessions, newest first (by server receive time).
    async listSessions() {
      await ready;
      return readMany(idsNewestFirst());
    },

    // Number of stored sessions for a family (from the index, no file reads).
    async countSessions(family) {
      await ready;
      assertFamily(family);
      let n = 0;
      for (const e of index.values()) if (e.family === family) n++;
      return n;
    },

    // Absolute path to a stored WAV, or null if it does not exist.
    async notePath(id) {
      const p = path.join(dirOf(id), 'note.wav');
      return (await exists(p)) ? p : null;
    },
    async clipPath(id, wordId) {
      assertWordId(wordId);
      const p = path.join(dirOf(id), 'clips', `${wordId}.wav`);
      return (await exists(p)) ? p : null;
    },
    async replyPath(id) {
      const p = path.join(dirOf(id), 'reply.wav');
      return (await exists(p)) ? p : null;
    },

    // Save (or replace) the therapist's reply. Returns false if the session is missing.
    async saveReply(id, wav) {
      const session = await readSession(id);
      if (!session) return false;
      await writeAtomic(path.join(dirOf(id), 'reply.wav'), wav);
      session.reply = { createdAt: stamp(), heard: false };
      await writeSession(session);
      return true;
    },

    async markHeard(id) {
      const session = await readSession(id);
      if (!session || !session.reply) return false;
      session.reply.heard = true;
      await writeSession(session);
      return true;
    },

    // Therapist's suggested word list for a family: { words, updatedAt }, or null if never set.
    // Never returns the token hash.
    async getWordList(family) {
      let rec;
      try {
        rec = await readFamily(family);
      } catch (err) {
        if (err instanceof SyntaxError) return null; // a corrupt file reads as "not set" rather than failing the parent's screen
        throw err;
      }
      return rec ? { words: rec.words, updatedAt: rec.updatedAt } : null;
    },

    // Replace a family's word list (ids already validated by the caller; re-checked here).
    // Keeps the family's token binding.
    async setWordList(family, words) {
      assertFamily(family);
      if (!Array.isArray(words) || words.length > MAX_WORD_LIST) throw new Error('bad word list');
      words.forEach(assertWordId);
      return withFamily(family, async () => {
        let prev = null;
        try {
          prev = await readFamily(family);
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
        }
        const record = { words: [...new Set(words)], updatedAt: stamp() };
        await writeFamily(family, { ...record, tokenHash: prev?.tokenHash ?? null });
        return record;
      });
    },

    /**
     * Upload-time check of a family's token: binds the code to tokenHash when no token is bound
     * yet. → 'bound' (just claimed) | 'ok' (matches) | 'mismatch'.
     */
    async claimFamily(family, tokenHash) {
      assertFamily(family);
      assertHash(tokenHash);
      return withFamily(family, async () => {
        const rec = await readFamily(family);
        if (rec?.tokenHash) return hashesEqual(rec.tokenHash, tokenHash) ? 'ok' : 'mismatch';
        await writeFamily(family, { words: rec?.words ?? [], updatedAt: rec?.updatedAt ?? null, tokenHash });
        return 'bound';
      });
    },

    /** Read-time check, never binds. → 'ok' | 'mismatch' | 'unbound'. */
    async checkFamily(family, tokenHash) {
      assertFamily(family);
      assertHash(tokenHash);
      const rec = await readFamily(family);
      if (!rec?.tokenHash) return 'unbound';
      return hashesEqual(rec.tokenHash, tokenHash) ? 'ok' : 'mismatch';
    },

    /**
     * Remove everything held for a family: each session's JSON, note, clips and reply, and the
     * family file (word list and token binding). → { sessions: number removed }.
     */
    async deleteFamily(family) {
      await ready;
      assertFamily(family);
      return withFamily(family, async () => {
        const ids = idsNewestFirst(family);
        for (const id of ids) {
          await fs.rm(dirOf(id), { recursive: true, force: true });
          await fs.rm(jsonPath(id), { force: true });
          index.delete(id);
        }
        await fs.rm(familyPath(family), { force: true });
        return { sessions: ids.length };
      });
    },

    // Replies for one family: unheard first, then newest first. Reads only that family's files.
    async listReplies(family) {
      await ready;
      assertFamily(family);
      const sessions = await readMany(idsNewestFirst(family));
      return sessions
        .filter((s) => s.family === family && s.reply)
        .map((s) => ({ sessionId: s.id, createdAt: s.reply.createdAt, heard: Boolean(s.reply.heard) }))
        .sort((a, b) => Number(a.heard) - Number(b.heard) || String(b.createdAt).localeCompare(String(a.createdAt)));
    },
  };
}

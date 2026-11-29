// File-backed store for sessions, parent notes, best-attempt clips and therapist replies.
//
// Layout under dataDir:
//   sessions/<id>.json              session metadata (+ reply: { createdAt, heard })
//   sessions/<id>/note.wav          parent's spoken note
//   sessions/<id>/clips/<wordId>.wav best attempt per word
//   sessions/<id>/reply.wav         therapist's voice reply
//   families/<family>.json          therapist's suggested words: { words: [ids], updatedAt }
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

function assertId(id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new Error('bad session id');
}
function assertWordId(wordId) {
  if (typeof wordId !== 'string' || !WORD_ID_RE.test(wordId)) throw new Error('bad word id');
}
function assertFamily(family) {
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) throw new Error('bad family code');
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

export function createStore(dataDir = path.resolve('data')) {
  const root = path.resolve(dataDir);
  const sessionsDir = path.join(root, 'sessions');
  const familiesDir = path.join(root, 'families');
  const familyPath = (family) => (assertFamily(family), path.join(familiesDir, `${family}.json`));

  const jsonPath = (id) => (assertId(id), path.join(sessionsDir, `${id}.json`));
  const dirOf = (id) => (assertId(id), path.join(sessionsDir, id));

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

  return {
    root,

    // session: { family, startedAt, endedAt, results, transcript }; note: Buffer|null;
    // clips: { [wordId]: Buffer }. Returns the new id.
    async createSession(session, { note = null, clips = {} } = {}) {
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
        hasNote: Boolean(note),
        clips: clipIds,
        createdAt: stamp(),
      };
      await writeSession(record);
      return id;
    },

    getSession: readSession,

    // All sessions, newest first (by server receive time).
    async listSessions() {
      let names;
      try {
        names = await fs.readdir(sessionsDir);
      } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
      }
      const out = [];
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -5);
        if (!UUID_RE.test(id)) continue;
        try {
          const s = await readSession(id);
          if (s) out.push(s);
        } catch {
          // skip a corrupt file rather than failing the whole listing
        }
      }
      out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return out;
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
    async getWordList(family) {
      let raw;
      try {
        raw = await fs.readFile(familyPath(family), 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
      try {
        const data = JSON.parse(raw);
        const words = Array.isArray(data?.words) ? data.words.filter((w) => typeof w === 'string' && WORD_ID_RE.test(w)) : [];
        return { words, updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : null };
      } catch {
        return null; // a corrupt file reads as "not set" rather than failing the parent's screen
      }
    },

    // Replace a family's word list (ids already validated by the caller; re-checked here).
    async setWordList(family, words) {
      const file = familyPath(family);
      if (!Array.isArray(words) || words.length > MAX_WORD_LIST) throw new Error('bad word list');
      words.forEach(assertWordId);
      const record = { words: [...new Set(words)], updatedAt: stamp() };
      await writeAtomic(file, JSON.stringify(record, null, 2));
      return record;
    },

    // Replies for one family: unheard first, then newest first.
    async listReplies(family) {
      const sessions = await this.listSessions();
      return sessions
        .filter((s) => s.family === family && s.reply)
        .map((s) => ({ sessionId: s.id, createdAt: s.reply.createdAt, heard: Boolean(s.reply.heard) }))
        .sort((a, b) => Number(a.heard) - Number(b.heard) || String(b.createdAt).localeCompare(String(a.createdAt)));
    },
  };
}

// Sessions kept across a reload, and sessions waiting to be sent. Pure apart from what is
// passed in (storage and network come in as functions), so both run under node:test.
//
// Practice stores each scored try in IndexedDB as soon as it is final (runner.js onAttempt);
// the session row is written only when the session ends. Tries whose session has no row
// belong to a session that stopped early (the page was reloaded or closed).
// A session the parent chose to send but that could not be sent keeps its upload in the
// row (`outbox`); flushOutbox() sends those when Home opens and when the phone comes online.

/**
 * A summary session rebuilt from stored tries.
 * @param id the session id the tries carry
 * @param attempts [{ wordId, try, score, override, ts }]
 * @param infoOf wordId → { label, emoji } (the family's label for the word)
 */
export function sessionFromAttempts(id, attempts, infoOf = () => ({})) {
  const rows = [...(attempts || [])]
    .filter((a) => a && typeof a.wordId === 'string')
    .sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const byWord = new Map();
  for (const a of rows) {
    if (!byWord.has(a.wordId)) byWord.set(a.wordId, []);
    byWord.get(a.wordId).push(a);
  }
  const results = [...byWord.entries()].map(([wordId, list]) => {
    const tries = [...list].sort((a, b) => (a.try || 0) - (b.try || 0) || (a.ts || 0) - (b.ts || 0));
    const real = tries.filter((a) => !a.override && Number.isFinite(a.score)).map((a) => a.score);
    const info = infoOf(wordId) || {};
    return {
      wordId,
      label: info.label || wordId,
      emoji: info.emoji || '',
      tries: tries.length,
      scores: tries.map((a) => (Number.isFinite(a.score) ? a.score : 0)),
      best: real.length ? Math.max(...real) : null,
      override: tries.some((a) => a.override),
    };
  });
  return {
    id,
    startedAt: rows.length ? rows[0].ts || 0 : 0,
    endedAt: rows.length ? rows[rows.length - 1].ts || 0 : 0,
    results,
    bestClips: {},
    recovered: true,
  };
}

/** Groups stored tries whose session has no row: [{ id, attempts, lastTs }], newest first. */
export function orphanGroups(attempts, sessionIds) {
  const known = sessionIds instanceof Set ? sessionIds : new Set(sessionIds || []);
  const groups = new Map();
  for (const a of attempts || []) {
    if (!a || !a.sessionId || known.has(a.sessionId)) continue;
    if (!groups.has(a.sessionId)) groups.set(a.sessionId, { id: a.sessionId, attempts: [], lastTs: 0 });
    const g = groups.get(a.sessionId);
    g.attempts.push(a);
    g.lastTs = Math.max(g.lastTs, a.ts || 0);
  }
  return [...groups.values()].sort((a, b) => b.lastTs - a.lastTs);
}

/**
 * Sends every session waiting in the outbox (sent: false with an `outbox` upload), oldest
 * first, under the phone's current family code. Stops at the first failure (offline).
 * A session without an outbox (the parent said "don't send", or never answered) is never
 * sent automatically.
 * @param list () → Promise<session rows>
 * @param post (payload) → Promise<{ id } | null>   (api.js postSession)
 * @param markSent (id) → Promise
 * @param family () → the current family code (it may change after a code collision)
 * @returns { pending, sent, failed }
 */
export async function flushOutbox({ list, post, markSent, family = () => null }) {
  const rows = ((await list()) || [])
    .filter((r) => r && !r.sent && r.outbox && typeof r.outbox === 'object')
    .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  let sent = 0;
  for (const r of rows) {
    const code = family();
    const res = await post(code ? { ...r.outbox, family: code } : r.outbox);
    if (!res?.id) return { pending: rows.length, sent, failed: rows.length - sent };
    await markSent(r.id);
    sent++;
  }
  return { pending: rows.length, sent, failed: 0 };
}

let running = null;
/** flushOutbox, but never two at once (Home remounts, an 'online' event during a flush). */
export function flushOutboxOnce(opts) {
  if (!running) running = flushOutbox(opts).finally(() => (running = null));
  return running;
}

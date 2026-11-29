// Sessions kept across a reload and the outbox (src/session/recover.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionFromAttempts, orphanGroups, flushOutbox, flushOutboxOnce } from '../src/session/recover.js';

const at = (sessionId, wordId, tryNo, score, ts, extra = {}) => ({ sessionId, wordId, try: tryNo, score, override: false, ts, ...extra });

test('orphanGroups: tries whose session has no row, newest session first', () => {
  const rows = [at('s1', 'a', 1, 50, 10), at('s2', 'a', 1, 60, 30), at('s2', 'b', 1, 70, 40), at('s3', 'a', 1, 80, 20)];
  const g = orphanGroups(rows, new Set(['s3']));
  assert.deepEqual(g.map((x) => [x.id, x.attempts.length]), [['s2', 2], ['s1', 1]]);
});

test('sessionFromAttempts: per word tries, scores in try order, best without overrides', () => {
  const rows = [
    at('s', 'paal', 2, 70, 20),
    at('s', 'paal', 1, 40, 10),
    at('s', 'meen', 1, 100, 30, { override: true, rawScore: 30 }),
  ];
  const s = sessionFromAttempts('s', rows, (id) => ({ label: id.toUpperCase(), emoji: '🙂' }));
  assert.equal(s.id, 's');
  assert.equal(s.recovered, true);
  assert.deepEqual([s.startedAt, s.endedAt], [10, 30]);
  assert.deepEqual(s.results, [
    { wordId: 'paal', label: 'PAAL', emoji: '🙂', tries: 2, scores: [40, 70], best: 70, override: false },
    { wordId: 'meen', label: 'MEEN', emoji: '🙂', tries: 1, scores: [100], best: null, override: true },
  ]);
});

test('flushOutbox sends waiting sessions oldest first under the current family code and marks them sent', async () => {
  const rows = [
    { id: 'b', startedAt: 2, sent: false, outbox: { family: '111111', results: [] } },
    { id: 'a', startedAt: 1, sent: false, outbox: { family: '111111', results: [] } },
    { id: 'c', startedAt: 3, sent: true, outbox: { family: '111111' } },
    { id: 'd', startedAt: 4, sent: false }, // the parent did not ask to send it: never sent automatically
  ];
  const posted = [];
  const marked = [];
  const r = await flushOutbox({
    list: async () => rows,
    post: async (p) => (posted.push(p), { id: `srv-${posted.length}` }),
    markSent: async (id) => marked.push(id),
    family: () => '222222',
  });
  assert.deepEqual(r, { pending: 2, sent: 2, failed: 0 });
  assert.deepEqual(marked, ['a', 'b']);
  assert.deepEqual(posted.map((p) => p.family), ['222222', '222222']);
});

test('flushOutbox stops at the first failure and reports what is left', async () => {
  const rows = [
    { id: 'a', startedAt: 1, sent: false, outbox: {} },
    { id: 'b', startedAt: 2, sent: false, outbox: {} },
  ];
  let calls = 0;
  const r = await flushOutbox({ list: async () => rows, post: async () => (++calls, null), markSent: async () => {} });
  assert.deepEqual(r, { pending: 2, sent: 0, failed: 2 });
  assert.equal(calls, 1);
});

test('flushOutboxOnce never runs two flushes at once', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  let lists = 0;
  const opts = { list: async () => (++lists, await gate, []), post: async () => null, markSent: async () => {} };
  const p1 = flushOutboxOnce(opts);
  const p2 = flushOutboxOnce(opts);
  assert.equal(p1, p2);
  release();
  await p1;
  assert.equal(lists, 1);
});

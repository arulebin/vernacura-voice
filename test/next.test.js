// "Practise next" (src/screens/next-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practiseNext } from '../src/screens/next-lib.js';

const row = (wordId, latestBest, sessions = 1) => ({ wordId, latestBest, sessions, lastTs: 1 });

test('suggested words not recorded yet come out to record, in the therapist order', () => {
  const r = practiseNext({ suggested: ['poo', 'amma', 'meen', 'poo'], recordedIds: new Set(['amma']) });
  assert.deepEqual(r.toRecord, ['poo', 'meen']);
});

test('lowest practised words below great, lowest first; unrecorded or unscored ones are left out', () => {
  const progress = [row('a', 80), row('b', 40), row('c', 60), row('d', 20), row('e', null), row('f', 10, 0)];
  const r = practiseNext({ progress, recordedIds: ['a', 'b', 'c', 'e', 'f'] });
  assert.deepEqual(r.lowest, ['b', 'c'], 'd is no longer recorded, a is great, e/f have no score');
});

test('limit and empty input', () => {
  assert.deepEqual(practiseNext(), { toRecord: [], lowest: [] });
  const r = practiseNext({ suggested: ['a', 'b', 'c', 'd'], limit: 2 });
  assert.deepEqual(r.toRecord, ['a', 'b']);
});

// Progress helpers (src/screens/progress-lib.js): local-date bucketing, the 5-week calendar,
// per-word best-per-session, sparkline geometry and the therapist trend summaries.
// Dates are built with the local-time Date constructor so the tests pass in any time zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toMs,
  localDayKey,
  startOfLocalDay,
  startOfLocalWeek,
  addLocalDays,
  practiceDaySet,
  calendarWeeks,
  wordProgress,
  orderWithSuggested,
  sparklinePath,
  familyTrend,
  sessionsPerWeek,
  latestNote,
} from '../src/screens/progress-lib.js';

const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

test('toMs reads ms, Date and ISO strings; rejects junk', () => {
  assert.equal(toMs(5), 5);
  assert.equal(toMs(new Date(7)), 7);
  assert.equal(toMs('1970-01-01T00:00:00.010Z'), 10);
  assert.equal(toMs('nope'), null);
  assert.equal(toMs(null), null);
  assert.equal(toMs(NaN), null);
});

test('localDayKey buckets by the local calendar day, zero-padded', () => {
  assert.equal(localDayKey(at(2026, 3, 5, 0, 1)), '2026-03-05');
  assert.equal(localDayKey(at(2026, 3, 5, 23, 59)), '2026-03-05');
  assert.equal(localDayKey(at(2026, 12, 31, 23, 59)), '2026-12-31');
  assert.notEqual(localDayKey(at(2026, 3, 5, 23, 59)), localDayKey(at(2026, 3, 6, 0, 0)));
});

test('week starts on Monday at local midnight', () => {
  // 2026-11-29 is a Sunday; its week started Monday 2026-11-23.
  assert.equal(startOfLocalWeek(at(2026, 11, 29, 20)), at(2026, 11, 23, 0));
  assert.equal(startOfLocalWeek(at(2026, 11, 23, 0)), at(2026, 11, 23, 0));
  assert.equal(startOfLocalWeek(at(2026, 11, 30, 9)), at(2026, 11, 30, 0));
  assert.equal(startOfLocalDay(at(2026, 11, 29, 20)), at(2026, 11, 29, 0));
  assert.equal(addLocalDays(at(2026, 2, 27, 15), 2), at(2026, 3, 1, 0));
});

test('practiceDaySet counts only scored attempts, optionally since a date', () => {
  const attempts = [
    { wordId: 'amma', score: 60, ts: at(2026, 11, 20, 9) },
    { wordId: 'amma', score: 70, ts: at(2026, 11, 20, 18) },
    { wordId: 'paal', score: null, ts: at(2026, 11, 21) },
    { wordId: 'paal', score: 100, override: true, ts: at(2026, 11, 22) },
    { wordId: 'poo', score: 40, ts: at(2026, 10, 1) },
    null,
  ];
  assert.deepEqual([...practiceDaySet(attempts)].sort(), ['2026-10-01', '2026-11-20', '2026-11-22']);
  assert.deepEqual([...practiceDaySet(attempts, at(2026, 11, 1, 0))].sort(), ['2026-11-20', '2026-11-22']);
  assert.equal(practiceDaySet([]).size, 0);
});

test('calendarWeeks: 5 Monday-first weeks ending this week, with goal 5 of 7', () => {
  const now = at(2026, 11, 26, 10); // Thursday
  const practised = new Set(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-10-27']);
  const weeks = calendarWeeks({ now, weeks: 5, practised });
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every((w) => w.days.length === 7));
  assert.equal(weeks[0].days[0].key, '2026-10-26', 'first Monday is four weeks before this one');
  assert.equal(weeks[4].days[0].key, '2026-11-23');
  assert.equal(weeks[4].days[6].key, '2026-11-29');
  assert.equal(weeks[0].count, 1);
  assert.equal(weeks[0].goalMet, false);
  // 27 Nov is in the future but was "practised" in the set: it still counts (clock skew safe).
  assert.equal(weeks[4].count, 5);
  assert.equal(weeks[4].goalMet, true);
  const today = weeks[4].days.find((d) => d.today);
  assert.equal(today.key, '2026-11-26');
  assert.equal(today.future, false);
  assert.equal(weeks[4].days[4].future, true);
  assert.equal(weeks[4].days[3].day, 26);
  assert.equal(weeks[4].days[3].month, 10, 'month is 0-based like Date');
});

test('calendarWeeks accepts an array and defaults to nothing practised', () => {
  const weeks = calendarWeeks({ now: at(2026, 1, 1), weeks: 2, practised: ['2025-12-29'] });
  assert.equal(weeks[1].days[0].key, '2025-12-29', 'week crossing the new year');
  assert.equal(weeks[1].count, 1);
  assert.equal(calendarWeeks({ now: at(2026, 1, 1) }).reduce((n, w) => n + w.count, 0), 0);
});

test('wordProgress: best per session, overrides ignored, uncertain counted', () => {
  const attempts = [
    { sessionId: 's1', wordId: 'amma', score: 40, ts: at(2026, 11, 1, 10) },
    { sessionId: 's1', wordId: 'amma', score: 55, uncertain: true, ts: at(2026, 11, 1, 10, 1) },
    { sessionId: 's2', wordId: 'amma', score: 70, ts: at(2026, 11, 3) },
    { sessionId: 's2', wordId: 'amma', score: 100, override: true, ts: at(2026, 11, 3, 12, 1) },
    { sessionId: 's3', wordId: 'amma', score: 100, override: true, ts: at(2026, 11, 5) },
    { sessionId: 's2', wordId: 'paal', score: 80, uncertain: true, ts: at(2026, 11, 3, 12, 2) },
    { sessionId: 's1', wordId: '', score: 80, ts: at(2026, 11, 1) },
  ];
  const p = wordProgress(attempts);
  assert.deepEqual(p.map((x) => x.wordId), ['amma', 'paal'], 'most recently practised first');
  const amma = p[0];
  assert.deepEqual(amma.points.map((x) => [x.sessionId, x.best]), [['s1', 55], ['s2', 70]]);
  assert.equal(amma.latestBest, 70);
  assert.equal(amma.sessions, 3, 'override-only session still counts as practised');
  assert.equal(amma.uncertain, 1);
  assert.equal(amma.attempts, 5);
  assert.equal(p[1].uncertain, 1);
  assert.equal(p[1].latestBest, 80);
  assert.deepEqual(wordProgress([]), []);
  assert.deepEqual(wordProgress(null), []);
});

test('wordProgress orders points by time even when attempts arrive out of order', () => {
  const p = wordProgress([
    { sessionId: 'b', wordId: 'poo', score: 90, ts: at(2026, 11, 10) },
    { sessionId: 'a', wordId: 'poo', score: 30, ts: at(2026, 11, 2) },
  ]);
  assert.deepEqual(p[0].points.map((x) => x.best), [30, 90]);
  assert.equal(p[0].latestBest, 90);
});

test('orderWithSuggested puts therapist words first, adding empty ones', () => {
  const progress = wordProgress([
    { sessionId: 's1', wordId: 'amma', score: 50, ts: at(2026, 11, 1) },
    { sessionId: 's2', wordId: 'paal', score: 60, ts: at(2026, 11, 2) },
  ]);
  const out = orderWithSuggested(progress, ['amma', 'meen', 'amma', 7]);
  assert.deepEqual(out.map((x) => [x.wordId, x.suggested]), [['amma', true], ['meen', true], ['paal', false]]);
  assert.equal(out[1].sessions, 0);
  assert.deepEqual(out[1].points, []);
  assert.deepEqual(orderWithSuggested(progress, null).map((x) => x.wordId), ['paal', 'amma']);
});

test('sparklinePath maps 0..100 onto the box and breaks at gaps', () => {
  const { d, points } = sparklinePath([0, 50, 100], { width: 104, height: 54, pad: 2 });
  assert.equal(d, 'M2 52 L52 27 L102 2');
  assert.equal(points.length, 3);
  assert.deepEqual(points[2], { x: 102, y: 2, v: 100, i: 2 });

  const gap = sparklinePath([10, null, 30, 40], { width: 32, height: 12, pad: 1 });
  assert.equal(gap.d.split('M').length - 1, 2, 'a null starts a new segment');
  assert.equal(gap.points.length, 3);

  const one = sparklinePath([80], { width: 100, height: 20, pad: 0 });
  assert.equal(one.d, 'M50 4');
  assert.equal(sparklinePath([]).d, '');
  assert.equal(sparklinePath([150], { width: 10, height: 10, pad: 0 }).points[0].y, 0, 'clamped to max');
});

const famSessions = [
  {
    id: 'b',
    family: '123456',
    startedAt: '2026-11-20T10:00:00.000Z',
    results: [
      { wordId: 'amma', label: 'அம்மா', emoji: '👩', best: 80 },
      { wordId: 'paal', label: 'பால்', best: null, override: true },
    ],
    transcript: '',
    hasNote: true,
  },
  {
    id: 'a',
    family: '123456',
    startedAt: at(2026, 11, 10, 9),
    results: [{ wordId: 'amma', best: 50 }, { wordId: 'poo', best: 65 }],
    transcript: 'நல்லா பண்ணான்',
  },
  {
    id: 'c',
    family: '123456',
    startedAt: null,
    createdAt: '2026-11-25T08:00:00.000Z',
    results: [{ wordId: 'paal', best: 90 }],
    transcript: '  ',
    hasNote: false,
  },
];

test('familyTrend: shared session axis, best per session, latest first', () => {
  const tr = familyTrend(famSessions);
  assert.deepEqual(tr.sessions.map((s) => s.id), ['a', 'b', 'c'], 'oldest first, createdAt as fallback');
  const by = Object.fromEntries(tr.words.map((w) => [w.wordId, w]));
  assert.deepEqual(by.amma.points.map((p) => [p.i, p.best]), [[0, 50], [1, 80]]);
  assert.equal(by.amma.first, 50);
  assert.equal(by.amma.latest, 80);
  assert.equal(by.amma.label, 'அம்மா');
  assert.equal(by.paal.count, 2, 'override-only session still counts');
  assert.deepEqual(by.paal.points.map((p) => p.i), [2]);
  assert.equal(tr.words[0].wordId, 'paal', 'most recently practised first');
  assert.deepEqual(familyTrend(null), { sessions: [], words: [] });
});

test('sessionsPerWeek counts sessions in each local week', () => {
  const now = at(2026, 11, 26);
  const weeks = sessionsPerWeek(
    [{ startedAt: at(2026, 11, 24) }, { startedAt: at(2026, 11, 25) }, { startedAt: at(2026, 11, 17) }, { startedAt: at(2025, 1, 1) }, {}],
    { now, weeks: 3 },
  );
  assert.deepEqual(weeks.map((w) => w.count), [0, 1, 2]);
  assert.equal(weeks[2].start, at(2026, 11, 23, 0));
});

test('latestNote picks the newest session with a voice note or transcript', () => {
  assert.equal(latestNote(famSessions).id, 'b');
  assert.equal(latestNote([famSessions[1]]).id, 'a');
  assert.equal(latestNote([famSessions[2]]), null, 'whitespace transcript is no note');
  assert.equal(latestNote([]), null);
});

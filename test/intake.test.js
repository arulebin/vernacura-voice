// The intake screening (src/data/intake.js): which questions are asked, every routing branch
// of routeIntake (red flags first, the hearing advice, each suggested starting point), the
// stored result, and that every question can be spoken in Tamil and English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QUESTIONS,
  STARTS,
  ADVICE,
  INTAKE_KEY,
  INTAKE_VERSION,
  visibleQuestions,
  pruneAnswers,
  answerFromCommand,
  ageBandOf,
  mayBeAtLeast,
  routeIntake,
  saveIntake,
  getIntake,
  clearIntake,
  intakeSummary,
  startLine,
  questionById,
} from '../src/data/intake.js';
import { PHRASES } from '../src/data/phrases.js';
import { CATEGORIES, LEVELS, wordsBy } from '../src/data/words.js';
import { LEXICON } from '../src/voice/commands.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ids = (qs) => qs.map((q) => q.id);

/** A typical child who needs no referral: speaks, joins words, understood by all. */
const typical = (extra = {}) => ({
  ageYears: 4,
  c_first_words: 'by18m',
  c_phrases: 'often',
  c_understand: 'yes',
  c_who: 'everyone',
  c_hearing: 'yes',
  c_lost: 'no',
  ...extra,
});

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

// ---------- questions ----------

test('every question has Tamil and English text, options in both languages, and a phrase id', () => {
  assert.ok(QUESTIONS.length >= 5);
  const seen = new Set();
  for (const q of QUESTIONS) {
    assert.ok(!seen.has(q.id), `duplicate ${q.id}`);
    seen.add(q.id);
    assert.match(q.ta, /[஀-௿]/, `${q.id} Tamil`);
    assert.ok(q.en && q.en.trim(), `${q.id} English`);
    assert.ok(PHRASES[q.phrase], `${q.id}: phrase ${q.phrase} missing from phrases.js`);
    assert.equal(q.ta, PHRASES[q.phrase].ta, `${q.id} Tamil matches the spoken line`);
    assert.equal(q.en, PHRASES[q.phrase].en, `${q.id} English matches the spoken line`);
    assert.ok(q.options.length >= 3 && q.options.length <= 5, `${q.id} has 3-5 answers`);
    for (const o of q.options) {
      assert.ok(o.value && o.ta.trim() && o.en.trim(), `${q.id}.${o.value}`);
    }
  }
});

test('every intake phrase has a Tamil and an English mp3', () => {
  const phraseIds = Object.keys(PHRASES).filter((id) => id.startsWith('intake_'));
  for (const q of QUESTIONS) assert.ok(phraseIds.includes(q.phrase), q.phrase);
  for (const id of ['intake_intro', 'intake_doctor', 'intake_hearing_test', 'intake_done']) {
    assert.ok(phraseIds.includes(id), id);
  }
  for (const id of phraseIds) {
    for (const file of [join(root, 'public', 'audio', `${id}.mp3`), join(root, 'public', 'audio', 'en', `${id}.mp3`)]) {
      assert.ok(existsSync(file), `missing ${file}`);
      const size = statSync(file).size;
      assert.ok(size > 1000 && size < 200000, `${file} is ${size} bytes`);
    }
  }
});

test('yes/no questions map spoken yes and no to real answers', () => {
  const voiced = QUESTIONS.filter((q) => q.voice);
  assert.ok(voiced.length >= 3);
  for (const q of voiced) {
    for (const cmd of ['yes', 'no']) {
      const v = answerFromCommand(q, cmd);
      assert.ok(q.options.some((o) => o.value === v), `${q.id} ${cmd} → ${v}`);
      assert.ok(LEXICON[cmd].length > 0);
    }
  }
  assert.equal(answerFromCommand(questionById('c_lost'), 'yes'), 'yes');
  assert.equal(answerFromCommand(questionById('c_phrases'), 'no'), 'notyet');
  assert.equal(answerFromCommand(questionById('c_who'), 'yes'), null, 'not a yes/no question');
  assert.equal(answerFromCommand(questionById('c_lost'), null), null);
  // Spoken Tamil yes / no are in the command lexicon.
  for (const w of ['சரி', 'ஆமா']) assert.ok(LEXICON.yes.includes(w), w);
  assert.ok(LEXICON.no.includes('இல்ல'));
});

test('5 to 7 questions: age only when unknown, two-word phrases only up to age 5', () => {
  assert.deepEqual(ids(visibleQuestions({ ageYears: 3 })), [
    'c_first_words',
    'c_phrases',
    'c_understand',
    'c_who',
    'c_hearing',
    'c_lost',
  ]);
  assert.ok(!ids(visibleQuestions({ ageYears: 6 })).includes('c_phrases'));
  assert.ok(!ids(visibleQuestions({ ageYears: 7 })).includes('c_phrases'), '7 means 7+');
  assert.equal(visibleQuestions({ ageYears: 6 }).length, 5);
  // Unknown age: the age is asked first; phrases stay until the age rules them out.
  assert.deepEqual(ids(visibleQuestions({})).slice(0, 2), ['c_age', 'c_first_words']);
  assert.equal(visibleQuestions({}).length, 7);
  assert.ok(ids(visibleQuestions({ c_age: '5to7' })).includes('c_phrases'), '5 to 7 may be 5');
  assert.ok(!ids(visibleQuestions({ c_age: '8plus' })).includes('c_phrases'));
  for (const a of [{}, { ageYears: 2 }, { ageYears: 7 }, { c_age: '8plus' }, { c_age: '2' }]) {
    const n = visibleQuestions(a).length;
    assert.ok(n >= 5 && n <= 7, `${JSON.stringify(a)}: ${n}`);
  }
});

test('pruneAnswers drops answers to questions no longer asked', () => {
  const a = pruneAnswers({ ageYears: 7, c_phrases: 'notyet', c_age: '2', c_lost: 'no', junk: 1 });
  assert.deepEqual(a, { ageYears: 7, c_lost: 'no' });
});

test('age bands and the "may be at least" rule (unknown age refers)', () => {
  assert.equal(ageBandOf(2), '2');
  assert.equal(ageBandOf(4), '3to4');
  assert.equal(ageBandOf(7), '5to7');
  assert.equal(ageBandOf(9), '8plus');
  assert.equal(ageBandOf(null), null);
  assert.equal(mayBeAtLeast({}, 4), true);
  assert.equal(mayBeAtLeast({ ageYears: 3 }, 4), false);
  assert.equal(mayBeAtLeast({ c_age: '3to4' }, 4), true);
  assert.equal(mayBeAtLeast({ c_age: '2' }, 3), false);
});

// ---------- routing: red flags ----------

test('a typical child: no flags, little sentences', () => {
  const r = routeIntake(typical());
  assert.deepEqual(r.flags, []);
  assert.equal(r.doctorFirst, false);
  assert.equal(r.start, 'sentences1');
  assert.deepEqual(r.level, { category: 'sentences', level: 1 });
  assert.deepEqual(r.message, startLine('sentences1'));
  assert.equal(r.message.en, 'Suggested start: little sentences');
});

test('lost words or skills: urgent, doctor first, and it wins the message', () => {
  const r = routeIntake(typical({ c_lost: 'yes', c_hearing: 'no' }));
  assert.deepEqual(r.flags, ['urgent', 'hearing']);
  assert.equal(r.doctorFirst, true);
  assert.equal(r.message.en, ADVICE.urgent.en);
  assert.deepEqual(
    r.advice.map((a) => a.flag),
    ['urgent', 'hearing'],
  );
  // The app can still be used for practice: a start is always suggested.
  assert.ok(STARTS[r.start]);
});

test('not sure about lost skills: doctor (the safer reading)', () => {
  const r = routeIntake(typical({ c_lost: 'unsure' }));
  assert.deepEqual(r.flags, ['doctor']);
  assert.equal(r.doctorFirst, true);
  assert.equal(r.message.en, ADVICE.doctor.en);
});

test('other red flags: speech later than expected for the age → doctor', () => {
  // No first words at 2 or older.
  assert.ok(routeIntake(typical({ ageYears: 2, c_first_words: 'notyet' })).flags.includes('doctor'));
  // No two-word phrases at 3 or older, but not at 2.
  assert.ok(routeIntake(typical({ ageYears: 3, c_phrases: 'notyet' })).flags.includes('doctor'));
  assert.ok(!routeIntake(typical({ ageYears: 2, c_phrases: 'notyet' })).flags.includes('doctor'));
  // Only family understands: at 4 or older, not at 3.
  assert.ok(routeIntake(typical({ ageYears: 4, c_who: 'family_only' })).flags.includes('doctor'));
  assert.ok(!routeIntake(typical({ ageYears: 3, c_who: 'family_only' })).flags.includes('doctor'));
  // Even family understands only a little: at any age.
  assert.ok(routeIntake(typical({ ageYears: 2, c_who: 'few' })).flags.includes('doctor'));
  // Does not follow a simple instruction.
  assert.ok(routeIntake(typical({ c_understand: 'no' })).flags.includes('doctor'));
  assert.ok(!routeIntake(typical({ c_understand: 'sometimes' })).flags.includes('doctor'));
  // An unknown age applies the age cut-offs (refer rather than reassure).
  const noAge = typical({ c_who: 'family_only' });
  delete noAge.ageYears;
  assert.ok(routeIntake({ ...noAge, c_age: '3to4' }).flags.includes('doctor'), '3 to 4 may be 4');
});

test('hearing: not turning to name or sounds, or a hearing worry → hearing test', () => {
  for (const v of ['sometimes', 'no', 'worry']) {
    const r = routeIntake(typical({ c_hearing: v }));
    assert.deepEqual(r.flags, ['hearing'], v);
    assert.equal(r.doctorFirst, false, 'a referral: practice can start');
    assert.equal(r.message.en, ADVICE.hearing.en);
    assert.equal(r.start, 'sentences1', 'the start still comes from the speech answers');
  }
  assert.deepEqual(routeIntake(typical({ c_hearing: 'yes' })).flags, []);
});

test('doctor and hearing together: doctor first, hearing listed as well', () => {
  const r = routeIntake(typical({ c_who: 'few', c_hearing: 'sometimes' }));
  assert.deepEqual(r.flags, ['doctor', 'hearing']);
  assert.equal(r.message.en, ADVICE.doctor.en);
});

// ---------- routing: suggested starting points ----------

test('very few words → early sounds (sounds, level 1)', () => {
  for (const a of [
    typical({ ageYears: 2, c_first_words: 'notyet' }),
    typical({ ageYears: 2, c_phrases: 'notyet' }),
    typical({ c_who: 'few' }),
  ]) {
    const r = routeIntake(a);
    assert.equal(r.stage, 1);
    assert.equal(r.start, 'sounds1');
    assert.deepEqual(r.level, { category: 'sounds', level: 1 });
  }
});

test('some joining or partly understood → first words (words, level 1)', () => {
  for (const a of [
    typical({ c_phrases: 'sometimes' }),
    typical({ c_who: 'family' }),
    typical({ ageYears: 3, c_who: 'family_only' }),
    typical({ c_understand: 'no' }),
  ]) {
    const r = routeIntake(a);
    assert.equal(r.stage, 2, JSON.stringify(a));
    assert.deepEqual(r.level, { category: 'words', level: 1 });
  }
});

test('joining words, or older children → little sentences; not sure → harder words', () => {
  assert.equal(routeIntake(typical({ c_phrases: 'often' })).start, 'sentences1');
  // Age 6: the two-word question is not asked; a typical older child starts with sentences.
  const older = typical({ ageYears: 6 });
  delete older.c_phrases;
  assert.equal(routeIntake(older).start, 'sentences1');
  // Not sure whether the child joins words: the gentler of the two.
  const r = routeIntake(typical({ c_phrases: 'unsure' }));
  assert.equal(r.stage, 3);
  assert.equal(r.start, 'words2');
  assert.deepEqual(r.level, { category: 'words', level: 2 });
});

test('every suggested start is a real category and level with practice items', () => {
  const cats = CATEGORIES.map((c) => c.id);
  for (const [id, s] of Object.entries(STARTS)) {
    assert.ok(cats.includes(s.category), id);
    assert.ok(LEVELS.includes(s.level), id);
    assert.ok(wordsBy(s.category, s.level).length > 0, `${id} has items`);
    assert.ok(s.ta && s.en, id);
  }
});

test('routeIntake never throws on empty or odd input', () => {
  for (const a of [undefined, null, {}, { c_lost: 'maybe' }, { ageYears: 'x' }]) {
    const r = routeIntake(a);
    assert.ok(Array.isArray(r.flags));
    assert.ok(STARTS[r.start]);
    assert.ok(r.message.ta && r.message.en);
  }
});

// ---------- stored result ----------

test('saveIntake / getIntake round-trip in vernacura.intake', () => {
  const storage = memoryStorage();
  assert.equal(getIntake(storage), null);
  const now = new Date('2026-11-29T10:00:00Z');
  const rec = saveIntake(typical({ c_hearing: 'no', extra: 'x' }), storage, now);
  assert.equal(rec.version, INTAKE_VERSION);
  assert.equal(rec.at, now.toISOString());
  assert.equal(rec.answers.extra, undefined, 'only real answers are kept');
  const raw = JSON.parse(storage.getItem(INTAKE_KEY));
  assert.deepEqual(Object.keys(raw).sort(), ['answers', 'at', 'route', 'version']);
  const back = getIntake(storage);
  assert.deepEqual(back.answers, rec.answers);
  assert.deepEqual(back.route.flags, ['hearing']);
  assert.equal(back.route.start, 'sentences1');
  clearIntake(storage);
  assert.equal(getIntake(storage), null);
});

test('getIntake ignores bad or old records', () => {
  const storage = memoryStorage();
  for (const v of ['nope', '{}', JSON.stringify({ version: 0, answers: {}, at: '2026-11-29' }), JSON.stringify({ version: 1, answers: {}, at: 'x' })]) {
    storage.setItem(INTAKE_KEY, v);
    assert.equal(getIntake(storage), null, v);
  }
  assert.equal(getIntake(null), null);
});

test('intakeSummary: the one line for the last setup screen', () => {
  assert.equal(intakeSummary(null), null);
  const sounds = routeIntake(typical({ ageYears: 2, c_first_words: 'notyet' }));
  assert.equal(intakeSummary(sounds).en, 'Suggested start: early sounds · see a doctor');
  const ok = { route: routeIntake(typical()) };
  assert.equal(intakeSummary(ok).en, 'Suggested start: little sentences');
  assert.match(intakeSummary(ok).ta, /சின்ன வாக்கியங்கள்/);
  assert.equal(intakeSummary(routeIntake(typical({ c_hearing: 'no' }))).en, 'Suggested start: little sentences · hearing test');
});

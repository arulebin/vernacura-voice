// The practice content: sounds, picture words and little sentences (src/data/words.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, CATEGORIES, LEVELS, wordById, wordsBy, categoryOf, suggestedFirst } from '../src/data/words.js';

const ID_RE = /^[a-z0-9_-]{1,40}$/; // the server's WORD_ID_RE
const TAMIL = /[஀-௿]/;
const FIRST_20 = [
  'amma', 'appa', 'paal', 'paappa', 'maamaa', 'poo', 'pandhu', 'meen', 'bus', 'vaa',
  'thanni', 'naai', 'poonai', 'maadu', 'thaathaa', 'paatti', 'kaakkaa', 'kaar', 'aappil', 'muttai',
];
const SAMPLE_FAMILY = ['amma', 'appa', 'paal', 'poo', 'meen']; // src/data/sample.js SAMPLE_WORD_IDS

test('ids are unique and match the server id pattern', () => {
  const ids = WORDS.map((w) => w.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id');
  for (const id of ids) assert.match(id, ID_RE, id);
});

test('the first 20 starter words keep their ids, order and fields', () => {
  assert.deepEqual(WORDS.slice(0, 20).map((w) => w.id), FIRST_20);
  assert.deepEqual(
    { ...wordById('paal'), hint: undefined },
    { id: 'paal', ta: 'பால்', roman: 'paal', en: 'milk', emoji: '🥛', level: 1, category: 'words', hint: undefined },
  );
  assert.equal(wordById('meen').ta, 'மீன்');
  assert.equal(wordById('thanni').level, 2);
});

test('every id used by the sample family exists, as a picture word', () => {
  for (const id of SAMPLE_FAMILY) {
    assert.ok(wordById(id), id);
    assert.equal(wordById(id).category, 'words', id);
  }
});

test('required fields per item, by category', () => {
  const catIds = CATEGORIES.map((c) => c.id);
  for (const w of WORDS) {
    assert.ok(catIds.includes(w.category), `${w.id}: category`);
    assert.ok(typeof w.ta === 'string' && w.ta.trim() && TAMIL.test(w.ta), `${w.id}: Tamil text`);
    assert.ok(typeof w.roman === 'string' && w.roman.trim(), `${w.id}: roman`);
    assert.ok(typeof w.en === 'string' && w.en.trim(), `${w.id}: en`);
    assert.ok(typeof w.emoji === 'string' && w.emoji.trim(), `${w.id}: emoji`);
    assert.ok(LEVELS.includes(w.level), `${w.id}: level`);
    if (w.hint) assert.ok(w.hint.ta.trim() && w.hint.en.trim() && TAMIL.test(w.hint.ta), `${w.id}: hint`);
    if (w.alt) assert.ok(Array.isArray(w.alt) && w.alt.every((a) => TAMIL.test(a)), `${w.id}: alt`);
    if (w.category === 'sounds') {
      assert.ok(w.glyph && TAMIL.test(w.glyph), `${w.id}: a sound shows a big letter`);
      assert.equal(w.glyph, w.ta, `${w.id}: glyph is the sound`);
      assert.ok(!/\s/.test(w.ta), `${w.id}: one sound, no spaces`);
    } else {
      assert.equal(w.glyph, undefined, `${w.id}: only sounds have a glyph`);
    }
    if (w.category === 'sentences') {
      assert.equal(w.ta.trim().split(/\s+/).length, 2, `${w.id}: a two-word sentence`);
    }
  }
});

test('no Tamil item appears twice within a category', () => {
  for (const c of CATEGORIES) {
    const ta = wordsBy(c.id).map((w) => w.ta);
    assert.equal(new Set(ta).size, ta.length, c.id);
  }
});

test('categories, counts and levels', () => {
  assert.deepEqual(CATEGORIES.map((c) => c.id), ['sounds', 'words', 'sentences']);
  for (const c of CATEGORIES) assert.ok(TAMIL.test(c.ta) && c.en, c.id);
  assert.equal(wordsBy('words').length, 65);
  assert.equal(wordsBy('sounds').length, 16);
  assert.equal(wordsBy('sentences').length, 11);
  assert.equal(wordsBy('words').length + wordsBy('sounds').length + wordsBy('sentences').length, WORDS.length);
  for (const c of CATEGORIES) {
    assert.ok(wordsBy(c.id, 1).length > 0 && wordsBy(c.id, 2).length > 0, `${c.id} has both levels`);
    assert.equal(wordsBy(c.id, 1).length + wordsBy(c.id, 2).length, wordsBy(c.id).length);
    assert.ok(wordsBy(c.id, 2).every((w) => w.level === 2));
  }
  assert.deepEqual(wordsBy('nope'), []);
});

test('sounds run in developmental order: vowels, early syllables, then the late sounds', () => {
  const ta = wordsBy('sounds').map((w) => w.ta);
  assert.deepEqual(ta.slice(0, 6), ['அ', 'ஆ', 'இ', 'உ', 'மா', 'பா']);
  assert.ok(ta.indexOf('வா') < ta.indexOf('சா'));
  const levels = wordsBy('sounds').map((w) => w.level);
  assert.deepEqual(levels, [...levels].sort(), 'level 1 sounds before level 2');
  // a sound and the picture word வா (come) are different items
  assert.notEqual(wordById('vaa').category, wordById('sound_vaa').category);
});

test('categoryOf treats a word without a category as a picture word', () => {
  assert.equal(categoryOf({ id: 'x' }), 'words');
  assert.equal(categoryOf(wordById('sound_maa')), 'sounds');
  assert.equal(categoryOf(wordById('paal_kudi')), 'sentences');
});

test('suggestedFirst puts the therapist suggestions first, keeping each group in order', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.deepEqual(suggestedFirst(list, ['d', 'b', 'zz']).map((w) => w.id), ['b', 'd', 'a', 'c']);
  assert.deepEqual(suggestedFirst(list, null).map((w) => w.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(suggestedFirst(list, []).map((w) => w.id), ['a', 'b', 'c', 'd']);
  assert.notEqual(suggestedFirst(list, null), list, 'a copy, not the same array');
});

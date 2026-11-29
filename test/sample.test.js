// Sample family and first-run profile (src/data/sample.js), with fake fetch, storage and store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav, decodeWav } from '../src/audio/wav.js';
import { wordById } from '../src/data/words.js';
import {
  SAMPLE_WORD_IDS,
  SAMPLE_KEY,
  SAMPLE_LENS_KEY,
  CHILD_KEY,
  CONSENT_KEY,
  sampleUrls,
  loadSampleFamily,
  sampleIdsInUse,
  samplePlan,
  SAMPLE_SESSION_WORDS,
  removeSampleFamily,
  isOnboarded,
  markOnboarded,
  cleanName,
  readChild,
  saveChild,
  readConsent,
  hasConsent,
  saveConsent,
  withdrawConsent,
} from '../src/data/sample.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function memoryStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    has: (k) => m.has(k),
  };
}

// Each take a different length: id index * 100 + take number * 10 + 1600 samples.
const lengthFor = (url) => {
  const [, id, n] = url.match(/sample\/(\w+)-(\d)\.wav$/);
  return 1600 + SAMPLE_WORD_IDS.indexOf(id) * 100 + Number(n) * 10;
};

function fakeFetch(fail) {
  return async (url) => {
    if (fail && url.includes(fail)) return { ok: false, status: 404 };
    const pcm = new Float32Array(lengthFor(url)).map((_, i) => Math.sin(i / 8) * 0.3);
    const bytes = encodeWav(pcm, 16000);
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(0) };
  };
}

test('the five sample words exist in the word list', () => {
  assert.deepEqual(SAMPLE_WORD_IDS, ['amma', 'appa', 'paal', 'poo', 'meen']);
  for (const id of SAMPLE_WORD_IDS) assert.ok(wordById(id), id);
});

test('sampleUrls lists two takes per word under the base path', () => {
  const urls = sampleUrls('/app');
  assert.equal(urls.length, 5);
  assert.deepEqual(urls[0], { id: 'amma', urls: ['/app/sample/amma-1.wav', '/app/sample/amma-2.wav'] });
  assert.equal(sampleUrls()[4].urls[1], '/sample/meen-2.wav');
});

test('every sample take is a small 16 kHz mono WAV in public/sample, with a notice', () => {
  for (const { urls } of sampleUrls('/')) {
    for (const url of urls) {
      const file = join(root, 'public', url);
      assert.ok(existsSync(file), `missing ${file}`);
      const bytes = readFileSync(file);
      assert.ok(bytes.length > 2000 && bytes.length < 60000, `${url} is ${bytes.length} bytes`);
      const { pcm, rate } = decodeWav(bytes);
      assert.equal(rate, 16000);
      assert.equal(bytes.readUInt16LE(22), 1, `${url} must be mono`);
      assert.ok(pcm.length / rate > 0.2 && pcm.length / rate < 2.5, `${url} lasts ${pcm.length / rate}s`);
    }
  }
  assert.match(readFileSync(join(root, 'public', 'sample', 'NOTICE.md'), 'utf8'), /not covered by the repository's MIT licence/);
});

test('loadSampleFamily saves both takes per word and marks the sample', async () => {
  const saved = [];
  const storage = memoryStorage();
  const ids = await loadSampleFamily({
    fetchImpl: fakeFetch(),
    save: async (id, label, refs) => saved.push({ id, label, refs }),
    storage,
    base: '/',
  });
  assert.deepEqual(ids, SAMPLE_WORD_IDS);
  assert.equal(saved.length, 5);
  for (const s of saved) {
    assert.equal(s.label, wordById(s.id).ta);
    assert.equal(s.refs.length, 2);
    assert.ok(s.refs[0] instanceof Float32Array);
    assert.equal(s.refs[0].length, lengthFor(`/sample/${s.id}-1.wav`));
    assert.equal(s.refs[1].length, lengthFor(`/sample/${s.id}-2.wav`));
  }
  assert.equal(storage.getItem(SAMPLE_KEY), '1');
  assert.equal(JSON.parse(storage.getItem(SAMPLE_LENS_KEY)).paal, lengthFor('/sample/paal-1.wav'));
});

test('loadSampleFamily saves nothing when a take is missing', async () => {
  const saved = [];
  const storage = memoryStorage();
  await assert.rejects(
    loadSampleFamily({ fetchImpl: fakeFetch('poo-2'), save: async (id) => saved.push(id), storage, base: '/' }),
    /poo-2/,
  );
  assert.equal(saved.length, 0);
  assert.equal(storage.getItem(SAMPLE_KEY), null);
});

test('sampleIdsInUse ignores re-recorded words; removeSampleFamily deletes only the sample ones', async () => {
  const storage = memoryStorage();
  const store = new Map();
  await loadSampleFamily({ fetchImpl: fakeFetch(), save: async (id, label, refs) => store.set(id, refs), storage, base: '/' });
  const words = () =>
    ['amma', 'appa', 'paal', 'poo', 'meen', 'naai'].map((id) => ({ id, refs: store.get(id) || [] }));
  assert.deepEqual(sampleIdsInUse(words(), storage), SAMPLE_WORD_IDS);

  store.set('paal', [new Float32Array(999), new Float32Array(1001)]); // the parent re-recorded பால்
  store.set('naai', [new Float32Array(1600)]); // and recorded a word of their own
  store.delete('poo'); // and deleted பூ
  assert.deepEqual(sampleIdsInUse(words(), storage), ['amma', 'appa', 'meen']);

  const deleted = [];
  const ids = await removeSampleFamily(words(), { del: async (id) => deleted.push(id), storage });
  assert.deepEqual(ids, ['amma', 'appa', 'meen']);
  assert.deepEqual(deleted, ids);
  assert.equal(storage.getItem(SAMPLE_KEY), null);
  assert.equal(storage.getItem(SAMPLE_LENS_KEY), null);
  assert.deepEqual(sampleIdsInUse(words(), storage), []);
});

test('no sample flag means no sample words', () => {
  const words = [{ id: 'amma', refs: [new Float32Array(10)] }];
  assert.deepEqual(sampleIdsInUse(words, memoryStorage()), []);
  assert.deepEqual(sampleIdsInUse(words, null), []);
  assert.deepEqual(sampleIdsInUse(words, memoryStorage({ [SAMPLE_KEY]: '1' })), ['amma']); // no lengths kept
});

test('onboarded flag', () => {
  const s = memoryStorage();
  assert.equal(isOnboarded(s), false);
  markOnboarded(s);
  assert.equal(isOnboarded(s), true);
  assert.equal(s.getItem('vernacura.onboarded'), '1');
});

test('cleanName drops the words around a name', () => {
  assert.equal(cleanName('  கவின் '), 'கவின்');
  assert.equal(cleanName('அவன் பேரு கவின்'), 'கவின்');
  assert.equal(cleanName('my son name is arun kumar.'), 'Arun Kumar');
  assert.equal(cleanName('Kavya'), 'Kavya');
  assert.equal(cleanName(''), '');
  assert.equal(cleanName(null), '');
  assert.ok(cleanName('அ'.repeat(80)).length <= 40);
});

test('saveChild / readChild', () => {
  const s = memoryStorage();
  assert.equal(readChild(s), null);
  assert.deepEqual(saveChild({ name: 'அவ பேரு மீனா', ageYears: 4 }, s), { name: 'மீனா', ageYears: 4 });
  assert.deepEqual(readChild(s), { name: 'மீனா', ageYears: 4 });
  assert.deepEqual(saveChild({ name: 'Arun', ageYears: null }, s), { name: 'Arun' });
  assert.deepEqual(JSON.parse(s.getItem(CHILD_KEY)), { name: 'Arun' });
  assert.equal(saveChild({ name: '  ' }, s), null);
  assert.equal(s.getItem(CHILD_KEY), null);
  s.setItem(CHILD_KEY, '{broken');
  assert.equal(readChild(s), null);
});

test('consent: saved with time, method and version; withdrawn; wrong version ignored', () => {
  const s = memoryStorage();
  assert.equal(hasConsent(s), false);
  const now = new Date('2026-11-29T10:00:00.000Z');
  assert.deepEqual(saveConsent('voice', s, now), { at: '2026-11-29T10:00:00.000Z', method: 'voice', version: 1 });
  assert.deepEqual(readConsent(s), { at: '2026-11-29T10:00:00.000Z', method: 'voice', version: 1 });
  assert.equal(saveConsent('anything', s, now).method, 'tap');
  withdrawConsent(s);
  assert.equal(hasConsent(s), false);
  s.setItem(CONSENT_KEY, JSON.stringify({ at: now.toISOString(), method: 'tap', version: 0 }));
  assert.equal(hasConsent(s), false);
  // What the end-to-end test stores before loading counts as consent.
  s.setItem(CONSENT_KEY, JSON.stringify({ at: new Date().toISOString(), method: 'tap', version: 1 }));
  assert.equal(hasConsent(s), true);
});

test('samplePlan: sample words skip the parent checks; a sample-only session is 3 words', async () => {
  const storage = memoryStorage();
  const store = new Map();
  await loadSampleFamily({ fetchImpl: fakeFetch(), save: async (id, label, refs) => store.set(id, refs), storage, base: '/' });
  const words = () => [...store.entries()].map(([id, refs]) => ({ id, refs }));
  const all = samplePlan(words(), storage);
  assert.deepEqual([...all.sampleIds], SAMPLE_WORD_IDS);
  assert.equal(all.wordsPerSession, SAMPLE_SESSION_WORDS);
  assert.equal(SAMPLE_SESSION_WORDS, 3);

  store.set('naai', [new Float32Array(1600)]); // a word in the parent's own voice
  store.set('paal', [new Float32Array(999)]); // and பால் re-recorded
  const mixed = samplePlan(words(), storage);
  assert.deepEqual([...mixed.sampleIds], ['amma', 'appa', 'poo', 'meen']);
  assert.equal(mixed.wordsPerSession, null, 'normal length once the parent has their own words');

  const own = samplePlan([{ id: 'amma', refs: [new Float32Array(10)] }], memoryStorage());
  assert.equal(own.sampleIds.size, 0, 'no sample flag: the e2e path and own recordings keep the checks');
  assert.equal(own.wordsPerSession, null);
  assert.equal(samplePlan([], storage).wordsPerSession, null);
});

test('cleanName cuts a long name on a letter boundary, to the length the input allows', async () => {
  const { cutGraphemes, NAME_MAX } = await import('../src/data/sample.js');
  // கி is two code units (க + the vowel sign ி): a cut must never leave a bare vowel sign.
  const long = 'கி'.repeat(25); // 50 units, one word
  const out = cleanName(long);
  assert.equal(out.length, 40);
  assert.ok(out.endsWith('கி'));
  assert.equal(cutGraphemes('கிகிகி', 5), 'கிகி', 'an odd limit drops the whole last letter');
  const typed = 'அ'.repeat(NAME_MAX); // exactly what the input allows: kept whole
  assert.equal(cleanName(typed), typed);
  assert.equal(cutGraphemes('👍🏽👍🏽', 6), '👍🏽', 'an emoji with its skin tone stays together');
});

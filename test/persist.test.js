// navigator.storage.persist() is asked once (src/store/persist.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askPersistentStorage } from '../src/store/persist.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('asks once, then never again', async () => {
  const storage = memStorage();
  let asked = 0;
  const nav = { storage: { persist: async () => (++asked, true) } };
  assert.equal(await askPersistentStorage({ storage, nav }), true);
  assert.equal(await askPersistentStorage({ storage, nav }), null);
  assert.equal(asked, 1);
});

test('a refusal, an error or no support is ignored', async () => {
  assert.equal(await askPersistentStorage({ storage: memStorage(), nav: { storage: { persist: async () => false } } }), false);
  assert.equal(
    await askPersistentStorage({ storage: memStorage(), nav: { storage: { persist: async () => Promise.reject(new Error('no')) } } }),
    null,
  );
  assert.equal(await askPersistentStorage({ storage: memStorage(), nav: {} }), null);
});

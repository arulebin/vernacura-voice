// Routes in the browser history (src/route.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashFor, routeFromHash, landingRoute, ROUTES } from '../src/route.js';

test('every route round-trips through its hash', () => {
  for (const r of [...ROUTES, 'add:paal', 'add:ka_1']) assert.equal(routeFromHash(hashFor(r)), r, r);
  assert.equal(hashFor('add:paal'), '#/add/paal');
  assert.equal(hashFor('home'), '#/home');
});

test('unknown or malformed hashes name no route', () => {
  for (const h of ['', '#', '#/', '#/nope', '#/add', '#/add/', '#/add/PAAL', '#/home/x', '#/add/a/b', '#/add/<x>']) {
    assert.equal(routeFromHash(h), null, h);
  }
  assert.equal(hashFor('nope'), '#/home');
  assert.equal(routeFromHash('home'), 'home', 'a bare route without # is accepted');
});

test('landing: practice and a summary without its session go home; first run is onboarding', () => {
  assert.equal(landingRoute('practice'), 'home');
  assert.equal(landingRoute('summary'), 'home');
  assert.equal(landingRoute('summary', { hasSession: true }), 'summary');
  assert.equal(landingRoute(null), 'home');
  assert.equal(landingRoute('onboarding'), 'home', 'setup is not reopened once done');
  assert.equal(landingRoute('progress'), 'progress');
  assert.equal(landingRoute('add:paal'), 'add:paal');
  assert.equal(landingRoute('settings', { onboarded: false }), 'onboarding');
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../src/config.js';
import {ExpiringStore, opaqueId} from '../src/store.js';

test('config permits HTTP only for local development and rejects malformed origin', () => {
  assert.equal(loadConfig({}).secureCookies, false);
  assert.throws(() => loadConfig({APP_ORIGIN: 'http://example.com'}));
  assert.throws(() => loadConfig({APP_ORIGIN: 'https://example.com/path'}));
  assert.throws(() => loadConfig({OIDC_ISSUER: 'http://example.com'}));
  assert.throws(() => loadConfig({SESSION_TTL_SECONDS: '-1'}));
  assert.equal(loadConfig({APP_ORIGIN: 'https://example.com'}).secureCookies, true);
});

test('public and confidential clients fail closed until required settings exist', () => {
  const env = {OIDC_ISSUER: 'https://issuer.example', OIDC_CLIENT_ID: 'test-web'};
  assert.equal(loadConfig(env).ready, true);
  assert.equal(loadConfig({...env, OIDC_CLIENT_AUTH: 'confidential'}).ready, false);
  assert.equal(loadConfig({...env, OIDC_CLIENT_AUTH: 'confidential', OIDC_CLIENT_SECRET: 'test-only-secret'}).ready, true);
  assert.equal(loadConfig({...env, OIDC_CLIENT_ID: '<placeholder>'}).ready, false);
});

test('transactions expire, are single-use and store capacity is bounded', () => {
  let now = 100;
  const store = new ExpiringStore(() => now, 1);
  store.set('a', {expiresAt: 200});
  assert.throws(() => store.set('b', {expiresAt: 300}));
  assert.ok(store.take('a'));
  assert.equal(store.take('a'), undefined);
  store.set('b', {expiresAt: 200});
  now = 200;
  assert.equal(store.get('b'), undefined);
  store.set('c', {expiresAt: 300});
  assert.ok(store.get('c'));
});

test('browser binding, state, nonce and verifier use independent unpredictable IDs', () => {
  const values = Array.from({length: 100}, opaqueId);
  assert.equal(new Set(values).size, 100);
  assert.ok(values.every(value => /^[\w-]{43}$/.test(value)));
});

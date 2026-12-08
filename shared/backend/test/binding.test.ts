import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/app.js';
import {readRuntime} from '../src/runtime.js';
import {MfaService} from '../src/mfa-service.js';
import {RestMfaProvider, type Device, type MfaProvider} from '../src/mfa-provider.js';
import type {LoginAttempt, OidcProvider} from '../src/oidc.js';

const base = {POC_PROVIDER: 'onelogin', OIDC_CLIENT_AUTH: 'confidential', OIDC_CLIENT_ID: 'web', OIDC_CLIENT_SECRET: 's', OIDC_ISSUER: 'https://issuer.example'};

async function fixture(env: Record<string, string>, subject: string, lookups: string[] = []) {
  let attempt: LoginAttempt | undefined; const seenUsers: string[] = [];
  const r = readRuntime({...base, ...env});
  const oidc: OidcProvider = {
    begin: async a => { attempt = a; return new URL('https://issuer.example/authorize'); },
    complete: async () => ({subject, displayName: 'T', email: '', issuer: 'https://issuer.example', audience: 'web', authenticatedAt: Date.now(), expiresAt: Date.now() + 60_000, methods: [], idToken: 'i', accessToken: 'a'}),
    end: async () => new URL('https://issuer.example/logout'),
  };
  const d: Device = {id: '1', label: 'P', primary: true, primarySource: 'PROVIDER', methods: ['PUSH', 'TOTP']};
  const provider: MfaProvider = {
    devices: async user => { seenUsers.push(user); return [d]; }, start: async () => ({reference: 'r', result: 'WAITING_FOR_MFA'}), poll: async () => 'APPROVED', verify: async () => 'APPROVED',
    findUserIdByEmail: async email => { lookups.push(email); return email === 'one@example.com' ? '777' : undefined; },
  };
  const server = createApp(r, {oidc, mobile: {verify: async () => { throw new Error('unused'); }}, saml: {begin: async () => '', complete: async () => { throw new Error('unused'); }, metadata: () => ''}, mfa: new MfaService(provider, 6)});
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, init: RequestInit = {}) => fetch(url + path, {redirect: 'manual', ...init});
  const start = await request('/auth/login'); const binding = start.headers.getSetCookie()[0]!.split(';')[0]!;
  const callback = await request(`/auth/callback?code=x&state=${attempt!.state}`, {headers: {cookie: binding}});
  const cookie = callback.headers.getSetCookie().find(c => c.startsWith('final_onelogin_session='))!.split(';')[0]!;
  return {request, cookie, seenUsers, close: () => new Promise<void>(resolve => server.close(() => resolve()))};
}

test('allowlist mode (default) still rejects users that are not in USER_BINDINGS_JSON', async () => {
  const f = await fixture({}, '123456789'); try {
    const s = await (await f.request('/api/session', {headers: {cookie: f.cookie}})).json() as {mapped: boolean};
    assert.equal(s.mapped, false);
    assert.equal((await f.request('/api/devices', {headers: {cookie: f.cookie}})).status, 403);
  } finally { await f.close(); }
});

test('provider-subject mode maps a verified numeric OIDC sub to the OneLogin user ID', async () => {
  const f = await fixture({USER_BINDING_MODE: 'provider-subject'}, '123456789'); try {
    const s = await (await f.request('/api/session', {headers: {cookie: f.cookie}})).json() as {mapped: boolean};
    assert.equal(s.mapped, true);
    assert.equal((await f.request('/api/devices', {headers: {cookie: f.cookie}})).status, 200);
    assert.deepEqual(f.seenUsers, ['123456789']);
  } finally { await f.close(); }
});

test('provider-subject mode refuses non-numeric subjects; explicit bindings take precedence', async () => {
  const odd = await fixture({USER_BINDING_MODE: 'provider-subject'}, 'not-a-onelogin-id'); try {
    assert.equal((await odd.request('/api/devices', {headers: {cookie: odd.cookie}})).status, 403);
  } finally { await odd.close(); }
  const pinned = await fixture({USER_BINDING_MODE: 'provider-subject', USER_BINDINGS_JSON: '{"OIDC:123":"999"}'}, '123'); try {
    await pinned.request('/api/devices', {headers: {cookie: pinned.cookie}}); assert.deepEqual(pinned.seenUsers, ['999']);
  } finally { await pinned.close(); }
});

test('binding mode is validated and only offered for OneLogin', () => {
  assert.equal(readRuntime(base).bindingMode, 'allowlist');
  assert.throws(() => readRuntime({...base, USER_BINDING_MODE: 'everyone'}), /INVALID_USER_BINDING_MODE/);
  assert.throws(() => readRuntime({...base, POC_PROVIDER: 'okta', USER_BINDING_MODE: 'provider-subject'}), /INVALID_USER_BINDING_MODE/);
});

test('SAML email lookup selects only an unambiguous single user and never logs the email', async () => {
  const runtime = readRuntime({...base, MFA_API_ENABLED: 'true', MANAGEMENT_ORIGIN: 'https://tenant.example', MANAGEMENT_ACCESS_TOKEN: 't'});
  const events: string[] = []; let url = '';
  const one = new RestMfaProvider(runtime, async u => { url = String(u); return Response.json([{id: 4242}]); }, e => events.push(e.status));
  assert.equal(await one.findUserIdByEmail('tester@example.com'), '4242');
  assert.match(url, /\/api\/2\/users\?email=tester%40example\.com&fields=id$/);
  const many = new RestMfaProvider(runtime, async () => Response.json([{id: 1}, {id: 2}]));
  assert.equal(await many.findUserIdByEmail('tester@example.com'), undefined);
  assert.equal(await one.findUserIdByEmail('not an email'), undefined);
  const down = new RestMfaProvider(runtime, async () => new Response('', {status: 502}), e => events.push(e.status));
  await assert.rejects(down.findUserIdByEmail('tester@example.com'), /MFA_SERVICE_UNAVAILABLE/);
  assert.doesNotMatch(events.join(' '), /tester|example\.com/);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/app.js';
import {readRuntime} from '../src/runtime.js';
import {MfaService} from '../src/mfa-service.js';
import type {OidcProvider, LoginAttempt} from '../src/oidc.js';
import {ApiError, type Device, type MfaProvider} from '../src/mfa-provider.js';

async function fixture() {
  let attempt: LoginAttempt | undefined;
  const r = readRuntime({POC_PROVIDER: 'okta', OIDC_CLIENT_AUTH: 'confidential', OIDC_CLIENT_ID: 'test-web', OIDC_CLIENT_SECRET: 'test-secret', OIDC_ISSUER: 'https://issuer.example', USER_BINDINGS_JSON: '{"OIDC:test-user":"api-user","OIDC:mobile-sub":"api-user","SAML:saml-user":"api-user"}', SAML_IDP_ISSUER: 'https://saml.example'});
  const oidc: OidcProvider = {
    begin: async a => { attempt = a; return new URL(`https://issuer.example/authorize?state=${a.state}`); },
    complete: async () => ({subject: 'test-user', displayName: 'POC', email: 'private@example.com', issuer: 'https://issuer.example', audience: 'test-web', authenticatedAt: Date.now(), expiresAt: Date.now() + 60_000, methods: ['mfa'], idToken: 'id-private', accessToken: 'access-private', customAttributes: {department: 'Engineering'}}),
    end: async (_token, state) => new URL(`https://issuer.example/logout?state=${state}`),
  };
  const d: Device = {id: 'device', label: 'Device', primary: true, primarySource: 'PROVIDER', methods: ['TOTP', 'PUSH']};
  const provider: MfaProvider = {devices: async () => [d], start: async () => ({reference: 'ref', result: 'WAITING_FOR_MFA'}), poll: async () => 'APPROVED', verify: async () => 'APPROVED'};
  let samlCalls = 0;
  const server = createApp(r, {oidc, mobile: {verify: async h => { if (h !== 'Bearer test-mobile') throw new ApiError('INVALID_ACCESS_TOKEN', 401); return {subject: 'mobile-sub', protocol: 'OIDC', displayName: 'Mobile', expiresAt: Date.now() + 60_000, attributes: {}}; }}, saml: {begin: async relay => `https://saml.example/login?RelayState=${relay}`, complete: async () => { samlCalls++; return {nameID: 'saml-user', nameIDFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified', issuer: 'https://saml.example', department: 'Engineering'}; }, metadata: () => '<EntityDescriptor/>'}, mfa: new MfaService(provider, 6)});
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, init: RequestInit = {}) => fetch(base + path, {redirect: 'manual', ...init});
  const cookie = (res: Response, suffix: string) => res.headers.getSetCookie().find(v => v.startsWith(`final_okta_${suffix}=`))?.split(';')[0] || '';
  const login = async () => {
    const start = await request('/auth/login'), binding = cookie(start, 'login');
    const response = await request(`/auth/callback?code=test&state=${attempt!.state}`, {headers: {cookie: binding}});
    const sessionCookie = cookie(response, 'session');
    const s = await (await request('/api/session', {headers: {cookie: sessionCookie}})).json() as {csrfToken: string};
    return {cookie: sessionCookie, origin: r.oidc.origin, 'x-csrf-token': s.csrfToken};
  };
  const close = () => new Promise<void>(resolve => server.close(() => resolve()));
  return {request, cookie, login, close, attempt: () => attempt!, samlCalls: () => samlCalls};
}
test('Web callback binding, duplicate state and replay cannot grant sessions', async () => {
  const f = await fixture(); try {
    const start = await f.request('/auth/login'), binding = f.cookie(start, 'login'), state = f.attempt().state;
    const wrong = await f.request(`/auth/callback?code=x&state=${state}`); assert.match(wrong.headers.get('location')!, /OIDC_INVALID_CALLBACK/);
    const duplicate = await f.request(`/auth/callback?code=x&state=${state}&state=${state}`, {headers: {cookie: binding}}); assert.match(duplicate.headers.get('location')!, /OIDC_INVALID_CALLBACK/);
    const replay = await f.request(`/auth/callback?code=x&state=${state}`, {headers: {cookie: binding}}); assert.match(replay.headers.get('location')!, /OIDC_INVALID_CALLBACK/);
  } finally { await f.close(); }
});
test('session exposes verified custom attributes without token, email or subject', async () => {
  const f = await fixture(); try {
    const headers = await f.login(); const response = await f.request('/api/session', {headers}); const body = await response.text();
    assert.match(body, /Engineering/); assert.doesNotMatch(body, /id-private|access-private|test-user|private@example/);
    assert.match(response.headers.get('cache-control')!, /no-store/);
  } finally { await f.close(); }
});
test('Web mutation requires Origin/CSRF; Mobile uses bearer and same MFA service', async () => {
  const f = await fixture(); try {
    const headers = await f.login();
    assert.equal((await f.request('/api/actions/demo/prepare', {method: 'POST', headers: {cookie: headers.cookie}})).status, 403);
    const action = await (await f.request('/api/actions/demo/prepare', {method: 'POST', headers})).json() as {actionId: string};
    const transaction = await (await f.request('/api/mfa/transactions', {method: 'POST', headers, body: JSON.stringify({actionId: action.actionId, method: 'TOTP'})})).json() as {transactionId: string};
    const mobile = {authorization: 'Bearer test-mobile'};
    const verified = await f.request(`/api/mfa/transactions/${transaction.transactionId}/verify`, {method: 'POST', headers: mobile, body: '{"otp":"123456"}'}); assert.equal(verified.status, 200);
    const commit = await f.request(`/api/actions/${action.actionId}/commit`, {method: 'POST', headers, body: JSON.stringify({transactionId: transaction.transactionId})}); assert.equal(commit.status, 200);
    const invalid = await f.request('/api/devices', {headers: {...headers, authorization: 'Bearer invalid'}}); assert.equal(invalid.status, 401);
  } finally { await f.close(); }
});
test('SAML RelayState is browser-bound and one-use before assertion verification', async () => {
  const f = await fixture(); try {
    const start = await f.request('/saml/login'), binding = f.cookie(start, 'saml'), relay = new URL(start.headers.get('location')!).searchParams.get('RelayState')!;
    const body = new URLSearchParams({RelayState: relay, SAMLResponse: 'test-signed-response'}).toString();
    const missing = await f.request('/saml/acs', {method: 'POST', body}); assert.match(missing.headers.get('location')!, /SAML_INVALID_RESPONSE/); assert.equal(f.samlCalls(), 0);
    const valid = await f.request('/saml/acs', {method: 'POST', headers: {cookie: binding}, body}); assert.match(valid.headers.get('location')!, /login=success/);
    const replay = await f.request('/saml/acs', {method: 'POST', headers: {cookie: binding}, body}); assert.match(replay.headers.get('location')!, /SAML_INVALID_RESPONSE/); assert.equal(f.samlCalls(), 1);
  } finally { await f.close(); }
});
test('logout clears local session and validates one-use return state', async () => {
  const f = await fixture(); try {
    const headers = await f.login(); const result = await f.request('/auth/logout', {method: 'POST', headers});
    const next = await result.json() as {redirectUrl: string}; const state = new URL(next.redirectUrl).searchParams.get('state')!;
    const logout = await f.request(`/auth/logged-out?state=${state}`, {headers: {cookie: f.cookie(result, 'logout')}}); assert.match(logout.headers.get('location')!, /logout=success/);
    assert.equal((await (await f.request('/api/session', {headers})).json() as {authenticated: boolean}).authenticated, false);
  } finally { await f.close(); }
});
test('session exposes only masked token summaries, never full tokens or raw identifiers', async () => {
  const f = await fixture(); try {
    const headers = await f.login();
    const s = await (await f.request('/api/session', {headers})).json() as {tokens?: {protocol: string; tokens: {label: string; view: {masked: string}}[]}};
    assert.equal(s.tokens?.protocol, 'OIDC');
    assert.deepEqual(s.tokens?.tokens.map(t => t.label), ['ID Token', 'Access Token']);
    const body = JSON.stringify(s);
    assert.doesNotMatch(body, /id-private|access-private|test-user|private@example/);
  } finally { await f.close(); }
});
test('status endpoint requires a session and returns only aggregate, identifier-free data', async () => {
  const f = await fixture(); try {
    assert.equal((await f.request('/api/status')).status, 401);
    const headers = await f.login();
    const action = await (await f.request('/api/actions/demo/prepare', {method: 'POST', headers})).json() as {actionId: string};
    await f.request('/api/mfa/transactions', {method: 'POST', headers, body: JSON.stringify({actionId: action.actionId, method: 'TOTP'})});
    const response = await f.request('/api/status', {headers});
    assert.equal(response.status, 200);
    const status = await response.json() as {sessions: {total: number; oidc: number}; mfa: {actions: {open: number}; transactions: Record<string, number>}};
    assert.equal(status.sessions.oidc, 1);
    assert.equal(status.mfa.actions.open, 1);
    assert.deepEqual(status.mfa.transactions, {'TOTP:WAITING_FOR_MFA': 1});
    assert.doesNotMatch(JSON.stringify(status), new RegExp(`${action.actionId}|test-user|api-user|private@example|id-private|access-private`));
  } finally { await f.close(); }
});

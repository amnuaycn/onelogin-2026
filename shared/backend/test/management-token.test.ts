import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ManagementToken} from '../src/management-token.js';
import {readRuntime} from '../src/runtime.js';
import {RestMfaProvider} from '../src/mfa-provider.js';

const settings = {origin: 'https://tenant.example', clientId: 'api-client', clientSecret: 'api-secret', staticToken: ''};

test('client-credentials token is fetched once, cached, and renewed 5 minutes before expiry', async () => {
  let now = 0, calls = 0; let auth = '', body = '';
  const source = new ManagementToken(settings, async (url, init) => {
    calls++; auth = String(new Headers(init?.headers).get('authorization')); body = String(init?.body);
    assert.equal(String(url), 'https://tenant.example/auth/oauth2/v2/token');
    return Response.json({access_token: `token-${calls}`, expires_in: 36000});
  }, () => now);
  assert.equal(source.renews, true);
  const [a, b] = await Promise.all([source.get(), source.get()]);
  assert.equal(a, 'token-1'); assert.equal(b, 'token-1'); assert.equal(calls, 1);
  assert.equal(auth, `Basic ${Buffer.from('api-client:api-secret').toString('base64')}`);
  assert.deepEqual(JSON.parse(body), {grant_type: 'client_credentials'});
  now = 36000_000 - 5 * 60_000 - 1; assert.equal(await source.get(), 'token-1');
  now += 2; assert.equal(await source.get(), 'token-2');
  source.invalidate(); assert.equal(await source.get(), 'token-3');
});

test('without credentials the static token is used; refresh failures map to stable errors without secrets', async () => {
  const fixed = new ManagementToken({...settings, clientId: '', clientSecret: '', staticToken: 'static'}, async () => { throw new Error('must not fetch'); });
  assert.equal(fixed.renews, false); assert.equal(await fixed.get(), 'static');
  const events: string[] = [];
  const denied = new ManagementToken(settings, async () => Response.json({status: {error: true}}, {status: 401}), Date.now, e => events.push(`${e.event} ${e.status}`));
  await assert.rejects(denied.get(), /MFA_MANAGEMENT_TOKEN_INVALID/);
  const offline = new ManagementToken(settings, async () => { throw new Error('ECONNREFUSED'); }, Date.now, e => events.push(`${e.event} ${e.status}`));
  await assert.rejects(offline.get(), /MFA_SERVICE_UNAVAILABLE/);
  assert.deepEqual(events, ['management_token_refresh_failed http=401', 'management_token_refresh_failed network']);
  assert.doesNotMatch(events.join(' '), /api-secret|api-client/);
});

test('provider replaces a rejected auto-renewed token once, then reports it as invalid', async () => {
  const runtime = readRuntime({POC_PROVIDER: 'onelogin', OIDC_CLIENT_AUTH: 'confidential', MFA_API_ENABLED: 'true', MANAGEMENT_ORIGIN: 'https://tenant.example', MANAGEMENT_CLIENT_ID: 'id', MANAGEMENT_CLIENT_SECRET: 'secret'});
  let issued = 0; const seen: string[] = [];
  const tokens = new ManagementToken({origin: runtime.managementOrigin, clientId: 'id', clientSecret: 'secret', staticToken: ''}, async () => Response.json({access_token: `t${++issued}`, expires_in: 36000}));
  const ok = new RestMfaProvider(runtime, async (_url, init) => { const a = String(new Headers(init?.headers).get('authorization')); seen.push(a); return a === 'Bearer t1' ? new Response('', {status: 401}) : Response.json([]); }, () => {}, tokens);
  assert.deepEqual(await ok.devices('1'), []); assert.deepEqual(seen, ['Bearer t1', 'Bearer t2']);
  const always401 = new RestMfaProvider(runtime, async () => new Response('', {status: 401}), () => {}, tokens);
  await assert.rejects(always401.devices('1'), /MFA_MANAGEMENT_TOKEN_INVALID/);
});

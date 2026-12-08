import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRuntime} from '../src/runtime.js';
import {RestMfaProvider, responseShape, type Device} from '../src/mfa-provider.js';

const device: Device = {id: '10', label: 'test', methods: ['PUSH', 'TOTP'], primary: true, primarySource: 'PROVIDER'};
function runtime(provider = 'okta') { return readRuntime({POC_PROVIDER: provider, OIDC_CLIENT_AUTH: 'confidential', MFA_API_ENABLED: 'true', MANAGEMENT_ORIGIN: 'https://tenant.example', MANAGEMENT_ACCESS_TOKEN: 'test-token'}); }
test('OneLogin API v2 sends a standard Bearer authorization header', async () => {
  let authorization = '';
  const provider = new RestMfaProvider(runtime('onelogin'), async (_url, init) => { authorization = String(new Headers(init?.headers).get('authorization')); return Response.json([]); });
  await provider.devices('1'); assert.equal(authorization, 'Bearer test-token');
});
test('OneLogin uses upstream default and never maps SMS as Push', async () => {
  const provider = new RestMfaProvider(runtime('onelogin'), async () => Response.json([{device_id: '10', type_display_name: 'Default Protect', auth_factor_name: 'OneLogin', default: true}, {device_id: '11', type_display_name: 'OneLogin Protect', auth_factor_name: 'OneLogin SMS', default: false}]));
  const devices = await provider.devices('1'); assert.equal(devices.length, 1); assert.equal(devices[0]!.primary, true); assert.deepEqual(devices[0]!.methods, ['PUSH', 'TOTP']);
});
test('OneLogin factor type comes from auth_factor_name, not the admin-editable display name', async () => {
  const provider = new RestMfaProvider(runtime('onelogin'), async () => Response.json([
    {device_id: '20', type_display_name: 'Tanut - OneLogin Protect', auth_factor_name: 'OneLogin', default: false},
    {device_id: '21', type_display_name: 'Company TOTP', auth_factor_name: 'Google Authenticator', default: true},
    {device_id: '22', type_display_name: 'OneLogin Protect', default: false},
  ]));
  const devices = await provider.devices('1');
  assert.deepEqual(devices.map(d => [d.id, d.methods, d.primary]), [['20', ['PUSH', 'TOTP'], false], ['21', ['TOTP'], true]]);
});
test('OneLogin Push activates once then polls by verification ID without OTP', async () => {
  const calls: {url: string; method: string; body: string}[] = [];
  const provider = new RestMfaProvider(runtime('onelogin'), async (url, init) => { calls.push({url: String(url), method: init?.method || '', body: String(init?.body || '')}); return Response.json(init?.method === 'POST' ? {id: 'verify-1'} : [{status: 'accepted'}]); });
  const result = await provider.start('1', device, 'PUSH'); assert.equal(result.reference, 'verify-1');
  assert.equal(await provider.poll('1', device, result.reference), 'APPROVED'); assert.equal(calls[1]!.method, 'GET'); assert.equal(calls[1]!.body, '');
});
test('OneLogin TOTP accepts the live {status: "accepted"} answer and rejects anything else', async () => {
  const live = new RestMfaProvider(runtime('onelogin'), async () => Response.json({id: 'v-1', status: 'accepted', device_id: 10}));
  assert.equal(await live.verify('1', device, '123456'), 'APPROVED');
  for (const status of ['rejected', 'pending', 'ACCEPTED', undefined]) {
    await assert.rejects(new RestMfaProvider(runtime('onelogin'), async () => Response.json({id: 'v-1', status, device_id: 10})).verify('1', device, '123456'), /MFA_INVALID_OTP/);
  }
});
test('OneLogin TOTP uses direct verification and requires documented success envelope', async () => {
  let body = ''; let url = '';
  const provider = new RestMfaProvider(runtime('onelogin'), async (u, init) => { url = String(u); body = String(init?.body); return Response.json({status: {type: 'success', error: false, code: 200}}); });
  assert.equal(await provider.verify('1', device, '123456'), 'APPROVED'); assert.equal(JSON.parse(body).otp, '123456'); assert.match(url, /verifications\/$/);
  await assert.rejects(new RestMfaProvider(runtime('onelogin'), async () => Response.json({status: {error: true}})).verify('1', device, '123456'), /MFA_INVALID_OTP/);
});
test('OneLogin Number Matching is blocked without a documented custom challenge', async () => {
  let calls = 0; const p = new RestMfaProvider(runtime('onelogin'), async () => { calls++; return Response.json({}); });
  await assert.rejects(p.start('1', device, 'NUMBER_MATCHING'), /NUMBER_MATCHING_HOSTED_REQUIRED/); assert.equal(calls, 0);
});
test('Okta Number Matching returns only upstream challenge and validates poll URL', async () => {
  let payload = '';
  const p = new RestMfaProvider(runtime(), async (_url, init) => { payload = String(init?.body); return Response.json({factorResult: 'WAITING', _embedded: {challenge: {correctAnswer: 42}}, _links: {poll: {href: 'https://tenant.example/api/v1/users/u/factors/10/transactions/ref'}}}); });
  const result = await p.start('u', device, 'NUMBER_MATCHING'); assert.equal(result.number, '42'); assert.equal(JSON.parse(payload).useNumberMatchingChallenge, true);
  const unsafe = new RestMfaProvider(runtime(), async () => Response.json({factorResult: 'WAITING', _links: {poll: {href: 'https://evil.example/api/v1/users/u/factors/10/transactions/ref'}}}));
  await assert.rejects(unsafe.start('u', device, 'PUSH'), /UPSTREAM_MALFORMED/);
});
test('Okta exposes application preference rather than a fabricated provider Primary', async () => {
  const p = new RestMfaProvider(runtime(), async () => Response.json([{id: '10', provider: 'OKTA', status: 'ACTIVE', factorType: 'push', profile: {deviceType: 'iPhone'}}]));
  const d = (await p.devices('u'))[0]!; assert.equal(d.primary, false); assert.equal(d.primarySource, 'APPLICATION');
});
for (const [name, response, code] of [['rate limit', new Response('', {status: 429}), 'MFA_RATE_LIMITED'], ['malformed', Response.json({factorResult: 'UNKNOWN'}), 'UPSTREAM_MALFORMED']] as const) test(`provider maps ${name} to stable error`, async () => {
  const p = new RestMfaProvider(runtime(), async () => response.clone());
  await assert.rejects(p.poll('u', device, 'ref'), new RegExp(code));
});
test('network failure and missing config never expose credential or upstream error', async () => {
  const p = new RestMfaProvider(runtime(), async () => { throw new Error('private-token'); });
  await assert.rejects(p.devices('u'), /MFA_SERVICE_UNAVAILABLE/);
  const r = runtime(); r.apiEnabled = false; await assert.rejects(new RestMfaProvider(r).devices('u'), /MFA_API_NOT_CONFIGURED/);
});
test('malformed upstream bodies are reported by shape only, never values', async () => {
  const events: string[] = [];
  const p = new RestMfaProvider(runtime('onelogin'), async () => Response.json({status: {type: 'weird'}, id: 'secret-verification-id', otp: '123456', nested: {token: 'abc'}}), e => events.push(e.status));
  await assert.rejects(p.verify('1', device, '123456'), /MFA_INVALID_OTP/);
  const bad = new RestMfaProvider(runtime('onelogin'), async () => Response.json([]), e => events.push(e.status));
  await assert.rejects(bad.verify('1', device, '123456'), /UPSTREAM_MALFORMED/);
  const shaped = new RestMfaProvider(runtime('onelogin'), async () => Response.json('x'), e => events.push(e.status));
  await assert.rejects(shaped.verify('1', device, '123456'), /UPSTREAM_MALFORMED/);
  const leaky = new RestMfaProvider(runtime('onelogin'), async () => Response.json([{status: 7, id: 'secret-verification-id', otp: '123456', nested: {token: 'abc'}}]), e => events.push(e.status));
  await assert.rejects(leaky.verify('1', device, '123456'), /MFA_INVALID_OTP/);
  assert.deepEqual(events, ['onelogin_otp_verify []', 'onelogin_otp_verify string']);
  const shape = responseShape({status: 'accepted', id: 'secret-verification-id', otp: '123456', nested: {token: 'abc'}});
  assert.equal(shape, '{status:"accepted",id:string,otp:string,nested:{token:string}}');
  assert.doesNotMatch(shape, /123456|secret-verification-id|abc/);
  const empty = new RestMfaProvider(runtime('onelogin'), async () => new Response(null, {status: 204}), e => events.push(e.status));
  await assert.rejects(empty.verify('1', device, '123456'), /UPSTREAM_MALFORMED/); assert.match(events.at(-1)!, /non-json http=204 length=0/);
});
test('push limit config rejects disabling or out-of-range values', () => {
  const base = {POC_PROVIDER: 'onelogin', OIDC_CLIENT_AUTH: 'confidential'};
  assert.deepEqual(readRuntime(base).pushLimit, {max: 3, windowMs: 300_000});
  assert.deepEqual(readRuntime({...base, MFA_PUSH_LIMIT: '10', MFA_PUSH_WINDOW_SECONDS: '120'}).pushLimit, {max: 10, windowMs: 120_000});
  for (const bad of [{MFA_PUSH_LIMIT: '0'}, {MFA_PUSH_LIMIT: '21'}, {MFA_PUSH_LIMIT: 'off'}, {MFA_PUSH_WINDOW_SECONDS: '30'}]) assert.throws(() => readRuntime({...base, ...bad}), /INVALID_PUSH_LIMIT/);
});
test('upstream 429 is reported with endpoint pattern and rate-limit headers, without ids', async () => {
  const events: string[] = [];
  const p = new RestMfaProvider(runtime('onelogin'), async () => new Response('', {status: 429, headers: {'X-RateLimit-Limit': '5000', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '120'}}), e => events.push(e.status));
  await assert.rejects(p.poll('12345678', device, 'verification-abc'), /MFA_RATE_LIMITED/);
  assert.equal(events[0], 'GET /api/2/mfa/users/:id/verifications/:id limit=5000 remaining=0 reset=120 retry-after=-');
});
test('OneLogin device label uses the user-given device name, sanitized, with a factor-type fallback', async () => {
  const p = new RestMfaProvider(runtime('onelogin'), async () => Response.json([
    {device_id: '30', user_display_name: 'เครื่อง1', auth_factor_name: 'OneLogin', default: true},
    {device_id: '31', user_display_name: '  \u0007' + 'x'.repeat(60), auth_factor_name: 'OneLogin', default: false},
    {device_id: '32', auth_factor_name: 'OneLogin', default: false},
  ]));
  assert.deepEqual((await p.devices('1')).map(d => d.label), ['เครื่อง1', 'x'.repeat(40), 'OneLogin Protect']);
});
test('upstream Retry-After is passed on as a bounded retryAfterSeconds', async () => {
  const limited = (value: string) => new RestMfaProvider(runtime('onelogin'), async () => new Response('', {status: 429, headers: {'Retry-After': value}}));
  await assert.rejects(limited('612').verify('1', device, '123456'), (e: unknown) => e instanceof Error && e.message === 'MFA_RATE_LIMITED' && (e as {retryAfterSeconds?: number}).retryAfterSeconds === 612);
  await assert.rejects(limited('99999').verify('1', device, '123456'), (e: unknown) => (e as {retryAfterSeconds?: number}).retryAfterSeconds === 3600);
  await assert.rejects(limited('Wed, 21 Oct 2015 07:28:00 GMT').verify('1', device, '123456'), (e: unknown) => (e as {retryAfterSeconds?: number}).retryAfterSeconds === undefined);
});
test('an expired management token is reported distinctly from other upstream failures', async () => {
  const events: string[] = [];
  const p = new RestMfaProvider(runtime('onelogin'), async () => new Response('', {status: 401}), e => events.push(e.event));
  await assert.rejects(p.devices('1'), /MFA_MANAGEMENT_TOKEN_INVALID/);
  assert.deepEqual(events, ['management_token_rejected']);
});
test('upstream outages are logged with endpoint pattern and cause only', async () => {
  const events: string[] = [];
  const down = new RestMfaProvider(runtime('onelogin'), async () => new Response('', {status: 502}), e => events.push(e.status));
  await assert.rejects(down.devices('12345678'), /MFA_SERVICE_UNAVAILABLE/);
  const offline = new RestMfaProvider(runtime('onelogin'), async () => { throw new TypeError('fetch failed'); }, e => events.push(e.status));
  await assert.rejects(offline.devices('12345678'), /MFA_SERVICE_UNAVAILABLE/);
  assert.deepEqual(events, ['GET /api/2/mfa/users/:id/devices http=502', 'GET /api/2/mfa/users/:id/devices network']);
});

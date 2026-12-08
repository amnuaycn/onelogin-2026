import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import * as oidc from 'openid-client';
import {HostedOidcProvider, oidcFailureReason, withParams, type LoginAttempt} from '../src/oidc.js';
import {loadConfig} from '../src/config.js';
import {opaqueId} from '../src/store.js';

const issuer = 'https://issuer.example';
const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const jwk = {...publicKey.export({format: 'jwk'}), kid: 'test-key', alg: 'RS256', use: 'sig'};
const config = loadConfig({OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'web-test-client'});
function attempt(): LoginAttempt {
  return {state: opaqueId(), nonce: opaqueId(), verifier: opaqueId(), fresh: false, expiresAt: Date.now() + 600_000};
}
function signedToken(claims: Record<string, unknown>, invalidSignature = false): string {
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const input = `${encode({alg: 'RS256', kid: 'test-key'})}.${encode(claims)}`;
  const signature = invalidSignature ? Buffer.alloc(256) : sign('RSA-SHA256', Buffer.from(input), privateKey);
  return `${input}.${signature.toString('base64url')}`;
}
function fixture(current: LoginAttempt, overrides: Record<string, unknown> = {}, invalidSignature = false) {
  let tokenRequest = '';
  const claims = {
    iss: issuer, aud: config.clientId, sub: 'subject-test', nonce: current.nonce,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300,
    name: 'Test User', ...overrides,
  };
  const metadata: oidc.ServerMetadata = {
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`, end_session_endpoint: `${issuer}/logout`,
    id_token_signing_alg_values_supported: ['RS256'],
  };
  const discover: typeof oidc.discovery = async () => {
    const c = new oidc.Configuration(metadata, config.clientId, {token_endpoint_auth_method: 'none'}, oidc.None());
    c[oidc.customFetch] = async (url, options) => {
      if (String(url).endsWith('/jwks')) return Response.json({keys: [jwk]});
      tokenRequest = String(options?.body || '');
      return Response.json({access_token: 'test-access', id_token: signedToken(claims, invalidSignature), token_type: 'Bearer', expires_in: 300});
    };
    return c;
  };
  return {provider: new HostedOidcProvider(config, discover), tokenRequest: () => tokenRequest};
}

test('authorization uses S256, state and nonce and code exchange sends the verifier without secret', async () => {
  const a = attempt(), f = fixture(a);
  const url = await f.provider.begin(a);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), await oidc.calculatePKCECodeChallenge(a.verifier));
  assert.equal(url.searchParams.get('state'), a.state);
  assert.equal(url.searchParams.get('nonce'), a.nonce);
  assert.equal(url.searchParams.get('scope'), 'openid profile email');
  assert.equal(url.searchParams.has('client_secret'), false);
  const identity = await f.provider.complete(new URL(`${config.origin}/auth/callback?code=test-code&state=${a.state}`), a);
  assert.equal(identity.subject, 'subject-test');
  const body = new URLSearchParams(f.tokenRequest());
  assert.equal(body.get('code_verifier'), a.verifier);
  assert.equal(body.has('client_secret'), false);
});

for (const [name, overrides, badSignature] of [
  ['nonce', {nonce: 'wrong'}, false],
  ['issuer', {iss: 'https://wrong.example'}, false],
  ['audience', {aud: 'another-client'}, false],
  ['expiry', {exp: Math.floor(Date.now() / 1000) - 3600}, false],
  ['signature', {}, true],
] as const) {
  test(`invalid ID token ${name} is rejected by the actual OIDC adapter`, async () => {
    const a = attempt(), f = fixture(a, overrides, badSignature);
    await assert.rejects(f.provider.complete(new URL(`${config.origin}/auth/callback?code=test-code&state=${a.state}`), a));
  });
}

test('confidential Web code exchange uses Client Secret Basic and returns allowlisted attributes', async () => {
  const settings = loadConfig({OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'web-secret-client', OIDC_CLIENT_AUTH: 'confidential', OIDC_CLIENT_SECRET: 'test-server-secret', CUSTOM_ATTRIBUTE_NAMES: 'department'});
  const a = attempt(); let authorization = '';
  const claims = {iss: issuer, aud: settings.clientId, sub: 'u', nonce: a.nonce, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300, department: 'IT', privateClaim: 'never-show'};
  const discover: typeof oidc.discovery = async (_issuer, clientId, _metadata, authentication) => {
    const c = new oidc.Configuration({issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks', id_token_signing_alg_values_supported: ['RS256']}, clientId, {client_secret: settings.clientSecret}, authentication);
    c[oidc.customFetch] = async (url, options) => {
      if (String(url).endsWith('/jwks')) return Response.json({keys: [jwk]});
      authorization = new Headers(options?.headers).get('authorization') || '';
      return Response.json({access_token: 'test-access', id_token: signedToken(claims), token_type: 'Bearer', expires_in: 300});
    };
    return c;
  };
  const identity = await new HostedOidcProvider(settings, discover).complete(new URL(settings.origin + '/auth/callback?code=x&state=' + a.state), a);
  assert.match(authorization, /^Basic /);
  assert.deepEqual(Buffer.from(authorization.slice(6), 'base64').toString().split(':').map(decodeURIComponent), ['web-secret-client', 'test-server-secret']);
  assert.deepEqual(identity.customAttributes, {department: 'IT'});
});
test('callback failure reason keeps only machine codes, never upstream text or token material', () => {
  assert.equal(oidcFailureReason(Object.assign(new Error('server responded with an error'), {code: 'OAUTH_RESPONSE_BODY_ERROR', error: 'invalid_grant', error_description: 'code=secret-code'})), 'OAUTH_RESPONSE_BODY_ERROR:invalid_grant');
  assert.equal(oidcFailureReason(Object.assign(new Error('unexpected JWT "alg" header value'), {code: 'OAUTH_JWT_ALGORITHM_UNSUPPORTED'})), 'OAUTH_JWT_ALGORITHM_UNSUPPORTED');
  assert.equal(oidcFailureReason(new Error('INVALID_TOKEN_RESPONSE')), 'INVALID_TOKEN_RESPONSE');
  assert.equal(oidcFailureReason({code: 'eyJhbGciOi.token', error: 'Bearer abc'}), 'UNKNOWN');
  assert.equal(oidcFailureReason('raw'), 'UNKNOWN');
});
test('OneLogin params claim supplies allowlisted custom attributes; top-level claims win', () => {
  assert.deepEqual(withParams({sub: 'u', params: {department: 'IT', employeeCode: 'E-001'}}), {department: 'IT', employeeCode: 'E-001', sub: 'u', params: {department: 'IT', employeeCode: 'E-001'}});
  assert.equal(withParams({department: 'Top', params: {department: 'Nested'}}).department, 'Top');
  assert.deepEqual(withParams({sub: 'u', params: ['x']}), {sub: 'u', params: ['x']});
});
test('ID token params claim reaches the session attributes through the real adapter', async () => {
  const a = attempt(), f = fixture(a, {params: {department: 'Engineering', employeeCode: 'E-042', password: 'never'}});
  const identity = await f.provider.complete(new URL(`${config.origin}/auth/callback?code=test-code&state=${a.state}`), a);
  assert.deepEqual(identity.customAttributes, {department: 'Engineering', employeeCode: 'E-042'});
});
test('requested scopes are configurable, always include openid and drop malformed values', () => {
  assert.equal(loadConfig({OIDC_SCOPES: 'profile email params'}).scopes, 'openid profile email params');
  assert.equal(loadConfig({OIDC_SCOPES: 'openid params bad"scope'}).scopes, 'openid params');
  assert.equal(loadConfig({}).scopes, 'openid profile email');
});

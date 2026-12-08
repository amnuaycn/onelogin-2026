import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair, SignJWT} from 'jose';
import {MobileAuth} from '../src/mobile-auth.js';
import {readRuntime} from '../src/runtime.js';

const r = readRuntime({POC_PROVIDER: 'okta', OIDC_CLIENT_AUTH: 'confidential', MOBILE_API_ISSUER: 'https://api-issuer.example', MOBILE_API_AUDIENCE: 'api://poc', MOBILE_API_JWKS_URI: 'https://api-issuer.example/keys'});
const keys = await generateKeyPair('RS256');
async function token(overrides: Record<string, unknown> = {}) { return new SignJWT({scope: 'poc:mfa', sub: 'u', iss: r.mobileIssuer, aud: r.mobileAudience, exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000), ...overrides}).setProtectedHeader({alg: 'RS256'}).sign(keys.privateKey); }
test('Mobile API accepts signed access token for its configured API audience and scope', async () => {
  const p = await new MobileAuth(r, async () => keys.publicKey).verify(`Bearer ${await token()}`); assert.equal(p.subject, 'u');
});
for (const [name, value] of [['aud', 'native-client-id'], ['iss', 'https://wrong.example'], ['scope', 'openid'], ['exp', 1]] as const) test(`Mobile rejects wrong ${name} including ID-token-like audience`, async () => {
  await assert.rejects(new MobileAuth(r, async () => keys.publicKey).verify(`Bearer ${await token({[name]: value})}`), /INVALID_ACCESS_TOKEN/);
});
test('Mobile rejects wrong signature and unavailable API configuration', async () => {
  const other = await generateKeyPair('RS256');
  await assert.rejects(new MobileAuth(r, async () => other.publicKey).verify(`Bearer ${await token()}`), /INVALID_ACCESS_TOKEN/);
  await assert.rejects(new MobileAuth({...r, mobileAudience: ''}).verify('Bearer ignored'), /MOBILE_API_NOT_CONFIGURED/);
});

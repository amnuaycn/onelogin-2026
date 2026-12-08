import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HostedSamlProvider} from '../src/saml.js';
import {readRuntime} from '../src/runtime.js';
import {publicAttributes} from '../src/runtime.js';

test('SAML fails closed without configuration and HTTPS browser-binding cookies', async () => {
  const r = readRuntime({POC_PROVIDER: 'okta', OIDC_CLIENT_AUTH: 'confidential'});
  await assert.rejects(new HostedSamlProvider(r).begin('state'), /SAML_NOT_CONFIGURED/);
});
test('actual SAML adapter rejects unsigned malformed assertions', async () => {
  const r = readRuntime({POC_PROVIDER: 'onelogin', OIDC_CLIENT_AUTH: 'confidential', APP_ORIGIN: 'https://poc.example', SAML_SP_ENTITY_ID: 'urn:final:poc', SAML_IDP_ISSUER: 'https://idp.example', SAML_ENTRY_POINT: 'https://idp.example/saml', SAML_IDP_CERT: 'invalid-test-certificate'});
  const saml = new HostedSamlProvider(r);
  await assert.rejects(saml.complete({SAMLResponse: Buffer.from('<Response><Assertion>unsigned</Assertion></Response>').toString('base64')}));
});
test('custom attribute inspector uses an explicit scalar allowlist', () => {
  assert.deepEqual(publicAttributes({department: 'IT', token: 'private', nested: {secret: true}, employeeCode: 100}, ['department', 'employeeCode', 'nested']), {department: 'IT', employeeCode: '100'});
});

test('sensitive claim names remain hidden even if accidentally allowlisted', () => {
  assert.deepEqual(publicAttributes({department: 'IT', access_token: 'private', clientSecret: 'private', nonce: 'private'}, ['department', 'access_token', 'clientSecret', 'nonce']), {department: 'IT'});
});

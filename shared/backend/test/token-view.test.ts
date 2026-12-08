import {test} from 'node:test';
import assert from 'node:assert/strict';
import {maskIdentifier, maskToken, samlView, tokenView} from '../src/token-view.js';

const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${encode({alg: 'RS256'})}.${encode(claims)}.signature-must-stay-hidden`;

test('token view masks the token and returns only allowlisted, masked claims', () => {
  const token = jwt({iss: 'https://idp.example/oidc/2', sub: '123456789', email: 'tester@example.com', exp: 4102444800, nonce: 'n-secret', params: {employeeCode: 'E-1'}});
  const view = tokenView(token);
  assert.equal(view.format, 'JWT');
  assert.match(view.masked, /^eyJhbG…[\w-]{4} \(\d+ chars\)$/);
  assert.deepEqual(Object.fromEntries(view.claims), {iss: 'https://idp.example/oidc/2', sub: '12•••89', email: 't•••@example.com', exp: '2100-01-01T00:00:00.000Z'});
  assert.doesNotMatch(JSON.stringify(view), /signature-must-stay-hidden|n-secret|E-1|123456789|tester@/);
});
test('opaque, missing and SAML summaries reveal no raw values', () => {
  assert.deepEqual(tokenView('opaque-access-token-value'), {format: 'opaque', masked: 'opaque…alue (25 chars)', claims: []});
  assert.equal(tokenView(undefined).format, 'none');
  assert.equal(maskToken('short'), '•••• (5 chars)');
  assert.equal(maskIdentifier('abc'), '••••');
  const saml = samlView({issuer: 'https://app.example/saml/metadata/x', nameID: 'tester@example.com', nameIDFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'});
  assert.deepEqual(Object.fromEntries(saml.claims), {issuer: 'https://app.example/saml/metadata/x', nameID: 't•••@example.com', nameIDFormat: 'emailAddress'});
});

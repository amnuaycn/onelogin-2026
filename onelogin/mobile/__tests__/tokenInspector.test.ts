import {inspectToken, maskIdentifier, maskToken} from '../src/auth/tokenInspector';

// Unsigned sample JWTs (payloads listed in each test); the inspector only decodes, it never verifies.
const SUB_ONLY = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkifQ.signature-part-that-must-stay-hidden';
const FULL = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJodHRwczovL2lkcC5leGFtcGxlL29pZGMvMiIsImF1ZCI6ImNsaWVudCIsInN1YiI6IjEyMzQ1Njc4OSIsImVtYWlsIjoidGVzdGVyQGV4YW1wbGUuY29tIiwibmFtZSI6IlRlc3RlciIsInNjb3BlIjoib3BlbmlkIHBvYzptZmEiLCJleHAiOjQxMDI0NDQ4MDAsInBhcmFtcyI6eyJlbXBsb3llZUNvZGUiOiJFLTAwMDEifSwibm9uY2UiOiJuLXNlY3JldCJ9.signature-part-that-must-stay-hidden';

test('tokens are masked and never returned in full', () => {
  const token = SUB_ONLY;
  const view = inspectToken(token);
  expect(view.format).toBe('JWT');
  expect(view.masked).not.toContain(token);
  expect(view.masked).toMatch(/^eyJhbG…[\w-]{4} \(\d+ ตัวอักษร\)$/);
  expect(maskToken(null)).toBe('—');
  expect(maskToken('short')).toBe('•••• (5 ตัวอักษร)');
});

test('only allowlisted claims are shown and identifiers are partially masked', () => {
  // FULL payload: iss, aud, sub 123456789, email tester@example.com, name, scope, exp, params.employeeCode, nonce
  const view = inspectToken(FULL);
  const shown = Object.fromEntries(view.claims);
  expect(Object.keys(shown)).toEqual(['iss', 'aud', 'sub', 'name', 'email', 'scope', 'exp']);
  expect(shown.sub).toBe('12•••89');
  expect(shown.email).toBe('t•••@example.com');
  expect(JSON.stringify(view)).not.toMatch(/n-secret|E-0001|123456789|tester@/);
});

test('opaque tokens show only the masked value', () => {
  expect(inspectToken('opaque-access-token-value')).toEqual({format: 'opaque', masked: 'opaque…alue (25 ตัวอักษร)', claims: []});
  expect(maskIdentifier('abc')).toBe('••••');
});

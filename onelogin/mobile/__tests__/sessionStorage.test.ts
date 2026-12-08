jest.mock('react-native-keychain', () => ({
  STORAGE_TYPE: {AES_GCM: 'KeystoreAESGCM'},
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly'},
  getGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn().mockResolvedValue(true),
  setGenericPassword: jest.fn(),
}));

import {isExpired} from '../src/storage/sessionStorage';

describe('isExpired', () => {
  const now = Date.parse('2026-08-16T00:00:00.000Z');

  it('คืนค่า false เมื่อ token ยังไม่หมดอายุ', () => {
    expect(isExpired('2026-08-16T00:01:00.000Z', now)).toBe(false);
  });

  it('คืนค่า true เมื่อ token หมดอายุหรือวันที่ไม่ถูกต้อง', () => {
    expect(isExpired('2026-08-15T23:59:00.000Z', now)).toBe(true);
    expect(isExpired('invalid', now)).toBe(true);
  });
});

import * as Keychain from 'react-native-keychain';
import {loadSession} from '../src/storage/sessionStorage';
import {sessionContext} from '../src/config/oidc';

const validSession = {
  ...sessionContext,
  accessToken: 'test-access',
  idToken: 'test-id',
  accessTokenExpirationDate: '2099-01-01T00:00:00Z',
  refreshToken: null,
  tokenType: 'Bearer',
  scopes: ['openid'],
};

beforeEach(() => jest.clearAllMocks());

test.each([
  {...validSession, issuer: 'https://another.example.com'},
  {...validSession, clientId: 'another-client'},
  {...validSession, issuer: undefined, clientId: undefined},
])('clears a session from a different provider, client or legacy build', async session => {
  jest.mocked(Keychain.getGenericPassword).mockResolvedValue({
    username: 'oidc-session', password: JSON.stringify(session), service: 'test', storage: Keychain.STORAGE_TYPE.AES_GCM,
  });
  expect(await loadSession()).toBeNull();
  expect(Keychain.resetGenericPassword).toHaveBeenCalledTimes(1);
});

test('restores an unexpired session bound to the selected issuer and client', async () => {
  jest.mocked(Keychain.getGenericPassword).mockResolvedValue({
    username: 'oidc-session', password: JSON.stringify(validSession), service: 'test', storage: Keychain.STORAGE_TYPE.AES_GCM,
  });
  expect(await loadSession()).toEqual(validSession);
  expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
});

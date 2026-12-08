jest.mock('react-native-app-auth', () => ({
  authorize: jest.fn().mockResolvedValue({
    accessToken: 'access', accessTokenExpirationDate: '2099-01-01T00:00:00Z',
    idToken: 'id', refreshToken: null, scopes: ['openid'], tokenType: 'Bearer',
  }),
  logout: jest.fn(),
}));

import {authorize} from 'react-native-app-auth';
import {signInWithOidc} from '../src/auth/oidcAuth';
import {appConfig} from '../src/config/appConfig';

beforeEach(() => jest.mocked(authorize).mockClear());

test('authorize request names the API resource so the custom scope is accepted', async () => {
  await signInWithOidc();
  const config = jest.mocked(authorize).mock.calls[0][0];
  expect(config.scopes).toContain('poc:mfa');
  expect(config.additionalParameters).toEqual({resource: appConfig.apiResource});
  expect(config.usePKCE).toBe(true);
});

test('passwordless keeps the API resource and forces a fresh login', async () => {
  await signInWithOidc(true);
  const config = jest.mocked(authorize).mock.calls[0][0];
  expect(config.additionalParameters).toMatchObject({resource: appConfig.apiResource, prompt: 'login'});
});

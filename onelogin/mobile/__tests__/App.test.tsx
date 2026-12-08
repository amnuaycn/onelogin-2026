import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {AppState, type AppStateStatus} from 'react-native';
import * as Keychain from 'react-native-keychain';
import {sessionContext} from '../src/config/oidc';

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  return {
    SafeAreaProvider: ({children}: {children: React.ReactNode}) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
    SafeAreaView: ({children}: {children: React.ReactNode}) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
  };
});

jest.mock('react-native-keychain', () => ({
  STORAGE_TYPE: {AES_GCM: 'KeystoreAESGCM'},
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly'},
  getGenericPassword: jest.fn().mockResolvedValue(false),
  resetGenericPassword: jest.fn().mockResolvedValue(true),
  setGenericPassword: jest.fn().mockResolvedValue(true),
}));

jest.mock('react-native-app-auth', () => ({
  authorize: jest.fn(),
  logout: jest.fn(),
}));

import App from '../App';

test('แสดงสถานะพร้อมทดสอบเมื่อกำหนด Client ID แล้ว', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  const text = JSON.stringify(renderer!.toJSON());

  expect(text).toContain('FINAL POC');
  expect(text).toContain('เข้าสู่ระบบด้วย');
  expect(text).not.toContain('Shared Backend');
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

const stored = {
  ...sessionContext, accessToken: 'private-access-never-render', idToken: 'private-id-never-render',
  accessTokenExpirationDate: '2099-01-01T00:00:00Z', refreshToken: null, scopes: ['openid'], tokenType: 'Bearer',
};
function restore() {
  jest.mocked(Keychain.getGenericPassword).mockResolvedValue({username: 'session', password: JSON.stringify(stored), service: 'test', storage: Keychain.STORAGE_TYPE.AES_GCM});
}
test('restored session never renders full tokens and logout clears secure storage', async () => {
  restore();
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<App />); });
  const rendered = JSON.stringify(renderer!.toJSON());
  expect(rendered).toContain('SESSION ACTIVE');
  expect(rendered).not.toContain(stored.accessToken);
  expect(rendered).not.toContain(stored.idToken);
  const logout = renderer!.root.findAllByProps({accessibilityRole: 'button'}).find(node => node.props.children?.props?.children === 'ออกจากระบบ');
  await ReactTestRenderer.act(async () => { await logout!.props.onPress(); });
  expect(Keychain.resetGenericPassword).toHaveBeenCalled();
  expect(JSON.stringify(renderer!.toJSON())).not.toContain('SESSION ACTIVE');
  await ReactTestRenderer.act(async () => renderer!.unmount());
});
test('foreground expires a stored session and clears its protected-action state', async () => {
  restore();
  let callback: ((state: AppStateStatus) => void) | undefined;
  const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    callback = listener;
    return {remove: jest.fn()};
  });
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => { renderer = ReactTestRenderer.create(<App />); });
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2100-01-01T00:00:00Z'));
  await ReactTestRenderer.act(async () => { callback!('active'); });
  expect(JSON.stringify(renderer!.toJSON())).not.toContain('SESSION ACTIVE');
  expect(Keychain.resetGenericPassword).toHaveBeenCalled();
  now.mockRestore(); subscription.mockRestore();
  await ReactTestRenderer.act(async () => renderer!.unmount());
});

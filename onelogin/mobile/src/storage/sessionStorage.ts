import * as Keychain from 'react-native-keychain';

import {sessionContext} from '../config/oidc';
import type {StoredSession} from '../types/auth';

const SERVICE = 'com.example.finalpoc.onelogin.oidc-session';
const ACCOUNT = 'oidc-session';

export async function saveSession(session: StoredSession): Promise<void> {
  await Keychain.setGenericPassword(ACCOUNT, JSON.stringify(session), {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function loadSession(): Promise<StoredSession | null> {
  const credentials = await Keychain.getGenericPassword({service: SERVICE});
  if (!credentials) {
    return null;
  }
  try {
    const session = JSON.parse(credentials.password) as StoredSession;
    if (session.issuer !== sessionContext.issuer || session.clientId !== sessionContext.clientId || !session.accessToken || !session.idToken || isExpired(session.accessTokenExpirationDate)) {
      await clearSession();
      return null;
    }
    return session;
  } catch {
    await clearSession();
    return null;
  }
}

export async function clearSession(): Promise<void> {
  await Keychain.resetGenericPassword({service: SERVICE});
}

export function isExpired(expirationDate: string, now = Date.now()): boolean {
  const expirationTime = new Date(expirationDate).getTime();
  return !Number.isFinite(expirationTime) || expirationTime <= now;
}

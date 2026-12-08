import {authorize, logout} from 'react-native-app-auth';

import {oidcConfig, oidcIssuer, postLogoutRedirectUrl, sessionContext} from '../config/oidc';
import {appConfig} from '../config/appConfig';
import type {StoredSession} from '../types/auth';

export async function signInWithOidc(passwordless = false): Promise<StoredSession> {
  const result = await authorize({...oidcConfig, additionalParameters: {
    ...(appConfig.apiResource ? {resource: appConfig.apiResource} : {}),
    ...(passwordless ? {prompt: 'login', ...(appConfig.passwordlessAcrValues ? {acr_values: String(appConfig.passwordlessAcrValues)} : {})} : {}),
  }});
  return {
    ...sessionContext,
    accessToken: result.accessToken,
    accessTokenExpirationDate: result.accessTokenExpirationDate,
    idToken: result.idToken,
    refreshToken: result.refreshToken || null,
    scopes: result.scopes,
    tokenType: result.tokenType,
  };
}

export async function endOidcSession(idToken: string): Promise<void> {
  if (!postLogoutRedirectUrl) {
    return;
  }
  await logout(
    {issuer: oidcIssuer, clientId: oidcConfig.clientId},
    {idToken, postLogoutRedirectUrl},
  );
}

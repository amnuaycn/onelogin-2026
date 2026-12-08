import type {AuthConfiguration} from 'react-native-app-auth';
import {appConfig} from './appConfig';

const scopes = appConfig.scopes
  .split(/\s+/)
  .filter(Boolean);

export const oidcIssuer = appConfig.issuer;
export const providerLabel = appConfig.label;
export const sessionContext = {issuer: appConfig.issuer, clientId: appConfig.clientId};

export const oidcConfig: AuthConfiguration = {
  issuer: oidcIssuer,
  clientId: appConfig.clientId,
  redirectUrl: appConfig.redirectUrl,
  scopes,
  usePKCE: true,
  useNonce: true,
  iosPrefersEphemeralSession: false,
  dangerouslyAllowInsecureHttpRequests:
    appConfig.redirectUrl.startsWith('http://localhost'),
};

export const postLogoutRedirectUrl = appConfig.postLogoutRedirectUrl;

export const publicOidcSettings = {
  hasClientId: oidcConfig.clientId.length > 0,
  issuer: oidcConfig.issuer || '(ยังไม่ได้ตั้งค่า)',
  redirectUrl: oidcConfig.redirectUrl || '(ยังไม่ได้ตั้งค่า)',
};

export function getConfigIssues(config: AuthConfiguration): string[] {
  const issues: string[] = [];
  if (!config.issuer?.startsWith('https://') || config.issuer.includes('<')) {
    issues.push('OIDC_ISSUER ต้องเป็น HTTPS URL');
  }
  if (!config.clientId || config.clientId.includes('<')) {
    issues.push('กรุณากำหนด clientId ใน src/config/appConfig.ts');
  }
  if (!isAllowedDevelopmentRedirect(config.redirectUrl)) {
    issues.push('Redirect URI ต้องเป็น HTTPS, localhost หรือ scheme ของ OneLoginPOC');
  }
  if (!config.scopes.includes('openid')) {
    issues.push('OIDC_SCOPES ต้องมี openid');
  }
  return issues;
}

function isAllowedDevelopmentRedirect(value: string) {
  return (
    value.startsWith('https://') ||
    value.startsWith('http://localhost') ||
    value.startsWith('com.example.finalpoc.onelogin:')
  );
}

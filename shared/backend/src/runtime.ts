import {loadConfig} from './config.js';

export type ProviderName = 'okta' | 'onelogin';
export interface Runtime {
  provider: ProviderName;
  oidc: ReturnType<typeof loadConfig>;
  apiEnabled: boolean;
  managementOrigin: string;
  managementToken: string;
  managementClientId: string;
  managementClientSecret: string;
  bindings: Record<string, string>;
  bindingMode: 'allowlist' | 'provider-subject';
  customClaims: string[];
  otpDigits: number;
  pushLimit: {max: number; windowMs: number};
  mobileIssuer: string;
  mobileAudience: string;
  mobileJwks: string;
  mobileScope: string;
  samlEntryPoint: string;
  samlIssuer: string;
  samlIdpIssuer: string;
  samlCertificate: string;
}
// provider-subject: OneLogin's verified OIDC `sub` is the user ID and SAML NameID (email) is resolved via the
// Management API, so every user the IdP lets sign in to the app is mapped. allowlist: only USER_BINDINGS_JSON.
function bindingMode(value: string | undefined, provider: ProviderName): Runtime['bindingMode'] {
  if (!value || value === 'allowlist') return 'allowlist';
  if (value === 'provider-subject' && provider === 'onelogin') return 'provider-subject';
  throw new Error('INVALID_USER_BINDING_MODE');
}
const provided = (value: string) => Boolean(value && !value.includes('<'));
// Management API is usable with either API credentials (auto-renewed token) or a pre-issued access token.
export function managementConfigured(r: Runtime): boolean {
  return r.apiEnabled && !!r.managementOrigin && ((provided(r.managementClientId) && provided(r.managementClientSecret)) || provided(r.managementToken));
}
export function https(value: string): string {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error('INVALID_HTTPS_CONFIG');
  return u.href.replace(/\/$/, '');
}
export function readRuntime(env: NodeJS.ProcessEnv = process.env): Runtime {
  const provider = env.POC_PROVIDER;
  if (provider !== 'okta' && provider !== 'onelogin') throw new Error('PROVIDER_REQUIRED');
  const bindings: unknown = JSON.parse(env.USER_BINDINGS_JSON || '{}');
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings) || Object.values(bindings).some(v => typeof v !== 'string')) throw new Error('INVALID_USER_BINDINGS');
  const otpDigits = Number(env.MFA_OTP_DIGITS || '6');
  if (!Number.isInteger(otpDigits) || otpDigits < 6 || otpDigits > 10) throw new Error('INVALID_OTP_LENGTH');
  // Push fatigue protection is required; the POC may tune it but cannot switch it off.
  const pushMax = Number(env.MFA_PUSH_LIMIT || '3'), pushWindow = Number(env.MFA_PUSH_WINDOW_SECONDS || '300');
  if (!Number.isInteger(pushMax) || pushMax < 1 || pushMax > 20 || !Number.isInteger(pushWindow) || pushWindow < 60 || pushWindow > 3600) throw new Error('INVALID_PUSH_LIMIT');
  const optionalUrl = (v: string | undefined) => v && !v.includes('<') ? https(v) : '';
  const oidc = loadConfig(env);
  if (oidc.clientAuth !== 'confidential') throw new Error('WEB_CLIENT_SECRET_REQUIRED');
  return {
    provider, oidc, bindings: bindings as Record<string, string>, bindingMode: bindingMode(env.USER_BINDING_MODE, provider), otpDigits, pushLimit: {max: pushMax, windowMs: pushWindow * 1000},
    apiEnabled: env.MFA_API_ENABLED === 'true', managementOrigin: optionalUrl(env.MANAGEMENT_ORIGIN), managementToken: env.MANAGEMENT_ACCESS_TOKEN || '', managementClientId: env.MANAGEMENT_CLIENT_ID || '', managementClientSecret: env.MANAGEMENT_CLIENT_SECRET || '',
    customClaims: (env.CUSTOM_ATTRIBUTE_NAMES || 'department,employeeCode').split(',').map(v => v.trim()).filter(v => /^[A-Za-z][\w.-]{0,63}$/.test(v)),
    mobileIssuer: optionalUrl(env.MOBILE_API_ISSUER), mobileAudience: env.MOBILE_API_AUDIENCE || '', mobileJwks: optionalUrl(env.MOBILE_API_JWKS_URI), mobileScope: env.MOBILE_API_SCOPE || 'poc:mfa',
    samlEntryPoint: optionalUrl(env.SAML_ENTRY_POINT), samlIssuer: env.SAML_SP_ENTITY_ID || '', samlIdpIssuer: env.SAML_IDP_ISSUER || '', samlCertificate: (env.SAML_IDP_CERT || '').replace(/\\n/g, '\n'),
  };
}
export function publicAttributes(claims: Record<string, unknown>, names: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of names) {
    if (/token|secret|password|otp|authorization|cookie|assertion|nonce|verifier/i.test(name)) continue;
    const value = claims[name];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') result[name] = String(value).slice(0, 160);
  }
  return result;
}

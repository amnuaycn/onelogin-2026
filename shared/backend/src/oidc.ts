import * as oidc from 'openid-client';
import type {AppConfig} from './config.js';
import {publicAttributes} from './runtime.js';

export interface LoginAttempt {
  state: string; nonce: string; verifier: string; fresh: boolean; expiresAt: number;
}
export interface Identity {
  subject: string;
  displayName: string;
  email: string;
  issuer: string;
  audience: string | string[];
  expiresAt: number;
  authenticatedAt: number | undefined;
  methods: string[];
  idToken: string;
  accessToken: string;
  customAttributes?: Record<string, string>;
  /** Names (never values) of the claims inside OneLogin's `params` claim, to diagnose attribute mapping. */
  paramNames?: string[];
}
export interface OidcProvider {
  begin(attempt: LoginAttempt): Promise<URL>;
  complete(url: URL, attempt: LoginAttempt): Promise<Identity>;
  end(idToken: string, state: string): Promise<URL>;
}

// OneLogin returns app Parameters as a `params` object claim; top-level claims win if both exist.
export function withParams(claims: Record<string, unknown>): Record<string, unknown> {
  const params = claims.params;
  return params && typeof params === 'object' && !Array.isArray(params) ? {...(params as Record<string, unknown>), ...claims} : claims;
}

// Only documented machine codes are kept so upstream descriptions, tokens and codes never reach logs.
export function oidcFailureReason(error: unknown): string {
  const field = (value: unknown, key: string) => value && typeof value === 'object' && key in value ? (value as Record<string, unknown>)[key] : undefined;
  const pick = (value: unknown, pattern: RegExp) => typeof value === 'string' && pattern.test(value) ? value : undefined;
  const code = pick(field(error, 'code'), /^[A-Z][A-Z0-9_]{2,63}$/) ?? pick(field(error, 'message'), /^[A-Z][A-Z0-9_]{2,63}$/) ?? 'UNKNOWN';
  const oauth = pick(field(error, 'error'), /^[a-z][a-z0-9_]{2,63}$/) ?? pick(field(field(error, 'cause'), 'error'), /^[a-z][a-z0-9_]{2,63}$/);
  return oauth ? `${code}:${oauth}` : code;
}

export class HostedOidcProvider implements OidcProvider {
  private pendingConfig: Promise<oidc.Configuration> | undefined;
  constructor(private settings: AppConfig, private discover: typeof oidc.discovery = oidc.discovery) {}
  private config(): Promise<oidc.Configuration> {
    this.pendingConfig ??= this.discover(new URL(this.settings.issuer), this.settings.clientId,
      {redirect_uris: [`${this.settings.origin}/auth/callback`]},
      this.settings.clientAuth === 'public' ? oidc.None() : oidc.ClientSecretBasic(this.settings.clientSecret),
      {timeout: 10},
    ).then(config => {
      oidc.enableNonRepudiationChecks(config);
      return config;
    }).catch(error => { this.pendingConfig = undefined; throw error; });
    return this.pendingConfig;
  }
  async begin(attempt: LoginAttempt): Promise<URL> {
    return oidc.buildAuthorizationUrl(await this.config(), {
      redirect_uri: `${this.settings.origin}/auth/callback`, scope: this.settings.scopes || 'openid profile email',
      code_challenge: await oidc.calculatePKCECodeChallenge(attempt.verifier), code_challenge_method: 'S256',
      state: attempt.state, nonce: attempt.nonce,
      ...(attempt.fresh ? {prompt: 'login', max_age: '0'} : {}),
    });
  }
  async complete(url: URL, attempt: LoginAttempt): Promise<Identity> {
    const tokens = await oidc.authorizationCodeGrant(await this.config(), url, {
      pkceCodeVerifier: attempt.verifier, expectedState: attempt.state, expectedNonce: attempt.nonce,
      idTokenExpected: true, ...(attempt.fresh ? {maxAge: 0} : {}),
    });
    const claims = tokens.claims();
    if (!claims || !tokens.id_token || !tokens.access_token) throw new Error('INVALID_TOKEN_RESPONSE');
    const tokenExpiry = Date.now() + (tokens.expiresIn() ?? 0) * 1000;
    return {
      subject: claims.sub,
      displayName: typeof claims.name === 'string' ? claims.name.slice(0, 128) : 'ผู้ใช้ POC',
      email: typeof claims.email === 'string' ? claims.email : '',
      issuer: claims.iss, audience: claims.aud,
      expiresAt: Math.min(claims.exp * 1000, tokenExpiry),
      authenticatedAt: typeof claims.auth_time === 'number' ? claims.auth_time * 1000 : undefined,
      methods: Array.isArray(claims.amr) ? claims.amr.filter((v): v is string => typeof v === 'string') : [],
      idToken: tokens.id_token, accessToken: tokens.access_token,
      customAttributes: publicAttributes(withParams(claims), this.settings.customAttributeNames || []),
      paramNames: claims.params && typeof claims.params === 'object' ? Object.keys(claims.params) : [],
    };
  }
  async end(idToken: string, state: string): Promise<URL> {
    return oidc.buildEndSessionUrl(await this.config(), {
      id_token_hint: idToken, post_logout_redirect_uri: `${this.settings.origin}/auth/logged-out`, state,
    });
  }
}

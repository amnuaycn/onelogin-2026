import {createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey} from 'jose';
import type {Runtime} from './runtime.js';
import {ApiError} from './mfa-provider.js';

export interface Principal { subject: string; protocol: 'OIDC' | 'SAML'; displayName: string; expiresAt: number; attributes: Record<string, string>; }
export class MobileAuth {
  private keys: JWTVerifyGetKey | undefined;
  constructor(private runtime: Runtime, keys?: JWTVerifyGetKey) { this.keys = keys; }
  async verify(header: string): Promise<Principal> {
    const r = this.runtime;
    if (!r.mobileIssuer || !r.mobileAudience || !r.mobileJwks || r.mobileAudience === r.oidc.clientId) throw new ApiError('MOBILE_API_NOT_CONFIGURED', 503);
    if (!/^Bearer [\w.-]+$/.test(header) || header.length > 16_000) throw new ApiError('INVALID_ACCESS_TOKEN', 401);
    try {
      this.keys ??= createRemoteJWKSet(new URL(r.mobileJwks), {timeoutDuration: 5000});
      const {payload} = await jwtVerify(header.slice(7), this.keys, {issuer: r.mobileIssuer, audience: r.mobileAudience, algorithms: ['RS256', 'ES256'], requiredClaims: ['sub', 'exp', 'iat']});
      const scopes = typeof payload.scope === 'string' ? payload.scope.split(' ') : Array.isArray(payload.scp) ? payload.scp : [];
      if (!scopes.includes(r.mobileScope) || !payload.sub || !payload.exp) throw new Error('INVALID_ACCESS_TOKEN');
      return {subject: payload.sub, protocol: 'OIDC', displayName: 'Mobile POC', expiresAt: payload.exp * 1000, attributes: {}};
    } catch { throw new ApiError('INVALID_ACCESS_TOKEN', 401); }
  }
}

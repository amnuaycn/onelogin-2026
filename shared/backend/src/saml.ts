import {SAML, ValidateInResponseTo, type Profile} from '@node-saml/node-saml';
import type {Runtime} from './runtime.js';
import {ApiError} from './mfa-provider.js';
import {ExpiringStore} from './store.js';

export interface SamlProvider { begin(relay: string): Promise<string>; complete(body: Record<string, string>): Promise<Profile>; metadata(): string; }
export class HostedSamlProvider implements SamlProvider {
  private client: SAML | undefined;
  private ids = new ExpiringStore<{value: string; expiresAt: number}>();
  constructor(private runtime: Runtime) {}
  private config(): SAML {
    const r = this.runtime;
    if (!r.samlEntryPoint || !r.samlIssuer || !r.samlIdpIssuer || !r.samlCertificate || r.samlCertificate.includes('<') || !r.oidc.secureCookies) throw new ApiError('SAML_NOT_CONFIGURED', 503);
    this.client ??= new SAML({
      callbackUrl: `${r.oidc.origin}/saml/acs`, entryPoint: r.samlEntryPoint,
      issuer: r.samlIssuer, audience: r.samlIssuer, idpIssuer: r.samlIdpIssuer, idpCert: r.samlCertificate,
      validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: 300_000,
      wantAssertionsSigned: true, wantAuthnResponseSigned: true,
      acceptedClockSkewMs: 5000, maxAssertionAgeMs: 300_000, signatureAlgorithm: 'sha256', digestAlgorithm: 'sha256',
      cacheProvider: {
        saveAsync: async (key, value) => { if (!key || value === null) return null; this.ids.set(key, {value, expiresAt: Date.now() + 300_000}); return {value, createdAt: Date.now()}; },
        getAsync: async key => key ? this.ids.get(key)?.value || null : null,
        removeAsync: async key => { if (key) this.ids.delete(key); return key; },
      },
    });
    return this.client;
  }
  async begin(relay: string) { return this.config().getAuthorizeUrlAsync(relay, undefined, {}); }
  async complete(body: Record<string, string>) {
    const result = await this.config().validatePostResponseAsync(body);
    if (!result.profile?.nameID) throw new ApiError('SAML_INVALID_RESPONSE', 401);
    return result.profile;
  }
  metadata() { return this.config().generateServiceProviderMetadata(null, null); }
}

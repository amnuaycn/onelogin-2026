import {ApiError} from './mfa-provider.js';

// Supplies the OneLogin management API token. With MANAGEMENT_CLIENT_ID/SECRET the Backend obtains a
// client-credentials token itself and renews it before expiry (or after a 401); otherwise it falls back to the
// static MANAGEMENT_ACCESS_TOKEN. The token and secret never leave this module or reach logs.
export interface TokenSettings { origin: string; clientId: string; clientSecret: string; staticToken: string }
type Diagnose = (event: {event: string; status: string}) => void;

const RENEW_BEFORE_MS = 5 * 60_000;
const provided = (value: string) => Boolean(value && !value.includes('<'));

export class ManagementToken {
  private token = '';
  private expiresAt = 0;
  private pending: Promise<string> | undefined;
  constructor(private settings: TokenSettings, private request: typeof fetch = fetch, private now: () => number = Date.now, private diagnose: Diagnose = () => {}) {}

  get renews(): boolean { return provided(this.settings.clientId) && provided(this.settings.clientSecret); }
  get configured(): boolean { return this.renews || provided(this.settings.staticToken); }

  async get(): Promise<string> {
    if (!this.renews) return this.settings.staticToken;
    if (this.token && this.now() < this.expiresAt - RENEW_BEFORE_MS) return this.token;
    // Single flight: concurrent callers share one token request.
    this.pending ??= this.fetchToken().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  // Called after the API rejected the token, so the next get() fetches a fresh one.
  invalidate() { this.token = ''; this.expiresAt = 0; }

  private async fetchToken(): Promise<string> {
    let response: Response;
    try {
      response = await this.request(new URL('/auth/oauth2/v2/token', this.settings.origin), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {Authorization: `Basic ${Buffer.from(`${this.settings.clientId}:${this.settings.clientSecret}`).toString('base64')}`, 'Content-Type': 'application/json'},
        body: JSON.stringify({grant_type: 'client_credentials'}),
      });
    } catch {
      this.diagnose({event: 'management_token_refresh_failed', status: 'network'});
      throw new ApiError('MFA_SERVICE_UNAVAILABLE', 503);
    }
    let body: unknown;
    try { body = await response.json(); } catch { body = undefined; }
    const value = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (!response.ok || typeof value.access_token !== 'string' || !value.access_token) {
      this.diagnose({event: 'management_token_refresh_failed', status: `http=${response.status}`});
      throw new ApiError('MFA_MANAGEMENT_TOKEN_INVALID', 503);
    }
    const lifetime = typeof value.expires_in === 'number' && value.expires_in > 0 ? value.expires_in : 3600;
    this.token = value.access_token;
    this.expiresAt = this.now() + lifetime * 1000;
    this.diagnose({event: 'management_token_refreshed', status: `expires_in=${lifetime}s`});
    return this.token;
  }
}

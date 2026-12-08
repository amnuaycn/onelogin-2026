import {managementConfigured, type Runtime} from './runtime.js';

export type Method = 'PUSH' | 'TOTP' | 'NUMBER_MATCHING';
export type Result = 'WAITING_FOR_MFA' | 'APPROVED' | 'DENIED' | 'EXPIRED' | 'FAILED';
export class ApiError extends Error {
  constructor(public code: string, public status = 400, public retryAfterSeconds?: number) { super(code); }
}
export interface Device { id: string; label: string; methods: Method[]; primary: boolean; primarySource: 'PROVIDER' | 'APPLICATION'; }
export interface Challenge { reference: string; result: Result; number?: string; }
export interface MfaProvider {
  devices(userId: string): Promise<Device[]>;
  start(userId: string, device: Device, method: Method): Promise<Challenge>;
  poll(userId: string, device: Device, reference: string): Promise<Result>;
  verify(userId: string, device: Device, otp: string): Promise<Result>;
  findUserIdByEmail?(email: string): Promise<string | undefined>;
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError('UPSTREAM_MALFORMED', 502);
  return value as Record<string, unknown>;
}
function first(value: unknown) { return object(Array.isArray(value) ? value[0] : value); }
function id(value: unknown): string {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^[\w-]{1,160}$/.test(String(value))) throw new ApiError('UPSTREAM_MALFORMED', 502);
  return String(value);
}
// Structure of an upstream body for diagnostics: key names and value types only, plus short enum-like
// values of status/type fields. Never includes ids, OTPs, tokens or free text.
export function responseShape(value: unknown, depth = 0): string {
  if (depth > 3) return '…';
  if (Array.isArray(value)) return `[${value.length ? responseShape(value[0], depth + 1) : ''}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).slice(0, 20).map(([k, v]) => {
      const enumLike = /^(status|type|result|error)$/.test(k) && (typeof v === 'string' ? /^[A-Za-z_]{1,24}$/.test(v) : typeof v === 'boolean' || typeof v === 'number');
      return `${/^[\w-]{1,40}$/.test(k) ? k : '?'}:${enumLike ? JSON.stringify(v) : responseShape(v, depth + 1)}`;
    }).join(',')}}`;
  }
  return value === null ? 'null' : typeof value;
}

// Source of the management API token (see management-token.ts); defaults to the static configured token.
export interface TokenSource { readonly renews: boolean; get(): Promise<string>; invalidate(): void }

export class RestMfaProvider implements MfaProvider {
  // Last logged poll shape per verification, so diagnostics record changes instead of every 2.5 s poll.
  private pollShapes = new Map<string, string>();
  constructor(private runtime: Runtime, private request: typeof fetch = fetch, private diagnose: (event: {event: string; status: string}) => void = () => {}, private tokens: TokenSource = {renews: false, get: async () => runtime.managementToken, invalidate: () => {}}) {}
  private parse<T>(operation: string, raw: unknown, read: (raw: unknown) => T): T {
    try { return read(raw); } catch (error) {
      if (error instanceof ApiError && error.code === 'UPSTREAM_MALFORMED') this.diagnose({event: 'upstream_malformed', status: `${operation} ${responseShape(raw)}`.slice(0, 400)});
      throw error;
    }
  }
  private async call(path: string, method = 'GET', body?: unknown, retried = false): Promise<unknown> {
    const r = this.runtime;
    if (!managementConfigured(r)) throw new ApiError('MFA_API_NOT_CONFIGURED', 503);
    const token = await this.tokens.get();
    const endpoint = path.split('?')[0]!.replace(/\/users\/[^/]+/, '/users/:id').replace(/\/(verifications|factors|transactions)\/[^/]+/g, '/$1/:id');
    let response: Response;
    try {
      response = await this.request(new URL(path, r.managementOrigin), {
        method, redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {Authorization: r.provider === 'okta' ? `SSWS ${token}` : `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'Final-POC-MFA/1.0'},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      });
    } catch (error) {
      const reason = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'network';
      this.diagnose({event: 'upstream_unavailable', status: `${method} ${endpoint} ${reason}`});
      throw new ApiError('MFA_SERVICE_UNAVAILABLE', 503);
    }
    // A rejected auto-renewed token is replaced once; a 401 means the request was not processed, so no Push is duplicated.
    if (response.status === 401 && this.tokens.renews && !retried) {
      this.tokens.invalidate();
      return this.call(path, method, body, true);
    }
    if (response.status === 429) {
      const header = (name: string) => (response.headers.get(name) || '-').replace(/[^\w.:-]/g, '').slice(0, 40);
      this.diagnose({event: 'upstream_rate_limited', status: `${method} ${endpoint} limit=${header('x-ratelimit-limit')} remaining=${header('x-ratelimit-remaining')} reset=${header('x-ratelimit-reset')} retry-after=${header('retry-after')}`});
      const retryAfter = Number(response.headers.get('retry-after'));
      throw new ApiError('MFA_RATE_LIMITED', 429, Number.isInteger(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) : undefined);
    }
    if (response.status === 401) {
      // The management token is a short-lived client-credentials token; 401 means it expired or was revoked.
      this.diagnose({event: 'management_token_rejected', status: `${method} http=401`});
      throw new ApiError('MFA_MANAGEMENT_TOKEN_INVALID', 503);
    }
    if (!response.ok) {
      if (method === 'POST' && [400, 403].includes(response.status) && body && ('passCode' in object(body) || 'otp' in object(body))) throw new ApiError('MFA_INVALID_OTP');
      this.diagnose({event: 'upstream_unavailable', status: `${method} ${endpoint} http=${response.status}`});
      throw new ApiError('MFA_SERVICE_UNAVAILABLE', 503);
    }
    const text = await response.text();
    try { return JSON.parse(text) as unknown; } catch {
      this.diagnose({event: 'upstream_malformed', status: `${method} non-json http=${response.status} length=${text.length}`});
      throw new ApiError('UPSTREAM_MALFORMED', 502);
    }
  }
  // Exactly one active match or nothing: an ambiguous lookup never selects an account.
  async findUserIdByEmail(email: string): Promise<string | undefined> {
    if (this.runtime.provider !== 'onelogin' || !/^[^\s@]{1,128}@[^\s@]{1,253}$/.test(email)) return undefined;
    const raw = await this.call(`/api/2/users?${new URLSearchParams({email, fields: 'id'})}`);
    return this.parse('onelogin_user_lookup', raw, value => {
      if (!Array.isArray(value)) throw new ApiError('UPSTREAM_MALFORMED', 502);
      return value.length === 1 ? id(object(value[0]).id) : undefined;
    });
  }
  async devices(userId: string): Promise<Device[]> {
    const okta = this.runtime.provider === 'okta';
    const raw = await this.call(okta ? `/api/v1/users/${id(userId)}/factors` : `/api/2/mfa/users/${id(userId)}/devices`);
    if (!Array.isArray(raw)) throw new ApiError('UPSTREAM_MALFORMED', 502);
    return raw.flatMap((value: unknown): Device[] => {
      const d = object(value);
      if (okta) {
        if (d.provider !== 'OKTA' || d.status !== 'ACTIVE' || !['push', 'token:software:totp'].includes(String(d.factorType))) return [];
        const profile = d.profile ? object(d.profile) : {};
        return [{id: id(d.id), label: typeof profile.deviceType === 'string' ? profile.deviceType.slice(0, 40) : 'Okta Verify', methods: d.factorType === 'push' ? ['PUSH', 'NUMBER_MATCHING'] as Method[] : ['TOTP'] as Method[], primary: false, primarySource: 'APPLICATION' as const}];
      }
      // Classify by auth_factor_name (the factor type); type_display_name is an admin-editable label
      // (e.g. "Default Protect"). Only Protect / Google Authenticator qualify; never treat SMS as Push.
      const protect = d.auth_factor_name === 'OneLogin';
      const authenticator = d.auth_factor_name === 'Google Authenticator';
      if (!protect && !authenticator) return [];
      // user_display_name is the name the user gave the device in OneLogin (e.g. "เครื่อง1"); show it so the
      // tester can match the card to the phone. Strip control characters and cap length; fall back to the factor type.
      const named = typeof d.user_display_name === 'string' ? d.user_display_name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
      return [{id: id(d.device_id), label: named || (protect ? 'OneLogin Protect' : 'Authenticator'), methods: protect ? ['PUSH', 'TOTP'] as Method[] : ['TOTP'] as Method[], primary: d.default === true, primarySource: 'PROVIDER' as const}];
    });
  }
  async start(userId: string, device: Device, method: Method): Promise<Challenge> {
    if (method === 'TOTP') return {reference: '', result: 'WAITING_FOR_MFA'};
    if (this.runtime.provider === 'onelogin') {
      if (method === 'NUMBER_MATCHING') throw new ApiError('NUMBER_MATCHING_HOSTED_REQUIRED', 409);
      const numeric = Number(device.id);
      if (!Number.isSafeInteger(numeric)) throw new ApiError('UPSTREAM_MALFORMED', 502);
      const raw = await this.call(`/api/2/mfa/users/${id(userId)}/verifications`, 'POST', {device_id: numeric, expires_in: 120});
      return this.parse('onelogin_push_start', raw, value => ({reference: id(first(value).id), result: 'WAITING_FOR_MFA' as const}));
    }
    const d = object(await this.call(`/api/v1/users/${id(userId)}/factors/${id(device.id)}/verify`, 'POST', method === 'NUMBER_MATCHING' ? {useNumberMatchingChallenge: true} : {}));
    const links = object(d._links), poll = object(links.poll);
    const url = new URL(String(poll.href));
    const prefix = `/api/v1/users/${id(userId)}/factors/${id(device.id)}/transactions/`;
    if (url.origin !== new URL(this.runtime.managementOrigin).origin || !url.pathname.startsWith(prefix) || url.search || url.hash) throw new ApiError('UPSTREAM_MALFORMED', 502);
    const reference = id(url.pathname.slice(prefix.length));
    if (method === 'NUMBER_MATCHING') {
      const challenge = object(object(d._embedded).challenge);
      const number = String(challenge.correctAnswer ?? '');
      if (!/^\d{1,3}$/.test(number)) throw new ApiError('NUMBER_MATCHING_CHALLENGE_UNAVAILABLE', 502);
      return {reference, result: this.oktaResult(d.factorResult), number};
    }
    return {reference, result: this.oktaResult(d.factorResult)};
  }
  async poll(userId: string, device: Device, reference: string): Promise<Result> {
    if (this.runtime.provider === 'okta') return this.oktaResult(object(await this.call(`/api/v1/users/${id(userId)}/factors/${id(device.id)}/transactions/${id(reference)}`)).factorResult);
    const raw = await this.call(`/api/2/mfa/users/${id(userId)}/verifications/${id(reference)}`);
    const shape = responseShape(raw);
    if (this.pollShapes.get(reference) !== shape) {
      if (this.pollShapes.size >= 1000) this.pollShapes.clear();
      this.pollShapes.set(reference, shape);
      this.diagnose({event: 'upstream_poll', status: `onelogin_push_poll ${shape}`.slice(0, 400)});
    }
    return this.parse('onelogin_push_poll', raw, value => {
      switch (first(value).status) { case 'pending': return 'WAITING_FOR_MFA'; case 'accepted': return 'APPROVED'; case 'rejected': return 'DENIED'; case 'expired': return 'EXPIRED'; default: throw new ApiError('UPSTREAM_MALFORMED', 502); }
    });
  }
  async verify(userId: string, device: Device, otp: string): Promise<Result> {
    if (this.runtime.provider === 'okta') return this.oktaResult(object(await this.call(`/api/v1/users/${id(userId)}/factors/${id(device.id)}/verify`, 'POST', {passCode: otp})).factorResult);
    const raw = await this.call(`/api/2/mfa/users/${id(userId)}/verifications/`, 'POST', {device_id: Number(device.id), otp});
    return this.parse('onelogin_otp_verify', raw, value => {
      // The docs show a {status: {type: "success"}} envelope, but the live tenant answers like the poll endpoint:
      // {id, status: "accepted", device_id}. Only those two explicit success forms approve; anything else fails closed.
      const status = first(value).status;
      if (status === 'accepted') return 'APPROVED' as const;
      if (status && typeof status === 'object') {
        const envelope = object(status);
        if (envelope.type === 'success' && envelope.error === false && envelope.code === 200) return 'APPROVED' as const;
      }
      throw new ApiError('MFA_INVALID_OTP');
    });
  }
  private oktaResult(result: unknown): Result {
    switch (result) { case 'WAITING': return 'WAITING_FOR_MFA'; case 'SUCCESS': return 'APPROVED'; case 'REJECTED': return 'DENIED'; case 'TIMEOUT': return 'EXPIRED'; default: throw new ApiError('UPSTREAM_MALFORMED', 502); }
  }
}

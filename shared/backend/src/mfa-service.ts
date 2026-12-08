import {opaqueId} from './store.js';
import {ApiError, type Device, type Method, type MfaProvider, type Result} from './mfa-provider.js';

type Status = Result | 'CANCELLED';
interface Action { id: string; user: string; expiresAt: number; transactionId?: string; committed: boolean; creating: boolean; }
interface Transaction { id: string; actionId: string; user: string; device: Device; method: Method; reference: string; status: Status; expiresAt: number; attempts: number; number?: string; busy: boolean; nextPollAt: number; }
export class MfaService {
  private actions = new Map<string, Action>();
  private transactions = new Map<string, Transaction>();
  private primary = new Map<string, string>();
  private pushes = new Map<string, {since: number; count: number}>();
  constructor(private provider: MfaProvider, private otpDigits: number, private now = Date.now, private audit: (event: {event: string; status: string}) => void = () => {}, private pushLimit = {max: 3, windowMs: 300_000}) {}
  private capacity() {
    for (const [k, a] of this.actions) if (a.expiresAt + 300_000 < this.now()) this.actions.delete(k);
    for (const [k, t] of this.transactions) if (t.expiresAt + 300_000 < this.now()) this.transactions.delete(k);
    for (const [k, p] of this.pushes) if (p.since + this.pushLimit.windowMs < this.now()) this.pushes.delete(k);
    if (this.actions.size >= 1000 || this.transactions.size >= 1000) throw new ApiError('MFA_CAPACITY_EXCEEDED', 503);
  }
  // Aggregate counts for the status page; no user, device or transaction identifiers leave the service.
  stats() {
    const now = this.now();
    const transactions: Record<string, number> = {};
    for (const t of this.transactions.values()) {
      const status = t.status === 'WAITING_FOR_MFA' && t.expiresAt <= now ? 'EXPIRED' : t.status;
      const key = `${t.method}:${status}`; transactions[key] = (transactions[key] || 0) + 1;
    }
    const actions = [...this.actions.values()];
    return {
      actions: {open: actions.filter(a => !a.committed && a.expiresAt > now).length, committed: actions.filter(a => a.committed).length},
      transactions,
      pushLimit: {max: this.pushLimit.max, windowSeconds: this.pushLimit.windowMs / 1000, usersInWindow: [...this.pushes.values()].filter(p => p.since + this.pushLimit.windowMs >= now).length},
    };
  }
  // SAML NameID (email) → provider user ID, used only in provider-subject binding mode.
  async resolveEmail(email: string) { return this.provider.findUserIdByEmail ? this.provider.findUserIdByEmail(email) : undefined; }
  async devices(user: string): Promise<Device[]> {
    const devices = await this.provider.devices(user);
    return devices.map(d => d.primarySource === 'APPLICATION' ? {...d, primary: this.primary.get(user) === d.id} : d);
  }
  async choosePrimary(user: string, deviceId: string) {
    const devices = await this.devices(user), device = devices.find(d => d.id === deviceId);
    if (!device) throw new ApiError('MFA_FACTOR_NOT_ENROLLED', 404);
    if (device.primarySource === 'PROVIDER') throw new ApiError('PRIMARY_CHANGE_REQUIRES_PROVIDER_ADMIN', 409);
    if (this.primary.size >= 1000 && !this.primary.has(user)) throw new ApiError('MFA_CAPACITY_EXCEEDED', 503);
    this.primary.set(user, device.id);
    return {primarySource: 'APPLICATION', saved: true};
  }
  prepare(user: string) {
    this.capacity();
    const id = opaqueId();
    this.actions.set(id, {id, user, expiresAt: this.now() + 180_000, committed: false, creating: false});
    return {actionId: id, status: 'WAITING_FOR_MFA', description: 'อนุมัติรายการสาธิต', expiresAt: new Date(this.now() + 180_000).toISOString()};
  }
  private action(user: string, id: string) {
    const action = this.actions.get(id);
    if (!action || action.user !== user) throw new ApiError('ACTION_NOT_FOUND', 404);
    if (action.expiresAt <= this.now()) throw new ApiError('MFA_EXPIRED', 410);
    return action;
  }
  async start(user: string, actionId: string, method: Method) {
    const action = this.action(user, actionId);
    if (action.committed) throw new ApiError('ACTION_ALREADY_COMMITTED', 409);
    if (action.transactionId) return this.dto(this.transaction(user, action.transactionId));
    if (action.creating) throw new ApiError('MFA_PENDING', 409);
    action.creating = true;
    try {
      this.capacity();
      const primary = (await this.devices(user)).filter(d => d.primary && (d.methods.includes(method) || (method === 'NUMBER_MATCHING' && d.methods.includes('PUSH'))));
      if (primary.length !== 1) throw new ApiError('MFA_PRIMARY_FACTOR_REQUIRED', 409);
      const device = primary[0]!;
      if (method !== 'TOTP') {
        const window = this.pushes.get(user);
        if (window && window.since + this.pushLimit.windowMs >= this.now()) {
          if (window.count >= this.pushLimit.max) throw new ApiError('MFA_TOO_MANY_REQUESTS', 429);
          window.count++;
        } else {
          if (this.pushes.size >= 1000) throw new ApiError('MFA_CAPACITY_EXCEEDED', 503);
          this.pushes.set(user, {since: this.now(), count: 1});
        }
      }
      // Bind and reserve before any notification: concurrent start cannot trigger twice.
      const t: Transaction = {id: opaqueId(), actionId, user, device, method, reference: '', status: 'WAITING_FOR_MFA', expiresAt: Math.min(action.expiresAt, this.now() + 120_000), attempts: 0, busy: true, nextPollAt: this.now() + 2500};
      this.transactions.set(t.id, t); action.transactionId = t.id;
      try {
        const challenge = await this.provider.start(user, device, method);
        t.reference = challenge.reference; t.status = challenge.result;
        if (challenge.number) t.number = challenge.number;
      } catch (error) { t.status = 'FAILED'; throw error; }
      finally { t.busy = false; }
      this.audit({event: 'mfa_started', status: t.status});
      return this.dto(t);
    } finally { action.creating = false; }
  }
  private transaction(user: string, id: string) {
    const t = this.transactions.get(id);
    if (!t || t.user !== user) throw new ApiError('MFA_TRANSACTION_NOT_FOUND', 404);
    if (t.expiresAt <= this.now() && t.status !== 'CANCELLED') t.status = 'EXPIRED';
    return t;
  }
  async poll(user: string, id: string) {
    const t = this.transaction(user, id);
    if (t.status === 'WAITING_FOR_MFA' && t.method !== 'TOTP' && !t.busy && this.now() >= t.nextPollAt) {
      t.busy = true; t.nextPollAt = this.now() + 2500;
      try { const result = await this.provider.poll(user, t.device, t.reference); if (t.status === 'WAITING_FOR_MFA') t.status = result; }
      finally { t.busy = false; }
    }
    return this.dto(this.transaction(user, id));
  }
  async verify(user: string, id: string, otp: string) {
    const t = this.transaction(user, id);
    if (t.status === 'APPROVED') return this.dto(t);
    if (t.status !== 'WAITING_FOR_MFA') throw new ApiError(t.status === 'EXPIRED' ? 'MFA_EXPIRED' : 'MFA_NOT_PENDING', 409);
    if (t.method !== 'TOTP' || !new RegExp(`^\\d{${this.otpDigits}}$`).test(otp)) throw new ApiError('MFA_INVALID_OTP');
    if (t.busy) throw new ApiError('MFA_PENDING', 409);
    if (t.attempts >= 5) throw new ApiError('MFA_TOO_MANY_ATTEMPTS', 429);
    t.busy = true; t.attempts++;
    try {
      const result = await this.provider.verify(user, t.device, otp);
      if (t.status === 'WAITING_FOR_MFA' && t.expiresAt > this.now()) t.status = result;
    } catch (error) {
      if (t.attempts >= 5) { t.status = 'FAILED'; throw new ApiError('MFA_TOO_MANY_ATTEMPTS', 429); }
      throw error;
    } finally { t.busy = false; }
    this.audit({event: 'mfa_verified', status: t.status});
    return this.dto(this.transaction(user, id));
  }
  cancel(user: string, id: string) {
    const t = this.transaction(user, id);
    if (t.status === 'WAITING_FOR_MFA') t.status = 'CANCELLED';
    return this.dto(t);
  }
  commit(user: string, actionId: string, transactionId: string) {
    const a = this.action(user, actionId), t = this.transaction(user, transactionId);
    if (a.transactionId !== t.id || t.actionId !== a.id) throw new ApiError('MFA_ACTION_MISMATCH', 403);
    if (a.committed) return {actionId: a.id, status: 'COMMITTED', idempotent: true};
    if (t.status !== 'APPROVED') throw new ApiError(t.status === 'EXPIRED' ? 'MFA_EXPIRED' : 'MFA_NOT_APPROVED', 409);
    a.committed = true; this.audit({event: 'demo_action_committed', status: 'COMMITTED'});
    return {actionId: a.id, status: 'COMMITTED', idempotent: false};
  }
  private dto(t: Transaction) {
    return {transactionId: t.id, actionId: t.actionId, method: t.method, status: t.status, expiresAt: new Date(t.expiresAt).toISOString(), nextPollAfterMs: 2500, attemptsRemaining: Math.max(0, 5 - t.attempts), ...(t.number && t.status === 'WAITING_FOR_MFA' ? {numberChallenge: t.number} : {})};
  }
}

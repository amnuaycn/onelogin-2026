import {randomBytes} from 'node:crypto';
export function opaqueId(): string { return randomBytes(32).toString('base64url'); }

export class ExpiringStore<T extends {expiresAt: number}> {
  private entries = new Map<string, T>();
  constructor(private now: () => number = Date.now, private limit = 1000) {}
  private prune() {
    for (const [key, value] of this.entries) if (value.expiresAt <= this.now()) this.entries.delete(key);
  }
  set(key: string, value: T) {
    this.prune();
    if (this.entries.size >= this.limit) throw new Error('CAPACITY_EXCEEDED');
    this.entries.set(key, value);
  }
  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value && value.expiresAt <= this.now()) { this.entries.delete(key); return undefined; }
    return value;
  }
  take(key: string): T | undefined {
    const value = this.get(key); this.entries.delete(key); return value;
  }
  delete(key: string) { this.entries.delete(key); }
  // Live (unexpired) values, for aggregate status only.
  values(): T[] { this.prune(); return [...this.entries.values()]; }
}

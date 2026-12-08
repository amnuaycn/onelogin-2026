import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MfaService} from '../src/mfa-service.js';
import {ApiError, type Device, type MfaProvider, type Result} from '../src/mfa-provider.js';

const device: Device = {id: '10', label: 'Authenticator', methods: ['PUSH', 'TOTP'], primary: true, primarySource: 'PROVIDER'};
class FakeProvider implements MfaProvider {
  starts = 0; polls = 0; verifies = 0; result: Result = 'APPROVED'; invalid = false; enrolled: Device[] = [device];
  async devices() { return this.enrolled; }
  async start() { this.starts++; return {reference: 'upstream-private-ref', result: 'WAITING_FOR_MFA' as const}; }
  async poll() { this.polls++; return this.result; }
  async verify() { this.verifies++; if (this.invalid) throw new ApiError('MFA_INVALID_OTP'); return this.result; }
}
function fixture() { let time = 1000; const provider = new FakeProvider(); const events: unknown[] = []; const service = new MfaService(provider, 6, () => time, e => events.push(e)); return {service, provider, events, advance: (ms: number) => { time += ms; }}; }
test('Push starts once, polling never triggers Push, and commit is idempotent', async () => {
  const f = fixture(), action = f.service.prepare('user');
  const t = await f.service.start('user', action.actionId, 'PUSH');
  const duplicate = await f.service.start('user', action.actionId, 'PUSH'); assert.equal(duplicate.transactionId, t.transactionId);
  await f.service.poll('user', t.transactionId); assert.equal(f.provider.polls, 0);
  f.advance(2500); assert.equal((await f.service.poll('user', t.transactionId)).status, 'APPROVED');
  assert.equal(f.provider.starts, 1); assert.equal(f.provider.polls, 1);
  assert.equal(f.service.commit('user', action.actionId, t.transactionId).idempotent, false);
  assert.equal(f.service.commit('user', action.actionId, t.transactionId).idempotent, true);
  assert.doesNotMatch(JSON.stringify([t, f.events]), /upstream-private-ref|user|123456/);
});
test('concurrent start cannot send duplicate Push', async () => {
  const f = fixture(), a = f.service.prepare('u');
  const result = await Promise.allSettled([f.service.start('u', a.actionId, 'PUSH'), f.service.start('u', a.actionId, 'PUSH')]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1); assert.equal(f.provider.starts, 1);
});
for (const outcome of ['DENIED', 'EXPIRED', 'FAILED'] as const) test(`Push ${outcome} cannot commit`, async () => {
  const f = fixture(), a = f.service.prepare('u'), t = await f.service.start('u', a.actionId, 'PUSH');
  f.provider.result = outcome; f.advance(2500);
  assert.equal((await f.service.poll('u', t.transactionId)).status, outcome);
  assert.throws(() => f.service.commit('u', a.actionId, t.transactionId));
});
test('transaction cannot be reused by another user or action', async () => {
  const f = fixture(), a = f.service.prepare('u'), other = f.service.prepare('u'), t = await f.service.start('u', a.actionId, 'TOTP');
  await assert.rejects(f.service.verify('other', t.transactionId, '123456'), /MFA_TRANSACTION_NOT_FOUND/);
  await f.service.verify('u', t.transactionId, '123456');
  assert.throws(() => f.service.commit('u', other.actionId, t.transactionId), /MFA_ACTION_MISMATCH/);
  assert.throws(() => f.service.commit('other', a.actionId, t.transactionId), /ACTION_NOT_FOUND/);
});
test('TOTP validates format, limits attempts and does not log OTP', async () => {
  const f = fixture(), a = f.service.prepare('u'), t = await f.service.start('u', a.actionId, 'TOTP');
  await assert.rejects(f.service.verify('u', t.transactionId, '123'), /MFA_INVALID_OTP/); assert.equal(f.provider.verifies, 0);
  f.provider.invalid = true;
  for (let i = 0; i < 4; i++) await assert.rejects(f.service.verify('u', t.transactionId, '123456'), /MFA_INVALID_OTP/);
  await assert.rejects(f.service.verify('u', t.transactionId, '123456'), /MFA_TOO_MANY_ATTEMPTS/);
  await assert.rejects(f.service.verify('u', t.transactionId, '123456'), /MFA_NOT_PENDING/);
  assert.doesNotMatch(JSON.stringify(f.events), /123456/);
});
test('expired and cancelled transactions cannot verify or commit', async () => {
  const f = fixture(), a = f.service.prepare('u'), t = await f.service.start('u', a.actionId, 'TOTP');
  f.advance(120_000); await assert.rejects(f.service.verify('u', t.transactionId, '123456'), /MFA_EXPIRED/);
  const b = f.service.prepare('u'), next = await f.service.start('u', b.actionId, 'PUSH');
  assert.equal(f.service.cancel('u', next.transactionId).status, 'CANCELLED');
  f.advance(2500); assert.equal((await f.service.poll('u', next.transactionId)).status, 'CANCELLED'); assert.equal(f.provider.polls, 0);
});
test('local Primary preference is explicit; provider Primary is not silently changed', async () => {
  const f = fixture(); await assert.rejects(f.service.choosePrimary('u', '10'), /PRIMARY_CHANGE_REQUIRES_PROVIDER_ADMIN/);
  f.provider.enrolled = [{...device, primary: false, primarySource: 'APPLICATION'}];
  const a = f.service.prepare('u'); await assert.rejects(f.service.start('u', a.actionId, 'PUSH'), /MFA_PRIMARY_FACTOR_REQUIRED/);
  await f.service.choosePrimary('u', '10'); assert.equal((await f.service.devices('u'))[0]!.primary, true);
  assert.equal((await f.service.start('u', a.actionId, 'PUSH')).status, 'WAITING_FOR_MFA');
});

test('Push limit is configurable but still enforced, and resets after its window', async () => {
  let time = 1000; const provider = new FakeProvider();
  const service = new MfaService(provider, 6, () => time, () => {}, {max: 5, windowMs: 60_000});
  for (let i = 0; i < 5; i++) { const a = service.prepare('u'); await service.start('u', a.actionId, 'PUSH'); }
  await assert.rejects(service.start('u', service.prepare('u').actionId, 'PUSH'), /MFA_TOO_MANY_REQUESTS/);
  time += 60_001;
  assert.equal((await service.start('u', service.prepare('u').actionId, 'PUSH')).status, 'WAITING_FOR_MFA');
  assert.equal(provider.starts, 6);
});
test('new actions cannot bypass the per-user Push fatigue limit', async () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) { const a = f.service.prepare('u'); await f.service.start('u', a.actionId, 'PUSH'); }
  const blocked = f.service.prepare('u'); await assert.rejects(f.service.start('u', blocked.actionId, 'PUSH'), /MFA_TOO_MANY_REQUESTS/);
  assert.equal(f.provider.starts, 3);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AuditLog} from '../src/audit.js';

test('audit log keeps the newest events first and is bounded', () => {
  let t = 0; const log = new AuditLog(3, () => new Date(Date.UTC(2026, 0, 1, 0, 0, t++)));
  for (const n of [1, 2, 3, 4]) log.record({event: `e${n}`, status: 'OK'});
  assert.deepEqual(log.recent().map(e => e.event), ['e4', 'e3', 'e2']);
  assert.equal(log.recent()[0]!.at, '2026-01-01T00:00:03.000Z');
});

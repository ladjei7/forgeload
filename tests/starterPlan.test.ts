// The shipped starter-plan builder against the audited program matrix (SCI-12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audited, buildFrom } from './support/sciMatrix.ts';

test('the shipped builder reproduces the audited matrix: 16,944 cases and 30 profiles', () => {
  assert.equal(audited.rows.length, 16944); assert.equal(audited.profiles.length, 30);
  let off = 0;
  for (const [a, id, c] of audited.rows) {
    const p = buildFrom(a);
    if (p.tpl.id !== id || JSON.stringify(p.tpl.days.map(d => [d.name, d.exercises])) !== JSON.stringify(audited.cycles[c])) off++;
  }
  assert.equal(off, 0);
  for (const [name, a, days] of audited.profiles) assert.deepEqual(buildFrom(a).tpl.days.map(d => [d.name, d.exercises]), days, name);
});

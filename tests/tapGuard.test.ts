import test from 'node:test';
import assert from 'node:assert/strict';
import { tapGuard } from '../app/lib/tapGuard.ts';

// UX-17 boundaries: Done opens the prompt at t=0, "Yes, I did that" comes ms later. Each must be acted on, once.
for (const ms of [100, 300, 599, 600, 900]) {
  test(`Yes ${ms} ms after Done is acted on exactly once`, () => {
    const g = tapGuard(); let logged = 0;
    assert.equal(g.allow('a:0', 'toggle', 0), true); g.opened('a:0', 0);
    if (g.allow('a:0', 'confirm', ms)) { logged++; g.committed('a:0', ms); }
    // Repeated taps on Yes right after: never a second log, never an undo.
    for (const d of [1, 50, 200, 599]) if (g.allow('a:0', 'confirm', ms + d)) logged++;
    assert.equal(logged, 1);
  });
}
test('a double tap on ✓ while the prompt is open is not consent; a deliberate second tap still is', () => {
  const g = tapGuard(); g.opened('a:0', 0);
  assert.equal(g.allow('a:0', 'toggle', 120), false);
  assert.equal(g.allow('a:0', 'toggle', 599), false);
  assert.equal(g.allow('a:0', 'toggle', 600), true);
});
test('after a commit, the same set ignores taps for 600 ms, then accepts (undo)', () => {
  const g = tapGuard(); g.committed('a:0', 1000);
  assert.equal(g.allow('a:0', 'toggle', 1599), false);
  assert.equal(g.allow('a:0', 'toggle', 1600), true);
});
test('two different rows confirmed back to back in Standard both log', () => {
  const g = tapGuard();
  g.opened('a:0', 0); assert.equal(g.allow('a:0', 'confirm', 50), true); g.committed('a:0', 50);
  g.opened('a:1', 60); assert.equal(g.allow('a:1', 'confirm', 110), true);
});
test('Focus: a double tap on the big button cannot log the next set as well', () => {
  const g = tapGuard();
  assert.equal(g.allow('a:0', 'confirm', 0, 'focus:a'), true); g.committed('a:0', 0, 'focus:a');
  assert.equal(g.allow('a:1', 'confirm', 120, 'focus:a'), false);
  assert.equal(g.allow('a:1', 'confirm', 600, 'focus:a'), true);
});

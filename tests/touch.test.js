import test from 'node:test';
import assert from 'node:assert/strict';
import { pastLimit, typedChange } from '../src/touch.js';
import { pageAfterBreak } from '../src/placed-layout.js';

test('on-screen keyboards: typed, deleted and rewritten words', () => {
  const empty = '\u200b\u200b';
  assert.deepEqual(typedChange(empty, empty + 'a'), { removed: 0, added: 'a' });
  assert.deepEqual(typedChange(empty, '\u200b'), { removed: 1, added: '' });
  assert.deepEqual(typedChange(empty + 'teh', empty + 'the '), { removed: 2, added: 'he ' });
  assert.deepEqual(typedChange(empty + 'word', empty + 'wor'), { removed: 1, added: '' });
});

test('a page break leads to the next page, or the next odd or even one', () => {
  assert.equal(pageAfterBreak(1, '#pagebreak()'), 2);
  assert.equal(pageAfterBreak(1, '#pagebreak(to: "odd")'), 3);
  assert.equal(pageAfterBreak(1, '#pagebreak(to: "even")'), 2);
});

test('pinching past a limit gives a little, and back again', () => {
  assert.equal(pastLimit(1.5, 0.5, 2, 0.3), 1.5);
  const over = pastLimit(3, 0.5, 2, 0.3);
  assert.ok(over > 2 && over < 2.3);
  assert.ok(Math.abs(pastLimit(over, 0.5, 2, 1 / 0.3) - 3) < 1e-9);
  assert.ok(pastLimit(0.25, 0.5, 2, 0.3) < 0.5);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { documentColors } from '../src/color-picker.js';

test('the palette offers the colours a document names at its top level', () => {
  const source = [
    '#let author = "Someone"',
    '#let col = rgb("#1D5942") // green',
    '#let soft = col.lighten(50%)',
    '#let line = 1pt + col',
    '#let tint(c) = c.lighten(80%)',
    '#let warm = red',
    '#align(center)[',
    '  #let hidden = rgb("#123456")',
    ']',
  ].join('\n');
  assert.deepEqual(documentColors(source), [
    { name: 'col', hex: '#1d5942' },
    { name: 'soft', hex: '#8eaca1' },
    { name: 'warm', hex: '#ff4136' },
  ]);
});

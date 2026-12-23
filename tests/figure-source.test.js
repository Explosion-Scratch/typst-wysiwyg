import test from 'node:test';
import assert from 'node:assert/strict';
import { figureParts, imageSizeEdits, scaledSize } from '../src/figure-source.js';

function resize(code, name, factor) {
  const image = figureParts(code).images[0];
  const size = { [name]: scaledSize(image[name] || { num: 100, unit: '%' }, factor) };
  return imageSizeEdits(code, image, size).reduce((out, e) => out.slice(0, e.start) + e.text + out.slice(e.end), code);
}

test('images keep the unit of their size', () => {
  assert.equal(resize('#image("a.png", width: 50%)', 'width', 1.2), '#image("a.png", width: 60%)');
  assert.ok(resize('#figure(image("a.png", width: 12em), caption: [x])', 'width', 0.5).includes('width: 6em'));
  assert.equal(resize('#image("a.png", height: 90pt)', 'height', 2), '#image("a.png", height: 180pt)');
  assert.ok(resize('#image("a.png", width: 80%)', 'width', 3).includes('width: 100%'));
  assert.equal(resize('#image("a, b.png")', 'width', 0.4), '#image("a, b.png", width: 40%)');
  assert.equal(figureParts('#image("a.png", width: 100% - 1em)').images[0].width.fixed, true);
});

test('captions are found with brackets, strings, math and comments in them', () => {
  const code = '#place(grid([#figure(\n  table([caption: [no]], "]"), // caption: [no]\n  caption: [A [b] $x_[1]$ `]` \\] end],\n)], figure([], caption: [two])))';
  const parts = figureParts(code);
  assert.deepEqual(parts.captions.map((c) => code.slice(c.start, c.end)), ['A [b] $x_[1]$ `]` \\] end', 'two']);
  assert.deepEqual(parts.captions.map((c) => c.figure), parts.figures);
});

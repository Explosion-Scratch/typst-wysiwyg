import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { readPlaces } from '../src/placed-layout.js';

// Blocks as they are measured on an A4 page with one column, in points.
const page = { w: '595pt', h: '842pt', margin: '72pt', cols: 1, gutter: '0pt' };
function block(type, y, height, extra) {
  return { el: {}, node: { type }, kind: 'flow', start: 0, end: 0, raw: '', tails: [], anchor: { p: 1, x: 72, y, g: page }, height, ...extra };
}
// Where each block starts and ends when they are put below one another.
function stack(items) {
  readPlaces(items);
  let bottom = 0;
  return items.map((item) => {
    const top = item.el._place.gap === null ? item.el._place.top : bottom + item.el._place.gap;
    bottom = top + item.height;
    return { top, bottom };
  });
}

test('a callout stays clear of a table that is drawn higher than Typst has it', () => {
  // Three rows of 25pt in the browser, where Typst has made them 17pt high.
  const [table, callout, after] = stack([
    block('table-block', 105, 75, { inset: 5 }),
    block('typst-wasm-block', 166, 42),
    block('typst-wasm-block', 220, 20),
  ]);
  expect(callout.top).toBeGreaterThan(table.bottom + 5);
  expect(after.top).toBeGreaterThan(callout.bottom);
});

test('blocks below a table of the right height are exactly where Typst has them', () => {
  const [table, callout] = stack([
    block('table-block', 105, 52, { inset: 5 }),
    block('typst-wasm-block', 166, 42),
  ]);
  expect(table.top).toBe(100);
  expect(callout.top).toBe(164);
});

test('only tables move what is meant to overlap them', () => {
  const [first, second] = stack([block('typst-wasm-block', 102, 60), block('typst-wasm-block', 142, 20)]);
  expect(second.top).toBeLessThan(first.bottom);
});

test('table cells are cut to their letters also in browsers without text-box', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const fallback = /@supports not \(text-box: trim-both cap alphabetic\) \{([\s\S]*?)\n\}/.exec(css)[1];
  const cut = (edge) => {
    const [, em, lh] = new RegExp('margin-' + edge + ': calc\\(([\\d.]+)em - ([\\d.]+)lh\\)').exec(fallback);
    return (lineHeight) => lh * lineHeight - em;
  };
  const font = readFileSync(new URL('../public/fonts/LibertinusSerif-Regular.otf', import.meta.url));
  const table = (tag) => {
    for (let at = 12; ; at += 16) if (font.toString('latin1', at, at + 4) === tag) return font.readUInt32BE(at + 8);
  };
  const em = font.readUInt16BE(table('head') + 18);
  const ascent = font.readInt16BE(table('hhea') + 4) / em;
  const descent = -font.readInt16BE(table('hhea') + 6) / em;
  const capHeight = font.readInt16BE(table('OS/2') + 88) / em;
  // The page is set with a line height that depends on the document.
  for (const lineHeight of [1.05, 1.31, 1.8]) {
    const baseline = (lineHeight - ascent - descent) / 2 + ascent;
    expect(cut('top')(lineHeight)).toBeCloseTo(baseline - capHeight, 2);
    expect(cut('bottom')(lineHeight)).toBeCloseTo(lineHeight - baseline, 2);
  }
});

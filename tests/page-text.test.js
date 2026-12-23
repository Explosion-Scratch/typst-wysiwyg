import { markerOf } from '../src/checklist.js';
import { expect, test } from 'bun:test';
import { findStretch, lettersOf, literalAt, windowsAround } from '../src/page-text.js';

test('text is found by its letters, whatever the markup between them', () => {
  const source = 'An *important* point#footnote[See _Smith_, for one.] and more text.';
  const letters = lettersOf(source);
  const shown = lettersOf('See Smith, for one.').text;
  const hit = findStretch(shown, [[0, shown.length]], [{ name: 'a.typ', text: letters.text }]);
  expect(hit.name).toBe('a.typ');
  expect(source.slice(letters.at[hit.at]).startsWith('See')).toBe(true);
});

test('a stretch found once is preferred over a longer one found twice', () => {
  const files = [{ name: 'a', text: 'xxhelloworldyy' }, { name: 'b', text: 'zzhelloworld' }];
  expect(findStretch('helloworldyy', [[0, 10], [5, 12]], files)).toMatchObject({ name: 'a', from: 5 });
  expect(findStretch('helloworld', [[0, 10]], files)).toMatchObject({ name: 'a' });
  expect(findStretch('nothing', [[0, 7]], files)).toBe(null);
});

test('windows stay inside the text', () => {
  windowsAround(30, 28).forEach(([from, to]) => {
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeLessThanOrEqual(30);
  });
});

test('the innermost string or content around an offset', () => {
  const code = '#show: project.with(\n  title: [A (short) title],\n  sub: [#text(size: 2em, "Big \\"one\\"") \\ #v(1em) rest],\n  names: ("Ann", "Bo"),\n)';
  const at = (s) => { const r = literalAt(code, code.indexOf(s) + 1); return r && [code.slice(r.start, r.end), r.string]; };
  expect(at('short')).toEqual(['A (short) title', false]);
  expect(at('Big')).toEqual(['Big \\"one\\"', true]);
  expect(at('Bo')).toEqual(['Bo', true]);
  expect(at('names')).toBe(null);
});

test('a checkbox is cut out of the drawing of a sample item', () => {
  const text = (x, y, letters, fill) => `<g transform="translate(${x},${y})"><g class="typst-text" fill="${fill}" transform="scale(0.011,-0.011)"><g transform="scale(16,-16)"><foreignObject x="0" width="76" height="62"><h5:div class="tsel" style="font-size: 62px">${letters}</h5:div></foreignObject></g></g></g>`;
  const svg = (inner) => `<svg style="vertical-align:-3px;" class="typst-doc" viewBox="0 0 28 26" width="37px" height="35px">${inner}</svg>`;
  const strike = '<g transform="translate(14.3,12.4)"><path class="typst-shape" d="M 0 0 L 13 0 " stroke="#888" /></g>';
  const marker = markerOf(svg(text(14.3, 15.4, 'Hx', '#888') + strike));
  expect(marker.width).toBeCloseTo(14.3 * 96 / 72);
  expect([marker.color, marker.line]).toEqual(['#888', 'line-through']);
  expect(marker.svg.match(/viewBox=|width="[\d.]+px"/g).length).toBe(2);
  // Without a package the brackets are printed.
  expect(markerOf(svg(text(0, 15, '•', '#000') + text(9, 15, '[x] Hx', '#000')))).toBe(null);
});

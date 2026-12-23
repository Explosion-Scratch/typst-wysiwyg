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

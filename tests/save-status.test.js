import assert from 'node:assert/strict';
import test from 'node:test';
import { formatRelativeSaveTime, lastSavedStatusText } from '../src/save-status.js';

const now = Date.UTC(2026, 10, 28, 12, 0, 0);

test('relative save time uses a concise just-now state', () => {
  assert.equal(formatRelativeSaveTime(now - 1000, now), 'just now');
  assert.equal(formatRelativeSaveTime(now + 5000, now), 'just now');
});

test('relative save time localizes elapsed minutes and hours', () => {
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  assert.equal(formatRelativeSaveTime(now - 5 * 60 * 1000, now), formatter.format(-5, 'minute'));
  assert.equal(formatRelativeSaveTime(now - 3 * 60 * 60 * 1000, now), formatter.format(-3, 'hour'));
});

test('last-saved status keeps location copy after the relative time', () => {
  assert.equal(lastSavedStatusText(now, '', now), 'Last saved just now');
  assert.equal(lastSavedStatusText(now, ' in browser', now), 'Last saved just now in browser');
});

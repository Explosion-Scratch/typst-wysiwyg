const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

const units = [
  { unit: 'year', milliseconds: 365 * 24 * 60 * 60 * 1000 },
  { unit: 'month', milliseconds: 30 * 24 * 60 * 60 * 1000 },
  { unit: 'week', milliseconds: 7 * 24 * 60 * 60 * 1000 },
  { unit: 'day', milliseconds: 24 * 60 * 60 * 1000 },
  { unit: 'hour', milliseconds: 60 * 60 * 1000 },
  { unit: 'minute', milliseconds: 60 * 1000 },
  { unit: 'second', milliseconds: 1000 },
];

export function formatRelativeSaveTime(timestamp, now = Date.now()) {
  var elapsed = Math.max(0, now - Number(timestamp || 0));
  if (elapsed < 45000) return 'just now';
  for (var i = 0; i < units.length; i++) {
    var item = units[i];
    if (elapsed >= item.milliseconds || item.unit === 'second') {
      return relativeTime.format(-Math.floor(elapsed / item.milliseconds), item.unit);
    }
  }
  return 'just now';
}

export function lastSavedStatusText(timestamp, location = '', now = Date.now()) {
  return 'Last saved ' + formatRelativeSaveTime(timestamp, now) + location;
}

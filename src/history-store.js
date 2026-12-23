// Version history, kept in localStorage under each file's path.
//
// The newest version is stored whole; every older one is stored as the line
// changes that turn the next-newer version back into it.
import { TypstVFS } from './vfs.js';
import { diffHunks } from './text-diff.js';

var PREFIX = 'typst-history:v1:';
var CHECKPOINT_MS = 2 * 60 * 1000;
var MAX_VERSIONS = 300;
// localStorage holds about 5 MB for the whole app; leave room for the rest.
var MAX_CHARS = 1200000;
var HOUR = 60 * 60 * 1000;

var lastCapture = {}; // key -> time of the newest version
var timers = {};      // key -> pending checkpoint

function keyFor(path) {
  var root = String(TypstVFS.rootPath || TypstVFS.directoryName || '').replace(/[\\/]+$/, '');
  return PREFIX + root + '/' + TypstVFS.normalizePath(path);
}

function makePatch(from, to) {
  var a = from.split('\n');
  var b = to.split('\n');
  return diffHunks(a, b).map(function(h) { return [h.a0, h.a1 - h.a0, b.slice(h.b0, h.b1)]; });
}

function applyPatch(text, patch) {
  var lines = text.split('\n');
  var out = [];
  var pos = 0;
  patch.forEach(function(p) {
    out = out.concat(lines.slice(pos, p[0]), p[2]);
    pos = p[0] + p[1];
  });
  return out.concat(lines.slice(pos)).join('\n');
}

function read(key) {
  try {
    var record = JSON.parse(localStorage.getItem(key) || 'null');
    if (record && typeof record.head === 'string' && Array.isArray(record.items) && record.items.length) return record;
  } catch (err) {
    console.warn('Could not read version history:', err);
  }
  return null;
}

function decode(record) {
  var source = record.head;
  return record.items.map(function(item, i) {
    if (i > 0) source = applyPatch(source, item.p);
    return { t: item.t, source: source };
  });
}

function encode(versions) {
  return {
    head: versions[0].source,
    items: versions.map(function(v, i) {
      return i === 0 ? { t: v.t } : { t: v.t, p: makePatch(versions[i - 1].source, v.source) };
    }),
  };
}

// Older history needs less detail: every version for a day, then one per
// half hour for a week, then one per four hours.
function thin(versions) {
  var now = Date.now();
  var kept = [];
  versions.forEach(function(v, i) {
    var age = now - v.t;
    var spacing = age < 24 * HOUR ? 0 : age < 7 * 24 * HOUR ? HOUR / 2 : 4 * HOUR;
    var prev = kept[kept.length - 1];
    if (!prev || i === versions.length - 1 || prev.t - v.t >= spacing) kept.push(v);
  });
  return kept.slice(0, MAX_VERSIONS);
}

// Save a record, dropping the oldest versions until it fits.
function write(key, record) {
  for (;;) {
    var json = JSON.stringify(record);
    // The playground's projects share the space.
    if (json.length <= (TypstVFS.inBrowser ? MAX_CHARS / 4 : MAX_CHARS) || record.items.length === 1) {
      try {
        localStorage.setItem(key, json);
        return true;
      } catch (err) {
        if (record.items.length === 1) {
          console.warn('Could not save version history:', err);
          return false;
        }
      }
    }
    record.items = record.items.slice(0, Math.max(1, Math.floor(record.items.length * 0.75)));
  }
}

// Save `source` as a new version unless it matches the newest one.
function capture(path, source) {
  if (!path || !/\.typ$/i.test(path) || typeof source !== 'string') return;
  var key = keyFor(path);
  clearTimeout(timers[key]);
  delete timers[key];
  var record = read(key);
  if (!record) {
    if (!source.trim()) return;
    record = { head: source, items: [{ t: Date.now() }] };
  } else if (record.head === source) {
    lastCapture[key] = record.items[0].t;
    return;
  } else {
    var items = record.items.slice();
    items[0] = { t: items[0].t, p: makePatch(source, record.head) };
    record = { head: source, items: [{ t: Date.now() }].concat(items) };
    if (record.items.length % 50 === 0 || record.items.length > MAX_VERSIONS) record = encode(thin(decode(record)));
  }
  lastCapture[key] = record.items[0].t;
  write(key, record);
}

// The file was edited: save a version now if the last one is old enough,
// otherwise once it is.
function noteEdit(path, source) {
  if (!path) return;
  var key = keyFor(path);
  if (lastCapture[key] === undefined) {
    var record = read(key);
    lastCapture[key] = record ? record.items[0].t : 0;
  }
  var wait = lastCapture[key] + CHECKPOINT_MS - Date.now();
  if (wait <= 0) return capture(path, source);
  if (timers[key]) return;
  timers[key] = setTimeout(function() {
    delete timers[key];
    var entry = TypstVFS.getFile(path, null, false);
    if (entry && entry.kind === 'text' && keyFor(path) === key) capture(path, entry.content);
  }, wait);
}

// Every saved version of a file, newest first.
function listVersions(path) {
  var record = read(keyFor(path));
  return record ? decode(record) : [];
}

function renameHistory(oldPath, newPath) {
  var from = keyFor(oldPath);
  var to = keyFor(newPath);
  if (from === to) return;
  clearTimeout(timers[from]);
  delete timers[from];
  delete lastCapture[from];
  delete lastCapture[to];
  var saved = localStorage.getItem(from);
  if (saved === null) return;
  try {
    localStorage.removeItem(from);
    localStorage.setItem(to, saved);
  } catch (err) {
    console.warn('Could not move version history:', err);
  }
}

export { capture, noteEdit, listVersions, renameHistory };

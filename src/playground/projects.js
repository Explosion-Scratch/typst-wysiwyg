// The playground's projects, all in local storage:
//
//   typst-project:v1:<id>           name, dates, the open file, folders
//   typst-project:v1:<id>/<path>    one file, as text or base64
//   typst-thumb:v1:<id>             picture of the first page
//
// Version history and caret positions are written by the editor itself, under
// the project's root (see rootOf).
import { LocalAPIError, createClientId } from '../local-api.js';
import { fromBase64, toBase64 } from '../draft-api.js';

export var PROJECT_PREFIX = 'typst-project:v1:';
var THUMB_PREFIX = 'typst-thumb:v1:';
var HISTORY_PREFIX = 'typst-history:v1:';
// What browsers give one site, in characters.
export var STORAGE_CHARS = 5 * 1024 * 1024;

var IMAGE_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
};

export function rootOf(id) {
  return 'project:' + id;
}

// Text is stored as it is, which takes less room than base64 and can be read.
function asText(data) {
  if (typeof data === 'string') return data;
  if (data.indexOf(0) !== -1) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch (_) {
    return null;
  }
}

export class ProjectStore {
  // `storage` is localStorage, unless a test brings its own.
  constructor(storage) {
    this.storage = storage || localStorage;
  }

  keys(prefix) {
    var out = [];
    for (var i = 0; i < this.storage.length; i++) {
      var key = this.storage.key(i);
      if (key.startsWith(prefix)) out.push(key);
    }
    return out;
  }

  parse(key) {
    try {
      return JSON.parse(this.storage.getItem(key) || 'null');
    } catch (_) {
      return null;
    }
  }

  // Documents come before pictures and old versions: when storage is full,
  // those make room, largest first. They are put back if that is not enough.
  put(key, value) {
    var given = [];
    for (;;) {
      try {
        this.storage.setItem(key, value);
        return;
      } catch (err) {
        var victim = this.keys(THUMB_PREFIX).concat(this.keys(HISTORY_PREFIX))
          .filter(function(k) { return k !== key; })
          .map((k) => ({ key: k, value: this.storage.getItem(k) }))
          .sort(function(a, b) { return b.value.length - a.value.length; })[0];
        if (!victim) {
          given.forEach((item) => { this.storage.setItem(item.key, item.value); });
          throw new LocalAPIError('This browser has no room left. Export or delete a project to make space.', 0, 'storage_full', err);
        }
        given.push(victim);
        this.storage.removeItem(victim.key);
      }
    }
  }

  list() {
    return this.keys(PROJECT_PREFIX)
      .filter(function(key) { return key.indexOf('/') === -1; })
      .map((key) => this.get(key.slice(PROJECT_PREFIX.length)))
      .filter(Boolean)
      .sort(function(a, b) { return b.updatedAt - a.updatedAt; });
  }

  get(id) {
    var meta = this.parse(PROJECT_PREFIX + id);
    return meta && Object.assign({ name: 'Untitled', createdAt: 0, updatedAt: 0, active: '', directories: [] }, meta, { id: id });
  }

  update(id, patch) {
    var meta = this.get(id);
    if (!meta) throw new LocalAPIError('This project was deleted in another tab. Export your text before you close this one.', 404, 'not_found');
    this.put(PROJECT_PREFIX + id, JSON.stringify(Object.assign(meta, patch)));
  }

  // `files` are { path, data }. Either the whole project is stored, or nothing.
  create(name, files, details) {
    var id = createClientId().replace(/-/g, '').slice(0, 12);
    var now = Date.now();
    try {
      this.put(PROJECT_PREFIX + id, JSON.stringify(Object.assign({ createdAt: now, updatedAt: now, active: '', directories: [] }, details, { name: this.freeName(name) })));
      files.forEach((file) => { this.putFile(id, file.path, file.data); });
    } catch (err) {
      this.remove(id);
      throw err;
    }
    return this.get(id);
  }

  freeName(name) {
    var wanted = String(name || '').trim().slice(0, 120) || 'Untitled';
    var taken = new Set(this.list().map(function(p) { return p.name; }));
    for (var n = 2, out = wanted; ; n++) {
      if (!taken.has(out)) return out;
      out = wanted + ' ' + n;
    }
  }

  remove(id) {
    this.keys(PROJECT_PREFIX + id + '/').concat(this.keys(HISTORY_PREFIX + rootOf(id) + '/')).forEach((key) => { this.storage.removeItem(key); });
    this.storage.removeItem(THUMB_PREFIX + id);
    this.storage.removeItem(PROJECT_PREFIX + id);
  }

  duplicate(id) {
    var meta = this.get(id);
    var copy = this.create(meta.name + ' copy', this.files(id), { active: meta.active, directories: meta.directories });
    this.setThumb(copy.id, this.thumb(id));
    return copy;
  }

  paths(id) {
    var prefix = PROJECT_PREFIX + id + '/';
    return this.keys(prefix).map(function(key) { return key.slice(prefix.length); }).sort();
  }

  files(id) {
    return this.paths(id).map((path) => ({ path: path, data: this.readFile(id, path).data }));
  }

  fileMeta(id, path) {
    var record = this.parse(PROJECT_PREFIX + id + '/' + path);
    return record && record.meta;
  }

  readFile(id, path) {
    var record = this.parse(PROJECT_PREFIX + id + '/' + path);
    if (!record) throw new LocalAPIError(path + ' does not exist.', 404, 'not_found');
    return {
      data: record.text !== undefined ? new TextEncoder().encode(record.text) : fromBase64(record.data),
      meta: record.meta,
    };
  }

  // Everything here is done before returning, so that a file is kept even when
  // the page is closing.
  putFile(id, path, data) {
    var text = asText(data);
    var now = Date.now();
    var record = { meta: { path: path, hash: now.toString(36) + Math.random().toString(36).slice(2, 8), size: data.length, mtimeMs: now } };
    var type = IMAGE_TYPES[path.split('.').pop().toLowerCase()];
    if (type) record.meta.mime = type;
    if (text !== null) record.text = text;
    else record.data = toBase64(data);
    this.put(PROJECT_PREFIX + id + '/' + path, JSON.stringify(record));
    return record.meta;
  }

  removeFile(id, path) {
    this.storage.removeItem(PROJECT_PREFIX + id + '/' + path);
  }

  // Saved versions by file, for a backup.
  history(id) {
    var prefix = HISTORY_PREFIX + rootOf(id) + '/';
    var out = {};
    this.keys(prefix).forEach((key) => { out[key.slice(prefix.length)] = this.parse(key); });
    return out;
  }

  // Versions and pictures are extras: without room for them, go without.
  putHistory(id, history) {
    Object.keys(history || {}).forEach((path) => {
      this.putExtra(HISTORY_PREFIX + rootOf(id) + '/' + path, JSON.stringify(history[path]));
    });
  }

  putExtra(key, value) {
    try { this.storage.setItem(key, value); } catch (_) {}
  }

  thumb(id) {
    return this.storage.getItem(THUMB_PREFIX + id) || '';
  }

  setThumb(id, dataUrl) {
    if (dataUrl) this.putExtra(THUMB_PREFIX + id, dataUrl);
  }

  usedChars() {
    var total = 0;
    this.keys('').forEach((key) => { total += key.length + this.storage.getItem(key).length; });
    return total;
  }
}

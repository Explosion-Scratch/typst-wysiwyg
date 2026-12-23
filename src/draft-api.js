// The workspace of a server started with --read-only. Files are read from the
// folder, but everything written stays in this browser's local storage and is
// laid over the folder's files the next time it opens.
import { LocalAPIError, LocalWorkspaceAPI } from './local-api.js';

var PREFIX = 'typst-draft:v1:';

export function toBase64(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function fromBase64(text) {
  return Uint8Array.from(atob(text), function(c) { return c.charCodeAt(0); });
}

function parentOf(path) {
  return path.split('/').slice(0, -1).join('/');
}

export class DraftWorkspaceAPI extends LocalWorkspaceAPI {
  // `storage` is localStorage, unless a test brings its own.
  constructor(clientId, root, storage) {
    super(clientId);
    this.prefix = PREFIX + root + ':';
    this.storage = storage || localStorage;
    this.onDisk = new Map(); // path -> { hash, text } as last read from the folder
    this.closed = false;
  }

  draftOf(path) {
    try {
      return JSON.parse(this.storage.getItem(this.prefix + path) || 'null');
    } catch (_) {
      return null;
    }
  }

  draftPaths() {
    var out = [];
    for (var i = 0; i < this.storage.length; i++) {
      var key = this.storage.key(i);
      if (key.startsWith(this.prefix)) out.push(key.slice(this.prefix.length));
    }
    return out.sort();
  }

  keep(path, draft) {
    if (this.closed) return;
    try {
      this.storage.setItem(this.prefix + path, JSON.stringify(draft));
    } catch (err) {
      throw new LocalAPIError('This browser has no room left for the edits to ' + path + '.', 0, 'storage_full', err);
    }
  }

  // Forget every edit. Nothing is written after this: the page has to reload.
  discardAll() {
    this.closed = true;
    this.draftPaths().forEach((path) => this.storage.removeItem(this.prefix + path));
  }

  // The folder's files with the edits in this browser laid over them.
  overlay(snapshot) {
    var files = new Map(snapshot.files.map(function(meta) { return [meta.path, meta]; }));
    var directories = new Set(snapshot.directories || []);
    this.draftPaths().forEach((path) => {
      var draft = this.draftOf(path);
      if (!draft) return;
      if (draft.directory) directories.add(path);
      else if (draft.deleted) files.delete(path);
      else {
        files.set(path, Object.assign({}, files.get(path), draft.meta));
        for (var dir = parentOf(path); dir; dir = parentOf(dir)) directories.add(dir);
      }
    });
    return Object.assign({}, snapshot, { files: Array.from(files.values()), directories: Array.from(directories) });
  }

  async workspace() {
    return this.overlay(await super.workspace());
  }

  async readFile(path) {
    var draft = this.draftOf(path);
    if (draft && draft.meta) {
      var data = draft.text !== undefined ? new TextEncoder().encode(draft.text) : fromBase64(draft.data);
      return { data: data, meta: draft.meta };
    }
    var result = await super.readFile(path);
    var isText = result.data.indexOf(0) === -1;
    this.onDisk.set(path, { meta: result.meta, text: isText ? new TextDecoder().decode(result.data) : null });
    return result;
  }

  // Text is stored before anything is awaited, so that it is kept even when
  // the page is closing.
  async writeFile(path, data) {
    var disk = this.onDisk.get(path);
    if (typeof data === 'string' && disk && disk.text === data) {
      this.storage.removeItem(this.prefix + path);
      return { file: Object.assign({ path: path }, disk.meta) };
    }
    if (data instanceof Blob) data = await data.arrayBuffer();
    if (data instanceof ArrayBuffer) data = new Uint8Array(data);
    var isText = typeof data === 'string';
    var draft = { meta: { path: path, hash: 'draft-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), size: data.length, mtimeMs: Date.now() } };
    if (isText) draft.text = data;
    else draft.data = toBase64(data);
    this.keep(path, draft);
    return { file: draft.meta };
  }

  async createDirectory(path) {
    this.keep(path, { directory: true });
    return {};
  }

  async deleteFile(path) {
    this.keep(path, { deleted: true });
    return {};
  }

  async renameFile(from, to) {
    var file = await this.readFile(from);
    var isText = file.data.indexOf(0) === -1;
    await this.writeFile(to, isText ? new TextDecoder().decode(file.data) : file.data);
    await this.deleteFile(from);
    return {};
  }

  // What changes in the folder is of no interest where an edit hides it.
  connectEvents(handlers) {
    handlers = handlers || {};
    return super.connectEvents(Object.assign({}, handlers, {
      onWorkspace: (event) => {
        if (!handlers.onWorkspace || !event || !Array.isArray(event.changes)) return;
        handlers.onWorkspace(Object.assign({}, event, {
          changes: event.changes.filter((change) => !this.draftOf(change.path)),
        }));
      },
    }));
  }
}

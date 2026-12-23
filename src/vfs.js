import { EditorConfig, EditorDefaults, showToast } from './config.js';

/*************************************************************************
 * 3. VIRTUAL FILE SYSTEM (Recursive Directories & MIME-Aware Detection)
 *************************************************************************/
// Larger images are shown from a blob, and only compiled when a file names them.
var LARGE_ASSET_BYTES = 4 << 20;
var byteSignatures = new WeakMap();

function byteSignature(bytes) {
  var known = byteSignatures.get(bytes);
  if (known) return known;
  var view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // ponytail: FNV-1a is sufficient for cache invalidation; use SHA-256 if collisions matter.
  var hash = 2166136261;
  for (var i = 0; i < view.length; i++) {
    hash ^= view[i];
    hash = Math.imul(hash, 16777619);
  }
  var signature = 'b:' + view.length + ':' + (hash >>> 0);
  byteSignatures.set(bytes, signature);
  return signature;
}

var TypstVFS = {
  activeFile: EditorConfig.files.defaultMain,
  directoryHandle: null,
  pendingDirectoryHandle: null,
  directoryName: '',
  directories: {},
  files: {},
  _tempFileSeq: 0,
  _nativeSignatures: {},
  _privateSignatures: {},
  _privateDirectoryPromise: null,
  _privateHandles: {},
  _writeQueue: Promise.resolve(),
  _lastNativeError: null,
  localMode: false,
  localApi: null,
  readOnly: false, // edits stay in this browser (see draft-api.js)
  // The project is kept in this browser and there is no server: the playground
  // (see playground/project-api.js). `localApi` is set before the editor loads.
  inBrowser: false,
  rootPath: '',
  _localETags: {},
  _localBaseSources: {},
  _inFlightLocalWrites: {},
  _localWriteQueues: {},
  _localWriteSeq: {},
  _knownLocalHashes: {},

  isLocalWriteInFlight: function(name) {
    var clean = this.normalizePath(name);
    return Boolean(clean && this._inFlightLocalWrites[clean] > 0);
  },

  recordKnownHash: function(name, hash) {
    var clean = this.normalizePath(name);
    if (!clean || !hash) return;
    var list = this._knownLocalHashes[clean];
    if (!list) list = this._knownLocalHashes[clean] = [];
    if (list.indexOf(hash) === -1) {
      list.push(hash);
      if (list.length > 16) list.shift();
    }
  },

  isKnownLocalHash: function(name, hash) {
    var clean = this.normalizePath(name);
    if (!clean || !hash || !this._knownLocalHashes[clean]) return false;
    return this._knownLocalHashes[clean].indexOf(hash) !== -1;
  },

  initDefault: function() {
    this.directories = {};
    this.files[EditorConfig.files.defaultMain] = {
      name: EditorConfig.files.defaultMain,
      kind: 'text',
      mime: 'text/plain',
      content: EditorDefaults.initialSource,
      handle: null,
      bytes: null
    };
  },

  bytesToDataUrl: function(bytes, mime) {
    return new Promise(function(resolve, reject) {
      var reader = new FileReader();
      reader.onload = function() { resolve(reader.result); };
      reader.onerror = function() { reject(reader.error || new Error('Could not read image data.')); };
      reader.readAsDataURL(new Blob([bytes], { type: mime || 'application/octet-stream' }));
    });
  },

  // What an <img> can show for an image's bytes.
  imageContent: async function(bytes, mime) {
    if (bytes.byteLength > LARGE_ASSET_BYTES) return URL.createObjectURL(new Blob([bytes], { type: mime || 'image/png' }));
    return await this.bytesToDataUrl(bytes, mime);
  },

  // Large files that no source mentions would only cost memory in the compiler.
  isUnusedAsset: function(entry) {
    if (this.syncAllAssets || !entry.bytes || entry.bytes.byteLength <= LARGE_ASSET_BYTES) return false;
    var base = entry.name.split('/').pop();
    var files = this.files;
    return !Object.keys(files).some(function(name) {
      return /\.typ$/i.test(name) && String(files[name].content).indexOf(base) !== -1;
    });
  },

  loadLocalWorkspace: async function(snapshot, api) {
    this.localMode = true;
    this.localApi = api || this.localApi;
    if (!this.localApi) throw new Error('Local workspace API is not connected.');
    var files = {};
    var etags = {};
    var baseSources = {};
    var api = this.localApi;
    var results = new Array(snapshot.files.length);
    var next = 0;
    var readNext = async function() {
      while (next < results.length) {
        var at = next++;
        results[at] = await api.readFile(snapshot.files[at].path);
      }
    };
    await Promise.all([1, 2, 3, 4, 5, 6].map(readNext));
    for (var i = 0; i < snapshot.files.length; i++) {
      var meta = snapshot.files[i];
      var result = results[i];
      var kind = meta.kind || this.detectFileKind(meta.path, meta.mime);
      var content = '';
      var bytes = result.data;
      if (kind === 'text') {
        content = new TextDecoder().decode(bytes);
        if (content.indexOf(String.fromCharCode(0)) !== -1) kind = 'binary';
      } else if (kind === 'image') {
        content = await this.imageContent(bytes, meta.mime);
      }
      files[meta.path] = {
        name: meta.path,
        kind: kind,
        mime: meta.mime || (kind === 'image' ? 'image/png' : 'text/plain'),
        content: content,
        bytes: kind === 'text' ? null : bytes,
        handle: null
      };
      etags[meta.path] = (result.meta && result.meta.hash) || meta.hash;
      if (kind === 'text') baseSources[meta.path] = content;
    }

    var activeFile = snapshot.activeFile || '';
    if (!activeFile || !files[activeFile] || !/\.typ$/i.test(activeFile)) {
      activeFile = Object.keys(files).sort().find(function(name) { return /\.typ$/i.test(name); }) || '';
    }
    if (!activeFile) {
      activeFile = EditorConfig.files.defaultMain;
      var created = await this.localApi.writeFile(activeFile, EditorDefaults.initialSource, { create: true });
      files[activeFile] = {
        name: activeFile,
        kind: 'text',
        mime: 'text/plain; charset=utf-8',
        content: EditorDefaults.initialSource,
        bytes: null,
        handle: null
      };
      etags[activeFile] = created.file.hash;
      baseSources[activeFile] = EditorDefaults.initialSource;
    }

    this.files = files;
    this.directories = {};
    var dirs = Array.isArray(snapshot.directories) ? snapshot.directories : [];
    for (var d = 0; d < dirs.length; d++) this.directories[dirs[d]] = true;
    Object.keys(this.files).forEach(function(name) { TypstVFS.registerDirectories(name); });
    this.activeFile = activeFile;
    this.directoryHandle = null;
    this.pendingDirectoryHandle = null;
    this.directoryName = snapshot.name || '';
    this.rootPath = snapshot.root || '';
    this._localETags = etags;
    this._localBaseSources = baseSources;
    this._localWriteSeq = {};
    this._knownLocalHashes = {};
    Object.keys(etags).forEach(function(name) {
      if (etags[name]) TypstVFS.recordKnownHash(name, etags[name]);
    });
    this._nativeSignatures = {};
    this._privateSignatures = {};
    this._syncedSignatures = {};
    Object.keys(this.files).forEach(function(name) {
      TypstVFS._nativeSignatures[name] = TypstVFS.getFileSignature(TypstVFS.files[name]);
    });
    return activeFile;
  },

  markLocalSynced: function(name, meta, savedEntry) {
    var clean = this.normalizePath(name);
    if (!clean) return;
    if (meta && meta.hash) {
      this._localETags[clean] = meta.hash;
      this.recordKnownHash(clean, meta.hash);
    }
    this._localWriteSeq[clean] = (this._localWriteSeq[clean] || 0) + 1;
    var entry = this.getFile(clean, null, false);
    if (savedEntry) {
      if (savedEntry.signature) this._nativeSignatures[clean] = savedEntry.signature;
      if (typeof savedEntry.content === 'string') this._localBaseSources[clean] = savedEntry.content;
      return;
    }
    if (entry) {
      this._nativeSignatures[clean] = this.getFileSignature(entry);
      if (entry.kind === 'text') this._localBaseSources[clean] = entry.content;
    }
  },

  forgetLocalFile: function(name) {
    var clean = this.normalizePath(name);
    if (!clean) return;
    delete this._localETags[clean];
    delete this._localBaseSources[clean];
    delete this._knownLocalHashes[clean];
    delete this._nativeSignatures[clean];
    delete this._privateSignatures[clean];
    delete this._syncedSignatures['/' + clean];
  },

  normalizePath: function(name) {
    var parts = String(name || '').trim().replace(/\\/g, '/').split('/');
    var clean = [];
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i] || parts[i] === '.') continue;
      if (parts[i] === '..') clean.pop();
      else clean.push(parts[i]);
    }
    return clean.join('/');
  },

  registerDirectories: function(path) {
    var parts = this.normalizePath(path).split('/').slice(0, -1);
    for (var i = 0; i < parts.length; i++) {
      this.directories[parts.slice(0, i + 1).join('/')] = true;
    }
  },

  markFileChanged: function(name) {
    var clean = this.normalizePath(name);
    delete this._nativeSignatures[clean];
    delete this._privateSignatures[clean];
  },

  setDirectoryHandle: function(handle) {
    this.directoryHandle = handle || null;
    this.directoryName = handle && handle.name ? handle.name : '';
    this._nativeSignatures = {};
    this._localETags = {};
    this._localBaseSources = {};
  },

  connectNativeDirectory: async function() {
    if (this.localMode) return null;
    if (this.directoryHandle) return this.directoryHandle;
    if (this.pendingDirectoryHandle) {
      try {
        var requested = await this.pendingDirectoryHandle.requestPermission({ mode: 'readwrite' });
        if (requested === 'granted') {
          this.directoryHandle = this.pendingDirectoryHandle;
          this.directoryName = this.pendingDirectoryHandle.name || this.directoryName;
          return this.directoryHandle;
        }
      } catch (_) {}
    }
    if (typeof window.showDirectoryPicker !== 'function') return null;
    var handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    this.setDirectoryHandle(handle);
    return handle;
  },

  getFileSignature: function(entry) {
    if (!entry) return '';
    var bytes = entry.bytes || (entry.kind === 'image' ? this.dataUrlToBytes(entry.content) : null);
    if (!bytes && entry.kind !== 'image') {
      return 't:' + (typeof entry.content === 'string' ? entry.content.length + ':' + entry.content : '');
    }
    if (bytes) return byteSignature(bytes);
    var content = String(entry.content || '');
    var hash = 2166136261;
    for (var c = 0; c < content.length; c++) {
      hash ^= content.charCodeAt(c);
      hash = Math.imul(hash, 16777619);
    }
    return 'b:' + content.length + ':' + (hash >>> 0);
  },

  createTempFilePath: function(activeFile, label) {
    var activePath = '/' + this.normalizePath(activeFile || EditorConfig.files.defaultMain);
    var dirPath = activePath.slice(0, activePath.lastIndexOf('/') + 1);
    var relativeDir = dirPath === '/' ? '' : dirPath.slice(1);
    var prefix = '.' + String(label || 'tmp').replace(/[^a-zA-Z0-9_-]/g, '_') + '_';
    var fileName;
    do {
      fileName = prefix + (++this._tempFileSeq) + '.typ';
    } while (this.files[relativeDir + fileName]);
    return dirPath + fileName;
  },

  dataUrlToBytes: function(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return null;
    var commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    var meta = dataUrl.slice(0, commaIdx);
    var body = dataUrl.slice(commaIdx + 1);
    try {
      if (meta.indexOf(';base64') !== -1) {
        var binStr = atob(body);
        var bytes = new Uint8Array(binStr.length);
        for (var i = 0; i < binStr.length; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        return bytes;
      } else {
        var dec = decodeURIComponent(body);
        return new TextEncoder().encode(dec);
      }
    } catch (e) {
      console.error('TypstVFS.dataUrlToBytes failed:', e);
      return null;
    }
  },

  detectFileKind: function(fileOrName, mimeType) {
    if (mimeType && mimeType.indexOf('image/') === 0) return 'image';
    if (mimeType && mimeType.indexOf('text/') === 0) return 'text';
    var name = typeof fileOrName === 'string' ? fileOrName : (fileOrName && fileOrName.name ? fileOrName.name : '');
    if (/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico|avif)$/i.test(name)) return 'image';
    return 'text';
  },

  putFile: function(name, content, kind, handle, mime, bytes, targetFiles) {
    var cleanName = this.normalizePath(name);
    var resolvedKind = kind || this.detectFileKind(cleanName, mime);
    var binBytes = bytes || null;
    var files = targetFiles || this.files;
    if (!binBytes && resolvedKind === 'image' && typeof content === 'string' && content.indexOf('data:') === 0) {
      binBytes = this.dataUrlToBytes(content);
    }
    files[cleanName] = {
      name: cleanName,
      kind: resolvedKind,
      mime: mime || (resolvedKind === 'image' ? 'image/png' : 'text/plain'),
      content: content,
      bytes: binBytes,
      handle: handle || (files[cleanName] && files[cleanName].handle) || null
    };
    delete this._syncedSignatures['/' + cleanName];
    this.markFileChanged(cleanName);
    if (!targetFiles) this.registerDirectories(cleanName);
  },

  getFile: function(name, relativeToFile, allowBasename) {
    var raw = String(name || '').trim();
    if (!raw) return null;
    var clean = this.normalizePath(raw);
    if (!clean) return null;

    var candidates = [];
    if (relativeToFile && !raw.startsWith('/')) {
      var baseDir = this.normalizePath(relativeToFile).split('/');
      baseDir.pop();
      candidates.push(this.normalizePath(baseDir.concat(raw.replace(/\\/g, '/').split('/')).join('/')));
    }
    candidates.push(clean);

    for (var i = 0; i < candidates.length; i++) {
      if (this.files[candidates[i]]) return this.files[candidates[i]];
    }

    // Preserve the legacy basename convenience only for bare names and only when unambiguous.
    if (allowBasename === false || raw.replace(/\\/g, '/').indexOf('/') !== -1) return null;
    var base = clean.split('/').pop();
    var keys = Object.keys(this.files);
    var match = null;
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === base || keys[k].endsWith('/' + base)) {
        if (match) return null;
        match = this.files[keys[k]];
      }
    }
    return match;
  },

  getImageFiles: function() {
    var names = Object.keys(this.files);
    var imgs = [];
    for (var i = 0; i < names.length; i++) {
      if (this.files[names[i]].kind === 'image') imgs.push(names[i]);
    }
    return imgs;
  },
  _syncedSignatures: {},

  // Synchronize dirty VFS text & binary image files into Typst.ts WASM shadow filesystem
  syncToTypstWasm: async function(typst) {
    if (!typst) return;
    var names = Object.keys(this.files);
    for (var i = 0; i < names.length; i++) {
      var fn = names[i];
      var entry = this.files[fn];
      if (this.isUnusedAsset(entry)) continue;
      var vfsPath = '/' + this.normalizePath(fn);
      var sig = this.getFileSignature(entry);
      if (this._syncedSignatures[vfsPath] === sig) continue;

      try {
        if (entry.kind === 'text' && typeof entry.content === 'string') {
          if (typeof typst.addSource === 'function') {
            await typst.addSource(vfsPath, entry.content);
          } else if (typeof typst.mapShadow === 'function') {
            await typst.mapShadow(vfsPath, new TextEncoder().encode(entry.content));
          }
          this._syncedSignatures[vfsPath] = sig;
        } else if (entry.kind === 'image' || entry.kind === 'binary') {
          // Binary assets (fonts, PDFs, data files) are readable by Typst too.
          var imgBytes = entry.bytes || (typeof entry.content === 'string' ? this.dataUrlToBytes(entry.content) : null);
          if (imgBytes && typeof typst.mapShadow === 'function') {
            entry.bytes = imgBytes;
            await typst.mapShadow(vfsPath, imgBytes);
            this._syncedSignatures[vfsPath] = sig;
          }
        }
      } catch (e) {
        console.warn('TypstVFS.syncToTypstWasm failed for ' + vfsPath + ':', e);
      }
    }
  },

  getNativeDirectoryHandle: async function(name) {
    if (!this.directoryHandle || !this.directoryHandle.getDirectoryHandle) return null;
    var parts = this.normalizePath(name).split('/');
    parts.pop();
    var dir = this.directoryHandle;
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      dir = await dir.getDirectoryHandle(parts[i], { create: true });
    }
    return dir;
  },

  saveToNativeHandle: function(name, content, bytes) {
    var self = this;
    var clean = this.normalizePath(name);
    var signature = this.getFileSignature(this.getFile(clean) || { kind: 'text', content: content });
    var task = this._writeQueue.then(function() {
      return self._saveToNativeHandleNow(clean, content, bytes, signature);
    });
    this._writeQueue = task.catch(function() {});
    return task;
  },

  _saveToNativeHandleNow: async function(name, content, bytes, signature) {
    var entry = this.getFile(name);
    try {
      if (entry && entry.handle && entry.handle.createWritable) {
        var writable = await entry.handle.createWritable();
        await writable.write(bytes || content);
        await writable.close();
        this._nativeSignatures[name] = signature;
        this._lastNativeError = null;
        return true;
      }
      var dir = await this.getNativeDirectoryHandle(name);
      if (dir && dir.getFileHandle) {
        var fh = await dir.getFileHandle(this.normalizePath(name).split('/').pop(), { create: true });
        if (entry) entry.handle = fh;
        var writable2 = await fh.createWritable();
        await writable2.write(bytes || content);
        await writable2.close();
        this._nativeSignatures[name] = signature;
        this._lastNativeError = null;
        return true;
      }
    } catch (err) {
      this._lastNativeError = err;
      console.warn('Native File API write error:', err);
    }
    return false;
  },

  getPrivateDirectory: async function() {
    if (!globalThis.navigator?.storage?.getDirectory) return null;
    if (!this._privateDirectoryPromise) {
      this._privateDirectoryPromise = navigator.storage.getDirectory().catch(function(err) {
        console.warn('Private workspace filesystem unavailable:', err);
        return null;
      });
    }
    return this._privateDirectoryPromise;
  },

  getPrivateFileHandle: async function(name, create) {
    var root = await this.getPrivateDirectory();
    if (!root) return null;
    var parts = this.normalizePath(name).split('/');
    var fileName = parts.pop();
    var dir = root;
    for (var i = 0; i < parts.length; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: Boolean(create) });
    }
    return dir.getFileHandle(fileName, { create: Boolean(create) });
  },

  getPrivateParentDirectory: async function(name) {
    var root = await this.getPrivateDirectory();
    if (!root) return null;
    var parts = this.normalizePath(name).split('/');
    parts.pop();
    var dir = root;
    for (var i = 0; i < parts.length; i++) dir = await dir.getDirectoryHandle(parts[i]);
    return dir;
  },

  saveToPrivateHandle: async function(name, content, bytes) {
    var handle = await this.getPrivateFileHandle(name, true);
    if (!handle) return false;
    var writable = await handle.createWritable();
    await writable.write(bytes || content);
    await writable.close();
    this._privateHandles[name] = handle;
    return true;
  },

  saveToFileSystem: async function(name, content, bytes) {
    var entry = this.getFile(name) || { kind: 'text', content: content };
    var signature = this.getFileSignature(entry);
    var clean = this.normalizePath(name);
    if (this.localMode && this.localApi) {
      var self = this;
      var prevQ = this._localWriteQueues[clean];
      var runWrite = async function() {
        self._inFlightLocalWrites[clean] = (self._inFlightLocalWrites[clean] || 0) + 1;
        self._localWriteSeq[clean] = (self._localWriteSeq[clean] || 0) + 1;
        try {
          var etag = self._localETags[clean] ? '"' + self._localETags[clean] + '"' : '';
          var localResult = await self.localApi.writeFile(clean, bytes || content, { etag: etag, create: !etag });
          self.markLocalSynced(clean, localResult.file, {
            signature: signature,
            content: entry.kind === 'text' && typeof content === 'string' ? content : undefined
          });
          self._lastNativeError = null;
          return { native: true, privateSaved: false, error: null };
        } catch (err) {
          self._lastNativeError = err;
          console.warn('Local workspace save failed for ' + clean + ':', err);
          return { native: false, privateSaved: false, error: err };
        } finally {
          if (self._inFlightLocalWrites[clean] > 1) self._inFlightLocalWrites[clean]--;
          else delete self._inFlightLocalWrites[clean];
        }
      };
      var queued = prevQ ? prevQ.then(runWrite, runWrite) : runWrite();
      var tracked = queued.catch(function() {}).then(function() {
        if (self._localWriteQueues[clean] === tracked) {
          delete self._localWriteQueues[clean];
        }
      });
      this._localWriteQueues[clean] = tracked;
      return queued;
    }
    var native = false;
    var privateSaved = false;
    var error = null;
    if (this._nativeSignatures[clean] !== signature) {
      try {
        native = await this.saveToNativeHandle(clean, content, bytes);
      } catch (err) {
        error = err;
      }
    } else {
      native = true;
    }
    if (this._privateSignatures[clean] !== signature) {
      try {
        privateSaved = await this.saveToPrivateHandle(clean, content, bytes);
        if (privateSaved) this._privateSignatures[clean] = signature;
      } catch (err) {
        error = error || err;
        console.warn('Private workspace save failed for ' + clean + ':', err);
      }
    } else {
      privateSaved = true;
    }
    return { native: native, privateSaved: privateSaved, error: error };
  },

  hasDirtyFiles: function() {
    var names = Object.keys(this.files);
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var signature = this.getFileSignature(this.files[name]);
      var alreadySaved = this.localMode
        ? this._nativeSignatures[name] === signature
        : (this._nativeSignatures[name] === signature && this._privateSignatures[name] === signature);
      if (!alreadySaved) return true;
    }
    return false;
  },

  saveDirtyToFileSystem: async function() {
    var self = this;
    var names = Object.keys(this.files);
    var result = { saved: 0, failed: 0, native: true, privateSaved: true, error: null, failedPaths: [] };
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var entry = this.files[name];
      var signature = this.getFileSignature(entry);
      var alreadySaved = this.localMode
        ? this._nativeSignatures[name] === signature
        : (this._nativeSignatures[name] === signature && this._privateSignatures[name] === signature);
      if (alreadySaved) continue;
      var saved = await self.saveToFileSystem(name, entry.content, entry.bytes);
      if (saved.native || saved.privateSaved) result.saved++;
      else {
        result.failed++;
        result.failedPaths.push(name);
      }
      result.native = result.native && saved.native;
      result.privateSaved = result.privateSaved && saved.privateSaved;
      result.error = result.error || saved.error || self._lastNativeError;
    }
    if (result.failed > 0 && !result.error) result.error = new Error('No writable filesystem is available.');
    return result;
  },

  saveZipToNative: async function(name, bytes) {
    if (this.inBrowser) return false;
    if (this.localMode && this.localApi) {
      var localZip = await this.localApi.writeFile(name, bytes);
      this.markLocalSynced(name, localZip.file);
      return true;
    }
    if (this.directoryHandle) {
      var dir = await this.getNativeDirectoryHandle(name);
      var handle = await dir.getFileHandle(this.normalizePath(name).split('/').pop(), { create: true });
      var writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return true;
    }
    return false;
  },

  createNativeFile: async function(name, content) {
    if (this.localMode && this.localApi) {
      var clean = this.normalizePath(name);
      var created = await this.localApi.writeFile(clean, content, { create: true });
      this.putFile(clean, content, 'text');
      this.markLocalSynced(clean, created.file);
      return;
    }
    if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && !this.directoryHandle) {
      await this.connectNativeDirectory();
    }
    if (this.directoryHandle) {
      var dir = await this.getNativeDirectoryHandle(name);
      var fileName = this.normalizePath(name).split('/').pop();
      try {
        await dir.getFileHandle(fileName);
        throw new Error('A file with that name already exists in the folder.');
      } catch (err) {
        if (err.name !== 'NotFoundError') throw err;
      }
    }
    var previousEntry = this.files[name];
    var previousDirectories = Object.assign({}, this.directories);
    this.putFile(name, content, 'text');
    var saved = await this.saveToFileSystem(name, content);
    if (!saved.native && !saved.privateSaved) {
      if (previousEntry) this.files[name] = previousEntry;
      else delete this.files[name];
      this.directories = previousDirectories;
      throw new Error('No writable filesystem is available.');
    }
  },

  createNativeFolder: async function(name) {
    if (this.localMode && this.localApi) {
      var clean = this.normalizePath(name);
      await this.localApi.createDirectory(clean);
      var parts = clean.split('/');
      for (var i = 0; i < parts.length; i++) this.directories[parts.slice(0, i + 1).join('/')] = true;
      return;
    }
    if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && !this.directoryHandle) {
      await this.connectNativeDirectory();
    }
    var created = false;
    if (this.directoryHandle) {
      await this.getNativeDirectoryHandle(name + '/.keep');
      created = true;
    }
    var privateDir = await this.getPrivateFileHandle(name + '/.keep', true).catch(function() { return null; });
    if (privateDir) {
      var writable = await privateDir.createWritable();
      await writable.write('');
      await writable.close();
      created = true;
    }
    if (!created) throw new Error('No writable filesystem is available.');
    var parts = this.normalizePath(name).split('/');
    for (var i = 0; i < parts.length; i++) this.directories[parts.slice(0, i + 1).join('/')] = true;
  },

  renameWorkspaceFile: function(oldName, rawNewName) {
    var self = this;
    var task = this._writeQueue.then(function() {
      return self._renameWorkspaceFileNow(oldName, rawNewName);
    });
    this._writeQueue = task.catch(function() {});
    return task;
  },

  _renameWorkspaceFileNow: async function(oldName, rawNewName) {
    var newName = this.normalizePath(rawNewName);
    var entry = this.getFile(oldName, null, false);
    if (!entry || !newName || newName === oldName) return newName || oldName;
    if (this.files[newName]) throw new Error('A file with that name already exists.');
    if (this.localMode && this.localApi) {
      var renamedETag = this._localETags[oldName];
      var renamedBase = this._localBaseSources[oldName];
      await this.localApi.renameFile(oldName, newName);
      delete this.files[oldName];
      entry.name = newName;
      this.files[newName] = entry;
      this.registerDirectories(newName);
      this.markFileChanged(newName);
      this.forgetLocalFile(oldName);
      if (renamedETag) this._localETags[newName] = renamedETag;
      if (typeof renamedBase === 'string') this._localBaseSources[newName] = renamedBase;
      if (entry.kind === 'text' && typeof renamedBase === 'string' && entry.content === renamedBase) {
        this._nativeSignatures[newName] = this.getFileSignature(entry);
      }
      return newName;
    }
    var oldHandle = entry.handle;
    if (this.directoryHandle && oldHandle && typeof oldHandle.move === 'function') {
      var newDir = await this.getNativeDirectoryHandle(newName);
      await oldHandle.move(newDir, newName.split('/').pop());
    } else if (this.directoryHandle) {
      var wroteNew = await this._saveToNativeHandleNow(newName, entry.content, entry.bytes, this.getFileSignature(entry));
      if (!wroteNew) throw new Error(this._lastNativeError?.message || 'Could not write the renamed file.');
      var oldDir = await this.getNativeDirectoryHandle(oldName);
      await oldDir.removeEntry(oldName.split('/').pop());
    }
    delete this.files[oldName];
    entry.name = newName;
    this.files[newName] = entry;
    this.registerDirectories(newName);
    this.markFileChanged(newName);
    delete this._nativeSignatures[oldName];
    delete this._privateSignatures[oldName];
    delete this._privateHandles[oldName];
    var privateMoved = await this.saveToPrivateHandle(newName, entry.content, entry.bytes).catch(function(err) {
      console.warn('Could not move the private workspace copy:', err);
      return false;
    });
    if (privateMoved) this._privateSignatures[newName] = this.getFileSignature(entry);
    await this.getPrivateParentDirectory(oldName).then(function(dir) {
      return dir ? dir.removeEntry(oldName.split('/').pop()) : null;
    }).catch(function() {});
    return newName;
  },

  importBrowserFile: async function(file, path, state, handle, targetFiles) {
    try {
      var kind = this.detectFileKind(file, file.type);
      if (kind === 'image') {
        var buf = new Uint8Array(await file.arrayBuffer());
        var dataUrl = await new Promise(function(resolve) {
          var fr = new FileReader();
          fr.onload = function() { resolve(fr.result); };
          fr.readAsDataURL(file);
        });
        this.putFile(path, dataUrl, 'image', handle || null, file.type, buf, targetFiles);
      } else {
        var txt = await file.text();
        if (txt.indexOf(String.fromCharCode(0)) !== -1) return false;
        this.putFile(path, txt, 'text', handle || null, file.type, null, targetFiles);
        if (!state.firstTyp && /\.typ$/i.test(path)) state.firstTyp = path;
      }
      var dirs = path.split('/').slice(0, -1);
      for (var d = 0; d < dirs.length; d++) state.directories[dirs.slice(0, d + 1).join('/')] = true;
      state.imported++;
      state.paths.push(path);
      return true;
    } catch (e) {
      console.warn('Skipping unreadable workspace file ' + path + ':', e);
      return false;
    }
  },

  readDirectoryRecursive: async function(dirHandle, prefix, state, targetFiles) {
    for await (var entry of dirHandle.values()) {
      var relPath = prefix ? (prefix + '/' + entry.name) : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name.indexOf('.') !== 0 && entry.name !== 'node_modules') {
          state.directories[relPath] = true;
          await this.readDirectoryRecursive(entry, relPath, state, targetFiles);
        }
      } else if (entry.kind === 'file') {
        var file = await entry.getFile();
        await this.importBrowserFile(file, relPath, state, entry, targetFiles);
      }
    }
  },

  getUploadedFilePath: function(file) {
    var relative = file && (file.webkitRelativePath || file.name);
    var parts = String(relative || '').replace(/\\/g, '/').split('/');
    if (parts.length > 1) parts.shift();
    return this.normalizePath(parts.join('/'));
  },

  importFiles: async function(fileList, targetFiles) {
    var state = { firstTyp: null, imported: 0, paths: [], folderName: '', directories: {} };
    var files = Array.from(fileList || []);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var path = this.getUploadedFilePath(file);
      if (!path) continue;
      if (!state.folderName && file.webkitRelativePath) {
        state.folderName = file.webkitRelativePath.split('/')[0];
      }
      var dirs = path.split('/').slice(0, -1);
      if (dirs.some(function(dir) { return dir.indexOf('.') === 0 || dir === 'node_modules'; })) continue;
      await this.importBrowserFile(file, path, state, null, targetFiles);
    }
    return state;
  },

  replaceWorkspaceFiles: function(state, stagedFiles, previousFiles) {
    var nextFiles = {};
    for (var i = 0; i < state.paths.length; i++) {
      var path = state.paths[i];
      if (stagedFiles[path]) nextFiles[path] = stagedFiles[path];
    }
    if (!state.firstTyp && previousFiles && previousFiles[this.activeFile] && !nextFiles[this.activeFile]) {
      nextFiles[this.activeFile] = Object.assign({}, previousFiles[this.activeFile], { handle: null });
    }
    this.files = nextFiles;
    this.directories = Object.assign({}, state.directories || {});
    this.registerDirectories(this.activeFile);
    this._nativeSignatures = {};
    this._privateSignatures = {};
    this._localETags = {};
    this._localBaseSources = {};
  },

  notifyDirectoryOpened: function(state, label, onLoaded) {
    var loadedFile = state.paths.indexOf(EditorConfig.files.defaultMain) !== -1
      ? EditorConfig.files.defaultMain
      : (state.firstTyp || this.activeFile);
    showToast(label);
    if (onLoaded) onLoaded(loadedFile);
  },

  openUploadedDirectory: function(onLoaded) {
    var input = document.getElementById('folderUploadInput');
    if (!input) {
      showToast('Folder upload is not available in this browser.');
      return;
    }
    input.onchange = async function() {
      var files = Array.from(input.files || []);
      input.value = '';
      if (files.length === 0) {
        showToast('The selected folder contains no readable files.');
        return;
      }
      var previousFiles = Object.assign({}, TypstVFS.files);
      var stagedFiles = {};
      var state;
      try {
        state = await TypstVFS.importFiles(files, stagedFiles);
        if (state.imported === 0) {
          showToast('The selected folder contains no readable files.');
          return;
        }
        TypstVFS.replaceWorkspaceFiles(state, stagedFiles, previousFiles);
        TypstVFS.directoryHandle = null;
        TypstVFS.pendingDirectoryHandle = null;
        TypstVFS.directoryName = state.folderName || 'Uploaded folder';
      } catch (err) {
        console.warn('Folder upload failed:', err);
        showToast('Could not upload folder.');
        return;
      }
      var label = 'Uploaded folder: ' + (state.folderName || 'selected folder') + ' (' + state.imported + ' files)';
      TypstVFS.notifyDirectoryOpened(state, label, onLoaded);
    };
    input.value = '';
    input.click();
  },

  openNativeDirectory: async function(onLoaded) {
    if (this.localMode) {
      showToast('Workspace folder: ' + (this.directoryName || 'current folder'));
      return;
    }
    if (typeof window.showDirectoryPicker === 'function') {
      var previousFiles = Object.assign({}, this.files);
      var previousDirectoryHandle = this.directoryHandle;
      var stagedFiles = {};
      var state;
      try {
        var dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        state = { firstTyp: null, imported: 0, paths: [], folderName: dirHandle.name, directories: {} };
        await this.readDirectoryRecursive(dirHandle, '', state, stagedFiles);
      } catch (err) {
        this.directoryHandle = previousDirectoryHandle;
        if (err && err.name === 'AbortError') return;
        this.openUploadedDirectory(onLoaded);
        return;
      }
      this.setDirectoryHandle(dirHandle);
      this.pendingDirectoryHandle = dirHandle;
      this.replaceWorkspaceFiles(state, stagedFiles, previousFiles);
      this.notifyDirectoryOpened(state, 'Opened folder: ' + dirHandle.name, onLoaded);
      return;
    }
    this.openUploadedDirectory(onLoaded);
  }
};
TypstVFS.initDefault();

export { TypstVFS };

// *************************************************************************/
// Extracted from new.html lines 2542-2668.

import { EditorConfig, EditorDefaults, showToast } from './config.js';

/*************************************************************************
 * 3. VIRTUAL FILE SYSTEM (Recursive Directories & MIME-Aware Detection)
 *************************************************************************/
var TypstVFS = {
  activeFile: EditorConfig.files.defaultMain,
  directoryHandle: null,
  files: {},
  _tempFileSeq: 0,

  initDefault: function() {
    this.files[EditorConfig.files.defaultMain] = {
      name: EditorConfig.files.defaultMain,
      kind: 'text',
      mime: 'text/plain',
      content: EditorDefaults.initialSource,
      handle: null,
      bytes: null
    };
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

  getFileSignature: function(entry) {
    if (!entry) return '';
    if (entry.kind !== 'image') {
      return 't:' + (typeof entry.content === 'string' ? entry.content.length + ':' + entry.content : '');
    }
    var bytes = entry.bytes || this.dataUrlToBytes(entry.content);
    var length = bytes ? bytes.byteLength : String(entry.content || '').length;
    // ponytail: FNV-1a is sufficient for cache invalidation; use SHA-256 if collisions matter.
    var hash = 2166136261;
    if (bytes) {
      for (var i = 0; i < bytes.length; i++) {
        hash ^= bytes[i];
        hash = Math.imul(hash, 16777619);
      }
    } else {
      var content = String(entry.content || '');
      for (var c = 0; c < content.length; c++) {
        hash ^= content.charCodeAt(c);
        hash = Math.imul(hash, 16777619);
      }
    }
    return 'b:' + length + ':' + (hash >>> 0);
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
        } else if (entry.kind === 'image') {
          var imgBytes = entry.bytes || this.dataUrlToBytes(entry.content);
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

  saveToNativeHandle: async function(name, content) {
    var entry = this.getFile(name);
    try {
      if (entry && entry.handle && entry.handle.createWritable) {
        var writable = await entry.handle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      }
      var dir = await this.getNativeDirectoryHandle(name);
      if (dir && dir.getFileHandle) {
        var fh = await dir.getFileHandle(this.normalizePath(name).split('/').pop(), { create: true });
        if (entry) entry.handle = fh;
        var writable2 = await fh.createWritable();
        await writable2.write(content);
        await writable2.close();
        return true;
      }
    } catch (err) {
      console.warn('Native File API write error:', err);
    }
    return false;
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
    var state = { firstTyp: null, imported: 0, paths: [], folderName: '' };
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
    if (typeof window.showDirectoryPicker === 'function') {
      var previousFiles = Object.assign({}, this.files);
      var previousDirectoryHandle = this.directoryHandle;
      var stagedFiles = {};
      var state;
      try {
        var dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        state = { firstTyp: null, imported: 0, paths: [], folderName: dirHandle.name };
        await this.readDirectoryRecursive(dirHandle, '', state, stagedFiles);
      } catch (err) {
        this.directoryHandle = previousDirectoryHandle;
        if (err && err.name === 'AbortError') return;
        this.openUploadedDirectory(onLoaded);
        return;
      }
      this.directoryHandle = dirHandle;
      this.replaceWorkspaceFiles(state, stagedFiles, previousFiles);
      this.notifyDirectoryOpened(state, 'Opened folder: ' + dirHandle.name, onLoaded);
      return;
    }
    this.openUploadedDirectory(onLoaded);
  }
};
TypstVFS.initDefault();

export { TypstVFS };

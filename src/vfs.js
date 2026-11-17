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
    return String(name || '').trim().replace(/^(\.\/|\/)+/, '');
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

  putFile: function(name, content, kind, handle, mime, bytes) {
    var cleanName = this.normalizePath(name);
    var resolvedKind = kind || this.detectFileKind(cleanName, mime);
    var binBytes = bytes || null;
    if (!binBytes && resolvedKind === 'image' && typeof content === 'string' && content.indexOf('data:') === 0) {
      binBytes = this.dataUrlToBytes(content);
    }
    this.files[cleanName] = {
      name: cleanName,
      kind: resolvedKind,
      mime: mime || (resolvedKind === 'image' ? 'image/png' : 'text/plain'),
      content: content,
      bytes: binBytes,
      handle: handle || (this.files[cleanName] && this.files[cleanName].handle) || null
    };
  },

  getFile: function(name, relativeToFile) {
    var raw = String(name || '').trim();
    if (!raw) return null;
    var clean = this.normalizePath(raw);
    if (this.files[clean]) return this.files[clean];
    if (relativeToFile && !raw.startsWith('/')) {
      var baseDir = this.normalizePath(relativeToFile).split('/');
      baseDir.pop();
      var parts = raw.split('/');
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] === '.' || parts[i] === '') continue;
        if (parts[i] === '..') baseDir.pop();
        else baseDir.push(parts[i]);
      }
      var relResolved = baseDir.join('/');
      if (this.files[relResolved]) return this.files[relResolved];
    }
    // Fallback by basename match
    var base = clean.split('/').pop();
    var keys = Object.keys(this.files);
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === base || keys[k].endsWith('/' + base)) {
        return this.files[keys[k]];
      }
    }
    return null;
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
      var sig = entry.kind === 'text'
        ? ('t:' + (typeof entry.content === 'string' ? entry.content.length + ':' + entry.content : ''))
        : ('b:' + (entry.bytes ? entry.bytes.byteLength : String(entry.content || '').length));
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

  saveToNativeHandle: async function(name, content) {
    var entry = this.getFile(name);
    try {
      if (entry && entry.handle && entry.handle.createWritable) {
        var writable = await entry.handle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      }
      if (this.directoryHandle && this.directoryHandle.getFileHandle) {
        var fh = await this.directoryHandle.getFileHandle(name, { create: true });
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

  readDirectoryRecursive: async function(dirHandle, prefix, state) {
    for await (var entry of dirHandle.values()) {
      var relPath = prefix ? (prefix + '/' + entry.name) : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name.indexOf('.') !== 0 && entry.name !== 'node_modules') {
          await this.readDirectoryRecursive(entry, relPath, state);
        }
      } else if (entry.kind === 'file') {
        var file = await entry.getFile();
        var fKind = this.detectFileKind(file, file.type);
        if (fKind === 'image') {
          var dataUrl = await new Promise(function(resolve) {
            var fr = new FileReader();
            fr.onload = function() { resolve(fr.result); };
            fr.readAsDataURL(file);
          });
          this.putFile(relPath, dataUrl, 'image', entry, file.type);
        } else {
          try {
            var txt = await file.text();
            if (txt.indexOf(String.fromCharCode(0)) === -1) {
              this.putFile(relPath, txt, 'text', entry, file.type);
              if (!state.firstTyp && /\.typ$/i.test(relPath)) {
                state.firstTyp = relPath;
              }
            }
          } catch (e) {
            console.warn('Skipping unreadable workspace file ' + relPath + ':', e);
          }
        }
      }
    }
  },

  openNativeDirectory: async function(onLoaded) {
    if (!window.showDirectoryPicker) {
      showToast('File System Access API not supported in this browser.');
      return;
    }
    try {
      var dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.directoryHandle = dirHandle;
      var state = { firstTyp: null };
      await this.readDirectoryRecursive(dirHandle, '', state);
      if (state.firstTyp) this.activeFile = state.firstTyp;
      showToast('Opened folder: ' + dirHandle.name);
      if (onLoaded) onLoaded(this.activeFile);
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        showToast('Could not open folder.');
      }
    }
  }
};
TypstVFS.initDefault();

export { TypstVFS };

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
      handle: null
    };
  },

  detectFileKind: function(fileOrName, mimeType) {
    if (mimeType && mimeType.indexOf('image/') === 0) return 'image';
    if (mimeType && mimeType.indexOf('text/') === 0) return 'text';
    var name = typeof fileOrName === 'string' ? fileOrName : (fileOrName && fileOrName.name ? fileOrName.name : '');
    if (/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico|avif)$/i.test(name)) return 'image';
    return 'text';
  },

  putFile: function(name, content, kind, handle, mime) {
    var resolvedKind = kind || this.detectFileKind(name, mime);
    this.files[name] = {
      name: name,
      kind: resolvedKind,
      mime: mime || (resolvedKind === 'image' ? 'image/*' : 'text/plain'),
      content: content,
      handle: handle || (this.files[name] && this.files[name].handle) || null
    };
  },

  getFile: function(name) {
    var clean = String(name || '').replace(/^\.\//, '');
    return this.files[clean] || null;
  },

  getImageFiles: function() {
    var names = Object.keys(this.files);
    var imgs = [];
    for (var i = 0; i < names.length; i++) {
      if (this.files[names[i]].kind === 'image') imgs.push(names[i]);
    }
    return imgs;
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
            if (txt.indexOf('\u0000') === -1) {
              this.putFile(relPath, txt, 'text', entry, file.type);
              if (!state.firstTyp && /\.typ$/i.test(relPath)) {
                state.firstTyp = relPath;
              }
            }
          } catch (e) {}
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

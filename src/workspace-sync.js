import { TypstVFS } from './vfs.js';

export class WorkspaceSync {
  constructor(api, editor, hooks) {
    this.api = api;
    this.editor = editor;
    this.hooks = hooks || {};
    this.conflict = null;
    this.started = false;
    this.reconciling = false;
    this.reconcileAgain = false;
  }

  start() {
    if (this.started || !this.api) return;
    this.started = true;
    this.api.connectEvents({
      onOpen: () => this.resync(),
      onWorkspace: (event) => this.handleEvent(event),
      onError: () => {
        if (!this.conflict && !this.editor.refreshLastSavedStatus()) {
          this.editor.setSaveStatus('Reconnecting to folder…', 'saving');
        }
      },
    });
  }

  stop() {
    this.started = false;
    if (this.api) this.api.disconnectEvents();
  }

  async handleEvent(event) {
    if (!event || !Array.isArray(event.changes)) return;
    if (event.origin && event.origin === this.api.clientId) return;
    await this.applyChanges(event.changes);
  }

  async resync() {
    if (this.reconciling) {
      this.reconcileAgain = true;
      return;
    }
    this.reconciling = true;
    try {
      var writeSeqBefore = Object.assign({}, TypstVFS._localWriteSeq || {});
      var snapshot = await this.api.workspace();
      var changes = [];
      var remote = new Map(snapshot.files.map(function(meta) { return [meta.path, meta]; }));
      Object.keys(TypstVFS.files).forEach((path) => {
        var seqChanged = (TypstVFS._localWriteSeq && (TypstVFS._localWriteSeq[path] || 0) !== (writeSeqBefore[path] || 0));
        if ((TypstVFS.isLocalWriteInFlight && TypstVFS.isLocalWriteInFlight(path)) || seqChanged) {
          this.reconcileAgain = true;
          return;
        }
        var meta = remote.get(path);
        if (!meta) changes.push({ path, type: 'deleted', kind: TypstVFS.files[path].kind });
        else if (TypstVFS._localETags[path] !== meta.hash) {
          if (TypstVFS.isKnownLocalHash && TypstVFS.isKnownLocalHash(path, meta.hash)) {
            this.reconcileAgain = true;
            return;
          }
          changes.push(Object.assign({}, meta, { type: 'changed' }));
        }
      });
      snapshot.files.forEach((meta) => {
        if (!TypstVFS.files[meta.path]) changes.push(Object.assign({}, meta, { type: 'added' }));
      });
      await this.applyChanges(changes);
      TypstVFS.directories = {};
      (snapshot.directories || []).forEach((dir) => { TypstVFS.directories[dir] = true; });
      Object.keys(TypstVFS.files).forEach((path) => TypstVFS.registerDirectories(path));
      if (!this.conflict && !this.editor.refreshLastSavedStatus()) {
        this.editor.setSaveStatus('Folder connected', 'saved');
      }
    } catch (err) {
      console.warn('Workspace reconciliation failed:', err);
      this.editor.setSaveStatus('Folder sync failed', 'error', err.message || String(err));
    } finally {
      this.reconciling = false;
      this.changed();
      if (this.reconcileAgain) {
        this.reconcileAgain = false;
        this.resync();
      }
    }
  }

  async applyChanges(changes) {
    var directoryChanges = changes.filter(function(change) { return change.kind === 'directory'; });
    var fileChanges = changes.filter(function(change) { return change.kind !== 'directory'; });
    directoryChanges.forEach((change) => {
      if (change.type === 'deleted') delete TypstVFS.directories[change.path];
      else TypstVFS.directories[change.path] = true;
    });
    var renameTarget = null;
    var activePath = TypstVFS.activeFile;
    var deletedActive = fileChanges.find(function(change) { return change.type === 'deleted' && change.path === activePath; });
    if (deletedActive && deletedActive.hash) {
      var matchingAdd = fileChanges.find(function(change) {
        return change.type === 'added' && change.hash && change.hash === deletedActive.hash;
      });
      if (matchingAdd) renameTarget = matchingAdd.path;
    }
    for (var change of fileChanges) {
      if (change.type === 'deleted') await this.applyDeletion(change, renameTarget);
      else await this.applyFile(change);
    }
    if (renameTarget && TypstVFS.activeFile === '' && TypstVFS.files[renameTarget]) {
      this.editor.switchToFile(renameTarget, { skipSync: true });
    }
    this.changed();
  }

  async applyFile(meta) {
    if (TypstVFS.isLocalWriteInFlight && TypstVFS.isLocalWriteInFlight(meta.path)) return;
    if (meta.hash && TypstVFS.isKnownLocalHash && TypstVFS.isKnownLocalHash(meta.path, meta.hash)) return;
    var loaded = await this.readFile(meta);
    var path = loaded.entry.name;
    if (TypstVFS.isLocalWriteInFlight && TypstVFS.isLocalWriteInFlight(path)) return;
    var current = TypstVFS.getFile(path, null, false);
    var isActive = path === TypstVFS.activeFile;
    var normalizeNl = function(s) { return String(s || '').replace(/\r\n/g, '\n'); };
    var matchesLocal = Boolean(current) && (isActive
      ? (loaded.entry.kind === 'text' && normalizeNl(loaded.entry.content) === normalizeNl(this.editor.rawSource))
      : TypstVFS.getFileSignature(loaded.entry) === TypstVFS.getFileSignature(current));
    if (matchesLocal) {
      var keepText = isActive ? this.editor.rawSource : current.content;
      TypstVFS.putFile(path, keepText, loaded.entry.kind, null, loaded.entry.mime, loaded.entry.bytes);
      TypstVFS.markLocalSynced(path, { hash: loaded.hash, content: loaded.entry.kind === 'text' ? keepText : undefined });
      this.clearConflict();
      return;
    }
    var baseContent = TypstVFS._localBaseSources[path];
    var lastAutosave = this.editor._lastAutosaveSource;
    var dirty = current && (isActive
      ? (this.editor.rawSource !== (baseContent ?? current.content) || this.editor.rawSource !== current.content)
      : TypstVFS.getFileSignature(current) !== TypstVFS._nativeSignatures[path]);
    if (dirty) {
      // Favor active in-editor changes over transient disk differences and auto-overwrite on next save.
      TypstVFS._localETags[path] = loaded.hash;
      TypstVFS.markFileChanged(path);
      this.clearConflict();
      if (this.editor.scheduleAutosave) this.editor.scheduleAutosave();
      return;
    }
    var matchesKnownBase = current && loaded.entry.kind === 'text' && (
      (typeof baseContent === 'string' && loaded.entry.content === baseContent) ||
      (typeof lastAutosave === 'string' && loaded.entry.content === lastAutosave)
    );
    if (matchesKnownBase) {
      TypstVFS._localETags[path] = loaded.hash;
      TypstVFS.recordKnownHash && TypstVFS.recordKnownHash(path, loaded.hash);
      return;
    }

    TypstVFS.putFile(path, loaded.entry.content, loaded.entry.kind, null, loaded.entry.mime, loaded.entry.bytes);
    TypstVFS.markLocalSynced(path, { hash: loaded.hash });
    if (isActive) this.applyActiveBuffer(loaded.entry.content, true);
  }

  async applyDeletion(change, renameTarget) {
    var path = change.path;
    if (TypstVFS.isLocalWriteInFlight && TypstVFS.isLocalWriteInFlight(path)) return;
    var current = TypstVFS.getFile(path, null, false);
    if (!current) return;
    var isActive = path === TypstVFS.activeFile;
    var dirty = isActive
      ? this.editor.rawSource !== (TypstVFS._localBaseSources[path] ?? current.content)
      : TypstVFS.getFileSignature(current) !== TypstVFS._nativeSignatures[path];
    if (dirty) {
      delete TypstVFS._localETags[path];
      TypstVFS.markFileChanged(path);
      this.clearConflict();
      if (this.editor.scheduleAutosave) this.editor.scheduleAutosave();
      return;
    }
    delete TypstVFS.files[path];
    TypstVFS.forgetLocalFile(path);
    if (isActive) {
      if (renameTarget) {
        TypstVFS.activeFile = '';
        this.editor.rawSource = '';
      } else {
        this.switchAfterActiveRemoval();
      }
    }
  }

  async readFile(meta) {
    var result = await this.api.readFile(meta.path);
    var kind = meta.kind || TypstVFS.detectFileKind(meta.path, meta.mime);
    var content = '';
    var bytes = result.data;
    if (kind === 'text') {
      content = new TextDecoder().decode(bytes);
      if (content.indexOf(String.fromCharCode(0)) !== -1) kind = 'binary';
    } else if (kind === 'image') {
      content = await TypstVFS.bytesToDataUrl(bytes, meta.mime);
    }
    return {
      hash: (result.meta && result.meta.hash) || meta.hash,
      entry: {
        name: meta.path,
        kind,
        mime: meta.mime || (result.meta && result.meta.mime) || '',
        content,
        bytes: kind === 'text' ? null : bytes,
        handle: null,
      },
    };
  }

  applyActiveBuffer(content, preserveCursor) {
    var cursors = preserveCursor ? this.editor.cursors.slice() : [{ anchor: 0, head: 0, preferredX: null }];
    this.editor.rawSource = content;
    this.editor.cursors = cursors.map(function(cursor) {
      return {
        anchor: Math.max(0, Math.min(content.length, cursor.anchor || 0)),
        head: Math.max(0, Math.min(content.length, cursor.head || 0)),
        preferredX: cursor.preferredX ?? null,
      };
    });
    this.editor.undoStack = [];
    this.editor.redoStack = [];
    this.editor.destroyActiveInlineCm();
    if (this.editor._sourceCm) {
      this.editor._sourceCm.destroy();
      this.editor._sourceCm = null;
    }
    this.editor.render(false);
  }

  switchAfterActiveRemoval() {
    var next = Object.keys(TypstVFS.files).sort().find(function(path) { return /\.typ$/i.test(path); });
    if (next) {
      this.editor.switchToFile(next, { skipSync: true });
      return;
    }
    TypstVFS.activeFile = '';
    this.editor.rawSource = '';
    this.editor.cursors = [{ anchor: 0, head: 0, preferredX: null }];
    this.editor.render(false);
  }

  async handleSaveConflict(error, path) {
    try {
      var snapshot = await this.api.workspace();
      var meta = snapshot.files.find(function(file) { return file.path === path; });
      var current = TypstVFS.getFile(path, null, false);
      var isActive = path === TypstVFS.activeFile;
      var normalizeNl = function(s) { return String(s || '').replace(/\r\n/g, '\n'); };
      if (meta) {
        var loaded = await this.readFile(meta);
        var matchesLocal = isActive
          ? (loaded.entry.kind === 'text' && normalizeNl(loaded.entry.content) === normalizeNl(this.editor.rawSource))
          : (current && TypstVFS.getFileSignature(loaded.entry) === TypstVFS.getFileSignature(current));
        if (matchesLocal) {
          var syncContent = isActive ? this.editor.rawSource : (current ? current.content : loaded.entry.content);
          TypstVFS.putFile(path, syncContent, loaded.entry.kind, null, loaded.entry.mime, loaded.entry.bytes);
          TypstVFS.markLocalSynced(path, { hash: loaded.hash, content: loaded.entry.kind === 'text' ? syncContent : undefined });
          this.clearConflict();
          if (!this.editor.refreshLastSavedStatus || !this.editor.refreshLastSavedStatus()) {
            this.editor.setSaveStatus('Folder connected', 'saved');
          }
          return true;
        }
        TypstVFS._localETags[path] = loaded.hash;
      } else {
        delete TypstVFS._localETags[path];
      }

      // Our active changes always win on save conflicts: adopt fresh disk state/ETag and auto-overwrite.
      this.clearConflict();
      if (isActive && typeof this.editor.syncToVFS === 'function') {
        this.editor.syncToVFS();
        current = TypstVFS.getFile(path, null, false);
      }
      var targetContent = isActive ? this.editor.rawSource : (current ? current.content : '');
      var targetBytes = current ? current.bytes : null;
      if (TypstVFS.localMode && TypstVFS.localApi && typeof TypstVFS.localApi.writeFile === 'function') {
        TypstVFS.markFileChanged(path);
        var retry = await TypstVFS.saveToFileSystem(path, targetContent, targetBytes);
        if (retry && retry.native) {
          this.changed();
          return true;
        }
      } else {
        TypstVFS.markFileChanged(path);
        if (this.editor.scheduleAutosave) this.editor.scheduleAutosave();
        return false;
      }
      if (this.editor.scheduleAutosave) this.editor.scheduleAutosave();
      return false;
    } catch (syncErr) {
      console.warn('Could not reconcile save conflict:', syncErr);
      if (this.editor.scheduleAutosave) this.editor.scheduleAutosave();
      return false;
    }
  }

  showConflict(change, loaded) {
    this.conflict = { change, loaded };
    var banner = document.getElementById('workspaceConflictBanner');
    var text = document.getElementById('workspaceConflictText');
    if (text) {
      text.textContent = change.type === 'deleted'
        ? change.path + ' was deleted or moved on disk while you had unsaved changes.'
        : change.path + ' changed on disk while you had unsaved changes.';
    }
    if (banner) banner.hidden = false;
    this.editor.setSaveStatus('Changed on disk', 'error');
  }

  clearConflict() {
    this.conflict = null;
    var banner = document.getElementById('workspaceConflictBanner');
    if (banner) banner.hidden = true;
  }

  async reloadConflict() {
    if (!this.conflict) return;
    var conflict = this.conflict;
    this.clearConflict();
    if (conflict.change.type === 'deleted') {
      var current = TypstVFS.getFile(conflict.change.path, null, false);
      if (current) {
        delete TypstVFS.files[conflict.change.path];
        TypstVFS.forgetLocalFile(conflict.change.path);
        if (TypstVFS.activeFile === conflict.change.path) this.switchAfterActiveRemoval();
      }
    } else {
      var loaded = conflict.loaded || await this.readFile(conflict.change);
      TypstVFS.putFile(loaded.entry.name, loaded.entry.content, loaded.entry.kind, null, loaded.entry.mime, loaded.entry.bytes);
      TypstVFS.markLocalSynced(loaded.entry.name, { hash: loaded.hash });
      if (TypstVFS.activeFile === loaded.entry.name) this.applyActiveBuffer(loaded.entry.content, false);
    }
    this.editor.setSaveStatus('Reloaded from disk', 'saved');
    this.changed();
  }

  async keepMine() {
    if (!this.conflict) return;
    var conflict = this.conflict;
    var path = conflict.change.path;
    this.clearConflict();
    if (conflict.change.type === 'deleted') delete TypstVFS._localETags[path];
    else if (conflict.change.hash) TypstVFS._localETags[path] = conflict.change.hash;
    if (path === TypstVFS.activeFile) {
      this.editor.syncToVFS();
      await this.editor.flushAutosave();
    } else {
      var entry = TypstVFS.getFile(path, null, false);
      if (entry) await TypstVFS.saveToFileSystem(path, entry.content, entry.bytes);
    }
    this.changed();
  }

  changed() {
    if (this.hooks.onFilesChanged) this.hooks.onFilesChanged();
  }
}

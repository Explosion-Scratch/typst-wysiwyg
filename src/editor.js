import { EditorConfig, escapeHtml, showToast } from './config.js';
import { TypstBidirectionalCursor } from './cursor.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstSyntaxHighlighter } from './highlight.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstVFS } from './vfs.js';
import { TypstPackageCache } from './package-cache.js';
import { lastSavedStatusText } from './save-status.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { createTypstCodeEditor } from './code-editor.js';
import { createZip } from './zip.js';
import { mirrorSession, saveSession } from './session-store.js';

function TypstWYSIWYGEditor(opts) {
  this.workspaceEl = opts.workspaceEl;
  this.scaleStageEl = opts.scaleStageEl;
  this.pageEl = opts.pageEl;
  this.contentEl = opts.contentEl;
  this.selectionLayerEl = opts.selectionLayerEl;
  this.caretLayerEl = opts.caretLayerEl;
  this.hiddenInput = opts.hiddenInput;
  this.sourceModeContainer = opts.sourceModeContainer;

  this.rawSource = TypstVFS.getFile(TypstVFS.activeFile).content;
  this.cursors = [{ anchor: 0, head: 0, preferredX: null }];
  this.undoStack = [];
  this.redoStack = [];

  this.cursorEngine = new TypstBidirectionalCursor(
    this.pageEl,
    this.contentEl,
    this.selectionLayerEl,
    this.caretLayerEl
  );

  this.lastCompile = null;
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._activeInlineCm = null;
  this._sourceCm = null;
  this._justTyped = false;

  this.hoveredOwnerId = null;
  this.ownerSeq = 0;

  this.viewMode = 'wysiwyg';
  this.svgViewMode = false;
  this.zoomFactor = null;
  this.selectedThumbPages = new Set();
  this.lastSelectedThumbPage = null;

  this.isMouseSelecting = false;
  this.mouseDownClientX = 0;
  this.mouseDownClientY = 0;
  this.hasExceededDragThreshold = false;
  this.activeScrub = null;
  this.lspItems = [];
  this.lspActiveIndex = 0;

  this.tableRegistry = [];
  this.selectedTableCells = null;
  this.isTableCellDragging = null;
  this.contextTableTarget = { tableIdx: 0, rowIdx: 0, colIdx: 0 };
  this.pageStartOffsets = [0];

  this.pendingImageDataUrl = null;
  this.lastSavedAt = 0;
  this._sessionSaveTimer = 0;
  this._autosaveTimer = 0;
  this._autosaveRunning = false;
  this._autosaveRunningPromise = null;
  this._autosaveAgain = false;
  this._restoring = false;
}

TypstWYSIWYGEditor.prototype.hasActiveRangeSelection = function() {
  for (var i = 0; i < this.cursors.length; i++) {
    if (this.cursors[i].anchor !== this.cursors[i].head) return true;
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isRangeFocused = function(start, end, inclusiveEnd) {
  if (this.hasActiveRangeSelection()) return false;
  for (var i = 0; i < this.cursors.length; i++) {
    var h = this.cursors[i].head;
    if (inclusiveEnd ? (h >= start && h <= end) : (h >= start && h < end)) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isCodeBlockFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head > start && c.head <= end) return true;
    } else {
      if (minC >= start && maxC <= end) return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isInlinePillFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head > start && c.head <= end) return true;
    } else {
      if (minC >= start && maxC <= end) return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isHeaderFocused = function(callStart, headerEnd) {
  if (this.hasActiveRangeSelection()) return false;
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    if (c.anchor === c.head && c.head > callStart && c.head < headerEnd) return true;
  }
  return false;
};

TypstWYSIWYGEditor.prototype.pushUndo = function() {
  var snap = {
    source: this.rawSource,
    cursors: JSON.parse(JSON.stringify(this.cursors))
  };
  if (this.undoStack.length > 0 && this.undoStack[this.undoStack.length - 1].source === snap.source) {
    return;
  }
  this.undoStack.push(snap);
  if (this.undoStack.length > EditorConfig.files.maxUndoHistory) this.undoStack.shift();
  this.redoStack = [];
};

TypstWYSIWYGEditor.prototype.syncToVFS = function() {
  var entry = TypstVFS.getFile(TypstVFS.activeFile);
  if (!entry) return false;
  if (entry.content === this.rawSource) return false;
  entry.content = this.rawSource;
  TypstVFS.markFileChanged(entry.name);
  return true;
};

TypstWYSIWYGEditor.prototype.setSaveStatus = function(text, state, detail) {
  var status = document.getElementById('saveStatus');
  if (!status) return;
  this._showingRelativeSave = String(text).startsWith('Last saved');
  status.textContent = text;
  status.dataset.state = state || 'saved';
  status.title = detail || text;
};

TypstWYSIWYGEditor.prototype.updateLastSavedStatus = function(location) {
  if (!this.lastSavedAt) return false;
  location = location || '';
  this._saveLocation = location;
  var absolute = new Date(this.lastSavedAt).toLocaleString();
  this.setSaveStatus(lastSavedStatusText(this.lastSavedAt, location), location ? 'local' : 'saved', absolute);
  this._showingRelativeSave = true;
  return true;
};

TypstWYSIWYGEditor.prototype.refreshLastSavedStatus = function() {
  if (!this._showingRelativeSave) return false;
  return this.updateLastSavedStatus(this._saveLocation || '');
};

TypstWYSIWYGEditor.prototype.scheduleSessionSave = function() {
  if (this._restoring) return;
  var self = this;
  mirrorSession(this);
  clearTimeout(this._sessionSaveTimer);
  this._sessionSaveTimer = setTimeout(function() {
    saveSession(self).catch(function(err) {
      console.warn('Could not persist the workspace session:', err);
    });
  }, 120);
};

TypstWYSIWYGEditor.prototype.flushSessionSave = function() {
  clearTimeout(this._sessionSaveTimer);
  return saveSession(this);
};

TypstWYSIWYGEditor.prototype.scheduleAutosave = function() {
  if (this._restoring) return;
  var self = this;
  this.setSaveStatus('Saving…', 'saving');
  clearTimeout(this._autosaveTimer);
  this._autosaveTimer = setTimeout(function() {
    self.autosaveToFileSystem();
  }, EditorConfig.timing.autosaveDebounceMs);
};

TypstWYSIWYGEditor.prototype.autosaveToFileSystem = function() {
  if (this._restoring) return Promise.resolve();
  if (this._autosaveRunning) {
    this._autosaveAgain = true;
    return this._autosaveRunningPromise || Promise.resolve();
  }
  var self = this;
  this._autosaveRunning = true;
  this._autosaveRunningPromise = (async function() {
    self.syncToVFS();
    try {
      var result = await TypstVFS.saveDirtyToFileSystem();
      if (result.failed > 0) {
        self.setSaveStatus('Save failed', 'error', result.error?.message || String(result.error || 'Some files could not be saved.'));
        if (result.error?.status === 409 && self._workspaceSync) {
          self._workspaceSync.handleSaveConflict(result.error, result.failedPaths?.[0] || TypstVFS.activeFile);
        }
      } else if (result.saved > 0 || result.native || result.privateSaved) {
        self.lastSavedAt = Date.now();
        self.updateLastSavedStatus(result.native ? '' : ' in browser');
      }
      if (TypstVFS.localMode) {
        TypstPackageCache.refresh().catch(function(err) {
          console.warn('Typst package prefetch failed:', err);
        });
      }
      await self.flushSessionSave();
      return result;
    } catch (err) {
      console.warn('Autosave failed:', err);
      self.setSaveStatus('Save failed', 'error', err.message || String(err));
      return null;
    } finally {
      self._autosaveRunning = false;
      self._autosaveRunningPromise = null;
      if (self._autosaveAgain) {
        self._autosaveAgain = false;
        self.scheduleAutosave();
      }
    }
  })();
  return this._autosaveRunningPromise;
};

TypstWYSIWYGEditor.prototype.flushAutosave = async function() {
  clearTimeout(this._autosaveTimer);
  await this.autosaveToFileSystem();
};

TypstWYSIWYGEditor.prototype.saveDocumentZip = async function() {
  this.syncToVFS();
  var sourceName = TypstVFS.normalizePath(TypstVFS.activeFile || EditorConfig.files.defaultMain);
  if (!/\.typ$/i.test(sourceName)) {
    this.setSaveStatus('Open a .typ file to save ZIP', 'error');
    showToast('Open a .typ file before saving a ZIP.');
    return;
  }
  var zipName = sourceName.replace(/\.typ$/i, '') + '.zip';
  this.setSaveStatus('Saving ZIP…', 'saving');
  try {
    var bytes = await createZip([{ name: sourceName, data: this.rawSource }]);
    var savedNative = false;
    try {
      savedNative = await TypstVFS.saveZipToNative(zipName, bytes);
    } catch (err) {
      console.warn('Native ZIP save failed; choosing another location:', err);
    }
    if (!savedNative && typeof window.showSaveFilePicker === 'function') {
      var handle = await window.showSaveFilePicker({
        suggestedName: zipName.split('/').pop(),
        types: [{ description: 'Typst ZIP', accept: { 'application/zip': ['.zip'] } }]
      });
      var writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      savedNative = true;
    }
    if (!savedNative) {
      this.downloadBlob(new Blob([bytes], { type: 'application/zip' }), zipName.split('/').pop());
    }
    this.lastSavedAt = Date.now();
    var time = new Date(this.lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    this.setSaveStatus('Last saved ZIP ' + time, 'saved');
    showToast('Saved ' + zipName);
    await this.flushSessionSave();
  } catch (err) {
    if (err && err.name === 'AbortError') {
      this.setSaveStatus('ZIP save cancelled', 'local');
      return;
    }
    console.warn('ZIP save failed:', err);
    this.setSaveStatus('ZIP save failed', 'error', err.message || String(err));
    showToast('Could not save ZIP: ' + (err.message || err));
  }
};

TypstWYSIWYGEditor.prototype.getPageStartOffsets = function() {
  if (TypstWasmBridge.pageStartOffsets && TypstWasmBridge.pageStartOffsets.length > 1) {
    return TypstWasmBridge.pageStartOffsets;
  }
  return this.pageStartOffsets;
};

TypstWYSIWYGEditor.prototype.applyPageDimensionsFromConfig = function() {
  if (!this.pageEl) return;
  this.pageEl.style.setProperty('--page-width', EditorConfig.page.widthPx + 'px');
  this.pageEl.style.setProperty('--page-min-height', EditorConfig.page.heightPx + 'px');
  this.pageEl.style.setProperty('--page-margin-top', EditorConfig.page.paddingV + 'px');
  this.pageEl.style.setProperty('--page-margin-bottom', EditorConfig.page.paddingV + 'px');
  this.pageEl.style.setProperty('--page-margin-left', EditorConfig.page.paddingH + 'px');
  this.pageEl.style.setProperty('--page-margin-right', EditorConfig.page.paddingH + 'px');
};

TypstWYSIWYGEditor.prototype.destroyActiveInlineCm = function() {
  if (this._activeInlineCm) {
    try {
      this._activeInlineCm.instance.destroy();
    } catch (_) {}
    this._activeInlineCm = null;
  }
};

TypstWYSIWYGEditor.prototype.setViewMode = function(mode) {
  var nextMode = (mode === 'source' || mode === 'svg') ? mode : 'wysiwyg';
  if (this.viewMode === nextMode) return;

  if (this.viewMode === 'wysiwyg' && nextMode !== 'wysiwyg') {
    this.destroyActiveInlineCm();
  }

  this.viewMode = nextMode;
  this.svgViewMode = (nextMode === 'svg');

  var btnW = document.getElementById('btnModeWysiwyg');
  var btnS = document.getElementById('btnModeSource');
  var btnP = document.getElementById('btnModeSvg');
  if (btnW) btnW.classList.toggle('active', nextMode === 'wysiwyg');
  if (btnS) btnS.classList.toggle('active', nextMode === 'source');
  if (btnP) btnP.classList.toggle('active', nextMode === 'svg');

  if (this.workspaceEl) {
    this.workspaceEl.classList.toggle('source-mode', nextMode === 'source');
  }
  if (this.scaleStageEl) {
    this.scaleStageEl.style.display = nextMode === 'source' ? 'none' : '';
  }
  if (this.sourceModeContainer) {
    this.sourceModeContainer.classList.toggle('active', nextMode === 'source');
  }
  this.pageEl.classList.toggle('svg-view-mode', nextMode === 'svg');

  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];

  if (nextMode === 'source') {
    this.mountOrUpdateSourceModeEditor();
    if (this._sourceCm) {
      var cur = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setFileUri(TypstVFS.activeFile);
      this._sourceCm.setValue(this.rawSource, cur.anchor, cur.head);
      this._sourceCm.focus();
    }
  }

  this.render(true);
  this.updateResponsiveScale();
  this.scheduleSessionSave();
};

TypstWYSIWYGEditor.prototype.toggleSvgViewMode = function(forceVal) {
  var wantSvg = forceVal !== undefined ? Boolean(forceVal) : (this.viewMode !== 'svg');
  this.setViewMode(wantSvg ? 'svg' : 'wysiwyg');
};

TypstWYSIWYGEditor.prototype.mountOrUpdateSourceModeEditor = function() {
  var self = this;
  if (!this.sourceModeContainer) return;
  if (!this._sourceCm) {
    this._sourceCm = createTypstCodeEditor({
      parentEl: this.sourceModeContainer,
      initialText: this.rawSource,
      isFullSource: true,
      getBlockStart: function() { return 0; },
      getRawSource: function() { return self.rawSource; },
      getScope: function() { return self.lastCompile ? self.lastCompile.scope : null; },
      onDocChange: function(newText, anchor, head) {
        self.rawSource = newText;
        self.cursors = [{ anchor: anchor, head: head, preferredX: null }];
        self.render(false, { fromSourceEditor: true });
      },
      onSelectionChange: function(anchor, head) {
        self.cursors = [{ anchor: anchor, head: head, preferredX: null }];
        self.updateToolbarActiveStates();
        self.updateFooterStats();
        self.updateDebugInspector();
        self.scheduleSessionSave();
      },
      onSetHeadingLevel: function(lvl) {
        self.applyHeadingLevel(lvl);
      },
      onSave: function() {
        self.executeAction('save-typ');
      },
    });
  }
};

TypstWYSIWYGEditor.prototype.renderSvgDocumentView = function() {
  var pages = TypstWasmBridge.getPageSvgs();
  if (pages.length === 0) {
    this.contentEl.innerHTML = '<div class="typ-wasm-placeholder">Compiling Typst pages…</div>';
    this._lastSvgPageSvgs = [];
    this.selectionLayerEl.innerHTML = '';
    this.caretLayerEl.innerHTML = '';
    return;
  }

  var starts = this.getPageStartOffsets();
  var stage = this.contentEl.querySelector('.svg-view-stage');
  if (!stage) {
    this.contentEl.innerHTML = '<div class="svg-view-stage"></div>';
    stage = this.contentEl.querySelector('.svg-view-stage');
    this._lastSvgPageSvgs = [];
  }

  while (stage.children.length > pages.length) {
    stage.removeChild(stage.lastChild);
  }

  for (var i = 0; i < pages.length; i++) {
    var pStart = starts[i] !== undefined ? starts[i] : 0;
    var pEnd = starts[i + 1] !== undefined ? starts[i + 1] : this.rawSource.length;
    var card = stage.children[i];
    if (!card) {
      card = document.createElement('div');
      card.className = 'svg-page-card';
      card.setAttribute('data-svg-page-idx', String(i));
      stage.appendChild(card);
    }
    card.setAttribute('data-seg-start', String(pStart));
    card.setAttribute('data-seg-end', String(pEnd));
    if (this._lastSvgPageSvgs[i] !== pages[i]) {
      card.innerHTML = pages[i];
    }
  }
  this._lastSvgPageSvgs = pages.slice();
  this.selectionLayerEl.innerHTML = '';
  this.caretLayerEl.innerHTML = '';
};

TypstWYSIWYGEditor.prototype.mountOrUpdateInlineCm = function(blockEl, cmCfg) {
  var self = this;
  var host = blockEl.querySelector('.cm-inline-host');
  if (!host) return;

  var blockText = this.rawSource.slice(cmCfg.start, cmCfg.end);
  var head = this.cursors[0] ? this.cursors[0].head : cmCfg.start;
  var anchor = this.cursors[0] ? this.cursors[0].anchor : head;
  var localAnchor = Math.max(0, Math.min(blockText.length, anchor - cmCfg.start));
  var localHead = Math.max(0, Math.min(blockText.length, head - cmCfg.start));

  if (this._activeInlineCm && this._activeInlineCm.hostEl === host) {
    this._activeInlineCm.start = cmCfg.start;
    this._activeInlineCm.end = cmCfg.end;
    this._activeInlineCm.instance.setValue(blockText, localAnchor, localHead);
    return;
  }

  this.destroyActiveInlineCm();

  var cmStateRef = {
    key: cmCfg.key,
    start: cmCfg.start,
    end: cmCfg.end,
    hostEl: host,
    instance: null,
  };

  var exitBlock = function(targetOffset) {
    var clamped = Math.max(0, Math.min(self.rawSource.length, targetOffset));
    self.destroyActiveInlineCm();
    self.cursors = [{ anchor: clamped, head: clamped, preferredX: null }];
    self.render(true);
    self.hiddenInput.focus();
  };

  cmStateRef.instance = createTypstCodeEditor({
    parentEl: host,
    initialText: blockText,
    isFullSource: false,
    getBlockStart: function() { return cmStateRef.start; },
    getRawSource: function() { return self.rawSource; },
    getScope: function() { return self.lastCompile ? self.lastCompile.scope : null; },
    onDocChange: function(newBlockText, lAnchor, lHead) {
      var prevStart = cmStateRef.start;
      var prevEnd = cmStateRef.end;
      self.pushUndo();
      self.rawSource = self.rawSource.slice(0, prevStart) + newBlockText + self.rawSource.slice(prevEnd);
      var newEnd = prevStart + newBlockText.length;
      cmStateRef.end = newEnd;
      self.cursors = [{ anchor: prevStart + lAnchor, head: prevStart + lHead, preferredX: null }];
      self.render(false, { fromInlineCm: true });
    },
    onSelectionChange: function(lAnchor, lHead) {
      self.cursors = [{
        anchor: cmStateRef.start + lAnchor,
        head: cmStateRef.start + lHead,
        preferredX: null,
      }];
      self.updateToolbarActiveStates();
      self.updateFooterStats();
      self.updateDebugInspector();
    },
    onExitUp: function() {
      if (cmStateRef.start > 0) {
        exitBlock(cmStateRef.start - 1);
      }
    },
    onExitDown: function() {
      if (cmStateRef.end < self.rawSource.length) {
        exitBlock(cmStateRef.end + 1);
      }
    },
    onEscape: function() {
      // Escape means "done editing": place the cursor just past the block so the
      // statement renders instead of staying in an editing state at its boundary.
      exitBlock(cmStateRef.end + 1);
    },
    onSetHeadingLevel: function(lvl) {
      self.applyHeadingLevel(lvl);
    },
    onSave: function() {
      self.executeAction('save-typ');
    },
  });

  cmStateRef.instance.setSelection(localAnchor, localHead);
  cmStateRef.instance.focus();
  this._activeInlineCm = cmStateRef;
};

TypstWYSIWYGEditor.prototype.reconcileWysiwygBlocks = function(blocks, fromInlineCm) {
  var container = this.contentEl;
  var prevBlocks = this._renderedBlocks || [];
  var syncIncludePreviewTarget = function(domEl, cmConfig) {
    if (!cmConfig || cmConfig.includePath === undefined) return;
    var preview = domEl.querySelector('.typ-wasm-live-preview');
    if (!preview) return;
    preview.setAttribute('data-include-file', cmConfig.includePath);
    preview.setAttribute('aria-label', 'Open included file: ' + cmConfig.includePath);
    preview.setAttribute('title', 'Open included file: ' + cmConfig.includePath);
  };
  // Focus state must be captured before any innerHTML replacement silently blurs
  // a mounted inline CM.
  var activeCmHadFocus = Boolean(
    this._activeInlineCm && this._activeInlineCm.hostEl &&
    document.activeElement && this._activeInlineCm.hostEl.contains(document.activeElement)
  );
  if (fromInlineCm && this._activeInlineCm) {
    var activeHost = this._activeInlineCm.hostEl;
    var activeBlockEl = activeHost.closest ? activeHost.closest('.wysiwyg-block') : null;
    if (activeBlockEl && activeBlockEl.parentNode === container) {
      var activeIdx = Array.prototype.indexOf.call(container.children, activeBlockEl);
      if (activeIdx !== -1 && container.children.length === blocks.length) {
        for (var k = 0; k < blocks.length; k++) {
          var blk = blocks[k];
          var domEl = container.children[k];
          if (k === activeIdx) {
            if (blk.cmConfig) {
              this._activeInlineCm.start = blk.cmConfig.start;
              this._activeInlineCm.end = blk.cmConfig.end;
              if (blk.cmConfig.previewHtml !== undefined) {
                var prevNode = domEl.querySelector('.typ-wasm-live-preview, .math-live-tooltip');
                if (prevNode && prevNode.innerHTML !== blk.cmConfig.previewHtml) {
                  prevNode.innerHTML = blk.cmConfig.previewHtml;
                }
              }
              syncIncludePreviewTarget(domEl, blk.cmConfig);
            }
          } else if (!prevBlocks[k] || prevBlocks[k].html !== blk.html || domEl._pbDirty) {
            domEl.innerHTML = blk.html;
            domEl._pbDirty = false;
          }
        }
        this._renderedBlocks = blocks;
        return;
      }
    }
  }

  var existingCount = container.children.length;
  var commonLen = Math.min(existingCount, blocks.length);

  while (container.children.length > blocks.length) {
    container.removeChild(container.lastChild);
  }

  var focusedCmBlockEl = null;
  var focusedCmConfig = null;

  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    var childEl = i < commonLen ? container.children[i] : null;
    var prev = prevBlocks[i];
    var needReplace = !childEl || !prev || prev.html !== block.html || childEl._pbDirty;

    if (
      childEl &&
      block.cmConfig &&
      this._activeInlineCm &&
      childEl.contains(this._activeInlineCm.hostEl)
    ) {
      needReplace = false;
      this._activeInlineCm.start = block.cmConfig.start;
      this._activeInlineCm.end = block.cmConfig.end;
      if (block.cmConfig.previewHtml !== undefined) {
        var pv = childEl.querySelector('.typ-wasm-live-preview, .math-live-tooltip');
        if (pv && pv.innerHTML !== block.cmConfig.previewHtml) {
          pv.innerHTML = block.cmConfig.previewHtml;
        }
      }
      syncIncludePreviewTarget(childEl, block.cmConfig);
    }

    if (!childEl) {
      childEl = document.createElement('div');
      childEl.className = 'wysiwyg-block';
      childEl.innerHTML = block.html;
      childEl._pbDirty = false;
      container.appendChild(childEl);
    } else if (needReplace) {
      childEl.innerHTML = block.html;
      childEl._pbDirty = false;
    }

    if (block.cmConfig) {
      focusedCmBlockEl = childEl;
      focusedCmConfig = block.cmConfig;
    }
  }

  this._renderedBlocks = blocks;

  if (focusedCmBlockEl && focusedCmConfig) {
    this.mountOrUpdateInlineCm(focusedCmBlockEl, focusedCmConfig);
  } else if (this._activeInlineCm) {
    // The active inline CM's block is gone (e.g. a mid-typing `#if` line flipped from a
    // wasm-block to a paragraph). Destroying it would strand keystrokes with no focused
    // input, so hand focus back to the hidden input at the current cursor.
    this.destroyActiveInlineCm();
    if (activeCmHadFocus && this.viewMode === 'wysiwyg') {
      this.hiddenInput.focus({ preventScroll: true });
    }
  }
};

TypstWYSIWYGEditor.prototype.render = function(skipFullWasmCompile, opts) {
  var self = this;
  var sourceChanged = this.syncToVFS();
  if (sourceChanged) this.scheduleAutosave();
  this.scheduleSessionSave();
  this.applyPageDimensionsFromConfig();

  var activeHeads = this.cursors.map(function(c) { return c.head; });
  var compiled = TypstBidirectionalTranspiler.compile(this.rawSource, activeHeads);
  this.lastCompile = compiled;
  this.ownerSeq = 0;
  this.tableRegistry = [];

  var pbStarts = [0];
  var pbRe = /#pagebreak\(\s*\)/g;
  var pbM;
  while ((pbM = pbRe.exec(this.rawSource)) !== null) {
    pbStarts.push(pbM.index + pbM[0].length);
  }
  this.pageStartOffsets = pbStarts;

  if (this.viewMode === 'source') {
    this.mountOrUpdateSourceModeEditor();
    if (!opts?.fromSourceEditor && this._sourceCm) {
      var c0 = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setValue(this.rawSource, c0.anchor, c0.head);
    }
  } else if (this.viewMode === 'svg') {
    this.renderSvgDocumentView();
  } else {
    this.applyScopeSetRulesToPage(compiled.scope);
    var blocks = this.renderTopLevelBlocks(compiled.astNodes, compiled.scope);
    this.reconcileWysiwygBlocks(blocks, Boolean(opts?.fromInlineCm));
    this.injectRealTypstPageBreakMarkers();
    this.cursorEngine.rebuildIndex();

    if (this.hoveredOwnerId) {
      this.applyOwnerHoverClass(this.hoveredOwnerId, true);
    }

    this.applySelectedTableCellsHighlight();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
    this.syncScaleStageHeight();
  }

  this.updateToolbarActiveStates();
  this.updateFooterStats();
  if (!this._activeInlineCm && this.viewMode === 'wysiwyg') {
    this.updateLspPopup(false, this._justTyped);
  } else {
    var popup = document.getElementById('lspPopup');
    if (popup) popup.classList.remove('open');
  }
  this._justTyped = false;
  this.updateDebugInspector();

  if (!skipFullWasmCompile) {
    TypstCompletionEngine.syncDocument(this.rawSource, TypstVFS.activeFile).catch(function(err) {
      console.warn('Tinymist syncDocument failed:', err);
    });
    TypstWasmBridge.compileDocumentFull(this.rawSource, compiled.astNodes, function() {
      self.applyPageDimensionsFromConfig();
      if (self.viewMode === 'svg') {
        self.renderSvgDocumentView();
      } else if (self.viewMode === 'wysiwyg') {
        self.injectRealTypstPageBreakMarkers();
        self.syncScaleStageHeight();
      }
      self.updateResponsiveScale();
      self.updateFooterStats();
      self.updateDebugInspector();
      self.updateSidebarPanes();
    }, { force: Boolean(opts && opts.forceCompile) });
  } else {
    this.updateSidebarPanes();
  }
};

TypstWYSIWYGEditor.prototype.syncScaleStageHeight = function() {
  if (!this.scaleStageEl || !this.pageEl) return;
  var scale = this.cursorEngine.scale || 1;
  this.scaleStageEl.style.height = Math.round(this.pageEl.offsetHeight * scale) + 'px';
};

TypstWYSIWYGEditor.prototype.applyScopeSetRulesToPage = function(scope) {
  if (!this.pageEl) return;
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var textRules = (scope && scope.setRules && scope.setRules.text) || {};
  var alignRules = (scope && scope.setRules && scope.setRules.align) || {};

  var isJustify = parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true');
  this.pageEl.style.textAlign = isJustify ? 'justify' : (alignRules.alignment ? alignRules.alignment.css : '');

  if (parRules.leading && parRules.leading.css) {
    var leadVal = parseFloat(parRules.leading.css);
    if (!isNaN(leadVal)) {
      this.pageEl.style.lineHeight = (1 + leadVal * 0.72).toFixed(2);
    }
  } else {
    this.pageEl.style.lineHeight = '';
  }

  if (parRules.spacing && parRules.spacing.css) {
    this.pageEl.style.setProperty('--par-spacing', parRules.spacing.css);
  } else {
    this.pageEl.style.removeProperty('--par-spacing');
  }

  if (textRules.size && textRules.size.css) {
    this.pageEl.style.fontSize = textRules.size.css;
  } else {
    this.pageEl.style.fontSize = '';
  }
  if (textRules.fill && textRules.fill.css) {
    this.pageEl.style.color = textRules.fill.css;
  } else {
    this.pageEl.style.color = '';
  }
};

TypstWYSIWYGEditor.prototype.injectRealTypstPageBreakMarkers = function() {
  var oldMarkers = this.contentEl.querySelectorAll('.auto-page-break-divider');
  for (var m = 0; m < oldMarkers.length; m++) {
    if (oldMarkers[m].parentNode) oldMarkers[m].parentNode.removeChild(oldMarkers[m]);
  }

  var naturalBreaks = TypstWasmBridge.naturalPageBreakOffsets || [];
  if (TypstWasmBridge.pageCount <= 1 || naturalBreaks.length === 0) {
    return;
  }

  var pageNum = 2;
  for (var b = 0; b < naturalBreaks.length; b++) {
    var breakOffset = naturalBreaks[b];
    var marker = document.createElement('div');
    marker.className = 'auto-page-break-divider';
    marker.setAttribute('data-auto-page', String(pageNum));
    marker.innerHTML = '<span>Page ' + pageNum + '</span>';

    var vlines = this.contentEl.querySelectorAll('.vline[data-line-start]');
    var inserted = false;

    for (var i = 0; i < vlines.length; i++) {
      var vl = vlines[i];
      if (vl.closest && vl.closest('.cm-editor')) continue;
      var lStart = parseInt(vl.getAttribute('data-line-start'), 10);
      var lEnd = parseInt(vl.getAttribute('data-line-end'), 10);
      if (isNaN(lStart) || isNaN(lEnd)) continue;

      if (breakOffset === lStart) {
        vl.parentNode.insertBefore(marker, vl);
        var pb0 = vl.closest ? vl.closest('.wysiwyg-block') : null;
        if (pb0) pb0._pbDirty = true;
        inserted = true;
        break;
      }

      if (breakOffset > lStart && breakOffset < lEnd && vl.classList.contains('par-line')) {
        // Only split direct .t-run children (or split right before a span starting at breakOffset)
        var runs = vl.querySelectorAll('.t-run[data-seg-start]');
        for (var r = 0; r < runs.length; r++) {
          var runEl = runs[r];
          var rS = parseInt(runEl.getAttribute('data-seg-start'), 10);
          var rE = parseInt(runEl.getAttribute('data-seg-end'), 10);
          var topChild = runEl;
          while (topChild.parentNode && topChild.parentNode !== vl) {
            topChild = topChild.parentNode;
          }
          if (breakOffset === rS && topChild.parentNode === vl) {
            vl.insertBefore(marker, topChild);
            var pb1 = vl.closest ? vl.closest('.wysiwyg-block') : null;
            if (pb1) pb1._pbDirty = true;
            inserted = true;
            break;
          }
          if (breakOffset > rS && breakOffset < rE && runEl.firstChild && runEl.firstChild.nodeType === 3 && runEl.parentNode === vl) {
            var fullText = runEl.firstChild.nodeValue || '';
            var splitIdx = breakOffset - rS;
            var leftEl = document.createElement('span');
            leftEl.className = 't-run';
            leftEl.setAttribute('data-seg-start', String(rS));
            leftEl.setAttribute('data-seg-end', String(breakOffset));
            leftEl.setAttribute('data-seg-kind', 'run');
            leftEl.textContent = fullText.slice(0, splitIdx);

            var rightEl = document.createElement('span');
            rightEl.className = 't-run';
            rightEl.setAttribute('data-seg-start', String(breakOffset));
            rightEl.setAttribute('data-seg-end', String(rE));
            rightEl.setAttribute('data-seg-kind', 'run');
            rightEl.textContent = fullText.slice(splitIdx);

            var parentBlock = vl.closest ? vl.closest('.wysiwyg-block') : null;
            if (parentBlock) parentBlock._pbDirty = true;

            vl.insertBefore(leftEl, runEl);
            vl.insertBefore(marker, runEl);
            vl.insertBefore(rightEl, runEl);
            vl.removeChild(runEl);
            inserted = true;
            break;
          }
          if (breakOffset === rE && topChild.parentNode === vl) {
            vl.insertBefore(marker, topChild.nextSibling);
            var pb2 = vl.closest ? vl.closest('.wysiwyg-block') : null;
            if (pb2) pb2._pbDirty = true;
            inserted = true;
            break;
          }
        }
        if (inserted) break;
      }
    }

    if (!inserted) {
      var targetEl = null;
      for (var j = 0; j < vlines.length; j++) {
        if (vlines[j].closest && vlines[j].closest('.cm-editor')) continue;
        var vStart = parseInt(vlines[j].getAttribute('data-line-start'), 10);
        if (!isNaN(vStart) && vStart >= breakOffset) {
          targetEl = vlines[j];
          break;
        }
      }
      if (targetEl) {
        var blockHost = targetEl;
        while (blockHost.parentNode && blockHost.parentNode !== this.contentEl) {
          blockHost = blockHost.parentNode;
        }
        if (blockHost.parentNode === this.contentEl) {
          this.contentEl.insertBefore(marker, blockHost);
        }
      }
    }

    pageNum++;
  }
};

TypstWYSIWYGEditor.prototype.renderHeaderChip = function(callStart, headerEnd, badgeLabel, ownerId, scope) {
  var focused = this.isHeaderFocused(callStart, headerEnd);
  var rawHeader = this.rawSource.slice(callStart, headerEnd);
  var fnMatch = rawHeader.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)/);
  var shortFuncName = badgeLabel || (fnMatch ? fnMatch[1] : rawHeader.trim());
  var focusTarget = Math.min(Math.max(callStart + 1, headerEnd - 1), callStart + 1 + shortFuncName.length);
  var ownerAttr = ownerId ? ' data-owner-chip="' + ownerId + '"' : '';

  if (focused) {
    return (
      '<span class="src-expanded"' + ownerAttr + '>' +
        TypstSyntaxHighlighter.renderSyntaxSpan(rawHeader, callStart, 'chip-inner', scope) +
      '</span>'
    );
  }
  return (
    '<span class="code-chip" data-seg-start="' + callStart + '" data-seg-end="' + headerEnd + '" data-seg-kind="pill" data-focus-offset="' + focusTarget + '"' + ownerAttr + ' title="Click to edit #' + escapeHtml(shortFuncName) + ' parameters">' +
      '<span class="chip-fn-label">#' + escapeHtml(shortFuncName) + '</span>' +
    '</span>'
  );
};

TypstWYSIWYGEditor.prototype.formatErrorBadgeHtml = function(error) {
  if (!error) return '';
  var msg = typeof error === 'object' ? (error.message || 'Render error') : String(error);
  var hint = typeof error === 'object' && error.hint ? error.hint : '';
  var off = typeof error === 'object' && typeof error.offset === 'number' ? error.offset : 0;
  var line = typeof error === 'object' && typeof error.line === 'number' ? error.line : 0;
  return (
    '<span class="typ-render-err-badge"' +
      ' data-err-msg="' + escapeHtml(msg) + '"' +
      ' data-err-hint="' + escapeHtml(hint) + '"' +
      ' data-err-offset="' + off + '"' +
      ' data-err-line="' + line + '"' +
    '>!</span>'
  );
};

TypstWYSIWYGEditor.prototype.renderTypstSnippetHtml = function(code, kind, slotKey, fnName, fallbackHtml, blockStartOffset) {
  var state = TypstWasmBridge.getSnippetRenderState(code, this.rawSource, kind, slotKey, fnName, blockStartOffset);
  var body = state.svg || fallbackHtml;
  return {
    svg: state.svg,
    error: state.error,
    html: body + this.formatErrorBadgeHtml(state.error)
  };
};

TypstWYSIWYGEditor.prototype.renderMathSnippetState = function(fullDollarCode, mathInner, _scope, isBlockMath, slotKey, blockStartOffset) {
  var kind = isBlockMath ? 'block-math' : 'inline-math';
  var codeToCompile = isBlockMath ? ('$ ' + String(mathInner || '').trim() + ' $') : fullDollarCode;
  var fallback = '<span style="font-family:var(--font-math);font-style:italic;">' + escapeHtml(String(mathInner || '').trim() || '∅') + '</span>';
  return this.renderTypstSnippetHtml(codeToCompile, kind, slotKey, null, fallback, blockStartOffset);
};

TypstWYSIWYGEditor.prototype.renderTypstBlockSvgHtml = function(rawBlockCode, fnName, slotKey, blockStartOffset) {
  var fallback = '<span class="typ-wasm-placeholder">Compiling #' + escapeHtml(fnName || 'block') + '…</span>';
  return this.renderTypstSnippetHtml(rawBlockCode, 'block-typst', slotKey || ('block:' + (fnName || '')), fnName, fallback, blockStartOffset).html;
};
TypstWYSIWYGEditor.prototype.renderTypstInlineSvgHtml = function(code, slotKey, blockStartOffset) {
  var fallback = '<span class="code-chip">' + escapeHtml(code) + '</span>';
  return this.renderTypstSnippetHtml(code, 'inline-typst', slotKey, null, fallback, blockStartOffset);
};


TypstWYSIWYGEditor.prototype.renderCodeEditorBox = function(startOffset, endOffset, badgeIcon, focused, scope) {
  if (focused) {
    return (
      '<div class="code-group-box focused">' +
        '<span class="code-group-icon">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>' +
        '<div class="cm-inline-host" data-cm-start="' + startOffset + '" data-cm-end="' + endOffset + '"></div>' +
      '</div>'
    );
  }
  var rawSlice = this.rawSource.slice(startOffset, endOffset);
  var lines = rawSlice.split('\n');
  var runOff = startOffset;
  var out = '<div class="code-group-box">';
  out += '<span class="code-group-icon">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>';
  for (var i = 0; i < lines.length; i++) {
    var lStr = lines[i];
    var lStart = runOff;
    var lEnd = lStart + lStr.length;
    out +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        TypstSyntaxHighlighter.renderSyntaxSpan(lStr, lStart, 'chip-inner', scope) +
      '</div>';
    runOff = lEnd + 1;
  }
  out += '</div>';
  return out;
};

TypstWYSIWYGEditor.prototype.renderTopLevelBlocks = function(nodes, scope) {
  var blocks = [];
  var enumCounter = 1;

  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.type !== 'list-item' || n.listKind !== 'enum') {
      enumCounter = 1;
    }

    var cmConfig = null;
    var html = '';

    if (n.type === 'code-group') {
      var groupFocused = this.isCodeBlockFocused(n.callStart, n.end);
      if (groupFocused) {
        html = this.renderCodeEditorBox(n.callStart, n.end, '⟨/⟩', true, scope);
        cmConfig = { key: 'cg:' + n.callStart, start: n.callStart, end: n.end };
      } else {
        var summaryLabels = [];
        for (var sIdx = 0; sIdx < n.items.length; sIdx++) {
          var itRaw = this.rawSource.slice(n.items[sIdx].callStart, n.items[sIdx].end).trim();
          if (itRaw.startsWith('//')) {
            summaryLabels.push('//');
          } else {
            var mHead = itRaw.match(/^#([a-zA-Z0-9_-]+)/);
            summaryLabels.push(mHead ? '#' + mHead[1] : '#code');
          }
        }
        var previewSummary = summaryLabels.slice(0, 4).join(' · ') + (summaryLabels.length > 4 ? ' …' : '');
        var groupSwatches = TypstSyntaxHighlighter.extractColorSwatchesHtml(
          this.rawSource.slice(n.callStart, n.end),
          n.callStart,
          scope
        );
        html =
          '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<span class="code-group-compressed" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1) + '" title="Click to edit directives">' +
              '<span class="chip-badge-icon">⟨/⟩</span>' +
              groupSwatches +
              '<span class="chip-fn-label">' + escapeHtml(previewSummary) + '</span>' +
            '</span>' +
          '</div>';
      }
    } else if (n.type === 'directive' || n.type === 'comment-line') {
      var dStart = n.callStart !== undefined ? n.callStart : n.start;
      var dRaw = this.rawSource.slice(dStart, n.end);
      var dFocused = this.isCodeBlockFocused(dStart, n.end);
      if (dRaw.indexOf('\n') !== -1) {
        if (dFocused) {
          html = this.renderCodeEditorBox(dStart, n.end, '#', true, scope);
          cmConfig = { key: 'dir:' + dStart, start: dStart, end: n.end };
        } else {
          var dHeadMatch = dRaw.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)/);
          var dLabel = dHeadMatch ? ('#' + dHeadMatch[1]) : '#code';
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (dStart + 1) + '">' +
                '<span class="chip-fn-label">' + escapeHtml(dLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
      } else {
        var dShortMatch = dRaw.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
        var dShortLabel = n.type === 'comment-line' ? '//' : (dShortMatch ? '#' + dShortMatch[1] : dRaw.slice(0, 16));
        if (dFocused || /^#(if|for|while)\b/.test(dRaw)) {
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="' + (dFocused ? 'src-expanded' : 'code-chip') + (n.type === 'comment-line' ? ' comment-chip' : '') + '">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(dRaw, dStart, 'chip-inner', scope) +
              '</span>' +
            '</div>';
        } else {
          var dSwatches = TypstSyntaxHighlighter.extractColorSwatchesHtml(dRaw, dStart, scope);
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip' + (n.type === 'comment-line' ? ' comment-chip' : '') + '" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + Math.min(n.end, dStart + 1) + '">' +
                dSwatches +
                '<span class="chip-fn-label">' + escapeHtml(dShortLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
      }
    } else if (n.type === 'typst-wasm-block') {
      var wbRaw = this.rawSource.slice(n.callStart, n.end);
      var wbSlotKey = 'block-typst:' + n.callStart;
      var wbSvgHtml = this.renderTypstBlockSvgHtml(wbRaw, n.fnName, wbSlotKey, n.callStart);
      // Deep focus opens the CodeMirror editor: either a pointer-initiated click anywhere
      // within the statement (end-inclusive, matching the pill hit area), or an already
      // mounted CM kept alive while the cursor stays strictly inside. Plain typing through
      // the statement never mounts the CM — it would steal focus and its shifting bounds
      // corrupt trailing text — so typing shows the source box until the user moves on.
      var wbDeepFocused = false;
      var cmOnThisBlock = this._activeInlineCm && this._activeInlineCm.start === n.callStart;
      for (var wbC = 0; wbC < this.cursors.length; wbC++) {
        var wbCur = this.cursors[wbC];
        var wbMin = Math.min(wbCur.anchor, wbCur.head);
        var wbMax = Math.max(wbCur.anchor, wbCur.head);
        var wbStrictlyInside = wbCur.anchor === wbCur.head
          ? (wbCur.head > n.callStart && wbCur.head < n.end)
          : (wbMin > n.callStart && wbMax < n.end);
        var wbInsideIncl = wbCur.anchor === wbCur.head
          ? (wbCur.head > n.callStart && wbCur.head <= n.end)
          : (wbMin > n.callStart && wbMax <= n.end);
        if ((cmOnThisBlock && wbStrictlyInside) || (this._pointerEditClick && wbInsideIncl)) {
          wbDeepFocused = true;
          break;
        }
      }
      var wbTyping = n.incomplete && this.isCodeBlockFocused(n.callStart, n.end);
      var wbIncludeData = n.includePath
        ? ' data-include-file="' + escapeHtml(n.includePath) + '" aria-label="Open included file: ' + escapeHtml(n.includePath) + '" title="Open included file: ' + escapeHtml(n.includePath) + '"'
        : '';
      if (wbDeepFocused) {
        var wbPreviewOpen = n.includePath
          ? '<button type="button" class="typ-wasm-live-preview typ-include-result"' + wbIncludeData
          : '<div class="typ-wasm-live-preview"';
        var wbPreviewClose = n.includePath ? '</button>' : '</div>';
        html =
          '<div class="typ-wasm-block-editor">' +
            wbPreviewOpen + ' data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + wbSvgHtml + wbPreviewClose +
            this.renderCodeEditorBox(n.callStart, n.end, '#', true, scope) +
          '</div>';
        cmConfig = {
          key: 'wb:' + n.callStart,
          start: n.callStart,
          end: n.end,
          previewHtml: wbSvgHtml,
          includePath: n.includePath,
        };
      } else if (wbTyping) {
        html = this.renderCodeEditorBox(n.callStart, n.end, '#', false, scope);
      } else {
        var wbIncludeChip = n.includePath
          ? '<span class="code-chip typ-include-chip" data-seg-start="' + n.callStart + '" data-seg-end="' + n.headerEnd + '" data-seg-kind="pill" title="Click to edit include path">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(n.callStart, n.headerEnd), n.callStart, 'chip-inner', scope) +
            '</span>'
          : '';
        var wbRenderAttrs = n.includePath
          ? wbIncludeData
          : ' title="Click to edit #' + escapeHtml(n.fnName) + '" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1 + n.fnName.length) + '"';
        var wbRenderOpen = n.includePath
          ? '<button type="button" class="typ-wasm-block-render typ-include-result"'
          : '<div class="typ-wasm-block-render"';
        var wbRenderClose = n.includePath ? '</button>' : '</div>';
        html =
          '<div class="vline typ-wasm-block-vline' + (n.includePath ? ' typ-include-block' : '') + '" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            wbIncludeChip +
            wbRenderOpen + wbRenderAttrs + '>' +
              wbSvgHtml +
            wbRenderClose +
          '</div>';
      }
    } else if (n.type === 'codeblock') {
      var cbFocused = this.isCodeBlockFocused(n.start, n.end);
      var cbRaw = this.rawSource.slice(n.start, n.end);
      if (cbFocused) {
        html = this.renderCodeEditorBox(n.start, n.end, '```', true, scope);
        cmConfig = { key: 'cb:' + n.start, start: n.start, end: n.end };
      } else {
        var cbSvg = this.renderTypstBlockSvgHtml(cbRaw, 'raw', 'codeblock:' + n.start, n.start);
        if (cbSvg && cbSvg.indexOf('<svg') !== -1) {
          html =
            '<div class="vline typ-wasm-block-vline" data-line-start="' + n.start + '" data-line-end="' + n.end + '">' +
              '<div class="typ-wasm-block-render" data-seg-start="' + n.start + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.start + 3) + '">' +
                cbSvg +
              '</div>' +
            '</div>';
        } else {
          html = this.renderCodeEditorBox(n.start, n.end, '```', false, scope);
        }
      }
    } else if (n.type === 'block-math') {
      var bmActive = this.isCodeBlockFocused(n.callStart, n.end);
      var fullBlockMathRaw = this.rawSource.slice(n.callStart, n.end);
      var bmSlotKey = 'block-math:' + n.callStart;
      var renderedBlockSvg = this.renderMathSnippetState('$ ' + n.mathSrc.trim() + ' $', n.mathSrc, scope, true, bmSlotKey, n.callStart).html;
      if (bmActive) {
        if (fullBlockMathRaw.indexOf('\n') !== -1) {
          html =
            '<div class="math-wrapper typ-math-block">' +
              '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
              this.renderCodeEditorBox(n.callStart, n.end, '$', true, scope) +
            '</div>';
          cmConfig = {
            key: 'bm:' + n.callStart,
            start: n.callStart,
            end: n.end,
            previewHtml: renderedBlockSvg,
          };
        } else {
          html =
            '<div class="math-wrapper typ-math-block">' +
              '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
              '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '"><span class="src-expanded">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(fullBlockMathRaw, n.callStart, 'chip-inner', scope) +
              '</span></div>' +
            '</div>';
        }
      } else {
        html =
          '<div class="vline typ-math-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-math-rendered typ-math-block" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-inner-start="' + n.innerStart + '" data-inner-end="' + n.innerEnd + '" data-seg-kind="pill" data-focus-offset="' + n.innerStart + '">' +
              renderedBlockSvg +
            '</div>' +
          '</div>';
      }
    } else {
      var singleRes = this.renderBlockNodes([n], scope, null, enumCounter);
      html = singleRes.html;
      enumCounter = singleRes.enumCounter;
    }

    blocks.push({
      start: n.callStart !== undefined ? n.callStart : n.start,
      end: n.end,
      html: html,
      cmConfig: cmConfig,
    });
  }

  return blocks;
};

TypstWYSIWYGEditor.prototype.renderBlockNodes = function(nodes, scope, parentContainerFn, startEnumCounter) {
  var out = '';
  var enumCounter = startEnumCounter || 1;

  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.type !== 'list-item' || n.listKind !== 'enum') {
      enumCounter = 1;
    }
    if (n.type === 'empty-line') {
      out +=
        '<div class="vline empty-vline" data-line-start="' + n.start + '" data-line-end="' + n.start + '">' +
          '<span class="t-run" data-seg-start="' + n.start + '" data-seg-end="' + n.start + '" data-seg-kind="run"></span>' +
        '</div>';
      continue;
    }

    if (n.type === 'code-group' || n.type === 'directive' || n.type === 'comment-line' || n.type === 'typst-wasm-block' || n.type === 'codeblock' || n.type === 'block-math') {
      var nested = this.renderTopLevelBlocks([n], scope);
      if (nested[0]) out += nested[0].html;
      continue;
    }

    if (n.type === 'func-quoted-block') {
      var fqOwnerId = 'own-' + (++this.ownerSeq);
      var headerChipHtml = this.renderHeaderChip(n.callStart, n.quoteStart, n.fnName, fqOwnerId, scope);
      var closeTailRaw = this.rawSource.slice(n.quoteEnd - 1, n.end);
      out +=
        '<div class="vline owner-scope" data-owner-id="' + fqOwnerId + '" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '" style="margin:0.35em 0;">' +
          headerChipHtml +
          '<span class="subtle-bracket" data-seg-start="' + n.quoteStart + '" data-seg-end="' + n.textStart + '" data-seg-kind="bracket-open">"</span>' +
          '<span class="t-run" style="' + escapeHtml(n.styleCss) + '" data-seg-start="' + n.textStart + '" data-seg-end="' + n.textEnd + '" data-seg-kind="run">' +
            escapeHtml(n.text) +
          '</span>' +
          '<span class="subtle-bracket" data-seg-start="' + n.textEnd + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">' +
            escapeHtml(closeTailRaw) +
          '</span>' +
        '</div>';
      continue;
    }

    if (n.type === 'container-block') {
      var cbOwnerId = 'own-' + (++this.ownerSeq);
      var contStyles = [];
      var extraBoxClass = '';

      if (n.fnName === 'align') {
        var alignPos = (n.args._pos[0] && n.args._pos[0].raw) ? n.args._pos[0].raw : 'center';
        if (alignPos.indexOf('center') !== -1) contStyles.push('text-align:center');
        else if (alignPos.indexOf('right') !== -1) contStyles.push('text-align:right');
      } else if (n.fnName === 'pseudocode-list') {
        extraBoxClass = ' typ-pseudocode-box';
      } else if (n.fnName === 'rect' || n.fnName === 'block' || n.fnName === 'showybox') {
        if (n.args.fill) contStyles.push('background:' + n.args.fill.css);
        if (n.args.stroke) {
          var st = n.args.stroke.type === 'stroke' ? n.args.stroke.css : ('1pt solid ' + n.args.stroke.css);
          contStyles.push('border:' + st);
        } else if (n.fnName === 'rect') {
          contStyles.push('border:1pt solid #cbd5e1');
        }
        contStyles.push('padding:' + (n.args.inset ? n.args.inset.css : '10pt'));
        contStyles.push('border-radius:' + (n.args.radius ? n.args.radius.css : '4pt'));
      }

      var headerBeforeBracket = n.bodyStart - 1;
      var barChipHtml = this.renderHeaderChip(n.callStart, headerBeforeBracket, n.fnName, cbOwnerId, scope);
      var openBrk = '<span class="subtle-bracket" data-seg-start="' + headerBeforeBracket + '" data-seg-end="' + n.bodyStart + '" data-seg-kind="bracket-open">[</span>';
      var closeBrkPos = n.end - 1;
      var closeBrk = '<span class="subtle-bracket" data-seg-start="' + closeBrkPos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">]</span>';
      var childRendered = this.renderBlockNodes(n.children, scope, n.fnName, 1);

      out +=
        '<div class="typ-container owner-scope' + extraBoxClass + '" data-owner-id="' + cbOwnerId + '" style="' + escapeHtml(contStyles.join(';')) + '">' +
          '<div class="typ-container-bar vline" data-line-start="' + n.callStart + '" data-line-end="' + n.bodyStart + '">' +
            barChipHtml + openBrk +
          '</div>' +
          childRendered.html +
          '<div class="typ-container-bar vline" data-line-start="' + closeBrkPos + '" data-line-end="' + n.end + '">' +
            closeBrk +
          '</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'vspace') {
      var numMatch = String(n.amount).match(/^(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%)?$/);
      var numVal = numMatch ? parseFloat(numMatch[1]) : 8;
      var unitSuf = (numMatch && numMatch[2]) ? numMatch[2] : 'pt';
      var pxHeight = Math.max(12, Math.round(numVal / EditorConfig.page.ptPerPx));
      var marginOffset = numVal < 0 ? Math.round(numVal / EditorConfig.page.ptPerPx) : 0;
      var vRaw = this.rawSource.slice(n.callStart, n.end);
      var vFocused = this.isHeaderFocused(n.callStart, n.end);

      out +=
        '<div class="typ-vspace vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '" style="height:' + pxHeight + 'px;margin-top:' + marginOffset + 'px;">' +
          (vFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, n.callStart, 'chip-inner', scope) + '</span>'
            : '<span class="code-chip vspace-drag-handle" ' +
                'data-seg-start="' + n.callStart + '" ' +
                'data-seg-end="' + n.end + '" ' +
                'data-seg-kind="pill" ' +
                'data-focus-offset="' + (n.callStart + 3) + '" ' +
                'data-unit-start="' + n.argsStart + '" ' +
                'data-unit-end="' + n.argsEnd + '" ' +
                'data-unit-val="' + numVal + '" ' +
                'data-unit-suffix="' + escapeHtml(unitSuf) + '" ' +
                'title="Drag to adjust #v(' + escapeHtml(n.amount) + ')">' +
                '<span class="chip-fn-label">#v</span>' +
              '</span>') +
        '</div>';
      continue;
    }

    if (n.type === 'line-el') {
      var lChip = this.renderHeaderChip(n.callStart, n.end, 'line', null, scope);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          lChip +
          '<span class="typ-line-el" style="width:' + escapeHtml(n.lengthCss) + ';border-bottom:' + escapeHtml(n.strokeCss) + ';margin-left:6px;"></span>' +
        '</div>';
      continue;
    }

    if (n.type === 'pagebreak') {
      var pbChip = this.renderHeaderChip(n.callStart, n.end, 'pagebreak', null, scope);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          pbChip +
          '<div class="page-break-divider">Page Break</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'image-block') {
      var imgChip = this.renderHeaderChip(n.callStart, n.end, 'image', null, scope);
      var vfsImg = TypstVFS.getFile(n.path, TypstVFS.activeFile);
      var imgPreviewHtml = '';
      if (vfsImg && vfsImg.content) {
        imgPreviewHtml =
          '<div class="typ-image-container">' +
            '<img class="typ-image-render" src="' + vfsImg.content + '" alt="' + escapeHtml(n.path) + '" style="width:' + escapeHtml(n.widthCss) + ';" />' +
          '</div>';
      } else {
        var wasmImgSvg = TypstWasmBridge.getSnippetSvg(n.raw, this.rawSource, 'block-typst', 'img:' + n.callStart, 'image', n.callStart);
        if (wasmImgSvg && wasmImgSvg.indexOf('<svg') !== -1) {
          imgPreviewHtml = '<div class="typ-image-container">' + wasmImgSvg + '</div>';
        } else {
          imgPreviewHtml =
            '<div class="typ-image-missing">' +
              '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' +
              '<span>' + escapeHtml(n.path || 'image') + ' (' + escapeHtml(n.widthCss) + ')</span>' +
            '</div>';
        }
      }
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          imgChip + imgPreviewHtml +
        '</div>';
      continue;
    }

    if (n.type === 'table-block') {
      var tblIdx = this.tableRegistry.length;
      this.tableRegistry.push(n);
      var tblOwnerId = 'own-' + (++this.ownerSeq);
      var tblHeaderChip = this.renderHeaderChip(n.callStart, n.headerEnd, 'table', tblOwnerId, scope);

      var cellTdStyle = [];
      if (n.parsedArgs && n.parsedArgs.inset) {
        cellTdStyle.push('padding:' + n.parsedArgs.inset.css);
      }
      if (n.parsedArgs && n.parsedArgs.stroke) {
        if (n.parsedArgs.stroke.raw === 'none') cellTdStyle.push('border:none');
        else if (n.parsedArgs.stroke.css) cellTdStyle.push('border:' + n.parsedArgs.stroke.css);
      }
      if (n.parsedArgs && n.parsedArgs.fill && n.parsedArgs.fill.type === 'color') {
        cellTdStyle.push('background:' + n.parsedArgs.fill.css);
      }
      var tdStyleAttr = cellTdStyle.length ? ' style="' + escapeHtml(cellTdStyle.join(';')) + '"' : '';

      out +=
        '<div class="typ-table-wrap owner-scope" data-owner-id="' + tblOwnerId + '" data-table-idx="' + tblIdx + '">' +
          '<button type="button" class="table-corner-btn" data-table-corner="' + tblIdx + '" title="Table Options">⊞</button>' +
          '<div class="typ-container-bar vline" data-line-start="' + n.callStart + '" data-line-end="' + n.headerEnd + '">' +
            tblHeaderChip +
          '</div>' +
          '<table class="typ-table" data-table-idx="' + tblIdx + '"><tbody>';

      var cols = Math.max(1, n.columns || 1);
      var totalCells = n.cells.length;
      var rowCount = Math.max(1, Math.ceil(totalCells / cols));

      for (var r = 0; r < rowCount; r++) {
        out += '<tr>';
        for (var c = 0; c < cols; c++) {
          var cellIdx = r * cols + c;
          var cell = n.cells[cellIdx];
          if (!cell) {
            out += '<td' + tdStyleAttr + '></td>';
            continue;
          }
          var cellHtml = this.renderTableCellLines(cell, scope);
          out +=
            '<td' + tdStyleAttr + ' data-table-idx="' + tblIdx + '" data-cell-idx="' + cellIdx + '" data-row-idx="' + r + '" data-col-idx="' + c + '" data-cell-start="' + cell.bodyStart + '" data-cell-end="' + cell.bodyEnd + '">' +
              cellHtml +
            '</td>';
        }
        out += '</tr>';
      }

      var tblClosePos = n.end - 1;
      out +=
          '</tbody></table>' +
          '<div class="typ-container-bar vline" data-line-start="' + tblClosePos + '" data-line-end="' + n.end + '">' +
            '<span class="subtle-bracket" data-seg-start="' + tblClosePos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">)</span>' +
          '</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'heading') {
      var hMarkerFocused = this.isHeaderFocused(n.markerStart, n.markerEnd);
      var hMarkerRaw = this.rawSource.slice(n.markerStart, n.markerEnd);
      var hChip =
        '<span class="' + (hMarkerFocused ? 'src-expanded' : 'code-chip') + '" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="pill" data-focus-offset="' + n.markerStart + '">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(hMarkerRaw.trim(), n.markerStart, 'chip-inner', scope) +
        '</span> ';
      var hInlines = this.renderInlineNodes(n.inlines, scope);
      if (!hInlines) {
        hInlines = '<span class="t-run" data-seg-start="' + n.markerEnd + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      out +=
        '<div class="vline heading-' + n.level + '" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
          hChip + hInlines +
        '</div>';
      continue;
    }

    if (n.type === 'list-item') {
      var listBody = this.renderInlineNodes(n.inlines, scope);
      if (!listBody) {
        listBody = '<span class="t-run" data-seg-start="' + n.markerEnd + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      var indentEm = n.indentSpaces ? (n.indentSpaces * 0.55).toFixed(2) : 0;

      if (parentContainerFn === 'pseudocode-list' && n.listKind === 'enum') {
        var lineNum = enumCounter++;
        out +=
          '<div class="vline typ-pseudocode-line" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
            '<span class="typ-pseudocode-lineno" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="bracket-open">' + lineNum + '</span>' +
            '<span style="padding-left:' + indentEm + 'em;flex:1;">' + listBody + '</span>' +
          '</div>';
        continue;
      }

      var markerGlyph = n.listKind === 'bullet' ? '•' : (enumCounter++ + '.');
      out +=
        '<div class="vline list-' + n.listKind + '" style="margin-left:' + indentEm + 'em;" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
          '<span class="list-marker-gutter" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="bracket-open">' + markerGlyph + '</span>' +
          listBody +
        '</div>';
      continue;
    }

    if (n.type === 'paragraph') {
      var pInlines = this.renderInlineNodes(n.inlines, scope);
      if (!pInlines) {
        pInlines = '<span class="t-run" data-seg-start="' + n.start + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      out +=
        '<div class="vline par-line" data-line-start="' + n.start + '" data-line-end="' + n.end + '">' +
          pInlines +
        '</div>';
    }
  }

  return startEnumCounter !== undefined ? { html: out, enumCounter: enumCounter } : out;
};

TypstWYSIWYGEditor.prototype.renderTableCellLines = function(cell, scope) {
  var rawCell = this.rawSource.slice(cell.bodyStart, cell.bodyEnd);
  var subLines = rawCell.split('\n');
  var html = '';
  var offset = cell.bodyStart;

  for (var i = 0; i < subLines.length; i++) {
    var lineStr = subLines[i];
    var lStart = offset;
    var lEnd = lStart + lineStr.length;
    var inlines = TypstBidirectionalTranspiler.parseInlines(this.rawSource, lStart, lEnd, scope, [], this.cursors.map(function(c) { return c.head; }));
    var inner = this.renderInlineNodes(inlines, scope);
    if (!inner) {
      inner = '<span class="t-run" data-seg-start="' + lStart + '" data-seg-end="' + lEnd + '" data-seg-kind="run"></span>';
    }
    var openBrk = i === 0
      ? '<span class="subtle-bracket" data-seg-start="' + cell.openBracket + '" data-seg-end="' + cell.bodyStart + '" data-seg-kind="bracket-open">[</span>'
      : '';
    var closeBrk = i === subLines.length - 1
      ? '<span class="subtle-bracket" data-seg-start="' + cell.bodyEnd + '" data-seg-end="' + cell.closeBracket + '" data-seg-kind="bracket-close">]</span>'
      : '';
    html +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        openBrk + inner + closeBrk +
      '</div>';
    offset = lEnd + 1;
  }
  return html;
};

TypstWYSIWYGEditor.prototype.renderInlineNodes = function(inlines, scope) {
  if (!inlines || inlines.length === 0) return '';
  var out = '';

  for (var i = 0; i < inlines.length; i++) {
    var tok = inlines[i];

    if (tok.type === 'text') {
      out +=
        '<span class="t-run" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run">' +
          escapeHtml(tok.text) +
        '</span>';
      continue;
    }

    if (tok.type === 'soft-nl') {
      out +=
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run"> </span>';
      continue;
    }

    if (tok.type === 'hard-nl') {
      out +=
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run"> </span><br/>';
      continue;
    }

    if (tok.type === 'inline-comment') {
      out +=
        '<span class="code-chip comment-chip">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner', scope) +
        '</span>';
      continue;
    }

    if (tok.type === 'inline-code-expr') {
      var exprFocused = this.isRangeFocused(tok.start, tok.end, true);
      out +=
        '<span class="' + (exprFocused ? 'src-expanded' : 'code-chip') + '" data-focus-offset="' + tok.end + '">' +
          '<span class="chip-badge-icon">⟨/⟩</span>' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner', scope) +
        '</span>';
      continue;
    }

    if (tok.type === 'var-ref') {
      var vFocused = this.isRangeFocused(tok.start, tok.end, true);
      var vRaw = this.rawSource.slice(tok.start, tok.end);
      if (vFocused) {
        out +=
          '<span class="src-expanded">' +
            '<span class="chip-badge-icon">⟨/⟩</span>' +
            TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, tok.start, 'chip-inner', scope) +
          '</span>';
      } else {
        out +=
          '<span class="var-substituted" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="' + escapeHtml(vRaw) + ' = ' + escapeHtml(tok.displayValue) + '">' +
            escapeHtml(tok.displayValue) +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'inline-script') {
      var isRaw = this.rawSource.slice(tok.start, tok.end);
      if (tok.incomplete) {
        var incFocused = this.isInlinePillFocused(tok.start, tok.end);
        out +=
          '<span class="' + (incFocused ? 'src-expanded' : 'code-chip') + '">' +
            TypstSyntaxHighlighter.renderSyntaxSpan(isRaw, tok.start, 'chip-inner', scope) +
          '</span>';
        continue;
      }
      var isActive = this.isInlinePillFocused(tok.start, tok.end);
      var isSlotKey = 'inline-script:' + tok.start;
      var isSvgState = this.renderTypstInlineSvgHtml(tok.rawCode, isSlotKey, tok.start);
      if (isActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + isSvgState.html + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(isRaw, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        var hasSvg = isSvgState.svg && isSvgState.svg.indexOf('<svg') !== -1;
        var emptyRendered = hasSvg && /width="0(?:\.0+)?px"/.test(isSvgState.svg);
        out +=
          '<span class="typ-math-rendered typ-script-rendered' + (emptyRendered ? ' typ-script-empty' : '') + '" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="Click to edit script">' +
            (emptyRendered ? '<span class="chip-badge-icon">⟨/⟩</span>' + isSvgState.html : isSvgState.html) +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'custom-fn-call') {
      var cfActive = this.isInlinePillFocused(tok.start, tok.end);
      var cfRaw = this.rawSource.slice(tok.start, tok.end);
      var cfSlotKey = 'custom-fn:' + tok.start;
      var cfSvg = this.renderMathSnippetState(cfRaw, cfRaw, scope, false, cfSlotKey, tok.start).html;
      if (cfActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + cfSvg + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(cfRaw, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        out +=
          '<span class="typ-math-rendered" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '">' +
            cfSvg +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'inline-func') {
      var ifOwnerId = 'own-' + (++this.ownerSeq);
      var cssList = [];
      var extraClass = '';
      var bodyClass = '';

      if (tok.fnName === 'comment') {
        extraClass = ' typ-inline-comment-fn';
      } else if (tok.fnName === 'text') {
        if (tok.args.size) cssList.push('font-size:' + tok.args.size.css);
        if (tok.args.fill) cssList.push('color:' + tok.args.fill.css);
        if (tok.args.weight) cssList.push('font-weight:' + tok.args.weight.value);
        if (tok.args.style && tok.args.style.value === 'italic') cssList.push('font-style:italic');
        for (var p = 0; p < tok.args._pos.length; p++) {
          if (tok.args._pos[p].type === 'length') cssList.push('font-size:' + tok.args._pos[p].css);
          else if (tok.args._pos[p].type === 'color') cssList.push('color:' + tok.args._pos[p].css);
        }
      } else if (tok.fnName === 'underline') {
        cssList.push('text-decoration:underline');
        if (tok.args.stroke) {
          var uColor = tok.args.stroke.color || tok.args.stroke.css;
          var uThick = tok.args.stroke.thickness || '1.5pt';
          cssList.push('text-decoration-color:' + uColor);
          cssList.push('text-decoration-thickness:' + uThick);
        }
        if (tok.args.offset) {
          cssList.push('text-underline-offset:' + tok.args.offset.css);
        }
      } else if (tok.fnName === 'strike') {
        cssList.push('text-decoration:line-through');
      } else if (tok.fnName === 'highlight') {
        cssList.push('background:' + (tok.args.fill ? tok.args.fill.css : '#fef08a'));
        cssList.push('padding:0 2px');
        cssList.push('border-radius:2px');
      } else if (tok.fnName === 'super') {
        cssList.push('vertical-align:super;font-size:0.75em');
      } else if (tok.fnName === 'sub') {
        cssList.push('vertical-align:sub;font-size:0.75em');
      } else if (tok.fnName === 'smallcaps') {
        cssList.push('font-variant:small-caps');
      } else if (tok.fnName === 'link') {
        bodyClass = 'typst-link';
      } else if (tok.fnName === 'h') {
        var hWidth = (tok.args._pos[0] && tok.args._pos[0].css) ? tok.args._pos[0].css : '8pt';
        out +=
          '<span class="owner-scope" data-owner-id="' + ifOwnerId + '">' +
            this.renderHeaderChip(tok.start, tok.end, 'h', ifOwnerId, scope) +
            '<span style="display:inline-block;width:' + escapeHtml(hWidth) + ';"></span>' +
          '</span>';
        continue;
      }

      var openDelimPos = tok.bodyStart - 1;
      var closeDelimPos = tok.bodyEnd;
      var openDelimChar = this.rawSource[openDelimPos] || '[';
      var closeDelimText = this.rawSource.slice(closeDelimPos, tok.end) || ']';

      var chipHtml = this.renderHeaderChip(tok.start, openDelimPos, tok.fnName, ifOwnerId, scope);
      var bodyHtml = this.renderInlineNodes(tok.children, scope);
      if (!bodyHtml) {
        bodyHtml = '<span class="t-run" data-seg-start="' + tok.bodyStart + '" data-seg-end="' + tok.bodyEnd + '" data-seg-kind="run"></span>';
      }

      out +=
        '<span class="owner-scope' + extraClass + '" data-owner-id="' + ifOwnerId + '">' +
          chipHtml +
          '<span class="subtle-bracket" data-seg-start="' + openDelimPos + '" data-seg-end="' + tok.bodyStart + '" data-seg-kind="bracket-open">' + escapeHtml(openDelimChar) + '</span>' +
          (tok.fnName === 'comment' ? '<span style="user-select:none;opacity:0.65;">// </span>' : '') +
          '<span' + (bodyClass ? ' class="' + bodyClass + '"' : '') + ' style="' + escapeHtml(cssList.join(';')) + '">' + bodyHtml + '</span>' +
          '<span class="subtle-bracket" data-seg-start="' + closeDelimPos + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(closeDelimText) + '</span>' +
        '</span>';
      continue;
    }

    if (tok.type === 'math') {
      var mActive = this.isInlinePillFocused(tok.start, tok.end);
      var rawMathFull = this.rawSource.slice(tok.start, tok.end);
      var mSlotKey = 'inline-math:' + tok.start;
      var mathState = this.renderMathSnippetState('$' + tok.mathSrc + '$', tok.mathSrc, scope, false, mSlotKey, tok.start);
      if (mActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + mathState.html + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(rawMathFull, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        out +=
          '<span class="typ-math-rendered" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-inner-start="' + tok.innerStart + '" data-inner-end="' + tok.innerEnd + '" data-seg-kind="pill" data-focus-offset="' + tok.innerStart + '">' +
            mathState.html +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'styled-span') {
      var stOwnerId = 'own-' + (++this.ownerSeq);
      var spanCls = tok.styleKind === 'bold' ? 't-bold' : (tok.styleKind === 'italic' ? 't-italic' : 't-code');
      var innerSpanHtml = this.renderInlineNodes(tok.children, scope);
      if (!innerSpanHtml) {
        innerSpanHtml = '<span class="t-run" data-seg-start="' + tok.innerStart + '" data-seg-end="' + tok.innerEnd + '" data-seg-kind="run"></span>';
      }
      var closeSpanHtml = !tok.healed
        ? '<span class="subtle-bracket" data-seg-start="' + tok.innerEnd + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(tok.delim) + '</span>'
        : '';
      out +=
        '<span class="owner-scope ' + spanCls + '" data-owner-id="' + stOwnerId + '">' +
          '<span class="subtle-bracket" data-seg-start="' + tok.start + '" data-seg-end="' + tok.innerStart + '" data-seg-kind="bracket-open">' + escapeHtml(tok.delim) + '</span>' +
          innerSpanHtml +
          closeSpanHtml +
        '</span>';
    }
  }

  return out;
};

TypstWYSIWYGEditor.prototype.applyOwnerHoverClass = function(ownerId, isHovered) {
  if (!ownerId) return;
  var scopes = this.contentEl.querySelectorAll('[data-owner-id="' + ownerId + '"]');
  for (var i = 0; i < scopes.length; i++) {
    scopes[i].classList.toggle('owner-hovered', isHovered);
  }
  var chips = this.contentEl.querySelectorAll('[data-owner-chip="' + ownerId + '"]');
  for (var j = 0; j < chips.length; j++) {
    chips[j].classList.toggle('chip-owner-hover', isHovered);
  }
};

TypstWYSIWYGEditor.prototype.setupHoverDelegation = function() {
  var self = this;
  var errTip = document.getElementById('errHoverTooltip');

  this.contentEl.addEventListener('mouseover', function(e) {
    var errBadge = e.target.closest ? e.target.closest('.typ-render-err-badge') : null;
    if (errBadge && errTip) {
      var msg = errBadge.getAttribute('data-err-msg') || 'Render error';
      var hint = errBadge.getAttribute('data-err-hint') || '';
      var line = parseInt(errBadge.getAttribute('data-err-line') || '0', 10);
      var br = errBadge.getBoundingClientRect();
      errTip.innerHTML =
        '<div class="err-tip-title">Typst Error' + (line >= 0 ? (' · Ln ' + (line + 1)) : '') + '</div>' +
        '<div class="err-tip-msg">' + escapeHtml(msg) + '</div>' +
        (hint ? '<div class="err-tip-hint">' + escapeHtml(hint) + '</div>' : '') +
        '<div class="err-tip-action">Click to jump to location</div>';
      errTip.style.left = Math.min(window.innerWidth - 340, Math.max(12, br.left - 12)) + 'px';
      errTip.style.top = Math.min(window.innerHeight - 130, br.bottom + 6) + 'px';
      errTip.classList.add('open');
    } else if (errTip) {
      errTip.classList.remove('open');
    }

    var scopeEl = e.target.closest ? e.target.closest('.owner-scope') : null;
    var newId = scopeEl ? scopeEl.getAttribute('data-owner-id') : null;
    if (newId !== self.hoveredOwnerId) {
      if (self.hoveredOwnerId) self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = newId;
      if (newId) self.applyOwnerHoverClass(newId, true);
    }
  });

  this.contentEl.addEventListener('mouseleave', function() {
    if (errTip) errTip.classList.remove('open');
    if (self.hoveredOwnerId) {
      self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = null;
    }
  });
};

export { TypstWYSIWYGEditor };

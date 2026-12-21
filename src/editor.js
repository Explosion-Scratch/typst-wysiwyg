import { lookupReference, describeReference } from './references.js';
import { EditorConfig, escapeHtml, showToast } from './config.js';
import { TypstBidirectionalCursor } from './cursor.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstSyntaxHighlighter, renderTypstMarkdownHtml } from './highlight.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstVFS } from './vfs.js';
import { TypstPackageCache } from './package-cache.js';
import { lastSavedStatusText } from './save-status.js';
import { TypstWasmBridge, formatCompileErrorMessage } from './wasm-bridge.js';
import { fileUriFor, offsetToPosition } from './tinymist/client.js';
import { getTinymistLsp } from './tinymist/lsp-transport.js';
import { createTypstCodeEditor } from './code-editor.js';
import { createZip } from './zip.js';
import { mirrorSession, recallCursor, saveSession } from './session-store.js';
import { isDarkColor, themeCssColors, themeSvgColors } from './theme.js';

TypstBidirectionalCursor.wasmBridge = TypstWasmBridge;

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
  this._dismissedBlockAt = null;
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

// The first prose in the document; code is only used when there is no prose.
TypstWYSIWYGEditor.prototype.initialCursorOffset = function() {
  var nodes = TypstBidirectionalTranspiler.compile(this.rawSource, []).astNodes;
  var codeAt = null;
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.type === 'heading' || n.type === 'list-item') return n.markerEnd;
    if (n.type === 'table-block' && n.cells.length) return n.cells[0].bodyStart;
    if (n.type === 'paragraph') {
      var prose = n.inlines.find(function(t) {
        return t.type === 'text' ? t.text.trim() : ['styled-span', 'math', 'inline-func', 'cite'].includes(t.type);
      });
      if (prose) return prose.start;
    } else if (codeAt === null && n.type !== 'empty-line') {
      codeAt = n.callStart !== undefined ? n.callStart : n.start;
    }
  }
  return codeAt || 0;
};

TypstWYSIWYGEditor.prototype.restoreCursor = function() {
  var saved = recallCursor(TypstVFS.activeFile);
  var head = saved === null ? this.initialCursorOffset() : Math.max(0, Math.min(this.rawSource.length, saved));
  this.cursors = [{ anchor: head, head: head, preferredX: null }];
};

TypstWYSIWYGEditor.prototype.isRangeFocused = function(start, end, inclusiveEnd) {
  // While a drag is leaving a code block, no block may grab the selection back.
  if (this._crossDragging) return false;
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (inclusiveEnd ? (c.head >= start && c.head <= end) : (c.head >= start && c.head < end)) {
        return true;
      }
    } else if (minC >= start && (inclusiveEnd ? maxC <= end : maxC < end)) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isVisibleSvg = function(svgStr) {
  if (!svgStr || svgStr.indexOf('<svg') === -1) return false;
  if (/\bwidth="0(?:\.0+)?(?:pt|px)?"/.test(svgStr) || /\bheight="0(?:\.0+)?(?:pt|px)?"/.test(svgStr)) {
    return false;
  }
  return /<(?:path|use|rect|circle|ellipse|polygon|polyline|line|text|image)\b/.test(svgStr);
};

TypstWYSIWYGEditor.prototype.isCodeBlockFocused = function(start, end) {
  if (
    this._dismissedBlockAt !== null &&
    this._dismissedBlockAt === end &&
    this.cursors.length === 1 &&
    this.cursors[0].anchor === this.cursors[0].head &&
    this.cursors[0].head === end
  ) {
    return false;
  }
  return this.isRangeFocused(start, end, true);
};

TypstWYSIWYGEditor.prototype.isInlinePillFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if ((this._pointerEditClick ? c.head >= start : c.head > start) && c.head <= end) return true;
    } else if (minC >= start && maxC <= end) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isHeaderFocused = function(callStart, headerEnd) {
  if (headerEnd < callStart) return false;
  return this.isRangeFocused(callStart, headerEnd, true);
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
  clearTimeout(this._sessionSaveTimer);
  this._sessionSaveTimer = setTimeout(function() {
    mirrorSession(self);
    saveSession(self).catch(function(err) {
      console.warn('Could not persist the workspace session:', err);
    });
  }, 220);
};

TypstWYSIWYGEditor.prototype.flushSessionSave = function() {
  clearTimeout(this._sessionSaveTimer);
  return saveSession(this);
};

TypstWYSIWYGEditor.prototype.scheduleAutosave = function() {
  if (this._restoring) return;
  var self = this;
  this.setSaveStatus('Unsaved changes', 'local');
  clearTimeout(this._autosaveTimer);
  this._autosaveTimer = setTimeout(function() {
    self._autosaveTimer = 0;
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
    self._lastAutosaveSource = self.rawSource;
    var hasDirty = TypstVFS.hasDirtyFiles();
    if (hasDirty) {
      self.setSaveStatus('Saving…', 'saving');
    }
    try {
      var result = await TypstVFS.saveDirtyToFileSystem();
      var sessionOk = await self.flushSessionSave();
      if (result.failed > 0) {
        if (!TypstVFS.localMode && !TypstVFS.directoryHandle && sessionOk) {
          self.lastSavedAt = Date.now();
          self.updateLastSavedStatus(' in browser');
          result = Object.assign({}, result, { browserSaved: true });
        } else {
          if (result.error?.status === 409 && self._workspaceSync) {
            var resolved = await self._workspaceSync.handleSaveConflict(result.error, result.failedPaths?.[0] || TypstVFS.activeFile);
            if (resolved) {
              self.lastSavedAt = Date.now();
              self.updateLastSavedStatus('');
              result = Object.assign({}, result, { saved: 1, failed: 0, native: true, error: null });
            } else {
              var errConflict = formatCompileErrorMessage(result.error, self.rawSource, TypstVFS.activeFile);
              self.setSaveStatus('Save failed', 'error', errConflict);
            }
          } else {
            var errDesc = result.error ? formatCompileErrorMessage(result.error, self.rawSource, TypstVFS.activeFile) : 'Some files could not be saved.';
            self.setSaveStatus('Save failed', 'error', errDesc);
          }
        }
      } else if (result.saved > 0) {
        self.lastSavedAt = Date.now();
        self.updateLastSavedStatus(result.native ? '' : ' in browser');
      } else if (!self.refreshLastSavedStatus()) {
        self.setSaveStatus(TypstVFS.localMode ? 'Folder connected' : 'Ready', 'saved');
      }
      if (TypstVFS.localMode) {
        TypstPackageCache.refresh().catch(function(err) {
          console.warn('Typst package prefetch failed:', err);
        });
      }
      return result;
    } catch (err) {
      console.warn('Autosave failed:', err);
      self.setSaveStatus('Save failed', 'error', formatCompileErrorMessage(err, self.rawSource, TypstVFS.activeFile));
      return null;
    } finally {
      self._autosaveRunning = false;
      self._autosaveRunningPromise = null;
      self._lastAutosaveSource = null;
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
  this._autosaveTimer = 0;
  return await this.autosaveToFileSystem();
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
  var pg = EditorConfig.page;
  var padR = pg.paddingRight != null ? pg.paddingRight : pg.paddingH;
  var padB = pg.paddingBottom != null ? pg.paddingBottom : pg.paddingV;
  var dimKey = [pg.widthPx, pg.heightPx, pg.paddingV, pg.paddingH, padR, padB].join('|');
  if (this._lastPageDimKey === dimKey) return;
  var widthChanged = this._lastPageDimKey && this._lastPageDimKey.split('|')[0] !== String(pg.widthPx);
  this._lastPageDimKey = dimKey;
  this.pageEl.style.setProperty('--page-width', pg.widthPx + 'px');
  this.pageEl.style.setProperty('--page-min-height', pg.heightPx + 'px');
  this.pageEl.style.setProperty('--page-margin-top', pg.paddingV + 'px');
  this.pageEl.style.setProperty('--page-margin-bottom', padB + 'px');
  this.pageEl.style.setProperty('--page-margin-left', pg.paddingH + 'px');
  this.pageEl.style.setProperty('--page-margin-right', padR + 'px');
  if (widthChanged) {
    this._lastScaleKey = null;
    if (typeof this.updateResponsiveScale === 'function') this.updateResponsiveScale();
  }
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
};

// Paper sizes in points (Typst names).
var TYPST_PAPER_PT = {
  'a3': [841.89, 1190.55],
  'a4': [595.28, 841.89],
  'a5': [419.53, 595.28],
  'a6': [297.64, 419.53],
  'b5': [498.9, 708.66],
  'us-letter': [612, 792],
  'us-legal': [612, 1008],
  'us-executive': [522, 756]
};

function typstLengthToPt(raw, fallbackPt) {
  var m = String(raw || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*(pt|mm|cm|in|em|px)?$/);
  if (!m) return fallbackPt;
  var v = parseFloat(m[1]);
  switch (m[2]) {
    case 'mm': return v * 72 / 25.4;
    case 'cm': return v * 72 / 2.54;
    case 'in': return v * 72;
    case 'em': return v * 11;
    case 'px': return v * 0.75;
    default: return m[2] === 'pt' ? v : fallbackPt;
  }
}

// Mirrors `#set page(...)` (paper, width, height, flipped, margin) onto the
// editable page so Page size and Margins changes are visible immediately.
TypstWYSIWYGEditor.prototype.applyPageSetRule = function(pageRules) {
  pageRules = pageRules || {};
  var ptPerPx = EditorConfig.page.ptPerPx;
  // Without an explicit paper/size, keep the size the compiler last reported
  // (it may come from a template the editor cannot see).
  var paper = pageRules.paper && pageRules.paper.value
    ? TYPST_PAPER_PT[String(pageRules.paper.value).toLowerCase()]
    : null;
  var wPt = paper ? paper[0] : EditorConfig.page.widthPx * ptPerPx;
  var hPt = paper ? paper[1] : EditorConfig.page.heightPx * ptPerPx;
  if (pageRules.width && pageRules.width.css) wPt = typstLengthToPt(pageRules.width.css, wPt);
  if (pageRules.height && pageRules.height.css && pageRules.height.css !== 'auto') hPt = typstLengthToPt(pageRules.height.css, hPt);
  if (paper && pageRules.flipped && String(pageRules.flipped.value) === 'true') {
    var t = wPt; wPt = hPt; hPt = t;
  }
  var autoMargin = (2.5 / 21) * Math.min(wPt, hPt);
  var sides = { top: autoMargin, right: autoMargin, bottom: autoMargin, left: autoMargin };
  var marginRaw = pageRules.margin ? String(pageRules.margin.css || pageRules.margin.value || '').trim() : '';
  if (marginRaw && marginRaw !== 'auto') {
    if (marginRaw.charAt(0) === '(') {
      var dict = {};
      marginRaw.slice(1, -1).split(',').forEach(function(part) {
        var kv = part.split(':');
        if (kv.length === 2) dict[kv[0].trim()] = kv[1].trim();
      });
      var rest = dict.rest ? typstLengthToPt(dict.rest, autoMargin) : autoMargin;
      var x = dict.x ? typstLengthToPt(dict.x, rest) : rest;
      var y = dict.y ? typstLengthToPt(dict.y, rest) : rest;
      sides.left = typstLengthToPt(dict.left || dict.inside, x);
      sides.right = typstLengthToPt(dict.right || dict.outside, x);
      sides.top = typstLengthToPt(dict.top, y);
      sides.bottom = typstLengthToPt(dict.bottom, y);
    } else {
      var all = typstLengthToPt(marginRaw, autoMargin);
      sides = { top: all, right: all, bottom: all, left: all };
    }
  }
  var pg = EditorConfig.page;
  pg.widthPx = +(wPt / ptPerPx).toFixed(1);
  pg.heightPx = +(hPt / ptPerPx).toFixed(1);
  pg.paddingH = +(sides.left / ptPerPx).toFixed(1);
  pg.paddingRight = +(sides.right / ptPerPx).toFixed(1);
  pg.paddingV = +(sides.top / ptPerPx).toFixed(1);
  pg.paddingBottom = +(sides.bottom / ptPerPx).toFixed(1);
  this.applyPageDimensionsFromConfig();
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
    TypstWasmBridge.slotErrors = {};
    this.mountOrUpdateSourceModeEditor();
    if (this._sourceCm) {
      var cur = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setFileUri(TypstVFS.activeFile);
      this._sourceCm.setValue(this.rawSource, cur.anchor, cur.head);
      this.syncSourceDiagnostics();
      this._sourceCm.focus();
    }
  }

  this.render(true);
  this.updateResponsiveScale();
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
  if (nextMode === 'wysiwyg' && this.hiddenInput) this.hiddenInput.focus({ preventScroll: true });
  this.scheduleSessionSave();
};

TypstWYSIWYGEditor.prototype.toggleSvgViewMode = function(forceVal) {
  var wantSvg = forceVal !== undefined ? Boolean(forceVal) : (this.viewMode !== 'svg');
  this.setViewMode(wantSvg ? 'svg' : 'wysiwyg');
};

TypstWYSIWYGEditor.prototype.syncSourceDiagnostics = function() {
  if (!this._sourceCm || this.viewMode !== 'source' || typeof this._sourceCm.setDiagnostics !== 'function') return;
  var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
  var diags = TypstWasmBridge.getAllDiagnostics().filter(function(d) {
    return !d.file || d.file === activeFile;
  });
  this._sourceCm.setDiagnostics(diags);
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
      card.innerHTML = themeSvgColors(pages[i]);
    }
  }
  this._lastSvgPageSvgs = pages.slice();
  this.selectionLayerEl.innerHTML = '';
  this.caretLayerEl.innerHTML = '';
};

TypstWYSIWYGEditor.prototype.mountOrUpdateInlineCm = function(blockEl, cmCfg) {
  var self = this;
  var host = blockEl.querySelector('.cm-inline-host[data-cm-start="' + cmCfg.start + '"]') || blockEl.querySelector('.cm-inline-host');
  if (!host) return;

  var blockText = this.rawSource.slice(cmCfg.start, cmCfg.end);
  var head = this.cursors[0] ? this.cursors[0].head : cmCfg.start;
  var anchor = this.cursors[0] ? this.cursors[0].anchor : head;
  var localAnchor = Math.max(0, Math.min(blockText.length, anchor - cmCfg.start));
  var localHead = Math.max(0, Math.min(blockText.length, head - cmCfg.start));

  if (this._activeInlineCm && this._activeInlineCm.hostEl === host) {
    this._activeInlineCm.start = cmCfg.start;
    this._activeInlineCm.end = cmCfg.end;
    var existingCmText = this._activeInlineCm.instance.getValue();
    if (existingCmText !== blockText || !this._activeInlineCm.instance.hasFocus()) {
      this._activeInlineCm.instance.setValue(blockText, localAnchor, localHead);
    }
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

  var exitBlock = function(targetOffset, fromEscape) {
    var clamped = Math.max(0, Math.min(self.rawSource.length, targetOffset));
    self.destroyActiveInlineCm();
    if (fromEscape && clamped >= cmStateRef.start && clamped <= cmStateRef.end) {
      self._dismissedBlockAt = cmStateRef.end;
    } else {
      self._dismissedBlockAt = null;
    }
    self.cursors = [{ anchor: clamped, head: clamped, preferredX: null }];
    self.render(true);
    self.scrollCursorIntoView();
    self.hiddenInput.focus({ preventScroll: true });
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
      self.scrollCursorIntoView();
    },
    onSelectionChange: function(lAnchor, lHead) {
      self.cursors = [{
        anchor: cmStateRef.start + lAnchor,
        head: cmStateRef.start + lHead,
        preferredX: null,
      }];
      self.scrollCursorIntoView();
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
    onExitLeft: function() {
      if (cmStateRef.start > 0) {
        exitBlock(cmStateRef.start - 1);
      }
    },
    onExitRight: function() {
      if (cmStateRef.end < self.rawSource.length) {
        exitBlock(cmStateRef.end + 1);
      }
    },
    onExtendOut: function(dir, localAnchor) {
      var anchor = cmStateRef.start + localAnchor;
      var head = dir < 0 ? cmStateRef.start - 1 : cmStateRef.end + 1;
      if (head < 0 || head > self.rawSource.length) return;
      self.destroyActiveInlineCm();
      self.cursors = [{ anchor: anchor, head: head, preferredX: null }];
      self.render(true);
      self.scrollCursorIntoView();
      self.hiddenInput.focus({ preventScroll: true });
    },
    onEscape: function() {
      // Escape means "done editing": place the cursor just past the block so the
      // statement renders instead of staying in an editing state at its boundary.
      exitBlock(cmStateRef.end + 1, true);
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

var OFFSET_ATTRS = [
  'data-seg-start', 'data-seg-end', 'data-line-start', 'data-line-end', 'data-focus-offset',
  'data-color-start', 'data-color-end', 'data-unit-start', 'data-unit-end', 'data-inner-start',
  'data-inner-end', 'data-cm-start', 'data-cm-end', 'data-preview-start', 'data-preview-end',
  'data-err-offset', 'data-cell-start', 'data-cell-end',
];
var OFFSET_ATTR_RE = new RegExp('\\b(' + OFFSET_ATTRS.join('|') + ')="(-?\\d+)"', 'g');
var OWNER_ATTR_RE = /\b(data-owner-(?:id|chip))="own-([a-z])(\d+)"/g;
var OFFSET_ATTR_SELECTOR = OFFSET_ATTRS.map(function(a) { return '[' + a + ']'; }).join(',') + ',[data-owner-id],[data-owner-chip]';

function relativeBlockKey(html, base) {
  return html
    .replace(OFFSET_ATTR_RE, function(_m, attr, v) { return attr + '="' + (Number(v) - base) + '"'; })
    .replace(OWNER_ATTR_RE, function(_m, attr, kind, v) { return attr + '="own-' + kind + (Number(v) - base) + '"'; });
}

// Shift every offset-carrying attribute in a reused block by `delta` so its
// DOM matches HTML rendered for the block's new position. Inline editor hosts
// are skipped when `skipCm` is set: CodeMirror owns that subtree.
function rebaseBlockOffsets(el, delta, skipCm) {
  if (!delta) return;
  // Reused blocks keep their structure, so the offset-carrying nodes are
  // collected once instead of re-querying (and walking every SVG) per key.
  // Blocks hosting CodeMirror are not cached: CM rewrites its own DOM.
  var nodes = skipCm ? el.querySelectorAll(OFFSET_ATTR_SELECTOR) : (el._offsetNodes || (el._offsetNodes = el.querySelectorAll(OFFSET_ATTR_SELECTOR)));
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    if (skipCm && node.closest && node.closest('.cm-editor')) continue;
    for (var a = 0; a < OFFSET_ATTRS.length; a++) {
      var v = node.getAttribute(OFFSET_ATTRS[a]);
      if (v !== null && v !== '' && !isNaN(v)) node.setAttribute(OFFSET_ATTRS[a], String(Number(v) + delta));
    }
    var oid = node.getAttribute('data-owner-id');
    if (oid) node.setAttribute('data-owner-id', oid.replace(/^own-([a-z])(\d+)$/, function(_m, k, n) { return 'own-' + k + (Number(n) + delta); }));
    var ochip = node.getAttribute('data-owner-chip');
    if (ochip) node.setAttribute('data-owner-chip', ochip.replace(/^own-([a-z])(\d+)$/, function(_m, k, n) { return 'own-' + k + (Number(n) + delta); }));
  }
}

// Patch `oldEl`'s subtree in place to match `newEl` (a freshly parsed copy).
// Typing changes one text run inside a block, but replacing the block's
// innerHTML re-parses and re-lays-out every rendered SVG in it (citations,
// math), which dominated keystroke latency. Positionally matching nodes and
// only touching what differs leaves those SVG subtrees untouched.
var MORPH_LOOKAHEAD = 8;

// Rendered snippet SVGs (citations, math, code blocks) make up nearly all of a
// block's HTML. Before parsing a block they are swapped for id placeholders,
// so the parse is tiny and unchanged SVGs are matched by id instead of being
// re-parsed and re-laid-out. Ids are never reused, so a stale id on an old
// node can only miss, never falsely match.
var svgIdBySrc = new Map();
var svgSrcById = new Map();
var nextSvgId = 1;

function svgIdFor(src) {
  var id = svgIdBySrc.get(src);
  if (id === undefined) {
    if (svgIdBySrc.size > 4000) { svgIdBySrc.clear(); svgSrcById.clear(); }
    id = nextSvgId++;
    svgIdBySrc.set(src, id);
    svgSrcById.set(id, src);
  }
  return id;
}

function extractSvgPlaceholders(html) {
  if (html.indexOf('<svg') === -1) return html;
  var out = '';
  var pos = 0;
  for (;;) {
    var s = html.indexOf('<svg', pos);
    if (s === -1) break;
    var depth = 1;
    var j = s + 4;
    while (depth > 0) {
      var open = html.indexOf('<svg', j);
      var close = html.indexOf('</svg>', j);
      if (close === -1) break;
      if (open !== -1 && open < close) { depth++; j = open + 4; } else { depth--; j = close + 6; }
    }
    if (depth > 0) break; // malformed: leave the rest as-is
    out += html.slice(pos, s) + '<svg data-svg-ph="' + svgIdFor(html.slice(s, j)) + '"></svg>';
    pos = j;
  }
  return out + html.slice(pos);
}

function svgPlaceholderId(node) {
  return node.nodeType === 1 && node.tagName === 'svg' ? Number(node.getAttribute('data-svg-ph')) || 0 : 0;
}

function svgNodeFor(id) {
  var tmp = document.createElement('div');
  tmp.innerHTML = svgSrcById.get(id) || '';
  var el = tmp.firstElementChild || document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el._svgId = id;
  return el;
}

// Replace every placeholder in a subtree about to be inserted wholesale.
function hydrateSvgPlaceholders(root) {
  if (svgPlaceholderId(root)) return svgNodeFor(svgPlaceholderId(root));
  if (root.nodeType !== 1) return root;
  var phs = root.querySelectorAll('svg[data-svg-ph]');
  for (var i = 0; i < phs.length; i++) {
    phs[i].parentNode.replaceChild(svgNodeFor(Number(phs[i].getAttribute('data-svg-ph'))), phs[i]);
  }
  return root;
}

function morphSigText(node) {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType !== 1) return '';
  if (node.tagName === 'svg') return '\u0001' + (node._svgId || svgPlaceholderId(node)) + '\u0001';
  var out = '';
  for (var c = node.firstChild; c; c = c.nextSibling) out += morphSigText(c);
  return out;
}

function morphSig(node) {
  if (node.nodeType !== 1) return '#' + node.nodeType;
  return node.tagName + '|' + (node.getAttribute('class') || '') + '|' + morphSigText(node);
}

// `newEl` comes from parsing placeholder HTML; its SVGs are still placeholders.
function morphChildren(oldEl, newEl) {
  var newKids = Array.prototype.slice.call(newEl.childNodes);
  for (var i = 0; i < newKids.length; i++) {
    var n = newKids[i];
    var o = oldEl.childNodes[i];
    var phId = svgPlaceholderId(n);
    if (phId && o && o.tagName === 'svg' && o._svgId === phId) continue;
    // Siblings inserted or removed before this point would otherwise shift
    // every later node onto a different one (e.g. morphing one citation's SVG
    // into the next). Re-align with a short lookahead on a content signature.
    if (o && n.nodeType === 1 && (o.nodeType !== 1 || o.tagName !== n.tagName || o.getAttribute('class') !== n.getAttribute('class'))) {
      var nSig = morphSig(n);
      if (morphSig(o) !== nSig) {
        var oldKids = oldEl.childNodes;
        var found = null;
        for (var k = i + 1; k < oldKids.length && k <= i + MORPH_LOOKAHEAD; k++) {
          if (morphSig(oldKids[k]) === nSig) { found = oldKids[k]; break; }
        }
        if (found) {
          // The old nodes before the match were deleted from the new tree.
          while (oldEl.childNodes[i] !== found) oldEl.removeChild(oldEl.childNodes[i]);
          o = found;
        } else {
          var oSig = morphSig(o);
          for (var m = i + 1; m < newKids.length && m <= i + MORPH_LOOKAHEAD; m++) {
            if (morphSig(newKids[m]) === oSig) {
              oldEl.insertBefore(hydrateSvgPlaceholders(n), o);
              o = null;
              break;
            }
          }
          if (!o) continue;
        }
      }
    }
    if (phId) {
      if (o && o.tagName === 'svg' && o._svgId === phId) continue;
      if (o) oldEl.replaceChild(svgNodeFor(phId), o);
      else oldEl.appendChild(svgNodeFor(phId));
    } else if (!o) {
      oldEl.appendChild(hydrateSvgPlaceholders(n));
    } else if (o.nodeType !== n.nodeType || (o.nodeType === 1 && (o.tagName !== n.tagName || o.namespaceURI !== n.namespaceURI))) {
      oldEl.replaceChild(hydrateSvgPlaceholders(n), o);
    } else if (o.nodeType === 1) {
      morphAttributes(o, n);
      morphChildren(o, n);
    } else if (o.nodeValue !== n.nodeValue) {
      o.nodeValue = n.nodeValue;
    }
  }
  while (oldEl.childNodes.length > newKids.length) oldEl.removeChild(oldEl.lastChild);
}

function morphAttributes(o, n) {
  var oa = o.attributes;
  var na = n.attributes;
  for (var i = oa.length - 1; i >= 0; i--) {
    var a = oa[i];
    if (!n.hasAttributeNS(a.namespaceURI, a.localName)) o.removeAttributeNS(a.namespaceURI, a.localName);
  }
  for (var j = 0; j < na.length; j++) {
    var b = na[j];
    if (o.getAttributeNS(b.namespaceURI, b.localName) !== b.value) o.setAttributeNS(b.namespaceURI, b.name, b.value);
  }
}

TypstWYSIWYGEditor.prototype.reconcileWysiwygBlocks = function(blocks, fromInlineCm) {
  var self = this;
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
  var syncCmBlockDecorations = function(domEl, cmConfig) {
    if (!domEl || !cmConfig) return;
    self._activeInlineCm.start = cmConfig.start;
    self._activeInlineCm.end = cmConfig.end;
    var wrapEl = domEl.querySelector('.typ-wasm-block-editor');
    if (wrapEl) {
      var prevNode = wrapEl.querySelector('.typ-wasm-live-preview');
      if (cmConfig.previewHtml) {
        if (!prevNode) {
          prevNode = document.createElement(cmConfig.includePath !== undefined ? 'button' : 'div');
          if (cmConfig.includePath !== undefined) {
            prevNode.type = 'button';
            prevNode.className = 'typ-wasm-live-preview typ-include-result';
          } else {
            prevNode.className = 'typ-wasm-live-preview';
          }
          var codeBoxForInsert = wrapEl.querySelector('.code-group-box');
          wrapEl.insertBefore(prevNode, codeBoxForInsert || wrapEl.firstChild);
        }
        prevNode.setAttribute('data-preview-start', String(cmConfig.start));
        prevNode.setAttribute('data-preview-end', String(cmConfig.end));
        if (prevNode.innerHTML !== cmConfig.previewHtml) {
          prevNode.innerHTML = cmConfig.previewHtml;
        }
        syncIncludePreviewTarget(domEl, cmConfig);
      } else if (prevNode && prevNode.parentNode === wrapEl) {
        wrapEl.removeChild(prevNode);
      }
      var codeBox = wrapEl.querySelector('.code-group-box');
      if (codeBox) {
        codeBox.classList.toggle('err-code-box', Boolean(cmConfig.isError));
        var existingBadge = codeBox.querySelector('.typ-render-err-badge');
        if (cmConfig.isError) {
          var badgeHtml = self.formatErrorBadgeHtml(cmConfig.errorObj || { message: 'Syntax or compile error', offset: cmConfig.start });
          if (!existingBadge) {
            var hostNode = codeBox.querySelector('.cm-inline-host');
            var tmp = document.createElement('span');
            tmp.innerHTML = badgeHtml;
            if (tmp.firstChild) codeBox.insertBefore(tmp.firstChild, hostNode || null);
          } else if (cmConfig.errorObj && cmConfig.errorObj.message) {
            existingBadge.setAttribute('data-err-msg', cmConfig.errorObj.message);
            existingBadge.setAttribute('data-err-offset', String(cmConfig.errorObj.offset || cmConfig.start));
          }
        } else if (existingBadge && existingBadge.parentNode === codeBox) {
          codeBox.removeChild(existingBadge);
        }
      }
    } else if (cmConfig.previewHtml !== undefined) {
      var mathPrevNode = domEl.querySelector('.typ-wasm-live-preview, .math-live-tooltip');
      if (mathPrevNode && mathPrevNode.innerHTML !== cmConfig.previewHtml) {
        mathPrevNode.innerHTML = cmConfig.previewHtml;
      }
    }
  };
  // Focus state must be captured before any innerHTML replacement silently blurs
  // a mounted inline CM.
  var activeCmHadFocus = Boolean(
    this._activeInlineCm && this._activeInlineCm.hostEl &&
    document.activeElement && this._activeInlineCm.hostEl.contains(document.activeElement)
  );
  // Remove transient page-break dividers inserted after previous render so DOM child indices align 1:1 with blocks.
  for (var pbRm = container.children.length - 1; pbRm >= 0; pbRm--) {
    var pbCh = container.children[pbRm];
    if (pbCh.classList && (pbCh.classList.contains('auto-page-break-divider') || pbCh.classList.contains('typ-footnote-area'))) {
      container.removeChild(pbCh);
    }
  }
  // Keyed, offset-relative reconciliation. Block HTML embeds absolute source
  // offsets, so a single keystroke changes the HTML of every block after the
  // caret even though nothing about them changed visually. Comparing a
  // relative key (offsets re-based to the block start) lets those blocks keep
  // their DOM, including parsed SVG, and only have their offset attributes
  // shifted. Matching by key instead of index also survives inserted or
  // removed blocks without rebuilding everything below them.
  var activeBlockEl = null;
  if (this._activeInlineCm && this._activeInlineCm.hostEl && this._activeInlineCm.hostEl.closest) {
    activeBlockEl = this._activeInlineCm.hostEl.closest('.wysiwyg-block');
    if (activeBlockEl && activeBlockEl.parentNode !== container) activeBlockEl = null;
  }
  var pool = new Map();
  // An emptied _renderedBlocks (file switch, view-mode change) asks for a
  // full rebuild, so nothing is reused then.
  for (var pc = 0; prevBlocks.length > 0 && pc < container.children.length; pc++) {
    var oldEl = container.children[pc];
    if (oldEl === activeBlockEl || oldEl._pbDirty || oldEl._relKey === undefined) continue;
    var bucket = pool.get(oldEl._relKey);
    if (!bucket) pool.set(oldEl._relKey, (bucket = []));
    bucket.push(oldEl);
  }

  var focusedCmBlockEl = null;
  var focusedCmConfig = null;
  var nextEls = new Array(blocks.length);
  var relKeys = new Array(blocks.length);
  var phHtmls = new Array(blocks.length);
  var prevChildren = prevBlocks.length > 0 ? Array.prototype.slice.call(container.children) : [];
  var claimed = new Set();
  if (activeBlockEl) claimed.add(activeBlockEl);

  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    // Keys are built from placeholder HTML: SVGs carry no offsets, and a
    // short key is far cheaper to regex, hash and compare.
    phHtmls[i] = extractSvgPlaceholders(block.html);
    var relKey = relativeBlockKey(phHtmls[i], block.start);
    relKeys[i] = relKey;
    var childEl = null;

    if (
      activeBlockEl &&
      block.cmConfig &&
      this._activeInlineCm.key === block.cmConfig.key
    ) {
      childEl = activeBlockEl;
      activeBlockEl = null;
      syncCmBlockDecorations(childEl, block.cmConfig);
      rebaseBlockOffsets(childEl, block.start - (childEl._blockStart || 0), true);
    } else {
      var cands = pool.get(relKey);
      if (cands && cands.length) {
        childEl = cands.shift();
        claimed.add(childEl);
        rebaseBlockOffsets(childEl, block.start - childEl._blockStart, false);
      }
    }
    nextEls[i] = childEl;
  }

  // Blocks without an exact (offset-relative) match: morph the unclaimed old
  // block at the same position when there is one (the block being typed in),
  // otherwise build fresh DOM.
  for (var u = 0; u < blocks.length; u++) {
    if (!nextEls[u]) {
      var reuseEl = prevChildren[u];
      if (reuseEl && !claimed.has(reuseEl) && reuseEl._relKey !== undefined) {
        claimed.add(reuseEl);
        var parsed = document.createElement('div');
        parsed.innerHTML = phHtmls[u];
        morphChildren(reuseEl, parsed);
        reuseEl._offsetNodes = null;
        nextEls[u] = reuseEl;
      } else {
        var freshEl = document.createElement('div');
        freshEl.innerHTML = phHtmls[u];
        hydrateSvgPlaceholders(freshEl);
        freshEl.className = 'wysiwyg-block';
        nextEls[u] = freshEl;
      }
    }
    var el = nextEls[u];
    el._pbDirty = false;
    el._relKey = relKeys[u];
    el._blockStart = blocks[u].start;
    if (blocks[u].cmConfig) {
      focusedCmBlockEl = el;
      focusedCmConfig = blocks[u].cmConfig;
    }
  }

  var keep = new Set(nextEls);
  for (var rm = container.children.length - 1; rm >= 0; rm--) {
    if (!keep.has(container.children[rm])) container.removeChild(container.children[rm]);
  }
  for (var pos = 0; pos < nextEls.length; pos++) {
    if (container.children[pos] !== nextEls[pos]) {
      container.insertBefore(nextEls[pos], container.children[pos] || null);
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
  if (this._dismissedBlockAt !== null) {
    var dCur = this.cursors[0];
    if (
      this._pointerEditClick ||
      this.cursors.length !== 1 ||
      !dCur ||
      dCur.anchor !== dCur.head ||
      dCur.head !== this._dismissedBlockAt
    ) {
      this._dismissedBlockAt = null;
    }
  }

  var activeHeads = this.cursors.map(function(c) { return c.head; });
  this._bibInfo = undefined;
  this._footnoteSeq = 0;
  var compiled = TypstBidirectionalTranspiler.compile(this.rawSource, activeHeads);
  this.lastCompile = compiled;
  this.ownerSeq = 0;
  this._slotCounters = {};
  this.tableRegistry = [];

  var pbStarts = [0];
  var pbRe = /#pagebreak\(\s*\)/g;
  var pbM;
  while ((pbM = pbRe.exec(this.rawSource)) !== null) {
    pbStarts.push(pbM.index + pbM[0].length);
  }
  this.pageStartOffsets = pbStarts;
  var pageSetRule = compiled.scope && compiled.scope.setRules && compiled.scope.setRules.page;
  document.documentElement.classList.toggle('doc-dark-page', isDarkColor(pageSetRule && pageSetRule.fill));

  if (this.viewMode === 'source') {
    if (opts?.fromSourceEditor) {
      TypstWasmBridge.slotErrors = {};
    }
    this.mountOrUpdateSourceModeEditor();
    if (!opts?.fromSourceEditor && this._sourceCm) {
      var c0 = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setValue(this.rawSource, c0.anchor, c0.head);
    }
    this.syncSourceDiagnostics();
  } else if (this.viewMode === 'svg') {
    this.renderSvgDocumentView();
  } else {
    this.applyScopeSetRulesToPage(compiled.scope);
    TypstWasmBridge.beginSnippetRenderPass();
    var blocks = this.renderTopLevelBlocks(compiled.astNodes, compiled.scope);
    TypstWasmBridge.endSnippetRenderPass();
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

  this._lastRenderedDiagSig = this._getDiagnosticsSig();
  // Snippet errors can appear or clear during a render; keep the badge in step.
  TypstWasmBridge.updateBadgeStatus(TypstWasmBridge.isCompiling);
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

TypstWYSIWYGEditor.prototype._getDiagnosticsSig = function() {
  var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
  var diags = TypstWasmBridge.getAllDiagnostics();
  var parts = [];
  for (var i = 0; i < diags.length; i++) {
    var d = diags[i];
    if (!d || (d.file && d.file !== activeFile)) continue;
    parts.push([d.severity, d.offset, d.endOffset, d.message].join(':'));
  }
  return parts.join('|');
};

TypstWYSIWYGEditor.prototype.renderIfDiagnosticsChanged = function() {
  if (this.viewMode !== 'wysiwyg') return;
  if (this._getDiagnosticsSig() !== this._lastRenderedDiagSig) {
    this.render(true, { skipFullWasmCompile: true });
  }
};

TypstWYSIWYGEditor.prototype.scrollCursorIntoView = function() {
  if (this.viewMode !== 'wysiwyg' || !this.workspaceEl) return;
  var caretRect = null;
  if (this._activeInlineCm && this._activeInlineCm.instance && this._activeInlineCm.instance.view) {
    var cmView = this._activeInlineCm.instance.view;
    var head = cmView.state.selection.main.head;
    var coords = cmView.coordsAtPos(head);
    if (coords) {
      caretRect = {
        left: coords.left,
        right: coords.right,
        top: coords.top,
        bottom: coords.bottom,
        width: coords.right - coords.left,
        height: coords.bottom - coords.top,
      };
    }
  } else if (this.cursorEngine && this.cursorEngine._caretEls && this.cursorEngine._caretEls[0]) {
    // The caret may still be gliding: offset its rect to where it will land.
    var el = this.cursorEngine._caretEls[0];
    var r = el.getBoundingClientRect();
    var scale = r.height / el.offsetHeight || 1;
    var dx = (parseFloat(el.style.left) - el.offsetLeft) * scale || 0;
    var dy = (parseFloat(el.style.top) - el.offsetTop) * scale || 0;
    caretRect = {
      left: r.left + dx,
      right: r.right + dx,
      top: r.top + dy,
      bottom: r.bottom + dy,
      width: r.width,
      height: r.height,
    };
  }
  if (!caretRect || (caretRect.height <= 0 && caretRect.width <= 0)) return;
  var wsRect = this.workspaceEl.getBoundingClientRect();
  if (!wsRect || (wsRect.width <= 0 && wsRect.height <= 0)) return;
  var viewLeft = wsRect.left;
  var viewRight = wsRect.left + this.workspaceEl.clientWidth;
  var viewTop = wsRect.top;
  var viewBottom = wsRect.top + this.workspaceEl.clientHeight;
  var padX = Math.min(28, Math.floor(this.workspaceEl.clientWidth * 0.25));
  var padY = Math.min(28, Math.floor(this.workspaceEl.clientHeight * 0.25));

  if (caretRect.left < viewLeft + padX) {
    this.workspaceEl.scrollLeft += caretRect.left - (viewLeft + padX);
  } else if (caretRect.right > viewRight - padX) {
    this.workspaceEl.scrollLeft += caretRect.right - (viewRight - padX);
  }

  if (caretRect.top < viewTop + padY) {
    this.workspaceEl.scrollTop += caretRect.top - (viewTop + padY);
  } else if (caretRect.bottom > viewBottom - padY) {
    this.workspaceEl.scrollTop += caretRect.bottom - (viewBottom - padY);
  }
};

TypstWYSIWYGEditor.prototype.syncScaleStageHeight = function() {
  if (!this.scaleStageEl || !this.pageEl) return;
  var scale = this.cursorEngine.scale || 1;
  var nextH = Math.round(this.pageEl.offsetHeight * scale);
  if (this._lastStageHeight === nextH) return;
  this._lastStageHeight = nextH;
  this.scaleStageEl.style.height = nextH + 'px';
};

TypstWYSIWYGEditor.prototype.applyScopeSetRulesToPage = function(scope) {
  if (!this.pageEl) return;
  this.applyPageSetRule(scope && scope.setRules && scope.setRules.page);
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var textRules = (scope && scope.setRules && scope.setRules.text) || {};

  var isJustify = parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true');
  this.pageEl.style.textAlign = isJustify ? 'justify' : '';

  if (textRules.font && textRules.font.value) {
    var fontName = String(textRules.font.value).replace(/^["']|["']$/g, '').trim();
    this.pageEl.style.fontFamily = fontName ? ('"' + fontName + '", var(--font-serif)') : '';
  } else {
    this.pageEl.style.fontFamily = '';
  }

  var leadEm = 0.65;
  if (parRules.leading && parRules.leading.css) {
    var leadVal = parseFloat(parRules.leading.css);
    if (!isNaN(leadVal)) {
      leadEm = parRules.leading.css.endsWith('pt') ? (leadVal / 11) : leadVal;
      this.pageEl.style.lineHeight = Math.max(1.05, 0.66 + leadEm).toFixed(2);
    }
  } else {
    this.pageEl.style.lineHeight = '';
  }

  if (parRules.spacing && parRules.spacing.css) {
    var spacingVal = parseFloat(parRules.spacing.css);
    if (!isNaN(spacingVal)) {
      var spacingEm = parRules.spacing.css.endsWith('pt') ? (spacingVal / 11) : spacingVal;
      this.pageEl.style.setProperty('--par-spacing', Math.max(0.15, spacingEm - leadEm).toFixed(2) + 'em');
    } else {
      this.pageEl.style.setProperty('--par-spacing', parRules.spacing.css);
    }
  } else {
    this.pageEl.style.removeProperty('--par-spacing');
  }

  if (textRules.size && textRules.size.css) {
    this.pageEl.style.fontSize = textRules.size.css;
  } else {
    this.pageEl.style.fontSize = '';
  }
  if (textRules.fill && textRules.fill.css) {
    this.pageEl.style.color = themeCssColors(textRules.fill.css);
  } else {
    this.pageEl.style.color = '';
  }
};

TypstWYSIWYGEditor.prototype.injectRealTypstPageBreakMarkers = function() {
  this._injectPageBreakMarkersOnly();
  this.layoutFootnoteAreas();
  this._fitPageHeights();
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
};

// Give every page its real height: each page-break divider is pushed down so
// the page above it ends exactly one page body below where it started, and
// the last page is padded out to a full page too.
TypstWYSIWYGEditor.prototype._fitPageHeights = function() {
  var root = this.contentEl;
  if (!root) return;
  var divs = root.querySelectorAll('.auto-page-break-divider, .page-break-divider');
  for (var r0 = 0; r0 < divs.length; r0++) divs[r0].style.marginTop = '';
  root.style.paddingBottom = '';
  if (this.viewMode !== 'wysiwyg' || !divs.length) return;
  var cfg = EditorConfig.page;
  var bodyH = cfg.heightPx - cfg.paddingV - (cfg.paddingBottom != null ? cfg.paddingBottom : cfg.paddingV);
  if (!(bodyH > 0)) return;
  var rootRect = root.getBoundingClientRect();
  var k = root.offsetHeight ? rootRect.height / root.offsetHeight : 1;
  if (!(k > 0)) k = 1;
  var startY = 0;
  for (var i = 0; i < divs.length; i++) {
    var d = divs[i];
    var cs = getComputedStyle(d);
    var mt = parseFloat(cs.marginTop) || 0;
    var mb = parseFloat(cs.marginBottom) || 0;
    var top = (d.getBoundingClientRect().top - rootRect.top) / k;
    var used = top - mt - startY;
    if (used < bodyH) {
      // Fill above the footnotes, so they sit at the foot of their page.
      var notes = (d.closest('.vline') || d).previousElementSibling;
      if (notes && notes.classList.contains('typ-footnote-area')) {
        notes.style.marginTop = (parseFloat(getComputedStyle(notes).marginTop) + bodyH - used) + 'px';
      } else {
        d.style.marginTop = (mt + bodyH - used) + 'px';
      }
    }
    startY = (d.getBoundingClientRect().bottom - rootRect.top) / k + mb;
  }
  var endY = root.getBoundingClientRect().height / k;
  var lastUsed = endY - startY;
  if (lastUsed < bodyH) root.style.paddingBottom = (bodyH - lastUsed) + 'px';
};

// Footnotes render as superscript numbers inline; their text is collected
// into a footnote area placed at the bottom of the page each reference falls
// on (before the next page break, or at the end of the document).
TypstWYSIWYGEditor.prototype.layoutFootnoteAreas = function() {
  var root = this.contentEl;
  if (!root || this.viewMode !== 'wysiwyg') return;
  var old = root.querySelectorAll('.typ-footnote-area');
  for (var o = 0; o < old.length; o++) old[o].parentNode.removeChild(old[o]);
  var nodes = root.querySelectorAll('.typ-fn-ref, .auto-page-break-divider, .page-break-divider');
  var pending = [];
  var flush = function(beforeEl) {
    if (!pending.length) return;
    var area = document.createElement('div');
    area.className = 'typ-footnote-area';
    area.setAttribute('contenteditable', 'false');
    var html = '';
    for (var p = 0; p < pending.length; p++) {
      html += '<div class="typ-footnote-item" data-fn-focus="' + escapeHtml(pending[p].focus) + '" title="Click to edit footnote"><sup>' + escapeHtml(pending[p].num) + '</sup> ' + pending[p].body + '</div>';
    }
    area.innerHTML = html;
    if (beforeEl) {
      // Place the area above the divider's line so it sits at the page bottom.
      var host = beforeEl.closest('.vline') || beforeEl;
      if (beforeEl.classList.contains('auto-page-break-divider')) host = beforeEl;
      host.parentNode.insertBefore(area, host);
    } else {
      root.appendChild(area);
    }
    pending = [];
  };
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (el.classList.contains('typ-fn-ref')) {
      pending.push({ num: el.getAttribute('data-fn-num') || '', body: el.getAttribute('data-fn-body') || '', focus: el.getAttribute('data-fn-focus') || '' });
    } else {
      flush(el);
    }
  }
  flush(null);
};

TypstWYSIWYGEditor.prototype._injectPageBreakMarkersOnly = function() {
  var oldMarkers = this.contentEl.querySelectorAll('.auto-page-break-divider');
  var naturalBreaks = TypstWasmBridge.naturalPageBreakOffsets || [];
  if (TypstWasmBridge.pageCount <= 1 || naturalBreaks.length === 0) {
    for (var m0 = 0; m0 < oldMarkers.length; m0++) {
      if (oldMarkers[m0].parentNode) oldMarkers[m0].parentNode.removeChild(oldMarkers[m0]);
    }
    return;
  }

  if (oldMarkers.length === naturalBreaks.length) {
    var allMatch = true;
    for (var chk = 0; chk < naturalBreaks.length; chk++) {
      if (
        oldMarkers[chk].getAttribute('data-pb-offset') !== String(naturalBreaks[chk]) ||
        oldMarkers[chk].getAttribute('data-auto-page') !== String(chk + 2)
      ) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return;
  }

  for (var m = 0; m < oldMarkers.length; m++) {
    if (oldMarkers[m].parentNode) oldMarkers[m].parentNode.removeChild(oldMarkers[m]);
  }

  // Pages are hard breaks: a break may split the plain lines of a paragraph,
  // but a break that falls inside a table, code box or other nested block
  // moves that whole block to the next page instead of cutting through it.
  var contentRoot = this.contentEl;
  var atomicHost = function(vl) {
    var blk = vl.closest ? vl.closest('.wysiwyg-block') : null;
    if (blk && vl.parentNode !== blk && blk.parentNode === contentRoot) return blk;
    return null;
  };

  var pageNum = 2;
  for (var b = 0; b < naturalBreaks.length; b++) {
    var breakOffset = naturalBreaks[b];
    var marker = document.createElement('div');
    marker.className = 'auto-page-break-divider';
    marker.setAttribute('data-auto-page', String(pageNum));
    marker.setAttribute('data-pb-offset', String(breakOffset));
    marker.innerHTML = '<span>Page ' + pageNum + '</span>';

    var vlines = this.contentEl.querySelectorAll('.vline[data-line-start]');
    var inserted = false;

    for (var i = 0; i < vlines.length; i++) {
      var vl = vlines[i];
      if (vl.closest && vl.closest('.cm-editor')) continue;
      var lStart = parseInt(vl.getAttribute('data-line-start'), 10);
      var lEnd = parseInt(vl.getAttribute('data-line-end'), 10);
      if (isNaN(lStart) || isNaN(lEnd)) continue;

      var atomBlk = (breakOffset >= lStart && breakOffset <= lEnd) ? atomicHost(vl) : null;
      if (atomBlk) {
        contentRoot.insertBefore(marker, atomBlk);
        inserted = true;
        break;
      }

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
  var codeToCompile = isBlockMath ? ('$\n' + String(mathInner || '').trim() + '\n$') : fullDollarCode;
  var fallback = '<span style="font-family:var(--font-math);font-style:italic;">' + escapeHtml(String(mathInner || '').trim() || '∅') + '</span>';
  return this.renderTypstSnippetHtml(codeToCompile, kind, slotKey, null, fallback, blockStartOffset);
};

TypstWYSIWYGEditor.prototype.nextSlotKey = function(prefix) {
  if (!this._slotCounters) this._slotCounters = {};
  var idx = this._slotCounters[prefix] || 0;
  this._slotCounters[prefix] = idx + 1;
  return prefix + '#' + idx;
};

TypstWYSIWYGEditor.prototype.getRegionError = function(start, end) {
  var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
  var diags = TypstWasmBridge.getAllDiagnostics();
  for (var i = 0; i < diags.length; i++) {
    var d = diags[i];
    if (!d || d.severity !== 'error') continue;
    if (d.file && d.file !== activeFile) continue;
    var off = typeof d.offset === 'number' ? d.offset : 0;
    var endOff = typeof d.endOffset === 'number' && d.endOffset >= off ? d.endOffset : off;
    if (endOff >= start && off <= end) return d;
  }
  return null;
};

TypstWYSIWYGEditor.prototype.isErrorParagraphRegion = function(n) {
  if (!n || n.type !== 'paragraph') return null;
  var err = this.getRegionError(n.start, n.end);
  if (!err) return null;
  var raw = this.rawSource.slice(n.start, n.end);
  var trimmed = raw.trim();
  var looksLikeBrokenCode = (
    /^\s*[a-zA-Z_][a-zA-Z0-9_.-]*\s*\(/.test(trimmed) ||
    /^\s*[)\]}]/.test(trimmed) ||
    /\)\s*<[a-zA-Z_][a-zA-Z0-9_.:-]*>\s*$/.test(trimmed) ||
    /^[a-zA-Z_][a-zA-Z0-9_-]*:\s*[\[$"(0-9]/.test(trimmed) ||
    /unclosed|missing closing|unexpected end|expected\s+/i.test(err.message || '')
  );
  if (looksLikeBrokenCode) return err;
  var dp = 0, db = 0, dc = 0, q = false;
  for (var i = 0; i < raw.length; i++) {
    var ch = raw[i];
    if (q) { if (ch === '\\') { i++; continue; } if (ch === '"') q = false; }
    else if (ch === '"') q = true;
    else if (ch === '(') dp++;
    else if (ch === ')') dp--;
    else if (ch === '[') db++;
    else if (ch === ']') db--;
    else if (ch === '{') dc++;
    else if (ch === '}') dc--;
  }
  if (dp !== 0 || db !== 0 || dc !== 0 || q) return err;
  return null;
};

// A snippet only sees its own code, so `#outline()` alone would list nothing.
// Append the document's headings, hidden and out of flow, each preceded by a
// page-counter update to the page it really lands on, so the table of
// contents shows the real entries and page numbers.
TypstWYSIWYGEditor.prototype.outlineHeadingsSuffix = function() {
  var src = this.rawSource || '';
  var breaks = TypstWasmBridge.naturalPageBreakOffsets || [];
  var lines = src.split('\n');
  var out = [];
  var off = 0, fence = false, bi = 0, lastPage = 1;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (/^\s*```/.test(line)) {
      fence = !fence;
    } else if (!fence) {
      var m = /^[ \t]*(=+)[ \t]+(.*\S)/.exec(line);
      if (m) {
        while (bi < breaks.length && breaks[bi] <= off) bi++;
        var page = bi + 1;
        if (page !== lastPage) {
          out.push('#counter(page).update(' + page + ')');
          lastPage = page;
        }
        var body = m[2].replace(/\s*<[\w:.-]+>\s*$/, '');
        out.push('#heading(level: ' + m[1].length + ')[' + body + ']');
      }
    }
    off += line.length + 1;
  }
  return out.length ? '\n#place(hide[\n' + out.join('\n') + '\n])' : '';
};

TypstWYSIWYGEditor.prototype.renderTypstBlockSvgState = function(rawBlockCode, fnName, slotKey, blockStartOffset) {
  if (fnName === 'outline') rawBlockCode = String(rawBlockCode || '#outline()') + this.outlineHeadingsSuffix();
  var previewLine = String(rawBlockCode || ('#' + (fnName || 'block'))).split('\n')[0].trim();
  if (previewLine.length > 48) previewLine = previewLine.slice(0, 47) + '…';
  var fallback = '<span class="code-chip">' + escapeHtml(previewLine || ('#' + (fnName || 'block'))) + '</span>';
  return this.renderTypstSnippetHtml(rawBlockCode, 'block-typst', slotKey || ('block:' + (fnName || '')), fnName, fallback, blockStartOffset);
};
TypstWYSIWYGEditor.prototype.renderTypstBlockSvgHtml = function(rawBlockCode, fnName, slotKey, blockStartOffset) {
  return this.renderTypstBlockSvgState(rawBlockCode, fnName, slotKey, blockStartOffset).html;
};
TypstWYSIWYGEditor.prototype.renderTypstInlineSvgHtml = function(code, slotKey, blockStartOffset) {
  var fallback = '<span class="code-chip">' + escapeHtml(code) + '</span>';
  return this.renderTypstSnippetHtml(code, 'inline-typst', slotKey, null, fallback, blockStartOffset);
};


TypstWYSIWYGEditor.prototype.renderCodeEditorBox = function(startOffset, endOffset, badgeIcon, focused, scope, isError, errObj) {
  var errCls = isError ? ' err-code-box' : '';
  var errBadgeHtml = isError ? this.formatErrorBadgeHtml(errObj || { message: 'Syntax or compile error', offset: startOffset }) : '';
  if (focused) {
    return (
      '<div class="code-group-box focused' + errCls + '">' +
        '<span class="code-group-icon" aria-hidden="true">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>' +
        errBadgeHtml +
        '<div class="cm-inline-host" data-cm-start="' + startOffset + '" data-cm-end="' + endOffset + '"></div>' +
      '</div>'
    );
  }
  var rawSlice = this.rawSource.slice(startOffset, endOffset);
  var lines = rawSlice.split('\n');
  var runOff = startOffset;
  var out = '<div class="code-group-box' + errCls + '">';
  out += '<span class="code-group-icon" aria-hidden="true">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>' + errBadgeHtml;
  // Long unfocused code collapses to its first lines; clicking (or moving the
  // caret into) the "more lines" row focuses the block and expands it.
  var COLLAPSE_AFTER = 10;
  var SHOW_LINES = 6;
  var visibleCount = lines.length > COLLAPSE_AFTER ? SHOW_LINES : lines.length;
  for (var i = 0; i < visibleCount; i++) {
    var lStr = lines[i];
    var lStart = runOff;
    var lEnd = lStart + lStr.length;
    out +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        TypstSyntaxHighlighter.renderSyntaxSpan(lStr, lStart, 'chip-inner', scope) +
      '</div>';
    runOff = lEnd + 1;
  }
  if (visibleCount < lines.length) {
    var hiddenCount = lines.length - visibleCount;
    var restStart = Math.min(runOff, endOffset);
    out +=
      '<div class="vline code-collapsed-more" data-line-start="' + restStart + '" data-line-end="' + endOffset + '">' +
        '<span class="code-collapsed-pill" data-seg-start="' + restStart + '" data-seg-end="' + endOffset + '" data-seg-kind="pill" data-focus-offset="' + restStart + '" title="Click to expand and edit">' +
          '\u22EF ' + hiddenCount + ' more line' + (hiddenCount === 1 ? '' : 's') +
        '</span>' +
      '</div>';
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
      var allComments = true;
      var firstCommentLine = '';
      for (var sIdx = 0; sIdx < n.items.length; sIdx++) {
        var itRaw = this.rawSource.slice(n.items[sIdx].callStart, n.items[sIdx].end).trim();
        if (itRaw.startsWith('//') || itRaw.startsWith('/*')) {
          var cFirst = itRaw.split('\n')[0].trim();
          if (!firstCommentLine) firstCommentLine = cFirst;
        } else {
          allComments = false;
          break;
        }
      }
      if (groupFocused) {
        html = this.renderCodeEditorBox(n.callStart, n.end, allComments ? '//' : '⟨/⟩', true, scope);
        cmConfig = { key: 'cg:' + n.callStart, start: n.callStart, end: n.end };
      } else if (allComments && firstCommentLine) {
        var previewSummary = firstCommentLine.length > 72 ? firstCommentLine.slice(0, 71) + '…' : firstCommentLine;
        html =
          '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<span class="code-chip comment-chip" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1) + '" title="Click to edit comment">' +
              '<span class="chip-fn-label">' + escapeHtml(previewSummary) + '</span>' +
            '</span>' +
          '</div>';
      } else {
        html = this.renderCodeEditorBox(n.callStart, n.end, '⟨/⟩', false, scope);
      }
    } else if (n.type === 'comment-line') {
      var dStart = n.callStart !== undefined ? n.callStart : n.start;
      var dRaw = this.rawSource.slice(dStart, n.end);
      var dFocused = this.isCodeBlockFocused(dStart, n.end);
      if (dRaw.indexOf('\n') !== -1) {
        if (dFocused) {
          html = this.renderCodeEditorBox(dStart, n.end, '//', true, scope);
          cmConfig = { key: 'dir:' + dStart, start: dStart, end: n.end };
        } else {
          var dFirstLine = dRaw.split('\n')[0].trim();
          var dLabel = (dFirstLine.length > 72 ? dFirstLine.slice(0, 71) + '…' : dFirstLine) + ' …';
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip comment-chip" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (dStart + 1) + '">' +
                '<span class="chip-fn-label">' + escapeHtml(dLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
      } else {
        var singleCommentText = dRaw.trim();
        if (dFocused) {
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="src-expanded typ-comment-line">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(dRaw, dStart, 'chip-inner', scope) +
              '</span>' +
            '</div>';
        } else {
          html =
            '<div class="vline typ-comment-line" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="t-run tok-comment" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="run">' +
                escapeHtml(singleCommentText.length > 96 ? singleCommentText.slice(0, 95) + '…' : singleCommentText) +
              '</span>' +
            '</div>';
        }
      }
    } else if (n.type === 'directive') {
      var dStart = n.callStart !== undefined ? n.callStart : n.start;
      var dFocused = this.isCodeBlockFocused(dStart, n.end);
      html = this.renderCodeEditorBox(dStart, n.end, '#', dFocused, scope);
      if (dFocused) {
        cmConfig = { key: 'dir:' + dStart, start: dStart, end: n.end };
      }
    } else if (n.type === 'typst-wasm-block') {
      var wbRaw = this.rawSource.slice(n.callStart, n.end);
      var wbSlotKey = this.nextSlotKey('block-typst:' + (n.fnName || 'block'));
      var wbState = n.healed
        ? { svg: null, error: this.getRegionError(n.callStart, n.end) || { message: 'Check for a missing closing bracket or parenthesis', offset: n.callStart }, html: '' }
        : n.awaitingBody
          ? { svg: null, error: null, html: '' }
          : n.incomplete
            ? { svg: null, error: this.getRegionError(n.callStart, n.end) || { message: 'Incomplete block', offset: n.callStart }, html: '' }
            : this.renderTypstBlockSvgState(wbRaw, n.fnName, wbSlotKey, n.callStart);
      var wbHasVisibleSvg = Boolean(wbState.svg && this.isVisibleSvg(wbState.svg));
      var wbSvgHtml = wbHasVisibleSvg ? wbState.html : '';
      var cmOnThisBlock = Boolean(this._activeInlineCm && this._activeInlineCm.start === n.callStart);
      var dismissedAtEnd = Boolean(
        this._dismissedBlockAt !== null &&
        this._dismissedBlockAt === n.end &&
        !cmOnThisBlock &&
        !this._pointerEditClick &&
        this.cursors.length === 1 &&
        this.cursors[0].anchor === this.cursors[0].head &&
        this.cursors[0].head === n.end
      );
      var wbFocused = !dismissedAtEnd && this.isRangeFocused(n.callStart, n.end, true);
      var wbHasRenderError = Boolean(n.healed || (!n.awaitingBody && n.incomplete) || (wbState.error && !wbHasVisibleSvg));
      var wbIncludeData = n.includePath
        ? ' data-include-file="' + escapeHtml(n.includePath) + '" aria-label="Open included file: ' + escapeHtml(n.includePath) + '" title="Open included file: ' + escapeHtml(n.includePath) + '"'
        : '';
      if (wbFocused) {
        var wbPreviewOpen = n.includePath
          ? '<button type="button" class="typ-wasm-live-preview typ-include-result"' + wbIncludeData
          : '<div class="typ-wasm-live-preview"';
        var wbPreviewClose = n.includePath ? '</button>' : '</div>';
        html =
          '<div class="typ-wasm-block-editor">' +
            (wbSvgHtml ? (wbPreviewOpen + ' data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + wbSvgHtml + wbPreviewClose) : '') +
            this.renderCodeEditorBox(n.callStart, n.end, '#', true, scope, wbHasRenderError, wbState.error) +
          '</div>';
        cmConfig = {
          key: 'wb:' + n.callStart,
          start: n.callStart,
          end: n.end,
          previewHtml: wbSvgHtml || undefined,
          includePath: n.includePath,
          isError: wbHasRenderError,
          errorObj: wbState.error,
        };
      } else if (wbHasVisibleSvg) {
        html =
          '<div class="vline typ-wasm-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-wasm-block-render" title="Click to edit #' + escapeHtml(n.fnName) + '" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1 + n.fnName.length) + '">' +
              wbSvgHtml +
            '</div>' +
          '</div>';
      } else {
        html = this.renderCodeEditorBox(n.callStart, n.end, '#', false, scope, wbHasRenderError, wbState.error);
      }
    } else if (n.type === 'codeblock') {
      var cbFocused = this.isCodeBlockFocused(n.start, n.end);
      var cbRaw = this.rawSource.slice(n.start, n.end);
      if (cbFocused) {
        html = this.renderCodeEditorBox(n.start, n.end, '```', true, scope);
        cmConfig = { key: 'cb:' + n.start, start: n.start, end: n.end };
      } else {
        var cbSvg = this.renderTypstBlockSvgHtml(cbRaw, 'raw', this.nextSlotKey('codeblock'), n.start);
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
      var bmSlotKey = this.nextSlotKey('block-math');
      var renderedBlockSvg = this.renderMathSnippetState(fullBlockMathRaw, n.mathSrc, scope, true, bmSlotKey, n.callStart).html;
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
      var parErr = this.isErrorParagraphRegion(n);
      if (parErr) {
        var errFocused = false;
        var cmOnErr = this._activeInlineCm && this._activeInlineCm.start === n.start;
        for (var ec = 0; ec < this.cursors.length; ec++) {
          var eCur = this.cursors[ec];
          var eMin = Math.min(eCur.anchor, eCur.head);
          var eMax = Math.max(eCur.anchor, eCur.head);
          var inErr = eCur.anchor === eCur.head
            ? (eCur.head >= n.start && eCur.head <= n.end)
            : (eMin >= n.start && eMax <= n.end);
          if ((cmOnErr && inErr) || (this._pointerEditClick && inErr)) {
            errFocused = true;
            break;
          }
        }
        if (errFocused) {
          html = this.renderCodeEditorBox(n.start, n.end, '!', true, scope, true, parErr);
          cmConfig = { key: 'err:' + n.start, start: n.start, end: n.end };
        } else {
          html = this.renderCodeEditorBox(n.start, n.end, '!', false, scope, true, parErr);
        }
      } else {
        this._nestedCmConfig = null;
        var singleRes = this.renderBlockNodes([n], scope, null, enumCounter);
        html = singleRes.html;
        enumCounter = singleRes.enumCounter;
        if (!cmConfig && this._nestedCmConfig) {
          cmConfig = this._nestedCmConfig;
        }
        this._nestedCmConfig = null;
      }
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

TypstWYSIWYGEditor.prototype.buildBoxCssFromArgs = function(fnName, args, isInline) {
  var css = [];
  if (args && args.fill && args.fill.css && args.fill.raw !== 'none') {
    css.push('background:' + args.fill.css);
  }
  if (args && args.stroke) {
    if (args.stroke.raw === 'none') css.push('border:none');
    else {
      var st = args.stroke.type === 'stroke' ? args.stroke.css : ('1pt solid ' + (args.stroke.css || '#1e293b'));
      css.push('border:' + st);
    }
  } else if (fnName === 'rect' || fnName === 'circle' || fnName === 'ellipse' || fnName === 'square') {
    css.push('border:0.85pt solid #1e293b');
  }
  if (fnName === 'circle' || fnName === 'ellipse') {
    css.push('border-radius:999px');
  } else if (args && args.radius && args.radius.css) {
    css.push('border-radius:' + args.radius.css);
  } else if (!isInline && (fnName === 'rect' || fnName === 'block' || fnName === 'showybox')) {
    css.push('border-radius:3pt');
  }
  if (args && args.inset && args.inset.css) {
    css.push('padding:' + args.inset.css);
  } else if (fnName === 'rect' || fnName === 'circle' || fnName === 'ellipse' || fnName === 'square') {
    css.push('padding:' + (isInline ? '1px 5px' : '8pt 10pt'));
  } else if (fnName === 'pad') {
    if (args.rest && args.rest.css) css.push('padding:' + args.rest.css);
    if (args.x && args.x.css) { css.push('padding-left:' + args.x.css); css.push('padding-right:' + args.x.css); }
    if (args.y && args.y.css) { css.push('padding-top:' + args.y.css); css.push('padding-bottom:' + args.y.css); }
    if (args.left && args.left.css) css.push('padding-left:' + args.left.css);
    if (args.right && args.right.css) css.push('padding-right:' + args.right.css);
    if (args.top && args.top.css) css.push('padding-top:' + args.top.css);
    if (args.bottom && args.bottom.css) css.push('padding-bottom:' + args.bottom.css);
  }
  if (args && args.width && args.width.css) {
    css.push('width:' + args.width.css);
  }
  if (args && args.height && args.height.css) {
    css.push('min-height:' + args.height.css);
  }
  return css;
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
      if (nested[0]) {
        out += nested[0].html;
        if (nested[0].cmConfig && !this._nestedCmConfig) {
          this._nestedCmConfig = nested[0].cmConfig;
        }
      }
      continue;
    }

    if (n.type === 'func-quoted-block') {
      var fqOwnerId = 'own-b' + n.callStart;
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
            : '<span class="code-chip vspace-drag-handle hover-only-chip" ' +
                'data-seg-start="' + n.callStart + '" ' +
                'data-seg-end="' + n.end + '" ' +
                'data-seg-kind="pill" ' +
                'data-focus-offset="' + (n.callStart + 3) + '" ' +
                'data-unit-start="' + n.argsStart + '" ' +
                'data-unit-end="' + n.argsEnd + '" ' +
                'data-unit-val="' + numVal + '" ' +
                'data-unit-suffix="' + escapeHtml(unitSuf) + '" ' +
                'title="Drag to adjust #v(' + escapeHtml(n.amount) + ')">' +
                '<span class="chip-fn-label">#v(' + escapeHtml(n.amount) + ')</span>' +
              '</span>') +
        '</div>';
      continue;
    }

    if (n.type === 'line-el') {
      var lFocused = this.isRangeFocused(n.callStart, n.end, true);
      out +=
        '<div class="vline typ-line-el-wrap" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          (lFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(n.callStart, n.end), n.callStart, 'chip-inner', scope) + '</span> '
            : '') +
          '<span class="typ-line-el" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + Math.min(n.end, n.callStart + 5) + '" style="width:' + escapeHtml(n.lengthCss) + ';border-bottom:' + escapeHtml(n.strokeCss) + ';"></span>' +
        '</div>';
      continue;
    }

    if (n.type === 'pagebreak') {
      var pbFocused = this.isRangeFocused(n.callStart, n.end, true);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          (pbFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(n.callStart, n.end), n.callStart, 'chip-inner', scope) + '</span>'
            : '<div class="page-break-divider" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1) + '">Page Break</div>') +
        '</div>';
      continue;
    }

    if (n.type === 'image-block') {
      var imgFocused = this.isRangeFocused(n.callStart, n.end, true);
      var vfsImg = TypstVFS.getFile(n.path, TypstVFS.activeFile);
      var imgPreviewHtml = '';
      if (vfsImg && vfsImg.content) {
        imgPreviewHtml =
          '<div class="typ-image-container">' +
            '<img class="typ-image-render" src="' + vfsImg.content + '" alt="' + escapeHtml(n.path) + '" style="width:' + escapeHtml(n.widthCss) + ';" />' +
          '</div>';
      } else {
        var wasmImgSvg = TypstWasmBridge.getSnippetSvg(n.raw, this.rawSource, 'block-typst', this.nextSlotKey('img'), 'image', n.callStart);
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
        '<div class="vline typ-image-wrap" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          (imgFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(n.callStart, n.end), n.callStart, 'chip-inner', scope) + '</span>'
            : '<span class="typ-container-hover-badge" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 6) + '">#image</span>') +
          imgPreviewHtml +
        '</div>';
      continue;
    }

    if (n.type === 'table-block') {
      var tblIdx = this.tableRegistry.length;
      this.tableRegistry.push(n);
      var tblOwnerId = 'own-b' + n.callStart;
      var tblClosePos = n.end - 1;
      var tblHeaderFocused = this.isHeaderFocused(n.callStart, Math.max(n.callStart, n.headerEnd - 1)) || this.isHeaderFocused(tblClosePos, n.end);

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
      var tdStyleAttr = cellTdStyle.length ? ' style="' + escapeHtml(themeCssColors(cellTdStyle.join(';'))) + '"' : '';

      out +=
        '<div class="typ-table-wrap owner-scope" data-owner-id="' + tblOwnerId + '" data-table-idx="' + tblIdx + '">' +
          '<button type="button" class="table-corner-btn" data-table-corner="' + tblIdx + '" title="Table Options">⊞</button>' +
          (tblHeaderFocused
            ? '<div class="typ-container-bar vline is-expanded" data-line-start="' + n.callStart + '" data-line-end="' + n.headerEnd + '">' +
                '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(n.callStart, n.headerEnd), n.callStart, 'chip-inner', scope) + '</span>' +
              '</div>'
            : '<span class="typ-container-hover-badge typ-table-hover-chip" data-seg-start="' + n.callStart + '" data-seg-end="' + n.headerEnd + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 7) + '">#table</span>') +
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

      out +=
          '</tbody></table>' +
          (tblHeaderFocused
            ? '<div class="typ-container-bar vline is-expanded" data-line-start="' + tblClosePos + '" data-line-end="' + n.end + '">' +
                '<span class="subtle-bracket" data-seg-start="' + tblClosePos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">)</span>' +
              '</div>'
            : '') +
        '</div>';
      continue;
    }

    if (n.type === 'heading') {
      var hMarkerRaw = this.rawSource.slice(n.markerStart, n.markerEnd);
      var hChip =
        '<span class="typ-heading-marker" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="chip-inner">' +
          escapeHtml(hMarkerRaw) +
        '</span>';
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
    var showCellBrackets = this.isRangeFocused(cell.openBracket, cell.openBracket, true) || this.isRangeFocused(cell.bodyEnd, cell.closeBracket, true);
    var openBrk = (i === 0 && showCellBrackets)
      ? '<span class="subtle-bracket" data-seg-start="' + cell.openBracket + '" data-seg-end="' + cell.bodyStart + '" data-seg-kind="bracket-open">[</span>'
      : '';
    var closeBrk = (i === subLines.length - 1 && showCellBrackets)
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

    if (tok.type === 'label') {
      out +=
        '<span class="typ-label-chip" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="chip-inner">' +
          escapeHtml(tok.raw) +
        '</span>';
      continue;
    }

    if (tok.type === 'cite') {
      out += this.renderCiteToken(tok, scope);
      continue;
    }

    if (tok.type === 'soft-nl') {
      out +=
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="softbreak"> </span>';
      continue;
    }

    if (tok.type === 'hard-nl') {
      out +=
        '<span class="t-hardbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="softbreak"> </span><br/>';
      continue;
    }

    if (tok.type === 'inline-comment') {
      out +=
        '<span class="typ-comment-inline">' +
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
      var vFocused = this.isInlinePillFocused(tok.start, tok.end);
      var vRaw = this.rawSource.slice(tok.start, tok.end);
      var isRichVar = tok.valType === 'raw' || tok.valType === 'stroke' || tok.valType === 'color' || /[\$\[\]#]/.test(tok.displayValue || '');
      if (isRichVar) {
        var vrSlotKey = this.nextSlotKey('var-ref:' + tok.varName);
        var vrSvg = this.renderTypstInlineSvgHtml('#' + tok.varName, vrSlotKey, tok.start).html;
        if (vFocused) {
          out +=
            '<span class="math-wrapper">' +
              '<span class="math-live-tooltip">' + vrSvg + '</span>' +
              '<span class="src-expanded">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, tok.start, 'chip-inner', scope) +
              '</span>' +
            '</span>';
        } else {
          out +=
            '<span class="typ-math-rendered" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="' + escapeHtml(vRaw) + ' = ' + escapeHtml(tok.displayValue) + '">' +
              vrSvg +
            '</span>';
        }
      } else if (vFocused) {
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
      var isSlotKey = this.nextSlotKey('inline-script');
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
      var cfSlotKey = this.nextSlotKey('custom-fn:' + tok.fnName);
      var cfState = this.renderTypstInlineSvgHtml(cfRaw, cfSlotKey, tok.start);
      var cfSvg = cfState.html;
      var cfHasSvg = Boolean(cfState.svg && cfState.svg.indexOf('<svg') !== -1);
      if (cfActive) {
        out +=
          '<span class="math-wrapper">' +
            (cfHasSvg ? '<span class="math-live-tooltip">' + cfSvg + '</span>' : '') +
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
      var ifOwnerId = 'own-i' + tok.start;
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
        if (tok.args.font && tok.args.font.value) {
          var fName = String(tok.args.font.value).replace(/^["']|["']$/g, '').trim();
          if (fName) cssList.push('font-family:"' + fName + '", var(--font-serif)');
        }
        if (tok.args.tracking && tok.args.tracking.css) cssList.push('letter-spacing:' + tok.args.tracking.css);
        for (var p = 0; p < tok.args._pos.length; p++) {
          if (tok.args._pos[p].type === 'length') cssList.push('font-size:' + tok.args._pos[p].css);
          else if (tok.args._pos[p].type === 'color') cssList.push('color:' + tok.args._pos[p].css);
        }
      } else if (tok.fnName === 'underline' || tok.fnName === 'overline') {
        cssList.push('text-decoration:' + (tok.fnName === 'overline' ? 'overline' : 'underline'));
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
      } else if (tok.fnName === 'strong') {
        cssList.push('font-weight:700');
      } else if (tok.fnName === 'emph') {
        cssList.push('font-style:italic');
      } else if (tok.fnName === 'quote') {
        bodyClass = 'typ-inline-quote';
      } else if (tok.fnName === 'footnote') {
        bodyClass = 'typ-inline-footnote';
      } else if (tok.fnName === 'rect' || tok.fnName === 'box' || tok.fnName === 'block' || tok.fnName === 'circle' || tok.fnName === 'ellipse' || tok.fnName === 'square' || tok.fnName === 'pad') {
        bodyClass = 'typ-inline-rect';
        cssList = cssList.concat(this.buildBoxCssFromArgs(tok.fnName, tok.args, true));
        if (tok.fnName === 'circle' || tok.fnName === 'ellipse' || tok.fnName === 'square') {
          cssList.push('display:inline-flex;align-items:center;justify-content:center');
        }
      } else if (tok.fnName === 'align') {
        var inAlignPos = (tok.args._pos[0] && tok.args._pos[0].raw) ? tok.args._pos[0].raw : 'center';
        cssList.push('display:inline-block;width:100%');
        if (inAlignPos.indexOf('center') !== -1) cssList.push('text-align:center');
        else if (inAlignPos.indexOf('right') !== -1 || inAlignPos.indexOf('end') !== -1) cssList.push('text-align:right');
      } else if (tok.fnName === 'link') {
        bodyClass = 'typst-link';
      } else if (tok.fnName === 'h') {
        var hWidth = (tok.args._pos[0] && tok.args._pos[0].css) ? tok.args._pos[0].css : '8pt';
        var hFnFocused = this.isRangeFocused(tok.start, tok.end, true);
        out +=
          '<span class="owner-scope" data-owner-id="' + ifOwnerId + '">' +
            (hFnFocused
              ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(tok.start, tok.end), tok.start, 'chip-inner', scope) + '</span>'
              : '<span class="typ-h-space" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" style="display:inline-block;width:' + escapeHtml(hWidth) + ';" title="' + escapeHtml(this.rawSource.slice(tok.start, tok.end)) + '"></span>') +
          '</span>';
        continue;
      }

      var fnNumberHtml = '';
      if (tok.fnName === 'footnote') {
        this._footnoteSeq = (this._footnoteSeq || 0) + 1;
        // Strictly inside: a caret just before or after the call is outside it.
        var fnEditing = this.isRangeFocused(tok.start + 1, tok.end - 1, true);
        // Source offsets survive under data-fn-seg-* (ignored by caret
        // mapping) so a click in the footnote area lands at that character.
        var fnBodyHtml = this.renderInlineNodes(tok.children, scope)
          .replace(/\sdata-(?:seg-kind|focus-offset|owner-id|owner-chip|inner-start|inner-end)="[^"]*"/g, '')
          .replace(/\sdata-seg-(start|end)="/g, ' data-fn-seg-$1="');
        // The number stays in the text either way, and layoutFootnoteAreas
        // reads it to list the note at the foot of the page.
        var fnAttrs = ' data-fn-num="' + this._footnoteSeq + '" data-fn-body="' + escapeHtml(fnBodyHtml) + '" data-fn-focus="' + tok.bodyStart + '"';
        if (!fnEditing) {
          out +=
            '<sup class="typ-fn-ref"' + fnAttrs +
              ' data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + tok.bodyEnd + '"' +
              ' title="Footnote ' + this._footnoteSeq + ' (click to edit)">' + this._footnoteSeq + '</sup>';
          continue;
        }
        fnNumberHtml = '<sup class="typ-fn-ref is-editing"' + fnAttrs + '>' + this._footnoteSeq + '</sup>';
      }

      var openDelimPos = tok.bodyStart - 1;
      var closeDelimPos = tok.bodyEnd;
      var openDelimChar = this.rawSource[openDelimPos] || '[';
      var closeDelimText = this.rawSource.slice(closeDelimPos, tok.end) || ']';
      var inlineHeaderFocused = this.isHeaderFocused(tok.start, openDelimPos);

      var bodyHtml = this.renderInlineNodes(tok.children, scope);
      if (!bodyHtml) {
        bodyHtml = '<span class="t-run" data-seg-start="' + tok.bodyStart + '" data-seg-end="' + tok.bodyEnd + '" data-seg-kind="run"></span>';
      }

      out += fnNumberHtml;
      if (inlineHeaderFocused) {
        out +=
          '<span class="owner-scope' + extraClass + '" data-owner-id="' + ifOwnerId + '">' +
            '<span class="src-expanded" data-owner-chip="' + ifOwnerId + '">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(tok.start, openDelimPos), tok.start, 'chip-inner', scope) +
            '</span>' +
            '<span class="subtle-bracket" data-seg-start="' + openDelimPos + '" data-seg-end="' + tok.bodyStart + '" data-seg-kind="bracket-open">' + escapeHtml(openDelimChar) + '</span>' +
            (tok.fnName === 'comment' ? '<span style="user-select:none;opacity:0.65;">// </span>' : '') +
            '<span' + (bodyClass ? ' class="' + bodyClass + '"' : '') + ' style="' + escapeHtml(themeCssColors(cssList.join(';'))) + '">' + bodyHtml + '</span>' +
            '<span class="subtle-bracket" data-seg-start="' + closeDelimPos + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(closeDelimText) + '</span>' +
          '</span>';
      } else {
        out +=
          '<span class="owner-scope' + extraClass + '" data-owner-id="' + ifOwnerId + '">' +
            (tok.fnName === 'comment' ? '<span style="user-select:none;opacity:0.65;">// </span>' : '') +
            '<span' + (bodyClass ? ' class="' + bodyClass + '"' : '') + ' style="' + escapeHtml(themeCssColors(cssList.join(';'))) + '">' + bodyHtml + '</span>' +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'math') {
      var mActive = this.isInlinePillFocused(tok.start, tok.end);
      var rawMathFull = this.rawSource.slice(tok.start, tok.end);
      var mSlotKey = this.nextSlotKey('inline-math');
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
      var stOwnerId = 'own-s' + tok.start;
      var spanCls = tok.styleKind === 'bold' ? 't-bold' : (tok.styleKind === 'italic' ? 't-italic' : 't-code');
      var spanFocused = this.isRangeFocused(tok.start, tok.end, true);
      var innerSpanHtml = this.renderInlineNodes(tok.children, scope);
      if (!innerSpanHtml) {
        innerSpanHtml = '<span class="t-run" data-seg-start="' + tok.innerStart + '" data-seg-end="' + tok.innerEnd + '" data-seg-kind="run"></span>';
      }
      var openSpanHtml = spanFocused
        ? '<span class="subtle-bracket" data-seg-start="' + tok.start + '" data-seg-end="' + tok.innerStart + '" data-seg-kind="bracket-open">' + escapeHtml(tok.delim) + '</span>'
        : '';
      var closeSpanHtml = (spanFocused && !tok.healed)
        ? '<span class="subtle-bracket" data-seg-start="' + tok.innerEnd + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(tok.delim) + '</span>'
        : '';
      out +=
        '<span class="owner-scope ' + spanCls + '" data-owner-id="' + stOwnerId + '">' +
          openSpanHtml +
          innerSpanHtml +
          closeSpanHtml +
        '</span>';
    }
  }

  return out;
};

// Bibliography call + known keys for the active document, memoized per source.
// Citations render through Typst only when every cited key exists in a
// bibliography file, otherwise they stay as source chips (they may be
// references to labels, which an isolated snippet cannot resolve).
TypstWYSIWYGEditor.prototype.getBibliographyInfo = function() {
  if (this._bibInfoSource === this.rawSource && this._bibInfo !== undefined) return this._bibInfo;
  this._bibInfoSource = this.rawSource;
  this._bibInfo = null;
  var m = this.rawSource.match(/#bibliography\(/);
  if (!m) return null;
  var open = m.index + m[0].length - 1;
  var close = TypstBidirectionalTranspiler.findBalancedClose(this.rawSource, open, '(', ')');
  if (close === -1) return null;
  var args = this.rawSource.slice(open + 1, close);
  var keys = new Set();
  var pathRe = /"([^"]+\.(?:bib|ya?ml))"/gi;
  var pm;
  while ((pm = pathRe.exec(args))) {
    var entry = TypstVFS.getFile(pm[1], TypstVFS.activeFile);
    var text = entry && typeof entry.content === 'string' ? entry.content : '';
    var keyRe = /\.bib$/i.test(pm[1]) ? /@[A-Za-z]+\s*\{\s*([^,\s]+)\s*,/g : /^([A-Za-z0-9_][^:\s]*)\s*:/gm;
    var km;
    while ((km = keyRe.exec(text))) keys.add(km[1]);
  }
  this._bibInfo = { call: 'bibliography(' + args + ')', keys: keys };
  return this._bibInfo;
};

TypstWYSIWYGEditor.prototype.renderCiteToken = function(tok, scope) {
  var raw = this.rawSource.slice(tok.start, tok.end);
  var focused = this.isInlinePillFocused(tok.start, tok.end);
  var segAttrs = ' data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + Math.min(tok.end, tok.start + 1) + '"';
  var title = '';

  if (focused) {
    var parts = '';
    var cursor = tok.start;
    for (var i = 0; i < tok.items.length; i++) {
      var it = tok.items[i];
      if (it.start > cursor) {
        parts += '<span class="t-run" data-seg-start="' + cursor + '" data-seg-end="' + it.start + '" data-seg-kind="chip-inner">' + escapeHtml(this.rawSource.slice(cursor, it.start)) + '</span>';
      }
      parts += '<span class="tok-ref" data-seg-start="' + it.start + '" data-seg-end="' + it.keyEnd + '" data-seg-kind="chip-inner">' + escapeHtml(this.rawSource.slice(it.start, it.keyEnd)) + '</span>';
      if (it.suppStart !== -1) {
        parts +=
          '<span class="tok-sym" data-seg-start="' + it.keyEnd + '" data-seg-end="' + it.suppStart + '" data-seg-kind="chip-inner">[</span>' +
          '<span class="tok-cite-supp" data-seg-start="' + it.suppStart + '" data-seg-end="' + it.suppEnd + '" data-seg-kind="chip-inner">' + escapeHtml(this.rawSource.slice(it.suppStart, it.suppEnd)) + '</span>' +
          '<span class="tok-sym" data-seg-start="' + it.suppEnd + '" data-seg-end="' + it.end + '" data-seg-kind="chip-inner">]</span>';
      }
      cursor = it.end;
    }
    return '<span class="src-expanded typ-cite typ-cite-src">' + parts + '</span>';
  }

  var bib = this.getBibliographyInfo();
  var allKnown = Boolean(bib) && tok.items.every(function(it) { return bib.keys.has(it.key); });
  if (allKnown) {
    var state = this.renderTypstInlineSvgHtml(
      // `hide` keeps the bibliography's introspection metadata (so the cite
      // resolves) but drops its glyphs. Clipping alone still emitted the whole
      // bibliography into every citation SVG (~100 KB / ~700 nodes each).
      raw + '#box(width: 0pt, height: 0pt, clip: true, hide[#' + bib.call + '])',
      this.nextSlotKey('cite'),
      tok.start
    );
    if (state.svg && state.svg.indexOf('<svg') !== -1) {
      return '<span class="typ-math-rendered typ-cite typ-cite-rendered"' + segAttrs + title + '>' + state.html + '</span>';
    }
  }
  return '<span class="code-chip typ-cite typ-cite-chip"' + segAttrs + title + '>' + escapeHtml(raw) + '</span>';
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

TypstWYSIWYGEditor.prototype.hideLspHoverTooltip = function() {
  clearTimeout(this._lspHoverTimer);
  clearTimeout(this._lspHoverHideTimer);
  this._lspHoverOffset = null;
  var tip = document.getElementById('lspHoverTooltip');
  if (tip) tip.classList.remove('open');
};

TypstWYSIWYGEditor.prototype.resolveHoverOffsetFromEvent = function(e, chipTarget) {
  var segEl = e.target && e.target.closest ? e.target.closest('[data-seg-start]') : null;
  if (segEl && chipTarget.contains(segEl)) {
    var segStart = parseInt(segEl.getAttribute('data-seg-start'), 10);
    var segEnd = parseInt(segEl.getAttribute('data-seg-end'), 10);
    var kind = segEl.getAttribute('data-seg-kind') || '';
    if (kind === 'pill') {
      var focusOff = parseInt(segEl.getAttribute('data-focus-offset'), 10);
      if (!isNaN(focusOff)) return focusOff;
      return isNaN(segStart) ? null : Math.min(this.rawSource.length, segStart + 1);
    }
    if (!isNaN(segStart) && segEl.firstChild && segEl.firstChild.nodeType === 3) {
      var localChar = 0;
      try {
        if (document.caretPositionFromPoint) {
          var cp = document.caretPositionFromPoint(e.clientX, e.clientY);
          if (cp && cp.offsetNode === segEl.firstChild) localChar = cp.offset;
        } else if (document.caretRangeFromPoint) {
          var cr = document.caretRangeFromPoint(e.clientX, e.clientY);
          if (cr && cr.startContainer === segEl.firstChild) localChar = cr.startOffset;
        }
      } catch (_) {}
      var maxLen = segEl.firstChild.nodeValue ? segEl.firstChild.nodeValue.length : 0;
      localChar = Math.max(0, Math.min(maxLen, localChar));
      return Math.max(0, Math.min(this.rawSource.length, segStart + localChar));
    }
    if (!isNaN(segStart)) {
      return isNaN(segEnd) ? segStart : Math.min(segEnd, segStart + 1);
    }
  }
  var fallbackOff = parseInt(chipTarget.getAttribute('data-focus-offset') || chipTarget.getAttribute('data-seg-start') || '', 10);
  return isNaN(fallbackOff) ? null : Math.max(0, Math.min(this.rawSource.length, fallbackOff));
};

function referenceKeyAt(src, offset) {
  var start = Math.max(0, offset - 80);
  var before = src.slice(start, offset + 1);
  var at = before.lastIndexOf('@');
  if (at === -1) return null;
  var m = /^@([A-Za-z0-9_:.-]*[A-Za-z0-9_])/.exec(src.slice(start + at));
  if (!m) return null;
  var end = start + at + m[0].length;
  return offset <= end ? m[1] : null;
}

function referenceCardHtml(ref) {
  if (ref.kind === 'cite') {
    var meta = [ref.author, ref.year].filter(Boolean).join(' · ');
    return '<div class="ref-card">' +
      '<div class="ref-card-kind">Citation · ' + escapeHtml(ref.key) + '</div>' +
      (ref.title ? '<div class="ref-card-title">' + escapeHtml(ref.title) + '</div>' : '') +
      (meta ? '<div class="ref-card-meta">' + escapeHtml(meta) + '</div>' : '') +
      (ref.venue ? '<div class="ref-card-meta">' + escapeHtml(ref.venue) + '</div>' : '') +
      '<div class="ref-card-file">' + escapeHtml(ref.file) + '</div>' +
      '</div>';
  }
  return '<div class="ref-card">' +
    '<div class="ref-card-kind">Reference · ' + escapeHtml(ref.key) + '</div>' +
    '<div class="ref-card-title">' + escapeHtml(describeReference(ref)) + '</div>' +
    '<div class="ref-card-file">' + escapeHtml(ref.file) + '</div>' +
    '</div>';
}

TypstWYSIWYGEditor.prototype.showLspHoverAt = async function(offset, anchorRect) {
  var tip = document.getElementById('lspHoverTooltip');
  if (!tip) return;
  var seq = ++this._lspHoverSeq;
  var raw = this.rawSource;
  var file = TypstVFS.activeFile || EditorConfig.files.defaultMain;
  var scope = this.lastCompile ? this.lastCompile.scope : null;

  var hoverHtml = '';
  var lsp = getTinymistLsp();
  if (lsp && lsp.isReady()) {
    try {
      var uri = fileUriFor(file);
      await lsp.syncDocument(uri, raw);
      var hoverRes = await lsp.requestInternal('textDocument/hover', {
        textDocument: { uri: uri },
        position: offsetToPosition(raw, offset),
      });
      if (seq !== this._lspHoverSeq) return;
      if (hoverRes && hoverRes.contents) {
        var rawContents = hoverRes.contents;
        var md = '';
        if (typeof rawContents === 'string') md = rawContents;
        else if (typeof rawContents.value === 'string') md = rawContents.value;
        else if (Array.isArray(rawContents)) {
          md = rawContents.map(function(part) {
            return typeof part === 'string' ? part : (part && part.value ? part.value : '');
          }).filter(Boolean).join('\n\n');
        }
        if (md.trim()) {
          hoverHtml = renderTypstMarkdownHtml(md, scope);
        }
      }
    } catch (_) {}
  }

  if (seq !== this._lspHoverSeq) return;

  // Citations and references: show the bibliography entry or label target
  // from the project, even when Tinymist has nothing to say about the key.
  if (!hoverHtml) {
    var refKey = referenceKeyAt(raw, offset);
    var ref = refKey ? lookupReference(refKey, raw) : null;
    if (ref) hoverHtml = referenceCardHtml(ref);
  }

  // Hover shows documentation only. Completions belong to typing, not to
  // pointing at code, so they are never listed here.
  var compHtml = '';

  if (!hoverHtml && !compHtml) {
    tip.classList.remove('open');
    return;
  }

  tip.innerHTML = hoverHtml + (hoverHtml && compHtml ? '<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border-subtle);">' + compHtml + '</div>' : compHtml);
  tip.classList.add('open');

  var margin = 8;
  var tipRect = tip.getBoundingClientRect();
  var w = tipRect.width || 300;
  var h = tipRect.height || 140;
  var left = Math.max(margin, Math.min(window.innerWidth - w - margin, anchorRect.left));
  var topPos = (anchorRect.bottom + 6 + h <= window.innerHeight - margin)
    ? (anchorRect.bottom + 6)
    : Math.max(margin, anchorRect.top - 6 - h);
  tip.style.left = Math.round(left) + 'px';
  tip.style.top = Math.round(topPos) + 'px';
};

TypstWYSIWYGEditor.prototype.setupHoverDelegation = function() {
  var self = this;
  var errTip = document.getElementById('errHoverTooltip');
  var lspTip = document.getElementById('lspHoverTooltip');
  this._lspHoverSeq = 0;

  if (lspTip) {
    lspTip.addEventListener('mouseenter', function() {
      clearTimeout(self._lspHoverHideTimer);
    });
    lspTip.addEventListener('mouseleave', function() {
      self.hideLspHoverTooltip();
    });
  }

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') self.hideLspHoverTooltip();
  });

  this.contentEl.addEventListener('mouseover', function(e) {
    var errBadge = e.target.closest ? e.target.closest('.typ-render-err-badge') : null;
    if (errBadge && errTip) {
      self.hideLspHoverTooltip();
      var msg = errBadge.getAttribute('data-err-msg') || 'Render error';
      var hint = errBadge.getAttribute('data-err-hint') || '';
      var br = errBadge.getBoundingClientRect();
      errTip.innerHTML =
        '<div class="err-tip-title">Error</div>' +
        '<div class="err-tip-msg">' + escapeHtml(msg) + '</div>' +
        (hint ? '<div class="err-tip-hint">' + escapeHtml(hint) + '</div>' : '') +
        '<div class="err-tip-action">Click to jump to location</div>';
      errTip.style.left = Math.min(window.innerWidth - 340, Math.max(12, br.left - 12)) + 'px';
      errTip.style.top = Math.min(window.innerHeight - 130, br.bottom + 6) + 'px';
      errTip.classList.add('open');
    } else if (errTip) {
      errTip.classList.remove('open');
    }

    var chipHoverEl = (!errBadge && e.target.closest)
      ? e.target.closest('.src-expanded, .typ-cite')
      : null;
    if (chipHoverEl && !(e.target.closest && e.target.closest('.cm-editor'))) {
      clearTimeout(self._lspHoverHideTimer);
      var hoverOffset = self.resolveHoverOffsetFromEvent(e, chipHoverEl);
      if (hoverOffset !== null && hoverOffset !== self._lspHoverOffset) {
        self._lspHoverOffset = hoverOffset;
        var rectEl = (e.target.closest && e.target.closest('[data-seg-start]')) || chipHoverEl;
        var anchorRect = rectEl.getBoundingClientRect();
        clearTimeout(self._lspHoverTimer);
        self._lspHoverTimer = setTimeout(function() {
          self.showLspHoverAt(hoverOffset, anchorRect);
        }, 160);
      }
    } else if (lspTip && lspTip.classList.contains('open')) {
      clearTimeout(self._lspHoverTimer);
      clearTimeout(self._lspHoverHideTimer);
      self._lspHoverHideTimer = setTimeout(function() {
        self.hideLspHoverTooltip();
      }, 140);
    } else {
      clearTimeout(self._lspHoverTimer);
      self._lspHoverOffset = null;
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
    clearTimeout(self._lspHoverTimer);
    if (lspTip && lspTip.classList.contains('open')) {
      self._lspHoverHideTimer = setTimeout(function() {
        self.hideLspHoverTooltip();
      }, 160);
    }
    if (self.hoveredOwnerId) {
      self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = null;
    }
  });
};

export { TypstWYSIWYGEditor };

import { referenceAt, referenceCardHtml } from './references.js';
import { markerOf, sampleItem } from './checklist.js';
import { checkState, isBibliographyKey, noteCheckbox, outlineContext } from './doc-context.js';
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
import { clearBreaksIn, layoutParagraphs, newStamp, splitParagraphAt, touchBlock, unjustifyLine } from './paragraph-layout.js';
import { fitOpenCode, isPlacedHole, placeBlocks, preparePlaced, syncPlacedMode } from './placed-layout.js';
import { captionHtml, captionInEdit, placeCaption } from './figure-tools.js';
import { cutsOf, lineTextOf, wordsOf } from './inline-pieces.js';
import { typographic } from './typography.js';
import { createZip } from './zip.js';
import { noteEdit } from './history-store.js';
import { recallCursor, saveSession } from './session-store.js';
import { lightSvg } from './svg-light.js';
import { isDarkColor, themeCssColors, themeSvgColors } from './theme.js';
import { coveredBy, isTouch, mayFocusText } from './view-insets.js';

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
  var self = this;
  this.cursorEngine.getSource = function() { return self.rawSource; };

  this.lastCompile = null;
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._activeInlineCm = null;
  this._dismissedBlockAt = null;
  // Code that Enter was just pressed in, before it has an editor of its own.
  this._enteredCode = null;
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
  // Opening a file does not open its code for editing.
  this._dismissedBlockAt = head;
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

var svgVisibility = new Map();
TypstWYSIWYGEditor.prototype.isVisibleSvg = function(svgStr) {
  if (!svgStr) return false;
  var known = svgVisibility.get(svgStr);
  if (known === undefined) {
    if (svgVisibility.size > 500) svgVisibility.clear();
    svgVisibility.set(svgStr, (known = hasVisibleSvg(svgStr)));
  }
  return known;
};

function hasVisibleSvg(svgStr) {
  // Only the drawing's own size counts: text inside has zero-width spaces.
  var root = /<svg\b[^>]*>/.exec(svgStr);
  if (!root || /\b(?:width|height)="0(?:\.0+)?(?:pt|px)?"/.test(root[0])) return false;
  return /<(?:path|use|rect|circle|ellipse|polygon|polyline|line|text|image)\b/.test(svgStr);
}

TypstWYSIWYGEditor.prototype.isCodeBlockFocused = function(start, end) {
  if (
    this._dismissedBlockAt !== null &&
    this._dismissedBlockAt >= start && this._dismissedBlockAt <= end &&
    this.cursors.length === 1 &&
    this.cursors[0].anchor === this.cursors[0].head &&
    this.cursors[0].head === this._dismissedBlockAt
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
  if (TypstVFS.inBrowser && text === 'Folder connected') text = 'Saved in this browser';
  this._showingRelativeSave = String(text).startsWith('Last saved');
  status.textContent = text;
  status.dataset.state = state || 'saved';
  status.title = detail || text;
};

TypstWYSIWYGEditor.prototype.updateLastSavedStatus = function(location) {
  if (!this.lastSavedAt) return false;
  location = TypstVFS.readOnly || TypstVFS.inBrowser ? ' in this browser' : location || '';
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
  // Leaving the page saves at once, so this can wait for a quiet moment.
  this._sessionSaveTimer = setTimeout(function() {
    var save = function() {
      saveSession(self).catch(function(err) {
        console.warn('Could not persist the workspace session:', err);
      });
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(save, { timeout: 2000 });
    else save();
  }, 800);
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
    noteEdit(TypstVFS.activeFile, self.rawSource);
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

// `version` ({ source, suffix }) saves an earlier version instead.
TypstWYSIWYGEditor.prototype.saveDocumentZip = async function(version) {
  this.syncToVFS();
  var sourceName = TypstVFS.normalizePath((version && version.file) || TypstVFS.activeFile || EditorConfig.files.defaultMain);
  if (!/\.typ$/i.test(sourceName)) {
    this.setSaveStatus('Open a .typ file to save ZIP', 'error');
    showToast('Open a .typ file before saving a ZIP.');
    return;
  }
  var zipName = sourceName.replace(/\.typ$/i, '') + (version ? version.suffix : '') + '.zip';
  this.setSaveStatus('Saving ZIP…', 'saving');
  try {
    var entries = [{ name: sourceName, data: version ? version.source : this.rawSource }];
    if (TypstVFS.inBrowser && !version) {
      zipName = (TypstVFS.directoryName || 'project').replace(/[\\/:*?"<>|]+/g, '-') + '.zip';
      entries = Object.keys(TypstVFS.files).map(function(name) {
        return { name: name, data: TypstVFS.files[name].bytes || TypstVFS.files[name].content };
      });
    }
    var bytes = await createZip(entries);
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
  if (this._placed) {
    var geo = this._placed.geo;
    var toPx = function(pt) { return +(pt / EditorConfig.page.ptPerPx).toFixed(2); };
    Object.assign(EditorConfig.page, {
      widthPx: toPx(geo.width), heightPx: toPx(geo.height),
      paddingH: toPx(geo.left), paddingRight: toPx(geo.right), paddingV: toPx(geo.top), paddingBottom: toPx(geo.bottom),
    });
    this.applyPageDimensionsFromConfig();
    return;
  }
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

// Removing what has the focus closes the on-screen keyboard. The hidden field
// takes over before code that is being edited goes.
TypstWYSIWYGEditor.prototype.holdKeyboard = function() {
  if (!isTouch() || this.viewMode !== 'wysiwyg' || !this._activeInlineCm) return;
  if (this._activeInlineCm.hostEl.contains(document.activeElement)) this.hiddenInput.focus({ preventScroll: true });
};

TypstWYSIWYGEditor.prototype.destroyActiveInlineCm = function() {
  if (this._activeInlineCm) {
    this.holdKeyboard();
    try {
      this._activeInlineCm.instance.destroy();
    } catch (_) {}
    this._activeInlineCm = null;
  }
};

TypstWYSIWYGEditor.prototype.setViewMode = function(mode) {
  var nextMode = (mode === 'source' || mode === 'svg') ? mode : 'wysiwyg';
  if (this.viewMode === nextMode) return;
  var focusText = mayFocusText();
  // Switching back and forth without scrolling returns to the same place.
  var seen = this.captureScrollPlace();
  var place = this._scrollPlace && this._scrollPlace.seen === seen ? this._scrollPlace.offset : seen;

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
      if (focusText) this._sourceCm.focus();
    }
  }

  this.render(true);
  this.updateResponsiveScale();
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
  if (nextMode === 'wysiwyg' && this.hiddenInput && focusText) this.hiddenInput.focus({ preventScroll: true });
  if (nextMode === 'svg' && isTouch()) this.hiddenInput.blur();
  this.scheduleSessionSave();
  // Again after the browser has laid the new view out (CodeMirror measures
  // its lines in a frame of its own).
  var self = this;
  this.restoreScrollPlace(place);
  var passes = 3;
  var again = function() {
    if (self.viewMode !== nextMode) return;
    self.restoreScrollPlace(place);
    if (--passes > 0) requestAnimationFrame(again);
    else self._scrollPlace = { offset: place, seen: self.captureScrollPlace() };
  };
  requestAnimationFrame(again);
};

// The part of the workspace that no bar or panel covers, in client coordinates.
TypstWYSIWYGEditor.prototype.visibleRect = function() {
  var ws = this.workspaceEl;
  var rect = ws.getBoundingClientRect();
  var covered = coveredBy(ws);
  var view = {
    left: rect.left + covered.left,
    top: rect.top + covered.top,
    right: rect.left + ws.clientWidth - covered.right,
    bottom: rect.top + ws.clientHeight - covered.bottom,
  };
  view.width = Math.max(0, view.right - view.left);
  view.height = Math.max(0, view.bottom - view.top);
  return view;
};

// The source offset at the top edge of whichever view is showing; null at the
// very top of the document.
TypstWYSIWYGEditor.prototype.captureScrollPlace = function() {
  if (this.viewMode === 'source') return this._sourceCm ? this._sourceCm.getTopOffset() : null;
  if (!this.workspaceEl || this.workspaceEl.scrollTop < 4) return null;
  var top = this.visibleRect().top;
  if (this.viewMode === 'svg') {
    var cards = this.contentEl.querySelectorAll('.svg-page-card');
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].getBoundingClientRect();
      if (r.bottom <= top) continue;
      var y = Math.max(0, top - r.top) / r.height * TypstWasmBridge.pageHeightPt;
      var found = null;
      TypstWasmBridge.svgAnchorPoints.forEach(function(a) {
        if (a.p < i + 1 || (a.p === i + 1 && (a.y <= y || found === null))) found = a.o;
      });
      return found === null ? null : TypstWasmBridge.fromProbe(found, this.rawSource);
    }
    return null;
  }
  var lines = this.contentEl.querySelectorAll('.vline[data-line-start]');
  for (var j = 0; j < lines.length; j++) {
    var rect = lines[j].getBoundingClientRect();
    if (rect.height < 2 || rect.bottom <= top + 4) continue;
    var start = Number(lines[j].getAttribute('data-line-start'));
    var end = Number(lines[j].getAttribute('data-line-end'));
    return Math.round(start + (end - start) * Math.max(0, Math.min(1, (top - rect.top) / rect.height)));
  }
  return null;
};

TypstWYSIWYGEditor.prototype.restoreScrollPlace = function(offset) {
  if (this.viewMode === 'source') {
    if (this._sourceCm) this._sourceCm.scrollToOffset(offset || 0);
    return;
  }
  if (!this.workspaceEl) return;
  if (offset === null) { this.workspaceEl.scrollTop = 0; return; }
  var target = null;
  if (this.viewMode === 'svg') {
    var at = TypstWasmBridge.toProbe(offset, this.rawSource);
    var anchor = null;
    TypstWasmBridge.svgAnchorPoints.forEach(function(a) { if (a.o <= at) anchor = a; });
    var card = this.contentEl.querySelectorAll('.svg-page-card')[anchor ? anchor.p - 1 : 0];
    if (!card) return;
    var cr = card.getBoundingClientRect();
    target = cr.top + (anchor ? anchor.y / TypstWasmBridge.pageHeightPt * cr.height : 0);
  } else {
    var lines = this.contentEl.querySelectorAll('.vline[data-line-start]');
    for (var i = 0; i < lines.length; i++) {
      var start = Number(lines[i].getAttribute('data-line-start'));
      var end = Number(lines[i].getAttribute('data-line-end'));
      if (start > offset && target !== null) break;
      var r = lines[i].getBoundingClientRect();
      if (r.height < 2) continue;
      target = r.top + r.height * (end > start ? Math.max(0, Math.min(1, (offset - start) / (end - start))) : 0);
    }
    if (target === null) return;
  }
  this.workspaceEl.scrollTop += target - this.visibleRect().top;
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
    // Straight on into other code: its editor has the focus.
    if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
  };

  // To the source line above or below, at the same distance from the left.
  var exitToLine = function(dir) {
    var view = cmStateRef.instance.view;
    var coords = view.coordsAtPos(view.state.selection.main.head);
    var x = coords ? self.cursorEngine.clientToModel(coords.left, coords.top).x : 0;
    var target = self.offsetInLineBeside(cmStateRef.start, cmStateRef.end, dir, x);
    if (target === null) return;
    exitBlock(target);
    if (self.cursors[0] && !self._activeInlineCm) self.cursors[0].preferredX = x;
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
      // Setting the first selection of code that just opened moves nothing.
      if (self._activeInlineCm !== cmStateRef) return;
      self.scrollCursorIntoView();
      self.updateToolbarActiveStates();
      self.updateFooterStats();
      self.updateDebugInspector();
    },
    onExitUp: function() { exitToLine(-1); },
    onExitDown: function() { exitToLine(1); },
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
  'data-err-offset', 'data-cell-start', 'data-cell-end', 'data-fn-at', 'data-whole-start', 'data-whole-end',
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
    id = nextSvgId++;
    svgIdBySrc.set(src, id);
    svgSrcById.set(id, src);
  }
  return id;
}

function svgPlaceholder(src) {
  return '<svg data-svg-ph="' + svgIdFor(src) + '"></svg>';
}

// Only between renders: placeholders already written need their sources.
function trimSvgIds() {
  if (svgIdBySrc.size > 4000) { svgIdBySrc.clear(); svgSrcById.clear(); lightById.clear(); }
}

function extractSvgPlaceholders(html) {
  if (html.indexOf('<svg') === -1) return html;
  var out = '';
  var pos = 0;
  for (;;) {
    var s = html.indexOf('<svg', pos);
    if (s === -1) break;
    if (html.startsWith(' data-svg-ph=', s + 4)) {
      var phEnd = html.indexOf('</svg>', s) + 6;
      out += html.slice(pos, phEnd);
      pos = phEnd;
      continue;
    }
    var depth = 1;
    var j = s + 4;
    while (depth > 0) {
      var open = html.indexOf('<svg', j);
      var close = html.indexOf('</svg>', j);
      if (close === -1) break;
      if (open !== -1 && open < close) { depth++; j = open + 4; } else { depth--; j = close + 6; }
    }
    if (depth > 0) break; // malformed: leave the rest as-is
    out += html.slice(pos, s) + svgPlaceholder(html.slice(s, j));
    pos = j;
  }
  return out + html.slice(pos);
}

function svgPlaceholderId(node) {
  return node.nodeType === 1 && node.tagName === 'svg' ? Number(node.getAttribute('data-svg-ph')) || 0 : 0;
}

function parseSvg(src) {
  var tmp = document.createElement('div');
  tmp.innerHTML = src;
  return tmp.firstElementChild || document.createElementNS('http://www.w3.org/2000/svg', 'svg');
}

// What goes on the page is a light copy; `_fullSvg` makes the original, with
// every letter in it, for finding what was clicked.
var lightById = new Map();
function svgNodeFor(id) {
  var src = svgSrcById.get(id) || '';
  var light = lightById.get(id);
  if (!light) lightById.set(id, (light = lightSvg(parseSvg(src))));
  var el = light.cloneNode(true);
  el._svgId = id;
  el._fullSvg = function() { return parseSvg(src); };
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

// Fill `el` from placeholder HTML, unless it already shows just that.
function setHydratedHtml(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = extractSvgPlaceholders(html);
  hydrateSvgPlaceholders(el);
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
  o._html = null;
  o._fit = 0;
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

function isPageDecoration(node) {
  return node.nodeType === 1 && (node.classList.contains('auto-page-break-divider') || node.classList.contains('typ-footnote-area'));
}

// Brings the page in line with `blocks`, touching only the ones that changed.
// Page breaks and footnotes stay where they are; laying out the pages moves
// the ones that need it. Sets _layoutDirty when anything changed.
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
        setHydratedHtml(prevNode, cmConfig.previewHtml);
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
      if (mathPrevNode) setHydratedHtml(mathPrevNode, cmConfig.previewHtml);
    }
  };
  // Focus state must be captured before any innerHTML replacement silently blurs
  // a mounted inline CM.
  var activeCmHadFocus = Boolean(
    this._activeInlineCm && this._activeInlineCm.hostEl &&
    document.activeElement && this._activeInlineCm.hostEl.contains(document.activeElement)
  );
  // The blocks' elements, in step with prevBlocks.
  var prevChildren = prevBlocks.length > 0
    ? Array.prototype.filter.call(container.children, function(el) { return !isPageDecoration(el); })
    : [];
  var same = prevChildren.length === prevBlocks.length;
  var changed = blocks.length !== prevBlocks.length || !same;
  var claimed = new Set();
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
  // Blocks that did not change at all are done. This is all of them, or all
  // but two, when only the caret moved.
  var nextEls = new Array(blocks.length);
  var relKeys = new Array(blocks.length);
  for (var k = 0; same && k < blocks.length && k < prevBlocks.length; k++) {
    var was = prevBlocks[k];
    var now = blocks[k];
    var keptEl = prevChildren[k];
    if (now.cmConfig || was.cmConfig || keptEl === activeBlockEl || keptEl._relKey === undefined) continue;
    if (now.start !== was.start || now.html !== was.html) continue;
    nextEls[k] = keptEl;
    relKeys[k] = keptEl._relKey;
    claimed.add(keptEl);
  }
  // An emptied _renderedBlocks (file switch, view-mode change) asks for a
  // full rebuild, so nothing is reused then.
  for (var pc = 0; pc < prevChildren.length; pc++) {
    var oldEl = prevChildren[pc];
    if (oldEl === activeBlockEl || claimed.has(oldEl) || oldEl._relKey === undefined) continue;
    var bucket = pool.get(oldEl._relKey);
    if (!bucket) pool.set(oldEl._relKey, (bucket = []));
    bucket.push(oldEl);
  }

  var focusedCmBlockEl = null;
  var focusedCmConfig = null;
  var phHtmls = new Array(blocks.length);
  if (activeBlockEl) claimed.add(activeBlockEl);

  for (var i = 0; i < blocks.length; i++) {
    if (nextEls[i]) continue;
    changed = true;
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
      touchBlock(childEl);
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
        clearBreaksIn(reuseEl);
        reuseEl.querySelectorAll('.vline').forEach(unjustifyLine);
        reuseEl._justKey = null;
        newStamp(reuseEl);
        var parsed = document.createElement('div');
        parsed.innerHTML = phHtmls[u];
        morphChildren(reuseEl, parsed);
        touchBlock(reuseEl);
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
    el._relKey = relKeys[u];
    el._blockStart = blocks[u].start;
    if (blocks[u].cmConfig) {
      focusedCmBlockEl = el;
      focusedCmConfig = blocks[u].cmConfig;
    }
  }

  var keep = new Set(nextEls);
  if (changed) {
    if (activeBlockEl && !keep.has(activeBlockEl)) this.holdKeyboard();
    Array.prototype.slice.call(container.children).forEach(function(child) {
      if (keep.has(child) || (prevBlocks.length && isPageDecoration(child))) return;
      container.removeChild(child);
    });
    var node = container.firstElementChild;
    for (var pos = 0; pos < nextEls.length; pos++) {
      while (node && !keep.has(node)) node = node.nextElementSibling;
      if (node === nextEls[pos]) node = node.nextElementSibling;
      else container.insertBefore(nextEls[pos], node);
    }
    this._layoutDirty = true;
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

// A file such as a template, that has nothing to show but its code.
export function isCodeOnly(nodes) {
  var isCode = function(n) { return n.type === 'code-group' || n.type === 'directive' || n.type === 'comment-line'; };
  return nodes.some(isCode) && nodes.every(function(n) { return isCode(n) || n.type === 'empty-line'; });
}

TypstWYSIWYGEditor.prototype.render = function(skipFullWasmCompile, opts) {
  var self = this;
  var sourceChanged = this.syncToVFS();
  if (sourceChanged) this.scheduleAutosave();
  this.scheduleSessionSave();
  this.applyPageDimensionsFromConfig();
  trimSvgIds();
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
  var openCode = this._enteredCode || (this._dismissedBlockAt === null && this._activeInlineCm) || null;
  this._enteredCode = null;
  var compiled = TypstBidirectionalTranspiler.compile(this.rawSource, activeHeads, openCode);
  this._keepSetRules(compiled.scope);
  this._codeOnly = isCodeOnly(compiled.astNodes);
  syncPlacedMode(this);
  this._footnoteSeq = this._placed ? this._placed.footnotes : 0;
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
    if (!this._activeInlineCm) this._captionLost = null;
    this._captionBefore = this._captionEdit;
    this._captionEdit = null;
    var blocks = this.renderTopLevelBlocks(compiled.astNodes, compiled.scope);
    TypstWasmBridge.endSnippetRenderPass();
    // Page gaps are removed and re-added below; the briefly shorter document
    // must not move the reader's scroll position.
    var keepScrollTop = this.workspaceEl ? this.workspaceEl.scrollTop : 0;
    this.reconcileWysiwygBlocks(blocks, Boolean(opts?.fromInlineCm));
    if (this.injectRealTypstPageBreakMarkers()) {
      this.cursorEngine.rebuildIndex();
      if (this.hoveredOwnerId) this.applyOwnerHoverClass(this.hoveredOwnerId, true);
    }

    this.applySelectedTableCellsHighlight();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
    this.syncScaleStageHeight();
    if (this.refreshImageFrame) this.refreshImageFrame();
    if (this.workspaceEl && this.workspaceEl.scrollTop !== keepScrollTop) this.workspaceEl.scrollTop = keepScrollTop;
    if (this._land && !TypstWasmBridge._layoutPending) this._land();
  }

  this._lastRenderedDiagSig = this._getDiagnosticsSig();
  this.scheduleChromeUpdate();
  if (!this._activeInlineCm && this.viewMode === 'wysiwyg') {
    this.updateLspPopup(false, this._justTyped);
  } else {
    var popup = document.getElementById('lspPopup');
    if (popup) popup.classList.remove('open');
  }
  this._justTyped = false;

  if (!skipFullWasmCompile) {
    TypstCompletionEngine.syncDocument(this.rawSource, TypstVFS.activeFile).catch(function(err) {
      console.warn('Tinymist syncDocument failed:', err);
    });
    TypstWasmBridge.compileDocumentFull(this.rawSource, compiled.astNodes, function() {
      self.applyPageDimensionsFromConfig();
      if (self.viewMode === 'svg') {
        self.renderSvgDocumentView();
      } else if (self.viewMode === 'wysiwyg' && self._renderedProbeKey !== TypstWasmBridge._probeKey) {
        // New styles or reference texts change the blocks themselves.
        self._renderedProbeKey = TypstWasmBridge._probeKey;
        self.render(true);
      } else if (self.viewMode === 'wysiwyg') {
        if (self.injectRealTypstPageBreakMarkers()) {
          self.cursorEngine.rebuildIndex();
          self.cursorEngine.renderSelections(self._activeInlineCm ? [] : self.cursors);
          self.cursorEngine.renderCarets(self._activeInlineCm ? [] : self.cursors);
          self.syncScaleStageHeight();
        }
      }
      self.updateResponsiveScale();
      self.scheduleChromeUpdate();
      if (self._scrollAfterLayout) {
        self._scrollAfterLayout = false;
        self.scrollCursorIntoView();
      }
      if (self.onDocumentRendered) self.onDocumentRendered();
    }, { force: Boolean(opts && opts.forceCompile) });
  }
};

// A `#set` rule that is broken for the moment stays in effect as it last was.
TypstWYSIWYGEditor.prototype._keepSetRules = function(scope) {
  var last = this._goodSetRules && this._goodSetRules.file === TypstVFS.activeFile ? this._goodSetRules.rules : {};
  scope.brokenSets.forEach(function(name) { if (last[name]) scope.setRules[name] = last[name]; });
  this._goodSetRules = { file: TypstVFS.activeFile, rules: scope.setRules };
};

// Everything around the page (toolbar, footer, sidebar, badge) follows the
// caret, but after the caret itself has been painted, and once per frame.
TypstWYSIWYGEditor.prototype.scheduleChromeUpdate = function() {
  var self = this;
  if (this._chromeUpdatePending) return;
  this._chromeUpdatePending = true;
  var update = function() {
    self._chromeUpdatePending = false;
    // Snippet errors can appear or clear during a render; keep the badge in step.
    TypstWasmBridge.updateBadgeStatus(TypstWasmBridge.isCompiling);
    self.updateToolbarActiveStates();
    self.updateFooterStats();
    self.updateDebugInspector();
    self.updateSidebarPanes();
  };
  // A hidden page gets no frames.
  if (document.hidden) setTimeout(update, 0);
  else requestAnimationFrame(function() { setTimeout(update, 0); });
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
  this.scrollIntoView(caretRect);
};

TypstWYSIWYGEditor.prototype.scrollIntoView = function(caretRect) {
  var view = this.visibleRect();
  if (view.width <= 0 && view.height <= 0) return;
  var viewLeft = view.left;
  var viewRight = view.right;
  var viewTop = view.top;
  var viewBottom = view.bottom;
  // Phones show the text up to the edges of the screen.
  var padX = Math.min(isTouch() ? 4 : 28, Math.floor(view.width * 0.25));
  var padY = Math.min(28, Math.floor(view.height * 0.25));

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

// Lay the document out in pages. Does nothing, and returns false, when neither
// the blocks nor the compiled page breaks changed since the last time.
TypstWYSIWYGEditor.prototype.injectRealTypstPageBreakMarkers = function() {
  var raw = this.rawSource;
  // Blank lines open up while the caret is on them.
  // So does what is only shown on demand in a placed layout.
  var onBlankLine = this._placed ? this.cursors.map(function(c) { return c.head; }).join(',') : this.cursors.map(function(c) { return c.head; }).filter(function(head) {
    var start = head ? raw.lastIndexOf('\n', head - 1) + 1 : 0;
    var end = raw.indexOf('\n', head);
    return !raw.slice(start, end === -1 ? raw.length : end).trim();
  }).join(',');
  var pg = EditorConfig.page;
  var state = [
    raw, TypstWasmBridge._probeSource, TypstWasmBridge._probeKey, TypstWasmBridge.pageCount, onBlankLine,
    [this.viewMode, pg.widthPx, pg.heightPx, pg.paddingV, pg.paddingBottom, pg.paddingH, pg.paddingRight].join('|'),
  ];
  var last = this._laidOut;
  if (!this._layoutDirty && last && state.every(function(v, i) { return v === last[i]; })) return false;

  var keepScrollTop = this.workspaceEl ? this.workspaceEl.scrollTop : 0;
  if (this._placed) {
    preparePlaced(this);
    layoutParagraphs(this);
    // Again for paragraphs Typst broke into another number of lines.
    for (var round = 0; !placeBlocks(this) && round < 3; round++) layoutParagraphs(this);
  } else {
    layoutParagraphs(this);
    this._placePageBreaks();
    this.layoutFootnoteAreas();
    this._fitPageHeights();
  }
  placeCaption(this);
  if (this._placed) fitOpenCode(this);
  if (this.workspaceEl && this.workspaceEl.scrollTop !== keepScrollTop) this.workspaceEl.scrollTop = keepScrollTop;
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
  this._laidOut = state;
  this._layoutDirty = false;
  return true;
};

// Give every page its real height: each page-break divider is pushed down so
// the page above it ends exactly one page body below where it started, and
// the last page is padded out to a full page too. Everything is measured
// before anything is moved, so an edit that keeps the page heights costs one
// layout. The second round corrects for margins that collapsed.
TypstWYSIWYGEditor.prototype._fitPageHeights = function() {
  var root = this.contentEl;
  if (!root) return;
  var divs = this.viewMode === 'wysiwyg' ? root.querySelectorAll('.auto-page-break-divider, .page-break-divider') : [];
  var cfg = EditorConfig.page;
  var bodyH = cfg.heightPx - cfg.paddingV - (cfg.paddingBottom != null ? cfg.paddingBottom : cfg.paddingV);
  if (!divs.length || !(bodyH > 0)) {
    root.style.paddingBottom = '';
    root._fit = 0;
    return;
  }
  for (var round = 0; round < 3 && this._fitOnce(divs, bodyH); round++) {}
};

// `el._fit` is the space already added to an element. True if any changed.
TypstWYSIWYGEditor.prototype._fitOnce = function(divs, bodyH) {
  var root = this.contentEl;
  var rootRect = root.getBoundingClientRect();
  var k = root.offsetHeight ? rootRect.height / root.offsetHeight : 1;
  if (!(k > 0)) k = 1;
  var writes = [];
  var setFit = function(el, base, fit) {
    if (Math.abs((el._fit || 0) - fit) > 0.05) writes.push({ el: el, base: base, fit: fit });
  };
  var startY = 0;
  var shift = 0; // how far the changes so far move what follows
  for (var i = 0; i < divs.length; i++) {
    var d = divs[i];
    var rect = d.getBoundingClientRect();
    var cs = getComputedStyle(d);
    var notes = (d.closest('.vline') || d).previousElementSibling;
    if (d.previousElementSibling && d.previousElementSibling.classList.contains('typ-footnote-area')) notes = d.previousElementSibling;
    if (notes && !notes.classList.contains('typ-footnote-area')) notes = null;
    var had = (d._fit || 0) + (notes ? notes._fit || 0 : 0);
    var mt = (parseFloat(cs.marginTop) || 0) - (d._fit || 0);
    var used = (rect.top - rootRect.top) / k + shift - had - mt - startY;
    // Typst ends a page at the last baseline, without the leading that CSS
    // keeps around every line.
    var above = d.closest('.par-line') || (d.previousElementSibling && d.previousElementSibling.querySelector('.par-line'));
    var ls = above ? getComputedStyle(above) : null;
    var slack = ls ? Math.max(0, (parseFloat(ls.lineHeight) || 0) - parseFloat(ls.fontSize) * 0.65) : 0;
    var fit = used < bodyH || used - bodyH <= slack + 0.5 ? bodyH - used : 0;
    // Fill above the footnotes, so they sit at the foot of their page.
    var onNotes = Boolean(notes) && fit > 0;
    if (notes) setFit(notes, (parseFloat(getComputedStyle(notes).marginTop) || 0) - (notes._fit || 0), onNotes ? fit : 0);
    setFit(d, mt, onNotes ? 0 : fit);
    shift += fit - had;
    startY = (rect.bottom - rootRect.top) / k + shift + (parseFloat(cs.marginBottom) || 0);
  }
  var endY = rootRect.height / k - (root._fit || 0) + shift;
  var pad = Math.max(0, bodyH - (endY - startY));
  var padChanged = Math.abs((root._fit || 0) - pad) > 0.05;
  writes.forEach(function(w) {
    w.el._fit = w.fit;
    w.el.style.marginTop = w.fit ? (w.base + w.fit) + 'px' : '';
  });
  if (padChanged) {
    root._fit = pad;
    root.style.paddingBottom = pad ? pad + 'px' : '';
  }
  return writes.length > 0 || padChanged;
};

// Footnotes render as superscript numbers inline; their text is collected
// into a footnote area placed at the bottom of the page each reference falls
// on (before the next page break, or at the end of the document).
TypstWYSIWYGEditor.prototype.layoutFootnoteAreas = function() {
  var root = this.contentEl;
  if (!root || this.viewMode !== 'wysiwyg') return;
  var stale = new Set(root.querySelectorAll('.typ-footnote-area'));
  var nodes = root.querySelectorAll('.typ-fn-ref, .auto-page-break-divider, .page-break-divider');
  var pending = [];
  var flush = function(beforeEl) {
    if (!pending.length) return;
    var html = '';
    for (var p = 0; p < pending.length; p++) {
      html += '<div class="typ-footnote-item" data-fn-num="' + escapeHtml(pending[p].num) + '" data-fn-focus="' + escapeHtml(pending[p].focus) + '" title="Click to edit footnote"><sup>' + escapeHtml(pending[p].num) + '</sup> ' + pending[p].body + '</div>';
    }
    pending = [];
    // Place the area above the divider's line so it sits at the page bottom.
    var host = beforeEl && !beforeEl.classList.contains('auto-page-break-divider') ? beforeEl.closest('.vline') || beforeEl : beforeEl;
    var area = host ? host.previousElementSibling : root.lastElementChild;
    if (area && stale.has(area)) {
      stale.delete(area);
    } else {
      area = document.createElement('div');
      area.className = 'typ-footnote-area';
      area.setAttribute('contenteditable', 'false');
      if (host) host.parentNode.insertBefore(area, host);
      else root.appendChild(area);
    }
    setHydratedHtml(area, html);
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
  stale.forEach(function(area) { area.remove(); });
};

function blockBeside(marker, side) {
  var el = marker[side];
  while (el && el._blockStart === undefined) el = el[side];
  return el;
}

// Pages are hard breaks: a break may split the lines of a paragraph, but one
// that falls inside a table, code box or other block moves the whole block.
// Breaks that are where they should be are left alone.
TypstWYSIWYGEditor.prototype._placePageBreaks = function() {
  var raw = this.rawSource;
  var breaks = [];
  if (TypstWasmBridge.pageCount > 1) {
    var pages = TypstWasmBridge.naturalPageBreakPages;
    var blocks = Array.prototype.filter.call(this.contentEl.children, function(el) { return el._blockStart !== undefined; });
    (TypstWasmBridge.naturalPageBreakOffsets || []).forEach(function(probed, i) {
      var offset = TypstWasmBridge.fromProbe(probed, raw);
      var index = blocks.length - 1;
      while (index > 0 && blocks[index]._blockStart > offset) index--;
      if (blocks[index]) breaks.push({ block: blocks[index], offset: offset, page: String(pages[i]) });
    });
  }

  var old = this._pageBreaks || [];
  var kept = old.map(function(was, i) {
    var now = breaks[i];
    if (!now || was.block !== now.block || was.page !== now.page || was.stamp !== now.block._layoutStamp) return false;
    if (was.at !== now.offset - now.block._blockStart) return false;
    if (was.place === 'inside') return now.block.contains(was.marker);
    return blockBeside(was.marker, was.place === 'before' ? 'nextElementSibling' : 'previousElementSibling') === now.block;
  });
  // Breaks inside one paragraph are placed together.
  var redo = new Set();
  old.forEach(function(was, i) { if (!kept[i]) redo.add(was.block); });
  old.forEach(function(was, i) {
    if (kept[i] && !redo.has(was.block)) return;
    kept[i] = false;
    was.marker.remove();
  });
  redo.forEach(clearBreaksIn);

  this._pageBreaks = breaks.map(function(now, i) {
    if (kept[i]) return old[i];
    var block = now.block;
    var marker = document.createElement('div');
    marker.className = 'auto-page-break-divider';
    marker.setAttribute('data-auto-page', now.page);
    marker.innerHTML = '<span>Page ' + now.page + '</span>';
    var line = block.firstElementChild;
    var place = 'before';
    if (now.offset > block._blockStart && line && line.classList.contains('par-line')) place = splitParagraphAt(line, now.offset, marker);
    else block.before(marker);
    return { marker: marker, block: block, at: now.offset - block._blockStart, page: now.page, stamp: block._layoutStamp, place: place };
  });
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
  var body = state.svg ? extractSvgPlaceholders(state.svg) : fallbackHtml;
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

TypstWYSIWYGEditor.prototype.renderTypstBlockSvgState = function(rawBlockCode, fnName, slotKey, blockStartOffset) {
  var previewLine = String(rawBlockCode || ('#' + (fnName || 'block'))).split('\n')[0].trim();
  if (previewLine.length > 48) previewLine = previewLine.slice(0, 47) + '…';
  var fallback = '<span class="code-chip">' + escapeHtml(previewLine || ('#' + (fnName || 'block'))) + '</span>';
  if (rawBlockCode && typeof blockStartOffset === 'number') {
    rawBlockCode += outlineContext(rawBlockCode, this.rawSource, blockStartOffset, blockStartOffset + rawBlockCode.length, TypstWasmBridge.pageStartOffsets || [0]);
  }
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
  // caret into) the "more lines" row focuses the block and expands it. In a
  // file of nothing but code it is all shown.
  var COLLAPSE_AFTER = 10;
  var SHOW_LINES = 6;
  var visibleCount = lines.length > COLLAPSE_AFTER && !this._codeOnly ? SHOW_LINES : lines.length;
  var syntaxState = {};
  for (var i = 0; i < visibleCount; i++) {
    var lStr = lines[i];
    var lStart = runOff;
    var lEnd = lStart + lStr.length;
    out +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        TypstSyntaxHighlighter.renderSyntaxSpan(lStr, lStart, 'chip-inner', scope, syntaxState) +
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

// A table is edited in its cells. Its code opens from around them (the `#table`
// chip, or the caret going there) and stays open for as long as the caret is in it.
TypstWYSIWYGEditor.prototype.isTableCodeOpen = function(n, start, end) {
  if (this._activeInlineCm && this._activeInlineCm.key === 'wb:' + start) return this.isCodeBlockFocused(start, end);
  return this.isCodeBlockFocused(start, Math.max(n.callStart, n.headerEnd - 1)) || this.isCodeBlockFocused(n.end - 1, end);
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
    // Lines being typed around a rendered block, see absorbOpenCode.
    var editStart = n.leadStart !== undefined ? n.leadStart : n.callStart;
    var editEnd = n.tailEnd || n.end;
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
        cmConfig = { key: 'dir:' + n.callStart, start: n.callStart, end: n.end };
      } else if (allComments && firstCommentLine && !this._codeOnly) {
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
        } else if (this._codeOnly) {
          html = this.renderCodeEditorBox(dStart, n.end, '//', false, scope);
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
    } else if (n.type === 'table-block' && this.isTableCodeOpen(n, editStart, editEnd)) {
      this._tableCodeOpen = true;
      var tableHtml = this.renderBlockNodes([n], scope, null, enumCounter).html;
      this._tableCodeOpen = false;
      var tableErr = this.getRegionError(n.callStart, n.end);
      this._lastDrawing = { file: TypstVFS.activeFile, at: n.callStart, html: tableHtml };
      html =
        '<div class="typ-wasm-block-editor">' +
          '<div class="typ-wasm-live-preview" data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + tableHtml + '</div>' +
          this.renderCodeEditorBox(editStart, editEnd, '#', true, scope, Boolean(tableErr), tableErr) +
        '</div>';
      cmConfig = { key: 'wb:' + editStart, start: editStart, end: editEnd, previewHtml: tableHtml, isError: Boolean(tableErr), errorObj: tableErr };
    } else if (n.type === 'typst-wasm-block') {
      var wbRaw = this.rawSource.slice(n.callStart, n.end);
      var wbSlotKey = this.nextSlotKey('block-typst:' + (n.fnName || 'block'));
      var wbState = isPlacedHole(this, n)
        ? { svg: null, error: null, html: '' }
        : n.healed
        ? { svg: null, error: this.getRegionError(n.callStart, n.end) || { message: 'Check for a missing closing bracket or parenthesis', offset: n.callStart }, html: '' }
        : n.awaitingBody
          ? { svg: null, error: null, html: '' }
          : n.incomplete
            ? { svg: null, error: this.getRegionError(n.callStart, n.end) || { message: 'Incomplete block', offset: n.callStart }, html: '' }
            : this.renderTypstBlockSvgState(wbRaw, n.fnName, wbSlotKey, n.callStart);
      var wbHasVisibleSvg = Boolean(wbState.svg && this.isVisibleSvg(wbState.svg));
      var wbSvgHtml = wbHasVisibleSvg ? wbState.html : '';
      var cmOnThisBlock = Boolean(this._activeInlineCm && this._activeInlineCm.start === editStart);
      var dismissed = Boolean(
        this._dismissedBlockAt !== null &&
        this._dismissedBlockAt >= n.callStart && this._dismissedBlockAt <= n.end &&
        !cmOnThisBlock &&
        !this._pointerEditClick &&
        this.cursors.length === 1 &&
        this.cursors[0].anchor === this.cursors[0].head &&
        this.cursors[0].head === this._dismissedBlockAt
      );
      var wbFocused = !dismissed && this.isRangeFocused(editStart, editEnd, true);
      var wbHasRenderError = Boolean(n.healed || (!n.awaitingBody && n.incomplete) || (wbState.error && !wbHasVisibleSvg));
      // While its code is broken a block looks as it last did, so that nothing
      // below it moves.
      var wbLast = this._lastDrawing;
      if (wbFocused && wbHasVisibleSvg) this._lastDrawing = { file: TypstVFS.activeFile, at: n.callStart, html: extractSvgPlaceholders(wbState.svg) };
      else if (wbFocused && !wbState.svg && wbLast && wbLast.at === n.callStart && wbLast.file === TypstVFS.activeFile) wbSvgHtml = wbLast.html;
      var wbIncludeData = n.includePath
        ? ' data-include-file="' + escapeHtml(n.includePath) + '" aria-label="Open included file: ' + escapeHtml(n.includePath) + '" title="Open included file: ' + escapeHtml(n.includePath) + '"'
        : '';
      var wbCaption = wbHasVisibleSvg && wbFocused && (!cmOnThisBlock || this._captionLost === n.callStart)
        ? captionInEdit(this, n.callStart, n.end, wbState.svg) : null;
      // Half-typed code opens the figure's code until the caption is whole again.
      if (wbFocused && !wbCaption && this._captionBefore && this._captionBefore.blockStart === n.callStart && !this._pointerEditClick) this._captionLost = n.callStart;
      if (wbCaption) {
        this._captionEdit = wbCaption;
        html = captionHtml(this, wbCaption, wbSvgHtml, scope);
      } else if (wbFocused) {
        var wbPreviewOpen = n.includePath
          ? '<button type="button" class="typ-wasm-live-preview typ-include-result"' + wbIncludeData
          : '<div class="typ-wasm-live-preview"';
        var wbPreviewClose = n.includePath ? '</button>' : '</div>';
        html =
          '<div class="typ-wasm-block-editor">' +
            (wbSvgHtml ? (wbPreviewOpen + ' data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + wbSvgHtml + wbPreviewClose) : '') +
            this.renderCodeEditorBox(editStart, editEnd, '#', true, scope, wbHasRenderError, wbState.error) +
          '</div>';
        cmConfig = {
          key: 'wb:' + editStart,
          start: editStart,
          end: editEnd,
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
      var codeStart = n.leadStart !== undefined ? n.leadStart : n.start;
      var cbFocused = this.isCodeBlockFocused(codeStart, editEnd);
      var cbRaw = this.rawSource.slice(n.start, n.end);
      if (cbFocused) {
        html = this.renderCodeEditorBox(codeStart, editEnd, '⟨/⟩', true, scope);
        cmConfig = { key: 'cb:' + codeStart, start: codeStart, end: editEnd };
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
          html = this.renderCodeEditorBox(n.start, n.end, '⟨/⟩', false, scope);
        }
      }
    } else if (n.type === 'block-math') {
      var bmActive = this.isCodeBlockFocused(editStart, editEnd);
      var fullBlockMathRaw = this.rawSource.slice(n.callStart, n.end);
      var bmSlotKey = this.nextSlotKey('block-math');
      var renderedBlockSvg = this.renderMathSnippetState(fullBlockMathRaw, n.mathSrc, scope, true, bmSlotKey, n.callStart).html;
      if (bmActive) {
        if (this.rawSource.slice(editStart, editEnd).indexOf('\n') !== -1) {
          html =
            '<div class="math-wrapper typ-math-block">' +
              '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
              this.renderCodeEditorBox(editStart, editEnd, '$', true, scope) +
            '</div>';
          cmConfig = {
            key: 'bm:' + editStart,
            start: editStart,
            end: editEnd,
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
      start: editStart !== undefined ? editStart : n.start,
      end: editEnd,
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
      var blankEnd = Math.max(n.start, n.end - 1);
      out +=
        '<div class="vline empty-vline" data-line-start="' + n.start + '" data-line-end="' + blankEnd + '">' +
          '<span class="t-run" data-seg-start="' + n.start + '" data-seg-end="' + blankEnd + '" data-seg-kind="run">' + this.rawSource.slice(n.start, blankEnd) + '</span>' +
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

    if (n.type === 'table-block') {
      var tblIdx = this.tableRegistry.length;
      this.tableRegistry.push(n);
      var tblOwnerId = 'own-b' + n.callStart;
      var tblClosePos = n.end - 1;
      var tblHeaderFocused = !this._tableCodeOpen && (this.isHeaderFocused(n.callStart, Math.max(n.callStart, n.headerEnd - 1)) || this.isHeaderFocused(tblClosePos, n.end));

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
      var check = this.checkMarker(n);
      var bodyStart = n.markerEnd;
      if (check) {
        // The box stands for the brackets.
        bodyStart += 4;
        var opening = Object.assign({}, n.inlines[0], { start: bodyStart, text: this.rawSource.slice(bodyStart, n.inlines[0].end) });
        n = Object.assign({}, n, { inlines: [opening].concat(n.inlines.slice(1)) });
      }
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
      var itemStyle = 'margin-left:' + indentEm + 'em;' + (check && check.color ? 'color:' + check.color + ';' : '') + (check && check.line ? 'text-decoration-line:' + check.line + ';' : '');
      out +=
        '<div class="vline list-' + n.listKind + '" style="' + escapeHtml(itemStyle) + '" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
          (!check
            ? '<span class="list-marker-gutter" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="bracket-open">' + markerGlyph + '</span>'
            : '<span class="list-marker-gutter typ-check" role="checkbox" aria-label="Done" aria-checked="' + (check.state === 'x' ? 'true' : check.state === ' ' ? 'false' : 'mixed') + '"' +
              ' data-check="' + escapeHtml(check.state) + '" data-focus-offset="' + (n.markerEnd + 1) + '"' +
              ' data-seg-start="' + n.markerStart + '" data-seg-end="' + bodyStart + '" data-seg-kind="bracket-open"' +
              ' style="left:calc(var(--placed-indent, 1.35em) - ' + check.width.toFixed(2) + 'px);width:' + check.width.toFixed(2) + 'px">' +
              '<span class="typ-check-mark">' + check.svg + '</span></span>') +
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

// The marker Typst draws for a list item that is a checkbox, else null. While
// the caret is in its brackets they are text like any other.
TypstWYSIWYGEditor.prototype.checkMarker = function(n) {
  var state = checkState(this.rawSource, n);
  var first = n.inlines[0];
  if (state === null || !first || first.type !== 'text' || first.end < n.markerEnd + 4) return null;
  var svg = TypstWasmBridge.getSnippetRenderState(sampleItem(state), this.rawSource, 'inline-typst', 'check:' + n.markerStart, null, n.start).svg;
  if (!svg) return null;
  var marker = markerOf(svg);
  noteCheckbox(this.rawSource, state, Boolean(marker));
  // Drawn in advance, so that it changes at once when it is clicked.
  if (marker) TypstWasmBridge.getSnippetRenderState(sampleItem(state === 'x' ? ' ' : 'x'), this.rawSource, 'inline-typst', 'check-next:' + n.markerStart, null, n.start);
  if (!marker || this.isRangeFocused(n.markerEnd, n.markerEnd + 3, true)) return null;
  return Object.assign({ state: state }, marker);
};

// Straight quotes are printed curly, as English does, unless told otherwise.
TypstWYSIWYGEditor.prototype.usesSmartQuotes = function() {
  if (this._quotesFor !== this.rawSource || this._quotesProbe !== TypstWasmBridge._probeKey) {
    this._quotesFor = this.rawSource;
    this._quotesProbe = TypstWasmBridge._probeKey;
    var style = TypstWasmBridge.blockStyles.find(function(s) { return s.kind === 'text'; });
    var lang = style ? style.lang : (/#set\s+text\([^)]*\blang:\s*"(\w+)"/.exec(this.rawSource) || [])[1];
    this._smartQuotes = (!lang || lang === 'en') && !/#set\s+smartquote\(\s*enabled:\s*false/.test(this.rawSource);
  }
  return this._smartQuotes;
};

// Labels and comments inside text print nothing. In a placed layout they only
// show while the caret is in them, so lines break where Typst breaks them.
TypstWYSIWYGEditor.prototype.renderAside = function(tok) {
  if (!this._placed || this.isRangeFocused(tok.start, tok.end, true)) return '';
  return '<span class="code-chip typ-aside" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + tok.end + '"></span>';
};

TypstWYSIWYGEditor.prototype.renderInlineNodes = function(inlines, scope) {
  if (!inlines || inlines.length === 0) return '';
  var out = '';
  var quotes = this.usesSmartQuotes();

  for (var i = 0; i < inlines.length; i++) {
    var tok = inlines[i];

    if (tok.type === 'text') {
      out +=
        '<span class="t-run' + (tok.url ? ' typst-url' : '') + '" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run">' +
          escapeHtml(tok.url ? tok.text : typographic(tok.text, tok.start ? this.rawSource[tok.start - 1] : '', quotes, this._placed && !this.isRangeFocused(tok.start, tok.end, true))) +
        '</span>';
      continue;
    }

    if (tok.type === 'label') {
      out += this.renderAside(tok) ||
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
      // After a label on a line of its own there is no text to break yet.
      var hidden = inlines.slice(0, i).every(function(before) { return before.type === 'label'; }) ? this.renderAside(tok) : '';
      out += hidden ||
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="softbreak"> </span>';
      continue;
    }

    if (tok.type === 'hard-nl') {
      out +=
        '<span class="t-hardbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="softbreak"> </span><br/>';
      continue;
    }

    if (tok.type === 'inline-comment') {
      out += this.renderAside(tok) ||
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

      // A link that has no text yet shows its code while the caret is in it, so
      // that the address and then the `[text]` can be typed.
      if (tok.fnName === 'link' && (this.rawSource[tok.bodyStart - 1] === '"' || tok.bodyStart === tok.bodyEnd) && this.isInlinePillFocused(tok.start, tok.end)) {
        out +=
          '<span class="src-expanded">' +
            TypstSyntaxHighlighter.renderSyntaxSpan(this.rawSource.slice(tok.start, tok.end), tok.start, 'chip-inner', scope) +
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
        // They count from the call (data-fn-at), so edits before it leave
        // the note as it is.
        var fnStart = tok.start;
        var fnBodyHtml = this.renderInlineNodes(tok.children, scope)
          .replace(/\sdata-(?:seg-kind|focus-offset|owner-id|owner-chip|inner-start|inner-end)="[^"]*"/g, '')
          .replace(/\sdata-seg-(start|end)="(\d+)"/g, function(_m, edge, at) { return ' data-fn-seg-' + edge + '="' + (at - fnStart) + '"'; });
        // The number stays in the text either way, and layoutFootnoteAreas
        // reads it to list the note at the foot of the page.
        var fnAttrs = ' data-fn-num="' + this._footnoteSeq + '" data-fn-body="' + escapeHtml(fnBodyHtml) + '" data-fn-focus="' + (tok.bodyStart - fnStart) + '" data-fn-at="' + fnStart + '"';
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
          '<span class="math-wrapper" data-shown="' + escapeHtml(this._placed && mathState.svg ? lineTextOf(mathState.svg, -Infinity, Infinity) : '') + '">' +
            '<span class="math-live-tooltip">' + mathState.html + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(rawMathFull, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        out += (this._placed && mathState.svg && !mathState.error && mathPieces(tok, mathState.svg)) ||
          '<span class="typ-math-rendered" data-shown="' + escapeHtml(this._placed && mathState.svg ? lineTextOf(mathState.svg, -Infinity, Infinity) : '') + '" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-inner-start="' + tok.innerStart + '" data-inner-end="' + tok.innerEnd + '" data-seg-kind="pill" data-focus-offset="' + tok.innerStart + '">' +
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

// Citations render through Typst only when every cited key exists in a
// bibliography file. References to labels show the words the full compile
// reported for them; anything unresolved stays a source chip.
TypstWYSIWYGEditor.prototype.renderCiteToken = function(tok, scope, isClosed) {
  var raw = this.rawSource.slice(tok.start, tok.end);
  var focused = !isClosed && this.isInlinePillFocused(tok.start, tok.end);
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
    // What it prints tells which of Typst's lines it is on.
    var printed = this.renderCiteToken(tok, scope, true).replace(/<svg[\s\S]*?<\/svg>|<[^>]*>/g, '');
    return '<span class="src-expanded typ-cite typ-cite-src" data-shown="' + printed.replace(/"/g, '&quot;') + '">' + parts + '</span>';
  }

  var source = this.rawSource;
  var allKnown = tok.items.every(function(it) { return isBibliographyKey(it.key, source); });
  if (allKnown) {
    var state = this.renderTypstInlineSvgHtml(raw, this.nextSlotKey('cite'), tok.start);
    if (state.svg && state.svg.indexOf('<svg') !== -1) {
      var words = this._placed && !state.error ? wordsOf(state.svg) : null;
      if (words) {
        return '<span class="typ-cite typ-cite-text"' + title + '>' + words.map(function(word, w) {
          return '<span class="typ-cite-word" style="color:' + escapeHtml(word.fill) + '" data-focus-offset="' + tok.end + '"' + pieceRange(tok, w, words.length) + '>' + escapeHtml(word.text.trimEnd()) + '</span>' +
            (/\s$/.test(word.text) ? '<span class="t-cite-space"' + pieceRange(tok, w + 1, words.length).replace(/end="\d+"/, function() { return 'end="' + (tok.start + Math.floor((tok.end - tok.start) * (w + 1) / words.length)) + '"'; }) + '> </span>' : '');
        }).join('') + '</span>';
      }
      return '<span class="typ-math-rendered typ-cite typ-cite-rendered"' + segAttrs + title + '>' + state.html + '</span>';
    }
  }
  var refs = TypstWasmBridge.labelRefs;
  if (tok.items.every(function(it) { return refs[it.key] && (refs[it.key].number || refs[it.key].whole); })) {
    var words = tok.items.map(function(it) {
      var supplement = it.suppStart !== -1 ? source.slice(it.suppStart, it.suppEnd) : refs[it.key].supplement;
      return (supplement ? supplement + '\u00A0' : '') + refs[it.key].number;
    }).join(' ');
    var ink = this._placed ? this.refInk() : '';
    return '<span class="typ-cite typ-ref-rendered"' + (ink ? ' style="color:' + escapeHtml(ink) + '"' : '') + segAttrs + title + '>' + escapeHtml(words) + '</span>';
  }
  return '<span class="code-chip typ-cite typ-cite-chip"' + segAttrs + title + '>' + escapeHtml(raw) + '</span>';
};

// The colour a template gives to references, read off one drawn with it.
TypstWYSIWYGEditor.prototype.refInk = function() {
  var code = '#place(hide[#figure(kind: "ref-ink", supplement: none, numbering: "1", placement: none, scope: "column", [])<__ref-ink>])@__ref-ink';
  var svg = TypstWasmBridge.getSnippetRenderState(code, this.rawSource, 'inline-typst', 'ref-ink', null, 0).svg || '';
  var ink = (/class="typst-text"[^>]*? fill="([^"]+)"/.exec(svg) || [])[1] || '';
  return /^(?:light-dark\()?#(?:000|000000)\b/.test(ink) ? '' : ink;
};

// The share of a source range that belongs to piece `i` of `n`.
function pieceRange(tok, i, n) {
  var at = function(k) { return tok.start + Math.floor((tok.end - tok.start) * k / n); };
  return ' data-seg-start="' + at(i) + '" data-seg-end="' + at(i + 1) + '" data-whole-start="' + tok.start + '" data-whole-end="' + tok.end + '" data-seg-kind="pill"';
}

// An equation in pieces a line can end between, or '' to show it whole.
function mathPieces(tok, svg) {
  var width = parseFloat((/\bwidth="([\d.]+)px"/.exec(svg) || [])[1]);
  var cuts = cutsOf(svg);
  if (!cuts.length || !width) return '';
  var edges = [0].concat(cuts, width);
  var out = '';
  for (var i = 0; i + 1 < edges.length; i++) {
    out += '<span class="typ-math-rendered typ-math-piece" style="width:' + (edges[i + 1] - edges[i]).toFixed(2) + 'px"' +
      ' data-shown="' + escapeHtml(lineTextOf(svg, i ? edges[i] : -Infinity, i + 2 < edges.length ? edges[i + 1] : Infinity)) + '"' +
      ' data-inner-start="' + tok.innerStart + '" data-inner-end="' + tok.innerEnd + '" data-focus-offset="' + tok.innerStart + '"' + pieceRange(tok, i, edges.length - 1) + '>' +
        '<span style="margin-left:' + (-edges[i]).toFixed(2) + 'px">' + svgPlaceholder(svg) + '</span></span>';
  }
  return out;
}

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
    var hit = referenceAt(raw, offset);
    if (hit) hoverHtml = referenceCardHtml(hit.ref);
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

import { EditorConfig, EditorDefaults, escapeHtml, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge, formatCompileErrorMessage } from './wasm-bridge.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstScopeEvaluator } from './scope.js';
import { closeFileViewer, isActionAllowed, isViewerFile, openFileViewer } from './file-viewer.js';
import { rememberCursor, saveDirectoryHandle } from './session-store.js';
import { icon } from './icons.js';
import { setTheme, themeSvgColors } from './theme.js';

TypstWYSIWYGEditor.prototype.promptImagePasteUpload = function(fileOrBlob) {
  var self = this;
  var reader = new FileReader();
  reader.onload = function() {
    self.pendingImageDataUrl = reader.result;
    var modal = document.getElementById('imagePasteModal');
    var nameInput = document.getElementById('imagePasteNameInput');
    var defaultName = (fileOrBlob.name && fileOrBlob.name !== 'image.png')
      ? fileOrBlob.name
      : (EditorConfig.files.defaultPastedImagePrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultPastedImageExt);
    nameInput.value = defaultName;
    modal.classList.add('open');
    setTimeout(function() {
      nameInput.focus();
      nameInput.select();
    }, EditorConfig.overlays.modalFocusDelayMs);
  };
  reader.readAsDataURL(fileOrBlob);
};

TypstWYSIWYGEditor.prototype.confirmImagePasteUpload = function() {
  var modal = document.getElementById('imagePasteModal');
  var nameInput = document.getElementById('imagePasteNameInput');
  var imgName = (nameInput.value || (EditorConfig.files.defaultPastedImagePrefix + '1' + EditorConfig.files.defaultPastedImageExt)).trim();
  if (imgName.indexOf('.') === -1) {
    imgName += EditorConfig.files.defaultPastedImageExt;
  }
  if (this.pendingImageDataUrl) {
    // #image paths resolve relative to the file that contains them, so store
    // the upload next to the active file and reference it relatively.
    var activePath = TypstVFS.normalizePath(TypstVFS.activeFile || '');
    var activeDir = activePath.indexOf('/') !== -1 ? activePath.slice(0, activePath.lastIndexOf('/') + 1) : '';
    var relName = TypstVFS.normalizePath(imgName);
    TypstVFS.putFile(activeDir + relName, this.pendingImageDataUrl, 'image');
    this.pendingImageDataUrl = null;
    modal.classList.remove('open');
    this.scheduleAutosave();
    this.updateSidebarPanes();
    this.insertTextAtCursors('#image("' + relName + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
    showToast('Added ' + imgName + ' to workspace');
    this.hiddenInput.focus();
  }
};

TypstWYSIWYGEditor.prototype.promptNewEntryModal = function(kind) {
  var modal = document.getElementById('newFileModal');
  var input = document.getElementById('newFileNameInput');
  if (!modal || !input) return;
  var isFolder = kind === 'folder';
  document.getElementById('newFileModalTitle').textContent = isFolder ? 'New folder' : 'New file';
  document.getElementById('newFileModalHint').textContent = isFolder
    ? 'Use / to create nested folders.'
    : 'Use / to create the folder path, for example chapters/01/intro.typ.';
  input.placeholder = isFolder ? 'chapters/01' : 'chapters/01/intro.typ';
  input.value = isFolder ? '' : (EditorConfig.files.defaultNewSectionPrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultNewSectionExt);
  modal.dataset.entryKind = isFolder ? 'folder' : 'file';
  modal.classList.add('open');
  setTimeout(function() {
    input.focus();
    if (isFolder) {
      input.select();
    } else {
      var val = input.value;
      var lastSlash = val.lastIndexOf('/');
      var dotIdx = val.lastIndexOf('.');
      var selEnd = dotIdx > lastSlash ? dotIdx : val.length;
      input.setSelectionRange(0, selEnd);
    }
  }, EditorConfig.overlays.modalFocusDelayMs);
};

TypstWYSIWYGEditor.prototype.promptNewFileModal = function() {
  this.promptNewEntryModal('file');
};

TypstWYSIWYGEditor.prototype.createNewWorkspaceFile = async function(rawName) {
  var clean = TypstVFS.normalizePath(rawName);
  if (!clean) return;
  if (clean.split('/').pop().indexOf('.') === -1) clean += EditorConfig.files.defaultNewSectionExt;
  if (!TypstVFS.files[clean]) {
    var content = /\.typ$/i.test(clean) ? EditorDefaults.snippets.newSectionContent : '';
    try {
      await TypstVFS.createNativeFile(clean, content);
      if (TypstVFS.directoryHandle) await saveDirectoryHandle(TypstVFS.directoryHandle);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        showToast('Choose a folder to create the file.');
        return;
      }
      console.warn('Could not create the file:', err);
      showToast('Could not create ' + clean + ': ' + (err.message || err));
      return;
    }
  }
  this.switchToFile(clean);
  TypstCompletionEngine.syncAllWorkspaceFiles().catch(function() {});
  this.scheduleAutosave();
  this.scheduleSessionSave();
  showToast('Created ' + clean);
};

TypstWYSIWYGEditor.prototype.createNewWorkspaceFolder = async function(rawName) {
  var clean = TypstVFS.normalizePath(rawName);
  if (!clean) return;
  try {
    await TypstVFS.createNativeFolder(clean);
    if (TypstVFS.directoryHandle) await saveDirectoryHandle(TypstVFS.directoryHandle);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showToast('Choose a folder to create the new folder.');
      return;
    }
    console.warn('Could not create the folder:', err);
    showToast('Could not create ' + clean + ': ' + (err.message || err));
    return;
  }
  this.openSidebarTab('files');
  this.updateSidebarPanes();
  this.scheduleSessionSave();
  showToast('Created ' + clean);
};

TypstWYSIWYGEditor.prototype.renameWorkspaceFile = async function(oldName) {
  var newName = window.prompt('Rename file', oldName);
  if (newName === null) return;
  var clean = TypstVFS.normalizePath(newName);
  if (!clean || clean === oldName) return;
  var oldBase = oldName.split('/').pop();
  var extension = (oldBase.match(/\.[^.]+$/) || ['.typ'])[0];
  if (clean.split('/').pop().indexOf('.') === -1) clean += extension;
  try {
    var renamed = await TypstVFS.renameWorkspaceFile(oldName, clean);
    var oldPattern = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var pathPattern = new RegExp('(["\\\'])' + oldPattern + '(["\\\'])', 'g');
    Object.keys(TypstVFS.files).forEach(function(name) {
      var entry = TypstVFS.files[name];
      if (entry.kind === 'text' && name !== TypstVFS.activeFile) {
        entry.content = entry.content.replace(pathPattern, function(match, openQuote, closeQuote) {
          return openQuote + renamed + closeQuote;
        });
        TypstVFS.markFileChanged(name);
      }
    });
    if (TypstVFS.activeFile === oldName) {
      this.rawSource = this.rawSource.replace(pathPattern, function(match, openQuote, closeQuote) {
        return openQuote + renamed + closeQuote;
      });
      TypstVFS.activeFile = renamed;
      var labelEl = document.getElementById('activeFileNameLabel');
      if (labelEl) labelEl.textContent = renamed;
      if (this._sourceCm) {
        this._sourceCm.destroy();
        this._sourceCm = null;
      }
      this.render();
    } else {
      this.render(false, { forceCompile: true });
    }
    TypstWasmBridge.invalidateSnippetCache();
    TypstWasmBridge.invalidateDocumentCache();
    TypstCompletionEngine.syncAllWorkspaceFiles().catch(function() {});
    this.updateSidebarPanes();
    this.scheduleAutosave();
    this.scheduleSessionSave();
    showToast('Renamed to ' + renamed);
  } catch (err) {
    console.warn('Rename failed:', err);
    showToast('Could not rename: ' + (err.message || err));
  }
};

TypstWYSIWYGEditor.prototype.switchToFile = function(fileName, opts) {
  var fObj = TypstVFS.getFile(fileName);
  // Only Typst documents open in the editor; everything else has no preview.
  if (fObj && isViewerFile(fObj)) {
    openFileViewer(this, fObj.name);
    return;
  }
  closeFileViewer();
  if (!fObj || fObj.kind !== 'text') return;
  rememberCursor(TypstVFS.activeFile, this.cursors[0]?.head);
  if (!opts || !opts.skipSync) {
    this.syncToVFS();
    this.flushAutosave();
  }
  this.scheduleSessionSave();
  this.destroyActiveInlineCm();
  if (this._sourceCm) {
    this._sourceCm.destroy();
    this._sourceCm = null;
  }
  TypstVFS.activeFile = fObj.name;
  var labelEl = document.getElementById('activeFileNameLabel');
  if (labelEl) labelEl.textContent = fObj.name;
  this.rawSource = fObj.content;
  this.restoreCursor();
  this.undoStack = [];
  this.redoStack = [];
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._lastThumbsSig = null;
  TypstWasmBridge.resetForFileSwitch();
  this.render(false);
  this.scrollCursorIntoView();
  this.updateSidebarPanes();
  this.scheduleSessionSave();
};

TypstWYSIWYGEditor.prototype.openSidebarTab = function(tabName, forceOpen) {
  if (forceOpen !== false) this.toggleSidebar(true);
  var tabs = document.querySelectorAll('.sidebar-tab');
  var panes = document.querySelectorAll('.sidebar-pane');
  for (var i = 0; i < tabs.length; i++) {
    var selected = tabs[i].getAttribute('data-side-tab') === tabName;
    tabs[i].classList.toggle('active', selected);
    tabs[i].setAttribute('aria-selected', selected ? 'true' : 'false');
    tabs[i].tabIndex = selected ? 0 : -1;
  }
  for (var j = 0; j < panes.length; j++) {
    panes[j].classList.toggle('active', panes[j].id === 'sidePane-' + tabName);
  }
  this.updateSidebarPanes();
  if (tabName === 'files') {
    var self = this;
    requestAnimationFrame(function() { self.updateFileActiveIndicator(false); });
  }
  this.scheduleSessionSave();
};

TypstWYSIWYGEditor.prototype.toggleSidebar = function(forceOpen) {
  var sb = document.getElementById('leftSidebar');
  if (!sb) return;
  var isOpen = forceOpen !== undefined ? forceOpen : !sb.classList.contains('open');
  sb.classList.toggle('open', isOpen);
  sb.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  requestAnimationFrame(function() {
    document.querySelector('.sidebar-tabs')?.dispatchEvent(new Event('segmented:refresh'));
  });
  if (this.workspaceEl) {
    this.workspaceEl.classList.toggle('sidebar-open', isOpen);
  }
  this.updateResponsiveScale();
  this.updateSidebarPanes();
  if (isOpen) {
    var self = this;
    requestAnimationFrame(function() { self.updateFileActiveIndicator(false); });
  }
  this.scheduleSessionSave();
};
TypstWYSIWYGEditor.prototype.jumpToSourceLocation = function(offset, fileName) {
  if (fileName && fileName !== TypstVFS.activeFile && TypstVFS.getFile(fileName)) {
    this.switchToFile(fileName);
    if (TypstVFS.activeFile !== TypstVFS.getFile(fileName).name) return;
  }
  var len = this.rawSource.length;
  var off = Math.max(0, Math.min(len, parseInt(offset, 10) || 0));
  this.cursors = [{ anchor: off, head: off, preferredX: null }];
  this.destroyActiveInlineCm();
  if (this.viewMode === 'source') {
    if (this._sourceCm) {
      this._sourceCm.setSelection(off, off);
      this._sourceCm.focus();
    }
    return;
  }
  if (this.viewMode === 'svg') {
    this.setViewMode('wysiwyg');
  }
  this.render(true);
  try {
    var pos = this.cursorEngine.sourceToVisualPosition(off);
    if (pos && isFinite(pos.y)) {
      this.workspaceEl.scrollTo({
        top: Math.max(0, pos.y * (this.cursorEngine.scale || 1) - EditorConfig.overlays.scrollTopOffsetOutlinePx),
        behavior: 'smooth'
      });
    }
  } catch (err) {
    console.warn('jumpToSourceLocation scroll failed:', err);
  }
  if (this.hiddenInput) this.hiddenInput.focus();
};


TypstWYSIWYGEditor.prototype.getActivePageIndex = function() {
  var head = this.cursors[0] ? this.cursors[0].head : 0;
  var starts = this.getPageStartOffsets();
  var activeIdx = 0;
  for (var i = 0; i < starts.length; i++) {
    if (head >= starts[i]) {
      activeIdx = i;
    } else {
      break;
    }
  }
  return activeIdx;
};

TypstWYSIWYGEditor.prototype.updateThumbSelectionUi = function() {
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (!thumbsPane) return;

  var activePageIdx = this.getActivePageIndex();
  var cards = thumbsPane.querySelectorAll('.thumb-card[data-thumb-page]');
  for (var i = 0; i < cards.length; i++) {
    var p = parseInt(cards[i].getAttribute('data-thumb-page'), 10);
    cards[i].classList.toggle('active', p === activePageIdx);
    cards[i].classList.toggle('selected', this.selectedThumbPages.has(p));
  }

  var existingBar = document.getElementById('thumbsExportBar');
  var selCount = this.selectedThumbPages.size;
  if (selCount > 1) {
    var barHtml =
      '<span class="thumbs-export-count">' + selCount + ' pages selected</span>' +
      '<div class="thumbs-export-actions">' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="pdf" title="Export selected pages as PDF">PDF</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="svg" title="Export selected pages as SVG">SVG</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="clear" title="Clear selection" aria-label="Clear selection">' + icon('close') + '</button>' +
      '</div>';
    if (!existingBar) {
      var bar = document.createElement('div');
      bar.id = 'thumbsExportBar';
      bar.className = 'thumbs-sticky-export';
      bar.innerHTML = barHtml;
      thumbsPane.insertBefore(bar, thumbsPane.firstChild);
    } else {
      existingBar.innerHTML = barHtml;
    }
  } else if (existingBar && existingBar.parentNode) {
    existingBar.parentNode.removeChild(existingBar);
  }
};

TypstWYSIWYGEditor.prototype.exportSelectedPages = async function(format) {
  var indices = Array.from(this.selectedThumbPages);
  if (indices.length < 2) {
    showToast('Select 2 or more pages with ⌘+Click or ⇧+Click first');
    return;
  }
  var prefix = EditorConfig.files.selectedPagesExportPrefix;
  if (format === 'svg') {
    try {
      var combinedSvg = TypstWasmBridge.exportSelectedPagesSvg(indices);
      this.downloadBlob(
        new Blob([combinedSvg], { type: 'image/svg+xml;charset=utf-8' }),
        prefix + '.svg'
      );
      showToast('Exported ' + indices.length + ' selected pages as SVG');
    } catch (err) {
      console.error('Selected pages SVG export failed:', err);
      showToast('Selected SVG export error: ' + (err.message || err));
    }
    return;
  }

  try {
    showToast('Exporting ' + indices.length + ' selected pages to PDF…');
    var pdfBytes = await TypstWasmBridge.exportSelectedPagesPdf(indices);
    this.downloadBlob(new Blob([pdfBytes], { type: 'application/pdf' }), prefix + '.pdf');
    showToast('Exported ' + indices.length + ' selected pages as PDF');
  } catch (err) {
    console.error('Selected pages PDF export failed:', err);
    showToast('Selected PDF export error: ' + formatCompileErrorMessage(err, this.rawSource, TypstVFS.activeFile));
  }
};

// Page SVGs are heavy to parse, so show spinners first and add one per frame.
TypstWYSIWYGEditor.prototype.fillThumbnails = function(pane, pageSvgs) {
  var self = this;
  var token = this._thumbToken = (this._thumbToken || 0) + 1;
  var spinner = '<span class="thumb-spinner" role="status" aria-label="Loading page"></span>';
  if (pageSvgs.length === 0) {
    pane.innerHTML = '<div class="side-empty">' + spinner + '<span>Rendering pages…</span></div>';
    return;
  }
  // Keep the old thumbnails on screen while an edit re-renders them.
  if (pane.querySelectorAll('.thumb-card').length !== pageSvgs.length) {
    var ratio = (TypstWasmBridge.pageWidthPt || 595) + ' / ' + (TypstWasmBridge.pageHeightPt || 842);
    pane.innerHTML = pageSvgs.map(function(_s, p) {
      return '<div class="thumb-card" data-thumb-page="' + p + '" title="Click to go to page ' + (p + 1) + '. ⌘-click or ⇧-click to select several.">' +
        '<div class="thumb-preview thumb-loading" style="aspect-ratio:' + ratio + '">' + spinner + '</div>' +
        '<div class="thumb-label">' + (p + 1) + '</div>' +
      '</div>';
    }).join('');
  }
  var previews = pane.querySelectorAll('.thumb-preview');
  var next = 0;
  var step = function() {
    if (token !== self._thumbToken || next >= pageSvgs.length) return;
    var el = previews[next];
    el.innerHTML = themeSvgColors(pageSvgs[next]);
    el.classList.remove('thumb-loading');
    el.style.aspectRatio = '';
    next++;
    // A timeout after the frame lets the browser paint before the next page.
    requestAnimationFrame(function() { setTimeout(step, 0); });
  };
  requestAnimationFrame(function() { setTimeout(step, 0); });
};

TypstWYSIWYGEditor.prototype.updateSidebarPanes = function() {
  var sb = document.getElementById('leftSidebar');
  if (!sb || !sb.classList.contains('open')) return;

  // 1. Real Per-Page Typst WASM SVG Thumbnails (only when Thumbs pane is active)
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (thumbsPane && thumbsPane.classList.contains('active')) {
    var pageSvgs = TypstWasmBridge.getPageSvgs();
    var svgSig = pageSvgs.length + ':' + pageSvgs.map(function(s) { return s.length; }).join(',');
    if (this._lastThumbsSig !== svgSig) {
      this._lastThumbsSig = svgSig;
      this.fillThumbnails(thumbsPane, pageSvgs);
    }
    this.updateThumbSelectionUi();
  }

  // 2. Document outline and quick file switch (only when Outline pane is active)
  var outlinePane = document.getElementById('sidePane-outline');
  if (outlinePane && outlinePane.classList.contains('active') && this.lastCompile) {
    var items = this.lastCompile.outline || [];
    var outlineStructSig = items.map(function(it) {
      return it.kind + ':' + (it.level || 0);
    }).join('|');
    if (this._outlineStructSig !== outlineStructSig) {
      this._outlineStructSig = outlineStructSig;
      var oHtml = '';
      if (items.length === 0) {
        oHtml += '<div class="side-empty">' + icon('outline', 'side-empty-icon') +
          '<span>Headings, figures and tables appear here as you add them.</span></div>';
      } else {
        oHtml += '<nav class="outline-list" aria-label="Document outline">';
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var isHeading = it.kind === 'heading';
          var cls = isHeading ? ('outline-lvl-' + Math.min(3, it.level || 1)) : ('outline-kind outline-kind-' + it.kind);
          var kindIcon = isHeading ? '' : icon(it.kind === 'table' ? 'table' : (it.kind === 'equation' ? 'equation' : 'image'), 'outline-kind-icon');
          oHtml += '<button type="button" class="outline-item outline-entering ' + cls + '" data-outline-offset="' + it.offset + '" style="--outline-index:' + Math.min(i, 10) + '" title="' + escapeHtml(it.title) + '">' +
            kindIcon +
            '<span class="outline-title">' + escapeHtml(it.title) + '</span></button>';
        }
        oHtml += '</nav>';
      }
      outlinePane.innerHTML = oHtml;
    } else {
      var existingItems = outlinePane.querySelectorAll('.outline-item[data-outline-offset]');
      for (var ei = 0; ei < existingItems.length && ei < items.length; ei++) {
        var curEl = existingItems[ei];
        var nextItem = items[ei];
        curEl.classList.remove('outline-entering');
        var nextOffStr = String(nextItem.offset);
        if (curEl.getAttribute('data-outline-offset') !== nextOffStr) {
          curEl.setAttribute('data-outline-offset', nextOffStr);
        }
        var titleSpan = curEl.querySelector('.outline-title');
        if (titleSpan && titleSpan.textContent !== nextItem.title) {
          titleSpan.textContent = nextItem.title;
        }
      }
    }
    var outlineItems = outlinePane.querySelectorAll('[data-outline-offset]');
    var activeOutlineIndex = -1;
    var head = this.cursors[0] ? this.cursors[0].head : 0;
    for (var oi = 0; oi < outlineItems.length; oi++) {
      var itemOffset = parseInt(outlineItems[oi].getAttribute('data-outline-offset'), 10);
      if (itemOffset <= head) {
        activeOutlineIndex = oi;
      } else break;
    }
    for (var aj = 0; aj < outlineItems.length; aj++) {
      var isActive = aj === activeOutlineIndex;
      outlineItems[aj].classList.toggle('active', isActive);
      outlineItems[aj].setAttribute('aria-current', isActive ? 'true' : 'false');
    }
  }

  // 3. Errors & Warnings Panel (only when Errors pane is active)
  var errHost = document.getElementById('errorsListHost');
  var errorsPane = document.getElementById('sidePane-errors');
  if (errHost && (!errorsPane || errorsPane.classList.contains('active'))) {
    var allDiags = TypstWasmBridge.getAllDiagnostics();
    var errSignature = TypstVFS.activeFile + '|' + allDiags.map(function(d) {
      return [d.severity, d.file, d.offset, d.message, d.hint].join(':');
    }).join('|');
    if (this._errorsSignature !== errSignature) {
      this._errorsSignature = errSignature;
      if (allDiags.length === 0) {
        errHost.innerHTML = '<div class="side-empty side-empty-ok">' + icon('check', 'side-empty-icon') + '<span>No errors or warnings. Your document compiles cleanly.</span></div>';
      } else {
        errHost.innerHTML = allDiags.map(function(d) {
          var sev = d.severity === 'warning' ? 'warning' : 'error';
          var sevLabel = sev === 'warning' ? 'Warning' : 'Error';
          var targetFile = d.file || TypstVFS.activeFile;
          var showFileTag = Boolean(targetFile && targetFile !== TypstVFS.activeFile);
          return (
            '<button type="button" class="err-panel-card ' + sev + '" data-severity="' + sev + '" data-err-jump-offset="' + (d.offset || 0) + '" data-err-jump-file="' + escapeHtml(targetFile) + '">' +
              '<div class="err-panel-msg">' + escapeHtml(d.message) + '</div>' +
              (d.hint ? '<div class="err-panel-hint">' + escapeHtml(d.hint) + '</div>' : '') +
              '<div class="err-panel-meta">' +
                '<span class="err-sev-pill ' + sev + '">' + sevLabel + '</span>' +
                (showFileTag ? '<span class="err-file-tag">' + escapeHtml(targetFile) + '</span>' : '') +
                '<span class="err-jump-cue">' + icon('chevron') + '</span>' +
              '</div>' +
            '</button>'
          );
        }).join('');
      }
    }
  }

  // 4. Hierarchical workspace file tree with sliding active indicator (only when Files pane is active)
  var fileListEl = document.getElementById('fileTreeList');
  var filesPane = document.getElementById('sidePane-files');
  if (fileListEl && (!filesPane || filesPane.classList.contains('active'))) {
    fileListEl.classList.add('file-tree-list');
    var fileTreeSignature = Object.keys(TypstVFS.directories || {}).sort().join('|') + '|' + Object.keys(TypstVFS.files).sort().map(function(p) {
      return p + ':' + TypstVFS.files[p].kind;
    }).join('|');
    var sameTree = this._fileTreeSignature === fileTreeSignature && Boolean(fileListEl.querySelector('#fileActiveIndicator'));
    if (sameTree) {
      var currentRows = fileListEl.querySelectorAll('[data-vfs-file]');
      for (var cr = 0; cr < currentRows.length; cr++) {
        currentRows[cr].classList.toggle('active', currentRows[cr].getAttribute('data-vfs-file') === TypstVFS.activeFile);
      }
      this.updateFileActiveIndicator(true);
    } else {
      this._fileTreeSignature = fileTreeSignature;
      var root = { dirs: {}, files: [] };
      function ensureNode(path) {
        var node = root;
        if (!path) return node;
        var parts = path.split('/');
        for (var i = 0; i < parts.length; i++) {
          if (!node.dirs[parts[i]]) node.dirs[parts[i]] = { dirs: {}, files: [] };
          node = node.dirs[parts[i]];
        }
        return node;
      }
      Object.keys(TypstVFS.directories || {}).forEach(function(dir) {
        if (dir) ensureNode(dir);
      });
      Object.keys(TypstVFS.files).forEach(function(path) {
        var parts = path.split('/');
        var fileName = parts.pop();
        ensureNode(parts.join('/')).files.push({ name: fileName, path: path, entry: TypstVFS.files[path] });
      });
      var menuSeq = 0;
      function renderTree(node, depth) {
        var html = '';
        var dirNames = Object.keys(node.dirs).sort();
        for (var d = 0; d < dirNames.length; d++) {
          var dirName = dirNames[d];
          html += '<div class="file-tree-folder" style="--tree-depth:' + depth + '">' + icon('folder') + '<span>' + escapeHtml(dirName) + '</span></div>';
          html += renderTree(node.dirs[dirName], depth + 1);
        }
        node.files.sort(function(a, b) { return a.name.localeCompare(b.name); });
        for (var f = 0; f < node.files.length; f++) {
          var item = node.files[f];
          var isAct = item.path === TypstVFS.activeFile;
          var menuId = 'fileMenu-' + (++menuSeq);
          var triggerId = menuId + '-trigger';
          html += '<div class="file-row' + (isAct ? ' active' : '') + '" data-vfs-file="' + escapeHtml(item.path) + '" style="--tree-depth:' + depth + '">' +
            '<span class="file-row-name">' + icon(item.entry.kind === 'image' ? 'image' : 'file') + '<span title="' + escapeHtml(item.path) + '">' + escapeHtml(item.name) + '</span></span>' +
            '<button type="button" class="side-icon-btn file-menu-trigger" id="' + triggerId + '" data-file-menu="' + escapeHtml(item.path) + '" aria-label="Actions for ' + escapeHtml(item.name) + '" aria-haspopup="menu" aria-expanded="false" popovertarget="' + menuId + '">' + icon('more') + '</button>' +
            '<div class="side-popover" id="' + menuId + '" popover="auto">' +
              '<div focusgroup="menu nomemory" aria-labelledby="' + triggerId + '">' +
                '<button type="button" class="side-menu-item" data-vfs-rename="' + escapeHtml(item.path) + '">' + icon('rename') + '<span>Rename</span></button>' +
                '<button type="button" class="side-menu-item" data-vfs-download="' + escapeHtml(item.path) + '">' + icon('download') + '<span>Download</span></button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }
        return html;
      }
      var treeBody = renderTree(root, 0);
      fileListEl.innerHTML = treeBody
        ? ('<div class="file-active-indicator" id="fileActiveIndicator" aria-hidden="true"></div>' + treeBody)
        : '<div class="side-empty">' + icon('files', 'side-empty-icon') + '<span>No files yet. Create or upload one.</span></div>';
      this.updateFileActiveIndicator(false);
    }
  }

  // 5. Universe Packages (only when Packages pane is active)
  var pkgPane = document.getElementById('sidePane-packages');
  if (pkgPane && pkgPane.classList.contains('active')) {
    if (TypstUniverseRegistry.isStale() && !TypstUniverseRegistry.loading) {
      var selfPkg = this;
      TypstUniverseRegistry.fetchRegistry(function() { selfPkg.renderUniversePackageList(); });
    }
    this.renderUniversePackageList();
  }
};

TypstWYSIWYGEditor.prototype.renderUniversePackageList = function() {
  var pkgListEl = document.getElementById('pkgInstalledList');
  if (!pkgListEl) return;
  var searchInput = document.getElementById('pkgSearchInput');
  var statusEl = document.getElementById('pkgRegistryStatus');
  var query = searchInput ? searchInput.value.trim() : '';
  if (!TypstUniverseRegistry.loaded) {
    pkgListEl.innerHTML = '';
    return;
  }
  // The full list is large; only rebuild it when the query or index changes.
  var pkgSig = query + '|' + TypstUniverseRegistry.packages.length;
  if (this._pkgListSig === pkgSig && pkgListEl.childElementCount > 0) return;
  this._pkgListSig = pkgSig;
  var results = TypstUniverseRegistry.search(query);
  if (statusEl) {
    statusEl.textContent = query
      ? (results.length + ' of ' + TypstUniverseRegistry.packages.length + ' packages')
      : (TypstUniverseRegistry.packages.length + ' packages');
  }
  if (results.length === 0) {
    pkgListEl.innerHTML = '<div class="side-empty"><span>No packages match “' + escapeHtml(query) + '”.</span></div>';
    return;
  }
  var pHtml = '';
  for (var k = 0; k < results.length; k++) {
    var pkg = results[k];
    pHtml +=
      '<button type="button" class="pkg-row" data-pkg-insert="' + escapeHtml(pkg.spec) + '" title="Add #import &quot;' + escapeHtml(pkg.spec) + '&quot; to the top of the file">' +
        '<span class="pkg-row-text">' +
          '<span class="pkg-row-name">' + escapeHtml(pkg.name) + '<span class="pkg-row-ver">' + escapeHtml(pkg.version) + '</span></span>' +
          '<span class="pkg-row-desc">' + escapeHtml(pkg.description) + '</span>' +
        '</span>' +
        '<span class="pkg-row-add">Import</span>' +
      '</button>';
  }
  pkgListEl.innerHTML = pHtml;
};

TypstWYSIWYGEditor.prototype.updateFileActiveIndicator = function(animate) {
  var fileListEl = document.getElementById('fileTreeList');
  if (!fileListEl) return;
  var indicator = fileListEl.querySelector('#fileActiveIndicator');
  var activeRow = fileListEl.querySelector('.file-row.active');
  if (!indicator || !activeRow || activeRow.offsetHeight <= 0) {
    fileListEl.classList.remove('has-indicator');
    if (indicator) indicator.style.opacity = '0';
    return;
  }
  if (!animate) fileListEl.classList.add('is-resizing');
  fileListEl.style.setProperty('--file-indicator-y', activeRow.offsetTop + 'px');
  fileListEl.style.setProperty('--file-indicator-h', activeRow.offsetHeight + 'px');
  indicator.style.opacity = '1';
  fileListEl.classList.add('has-indicator');
  if (!animate) {
    void fileListEl.offsetWidth;
    fileListEl.classList.remove('is-resizing');
  }
};

TypstWYSIWYGEditor.prototype.updateResponsiveScale = function() {
  if (!this.workspaceEl || !this.pageEl || !this.scaleStageEl) return;
  var wsClientW = this.workspaceEl.clientWidth;
  if (wsClientW <= 0) return;
  var pageBaseW = EditorConfig.page.widthPx;
  var scaleKey = wsClientW + '|' + pageBaseW + '|' + (this.zoomFactor === null ? 'fit' : this.zoomFactor) + '|' + this.viewMode;
  if (this._lastScaleKey === scaleKey) {
    this.syncScaleStageHeight();
    return;
  }
  this._lastScaleKey = scaleKey;
  var workspaceStyle = window.getComputedStyle(this.workspaceEl);
  var workspaceGutter = (parseFloat(workspaceStyle.paddingLeft) || 0) + (parseFloat(workspaceStyle.paddingRight) || 0);
  var availW = Math.max(120, wsClientW - workspaceGutter);
  this.pageEl.style.width = pageBaseW + 'px';

  var fitScale = availW < pageBaseW
    ? Math.max(EditorConfig.page.minScale, +(availW / pageBaseW).toFixed(3))
    : 1;
  var scale = this.zoomFactor !== null ? this.zoomFactor : fitScale;
  this.cursorEngine.scale = scale;

  this.scaleStageEl.style.width = Math.round(pageBaseW * scale) + 'px';
  this.pageEl.style.transform = scale !== 1 ? ('scale(' + scale + ')') : 'none';
  this.syncScaleStageHeight();

  var zoomInput = document.getElementById('zoomInput');
  if (zoomInput && document.activeElement !== zoomInput) zoomInput.value = Math.round(scale * 100) + '%';

  if (this.viewMode === 'wysiwyg') {
    this.cursorEngine.buildVisualLines();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
  }  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
};

TypstWYSIWYGEditor.prototype.updateFooterStats = function() {
  var total = Math.max(1, TypstWasmBridge.pageCount || 1);
  var cur = Math.min(total, this.getActivePageIndex() + 1);
  var pageInput = document.getElementById('footerPageInput');
  var pageTotal = document.getElementById('footerPageTotal');
  if (pageInput && pageTotal) {
    if (document.activeElement !== pageInput) {
      pageInput.value = String(cur);
    }
    pageInput.style.width = Math.max(2, String(cur).length + 0.6) + 'ch';
    pageTotal.textContent = 'of ' + total;
  } else {
    var pageEl = document.getElementById('footerPageInfo');
    if (pageEl) pageEl.textContent = 'Page ' + cur + ' of ' + total;
  }
  var wordEl = document.getElementById('footerWordCount');
  if (wordEl) {
    var src = this.rawSource || '';
    var countWords = function(text) {
      var trimmed = (text || '').trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    var totalWords = countWords(src);
    var selectedWords = 0;
    var hasSelection = false;
    var cursors = this.cursors || [];
    for (var i = 0; i < cursors.length; i++) {
      var anchor = Math.max(0, Math.min(src.length, cursors[i].anchor | 0));
      var head = Math.max(0, Math.min(src.length, cursors[i].head | 0));
      if (anchor !== head) {
        hasSelection = true;
        selectedWords += countWords(src.slice(Math.min(anchor, head), Math.max(anchor, head)));
      }
    }
    if (hasSelection) {
      wordEl.textContent = selectedWords + ' of ' + totalWords + (totalWords === 1 ? ' word' : ' words');
    } else {
      wordEl.textContent = totalWords + (totalWords === 1 ? ' word' : ' words');
    }
  }
};

TypstWYSIWYGEditor.prototype.insertTable = function(rows, cols) {
  var rCount = Math.max(1, parseInt(rows, 10) || 2);
  var cCount = Math.max(1, parseInt(cols, 10) || 2);
  var cells = [];
  for (var c = 1; c <= cCount; c++) {
    cells.push('[Header ' + c + ']');
  }
  for (var r = 2; r <= rCount; r++) {
    for (var cc = 1; cc <= cCount; cc++) {
      cells.push('[Cell ' + r + ',' + cc + ']');
    }
  }
  var snippet = '\n#table(columns: ' + cCount + ', ' + cells.join(', ') + ')\n';
  var cur = this.cursors[0] || { anchor: 0, head: 0 };
  var from = Math.min(cur.anchor, cur.head);
  var to = Math.max(cur.anchor, cur.head);
  var firstCellOffset = from + snippet.indexOf('[Header 1]') + 1;
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, from) + snippet + this.rawSource.slice(to);
  this.cursors = [{ anchor: firstCellOffset, head: firstCellOffset + 'Header 1'.length, preferredX: null }];
  this.render();
  showToast('Inserted ' + rCount + ' × ' + cCount + ' table');
};

TypstWYSIWYGEditor.prototype.downloadBlob = function(blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function() { URL.revokeObjectURL(url); }, EditorConfig.overlays.urlRevokeDelayMs);
};

TypstWYSIWYGEditor.prototype.jumpToPage = function(pageNumber) {
  var total = Math.max(1, TypstWasmBridge.pageCount || 1);
  var pageIdx = Math.max(0, Math.min(total - 1, (parseInt(pageNumber, 10) || 1) - 1));
  if (this.viewMode === 'svg') {
    var cards = this.contentEl ? this.contentEl.querySelectorAll('.svg-page-card') : [];
    if (cards[pageIdx] && cards[pageIdx].scrollIntoView) {
      cards[pageIdx].scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    var svgStarts = this.getPageStartOffsets();
    var svgOff = svgStarts[pageIdx] !== undefined ? svgStarts[pageIdx] : 0;
    this.cursors = [{ anchor: svgOff, head: svgOff, preferredX: null }];
    this.updateFooterStats();
    this.updateThumbSelectionUi();
    return;
  }
  var starts = this.getPageStartOffsets();
  var targetOff = starts[pageIdx] !== undefined ? starts[pageIdx] : 0;
  this.jumpToSourceLocation(targetOff, TypstVFS.activeFile);
};

TypstWYSIWYGEditor.prototype.updateToolbarActiveStates = function() {
  if (this._ui && this._ui.syncDocTitle) this._ui.syncDocTitle();
  var c = this.cursors[0] || { anchor: 0, head: 0 };
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var head = c.head;
  var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, head - 1)) + 1;
  var lEnd = this.rawSource.indexOf('\n', head);
  if (lEnd === -1) lEnd = this.rawSource.length;
  var lineStr = this.rawSource.slice(lStart, lEnd);

  var scope = (this.lastCompile && this.lastCompile.scope) || null;
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var textRules = (scope && scope.setRules && scope.setRules.text) || {};
  var isJustifyRule = Boolean(parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true'));
  var isDoubleSpace = Boolean(scope && scope.vars && scope.vars['double-space'] && scope.vars['double-space'].value === true);
  var pageRules = (scope && scope.setRules && scope.setRules.page) || {};
  var paperVal = pageRules.paper && pageRules.paper.value ? String(pageRules.paper.value).toLowerCase() : (pageRules.width ? 'custom' : 'a4');
  var marginVal = pageRules.margin ? String(pageRules.margin.css || pageRules.margin.value || '').trim() : '';
  var leadingVal = parRules.leading && parRules.leading.css ? String(parRules.leading.css) : '0.65em';

  var isH1 = /^\s*=\s+/.test(lineStr);
  var isH2 = /^\s*==\s+/.test(lineStr);
  var isH3 = /^\s*===\s+/.test(lineStr);
  var isH4 = /^\s*====\s+/.test(lineStr);
  var isH5 = /^\s*=====\s+/.test(lineStr);
  var isH6 = /^\s*======\s+/.test(lineStr);
  var isAnyHeading = isH1 || isH2 || isH3 || isH4 || isH5 || isH6;

  var quoteCall = this.findEnclosingFuncCall('quote', head);
  var rectCall = this.findEnclosingFuncCall('rect', head);
  var inCodeBlock = this.isCursorInsideCodeblock(head);

  var blockStyle = isH1 ? 'heading1'
    : (isH2 ? 'heading'
    : (isH3 ? 'heading3'
    : (quoteCall ? 'quote'
    : (rectCall ? 'rect'
    : (inCodeBlock ? 'codeblock' : 'normal-text')))));
  var styleMenu = document.getElementById('menuBlockStyle');
  if (styleMenu) {
    var styleItems = styleMenu.querySelectorAll('.style-item');
    for (var si = 0; si < styleItems.length; si++) {
      var on = styleItems[si].getAttribute('data-action') === blockStyle;
      styleItems[si].classList.toggle('active', on);
      if (on) {
        var styleLabel = document.getElementById('blockStyleLabel');
        if (styleLabel) styleLabel.textContent = styleItems[si].getAttribute('data-label');
      }
    }
  }

  var textCall = this.findEnclosingFuncCall('text', head);
  var textFillActive = false;
  var activeFontSize = '';
  if (textCall && textCall.hasArgs) {
    var tcArgs = TypstScopeEvaluator.parseArgsAndCells(textCall.argsStr, textCall.argsStart + 1, scope);
    if (tcArgs.fill || tcArgs._pos.some(function(p) { return p.type === 'color'; })) {
      textFillActive = true;
    }
    if (tcArgs.size && tcArgs.size.css) {
      activeFontSize = tcArgs.size.css;
    } else {
      var lenPos = tcArgs._pos.find(function(p) { return p.type === 'length'; });
      if (lenPos) activeFontSize = lenPos.css;
    }
  }
  if (!activeFontSize && textRules.size && textRules.size.css) {
    activeFontSize = textRules.size.css;
  }
  var fontSizeInput = document.getElementById('fontSizeInput');
  if (fontSizeInput && document.activeElement !== fontSizeInput && !document.body.classList.contains('scrubbing')) {
    var fsPt = String(activeFontSize || '').match(/^([\d.]+)\s*pt$/);
    var fsVal = fsPt ? String(+(+fsPt[1]).toFixed(1)) : '11';
    fontSizeInput.value = fsVal;
    fontSizeInput.setAttribute('data-value', fsVal);
  }

  var enclAlign = this.findEnclosingAlignAt(head);
  var alignDir = enclAlign ? enclAlign.dir : null;
  var isCenter = alignDir === 'center';
  var isRight = alignDir === 'right';
  var isExplicitLeft = alignDir === 'left';
  var isJustify = isJustifyRule && !isCenter && !isRight && !isExplicitLeft;

  var activeMap = {
    'bullet-list': /^\s*-\s+/.test(lineStr),
    'enum-list': /^\s*\+\s+/.test(lineStr),
    'normal-text': !isAnyHeading && !quoteCall && !rectCall && !inCodeBlock,
    'heading1': isH1,
    'heading': isH2,
    'heading3': isH3,
    'quote': Boolean(quoteCall),
    'rect': Boolean(rectCall),
    'codeblock': inCodeBlock,
    'justify': isJustify,
    'double-space': isDoubleSpace || leadingVal === '1.35em',
    'spacing-single': !isDoubleSpace && leadingVal === '0.65em',
    'spacing-115': leadingVal === '0.8em',
    'spacing-15': leadingVal === '1.05em',
    'page-a4': paperVal === 'a4',
    'page-letter': paperVal === 'us-letter',
    'page-a5': paperVal === 'a5',
    'page-custom': paperVal !== 'a4' && paperVal !== 'us-letter' && paperVal !== 'a5',
    'page-margins-narrow': marginVal === '0.5in',
    'page-margins-normal': marginVal === '1in',
    'page-margins-wide': marginVal === '1.25in',
    'bold': Boolean(this.isCursorInsideDelim('*', from, to)),
    'italic': Boolean(this.isCursorInsideDelim('_', from, to)),
    'code': Boolean(this.isCursorInsideDelim('`', from, to)),
    'underline': Boolean(this.findEnclosingFuncCall('underline', head)),
    'strike': Boolean(this.findEnclosingFuncCall('strike', head)),
    'highlight': Boolean(this.findEnclosingFuncCall('highlight', head)),
    'highlight-color': Boolean(this.findEnclosingFuncCall('highlight', head)),
    'text-color': textFillActive,
    'superscript': Boolean(this.findEnclosingFuncCall('super', head)),
    'subscript': Boolean(this.findEnclosingFuncCall('sub', head)),
    'smallcaps': Boolean(this.findEnclosingFuncCall('smallcaps', head)),
    'align-left': !isCenter && !isRight && !isJustify,
    'center': isCenter,
    'align-right': isRight,
    'mode-wysiwyg': this.viewMode === 'wysiwyg',
    'mode-source': this.viewMode === 'source',
    'mode-svg': this.viewMode === 'svg',
  };

  var actionBtns = document.querySelectorAll('[data-action]');
  for (var i = 0; i < actionBtns.length; i++) {
    var btn = actionBtns[i];
    var act = btn.getAttribute('data-action');
    if (Object.prototype.hasOwnProperty.call(activeMap, act)) {
      var isOn = Boolean(activeMap[act]);
      btn.classList.toggle('active', isOn);
      if (btn.classList.contains('tb-btn') || btn.classList.contains('mode-switch-btn')) {
        btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
      }
    }
  }
};

TypstWYSIWYGEditor.prototype.isCursorInsideDelim = function(delim, from, to) {
  var src = this.rawSource;
  var head = to !== undefined ? to : from;
  var startOff = Math.min(from, head);
  var endOff = Math.max(from, head);
  var lStart = src.lastIndexOf('\n', Math.max(0, startOff - 1)) + 1;
  var lEnd = src.indexOf('\n', endOff);
  if (lEnd === -1) lEnd = src.length;
  var i = lStart;
  while (i < lEnd) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === delim) {
      var close = src.indexOf(delim, i + 1);
      while (close > 0 && src[close - 1] === '\\') {
        close = src.indexOf(delim, close + 1);
      }
      if (close !== -1 && close < lEnd) {
        if (startOff === endOff) {
          if (startOff > i && startOff <= close) return { open: i, close: close };
        } else if (startOff >= i && endOff <= close + 1) {
          return { open: i, close: close };
        }
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return null;
};

TypstWYSIWYGEditor.prototype.findEnclosingFuncCall = function(fnName, offset) {
  var src = this.rawSource;
  var prefixRe = new RegExp('#' + fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=\\s*[(\\[])', 'g');
  var best = null;
  var m;
  while ((m = prefixRe.exec(src)) !== null) {
    if (m.index > offset) break;
    var fc = TypstBidirectionalTranspiler.matchFunctionCallAt(src, m.index, src.length);
    if (!fc || fc.healed) continue;
    if (!fc.hasBody && !fc.hasArgs) continue;
    if (offset >= fc.callStart && offset <= fc.callEnd) {
      best = {
        start: fc.callStart,
        argsStart: fc.argsStart,
        argsEnd: fc.argsEnd,
        argsStr: fc.argsStr,
        hasArgs: fc.hasArgs,
        hasBody: fc.hasBody,
        bodyStart: fc.bodyStart,
        bodyEnd: fc.bodyEnd,
        end: fc.callEnd,
      };
    }
  }
  return best;
};

TypstWYSIWYGEditor.prototype.isCursorInsideFuncCall = function(fnName, offset) {
  return this.findEnclosingFuncCall(fnName, offset);
};

TypstWYSIWYGEditor.prototype.isCursorInsideCodeblock = function(offset) {
  var src = this.rawSource;
  var re = /^```/gm;
  var m;
  var openAt = -1;
  while ((m = re.exec(src)) !== null) {
    if (m.index > offset && openAt === -1) break;
    if (openAt === -1) {
      openAt = m.index;
    } else {
      var closeEnd = m.index + 3;
      if (offset >= openAt && offset <= closeEnd) return true;
      openAt = -1;
    }
  }
  return openAt !== -1 && offset >= openAt;
};

TypstWYSIWYGEditor.prototype.findEnclosingAlignAt = function(offset) {
  var call = this.findEnclosingFuncCall('align', offset);
  if (call && call.hasBody) {
    var alignArg = String(call.argsStr || '').trim().toLowerCase();
    var dir = alignArg.indexOf('center') !== -1 ? 'center'
      : (alignArg.indexOf('right') !== -1 || alignArg.indexOf('end') !== -1 ? 'right'
      : (alignArg.indexOf('left') !== -1 || alignArg.indexOf('start') !== -1 ? 'left' : null));
    if (dir) {
      return {
        start: call.start,
        argsStart: call.argsStart,
        argsEnd: call.argsEnd,
        bodyStart: call.bodyStart,
        bodyEnd: call.bodyEnd,
        end: call.end,
        dir: dir,
        isSetRule: false,
      };
    }
  }

  var src = this.rawSource;
  var setRe = /#set\s+align\(([^)\n]*)\)/g;
  var lastSet = null;
  var sm;
  while ((sm = setRe.exec(src)) !== null) {
    if (sm.index > offset) break;
    var rawDir = sm[1].trim().toLowerCase();
    var sDir = rawDir.indexOf('center') !== -1 ? 'center'
      : (rawDir.indexOf('right') !== -1 || rawDir.indexOf('end') !== -1 ? 'right' : 'left');
    lastSet = {
      start: sm.index,
      end: sm.index + sm[0].length,
      dir: sDir,
      isSetRule: true,
    };
  }
  return lastSet && lastSet.dir !== 'left' ? lastSet : null;
};

TypstWYSIWYGEditor.prototype.isCursorInsideAlign = function(alignVal, offset) {
  var encl = this.findEnclosingAlignAt(offset);
  if (encl && !encl.isSetRule && encl.dir === alignVal) return encl;
  return null;
};

TypstWYSIWYGEditor.prototype.getEffectiveBlockBounds = function(from, to) {
  var src = this.rawSource;
  var len = src.length;
  var startLine = src.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  var endLine = src.indexOf('\n', to);
  if (endLine === -1) endLine = len;

  while (startLine > 0) {
    var prevNl = src.lastIndexOf('\n', startLine - 2);
    var prevStart = prevNl === -1 ? 0 : prevNl + 1;
    var prevText = src.slice(prevStart, startLine - 1).trim();
    if (!prevText || /^#(?:set|let|import|show|include)\b/.test(prevText) || /^=+\s/.test(prevText)) break;
    var curText = src.slice(startLine, src.indexOf('\n', startLine) === -1 ? len : src.indexOf('\n', startLine)).trim();
    if (/^=+\s/.test(curText)) break;
    startLine = prevStart;
  }
  while (endLine < len) {
    var curBlockLine = src.slice(src.lastIndexOf('\n', Math.max(0, endLine - 1)) + 1, endLine).trim();
    if (/^=+\s/.test(curBlockLine)) break;
    var nextNl = src.indexOf('\n', endLine + 1);
    var nextEnd = nextNl === -1 ? len : nextNl;
    var nextText = src.slice(endLine + 1, nextEnd).trim();
    if (!nextText || /^#(?:set|let|import|show|include|align)\b/.test(nextText) || /^=+\s/.test(nextText)) break;
    endLine = nextEnd;
  }
  return { start: startLine, end: endLine };
};

TypstWYSIWYGEditor.prototype.toggleLinePrefix = function(targetPrefix, alternatePrefixes) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var startLine = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  var endLine = this.rawSource.indexOf('\n', to);
  if (endLine === -1) endLine = this.rawSource.length;

  var blockSlice = this.rawSource.slice(startLine, endLine);
  var lines = blockSlice.split('\n');
  var allHaveTarget = true;
  for (var i = 0; i < lines.length; i++) {
    var trimmed = lines[i].replace(/^\s*/, '');
    if (trimmed.length > 0 && trimmed.indexOf(targetPrefix) !== 0) {
      allHaveTarget = false;
      break;
    }
  }

  var newLines = [];
  for (var j = 0; j < lines.length; j++) {
    var ln = lines[j];
    var indentMatch = ln.match(/^(\s*)/);
    var indent = indentMatch ? indentMatch[1] : '';
    var rest = ln.slice(indent.length);
    if (allHaveTarget) {
      if (rest.indexOf(targetPrefix) === 0) {
        rest = rest.slice(targetPrefix.length);
      }
      newLines.push(indent + rest);
    } else {
      for (var a = 0; a < alternatePrefixes.length; a++) {
        if (rest.indexOf(alternatePrefixes[a]) === 0) {
          rest = rest.slice(alternatePrefixes[a].length);
          break;
        }
      }
      newLines.push(indent + targetPrefix + rest);
    }
  }

  var replacement = newLines.join('\n');
  var delta = replacement.length - blockSlice.length;
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, startLine) + replacement + this.rawSource.slice(endLine);
  var newHead = Math.max(startLine, to + delta);
  var newAnchor = from === to ? newHead : Math.max(startLine, from + (lines.length === 1 ? delta : 0));
  this.cursors = [{ anchor: newAnchor, head: newHead, preferredX: null }];
  this.render();
};
TypstWYSIWYGEditor.prototype.applyHeadingLevel = function(level) {
  var lvl = Math.max(0, Math.min(6, parseInt(level, 10) || 0));
  if (lvl === 0) {
    this.toggleLinePrefix('', EditorConfig.formatting.headingPrefixes.concat(EditorConfig.formatting.listPrefixes));
  } else {
    this.toggleLinePrefix('='.repeat(lvl) + ' ', EditorConfig.formatting.headingPrefixes);
  }
  if (this.viewMode === 'source' && this._sourceCm) {
    var cur = this.cursors[0] || { anchor: 0, head: 0 };
    this._sourceCm.setValue(this.rawSource, cur.anchor, cur.head);
  } else if (this._activeInlineCm) {
    var blkStart = this._activeInlineCm.start;
    var blkEnd = this._activeInlineCm.end;
    var curIn = this.cursors[0] || { anchor: blkStart, head: blkStart };
    this._activeInlineCm.instance.setValue(
      this.rawSource.slice(blkStart, blkEnd),
      Math.max(0, curIn.anchor - blkStart),
      Math.max(0, curIn.head - blkStart)
    );
  }
};

TypstWYSIWYGEditor.prototype._applyLeadingSpacing = function(emVal) {
  this.pushUndo();
  if (/#set\s+par\([^)]*leading\s*:/.test(this.rawSource)) {
    this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*leading\s*:\s*)[^,)]+/, '$1' + emVal);
  } else if (/#set\s+par\(/.test(this.rawSource)) {
    this.rawSource = this.rawSource.replace(/#set\s+par\(/, '#set par(leading: ' + emVal + ', ');
  } else {
    this.rawSource = '#set par(leading: ' + emVal + ')\n' + this.rawSource;
  }
  this.render();
};

TypstWYSIWYGEditor.prototype._toggleSimpleInlineFunc = function(fnName, defaultText) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  var existing = this.isCursorInsideFuncCall(fnName, from);
  this.pushUndo();
  if (existing) {
    var body = this.rawSource.slice(existing.bodyStart, existing.bodyEnd);
    this.rawSource = this.rawSource.slice(0, existing.start) + body + this.rawSource.slice(existing.end);
    this.cursors = [{ anchor: existing.start, head: existing.start + body.length, preferredX: null }];
  } else {
    var text = selText || defaultText;
    var prefix = '#' + fnName + '[';
    this.rawSource = this.rawSource.slice(0, from) + prefix + text + ']' + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + prefix.length, head: from + prefix.length + text.length, preferredX: null }];
  }
  this.render();
};

TypstWYSIWYGEditor.prototype.executeAction = async function(action, extraVal) {
  // A source or asset file is open: document actions would edit a hidden page.
  if (!isActionAllowed(action)) return;
  var self = this;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  var exportBase = EditorConfig.files.defaultExportBasename;

  if (action === 'undo') {
    if (this.viewMode === 'source' && this._sourceCm && typeof this._sourceCm.undo === 'function') {
      this._sourceCm.undo();
      return;
    }
    if (this.undoStack.length === 0) return;
    this.redoStack.push({
      source: this.rawSource,
      cursors: JSON.parse(JSON.stringify(this.cursors))
    });
    var prev = this.undoStack.pop();
    this.rawSource = prev.source;
    this.cursors = prev.cursors;
    this.render();
    return;
  }

  if (action === 'redo') {
    if (this.viewMode === 'source' && this._sourceCm && typeof this._sourceCm.redo === 'function') {
      this._sourceCm.redo();
      return;
    }
    if (this.redoStack.length === 0) return;
    this.undoStack.push({
      source: this.rawSource,
      cursors: JSON.parse(JSON.stringify(this.cursors))
    });
    var next = this.redoStack.pop();
    this.rawSource = next.source;
    this.cursors = next.cursors;
    this.render();
    return;
  }

  if (action === 'select-all') {
    var eqBounds = this.cursorEngine.getEquationBoundsAt(this.rawSource, c.head);
    if (eqBounds && !(from === eqBounds.innerStart && to === eqBounds.innerEnd)) {
      this.cursors = [{ anchor: eqBounds.innerStart, head: eqBounds.innerEnd, preferredX: null }];
      this.render(true);
      showToast('Selected equation contents');
      return;
    }
    this.cursors = [{ anchor: 0, head: this.rawSource.length, preferredX: null }];
    this.render(true);
    return;
  }

  if (action === 'trigger-lsp') {
    if (this.viewMode === 'source' && this._sourceCm) {
      this._sourceCm.triggerCompletion();
      return;
    }
    if (this._activeInlineCm) {
      this._activeInlineCm.instance.triggerCompletion();
      return;
    }
    TypstCompletionEngine.triggerManualCompletion(this.rawSource, c.head, TypstVFS.activeFile);
    this.updateLspPopup(true);
    return;
  }

  if (action === 'toggle-sidebar') {
    this.toggleSidebar();
    return;
  }
  if (action === 'show-outline' || action === 'show-packages' || action === 'show-files') {
    this.openSidebarTab(action === 'show-outline' ? 'outline' : (action === 'show-files' ? 'files' : 'packages'));
    return;
  }
  if (action === 'new-folder') {
    this.promptNewEntryModal('folder');
    return;
  }
  if (action === 'toggle-menus') {
    if (this._ui) this._ui.toggleMenus();
    return;
  }
  if (action === 'menu-search') {
    if (this._ui) this._ui.openMenuSearch();
    return;
  }
  if (action === 'theme-system' || action === 'theme-light' || action === 'theme-dark') {
    setTheme(action.slice('theme-'.length));
    return;
  }
  if (action === 'toggle-rulers') {
    this.setRulersVisible(!this.rulersVisible);
    return;
  }
  if (action === 'typst-docs') {
    window.open('https://typst.app/docs/', '_blank', 'noopener');
    return;
  }
  if (action === 'cite') {
    this.insertTextAtCursors('@');
    TypstCompletionEngine.triggerManualCompletion(this.rawSource, this.cursors[0].head, TypstVFS.activeFile);
    this.updateLspPopup(true);
    return;
  }

  if (action === 'show-errors') {
    this.openSidebarTab('errors');
    return;
  }

  if (action === 'mode-wysiwyg') {
    this.setViewMode('wysiwyg');
    return;
  }
  if (action === 'mode-source') {
    this.setViewMode('source');
    return;
  }
  if (action === 'mode-svg' || action === 'toggle-svg-view') {
    this.setViewMode(action === 'toggle-svg-view' && this.viewMode === 'svg' ? 'wysiwyg' : 'svg');
    return;
  }

  var zoomPreset = /^zoom-(\d+)$/.exec(action);
  if (zoomPreset || action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-fit') {
    if (zoomPreset) {
      this.zoomFactor = parseInt(zoomPreset[1], 10) / 100;
    } else if (action === 'zoom-fit') {
      this.zoomFactor = null;
    } else {
      var curScale = this.cursorEngine.scale || 1;
      var delta = action === 'zoom-in' ? EditorConfig.page.zoomStep : -EditorConfig.page.zoomStep;
      this.zoomFactor = Math.max(
        EditorConfig.page.zoomMin,
        Math.min(EditorConfig.page.zoomMax, +(curScale + delta).toFixed(2))
      );
    }
    this.updateResponsiveScale();
    if (this.scrollCursorIntoView) this.scrollCursorIntoView();
    return;
  }

  if (action === 'find-replace') {
    if (this.viewMode !== 'source') {
      this.setViewMode('source');
    }
    if (this._sourceCm) {
      this._sourceCm.openFind();
    }
    return;
  }

  if (action === 'page-a4' || action === 'page-letter' || action === 'page-a5') {
    var paperName = action === 'page-a4' ? 'a4' : (action === 'page-letter' ? 'us-letter' : 'a5');
    this._setPageArgs({ paper: '"' + paperName + '"', width: null, height: null });
    showToast('Page size: ' + (paperName === 'us-letter' ? 'US Letter' : paperName.toUpperCase()));
    return;
  }

  if (action === 'page-custom') {
    this.promptCustomPageSize();
    return;
  }

  if (action === 'page-margins-normal' || action === 'page-margins-narrow' || action === 'page-margins-wide') {
    var marginSet = action === 'page-margins-narrow' ? '0.5in' : (action === 'page-margins-wide' ? '1.25in' : '1in');
    this._setPageArgs({ margin: marginSet });
    showToast('Margins: ' + marginSet);
    return;
  }
  if (action === 'set-font-size' && extraVal) {
    this.pushUndo();
    var existingTextCall = this.findEnclosingFuncCall('text', from);
    if (existingTextCall && existingTextCall.hasBody) {
      var oldArgs = existingTextCall.hasArgs ? existingTextCall.argsStr : '';
      var newArgs;
      if (/\bsize\s*:/.test(oldArgs)) {
        newArgs = oldArgs.replace(/(\bsize\s*:\s*)[^,)]+/, '$1' + extraVal);
      } else {
        newArgs = oldArgs.trim() ? ('size: ' + extraVal + ', ' + oldArgs) : ('size: ' + extraVal);
      }
      var updatedCall = '#text(' + newArgs + ')' + this.rawSource.slice(existingTextCall.bodyStart - 1, existingTextCall.end);
      this.rawSource = this.rawSource.slice(0, existingTextCall.start) + updatedCall + this.rawSource.slice(existingTextCall.end);
      var newBodyOff = existingTextCall.start + ('#text(' + newArgs + ')[').length;
      this.cursors = [{ anchor: newBodyOff, head: newBodyOff + (existingTextCall.bodyEnd - existingTextCall.bodyStart), preferredX: null }];
      this.render();
      return;
    }
    var targetTxt = selText;
    var wrapStart = from;
    var wrapEnd = to;
    if (from === to) {
      var fsWord = this.getWordBoundsAt(from);
      if (fsWord.end > fsWord.start) {
        wrapStart = fsWord.start;
        wrapEnd = fsWord.end;
        targetTxt = this.rawSource.slice(wrapStart, wrapEnd);
      } else {
        targetTxt = 'text';
      }
    }
    var textWrap = '#text(size: ' + extraVal + ')[' + targetTxt + ']';
    this.rawSource = this.rawSource.slice(0, wrapStart) + textWrap + this.rawSource.slice(wrapEnd);
    var fsStart = wrapStart + ('#text(size: ' + extraVal + ')[').length;
    this.cursors = [{ anchor: fsStart, head: fsStart + targetTxt.length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'text-color' || action === 'highlight-color') {
    var colorPicker = document.getElementById('colorPickerInput');
    if (colorPicker) {
      var fnNameColor = action === 'text-color' ? 'text' : 'highlight';
      var activeColorCall = this.findEnclosingFuncCall(fnNameColor, from);
      var existingHexMatch = activeColorCall && activeColorCall.argsStr ? activeColorCall.argsStr.match(/#([0-9a-fA-F]{6})/) : null;
      colorPicker.value = existingHexMatch ? ('#' + existingHexMatch[1]) : (action === 'text-color' ? '#1d4ed8' : '#fef08a');
      colorPicker.onchange = function() {
        var hex = colorPicker.value;
        self.pushUndo();
        if (activeColorCall && activeColorCall.hasBody) {
          var argsOld = activeColorCall.hasArgs ? activeColorCall.argsStr : '';
          var argsNew = /\bfill\s*:/.test(argsOld)
            ? argsOld.replace(/(\bfill\s*:\s*)(?:rgb\([^)]*\)|#[0-9a-fA-F]+|[a-zA-Z_-]+)/, '$1rgb("' + hex + '")')
            : (argsOld.trim() ? ('fill: rgb("' + hex + '"), ' + argsOld) : ('fill: rgb("' + hex + '")'));
          var bodySlice = self.rawSource.slice(activeColorCall.bodyStart - 1, activeColorCall.end);
          var repCall = '#' + fnNameColor + '(' + argsNew + ')' + bodySlice;
          self.rawSource = self.rawSource.slice(0, activeColorCall.start) + repCall + self.rawSource.slice(activeColorCall.end);
          var bOff = activeColorCall.start + ('#' + fnNameColor + '(' + argsNew + ')[').length;
          self.cursors = [{ anchor: bOff, head: bOff + (activeColorCall.bodyEnd - activeColorCall.bodyStart), preferredX: null }];
          self.render();
          return;
        }
        var inner = selText;
        var cFrom = from;
        var cTo = to;
        if (cFrom === cTo) {
          var cw = self.getWordBoundsAt(cFrom);
          if (cw.end > cw.start) {
            cFrom = cw.start;
            cTo = cw.end;
            inner = self.rawSource.slice(cFrom, cTo);
          } else {
            inner = 'text';
          }
        }
        var snippet = '#' + fnNameColor + '(fill: rgb("' + hex + '"))[' + inner + ']';
        self.rawSource = self.rawSource.slice(0, cFrom) + snippet + self.rawSource.slice(cTo);
        var sOff = cFrom + snippet.indexOf('[') + 1;
        self.cursors = [{ anchor: sOff, head: sOff + inner.length, preferredX: null }];
        self.render();
      };
      colorPicker.click();
    }
    return;
  }

  if (action === 'bold' || action === 'italic' || action === 'code') {
    var delim = action === 'bold' ? '*' : (action === 'italic' ? '_' : '`');
    var existingDelim = this.isCursorInsideDelim(delim, from, to);
    if (existingDelim) {
      this.pushUndo();
      var innerTxt = this.rawSource.slice(existingDelim.open + 1, existingDelim.close);
      this.rawSource = this.rawSource.slice(0, existingDelim.open) + innerTxt + this.rawSource.slice(existingDelim.close + 1);
      if (from === to) {
        var newPos = Math.max(existingDelim.open, from - 1);
        this.cursors = [{ anchor: newPos, head: newPos, preferredX: null }];
      } else {
        this.cursors = [{ anchor: existingDelim.open, head: existingDelim.open + innerTxt.length, preferredX: null }];
      }
      this.render();
      return;
    }
    if (from === to) {
      this.pushUndo();
      var wBounds = this.getWordBoundsAt(from);
      if (wBounds.end > wBounds.start) {
        var wText = this.rawSource.slice(wBounds.start, wBounds.end);
        this.rawSource = this.rawSource.slice(0, wBounds.start) + delim + wText + delim + this.rawSource.slice(wBounds.end);
        this.cursors = [{ anchor: from + 1, head: from + 1, preferredX: null }];
      } else {
        this.rawSource = this.rawSource.slice(0, from) + delim + delim + this.rawSource.slice(from);
        this.cursors = [{ anchor: from + 1, head: from + 1, preferredX: null }];
      }
      this.render();
      return;
    }
    this.pushUndo();
    this.rawSource = this.rawSource.slice(0, from) + delim + selText + delim + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + selText.length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'underline') {
    this._toggleSimpleInlineFunc('underline', EditorDefaults.snippets.underline);
    return;
  }
  if (action === 'strike') {
    this._toggleSimpleInlineFunc('strike', EditorDefaults.snippets.strike);
    return;
  }
  if (action === 'highlight') {
    this._toggleSimpleInlineFunc('highlight', EditorDefaults.snippets.highlight);
    return;
  }
  if (action === 'superscript') {
    this._toggleSimpleInlineFunc('super', EditorDefaults.snippets.superscript);
    return;
  }
  if (action === 'subscript') {
    this._toggleSimpleInlineFunc('sub', EditorDefaults.snippets.subscript);
    return;
  }
  if (action === 'smallcaps') {
    this._toggleSimpleInlineFunc('smallcaps', EditorDefaults.snippets.smallcaps);
    return;
  }
  if (action === 'footnote') {
    this._toggleSimpleInlineFunc('footnote', EditorDefaults.snippets.footnote);
    return;
  }
  if (action === 'link') {
    this.pushUndo();
    var linkCode = '#link("https://")[' + (selText || 'link text') + ']';
    this.rawSource = this.rawSource.slice(0, from) + linkCode + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 15, head: from + 15, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'clear-formatting') {
    var curEq = this.cursorEngine.getEquationBoundsAt(this.rawSource, from);
    if (curEq && from >= curEq.outerStart && to <= curEq.outerEnd) {
      showToast('Equations are preserved by Clear Formatting');
      return;
    }
    if (from === to) {
      this.toggleLinePrefix('', EditorConfig.formatting.headingPrefixes.concat(EditorConfig.formatting.listPrefixes));
      return;
    }
    this.pushUndo();
    var stripPlainFormatting = function(txt) {
      return txt
        .replace(/^(\s*)(?:={1,6}\s+|[-+]\s+)/gm, '$1')
        .replace(/#(?:underline|strike|highlight|super|sub|smallcaps|text|align)(?:\([^)]*\))?\[([\s\S]*?)\]/g, '$1')
        .replace(/[*_`]/g, '');
    };
    var preserved = [];
    var scanIdx = 0;
    while (scanIdx < selText.length) {
      if (selText.slice(scanIdx, scanIdx + 3) === '```') {
        var rawClose = selText.indexOf('```', scanIdx + 3);
        var rawEnd = rawClose === -1 ? selText.length : rawClose + 3;
        preserved.push(selText.slice(scanIdx, rawEnd));
        scanIdx = rawEnd;
        continue;
      }
      if (selText[scanIdx] === '$') {
        var mClose = TypstBidirectionalTranspiler.findMathClose(selText, scanIdx + 1, selText.length);
        var mEnd = mClose === -1 ? selText.length : mClose + 1;
        preserved.push(selText.slice(scanIdx, mEnd));
        scanIdx = mEnd;
        continue;
      }
      var nextSpecial = selText.length;
      var nextTick = selText.indexOf('```', scanIdx);
      if (nextTick !== -1 && nextTick < nextSpecial) nextSpecial = nextTick;
      var nextDollar = selText.indexOf('$', scanIdx);
      if (nextDollar !== -1 && nextDollar < nextSpecial) nextSpecial = nextDollar;
      if (nextSpecial > scanIdx) {
        preserved.push(stripPlainFormatting(selText.slice(scanIdx, nextSpecial)));
        scanIdx = nextSpecial;
      } else {
        preserved.push(stripPlainFormatting(selText.slice(scanIdx, scanIdx + 1)));
        scanIdx++;
      }
    }
    var stripped = preserved.join('');
    this.rawSource = this.rawSource.slice(0, from) + stripped + this.rawSource.slice(to);
    this.cursors = [{ anchor: from, head: from + stripped.length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'math') {
    this.pushUndo();
    var mDefault = EditorDefaults.snippets.inlineMath;
    var mWrap = '$' + (selText || mDefault) + '$';
    this.rawSource = this.rawSource.slice(0, from) + mWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + (selText || mDefault).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'block-math') {
    this.pushUndo();
    var bmDefault = EditorDefaults.snippets.blockMath;
    var bmWrap = '\n$ ' + (selText || bmDefault) + ' $\n';
    this.rawSource = this.rawSource.slice(0, from) + bmWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 3, head: from + 3 + (selText || bmDefault).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'normal-text') {
    var qWrap = this.findEnclosingFuncCall('quote', from);
    var rWrap = this.findEnclosingFuncCall('rect', from);
    var targetWrap = qWrap || rWrap;
    if (targetWrap && targetWrap.hasBody) {
      this.pushUndo();
      var wInner = this.rawSource.slice(targetWrap.bodyStart, targetWrap.bodyEnd).trim();
      this.rawSource = this.rawSource.slice(0, targetWrap.start) + wInner + this.rawSource.slice(targetWrap.end);
      this.cursors = [{ anchor: targetWrap.start, head: targetWrap.start + wInner.length, preferredX: null }];
      this.render();
      return;
    }
    this.applyHeadingLevel(0);
    return;
  }
  if (action === 'heading1' || action === 'heading' || action === 'heading3' || action === 'heading4' || action === 'heading5' || action === 'heading6') {
    var lvlMap = { heading1: 1, heading: 2, heading3: 3, heading4: 4, heading5: 5, heading6: 6 };
    this.applyHeadingLevel(lvlMap[action]);
    return;
  }
  if (action === 'bullet-list') {
    this.toggleLinePrefix('- ', EditorConfig.formatting.listPrefixes);
    return;
  }
  if (action === 'enum-list') {
    this.toggleLinePrefix('+ ', EditorConfig.formatting.listPrefixes);
    return;
  }
  if (action === 'indent' || action === 'outdent') {
    var ls = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
    var le = this.rawSource.indexOf('\n', to);
    if (le === -1) le = this.rawSource.length;
    var seg = this.rawSource.slice(ls, le);
    var updated = action === 'indent'
      ? seg.replace(/^/gm, '  ')
      : seg.replace(/^  /gm, '');
    this.pushUndo();
    this.rawSource = this.rawSource.slice(0, ls) + updated + this.rawSource.slice(le);
    this.cursors = [{ anchor: ls, head: ls + updated.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'justify') {
    this.pushUndo();
    if (/#set\s+par\([^)]*justify\s*:\s*true/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*justify\s*:\s*)true/, '$1false');
    } else if (/#set\s+par\([^)]*justify\s*:\s*false/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*justify\s*:\s*)false/, '$1true');
    } else if (/#set\s+par\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+par\(/, '#set par(justify: true, ');
    } else {
      this.rawSource = '#set par(justify: true)\n' + this.rawSource;
    }
    this.render();
    return;
  }
  if (action === 'spacing-single') {
    this._applyLeadingSpacing('0.65em');
    return;
  }
  if (action === 'spacing-115') {
    this._applyLeadingSpacing('0.8em');
    return;
  }
  if (action === 'spacing-15') {
    this._applyLeadingSpacing('1.05em');
    return;
  }
  if (action === 'double-space') {
    this.pushUndo();
    if (/#let\s+double-space\s*=\s*false/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)false/, '$1true');
    } else if (/#let\s+double-space\s*=\s*true/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)true/, '$1false');
    } else {
      this._applyLeadingSpacing('1.35em');
      return;
    }
    this.render();
    return;
  }
  if (action === 'center' || action === 'align-right' || action === 'align-left') {
    var alignMode = action === 'center' ? 'center' : (action === 'align-right' ? 'right' : 'left');
    var enclAlign = this.findEnclosingAlignAt(from);
    this.pushUndo();
    if (enclAlign && !enclAlign.isSetRule) {
      if (action === 'align-left' || enclAlign.dir === alignMode) {
        var rawInnerAlign = this.rawSource.slice(enclAlign.bodyStart, enclAlign.bodyEnd);
        var cleanInnerAlign = rawInnerAlign
          .replace(/^\n? {1,2}/, '')
          .replace(/\n {1,2}/g, '\n')
          .replace(/\n$/, '')
          .trim();
        this.rawSource = this.rawSource.slice(0, enclAlign.start) + cleanInnerAlign + this.rawSource.slice(enclAlign.end);
        var relCur = Math.max(0, Math.min(cleanInnerAlign.length, from - enclAlign.bodyStart));
        this.cursors = [{ anchor: enclAlign.start, head: enclAlign.start + (from === to ? relCur : cleanInnerAlign.length), preferredX: null }];
        if (from === to) {
          this.cursors = [{ anchor: enclAlign.start + relCur, head: enclAlign.start + relCur, preferredX: null }];
        }
      } else {
        var innerArgSpan = this.rawSource.slice(enclAlign.argsStart + 1, enclAlign.argsEnd - 1);
        var updatedArg = innerArgSpan.replace(/\b(?:left|center|right|start|end)\b/, alignMode);
        if (updatedArg === innerArgSpan) updatedArg = alignMode;
        this.rawSource = this.rawSource.slice(0, enclAlign.argsStart + 1) + updatedArg + this.rawSource.slice(enclAlign.argsEnd - 1);
        var argDelta = updatedArg.length - innerArgSpan.length;
        this.cursors = [{ anchor: Math.max(0, from + argDelta), head: Math.max(0, to + argDelta), preferredX: null }];
      }
      this.render();
      return;
    }

    if (action === 'align-left') {
      if (enclAlign && enclAlign.isSetRule) {
        this.rawSource = this.rawSource.slice(0, enclAlign.start) + '#set align(left)' + this.rawSource.slice(enclAlign.end);
        this.cursors = [{ anchor: from, head: to, preferredX: null }];
        this.render();
      } else {
        this.undoStack.pop();
      }
      return;
    }

    var blkBounds = this.getEffectiveBlockBounds(from, to);
    var blkBody = this.rawSource.slice(blkBounds.start, blkBounds.end);
    var indentedBody = blkBody.trim()
      ? blkBody.split('\n').map(function(l) { return '  ' + l; }).join('\n')
      : '  ';
    var cBlock = '#align(' + alignMode + ')[\n' + indentedBody + '\n]';
    this.rawSource = this.rawSource.slice(0, blkBounds.start) + cBlock + this.rawSource.slice(blkBounds.end);
    var cBodyStart = blkBounds.start + ('#align(' + alignMode + ')[\n  ').length;
    if (blkBody.trim()) {
      this.cursors = [{ anchor: cBodyStart, head: cBodyStart + blkBody.length, preferredX: null }];
    } else {
      this.cursors = [{ anchor: cBodyStart, head: cBodyStart, preferredX: null }];
    }
    this.render();
    return;
  }
  if (action === 'rect') {
    var rExisting = this.isCursorInsideFuncCall('rect', from);
    this.pushUndo();
    if (rExisting) {
      var rInner = this.rawSource.slice(rExisting.bodyStart, rExisting.bodyEnd).trim();
      this.rawSource = this.rawSource.slice(0, rExisting.start) + rInner + this.rawSource.slice(rExisting.end);
      this.cursors = [{ anchor: rExisting.start, head: rExisting.start + rInner.length, preferredX: null }];
    } else {
      var rDef = EditorDefaults.snippets.rectBlock;
      var rBlock = '#rect(inset: 10pt, radius: 4pt)[\n  ' + (selText || rDef) + '\n]';
      this.rawSource = this.rawSource.slice(0, from) + rBlock + this.rawSource.slice(to);
      this.cursors = [{ anchor: from + 35, head: from + 35 + (selText || rDef).length, preferredX: null }];
    }
    this.render();
    return;
  }
  if (action === 'quote') {
    var qExisting = this.findEnclosingFuncCall('quote', from);
    this.pushUndo();
    if (qExisting && qExisting.hasBody) {
      var qInner = this.rawSource.slice(qExisting.bodyStart, qExisting.bodyEnd).trim();
      this.rawSource = this.rawSource.slice(0, qExisting.start) + qInner + this.rawSource.slice(qExisting.end);
      this.cursors = [{ anchor: qExisting.start, head: qExisting.start + qInner.length, preferredX: null }];
    } else {
      var qDef = selText || EditorDefaults.snippets.quoteBlock;
      var qBlock = '#quote(block: true)[\n  ' + qDef + '\n]';
      this.rawSource = this.rawSource.slice(0, from) + qBlock + this.rawSource.slice(to);
      this.cursors = [{ anchor: from + 23, head: from + 23 + qDef.length, preferredX: null }];
    }
    this.render();
    return;
  }
  if (action === 'columns') {
    this.pushUndo();
    var colDef = selText || EditorDefaults.snippets.columnsBlock;
    var colBlock = '#columns(2)[\n  ' + colDef + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + colBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 15, head: from + 15 + colDef.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'figure') {
    this.insertTextAtCursors(EditorDefaults.snippets.figureBlock);
    return;
  }
  if (action === 'outline') {
    this.insertTextAtCursors(EditorDefaults.snippets.outline);
    return;
  }
  if (action === 'label-ref') {
    this.pushUndo();
    var lblName = selText ? selText.replace(/\s+/g, '-').toLowerCase() : 'sec-label';
    this.rawSource = this.rawSource.slice(0, from) + '<' + lblName + '>' + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + lblName.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'codeblock') {
    this.pushUndo();
    var cbSnippet = selText ? ('\n```typ\n' + selText + '\n```\n') : EditorDefaults.snippets.codeblock;
    this.rawSource = this.rawSource.slice(0, from) + cbSnippet + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 8, head: from + 8 + (selText || '// code').length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'line') {
    this.insertTextAtCursors(EditorDefaults.snippets.line);
    return;
  }
  if (action === 'table') {
    this.insertTable(2, 3);
    return;
  }
  if (action === 'pagebreak') {
    this.insertTextAtCursors(EditorDefaults.snippets.pagebreak);
    return;
  }
  if (action === 'new-file') {
    this.promptNewFileModal();
    return;
  }
  if (action === 'open-file') {
    document.getElementById('btnSideUploadFile').click();
    this.openSidebarTab('files');
    return;
  }
  if (action === 'upload-image') {
    var fInput = document.getElementById('fileUploadInput');
    fInput.onchange = function() {
      if (fInput.files && fInput.files[0]) {
        self.promptImagePasteUpload(fInput.files[0]);
      }
    };
    fInput.click();
    return;
  }
  if (action === 'open-folder') {
    if (TypstVFS.localMode) {
      showToast('Workspace folder: ' + (TypstVFS.directoryName || 'current folder'));
      return;
    }
    var flushBeforeOpen = this.flushAutosave();
    if (!TypstVFS.directoryHandle && TypstVFS.pendingDirectoryHandle) {
      try {
        var reconnected = await TypstVFS.connectNativeDirectory();
        await flushBeforeOpen;
        if (reconnected) {
          await saveDirectoryHandle(TypstVFS.directoryHandle);
          this.openSidebarTab('files');
          this.scheduleAutosave();
          showToast('Reconnected folder: ' + TypstVFS.directoryName);
          return;
        }
      } catch (err) {
        await flushBeforeOpen;
        if (err && err.name === 'AbortError') return;
      }
    }
    var openPromise = TypstVFS.openNativeDirectory(async function(loadedFile) {
      await saveDirectoryHandle(TypstVFS.directoryHandle);
      self.switchToFile(loadedFile, { skipSync: true });
      self.openSidebarTab('files');
      self.scheduleAutosave();
      TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(syncErr) {
        console.warn('Tinymist workspace sync failed:', syncErr);
      });
    });
    await flushBeforeOpen;
    await openPromise;
    return;
  }
  if (action === 'save-zip') {
    await this.saveDocumentZip();
    return;
  }
  if (action === 'save-typ') {
    var saveResult = await this.flushAutosave();
    var okSave = saveResult && (saveResult.saved > 0 || saveResult.native || saveResult.privateSaved || saveResult.browserSaved || saveResult.failed === 0);
    showToast(okSave ? ('Saved ' + TypstVFS.activeFile) : 'Could not save ' + TypstVFS.activeFile);
    return;
  }
  if (action === 'save-pdf-tab') {
    try {
      showToast('Compiling PDF…');
      var pdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      var pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, '_blank');
    } catch (err) {
      showToast('PDF compile error: ' + formatCompileErrorMessage(err, this.rawSource, TypstVFS.activeFile));
    }
    return;
  }

  if (action === 'export-svg') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Preparing SVG…');
      return;
    }
    this.downloadBlob(new Blob([TypstWasmBridge.fullSvg], { type: 'image/svg+xml;charset=utf-8' }), exportBase + '.svg');
    return;
  }

  if (action === 'export-png') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Preparing PNG…');
      return;
    }
    var svgData = TypstWasmBridge.fullSvg;
    var img = new Image();
    var svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    var svgUrl = URL.createObjectURL(svgBlob);
    img.onerror = function() {
      URL.revokeObjectURL(svgUrl);
      showToast('PNG export failed');
    };
    img.onload = function() {
      var scaleFactor = EditorConfig.page.pngExportScale;
      var w = img.naturalWidth || EditorConfig.page.widthPx;
      var h = img.naturalHeight || EditorConfig.page.heightPx;
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scaleFactor);
      canvas.height = Math.round(h * scaleFactor);
      var ctx = canvas.getContext('2d');
      ctx.scale(scaleFactor, scaleFactor);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(svgUrl);
      canvas.toBlob(function(pngBlob) {
        if (pngBlob) self.downloadBlob(pngBlob, exportBase + '.png');
      }, 'image/png');
    };
    img.src = svgUrl;
    return;
  }

  if (action === 'export-html') {
    var pages = TypstWasmBridge.getPageSvgs();
    if (pages.length === 0) {
      showToast('Preparing HTML…');
      return;
    }
    var pagesMarkup = pages
      .map(function(svg) { return '<div class="typst-svg-page">' + svg + '</div>'; })
      .join('\n');
    var compiledHtml =
      '<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(TypstVFS.activeFile) + '</title>' +
      '<style>body{margin:0;padding:24px;background:#f7f7f5;display:flex;flex-direction:column;align-items:center;gap:20px;}.typst-svg-page{background:#fff;box-shadow:0 2px 12px rgba(0,0,0,0.08);max-width:100%;}.typst-svg-page svg{display:block;max-width:100%;height:auto;}</style>' +
      '</head><body>' + pagesMarkup + '</body></html>';
    this.downloadBlob(new Blob([compiledHtml], { type: 'text/html;charset=utf-8' }), exportBase + '.html');
    return;
  }

  // Print the real compiled PDF (no SVG DOM printing)
  if (action === 'print') {
    try {
      showToast('Preparing PDF for print…');
      var printPdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var printBlob = new Blob([printPdfBytes], { type: 'application/pdf' });
      var printUrl = URL.createObjectURL(printBlob);

      var iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.style.border = '0';
      iframe.src = printUrl;
      iframe.onload = function() {
        setTimeout(function() {
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (_) {
            window.open(printUrl, '_blank');
          }
          setTimeout(function() {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            URL.revokeObjectURL(printUrl);
          }, EditorConfig.overlays.urlRevokeDelayMs * 10);
        }, 120);
      };
      document.body.appendChild(iframe);
    } catch (printErr) {
      console.error('PDF print error:', printErr);
      showToast('Print error: ' + formatCompileErrorMessage(printErr, this.rawSource, TypstVFS.activeFile));
    }
    return;
  }

  if (action === 'debug') {
    var dbg = document.getElementById('debugDrawer');
    dbg.classList.toggle('open');
    this.updateResponsiveScale();
    this.updateDebugInspector();
  }
};

TypstWYSIWYGEditor.prototype.updateDebugInspector = function() {
  if (!this.lastCompile) return;

  var dbgDrawer = document.getElementById('debugDrawer');
  if (!dbgDrawer || !dbgDrawer.classList.contains('open')) return;

  var c = this.cursors[0] || { anchor: 0, head: 0 };
  var vPos = this.cursorEngine.sourceToVisualPosition(c.head);
  document.getElementById('dbgCaret').textContent =
    c.anchor === c.head ? String(c.head) : (c.anchor + '→' + c.head);
  document.getElementById('dbgVLine').textContent =
    (vPos.vlineIndex + 1) + ' / ' + this.cursorEngine.visualLines.length;
  document.getElementById('dbgTime').textContent =
    this.lastCompile.elapsedMs + ' / ' + TypstWasmBridge.lastCompileMs + 'ms';

  document.getElementById('dbgPane-inter').textContent = this.lastCompile.intermediateTypst;

  var diagPane = document.getElementById('dbgPane-diagnostics');
  if (diagPane) {
    var diags = TypstWasmBridge.getAllDiagnostics();
    var lspErr = TypstCompletionEngine.getLastError();
    var lspStatusLine = TypstCompletionEngine.isReady()
      ? '<div style="color:var(--accent-text);margin-top:4px;">Tinymist LSP: connected</div>'
      : (lspErr
        ? '<div class="diag-card"><div style="font-weight:600;color:var(--danger);">TINYMIST LSP ERROR</div><div>' + escapeHtml(lspErr) + '</div></div>'
        : '<div style="color:var(--text-muted);margin-top:4px;">Tinymist LSP: loading worker…</div>');

    if (diags.length === 0) {
      diagPane.innerHTML =
        '<div style="color:var(--success);font-weight:600;">✓ 0 Diagnostics</div>' +
        '<div style="color:var(--text-muted);margin-top:6px;">Compiled ' + TypstWasmBridge.pageCount + ' page(s) in ' + TypstWasmBridge.lastCompileMs + ' ms.</div>' +
        lspStatusLine;
    } else {
      diagPane.innerHTML =
        diags.map(function(d) {
          return (
            '<div class="diag-card ' + escapeHtml(d.severity) + '">' +
              '<div style="font-weight:600;color:var(--danger);margin-bottom:4px;">' + escapeHtml((d.source ? d.source + ' · ' : '') + d.severity.toUpperCase()) + '</div>' +
              '<div>' + escapeHtml(d.message) + '</div>' +
            '</div>'
          );
        }).join('') + lspStatusLine;
    }
  }

  document.getElementById('dbgPane-heals').textContent = JSON.stringify({
    heals: this.lastCompile.heals,
    vars: Object.keys(this.lastCompile.scope.vars),
    fns: this.lastCompile.scope.fns
  }, null, 2);

  document.getElementById('dbgPane-segments').textContent =
    'AST Top Nodes: ' + this.lastCompile.astNodes.length +
    '\nSegments Indexed: ' + this.cursorEngine.segments.length +
    '\nVisual Lines: ' + this.cursorEngine.visualLines.length +
    '\nWASM Snippet Cache: ' + Object.keys(TypstWasmBridge.snippetSvgCache).length + ' items';
};

// Upserts named arguments of the first `#set page(...)` rule (creating one at
// the top of the file if needed). A value of null removes that argument.
TypstWYSIWYGEditor.prototype._setPageArgs = function(updates) {
  return this._setSetRuleArgs('page', updates);
};

// Update (or add) named arguments of the first top-level `#set <fn>(...)`.
// A null value removes that argument.
TypstWYSIWYGEditor.prototype._setSetRuleArgs = function(fnName, updates) {
  var src = this.rawSource;
  var m = new RegExp('#set\\s+' + fnName + '\\s*\\(').exec(src);
  this.pushUndo();
  if (!m) {
    var parts = [];
    Object.keys(updates).forEach(function(k) {
      if (updates[k] !== null && updates[k] !== undefined) parts.push(k + ': ' + updates[k]);
    });
    if (!parts.length) return;
    this.rawSource = '#set ' + fnName + '(' + parts.join(', ') + ')\n' + src;
    var shift = this.rawSource.length - src.length;
    this.cursors = this.cursors.map(function(c) {
      return { anchor: c.anchor + shift, head: c.head + shift, preferredX: null };
    });
    this.render();
    return;
  }
  var argsStart = m.index + m[0].length;
  var depth = 1;
  var inStr = false;
  var k = argsStart;
  for (; k < src.length && depth > 0; k++) {
    var ch = src[k];
    if (inStr) {
      if (ch === '\\') k++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
  }
  var argsEnd = k - 1;
  var argsStr = src.slice(argsStart, argsEnd);
  // Split top-level comma-separated arguments.
  var items = [];
  var d = 0, q = false, last = 0;
  for (var i = 0; i < argsStr.length; i++) {
    var c2 = argsStr[i];
    if (q) { if (c2 === '\\') i++; else if (c2 === '"') q = false; continue; }
    if (c2 === '"') q = true;
    else if (c2 === '(' || c2 === '[' || c2 === '{') d++;
    else if (c2 === ')' || c2 === ']' || c2 === '}') d--;
    else if (c2 === ',' && d === 0) { items.push(argsStr.slice(last, i)); last = i + 1; }
  }
  items.push(argsStr.slice(last));
  items = items.map(function(it) { return it.trim(); }).filter(Boolean);
  var seen = {};
  var out = [];
  items.forEach(function(it) {
    var km = /^([A-Za-z][\w-]*)\s*:/.exec(it);
    var key = km ? km[1] : null;
    if (key && Object.prototype.hasOwnProperty.call(updates, key)) {
      seen[key] = true;
      if (updates[key] !== null && updates[key] !== undefined) out.push(key + ': ' + updates[key]);
    } else {
      out.push(it);
    }
  });
  Object.keys(updates).forEach(function(key) {
    if (!seen[key] && updates[key] !== null && updates[key] !== undefined) out.push(key + ': ' + updates[key]);
  });
  var newArgs = out.join(', ');
  this.rawSource = src.slice(0, argsStart) + newArgs + src.slice(argsEnd);
  var delta = newArgs.length - argsStr.length;
  this.cursors = this.cursors.map(function(c) {
    function adj(o) { return o >= argsEnd ? o + delta : o; }
    return { anchor: adj(c.anchor), head: adj(c.head), preferredX: null };
  });
  this.render();
};

TypstWYSIWYGEditor.prototype.promptCustomPageSize = function() {
  var modal = document.getElementById('pageSizeModal');
  var wIn = document.getElementById('pageWidthInput');
  var hIn = document.getElementById('pageHeightInput');
  if (!modal || !wIn || !hIn) return;
  var mmPerPx = 25.4 / 96;
  wIn.value = String(Math.round(EditorConfig.page.widthPx * mmPerPx));
  hIn.value = String(Math.round(EditorConfig.page.heightPx * mmPerPx));
  modal.classList.add('open');
  setTimeout(function() { wIn.focus(); wIn.select(); }, EditorConfig.overlays.modalFocusDelayMs);
};

TypstWYSIWYGEditor.prototype.confirmCustomPageSize = function() {
  var modal = document.getElementById('pageSizeModal');
  var w = parseFloat(document.getElementById('pageWidthInput').value);
  var h = parseFloat(document.getElementById('pageHeightInput').value);
  if (!(w > 10 && w < 5000) || !(h > 10 && h < 5000)) {
    showToast('Enter a width and height in millimetres');
    return;
  }
  modal.classList.remove('open');
  this._setPageArgs({ paper: null, width: w + 'mm', height: h + 'mm' });
  showToast('Page size: ' + w + ' × ' + h + ' mm');
  this.hiddenInput.focus();
};

import { lightSvg } from './svg-light.js';
import { EditorConfig, EditorDefaults, escapeHtml, showToast, parsePastedLinkUrl, bareUrlEnd, normalizeLinkUrl, createTypstLink } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge, formatCompileErrorMessage } from './wasm-bridge.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { closeField } from './field-editor.js';
import { holdView, landWhenPlaced, placedPageAt } from './placed-layout.js';
import { TypstScopeEvaluator } from './scope.js';
import { closeFileViewer, isActionAllowed, isViewerFile, openFileViewer } from './file-viewer.js';
import { rememberCursor, saveDirectoryHandle } from './session-store.js';
import { icon } from './icons.js';
import { openColorPicker, withFill } from './color-picker.js';
import { capture as captureVersion, renameHistory } from './history-store.js';
import { leadingEntries, topLevelStatements } from './preamble.js';
import { setTheme, themeSvgColors } from './theme.js';
import { classifyTypstOffset } from './typst-mode.js';
import { blankInert } from './doc-context.js';
import { isTouch } from './view-insets.js';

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
    renameHistory(oldName, renamed);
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
  if (this._dropView) this._dropView();
  closeField(this);
  // Another part of the same document opens in the same place.
  if (opts && opts.at && this._placed) holdView(this);
  if (!opts || !opts.skipSync) {
    this.syncToVFS();
    captureVersion(TypstVFS.activeFile, this.rawSource);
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
  captureVersion(fObj.name, fObj.content);
  this.restoreCursor();
  if (opts && opts.at && opts.at.offset !== undefined) {
    this.cursors = [{ anchor: opts.at.offset, head: opts.at.offset, preferredX: null }];
    this._dismissedBlockAt = null;
  }
  this.undoStack = [];
  this.redoStack = [];
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._thumbsFor = null;
  this._pinnedPage = null;
  TypstWasmBridge.resetForFileSwitch();
  this.render(false);
  this.scrollCursorIntoView();
  landWhenPlaced(this, opts && opts.at);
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
// A new last page, ahead of the bibliography and what belongs to it (its
// heading, the break before it), with the caret on it.
TypstWYSIWYGEditor.prototype.addPage = function() {
  if (!/\.typ$/i.test(TypstVFS.activeFile)) return;
  this.destroyActiveInlineCm();
  var raw = this.rawSource;
  var bib = /^[ \t]*#bibliography\s*\(/m.exec(blankInert(raw));
  var at = bib ? bib.index : raw.length;
  var before = raw.slice(0, at).trimEnd();
  var lead = /(^|\n)[ \t]*(=+[ \t][^\n]*|#pagebreak\([^)\n]*\))$/;
  while (bib && lead.test(before)) before = before.replace(lead, '').trimEnd();
  var rest = raw.slice(before.length).trimStart();
  var head = (before ? before + '\n\n' : '') + '#pagebreak()\n\n';
  this.pushUndo();
  this.rawSource = head + (rest ? '\n\n' + rest : '');
  this.cursors = [{ anchor: head.length, head: head.length, preferredX: null }];
  // The page is only there once the compile has placed it.
  this._scrollAfterLayout = true;
  this.render();
  this.jumpToSourceLocation(head.length, TypstVFS.activeFile);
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
      this._sourceCm.scrollToOffset(off);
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
        behavior: 'instant'
      });
    }
  } catch (err) {
    console.warn('jumpToSourceLocation scroll failed:', err);
  }
  if (this.hiddenInput) this.hiddenInput.focus();
};


// The page being looked at, wherever the caret is: the one a little above the
// middle of the view.
TypstWYSIWYGEditor.prototype.getActivePageIndex = function() {
  var last = Math.max(1, TypstWasmBridge.pageCount || 1) - 1;
  if (typeof this._pinnedPage === 'number') return Math.min(last, this._pinnedPage);
  var source = this.viewMode === 'source';
  var scroller = source ? this._sourceCm && this._sourceCm.view.scrollDOM : this.workspaceEl;
  var first = this._placed ? this._placed.first - 1 : 0;
  if (!scroller || scroller.scrollTop < 4) return first;
  var box = source ? scroller.getBoundingClientRect() : this.visibleRect();
  var atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  var y = box.top + box.height * (atEnd ? 1 : 0.4);
  var page = first;

  if (source) {
    var offset = TypstWasmBridge.toProbe(this._sourceCm.offsetAtClientY(y), this.rawSource);
    this.getPageStartOffsets().forEach(function(start, i) { if (start <= offset) page = i; });
  } else if (this.viewMode === 'svg') {
    this.contentEl.querySelectorAll('.svg-page-card').forEach(function(card, i) {
      if (card.getBoundingClientRect().top <= y) page = i;
    });
  } else if (this._placed) {
    page = placedPageAt(this, y);
  } else {
    this.contentEl.querySelectorAll('.auto-page-break-divider, .page-break-divider').forEach(function(divider) {
      if (divider.getBoundingClientRect().bottom > y) return;
      page = divider.hasAttribute('data-auto-page') ? Number(divider.getAttribute('data-auto-page')) - 1 : page + 1;
    });
  }
  return Math.min(last, page);
};

// Hold `pageIdx` as the current page until the user scrolls: the end of the
// document may keep it from reaching the reading position.
TypstWYSIWYGEditor.prototype.pinPage = function(pageIdx) {
  this._pinnedPage = pageIdx;
  this.updateCurrentPage();
};

TypstWYSIWYGEditor.prototype.updateCurrentPage = function() {
  var total = Math.max(1, TypstWasmBridge.pageCount || 1);
  var page = this.getActivePageIndex();
  var pageInput = document.getElementById('footerPageInput');
  var pageTotal = document.getElementById('footerPageTotal');
  if (pageInput && pageTotal) {
    if (document.activeElement !== pageInput) pageInput.value = String(page + 1);
    pageInput.style.width = Math.max(2, String(page + 1).length + 0.6) + 'ch';
    pageTotal.textContent = 'of ' + total;
  }
  document.querySelectorAll('#sidePane-thumbs .thumb-card[data-thumb-page]').forEach(function(card) {
    card.classList.toggle('active', Number(card.getAttribute('data-thumb-page')) === page);
  });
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

// Page SVGs are heavy to parse, so only the pages that changed are redrawn,
// one per frame and near the visible part of the pane, once typing pauses.
TypstWYSIWYGEditor.prototype.fillThumbnails = function(pane) {
  var self = this;
  var bodies = TypstWasmBridge.pageBodies;
  var spinner = '<span class="thumb-spinner" role="status" aria-label="Loading page"></span>';
  if (bodies.length === 0) {
    this._thumbsDrawn = [];
    pane.innerHTML = '<div class="side-empty">' + spinner + '<span>Rendering pages…</span></div>';
    return;
  }
  // Keep the old thumbnails on screen while an edit re-renders them.
  if (pane.querySelectorAll('.thumb-card').length !== bodies.length) {
    this._thumbsDrawn = [];
    var ratio = (TypstWasmBridge.pageWidthPt || 595) + ' / ' + (TypstWasmBridge.pageHeightPt || 842);
    pane.innerHTML = bodies.map(function(_s, p) {
      return '<div class="thumb-card" data-thumb-page="' + p + '" title="Click to go to page ' + (p + 1) + '. ⌘-click or ⇧-click to select several.">' +
        '<div class="thumb-preview thumb-loading" style="aspect-ratio:' + ratio + '">' + spinner + '</div>' +
        '<div class="thumb-label">' + (p + 1) + '</div>' +
      '</div>';
    }).join('') + '<button type="button" class="thumb-new-page" data-new-page style="aspect-ratio:' + ratio + '" data-tooltip="New page" aria-label="New page">' + icon('plus') + '</button>';
  }
  var step = function() {
    var now = TypstWasmBridge.pageBodies;
    var view = pane.getBoundingClientRect();
    if (!view.height) {
      // Closed meanwhile: start over when it opens.
      self._thumbsFor = null;
      return;
    }
    var previews = pane.querySelectorAll('.thumb-preview');
    for (var p = 0; p < previews.length && p < now.length; p++) {
      if (self._thumbsDrawn[p] === now[p]) continue;
      var rect = previews[p].getBoundingClientRect();
      if (rect.bottom < view.top - view.height || rect.top > view.bottom + view.height) continue;
      previews[p].innerHTML = themeSvgColors(TypstWasmBridge.getPageSvgs()[p]);
      if (previews[p].firstElementChild) previews[p].firstElementChild.replaceWith(lightSvg(previews[p].firstElementChild));
      previews[p].classList.remove('thumb-loading');
      previews[p].style.aspectRatio = '';
      self._thumbsDrawn[p] = now[p];
      // A timeout after the frame lets the browser paint before the next page.
      requestAnimationFrame(function() { schedule(0); });
      return;
    }
  };
  var schedule = function(delay) {
    clearTimeout(self._thumbTimer);
    self._thumbTimer = setTimeout(step, delay);
  };
  pane.onscroll = function() { schedule(60); };
  // Let the pane itself appear before the first page is drawn.
  schedule(this._thumbsDrawn.length ? 400 : 60);
};

TypstWYSIWYGEditor.prototype.updateSidebarPanes = function() {
  var sb = document.getElementById('leftSidebar');
  if (!sb || !sb.classList.contains('open')) return;

  // 1. Real Per-Page Typst WASM SVG Thumbnails (only when Thumbs pane is active)
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (thumbsPane && thumbsPane.classList.contains('active')) {
    if (this._thumbsFor !== TypstWasmBridge.pageBodies) {
      this._thumbsFor = TypstWasmBridge.pageBodies;
      this.fillThumbnails(thumbsPane);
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
  // On a phone the text fills the screen; its margins are a swipe away.
  var pg = EditorConfig.page;
  var isPhone = isTouch() && wsClientW < 600;
  var margin = isPhone ? Math.max(0, Math.min(pg.paddingH, pg.paddingRight != null ? pg.paddingRight : pg.paddingH) - 14) : 0;
  var scaleKey = wsClientW + '|' + pageBaseW + '|' + margin + '|' + (this.zoomFactor === null ? 'fit' : this.zoomFactor) + '|' + this.viewMode;
  if (this._lastScaleKey === scaleKey) {
    this.syncScaleStageHeight();
    return;
  }
  this._lastScaleKey = scaleKey;
  var workspaceStyle = window.getComputedStyle(this.workspaceEl);
  var workspaceGutter = (parseFloat(workspaceStyle.paddingLeft) || 0) + (parseFloat(workspaceStyle.paddingRight) || 0);
  var availW = Math.max(120, wsClientW - workspaceGutter);
  this.pageEl.style.width = pageBaseW + 'px';

  var shownW = pageBaseW - 2 * margin;
  var fitScale = availW < shownW
    ? Math.max(EditorConfig.page.minScale, +(availW / shownW).toFixed(3))
    : 1;
  this._fitScale = fitScale;
  this._fitLeft = isPhone ? margin * fitScale : null;
  var scale = this.zoomFactor !== null ? this.zoomFactor : fitScale;
  this.cursorEngine.scale = scale;

  this.scaleStageEl.style.width = Math.round(pageBaseW * scale) + 'px';
  this.pageEl.style.transform = scale !== 1 ? ('scale(' + scale + ')') : 'none';
  this.syncScaleStageHeight();
  if (isPhone && this.zoomFactor === null) this.workspaceEl.scrollLeft = margin * scale;

  var zoomInput = document.getElementById('zoomInput');
  if (zoomInput && document.activeElement !== zoomInput) zoomInput.value = Math.round(scale * 100) + '%';

  if (this.viewMode === 'wysiwyg') {
    // Carets and selections are placed in page units, which do not change.
    this.cursorEngine.invalidateLines();
  }
  if (this.scheduleRulerUpdate) this.scheduleRulerUpdate();
};

TypstWYSIWYGEditor.prototype.updateFooterStats = function() {
  this.updateCurrentPage();
  var wordEl = document.getElementById('footerWordCount');
  if (wordEl) {
    var src = this.rawSource || '';
    var countWords = function(text) {
      var trimmed = (text || '').trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    if (this._wordCountFor !== src) {
      this._wordCountFor = src;
      this._wordCount = countWords(src);
    }
    var totalWords = this._wordCount;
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
      cards[pageIdx].scrollIntoView({ behavior: 'instant', block: 'start' });
    }
    var svgStarts = this.getPageStartOffsets();
    var svgOff = svgStarts[pageIdx] !== undefined ? svgStarts[pageIdx] : 0;
    this.cursors = [{ anchor: svgOff, head: svgOff, preferredX: null }];
    this.pinPage(pageIdx);
    return;
  }
  var starts = this.getPageStartOffsets();
  var targetOff = starts[pageIdx] !== undefined ? starts[pageIdx] : 0;
  // Show the page, not the code editor of a block that happens to start it.
  this._dismissedBlockAt = targetOff;
  this.jumpToSourceLocation(targetOff, TypstVFS.activeFile);
  this.pinPage(pageIdx);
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

  var here = TypstWasmBridge.styleAt(head, this.rawSource, 'text');
  // Leading in em, as the compiled document has it at the caret.
  var leadEm = here ? here.lead / here.size : (/em$/.test(leadingVal) ? parseFloat(leadingVal) : 0);
  var leadIs = function(em) { return Math.abs(leadEm - em) < 0.02; };

  var textCall = this.findEnclosingFuncCall('text', head);
  var textFillActive = false;
  var activeFontSize = '';
  var fillNow = (textRules.fill && textRules.fill.hex) ? textRules.fill : null;
  if (textCall && textCall.hasArgs) {
    var tcArgs = TypstScopeEvaluator.parseArgsAndCells(textCall.argsStr, textCall.argsStart + 1, scope);
    if (tcArgs.fill || tcArgs._pos.some(function(p) { return p.type === 'color'; })) {
      textFillActive = true;
      fillNow = tcArgs.fill || tcArgs._pos.find(function(p) { return p.type === 'color'; });
    }
    if (tcArgs.size && tcArgs.size.css) {
      activeFontSize = tcArgs.size.css;
    } else {
      var lenPos = tcArgs._pos.find(function(p) { return p.type === 'length'; });
      if (lenPos) activeFontSize = lenPos.css;
    }
  }
  var markCall = this.findEnclosingFuncCall('highlight', head);
  var markArgs = markCall && markCall.hasArgs ? TypstScopeEvaluator.parseArgsAndCells(markCall.argsStr, markCall.argsStart + 1, scope) : {};
  // The bars under the two colour buttons, and what is marked in the palette.
  this._shownColors = { text: (fillNow && fillNow.hex) || '', highlight: (markArgs.fill && markArgs.fill.hex) || '' };
  var shownColors = this._shownColors;
  Object.keys(shownColors).forEach(function(name) {
    var bar = document.querySelector('.tb-btn[data-action="' + name + '-color"] .tb-color-bar');
    if (bar) bar.style.background = shownColors[name];
  });
  if (!activeFontSize && here) activeFontSize = +here.size.toFixed(1) + 'pt';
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

  var alignMode = this.alignmentAt(head);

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
    'justify': alignMode === 'justify',
    'double-space': leadEm >= 1.3,
    'spacing-single': leadIs(0.65),
    'spacing-115': leadIs(0.8),
    'spacing-15': leadIs(1.05),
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
    'align-left': alignMode === 'left',
    'center': alignMode === 'center',
    'align-right': alignMode === 'right',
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

// Turn the selected lines into headings, list items or (with an empty prefix)
// plain text. Applying the prefix every line already has removes it.
TypstWYSIWYGEditor.prototype.toggleLinePrefix = function(targetPrefix) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var startLine = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  if (from === 0) startLine = 0;
  var endLine = this.rawSource.indexOf('\n', to);
  if (endLine === -1) endLine = this.rawSource.length;

  var lines = this.rawSource.slice(startLine, endLine).split('\n').map(function(line) {
    var m = /^(\s*)(={1,6} +|[-+] +|\d+\. +)?/.exec(line);
    return { indent: m[1], prefix: m[2] || '', rest: line.slice(m[0].length) };
  });
  var filled = lines.filter(function(l) { return l.prefix || l.rest.trim(); });
  // A lone blank line starts a new heading or list item.
  if (!filled.length) filled = [lines[0]];
  var remove = targetPrefix && filled.every(function(l) { return l.prefix.trim() === targetPrefix.trim(); });
  var prefix = remove ? '' : targetPrefix;

  // Keep the caret and selection on the same characters.
  var position = startLine;
  var nextStart = startLine;
  var moved = [from, to];
  var out = lines.map(function(l) {
    var next = filled.indexOf(l) !== -1 ? prefix : l.prefix;
    var before = l.indent.length + l.prefix.length;
    var length = before + l.rest.length;
    [from, to].forEach(function(offset, i) {
      if (offset < position || offset > position + length) return;
      moved[i] = nextStart + l.indent.length + next.length + Math.max(0, offset - position - before);
    });
    position += length + 1;
    var text = l.indent + next + l.rest;
    nextStart += text.length + 1;
    return text;
  }).join('\n');
  if (out === this.rawSource.slice(startLine, endLine)) return;

  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, startLine) + out + this.rawSource.slice(endLine);
  this.cursors = [{ anchor: moved[0], head: moved[1], preferredX: null }];
  this.render();
};

TypstWYSIWYGEditor.prototype.applyHeadingLevel = function(level) {
  var lvl = Math.max(0, Math.min(6, parseInt(level, 10) || 0));
  if (lvl === 0) {
    this.toggleLinePrefix('');
  } else {
    this.toggleLinePrefix('='.repeat(lvl) + ' ');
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

// The `#set <fn>(...)` that decides what the text at `offset` looks like, or
// where to put a new one. A rule ahead of a `#show: template` is overridden by
// the template, so then a new rule goes right behind the opening code.
TypstWYSIWYGEditor.prototype._effectiveSetRule = function(fnName, offset) {
  var src = this.rawSource;
  var leading = leadingEntries(src);
  var last = leading[leading.length - 1];
  var leadingEnd = last ? last.start + last.text.length : 0;
  var template = leading.filter(function(s) { return /^#show\s*:/.test(s.text); }).pop();
  var isRule = new RegExp('^#set\\s+' + fnName + '\\s*\\(');
  var rules = topLevelStatements(src).filter(function(s) {
    return isRule.test(s.text) && s.start < Math.max(offset, leadingEnd) && (!template || s.start > template.start);
  });
  return { rules: rules, insertAt: leadingEnd };
};

// Line spacing for the selected paragraphs: a `#set par` line ahead of them and
// one behind them that puts the earlier value back. Such lines already around or
// inside the selection are replaced, so applying it again never piles them up.
TypstWYSIWYGEditor.prototype._applySelectionSpacing = function(emVal, from, to) {
  var src = this.rawSource;
  while (from < to && /\s/.test(src[from])) from++;
  while (to > from && /\s/.test(src[to - 1])) to--;
  var OWN = /^#set par\(leading: [\d.]+em(?:, spacing: [\d.]+em)?\)$/;
  var bounds = this.getEffectiveBlockBounds(from, to);
  var start = bounds.start;
  var end = bounds.end;

  // Both ends must be in the same run of markup, not in a call's arguments.
  var depthAt = function(offset) {
    var frames = classifyTypstOffset(src, offset).stack.filter(function(f) { return f.k !== 'expr' && !f.line; });
    return frames[frames.length - 1].k === 'markup' ? frames.length : -1;
  };
  if (depthAt(start) === -1 || depthAt(start) !== depthAt(end)) {
    showToast('Select whole paragraphs to change their spacing');
    return;
  }

  var lineBefore = src.lastIndexOf('\n', start - 2) + 1;
  if (start > 0 && OWN.test(src.slice(lineBefore, start - 1))) start = lineBefore;
  var lineAfter = src.indexOf('\n', end + 1);
  if (lineAfter === -1) lineAfter = src.length;
  if (end < src.length && OWN.test(src.slice(end + 1, lineAfter))) end = lineAfter;

  var self = this;
  var argAt = function(offset, name) {
    var values = self._effectiveSetRule('par', offset).rules.filter(function(r) { return r.start < offset; }).map(function(r) {
      var m = new RegExp('\\b' + name + '\\s*:\\s*((?:[^,(){}]|\\([^()]*\\)|\\{[^{}]*\\})+)').exec(r.text);
      return m ? m[1].trim() : null;
    }).filter(Boolean);
    return values.length ? values[values.length - 1] : null;
  };
  // Set by a template, the value is only known from the compiled document.
  var style = /^#show\s*:/m.test(src) ? TypstWasmBridge.styleAt(bounds.start, src, 'text') : null;
  var after = argAt(end, 'leading') || (style ? +(style.lead / style.size).toFixed(3) + 'em' : '0.65em');
  var before = argAt(start, 'leading') || (style ? after : '0.65em');
  // Paragraphs spaced exactly like lines stay that way.
  var tied = argAt(end, 'spacing') === after;
  var rule = function(value) { return '#set par(leading: ' + value + (tied ? ', spacing: ' + value : '') + ')'; };

  var cursors = [from, to];
  var body = '';
  var at = start;
  var prefix = emVal === before ? '' : rule(emVal) + '\n';
  var moved = cursors.slice();
  src.slice(start, end).split('\n').forEach(function(line) {
    if (!OWN.test(line)) {
      cursors.forEach(function(offset, i) {
        if (offset >= at && offset <= at + line.length) moved[i] = start + prefix.length + body.length + offset - at;
      });
      body += line + '\n';
    }
    at += line.length + 1;
  });
  body = body.slice(0, -1);
  var next = src.slice(0, start) + prefix + body + (emVal === after ? '' : '\n' + rule(after)) + src.slice(end);
  if (next === src) return;
  this.pushUndo();
  this.rawSource = next;
  this.cursors = [{ anchor: moved[0], head: moved[1], preferredX: null }];
  this.render();
};

TypstWYSIWYGEditor.prototype._applyLeadingSpacing = function(emVal) {
  var sel = this.cursors[0];
  var from = Math.min(sel.anchor, sel.head);
  var to = Math.max(sel.anchor, sel.head);
  if (this.rawSource.slice(from, to).trim() && (from > 0 || to < this.rawSource.length)) {
    this._applySelectionSpacing(emVal, from, to);
    return;
  }
  var found = this._effectiveSetRule('par', this.cursors[0].head);
  var argOf = function(rule, name) {
    var m = new RegExp('\\b' + name + '\\s*:\\s*((?:[^,(){}]|\\([^()]*\\)|\\{[^{}]*\\})+)').exec(rule.text);
    return m ? m[1].trim() : null;
  };
  var rule = found.rules.filter(function(r) { return argOf(r, 'leading') !== null; }).pop() || found.rules[found.rules.length - 1];
  var updates = { leading: emVal };
  // Paragraphs spaced exactly like lines stay that way.
  if (rule && argOf(rule, 'spacing') !== null && argOf(rule, 'spacing') === argOf(rule, 'leading')) updates.spacing = emVal;
  this._setSetRuleArgs('par', updates, rule || null);
};

// The text an action without a selection applies to: the word at the caret.
TypstWYSIWYGEditor.prototype._wordRangeAt = function(offset) {
  var word = this.getWordBoundsAt(offset);
  return word.end > word.start && this.rawSource[word.start] !== '#' ? word : null;
};

// Turn the equation around the selection back into text, or into the other kind
// when that kind's button was pressed. False when there is no equation there.
TypstWYSIWYGEditor.prototype._toggleEquation = function(from, to, block) {
  var src = this.rawSource;
  // Selecting an equation with its dollar signs counts as being inside it.
  var inside = src[from] === '$' && src[to - 1] === '$' && to - from > 1 ? from + 1 : from;
  var frame = classifyTypstOffset(src, inside).stack.filter(function(f) { return f.k === 'math'; }).pop();
  if (!frame) return false;
  var open = frame.at;
  var close = TypstBidirectionalTranspiler.findMathClose(src, open + 1, src.length);
  if (close === -1 || (to > close && !(from === open && to === close + 1))) return false;
  var raw = src.slice(open + 1, close);
  var body = raw.trim();
  var isBlock = /^\s/.test(raw) && /\s$/.test(raw);
  var pad = isBlock === block ? '' : block ? '$ ' : '$';
  var bodyStart = open + 1 + raw.indexOf(body);
  var move = function(offset) { return open + pad.length + Math.max(0, Math.min(body.length, offset - bodyStart)); };
  this.pushUndo();
  this.rawSource = src.slice(0, open) + pad + body + pad.split('').reverse().join('') + src.slice(close + 1);
  this.cursors = [{ anchor: move(from), head: move(to), preferredX: null }];
  this.render();
  return true;
};

TypstWYSIWYGEditor.prototype._toggleSimpleInlineFunc = function(fnName, defaultText) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var existing = this.isCursorInsideFuncCall(fnName, from);
  this.pushUndo();
  if (existing && existing.hasBody) {
    var body = this.rawSource.slice(existing.bodyStart, existing.bodyEnd);
    this.rawSource = this.rawSource.slice(0, existing.start) + body + this.rawSource.slice(existing.end);
    var shift = existing.start - existing.bodyStart;
    var within = function(o) { return Math.max(existing.start, Math.min(existing.start + body.length, o + shift)); };
    this.cursors = [{ anchor: within(from), head: within(to), preferredX: null }];
    this.render();
    return;
  }
  var prefix = '#' + fnName + '[';
  var word = from === to && fnName !== 'footnote' ? this._wordRangeAt(from) : null;
  var start = word ? word.start : from;
  var end = word ? word.end : to;
  var text = this.rawSource.slice(start, end) || defaultText;
  this.rawSource = this.rawSource.slice(0, start) + prefix + text + ']' + this.rawSource.slice(end);
  this.cursors = word
    ? [{ anchor: from + prefix.length, head: from + prefix.length, preferredX: null }]
    : [{ anchor: start + prefix.length, head: start + prefix.length + text.length, preferredX: null }];
  this.render();
};

// How the paragraph at `offset` is aligned: left, center, right or justify.
TypstWYSIWYGEditor.prototype.alignmentAt = function(offset) {
  var call = this.findEnclosingAlignAt(offset);
  if (call && !call.isSetRule) {
    if (call.dir !== 'left') return call.dir;
    var own = /#set\s+par\([^)]*\bjustify\s*:\s*(true|false)/.exec(this.rawSource.slice(call.bodyStart, call.bodyEnd));
    return (own ? own[1] === 'true' : this._documentAlignment(call.start) === 'justify') ? 'justify' : 'left';
  }
  return this._documentAlignment(offset);
};

// The alignment text at `offset` has without an `#align` of its own.
TypstWYSIWYGEditor.prototype._documentAlignment = function(offset) {
  var style = TypstWasmBridge.styleAt(offset, this.rawSource, 'text');
  if (style) {
    var dir = /center|right|end/.exec(style.align);
    return dir ? (dir[0] === 'center' ? 'center' : 'right') : (style.justify ? 'justify' : 'left');
  }
  var rule = this.findEnclosingAlignAt(offset);
  if (rule && rule.isSetRule) return rule.dir;
  var par = this.lastCompile && this.lastCompile.scope.setRules.par;
  return par && par.justify && String(par.justify.value) === 'true' ? 'justify' : 'left';
};

// Align the paragraphs the selection touches, or the one at the caret. Text
// that ends up as the document sets it anyway loses its `#align` wrapper.
TypstWYSIWYGEditor.prototype.applyAlignment = function(mode) {
  var src = this.rawSource;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);

  // Everything selected: change the document's own setting instead.
  if (from === 0 && to === src.length && src.length && (mode === 'justify' || mode === 'left')) {
    this._setSetRuleArgs('par', { justify: mode === 'justify' ? 'true' : 'false' }, this._effectiveSetRule('par', src.length).rules.pop() || null);
    return;
  }

  // Regions as { start, end, body, bodyStart }, one per run of prose blocks.
  var regions = [];
  var call = this.findEnclosingAlignAt(from);
  if (call && !call.isSetRule && to <= call.end) {
    regions.push({ start: call.start, end: call.end, bodyStart: call.bodyStart, body: src.slice(call.bodyStart, call.bodyEnd), wrapped: true });
  } else {
    var open = null;
    TypstBidirectionalTranspiler.compile(src, []).astNodes.forEach(function(node) {
      var start = node.start;
      var end = node.end;
      if (node.type === 'empty-line') return;
      var touched = from === to ? from >= start && from <= end : from < end && to > start;
      var isProse = node.type === 'paragraph' || node.type === 'heading' || node.type === 'list-item';
      var isBlock = node.type === 'typst-wasm-block' || node.type === 'table-block';
      if (!touched || (!isProse && !isBlock)) { open = null; return; }
      while (end > start && src[end - 1] === '\n') end--;
      var wrapped = isBlock && node.fnName === 'align';
      if (wrapped) {
        var inner = this.findEnclosingAlignAt(node.callStart);
        if (inner && !inner.isSetRule) {
          regions.push({ start: inner.start, end: inner.end, bodyStart: inner.bodyStart, body: src.slice(inner.bodyStart, inner.bodyEnd), wrapped: true });
        }
        open = null;
      } else if (open && isProse) {
        open.end = end;
        open.body = src.slice(open.start, end);
      } else {
        var region = { start: start, end: end, bodyStart: start, body: src.slice(start, end), wrapped: false };
        // A caret on the line right after a block touches both; keep one.
        if (from === to && regions.length) regions.pop();
        regions.push(region);
        open = isProse ? region : null;
      }
    }, this);
  }
  if (!regions.length) {
    showToast('Place the cursor in a paragraph to align it');
    return;
  }

  var self = this;
  var out = src;
  var anchor = from;
  var head = to;
  // Pressing the active alignment again removes it.
  if (regions.every(function(r) { return r.wrapped && self.alignmentAt(r.bodyStart) === mode; })) mode = null;
  // Last region first, so earlier offsets stay valid.
  regions.reverse().forEach(function(region) {
    var natural = self._documentAlignment(region.start);
    var lines = [];
    var at = region.bodyStart;
    region.body.split('\n').forEach(function(text) {
      lines.push({ at: at, text: text });
      at += text.length + 1;
    });
    if (region.wrapped) {
      lines = lines.filter(function(l) { return !/^\s*#set\s+par\(\s*justify\s*:\s*(?:true|false)\s*\)\s*$/.test(l.text); });
      while (lines.length > 1 && !lines[0].text.trim()) lines.shift();
      while (lines.length > 1 && !lines[lines.length - 1].text.trim()) lines.pop();
      var indent = Math.min.apply(null, lines.filter(function(l) { return l.text.trim(); }).map(function(l) { return /^\s*/.exec(l.text)[0].length; }).concat(99));
      lines = lines.map(function(l) { var cut = Math.min(indent, l.text.length); return { at: l.at + cut, text: l.text.slice(cut) }; });
    }
    var prefix = '';
    var suffix = '';
    var pad = '';
    if (mode !== null && mode !== natural) {
      prefix = '#align(' + (mode === 'justify' ? 'left' : mode) + ')[\n';
      if (mode === 'justify' || natural === 'justify') prefix += '  #set par(justify: ' + (mode === 'justify') + ')\n';
      suffix = '\n]';
      pad = '  ';
    }
    var text = prefix;
    var move = function(offset) {
      var best = region.start + prefix.length + pad.length;
      var length = prefix.length;
      lines.forEach(function(l) {
        var lead = l.text.trim() ? pad.length : 0;
        if (offset >= l.at) best = region.start + length + lead + Math.min(l.text.length, offset - l.at);
        length += lead + l.text.length + 1;
      });
      return best;
    };
    text += lines.map(function(l) { return (l.text.trim() ? pad : '') + l.text; }).join('\n') + suffix;
    var delta = text.length - (region.end - region.start);
    var shift = function(offset) {
      if (offset < region.start) return offset;
      return offset > region.end ? offset + delta : move(offset);
    };
    anchor = shift(anchor);
    head = shift(head);
    out = out.slice(0, region.start) + text + out.slice(region.end);
  });
  if (out === src) return;
  this.pushUndo();
  this.rawSource = out;
  this.cursors = [{ anchor: anchor, head: head, preferredX: null }];
  this.render();
};

TypstWYSIWYGEditor.prototype.executeAction = async function(action, extraVal) {
  // A source or asset file is open: document actions would edit a hidden page.
  if (!isActionAllowed(action)) return;
  if (action === 'version-history') {
    if (this._history) this._history.open();
    return;
  }
  var isExport = /^(?:save-pdf-tab|save-zip|print|export-(?:svg|png|html))$/.test(action);
  // The history view exports the version on screen.
  if (isExport && !extraVal && this._history && this._history.isOpen()) return this._history.exportVersion(action);
  var self = this;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  // What export actions write: the open document, or a version passed in.
  var version = isExport && extraVal ? extraVal : null;
  var exportFile = (version && version.file) || TypstVFS.activeFile;
  var exportSource = version ? version.source : this.rawSource;
  var exportSvg = version ? version.svg : TypstWasmBridge.fullSvg;
  var exportBase = EditorConfig.files.defaultExportBasename + (version ? version.suffix : '');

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
    var fnNameColor = action === 'text-color' ? 'text' : 'highlight';
    var activeColorCall = this.findEnclosingFuncCall(fnNameColor, from);
    var rawAtOpen = this.rawSource;
    var colorButton = document.querySelector('.tb-btn[data-action="' + action + '"]');
    // The toolbar may be hidden, or have no room for it.
    var colorAnchor = colorButton && colorButton.offsetWidth ? colorButton : (this.cursorEngine._caretEls[0] || this.pageEl);
    openColorPicker({
      anchor: colorAnchor,
      label: action === 'text-color' ? 'Text color' : 'Highlight color',
      value: this._shownColors && this._shownColors[fnNameColor],
      onClose: function() {
        if (self._activeInlineCm && self._activeInlineCm.instance) self._activeInlineCm.instance.focus();
        else if (self.viewMode === 'wysiwyg') self.hiddenInput.focus({ preventScroll: true });
      },
      onPick: function(hex) {
        // The document may have changed while the palette was open.
        if (self.rawSource !== rawAtOpen) return;
        self.pushUndo();
        if (activeColorCall && activeColorCall.hasBody) {
          var argsNew = withFill(activeColorCall.hasArgs ? activeColorCall.argsStr : '', hex);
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
      },
    });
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
    this.promptLink();
    return;
  }
  if (action === 'clear-formatting') {
    var curEq = this.cursorEngine.getEquationBoundsAt(this.rawSource, from);
    if (curEq && from >= curEq.outerStart && to <= curEq.outerEnd) {
      showToast('Equations are preserved by Clear Formatting');
      return;
    }
    if (from === to) {
      // Without a selection, clear the paragraph at the caret.
      var clearBounds = this.getEffectiveBlockBounds(from, to);
      from = clearBounds.start;
      to = clearBounds.end;
      selText = this.rawSource.slice(from, to);
      if (/^\s*#(?:set|show|let|import|include)\b/.test(selText)) return;
    }
    this.pushUndo();
    var stripPlainFormatting = function(txt) {
      var callRe = /#(?:underline|strike|highlight|super|sub|smallcaps|text|align)(?=[(\[])/g;
      var m;
      while ((m = callRe.exec(txt))) {
        var call = TypstBidirectionalTranspiler.matchFunctionCallAt(txt, m.index, txt.length);
        if (!call || call.healed || !call.hasBody) continue;
        var body = txt.slice(call.bodyStart, call.bodyEnd);
        if (/^\s*\n/.test(body)) body = body.trim().replace(/\n {1,2}/g, '\n');
        txt = txt.slice(0, m.index) + body + txt.slice(call.callEnd);
        callRe.lastIndex = m.index;
      }
      return txt
        .replace(/^(\s*)(?:={1,6}\s+|[-+]\s+)/gm, '$1')
        // Markers only: `snake_case` and `@some_key` keep their underscores.
        .replace(/(?<![\w\\])[*_`]|(?<!\\)[*_`](?!\w)/g, '');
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
    if (this._toggleEquation(from, to, false)) return;
    this.pushUndo();
    var mDefault = EditorDefaults.snippets.inlineMath;
    var mWrap = '$' + (selText || mDefault) + '$';
    this.rawSource = this.rawSource.slice(0, from) + mWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + (selText || mDefault).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'block-math') {
    if (this._toggleEquation(from, to, true)) return;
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
    this.toggleLinePrefix('- ');
    return;
  }
  if (action === 'enum-list') {
    this.toggleLinePrefix('+ ');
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
  if (action === 'justify' || action === 'center' || action === 'align-right' || action === 'align-left') {
    this.applyAlignment(action.replace('align-', ''));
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
    var dsRe = /(#let\s+double-space\s*=\s*)(true|false)/g;
    var dsBefore = Array.from(this.rawSource.matchAll(dsRe));
    if (from === to && dsBefore.length && (this.rawSource.match(/\bdouble-space\b/g) || []).length > dsBefore.length) {
      // The document has a switch for this; flip every copy of it together.
      var dsAt = dsBefore.filter(function(m) { return m.index < from; }).pop() || dsBefore[0];
      var dsNext = dsAt[2] === 'true' ? 'false' : 'true';
      var dsMove = function(o) {
        return dsBefore.reduce(function(sum, m) { return m.index < o ? sum + dsNext.length - m[2].length : sum; }, o);
      };
      this.pushUndo();
      this.rawSource = this.rawSource.replace(dsRe, '$1' + dsNext);
      this.cursors = [{ anchor: dsMove(from), head: dsMove(to), preferredX: null }];
      this.render();
      return;
    }
    var dsStyle = TypstWasmBridge.styleAt(from, this.rawSource, 'text');
    this._applyLeadingSpacing(dsStyle && dsStyle.lead / dsStyle.size >= 1.3 ? '0.65em' : '1.35em');
    return;
  }
  if ((action === 'rect' || action === 'quote' || action === 'columns') && from === to) {
    // Without a selection these apply to the paragraph at the caret.
    var paraBounds = this.getEffectiveBlockBounds(from, to);
    var paraText = this.rawSource.slice(paraBounds.start, paraBounds.end);
    if (paraText.trim() && !/^\s*#/.test(paraText)) {
      from = paraBounds.start;
      to = paraBounds.end;
      selText = paraText;
    }
  }
  if (action === 'rect') {
    var rExisting = this.isCursorInsideFuncCall('rect', from);
    this.pushUndo();
    if (rExisting && rExisting.hasBody) {
      var rInner = this.rawSource.slice(rExisting.bodyStart, rExisting.bodyEnd).trim();
      this.rawSource = this.rawSource.slice(0, rExisting.start) + rInner + this.rawSource.slice(rExisting.end);
      this.cursors = [{ anchor: rExisting.start, head: rExisting.start + rInner.length, preferredX: null }];
    } else {
      var rDef = EditorDefaults.snippets.rectBlock;
      var rHead = '#rect(inset: 10pt, radius: 4pt)[\n  ';
      var rBlock = rHead + (selText || rDef) + '\n]';
      this.rawSource = this.rawSource.slice(0, from) + rBlock + this.rawSource.slice(to);
      this.cursors = [{ anchor: from + rHead.length, head: from + rHead.length + (selText || rDef).length, preferredX: null }];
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
    if (TypstVFS.inBrowser) {
      location.hash = '';
      return;
    }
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
    await this.saveDocumentZip(version);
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
      var pdfBytes = await TypstWasmBridge.compilePdf(exportSource, exportFile);
      var pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      var pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, '_blank');
    } catch (err) {
      showToast('PDF compile error: ' + formatCompileErrorMessage(err, exportSource, exportFile));
    }
    return;
  }

  if (action === 'export-svg') {
    if (!exportSvg) {
      showToast('Preparing SVG…');
      return;
    }
    this.downloadBlob(new Blob([exportSvg], { type: 'image/svg+xml;charset=utf-8' }), exportBase + '.svg');
    return;
  }

  if (action === 'export-png') {
    if (!exportSvg) {
      showToast('Preparing PNG…');
      return;
    }
    var svgData = exportSvg;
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
    var pages = version ? version.pages : TypstWasmBridge.getPageSvgs();
    if (pages.length === 0) {
      showToast('Preparing HTML…');
      return;
    }
    var pagesMarkup = pages
      .map(function(svg) { return '<div class="typst-svg-page">' + svg + '</div>'; })
      .join('\n');
    var compiledHtml =
      '<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(exportFile) + '</title>' +
      '<style>body{margin:0;padding:24px;background:#f7f7f5;display:flex;flex-direction:column;align-items:center;gap:20px;}.typst-svg-page{background:#fff;box-shadow:0 2px 12px rgba(0,0,0,0.08);max-width:100%;}.typst-svg-page svg{display:block;max-width:100%;height:auto;}</style>' +
      '</head><body>' + pagesMarkup + '</body></html>';
    this.downloadBlob(new Blob([compiledHtml], { type: 'text/html;charset=utf-8' }), exportBase + '.html');
    return;
  }

  // Print the real compiled PDF (no SVG DOM printing)
  if (action === 'print') {
    try {
      showToast('Preparing PDF for print…');
      var printPdfBytes = await TypstWasmBridge.compilePdf(exportSource, exportFile);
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
      showToast('Print error: ' + formatCompileErrorMessage(printErr, exportSource, exportFile));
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
  return this._setSetRuleArgs('page', updates, this._effectiveSetRule('page', 0).rules.pop() || null);
};

// Update named arguments of `rule`, a top-level `#set <fn>(...)` statement, or
// add a new rule behind the document's opening code when it is null. A null
// value removes that argument.
TypstWYSIWYGEditor.prototype._setSetRuleArgs = function(fnName, updates, rule) {
  var src = this.rawSource;
  var m = null;
  if (rule) {
    m = new RegExp('#set\\s+' + fnName + '\\s*\\(').exec(rule.text);
    m.index += rule.start;
  }
  this.pushUndo();
  if (!m) {
    var parts = [];
    Object.keys(updates).forEach(function(k) {
      if (updates[k] !== null && updates[k] !== undefined) parts.push(k + ': ' + updates[k]);
    });
    if (!parts.length) return;
    var insertAt = this._effectiveSetRule(fnName, 0).insertAt;
    var line = '#set ' + fnName + '(' + parts.join(', ') + ')';
    line = insertAt ? '\n' + line : line + '\n';
    this.rawSource = src.slice(0, insertAt) + line + src.slice(insertAt);
    this.cursors = this.cursors.map(function(c) {
      function moved(o) { return o >= insertAt ? o + line.length : o; }
      return { anchor: moved(c.anchor), head: moved(c.head), preferredX: null };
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

// The link around from..to: { start, end, url, text }, where `text` is the code
// of what it shows, or null. A call also has where its destination is.
TypstWYSIWYGEditor.prototype._linkAt = function(from, to) {
  var src = this.rawSource;
  var call = this.findEnclosingFuncCall('link', from);
  if (call && call.hasArgs && to <= call.end) {
    var dest = /^\s*(?:"((?:[^"\\]|\\.)*)"|<[^<>\s]+>)/.exec(call.argsStr);
    var raw = dest ? dest[0] : call.argsStr;
    var second = /^\s*,\s*(?:"((?:[^"\\]|\\.)*)"|\[([\s\S]*)\])\s*$/.exec(call.argsStr.slice(raw.length));
    return {
      start: call.start,
      end: call.end,
      url: dest && dest[1] !== undefined ? dest[1].replace(/\\(["\\])/g, '$1') : raw.trim(),
      text: call.hasBody ? src.slice(call.bodyStart, call.bodyEnd) : second ? second[1] || second[2] || '' : null,
      destStart: call.argsStart + 1,
      destEnd: call.argsStart + 1 + raw.length,
    };
  }
  var lineStart = src.lastIndexOf('\n', from - 1) + 1;
  var re = /https?:\/\//g;
  re.lastIndex = lineStart;
  for (var m; (m = re.exec(src)) && m.index <= from;) {
    var end = bareUrlEnd(src, m.index, src.length);
    if (to <= end && classifyTypstOffset(src, m.index).mode === 'markup') {
      return { start: m.index, end: end, url: src.slice(m.index, end), text: null };
    }
  }
  return null;
};

// Asks where the selected text, the word at the caret or a new link should lead,
// or edits the link that is there.
TypstWYSIWYGEditor.prototype.promptLink = function() {
  var modal = document.getElementById('linkModal');
  var input = document.getElementById('linkUrlInput');
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var link = this._linkAt(from, to);
  if (!link) {
    var word = from === to ? this._wordRangeAt(from) : null;
    if (word) {
      from = word.start;
      to = word.end;
    }
    // Spaces at the ends of a selection are not part of the link.
    while (from < to && /\s/.test(this.rawSource[from])) from++;
    while (to > from && /\s/.test(this.rawSource[to - 1])) to--;
    link = { start: from, end: to, url: '', text: this.rawSource.slice(from, to), isNew: true };
  }
  link.code = this.rawSource.slice(link.start, link.end);
  this._linkEdit = link;
  input.value = link.url;
  document.getElementById('linkModalTitle').textContent = link.isNew ? 'Add link' : 'Edit link';
  document.getElementById('btnConfirmLink').textContent = link.isNew ? 'Add link' : 'Save';
  document.getElementById('btnRemoveLink').hidden = Boolean(link.isNew);
  modal.classList.add('open');
  setTimeout(function() { input.focus(); input.select(); }, EditorConfig.overlays.modalFocusDelayMs);
};

TypstWYSIWYGEditor.prototype.closeLinkPrompt = function() {
  this._linkEdit = null;
  document.getElementById('linkModal').classList.remove('open');
  if (this.viewMode === 'source' && this._sourceCm) this._sourceCm.focus();
  else if (this._activeInlineCm) this._activeInlineCm.instance.focus();
  else this.hiddenInput.focus({ preventScroll: true });
};

TypstWYSIWYGEditor.prototype.confirmLink = function(remove) {
  var link = this._linkEdit;
  if (!link) return;
  var typed = document.getElementById('linkUrlInput').value.trim();
  if (!typed && link.isNew) {
    showToast('Enter an address to link to');
    return;
  }
  if (this.rawSource.slice(link.start, link.end) !== link.code) {
    showToast('The document changed, so the link was not saved');
    this.closeLinkPrompt();
    return;
  }
  if (typed === link.url && !remove) {
    this.closeLinkPrompt();
    return;
  }

  var isLabel = /^<[^<>\s]+>$/.test(typed);
  var url = isLabel ? typed : normalizeLinkUrl(typed);
  var dest = isLabel ? url : JSON.stringify(url);
  var code;
  var textAt = 0;
  var textLength;
  if (remove || !typed) {
    // An address stays as text; escaped, so that Typst does not link it again.
    code = link.text !== null ? link.text
      : link.url.replace(/^(?:mailto|tel):/i, '').replace(/[\\@#$*_<~`]/g, '\\$&').replace('://', ':/\\/');
    textLength = code.length;
  } else if (link.destStart !== undefined) {
    code = link.code.slice(0, link.destStart - link.start) + dest + link.code.slice(link.destEnd - link.start);
  } else if (link.text) {
    code = isLabel ? '#link(' + dest + ')[' + link.text + ']' : createTypstLink(url, link.text);
    textAt = code.length - 1 - link.text.length;
    textLength = link.text.length;
  } else {
    // Without a text the address itself is shown, which needs no call when
    // Typst sees where it ends.
    var after = this.rawSource[link.end] || '';
    var isBare = !isLabel && parsePastedLinkUrl(url) && bareUrlEnd(url, 0, url.length) === url.length && /^(?:\s|$)/.test(after);
    code = isBare ? url : '#link(' + dest + ')';
  }

  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, link.start) + code + this.rawSource.slice(link.end);
  var at = link.start + textAt;
  this.cursors = [textLength === undefined
    ? { anchor: link.start + code.length, head: link.start + code.length, preferredX: null }
    : { anchor: at, head: at + textLength, preferredX: null }];
  this.render();
  this.scrollCursorIntoView();
  this.closeLinkPrompt();
};

import { EditorConfig, EditorDefaults, escapeHtml, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { saveDirectoryHandle } from './session-store.js';
import { icon } from './icons.js';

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
    TypstVFS.putFile(imgName, this.pendingImageDataUrl, 'image');
    this.pendingImageDataUrl = null;
    modal.classList.remove('open');
    this.insertTextAtCursors('#image("' + imgName + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
    showToast('Added ' + imgName + ' to workspace');
    this.hiddenInput.focus();
  }
};

TypstWYSIWYGEditor.prototype.promptNewEntryModal = function(kind) {
  var modal = document.getElementById('newFileModal');
  var input = document.getElementById('newFileNameInput');
  if (!modal || !input) return;
  var isFolder = kind === 'folder';
  document.getElementById('newFileModalTitle').textContent = isFolder ? 'New Folder' : 'New File';
  document.getElementById('newFileModalHint').textContent = isFolder
    ? 'Use / to create nested folders.'
    : 'Use / to create the folder path, for example chapters/01/intro.typ.';
  input.placeholder = isFolder ? 'chapters/01' : 'chapters/01/intro.typ';
  input.value = isFolder ? '' : (EditorConfig.files.defaultNewSectionPrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultNewSectionExt);
  modal.dataset.entryKind = isFolder ? 'folder' : 'file';
  modal.classList.add('open');
  setTimeout(function() {
    input.focus();
    input.select();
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
      if (labelEl) labelEl.textContent = '/ ' + renamed;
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
  if (!fObj || fObj.kind !== 'text') return;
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
  if (labelEl) labelEl.textContent = '/ ' + fObj.name;
  this.rawSource = fObj.content;
  this.cursors = [{ anchor: 0, head: 0, preferredX: null }];
  this.undoStack = [];
  this.redoStack = [];
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._lastThumbsSig = null;
  TypstWasmBridge.resetForFileSwitch();
  this.render(false);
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
  this.scheduleSessionSave();
};
TypstWYSIWYGEditor.prototype.jumpToSourceLocation = function(offset, fileName) {
  if (fileName && fileName !== TypstVFS.activeFile && TypstVFS.getFile(fileName)) {
    this.switchToFile(fileName);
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
      '<span>' + selCount + ' pages selected</span>' +
      '<div class="thumbs-export-actions">' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="pdf" title="Export selected pages as PDF">PDF</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="svg" title="Export selected pages as SVG">SVG</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="clear" title="Clear page selection">✕</button>' +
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
    showToast('Selected PDF export error: ' + (err.message || err));
  }
};

TypstWYSIWYGEditor.prototype.updateSidebarPanes = function() {
  var sb = document.getElementById('leftSidebar');
  if (!sb || !sb.classList.contains('open')) return;

  // 1. Real Per-Page Typst WASM SVG Thumbnails (cached so cursor movement only toggles classes)
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (thumbsPane) {
    var pageSvgs = TypstWasmBridge.getPageSvgs();
    var svgSig = pageSvgs.length + ':' + pageSvgs.map(function(s) { return s.length; }).join(',');
    if (this._lastThumbsSig !== svgSig) {
      this._lastThumbsSig = svgSig;
      var tHtml = '';
      if (pageSvgs.length > 0) {
        for (var p = 0; p < pageSvgs.length; p++) {
          tHtml +=
            '<div class="thumb-card" data-thumb-page="' + p + '" title="Click to jump · ⌘+Click / ⇧+Click to select multiple">' +
              '<div class="thumb-preview">' + pageSvgs[p] + '</div>' +
              '<div class="thumb-label">Page ' + (p + 1) + '</div>' +
            '</div>';
        }
      } else {
        tHtml = '<div style="font-size:11px;color:var(--text-faint);padding:6px;">Compiling Typst SVG preview…</div>';
      }
      thumbsPane.innerHTML = tHtml;
    }
    this.updateThumbSelectionUi();
  }

  // 2. Animated document outline and quick file switch
  var outlinePane = document.getElementById('sidePane-outline');
  if (outlinePane && this.lastCompile) {
    var fKeys = Object.keys(TypstVFS.files).filter(function(k) { return TypstVFS.files[k].kind === 'text'; });
    var items = this.lastCompile.outline || [];
    var outlineSignature = TypstVFS.activeFile + '|' + fKeys.join('|') + '|' + items.map(function(it) {
      return [it.kind, it.level, it.offset, it.title].join(':');
    }).join('|');
    if (this._outlineSignature !== outlineSignature) {
      this._outlineSignature = outlineSignature;
      var oHtml = '<div class="side-section-header"><span>Documents</span></div><div class="outline-files-strip">';
      for (var fk = 0; fk < fKeys.length; fk++) {
        var fnKey = fKeys[fk];
        oHtml += '<button type="button" class="outline-file-pill' + (fnKey === TypstVFS.activeFile ? ' active' : '') + '" data-vfs-switch="' + escapeHtml(fnKey) + '">' +
          icon('file') + '<span>' + escapeHtml(fnKey) + '</span></button>';
      }
      oHtml += '</div><div class="side-section-header outline-structure-title"><span>Structure</span></div>';
      if (items.length === 0) {
        oHtml += '<div class="side-empty">No headings or blocks</div>';
      } else {
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var cls = it.kind === 'heading' ? ('outline-lvl-' + Math.min(3, it.level || 1)) : ('outline-kind-' + it.kind);
          var badge = it.kind === 'heading' ? ('H' + it.level) : it.kind.slice(0, 3).toUpperCase();
          oHtml += '<button type="button" class="outline-item ' + cls + '" data-outline-offset="' + it.offset + '" style="--outline-index:' + Math.min(i, 10) + '">' +
            '<span class="outline-badge">' + badge + '</span>' +
            '<span class="outline-title">' + escapeHtml(it.title) + '</span></button>';
        }
      }
      outlinePane.innerHTML = oHtml;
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

  // 3. Errors & Warnings Panel
  var errHost = document.getElementById('errorsListHost');
  if (errHost) {
    var allDiags = TypstWasmBridge.getAllDiagnostics();
    if (allDiags.length === 0) {
      errHost.innerHTML = '<div class="side-empty-ok">' + icon('check') + 'No errors or warnings</div>';
    } else {
      errHost.innerHTML = allDiags.map(function(d) {
        var sev = d.severity === 'warning' ? 'warning' : 'error';
        var locStr = (d.file || TypstVFS.activeFile) + ' · Ln ' + ((d.line || 0) + 1) + ', Col ' + ((d.character || 0) + 1);
        return (
          '<div class="err-panel-card ' + sev + '" data-severity="' + sev + '" data-err-jump-offset="' + (d.offset || 0) + '" data-err-jump-file="' + escapeHtml(d.file || TypstVFS.activeFile) + '">' +
            '<div class="err-panel-meta">' +
              '<span class="err-sev-pill ' + sev + '">' + sev.toUpperCase() + '</span>' +
              '<span class="err-loc">' + escapeHtml(locStr) + '</span>' +
            '</div>' +
            '<div class="err-panel-msg">' + escapeHtml(d.message) + '</div>' +
            (d.hint ? '<div class="err-panel-hint">' + escapeHtml(d.hint) + '</div>' : '') +
          '</div>'
        );
      }).join('');
    }
  }

  // 4. Hierarchical workspace file tree with per-file actions
  var fileListEl = document.getElementById('fileTreeList');
  if (fileListEl) {
    var fileTreeSignature = TypstVFS.activeFile + '|' + Object.keys(TypstVFS.directories || {}).sort().join('|') + '|' + Object.keys(TypstVFS.files).sort().join('|');
    if (this._fileTreeSignature === fileTreeSignature) {
      var currentRows = fileListEl.querySelectorAll('[data-vfs-file]');
      for (var cr = 0; cr < currentRows.length; cr++) {
        currentRows[cr].classList.toggle('active', currentRows[cr].getAttribute('data-vfs-file') === TypstVFS.activeFile);
      }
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
    fileListEl.innerHTML = renderTree(root, 0) || '<div class="side-empty">No files yet</div>';
    }
  }

  // 5. Universe Packages
  this.renderUniversePackageList();
};

TypstWYSIWYGEditor.prototype.renderUniversePackageList = function() {
  var pkgListEl = document.getElementById('pkgInstalledList');
  if (!pkgListEl) return;
  var searchInput = document.getElementById('pkgSearchInput');
  var query = searchInput ? searchInput.value.trim() : '';
  if (!query) {
    pkgListEl.innerHTML = '<div class="side-empty">Search @preview/ packages</div>';
    return;
  }
  var results = TypstUniverseRegistry.search(query);
  if (results.length === 0) {
    pkgListEl.innerHTML = '<div class="side-empty">No matches</div>';
    return;
  }
  var pHtml = '';
  for (var k = 0; k < results.length; k++) {
    var pkg = results[k];
    pHtml +=
      '<div class="pkg-row" data-pkg-insert="' + escapeHtml(pkg.spec) + '" title="Click to insert #import &quot;' + escapeHtml(pkg.spec) + '&quot;">' +
        '<div style="min-width:0;flex:1;">' +
          '<div style="font-family:var(--font-mono);font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(pkg.spec) + '</div>' +
          '<div style="font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(pkg.description) + '</div>' +
        '</div>' +
        '<span class="outline-badge">+ import</span>' +
      '</div>';
  }
  pkgListEl.innerHTML = pHtml;
};

TypstWYSIWYGEditor.prototype.updateResponsiveScale = function() {
  if (!this.workspaceEl || !this.pageEl || !this.scaleStageEl) return;
  var workspaceStyle = window.getComputedStyle(this.workspaceEl);
  var workspaceGutter = (parseFloat(workspaceStyle.paddingLeft) || 0) + (parseFloat(workspaceStyle.paddingRight) || 0);
  var availW = Math.max(200, this.workspaceEl.clientWidth - workspaceGutter);
  var pageBaseW = EditorConfig.page.widthPx;
  this.pageEl.style.width = pageBaseW + 'px';

  var fitScale = availW < pageBaseW
    ? Math.max(EditorConfig.page.minScale, +(availW / pageBaseW).toFixed(3))
    : 1;
  var scale = this.zoomFactor !== null ? this.zoomFactor : fitScale;
  this.cursorEngine.scale = scale;

  this.scaleStageEl.style.width = Math.round(pageBaseW * scale) + 'px';
  this.pageEl.style.transform = scale !== 1 ? ('scale(' + scale + ')') : 'none';
  this.syncScaleStageHeight();

  var zoomBadge = document.getElementById('zoomBadge');
  if (zoomBadge) zoomBadge.textContent = Math.round(scale * 100) + '%';

  if (this.viewMode === 'wysiwyg') {
    this.cursorEngine.buildVisualLines();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
  }
};

TypstWYSIWYGEditor.prototype.updateFooterStats = function() {
  var pageEl = document.getElementById('footerPageInfo');
  if (pageEl) {
    var total = Math.max(1, TypstWasmBridge.pageCount || 1);
    var cur = Math.min(total, this.getActivePageIndex() + 1);
    pageEl.textContent = 'Page ' + cur + ' of ' + total;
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

TypstWYSIWYGEditor.prototype.updateToolbarActiveStates = function() {
  var c = this.cursors[0] || { anchor: 0, head: 0 };
  var head = c.head;
  var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, head - 1)) + 1;
  var lEnd = this.rawSource.indexOf('\n', head);
  if (lEnd === -1) lEnd = this.rawSource.length;
  var lineStr = this.rawSource.slice(lStart, lEnd);

  var scope = (this.lastCompile && this.lastCompile.scope) || null;
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var isJustify = Boolean(parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true'));
  var isDoubleSpace = Boolean(scope && scope.vars && scope.vars['double-space'] && scope.vars['double-space'].value === true);

  var isH1 = /^\s*=\s+/.test(lineStr);
  var isH2 = /^\s*==\s+/.test(lineStr);
  var isH3 = /^\s*===\s+/.test(lineStr);
  var isH4 = /^\s*====\s+/.test(lineStr);
  var isH5 = /^\s*=====\s+/.test(lineStr);
  var isH6 = /^\s*======\s+/.test(lineStr);
  var isAnyHeading = isH1 || isH2 || isH3 || isH4 || isH5 || isH6;

  var blockSel = document.getElementById('blockStyleSelect');
  if (blockSel) {
    blockSel.value = isH1 ? 'heading1' : (isH2 ? 'heading' : (isH3 ? 'heading3' : 'normal-text'));
  }

  var isCenter = Boolean(this.isCursorInsideAlign('center', head));
  var isRight = Boolean(this.isCursorInsideAlign('right', head));

  var activeMap = {
    'bullet-list': /^\s*-\s+/.test(lineStr),
    'enum-list': /^\s*\+\s+/.test(lineStr),
    'normal-text': !isAnyHeading,
    'heading1': isH1,
    'heading': isH2,
    'heading3': isH3,
    'justify': isJustify,
    'double-space': isDoubleSpace,
    'bold': this.isCursorInsideDelim('*', head),
    'italic': this.isCursorInsideDelim('_', head),
    'code': this.isCursorInsideDelim('`', head),
    'underline': this.isCursorInsideFuncCall('underline', head),
    'strike': this.isCursorInsideFuncCall('strike', head),
    'highlight': this.isCursorInsideFuncCall('highlight', head),
    'highlight-color': this.isCursorInsideFuncCall('highlight', head),
    'superscript': this.isCursorInsideFuncCall('super', head),
    'subscript': this.isCursorInsideFuncCall('sub', head),
    'smallcaps': this.isCursorInsideFuncCall('smallcaps', head),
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
      btn.classList.toggle('active', Boolean(activeMap[act]));
    }
  }
};

TypstWYSIWYGEditor.prototype.isCursorInsideDelim = function(delim, offset) {
  var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lEnd = this.rawSource.indexOf('\n', offset);
  if (lEnd === -1) lEnd = this.rawSource.length;
  var i = lStart;
  while (i < lEnd) {
    if (this.rawSource[i] === delim) {
      var close = this.rawSource.indexOf(delim, i + 1);
      if (close !== -1 && close < lEnd) {
        if (offset > i && offset <= close) return { open: i, close: close };
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return null;
};

TypstWYSIWYGEditor.prototype.isCursorInsideFuncCall = function(fnName, offset) {
  var prefix = '#' + fnName + '[';
  var searchFrom = Math.max(0, offset - 300);
  var idx = this.rawSource.lastIndexOf(prefix, offset);
  if (idx !== -1 && idx >= searchFrom) {
    var openBrk = idx + prefix.length - 1;
    var closeBrk = this.rawSource.indexOf(']', openBrk + 1);
    if (closeBrk !== -1 && offset >= idx && offset <= closeBrk + 1) {
      return { start: idx, bodyStart: openBrk + 1, bodyEnd: closeBrk, end: closeBrk + 1 };
    }
  }
  return null;
};

TypstWYSIWYGEditor.prototype.isCursorInsideAlign = function(alignVal, offset) {
  var re = new RegExp('#align\\(\\s*' + alignVal + '\\s*\\)\\[', 'g');
  var m;
  while ((m = re.exec(this.rawSource)) !== null) {
    var openBrk = m.index + m[0].length - 1;
    var closeBrk = this.rawSource.indexOf(']', openBrk + 1);
    if (closeBrk !== -1 && offset >= m.index && offset <= closeBrk + 1) {
      return { start: m.index, bodyStart: openBrk + 1, bodyEnd: closeBrk, end: closeBrk + 1 };
    }
  }
  return null;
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
  var self = this;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  var exportBase = EditorConfig.files.defaultExportBasename;

  if (action === 'undo') {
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

  if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-fit' || action === 'zoom-100') {
    if (action === 'zoom-fit') {
      this.zoomFactor = null;
    } else if (action === 'zoom-100') {
      this.zoomFactor = 1.0;
    } else {
      var curScale = this.cursorEngine.scale || 1;
      var delta = action === 'zoom-in' ? EditorConfig.page.zoomStep : -EditorConfig.page.zoomStep;
      this.zoomFactor = Math.max(
        EditorConfig.page.zoomMin,
        Math.min(EditorConfig.page.zoomMax, +(curScale + delta).toFixed(2))
      );
    }
    this.updateResponsiveScale();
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
    var paperName = action === 'page-a4' ? '"a4"' : (action === 'page-letter' ? '"us-letter"' : '"a5"');
    this.pushUndo();
    if (/#set\s+page\([^)]*paper\s*:\s*"[^"]+"/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+page\([^)]*paper\s*:\s*)"[^"]+"/, '$1' + paperName);
    } else if (/#set\s+page\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+page\(/, '#set page(paper: ' + paperName + ', ');
    } else {
      this.rawSource = '#set page(paper: ' + paperName + ')\n' + this.rawSource;
    }
    this.render();
    showToast('Paper: ' + paperName.replace(/"/g, '').toUpperCase());
    return;
  }

  if (action === 'page-margins-normal' || action === 'page-margins-narrow' || action === 'page-margins-wide') {
    var marginVal = action === 'page-margins-narrow' ? '0.5in' : (action === 'page-margins-wide' ? '1.25in' : '1in');
    this.pushUndo();
    if (/#set\s+page\([^)]*margin\s*:/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+page\([^)]*margin\s*:\s*)[^,)]+/, '$1' + marginVal);
    } else if (/#set\s+page\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+page\(/, '#set page(margin: ' + marginVal + ', ');
    } else {
      this.rawSource = '#set page(margin: ' + marginVal + ')\n' + this.rawSource;
    }
    this.render();
    showToast('Margins: ' + marginVal);
    return;
  }

  if (action === 'set-font-size' && extraVal) {
    this.pushUndo();
    var textWrap = '#text(size: ' + extraVal + ')[' + (selText || 'text') + ']';
    this.rawSource = this.rawSource.slice(0, from) + textWrap + this.rawSource.slice(to);
    var fsStart = from + ('#text(size: ' + extraVal + ')[').length;
    this.cursors = [{ anchor: fsStart, head: fsStart + (selText || 'text').length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'text-color' || action === 'highlight-color') {
    var colorPicker = document.getElementById('colorPickerInput');
    if (colorPicker) {
      colorPicker.value = action === 'text-color' ? '#1d4ed8' : '#fef08a';
      colorPicker.onchange = function() {
        var hex = colorPicker.value;
        var fn = action === 'text-color' ? 'text' : 'highlight';
        var inner = selText || 'text';
        var snippet = '#' + fn + '(fill: rgb("' + hex + '"))[' + inner + ']';
        self.pushUndo();
        self.rawSource = self.rawSource.slice(0, from) + snippet + self.rawSource.slice(to);
        var sOff = from + snippet.indexOf('[') + 1;
        self.cursors = [{ anchor: sOff, head: sOff + inner.length, preferredX: null }];
        self.render();
      };
      colorPicker.click();
    }
    return;
  }

  if (action === 'bold' || action === 'italic' || action === 'code') {
    var delim = action === 'bold' ? '*' : (action === 'italic' ? '_' : '`');
    var existingDelim = this.isCursorInsideDelim(delim, from);
    if (existingDelim) {
      this.pushUndo();
      var innerTxt = this.rawSource.slice(existingDelim.open + 1, existingDelim.close);
      this.rawSource = this.rawSource.slice(0, existingDelim.open) + innerTxt + this.rawSource.slice(existingDelim.close + 1);
      var newPos = Math.max(existingDelim.open, from - 1);
      this.cursors = [{ anchor: newPos, head: newPos, preferredX: null }];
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
    this.insertTextAtCursors(delim);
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
        .replace(/#(?:underline|strike|highlight|super|sub|smallcaps|text)(?:\([^)]*\))?\[([^\]]*)\]/g, '$1')
        .replace(/[*_`]/g, '');
    };
    var preserved = [];
    var segRe = /(```[\s\S]*?```|\$[^$]*\$)/g;
    var lastSeg = 0;
    var sm;
    while ((sm = segRe.exec(selText)) !== null) {
      if (sm.index > lastSeg) {
        preserved.push(stripPlainFormatting(selText.slice(lastSeg, sm.index)));
      }
      preserved.push(sm[0]);
      lastSeg = sm.index + sm[0].length;
    }
    if (lastSeg < selText.length) {
      preserved.push(stripPlainFormatting(selText.slice(lastSeg)));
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
    var curAlign = this.isCursorInsideAlign(alignMode, from);
    this.pushUndo();
    if (curAlign || action === 'align-left') {
      var anyAlign = curAlign || this.isCursorInsideAlign('center', from) || this.isCursorInsideAlign('right', from);
      if (anyAlign) {
        var innerAlign = this.rawSource.slice(anyAlign.bodyStart, anyAlign.bodyEnd).trim();
        this.rawSource = this.rawSource.slice(0, anyAlign.start) + innerAlign + this.rawSource.slice(anyAlign.end);
        this.cursors = [{ anchor: anyAlign.start, head: anyAlign.start + innerAlign.length, preferredX: null }];
      }
      this.render();
      return;
    }
    var cDef = EditorDefaults.snippets.centerBlock;
    var cBlock = '#align(' + alignMode + ')[\n  ' + (selText || cDef) + '\n]';
    var bodyOffset = from + 11 + alignMode.length;
    this.rawSource = this.rawSource.slice(0, from) + cBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: bodyOffset, head: bodyOffset + (selText || cDef).length, preferredX: null }];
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
    this.pushUndo();
    var qDef = selText || EditorDefaults.snippets.quoteBlock;
    var qBlock = '#quote(block: true)[\n  ' + qDef + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + qBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 23, head: from + 23 + qDef.length, preferredX: null }];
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
    showToast(saveResult && (saveResult.saved > 0 || saveResult.native || saveResult.privateSaved || saveResult.failed === 0) ? ('Saved ' + TypstVFS.activeFile) : 'Could not save ' + TypstVFS.activeFile);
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
      showToast('PDF compile error: ' + (err.message || err));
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
      showToast('Print error: ' + (printErr.message || printErr));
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
      ? '<div style="color:#38bdf8;margin-top:4px;">Tinymist LSP: connected</div>'
      : (lspErr
        ? '<div class="diag-card"><div style="font-weight:600;color:#fca5a5;">TINYMIST LSP ERROR</div><div>' + escapeHtml(lspErr) + '</div></div>'
        : '<div style="color:#94a3b8;margin-top:4px;">Tinymist LSP: loading worker…</div>');

    if (diags.length === 0) {
      diagPane.innerHTML =
        '<div style="color:#10b981;font-weight:600;">✓ 0 Diagnostics</div>' +
        '<div style="color:#94a3b8;margin-top:6px;">Compiled ' + TypstWasmBridge.pageCount + ' page(s) in ' + TypstWasmBridge.lastCompileMs + ' ms.</div>' +
        lspStatusLine;
    } else {
      diagPane.innerHTML =
        diags.map(function(d) {
          return (
            '<div class="diag-card ' + escapeHtml(d.severity) + '">' +
              '<div style="font-weight:600;color:#fca5a5;margin-bottom:4px;">' + escapeHtml((d.source ? d.source + ' · ' : '') + d.severity.toUpperCase()) + '</div>' +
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

// *************************************************************************/
// Extracted from new.html lines 6430-6934.

import { EditorConfig, EditorDefaults, escapeHtml, showToast } from './config.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';

/*************************************************************************
 * 12. SIDEBAR PANES, REAL WASM THUMBNAILS, EXPORTS & PRINT
 *************************************************************************/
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

TypstWYSIWYGEditor.prototype.toggleSidebar = function(forceOpen) {
  var sb = document.getElementById('leftSidebar');
  if (!sb) return;
  var isOpen = forceOpen !== undefined ? forceOpen : !sb.classList.contains('open');
  sb.classList.toggle('open', isOpen);
  sb.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  this.updateResponsiveScale();
  this.updateSidebarPanes();
};

TypstWYSIWYGEditor.prototype.getActivePageIndex = function() {
  var head = this.cursors[0] ? this.cursors[0].head : 0;
  var before = this.rawSource.slice(0, head);
  var matches = before.match(/#pagebreak\(\s*\)/g);
  return matches ? matches.length : 0;
};

TypstWYSIWYGEditor.prototype.updateSidebarPanes = function() {
  var sb = document.getElementById('leftSidebar');
  if (!sb || !sb.classList.contains('open')) return;

  // 1. Real Per-Page Typst WASM SVG Thumbnails
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (thumbsPane) {
    var pageSvgs = TypstWasmBridge.pageSvgs;
    var activePageIdx = this.getActivePageIndex();
    var tHtml = '';
    if (pageSvgs && pageSvgs.length > 0) {
      for (var p = 0; p < pageSvgs.length; p++) {
        tHtml +=
          '<div class="thumb-card' + (p === activePageIdx ? ' active' : '') + '" data-thumb-page="' + p + '">' +
            '<div class="thumb-preview">' + pageSvgs[p] + '</div>' +
            '<div class="thumb-label">Page ' + (p + 1) + '</div>' +
          '</div>';
      }
    } else {
      tHtml = '<div style="grid-column:1/-1;font-size:11px;color:var(--text-faint);padding:6px;">Compiling Typst SVG preview…</div>';
    }
    thumbsPane.innerHTML = tHtml;
  }

  // 2. Document Outline (Headings, Figures, Tables, Equations, Images)
  var outlinePane = document.getElementById('sidePane-outline');
  if (outlinePane && this.lastCompile) {
    var items = this.lastCompile.outline || [];
    if (items.length === 0) {
      outlinePane.innerHTML = '<div style="font-size:11.5px;color:var(--text-faint);padding:6px;">No headings, figures, tables, or equations yet.</div>';
    } else {
      var oHtml = '';
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var cls = it.kind === 'heading'
          ? ('outline-lvl-' + Math.min(3, it.level || 1))
          : ('outline-kind-' + it.kind);
        var badge = it.kind === 'heading' ? ('H' + it.level) : it.kind.slice(0, 3).toUpperCase();
        oHtml +=
          '<div class="outline-item ' + cls + '" data-outline-offset="' + it.offset + '">' +
            '<span class="outline-badge">' + badge + '</span>' +
            '<span>' + escapeHtml(it.title) + '</span>' +
          '</div>';
      }
      outlinePane.innerHTML = oHtml;
    }
  }

  // 3. Workspace File Tree Tab
  var fileListEl = document.getElementById('fileTreeList');
  if (fileListEl) {
    var fNames = Object.keys(TypstVFS.files);
    var fHtml = '';
    for (var f = 0; f < fNames.length; f++) {
      var fn = fNames[f];
      var fObj = TypstVFS.files[fn];
      var isAct = fn === TypstVFS.activeFile;
      fHtml +=
        '<div class="file-row' + (isAct ? ' active' : '') + '" data-vfs-file="' + escapeHtml(fn) + '">' +
          '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (fObj.kind === 'image' ? '🖼 ' : '📄 ') + escapeHtml(fn) + '</span>' +
          '<button type="button" class="side-btn" data-vfs-download="' + escapeHtml(fn) + '" title="Download file">↓</button>' +
        '</div>';
    }
    fileListEl.innerHTML = fHtml;
  }

  // 4. Real Typst Universe Registry Search Tab
  this.renderUniversePackageList();
};

TypstWYSIWYGEditor.prototype.renderUniversePackageList = function() {
  var pkgListEl = document.getElementById('pkgInstalledList');
  if (!pkgListEl) return;
  var searchInput = document.getElementById('pkgSearchInput');
  var query = searchInput ? searchInput.value : '';
  var results = TypstUniverseRegistry.search(query);
  if (results.length === 0) {
    pkgListEl.innerHTML = '<div style="font-size:11px;color:var(--text-faint);padding:4px;">No matching packages in Universe index.</div>';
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
  var availW = this.workspaceEl.clientWidth - EditorConfig.page.workspaceGutter;
  var pageBaseW = EditorConfig.page.widthPx;
  this.pageEl.style.width = pageBaseW + 'px';

  var scale = availW < pageBaseW ? Math.max(EditorConfig.page.minScale, +(availW / pageBaseW).toFixed(3)) : 1;
  this.cursorEngine.scale = scale;

  if (scale < 1) {
    this.pageEl.style.transform = 'scale(' + scale + ')';
    this.scaleStageEl.style.width = Math.round(pageBaseW * scale) + 'px';
    this.scaleStageEl.style.height = Math.round(this.pageEl.offsetHeight * scale) + 'px';
  } else {
    this.pageEl.style.transform = 'none';
    this.scaleStageEl.style.width = pageBaseW + 'px';
    this.scaleStageEl.style.height = 'auto';
  }

  var zoomBadge = document.getElementById('zoomBadge');
  if (zoomBadge) zoomBadge.textContent = Math.round(scale * 100) + '%';

  this.cursorEngine.buildVisualLines();
  this.cursorEngine.renderSelections(this.cursors);
  this.cursorEngine.renderCarets(this.cursors);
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

TypstWYSIWYGEditor.prototype.executeAction = async function(action) {
  var self = this;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);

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

  if (action === 'bold') {
    this.insertTextAtCursors('*');
    return;
  }
  if (action === 'italic') {
    this.insertTextAtCursors('_');
    return;
  }
  if (action === 'code') {
    this.insertTextAtCursors('`');
    return;
  }
  if (action === 'underline') {
    this.pushUndo();
    var uDefault = EditorDefaults.snippets.underline;
    var uWrap = '#underline[' + (selText || uDefault) + ']';
    this.rawSource = this.rawSource.slice(0, from) + uWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 11, head: from + 11 + (selText || uDefault).length, preferredX: null }];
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
  if (action === 'heading1' || action === 'heading') {
    var lvlPrefix = action === 'heading1' ? '= ' : '== ';
    var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
    this.pushUndo();
    this.rawSource = this.rawSource.slice(0, lStart) + lvlPrefix + this.rawSource.slice(lStart);
    this.cursors = [{ anchor: from + lvlPrefix.length, head: to + lvlPrefix.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'bullet-list') {
    var bStart = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
    this.pushUndo();
    this.rawSource = this.rawSource.slice(0, bStart) + '- ' + this.rawSource.slice(bStart);
    this.cursors = [{ anchor: from + 2, head: to + 2, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'center') {
    this.pushUndo();
    var cDef = EditorDefaults.snippets.centerBlock;
    var cBlock = '#align(center)[\n  ' + (selText || cDef) + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + cBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 18, head: from + 18 + (selText || cDef).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'rect') {
    this.pushUndo();
    var rDef = EditorDefaults.snippets.rectBlock;
    var rBlock = '#rect(inset: 10pt, radius: 4pt)[\n  ' + (selText || rDef) + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + rBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 35, head: from + 35 + (selText || rDef).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'table') {
    this.pushUndo();
    var tSnippet = EditorDefaults.snippets.table;
    this.rawSource = this.rawSource.slice(0, from) + tSnippet + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 21, head: from + 29, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'pagebreak') {
    this.insertTextAtCursors('\n#pagebreak()\n');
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
    TypstVFS.openNativeDirectory(function(loadedFile) {
      var fEntry = TypstVFS.getFile(loadedFile);
      if (fEntry) {
        self.rawSource = fEntry.content;
        document.getElementById('activeFileNameLabel').textContent = '/ ' + loadedFile;
        self.cursors = [{ anchor: 0, head: 0, preferredX: null }];
        self.toggleSidebar(true);
        self.render();
      }
    });
    return;
  }
  if (action === 'save-typ') {
    this.syncToVFS();
    var wroteNative = await TypstVFS.saveToNativeHandle(TypstVFS.activeFile, this.rawSource);
    if (wroteNative) {
      showToast('Saved ' + TypstVFS.activeFile + ' to local folder');
    } else {
      var typBlob = new Blob([this.rawSource], { type: 'text/plain;charset=utf-8' });
      this.downloadBlob(typBlob, TypstVFS.activeFile || EditorConfig.files.defaultMain);
      showToast('Downloaded ' + (TypstVFS.activeFile || EditorConfig.files.defaultMain));
    }
    return;
  }

  // Real Typst WASM Binary PDF Export
  if (action === 'save-pdf-tab') {
    try {
      showToast('Compiling PDF with Typst WASM…');
      var pdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      var pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, '_blank');
      showToast('Opened compiled Typst PDF in new tab');
    } catch (err) {
      showToast('PDF compile error: ' + (err.message || err));
    }
    return;
  }

  // Real Typst WASM Vector SVG Export
  if (action === 'export-svg') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Typst WASM compiler is still preparing SVG…');
      return;
    }
    this.downloadBlob(new Blob([TypstWasmBridge.fullSvg], { type: 'image/svg+xml;charset=utf-8' }), 'document.svg');
    showToast('Exported real Typst SVG vector');
    return;
  }

  // Real Typst WASM 2x PNG Raster Export
  if (action === 'export-png') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Typst WASM compiler is still preparing SVG…');
      return;
    }
    var svgData = TypstWasmBridge.fullSvg;
    var img = new Image();
    var svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    var svgUrl = URL.createObjectURL(svgBlob);
    img.onload = function() {
      var scaleFactor = EditorConfig.page.pngExportScale;
      var w = (img.naturalWidth || EditorConfig.page.widthPx);
      var h = (img.naturalHeight || EditorConfig.page.heightPx);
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
        if (pngBlob) self.downloadBlob(pngBlob, 'document.png');
        showToast('Exported 2× PNG from Typst SVG');
      }, 'image/png');
    };
    img.src = svgUrl;
    return;
  }

  // Real Typst Compiled HTML Export
  if (action === 'export-html') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Typst WASM compiler is still preparing output…');
      return;
    }
    var pagesMarkup = (TypstWasmBridge.pageSvgs.length ? TypstWasmBridge.pageSvgs : [TypstWasmBridge.fullSvg])
      .map(function(svg) { return '<div class="typst-svg-page">' + svg + '</div>'; })
      .join('\n');
    var compiledHtml =
      '<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(TypstVFS.activeFile) + '</title>' +
      '<style>body{margin:0;padding:24px;background:#f7f7f5;display:flex;flex-direction:column;align-items:center;gap:20px;}.typst-svg-page{background:#fff;box-shadow:0 2px 12px rgba(0,0,0,0.08);max-width:100%;}.typst-svg-page svg{display:block;max-width:100%;height:auto;}</style>' +
      '</head><body>' + pagesMarkup + '</body></html>';
    this.downloadBlob(new Blob([compiledHtml], { type: 'text/html;charset=utf-8' }), 'document.html');
    showToast('Exported compiled Typst HTML');
    return;
  }

  // Real Typst Compiled Print Output
  if (action === 'print') {
    var printMount = document.getElementById('typstPrintMount');
    if (printMount) {
      var svgs = TypstWasmBridge.pageSvgs.length ? TypstWasmBridge.pageSvgs : [TypstWasmBridge.fullSvg];
      printMount.innerHTML = svgs.map(function(s) {
        return '<div class="print-svg-page">' + s + '</div>';
      }).join('');
    }
    window.print();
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
  var perfBadge = document.getElementById('perfBadge');
  if (perfBadge) perfBadge.textContent = this.lastCompile.elapsedMs + ' ms';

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

  // Real Compiler Diagnostics Pane
  var diagPane = document.getElementById('dbgPane-diagnostics');
  if (diagPane) {
    var diags = TypstWasmBridge.diagnostics || [];
    if (diags.length === 0) {
      diagPane.innerHTML =
        '<div style="color:#10b981;font-weight:600;">✓ 0 Compiler Errors / Warnings</div>' +
        '<div style="color:#94a3b8;margin-top:6px;">Typst WASM compiled ' + TypstWasmBridge.pageSvgs.length + ' page(s) in ' + TypstWasmBridge.lastCompileMs + ' ms.</div>';
    } else {
      diagPane.innerHTML = diags.map(function(d) {
        return (
          '<div class="diag-card ' + escapeHtml(d.severity) + '">' +
            '<div style="font-weight:600;color:#fca5a5;margin-bottom:4px;">' + escapeHtml(d.severity.toUpperCase()) + '</div>' +
            '<div>' + escapeHtml(d.message) + '</div>' +
          '</div>'
        );
      }).join('');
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

import { EditorConfig, EditorDefaults, escapeHtml, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';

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
  if (this.workspaceEl) {
    this.workspaceEl.classList.toggle('sidebar-open', isOpen);
  }
  this.updateResponsiveScale();
  this.updateSidebarPanes();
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

  // 2. Document Outline (prefers Tinymist documentSymbol, falls back to AST outline)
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
            '<span class="outline-title">' + escapeHtml(it.title) + '</span>' +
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
    var svgDocIcon = '<svg class="file-icon-svg" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
    var svgImgIcon = '<svg class="file-icon-svg" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
    var svgDlIcon = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    for (var f = 0; f < fNames.length; f++) {
      var fn = fNames[f];
      var fObj = TypstVFS.files[fn];
      var isAct = fn === TypstVFS.activeFile;
      fHtml +=
        '<div class="file-row' + (isAct ? ' active' : '') + '" data-vfs-file="' + escapeHtml(fn) + '">' +
          '<span class="file-row-name">' + (fObj.kind === 'image' ? svgImgIcon : svgDocIcon) + '<span>' + escapeHtml(fn) + '</span></span>' +
          '<button type="button" class="side-btn icon-only-btn" data-vfs-download="' + escapeHtml(fn) + '" title="Download file">' + svgDlIcon + '</button>' +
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
  var query = searchInput ? searchInput.value.trim() : '';
  if (!query) {
    pkgListEl.innerHTML = '<div style="font-size:11px;color:var(--text-faint);padding:6px 4px;">Type above to search @preview/ packages in Typst Universe.</div>';
    return;
  }
  var results = TypstUniverseRegistry.search(query);
  if (results.length === 0) {
    pkgListEl.innerHTML = '<div style="font-size:11px;color:var(--text-faint);padding:6px 4px;">No matching packages for "' + escapeHtml(query) + '".</div>';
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
  var availW = Math.max(200, this.workspaceEl.clientWidth - EditorConfig.page.workspaceGutter);
  var pageBaseW = EditorConfig.page.widthPx;
  this.pageEl.style.width = pageBaseW + 'px';

  var fitScale = availW < pageBaseW
    ? Math.max(EditorConfig.page.minScale, +(availW / pageBaseW).toFixed(3))
    : 1;
  var scale = this.zoomFactor !== null ? this.zoomFactor : fitScale;
  this.cursorEngine.scale = scale;

  if (scale !== 1) {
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

  if (!this.svgViewMode) {
    this.cursorEngine.buildVisualLines();
    this.cursorEngine.renderSelections(this.cursors);
    this.cursorEngine.renderCarets(this.cursors);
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

  var activeMap = {
    'bullet-list': /^\s*-\s+/.test(lineStr),
    'enum-list': /^\s*\+\s+/.test(lineStr),
    'heading1': /^\s*=\s+/.test(lineStr),
    'heading': /^\s*==\s+/.test(lineStr),
    'heading3': /^\s*===\s+/.test(lineStr),
    'justify': isJustify,
    'double-space': isDoubleSpace,
    'bold': this.isCursorInsideDelim('*', head),
    'italic': this.isCursorInsideDelim('_', head),
    'code': this.isCursorInsideDelim('`', head),
    'underline': this.isCursorInsideFuncCall('underline', head),
    'strike': this.isCursorInsideFuncCall('strike', head),
    'highlight': this.isCursorInsideFuncCall('highlight', head),
    'center': this.isCursorInsideAlign('center', head),
    'align-right': this.isCursorInsideAlign('right', head),
    'toggle-svg-view': this.svgViewMode,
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

TypstWYSIWYGEditor.prototype.executeAction = async function(action) {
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
    TypstCompletionEngine.triggerManualCompletion(this.rawSource, c.head, TypstVFS.activeFile);
    this.updateLspPopup(true);
    return;
  }

  if (action === 'toggle-sidebar') {
    this.toggleSidebar();
    return;
  }

  if (action === 'toggle-svg-view') {
    this.toggleSvgViewMode();
    return;
  }

  if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-fit') {
    if (action === 'zoom-fit') {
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
    return;
  }

  if (action === 'page-a4' || action === 'page-letter') {
    var paperName = action === 'page-a4' ? '"a4"' : '"us-letter"';
    this.pushUndo();
    if (/#set\s+page\([^)]*paper\s*:\s*"[^"]+"/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+page\([^)]*paper\s*:\s*)"[^"]+"/, '$1' + paperName);
    } else if (/#set\s+page\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+page\(/, '#set page(paper: ' + paperName + ', ');
    } else {
      this.rawSource = '#set page(paper: ' + paperName + ')\n' + this.rawSource;
    }
    this.render();
    showToast('Set paper size to ' + paperName.replace(/"/g, '').toUpperCase());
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
  if (action === 'footnote') {
    this._toggleSimpleInlineFunc('footnote', EditorDefaults.snippets.footnote);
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
  if (action === 'heading1' || action === 'heading' || action === 'heading3') {
    var hTarget = action === 'heading1' ? '= ' : (action === 'heading' ? '== ' : '=== ');
    this.toggleLinePrefix(hTarget, EditorConfig.formatting.headingPrefixes);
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
  if (action === 'double-space') {
    this.pushUndo();
    if (/#let\s+double-space\s*=\s*false/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)false/, '$1true');
    } else if (/#let\s+double-space\s*=\s*true/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)true/, '$1false');
    } else {
      this.rawSource = '#let double-space = true\n#set par(leading: if double-space { 1.35em } else { 0.65em })\n' + this.rawSource;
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
    document.getElementById('btnSideNewFile').click();
    this.toggleSidebar(true);
    return;
  }
  if (action === 'open-file') {
    document.getElementById('btnSideUploadFile').click();
    this.toggleSidebar(true);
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
        TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(syncErr) {
          console.warn('Tinymist workspace sync failed:', syncErr);
        });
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
  if (action === 'save-pdf-tab') {
    try {
      showToast('Compiling PDF with Typst WASM…');
      var pdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      var pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, '_blank');
      showToast('Opened compiled Typst PDF in new tab');
    } catch (err) {
      console.error('PDF compile error:', err);
      showToast('PDF compile error: ' + (err.message || err));
    }
    return;
  }

  if (action === 'export-svg') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Typst WASM compiler is still preparing SVG…');
      return;
    }
    this.downloadBlob(new Blob([TypstWasmBridge.fullSvg], { type: 'image/svg+xml;charset=utf-8' }), exportBase + '.svg');
    showToast('Exported real Typst SVG vector');
    return;
  }

  if (action === 'export-png') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Typst WASM compiler is still preparing SVG…');
      return;
    }
    var svgData = TypstWasmBridge.fullSvg;
    var img = new Image();
    var svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    var svgUrl = URL.createObjectURL(svgBlob);
    img.onerror = function(err) {
      URL.revokeObjectURL(svgUrl);
      console.error('PNG export failed:', err);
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
        showToast('Exported 2× PNG from Typst SVG');
      }, 'image/png');
    };
    img.src = svgUrl;
    return;
  }

  if (action === 'export-html') {
    var pages = TypstWasmBridge.getPageSvgs();
    if (pages.length === 0) {
      showToast('Typst WASM compiler is still preparing output…');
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
    showToast('Exported compiled Typst HTML');
    return;
  }

  if (action === 'print') {
    var printMount = document.getElementById('typstPrintMount');
    if (printMount) {
      var svgs = TypstWasmBridge.getPageSvgs();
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
        '<div style="color:#10b981;font-weight:600;">✓ 0 Compiler Errors / Warnings</div>' +
        '<div style="color:#94a3b8;margin-top:6px;">Typst WASM compiled ' + TypstWasmBridge.pageCount + ' page(s) in ' + TypstWasmBridge.lastCompileMs + ' ms.</div>' +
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

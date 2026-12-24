import { editShownText, pressOnPage } from './page-click.js';
import { EditorConfig, escapeHtml, showToast, parsePastedLinkUrl, createTypstLink } from './config.js';
import { renderTypstMarkdownHtml } from './highlight.js';
import { TypstCompletionEngine, contentCallInsert } from './completion.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { isCheckbox } from './doc-context.js';
import { captionKey, clampToCaption, openCaptionAt, setupImageTools } from './figure-tools.js';
import { fitOpenCode } from './placed-layout.js';
import { openColorPicker } from './color-picker.js';
import { completesMk, lineBefore, opensFence } from './typst-mode.js';
import { isTouch, windowHeight } from './view-insets.js';
import { chipNear, setupTouch, takeTyped } from './touch.js';

/*************************************************************************
 * 11. CONTEXT-AWARE AUTOCOMPLETE, LOSSLESS TABLES & INPUT HANDLERS
 *************************************************************************/
TypstWYSIWYGEditor.prototype.updateLspPopup = function(manual, allowAutoOpen) {
  var self = this;
  var popup = document.getElementById('lspPopup');
  if (!popup) return;
  if (this.hasActiveRangeSelection() || this.cursors.length === 0 || this._activeInlineCm || this.viewMode !== 'wysiwyg') {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }
  var wasOpen = popup.classList.contains('open');
  if (!manual && !allowAutoOpen && !wasOpen) {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }
  var head = this.cursors[0].head;
  var items = TypstCompletionEngine.getCompletions(
    this.rawSource,
    head,
    this.lastCompile ? this.lastCompile.scope : null,
    TypstVFS.activeFile,
    Boolean(manual),
    Boolean(allowAutoOpen)
  );
  if (!items || items.length === 0) {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }

  this.lspItems = items;
  if (this.lspActiveIndex >= items.length) this.lspActiveIndex = 0;

  var activeItem = items[this.lspActiveIndex];
  var scope = this.lastCompile ? this.lastCompile.scope : null;

  var formatSigHtml = function(sigHint) {
    if (!sigHint || !sigHint.label) return escapeHtml(items[0].modeLabel || 'Tinymist LSP');
    var lbl = sigHint.label;
    var pIdx = sigHint.activeParameter || 0;
    var activeParam = sigHint.parameters && sigHint.parameters[pIdx];
    if (!activeParam || !activeParam.label) return escapeHtml(lbl);
    if (Array.isArray(activeParam.label) && activeParam.label.length === 2) {
      var s = activeParam.label[0], e = activeParam.label[1];
      return escapeHtml(lbl.slice(0, s)) + '<span class="lsp-sig-active-param">' + escapeHtml(lbl.slice(s, e)) + '</span>' + escapeHtml(lbl.slice(e));
    }
    if (typeof activeParam.label === 'string') {
      var idx = lbl.indexOf(activeParam.label);
      if (idx !== -1) {
        return escapeHtml(lbl.slice(0, idx)) + '<span class="lsp-sig-active-param">' + escapeHtml(activeParam.label) + '</span>' + escapeHtml(lbl.slice(idx + activeParam.label.length));
      }
    }
    return escapeHtml(lbl);
  };

  var positionPopup = function(pos) {
    var margin = 8;
    var gap = 6;
    var scale = self.cursorEngine.scale || 1;
    var caretTop = pos.clientY;
    var caretHeight = (pos.height || EditorConfig.hitTest.defaultLineHeightPx) * scale;
    var caretBottom = caretTop + caretHeight;
    var spaceBelow = Math.max(0, windowHeight() - margin - (caretBottom + gap));
    var spaceAbove = Math.max(0, (caretTop - gap) - margin);

    popup.style.maxHeight = '300px';
    var measuredRect = popup.getBoundingClientRect();
    var naturalH = Math.min(300, measuredRect.height || popup.scrollHeight || 160);
    var placeAbove = spaceBelow < naturalH && spaceAbove > spaceBelow;
    var allowedH = Math.max(72, Math.min(300, placeAbove ? spaceAbove : spaceBelow));
    popup.style.maxHeight = allowedH + 'px';

    var finalRect = popup.getBoundingClientRect();
    var finalW = finalRect.width || 250;
    var finalH = Math.min(allowedH, finalRect.height || naturalH);
    var left = Math.max(margin, Math.min(window.innerWidth - finalW - margin, pos.clientX));
    var top = placeAbove
      ? Math.max(margin, caretTop - gap - finalH)
      : (caretBottom + gap);

    popup.style.left = Math.round(left) + 'px';
    popup.style.top = Math.round(top) + 'px';
  };

  var renderPopupContents = function() {
    var pos = self.cursorEngine.sourceToVisualPosition(head);

    var sigHint = TypstCompletionEngine.getActiveSignatureHint();
    var html = '<div class="lsp-header"><span>' + formatSigHtml(sigHint) + '</span><span>Tab / ↵</span></div><div class="lsp-list">';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      html +=
        '<div class="lsp-item' + (i === self.lspActiveIndex ? ' active' : '') + '" data-lsp-idx="' + i + '">' +
          '<div class="lsp-left">' +
            '<span class="lsp-kind">' + escapeHtml(it.kind) + '</span>' +
            '<span>' + escapeHtml(it.label) + '</span>' +
          '</div>' +
          '<span class="lsp-detail">' + escapeHtml(it.detail || '') + '</span>' +
        '</div>';
    }
    // The doc pane is always present at a fixed height, so moving through the
    // list never resizes or repositions the popup.
    var curActive = items[self.lspActiveIndex];
    var docBody = curActive.documentation || (curActive.detail ? '`' + curActive.detail + '`' : '');
    html += '</div><div class="lsp-doc-pane">' + renderTypstMarkdownHtml(docBody, scope) + '</div>';
    var oldList = popup.querySelector('.lsp-list');
    var scrollTop = wasOpen && oldList ? oldList.scrollTop : 0;
    popup.innerHTML = html;
    popup.classList.add('open');
    positionPopup(pos);
    var list = popup.querySelector('.lsp-list');
    list.scrollTop = scrollTop;
    var row = list.querySelector('.lsp-item.active');
    var above = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    var below = row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += below;
  };

  renderPopupContents();

  if (activeItem && !activeItem._resolvedRequested) {
    activeItem._resolvedRequested = true;
    TypstCompletionEngine.resolveCompletionItem(activeItem).then(function() {
      if (self.lspItems && self.lspItems[self.lspActiveIndex] === activeItem && popup.classList.contains('open')) {
        renderPopupContents();
      }
    }).catch(function(err) {
      console.warn('LSP resolve update failed:', err);
    });
  }
};

TypstWYSIWYGEditor.prototype.acceptLspCompletion = function(idx) {
  var item = this.lspItems[idx !== undefined ? idx : this.lspActiveIndex];
  if (!item) return false;
  this.pushUndo();

  var liveHead = this.cursors[0] ? this.cursors[0].head : 0;
  var replaceStart = item.tokenStart;
  var replaceEnd = item.tokenEnd;
  if (
    typeof replaceStart !== 'number' ||
    typeof replaceEnd !== 'number' ||
    replaceStart > liveHead ||
    replaceEnd < liveHead ||
    (liveHead - replaceStart) > 80
  ) {
    var liveCtx = TypstCompletionEngine.detectContext(this.rawSource, liveHead);
    replaceStart = liveCtx ? liveCtx.tokenStart : liveHead;
    replaceEnd = liveCtx ? liveCtx.tokenEnd : liveHead;
  }

  var edits = [];
  if (Array.isArray(item.additionalTextEdits) && item.additionalTextEdits.length > 0) {
    var lines = this.rawSource.split('\n');
    var toOff = function(p) {
      var ln = Math.max(0, Math.min(p.line || 0, lines.length - 1));
      var ch = Math.max(0, Math.min(p.character || 0, lines[ln].length));
      var off = 0;
      for (var k = 0; k < ln; k++) off += lines[k].length + 1;
      return off + ch;
    };
    for (var i = 0; i < item.additionalTextEdits.length; i++) {
      var ed = item.additionalTextEdits[i];
      if (!ed || !ed.range) continue;
      edits.push({ start: toOff(ed.range.start), end: toOff(ed.range.end), text: ed.newText || '' });
    }
  }
  var chosen = contentCallInsert(item.label, this.rawSource, replaceStart, replaceEnd, item.insert) || item;
  edits.push({ start: replaceStart, end: replaceEnd, text: chosen.insert, isPrimary: true });
  edits.sort(function(a, b) { return b.start - a.start; });

  var newHead = replaceStart + chosen.insert.length - (chosen.cursorBack || 0);
  var shiftBeforePrimary = 0;
  for (var e = 0; e < edits.length; e++) {
    var cur = edits[e];
    if (!cur.isPrimary && cur.end <= replaceStart) {
      shiftBeforePrimary += cur.text.length - (cur.end - cur.start);
    }
    this.rawSource = this.rawSource.slice(0, cur.start) + cur.text + this.rawSource.slice(cur.end);
  }
  newHead += shiftBeforePrimary;

  this.cursors = [{ anchor: newHead, head: newHead, preferredX: null }];
  this.lspItems = [];
  var popup = document.getElementById('lspPopup');
  if (popup) popup.classList.remove('open');
  this.render();
  return true;
};

// Lossless Table Editing (preserves stroke, fill, inset, align, gutter, etc.)
TypstWYSIWYGEditor.prototype.findTableContextAt = function(offset) {
  for (var t = 0; t < this.tableRegistry.length; t++) {
    var tbl = this.tableRegistry[t];
    if (offset >= tbl.callStart && offset <= tbl.end) {
      var cols = Math.max(1, tbl.columns || 1);
      for (var c = 0; c < tbl.cells.length; c++) {
        var cell = tbl.cells[c];
        if (offset >= cell.openBracket && offset <= cell.closeBracket + 1) {
          return {
            tableIdx: t,
            table: tbl,
            cellIdx: c,
            rowIdx: Math.floor(c / cols),
            colIdx: c % cols,
            cell: cell,
            cols: cols,
            rows: Math.ceil(tbl.cells.length / cols)
          };
        }
      }
    }
  }
  return null;
};

// Vertical arrow navigation inside tables: moves between the cells above/below
// in the same column, preserving the caret's horizontal position. Returns false
// to fall back to generic visual-line movement when not applicable.
TypstWYSIWYGEditor.prototype.navigateTableCellVertical = function(ctx, lineDelta, cur) {
  if (cur.preferredX === null) {
    cur.preferredX = this.cursorEngine.sourceToVisualPosition(cur.head).x;
  }

  // Caret on the opening bracket of the first cell: Down enters row 0, Up falls back to generic movement
  var inHeaderZone = cur.head < ctx.cell.bodyStart;
  if (inHeaderZone && lineDelta < 0) return false;

  // Multi-line cells: walk the cell's own visual lines before switching rows.
  // Only a visual line that strictly belongs to this cell counts: neighboring
  // cells in the same table row share the caret's line height, so a plain
  // moveByVisualLine can hit-test right back into the current cell.
  if (!inHeaderZone) {
    var vls = this.cursorEngine.visualLines;
    var curTop = null;
    for (var li = 0; li < vls.length; li++) {
      if (cur.head >= vls[li].start && cur.head <= vls[li].end) { curTop = vls[li].top; break; }
    }
    if (curTop !== null) {
      var bestLine = null;
      for (var lj = 0; lj < vls.length; lj++) {
        var vl2 = vls[lj];
        if (vl2.start < ctx.cell.bodyStart || vl2.end > ctx.cell.bodyEnd) continue;
        if (lineDelta > 0 ? vl2.top <= curTop : vl2.top >= curTop) continue;
        if (!bestLine || (lineDelta > 0 ? vl2.top < bestLine.top : vl2.top > bestLine.top)) bestLine = vl2;
      }
      if (bestLine) {
        var inCellPt = this.cursorEngine.modelToClient(cur.preferredX, bestLine.midY);
        var inCellOff = this.cursorEngine.visualToSourcePosition(inCellPt.x, inCellPt.y);
        if (inCellOff < bestLine.start) inCellOff = bestLine.start;
        if (inCellOff > bestLine.end) inCellOff = bestLine.end;
        cur.head = cur.anchor = inCellOff;
        return true;
      }
    }
  }

  var targetRow = inHeaderZone ? 0 : ctx.rowIdx + lineDelta;
  var targetCol = ctx.colIdx;
  var targetCell = null;
  if (targetRow >= 0 && targetRow < ctx.rows) {
    targetCell = ctx.table.cells[targetRow * ctx.cols + ctx.colIdx];
    if (!targetCell) {
      // Ragged last row: fall back to the closest existing column
      for (var cc = ctx.cols - 1; cc >= 0; cc--) {
        var altCell = ctx.table.cells[targetRow * ctx.cols + cc];
        if (altCell) { targetCell = altCell; targetCol = cc; break; }
      }
    }
  }

  // First/last row: leave the table entirely
  if (!targetCell) {
    var exitOff = this.offsetInLineBeside(ctx.table.callStart, ctx.table.end, lineDelta, cur.preferredX);
    if (exitOff === null) exitOff = lineDelta < 0 ? ctx.table.headerEnd : ctx.table.end;
    cur.head = cur.anchor = exitOff;
    return true;
  }

  var tdEl = this.contentEl.querySelector(
    '.typ-table[data-table-idx="' + ctx.tableIdx + '"] td[data-row-idx="' + targetRow + '"][data-col-idx="' + targetCol + '"]'
  );
  if (!tdEl) return false;
  var lineEls = tdEl.querySelectorAll('.vline');
  if (lineEls.length === 0) return false;
  var targetLineEl = lineDelta > 0 ? lineEls[0] : lineEls[lineEls.length - 1];
  var lineRect = targetLineEl.getBoundingClientRect();
  var hitPt = this.cursorEngine.modelToClient(cur.preferredX, 0);
  var moved = this.cursorEngine.visualToSourcePosition(hitPt.x, (lineRect.top + lineRect.bottom) / 2);
  if (moved < targetCell.bodyStart) moved = targetCell.bodyStart;
  if (moved > targetCell.bodyEnd) moved = targetCell.bodyEnd;
  cur.head = moved;
  cur.anchor = moved;
  return true;
};

TypstWYSIWYGEditor.prototype.applySelectedTableCellsHighlight = function() {
  var tds = this.contentEl.querySelectorAll('.typ-table td.td-selected');
  for (var i = 0; i < tds.length; i++) tds[i].classList.remove('td-selected');
  if (!this.selectedTableCells) return;
  var sel = this.selectedTableCells;
  var rMin = Math.min(sel.r1, sel.r2), rMax = Math.max(sel.r1, sel.r2);
  var cMin = Math.min(sel.c1, sel.c2), cMax = Math.max(sel.c1, sel.c2);
  var allTds = this.contentEl.querySelectorAll('.typ-table[data-table-idx="' + sel.tableIdx + '"] td');
  for (var j = 0; j < allTds.length; j++) {
    var td = allTds[j];
    var r = parseInt(td.getAttribute('data-row-idx'), 10);
    var c = parseInt(td.getAttribute('data-col-idx'), 10);
    if (r >= rMin && r <= rMax && c >= cMin && c <= cMax) {
      td.classList.add('td-selected');
    }
  }
};

// Preserves all non-cell named and positional arguments when rewriting #table(...)
TypstWYSIWYGEditor.prototype.rebuildTableSource = function(tbl, newCols, grid2D, targetRow, targetCol) {
  var preservedArgs = [];
  var foundColumnsArg = false;

  if (tbl.parsedArgs && tbl.parsedArgs._namedList) {
    for (var nIdx = 0; nIdx < tbl.parsedArgs._namedList.length; nIdx++) {
      var named = tbl.parsedArgs._namedList[nIdx];
      if (named.key === 'columns') {
        preservedArgs.push('columns: ' + newCols);
        foundColumnsArg = true;
      } else {
        preservedArgs.push(named.raw);
      }
    }
  }
  if (!foundColumnsArg) {
    preservedArgs.unshift('columns: ' + newCols);
  }
  if (tbl.parsedArgs && tbl.parsedArgs._pos) {
    for (var pIdx = 0; pIdx < tbl.parsedArgs._pos.length; pIdx++) {
      preservedArgs.push(tbl.parsedArgs._pos[pIdx].raw);
    }
  }

  var cellStrings = [];
  for (var r = 0; r < grid2D.length; r++) {
    for (var c = 0; c < newCols; c++) {
      var val = (grid2D[r] && grid2D[r][c] !== undefined) ? grid2D[r][c] : '';
      cellStrings.push('[' + val + ']');
    }
  }

  var newTableCall = '#table(' + preservedArgs.concat(cellStrings).join(', ') + ')';
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, tbl.callStart) + newTableCall + this.rawSource.slice(tbl.end);
  this.selectedTableCells = null;
  this.render();

  var updatedTbl = this.tableRegistry[0];
  for (var t = 0; t < this.tableRegistry.length; t++) {
    if (this.tableRegistry[t].callStart === tbl.callStart) {
      updatedTbl = this.tableRegistry[t];
      break;
    }
  }
  if (updatedTbl && updatedTbl.cells.length > 0) {
    var clampedR = Math.max(0, Math.min(grid2D.length - 1, targetRow || 0));
    var clampedC = Math.max(0, Math.min(newCols - 1, targetCol || 0));
    var idx = Math.min(updatedTbl.cells.length - 1, clampedR * newCols + clampedC);
    var dest = updatedTbl.cells[idx].bodyStart;
    this.cursors = [{ anchor: dest, head: dest, preferredX: null }];
    this.render();
  }
};

TypstWYSIWYGEditor.prototype.extractTableGrid = function(tbl) {
  var cols = Math.max(1, tbl.columns || 1);
  var rows = Math.max(1, Math.ceil(tbl.cells.length / cols));
  var grid = [];
  for (var r = 0; r < rows; r++) {
    var rowArr = [];
    for (var c = 0; c < cols; c++) {
      var cell = tbl.cells[r * cols + c];
      rowArr.push(cell ? this.rawSource.slice(cell.bodyStart, cell.bodyEnd) : '');
    }
    grid.push(rowArr);
  }
  return { cols: cols, rows: rows, grid: grid };
};

TypstWYSIWYGEditor.prototype.performTableOperation = function(op) {
  var ctx = this.findTableContextAt(this.cursors[0].head);
  var tableIdx = ctx ? ctx.tableIdx : this.contextTableTarget.tableIdx;
  var rowIdx = ctx ? ctx.rowIdx : this.contextTableTarget.rowIdx;
  var colIdx = ctx ? ctx.colIdx : this.contextTableTarget.colIdx;
  var tbl = this.tableRegistry[tableIdx];
  if (!tbl) return;

  var info = this.extractTableGrid(tbl);
  var grid = info.grid;
  var cols = info.cols;
  var rows = info.rows;

  if (op === 'add-row-above' || op === 'add-row-below') {
    var insRow = op === 'add-row-above' ? rowIdx : rowIdx + 1;
    var emptyRow = [];
    for (var c = 0; c < cols; c++) emptyRow.push('');
    grid.splice(insRow, 0, emptyRow);
    this.rebuildTableSource(tbl, cols, grid, insRow, colIdx);
  } else if (op === 'add-col-before' || op === 'add-col-after') {
    var insCol = op === 'add-col-before' ? colIdx : colIdx + 1;
    for (var r = 0; r < rows; r++) {
      grid[r].splice(insCol, 0, '');
    }
    this.rebuildTableSource(tbl, cols + 1, grid, rowIdx, insCol);
  } else if (op === 'remove-row') {
    if (rows <= 1) {
      grid[0] = grid[0].map(function() { return ''; });
      this.rebuildTableSource(tbl, cols, grid, 0, colIdx);
    } else {
      grid.splice(rowIdx, 1);
      this.rebuildTableSource(tbl, cols, grid, Math.max(0, rowIdx - 1), colIdx);
    }
  } else if (op === 'remove-col') {
    if (cols <= 1) {
      for (var r2 = 0; r2 < rows; r2++) grid[r2][0] = '';
      this.rebuildTableSource(tbl, 1, grid, rowIdx, 0);
    } else {
      for (var r3 = 0; r3 < rows; r3++) grid[r3].splice(colIdx, 1);
      this.rebuildTableSource(tbl, cols - 1, grid, rowIdx, Math.max(0, colIdx - 1));
    }
  }
};

TypstWYSIWYGEditor.prototype.handleSelectedTableCellsDelete = function() {
  if (!this.selectedTableCells) return false;
  var sel = this.selectedTableCells;
  var tbl = this.tableRegistry[sel.tableIdx];
  if (!tbl) {
    this.selectedTableCells = null;
    return false;
  }
  var info = this.extractTableGrid(tbl);
  var grid = info.grid;
  var cols = info.cols;
  var rows = info.rows;

  var rMin = Math.min(sel.r1, sel.r2), rMax = Math.max(sel.r1, sel.r2);
  var cMin = Math.min(sel.c1, sel.c2), cMax = Math.max(sel.c1, sel.c2);

  var isFullRows = (cMin === 0 && cMax === cols - 1);
  var isFullCols = (rMin === 0 && rMax === rows - 1);

  if (isFullRows && (rMax - rMin + 1) < rows) {
    grid.splice(rMin, rMax - rMin + 1);
    this.rebuildTableSource(tbl, cols, grid, Math.min(rMin, grid.length - 1), 0);
    showToast('Deleted selected table row(s)');
    return true;
  }

  if (isFullCols && (cMax - cMin + 1) < cols) {
    var removeCount = cMax - cMin + 1;
    for (var r = 0; r < rows; r++) {
      grid[r].splice(cMin, removeCount);
    }
    this.rebuildTableSource(tbl, cols - removeCount, grid, 0, Math.min(cMin, cols - removeCount - 1));
    showToast('Deleted selected table column(s)');
    return true;
  }

  for (var rr = rMin; rr <= rMax; rr++) {
    for (var cc = cMin; cc <= cMax; cc++) {
      if (grid[rr] && grid[rr][cc] !== undefined) grid[rr][cc] = '';
    }
  }
  this.rebuildTableSource(tbl, cols, grid, rMin, cMin);
  showToast('Cleared selected table cells');
  return true;
};

// Word & Paragraph Selection Helpers for Double-Click and Triple-Click
TypstWYSIWYGEditor.prototype.getWordBoundsAt = function(offset) {
  var src = this.rawSource;
  var len = src.length;
  var isWordChar = function(ch) {
    return /[a-zA-Z0-9_#\-]/.test(ch);
  };
  var start = Math.max(0, Math.min(len, offset));
  var end = start;
  if (start > 0 && (start === len || !isWordChar(src[start])) && isWordChar(src[start - 1])) {
    start--;
    end--;
  }
  while (start > 0 && isWordChar(src[start - 1])) start--;
  while (end < len && isWordChar(src[end])) end++;
  return { start: start, end: end };
};

// Up and down keep to the lines on the page within a block, and go to the next
// line of the source at its edges: a blank line or closed code is not skipped.
var CODE_INDENT = 30; // where the text of a code editor starts, in px
var CODE_CHAR = 6.9;

// Of a blank line, `end` is behind its line break.
function blockEnd(raw, block) {
  return block.end > block.start && raw[block.end - 1] === '\n' ? block.end - 1 : block.end;
}

// The rows of a block on the page, from top to bottom.
function rowsOf(editor, start, end) {
  return editor.cursorEngine.visualLines.filter(function(line) { return line.start >= start && line.end <= end; });
}

// The place closest to `x` in `row`, or in one beside it: the cells of a table.
function offsetOnRow(editor, rows, row, x) {
  var off = function(r) { return Math.max(r.left - x, x - r.right, 0); };
  rows.forEach(function(other) {
    if (row.region && other.region.key !== row.region.key) return;
    if (Math.abs(other.midY - row.midY) <= EditorConfig.hitTest.lineGroupToleranceY && off(other) < off(row)) row = other;
  });
  var point = editor.cursorEngine.modelToClient(x, row.midY);
  return Math.max(row.start, Math.min(row.end, editor.cursorEngine.visualToSourcePosition(point.x, point.y)));
}

// The place in the source line above (`dir` -1) or below what is between `start`
// and `end` that is closest to `x`. Null at the edges of the file.
TypstWYSIWYGEditor.prototype.offsetInLineBeside = function(start, end, dir, x) {
  var raw = this.rawSource;
  var edge = dir > 0 ? raw.indexOf('\n', end) : start > 0 ? raw.lastIndexOf('\n', start - 1) : -1;
  if (edge === -1) return null;
  var lineStart = dir > 0 ? edge + 1 : edge > 0 ? raw.lastIndexOf('\n', edge - 1) + 1 : 0;
  var lineEnd = dir > 0 ? raw.indexOf('\n', lineStart) : edge;
  if (lineEnd === -1) lineEnd = raw.length;
  if (lineStart === lineEnd) return lineStart;

  // Text is met at its first or last row, wherever its source line is broken.
  var nodes = this.lastCompile ? this.lastCompile.astNodes : [];
  var on = (this._renderedBlocks || []).map(function(block, i) { return { start: block.start, end: blockEnd(raw, block), node: nodes[i] || {} }; })
    .filter(function(block) { return block.start <= lineEnd && block.end >= lineStart; });
  var block = on[dir > 0 ? 0 : on.length - 1];
  if (block && /^(?:paragraph|heading|list-item|table-block)$/.test(block.node.type)) {
    var rows = rowsOf(this, block.start, block.end);
    if (rows.length) {
      return offsetOnRow(this, rows, rows[dir > 0 ? 0 : rows.length - 1], x);
    }
  }
  var column = Math.max(0, Math.round((x - EditorConfig.page.paddingH - CODE_INDENT) / CODE_CHAR));
  return Math.min(lineEnd, lineStart + column);
};

TypstWYSIWYGEditor.prototype.moveByLine = function(head, dir, x) {
  var raw = this.rawSource;
  var engine = this.cursorEngine;
  var start = raw.lastIndexOf('\n', head - 1) + 1;
  if (head === 0) start = 0;
  var end = raw.indexOf('\n', head);
  if (end === -1) end = raw.length;
  var block = (this._renderedBlocks || []).find(function(b) { return head >= b.start && head <= blockEnd(raw, b); });
  if (block) {
    start = block.start;
    end = blockEnd(raw, block);
    var rows = rowsOf(this, start, end);
    var row = engine.visualLines[engine.sourceToVisualPosition(head).vlineIndex];
    var at = rows.indexOf(row);
    for (var i = at + dir; at !== -1 && rows[i]; i += dir) {
      var isOther = row.region && rows[i].region.key !== row.region.key;
      if (!isOther && (rows[i].midY - row.midY) * dir <= EditorConfig.hitTest.lineGroupToleranceY) continue;
      // The same distance into another column.
      return offsetOnRow(this, rows, rows[i], isOther ? x + rows[i].region.left - row.region.left : x);
    }
  }
  var beside = this.offsetInLineBeside(start, end, dir, x);
  return beside === null ? (dir > 0 ? raw.length : 0) : beside;
};

TypstWYSIWYGEditor.prototype.moveByWordOffset = function(offset, dir) {
  var src = this.rawSource;
  var len = src.length;
  var isWord = function(ch) { return /[a-zA-Z0-9_#\-]/.test(ch); };
  var isSpace = function(ch) { return /\s/.test(ch); };
  var pos = Math.max(0, Math.min(len, offset));

  if (dir < 0) {
    while (pos > 0 && isSpace(src[pos - 1])) pos--;
    if (pos > 0 && isWord(src[pos - 1])) {
      while (pos > 0 && isWord(src[pos - 1])) pos--;
    } else if (pos > 0) {
      while (pos > 0 && !isWord(src[pos - 1]) && !isSpace(src[pos - 1])) pos--;
    }
    return this.cursorEngine.isInsideEscape(pos) ? pos - 1 : pos;
  } else {
    while (pos < len && isSpace(src[pos])) pos++;
    if (pos < len && isWord(src[pos])) {
      while (pos < len && isWord(src[pos])) pos++;
    } else if (pos < len) {
      while (pos < len && !isWord(src[pos]) && !isSpace(src[pos])) pos++;
    }
    return this.cursorEngine.isInsideEscape(pos) ? this.moveByWordOffset(pos, 1) : pos;
  }
};

TypstWYSIWYGEditor.prototype.getParagraphBoundsAt = function(offset) {
  var src = this.rawSource;
  if (this.lastCompile && this.lastCompile.astNodes) {
    var findInNodes = function(nodes) {
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (offset >= n.start && offset <= n.end) {
          return { start: n.start, end: n.end };
        }
      }
      return null;
    };
    var blockBounds = findInNodes(this.lastCompile.astNodes);
    if (blockBounds) return blockBounds;
  }
  var lineStart = src.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lineEnd = src.indexOf('\n', offset);
  if (lineEnd === -1) lineEnd = src.length;
  return { start: lineStart, end: lineEnd };
};

// Typing "mk" starts an equation. The word itself is a step of its own in the
// history, so undo brings it back, like Backspace in the empty equation does.
TypstWYSIWYGEditor.prototype.startMkEquation = function() {
  var c = this.cursors[0];
  if (this.cursors.length !== 1 || c.anchor !== c.head || !completesMk(this.rawSource, c.head)) return false;
  var at = c.head - 1;
  var put = function(editor, text, caret) {
    editor.pushUndo();
    editor.rawSource = editor.rawSource.slice(0, at) + text + editor.rawSource.slice(editor.cursors[0].head);
    editor.cursors = [{ anchor: at + caret, head: at + caret, preferredX: null }];
  };
  put(this, 'mk', 2);
  put(this, '$$', 1);
  this._mkEquation = { file: TypstVFS.activeFile, at: at };
  this._justTyped = true;
  this.render();
  this.scrollCursorIntoView();
  return true;
};

TypstWYSIWYGEditor.prototype.undoMkEquation = function() {
  var mk = this._mkEquation;
  var c = this.cursors[0];
  if (!mk || mk.file !== TypstVFS.activeFile || this.cursors.length !== 1 || c.anchor !== c.head || c.head !== mk.at + 1) return false;
  if (this.rawSource.slice(mk.at, mk.at + 2) !== '$$') return false;
  this._mkEquation = null;
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, mk.at) + 'mk' + this.rawSource.slice(mk.at + 2);
  this.cursors = [{ anchor: mk.at + 2, head: mk.at + 2, preferredX: null }];
  this.render();
  this.scrollCursorIntoView();
  return true;
};

TypstWYSIWYGEditor.prototype.insertTextAtCursors = function(text) {
  if (this.selectedTableCells) {
    this.selectedTableCells = null;
  }
  this.pushUndo();
  var pairs = { '(': ')', '[': ']', '{': '}', '"': '"', '*': '*', '_': '_', '`': '`', '$': '$' };
  var sorted = this.cursors.slice().sort(function(a, b) {
    return Math.min(b.anchor, b.head) - Math.min(a.anchor, a.head);
  });

  for (var i = 0; i < sorted.length; i++) {
    var c = sorted[i];
    var from = Math.min(c.anchor, c.head);
    var to = Math.max(c.anchor, c.head);
    var selectedText = this.rawSource.slice(from, to);
    // After a backslash the character is meant literally: no pairing.
    var escaping = from === to && /(?:^|[^\\])(?:\\\\)*\\$/.test(this.rawSource.slice(Math.max(0, from - 32), from));

    if (!escaping && from === to && (text === ')' || text === ']' || text === '}' || text === '"' || text === '$') && this.rawSource[from] === text) {
      c.anchor = c.head = from + 1;
      continue;
    }

    if (from !== to && pairs[text]) {
      var wrapped = text + selectedText + pairs[text];
      this.rawSource = this.rawSource.slice(0, from) + wrapped + this.rawSource.slice(to);
      c.anchor = from + 1;
      c.head = from + 1 + selectedText.length;
    } else if (!escaping && from === to && (text === '(' || text === '[' || text === '{' || text === '"' || text === '$')) {
      var pairInsert = text + pairs[text];
      this.rawSource = this.rawSource.slice(0, from) + pairInsert + this.rawSource.slice(to);
      c.anchor = c.head = from + 1;
    } else if (text === '`' && from === to && /^[ \t]*``$/.test(lineBefore(this.rawSource, from)) && opensFence(this.rawSource, from)) {
      // The third backtick on a line starts a code block, closed right away so
      // it does not take in the rest of the document.
      this.rawSource = this.rawSource.slice(0, from) + '````' + this.rawSource.slice(to);
      c.anchor = c.head = from + 1;
    } else {
      this.rawSource = this.rawSource.slice(0, from) + text + this.rawSource.slice(to);
      c.anchor = c.head = from + text.length;
    }
    c.preferredX = null;
  }

  this.cursors = sorted.reverse();
  this._justTyped = true;
  this.render();
  this.scrollCursorIntoView();
};

TypstWYSIWYGEditor.prototype.pasteLinkAtCursors = function(url) {
  this.pushUndo();
  var sorted = this.cursors.slice().sort(function(a, b) {
    return Math.min(b.anchor, b.head) - Math.min(a.anchor, a.head);
  });

  for (var i = 0; i < sorted.length; i++) {
    var c = sorted[i];
    var from = Math.min(c.anchor, c.head);
    var to = Math.max(c.anchor, c.head);
    var selectedText = this.rawSource.slice(from, to);
    var replacement = from === to ? url : createTypstLink(url, selectedText);
    this.rawSource = this.rawSource.slice(0, from) + replacement + this.rawSource.slice(to);
    c.anchor = c.head = from + replacement.length;
    c.preferredX = null;
  }

  this.cursors = sorted.reverse();
  this._justTyped = true;
  this.render();
  this.scrollCursorIntoView();
};

TypstWYSIWYGEditor.prototype.deleteAtCursors = function(direction, e) {
  var self = this;
  if (this.selectedTableCells && this.handleSelectedTableCellsDelete()) {
    return;
  }
  var isRepeat = Boolean(e && e.repeat);
  var isAlt = Boolean(e && e.altKey);
  var isMeta = Boolean(e && e.metaKey);

  if (!isRepeat) {
    this.pushUndo();
  }
  var pairs = { '(': ')', '[': ']', '{': '}', '"': '"', '$': '$' };
  var sorted = this.cursors.slice().sort(function(a, b) {
    return Math.min(b.anchor, b.head) - Math.min(a.anchor, a.head);
  });
  var changed = false;

  for (var i = 0; i < sorted.length; i++) {
    var c = sorted[i];
    var from = Math.min(c.anchor, c.head);
    var to = Math.max(c.anchor, c.head);
    if (from === to) {
      if (direction < 0 && from > 0) {
        if (isMeta) {
          var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
          from = lStart < from ? lStart : Math.max(0, from - 1);
        } else if (isAlt) {
          from = this.moveByWordOffset(from, -1);
        } else {
          var prevCh = this.rawSource[from - 1];
          var nextCh = this.rawSource[from];
          from--;
          if (this.cursorEngine.isInsideEscape(from)) from--;
          else if (pairs[prevCh] && pairs[prevCh] === nextCh) to++;
        }
      } else if (direction > 0 && to < this.rawSource.length) {
        if (isAlt) {
          to = this.moveByWordOffset(to, 1);
        } else {
          to++;
          if (this.cursorEngine.isInsideEscape(to)) to++;
        }
      }
    }
    if (this._captionEdit) {
      from = clampToCaption(this, from);
      to = clampToCaption(this, to);
    }
    if (from !== to) {
      this.rawSource = this.rawSource.slice(0, from) + this.rawSource.slice(to);
      changed = true;
    }
    c.anchor = c.head = from;
    c.preferredX = null;
  }
  this.cursors = sorted.reverse();
  if (!changed) return;

  if (isRepeat) {
    this.render(true);
    clearTimeout(this._repeatCompileTimer);
    this._repeatCompileTimer = setTimeout(function() {
      self.render(false);
    }, EditorConfig.timing.repeatCompileDebounceMs);
  } else {
    this.render(false);
  }
  this.scrollCursorIntoView();
};
TypstWYSIWYGEditor.prototype.handleEnterKey = function(e) {
  var head = this.cursors[0].head;
  var tblCtx = this.findTableContextAt(head);
  if (tblCtx) {
    if (e.metaKey || e.ctrlKey) {
      this.contextTableTarget = {
        tableIdx: tblCtx.tableIdx,
        rowIdx: tblCtx.rowIdx,
        colIdx: tblCtx.colIdx
      };
      this.performTableOperation('add-row-below');
      showToast('Added table row below');
      return;
    }
    if (e.shiftKey) {
      this.insertTextAtCursors('\n');
      return;
    }
    var nextRowIdx = tblCtx.rowIdx + 1;
    if (nextRowIdx < tblCtx.rows) {
      var belowCell = tblCtx.table.cells[nextRowIdx * tblCtx.cols + tblCtx.colIdx];
      if (belowCell) {
        this.cursors = [{ anchor: belowCell.bodyStart, head: belowCell.bodyStart, preferredX: null }];
        this.render(true);
        return;
      }
    }
    this.insertTextAtCursors('\n');
    return;
  }

  var lineStart = this.rawSource.lastIndexOf('\n', Math.max(0, head - 1)) + 1;
  var lineEnd = this.rawSource.indexOf('\n', head);
  if (lineEnd === -1) lineEnd = this.rawSource.length;
  var lineStr = this.rawSource.slice(lineStart, lineEnd);

  // Fenced code block indentation preservation
  var indentMatch = lineStr.match(/^(\s+)/);
  var listMatch = lineStr.match(/^(\s*[-+]\s+)(.*)$/);
  // The next item of a checklist is one more thing to do.
  var checkMatch = lineStr.match(/^(\s*-\s+)\[[^\[\]\\]\](?:\s+(.*))?$/);
  if (checkMatch && isCheckbox(this.rawSource, ' ')) listMatch = [checkMatch[0], checkMatch[1] + '[ ] ', checkMatch[2] || ''];
  if (listMatch) {
    var prefix = listMatch[1];
    var body = listMatch[2];
    if (body.trim() === '') {
      this.pushUndo();
      this.rawSource = this.rawSource.slice(0, lineStart) + this.rawSource.slice(lineEnd);
      this.cursors = [{ anchor: lineStart, head: lineStart, preferredX: null }];
      this.render();
      return;
    }
    this.insertTextAtCursors('\n' + prefix);
    return;
  }

  // A one-line comment is edited in place rather than in a code editor. Enter
  // in it opens one, which stays until something other than code is typed.
  var self = this;
  var comment = this.cursors.length === 1 && !this.hasActiveRangeSelection() && this.lastCompile && this.lastCompile.astNodes.find(function(n) {
    return n.type === 'comment-line' && head >= n.callStart && self.isCodeBlockFocused(n.callStart, n.end);
  });
  if (comment) this._enteredCode = { start: comment.callStart, end: comment.end + 1 };

  if (indentMatch && this.isCursorInsideCodeblockFence(head)) {
    this.insertTextAtCursors('\n' + indentMatch[1]);
    return;
  }

  this.insertTextAtCursors('\n');
};

TypstWYSIWYGEditor.prototype.isCursorInsideCodeblockFence = function(offset) {
  if (!this.lastCompile || !this.lastCompile.astNodes) return false;
  var nodes = this.lastCompile.astNodes;
  for (var i = 0; i < nodes.length; i++) {
    if (nodes[i].type === 'codeblock' && offset >= nodes[i].start && offset <= nodes[i].end) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.editShownText = function(offset, run, page, point) {
  editShownText(this, offset, run, page, point);
};

TypstWYSIWYGEditor.prototype.openIncludeTarget = function(path, at) {
  var entry = TypstVFS.getFile(path, TypstVFS.activeFile, false);
  if (!entry || entry.kind !== 'text') {
    showToast('Included file not found: ' + path);
    return;
  }
  this.switchToFile(entry.name, { at: at || {} });
  this.hiddenInput.focus({ preventScroll: true });
};

// The place in a chip's code that was pressed. Its first line is shown as it is
// written, in letters of one width.
function offsetInChip(editor, chip, clientX) {
  var start = chip._blockStart;
  if (chip.classList.contains('is-mini')) return start + 1;
  var line = editor.rawSource.slice(start, start + (chip._chipLength || 1)).split('\n')[0].trimEnd();
  var lead = line.length - line.trimStart().length;
  var x = (clientX - chip.getBoundingClientRect().left) / (editor.cursorEngine.scale || 1) - 5;
  return start + Math.min(line.length, lead + Math.max(1, Math.round(x / 6)));
}

TypstWYSIWYGEditor.prototype.bindEditorEvents = function() {
  var self = this;
  var tableMenuEl = document.getElementById('tableContextMenu');

  this.setupHoverDelegation();
  setupImageTools(this);
  setupTouch(this);

  var lspPopupEl = document.getElementById('lspPopup');
  if (lspPopupEl) {
    lspPopupEl.addEventListener('mousedown', function(e) {
      e.preventDefault();
      e.stopPropagation();
      var itemEl = e.target.closest ? e.target.closest('[data-lsp-idx]') : null;
      if (itemEl) {
        self.acceptLspCompletion(parseInt(itemEl.getAttribute('data-lsp-idx'), 10));
        self.hiddenInput.focus();
      }
    });
  }

  if (tableMenuEl) {
    tableMenuEl.addEventListener('mousedown', function(e) {
      e.stopPropagation();
    });
    tableMenuEl.addEventListener('click', function(e) {
      var opEl = e.target.closest ? e.target.closest('[data-tbl-op]') : null;
      if (opEl) {
        var op = opEl.getAttribute('data-tbl-op');
        tableMenuEl.classList.remove('open');
        self.performTableOperation(op);
        self.hiddenInput.focus();
      }
    });
  }
  this.workspaceEl.addEventListener('mousedown', function(e) {
    // Control-click is a right click on a Mac.
    if (e.button !== 0 || (e.ctrlKey && /Mac/.test(navigator.platform))) return;
    if (self.viewMode === 'source') return;
    if (self.hideLspHoverTooltip) self.hideLspHoverTooltip();
    if (e.target.closest && e.target.closest('.typ-field-edit, .typ-field-code')) return;
    // Another file is being opened: what shows is only a picture of it.
    if (self._viewPicture) { e.preventDefault(); return; }
    var areaEl = e.target.closest ? e.target.closest('[data-area-file]') : null;
    if (areaEl && areaEl.contains(e.target)) {
      e.preventDefault();
      if (areaEl.getAttribute('data-area-file') !== TypstVFS.activeFile) self.openIncludeTarget('/' + areaEl.getAttribute('data-area-file'));
      return;
    }
    if (tableMenuEl && !tableMenuEl.contains(e.target)) {
      tableMenuEl.classList.remove('open');
    }
    var errBadge = e.target.closest ? e.target.closest('.typ-render-err-badge') : null;
    if (errBadge) {
      e.preventDefault();
      e.stopPropagation();
      var errTip = document.getElementById('errHoverTooltip');
      if (errTip) errTip.classList.remove('open');
      var errOffset = parseInt(errBadge.getAttribute('data-err-offset') || '0', 10);
      self.jumpToSourceLocation(errOffset, TypstVFS.activeFile);
      return;
    }
    self._cmDrag = null;
    if (e.target.closest && e.target.closest('.cm-editor')) {
      // CodeMirror handles this drag until it leaves the block (see mousemove).
      self._captionLost = null;
      if (self._activeInlineCm && e.target.closest('.cm-content')) self._cmDrag = { anchor: null };
      return;
    }
    if (e.target.closest && e.target.closest('.code-group-box.focused')) {
      e.preventDefault();
      if (self._activeInlineCm) self._activeInlineCm.instance.focus();
      return;
    }

    var openCode = self._activeInlineCm && self._activeInlineCm.hostEl.closest('.wysiwyg-block');
    if (openCode) {
      self.cursorEngine.openBlock = openCode;
      Promise.resolve().then(function() { self.cursorEngine.openBlock = null; });
    }

    var includeEl = e.target.closest ? e.target.closest('[data-include-file]') : null;
    if (includeEl) {
      e.preventDefault();
      e.stopPropagation();
      self.openIncludeTarget(includeEl.getAttribute('data-include-file'));
      return;
    }

    var checkEl = e.target.closest ? e.target.closest('.typ-check[data-check]') : null;
    if (checkEl) {
      e.preventDefault();
      var checkAt = parseInt(checkEl.getAttribute('data-focus-offset'), 10);
      // Only ever what is between the brackets of a list item.
      if (!/(?:^|\n)[ \t]*-[ \t]+\[$/.test(self.rawSource.slice(Math.max(0, checkAt - 200), checkAt)) || self.rawSource[checkAt + 1] !== ']') return;
      self.pushUndo();
      self.rawSource = self.rawSource.slice(0, checkAt) + (checkEl.getAttribute('data-check') === 'x' ? ' ' : 'x') + self.rawSource.slice(checkAt + 1);
      self.render();
      self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    var chipEl = self._placed && e.target.closest ? e.target.closest('.wysiwyg-block.is-chip:not(.is-open)') : null;
    if (!chipEl && self._placed && isTouch()) chipEl = chipNear(self, e);
    if (chipEl) {
      e.preventDefault();
      e.stopPropagation();
      var inChip = offsetInChip(self, chipEl, e.clientX);
      self._dismissedBlockAt = null;
      self.cursors = [{ anchor: inChip, head: inChip, preferredX: null }];
      self.render(true);
      var opened = self._activeInlineCm;
      if (!opened) { self.hiddenInput.focus({ preventScroll: true }); return; }
      // Dragging on from here selects, in the code or out of it.
      var openedBox = opened.hostEl.getBoundingClientRect();
      if (e.clientY >= openedBox.top && e.clientY <= openedBox.bottom) {
        self._cmDrag = { anchor: inChip };
        self.mouseDownClientX = e.clientX;
        self.mouseDownClientY = e.clientY;
      }
      return;
    }
    // The chip of a table opens its code, wherever on it the press is.
    var tableChip = e.target.closest ? e.target.closest('.typ-table-hover-chip') : null;
    if (tableChip) {
      e.preventDefault();
      e.stopPropagation();
      var tableAt = parseInt(tableChip.getAttribute('data-seg-start'), 10) + 1;
      self.selectedTableCells = null;
      self.cursors = [{ anchor: tableAt, head: tableAt, preferredX: null }];
      self._pointerEditClick = true;
      self.render(true);
      self._pointerEditClick = false;
      if (self._activeInlineCm) {
        self.scrollCursorIntoView();
        if (self._placed) fitOpenCode(self);
        self._activeInlineCm.instance.focus();
      } else self.hiddenInput.focus({ preventScroll: true });
      return;
    }
    if (self._placed && e.detail < 2 && !e.shiftKey && pressOnPage(self, e)) {
      e.preventDefault();
      return;
    }

    // Footnote number in the text: open the note in place, caret at its end.
    var fnRef = e.target.closest ? e.target.closest('.typ-fn-ref[data-focus-offset]') : null;
    if (fnRef) {
      e.preventDefault();
      var refOff = parseInt(fnRef.getAttribute('data-focus-offset'), 10);
      self.cursors = [{ anchor: refOff, head: refOff, preferredX: null }];
      self.render(true);
      self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // Footnote text at the page bottom: put the caret at the clicked
    // character of the footnote's source, which expands it in place.
    var fnItem = e.target.closest ? e.target.closest('.typ-footnote-item') : null;
    if (fnItem) {
      e.preventDefault();
      e.stopPropagation();
      var fnCall = self.contentEl.querySelector('.typ-fn-ref[data-fn-num="' + fnItem.getAttribute('data-fn-num') + '"]');
      var fnAt = fnCall ? parseInt(fnCall.getAttribute('data-fn-at'), 10) : NaN;
      var fnOff = parseInt(fnItem.getAttribute('data-fn-focus'), 10);
      var fnSeg = e.target.closest('[data-fn-seg-start]');
      if (fnSeg && fnItem.contains(fnSeg)) {
        var segStart = parseInt(fnSeg.getAttribute('data-fn-seg-start'), 10);
        var segEnd = parseInt(fnSeg.getAttribute('data-fn-seg-end'), 10);
        var local = 0;
        try {
          var cr = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
          if (cr && fnSeg.contains(cr.startContainer) && cr.startContainer.nodeType === 3) local = cr.startOffset;
          else if (document.caretPositionFromPoint) {
            var cp = document.caretPositionFromPoint(e.clientX, e.clientY);
            if (cp && fnSeg.contains(cp.offsetNode) && cp.offsetNode.nodeType === 3) local = cp.offset;
          }
        } catch (_) {}
        if (!isNaN(segStart)) fnOff = Math.min(isNaN(segEnd) ? segStart + local : segEnd, segStart + local);
      }
      if (!isNaN(fnOff) && !isNaN(fnAt)) {
        fnOff = Math.max(0, Math.min(self.rawSource.length, fnAt + fnOff));
        self.cursors = [{ anchor: fnOff, head: fnOff, preferredX: null }];
        self.render(true);
        self.hiddenInput.focus({ preventScroll: true });
        if (self.scrollCursorIntoView) self.scrollCursorIntoView();
      }
      return;
    }

    // 1. Table Corner Button click
    var cornerBtn = e.target.closest ? e.target.closest('[data-table-corner]') : null;
    if (cornerBtn) {
      e.preventDefault();
      e.stopPropagation();
      var tIdx = parseInt(cornerBtn.getAttribute('data-table-corner'), 10);
      var activeCtx = self.findTableContextAt(self.cursors[0].head);
      self.contextTableTarget = {
        tableIdx: tIdx,
        rowIdx: (activeCtx && activeCtx.tableIdx === tIdx) ? activeCtx.rowIdx : 0,
        colIdx: (activeCtx && activeCtx.tableIdx === tIdx) ? activeCtx.colIdx : 0
      };
      var btnRect = cornerBtn.getBoundingClientRect();
      tableMenuEl.style.left = Math.min(window.innerWidth - EditorConfig.overlays.tableMenuMarginX, btnRect.left) + 'px';
      tableMenuEl.style.top = Math.min(window.innerHeight - EditorConfig.overlays.tableMenuMarginY, btnRect.bottom + EditorConfig.overlays.tableMenuOffsetY) + 'px';
      tableMenuEl.classList.toggle('open');
      return;
    }

    // 2. Color Swatch Picker click (supports hex literals, rgb()/luma()/named expressions, and #let color variables)
    var swatchEl = e.target.closest ? e.target.closest('.color-swatch') : null;
    if (swatchEl) {
      e.preventDefault();
      e.stopPropagation();
      var cStart = parseInt(swatchEl.getAttribute('data-color-start'), 10);
      var cEnd = parseInt(swatchEl.getAttribute('data-color-end'), 10);
      var cMode = swatchEl.getAttribute('data-color-mode') || 'hex';
      var cVarName = swatchEl.getAttribute('data-color-varname') || '';
      var curHex = swatchEl.getAttribute('data-color-hex') || '#2563eb';
      var alphaSuffix = curHex.length === 9 ? curHex.slice(7, 9) : '';
      var tokenAtOpen = self.rawSource.slice(cStart, cEnd);
      openColorPicker({
        anchor: swatchEl,
        value: curHex,
        onClose: function() { self.hiddenInput.focus({ preventScroll: true }); },
        onPick: function(hex) {
          // The document may have changed while the palette was open.
          if (self.rawSource.slice(cStart, cEnd) !== tokenAtOpen) return;
          self.pushUndo();
          var chosenHex = hex + alphaSuffix;
          if (cMode === 'var' && cVarName) {
            var varDefRe = new RegExp('(#let\\s+' + cVarName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '\\s*=\\s*)([^\\n]+)');
            if (varDefRe.test(self.rawSource)) {
              self.rawSource = self.rawSource.replace(varDefRe, '$1rgb("' + chosenHex + '")');
              self.render();
              return;
            }
          }
          var hasLeadingHash = tokenAtOpen.startsWith('#') && cMode === 'expr';
          var newColorStr = cMode === 'expr'
            ? ((hasLeadingHash ? '#' : '') + 'rgb("' + chosenHex + '")')
            : chosenHex;
          self.rawSource = self.rawSource.slice(0, cStart) + newColorStr + self.rawSource.slice(cEnd);
          self.render();
        },
      });
      return;
    }

    // 3. Typst-Aware Unit Scrubber (refuses to corrupt compound expressions like `2pt + col`!)
    var scrubEl = e.target.closest ? e.target.closest('[data-unit-start]') : null;
    if (scrubEl) {
      var isCompound = scrubEl.getAttribute('data-unit-compound') === 'true';
      var uStart = parseInt(scrubEl.getAttribute('data-unit-start'), 10);
      var uEnd = parseInt(scrubEl.getAttribute('data-unit-end'), 10);
      var uVal = parseFloat(scrubEl.getAttribute('data-unit-val'));
      var uSuffix = scrubEl.getAttribute('data-unit-suffix') || 'pt';
      if (!isNaN(uStart) && !isNaN(uEnd) && !isNaN(uVal)) {
        e.preventDefault();
        self.pushUndo();
        self.activeScrub = {
          startPos: uStart,
          currentEndPos: uEnd,
          startVal: uVal,
          unitSuffix: uSuffix,
          isCompound: isCompound,
          startY: e.clientY,
          moved: false
        };
        return;
      }
    }

    // 4a. Direct click on a rendered Typst SVG page in Preview Mode
    var svgPageEl = e.target.closest ? e.target.closest('.svg-page-card[data-svg-page-idx]') : null;
    if (svgPageEl) {
      e.preventDefault();
      var pageIdx = parseInt(svgPageEl.getAttribute('data-svg-page-idx'), 10) || 0;
      var spStart = parseInt(svgPageEl.getAttribute('data-seg-start'), 10) || 0;
      var spEnd = parseInt(svgPageEl.getAttribute('data-seg-end'), 10) || self.rawSource.length;
      var svgHitOffset = self.cursorEngine.mapClickInsidePillToSource(svgPageEl, spStart, spEnd, e.clientX, e.clientY, self.rawSource, pageIdx);
      self.cursors = [{ anchor: svgHitOffset, head: svgHitOffset, preferredX: null }];
      self.setViewMode('wysiwyg');
      var jumpPos = self.cursorEngine.sourceToVisualPosition(svgHitOffset);
      self.workspaceEl.scrollTo({
        top: Math.max(0, jumpPos.y * (self.cursorEngine.scale || 1) - EditorConfig.overlays.scrollTopOffsetOutlinePx),
        behavior: 'instant'
      });
      if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // 4b. Direct click inside an expanded WASM block's live preview or pill SVG
    self._captionPress = Boolean(openCaptionAt(self, e.target, e.clientX, e.clientY));
    var livePreviewEl = !self._captionPress && e.target.closest ? e.target.closest('.typ-wasm-live-preview[data-preview-start]') : null;
    var clickedOffset;
    if (livePreviewEl) {
      e.preventDefault();
      var pStart = parseInt(livePreviewEl.getAttribute('data-preview-start'), 10);
      var pEnd = parseInt(livePreviewEl.getAttribute('data-preview-end'), 10);
      var shownCell = e.target.closest('td[data-cell-start]');
      clickedOffset = shownCell
        ? parseInt(shownCell.getAttribute('data-cell-start'), 10)
        : self.cursorEngine.mapClickInsidePillToSource(livePreviewEl, pStart, pEnd, e.clientX, e.clientY, self.rawSource);
      self.cursors = [{ anchor: clickedOffset, head: clickedOffset, preferredX: null }];
      if (self._activeInlineCm) {
        var localOff = Math.max(0, clickedOffset - self._activeInlineCm.start);
        self._activeInlineCm.instance.setSelection(localOff, localOff);
        self._activeInlineCm.instance.focus();
      } else {
        self.render(true);
      }
      return;
    }
    var directPillEl = e.target.closest ? e.target.closest('[data-seg-kind="pill"]') : null;
    if (self._captionPress) {
      directPillEl = null;
      clickedOffset = clampToCaption(self, self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY));
    } else if (directPillEl) {
      // Pieces of one thing stand for all of it.
      var pieceOf = directPillEl.hasAttribute('data-whole-start') ? 'data-whole-' : 'data-seg-';
      var dpStart = parseInt(directPillEl.getAttribute(pieceOf + 'start'), 10);
      var dpEnd = parseInt(directPillEl.getAttribute(pieceOf + 'end'), 10);
      clickedOffset = self.cursorEngine.mapClickInsidePillToSource(directPillEl, dpStart, dpEnd, e.clientX, e.clientY, self.rawSource);
      if (e.detail === 1) self._lastExpandedPillClick = { time: performance.now(), offset: clickedOffset, x: e.clientX, y: e.clientY };
    } else {
      clickedOffset = self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY);
    }
    // A double/triple click's later presses reuse the first press's source
    // offset: the first press may have collapsed an inline code editor and
    // shifted the layout, so re-hit-testing would land on the wrong text.
    if (
      e.detail >= 2 &&
      self._lastExpandedPillClick &&
      (performance.now() - self._lastExpandedPillClick.time < EditorConfig.hitTest.pillClickMergeWindowMs)
    ) {
      if (Math.hypot(e.clientX - self._lastExpandedPillClick.x, e.clientY - self._lastExpandedPillClick.y) < EditorConfig.hitTest.pillClickMergeRadiusPx) {
        clickedOffset = self._lastExpandedPillClick.offset;
      }
    }
    var tdEl = e.target.closest ? e.target.closest('.typ-table td[data-cell-start]') : null;
    var modelX = self.cursorEngine.clientToModel(e.clientX, e.clientY).x;

    // 5. Double-Click (Select Word + Enable Word-by-Word Drag Selection)
    if (e.detail === 2) {
      e.preventDefault();
      var wordBounds = self.getWordBoundsAt(clickedOffset);
      if (directPillEl) {
        var pS = parseInt(directPillEl.getAttribute('data-seg-start'), 10);
        var pE = parseInt(directPillEl.getAttribute('data-seg-end'), 10);
        if (!isNaN(pS) && !isNaN(pE) && pE >= pS) {
          wordBounds.start = Math.max(pS, wordBounds.start);
          wordBounds.end = Math.min(pE, Math.max(wordBounds.start, wordBounds.end));
        }
      }
      self.selectedTableCells = null;
      self.cursors = [{ anchor: wordBounds.start, head: wordBounds.end, preferredX: null }];
      self.isMouseSelecting = true;
      self.dragSelectionGranularity = 'word';
      self.dragInitialRange = { start: wordBounds.start, end: wordBounds.end };
      self.mouseDownClientX = e.clientX;
      self.mouseDownClientY = e.clientY;
      self.hasExceededDragThreshold = false;
      self._pointerEditClick = true;
      self.render(true);
      self._pointerEditClick = false;
      if (self._activeInlineCm) {
        self.isMouseSelecting = false;
        self._activeInlineCm.instance.focus();
      } else {
        self.hiddenInput.focus({ preventScroll: true });
      }
      return;
    }

    // 6. Triple-Click (Select Paragraph or Table Cell + Enable Paragraph Drag Selection)
    if (e.detail >= 3) {
      e.preventDefault();
      self.selectedTableCells = null;
      var triStart, triEnd;
      if (tdEl) {
        triStart = parseInt(tdEl.getAttribute('data-cell-start'), 10);
        triEnd = parseInt(tdEl.getAttribute('data-cell-end'), 10);
      } else {
        var parBounds = self.getParagraphBoundsAt(clickedOffset);
        triStart = clampToCaption(self, parBounds.start);
        triEnd = clampToCaption(self, parBounds.end);
      }
      self.cursors = [{ anchor: triStart, head: triEnd, preferredX: null }];
      self.isMouseSelecting = true;
      self.dragSelectionGranularity = 'line';
      self.dragInitialRange = { start: triStart, end: triEnd };
      self.mouseDownClientX = e.clientX;
      self.mouseDownClientY = e.clientY;
      self.hasExceededDragThreshold = false;
      self.render(true);
      if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // 7. Single Click / Drag Start
    e.preventDefault();
    self.selectedTableCells = null;
    self.dragSelectionGranularity = 'char';
    self.dragInitialRange = null;

    if (tdEl) {
      var tdStart = parseInt(tdEl.getAttribute('data-cell-start'), 10);
      var tdEnd = parseInt(tdEl.getAttribute('data-cell-end'), 10);
      if (clickedOffset < tdStart) {
        clickedOffset = tdStart;
      } else if (clickedOffset > tdEnd) {
        clickedOffset = tdEnd;
      }
      self.isTableCellDragging = {
        tableIdx: parseInt(tdEl.getAttribute('data-table-idx'), 10),
        startRow: parseInt(tdEl.getAttribute('data-row-idx'), 10),
        startCol: parseInt(tdEl.getAttribute('data-col-idx'), 10)
      };
    } else {
      self.isTableCellDragging = null;
    }

    if (e.metaKey || e.ctrlKey) {
      self.cursors.push({ anchor: clickedOffset, head: clickedOffset, preferredX: modelX });
    } else if (e.shiftKey && self.cursors.length > 0) {
      Object.assign(self.cursors[0], self.cursorEngine.snapSelection(self.cursors[0].anchor, clickedOffset));
      self.cursors[0].preferredX = modelX;
    } else {
      self.cursors = [{ anchor: clickedOffset, head: clickedOffset, preferredX: modelX }];
    }

    if (self._activeInlineCm && clickedOffset === self._activeInlineCm.end) {
      self._dismissedBlockAt = self._activeInlineCm.end;
    }

    if (e.detail === 1 && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      self._lastExpandedPillClick = { time: performance.now(), offset: clickedOffset, x: e.clientX, y: e.clientY };
    }

    self.mouseDownClientX = e.clientX;
    self.mouseDownClientY = e.clientY;
    self.hasExceededDragThreshold = false;
    self._pointerEditClick = true;
    self.render(true);
    self._pointerEditClick = false;
    self.isMouseSelecting = !self._activeInlineCm;
    // This press opened a code block, so CodeMirror never saw the mousedown.
    if (self._activeInlineCm) {
      self._cmDrag = { anchor: self.cursors[0].anchor };
      // The code opens under what it draws, which may be pages long.
      self.scrollCursorIntoView();
      if (self._placed) fitOpenCode(self);
    }
    if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
  });

  this.workspaceEl.addEventListener('click', function(e) {
    if (e.detail !== 0 || self.viewMode !== 'wysiwyg') return;
    var includeEl = e.target.closest ? e.target.closest('[data-include-file]') : null;
    if (!includeEl) return;
    e.preventDefault();
    self.openIncludeTarget(includeEl.getAttribute('data-include-file'));
  });

  // The pointer reports more moves than the screen has frames: only the last
  // one before each frame counts, and releasing the button applies it first.
  var pendingDrag = null;
  var flushDrag = function() {
    var e = pendingDrag;
    pendingDrag = null;
    if (e) onDragMove(e);
  };
  window.addEventListener('mousemove', function(e) {
    if (!self.activeScrub && !self._cmDrag && !self.isMouseSelecting) return;
    if (self.isMouseSelecting) e.preventDefault();
    if (!pendingDrag) requestAnimationFrame(flushDrag);
    pendingDrag = e;
  });

  var onDragMove = function(e) {
    // Handle active Unit / #v(...) scrubbing
    if (self.activeScrub) {
      var dy = self.activeScrub.startY - e.clientY;
      if (Math.abs(dy) < EditorConfig.scrub.moveThresholdPx && !self.activeScrub.moved) return;
      self.activeScrub.moved = true;

      if (self.activeScrub.isCompound) {
        showToast('Edit compound expression directly');
        self.activeScrub = null;
        return;
      }

      var newVal;
      if (e.shiftKey) {
        var fineDelta = Math.round(dy / EditorConfig.scrub.fineDivisor) * EditorConfig.scrub.fineStep;
        newVal = +(self.activeScrub.startVal + fineDelta).toFixed(1);
      } else {
        var coarseDelta = Math.round(dy / EditorConfig.scrub.coarseDivisor);
        newVal = Math.round(self.activeScrub.startVal + coarseDelta);
      }

      var replacement = String(newVal) + self.activeScrub.unitSuffix;
      self.rawSource =
        self.rawSource.slice(0, self.activeScrub.startPos) +
        replacement +
        self.rawSource.slice(self.activeScrub.currentEndPos);

      self.activeScrub.currentEndPos = self.activeScrub.startPos + replacement.length;
      self.cursors = [{
        anchor: self.activeScrub.currentEndPos,
        head: self.activeScrub.currentEndPos,
        preferredX: null
      }];
      self.render();
      return;
    }

    var cm = self._activeInlineCm;
    if (self._cmDrag && cm && (e.buttons & 1)) {
      if (Math.hypot(e.clientX - self.mouseDownClientX, e.clientY - self.mouseDownClientY) < EditorConfig.hitTest.dragSelectThresholdPx && self._cmDrag.anchor !== null) return;
      var box = cm.hostEl.getBoundingClientRect();
      if (e.clientY >= box.top && e.clientY <= box.bottom) {
        if (self._cmDrag.anchor !== null) {
          var inside = cm.instance.view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
          cm.instance.setSelection(self._cmDrag.anchor - cm.start, inside);
          self.cursors = [{ anchor: self._cmDrag.anchor, head: cm.start + inside, preferredX: null }];
        }
        return;
      }
      // The drag left the block: hand the selection over to the document.
      var from = self._cmDrag.anchor !== null ? self._cmDrag.anchor : cm.start + cm.instance.view.state.selection.main.anchor;
      self._cmDrag = null;
      self._crossDragging = true;
      self.destroyActiveInlineCm();
      self.cursors = [{ anchor: from, head: from, preferredX: null }];
      self.render(true);
      self.isMouseSelecting = true;
      self._dragFrom = from;
      self.hasExceededDragThreshold = true;
      self.dragSelectionGranularity = 'char';
      self.dragInitialRange = null;
      self.hiddenInput.focus({ preventScroll: true });
    }

    if (!self.isMouseSelecting) return;

    // Enforce drag threshold so simple clicks never accidentally create a range selection
    if (!self.hasExceededDragThreshold) {
      var distMoved = Math.hypot(e.clientX - self.mouseDownClientX, e.clientY - self.mouseDownClientY);
      if (distMoved < EditorConfig.hitTest.dragSelectThresholdPx) {
        return;
      }
      self._dragFrom = self.cursors[self.cursors.length - 1].anchor;
      self.hasExceededDragThreshold = true;
    }

    if (self.isTableCellDragging) {
      var hoverTd = e.target && e.target.closest ? e.target.closest('.typ-table td[data-cell-start]') : null;
      if (hoverTd) {
        var hTblIdx = parseInt(hoverTd.getAttribute('data-table-idx'), 10);
        var hRow = parseInt(hoverTd.getAttribute('data-row-idx'), 10);
        var hCol = parseInt(hoverTd.getAttribute('data-col-idx'), 10);
        if (hTblIdx === self.isTableCellDragging.tableIdx &&
            (hRow !== self.isTableCellDragging.startRow || hCol !== self.isTableCellDragging.startCol)) {
          self.selectedTableCells = {
            tableIdx: hTblIdx,
            r1: self.isTableCellDragging.startRow,
            c1: self.isTableCellDragging.startCol,
            r2: hRow,
            c2: hCol
          };
          self.applySelectedTableCellsHighlight();
          return;
        } else {
          self.selectedTableCells = null;
          self.applySelectedTableCellsHighlight();
        }
      }
    }

    var dragOffset = clampToCaption(self, self.cursorEngine.dragTarget(e.clientX, e.clientY, e.target));
    var primary = self.cursors[self.cursors.length - 1];
    var dragModelX = self.cursorEngine.clientToModel(e.clientX, e.clientY).x;

    // Word-by-word selection when dragging after double-click
    if (self.dragSelectionGranularity === 'word' && self.dragInitialRange) {
      var dragWord = self.getWordBoundsAt(dragOffset);
      var newAnchor = dragOffset < self.dragInitialRange.start ? self.dragInitialRange.end : self.dragInitialRange.start;
      var newHead = dragOffset < self.dragInitialRange.start ? dragWord.start : Math.max(self.dragInitialRange.end, dragWord.end);
      var words = self.cursorEngine.snapSelection(newAnchor, newHead);
      newAnchor = words.anchor;
      newHead = words.head;
      if (primary.anchor !== newAnchor || primary.head !== newHead) {
        primary.anchor = newAnchor;
        primary.head = newHead;
        primary.preferredX = dragModelX;
        self.cursorEngine.renderSelections(self.cursors);
        self.cursorEngine.renderCarets(self.cursors);
        self.scheduleChromeUpdate();
      }
      return;
    }

    // Paragraph/line selection when dragging after triple-click
    if (self.dragSelectionGranularity === 'line' && self.dragInitialRange) {
      var dragPar = self.getParagraphBoundsAt(dragOffset);
      var lAnchor = dragOffset < self.dragInitialRange.start ? self.dragInitialRange.end : self.dragInitialRange.start;
      var lHead = dragOffset < self.dragInitialRange.start ? dragPar.start : Math.max(self.dragInitialRange.end, dragPar.end);
      if (primary.anchor !== lAnchor || primary.head !== lHead) {
        primary.anchor = lAnchor;
        primary.head = lHead;
        primary.preferredX = dragModelX;
        self.cursorEngine.renderSelections(self.cursors);
        self.cursorEngine.renderCarets(self.cursors);
        self.scheduleChromeUpdate();
      }
      return;
    }

    var pick = function() {
      var range = self.cursorEngine.snapSelection(self._dragFrom, dragOffset);
      return { anchor: range.anchor, head: clampToCaption(self, range.head) };
    };
    var picked = pick();
    if (primary.anchor !== picked.anchor || primary.head !== picked.head) {
      var wasCollapsed = primary.anchor === primary.head;
      Object.assign(primary, picked);
      primary.preferredX = dragModelX;
      if (wasCollapsed) {
        self.render(true);
        if (self._activeInlineCm) return;
        // What was open for editing where the drag began is drawn again.
        Object.assign(primary, pick());
      }
      self.cursorEngine.renderSelections(self.cursors);
      self.cursorEngine.renderCarets(self.cursors);
      self.scheduleChromeUpdate();
    }
  };

  window.addEventListener('mouseup', function(e) {
    flushDrag();
    self._cmDrag = null;
    if (self._crossDragging) {
      // A selection that ended up back inside one block reopens its editor.
      self._crossDragging = false;
      self.isMouseSelecting = false;
      self.render(true);
    }
    if (self.activeScrub) {
      if (!self.activeScrub.moved) {
        var clickOff = self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY);
        self.cursors = [{ anchor: clickOff, head: clickOff, preferredX: self.cursorEngine.clientToModel(e.clientX, e.clientY).x }];
        self.render(true);
      }
      self.activeScrub = null;
      if (!self._activeInlineCm) self.hiddenInput.focus();
    }
    if (self.isMouseSelecting) {
      self.isMouseSelecting = false;
      self.isTableCellDragging = null;
      self.dragSelectionGranularity = 'char';
      self.dragInitialRange = null;
    }
  });

  this.hiddenInput.addEventListener('keydown', function(e) {
    var isMod = e.metaKey || e.ctrlKey;

    // 1. Autocomplete Popup keyboard navigation
    if (self.lspItems && self.lspItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        self.lspActiveIndex = (self.lspActiveIndex + 1) % self.lspItems.length;
        self.updateLspPopup(true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        self.lspActiveIndex = (self.lspActiveIndex - 1 + self.lspItems.length) % self.lspItems.length;
        self.updateLspPopup(true);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        self.acceptLspCompletion(self.lspActiveIndex);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        self.lspItems = [];
        document.getElementById('lspPopup').classList.remove('open');
        return;
      }
    }

    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      var curHead = self.cursors[0] ? self.cursors[0].head : 0;
      TypstCompletionEngine.triggerManualCompletion(self.rawSource, curHead, TypstVFS.activeFile);
      self.updateLspPopup(true);
      return;
    }

    if (!isMod && captionKey(self, e)) {
      e.preventDefault();
      return;
    }

    // 2. Table Cmd+Enter / Ctrl+Enter: Add New Row Below (must run before generic Mod shortcuts)
    if (e.key === 'Enter') {
      e.preventDefault();
      self.handleEnterKey(e);
      return;
    }

    // 3. Global Document & Formatting Shortcuts
    if (isMod) {
      if (e.altKey && /^Digit[0-6]$/.test(e.code)) {
        e.preventDefault();
        var hLevel = parseInt(e.code.slice(5), 10);
        self.applyHeadingLevel(hLevel);
        return;
      }
      var k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('save-pdf-tab');
        else self.executeAction('save-typ');
        return;
      }
      if (k === 'p') {
        e.preventDefault();
        self.executeAction('print');
        return;
      }
      if (k === 'o') {
        e.preventDefault();
        self.executeAction('open-folder');
        return;
      }
      if (k === '\\') {
        e.preventDefault();
        self.toggleSidebar();
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        self.executeAction('find-replace');
        return;
      }
      if (k === 'k' && e.shiftKey) {
        e.preventDefault();
        self.executeAction('link');
        return;
      }
      if (k === 'd' && e.altKey) {
        e.preventDefault();
        self.executeAction('debug');
        return;
      }
      if (k === 'a') {
        e.preventDefault();
        self.executeAction('select-all');
        return;
      }
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('redo');
        else self.executeAction('undo');
        return;
      }
      if (k === 'y') {
        e.preventDefault();
        self.executeAction('redo');
        return;
      }
      if (k === 'b') {
        e.preventDefault();
        self.executeAction('bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        self.executeAction('italic');
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        self.executeAction('underline');
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('block-math');
        else self.executeAction('math');
        return;
      }
      if (e.shiftKey && (e.code === 'Digit8' || e.code === 'Digit7')) {
        e.preventDefault();
        self.executeAction(e.code === 'Digit8' ? 'bullet-list' : 'enum-list');
        return;
      }
      if (e.code === 'BracketRight' || e.code === 'BracketLeft') {
        e.preventDefault();
        self.executeAction(e.code === 'BracketRight' ? 'indent' : 'outdent');
        return;
      }
      if (!e.shiftKey && (e.code === 'Equal' || e.code === 'Minus')) {
        e.preventDefault();
        self.executeAction(e.code === 'Equal' ? 'zoom-in' : 'zoom-out');
        return;
      }
    }

    // 4. Table Tab / Shift+Tab Cell Navigation (jumps to adjacent cell and selects all its content)
    if (e.key === 'Tab') {
      var tblCtx = self.findTableContextAt(self.cursors[0].head);
      if (tblCtx) {
        e.preventDefault();
        var nextIdx = e.shiftKey ? tblCtx.cellIdx - 1 : tblCtx.cellIdx + 1;
        if (nextIdx >= 0 && nextIdx < tblCtx.table.cells.length) {
          var targetCell = tblCtx.table.cells[nextIdx];
          self.selectedTableCells = null;
          self.cursors = [{ anchor: targetCell.bodyStart, head: targetCell.bodyEnd, preferredX: null }];
          self.render(true);
          self.scrollCursorIntoView();
        }
        return;
      }
      e.preventDefault();
      self.insertTextAtCursors('  ');
      return;
    }

    // 5. Arrow Key Navigation
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      var dir = e.key === 'ArrowLeft' ? -1 : 1;
      var primary = self.cursors[0];
      var tCtx = self.findTableContextAt(primary.head);

      if (!e.shiftKey && !e.metaKey && !e.altKey && tCtx && primary.anchor === primary.head) {
        if (dir === 1 && primary.head === tCtx.cell.bodyEnd && tCtx.cellIdx + 1 < tCtx.table.cells.length) {
          var nextC = tCtx.table.cells[tCtx.cellIdx + 1];
          self.cursors = [{ anchor: nextC.bodyStart, head: nextC.bodyStart, preferredX: null }];
          self.render(true);
          self.scrollCursorIntoView();
          return;
        }
        if (dir === -1 && primary.head === tCtx.cell.bodyStart && tCtx.cellIdx - 1 >= 0) {
          var prevC = tCtx.table.cells[tCtx.cellIdx - 1];
          self.cursors = [{ anchor: prevC.bodyEnd, head: prevC.bodyEnd, preferredX: null }];
          self.render(true);
          self.scrollCursorIntoView();
          return;
        }
      }

      for (var cIdx = 0; cIdx < self.cursors.length; cIdx++) {
        var cur = self.cursors[cIdx];
        if (e.metaKey) {
          var edgeOff = self.cursorEngine.moveToVisualLineEdge(cur.head, dir > 0);
          cur.head = edgeOff;
          if (!e.shiftKey) cur.anchor = edgeOff;
        } else if (e.altKey) {
          var wordOff = self.moveByWordOffset(cur.head, dir);
          cur.head = wordOff;
          if (!e.shiftKey) cur.anchor = wordOff;
        } else if (!e.shiftKey && cur.anchor !== cur.head) {
          cur.head = dir < 0 ? Math.min(cur.anchor, cur.head) : Math.max(cur.anchor, cur.head);
          cur.anchor = cur.head;
        } else {
          var nextOff = Math.max(0, Math.min(self.rawSource.length, cur.head + dir));
          if (self.cursorEngine.isInsideEscape(nextOff)) nextOff += dir;
          var isOffsetRendered = function(off) {
            var segs = self.cursorEngine && self.cursorEngine.segments;
            if (!segs) return true;
            for (var si = 0; si < segs.length; si++) {
              if (off >= segs[si].start && off < segs[si].end) return true;
            }
            return false;
          };
          var isHiddenLineIndentChar = function(idx) {
            if (idx < 0 || idx >= self.rawSource.length) return false;
            var ch = self.rawSource[idx];
            if (ch !== ' ' && ch !== '\t') return false;
            if (isOffsetRendered(idx)) return false;
            var k = idx - 1;
            while (k >= 0 && (self.rawSource[k] === ' ' || self.rawSource[k] === '\t')) k--;
            return k < 0 || self.rawSource[k] === '\n';
          };
          if (dir < 0) {
            while (nextOff > 0 && isHiddenLineIndentChar(nextOff)) nextOff--;
          } else {
            while (nextOff < self.rawSource.length && isHiddenLineIndentChar(nextOff)) nextOff++;
          }
          cur.head = nextOff;
          if (!e.shiftKey) cur.anchor = nextOff;
        }
        var passed = e.shiftKey && self.cursorEngine.pillAround(cur.head);
        if (passed) cur.head = dir > 0 ? passed.end : passed.start;
        cur.head = clampToCaption(self, cur.head);
        if (!e.shiftKey) cur.anchor = cur.head;
        cur.preferredX = null;
      }
      self.render(true);
      self.scrollCursorIntoView();
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      var lineDelta = e.key === 'ArrowUp' ? -1 : 1;

      // Table rows: move to the cell above/below before generic line movement
      if (!e.shiftKey && !e.metaKey && !e.altKey && self.cursors.length === 1 &&
          self.cursors[0].anchor === self.cursors[0].head) {
        var vTblCtx = self.findTableContextAt(self.cursors[0].head);
        if (vTblCtx && self.navigateTableCellVertical(vTblCtx, lineDelta, self.cursors[0])) {
          self.render(true);
          self.scrollCursorIntoView();
          return;
        }
      }
      for (var uIdx = 0; uIdx < self.cursors.length; uIdx++) {
        var cObj = self.cursors[uIdx];
        if (e.metaKey) {
          var docEdge = lineDelta < 0 ? 0 : self.rawSource.length;
          cObj.head = docEdge;
          if (!e.shiftKey) cObj.anchor = docEdge;
          cObj.preferredX = null;
          continue;
        }
        if (!e.shiftKey && cObj.anchor !== cObj.head) {
          var collapsedOff = lineDelta < 0 ? Math.min(cObj.anchor, cObj.head) : Math.max(cObj.anchor, cObj.head);
          cObj.anchor = cObj.head = collapsedOff;
          cObj.preferredX = null;
          continue;
        }
        if (cObj.preferredX === null) {
          cObj.preferredX = self.cursorEngine.sourceToVisualPosition(cObj.head).x;
        }
        var newOff = self.moveByLine(cObj.head, lineDelta, cObj.preferredX);
        var crossed = e.shiftKey && self.cursorEngine.pillAround(newOff);
        cObj.head = crossed ? (lineDelta > 0 ? crossed.end : crossed.start) : newOff;
        if (!e.shiftKey) cObj.anchor = newOff;
      }
      self.render(true);
      self.scrollCursorIntoView();
      return;
    }

    if (e.key === 'Backspace') {
      e.preventDefault();
      if (!self.undoMkEquation()) self.deleteAtCursors(-1, e);
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      self.deleteAtCursors(1, e);
      return;
    }
  });

  this.hiddenInput.addEventListener('input', function(e) {
    if (isTouch()) { takeTyped(self, e); return; }
    var val = self.hiddenInput.value;
    if (val) {
      self.hiddenInput.value = '';
      if (val === 'k' && self.startMkEquation()) return;
      self.insertTextAtCursors(val);
    }
  });

  window.addEventListener('copy', function(e) {
    if (document.activeElement !== self.hiddenInput) return;
    var c = self.cursors[0];
    if (c && c.anchor !== c.head) {
      e.preventDefault();
      var sub = self.rawSource.slice(Math.min(c.anchor, c.head), Math.max(c.anchor, c.head));
      e.clipboardData.setData('text/plain', sub);
    }
  });

  window.addEventListener('cut', function(e) {
    if (document.activeElement !== self.hiddenInput) return;
    var c = self.cursors[0];
    if (c && c.anchor !== c.head) {
      e.preventDefault();
      var sub = self.rawSource.slice(Math.min(c.anchor, c.head), Math.max(c.anchor, c.head));
      e.clipboardData.setData('text/plain', sub);
      self.deleteAtCursors(-1);
    }
  });

  window.addEventListener('paste', function(e) {
    var modal = document.getElementById('imagePasteModal');
    if (modal && modal.classList.contains('open')) return;
    var nfModal = document.getElementById('newFileModal');
    if (nfModal && nfModal.classList.contains('open')) return;

    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        e.preventDefault();
        var blob = items[i].getAsFile();
        if (blob) self.promptImagePasteUpload(blob);
        return;
      }
    }

    if (document.activeElement !== self.hiddenInput) return;
    var txt = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (txt) {
      e.preventDefault();
      var linkUrl = self.hasActiveRangeSelection() ? parsePastedLinkUrl(txt) : null;
      if (linkUrl) self.pasteLinkAtCursors(linkUrl);
      else self.insertTextAtCursors(txt);
    }
  });
};

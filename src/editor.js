// *************************************************************************/
// Extracted from new.html lines 4686-5472.

import { EditorConfig, escapeHtml } from './config.js';
import { TypstBidirectionalCursor } from './cursor.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstSyntaxHighlighter } from './highlight.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';

/*************************************************************************
 * 10. MAIN COMPARTMENTALIZED TYPST WYSIWYG SDK & RENDERER
 *************************************************************************/
function TypstWYSIWYGEditor(opts) {
  this.workspaceEl = opts.workspaceEl;
  this.scaleStageEl = opts.scaleStageEl;
  this.pageEl = opts.pageEl;
  this.contentEl = opts.contentEl;
  this.selectionLayerEl = opts.selectionLayerEl;
  this.caretLayerEl = opts.caretLayerEl;
  this.hiddenInput = opts.hiddenInput;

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
  this.hoveredOwnerId = null;
  this.ownerSeq = 0;

  // Mouse & Drag state (with drag-threshold to prevent accidental selection on click)
  this.isMouseSelecting = false;
  this.mouseDownClientX = 0;
  this.mouseDownClientY = 0;
  this.hasExceededDragThreshold = false;
  this.activeScrub = null;
  this.lspItems = [];
  this.lspActiveIndex = 0;

  // Table multi-cell & context menu state
  this.tableRegistry = [];
  this.selectedTableCells = null;
  this.isTableCellDragging = false;
  this.contextTableTarget = { tableIdx: 0, rowIdx: 0, colIdx: 0 };
  // Source offsets where each (explicit #pagebreak) page starts; sidebar/main use this to jump.
  this.pageStartOffsets = [0];

  this.pendingImageDataUrl = null;
}

TypstWYSIWYGEditor.prototype.hasActiveRangeSelection = function() {
  for (var i = 0; i < this.cursors.length; i++) {
    if (this.cursors[i].anchor !== this.cursors[i].head) return true;
  }
  return false;
};

// Checks if a collapsed caret is inside [start, end]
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

// Checks if cursor OR a selection completely contained within [start, end] is active (so double-clicking a word inside a code block keeps it open, while selecting across the document does not expand it!)
TypstWYSIWYGEditor.prototype.isCodeBlockFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head >= start && c.head <= end) return true;
    } else {
      if (minC >= start && maxC <= end) return true;
    }
  }
  return false;
};

// Checks if either a collapsed caret OR a selection overlaps [start, end]
TypstWYSIWYGEditor.prototype.isEquationActiveOrSelected = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head >= start && c.head <= end) return true;
    } else {
      if (maxC > start && minC < end) return true;
    }
  }
  return false;
};

// Chips only expand when a single collapsed cursor is actively inside the chip (never when range-selected)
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
  if (entry) {
    entry.content = this.rawSource;
  }
};

TypstWYSIWYGEditor.prototype.render = function(skipFullWasmCompile) {
  var self = this;
  this.syncToVFS();
  var activeHeads = this.cursors.map(function(c) { return c.head; });
  var compiled = TypstBidirectionalTranspiler.compile(this.rawSource, activeHeads);
  this.lastCompile = compiled;
  this.ownerSeq = 0;
  this.tableRegistry = [];
  this.pageStartOffsets = [0];
  try {
    var pbRe = /#pagebreak\(\s*\)/g;
    var pbM;
    while ((pbM = pbRe.exec(this.rawSource)) !== null) {
      this.pageStartOffsets.push(pbM.index + pbM[0].length);
    }
  } catch (e) {}
  this.applyScopeSetRulesToPage(compiled.scope);
  var html = this.renderBlockNodes(compiled.astNodes, compiled.scope, null);
  this.contentEl.innerHTML = html;
  this.injectAutoPageBreakMarkers();

  if (this.hoveredOwnerId) {
    this.applyOwnerHoverClass(this.hoveredOwnerId, true);
  }

  this.applySelectedTableCellsHighlight();
  this.cursorEngine.rebuildIndex();
  this.cursorEngine.renderSelections(this.cursors);
  this.cursorEngine.renderCarets(this.cursors);

  this.updateToolbarActiveStates();
  this.updateLspPopup();
  this.updateDebugInspector();

  if (!skipFullWasmCompile) {
    TypstWasmBridge.compileDocumentFull(this.rawSource, function() {
      self.injectAutoPageBreakMarkers();
      self.updateDebugInspector();
      self.updateSidebarPanes();
    });
  } else {
    this.updateSidebarPanes();
  }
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

TypstWYSIWYGEditor.prototype.injectAutoPageBreakMarkers = function() {
  var oldMarkers = this.contentEl.querySelectorAll('.auto-page-break-divider');
  for (var m = 0; m < oldMarkers.length; m++) {
    if (oldMarkers[m].parentNode) oldMarkers[m].parentNode.removeChild(oldMarkers[m]);
  }
  var usablePageH = Math.max(400, (EditorConfig.page.heightPx || 1122.5) - EditorConfig.page.paddingV * 2);
  var children = this.contentEl.children;
  var accH = 0;
  var pageNum = 1;
  for (var i = 0; i < children.length; i++) {
    var el = children[i];
    if (el.querySelector && el.querySelector('.page-break-divider')) {
      accH = 0;
      pageNum++;
      continue;
    }
    var h = el.offsetHeight || 22;
    if (accH > 0 && accH + h > usablePageH) {
      pageNum++;
      var marker = document.createElement('div');
      marker.className = 'auto-page-break-divider';
      marker.setAttribute('data-auto-page', String(pageNum));
      marker.innerHTML = '<span>Page ' + pageNum + '</span>';
      this.contentEl.insertBefore(marker, el);
      accH = h;
    } else {
      accH += h;
    }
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

// Renders an equation/block snippet via Typst WASM while preserving the last
// good SVG when the current source has an error. Returns { svg, error, html }.
TypstWYSIWYGEditor.prototype.renderMathSnippetState = function(fullDollarCode, mathInner, scope, isBlockMath, slotKey) {
  var kind = isBlockMath ? 'block-math' : 'inline-math';
  var codeToCompile = isBlockMath ? ('$ ' + String(mathInner || '').trim() + ' $') : fullDollarCode;
  var state = TypstWasmBridge.getSnippetRenderState(codeToCompile, this.rawSource, kind, slotKey, null);
  var svg = state.svg;
  var html;
  if (svg) {
    html = svg;
  } else {
    html = '<span style="font-family:var(--font-math);font-style:italic;">' + escapeHtml(String(mathInner || '').trim() || '∅') + '</span>';
  }
  if (state.error) {
    html += '<span class="typ-render-err-badge" title="' + escapeHtml(String(state.error).slice(0, 300)) + '">!</span>';
  }
  return { svg: svg, error: state.error, html: html };
};

// Renders an equation ($...$) using real Typst WASM SVG (inline or block display math)
TypstWYSIWYGEditor.prototype.renderMathSnippetHtml = function(fullDollarCode, mathInner, scope, isBlockMath) {
  var kind = isBlockMath ? 'block-math' : 'inline-math';
  var codeToCompile = isBlockMath ? ('$ ' + String(mathInner || '').trim() + ' $') : fullDollarCode;
  var state = TypstWasmBridge.getSnippetRenderState(codeToCompile, this.rawSource, kind, null, null);
  if (state.svg) {
    return state.svg + (state.error ? '<span class="typ-render-err-badge" title="' + escapeHtml(String(state.error).slice(0, 300)) + '">!</span>' : '');
  }
  return '<span style="font-family:var(--font-math);font-style:italic;">' + escapeHtml(String(mathInner || '').trim() || '∅') + '</span>';
};

// Renders an arbitrary Typst block (#layout, #pseudocode-list, #diagram, #figure, etc.) using real Typst WASM SVG
TypstWYSIWYGEditor.prototype.renderTypstBlockSvgHtml = function(rawBlockCode, fnName, slotKey) {
  var state = TypstWasmBridge.getSnippetRenderState(rawBlockCode, this.rawSource, 'block-typst', slotKey || ('block:' + (fnName || '')), fnName);
  if (state.svg) {
    return state.svg + (state.error ? '<span class="typ-render-err-badge" title="' + escapeHtml(String(state.error).slice(0, 300)) + '">!</span>' : '');
  }
  return '<div class="typ-wasm-placeholder">Compiling #' + escapeHtml(fnName || 'block') + ' with Typst…</div>';
};

TypstWYSIWYGEditor.prototype.renderMultiLineCodeBox = function(startOffset, endOffset, badgeText, focused) {
  var rawSlice = this.rawSource.slice(startOffset, endOffset);
  var lines = rawSlice.split('\n');
  var runOff = startOffset;
  var out = '<div class="code-group-box' + (focused ? ' focused' : '') + '">';
  out += '<span class="code-group-icon">' + escapeHtml(badgeText || '⟨/⟩') + '</span>';
  for (var i = 0; i < lines.length; i++) {
    var lStr = lines[i];
    var lStart = runOff;
    var lEnd = lStart + lStr.length;
    out +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        TypstSyntaxHighlighter.renderSyntaxSpan(lStr, lStart, 'chip-inner') +
      '</div>';
    runOff = lEnd + 1;
  }
  out += '</div>';
  return out;
};

TypstWYSIWYGEditor.prototype.renderBlockNodes = function(nodes, scope, parentContainerFn) {
  var out = '';
  var enumCounter = 1;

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

    // Consecutive Non-Rendered Code / Comment Lines:
    if (n.type === 'code-group') {
      var groupFocused = this.isCodeBlockFocused(n.start, n.end);
      if (groupFocused) {
        out += this.renderMultiLineCodeBox(n.callStart, n.end, '⟨/⟩', true);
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
        out +=
          '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<span class="code-group-compressed" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1) + '" title="Click to edit ' + n.items.length + ' directives">' +
              '<span class="chip-badge-icon">⟨/⟩</span>' +
              '<span class="chip-fn-label">' + escapeHtml(previewSummary) + '</span>' +
            '</span>' +
          '</div>';
      }
      continue;
    }

    // Single Directive or Comment Line (may also span multiple lines if balanced parens/braces)
    if (n.type === 'directive' || n.type === 'comment-line') {
      var dStart = n.callStart !== undefined ? n.callStart : n.start;
      var dRaw = this.rawSource.slice(dStart, n.end);
      var dFocused = this.isCodeBlockFocused(dStart, n.end);
      if (dRaw.indexOf('\n') !== -1) {
        if (dFocused) {
          out += this.renderMultiLineCodeBox(dStart, n.end, '#', true);
        } else {
          var dHeadMatch = dRaw.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)/);
          var dLabel = dHeadMatch ? ('#' + dHeadMatch[1]) : '#code';
          out +=
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (dStart + 1) + '">' +
                '<span class="chip-fn-label">' + escapeHtml(dLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
        continue;
      }
      var dShortMatch = dRaw.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
      var dShortLabel = n.type === 'comment-line' ? '//' : (dShortMatch ? '#' + dShortMatch[1] : dRaw.slice(0, 16));
      if (dFocused) {
        out +=
          '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
            '<span class="src-expanded' + (n.type === 'comment-line' ? ' comment-chip' : '') + '">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(dRaw, dStart, 'chip-inner') +
            '</span>' +
          '</div>';
      } else {
        out +=
          '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
            '<span class="code-chip' + (n.type === 'comment-line' ? ' comment-chip' : '') + '" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + Math.min(n.end, dStart + 1) + '">' +
              '<span class="chip-fn-label">' + escapeHtml(dShortLabel) + '</span>' +
            '</span>' +
          '</div>';
      }
      continue;
    }

    // Real Typst WASM Rendered Block (#layout, #pseudocode-list, #diagram, #figure, etc.)
    if (n.type === 'typst-wasm-block') {
      var wbFocused = this.isCodeBlockFocused(n.callStart, n.end);
      var wbRaw = this.rawSource.slice(n.callStart, n.end);
      var wbSlotKey = 'block-typst:' + n.callStart;
      var wbSvgHtml = this.renderTypstBlockSvgHtml(wbRaw, n.fnName, wbSlotKey);
      if (wbFocused) {
        out +=
          '<div class="typ-wasm-block-editor">' +
            '<div class="typ-wasm-live-preview" data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + wbSvgHtml + '</div>' +
            this.renderMultiLineCodeBox(n.callStart, n.end, '#' + n.fnName, true) +
          '</div>';
      } else {
        out +=
          '<div class="vline typ-wasm-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-wasm-block-render" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1 + n.fnName.length) + '" title="Click to edit #' + escapeHtml(n.fnName) + '">' +
              wbSvgHtml +
            '</div>' +
          '</div>';
      }
      continue;
    }

    // Multi-line Fenced Codeblock ```
    if (n.type === 'codeblock') {
      var cbFocused = this.isCodeBlockFocused(n.start, n.end);
      var cbRaw = this.rawSource.slice(n.start, n.end);
      if (cbFocused) {
        out += this.renderMultiLineCodeBox(n.start, n.end, '```', true);
      } else {
        var cbSvg = this.renderTypstBlockSvgHtml(cbRaw, 'raw', 'codeblock:' + n.start);
        if (cbSvg && cbSvg.indexOf('<svg') !== -1) {
          out +=
            '<div class="vline typ-wasm-block-vline" data-line-start="' + n.start + '" data-line-end="' + n.end + '">' +
              '<div class="typ-wasm-block-render" data-seg-start="' + n.start + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.start + 3) + '">' +
                cbSvg +
              '</div>' +
            '</div>';
        } else {
          out += this.renderMultiLineCodeBox(n.start, n.end, '```', false);
        }
      }
      continue;
    }

    // Standalone Display Math Block ($ ... $) rendered via Real Typst WASM SVG in Display Block Mode
    if (n.type === 'block-math') {
      var bmActive = this.isCodeBlockFocused(n.callStart, n.end);
      var fullBlockMathRaw = this.rawSource.slice(n.callStart, n.end);
      var bmSlotKey = 'block-math:' + n.callStart;
      var renderedBlockSvg = this.renderMathSnippetState('$ ' + n.mathSrc.trim() + ' $', n.mathSrc, scope, true, bmSlotKey).html;
      if (bmActive) {
        out +=
          '<div class="math-wrapper typ-math-block">' +
            '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
            (fullBlockMathRaw.indexOf('\n') !== -1
              ? this.renderMultiLineCodeBox(n.callStart, n.end, '$', true)
              : '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '"><span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(fullBlockMathRaw, n.callStart, 'chip-inner', scope) + '</span></div>') +
          '</div>';
      } else {
        out +=
          '<div class="vline typ-math-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-math-rendered typ-math-block" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + n.innerStart + '">' +
              renderedBlockSvg +
            '</div>' +
          '</div>';
      }
      continue;
    }

    // Function with Positional Quoted Text: e.g. #block(text(weight: 700, 1.75em, "CS280 Algorithms - Homework 6"))
    if (n.type === 'func-quoted-block') {
      var fqOwnerId = 'own-' + (++this.ownerSeq);
      var headerChipHtml = this.renderHeaderChip(n.callStart, n.quoteStart, n.fnName, fqOwnerId);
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

    // Container Block (#align, #rect, #block, #showybox, #pseudocode-list, or custom [...] block functions)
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
      var barChipHtml = this.renderHeaderChip(n.callStart, headerBeforeBracket, n.fnName, cbOwnerId);
      var openBrk = '<span class="subtle-bracket" data-seg-start="' + headerBeforeBracket + '" data-seg-end="' + n.bodyStart + '" data-seg-kind="bracket-open">[</span>';
      var closeBrkPos = n.end - 1;
      var closeBrk = '<span class="subtle-bracket" data-seg-start="' + closeBrkPos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">]</span>';

      out +=
        '<div class="typ-container owner-scope' + extraBoxClass + '" data-owner-id="' + cbOwnerId + '" style="' + escapeHtml(contStyles.join(';')) + '">' +
          '<div class="typ-container-bar vline" data-line-start="' + n.callStart + '" data-line-end="' + n.bodyStart + '">' +
            barChipHtml + openBrk +
          '</div>' +
          this.renderBlockNodes(n.children, scope, n.fnName) +
          '<div class="typ-container-bar vline" data-line-start="' + closeBrkPos + '" data-line-end="' + n.end + '">' +
            closeBrk +
          '</div>' +
        '</div>';
      continue;
    }

    // Vertical Spacing #v(...)
    if (n.type === 'vspace') {
      var numMatch = String(n.amount).match(/^(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%)?$/);
      var numVal = numMatch ? parseFloat(numMatch[1]) : 8;
      var unitSuf = (numMatch && numMatch[2]) ? numMatch[2] : 'pt';
      var pxHeight = Math.max(12, Math.round(numVal * (96 / 72)));
      var marginOffset = numVal < 0 ? Math.round(numVal * (96 / 72)) : 0;
      var vRaw = this.rawSource.slice(n.callStart, n.end);
      var vFocused = this.isHeaderFocused(n.callStart, n.end);

      out +=
        '<div class="typ-vspace vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '" style="height:' + pxHeight + 'px;margin-top:' + marginOffset + 'px;">' +
          (vFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, n.callStart, 'chip-inner') + '</span>'
            : '<span class="code-chip vspace-drag-handle" ' +
                'data-seg-start="' + n.callStart + '" ' +
                'data-seg-end="' + n.end + '" ' +
                'data-seg-kind="pill" ' +
                'data-focus-offset="' + (n.callStart + 3) + '" ' +
                'data-unit-start="' + n.argsStart + '" ' +
                'data-unit-end="' + n.argsEnd + '" ' +
                'data-unit-val="' + numVal + '" ' +
                'data-unit-suffix="' + escapeHtml(unitSuf) + '" ' +
                'title="Click to edit or drag up/down to adjust #v(' + escapeHtml(n.amount) + ')">' +
                '<span class="chip-fn-label">#v</span>' +
              '</span>') +
        '</div>';
      continue;
    }

    // Geometric Line #line(...)
    if (n.type === 'line-el') {
      var lChip = this.renderHeaderChip(n.callStart, n.end, 'line', null);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          lChip +
          '<span class="typ-line-el" style="width:' + escapeHtml(n.lengthCss) + ';border-bottom:' + escapeHtml(n.strokeCss) + ';margin-left:6px;"></span>' +
        '</div>';
      continue;
    }

    // Explicit Page Break #pagebreak()
    if (n.type === 'pagebreak') {
      var pbChip = this.renderHeaderChip(n.callStart, n.end, 'pagebreak', null);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          pbChip +
          '<div class="page-break-divider">— PAGE BREAK —</div>' +
        '</div>';
      continue;
    }

    // Workspace Image Block #image("...", width: ...)
    if (n.type === 'image-block') {
      var imgChip = this.renderHeaderChip(n.callStart, n.end, 'image', null);
      var vfsImg = TypstVFS.getFile(n.path, TypstVFS.activeFile);
      var imgPreviewHtml = '';
      if (vfsImg && vfsImg.content) {
        imgPreviewHtml =
          '<div class="typ-image-container">' +
            '<img class="typ-image-render" src="' + vfsImg.content + '" alt="' + escapeHtml(n.path) + '" style="width:' + escapeHtml(n.widthCss) + ';" />' +
          '</div>';
      } else {
        var wasmImgSvg = TypstWasmBridge.getSnippetSvg(n.raw, this.rawSource, 'block-typst');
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

    // Authentic Typst Default Table Block (#table)
    if (n.type === 'table-block') {
      var tblIdx = this.tableRegistry.length;
      this.tableRegistry.push(n);
      var tblOwnerId = 'own-' + (++this.ownerSeq);
      var tblHeaderChip = this.renderHeaderChip(n.callStart, n.headerEnd, 'table', tblOwnerId);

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
          '<button type="button" class="table-corner-btn" data-table-corner="' + tblIdx + '" title="Table Options (Add / Remove Rows &amp; Columns)">⊞</button>' +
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

    // Headings (=, ==, ===)
    if (n.type === 'heading') {
      var hMarkerFocused = this.isHeaderFocused(n.markerStart, n.markerEnd);
      var hMarkerRaw = this.rawSource.slice(n.markerStart, n.markerEnd);
      var hChip =
        '<span class="' + (hMarkerFocused ? 'src-expanded' : 'code-chip') + '" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="pill" data-focus-offset="' + n.markerStart + '">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(hMarkerRaw.trim(), n.markerStart, 'chip-inner') +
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

    // Bullet & Numbered List Items (including Lovelace #pseudocode-list numbered algorithm lines!)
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

    // Standard Paragraph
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

  return out;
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
    var inlines = TypstBidirectionalTranspiler.parseInlines(this.rawSource, lStart, lEnd, scope, []);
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

    if (tok.type === 'intersymbol-nl') {
      out +=
        '<span class="intersymbol" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-open" title="Line break in paragraph">↵</span><br/>';
      continue;
    }

    if (tok.type === 'inline-comment') {
      out +=
        '<span class="code-chip comment-chip">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner') +
        '</span>';
      continue;
    }

    if (tok.type === 'inline-code-expr') {
      var exprFocused = this.isRangeFocused(tok.start, tok.end, true);
      out +=
        '<span class="' + (exprFocused ? 'src-expanded' : 'code-chip') + '" data-focus-offset="' + tok.end + '">' +
          '<span class="chip-badge-icon">⟨/⟩</span>' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner') +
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
            TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, tok.start, 'chip-inner') +
          '</span>';
      } else {
        out +=
          '<span class="var-substituted" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="' + escapeHtml(vRaw) + ' = ' + escapeHtml(tok.displayValue) + '">' +
            escapeHtml(tok.displayValue) +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'custom-fn-call') {
      var cfActive = this.isCodeBlockFocused(tok.start, tok.end);
      var cfRaw = this.rawSource.slice(tok.start, tok.end);
      var cfSlotKey = 'custom-fn:' + tok.start;
      var cfSvg = this.renderMathSnippetState(cfRaw, cfRaw, scope, false, cfSlotKey).html;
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
          '<span style="' + escapeHtml(cssList.join(';')) + '">' + bodyHtml + '</span>' +
          '<span class="subtle-bracket" data-seg-start="' + closeDelimPos + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(closeDelimText) + '</span>' +
        '</span>';
      continue;
    }

    // Inline Equations ($...$): Rendered with Real Typst WASM SVG when unfocused;
    // Preserves last good render + error icon if invalid while editing
    if (tok.type === 'math') {
      var mActive = this.isCodeBlockFocused(tok.start, tok.end);
      var rawMathFull = this.rawSource.slice(tok.start, tok.end);
      var mSlotKey = 'inline-math:' + tok.start;
      var mathState = this.renderMathSnippetState('$' + tok.mathSrc + '$', tok.mathSrc, scope, false, mSlotKey);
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
  this.contentEl.addEventListener('mouseover', function(e) {
    var scopeEl = e.target.closest ? e.target.closest('.owner-scope') : null;
    var newId = scopeEl ? scopeEl.getAttribute('data-owner-id') : null;
    if (newId !== self.hoveredOwnerId) {
      if (self.hoveredOwnerId) self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = newId;
      if (newId) self.applyOwnerHoverClass(newId, true);
    }
  });
  this.contentEl.addEventListener('mouseleave', function() {
    if (self.hoveredOwnerId) {
      self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = null;
    }
  });
};

export { TypstWYSIWYGEditor };

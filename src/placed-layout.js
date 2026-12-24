// Lays documents out as Typst does. It says on which page, in which column and
// how far down every block starts, and each block is put there. A file that is
// part of a larger document is shown in its place among all of the pages.
// Everything on those pages that is not from this file (the text before and
// after it, page numbers, footnotes) is shown as Typst drew it, behind them.
//
// Between an edit and Typst's next answer, blocks keep their distance to the
// one above, so text below the caret moves along while typing.

import { projectRoot } from './doc-context.js';
import { placeField } from './field-editor.js';
import { placeAreas } from './file-areas.js';
import { columnAt, columnLeftPt, columnWidthPt, pageGeometry, regionKey } from './page-geometry.js';
import { EDITING, clearBreaksIn, splitIntoTail, touchBlock } from './paragraph-layout.js';
import { lettersOf, linesBetween, markerBefore, textOfPage } from './page-text.js';
import { lightSvg } from './svg-light.js';
import { themeSvgColors } from './theme.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';

var K = 96 / 72; // points to CSS pixels
var PAGE_GAP = 24;
// Snippets are drawn with this much room above and below them.
var SNIPPET_PAD_PT = 2;
// Below a table, when the document's own spacing is not known.
var TABLE_GAP_PT = 12;
var CHIP_TYPES = { 'code-group': '⟨/⟩', 'directive': '#', 'comment-line': '//', 'pagebreak': '⤓', 'vspace': '↕' };
var DRAWN_TYPES = new Set(['typst-wasm-block', 'table-block', 'codeblock', 'block-math']);
// Code that prints nothing is one line where the page has room for it.
var CHIP_HEIGHT = 11.25;
var CHIP_PITCH = CHIP_HEIGHT + 2;
var CHIP_GAP = 4; // between two on one line
var CHIP_MIN_WIDTH = 40; // in a margin; only a sign if there is less

// Decides whether the open file is laid out this way, and on which pages.
export function syncPlacedMode(editor) {
  var W = TypstWasmBridge;
  var anchors = W.svgAnchorPoints;
  var placed = null;
  // Code alone prints nothing to place it by, and is shown in full.
  if (editor.viewMode === 'wysiwyg' && !editor._codeOnly && anchors.length && W.pageSvgs.length && anchors[0].g) {
    var geo = pageGeometry(anchors[0].g);
    if (samePages(W.pageSvgs, geo)) {
      placed = {
        first: 1, last: W.pageSvgs.length, geo: geo, pitch: geo.height * K + PAGE_GAP, footnotes: anchors[0].fn || 0,
        isPart: Boolean(W._docRoot && W._docRoot !== TypstVFS.activeFile),
      };
    }
  }
  if (Boolean(editor._placed) !== Boolean(placed)) {
    editor._layoutDirty = true;
    if (!placed) leavePlacedMode(editor);
  }
  editor._placed = placed;
  editor.pageEl.classList.toggle('is-placed', Boolean(placed));
  // Its pages are not known yet: what is shown is about to move.
  editor.pageEl.classList.toggle('is-unplaced', Boolean(!placed && !editor._codeOnly && W._layoutPending && TypstVFS.activeFile && projectRoot(editor.rawSource) !== TypstVFS.activeFile));
  editor.cursorEngine.regionAt = placed ? function(x, y) { return regionAt(placed, x, y); } : null;
  return placed;
}

// Pages of their own height, or of different sizes, are not laid out this way.
var sizesOf = { pages: null, same: false };
function samePages(pages, geo) {
  if (sizesOf.pages !== pages || sizesOf.geo !== geo) {
    sizesOf = { pages: pages, geo: geo, same: pages.every(function(svg) {
      var m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg.slice(0, 600));
      return !m || (Math.abs(m[1] - geo.width) < 1 && Math.abs(m[2] - geo.height) < 1);
    }) };
  }
  return sizesOf.same;
}

function leavePlacedMode(editor) {
  Array.prototype.slice.call(editor.contentEl.children).forEach(function(el) {
    if (el._pageGap) { el.remove(); return; }
    if (el._blockStart === undefined) return;
    clearBreaksIn(el);
    ['left', 'top', 'width'].forEach(function(name) { el.style[name] = ''; });
    el._split = el._place = el._colW = el._placedAt = el._slot = el._codeShown = el._heldHeight = el._rowHeights = null;
    el.classList.remove('is-chip', 'is-label', 'is-open', 'is-hole', 'has-caret', 'is-inline', 'is-before', 'is-mini', 'is-selected');
    el.removeAttribute('title');
    touchBlock(el);
  });
  editor.contentEl.style.height = '';
  if (editor._pagesEl) editor._pagesEl.replaceChildren();
  if (editor._areasEl) { editor._areasEl.replaceChildren(); editor._areasEl._html = ''; }
  editor._pageGaps = null;
}

function pitchPx(placed) { return placed.pitch; }

// The column under a point of the page, in reading order, with its edges.
function regionAt(placed, x, y) {
  var geo = placed.geo;
  var page = Math.max(0, Math.min(placed.last - placed.first, Math.floor((y + PAGE_GAP / 2) / pitchPx(placed))));
  var col = Math.max(0, Math.min(geo.columns - 1, Math.floor((x / K - geo.left + geo.gutter / 2) / (columnWidthPt(geo) + geo.gutter))));
  var left = columnLeftPt(geo, col) * K;
  return { key: regionKey(page, col), left: left, right: left + columnWidthPt(geo) * K };
}

function anchorIndexAt(at) {
  var list = TypstWasmBridge.svgAnchorPoints;
  var lo = 0;
  var hi = list.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (list[mid].o < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function anchorIn(start, end, raw) {
  var from = TypstWasmBridge.toProbe(start, raw);
  var to = TypstWasmBridge.toProbe(end, raw);
  var anchor = TypstWasmBridge.svgAnchorPoints[anchorIndexAt(from)];
  return anchor && anchor.o <= to ? anchor : null;
}

// Included files, and calls whose result runs over several pages, are shown
// as the compiled pages themselves.
export function isPlacedHole(editor, node) {
  if (!editor._placed || node.type !== 'typst-wasm-block') return false;
  if (node.includePath) return true;
  if (node.fnName === 'figure') return false;
  var raw = editor.rawSource;
  var at = anchorIn(node.callStart, node.end, raw);
  if (!at) return false;
  var next = TypstWasmBridge.svgAnchorPoints[anchorIndexAt(TypstWasmBridge.toProbe(node.end, raw))] || TypstWasmBridge.fileEnd;
  return Boolean(next && next.p > at.p + 1);
}

var metrics = new Map();
// How far below the top of its line box the baseline of a line is, in points.
// Browsers round parts of this in their own ways, so a sample line is measured.
export function baselineIn(style, lineHeight) {
  var name = [].concat(style.font || []).map(function(f) { return '"' + String(f && f.name ? f.name : f).replace(/["\\]/g, '') + '"'; }).concat('"Libertinus Serif"', 'serif').join(', ');
  var key = style.size.toFixed(3) + ' ' + lineHeight.toFixed(3) + ' ' + name;
  var known = metrics.get(key);
  if (known === undefined) {
    var line = document.createElement('div');
    line.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;white-space:pre';
    line.style.font = style.size + 'pt/' + lineHeight.toFixed(3) + 'pt ' + name;
    line.innerHTML = 'H<span style="display:inline-block;width:0;height:0"></span>';
    document.body.appendChild(line);
    known = (line.lastChild.getBoundingClientRect().bottom - line.getBoundingClientRect().top) / K;
    line.remove();
    metrics.set(key, known);
  }
  return known;
}
export function forgetMetrics() { metrics.clear(); }

function hasCaretIn(editor, start, end) {
  if (editor.cursors.length === 1 && editor.cursors[0].head === editor._dismissedBlockAt) return false;
  return editor.cursors.some(function(c) { return c.head >= start && c.head <= end; });
}

// What each block is, in document order.
function readItems(editor) {
  var raw = editor.rawSource;
  var isFresh = TypstWasmBridge._probeSource === raw;
  var nodes = editor.lastCompile.astNodes;
  var els = Array.prototype.filter.call(editor.contentEl.children, function(el) { return el._blockStart !== undefined; });
  return els.map(function(el, i) {
    var block = editor._renderedBlocks[i] || { start: el._blockStart, end: el._blockStart };
    var node = nodes[i] || {};
    var item = { el: el, node: node, start: block.start, end: block.end, kind: 'flow', tails: [] };
    var text = raw.slice(block.start, block.end);
    item.caret = hasCaretIn(editor, block.start, block.end);
    var line = el.firstElementChild;
    var drawn = el.querySelector('svg, img, .par-line, .vline:not(.code-group-box .vline)');
    var float = TypstWasmBridge.floatOf(raw, block.start, block.end);
    // Code that is broken for now keeps the room of what it drew last.
    var isDrawing = DRAWN_TYPES.has(node.type);
    var isBroken = Boolean(el.querySelector(isDrawing ? '.err-code-box, .typ-render-err-badge' : '.err-code-box'));
    item.lost = el._heldHeight > 0 && (isBroken || (isDrawing && !drawn && !isFresh));
    if (line && line.classList.contains('empty-vline')) item.kind = 'blank';
    else if (CHIP_TYPES[node.type]) { item.kind = 'chip'; item.icon = CHIP_TYPES[node.type]; }
    else if (node.type === 'paragraph' && /^\s*<[^<>\s]+>\s*$/.test(text)) { item.kind = 'chip'; item.icon = ''; }
    else if (isPlacedHole(editor, node)) { item.kind = 'chip'; item.icon = node.includePath ? '↳' : '#'; }
    else if (node.type === 'typst-wasm-block' && !drawn && !item.lost) { item.kind = 'chip'; item.icon = '#'; }
    else if (node.type === 'block-math' && !drawn && !item.lost) item.hidden = !item.caret;
    else if (float && float.placement !== 'none') { item.kind = 'float'; item.float = float; }
    // Only what is open for editing: a selection can start or end in the code.
    if (item.kind === 'chip') item.caret = editor.isCodeBlockFocused(block.start, block.end);
    item.line = item.kind === 'flow' && line && /\b(?:par-line|list-(?:bullet|enum)|heading-\d)\b/.test(line.className) ? line : null;
    return item;
  });
}

var INLINE_CALL = /^(?:box|h|text|strong|emph|link|super|sub|smallcaps|underline|overline|strike|highlight|linebreak)$/;
var ENDS_PARAGRAPH = /#(?:v|pagebreak|colbreak|parbreak)\b/;

// Text next to code can be one paragraph for Typst but several blocks here.
// Those show as the compiled page does, but for the one being edited.
function hideRunOns(items, raw) {
  var group = [];
  var close = function() {
    if (group.length > 1) group.forEach(function(item) { item.hidden = !item.caret; item.runOn = true; });
    group = [];
  };
  items.forEach(function(item) {
    var type = item.node.type;
    if (item.kind === 'flow' && (type === 'paragraph' || (type === 'typst-wasm-block' && INLINE_CALL.test(item.node.fnName)))) group.push(item);
    else if (item.kind !== 'chip' || item.node.includePath || ENDS_PARAGRAPH.test(raw.slice(item.start, item.end))) close();
  });
  close();
}

function setClass(el, name, on) {
  if (el.classList.contains(name) !== Boolean(on)) el.classList.toggle(name, Boolean(on));
}

// The bullet or number as Typst draws it. A checkbox already is (checklist.js).
function setMarker(item, raw) {
  var gutter = item.line.querySelector('.list-marker-gutter');
  var style = item.node.type === 'list-item' && TypstWasmBridge.styleAt(item.start, raw, 'text');
  if (!gutter || !style || gutter.classList.contains('typ-check')) return;
  var mark = markerBefore(TypstWasmBridge.pageDrawing(item.anchor.p), item.anchor.x, item.anchor.y + style.cap, style.size);
  if (!mark || !mark.text) return;
  if (gutter.getAttribute('data-mark') !== mark.text) gutter.setAttribute('data-mark', mark.text);
  gutter.style.left = ((mark.x - item.anchor.x) * K + (parseFloat(item.indent) || 0) * K).toFixed(2) + 'px';
  item.el._mark = { text: mark.text, left: gutter.style.left };
}

// A bullet whose block was drawn again keeps the one it had until the pages
// are compiled anew, which a document with an error in it never gets to.
function keepMarker(item) {
  var mark = item.node.listKind === 'bullet' && item.el._mark;
  var gutter = mark && item.line.querySelector('.list-marker-gutter');
  if (!gutter || gutter.classList.contains('typ-check') || gutter.hasAttribute('data-mark')) return;
  gutter.setAttribute('data-mark', mark.text);
  gutter.style.left = mark.left;
}

// Rows as high as Typst has them, which a formula or its settings can change.
function setRowHeights(item, raw) {
  var rows = item.el.querySelectorAll('.typ-table tr');
  var cols = Math.max(1, item.node.columns || 1);
  if (raw !== null) {
    var starts = Array.prototype.map.call(rows, function(_row, r) {
      var cell = item.node.cells[r * cols];
      return cell && cell.bodyStart < cell.bodyEnd ? anchorIn(cell.bodyStart, cell.bodyEnd, raw) : null;
    });
    // Text that is not at the top of its cell says little about the row.
    var isOnTop = !/\b(?:horizon|bottom|rowspan)\b/.test(raw.slice(item.start, item.end));
    item.el._rowHeights = starts.map(function(at, r) {
      var next = starts[r + 1];
      return isOnTop && at && next && next.p === at.p && next.y > at.y ? ((next.y - at.y) * K).toFixed(2) + 'px' : '';
    });
  }
  (item.el._rowHeights || []).forEach(function(height, r) {
    if (!rows[r] || rows[r].style.height === height) return;
    rows[r].style.height = height;
    touchBlock(item.el);
  });
}

// Whether the text of a block runs across columns, as an abstract may.
function isAcross(item) {
  var geo = item.geo;
  if (geo.columns < 2 || !item.line) return false;
  var style = TypstWasmBridge.styleAt(item.start, item.raw, item.node.type === 'heading' ? 'heading' : 'text');
  if (!style) return false;
  var col = columnAt(item.anchor.g, item.anchor.x);
  var right = columnLeftPt(geo, col) + columnWidthPt(geo);
  return col < geo.columns - 1 && textOfPage(TypstWasmBridge.pageDrawing(item.anchor.p)).runs.some(function(r) {
    return Math.abs(r.y - item.anchor.y - style.cap) < style.size * 3 && r.y > item.anchor.y && r.x < right - 10 && r.x + r.width > right + geo.gutter;
  });
}

// Where what follows an item starts, if anything of this file does.
function anchorAfter(items, i, raw, onSamePage) {
  for (var n = i + 1; n < items.length; n++) {
    if (onSamePage && items[n].node.type === 'pagebreak') return null;
    var next = items[n].kind !== 'float' && anchorIn(items[n].start, items[n].end, raw);
    if (next) return next;
  }
  return null;
}

// The lines Typst broke a paragraph into, read from the compiled pages:
// { lines, at }, the text of each and where its baseline is.
function linesOf(items, i, raw) {
  var W = TypstWasmBridge;
  var item = items[i];
  var from = anchorIn(item.start, item.end, raw);
  var style = W.styleAt(item.start, raw, 'text');
  if (!from || !style) return null;
  var next = anchorAfter(items, i, raw);
  // The end of the file is marked on its last line, not below it.
  var onLastLine = !next && !/\n\s*\n/.test(raw.slice(item.end));
  next = next || W.fileEnd;
  var g = from.g;
  var start = regionKey(from.p, columnAt(g, from.x));
  var end = next ? regionKey(next.p, columnAt(g, next.x)) : start;
  var geo = pageGeometry(g);
  var lines = [];
  var at = [];
  for (var page = from.p; page <= Math.floor(end / 100) && page < from.p + 4; page++) {
    for (var col = 0; col < geo.columns; col++) {
      var key = regionKey(page, col);
      if (key < start || key > end || (item.across && key !== start)) continue;
      var left = columnLeftPt(geo, col);
      linesBetween(W.pageDrawing(page), {
        top: key === start ? from.y + style.cap - 2 : geo.top,
        bottom: (key === end || item.across) && next && next.p === page ? next.y + (onLastLine ? style.cap + 2 : next.y > geo.top + 2 ? -0.5 : 0) : geo.height - geo.bottom + 4,
        left: left, right: item.across ? geo.width : left + columnWidthPt(geo),
      }, style.size).forEach(function(line) { lines.push(line.text); at.push({ y: line.y, region: key }); });
    }
  }
  return { lines: lines, at: at, size: style.size };
}

// Keeps those lines for setting each paragraph the same way. The paragraph
// being typed in is left alone: an edit drops these lines, so taking them up
// again after every compile would make its text move back and forth.
function readShownLines(items, raw) {
  var isFresh = TypstWasmBridge._probeSource === raw;
  items.forEach(function(item, i) {
    var el = item.el;
    if (!item.line || item.node.type === 'heading' || item.hidden) return;
    var known = el._shownLines;
    var width = el._colW || 0;
    if (known && known.key === el._relKey && known.width === width) return;
    var text = raw.slice(item.start, item.end);
    if (known && known.text === text && known.width === width) {
      // Only something in it was opened or closed.
      known.key = el._relKey;
      known.bad = false;
      el._justKey = null;
      return;
    }
    if (!isFresh || (item.caret && known)) return;
    var shown = linesOf(items, i, raw);
    if (!shown) return;
    el._shownLines = shown.lines.length ? { key: el._relKey, text: text, width: width, lines: shown.lines, at: shown.at } : null;
    if (el._shownLines) el._justKey = null;
  });
}

// A paragraph set in fewer lines than Typst made of it, or cut elsewhere by a
// page, leaves some of Typst's lines uncovered. They would show a second time,
// so they are covered as well.
function coverStrayLines(items, raw, cover) {
  items.forEach(function(item, i) {
    if (!item.line || item.node.type === 'heading' || item.hidden || !item.anchor) return;
    var last = item.tails[item.tails.length - 1] || item;
    var next = anchorAfter(items, i, raw);
    // Nothing but the usual space before what follows.
    if (next && regionKey(next.p, columnAt(next.g, next.x)) === last.pos.region && next.y - last.pos.y - last.height < 11) return;
    var shown = linesOf(items, i, raw);
    if (!shown) return;
    var own = lettersOf(item.el.textContent).text;
    shown.lines.forEach(function(text, n) {
      // Something else, such as what a template prints, can be in between.
      var letters = lettersOf(text).text;
      if (!letters || (own.indexOf(letters.slice(0, 12)) === -1 && own.indexOf(letters.slice(-12)) === -1)) return;
      cover(shown.at[n].region, shown.at[n].y - shown.size, shown.size * 1.35, item.across);
    });
  });
}

// What a closed chip says: its code on one line, and how much there is.
function labelChip(item, raw) {
  var el = item.el;
  el._chipLength = item.end - item.start;
  var text = raw.slice(item.start, item.end);
  var key = item.caret ? '' : text;
  if (el._codeShown === key) return;
  el._codeShown = key;
  // No tooltip over the open editor.
  if (item.caret) { el.removeAttribute('title'); return; }
  var lines = text.split('\n').filter(function(line) { return line.trim(); });
  el.setAttribute('data-code', lines.map(function(line) { return line.trim(); }).join('  ').slice(0, 200));
  el.setAttribute('data-more', lines.length > 1 ? lines.length + ' lines' : '');
  el.setAttribute('title', lines.slice(0, 12).join('\n') + (lines.length > 12 ? '\n…' : '') + '\n\nClick to edit');
}

// The page a `#pagebreak(…)` on `page` goes to.
export function pageAfterBreak(page, code) {
  var to = page + 1;
  var side = /\bto\s*:\s*"(odd|even)"/.exec(code);
  return side && (to % 2 === 1) !== (side[1] === 'odd') ? to + 1 : to;
}

// Finds the page each break leads to, from where Typst put what follows it.
// Kept by where the break is in that source, for use while typing goes on.
function readBreakPages(editor, items, raw) {
  var last = editor._placed.last;
  var page = editor._placed.first;
  var known = editor._breakPages = new Map();
  items.forEach(function(item, i) {
    if (item.kind === 'flow' && item.el._place) {
      var tail = item.tails[item.tails.length - 1];
      page = tail ? tail.p : Math.floor(item.el._place.region / 100);
    }
    if (item.node.type !== 'pagebreak') return;
    var to = pageAfterBreak(page, raw.slice(item.start, item.end));
    var next = anchorAfter(items, i, raw, true);
    var isLast = !items.slice(i + 1).some(function(other) { return other.node.type === 'pagebreak'; });
    if (next) to = next.p;
    else if (isLast && TypstWasmBridge.fileEnd) to = TypstWasmBridge.fileEnd.p;
    item.breakTo = page = Math.min(to, last);
    known.set(item.node.callStart, page);
  });
}

// The page a break led to when the pages were last compiled; undefined for one
// that has been added since.
function knownBreakPage(editor, node) {
  var W = TypstWasmBridge;
  if (!editor._breakPages || W._probeSource === null) return undefined;
  var raw = editor.rawSource;
  var at = W.toProbe(node.callStart, raw);
  var code = raw.slice(node.callStart, node.end);
  if (W._probeSource.slice(at, at + code.length) !== code || W.fromProbe(at, raw) !== node.callStart) return undefined;
  return editor._breakPages.get(at);
}

function hasLabel(item) { return item.kind === 'chip' && Boolean(item.icon) && (item.caret || !item.node.includePath); }

// How far down the page something is printed in a column, above `lower`.
function inkAbove(items, region, left, right, lower) {
  var page = textOfPage(TypstWasmBridge.pageDrawing(Math.floor(region / 100)));
  var bottom = 6;
  page.runs.forEach(function(r) {
    if (r.y < lower && r.x < right && r.x + r.width > left) bottom = Math.max(bottom, r.y + r.size * 0.24);
  });
  page.shapes.forEach(function(s) {
    // A line drawn right at `lower` is what the code goes above.
    if (s.y < lower - 1 && s.x >= left - 2 && s.x < right) bottom = Math.max(bottom, s.y + 1);
  });
  items.forEach(function(item) {
    // Of text the letters count, which end above its box.
    if (item.line || !item.height) return;
    var top = null;
    if (item.kind === 'float' && Math.floor(region / 100) === item.float.p) {
      var isBeside = item.float.scope !== 'parent' && columnAt(item.anchor && item.anchor.g, item.float.x) !== region % 100;
      if (!isBeside) top = item.float.top;
    } else if (item.kind === 'flow' && item.el._place && item.el._place.region === region) top = item.el._place.top;
    // The box of what comes next starts a little above its anchor.
    if (top !== null && top < lower - SNIPPET_PAD_PT * 2) bottom = Math.max(bottom, Math.min(lower, top + item.height));
  });
  return bottom;
}

// Beside the text: in the left margin, or the right one for the last column of
// several, which has text to its left.
function marginSlot(geo, region, y) {
  var isLeft = geo.columns === 1 || region % 100 < geo.columns - 1;
  var runs = textOfPage(TypstWasmBridge.pageDrawing(Math.floor(region / 100))).runs;
  // Clear of bullets and of the signs shown before headings.
  var width = Math.min(150, isLeft ? geo.left - 30 : geo.right - 12);
  var x = isLeft ? geo.left - 26 - width : geo.width - geo.right + 6;
  var isTaken = runs.some(function(r) {
    return r.y > y && r.y - r.size * 0.8 < y + CHIP_HEIGHT && r.x < x + width && r.x + r.width > x;
  });
  if (width >= CHIP_MIN_WIDTH && !isTaken) return { region: region, y: y, x: isLeft ? x + width : x, width: width, kind: isLeft ? 'is-before' : '' };
  return { region: region, y: y, x: isLeft ? Math.max(3, geo.left - 46) : geo.width - geo.right + 4, width: 15, kind: 'is-mini' };
}

// About how wide a chip is with all of its code showing.
function chipWidth(item, raw) {
  var lines = raw.slice(item.start, item.end).split('\n').filter(function(line) { return line.trim(); });
  return lines.join('  ').length * 4.6 + 9 + (lines.length > 1 ? 32 : 0);
}

// Where each chip goes. The space Typst left above the text that follows the
// code is used if a line fits in it, so nothing has to move; at the start of a
// document that is the top margin. Several share a line when there is not one
// for each. Without any room they go next to that text.
function findSlots(items, raw, placed) {
  var groups = [];
  var above = null;
  items.forEach(function(item, i) {
    if (item.kind === 'flow' && item.el._place) {
      var tail = item.tails[item.tails.length - 1];
      above = tail ? regionKey(tail.p, tail.col) : item.el._place.region;
    }
    if (hasLabel(item)) {
      var at = item.node.type === 'pagebreak' ? null : item.anchor || anchorAfter(items, i, raw, true);
      var heading = at && !item.anchor && items.find(function(other) { return other.anchor === at && other.node.type === 'heading'; });
      var headingStyle = heading && TypstWasmBridge.styleAt(heading.start, raw, 'heading');
      var table = at && items.find(function(other) { return other.anchor === at && other.node.type === 'table-block'; });
      var region = at ? regionKey(at.p, columnAt(at.g, at.x)) : above === null ? regionKey(placed.first, 0) : above;
      // Headings are known by their baseline, not by the top of their letters.
      var lower = at ? at.y - (headingStyle ? headingStyle.cap : table ? table.inset || 0 : 0) : null;
      var last = groups[groups.length - 1];
      if (last && last.region === region && last.lower === lower) last.items.push(item);
      else groups.push({ region: region, lower: lower, geo: at ? pageGeometry(at.g) : item.geo, items: [item] });
    }
    if (item.breakTo) above = regionKey(item.breakTo, 0);
  });
  var used = {};
  groups.forEach(function(group) {
    var geo = group.geo;
    var count = group.items.length;
    var left = columnLeftPt(geo, group.region % 100);
    var width = columnWidthPt(geo);
    var isAtEnd = group.lower === null;
    // Below the last text there is the bottom margin as well.
    var end = isAtEnd ? geo.height - geo.bottom + Math.min(20, geo.bottom / 2) : group.lower;
    var upper = inkAbove(items, group.region, left, left + width, end);
    // The first line of a page with nothing on it is for typing.
    if (isAtEnd && upper < geo.top) upper = geo.top + 15;
    var room = end - upper;
    var rows = Math.min(count, room >= CHIP_PITCH ? Math.floor(room / CHIP_PITCH) : room >= CHIP_HEIGHT - 1.5 ? 1 : 0);
    var perRow = rows ? Math.ceil(count / rows) : 0;
    var most = perRow ? (width - (perRow - 1) * CHIP_GAP) / perRow : 0;
    if (rows && most >= CHIP_MIN_WIDTH) {
      var height = Math.ceil(count / perRow) * CHIP_PITCH - 2;
      var y = isAtEnd ? Math.min(upper + 3, end - height) : end - height - Math.max(0, Math.min(8, (room - height) / 2));
      var x = left;
      group.items.forEach(function(item, n) {
        if (n % perRow === 0) x = left;
        var top = y + Math.floor(n / perRow) * CHIP_PITCH;
        item.slot = { region: group.region, y: top, x: x, width: most, kind: 'is-inline', room: upper > 6 ? Math.max(0, top - upper) : Infinity };
        x += Math.min(most, chipWidth(item, raw)) + CHIP_GAP;
      });
      return;
    }
    var beside = end - 2;
    if (used[group.region] !== undefined) beside = Math.max(beside, used[group.region]);
    group.items.forEach(function(item, n) { item.slot = marginSlot(geo, group.region, beside + n * CHIP_PITCH); });
    used[group.region] = beside + count * CHIP_PITCH;
  });
}

// Before the lines are set: which column a block is in decides its width.
export function preparePlaced(editor) {
  var placed = editor._placed;
  var raw = editor.rawSource;
  var items = readItems(editor);
  hideRunOns(items, raw);
  var isFresh = TypstWasmBridge._probeSource === raw;
  items.forEach(function(item) {
    var el = item.el;
    var chip = item.kind === 'chip';
    item.raw = raw;
    el._isAside = chip || item.kind === 'float';
    setClass(el, 'is-chip', chip);
    setClass(el, 'is-label', chip && !item.icon);
    setClass(el, 'is-open', chip && item.caret);
    // Its file has a tag of its own.
    setClass(el, 'is-tagged', chip && item.node.includePath && !item.caret);
    setClass(el, 'is-hole', item.hidden);
    setClass(el, 'has-caret', item.caret);
    if (chip && el.getAttribute('data-chip') !== item.icon) el.setAttribute('data-chip', item.icon);
    if (chip) labelChip(item, raw);
    item.anchor = anchorIn(item.start, item.end, raw);
    if (el._wantLines && el._wantLines.squeezed && el._wantLines.key !== el._relKey) el._styleKey = el._wantLines = null;
    var geo = item.anchor ? pageGeometry(item.anchor.g) : placed.geo;
    item.geo = geo;
    if (isFresh && item.kind === 'flow') el._across = Boolean(item.anchor) && isAcross(item);
    item.across = Boolean(el._across);
    var wide = chip || item.across || (item.float && item.float.scope === 'parent');
    var width = (wide ? geo.textWidth : columnWidthPt(geo)) * K;
    if (Math.abs((el._colW || 0) - width) > 0.01) {
      el._colW = width;
      el.style.width = width.toFixed(3) + 'px';
      touchBlock(el);
    }
    if (item.node.type === 'table-block') setRowHeights(item, isFresh ? raw : null);
    // Numbers and bullets take the room Typst gives them.
    if (item.line && item.node.type !== 'paragraph' && item.anchor) {
      var indent = item.anchor.x - columnLeftPt(geo, columnAt(item.anchor.g, item.anchor.x));
      item.indent = Math.max(0, indent).toFixed(2) + 'pt';
      if (el.style.getPropertyValue('--placed-indent') !== item.indent) {
        el.style.setProperty('--placed-indent', item.indent);
        el._justKey = null;
        touchBlock(el);
      }
      if (isFresh) setMarker(item, raw);
      else keepMarker(item);
    }
  });
  readShownLines(items, raw);
  editor._placedItems = items;
}

// Paragraphs that go on in another column are cut there.
function splitParagraphs(editor, items) {
  var raw = editor.rawSource;
  var breaks = TypstWasmBridge.columnBreaks.map(function(br) {
    return { o: TypstWasmBridge.fromProbe(br.o, raw), next: TypstWasmBridge.fromProbe(br.next, raw), p: br.p, col: br.col, y: br.y };
  });
  items.forEach(function(item) {
    if (!item.line) return;
    var el = item.el;
    var mine = breaks.filter(function(br) { return br.o > item.start && br.o < item.end; });
    var key = mine.length ? el._layoutStamp + '|' + mine.map(function(br) { return br.o - item.start; }).join(',') : '';
    if ((el._split ? el._split.key : '') !== key || (el._split && !el.contains(el._split.tails[0] && el._split.tails[0].el))) {
      clearBreaksIn(el);
      el._split = null;
      if (key) {
        var tails = [];
        // Last first, so each cut leaves the lines before it alone.
        for (var i = mine.length - 1; i >= 0; i--) {
          var tail = splitIntoTail(item.line, mine[i].o, mine[i].next);
          if (tail) tails.unshift({ el: tail, at: i });
        }
        el._split = tails.length ? { key: key, tails: tails } : { key: key, tails: [] };
      }
    }
    // One that is not shown takes no room anywhere.
    if (el._split && !item.hidden) item.tails = el._split.tails.map(function(t) { return Object.assign({ tail: t.el }, mine[t.at]); });
    var want = el._wantLines;
    if (want && want.tailLead && want.key === el._relKey && item.tails.length) item.tails[item.tails.length - 1].tail.style.lineHeight = want.tailLead;
  });
}

function topOf(item) {
  // A table is known by where the text of its first cell is.
  if (item.node.type === 'table-block') return { shift: -(item.inset || 0), base: 0 };
  // Where the block's box goes so that its text lands where Typst has it.
  var style = item.line && TypstWasmBridge.styleAt(item.start, item.raw, item.node.type === 'heading' ? 'heading' : 'text');
  if (!style) return { shift: -SNIPPET_PAD_PT, base: 0 };
  var base = baselineIn(style, style.cap + style.lead);
  return { shift: item.node.type === 'heading' ? -base : style.cap - base, base: base };
}

// How many lines Typst made of a paragraph shows in how far down the next block
// is. True when some paragraphs should be set again, to have as many.
function matchLineCounts(editor, items) {
  // Until every formula and citation is drawn, heights say nothing.
  if (Object.keys(TypstWasmBridge.pendingSnippets).length) return false;
  var kindOf = function(item) { return item.node.type + (item.node.level || ''); };
  var pairs = [];
  var usual = {};
  var above = null;
  items.forEach(function(item) {
    if (item.kind !== 'flow') return;
    var place = item.el._place;
    if (above && above.line && above.node.type === 'paragraph' && place && place.gap !== null) {
      pairs.push({ item: above, next: item, gap: place.gap });
      (usual[kindOf(item)] || (usual[kindOf(item)] = [])).push(place.gap);
    }
    above = place ? item : null;
  });
  Object.keys(usual).forEach(function(kind) {
    var list = usual[kind].sort(function(a, b) { return a - b; });
    usual[kind] = list[list.length >> 1];
  });
  var changed = false;
  pairs.forEach(function(pair) {
    var el = pair.item.el;
    var style = TypstWasmBridge.styleAt(pair.item.start, pair.item.raw, 'text');
    if (!style || !el._relKey) return;
    if (el._asShown || el._extraLines !== null && el._extraLines !== undefined) return;
    var tried = el._wantLines && el._wantLines.key === el._relKey;
    if (tried && el._wantLines.squeezed) return;
    var pitch = style.cap + style.lead;
    var expected = pair.next.node.type === 'paragraph' ? style.space - style.lead : usual[kindOf(pair.next)];
    var off = (expected - pair.gap) / pitch;
    if (Math.abs(off - Math.round(off)) > 0.25 || !Math.round(off) || Math.abs(off) > 2.5) return;
    var height = pair.item.height + pair.item.tails.reduce(function(sum, t) { return sum + t.height; }, 0);
    var lines = Math.round(height / pitch);
    if (tried) {
      if (off < 0) return; // too few lines
      // There is no way to break it into that many: fit the lines into the room
      // there is, rather than run into what follows. Of a paragraph that is cut
      // by a column, only the last part has something below it.
      var last = pair.item.tails[pair.item.tails.length - 1];
      var shown = Math.round((last || pair.item).height / pitch);
      var room = shown - Math.round(off);
      if (room < 1) return;
      var lead = (pitch * room / shown).toFixed(3) + 'pt';
      el._wantLines.squeezed = true;
      if (last) last.tail.style.lineHeight = el._wantLines.tailLead = lead;
      else el.style.lineHeight = lead;
      touchBlock(el);
    } else el._wantLines = { key: el._relKey, lines: lines - Math.round(off) };
    changed = true;
  });
  return changed;
}

// How much higher a paragraph is than the lines Typst made of it, because
// something in it (a footnote, say) is open for editing.
function openedHeight(items, i, raw) {
  var item = items[i];
  var style = item.line && item.node.type !== 'heading' && TypstWasmBridge.styleAt(item.start, raw, 'text');
  if (!style) return 0;
  var pitch = style.cap + style.lead;
  if (item.el._extraLines) return item.el._extraLines * pitch;
  if (!item.caret || !item.el.querySelector(EDITING)) return 0;
  var shown = linesOf(items, i, raw);
  if (!shown || !shown.lines.length) return 0;
  var height = item.tails.reduce(function(sum, t) { return sum + t.height; }, item.height);
  return Math.max(0, height - shown.lines.length * pitch);
}

// Where Typst has each block, as a distance to the one above it.
export function readPlaces(items) {
  var bottoms = {};
  var tables = {}; // the regions where a table is what comes last
  items.forEach(function(item, i) {
    if (item.kind !== 'flow' || !item.anchor) return;
    var a = item.anchor;
    var region = regionKey(a.p, columnAt(a.g, a.x));
    var top = a.y + topOf(item).shift;
    var gap = bottoms[region] === undefined ? null : top - bottoms[region];
    // Tables are drawn by the browser. One that comes out higher than in Typst,
    // or has a cell open for editing, moves what follows down, not under it.
    if (gap !== null && gap < 0 && tables[region]) {
      var style = TypstWasmBridge.styleAt(item.start, item.raw, 'text');
      gap = style ? style.space : TABLE_GAP_PT;
    }
    item.el._place = { region: region, top: top, gap: gap };
    bottoms[region] = top + (item.height || 0);
    tables[region] = item.node.type === 'table-block';
    var last = region;
    item.tails.forEach(function(t) {
      var to = last = regionKey(t.p, t.col);
      bottoms[to] = t.y - topOf(item).base + t.height;
      tables[to] = false;
    });
    // Lines there are only while something is open push down what follows.
    bottoms[last] -= openedHeight(items, i, item.raw);
  });
}

// False when paragraphs have to be laid out again first.
export function placeBlocks(editor) {
  var W = TypstWasmBridge;
  var placed = editor._placed;
  var items = editor._placedItems;
  var fresh = W._probeSource === editor.rawSource;
  // Pages that were only expected (see below) have been compiled by now.
  if (W.pageSvgs.length) placed.last = W.pageSvgs.length;
  splitParagraphs(editor, items);

  // All reads.
  items.forEach(function(item) {
    item.raw = editor.rawSource;
    if (item.kind === 'chip' || item.hidden) return;
    item.height = item.el.offsetHeight / K;
    if (item.line && item.tails.length) item.height = item.line.offsetHeight / K;
    if (item.lost) item.height = item.el._heldHeight;
    else item.el._heldHeight = item.height;
    var firstCell = item.node.type === 'table-block' && item.el.querySelector('.typ-table td');
    if (firstCell) item.inset = parseFloat(getComputedStyle(firstCell).paddingTop) / K;
    item.tails.forEach(function(t) { t.height = t.tail.offsetHeight / K; });
  });

  if (fresh) readPlaces(items);

  if (fresh && matchLineCounts(editor, items)) return false;
  items.forEach(function(item) { item.slot = null; });
  if (fresh) {
    readBreakPages(editor, items, editor.rawSource);
    findSlots(items, editor.rawSource, placed);
  }

  var bottoms = {};
  var current = items.reduce(function(found, item) { return found === null && item.el._place ? item.el._place.region : found; }, null);
  if (current === null) current = regionKey(placed.first, 0);
  var covers = {};
  var cover = function(region, top, height, all) {
    var page = Math.floor(region / 100);
    for (var col = all ? 0 : region % 100; col <= (all ? placed.geo.columns - 1 : region % 100); col++) {
      var key = regionKey(page, col);
      (covers[key] || (covers[key] = [])).push([top, top + height]);
    }
  };

  // Until Typst has compiled a page break that was just added, what follows it
  // is moved to a new page here: `shift` pages down from where it was, starting
  // at the top for the column that was cut in two (`cut`).
  var shift = 0;
  var cut = null;
  var origin = current;
  var newLast = 0;
  var chipRows = {};
  var regionNow = function(region) {
    return cut && region === cut.from ? cut.to : region + shift * 100;
  };
  var passBreak = function(item, i) {
    var code = item.raw.slice(item.start, item.end);
    var page = Math.floor(current / 100);
    var known = fresh ? item.breakTo : knownBreakPage(editor, item.node);
    var to = known;
    if (!fresh && known !== undefined) to = known + shift;
    if (known === undefined) {
      var isUsed = Object.keys(bottoms).some(function(region) { return Math.floor(region / 100) === page; });
      if (!isUsed && /\bweak\s*:\s*true/.test(code)) return;
      to = pageAfterBreak(page, code);
      var next = items.slice(i + 1).find(function(other) { return other.kind === 'flow' && other.el._place; });
      if (next) {
        var from = next.el._place.region;
        shift = to - Math.floor(from / 100);
        cut = Math.floor(from / 100) === Math.floor(origin / 100) ? { from: from, to: regionKey(to, 0) } : null;
      }
    }
    current = regionKey(to, 0);
    newLast = Math.max(newLast, to);
  };
  // Where the text of an item is when it is the first thing on a page.
  var topOfPage = function(item) {
    var style = item.node.type === 'heading' && W.styleAt(item.start, item.raw, 'heading');
    return item.geo.top + (style ? style.cap : 0) + topOf(item).shift;
  };

  items.forEach(function(item, i) {
    var geo = item.geo;
    if (item.kind === 'float') {
      var f = item.float;
      var wide = f.scope === 'parent';
      var at = regionNow(regionKey(f.p, wide ? 0 : columnAt(item.anchor && item.anchor.g, f.x)));
      item.pos = { region: at, x: columnLeftPt(geo, at % 100), y: f.top - SNIPPET_PAD_PT };
      cover(at, item.pos.y, item.height, wide);
      return;
    }
    var place = item.el._place;
    var region = item.kind === 'flow' && place ? regionNow(place.region) : current;
    var bottom = bottoms[region];
    if (item.kind === 'chip') {
      if (!hasLabel(item)) {
        item.pos = { region: region, x: item.caret ? geo.left : geo.left - 24, y: bottom === undefined ? geo.top : bottom };
        return;
      }
      var slot = item.el._slot;
      var topOfText = function(at) { return bottoms[at] === undefined ? geo.top : bottoms[at]; };
      var isNewBreak = !fresh && item.node.type === 'pagebreak' && knownBreakPage(editor, item.node) === undefined;
      var slotRegion;
      // Open code stays where it is, whatever is typed in it.
      if (item.slot && !(slot && item.caret)) {
        slot = item.el._slot = item.slot;
        slotRegion = slot.region;
        slot.below = slot.y - topOfText(slotRegion);
      } else if (slot && !isNewBreak) {
        slotRegion = regionNow(slot.region);
        if (!item.caret) slot.y = topOfText(slotRegion) + slot.below;
      } else {
        // Under the text above, until the pages show where there is room.
        slotRegion = region;
        chipRows[region] = (chipRows[region] || 0) + 1;
        slot = { region: region, y: topOfText(region) + 3 + (chipRows[region] - 1) * CHIP_PITCH, x: columnLeftPt(geo, region % 100), width: columnWidthPt(geo), kind: 'is-inline' };
        slot.below = slot.y - topOfText(region);
        // The next pages say where it goes, unless it is open by then.
        item.el._slot = fresh || item.caret ? slot : null;
      }
      item.shownSlot = slot;
      // A code editor takes the width of the text; one line of code stays put.
      var isEditor = item.caret && item.el.querySelector(':scope .code-group-box');
      item.pos = { region: slotRegion, x: isEditor ? geo.left : slot.x, y: slot.y };
      if (item.node.type === 'pagebreak') passBreak(item, i);
      return;
    }
    var top;
    if (item.kind === 'blank') top = bottom === undefined ? geo.top : bottom;
    else if (!place) {
      var style = W.styleAt(item.start, item.raw, 'text');
      top = bottom === undefined ? geo.top : bottom + (style ? Math.max(0, style.space - style.lead) : 0);
    } else if (bottom !== undefined && place.gap !== null) top = bottom + place.gap;
    // First on a page it was not first on before.
    else top = region !== place.region && place.gap !== null ? topOfPage(item) : place.top;
    item.pos = { region: region, x: columnLeftPt(geo, region % 100), y: top };
    bottoms[region] = top + (item.height || 0);
    // A little more, for the tails of letters just below.
    if (item.kind === 'flow' && !item.hidden) cover(region, top, item.height + 1.5, item.across);
    current = region;
    if (place) origin = place.region;
    newLast = Math.max(newLast, Math.floor(current / 100));
    item.tails.forEach(function(t) {
      origin = regionKey(t.p, t.col);
      current = regionNow(origin);
      newLast = Math.max(newLast, Math.floor(current / 100));
      t.pos = { region: current, x: columnLeftPt(geo, t.col), y: t.y - topOf(item).base };
      bottoms[current] = t.pos.y + t.height;
      cover(current, t.pos.y, t.height + 1.5, false);
    });
  });

  if (!fresh) placed.last = Math.max(placed.last, newLast);
  if (fresh) coverStrayLines(items, editor.rawSource, cover);

  // All writes.
  var pitch = pitchPx(placed);
  var pageGeo = placed.geo;
  var toPx = function(pos) {
    return {
      x: (pos.x - pageGeo.left) * K,
      y: (pos.y - pageGeo.top) * K + (Math.floor(pos.region / 100) - placed.first) * pitch,
    };
  };
  items.forEach(function(item) {
    var px = toPx(item.pos);
    var el = item.el;
    if (item.shownSlot) {
      ['is-inline', 'is-before', 'is-mini'].forEach(function(name) { setClass(el, name, item.shownSlot.kind === name); });
      var chipWidth = (item.shownSlot.width * K).toFixed(1) + 'px';
      if (el.style.getPropertyValue('--chip-w') !== chipWidth) el.style.setProperty('--chip-w', chipWidth);
    }
    var key = px.x.toFixed(2) + ',' + px.y.toFixed(2);
    if (el._placedAt !== key) {
      el._placedAt = key;
      el.style.left = px.x.toFixed(2) + 'px';
      el.style.top = px.y.toFixed(2) + 'px';
    }
    item.tails.forEach(function(t) {
      var to = toPx(t.pos);
      var tailKey = (to.x - px.x).toFixed(2) + ',' + (to.y - px.y).toFixed(2);
      if (t.tail._placedAt === tailKey) return;
      t.tail._placedAt = tailKey;
      t.tail.style.left = (to.x - px.x).toFixed(2) + 'px';
      t.tail.style.top = (to.y - px.y).toFixed(2) + 'px';
      touchBlock(el);
    });
  });
  var pages = placed.last - placed.first + 1;
  editor.contentEl.style.height = (pages * pitch - PAGE_GAP - (pageGeo.top + pageGeo.bottom) * K).toFixed(2) + 'px';
  placePageGaps(editor, pages, pitch);
  if (fresh || !editor._pagesFor) {
    placePages(editor, pages, pitch, covers);
    placeAreas(editor, items);
    placeField(editor);
  }
  return true;
}

// Code opens over the page, where there is room: in blank space above, under what it draws, above it,
// or else moved up as far as it takes to be in view.
export function fitOpenCode(editor) {
  var cm = editor._activeInlineCm;
  var host = cm && cm.hostEl;
  var block = host && host.closest('.wysiwyg-block');
  var box = block && (block.classList.contains('is-chip') ? block : host.closest('.code-group-box'));
  var fitted = editor._fittedCode;
  if (fitted && (fitted.host !== host || fitted.box !== box)) {
    fitted.box.style.translate = fitted.host.style.maxHeight = '';
    fitted = editor._fittedCode = null;
  }
  if (!box || fitted) return;
  var view = editor.visibleRect();
  var rect = box.getBoundingClientRect();
  if (rect.top > view.bottom || rect.bottom < view.top) return;
  editor._fittedCode = { host: host, box: box };
  var scale = editor.cursorEngine.scale || 1;
  var up = 0;
  if (rect.bottom > view.bottom - 12) {
    var drawing = box === block ? rect : block.getBoundingClientRect();
    var above = drawing.top - view.top - 12;
    var below = view.bottom - rect.top - 12;
    if (box !== block && Math.max(above, below) > 170) {
      var room = Math.max(above, below);
      if (rect.height > room) {
        host.style.maxHeight = ((room - (rect.height - host.offsetHeight * scale)) / scale).toFixed(0) + 'px';
        rect = box.getBoundingClientRect();
      }
      if (above > below) up = rect.bottom - drawing.top + 6 * scale;
    } else up = Math.min(rect.bottom - view.bottom + 16, rect.top - view.top - 16);
  }
  // At the start of a document, say, there is nothing above it to cover.
  var slot = box === block && block._slot;
  if (slot && slot.room) up = Math.max(up, Math.min(rect.height - CHIP_HEIGHT * K * scale, slot.room * K * scale, rect.top - view.top - 6));
  if (up > 0) box.style.translate = '0 ' + (-up / scale).toFixed(1) + 'px';
}

function placePageGaps(editor, pages, pitch) {
  var placed = editor._placed;
  var key = [placed.first, pages, pitch].join('|');
  var gaps = editor._pageGaps;
  if (gaps && gaps.key === key && gaps.els.every(function(el) { return el.parentNode === editor.contentEl; })) return;
  if (gaps) gaps.els.forEach(function(el) { el.remove(); });
  Array.prototype.slice.call(editor.contentEl.children).forEach(function(el) {
    if (el._blockStart === undefined) el.remove();
  });
  gaps = { key: key, els: [] };
  for (var i = 1; i < pages; i++) {
    var gap = document.createElement('div');
    gap.className = 'auto-page-break-divider';
    gap._pageGap = true;
    gap.setAttribute('data-auto-page', String(placed.first + i));
    gap.innerHTML = '<span>Page ' + (placed.first + i) + '</span>';
    gap.style.top = (i * pitch - PAGE_GAP - placed.geo.top * K).toFixed(2) + 'px';
    editor.contentEl.appendChild(gap);
    gaps.els.push(gap);
  }
  editor._pageGaps = gaps;
}

// The parts of a page that are not from this file, as an SVG path.
function uncovered(placed, page, covers) {
  var geo = placed.geo;
  var path = '';
  var rect = function(x, y, w, h) {
    if (w > 0 && h > 0) path += 'M' + [x * K, y * K].map(function(n) { return n.toFixed(1); }).join(' ') + 'h' + (w * K).toFixed(1) + 'v' + (h * K).toFixed(1) + 'h' + (-w * K).toFixed(1) + 'z';
  };
  rect(0, 0, geo.width, geo.top - 6);
  rect(0, geo.height - geo.bottom + 6, geo.width, geo.bottom - 6);
  var cols = geo.columns;
  var gutter = cols > 1 ? geo.gutter : 0;
  for (var col = 0; col < cols; col++) {
    var left = col === 0 ? 0 : columnLeftPt(geo, col) - gutter / 2;
    var right = col === cols - 1 ? geo.width : columnLeftPt(geo, col) + columnWidthPt(geo) + gutter / 2;
    var spans = (covers[regionKey(page, col)] || []).slice().sort(function(a, b) { return a[0] - b[0]; });
    var y = geo.top - 6;
    var end = geo.height - geo.bottom + 6;
    spans.forEach(function(span) {
      // Smaller gaps are the space between two blocks.
      if (span[0] - y > 11) rect(left, y, right - left, span[0] - y - 1);
      y = Math.max(y, span[1]);
    });
    // Boxes and descenders of the last line reach below it.
    if (end - y > 11) rect(left, y + 4, right - left, end - y - 4);
  }
  return path;
}

function placePages(editor, pages, pitch, covers) {
  var placed = editor._placed;
  var layer = editor._pagesEl;
  if (!layer) {
    layer = editor._pagesEl = document.createElement('div');
    layer.className = 'placed-pages';
    editor.contentEl.before(layer);
    editor._pagesSeen = new IntersectionObserver(function(entries) {
      entries.forEach(function(entry) { entry.target._near = entry.isIntersecting; drawPage(entry.target); });
    }, { root: editor.workspaceEl, rootMargin: '900px 0px' });
  }
  while (layer.children.length > pages) {
    editor._pagesSeen.unobserve(layer.lastElementChild);
    layer.lastElementChild.remove();
  }
  for (var i = 0; i < pages; i++) {
    var el = layer.children[i];
    var number = placed.first + i;
    if (!el) {
      el = document.createElement('div');
      el.className = 'placed-page';
      layer.appendChild(el);
      editor._pagesSeen.observe(el);
    }
    var top = (i * pitch).toFixed(2) + 'px';
    if (el.style.top !== top) el.style.top = top;
    var clip = 'path("' + (uncovered(placed, number, covers) || 'M0 0') + '")';
    if (el._clip !== clip) { el._clip = clip; el.style.clipPath = clip; }
    el._svg = TypstWasmBridge.pageSvgs[number - 1] || '';
    drawPage(el);
  }
  editor._pagesFor = true;
}

function drawPage(el) {
  if (!el._near) { if (el._drawn) { el.replaceChildren(); el._drawn = null; } return; }
  if (el._drawn === el._svg) return;
  el._drawn = el._svg;
  var tmp = document.createElement('div');
  tmp.innerHTML = themeSvgColors(el._svg);
  el.replaceChildren(lightSvg(tmp.firstElementChild || tmp));
}

// The page at a point of the window, and where on it in points.
export function pagePointAt(editor, clientX, clientY) {
  var placed = editor._placed;
  var at = editor.cursorEngine.clientToModel(clientX, clientY);
  var page = Math.max(0, Math.min(placed.last - placed.first, Math.floor((at.y + PAGE_GAP / 2) / placed.pitch)));
  return { page: page + placed.first, x: at.x / K, y: (at.y - page * placed.pitch) / K };
}

// The included file whose text was clicked, with where on its pages.
export function includeAtPoint(editor, clientX, clientY) {
  var placed = editor._placed;
  if (!placed) return null;
  var at = editor.cursorEngine.clientToModel(clientX, clientY);
  var region = regionAt(placed, at.x, at.y);
  var page = Math.floor(region.key / 100) + placed.first;
  var key = regionKey(page, region.key % 100);
  var y = (at.y - (page - placed.first) * pitchPx(placed)) / K;
  var found = null;
  editor._placedItems.forEach(function(item) {
    var a = item.anchor;
    if (!a) return;
    var start = regionKey(a.p, columnAt(a.g, a.x));
    if (start < key || (start === key && a.y <= y + 8)) found = item;
  });
  if (!found || !found.node.includePath) return null;
  return { path: found.node.includePath, page: page, x: at.x, y: y * K, clientY: clientY };
}

// The page at a height of the window, counting from zero.
export function placedPageAt(editor, clientY) {
  var placed = editor._placed;
  var region = regionAt(placed, 0, editor.cursorEngine.clientToModel(0, clientY).y);
  return Math.floor(region.key / 100) + placed.first - 1;
}

// Leaves a picture of the pages in view while the file opened from them is
// being laid out; it opens at the same place.
export function holdView(editor) {
  var scroller = editor.workspaceEl;
  var rect = scroller.getBoundingClientRect();
  var picture = scroller.cloneNode(true);
  picture.classList.add('view-picture');
  picture.inert = true;
  Object.assign(picture.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
  scroller.after(picture);
  picture.scrollTop = scroller.scrollTop;
  picture.scrollLeft = scroller.scrollLeft;
  // Scrolling moves the picture meanwhile.
  var onWheel = function(e) {
    if (!scroller.contains(e.target) || e.ctrlKey) return;
    e.preventDefault();
    picture.scrollTop += e.deltaY;
    picture.scrollLeft += e.deltaX;
  };
  window.addEventListener('wheel', onWheel, { capture: true, passive: false });
  var timer = setTimeout(function() { editor._dropView(); }, 15000);
  editor._viewPicture = picture;
  editor._dropView = function() {
    clearTimeout(timer);
    window.removeEventListener('wheel', onWheel, { capture: true });
    picture.remove();
    editor._dropView = editor._viewPicture = null;
    editor.scheduleRulerUpdate();
  };
}

// The part of the source whose blocks are in view.
function sourceInView(editor) {
  var view = editor.workspaceEl.getBoundingClientRect();
  var range = { start: Infinity, end: -1 };
  editor._placedItems.forEach(function(item) {
    var parts = [item.el].concat(item.el._split ? item.el._split.tails.map(function(tail) { return tail.el; }) : []);
    var isSeen = parts.some(function(el) {
      var rect = el.getBoundingClientRect();
      return rect.bottom > view.top && rect.top < view.bottom;
    });
    if (!isSeen) return;
    range.start = Math.min(range.start, item.start);
    range.end = Math.max(range.end, item.end);
  });
  return range;
}

// Once a file that was just opened has its pages: brings the caret into view,
// or, when it was opened from the page at `at`, leaves everything where it was
// and puts the caret (or a field) there.
export function landWhenPlaced(editor, at) {
  var scroller = editor.workspaceEl;
  var head = editor.cursors[0] && editor.cursors[0].head;
  var top = scroller.scrollTop;
  var file = TypstVFS.activeFile;
  TypstWasmBridge.snippetsFirst = null;
  editor._land = function() {
    var picture = editor._viewPicture;
    if (picture && editor._placed) {
      scroller.scrollTop = picture.scrollTop;
      scroller.scrollLeft = picture.scrollLeft;
      // Text moves when the formulas and citations in it are drawn.
      TypstWasmBridge.snippetsFirst = sourceInView(editor);
      if (TypstWasmBridge.awaitsSnippets()) return;
    }
    TypstWasmBridge.snippetsFirst = null;
    editor._land = null;
    if (picture) requestAnimationFrame(function() { requestAnimationFrame(function() { if (editor._viewPicture === picture) editor._dropView(); }); });
    if (TypstVFS.activeFile !== file || !editor._placed || !editor.cursors[0]) return;
    if (!at) {
      if (editor.cursors[0].head === head && Math.abs(scroller.scrollTop - top) <= 2) editor.scrollCursorIntoView();
      return;
    }
    if (editor.cursors[0].head !== head) return; // typed meanwhile
    if (at.run) { setTimeout(function() { editor.editShownText(at.offset, at.run, at.page, at.point); }, 0); return; }
    if (at.y === undefined) return;
    var y = (at.page - editor._placed.first) * pitchPx(editor._placed) + at.y;
    var point = editor.cursorEngine.modelToClient(at.x, y);
    var offset = editor.cursorEngine.visualToSourcePosition(point.x, point.y);
    editor.cursors = [{ anchor: offset, head: offset, preferredX: null }];
    editor.cursorEngine.renderCarets(editor.cursors);
  };
}

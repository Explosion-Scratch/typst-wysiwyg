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
import { clearBreaksIn, splitIntoTail, touchBlock } from './paragraph-layout.js';
import { lettersOf, linesBetween, markerBefore, textOfPage } from './page-text.js';
import { lightSvg } from './svg-light.js';
import { themeSvgColors } from './theme.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';

var K = 96 / 72; // points to CSS pixels
var PAGE_GAP = 24;
// Snippets are drawn with this much room above and below them.
var SNIPPET_PAD_PT = 2;
var CHIP_TYPES = { 'code-group': '⟨/⟩', 'directive': '#', 'comment-line': '//', 'pagebreak': '⤓', 'vspace': '↕' };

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
    el._split = el._place = el._colW = el._placedAt = null;
    el.classList.remove('is-chip', 'is-label', 'is-open', 'is-hole', 'has-caret');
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
    if (line && line.classList.contains('empty-vline')) item.kind = 'blank';
    else if (CHIP_TYPES[node.type]) { item.kind = 'chip'; item.icon = CHIP_TYPES[node.type]; }
    else if (node.type === 'paragraph' && /^\s*<[^<>\s]+>\s*$/.test(text)) { item.kind = 'chip'; item.icon = ''; }
    else if (isPlacedHole(editor, node)) { item.kind = 'chip'; item.icon = node.includePath ? '↳' : '#'; }
    else if (node.type === 'typst-wasm-block' && !drawn) { item.kind = 'chip'; item.icon = '#'; }
    else if (node.type === 'block-math' && !drawn) item.hidden = !item.caret;
    else if (float && float.placement !== 'none') { item.kind = 'float'; item.float = float; }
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
function anchorAfter(items, i, raw) {
  for (var n = i + 1; n < items.length; n++) {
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
  items.forEach(function(item, i) {
    var el = item.el;
    if (!item.line || item.node.type === 'heading' || item.hidden) return;
    var known = el._shownLines;
    var width = el._colW || 0;
    if (known && known.key === el._relKey && known.width === width) return;
    if (item.caret && known) return;
    var shown = linesOf(items, i, raw);
    if (!shown) return;
    el._shownLines = shown.lines.length ? { key: el._relKey, width: width, lines: shown.lines, at: shown.at } : null;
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
    }
  });
  if (isFresh) readShownLines(items, raw);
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
    if (el._asShown) return;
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

// False when paragraphs have to be laid out again first.
export function placeBlocks(editor) {
  var W = TypstWasmBridge;
  var placed = editor._placed;
  var items = editor._placedItems;
  var fresh = W._probeSource === editor.rawSource;
  splitParagraphs(editor, items);

  // All reads.
  items.forEach(function(item) {
    item.raw = editor.rawSource;
    if (item.kind === 'chip' || item.hidden) return;
    item.height = item.el.offsetHeight / K;
    if (item.line && item.tails.length) item.height = item.line.offsetHeight / K;
    item.tails.forEach(function(t) { t.height = t.tail.offsetHeight / K; });
  });

  // Where Typst has each block, as a distance to the one above it.
  if (fresh) {
    var probedBottom = {};
    items.forEach(function(item) {
      if (item.kind !== 'flow' || !item.anchor) return;
      var a = item.anchor;
      var region = regionKey(a.p, columnAt(a.g, a.x));
      var top = a.y + topOf(item).shift;
      item.el._place = {
        region: region, top: top,
        gap: probedBottom[region] === undefined ? null : top - probedBottom[region],
      };
      probedBottom[region] = top + (item.height || 0);
      item.tails.forEach(function(t) {
        var to = regionKey(t.p, t.col);
        probedBottom[to] = t.y - topOf(item).base + t.height;
      });
    });
  }

  if (fresh && matchLineCounts(editor, items)) return false;

  var bottoms = {};
  var current = items.reduce(function(found, item) { return found === null && item.el._place ? item.el._place.region : found; }, null);
  if (current === null) current = regionKey(placed.first, 0);
  var chips = {};
  var covers = {};
  var cover = function(region, top, height, all) {
    var page = Math.floor(region / 100);
    for (var col = all ? 0 : region % 100; col <= (all ? placed.geo.columns - 1 : region % 100); col++) {
      var key = regionKey(page, col);
      (covers[key] || (covers[key] = [])).push([top, top + height]);
    }
  };

  items.forEach(function(item) {
    var geo = item.geo;
    if (item.kind === 'float') {
      var f = item.float;
      var wide = f.scope === 'parent';
      var at = regionKey(f.p, wide ? 0 : columnAt(item.anchor && item.anchor.g, f.x));
      item.pos = { region: at, x: columnLeftPt(geo, at % 100), y: f.top - SNIPPET_PAD_PT };
      cover(at, item.pos.y, item.height, wide);
      return;
    }
    var place = item.el._place;
    var region = item.kind === 'flow' && place ? place.region : current;
    var bottom = bottoms[region];
    if (item.kind === 'chip') {
      // One that prints something shows where that is.
      if (item.anchor && fresh) { region = regionKey(item.anchor.p, columnAt(item.anchor.g, item.anchor.x)); bottom = item.anchor.y; }
      var y = bottom === undefined ? geo.top : bottom;
      var isLast = region % 100 === geo.columns - 1 && geo.columns > 1;
      // One under the other when several belong to the same place.
      var used = chips[region] === undefined ? -Infinity : chips[region];
      if (item.icon) { y = Math.max(y, used + 13); chips[region] = y; }
      item.pos = item.caret
        ? { region: region, x: geo.left, y: y }
        : { region: region, x: isLast ? geo.width - geo.right + 4 : geo.left - 24, y: y };
      return;
    }
    var top;
    if (item.kind === 'blank') top = bottom === undefined ? geo.top : bottom;
    else if (!place) {
      var style = W.styleAt(item.start, item.raw, 'text');
      top = bottom === undefined ? geo.top : bottom + (style ? Math.max(0, style.space - style.lead) : 0);
    } else top = bottom === undefined || place.gap === null ? place.top : bottom + place.gap;
    item.pos = { region: region, x: columnLeftPt(geo, region % 100), y: top };
    bottoms[region] = top + (item.height || 0);
    // A little more, for the tails of letters just below.
    if (item.kind === 'flow' && !item.hidden) cover(region, top, item.height + 1.5, item.across);
    current = region;
    item.tails.forEach(function(t) {
      current = regionKey(t.p, t.col);
      t.pos = { region: current, x: columnLeftPt(geo, t.col), y: t.y - topOf(item).base };
      bottoms[current] = t.pos.y + t.height;
      cover(current, t.pos.y, t.height + 1.5, false);
    });
  });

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

// Code opens over the page, where there is room: under what it draws, above it,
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

// Shows which parts of the pages come from which file. The document's main
// file marks every file it includes; a file that is part of a larger document
// marks itself and fades the rest.

import { columnAt, columnLeftPt, columnWidthPt, regionKey } from './page-geometry.js';
import { TypstVFS } from './vfs.js';
import { textOfPage } from './page-text.js';
import { TypstWasmBridge } from './wasm-bridge.js';

var K = 96 / 72;

// Where a column's text starts below something as wide as the page, such as a
// title: at the first line that begins at the column's left edge.
function columnTop(geo, page, col) {
  var svg = TypstWasmBridge.pageDrawing(page);
  var left = columnLeftPt(geo, col);
  var tops = !svg ? [] : textOfPage(svg).runs.filter(function(run) {
    return Math.abs(run.x - left) < 1.5 && run.y > geo.top && run.y < geo.height - geo.bottom;
  }).map(function(run) { return run.y - run.size; });
  return tops.length ? Math.max(geo.top, Math.min.apply(null, tops)) : geo.top;
}

function columnsBetween(geo, from, to) {
  var out = [];
  for (var page = Math.floor(from.key / 100); page <= Math.floor(to.key / 100); page++) {
    for (var col = 0; col < geo.columns; col++) {
      var key = regionKey(page, col);
      if (key < from.key || key > to.key) continue;
      var top = key === from.key ? from.y
        : page === Math.floor(from.key / 100) && from.y > geo.top + 20 ? columnTop(geo, page, col) : geo.top;
      var bottom = key === to.key ? to.y : geo.height - geo.bottom;
      if (bottom - top > 4) out.push({ page: page, col: col, top: top, bottom: bottom });
    }
  }
  return out;
}

export function placeAreas(editor, items) {
  var placed = editor._placed;
  var geo = placed.geo;
  var W = TypstWasmBridge;
  var last = regionKey(W.pageSvgs.length, geo.columns - 1);
  var docEnd = W.fileEnd
    ? { key: regionKey(W.fileEnd.p, columnAt(W.svgAnchorPoints[0].g, W.fileEnd.x)), y: W.fileEnd.y }
    : { key: last, y: geo.height - geo.bottom };
  var startOf = function(item) {
    var a = item.anchor;
    var flow = item.kind === 'flow' && item.el._place;
    return { key: regionKey(a.p, columnAt(a.g, a.x)), y: flow ? item.el._place.top : a.y - 2 };
  };
  var areas = [];
  var anchored = items.filter(function(item) { return item.anchor && item.kind !== 'float'; });
  if (placed.isPart) {
    if (anchored.length) {
      var start = startOf(anchored[0]);
      areas.push({ file: TypstVFS.activeFile, own: true, wide: anchored[0].across, from: start, to: docEnd });
    }
  } else {
    anchored.forEach(function(item, i) {
      if (!item.node.includePath) return;
      var next = anchored[i + 1];
      var entry = TypstVFS.getFile(item.node.includePath, TypstVFS.activeFile, false);
      areas.push({ file: entry ? entry.name : item.node.includePath, from: startOf(item), to: next ? startOf(next) : docEnd });
    });
  }

  var layer = editor._areasEl;
  if (!layer) {
    layer = editor._areasEl = document.createElement('div');
    layer.className = 'file-areas';
    editor.contentEl.before(layer);
  }
  var html = '';
  var topOf = function(page) { return (page - placed.first) * placed.pitch; };
  areas.forEach(function(area) {
    var spans = columnsBetween(geo, area.from, area.to);
    if (area.own) html += veil(spans, area.wide);
    spans.forEach(function(span, i) {
      // On the outer side of the page, where there is nothing else.
      var right = geo.columns > 1 && span.col === geo.columns - 1;
      var x = right ? geo.width - geo.right + 5 : columnLeftPt(geo, span.col) - 8;
      html += '<div class="file-area' + (area.own ? ' is-own' : '') + (right ? ' is-right' : '') + '" data-area-file="' + escapeAttr(area.file) + '" style="left:' +
        (x * K).toFixed(1) + 'px;top:' + (topOf(span.page) + span.top * K).toFixed(1) + 'px;height:' + ((span.bottom - span.top) * K).toFixed(1) + 'px">' +
        (i === 0 || span.col === 0 ? '<button type="button" tabindex="-1" title="' + (area.own ? 'You are editing ' : 'Edit ') + escapeAttr(area.file) + '">' + escapeAttr(area.file.split('/').pop()) + '</button>' : '') +
        '</div>';
    });
  });
  if (layer._html !== html) { layer._html = html; layer.innerHTML = html; }

  function veil(spans, wide) {
    var out = '';
    var rect = function(page, x, y, w, h) {
      if (h > 6) out += '<i class="file-veil" style="left:' + (x * K).toFixed(1) + 'px;top:' + (topOf(page) + y * K).toFixed(1) + 'px;width:' + (w * K).toFixed(1) + 'px;height:' + (h * K).toFixed(1) + 'px"></i>';
    };
    for (var page = placed.first; page <= placed.last; page++) {
      var here = spans.filter(function(s) { return s.page === page; });
      if (!here.length) { rect(page, 0, 0, geo.width, geo.height); continue; }
      for (var col = 0; col < geo.columns; col++) {
        var x = col ? columnLeftPt(geo, col) - geo.gutter / 2 : 0;
        var end = col === geo.columns - 1 ? geo.width : columnLeftPt(geo, col) + columnWidthPt(geo) + geo.gutter / 2;
        var span = here.find(function(s) { return wide || s.col === col; });
        if (!span) { rect(page, x, 0, end - x, geo.height); continue; }
        if (span.top > geo.top + 4) rect(page, x, 0, end - x, span.top - 3);
        if (span.bottom < geo.height - geo.bottom - 4) rect(page, x, span.bottom + 3, end - x, geo.height - span.bottom - 3);
      }
    }
    return out;
  }
}

function escapeAttr(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

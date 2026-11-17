// *************************************************************************/
// Extracted from new.html lines 4186-4623.

import { EditorConfig } from './config.js';

/*************************************************************************
 * 8. BIDIRECTIONAL CURSOR ENGINE (Scale-Aware & Exact Inside-Chip Hit Test)
 *************************************************************************/
function TypstBidirectionalCursor(pageEl, contentEl, selectionLayerEl, caretLayerEl) {
  this.pageEl = pageEl;
  this.contentEl = contentEl;
  this.selectionLayerEl = selectionLayerEl;
  this.caretLayerEl = caretLayerEl;
  this.segments = [];
  this.visualLines = [];
  this.scale = 1;
  this._sharedRange = document.createRange();
}

TypstBidirectionalCursor.prototype.rebuildIndex = function() {
  this.segments = [];
  var self = this;

  function walk(el) {
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) {
        if (c.hasAttribute('data-seg-start')) {
          var s = parseInt(c.getAttribute('data-seg-start'), 10);
          var e = parseInt(c.getAttribute('data-seg-end'), 10);
          var kind = c.getAttribute('data-seg-kind') || 'run';
          var textNode = c.firstChild && c.firstChild.nodeType === 3 ? c.firstChild : null;
          self.segments.push({
            start: s,
            end: e,
            el: c,
            textNode: textNode,
            kind: kind
          });
        } else {
          var tag = c.tagName ? c.tagName.toLowerCase() : '';
          if (
            tag === 'svg' ||
            (c.classList && (
              c.classList.contains('typ-wasm-live-preview') ||
              c.classList.contains('typ-wasm-block-render') ||
              c.classList.contains('math-live-tooltip') ||
              c.classList.contains('typ-image-container')
            ))
          ) {
            continue;
          }
          walk(c);
        }
      }
    }
  }

  walk(this.contentEl);
  this.segments.sort(function(a, b) {
    return a.start !== b.start ? a.start - b.start : a.end - b.end;
  });

  this.buildVisualLines();
};

TypstBidirectionalCursor.prototype.buildVisualLines = function() {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var vlineEls = this.contentEl.querySelectorAll('.vline');
  var lines = [];
  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * scale;

  for (var i = 0; i < vlineEls.length; i++) {
    var vl = vlineEls[i];
    if (vl.querySelector('.vline')) continue;
    var r = vl.getBoundingClientRect();
    var s = parseInt(vl.getAttribute('data-line-start'), 10);
    var e = parseInt(vl.getAttribute('data-line-end'), 10);
    if (isNaN(s) || isNaN(e) || r.height <= 0) continue;

    var subRows = [];
    var segEls = vl.querySelectorAll('[data-seg-start]');
    for (var j = 0; j < segEls.length; j++) {
      var cRects = segEls[j].getClientRects();
      for (var k = 0; k < cRects.length; k++) {
        var cr = cRects[k];
        if (cr.height <= 0) continue;
        var cMid = (cr.top + cr.bottom) / 2;
        var matchedRow = null;
        for (var m = 0; m < subRows.length; m++) {
          if (Math.abs(subRows[m].clientMidY - cMid) <= rowTol) {
            matchedRow = subRows[m];
            break;
          }
        }
        if (matchedRow) {
          matchedRow.clientTop = Math.min(matchedRow.clientTop, cr.top);
          matchedRow.clientBottom = Math.max(matchedRow.clientBottom, cr.bottom);
          matchedRow.clientLeft = Math.min(matchedRow.clientLeft, cr.left);
          matchedRow.clientRight = Math.max(matchedRow.clientRight, cr.right);
          matchedRow.clientMidY = (matchedRow.clientTop + matchedRow.clientBottom) / 2;
        } else {
          subRows.push({
            clientTop: cr.top,
            clientBottom: cr.bottom,
            clientLeft: cr.left,
            clientRight: cr.right,
            clientMidY: cMid
          });
        }
      }
    }

    if (subRows.length <= 1) {
      lines.push({
        el: vl,
        top: (r.top - pageRect.top) / scale,
        bottom: (r.bottom - pageRect.top) / scale,
        midY: ((r.top + r.bottom) / 2 - pageRect.top) / scale,
        clientTop: r.top,
        clientBottom: r.bottom,
        clientLeft: r.left,
        clientRight: r.right,
        clientMidY: (r.top + r.bottom) / 2,
        start: s,
        end: e
      });
    } else {
      subRows.sort(function(a, b) { return a.clientTop - b.clientTop; });
      for (var sr = 0; sr < subRows.length; sr++) {
        var row = subRows[sr];
        lines.push({
          el: vl,
          top: (row.clientTop - pageRect.top) / scale,
          bottom: (row.clientBottom - pageRect.top) / scale,
          midY: (row.clientMidY - pageRect.top) / scale,
          clientTop: row.clientTop,
          clientBottom: row.clientBottom,
          clientLeft: row.clientLeft,
          clientRight: row.clientRight,
          clientMidY: row.clientMidY,
          start: s,
          end: e
        });
      }
    }
  }

  lines.sort(function(a, b) {
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.start - b.start;
  });
  this.visualLines = lines;
};

TypstBidirectionalCursor.prototype.sourceToVisualPosition = function(offset) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var segs = this.segments;
  var chosen = null;

  for (var i = 0; i < segs.length; i++) {
    var seg = segs[i];
    if (offset >= seg.start && offset <= seg.end) {
      chosen = seg;
      if (offset === seg.end && i + 1 < segs.length && segs[i + 1].start === offset) {
        var nextSeg = segs[i + 1];
        if (seg.kind === 'run' && (nextSeg.kind === 'bracket-close' || nextSeg.kind === 'pill')) {
          chosen = seg;
        } else if (seg.kind !== 'chip-inner' && nextSeg.kind !== 'bracket-close') {
          chosen = nextSeg;
        }
      }
      break;
    }
  }

  if (!chosen && segs.length > 0) {
    var bestSeg = segs[0];
    var bestDist = Infinity;
    for (var n = 0; n < segs.length; n++) {
      var dEdge = offset < segs[n].start ? segs[n].start - offset : offset - segs[n].end;
      if (dEdge < bestDist) {
        bestDist = dEdge;
        bestSeg = segs[n];
      }
    }
    chosen = bestSeg;
  }

  var defLineH = EditorConfig.hitTest.defaultLineHeightPx * scale;
  var clientX = pageRect.left + EditorConfig.page.paddingH * scale;
  var clientY = pageRect.top + EditorConfig.page.paddingV * scale;
  var height = defLineH;

  if (chosen) {
    if ((chosen.kind === 'run' || chosen.kind === 'chip-inner') && chosen.textNode) {
      var nodeVal = chosen.textNode.nodeValue || '';
      var localOff = Math.max(0, Math.min(nodeVal.length, offset - chosen.start));
      if (localOff > 0 && localOff === nodeVal.length && nodeVal[localOff - 1] !== '\n') {
        this._sharedRange.setStart(chosen.textNode, localOff - 1);
        this._sharedRange.setEnd(chosen.textNode, localOff);
        var endRects = this._sharedRange.getClientRects();
        if (endRects.length > 0) {
          var er = endRects[endRects.length - 1];
          clientX = er.right;
          clientY = er.top;
          height = er.height || defLineH;
        } else {
          var fbRect = chosen.el.getBoundingClientRect();
          clientX = fbRect.right;
          clientY = fbRect.top;
          height = fbRect.height || defLineH;
        }
      } else {
        this._sharedRange.setStart(chosen.textNode, localOff);
        this._sharedRange.setEnd(chosen.textNode, localOff);
        var rects = this._sharedRange.getClientRects();
        if (rects.length > 0 && rects[0].height > 0) {
          clientX = rects[0].left;
          clientY = rects[0].top;
          height = rects[0].height || defLineH;
        } else if (localOff < nodeVal.length) {
          this._sharedRange.setStart(chosen.textNode, localOff);
          this._sharedRange.setEnd(chosen.textNode, localOff + 1);
          var nextRects = this._sharedRange.getClientRects();
          var nr = nextRects.length > 0 ? nextRects[0] : chosen.el.getBoundingClientRect();
          clientX = nr.left;
          clientY = nr.top;
          height = nr.height || defLineH;
        } else {
          var elR = chosen.el.getBoundingClientRect();
          clientX = elR.left;
          clientY = elR.top;
          height = elR.height || defLineH;
        }
      }
    } else {
      var elRect = chosen.el.getBoundingClientRect();
      if (chosen.end > chosen.start) {
        var frac = Math.max(0, Math.min(1, (offset - chosen.start) / (chosen.end - chosen.start)));
        clientX = elRect.left + frac * elRect.width;
      } else {
        clientX = elRect.left;
      }
      clientY = elRect.top;
      height = elRect.height || defLineH;
    }
  }

  var y = (clientY - pageRect.top) / scale;
  var x = (clientX - pageRect.left) / scale;
  var unscaledH = height / scale;
  var caretMidClientY = clientY + height / 2;

  var vlineIdx = 0;
  var bestScore = Infinity;
  for (var j = 0; j < this.visualLines.length; j++) {
    var vl = this.visualLines[j];
    var inRange = offset >= vl.start && offset <= vl.end;
    var dy = Math.abs(vl.clientMidY - caretMidClientY);
    var score = dy + (inRange ? 0 : 10000);
    if (score < bestScore) {
      bestScore = score;
      vlineIdx = j;
    }
  }

  return {
    x: x,
    y: y,
    height: Math.min(EditorConfig.hitTest.caretMaxHeightPx, Math.max(EditorConfig.hitTest.caretMinHeightPx, unscaledH)),
    clientX: clientX,
    clientY: clientY,
    vlineIndex: vlineIdx
  };
};

TypstBidirectionalCursor.prototype.visualToSourcePosition = function(clientX, clientY) {
  if (this.visualLines.length === 0) return 0;

  var candidateLines = [];
  var bestYDist = Infinity;
  for (var i = 0; i < this.visualLines.length; i++) {
    var vl = this.visualLines[i];
    var dy = 0;
    if (clientY < vl.clientTop) dy = vl.clientTop - clientY;
    else if (clientY > vl.clientBottom) dy = clientY - vl.clientBottom;
    if (dy < bestYDist - EditorConfig.hitTest.pillBoxTolerancePx) {
      bestYDist = dy;
      candidateLines = [vl];
    } else if (Math.abs(dy - bestYDist) <= EditorConfig.hitTest.pillBoxTolerancePx) {
      candidateLines.push(vl);
    }
  }

  var targetLine = candidateLines[0];
  if (candidateLines.length > 1) {
    var bestHoriz = Infinity;
    for (var c = 0; c < candidateLines.length; c++) {
      var tdParent = candidateLines[c].el.closest ? candidateLines[c].el.closest('td') : null;
      var box = tdParent ? tdParent.getBoundingClientRect() : candidateLines[c].el.getBoundingClientRect();
      var hx = clientX < box.left ? box.left - clientX : (clientX > box.right ? clientX - box.right : 0);
      if (hx < bestHoriz) {
        bestHoriz = hx;
        targetLine = candidateLines[c];
      }
    }
  }

  if (targetLine.start === targetLine.end) return targetLine.start;

  var bestOffset = targetLine.start;
  var bestDist = Infinity;
  var vWeight = EditorConfig.hitTest.verticalWeight;
  var tol = EditorConfig.hitTest.pillBoxTolerancePx;
  var eps = EditorConfig.hitTest.tieBreakEpsilon;
  var rowCheckY = Math.max(targetLine.clientTop, Math.min(targetLine.clientBottom, clientY));

  var considerCandidate = function(candOff, edgeX, rTop, rBottom, isChipInner) {
    var dx = Math.abs(clientX - edgeX);
    var dy = 0;
    if (rowCheckY < rTop - tol) dy = rTop - rowCheckY;
    else if (rowCheckY > rBottom + tol) dy = rowCheckY - rBottom;
    var dist = dx + dy * vWeight;
    if (
      dist < bestDist - eps ||
      (Math.abs(dist - bestDist) <= eps && (isChipInner || candOff >= bestOffset))
    ) {
      bestDist = dist;
      bestOffset = candOff;
    }
  };

  for (var sIdx = 0; sIdx < this.segments.length; sIdx++) {
    var seg = this.segments[sIdx];
    if (seg.end < targetLine.start || seg.start > targetLine.end) continue;
    if (!targetLine.el.contains(seg.el)) continue;

    if ((seg.kind === 'run' || seg.kind === 'chip-inner') && seg.textNode) {
      var txt = seg.textNode.nodeValue || '';
      var len = txt.length;
      var isChip = seg.kind === 'chip-inner';
      if (len === 0) {
        var emptyRect = seg.el.getBoundingClientRect();
        considerCandidate(seg.start, emptyRect.left, emptyRect.top, emptyRect.bottom, isChip);
      } else {
        for (var k = 0; k < len; k++) {
          this._sharedRange.setStart(seg.textNode, k);
          this._sharedRange.setEnd(seg.textNode, k + 1);
          var cRects = this._sharedRange.getClientRects();
          if (cRects.length > 0) {
            var r = cRects[0];
            considerCandidate(seg.start + k, r.left, r.top, r.bottom, isChip);
            if (txt[k] !== '\n') {
              var rEnd = cRects[cRects.length - 1];
              considerCandidate(seg.start + k + 1, rEnd.right, rEnd.top, rEnd.bottom, isChip);
            }
          }
        }
      }
    } else if (seg.kind === 'pill') {
      var pillRect = seg.el.getBoundingClientRect();
      var withinPillY = rowCheckY >= pillRect.top - tol && rowCheckY <= pillRect.bottom + tol;
      var withinPillX = clientX >= pillRect.left - tol && clientX <= pillRect.right + tol;
      if (withinPillY && withinPillX) {
        var explicitFocus = parseInt(seg.el.getAttribute('data-focus-offset'), 10);
        if (!isNaN(explicitFocus)) {
          return explicitFocus;
        }
      }
      considerCandidate(seg.start, pillRect.left, pillRect.top, pillRect.bottom, false);
      considerCandidate(seg.end, pillRect.right, pillRect.top, pillRect.bottom, false);
    } else {
      var elRect = seg.el.getBoundingClientRect();
      if (seg.kind === 'bracket-close') {
        considerCandidate(clientX > elRect.right + tol ? seg.end : seg.start, elRect.left, elRect.top, elRect.bottom, false);
      } else {
        considerCandidate(seg.start, elRect.left, elRect.top, elRect.bottom, false);
        considerCandidate(seg.end, elRect.right, elRect.top, elRect.bottom, false);
      }
    }
  }

  return bestOffset;
};

// Inspects rendered Typst <svg> glyph/shape bounding boxes (grouped by visual rows)
// so clicking anywhere inside a rendered Typst SVG block or page maps to exact source line & char.
TypstBidirectionalCursor.prototype.mapRenderedSvgClickToSource = function(svgEl, segStart, segEnd, clientX, clientY, rawSource) {
  var s = parseInt(segStart, 10) || 0;
  var e = parseInt(segEnd, 10) || s;
  if (e <= s || !svgEl) return s;

  var glyphNodes = svgEl.querySelectorAll('g.typst-text use, g.typst-text path, path.typst-shape, rect, text');
  var boxes = [];
  for (var i = 0; i < glyphNodes.length && boxes.length < 1500; i++) {
    var br = glyphNodes[i].getBoundingClientRect();
    if (br.width > 0.2 || br.height > 0.2) {
      boxes.push({
        left: br.left,
        right: br.right,
        top: br.top,
        bottom: br.bottom,
        midX: (br.left + br.right) / 2,
        midY: (br.top + br.bottom) / 2
      });
    }
  }
  if (boxes.length === 0) return null;

  boxes.sort(function(a, b) { return a.midY - b.midY; });
  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * (this.scale || 1);
  var rows = [];
  for (var b = 0; b < boxes.length; b++) {
    var bx = boxes[b];
    var row = rows.length ? rows[rows.length - 1] : null;
    if (row && Math.abs(row.midY - bx.midY) <= rowTol) {
      row.items.push(bx);
      row.left = Math.min(row.left, bx.left);
      row.right = Math.max(row.right, bx.right);
      row.top = Math.min(row.top, bx.top);
      row.bottom = Math.max(row.bottom, bx.bottom);
      row.midY = (row.top + row.bottom) / 2;
    } else {
      rows.push({
        items: [bx],
        left: bx.left,
        right: bx.right,
        top: bx.top,
        bottom: bx.bottom,
        midY: bx.midY
      });
    }
  }

  var bestRowIdx = 0;
  var bestRowDist = Infinity;
  for (var r = 0; r < rows.length; r++) {
    var rw = rows[r];
    var dy = clientY < rw.top ? rw.top - clientY : (clientY > rw.bottom ? clientY - rw.bottom : 0);
    if (dy < bestRowDist) {
      bestRowDist = dy;
      bestRowIdx = r;
    }
  }

  var chosenRow = rows[bestRowIdx];
  var rowWidth = Math.max(1, chosenRow.right - chosenRow.left);
  var hxFrac = Math.max(0, Math.min(1, (clientX - chosenRow.left) / rowWidth));

  var slice = (rawSource || '').slice(s, e);
  var srcLines = slice.split('\n');
  if (srcLines.length > 1) {
    var lineIdx = Math.min(
      srcLines.length - 1,
      Math.max(0, Math.round((bestRowIdx / Math.max(1, rows.length - 1)) * (srcLines.length - 1)))
    );
    var lineStart = s;
    for (var li = 0; li < lineIdx; li++) {
      lineStart += srcLines[li].length + 1;
    }
    var charOff = Math.round(hxFrac * srcLines[lineIdx].length);
    return Math.max(s, Math.min(e, lineStart + charOff));
  }

  return Math.max(s, Math.min(e, Math.round(s + hxFrac * (e - s))));
};

TypstBidirectionalCursor.prototype.mapClickInsidePillToSource = function(el, segStart, segEnd, clientX, clientY, rawSource) {
  var s = parseInt(segStart, 10);
  var e = parseInt(segEnd, 10);
  if (isNaN(s)) s = 0;
  if (isNaN(e)) e = s;
  if (e < s) { var tmp = s; s = e; e = tmp; }
  if (e === s) return s;

  try {
    var svgEl = el && el.tagName && el.tagName.toLowerCase() === 'svg'
      ? el
      : (el && el.querySelector ? el.querySelector('svg') : null);
    if (svgEl) {
      var svgMapped = this.mapRenderedSvgClickToSource(svgEl, s, e, clientX, clientY, rawSource);
      if (typeof svgMapped === 'number' && !isNaN(svgMapped)) {
        return svgMapped;
      }
    }

    if (this.visualLines && this.visualLines.length > 0 && el && !svgEl) {
      var off = this.visualToSourcePosition(clientX, clientY);
      if (typeof off === 'number' && !isNaN(off)) {
        return Math.max(s, Math.min(e, Math.round(off)));
      }
    }
  } catch (err) {
    console.error('mapClickInsidePillToSource hit-test error:', err);
  }

  try {
    var rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!rect || (rect.width <= 0 && rect.height <= 0)) return s;
    var fx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    var fy = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    fx = Math.max(0, Math.min(1, fx));
    fy = Math.max(0, Math.min(1, fy));
    var frac = rect.height > rect.width * 1.5 ? (fy * 0.6 + fx * 0.4) : fx;
    return Math.max(s, Math.min(e, Math.round(s + frac * (e - s))));
  } catch (err2) {
    console.error('mapClickInsidePillToSource bounding-rect fallback error:', err2);
    return s;
  }
};
TypstBidirectionalCursor.prototype.renderSelections = function(selections) {
  this.selectionLayerEl.innerHTML = '';
  if (!selections || selections.length === 0) return;

  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var rawRects = [];
  var minDim = EditorConfig.hitTest.rectMinDimensionPx;

  for (var s = 0; s < selections.length; s++) {
    var sel = selections[s];
    if (sel.anchor === sel.head) continue;
    var selMin = Math.min(sel.anchor, sel.head);
    var selMax = Math.max(sel.anchor, sel.head);

    for (var i = 0; i < this.segments.length; i++) {
      var seg = this.segments[i];
      if (seg.end <= selMin || seg.start >= selMax) continue;

      var overStart = Math.max(seg.start, selMin);
      var overEnd = Math.min(seg.end, selMax);
      if (overStart >= overEnd) continue;

      if ((seg.kind === 'run' || seg.kind === 'chip-inner') && seg.textNode) {
        var nodeLen = seg.textNode.nodeValue.length;
        var lStart = Math.max(0, Math.min(nodeLen, overStart - seg.start));
        var lEnd = Math.max(lStart, Math.min(nodeLen, overEnd - seg.start));
        if (lEnd > lStart) {
          this._sharedRange.setStart(seg.textNode, lStart);
          this._sharedRange.setEnd(seg.textNode, lEnd);
          var clientRects = this._sharedRange.getClientRects();
          for (var rIdx = 0; rIdx < clientRects.length; rIdx++) {
            var cr = clientRects[rIdx];
            if (cr.width > minDim && cr.height > minDim) {
              rawRects.push({
                left: (cr.left - pageRect.left) / scale,
                top: (cr.top - pageRect.top) / scale,
                right: (cr.right - pageRect.left) / scale,
                bottom: (cr.bottom - pageRect.top) / scale
              });
            }
          }
        }
      } else {
        var er = seg.el.getBoundingClientRect();
        if (er.width > minDim && er.height > minDim) {
          var fracStart = seg.end > seg.start ? (overStart - seg.start) / (seg.end - seg.start) : 0;
          var fracEnd = seg.end > seg.start ? (overEnd - seg.start) / (seg.end - seg.start) : 1;
          var leftPx = er.left + fracStart * er.width;
          var rightPx = er.left + fracEnd * er.width;
          rawRects.push({
            left: (leftPx - pageRect.left) / scale,
            top: (er.top - pageRect.top) / scale,
            right: (rightPx - pageRect.left) / scale,
            bottom: (er.bottom - pageRect.top) / scale
          });
        }
      }
    }
  }

  if (rawRects.length === 0) return;

  rawRects.sort(function(a, b) {
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.left - b.left;
  });

  var merged = [rawRects[0]];
  for (var m = 1; m < rawRects.length; m++) {
    var prev = merged[merged.length - 1];
    var cur = rawRects[m];
    if (
      Math.abs(cur.top - prev.top) <= EditorConfig.hitTest.selectionMergeTopPx &&
      Math.abs(cur.bottom - prev.bottom) <= EditorConfig.hitTest.selectionMergeBottomPx &&
      cur.left <= prev.right + EditorConfig.hitTest.selectionMergeGapX
    ) {
      prev.left = Math.min(prev.left, cur.left);
      prev.right = Math.max(prev.right, cur.right);
      prev.top = Math.min(prev.top, cur.top);
      prev.bottom = Math.max(prev.bottom, cur.bottom);
    } else {
      merged.push(cur);
    }
  }

  var frag = document.createDocumentFragment();
  for (var k = 0; k < merged.length; k++) {
    var mr = merged[k];
    var div = document.createElement('div');
    div.className = 'sel-rect';
    div.style.left = mr.left.toFixed(1) + 'px';
    div.style.top = mr.top.toFixed(1) + 'px';
    div.style.width = Math.max(EditorConfig.hitTest.selectionMinWidthPx, mr.right - mr.left).toFixed(1) + 'px';
    div.style.height = Math.max(EditorConfig.hitTest.selectionMinHeightPx, mr.bottom - mr.top).toFixed(1) + 'px';
    frag.appendChild(div);
  }
  this.selectionLayerEl.appendChild(frag);
};

TypstBidirectionalCursor.prototype.renderCarets = function(cursors) {
  this.caretLayerEl.innerHTML = '';
  if (!cursors || cursors.length === 0) return;
  var frag = document.createDocumentFragment();
  for (var i = 0; i < cursors.length; i++) {
    var c = cursors[i];
    var pos = this.sourceToVisualPosition(c.head);
    var caret = document.createElement('div');
    caret.className = 'editor-caret' + (i > 0 ? ' secondary-caret' : '');
    caret.style.left = pos.x.toFixed(1) + 'px';
    caret.style.top = pos.y.toFixed(1) + 'px';
    caret.style.height = pos.height.toFixed(1) + 'px';
    frag.appendChild(caret);
  }
  this.caretLayerEl.appendChild(frag);
};

TypstBidirectionalCursor.prototype.getEquationBoundsAt = function(rawSource, offset) {
  var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lineEnd = rawSource.indexOf('\n', offset);
  if (lineEnd === -1) lineEnd = rawSource.length;

  var i = lineStart;
  while (i < lineEnd) {
    if (rawSource[i] === '$') {
      var closeIdx = rawSource.indexOf('$', i + 1);
      var eqEnd = (closeIdx !== -1 && closeIdx < lineEnd) ? closeIdx + 1 : lineEnd;
      var innerStart = i + 1;
      var innerEnd = (closeIdx !== -1 && closeIdx < lineEnd) ? closeIdx : lineEnd;
      if (offset >= i && offset <= eqEnd) {
        return {
          outerStart: i,
          innerStart: innerStart,
          innerEnd: innerEnd,
          outerEnd: eqEnd
        };
      }
      i = eqEnd;
    } else {
      i++;
    }
  }
  return null;
};

TypstBidirectionalCursor.prototype.moveByVisualLine = function(currentOffset, deltaLines, preferredClientX) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var nextIdx = curPos.vlineIndex + deltaLines;
  if (nextIdx < 0) return 0;
  if (nextIdx >= this.visualLines.length) {
    return this.visualLines[this.visualLines.length - 1].end;
  }
  var targetLine = this.visualLines[nextIdx];
  var xToUse = preferredClientX !== null && preferredClientX !== undefined ? preferredClientX : curPos.clientX;
  var moved = this.visualToSourcePosition(xToUse, targetLine.clientMidY);
  if (moved === currentOffset && deltaLines !== 0) {
    return deltaLines < 0 ? targetLine.start : targetLine.end;
  }
  return moved;
};

TypstBidirectionalCursor.prototype.moveToVisualLineEdge = function(currentOffset, toEnd) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var vl = this.visualLines[curPos.vlineIndex];
  if (!vl) return currentOffset;
  var targetX = toEnd ? (vl.clientRight + 500) : (vl.clientLeft - 50);
  return this.visualToSourcePosition(targetX, vl.clientMidY);
};

export { TypstBidirectionalCursor };

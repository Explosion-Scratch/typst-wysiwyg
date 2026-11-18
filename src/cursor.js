import { EditorConfig } from './config.js';
import { TypstWasmBridge } from './wasm-bridge.js';

function TypstBidirectionalCursor(pageEl, contentEl, selectionLayerEl, caretLayerEl) {
  this.pageEl = pageEl;
  this.contentEl = contentEl;
  this.selectionLayerEl = selectionLayerEl;
  this.caretLayerEl = caretLayerEl;
  this.segments = [];
  this.visualLines = [];
  this.scale = 1;
  this._sharedRange = document.createRange();
  this._caretEls = [];
  this._prevCaretCoords = [];
}

TypstBidirectionalCursor.prototype.clientToModel = function(clientX, clientY) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  return {
    x: (clientX - pageRect.left) / scale,
    y: (clientY - pageRect.top) / scale,
    pageRect: pageRect,
    scale: scale,
  };
};

TypstBidirectionalCursor.prototype.modelToClient = function(modelX, modelY) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  return {
    x: pageRect.left + modelX * scale,
    y: pageRect.top + modelY * scale,
    pageRect: pageRect,
    scale: scale,
  };
};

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
              c.classList.contains('typ-image-container') ||
              c.classList.contains('cm-inline-host') ||
              c.classList.contains('cm-editor')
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
    if (vl.closest && vl.closest('.cm-editor')) continue;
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
        left: (r.left - pageRect.left) / scale,
        right: (r.right - pageRect.left) / scale,
        midY: ((r.top + r.bottom) / 2 - pageRect.top) / scale,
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
          left: (row.clientLeft - pageRect.left) / scale,
          right: (row.clientRight - pageRect.left) / scale,
          midY: (row.clientMidY - pageRect.top) / scale,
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
      if (nodeVal.length === 0) {
        var vlineHost = chosen.el.closest ? chosen.el.closest('.vline') : null;
        var emptyElR = chosen.el.getBoundingClientRect();
        var hostR = vlineHost ? vlineHost.getBoundingClientRect() : emptyElR;
        clientX = emptyElR.left;
        clientY = emptyElR.height > 2 ? emptyElR.top : hostR.top;
        height = emptyElR.height > 2 ? emptyElR.height : (hostR.height || defLineH);
      } else if (localOff > 0 && localOff === nodeVal.length && nodeVal[localOff - 1] !== '\n') {
        this._sharedRange.setStart(chosen.textNode, localOff - 1);
        this._sharedRange.setEnd(chosen.textNode, localOff);
        var endRects = this._sharedRange.getClientRects();
        if (endRects.length > 0 && endRects[endRects.length - 1].height > 0) {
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
        this._sharedRange.setEnd(chosen.textNode, localOff + 1);
        var charRects = this._sharedRange.getClientRects();
        if (charRects.length > 0 && charRects[0].height > 0) {
          clientX = charRects[0].left;
          clientY = charRects[0].top;
          height = charRects[0].height || defLineH;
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
  var caretMidModelY = y + unscaledH / 2;

  var vlineIdx = 0;
  var bestScore = Infinity;
  for (var j = 0; j < this.visualLines.length; j++) {
    var vl = this.visualLines[j];
    var inRange = offset >= vl.start && offset <= vl.end;
    var dy = Math.abs(vl.midY - caretMidModelY);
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

  var modelPt = this.clientToModel(clientX, clientY);
  var modelY = modelPt.y;
  var pageRect = modelPt.pageRect;
  var scale = modelPt.scale;
  var tolModel = EditorConfig.hitTest.pillBoxTolerancePx / scale;

  var candidateLines = [];
  var bestYDist = Infinity;
  for (var i = 0; i < this.visualLines.length; i++) {
    var vl = this.visualLines[i];
    var dy = 0;
    if (modelY < vl.top) dy = vl.top - modelY;
    else if (modelY > vl.bottom) dy = modelY - vl.bottom;
    if (dy < bestYDist - tolModel) {
      bestYDist = dy;
      candidateLines = [vl];
    } else if (Math.abs(dy - bestYDist) <= tolModel) {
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
  var tol = EditorConfig.hitTest.pillBoxTolerancePx * scale;
  var eps = EditorConfig.hitTest.tieBreakEpsilon;
  var liveLineTop = pageRect.top + targetLine.top * scale;
  var liveLineBottom = pageRect.top + targetLine.bottom * scale;
  var rowCheckY = Math.max(liveLineTop, Math.min(liveLineBottom, clientY));

  var considerCandidate = function(candOff, edgeX, rTop, rBottom, isChipInner) {
    var dx = Math.abs(clientX - edgeX);
    var dy = 0;
    if (rowCheckY < rTop - tol) dy = rTop - rowCheckY;
    else if (rowCheckY > rBottom + tol) dy = rowCheckY - rBottom;
    // Characters outside the clicked visual row receive a large penalty so clicks
    // past the end of a short wrapped line stay on that line instead of jumping.
    var rowPenalty = dy > 0 ? (10000 + dy * vWeight) : 0;
    var dist = dx + rowPenalty;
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
          for (var crIdx = 0; crIdx < cRects.length; crIdx++) {
            var r = cRects[crIdx];
            if (r.height <= 0) continue;
            considerCandidate(seg.start + k, r.left, r.top, r.bottom, isChip);
            if (txt[k] !== '\n') {
              considerCandidate(seg.start + k + 1, r.right, r.top, r.bottom, isChip);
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
        var useRight = clientX > elRect.right + tol;
        considerCandidate(useRight ? seg.end : seg.start, useRight ? elRect.right : elRect.left, elRect.top, elRect.bottom, false);
      } else {
        considerCandidate(seg.start, elRect.left, elRect.top, elRect.bottom, false);
        considerCandidate(seg.end, elRect.right, elRect.top, elRect.bottom, false);
      }
    }
  }

  return bestOffset;
};

function splitGlyphsIntoClusters(boxes, scale) {
  if (!boxes || boxes.length === 0) return [];
  boxes.sort(function(a, b) { return a.midY - b.midY; });

  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * scale;
  var bands = [];
  for (var b = 0; b < boxes.length; b++) {
    var bx = boxes[b];
    var band = bands.length ? bands[bands.length - 1] : null;
    if (band && Math.abs(band.midY - bx.midY) <= rowTol) {
      band.items.push(bx);
      band.top = Math.min(band.top, bx.top);
      band.bottom = Math.max(band.bottom, bx.bottom);
      band.midY = (band.top + band.bottom) / 2;
    } else {
      bands.push({ items: [bx], top: bx.top, bottom: bx.bottom, midY: bx.midY });
    }
  }

  var clusters = [];
  for (var r = 0; r < bands.length; r++) {
    var items = bands[r].items;
    items.sort(function(a, b) { return a.left - b.left; });

    var hSum = 0;
    for (var h = 0; h < items.length; h++) {
      hSum += Math.max(6 * scale, items[h].bottom - items[h].top);
    }
    var avgH = hSum / items.length;
    var gapThreshold = Math.max(18 * scale, avgH * 1.35);

    var cur = [items[0]];
    var curLeft = items[0].left;
    var curRight = items[0].right;
    var curTop = items[0].top;
    var curBottom = items[0].bottom;

    var flushCluster = function() {
      clusters.push({
        bandIndex: r,
        items: cur,
        left: curLeft,
        right: curRight,
        top: curTop,
        bottom: curBottom,
        midX: (curLeft + curRight) / 2,
        midY: (curTop + curBottom) / 2
      });
    };

    for (var k = 1; k < items.length; k++) {
      var it = items[k];
      if (it.left - curRight > gapThreshold) {
        flushCluster();
        cur = [it];
        curLeft = it.left;
        curRight = it.right;
        curTop = it.top;
        curBottom = it.bottom;
      } else {
        cur.push(it);
        curRight = Math.max(curRight, it.right);
        curTop = Math.min(curTop, it.top);
        curBottom = Math.max(curBottom, it.bottom);
      }
    }
    flushCluster();
  }

  return clusters;
}

function extractDiagramTextTargets(slice, sliceOffset) {
  var targets = [];
  var len = slice.length;
  var i = 0;
  var inQuote = null;

  while (i < len) {
    var ch = slice[i];
    if (inQuote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === inQuote) inQuote = null;
      i++;
      continue;
    }
    if (ch === '/' && slice[i + 1] === '/') {
      var nl = slice.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      i++;
      continue;
    }

    if (/[a-zA-Z_]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_-]/.test(slice[i - 1]))) {
      var idMatch = slice.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(/);
      if (idMatch) {
        var openParen = i + idMatch[0].length - 1;
        var depthP = 0, depthB = 0, depthC = 0, q = null;
        var closeParen = -1;
        for (var p = openParen; p < len; p++) {
          var c = slice[p];
          if (q) {
            if (c === '\\') { p++; continue; }
            if (c === q) q = null;
          } else if (c === '"' || c === "'") q = c;
          else if (c === '(') depthP++;
          else if (c === ')') { depthP--; if (depthP === 0) { closeParen = p; break; } }
          else if (c === '[') depthB++;
          else if (c === ']') depthB = Math.max(0, depthB - 1);
          else if (c === '{') depthC++;
          else if (c === '}') depthC = Math.max(0, depthC - 1);
        }

        if (closeParen !== -1) {
          var args = [];
          var argStart = openParen + 1;
          depthP = 0; depthB = 0; depthC = 0; q = null;
          for (var a = openParen + 1; a < closeParen; a++) {
            var ac = slice[a];
            if (q) {
              if (ac === '\\') { a++; continue; }
              if (ac === q) q = null;
            } else if (ac === '"' || ac === "'") q = ac;
            else if (ac === '(') depthP++;
            else if (ac === ')') depthP = Math.max(0, depthP - 1);
            else if (ac === '[') depthB++;
            else if (ac === ']') depthB = Math.max(0, depthB - 1);
            else if (ac === '{') depthC++;
            else if (ac === '}') depthC = Math.max(0, depthC - 1);
            else if (ac === ',' && depthP === 0 && depthB === 0 && depthC === 0) {
              args.push({ raw: slice.slice(argStart, a), start: argStart, end: a });
              argStart = a + 1;
            }
          }
          if (argStart < closeParen) {
            args.push({ raw: slice.slice(argStart, closeParen), start: argStart, end: closeParen });
          }

          if (args.length >= 2) {
            var coordMatch = args[0].raw.trim().match(/^\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)$/);
            if (coordMatch) {
              var gx = parseFloat(coordMatch[1]);
              var gy = parseFloat(coordMatch[2]);
              var bodyStart = -1;
              var bodyEnd = -1;

              for (var k = 1; k < args.length; k++) {
                var trimmedArg = args[k].raw.trim();
                var leadWs = args[k].raw.indexOf(trimmedArg);
                var absArgStart = args[k].start + leadWs;
                var absArgEnd = absArgStart + trimmedArg.length;

                if (trimmedArg.startsWith('[') && trimmedArg.endsWith(']')) {
                  bodyStart = sliceOffset + absArgStart + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
                var namedBracket = trimmedArg.match(/^(?:label|body|caption)\s*:\s*\[([\s\S]*)\]$/);
                if (namedBracket) {
                  var ob = trimmedArg.indexOf('[');
                  bodyStart = sliceOffset + absArgStart + ob + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
                if (/^"[^"]*"$/.test(trimmedArg)) {
                  bodyStart = sliceOffset + absArgStart + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
              }

              if (bodyStart !== -1 && bodyEnd >= bodyStart) {
                targets.push({ gx: gx, gy: gy, bodyStart: bodyStart, bodyEnd: bodyEnd });
              }
            }
          }
          i = openParen + 1;
          continue;
        }
      }
    }
    i++;
  }

  return targets;
}

function matchClusterToDiagramTarget(clusters, chosenCluster, targets, hxFrac) {
  if (!chosenCluster || !targets || targets.length < 2 || clusters.length < 2) return null;

  var minCx = Infinity, maxCx = -Infinity, minCy = Infinity, maxCy = -Infinity;
  for (var i = 0; i < clusters.length; i++) {
    if (clusters[i].midX < minCx) minCx = clusters[i].midX;
    if (clusters[i].midX > maxCx) maxCx = clusters[i].midX;
    if (clusters[i].midY < minCy) minCy = clusters[i].midY;
    if (clusters[i].midY > maxCy) maxCy = clusters[i].midY;
  }

  var minGx = Infinity, maxGx = -Infinity, minGy = Infinity, maxGy = -Infinity;
  for (var j = 0; j < targets.length; j++) {
    if (targets[j].gx < minGx) minGx = targets[j].gx;
    if (targets[j].gx > maxGx) maxGx = targets[j].gx;
    if (targets[j].gy < minGy) minGy = targets[j].gy;
    if (targets[j].gy > maxGy) maxGy = targets[j].gy;
  }

  var cNormX = maxCx > minCx ? (chosenCluster.midX - minCx) / (maxCx - minCx) : 0.5;
  var cNormY = maxCy > minCy ? (chosenCluster.midY - minCy) / (maxCy - minCy) : 0.5;

  var bestTarget = targets[0];
  var bestScore = Infinity;
  for (var t = 0; t < targets.length; t++) {
    var tg = targets[t];
    var tNormX = maxGx > minGx ? (tg.gx - minGx) / (maxGx - minGx) : 0.5;
    var tNormY = maxGy > minGy ? (tg.gy - minGy) / (maxGy - minGy) : 0.5;
    var distSq = (cNormX - tNormX) * (cNormX - tNormX) + (cNormY - tNormY) * (cNormY - tNormY);
    if (distSq < bestScore) {
      bestScore = distSq;
      bestTarget = tg;
    }
  }

  return Math.round(bestTarget.bodyStart + hxFrac * (bestTarget.bodyEnd - bestTarget.bodyStart));
}

TypstBidirectionalCursor.prototype.mapRenderedSvgClickToSource = function(svgEl, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  var s = parseInt(segStart, 10) || 0;
  var e = parseInt(segEnd, 10) || s;
  if (e <= s || !svgEl) return s;

  var scale = this.scale || 1;
  var svgRect = svgEl.getBoundingClientRect();
  var textGlyphs = svgEl.querySelectorAll('g.typst-text use, g.typst-text path, text');
  var glyphNodes = textGlyphs.length > 0
    ? textGlyphs
    : svgEl.querySelectorAll('use, path.typst-shape');

  var boxes = [];
  for (var i = 0; i < glyphNodes.length && boxes.length < 2500; i++) {
    var gn = glyphNodes[i];
    if (gn.closest && gn.closest('defs')) continue;
    var br = gn.getBoundingClientRect();
    if (br.width <= 0.2 && br.height <= 0.2) continue;
    if (svgRect.width > 0 && svgRect.height > 0) {
      if (br.width > svgRect.width * 0.7 && br.height < 6) continue;
      if (br.height > svgRect.height * 0.7 && br.width < 6) continue;
      if (br.width > svgRect.width * 0.75 && br.height > svgRect.height * 0.75) continue;
    }
    boxes.push({
      left: br.left,
      right: br.right,
      top: br.top,
      bottom: br.bottom,
      midX: (br.left + br.right) / 2,
      midY: (br.top + br.bottom) / 2
    });
  }

  var clusters = splitGlyphsIntoClusters(boxes, scale);
  var chosenCluster = null;
  var bestBandIdx = 0;
  var maxBandIdx = 0;

  if (clusters.length > 0) {
    var bestDist = Infinity;
    for (var c = 0; c < clusters.length; c++) {
      var cl = clusters[c];
      if (cl.bandIndex > maxBandIdx) maxBandIdx = cl.bandIndex;
      var dx = clientX < cl.left ? cl.left - clientX : (clientX > cl.right ? clientX - cl.right : 0);
      var dy = clientY < cl.top ? cl.top - clientY : (clientY > cl.bottom ? clientY - cl.bottom : 0);
      var d = Math.hypot(dx, dy * 1.4);
      if (d < bestDist) {
        bestDist = d;
        chosenCluster = cl;
        bestBandIdx = cl.bandIndex;
      }
    }
  }

  var computeClusterFrac = function(cluster, isPseudo) {
    if (!cluster || !cluster.items.length) return 0;
    var rowItems = cluster.items;
    if (isPseudo && rowItems.length > 1) {
      var gutterCutoff = svgRect.left + 26 * scale;
      var withoutGutter = rowItems.filter(function(it) { return it.right > gutterCutoff; });
      if (withoutGutter.length > 0) rowItems = withoutGutter;
    }
    var rowLeft = rowItems[0].left;
    var rowRight = rowItems[rowItems.length - 1].right;
    var rowWidth = Math.max(1, rowRight - rowLeft);
    var spatialFrac = Math.max(0, Math.min(1, (clientX - rowLeft) / rowWidth));

    var boundaryIdx = 0;
    for (var gi = 0; gi < rowItems.length; gi++) {
      var gMid = (rowItems[gi].left + rowItems[gi].right) / 2;
      if (clientX >= gMid) {
        boundaryIdx = gi + 1;
      } else {
        break;
      }
    }
    var glyphFrac = Math.max(0, Math.min(1, boundaryIdx / rowItems.length));
    if (rowItems.length === 1) return boundaryIdx;
    return rowItems.length >= 3 ? (glyphFrac * 0.75 + spatialFrac * 0.25) : glyphFrac;
  };

  if (typeof pageIdx === 'number' && TypstWasmBridge.svgAnchorPoints && TypstWasmBridge.svgAnchorPoints.length > 0 && svgRect.width > 0 && svgRect.height > 0) {
    var vb = (svgEl.getAttribute('viewBox') || '').trim().split(/\s+/);
    var vbW = vb.length === 4 ? parseFloat(vb[2]) : TypstWasmBridge.pageWidthPt;
    var vbH = vb.length === 4 ? parseFloat(vb[3]) : TypstWasmBridge.pageHeightPt;
    var clickXPt = ((clientX - svgRect.left) / svgRect.width) * vbW;
    var clickYPt = ((clientY - svgRect.top) / svgRect.height) * vbH;

    var pageNum = pageIdx + 1;
    var pageAnchors = TypstWasmBridge.svgAnchorPoints.filter(function(a) { return a.p === pageNum; });
    if (pageAnchors.length > 0) {
      pageAnchors.sort(function(a, b) { return a.o - b.o; });

      var prevIdx = 0;
      for (var ai = 0; ai < pageAnchors.length; ai++) {
        var a = pageAnchors[ai];
        if (a.y < clickYPt - 6 || (Math.abs(a.y - clickYPt) <= 6 && a.x <= clickXPt + 4)) {
          prevIdx = ai;
        } else {
          break;
        }
      }

      var prevA = pageAnchors[prevIdx];
      var nextA = prevIdx + 1 < pageAnchors.length ? pageAnchors[prevIdx + 1] : null;
      var loOff = prevA.o;
      var hiOff = nextA ? nextA.o : e;

      if (nextA && Math.abs(nextA.y - prevA.y) <= 8 && nextA.x > prevA.x + 2) {
        var sameLineFrac = Math.max(0, Math.min(1, (clickXPt - prevA.x) / (nextA.x - prevA.x)));
        return Math.max(s, Math.min(e, Math.round(loOff + sameLineFrac * (hiOff - loOff))));
      }

      var sliceBetween = (rawSource || '').slice(loOff, hiOff);
      var diagTargetsBetween = extractDiagramTextTargets(sliceBetween, loOff);
      if (diagTargetsBetween.length >= 2 && chosenCluster && svgRect.height > 0) {
        var minBandY = svgRect.top + (prevA.y / vbH) * svgRect.height - 8;
        var maxBandY = nextA ? (svgRect.top + (nextA.y / vbH) * svgRect.height + 8) : svgRect.bottom;
        var subClusters = clusters.filter(function(cl) {
          return cl.midY >= minBandY && cl.midY <= maxBandY;
        });
        var matchedDiag = matchClusterToDiagramTarget(
          subClusters,
          chosenCluster,
          diagTargetsBetween,
          computeClusterFrac(chosenCluster, false)
        );
        if (matchedDiag !== null) {
          return Math.max(s, Math.min(e, matchedDiag));
        }
      }

      var ySpan = nextA ? Math.max(12, nextA.y - prevA.y) : Math.max(12, vbH - prevA.y - 72);
      var rowFrac = Math.max(0, Math.min(1, (clickYPt - prevA.y) / ySpan));
      var xFrac = chosenCluster
        ? computeClusterFrac(chosenCluster, false)
        : Math.max(0, Math.min(1, (clickXPt - 54) / Math.max(100, vbW - 108)));

      var linesBetween = sliceBetween.split('\n');
      if (linesBetween.length > 1) {
        var targetLineIdx = Math.min(linesBetween.length - 1, Math.round(rowFrac * (linesBetween.length - 1)));
        var offAcc = loOff;
        for (var li = 0; li < targetLineIdx; li++) offAcc += linesBetween[li].length + 1;
        return Math.max(s, Math.min(e, offAcc + Math.round(xFrac * linesBetween[targetLineIdx].length)));
      }
      var approxOff = Math.round(loOff + (rowFrac * 0.55 + xFrac * 0.45) * (hiOff - loOff));
      return Math.max(s, Math.min(e, approxOff));
    }
  }

  if (!chosenCluster) return null;

  var slice = (rawSource || '').slice(s, e);
  var isPseudocode = /^#pseudocode(?:-list)?\b/.test(slice.trimStart());
  var hxFrac = computeClusterFrac(chosenCluster, isPseudocode);

  var diagTargets = extractDiagramTextTargets(slice, s);
  if (diagTargets.length >= 2) {
    var diagOff = matchClusterToDiagramTarget(clusters, chosenCluster, diagTargets, hxFrac);
    if (diagOff !== null) {
      return Math.max(s, Math.min(e, diagOff));
    }
  }

  var srcLines = slice.split('\n');
  if (srcLines.length > 1) {
    var contentIndices = [];
    var nonEmptyIndices = [];
    for (var idx = 0; idx < srcLines.length; idx++) {
      var trimmedLn = srcLines[idx].trim();
      if (!trimmedLn) continue;
      nonEmptyIndices.push(idx);
      var isWrapper = (
        /^#(?:layout|pseudocode-list|pseudocode|figure|grid|columns)\s*(?:\([^)]*\))?\s*[\[{]?\s*$/.test(trimmedLn) ||
        /^let\s+(?:m\s*=\s*measure|factor\s*=)/.test(trimmedLn) ||
        /^scale\s*\([^)]*\)\s*$/.test(trimmedLn) ||
        /^[\[\]{}(),;]+$/.test(trimmedLn) ||
        /^(?:let\s+body\s*=\s*diagram\s*\(|edge-stroke:|node-stroke:|node-corner-radius:|edge-corner-radius:|mark-scale:|spacing:)/.test(trimmedLn)
      );
      if (!isWrapper) contentIndices.push(idx);
    }
    var targetPool = contentIndices.length > 0
      ? contentIndices
      : (nonEmptyIndices.length > 0 ? nonEmptyIndices : srcLines.map(function(_, idx) { return idx; }));
    var mappedPoolPos = Math.min(
      targetPool.length - 1,
      Math.max(0, Math.round((bestBandIdx / Math.max(1, maxBandIdx)) * (targetPool.length - 1)))
    );
    var lineIdx = targetPool[mappedPoolPos];
    var lineStart = s;
    for (var l = 0; l < lineIdx; l++) {
      lineStart += srcLines[l].length + 1;
    }
    var lineStr = srcLines[lineIdx];

    var wrapperMatch = lineStr.match(/^(\s*(?:[a-zA-Z_][a-zA-Z0-9_-]*\s*(?::\s*|\([^)]*\)\s*))?\[)([^\[\]]*)(\]\s*,?\s*)$/);
    if (wrapperMatch) {
      var innerStart = lineStart + wrapperMatch[1].length;
      var innerLen = wrapperMatch[2].length;
      return Math.max(s, Math.min(e, innerStart + Math.round(hxFrac * innerLen)));
    }

    var leadMatch = lineStr.match(/^(\s*(?:[-+]\s+)?)/);
    var leadCols = leadMatch ? leadMatch[1].length : 0;
    var trimmedLen = Math.max(0, lineStr.length - leadCols);
    var charOff = leadCols + Math.round(hxFrac * trimmedLen);
    return Math.max(s, Math.min(e, lineStart + charOff));
  }
  // Single-source-line paragraph wrapped into multiple visual SVG bands:
  // weight offset by cumulative glyphs across bands + position within clicked band!
  if (clusters.length > 1) {
    var bandGlyphs = {};
    var totalGlyphs = 0;
    for (var ci = 0; ci < clusters.length; ci++) {
      var bIdx = clusters[ci].bandIndex;
      var cnt = clusters[ci].items.length;
      bandGlyphs[bIdx] = (bandGlyphs[bIdx] || 0) + cnt;
      totalGlyphs += cnt;
    }
    if (totalGlyphs > 0) {
      var glyphsBefore = 0;
      for (var bi = 0; bi < bestBandIdx; bi++) {
        glyphsBefore += (bandGlyphs[bi] || 0);
      }
      var curBandTotal = bandGlyphs[bestBandIdx] || chosenCluster.items.length || 1;
      var globalFrac = (glyphsBefore + hxFrac * curBandTotal) / totalGlyphs;
      return Math.max(s, Math.min(e, Math.round(s + globalFrac * (e - s))));
    }
  }

  return Math.max(s, Math.min(e, Math.round(s + hxFrac * (e - s))));
};

TypstBidirectionalCursor.prototype.mapClickInsidePillToSource = function(el, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  var s = parseInt(segStart, 10);
  var e = parseInt(segEnd, 10);
  if (isNaN(s)) s = 0;
  if (isNaN(e)) e = s;
  if (e < s) { var tmp = s; s = e; e = tmp; }
  if (e === s) return s;

  var mapS = s;
  var mapE = e;
  if (typeof pageIdx !== 'number' && el && el.getAttribute) {
    var innerS = parseInt(el.getAttribute('data-inner-start'), 10);
    var innerE = parseInt(el.getAttribute('data-inner-end'), 10);
    if (!isNaN(innerS) && !isNaN(innerE) && innerS >= s && innerE <= e && innerE >= innerS) {
      mapS = innerS;
      mapE = innerE;
      if (rawSource && rawSource[mapS] === ' ' && rawSource[mapE - 1] === ' ' && mapE - mapS >= 2) {
        mapS += 1;
        mapE -= 1;
      }
    }
  }

  try {
    var svgEl = el && el.tagName && el.tagName.toLowerCase() === 'svg'
      ? el
      : (el && el.querySelector ? el.querySelector('svg') : null);
    if (svgEl) {
      var svgMapped = this.mapRenderedSvgClickToSource(svgEl, mapS, mapE, clientX, clientY, rawSource, pageIdx);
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
    if (!rect || (rect.width <= 0 && rect.height <= 0)) return mapS;
    var fx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    var fy = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    fx = Math.max(0, Math.min(1, fx));
    fy = Math.max(0, Math.min(1, fy));
    var frac = rect.height > rect.width * 1.5 ? (fy * 0.6 + fx * 0.4) : fx;
    return Math.max(mapS, Math.min(mapE, Math.round(mapS + frac * (mapE - mapS))));
  } catch (err2) {
    console.error('mapClickInsidePillToSource bounding-rect fallback error:', err2);
    return mapS;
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
  if (!cursors || cursors.length === 0) {
    this.caretLayerEl.innerHTML = '';
    this._caretEls = [];
    this._prevCaretCoords = [];
    return;
  }

  while (this._caretEls.length > cursors.length) {
    var rem = this._caretEls.pop();
    if (rem && rem.parentNode) rem.parentNode.removeChild(rem);
    this._prevCaretCoords.pop();
  }
  while (this._caretEls.length < cursors.length) {
    var el = document.createElement('div');
    el.className = 'editor-caret' + (this._caretEls.length > 0 ? ' secondary-caret' : '');
    this.caretLayerEl.appendChild(el);
    this._caretEls.push(el);
    this._prevCaretCoords.push(null);
  }

  for (var i = 0; i < cursors.length; i++) {
    var c = cursors[i];
    var pos = this.sourceToVisualPosition(c.head);
    var caret = this._caretEls[i];
    var prev = this._prevCaretCoords[i];
    var newX = +pos.x.toFixed(1);
    var newY = +pos.y.toFixed(1);
    var newH = +pos.height.toFixed(1);

    var moved = !prev || prev.x !== newX || prev.y !== newY || prev.h !== newH;
    var largeJump = !prev || Math.abs(newX - prev.x) > 260 || Math.abs(newY - prev.y) > 260;

    if (largeJump) {
      caret.classList.add('caret-no-anim');
    }
    caret.style.left = newX + 'px';
    caret.style.top = newY + 'px';
    caret.style.height = newH + 'px';

    if (largeJump) {
      void caret.offsetWidth;
      caret.classList.remove('caret-no-anim');
    }

    if (moved) {
      caret.style.animation = 'none';
      void caret.offsetWidth;
      caret.style.animation = '';
    }

    this._prevCaretCoords[i] = { x: newX, y: newY, h: newH };
  }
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

TypstBidirectionalCursor.prototype.moveByVisualLine = function(currentOffset, deltaLines, preferredModelX) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var nextIdx = curPos.vlineIndex + deltaLines;
  if (nextIdx < 0) return 0;
  if (nextIdx >= this.visualLines.length) {
    return this.visualLines[this.visualLines.length - 1].end;
  }
  var targetLine = this.visualLines[nextIdx];
  var modelX = preferredModelX !== null && preferredModelX !== undefined ? preferredModelX : curPos.x;
  var liveTarget = this.modelToClient(modelX, targetLine.midY);
  var moved = this.visualToSourcePosition(liveTarget.x, liveTarget.y);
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
  var targetModelX = toEnd ? (vl.right + 500) : (vl.left - 50);
  var liveTarget = this.modelToClient(targetModelX, vl.midY);
  return this.visualToSourcePosition(liveTarget.x, liveTarget.y);
};

export { TypstBidirectionalCursor };

import { EditorConfig, isUrlSlashes } from './config.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';

function TypstBidirectionalCursor(pageEl, contentEl, selectionLayerEl, caretLayerEl) {
  this.pageEl = pageEl;
  this.contentEl = contentEl;
  this.selectionLayerEl = selectionLayerEl;
  this.caretLayerEl = caretLayerEl;
  this.segments = [];
  this.visualLines = [];
  this.scale = 1;
  this._blink = 0;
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

// Lines are only needed to click and to move up and down, so they are measured
// when first asked for after a change.
Object.defineProperty(TypstBidirectionalCursor.prototype, 'visualLines', {
  get: function() {
    if (this._linesStale) this.buildVisualLines();
    return this._visualLines;
  },
  set: function(lines) {
    this._visualLines = lines;
    this._linesStale = false;
  },
});

TypstBidirectionalCursor.prototype.invalidateLines = function() {
  this._linesStale = true;
};

// The segments of every block. A block keeps its own until its DOM changes
// (see touchBlock); when it only moved in the source, they are shifted.
TypstBidirectionalCursor.prototype.rebuildIndex = function() {
  var segments = [];
  var found;

  function walk(el) {
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) {
        if (c.hasAttribute('data-seg-start')) {
          var s = parseInt(c.getAttribute('data-seg-start'), 10);
          var e = parseInt(c.getAttribute('data-seg-end'), 10);
          var kind = c.getAttribute('data-seg-kind') || 'run';
          var textNode = c.firstChild && c.firstChild.nodeType === 3 ? c.firstChild : null;
          found.push({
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

  for (var block = this.contentEl.firstElementChild; block; block = block.nextElementSibling) {
    var base = block._blockStart;
    var kept = block._segs;
    if (base !== undefined && kept) {
      var delta = base - kept.base;
      if (delta) {
        kept.base = base;
        kept.list.forEach(function(seg) { seg.start += delta; seg.end += delta; });
      }
      found = kept.list;
    } else {
      found = [];
      if (block.hasAttribute('data-seg-start')) walk({ firstChild: block });
      else walk(block);
      found.forEach(function(seg) { seg.block = block; });
      if (base !== undefined) block._segs = { base: base, list: found };
    }
    for (var n = 0; n < found.length; n++) segments.push(found[n]);
  }
  this.segments = segments;
  this.segments.sort(function(a, b) {
    return a.start !== b.start ? a.start - b.start : a.end - b.end;
  });

  this.invalidateLines();
};

TypstBidirectionalCursor.prototype.buildVisualLines = function() {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var lines = [];
  var regionAt = this.regionAt;
  for (var block = this.contentEl.firstElementChild; block; block = block.nextElementSibling) {
    if (block._blockStart === undefined) {
      if (!block.classList.contains('auto-page-break-divider')) lines = lines.concat(this._measureLines([block], pageRect, scale));
      continue;
    }
    // Lines keep their place within a block for as long as its DOM and its
    // size stay the same.
    var rect = block.getBoundingClientRect();
    var top = (rect.top - pageRect.top) / scale;
    var left = (rect.left - pageRect.left) / scale;
    var size = Math.round(rect.width / scale) + 'x' + Math.round(rect.height / scale * 2);
    if (!block._rows || block._rows.size !== size) {
      block._rows = { size: size, top: top, left: left, base: block._blockStart, lines: this._measureLines([block], pageRect, scale) };
    }
    var rows = block._rows;
    for (var n = 0; n < rows.lines.length; n++) {
      var row = rows.lines[n];
      lines.push({
        el: row.el,
        aside: Boolean(regionAt && block._isAside),
        boxLeft: row.boxLeft + left - rows.left,
        boxRight: row.boxRight + left - rows.left,
        top: row.top + top - rows.top,
        bottom: row.bottom + top - rows.top,
        left: row.left + left - rows.left,
        right: row.right + left - rows.left,
        midY: row.midY + top - rows.top,
        start: row.start + block._blockStart - rows.base,
        end: row.end + block._blockStart - rows.base,
      });
    }
  }
  // Columns are read one after the other.
  if (regionAt) lines.forEach(function(line) { line.region = regionAt((line.left + Math.min(line.right, line.left + 20)) / 2, line.midY); });
  lines.sort(function(a, b) {
    if (regionAt && a.region.key !== b.region.key) return a.region.key - b.region.key;
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.start - b.start;
  });
  this.visualLines = lines;
};

// Every visual line inside `roots`, in page coordinates.
TypstBidirectionalCursor.prototype._measureLines = function(roots, pageRect, scale) {
  var vlineEls = [];
  roots.forEach(function(root) {
    if (root.classList.contains('vline')) vlineEls.push(root);
    vlineEls.push.apply(vlineEls, root.querySelectorAll('.vline'));
  });
  var lines = [];
  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * scale;
  var singleLineMaxH = EditorConfig.hitTest.defaultLineHeightPx * scale * 1.45;

  for (var i = 0; i < vlineEls.length; i++) {
    var vl = vlineEls[i];
    if (vl.closest && vl.closest('.cm-editor')) continue;
    if (vl.querySelector && vl.querySelector('.vline')) continue;
    var r = vl.getBoundingClientRect();
    var s = parseInt(vl.getAttribute('data-line-start'), 10);
    var e = parseInt(vl.getAttribute('data-line-end'), 10);
    if (isNaN(s) || isNaN(e) || r.height <= 0) continue;

    // Fast path: non-wrapped single-line .vline needs zero child getClientRects() calls.
    if (r.height <= singleLineMaxH) {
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
      continue;
    }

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

  lines.forEach(function(line) {
    var box = line.el.getBoundingClientRect();
    line.boxLeft = (box.left - pageRect.left) / scale;
    line.boxRight = (box.right - pageRect.left) / scale;
  });
  return lines;
};

// Whether `offset` is between a backslash that is not drawn and the character
// it escapes. The caret never rests there: the two are one character.
TypstBidirectionalCursor.prototype.isInsideEscape = function(offset) {
  var src = this.getSource ? this.getSource() : '';
  if (!(offset > 0) || src[offset - 1] !== '\\') return false;
  var starts = false;
  for (var i = 0; i < this.segments.length; i++) {
    var seg = this.segments[i];
    if (seg.start < offset && seg.end >= offset) return false;
    if (seg.start === offset && seg.kind === 'run') starts = true;
  }
  return starts;
};

TypstBidirectionalCursor.prototype.sourceToVisualPosition = function(offset) {
  if (this.isInsideEscape(offset + 1)) offset++;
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
        var nextIsBreak = nextSeg.kind === 'softbreak' || (nextSeg.el && nextSeg.el.classList && nextSeg.el.classList.contains('t-softbreak'));
        if (nextIsBreak) {
          chosen = seg;
        } else if (seg.kind === 'run' && (nextSeg.kind === 'bracket-close' || nextSeg.kind === 'pill')) {
          chosen = seg;
        } else if (seg.kind === 'bracket-open' && (nextSeg.kind === 'run' || nextSeg.kind === 'pill')) {
          chosen = nextSeg;
        } else if (seg.kind !== 'chip-inner' && nextSeg.kind !== 'bracket-close') {
          var nextRect = nextSeg.el && nextSeg.el.getBoundingClientRect ? nextSeg.el.getBoundingClientRect() : null;
          if (!nextRect || nextRect.height > 1 || nextSeg.kind === 'pill') {
            chosen = nextSeg;
          }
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

  // What a closed chip stands for is not drawn, so its place is the chip's own;
  // one that is not shown at all lends the place of the closest block that is.
  var chip = chosen && this.regionAt && chosen.block && chosen.block.classList.contains('is-chip') && !chosen.block.classList.contains('is-open') ? chosen.block : null;
  if (chip) {
    var shown = function(el) {
      var r = el.getBoundingClientRect();
      return r.height > 1 && r.width > 0 ? r : null;
    };
    var box = shown(chip);
    var isAfter = offset >= chip._blockStart + (chip._chipLength || 1);
    for (var up = chip.previousElementSibling; !box && up; up = up.previousElementSibling) { box = shown(up); isAfter = true; }
    for (var down = chip.nextElementSibling; !box && down; down = down.nextElementSibling) { box = shown(down); isAfter = false; }
    if (box) {
      clientX = isAfter ? box.right : box.left;
      height = Math.min(box.height, defLineH);
      clientY = isAfter ? box.bottom - height : box.top;
    }
  } else if (chosen) {
    var getHostVlineRect = function(el) {
      var vlineHost = el && el.closest ? el.closest('.vline') : null;
      return vlineHost && vlineHost.getBoundingClientRect ? vlineHost.getBoundingClientRect() : null;
    };
    var isUsableRect = function(r) {
      return Boolean(r && r.height > 1 && !(r.left === 0 && r.top === 0 && r.width === 0));
    };
    var resolveEmptyElRect = function(el) {
      var elR = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (isUsableRect(elR)) return { rect: elR, isExact: true };
      var prevEl = el && el.previousElementSibling;
      var prevR = prevEl && prevEl.getBoundingClientRect ? prevEl.getBoundingClientRect() : null;
      if (isUsableRect(prevR)) {
        return { rect: { left: prevR.right, right: prevR.right, top: prevR.top, bottom: prevR.bottom, height: prevR.height }, isExact: false };
      }
      var nextEl = el && el.nextElementSibling;
      var nextR = nextEl && nextEl.getBoundingClientRect ? nextEl.getBoundingClientRect() : null;
      if (isUsableRect(nextR)) {
        return { rect: { left: nextR.left, right: nextR.left, top: nextR.top, bottom: nextR.bottom, height: nextR.height }, isExact: false };
      }
      var parentEl = el && el.parentElement;
      if (parentEl && (!parentEl.classList || !parentEl.classList.contains('vline'))) {
        var parR = parentEl.getBoundingClientRect ? parentEl.getBoundingClientRect() : null;
        if (isUsableRect(parR)) {
          var padL = 0;
          if (typeof getComputedStyle === 'function') {
            padL = parseFloat(getComputedStyle(parentEl).paddingLeft) || 0;
          }
          var xAnchor = parR.left + padL;
          return { rect: { left: xAnchor, right: xAnchor, top: parR.top, bottom: parR.bottom, height: parR.height }, isExact: false };
        }
      }
      var hostR = getHostVlineRect(el);
      if (isUsableRect(hostR)) return { rect: hostR, isExact: false };
      return null;
    };
    var applyRectFallback = function(el, fallbackRight) {
      var resolved = resolveEmptyElRect(el);
      if (!resolved || !resolved.rect) return;
      var r = resolved.rect;
      clientX = (fallbackRight && resolved.isExact && r.width > 0) ? r.right : r.left;
      clientY = r.top;
      var rawH = r.height || defLineH;
      height = resolved.isExact ? rawH : Math.min(rawH, defLineH * 1.45);
    };
    if ((chosen.kind === 'run' || chosen.kind === 'chip-inner') && chosen.textNode) {
      var nodeVal = chosen.textNode.nodeValue || '';
      var localOff = Math.max(0, Math.min(nodeVal.length, offset - chosen.start));
      if (nodeVal.length === 0) {
        applyRectFallback(chosen.el, false);
      } else if (localOff > 0 && localOff === nodeVal.length && nodeVal[localOff - 1] !== '\n') {
        this._sharedRange.setStart(chosen.textNode, localOff - 1);
        this._sharedRange.setEnd(chosen.textNode, localOff);
        var endRects = this._sharedRange.getClientRects();
        var lastEr = endRects.length > 0 ? endRects[endRects.length - 1] : null;
        if (isUsableRect(lastEr)) {
          clientX = lastEr.right;
          clientY = lastEr.top;
          height = lastEr.height || defLineH;
        } else {
          applyRectFallback(chosen.el, true);
        }
      } else if (localOff < nodeVal.length) {
        this._sharedRange.setStart(chosen.textNode, localOff);
        this._sharedRange.setEnd(chosen.textNode, localOff + 1);
        var charRects = this._sharedRange.getClientRects();
        if (isUsableRect(charRects[0])) {
          clientX = charRects[0].left;
          clientY = charRects[0].top;
          height = charRects[0].height || defLineH;
        } else {
          applyRectFallback(chosen.el, false);
        }
      } else {
        applyRectFallback(chosen.el, false);
      }
    } else {
      var elRect = chosen.el.getBoundingClientRect ? chosen.el.getBoundingClientRect() : null;
      if (isUsableRect(elRect)) {
        if (chosen.end > chosen.start) {
          var frac = Math.max(0, Math.min(1, (offset - chosen.start) / (chosen.end - chosen.start)));
          clientX = elRect.left + frac * elRect.width;
        } else {
          clientX = elRect.left;
        }
        clientY = elRect.top;
        height = elRect.height || defLineH;
      } else {
        applyRectFallback(chosen.el, false);
      }
    }
  }

  var pageModelW = (this.pageEl && this.pageEl.offsetWidth) || EditorConfig.page.widthPx;
  var y = (clientY - pageRect.top) / scale;
  var x = (clientX - pageRect.left) / scale;
  if (!Number.isFinite(x) || x < -4) x = EditorConfig.page.paddingH;
  if (x > pageModelW - 2) x = pageModelW - 2;
  if (!Number.isFinite(y) || y < 0) y = EditorConfig.page.paddingV;
  var unscaledH = Number.isFinite(height) && height > 0 ? (height / scale) : EditorConfig.hitTest.defaultLineHeightPx;
  var caretMidModelY = y + unscaledH / 2;

  var self = this;

  return {
    x: x,
    y: y,
    height: Math.min(EditorConfig.hitTest.caretMaxHeightPx, Math.max(EditorConfig.hitTest.caretMinHeightPx, unscaledH)),
    clientX: clientX,
    clientY: clientY,
    // Worked out only for those who ask: it needs every line measured.
    get vlineIndex() {
      var lines = self.visualLines;
      var vlineIdx = 0;
      var bestScore = Infinity;
      for (var j = 0; j < lines.length; j++) {
        var inRange = offset >= lines[j].start && offset <= lines[j].end;
        var score = Math.abs(lines[j].midY - caretMidModelY) + (inRange ? 0 : 10000) + Math.max(0, lines[j].left - x - 2, x - lines[j].right - 2);
        if (score < bestScore) {
          bestScore = score;
          vlineIdx = j;
        }
      }
      return vlineIdx;
    }
  };
};

TypstBidirectionalCursor.prototype.visualToSourcePosition = function(clientX, clientY) {
  var offset = this._hitTest(clientX, clientY);
  return this.isInsideEscape(offset) ? offset - 1 : offset;
};

// The code shown as one line on the page, as { el, start, end }.
TypstBidirectionalCursor.prototype.closedChips = function() {
  if (!this.regionAt) return [];
  return Array.from(this.contentEl.querySelectorAll(':scope > .is-chip:not(.is-open)')).map(function(el) {
    return { el: el, start: el._blockStart, end: el._blockStart + (el._chipLength || 0) };
  });
};

// The drawn thing (an equation, a citation, a call) that `offset` lies inside,
// as { start, end }. With `touching`, one that is a block of its own counts from
// edge to edge.
TypstBidirectionalCursor.prototype.pillAround = function(offset, touching) {
  for (var i = 0; i < this.segments.length; i++) {
    var seg = this.segments[i];
    if (seg.kind !== 'pill') continue;
    var isPiece = seg.el.hasAttribute('data-whole-start');
    var start = isPiece ? Number(seg.el.getAttribute('data-whole-start')) : seg.start;
    var end = isPiece ? Number(seg.el.getAttribute('data-whole-end')) : seg.end;
    if (offset > start && offset < end) return { start: start, end: end };
    if (touching && seg.el.tagName === 'DIV' && offset >= start && offset <= end) return { start: start, end: end };
  }
  var chip = this.closedChips().find(function(c) { return offset > c.start && offset < c.end; });
  return chip ? { start: chip.start, end: chip.end } : null;
};

// Drawings are selected whole: anywhere on one maps to a single place in its
// source, which would leave it out or cut it in half. A selection within just
// one of them stays as it is.
TypstBidirectionalCursor.prototype.snapSelection = function(anchor, head) {
  if (anchor === head) return { anchor: anchor, head: head };
  var from = this.pillAround(anchor);
  var to = this.pillAround(head, true);
  if (from && to && from.start === to.start) return { anchor: anchor, head: head };
  var forward = head > anchor;
  return {
    anchor: from ? (forward ? from.start : from.end) : anchor,
    head: to ? (forward ? to.end : to.start) : head,
  };
};

// Where a selection dragged to this point ends. Unlike a click it can take in
// the code on the way, and all there is before the first line.
TypstBidirectionalCursor.prototype.dragTarget = function(clientX, clientY, target) {
  var chip = this.regionAt && target && target.closest && target.closest('.is-chip.is-inline:not(.is-open)');
  if (chip) return chip._blockStart + 1;
  var first = this.visualLines[0];
  var at = this.clientToModel(clientX, clientY);
  if (first && at.y < first.top - 4 && (!this.regionAt || this.regionAt(at.x, at.y).key === first.region.key)) return 0;
  return this.visualToSourcePosition(clientX, clientY);
};

TypstBidirectionalCursor.prototype._hitTest = function(clientX, clientY) {
  if (this.visualLines.length === 0) return 0;

  var modelPt = this.clientToModel(clientX, clientY);
  var modelY = modelPt.y;
  var pageRect = modelPt.pageRect;
  var scale = modelPt.scale;
  var tolModel = EditorConfig.hitTest.pillBoxTolerancePx / scale;

  var candidateLines = [];
  var bestYDist = Infinity;
  // Only lines of the column under the pointer, if it has any.
  var pool = this.visualLines;
  if (this.regionAt) {
    var column = this.regionAt(modelPt.x, modelY);
    var middle = (column.left + column.right) / 2;
    var over = pool.filter(function(line) { return line.boxLeft <= middle && line.boxRight >= middle; });
    if (over.length) pool = over;
    // On the page under the pointer, if there is any text there.
    var here = pool.filter(function(line) { return line.region.key === column.key; });
    if (here.length) pool = here;
    // Open code can lie beside the text.
    var direct = this.visualLines.filter(function(line) {
      return line.aside && modelPt.x >= line.boxLeft && modelPt.x <= line.boxRight && modelY >= line.top && modelY <= line.bottom;
    });
    if (direct.length) pool = direct;
  }
  // A press beside open code is for the text around it, however near.
  if (this.openBlock) {
    var openBlock = this.openBlock;
    var around = pool.filter(function(line) { return !openBlock.contains(line.el); });
    if (around.length) pool = around;
  }
  for (var i = 0; i < pool.length; i++) {
    var vl = pool[i];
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

  // Text on another visual row can only win when the clicked row has none, so
  // its characters are not measured unless it comes to that.
  var self = this;
  var offRow = [];
  var isOnRow = function(seg) {
    if (!seg.textNode || !seg.el.getClientRects) return true;
    var rects = seg.el.getClientRects();
    if (!rects.length) return true;
    for (var i = 0; i < rects.length; i++) {
      if (rowCheckY >= rects[i].top - tol && rowCheckY <= rects[i].bottom + tol) return true;
    }
    return false;
  };
  var charRect = function(seg, at) {
    self._sharedRange.setStart(seg.textNode, at);
    self._sharedRange.setEnd(seg.textNode, at + 1);
    var rects = self._sharedRange.getClientRects();
    return rects.length ? rects[rects.length - 1] : null;
  };
  // First character of a run that could be on the clicked row.
  var firstOnRow = function(seg, len) {
    var lo = 0;
    var hi = len;
    while (hi - lo > 24) {
      var mid = (lo + hi) >> 1;
      var r = charRect(seg, mid);
      if (!r || r.height <= 0) return lo;
      if (r.bottom + tol < rowCheckY) lo = mid;
      else hi = mid;
    }
    return lo;
  };

  var candidates = this.segments.filter(function(seg) {
    return seg.end >= targetLine.start && seg.start <= targetLine.end && targetLine.el.contains(seg.el);
  });
  for (var sIdx = 0; sIdx < candidates.length || (bestDist >= 10000 && offRow.length); sIdx++) {
    if (sIdx === candidates.length) {
      candidates = candidates.concat(offRow);
      offRow = [];
    }
    var seg = candidates[sIdx];
    var rowKnown = sIdx < candidates.length && !seg._offRow;
    if (rowKnown && !isOnRow(seg)) { offRow.push(Object.assign({}, seg, { _offRow: true })); continue; }

    if ((seg.kind === 'run' || seg.kind === 'chip-inner') && seg.textNode) {
      var txt = seg.textNode.nodeValue || '';
      var len = txt.length;
      var isChip = seg.kind === 'chip-inner';
      if (len === 0) {
        var emptyRect = seg.el.getBoundingClientRect ? seg.el.getBoundingClientRect() : null;
        if (!emptyRect || emptyRect.height <= 1) {
          var prevSib = seg.el.previousElementSibling;
          var prevSibR = prevSib && prevSib.getBoundingClientRect ? prevSib.getBoundingClientRect() : null;
          var parEl = seg.el.parentElement;
          var parR = parEl && parEl.getBoundingClientRect ? parEl.getBoundingClientRect() : null;
          if (prevSibR && prevSibR.height > 1) {
            emptyRect = { left: prevSibR.right, top: prevSibR.top, bottom: prevSibR.bottom };
          } else if (parR && parR.height > 1) {
            var pPad = (typeof getComputedStyle === 'function') ? (parseFloat(getComputedStyle(parEl).paddingLeft) || 0) : 0;
            emptyRect = { left: parR.left + pPad, top: parR.top, bottom: parR.bottom };
          }
        }
        if (emptyRect) {
          considerCandidate(seg.start, emptyRect.left, emptyRect.top, emptyRect.bottom, isChip);
        }
      } else {
        for (var k = rowKnown ? firstOnRow(seg, len) : 0; k < len; k++) {
          this._sharedRange.setStart(seg.textNode, k);
          this._sharedRange.setEnd(seg.textNode, k + 1);
          var cRects = this._sharedRange.getClientRects();
          if (rowKnown && cRects.length && cRects[0].height > 0 && cRects[0].top - tol > rowCheckY) break;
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
      var withinPillY = rowCheckY >= pillRect.top && rowCheckY <= pillRect.bottom;
      var withinPillX = clientX >= pillRect.left && clientX <= pillRect.right;
      if (withinPillY && withinPillX && seg.el.getAttribute) {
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

var MATH_UNICODE_TO_TYPST = {
  'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ϵ': 'epsilon',
  'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'ϑ': 'theta', 'ι': 'iota', 'κ': 'kappa',
  'λ': 'lambda', 'μ': 'mu', 'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'ϖ': 'pi',
  'ρ': 'rho', 'ϱ': 'rho', 'σ': 'sigma', 'ς': 'sigma', 'τ': 'tau', 'υ': 'upsilon',
  'φ': 'phi', 'ϕ': 'phi', 'χ': 'chi', 'ψ': 'psi', 'ω': 'omega',
  'Γ': 'Gamma', 'Δ': 'Delta', 'Θ': 'Theta', 'Λ': 'Lambda', 'Ξ': 'Xi', 'Π': 'Pi',
  'Σ': 'Sigma', 'Υ': 'Upsilon', 'Φ': 'Phi', 'Ψ': 'Psi', 'Ω': 'Omega',
  '∑': 'sum', '∏': 'prod', '∫': 'integral', '∮': 'integral.cont', '∞': 'infinity',
  '≤': '<=', '≥': '>=', '≠': '!=', '≈': 'approx', '≡': 'equiv',
  '×': 'times', '·': 'dot', '−': '-', '÷': '/', '±': 'plus.minus', '∓': 'minus.plus',
  '→': '->', '←': '<-', '⇒': '=>', '⇐': '<=', '⇔': '<=>', '↦': '|->',
  '∈': 'in', '∉': 'in.not', '⊂': 'subset', '⊆': 'subset.eq', '∪': 'union', '∩': 'sect',
  '∧': 'and', '∨': 'or', '¬': 'not', '∀': 'forall', '∃': 'exists',
  '∂': 'diff', '∇': 'nabla', '√': 'sqrt', '∅': 'nothing', '∘': 'circle.small', '⋯': 'dots.c', '…': '...'
};

var MATH_SYMBOL_ALIASES = {
  'int': '∫', 'integral': '∫', 'oo': '∞', 'inf': '∞', 'infinity': '∞',
  'pm': '±', 'mp': '∓', 'dots': '...', 'cdots': '⋯', 'partial': '∂',
  'backslash': '\\', 'slash': '/', 'arrow.r': '→', 'arrow.l': '←',
  'arrow.r.double': '⇒', 'lt.eq': '<=', 'gt.eq': '>=', 'tilde': '~'
};

var MATH_STRUCTURAL_FNS = {
  frac: true, binom: true, vec: true, mat: true, cases: true, lr: true,
  abs: true, norm: true, floor: true, ceil: true, sqrt: true, root: true,
  hat: true, tilde: true, bar: true, acute: true, grave: true, dot: true, ddot: true,
  bold: true, italic: true, cal: true, bb: true, upright: true, serif: true,
  sans: true, mono: true, frak: true, op: true, limits: true, scripts: true,
  display: true, inline: true, script: true, sscript: true, cancel: true,
  overline: true, underline: true, overbrace: true, underbrace: true,
  overset: true, underset: true, stack: true, accent: true, attach: true, stretch: true
};

function normalizeGlyphText(rawText) {
  if (!rawText) return '';
  var norm = String(rawText).replace(/\u00a0/g, ' ').normalize('NFKD').trim();
  // Strip combining accents stacked on glyphs (e.g., from hat/tilde/dot)
  norm = norm.replace(/[\u0300-\u036f]/g, '');
  return norm;
}

function tokenizeMathSourceUnits(mathSrc, mathStart) {
  var units = [];
  var i = 0;
  var len = mathSrc.length;
  var twoOps = ['|->', '<=>', '->' , '<-', '=>', '<=', '>=', '!=', '==', ':='];

  while (i < len) {
    var ch = mathSrc[i];
    if (/\s/.test(ch) || ch === '_' || ch === '^' || ch === '&' || ch === '\\') {
      i++;
      continue;
    }
    if (ch === '/' && mathSrc[i + 1] === '/') {
      var nl = mathSrc.indexOf('\n', i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '"') {
      var qStart = i + 1;
      var qEnd = qStart;
      while (qEnd < len && mathSrc[qEnd] !== '"') {
        if (mathSrc[qEnd] === '\\' && qEnd + 1 < len) qEnd += 2;
        else qEnd++;
      }
      for (var qi = qStart; qi < qEnd; qi++) {
        if (/\s/.test(mathSrc[qi])) continue;
        units.push({ start: mathStart + qi, end: mathStart + qi + 1, matchKey: mathSrc[qi] });
      }
      i = Math.min(len, qEnd + 1);
      continue;
    }
    var matchedOp = '';
    for (var oi = 0; oi < twoOps.length; oi++) {
      if (mathSrc.startsWith(twoOps[oi], i)) {
        matchedOp = twoOps[oi];
        break;
      }
    }
    if (matchedOp) {
      units.push({ start: mathStart + i, end: mathStart + i + matchedOp.length, matchKey: matchedOp });
      i += matchedOp.length;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      var wordStart = i;
      while (i < len && /[a-zA-Z0-9.]/.test(mathSrc[i])) i++;
      var word = mathSrc.slice(wordStart, i).replace(/\.+$/, '');
      if (i > wordStart + word.length) i = wordStart + word.length;
      var lookWs = i;
      while (lookWs < len && /\s/.test(mathSrc[lookWs])) lookWs++;
      var isFnCall = mathSrc[lookWs] === '(';
      if (isFnCall && MATH_STRUCTURAL_FNS[word]) {
        // Wrapper functions like frac(...) do not emit their own text glyph
        continue;
      }
      var isSingleGlyphSym = false;
      for (var gk in MATH_UNICODE_TO_TYPST) {
        if (MATH_UNICODE_TO_TYPST[gk] === word) {
          isSingleGlyphSym = true;
          break;
        }
      }
      if (MATH_SYMBOL_ALIASES[word] || isSingleGlyphSym || word.length === 1) {
        units.push({ start: mathStart + wordStart, end: mathStart + i, matchKey: word });
      } else {
        // Rendered letter-by-letter (e.g. sin, optv, ker, im)
        for (var wi = 0; wi < word.length; wi++) {
          units.push({
            start: mathStart + wordStart + wi,
            end: mathStart + wordStart + wi + 1,
            matchKey: word[wi]
          });
        }
      }
      continue;
    }
    if (/[0-9]/.test(ch)) {
      units.push({ start: mathStart + i, end: mathStart + i + 1, matchKey: ch });
      i++;
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === '{' || ch === '}' || ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '=' || ch === '<' || ch === '>' || ch === '|' || ch === ':' || ch === '!' || ch === '\'' || ch === '.') {
      // Commas inside frac(a, b) or args are structural, not visible glyphs, unless rendered literally
      units.push({
        start: mathStart + i,
        end: mathStart + i + 1,
        matchKey: ch,
        optional: ch === ',' || ch === '(' || ch === ')'
      });
      i++;
      continue;
    }
    units.push({ start: mathStart + i, end: mathStart + i + 1, matchKey: ch });
    i++;
  }
  return units;
}

function glyphMatchesUnit(normGlyph, unitKey) {
  if (!normGlyph || !unitKey) return false;
  if (normGlyph === unitKey) return true;
  var mapped = MATH_UNICODE_TO_TYPST[normGlyph];
  if (mapped && (mapped === unitKey || unitKey.indexOf(mapped + '.') === 0)) return true;
  if (MATH_SYMBOL_ALIASES[unitKey] === normGlyph) return true;
  if (normGlyph === '−' && unitKey === '-') return true;
  if (normGlyph === '∗' && unitKey === '*') return true;
  if (normGlyph === '⁄' && unitKey === '/') return true;
  if (unitKey === 'in' && normGlyph === '∈') return true;
  if (unitKey === 'pi' && normGlyph === 'π') return true;
  return false;
}

function alignMathGlyphsToSource(boxes, mathSrc, mathStart, chosenBoxIdx, clientX) {
  var glyphIndices = [];
  for (var i = 0; i < boxes.length; i++) {
    var norm = normalizeGlyphText(boxes[i].text);
    if (norm) glyphIndices.push({ boxIdx: i, norm: norm });
  }
  if (glyphIndices.length === 0) return null;

  var units = tokenizeMathSourceUnits(mathSrc, mathStart);
  if (units.length === 0) return null;

  var G = glyphIndices.length;
  var U = units.length;
  // Lightweight Needleman-Wunsch DP alignment between SVG glyphs (DOM order) and math tokens
  var cols = U + 1;
  var dp = new Int32Array((G + 1) * cols);
  for (var gi = 1; gi <= G; gi++) dp[gi * cols] = -gi;
  for (var ui = 1; ui <= U; ui++) dp[ui] = 0;

  for (var g = 1; g <= G; g++) {
    var gNorm = glyphIndices[g - 1].norm;
    for (var u = 1; u <= U; u++) {
      var uKey = units[u - 1].matchKey;
      var matched = glyphMatchesUnit(gNorm, uKey);
      var diag = dp[(g - 1) * cols + (u - 1)] + (matched ? 10 : -4);
      var skipG = dp[(g - 1) * cols + u] - 2;
      var skipU = dp[g * cols + (u - 1)] - (units[u - 1].optional ? 0 : 1);
      dp[g * cols + u] = Math.max(diag, skipG, skipU);
    }
  }

  var matchedUnitForBox = {};
  var matchedCount = 0;
  var curG = G;
  var curU = U;
  while (curG > 0 && curU > 0) {
    var curScore = dp[curG * cols + curU];
    var isMatch = glyphMatchesUnit(glyphIndices[curG - 1].norm, units[curU - 1].matchKey);
    if (isMatch && curScore === dp[(curG - 1) * cols + (curU - 1)] + 10) {
      matchedUnitForBox[glyphIndices[curG - 1].boxIdx] = units[curU - 1];
      matchedCount++;
      curG--;
      curU--;
    } else if (curScore === dp[curG * cols + (curU - 1)] - (units[curU - 1].optional ? 0 : 1)) {
      curU--;
    } else {
      curG--;
    }
  }

  if (matchedCount === 0) return null;

  var directUnit = matchedUnitForBox[chosenBoxIdx];
  if (directUnit) {
    var b = boxes[chosenBoxIdx];
    return clientX <= b.midX ? directUnit.start : directUnit.end;
  }

  // If clicked a structural shape (e.g. fraction bar) or accent without .tsel match, interpolate nearest matched glyphs
  var prevUnit = null;
  for (var p = chosenBoxIdx - 1; p >= 0; p--) {
    if (matchedUnitForBox[p]) { prevUnit = matchedUnitForBox[p]; break; }
  }
  var nextUnit = null;
  for (var n = chosenBoxIdx + 1; n < boxes.length; n++) {
    if (matchedUnitForBox[n]) { nextUnit = matchedUnitForBox[n]; break; }
  }
  if (prevUnit && nextUnit) return Math.round((prevUnit.end + nextUnit.start) / 2);
  if (prevUnit) return prevUnit.end;
  if (nextUnit) return nextUnit.start;
  return null;
}

function mapSvgBandTselToSource(bandItems, contentSlice, contentS, clientX) {
  if (!bandItems || bandItems.length === 0 || !contentSlice) return null;
  var sorted = bandItems.slice().sort(function(a, b) { return a.left - b.left; });
  var textParts = [];
  var charBoxes = [];
  var prevRight = null;
  for (var i = 0; i < sorted.length; i++) {
    var it = sorted[i];
    if (!it.text) continue;
    var norm = it.text.replace(/\u00a0/g, ' ');
    var h = Math.max(6, it.bottom - it.top);
    if (prevRight !== null && (it.left - prevRight) > h * 0.28) {
      textParts.push(' ');
      charBoxes.push({ midX: (prevRight + it.left) / 2, isSpace: true });
    }
    var chars = Array.from(norm);
    var cw = (it.right - it.left) / Math.max(1, chars.length);
    for (var ci = 0; ci < chars.length; ci++) {
      textParts.push(chars[ci]);
      charBoxes.push({ left: it.left + ci * cw, right: it.left + (ci + 1) * cw, midX: it.left + (ci + 0.5) * cw });
    }
    prevRight = it.right;
  }
  var bandStr = textParts.join('').trim();
  if (bandStr.length < 3) return null;

  var hitPos = contentSlice.indexOf(bandStr);
  if (hitPos === -1) {
    // Retry with normalized whitespace comparison
    var compactBand = bandStr.replace(/\s+/g, ' ');
    var firstWord = compactBand.split(' ').filter(function(w) { return w.length >= 3; })[0];
    if (firstWord) {
      var wPos = contentSlice.indexOf(firstWord);
      if (wPos !== -1 && contentSlice.indexOf(firstWord, wPos + 1) === -1) {
        hitPos = wPos;
      }
    }
  }
  if (hitPos === -1) return null;

  var matchLen = Math.min(bandStr.length, contentSlice.length - hitPos);
  var cIdx = 0;
  for (var bi = 0; bi < charBoxes.length; bi++) {
    if (clientX >= charBoxes[bi].midX) cIdx = bi + 1;
    else break;
  }
  var clampedOff = Math.min(matchLen, Math.max(0, cIdx));
  return contentS + hitPos + clampedOff;
}

TypstBidirectionalCursor.prototype.mapRenderedSvgClickToSource = function(svgEl, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  if (!svgEl || !svgEl._fullSvg) return this._mapSvgClick(svgEl, segStart, segEnd, clientX, clientY, rawSource, pageIdx);
  // The drawing on the page has its letters merged: put the full one in its
  // place for as long as it takes to measure it.
  var full = svgEl._fullSvg();
  svgEl.replaceWith(full);
  try {
    return this._mapSvgClick(full, segStart, segEnd, clientX, clientY, rawSource, pageIdx);
  } finally {
    full.replaceWith(svgEl);
  }
};

TypstBidirectionalCursor.prototype._mapSvgClick = function(svgEl, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  var s = parseInt(segStart, 10) || 0;
  var e = parseInt(segEnd, 10) || s;
  if (e <= s || !svgEl) return s;

  var scale = this.scale || 1;
  var svgRect = svgEl.getBoundingClientRect();
  var isMathSvg = Boolean(typeof pageIdx !== 'number' && svgEl.closest && svgEl.closest('.typ-math-rendered'));
  var textGlyphs = svgEl.querySelectorAll(
    isMathSvg ? 'g.typst-text use, g.typst-text path, text, use' : 'g.typst-text use, g.typst-text path, text'
  );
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
    var gText = '';
    var parentGt = gn.closest ? gn.closest('g.typst-text') : null;
    if (parentGt && parentGt.querySelector) {
      var tselEl = parentGt.querySelector('.tsel');
      if (tselEl) gText = (tselEl.textContent || '').replace(/\u00a0/g, ' ');
    } else if (gn.tagName && gn.tagName.toLowerCase() === 'text') {
      gText = gn.textContent || '';
    }
    boxes.push({
      left: br.left,
      right: br.right,
      top: br.top,
      bottom: br.bottom,
      midX: (br.left + br.right) / 2,
      midY: (br.top + br.bottom) / 2,
      text: gText,
      boxIndex: boxes.length
    });
  }

  var chosenBoxIdx = -1;
  var bestBoxDist = Infinity;
  for (var bi = 0; bi < boxes.length; bi++) {
    var bx = boxes[bi];
    var bdx = clientX < bx.left ? bx.left - clientX : (clientX > bx.right ? clientX - bx.right : 0);
    var bdy = clientY < bx.top ? bx.top - clientY : (clientY > bx.bottom ? clientY - bx.bottom : 0);
    var bd = Math.hypot(bdx, bdy * 1.4);
    if (bd < bestBoxDist) {
      bestBoxDist = bd;
      chosenBoxIdx = bi;
    }
  }

  if (isMathSvg && chosenBoxIdx !== -1 && rawSource) {
    var rawMathFull = rawSource.slice(s, e);
    var mathInnerS = s;
    var mathInnerE = e;
    if (rawMathFull.startsWith('$') && rawMathFull.endsWith('$') && rawMathFull.length >= 2) {
      mathInnerS = s + 1;
      mathInnerE = e - 1;
    }
    var alignedOff = alignMathGlyphsToSource(
      boxes,
      rawSource.slice(mathInnerS, mathInnerE),
      mathInnerS,
      chosenBoxIdx,
      clientX
    );
    if (alignedOff !== null) {
      return Math.max(s, Math.min(e, alignedOff));
    }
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
    var rowItems = cluster.items.slice().sort(function(a, b) { return a.left - b.left; });
    if (isPseudo && rowItems.length > 1) {
      var gutterCutoff = svgRect.left + 26 * scale;
      var withoutGutter = rowItems.filter(function(it) { return it.right > gutterCutoff; });
      if (withoutGutter.length > 0) rowItems = withoutGutter;
    }
    var rowLeft = rowItems[0].left;
    var rowRight = rowItems[rowItems.length - 1].right;
    for (var ri = 1; ri < rowItems.length; ri++) {
      if (rowItems[ri].right > rowRight) rowRight = rowItems[ri].right;
    }
    var rowWidth = Math.max(1, rowRight - rowLeft);
    var spatialFrac = Math.max(0, Math.min(1, (clientX - rowLeft) / rowWidth));

    // Merge stacked horizontal columns (fractions, accents, super/subscripts) so they don't skew glyph index
    var cols = [];
    for (var gi = 0; gi < rowItems.length; gi++) {
      var it = rowItems[gi];
      var lastCol = cols.length ? cols[cols.length - 1] : null;
      var overlap = lastCol ? Math.min(lastCol.right, it.right) - Math.max(lastCol.left, it.left) : -1;
      var minW = lastCol ? Math.max(1, Math.min(lastCol.right - lastCol.left, it.right - it.left)) : 1;
      if (lastCol && (overlap > minW * 0.6 || Math.abs(((lastCol.left + lastCol.right) / 2) - it.midX) <= 3 * scale)) {
        lastCol.left = Math.min(lastCol.left, it.left);
        lastCol.right = Math.max(lastCol.right, it.right);
      } else {
        cols.push({ left: it.left, right: it.right });
      }
    }

    var boundaryIdx = 0;
    for (var ci = 0; ci < cols.length; ci++) {
      var colMid = (cols[ci].left + cols[ci].right) / 2;
      if (clientX >= colMid) {
        boundaryIdx = ci + 1;
      } else {
        break;
      }
    }
    var glyphFrac = Math.max(0, Math.min(1, boundaryIdx / Math.max(1, cols.length)));
    if (cols.length === 1) return boundaryIdx;
    return cols.length >= 3 ? (glyphFrac * 0.7 + spatialFrac * 0.3) : (glyphFrac * 0.5 + spatialFrac * 0.5);
  };

  var wasmBridge = TypstBidirectionalCursor.wasmBridge;
  if (typeof pageIdx === 'number' && wasmBridge && wasmBridge.svgAnchorPoints && wasmBridge.svgAnchorPoints.length > 0 && svgRect.width > 0 && svgRect.height > 0) {
    var vb = (svgEl.getAttribute('viewBox') || '').trim().split(/\s+/);
    var vbW = vb.length === 4 ? parseFloat(vb[2]) : wasmBridge.pageWidthPt;
    var vbH = vb.length === 4 ? parseFloat(vb[3]) : wasmBridge.pageHeightPt;
    var clickXPt = ((clientX - svgRect.left) / svgRect.width) * vbW;
    var clickYPt = ((clientY - svgRect.top) / svgRect.height) * vbH;

    var pageNum = pageIdx + 1;
    var pageAnchors = wasmBridge.svgAnchorPoints.filter(function(a) { return a.p === pageNum; });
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

  // For equations, combine glyphs across the entire visual row so wide operator gaps
  // or super/subscripts don't collapse hxFrac onto a single tiny sub-cluster.
  var srcLines = slice.split('\n');
  if (isMathSvg && boxes.length > 0) {
    if (srcLines.length <= 1) {
      hxFrac = computeClusterFrac({ items: boxes }, false);
    } else {
      var mathRowTol = Math.max(EditorConfig.hitTest.rowGroupTolerancePx * scale, 10 * scale);
      var bandItems = [];
      for (var bi = 0; bi < boxes.length; bi++) {
        if (Math.abs(boxes[bi].midY - chosenCluster.midY) <= mathRowTol) {
          bandItems.push(boxes[bi]);
        }
      }
      if (bandItems.length > 0) {
        hxFrac = computeClusterFrac({ items: bandItems }, false);
      }
    }
  } else if (clusters.length > 1 && diagTargets.length < 2) {
    var rowItemsAll = [];
    for (var rc = 0; rc < clusters.length; rc++) {
      if (clusters[rc].bandIndex === bestBandIdx) {
        for (var rci = 0; rci < clusters[rc].items.length; rci++) {
          rowItemsAll.push(clusters[rc].items[rci]);
        }
      }
    }
    if (rowItemsAll.length > chosenCluster.items.length) {
      hxFrac = computeClusterFrac({ items: rowItemsAll }, isPseudocode);
    }
  }

  var contentS = s;
  var contentE = e;
  if (typeof pageIdx !== 'number' && !isMathSvg && rawSource && rawSource[s] === '#') {
    var fnCall = TypstBidirectionalTranspiler.matchFunctionCallAt(rawSource, s, e);
    if (fnCall && fnCall.hasBody && fnCall.bodyEnd >= fnCall.bodyStart) {
      contentS = fnCall.bodyStart;
      contentE = fnCall.bodyEnd;
    } else if (fnCall && fnCall.hasArgs && fnCall.argsStr) {
      var quoteHits = [];
      var qRe = /"((?:\\.|[^"\\])*)"/g;
      var qM;
      while ((qM = qRe.exec(fnCall.argsStr)) !== null) {
        quoteHits.push({
          start: fnCall.argsStart + 1 + qM.index + 1,
          end: fnCall.argsStart + 1 + qM.index + 1 + qM[1].length
        });
      }
      if (quoteHits.length === 1 && !/^(?:rgb|luma|font)\b/.test(rawSource.slice(Math.max(s, quoteHits[0].start - 8), quoteHits[0].start))) {
        contentS = quoteHits[0].start;
        contentE = quoteHits[0].end;
      }
    }
  }

  var contentSlice = (rawSource || '').slice(contentS, contentE);
  if (!isMathSvg && chosenCluster && clusters.length > 0) {
    var bandGlyphs = [];
    for (var brc = 0; brc < clusters.length; brc++) {
      if (clusters[brc].bandIndex === bestBandIdx) {
        for (var bri = 0; bri < clusters[brc].items.length; bri++) {
          bandGlyphs.push(clusters[brc].items[bri]);
        }
      }
    }
    var exactBandOff = mapSvgBandTselToSource(bandGlyphs, contentSlice, contentS, clientX);
    if (exactBandOff !== null) {
      return Math.max(s, Math.min(e, exactBandOff));
    }
  }
  var contentLines = contentSlice.split('\n');

  if (contentLines.length > 1) {
    var contentIndices = [];
    var nonEmptyIndices = [];
    for (var idx = 0; idx < contentLines.length; idx++) {
      var trimmedLn = contentLines[idx].trim();
      if (!trimmedLn) continue;
      nonEmptyIndices.push(idx);
      var isWrapper = (
        /^#?(?:layout|pseudocode-list|pseudocode|figure|grid|columns|align|rect|block|quote|showybox|box|pad|text)\s*(?:\([^)]*\))?\s*[\[{]?\s*$/.test(trimmedLn) ||
        /^(?:caption|body|label)\s*:\s*\[?\s*$/.test(trimmedLn) ||
        /^let\s+(?:m\s*=\s*measure|factor\s*=)/.test(trimmedLn) ||
        /^scale\s*\([^)]*\)\s*$/.test(trimmedLn) ||
        /^[\[\]{}(),;]+$/.test(trimmedLn) ||
        /^(?:let\s+body\s*=\s*diagram\s*\(|edge-stroke:|node-stroke:|node-corner-radius:|edge-corner-radius:|mark-scale:|spacing:)/.test(trimmedLn)
      );
      if (!isWrapper) contentIndices.push(idx);
    }
    var targetPool = contentIndices.length > 0
      ? contentIndices
      : (nonEmptyIndices.length > 0 ? nonEmptyIndices : contentLines.map(function(_, idx) { return idx; }));
    var mappedPoolPos = Math.min(
      targetPool.length - 1,
      Math.max(0, Math.round((bestBandIdx / Math.max(1, maxBandIdx)) * (targetPool.length - 1)))
    );
    var lineIdx = targetPool[mappedPoolPos];
    var lineStart = contentS;
    for (var l = 0; l < lineIdx; l++) {
      lineStart += contentLines[l].length + 1;
    }
    var lineStr = contentLines[lineIdx];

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

  if (!isMathSvg && contentE > contentS) {
    var trimmedC = contentSlice.trim();
    var leadPad = contentSlice.indexOf(trimmedC);
    if (leadPad !== -1 && trimmedC.length > 0) {
      var visOffsets = [];
      for (var vi = 0; vi < trimmedC.length; vi++) {
        var vc = trimmedC[vi];
        if (vc === '*' || vc === '_' || vc === '`') continue;
        visOffsets.push(contentS + leadPad + vi);
      }
      if (visOffsets.length > 0) {
        var visIdx = Math.round(hxFrac * visOffsets.length);
        if (visIdx >= visOffsets.length) return contentS + leadPad + trimmedC.length;
        return Math.max(s, Math.min(e, visOffsets[Math.max(0, visIdx)]));
      }
    }
  }

  return Math.max(s, Math.min(e, Math.round(contentS + hxFrac * (contentE - contentS))));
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
    // The text of these lists is not in their code, so there is no letter to find.
    var generated = rawSource && /^#?(?:bibliography|outline)\b/.test(rawSource.slice(s, s + 14));
    if (generated) return s;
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
  this.closedChips().forEach(function(chip) {
    var isSelected = (selections || []).some(function(sel) {
      return sel.anchor !== sel.head && Math.min(sel.anchor, sel.head) < chip.end && Math.max(sel.anchor, sel.head) > chip.start;
    });
    if (chip.el.classList.contains('is-selected') !== isSelected) chip.el.classList.toggle('is-selected', isSelected);
  });
  if (!selections || selections.length === 0) return;

  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var rawRects = [];
  var minDim = EditorConfig.hitTest.rectMinDimensionPx;

  // Where each block is now. The boxes of a fully selected piece are kept
  // relative to its block, so dragging on only measures the two ends.
  var boxes = new Map();
  var boxOf = function(block) {
    var box = boxes.get(block);
    if (!box) {
      var r = block.getBoundingClientRect();
      box = {
        left: (r.left - pageRect.left) / scale,
        top: (r.top - pageRect.top) / scale,
        size: Math.round(r.width / scale) + 'x' + Math.round(r.height / scale * 2)
      };
      boxes.set(block, box);
    }
    return box;
  };
  var shifted = function(rects, dx, dy) {
    return rects.map(function(r) {
      return { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy };
    });
  };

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

      var box = seg.block && overStart === seg.start && overEnd === seg.end ? boxOf(seg.block) : null;
      if (box && seg.boxes && seg.boxes.size === box.size) {
        rawRects.push.apply(rawRects, shifted(seg.boxes.rects, box.left, box.top));
        continue;
      }
      var firstNew = rawRects.length;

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
      if (box) seg.boxes = { size: box.size, rects: shifted(rawRects.slice(firstNew), -box.left, -box.top) };
    }
  }

  if (rawRects.length === 0) return;

  rawRects.sort(function(a, b) {
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.left - b.left;
  });

  var merged = [];
  for (var m = 0; m < rawRects.length; m++) {
    var cur = {
      left: rawRects[m].left,
      top: rawRects[m].top,
      right: rawRects[m].right,
      bottom: rawRects[m].bottom
    };
    var mergedIntoPrev = false;
    // Pieces are sorted from the top, so a match is never far back.
    for (var mi = merged.length - 1; mi >= Math.max(0, merged.length - 60); mi--) {
      var prev = merged[mi];
      var vertOverlap = Math.min(prev.bottom, cur.bottom) - Math.max(prev.top, cur.top);
      var minH = Math.max(1, Math.min(prev.bottom - prev.top, cur.bottom - cur.top));
      var sameRow = (
        (Math.abs(cur.top - prev.top) <= EditorConfig.hitTest.selectionMergeTopPx &&
          Math.abs(cur.bottom - prev.bottom) <= EditorConfig.hitTest.selectionMergeBottomPx) ||
        vertOverlap >= minH * 0.65
      );
      if (sameRow && cur.left <= prev.right + EditorConfig.hitTest.selectionMergeGapX && cur.right >= prev.left - EditorConfig.hitTest.selectionMergeGapX) {
        prev.left = Math.min(prev.left, cur.left);
        prev.right = Math.max(prev.right, cur.right);
        prev.top = Math.min(prev.top, cur.top);
        prev.bottom = Math.max(prev.bottom, cur.bottom);
        mergedIntoPrev = true;
        break;
      }
    }
    if (!mergedIntoPrev) {
      merged.push(cur);
    }
  }

  // Prevent adjacent wrapped lines' selection boxes from overlapping vertically (no double-dark seam)
  for (var rClamp = 1; rClamp < merged.length; rClamp++) {
    var above = merged[rClamp - 1];
    var below = merged[rClamp];
    var xOver = Math.min(above.right, below.right) - Math.max(above.left, below.left);
    if (xOver > 0.5 && below.top < above.bottom) {
      if (above.bottom - below.top <= 4) {
        below.top = above.bottom;
      }
    }
  }

  var frag = document.createDocumentFragment();
  for (var k = 0; k < merged.length; k++) {
    var mr = merged[k];
    var w = Math.max(EditorConfig.hitTest.selectionMinWidthPx, mr.right - mr.left);
    var h = Math.max(EditorConfig.hitTest.selectionMinHeightPx, mr.bottom - mr.top);
    if (h <= 0.5) continue;
    var div = document.createElement('div');
    div.className = 'sel-rect';
    div.style.left = mr.left.toFixed(1) + 'px';
    div.style.top = mr.top.toFixed(1) + 'px';
    div.style.width = w.toFixed(1) + 'px';
    div.style.height = h.toFixed(1) + 'px';
    frag.appendChild(div);
  }
  this.selectionLayerEl.appendChild(frag);
};

TypstBidirectionalCursor.prototype.resetCaretBlink = function() {
  // Two names for the same animation: switching restarts it without forcing
  // the page to be laid out in between.
  this._blink = 1 - this._blink;
  for (var i = 0; i < this._caretEls.length; i++) {
    var caret = this._caretEls[i];
    if (!caret) continue;
    caret.style.opacity = '';
    caret.classList.toggle('blink-again', this._blink === 1);
  }
};

TypstBidirectionalCursor.prototype.renderCarets = function(cursors) {
  if (!cursors || cursors.length === 0) {
    this.caretLayerEl.innerHTML = '';
    this._caretEls = [];
    this._prevCaretCoords = [];
    return;
  }

  // Other views (Preview) clear the caret layer directly; drop carets that
  // are no longer attached or they'd be positioned while invisible.
  for (var d = this._caretEls.length - 1; d >= 0; d--) {
    if (this._caretEls[d].parentNode !== this.caretLayerEl) {
      this._caretEls.splice(d, 1);
      this._prevCaretCoords.splice(d, 1);
    }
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

  // Measure every position first, then move the carets.
  var self = this;
  var positions = cursors.map(function(c) { return self.sourceToVisualPosition(c.head); });
  var moved = false;
  for (var i = 0; i < cursors.length; i++) {
    var pos = positions[i];
    var caret = this._caretEls[i];
    var prev = this._prevCaretCoords[i];
    var newX = +pos.x.toFixed(1);
    var newY = +pos.y.toFixed(1);
    var newH = +pos.height.toFixed(1);

    if (!prev || prev.x !== newX || prev.y !== newY || prev.h !== newH) moved = true;

    caret.style.display = 'block';
    caret.style.visibility = 'visible';
    caret.style.left = newX + 'px';
    caret.style.top = newY + 'px';
    caret.style.height = newH + 'px';

    this._prevCaretCoords[i] = { x: newX, y: newY, h: newH };
  }
  if (moved) this.resetCaretBlink();
};

TypstBidirectionalCursor.prototype.getEquationBoundsAt = function(rawSource, offset) {
  var len = rawSource.length;
  var i = 0;
  while (i < len && i <= offset) {
    var ch = rawSource[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '/' && rawSource[i + 1] === '/') {
      if (isUrlSlashes(rawSource, i)) { i += 2; continue; }
      var nl = rawSource.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '/' && rawSource[i + 1] === '*') {
      var bc = rawSource.indexOf('*/', i + 2);
      i = bc === -1 ? len : bc + 2;
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < len) {
        if (rawSource[i] === '\\') { i += 2; continue; }
        if (rawSource[i] === '"') { i++; break; }
        i++;
      }
      continue;
    }
    if (ch === '`') {
      var ticks = 0;
      while (rawSource[i + ticks] === '`') ticks++;
      var tickClose = rawSource.indexOf('`'.repeat(ticks), i + ticks);
      i = tickClose === -1 ? len : tickClose + ticks;
      continue;
    }
    if (ch === '$') {
      var closeIdx = TypstBidirectionalTranspiler.findMathClose(rawSource, i + 1, len);
      var innerEnd = closeIdx !== -1 ? closeIdx : len;
      var eqEnd = closeIdx !== -1 ? closeIdx + 1 : len;
      if (offset >= i && offset <= eqEnd) {
        return {
          outerStart: i,
          innerStart: i + 1,
          innerEnd: innerEnd,
          outerEnd: eqEnd
        };
      }
      i = eqEnd;
      continue;
    }
    i++;
  }
  return null;
};

TypstBidirectionalCursor.prototype.moveByVisualLine = function(currentOffset, deltaLines, preferredModelX) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var curVl = this.visualLines[curPos.vlineIndex];
  if (!curVl) return currentOffset;

  var rowTol = Math.max(2, EditorConfig.hitTest.lineGroupToleranceY);
  var stepDir = deltaLines < 0 ? -1 : 1;
  var targetBandY = null;
  var targetRegion = curVl.region;

  for (var idx = curPos.vlineIndex + stepDir; idx >= 0 && idx < this.visualLines.length; idx += stepDir) {
    var cand = this.visualLines[idx];
    if (cand.aside && !curVl.aside) continue; // floats and margin marks are not in the way
    if (this.regionAt && cand.region.key !== curVl.region.key) { targetRegion = cand.region; targetBandY = cand.midY; break; }
    if (stepDir > 0 ? (cand.midY > curVl.midY + rowTol) : (cand.midY < curVl.midY - rowTol)) {
      targetBandY = cand.midY;
      break;
    }
  }

  if (targetBandY === null) {
    return stepDir < 0 ? 0 : this.visualLines[this.visualLines.length - 1].end;
  }

  var modelX = preferredModelX !== null && preferredModelX !== undefined ? preferredModelX : curPos.x;
  // The same distance into the column, whichever one it is.
  if (targetRegion) modelX += targetRegion.left - this.regionAt(modelX, curVl.midY).left;
  var targetLine = null;
  var bestHoriz = Infinity;
  for (var i = 0; i < this.visualLines.length; i++) {
    var vl = this.visualLines[i];
    if (targetRegion && vl.region.key !== targetRegion.key) continue;
    if (vl.aside && !curVl.aside) continue;
    if (Math.abs(vl.midY - targetBandY) > rowTol) continue;
    var hx = modelX < vl.left ? (vl.left - modelX) : (modelX > vl.right ? (modelX - vl.right) : 0);
    if (hx < bestHoriz) {
      bestHoriz = hx;
      targetLine = vl;
    }
  }
  if (!targetLine) return currentOffset;

  var liveTarget = this.modelToClient(modelX, targetLine.midY);
  var moved = this.visualToSourcePosition(liveTarget.x, liveTarget.y);
  if (moved === currentOffset && deltaLines !== 0) {
    return deltaLines < 0 ? targetLine.start : targetLine.end;
  }
  return moved;
};

TypstBidirectionalCursor.prototype.moveToVisualLineEdge = function(currentOffset, toEnd) {
  // A closed chip is a line of its own.
  var chip = this.closedChips().find(function(c) { return currentOffset >= c.start && currentOffset <= c.end; });
  if (chip) return toEnd ? chip.end : chip.start;
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var vl = this.visualLines[curPos.vlineIndex];
  if (!vl) return currentOffset;
  var targetModelX = toEnd ? (vl.right + 500) : (vl.left - 50);
  var liveTarget = this.modelToClient(targetModelX, vl.midY);
  return Math.max(vl.start, Math.min(vl.end, this.visualToSourcePosition(liveTarget.x, liveTarget.y)));
};

export { TypstBidirectionalCursor };

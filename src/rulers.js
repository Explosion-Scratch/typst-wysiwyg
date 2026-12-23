import { EditorConfig } from './config.js';
import { TypstWYSIWYGEditor } from './editor.js';

// Google-Docs-style rulers for the Editing view. Both rulers sit outside the
// scrolling workspace, so they stay put at any zoom or scroll position; their
// tracks follow the page. The margin markers can be dragged to change the
// page margins, which are written back to `#set page(margin: …)`.

var STORAGE_KEY = 'typst-wysiwyg:rulers';
var PX_PER_IN = 96;
var SNAP_IN = 1 / 16;

function marginsPx() {
  var pg = EditorConfig.page;
  return {
    left: pg.paddingH,
    right: pg.paddingRight != null ? pg.paddingRight : pg.paddingH,
    top: pg.paddingV,
    bottom: pg.paddingBottom != null ? pg.paddingBottom : pg.paddingV,
  };
}

function fmtIn(px) {
  return String(+(px / PX_PER_IN).toFixed(3)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + 'in';
}

function numbers(lengthPx, scale, vertical) {
  var html = '';
  var count = Math.floor(lengthPx / PX_PER_IN);
  for (var i = 1; i <= count; i++) {
    html += '<span class="ruler-num" style="' + (vertical ? 'top' : 'left') + ':' + (i * PX_PER_IN * scale).toFixed(1) + 'px">' + i + '</span>';
  }
  return html;
}

TypstWYSIWYGEditor.prototype.setRulersVisible = function(visible) {
  this.rulersVisible = Boolean(visible);
  try { localStorage.setItem(STORAGE_KEY, this.rulersVisible ? '1' : '0'); } catch (_) {}
  var item = document.querySelector('.menu-item[data-action="toggle-rulers"]');
  if (item) item.classList.toggle('active', this.rulersVisible);
  this._rulerKey = null;
  this.scheduleRulerUpdate();
};

TypstWYSIWYGEditor.prototype.scheduleRulerUpdate = function() {
  var self = this;
  cancelAnimationFrame(this._rulerFrame || 0);
  // Another part of the document is being opened: the page stays as it is.
  if (this._viewPicture) return;
  this._rulerFrame = requestAnimationFrame(function() { self.updateRulers(); });
};

// Where scroll timelines exist, CSS slides the tracks in step with the page
// (see .ruler-track) and only needs to know where they start and how far the
// workspace scrolls. Elsewhere every scroll event positions them.
var followsScroll = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('(animation-timeline: scroll()) and (timeline-scope: --a)');

TypstWYSIWYGEditor.prototype.positionRulers = function() {
  var hTrack = this._rulerHTrack;
  var vTrack = this._rulerVTrack;
  if (!hTrack || !vTrack) return;
  var pageRect = this.pageEl.getBoundingClientRect();
  var hRect = hTrack.parentNode.getBoundingClientRect();
  var vRect = vTrack.parentNode.getBoundingClientRect();
  var ws = this.workspaceEl;
  var set = function(ruler, at, scrolled, range) {
    ruler.style.setProperty('--track-from', (at + (followsScroll ? scrolled : 0)).toFixed(1) + 'px');
    ruler.style.setProperty('--track-to', (at + scrolled - range).toFixed(1) + 'px');
  };
  var rangeX = ws.scrollWidth - ws.clientWidth;
  var rangeY = ws.scrollHeight - ws.clientHeight;
  var x = pageRect.left - hRect.left;
  var y = pageRect.top - vRect.top;
  var left = ws.scrollLeft;
  var top = ws.scrollTop;
  set(hTrack.parentNode, x, left, rangeX);
  set(vTrack.parentNode, y, top, rangeY);
};

// The vertical ruler in pieces: ruler positions `from`..`to` (px down the
// nominal page) drawn at `y` on the canvas. A sheet that is taller than the
// real page, because the editor shows code boxes the document does not have,
// gets a gap at those boxes, so both ends of its ruler meet the sheet's edges.
TypstWYSIWYGEditor.prototype._rulerSlices = function(scale, m) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var nominal = EditorConfig.page.heightPx;
  var toPage = function(clientY) { return (clientY - pageRect.top) / scale; };
  var round = function(n) { return Math.round(n * 10) / 10; };
  var boxes = Array.prototype.map.call(this.contentEl.querySelectorAll('.code-group-box'), function(el) {
    var r = el.getBoundingClientRect();
    return { top: toPage(r.top), height: r.height / scale };
  });
  var slices = [];
  var addPage = function(top, bottom) {
    var extra = bottom - top - nominal;
    if (extra < 2) { slices.push({ y: round(top), from: 0, to: Math.min(nominal, Math.max(0, bottom - top)) }); return; }
    var inside = boxes.filter(function(b) { return b.height > 0 && b.top >= top && b.top < bottom; });
    if (!inside.length && extra > nominal / 2) {
      // One block that runs over several pages, such as a long bibliography.
      slices.push({ y: round(top), from: 0, to: nominal });
      addPage(top + nominal, bottom);
      return;
    }
    if (!inside.length) inside = [{ top: top + nominal / 2, height: 1 }];
    var total = inside.reduce(function(sum, b) { return sum + b.height; }, 0);
    var from = 0;
    var shift = 0;
    inside.forEach(function(b) {
      var to = Math.max(from, m.top, Math.min(nominal - m.bottom, b.top - top - shift));
      if (to > from) slices.push({ y: round(top + from + shift), from: round(from), to: round(to) });
      from = to;
      shift += extra * b.height / total;
    });
    slices.push({ y: round(top + from + shift), from: round(from), to: nominal });
  };
  var top = 0;
  this.contentEl.querySelectorAll('.auto-page-break-divider, .page-break-divider').forEach(function(el) {
    var r = el.getBoundingClientRect();
    addPage(top, toPage(r.top));
    top = toPage(r.bottom);
  });
  addPage(top, toPage(pageRect.bottom));
  return slices;
};

TypstWYSIWYGEditor.prototype.updateRulers = function() {
  var hRuler = document.getElementById('rulerH');
  var vRuler = document.getElementById('rulerV');
  if (!hRuler || !vRuler || !this.pageEl) return;
  var show = this.rulersVisible && this.viewMode === 'wysiwyg' && !window.matchMedia('(max-width: 768px)').matches;
  var wasShown = document.body.classList.contains('rulers-active');
  document.body.classList.toggle('rulers-active', show);
  if (wasShown !== show) {
    // The rulers take room from the workspace; re-fit the page.
    this._lastScaleKey = null;
    this._rulerKey = null;
    this.updateResponsiveScale();
  }
  if (!show) return;

  var pg = EditorConfig.page;
  var m = marginsPx();
  var scale = (this.cursorEngine && this.cursorEngine.scale) || 1;

  var slices = this._rulerSlices(scale, m);

  var key = [pg.widthPx, pg.heightPx, m.left, m.right, m.top, m.bottom, scale, JSON.stringify(slices)].join('|');
  if (key !== this._rulerKey) {
    this._rulerKey = key;
    var w = pg.widthPx * scale;
    hRuler.innerHTML =
      '<div class="ruler-track" style="width:' + w.toFixed(1) + 'px;--in:' + (PX_PER_IN * scale).toFixed(2) + 'px;--m-start:' + (m.left * scale).toFixed(1) + 'px;--m-end:' + (m.right * scale).toFixed(1) + 'px">' +
        numbers(pg.widthPx, scale, false) +
        '<span class="ruler-handle" data-margin="left" style="left:' + (m.left * scale).toFixed(1) + 'px"></span>' +
        '<span class="ruler-handle" data-margin="right" style="left:' + (w - m.right * scale).toFixed(1) + 'px"></span>' +
      '</div>';
    var h = pg.heightPx * scale;
    var vHtml = '<div class="ruler-track">';
    var pageHtml = numbers(pg.heightPx, scale, true) +
      '<span class="ruler-handle" data-margin="top" style="top:' + (m.top * scale).toFixed(1) + 'px"></span>' +
      '<span class="ruler-handle" data-margin="bottom" style="top:' + (h - m.bottom * scale).toFixed(1) + 'px"></span>';
    for (var i = 0; i < slices.length; i++) {
      var slice = slices[i];
      vHtml += '<div class="ruler-slice" style="top:' + (slice.y * scale).toFixed(1) + 'px;height:' + ((slice.to - slice.from) * scale).toFixed(1) + 'px">' +
        '<div class="ruler-page" style="top:' + (-slice.from * scale).toFixed(1) + 'px;height:' + h.toFixed(1) + 'px;--in:' + (PX_PER_IN * scale).toFixed(2) + 'px;--m-start:' + (m.top * scale).toFixed(1) + 'px;--m-end:' + (m.bottom * scale).toFixed(1) + 'px">' +
          pageHtml +
        '</div>' +
      '</div>';
    }
    vRuler.innerHTML = vHtml + '</div>';
    this._rulerHTrack = hRuler.firstElementChild;
    this._rulerVTrack = vRuler.firstElementChild;
  }
  this.positionRulers();
};

// Dragging a margin marker previews the new margin live, then writes all
// four margins to the source on release.
TypstWYSIWYGEditor.prototype.startMarginDrag = function(e, handle) {
  var self = this;
  var side = handle.getAttribute('data-margin');
  var pg = EditorConfig.page;
  var scale = (this.cursorEngine && this.cursorEngine.scale) || 1;
  var start = marginsPx();
  var pageRect = this.pageEl.getBoundingClientRect();
  var page = handle.closest('.ruler-page');
  var pageTop = page ? page.getBoundingClientRect().top : pageRect.top;
  var tip = document.getElementById('uiTooltip');
  var next = Object.assign({}, start);
  var minBody = 72;

  function valueAt(ev) {
    var raw;
    if (side === 'left') raw = (ev.clientX - pageRect.left) / scale;
    else if (side === 'right') raw = (pageRect.left + pg.widthPx * scale - ev.clientX) / scale;
    else if (side === 'top') raw = (ev.clientY - pageTop) / scale;
    else raw = (pageTop + pg.heightPx * scale - ev.clientY) / scale;
    var snap = PX_PER_IN * SNAP_IN;
    raw = Math.round(raw / snap) * snap;
    var opposite = side === 'left' ? start.right : side === 'right' ? start.left : side === 'top' ? start.bottom : start.top;
    var total = side === 'left' || side === 'right' ? pg.widthPx : pg.heightPx;
    return Math.max(0, Math.min(total - opposite - minBody, raw));
  }

  function apply(margins) {
    pg.paddingH = margins.left;
    pg.paddingRight = margins.right;
    pg.paddingV = margins.top;
    pg.paddingBottom = margins.bottom;
    self.applyPageDimensionsFromConfig();
    self._rulerKey = null;
    self.updateRulers();
  }

  function showTip(ev) {
    if (!tip) return;
    tip.innerHTML = '<span>' + side.charAt(0).toUpperCase() + side.slice(1) + ' margin ' + (next[side] / PX_PER_IN).toFixed(2) + ' in</span>';
    tip.style.left = (ev.clientX + 12) + 'px';
    tip.style.top = (ev.clientY + 14) + 'px';
    tip.classList.add('open');
  }

  function move(ev) {
    next[side] = valueAt(ev);
    apply(next);
    showTip(ev);
  }

  function up() {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('ruler-dragging-x', 'ruler-dragging-y');
    if (tip) tip.classList.remove('open');
    if (next[side] === start[side]) return;
    self._setPageArgs({
      margin: '(top: ' + fmtIn(next.top) + ', bottom: ' + fmtIn(next.bottom) + ', left: ' + fmtIn(next.left) + ', right: ' + fmtIn(next.right) + ')'
    });
  }

  e.preventDefault();
  document.body.classList.add(side === 'left' || side === 'right' ? 'ruler-dragging-x' : 'ruler-dragging-y');
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  showTip(e);
};

export function initRulers(editor) {
  var stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch (_) {}
  editor.setRulersVisible(stored !== '0');
  window.addEventListener('resize', function() { editor.scheduleRulerUpdate(); });
  if (editor.workspaceEl && !followsScroll) {
    editor.workspaceEl.addEventListener('scroll', function() {
      if (document.body.classList.contains('rulers-active')) editor.positionRulers();
    }, { passive: true });
  }
  if (typeof ResizeObserver !== 'undefined' && editor.contentEl) {
    new ResizeObserver(function() { editor.scheduleRulerUpdate(); }).observe(editor.contentEl);
  }
  ['rulerH', 'rulerV'].forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('pointerdown', function(e) {
      var handle = e.target.closest('.ruler-handle');
      if (handle && e.button === 0) editor.startMarginDrag(e, handle);
    });
  });
}

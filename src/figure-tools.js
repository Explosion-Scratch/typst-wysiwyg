// Captions are edited where they are drawn, and images are resized with
// handles. Both work on the drawing Typst made of a whole figure: the caption
// under the caret is covered with text the caret can move in, set the same way.

import { figureParts, imageSizeEdits, markColor, scaledSize } from './figure-source.js';
import { baselineIn } from './placed-layout.js';
import { fontStack, inkOf, touchBlock } from './paragraph-layout.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstWasmBridge } from './wasm-bridge.js';

/*** Captions ***/

function captionStyle(editor, blockStart, caption) {
  var float = TypstWasmBridge.floats[TypstWasmBridge.toProbe(blockStart + caption.figure, editor.rawSource)];
  return float && float.text && float.box ? float : null;
}

// The caption that all cursors are in, when it can be edited in the drawing.
export function captionInEdit(editor, start, end, svg) {
  if (editor._crossDragging || (editor._pointerEditClick && !editor._captionPress)) return null;
  var inBlock = editor.cursors.every(function(c) { return Math.min(c.anchor, c.head) > start && Math.max(c.anchor, c.head) < end; });
  if (!inBlock || !editor.cursors.length) return null;
  var captions = figureParts(editor.rawSource.slice(start, end)).captions;
  var index = captions.findIndex(function(cap) {
    return editor.cursors.every(function(c) {
      return Math.min(c.anchor, c.head) >= start + cap.start && Math.max(c.anchor, c.head) <= start + cap.end;
    });
  });
  if (index === -1 || svg.indexOf(markColor(index, 0)) === -1) return null;
  var float = captionStyle(editor, start, captions[index]);
  return float && { blockStart: start, blockEnd: end, index: index, start: start + captions[index].start, end: start + captions[index].end, float: float };
}

export function captionHtml(editor, caption, svgHtml, scope) {
  var inner = '';
  TypstWasmBridge.captionStyle = { start: caption.start, end: caption.end, text: caption.float.text };
  if (caption.start < caption.end) {
    var inlines = TypstBidirectionalTranspiler.parseInlines(editor.rawSource, caption.start, caption.end, scope, [], editor.cursors.map(function(c) { return c.head; }));
    inner = editor.renderInlineNodes(inlines, scope);
  } else {
    inner = '<span class="t-run" data-seg-start="' + caption.start + '" data-seg-end="' + caption.end + '" data-seg-kind="run">\u200b</span>';
  }
  TypstWasmBridge.captionStyle = null;
  return '<div class="typ-wasm-block-vline is-caption-edit">' +
    '<div class="typ-wasm-block-render">' + svgHtml + '</div>' +
    '<i class="typ-caption-cover"></i><i class="typ-caption-cover"></i>' +
    '<div class="vline typ-caption-edit" data-line-start="' + caption.start + '" data-line-end="' + caption.end + '">' + inner + '</div>' +
  '</div>';
}

function drawingIn(block) {
  return block && block.querySelector('.typ-wasm-block-render > svg, .typ-wasm-live-preview > svg');
}

function pixelsPerPoint(svg) {
  var view = svg.viewBox && svg.viewBox.baseVal;
  return svg.getBoundingClientRect().width / (view && view.width || parseFloat(svg.getAttribute('width')) || 1);
}

// Where the caption's text starts and ends (on the baseline), on the screen.
function captionMarks(svg, index) {
  var found = [null, null];
  svg.querySelectorAll('path[stroke-width="0.01"]').forEach(function(path) {
    var stroke = path.getAttribute('stroke') || '';
    [0, 1].forEach(function(end) {
      if (stroke.indexOf(markColor(index, end)) === -1) return;
      var r = path.getBoundingClientRect();
      found[end] = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
    });
  });
  return found[0] && found[1] ? found : null;
}

// The left edge of the caption's lines, on the screen.
function captionLeft(svg, marks, float, pt) {
  var box = float.box;
  var lineStart = marks[0].x - (box.start - box.x) * pt;
  if (!/center/.test(float.text.align || '')) return lineStart;
  // Centred lines start anywhere, but have their middle in common.
  var drawn = svg.getBoundingClientRect();
  if (box.w * pt > drawn.width * 0.9) return (drawn.left + drawn.right - box.w * pt) / 2;
  if (marks[1].y - marks[0].y < 2) return (lineStart + marks[1].x - box.w * pt) / 2;
  return lineStart;
}

// Puts the text of the caption being edited over the drawn one.
export function placeCaption(editor) {
  var cap = editor._captionEdit;
  var line = cap && editor.contentEl.querySelector('.typ-caption-edit');
  if (!line) return;
  var host = line.parentNode;
  var svg = drawingIn(host.parentNode);
  var marks = svg && captionMarks(svg, cap.index);
  if (!marks) return;
  var style = cap.float.text;
  var box = cap.float.box;
  var scale = editor.cursorEngine.scale || 1;
  var pt = pixelsPerPoint(svg) / scale;
  var hostRect = host.getBoundingClientRect();
  var at = marks.map(function(m) { return { x: (m.x - hostRect.left) / scale, y: (m.y - hostRect.top) / scale }; });
  // The edges stay put while the text between them changes.
  var key = cap.index + '|' + cap.blockStart + '|' + box.w;
  if (!line._edge || line._edge.key !== key) line._edge = { key: key, left: (captionLeft(svg, marks, cap.float, pt * scale) - hostRect.left) / scale };
  var left = line._edge.left;
  var width = box.w * pt;
  var height = style.cap + style.lead;
  var centred = /center/.test(style.align || '');
  var before = centred && cap.float.before ? cap.float.before.map(function(repr) {
    return repr === 'none' ? '' : repr.replace(/^\["?|"?\]$|^"|"$/g, '');
  }) : null;
  Object.assign(line.style, {
    left: left.toFixed(2) + 'px',
    top: (at[0].y - baselineIn(style, height) * pt).toFixed(2) + 'px',
    width: width.toFixed(2) + 'px',
    fontFamily: fontStack(style.font),
    fontSize: (style.size * pt).toFixed(3) + 'px',
    fontWeight: style.weight === 'bold' ? '700' : style.weight === 'regular' ? '400' : String(style.weight),
    fontStyle: style.style === 'italic' ? 'italic' : 'normal',
    lineHeight: (height * pt).toFixed(3) + 'px',
    color: inkOf(style.fill || ''),
    textAlign: centred ? 'center' : style.justify ? 'justify' : 'left',
    textIndent: centred ? '' : (at[0].x - left).toFixed(2) + 'px',
  });
  if (before) line.setAttribute('data-before', (before[0] ? before[0] + '\u00a0' : '') + before[1] + before[2]);
  else line.removeAttribute('data-before');
  // The first line is covered from where the text starts, the others whole.
  var size = style.size * pt;
  var bottom = Math.max(at[1].y + size * 0.35, line.offsetTop + line.offsetHeight);
  var firstBottom = at[0].y + size * 0.35;
  var covers = host.querySelectorAll('.typ-caption-cover');
  var put = function(el, x, y, right, to) {
    Object.assign(el.style, { left: x + 'px', top: y + 'px', width: Math.max(0, right - x) + 'px', height: Math.max(0, to - y) + 'px' });
  };
  put(covers[0], centred ? left - 2 : at[0].x - 0.5, at[0].y - size * 0.95, left + width + 3, firstBottom);
  put(covers[1], left - 2, firstBottom, left + width + 3, bottom);
  touchBlock(host.parentNode);
}

// The caption at a point of the screen. Opens it if it is not being edited.
export function openCaptionAt(editor, target, x, y) {
  var block = target.closest && target.closest('.wysiwyg-block');
  if (!block) return null;
  if (editor._captionEdit && target.closest('.typ-caption-edit, .typ-caption-cover')) return editor._captionEdit;
  if (!target.closest('.typ-wasm-block-render, .typ-wasm-live-preview')) return null;
  var svg = drawingIn(block);
  var node = svg && editor._renderedBlocks.find(function(b) { return b.start === block._blockStart; });
  if (!node) return null;
  var captions = figureParts(editor.rawSource.slice(node.start, node.end)).captions;
  for (var i = 0; i < captions.length; i++) {
    var float = captionStyle(editor, node.start, captions[i]);
    var marks = float && captionMarks(svg, i);
    if (!marks) continue;
    var pt = pixelsPerPoint(svg);
    var left = captionLeft(svg, marks, float, pt);
    var size = float.text.size * pt;
    if (x < left - 2 || x > left + float.box.w * pt + 2 || y < marks[0].y - size * 1.1 || y > marks[1].y + size * 0.5) continue;
    var at = node.start + captions[i].start;
    editor.destroyActiveInlineCm();
    editor.cursors = [{ anchor: at, head: at, preferredX: null }];
    editor.render(true);
    return editor._captionEdit;
  }
  return null;
}

// Leaves the caption without opening the figure's code.
export function leaveCaption(editor, toEnd) {
  var cap = editor._captionEdit;
  var at = toEnd ? cap.blockEnd : cap.blockStart;
  editor.cursors = [{ anchor: at, head: at, preferredX: null }];
  editor._dismissedBlockAt = at;
  editor.render(true);
}

// Keys that mean something else in a caption. True if the key was one.
export function captionKey(editor, e) {
  var cap = editor._captionEdit;
  if (!cap || editor.cursors.length !== 1) return false;
  var c = editor.cursors[0];
  var bare = c.anchor === c.head && !e.shiftKey;
  if (e.key === 'Escape') leaveCaption(editor, true);
  else if (e.key === 'Enter') editor.insertTextAtCursors(' \\\n');
  else if (e.key === 'ArrowLeft' && bare && c.head === cap.start) leaveCaption(editor, false);
  else if (e.key === 'ArrowRight' && bare && c.head === cap.end) leaveCaption(editor, true);
  else if (e.key === 'Backspace' && c.anchor === c.head && c.head === cap.start) return true;
  else if (e.key === 'Delete' && c.anchor === c.head && c.head === cap.end) return true;
  else return false;
  return true;
}

// Keeps a selection that began in a caption inside it.
export function clampToCaption(editor, offset) {
  var cap = editor._captionEdit;
  return cap ? Math.max(cap.start, Math.min(cap.end, offset)) : offset;
}

/*** Images ***/

var HANDLES = ['e', 'w', 'se', 'sw', 's'];
var NEAR = 8;

// The images drawn in a block, with their place in the code. Empty when
// it is not clear which is which.
function imagesIn(editor, block) {
  var svg = drawingIn(block);
  var node = svg && editor._renderedBlocks.find(function(b) { return b.start === block._blockStart; });
  if (!node) return [];
  var code = editor.rawSource.slice(node.start, node.end);
  if (code.indexOf('image(') === -1) return [];
  var images = figureParts(code).images;
  var drawn = svg.querySelectorAll('image');
  if (drawn.length !== images.length) return [];
  return images.map(function(image, i) { return { image: image, el: drawn[i], svg: svg, code: code, block: block, index: i }; });
}

// Which sizes a handle changes: those that are set, or else the width.
function sizesFor(shown, handle) {
  var width = shown.image.width;
  var height = shown.image.height;
  var hasW = width && width.num !== undefined;
  var hasH = height && height.num !== undefined;
  var free = !hasH && !(width && width.fixed) && !(height && height.fixed);
  if (handle === 's') return hasH ? ['height'] : [];
  if (handle.length === 1) return hasW || free ? ['width'] : [];
  if (hasW && hasH) return ['width', 'height'];
  return hasW || free ? ['width'] : hasH && !(width && width.fixed) ? ['height'] : [];
}

export function setupImageTools(editor) {
  var frame = document.createElement('div');
  frame.className = 'typ-image-frame';
  frame.hidden = true;
  frame.innerHTML = '<span class="typ-image-size"></span>' + HANDLES.map(function(h) { return '<i data-handle="' + h + '"></i>'; }).join('');
  editor.pageEl.appendChild(frame);
  var badge = frame.firstChild;
  var shown = null;
  var drag = null;

  var place = function(rect) {
    var page = editor.pageEl.getBoundingClientRect();
    var scale = editor.cursorEngine.scale || 1;
    Object.assign(frame.style, {
      left: (rect.left - page.left) / scale + 'px', top: (rect.top - page.top) / scale + 'px',
      width: rect.width / scale + 'px', height: rect.height / scale + 'px',
    });
  };
  var hide = function() { shown = null; frame.hidden = true; };
  var show = function(next) {
    var rect = next.el.getBoundingClientRect();
    var room = next.svg.getBoundingClientRect();
    var alignedLeft = Math.abs((rect.left - room.left) - (room.right - rect.right)) > 2;
    next.factor = alignedLeft ? 1 : 2;
    shown = next;
    frame.querySelectorAll('[data-handle]').forEach(function(el) {
      var h = el.getAttribute('data-handle');
      el.hidden = !sizesFor(next, h).length || (alignedLeft && h.indexOf('w') !== -1);
    });
    badge.textContent = '';
    place(rect);
    frame.hidden = false;
  };

  editor.workspaceEl.addEventListener('mousemove', function(e) {
    if (drag || e.buttons || editor.viewMode !== 'wysiwyg' || frame.contains(e.target)) return;
    var block = e.target.closest && e.target.closest('.wysiwyg-block');
    var hit = block && !e.target.closest('.code-group-box') && imagesIn(editor, block).find(function(img) {
      var r = img.el.getBoundingClientRect();
      return e.clientX >= r.left - NEAR && e.clientX <= r.right + NEAR && e.clientY >= r.top - NEAR && e.clientY <= r.bottom + NEAR;
    });
    if (!hit) { if (shown) hide(); return; }
    if (!shown || shown.el !== hit.el || shown.code !== hit.code) show(hit);
  });
  editor.workspaceEl.addEventListener('mouseleave', function() { if (!drag) hide(); });

  // A drawing that was replaced takes its frame along.
  editor.refreshImageFrame = function() {
    if (drag || !shown) return;
    var next = shown.block.isConnected && imagesIn(editor, shown.block)[shown.index];
    if (next) show(next);
    else hide();
  };

  frame.addEventListener('mousedown', function(e) { e.preventDefault(); e.stopPropagation(); });
  frame.addEventListener('pointerdown', function(e) {
    var handle = e.button === 0 && e.target.getAttribute('data-handle');
    if (!handle || !shown) return;
    e.target.setPointerCapture(e.pointerId);
    var rect = shown.el.getBoundingClientRect();
    var room = shown.svg.getBoundingClientRect();
    var names = sizesFor(shown, handle);
    var from = {};
    names.forEach(function(name) {
      from[name] = shown.image[name] && shown.image[name].num !== undefined ? shown.image[name]
        : shown.image.nested ? { num: rect.width / pixelsPerPoint(shown.svg), unit: 'pt' }
        : { num: rect.width / room.width * 100, unit: '%' };
    });
    drag = { shown: shown, handle: handle, x: e.clientX, y: e.clientY, rect: rect, room: room, from: from, names: names, size: null };
    frame.classList.add('is-dragging');
  });
  frame.addEventListener('pointermove', function(e) {
    if (!drag) return;
    var r = drag.rect;
    var factor = drag.shown.factor;
    var dx = (e.clientX - drag.x) * (drag.handle.indexOf('w') !== -1 ? -1 : 1) * factor;
    var dy = e.clientY - drag.y;
    var byWidth = (r.width + dx) / r.width;
    var byHeight = (r.height + dy) / r.height;
    var ratio = drag.handle === 's' ? byHeight
      : drag.handle.length === 1 ? byWidth
      : Math.abs(byWidth - 1) > Math.abs(byHeight - 1) ? byWidth : byHeight;
    ratio = Math.max(16 / Math.max(16, r.width), ratio);
    if (drag.names.indexOf('width') !== -1 || drag.handle.length === 2) ratio = Math.min(ratio, Math.max(1, drag.room.width / r.width));
    var size = {};
    var moved = false;
    drag.names.forEach(function(name) {
      size[name] = scaledSize(drag.from[name], ratio, e.altKey);
      if (Math.abs(size[name].num - drag.from[name].num) > 0.0005) moved = true;
    });
    drag.size = moved ? size : null;
    // Shown at the size that will be written, not where the pointer is.
    var got = function(name) { return size[name] ? size[name].num / drag.from[name].num : null; };
    var both = drag.shown.image.width && drag.shown.image.height;
    var sx = got('width') || (both ? 1 : got('height'));
    var sy = got('height') || (both ? 1 : got('width'));
    var el = drag.shown.el;
    el.style.transformBox = 'fill-box';
    el.style.transformOrigin = factor === 2 ? 'top center' : 'top left';
    el.style.scale = sx + ' ' + sy;
    place({ left: factor === 2 ? r.left + r.width * (1 - sx) / 2 : r.left, top: r.top, width: r.width * sx, height: r.height * sy });
    badge.textContent = drag.names.map(function(name) { return size[name].num + size[name].unit; }).join(' × ');
  });

  var finish = function(keep) {
    if (!drag) return;
    var done = drag;
    drag = null;
    frame.classList.remove('is-dragging');
    badge.textContent = '';
    var start = done.shown.block._blockStart;
    var code = done.shown.code;
    if (!keep || !done.size || editor.rawSource.slice(start, start + code.length) !== code) {
      done.shown.el.style.scale = '';
      editor.refreshImageFrame();
      return;
    }
    editor.pushUndo();
    var dismissed = editor.cursors[0] && editor.cursors[0].head === editor._dismissedBlockAt;
    imageSizeEdits(code, done.shown.image, done.size).forEach(function(edit) {
      var from = start + edit.start;
      var to = start + edit.end;
      editor.rawSource = editor.rawSource.slice(0, from) + edit.text + editor.rawSource.slice(to);
      var shift = edit.text.length - (to - from);
      editor.cursors.forEach(function(c) {
        ['anchor', 'head'].forEach(function(end) {
          if (c[end] >= to) c[end] += shift;
          else if (c[end] > from) c[end] = from;
        });
      });
    });
    if (dismissed) editor._dismissedBlockAt = editor.cursors[0].head;
    editor.render(false);
  };
  frame.addEventListener('pointerup', function() { finish(true); });
  frame.addEventListener('pointercancel', function() { finish(false); });
  window.addEventListener('keydown', function(e) {
    if (!drag || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  }, true);
}

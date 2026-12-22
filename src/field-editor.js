// Text that a template prints (a title, the authors) is edited where it is
// drawn: a field set the same way covers it, and writes to the string or
// content in the source that it came from.

import { columnAt, columnLeftPt, columnWidthPt } from './page-geometry.js';
import { literalAt, runsShowing, textOfPage } from './page-text.js';
import { fontStack } from './paragraph-layout.js';
import { baselineIn } from './placed-layout.js';
import { themeCssColors } from './theme.js';
import { TypstWasmBridge } from './wasm-bridge.js';

var K = 96 / 72;

function unescapeString(text) { return text.replace(/\\(["\\])/g, '$1'); }
function escapeString(text) { return text.replace(/[\\"]/g, '\\$&'); }

// Opens the text around `offset`, shown by `run` on page `number`, with the
// caret at a point of the window. False when there is no text of its own there.
export function openField(editor, offset, run, number, point, isCell) {
  var item = (editor._placedItems || []).find(function(it) { return offset >= it.start && offset <= it.end; });
  var from = item ? item.start : 0;
  var to = item ? item.end : editor.rawSource.length;
  var literal = literalAt(editor.rawSource.slice(from, to), offset - from);
  if (!literal) return false;
  closeField(editor);
  var el = document.createElement('div');
  el.className = 'typ-field-edit';
  el.contentEditable = 'plaintext-only';
  el.spellcheck = true;
  el.setAttribute('role', 'textbox');
  el.setAttribute('aria-label', 'Edit this text');
  var raw = editor.rawSource.slice(from + literal.start, from + literal.end);
  el.textContent = literal.string ? unescapeString(raw) : raw;
  var field = editor._field = { el: el, start: from + literal.start, end: from + literal.end, string: literal.string, run: run, page: number, isCell: isCell };
  editor.pageEl.appendChild(el);
  // Its code is one step away.
  var toCode = field.button = document.createElement('button');
  toCode.type = 'button';
  toCode.className = 'typ-field-code';
  toCode.textContent = '\u27e8/\u27e9';
  toCode.title = 'Edit the code';
  toCode.addEventListener('mousedown', function(e) {
    e.preventDefault();
    e.stopPropagation();
    var at = field.start;
    closeField(editor);
    editor.cursors = [{ anchor: at, head: at, preferredX: null }];
    editor._dismissedBlockAt = null;
    editor.render(true);
  });
  editor.pageEl.appendChild(toCode);
  placeField(editor);

  el.addEventListener('input', function() {
    var text = el.textContent;
    var code = field.string ? escapeString(text) : text;
    var grown = code.length - (field.end - field.start);
    editor.pushUndo();
    editor.rawSource = editor.rawSource.slice(0, field.start) + code + editor.rawSource.slice(field.end);
    editor.cursors.forEach(function(c) {
      if (c.anchor >= field.end) c.anchor += grown;
      if (c.head >= field.end) c.head += grown;
    });
    if (editor._dismissedBlockAt !== null && editor._dismissedBlockAt >= field.end) editor._dismissedBlockAt += grown;
    field.end += grown;
    editor.render(false);
  });
  el.addEventListener('keydown', function(e) {
    if ((e.key === 'Enter' && !e.isComposing) || e.key === 'Escape') {
      e.preventDefault();
      closeField(editor);
      editor.hiddenInput.focus({ preventScroll: true });
    }
    if (!((e.metaKey || e.ctrlKey) && e.key === 's')) e.stopPropagation();
  });
  el.addEventListener('blur', function() { if (editor._field === field) closeField(editor); });
  el.focus({ preventScroll: true });
  editor.pageEl.classList.add('has-field');
  var range = document.caretRangeFromPoint && document.caretRangeFromPoint(point.x, point.y);
  if (range && el.contains(range.startContainer)) getSelection().collapse(range.startContainer, range.startOffset);
  return true;
}

export function closeField(editor) {
  var field = editor._field;
  editor._field = null;
  editor.pageEl.classList.remove('has-field');
  if (field) { field.el.remove(); field.button.remove(); }
}

var ctx = null;
// The weight, slant and spacing that make `font` as wide as what was drawn.
function faceOf(run, family) {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  // A canvas does not know the page's variables.
  family = family.replace(/var\([^)]*\)/, '"Libertinus Serif", serif');
  var best = null;
  [['normal', 400], ['normal', 700], ['italic', 400], ['normal', 600], ['normal', 500], ['italic', 700]].forEach(function(face) {
    ctx.font = face[0] + ' ' + face[1] + ' ' + run.size + 'px ' + family;
    var off = run.width - ctx.measureText(run.text).width;
    if (!best || Math.abs(off) < Math.abs(best.off) - run.width * 0.003) best = { style: face[0], weight: face[1], off: off };
  });
  best.spacing = Math.abs(best.off) > run.width * 0.015 ? best.off / run.text.length : 0;
  return best;
}

// Puts the field over its text, which may have moved since the last compile.
export function placeField(editor) {
  var field = editor._field;
  var placed = editor._placed;
  if (!field) return;
  if (!placed) { closeField(editor); return; }
  var svg = TypstWasmBridge.pageDrawing(field.page);
  var runs = svg && runsShowing(svg, field.el.textContent, field.run);
  if (!runs && field.runs) return;
  runs = field.runs = runs || [field.run];
  var geo = placed.geo;
  var first = field.run = runs[0];
  var left = Math.min.apply(null, runs.map(function(r) { return r.x; }));
  var right = Math.max.apply(null, runs.map(function(r) { return r.x + r.width; }));
  var last = runs.reduce(function(y, r) { return Math.max(y, r.y); }, first.y);
  var baselines = Array.from(new Set(runs.map(function(r) { return Math.round(r.y * 2); })));
  var pitch = baselines.length > 1 ? (last - first.y) / (baselines.length - 1) : first.size * 1.25;
  var font = (TypstWasmBridge.styleAt(field.end, editor.rawSource, 'text') || { font: [] }).font;
  var col = columnAt({ w: geo.width + 'pt', h: geo.height + 'pt', cols: geo.columns, gutter: geo.gutter + 'pt', margin: 'auto' }, left);
  var isCentered = function(center) { return Math.abs((left + right) / 2 - center) < 3; };
  var pageCenter = geo.left + geo.textWidth / 2;
  var colCenter = columnLeftPt(geo, col) + columnWidthPt(geo) / 2;
  var centered = isCentered(pageCenter) || (geo.columns > 1 && isCentered(colCenter));
  var room = isCentered(pageCenter) ? geo.textWidth : centered ? columnWidthPt(geo) : geo.width - geo.right - left;
  if (!centered && room < right - left) room = right - left + 20;
  if (field.isCell) {
    // Up to what is next to it.
    centered = false;
    var beside = textOfPage(svg).runs.filter(function(r) { return r.x > right + 2 && runs.some(function(own) { return Math.abs(own.y - r.y) < 2; }); });
    room = Math.max(right - left + 3, Math.min.apply(null, beside.map(function(r) { return r.x; }).concat(geo.width - geo.right)) - left - 6);
  }
  var middle = isCentered(pageCenter) ? pageCenter : colCenter;
  var face = faceOf(first, fontStack(font));
  var top = first.y - baselineIn({ font: font, size: first.size }, pitch);
  var x = ((centered ? middle - room / 2 : left) * K).toFixed(2);
  var y = ((top * K) + (field.page - placed.first) * placed.pitch).toFixed(2);
  field.button.style.left = (Number(x) + room * K + 8).toFixed(1) + 'px';
  field.button.style.top = y + 'px';
  Object.assign(field.el.style, {
    left: x + 'px',
    top: y + 'px',
    width: (room * K).toFixed(2) + 'px',
    minHeight: ((last - first.y + pitch) * K).toFixed(2) + 'px',
    font: face.style + ' ' + face.weight + ' ' + (first.size * K).toFixed(3) + 'px/' + (pitch * K).toFixed(3) + 'px ' + fontStack(font),
    letterSpacing: (face.spacing * K).toFixed(3) + 'px',
    textAlign: centered ? 'center' : 'left',
    color: themeCssColors(first.fill),
  });
}

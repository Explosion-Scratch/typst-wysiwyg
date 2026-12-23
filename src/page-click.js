// Clicks on what the pages show but the open file's own blocks do not: text
// from included files, footnotes, and what a template prints.

import { documentFiles } from './doc-context.js';
import { openField } from './field-editor.js';
import { figureParts } from './figure-source.js';
import { literalAt, sourceOfPoint } from './page-text.js';
import { includeAtPoint, pagePointAt } from './placed-layout.js';
import { showToast } from './config.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';

function itemAt(editor, offset) {
  return (editor._placedItems || []).find(function(item) { return offset >= item.start && offset <= item.end; });
}

// Puts the caret at `offset`, scrolling only when that is out of sight.
function caretTo(editor, offset) {
  editor.cursors = [{ anchor: offset, head: offset, preferredX: null }];
  editor.render(true);
  if (editor._activeInlineCm) return;
  editor.hiddenInput.focus({ preventScroll: true });
  editor.scrollCursorIntoView();
}

// Edits the text at `offset` of the open file, where the page shows it.
export function editShownText(editor, offset, run, page, point) {
  var item = itemAt(editor, offset);
  if (item && item.kind === 'chip') {
    // The caret waits behind the code, so that it stays closed.
    editor.cursors = [{ anchor: item.end, head: item.end, preferredX: null }];
    editor._dismissedBlockAt = item.end;
    editor.render(true);
    if (openField(editor, offset, run, page, point)) return;
  }
  caretTo(editor, offset);
}

// What is written in a shape is edited in the shape's code.
var SHAPES = /^(rect|square|circle|ellipse)$/;

// Text in what a call draws, like a cell of a table, is edited where it is.
function pressInDrawing(editor, e, block) {
  // Its code is open already: one place to edit is enough.
  if (block === editor.cursorEngine.openBlock) return false;
  var raw = editor.rawSource;
  var item = (editor._placedItems || []).find(function(it) { return it.el === block; });
  if (!item || item.node.type !== 'typst-wasm-block' || SHAPES.test(item.node.fnName) || item.node.includePath || TypstWasmBridge._probeSource !== raw) return false;
  var at = pagePointAt(editor, e.clientX, e.clientY);
  var hit = sourceOfPoint(TypstWasmBridge.pageDrawing(at.page), at.x, at.y, [TypstVFS.activeFile]);
  if (!hit || !hit.file || hit.offset < item.start || hit.offset > item.end) return false;
  var code = raw.slice(item.node.callStart, item.end);
  var offset = hit.offset - item.node.callStart;
  if (figureParts(code).captions.some(function(c) { return offset >= c.start && offset <= c.end; })) return false;
  var literal = literalAt(code, offset);
  if (!literal || literal.end - literal.start > 600 || /#|\n\s*\n/.test(code.slice(literal.start, literal.end))) return false;
  editor.cursors = [{ anchor: item.end, head: item.end, preferredX: null }];
  editor._dismissedBlockAt = item.end;
  editor.render(true);
  return openField(editor, hit.offset, hit.run, at.page, { x: e.clientX, y: e.clientY }, true);
}

// True when the press was one of these.
export function pressOnPage(editor, e) {
  var block = e.target.closest && e.target.closest('.wysiwyg-block');
  if (block && pressInDrawing(editor, e, block)) return true;
  if (block && block !== editor.cursorEngine.openBlock) return false;
  var at = pagePointAt(editor, e.clientX, e.clientY);
  var point = { x: e.clientX, y: e.clientY };
  var files = documentFiles(editor.rawSource);
  var hit = sourceOfPoint(TypstWasmBridge.pageDrawing(at.page), at.x, at.y, files.parts.concat(files.others));
  if (hit && hit.file === TypstVFS.activeFile) {
    editShownText(editor, hit.offset, hit.run, at.page, point);
    return true;
  }
  if (hit && files.parts.indexOf(hit.file) !== -1) {
    editor.openIncludeTarget(hit.file, { offset: hit.offset, run: hit.run, page: at.page, point: point });
    return true;
  }
  var included = includeAtPoint(editor, e.clientX, e.clientY);
  if (included) {
    editor.openIncludeTarget(included.path, included);
    return true;
  }
  if (!hit) return false;
  // Printed by the template: its settings are the closest there is.
  if (hit.file) showToast('This text is part of ' + hit.file.split('/').pop());
  else {
    var settings = (editor._placedItems || []).find(function(item) { return item.kind === 'chip' && /^#show\s*:/.test(editor.rawSource.slice(item.start, item.end)); });
    if (settings && at.page === editor._placedItems.reduce(function(p, item) { return Math.min(p, item.anchor ? item.anchor.p : p); }, Infinity)) caretTo(editor, settings.start + 1);
  }
  return true;
}

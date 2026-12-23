import test from 'node:test';
import assert from 'node:assert/strict';
import { TypstWYSIWYGEditor } from '../src/editor.js';
import '../src/editor-input.js';

// One row of 10px letters for each block of text; code is closed and has none.
function editorFor(blocks) {
  const editor = Object.create(TypstWYSIWYGEditor.prototype);
  editor.rawSource = '';
  editor._renderedBlocks = [];
  editor.lastCompile = { astNodes: [] };
  const lines = [];
  blocks.forEach(([type, text, rows = 1], i) => {
    const start = editor.rawSource.length;
    editor.rawSource += text + (i < blocks.length - 1 ? '\n' : '');
    const end = start + text.length;
    editor._renderedBlocks.push({ start, end: type === 'empty-line' ? end + 1 : end });
    editor.lastCompile.astNodes.push({ type });
    if (type !== 'paragraph') return;
    const width = Math.ceil(text.length / rows);
    for (let r = 0; r < rows; r++) lines.push({ start, end, midY: (lines.length + 1) * 20, left: 0, right: width * 10, from: start + r * width, width });
  });
  const rowAt = (y) => lines.find((l) => l.midY === y);
  editor.cursorEngine = {
    visualLines: lines,
    modelToClient: (x, y) => ({ x, y }),
    visualToSourcePosition: (x, y) => rowAt(y).from + Math.min(rowAt(y).width, Math.round(x / 10)),
    sourceToVisualPosition: (o) => ({ vlineIndex: lines.findIndex((l) => o >= l.from && o <= l.from + l.width) }),
  };
  return editor;
}

test('up and down step through blank lines and closed code, one source line at a time', () => {
  const editor = editorFor([['paragraph', 'First'], ['empty-line', ''], ['vspace', '#v(2em)'], ['code-group', '#let a = 1\n#let b = 2'], ['paragraph', 'Last one']]);
  const raw = editor.rawSource;
  const lineOf = (offset) => raw.slice(0, offset).split('\n').length;
  let at = 2;
  const down = [];
  // Inside open code the code editor moves; it leaves from its last line.
  for (const _ of [1, 2, 3]) down.push(lineOf(at = editor.moveByLine(at, 1, 20)));
  assert.deepEqual(down, [2, 3, 4]);
  assert.equal(editor.offsetInLineBeside(raw.indexOf('#let'), raw.indexOf('\nLast'), 1, 20), raw.indexOf('Last') + 2);
  assert.equal(lineOf(editor.moveByLine(raw.indexOf('Last') + 2, -1, 20)), 5);
  assert.equal(lineOf(editor.moveByLine(raw.indexOf('#v'), -1, 20)), 2);
  assert.equal(editor.moveByLine(raw.indexOf('#v') - 1, -1, 20), 2);
});

test('up and down keep to the rows of a wrapped paragraph', () => {
  const editor = editorFor([['paragraph', 'abcdefghij', 2], ['pagebreak', '#pagebreak()']]);
  assert.equal(editor.moveByLine(2, 1, 20), 7);
  assert.equal(editor.moveByLine(7, 1, 20), 11);
  assert.equal(editor.moveByLine(7, -1, 20), 2);
});

test('up and down at the edges of the file go to its start and end', () => {
  const editor = editorFor([['paragraph', 'Only']]);
  assert.equal(editor.moveByLine(2, 1, 20), 4);
  assert.equal(editor.moveByLine(2, -1, 20), 0);
  editor.rawSource = 'Only\n\n';
  editor._renderedBlocks.push({ start: 5, end: 6 });
  editor.lastCompile.astNodes.push({ type: 'empty-line' });
  assert.equal(editor.moveByLine(5, 1, 20), 6);
  assert.equal(editor.moveByLine(6, -1, 20), 5);
});

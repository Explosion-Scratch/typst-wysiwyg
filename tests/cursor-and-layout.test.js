import test from 'node:test';
import assert from 'node:assert/strict';
import { TypstBidirectionalCursor } from '../src/cursor.js';
import { TypstBidirectionalTranspiler } from '../src/transpiler.js';
import { normalizeSnippetSvg, stripSvgFileUris } from '../src/wasm-svg-utils.js';
import { TypstWYSIWYGEditor, isCodeOnly } from '../src/editor.js';
import '../src/editor-sidebar.js';
import { contentCallInsert } from '../src/completion.js';
import { mergeSources } from '../src/source-diff.js';
import { nearlyEqual, proseWords } from '../src/spell.js';
import { parseTransform, transformPath } from '../src/svg-light.js';

function withMockDocument(fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createRange() {
      return {
        setStart() {},
        setEnd() {},
        getClientRects() { return []; },
      };
    },
    createDocumentFragment() {
      const children = [];
      return {
        children,
        appendChild(child) { children.push(child); return child; },
      };
    },
    createElement(tag) {
      const children = [];
      return {
        tagName: tag.toUpperCase(),
        className: '',
        style: {},
        children,
        appendChild(child) {
          if (child.children && !child.tagName) {
            children.push(...child.children);
          } else {
            children.push(child);
          }
          return child;
        },
        set innerHTML(v) { if (v === '') children.length = 0; },
        get innerHTML() { return ''; },
      };
    },
  };
  try {
    return fn();
  } finally {
    globalThis.document = prevDoc;
  }
}

test('mapRenderedSvgClickToSource distributes clicks across full inline equation columns', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const glyphBoxes = [
      { left: 100, right: 112, top: 200, bottom: 214 }, // x
      { left: 126, right: 138, top: 200, bottom: 214 }, // + (wide gap > 18px)
      { left: 152, right: 164, top: 200, bottom: 214 }, // y
      { left: 180, right: 192, top: 200, bottom: 214 }, // =
      { left: 206, right: 218, top: 200, bottom: 214 }, // z
    ].map((r) => ({
      closest: () => null,
      getBoundingClientRect: () => r,
    }));

    const svgEl = {
      getBoundingClientRect: () => ({ left: 95, right: 225, top: 196, bottom: 218, width: 130, height: 22 }),
      closest: (sel) => (sel === '.typ-math-rendered' ? {} : null),
      querySelectorAll: () => glyphBoxes,
    };

    const src = '$x + y = z$';
    const hitLeft = cursor.mapRenderedSvgClickToSource(svgEl, 1, src.length - 1, 98, 207, src);
    const hitMid = cursor.mapRenderedSvgClickToSource(svgEl, 1, src.length - 1, 148, 207, src);
    const hitRight = cursor.mapRenderedSvgClickToSource(svgEl, 1, src.length - 1, 222, 207, src);

    assert.equal(hitLeft, 1);
    assert.ok(hitMid > hitLeft + 2 && hitMid < hitRight - 2, `expected middle hit in [4..7], got ${hitMid}`);
    assert.equal(hitRight, src.length - 1);
  });
});

test('sourceToVisualPosition does not throw IndexSizeError at trailing newline of text node', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const vlineEl = {
      getBoundingClientRect: () => ({ left: 84, top: 120, right: 500, bottom: 140, width: 416, height: 20 }),
    };
    const spanEl = {
      closest: (sel) => (sel === '.vline' ? vlineEl : null),
      getBoundingClientRect: () => ({ left: 84, top: 120, right: 120, bottom: 140, width: 36, height: 20 }),
    };
    const textNode = { nodeType: 3, nodeValue: 'hello\n' };
    cursor.segments = [{ start: 0, end: 6, el: spanEl, textNode, kind: 'run' }];

    const pos = cursor.sourceToVisualPosition(6);
    assert.equal(pos.x, 84);
    assert.equal(pos.y, 120);
    assert.equal(pos.height, 20);
  });
});

test('renderSelections merges same-row rects and prevents vertical overlap seams', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const selLayer = {
      children: [],
      appendChild(child) {
        if (child.children && !child.tagName) this.children.push(...child.children);
        else this.children.push(child);
      },
      set innerHTML(v) { if (v === '') this.children.length = 0; },
    };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, selLayer, pageEl);
    cursor.segments = [
      { start: 0, end: 5, kind: 'pill', el: { getBoundingClientRect: () => ({ left: 84, right: 140, top: 100, bottom: 121, width: 56, height: 21 }) } },
      { start: 5, end: 10, kind: 'pill', el: { getBoundingClientRect: () => ({ left: 139, right: 200, top: 101, bottom: 122, width: 61, height: 21 }) } },
      { start: 10, end: 20, kind: 'pill', el: { getBoundingClientRect: () => ({ left: 84, right: 200, top: 119.5, bottom: 140, width: 116, height: 20.5 }) } },
    ];

    cursor.renderSelections([{ anchor: 0, head: 20 }]);
    assert.equal(selLayer.children.length, 2, 'same-row pieces should merge into one rect');
    const row1Bottom = parseFloat(selLayer.children[0].style.top) + parseFloat(selLayer.children[0].style.height);
    const row2Top = parseFloat(selLayer.children[1].style.top);
    assert.ok(row2Top >= row1Bottom, `expected row2Top (${row2Top}) >= row1Bottom (${row1Bottom})`);
  });
});

test('sourceToVisualPosition falls back to host vline when inline span returns 0x0 rect', () => {
  withMockDocument(() => {
    const pageEl = { offsetWidth: 793.7, getBoundingClientRect: () => ({ left: 300, top: 60, width: 793.7, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const vlineEl = {
      getBoundingClientRect: () => ({ left: 384, top: 200, right: 900, bottom: 220, width: 516, height: 20 }),
    };
    const collapsedSpan = {
      closest: (sel) => (sel === '.vline' ? vlineEl : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    };
    cursor.segments = [{ start: 10, end: 10, el: collapsedSpan, textNode: null, kind: 'run' }];

    const pos = cursor.sourceToVisualPosition(10);
    assert.equal(pos.x, 84);
    assert.equal(pos.y, 140);
    assert.equal(pos.height, 20);
  });
});

test('stripSvgFileUris removes file: links across full-page SVGs', () => {
  const fullSvg = '<svg class="typst-doc"><g class="typst-page"><a xlink:href="file:///" href="file:///x"><path d="M0 0"/></a></g></svg>';
  const cleaned = stripSvgFileUris(fullSvg);
  assert.ok(!cleaned.includes('file:'), `expected all file: URIs stripped, got: ${cleaned}`);
});

test('transpiler emits soft-nl tokens between consecutive paragraph lines', () => {
  const src = 'this\nis\na\ntest';
  const compiled = TypstBidirectionalTranspiler.compile(src, []);
  const para = compiled.astNodes.find((n) => n.type === 'paragraph');
  assert.ok(para, 'expected single paragraph node');
  const softBreaks = para.inlines.filter((tok) => tok.type === 'soft-nl');
  assert.equal(softBreaks.length, 3);
  assert.deepEqual(
    softBreaks.map((sb) => [sb.start, sb.end]),
    [[4, 5], [7, 8], [9, 10]],
  );
});

test('normalizeSnippetSvg computes baseline vertical-align and strips file: links', () => {
  const sampleSvg =
    '<svg viewBox="0 0 20 14" width="20pt" height="14pt">' +
    '<g class="typst-page" transform="translate(0, 0)">' +
    '<g transform="translate(0, 1.5)">' +
    '<g transform="translate(0, 9.5)"><a href="file:///etc/passwd">x</a></g>' +
    '</g></g></svg>';
  const out = normalizeSnippetSvg(sampleSvg, 'inline-math');
  assert.ok(!out.includes('file://'), 'file: URI must be stripped from normalized SVG');
  assert.match(out, /vertical-align:\s*-4(?:\.00)?px/, `expected baseline descent ~ -4.00px in ${out}`);
});

test('mapRenderedSvgClickToSource maps clicks inside #align(center)[...] to body text, not header args', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    // 11 glyphs representing "Hello world" centered on the page
    const glyphBoxes = Array.from({ length: 11 }, (_, idx) => ({
      left: 340 + idx * 10,
      right: 349 + idx * 10,
      top: 120,
      bottom: 136,
    })).map((r) => ({
      closest: () => null,
      getBoundingClientRect: () => r,
    }));

    const svgEl = {
      getBoundingClientRect: () => ({ left: 84, right: 710, top: 116, bottom: 140, width: 626, height: 24 }),
      closest: () => null,
      querySelectorAll: () => glyphBoxes,
    };

    const src = '#align(center)[Hello world]';
    const bodyStart = src.indexOf('[') + 1;
    const bodyEnd = src.indexOf(']');
    const hitStart = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 341, 128, src);
    const hitMid = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 395, 128, src);
    const hitEnd = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 448, 128, src);

    assert.equal(hitStart, bodyStart);
    assert.ok(hitMid >= bodyStart + 4 && hitMid <= bodyStart + 7, `expected mid hit inside "Hello world", got ${hitMid}`);
    assert.equal(hitEnd, bodyEnd);
  });
});

test('sourceToVisualPosition steps past bracket-open onto empty inner paragraph inside #rect()[]', () => {
  withMockDocument(() => {
    const pageEl = { offsetWidth: 793.7, getBoundingClientRect: () => ({ left: 100, top: 20, width: 793.7, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const openBrkEl = { getBoundingClientRect: () => ({ left: 220, right: 226, top: 80, bottom: 98, width: 6, height: 18 }) };
    const innerVlineEl = { getBoundingClientRect: () => ({ left: 194, right: 690, top: 110, bottom: 130, width: 496, height: 20 }) };
    const emptyInnerRun = {
      closest: (sel) => (sel === '.vline' ? innerVlineEl : null),
      getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    };

    cursor.segments = [
      { start: 0, end: 7, el: { getBoundingClientRect: () => ({ left: 184, right: 220, top: 80, bottom: 98, width: 36, height: 18 }) }, textNode: null, kind: 'pill' },
      { start: 7, end: 8, el: openBrkEl, textNode: null, kind: 'bracket-open' },
      { start: 8, end: 8, el: emptyInnerRun, textNode: null, kind: 'run' },
      { start: 8, end: 9, el: { getBoundingClientRect: () => ({ left: 184, right: 190, top: 140, bottom: 158, width: 6, height: 18 }) }, textNode: null, kind: 'bracket-close' },
    ];

    const pos = cursor.sourceToVisualPosition(8);
    assert.equal(pos.x, 94);
    assert.equal(pos.y, 90);
  });
});

test('mapRenderedSvgClickToSource aligns .tsel math glyphs in equations accurately', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const makeGlyph = (ch, left, top, bottom) => {
      const gt = { querySelector: (sel) => (sel === '.tsel' ? { textContent: ch } : null) };
      return {
        closest: (sel) => (sel === 'g.typst-text' ? gt : null),
        getBoundingClientRect: () => ({ left, right: left + 10, top, bottom, width: 10, height: bottom - top }),
      };
    };

    const glyphs = [
      makeGlyph('𝑥', 100, 110, 126),
      makeGlyph('+', 114, 110, 126),
      makeGlyph('𝛼', 128, 110, 126),
      makeGlyph('1', 139, 118, 130),
      makeGlyph('=', 154, 110, 126),
      makeGlyph('𝑎', 172, 100, 114),
      makeGlyph('𝑏', 172, 122, 136),
    ];

    const mathContainer = { nodeType: 1 };
    const svgEl = {
      getBoundingClientRect: () => ({ left: 90, right: 200, top: 96, bottom: 140, width: 110, height: 44 }),
      closest: (sel) => (sel === '.typ-math-rendered' ? mathContainer : null),
      querySelectorAll: () => glyphs,
    };

    const src = '$ x + alpha_1 = frac(a, b) $';
    const hitAlphaLeft = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 130, 118, src);
    const hitNumA = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 179, 107, src);
    const hitDenB = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 179, 129, src);

    assert.equal(hitAlphaLeft, src.indexOf('alpha'));
    assert.equal(hitNumA, src.indexOf('a, b)') + 1);
    assert.equal(hitDenB, src.indexOf('b)') + 1);
  });
});

test('mapRenderedSvgClickToSource maps non-math .tsel bands directly into source text', () => {
  withMockDocument(() => {
    const pageEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const label = 'Caption note';
    const glyphs = Array.from(label).map((ch, idx) => {
      const gt = { querySelector: (sel) => (sel === '.tsel' ? { textContent: ch } : null) };
      return {
        closest: (sel) => (sel === 'g.typst-text' ? gt : null),
        getBoundingClientRect: () => ({ left: 120 + idx * 8, right: 127 + idx * 8, top: 180, bottom: 194, width: 7, height: 14 }),
      };
    });

    const svgEl = {
      getBoundingClientRect: () => ({ left: 100, right: 300, top: 100, bottom: 220, width: 200, height: 120 }),
      closest: () => null,
      querySelectorAll: () => glyphs,
    };

    const src = '#figure(\n  diagram(),\n  caption: [Caption note]\n)';
    const hit = cursor.mapRenderedSvgClickToSource(svgEl, 0, src.length, 120 + 8 * 8, 187, src);
    assert.equal(hit, src.indexOf('Caption note') + 8);
  });
});

test('moveByVisualLine skips same-row sibling lines to reach distinct visual rows', () => {
  withMockDocument(() => {
    const pageEl = { offsetWidth: 793.7, getBoundingClientRect: () => ({ left: 0, top: 0, width: 793.7, height: 1000 }) };
    const cursor = new TypstBidirectionalCursor(pageEl, pageEl, pageEl, pageEl);

    const makeEl = (left, right, top, bottom) => ({
      closest: () => null,
      contains: () => true,
      getBoundingClientRect: () => ({ left, right, top, bottom, width: right - left, height: bottom - top }),
    });

    const c00El = makeEl(80, 200, 100, 120);
    const c01El = makeEl(220, 340, 100, 120);
    const c10El = makeEl(80, 200, 140, 160);
    const c11El = makeEl(220, 340, 140, 160);

    cursor.visualLines = [
      { el: c00El, top: 100, bottom: 120, left: 80, right: 200, midY: 110, start: 0, end: 5 },
      { el: c01El, top: 100, bottom: 120, left: 220, right: 340, midY: 110, start: 6, end: 11 },
      { el: c10El, top: 140, bottom: 160, left: 80, right: 200, midY: 150, start: 12, end: 17 },
      { el: c11El, top: 140, bottom: 160, left: 220, right: 340, midY: 150, start: 18, end: 23 },
    ];
    cursor.segments = [
      { start: 0, end: 5, el: c00El, textNode: null, kind: 'pill' },
      { start: 6, end: 11, el: c01El, textNode: null, kind: 'pill' },
      { start: 12, end: 17, el: c10El, textNode: null, kind: 'pill' },
      { start: 18, end: 23, el: c11El, textNode: null, kind: 'pill' },
    ];

    const movedDown = cursor.moveByVisualLine(2, 1, 140);
    assert.ok(movedDown >= 12 && movedDown <= 17, `expected ArrowDown from row 0 col 0 to land in row 1 col 0 (12..17), got ${movedDown}`);

    const movedDownRight = cursor.moveByVisualLine(8, 1, 280);
    assert.ok(movedDownRight >= 18 && movedDownRight <= 23, `expected ArrowDown from row 0 col 1 to land in row 1 col 1 (18..23), got ${movedDownRight}`);
  });
});

test('isCodeBlockFocused exits when cursor moves outside the active inline code block', () => {
  const editor = Object.create(TypstWYSIWYGEditor.prototype);
  editor._activeInlineCm = { start: 10, end: 30 };
  editor._dismissedBlockAt = null;
  editor.cursors = [{ anchor: 35, head: 35 }];
  assert.equal(editor.isCodeBlockFocused(10, 30), false);

  editor.cursors = [{ anchor: 20, head: 20 }];
  assert.equal(editor.isCodeBlockFocused(10, 30), true);

  editor._dismissedBlockAt = 30;
  editor.cursors = [{ anchor: 30, head: 30 }];
  assert.equal(editor.isCodeBlockFocused(10, 30), false);
});

test('scrollCursorIntoView scrolls workspace horizontally and vertically when zoomed caret is out of view', () => {
  const editor = Object.create(TypstWYSIWYGEditor.prototype);
  editor.viewMode = 'wysiwyg';
  editor._activeInlineCm = null;
  editor.workspaceEl = {
    clientWidth: 400,
    clientHeight: 300,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 };
    },
  };
  editor.cursorEngine = {
    _caretEls: [{
      style: {},
      getBoundingClientRect() {
        return { left: 520, right: 522, top: 410, bottom: 430, width: 2, height: 20 };
      },
    }],
  };

  editor.scrollCursorIntoView();
  assert.ok(editor.workspaceEl.scrollLeft > 0, `expected scrollLeft > 0, got ${editor.workspaceEl.scrollLeft}`);
  assert.ok(editor.workspaceEl.scrollTop > 0, `expected scrollTop > 0, got ${editor.workspaceEl.scrollTop}`);
});

function editorWith(source, selected) {
  const editor = Object.create(TypstWYSIWYGEditor.prototype);
  editor.rawSource = source;
  const at = source.indexOf(selected);
  editor.cursors = [{ anchor: at, head: at + selected.length }];
  editor.pushUndo = () => {};
  editor.render = () => {};
  editor.selection = () => editor.rawSource.slice(editor.cursors[0].anchor, editor.cursors[0].head);
  return editor;
}

test('line spacing applies to the selected paragraphs only and can be changed and undone', () => {
  const source = '#set par(leading: 0.8em)\n\nOne here.\n\nTwo #emph[here].\n\nThree here.';
  const editor = editorWith(source, 'Two #emph[here].');
  editor._applyLeadingSpacing('1.35em');
  assert.equal(editor.rawSource, '#set par(leading: 0.8em)\n\nOne here.\n\n#set par(leading: 1.35em)\nTwo #emph[here].\n#set par(leading: 0.8em)\n\nThree here.');
  assert.equal(editor.selection(), 'Two #emph[here].');
  editor._applyLeadingSpacing('1.05em');
  assert.equal(editor.rawSource, '#set par(leading: 0.8em)\n\nOne here.\n\n#set par(leading: 1.05em)\nTwo #emph[here].\n#set par(leading: 0.8em)\n\nThree here.');
  editor._applyLeadingSpacing('0.8em');
  assert.equal(editor.rawSource, source);
});

test('the equation buttons unwrap or convert an equation instead of nesting dollars', () => {
  const editor = editorWith('He said "a $x + y$ b', 'x + y');
  editor._toggleEquation(editor.cursors[0].anchor, editor.cursors[0].head, true);
  assert.equal(editor.rawSource, 'He said "a $ x + y $ b');
  editor._toggleEquation(editor.cursors[0].anchor, editor.cursors[0].head, true);
  assert.equal(editor.rawSource, 'He said "a x + y b');
  assert.equal(editor.selection(), 'x + y');
  assert.equal(editor._toggleEquation(editor.cursors[0].anchor, editor.cursors[0].head, false), false);
});

test('content functions complete with brackets in markup only', () => {
  assert.deepEqual(contentCallInsert('footnote', 'a #footno', 3, 9, 'footnote()'), { insert: 'footnote[]', cursorBack: 1 });
  assert.deepEqual(contentCallInsert('footnote', 'a #footno[x]', 3, 9, 'footnote()'), { insert: 'footnote', cursorBack: 0 });
  assert.equal(contentCallInsert('footnote', '#set footno', 5, 11, 'footnote()'), null);
  assert.equal(contentCallInsert('table', '#tab', 1, 4, 'table()'), null);
});

test('source diff keeps an edited paragraph on one row next to an inserted one', () => {
  const rows = mergeSources('The quick brown fox jumps.\n\nEnd', 'New intro.\n\nThe quick red fox jumps.\n\nEnd');
  assert.deepEqual(rows.map((r) => r.kind), ['ins', 'ins', 'mod', '', '']);
  assert.deepEqual(rows[2].parts.map((p) => p.op), ['', 'del', 'ins', '']);
});

test('an escaping backslash is not part of the text', () => {
  const src = 'It costs \\$5 and \\#3, \\u{1f600} too';
  const texts = (cursors) => TypstBidirectionalTranspiler.compile(src, cursors).astNodes[0].inlines;
  const runs = texts([]);
  expect(runs.map((t) => t.type)).toEqual(['text', 'text', 'text']);
  expect(runs.map((t) => t.text).join('')).toBe('It costs $5 and #3, \\u{1f600} too');
  for (const run of runs) expect(src.slice(run.start, run.end)).toBe(run.text);

  // Right after it has been typed, the backslash still shows.
  const at = src.indexOf('\\') + 1;
  expect(texts([at]).map((t) => t.text).join('')).toContain('\\$5');
});

test('spell check leaves out addresses, codes and names in capitals', () => {
  const words = (text) => proseWords(text).map((w) => w.word);
  assert.deepEqual(words("They don’t recieve it."), ['They', 'don’t', 'recieve', 'it']);
  assert.deepEqual(words('See example.com/teh or me@site.org, NASA, iPhone and H2O'), ['See', 'or', 'and']);
  assert.deepEqual(words('well-knwon'), ['well', 'knwon']);
});

test('similar words are one letter or one swap apart', () => {
  for (const [a, b] of [['Zibblat', 'Ziblat'], ['Gramci', 'Gramsci'], ['teh', 'the'], ['cat', 'cut']]) assert.ok(nearlyEqual(a, b), a + ' ' + b);
  for (const [a, b] of [['same', 'same'], ['Weber', 'Mosca'], ['form', 'forums']]) assert.ok(!nearlyEqual(a, b), a + ' ' + b);
});

test('letter outlines keep their place when drawings are simplified', () => {
  const m = parseTransform('translate(10, 20) scale(2,-2)');
  assert.deepEqual(m, [2, 0, 0, -2, 10, 20]);
  assert.equal(transformPath('M 1 2 L 3 -4 Q 5 6 7 8 Z ', m), 'M12 16l4 12q4 -20 8 -24z');
  // A second contour starts from where the first one began.
  assert.equal(transformPath('M 0 0 L 1 0 L 1 1 Z M 3 3 L 4 3 Z ', [1, 0, 0, 1, 5, 5]), 'M5 5l1 0l0 1zm3 3l1 0z');
  assert.equal(transformPath('m 1 2', m), null);
  assert.equal(parseTransform('rotate(3)'), null);
});

test('a file of nothing but code is told apart from a document', () => {
  const codeOnly = (src) => isCodeOnly(TypstBidirectionalTranspiler.compile(src, []).astNodes);
  expect(codeOnly('#import "a.typ": b\n\n// Styles\n#let project(body) = {\n  set text(size: 10pt)\n\n  body\n}\n')).toBe(true);
  expect(codeOnly('#let x = 1\n\nSome words.\n')).toBe(false);
  expect(codeOnly('#set page(width: 10cm)\n#include "part.typ"\n')).toBe(false);
  expect(codeOnly('')).toBe(false);
});

test('a line of nothing but spaces ends a paragraph', () => {
  const src = 'One.\n  \nTwo.\n \t\n\nThree.';
  const nodes = TypstBidirectionalTranspiler.compile(src, []).astNodes;
  assert.deepEqual(nodes.map((n) => [n.type, src.slice(n.start, n.end)]), [
    ['paragraph', 'One.'], ['empty-line', '  \n'],
    ['paragraph', 'Two.'], ['empty-line', ' \t\n'], ['empty-line', '\n'],
    ['paragraph', 'Three.'],
  ]);
});

test('a drag onto a drawn equation selects all of it', () => {
  const pill = (start, end, tagName, whole) => ({
    start, end, kind: 'pill',
    el: {
      tagName,
      hasAttribute: () => Boolean(whole),
      getAttribute: (name) => String(whole[name === 'data-whole-start' ? 0 : 1]),
    },
  });
  const engine = Object.create(TypstBidirectionalCursor.prototype);
  engine.segments = [
    { start: 0, end: 10, kind: 'run' },
    pill(10, 15, 'SPAN', [10, 20]), pill(15, 20, 'SPAN', [10, 20]),
    pill(30, 40, 'DIV'),
  ];
  const snap = (anchor, head) => { const r = engine.snapSelection(anchor, head); return [r.anchor, r.head]; };
  assert.deepEqual(snap(2, 32), [2, 40]);
  assert.deepEqual(snap(2, 30), [2, 40]);
  assert.deepEqual(snap(40, 32), [40, 30]);
  assert.deepEqual(snap(32, 2), [40, 2]);
  assert.deepEqual(snap(2, 15), [2, 20]);
  assert.deepEqual(snap(2, 10), [2, 10]);
  assert.deepEqual(snap(32, 35), [32, 35]);
});

test('web addresses in text are links, not comments', () => {
  const inlines = (src) => TypstBidirectionalTranspiler.compile(src, []).astNodes[0].inlines;
  const shown = (src) => inlines(src).map((t) => [t.type, src.slice(t.start, t.end), Boolean(t.url)]);
  assert.deepEqual(shown('See https://a.b/c_d(e), then *go*'), [
    ['text', 'See ', false], ['text', 'https://a.b/c_d(e)', true], ['text', ', then ', false], ['styled-span', '*go*', false],
  ]);
  assert.equal(inlines('Text // comment')[1].type, 'inline-comment');
  const link = inlines('A #link("https://a.b")[see https://c.d] end');
  assert.deepEqual(link.map((t) => t.type), ['text', 'inline-func', 'text']);
  assert.equal(link[1].children[1].text, 'https://c.d');
});

test('an equation on its own line is only a block with space inside both dollar signs', () => {
  const types = (src) => TypstBidirectionalTranspiler.compile(src, []).astNodes.map((n) => n.type);
  assert.deepEqual(types('so:\n$ a = b $\nThis'), ['paragraph', 'block-math', 'paragraph']);
  assert.deepEqual(types('so:\n$\n  a = b\n$\nThis'), ['paragraph', 'block-math', 'paragraph']);
  for (const math of ['$ a = b$', '$a = b $', '$a = b$', '$a\n = b$', '$n$ is even']) {
    assert.deepEqual(types('so:\n' + math + '\nThis'), ['paragraph'], math);
    assert.deepEqual(types(math + '\nThis'), ['paragraph'], math);
  }
  const inlines = TypstBidirectionalTranspiler.compile('so:\n$a\n = b$\nThis', []).astNodes[0].inlines;
  assert.deepEqual(inlines.map((t) => t.type), ['text', 'soft-nl', 'math', 'soft-nl', 'text']);
});

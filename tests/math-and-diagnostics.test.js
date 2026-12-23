import test from 'node:test';
import assert from 'node:assert/strict';

import { TypstScopeEvaluator } from '../src/scope.js';
import { TypstBidirectionalTranspiler } from '../src/transpiler.js';
import { TypstSyntaxHighlighter } from '../src/highlight.js';
import { typstStreamLanguage } from '../src/code-editor.js';
import { extractPreambleLines } from '../src/preamble.js';
import { TypstVFS } from '../src/vfs.js';
import { TypstWasmBridge, mapOffset } from '../src/wasm-bridge.js';

const MANNOT_DOC = [
  '#import "@preview/mannot:0.4.0": *',
  '#set page(width: auto, height: auto, margin: (left: 4cm, top: 2cm, rest: 1cm), fill: white)',
  '#set text(24pt)',
  '',
  '$',
  '  markul(p_i, #<p>)',
  '  = markrect(',
  '    exp(- mark(beta, #<beta>, #red) mark(E_i, #<E>, #green)),',
  '    #<fac>, #blue,',
  '  ) / markhl(sum_j exp(- beta E_j), #<Z>)',
  '  //',
  '  #annot(<p>, pos: bottom + left)[Probability of \\ state $i$]',
  '  #annot(<beta>, pos: top + left, dy: -1.5em, leader-connect: "elbow")[Inverse temperature]',
  '  #annot(<E>, pos: top + right, dy: -1em)[Energy]',
  '  #annot(<fac>, pos: top + left)[Boltzmann factor]',
  '  #annot(<Z>)[Partition function]',
  '$',
  '',
].join('\n');

const BOXED_MANNOT_DOC = [
  '#set page(paper: "a4")',
  '#set text(font: "New Computer Modern", size: 11pt)',
  '#let tsat = $"3-SAT"$',
  '#let memo = "memo"',
  '#import "@preview/mannot:0.3.1": markrect ',
  '#let boxed(content) = markrect($content space space$)',
  '',
  '#align(center)[',
  '  #block(text(weight: 700, 1.75em, "CS280 - Homework 10 - Part 2"))',
  ']',
  '',
  'Take some instance $phi$ of #tsat and #memo.',
  '',
  '$boxed(==>)$',
  '',
].join('\n');

test('transpiler keeps multi-line mannot equation as a single block-math node', () => {
  const scope = TypstScopeEvaluator.createScope();
  const blocks = TypstBidirectionalTranspiler.parseBlockRange(
    MANNOT_DOC,
    0,
    MANNOT_DOC.length,
    scope,
    [],
    [],
    [],
    [],
  );
  const mathBlocks = blocks.filter((block) => block.type === 'block-math');
  assert.equal(mathBlocks.length, 1);

  const mathBlock = mathBlocks[0];
  assert.ok(mathBlock.mathSrc.includes('markul(p_i, #<p>)'));
  assert.ok(mathBlock.mathSrc.includes('#annot(<p>, pos: bottom + left)[Probability of \\ state $i$]'));
  assert.ok(mathBlock.mathSrc.includes('#annot(<Z>)[Partition function]'));

  const extraParagraphs = blocks.filter(
    (block) => block.type === 'paragraph' && block.inlines?.some((inl) => inl.text?.includes('#annot'))
  );
  assert.equal(extraParagraphs.length, 0);
});

test('extractPreambleLines preserves named package imports with version colons', () => {
  const preamble = extractPreambleLines(BOXED_MANNOT_DOC, '$boxed(==>)$', 'inline-math');
  assert.ok(preamble.includes('#import "@preview/mannot:0.3.1": markrect'));
  assert.ok(preamble.includes('#let boxed(content) = markrect($content space space$)'));
  assert.ok(!preamble.includes('#set page(paper: "a4")'));
});

test('transpiler uses typst-wasm-block for #align and marks rich math vars for WASM rendering', () => {
  const scope = TypstScopeEvaluator.createScope();
  const blocks = TypstBidirectionalTranspiler.parseBlockRange(
    BOXED_MANNOT_DOC,
    0,
    BOXED_MANNOT_DOC.length,
    scope,
    [],
    [],
    [],
    [],
  );
  const alignBlock = blocks.find((b) => b.type === 'typst-wasm-block' && b.fnName === 'align');
  assert.ok(alignBlock, 'expected #align(...)[...] to parse as typst-wasm-block');
  assert.ok(alignBlock.raw.includes('#block(text(weight: 700, 1.75em'));

  const para = blocks.find((b) => b.type === 'paragraph');
  assert.ok(para);
  const tsatTok = para.inlines.find((tok) => tok.type === 'var-ref' && tok.varName === 'tsat');
  const memoTok = para.inlines.find((tok) => tok.type === 'var-ref' && tok.varName === 'memo');
  assert.equal(tsatTok?.valType, 'raw');
  assert.equal(memoTok?.valType, 'string');
});

test('transpiler keeps unclosed figure/fletcher error regions as healed code blocks and handles apostrophes', () => {
  const docWithApostrophe = [
    '#figure(',
    '  fletcher.diagram(',
    '    cell-size: 15mm,',
    '    $ G edge(f, ->) edge("d", pi, ->>) & im(f) \\',
    '      G slash ker(f) edge("ur", tilde(f), "hook-->") $,',
    '  ),',
    '  caption: [A commutative-style diagram using Fletcher\'s math-mode syntax.],',
    ') <fig-math-diagram>',
  ].join('\n');
  const compiledValid = TypstBidirectionalTranspiler.compile(docWithApostrophe, []);
  const figNode = compiledValid.astNodes.find((n) => n.type === 'typst-wasm-block' && n.fnName === 'figure');
  assert.ok(figNode, 'apostrophe inside caption must not unbalance #figure(...)');
  assert.equal(Boolean(figNode.healed), false);

  const labelPara = compiledValid.astNodes.find((n) => n.type === 'paragraph');
  assert.ok(labelPara);
  const labelTok = labelPara.inlines.find((t) => t.type === 'label');
  assert.equal(labelTok?.name, 'fig-math-diagram');

  const brokenDoc = docWithApostrophe.replace('  ),\n', '  ,\n');
  const compiledBroken = TypstBidirectionalTranspiler.compile(brokenDoc, []);
  const brokenNode = compiledBroken.astNodes.find((n) => n.type === 'typst-wasm-block' && n.fnName === 'figure');
  assert.ok(brokenNode, 'broken #figure(...) must stay a single healed typst-wasm-block');
  assert.equal(brokenNode.healed, true);
  assert.equal(compiledBroken.astNodes.filter((n) => n.type === 'paragraph' && /fletcher/.test(brokenDoc.slice(n.start, n.end))).length, 0);
});

test('transpiler parses labels and editable inline formatting functions', () => {
  const compiled = TypstBidirectionalTranspiler.compile('This is a #rect[test] <lbl-1>\n#highlight[important]', []);
  const paras = compiled.astNodes.filter((n) => n.type === 'paragraph');
  assert.equal(paras.length, 2);
  const rectTok = paras[0].inlines.find((t) => t.type === 'inline-func' && t.fnName === 'rect');
  assert.ok(rectTok);
  assert.equal(rectTok.children[0].text, 'test');
  const lblTok = paras[0].inlines.find((t) => t.type === 'label');
  assert.equal(lblTok?.name, 'lbl-1');
  const hlTok = paras[1].inlines.find((t) => t.type === 'inline-func' && t.fnName === 'highlight');
  assert.ok(hlTok);
});

test('findMathClose handles nested inline math, comments, strings, and unbalanced brackets', () => {
  const nestedDoc = '$ x + #annot(<p>)[state $i$] $';
  assert.equal(TypstBidirectionalTranspiler.findMathClose(nestedDoc, 1), nestedDoc.length - 1);

  const commentedDoc = '$\n  a + b\n  // $ ignored\n$';
  assert.equal(TypstBidirectionalTranspiler.findMathClose(commentedDoc, 1), commentedDoc.length - 1);

  const quotedDoc = '$ x + "$" + y $';
  assert.equal(TypstBidirectionalTranspiler.findMathClose(quotedDoc, 1), quotedDoc.length - 1);

  const intervalDoc = '$ [0, 1) $';
  assert.equal(TypstBidirectionalTranspiler.findMathClose(intervalDoc, 1), intervalDoc.length - 1);

  const unclosedInterval = '$ [0, 1)';
  assert.equal(TypstBidirectionalTranspiler.findMathClose(unclosedInterval, 1), -1);
});

test('syntax highlighter preserves labels and tokenizes math delimiters individually', () => {
  const scope = TypstScopeEvaluator.createScope();
  const html = TypstSyntaxHighlighter.renderSyntaxSpan(
    'markul(p_i, #<p>, #red) + 50% $i$ // note',
    0,
    'tok-test',
    scope,
  );
  assert.ok(html.includes('tok-fn'), 'expected function token class');
  assert.ok(html.includes('tok-label'), 'expected label token class');
  assert.ok(html.includes('tok-math'), 'expected math token class');
  assert.ok(html.includes('tok-comment'), 'expected comment token class');
  assert.ok(html.includes('50'), 'expected number preserved');
  assert.ok(html.includes('#&lt;p&gt;'));
});

test('syntax highlighter keeps numbers whole in code args and plain inside content blocks', () => {
  const snippet = '#align(center)[\n#block(text(weight: 700, 1.75em)[CS280 Homework 10 Part 3])]';
  const html = TypstSyntaxHighlighter.renderSyntaxSpan(snippet, 0, 'tok-test', TypstScopeEvaluator.createScope());
  assert.ok(html.includes('<span class="tok-num" data-seg-start="36" data-seg-end="39" data-seg-kind="tok-test">700</span>'), '700 must be a single tok-num span');
  assert.ok(html.includes('>1.75em</span>'), '1.75em must be highlighted');
  assert.ok(html.includes('<span class="t-run" data-seg-start="64" data-seg-end="66" data-seg-kind="tok-test">10</span>'), 'prose numbers inside [...] should not be styled as code numbers');

  const tokens = [];
  const tree = typstStreamLanguage.parser.parse(snippet);
  const cur = tree.cursor();
  do {
    if (cur.name && cur.from < cur.to && cur.name !== 'Document') {
      tokens.push({ name: cur.name, text: snippet.slice(cur.from, cur.to) });
    }
  } while (cur.next());
  assert.ok(tokens.some((t) => t.name === 'number' && t.text === '700'), 'CodeMirror stream parser must emit whole 700 number token');
  assert.ok(tokens.some((t) => t.name === 'number' && t.text === '1.75em'), 'CodeMirror stream parser must emit 1.75em number token');
  assert.ok(tokens.some((t) => t.name === 'variableName.function' && t.text === 'text'), 'nested text(...) must be highlighted as function');
  assert.ok(!tokens.some((t) => t.name === 'number' && (t.text === '10' || t.text === '3')), 'prose inside [...] must remain plain text');
});

test('complex wrapper blocks route to typst-wasm-block immediately when typing #align', () => {
  for (const sample of ['#align', '#align ', '#align(', '#align(center)', '#align(center)[hi]', '#rect()[Test]']) {
    const compiled = TypstBidirectionalTranspiler.compile(sample, [sample.length]);
    assert.equal(compiled.astNodes.length, 1, `expected single block for ${JSON.stringify(sample)}`);
    assert.equal(compiled.astNodes[0].type, 'typst-wasm-block', `expected typst-wasm-block for ${JSON.stringify(sample)}`);
  }
  const awaiting = TypstBidirectionalTranspiler.compile('#align(center)', [14]);
  assert.equal(awaiting.astNodes[0].awaitingBody, true);
  assert.equal(awaiting.astNodes[0].incomplete, true);

  const spacePreserved = TypstBidirectionalTranspiler.compile('#align ', [7]);
  assert.equal(spacePreserved.astNodes[0].end, 7);

  const twoArgAlign = TypstBidirectionalTranspiler.compile('#align(center, text(weight: 700)[Title])', [0]);
  assert.equal(twoArgAlign.astNodes.length, 1);
  assert.equal(twoArgAlign.astNodes[0].type, 'typst-wasm-block');
  assert.equal(twoArgAlign.astNodes[0].awaitingBody, undefined);
});

test('snippet render pass prunes stale slotErrors and setLspDiagnostics drops errors after clean compile', () => {
  const prevActive = TypstVFS.activeFile;
  const prevFiles = { ...TypstVFS.files };
  try {
    TypstVFS.activeFile = 'main.typ';
    TypstVFS.files['main.typ'] = { name: 'main.typ', content: '= Hello\n$ x $', dirty: false };

    const epoch = TypstWasmBridge._snippetEpoch;
    TypstWasmBridge.slotErrors = {
      [`${epoch}:main.typ:block-math#0`]: { severity: 'error', line: 1, character: 0, message: 'stale snippet err' },
      [`${epoch}:main.typ:block-math#1`]: { severity: 'error', line: 2, character: 0, message: 'active snippet err' },
    };

    TypstWasmBridge.beginSnippetRenderPass();
    TypstWasmBridge._activeSlotKeysInPass.add(`${epoch}:main.typ:block-math#1`);
    TypstWasmBridge.endSnippetRenderPass();

    assert.equal(Object.keys(TypstWasmBridge.slotErrors).length, 1);
    assert.ok(TypstWasmBridge.slotErrors[`${epoch}:main.typ:block-math#1`]);

    TypstWasmBridge.diagnostics = [];
    TypstWasmBridge._lastCleanCompiledFile = 'main.typ';
    TypstWasmBridge._lastCleanCompiledSource = '= Hello\n$ x $';
    TypstWasmBridge.setLspDiagnostics([
      { severity: 'error', message: 'stale lsp error', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
      { severity: 'warning', message: 'lsp warning', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
    ]);

    assert.equal(TypstWasmBridge.lspDiagnostics.length, 1);
    assert.equal(TypstWasmBridge.lspDiagnostics[0].severity, 'warning');
  } finally {
    TypstWasmBridge.slotErrors = {};
    TypstWasmBridge.lspDiagnostics = [];
    TypstWasmBridge._lastCleanCompiledFile = null;
    TypstWasmBridge._lastCleanCompiledSource = null;
    TypstVFS.activeFile = prevActive;
    TypstVFS.files = prevFiles;
  }
});

test('offsets between two edits map to the same text', () => {
  const was = '#rgb("#ffe599")[T]\n- One and two\n- Three\n\n- [ ] Four\n- [ ] Five\n';
  const edits = [
    was.replace('"#ffe599"', 'col').replace('] Five', 'x] Five').replace('[ x', '[x'),
    was.replace('"#ffe599"', 'col').replace('- Three', '- Three\n- New').replace('Five', 'Fives'),
    'Intro\n' + was.replace('Five', 'Fives'),
  ];
  for (const now of edits) {
    for (const text of ['- One', 'two', '- Three', '- [ ] Four', 'Four']) {
      assert.equal(mapOffset(now.indexOf(text), now, was), was.indexOf(text), text);
      assert.equal(mapOffset(was.indexOf(text), was, now), now.indexOf(text), text);
    }
  }
});

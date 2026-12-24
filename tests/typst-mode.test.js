import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTypstOffset, closeStatements, closesFence, completesMk, fencePairAt, opensFence } from '../src/typst-mode.js';
import { TypstBidirectionalTranspiler } from '../src/transpiler.js';
import { extractPreambleLines, topLevelStatements } from '../src/preamble.js';

const modeAt = (marked) => {
  const i = marked.indexOf('|');
  return classifyTypstOffset(marked.replace('|', ''), i).mode;
};

test('classifyTypstOffset keeps prose parentheses in markup', () => {
  assert.equal(modeAt('politicians (who live off|'), 'markup');
  assert.equal(modeAt('#text(red)[hi] then |'), 'markup');
  assert.equal(modeAt('see https://exa|mple.com'), 'markup');
  assert.equal(modeAt('#let f(x) = x\nprose |'), 'markup');
});

test('classifyTypstOffset detects code, math, strings, comments, raw', () => {
  assert.equal(modeAt('#ali|'), 'code');
  assert.equal(modeAt('#align(|)'), 'code');
  assert.equal(modeAt('$x + al|$'), 'math');
  assert.equal(modeAt('$x + #ali|$'), 'code');
  assert.equal(modeAt('#set text(font: "EB |")'), 'string');
  assert.equal(modeAt('// comment |'), 'comment');
  assert.equal(modeAt('`raw |code`'), 'raw');
  assert.equal(modeAt('#show heading: it => [Big |]'), 'markup');
});

test('multi-line inline function calls parse as one block', () => {
  const src = '#text(size: 10pt)[\n#align(right)[\n  Name\n]]\n';
  const nodes = TypstBidirectionalTranspiler.compile(src, []).astNodes;
  assert.equal(nodes[0].type, 'typst-wasm-block');
  assert.equal(src.slice(nodes[0].callStart, nodes[0].end), '#text(size: 10pt)[\n#align(right)[\n  Name\n]]');
  assert.ok(!nodes.some((n) => n.type === 'paragraph'));
});

test('code statements separated by several blank lines stay in one group', () => {
  const nodes = TypstBidirectionalTranspiler.compile('#let a = 1\n\n\n#let b = 2\n\nHello\n', []).astNodes;
  assert.equal(nodes[0].type, 'code-group');
  assert.equal(nodes.filter((n) => n.type === 'code-group').length, 1);
});

test('code being edited keeps blank and half-typed lines until prose is typed', () => {
  const typed = (code, added, after = '\n\nText\n') => {
    const end = code.length + added.length;
    const src = code + added + after;
    const first = TypstBidirectionalTranspiler.compile(src, [end], { start: 0, end }).astNodes[0];
    return src.slice(first.callStart, first.tailEnd || first.end);
  };
  for (const code of ['#let a = 1', '// note', '#rect(width: 1cm)', '#table(columns: 1, [a])', '```\nx\n```']) {
    for (const added of ['\n', '\n\n\n', '\n   ', '  ', '\n\n/', '\n#le', '\n// more', '\n// more\n\n']) {
      assert.equal(typed(code, added), code + added);
      assert.equal(typed(code, added, ''), code + added);
      assert.equal(typed(code, added, '\nText'), code + added);
    }
    assert.equal(typed(code, '\n\nHello'), code);
  }
});

test('lines typed above the code being edited belong to it', () => {
  const kinds = { '#let a = 1': 'dir:', '// note': 'dir:', '#rect(width: 1cm)': 'wb:', '#table(columns: 1, [a])': 'wb:', '```\nx\n```': 'cb:' };
  for (const [code, key] of Object.entries(kinds)) {
    for (const before of ['', 'Text\n\n', '#let z = 0\n\nText\n']) {
      for (const added of ['\n', '\n\n\n', '  ', '\n/\n', '#le\n', '// more\n', '// more\n\n']) {
        const src = before + added + code + '\n\nText\n';
        const start = before.length;
        const caret = start + added.trimEnd().length;
        const openCode = { key: key + start, start, end: start + added.length + code.length };
        const at = JSON.stringify([before, added, code]);
        const own = TypstBidirectionalTranspiler.compile(src, [caret], openCode).astNodes
          .filter((n) => n.callStart !== undefined && n.callStart >= start);
        assert.equal(own.length, 1, at);
        const from = own[0].leadStart !== undefined ? own[0].leadStart : own[0].callStart;
        assert.equal(src.slice(from, own[0].tailEnd || own[0].end), added + code, at);
      }
    }
  }
});

test('citations parse as grouped tokens with supplements', () => {
  const src = 'See @a[p. 2] @b and me\\@x.com.\n';
  const par = TypstBidirectionalTranspiler.compile(src, []).astNodes[0];
  const cites = par.inlines.filter((t) => t.type === 'cite');
  assert.equal(cites.length, 1);
  assert.deepEqual(cites[0].items.map((i) => i.key), ['a', 'b']);
  assert.equal(src.slice(cites[0].items[0].suppStart, cites[0].items[0].suppEnd), 'p. 2');
});

test('extractPreambleLines result is stable across cached calls', () => {
  const src = '#set page(width: 10cm)\n#let x = 1\nBody\n';
  const a = extractPreambleLines(src, '$x$', 'inline-math');
  const b = extractPreambleLines(src, '$x$', 'inline-math');
  assert.equal(a, b);
  assert.ok(!a.includes('#set page'));
  assert.ok(a.includes('#let x = 1'));
});

test('extractPreambleLines skips statements nested in content blocks', () => {
  const src = [
    '#set text(size: 12pt)',
    '#align(left)[',
    '  #set text(fill: luma(100))',
    '  Author (with "quotes" and a // url-free comment',
    ']',
    '#box[#let inner = 1]',
    'Prose with (unbalanced paren and https://example.com link.',
    '#let after = 2',
  ].join('\n');
  const pre = extractPreambleLines(src, '#align(center)[x]', 'block-typst');
  assert.ok(pre.includes('#set text(size: 12pt)'));
  assert.ok(pre.includes('#let after = 2'));
  assert.ok(!pre.includes('luma(100)'));
  assert.ok(!pre.includes('#let inner'));
});

test('extractPreambleLines only includes statements before the snippet offset', () => {
  const src = '#let a = 1\nTitle\n#set par(leading: 2em)\nBody\n';
  const titleAt = src.indexOf('Title');
  const pre = extractPreambleLines(src, 'Title', 'block-typst', titleAt);
  assert.ok(pre.includes('#let a = 1'));
  assert.ok(!pre.includes('#set par'));
  assert.ok(extractPreambleLines(src, 'Body', 'block-typst', src.indexOf('Body')).includes('#set par'));
});

test('"mk" starts an equation as a word of its own in prose', () => {
  const completes = (marked) => completesMk(marked.replace('|', ''), marked.indexOf('|'));
  for (const text of ['m|', 'let m|', '- m|', '(m|)', '#rect[m|]', 'line\nm| more']) assert.ok(completes(text), text);
  for (const text of ['hm|', 'm|e', '$m|$', '#m|', '#rect(m|)', '`m|`', '// m|', '@m|', 'a_m|']) assert.ok(!completes(text), text);
});

test('a third backtick opens a fence, except in raw text, comments and escapes', () => {
  const at = (fn, marked) => fn(marked.replace('|', ''), marked.indexOf('|'));
  for (const s of ['``|', 'text\n\n``|\n\nmore', '  ``|', '#let a = ``|']) assert.equal(at(opensFence, s), true, s);
  for (const s of ['`|', '```|', '\\``|', '``|word', '```\ncode\n``|\n```', '// ``|']) assert.equal(at(opensFence, s), false, s);
});

test('the caret between two fences is found, with the language and indentation', () => {
  const at = (marked) => fencePairAt(marked.replace('|', ''), marked.indexOf('|'));
  assert.deepEqual(at('```|```'), { ticks: 3, lang: '', indent: '' });
  assert.deepEqual(at('text\n  ```py|```\nmore'), { ticks: 3, lang: 'py', indent: '  ' });
  for (const s of ['```py|\n```', '```print(1) |```', '```\na\n```|', '``|``']) assert.equal(at(s), null, s);
});

test('typing the closing fence steps over the one that is there', () => {
  const at = (marked) => closesFence(marked.replace('|', ''), marked.indexOf('|'));
  for (const s of ['```|```', '````|``', '`````|`', '```py x|```', '```py x``|`']) assert.equal(at(s), true, s);
  for (const s of ['``````|', '``|', '```\nx\n|```', '```\nx\n```|']) assert.equal(at(s), false, s);
});

test('a missing quote or bracket in a statement leaves the rest of the document alone', () => {
  const rest = '\n#set par(justify: true)\n\n= Title\nSome "quoted" prose (here).\n';
  for (const broken of ['#set text(font: "Arial, size: 11pt)', '#set text(font: Arial", size: 11pt)', '#set text(font: "Arial"', '#set text(\n  font: "Arial,\n  size: 11pt,\n)']) {
    const src = broken + rest;
    assert.deepEqual(topLevelStatements(src).map((s) => s.text), [broken, '#set par(justify: true)'], broken);
    const { astNodes, scope } = TypstBidirectionalTranspiler.compile(src, []);
    assert.ok(astNodes.some((n) => n.type === 'heading'), broken);
    assert.ok(astNodes.some((n) => n.type === 'paragraph'), broken);
    assert.deepEqual(scope.brokenSets, ['text'], broken);
  }
});

test('statements that rightly span lines are kept whole', () => {
  for (const code of ['#let note(body) = [\n#set text(red)\n\n= Title\nDon\'t stop #body\n]', '#let f(x) = {\n  let y = "a"\n\n  y\n}', '#set page(\n  margin: 1cm,\n\n  header: [Name: x],\n)']) {
    assert.deepEqual(topLevelStatements(code + '\n\nText').map((s) => s.text), [code]);
    assert.deepEqual(TypstBidirectionalTranspiler.compile(code + '\n\nText', []).scope.brokenSets, []);
  }
});

test('a missing comma marks the set rule as broken', () => {
  const broken = (src) => TypstBidirectionalTranspiler.compile(src, []).scope.brokenSets;
  assert.deepEqual(broken('#set text(font: "Arial" size: 11pt)\n\nText'), ['text']);
  assert.deepEqual(broken('#set text(font: "Arial", size: 11pt)\n\nText'), []);
});

test('code is closed for colouring, and offsets lead back', () => {
  const src = '#set text(font: "Arial)\nText';
  const closed = closeStatements(src, topLevelStatements(src));
  assert.equal(closed.source, '#set text(font: "Arial")\nText');
  assert.equal(closed.toSource(closed.source.indexOf('Text')), src.indexOf('Text'));
  assert.equal(closed.toSource(5), 5);
});

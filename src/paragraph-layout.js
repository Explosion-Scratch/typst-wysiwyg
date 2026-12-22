import { buildItems, breakParagraph, layoutLines, defaultBuildOptions, defaultBreakOptions, ItemType } from 'justif/core';
import { hyphenateEnUS } from 'justif/hyphenate/en-us';
import { TypstWasmBridge } from './wasm-bridge.js';

// Lays prose out like the compiled document: every paragraph gets the text and
// paragraph settings Typst uses at that spot, justified ones are broken into
// lines with justif (TeX's algorithm, as Typst does), and page breaks go
// between the resulting lines.

var EDITING = '.src-expanded, .math-wrapper, .cm-editor, .typ-inline-quote, .typ-inline-footnote';
var ATOMIC = '.code-chip, .typ-label-chip, .typ-inline-rect, .var-substituted, .typ-ref-rendered';
var WIDTH_CACHE_MAX = 20000;

var canvasCtx = null;
var widthCache = new Map();

function textWidth(text, run) {
  var key = run.fontKey + '\n' + text;
  var width = widthCache.get(key);
  if (width === undefined) {
    if (!canvasCtx) canvasCtx = document.createElement('canvas').getContext('2d');
    canvasCtx.font = run.font;
    if ('letterSpacing' in canvasCtx) canvasCtx.letterSpacing = run.letterSpacing;
    width = canvasCtx.measureText(text).width;
    if (widthCache.size > WIDTH_CACHE_MAX) widthCache.clear();
    widthCache.set(key, width);
  }
  return width;
}

var measure = {
  width: textWidth,
  charAdvance: textWidth,
};

function px(value) {
  return parseFloat(value) || 0;
}

// Splits a line's DOM into segments (separated by forced breaks) of leaves:
// text spans that may be broken, and objects that may not. Null when the line
// is being edited or holds something that cannot be measured this way.
function readLine(line) {
  if (line.querySelector(EDITING)) return null;
  var k = line.offsetWidth ? line.getBoundingClientRect().width / line.offsetWidth : 1;
  var cs = getComputedStyle(line);
  var width = line.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  if (!(width > 40) || !(k > 0)) return null;

  var runs = [];
  var runIndex = new Map();
  var runFor = function(el) {
    var s = getComputedStyle(el);
    var font = [s.fontStyle, s.fontVariantCaps === 'small-caps' ? 'small-caps' : 'normal', s.fontWeight, s.fontSize, s.fontFamily].join(' ');
    var letterSpacing = s.letterSpacing === 'normal' ? '0px' : s.letterSpacing;
    var key = font + '|' + letterSpacing;
    if (!runIndex.has(key)) {
      var run = { fontKey: key, font: font, letterSpacing: letterSpacing, ratioAtMax: 1, ratioAtMin: 1, noHyphens: Boolean(el.closest('.t-code')) };
      var space = textWidth(' ', run);
      run.space = { width: space, stretch: space / 2, shrink: space / 3 };
      run.hyphenWidth = textWidth('-', run);
      runIndex.set(key, runs.length);
      runs.push(run);
    }
    return runIndex.get(key);
  };

  var segments = [[]];
  var softbreakGlyph = null;
  var ok = true;
  var walk = function(parent) {
    for (var node = parent.firstChild; node && ok; node = node.nextSibling) {
      if (node.nodeType === 3) {
        if (node.nodeValue.trim()) ok = false;
        continue;
      }
      if (node.nodeType !== 1) continue;
      var leaves = segments[segments.length - 1];
      if (node.tagName === 'BR') {
        segments.push([]);
      } else if (node.classList.contains('t-hardbreak') || node.classList.contains('list-marker-gutter')) {
        continue;
      } else if (node.classList.contains('t-softbreak')) {
        var brRun = runFor(node);
        if (softbreakGlyph === null) {
          softbreakGlyph = Math.max(0, node.getBoundingClientRect().width / k - runs[brRun].space.width);
        }
        leaves.push({ el: node, text: ' ', run: brRun, after: softbreakGlyph });
      } else if (!node.matches(ATOMIC) && node.childNodes.length === 1 && node.firstChild.nodeType === 3 && node.hasAttribute('data-seg-start') && node.tagName === 'SPAN') {
        leaves.push({ el: node, text: node.firstChild.nodeValue, run: runFor(node) });
      } else if (!node.hasAttribute('data-seg-start') && !node.matches(ATOMIC) && getComputedStyle(node).display === 'inline') {
        var ns = getComputedStyle(node);
        var lead = px(ns.paddingLeft) + px(ns.borderLeftWidth) + px(ns.marginLeft);
        var trail = px(ns.paddingRight) + px(ns.borderRightWidth) + px(ns.marginRight);
        if (lead) leaves.push({ edge: { startEdge: { advancePx: lead } } });
        walk(node);
        if (trail) segments[segments.length - 1].push({ edge: { endEdge: { advancePx: trail } } });
      } else {
        var os = getComputedStyle(node);
        leaves.push({ el: node, atomic: true, width: node.getBoundingClientRect().width / k + px(os.marginLeft) + px(os.marginRight) });
      }
    }
  };
  walk(line);
  if (!ok || !runs.length) return null;
  return { width: width, indent: px(cs.textIndent), runs: runs, segments: segments };
}

// Break one segment. Returns the word spacing of each line plus where it
// starts: a leaf and a character position in it.
function breakSegment(leaves, runs, width, indent, hyphenate) {
  var pieces = leaves.map(function(leaf) {
    if (leaf.edge) return Object.assign({ text: '', run: 0 }, leaf.edge);
    if (leaf.atomic) return { text: '', run: 0, atomic: { widthPx: leaf.width } };
    var piece = { text: leaf.text, run: leaf.run };
    if (leaf.after) piece.endEdge = { advancePx: leaf.after };
    return piece;
  });
  var opts = Object.assign({}, defaultBuildOptions, hyphenate ? { hyphenate: hyphenateEnUS } : null);
  var para = buildItems(pieces, runs, opts, measure);
  var items = para.items;
  if (!items.some(function(item) { return item.type === ItemType.Box; })) return [];
  var widths = indent ? [width - indent, width] : width;
  var lines = layoutLines(para, breakParagraph(para, widths, defaultBreakOptions), widths, opts);

  // Walk the boxes and the leaves together to find each box's position.
  var at = { leaf: 0, char: 0 };
  var starts = new Map();
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (item.type !== ItemType.Box) continue;
    if (item.atomic) {
      while (at.leaf < leaves.length && !leaves[at.leaf].atomic) { at.leaf++; at.char = 0; }
      if (at.leaf >= leaves.length) return null;
      starts.set(i, { leaf: at.leaf, char: 0 });
      at.leaf++;
      at.char = 0;
      continue;
    }
    for (var c = 0; c < item.text.length; c++) {
      for (;;) {
        var leaf = leaves[at.leaf];
        if (!leaf) return null;
        if (leaf.text === undefined || at.char >= leaf.text.length) {
          if (leaf.atomic) return null;
          at.leaf++;
          at.char = 0;
          continue;
        }
        if (leaf.text[at.char] === item.text[c]) break;
        if (!/[\s\u00AD]/.test(leaf.text[at.char])) return null;
        at.char++;
      }
      if (c === 0) starts.set(i, { leaf: at.leaf, char: at.char });
      at.char++;
    }
  }

  return lines.map(function(line, n) {
    var first = line.start;
    while (first < line.end && items[first].type !== ItemType.Box) first++;
    var glue = items.slice(line.start, line.end).find(function(it) { return it.type === ItemType.Glue && it.width > 0; });
    var ratio = line.glueRatio;
    return {
      start: n === 0 ? { leaf: 0, char: 0 } : starts.get(first),
      spacing: glue ? ratio * (ratio >= 0 ? glue.stretch : glue.shrink) : 0,
      hyphenated: line.hyphenated,
    };
  });
}

function planLine(line, hyphenate) {
  var content = readLine(line);
  if (!content) return null;
  var plan = [];
  for (var s = 0; s < content.segments.length; s++) {
    var leaves = content.segments[s];
    var lines = breakSegment(leaves, content.runs, content.width, s === 0 ? content.indent : 0, hyphenate);
    if (!lines) return null;
    for (var n = 0; n < lines.length; n++) {
      var start = lines[n].start;
      if (!start) return null;
      var leaf = leaves[start.leaf];
      // Positions inside a run only map to the source when it is verbatim.
      if (start.char > 0 && Number(leaf.el.getAttribute('data-seg-end')) - Number(leaf.el.getAttribute('data-seg-start')) !== leaf.text.length) return null;
    }
    plan.push({ leaves: leaves, lines: lines });
  }
  return plan;
}

// Undo justifyLine: rejoin split runs and drop the inserted breaks.
export function unjustifyLine(line) {
  var state = line._justified;
  if (!state) return;
  line._justified = null;
  line.classList.remove('is-justified');
  state.breaks.forEach(function(br) { br.remove(); });
  state.splits.forEach(function(split) {
    var last = split.parts[split.parts.length - 1];
    split.el.firstChild.nodeValue += split.parts.map(function(p) { return p.textContent; }).join('');
    split.el.setAttribute('data-seg-end', last.getAttribute('data-seg-end'));
    split.parts.forEach(function(p) { p.remove(); });
  });
  state.spaced.forEach(function(el) {
    el.style.wordSpacing = '';
    if (!el.getAttribute('style')) el.removeAttribute('style');
    el.classList.remove('just-hyphen');
  });
}

function justifyLine(line, plan) {
  var state = { breaks: [], splits: [], spaced: [] };
  plan.forEach(function(segment) {
    var leaves = segment.leaves;
    var lines = segment.lines;
    var parts = leaves.map(function(leaf) { return leaf.el ? [{ el: leaf.el, char: 0 }] : []; });
    var apply = function(el, spacing) {
      if (Math.abs(spacing) > 0.001) el.style.wordSpacing = spacing.toFixed(3) + 'px';
      state.spaced.push(el);
    };
    // Split runs at the line starts, last first so positions stay valid.
    for (var n = lines.length - 1; n > 0; n--) {
      var at = lines[n].start;
      var leaf = leaves[at.leaf];
      var el = leaf.el;
      if (at.char > 0) {
        var offset = Number(leaf.el.getAttribute('data-seg-start')) + at.char;
        var text = leaf.el.firstChild.nodeValue;
        el = leaf.el.cloneNode(false);
        el.textContent = text.slice(at.char);
        el.setAttribute('data-seg-start', String(offset));
        leaf.el.firstChild.nodeValue = text.slice(0, at.char);
        leaf.el.setAttribute('data-seg-end', String(offset));
        leaf.el.after(el);
        parts[at.leaf].splice(1, 0, { el: el, char: at.char });
      }
      var br = document.createElement('br');
      br.className = 'just-br';
      el.before(br);
      state.breaks.unshift(br);
    }
    parts.forEach(function(list) {
      if (list.length > 1) state.splits.push({ el: list[0].el, parts: list.slice(1).map(function(p) { return p.el; }) });
    });
    // Word spacing, and a hyphen on the last text of a hyphenated line.
    var current = 0;
    var lastText = null;
    parts.forEach(function(list, l) {
      list.forEach(function(part) {
        while (current + 1 < lines.length) {
          var next = lines[current + 1].start;
          if (l < next.leaf || (l === next.leaf && part.char < next.char)) break;
          if (lines[current].hyphenated && lastText) lastText.classList.add('just-hyphen');
          current++;
        }
        if (leaves[l].atomic) return;
        apply(part.el, lines[current] ? lines[current].spacing : 0);
        lastText = part.el;
      });
    });
  });
  line.classList.add('is-justified');
  line._justified = state;
}

function fontStack(font) {
  var names = Array.isArray(font) ? font : [font];
  return names.filter(Boolean).map(function(f) {
    return '"' + String(f && f.name ? f.name : f).replace(/["\\]/g, '') + '"';
  }).concat('var(--font-serif)').join(', ');
}

// `par.first-line-indent` as Typst prints it, in points.
function indentPt(style, followsParagraph) {
  var repr = String(style.indent || '');
  if (!followsParagraph && !/all: true/.test(repr)) return 0;
  var amount = /amount: ([^,)]+)/.exec(repr);
  var total = 0;
  (amount ? amount[1] : repr).replace(/(-?[\d.]+)(pt|em)/g, function(_m, n, unit) {
    total += parseFloat(n) * (unit === 'em' ? style.size : 1);
  });
  return total;
}

function setStyles(el, styles) {
  var key = JSON.stringify(styles);
  if (el._styleKey === key) return;
  el._styleKey = key;
  el.style.cssText = '';
  Object.keys(styles).forEach(function(name) {
    if (styles[name] !== '') el.style.setProperty(name, styles[name]);
  });
}

function lineOf(block) {
  var line = block.firstElementChild;
  return line && line.classList.contains('vline') ? line : null;
}

function isProse(line) {
  return Boolean(line && (line.classList.contains('par-line') || /\blist-(?:bullet|enum)\b/.test(line.className)));
}

export function layoutParagraphs(editor) {
  var raw = editor.rawSource;
  var cursors = editor.cursors;
  var blocks = Array.prototype.filter.call(editor.contentEl.children, function(el) { return el._blockStart !== undefined; });
  var justify = [];
  var previous = null; // last block that is not a blank line

  blocks.forEach(function(block, i) {
    var line = lineOf(block);
    if (!line) { previous = null; return; }
    if (line.classList.contains('empty-vline')) {
      // A blank line only separates paragraphs; their spacing is the gap. It
      // opens up while the caret is on it.
      var after = i + 1;
      while (blocks[after] && lineOf(blocks[after]) && lineOf(blocks[after]).classList.contains('empty-vline')) after++;
      var next = blocks[after] && lineOf(blocks[after]);
      var hasCaret = cursors.some(function(c) { return c.head === block._blockStart; });
      line.classList.toggle('is-gap', isProse(previous) && isProse(next) && !hasCaret);
      return;
    }
    if (/\bheading-\d/.test(line.className)) {
      var h = TypstWasmBridge.styleAt(block._blockStart, raw, 'heading');
      setStyles(block, h ? {
        '--heading-size': h.size + 'pt',
        'font-family': fontStack(h.font),
        'text-align': /center|right/.exec(h.align) ? /center|right/.exec(h.align)[0] : '',
      } : {});
    } else if (isProse(line)) {
      var s = TypstWasmBridge.styleAt(block._blockStart, raw, 'text');
      if (s) {
        var aligned = /center|right|end/.exec(s.align);
        var isPar = line.classList.contains('par-line');
        setStyles(block, {
          'font-size': s.size + 'pt',
          'font-family': fontStack(s.font),
          'line-height': (s.cap + s.lead).toFixed(3) + 'pt',
          '--par-spacing': Math.max(0, s.space - s.lead).toFixed(3) + 'pt',
          '--par-indent': isPar ? indentPt(s, Boolean(previous && previous.classList.contains('par-line'))).toFixed(3) + 'pt' : '',
          'text-align': aligned ? aligned[0] : (s.justify ? 'justify' : 'left'),
        });
        if (s.justify && !aligned) justify.push({ block: block, line: line, hyphenate: s.lang === 'en' && s.hyphenate !== 'false' });
        else if (line._justified) { unjustifyLine(line); block._offsetNodes = null; }
      }
    }
    previous = line;
  });

  // Measure everything first, then write, so layout runs once.
  var width = editor.contentEl.clientWidth;
  var todo = justify.filter(function(job) {
    job.key = width + '|' + job.hyphenate + '|' + job.block._styleKey + '|' + job.block._relKey;
    return job.block._justKey !== job.key;
  });
  todo.forEach(function(job) { unjustifyLine(job.line); });
  todo.forEach(function(job) {
    try {
      job.plan = planLine(job.line, job.hyphenate);
    } catch (err) {
      console.warn('Paragraph could not be justified:', err);
    }
  });
  todo.forEach(function(job) {
    if (job.plan) justifyLine(job.line, job.plan);
    job.block._justKey = job.key;
    job.block._offsetNodes = null;
  });
}

// Fonts that arrive late change every measured width.
export function resetParagraphLayout(editor) {
  widthCache.clear();
  Array.prototype.forEach.call(editor.contentEl.children, function(el) { el._justKey = null; });
}

// The elements that begin each visual line of a paragraph, with their source
// offsets. Runs of paragraphs that justif did not break are measured instead.
function visualLineStarts(line) {
  var starts = [];
  if (line._justified) {
    line._justified.breaks.forEach(function(br) {
      var el = br.nextElementSibling;
      if (el) starts.push({ el: el, char: 0, offset: Number(el.getAttribute('data-seg-start')) });
    });
    return starts;
  }
  var range = document.createRange();
  var bottom = null;
  var leaves = line.querySelectorAll('[data-seg-start]');
  for (var i = 0; i < leaves.length; i++) {
    var el = leaves[i];
    if (el.parentElement.closest('[data-seg-start]') || el.classList.contains('list-marker-gutter')) continue;
    var from = Number(el.getAttribute('data-seg-start'));
    var node = el.classList.contains('t-run') && el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : null;
    var visit = function(rect, char) {
      if (!rect || !rect.height) return;
      if (bottom !== null && rect.top + rect.height / 2 > bottom) starts.push({ el: el, char: char, offset: from + char });
      if (bottom === null || rect.top + rect.height / 2 > bottom) bottom = rect.bottom;
    };
    if (!node) {
      if (!el.classList.contains('t-softbreak')) visit(el.getClientRects()[0], 0);
      continue;
    }
    var words = /\S+/g;
    var m;
    while ((m = words.exec(node.nodeValue))) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + 1);
      visit(range.getClientRects()[0], m.index);
    }
  }
  return starts;
}

// Put `marker` where the compiled document starts a new page. Inside a
// paragraph that is the start of the nearest visual line, never leaving a
// single line behind; the marker then goes next to the whole paragraph.
export function splitParagraphAt(line, offset, marker) {
  var starts = visualLineStarts(line);
  var count = starts.length + 1;
  var best = 0;
  var bestDistance = Math.abs(offset - Number(line.getAttribute('data-line-start')));
  starts.forEach(function(start, i) {
    var distance = Math.abs(start.offset - offset);
    if (distance < bestDistance) { best = i + 1; bestDistance = distance; }
  });
  if (offset >= Number(line.getAttribute('data-line-end'))) best = count;
  if (count < 4 && best > 0 && best < count) best = best * 2 < count ? 0 : count;
  else if (best === 1) best = 2;
  else if (best === count - 1) best = count - 2;

  var block = line.closest('.wysiwyg-block');
  if (best <= 0) { block.before(marker); return; }
  if (best >= count) { block.after(marker); return; }
  var start = starts[best - 1];
  var el = start.el;
  if (start.char > 0) {
    var tail = el.cloneNode(false);
    tail.textContent = el.firstChild.nodeValue.slice(start.char);
    tail.setAttribute('data-seg-start', String(start.offset));
    el.firstChild.nodeValue = el.firstChild.nodeValue.slice(0, start.char);
    el.setAttribute('data-seg-end', String(start.offset));
    el.after(tail);
    el = tail;
    // The run is split for good; the next render rebuilds this block.
    block._pbDirty = true;
  }
  el.before(marker);
}

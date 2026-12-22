import { buildItems, breakParagraph, layoutLines, defaultBuildOptions, defaultBreakOptions, ItemType } from 'justif/core';
import { hyphenateEnUS } from 'justif/hyphenate/en-us';
import { themeCssColors } from './theme.js';
import { TypstWasmBridge } from './wasm-bridge.js';

// Lays prose out like the compiled document: every paragraph gets the text and
// paragraph settings Typst uses at that spot, justified ones are broken into
// lines with justif (TeX's algorithm, as Typst does), and page breaks go
// between the resulting lines.

var EDITING = '.src-expanded, .math-wrapper, .cm-editor, .typ-inline-quote, .typ-inline-footnote';
var ATOMIC = '.code-chip, .typ-label-chip, .typ-inline-rect, .var-substituted, .typ-ref-rendered, .typ-cite-word';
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
    var noHyphens = Boolean(el.closest('.t-code'));
    var key = font + '|' + letterSpacing + '|' + noHyphens;
    if (!runIndex.has(key)) {
      var run = { fontKey: key, font: font, letterSpacing: letterSpacing, ratioAtMax: 1, ratioAtMin: 1, noHyphens: noHyphens };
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

// Width of the whitespace a segment opens with. It is drawn (a line that starts
// at a source line break shows its glyph), but justif drops it.
function leadingWidth(leaves, runs) {
  var width = 0;
  for (var i = 0; i < leaves.length; i++) {
    var leaf = leaves[i];
    if (leaf.edge) continue;
    if (leaf.atomic) break;
    var blank = /^[ \t\r\n]*/.exec(leaf.text)[0];
    if (blank) width += textWidth(blank, runs[leaf.run]);
    if (blank.length < leaf.text.length) break;
    width += leaf.after || 0;
  }
  return width;
}

// Break one segment. Returns the word spacing of each line plus where it
// starts: a leaf and a character position in it.
function breakSegment(leaves, runs, width, indent, hyphenate, wanted) {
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
  var taken = indent + leadingWidth(leaves, runs);
  var widths = taken ? [width - taken, width] : width;
  // `slack` breaks for a slightly wider or narrower column than there is.
  var breakWith = function(options, slack) {
    var target = [].concat(widths).map(function(w) { return w * (slack || 1); });
    return layoutLines(para, breakParagraph(para, target, Object.assign({}, defaultBreakOptions, options)), widths, opts);
  };
  var lines = breakWith(null);
  // Where the two weigh a choice differently, follow the number of lines Typst
  // came to.
  var tries = [];
  if (wanted && wanted < lines.length) tries = [[{ linePenalty: 300 }], [null, 1.004], [null, 1.008], [null, 1.012], [null, 1.018]];
  else if (wanted > lines.length) tries = [[null, 0.99], [null, 0.98], [null, 0.97], [null, 0.955], [null, 0.94], [null, 0.92]];
  for (var t = 0; t < tries.length; t++) {
    var other = breakWith(tries[t][0], tries[t][1]);
    if (other.length !== wanted) continue;
    lines = other;
    break;
  }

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

function planLine(line, hyphenate, wanted) {
  var content = readLine(line);
  if (!content) return null;
  var plan = [];
  for (var s = 0; s < content.segments.length; s++) {
    var leaves = content.segments[s];
    var lines = breakSegment(leaves, content.runs, content.width, s === 0 ? content.indent : 0, hyphenate, content.segments.length === 1 ? wanted : 0);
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

// Forget what was measured or collected from a block whose DOM changed.
export function touchBlock(block) {
  block._offsetNodes = null;
  block._segs = null;
  block._rows = null;
}

// Take page breaks out of a paragraph and rejoin the runs they split.
export function clearBreaksIn(block) {
  if (!block._breaks) return;
  block._breaks.reverse().forEach(function(br) {
    if (br.undo) br.undo();
    br.marker.remove();
    if (!br.tail) return;
    br.el.firstChild.nodeValue += br.tail.textContent;
    br.el.setAttribute('data-seg-end', br.tail.getAttribute('data-seg-end'));
    br.tail.remove();
  });
  block._breaks = null;
  block.querySelectorAll('.typ-footnote-area').forEach(function(area) { area.remove(); });
  touchBlock(block);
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
  var state = { breaks: [], splits: [], spaced: [], rows: [] };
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
    var inked = false; // leading whitespace is not stretched
    var rows = lines.map(function(l, n) { return { els: [], spacing: l.spacing, full: n < lines.length - 1 }; });
    state.rows = state.rows.concat(rows);
    parts.forEach(function(list, l) {
      list.forEach(function(part) {
        while (current + 1 < lines.length) {
          var next = lines[current + 1].start;
          if (l < next.leaf || (l === next.leaf && part.char < next.char)) break;
          if (lines[current].hyphenated && lastText) lastText.classList.add('just-hyphen');
          current++;
        }
        var row = rows[current];
        inked = inked || Boolean(leaves[l].atomic || part.el.textContent.trim());
        if (row) row.els.push({ el: part.el, text: !leaves[l].atomic, spaced: !leaves[l].atomic && inked });
        if (leaves[l].atomic) return;
        apply(part.el, row && inked ? row.spacing : 0);
        lastText = part.el;
      });
    });
  });
  line.classList.add('is-justified');
  line._justified = state;
}

// How far each visual line reaches past the right margin as actually drawn.
// Widths are predicted before the lines are set, and anything the prediction
// misses (kerning across runs, doubled spaces) would push text out, or leave
// the line short.
function measureOverflow(line) {
  var rect = line.getBoundingClientRect();
  var k = line.offsetWidth ? rect.width / line.offsetWidth : 1;
  var cs = getComputedStyle(line);
  var limit = rect.left + (line.clientLeft + line.clientWidth - px(cs.paddingRight)) * k;
  var tightest = -0.17 * px(cs.fontSize);
  var range = document.createRange();
  var fixes = [];
  line._justified.rows.forEach(function(row) {
    var right = null;
    var spaces = 0;
    for (var i = row.els.length - 1; i >= 0; i--) {
      var item = row.els[i];
      var text = item.text ? item.el.textContent : '';
      if (right === null) {
        text = text.replace(/[ \t\r\n]+$/, '');
        if (item.text && !text) continue;
        if (item.text && !item.el.classList.contains('just-hyphen')) {
          range.setStart(item.el.firstChild, text.length - 1);
          range.setEnd(item.el.firstChild, text.length);
          right = range.getBoundingClientRect().right;
        } else {
          right = item.el.getBoundingClientRect().right;
        }
      }
      if (item.spaced) spaces += (text.match(/[ \u00a0]/g) || []).length;
    }
    var over = right === null ? 0 : (right - limit) / k;
    if (over <= 0.5 && !(row.full && spaces && over < -0.5)) return;
    var spacing = spaces ? row.spacing - over / spaces : -Infinity;
    fixes.push({ row: row, spacing: spacing, fits: spacing >= tightest });
  });
  return fixes;
}

function tightenRows(line, fixes) {
  // Too wide to squeeze in: let the browser wrap and justify the paragraph.
  if (fixes.some(function(fix) { return !fix.fits; })) return unjustifyLine(line);
  fixes.forEach(function(fix) {
    fix.row.els.forEach(function(item) {
      if (item.spaced) item.el.style.wordSpacing = fix.spacing.toFixed(3) + 'px';
    });
  });
}

export function fontStack(font) {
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
  touchBlock(el);
  (el._styleNames || []).forEach(function(name) { el.style.removeProperty(name); });
  el._styleNames = Object.keys(styles);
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

// Changes whenever a block's lines are set anew, so page breaks inside it are
// known to need placing again.
var nextStamp = 1;
export function newStamp(block) { block._layoutStamp = nextStamp++; }

// A colour as Typst prints it. Plain black is the page's own ink.
export function inkOf(repr) {
  var hex = /^rgb\("(#[0-9a-f]+)"\)$/.exec(repr);
  if (hex) return hex[1] === '#000000' ? '' : themeCssColors(hex[1]);
  var luma = /^luma\(([\d.]+)%\)$/.exec(repr);
  if (!luma || luma[1] === '0') return '';
  var v = Math.round(luma[1] * 2.55);
  return themeCssColors('rgb(' + [v, v, v].join(', ') + ')');
}

// What a template does to a heading.
function placedHeading(style, line) {
  var printed = style.heading || {};
  var number = (/^(?:"(.*)"|\[(.*)\])$/.exec(printed.number || '') || []).slice(1).join('');
  if (number) line.setAttribute('data-number', number);
  else line.removeAttribute('data-number');
  return {
    'line-height': (style.cap + style.lead).toFixed(3) + 'pt',
    'text-transform': printed.upper ? 'uppercase' : '',
    'color': inkOf(style.fill || ''),
    '--heading-weight': String(style.weight === 'bold' ? 700 : style.weight === 'regular' ? 400 : style.weight || 700),
    'font-style': style.style === 'italic' ? 'italic' : '',
  };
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
      line.classList.toggle('is-gap', (editor._placed || (isProse(previous) && isProse(next))) && !hasCaret);
      return;
    }
    if (/\bheading-\d/.test(line.className)) {
      var h = TypstWasmBridge.styleAt(block._blockStart, raw, 'heading');
      setStyles(block, h ? Object.assign(editor._placed ? placedHeading(h, line) : {}, {
        '--heading-size': h.size + 'pt',
        'font-family': fontStack(h.font),
        'text-align': /center|right/.exec(h.align) ? /center|right/.exec(h.align)[0] : '',
      }) : {});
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
        if (editor._placed && s.fill) block.style.color = inkOf(s.fill);
        if (s.justify && !aligned) justify.push({ block: block, line: line, hyphenate: s.lang === 'en' && s.hyphenate !== 'false' });
        else if (line._justified) { clearBreaksIn(block); unjustifyLine(line); block._layoutStamp = nextStamp++; touchBlock(block); }
      }
    }
    previous = line;
  });

  // Measure everything first, then write, so layout runs once.
  var width = editor.contentEl.clientWidth;
  var todo = justify.filter(function(job) {
    var want = job.block._wantLines;
    job.wanted = want && want.key === job.block._relKey ? want.lines : 0;
    job.key = job.wanted + '|' + (job.block._colW || width) + '|' + job.hyphenate + '|' + job.block._styleKey + '|' + job.block._relKey;
    return job.block._justKey !== job.key;
  });
  todo.forEach(function(job) { clearBreaksIn(job.block); unjustifyLine(job.line); });
  todo.forEach(function(job) {
    try {
      job.plan = planLine(job.line, job.hyphenate, job.wanted);
    } catch (err) {
      console.warn('Paragraph could not be justified:', err);
    }
  });
  todo.forEach(function(job) {
    if (job.plan) justifyLine(job.line, job.plan);
    job.block._justKey = job.key;
    job.block._layoutStamp = nextStamp++;
    touchBlock(job.block);
  });
  // The same again for corrections: all reads, then all writes.
  var set = todo.filter(function(job) { return job.plan; });
  set.forEach(function(job) { job.fixes = measureOverflow(job.line); });
  set.forEach(function(job) { if (job.fixes.length) tightenRows(job.line, job.fixes); });
}

// Fonts that arrive late change every measured width.
export function resetParagraphLayout(editor) {
  widthCache.clear();
  Array.prototype.forEach.call(editor.contentEl.children, function(el) { el._justKey = null; touchBlock(el); });
  editor._layoutDirty = true;
}

// The elements that begin each visual line of a paragraph, with their source
// offsets. Runs of paragraphs that justif did not break are measured instead.
function visualLineStarts(line) {
  var starts = [];
  if (line._justified) {
    line._justified.breaks.forEach(function(br) {
      var el = br.nextElementSibling;
      while (el && !el.hasAttribute('data-seg-start')) el = el.nextElementSibling; // an earlier page break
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
// With `until`, the line starts somewhere from `offset` up to there.
// Returns where it went: 'before', 'after' or 'inside' the block.
export function splitParagraphAt(line, offset, marker, until) {
  var starts = visualLineStarts(line);
  var count = starts.length + 1;
  var best = 0;
  var bestDistance = Math.abs(offset - Number(line.getAttribute('data-line-start')));
  starts.forEach(function(start, i) {
    var distance = until > offset ? Math.max(offset - start.offset, start.offset - until, 0) : Math.abs(start.offset - offset);
    if (distance < bestDistance) { best = i + 1; bestDistance = distance; }
  });
  if (offset >= Number(line.getAttribute('data-line-end'))) best = count;
  if (count < 4 && best > 0 && best < count) best = best * 2 < count ? 0 : count;
  else if (best === 1) best = 2;
  else if (best === count - 1) best = count - 2;

  var block = line.closest('.wysiwyg-block');
  if (best <= 0) { block.before(marker); return 'before'; }
  if (best >= count) { block.after(marker); return 'after'; }
  var start = starts[best - 1];
  var el = start.el;
  var record = { marker: marker, el: el, tail: null };
  if (start.char > 0) {
    var tail = el.cloneNode(false);
    tail.textContent = el.firstChild.nodeValue.slice(start.char);
    tail.setAttribute('data-seg-start', String(start.offset));
    el.firstChild.nodeValue = el.firstChild.nodeValue.slice(0, start.char);
    el.setAttribute('data-seg-end', String(start.offset));
    el.after(tail);
    el = tail;
    record.tail = tail;
  }
  el.before(marker);
  (block._breaks || (block._breaks = [])).push(record);
  touchBlock(block);
  return 'inside';
}

// Move the lines of a paragraph from the one nearest `offset` on into a line
// of their own, for another column. Null when the paragraph is not cut.
// Cut the last column first; clearBreaksIn puts it all back.
export function splitIntoTail(line, offset, until) {
  var marker = document.createElement('i');
  marker.hidden = true;
  if (splitParagraphAt(line, offset, marker, until) !== 'inside') { marker.remove(); return null; }
  var block = line.closest('.wysiwyg-block');
  var tail = line.cloneNode(false);
  tail.classList.add('par-tail');
  tail.removeAttribute('data-number');
  // Runs inside other elements are cut out of each of them in turn.
  var wrappers = [];
  var node = marker;
  var carried = null;
  while (node !== line) {
    var parent = node.parentNode;
    var holder = parent === line ? tail : parent.cloneNode(false);
    if (carried) holder.appendChild(carried);
    var next = carried ? node.nextSibling : node;
    while (next) {
      var after = next.nextSibling;
      holder.appendChild(next);
      next = after;
    }
    if (parent !== line) wrappers.push({ from: holder, to: parent });
    carried = holder;
    node = parent;
  }
  var first = tail.querySelector('[data-seg-start]');
  tail.setAttribute('data-line-start', first ? first.getAttribute('data-seg-start') : String(offset));
  line.setAttribute('data-line-end', tail.getAttribute('data-line-start'));
  line.after(tail);
  block._breaks[block._breaks.length - 1].undo = function() {
    line.setAttribute('data-line-end', tail.getAttribute('data-line-end'));
    wrappers.forEach(function(w) { w.to.append.apply(w.to, Array.prototype.slice.call(w.from.childNodes)); w.from.remove(); });
    line.append.apply(line, Array.prototype.slice.call(tail.childNodes));
    tail.remove();
  };
  touchBlock(block);
  return tail;
}

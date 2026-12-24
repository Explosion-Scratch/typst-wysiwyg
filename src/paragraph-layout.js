import { buildItems, breakParagraph, layoutLines, defaultBuildOptions, defaultBreakOptions, ItemType } from 'justif/core';
import { hyphenateEnUS } from 'justif/hyphenate/en-us';
import { lettersOf } from './page-text.js';
import { themeCssColors } from './theme.js';
import { TypstWasmBridge } from './wasm-bridge.js';

// Lays prose out like the compiled document: every paragraph gets the text and
// paragraph settings Typst uses at that spot, justified ones are broken into
// lines with justif (TeX's algorithm, as Typst does), and page breaks go
// between the resulting lines.

export var EDITING = '.src-expanded, .math-wrapper, .cm-editor, .typ-inline-quote, .typ-inline-footnote';
// What is opened for editing within a line that is still set like the others.
var OPENED = '.typ-cite-src, .math-wrapper';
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

// The width of an inline element. One the browser wrapped (a page range, after
// its dash) has a box as wide as the column, so its fragments are added up.
function inlineWidth(el) {
  return Array.from(el.getClientRects()).reduce(function(sum, rect) { return sum + rect.width; }, 0);
}

// Splits a line's DOM into segments (separated by forced breaks) of leaves:
// text spans that may be broken, and objects that may not. Null when the line
// is being edited or holds something that cannot be measured this way.
function readLine(line) {
  var isOther = function(el) { return !el.closest(OPENED); };
  if (Array.prototype.some.call(line.querySelectorAll(EDITING), isOther)) return null;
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
    var noHyphens = Boolean(el.closest('.t-code, .typst-url, .src-expanded'));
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
          softbreakGlyph = Math.max(0, inlineWidth(node) / k - runs[brRun].space.width);
        }
        leaves.push({ el: node, text: ' ', run: brRun, after: softbreakGlyph });
      } else if (!node.matches(ATOMIC) && node.childNodes.length === 1 && node.firstChild.nodeType === 3 && node.hasAttribute('data-seg-start') && node.tagName === 'SPAN') {
        leaves.push({ el: node, text: node.firstChild.nodeValue, run: runFor(node) });
      } else if (!node.hasAttribute('data-seg-start') && !node.matches(ATOMIC) && getComputedStyle(node).display === 'inline') {
        var ns = getComputedStyle(node);
        var lead = px(ns.paddingLeft) + px(ns.borderLeftWidth) + px(ns.marginLeft);
        var trail = px(ns.paddingRight) + px(ns.borderRightWidth) + px(ns.marginRight);
        var first = leaves.length;
        if (lead) leaves.push({ edge: { startEdge: { advancePx: lead } } });
        walk(node);
        if (trail) segments[segments.length - 1].push({ edge: { endEdge: { advancePx: trail } } });
        if (node.matches(OPENED)) leaves.slice(first).forEach(function(leaf) { leaf.open = node; });
      } else {
        var os = getComputedStyle(node);
        var object = { el: node, atomic: true, width: inlineWidth(node) / k + px(os.marginLeft) + px(os.marginRight) };
        if (node.matches(OPENED)) {
          object.open = node;
          // Long code has to wrap.
          if (object.width > width * 0.7) ok = false;
        }
        leaves.push(object);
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

// The same as breakSegment, for lines that are known: `shown` is the text of
// each as Typst set it. Null when they cannot all be told apart in the leaves.
function linesAsShown(content, shown) {
  // The words of a citation or a reference can be cut as well.
  var leaves = content.map(function(leaf) {
    var isWord = leaf.atomic && leaf.el.matches('.typ-cite-word, .typ-ref-rendered') && leaf.el.childNodes.length === 1 && leaf.el.firstChild.nodeType === 3;
    return isWord ? { el: leaf.el, text: leaf.el.textContent, run: 0, cite: true } : leaf;
  });
  // Equations are drawings; what they show is noted beside them.
  var shownIn = function(leaf) { return leaf.el.hasAttribute('data-shown') ? leaf.el.getAttribute('data-shown') : leaf.el.textContent; };
  var text = '';
  var from = [];
  leaves.forEach(function(leaf, l) {
    if (leaf.edge) return;
    var letters = lettersOf(leaf.atomic ? shownIn(leaf) : leaf.text);
    letters.at.forEach(function(char, i) { from.push({ leaf: l, char: leaf.atomic && i === 0 ? 0 : char }); });
    text += letters.text;
  });
  var lines = [{ start: { leaf: 0, char: 0 }, spacing: 0, hyphenated: false }];
  var at = 0;
  // The character before a position, and where it is.
  var before = function(pos) {
    if (pos.char > 0) return leaves[pos.leaf].atomic ? null : { leaf: pos.leaf, char: pos.char - 1, ch: leaves[pos.leaf].text[pos.char - 1] };
    for (var l = pos.leaf - 1; l >= 0; l--) {
      if (leaves[l].edge) continue;
      if (leaves[l].atomic) return { leaf: l, char: 0, ch: shownIn(leaves[l]).slice(-1), atomic: true };
      if (leaves[l].text) return { leaf: l, char: leaves[l].text.length - 1, ch: leaves[l].text.slice(-1) };
    }
    return null;
  };
  for (var n = 1; n < shown.length; n++) {
    var length = lettersOf(shown[n - 1]).text.length;
    var letters = lettersOf(shown[n]);
    var start = letters.text;
    // An equation has letters there, but none here: the line may only be
    // known by what follows it.
    var found = -1;
    var skipped = 0;
    [0, 1, 2, 3, 4, 6].forEach(function(skip) {
      [12, 8, 5].forEach(function(size) {
        if (found !== -1 || start.length - skip < Math.min(size, 5)) return;
        found = text.lastIndexOf(start.slice(skip, skip + size), at + length + 3);
        if (found <= Math.max(at, at + length - 45)) found = -1;
        skipped = skip;
      });
    });
    if (found === -1 && n === shown.length - 1 && start && text.endsWith(start)) { found = text.length - start.length; skipped = 0; }
    if (found === -1) return null;
    var ahead = shown[n].slice(0, letters.at[skipped]).split(/\s+/).filter(Boolean);
    var wordsAhead = /\s$/.test(shown[n].slice(0, letters.at[skipped])) ? ahead.length : Math.max(0, ahead.length - 1);
    at = found;
    var pos = { leaf: from[at].leaf, char: from[at].char };
    if (leaves[pos.leaf].open && pos.char > 0) {
      lines.push({ start: { leaf: pos.leaf, char: 0 }, spacing: 0, hyphenated: false, inside: true });
      continue;
    }
    var ends = shown[n - 1].replace(/\s+$/, '').slice(-1);
    var prev = before(pos);
    var hyphenated = false;
    if (prev && /[\p{L}\p{N}]/u.test(prev.ch) && /[-\u00ad]/.test(ends)) hyphenated = true;
    else {
      while (prev && !/\s/.test(prev.ch) && prev.ch !== ends) { pos = { leaf: prev.leaf, char: prev.char }; prev = before(pos); }
      // Words of the line in front of the one that was found.
      for (; wordsAhead > 0 && prev; wordsAhead--) {
        while (prev && /\s/.test(prev.ch)) prev = before({ leaf: prev.leaf, char: prev.char });
        while (prev && !/\s/.test(prev.ch)) { pos = { leaf: prev.leaf, char: prev.char }; prev = before(pos); }
      }
      if (!prev) return null;
    }
    if (leaves[pos.leaf].atomic && pos.char > 0) return null;
    lines[n - 1].hyphenated = hyphenated;
    lines.push({ start: pos, spacing: 0, hyphenated: false });
  }
  var verbatim = lines.every(function(l) {
    var leaf = leaves[l.start.leaf];
    return !l.start.char || leaf.cite || Number(leaf.el.getAttribute('data-seg-end')) - Number(leaf.el.getAttribute('data-seg-start')) === leaf.text.length;
  });
  return verbatim ? { leaves: leaves, lines: lines } : null;
}

// The leaves from one position up to another.
function leavesBetween(leaves, from, to) {
  return leaves.slice(from.leaf, to ? to.leaf + (to.char > 0 ? 1 : 0) : leaves.length).map(function(leaf, i, all) {
    var start = i === 0 ? from.char : 0;
    var isCut = Boolean(to && to.char > 0 && i === all.length - 1);
    if (leaf.text === undefined || (!start && !isCut)) return leaf;
    return Object.assign({}, leaf, { text: leaf.text.slice(start, isCut ? to.char : undefined) });
  });
}

// Whether these leaves make a full line, give or take what spaces can.
function fillsLine(leaves, runs, width) {
  var end = leaves.length;
  while (end > 0 && (leaves[end - 1].edge ? !leaves[end - 1].open : !leaves[end - 1].atomic && !leaves[end - 1].text.trim())) end--;
  var spaces = 0;
  var natural = 0;
  leaves.slice(0, end).forEach(function(leaf, i) {
    if (leaf.edge) { natural += (leaf.edge.startEdge || leaf.edge.endEdge).advancePx; return; }
    if (leaf.atomic) { natural += leaf.width; return; }
    var text = i === end - 1 ? leaf.text.replace(/\s+$/, '') : leaf.text;
    natural += textWidth(text, runs[leaf.run]) + (leaf.after || 0);
    spaces += (text.match(/ /g) || []).length * runs[leaf.run].space.width;
  });
  var slack = width - natural;
  return slack > -0.45 * spaces && slack < 0.9 * spaces;
}

// The lines as Typst set them, with something in them opened for editing, which
// is wider or narrower than what it prints. Only the lines from there on that
// have to are broken anew: as few as will take up the difference.
function linesAroundOpened(content, shown, hyphenate) {
  var source = content.segments[0];
  var closed = [];
  source.forEach(function(leaf) {
    var last = closed[closed.length - 1];
    if (!leaf.open) closed.push(leaf);
    else if (last && last.open === leaf.open) last.members.push(leaf);
    else closed.push({ el: leaf.open, atomic: true, open: leaf.open, members: [leaf] });
  });
  var known = linesAsShown(closed, shown);
  if (!known) return null;
  var leaves = [];
  var places = known.leaves.map(function(leaf) {
    var place = leaves.length;
    leaves = leaves.concat(leaf.open ? leaf.members : leaf);
    return place;
  });
  var starts = known.lines.map(function(l) { return { leaf: places[l.start.leaf], char: l.start.char }; });
  var total = starts.length;
  var isInside = function(n) { return n < total && known.lines[n].inside; };

  // Lines n up to m, broken anew. Null when line m cannot stay as it is.
  var setAnew = function(n, m) {
    var indent = n === 0 ? content.indent : 0;
    var lines = breakSegment(leavesBetween(leaves, starts[n], starts[m]), content.runs, content.width, indent, hyphenate, m - n);
    if (!lines || !lines.length || lines.some(function(l) { return !l.start; })) return null;
    lines = lines.map(function(l) {
      return { start: { leaf: l.start.leaf + starts[n].leaf, char: l.start.char + (l.start.leaf === 0 ? starts[n].char : 0) }, spacing: l.spacing, hyphenated: l.hyphenated };
    });
    var isVerbatim = lines.every(function(l, i) {
      var leaf = leaves[l.start.leaf];
      return i === 0 || !l.start.char || leaf.cite || Number(leaf.el.getAttribute('data-seg-end')) - Number(leaf.el.getAttribute('data-seg-start')) === leaf.text.length;
    });
    if (!isVerbatim) return null;
    if (m === total) return lines;
    var last = lines[lines.length - 1];
    if (lines.length !== m - n || !fillsLine(leavesBetween(leaves, last.start, starts[m]), content.runs, content.width - (lines.length === 1 ? indent : 0))) return null;
    last.hyphenated = known.lines[m - 1].hyphenated;
    return lines;
  };

  var lines = [];
  for (var n = 0; n < total;) {
    var m = n + 1;
    var isOpen = isInside(m) || leavesBetween(leaves, starts[n], starts[m]).some(function(leaf) { return leaf.open; });
    var set = isOpen ? null : [{ start: starts[n], spacing: 0, hyphenated: known.lines[n].hyphenated }];
    while (!set) {
      if (!isInside(m)) set = setAnew(n, m);
      if (!set && ++m > total) return null;
    }
    lines = lines.concat(set);
    n = m;
  }
  return { leaves: leaves, lines: lines, extra: lines.length - total };
}

function planLine(line, hyphenate, wanted, shown) {
  var content = readLine(line);
  if (!content) return null;
  if (shown && content.segments.length === 1 && content.segments[0].some(function(leaf) { return leaf.open; })) {
    var around = linesAroundOpened(content, shown, hyphenate);
    if (around) return Object.assign([around], { asShown: around.extra === 0, extra: around.extra });
    shown = null;
  }
  if (shown && content.segments.length === 1) {
    var known = linesAsShown(content.segments[0], shown);
    if (known) return Object.assign([known], { asShown: true });
  }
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
  state.moved.forEach(function(el) { el.style.position = el.style.top = ''; });
  state.spaced.forEach(function(el) {
    el.style.wordSpacing = '';
    if (!el.getAttribute('style')) el.removeAttribute('style');
    el.classList.remove('just-hyphen');
  });
}

function justifyLine(line, plan) {
  var state = { breaks: [], splits: [], spaced: [], moved: [], rows: [] };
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
        var offset = Math.min(Number(leaf.el.getAttribute('data-seg-end')), Number(leaf.el.getAttribute('data-seg-start')) + at.char);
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
      // The frame of what is opened goes to the new line with it.
      if (leaf.open && (!el || el === leaf.open.firstElementChild)) el = leaf.open;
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

// How much of the last character of a line Typst lets hang into the margin.
var OVERHANG = { '\u2013': 0.2, '\u2014': 0.2, '-': 0.55, '\u00ad': 0.55, '.': 0.8, ',': 0.8, ':': 0.3, ';': 0.3 };

function overhangOf(el, text) {
  var ch = el.classList.contains('just-hyphen') ? '-' : text.slice(-1);
  if (!OVERHANG[ch]) return 0;
  var s = getComputedStyle(el);
  var font = [s.fontStyle, s.fontVariantCaps === 'small-caps' ? 'small-caps' : 'normal', s.fontWeight, s.fontSize, s.fontFamily].join(' ');
  return OVERHANG[ch] * textWidth(ch, { fontKey: font, font: font, letterSpacing: '0px' });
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
    var hang = 0;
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
        if (row.full) hang = overhangOf(item.el, item.text ? text : item.el.textContent);
      }
      if (item.spaced) spaces += (text.match(/[ \u00a0]/g) || []).length;
    }
    var over = right === null ? 0 : (right - limit) / k - hang;
    if (over <= 0.1 && !(row.full && spaces && over < -0.1)) return;
    var spacing = spaces ? row.spacing - over / spaces : -Infinity;
    fixes.push({ row: row, over: over, spacing: spacing, fits: spacing >= tightest });
  });
  return fixes;
}

// A formula or a small raised number makes a line taller here, not always in
// Typst. `at` is where Typst has each line: how far each has to move.
function rowShifts(line, at) {
  var rows = line._justified ? line._justified.rows : [];
  if (rows.length !== at.length) return null;
  var k = line.offsetWidth ? line.getBoundingClientRect().width / line.offsetWidth : 1;
  var first = null;
  var shift = 0;
  return rows.map(function(row, n) {
    if (!first || first.region !== at[n].region) { first = null; shift = 0; }
    var item = row.els.find(function(it) { return it.text && it.el.parentNode === line && it.el.textContent.trim(); });
    if (!item) return shift;
    var top = item.el.getClientRects()[0].top;
    if (!first) first = { region: at[n].region, y: at[n].y, top: top };
    shift = (at[n].y - first.y) * 96 / 72 - (top - first.top) / k;
    return Math.abs(shift) > 8 ? 0 : shift;
  });
}

// Less than a pixel is only rounding. Correcting it would show as a twitch when
// an edit takes the shifts away again.
function shiftRows(line, shifts) {
  line._justified.rows.forEach(function(row, n) {
    if (Math.abs(shifts[n]) < 1) return;
    row.els.forEach(function(item) {
      item.el.style.position = 'relative';
      item.el.style.top = shifts[n].toFixed(2) + 'px';
      line._justified.moved.push(item.el);
    });
  });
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

export function weightOf(style) {
  return String(style.weight === 'bold' ? 700 : style.weight === 'regular' ? 400 : style.weight || 400);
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
    '--heading-weight': weightOf(style),
    'font-style': style.style === 'italic' ? 'italic' : '',
    'letter-spacing': style.track ? style.track + 'pt' : '',
  };
}

export function layoutParagraphs(editor) {
  var raw = editor.rawSource;
  var cursors = editor.cursors;
  var blocks = Array.prototype.filter.call(editor.contentEl.children, function(el) { return el._blockStart !== undefined; });
  var justify = [];
  var previous = null; // last block that is not a blank line
  // Blank lines on a page of their own: the first is open, for typing there.
  var nodes = editor._placed && editor.lastCompile.astNodes.length === blocks.length ? editor.lastCompile.astNodes : [];
  var isEmptyPage = function(i) {
    var beside = function(at, step) {
      while (nodes[at] && /^(?:empty-line|directive|comment-line|code-group)$/.test(nodes[at].type)) at += step;
      return nodes[at];
    };
    if (!nodes[i] || (nodes[i - 1] && nodes[i - 1].type === 'empty-line')) return false;
    var before = beside(i, -1);
    var after = beside(i, 1);
    return Boolean(before && before.type === 'pagebreak' && (!after || after.type === 'pagebreak'));
  };

  blocks.forEach(function(block, i) {
    var line = lineOf(block);
    if (!line) { previous = null; return; }
    if (line.classList.contains('empty-vline')) {
      // A blank line only separates paragraphs; their spacing is the gap. It
      // opens up while the caret is on it.
      var after = i + 1;
      while (blocks[after] && lineOf(blocks[after]) && lineOf(blocks[after]).classList.contains('empty-vline')) after++;
      var next = blocks[after] && lineOf(blocks[after]);
      var spaces = line.textContent.length;
      // Behind the last line break of the file, the caret is on its last line.
      var lineEnd = block._blockStart + spaces + (i === blocks.length - 1 ? 1 : 0);
      var hasCaret = cursors.some(function(c) { return c.head >= block._blockStart && c.head <= lineEnd; });
      line.classList.toggle('is-gap', (editor._placed || (isProse(previous) && isProse(next))) && !hasCaret && !isEmptyPage(i));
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
        setStyles(block, Object.assign(editor._placed ? {
          'font-weight': weightOf(s) === '400' ? '' : weightOf(s),
          'font-style': s.style === 'italic' ? 'italic' : '',
          'letter-spacing': s.track ? s.track + 'pt' : '',
          'color': inkOf(s.fill || ''),
        } : {}, {
          'font-size': s.size + 'pt',
          'font-family': fontStack(s.font),
          'line-height': (s.cap + s.lead).toFixed(3) + 'pt',
          '--par-spacing': Math.max(0, s.space - s.lead).toFixed(3) + 'pt',
          '--par-indent': isPar ? indentPt(s, Boolean(previous && previous.classList.contains('par-line'))).toFixed(3) + 'pt' : '',
          'text-align': aligned ? aligned[0] : (s.justify ? 'justify' : 'left'),
        }));
        // Ragged lines are only set when it is known where Typst ends them.
        var known = block._shownLines && block._shownLines.key === block._relKey;
        if (!aligned && (s.justify || known)) justify.push({ block: block, line: line, ragged: !s.justify, hyphenate: s.lang === 'en' && s.hyphenate !== 'false' });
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
    var shown = job.block._shownLines;
    job.shown = shown && shown.key === job.block._relKey && !shown.bad ? shown.lines : null;
    job.key = (job.shown ? job.shown.join('\n') : job.wanted) + '|' + (job.block._colW || width) + '|' + job.hyphenate + '|' + job.block._styleKey + '|' + job.block._relKey;
    return job.block._justKey !== job.key;
  });
  todo.forEach(function(job) { clearBreaksIn(job.block); unjustifyLine(job.line); });
  todo.forEach(function(job) {
    try {
      job.plan = planLine(job.line, job.hyphenate, job.wanted, job.shown);
      if (job.ragged && job.plan && !job.plan.asShown && job.plan.extra === undefined) job.plan = null;
      job.block._asShown = Boolean(job.plan && job.plan.asShown);
      job.block._extraLines = job.plan && job.plan.extra !== undefined ? job.plan.extra : null;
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
  set.forEach(function(job) {
    if (job.ragged && job.fixes.some(function(fix) { return fix.over > 40; })) {
      job.block._shownLines.bad = true;
      job.block._asShown = false;
      return unjustifyLine(job.line);
    }
    if (job.ragged) job.fixes = job.fixes.filter(function(fix) { return fix.fits && fix.spacing < 0; });
    else if ((job.plan.asShown || job.plan.extra !== undefined) && job.fixes.some(function(fix) { return !fix.fits; })) {
      // Not the lines after all: break them here.
      job.block._shownLines.bad = true;
      job.block._asShown = false;
      job.block._extraLines = null;
      unjustifyLine(job.line);
      var plan = planLine(job.line, job.hyphenate, job.wanted);
      if (!plan) return;
      justifyLine(job.line, plan);
      job.fixes = measureOverflow(job.line);
    }
    if (job.fixes.length) tightenRows(job.line, job.fixes);
  });
  var shown = set.filter(function(job) { return job.block._asShown; });
  shown.forEach(function(job) { job.shifts = rowShifts(job.line, job.block._shownLines.at); });
  shown.forEach(function(job) { if (job.shifts) shiftRows(job.line, job.shifts); });
}

// Fonts that arrive late change every measured width.
export function resetParagraphLayout(editor) {
  widthCache.clear();
  Array.prototype.forEach.call(editor.contentEl.children, function(el) {
    el._justKey = el._styleKey = el._wantLines = el._shownLines = null;
    touchBlock(el);
  });
  editor._layoutDirty = true;
}

// The elements that begin each visual line of a paragraph, with their source
// offsets. Runs of paragraphs that justif did not break are measured instead.
function visualLineStarts(line) {
  var starts = [];
  if (line._justified) {
    line._justified.breaks.forEach(function(br) {
      var el = br.nextElementSibling;
      while (el && !el.hasAttribute('data-seg-start') && !el.matches(OPENED)) el = el.nextElementSibling; // an earlier page break
      var seg = el && (el.hasAttribute('data-seg-start') ? el : el.querySelector('[data-seg-start]'));
      if (seg) starts.push({ el: el, char: 0, offset: Number(seg.getAttribute('data-seg-start')) });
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

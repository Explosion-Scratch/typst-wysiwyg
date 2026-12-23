// Lets drawings inside a line of text break where Typst breaks them. A citation
// becomes words again; an equation is cut after its relations and operators.

import { parseTransform } from './svg-light.js';

var K = 96 / 72;
var known = new Map();

// The runs of letters in a drawing, with where they are and how large.
function readRuns(svg) {
  var holder = document.createElement('div');
  holder.innerHTML = svg;
  var runs = [];
  var ok = true;
  var walk = function(el, x, y) {
    for (var node = el.firstElementChild; node && ok; node = node.nextElementSibling) {
      if (node.tagName === 'defs') continue;
      if (node.classList.contains('typst-text')) {
        var scale = /scale\(([\d.]+),/.exec(node.getAttribute('transform') || '');
        var text = node.querySelector('.tsel');
        var glyph = node.querySelector('use');
        if (!scale || !text) { ok = false; return; }
        runs.push({
          x: x, y: y, size: Number(scale[1]), text: text.textContent, fill: node.getAttribute('fill') || '',
          font: glyph ? (glyph.getAttribute('href') || glyph.getAttribute('xlink:href') || '').slice(0, 6) : '',
        });
        continue;
      }
      var m = parseTransform(node.getAttribute('transform'));
      if (!m) { ok = false; return; }
      walk(node, x + m[4], y + m[5]);
    }
  };
  var root = holder.firstElementChild;
  if (root) walk(root, 0, 0);
  return ok ? runs : [];
}

function cached(kind, svg, make) {
  var key = kind + svg;
  var value = known.get(key);
  if (value === undefined) {
    if (known.size > 3000) known.clear();
    known.set(key, (value = make(readRuns(svg))));
  }
  return value;
}

// The words of a citation: [{ text, fill }], each with the space after it.
// Null when it is set in more than one font or size, which plain text here
// would not show.
export function wordsOf(svg) {
  return cached('w', svg, function(runs) {
    if (!runs.length) return null;
    var first = runs[0];
    if (runs.some(function(r) { return r.font !== first.font || Math.abs(r.size - first.size) > 1e-4 || Math.abs(r.y - first.y) > 0.05; })) return null;
    var words = [];
    var open = false;
    runs.forEach(function(run) {
      (run.text.match(/\S+\s*|\s+/g) || []).forEach(function(part) {
        var last = words[words.length - 1];
        if (open && last.fill === run.fill) last.text += part;
        else if (open) words.push({ text: part, fill: run.fill, joined: true });
        else words.push({ text: part, fill: run.fill });
        open = !/\s$/.test(part);
      });
    });
    return words;
  });
}

// What stands on the line itself in a part of an equation, without its
// exponents and indices. Positions are in pixels.
export function lineTextOf(svg, from, to) {
  var runs = cached('t', svg, function(runs) {
    if (!runs.length) return [];
    var y = mainLine(runs);
    return runs.filter(function(r) { return Math.abs(r.y - y) < 1; }).sort(function(a, b) { return a.x - b.x; });
  });
  return runs.filter(function(r) { return r.x * K > from - 0.5 && r.x * K < to - 0.5; }).map(function(r) { return r.text; }).join('');
}

// The height most of the largest letters stand at.
function mainLine(runs) {
  var size = Math.max.apply(null, runs.map(function(r) { return r.size; }));
  var heights = new Map();
  runs.forEach(function(r) { if (r.size === size) heights.set(r.y, (heights.get(r.y) || 0) + 1); });
  return Array.from(heights).sort(function(a, b) { return b[1] - a[1]; })[0][0];
}

var OPERATOR = /^[=<>\u2264\u2265\u2260\u2248\u223c~\u2261\u2208\u2209\u2282\u2286\u2190-\u21ff\u27f5-\u27ff+\u2212\u00b1\u00d7\u22c5\u2217*\u2218\u00f7\u221d\u226a\u226b:\u2254\u2227\u2228\u222a\u2229]$/;
var NO_LEFT_SIDE = /^[([{,;|\u2016]$/;

// Where an equation can be cut, in pixels from its left edge.
export function cutsOf(svg) {
  return cached('c', svg, function(runs) {
    if (runs.length < 3) return [];
    var size = Math.max.apply(null, runs.map(function(r) { return r.size; }));
    var line = mainLine(runs);
    var sorted = runs.slice().sort(function(a, b) { return a.x - b.x; });
    var cuts = [];
    var before = '';
    sorted.forEach(function(run, i) {
      var text = run.text.trim();
      var main = run.size === size && Math.abs(run.y - line) < 0.05;
      var next = sorted[i + 1];
      // A sign has nothing on its left.
      var isSign = !before || NO_LEFT_SIDE.test(before) || OPERATOR.test(before);
      if (main && OPERATOR.test(text) && !isSign && next && next.x > run.x) cuts.push(next.x * K);
      if (text) before = text.slice(-1);
    });
    return cuts;
  });
}

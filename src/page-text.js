// Finds where in the project the text at a point of a compiled page was
// written. Typst's drawings carry a hidden copy of their text, which is looked
// up in the sources by its letters and digits alone, as markup, quotes and
// line breaks differ between the two.

import { TypstVFS } from './vfs.js';

var LETTER = /[\p{L}\p{N}]/u;

// The letters and digits of `text`, with where each of them was.
export function lettersOf(text) {
  var out = '';
  var at = [];
  for (var i = 0; i < text.length; i++) {
    if (!LETTER.test(text[i])) continue;
    var lower = text[i].toLowerCase();
    for (var k = 0; k < lower.length; k++) at.push(i);
    out += lower;
  }
  return { text: out, at: at };
}

function matrixOf(transform) {
  var m = [1, 0, 0, 1, 0, 0];
  var re = /(translate|scale|matrix)\(([^)]*)\)/g;
  var t;
  while ((t = re.exec(transform || ''))) {
    var n = t[2].split(/[\s,]+/).map(Number);
    var next = t[1] === 'matrix' ? n : t[1] === 'scale' ? [n[0], 0, 0, n.length > 1 ? n[1] : n[0], 0, 0] : [1, 0, 0, 1, n[0], n[1] || 0];
    m = multiply(m, next);
  }
  return m;
}

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function decode(text) {
  return text.replace(/&(?:amp|lt|gt|quot|nbsp|#x?[0-9a-f]+);/gi, function(e) {
    var named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&nbsp;': '\u00a0' }[e];
    if (named) return named;
    return String.fromCodePoint(/^&#x/i.test(e) ? parseInt(e.slice(3), 16) : parseInt(e.slice(2), 10));
  });
}

var pages = new Map();
var PIECE = /<(\/?)(g|foreignObject|svg)\b([^>]*?)(\/?)>|<path class="typst-shape"([^>]*)>|<h5:div class="tsel"[^>]*font-size: ([\d.]+)px[^>]*>([^<]*)</g;

function attr(attrs, name) {
  var at = attrs.indexOf(' ' + name + '="');
  if (at === -1) return '';
  at += name.length + 3;
  return attrs.slice(at, attrs.indexOf('"', at));
}

// The pieces of text of a page, in points: { runs, text, from, shapes }. `text`
// is all their letters in a row, and from[i] says which run and character one
// is. Read tag by tag, as building elements for a page takes far longer.
export function textOfPage(svg) {
  var known = pages.get(svg);
  if (known) return known;
  var page = { runs: [], text: '', from: [], shapes: [] };
  var stack = [{ m: [1, 0, 0, 1, 0, 0], fill: '' }];
  var piece;
  PIECE.lastIndex = 0;
  while ((piece = PIECE.exec(svg))) {
    var top = stack[stack.length - 1];
    if (piece[2]) {
      if (piece[1]) { if (stack.length > 1) stack.pop(); continue; }
      if (piece[4]) continue;
      var transform = attr(piece[3], 'transform');
      stack.push({
        m: transform ? multiply(top.m, matrixOf(transform)) : top.m,
        fill: (piece[3].indexOf('typst-text') !== -1 && attr(piece[3], 'fill')) || top.fill,
        width: piece[2] === 'foreignObject' ? parseFloat(attr(piece[3], 'width')) : 0,
      });
      continue;
    }
    var m = top.m;
    if (piece[5] !== undefined) {
      var stroke = attr(piece[5], 'stroke');
      if (stroke) page.shapes.push({ x: m[4], y: m[5], stroke: stroke });
      continue;
    }
    var run = {
      text: decode(piece[7]),
      x: m[4], y: m[5], // the start of the baseline
      width: top.width * Math.hypot(m[0], m[1]),
      size: parseFloat(piece[6]) * Math.hypot(m[2], m[3]),
      fill: top.fill || '#000',
    };
    if (!run.text.trim() || !(run.size > 0)) continue;
    var letters = lettersOf(run.text);
    for (var i = 0; i < letters.at.length; i++) page.from.push({ run: page.runs.length, char: letters.at[i] });
    page.text += letters.text;
    page.runs.push(run);
  }
  if (pages.size > 60) pages.delete(pages.keys().next().value);
  pages.set(svg, page);
  return page;
}

// The lines of text between two heights of a page (and two sides), in points:
// [{ y, text }]. Only text of the given size starts a line.
export function linesBetween(svg, box, size) {
  var runs = textOfPage(svg).runs.filter(function(r) {
    return r.y > box.top && r.y < box.bottom && r.x >= box.left - 2 && r.x < box.right;
  });
  var lines = [];
  runs.forEach(function(r) {
    if (Math.abs(r.size - size) > size * 0.03 || lines.some(function(l) { return Math.abs(l.y - r.y) < 1; })) return;
    lines.push({ y: r.y, text: '' });
  });
  lines.sort(function(a, b) { return a.y - b.y; });
  lines.forEach(function(line) {
    line.text = runs.filter(function(r) { return Math.abs(r.y - line.y) < 1; })
      .sort(function(a, b) { return a.x - b.x; })
      .map(function(r) { return r.text; }).join('');
  });
  return lines;
}

function runAt(page, x, y) {
  return page.runs.findIndex(function(r) {
    return y > r.y - r.size && y < r.y + r.size * 0.35 && x > r.x - 2 && x < r.x + r.width + 2;
  });
}

var ctx = null;
function charAt(run, x) {
  if (!ctx) { ctx = document.createElement('canvas').getContext('2d'); ctx.font = '40px "Libertinus Serif", serif'; }
  var want = Math.max(0, Math.min(1, (x - run.x) / run.width)) * ctx.measureText(run.text).width;
  var i = 0;
  while (i < run.text.length && ctx.measureText(run.text.slice(0, i + 1)).width - ctx.measureText(run.text[i]).width / 2 < want) i++;
  return i;
}

var sources = new Map();
function lettersOfFile(name) {
  var content = TypstVFS.files[name] && TypstVFS.files[name].content;
  if (typeof content !== 'string') return null;
  var known = sources.get(name);
  if (!known || known.content !== content) {
    known = Object.assign({ content: content }, lettersOf(content));
    sources.set(name, known);
  }
  return known;
}

// Stretches of `text` around `at`, the most telling first.
export function windowsAround(length, at) {
  return [[24, 24], [6, 40], [40, 6], [12, 12], [2, 18], [18, 2], [6, 6], [0, 9], [9, 0]].map(function(w) {
    return [Math.max(0, at - w[0]), Math.min(length, at + w[1])];
  }).filter(function(w) { return w[1] - w[0] >= 5; });
}

// Looks for one of `ranges` of `text` in `files` ([{ name, text }]). A stretch
// found only once wins; else the first place of the longest one found.
export function findStretch(text, ranges, files) {
  var fallback = null;
  for (var i = 0; i < ranges.length; i++) {
    var needle = text.slice(ranges[i][0], ranges[i][1]);
    var hits = [];
    files.forEach(function(file) {
      for (var k = file.text.indexOf(needle); k !== -1 && hits.length < 2; k = file.text.indexOf(needle, k + 1)) hits.push({ name: file.name, at: k, from: ranges[i][0], to: ranges[i][1] });
    });
    if (hits.length === 1) return hits[0];
    if (hits.length && (!fallback || fallback.to - fallback.from < hits[0].to - hits[0].from)) fallback = hits[0];
  }
  return fallback;
}

// { run, file, offset } of the text at a point of a page, in points. `file` is
// null when the project does not spell it out (a date, a number); the whole
// result is null when there is no text at the point.
export function sourceOfPoint(svg, x, y, fileNames) {
  var page = textOfPage(svg);
  var index = runAt(page, x, y);
  if (index === -1) return null;
  var run = page.runs[index];
  var char = charAt(run, x);
  var first = page.from.findIndex(function(f) { return f.run === index; });
  var result = { run: run, page: page, file: null, offset: 0 };
  if (first === -1) return result;
  var last = first;
  while (page.from[last + 1] && page.from[last + 1].run === index) last++;
  var at = first;
  while (at < last && page.from[at].char < char) at++;
  var files = fileNames.map(function(name) { return Object.assign({ name: name }, lettersOfFile(name)); }).filter(function(f) { return f.text; });
  var hit = findStretch(page.text, windowsAround(page.text.length, at).concat([[first, last + 1]]), files);
  if (!hit) return result;
  var letters = lettersOfFile(hit.name);
  var k = Math.max(0, Math.min(letters.at.length - 1, hit.at + at - hit.from));
  result.file = hit.name;
  result.offset = letters.at[k] + (char > page.from[at].char ? 1 : 0);
  return result;
}

// What Typst drew in front of the list item whose text starts at `x`, in points:
// { text } or, for a shape, { stroke }.
export function markerBefore(svg, x, baseline, size) {
  var page = textOfPage(svg);
  var best = null;
  page.runs.forEach(function(r) {
    if (Math.abs(r.y - baseline) > size * 0.3 || r.x + r.width > x + 0.5 || r.x < x - size * 4) return;
    if (!best || r.x > best.x) best = { x: r.x, width: r.width, text: r.text };
  });
  page.shapes.forEach(function(s) {
    if (s.x > x - size * 0.5 || s.x < x - size * 3 || s.y > baseline + size * 0.3 || s.y < baseline - size * 1.3) return;
    // The outermost one: a tick is drawn inside its box.
    if (!best || s.x < best.x) best = { x: s.x, stroke: s.stroke };
  });
  return best;
}

// The runs that show `text`, nearest to the one given.
export function runsShowing(svg, text, near) {
  var page = textOfPage(svg);
  var needle = lettersOf(text).text;
  var best = null;
  for (var k = needle ? page.text.indexOf(needle) : -1; k !== -1; k = page.text.indexOf(needle, k + 1)) {
    var from = page.from[k].run;
    var to = page.from[k + needle.length - 1].run;
    var away = near ? Math.abs(page.runs[from].y - near.y) : 0;
    if (!best || away < best.away) best = { away: away, runs: page.runs.slice(from, to + 1) };
  }
  return best && best.runs;
}

// The innermost text in the code around `offset`: a string, or content in
// brackets. { start, end, string } without the quotes or brackets.
export function literalAt(code, offset) {
  var stack = [];
  var best = null;
  var markup = function() { return stack.length ? stack[stack.length - 1].ch === '[' : true; };
  var take = function(start, end, string) {
    if (start <= offset && offset <= end && (!best || end - start < best.end - best.start)) best = { start: start, end: end, string: string };
  };
  for (var i = 0; i < code.length; i++) {
    var ch = code[i];
    if (ch === '\\' && markup()) { i++; continue; }
    if (code.startsWith('//', i) && code[i - 1] !== ':') { while (i < code.length && code[i] !== '\n') i++; continue; }
    if (code.startsWith('/*', i)) { i = code.indexOf('*/', i); if (i === -1) break; i++; continue; }
    if (ch === '"' && !markup()) {
      var from = i + 1;
      for (i++; i < code.length && code[i] !== '"'; i++) if (code[i] === '\\') i++;
      take(from, i, true);
      continue;
    }
    var isCall = !markup() || /#(?:(?:show|set|let)\b[^\n]*|[\w.-]*)$/.test(code.slice(code.lastIndexOf('\n', i) + 1, i));
    if (ch === '[' || ((ch === '(' || ch === '{') && isCall)) stack.push({ ch: ch, at: i });
    else if (ch === ']' || (!markup() && (ch === ')' || ch === '}'))) {
      var open = stack.pop();
      if (open && open.ch === '[') take(open.at + 1, i, false);
    }
  }
  return best;
}

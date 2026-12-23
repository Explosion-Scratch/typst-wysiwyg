// Typst draws every letter as its own element, plus a hidden copy of the text:
// a page of citations comes to thousands of nodes, and the browser visits all
// of them for every frame. This makes a drawing that looks the same out of a
// few: letters that follow each other in one colour become a single path.

var NS = 'http://www.w3.org/2000/svg';
// Longer paths are slow to repaint in part.
var MAX_GLYPHS = 400;
var KNOWN_ATTRS = /^(?:class|transform|fill|data-.*)$/;

function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

// The matrix of a `transform` attribute, or null for one not handled here.
export function parseTransform(text) {
  var m = [1, 0, 0, 1, 0, 0];
  var rest = String(text || '').replace(/(translate|scale|matrix)\(([^)]*)\)/g, function(_all, name, args) {
    var a = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!m || !a.length || a.some(isNaN)) { m = null; return ''; }
    if (name === 'translate') m = multiply(m, [1, 0, 0, 1, a[0], a[1] || 0]);
    else if (name === 'scale') m = multiply(m, [a[0], 0, 0, a[1] === undefined ? a[0] : a[1], 0, 0]);
    else m = a.length === 6 ? multiply(m, a) : null;
    return '';
  });
  return rest.trim() ? null : m;
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

var PAIRS = { M: 1, L: 1, Q: 2, C: 3, Z: 0 };

// An outline scaled by a matrix and written relative to its first point, so
// that the same letter elsewhere only needs another starting point. Null if it
// uses anything but absolute M, L, Q, C and Z, which is all Typst writes.
function scaleOutline(d, m) {
  if (!/^\s*M/.test(d) || /[^MLQCZ\d\s.,e+-]/.test(d)) return null;
  var steps = d.match(/[MLQCZ][^MLQCZ]*/g);
  var out = '';
  var first = null;
  var x = 0, y = 0, startX = 0, startY = 0;
  for (var i = 0; i < steps.length; i++) {
    var name = steps[i][0];
    if (name === 'Z') { out += 'z'; x = startX; y = startY; continue; }
    var n = steps[i].slice(1).match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/g) || [];
    var size = PAIRS[name] * 2;
    if (!n.length || n.length % size || (name === 'M' && n.length !== 2)) return null;
    for (var k = 0; k < n.length; k += size) {
      var part = '';
      var toX = x, toY = y;
      for (var j = k; j < k + size; j += 2) {
        var px = Number(n[j]), py = Number(n[j + 1]);
        toX = m[0] * px + m[2] * py;
        toY = m[1] * px + m[3] * py;
        if (!first) first = [toX, toY];
        else part += (part && ' ') + round(toX - x) + ' ' + round(toY - y);
      }
      if (part) {
        out += name.toLowerCase() + part;
        // Continue from the rounded point, so that rounding does not add up.
        x += round(toX - x);
        y += round(toY - y);
      } else {
        x = toX;
        y = toY;
      }
    }
    if (name === 'M') { startX = x; startY = y; }
  }
  return { x: first[0], y: first[1], rest: out };
}

var outlines = new Map(); // outline data -> scale -> scaleOutline()

// Outline data moved by a matrix, or null if it cannot be.
export function transformPath(d, m) {
  var scales = outlines.get(d);
  if (!scales) {
    if (outlines.size > 2000) outlines.clear();
    outlines.set(d, (scales = new Map()));
  }
  var key = m[0] + ',' + m[1] + ',' + m[2] + ',' + m[3];
  var known = scales.get(key);
  if (known === undefined) scales.set(key, (known = scaleOutline(d, m)));
  return known && 'M' + round(known.x + m[4]) + ' ' + round(known.y + m[5]) + known.rest;
}

function lighten(source, glyphs) {
  var needsGlyphs = false;

  function convert(from, to, start) {
    var path = null; // { fill, d, count }
    var flush = function() {
      if (!path) return;
      var el = document.createElementNS(NS, 'path');
      el.setAttribute('d', path.d.join(''));
      if (path.fill) el.setAttribute('fill', path.fill);
      to.appendChild(el);
      path = null;
    };
    var place = function(node, m) {
      flush();
      var g = document.createElementNS(NS, 'g');
      g.setAttribute('transform', 'matrix(' + m.join(',') + ')');
      g.appendChild(node);
      to.appendChild(g);
    };
    var letters = function(node, m) {
      var fill = node.getAttribute('fill') || '';
      if (/url\(/.test(fill)) return false;
      var parts = [];
      for (var c = node.firstElementChild; c; c = c.nextElementSibling) {
        if (c.tagName !== 'use') {
          if (c.tagName === 'g' && c.querySelector('foreignObject') && !c.querySelector('use, path, image')) continue;
          return false;
        }
        var d = glyphs.get((c.getAttribute('href') || c.getAttribute('xlink:href') || '').slice(1));
        if (d === null) return false;
        // Spaces point at an outline that is not there.
        if (!d) continue;
        var moved = transformPath(d, multiply(m, [1, 0, 0, 1, Number(c.getAttribute('x')) || 0, Number(c.getAttribute('y')) || 0]));
        if (moved === null) return false;
        parts.push(moved);
      }
      if (!parts.length) return true;
      if (path && (path.fill !== fill || path.count > MAX_GLYPHS)) flush();
      if (!path) path = { fill: fill, d: [], count: 0 };
      path.d.push(parts.join(''));
      path.count += parts.length;
      return true;
    };
    var walk = function(node, m) {
      for (var el = node.firstElementChild; el; el = el.nextElementSibling) {
        if (el.tagName === 'defs' || el.classList.contains('typst-content-hint') && !el.firstElementChild) continue;
        var own = parseTransform(el.getAttribute('transform'));
        var plain = own && Array.prototype.every.call(el.attributes, function(a) { return KNOWN_ATTRS.test(a.name); });
        if (el.tagName === 'g' && plain) {
          if (el.classList.contains('typst-text')) {
            if (letters(el, multiply(m, own))) continue;
          } else if (!el.hasAttribute('fill')) {
            walk(el, multiply(m, own));
            continue;
          }
        }
        // Clips, opacity and the like apply to a group as a whole.
        if (el.tagName === 'g' && !el.classList.contains('typst-text')) {
          var group = el.cloneNode(false);
          convert(el, group, [1, 0, 0, 1, 0, 0]);
          if (group.firstChild) place(group, m);
          continue;
        }
        // Areas that only make a citation clickable: clicks go to the editor.
        if (el.tagName === 'a' && !/^https?:/.test(el.getAttribute('href') || el.getAttribute('xlink:href') || '') && !el.querySelector('use, path, image')) continue;
        if (el.tagName === 'use' || el.querySelector('use')) needsGlyphs = true;
        place(el.cloneNode(true), m);
      }
    };
    walk(from, start);
    flush();
  }

  var out = source.cloneNode(false);
  var defs = source.querySelectorAll(':scope > defs');
  var body = document.createDocumentFragment();
  convert(source, body, [1, 0, 0, 1, 0, 0]);
  defs.forEach(function(el) {
    if (el.firstChild && (needsGlyphs || !el.classList.contains('glyph'))) out.appendChild(el.cloneNode(true));
  });
  out.appendChild(body);
  return out;
}

// The light version of a drawing just parsed from Typst's SVG.
export function lightSvg(svg) {
  try {
    var glyphs = new Map();
    svg.querySelectorAll('defs.glyph > *').forEach(function(el) {
      glyphs.set(el.id, el.tagName === 'path' && !el.hasAttribute('transform') ? el.getAttribute('d') : null);
    });
    return lighten(svg, glyphs);
  } catch (err) {
    console.warn('Could not simplify a drawing:', err);
    return svg;
  }
}

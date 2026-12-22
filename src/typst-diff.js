// Rendered diff: turns two versions of a Typst source into one document that
// shows what was added and what was deleted.
//
// Marking up raw text differences would cut through markup and code, so both
// sources are first split into segments (statements, headings, list items,
// paragraphs, block-level calls) whose brackets always balance. Segments are
// matched up, and a changed pair of prose segments is refined word by word,
// where a function call, equation or code span counts as a single word.
//
// The new version's #set / #let / #show / #import statements drive the result.
// Statements have no output of their own, so changes to them appear as a small
// code note. Deleted content that used deleted definitions gets those
// definitions back in a local scope.
//
// Anything that still fails to compile falls back, piece by piece: word-level
// changes, the whole segment, the new version below its changed lines of
// source, and last its source as text (see renderDiff).
import { diffHunks } from './text-diff.js';

// Colours that identify changes in the compiled SVG; not used elsewhere.
export var CHANGE_COLOR = '#0c7c66';
var ADDED_FILL = '#dbf1ec';

var PRELUDE = [
  '#let hist-ink__ = rgb("' + CHANGE_COLOR + '")',
  '#let hist-add__(body) = {',
  '  set text(fill: hist-ink__)',
  '  set raw(theme: none)',
  '  show image: it => box(stroke: 1.5pt + hist-ink__, it)',
  '  highlight(fill: rgb("' + ADDED_FILL + '"), top-edge: "ascender", bottom-edge: "descender", body)',
  '}',
  '#let hist-del__(body) = {',
  '  set text(fill: hist-ink__)',
  '  set raw(theme: none)',
  // Deleted elements must not take part in numbering or the outline.
  '  set heading(numbering: none, outlined: false, bookmarked: false)',
  '  set figure(numbering: none, outlined: false)',
  '  set math.equation(numbering: none)',
  '  let bar(w) = line(length: w, stroke: .6pt + hist-ink__)',
  '  show image: it => box(stroke: (paint: hist-ink__, thickness: 1.5pt, dash: "dashed"), it)',
  // strike() does not reach into equations.
  '  show math.equation.where(block: false): it => context { let w = measure(it).width; box({ place(left + horizon, bar(w)); it }) }',
  '  show math.equation.where(block: true): it => context { let w = measure(it).width; block(width: 100%, { place(center + horizon, bar(w)); it }) }',
  '  strike(stroke: .06em + hist-ink__, body)',
  '}',
  '#let hist-code__(op, code) = {',
  '  let t = code.split("\\n").map(l => raw(l)).join(linebreak())',
  '  if op == "+" { hist-add__(t) } else if op == "-" { hist-del__(t) } else { t }',
  '}',
  '#let hist-note__(..rows) = block(width: 100%, inset: (x: 8pt, y: 6pt), radius: 3pt, fill: rgb("#f3f4f6"), stroke: .5pt + rgb("#d5d8dd"), {',
  '  set text(size: 8pt, weight: "regular", style: "normal", fill: rgb("#5f6670"))',
  '  set par(justify: false, first-line-indent: 0pt, leading: .6em)',
  '  set align(left)',
  '  set raw(theme: none)',
  '  rows.pos().map(r => hist-code__(r.at(0), r.at(1))).join(linebreak())',
  '})',
  '',
].join('\n');

var MAX_NOTE_LINES = 14;

// ---------------------------------------------------------------------------
// Scanner. Each function takes the index where a construct begins and returns
// the index just past it; -1 means it is never closed.

var IDENT = /[\p{L}_][\p{L}\p{N}_-]*/yu;
var LABEL = /<[\p{L}\p{N}_][\p{L}\p{N}_:.-]*>/yu;
var REF = /@[\p{L}\p{N}_](?:[\p{L}\p{N}_:.-]*[\p{L}\p{N}_])?/yu;
var URL_TEXT = /https?:\/\/[^\s\[\]<>"]+/y;
var WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/yu;
var STATEMENT = /#(?:let|set|show|import)(?=[\s(:{"])/y;
var HEADING = /=+[ \t]+/y;
var ITEM = /(?:[-+]|\d+\.)[ \t]+/y;
var TERM = /\/[ \t]+/y;

function matchAt(re, s, i) {
  re.lastIndex = i;
  var m = re.exec(s);
  return m ? m[0] : '';
}

function isWordChar(ch) {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function skipString(s, i) {
  for (var k = i + 1; k < s.length; k++) {
    if (s[k] === '\\') k++;
    else if (s[k] === '"') return k + 1;
  }
  return -1;
}

function skipRaw(s, i) {
  var n = 1;
  while (s[i + n] === '`') n++;
  if (n === 2) return i + 2;
  var end = s.indexOf('`'.repeat(n), i + n);
  return end === -1 ? -1 : end + n;
}

function skipMath(s, i) {
  for (var k = i + 1; k < s.length; k++) {
    if (s[k] === '\\') k++;
    else if (s[k] === '$') return k + 1;
    else if (s[k] === '"') {
      var q = skipString(s, k);
      if (q !== -1) k = q - 1;
    }
  }
  return -1;
}

function skipComment(s, i) {
  if (s[i + 1] === '/') {
    var nl = s.indexOf('\n', i);
    return nl === -1 ? s.length : nl;
  }
  var depth = 1;
  var k = i + 2;
  while (k < s.length && depth) {
    if (s.startsWith('/*', k)) { depth++; k += 2; }
    else if (s.startsWith('*/', k)) { depth--; k += 2; }
    else k++;
  }
  return k;
}

function isComment(s, i) {
  return s[i] === '/' && (s[i + 1] === '/' || s[i + 1] === '*');
}

// (...), {...} hold code; [...] holds markup.
function skipGroup(s, i) {
  var close = s[i] === '(' ? ')' : s[i] === '{' ? '}' : ']';
  var markup = s[i] === '[';
  var k = i + 1;
  while (k < s.length) {
    var ch = s[k];
    if (ch === close) return k + 1;
    var end = k + 1;
    if (markup) {
      end = tokenEnd(s, k, false);
    } else {
      if (ch === ')' || ch === '}' || ch === ']') return -1;
      if (isComment(s, k)) end = skipComment(s, k);
      else if (ch === '"') end = skipString(s, k);
      else if (ch === '`') end = skipRaw(s, k);
      else if (ch === '$') end = skipMath(s, k);
      else if (ch === '(' || ch === '{' || ch === '[') end = skipGroup(s, k);
      if (end === -1) return -1;
    }
    k = end;
  }
  return -1;
}

// `.method`, `(args)` and `[content]` following an expression. `groups`, when
// given, collects the start of each bracket group.
function skipChain(s, i, groups) {
  for (;;) {
    if (s[i] === '(' || s[i] === '[') {
      var end = skipGroup(s, i);
      if (end === -1) break;
      if (groups) groups.push(i);
      i = end;
    } else if (s[i] === '.' && matchAt(IDENT, s, i + 1)) {
      i += 1 + matchAt(IDENT, s, i + 1).length;
    } else {
      break;
    }
  }
  return s[i] === ';' ? i + 1 : i;
}

function skipStatement(s, i) {
  while (i < s.length) {
    var ch = s[i];
    if (ch === '\n' || ch === ')' || ch === '}' || ch === ']') return i;
    if (ch === ';') return i + 1;
    var end = i + 1;
    if (isComment(s, i)) {
      if (s[i + 1] === '/') return i;
      end = skipComment(s, i);
    } else if (ch === '"') end = skipString(s, i);
    else if (ch === '`') end = skipRaw(s, i);
    else if (ch === '$') end = skipMath(s, i);
    else if (ch === '(' || ch === '{' || ch === '[') end = skipGroup(s, i);
    i = end === -1 ? i + 1 : end;
  }
  return i;
}

// if / for / while: a condition, a body, and any else branches.
function skipControl(s, i) {
  for (;;) {
    while (i < s.length && s[i] !== '{' && s[i] !== '[') {
      if (s[i] === '\n') return i;
      var end = s[i] === '(' ? skipGroup(s, i) : s[i] === '"' ? skipString(s, i) : i + 1;
      i = end === -1 ? i + 1 : end;
    }
    if (i >= s.length) return i;
    var body = skipGroup(s, i);
    if (body === -1) return i + 1;
    i = body;
    var next = /[ \t]*else(?=[\s{\[])/y;
    var m = matchAt(next, s, i);
    if (!m) return s[i] === ';' ? i + 1 : i;
    i += m.length;
  }
}

// `#...` in markup.
function skipExpression(s, i, groups) {
  var j = i + 1;
  var ch = s[j];
  var end;
  if (ch === '(' || ch === '{' || ch === '[') {
    end = skipGroup(s, j);
    return end === -1 ? j : skipChain(s, end);
  }
  if (ch === '"' || ch === '$' || ch === '`') {
    end = ch === '"' ? skipString(s, j) : ch === '$' ? skipMath(s, j) : skipRaw(s, j);
    return end === -1 ? j : skipChain(s, end);
  }
  var word = matchAt(IDENT, s, j);
  if (!word) return j;
  j += word.length;
  if (/^(?:let|set|show|import|include|return)$/.test(word)) return skipStatement(s, j);
  if (/^(?:if|for|while)$/.test(word)) return skipControl(s, j);
  if (word === 'context') {
    while (s[j] === ' ') j++;
    return Math.max(j, skipExpression(s, j - 1));
  }
  return skipChain(s, j, groups);
}

// One markup token. With `styled`, *strong* and _emphasis_ are single tokens.
function tokenEnd(s, i, styled) {
  var ch = s[i];
  var end = -1;
  if (ch === '\\') {
    end = s.startsWith('\\u{', i) ? s.indexOf('}', i) + 1 : i + 2;
    return end > i ? Math.min(end, s.length) : i + 1;
  }
  if (/\s/.test(ch)) return i + matchAt(/\s+/y, s, i).length;
  if (isComment(s, i)) return skipComment(s, i);
  if (ch === '`') end = skipRaw(s, i);
  else if (ch === '$') end = skipMath(s, i);
  else if (ch === '#') end = skipExpression(s, i);
  else if (ch === '[') end = skipGroup(s, i);
  else if (ch === '<') end = i + (matchAt(LABEL, s, i).length || 1);
  else if (ch === '@') {
    end = i + (matchAt(REF, s, i).length || 1);
    if (s[end] === '[') end = Math.max(end, skipGroup(s, end));
  } else if (ch === 'h' && matchAt(URL_TEXT, s, i)) end = i + matchAt(URL_TEXT, s, i).length;
  else if (styled && (ch === '*' || ch === '_')) end = skipStyled(s, i);
  else if (ch === '-' || ch === '.') end = i + matchAt(/-+|\.+/y, s, i).length;
  else end = i + matchAt(WORD, s, i).length;
  if (end > i) return end;
  return i + (s.codePointAt(i) > 0xffff ? 2 : 1);
}

function skipStyled(s, i) {
  var ch = s[i];
  if (isWordChar(s[i - 1]) && isWordChar(s[i + 1])) return -1;
  var k = i + 1;
  while (k < s.length) {
    if (s[k] === ch && k > i + 1 && !(isWordChar(s[k - 1]) && isWordChar(s[k + 1]))) return k + 1;
    if (s[k] === ']' || (s[k] === '\n' && matchAt(/\n[ \t]*\n/y, s, k))) return -1;
    k = tokenEnd(s, k, false);
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Segments

// Calls that change state or spacing but print nothing.
var SILENT_CALL = /^#(?:v\(|(?:counter|state)\([^\n]*\)\.(?:update|step)\(|[\p{L}_][\p{L}\p{N}_-]*\.(?:update|step)\()/u;

function lineEnd(s, i) {
  while (i < s.length && s[i] !== '\n') {
    i = s[i] === ' ' || s[i] === '\t' ? i + 1 : tokenEnd(s, i, false);
  }
  return i;
}

function indentAt(s, i) {
  return i - (s.lastIndexOf('\n', i - 1) + 1);
}

// End of a call, equation or code block that has its lines to itself.
function blockEnd(s, i) {
  if (!(s[i] === '#' || s.startsWith('```', i) || (s[i] === '$' && /\s/.test(s[i + 1] || '')))) return -1;
  var end = tokenEnd(s, i, false);
  var rest = matchAt(/[ \t]*(?:<[\p{L}\p{N}_:.-]+>)?/yu, s, end);
  var after = end + rest.length;
  return /^[ \t]*(?:\n|$)/.test(s.slice(after, after + 200)) ? after : -1;
}

function startsSegment(s, i) {
  return Boolean(matchAt(HEADING, s, i) || matchAt(ITEM, s, i) || matchAt(TERM, s, i) || matchAt(STATEMENT, s, i)) ||
    isComment(s, i) || blockEnd(s, i) !== -1;
}

// First non-space of the next line, or -1 when that line is blank or missing.
function nextLine(s, i) {
  if (s[i] !== '\n') return -1;
  var j = i + 1 + matchAt(/[ \t]*/y, s, i + 1).length;
  return j >= s.length || s[j] === '\n' || s[j] === '\r' ? -1 : j;
}

function readSegment(s, i, atLineStart) {
  if (matchAt(STATEMENT, s, i)) return { kind: 'stmt', marker: '', end: skipExpression(s, i) };
  if (isComment(s, i)) return { kind: 'comment', marker: '', end: skipComment(s, i) };

  var next;
  var end;
  if (atLineStart) {
    var marker = matchAt(HEADING, s, i);
    if (marker) return { kind: 'heading', marker: marker, end: lineEnd(s, i + marker.length) };
    marker = matchAt(ITEM, s, i);
    var term = marker ? '' : matchAt(TERM, s, i);
    if (marker || term) {
      var indent = indentAt(s, i);
      end = lineEnd(s, i + (marker || term).length);
      while ((next = nextLine(s, end)) !== -1 && indentAt(s, next) > indent && !matchAt(ITEM, s, next) && !matchAt(TERM, s, next)) {
        end = lineEnd(s, next);
      }
      return { kind: marker ? 'item' : 'term', marker: marker, end: end };
    }
  }

  end = blockEnd(s, i);
  if (end !== -1) return { kind: SILENT_CALL.test(s.slice(i, end)) ? 'stmt' : 'block', marker: '', end: end };

  end = lineEnd(s, i);
  while ((next = nextLine(s, end)) !== -1 && !startsSegment(s, next)) end = lineEnd(s, next);
  return { kind: 'para', marker: '', end: end };
}

// Segments with the whitespace before each one; `tail` follows the last.
export function splitSegments(s) {
  var list = [];
  var from = 0;
  for (;;) {
    var i = from + matchAt(/\s*/y, s, from).length;
    if (i >= s.length) break;
    var gap = s.slice(from, i);
    var seg = readSegment(s, i, from === 0 || gap.indexOf('\n') !== -1);
    var end = Math.max(seg.end, i + 1);
    while (end > i + 1 && /\s/.test(s[end - 1])) end--;
    var text = s.slice(i, end);
    list.push({ gap: gap, kind: seg.kind, marker: seg.marker, text: text, body: text.slice(seg.marker.length) });
    from = end;
  }
  return { list: list, tail: s.slice(from) };
}

// ---------------------------------------------------------------------------
// Matching up changed segments

function wordBag(text) {
  var bag = new Map();
  (text.match(/[\p{L}\p{N}]+/gu) || []).forEach(function(w) { bag.set(w, (bag.get(w) || 0) + 1); });
  return bag;
}

function bagSize(bag) {
  var n = 0;
  bag.forEach(function(c) { n += c; });
  return n;
}

function similarity(a, b) {
  if (a.kind !== b.kind || a.marker !== b.marker) return 0;
  if (a.kind === 'stmt') {
    var head = /^#[^\s(:.]*\s*:?\s*[\p{L}\p{N}_."@/-]*/u;
    return head.exec(a.text)[0] === head.exec(b.text)[0] ? 1 : 0;
  }
  a.bag = a.bag || wordBag(a.body);
  b.bag = b.bag || wordBag(b.body);
  var total = bagSize(a.bag) + bagSize(b.bag);
  if (!total) return 0.5;
  var shared = 0;
  a.bag.forEach(function(c, w) { shared += Math.min(c, b.bag.get(w) || 0); });
  return 2 * shared / total;
}

// Order-preserving pairing with the greatest total similarity.
function pairUp(as, bs) {
  var n = as.length;
  var m = bs.length;
  var rows = [];
  if (!n || !m || n * m > 4000) {
    as.forEach(function(a) { rows.push({ a: a }); });
    bs.forEach(function(b) { rows.push({ b: b }); });
    return rows;
  }
  var sim = as.map(function(a) {
    return bs.map(function(b) { var v = similarity(a, b); return v >= 0.35 ? v : 0; });
  });
  var best = Array.from({ length: n + 1 }, function() { return new Float64Array(m + 1); });
  for (var i = n - 1; i >= 0; i--) {
    for (var j = m - 1; j >= 0; j--) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], sim[i][j] ? sim[i][j] + best[i + 1][j + 1] : 0);
    }
  }
  var x = 0;
  var y = 0;
  while (x < n || y < m) {
    if (x < n && y < m && sim[x][y] && best[x][y] === sim[x][y] + best[x + 1][y + 1]) rows.push({ a: as[x++], b: bs[y++] });
    else if (x < n && (y >= m || best[x][y] === best[x + 1][y])) rows.push({ a: as[x++] });
    else rows.push({ b: bs[y++] });
  }
  return rows;
}

function matchSegments(as, bs) {
  var key = function(s) { return s.kind + '|' + (s.kind === 'item' ? s.gap.replace(/^[\s\S]*\n/, '').length : '') + '|' + s.text; };
  var rows = [];
  var y = 0;
  var keep = function(until) { while (y < until) rows.push({ b: bs[y++], same: true }); };
  diffHunks(as.map(key), bs.map(key)).forEach(function(h) {
    keep(h.b0);
    rows = rows.concat(pairUp(as.slice(h.a0, h.a1), bs.slice(h.b0, h.b1)));
    y = h.b1;
  });
  keep(bs.length);
  return rows;
}

// ---------------------------------------------------------------------------
// Merged source

function typstString(s) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '').replace(/\n/g, '\\n').replace(/\t/g, '  ') + '"';
}

// Deleted content must not define labels again or refer to ones that are gone.
function neutralize(text, labels) {
  return text.replace(/(`+)[\s\S]*?\1|\\[\s\S]|(?<=[(,:]\s*)"(?:[^"\\]|\\.)*"|\$(?:[^$\\]|\\.)*\$|(?<![(,:]\s*)<[\p{L}\p{N}_][\p{L}\p{N}_:.-]*>|(?<![\p{L}\p{N}_])@([\p{L}\p{N}_](?:[\p{L}\p{N}_:.-]*[\p{L}\p{N}_])?)/gu, function(m, _ticks, ref) {
    if (ref !== undefined) return labels.has(ref) ? m : '\\' + m;
    return m[0] === '<' ? '' : m;
  });
}

function wrap(fn, body, defs) {
  var content = '[' + body + ']';
  if (defs && defs.length && body.indexOf('#') !== -1) {
    return '#{\n' + defs.map(function(d) { return d.replace(/^#/, '').replace(/;$/, ''); }).join('\n') + '\n' + fn + content + '\n};';
  }
  return '#' + fn + content + ';';
}

function codeNote(rows) {
  return '#hist-note__(' + rows.map(function(r) { return '(' + typstString(r[0]) + ', ' + typstString(r[1]) + ')'; }).join(', ') + ',)';
}

function markWhole(op, seg, ctx) {
  var added = op === '+';
  var fn = added ? 'hist-add__' : 'hist-del__';
  var pageBreak = /^#(pagebreak|colbreak)\s*\(/.exec(seg.text);
  if (pageBreak) {
    var chip = codeNote([[op, pageBreak[1] === 'pagebreak' ? 'Page break' : 'Column break']]);
    return added ? chip + '\n' + seg.text : chip;
  }
  // A document can only have one bibliography.
  if (!added && /\bbibliography\s*\(/.test(seg.text)) return codeNote([[op, seg.text]]);
  var defs = added ? null : ctx.defs;
  var clean = function(t) {
    // A line comment would swallow the closing bracket.
    return (added ? t : neutralize(t, ctx.labels)) + (t.indexOf('//') !== -1 ? '\n' : '');
  };
  if (seg.kind === 'item') return seg.marker + wrap(fn, clean(seg.body), defs);
  if (seg.kind === 'heading' || seg.kind === 'term') return wrap(fn, '\n' + clean(seg.text) + '\n', defs);
  return wrap(fn, clean(seg.text), defs);
}

function tokenize(s) {
  var out = [];
  for (var i = 0; i < s.length;) {
    var end = tokenEnd(s, i, true);
    if (!isComment(s, i)) out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

// Mid-sentence text such as "- so" would become a list at the start of a
// content block.
function escapeMarker(run) {
  return run.replace(/^(\s*)([-+=\/]+|\d+\.)(?=\s|$)/, function(_m, space, marker) {
    return space + marker.slice(0, -1) + '\\' + marker.slice(-1);
  });
}

// Word-by-word merge of two prose bodies, or null when that is not safe.
function mergeWords(oldBody, newBody, ctx) {
  var a = tokenize(oldBody);
  var b = tokenize(newBody);
  var key = function(t) { return /^\s+$/.test(t) ? ' ' : t; };
  var hunks = [];
  diffHunks(a.map(key), b.map(key)).forEach(function(h) {
    var prev = hunks[hunks.length - 1];
    // Join changes that only a space or a comma keeps apart.
    if (prev && h.b0 - prev.b1 <= 2 && /^[\s\p{P}]*$/u.test(b.slice(prev.b1, h.b0).join(''))) {
      prev.a1 = h.a1;
      prev.b1 = h.b1;
    } else {
      hunks.push({ a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1 });
    }
  });

  var out = '';
  var pos = 0;
  for (var i = 0; i < hunks.length; i++) {
    var h = hunks[i];
    var removed = a.slice(h.a0, h.a1);
    var added = b.slice(h.b0, h.b1);
    if (removed.concat(added).some(function(t) { return /^[\[\]*_`$]$/.test(t); })) return null;
    out += b.slice(pos, h.b0).join('');
    var gone = removed.filter(function(t) { return !matchAt(STATEMENT, t, 0); }).join('');
    if (gone.trim()) out += wrap('hist-del__', escapeMarker(neutralize(gone, ctx.labels)), ctx.defs);
    // Labels and statements only work outside the wrapper.
    var run = '';
    var flush = function() {
      out += run.trim() ? wrap('hist-add__', escapeMarker(run)) : run;
      run = '';
    };
    added.forEach(function(t) {
      if (matchAt(LABEL, t, 0) || matchAt(STATEMENT, t, 0)) { flush(); out += t; }
      else run += t;
    });
    flush();
    pos = h.b1;
  }
  return out + b.slice(pos).join('');
}

// `#align(center)[...]`: the call up to its final content argument, and that
// argument's markup.
function splitCall(text) {
  if (text[0] !== '#' || !matchAt(IDENT, text, 1) || matchAt(STATEMENT, text, 0) || /^#(?:if|for|while|context|include|return)\b/.test(text)) return null;
  var groups = [];
  skipExpression(text, 0, groups);
  var start = groups[groups.length - 1];
  if (start === undefined || text[start] !== '[') return null;
  var end = skipGroup(text, start);
  return { head: text.slice(0, start + 1), inner: text.slice(start + 1, end - 1), tail: text.slice(end - 1) };
}

function refine(a, b, ctx) {
  if (a.kind === 'term') return null;
  if (a.kind !== 'block') {
    var words = mergeWords(a.body, b.body, ctx);
    return words === null ? null : b.marker + words;
  }
  var ca = splitCall(a.text);
  var cb = splitCall(b.text);
  if (!ca || !cb || ca.head !== cb.head || ca.tail !== cb.tail) return null;
  var inner = mergeSegments(ca.inner, cb.inner, ctx, function() { return 0; }).map(function(p) { return p.text; }).join('');
  return cb.head + inner + (/\/\/[^\n]*$/.test(inner) ? '\n' : '') + cb.tail;
}

function statementNote(a, b) {
  var rows;
  if (a && b) {
    var la = a.text.split('\n');
    var lb = b.text.split('\n');
    rows = [];
    diffHunks(la, lb).forEach(function(h) {
      la.slice(h.a0, h.a1).forEach(function(l) { rows.push(['-', l]); });
      lb.slice(h.b0, h.b1).forEach(function(l) { rows.push(['+', l]); });
    });
  } else {
    rows = (a || b).text.split('\n').map(function(l) { return [a ? '-' : '+', l]; });
  }
  var hidden = rows.length - MAX_NOTE_LINES;
  return hidden > 1 ? rows.slice(0, MAX_NOTE_LINES).concat([[' ', '… ' + hidden + ' more lines']]) : rows;
}

// Pieces of merged source: { text, id, changed, kind }. levelOf(id) picks the
// treatment: 0 finest, 1 whole segments, 2 the new version as it is with the
// changed lines of its source above it, 3 source shown as text.
function mergeSegments(oldSrc, newSrc, ctx, levelOf) {
  var oldSegs = splitSegments(oldSrc);
  var newSegs = splitSegments(newSrc);
  var local = { labels: ctx.labels, defs: ctx.defs.slice() };
  var pieces = [];
  var notes = [];
  var broken = false; // the last piece was altered, so its line break may be missing

  var push = function(gap, text, id, changed, kind) {
    if (pieces.length && (changed || broken) && gap.indexOf('\n') === -1) gap = '\n\n' + gap;
    pieces.push({ text: gap + text, id: id, changed: changed, kind: kind });
    broken = changed;
  };
  var flushNotes = function() {
    if (!notes.length) return;
    push('\n\n', codeNote(notes) + '\n\n', -1, true, 'note');
    notes = [];
  };

  matchSegments(oldSegs.list, newSegs.list).forEach(function(row, id) {
    var a = row.a;
    var b = row.b;
    var seg = b || a;
    var level = levelOf(id);
    var changed = !row.same;

    if (seg.kind === 'comment') {
      if (b) push(b.gap, b.text, id, false, 'comment');
      return;
    }
    if (seg.kind === 'stmt') {
      if (changed) notes = notes.concat(statementNote(a, b));
      else if (level >= 2) notes.push([' ', b.text]);
      if (a && /^#(?:let|import)\b/.test(a.text)) local.defs.push(a.text);
      if (b && level < 2) push(b.gap, b.text, id, changed, 'stmt');
      return;
    }

    flushNotes();
    if (level === 2 && changed && b) {
      push('\n\n', codeNote(statementNote(a, b)) + '\n\n', -1, true, 'note');
      return push(b.gap, b.text, id, true, b.kind);
    }
    if (level >= 2) {
      if (a) push('\n\n', codeNote([['-', a.text]]) + '\n\n', id, true, 'raw');
      if (b) push('\n\n', codeNote([[changed ? '+' : ' ', b.text]]) + '\n\n', id, true, 'raw');
      return;
    }
    if (!changed) return push(b.gap, b.text, id, false, b.kind);
    var fine = a && b && level === 0 ? refine(a, b, local) : null;
    if (fine !== null) return push(b.gap, fine, id, true, b.kind);
    if (a) push(a.gap, markWhole('-', a, local), id, true, a.kind);
    if (b) push(b.gap, markWhole('+', b, local), id, true, b.kind);
  });
  flushNotes();
  pieces.push({ text: newSegs.tail, id: -1, changed: false, kind: 'tail' });
  return pieces;
}

// The merged document and where each piece sits in it.
export function buildMergedDocument(oldSrc, newSrc, levelOf) {
  oldSrc = oldSrc.replace(/\r\n?/g, '\n');
  newSrc = newSrc.replace(/\r\n?/g, '\n');
  var labels = new Set((newSrc.match(/<[\p{L}\p{N}_][\p{L}\p{N}_:.-]*>/gu) || []).map(function(l) { return l.slice(1, -1); }));
  var source = PRELUDE;
  var pieces = mergeSegments(oldSrc, newSrc, { labels: labels, defs: [] }, levelOf || function() { return 0; });
  pieces.forEach(function(p) {
    p.start = source.length;
    source += p.text;
    p.end = source.length;
  });
  return { source: source, pieces: pieces };
}

// Compile the merged document, backing off wherever it does not compile.
// `compile(source)` resolves to { svg, errors: [{ offset }] }, with offset -1
// for errors outside the document. Returns the successful result, or null.
export async function renderDiff(oldSrc, newSrc, compile) {
  var levels = new Map();
  var base = 0;
  var levelOf = function(id) { return Math.max(base, levels.get(id) || 0); };
  for (var attempt = 0; attempt < 10; attempt++) {
    // The last attempt shows both versions as source text, which always works.
    if (attempt === 9) base = 3;
    var doc = buildMergedDocument(oldSrc, newSrc, levelOf);
    var out = await compile(doc.source);
    if (out.svg) return out;
    if (base === 3) return null;

    var hit = doc.pieces.filter(function(p) {
      return p.id >= 0 && levelOf(p.id) < 3 && out.errors.some(function(e) { return e.offset >= p.start && e.offset < p.end; });
    });
    var changedHits = hit.filter(function(p) { return p.changed; });
    if (changedHits.length) {
      new Set(changedHits.map(function(p) { return p.id; })).forEach(function(id) { levels.set(id, levelOf(id) + 1); });
      continue;
    }
    // Unchanged content that is broken in this version, else an error with no
    // usable position: show every change as source.
    var suspects = hit.length ? hit : doc.pieces.filter(function(p) {
      return p.changed && p.id >= 0 && p.kind !== 'stmt' && levelOf(p.id) < 3;
    });
    if (!suspects.length) base = 3;
    // Both versions of a segment have the same id.
    new Map(suspects.map(function(p) { return [p.id, p]; })).forEach(function(p, id) { levels.set(id, p.changed && levelOf(id) < 2 ? 2 : 3); });
  }
  return null;
}

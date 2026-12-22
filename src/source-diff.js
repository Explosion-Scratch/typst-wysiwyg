// Source diff for the version history: both versions merged into one listing,
// syntax highlighted, with the changed words marked inside their lines. Only
// text that has nothing in common with the other version gets lines of its own.
import { escapeHtml } from './config.js';
import { diffHunks } from './text-diff.js';

var MAX_WORD_EDITS = 4000;

function lineStarts(lines) {
  var at = 0;
  return lines.map(function(line) {
    var start = at;
    at += line.length + 1;
    return start;
  });
}

function ink(tokens) {
  return tokens.join('').replace(/\s+/g, '').length;
}

// Changed line ranges. Blank lines do not separate changes: which blank line
// matches which is arbitrary, and a wrong match splits a paragraph from its
// older self.
function changedLines(a, b) {
  var out = [];
  diffHunks(a, b).forEach(function(h) {
    var prev = out[out.length - 1];
    if (prev && a.slice(prev.a1, h.a0).every(function(line) { return !line.trim(); })) {
      prev.a1 = h.a1;
      prev.b1 = h.b1;
    } else {
      out.push({ a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1 });
    }
  });
  return out;
}

// Changed word ranges. A match shorter than the changes on both sides of it is
// a coincidence ("the", "of") and only shreds the text, so it is absorbed.
function changedWords(a, b) {
  var out = [];
  var size = function(h) { return Math.max(ink(a.slice(h.a0, h.a1)), ink(b.slice(h.b0, h.b1))); };
  diffHunks(a, b, MAX_WORD_EDITS).forEach(function(h) {
    var next = { a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1 };
    for (;;) {
      var prev = out[out.length - 1];
      if (!prev) break;
      var between = b.slice(prev.b1, next.b0);
      var shared = ink(between);
      if (between.indexOf('\n') !== -1 || (shared && shared >= Math.min(size(prev), size(next)))) break;
      next.a0 = prev.a0;
      next.b0 = prev.b0;
      out.pop();
    }
    out.push(next);
  });
  return out;
}

// source[from..to) as HTML, coloured by `ranges` (sorted, not overlapping).
function paint(source, ranges, from, to) {
  var lo = 0;
  var hi = ranges.length;
  while (lo < hi) {
    var mid = (lo + hi) >> 1;
    if (ranges[mid].to <= from) lo = mid + 1;
    else hi = mid;
  }
  var html = '';
  var pos = from;
  for (var i = lo; i < ranges.length && ranges[i].from < to; i++) {
    var start = Math.max(pos, ranges[i].from);
    var end = Math.min(to, ranges[i].to);
    if (end <= start) continue;
    html += escapeHtml(source.slice(pos, start)) + '<span class="' + ranges[i].cls + '">' + escapeHtml(source.slice(start, end)) + '</span>';
    pos = end;
  }
  return html + escapeHtml(source.slice(pos, to));
}

// Rows of the merged listing: { kind, oldNo, newNo, parts }, where kind is ''
// (unchanged), 'mod', 'del' or 'ins', and parts are { op, from, to } slices of
// the new source, or of the old one for op 'del'.
export function mergeSources(oldSource, newSource) {
  var a = oldSource.split('\n');
  var b = newSource.split('\n');
  var aStarts = lineStarts(a);
  var bStarts = lineStarts(b);
  var rows = [];
  var oldLine = 0;
  var newLine = 0;
  var shownOld = -1;
  var shownNew = -1;
  var parts = [];

  var push = function(kind, rowParts, withOld, withNew) {
    withOld = withOld && shownOld !== oldLine;
    withNew = withNew && shownNew !== newLine;
    if (withOld) shownOld = oldLine;
    if (withNew) shownNew = newLine;
    rows.push({ kind: kind, oldNo: withOld ? oldLine + 1 : 0, newNo: withNew ? newLine + 1 : 0, parts: rowParts });
  };
  var endRow = function(op) {
    var has = function(kind) { return parts.some(function(p) { return p.op === kind; }); };
    var kept = parts.some(function(p) { return p.op === '' && newSource.slice(p.from, p.to).trim(); });
    var del = has('del');
    var ins = has('ins');
    if (kept) {
      push(del || ins || op ? 'mod' : '', parts, true, true);
    } else if (del && ins) {
      push('del', parts.filter(function(p) { return p.op !== 'ins'; }), true, false);
      push('ins', parts.filter(function(p) { return p.op !== 'del'; }), false, true);
    } else {
      var kind = del ? 'del' : ins ? 'ins' : op;
      push(kind, parts, kind !== 'ins', kind !== 'del');
    }
    parts = [];
    if (op !== 'ins') oldLine++;
    if (op !== 'del') newLine++;
  };
  var add = function(op, tokens, at) {
    tokens.forEach(function(token) {
      var last = parts[parts.length - 1];
      if (token === '\n') endRow(op);
      else if (last && last.op === op && last.to === at) last.to += token.length;
      else parts.push({ op: op, from: at, to: at + token.length });
      at += token.length;
    });
    return at;
  };
  var unchanged = function(end) {
    while (oldLine < end) {
      if (b[newLine]) parts.push({ op: '', from: bStarts[newLine], to: bStarts[newLine] + b[newLine].length });
      endRow('');
    }
  };
  var tokensOf = function(lines, from, to) {
    return to > from ? (lines.slice(from, to).join('\n') + '\n').match(/\n|[^\S\n]+|[\p{L}\p{N}_]+|[^]/gu) : [];
  };

  changedLines(a, b).forEach(function(h) {
    unchanged(h.a0);
    var ta = tokensOf(a, h.a0, h.a1);
    var tb = tokensOf(b, h.b0, h.b1);
    var atOld = aStarts[h.a0];
    var atNew = bStarts[h.b0];
    var posA = 0;
    var posB = 0;
    changedWords(ta, tb).concat([{ a0: ta.length, a1: ta.length, b0: tb.length, b1: tb.length }]).forEach(function(w) {
      atOld += ta.slice(posA, w.a0).join('').length;
      atNew = add('', tb.slice(posB, w.b0), atNew);
      atOld = add('del', ta.slice(w.a0, w.a1), atOld);
      atNew = add('ins', tb.slice(w.b0, w.b1), atNew);
      posA = w.a1;
      posB = w.b1;
    });
  });
  unchanged(a.length);
  return rows;
}

// `data-edit` marks where each change begins, for stepping through them.
export function sourceDiffHtml(oldSource, newSource, oldRanges, newRanges) {
  var html = '';
  var inEdit = false; // inside a run of wholly added or removed lines
  mergeSources(oldSource, newSource).forEach(function(row) {
    var whole = row.kind === 'del' || row.kind === 'ins';
    var starts = whole && !inEdit;
    inEdit = whole;
    var changed = false;
    var code = row.parts.map(function(p) {
      var text = p.op === 'del' ? paint(oldSource, oldRanges, p.from, p.to) : paint(newSource, newRanges, p.from, p.to);
      var first = p.op && !changed;
      changed = Boolean(p.op);
      if (whole || !p.op) return text;
      return '<' + p.op + (first ? ' data-edit' : '') + '>' + text + '</' + p.op + '>';
    }).join('');
    html += '<div class="hd-line' + (row.kind ? ' hd-' + row.kind : '') + '"' + (starts ? ' data-edit' : '') +
      (row.newNo ? ' data-line="' + row.newNo + '"' : '') + '>' +
      '<span class="hd-no">' + (row.oldNo || '') + '</span><span class="hd-no">' + (row.newNo || '') + '</span>' +
      '<code class="cm-line">' + (code || ' ') + '</code></div>';
  });
  return '<div class="hd-source">' + html + '</div>';
}

// Where line `line` (from 1) of one version ended up in another.
export function mapLine(line, fromSource, toSource) {
  var shift = 0;
  var hunks = diffHunks(fromSource.split('\n'), toSource.split('\n'));
  for (var i = 0; i < hunks.length && hunks[i].a0 < line; i++) {
    if (line <= hunks[i].a1) return hunks[i].b0 + 1 + Math.min(line - 1 - hunks[i].a0, Math.max(0, hunks[i].b1 - hunks[i].b0 - 1));
    shift = hunks[i].b1 - hunks[i].a1;
  }
  return line + shift;
}

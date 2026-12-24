import { statementEnd } from './typst-mode.js';

/**
 * Extract top-level #let, #import, #set, and #show statements from Typst source
 * so inline/block snippet compilations inherit package imports and macros cleanly.
 */
// Every snippet on every render asks for the preamble of the same source, so
// the O(document) statement scan is memoized on the last source seen.
var _scanCacheSource = null;
var _scanCacheStatements = null;
var _preambleCache = { scanned: null, byCount: [] };

export function topLevelStatements(rawSource) {
  if (_scanCacheSource !== rawSource) {
    _scanCacheStatements = scanPreambleStatements(rawSource);
    _scanCacheSource = rawSource;
  }
  return _scanCacheStatements;
}

// The document's opening code: every #let, #import, #set and #show statement
// ahead of the first piece of content (comments and blank lines are skipped).
export function leadingStatements(rawSource) {
  return leadingEntries(rawSource).map(function(entry) { return entry.text; });
}

export function leadingEntries(rawSource) {
  var statements = topLevelStatements(rawSource);
  var gap = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y;
  var out = [];
  var pos = 0;
  for (var i = 0; i < statements.length; i++) {
    gap.lastIndex = pos;
    gap.exec(rawSource);
    if (gap.lastIndex < statements[i].start) break;
    out.push(statements[i]);
    pos = statements[i].start + statements[i].text.length;
  }
  return out;
}

// `beforeOffset` (the snippet's start in `rawSource`) limits the preamble to
// statements that precede the snippet, matching Typst's scoping: a later
// `#set par(...)` or `#let x = ...` does not affect earlier content.
export function extractPreambleLines(rawSource, snippetCode, mode, beforeOffset) {
  var limit = typeof beforeOffset === 'number' && beforeOffset >= 0 ? beforeOffset : Infinity;
  var statements = [];
  var scanned = topLevelStatements(rawSource);
  // Typst snippets take every statement before them, whatever they contain.
  var shared = mode === 'block-typst' || mode === 'inline-typst';
  var before = 0;
  if (shared) {
    while (before < scanned.length && scanned[before].start < limit) before++;
    if (_preambleCache.scanned !== scanned) _preambleCache = { scanned: scanned, byCount: [] };
    if (_preambleCache.byCount[before] !== undefined) return _preambleCache.byCount[before];
  }
  for (var si = 0; si < scanned.length; si++) {
    var entry = scanned[si];
    if (entry.start >= limit) break;
    var stmt = entry.text;
    // A `#show: template` would add its own pages and title to a snippet.
    if (/^#show\s*:/.test(stmt)) continue;
    if (!/^#set\s+page\b/.test(stmt) || (mode === 'block-math' && /\bwidth\s*:\s*auto\b/.test(stmt))) statements.push(stmt);
  }
  var preamble = finishPreamble(statements, snippetCode, mode);
  if (shared) _preambleCache.byCount[before] = preamble;
  return preamble;
}

// Collect statements that sit at the document's top level. Lines nested in a
// content block (e.g. `#set text(fill: gray)` inside `#align(left)[...]`) are
// scoped to that block in Typst, so treating them as global leaked their
// styles into every snippet preview.
function scanPreambleStatements(rawSource) {
  var statements = [];
  var len = rawSource.length;
  // Each frame is 'm' (markup inside [...]) or 'c' (code inside (...) / {...}),
  // with `expr` set when the frame belongs to a `#expr` call chain.
  var stack = [];
  var exprTail = false; // markup only: just after `#ident`, `)` or `]` of an expression
  var lineStart = true;
  var i = 0;

  var isIdent = function(ch) { return /[A-Za-z0-9_.-]/.test(ch); };

  while (i < len) {
    var ch = rawSource[i];
    var top = stack.length ? stack[stack.length - 1] : null;
    var inCode = top && top.kind === 'c';

    if (lineStart && !stack.length) {
      var lineEndIdx = rawSource.indexOf('\n', i);
      var lineEnd = lineEndIdx === -1 ? len : lineEndIdx;
      var ws = i;
      while (ws < lineEnd && (rawSource[ws] === ' ' || rawSource[ws] === '\t')) ws++;
      if (/^#(?:let|import|set|show)(?=[\s(:])/.test(rawSource.slice(ws, Math.min(lineEnd, ws + 8)))) {
        var stmtEnd = statementEnd(rawSource, ws, scanStatementEnd(rawSource, ws), len);
        statements.push({ text: rawSource.slice(ws, stmtEnd).trim(), start: ws });
        i = stmtEnd + 1;
        lineStart = true;
        exprTail = false;
        continue;
      }
    }
    lineStart = false;

    if (ch === '\n') { lineStart = true; exprTail = false; i++; continue; }
    if (ch === '\\') { i += 2; exprTail = false; continue; }
    if (ch === '/' && rawSource[i + 1] === '/' && (inCode || rawSource[i - 1] !== ':')) {
      var cnl = rawSource.indexOf('\n', i);
      i = cnl === -1 ? len : cnl;
      continue;
    }
    if (ch === '/' && rawSource[i + 1] === '*') {
      var cend = rawSource.indexOf('*/', i + 2);
      i = cend === -1 ? len : cend + 2;
      continue;
    }
    if (ch === '`') {
      var fence = rawSource.startsWith('```', i) ? '```' : '`';
      var rend = rawSource.indexOf(fence, i + fence.length);
      i = rend === -1 ? len : rend + fence.length;
      exprTail = false;
      continue;
    }

    if (inCode) {
      if (ch === '"') {
        var k = i + 1;
        while (k < len && rawSource[k] !== '"') k += rawSource[k] === '\\' ? 2 : 1;
        i = k + 1;
        continue;
      }
      if (ch === '(' || ch === '{') stack.push({ kind: 'c', expr: false });
      else if (ch === '[') stack.push({ kind: 'm', expr: false });
      else if (ch === ')' || ch === '}') {
        var popped = stack.pop();
        if (!stack.length || stack[stack.length - 1].kind === 'm') exprTail = Boolean(popped && popped.expr);
      }
      i++;
      continue;
    }

    // Markup (top level or inside [...]).
    if (ch === '$') {
      var m = i + 1;
      while (m < len && rawSource[m] !== '$') m += rawSource[m] === '\\' ? 2 : 1;
      i = m + 1;
      exprTail = false;
      continue;
    }
    if (ch === '#') {
      var j = i + 1;
      if (rawSource[j] === '(' || rawSource[j] === '{') {
        stack.push({ kind: 'c', expr: true });
        i = j + 1;
        continue;
      }
      while (j < len && isIdent(rawSource[j])) j++;
      exprTail = j > i + 1;
      i = j;
      continue;
    }
    if (ch === '(' && exprTail) { stack.push({ kind: 'c', expr: true }); i++; continue; }
    if (ch === '{' && exprTail) { stack.push({ kind: 'c', expr: true }); i++; continue; }
    if (ch === '[') { stack.push({ kind: 'm', expr: exprTail }); exprTail = false; i++; continue; }
    if (ch === ']') {
      if (top && top.kind === 'm') { stack.pop(); exprTail = top.expr; }
      i++;
      continue;
    }
    exprTail = false;
    i++;
  }
  return statements;
}

// End index (exclusive of the trailing newline) of a statement starting at
// `start`: the first newline outside any brackets, strings or comments.
function scanStatementEnd(rawSource, start) {
  var len = rawSource.length;
  var dp = 0;
  var db = 0;
  var dbr = 0;
  var inQ = null;
  var k = start;
  while (k < len) {
    var ch = rawSource[k];
    if (inQ) {
      if (ch === '\\') { k += 2; continue; }
      if (ch === inQ) inQ = null;
    } else {
      if (ch === '/' && rawSource[k + 1] === '/') {
        var cnl = rawSource.indexOf('\n', k + 2);
        k = cnl === -1 ? len : cnl;
        continue;
      }
      if (ch === '"') inQ = ch;
      else if (ch === '(') dp++;
      else if (ch === ')') dp = Math.max(0, dp - 1);
      else if (ch === '[') db++;
      else if (ch === ']') db = Math.max(0, db - 1);
      else if (ch === '{') dbr++;
      else if (ch === '}') dbr = Math.max(0, dbr - 1);
      else if (ch === '\n' && dp === 0 && db === 0 && dbr === 0) break;
    }
    k++;
  }
  return k;
}

function finishPreamble(statements, snippetCode, mode) {
  if (mode !== 'block-typst' && mode !== 'inline-typst' && snippetCode) {
    var nonImportText = statements
      .filter(function(s) { return !/^#import\b/.test(s); })
      .join('\n') + '\n' + snippetCode;
    statements = statements.filter(function(s) {
      if (!/^#import\b/.test(s)) return true;
      var aliasM = s.match(/\bas\s+([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (aliasM && nonImportText.indexOf(aliasM[1]) !== -1) return true;
      var impM = s.match(/^#import\s+(?:"[^"]*"|'[^']*'|[a-zA-Z_][a-zA-Z0-9_.-]*)\s*:\s*([\s\S]+)$/);
      if (impM) {
        var spec = impM[1].trim();
        if (spec === '*' || spec.indexOf('*') !== -1) return true;
        var names = spec.replace(/[()]/g, '').split(',').map(function(x) { return x.trim(); }).filter(Boolean);
        for (var ni = 0; ni < names.length; ni++) {
          var segParts = names[ni].split(/\s+as\s+/);
          for (var pi = 0; pi < segParts.length; pi++) {
            var sym = segParts[pi].trim();
            if (sym && nonImportText.indexOf(sym) !== -1) return true;
          }
        }
        return false;
      }
      return true;
    });
  }

  return statements.join('\n');
}

/**
 * Extract top-level #let, #import, #set, and #show statements from Typst source
 * so inline/block snippet compilations inherit package imports and macros cleanly.
 */
// Every snippet on every render asks for the preamble of the same source, so
// the O(document) statement scan is memoized on the last source seen.
var _scanCacheSource = null;
var _scanCacheStatements = null;

export function extractPreambleLines(rawSource, snippetCode, mode) {
  if (_scanCacheSource !== rawSource) {
    _scanCacheStatements = scanPreambleStatements(rawSource);
    _scanCacheSource = rawSource;
  }
  var statements = _scanCacheStatements.filter(function(stmt) {
    return !/^#set\s+page\b/.test(stmt) || (mode === 'block-math' && /\bwidth\s*:\s*auto\b/.test(stmt));
  });
  return finishPreamble(statements, snippetCode, mode);
}

function scanPreambleStatements(rawSource) {
  var statements = [];
  var i = 0;
  var len = rawSource.length;
  while (i < len) {
    var nl = rawSource.indexOf('\n', i);
    var lineEnd = nl === -1 ? len : nl;
    var line = rawSource.slice(i, lineEnd);
    var trimmed = line.trim();
    if (/^#(?:let|import|set|show)(?=\s|\()/.test(trimmed)) {
      var dp = 0;
      var db = 0;
      var dbr = 0;
      var inQ = null;
      var k = i;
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
          if (ch === '"' || ch === "'") inQ = ch;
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
      statements.push(rawSource.slice(i, k).trim());
      i = k + 1;
    } else {
      i = lineEnd + 1;
    }
  }
  return statements;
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

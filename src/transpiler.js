import { EditorConfig, bareUrlEnd, isUrlSlashes } from './config.js';
import { TypstScopeEvaluator } from './scope.js';
import { isUnclosed, runsOn, statementEnd } from './typst-mode.js';

/*************************************************************************
 * 7. BALANCED AST SCANNER & BIDIRECTIONAL TRANSPILER
 *************************************************************************/
// Blocks that draw something but are edited as code.
var RENDERED_CODE_TYPES = new Set(['typst-wasm-block', 'table-block', 'codeblock', 'block-math']);
var CODE_NODE_TYPES = new Set(['directive', 'comment-line', 'code-group'].concat(Array.from(RENDERED_CODE_TYPES)));

// The function whose `#set` rule lacks a quote, a bracket or a comma, as it can
// while it is typed; null for one that is fine.
function brokenSetRule(code, match) {
  if (!match) {
    var open = /^#set\s+([a-zA-Z_][\w-]*)\s*\(/.exec(code);
    return open && isUnclosed(code) ? open[1] : null;
  }
  var args = match[2].replace(/"(?:\\.|[^"\\])*"/g, '0').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  for (var before = null; before !== args;) {
    before = args;
    args = args.replace(/\[[^\[\]]*\]/g, '0');
  }
  return /"|[\w%)]\s+[a-z][\w-]*\s*:/.test(args) ? match[1] : null;
}

var TypstBidirectionalTranspiler = {
  findBalancedClose: function(src, openIdx, openChar, closeChar, maxEnd) {
    var limit = maxEnd !== undefined ? maxEnd : src.length;
    var depth = 0;
    var inQuote = false;
    for (var i = openIdx; i < limit; i++) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') inQuote = false;
      } else {
        if (ch === '/' && src[i + 1] === '/') {
          if (isUrlSlashes(src, i)) { i++; continue; }
          var nl = src.indexOf('\n', i + 2);
          if (nl === -1 || nl >= limit) break;
          i = nl;
          continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
          var bc = src.indexOf('*/', i + 2);
          if (bc === -1 || bc + 2 > limit) break;
          i = bc + 1;
          continue;
        }
        if (ch === '"') {
          inQuote = true;
        } else if (ch === '$' && openChar !== '$') {
          var mClose = this.findMathClose(src, i + 1, limit);
          if (mClose !== -1 && mClose < limit) {
            i = mClose;
            continue;
          }
        } else if (ch === openChar) {
          depth++;
        } else if (ch === closeChar) {
          depth--;
          if (depth === 0) return i;
        }
      }
    }
    return -1;
  },

  // Whether the equation between two dollar signs is a display one: only with
  // space inside both of them. Any other is part of the text around it, also
  // when it has a line to itself.
  isDisplayMath: function(src, open, close) {
    return /\s/.test(src[open + 1]) && /\s/.test(src[close - 1]);
  },

  // Finds the closing '$' for a Typst math span starting after the opening '$'.
  // Handles escapes (\$), comments (//, /* */), strings ("..."), and embedded
  // #code(...) / #[...] / func(...)[...] content blocks containing nested $...$.
  findMathClose: function(src, innerStart, maxEnd) {
    var limit = maxEnd !== undefined ? maxEnd : src.length;
    var self = this;

    var scanContentBlock = function(openBrkIdx) {
      var depth = 0;
      var k = openBrkIdx;
      while (k < limit) {
        var ch = src[k];
        if (ch === '\\') {
          k += 2;
          continue;
        }
        if (ch === '/' && src[k + 1] === '/') {
          var nl = src.indexOf('\n', k + 2);
          if (nl === -1 || nl >= limit) return limit;
          k = nl + 1;
          continue;
        }
        if (ch === '/' && src[k + 1] === '*') {
          var bc = src.indexOf('*/', k + 2);
          if (bc === -1 || bc + 2 > limit) return limit;
          k = bc + 2;
          continue;
        }
        if (ch === '[') {
          depth++;
          k++;
          continue;
        }
        if (ch === ']') {
          depth--;
          if (depth === 0) return k;
          k++;
          continue;
        }
        if (ch === '$') {
          var nestedClose = self.findMathClose(src, k + 1, limit);
          if (nestedClose === -1) return -1;
          k = nestedClose + 1;
          continue;
        }
        k++;
      }
      return -1;
    };

    var i = innerStart;
    while (i < limit) {
      var ch = src[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        var nl = src.indexOf('\n', i + 2);
        if (nl === -1 || nl >= limit) break;
        i = nl + 1;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        var bc = src.indexOf('*/', i + 2);
        if (bc === -1 || bc + 2 > limit) break;
        i = bc + 2;
        continue;
      }
      if (ch === '"') {
        i++;
        while (i < limit) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '"') { i++; break; }
          i++;
        }
        continue;
      }
      if (ch === '$') {
        return i;
      }
      if (ch === '#') {
        if (src[i + 1] === '[') {
          var cbHash = scanContentBlock(i + 1);
          if (cbHash === -1) return -1;
          i = cbHash + 1;
          continue;
        }
        if (src[i + 1] === '{' || src[i + 1] === '(') {
          var openC = src[i + 1];
          var closeC = openC === '{' ? '}' : ')';
          var endCode = this.findBalancedClose(src, i + 1, openC, closeC, limit);
          if (endCode === -1) return -1;
          i = endCode + 1;
          continue;
        }
        var fnM = src.slice(i, limit).match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/);
        if (fnM) {
          var cur = i + fnM[0].length;
          if (cur < limit && src[cur] === '(') {
            var cp = this.findBalancedClose(src, cur, '(', ')', limit);
            if (cp === -1) return -1;
            cur = cp + 1;
          }
          var ws = cur;
          while (ws < limit && (src[ws] === ' ' || src[ws] === '\t')) ws++;
          if (ws < limit && src[ws] === '[') {
            var cbFn = scanContentBlock(ws);
            if (cbFn === -1) return -1;
            cur = cbFn + 1;
          }
          i = cur;
          continue;
        }
      }
      if (/[a-zA-Z_]/.test(ch)) {
        var idM = src.slice(i, limit).match(/^[a-zA-Z_][a-zA-Z0-9_-]*/);
        if (idM) {
          var afterId = i + idM[0].length;
          if (afterId < limit && src[afterId] === '(') {
            var idCp = this.findBalancedClose(src, afterId, '(', ')', limit);
            if (idCp !== -1) {
              var idWs = idCp + 1;
              while (idWs < limit && (src[idWs] === ' ' || src[idWs] === '\t')) idWs++;
              if (idWs < limit && src[idWs] === '[') {
                var idCb = scanContentBlock(idWs);
                if (idCb !== -1) {
                  i = idCb + 1;
                  continue;
                }
              }
            }
          }
        }
      }
      i++;
    }
    return -1;
  },

  scanCodeStatementEnd: function(src, startPos, rangeEnd) {
    var depthParen = 0, depthBracket = 0, depthBrace = 0;
    var inQuote = false;
    var i = startPos;

    while (i < rangeEnd) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === '"') inQuote = false;
        i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        var nl = src.indexOf('\n', i + 2);
        i = (nl === -1 || nl > rangeEnd) ? rangeEnd : nl;
        continue;
      }
      if (ch === '"') {
        inQuote = true;
      } else if (ch === '(') depthParen++;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      else if (ch === '[') depthBracket++;
      else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (ch === '{') depthBrace++;
      else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (ch === '\n' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        return i;
      }
      i++;
    }
    return rangeEnd;
  },

  scanBrokenBlockEnd: function(src, callStart, firstLineEnd, rangeEnd) {
    var lineStartOfCall = src.lastIndexOf('\n', Math.max(0, callStart - 1)) + 1;
    var baseIndent = callStart - lineStartOfCall;
    var pos = firstLineEnd < rangeEnd && src[firstLineEnd] === '\n' ? firstLineEnd + 1 : firstLineEnd;
    var lastIncludedEnd = firstLineEnd;

    while (pos < rangeEnd) {
      var nl = src.indexOf('\n', pos);
      var lEnd = (nl === -1 || nl > rangeEnd) ? rangeEnd : nl;
      var line = src.slice(pos, lEnd);
      var trim = line.trim();
      if (trim === '') break;
      var indent = line.match(/^(\s*)/)[1].length;
      if (indent <= baseIndent) {
        if (/^[)\]}]/.test(trim)) {
          lastIncludedEnd = lEnd;
          pos = lEnd < rangeEnd && src[lEnd] === '\n' ? lEnd + 1 : lEnd;
          continue;
        }
        break;
      }
      lastIncludedEnd = lEnd;
      pos = lEnd < rangeEnd && src[lEnd] === '\n' ? lEnd + 1 : lEnd;
    }
    return lastIncludedEnd;
  },

  matchFunctionCallAt: function(src, pos, rangeEnd, allowMultilineHeal) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var sub = src.slice(pos, limit);
    var m = sub.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*(?:\.[a-zA-Z_][a-zA-Z0-9_-]*)*)(?=\s*[\(\[])|^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
    if (!m) return null;

    var fnName = m[1] || m[2];
    var fullMatchLen = (m[1] ? m[1].length : m[2].length) + 1;
    var cur = pos + fullMatchLen;
    var argsStart = -1, argsEnd = -1, argsStr = '';
    var healedParen = false;

    if (cur < limit && src[cur] === '(') {
      argsStart = cur;
      var closeParen = this.findBalancedClose(src, cur, '(', ')', limit);
      if (allowMultilineHeal && closeParen !== -1 && runsOn(src, pos, closeParen + 1)) closeParen = -1;
      if (closeParen === -1) {
        var lineEnd = src.indexOf('\n', cur);
        if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;
        var brokenEnd = allowMultilineHeal ? this.scanBrokenBlockEnd(src, pos, lineEnd, limit) : lineEnd;
        argsEnd = brokenEnd;
        argsStr = src.slice(argsStart + 1, brokenEnd);
        cur = brokenEnd;
        healedParen = true;
      } else {
        argsEnd = closeParen + 1;
        argsStr = src.slice(argsStart + 1, closeParen);
        cur = argsEnd;
      }
    }

    var wsCursor = cur;
    while (wsCursor < limit && (src[wsCursor] === ' ' || src[wsCursor] === '\t')) wsCursor++;

    var bodyStart = -1, bodyEnd = -1, hasBody = false, healedBracket = false;
    if (!healedParen && wsCursor < limit && src[wsCursor] === '[') {
      var closeBracket = this.findBalancedClose(src, wsCursor, '[', ']', limit);
      hasBody = true;
      bodyStart = wsCursor + 1;
      if (closeBracket !== -1) {
        bodyEnd = closeBracket;
        cur = closeBracket + 1;
      } else {
        var bLineEnd = src.indexOf('\n', wsCursor);
        if (bLineEnd === -1 || bLineEnd > limit) bLineEnd = limit;
        var bBrokenEnd = allowMultilineHeal ? this.scanBrokenBlockEnd(src, pos, bLineEnd, limit) : limit;
        bodyEnd = bBrokenEnd;
        cur = bBrokenEnd;
        healedBracket = true;
      }
    }

    return {
      fnName: fnName,
      callStart: pos,
      argsStart: argsStart,
      argsEnd: argsEnd,
      headerEnd: hasBody ? bodyStart : cur,
      argsStr: argsStr,
      hasArgs: argsStart !== -1,
      hasBody: hasBody,
      bodyStart: bodyStart,
      bodyEnd: bodyEnd,
      callEnd: cur,
      healed: healedParen || healedBracket
    };
  },
  matchIncludeAt: function(src, pos, rangeEnd) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var head = src.slice(pos, limit).match(/^#include(?=\s|\()/);
    if (!head) return null;

    var cur = pos + head[0].length;
    while (cur < limit && (src[cur] === ' ' || src[cur] === '\t')) cur++;
    var wrapped = cur < limit && src[cur] === '(';
    if (wrapped) {
      cur++;
      while (cur < limit && (src[cur] === ' ' || src[cur] === '\t')) cur++;
    }

    var path = '';
    var quote = src[cur];
    if (quote === '"' || quote === "'") {
      cur++;
      var closed = false;
      while (cur < limit) {
        var ch = src[cur];
        if (ch === '\\' && cur + 1 < limit) {
          path += src[cur + 1];
          cur += 2;
        } else if (ch === quote) {
          cur++;
          closed = true;
          break;
        } else {
          path += ch;
          cur++;
        }
      }
      if (!closed) return null;
    } else {
      var token = src.slice(cur, limit).match(/^[^\s;()]+/);
      if (!token) return null;
      path = token[0];
      cur += token[0].length;
    }

    if (wrapped) {
      while (cur < limit && (src[cur] === ' ' || src[cur] === '\t')) cur++;
      if (src[cur] !== ')') return null;
      cur++;
    }
    if (!path) return null;
    return { path: path, callStart: pos, callEnd: cur };
  },

  // A complete `#if` match is NOT "done" while the user is still typing it: if the only text
  // trailing the statement on its line is whitespace, a partial/dangling `else` prefix, or an
  // unclosed else body — and a cursor sits within the statement's line — keep the whole span
  // as one INCOMPLETE token so the editor shows source instead of a (possibly empty) render.
  ifStillTyping: function(src, pos, stmtEnd, limit, activeCursorOffsets) {
    if (!activeCursorOffsets || !activeCursorOffsets.length) return null;
    var nlAfter = src.indexOf('\n', stmtEnd);
    var restLineEnd = (nlAfter === -1 || nlAfter > limit) ? limit : nlAfter;
    var rest = src.slice(stmtEnd, restLineEnd);
    var isElseTail =
      /^\s*(e(l(s(e)?)?)?)?\s*$/.test(rest) ||
      /^\s*else(?=\s|$|\[|\{)[\s\S]*$/.test(rest);
    if (!isElseTail) return null;
    for (var ci = 0; ci < activeCursorOffsets.length; ci++) {
      if (activeCursorOffsets[ci] > pos && activeCursorOffsets[ci] <= restLineEnd) {
        return { callEnd: restLineEnd };
      }
    }
    return null;
  },
  matchControlFlowAt: function(src, pos, rangeEnd, allowIncompleteLine, activeCursorOffsets) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    if (src[pos] !== '#') return null;

    var lineEnd = src.indexOf('\n', pos);
    if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;

    // 1. #{ ... } or #( ... )
    if (src[pos + 1] === '{' || src[pos + 1] === '(') {
      var openCh = src[pos + 1];
      var closeCh = openCh === '{' ? '}' : ')';
      var endIdx = this.findBalancedClose(src, pos + 1, openCh, closeCh, limit);
      if (endIdx === -1) {
        if (!allowIncompleteLine) return null;
        return {
          fnName: openCh === '{' ? 'code' : 'expr',
          callStart: pos,
          callEnd: lineEnd,
          healed: true,
          incomplete: true
        };
      }
      return {
        fnName: openCh === '{' ? 'code' : 'expr',
        callStart: pos,
        callEnd: endIdx + 1,
        healed: false,
        incomplete: false
      };
    }

    // 2. #if / #for / #while
    var kwMatch = src.slice(pos, limit).match(/^#(if|for|while)(?=\s|$)/);
    if (!kwMatch) return null;
    var kw = kwMatch[1];

    var scanHeaderToBody = function(startAt) {
      var dp = 0, db = 0, q = null;
      var k = startAt;
      while (k < limit) {
        var c = src[k];
        if (q) {
          if (c === '\\') { k += 2; continue; }
          if (c === q) q = null;
        } else if (c === '/' && src[k + 1] === '/') {
          var nl = src.indexOf('\n', k + 2);
          if (nl === -1 || nl >= limit) return -1;
          k = nl;
        } else if (c === '"' || c === "'") {
          q = c;
        } else if (c === '(') {
          dp++;
        } else if (c === ')') {
          dp = Math.max(0, dp - 1);
        } else if (dp === 0 && db === 0 && (c === '[' || c === '{')) {
          return k;
        } else if (c === '[') {
          db++;
        } else if (c === ']') {
          db = Math.max(0, db - 1);
        } else if (c === '\n' && dp === 0 && db === 0) {
          return -1;
        }
        k++;
      }
      return -1;
    };

    var cur = pos + kwMatch[0].length;
    var anyIncomplete = false;

    while (cur < limit) {
      var bodyOpen = scanHeaderToBody(cur);
      if (bodyOpen === -1) {
        if (cur === pos + kwMatch[0].length && allowIncompleteLine) {
          return {
            fnName: kw,
            callStart: pos,
            callEnd: lineEnd,
            healed: true,
            incomplete: true
          };
        }
        return null;
      }
      var openB = src[bodyOpen];
      var closeB = openB === '[' ? ']' : '}';
      var bodyClose = this.findBalancedClose(src, bodyOpen, openB, closeB, limit);
      if (bodyClose === -1) {
        if (!allowIncompleteLine) return null;
        return {
          fnName: kw,
          callStart: pos,
          callEnd: lineEnd,
          healed: true,
          incomplete: true
        };
      }
      cur = bodyClose + 1;

      if (kw !== 'if') break;

      var look = cur;
      while (look < limit && (src[look] === ' ' || src[look] === '\t' || src[look] === '\n')) {
        if (src[look] === '\n') {
          var nextNl = src.indexOf('\n', look + 1);
          var nextRest = src.slice(look + 1, nextNl === -1 ? limit : nextNl).trimStart();
          if (!/^else\b/.test(nextRest)) {
            look = cur;
            break;
          }
        }
        look++;
      }

      if (src.slice(look, limit).match(/^else(?=\s|$|\[|\{)/)) {
        cur = look + 4;
        while (cur < limit && (src[cur] === ' ' || src[cur] === '\t')) cur++;
        if (src.slice(cur, limit).match(/^if(?=\s|$)/)) {
          cur += 2;
          continue;
        }
        if (cur < limit && (src[cur] === '[' || src[cur] === '{')) {
          var eOpen = src[cur];
          var eClose = eOpen === '[' ? ']' : '}';
          var eEnd = this.findBalancedClose(src, cur, eOpen, eClose, limit);
          if (eEnd === -1) {
            if (!allowIncompleteLine) {
              var typingState = kw === 'if' ? this.ifStillTyping(src, pos, bodyClose + 1, limit, activeCursorOffsets) : null;
              if (typingState) {
                return { fnName: kw, callStart: pos, callEnd: typingState.callEnd, healed: true, incomplete: true };
              }
              return { fnName: kw, callStart: pos, callEnd: bodyClose + 1, healed: false, incomplete: false };
            }
            return { fnName: kw, callStart: pos, callEnd: lineEnd, healed: true, incomplete: true };
          }
          cur = eEnd + 1;
        } else if (allowIncompleteLine) {
          return { fnName: kw, callStart: pos, callEnd: lineEnd, healed: true, incomplete: true };
        }
      }
      break;
    }

    if (kw === 'if') {
      var stillTyping = this.ifStillTyping(src, pos, cur, limit, activeCursorOffsets);
      if (stillTyping) {
        return {
          fnName: kw,
          callStart: pos,
          callEnd: stillTyping.callEnd,
          healed: true,
          incomplete: true
        };
      }
    }

    return {
      fnName: kw,
      callStart: pos,
      callEnd: cur,
      healed: anyIncomplete,
      incomplete: anyIncomplete
    };
  },

  matchInlineCodeChainAt: function(src, pos, rangeEnd) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var head = src.slice(pos, limit).match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
    if (!head) return null;

    var cur = pos + head[0].length;
    var hasChain = false;

    while (cur < limit) {
      if (src[cur] === '(') {
        var cp = this.findBalancedClose(src, cur, '(', ')', limit);
        if (cp === -1) break;
        cur = cp + 1;
        hasChain = true;
      } else if (src[cur] === '[') {
        var cb = this.findBalancedClose(src, cur, '[', ']', limit);
        if (cb === -1) break;
        cur = cb + 1;
        hasChain = true;
      } else if (src[cur] === '.' && cur + 1 < limit && /[a-zA-Z_]/.test(src[cur + 1])) {
        var fm = src.slice(cur + 1, limit).match(/^[a-zA-Z_][a-zA-Z0-9_-]*/);
        if (!fm) break;
        cur += 1 + fm[0].length;
        hasChain = true;
      } else {
        break;
      }
    }

    var codeEnd = cur;
    var consumedEnd = cur;
    if (consumedEnd < limit && src[consumedEnd] === ';') {
      consumedEnd++;
    }

    return {
      ident: head[1],
      hasChain: hasChain,
      codeStart: pos,
      codeEnd: codeEnd,
      end: consumedEnd
    };
  },


  // openCode is the { start, end } of the code being edited, if any. Blank and
  // half-typed lines in it stay code for as long as the caret is in there.
  compile: function(rawSource, activeCursorOffsets, openCode) {
    var t0 = performance.now();
    var scope = TypstScopeEvaluator.createScope();
    var heals = [];
    var intermediateParts = [];
    var outline = [];

    var rawNodes = this.parseBlockRange(rawSource, 0, rawSource.length, scope, heals, intermediateParts, outline, activeCursorOffsets || [], openCode);
    var astNodes = this.groupConsecutiveCodeNodes(rawNodes, openCode);
    if (openCode) {
      astNodes = this.absorbOpenCode(rawSource, astNodes, openCode);
      var stillInCode = astNodes.some(function(n) {
        var from = n.leadStart !== undefined ? n.leadStart : n.callStart;
        return CODE_NODE_TYPES.has(n.type) && from >= openCode.start && (activeCursorOffsets || []).some(function(off) {
          return off >= from && off <= (n.tailEnd || n.end);
        });
      });
      // Something other than code was typed, or the caret left.
      if (!stillInCode) return this.compile(rawSource, activeCursorOffsets);
    }
    var elapsedMs = +(performance.now() - t0).toFixed(2);

    return {
      astNodes: astNodes,
      scope: scope,
      heals: heals,
      outline: outline,
      intermediateTypst: intermediateParts.join('\n'),
      elapsedMs: elapsedMs
    };
  },

  // Whether the line at pos continues the code being edited: it is blank, or
  // the caret is on what may become a comment or a statement (`/`, `#le`).
  // Lines above the code are part of it too, as long as there is some below.
  continuesOpenCode: function(src, nodes, openCode, pos, line, activeCursorOffsets) {
    var prev = nodes[nodes.length - 1];
    if (!openCode || pos > openCode.end) return false;
    var isBelow = prev && CODE_NODE_TYPES.has(prev.type) && prev.callStart >= openCode.start;
    var isAbove = !isBelow && pos + line.length >= openCode.start && !src.slice(openCode.start, pos).trim() && src.slice(pos + line.length, openCode.end).trim();
    if (!isBelow && !isAbove) return false;
    if (line.trim() === '') return true;
    return /^\s*(?:\/|#[\w-]*)$/.test(line) && activeCursorOffsets.some(function(off) {
      return off >= pos && off <= pos + line.length;
    });
  },

  // Rendered blocks (figures, raw text, math) keep what follows them in the
  // code being edited as a tail, which is not part of what they draw.
  // What was typed above them is kept as a lead in the same way.
  absorbOpenCode: function(src, nodes, openCode) {
    var out = [];
    var hasRendered = /^(?:wb|cb|bm):/.test(openCode.key || '');
    var isCodeStatement = function(n) { return n.type === 'directive' || n.type === 'comment-line' || n.type === 'code-group'; };
    nodes.forEach(function(n) {
      var prev = out[out.length - 1];
      var isStatement = isCodeStatement(n);
      if (hasRendered && RENDERED_CODE_TYPES.has(n.type) && n.callStart <= openCode.end) {
        while (prev && isCodeStatement(prev) && prev.callStart >= openCode.start) {
          n.leadStart = prev.callStart;
          out.pop();
          prev = out[out.length - 1];
        }
      }
      if (isStatement && n.end <= openCode.end && prev && RENDERED_CODE_TYPES.has(prev.type) && prev.callStart >= openCode.start) {
        prev.tailEnd = n.end;
        return;
      }
      out.push(n);
    });
    // Spaces typed in front of the first line.
    var first = out.find(function(n) { return CODE_NODE_TYPES.has(n.type) && n.callStart > openCode.start && n.callStart <= openCode.end; });
    if (first && first.leadStart === undefined && first.start <= openCode.start && /^[ \t]+$/.test(src.slice(openCode.start, first.callStart))) {
      if (RENDERED_CODE_TYPES.has(first.type)) first.leadStart = openCode.start;
      else first.callStart = openCode.start;
    }
    out.forEach(function(n) {
      if (!RENDERED_CODE_TYPES.has(n.type) || n.callStart < openCode.start) return;
      var end = n.tailEnd || n.end;
      while (end < openCode.end && (src[end] === ' ' || src[end] === '\t')) end++;
      if (end > n.end) n.tailEnd = end;
    });
    return out;
  },

  // Merges consecutive directive/comment lines, and the blank lines between them.
  // Those of open code that draws something stay apart from what is above it.
  groupConsecutiveCodeNodes: function(nodes, openCode) {
    var startsOpen = function(n) {
      return Boolean(n && openCode && /^(?:wb|cb|bm):/.test(openCode.key || '') && n.callStart === openCode.start);
    };
    var out = [];
    var i = 0;
    while (i < nodes.length) {
      var n = nodes[i];
      if (n.type === 'directive' || n.type === 'comment-line') {
        var groupItems = [n];
        var j = i + 1;
        while (j < nodes.length) {
          var cand = nodes[j];
          if (startsOpen(cand)) break;
          if (cand.type === 'directive' || cand.type === 'comment-line') {
            groupItems.push(cand);
            j++;
          } else if (cand.type === 'empty-line') {
            // Blank lines (any number of them) between code statements stay
            // inside one code group instead of splitting it into several.
            var runEnd = j;
            while (runEnd < nodes.length && nodes[runEnd].type === 'empty-line') runEnd++;
            var nextIsCode = runEnd < nodes.length && (nodes[runEnd].type === 'directive' || nodes[runEnd].type === 'comment-line');
            if (!nextIsCode || startsOpen(nodes[runEnd])) break;
            for (var rj = j; rj < runEnd; rj++) {
              groupItems.push({
                type: 'directive',
                start: nodes[rj].start,
                callStart: nodes[rj].start,
                end: nodes[rj].start,
                raw: ''
              });
            }
            j = runEnd;
          } else {
            break;
          }
        }
        if (groupItems.length > 1) {
          out.push({
            type: 'code-group',
            start: groupItems[0].start,
            callStart: groupItems[0].callStart,
            end: groupItems[groupItems.length - 1].end,
            items: groupItems
          });
          i = j;
          continue;
        }
      }
      out.push(n);
      i++;
    }
    return out;
  },

  parseBlockRange: function(src, rangeStart, rangeEnd, scope, heals, intermediateParts, outline, activeCursorOffsets, openCode) {
    var nodes = [];
    var pos = rangeStart;

    while (pos < rangeEnd) {
      if (openCode) {
        var openNl = src.indexOf('\n', pos);
        var openLineEnd = (openNl === -1 || openNl > rangeEnd) ? rangeEnd : openNl;
        var openLine = src.slice(pos, openLineEnd);
        if (this.continuesOpenCode(src, nodes, openCode, pos, openLine, activeCursorOffsets)) {
          nodes.push({ type: 'directive', start: pos, callStart: Math.max(pos, Math.min(openCode.start, openLineEnd)), end: openLineEnd, raw: openLine });
          if (intermediateParts) intermediateParts.push(openLine);
          pos = openLineEnd + 1;
          continue;
        }
      }
      var nextNl = src.indexOf('\n', pos);
      var lineEnd = (nextNl === -1 || nextNl > rangeEnd) ? rangeEnd : nextNl;
      var lineRaw = src.slice(pos, lineEnd);
      // Spaces do not keep a blank line from ending a paragraph.
      if (lineEnd < rangeEnd && lineRaw.trim() === '') {
        nodes.push({ type: 'empty-line', start: pos, end: lineEnd + 1 });
        if (intermediateParts) intermediateParts.push('');
        pos = lineEnd + 1;
        continue;
      }
      var trimmedLead = lineRaw.match(/^(\s*)/)[1].length;
      var contentPos = pos + trimmedLead;
      var trimmedLine = lineRaw.slice(trimmedLead);

      // 1. Line Comment // ... or Block Comment /* ... */
      if (trimmedLine.startsWith('//')) {
        nodes.push({
          type: 'comment-line',
          start: pos,
          callStart: contentPos,
          end: lineEnd,
          raw: lineRaw
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      if (trimmedLine.startsWith('/*')) {
        var closeComm = src.indexOf('*/', contentPos + 2);
        var commEnd = (closeComm !== -1 && closeComm + 2 <= rangeEnd) ? closeComm + 2 : rangeEnd;
        nodes.push({
          type: 'comment-line',
          start: pos,
          callStart: contentPos,
          end: commEnd,
          raw: src.slice(pos, commEnd)
        });
        pos = commEnd < rangeEnd && src[commEnd] === '\n' ? commEnd + 1 : commEnd;
        continue;
      }

      // 2. Fenced Code Block ```
      if (trimmedLine.startsWith('```')) {
        var closeFenceIdx = src.indexOf('```', contentPos + 3);
        var blockEnd = rangeEnd;
        var isHealed = false;
        if (closeFenceIdx !== -1 && closeFenceIdx < rangeEnd) {
          var afterFenceNl = src.indexOf('\n', closeFenceIdx + 3);
          blockEnd = (afterFenceNl === -1 || afterFenceNl > rangeEnd) ? rangeEnd : afterFenceNl;
        } else {
          isHealed = true;
          heals.push({ type: 'unclosed-codeblock', at: contentPos, fix: 'Appended closing ```' });
        }
        nodes.push({
          type: 'codeblock',
          start: pos,
          callStart: contentPos,
          end: blockEnd,
          raw: src.slice(pos, blockEnd),
          healed: isHealed
        });
        if (intermediateParts) intermediateParts.push(src.slice(pos, blockEnd) + (isHealed ? '\n```' : ''));
        pos = blockEnd < rangeEnd && src[blockEnd] === '\n' ? blockEnd + 1 : blockEnd;
        continue;
      }

      // 3. Standalone Display Math Block ($ ... $ on its own line or multi-line $ ... $)
      if (trimmedLine.startsWith('$')) {
        var closeDollarIdx = this.findMathClose(src, contentPos + 1, rangeEnd);
        if (closeDollarIdx !== -1 && closeDollarIdx < rangeEnd && this.isDisplayMath(src, contentPos, closeDollarIdx)) {
          var afterCloseNl = src.indexOf('\n', closeDollarIdx + 1);
          var closeLineEnd = (afterCloseNl === -1 || afterCloseNl > rangeEnd) ? rangeEnd : afterCloseNl;
          var trailingAfterClose = src.slice(closeDollarIdx + 1, closeLineEnd).trim();
          var trailingIsLabel = /^<[a-zA-Z_][a-zA-Z0-9_.:-]*>(?:\s*\/\/.*)?$/.test(trailingAfterClose);
          if (trailingAfterClose === '' || trailingIsLabel) {
            var mathOpen = contentPos;
            var mathClosePos = closeDollarIdx + 1;
            var blockMathEnd = trailingIsLabel ? mathClosePos : closeLineEnd;
            var mSrc = src.slice(mathOpen + 1, mathClosePos - 1);
            if (outline) {
              outline.push({ kind: 'equation', level: 2, title: mSrc.trim().replace(/\s+/g, ' ').slice(0, 42) || 'Equation', offset: mathOpen });
            }
            nodes.push({
              type: 'block-math',
              start: pos,
              callStart: mathOpen,
              innerStart: mathOpen + 1,
              innerEnd: mathClosePos - 1,
              end: blockMathEnd,
              mathSrc: mSrc
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, blockMathEnd));
            pos = blockMathEnd < rangeEnd && src[blockMathEnd] === '\n' ? blockMathEnd + 1 : blockMathEnd;
            continue;
          }
        }
      }

      // 4. Statements & Functions starting with '#'
      if (trimmedLine.startsWith('#')) {
        var includeCall = this.matchIncludeAt(src, contentPos, rangeEnd);
        if (includeCall) {
          nodes.push({
            type: 'typst-wasm-block',
            fnName: 'include',
            includePath: includeCall.path,
            start: pos,
            callStart: contentPos,
            headerEnd: includeCall.callEnd,
            end: lineEnd,
            raw: src.slice(contentPos, lineEnd)
          });
          if (intermediateParts) intermediateParts.push(src.slice(pos, lineEnd));
          pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
          continue;
        }
        if (/^#(?:let|show|set|import|include)(?=\s|\()/.test(trimmedLine)) {
          var stmtEnd = statementEnd(src, contentPos, this.scanCodeStatementEnd(src, contentPos, rangeEnd), rangeEnd);
          var stmtRaw = src.slice(pos, stmtEnd);
          var stmtTrim = src.slice(contentPos, stmtEnd);

          var setMatch = stmtTrim.match(/^#set\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([\s\S]*)\)$/);
          var letFnMatch = stmtTrim.match(/^#let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([^)]*)\)\s*=\s*([\s\S]+)$/);
          var evalVal = null;
          var varName = null;
          var brokenSet = brokenSetRule(stmtTrim, setMatch);
          if (brokenSet) scope.brokenSets.push(brokenSet);
          if (setMatch) {
            var setTarget = setMatch[1];
            var setOpenParen = stmtTrim.indexOf('(');
            var setArgsParsed = TypstScopeEvaluator.parseArgsAndCells(setMatch[2], contentPos + setOpenParen + 1, scope);
            TypstScopeEvaluator.applySetRule(setTarget, setArgsParsed, scope);
          } else if (letFnMatch) {
            varName = letFnMatch[1];
            var paramList = letFnMatch[2].split(',').map(function(p) { return p.trim(); }).filter(Boolean);
            scope.fns[varName] = { params: paramList, body: letFnMatch[3].trim() };
          } else {
            var letVarMatch = stmtTrim.match(/^#let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*([\s\S]+)$/);
            if (letVarMatch) {
              varName = letVarMatch[1];
              evalVal = TypstScopeEvaluator.evalExpr(letVarMatch[2].trim(), scope);
              scope.vars[varName] = evalVal;
            }
          }

          nodes.push({
            type: 'directive',
            varName: varName,
            evalValue: evalVal,
            start: pos,
            callStart: contentPos,
            end: stmtEnd,
            raw: stmtRaw
          });
          if (intermediateParts) intermediateParts.push(stmtRaw);
          pos = stmtEnd < rangeEnd && src[stmtEnd] === '\n' ? stmtEnd + 1 : stmtEnd;
          continue;
        }
        var ctrlFlow = this.matchControlFlowAt(src, contentPos, rangeEnd, false, activeCursorOffsets);
        if (ctrlFlow) {
          var afterCtrlNl = src.indexOf('\n', ctrlFlow.callEnd);
          var ctrlLineEnd = (afterCtrlNl === -1 || afterCtrlNl > rangeEnd) ? rangeEnd : afterCtrlNl;
          var trailingCtrl = src.slice(ctrlFlow.callEnd, ctrlLineEnd).trim();
          if (trailingCtrl === '' || trailingCtrl.startsWith('//')) {
            nodes.push({
              type: 'typst-wasm-block',
              fnName: ctrlFlow.fnName,
              incomplete: Boolean(ctrlFlow.incomplete),
              start: pos,
              callStart: ctrlFlow.callStart,
              headerEnd: ctrlFlow.callStart + 1 + ctrlFlow.fnName.length,
              end: ctrlFlow.callEnd,
              raw: src.slice(ctrlFlow.callStart, ctrlFlow.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, ctrlFlow.callEnd));
            var afterCf = ctrlFlow.callEnd;
            while (afterCf < rangeEnd && (src[afterCf] === ' ' || src[afterCf] === '\t')) afterCf++;
            pos = (afterCf < rangeEnd && src[afterCf] === '\n') ? afterCf + 1 : afterCf;
            continue;
          }
        }


        var fnCall = this.matchFunctionCallAt(src, contentPos, rangeEnd, true);
        if (fnCall) {
          var fn = fnCall.fnName;
          var parsedArgs = TypstScopeEvaluator.parseArgsAndCells(fnCall.argsStr, fnCall.argsStart + 1, scope);

          if (fnCall.healed) {
            heals.push({ type: 'unclosed-call', at: fnCall.callStart, fix: 'Check for a missing closing bracket or parenthesis' });
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              incomplete: true,
              healed: true,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.headerEnd,
              end: fnCall.callEnd,
              raw: src.slice(fnCall.callStart, fnCall.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterHealedFn = fnCall.callEnd;
            while (afterHealedFn < rangeEnd && (src[afterHealedFn] === ' ' || src[afterHealedFn] === '\t')) afterHealedFn++;
            pos = (afterHealedFn < rangeEnd && src[afterHealedFn] === '\n') ? afterHealedFn + 1 : afterHealedFn;
            continue;
          }

          // Spacing calls draw nothing on their own, so they belong to the
          // surrounding code group instead of getting a code box of their own.
          if ((fn === 'v' || fn === 'colbreak' || fn === 'parbreak') && !fnCall.hasBody) {
            var spaceNl = src.indexOf('\n', fnCall.callEnd);
            var spaceEnd = (spaceNl === -1 || spaceNl > rangeEnd) ? rangeEnd : spaceNl;
            if (/^\s*(\/\/.*)?$/.test(src.slice(fnCall.callEnd, spaceEnd))) {
              nodes.push({ type: 'directive', start: pos, callStart: contentPos, end: spaceEnd, raw: src.slice(pos, spaceEnd) });
              if (intermediateParts) intermediateParts.push(src.slice(pos, spaceEnd));
              pos = spaceEnd < rangeEnd && src[spaceEnd] === '\n' ? spaceEnd + 1 : spaceEnd;
              continue;
            }
          }

          // Render procedural / library / layout / diagram / pseudocode blocks directly with real Typst WASM!
          var isRealTypstBlockFn = (
            fn === 'layout' ||
            fn === 'context' ||
            fn === 'diagram' ||
            fn === 'canvas' ||
            fn === 'pseudocode-list' ||
            fn === 'pseudocode' ||
            fn === 'grid' ||
            fn === 'columns' ||
            (fnCall.hasArgs && fnCall.argsStr.indexOf('=>') !== -1)
          );
          if (isRealTypstBlockFn) {
            if (outline) {
              outline.push({
                kind: 'figure',
                level: 2,
                title: '#' + fn + ' block',
                offset: fnCall.callStart
              });
            }
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.hasBody ? (fnCall.bodyStart - 1) : fnCall.callEnd,
              end: fnCall.callEnd,
              raw: src.slice(fnCall.callStart, fnCall.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterWasmBlk = fnCall.callEnd;
            while (afterWasmBlk < rangeEnd && (src[afterWasmBlk] === ' ' || src[afterWasmBlk] === '\t')) afterWasmBlk++;
            pos = (afterWasmBlk < rangeEnd && src[afterWasmBlk] === '\n') ? afterWasmBlk + 1 : afterWasmBlk;
            continue;
          }
          if (fn === 'pagebreak') {
            nodes.push({
              type: 'pagebreak',
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push('#pagebreak()');
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }

          if (fn === 'image' && fnCall.hasArgs && outline) {
            outline.push({ kind: 'image', level: 2, title: (parsedArgs._pos[0] && parsedArgs._pos[0].value) || 'image', offset: fnCall.callStart });
          }

          if (fn === 'table' && fnCall.hasArgs) {
            var colCount = 2;
            if (parsedArgs.columns) {
              var nCols = parseInt(parsedArgs.columns.value, 10);
              if (!isNaN(nCols) && nCols > 0) colCount = nCols;
              else if (parsedArgs.columns_raw && parsedArgs.columns_raw.startsWith('(')) {
                colCount = parsedArgs.columns_raw.split(',').length;
              }
            }
            var cells = parsedArgs._cells.map(function(c) {
              return {
                openBracket: c.openBracket,
                bodyStart: c.bodyStart,
                bodyEnd: c.bodyEnd,
                closeBracket: c.closeBracket,
                inlines: TypstBidirectionalTranspiler.parseInlines(src, c.bodyStart, c.bodyEnd, scope, heals, activeCursorOffsets)
              };
            });
            if (outline) {
              outline.push({ kind: 'table', level: 2, title: 'Table (' + colCount + ' cols)', offset: fnCall.callStart });
            }
            nodes.push({
              type: 'table-block',
              columns: colCount,
              parsedArgs: parsedArgs,
              cells: cells,
              argsStart: fnCall.argsStart + 1,
              argsEnd: fnCall.argsEnd - 1,
              argsRaw: fnCall.argsStr,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: cells.length ? cells[0].openBracket : fnCall.callEnd,
              end: fnCall.callEnd
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterTbl = fnCall.callEnd;
            while (afterTbl < rangeEnd && (src[afterTbl] === ' ' || src[afterTbl] === '\t')) afterTbl++;
            pos = (afterTbl < rangeEnd && src[afterTbl] === '\n') ? afterTbl + 1 : afterTbl;
            continue;
          }

          // Route complex Typst blocks (including #align, #block, #rect, #quote, #pad) to
          // real WASM preview + inline CodeMirror code editing instead of CSS emulation.
          var isComplexBlockFn = (
            fn === 'align' || fn === 'block' || fn === 'rect' || fn === 'quote' ||
            fn === 'pad' || fn === 'showybox' || fn === 'figure' || fn === 'grid' ||
            fn === 'columns' || fn === 'layout' || fn === 'context' || fn === 'diagram' ||
            fn === 'canvas' || fn === 'pseudocode' || fn === 'pseudocode-list'
          );
          var isInlineOnlyFn = /^(?:text|underline|h|box|strike|highlight|super|sub|smallcaps|strong|emph|overline|link|footnote|comment)$/.test(fn);
          var afterFnInlineCheck = fnCall.callEnd;
          var fnRestOnLine = src.slice(afterFnInlineCheck, lineEnd).trim();
          var fnRestIsLabelOrComment = fnRestOnLine === '' || fnRestOnLine.startsWith('//') || /^<[a-zA-Z_][a-zA-Z0-9_.:-]*>(?:\s*\/\/.*)?$/.test(fnRestOnLine);
          var fnCallIsMultiline = src.slice(fnCall.callStart, fnCall.callEnd).indexOf('\n') !== -1;
          if (!fnRestIsLabelOrComment && !fnCallIsMultiline) {
            // Fall through to paragraph inline parser when inline markup follows on the same line
          } else if ((!isInlineOnlyFn || (fnCallIsMultiline && fnRestIsLabelOrComment)) && (fnCall.hasBody || fnCall.hasArgs || isComplexBlockFn)) {
            // Inline-only functions (#text, #box, …) whose call spans several lines
            // cannot be split into paragraph lines without orphaning their closing
            // bracket, so they render as one real-Typst block like #align does.
            if (fn === 'figure' && outline) {
              outline.push({ kind: 'figure', level: 2, title: 'Figure (' + (fnCall.argsStr || 'block') + ')', offset: fnCall.callStart });
            } else if (fn === 'quote' && outline) {
              outline.push({ kind: 'figure', level: 2, title: '#quote block', offset: fnCall.callStart });
            }
            var afterFnCall = fnCall.callEnd;
            while (afterFnCall < rangeEnd && (src[afterFnCall] === ' ' || src[afterFnCall] === '\t')) afterFnCall++;
            var blockEnd = (!fnCall.hasBody && fnRestOnLine === '') ? afterFnCall : fnCall.callEnd;
            var hasPositionalBody = parsedArgs._pos.length >= 2 || parsedArgs._cells.length > 0 || /^[^,()]+,\s*[^\s)]/.test(fnCall.argsStr);
            var awaitingBody = !fnCall.hasBody && !hasPositionalBody && (!fnCall.hasArgs || fn === 'align' || fn === 'pad');
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              incomplete: awaitingBody ? true : undefined,
              awaitingBody: awaitingBody ? true : undefined,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.hasBody ? (fnCall.bodyStart - 1) : blockEnd,
              end: blockEnd,
              raw: src.slice(fnCall.callStart, blockEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, blockEnd));
            pos = (afterFnCall < rangeEnd && src[afterFnCall] === '\n') ? afterFnCall + 1 : afterFnCall;
            continue;
          }
        }

        var restAfterHash = src.slice(contentPos, lineEnd);
        var ctrlInlineFollow = /^#(\{|\(|if\b|for\b|while\b)/.test(restAfterHash);
        if (!ctrlInlineFollow && !/^#(text|underline|h|box|strike|highlight|super|sub|smallcaps|strong|emph|overline|link|footnote|comment)\b/.test(trimmedLine) && (!fnCall || (!fnCall.hasBody && !scope.vars[fnCall.fnName] && !scope.fns[fnCall.fnName]))) {
          var exprEnd = this.scanCodeStatementEnd(src, contentPos, rangeEnd);
          // Settings for a single figure: shown and edited like the figure.
          var aroundFigure = /^#\[\s*(?:#(?:set|show)\b[^\n]*\n\s*)*#figure\(/.test(src.slice(contentPos, exprEnd));
          nodes.push({
            type: aroundFigure ? 'typst-wasm-block' : 'directive',
            fnName: aroundFigure ? 'figure' : undefined,
            start: pos,
            callStart: contentPos,
            headerEnd: exprEnd,
            end: exprEnd,
            raw: src.slice(pos, exprEnd)
          });
          if (intermediateParts) intermediateParts.push(src.slice(pos, exprEnd));
          pos = exprEnd < rangeEnd && src[exprEnd] === '\n' ? exprEnd + 1 : exprEnd;
          continue;
        }
      }

      // 5. Headings (= .. ======)
      var headingMatch = lineRaw.match(/^(\s*)(={1,6})(\s+)(.*)$/);
      if (headingMatch) {
        var leadLen = headingMatch[1].length;
        var eqLen = headingMatch[2].length;
        var spLen = headingMatch[3].length;
        var markerStart = pos + leadLen;
        var markerEnd = markerStart + eqLen + spLen;
        var hTitle = headingMatch[4].trim();
        if (outline) {
          outline.push({ kind: 'heading', level: eqLen, title: hTitle.replace(/\\([^\sA-Za-z0-9])/g, '$1') || ('Heading ' + eqLen), offset: markerEnd });
        }
        nodes.push({
          type: 'heading',
          level: eqLen,
          start: pos,
          markerStart: markerStart,
          markerEnd: markerEnd,
          end: lineEnd,
          inlines: this.parseInlines(src, markerEnd, lineEnd, scope, heals, activeCursorOffsets)
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      // 6. Bullet List Item (- item) or Numbered List Item (+ item) with indentation depth
      var listMatch = lineRaw.match(/^(\s*)([-+])(\s+)(.*)$/);
      if (listMatch) {
        var lLead = listMatch[1].length;
        var sym = listMatch[2];
        var lSp = listMatch[3].length;
        var mStart = pos + lLead;
        var mEnd = mStart + 1 + lSp;
        nodes.push({
          type: 'list-item',
          listKind: sym === '-' ? 'bullet' : 'enum',
          indentSpaces: lLead,
          start: pos,
          markerStart: mStart,
          markerEnd: mEnd,
          end: lineEnd,
          inlines: this.parseInlines(src, mEnd, lineEnd, scope, heals, activeCursorOffsets)
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      // 7. Paragraph Block
      var parStart = pos;
      var parInlines = [];
      var parInterLines = [];

      while (pos < rangeEnd) {
        var curNl = src.indexOf('\n', pos);
        var curLineEnd = (curNl === -1 || curNl > rangeEnd) ? rangeEnd : curNl;
        curLineEnd = this.extendLineOverInlineCalls(src, pos, curLineEnd, rangeEnd);
        var curLineStr = src.slice(pos, curLineEnd);

        var lineInlines = this.parseInlines(src, pos, curLineEnd, scope, heals, activeCursorOffsets);
        for (var li = 0; li < lineInlines.length; li++) {
          parInlines.push(lineInlines[li]);
        }
        parInterLines.push(curLineStr);

        if (curLineEnd < rangeEnd && src[curLineEnd] === '\n') {
          var nextLineStart = curLineEnd + 1;

          if (nextLineStart < rangeEnd && src[nextLineStart] !== '\n') {
            var nextNl2 = src.indexOf('\n', nextLineStart);
            var nextLineEnd2 = (nextNl2 === -1 || nextNl2 > rangeEnd) ? rangeEnd : nextNl2;
            var nextTrim = src.slice(nextLineStart, nextLineEnd2).trim();
            var nextMath = nextTrim.startsWith('$') ? src.indexOf('$', nextLineStart) : -1;
            var nextMathEnd = nextMath === -1 ? -1 : this.findMathClose(src, nextMath + 1, rangeEnd);
            var isSpecialNext = (
              nextTrim === '' ||
              nextTrim.startsWith('//') ||
              nextTrim.startsWith('/*') ||
              nextTrim.startsWith('=') ||
              nextTrim.startsWith('- ') ||
              nextTrim.startsWith('+ ') ||
              nextTrim.startsWith('```') ||
              nextTrim.startsWith('#') ||
              (nextMath !== -1 && (nextMathEnd === -1 || this.isDisplayMath(src, nextMath, nextMathEnd)))
            );
            if (!isSpecialNext) {
              var isExplicitHardBreak = /(?:^|\s)\\$/.test(curLineStr.trimEnd());
              parInlines.push({
                type: isExplicitHardBreak ? 'hard-nl' : 'soft-nl',
                start: curLineEnd,
                end: curLineEnd + 1
              });
              pos = nextLineStart;
              continue;
            }
          }
          pos = curLineEnd + 1;
          break;
        } else {
          pos = curLineEnd;
          break;
        }
      }

      nodes.push({
        type: 'paragraph',
        start: parStart,
        end: parInlines.length ? parInlines[parInlines.length - 1].end : parStart,
        inlines: parInlines
      });
      if (intermediateParts) intermediateParts.push(parInterLines.join(' '));
    }

    if (rangeStart === 0 && (src.length === 0 || src[src.length - 1] === '\n')) {
      var lastNode = nodes.length ? nodes[nodes.length - 1] : null;
      if (!lastNode || lastNode.end < src.length || src.length === 0) {
        if (this.continuesOpenCode(src, nodes, openCode, src.length, '', activeCursorOffsets)) {
          nodes.push({ type: 'directive', start: src.length, callStart: src.length, end: src.length, raw: '' });
        } else {
          nodes.push({ type: 'empty-line', start: src.length, end: src.length });
        }
      }
    }

    return nodes;
  },

  // A paragraph line like `We #rect(...)[` whose call body continues on the
  // following lines must be parsed as one unit, or the call renders empty and
  // its closing `]` shows up as stray text. Returns the end of the last line
  // covered by any inline call that starts on this line (never across a
  // blank line). The same goes for an equation the line starts with.
  extendLineOverInlineCalls: function(src, lineStart, lineEnd, rangeEnd) {
    var i = lineStart;
    var end = lineEnd;
    var math = lineStart + src.slice(lineStart, lineEnd).search(/\S/);
    if (src[math] === '$') {
      var mathEnd = this.findMathClose(src, math + 1, rangeEnd);
      if (mathEnd >= end) {
        var mathNl = src.indexOf('\n', mathEnd);
        end = (mathNl === -1 || mathNl > rangeEnd) ? rangeEnd : mathNl;
      }
      if (mathEnd !== -1) i = mathEnd + 1;
    }
    while (i < end) {
      var hash = src.indexOf('#', i);
      if (hash === -1 || hash >= end) break;
      if (hash > 0 && src[hash - 1] === '\\') { i = hash + 1; continue; }
      var call = this.matchFunctionCallAt(src, hash, rangeEnd);
      if (call && !call.healed && call.callEnd > end && (call.hasBody || call.hasArgs)) {
        var span = src.slice(end, call.callEnd);
        if (/\n[ \t]*\n/.test(span)) break;
        var nl = src.indexOf('\n', call.callEnd);
        end = (nl === -1 || nl > rangeEnd) ? rangeEnd : nl;
        i = call.callEnd;
        continue;
      }
      i = call && call.callEnd > hash ? call.callEnd : hash + 1;
    }
    return end;
  },

  parseInlines: function(src, start, end, scope, heals, activeCursorOffsets) {
    var tokens = [];
    var i = start;
    var plainStart = start;

    var flushPlain = function(upTo) {
      if (upTo > plainStart) {
        tokens.push({
          type: 'text',
          start: plainStart,
          end: upTo,
          text: src.slice(plainStart, upTo)
        });
      }
    };

    while (i < end) {
      var ch = src[i];

      if (ch === '\\' && i + 1 < end) {
        // The backslash of an escape is not part of the text: the run goes on
        // at the character it escapes. It shows while the caret is right after
        // it, which is only so while the escape is being typed.
        var isEscape = !/\s/.test(src[i + 1]) && !(src[i + 1] === 'u' && src[i + 2] === '{');
        if (isEscape && (activeCursorOffsets || []).indexOf(i + 1) === -1) {
          flushPlain(i);
          plainStart = i + 1;
        }
        i += 2;
        continue;
      }

      // Citations / references: `@key`, `@key[supplement]`. Typst merges
      // citations with at most whitespace between them into one group, so a chain is
      // kept as a single token with one item per key.
      if (ch === '@') {
        var citeItems = [];
        var cj = i;
        while (cj < end && src[cj] === '@') {
          var keyM = src.slice(cj + 1, end).match(/^[A-Za-z0-9_](?:[A-Za-z0-9_:.-]*[A-Za-z0-9_])?/);
          if (!keyM) break;
          var itemStart = cj;
          var keyEnd = cj + 1 + keyM[0].length;
          var suppStart = -1;
          var suppEnd = -1;
          var itemEnd = keyEnd;
          if (src[keyEnd] === '[') {
            var suppClose = this.findBalancedClose(src, keyEnd, '[', ']', end);
            if (suppClose !== -1) {
              suppStart = keyEnd + 1;
              suppEnd = suppClose;
              itemEnd = suppClose + 1;
            }
          }
          citeItems.push({ key: keyM[0], start: itemStart, keyEnd: keyEnd, suppStart: suppStart, suppEnd: suppEnd, end: itemEnd });
          var ws = itemEnd;
          while (ws < end && (src[ws] === ' ' || src[ws] === '\t')) ws++;
          if (src[ws] === '@' && /[A-Za-z0-9_]/.test(src[ws + 1] || '')) {
            cj = ws;
            continue;
          }
          break;
        }
        if (citeItems.length) {
          flushPlain(i);
          var citeEnd = citeItems[citeItems.length - 1].end;
          tokens.push({
            type: 'cite',
            start: i,
            end: citeEnd,
            raw: src.slice(i, citeEnd),
            items: citeItems
          });
          i = citeEnd;
          plainStart = i;
          continue;
        }
      }

      if (ch === '<') {
        var lblMatch = src.slice(i, end).match(/^<([a-zA-Z_][a-zA-Z0-9_.:-]*)>/);
        if (lblMatch) {
          flushPlain(i);
          tokens.push({
            type: 'label',
            name: lblMatch[1],
            raw: lblMatch[0],
            start: i,
            end: i + lblMatch[0].length
          });
          i += lblMatch[0].length;
          plainStart = i;
          continue;
        }
      }

      // A web address in plain text is a link in Typst.
      if (ch === 'h') {
        var urlEnd = bareUrlEnd(src, i, end);
        if (urlEnd !== -1) {
          flushPlain(i);
          tokens.push({ type: 'text', url: true, start: i, end: urlEnd, text: src.slice(i, urlEnd) });
          i = urlEnd;
          plainStart = i;
          continue;
        }
      }

      if (ch === '/' && src[i + 1] === '*') {
        var commentClose = src.indexOf('*/', i + 2);
        if (commentClose !== -1 && commentClose + 2 <= end) {
          flushPlain(i);
          tokens.push({ type: 'inline-comment', start: i, end: commentClose + 2, raw: src.slice(i, commentClose + 2) });
          i = commentClose + 2;
          plainStart = i;
          continue;
        }
      }

      if (ch === '/' && src[i + 1] === '/') {
        flushPlain(i);
        tokens.push({
          type: 'inline-comment',
          start: i,
          end: end,
          raw: src.slice(i, end)
        });
        i = end;
        plainStart = i;
        break;
      }

      if (ch === '#') {
        var inlineCtrl = this.matchControlFlowAt(src, i, end, true, activeCursorOffsets);
        if (inlineCtrl && inlineCtrl.callEnd <= end) {
          flushPlain(i);
          var ctrlConsumedEnd = inlineCtrl.callEnd;
          if (!inlineCtrl.incomplete && ctrlConsumedEnd < end && src[ctrlConsumedEnd] === ';') {
            ctrlConsumedEnd++;
          }
          tokens.push({
            type: 'inline-script',
            rawCode: src.slice(i, inlineCtrl.callEnd),
            incomplete: Boolean(inlineCtrl.incomplete),
            start: i,
            end: ctrlConsumedEnd
          });
          i = ctrlConsumedEnd;
          plainStart = i;
          continue;
        }
        var fnCall = this.matchFunctionCallAt(src, i, end);
        if (fnCall && fnCall.callEnd <= end && (fnCall.hasBody || fnCall.hasArgs)) {
          flushPlain(i);
          var parsedArgs = TypstScopeEvaluator.parseArgsAndCells(fnCall.argsStr, fnCall.argsStart + 1, scope);

          if (scope && scope.fns && scope.fns[fnCall.fnName]) {
            tokens.push({
              type: 'custom-fn-call',
              fnName: fnCall.fnName,
              rawCall: src.slice(i, fnCall.callEnd),
              start: i,
              end: fnCall.callEnd
            });
            i = fnCall.callEnd;
            plainStart = i;
            continue;
          }

          var nextAfterFn = fnCall.callEnd < end ? src[fnCall.callEnd] : '';
          if (!fnCall.hasBody && (nextAfterFn === '.' || nextAfterFn === ';')) {
            var dotChain = this.matchInlineCodeChainAt(src, i, end);
            if (dotChain) {
              flushPlain(i);
              tokens.push({
                type: 'inline-script',
                rawCode: src.slice(dotChain.codeStart, dotChain.codeEnd),
                start: i,
                end: dotChain.end
              });
              i = dotChain.end;
              plainStart = i;
              continue;
            }
          }

          var posQuoted = (!fnCall.hasBody && parsedArgs._quotedStrings.length > 0)
            ? parsedArgs._quotedStrings[parsedArgs._quotedStrings.length - 1]
            : null;

          if (!fnCall.hasBody && !posQuoted && fnCall.fnName !== 'h') {
            tokens.push({
              type: 'custom-fn-call',
              fnName: fnCall.fnName,
              rawCall: src.slice(i, fnCall.callEnd),
              start: i,
              end: fnCall.callEnd
            });
            i = fnCall.callEnd;
            plainStart = i;
            continue;
          }

          var innerInlines = fnCall.hasBody
            ? this.parseInlines(src, fnCall.bodyStart, fnCall.bodyEnd, scope, heals, activeCursorOffsets)
            : (posQuoted ? [{ type: 'text', start: posQuoted.textStart, end: posQuoted.textEnd, text: posQuoted.text, url: fnCall.fnName === 'link' && parsedArgs._quotedStrings.length === 1 }] : []);

          tokens.push({
            type: 'inline-func',
            fnName: fnCall.fnName,
            args: parsedArgs,
            argsRaw: fnCall.argsStr,
            start: i,
            headerEnd: posQuoted ? posQuoted.quoteStart : fnCall.headerEnd,
            bodyStart: posQuoted ? posQuoted.textStart : fnCall.bodyStart,
            bodyEnd: posQuoted ? posQuoted.textEnd : fnCall.bodyEnd,
            end: fnCall.callEnd,
            children: innerInlines
          });
          i = fnCall.callEnd;
          plainStart = i;
          continue;
        }
        var chain = this.matchInlineCodeChainAt(src, i, end);
        if (chain) {
          flushPlain(i);
          var hasDotOrArgs = chain.codeEnd > i + 1 + chain.ident.length;
          if (!hasDotOrArgs && scope && scope.vars && Object.prototype.hasOwnProperty.call(scope.vars, chain.ident)) {
            var valObj = scope.vars[chain.ident];
            tokens.push({
              type: 'var-ref',
              varName: chain.ident,
              valType: valObj.type,
              displayValue: String(valObj.value !== undefined ? valObj.value : valObj.css),
              start: i,
              end: chain.end
            });
          } else {
            tokens.push({
              type: 'inline-script',
              rawCode: src.slice(chain.codeStart, chain.codeEnd),
              start: i,
              end: chain.end
            });
          }
          i = chain.end;
          plainStart = i;
          continue;
        }
      }

      if (ch === '$') {
        flushPlain(i);
        var closeDollar = this.findMathClose(src, i + 1, end);
        if (closeDollar !== -1 && closeDollar < end) {
          var mathInner = src.slice(i + 1, closeDollar);
          tokens.push({
            type: 'math',
            start: i,
            innerStart: i + 1,
            innerEnd: closeDollar,
            end: closeDollar + 1,
            mathSrc: mathInner,
            isDisplay: mathInner.startsWith(' ') && mathInner.endsWith(' '),
            healed: false
          });
          i = closeDollar + 1;
        } else {
          var unclosedMath = src.slice(i + 1, end);
          heals.push({ type: 'unclosed-math', at: i, fix: 'Auto-closed $ at end of line' });
          tokens.push({
            type: 'math',
            start: i,
            innerStart: i + 1,
            innerEnd: end,
            end: end,
            mathSrc: unclosedMath,
            isDisplay: false,
            healed: true
          });
          i = end;
        }
        plainStart = i;
        continue;
      }

      if (ch === '*' || ch === '_' || ch === '`') {
        flushPlain(i);
        var delim = ch;
        var closeIdx = src.indexOf(delim, i + 1);
        var kind = delim === '*' ? 'bold' : (delim === '_' ? 'italic' : 'code');
        if (closeIdx !== -1 && closeIdx < end) {
          tokens.push({
            type: 'styled-span',
            styleKind: kind,
            delim: delim,
            start: i,
            innerStart: i + 1,
            innerEnd: closeIdx,
            end: closeIdx + 1,
            healed: false,
            children: delim === '`'
              ? [{ type: 'text', start: i + 1, end: closeIdx, text: src.slice(i + 1, closeIdx) }]
              : this.parseInlines(src, i + 1, closeIdx, scope, heals, activeCursorOffsets)
          });
          i = closeIdx + 1;
        } else {
          heals.push({ type: 'unclosed-' + kind, at: i, fix: 'Auto-closed ' + delim + ' at end of line' });
          tokens.push({
            type: 'styled-span',
            styleKind: kind,
            delim: delim,
            start: i,
            innerStart: i + 1,
            innerEnd: end,
            end: end,
            healed: true,
            children: delim === '`'
              ? [{ type: 'text', start: i + 1, end: end, text: src.slice(i + 1, end) }]
              : this.parseInlines(src, i + 1, end, scope, heals, activeCursorOffsets)
          });
          i = end;
        }
        plainStart = i;
        continue;
      }

      i++;
    }

    flushPlain(end);
    return tokens;
  }
};

export { TypstBidirectionalTranspiler };

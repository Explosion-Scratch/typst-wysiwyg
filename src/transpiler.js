// *************************************************************************/
// Extracted from new.html lines 3315-4184.

import { EditorConfig } from './config.js';
import { TypstScopeEvaluator } from './scope.js';

/*************************************************************************
 * 7. BALANCED AST SCANNER & BIDIRECTIONAL TRANSPILER
 *************************************************************************/
var TypstBidirectionalTranspiler = {
  findBalancedClose: function(src, openIdx, openChar, closeChar, maxEnd) {
    var limit = maxEnd !== undefined ? maxEnd : src.length;
    var depth = 0;
    var inQuote = null;
    for (var i = openIdx; i < limit; i++) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQuote) inQuote = null;
      } else {
        if (ch === '/' && src[i + 1] === '/') {
          var nl = src.indexOf('\n', i + 2);
          if (nl === -1 || nl >= limit) break;
          i = nl;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inQuote = ch;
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

  scanCodeStatementEnd: function(src, startPos, rangeEnd) {
    var depthParen = 0, depthBracket = 0, depthBrace = 0;
    var inQuote = null;
    var i = startPos;

    while (i < rangeEnd) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === inQuote) inQuote = null;
        i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        var nl = src.indexOf('\n', i + 2);
        i = (nl === -1 || nl > rangeEnd) ? rangeEnd : nl;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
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

  matchFunctionCallAt: function(src, pos, rangeEnd) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var sub = src.slice(pos, limit);
    var m = sub.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
    if (!m) return null;

    var fnName = m[1];
    var cur = pos + m[0].length;
    var argsStart = -1, argsEnd = -1, argsStr = '';
    var healedParen = false;

    if (cur < limit && src[cur] === '(') {
      argsStart = cur;
      var closeParen = this.findBalancedClose(src, cur, '(', ')', limit);
      if (closeParen === -1) {
        var lineEnd = src.indexOf('\n', cur);
        if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;
        argsEnd = lineEnd;
        argsStr = src.slice(argsStart + 1, lineEnd);
        cur = lineEnd;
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
    if (wsCursor < limit && src[wsCursor] === '[') {
      var closeBracket = this.findBalancedClose(src, wsCursor, '[', ']', limit);
      hasBody = true;
      bodyStart = wsCursor + 1;
      if (closeBracket !== -1) {
        bodyEnd = closeBracket;
        cur = closeBracket + 1;
      } else {
        bodyEnd = limit;
        cur = limit;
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


  compile: function(rawSource, activeCursorOffsets) {
    var t0 = performance.now();
    var scope = TypstScopeEvaluator.createScope();
    var heals = [];
    var intermediateParts = [];
    var outline = [];

    var rawNodes = this.parseBlockRange(rawSource, 0, rawSource.length, scope, heals, intermediateParts, outline, activeCursorOffsets || []);
    var astNodes = this.groupConsecutiveCodeNodes(rawNodes, activeCursorOffsets || []);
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

  // Merges consecutive directive/comment lines AND keeps an active empty newline inside the code group!
  groupConsecutiveCodeNodes: function(nodes, activeCursorOffsets) {
    var out = [];
    var i = 0;
    var isCursorInNode = function(nd) {
      if (!activeCursorOffsets) return false;
      for (var k = 0; k < activeCursorOffsets.length; k++) {
        var off = activeCursorOffsets[k];
        if (off >= nd.start && off <= nd.end) return true;
      }
      return false;
    };
    while (i < nodes.length) {
      var n = nodes[i];
      if (n.type === 'container-block' && n.children) {
        n.children = this.groupConsecutiveCodeNodes(n.children, activeCursorOffsets);
      }
      if (n.type === 'directive' || n.type === 'comment-line') {
        var groupItems = [n];
        var j = i + 1;
        while (j < nodes.length) {
          var cand = nodes[j];
          if (cand.type === 'directive' || cand.type === 'comment-line') {
            groupItems.push(cand);
            j++;
          } else if (
            cand.type === 'empty-line' &&
            (isCursorInNode(cand) || (j + 1 < nodes.length && (nodes[j + 1].type === 'directive' || nodes[j + 1].type === 'comment-line')))
          ) {
            groupItems.push({
              type: 'directive',
              start: cand.start,
              callStart: cand.start,
              end: cand.start,
              raw: ''
            });
            j++;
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

  parseBlockRange: function(src, rangeStart, rangeEnd, scope, heals, intermediateParts, outline, activeCursorOffsets) {
    var nodes = [];
    var pos = rangeStart;

    while (pos < rangeEnd) {
      if (src[pos] === '\n') {
        nodes.push({ type: 'empty-line', start: pos, end: pos + 1 });
        if (intermediateParts) intermediateParts.push('');
        pos += 1;
        continue;
      }

      var nextNl = src.indexOf('\n', pos);
      var lineEnd = (nextNl === -1 || nextNl > rangeEnd) ? rangeEnd : nextNl;
      var lineRaw = src.slice(pos, lineEnd);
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
        var closeDollarIdx = src.indexOf('$', contentPos + 1);
        var isStandaloneSingleLine = trimmedLine.endsWith('$') && trimmedLine.length >= 2 && trimmedLine.slice(1, -1).indexOf('$') === -1;
        var isStandaloneMultiLine = false;
        var blockMathEnd = lineEnd;
        var mathClosePos = contentPos + trimmedLine.length;

        if (!isStandaloneSingleLine && closeDollarIdx !== -1 && closeDollarIdx < rangeEnd) {
          var afterCloseNl = src.indexOf('\n', closeDollarIdx + 1);
          var closeLineEnd = (afterCloseNl === -1 || afterCloseNl > rangeEnd) ? rangeEnd : afterCloseNl;
          var trailingAfterClose = src.slice(closeDollarIdx + 1, closeLineEnd).trim();
          if (trailingAfterClose === '') {
            isStandaloneMultiLine = true;
            mathClosePos = closeDollarIdx + 1;
            blockMathEnd = closeLineEnd;
          }
        }

        if (isStandaloneSingleLine || isStandaloneMultiLine) {
          var mathOpen = contentPos;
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
          var stmtEnd = this.scanCodeStatementEnd(src, contentPos, rangeEnd);
          var stmtRaw = src.slice(pos, stmtEnd);
          var stmtTrim = src.slice(contentPos, stmtEnd);

          var setMatch = stmtTrim.match(/^#set\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([\s\S]*)\)$/);
          var letFnMatch = stmtTrim.match(/^#let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([^)]*)\)\s*=\s*([\s\S]+)$/);
          var evalVal = null;
          var varName = null;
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


        var fnCall = this.matchFunctionCallAt(src, contentPos, rangeEnd);
        if (fnCall) {
          var fn = fnCall.fnName;
          var parsedArgs = TypstScopeEvaluator.parseArgsAndCells(fnCall.argsStr, fnCall.argsStart + 1, scope);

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

          if (fn === 'image' && fnCall.hasArgs) {
            var imgPath = (parsedArgs._pos[0] && parsedArgs._pos[0].value) ? parsedArgs._pos[0].value : '';
            var imgWidth = (parsedArgs.width && parsedArgs.width.css) ? parsedArgs.width.css : EditorConfig.files.defaultImageWidth;
            if (outline) {
              outline.push({ kind: 'image', level: 2, title: imgPath || 'image', offset: fnCall.callStart });
            }
            nodes.push({
              type: 'image-block',
              path: imgPath,
              widthCss: imgWidth,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: src.slice(fnCall.callStart, lineEnd)
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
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

          // Support #block(text(weight: 700, 1.75em, "CS280...")) with positional args
          if ((fn === 'block' || fn === 'align' || fn === 'rect' || fn === 'showybox') && !fnCall.hasBody && fnCall.hasArgs) {
            var qStr = null;
            var nestedStyles = [];
            if (parsedArgs._nestedCalls.length > 0) {
              var nc = parsedArgs._nestedCalls[0];
              if (nc.fnName === 'text') {
                if (nc.args.weight) nestedStyles.push('font-weight:' + nc.args.weight.value);
                if (nc.args.size) nestedStyles.push('font-size:' + nc.args.size.css);
                if (nc.args.fill) nestedStyles.push('color:' + nc.args.fill.css);
                if (nc.args.style && nc.args.style.value === 'italic') nestedStyles.push('font-style:italic');
                for (var pi = 0; pi < nc.args._pos.length; pi++) {
                  if (nc.args._pos[pi].type === 'length') nestedStyles.push('font-size:' + nc.args._pos[pi].css);
                  else if (nc.args._pos[pi].type === 'color') nestedStyles.push('color:' + nc.args._pos[pi].css);
                }
                if (nc.args._quotedStrings.length > 0) {
                  qStr = nc.args._quotedStrings[nc.args._quotedStrings.length - 1];
                }
              }
            } else if (parsedArgs._quotedStrings.length > 0) {
              qStr = parsedArgs._quotedStrings[parsedArgs._quotedStrings.length - 1];
            }

            if (qStr) {
              nodes.push({
                type: 'func-quoted-block',
                fnName: fn,
                styleCss: nestedStyles.join(';'),
                start: pos,
                callStart: fnCall.callStart,
                headerEnd: qStr.quoteStart,
                quoteStart: qStr.quoteStart,
                textStart: qStr.textStart,
                textEnd: qStr.textEnd,
                quoteEnd: qStr.quoteEnd,
                end: fnCall.callEnd,
                text: qStr.text
              });
              if (intermediateParts) intermediateParts.push(lineRaw);
              pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
              continue;
            }
          }

          // Any multi-line or block function with [...] body (e.g. #align, #rect, #block, #pseudocode-list, #figure, etc.)
          var isInlineOnlyFn = (fn === 'text' || fn === 'underline' || fn === 'h' || fn === 'box' || fn === 'comment');
          if (fnCall.hasBody && (!isInlineOnlyFn || fnCall.callEnd === lineEnd)) {
            if (!isInlineOnlyFn) {
              var isEditableContainer = (fn === 'align' || fn === 'rect' || fn === 'block');
              if (!isEditableContainer) {
                if (fn === 'figure' && outline) {
                  outline.push({ kind: 'figure', level: 2, title: 'Figure (' + (fnCall.argsStr || 'block') + ')', offset: fnCall.callStart });
                }
                nodes.push({
                  type: 'typst-wasm-block',
                  fnName: fn,
                  start: pos,
                  callStart: fnCall.callStart,
                  headerEnd: fnCall.headerEnd,
                  end: fnCall.callEnd,
                  raw: src.slice(fnCall.callStart, fnCall.callEnd)
                });
                if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
                var afterWasmContainer = fnCall.callEnd;
                while (afterWasmContainer < rangeEnd && (src[afterWasmContainer] === ' ' || src[afterWasmContainer] === '\t')) afterWasmContainer++;
                pos = (afterWasmContainer < rangeEnd && src[afterWasmContainer] === '\n') ? afterWasmContainer + 1 : afterWasmContainer;
                continue;
              }

              var childInter = [];
              var innerStart = fnCall.bodyStart;
              var innerEnd = fnCall.bodyEnd;
              if (innerStart < innerEnd && src[innerStart] === '\n') innerStart++;
              if (innerEnd > innerStart && src[innerEnd - 1] === '\n') innerEnd--;

              var children = this.parseBlockRange(src, innerStart, innerEnd, scope, heals, childInter, outline, activeCursorOffsets);
              nodes.push({
                type: 'container-block',
                fnName: fn,
                args: parsedArgs,
                argsRaw: fnCall.argsStr,
                hasArgs: fnCall.hasArgs,
                start: pos,
                callStart: fnCall.callStart,
                headerEnd: fnCall.headerEnd,
                bodyStart: fnCall.bodyStart,
                bodyEnd: fnCall.bodyEnd,
                end: fnCall.callEnd,
                children: children
              });
              if (intermediateParts) {
                intermediateParts.push('#' + fn + (fnCall.hasArgs ? '(' + fnCall.argsStr + ')' : '') + '[\n' + childInter.join('\n') + '\n]');
              }
              var afterCall = fnCall.callEnd;
              while (afterCall < rangeEnd && (src[afterCall] === ' ' || src[afterCall] === '\t')) afterCall++;
              pos = (afterCall < rangeEnd && src[afterCall] === '\n') ? afterCall + 1 : afterCall;
              continue;
            }
          }

          if (fn === 'v' && fnCall.hasArgs) {
            var vLen = (parsedArgs._pos[0] && parsedArgs._pos[0].css) ? parsedArgs._pos[0].css : fnCall.argsStr.trim();
            nodes.push({
              type: 'vspace',
              amount: vLen,
              argsStart: fnCall.argsStart + 1,
              argsEnd: fnCall.argsEnd - 1,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }

          if (fn === 'line' && fnCall.hasArgs) {
            var lengthCss = (parsedArgs.length && parsedArgs.length.css) ? parsedArgs.length.css : '100%';
            var strokeCss = '0.8pt solid #000000';
            if (parsedArgs.stroke) {
              if (parsedArgs.stroke.type === 'stroke') strokeCss = parsedArgs.stroke.css;
              else if (parsedArgs.stroke.type === 'color') strokeCss = '1pt solid ' + parsedArgs.stroke.css;
              else strokeCss = parsedArgs.stroke.css + ' solid #000000';
            }
            nodes.push({
              type: 'line-el',
              lengthCss: lengthCss,
              strokeCss: strokeCss,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }
          var afterFnInlineCheck = fnCall.callEnd;
          var fnRestOnLine = src.slice(afterFnInlineCheck, lineEnd).trim();
          if (fnRestOnLine !== '' && !fnRestOnLine.startsWith('//') && src.slice(fnCall.callStart, fnCall.callEnd).indexOf('\n') === -1) {
            // Fall through to paragraph inline parser when inline markup follows on the same line
          } else if (!/^#(text|underline|h|box|comment)\b/.test(trimmedLine) && (fnCall.hasArgs || fnCall.hasBody)) {
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.headerEnd,
              end: fnCall.callEnd,
              raw: src.slice(fnCall.callStart, fnCall.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterFnCall = fnCall.callEnd;
            while (afterFnCall < rangeEnd && (src[afterFnCall] === ' ' || src[afterFnCall] === '\t')) afterFnCall++;
            pos = (afterFnCall < rangeEnd && src[afterFnCall] === '\n') ? afterFnCall + 1 : afterFnCall;
            continue;
          }
        }

        var restAfterHash = src.slice(contentPos, lineEnd);
        var ctrlInlineFollow = /^#(\{|\(|if\b|for\b|while\b)/.test(restAfterHash);
        if (!ctrlInlineFollow && !/^#(text|underline|h|box|comment)\b/.test(trimmedLine) && (!fnCall || (!fnCall.hasBody && !scope.vars[fnCall.fnName] && !scope.fns[fnCall.fnName]))) {
          var exprEnd = this.scanCodeStatementEnd(src, contentPos, rangeEnd);
          nodes.push({
            type: 'directive',
            start: pos,
            callStart: contentPos,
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
          outline.push({ kind: 'heading', level: eqLen, title: hTitle || ('Heading ' + eqLen), offset: markerEnd });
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
            var isSpecialNext = (
              nextTrim === '' ||
              nextTrim.startsWith('//') ||
              nextTrim.startsWith('/*') ||
              nextTrim.startsWith('=') ||
              nextTrim.startsWith('- ') ||
              nextTrim.startsWith('+ ') ||
              nextTrim.startsWith('```') ||
              nextTrim.startsWith('#') ||
              nextTrim.startsWith('$')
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
        nodes.push({ type: 'empty-line', start: src.length, end: src.length });
      }
    }

    return nodes;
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
            : (posQuoted ? [{ type: 'text', start: posQuoted.textStart, end: posQuoted.textEnd, text: posQuoted.text }] : []);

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
        var closeDollar = src.indexOf('$', i + 1);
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

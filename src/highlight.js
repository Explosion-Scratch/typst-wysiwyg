import { TypstScopeEvaluator } from './scope.js';
import { escapeHtml } from './config.js';

/*************************************************************************
 * 9. TYPST SYNTAX HIGHLIGHTER & EXPRESSION-SAFE UNIT SCRUBBER
 *************************************************************************/
var TypstSyntaxHighlighter = {
  // Punctuation runs stop before a quote, `#`, comment or label, each of which
  // starts a token of its own.
  tokenRegex: /^(\s*={1,6}\s+[^\n]*)|((?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|("(?:\\.|[^"\\\n])*")|(#?<[a-zA-Z_][a-zA-Z0-9_.:-]*>|@[a-zA-Z_][a-zA-Z0-9_.:-]*)|(#?(?:let|set|show|import|include|context|if|else|for|while|in|return|and|or|not|true|false|none|auto)(?![a-zA-Z0-9_-]))|(#?[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*[\(\[]))|([a-zA-Z_][a-zA-Z0-9_-]*(?=\s*:))|(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%|deg|rad|fr)(?![a-zA-Z0-9_])|(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|-?\d+(?:\.\d+)?)(?![a-zA-Z0-9_])|(\$)|((?:(?!\/\*|(?<!:)\/\/|<[a-zA-Z_][a-zA-Z0-9_.:-]*>)[\(\)\[\]\{\}:.,+=\-\*\/<>|'])+|[#"\/<])|(\s+)|([a-zA-Z_][a-zA-Z0-9_-]*|[^\s#\(\)\[\]\{\}:.,+=\-\*\/<>|"'$]+)/gm,

  // Checks whether a unit token in rawCode is part of a binary expression like `2pt + col`
  isCompoundUnitExpression: function(rawCode, matchIndex, matchLen) {
    var before = rawCode.slice(0, matchIndex).trim();
    var after = rawCode.slice(matchIndex + matchLen).trim();
    if (/^[+\-*\/]/.test(after) || /[+\-*\/]$/.test(before)) {
      return true;
    }
    return false;
  },

  // Extracts color swatches from a raw code snippet (used on collapsed code chips/groups so color squares remain visible)
  extractColorSwatchesHtml: function(rawCode, absStart, scope) {
    if (!rawCode) return '';
    var swatches = '';
    var seen = {};
    var re = /(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|(["']#[0-9a-fA-F]{3,8}["'])/g;
    var m;
    while ((m = re.exec(rawCode)) !== null) {
      var tok = m[0];
      var tStart = absStart + m.index;
      var tEnd = tStart + tok.length;
      if (m[1]) {
        var cleanCall = tok.replace(/^#/, '');
        var innerHexMatch = cleanCall.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        var evalCol = TypstScopeEvaluator.evalExpr(cleanCall, scope);
        if (evalCol && evalCol.type === 'color') {
          var cStart = tStart;
          var cEnd = tEnd;
          var cMode = 'expr';
          var cHex = evalCol.hex || '#2563eb';
          if (innerHexMatch) {
            var qIdx = tok.indexOf(innerHexMatch[1]);
            cStart = tStart + qIdx;
            cEnd = cStart + innerHexMatch[1].length;
            cMode = 'hex';
            cHex = innerHexMatch[1];
          }
          var key = cStart + ':' + cEnd;
          if (!seen[key]) {
            seen[key] = true;
            swatches += '<span class="color-swatch" style="background:' + escapeHtml(evalCol.css) + '" data-color-start="' + cStart + '" data-color-end="' + cEnd + '" data-color-mode="' + cMode + '" data-color-hex="' + escapeHtml(cHex) + '" title="Pick color (' + escapeHtml(cHex) + ')"></span>';
          }
        }
      } else if (m[2]) {
        var hexVal = tok.slice(1, -1);
        var parsedCol = TypstScopeEvaluator.parseHexColor(hexVal);
        var hStart = tStart + 1;
        var hEnd = tEnd - 1;
        var hKey = hStart + ':' + hEnd;
        if (!seen[hKey]) {
          seen[hKey] = true;
          swatches += '<span class="color-swatch" style="background:' + escapeHtml(parsedCol.css) + '" data-color-start="' + hStart + '" data-color-end="' + hEnd + '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexVal) + '" title="Pick color (' + escapeHtml(hexVal) + ')"></span>';
        }
      }
    }
    return swatches;
  },

  // `state` ({} at first) carries open brackets from one line to the next when
  // code is rendered line by line.
  renderSyntaxSpan: function(rawCode, absStart, segKind, scope, state) {
    var kind = segKind || 'chip-inner';
    if (!rawCode) {
      return '<span class="t-run" data-seg-start="' + absStart + '" data-seg-end="' + absStart + '" data-seg-kind="' + kind + '"></span>';
    }
    var out = '';
    var re = new RegExp(this.tokenRegex.source, 'gm');
    var m;
    var modeStack = (state && state.modeStack) || [];
    if (state) state.modeStack = modeStack;
    var afterCall = false;
    var afterCallParen = false;
    while ((m = re.exec(rawCode)) !== null) {
      var tok = m[0];
      var tStart = absStart + m.index;
      var tEnd = tStart + tok.length;
      var cls = 't-run';
      var extraAttrs = '';
      var swatchHtml = '';
      var topMode = modeStack.length ? modeStack[modeStack.length - 1] : 'root';
      var inContentText = topMode === 'content';

      if (m[1]) {
        cls = 'tok-heading';
        afterCall = false;
        afterCallParen = false;
      } else if (m[2]) {
        cls = 'tok-comment';
        afterCall = false;
        afterCallParen = false;
      } else if (m[3]) {
        var cleanFn = tok.replace(/^#/, '');
        var hexInside = cleanFn.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        var colObj = TypstScopeEvaluator.evalExpr(cleanFn, scope);
        if (colObj && colObj.type === 'color') {
          if (hexInside) {
            var relHexIdx = tok.indexOf(hexInside[1]);
            var hS = tStart + relHexIdx;
            var hE = hS + hexInside[1].length;
            swatchHtml =
              '<span class="color-swatch" style="background:' + escapeHtml(colObj.css) +
              '" data-color-start="' + hS + '" data-color-end="' + hE +
              '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexInside[1]) +
              '" title="Pick color (' + escapeHtml(hexInside[1]) + ')"></span>';
          } else {
            swatchHtml =
              '<span class="color-swatch" style="background:' + escapeHtml(colObj.css) +
              '" data-color-start="' + tStart + '" data-color-end="' + tEnd +
              '" data-color-mode="expr" data-color-hex="' + escapeHtml(colObj.hex) +
              '" title="Pick color (' + escapeHtml(tok) + ')"></span>';
          }
        }
        var openParenIdx = tok.indexOf('(');
        var closeParenIdx = tok.lastIndexOf(')');
        if (openParenIdx !== -1 && closeParenIdx > openParenIdx) {
          var argStartIdx = openParenIdx + 1;
          while (argStartIdx < closeParenIdx && /\s/.test(tok[argStartIdx])) argStartIdx++;
          var prefixPart = tok.slice(0, argStartIdx);
          var innerPart = tok.slice(argStartIdx, closeParenIdx);
          var suffixPart = tok.slice(closeParenIdx);
          var innerCls = hexInside ? 'tok-str' : 'tok-num';

          out +=
            '<span class="tok-fn" data-seg-start="' + tStart + '" data-seg-end="' + (tStart + argStartIdx) + '" data-seg-kind="' + kind + '">' + escapeHtml(prefixPart) + '</span>' +
            swatchHtml +
            '<span class="' + innerCls + '" data-seg-start="' + (tStart + argStartIdx) + '" data-seg-end="' + (tStart + closeParenIdx) + '" data-seg-kind="' + kind + '">' + escapeHtml(innerPart) + '</span>' +
            '<span class="tok-sym" data-seg-start="' + (tStart + closeParenIdx) + '" data-seg-end="' + tEnd + '" data-seg-kind="' + kind + '">' + escapeHtml(suffixPart) + '</span>';
          afterCall = false;
          afterCallParen = true;
          continue;
        }
        cls = 'tok-fn';
        afterCall = false;
        afterCallParen = false;
      } else if (m[4]) {
        cls = inContentText ? 't-run' : 'tok-str';
        if (!inContentText && /^"#[0-9a-fA-F]{3,8}"$/.test(tok)) {
          var hexVal = tok.slice(1, -1);
          var parsedCol = TypstScopeEvaluator.parseHexColor(hexVal);
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(parsedCol.css) + '" data-color-start="' + (tStart + 1) + '" data-color-end="' + (tEnd - 1) + '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexVal) + '" title="Pick color (' + escapeHtml(hexVal) + ')"></span>';
        }
        afterCall = false;
        afterCallParen = false;
      } else if (m[5]) {
        cls = 'tok-label';
        afterCall = false;
        afterCallParen = false;
      } else if (m[6]) {
        var kwStartsCode = tok.startsWith('#');
        cls = (!inContentText || kwStartsCode) ? 'tok-kw' : 't-run';
        afterCall = false;
        afterCallParen = false;
      } else if (m[7]) {
        var fnStartsCode = tok.startsWith('#') || topMode === 'code-paren' || topMode === 'code-brace' || topMode === 'root';
        cls = fnStartsCode ? 'tok-fn' : 't-run';
        afterCall = fnStartsCode;
        afterCallParen = false;
      } else if (m[8]) {
        cls = inContentText ? 't-run' : 'tok-param';
        afterCall = false;
        afterCallParen = false;
      } else if (m[9] !== undefined && m[10] !== undefined) {
        if (inContentText) {
          cls = 't-run';
        } else {
          var isCompound = this.isCompoundUnitExpression(rawCode, m.index, tok.length);
          cls = 'tok-num unit-scrub';
          extraAttrs =
            ' data-unit-start="' + tStart + '"' +
            ' data-unit-end="' + tEnd + '"' +
            ' data-unit-val="' + escapeHtml(m[9]) + '"' +
            ' data-unit-suffix="' + escapeHtml(m[10]) + '"' +
            (isCompound ? ' data-unit-compound="true"' : '') +
            ' title="Drag up/down to scrub (' + escapeHtml(tok) + '), hold Shift for 0.1 steps"';
        }
        afterCall = false;
        afterCallParen = false;
      } else if (m[11]) {
        cls = inContentText ? 't-run' : 'tok-num';
        afterCall = false;
        afterCallParen = false;
      } else if (m[12]) {
        cls = 'tok-math';
        afterCall = false;
        afterCallParen = false;
      } else if (m[13]) {
        cls = 'tok-sym';
        for (var si = 0; si < tok.length; si++) {
          var sch = tok[si];
          var prevCh = rawCode[m.index + si - 1];
          var curTop = modeStack.length ? modeStack[modeStack.length - 1] : 'root';
          if (sch === '(') {
            if (afterCall || prevCh === '#' || curTop === 'code-paren' || curTop === 'code-brace' || curTop === 'root') {
              modeStack.push('code-paren');
            }
            afterCall = false;
            afterCallParen = false;
          } else if (sch === ')') {
            if (curTop === 'code-paren') {
              modeStack.pop();
              afterCallParen = true;
            } else {
              afterCallParen = false;
            }
            afterCall = false;
          } else if (sch === '{') {
            if (curTop !== 'content' || prevCh === '#') {
              modeStack.push('code-brace');
            }
            afterCall = false;
            afterCallParen = false;
          } else if (sch === '}') {
            if (curTop === 'code-brace') modeStack.pop();
            afterCall = false;
            afterCallParen = false;
          } else if (sch === '[') {
            if (afterCall || afterCallParen || curTop === 'code-paren' || curTop === 'code-brace' || prevCh === '#') {
              modeStack.push('content');
            }
            afterCall = false;
            afterCallParen = false;
          } else if (sch === ']') {
            if (curTop === 'content') modeStack.pop();
            afterCall = false;
            afterCallParen = false;
          } else if (sch !== '#') {
            afterCall = false;
            afterCallParen = false;
          }
        }
      } else if (m[14]) {
        // whitespace preserves afterCall / afterCallParen
      } else if (m[15]) {
        afterCall = false;
        afterCallParen = false;
        var cleanIdent = tok.replace(/^#/, '');
        if (rawCode[m.index - 1] === '#') cls = 'tok-param';
        if (Object.prototype.hasOwnProperty.call(TypstScopeEvaluator.namedColors, cleanIdent)) {
          var namedHex = TypstScopeEvaluator.namedColors[cleanIdent];
          var namedCol = TypstScopeEvaluator.parseHexColor(namedHex);
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(namedCol.css) + '" data-color-start="' + tStart + '" data-color-end="' + tEnd + '" data-color-mode="expr" data-color-hex="' + escapeHtml(namedHex) + '" title="Pick color (' + escapeHtml(cleanIdent) + ')"></span>';
        } else if (scope && scope.vars && scope.vars[cleanIdent] && scope.vars[cleanIdent].type === 'color') {
          var varCol = scope.vars[cleanIdent];
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(varCol.css) + '" data-color-start="' + tStart + '" data-color-end="' + tEnd + '" data-color-mode="var" data-color-varname="' + escapeHtml(cleanIdent) + '" data-color-hex="' + escapeHtml(varCol.hex || '#2563eb') + '" title="Pick color for ' + escapeHtml(cleanIdent) + ' (' + escapeHtml(varCol.hex || '') + ')"></span>';
        }
      }

      out += swatchHtml + '<span class="' + cls + '" data-seg-start="' + tStart + '" data-seg-end="' + tEnd + '" data-seg-kind="' + kind + '"' + extraAttrs + '>' + escapeHtml(tok) + '</span>';
    }
    return out;
  }
};

// Typst's own semantic tokens (LSP encoding) as { from, to, cls } ranges.
function semanticRanges(source, tokens) {
  var legend = tokens.legend;
  var data = tokens.data;
  // Line starts computed once: looking each token up separately would split
  // the whole document again per token.
  var lineStarts = [0];
  for (var k = 0; k < source.length; k++) {
    if (source.charCodeAt(k) === 10) lineStarts.push(k + 1);
  }
  var safe = function(name) { return name.replace(/[^a-zA-Z0-9_-]/g, '-'); };
  var ranges = [];
  var line = 0;
  var char = 0;
  for (var i = 0; i + 4 < data.length; i += 5) {
    line += data[i];
    char = data[i] > 0 ? data[i + 1] : char + data[i + 1];
    var type = legend.tokenTypes[data[i + 3]] || '';
    var mods = data[i + 4];
    if (type === 'text' && !mods) continue;
    var next = line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : source.length;
    var from = Math.min(lineStarts[Math.min(line, lineStarts.length - 1)] + char, next);
    var cls = 'cm-sem-' + safe(type);
    (legend.tokenModifiers || []).forEach(function(mod, m) {
      if (mods & (1 << m)) cls += ' cm-sem-mod-' + safe(mod);
    });
    ranges.push({ from: from, to: from + data[i + 2], cls: cls });
  }
  return ranges;
}

function renderTypstMarkdownHtml(mdText, scope) {
  var raw = String(mdText || '').trim();
  if (!raw) return '';

  var formatInline = function(text) {
    var html = escapeHtml(text);
    html = html.replace(/`([^`\n]+)`/g, function(_m, code) {
      return '<code class="tm-md-inline-code">' + code + '</code>';
    });
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    html = html.replace(/(^|[^\w])_([^_\n]+)_/g, '$1<em>$2</em>');
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return html;
  };

  var formatProse = function(prose) {
    var lines = prose.split('\n');
    var blocks = [];
    var para = [];
    var listItems = [];

    var flushPara = function() {
      if (para.length) {
        blocks.push('<p class="tm-md-p">' + formatInline(para.join(' ')) + '</p>');
        para = [];
      }
    };
    var flushList = function() {
      if (listItems.length) {
        blocks.push('<ul class="tm-md-list">' + listItems.join('') + '</ul>');
        listItems = [];
      }
    };

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var trim = ln.trim();
      if (!trim) {
        flushPara();
        flushList();
        continue;
      }
      if (/^-{3,}$/.test(trim)) {
        flushPara();
        flushList();
        blocks.push('<hr class="tm-md-hr" />');
        continue;
      }
      var hMatch = trim.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushPara();
        flushList();
        blocks.push('<div class="tm-md-h">' + formatInline(hMatch[2]) + '</div>');
        continue;
      }
      var liMatch = trim.match(/^[-*]\s+(.+)$/);
      if (liMatch) {
        flushPara();
        listItems.push('<li>' + formatInline(liMatch[1]) + '</li>');
        continue;
      }
      flushList();
      para.push(trim);
    }
    flushPara();
    flushList();
    return blocks.join('');
  };

  var out = '';
  var fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  var lastIdx = 0;
  var m;
  while ((m = fenceRe.exec(raw)) !== null) {
    if (m.index > lastIdx) {
      out += formatProse(raw.slice(lastIdx, m.index));
    }
    var lang = (m[1] || '').toLowerCase();
    var codeBody = m[2].replace(/\n+$/, '');
    var highlighted = (lang === '' || lang === 'typ' || lang === 'typst' || lang === 'typc')
      ? TypstSyntaxHighlighter.renderSyntaxSpan(codeBody, 0, 'chip-inner', scope)
      : escapeHtml(codeBody);
    out += '<pre class="tm-md-code"><code>' + highlighted + '</code></pre>';
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < raw.length) {
    out += formatProse(raw.slice(lastIdx));
  }
  return out;
}

export { TypstSyntaxHighlighter, semanticRanges, renderTypstMarkdownHtml };

// *************************************************************************/
// Extracted from new.html lines 4625-4684.

import { TypstScopeEvaluator } from './scope.js';
import { escapeHtml } from './config.js';

/*************************************************************************
 * 9. TYPST SYNTAX HIGHLIGHTER & EXPRESSION-SAFE UNIT SCRUBBER
 *************************************************************************/
var TypstSyntaxHighlighter = {
  tokenRegex: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#?(?:let|set|show|import|include|context|if|else|for|while|in|return|and|or|not|true|false|none|auto)\b)|(#?[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*[\(\[]))|(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%|deg|rad|fr)|(-?\d+(?:\.\d+)?)|(\$[^$\n]*\$?)|([#\(\)\[\]\{\}:,+=\-\*\/<>|"']+)|(\s+)|([^\s#\(\)\[\]\{\}:,+=\-\*\/<>|"']+)/g,

  // Checks whether a unit token in rawCode is part of a binary expression like `2pt + col`
  isCompoundUnitExpression: function(rawCode, matchIndex, matchLen) {
    var before = rawCode.slice(0, matchIndex).trim();
    var after = rawCode.slice(matchIndex + matchLen).trim();
    if (/^[+\-*\/]/.test(after) || /[+\-*\/]$/.test(before)) {
      return true;
    }
    return false;
  },

  renderSyntaxSpan: function(rawCode, absStart, segKind) {
    var kind = segKind || 'chip-inner';
    if (!rawCode) {
      return '<span class="t-run" data-seg-start="' + absStart + '" data-seg-end="' + absStart + '" data-seg-kind="' + kind + '"></span>';
    }
    var out = '';
    var re = new RegExp(this.tokenRegex.source, 'g');
    var m;
    while ((m = re.exec(rawCode)) !== null) {
      var tok = m[0];
      var tStart = absStart + m.index;
      var tEnd = tStart + tok.length;
      var cls = 't-run';
      var extraAttrs = '';

      if (m[1]) cls = 'tok-comment';
      else if (m[2]) cls = 'tok-str';
      else if (m[3]) cls = 'tok-kw';
      else if (m[4]) cls = 'tok-fn';
      else if (m[5] !== undefined && m[6] !== undefined) {
        var isCompound = this.isCompoundUnitExpression(rawCode, m.index, tok.length);
        cls = 'tok-num unit-scrub';
        extraAttrs =
          ' data-unit-start="' + tStart + '"' +
          ' data-unit-end="' + tEnd + '"' +
          ' data-unit-val="' + escapeHtml(m[5]) + '"' +
          ' data-unit-suffix="' + escapeHtml(m[6]) + '"' +
          (isCompound ? ' data-unit-compound="true"' : '') +
          ' title="Drag up/down to scrub (' + escapeHtml(tok) + '), hold Shift for 0.1 steps"';
      } else if (m[7]) cls = 'tok-num';
      else if (m[8]) cls = 'tok-math';
      else if (m[9]) cls = 'tok-sym';

      out += '<span class="' + cls + '" data-seg-start="' + tStart + '" data-seg-end="' + tEnd + '" data-seg-kind="' + kind + '"' + extraAttrs + '>' + escapeHtml(tok) + '</span>';

      if (m[2] && /^["']#[0-9a-fA-F]{3,8}["']$/.test(tok)) {
        var hexVal = tok.slice(1, -1);
        var parsedCol = TypstScopeEvaluator.parseHexColor(hexVal);
        out += '<span class="color-swatch" style="background:' + escapeHtml(parsedCol.css) + '" data-color-start="' + (tStart + 1) + '" data-color-end="' + (tEnd - 1) + '" data-color-hex="' + escapeHtml(hexVal) + '" title="Pick color (' + escapeHtml(hexVal) + ')"></span>';
      }
    }
    return out;
  }
};

export { TypstSyntaxHighlighter };

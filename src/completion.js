// *************************************************************************/
// Extracted from new.html lines 2737-3052.

import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';

/*************************************************************************
 * 5. CONTEXT-AWARE COMPILER & INTROSPECTION AUTOCOMPLETE ENGINE
 *************************************************************************/
var TypstCompletionEngine = {
  codeEntries: [
    { label: 'let', kind: 'kw', insert: 'let ', detail: 'Bind variable or function' },
    { label: 'set', kind: 'kw', insert: 'set ', detail: 'Apply styling rule' },
    { label: 'show', kind: 'kw', insert: 'show ', detail: 'Transform document elements' },
    { label: 'import', kind: 'kw', insert: 'import "@preview/"', cursorBack: 1, detail: 'Import module or Universe package' },
    { label: 'align', kind: 'fn', insert: 'align(center)[]', cursorBack: 1, detail: 'align(alignment, body)' },
    { label: 'block', kind: 'fn', insert: 'block()[]', cursorBack: 1, detail: 'block(width, inset, body)' },
    { label: 'rect', kind: 'fn', insert: 'rect(inset: 10pt, radius: 4pt)[]', cursorBack: 1, detail: 'Styled rectangle container' },
    { label: 'text', kind: 'fn', insert: 'text(size: 12pt)[]', cursorBack: 1, detail: 'Customize font & style' },
    { label: 'underline', kind: 'fn', insert: 'underline[]', cursorBack: 1, detail: 'Underline content' },
    { label: 'table', kind: 'fn', insert: 'table(columns: 3, [], [], [])', cursorBack: 1, detail: 'Typst data table' },
    { label: 'pseudocode-list', kind: 'fn', insert: 'pseudocode-list[\n  + \n]', cursorBack: 2, detail: 'Algorithm pseudocode block' },
    { label: 'comment', kind: 'fn', insert: 'comment[]', cursorBack: 1, detail: 'Inline algorithm comment' },
    { label: 'image', kind: 'fn', insert: 'image("", width: 60%)', cursorBack: 13, detail: 'Embed workspace image' },
    { label: 'figure', kind: 'fn', insert: 'figure(caption: [])[]', cursorBack: 1, detail: 'Captioned figure' },
    { label: 'v', kind: 'fn', insert: 'v(8pt)', detail: 'Vertical spacing' },
    { label: 'h', kind: 'fn', insert: 'h(8pt)', detail: 'Horizontal spacing' },
    { label: 'line', kind: 'fn', insert: 'line(length: 100%, stroke: 0.6pt)', detail: 'Geometric line' },
    { label: 'pagebreak', kind: 'fn', insert: 'pagebreak()', detail: 'Explicit page break' },
    { label: 'rgb', kind: 'fn', insert: 'rgb("#2563eb")', detail: 'Hex / RGB color constructor' }
  ],

  mathEntries: [
    { label: 'alpha', kind: 'sym', insert: 'alpha', detail: 'α Greek letter' },
    { label: 'beta', kind: 'sym', insert: 'beta', detail: 'β Greek letter' },
    { label: 'gamma', kind: 'sym', insert: 'gamma', detail: 'γ Greek letter' },
    { label: 'delta', kind: 'sym', insert: 'delta', detail: 'δ Greek letter' },
    { label: 'epsilon', kind: 'sym', insert: 'epsilon', detail: 'ε Greek letter' },
    { label: 'theta', kind: 'sym', insert: 'theta', detail: 'θ Greek letter' },
    { label: 'lambda', kind: 'sym', insert: 'lambda', detail: 'λ Greek letter' },
    { label: 'mu', kind: 'sym', insert: 'mu', detail: 'μ Greek letter' },
    { label: 'pi', kind: 'sym', insert: 'pi', detail: 'π Greek letter' },
    { label: 'sigma', kind: 'sym', insert: 'sigma', detail: 'σ Greek letter' },
    { label: 'omega', kind: 'sym', insert: 'omega', detail: 'ω Greek letter' },
    { label: 'Delta', kind: 'sym', insert: 'Delta', detail: 'Δ Capital Greek' },
    { label: 'Sigma', kind: 'sym', insert: 'Sigma', detail: 'Σ Capital Greek' },
    { label: 'Omega', kind: 'sym', insert: 'Omega', detail: 'Ω Capital Greek' },
    { label: 'sum', kind: 'math', insert: 'sum_(i=1)^n ', detail: '∑ Summation operator' },
    { label: 'prod', kind: 'math', insert: 'prod_(i=1)^n ', detail: '∏ Product operator' },
    { label: 'integral', kind: 'math', insert: 'integral_a^b ', detail: '∫ Integral' },
    { label: 'sqrt', kind: 'math', insert: 'sqrt()', cursorBack: 1, detail: '√ Square root' },
    { label: 'frac', kind: 'math', insert: 'frac(, )', cursorBack: 3, detail: 'a/b Fraction' },
    { label: 'binom', kind: 'math', insert: 'binom(n, k)', detail: 'Binomial coefficient' },
    { label: 'mat', kind: 'math', insert: 'mat(1, 0; 0, 1)', detail: 'Matrix constructor' },
    { label: 'vec', kind: 'math', insert: 'vec(x, y)', detail: 'Column vector' },
    { label: 'lim', kind: 'math', insert: 'lim_(x -> infty) ', detail: 'Limit operator' },
    { label: 'infty', kind: 'sym', insert: 'infty', detail: '∞ Infinity' },
    { label: 'approx', kind: 'sym', insert: 'approx', detail: '≈ Approximately equal' },
    { label: 'neq', kind: 'sym', insert: 'neq', detail: '≠ Not equal' },
    { label: 'leq', kind: 'sym', insert: 'leq', detail: '≤ Less than or equal' },
    { label: 'geq', kind: 'sym', insert: 'geq', detail: '≥ Greater than or equal' },
    { label: 'in', kind: 'sym', insert: 'in', detail: '∈ Element of' },
    { label: 'subset', kind: 'sym', insert: 'subset', detail: '⊂ Subset of' },
    { label: 'Rightarrow', kind: 'sym', insert: 'Rightarrow', detail: '⇒ Implies' }
  ],

  quotedParamValues: {
    style: [
      { label: 'italic', detail: 'Italic font style' },
      { label: 'normal', detail: 'Upright normal style' },
      { label: 'oblique', detail: 'Oblique slanted style' }
    ],
    weight: [
      { label: 'bold', detail: '700 Bold weight' },
      { label: 'regular', detail: '400 Regular weight' },
      { label: 'medium', detail: '500 Medium weight' },
      { label: 'semibold', detail: '600 Semibold weight' },
      { label: 'light', detail: '300 Light weight' }
    ],
    font: [
      { label: 'Libertinus Serif', detail: 'Default Typst serif font' },
      { label: 'Inter', detail: 'Sans-serif UI & body font' },
      { label: 'JetBrains Mono', detail: 'Monospace code font' }
    ]
  },

  detectContext: function(rawSource, offset) {
    var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    var beforeOnLine = rawSource.slice(lineStart, offset);

    // 1. Check if inside $...$ math mode on current line
    var dollarCount = 0;
    var lastDollarIdx = -1;
    for (var i = 0; i < beforeOnLine.length; i++) {
      if (beforeOnLine[i] === '$' && (i === 0 || beforeOnLine[i - 1] !== '\\')) {
        dollarCount++;
        lastDollarIdx = i;
      }
    }
    if (dollarCount % 2 === 1) {
      var mathPrefix = beforeOnLine.slice(lastDollarIdx + 1);
      var quoteCount = (mathPrefix.match(/"/g) || []).length;
      if (quoteCount % 2 === 1) {
        return { mode: 'math-quoted' }; // Suppress symbol completions inside quoted math text
      }
      var mIdent = mathPrefix.match(/([a-zA-Z_][a-zA-Z0-9_-]*)$/);
      return {
        mode: 'math',
        query: mIdent ? mIdent[1] : '',
        tokenStart: offset - (mIdent ? mIdent[1].length : 0),
        tokenEnd: offset
      };
    }

    // 2. Check if inside quoted string parameter e.g. style: "..." or #image("...") or #import "@preview/..."
    var importQuote = beforeOnLine.match(/#import\s+"([^"]*)$/);
    if (importQuote) {
      return {
        mode: 'quote-import',
        query: importQuote[1],
        tokenStart: offset - importQuote[1].length,
        tokenEnd: offset
      };
    }

    var imageQuote = beforeOnLine.match(/#?image\(\s*"([^"]*)$/);
    if (imageQuote) {
      return {
        mode: 'quote-image',
        query: imageQuote[1],
        tokenStart: offset - imageQuote[1].length,
        tokenEnd: offset
      };
    }

    var namedParamQuote = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*"([^"]*)$/);
    if (namedParamQuote) {
      return {
        mode: 'quote-param',
        paramName: namedParamQuote[1],
        query: namedParamQuote[2],
        tokenStart: offset - namedParamQuote[2].length,
        tokenEnd: offset
      };
    }

    // 3. Check if in #code call or inside function arguments
    var hashMatch = beforeOnLine.match(/#([a-zA-Z_][a-zA-Z0-9_-]*)?$/);
    if (hashMatch) {
      var q = hashMatch[1] || '';
      return {
        mode: 'code',
        query: q,
        tokenStart: offset - q.length,
        tokenEnd: offset
      };
    }

    return null;
  },

  getCompletions: function(rawSource, cursorOffset, scope) {
    var ctx = this.detectContext(rawSource, cursorOffset);
    if (!ctx || ctx.mode === 'math-quoted') return null;

    var q = (ctx.query || '').toLowerCase();
    var items = [];

    if (ctx.mode === 'quote-param') {
      var candidates = this.quotedParamValues[ctx.paramName] || [];
      for (var i = 0; i < candidates.length; i++) {
        var c = candidates[i];
        if (!q || c.label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: ctx.paramName + ': "…"',
            label: '"' + c.label + '"',
            kind: 'str',
            insert: c.label,
            detail: c.detail,
            tokenStart: ctx.tokenStart,
            tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'quote-image') {
      var imgs = TypstVFS.getImageFiles();
      for (var im = 0; im < imgs.length; im++) {
        var fName = imgs[im];
        if (!q || fName.toLowerCase().indexOf(q) !== -1) {
          items.push({
            modeLabel: '#image("…")',
            label: fName,
            kind: 'img',
            insert: fName,
            detail: 'Workspace image',
            tokenStart: ctx.tokenStart,
            tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'quote-import') {
      var pkgs = TypstUniverseRegistry.search(q);
      for (var p = 0; p < Math.min(10, pkgs.length); p++) {
        var pkg = pkgs[p];
        items.push({
          modeLabel: 'Typst Universe',
          label: pkg.spec,
          kind: 'pkg',
          insert: pkg.spec,
          detail: pkg.description,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd
        });
      }
      return items;
    }

    if (ctx.mode === 'math') {
      if (!q) return null;
      // Scope math functions first
      if (scope && scope.fns) {
        var fnNames = Object.keys(scope.fns);
        for (var f = 0; f < fnNames.length; f++) {
          var fn = fnNames[f];
          if (fn.toLowerCase().indexOf(q) === 0) {
            items.push({
              modeLabel: 'Math Mode ($…$)',
              label: fn + '(' + scope.fns[fn].params.join(', ') + ')',
              kind: 'fn',
              insert: fn + '()',
              cursorBack: 1,
              detail: scope.fns[fn].body,
              tokenStart: ctx.tokenStart,
              tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
      for (var m = 0; m < this.mathEntries.length; m++) {
        var me = this.mathEntries[m];
        if (me.label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: 'Math Mode ($…$)',
            label: me.label,
            kind: me.kind,
            insert: me.insert,
            cursorBack: me.cursorBack || 0,
            detail: me.detail,
            tokenStart: ctx.tokenStart,
            tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items.slice(0, 10);
    }

    if (ctx.mode === 'code') {
      // Scope variables
      if (scope && scope.vars) {
        var vNames = Object.keys(scope.vars);
        for (var v = 0; v < vNames.length; v++) {
          var vn = vNames[v];
          if (!q || vn.toLowerCase().indexOf(q) === 0) {
            var valObj = scope.vars[vn];
            items.push({
              modeLabel: 'Typst Code (#)',
              label: vn,
              kind: 'var',
              insert: vn,
              detail: String(valObj.value !== undefined ? valObj.value : valObj.css),
              tokenStart: ctx.tokenStart,
              tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
      // Scope functions
      if (scope && scope.fns) {
        var fns = Object.keys(scope.fns);
        for (var k = 0; k < fns.length; k++) {
          var fnName = fns[k];
          if (!q || fnName.toLowerCase().indexOf(q) === 0) {
            items.push({
              modeLabel: 'Typst Code (#)',
              label: fnName + '(' + scope.fns[fnName].params.join(', ') + ')',
              kind: 'fn',
              insert: fnName + '()',
              cursorBack: 1,
              detail: scope.fns[fnName].body,
              tokenStart: ctx.tokenStart,
              tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
      for (var b = 0; b < this.codeEntries.length; b++) {
        var ce = this.codeEntries[b];
        if (!q || ce.label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: 'Typst Code (#)',
            label: ce.label,
            kind: ce.kind,
            insert: ce.insert,
            cursorBack: ce.cursorBack || 0,
            detail: ce.detail,
            tokenStart: ctx.tokenStart,
            tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items.slice(0, 10);
    }

    return null;
  }
};

export { TypstCompletionEngine };

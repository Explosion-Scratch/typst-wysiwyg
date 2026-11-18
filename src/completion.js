import { EditorConfig } from './config.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstScopeEvaluator } from './scope.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { fileUriFor, offsetToPosition, positionToOffset } from './tinymist/client.js';
import { initTinymistLsp, getTinymistLsp } from './tinymist/lsp-transport.js';

const LSP_KIND_MAP = {
  1: 'txt',
  2: 'fn',
  3: 'fn',
  4: 'fn',
  5: 'fld',
  6: 'var',
  7: 'cls',
  8: 'iface',
  9: 'mod',
  10: 'prop',
  11: 'unit',
  12: 'val',
  13: 'enum',
  14: 'kw',
  15: 'snip',
  16: 'col',
  17: 'file',
  18: 'ref',
  19: 'dir',
  21: 'sym',
};

const WYSIWYG_TO_LSP_KIND = {
  var: 6,
  fn: 3,
  val: 12,
  pkg: 9,
  file: 17,
  ref: 18,
  kw: 14,
  txt: 1,
};

const PARAM_VALUE_OPTIONS = {
  style: [
    { label: '"normal"', insert: 'normal', quotedInsert: 'normal', detail: 'Upright text style' },
    { label: '"italic"', insert: 'italic', quotedInsert: 'italic', detail: 'Italic text style' },
    { label: '"oblique"', insert: 'oblique', quotedInsert: 'oblique', detail: 'Slanted oblique text style' },
  ],
  weight: [
    { label: '"thin"', insert: 'thin', quotedInsert: 'thin', detail: 'Weight 100' },
    { label: '"extralight"', insert: 'extralight', quotedInsert: 'extralight', detail: 'Weight 200' },
    { label: '"light"', insert: 'light', quotedInsert: 'light', detail: 'Weight 300' },
    { label: '"regular"', insert: 'regular', quotedInsert: 'regular', detail: 'Weight 400' },
    { label: '"medium"', insert: 'medium', quotedInsert: 'medium', detail: 'Weight 500' },
    { label: '"semibold"', insert: 'semibold', quotedInsert: 'semibold', detail: 'Weight 600' },
    { label: '"bold"', insert: 'bold', quotedInsert: 'bold', detail: 'Weight 700' },
    { label: '"extrabold"', insert: 'extrabold', quotedInsert: 'extrabold', detail: 'Weight 800' },
    { label: '"black"', insert: 'black', quotedInsert: 'black', detail: 'Weight 900' },
  ],
  shape: [
    { label: 'circle', insert: 'circle', detail: 'Circular node shape' },
    { label: 'rect', insert: 'rect', detail: 'Rectangular node shape' },
    { label: 'ellipse', insert: 'ellipse', detail: 'Elliptical node shape' },
    { label: 'diamond', insert: 'diamond', detail: 'Diamond node shape' },
    { label: 'triangle', insert: 'triangle', detail: 'Triangular node shape' },
    { label: 'hexagon', insert: 'hexagon', detail: 'Hexagonal node shape' },
    { label: 'octagon', insert: 'octagon', detail: 'Octagonal node shape' },
    { label: 'pill', insert: 'pill', detail: 'Rounded pill shape' },
    { label: 'parallelogram', insert: 'parallelogram', detail: 'Parallelogram shape' },
    { label: 'house', insert: 'house', detail: 'House shape' },
    { label: 'chevron', insert: 'chevron', detail: 'Chevron shape' },
  ],
  align: [
    { label: 'left', insert: 'left', detail: 'Align left' },
    { label: 'center', insert: 'center', detail: 'Align center' },
    { label: 'right', insert: 'right', detail: 'Align right' },
    { label: 'top', insert: 'top', detail: 'Align top' },
    { label: 'bottom', insert: 'bottom', detail: 'Align bottom' },
    { label: 'horizon', insert: 'horizon', detail: 'Vertically centered' },
  ],
  alignment: [
    { label: 'left', insert: 'left', detail: 'Align left' },
    { label: 'center', insert: 'center', detail: 'Align center' },
    { label: 'right', insert: 'right', detail: 'Align right' },
  ],
  justify: [
    { label: 'true', insert: 'true', detail: 'Enable text justification' },
    { label: 'false', insert: 'false', detail: 'Disable text justification' },
  ],
  breakable: [
    { label: 'true', insert: 'true', detail: 'Allow breaking across pages' },
    { label: 'false', insert: 'false', detail: 'Keep together on one page' },
  ],
  reflow: [
    { label: 'true', insert: 'true', detail: 'Reflow surrounding layout' },
    { label: 'false', insert: 'false', detail: 'Keep original layout bounds' },
  ],
  paper: [
    { label: '"a4"', insert: 'a4', quotedInsert: 'a4', detail: '210 × 297 mm' },
    { label: '"us-letter"', insert: 'us-letter', quotedInsert: 'us-letter', detail: '8.5 × 11 in' },
    { label: '"a5"', insert: 'a5', quotedInsert: 'a5', detail: '148 × 210 mm' },
    { label: '"legal"', insert: 'legal', quotedInsert: 'legal', detail: '8.5 × 14 in' },
  ],
  numbering: [
    { label: '"1."', insert: '1.', quotedInsert: '1.', detail: 'Decimal numbering' },
    { label: '"1.1"', insert: '1.1', quotedInsert: '1.1', detail: 'Hierarchical numbering' },
    { label: '"(1)"', insert: '(1)', quotedInsert: '(1)', detail: 'Parenthesized numbering' },
    { label: '"I."', insert: 'I.', quotedInsert: 'I.', detail: 'Roman numerals' },
    { label: 'none', insert: 'none', detail: 'No numbering' },
  ],
  dir: [
    { label: 'ltr', insert: 'ltr', detail: 'Left to right' },
    { label: 'rtl', insert: 'rtl', detail: 'Right to left' },
    { label: 'ttb', insert: 'ttb', detail: 'Top to bottom' },
    { label: 'btt', insert: 'btt', detail: 'Bottom to top' },
  ],
  fill: [
    { label: 'none', insert: 'none', detail: 'Transparent / no fill' },
    { label: 'white', insert: 'white', detail: 'White color' },
    { label: 'black', insert: 'black', detail: 'Black color' },
    { label: 'rgb("#")', insert: 'rgb("#")', detail: 'Hex RGB color' },
    { label: 'luma(240)', insert: 'luma(240)', detail: 'Grayscale luma' },
  ],
  stroke: [
    { label: 'none', insert: 'none', detail: 'No stroke' },
    { label: '0.5pt + black', insert: '0.5pt + black', detail: 'Thin black border' },
    { label: '1pt + gray', insert: '1pt + gray', detail: '1pt gray border' },
  ],
};

const MARKUP_PRIORITY = new Map([
  ['table', 1], ['figure', 2], ['image', 3], ['rect', 4], ['align', 5],
  ['text', 6], ['emph', 7], ['strong', 8], ['underline', 9], ['strike', 10],
  ['highlight', 11], ['footnote', 12], ['outline', 13], ['pagebreak', 14],
  ['v', 15], ['h', 16], ['line', 17], ['quote', 18], ['columns', 19],
  ['link', 20], ['ref', 21], ['cite', 22], ['block', 23], ['box', 24],
  ['set', 25], ['let', 26], ['show', 27], ['import', 28],
]);

function parseSnippetText(rawInsert) {
  const str = String(rawInsert || '');
  let cursorBack = 0;
  let cleaned = '';
  let firstStopIdx = -1;
  let i = 0;

  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length && (str[i + 1] === '$' || str[i + 1] === '}')) {
      cleaned += str[i + 1];
      i += 2;
      continue;
    }
    if (str[i] === '$') {
      const braceMatch = str.slice(i).match(/^\$\{(\d+)(?::([^}]*))?\}/);
      if (braceMatch) {
        const placeholder = braceMatch[2] || '';
        if (firstStopIdx === -1) firstStopIdx = cleaned.length + placeholder.length;
        cleaned += placeholder;
        i += braceMatch[0].length;
        continue;
      }
      const simpleMatch = str.slice(i).match(/^\$(\d+)/);
      if (simpleMatch) {
        if (firstStopIdx === -1) firstStopIdx = cleaned.length;
        i += simpleMatch[0].length;
        continue;
      }
    }
    cleaned += str[i];
    i++;
  }

  if (firstStopIdx !== -1 && firstStopIdx <= cleaned.length) {
    cursorBack = cleaned.length - firstStopIdx;
  }
  return { text: cleaned, cursorBack };
}

function formatDocumentation(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  if (typeof doc.value === 'string') return doc.value;
  return '';
}

function isInsideCodeRegion(rawSource, offset) {
  const before = rawSource.slice(0, offset);
  let dp = 0;
  let db = 0;
  let dbrace = 0;
  let inQ = null;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (inQ) {
      if (ch === '\\') { i++; continue; }
      if (ch === inQ) inQ = null;
      continue;
    }
    if (ch === '/' && before[i + 1] === '/') {
      const nl = before.indexOf('\n', i + 2);
      if (nl === -1) return false;
      i = nl;
      continue;
    }
    if (ch === '"') inQ = '"';
    else if (ch === '(') dp++;
    else if (ch === ')') dp = Math.max(0, dp - 1);
    else if (ch === '[') db++;
    else if (ch === ']') db = Math.max(0, db - 1);
    else if (ch === '{') dbrace++;
    else if (ch === '}') dbrace = Math.max(0, dbrace - 1);
  }
  if (dbrace > 0 || dp > 0) return true;
  const lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const lineBefore = rawSource.slice(lineStart, offset).trimStart();
  return /^#(let|set|show|import|include|if|for|while)\b/.test(lineBefore);
}

function collectLocalSymbols(rawSource, cursorOffset, scope) {
  const vars = [];
  const fns = [];
  const labels = [];
  const seenVar = new Set();
  const seenFn = new Set();
  const seenLbl = new Set();

  const builtinColors = TypstScopeEvaluator.namedColors || {};
  if (scope && scope.vars) {
    const keys = Object.keys(scope.vars);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (Object.prototype.hasOwnProperty.call(builtinColors, k)) continue;
      if (!seenVar.has(k)) {
        seenVar.add(k);
        const val = scope.vars[k];
        const detail = val?.value !== undefined ? String(val.value) : (val?.hex || val?.css || 'local variable');
        vars.push({ name: k, kind: 'var', detail });
      }
    }
  }
  if (scope && scope.fns) {
    const fKeys = Object.keys(scope.fns);
    for (let i = 0; i < fKeys.length; i++) {
      const fn = fKeys[i];
      if (!seenFn.has(fn)) {
        seenFn.add(fn);
        const fObj = scope.fns[fn];
        const sig = fn + '(' + (fObj?.params || []).join(', ') + ')';
        fns.push({ name: fn, kind: 'fn', detail: sig, params: fObj?.params || [] });
      }
    }
  }

  const sliceBefore = rawSource.slice(0, cursorOffset);
  const letFnRe = /(?:^|[\s;{])#?let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(([^)]*)\)\s*=/g;
  let m;
  while ((m = letFnRe.exec(sliceBefore)) !== null) {
    const fnName = m[1];
    if (!seenFn.has(fnName)) {
      seenFn.add(fnName);
      const pList = m[2].split(',').map((s) => s.trim()).filter(Boolean);
      fns.push({ name: fnName, kind: 'fn', detail: fnName + '(' + pList.join(', ') + ')', params: pList });
    }
  }

  const letVarRe = /(?:^|[\s;{])#?let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*([^\n;]+)/g;
  while ((m = letVarRe.exec(sliceBefore)) !== null) {
    const vName = m[1];
    if (!seenVar.has(vName) && !seenFn.has(vName)) {
      seenVar.add(vName);
      vars.push({ name: vName, kind: 'var', detail: m[2].trim().slice(0, 48) });
    }
  }

  const lambdaRe = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=>/g;
  while ((m = lambdaRe.exec(sliceBefore)) !== null) {
    if (!seenVar.has(m[1])) {
      seenVar.add(m[1]);
      vars.push({ name: m[1], kind: 'var', detail: 'closure parameter' });
    }
  }

  const forRe = /\bfor\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s+in\b/g;
  while ((m = forRe.exec(sliceBefore)) !== null) {
    if (!seenVar.has(m[1])) {
      seenVar.add(m[1]);
      vars.push({ name: m[1], kind: 'var', detail: 'loop variable' });
    }
  }

  const labelRe = /<([a-zA-Z_][a-zA-Z0-9_:-]*)>/g;
  while ((m = labelRe.exec(rawSource)) !== null) {
    if (!seenLbl.has(m[1])) {
      seenLbl.add(m[1]);
      labels.push(m[1]);
    }
  }

  return { vars, fns, labels };
}

var TypstCompletionEngine = {
  onAsyncUpdate: null,
  onDiagnosticsUpdate: null,

  _bootstrapped: false,
  _bootstrapPromise: null,
  _lspDiagnosticsByUri: new Map(),

  _lastCompletionKey: null,
  _lastCompletionResult: [],
  _pendingCompletionKey: null,
  _pendingAutoOpen: false,
  _lastSignatureHelp: null,
  _resolvedCache: new Map(),

  isReady: function() {
    const lsp = getTinymistLsp();
    return Boolean(lsp && lsp.isReady() && this._bootstrapped);
  },

  getDiagnostics: function(fileName) {
    const uri = fileUriFor(fileName || TypstVFS.activeFile);
    return this._lspDiagnosticsByUri.get(uri) || [];
  },

  getLastError: function() {
    const lsp = getTinymistLsp();
    return lsp ? lsp.getLastError() : null;
  },

  bootstrapFromWasm: function(compilerVersion) {
    if (this._bootstrapPromise) return this._bootstrapPromise;
    var self = this;

    const lsp = initTinymistLsp({
      compilerVersion,
      completionEnricher: function(rawResult, fullText, globalOffset) {
        return self._enrichCmLspCompletion(rawResult, fullText, globalOffset);
      },
      resolveHandler: function(item) {
        return item;
      },
      onDiagnostics: function(params) {
        const uri = params?.uri || fileUriFor(TypstVFS.activeFile);
        const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
        const mapped = diags.map(function(d) {
          return {
            severity: d.severity === 1 ? 'error' : (d.severity === 2 ? 'warning' : 'info'),
            source: d.source || 'tinymist',
            message: d.message || '',
            range: d.range || null,
            uri,
          };
        });
        self._lspDiagnosticsByUri.set(uri, mapped);
        const activeUri = fileUriFor(TypstVFS.activeFile);
        if (uri === activeUri && self.onDiagnosticsUpdate) {
          self.onDiagnosticsUpdate(mapped);
        }
      },
      onError: function() {
        if (self.onDiagnosticsUpdate) {
          self.onDiagnosticsUpdate(self.getDiagnostics());
        }
      },
    });

    this._bootstrapPromise = lsp.ready.then(function() {
      self._bootstrapped = true;
      if (self.onAsyncUpdate) self.onAsyncUpdate(false);
      return true;
    }).catch(function() {
      return false;
    });

    return this._bootstrapPromise;
  },

  syncAllWorkspaceFiles: async function() {
    const lsp = getTinymistLsp();
    if (!lsp) return;
    await lsp.syncAllWorkspaceFiles();
  },

  syncDocument: async function(rawSource, fileName) {
    const lsp = getTinymistLsp();
    if (!lsp) return 0;
    const uri = fileUriFor(fileName || TypstVFS.activeFile);
    return await lsp.syncDocument(uri, rawSource);
  },

  detectContext: function(rawSource, offset) {
    var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    var lineEnd = rawSource.indexOf('\n', offset);
    if (lineEnd === -1) lineEnd = rawSource.length;

    var beforeOnLine = rawSource.slice(lineStart, offset);
    var afterOnLine = rawSource.slice(offset, lineEnd);
    var beforeAll = rawSource.slice(Math.max(0, offset - 400), offset);

    var trailingWordMatch = afterOnLine.match(/^([a-zA-Z0-9_-]+)/);
    var trailingWord = trailingWordMatch ? trailingWordMatch[1] : '';
    var isMidToken = trailingWord.length > 0;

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
      if (((mathPrefix.match(/"/g) || []).length % 2) === 1) return { mode: 'math-quoted' };
      var mIdent = mathPrefix.match(/([a-zA-Z_][a-zA-Z0-9_.:-]*)$/);
      return {
        mode: 'math',
        query: isMidToken ? '' : (mIdent ? mIdent[1] : ''),
        triggerCharacter: mIdent ? null : '$',
        midToken: isMidToken,
        tokenStart: offset - (mIdent ? mIdent[1].length : 0),
        tokenEnd: offset + trailingWord.length,
      };
    }

    var atRef = beforeOnLine.match(/@([a-zA-Z0-9_:-]*)$/);
    if (atRef) {
      return {
        mode: 'label-ref',
        query: isMidToken ? '' : atRef[1],
        triggerCharacter: atRef[1] ? null : '@',
        midToken: isMidToken,
        tokenStart: offset - atRef[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }
    var labelOpen = beforeAll.match(/<([a-zA-Z0-9_:-]*)$/);
    if (labelOpen && /#ref\s*\($/.test(beforeAll.slice(0, beforeAll.length - labelOpen[0].length))) {
      return {
        mode: 'label-ref',
        query: isMidToken ? '' : labelOpen[1],
        triggerCharacter: labelOpen[1] ? null : '<',
        midToken: isMidToken,
        tokenStart: offset - labelOpen[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var importQuote = beforeOnLine.match(/#import\s+"([^"]*)$/);
    if (importQuote) {
      var afterImportQ = afterOnLine.match(/^([^"\n]*)/);
      var importTrail = afterImportQ ? afterImportQ[1] : '';
      return {
        mode: 'quote-import',
        query: importTrail ? '' : importQuote[1],
        triggerCharacter: importQuote[1] ? null : '"',
        midToken: importTrail.length > 0,
        tokenStart: offset - importQuote[1].length,
        tokenEnd: offset + importTrail.length,
      };
    }
    var imageQuote = beforeOnLine.match(/#?image\(\s*"([^"]*)$/);
    if (imageQuote) {
      var afterImgQ = afterOnLine.match(/^([^"\n]*)/);
      var imgTrail = afterImgQ ? afterImgQ[1] : '';
      return {
        mode: 'quote-image',
        query: imgTrail ? '' : imageQuote[1],
        triggerCharacter: imageQuote[1] ? null : '"',
        midToken: imgTrail.length > 0,
        tokenStart: offset - imageQuote[1].length,
        tokenEnd: offset + imgTrail.length,
      };
    }
    var namedParamQuote = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*"([^"]*)$/);
    if (namedParamQuote) {
      var afterParamQ = afterOnLine.match(/^([a-zA-Z0-9_.-]*)/);
      var paramTrail = afterParamQ ? afterParamQ[1] : '';
      return {
        mode: 'quote-param',
        paramName: namedParamQuote[1],
        query: paramTrail ? '' : namedParamQuote[2],
        triggerCharacter: namedParamQuote[2] ? null : '"',
        midToken: paramTrail.length > 0,
        inCall: true,
        tokenStart: offset - namedParamQuote[2].length,
        tokenEnd: offset + paramTrail.length,
      };
    }

    var parenDepth = 0;
    var lastCommaOrParen = -1;
    for (var p = beforeAll.length - 1; p >= 0; p--) {
      var ch = beforeAll[p];
      if (ch === ')') parenDepth++;
      else if (ch === '(') {
        if (parenDepth === 0) { lastCommaOrParen = p; break; }
        parenDepth--;
      } else if (ch === ',' && parenDepth === 0) {
        lastCommaOrParen = p;
        break;
      }
    }
    if (lastCommaOrParen !== -1) {
      var inside = beforeAll.slice(lastCommaOrParen + 1);
      var insideTrim = inside.trimStart();
      if (inside.indexOf('\n\n') === -1 && inside.length < 220) {
        var fnMatch = beforeAll.slice(0, lastCommaOrParen + 1).match(/([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\($/);
        var colonPos = inside.lastIndexOf(':');
        if (colonPos !== -1 && /^[a-zA-Z_][a-zA-Z0-9_-]*\s*:\s*[a-zA-Z0-9_"-]*$/.test(insideTrim)) {
          var pvName = inside.slice(0, colonPos).trim();
          var pvQuery = (inside.slice(colonPos + 1).match(/([a-zA-Z0-9_"-]*)$/) || ['', ''])[1];
          var pvTokenStart = pvQuery ? offset - pvQuery.length : offset;
          return {
            mode: 'param-value',
            fnName: fnMatch ? fnMatch[1] : null,
            paramName: pvName,
            query: isMidToken ? '' : pvQuery,
            triggerCharacter: pvQuery ? null : ':',
            midToken: isMidToken,
            inCall: true,
            tokenStart: pvTokenStart,
            tokenEnd: offset + trailingWord.length,
          };
        }
        var pnIdent = inside.match(/([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
        if (pnIdent && !/:\s*\S+\s+\S+$/.test(insideTrim)) {
          return {
            mode: 'param-name',
            fnName: fnMatch ? fnMatch[1] : null,
            query: isMidToken ? '' : pnIdent[1],
            midToken: isMidToken,
            inCall: true,
            tokenStart: offset - pnIdent[1].length,
            tokenEnd: offset + trailingWord.length,
          };
        }
        if (insideTrim === '' && (beforeAll[lastCommaOrParen] === '(' || beforeAll[lastCommaOrParen] === ',')) {
          return {
            mode: 'call-open',
            fnName: fnMatch ? fnMatch[1] : null,
            query: '',
            inCall: true,
            midToken: isMidToken,
            triggerCharacter: beforeAll[lastCommaOrParen],
            tokenStart: offset,
            tokenEnd: offset + trailingWord.length,
          };
        }
      }
    }

    var setTarget = beforeOnLine.match(/#(?:set|show)\s+([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
    if (setTarget) {
      return {
        mode: 'code',
        query: isMidToken ? '' : setTarget[1],
        midToken: isMidToken,
        tokenStart: offset - setTarget[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var dotAccess = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*)$/);
    if (dotAccess) {
      return {
        mode: 'code',
        query: isMidToken ? '' : dotAccess[1],
        triggerCharacter: dotAccess[1].endsWith('.') ? '.' : null,
        midToken: isMidToken,
        tokenStart: offset - dotAccess[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var hashMatch = beforeOnLine.match(/#([a-zA-Z0-9_.-]*)$/);
    if (hashMatch) {
      var q = hashMatch[1] || '';
      return {
        mode: 'code',
        query: isMidToken ? '' : q,
        triggerCharacter: q === '' ? '#' : null,
        midToken: isMidToken,
        tokenStart: offset - q.length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    if (isInsideCodeRegion(rawSource, offset)) {
      var bareIdent = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)$/);
      if (bareIdent) {
        return {
          mode: 'code-ident',
          query: isMidToken ? '' : bareIdent[1],
          midToken: isMidToken,
          tokenStart: offset - bareIdent[1].length,
          tokenEnd: offset + trailingWord.length,
        };
      }
    }

    return null;
  },

  _enrichCmLspCompletion: function(rawResult, rawSource, cursorOffset) {
    const ctx = this.detectContext(rawSource, cursorOffset);
    if (ctx && ctx.mode === 'math-quoted') {
      return { isIncomplete: false, items: [] };
    }
    const activeCtx = ctx || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };

    const rawList = Array.isArray(rawResult) ? rawResult : (Array.isArray(rawResult?.items) ? rawResult.items : []);
    const isIncomplete = Boolean(!Array.isArray(rawResult) && rawResult?.isIncomplete);
    const isCodeRegion = isInsideCodeRegion(rawSource, cursorOffset);
    const compiledScope = TypstBidirectionalTranspiler.compile(rawSource, [cursorOffset]).scope;
    const locals = collectLocalSymbols(rawSource, cursorOffset, compiledScope);

    const localNames = new Set([
      ...locals.vars.map((v) => v.name),
      ...locals.fns.map((f) => f.name),
    ]);

    const itemsByKey = new Map();
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || !it.label) continue;
      const baseLabel = String(it.label).replace(/^#/, '');
      let prioPrefix = '2_';
      if (localNames.has(baseLabel)) {
        prioPrefix = '0_';
      } else if (!isCodeRegion && (activeCtx.mode === 'code' || activeCtx.mode === 'manual')) {
        const mRank = MARKUP_PRIORITY.get(baseLabel);
        if (mRank !== undefined) {
          prioPrefix = '1_' + String(mRank).padStart(3, '0') + '_';
        }
      }
      const enrichedItem = {
        ...it,
        sortText: prioPrefix + String(it.sortText || it.label),
      };
      itemsByKey.set(baseLabel, enrichedItem);
    }

    const tokenRange = {
      start: offsetToPosition(rawSource, activeCtx.tokenStart),
      end: offsetToPosition(rawSource, activeCtx.tokenEnd),
    };

    const addSynthetic = (label, kindName, insertText, detail, sortKey, isSnippet) => {
      if (itemsByKey.has(label)) return;
      itemsByKey.set(label, {
        label,
        kind: WYSIWYG_TO_LSP_KIND[kindName] || 1,
        detail,
        insertText,
        insertTextFormat: isSnippet ? 2 : 1,
        filterText: label,
        sortText: sortKey,
        textEdit: { range: tokenRange, newText: insertText },
        data: { __synthetic: true },
      });
    };

    if (activeCtx.mode === 'param-value' || activeCtx.mode === 'quote-param') {
      const pName = (activeCtx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = activeCtx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = activeCtx.mode === 'quote-param' ? insertStr : opt.label;
        addSynthetic(labelStr, 'val', insertStr, opt.detail || '', '0_' + String(i).padStart(3, '0'), false);
      }
    }

    if (activeCtx.mode !== 'quote-import' && activeCtx.mode !== 'quote-image' && activeCtx.mode !== 'label-ref') {
      const needsHash = activeCtx.mode === 'manual' && !isCodeRegion;
      for (let v = 0; v < locals.vars.length; v++) {
        const lv = locals.vars[v];
        addSynthetic(lv.name, 'var', (needsHash ? '#' : '') + lv.name, lv.detail, '0_0_' + lv.name, false);
      }
      for (let f = 0; f < locals.fns.length; f++) {
        const lf = locals.fns[f];
        addSynthetic(lf.name, 'fn', (needsHash ? '#' : '') + lf.name + '($1)', lf.detail, '0_1_' + lf.name, true);
      }
    }

    if (activeCtx.mode === 'quote-import') {
      const pkgs = TypstUniverseRegistry.search(activeCtx.query || '');
      for (let i = 0; i < Math.min(16, pkgs.length); i++) {
        addSynthetic(pkgs[i].spec, 'pkg', pkgs[i].spec, pkgs[i].description, '0_' + pkgs[i].spec, false);
      }
    }

    if (activeCtx.mode === 'quote-image') {
      const imgs = TypstVFS.getImageFiles();
      for (let i = 0; i < imgs.length; i++) {
        addSynthetic(imgs[i], 'file', imgs[i], 'Workspace image', '0_' + imgs[i], false);
      }
    }

    return {
      isIncomplete,
      items: Array.from(itemsByKey.values()),
    };
  },

  triggerManualCompletion: function(rawSource, cursorOffset, fileName, manual, allowAutoOpen) {
    var ctx = this.detectContext(rawSource, cursorOffset) || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };
    this._requestTinymistCompletion(rawSource, cursorOffset, ctx, fileName, true, true);
  },

  getCompletions: function(rawSource, cursorOffset, scope, fileName, manual, allowAutoOpen) {
    var ctx = this.detectContext(rawSource, cursorOffset);
    if (!manual && (!ctx || ctx.mode === 'math-quoted')) return null;

    if (!manual && ctx && ctx.midToken) {
      return null;
    }

    var activeCtx = ctx || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };

    if (!manual && activeCtx.mode === 'math' && !activeCtx.query) {
      return null;
    }
    if (!manual && activeCtx.mode === 'call-open') {
      return null;
    }

    const key = (fileName || TypstVFS.activeFile) + '@' + cursorOffset + ':' + rawSource.length + ':' + activeCtx.mode + ':' + (activeCtx.query || '');
    if (this._lastCompletionKey !== key) {
      this._requestTinymistCompletion(rawSource, cursorOffset, activeCtx, fileName, Boolean(manual), Boolean(allowAutoOpen || manual));
    } else if (allowAutoOpen || manual) {
      this._pendingAutoOpen = true;
    }

    const lspRaw = this._lastCompletionKey === key ? this._lastCompletionResult.slice() : [];
    return this._mergeAndRankCompletions(lspRaw, rawSource, cursorOffset, scope, activeCtx);
  },

  _mergeAndRankCompletions: function(lspItems, rawSource, cursorOffset, scope, ctx) {
    const q = (ctx.query || '').toLowerCase();
    const isCodeRegion = isInsideCodeRegion(rawSource, cursorOffset);
    const locals = collectLocalSymbols(rawSource, cursorOffset, scope);
    const byKey = new Map();

    const putCandidate = (cand, preferNew) => {
      const cleanLabel = String(cand.label || '').replace(/^#/, '');
      const k = cleanLabel + ':' + cand.kind;
      const existing = byKey.get(k);
      if (!existing) {
        byKey.set(k, cand);
      } else if (preferNew) {
        byKey.set(k, {
          ...cand,
          priority: Math.min(existing.priority, cand.priority),
          modeLabel: existing.modeLabel || cand.modeLabel,
        });
      }
    };

    if (ctx.mode === 'param-value' || ctx.mode === 'quote-param') {
      const pName = (ctx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = ctx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = ctx.mode === 'quote-param' ? insertStr : opt.label;
        if (q && !labelStr.toLowerCase().includes(q) && !insertStr.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: (ctx.paramName || 'parameter') + ' options',
          label: labelStr,
          kind: 'val',
          insert: insertStr,
          cursorBack: 0,
          detail: opt.detail || '',
          priority: 1,
          sortText: String(i).padStart(3, '0'),
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode !== 'quote-import' && ctx.mode !== 'quote-image' && ctx.mode !== 'label-ref') {
      const needsHash = ctx.mode === 'manual' && !isCodeRegion;
      for (let v = 0; v < locals.vars.length; v++) {
        const lv = locals.vars[v];
        if (q && !lv.name.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Local Scope',
          label: lv.name,
          kind: 'var',
          insert: (needsHash ? '#' : '') + lv.name,
          cursorBack: 0,
          detail: lv.detail,
          priority: 0,
          sortText: '0_' + lv.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
      for (let f = 0; f < locals.fns.length; f++) {
        const lf = locals.fns[f];
        if (q && !lf.name.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Local Scope',
          label: lf.name,
          kind: 'fn',
          insert: (needsHash ? '#' : '') + lf.name + '()',
          cursorBack: 1,
          detail: lf.detail,
          priority: 0,
          sortText: '1_' + lf.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode === 'label-ref') {
      for (let l = 0; l < locals.labels.length; l++) {
        const lbl = locals.labels[l];
        if (q && !lbl.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Labels',
          label: lbl,
          kind: 'ref',
          insert: lbl,
          cursorBack: 0,
          detail: 'Document label',
          priority: 0,
          sortText: '0_' + lbl,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    for (let i = 0; i < lspItems.length; i++) {
      const it = lspItems[i];
      const baseLabel = String(it.label).replace(/^#/, '');
      let prio = 2;
      if (locals.vars.some((v) => v.name === baseLabel) || locals.fns.some((f) => f.name === baseLabel)) {
        prio = 0;
      } else if (!isCodeRegion && (ctx.mode === 'code' || ctx.mode === 'manual')) {
        const mRank = MARKUP_PRIORITY.get(baseLabel);
        if (mRank !== undefined) {
          prio = 1;
        }
      }
      putCandidate({
        ...it,
        priority: prio,
        markupRank: MARKUP_PRIORITY.get(baseLabel) || 999,
      }, true);
    }

    if (ctx.mode === 'quote-import') {
      const pkgs = TypstUniverseRegistry.search(ctx.query || '');
      for (let i = 0; i < Math.min(12, pkgs.length); i++) {
        const pkg = pkgs[i];
        putCandidate({
          modeLabel: 'Typst Universe',
          label: pkg.spec,
          kind: 'pkg',
          insert: pkg.spec,
          cursorBack: 0,
          detail: pkg.description,
          priority: 3,
          sortText: pkg.spec,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode === 'quote-image') {
      const imgs = TypstVFS.getImageFiles();
      for (let i = 0; i < imgs.length; i++) {
        const fn = imgs[i];
        if (q && !fn.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Workspace Images',
          label: fn,
          kind: 'file',
          insert: fn,
          cursorBack: 0,
          detail: 'Workspace image',
          priority: 1,
          sortText: fn,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    const out = Array.from(byKey.values());
    out.sort(function(a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (q) {
        const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      if (a.priority === 1 && a.markupRank !== undefined && b.markupRank !== undefined && a.markupRank !== b.markupRank) {
        return a.markupRank - b.markupRank;
      }
      return String(a.sortText || a.label).localeCompare(String(b.sortText || b.label));
    });

    const capped = out.slice(0, 32);
    return capped.length ? capped : null;
  },

  getActiveSignatureHint: function() {
    return this._lastSignatureHelp;
  },

  _fetchTinymistCompletion: async function(rawSource, cursorOffset, ctx, fileName, manual) {
    const lsp = getTinymistLsp();
    if (!lsp || !lsp.isReady()) return { items: [], isIncomplete: false };

    const fName = fileName || TypstVFS.activeFile;
    const uri = fileUriFor(fName);
    await lsp.syncDocument(uri, rawSource);
    const pos = offsetToPosition(rawSource, cursorOffset);

    const caps = lsp.getCapabilities();
    const triggerCharacters = caps?.completionProvider?.triggerCharacters || [];
    const canUseTriggerChar = ctx.triggerCharacter && triggerCharacters.includes(ctx.triggerCharacter);
    const completionContext = manual
      ? { triggerKind: 1 }
      : canUseTriggerChar
        ? { triggerKind: 2, triggerCharacter: ctx.triggerCharacter }
        : { triggerKind: 1 };

    const reqs = [
      lsp.requestInternal('textDocument/completion', {
        textDocument: { uri },
        position: pos,
        context: completionContext,
      }),
    ];

    if (ctx.inCall && caps?.signatureHelpProvider) {
      reqs.push(
        lsp
          .requestInternal('textDocument/signatureHelp', {
            textDocument: { uri },
            position: pos,
            context: { triggerKind: 1, isRetrigger: false },
          })
          .catch(function() { return null; }),
      );
    }

    const [res, sigRes] = await Promise.all(reqs);

    if (sigRes && Array.isArray(sigRes.signatures) && sigRes.signatures.length > 0) {
      const activeSig = sigRes.signatures[sigRes.activeSignature || 0] || sigRes.signatures[0];
      this._lastSignatureHelp = {
        label: activeSig.label,
        activeParameter: sigRes.activeParameter ?? activeSig.activeParameter ?? 0,
        parameters: activeSig.parameters || [],
      };
    } else if (!ctx.inCall) {
      this._lastSignatureHelp = null;
    }

    const rawList = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
    const isIncomplete = Boolean(!Array.isArray(res) && res?.isIncomplete);
    return {
      items: this._normalizeLspItems(rawList, rawSource, ctx),
      isIncomplete,
    };
  },

  _requestTinymistCompletion: async function(rawSource, cursorOffset, ctx, fileName, manual, allowAutoOpen) {
    const lsp = getTinymistLsp();
    if (!lsp || !this._bootstrapped) return;
    const fName = fileName || TypstVFS.activeFile;
    const key = fName + '@' + cursorOffset + ':' + rawSource.length + ':' + ctx.mode + ':' + (ctx.query || '');

    this._pendingAutoOpen = Boolean(allowAutoOpen || manual);
    if (this._pendingCompletionKey === key) return;
    this._pendingCompletionKey = key;

    try {
      const res = await this._fetchTinymistCompletion(rawSource, cursorOffset, ctx, fName, manual);
      this._pendingCompletionKey = null;
      this._lastCompletionKey = key;
      this._lastCompletionResult = res.items;
      if (this.onAsyncUpdate) this.onAsyncUpdate(this._pendingAutoOpen);
    } catch (err) {
      this._pendingCompletionKey = null;
      if (err && (err.code === -32800 || err.code === -32801)) return;
    }
  },

  _normalizeLspItems: function(rawItems, rawSource, ctx) {
    const q = (ctx.query || '').toLowerCase();
    const out = [];
    const headerTitle = this._lastSignatureHelp?.label
      ? this._lastSignatureHelp.label
      : 'Tinymist LSP';

    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      if (!it || !it.label) continue;
      const label = String(it.label);
      const filterTarget = String(it.filterText || label).toLowerCase();
      if (q && !filterTarget.includes(q) && !label.toLowerCase().includes(q)) {
        continue;
      }

      let tokenStart = ctx.tokenStart;
      let tokenEnd = ctx.tokenEnd;
      let rawInsert = typeof it.insertText === 'string' ? it.insertText : label;

      if (it.textEdit) {
        if (it.textEdit.range && !ctx.midToken) {
          tokenStart = positionToOffset(rawSource, it.textEdit.range.start);
          tokenEnd = positionToOffset(rawSource, it.textEdit.range.end);
        }
        if (typeof it.textEdit.newText === 'string') {
          rawInsert = it.textEdit.newText;
        }
      }

      if (ctx.mode === 'code' && tokenStart > 0 && rawSource[tokenStart - 1] === '#' && rawInsert.startsWith('#')) {
        rawInsert = rawInsert.slice(1);
      } else if (ctx.mode === 'code' && rawSource[tokenStart] === '#' && !rawInsert.startsWith('#')) {
        tokenStart += 1;
      }

      if (ctx.mode === 'quote-param') {
        rawInsert = rawInsert.replace(/^"|"$/g, '');
      }

      const parsed = it.insertTextFormat === 2
        ? parseSnippetText(rawInsert)
        : { text: rawInsert, cursorBack: 0 };

      out.push({
        modeLabel: headerTitle,
        label,
        kind: LSP_KIND_MAP[it.kind] || 'fn',
        insert: parsed.text,
        cursorBack: parsed.cursorBack,
        detail: String(it.detail || '').slice(0, 160),
        documentation: formatDocumentation(it.documentation),
        sortText: it.sortText || label,
        tokenStart,
        tokenEnd,
        rawLspItem: it,
      });
    }

    return out;
  },

  resolveCompletionItem: async function(item) {
    const lsp = getTinymistLsp();
    if (!item?.rawLspItem || !lsp || !lsp.isReady() || !lsp.getCapabilities()?.completionProvider?.resolveProvider) {
      return item;
    }
    const cacheKey = item.label + ':' + (item.detail || '');
    if (this._resolvedCache.has(cacheKey)) {
      return this._resolvedCache.get(cacheKey);
    }
    try {
      const resolved = await lsp.requestInternal('completionItem/resolve', item.rawLspItem);
      if (resolved) {
        const docStr = formatDocumentation(resolved.documentation);
        item.detail = String(resolved.detail || item.detail || '').slice(0, 200);
        item.documentation = docStr || item.documentation || '';
        this._resolvedCache.set(cacheKey, item);
      }
    } catch (err) {
      console.warn('Tinymist completionItem/resolve failed:', err);
    }
    return item;
  },
};

export { TypstCompletionEngine };

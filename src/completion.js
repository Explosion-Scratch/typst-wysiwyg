import { EditorConfig } from './config.js';
import { snippet as cmSnippet, startCompletion } from '@codemirror/autocomplete';
import { showSignatureHelp } from '@codemirror/lsp-client';
import { classifyTypstOffset } from './typst-mode.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { ReferenceTargets } from './compile-refs.js';
import { TypstScopeEvaluator } from './scope.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { renderTypstMarkdownHtml } from './highlight.js';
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
const CM_KIND_MAP = {
  1: 'text',
  2: 'method',
  3: 'function',
  4: 'constructor',
  5: 'property',
  6: 'variable',
  7: 'class',
  8: 'interface',
  9: 'namespace',
  10: 'property',
  11: 'constant',
  12: 'constant',
  13: 'enum',
  14: 'keyword',
  15: 'keyword',     // Snippet
  16: 'constant',    // Color
  17: 'namespace',   // File
  18: 'variable',    // Reference
  19: 'namespace',   // Folder
  20: 'constant',
  21: 'constant',    // Constant / Symbol
  22: 'class',
  23: 'keyword',     // Event
  24: 'keyword',     // Operator
  25: 'type',        // TypeParameter
};

const POSITIONAL_CALL_OPTIONS = {
  align: [
    { label: 'left', insert: 'left', detail: 'Align left' },
    { label: 'center', insert: 'center', detail: 'Align horizontally centered' },
    { label: 'right', insert: 'right', detail: 'Align right' },
    { label: 'top', insert: 'top', detail: 'Align top' },
    { label: 'bottom', insert: 'bottom', detail: 'Align bottom' },
    { label: 'horizon', insert: 'horizon', detail: 'Align vertically centered' },
    { label: 'start', insert: 'start', detail: 'Start of reading direction' },
    { label: 'end', insert: 'end', detail: 'End of reading direction' },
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
function fuzzyScore(query, target) {
  const q = String(query || '').toLowerCase().replace(/^#/, '');
  if (!q) return 0;
  const t = String(target || '').toLowerCase().replace(/^#/, '');
  if (!t) return -1;
  if (t === q) return 10000;
  if (t.startsWith(q)) return 5000 + (100 - Math.min(99, t.length));

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++;
      consecutive++;
      score += 10 + consecutive * 12;
      if (ti === 0 || t[ti - 1] === '-' || t[ti - 1] === '_' || t[ti - 1] === '.') {
        score += 25;
      }
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score - (t.length - q.length) * 0.25 : -1;
}

function lspSnippetToCmTemplate(raw) {
  return String(raw || '')
    .replace(/\$\{0\}/g, '${}')
    .replace(/\$0\b/g, '${}')
    .replace(/\$(\d+)\b/g, '${$1}');
}


function isInsideCodeRegion(rawSource, offset) {
  return classifyTypstOffset(rawSource, offset).mode === 'code';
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

// Labels and bibliography keys for `@` / `<` reference completion.
// tinymist-web never compiles the document, so its own label and citation
// completion (which reads the compiled introspector) always comes back empty.
// Desktop tinymist offers every label in the project plus every entry of the
// bibliographies in use; this rebuilds that from the workspace sources.
const BIB_SKIP_TYPES = /^(comment|string|preamble)$/i;

function bibField(body, name) {
  const re = new RegExp('(?:^|[,\\s])' + name + '\\s*=\\s*(?:\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\w+))', 'i');
  const m = body.match(re);
  const v = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  return v.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

function parseBibEntries(text, fileName) {
  const out = [];
  if (/\.bib$/i.test(fileName)) {
    const re = /@([A-Za-z]+)\s*[{(]\s*([^,\s]+)\s*,/g;
    const starts = [];
    let m;
    while ((m = re.exec(text)) !== null) starts.push({ type: m[1], key: m[2], at: m.index, bodyAt: re.lastIndex });
    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      if (BIB_SKIP_TYPES.test(s.type)) continue;
      const body = text.slice(s.bodyAt, i + 1 < starts.length ? starts[i + 1].at : text.length);
      out.push({
        key: s.key,
        type: s.type.toLowerCase(),
        title: bibField(body, 'title'),
        author: bibField(body, 'author'),
        year: bibField(body, 'year') || bibField(body, 'date').slice(0, 4),
      });
    }
    return out;
  }
  // Hayagriva YAML: top-level `key:` entries with indented fields.
  const lines = text.split('\n');
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const top = line.match(/^([A-Za-z0-9_][^:\s]*)\s*:\s*$/);
    if (top) {
      cur = { key: top[1], type: '', title: '', author: '', year: '' };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const field = line.match(/^\s{1,4}(type|title|author|date)\s*:\s*(.+)$/);
    if (!field) continue;
    const val = field[2].replace(/^["'[]|["'\]]$/g, '').trim();
    if (field[1] === 'date') cur.year = val.slice(0, 4);
    else if (!cur[field[1]]) cur[field[1]] = val;
  }
  return out;
}

function describeCompiledLabel(l) {
  const kind = l.kind || 'label';
  const detail = l.text ? kind + ': ' + l.text : kind;
  const doc = [
    '**' + kind.charAt(0).toUpperCase() + kind.slice(1) + '**' + (l.level ? ' (level ' + l.level + ')' : '') + ' `<' + l.key + '>`',
    l.text || '',
  ].filter(Boolean).join('\n\n');
  return { key: l.key, detail: detail.slice(0, 64), doc };
}

function describeCitation(c) {
  const parts = [];
  if (c.title) parts.push('**' + c.title + '**');
  const byline = [c.author, c.year].filter(Boolean).join(', ');
  if (byline) parts.push(byline);
  parts.push('*' + [c.type, c.file].filter(Boolean).join(' · ') + '*');
  return { key: c.key, detail: (c.title || c.type || 'citation').slice(0, 64), doc: parts.join('\n\n') };
}

// Source scan, used only until the first compile of this file reports targets.
function scanSourceReferenceTargets(activeText, activeFile) {
  const sources = [];
  const files = TypstVFS.files || {};
  const names = Object.keys(files);
  for (let i = 0; i < names.length; i++) {
    const f = files[names[i]];
    if (!f || f.kind !== 'text' || typeof f.content !== 'string' || !/\.typ$/i.test(f.name || names[i])) continue;
    const name = f.name || names[i];
    sources.push({ name, text: name === activeFile ? activeText : f.content });
  }
  if (!sources.some((s) => s.name === activeFile)) sources.unshift({ name: activeFile, text: activeText });

  const labels = new Map();
  const bibPaths = [];
  for (let s = 0; s < sources.length; s++) {
    const { name, text } = sources[s];
    const labelRe = /<([A-Za-z_][\w:.-]*)>/g;
    let m;
    while ((m = labelRe.exec(text)) !== null) {
      const key = m[1].replace(/[.:-]+$/, '');
      if (!key || labels.has(key)) continue;
      const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
      const lineText = text.slice(lineStart, m.index).trim();
      const heading = lineText.match(/^(=+)\s*(.*)$/);
      let detail = 'label';
      if (heading) detail = 'heading: ' + heading[2].trim();
      else if (lineText.endsWith('$')) detail = 'equation';
      else if (/#figure\b/.test(lineText) || /^\]\s*\)?$/.test(lineText)) detail = 'figure';
      const doc = lineText ? '```typ\n' + lineText.slice(0, 120) + ' <' + key + '>\n```\n\n*' + name + '*' : '';
      labels.set(key, { key, detail: detail.slice(0, 64), doc });
    }
    const bibRe = /#?bibliography\s*\(([^)]*)\)/g;
    while ((m = bibRe.exec(text)) !== null) {
      const pathRe = /"([^"]+\.(?:bib|ya?ml))"/gi;
      let pm;
      while ((pm = pathRe.exec(m[1])) !== null) bibPaths.push({ path: pm[1], from: name });
    }
  }
  return { labels: Array.from(labels.values()), bibPaths };
}

// Labels and bibliography sources come from the latest compile of the active
// file (see compile-refs.js); bibliography entries are read from those files.
function collectReferenceTargets(activeText, activeFile) {
  const compiled = ReferenceTargets.get(activeFile);
  let labels;
  let bibPaths;
  if (compiled) {
    labels = compiled.labels.map(describeCompiledLabel);
    bibPaths = compiled.bibSources.map((path) => ({ path, from: activeFile }));
  } else {
    ({ labels, bibPaths } = scanSourceReferenceTargets(activeText, activeFile));
  }

  const citations = new Map();
  for (const { path, from } of bibPaths) {
    const entry = TypstVFS.getFile(path, from, true);
    if (!entry || typeof entry.content !== 'string') continue;
    const parsed = parseBibEntries(entry.content, path);
    for (let i = 0; i < parsed.length; i++) {
      if (!citations.has(parsed[i].key)) citations.set(parsed[i].key, describeCitation({ ...parsed[i], file: path }));
    }
  }

  return { labels, citations: Array.from(citations.values()) };
}

export function lookupReferenceTarget(key, activeText, activeFile) {
  const refs = collectReferenceTargets(activeText, activeFile || TypstVFS.activeFile);
  return refs.labels.find((l) => l.key === key) || refs.citations.find((c) => c.key === key) || null;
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

    // Completions only make sense where Typst itself would interpret an
    // identifier: code, math, a few string arguments, and `@` references.
    // Plain prose (including prose parentheses) never offers suggestions.
    var cls = classifyTypstOffset(rawSource, offset);
    if (cls.mode === 'comment' || cls.mode === 'raw') return null;
    if (cls.mode === 'string' && cls.inMath) return { mode: 'math-quoted' };

    if (cls.mode === 'math') {
      var mIdent = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_.:-]*)$/);
      return {
        mode: 'math',
        query: isMidToken ? '' : (mIdent ? mIdent[1] : ''),
        triggerCharacter: mIdent ? null : '$',
        midToken: isMidToken,
        tokenStart: offset - (mIdent ? mIdent[1].length : 0),
        tokenEnd: offset + trailingWord.length,
      };
    }

    var atRef = cls.mode === 'markup' ? beforeOnLine.match(/(?:^|[^\w@.])@([a-zA-Z0-9_:.-]*)$/) : null;
    if (cls.mode === 'markup' && !atRef) return null;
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
    if (labelOpen && /#?(?:ref|cite)\s*\(\s*$/.test(beforeAll.slice(0, beforeAll.length - labelOpen[0].length))) {
      return {
        mode: 'label-ref',
        angle: true,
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

    if (cls.mode === 'string') return null;

    var parenDepth = 0;
    var firstUnmatchedParen = -1;
    var lastCommaAtZero = -1;
    for (var p = beforeAll.length - 1; p >= 0; p--) {
      var ch = beforeAll[p];
      if (ch === ')') parenDepth++;
      else if (ch === '(') {
        if (parenDepth === 0) { firstUnmatchedParen = p; break; }
        parenDepth--;
      } else if (ch === ']' || ch === '}') {
        break;
      } else if (ch === ',' && parenDepth === 0 && lastCommaAtZero === -1) {
        lastCommaAtZero = p;
      }
    }
    var lastCommaOrParen = firstUnmatchedParen !== -1
      ? (lastCommaAtZero > firstUnmatchedParen ? lastCommaAtZero : firstUnmatchedParen)
      : -1;
    if (lastCommaOrParen !== -1) {
      var inside = beforeAll.slice(lastCommaOrParen + 1);
      var insideTrim = inside.trimStart();
      if (inside.indexOf('\n\n') === -1 && inside.length < 220) {
        var fnMatch = beforeAll.slice(0, firstUnmatchedParen + 1).match(/([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\($/);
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

    var dotAccess = beforeOnLine.match(/#([a-zA-Z_][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*)$/);
    var inCodeDot = !dotAccess && isInsideCodeRegion(rawSource, offset)
      ? beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*)$/)
      : null;
    var activeDot = dotAccess || inCodeDot;
    if (activeDot) {
      return {
        mode: 'code',
        query: isMidToken ? '' : activeDot[1],
        triggerCharacter: activeDot[1].endsWith('.') ? '.' : null,
        midToken: isMidToken,
        tokenStart: offset - activeDot[1].length,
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
    const itemsByKey = new Map();

    // Preserve Tinymist's own sortText and never shadow server items
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || !it.label) continue;
      itemsByKey.set(String(it.label).replace(/^#/, '') + ':' + (it.kind || 0), it);
    }

    const tokenRange = {
      start: offsetToPosition(rawSource, activeCtx.tokenStart),
      end: offsetToPosition(rawSource, activeCtx.tokenEnd),
    };

    const addSynthetic = (label, kindName, insertText, detail, sortKey, isSnippet) => {
      const clean = String(label).replace(/^#/, '');
      for (const existingKey of itemsByKey.keys()) {
        if (existingKey.startsWith(clean + ':')) return;
      }
      itemsByKey.set(clean + ':syn', {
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

    if (activeCtx.mode === 'call-open' || activeCtx.mode === 'param-name') {
      const fnLower = (activeCtx.fnName || '').toLowerCase();
      const posOpts = POSITIONAL_CALL_OPTIONS[fnLower] || [];
      for (let i = 0; i < posOpts.length; i++) {
        addSynthetic(posOpts[i].label, 'val', posOpts[i].insert, posOpts[i].detail, 'zz_' + String(i).padStart(3, '0'), false);
      }
    }

    if (activeCtx.mode === 'param-value' || activeCtx.mode === 'quote-param') {
      const pName = (activeCtx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = activeCtx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = activeCtx.mode === 'quote-param' ? insertStr : opt.label;
        addSynthetic(labelStr, 'val', insertStr, opt.detail || '', 'zz_' + String(i).padStart(3, '0'), false);
      }
    }

    if (activeCtx.mode === 'label-ref') {
      const refs = collectReferenceTargets(rawSource, TypstVFS.activeFile);
      const closeAngle = activeCtx.angle && rawSource[activeCtx.tokenEnd] !== '>' ? '>' : '';
      const addRef = (key, detail, doc, sortKey) => {
        if (itemsByKey.has(key + ':18')) return;
        itemsByKey.set(key + ':18', {
          label: key,
          kind: 18,
          detail,
          documentation: doc ? { kind: 'markdown', value: doc } : undefined,
          insertText: key + closeAngle,
          insertTextFormat: 1,
          filterText: key,
          sortText: sortKey,
          textEdit: { range: tokenRange, newText: key + closeAngle },
          data: { __synthetic: true },
        });
      };
      for (let i = 0; i < refs.labels.length; i++) {
        const l = refs.labels[i];
        addRef(l.key, l.detail, l.doc, '0_' + l.key);
      }
      for (let i = 0; i < refs.citations.length; i++) {
        const c = refs.citations[i];
        addRef(c.key, c.detail, c.doc, '1_' + c.key);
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
    const q = (ctx.query || '').trim();
    const isCodeRegion = isInsideCodeRegion(rawSource, cursorOffset);
    const locals = collectLocalSymbols(rawSource, cursorOffset, scope);
    const byKey = new Map();
    const serverLabels = new Set();

    // 1. Add Tinymist server items first (preserving server ranking & metadata)
    for (let i = 0; i < lspItems.length; i++) {
      const it = lspItems[i];
      const cleanLabel = String(it.label || '').replace(/^#/, '');
      const fScore = q ? fuzzyScore(q, it.filterText || cleanLabel) : 0;
      if (q && fScore < 0) continue;
      serverLabels.add(cleanLabel);
      const k = cleanLabel + ':' + it.kind;
      byKey.set(k, { ...it, _fuzzyScore: fScore, _fromServer: true });
    }

    const putFallback = (cand) => {
      const cleanLabel = String(cand.label || '').replace(/^#/, '');
      if (serverLabels.has(cleanLabel)) return;
      const fScore = q ? fuzzyScore(q, cleanLabel) : 0;
      if (q && fScore < 0) return;
      const k = cleanLabel + ':' + cand.kind;
      if (!byKey.has(k)) {
        byKey.set(k, { ...cand, _fuzzyScore: fScore, _fromServer: false });
      }
    };

    // 2. Positional call fallbacks (e.g. #align( -> left, center, right, top, bottom))
    if (ctx.mode === 'call-open' || ctx.mode === 'param-name') {
      const fnLower = (ctx.fnName || '').toLowerCase();
      const posOpts = POSITIONAL_CALL_OPTIONS[fnLower] || [];
      for (let i = 0; i < posOpts.length; i++) {
        putFallback({
          modeLabel: (ctx.fnName || 'call') + ' arguments',
          label: posOpts[i].label,
          kind: 'val',
          insert: posOpts[i].insert,
          cursorBack: 0,
          detail: posOpts[i].detail || '',
          sortText: 'zz_' + String(i).padStart(3, '0'),
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
    }

    if (ctx.mode === 'param-value' || ctx.mode === 'quote-param') {
      const pName = (ctx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = ctx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = ctx.mode === 'quote-param' ? insertStr : opt.label;
        putFallback({
          modeLabel: (ctx.paramName || 'parameter') + ' options',
          label: labelStr,
          kind: 'val',
          insert: insertStr,
          cursorBack: 0,
          detail: opt.detail || '',
          sortText: 'zz_' + String(i).padStart(3, '0'),
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
    }

    if (ctx.mode !== 'quote-import' && ctx.mode !== 'quote-image' && ctx.mode !== 'label-ref' && ctx.mode !== 'math' && lspItems.length === 0) {
      const needsHash = ctx.mode === 'manual' && !isCodeRegion;
      for (let v = 0; v < locals.vars.length; v++) {
        const lv = locals.vars[v];
        putFallback({
          modeLabel: 'Local Scope',
          label: lv.name,
          kind: 'var',
          insert: (needsHash ? '#' : '') + lv.name,
          cursorBack: 0,
          detail: lv.detail,
          sortText: '0_' + lv.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
      for (let f = 0; f < locals.fns.length; f++) {
        const lf = locals.fns[f];
        putFallback({
          modeLabel: 'Local Scope',
          label: lf.name,
          kind: 'fn',
          insert: (needsHash ? '#' : '') + lf.name + '()',
          cursorBack: 1,
          detail: lf.detail,
          sortText: '1_' + lf.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
    }

    if (ctx.mode === 'quote-import') {
      const pkgs = TypstUniverseRegistry.search(ctx.query || '');
      for (let i = 0; i < Math.min(12, pkgs.length); i++) {
        const pkg = pkgs[i];
        putFallback({
          modeLabel: 'Typst Universe',
          label: pkg.spec,
          kind: 'pkg',
          insert: pkg.spec,
          cursorBack: 0,
          detail: pkg.description,
          sortText: '0_' + pkg.spec,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
    }

    if (ctx.mode === 'quote-image') {
      const imgs = TypstVFS.getImageFiles();
      for (let i = 0; i < imgs.length; i++) {
        putFallback({
          modeLabel: 'Workspace Images',
          label: imgs[i],
          kind: 'file',
          insert: imgs[i],
          cursorBack: 0,
          detail: 'Workspace image',
          sortText: '0_' + imgs[i],
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        });
      }
    }

    const out = Array.from(byKey.values());
    out.sort(function(a, b) {
      if (q) {
        if (Math.abs(b._fuzzyScore - a._fuzzyScore) > 1) return b._fuzzyScore - a._fuzzyScore;
      }
      if (a._fromServer !== b._fromServer) return a._fromServer ? -1 : 1;
      const cmp = String(a.sortText || a.label).localeCompare(String(b.sortText || b.label));
      return cmp !== 0 ? cmp : String(a.label).localeCompare(String(b.label));
    });

    const capped = out.slice(0, 40);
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

    // Labels/citations are synthesized (tinymist-web has no compiled document).
    const rawList = ctx.mode === 'label-ref'
      ? this._enrichCmLspCompletion(res, rawSource, cursorOffset).items
      : (Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []));
    const isIncomplete = Boolean(!Array.isArray(res) && res?.isIncomplete);
    return {
      items: this._normalizeLspItems(rawList, rawSource, ctx, cursorOffset),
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

  _normalizeLspItems: function(rawItems, rawSource, ctx, cursorOffset) {
    const q = (ctx.query || '').trim();
    const out = [];
    const headerTitle = this._lastSignatureHelp?.label
      ? this._lastSignatureHelp.label
      : 'Tinymist LSP';

    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      if (!it || !it.label) continue;
      const label = String(it.label);
      const filterTarget = String(it.filterText || label);
      if (q && fuzzyScore(q, filterTarget) < 0 && fuzzyScore(q, label) < 0) {
        continue;
      }

      let tokenStart = ctx.tokenStart;
      let tokenEnd = ctx.tokenEnd;
      let rawInsert = typeof it.insertText === 'string' ? it.insertText : label;

      if (it.textEdit) {
        const teRange = it.textEdit.range || it.textEdit.replace || it.textEdit.insert;
        if (teRange && !ctx.midToken) {
          const candStart = positionToOffset(rawSource, teRange.start);
          const candEnd = positionToOffset(rawSource, teRange.end);
          if (candStart <= cursorOffset && candEnd >= cursorOffset && (candEnd - candStart) <= 80) {
            tokenStart = candStart;
            tokenEnd = candEnd;
          }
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
        filterText: filterTarget,
        kind: LSP_KIND_MAP[it.kind] || 'fn',
        insert: parsed.text,
        cursorBack: parsed.cursorBack,
        detail: String(it.detail || '').slice(0, 160),
        documentation: formatDocumentation(it.documentation),
        additionalTextEdits: Array.isArray(it.additionalTextEdits) ? it.additionalTextEdits : null,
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
    const dataSig = item.rawLspItem.data ? JSON.stringify(item.rawLspItem.data) : '';
    const cacheKey = item.label + ':' + (item.rawLspItem.kind || '') + ':' + dataSig;
    if (this._resolvedCache.has(cacheKey)) {
      const cached = this._resolvedCache.get(cacheKey);
      item.detail = cached.detail;
      item.documentation = cached.documentation;
      item.additionalTextEdits = cached.additionalTextEdits;
      return item;
    }
    try {
      const resolved = await lsp.requestInternal('completionItem/resolve', item.rawLspItem);
      if (resolved) {
        const docStr = formatDocumentation(resolved.documentation);
        item.detail = String(resolved.detail || item.detail || '').slice(0, 200);
        item.documentation = docStr || item.documentation || '';
        if (Array.isArray(resolved.additionalTextEdits)) {
          item.additionalTextEdits = resolved.additionalTextEdits;
        }
        item.rawLspItem = { ...item.rawLspItem, ...resolved };
        this._resolvedCache.set(cacheKey, {
          detail: item.detail,
          documentation: item.documentation,
          additionalTextEdits: item.additionalTextEdits,
        });
      }
    } catch (err) {
      console.warn('Tinymist completionItem/resolve failed:', err);
    }
    return item;
  },
};

export function createTinymistCmCompletionSource({ getFileName, getBlockStart, getRawSource, getScope }) {
  return async function tinymistCmCompletionSource(context) {
    const lsp = getTinymistLsp();
    if (!lsp || !lsp.isReady()) return null;

    const sliceDoc = context.state.doc.toString();
    const localOffset = context.pos;
    const blockStart = getBlockStart ? getBlockStart() : 0;
    const fullText = getRawSource ? getRawSource() : sliceDoc;
    const globalOffset = Math.max(0, Math.min(fullText.length, blockStart + localOffset));
    const fileName = getFileName ? getFileName() : TypstVFS.activeFile;
    const uri = fileUriFor(fileName);

    const ctx = TypstCompletionEngine.detectContext(fullText, globalOffset);
    if (ctx && ctx.mode === 'math-quoted') return null;

    const wordBefore = context.matchBefore(/[#@<a-zA-Z0-9_.-]+/);
    if (!context.explicit && !ctx) return null;

    await lsp.syncDocument(uri, fullText);
    const pos = offsetToPosition(fullText, globalOffset);
    const caps = lsp.getCapabilities();
    const triggerCharacters = caps?.completionProvider?.triggerCharacters || [];
    const trigChar = ctx?.triggerCharacter || (localOffset > 0 ? sliceDoc[localOffset - 1] : null);
    const useTrigger = !context.explicit && trigChar && triggerCharacters.includes(trigChar);

    let res;
    try {
      res = await lsp.requestInternal('textDocument/completion', {
        textDocument: { uri },
        position: pos,
        context: useTrigger
          ? { triggerKind: 2, triggerCharacter: trigChar }
          : { triggerKind: 1 },
      });
    } catch (_) {
      return null;
    }

    const enriched = TypstCompletionEngine._enrichCmLspCompletion(res, fullText, globalOffset);
    const rawItems = enriched.items || [];
    if (rawItems.length === 0) return null;

    const query = ctx ? (ctx.query || '') : (wordBefore ? wordBefore.text.replace(/^#/, '') : '');
    const defaultFrom = ctx
      ? Math.max(0, Math.min(sliceDoc.length, ctx.tokenStart - blockStart))
      : (wordBefore ? wordBefore.from : localOffset);

    const options = [];
    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      if (!it || !it.label) continue;
      const filterStr = String(it.filterText || it.label);
      const score = query ? fuzzyScore(query, filterStr) : 0;
      if (query && score < 0 && fuzzyScore(query, it.label) < 0) continue;

      let itemFrom = defaultFrom;
      let itemTo = localOffset;
      let insertRaw = typeof it.insertText === 'string' ? it.insertText : String(it.label);

      const teRange = it.textEdit?.range || it.textEdit?.replace || it.textEdit?.insert;
      if (teRange) {
        const gStart = positionToOffset(fullText, teRange.start);
        const gEnd = positionToOffset(fullText, teRange.end);
        itemFrom = Math.max(0, Math.min(sliceDoc.length, gStart - blockStart));
        itemTo = Math.max(itemFrom, Math.min(sliceDoc.length, gEnd - blockStart));
        if (typeof it.textEdit.newText === 'string') insertRaw = it.textEdit.newText;
      }

      if (itemFrom > 0 && sliceDoc[itemFrom - 1] === '#' && insertRaw.startsWith('#')) {
        insertRaw = insertRaw.slice(1);
      } else if (sliceDoc[itemFrom] === '#' && !insertRaw.startsWith('#')) {
        itemFrom = Math.min(itemTo, itemFrom + 1);
      }

      const isSnippet = it.insertTextFormat === 2;
      const rawCopy = it;

      const applyFn = (view, _completion, _from, _to) => {
        const applyEditsAndInsert = (resolvedItem) => {
          const itemToUse = resolvedItem || rawCopy;
          const addEdits = Array.isArray(itemToUse.additionalTextEdits) ? itemToUse.additionalTextEdits : [];
          const mappedChanges = [];
          for (let e = 0; e < addEdits.length; e++) {
            const ed = addEdits[e];
            if (!ed?.range) continue;
            const eFrom = positionToOffset(fullText, ed.range.start) - blockStart;
            const eTo = positionToOffset(fullText, ed.range.end) - blockStart;
            if (eFrom >= 0 && eTo <= view.state.doc.length) {
              mappedChanges.push({ from: eFrom, to: eTo, insert: ed.newText || '' });
            }
          }
          if (mappedChanges.length > 0) {
            view.dispatch({ changes: mappedChanges });
          }
          const deltaShift = mappedChanges.reduce((acc, c) => (c.to <= itemFrom ? acc + (c.insert.length - (c.to - c.from)) : acc), 0);
          const adjFrom = Math.max(0, itemFrom + deltaShift);
          const adjTo = Math.max(adjFrom, itemTo + deltaShift);
          if (isSnippet) {
            cmSnippet(lspSnippetToCmTemplate(insertRaw))(view, _completion, adjFrom, adjTo);
          } else {
            view.dispatch({
              changes: { from: adjFrom, to: adjTo, insert: insertRaw },
              selection: { anchor: adjFrom + insertRaw.length },
            });
          }
          // Tinymist attaches VS Code follow-up commands (driven by the
          // triggerSuggest / triggerParameterHints config), e.g. reopening
          // suggestions inside `text(|)` or after `#set `.
          const cmd = (itemToUse.command || rawCopy.command)?.command;
          if (cmd === 'editor.action.triggerSuggest' || cmd === 'tinymist.triggerSuggestAndParameterHints') {
            setTimeout(() => startCompletion(view), 0);
          }
          if (cmd === 'editor.action.triggerParameterHints' || cmd === 'tinymist.triggerSuggestAndParameterHints') {
            setTimeout(() => showSignatureHelp(view), 0);
          }
        };

        if (rawCopy.data && !rawCopy.data.__synthetic && !rawCopy.additionalTextEdits && caps?.completionProvider?.resolveProvider) {
          lsp.requestInternal('completionItem/resolve', rawCopy).then(applyEditsAndInsert).catch(() => applyEditsAndInsert(rawCopy));
        } else {
          applyEditsAndInsert(rawCopy);
        }
      };

      const infoFn = () => {
        const renderDocNode = (docStr, detailStr) => {
          const text = [detailStr ? '`' + detailStr + '`' : '', docStr].filter(Boolean).join('\n\n');
          if (!text.trim()) return null;
          const div = document.createElement('div');
          div.className = 'cm-lsp-info-md';
          div.innerHTML = renderTypstMarkdownHtml(text, getScope ? getScope() : null);
          return div;
        };

        const inlineDoc = formatDocumentation(rawCopy.documentation);
        if (inlineDoc || rawCopy.data?.__synthetic || !caps?.completionProvider?.resolveProvider) {
          return renderDocNode(inlineDoc, rawCopy.detail);
        }

        return lsp.requestInternal('completionItem/resolve', rawCopy)
          .then((resolved) => {
            if (!resolved) return renderDocNode('', rawCopy.detail);
            if (Array.isArray(resolved.additionalTextEdits)) {
              rawCopy.additionalTextEdits = resolved.additionalTextEdits;
            }
            return renderDocNode(
              formatDocumentation(resolved.documentation),
              resolved.detail || rawCopy.detail
            );
          })
          .catch(() => renderDocNode('', rawCopy.detail));
      };

      options.push({
        label: String(it.label),
        type: CM_KIND_MAP[it.kind] || 'function',
        detail: it.detail ? String(it.detail).slice(0, 64) : undefined,
        boost: score,
        _sortText: String(it.sortText || it.label),
        apply: applyFn,
        info: infoFn,
      });
    }

    options.sort((a, b) => {
      if (query && Math.abs(b.boost - a.boost) > 1) return b.boost - a.boost;
      return a._sortText.localeCompare(b._sortText);
    });

    return {
      from: defaultFrom,
      to: localOffset,
      options: options.slice(0, 60),
      filter: false,
    };
  };
}

export { TypstCompletionEngine };

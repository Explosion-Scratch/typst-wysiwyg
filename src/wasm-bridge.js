import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { EditorConfig, showToast } from './config.js';
import { TypstScopeEvaluator } from './scope.js';
import { TypstVFS } from './vfs.js';
import { positionToOffset } from './tinymist/client.js';

if (typeof window !== 'undefined') {
  window.$typst = $typst;
}

function pxToPt(px) {
  return +(px * EditorConfig.page.ptPerPx).toFixed(2);
}

function normalizeTextFileName(rawPath) {
  var p = String(rawPath || '').replace(/^\/+/, '');
  return p || (TypstVFS.activeFile || EditorConfig.files.defaultMain);
}

function explainDiagnostic(message) {
  var m = String(message || '').toLowerCase();
  if (/unknown variable/.test(m)) {
    return 'This identifier is not defined in the current scope. Check spelling or declare it with #let.';
  }
  if (/unknown field|does not have field/.test(m)) {
    return 'This module or object does not expose the requested field or method.';
  }
  if (/unexpected argument|unknown argument/.test(m)) {
    return 'A named or positional argument is not accepted by this function.';
  }
  if (/missing argument/.test(m)) {
    return 'A required argument is missing from this function call.';
  }
  if (/unclosed|expected .*, found|unexpected end of/.test(m)) {
    return 'Check for a missing closing bracket ], parenthesis ), brace }, quote ", or math delimiter $.';
  }
  if (/expected .*, found/.test(m)) {
    return 'Syntax or type mismatch at this expression.';
  }
  if (/cannot apply|cannot add|cannot multiply|mismatched types/.test(m)) {
    return 'The operand types cannot be combined with this operator.';
  }
  if (/file not found|failed to load|package/.test(m)) {
    return 'Referenced file or package could not be resolved in the workspace or registry.';
  }
  if (/maximum show rule depth/.test(m)) {
    return 'Recursive #show or function expansion exceeded Typst depth limits.';
  }
  return 'Typst compiler reported an issue at this location.';
}

function parseTypstRangeString(rangeStr, rawSource) {
  var s = String(rangeStr || '').trim();
  if (!s) return { line: 0, character: 0, endLine: 0, endCharacter: 0, offset: 0, endOffset: 0 };

  var m = s.match(/^(\d+):(\d+)(?:-(\d+):(\d+))?$/);
  if (!m) return { line: 0, character: 0, endLine: 0, endCharacter: 0, offset: 0, endOffset: 0 };

  var startLine = Math.max(0, parseInt(m[1], 10));
  var startChar = Math.max(0, parseInt(m[2], 10) - 1);
  var endLine = m[3] !== undefined ? Math.max(0, parseInt(m[3], 10)) : startLine;
  var endChar = m[4] !== undefined ? Math.max(0, parseInt(m[4], 10) - 1) : startChar;

  var offset = rawSource ? positionToOffset(rawSource, { line: startLine, character: startChar }) : 0;
  var endOffset = rawSource ? positionToOffset(rawSource, { line: endLine, character: endChar }) : offset;
  return {
    line: startLine,
    character: startChar,
    endLine: endLine,
    endCharacter: endChar,
    offset: offset,
    endOffset: Math.max(offset, endOffset),
  };
}

function parseDiagnosticString(rawStr, rawSource) {
  var txt = String(rawStr || '').trim();
  if (!txt) {
    return {
      severity: 'error',
      source: 'typst',
      file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
      line: 0,
      character: 0,
      offset: 0,
      endOffset: 0,
      message: 'Compilation failed',
      hint: explainDiagnostic('Compilation failed'),
    };
  }

  var sdMsgMatch = txt.match(/SourceDiagnostic\s*\{[\s\S]*?message:\s*"((?:\\.|[^"\\])*)"/);
  if (sdMsgMatch) {
    var cleanMsg = sdMsgMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim();
    var sevM = txt.match(/severity:\s*(Error|Warning|Info|Hint)/i);
    var hintsM = txt.match(/hints:\s*\[\s*"((?:\\.|[^"\\])*)"/);
    var rangeM = txt.match(/range:\s*"(\d+:\d+(?:-\d+:\d+)?)"/);
    var pos = parseTypstRangeString(rangeM ? rangeM[1] : '', rawSource);
    return {
      severity: sevM ? sevM[1].toLowerCase() : 'error',
      source: 'typst',
      file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
      line: pos.line,
      character: pos.character,
      offset: pos.offset,
      endOffset: pos.endOffset,
      message: cleanMsg,
      hint: hintsM ? hintsM[1].replace(/\\"/g, '"') : explainDiagnostic(cleanMsg),
    };
  }

  var unixM = txt.match(/^([^:\n]+):(\d+:\d+(?:-\d+:\d+)?):\s*(error|warning|info|hint)\s*:\s*([\s\S]+)$/i);
  if (unixM) {
    var uPos = parseTypstRangeString(unixM[2], rawSource);
    var uMsg = unixM[4].trim();
    return {
      severity: unixM[3].toLowerCase(),
      source: 'typst',
      file: normalizeTextFileName(unixM[1]),
      line: uPos.line,
      character: uPos.character,
      offset: uPos.offset,
      endOffset: uPos.endOffset,
      message: uMsg,
      hint: explainDiagnostic(uMsg),
    };
  }

  var stripped = txt.replace(/^Error:\s*/i, '').trim();
  return {
    severity: 'error',
    source: 'typst',
    file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
    line: 0,
    character: 0,
    offset: 0,
    endOffset: 0,
    message: stripped,
    hint: explainDiagnostic(stripped),
  };
}

function normalizeDiagnosticItem(item, rawSource, activeFile) {
  if (!item) return null;
  if (typeof item === 'string') {
    return parseDiagnosticString(item, rawSource);
  }
  if (typeof item === 'object') {
    if (typeof item.message === 'string' && /SourceDiagnostic\s*\{/.test(item.message)) {
      return parseDiagnosticString(item.message, rawSource);
    }
    var file = item.path ? normalizeTextFileName(item.path) : (activeFile || EditorConfig.files.defaultMain);
    var sev = String(item.severity || 'error').toLowerCase();
    var pos = { line: 0, character: 0, offset: 0, endOffset: 0 };

    if (typeof item.range === 'string') {
      var targetSrc = (TypstVFS.getFile(file)?.content) || rawSource;
      pos = parseTypstRangeString(item.range, targetSrc);
    } else if (item.range && item.range.start) {
      var lSrc = (TypstVFS.getFile(file)?.content) || rawSource;
      pos.line = item.range.start.line || 0;
      pos.character = item.range.start.character || 0;
      pos.offset = lSrc ? positionToOffset(lSrc, item.range.start) : 0;
      pos.endOffset = lSrc && item.range.end ? positionToOffset(lSrc, item.range.end) : pos.offset;
    }

    var cleanMsg = item.message
      ? String(item.message).replace(/^Error:\s*/i, '').trim()
      : 'Compilation error';
    if (/^\[object Object\]$/.test(cleanMsg)) {
      cleanMsg = 'Typst compilation error';
    }
    var rawHint = Array.isArray(item.hints) && item.hints.length > 0 ? String(item.hints[0]) : '';
    return {
      severity: sev,
      source: item.source || (item.package ? item.package : 'typst'),
      file: file,
      line: pos.line,
      character: pos.character,
      offset: pos.offset,
      endOffset: Math.max(pos.offset, pos.endOffset || pos.offset),
      message: cleanMsg,
      hint: rawHint || explainDiagnostic(cleanMsg),
    };
  }
  return parseDiagnosticString(String(item), rawSource);
}

function normalizeDiagnosticError(err, rawSource, activeFile) {
  if (Array.isArray(err)) {
    return err
      .map(function(e) { return normalizeDiagnosticItem(e, rawSource, activeFile); })
      .filter(Boolean);
  }
  if (err && Array.isArray(err.diagnostics)) {
    return err.diagnostics
      .map(function(e) { return normalizeDiagnosticItem(e, rawSource, activeFile); })
      .filter(Boolean);
  }
  var parsed = normalizeDiagnosticItem(err, rawSource, activeFile);
  return parsed ? [parsed] : [];
}

var TypstWasmBridge = {
  ready: false,
  initializing: false,
  compilerVersion: null,
  fastCompileMode: true,
  incrementalEnabled: true,

  snippetSvgCache: {},
  snippetErrorCache: {},
  proseSvgCache: {},
  proseErrorCache: {},
  lastGoodProseSvg: {},
  pendingProseBlocks: {},
  _proseQueue: [],
  _proseFlushScheduled: false,
  _proseInFlight: false,
  _proseReschedule: false,
  _preambleIndexKey: null,
  _preambleIndexList: [],
  _lineBreakCache: {},
  _lineBreakPending: {},
  _lineBreakPendingArgs: null,
  _lineBreakTimer: null,
  _lineBreakInFlight: false,
  _lastBlockLineBreaks: {},
  _lineMetricsCache: {},
  _lineMetricsPending: {},
  _lastLineMetrics: null,
  lastGoodSlotSvg: {},
  lastGoodFnSvg: {},
  slotErrors: {},
  pendingSnippets: {},
  _snippetQueue: [],
  _snippetFlushScheduled: false,
  _wasmOpChain: Promise.resolve(),

  pageSvgs: [],
  pageCount: 1,
  pageWidthPt: pxToPt(EditorConfig.page.widthPx),
  pageHeightPt: pxToPt(EditorConfig.page.heightPx),
  fullSvg: '',
  naturalPageBreakOffsets: [],
  pageStartOffsets: [0],
  svgAnchorPoints: [],
  _probeCacheKey: null,
  _probeCacheVal: null,

  diagnostics: [],
  lspDiagnostics: [],
  lastCompileMs: 0,
  isCompiling: false,
  _spinnerTimer: null,
  _compileTimer: null,
  _fullDiagTimer: null,
  _lastCompiledSource: null,
  _lastCompiledFile: null,
  _compileCount: 0,
  // Scheduling state for compileDocumentFull: while a compile is executing on
  // the wasm chain, newer requests are parked (latest only) instead of being
  // debounced again; the running compile chains straight into them.
  _compileInFlight: false,
  _pendingCompileReq: null,
  _incrSupported: true,
  _renderSessionSupported: true,
  // Long-lived incremental pipeline. The SDK's withIncrementalServer and
  // runWithSession free their handle as soon as the callback settles, so both
  // are created once and held for the editor's lifetime (the callback never
  // settles). Keeping them alive is what makes compiles produce small deltas
  // (persistent IncrServer state) and lets the renderer session consume them
  _incrServer: null,
  _renderSession: null,
  _renderSessionFresh: true,
  // Deltas merged since the last coordinated full reload. The renderer keeps
  // obsolete glyph definitions alive across merges, so refresh the shared
  // state periodically instead of letting it accumulate through long edits.
  _mergedDeltaCount: 0,
  onUpdateCallback: null,
  onDiagnosticsChangeCallback: null,

  spinnerSvg:
    '<svg class="wasm-spinner" viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="42 18"/></svg>',

  _enqueueWasm: function(fn) {
    var next = this._wasmOpChain.then(fn, fn);
    this._wasmOpChain = next.catch(function() {});
    return next;
  },

  init: function(onReady) {
    var self = this;
    if (this.ready) {
      if (onReady) onReady();
      return;
    }
    if (this.initializing) {
      if (onReady) (this._readyQueue = this._readyQueue || []).push(onReady);
      return;
    }
    this.initializing = true;
    this._readyQueue = onReady ? [onReady] : [];

    function fireReady() {
      self.ready = true;
      self.initializing = false;
      var dot = document.getElementById('wasmStatusDot');
      if (dot) dot.classList.add('ready');
      self.updateBadgeStatus(false);
      var q = self._readyQueue || [];
      self._readyQueue = [];
      for (var i = 0; i < q.length; i++) {
        try {
          q[i]();
        } catch (cbErr) {
          console.error('Typst onReady callback error:', cbErr);
        }
      }
      if (self.onUpdateCallback) self.onUpdateCallback();
    }

    (async function() {
      try {
        if (!self._initOptionsApplied) {
          if (typeof $typst.use === 'function' && TypstSnippet && typeof TypstSnippet.fetchPackageRegistry === 'function') {
            $typst.use(TypstSnippet.fetchPackageRegistry());
          }
          $typst.setCompilerInitOptions({
            getModule: function() { return compilerWasmUrl; },
          });
          $typst.setRendererInitOptions({
            getModule: function() { return rendererWasmUrl; },
          });
          self._initOptionsApplied = true;
        }

        await $typst.svg({ mainContent: '$x$' });
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.version === 'function') {
            self.compilerVersion = compiler.version();
          }
        } catch (vErr) {
          console.warn('Could not read Typst compiler version:', vErr);
        }
        await self._initIncrementalPipeline();
        fireReady();
      } catch (err) {
        self.initializing = false;
        var errList = normalizeDiagnosticError(err, '', TypstVFS.activeFile);
        console.error('Typst WASM initialization failed:', err);
        self.diagnostics = errList.length ? errList : [{
          severity: 'error',
          source: 'typst-wasm',
          file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
          line: 0,
          character: 0,
          offset: 0,
          endOffset: 0,
          message: 'Compiler failed to initialize',
          hint: explainDiagnostic('failed to load'),
        }];
        self.updateBadgeStatus(false);
        showToast('Typst compiler initialization failed');
      }
    })();
  },

  // Create the long-lived IncrementalServer + RenderSession once. Both SDK
  // entry points (withIncrementalServer / runWithSession) destroy their handle
  // when the callback's promise settles, so the callbacks below deliberately
  // never settle; the handles stay valid for the page's lifetime and are
  // reachable via self._incrServer / self._renderSession. Failing here is not
  // fatal: compile/render fall back to per-compile handles (the old pipeline).
  _initIncrementalPipeline: async function() {
    var self = this;
    if (!this.incrementalEnabled || !this._incrSupported) return;

    if (!this._incrServer) {
      try {
        var compiler = await $typst.getCompiler();
        if (compiler && typeof compiler.withIncrementalServer === 'function') {
          await new Promise(function(resolveReady) {
            compiler.withIncrementalServer(async function(srv) {
              self._incrServer = srv;
              resolveReady();
              await new Promise(function() {});
            });
          });
        }
      } catch (incrErr) {
        console.warn('Persistent IncrementalServer unavailable, falling back to per-compile servers:', incrErr);
        self._incrServer = null;
      }
    }

    if (!this._renderSession && this._renderSessionSupported) {
      try {
        var renderer = await $typst.getRenderer();
        if (renderer && typeof renderer.runWithSession === 'function') {
          await new Promise(function(resolveReady) {
            renderer.runWithSession(async function(session) {
              self._renderSession = session;
              resolveReady();
              await new Promise(function() {});
            });
          });
          this._renderSessionFresh = true;
        }
      } catch (sessErr) {
        console.warn('Persistent RenderSession unavailable, falling back to per-compile sessions:', sessErr);
        self._renderSession = null;
        this._renderSessionFresh = true;
      }
    }
  },

  // A rejected compile does not necessarily mean damaged incremental state:
  // ordinary source errors reject without changing the server. Rebase both
  // ends instead of disabling the pipeline; only give up if the reset itself
  // fails.
  _resynchronizeIncrementalState: function() {
    try {
      if (this._incrServer && typeof this._incrServer.reset === 'function') {
        this._incrServer.reset();
      } else {
        throw new Error('Incremental server cannot be reset.');
      }
      this._renderSessionFresh = true;
      this._mergedDeltaCount = 0;
    } catch (stateErr) {
      console.warn('Persistent IncrementalServer disabled after state reset failed:', stateErr);
      this._incrServer = null;
      this._incrSupported = false;
      this._renderSessionFresh = true;
      this._mergedDeltaCount = 0;
    }
  },

  resetForFileSwitch: function() {
    var self = this;
    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);
    clearTimeout(this._spinnerTimer);
    this.isCompiling = false;
    this.lastGoodSlotSvg = {};
    this.proseSvgCache = {};
    this.proseErrorCache = {};
    this.lastGoodProseSvg = {};
    this.pendingProseBlocks = {};
    this._proseQueue = [];
    this._proseInFlight = false;
    this._proseReschedule = false;
    this._preambleIndexKey = null;
    this._preambleIndexList = [];
    this._lineBreakCache = {};
    this._lineBreakPending = {};
    this._lineBreakPendingArgs = null;
    clearTimeout(this._lineBreakTimer);
    this._lineBreakInFlight = false;
    this._lastBlockLineBreaks = {};
    this._lineMetricsCache = {};
    this._lineMetricsPending = {};
    this._lastLineMetrics = null;
    this.slotErrors = {};
    this.pageSvgs = [];
    this.pageCount = 1;
    this.fullSvg = '';
    this.naturalPageBreakOffsets = [];
    this.pageStartOffsets = [0];
    this.svgAnchorPoints = [];
    this._probeCacheKey = null;
    this._probeCacheVal = null;
    this.diagnostics = [];
    this._lastCompiledSource = null;
    this._lastCompiledFile = null;
    // A parked pending compile belongs to the previous file; drop it so an
    // in-flight run (which cannot be cancelled) does not resurrect it. The
    // persistent incremental pipeline also tracks the previous file's
    // document; rebuild it full: next compile packs a whole document again
    // and the render session reloads it (see _renderVectorToSvg).
    this._pendingCompileReq = null;
    this._renderSessionFresh = true;
    this._mergedDeltaCount = 0;
    this.updateBadgeStatus(false);
    if (this.ready) {
      this._enqueueWasm(async function() {
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.reset === 'function') {
            await compiler.reset();
            if (self._incrServer && typeof self._incrServer.reset === 'function') {
              self._incrServer.reset();
            }
            TypstVFS._syncedSignatures = {};
          }
        } catch (e) {
          console.warn('Compiler reset on file switch skipped:', e);
        }
      });
    }
  },

  setFastCompileMode: function(enabled) {
    this.fastCompileMode = Boolean(enabled);
  },

  setLspDiagnostics: function(diags) {
    var active = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var list = Array.isArray(diags) ? diags : [];
    this.lspDiagnostics = list.map(function(d) {
      var parsed = normalizeDiagnosticItem(d, TypstVFS.getFile(active)?.content || '', active);
      return parsed;
    }).filter(Boolean);
    this.updateBadgeStatus(this.isCompiling);
    if (this.onDiagnosticsChangeCallback) this.onDiagnosticsChangeCallback();
  },

  getAllDiagnostics: function() {
    var active = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var combined = [];
    var seen = new Set();

    var pushUnique = function(d) {
      if (!d || !d.message) return;
      var k = (d.file || active) + ':' + d.line + ':' + d.character + ':' + d.message;
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(d);
      }
    };

    for (var i = 0; i < this.diagnostics.length; i++) pushUnique(this.diagnostics[i]);

    var slotKeys = Object.keys(this.slotErrors);
    for (var s = 0; s < slotKeys.length; s++) {
      var sErr = this.slotErrors[slotKeys[s]];
      if (sErr) pushUnique(sErr);
    }

    if (this.diagnostics.length === 0) {
      for (var j = 0; j < this.lspDiagnostics.length; j++) pushUnique(this.lspDiagnostics[j]);
    }

    return combined;
  },

  getPageSvgs: function() {
    if (this.pageSvgs && this.pageSvgs.length > 0) return this.pageSvgs;
    return this.fullSvg ? [this.fullSvg] : [];
  },

  _getPreambleIndex: function(rawSource) {
    if (this._preambleIndexKey === rawSource) return this._preambleIndexList;
    var list = [];
    var i = 0;
    var len = rawSource.length;
    while (i < len) {
      var nl = rawSource.indexOf('\n', i);
      var lineEnd = nl === -1 ? len : nl;
      var line = rawSource.slice(i, lineEnd);
      var trimmed = line.trim();
      if (/^#(let|import|set|show)\b/.test(trimmed)) {
        var dp = 0, db = 0, dbr = 0, inQ = null, k = i;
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
        var stmt = rawSource.slice(i, k).trim();
        if (!/^#set\s+page\b/.test(stmt)) {
          list.push({ start: i, stmt: stmt });
        }
        i = k + 1;
      } else {
        i = lineEnd + 1;
      }
    }
    this._preambleIndexKey = rawSource;
    this._preambleIndexList = list;
    return list;
  },

  extractPreambleLines: function(rawSource, snippetCode, mode, upToOffset) {
    var index = this._getPreambleIndex(rawSource);
    var limit = typeof upToOffset === 'number' ? upToOffset : rawSource.length;
    var statements = [];
    for (var i = 0; i < index.length; i++) {
      if (index[i].start >= limit) break;
      statements.push(index[i].stmt);
    }

    if (mode !== 'block-typst' && mode !== 'inline-typst' && mode !== 'prose-typst' && snippetCode) {
      var nonImportText = statements
        .filter(function(s) { return !/^#import\b/.test(s); })
        .join('\n') + '\n' + snippetCode;
      statements = statements.filter(function(s) {
        if (!/^#import\b/.test(s)) return true;
        var aliasM = s.match(/\bas\s+([a-zA-Z_][a-zA-Z0-9_-]*)/);
        if (aliasM && nonImportText.indexOf(aliasM[1]) !== -1) return true;
        var colonIdx = s.indexOf(':');
        if (colonIdx !== -1) {
          var spec = s.slice(colonIdx + 1).trim();
          if (spec === '*') return false;
          var names = spec.split(',').map(function(x) { return x.trim(); }).filter(Boolean);
          for (var ni = 0; ni < names.length; ni++) {
            if (nonImportText.indexOf(names[ni]) !== -1) return true;
          }
          return false;
        }
        return false;
      });
    }

    return statements.join('\n');
  },

  normalizeSnippetSvg: function(svgStr, kind) {
    if (!svgStr) return svgStr;
    var scaleFactor = (kind === 'block-math' || kind === 'inline-math')
      ? 1.42
      : (1 / EditorConfig.page.ptPerPx);
    return svgStr.replace(/<svg\b([^>]*)>/, function(full, attrs) {
      var vbMatch = attrs.match(/\bviewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
      var wMatch = attrs.match(/(?:^|\s)width="([\d.]+)(pt|px)?"/);
      var hMatch = attrs.match(/(?:^|\s)height="([\d.]+)(pt|px)?"/);
      var wPt = vbMatch
        ? parseFloat(vbMatch[1])
        : (wMatch ? (wMatch[2] === 'px' ? parseFloat(wMatch[1]) * EditorConfig.page.ptPerPx : parseFloat(wMatch[1])) : null);
      var hPt = vbMatch
        ? parseFloat(vbMatch[2])
        : (hMatch ? (hMatch[2] === 'px' ? parseFloat(hMatch[1]) * EditorConfig.page.ptPerPx : parseFloat(hMatch[1])) : null);
      if (wPt && hPt && !isNaN(wPt) && !isNaN(hPt)) {
        var wPx = (wPt * scaleFactor).toFixed(2);
        var hPx = (hPt * scaleFactor).toFixed(2);
        var newAttrs = attrs
          .replace(/(^|\s)width="[^"]*"/, '$1width="' + wPx + 'px"')
          .replace(/(^|\s)height="[^"]*"/, '$1height="' + hPx + 'px"');
        if (!/(?:^|\s)width="/.test(newAttrs)) newAttrs += ' width="' + wPx + 'px"';
        if (!/(?:^|\s)height="/.test(newAttrs)) newAttrs += ' height="' + hPx + 'px"';
        return '<svg' + newAttrs + '>';
      }
      return full;
    });
  },

  getSnippetRenderState: function(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset) {
    var mode = kind || 'inline-math';
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var preamble = this.extractPreambleLines(rawSource, snippetCode, mode);
    var cacheKey = activeFile + ':' + mode + ':' + preamble + '\n---\n' + snippetCode;
    var sKey = activeFile + ':' + (slotKey || (mode + ':' + (fnName || 'snippet')));
    var fKey = activeFile + ':' + mode + ':' + (fnName || '');

    if (this.snippetSvgCache[cacheKey]) {
      var goodSvg = this.snippetSvgCache[cacheKey];
      this.lastGoodSlotSvg[sKey] = goodSvg;
      if (fnName) this.lastGoodFnSvg[fKey] = goodSvg;
      delete this.slotErrors[sKey];
      return { svg: goodSvg, error: null };
    }

    var fallbackSvg = this.lastGoodSlotSvg[sKey] || (fnName && this.lastGoodFnSvg[fKey]) || null;

    if (this.snippetErrorCache[cacheKey]) {
      var cachedErr = this.snippetErrorCache[cacheKey];
      this.slotErrors[sKey] = cachedErr;
      return { svg: fallbackSvg, error: cachedErr };
    }

    if (!this.ready) {
      return { svg: fallbackSvg, error: null };
    }
    if (this.pendingSnippets[cacheKey]) {
      return { svg: fallbackSvg, error: this.slotErrors[sKey] || null };
    }

    this.pendingSnippets[cacheKey] = true;
    this._snippetQueue.push({
      cacheKey: cacheKey,
      sKey: sKey,
      fKey: fKey,
      fnName: fnName,
      mode: mode,
      preamble: preamble,
      snippetCode: snippetCode,
      activeFile: activeFile,
      blockStartOffset: typeof blockStartOffset === 'number' ? blockStartOffset : 0,
    });
    this._scheduleSnippetFlush();

    return { svg: fallbackSvg, error: this.slotErrors[sKey] || null };
  },

  _scheduleSnippetFlush: function() {
    var self = this;
    if (this._snippetFlushScheduled) return;
    this._snippetFlushScheduled = true;
    setTimeout(function() {
      self._snippetFlushScheduled = false;
      var batch = self._snippetQueue.splice(0, self._snippetQueue.length);
      if (batch.length === 0) return;

      self._enqueueWasm(async function() {
        await TypstVFS.syncToTypstWasm($typst);
        var contentWidthPt = Math.max(
          260,
          (EditorConfig.page.widthPx - EditorConfig.page.paddingH * 2) * EditorConfig.page.ptPerPx,
        ).toFixed(1);

        var anyUpdated = false;
        for (var i = 0; i < batch.length; i++) {
          var item = batch[i];
          var pageSetup;
          if (item.mode === 'block-typst') {
            pageSetup =
              '#set page(width: ' + contentWidthPt + 'pt, height: auto, margin: (x: 0pt, y: 2pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'inline-typst') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 0.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'block-math') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 4pt, y: 4pt), fill: none)\n#set text(size: 11.5pt)\n';
          } else {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 1.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
          }

          var headerPrefix = pageSetup + item.preamble + '\n';
          var fullSnippet = headerPrefix + item.snippetCode;
          try {
            var svgStr = await $typst.svg({ mainContent: fullSnippet });
            delete self.pendingSnippets[item.cacheKey];
            if (svgStr && svgStr.indexOf('<svg') !== -1) {
              var norm = self.normalizeSnippetSvg(svgStr, item.mode);
              self.snippetSvgCache[item.cacheKey] = norm;
              delete self.snippetErrorCache[item.cacheKey];
              self.lastGoodSlotSvg[item.sKey] = norm;
              if (item.fnName) self.lastGoodFnSvg[item.fKey] = norm;
              delete self.slotErrors[item.sKey];
              anyUpdated = true;
            }
          } catch (err) {
            delete self.pendingSnippets[item.cacheKey];
            var parsedList = normalizeDiagnosticError(err, fullSnippet, item.activeFile);
            var parsedErr = parsedList[0] || {
              severity: 'error',
              source: 'typst',
              file: item.activeFile,
              line: 0,
              character: 0,
              offset: item.blockStartOffset,
              endOffset: item.blockStartOffset,
              message: 'Render error in #' + (item.fnName || 'snippet'),
              hint: explainDiagnostic(''),
            };
            var headerLen = headerPrefix.length;
            var docOffset = item.blockStartOffset;
            if (parsedErr.offset >= headerLen) {
              docOffset = item.blockStartOffset + (parsedErr.offset - headerLen);
            }
            var docEntry = TypstVFS.getFile(item.activeFile);
            var docText = docEntry ? docEntry.content : '';
            var docLinesBefore = docText ? docText.slice(0, docOffset).split('\n') : [''];
            parsedErr.offset = docOffset;
            parsedErr.endOffset = docOffset;
            parsedErr.line = Math.max(0, docLinesBefore.length - 1);
            parsedErr.character = docLinesBefore[docLinesBefore.length - 1].length;

            self.snippetErrorCache[item.cacheKey] = parsedErr;
            self.slotErrors[item.sKey] = parsedErr;
            anyUpdated = true;
          }
        }
        if (anyUpdated) {
          self.updateBadgeStatus(self.isCompiling);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (self.onUpdateCallback) self.onUpdateCallback();
        }
      });
    }, EditorConfig.timing.snippetBatchMs);
  },

  getSnippetSvg: function(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset) {
    return this.getSnippetRenderState(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset).svg;
  },
  _getActiveContentWidthPt: function(scope) {
    var metrics = TypstScopeEvaluator.resolvePageMetrics(scope, this.pageWidthPt, this.pageHeightPt);
    return +metrics.contentWidthPt.toFixed(2);
  },

  getProseBlockState: function(blockCode, rawSource, slotKey, blockStartOffset, scope, extraPrelude) {
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var preamble = this.extractPreambleLines(rawSource, blockCode, 'prose-typst', blockStartOffset);
    var contentWidthPt = this._getActiveContentWidthPt(scope);
    var fullPrelude = (preamble ? preamble + '\n' : '') + (extraPrelude || '');
    var cacheKey = activeFile + ':prose:' + contentWidthPt + ':' + fullPrelude + '\n---\n' + blockCode;

    if (this.proseSvgCache[cacheKey]) {
      return { svg: this.proseSvgCache[cacheKey], error: null, stale: false };
    }
    if (this.proseErrorCache[cacheKey]) {
      return { svg: null, error: this.proseErrorCache[cacheKey], stale: false };
    }
    if (!this.ready || this.pendingProseBlocks[cacheKey]) {
      return { svg: null, error: null, stale: false };
    }

    this.pendingProseBlocks[cacheKey] = true;
    this._proseQueue.push({
      cacheKey: cacheKey,
      contentWidthPt: contentWidthPt,
      prelude: fullPrelude,
      blockCode: blockCode,
    });
    this._scheduleProseBatchFlush();

    // Return null until exact SVG is ready so live HTML renders accurately without stale-text flash
    return { svg: null, error: null, stale: false };
  },

  _scheduleProseBatchFlush: function() {
    var self = this;
    if (this._proseInFlight) {
      this._proseReschedule = true;
      return;
    }
    if (this._proseFlushScheduled) return;
    this._proseFlushScheduled = true;

    setTimeout(function() {
      self._proseFlushScheduled = false;
      var batch = self._proseQueue.splice(0, self._proseQueue.length);
      if (batch.length === 0) return;

      self._proseInFlight = true;
      self._enqueueWasm(async function() {
        var anyUpdated = false;
        try {
          await TypstVFS.syncToTypstWasm($typst);
          var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
          var dirPrefix = activeFile.indexOf('/') !== -1 ? activeFile.slice(0, activeFile.lastIndexOf('/') + 1) : '';
          var batchPath = '/' + dirPrefix + '__prose_batch.typ';
          var compiler = await $typst.getCompiler();

          var groups = [];
          var groupMap = {};
          for (var i = 0; i < batch.length; i++) {
            var it = batch[i];
            var gKey = it.contentWidthPt + '::' + it.prelude;
            if (!groupMap[gKey]) {
              groupMap[gKey] = { contentWidthPt: it.contentWidthPt, prelude: it.prelude, items: [] };
              groups.push(groupMap[gKey]);
            }
            groupMap[gKey].items.push(it);
          }

          for (var g = 0; g < groups.length; g++) {
            var grp = groups[g];
            var header =
              '#set page(width: ' + grp.contentWidthPt + 'pt, height: auto, margin: 0pt, fill: none)\n' +
              '#set text(size: 11pt)\n' +
              (grp.prelude ? grp.prelude + '\n' : '');

            var parts = [];
            for (var k = 0; k < grp.items.length; k++) {
              if (k > 0) parts.push('\n#pagebreak()\n');
              var code = grp.items[k].blockCode;
              parts.push(code && code.trim() ? code : '#v(0pt)');
            }
            var docSrc = header + parts.join('');

            var batchOk = false;
            try {
              if (compiler && typeof compiler.addSource === 'function') {
                await compiler.addSource(batchPath, docSrc);
                var fullSvg = await $typst.svg({ mainFilePath: batchPath });
                var pages = self.extractPagesFromFullSvg(fullSvg, false);
                if (pages.length === grp.items.length) {
                  for (var p = 0; p < grp.items.length; p++) {
                    var item = grp.items[p];
                    delete self.pendingProseBlocks[item.cacheKey];
                    var norm = self.normalizeSnippetSvg(pages[p], 'block-typst');
                    self.proseSvgCache[item.cacheKey] = norm;
                    delete self.proseErrorCache[item.cacheKey];
                  }
                  batchOk = true;
                  anyUpdated = true;
                }
              }
            } catch (_) {
              batchOk = false;
            }

            if (!batchOk) {
              for (var f = 0; f < grp.items.length; f++) {
                var fItem = grp.items[f];
                var singleSrc = header + (fItem.blockCode && fItem.blockCode.trim() ? fItem.blockCode : '#v(0pt)');
                try {
                  if (compiler && typeof compiler.addSource === 'function') {
                    await compiler.addSource(batchPath, singleSrc);
                    var sSvg = await $typst.svg({ mainFilePath: batchPath });
                    delete self.pendingProseBlocks[fItem.cacheKey];
                    if (sSvg && sSvg.indexOf('<svg') !== -1) {
                      self.proseSvgCache[fItem.cacheKey] = self.normalizeSnippetSvg(sSvg, 'block-typst');
                      delete self.proseErrorCache[fItem.cacheKey];
                      anyUpdated = true;
                    }
                  }
                } catch (_) {
                  delete self.pendingProseBlocks[fItem.cacheKey];
                  self.proseErrorCache[fItem.cacheKey] = true;
                }
              }
            }
          }
        } finally {
          self._proseInFlight = false;
          if (anyUpdated && self.onUpdateCallback) {
            self.onUpdateCallback();
          }
          if (self._proseReschedule || self._proseQueue.length > 0) {
            self._proseReschedule = false;
            self._scheduleProseBatchFlush();
          }
        }
      });
    }, EditorConfig.rendering.proseBatchDelayMs);
  },
  // Measures Typst's exact baseline pitch, paragraph spacing, list spacing and
  // bullet indent under the active document rules by querying metadata anchors.
  getLineMetrics: function(rawSource, blockStartOffset) {
    if (!this.ready) return null;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var preamble = this.extractPreambleLines(rawSource, '', 'prose-typst', blockStartOffset);
    var key = activeFile + ':lm2:' + preamble;

    if (this._lineMetricsCache[key]) return this._lineMetricsCache[key];
    if (this._lineMetricsPending[key]) return this._lastLineMetrics || null;

    var self = this;
    this._lineMetricsPending[key] = true;
    this._enqueueWasm(async function() {
      try {
        var compiler = await $typst.getCompiler();
        var dirPrefix = activeFile.indexOf('/') !== -1 ? activeFile.slice(0, activeFile.lastIndexOf('/') + 1) : '';
        var lmPath = '/' + dirPrefix + '__linemetrics_probe.typ';
        var probeSrc =
          '#set page(width: 400pt, height: auto, margin: 0pt)\n' +
          '#set text(size: 11pt)\n' +
          (preamble ? preamble + '\n' : '') +
          '#par[\n' +
          '  Ag #context metadata((y1: here().position().y.pt())) <__lm> \\\n' +
          '  Ag #context metadata((y2: here().position().y.pt())) <__lm>\n' +
          ']\n' +
          '#par[\n' +
          '  Ag #context metadata((y3: here().position().y.pt())) <__lm>\n' +
          ']\n' +
          '- #context metadata((bx: here().position().x.pt(), ly1: here().position().y.pt())) <__lm> Ag\n' +
          '- #context metadata((ly2: here().position().y.pt())) <__lm> Ag\n';
        await compiler.addSource(lmPath, probeSrc);
        var res = await compiler.query({
          mainFilePath: lmPath,
          selector: '<__lm>',
          field: 'value',
        });
        var arr = Array.isArray(res) ? res : (res ? [res] : []);
        var y1 = null, y2 = null, y3 = null, bx = null, ly1 = null, ly2 = null;
        for (var i = 0; i < arr.length; i++) {
          var v = arr[i] && arr[i].value !== undefined ? arr[i].value : arr[i];
          if (!v) continue;
          if (v.y1 !== undefined) y1 = Number(v.y1);
          if (v.y2 !== undefined) y2 = Number(v.y2);
          if (v.y3 !== undefined) y3 = Number(v.y3);
          if (v.bx !== undefined) bx = Number(v.bx);
          if (v.ly1 !== undefined) ly1 = Number(v.ly1);
          if (v.ly2 !== undefined) ly2 = Number(v.ly2);
        }
        if (y1 !== null && y2 !== null && y2 > y1) {
          var lineHeightPt = y2 - y1;
          var parSpacingPt = (y3 !== null && y3 > y2) ? Math.max(0, (y3 - y2) - lineHeightPt) : null;
          var listSpacingPt = (ly1 !== null && ly2 !== null && ly2 > ly1) ? Math.max(0, (ly2 - ly1) - lineHeightPt) : null;
          var bulletIndentPt = (bx !== null && bx > 0) ? bx : null;
          var metrics = {
            lineHeightPt: lineHeightPt,
            parSpacingPt: parSpacingPt,
            listSpacingPt: listSpacingPt,
            bulletIndentPt: bulletIndentPt,
          };
          self._lineMetricsCache[key] = metrics;
          self._lastLineMetrics = metrics;
          if (self.onUpdateCallback) self.onUpdateCallback();
        }
      } catch (_) {
      } finally {
        delete self._lineMetricsPending[key];
      }
    });

    return this._lastLineMetrics || null;
  },


  _computeLineBreakKey: function(rawSource, blockStart, blockEnd, scope, listPrefix) {
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var slice = rawSource.slice(blockStart, blockEnd);
    var contentWidthPt = this._getActiveContentWidthPt(scope);
    var preamble = this.extractPreambleLines(rawSource, slice, 'prose-typst', blockStart);
    var prefixTag = listPrefix || '';
    return {
      key: activeFile + ':' + contentWidthPt + ':' + prefixTag + ':' + blockStart + ':' + preamble + '\n---\n' + slice,
      activeFile: activeFile,
      slice: slice,
      contentWidthPt: contentWidthPt,
      preamble: preamble,
      prefixTag: prefixTag,
    };
  },

  getCachedLineBreaks: function(rawSource, blockStart, blockEnd, scope, listPrefix) {
    var info = this._computeLineBreakKey(rawSource, blockStart, blockEnd, scope, listPrefix);
    return this._lineBreakCache[info.key] || null;
  },

  // Debounced, sticky line-wrap probe: measures Typst's exact lineHeightPt from
  // probed y deltas, fires immediately on first click into a paragraph, and queues
  // (never drops) requests while a probe is in flight.
  // Probes sit at wordEnd so wrapped words drag their probe to the new line; wraps attribute to wordStart.
  // listPrefix ('- '/'+ ') renders straight list items under their real marker for exact wraps.
  getParagraphLineBreaks: function(rawSource, blockStart, blockEnd, scope, listPrefix, passivePrewarm) {
    if (!EditorConfig.rendering.activeLineWrapSync) return null;
    if (!this.ready || blockEnd - blockStart < 16) return null;
    var info = this._computeLineBreakKey(rawSource, blockStart, blockEnd, scope, listPrefix);
    var activeFile = info.activeFile;
    var key = info.key;

    if (this._lineBreakCache[key]) {
      if (!passivePrewarm) {
        this._lastBlockLineBreaks[activeFile] = {
          blockStart: blockStart,
          blockEnd: blockEnd,
          breaks: this._lineBreakCache[key].breaks,
          lineHeightPt: this._lineBreakCache[key].lineHeightPt,
        };
      }
      return this._lineBreakCache[key];
    }

    var self = this;
    var sticky = this._lastBlockLineBreaks[activeFile];
    var isSameBlock = !passivePrewarm && sticky && sticky.blockStart === blockStart;
    var delay = passivePrewarm ? 40 : (isSameBlock ? 140 : 0);

    var runProbe = function(req) {
      if (self._lineBreakInFlight) {
        if (!req.passivePrewarm || !self._lineBreakPendingArgs) {
          self._lineBreakPendingArgs = req;
        }
        return;
      }
      self._lineBreakInFlight = true;
      self._enqueueWasm(async function() {
        try {
          await TypstVFS.syncToTypstWasm($typst);
          var rSlice = req.slice;
          var rStart = req.blockStart;
          var words = [];
          var i = 0;
          while (i < rSlice.length) {
            while (i < rSlice.length && /\s/.test(rSlice[i])) i++;
            if (i >= rSlice.length) break;
            var ws = i;
            while (i < rSlice.length && !/\s/.test(rSlice[i])) i++;
            var we = i;
            var prefix = rSlice.slice(0, we);
            var dCount = (prefix.match(/\$/g) || []).length;
            var ob = (prefix.match(/\[/g) || []).length - (prefix.match(/\]/g) || []).length;
            var op = (prefix.match(/\(/g) || []).length - (prefix.match(/\)/g) || []).length;
            var qCount = (prefix.match(/"/g) || []).length;
            if (dCount % 2 === 0 && ob === 0 && op === 0 && qCount % 2 === 0 && !/\/\/[^\n]*$/.test(prefix)) {
              words.push({ ws: ws, we: we });
            }
          }
          if (words.length < 2) {
            self._lineBreakCache[req.key] = { breaks: [], lineHeightPt: null };
            return;
          }

          var parts = ['#set page(width: ' + req.contentWidthPt + 'pt, height: auto, margin: 0pt)\n#set text(size: 11pt)\n'];
          if (req.preamble) parts.push(req.preamble + '\n');
          if (req.prefixTag) parts.push(req.prefixTag);
          var last = 0;
          for (var w = 0; w < words.length; w++) {
            var wd = words[w];
            parts.push(rSlice.slice(last, wd.we));
            parts.push('#context metadata((ws: ' + (rStart + wd.ws) + ', y: here().position().y.pt())) <__lb>');
            last = wd.we;
          }
          parts.push(rSlice.slice(last));

          var compiler = await $typst.getCompiler();
          var dirPrefix = req.activeFile.indexOf('/') !== -1 ? req.activeFile.slice(0, req.activeFile.lastIndexOf('/') + 1) : '';
          var lbPath = '/' + dirPrefix + '__linebreak_probe.typ';
          await compiler.addSource(lbPath, parts.join(''));
          var queried = await compiler.query({
            mainFilePath: lbPath,
            selector: '<__lb>',
            field: 'value',
          });
          var rows = Array.isArray(queried) ? queried : (queried ? [queried] : []);
          var breaks = [];
          var deltas = [];
          var prevY = null;
          for (var r = 0; r < rows.length; r++) {
            var v = rows[r] && rows[r].value !== undefined ? rows[r].value : rows[r];
            var wsAbs = Number(v?.ws);
            var y = Number(v?.y);
            if (isNaN(wsAbs) || isNaN(y)) continue;
            if (prevY !== null && y > prevY + 4) {
              breaks.push(wsAbs);
              deltas.push(y - prevY);
            }
            prevY = y;
          }

          var lineHeightPt = null;
          if (deltas.length > 0) {
            deltas.sort(function(a, b) { return a - b; });
            lineHeightPt = deltas[Math.floor(deltas.length / 2)];
          }

          var entryVal = { breaks: breaks, lineHeightPt: lineHeightPt };
          self._lineBreakCache[req.key] = entryVal;
          if (!req.passivePrewarm) {
            var prev = self._lastBlockLineBreaks[req.activeFile];
            var prevSig = prev ? prev.breaks.join(',') : '';
            self._lastBlockLineBreaks[req.activeFile] = {
              blockStart: req.blockStart,
              blockEnd: req.blockEnd,
              breaks: breaks,
              lineHeightPt: lineHeightPt,
            };
            if ((breaks.join(',') !== prevSig || !prev) && self.onUpdateCallback) {
              self.onUpdateCallback();
            }
          }
        } catch (_) {
        } finally {
          self._lineBreakInFlight = false;
          var nextReq = self._lineBreakPendingArgs;
          self._lineBreakPendingArgs = null;
          if (nextReq) {
            runProbe(nextReq);
          }
        }
      });
    };

    var reqObj = {
      key: key,
      activeFile: activeFile,
      blockStart: blockStart,
      blockEnd: blockEnd,
      slice: info.slice,
      contentWidthPt: info.contentWidthPt,
      preamble: info.preamble,
      prefixTag: info.prefixTag,
      passivePrewarm: Boolean(passivePrewarm),
    };

    if (passivePrewarm) {
      runProbe(reqObj);
      return null;
    }

    clearTimeout(this._lineBreakTimer);
    this._lineBreakTimer = setTimeout(function() {
      runProbe(reqObj);
    }, delay);

    if (isSameBlock && sticky.breaks.length > 0) {
      return {
        breaks: sticky.breaks.filter(function(o) { return o > blockStart && o < blockEnd; }),
        lineHeightPt: sticky.lineHeightPt || null,
      };
    }
    return null;
  },

  // Split a full-document SVG into per-page SVGs by string scanning instead of
  // DOMParser + XMLSerializer. Parsing a 1.5 MB document into DOM and
  // re-serializing every page dominated steady-state keystroke latency
  // (about 80 ms on a 7-page letter document); index arithmetic over the
  // same string keeps extraction in the single-digit milliseconds. The
  // renderer emits pages as flat sibling <g class="typst-page"> groups, so
  // the approach only needs matching <g>…</g> boundaries — no entity-aware
  // HTML parsing. Any structure we cannot carve up that way falls back to
  // the DOM implementation below, which stays authoritative for odd shapes.
  extractPagesFromFullSvg: function(svgStr, updateMetrics) {
    var shouldUpdate = updateMetrics !== false;
    if (!svgStr || svgStr.indexOf('<svg') === -1) return svgStr ? [svgStr] : [];
    try {
      var carved = this._carvePagesFromString(svgStr, shouldUpdate);
      if (carved) return carved;
    } catch (e) {
      console.warn('String page carving failed, falling back to DOM path:', e);
    }
    return this._extractPagesFromFullSvgDom(svgStr, shouldUpdate);
  },

  _carvePagesFromString: function(svgStr, updateMetrics) {
    var defaultW = pxToPt(EditorConfig.page.widthPx);
    var defaultH = pxToPt(EditorConfig.page.heightPx);

    var rootOpenEnd = svgStr.indexOf('>', svgStr.indexOf('<svg'));
    var rootOpen = svgStr.slice(svgStr.indexOf('<svg'), rootOpenEnd + 1);
    if (!rootOpenEnd || rootOpen.indexOf('typst-doc') === -1) return null;

    var rootClose = svgStr.lastIndexOf('</svg>');
    if (rootClose < rootOpenEnd) return null;

    var vbMatch = rootOpen.match(/viewBox="([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)"/);
    var rootVbW = vbMatch ? parseFloat(vbMatch[3]) : defaultW;
    var rootVbH = vbMatch ? parseFloat(vbMatch[4]) : defaultH;

    var topLevel = [];
    var sharedStyles = [];
    var tagRe = /<(\/?)([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    var depth = 0;
    var m;
    while ((m = tagRe.exec(svgStr)) !== null) {
      if (m.index >= rootClose) break;
      if (m[2] === 'svg') continue;
      // Raw-text script and style contents can confuse tag-boundary tracking;
      // skip them while retaining top-level styles as shared document prolog.
      // Scripts are intentionally excluded, matching the DOM extractor.
      if (m[1] !== '/' && m[4] !== '/' && (m[2] === 'script' || m[2] === 'style')) {
        var rawClose = svgStr.indexOf('</' + m[2] + '>', m.index + m[0].length);
        if (rawClose === -1) return null;
        if (depth === 0 && m[2] === 'style') {
          sharedStyles.push(svgStr.slice(m.index, rawClose + m[2].length + 3));
        }
        tagRe.lastIndex = rawClose + m[2].length + 3;
        continue;
      }
      if (m[1] === '/' && (m[2] === 'script' || m[2] === 'style')) {
        tagRe.lastIndex = m.index + m[0].length;
        continue;
      }
      var isClose = m[1] === '/';
      var isSelfClose = m[4] === '/';
      if (isClose) {
        depth--;
        if (depth === 0) {
          var node = topLevel[topLevel.length - 1];
          if (node) node.end = m.index + m[0].length;
        }
        if (depth < 0) depth = 0;
      } else if (!isSelfClose) {
        if (depth === 0) topLevel.push({ start: m.index, end: -1, openTag: m[0] });
        depth++;
      }
    }
    if (topLevel.length === 0) return null;
    for (var t = 0; t < topLevel.length; t++) {
      if (topLevel[t].end === -1) return null;
    }

    var ensuredSvg = svgStr.indexOf('xmlns:xlink') === -1
      ? svgStr.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ')
      : svgStr;

    var pageNodes = [];
    var shared = sharedStyles.slice();
    for (var i = 0; i < topLevel.length; i++) {
      var nd = topLevel[i];
      if (/^<g[\s>]/.test(nd.openTag) && nd.openTag.indexOf('typst-page') !== -1) pageNodes.push(nd);
      else shared.push(svgStr.slice(nd.start, nd.end));
    }

    if (pageNodes.length === 0) {
      if (updateMetrics) {
        if (!isNaN(rootVbW) && rootVbW > 50) this.pageWidthPt = rootVbW;
        if (!isNaN(rootVbH) && rootVbH > 50) this.pageHeightPt = rootVbH;
      }
      return [ensuredSvg];
    }

    var xlink = rootOpen.indexOf('xmlns:xlink') === -1
      ? ' xmlns:xlink="http://www.w3.org/1999/xlink"'
      : '';

    if (pageNodes.length === 1) {
      var pg0 = pageNodes[0];
      var m0 = pg0.openTag.match(/data-page-width="([\d.]+)"/);
      var m1 = pg0.openTag.match(/data-page-height="([\d.]+)"/);
      var pw0 = m0 ? parseFloat(m0[1]) : rootVbW;
      var ph0 = m1 ? parseFloat(m1[1]) : rootVbH;
      if (updateMetrics) {
        if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
        if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
      }
      return [ensuredSvg];
    }

    var yOffsets = [];
    for (var p = 0; p < pageNodes.length; p++) {
      var trMatch = pageNodes[p].openTag.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
      yOffsets.push(trMatch && trMatch[2] !== undefined ? parseFloat(trMatch[2]) : p * defaultH);
    }

    var sharedPrefix = shared.join('');
    var pages = [];
    for (var k = 0; k < pageNodes.length; k++) {
      var pn = pageNodes[k];
      var wMatch = pn.openTag.match(/data-page-width="([\d.]+)"/);
      var hMatch = pn.openTag.match(/data-page-height="([\d.]+)"/);
      var pw = (wMatch ? parseFloat(wMatch[1]) : 0) || rootVbW || this.pageWidthPt || defaultW;
      var inferredH = (k + 1 < yOffsets.length && yOffsets[k + 1] > yOffsets[k])
        ? yOffsets[k + 1] - yOffsets[k]
        : (rootVbH - yOffsets[k] > 50 ? rootVbH - yOffsets[k] : defaultH);
      var ph = (hMatch ? parseFloat(hMatch[1]) : 0) || inferredH || this.pageHeightPt || defaultH;
      if (updateMetrics && k === 0) {
        this.pageWidthPt = pw;
        this.pageHeightPt = ph;
      }
      // body = full original <g (attrs)>open tag…</g>. Replace only the
      // transform attribute inside the open tag, keep every other attribute.
      var body = svgStr.slice(pn.start, pn.end);
      var openTagEnd = body.indexOf('>') + 1;
      var openTag = body.slice(0, openTagEnd);
      var openNoTransform = openTag.replace(/\s+transform="[^"]*"/, '');
      pages.push(
        '<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg"' + xlink + '>' +
          sharedPrefix +
          openNoTransform.replace('<g', '<g transform="translate(0, 0)"') +
          body.slice(openTagEnd) +
          '</svg>'
      );
    }
    return pages;
  },

  _extractPagesFromFullSvgDom: function(svgStr, updateMetrics) {
    var defaultW = pxToPt(EditorConfig.page.widthPx);
    var defaultH = pxToPt(EditorConfig.page.heightPx);
    try {
      var ensuredSvg = svgStr;
      if (ensuredSvg.indexOf('xmlns:xlink') === -1) {
        ensuredSvg = ensuredSvg.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
      }
      var parser = new DOMParser();
      // Parse as HTML first: renderer SVG bytes with an unbound prefix or a
      // stray byte make the XML parser log "XML Parsing Error" to the console
      // on every keystroke, even though we recover. The HTML parser recovers
      // silently, and the structure queries below only need elements and
      // attributes, which it preserves.
      var doc = parser.parseFromString(ensuredSvg, 'text/html');
      var rootSvg = doc.querySelector('svg');
      if (!rootSvg) return [svgStr];

      var vbAttr = rootSvg.getAttribute('viewBox') || '';
      var vbParts = vbAttr.trim().split(/\s+/);
      var rootVbW = vbParts.length === 4 ? parseFloat(vbParts[2]) : defaultW;
      var rootVbH = vbParts.length === 4 ? parseFloat(vbParts[3]) : defaultH;

      var pageGroups = rootSvg.querySelectorAll('g.typst-page');
      if (!pageGroups || pageGroups.length === 0) {
        if (updateMetrics) {
          if (!isNaN(rootVbW) && rootVbW > 50) this.pageWidthPt = rootVbW;
          if (!isNaN(rootVbH) && rootVbH > 50) this.pageHeightPt = rootVbH;
        }
        return [ensuredSvg];
      }

      if (pageGroups.length === 1) {
        var pg0 = pageGroups[0];
        var pw0 = parseFloat(pg0.getAttribute('data-page-width')) || rootVbW;
        var ph0 = parseFloat(pg0.getAttribute('data-page-height')) || rootVbH;
        if (updateMetrics) {
          if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
          if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
        }
        return [ensuredSvg];
      }

      var serializer = new XMLSerializer();
      var defs = [];
      var sharedNodes = rootSvg.querySelectorAll('defs, style');
      for (var d = 0; d < sharedNodes.length; d++) {
        if (!sharedNodes[d].closest('g.typst-page')) {
          defs.push(serializer.serializeToString(sharedNodes[d]));
        }
      }

      var yOffsets = [];
      for (var pIdx = 0; pIdx < pageGroups.length; pIdx++) {
        var tr = pageGroups[pIdx].getAttribute('transform') || '';
        var trMatch = tr.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
        yOffsets.push(trMatch && trMatch[2] !== undefined ? parseFloat(trMatch[2]) : pIdx * defaultH);
      }

      var pages = [];
      for (var i = 0; i < pageGroups.length; i++) {
        var pg = pageGroups[i];
        var pw = parseFloat(pg.getAttribute('data-page-width')) || rootVbW || this.pageWidthPt || defaultW;
        var inferredH = (i + 1 < yOffsets.length && yOffsets[i + 1] > yOffsets[i])
          ? yOffsets[i + 1] - yOffsets[i]
          : (rootVbH - yOffsets[i] > 50 ? rootVbH - yOffsets[i] : defaultH);
        var ph = parseFloat(pg.getAttribute('data-page-height')) || inferredH || this.pageHeightPt || defaultH;
        if (updateMetrics && i === 0) {
          this.pageWidthPt = pw;
          this.pageHeightPt = ph;
        }
        var clone = pg.cloneNode(true);
        clone.setAttribute('transform', 'translate(0, 0)');
        var pageSvg =
          '<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
          defs.join('') +
          serializer.serializeToString(clone) +
          '</svg>';
        pages.push(pageSvg);
      }
      return pages;
    } catch (e) {
      console.error('extractPagesFromFullSvg failed:', e);
      return [svgStr];
    }
  },

  detectNaturalPageBreaks: async function(rawSource, astNodes) {
    if (!astNodes || astNodes.length === 0) {
      return { naturalBreaks: [], pageStarts: [0], anchors: [] };
    }
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var cacheKey = activeFile + ':' + rawSource;
    if (this._probeCacheKey === cacheKey && this._probeCacheVal) {
      return this._probeCacheVal;
    }

    var explicitBreaks = [];
    var coarseProbes = []; // { attrOffset, insertOffset }

    var isInsideCommentLineAt = function(pos) {
      var ls = rawSource.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
      var lineBefore = rawSource.slice(ls, pos);
      return /(?:^|\s)\/\//.test(lineBefore);
    };

    var isSafeProbePoint = function(pStart, pos) {
      if (pos <= pStart || pos > rawSource.length) return false;
      if (isInsideCommentLineAt(pos)) return false;
      var prefixSlice = rawSource.slice(pStart, pos);
      var dollarCount = (prefixSlice.match(/\$/g) || []).length;
      var openBrk = (prefixSlice.match(/\[/g) || []).length - (prefixSlice.match(/\]/g) || []).length;
      var openPar = (prefixSlice.match(/\(/g) || []).length - (prefixSlice.match(/\)/g) || []).length;
      var quoteCount = (prefixSlice.match(/"/g) || []).length;
      return dollarCount % 2 === 0 && quoteCount % 2 === 0 && openBrk === 0 && openPar === 0;
    };

    var addParagraphCoarseProbes = function(pStart, pEnd) {
      coarseProbes.push({ attrOffset: pStart, insertOffset: pStart });
      if (pEnd - pStart > 180) {
        var step = 200;
        var cursor = pStart + step;
        while (cursor < pEnd - 12) {
          var sp = rawSource.indexOf(' ', cursor);
          if (sp === -1 || sp >= pEnd - 6) break;
          if (isSafeProbePoint(pStart, sp)) {
            var nextWordStart = sp + 1;
            while (nextWordStart < pEnd && rawSource[nextWordStart] === ' ') nextWordStart++;
            var nextSp = rawSource.indexOf(' ', nextWordStart);
            var nextNl = rawSource.indexOf('\n', nextWordStart);
            var we = pEnd;
            if (nextSp !== -1 && nextSp < we) we = nextSp;
            if (nextNl !== -1 && nextNl < we) we = nextNl;
            if (we > nextWordStart && isSafeProbePoint(pStart, we)) {
              coarseProbes.push({ attrOffset: nextWordStart, insertOffset: we });
            }
          }
          cursor = sp + step;
        }
      }
      if (pEnd > pStart && !isInsideCommentLineAt(pEnd)) {
        coarseProbes.push({ attrOffset: pEnd, insertOffset: pEnd });
      }
    };

    var collectProbes = function(nodeList) {
      for (var i = 0; i < nodeList.length; i++) {
        var n = nodeList[i];
        if (n.type === 'pagebreak') {
          explicitBreaks.push(n.end);
          continue;
        }
        if (
          n.type === 'empty-line' ||
          n.type === 'directive' ||
          n.type === 'comment-line' ||
          n.type === 'code-group' ||
          n.type === 'vspace'
        ) {
          continue;
        }
        if (n.type === 'container-block' && Array.isArray(n.children)) {
          collectProbes(n.children);
          continue;
        }
        if (n.type === 'table-block' && Array.isArray(n.cells)) {
          for (var c = 0; c < n.cells.length; c++) {
            var cell = n.cells[c];
            if (cell && cell.bodyStart < cell.bodyEnd) {
              coarseProbes.push({ attrOffset: cell.bodyStart, insertOffset: cell.bodyStart });
            }
          }
          continue;
        }
        if (n.type === 'typst-wasm-block' && (n.fnName === 'pseudocode-list' || n.fnName === 'pseudocode')) {
          var brkOpen = rawSource.indexOf('[', n.callStart);
          if (brkOpen !== -1 && brkOpen < n.end) {
            var bodySlice = rawSource.slice(brkOpen + 1, n.end - 1);
            var lineRe = /^(\s*[+-]\s+)/gm;
            var lm;
            while ((lm = lineRe.exec(bodySlice)) !== null) {
              var pOff = brkOpen + 1 + lm.index + lm[0].length;
              coarseProbes.push({ attrOffset: pOff, insertOffset: pOff });
            }
          }
          continue;
        }
        if (n.type === 'heading' || n.type === 'list-item') {
          if (n.markerEnd !== undefined && n.markerEnd <= n.end) {
            addParagraphCoarseProbes(n.markerEnd, n.end);
          }
          continue;
        }
        if (n.type === 'func-quoted-block') {
          coarseProbes.push({ attrOffset: n.callStart, insertOffset: n.callStart });
          continue;
        }
        if (n.type === 'paragraph') {
          addParagraphCoarseProbes(n.start, n.end);
          continue;
        }
        var blkStart = n.callStart !== undefined ? n.callStart : n.start;
        coarseProbes.push({ attrOffset: blkStart, insertOffset: blkStart });
      }
    };

    collectProbes(astNodes);

    var runProbeQuery = async function(compiler, probePath, probeList) {
      var byInsert = new Map();
      for (var i = 0; i < probeList.length; i++) {
        var pr = probeList[i];
        if (!byInsert.has(pr.insertOffset)) byInsert.set(pr.insertOffset, pr);
      }
      var sorted = Array.from(byInsert.values()).sort(function(a, b) {
        return a.insertOffset - b.insertOffset;
      });

      var probeParts = [];
      var lastPos = 0;
      for (var pIdx = 0; pIdx < sorted.length; pIdx++) {
        var item = sorted[pIdx];
        var off = item.insertOffset;
        if (off < lastPos || off > rawSource.length) continue;
        probeParts.push(rawSource.slice(lastPos, off));
        probeParts.push(
          '#context metadata((o: ' + item.attrOffset +
          ', io: ' + off +
          ', p: here().page()' +
          ', pp: here().position().at("page", default: here().page())' +
          ', x: here().position().x.pt()' +
          ', y: here().position().y.pt())) <__pb>'
        );
        lastPos = off;
      }
      probeParts.push(rawSource.slice(lastPos));
      await compiler.addSource(probePath, probeParts.join(''));
      var queried = await compiler.query({
        mainFilePath: probePath,
        selector: '<__pb>',
        field: 'value',
      });
      var results = Array.isArray(queried) ? queried : (queried ? [queried] : []);
      var parsed = [];
      for (var r = 0; r < results.length; r++) {
        var entry = results[r];
        var val = entry && entry.value !== undefined ? entry.value : entry;
        var o = Number(val?.o ?? val?.offset);
        var io = Number(val?.io ?? o);
        var p = Number(val?.p ?? val?.page);
        var pp = Number(val?.pp ?? p);
        var xPt = Number(val?.x ?? 0);
        var yPt = Number(val?.y ?? 0);
        if (!pp || isNaN(o)) continue;
        parsed.push({ o: o, io: io, p: p, pp: pp, x: xPt, y: yPt });
      }
      parsed.sort(function(a, b) { return a.io - b.io; });
      return parsed;
    };

    var isPageTransition = function(prev, cur) {
      if (!prev) return false;
      if (cur.pp > prev.pp) return true;
      if (cur.pp === prev.pp && (cur.p !== prev.p || cur.y < prev.y - 40)) return true;
      return false;
    };

    try {
      var compiler = await $typst.getCompiler();
      var dirPrefix = activeFile.indexOf('/') !== -1 ? activeFile.slice(0, activeFile.lastIndexOf('/') + 1) : '';
      var probePath = '/' + dirPrefix + '__pagebreak_probe.typ';

      // Pass 1: Coarse
      var coarseAnchors = await runProbeQuery(compiler, probePath, coarseProbes);

      // Pass 2: Word-exact refinement inside transition windows only (probe at wordEnd, attribute to wordStart)
      var refineProbes = [];
      var coarsePrev = null;
      for (var ca = 0; ca < coarseAnchors.length; ca++) {
        var curA = coarseAnchors[ca];
        if (coarsePrev && isPageTransition(coarsePrev, curA) && curA.io - coarsePrev.io > 24) {
          var isExplicitWindow = explicitBreaks.some(function(eb) {
            return eb <= curA.io && eb >= coarsePrev.io;
          });
          if (!isExplicitWindow) {
            refineProbes.push({ attrOffset: coarsePrev.o, insertOffset: coarsePrev.io });
            var scan = coarsePrev.io;
            while (scan < curA.io) {
              while (scan < curA.io && /\s/.test(rawSource[scan])) scan++;
              if (scan >= curA.io) break;
              var wss = scan;
              while (scan < curA.io && !/\s/.test(rawSource[scan])) scan++;
              var wee = scan;
              if (wee > wss && isSafeProbePoint(coarsePrev.io, wee)) {
                refineProbes.push({ attrOffset: wss, insertOffset: wee });
              }
            }
          }
        }
        coarsePrev = curA;
      }

      var allAnchors = coarseAnchors;
      if (refineProbes.length > 0) {
        allAnchors = await runProbeQuery(compiler, probePath, coarseProbes.concat(refineProbes));
      }

      var naturalBreaks = [];
      var pageStarts = [0];
      var anchors = [];
      var lastAnchor = null;

      for (var i = 0; i < allAnchors.length; i++) {
        var a = allAnchors[i];
        anchors.push({ o: a.o, p: a.pp, x: a.x, y: a.y });
        if (lastAnchor && isPageTransition(lastAnchor, a)) {
          var prevPageStart = pageStarts[pageStarts.length - 1] || 0;
          var isExplicit = explicitBreaks.some(function(eb) { return eb <= a.o && eb >= prevPageStart; });
          if (!isExplicit) {
            naturalBreaks.push(a.o);
          }
          pageStarts.push(a.o);
        }
        lastAnchor = a;
      }

      var resVal = { naturalBreaks: naturalBreaks, pageStarts: pageStarts, anchors: anchors };
      this._probeCacheKey = cacheKey;
      this._probeCacheVal = resVal;
      return resVal;
    } catch (err) {
      console.warn('Typst natural page-break introspection failed:', err);
      return { naturalBreaks: [], pageStarts: [0], anchors: [] };
    }
  },

  _compileVector: async function(compiler, mainPath, diagMode, useIncremental) {
    // The persistent incremental server and the render session must advance
    // together: each rendered delta assumes the previously merged document.
    // Deferred diagnostic-only compiles produce unrendered intermediate
    // artifacts, so they must not consume that shared state. Callers pass
    // useIncremental=false when diagnostics are needed but the artifact will
    // not be merged into the persistent render session.
    var incremental = useIncremental !== false;
    // Preferred path: the persistent IncrementalServer (created once in
    // _initIncrementalPipeline). It remembers the previous document, so edit
    // compiles produce a compact bincode delta instead of a full artifact.
    // Feeding that delta into the persistent render session with
    // action:'merge' also reuses the renderer's module and glyph state
    // instead of redecoding the unchanged document bytes.
    if (incremental && this._incrServer && this._renderSession) {
      try {
        return await compiler.compile({
          mainFilePath: mainPath,
          format: 'vector',
          diagnostics: diagMode,
          incrementalServer: this._incrServer,
        });
      } catch (incrErr) {
        if (incrErr && (Array.isArray(incrErr) || incrErr.diagnostics)) {
          throw incrErr;
        }
        console.warn('Persistent IncrementalServer compile failed; resynchronizing:', incrErr);
        this._resynchronizeIncrementalState();
        throw incrErr;
      }
    }
    if (incremental && this.incrementalEnabled && this._incrSupported && typeof compiler.withIncrementalServer === 'function') {
      try {
        return await compiler.withIncrementalServer(async function(incrServer) {
          return await compiler.compile({
            mainFilePath: mainPath,
            format: 'vector',
            diagnostics: diagMode,
            incrementalServer: incrServer,
          });
        });
      } catch (incrErr) {
        if (incrErr && (Array.isArray(incrErr) || incrErr.diagnostics)) {
          throw incrErr;
        }
        console.warn('IncrementalServer fallback to standard compile:', incrErr);
        this._incrSupported = false;
      }
    }
    return await compiler.compile({
      mainFilePath: mainPath,
      format: 'vector',
      diagnostics: diagMode,
    });
  },

  // Load vector data into the renderer session and produce the full-document
  // SVG. The persistent session (created in _initIncrementalPipeline) is fed
  // bincode deltas via action:'merge' per keystroke: the Rust side keeps its
  // glyph/module state, so this stays O(delta) instead of O(document). A
  // 'reset' (full reload) happens when the session is fresh, after a merge
  // failure or file switch, or after a bounded run of merges keeps stale
  // renderer-side glyphs from accumulating.
  _renderVectorToSvg: async function(vectorData, mainPath) {
    var self = this;
    if (vectorData && this._renderSession && this._renderSessionSupported) {
      try {
        var session = this._renderSession;
        var action = this._renderSessionFresh ? 'reset' : 'merge';
        if (typeof session.manipulateData === 'function') {
          await session.manipulateData({ action: action, data: vectorData });
        } else if (typeof $typst.manipulateData === 'function') {
          await $typst.manipulateData(session, action, vectorData);
        } else {
          throw new Error('Render session cannot accept vector data.');
        }
        self._renderSessionFresh = false;
        // Note: never renderSvgDiff here — it emits a patch document (empty
        // page groups with data-reuse-from markers, meant for DOM patching),
        // not a standalone SVG. fullSvg consumers need the complete document,
        // so always serialize the full session state via renderSvg below. The
        // merge above still keeps glyph/module state alive on the Rust side.
        if (typeof session.renderSvg === 'function') {
          var svgOut = await session.renderSvg({ format: 'vector', renderSession: session });
          if (svgOut && svgOut.indexOf('<svg') !== -1) {
            if (action === 'reset') {
              self._mergedDeltaCount = 0;
            } else {
              self._mergedDeltaCount++;
              if (self._mergedDeltaCount >= 20) {
                // Rebase both ends of the incremental sequence after a bounded
                // run of merges. This keeps stale renderer-side glyphs from
                // accumulating indefinitely; the next compile produces a full
                // document for a freshly reset session.
                try {
                  if (self._incrServer && typeof self._incrServer.reset === 'function') {
                    self._incrServer.reset();
                  }
                  if (typeof session.reset === 'function') {
                    session.reset();
                  }
                } catch (rebaseErr) {
                  console.warn('Incremental state rebase failed:', rebaseErr);
                }
                self._renderSessionFresh = true;
                self._mergedDeltaCount = 0;
              }
            }
            return svgOut;
          }
        } else {
          throw new Error('Render session cannot render SVG.');
        }
      } catch (sessErr) {
        console.warn('Persistent RenderSession fallback to $typst.svg:', sessErr);
        // A failed merge leaves both sides in an unknown state: the session
        // relative to the current document, and the incremental server
        // relative to whoever consumes its output. Reset the increment
        // server too so the next compile packs a full document that the
        // replacement session can load with 'reset'.
        this._renderSession = null;
        this._renderSessionFresh = true;
        this._mergedDeltaCount = 0;
        try {
          if (self._incrServer && typeof self._incrServer.reset === 'function') {
            self._incrServer.reset();
          }
        } catch (resetErr) {
          console.warn('IncrementalServer reset after merge failure failed:', resetErr);
        }
        await this._initIncrementalPipeline().catch(function() {});
      }
    }
    if (vectorData && this._renderSessionSupported && typeof $typst.getRenderer === 'function') {
      try {
        var renderer = await $typst.getRenderer();
        if (renderer && typeof renderer.runWithSession === 'function') {
          var svgOut2 = await renderer.runWithSession(async function(session) {
            if (typeof session.manipulateData === 'function') {
              await session.manipulateData({ action: 'reset', data: vectorData });
            } else if (typeof renderer.manipulateData === 'function') {
              await renderer.manipulateData(session, 'reset', vectorData);
            }
            if (typeof session.renderSvg === 'function') {
              return await session.renderSvg({ format: 'vector', renderSession: session });
            }
            return null;
          });
          if (svgOut2 && svgOut2.indexOf('<svg') !== -1) {
            return svgOut2;
          }
        }
      } catch (sessErr) {
        console.warn('Incremental RenderSession fallback to $typst.svg:', sessErr);
        this._renderSessionSupported = false;
      }
    }
    if (vectorData) {
      try {
        return await $typst.svg({ vectorData: vectorData });
      } catch (vecSvgErr) {
        console.warn('vectorData SVG render fallback to mainFilePath:', vecSvgErr);
      }
    }
    return await $typst.svg({ mainFilePath: mainPath });
  },

  compileDocumentFull: function(rawSource, astNodes, cb, opts) {
    var self = this;
    if (!this.ready) return;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var force = Boolean(opts && opts.force);

    if (!force && this._lastCompiledSource === rawSource && this._lastCompiledFile === activeFile) {
      if (cb) cb(null, this.fullSvg);
      return;
    }

    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);

    // A compile is already running for an older revision of the document.
    // Scheduling a parallel compile would defeat the debounce AND serialize a
    // doomed full-document run ahead of the latest source. Instead remember
    // only the newest request (older pending ones are obsolete) and continue
    // without debounce as soon as the in-flight run finishes — an edit made
    // while compiling costs zero extra wait beyond the compile itself.
    if (this._compileInFlight) {
      this._pendingCompileReq = {
        rawSource: rawSource,
        astNodes: astNodes,
        activeFile: activeFile,
        cb: cb,
        force: force,
      };
      return;
    }

    this._scheduleCompileRun(rawSource, astNodes, activeFile, cb, force, EditorConfig.timing.wasmCompileDebounceMs);
  },

  _scheduleCompileRun: function(rawSource, astNodes, activeFile, cb, force, delay) {
    var self = this;
    this._compileTimer = setTimeout(function() {
      clearTimeout(self._spinnerTimer);
      self._spinnerTimer = setTimeout(function() {
        self.isCompiling = true;
        self.updateBadgeStatus(true);
      }, EditorConfig.timing.spinnerShowDelayMs);

      self._compileInFlight = true;
      self._enqueueWasm(async function() {
        try {
          await TypstVFS.syncToTypstWasm($typst);
          var mainPath = '/' + TypstVFS.normalizePath(activeFile);
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.addSource === 'function') {
            await compiler.addSource(mainPath, rawSource);
          }

          var immediateDiagMode = self.fastCompileMode ? 'none' : 'full';
          var tCompile0 = performance.now();
          var compiled = compiler && typeof compiler.compile === 'function'
            ? await self._compileVector(compiler, mainPath, immediateDiagMode)
            : null;
          self.lastCompileMs = +(performance.now() - tCompile0).toFixed(1);
          self._compileCount++;

          if (self._compileCount % 25 === 0 && compiler && typeof compiler.evictCache === 'function') {
            try {
              await compiler.evictCache(30000);
            } catch (_) {}
          }

          var vectorData = compiled && compiled.result
            ? compiled.result
            : (compiled instanceof Uint8Array ? compiled : null);

          if (!self.fastCompileMode) {
            var rawDiags = compiled && Array.isArray(compiled.diagnostics) ? compiled.diagnostics : [];
            self.diagnostics = rawDiags
              .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
              .filter(Boolean);
          }

          var svgStr = null;
          if (vectorData || (!self.fastCompileMode && self.diagnostics.length === 0)) {
            svgStr = await self._renderVectorToSvg(vectorData, mainPath);
          }

          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;

          if (svgStr && svgStr.indexOf('<svg') !== -1) {
            self._lastCompiledSource = rawSource;
            self._lastCompiledFile = activeFile;
            self.fullSvg = svgStr;
            var extractedPages = self.extractPagesFromFullSvg(svgStr, true);
            self.pageSvgs = extractedPages;
            self.pageCount = extractedPages.length;

            if (self.pageWidthPt > 100) {
              EditorConfig.page.widthPx = +(self.pageWidthPt / EditorConfig.page.ptPerPx).toFixed(1);
            }
            if (self.pageHeightPt > 100) {
              EditorConfig.page.heightPx = +(self.pageHeightPt / EditorConfig.page.ptPerPx).toFixed(1);
            }

            if (!self.fastCompileMode && astNodes) {
              var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
              self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
              self.pageStartOffsets = breakInfo.pageStarts;
              self.svgAnchorPoints = breakInfo.anchors || [];
            }
          }

          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(null, svgStr);

          if (self.fastCompileMode) {
            self._scheduleDeferredDiagnosticsAndProbes(rawSource, astNodes, activeFile, cb);
          }
        } catch (err) {
          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
        } finally {
          // Hand over to whatever newer source arrived while this compile was
          // running (captured by compileDocumentFull). Zero delay: it has
          // already waited out the in-flight compile.
          self._compileInFlight = false;
          var next = self._pendingCompileReq;
          self._pendingCompileReq = null;
          if (next) {
            self._scheduleCompileRun(
              next.rawSource,
              next.astNodes,
              next.activeFile,
              next.cb,
              next.force,
              0,
            );
          }
        }
      });
    }, delay);
  },

  _scheduleDeferredDiagnosticsAndProbes: function(rawSource, astNodes, activeFile, cb) {
    var self = this;
    clearTimeout(this._fullDiagTimer);
    this._fullDiagTimer = setTimeout(function() {
      if ((TypstVFS.activeFile || EditorConfig.files.defaultMain) !== activeFile) return;
      self._enqueueWasm(async function() {
        var mainPath = '/' + TypstVFS.normalizePath(activeFile);
        var compiler = await $typst.getCompiler();
        if (!compiler) return;

        try {
          if (typeof compiler.compile === 'function') {
            var compiledFull = await self._compileVector(compiler, mainPath, 'full', false);
            var rawDiags = compiledFull && Array.isArray(compiledFull.diagnostics) ? compiledFull.diagnostics : [];
            self.diagnostics = rawDiags
              .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
              .filter(Boolean);
          }
        } catch (err) {
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
        }

        if (astNodes) {
          var prevBreaksSig = (self.naturalPageBreakOffsets || []).join(',');
          var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
          self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
          self.pageStartOffsets = breakInfo.pageStarts;
          self.svgAnchorPoints = breakInfo.anchors || [];
          if (breakInfo.naturalBreaks.join(',') !== prevBreaksSig && self.onUpdateCallback) {
            self.onUpdateCallback();
          }
        }

        self.updateBadgeStatus(false);
        if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
        if (cb) cb(null, self.fullSvg);
      });
    }, EditorConfig.timing.fastDiagDebounceMs);
  },

  compilePdf: async function(rawSource) {
    if (!this.ready) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    return await this._enqueueWasm(async function() {
      await TypstVFS.syncToTypstWasm($typst);
      var mainPath = '/' + TypstVFS.normalizePath(TypstVFS.activeFile || EditorConfig.files.defaultMain);
      var compiler = await $typst.getCompiler();
      if (compiler && typeof compiler.addSource === 'function') {
        await compiler.addSource(mainPath, rawSource);
        return await $typst.pdf({ mainFilePath: mainPath });
      }
      return await $typst.pdf({ mainContent: rawSource });
    });
  },

  exportSelectedPagesPdf: async function(pageIndices) {
    if (!this.ready) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    var pages = this.getPageSvgs();
    var sorted = Array.from(new Set(pageIndices)).sort(function(a, b) { return a - b; });
    var selected = sorted.filter(function(idx) { return idx >= 0 && idx < pages.length; });
    if (selected.length === 0) {
      throw new Error('No compiled pages available for selected export.');
    }

    var self = this;
    return await this._enqueueWasm(async function() {
      var enc = new TextEncoder();
      var docLines = [];
      for (var i = 0; i < selected.length; i++) {
        var svgStr = pages[selected[i]];
        var path = '/__sel_export_page_' + i + '.svg';
        if (typeof $typst.mapShadow === 'function') {
          await $typst.mapShadow(path, enc.encode(svgStr));
        }
        var vb = svgStr.match(/viewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
        var wPt = vb ? vb[1] : String(self.pageWidthPt);
        var hPt = vb ? vb[2] : String(self.pageHeightPt);
        if (i > 0) docLines.push('#pagebreak()');
        docLines.push('#set page(width: ' + wPt + 'pt, height: ' + hPt + 'pt, margin: 0pt)');
        docLines.push('#image("' + path + '", width: 100%, height: 100%)');
      }
      var exportPath = '/__selected_pages_export.typ';
      if (typeof $typst.addSource === 'function') {
        await $typst.addSource(exportPath, docLines.join('\n'));
        return await $typst.pdf({ mainFilePath: exportPath });
      }
      return await $typst.pdf({ mainContent: docLines.join('\n') });
    });
  },

  exportSelectedPagesSvg: function(pageIndices) {
    var pages = this.getPageSvgs();
    var sorted = Array.from(new Set(pageIndices)).sort(function(a, b) { return a - b; });
    var selected = sorted.filter(function(idx) { return idx >= 0 && idx < pages.length; });
    if (selected.length === 0) {
      throw new Error('No compiled pages available for selected export.');
    }
    if (selected.length === 1) return pages[selected[0]];

    var gapPt = 18;
    var maxW = 0;
    var totalH = 0;
    var innerGroups = [];

    for (var i = 0; i < selected.length; i++) {
      var rawSvg = pages[selected[i]];
      var vb = rawSvg.match(/viewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
      var wPt = vb ? parseFloat(vb[1]) : this.pageWidthPt;
      var hPt = vb ? parseFloat(vb[2]) : this.pageHeightPt;
      if (wPt > maxW) maxW = wPt;
      var innerBody = rawSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
      innerGroups.push(
        '<g transform="translate(0, ' + totalH.toFixed(2) + ')">' +
          '<rect x="0" y="0" width="' + wPt + '" height="' + hPt + '" fill="#ffffff" />' +
          innerBody +
        '</g>',
      );
      totalH += hPt + (i + 1 < selected.length ? gapPt : 0);
    }

    return (
      '<svg class="typst-doc" viewBox="0 0 ' + maxW.toFixed(2) + ' ' + totalH.toFixed(2) + '" width="' + maxW.toFixed(2) + 'pt" height="' + totalH.toFixed(2) + 'pt" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      innerGroups.join('') +
      '</svg>'
    );
  },

  updateBadgeStatus: function(showSpinner) {
    var badge = document.getElementById('compilerBadge');
    var allDiags = this.getAllDiagnostics();
    var errCount = allDiags.filter(function(d) { return d.severity === 'error'; }).length;
    var warnCount = allDiags.filter(function(d) { return d.severity !== 'error'; }).length;

    if (badge) {
      if (showSpinner) {
        badge.innerHTML = this.spinnerSvg;
        badge.classList.remove('has-err', 'wasm-idle', 'wasm-live');
        badge.classList.add('wasm-loading');
      } else {
        badge.classList.remove('wasm-loading');
        if (errCount > 0) {
          badge.textContent = errCount + ' Error' + (errCount > 1 ? 's' : '');
          badge.classList.remove('wasm-live', 'wasm-idle');
          badge.classList.add('has-err');
        } else if (warnCount > 0) {
          badge.textContent = warnCount + ' Warning' + (warnCount > 1 ? 's' : '');
          badge.classList.remove('wasm-live', 'wasm-idle');
          badge.classList.add('has-err');
        } else {
          badge.innerHTML = '';
          badge.classList.remove('has-err', 'wasm-idle');
          badge.classList.add('wasm-live');
        }
      }
    }

    var errTabBadge = document.getElementById('errorsCountTabBadge');
    if (errTabBadge) {
      errTabBadge.textContent = allDiags.length > 0 ? String(allDiags.length) : '';
      errTabBadge.classList.toggle('visible', allDiags.length > 0);
    }

    var footerCompile = document.getElementById('footerCompileInfo');
    if (footerCompile) {
      footerCompile.textContent = showSpinner
        ? 'Compiling…'
        : (this.lastCompileMs > 0 ? (this.lastCompileMs + ' ms') : 'Ready');
    }
  },
};

export { TypstWasmBridge, normalizeDiagnosticItem, normalizeDiagnosticError, explainDiagnostic };

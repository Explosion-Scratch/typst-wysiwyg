import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { EditorConfig, showToast } from './config.js';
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
  _incrSupported: true,
  _renderSessionSupported: true,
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

  resetForFileSwitch: function() {
    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);
    clearTimeout(this._spinnerTimer);
    this.isCompiling = false;
    this.lastGoodSlotSvg = {};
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
    this.updateBadgeStatus(false);

    if (this.ready) {
      this._enqueueWasm(async function() {
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.reset === 'function') {
            await compiler.reset();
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

  extractPreambleLines: function(rawSource, snippetCode, mode) {
    var statements = [];
    var i = 0;
    var len = rawSource.length;
    while (i < len) {
      var nl = rawSource.indexOf('\n', i);
      var lineEnd = nl === -1 ? len : nl;
      var line = rawSource.slice(i, lineEnd);
      var trimmed = line.trim();
      if (/^#(let|import|set|show)\b/.test(trimmed)) {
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
        var stmt = rawSource.slice(i, k).trim();
        if (!/^#set\s+page\b/.test(stmt)) {
          statements.push(stmt);
        }
        i = k + 1;
      } else {
        i = lineEnd + 1;
      }
    }

    if (mode !== 'block-typst' && mode !== 'inline-typst' && snippetCode) {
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
      var wMatch = attrs.match(/\bwidth="([\d.]+)(pt|px)?"/);
      var hMatch = attrs.match(/\bheight="([\d.]+)(pt|px)?"/);
      var vbMatch = attrs.match(/\bviewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
      var wPt = wMatch ? parseFloat(wMatch[1]) : (vbMatch ? parseFloat(vbMatch[1]) : null);
      var hPt = hMatch ? parseFloat(hMatch[1]) : (vbMatch ? parseFloat(vbMatch[2]) : null);
      if (wPt && hPt && !isNaN(wPt) && !isNaN(hPt)) {
        var wPx = (wPt * scaleFactor).toFixed(2);
        var hPx = (hPt * scaleFactor).toFixed(2);
        var newAttrs = attrs
          .replace(/\bwidth="[^"]*"/, 'width="' + wPx + 'px"')
          .replace(/\bheight="[^"]*"/, 'height="' + hPx + 'px"');
        if (newAttrs.indexOf('width=') === -1) newAttrs += ' width="' + wPx + 'px"';
        if (newAttrs.indexOf('height=') === -1) newAttrs += ' height="' + hPx + 'px"';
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

  extractPagesFromFullSvg: function(svgStr) {
    if (!svgStr || svgStr.indexOf('<svg') === -1) return svgStr ? [svgStr] : [];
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
      // attributes, which it preserves (the old XML path is only a fallback
      // when no <svg> root is found at all).
      var doc = parser.parseFromString(ensuredSvg, 'text/html');
      var rootSvg = doc.querySelector('svg');
      if (!rootSvg) return [svgStr];

      var vbAttr = rootSvg.getAttribute('viewBox') || '';
      var vbParts = vbAttr.trim().split(/\s+/);
      var rootVbW = vbParts.length === 4 ? parseFloat(vbParts[2]) : defaultW;
      var rootVbH = vbParts.length === 4 ? parseFloat(vbParts[3]) : defaultH;

      var pageGroups = rootSvg.querySelectorAll('g.typst-page');
      if (!pageGroups || pageGroups.length === 0) {
        if (!isNaN(rootVbW) && rootVbW > 50) this.pageWidthPt = rootVbW;
        if (!isNaN(rootVbH) && rootVbH > 50) this.pageHeightPt = rootVbH;
        return [ensuredSvg];
      }

      if (pageGroups.length === 1) {
        var pg0 = pageGroups[0];
        var pw0 = parseFloat(pg0.getAttribute('data-page-width')) || rootVbW;
        var ph0 = parseFloat(pg0.getAttribute('data-page-height')) || rootVbH;
        if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
        if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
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
        if (i === 0) {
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
    var cacheKey = (TypstVFS.activeFile || '') + ':' + rawSource;
    if (this._probeCacheKey === cacheKey && this._probeCacheVal) {
      return this._probeCacheVal;
    }

    var explicitBreaks = [];
    var probeOffsets = [];

    var addParagraphProbes = function(pStart, pEnd) {
      probeOffsets.push(pStart);
      if (pEnd - pStart > 48) {
        var step = 32;
        var cursor = pStart + step;
        while (cursor < pEnd - 12) {
          var sp = rawSource.indexOf(' ', cursor);
          if (sp === -1 || sp >= pEnd - 6) break;
          var nextPos = sp + 1;
          var prefixSlice = rawSource.slice(pStart, nextPos);
          var dollarCount = (prefixSlice.match(/\$/g) || []).length;
          var openBrk = (prefixSlice.match(/\[/g) || []).length - (prefixSlice.match(/\]/g) || []).length;
          var openPar = (prefixSlice.match(/\(/g) || []).length - (prefixSlice.match(/\)/g) || []).length;
          if (dollarCount % 2 === 0 && openBrk <= 0 && openPar <= 0 && /[a-zA-Z0-9]/.test(rawSource[nextPos] || '')) {
            probeOffsets.push(nextPos);
          }
          cursor = sp + step;
        }
      }
      if (pEnd > pStart) probeOffsets.push(pEnd);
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
              probeOffsets.push(cell.bodyStart);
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
              probeOffsets.push(brkOpen + 1 + lm.index + lm[0].length);
            }
          }
          continue;
        }
        if (n.type === 'heading' || n.type === 'list-item') {
          if (n.markerEnd !== undefined && n.markerEnd <= n.end) {
            addParagraphProbes(n.markerEnd, n.end);
          }
          continue;
        }
        if (n.type === 'func-quoted-block' && n.textStart !== undefined && n.textEnd !== undefined && n.textStart < n.textEnd) {
          probeOffsets.push(n.textStart);
          continue;
        }
        if (n.type === 'paragraph') {
          addParagraphProbes(n.start, n.end);
          continue;
        }
        probeOffsets.push(n.callStart !== undefined ? n.callStart : n.start);
      }
    };

    collectProbes(astNodes);

    probeOffsets = Array.from(new Set(probeOffsets)).sort(function(a, b) { return a - b; });

    var probeParts = [];
    var lastPos = 0;
    for (var pIdx = 0; pIdx < probeOffsets.length; pIdx++) {
      var off = probeOffsets[pIdx];
      if (off < lastPos || off > rawSource.length) continue;
      probeParts.push(rawSource.slice(lastPos, off));
      probeParts.push('#context metadata((o: ' + off + ', p: here().page(), x: here().position().x.pt(), y: here().position().y.pt())) <__pb>');
      lastPos = off;
    }
    probeParts.push(rawSource.slice(lastPos));
    var probeDoc = probeParts.join('');

    try {
      var compiler = await $typst.getCompiler();
      var probePath = '/__pagebreak_probe.typ';
      await compiler.addSource(probePath, probeDoc);
      var queried = await compiler.query({
        mainFilePath: probePath,
        selector: '<__pb>',
        field: 'value',
      });
      var results = Array.isArray(queried) ? queried : (queried ? [queried] : []);
      var naturalBreaks = [];
      var pageStarts = [0];
      var anchors = [];
      var lastPage = 1;

      for (var r = 0; r < results.length; r++) {
        var entry = results[r];
        var val = entry && entry.value !== undefined ? entry.value : entry;
        var p = Number(val?.p || val?.page);
        var o = Number(val?.o ?? val?.offset);
        var xPt = Number(val?.x ?? 0);
        var yPt = Number(val?.y ?? 0);
        if (!p || isNaN(o)) continue;
        anchors.push({ o: o, p: p, x: xPt, y: yPt });
        if (p > lastPage) {
          var prevPageStart = pageStarts[pageStarts.length - 1] || 0;
          var isExplicit = explicitBreaks.some(function(eb) { return eb <= o && eb >= prevPageStart; });
          if (!isExplicit) {
            naturalBreaks.push(o);
          }
          pageStarts.push(o);
          lastPage = p;
        }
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

  _compileVector: async function(compiler, mainPath, diagMode) {
    if (this.incrementalEnabled && this._incrSupported && typeof compiler.withIncrementalServer === 'function') {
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

  _renderVectorToSvg: async function(vectorData, mainPath) {
    if (vectorData && this._renderSessionSupported && typeof $typst.getRenderer === 'function') {
      try {
        var renderer = await $typst.getRenderer();
        if (renderer && typeof renderer.runWithSession === 'function') {
          var svgOut = await renderer.runWithSession(async function(session) {
            if (typeof session.manipulateData === 'function') {
              await session.manipulateData({ action: 'reset', data: vectorData });
            } else if (typeof renderer.manipulateData === 'function') {
              await renderer.manipulateData(session, 'reset', vectorData);
            }
            if (typeof renderer.renderSvg === 'function') {
              return await renderer.renderSvg({ format: 'vector', renderSession: session });
            }
            return null;
          });
          if (svgOut && svgOut.indexOf('<svg') !== -1) {
            return svgOut;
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

    this._compileTimer = setTimeout(function() {
      clearTimeout(self._spinnerTimer);
      self._spinnerTimer = setTimeout(function() {
        self.isCompiling = true;
        self.updateBadgeStatus(true);
      }, EditorConfig.timing.spinnerShowDelayMs);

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
            var extractedPages = self.extractPagesFromFullSvg(svgStr);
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
        }
      });
    }, EditorConfig.timing.wasmCompileDebounceMs);
  },

  _scheduleDeferredDiagnosticsAndProbes: function(rawSource, astNodes, activeFile, cb) {
    var self = this;
    clearTimeout(this._fullDiagTimer);
    this._fullDiagTimer = setTimeout(function() {
      if ((TypstVFS.activeFile || EditorConfig.files.defaultMain) !== activeFile) return;
      self._enqueueWasm(async function() {
        try {
          var mainPath = '/' + TypstVFS.normalizePath(activeFile);
          var compiler = await $typst.getCompiler();
          if (!compiler || typeof compiler.compile !== 'function') return;

          var compiledFull = await self._compileVector(compiler, mainPath, 'full');
          var rawDiags = compiledFull && Array.isArray(compiledFull.diagnostics) ? compiledFull.diagnostics : [];
          self.diagnostics = rawDiags
            .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
            .filter(Boolean);

          if (astNodes) {
            var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
            self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
            self.pageStartOffsets = breakInfo.pageStarts;
            self.svgAnchorPoints = breakInfo.anchors || [];
          }

          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(null, self.fullSvg);
        } catch (err) {
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
        }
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

    var footerErrBtn = document.getElementById('footerErrorsBtn');
    if (footerErrBtn) {
      footerErrBtn.textContent = errCount > 0
        ? (errCount + ' Error' + (errCount > 1 ? 's' : ''))
        : (warnCount > 0 ? (warnCount + ' Warning' + (warnCount > 1 ? 's' : '')) : '0 Errors');
      footerErrBtn.classList.toggle('has-errors', allDiags.length > 0);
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

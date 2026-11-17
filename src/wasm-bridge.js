import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { EditorConfig, showToast } from './config.js';
import { TypstVFS } from './vfs.js';

if (typeof window !== 'undefined') {
  window.$typst = $typst;
}

function pxToPt(px) {
  return +(px * EditorConfig.page.ptPerPx).toFixed(2);
}

var TypstWasmBridge = {
  ready: false,
  initializing: false,
  compilerVersion: null,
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
  diagnostics: [],
  lspDiagnostics: [],
  lastCompileMs: 0,
  isCompiling: false,
  _spinnerTimer: null,
  _lastCompiledSource: null,
  onUpdateCallback: null,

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
        var errMsg = err?.message || String(err);
        console.error('Typst WASM initialization failed:', err);
        self.diagnostics = [{ severity: 'error', source: 'typst-wasm', message: 'Init failed: ' + errMsg }];
        self.updateBadgeStatus(false);
        showToast('Typst WASM failed to initialize: ' + errMsg);
      }
    })();
  },

  setLspDiagnostics: function(diags) {
    this.lspDiagnostics = Array.isArray(diags) ? diags : [];
    this.updateBadgeStatus(this.isCompiling);
  },

  getAllDiagnostics: function() {
    if (this.diagnostics.length > 0) return this.diagnostics;
    return this.lspDiagnostics;
  },

  getPageSvgs: function() {
    if (this.pageSvgs && this.pageSvgs.length > 0) return this.pageSvgs;
    return this.fullSvg ? [this.fullSvg] : [];
  },

  // Extracts top-level #import, #let, #set, #show statements; filters unused package imports for math snippets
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

    if (mode !== 'block-typst' && snippetCode) {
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

  getSnippetRenderState: function(snippetCode, rawSource, kind, slotKey, fnName) {
    var mode = kind || 'inline-math';
    var preamble = this.extractPreambleLines(rawSource, snippetCode, mode);
    var cacheKey = mode + ':' + preamble + '\n---\n' + snippetCode;
    var sKey = slotKey || (mode + ':' + (fnName || 'snippet'));
    var fKey = mode + ':' + (fnName || '');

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
          } else if (item.mode === 'block-math') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 4pt, y: 4pt), fill: none)\n#set text(size: 11.5pt)\n';
          } else {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 1.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
          }

          var fullSnippet = pageSetup + item.preamble + '\n' + item.snippetCode;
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
            var errMsg = err?.message ? err.message : String(err || 'Typst compile error');
            self.snippetErrorCache[item.cacheKey] = errMsg;
            self.slotErrors[item.sKey] = errMsg;
            anyUpdated = true;
          }
        }
        if (anyUpdated && self.onUpdateCallback) {
          self.onUpdateCallback();
        }
      });
    }, EditorConfig.timing.snippetBatchMs);
  },

  getSnippetSvg: function(snippetCode, rawSource, kind, slotKey, fnName) {
    return this.getSnippetRenderState(snippetCode, rawSource, kind, slotKey, fnName).svg;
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
      var doc = parser.parseFromString(ensuredSvg, 'image/svg+xml');
      if (doc.querySelector('parsererror')) {
        doc = parser.parseFromString(ensuredSvg, 'text/html');
      }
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

  // Queries real Typst compiler for exact offsets where regular Typst naturally breaks pages (excluding explicit #pagebreak)
  detectNaturalPageBreaks: async function(rawSource, astNodes) {
    if (!astNodes || astNodes.length === 0 || this.pageCount <= 1) {
      return { naturalBreaks: [], pageStarts: [0] };
    }
    var explicitBreaks = [];
    var probeParts = [];
    var lastPos = 0;

    for (var i = 0; i < astNodes.length; i++) {
      var n = astNodes[i];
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
      var insertAt = n.callStart !== undefined ? n.callStart : n.start;
      if (insertAt < lastPos) continue;
      probeParts.push(rawSource.slice(lastPos, insertAt));
      probeParts.push('#context metadata((o: ' + insertAt + ', p: here().page())) <__pb>');
      lastPos = insertAt;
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
      var lastPage = 1;

      for (var r = 0; r < results.length; r++) {
        var entry = results[r];
        var val = entry && entry.value !== undefined ? entry.value : entry;
        var p = Number(val?.p || val?.page);
        var o = Number(val?.o ?? val?.offset);
        if (!p || isNaN(o)) continue;
        if (p > lastPage) {
          var isExplicit = explicitBreaks.some(function(eb) { return eb <= o && eb >= (pageStarts[pageStarts.length - 1] || 0); });
          if (!isExplicit) {
            naturalBreaks.push(o);
          }
          pageStarts.push(o);
          lastPage = p;
        }
      }
      return { naturalBreaks: naturalBreaks, pageStarts: pageStarts };
    } catch (err) {
      console.warn('Typst natural page-break introspection failed:', err);
      return { naturalBreaks: [], pageStarts: [0] };
    }
  },

  compileDocumentFull: function(rawSource, astNodes, cb) {
    var self = this;
    if (!this.ready) return;

    clearTimeout(this._compileTimer);
    this._compileTimer = setTimeout(function() {
      clearTimeout(self._spinnerTimer);
      self._spinnerTimer = setTimeout(function() {
        self.isCompiling = true;
        self.updateBadgeStatus(true);
      }, EditorConfig.timing.spinnerShowDelayMs);

      self._enqueueWasm(async function() {
        try {
          await TypstVFS.syncToTypstWasm($typst);
          var mainPath = '/' + TypstVFS.normalizePath(TypstVFS.activeFile || EditorConfig.files.defaultMain);
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.addSource === 'function') {
            await compiler.addSource(mainPath, rawSource);
          }

          var tCompile0 = performance.now();
          var compiled = compiler && typeof compiler.compile === 'function'
            ? await compiler.compile({ mainFilePath: mainPath, format: 'vector', diagnostics: 'full' })
            : null;
          self.lastCompileMs = +(performance.now() - tCompile0).toFixed(1);

          var vectorData = compiled && compiled.result
            ? compiled.result
            : (compiled instanceof Uint8Array ? compiled : null);
          var rawDiags = compiled && Array.isArray(compiled.diagnostics) ? compiled.diagnostics : [];

          self.diagnostics = rawDiags.map(function(d) {
            return {
              severity: String(d.severity || 'error').toLowerCase(),
              source: 'typst',
              message: d.message || String(d),
              range: d.range || null,
            };
          });

          var svgStr = null;
          if (vectorData) {
            try {
              svgStr = await $typst.svg({ vectorData: vectorData });
            } catch (vecSvgErr) {
              console.warn('vectorData SVG render fallback to mainFilePath:', vecSvgErr);
              svgStr = await $typst.svg({ mainFilePath: mainPath });
            }
          } else if (self.diagnostics.length === 0) {
            var tFallback0 = performance.now();
            svgStr = await $typst.svg({ mainFilePath: mainPath });
            self.lastCompileMs = +(performance.now() - tFallback0).toFixed(1);
          }

          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;

          if (svgStr && svgStr.indexOf('<svg') !== -1) {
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

            if (self.pageCount > 1 && astNodes) {
              var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
              self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
              self.pageStartOffsets = breakInfo.pageStarts;
            } else {
              self.naturalPageBreakOffsets = [];
              self.pageStartOffsets = [0];
            }
          }

          self.updateBadgeStatus(false);
          if (cb) cb(null, svgStr);
        } catch (err) {
          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;
          var msg = err?.message ? err.message : String(err);
          console.error('Typst WASM compile error:', err);
          self.diagnostics = [{ severity: 'error', source: 'typst', message: msg }];
          self.updateBadgeStatus(false);
          if (cb) cb(err, null);
        }
      });
    }, EditorConfig.timing.wasmCompileDebounceMs);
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
    if (!badge) return;
    if (showSpinner) {
      badge.innerHTML = this.spinnerSvg;
      badge.classList.remove('has-err', 'wasm-idle', 'wasm-live');
      badge.classList.add('wasm-loading');
      return;
    }
    badge.classList.remove('wasm-loading');
    var allDiags = this.getAllDiagnostics();
    var errCount = allDiags.filter(function(d) { return d.severity === 'error'; }).length;
    if (errCount > 0) {
      badge.textContent = errCount + ' Error' + (errCount > 1 ? 's' : '');
      badge.classList.remove('wasm-live', 'wasm-idle');
      badge.classList.add('has-err');
    } else if (allDiags.length > 0) {
      badge.textContent = allDiags.length + ' Warning' + (allDiags.length > 1 ? 's' : '');
      badge.classList.remove('wasm-live', 'wasm-idle');
      badge.classList.add('has-err');
    } else {
      badge.innerHTML = '';
      badge.classList.remove('has-err', 'wasm-idle');
      badge.classList.add('wasm-live');
    }
  },
};

export { TypstWasmBridge };

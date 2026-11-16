// *************************************************************************/
// Extracted from new.html lines 2313-2540.

import { EditorConfig, EditorDefaults } from './config.js';

/*************************************************************************
 * 2. REAL TYPST.TS WASM COMPILER BRIDGE (SVG, PDF, Snippets & Diagnostics)
 *************************************************************************/
var TypstWasmBridge = {
  ready: false,
  initializing: false,
  snippetSvgCache: {},
  pendingSnippets: {},
  pageSvgs: [],
  fullSvg: '',
  diagnostics: [],
  lastCompileMs: 0,
  onUpdateCallback: null,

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
      var badge = document.getElementById('compilerBadge');
      if (badge) {
        badge.textContent = 'Typst WASM Ready';
        badge.classList.add('wasm-live');
      }
      var q = self._readyQueue || [];
      self._readyQueue = [];
      for (var i = 0; i < q.length; i++) {
        try { q[i](); } catch (cbErr) { console.warn('Typst onReady error:', cbErr); }
      }
      if (self.onUpdateCallback) self.onUpdateCallback();
    }

    function warmUpOnce() {
      if (self._warmUpStarted) return;
      self._warmUpStarted = true;
      // Warm up compiler with a tiny compile
      window.$typst.svg({ mainContent: '$x$' }).then(function() {
        fireReady();
      }).catch(function(err) {
        console.warn('Typst WASM warm-up error:', err);
        self._warmUpStarted = false;
        self.initializing = false;
      });
    }

    function configureTypst() {
      if (!window.$typst) return false;
      if (!self._initOptionsApplied) {
        try {
          window.$typst.setCompilerInitOptions({
            getModule: function() { return EditorConfig.cdn.compilerWasm; }
          });
          window.$typst.setRendererInitOptions({
            getModule: function() { return EditorConfig.cdn.rendererWasm; }
          });
        } catch (e) {
          // The bundle 'load' listener and the poll below can race: a
          // duplicate call after options were applied throws
          // "... has been initialized". Treat that as success so we
          // still warm up instead of failing forever.
          if (String((e && e.message) || e).indexOf('has been initialized') === -1) {
            console.warn('Typst init exception:', e);
            return false;
          }
        }
        self._initOptionsApplied = true;
      }
      warmUpOnce();
      return true;
    }

    if (!configureTypst()) {
      var bundleScript = document.getElementById('typst-wasm-bundle');
      var poll = null;
      var onBundleLoad = function() {
        if (configureTypst() && poll) clearInterval(poll);
      };
      if (bundleScript) {
        bundleScript.addEventListener('load', onBundleLoad);
      }
      poll = setInterval(function() {
        if (configureTypst()) {
          clearInterval(poll);
          if (bundleScript) bundleScript.removeEventListener('load', onBundleLoad);
        }
      }, 150);
    }
  },

  buildDocumentWithPreamble: function(rawSource) {
    return EditorDefaults.builtinPreamble + '\n' + rawSource;
  },

  extractPreambleLines: function(rawSource) {
    var lines = rawSource.split('\n');
    var preamble = [EditorDefaults.builtinPreamble];
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (/^#(let|import)\b/.test(t)) {
        preamble.push(t);
      }
    }
    return preamble.join('\n');
  },

  // Renders an equation ($...$) or snippet through the real Typst WASM compiler
  getSnippetSvg: function(snippetCode, rawSource, isBlockMath) {
    var preamble = this.extractPreambleLines(rawSource);
    var cacheKey = (isBlockMath ? 'B:' : 'I:') + preamble + '\n---\n' + snippetCode;
    if (this.snippetSvgCache[cacheKey]) {
      return this.snippetSvgCache[cacheKey];
    }
    if (!this.ready || !window.$typst) {
      return null;
    }
    if (this.pendingSnippets[cacheKey]) {
      return null;
    }

    var self = this;
    this.pendingSnippets[cacheKey] = true;
    var pageSetup = '#set page(width: auto, height: auto, margin: 1.5pt, fill: none)\n#set text(size: 11pt)\n';
    var fullSnippet = pageSetup + preamble + '\n' + snippetCode;

    window.$typst.svg({ mainContent: fullSnippet }).then(function(svgStr) {
      delete self.pendingSnippets[cacheKey];
      if (svgStr && svgStr.indexOf('<svg') !== -1) {
        self.snippetSvgCache[cacheKey] = svgStr;
        if (self.onUpdateCallback) self.onUpdateCallback();
      }
    }).catch(function() {
      delete self.pendingSnippets[cacheKey];
    });

    return null;
  },

  // Compiles the full document to SVG pages & extracts per-page SVGs and real compiler diagnostics
  compileDocumentFull: function(rawSource, cb) {
    var self = this;
    if (!this.ready || !window.$typst) return;

    clearTimeout(this._compileTimer);
    this._compileTimer = setTimeout(function() {
      var t0 = performance.now();
      var fullDoc = self.buildDocumentWithPreamble(rawSource);

      // Split on explicit #pagebreak() so each page gets an isolated Typst SVG thumbnail as well as full SVG
      var pageSources = rawSource.split(/#pagebreak\(\s*\)/);
      var preamble = self.extractPreambleLines(rawSource);

      window.$typst.svg({ mainContent: fullDoc }).then(function(svgStr) {
        self.lastCompileMs = +(performance.now() - t0).toFixed(1);
        self.fullSvg = svgStr;
        self.diagnostics = [];

        // Extract page dimensions from Typst SVG viewBox if available
        var vbMatch = svgStr.match(/viewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
        if (vbMatch) {
          var ptW = parseFloat(vbMatch[1]);
          if (!isNaN(ptW) && ptW > 100) {
            EditorConfig.page.widthPx = +(ptW * (96 / 72)).toFixed(1);
          }
        }

        // Compile individual page thumbnails if multiple pages exist
        if (pageSources.length <= 1) {
          self.pageSvgs = [svgStr];
          self.updateBadgeStatus();
          if (cb) cb(null, svgStr);
        } else {
          Promise.all(pageSources.map(function(pSrc, idx) {
            var content = idx === 0 ? (EditorDefaults.builtinPreamble + '\n' + pSrc) : (preamble + '\n' + pSrc);
            return window.$typst.svg({ mainContent: content }).catch(function() { return svgStr; });
          })).then(function(svgs) {
            self.pageSvgs = svgs;
            self.updateBadgeStatus();
            if (cb) cb(null, svgStr);
          });
        }
      }).catch(function(err) {
        self.lastCompileMs = +(performance.now() - t0).toFixed(1);
        var msg = String(err && err.message ? err.message : err);
        self.diagnostics = [{
          severity: 'error',
          message: msg
        }];
        self.updateBadgeStatus();
        if (cb) cb(err, null);
      });
    }, 60);
  },

  compilePdf: async function(rawSource) {
    if (!this.ready || !window.$typst) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    var fullDoc = this.buildDocumentWithPreamble(rawSource);
    return await window.$typst.pdf({ mainContent: fullDoc });
  },

  updateBadgeStatus: function() {
    var badge = document.getElementById('compilerBadge');
    if (!badge) return;
    if (this.diagnostics.length > 0) {
      badge.textContent = this.diagnostics.length + ' Diagnostic(s)';
      badge.classList.remove('wasm-live');
      badge.classList.add('has-err');
    } else {
      badge.textContent = 'Typst WASM · ' + this.lastCompileMs + 'ms';
      badge.classList.add('wasm-live');
      badge.classList.remove('has-err');
    }
  }
};

export { TypstWasmBridge };

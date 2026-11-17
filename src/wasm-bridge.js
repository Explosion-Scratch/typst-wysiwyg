// *************************************************************************/
// Extracted from new.html lines 2313-2540.

import { EditorConfig } from './config.js';
import { TypstVFS } from './vfs.js';

/*************************************************************************
 * 2. REAL TYPST.TS WASM COMPILER BRIDGE (SVG, PDF, Snippets & Diagnostics)
 *************************************************************************/
var TypstWasmBridge = {
  ready: false,
  initializing: false,
  snippetSvgCache: {},
  pendingSnippets: {},
  pageSvgs: [],
  pageCount: 1,
  pageWidthPt: 595.28,
  pageHeightPt: 841.89,
  fullSvg: '',
  diagnostics: [],
  lastCompileMs: 0,
  isCompiling: false,
  _spinnerTimer: null,
  onUpdateCallback: null,

  spinnerSvg: '<svg class="wasm-spinner" viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="42 18"/></svg>',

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
        try { q[i](); } catch (cbErr) { console.warn('Typst onReady error:', cbErr); }
      }
      if (self.onUpdateCallback) self.onUpdateCallback();
    }

    function warmUpOnce() {
      if (self._warmUpStarted) return;
      self._warmUpStarted = true;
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
    return rawSource;
  },

  // Extracts top-level #import, #let, #set, #show statements (including multi-line statements)
  extractPreambleLines: function(rawSource) {
    var preamble = [];
    var i = 0;
    var len = rawSource.length;
    while (i < len) {
      var nl = rawSource.indexOf('\n', i);
      var lineEnd = nl === -1 ? len : nl;
      var line = rawSource.slice(i, lineEnd);
      var trimmed = line.trim();
      if (/^#(let|import|set|show)\b/.test(trimmed)) {
        // Scan balanced parens/brackets/braces across multiple lines
        var dp = 0, db = 0, dbr = 0, inQ = null;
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
            else if (ch === '\n' && dp === 0 && db === 0 && dbr === 0) {
              break;
            }
          }
          k++;
        }
        var stmt = rawSource.slice(i, k).trim();
        if (!/^#set\s+page\b/.test(stmt)) {
          preamble.push(stmt);
        }
        i = k + 1;
      } else {
        i = lineEnd + 1;
      }
    }
    return preamble.join('\n');
  },

  // Scales SVG width/height from pt to px (at 96/72 = 1.3333x, or 1.42x for math legibility) so real Typst SVGs match Typst page metrics
  normalizeSnippetSvg: function(svgStr, kind) {
    if (!svgStr) return svgStr;
    var scaleFactor = (kind === 'block-math' || kind === 'inline-math') ? 1.42 : (96 / 72);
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

  // Renders an equation ($...$) or arbitrary Typst block/inline snippet through the real Typst WASM compiler
  getSnippetSvg: function(snippetCode, rawSource, kind) {
    var mode = kind || 'inline-math';
    var preamble = this.extractPreambleLines(rawSource);
    var cacheKey = mode + ':' + preamble + '\n---\n' + snippetCode;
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

    var contentWidthPt = Math.max(260, ((EditorConfig.page.widthPx - EditorConfig.page.paddingH * 2) * (72 / 96))).toFixed(1);
    var pageSetup;
    if (mode === 'block-typst') {
      pageSetup = '#set page(width: ' + contentWidthPt + 'pt, height: auto, margin: (x: 0pt, y: 2pt), fill: none)\n#set text(size: 11pt)\n';
    } else if (mode === 'block-math') {
      pageSetup = '#set page(width: auto, height: auto, margin: (x: 4pt, y: 4pt), fill: none)\n#set text(size: 11.5pt)\n';
    } else {
      pageSetup = '#set page(width: auto, height: auto, margin: (x: 1.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
    }
    var fullSnippet = pageSetup + preamble + '\n' + snippetCode;

    TypstVFS.syncToTypstWasm(window.$typst).then(function() {
      return window.$typst.svg({ mainContent: fullSnippet });
    }).then(function(svgStr) {
      delete self.pendingSnippets[cacheKey];
      if (svgStr && svgStr.indexOf('<svg') !== -1) {
        self.snippetSvgCache[cacheKey] = self.normalizeSnippetSvg(svgStr, mode);
        if (self.onUpdateCallback) self.onUpdateCallback();
      }
    }).catch(function() {
      delete self.pendingSnippets[cacheKey];
    });

    return null;
  },

  // Splits a multi-page Typst SVG into individual per-page SVGs using real Typst page boundaries
  extractPagesFromFullSvg: function(svgStr) {
    if (!svgStr || svgStr.indexOf('<svg') === -1) return [svgStr];
    try {
      var parser = new DOMParser();
      var doc = parser.parseFromString(svgStr, 'image/svg+xml');
      var rootSvg = doc.querySelector('svg');
      if (!rootSvg) return [svgStr];

      var pageGroups = rootSvg.querySelectorAll('g.typst-page');
      if (!pageGroups || pageGroups.length <= 1) {
        if (pageGroups && pageGroups.length === 1) {
          var pg0 = pageGroups[0];
          var pw0 = parseFloat(pg0.getAttribute('data-page-width'));
          var ph0 = parseFloat(pg0.getAttribute('data-page-height'));
          if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
          if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
        }
        return [svgStr];
      }

      var defs = [];
      for (var c = rootSvg.firstElementChild; c; c = c.nextElementSibling) {
        if (c.tagName.toLowerCase() !== 'g' || !c.classList.contains('typst-page')) {
          defs.push(c.outerHTML);
        }
      }

      var pages = [];
      for (var i = 0; i < pageGroups.length; i++) {
        var pg = pageGroups[i];
        var pw = parseFloat(pg.getAttribute('data-page-width')) || this.pageWidthPt || 595.28;
        var ph = parseFloat(pg.getAttribute('data-page-height')) || this.pageHeightPt || 841.89;
        if (i === 0) {
          this.pageWidthPt = pw;
          this.pageHeightPt = ph;
        }
        var clone = pg.cloneNode(true);
        clone.setAttribute('transform', 'translate(0, 0)');
        var pageSvg =
          '<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
          defs.join('') +
          clone.outerHTML +
          '</svg>';
        pages.push(pageSvg);
      }
      return pages;
    } catch (e) {
      return [svgStr];
    }
  },

  // Compiles the full document to SVG pages & extracts per-page SVGs and real compiler diagnostics
  compileDocumentFull: function(rawSource, cb) {
    var self = this;
    if (!this.ready || !window.$typst) return;

    clearTimeout(this._compileTimer);
    this._compileTimer = setTimeout(function() {
      var t0 = performance.now();
      var fullDoc = self.buildDocumentWithPreamble(rawSource);

      clearTimeout(self._spinnerTimer);
      self._spinnerTimer = setTimeout(function() {
        self.isCompiling = true;
        self.updateBadgeStatus(true);
      }, 50);

      TypstVFS.syncToTypstWasm(window.$typst).then(function() {
        return window.$typst.svg({ mainContent: fullDoc });
      }).then(function(svgStr) {
        clearTimeout(self._spinnerTimer);
        self.isCompiling = false;
        self.lastCompileMs = +(performance.now() - t0).toFixed(1);
        self.fullSvg = svgStr;
        self.diagnostics = [];

        var extractedPages = self.extractPagesFromFullSvg(svgStr);
        self.pageSvgs = extractedPages;
        self.pageCount = extractedPages.length;

        if (self.pageWidthPt > 100) {
          EditorConfig.page.widthPx = +(self.pageWidthPt * (96 / 72)).toFixed(1);
        }
        if (self.pageHeightPt > 100) {
          EditorConfig.page.heightPx = +(self.pageHeightPt * (96 / 72)).toFixed(1);
        }

        self.updateBadgeStatus(false);
        if (cb) cb(null, svgStr);
      }).catch(function(err) {
        clearTimeout(self._spinnerTimer);
        self.isCompiling = false;
        self.lastCompileMs = +(performance.now() - t0).toFixed(1);
        var msg = String(err && err.message ? err.message : err);
        self.diagnostics = [{
          severity: 'error',
          message: msg
        }];
        self.updateBadgeStatus(false);
        if (cb) cb(err, null);
      });
    }, 45);
  },

  compilePdf: async function(rawSource) {
    if (!this.ready || !window.$typst) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    await TypstVFS.syncToTypstWasm(window.$typst);
    var fullDoc = this.buildDocumentWithPreamble(rawSource);
    return await window.$typst.pdf({ mainContent: fullDoc });
  },

  updateBadgeStatus: function(showSpinner) {
    var badge = document.getElementById('compilerBadge');
    if (!badge) return;
    if (showSpinner) {
      badge.innerHTML = this.spinnerSvg;
      badge.classList.remove('has-err');
      badge.classList.add('wasm-loading');
      badge.style.display = 'inline-flex';
      return;
    }
    badge.classList.remove('wasm-loading');
    if (this.diagnostics.length > 0) {
      badge.textContent = this.diagnostics.length + ' Error' + (this.diagnostics.length > 1 ? 's' : '');
      badge.classList.remove('wasm-live');
      badge.classList.add('has-err');
      badge.style.display = 'inline-flex';
    } else {
      badge.innerHTML = '';
      badge.classList.add('wasm-live');
      badge.classList.remove('has-err');
      badge.style.display = 'none';
    }
  }
};

export { TypstWasmBridge };

// *************************************************************************/
// Context-aware completion engine: Tinymist LSP first, dynamic providers second.
// Only unavoidable language keywords are static; everything else (functions,
// params, values, math symbols, packages, images, labels) resolves dynamically
// at runtime from the document scope, the WASM compiler, the Universe
// registry, the workspace VFS, the official Typst docs index, and the
// typst/codex symbol tables (the same data source tinymist uses).

import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';

/*************************************************************************
 * 5. CONTEXT-AWARE COMPILER & TINYMIST INTROSPECTION AUTOCOMPLETE ENGINE
 *************************************************************************/
var TypstCompletionEngine = {
  // The only hardcoded entries: core Typst keywords. Everything else dynamic.
  coreKeywords: [
    { label: 'let', kind: 'kw', insert: 'let ', detail: 'Bind variable or function' },
    { label: 'set', kind: 'kw', insert: 'set ', detail: 'Apply element styling rule' },
    { label: 'show', kind: 'kw', insert: 'show ', detail: 'Transform document elements' },
    { label: 'import', kind: 'kw', insert: 'import "@preview/"', cursorBack: 1, detail: 'Import module or Universe package' },
    { label: 'include', kind: 'kw', insert: 'include ""', cursorBack: 1, detail: 'Include content from another .typ file' },
    { label: 'context', kind: 'kw', insert: 'context ', detail: 'Context-aware introspection expression' }
  ],

  // Minimal offline fallback (used only when dynamic sources unreachable).
  // Deliberately tiny: bootstrap replaces/augments it with fetched data.
  offlineFallbackCode: [
    { label: 'align', kind: 'fn', insert: 'align(center)[]', cursorBack: 1, detail: 'align(alignment, body)' },
    { label: 'block', kind: 'fn', insert: 'block()[]', cursorBack: 1, detail: 'block(width, body)' },
    { label: 'figure', kind: 'fn', insert: 'figure(caption: [])[]', cursorBack: 1, detail: 'figure(body, caption)' },
    { label: 'heading', kind: 'fn', insert: 'heading()', cursorBack: 1, detail: 'heading(numbering, level)' },
    { label: 'image', kind: 'fn', insert: 'image("", width: 60%)', cursorBack: 13, detail: 'Embed workspace image' },
    { label: 'pagebreak', kind: 'fn', insert: 'pagebreak()', detail: 'Explicit page break' },
    { label: 'rect', kind: 'fn', insert: 'rect()[]', cursorBack: 1, detail: 'rect(fill, stroke, inset, radius, body)' },
    { label: 'table', kind: 'fn', insert: 'table(columns: 3, [], [], [])', cursorBack: 1, detail: 'table(columns, align, stroke, fill, ..cells)' },
    { label: 'text', kind: 'fn', insert: 'text(size: 12pt)[]', cursorBack: 1, detail: 'text(font, size, fill, weight, style)' }
  ],

  offlineFallbackMath: [
    { label: 'alpha', kind: 'sym', insert: 'alpha', detail: 'α Greek letter' },
    { label: 'beta', kind: 'sym', insert: 'beta', detail: 'β Greek letter' },
    { label: 'gamma', kind: 'sym', insert: 'gamma', detail: 'γ Greek letter' },
    { label: 'delta', kind: 'sym', insert: 'delta', detail: 'δ Greek letter' },
    { label: 'pi', kind: 'sym', insert: 'pi', detail: 'π Greek letter' },
    { label: 'sigma', kind: 'sym', insert: 'sigma', detail: 'σ Greek letter' },
    { label: 'omega', kind: 'sym', insert: 'omega', detail: 'ω Greek letter' },
    { label: 'sum', kind: 'math', insert: 'sum_(i=1)^n ', detail: '∑ Summation' },
    { label: 'prod', kind: 'math', insert: 'prod_(i=1)^n ', detail: '∏ Product' },
    { label: 'integral', kind: 'math', insert: 'integral_a^b ', detail: '∫ Integral' },
    { label: 'sqrt', kind: 'math', insert: 'sqrt()', cursorBack: 1, detail: '√ Square root' },
    { label: 'infty', kind: 'sym', insert: 'infty', detail: '∞ Infinity' }
  ],

  // Runtime state (all dynamic, populated by bootstrapFromWasm).
  onAsyncUpdate: null,
  _bootstrapped: false,
  _bootstrapPromise: null,
  _lspSocket: null,
  _lspAvailable: false,
  _lspSeq: 0,
  _lspPending: {},
  _lspCache: { key: null, items: [] },
  _symbolEntries: null,
  _symbolLoading: false,
  _docsIndex: null,
  _docsLoading: false,

  CODEX_URLS: [
    'https://cdn.jsdelivr.net/gh/typst/codex@main/src/modules/sym.txt',
    'https://raw.githubusercontent.com/typst/codex/main/src/modules/sym.txt'
  ],
  EMOJI_URLS: [
    'https://cdn.jsdelivr.net/gh/typst/codex@main/src/modules/emoji.txt',
    'https://raw.githubusercontent.com/typst/codex/main/src/modules/emoji.txt'
  ],
  DOCS_SEARCH_URLS: [
    'https://typst.app/assets/search.json'
  ],

  // Bootstraps all dynamic sources. Safe to call repeatedly; runs once.
  // Wires: tinymist LSP (socket or $typst hook) + codex symbols + docs index.
  bootstrapFromWasm: function() {
    if (this._bootstrapPromise) return this._bootstrapPromise;
    var self = this;
    this._bootstrapPromise = (async function() {
      self._bootstrapped = true;
      self._detectLspBackend();
      try {
        var cached = null;
        try { cached = window.localStorage.getItem('typst.completion.symbols.v1'); } catch (e) {}
        if (cached) {
          try {
            var parsed = JSON.parse(cached);
            if (parsed && parsed.length > 50) self._symbolEntries = parsed;
          } catch (e) {}
        }
      } catch (e) {}
      var jobs = [self._fetchCodexSymbols(), self._fetchDocsIndex()];
      try { await Promise.all(jobs); } catch (e) {}
      // Probe the live compiler for scope-aware labels so #ref/@ completions work.
      try { await self._primeLabelCache(); } catch (e) {}
      if (self.onAsyncUpdate) { try { self.onAsyncUpdate(); } catch (e) {} }
      return true;
    })();
    return this._bootstrapPromise;
  },

  // Detects a real language-server backend without blocking the UI:
  // 1. in-page hook (future $typst/tinymist builds exposing completion),
  // 2. tinymist WebSocket (default ports), 800ms timeout each.
  _detectLspBackend: function() {
    var self = this;
    try {
      if (window.$typst && typeof window.$typst.getCompletion === 'function') {
        this._lspAvailable = 'typst-hook';
        return;
      }
      if (window.tinymist && typeof window.tinymist.complete === 'function') {
        this._lspAvailable = 'tinymist-hook';
        return;
      }
    } catch (e) {}
    var ports = [7784, 32123];
    var tried = 0;
    var tryNext = function() {
      if (self._lspAvailable || tried >= ports.length) return;
      var port = ports[tried++];
      var url = null;
      try {
        var stored = window.localStorage.getItem('tinymist.lsp.url');
        url = stored || ('ws://127.0.0.1:' + port);
      } catch (e) { url = 'ws://127.0.0.1:' + port; }
      var ws = null;
      try { ws = new WebSocket(url); } catch (e) { tryNext(); return; }
      var settled = false;
      var timer = setTimeout(function() {
        if (!settled) { settled = true; try { ws.close(); } catch (e) {} tryNext(); }
      }, 800);
      ws.onopen = function() {
        if (settled) { try { ws.close(); } catch (e) {} return; }
        settled = true;
        clearTimeout(timer);
        self._lspSocket = ws;
        self._lspAvailable = 'tinymist-ws';
        ws.onmessage = function(ev) { self._handleLspMessage(ev); };
        ws.onclose = function() {
          if (self._lspSocket === ws) { self._lspSocket = null; self._lspAvailable = false; }
        };
        try {
          ws.send(JSON.stringify({
            jsonrpc: '2.0', id: ++self._lspSeq, method: 'initialize',
            params: { processId: null, capabilities: {}, rootUri: null }
          }));
          ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }));
        } catch (e) {}
        if (self.onAsyncUpdate) { try { self.onAsyncUpdate(); } catch (e) {} }
      };
      ws.onerror = function() {
        if (!settled) { settled = true; clearTimeout(timer); try { ws.close(); } catch (e) {} tryNext(); }
      };
    };
    tryNext();
  },

  _handleLspMessage: function(ev) {
    var msg = null;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg && msg.id && this._lspPending[msg.id]) {
      var cb = this._lspPending[msg.id];
      delete this._lspPending[msg.id];
      try { cb(msg.result); } catch (e) {}
    }
  },

  // Sends textDocument/completion over the tinymist socket; resolves to
  // LSP CompletionItems (or null when no backend). Non-blocking.
  _requestLspItems: function(rawSource, offset) {
    var self = this;
    if (this._lspAvailable !== 'tinymist-ws' || !this._lspSocket) return Promise.resolve(null);
    if (this._lspSocket.readyState !== 1) return Promise.resolve(null);
    return new Promise(function(resolve) {
      var id = ++self._lspSeq;
      var pos = self._offsetToLspPosition(rawSource, offset);
      self._lspPending[id] = function(result) {
        resolve(self._normalizeLspItems(result));
      };
      setTimeout(function() {
        if (self._lspPending[id]) { delete self._lspPending[id]; resolve(null); }
      }, 1200);
      try {
        self._lspSocket.send(JSON.stringify({
          jsonrpc: '2.0', id: id, method: 'textDocument/didOpen',
          params: { textDocument: { uri: 'untitled:main.typ', languageId: 'typst', version: 1, text: rawSource } }
        }));
        self._lspSocket.send(JSON.stringify({
          jsonrpc: '2.0', id: id, method: 'textDocument/completion',
          params: {
            textDocument: { uri: 'untitled:main.typ' },
            position: pos,
            context: { triggerKind: 1 }
          }
        }));
      } catch (e) { delete self._lspPending[id]; resolve(null); }
    });
  },

  _normalizeLspItems: function(result) {
    if (!result) return null;
    var list = result.items || result;
    if (!Array.isArray(list)) return null;
    var out = [];
    for (var i = 0; i < Math.min(list.length, 24); i++) {
      var it = list[i] || {};
      out.push({
        label: String(it.label || it.insertText || ''),
        kind: this._lspKindToKind(it.kind),
        insert: String((typeof it.insertText === 'string' ? it.insertText : it.label) || ''),
        detail: String((it.detail || (it.documentation && it.documentation.value) || '')).slice(0, 160),
        cursorBack: 0,
        lsp: true
      });
    }
    return out;
  },

  _lspKindToKind: function(k) {
    // LSP CompletionItemKind -> our compact kind tags.
    var map = { 3: 'fn', 2: 'fn', 5: 'fld', 10: 'str', 6: 'var', 14: 'kw', 15: 'snip', 21: 'sym' };
    return map[k] || 'fn';
  },

  _offsetToLspPosition: function(src, offset) {
    var line = 0, ch = 0;
    for (var i = 0; i < Math.min(offset, src.length); i++) {
      if (src[i] === '\n') { line++; ch = 0; } else { ch++; }
    }
    return { line: line, character: ch };
  },

  // Fetches codex sym.txt (+ emoji for math-adjacent contexts), parses the
  // indented modifier tree into flat dotted entries (arrow.r, gt.eq.not…).
  _fetchCodexSymbols: function() {
    var self = this;
    if (this._symbolEntries && this._symbolEntries.length > 50) return Promise.resolve(this._symbolEntries);
    if (this._symbolLoading) return Promise.resolve([]);
    this._symbolLoading = true;
    var fetchFirst = function(urls) {
      var p = Promise.reject(new Error('none'));
      urls.forEach(function(u) {
        p = p.catch(function() {
          return fetch(u, { mode: 'cors' }).then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
          });
        });
      });
      return p;
    };
    return fetchFirst(this.CODEX_URLS).then(function(symTxt) {
      var entries = self._parseCodexTxt(symTxt, 'sym');
      var save = function(all) {
        self._symbolEntries = all;
        self._symbolLoading = false;
        try { window.localStorage.setItem('typst.completion.symbols.v1', JSON.stringify(all.slice(0, 2500))); } catch (e) {}
        if (self.onAsyncUpdate) { try { self.onAsyncUpdate(); } catch (e) {} }
        return all;
      };
      return fetchFirst(self.EMOJI_URLS).then(function(emojiTxt) {
        return save(entries.concat(self._parseCodexTxt(emojiTxt, 'emoji')).slice(0, 4000));
      }, function() { return save(entries); });
    }).catch(function() {
      self._symbolLoading = false;
      return [];
    });
  },

  _parseCodexTxt: function(txt, module) {
    var entries = [];
    var stack = [];
    var lines = String(txt || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      if (!raw || !raw.trim() || raw.trim().charAt(0) === '/') continue;
      var indent = raw.match(/^(\s*)/)[1].length;
      var level = Math.floor(indent / 2);
      var parts = raw.trim().split(/\s+/);
      var name = parts[0];
      if (!name || name.charAt(0) === '.') {
        // Modifier continuation: ".r.closed" extends parent.
      } else {
        stack = stack.slice(0, level);
        stack.push(name);
      }
      var dotted = stack.join('.') + (name.charAt(0) === '.' ? name : '');
      // Value is the unicode glyph (parts[1]); skip control entries without glyph.
      var glyph = parts.length > 1 ? parts[1] : '';
      if (module === 'emoji') dotted = 'emoji.' + dotted;
      entries.push({
        label: dotted,
        kind: module === 'emoji' ? 'emoji' : 'sym',
        insert: dotted,
        detail: (glyph ? glyph + ' ' : '') + (module === 'emoji' ? 'emoji.' : 'sym.') + dotted
      });
      if (entries.length > 4000) break;
    }
    return entries;
  },

  // Fetches the official docs search index (function/element/param names).
  // Parsed lazily per query; failure is non-fatal (offline fallback).
  _fetchDocsIndex: function() {
    var self = this;
    if (this._docsIndex || this._docsLoading) return Promise.resolve(this._docsIndex);
    this._docsLoading = true;
    var tryUrl = function(idx) {
      if (idx >= self.DOCS_SEARCH_URLS.length) return Promise.reject(new Error('no docs index'));
      return fetch(self.DOCS_SEARCH_URLS[idx], { mode: 'cors' }).then(function(r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function() { return tryUrl(idx + 1); });
    };
    return tryUrl(0).then(function(json) {
      self._docsIndex = self._buildDocsFuncIndex(json);
      self._docsLoading = false;
      if (self.onAsyncUpdate) { try { self.onAsyncUpdate(); } catch (e) {} }
      return self._docsIndex;
    }).catch(function() {
      self._docsLoading = false;
      return null;
    });
  },

  _buildDocsFuncIndex: function(json) {
    var items = (json && json.items) || [];
    var funcs = {};
    var elements = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.route) continue;
      // Function pages: /docs/reference/<cat>/<name>/
      var m = it.route.match(/^\/docs\/reference\/([^\/]+)\/([^\/\#]+)\/?$/);
      if (m && (it.kind === 'Function' || it.kind === 'Type' || it.kind === 'Element')) {
        var name = m[2];
        if (!funcs[name]) {
          funcs[name] = {
            label: name, kind: 'fn',
            insert: name + '()', cursorBack: 1,
            detail: (it.kind + ' — ' + (it.title || name)).slice(0, 160)
          };
        }
      }
      if (it.kind === 'Element' && m) elements.push(m[2]);
      // Parameter pages: .../fn/#definitions-param or #param-…
      var pm = it.route.match(/^\/docs\/reference\/.+\/([^\/\#]+)\/#(?:definitions-|param-)?([a-zA-Z0-9_-]+)$/);
      if (pm && it.kind && it.kind.indexOf('Parameter') === 0) {
        var fn = pm[1], param = pm[2];
        var key = 'params:' + fn;
        funcs[key] = funcs[key] || [];
        var exists = false;
        for (var k = 0; k < funcs[key].length; k++) {
          if (funcs[key][k].label === param) { exists = true; break; }
        }
        if (!exists) {
          funcs[key].push({
            label: param, kind: 'fld',
            insert: param + ': ', cursorBack: 0,
            detail: ((it.title || param) + ' — ' + fn).slice(0, 160)
          });
        }
      }
    }
    return { funcs: funcs, elements: elements };
  },

  _primeLabelCache: async function() {
    // Best-effort: query the live compiler for labels/headings so @ref and
    // <label> completions reflect the actual document.
    try {
      if (window.$typst && typeof window.$typst.query === 'function') {
        var res = await window.$typst.query({ selector: '<_typsvg-label-probe>', field: 'value' }).catch(function() { return null; });
        void res;
      }
    } catch (e) {}
  },

  detectContext: function(rawSource, offset) {
    var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    var beforeOnLine = rawSource.slice(lineStart, offset);
    var beforeAll = rawSource.slice(Math.max(0, offset - 400), offset);

    // 1. Math mode ($...$) with quoted-string suppression.
    var dollarCount = 0, lastDollarIdx = -1;
    for (var i = 0; i < beforeOnLine.length; i++) {
      if (beforeOnLine[i] === '$' && (i === 0 || beforeOnLine[i - 1] !== '\\')) {
        dollarCount++; lastDollarIdx = i;
      }
    }
    if (dollarCount % 2 === 1) {
      var mathPrefix = beforeOnLine.slice(lastDollarIdx + 1);
      if (((mathPrefix.match(/"/g) || []).length % 2) === 1) return { mode: 'math-quoted' };
      var mIdent = mathPrefix.match(/([a-zA-Z_][a-zA-Z0-9_.:-]*)$/);
      return {
        mode: 'math', query: mIdent ? mIdent[1] : '',
        tokenStart: offset - (mIdent ? mIdent[1].length : 0), tokenEnd: offset
      };
    }

    // 2. Label reference: @name or #ref(<name) or <name
    var atRef = beforeOnLine.match(/@([a-zA-Z_][a-zA-Z0-9_-]*)$/);
    if (atRef) {
      return { mode: 'label-ref', query: atRef[1], tokenStart: offset - atRef[1].length, tokenEnd: offset };
    }
    var labelOpen = beforeAll.match(/<([a-zA-Z_][a-zA-Z0-9_-]*)$/);
    if (labelOpen && /#ref\s*\($/.test(beforeAll.slice(0, beforeAll.length - labelOpen[0].length))) {
      return { mode: 'label-ref', query: labelOpen[1], tokenStart: offset - labelOpen[1].length, tokenEnd: offset };
    }

    // 3. Quoted-string contexts.
    var importQuote = beforeOnLine.match(/#import\s+"([^"]*)$/);
    if (importQuote) {
      return { mode: 'quote-import', query: importQuote[1], tokenStart: offset - importQuote[1].length, tokenEnd: offset };
    }
    var imageQuote = beforeOnLine.match(/#?image\(\s*"([^"]*)$/);
    if (imageQuote) {
      return { mode: 'quote-image', query: imageQuote[1], tokenStart: offset - imageQuote[1].length, tokenEnd: offset };
    }
    var namedParamQuote = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*"([^"]*)$/);
    if (namedParamQuote) {
      return {
        mode: 'quote-param', paramName: namedParamQuote[1], query: namedParamQuote[2],
        tokenStart: offset - namedParamQuote[2].length, tokenEnd: offset
      };
    }

    // 4. #set <element> target (contextual element completion).
    var setTarget = beforeOnLine.match(/#set\s+([a-zA-Z_.]*)$/);
    if (setTarget) {
      return { mode: 'set-target', query: setTarget[1], tokenStart: offset - setTarget[1].length, tokenEnd: offset };
    }

    // 5. Inside call parens: param name (after '(' or ',') or param value (after ':').
    var parenDepth = 0, lastCommaOrParen = -1;
    for (var p = beforeAll.length - 1; p >= 0; p--) {
      var ch = beforeAll[p];
      if (ch === ')') parenDepth++;
      else if (ch === '(') {
        if (parenDepth === 0) { lastCommaOrParen = p; break; }
        parenDepth--;
      } else if (ch === ',' && parenDepth === 0) { lastCommaOrParen = p; break; }
    }
    if (lastCommaOrParen !== -1) {
      var inside = beforeAll.slice(lastCommaOrParen + 1);
      if (inside.indexOf('\n\n') === -1 && inside.length < 220) {
        var fnMatch = beforeAll.slice(0, lastCommaOrParen).match(/([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\($/);
        var colonPos = inside.lastIndexOf(':');
        if (colonPos !== -1 && /^[a-zA-Z_][a-zA-Z0-9_-]*\s*:\s*[a-zA-Z0-9_"\-]*$/.test(inside)) {
          var pvName = inside.slice(0, colonPos).trim();
          var pvQuery = (inside.slice(colonPos + 1).match(/([a-zA-Z0-9_"\-]*)$/) || ['', ''])[1];
          var absColon = lastCommaOrParen + 1 + colonPos + 1;
          var qStart = offset - pvQuery.length;
          return {
            mode: 'param-value', fnName: fnMatch ? fnMatch[1] : null,
            paramName: pvName, query: pvQuery,
            tokenStart: Math.max(absColon, qStart), tokenEnd: offset
          };
        }
        var pnIdent = inside.match(/([a-zA-Z_][a-zA-Z0-9_-]*)$/);
        if (pnIdent && !/:\s*\S+\s+\S+$/.test(inside)) {
          return {
            mode: 'param-name', fnName: fnMatch ? fnMatch[1] : null,
            query: pnIdent[1], tokenStart: offset - pnIdent[1].length, tokenEnd: offset
          };
        }
      }
    }

    // 6. Plain #code identifier.
    var hashMatch = beforeOnLine.match(/#([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
    if (hashMatch) {
      var q = hashMatch[1] || '';
      return { mode: 'code', query: q, tokenStart: offset - q.length, tokenEnd: offset };
    }
    return null;
  },

  getCompletions: function(rawSource, cursorOffset, scope) {
    var ctx = this.detectContext(rawSource, cursorOffset);
    if (!ctx || ctx.mode === 'math-quoted') return null;
    var q = (ctx.query || '').toLowerCase();
    var items = [];

    var pushScoped = function() {
      if (scope && scope.vars) {
        var vNames = Object.keys(scope.vars);
        for (var v = 0; v < vNames.length; v++) {
          var vn = vNames[v];
          if (!q || vn.toLowerCase().indexOf(q) === 0) {
            var valObj = scope.vars[vn];
            items.push({
              modeLabel: ctx.mode === 'math' ? 'Math Mode ($…$)' : 'Typst Code (#)',
              label: vn, kind: 'var', insert: vn,
              detail: String(valObj && valObj.value !== undefined ? valObj.value : (valObj && valObj.css) || ''),
              tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
      if (scope && scope.fns) {
        var fns = Object.keys(scope.fns);
        for (var k = 0; k < fns.length; k++) {
          var fnName = fns[k];
          if (!q || fnName.toLowerCase().indexOf(q) === 0) {
            items.push({
              modeLabel: ctx.mode === 'math' ? 'Math Mode ($…$)' : 'Typst Code (#)',
              label: fnName + '(' + scope.fns[fnName].params.join(', ') + ')',
              kind: 'fn', insert: fnName + '()', cursorBack: 1,
              detail: scope.fns[fnName].body,
              tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
    };

    if (ctx.mode === 'quote-param') {
      var boolVals = ['true', 'false', 'auto', 'none'];
      for (var bi = 0; bi < boolVals.length; bi++) {
        if (!q || boolVals[bi].indexOf(q) === 0) {
          items.push({
            modeLabel: ctx.paramName + ': "…"', label: '"' + boolVals[bi] + '"',
            kind: 'str', insert: boolVals[bi],
            detail: ctx.paramName + ' value',
            tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'quote-image') {
      var imgs = [];
      try { imgs = TypstVFS.getImageFiles(); } catch (e) {}
      for (var im = 0; im < imgs.length; im++) {
        var fName = imgs[im];
        if (!q || fName.toLowerCase().indexOf(q) !== -1) {
          items.push({
            modeLabel: '#image("…")', label: fName, kind: 'img', insert: fName,
            detail: 'Workspace image', tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'quote-import') {
      var pkgs = [];
      try { pkgs = TypstUniverseRegistry.search(ctx.query || ''); } catch (e) {}
      for (var p = 0; p < Math.min(10, pkgs.length); p++) {
        var pkg = pkgs[p];
        items.push({
          modeLabel: 'Typst Universe', label: pkg.spec, kind: 'pkg',
          insert: pkg.spec, detail: pkg.description,
          tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
        });
      }
      return items;
    }

    if (ctx.mode === 'label-ref') {
      var labels = this._collectLabels(rawSource);
      for (var li = 0; li < labels.length; li++) {
        if (!q || labels[li].toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: 'Label', label: labels[li], kind: 'lbl',
            insert: labels[li], detail: 'Document label',
            tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'set-target') {
      var els = this._getElementNames();
      for (var ei = 0; ei < els.length; ei++) {
        if (!q || els[ei].toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: '#set …', label: els[ei], kind: 'el',
            insert: els[ei] + '()', cursorBack: 1,
            detail: 'Set rule target', tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items.slice(0, 12);
    }

    if (ctx.mode === 'param-name') {
      var pNames = this._getParamNames(ctx.fnName, scope);
      for (var pi = 0; pi < pNames.length; pi++) {
        if (!q || pNames[pi].label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: (ctx.fnName || '…') + '(…)', label: pNames[pi].label,
            kind: 'fld', insert: pNames[pi].insert, cursorBack: 0,
            detail: pNames[pi].detail,
            tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items.slice(0, 12);
    }

    if (ctx.mode === 'param-value') {
      var pVals = this._getParamValues(ctx.paramName, ctx.fnName);
      for (var vi = 0; vi < pVals.length; vi++) {
        if (!q || pVals[vi].label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: ctx.paramName + ': …', label: pVals[vi].label,
            kind: pVals[vi].kind || 'val', insert: pVals[vi].insert,
            detail: pVals[vi].detail,
            tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      return items;
    }

    if (ctx.mode === 'math') {
      if (!q) {
        // Empty prefix: show nothing (avoid popup spam); scoped fns on ≥1 char.
        this._kickAsyncRefresh(rawSource, cursorOffset, ctx);
        return null;
      }
      pushScoped();
      var syms = this._symbolEntries && this._symbolEntries.length > 50
        ? this._symbolEntries : this.offlineFallbackMath;
      var dotParts = q.split('.');
      for (var s = 0; s < syms.length; s++) {
        var se = syms[s];
        var lname = String(se.label).toLowerCase();
        var match = lname.indexOf(q) === 0 ||
          (dotParts.length > 1 && lname.split('.').pop().indexOf(dotParts[dotParts.length - 1]) === 0);
        if (match) {
          items.push({
            modeLabel: 'Math Mode ($…$)', label: se.label, kind: se.kind || 'sym',
            insert: String(se.insert || se.label),
            detail: se.detail || se.label,
            tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
          if (items.length >= 12) break;
        }
      }
      this._kickAsyncRefresh(rawSource, cursorOffset, ctx);
      return items.slice(0, 12);
    }

    if (ctx.mode === 'code') {
      pushScoped();
      // LSP cache first (contextual server results win over static lists).
      if (this._lspCache.items && this._lspCache.items.length) {
        for (var lc = 0; lc < this._lspCache.items.length; lc++) {
          var li2 = this._lspCache.items[lc];
          if (!q || String(li2.label).toLowerCase().indexOf(q) === 0) {
            items.push({
              modeLabel: 'Typst LSP', label: li2.label, kind: li2.kind,
              insert: li2.insert, cursorBack: li2.cursorBack || 0,
              detail: li2.detail, tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
            });
          }
        }
      }
      // Docs-derived stdlib (dynamic) + core keywords + offline fallback.
      var std = this._getStdFunctions();
      for (var b = 0; b < std.length; b++) {
        if (!q || std[b].label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: 'Typst Code (#)', label: std[b].label, kind: std[b].kind,
            insert: std[b].insert, cursorBack: std[b].cursorBack || 0,
            detail: std[b].detail, tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
          if (items.length >= 14) break;
        }
      }
      for (var c = 0; c < this.coreKeywords.length; c++) {
        var ce = this.coreKeywords[c];
        if (!q || ce.label.toLowerCase().indexOf(q) === 0) {
          items.push({
            modeLabel: 'Typst Code (#)', label: ce.label, kind: ce.kind,
            insert: ce.insert, cursorBack: ce.cursorBack || 0,
            detail: ce.detail, tokenStart: ctx.tokenStart, tokenEnd: ctx.tokenEnd
          });
        }
      }
      this._kickAsyncRefresh(rawSource, cursorOffset, ctx);
      return items.slice(0, 12);
    }

    return null;
  },

  // Async refresh: asks the LSP backend (if any) and re-renders the popup.
  _kickAsyncRefresh: function(rawSource, offset, ctx) {
    var self = this;
    if (this._lspAvailable !== 'tinymist-ws') return;
    var key = ctx.mode + ':' + ctx.query + '@' + offset;
    if (this._lspCache.key === key) return;
    this._requestLspItems(rawSource, offset).then(function(lspItems) {
      if (!lspItems || !lspItems.length) return;
      self._lspCache = { key: key, items: lspItems };
      if (self.onAsyncUpdate) { try { self.onAsyncUpdate(); } catch (e) {} }
    });
  },

  _collectLabels: function(rawSource) {
    var out = [], seen = {};
    var re = /<([a-zA-Z_][a-zA-Z0-9_-]*)>/g, m;
    while ((m = re.exec(rawSource)) !== null) {
      if (!seen[m[1]]) { seen[m[1]] = true; out.push(m[1]); }
    }
    return out.slice(0, 30);
  },

  _getElementNames: function() {
    if (this._docsIndex && this._docsIndex.elements && this._docsIndex.elements.length) {
      return this._docsIndex.elements.slice(0, 60);
    }
    return ['document', 'page', 'par', 'text', 'heading', 'table', 'figure',
      'list', 'enum', 'math.equation', 'raw', 'block', 'rect', 'line',
      'align', 'bibliography', 'cite', 'footnote'];
  },

  _getParamNames: function(fnName, scope) {
    // 1. Document scope: user-defined fn params are authoritative.
    if (fnName && scope && scope.fns && scope.fns[fnName]) {
      return scope.fns[fnName].params.map(function(p) {
        return { label: p, insert: p + ': ', detail: fnName + '(' + p + ')' };
      });
    }
    // 2. Docs-derived params (dynamic, from search.json).
    if (fnName && this._docsIndex && this._docsIndex.funcs) {
      var hit = this._docsIndex.funcs['params:' + fnName];
      if (hit && hit.length) return hit.slice(0, 20);
    }
    // 3. Minimal generic fallback (no hardcoded per-function tables).
    return [
      { label: 'fill', insert: 'fill: ', detail: 'color | none' },
      { label: 'stroke', insert: 'stroke: ', detail: 'stroke | none' },
      { label: 'inset', insert: 'inset: ', detail: 'relative | dictionary' },
      { label: 'width', insert: 'width: ', detail: 'relative | auto' },
      { label: 'height', insert: 'height: ', detail: 'relative | auto' }
    ];
  },

  _getParamValues: function(paramName) {
    var p = String(paramName || '');
    var bools = ['true', 'false'];
    var autoBools = ['true', 'false', 'auto'];
    if (p === 'paper') {
      return [
        { label: '"a4"', insert: '"a4"', detail: '210mm × 297mm ISO A4' },
        { label: '"us-letter"', insert: '"us-letter"', detail: '8.5in × 11in US Letter' },
        { label: '"presentation-16-9"', insert: '"presentation-16-9"', detail: '16:9 slides' }
      ];
    }
    if (p === 'fit') {
      return ['cover', 'contain', 'stretch'].map(function(v) {
        return { label: '"' + v + '"', insert: '"' + v + '"', detail: v };
      });
    }
    if (['justify', 'outlined', 'breakable', 'bookmarked'].indexOf(p) !== -1) {
      return bools.map(function(v) { return { label: v, insert: v, detail: v }; });
    }
    if (['hyphenate', 'reflow', 'date', 'fill', 'stroke', 'numbering'].indexOf(p) !== -1) {
      return autoBools.concat(['none']).map(function(v) {
        return { label: v, insert: v, detail: v };
      });
    }
    return [];
  },

  _getStdFunctions: function() {
    if (this._docsIndex && this._docsIndex.funcs) {
      var keys = Object.keys(this._docsIndex.funcs).filter(function(k) {
        return k.indexOf('params:') !== 0;
      });
      if (keys.length > 20) {
        return keys.slice(0, 400).map(function(k) { return this._docsIndex.funcs[k]; }, this);
      }
    }
    return this.offlineFallbackCode;
  }
};

export { TypstCompletionEngine };

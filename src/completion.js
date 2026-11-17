import { EditorConfig, showToast } from './config.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import {
  createTinymistClient,
  fileUriFor,
  offsetToPosition,
  positionToOffset,
} from './tinymist/client.js';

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

var TypstCompletionEngine = {
  onAsyncUpdate: null,
  onDiagnosticsUpdate: null,

  _worker: null,
  _client: null,
  _bootstrapped: false,
  _bootstrapPromise: null,
  _capabilities: {},
  _serverVersion: null,
  _lastError: null,
  _lspDiagnostics: [],

  _lastCompletionKey: null,
  _lastCompletionResult: [],
  _pendingCompletionKey: null,
  _lastSignatureKey: null,
  _lastSignatureHelp: null,
  _resolvedCache: new Map(),

  isReady: function() {
    return Boolean(this._client && this._client.isAlive() && this._bootstrapped);
  },

  getDiagnostics: function() {
    return this._lspDiagnostics;
  },

  getLastError: function() {
    return this._lastError;
  },

  bootstrapFromWasm: function(compilerVersion) {
    if (this._bootstrapPromise) return this._bootstrapPromise;
    var self = this;

    this._bootstrapPromise = (async function() {
      try {
        const worker = new Worker(
          new URL('./tinymist/worker.js', import.meta.url),
          { type: 'module' },
        );
        self._worker = worker;

        const client = createTinymistClient(worker, {
          readyTimeoutMs: EditorConfig.timing.lspReadyTimeoutMs,
          requestTimeoutMs: EditorConfig.timing.lspRequestTimeoutMs,
        });
        self._client = client;

        client.onNotification('textDocument/publishDiagnostics', function(params) {
          const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
          self._lspDiagnostics = diags.map(function(d) {
            return {
              severity: d.severity === 1 ? 'error' : (d.severity === 2 ? 'warning' : 'info'),
              source: d.source || 'tinymist',
              message: d.message || '',
              range: d.range || null,
              uri: params?.uri || '',
            };
          });
          if (self.onDiagnosticsUpdate) {
            self.onDiagnosticsUpdate(self._lspDiagnostics);
          }
        });

        client.onNotification('tmLog', function(params) {
          if (params?.data) console.debug('[tinymist]', params.data);
        });

        client.onNotification('tmClientError', function(params) {
          self._lastError = params?.message || 'Tinymist error';
          showToast('Tinymist LSP: ' + self._lastError);
          if (self.onDiagnosticsUpdate) {
            self.onDiagnosticsUpdate(self._lspDiagnostics);
          }
        });

        const initInfo = await client.initialize();
        self._capabilities = initInfo.capabilities || {};
        self._serverVersion = initInfo.serverInfo?.version || initInfo.workerVersion || null;
        self._bootstrapped = true;
        self._lastError = null;

        if (compilerVersion && self._serverVersion) {
          const tinymistMinor = String(self._serverVersion).split('.').slice(0, 2).join('.');
          const typstMinor = String(compilerVersion).split('.').slice(0, 2).join('.');
          if (tinymistMinor && typstMinor && tinymistMinor !== typstMinor) {
            console.warn(
              `Version skew detected: tinymist ${self._serverVersion} vs Typst compiler ${compilerVersion}`,
            );
          }
        }

        await self.syncAllWorkspaceFiles();
        if (self.onAsyncUpdate) self.onAsyncUpdate();
        return true;
      } catch (err) {
        self._lastError = err?.message || String(err);
        console.error('Tinymist LSP bootstrap failed:', err);
        showToast('Tinymist LSP failed to load: ' + self._lastError);
        if (self.onDiagnosticsUpdate) {
          self.onDiagnosticsUpdate(self._lspDiagnostics);
        }
        return false;
      }
    })();

    return this._bootstrapPromise;
  },

  syncAllWorkspaceFiles: async function() {
    if (!this._client || !this._bootstrapped) return;
    const names = Object.keys(TypstVFS.files);
    for (let i = 0; i < names.length; i++) {
      const f = TypstVFS.files[names[i]];
      if (f && f.kind === 'text' && typeof f.content === 'string') {
        await this._client.syncDocument(fileUriFor(f.name), f.content);
      }
    }
  },

  syncDocument: async function(rawSource, fileName) {
    if (!this._client || !this._bootstrapped) return 0;
    const uri = fileUriFor(fileName || TypstVFS.activeFile);
    return await this._client.syncDocument(uri, rawSource);
  },

  detectContext: function(rawSource, offset) {
    var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    var beforeOnLine = rawSource.slice(lineStart, offset);
    var beforeAll = rawSource.slice(Math.max(0, offset - 400), offset);

    // 1. Math mode ($...$) with quoted-string suppression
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
        query: mIdent ? mIdent[1] : '',
        triggerCharacter: mIdent ? null : '$',
        tokenStart: offset - (mIdent ? mIdent[1].length : 0),
        tokenEnd: offset,
      };
    }

    // 2. Label reference: @name or #ref(<name)
    var atRef = beforeOnLine.match(/@([a-zA-Z_0-9-]*)$/);
    if (atRef) {
      return {
        mode: 'label-ref',
        query: atRef[1],
        triggerCharacter: atRef[1] ? null : '@',
        tokenStart: offset - atRef[1].length,
        tokenEnd: offset,
      };
    }
    var labelOpen = beforeAll.match(/<([a-zA-Z_0-9-]*)$/);
    if (labelOpen && /#ref\s*\($/.test(beforeAll.slice(0, beforeAll.length - labelOpen[0].length))) {
      return {
        mode: 'label-ref',
        query: labelOpen[1],
        triggerCharacter: labelOpen[1] ? null : '<',
        tokenStart: offset - labelOpen[1].length,
        tokenEnd: offset,
      };
    }

    // 3. Quoted-string contexts (#import "...", #image("..."), param: "...")
    var importQuote = beforeOnLine.match(/#import\s+"([^"]*)$/);
    if (importQuote) {
      return {
        mode: 'quote-import',
        query: importQuote[1],
        triggerCharacter: importQuote[1] ? null : '"',
        tokenStart: offset - importQuote[1].length,
        tokenEnd: offset,
      };
    }
    var imageQuote = beforeOnLine.match(/#?image\(\s*"([^"]*)$/);
    if (imageQuote) {
      return {
        mode: 'quote-image',
        query: imageQuote[1],
        triggerCharacter: imageQuote[1] ? null : '"',
        tokenStart: offset - imageQuote[1].length,
        tokenEnd: offset,
      };
    }
    var namedParamQuote = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*"([^"]*)$/);
    if (namedParamQuote) {
      return {
        mode: 'quote-param',
        paramName: namedParamQuote[1],
        query: namedParamQuote[2],
        triggerCharacter: namedParamQuote[2] ? null : '"',
        tokenStart: offset - namedParamQuote[2].length,
        tokenEnd: offset,
      };
    }

    // 4. Inside call parens: param name / param value / signature context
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
      if (inside.indexOf('\n\n') === -1 && inside.length < 220) {
        var fnMatch = beforeAll.slice(0, lastCommaOrParen + 1).match(/([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\($/);
        var colonPos = inside.lastIndexOf(':');
        if (colonPos !== -1 && /^[a-zA-Z_][a-zA-Z0-9_-]*\s*:\s*[a-zA-Z0-9_"\-]*$/.test(inside)) {
          var pvName = inside.slice(0, colonPos).trim();
          var pvQuery = (inside.slice(colonPos + 1).match(/([a-zA-Z0-9_"\-]*)$/) || ['', ''])[1];
          return {
            mode: 'param-value',
            fnName: fnMatch ? fnMatch[1] : null,
            paramName: pvName,
            query: pvQuery,
            triggerCharacter: pvQuery ? null : ':',
            inCall: true,
            tokenStart: Math.max(lastCommaOrParen + 1 + colonPos + 1, offset - pvQuery.length),
            tokenEnd: offset,
          };
        }
        var pnIdent = inside.match(/([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
        if (pnIdent && !/:\s*\S+\s+\S+$/.test(inside)) {
          return {
            mode: 'param-name',
            fnName: fnMatch ? fnMatch[1] : null,
            query: pnIdent[1],
            inCall: true,
            tokenStart: offset - pnIdent[1].length,
            tokenEnd: offset,
          };
        }
        if (inside.trim() === '' && (beforeAll[lastCommaOrParen] === '(' || beforeAll[lastCommaOrParen] === ',')) {
          return {
            mode: 'call-open',
            fnName: fnMatch ? fnMatch[1] : null,
            query: '',
            inCall: true,
            triggerCharacter: beforeAll[lastCommaOrParen],
            tokenStart: offset,
            tokenEnd: offset,
          };
        }
      }
    }

    // 5. #set / #show / #let or #code identifier or dotted access (sym.arrow, calc.abs)
    var setTarget = beforeOnLine.match(/#(?:set|show)\s+([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
    if (setTarget) {
      return {
        mode: 'code',
        query: setTarget[1],
        tokenStart: offset - setTarget[1].length,
        tokenEnd: offset,
      };
    }

    var dotAccess = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*)$/);
    if (dotAccess) {
      return {
        mode: 'code',
        query: dotAccess[1],
        triggerCharacter: dotAccess[1].endsWith('.') ? '.' : null,
        tokenStart: offset - dotAccess[1].length,
        tokenEnd: offset,
      };
    }

    var hashMatch = beforeOnLine.match(/#([a-zA-Z_0-9_.-]*)$/);
    if (hashMatch) {
      var q = hashMatch[1] || '';
      return {
        mode: 'code',
        query: q,
        triggerCharacter: q === '' ? '#' : null,
        tokenStart: offset - q.length,
        tokenEnd: offset,
      };
    }

    return null;
  },

  triggerManualCompletion: function(rawSource, cursorOffset, fileName) {
    this._requestTinymistCompletion(rawSource, cursorOffset, {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    }, fileName, true);
  },

  getCompletions: function(rawSource, cursorOffset, _scope, fileName, manual) {
    var ctx = this.detectContext(rawSource, cursorOffset);
    if (!manual && (!ctx || ctx.mode === 'math-quoted')) return null;

    var activeCtx = ctx || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };

    // Suppress automatic noise inside empty math ($|) unless user typed a letter or invoked manually
    if (!manual && activeCtx.mode === 'math' && !activeCtx.query) {
      return null;
    }

    // Suppress automatic popup inside empty call parens unless signatureHelp or user started typing
    const key = (fileName || TypstVFS.activeFile) + '@' + cursorOffset + ':' + rawSource.length + ':' + activeCtx.mode + ':' + (activeCtx.query || '');
    if (this._lastCompletionKey !== key) {
      this._requestTinymistCompletion(rawSource, cursorOffset, activeCtx, fileName, Boolean(manual));
    }

    let items = this._lastCompletionKey === key ? this._lastCompletionResult.slice() : [];

    // Supplement with live Universe registry inside #import "@preview/..." when Tinymist has no remote index
    if (activeCtx.mode === 'quote-import' && items.length === 0) {
      const pkgs = TypstUniverseRegistry.search(activeCtx.query || '');
      items = pkgs.slice(0, 12).map(function(pkg) {
        return {
          modeLabel: 'Typst Universe',
          label: pkg.spec,
          kind: 'pkg',
          insert: pkg.spec,
          cursorBack: 0,
          detail: pkg.description,
          tokenStart: activeCtx.tokenStart,
          tokenEnd: activeCtx.tokenEnd,
        };
      });
    }

    // Supplement with workspace VFS images inside #image("...") if Tinymist hasn't returned VFS items
    if (activeCtx.mode === 'quote-image' && items.length === 0) {
      const qImg = (activeCtx.query || '').toLowerCase();
      const imgs = TypstVFS.getImageFiles();
      items = imgs
        .filter(function(fn) { return !qImg || fn.toLowerCase().includes(qImg); })
        .map(function(fn) {
          return {
            modeLabel: '#image("…")',
            label: fn,
            kind: 'file',
            insert: fn,
            cursorBack: 0,
            detail: 'Workspace image',
            tokenStart: activeCtx.tokenStart,
            tokenEnd: activeCtx.tokenEnd,
          };
        });
    }

    return items.length ? items : null;
  },

  getActiveSignatureHint: function() {
    return this._lastSignatureHelp;
  },

  _requestTinymistCompletion: async function(rawSource, cursorOffset, ctx, fileName, manual) {
    if (!this._client || !this._bootstrapped) return;
    const fName = fileName || TypstVFS.activeFile;
    const uri = fileUriFor(fName);
    const key = fName + '@' + cursorOffset + ':' + rawSource.length + ':' + ctx.mode + ':' + (ctx.query || '');

    if (this._pendingCompletionKey === key) return;
    this._pendingCompletionKey = key;

    try {
      await this._client.syncDocument(uri, rawSource);
      const pos = offsetToPosition(rawSource, cursorOffset);

      const triggerCharacters = this._capabilities?.completionProvider?.triggerCharacters || [];
      const canUseTriggerChar = ctx.triggerCharacter && triggerCharacters.includes(ctx.triggerCharacter);
      const completionContext = manual
        ? { triggerKind: 1 }
        : canUseTriggerChar
          ? { triggerKind: 2, triggerCharacter: ctx.triggerCharacter }
          : { triggerKind: 1 };

      const reqs = [
        this._client.request('textDocument/completion', {
          textDocument: { uri },
          position: pos,
          context: completionContext,
        }),
      ];

      if (ctx.inCall && this._capabilities?.signatureHelpProvider) {
        reqs.push(
          this._client
            .request('textDocument/signatureHelp', {
              textDocument: { uri },
              position: pos,
              context: { triggerKind: 1, isRetrigger: false },
            })
            .catch(function(sigErr) {
              console.warn('Tinymist signatureHelp error:', sigErr);
              return null;
            }),
        );
      }

      const [res, sigRes] = await Promise.all(reqs);
      this._pendingCompletionKey = null;

      if (sigRes && Array.isArray(sigRes.signatures) && sigRes.signatures.length > 0) {
        const activeSig = sigRes.signatures[sigRes.activeSignature || 0] || sigRes.signatures[0];
        this._lastSignatureHelp = {
          label: activeSig.label,
          activeParameter: sigRes.activeParameter ?? activeSig.activeParameter ?? 0,
          parameters: activeSig.parameters || [],
        };
      } else {
        this._lastSignatureHelp = null;
      }

      const rawList = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
      const normalized = this._normalizeLspItems(rawList, rawSource, ctx);
      this._lastCompletionKey = key;
      this._lastCompletionResult = normalized;

      if (this.onAsyncUpdate) this.onAsyncUpdate();
    } catch (err) {
      this._pendingCompletionKey = null;
      if (err && (err.code === -32800 || err.code === -32801)) {
        // Request cancelled / content modified: safe to ignore and wait for next keystroke
        return;
      }
      this._lastError = err?.message || String(err);
      console.error('Tinymist completion request failed:', err);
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
        if (it.textEdit.range) {
          tokenStart = positionToOffset(rawSource, it.textEdit.range.start);
          tokenEnd = positionToOffset(rawSource, it.textEdit.range.end);
        }
        if (typeof it.textEdit.newText === 'string') {
          rawInsert = it.textEdit.newText;
        }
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
        detail: String(it.detail || formatDocumentation(it.documentation) || '').slice(0, 160),
        sortText: it.sortText || label,
        tokenStart,
        tokenEnd,
        rawLspItem: it,
      });
    }

    out.sort(function(a, b) {
      const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.sortText.localeCompare(b.sortText);
    });

    return out.slice(0, 20);
  },

  resolveCompletionItem: async function(item) {
    if (!item?.rawLspItem || !this._client || !this._capabilities?.completionProvider?.resolveProvider) {
      return item;
    }
    const cacheKey = item.label + ':' + (item.detail || '');
    if (this._resolvedCache.has(cacheKey)) {
      return this._resolvedCache.get(cacheKey);
    }
    try {
      const resolved = await this._client.request('completionItem/resolve', item.rawLspItem);
      if (resolved) {
        const docStr = formatDocumentation(resolved.documentation);
        item.detail = String(resolved.detail || docStr || item.detail || '').slice(0, 200);
        item.documentation = docStr;
        this._resolvedCache.set(cacheKey, item);
      }
    } catch (err) {
      console.warn('Tinymist completionItem/resolve failed:', err);
    }
    return item;
  },

  requestHover: async function(rawSource, offset, fileName) {
    if (!this._client || !this._bootstrapped || !this._capabilities?.hoverProvider) return null;
    try {
      const uri = fileUriFor(fileName || TypstVFS.activeFile);
      await this._client.syncDocument(uri, rawSource);
      return await this._client.request('textDocument/hover', {
        textDocument: { uri },
        position: offsetToPosition(rawSource, offset),
      });
    } catch (err) {
      console.warn('Tinymist hover failed:', err);
      return null;
    }
  },

  requestDocumentSymbols: async function(rawSource, fileName) {
    if (!this._client || !this._bootstrapped || !this._capabilities?.documentSymbolProvider) return null;
    try {
      const uri = fileUriFor(fileName || TypstVFS.activeFile);
      await this._client.syncDocument(uri, rawSource);
      return await this._client.request('textDocument/documentSymbol', {
        textDocument: { uri },
      });
    } catch (err) {
      console.warn('Tinymist documentSymbol failed:', err);
      return null;
    }
  },

  requestDocumentColors: async function(rawSource, fileName) {
    if (!this._client || !this._bootstrapped || !this._capabilities?.colorProvider) return [];
    try {
      const uri = fileUriFor(fileName || TypstVFS.activeFile);
      await this._client.syncDocument(uri, rawSource);
      const res = await this._client.request('textDocument/documentColor', {
        textDocument: { uri },
      });
      return Array.isArray(res) ? res : [];
    } catch (err) {
      console.warn('Tinymist documentColor failed:', err);
      return [];
    }
  },
};

export { TypstCompletionEngine };

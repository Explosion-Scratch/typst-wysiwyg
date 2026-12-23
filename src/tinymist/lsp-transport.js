import { LSPClient, languageServerExtensions } from '@codemirror/lsp-client';
import { EditorConfig, showToast } from '../config.js';
import { TypstVFS } from '../vfs.js';
import { TINYMIST_CONFIG, fileUriFor, offsetToPosition, positionToOffset } from './client.js';

let singleton = null;

function applyIncrementalChanges(text, contentChanges) {
  let next = String(text || '');
  for (let i = 0; i < (contentChanges || []).length; i++) {
    const ch = contentChanges[i];
    if (!ch) continue;
    if (!ch.range) {
      next = String(ch.text ?? '');
    } else {
      const from = positionToOffset(next, ch.range.start);
      const to = positionToOffset(next, ch.range.end);
      next = next.slice(0, from) + String(ch.text ?? '') + next.slice(to);
    }
  }
  return next;
}

function mapPositionGlobalToSlice(pos, blockStart, fullText, sliceText) {
  if (!pos || typeof pos.line !== 'number') return pos;
  const globalOff = positionToOffset(fullText, pos);
  const localOff = Math.max(0, Math.min(sliceText.length, globalOff - blockStart));
  return offsetToPosition(sliceText, localOff);
}

function mapRangeGlobalToSlice(range, blockStart, fullText, sliceText) {
  if (!range || !range.start || !range.end) return range;
  const sOff = positionToOffset(fullText, range.start);
  const eOff = positionToOffset(fullText, range.end);
  if (eOff < blockStart || sOff > blockStart + sliceText.length) {
    return null;
  }
  return {
    start: offsetToPosition(sliceText, Math.max(0, sOff - blockStart)),
    end: offsetToPosition(sliceText, Math.min(sliceText.length, eOff - blockStart)),
  };
}

function translateSliceResult(method, result, ctx) {
  if (!result || !ctx) return result;
  const { blockStart, fullText, sliceText, realUri, sliceUri } = ctx;

  if (method === 'textDocument/completion') {
    const items = Array.isArray(result) ? result : (result.items || []);
    const mappedItems = items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const copy = { ...it };
      if (copy.textEdit && copy.textEdit.range) {
        const mappedRange = mapRangeGlobalToSlice(copy.textEdit.range, blockStart, fullText, sliceText);
        if (mappedRange) {
          copy.textEdit = { ...copy.textEdit, range: mappedRange };
        } else {
          delete copy.textEdit;
        }
      }
      if (Array.isArray(copy.additionalTextEdits)) {
        copy.additionalTextEdits = copy.additionalTextEdits
          .map((ed) => {
            const mr = mapRangeGlobalToSlice(ed.range, blockStart, fullText, sliceText);
            return mr ? { ...ed, range: mr } : null;
          })
          .filter(Boolean);
      }
      return copy;
    });
    return Array.isArray(result) ? mappedItems : { ...result, items: mappedItems };
  }

  if (method === 'completionItem/resolve') {
    if (Array.isArray(result.additionalTextEdits)) {
      return {
        ...result,
        additionalTextEdits: result.additionalTextEdits
          .map((ed) => {
            const mr = mapRangeGlobalToSlice(ed.range, blockStart, fullText, sliceText);
            return mr ? { ...ed, range: mr } : null;
          })
          .filter(Boolean),
      };
    }
    return result;
  }

  if (method === 'textDocument/hover' && result.range) {
    const mr = mapRangeGlobalToSlice(result.range, blockStart, fullText, sliceText);
    return mr ? { ...result, range: mr } : { contents: result.contents };
  }

  if (method === 'textDocument/definition') {
    const mapLoc = (loc) => {
      if (!loc || typeof loc !== 'object') return loc;
      if (loc.uri === realUri && loc.range) {
        const mr = mapRangeGlobalToSlice(loc.range, blockStart, fullText, sliceText);
        return mr ? { ...loc, uri: sliceUri, range: mr } : loc;
      }
      if (loc.targetUri === realUri && loc.targetRange) {
        const mr = mapRangeGlobalToSlice(loc.targetRange, blockStart, fullText, sliceText);
        const msr = loc.targetSelectionRange
          ? mapRangeGlobalToSlice(loc.targetSelectionRange, blockStart, fullText, sliceText)
          : mr;
        return mr
          ? { ...loc, targetUri: sliceUri, targetRange: mr, targetSelectionRange: msr || mr }
          : loc;
      }
      return loc;
    };
    return Array.isArray(result) ? result.map(mapLoc) : mapLoc(result);
  }

  return result;
}

export function initTinymistLsp(opts = {}) {
  if (singleton) {
    // The first caller (often an inline editor during initial render) wins
    // worker creation, but must not swallow handlers from later callers.
    if (opts.completionEnricher) singleton.setCompletionEnricher(opts.completionEnricher);
    if (opts.resolveHandler) singleton.setResolveHandler(opts.resolveHandler);
    if (opts.onDiagnostics || opts.onError) singleton.setNotificationHandlers(opts);
    if (opts.onReady) {
      singleton.ready.then(() => { if (singleton.isReady()) opts.onReady(); }).catch(() => {});
    }
    return singleton;
  }

  const readyTimeoutMs = opts.readyTimeoutMs || EditorConfig.timing.lspReadyTimeoutMs;
  const reqTimeoutMs = opts.requestTimeoutMs || EditorConfig.timing.lspRequestTimeoutMs;
  const compilerVersion = opts.compilerVersion || null;

  const subscribers = new Set();
  const internalPending = new Map();
  const docState = new Map();
  // URIs the worker has actually been sent a didOpen for. docState can run
  // ahead of the server (optimistic entries, swallowed didOpens), so open
  // decisions must key off this set — never docState alone — or the server
  // sees didChange for a file it never opened ("file missing").
  const serverOpened = new Set();
  // The text each CodeMirror LSPClient-managed file had as of its last
  // didOpen/didChange. Its incremental edits are relative to *this*, not to
  // docState: other callers (completion, semantic tokens, WYSIWYG) push full
  // text through syncDocumentNow ahead of the client's debounced sync, and
  // replaying the client's delta onto that newer text corrupted the server's
  // copy (hover and diagnostics then resolved against garbage).
  const clientDocs = new Map();
  const slices = new Map();
  const pendingSliceReqs = new Map();
  const pendingRealCompletionReqs = new Map();
  const outboundQueue = [];

  let internalSeq = 0;
  let workerReady = false;
  let initialized = false;
  let seenInitialized = false;
  let alive = true;
  let workerVersion = null;
  let serverInfo = null;
  let serverCapabilities = {};
  let lastError = null;
  let initReqId = null;
  let sliceCounter = 0;
  let completionEnricher = opts.completionEnricher || null;
  let resolveHandler = opts.resolveHandler || null;
  let diagHandler = opts.onDiagnostics || null;
  let errHandler = opts.onError || null;

  let resolveBoot;
  let rejectBoot;
  const bootPromise = new Promise((res, rej) => {
    resolveBoot = res;
    rejectBoot = rej;
  });

  const worker = new Worker(
    new URL('./worker.js', import.meta.url),
    { type: 'module' },
  );

  const readyTimer = setTimeout(() => {
    if (workerReady) return;
    const err = new Error(`Tinymist worker ready timeout after ${readyTimeoutMs}ms`);
    lastError = err.message;
    alive = false;
    updateFooterStatus('LSP Offline');
    rejectBoot(err);
  }, readyTimeoutMs);

  function updateFooterStatus(text) {
    const footerLsp = document.getElementById('footerLspInfo');
    if (footerLsp) footerLsp.textContent = text;
  }

  function postToWorker(obj) {
    if (!alive) return;
    if (!workerReady) {
      outboundQueue.push(obj);
      return;
    }
    // Tinymist drops notifications received before `initialized` ("server is
    // not ready yet") and answers pre-init requests with errors. Hold
    // everything behind the handshake, in order — except the handshake
    // itself and responses to server requests (e.g. workspace/configuration
    // during `initialize`, which the init result waits on).
    const isHandshake =
      obj.method === 'initialize' ||
      obj.method === 'initialized' ||
      (obj.id !== undefined && !obj.method);
    if (!seenInitialized && !isHandshake) {
      outboundQueue.push(obj);
      return;
    }
    worker.postMessage(obj);
  }

  function emitToLspClient(obj) {
    const str = JSON.stringify(obj);
    for (const handler of subscribers) {
      try {
        handler(str);
      } catch (err) {
        console.error('LSPClient subscriber error:', err);
      }
    }
  }

  function handleServerRequest(method, params, respond) {
    if (method === 'workspace/configuration') {
      const items = params?.items || [];
      const lookupSection = (section) => {
        if (!section || section === 'tinymist') return TINYMIST_CONFIG;
        const normalized = section.startsWith('tinymist.') ? section.slice(9) : section;
        const parts = normalized.split('.');
        let cur = TINYMIST_CONFIG;
        for (let i = 0; i < parts.length; i++) {
          if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, parts[i])) {
            cur = cur[parts[i]];
          } else {
            return null;
          }
        }
        return cur;
      };
      respond(items.map((item) => lookupSection(item?.section)));
      return;
    }
    if (method === 'window/showMessageRequest') {
      if (params?.message) {
        console.warn('Tinymist server message:', params.message);
      }
      respond(null);
      return;
    }
    if (method === 'client/registerCapability') {
      respond(null);
      return;
    }
    respond(null);
  }

  function syncDocumentNow(realUri, text) {
    const existing = docState.get(realUri);
    const opened = serverOpened.has(realUri);
    if (existing && existing.text === text && opened) {
      return existing.version;
    }
    const nextVersion = (existing ? existing.version : 0) + 1;
    docState.set(realUri, { version: nextVersion, text });
    if (opened) {
      postToWorker({
        jsonrpc: '2.0',
        method: 'textDocument/didChange',
        params: {
          textDocument: { uri: realUri, version: nextVersion },
          contentChanges: [{ text }],
        },
      });
    } else {
      // First send the server sees for this URI must be didOpen; a didChange
      // for a never-opened file fails with "file missing".
      postToWorker({
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: {
          textDocument: { uri: realUri, languageId: 'typst', version: nextVersion, text },
        },
      });
      serverOpened.add(realUri);
    }
    return nextVersion;
  }

  function forwardSliceDiagnostics(realUri, params) {
    const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
    const fullText = docState.get(realUri)?.text || '';
    for (const [sliceUri, sliceMeta] of slices.entries()) {
      if (sliceMeta.realUri !== realUri) continue;
      const blockStart = sliceMeta.getBlockStart();
      const sliceText = sliceMeta.getSliceText();
      const sliceDiags = [];
      for (let i = 0; i < diags.length; i++) {
        const d = diags[i];
        const mappedRange = mapRangeGlobalToSlice(d.range, blockStart, fullText, sliceText);
        if (mappedRange) {
          sliceDiags.push({ ...d, range: mappedRange });
        }
      }
      emitToLspClient({
        jsonrpc: '2.0',
        method: 'textDocument/publishDiagnostics',
        params: {
          uri: sliceUri,
          diagnostics: sliceDiags,
        },
      });
    }
  }

  worker.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.method === 'serverWorkerReady') {
      workerReady = true;
      workerVersion = msg.version || null;
      clearTimeout(readyTimer);
      while (outboundQueue.length > 0) {
        worker.postMessage(outboundQueue.shift());
      }
      return;
    }

    if (msg.method === 'serverWorkerError') {
      const err = new Error(msg.error || 'Tinymist worker failed to load');
      lastError = err.message;
      alive = false;
      clearTimeout(readyTimer);
      updateFooterStatus('LSP Offline');
      if (errHandler) errHandler(err.message);
      rejectBoot(err);
      return;
    }

    if (msg.id !== undefined && internalPending.has(msg.id)) {
      const entry = internalPending.get(msg.id);
      internalPending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const rpcErr = new Error(msg.error.message || JSON.stringify(msg.error));
        rpcErr.code = msg.error.code;
        entry.reject(rpcErr);
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (msg.method && msg.id !== undefined) {
      handleServerRequest(msg.method, msg.params, (result) => {
        postToWorker({ jsonrpc: '2.0', id: msg.id, result });
      });
      return;
    }

    if (msg.method && msg.id === undefined) {
      if (msg.method === 'tmLog') {
        if (msg.params?.data) console.debug('[tinymist]', msg.params.data);
        return;
      }
      if (msg.method === 'textDocument/publishDiagnostics') {
        const uri = msg.params?.uri;
        const bufVer = uri ? docState.get(uri)?.version : 0;
        if (msg.params?.version !== undefined && bufVer && msg.params.version !== bufVer) {
          return;
        }
        if (diagHandler) diagHandler(msg.params);
        if (uri) forwardSliceDiagnostics(uri, msg.params);
      }
      emitToLspClient(msg);
      return;
    }

    if (msg.id !== undefined) {
      if (msg.id === initReqId && msg.result) {
        serverCapabilities = msg.result.capabilities || {};
        serverInfo = msg.result.serverInfo || null;
        const reportedVer = serverInfo?.version || workerVersion;
        if (compilerVersion && reportedVer) {
          const tinymistMinor = String(reportedVer).split('.').slice(0, 2).join('.');
          const typstMinor = String(compilerVersion).split('.').slice(0, 2).join('.');
          if (tinymistMinor && typstMinor && tinymistMinor !== typstMinor) {
            console.warn(
              `Version skew detected: tinymist ${reportedVer} vs Typst compiler ${compilerVersion}`,
            );
          }
        }
        initialized = true;
        lastError = null;
        updateFooterStatus('LSP Ready');
        resolveBoot(true);
      }

      if (pendingSliceReqs.has(msg.id)) {
        const sliceCtx = pendingSliceReqs.get(msg.id);
        pendingSliceReqs.delete(msg.id);
        let nextMsg = msg;
        if (!msg.error && msg.result) {
          let result = msg.result;
          if (sliceCtx.method === 'textDocument/completion' && completionEnricher) {
            result = completionEnricher(result, sliceCtx.fullText, sliceCtx.globalOffset, sliceCtx.fileName);
          }
          result = translateSliceResult(sliceCtx.method, result, sliceCtx);
          nextMsg = { ...msg, result };
        }
        emitToLspClient(nextMsg);
        return;
      }

      if (pendingRealCompletionReqs.has(msg.id)) {
        const reqCtx = pendingRealCompletionReqs.get(msg.id);
        pendingRealCompletionReqs.delete(msg.id);
        let nextMsg = msg;
        if (!msg.error && msg.result && completionEnricher) {
          const enriched = completionEnricher(msg.result, reqCtx.fullText, reqCtx.globalOffset, reqCtx.fileName);
          nextMsg = { ...msg, result: enriched };
        }
        emitToLspClient(nextMsg);
        return;
      }

      emitToLspClient(msg);
    }
  });

  worker.addEventListener('error', (ev) => {
    const err = new Error(ev?.message || 'Tinymist worker crashed');
    lastError = err.message;
    alive = false;
    clearTimeout(readyTimer);
    updateFooterStatus('LSP Offline');
    for (const [id, entry] of internalPending.entries()) {
      clearTimeout(entry.timer);
      internalPending.delete(id);
      entry.reject(err);
    }
    if (errHandler) errHandler(err.message);
    rejectBoot(err);
  });

  const transport = {
    send(rawStr) {
      let msg;
      try {
        msg = JSON.parse(rawStr);
      } catch (err) {
        console.error('Invalid outbound LSP JSON:', err);
        return;
      }

      if (msg.method === 'initialize') {
        initReqId = msg.id;
        const params = msg.params ? { ...msg.params } : {};
        params.workspaceFolders = params.workspaceFolders || [
          { uri: 'file:///', name: 'workspace' },
        ];
        const td = params.capabilities?.textDocument || {};
        params.capabilities = {
          ...(params.capabilities || {}),
          workspace: {
            ...(params.capabilities?.workspace || {}),
            configuration: true,
            workspaceFolders: true,
          },
          textDocument: {
            ...td,
            hover: {
              dynamicRegistration: false,
              contentFormat: ['markdown', 'plaintext'],
            },
            signatureHelp: {
              dynamicRegistration: false,
              signatureInformation: {
                documentationFormat: ['markdown', 'plaintext'],
                parameterInformation: { labelOffsetSupport: true },
                activeParameterSupport: true,
              },
              contextSupport: true,
            },
            semanticTokens: {
              dynamicRegistration: false,
              requests: { full: true, range: false },
              tokenTypes: [
                'comment', 'string', 'keyword', 'operator', 'number',
                'function', 'variable', 'parameter', 'type', 'namespace',
                'punct', 'escape', 'pol', 'heading', 'strong', 'emph',
                'raw', 'math', 'link', 'label', 'ref', 'decorator',
              ],
              tokenModifiers: [
                'declaration', 'definition', 'readonly', 'static',
                'strong', 'emph', 'heading', 'math',
              ],
              formats: ['relative'],
            },
            completion: {
              dynamicRegistration: false,
              contextSupport: true,
              completionItem: {
                snippetSupport: true,
                commitCharactersSupport: true,
                documentationFormat: ['markdown', 'plaintext'],
                deprecatedSupport: true,
                preselectSupport: true,
                labelDetailsSupport: true,
                insertReplaceSupport: true,
                resolveSupport: {
                  properties: ['documentation', 'detail', 'additionalTextEdits'],
                },
                insertTextModeSupport: { valueSet: [1, 2] },
              },
              completionItemKind: {
                valueSet: Array.from({ length: 25 }, (_, i) => i + 1),
              },
            },
          },
        };
        postToWorker({ ...msg, params });
        return;
      }

      if (msg.method === 'initialized' && msg.id === undefined) {
        // Handshake complete: release everything held behind it, in order.
        seenInitialized = true;
        postToWorker(msg);
        while (outboundQueue.length > 0) {
          worker.postMessage(outboundQueue.shift());
        }
        return;
      }

      if (msg.method === 'completionItem/resolve' && msg.params?.data?.__synthetic) {
        const resolved = resolveHandler ? resolveHandler(msg.params) : msg.params;
        Promise.resolve().then(() => {
          emitToLspClient({ jsonrpc: '2.0', id: msg.id, result: resolved });
        });
        return;
      }

      const uri = msg.params?.textDocument?.uri;
      if (uri && slices.has(uri)) {
        const sliceMeta = slices.get(uri);
        const realUri = sliceMeta.realUri;
        const fullText = sliceMeta.getRawSource();
        const sliceText = sliceMeta.getSliceText();
        const blockStart = sliceMeta.getBlockStart();

        if (msg.method === 'textDocument/didOpen' || msg.method === 'textDocument/didChange') {
          syncDocumentNow(realUri, fullText);
          return;
        }
        if (msg.method === 'textDocument/didClose') {
          return;
        }

        syncDocumentNow(realUri, fullText);
        const nextParams = {
          ...msg.params,
          textDocument: { uri: realUri },
        };
        let globalOffset = blockStart;
        if (nextParams.position) {
          const localOff = positionToOffset(sliceText, nextParams.position);
          globalOffset = Math.max(0, Math.min(fullText.length, blockStart + localOff));
          nextParams.position = offsetToPosition(fullText, globalOffset);
        }

        if (msg.id !== undefined) {
          pendingSliceReqs.set(msg.id, {
            method: msg.method,
            sliceUri: uri,
            realUri,
            blockStart,
            sliceText,
            fullText,
            globalOffset,
            fileName: sliceMeta.fileName,
          });
        }
        postToWorker({ ...msg, params: nextParams });
        return;
      }

      if (msg.method === 'textDocument/didOpen' && uri) {
        // syncDocumentNow owns open/change decisions: first send per URI is
        // always didOpen, so the server can never see a bare didChange.
        const incomingText = msg.params.textDocument?.text ?? '';
        clientDocs.set(uri, incomingText);
        syncDocumentNow(uri, incomingText);
        return;
      }

      if (msg.method === 'textDocument/didChange' && uri) {
        const base = clientDocs.has(uri) ? clientDocs.get(uri) : (docState.get(uri)?.text || '');
        const updatedText = applyIncrementalChanges(base, msg.params.contentChanges);
        clientDocs.set(uri, updatedText);
        syncDocumentNow(uri, updatedText);
        return;
      }

      if (msg.method === 'textDocument/didClose' && uri) {
        clientDocs.delete(uri);
        return;
      }

      if (msg.method === 'textDocument/completion' && uri && msg.id !== undefined) {
        const fullText = docState.get(uri)?.text || '';
        const globalOffset = msg.params?.position
          ? positionToOffset(fullText, msg.params.position)
          : 0;
        const fileName = decodeURI(uri.replace(/^file:\/\/\//, '')) || TypstVFS.activeFile;
        pendingRealCompletionReqs.set(msg.id, { fullText, globalOffset, fileName });
      }

      postToWorker(msg);
    },

    subscribe(handler) {
      subscribers.add(handler);
    },

    unsubscribe(handler) {
      subscribers.delete(handler);
    },
  };

  const client = new LSPClient({
    rootUri: 'file:///',
    initializationOptions: TINYMIST_CONFIG,
    // The library default (3 s) is shorter than a cold worker boot, and
    // `initialize` is queued until the worker is up: it timed out and left
    // the client unusable for the session. Boot itself resolves on this
    // `initialize` response, so allow it the full worker-ready budget.
    timeout: Math.max(reqTimeoutMs, readyTimeoutMs),
    extensions: languageServerExtensions(),
    sanitizeHTML(html) {
      return String(html || '')
        .replace(/\b(?:xlink:)?(href|src)\s*=\s*(["'])\s*file:[^"']*\2/gi, '$1=$2#$2')
        .replace(/\b(?:xlink:)?(href|src)\s*=\s*file:[^\s>]+/gi, '$1="#"');
    },
  });
  client.connect(transport);

  async function requestInternal(method, params, timeoutMs = reqTimeoutMs) {
    await bootPromise;
    if (!alive) throw new Error('Tinymist worker is unavailable.');
    const id = '__wy_' + ++internalSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        internalPending.delete(id);
        reject(new Error(`Tinymist request ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      internalPending.set(id, { resolve, reject, timer });
      postToWorker({ jsonrpc: '2.0', id, method, params });
    });
  }

  async function syncAllWorkspaceFiles() {
    await bootPromise;
    const names = Object.keys(TypstVFS.files);
    for (let i = 0; i < names.length; i++) {
      const f = TypstVFS.files[names[i]];
      if (f && f.kind === 'text' && typeof f.content === 'string') {
        syncDocumentNow(fileUriFor(f.name), f.content);
      }
    }
  }

  function registerSlice(sliceOpts) {
    const fileName = sliceOpts.fileName || TypstVFS.activeFile;
    const realUri = fileUriFor(fileName);
    const sliceUri = realUri + '?__slice=' + (++sliceCounter);
    slices.set(sliceUri, {
      realUri,
      fileName,
      getBlockStart: sliceOpts.getBlockStart,
      getRawSource: sliceOpts.getRawSource,
      getSliceText: sliceOpts.getSliceText,
    });
    return sliceUri;
  }

  function unregisterSlice(sliceUri) {
    slices.delete(sliceUri);
  }

  singleton = {
    client,
    ready: bootPromise,
    isReady: () => Boolean(alive && initialized),
    getCapabilities: () => serverCapabilities,
    getServerInfo: () => serverInfo,
    getSemanticLegend: () => serverCapabilities?.semanticTokensProvider?.legend || null,
    getVersionSkew: () => {
      const reportedVer = serverInfo?.version || workerVersion;
      if (!compilerVersion || !reportedVer) return null;
      const tinymistMinor = String(reportedVer).split('.').slice(0, 2).join('.');
      const typstMinor = String(compilerVersion).split('.').slice(0, 2).join('.');
      return tinymistMinor !== typstMinor
        ? { tinymist: reportedVer, typst: compilerVersion }
        : null;
    },
    getWorkerVersion: () => workerVersion,
    getVersion: (uri) => docState.get(uri)?.version || 0,
    getLastError: () => lastError,
    syncDocument: async (uri, text) => {
      await bootPromise;
      return syncDocumentNow(uri, text);
    },
    syncAllWorkspaceFiles,
    requestInternal,
    registerSlice,
    unregisterSlice,
    setCompletionEnricher: (fn) => { completionEnricher = fn; },
    setResolveHandler: (fn) => { resolveHandler = fn; },
    setNotificationHandlers: (nextOpts = {}) => {
      if (nextOpts.onDiagnostics) diagHandler = nextOpts.onDiagnostics;
      if (nextOpts.onError) errHandler = nextOpts.onError;
    },
  };

  bootPromise.then(() => {
    syncAllWorkspaceFiles().catch((err) => {
      console.warn('Initial workspace sync failed:', err);
    });
    if (opts.onReady) opts.onReady();
  }).catch((err) => {
    showToast('Tinymist LSP unavailable: ' + (err?.message || err));
  });

  return singleton;
}

export function getTinymistLsp() {
  return singleton;
}

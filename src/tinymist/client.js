import { EditorConfig } from '../config.js';

export function fileUriFor(path) {
  const clean = String(path || EditorConfig.files.defaultMain)
    .trim()
    .replace(/^(\.\/|\/)+/, '');
  return 'file:///' + encodeURI(clean);
}

export function offsetToPosition(src, offset) {
  let line = 0;
  let character = 0;
  const end = Math.max(0, Math.min(offset, src.length));
  for (let i = 0; i < end; i++) {
    if (src[i] === '\n') {
      line++;
      character = 0;
    } else {
      character++;
    }
  }
  return { line, character };
}

export function positionToOffset(src, pos) {
  const lines = String(src || '').split('\n');
  const line = Math.max(0, Math.min(pos?.line ?? 0, lines.length - 1));
  const ch = Math.max(0, Math.min(pos?.character ?? 0, lines[line].length));
  let off = 0;
  for (let i = 0; i < line; i++) {
    off += lines[i].length + 1;
  }
  return off + ch;
}

export function createTinymistClient(worker, options = {}) {
  let seq = 0;
  const pending = new Map();
  const notifHandlers = new Map();
  const docVersions = new Map();
  const docTexts = new Map();

  let readyResolve;
  let readyReject;
  let settled = false;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });

  const readyTimeoutMs = options.readyTimeoutMs || EditorConfig.timing.lspReadyTimeoutMs;
  const reqTimeoutMs = options.requestTimeoutMs || EditorConfig.timing.lspRequestTimeoutMs;
  const tinymistConfig = options.config || {
    colorTheme: 'light',
    triggerSuggest: true,
    triggerParameterHints: true,
    triggerSuggestAndParameterHints: true,
    supportHtmlInMarkdown: true,
    lint: { enabled: true },
  };

  let workerVersion = null;
  let serverCapabilities = null;
  let serverInfo = null;
  let alive = true;

  function failReady(err) {
    if (settled) return;
    settled = true;
    alive = false;
    clearTimeout(readyTimer);
    readyReject(err);
  }

  const readyTimer = setTimeout(() => {
    const err = new Error(`Tinymist worker ready timeout after ${readyTimeoutMs}ms`);
    console.error(err);
    failReady(err);
  }, readyTimeoutMs);

  function emitNotification(method, params) {
    const handlers = notifHandlers.get(method) || [];
    for (const fn of handlers) {
      try {
        fn(params);
      } catch (err) {
        console.error(`Tinymist notification handler error (${method}):`, err);
      }
    }
  }

  function handleServerRequest(method, params, respond) {
    if (method === 'workspace/configuration') {
      const items = params?.items || [];
      respond(
        items.map((item) => {
          if (item?.section && Object.prototype.hasOwnProperty.call(tinymistConfig, item.section)) {
            return tinymistConfig[item.section];
          }
          return tinymistConfig;
        }),
      );
      return;
    }
    if (method === 'window/showMessageRequest') {
      if (params?.message) {
        console.warn('Tinymist server message:', params.message);
        emitNotification('tmClientError', { message: params.message });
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

  worker.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.method === 'serverWorkerReady') {
      workerVersion = msg.version || null;
      if (!settled) {
        settled = true;
        clearTimeout(readyTimer);
        readyResolve(workerVersion);
      }
      return;
    }

    if (msg.method === 'serverWorkerError') {
      const err = new Error(msg.error || 'Tinymist worker failed to load');
      console.error(err);
      failReady(err);
      emitNotification('tmClientError', { message: err.message });
      return;
    }

    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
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

    if (msg.method) {
      if (msg.id !== undefined) {
        const respond = (result) => {
          worker.postMessage({ jsonrpc: '2.0', id: msg.id, result });
        };
        handleServerRequest(msg.method, paramsSafe(msg), respond);
        function paramsSafe(m) { return m.params; }
      } else {
        emitNotification(msg.method, msg.params);
      }
    }
  });

  worker.addEventListener('error', (ev) => {
    const err = new Error(ev?.message || 'Tinymist worker crashed');
    console.error('Tinymist worker error event:', ev);
    failReady(err);
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(err);
    }
    emitNotification('tmClientError', { message: err.message });
  });

  worker.addEventListener('messageerror', (ev) => {
    console.error('Tinymist worker message serialization error:', ev);
  });

  function onNotification(method, fn) {
    if (!notifHandlers.has(method)) notifHandlers.set(method, []);
    notifHandlers.get(method).push(fn);
  }

  async function request(method, params, timeoutMs = reqTimeoutMs) {
    await ready;
    if (!alive) {
      throw new Error('Tinymist worker is unavailable.');
    }
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Tinymist request ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ jsonrpc: '2.0', id, method, params });
    });
  }

  async function notify(method, params) {
    await ready;
    if (!alive) return;
    worker.postMessage({ jsonrpc: '2.0', method, params });
  }

  async function initialize() {
    await ready;
    const initRes = await request('initialize', {
      processId: null,
      rootUri: 'file:///',
      capabilities: {
        textDocument: {
          synchronization: {
            didSave: true,
            willSave: false,
          },
          completion: {
            completionItem: {
              snippetSupport: true,
              documentationFormat: ['markdown', 'plaintext'],
              resolveSupport: {
                properties: ['detail', 'documentation', 'additionalTextEdits'],
              },
            },
          },
          hover: {
            contentFormat: ['markdown', 'plaintext'],
          },
          signatureHelp: {
            signatureInformation: {
              documentationFormat: ['markdown', 'plaintext'],
              parameterInformation: { labelOffsetSupport: true },
            },
          },
          definition: {
            linkSupport: false,
          },
          colorProvider: {},
          documentSymbol: {
            hierarchicalDocumentSymbolSupport: true,
          },
          publishDiagnostics: {
            relatedInformation: true,
            versionSupport: true,
          },
        },
        workspace: {
          configuration: true,
        },
      },
      initializationOptions: tinymistConfig,
    });

    serverCapabilities = initRes?.capabilities || {};
    serverInfo = initRes?.serverInfo || null;
    await notify('initialized', {});
    return {
      capabilities: serverCapabilities,
      serverInfo,
      workerVersion,
    };
  }

  async function syncDocument(uri, text) {
    if (docTexts.get(uri) === text) {
      return docVersions.get(uri) || 1;
    }
    if (!docVersions.has(uri)) {
      const version = 1;
      docVersions.set(uri, version);
      docTexts.set(uri, text);
      await notify('textDocument/didOpen', {
        textDocument: { uri, languageId: 'typst', version, text },
      });
      return version;
    }
    const nextVersion = docVersions.get(uri) + 1;
    docVersions.set(uri, nextVersion);
    docTexts.set(uri, text);
    await notify('textDocument/didChange', {
      textDocument: { uri, version: nextVersion },
      contentChanges: [{ text }],
    });
    return nextVersion;
  }

  async function closeDocument(uri) {
    if (!docVersions.has(uri)) return;
    docVersions.delete(uri);
    docTexts.delete(uri);
    await notify('textDocument/didClose', {
      textDocument: { uri },
    });
  }

  return {
    ready,
    request,
    notify,
    onNotification,
    initialize,
    syncDocument,
    closeDocument,
    getVersion: (uri) => docVersions.get(uri) || 0,
    getCapabilities: () => serverCapabilities || {},
    getServerInfo: () => serverInfo,
    getWorkerVersion: () => workerVersion,
    isAlive: () => alive,
  };
}

import { initSync, TinymistLanguageServer } from './tinymist.js';
import wasmUrl from './tinymist_bg.wasm?url';

if ('stackTraceLimit' in Error) {
  Error.stackTraceLimit = 64;
}

let bridge = null;
const events = [];

function drainEvents() {
  if (!bridge) return;
  while (events.length > 0) {
    for (const event of events.splice(0)) {
      bridge.on_event(event);
    }
  }
}

function h(res) {
  drainEvents();
  if (res && typeof res.then === 'function') {
    return res.then((resolved) => {
      drainEvents();
      return resolved;
    });
  }
  return res;
}

function isRpcErrorShape(val) {
  return (
    val !== null &&
    typeof val === 'object' &&
    typeof val.code === 'number' &&
    typeof val.message === 'string' &&
    !('capabilities' in val) &&
    !('items' in val) &&
    !('signatures' in val)
  );
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== 'object') return;
  if (!bridge) {
    if (msg.id !== undefined) {
      self.postMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: 'Tinymist server bridge is not initialized.' },
      });
    }
    return;
  }

  // Response from client to a server-initiated request (e.g. workspace/configuration)
  if (!msg.method && msg.id !== undefined) {
    try {
      h(
        bridge.on_response({
          id: msg.id,
          result: msg.result,
          error: msg.error,
        }),
      );
    } catch (err) {
      console.error('Tinymist worker on_response error:', err);
      self.postMessage({
        jsonrpc: '2.0',
        method: 'tmLog',
        params: { data: '[on_response error] ' + (err?.message || String(err)) + '\n' },
      });
    }
    return;
  }

  // Request from client -> S
  if (msg.method && msg.id !== undefined) {
    try {
      const raw = await h(bridge.on_request(msg.method, msg.params ?? null));
      if (raw && typeof raw === 'object' && 'error' in raw && raw.error) {
        self.postMessage({ jsonrpc: '2.0', id: msg.id, error: raw.error });
      } else if (isRpcErrorShape(raw)) {
        self.postMessage({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: raw.code, message: raw.message },
        });
      } else {
        self.postMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: raw === undefined ? null : raw,
        });
      }
    } catch (err) {
      console.error('Tinymist worker request error:', msg.method, err);
      self.postMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: err?.message || String(err) },
      });
    }
    return;
  }

  // Notification from client -> S
  if (msg.method && msg.id === undefined) {
    try {
      h(bridge.on_notification(msg.method, msg.params ?? null));
    } catch (err) {
      console.error('Tinymist worker notification error:', msg.method, err);
      self.postMessage({
        jsonrpc: '2.0',
        method: 'tmLog',
        params: { data: `[${msg.method} error] ${err?.message || String(err)}\n` },
      });
    }
  }
};

(async function startServer() {
  try {
    const resp = await fetch(wasmUrl);
    if (!resp.ok) {
      throw new Error(`Failed to fetch Tinymist WASM (${resp.status} ${resp.statusText}) from ${wasmUrl}`);
    }
    const wasmBytes = await resp.arrayBuffer();
    // initSync returns the wasm exports; observably using the result keeps
    // bundlers from tree-shaking the call away (exports stay undefined otherwise).
    const wasmExports = initSync({ module: wasmBytes });
    if (!wasmExports || typeof wasmExports.tinymistlanguageserver_new !== 'function') {
      throw new Error('Tinymist WASM exports failed to initialize (tinymistlanguageserver_new missing).');
    }

    const version = TinymistLanguageServer.version();
    console.log(`tinymist-web ${version} wasm is loaded...`);

    bridge = new TinymistLanguageServer({
      sendEvent: (event) => {
        events.push(event);
      },
      sendRequest: ({ id, method, params }) => {
        self.postMessage({ jsonrpc: '2.0', id, method, params });
      },
      sendNotification: ({ method, params }) => {
        self.postMessage({ jsonrpc: '2.0', method, params });
      },
      // Package spec resolver: ({ name, namespace, version }) => string path | undefined.
      // The browser worker has no package cache, so every spec is unresolvable;
      // returning undefined surfaces PackageError::NotFound instead of trapping
      // on a non-string value inside JsRegistry::resolve.
      resolveFn: () => undefined,
    });

    self.postMessage({ method: 'serverWorkerReady', version });
  } catch (err) {
    console.error('Failed to start Tinymist WASM worker:', err);
    self.postMessage({
      method: 'serverWorkerError',
      error: err?.stack || err?.message || String(err),
    });
  }
})();

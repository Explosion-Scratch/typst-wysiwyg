import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalAPIError, LocalWorkspaceAPI } from '../src/local-api.js';

function response(body, init = {}) {
  return new Response(body, init);
}

test('local API detection ignores static-host HTML fallbacks', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response('<html>Vite</html>', { headers: { 'Content-Type': 'text/html' } });
  try {
    const api = new LocalWorkspaceAPI('client');
    assert.equal(await api.connect(), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('local API writes include client identity, ETags, and keepalive', async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return response(JSON.stringify({ revision: 4, file: { path: 'main.typ', hash: 'new' } }), {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const api = new LocalWorkspaceAPI('client-1');
    const result = await api.writeFile('main.typ', 'hello', { etag: '"old"', keepalive: true });
    assert.equal(result.revision, 4);
    assert.equal(captured.url, '/api/file?path=main.typ');
    assert.equal(captured.options.method, 'PUT');
    assert.equal(captured.options.keepalive, true);
    assert.equal(captured.options.headers['If-Match'], '"old"');
    assert.equal(captured.options.headers['X-Client-ID'], 'client-1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('local API exposes structured conflict errors', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response(JSON.stringify({ error: { code: 'conflict', message: 'changed' } }), {
    status: 409,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const api = new LocalWorkspaceAPI('client');
    await assert.rejects(() => api.writeFile('main.typ', 'mine', { etag: '"old"' }), (err) => {
      assert.ok(err instanceof LocalAPIError);
      assert.equal(err.status, 409);
      assert.equal(err.code, 'conflict');
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('local API EventSource forwards workspace events and disconnects', () => {
  const originalEventSource = globalThis.EventSource;
  let instance;
  globalThis.EventSource = class {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.listeners = new Map();
      this.closed = false;
      instance = this;
    }
    addEventListener(name, handler) { this.listeners.set(name, handler); }
    close() { this.closed = true; }
  };
  try {
    const api = new LocalWorkspaceAPI('client');
    let payload;
    api.connectEvents({ onWorkspace(event) { payload = event; } });
    assert.equal(instance.url, '/api/events');
    assert.equal(instance.options.withCredentials, true);
    instance.listeners.get('workspace')({ data: JSON.stringify({ revision: 2, changes: [] }) });
    assert.equal(payload.revision, 2);
    api.disconnectEvents();
    assert.equal(instance.closed, true);
  } finally {
    globalThis.EventSource = originalEventSource;
  }
});

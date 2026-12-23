export class LocalAPIError extends Error {
  constructor(message, status = 0, code = '', meta = null) {
    super(message);
    this.name = 'LocalAPIError';
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

export function createClientId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  var bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, function(byte) { return byte.toString(16).padStart(2, '0'); }).join('');
}

export class LocalWorkspaceAPI {
  constructor(clientId) {
    this.clientId = clientId || createClientId();
    this.eventSource = null;
  }

  async connect() {
    var response;
    try {
      response = await fetch('/api/workspace', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
    } catch (_) {
      return null;
    }
    if (response.status === 404) return null;
    var contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    var snapshot = await this.readJSON(response);
    if (!snapshot || !Array.isArray(snapshot.files)) {
      throw new LocalAPIError('The local workspace returned an invalid response.', response.status);
    }
    return snapshot;
  }

  async workspace() {
    return this.requestJSON('/api/workspace');
  }

  async readFile(path) {
    var response = await this.request('/api/file?path=' + encodeURIComponent(path));
    // A typed array: the compiler reads `.length`, which a bare buffer lacks.
    var data = new Uint8Array(await response.arrayBuffer());
    return {
      data,
      meta: {
        path: path,
        hash: response.headers.get('x-file-hash') || '',
        mime: response.headers.get('content-type') || 'application/octet-stream',
        size: data.byteLength,
      },
    };
  }

  async writeFile(path, data, options) {
    options = options || {};
    var headers = { 'X-Client-ID': this.clientId };
    if (options.etag) headers['If-Match'] = options.etag;
    if (options.create) headers['If-None-Match'] = '*';
    if (data instanceof Blob && data.type) headers['Content-Type'] = data.type;
    return this.requestJSON('/api/file?path=' + encodeURIComponent(path), {
      method: 'PUT',
      headers,
      body: data,
      keepalive: Boolean(options.keepalive),
    });
  }

  async createDirectory(path) {
    return this.requestJSON('/api/directory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  }

  async revealFile(path) {
    return this.requestJSON('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  }

  async renameFile(from, to) {
    return this.requestJSON('/api/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to }),
    });
  }

  async deleteFile(path, etag) {
    var headers = {};
    if (etag) headers['If-Match'] = etag;
    return this.requestJSON('/api/file?path=' + encodeURIComponent(path), {
      method: 'DELETE',
      headers,
    });
  }

  connectEvents(handlers) {
    handlers = handlers || {};
    this.disconnectEvents();
    this.eventSource = new EventSource('/api/events', { withCredentials: true });
    this.eventSource.addEventListener('open', function() {
      if (handlers.onOpen) handlers.onOpen();
    });
    this.eventSource.addEventListener('workspace', function(event) {
      try {
        var payload = JSON.parse(event.data);
        if (handlers.onWorkspace) handlers.onWorkspace(payload);
      } catch (err) {
        console.warn('Could not parse workspace event:', err);
      }
    });
    this.eventSource.addEventListener('error', function() {
      if (handlers.onError) handlers.onError();
    });
    return this.eventSource;
  }

  disconnectEvents() {
    if (this.eventSource) this.eventSource.close();
    this.eventSource = null;
  }

  async requestJSON(path, options) {
    var response = await this.request(path, options);
    return this.readJSON(response);
  }

  async request(path, options) {
    options = options || {};
    var headers = Object.assign({ Accept: 'application/json' }, options.headers || {});
    var response;
    try {
      response = await fetch(path, Object.assign({ credentials: 'same-origin' }, options, { headers }));
    } catch (err) {
      throw new LocalAPIError('The local Typst server is unavailable. Is the binary still running?', 0, 'offline', err);
    }
    if (!response.ok) {
      var body = null;
      try { body = await response.json(); } catch (_) {}
      var detail = body && body.error ? body.error : {};
      throw new LocalAPIError(detail.message || ('Local API request failed (' + response.status + ').'), response.status, detail.code || '', body);
    }
    return response;
  }

  async readJSON(response) {
    try {
      return await response.json();
    } catch (err) {
      throw new LocalAPIError('The local Typst server returned invalid JSON.', response.status, 'invalid_response', err);
    }
  }
}

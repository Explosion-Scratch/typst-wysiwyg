import { FetchPackageRegistry, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import { TypstVFS } from './vfs.js';
import { packageKey, scanPackageSpecs } from './package-specs.js';

class PackageAccessModel {
  constructor() {
    this.mTimes = new Map();
    this.mData = new Map();
  }

  insertFile(path, data, mtime) {
    this.mTimes.set(path, mtime);
    this.mData.set(path, data);
  }

  removeFile(path) {
    this.mTimes.delete(path);
    this.mData.delete(path);
  }

  getMTime(path) {
    return path.startsWith('/@memory/') ? this.mTimes.get(path) : undefined;
  }

  isFile() {
    return true;
  }

  getRealPath(path) {
    return path;
  }

  readAll(path) {
    return path.startsWith('/@memory/') ? this.mData.get(path) : undefined;
  }
}

class CachedPackageRegistry extends FetchPackageRegistry {
  constructor(accessModel, packageBytes) {
    super(accessModel);
    this.packageBytes = packageBytes;
  }

  pullPackageData(spec) {
    var key = packageKey(spec);
    var cached = this.packageBytes.get(key);
    if (cached) return cached;

    if (TypstVFS.inBrowser) {
      try {
        var fetched = super.pullPackageData(spec);
        if (fetched) this.packageBytes.set(key, fetched);
        return fetched;
      } catch (err) {
        console.warn('Package fetch failed for @' + key + ':', err);
        return undefined;
      }
    }
    if (spec && spec.namespace === 'preview' && TypstVFS.localMode && typeof XMLHttpRequest !== 'undefined') {
      try {
        var req = new XMLHttpRequest();
        req.overrideMimeType('text/plain; charset=x-user-defined');
        req.open(
          'GET',
          '/api/packages/preview/' + encodeURIComponent(spec.name) + '/' + encodeURIComponent(spec.version),
          false,
        );
        req.send(null);
        if (req.status === 200 && typeof req.response === 'string') {
          var bytes = Uint8Array.from(req.response, function(ch) { return ch.charCodeAt(0); });
          this.packageBytes.set(key, bytes);
          return bytes;
        }
      } catch (err) {
        console.warn('Sync package fetch failed for @' + key + ':', err);
      }
    }
    return undefined;
  }
}

var TypstPackageCache = {
  api: null,
  packageBytes: new Map(),
  loading: new Map(),
  accessModel: null,
  registry: null,
  onReady: null,

  configure: function(api) {
    this.api = api;
  },

  scanSources: function() {
    return scanPackageSpecs(TypstVFS.files);
  },

  _prefetchOneStatus: function(spec) {
    var key = packageKey(spec);
    if (this.packageBytes.has(key)) return Promise.resolve('cached');
    if (this.loading.has(key)) return this.loading.get(key);
    if (!this.api) return Promise.resolve('failed');
    var self = this;
    var controller = new AbortController();
    var timer = setTimeout(function() { controller.abort(); }, 20000);
    var task = this.api.request('/api/packages/preview/' + encodeURIComponent(spec.name) + '/' + encodeURIComponent(spec.version), {
      signal: controller.signal,
    }).then(async function(response) {
      var bytes = new Uint8Array(await response.arrayBuffer());
      self.packageBytes.set(key, bytes);
      return 'fetched';
    }).catch(function(err) {
      console.warn('Typst package cache miss for @' + key + ':', err.message || err);
      return 'failed';
    }).finally(function() {
      clearTimeout(timer);
      self.loading.delete(key);
    });
    this.loading.set(key, task);
    return task;
  },

  prefetchOne: async function(spec) {
    var status = await this._prefetchOneStatus(spec);
    return status === 'cached' || status === 'fetched';
  },

  prefetch: async function() {
    var specs = this.scanSources();
    var newlyLoaded = false;
    await Promise.all(specs.map(async function(spec) {
      if ((await this._prefetchOneStatus(spec)) === 'fetched') newlyLoaded = true;
    }, this));
    if (newlyLoaded && this.onReady) this.onReady();
    return newlyLoaded;
  },

  refresh: function() {
    return this.prefetch();
  },

  providers: function() {
    if (!this.accessModel) {
      this.accessModel = new PackageAccessModel();
      this.registry = new CachedPackageRegistry(this.accessModel, this.packageBytes);
    }
    return [
      TypstSnippet.withAccessModel(this.accessModel),
      TypstSnippet.withPackageRegistry(this.registry),
    ];
  },
};

export { TypstPackageCache };

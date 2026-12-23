import { EditorConfig } from './config.js';
import { TypstVFS } from './vfs.js';

/*************************************************************************
 * 4. REAL TYPST UNIVERSE PACKAGE REGISTRY (packages.typst.org)
 *************************************************************************/
var TypstUniverseRegistry = {
  packages: [],
  latestByName: {},
  loaded: false,
  loading: false,

  fetchRegistry: async function(onDone) {
    if (this.loading) return;
    this.loading = true;
    var statusEl = document.getElementById('pkgRegistryStatus');
    if (statusEl && !this.loaded) statusEl.textContent = 'Loading packages…';

    try {
      var registryUrl = TypstVFS.localMode && !TypstVFS.inBrowser ? '/api/universe' : EditorConfig.cdn.universeIndexUrl;
      var resp = await fetch(registryUrl, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var data = await resp.json();
      var map = {};
      for (var i = 0; i < data.length; i++) {
        var pkg = data[i];
        if (pkg && pkg.name && pkg.version) {
          map[pkg.name] = {
            name: pkg.name,
            version: pkg.version,
            spec: '@preview/' + pkg.name + ':' + pkg.version,
            description: pkg.description || 'Typst Universe package',
            authors: pkg.authors || []
          };
        }
      }
      this.latestByName = map;
      this.packages = Object.keys(map).map(function(k) { return map[k]; });
      this.loaded = true;
      this.loadedAt = Date.now();
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = this.packages.length + ' packages';
        statusEl.dataset.total = String(this.packages.length);
      }
      if (onDone) onDone();
    } catch (err) {
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = this.loaded ? statusEl.textContent : 'Could not load packages. Check your connection.';
      }
      if (onDone) onDone();
    }
  },

  // Searches every package: name matches rank above description matches.
  // An empty query returns the full list.
  search: function(query) {
    var q = String(query || '').trim().toLowerCase().replace(/^@preview\//, '');
    if (!q) return this.packages.slice().sort(function(a, b) { return a.name.localeCompare(b.name); });
    var ranked = [];
    for (var i = 0; i < this.packages.length; i++) {
      var p = this.packages[i];
      var name = p.name.toLowerCase();
      var rank = name === q ? 0 : name.indexOf(q) === 0 ? 1 : name.indexOf(q) !== -1 ? 2
        : p.description.toLowerCase().indexOf(q) !== -1 ? 3 : -1;
      if (rank >= 0) ranked.push({ rank: rank, pkg: p });
    }
    ranked.sort(function(a, b) { return a.rank - b.rank || a.pkg.name.localeCompare(b.pkg.name); });
    return ranked.map(function(r) { return r.pkg; });
  },

  isStale: function() {
    return !this.loadedAt || Date.now() - this.loadedAt > 60 * 60 * 1000;
  }
};

export { TypstUniverseRegistry };

// *************************************************************************/
// Extracted from new.html lines 2670-2735.

import { EditorConfig } from './config.js';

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
    if (statusEl) statusEl.textContent = 'Syncing packages.typst.org/preview/index.json…';

    try {
      var resp = await fetch(EditorConfig.cdn.universeIndexUrl);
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
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = this.packages.length + ' packages live from packages.typst.org';
      }
      if (onDone) onDone();
    } catch (err) {
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = 'Universe registry offline (' + (err.message || 'CORS/network') + ')';
      }
      if (onDone) onDone();
    }
  },

  search: function(query) {
    var q = String(query || '').trim().toLowerCase().replace(/^@preview\//, '');
    if (!q) return this.packages.slice(0, 30);
    var matches = [];
    for (var i = 0; i < this.packages.length; i++) {
      var p = this.packages[i];
      if (
        p.name.toLowerCase().indexOf(q) !== -1 ||
        p.description.toLowerCase().indexOf(q) !== -1
      ) {
        matches.push(p);
        if (matches.length >= 30) break;
      }
    }
    return matches;
  }
};

export { TypstUniverseRegistry };

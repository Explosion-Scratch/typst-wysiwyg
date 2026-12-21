// Applies the saved theme before first paint. A plain file, not an inline
// script, because the server's CSP blocks inline scripts. The choice lives in a
// cookie: the CLI picks a new port each run, and unlike localStorage, cookies
// are shared across ports. src/theme.js writes it.
(function () {
  var m = /(?:^|;\s*)typst_wysiwyg_theme=(light|dark)\b/.exec(document.cookie);
  if (!m) return;
  document.documentElement.setAttribute('data-theme', m[1]);
  document.querySelector('meta[name="color-scheme"]').content = m[1];
})();

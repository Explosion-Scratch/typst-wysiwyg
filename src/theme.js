// Theme (System / Light / Dark) and the dark rendering of document colours.
//
// Everything is expressed with CSS light-dark(), so changing the theme only
// flips `color-scheme` on the root: nothing is re-rendered or recompiled.
// Exports use the compiler's untouched output and always keep real colours.

var COOKIE = 'typst_wysiwyg_theme';

// Pages opened from disk have no cookies.
var fromDisk = typeof location !== 'undefined' && location.protocol === 'file:';

function savedTheme() {
  if (fromDisk) return localStorage.getItem(COOKIE) || 'system';
  var m = new RegExp('(?:^|;\\s*)' + COOKIE + '=(light|dark)\\b').exec(document.cookie);
  return m ? m[1] : 'system';
}

function applyTheme(theme) {
  var root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'system' ? 'light dark' : theme;
  ['system', 'light', 'dark'].forEach(function(t) {
    var item = document.querySelector('.menubar [data-action="theme-' + t + '"]');
    if (!item) return;
    item.classList.toggle('active', t === theme);
    item.setAttribute('aria-checked', String(t === theme));
  });
}

export function setTheme(theme) {
  // Choosing System forgets the override.
  if (fromDisk) localStorage.setItem(COOKIE, theme);
  else document.cookie = COOKIE + '=' + (theme === 'system' ? '; max-age=0' : theme + '; max-age=31536000') + '; path=/; samesite=strict';
  applyTheme(theme);
}

export function initTheme() {
  applyTheme(savedTheme());
  // Pick up a change made in another editor window.
  document.addEventListener('visibilitychange', function() {
    if (!document.hidden) applyTheme(savedTheme());
  });
}

// ---------------------------------------------------------------------------
// Document colours. Lightness is flipped in OKLCH and hue kept, so black ink
// becomes near-white, the white page becomes --bg-page, pale fills become deep
// ones, and contrast between any two colours survives.

function toLinear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toByte(c) {
  c = Math.max(0, Math.min(1, c));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
}

function rgbToOklab(r, g, b) {
  r = toLinear(r); g = toLinear(g); b = toLinear(b);
  var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear(L, a, b) {
  var l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  var m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  var s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function darkRgb(r, g, b) {
  var lab = rgbToOklab(r, g, b);
  // The exponent keeps mid-tones (red, blue text) bright enough to read.
  var L = 0.93 - 0.712 * Math.pow(Math.max(0, Math.min(1, lab[0])), 1.8);
  // Reduce chroma until the colour fits in sRGB.
  var rgb;
  for (var k = 1; k >= 0; k -= 0.05) {
    rgb = oklabToLinear(L, lab[1] * k, lab[2] * k);
    if (Math.min(rgb[0], rgb[1], rgb[2]) >= -0.001 && Math.max(rgb[0], rgb[1], rgb[2]) <= 1.001) break;
  }
  return rgb.map(toByte);
}

function parseColor(css) {
  if (css.charAt(0) === '#') {
    var h = css.slice(1);
    if (h.length < 5) h = h.replace(/./g, '$&$&');
    if (h.length !== 6 && h.length !== 8) return null;
    var n = [0, 2, 4, 6].map(function(i) { return parseInt(h.slice(i, i + 2), 16); });
    return [n[0], n[1], n[2], h.length === 8 ? +(n[3] / 255).toFixed(3) : 1];
  }
  var p = (css.match(/[\d.]+/g) || []).map(Number);
  return p.length < 3 ? null : [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
}

var themedCache = new Map();

function themed(css) {
  var hit = themedCache.get(css);
  if (hit !== undefined) return hit;
  var c = parseColor(css);
  var out = css;
  if (c) {
    var d = darkRgb(c[0], c[1], c[2]);
    out = 'light-dark(' + css + ', ' + (c[3] < 1 ? 'rgba(' + d.join(', ') + ', ' + c[3] + ')' : 'rgb(' + d.join(', ') + ')') + ')';
  }
  if (themedCache.size > 5000) themedCache.clear();
  themedCache.set(css, out);
  return out;
}

// Make each literal colour in a CSS value or declaration list follow the theme.
export function themeCssColors(css) {
  return String(css).replace(/"[^"]*"|#[0-9a-f]{3,8}\b|rgba?\([^()]*\)/gi, function(m) {
    return m.charAt(0) === '"' ? m : themed(m);
  });
}

// Same for typst.ts SVG output, which puts colours in presentation attributes.
// Images keep their own colours; they get a white backing in dark mode so
// transparent figures drawn in black ink stay readable.
export function themeSvgColors(svg) {
  if (!svg) return svg;
  return svg
    .replace(/\b(fill|stroke|stop-color)="(#[0-9a-fA-F]{3,8})"/g, function(_m, attr, color) {
      return attr + '="' + themed(color) + '"';
    })
    .replace(/<image\b[^>]*>/g, function(tag) {
      var box = (tag.match(/\s(?:x|y|width|height|transform)="[^"]*"/g) || []).join('');
      return '<rect class="typst-image-backing"' + box + '/>' + tag;
    });
}

// Documents that set their own dark page are already dark: leave them alone.
export function isDarkColor(color) {
  return Boolean(color && color.type === 'color' && color.a > 0.5 && rgbToOklab(color.r, color.g, color.b)[0] < 0.5);
}

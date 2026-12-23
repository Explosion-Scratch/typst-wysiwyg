export const typstFontUrls = [
  // Typst's default text font (OFL). Without it, documents that use the
  // default or request it explicitly fall back to a font whose space glyph
  // has zero advance under regex show rules, dropping spaces.
  '/fonts/LibertinusSerif-Regular.otf',
  '/fonts/LibertinusSerif-Bold.otf',
  '/fonts/LibertinusSerif-Italic.otf',
  '/fonts/LibertinusSerif-BoldItalic.otf',
  '/fonts/LinLibertine_R.ttf',
  '/fonts/LinLibertine_RB.ttf',
  '/fonts/LinLibertine_RBI.ttf',
  '/fonts/LinLibertine_RI.ttf',
  '/fonts/NewCMMath-Book.otf',
  '/fonts/NewCMMath-Regular.otf',
  '/fonts/NewCM10-Regular.otf',
  '/fonts/NewCM10-Bold.otf',
  '/fonts/NewCM10-Italic.otf',
  '/fonts/NewCM10-BoldItalic.otf',
  '/fonts/DejaVuSansMono.ttf',
  '/fonts/DejaVuSansMono-Bold.ttf',
  '/fonts/DejaVuSansMono-Oblique.ttf',
  '/fonts/DejaVuSansMono-BoldOblique.ttf',
];

// Typst's built-in default families. They are not all bundled, so when the
// desktop server can find them on this machine they are loaded too; without
// them Typst falls back to a font whose space glyph is zero-width, which
// visibly glues words together (most obviously under regex show rules).
var TYPST_DEFAULT_FAMILIES = ['Libertinus Serif', 'New Computer Modern', 'New Computer Modern Math', 'DejaVu Sans Mono'];

// Every string in the sources that could be a font family. Templates take
// fonts under any argument name (`fonts: (body: "EB Garamond")`, `main-font:
// "…"`, a #let variable), so this does not look at the name; the server only
// returns families that are installed. Missing one matters: under `fallback:
// false`, text in an unknown font has no glyphs and the pages come out blank.
export function collectFontFamilies(sources) {
  var families = new Set(TYPST_DEFAULT_FAMILIES);
  var strRe = /"([^"\\\n]{2,60})"/g;
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    if (typeof src !== 'string' || src.indexOf('font') === -1) continue;
    var m;
    strRe.lastIndex = 0;
    while ((m = strRe.exec(src))) {
      var name = m[1].trim();
      if (/^[\p{L}\p{N}][\p{L}\p{N} ._&'+-]*$/u.test(name) && !/\.[a-z]{2,4}$/i.test(name)) families.add(name);
    }
  }
  return Array.from(families);
}

// Ask the desktop server for installed font files that provide the given
// families. Returns same-origin URLs usable by preloadRemoteFonts; an empty
// list outside desktop mode or on any failure.
export async function resolveSystemFontUrls(families) {
  if (!families || !families.length) return [];
  // The server accepts 64 families per request.
  if (families.length > 64) {
    var urls = await Promise.all([resolveSystemFontUrls(families.slice(0, 64)), resolveSystemFontUrls(families.slice(64))]);
    return Array.from(new Set(urls[0].concat(urls[1])));
  }
  try {
    var qs = families.map(function(f) { return 'family=' + encodeURIComponent(f); }).join('&');
    var res = await fetch('/api/fonts?' + qs, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    var body = await res.json();
    var list = Array.isArray(body && body.fonts) ? body.fonts : [];
    return list.map(function(f) { return '/api/fonts/file?id=' + encodeURIComponent(f.id) + '&family=' + encodeURIComponent(f.family); });
  } catch (_) {
    return [];
  }
}
